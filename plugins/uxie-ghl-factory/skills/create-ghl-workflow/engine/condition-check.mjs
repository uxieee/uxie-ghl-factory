// ONE CHECKER for the conditions of If/Else and Router branches.
//
// GHL validates no condition, on either rail (ifelse-vocab.mjs has the live proof). So a condition that can never be true
// saves clean, opens clean, and sends every contact down the wrong branch. Six rows, four causes:
//
//   COND_OUTPUT_INDEX       `1.result` when no step of that kind has number 1. The N is the step's own stepIndex: counted
//                           per kind, given once, never given again. An edit that deletes and adds a step moves the number,
//                           and the condition then reads an empty value (bl-818, bl-819, bl-1245, bl-1510).
//   COND_OUTPUT_NOT_BEFORE  step N exists, but no run passes it before this condition (bl-818, bl-819).
//   COND_CUSTOM_VALUE_KEY   a custom value named without its braces: GHL then compares the KEY as text (bl-1244).
//   COND_LIST_FOR_ONE       "is active in" with a list. It takes one workflow id; a list crashes the run (bl-1517).
//   IFELSE_VOCAB            a field or an operator the picker does not have (ifelse-vocab.mjs, the same door).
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

const keyOfCustomValue = (v) => /custom_values\.([^\s{}]+)/.exec(v?.fieldKey ?? '')?.[1] ?? null;
function customValueFix(said, customValues) {
  const text = String(said ?? '').trim();
  const bare = text.replace(/^\{\{\s*|\s*\}\}$/g, '').replace(/^custom_values\./, '');
  const known = list(customValues).find((v) => [v?.id, v?._id, v?.name, keyOfCustomValue(v)].includes(bare));
  const looksLikeKey = /^[a-z0-9_]+$/.test(bare);
  const key = keyOfCustomValue(known) ?? (looksLikeKey ? bare : '<key>');
  return `write conditionSubType: "{{custom_values.${key}}}"${key === '<key>' ? ', with the key of the custom value (list_account_entities shows it), not its id or its name' : ''}`;
}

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
  for (const t of steps) for (const b of list(t.attributes?.branches)) for (const s of list(b?.segments)) for (const c of list(s?.conditions)) {
    if (!c || typeof c !== 'object') continue;
    const add = (code, found, why, fix) => F.push({ code, severity: 'refuse', stepId: t.id, stepName: t.name ?? null, branch: b.name ?? null, found, why, fix });

    if (c.conditionType === 'custom_values' && !/^\{\{\s*custom_values\.[^\s{}]+\s*\}\}$/.test(String(c.conditionSubType ?? ''))) {
      add('COND_CUSTOM_VALUE_KEY', `custom_values "${c.conditionSubType ?? ''}"`, 'without the braces GHL compares this text itself, never the value', customValueFix(c.conditionSubType, customValues));
    }
    if (c.conditionType === 'workflow_contact' && Array.isArray(c.conditionValue)) {
      const ids = c.conditionValue;
      add('COND_LIST_FOR_ONE', `workflow_contact with a list of ${ids.length}`, 'it takes ONE workflow id as text; a list crashes the run',
        ids.length === 1 ? `write conditionValue: ${JSON.stringify(ids[0])}`
          : `write one condition for each workflow, each with conditionValue: "<workflow id>", and join them with op: "or"`);
    }

    const type = skipOutputs ? null : producerTypeOf(c.conditionType);
    const m = type && /^(\d+)\.(.+)$/.exec(String(c.conditionSubType ?? ''));
    if (!m) continue;
    producers ??= stepProducers(T);
    reach ??= makeReach(T);
    const n = Number(m[1]);
    const all = producers.get(type) ?? [];
    const named = all.filter((p) => p.ns.has(n));
    if (named.some((p) => reach(p.step.id, t.id))) continue;
    const label = (p) => `${Math.max(...p.ns)} ('${p.step.name ?? p.step.id}')`;
    const before = all.filter((p) => reach(p.step.id, t.id));
    const fix = before.length === 1 ? `write conditionSubType: "${Math.max(...before[0].ns)}.${m[2]}" (${label(before[0])} is the only ${type} step before this condition)`
      : before.length ? `write the number of the step you mean: before this condition run ${before.map(label).join(', ')}`
        : `put a ${type} step before this condition, and write its number`;
    const found = `${c.conditionType} "${c.conditionSubType}"`;
    if (named.length) add('COND_OUTPUT_NOT_BEFORE', found, `${type} ${label(named[0])} never runs before this condition, so the value is empty`, fix);
    else add('COND_OUTPUT_INDEX', found, `no ${type} step has number ${n}, so the value is empty`, fix);
  }
  return F;
}

const line = (f) => `[${f.code}] '${f.stepName ?? f.stepId}'${f.branch ? ` / branch '${f.branch}'` : ''}: ${f.found} — ${f.why}. Fix: ${f.fix}.`;

/** The refusal text for a list of findings; it opens with the first code. Shared by the engine and the tools. */
export const describeConditions = (F) => `${F[0].code}: ${F.length} condition(s) that would save clean and then take the wrong branch, or stop the run. `
  + `GHL has no validator for conditions:\n${F.map((f) => `  - ${line(f)}`).join('\n')}`;

function refuse(F, tail = '') {
  throw Object.assign(new IRError(F[0].code, describeConditions(F) + tail), { findings: F });
}
const optionsOf = (ctx) => ({ catalog: ctx?.catalog, customFields: ctx?.customFields, customValues: ctx?.customValues, skipOutputs: ctx?.skipStepOutputCheck === true, skipVocab: ctx?.skipIfElseVocab === true });

/** A whole document (build, repair): every fault refuses. ctx.skipConditionCheck lets the COND_* codes through, and
 *  ctx.skipIfElseVocab the vocabulary. A step compiled alone for an edit has no other steps to count, so ctx.skipStepOutputCheck
 *  leaves the step numbers to enforceEditConditions. `keptAsStored`: steps a lifted spec carries as GHL stored them. */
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
  if (mine.length) refuse(mine, '\nCorrect the condition in the same edit as the change that causes this: add a replaceInAttributes op with path '
    + "'branches[].segments[].conditions[].conditionSubType', or retypeStep the step with the right conditions.");
  if (F.length) ctx?.warn?.(`${F.length} condition(s) this edit did not write are already wrong:\n${F.map((f) => `  - ${line(f)}`).join('\n')}`);
  return F;
}
