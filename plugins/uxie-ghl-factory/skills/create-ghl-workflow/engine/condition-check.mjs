// ONE CHECKER for the conditions of If/Else and Router branches.
//
// GHL validates no condition, on either rail (ifelse-vocab.mjs has the live proof). So a condition that can never be true
// saves clean, opens clean, and sends every contact down the wrong branch. Six rows, four causes:
//
//   COND_OUTPUT_INDEX       `1.result` when no step of that kind has number 1. The N is the step's own stepIndex: counted
//                           per kind, given once, never given again. An edit that deletes and adds a step moves the number,
//                           and the condition then reads an empty value (bl-818, bl-819, bl-1245, bl-1510).
//   COND_OUTPUT_NOT_BEFORE  step N exists, but no run passes it before this condition (bl-818, bl-819).
//   COND_OUTPUT_NOT_SAVED   (warning) a webhook that does not save its response has no status and no response to read.
//   COND_CUSTOM_VALUE_KEY   a custom value named without its braces: GHL then compares the KEY as text (bl-1244).
//   COND_LOOP_FIELD         {{loopItem.…}} outside the body of a loop, where it is empty. Inside, it is correct: the builder
//                           stores the fields of the current item under custom_values (loop-condition-options.ts).
//   COND_LIST_FOR_ONE       "is active in" with a list. It takes one workflow id; a list crashes the run (bl-1517).
//   IFELSE_VOCAB            a field or an operator the picker does not have (ifelse-vocab.mjs, the same door).
//
// Not checked: conditions inside a Wait step.
//
// Every finding carries the form to write instead. Nothing is corrected here: a condition that changes without a word is
// worse than a refusal. Where it refuses and where it only warns is the caller's rule: enforceConditions for a whole
// document (build, repair), enforceEditConditions for an edit.
import { IRError } from './ir.mjs';
import { evaluateIfElseVocab, checkIfElseVocab } from './ifelse-vocab.mjs';
import { producerTypeOf, stepProducers } from './step-outputs.mjs';

const isConditionStep = (t) => (t?.type === 'if_else' || t?.type === 'router') && t.nodeType === 'condition-node';
const list = (v) => (Array.isArray(v) ? v : []);

/** Can a run pass `from` and later arrive at `to`? Every link a stored document can hold counts, so "no" is certain. */
function makeReach(templates) {
  const links = new Map();
  const link = (a, b) => { if (a && b) (links.get(a) ?? links.set(a, new Set()).get(a)).add(b); };
  for (const t of templates) {
    for (const n of Array.isArray(t.next) ? t.next : [t.next]) link(t.id, n);
    link(t.parentKey, t.id);
    link(t.parent, t.id);
    if (t.type === 'goto') link(t.id, t.attributes?.targetNodeId);
    if (t.parentContainerId) { link(t.parentContainerId, t.id); link(t.id, t.parentContainerId); }   // a loop and its body
  }
  const from = (start) => {
    const seen = new Set();
    const todo = [...(links.get(start) ?? [])];
    while (todo.length) { const id = todo.pop(); if (!seen.has(id)) { seen.add(id); todo.push(...(links.get(id) ?? [])); } }
    return seen;
  };
  // A router runs its lanes one after the other, left to right: what one lane did is there for the next.
  for (const r of templates.filter((t) => t.type === 'router' && t.nodeType === 'condition-node' && Array.isArray(t.next))) {
    const lanes = r.next.map((id) => [id, ...from(id)]);
    lanes.slice(0, -1).forEach((ids, i) => { for (const id of ids) link(id, r.next[i + 1]); });
  }
  const memo = new Map();
  return (a, b) => { if (!memo.has(a)) memo.set(a, from(a)); return memo.get(a).has(b); };
}

/** The loop whose body holds this step, or null. A leg of a branch can lack the tag, so the containers above it are asked (loop.ts). */
function loopOf(step, byId) {
  const seen = new Set();
  for (let t = step; t && !seen.has(t.id);) {
    seen.add(t.id);
    if (t.parentContainerId) return byId.get(t.parentContainerId) ?? null;
    if (byId.get(t.parent)?.type === 'loop') return byId.get(t.parent);   // a branch step that an edit put into the body carries only this
    const above = byId.get(t.parentKey ?? t.parent);
    if (above?.type === 'loop') return above.attributes?.exitNext === t.id ? null : above;
    const isLeg = above && (above.type === 'transition' || /^branch-/.test(above.nodeType ?? ''));
    if (!isLeg) return null;   // an ordinary step above: this one follows the loop, it is not in it
    if (above.parentContainerId) return byId.get(above.parentContainerId) ?? null;
    t = byId.get(above.parentKey ?? above.parent);
  }
  return null;
}

const keyOfCustomValue = (v) => /custom_values\.([^\s{}]+)/.exec(v?.fieldKey ?? '')?.[1] ?? null;
function customValueFix(said, customValues) {
  const text = String(said ?? '').trim();
  const inside = text.replace(/^\{\{\s*|\s*\}\}$/g, '');
  if (/^(?:loopItem\b|loopCounter$)/.test(inside)) return { fix: `write conditionSubType: "{{${inside}}}"`, set: { conditionSubType: `{{${inside}}}` } };
  const bare = inside.replace(/^custom_values\./, '');
  const known = list(customValues).find((v) => [v?.id, v?._id, v?.name, keyOfCustomValue(v)].includes(bare));
  const looksLikeKey = /^[a-z0-9_]+$/.test(bare);
  const key = keyOfCustomValue(known) ?? (looksLikeKey ? bare : '<key>');
  const conditionSubType = `{{custom_values.${key}}}`;
  return { set: { conditionSubType }, fix: `write conditionSubType: "${conditionSubType}"${key === '<key>' ? ', with the key of the custom value (list_account_entities shows it), not its id or its name' : ''}` };
}

/** Why a condition on a field of the current loop item reads nothing here, or null when it is right. */
function loopFieldFault(name, loop) {
  const range = loop?.attributes?.loopOver === 'range';
  if (!loop) return { why: 'this step is outside the body of a loop, so the value is empty', fix: 'move this step into the body of the loop, or compare a value that exists outside it' };
  if (name === 'loopCounter' && !range) return { why: 'this loop goes over a list and has no counter, so the value is empty', fix: 'write {{loopItem}} or {{loopItem.<field>}}' };
  if (name === 'loopItem' && range) return { why: 'this loop counts numbers and has no item, so the value is empty', fix: 'write conditionSubType: "{{loopCounter}}"', set: { conditionSubType: '{{loopCounter}}' } };
  return null;
}

/** The number a step is read by. A math step without one is 0 for GHL; for another kind nobody knows it. */
const numberOf = (p) => (Number.isInteger(p.step.stepIndex) ? p.step.stepIndex : p.step.type === 'math_operation' ? 0 : null);

/** Judge every condition of the If/Else and Router steps. Pure: returns findings, never throws. */
export function checkConditions(templates, { catalog, customFields, customValues, onlyIds, skipOutputs = false, skipVocab = false } = {}) {
  const T = list(templates).filter((t) => t && typeof t === 'object');
  const steps = T.filter((t) => isConditionStep(t) && (!onlyIds || onlyIds.has(t.id)));
  const F = [];
  if (!skipVocab && catalog?.ifElseConditions) {
    for (const t of steps) {
      // The picker behind a Router is the If/Else picker, but no Router condition has been measured: there it only warns.
      for (const f of evaluateIfElseVocab([{ ...t, type: 'if_else' }], catalog.ifElseConditions, { customFields })) {
        F.push({ code: 'IFELSE_VOCAB', severity: t.type === 'router' ? 'warn' : 'refuse', stepId: t.id, stepName: t.name ?? null, branch: f.branch ?? null,
          found: f.msg, why: 'the picker cannot produce it', fix: 'use a field and an operator of the picker (catalog.ifElseConditions)' });
      }
    }
  }
  let producers = null;
  let reach = null;
  const byId = new Map(T.map((t) => [t.id, t]));
  for (const t of steps) list(t.attributes?.branches).forEach((b, bi) => list(b?.segments).forEach((s, si) => list(s?.conditions).forEach((c, ci) => {
    if (!c || typeof c !== 'object') return;
    // `set` is the correction as fields of the condition, for conditionRepairOps; `at` is where the condition stands.
    const add = (code, found, why, fix, set = null, severity = 'refuse') => F.push({ code, severity, stepId: t.id, stepName: t.name ?? null, branch: b.name ?? null, found, why, fix, set, at: [bi, si, ci] });

    const sub = String(c.conditionSubType ?? '');
    if (c.conditionType === 'custom_values' && !/^\{\{\s*custom_values\.[^\s{}]+\s*\}\}$/.test(sub)) {
      const found = `custom_values "${sub}"`;
      const [, loopField] = /^\{\{\s*(loopItem|loopCounter)(?:[.[][^{}]*)?\s*\}\}$/.exec(sub) ?? [];
      if (loopField) {
        const fault = !skipOutputs && loopFieldFault(loopField, loopOf(t, byId));
        if (fault) add('COND_LOOP_FIELD', found, fault.why, fault.fix, fault.set);
      } else if (/^\{\{[^{}]+\}\}$/.test(sub)) {
        add('COND_CUSTOM_VALUE_KEY', found, 'the picker offers only custom values here, so nobody has measured what GHL does with this merge tag', 'use the condition type of that field, or test this branch with a contact', null, 'warn');
      } else {
        const { fix, set } = customValueFix(sub, customValues);
        add('COND_CUSTOM_VALUE_KEY', found, 'without the braces GHL compares this text itself, never the value', fix, set);
      }
    }
    if (c.conditionType === 'workflow_contact' && Array.isArray(c.conditionValue)) {
      const ids = c.conditionValue;
      add('COND_LIST_FOR_ONE', `workflow_contact with a list of ${ids.length}`, 'it takes ONE workflow id as text; a list crashes the run',
        ids.length === 1 ? `write conditionValue: ${JSON.stringify(ids[0])}`
          : `write one condition for each workflow, each with conditionValue: "<workflow id>", and join them with op: "or"`,
        { conditionValue: ids.length === 1 ? ids[0] : '<workflow id>' });
    }

    const type = skipOutputs ? null : producerTypeOf(c.conditionType);
    const m = type && /^(\d+)\.(.+)$/.exec(sub);
    if (!m) return;
    producers ??= stepProducers(T);
    reach ??= makeReach(T);
    const n = Number(m[1]);
    const all = producers.get(type) ?? [];
    const named = all.filter((p) => p.ns.has(n));
    const found = `${c.conditionType} "${sub}"`;
    const read = named.filter((p) => reach(p.step.id, t.id));
    if (read.length) {
      // Live: with saveResponse off, every contact went to Else (corpus if_else.md, the custom_webhook row).
      if (type === 'custom_webhook' && read.every((p) => p.step.attributes?.saveResponse !== true)) {
        add('COND_OUTPUT_NOT_SAVED', found, `webhook '${read[0].step.name ?? read[0].step.id}' does not save its response, so the value is empty and the contact goes to Else`,
          `set saveResponse: true on '${read[0].step.name ?? read[0].step.id}'`, null, 'warn');
      }
      return;
    }
    const nameOf = (p) => `'${p.step.name ?? p.step.id}'`;
    const label = (p) => (numberOf(p) === null ? `${nameOf(p)} (it has no number yet)` : `${numberOf(p)} (${nameOf(p)})`);
    const before = all.filter((p) => reach(p.step.id, t.id));
    const numbers = new Set(before.map(numberOf));
    const [sure] = numbers.size === 1 ? numbers : [null];
    const fix = !before.length ? `put a ${type} step before this condition, and write its number`
      : sure !== null ? `write conditionSubType: "${sure}.${m[2]}" (${before.length === 1 ? `${label(before[0])} is the only ${type} step before this condition` : `every ${type} step before this condition is number ${sure}`})`
        : before.length === 1 ? `${nameOf(before[0])} is the only ${type} step before this condition and has no number yet: replace it with a new ${type} step, which gets one, and write that number`
          : `write the number of the step you mean: before this condition run ${before.map(label).join(', ')}`;
    const set = { conditionSubType: `${sure ?? '<number>'}.${m[2]}` };
    if (named.length) add('COND_OUTPUT_NOT_BEFORE', found, `${type} ${label(named[0])} never runs before this condition, so the value is empty`, fix, set);
    else add('COND_OUTPUT_INDEX', found, `no ${type} step has number ${n}, so the value is empty`, fix, set);
  })));
  return F;
}

const line = (f) => `[${f.code}] '${f.stepName ?? f.stepId}'${f.branch ? ` / branch '${f.branch}'` : ''}: ${f.found} — ${f.why}. Fix: ${f.fix}.`;

/** The refusal text for a list of findings; it opens with the first code. Shared by the engine and the tools. */
export const describeConditions = (F) => `${F[0].code}: ${F.length} condition(s) that would save clean and then take the wrong branch, or stop the run. `
  + `GHL has no validator for conditions:\n${F.map((f) => `  - ${line(f)}`).join('\n')}\nConditions inside a Wait step are not checked: read those yourself.`;

/** The edit_workflow ops that correct these findings: one modifyStep for each step, on its own conditions and nothing else.
 *  modifyStep merges the branches of an If/Else row by row on the ids, so a row that stays is only its id; a Router (and a
 *  row with no id) takes whole rows. Where the author must choose, the value holds a <…> to fill in. */
export function conditionRepairOps(templates, findings) {
  const byStep = new Map();
  for (const f of findings) if (f.set) (byStep.get(f.stepId) ?? byStep.set(f.stepId, []).get(f.stepId)).push(f);
  return [...byStep].map(([stepId, F]) => {
    const step = list(templates).find((t) => t?.id === stepId);
    const at = new Map(F.map((f) => [f.at.join(), f]));
    const merged = (rows, key) => step.type === 'if_else' && rows.every((r) => r?.[key]) && new Set(rows.map((r) => r[key])).size === rows.length;
    const rowsOf = (rows, key, path, patch) => {
      const brief = merged(rows, key);
      return rows.map((row, i) => {
        const here = [...path, i].join();
        const touched = [...at.keys()].some((k) => k === here || k.startsWith(`${here},`));
        return { ...(brief ? { [key]: row[key] } : structuredClone(row)), ...(touched ? patch(row, i, here) : {}) };
      });
    };
    const branches = rowsOf(list(step?.attributes?.branches), 'id', [], (b, bi) => ({
      segments: rowsOf(list(b.segments), '__segmentId', [bi], (s, si) => ({
        conditions: rowsOf(list(s.conditions), '__conditionId', [bi, si], (c, ci, here) => at.get(here).set),
      })),
    }));
    return { op: 'modifyStep', stepId, attrPatch: { branches } };
  });
}

function refuse(F, tail = '') {
  throw Object.assign(new IRError(F[0].code, describeConditions(F) + tail), { findings: F });
}
const optionsOf = (ctx) => ({ catalog: ctx?.catalog, customFields: ctx?.customFields, customValues: ctx?.customValues, skipOutputs: ctx?.skipStepOutputCheck === true, skipVocab: ctx?.skipIfElseVocab === true });

/** A whole document (build, repair): every fault refuses. ctx.skipConditionCheck lets the COND_* codes through, and
 *  ctx.skipIfElseVocab the vocabulary. A step compiled alone for an edit has no other steps to count and no loop around it, so
 *  ctx.skipStepOutputCheck leaves the step numbers and the loop fields to enforceEditConditions. `keptAsStored`: steps a lifted spec carries as GHL stored them. */
export function enforceConditions(templates, ctx, keptAsStored = []) {
  checkIfElseVocab(templates, ctx?.catalog, ctx);
  const F = checkConditions([...list(templates), ...keptAsStored], optionsOf(ctx)).filter((f) => f.code !== 'IFELSE_VOCAB' || f.severity === 'warn');
  const refused = ctx?.skipConditionCheck === true ? [] : F.filter((f) => f.severity === 'refuse');
  if (refused.length) refuse(refused);
  for (const f of F) ctx?.warn?.(line(f));
  return F;
}

// The two number codes are one fault seen from two sides, so a fault that was there before stays "there before".
const identity = (f) => [f.stepId, f.branch, f.code.replace(/^COND_OUTPUT_.*/, 'COND_OUTPUT'), f.found].join('|');

/** What to add to the same edit. The op is complete, so it can be copied as it stands. */
function howToRepair(after, before, F) {
  const stored = new Set(list(before).map((t) => t?.id));
  const isNew = (f) => !stored.has(f.stepId);
  const ops = conditionRepairOps(after, F.filter((f) => !isNew(f)));
  const said = [];
  if (ops.length) {
    said.push(`Send the same edit again with ${ops.length === 1 ? 'this op' : 'these ops'} as the last (each changes only the conditions of its own step):`, ...ops.map((op) => `  ${JSON.stringify(op)}`));
    if (/<(?:number|key|workflow id)>/.test(JSON.stringify(ops))) said.push('Replace <number>, <key> or <workflow id> first: more than one answer is possible, and the list above names them.');
  }
  const open = new Map(F.filter((f) => !isNew(f) && !f.set).map((f) => [f.stepId, f]));
  for (const [id, f] of open) said.push(`'${f.stepName ?? id}': correct the condition named above with {"op":"modifyStep","stepId":${JSON.stringify(id)},"attrPatch":{"branches":[…]}}. List every branch; a row that stays as it is needs only its id.`);
  for (const name of new Set(F.filter(isNew).map((f) => f.stepName ?? f.stepId))) said.push(`'${name}' is new in this edit: correct its conditions in the op that adds it.`);
  return said.join('\n');
}

/** An edit: refuses the faults in conditions it wrote, and every fault it caused elsewhere (a step number that moved).
 *  A fault that was there before, in conditions the edit did not write, is one warning. */
export function enforceEditConditions(after, before, ctx) {
  if (ctx?.skipConditionCheck === true) return [];
  // A condition with no type at all (a trigger filter pasted into a branch) is COND_SHAPE, which editCommitBody refuses by name.
  const F = checkConditions(after, optionsOf(ctx)).filter((f) => !(f.code === 'IFELSE_VOCAB' && f.found.startsWith("conditionType 'undefined'")));
  if (!F.length) return F;
  const conditionsOf = (T) => new Map(list(T).filter(isConditionStep).map((t) => [t.id, JSON.stringify(t.attributes?.branches)]));
  const was = conditionsOf(before);
  const is = conditionsOf(after);
  const wrote = (id) => was.get(id) !== is.get(id);
  const old = new Set(checkConditions(before, optionsOf(ctx)).map(identity));
  const mine = F.filter((f) => f.severity === 'refuse' && (wrote(f.stepId) || !old.has(identity(f))));
  if (mine.length) refuse(mine, `\n${howToRepair(after, before, mine)}`);
  const wroteIt = (f) => wrote(f.stepId) || !old.has(identity(f));
  const say = (some, what) => { if (some.length) ctx?.warn?.(`${some.length} condition(s) ${what}:\n${some.map((f) => `  - ${line(f)}`).join('\n')}`); };
  say(F.filter(wroteIt), 'this edit wrote, or changed the meaning of, may never match');
  say(F.filter((f) => !wroteIt(f)), 'this edit did not write are already wrong');
  return F;
}
