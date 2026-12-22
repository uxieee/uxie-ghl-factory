// Edit-mode: modify an EXISTING workflow's steps. v1 supports linear append + delete
// at the root scope — the two most common edits — and produces the auto-save diff
// arrays (createdSteps/modifiedSteps/deletedSteps) GHL's builder expects. Pure
// functions over the templates[] array so they're unit-testable; the caller GETs the
// current workflow, applies an op, and PUTs /auto-save.
//
// GHL's incremental save only touches steps named in the diff arrays — sending the
// full templates[] with correct createdSteps/modifiedSteps/deletedSteps is what makes
// an edit apply cleanly without disturbing untouched steps.
import { IRError, REQUIRES_OPPORTUNITY, CREATES_OPPORTUNITY, lintConditionShape, requiresStepIndex } from './ir.mjs';
import { checkedFinderPatch } from './finder-filters.mjs';
import { exitOf, bodyTailOf, handsOver } from './loop-membership.mjs';
import { insideOf, loopsAround, isLeg, nextIds } from './graph-scope.mjs';
import { normalizeStoredAttributes } from './template-normalize.mjs';
import { lintEntryStep } from './lints/entry-step.mjs';
import { normalizeSettings, KNOWN_SETTINGS_KEYS } from './settings.mjs';
import { stripNullNext, fillInputTriggerParams } from './terminals.mjs';
import { isEmptyLoopTemplate, stepPathOf } from './loop-authoring.mjs';
import { stepNoteRecord } from './step-notes.mjs';
import { expandCondition, IFELSE_NESTED_DROPDOWN_TYPES, IFELSE_ALLOW_IS_OPERATOR_TYPES, VALUELESS_CONDITION_OPERATORS } from './compiler.mjs';
import { stepRefsOf, danglingStepRefs } from './graph-refs.mjs';
import { enforceTemplates } from './enforce.mjs';
import { gotoLoops } from './goto-loops.mjs';
import { leakedOppNames } from './opp-shapes.mjs';
import { disableRefusal } from './disable-rules.mjs';

// `active` is a read-only projection of a trigger's own `status` field ("draft"|"published")
// — `active === (status !== "draft")` — not a field any PUT body sets directly. A per-trigger
// PUT carrying `active` is silently accepted and ignored in both directions; the publish
// PUT's own draft→published transition activates every trigger as a side effect, sub-second,
// with no trigger write at all. `buildTrigger` hardcodes `status:'draft'`, correct only on
// the BUILD path (see its own comment in compiler.mjs); `modifyTrigger` strips that hardcoded
// value from its PUT body unless the caller explicitly asked for an activation change
// (edit-driver.mjs's translateActiveToStatus) — the PUT sends `status` if, and only if, an
// activation change was actually requested, and otherwise echoes the trigger's stored status
// untouched.
//
// The only write this module (or its callers) sends for activation is a REPAIR: one
// per-trigger PUT carrying `status:"published"` for a trigger that still reads inactive after
// a PUBLISHED workflow's own publish PUT — never as a side effect of a plain trigger edit,
// and never on a still-draft workflow (publishing a draft remains a separate, user-confirmed
// decision). publish_workflow (mcp-internal/core/tools.mjs), orchestrate.mjs's --publish
// step, and scripts/edit.mjs's post-add check each send it, one per trigger that reads
// inactive after their own publish PUT, then re-list and verify before ever reporting
// success — a bogus or ignored `status` is silently accepted (200, unchanged), so only a
// trigger still inactive after that repair, confirmed by read-back, is reported as a failure.

// Find the root-scope tail: start at the head (the first step: GHL enters there, whatever parentKey is stored on it) and follow scalar
// `next` pointers until one is null (or a branch container, whose next is an array). A loop's `next` is its body: the root
// chain goes on at its exitNext, and a loop with none is the tail itself.
export function rootTail(templates) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  let cur = templates[0] ?? null;
  const seen = new Set();
  const nextOf = (t) => (t.type === 'loop' ? exitOf(templates, t) : t.next);
  while (cur && typeof nextOf(cur) === 'string' && byId.has(nextOf(cur)) && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = byId.get(nextOf(cur));
  }
  return cur;
}

const terminalAtTheEnd = (templates, tail) => `appendStep: the workflow's last step '${tail.name ?? tail.id}' is a container and is terminal in its scope: nothing follows it. Put the step at the end of one of its branches: `
  + `{"op":"appendToBranch","containerId":"${tail.id}","branch":"<name>","step":{…}}${nextIds(tail).length ? ` (branches: ${nextIds(tail).map((id) => `'${templates.find((t) => t.id === id)?.name ?? id}'`).join(', ')})` : ''}.`;

// Append newStep to the end of the root chain. Returns { templates, diff }.
export function appendStep(templates, newStep) {
  const tail = rootTail(templates);
  if (tail?.type === 'loop') return insertAfter(templates, newStep, tail.id);
  if (tail && Array.isArray(tail.next)) throw new Error(terminalAtTheEnd(templates, tail));
  const step = { ...newStep, next: null, parentKey: tail ? tail.id : null, order: templates.length };
  const out = templates.map((t) => (tail && t.id === tail.id ? { ...t, next: step.id } : t));
  out.push(step);
  return { templates: out, diff: { createdSteps: [step.id], modifiedSteps: tail ? [tail.id] : [], deletedSteps: [] } };
}

// Delete a step by id, rewiring its predecessor's next to the deleted step's next.
//
// `parentKey` matters here. GHL's RUNTIME walks `next` (proven live 2026-07-17f: a chase
// was driven straight through four dangling-parentKey steps and every one executed), so a
// stale parentKey does not corrupt execution — but it IS builder hygiene the validator may
// stop tolerating, and a parentKey pointing at a deleted id makes the graph unreadable.
// Rewiring only `next` (the old behavior) left the victim's successor pointing its
// parentKey at the now-gone victim — the origin of the "residue" dangling parentKeys seen
// in client workflows. Re-point that orphan at the victim's own inbound source (pred), or
// null if the victim was the head, and mark it modified so GHL re-persists the change.

// An op naming a step that does not exist is a CALLER BUG, and returning an empty diff makes it
// indistinguishable from success: the tool reports ok, stepCount unchanged, createdSteps []. That
// no-op has been mistaken for a completed edit more than once (findings item 12, re-confirmed as
// D27 on 2026-08-27 with a truncated id). Fail closed, and name the id so the typo is visible.
// Every anchor lookup goes through here. Eight ops still returned emptyDiff() on a ghost id at
// 0.37.1 — the same successful-looking no-op, one op-name later (T2-5); none do now.
function requireStep(templates, stepId, op) {
  const found = templates.find((t) => t.id === stepId);
  if (!found) throw new Error(`${op}: no step with id '${stepId}'`);
  return found;
}

export function deleteStep(templates, stepId) {
  const victim = requireStep(templates, stepId, 'deleteStep');
  if (isLeg(victim)) throw new Error(`deleteStep: '${victim.name ?? stepId}' is a branch, not a step. ${branchHint(templates, victim, 'deleteBranch')}`);
  if (nextIds(victim).length && Array.isArray(victim.next))
    throw new Error(`deleteStep: '${victim.name ?? stepId}' is a container with ${insideOf(templates, stepId).size - 1} step(s) and branches inside it. Use deleteContainer {containerId: '${stepId}'} to delete all of it, `
      + `or dissolveContainer {containerId: '${stepId}', keep: '<branch>'} to keep the steps of one branch.`);
  // Refuse to orphan a REFERENCE. Deleting only rewires next/parentKey; a goto/wait/goal that
  // POINTS at the victim would keep its id and become the broken-link node GHL's panel calls
  // "0 Errors" (gotoValidator grades !targetExists warning-level). The holder must be repointed
  // first — guessing intent here is how silent no-ops are made.
  refuseHolders(templates, new Set([stepId]), `deleteStep: '${victim.name ?? stepId}' is`);
  // w6c-3: a loop goes with its body (GHL's removeLoopAndBodyFromTemplates); its continuation takes its place.
  if (victim.type === 'loop') return deleteLoopWithBody(templates, victim);
  const pred = templates.find((t) => t.next === stepId);
  const newParent = pred ? pred.id : behindLoop(templates, victim);
  const modified = new Set(pred ? [pred.id] : []);
  const out = templates
    .filter((t) => t.id !== stepId)
    .map((t) => {
      let n = t;
      if (pred && n.id === pred.id) n = { ...n, next: Array.isArray(victim.next) ? null : victim.next ?? null };
      if (n.parentKey === stepId) { n = { ...n, parentKey: newParent }; modified.add(n.id); }
      return n;
    });
  // Deleting the ENTRY (templates[0]): the runtime enters at index 0, not at the parentKey-less step (F5-34), so the
  // successor becomes the entry by moving there — otherwise the commit is refused ENTRY_NOT_FIRST (bl-429).
  if (templates[0]?.id === stepId && victim.next) {
    const i = out.findIndex((t) => t.id === victim.next);
    if (i > 0) out.unshift(...out.splice(i, 1));
  }
  return { templates: out, diff: { createdSteps: [], modifiedSteps: [...modified], deletedSteps: [stepId] } };
}

// A step behind a loop whose body ends in a container has no step that names it as next: it hangs off the loop (exitNext).
const behindLoop = (templates, step) => (templates.some((t) => t.type === 'loop' && t.attributes?.exitNext === step.id) ? step.parentKey ?? null : null);

// How to name a branch in the op that takes one.
function branchHint(templates, leg, op) {
  const container = templates.find((t) => nextIds(t).includes(leg.id));
  return `Use ${op} {containerId: '${container?.id ?? leg.parent}', branch: '${leg.name ?? leg.id}'}.`;
}

// Steps outside the removed set that point INTO it (a goto, a wait for a reply, a goal). GHL would keep the id and draw a broken link.
function refuseHolders(templates, removed, label) {
  const holders = templates.filter((t) => !removed.has(t.id) && stepRefsOf(t).some((r) => removed.has(r.id)));
  if (holders.length)
    throw new Error(`${label} still referenced by ${holders.map((h) => `'${h.name ?? h.id}' (${h.type})`).join(', ')} — `
      + `first point ${holders.length === 1 ? 'it' : 'them'} at a step that stays (GHL would render a broken link and report 0 errors)`
      + `${holders.some((h) => h.type === 'goto') ? `: a goto with {"op":"modifyStep","stepId":"${holders.find((h) => h.type === 'goto').id}","attrPatch":{"targetNodeId":"<step id>"}}, which can be in the same edit` : ''}. `
      + 'If no step fits, ask the user what that step must do then.');
}

// Steps were taken out of a loop's body: the step the loop goes on to hangs where the body ends now, in the scope of the loop
// (after the last body step, or off the loop when the body ends in a container or is empty), as flattenGraph writes it.
function mendLoopEnds(templates, around, removed) {
  const changed = new Set();
  let T = templates;
  const put = (id, patch) => { changed.add(id); T = T.map((t) => (t.id === id ? { ...t, ...patch } : t)); };
  for (const { loop: { id: loopId }, end } of around) {
    const loop = T.find((t) => t.id === loopId);
    if (!loop || !end || !T.some((t) => t.id === end)) continue;
    for (const t of T) if (t.parent != null && removed.has(t.parent)) { const { parent, ...rest } = t; changed.add(t.id); T = T.map((x) => (x.id !== t.id ? x : loop.parent != null ? { ...rest, parent: loop.parent } : rest)); }
    if (T.some((t) => nextIds(t).includes(end))) continue;
    const tail = bodyTailOf(T, T.find((t) => t.id === loopId));
    const last = !tail ? loopId : Array.isArray(tail.next) ? null : tail.id;
    if (last) put(last, { next: end });
    put(end, { parentKey: last ?? loopId });
  }
  return { templates: T, changed: [...changed] };
}

// w6c-3: delete a loop and every step of its body. The body is what insideOf finds: every step from the loop's next
// up to its exitNext, nested containers included, also one that an older edit left without a tag. The loop's predecessor, or the workflow head, takes the continuation
// (attributes.exitNext). Anything outside the removed set that still points at a removed step is refused, as deleteStep does.
function deleteLoopWithBody(templates, loop) {
  const cont = exitOf(templates, loop);
  const removed = insideOf(templates, loop.id);
  refuseHolders(templates, removed, `deleteStep: the loop '${loop.name ?? loop.id}' and its body are`);
  const pred = templates.find((t) => !removed.has(t.id) && t.next === loop.id) ?? null;
  const modified = new Set(pred ? [pred.id] : []);
  const out = templates.filter((t) => !removed.has(t.id)).map((t) => {
    let n = t;
    if (pred && n.id === pred.id) n = { ...n, next: cont };
    if (cont && n.id === cont) { n = { ...n, parentKey: pred ? pred.id : behindLoop(templates, loop) }; modified.add(n.id); }
    // An older edit can have hung what follows the loop into a scope of its body, or left a tag of the loop on it.
    if (n.parentContainerId === loop.id) { const { parentContainerId, ...rest } = n; n = rest; modified.add(n.id); }
    if (n.parent != null && removed.has(n.parent)) { const { parent, ...rest } = n; n = loop.parent != null ? { ...rest, parent: loop.parent } : rest; modified.add(n.id); }
    return n;
  });
  if (templates[0]?.id === loop.id && cont) {
    const i = out.findIndex((t) => t.id === cont);
    if (i > 0) out.unshift(...out.splice(i, 1));
  }
  return { templates: out, diff: { createdSteps: [], modifiedSteps: [...modified], deletedSteps: [...removed] } };
}

// Scan for DANGLING parentKeys: a step whose parentKey references an id that isn't in the
// graph (usually a step deleted by an op that only rewired `next`). Returns [{id, name,
// parentKey}]. A parentKey that points at a real-but-not-inbound step is stale-not-dangling
// and is NOT reported here — only broken references, the class the round-trip verifier
// should fail on the way it fails on duplicate ids.
export function danglingParentKeys(templates) {
  const ids = new Set(templates.map((t) => t.id));
  return templates
    .filter((t) => t.parentKey != null && !ids.has(t.parentKey))
    .map((t) => ({ id: t.id, name: t.name ?? null, parentKey: t.parentKey }));
}

// Repair dangling parentKeys in place: re-point each orphan at its true inbound `next`
// source. This is the graph-truth repair the reference fix-parentkeys.mjs did by hand.
// An orphan with exactly one inbound edge is repaired to that source; zero inbound (it is
// now the head) becomes null; >1 inbound is AMBIGUOUS and left untouched (reported in the
// returned `ambiguous` list) — guessing a parent for a step two edges point at would be an
// invention, and the graph still runs via `next` regardless.
export function repairParentKeys(templates) {
  const ids = new Set(templates.map((t) => t.id));
  const inbound = new Map();
  for (const t of templates) {
    const nexts = Array.isArray(t.next) ? t.next : (typeof t.next === 'string' ? [t.next] : []);
    for (const n of nexts) { if (!inbound.has(n)) inbound.set(n, []); inbound.get(n).push(t.id); }
  }
  const modified = [];
  const ambiguous = [];
  const out = templates.map((t) => {
    if (t.parentKey == null || ids.has(t.parentKey)) return t;
    const ins = inbound.get(t.id) ?? [];
    if (ins.length > 1) { ambiguous.push({ id: t.id, name: t.name ?? null, inbound: ins }); return t; }
    modified.push(t.id);
    return { ...t, parentKey: ins.length === 1 ? ins[0] : null };
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: modified, deletedSteps: [] }, ambiguous };
}

// The scope of what comes right after a step: that of the step, and after a leg its lane.
const scopeOf = (anchor) => (isLeg(anchor) ? anchor.id : anchor.parent ?? null);

const emptyDiff = () => ({ createdSteps: [], modifiedSteps: [], deletedSteps: [] });

// Insert newStep immediately AFTER `afterId`, anywhere in the graph. The new step
// inherits afterId's scope (its `parent`), so this works mid-chain in the root trunk
// OR mid-chain inside a branch. Rewires afterId.next → newStep → (afterId's old next).
export function insertAfter(templates, newStep, afterId) {
  const anchor = requireStep(templates, afterId, 'insertAfter');
  // w6c-3: GHL refuses a loop inside a loop body (loop_unsupported_action_error); the edit op refuses it the same way.
  if (anchor.parentContainerId != null && (newStep.type === 'loop' || newStep.kind === 'loop'))
    throw new Error(nestedLoopText('insertAfter', newStep.name ?? 'Loop', templates.find((t) => t.id === anchor.parentContainerId) ?? { id: anchor.parentContainerId }));
  // A container's `next` is its BRANCH ARRAY, not a chain pointer. Overwriting it with
  // the new step's id silently orphans every branch and everything under them — the
  // workflow round-trips clean and loses half its graph. A container is terminal in its
  // scope: there is no "after" it to insert into, only a branch to append to.
  if (Array.isArray(anchor.next))
    throw new Error(`insertAfter: '${anchor.name ?? afterId}' is a container — it is terminal in its scope, and inserting after it would orphan its branches. Use appendToBranch with one of its branch ids instead.`);
  // w6c-3: a Loop's `next` is its FIRST BODY STEP. The step after a loop is its continuation (attributes.exitNext), so inserting
  // after the loop splices there, not at the head of the body.
  if (anchor.type === 'loop') {
    const cont = exitOf(templates, anchor);
    // w6c-11b: the new continuation is parented to the body's TAIL (the step whose next points at it), not to the loop. No tail
    // means an empty body (the loop is the predecessor, and its next is the continuation). A body that ends in a container has
    // no single next: the continuation hangs off the loop, as flattenGraph writes it, and only exitNext names it (bl-1568).
    const last = bodyTailOf(templates, anchor);
    const tail = last ? handsOver(templates, anchor) : null;
    const step = { ...newStep, next: cont, parentKey: tail ? tail.id : anchor.id, order: 0 };
    delete step.parentContainerId;
    if (anchor.parent != null) step.parent = anchor.parent; else delete step.parent;
    const modifiedLoop = new Set([anchor.id]);
    const outLoop = templates.map((t) => {
      if (t.id === afterId) return { ...t, ...(last ? {} : { next: step.id }), attributes: { ...t.attributes, exitNext: step.id } };
      if (cont && t.id === cont) { modifiedLoop.add(t.id); return { ...t, parentKey: step.id }; }
      // The body's tail runs to the new continuation (its next was the old continuation, or nothing).
      if (tail && t.id === tail.id) { modifiedLoop.add(t.id); return { ...t, next: step.id }; }
      return t;
    });
    outLoop.push(step);
    return { templates: outLoop, diff: { createdSteps: [step.id], modifiedSteps: [...modifiedLoop], deletedSteps: [] } };
  }
  const oldNext = (typeof anchor.next === 'string' ? anchor.next : null);
  const step = { ...newStep, next: oldNext, parentKey: anchor.id, order: 0 };
  const scope = scopeOf(anchor);
  if (scope != null) step.parent = scope; // same scope as the anchor
  // w6c-3: a step inserted into a loop body stays in that body. The body is tagged by parentContainerId, not by the chain.
  if (anchor.parentContainerId != null) step.parentContainerId = anchor.parentContainerId;
  const modified = new Set([anchor.id]);
  // w6c-11b: the continuation of a loop is parented to the body's last step (GHL checks that the step whose next points at a node is
  // its parentKey). Inserting after the body's last step therefore moves the continuation's parentKey to the new step, like any other.
  const out = templates.map((t) => {
    if (t.id === afterId) return { ...t, next: step.id };
    // The displaced successor's inbound edge is now the new step — keep its parentKey
    // truthful so the round-trip matches a fresh build (parentKey = immediate predecessor
    // for a linear step). Leaving it pointing at the anchor is stale, not dangling, but a
    // deliberately-wrong parentKey is exactly the hygiene the compiler never emits.
    if (oldNext && t.id === oldNext) { modified.add(t.id); return { ...t, parentKey: step.id }; }
    return t;
  });
  out.push(step);
  return { templates: out, diff: { createdSteps: [step.id], modifiedSteps: [...modified], deletedSteps: [] } };
}

// Fields that ARE the graph. They have dedicated ops (moveStep/insertAfter/deleteStep/
// repairParentKeys) which maintain the invariants — pointers, scope, ordering — that a
// blind shallow-merge would quietly break. A top-level patch is a door to a step's LABEL,
// not to its wiring, so it refuses these outright rather than trusting the caller.
export const PROTECTED_STEP_FIELDS = new Set(['id', 'type', 'parent', 'parentKey', 'next', 'order']);

function assertPatchableFields(stepPatch, opLabel) {
  const bad = Object.keys(stepPatch ?? {}).filter((k) => PROTECTED_STEP_FIELDS.has(k));
  if (bad.length)
    throw new Error(
      `${opLabel}: refusing to patch graph field(s) ${bad.map((k) => `'${k}'`).join(', ')} — `
      + `those are the step's wiring, not its content. Use moveStep/insertAfter/insertBefore/deleteStep/`
      + `repairParentKeys, which keep the graph consistent.`);
}

// Modify an existing step's attributes in place (shallow-merge the patch). Emits the
// step in modifiedSteps so the server re-persists just that step.
//
// `stepPatch` is the optional TOP-LEVEL merge. It exists because a step's `name` is a
// SIBLING of `attributes`, not a member of it — so for a long time no op in the whole
// vocabulary could rename a step, and an edit that repointed an "Update opportunity,
// Signed Won" step at a different stage could not fix the now-lying label it left behind.
// Graph fields are refused (see PROTECTED_STEP_FIELDS); everything else merges shallowly.
// bl-370: an If/Else or Router `branches` patch is merged ROW BY ROW onto what is stored — branch by id, segment by __segmentId,
// condition by __conditionId — so a key the caller did not resend (the drawer's nestedDropdownTypes /
// allowIsOperatorTypes hints, __customFieldType__, …) survives. The patch still decides which rows exist; a row with no
// stored match gets the two hint arrays the compiler gives every row (expandCondition).
function mergeIfElseBranches(storedBranches, patchBranches) {
  const byId = (list, key) => new Map((Array.isArray(list) ? list : []).filter((x) => x && x[key] != null).map((x) => [x[key], x]));
  const branches = byId(storedBranches, 'id');
  // A branch that an earlier op of the same edit added has an id nobody knows yet, so a row can name it by its name.
  const named = (row) => {
    const hits = [...branches.values()].filter((b) => b.name === row.name);
    if (hits.length === 1) return hits[0].id;
    throw new IRError('BRANCH_ROW_ID', `modifyStep: the row '${row.name}' in branches has no id, and ${hits.length || 'no'} branches of this step have that name. Give the row the id of its branch: `
      + `${[...branches.values()].map((b) => `'${b.name}' has "id": "${b.id}"`).join(', ')}. To add a branch use the op addBranch: a row here cannot.`);
  };
  return patchBranches.map((row) => {
    const pb = row && row.id == null && row.name != null ? { ...row, id: named(row) } : row;
    const sb = branches.get(pb?.id);
    if (!pb || !Array.isArray(pb.segments)) return sb ? { ...sb, ...pb } : pb;
    const segments = byId(sb?.segments, '__segmentId');
    return { ...(sb ?? {}), ...pb, segments: pb.segments.map((ps) => {
      const ss = segments.get(ps?.__segmentId);
      if (!ps || !Array.isArray(ps.conditions)) return ss ? { ...ss, ...ps } : ps;
      const conds = byId(ss?.conditions, '__conditionId');
      return { ...(ss ?? {}), ...ps, conditions: ps.conditions.map((pc) => {
        const sc = conds.get(pc?.__conditionId);
        const row = sc ? { ...sc, ...pc } : { nestedDropdownTypes: IFELSE_NESTED_DROPDOWN_TYPES, allowIsOperatorTypes: IFELSE_ALLOW_IS_OPERATOR_TYPES, ...pc };
        if (VALUELESS_CONDITION_OPERATORS.has(row.conditionOperator)) delete row.conditionValue;   // the stored shape (bl-415)
        return row;
      }) };
    }) };
  });
}

export function modifyStep(templates, stepId, attrPatch, stepPatch, ctx) {
  const target = requireStep(templates, stepId, 'modifyStep');
  assertPatchableFields(stepPatch, 'modifyStep');
  attrPatch = checkedFinderPatch(target, attrPatch);
  if ((target.type === 'if_else' || target.type === 'router') && Array.isArray(attrPatch?.branches)) {
    attrPatch = { ...attrPatch, branches: mergeIfElseBranches(target.attributes?.branches, attrPatch.branches) };
  }
  const out = templates.map((t) => {
    if (t.id !== stepId) return t;
    const merged = { ...t, ...(stepPatch ?? {}), attributes: { ...t.attributes, ...attrPatch } };
    // The merged attributes go back through the SAME dispatch the build path uses, so a patch
    // that names only the keys the author cares about still lands as a complete drawer shape.
    // Without a ctx (a caller that has no catalog) this stays the raw merge it always was.
    if (!ctx) return merged;
    // Keys the patch INTRODUCED. A skipped type (opportunity, goto, custom_code, …) warns only for
    // these; overwriting keys the wire shape already carries is a same-shape edit (backlog 6).
    const novelKeys = Object.keys(attrPatch ?? {}).filter((k) => !(k in (t.attributes ?? {})));
    const { attributes, warnings } = normalizeStoredAttributes(merged, ctx, { novelKeys });
    for (const w of warnings) ctx.warn?.(w);
    return { ...merged, attributes: attributes ?? merged.attributes };
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: [stepId], deletedSteps: [] } };
}

// Graph fields a RETYPE preserves byte-for-byte. This list is the whole safety argument
// for the op: a retype changes what a step DOES, never where it sits, so there is zero
// graph churn — no delete-and-reinsert, no rewiring, no re-parenting. Anything that
// walked into this workflow before the edit walks the identical path after it.
export const RETYPE_PRESERVED_FIELDS = ['id', 'order', 'next', 'parent', 'parentKey'];
export const RETYPE_CARRIED_FIELDS = ['parentContainerId', 'comments'];
export const RETYPE_SAME_TYPE_FIELDS = ['stepIndex', 'integrationAccountId'];

// Retype an existing step IN PLACE: swap its `type` and its ENTIRE `attributes` object,
// keeping the five graph fields above untouched.
//
// Why this is a dedicated op and not a relaxation of modifyStep's PROTECTED_STEP_FIELDS:
// `type` sits in that set because changing it WITHOUT replacing `attributes` in the same
// operation leaves an invalid step — the old type's attribute keys stranded under a new
// type that has no idea what they mean. A dedicated op can REQUIRE the replacement (the
// driver refuses a retypeStep with no `attributes`), so the hazard cannot occur; loosening
// modifyStep would have made a fail-closed guard conditional, which is how such guards
// stop being ones. It also reads as what it is in a preview and a diff.
//
// `compiledEntry` is a freshly compiled step for the NEW type — the same compile() output
// an add op splices in, so a retyped step is byte-identical to a newly built one of that
// type (marketplace resolution, required-input enforcement, envelope keys and all).
//
// ATTRIBUTES ARE REPLACED, NEVER MERGED — that is the point. A merge leaves the old type's
// keys behind: converting an `sms` to a WhatsApp marketplace step with a merge strands a
// stale `body` next to the new `message`, and the builder renders whichever it finds.
// The same argument applies one level up, at the step's TOP level: the base here is the
// compiled entry, not the old step, so a structural field the OLD type carried and the new
// one does not (`workflowsActionType`, a native `stepIndex`) is dropped rather than
// inherited. The one deliberate carry-over is `advanceCanvasMeta` — the native pause flag
// is orthogonal to type, and a disabled step must not silently switch itself back on.
export function retypeStep(templates, stepId, compiledEntry) {
  const old = requireStep(templates, stepId, 'retypeStep');
  if (isLeg(old)) throw new Error(`retypeStep: '${old.name ?? stepId}' is a branch, not a step: it cannot become one. Name a step inside it, or the container.`);
  // A container's `next` is its BRANCH ARRAY. Retyping one would either strand its branch
  // entries under a type that has no branches, or overwrite the array outright — the same
  // orphan-the-subgraph failure insertAfter refuses.
  if (Array.isArray(old.next))
    throw new Error(`retypeStep: '${old.name ?? stepId}' is a container — its next[] is branch wiring, `
      + `not content, and no retype can carry a branch set across types. Delete and rebuild it instead.`);
  const next = { ...compiledEntry };
  for (const k of RETYPE_PRESERVED_FIELDS) {
    if (k in old) next[k] = old[k]; else delete next[k];
  }
  if (old.advanceCanvasMeta !== undefined) next.advanceCanvasMeta = old.advanceCanvasMeta;
  // Type-agnostic step facts carry over too: loop membership (`parentContainerId`, which the runtime reads), the
  // step's notes, and a `cat` the new type does not set. Type-SCOPED facts carry only when the type is unchanged:
  // `stepIndex` numbers the step among its own type (a changed type is numbered afresh by the edit driver), and an
  // `integrationAccountId` belongs to the old type's app. (Completeness sweep 2026-09-29 §3 #2.)
  for (const k of RETYPE_CARRIED_FIELDS) if (old[k] !== undefined) next[k] = old[k];
  if (old.cat !== undefined && next.cat === undefined) next.cat = old.cat;
  const sameType = old.type === next.type;
  for (const k of RETYPE_SAME_TYPE_FIELDS) {
    if (sameType && old[k] !== undefined) next[k] = old[k];
    // The compiled entry brings a number of its own. Another type is numbered by the edit driver; the same type with no number
    // keeps none, because other steps read it as it is (bl-1567).
    else if (k === 'stepIndex') delete next.stepIndex;
  }
  // Fail CLOSED on the invariant rather than merely intending it. This is the check the
  // hand-rolled migration script ran before it would commit, kept here so the engine can
  // never quietly acquire a code path that moves a step while claiming to retype it.
  const drifted = RETYPE_PRESERVED_FIELDS
    .filter((k) => JSON.stringify(old[k] ?? null) !== JSON.stringify(next[k] ?? null));
  if (drifted.length)
    throw new Error(`retypeStep: graph field(s) ${drifted.map((k) => `'${k}'`).join(', ')} changed on `
      + `'${old.name ?? stepId}' — a retype must leave the graph byte-identical. Refusing to commit.`);
  return {
    templates: templates.map((t) => (t.id === stepId ? next : t)),
    diff: { createdSteps: [], modifiedSteps: [stepId], deletedSteps: [] },
  };
}

// The marketplace step counter, read off a templates[] array.
//
// 🔴 `meta.stepIndexCounter[<action key>]` is a HIGH-WATER MARK, not a running total.
// ACCUMULATING onto the stored value across edits sends it to 24 for 12 steps (live-caught
// on a hand-rolled client migration), and the builder renders the canvas `#N` prefix off
// `stepIndex` — so a wrong counter is visible, wrong numbering on the canvas. Recomputing
// from the templates themselves is the only shape that is idempotent across re-runs.
export function marketplaceStepIndexCounter(templates) {
  const counter = new Map();
  for (const t of templates ?? []) {
    if (t?.isMarketplaceAction !== true || !t.type) continue;
    counter.set(t.type, Math.max(counter.get(t.type) ?? 0, Number(t.stepIndex) || 0));
  }
  return counter;
}

// Number the steps an edit CREATED (and a retype that changed a step's type), never the ones already there.
//
// The builder numbers a step once, when it is placed: a new step takes `meta.stepIndexCounter[type] + 1`
// (utils/step_index.ts:33-46, states/app.ts:964) and a pasted one the highest stored index of its type + 1
// (use-copy-paste-listener.ts:315-324). It never renumbers. A `{{<key>.N.field}}` merge tag names step N of its
// type, so renumbering untouched steps silently repoints every such tag. This used to renumber EVERY marketplace
// step by array order whenever an edit touched one (completeness sweep 2026-09-29 §3 #1).
//
// Base per type = max(stored counter, highest index on a step NOT being numbered); each numbered step takes base+1,
// base+2, … in templates order. Returns the ids whose stepIndex changed so the caller marks them modified.
export function numberNewSteps(templates, numberIds, storedCounter = {}) {
  const high = new Map();
  for (const t of templates ?? []) {
    if (!requiresStepIndex(t) || numberIds.has(t.id) || !Number.isFinite(Number(t.stepIndex)) || t.stepIndex === null) continue;
    high.set(t.type, Math.max(high.get(t.type) ?? 0, Number(t.stepIndex)));
  }
  const running = new Map();
  const changed = [];
  const out = (templates ?? []).map((t) => {
    if (!numberIds.has(t.id) || !requiresStepIndex(t)) return t;
    const base = running.get(t.type) ?? Math.max(Number(storedCounter?.[t.type]) || 0, high.get(t.type) ?? 0);
    const n = base + 1;
    running.set(t.type, n);
    if (t.stepIndex === n) return t;
    changed.push(t.id);
    return { ...t, stepIndex: n };
  });
  return { templates: out, changed, counter: running };
}

// w6d-5 (bl-435): a copied step keeps the stepIndex of its SOURCE, and a {{<type>.N.<field>}} merge tag inside the same copied insert names
// that source index. When numbering gives a copy a new index, those tags follow it: {{custom_code.1.output.x}} → {{custom_code.2.output.x}}.
// Only the steps the edit CREATED are rewritten, and only references to an index a created step carried. A source index carried by two
// created steps is ambiguous and is not rewritten. The target's own references are untouched (they are not in the copied insert).
export function renumberCopiedReferences(templates, createdIds, oldIndexById) {
  const byType = new Map();   // type -> Map(oldIndex -> newIndex | null when ambiguous)
  for (const t of templates ?? []) {
    if (!createdIds.has(t.id) || !requiresStepIndex(t)) continue;
    const old = oldIndexById.get(t.id);
    if (!Number.isFinite(Number(old)) || old === null || !Number.isFinite(Number(t.stepIndex))) continue;
    if (!byType.has(t.type)) byType.set(t.type, new Map());
    const m = byType.get(t.type);
    m.set(Number(old), m.has(Number(old)) ? null : Number(t.stepIndex));
  }
  const map = new Map();      // `${type}:${old}` -> new, one lookup per reference (a single pass, so a rewritten index is never rewritten again)
  for (const [type, m] of byType) for (const [old, neu] of m) if (neu !== null && neu !== old) map.set(`${type}:${old}`, neu);
  if (!map.size) return templates;
  const rewrite = (v) => {
    if (typeof v === 'string') {
      return v.replace(/\{\{(\s*)([A-Za-z0-9_-]+)\.(\d+)\./g, (m, sp, type, n) => {
        const neu = map.get(`${type}:${n}`);
        return neu === undefined ? m : `{{${sp}${type}.${neu}.`;
      });
    }
    if (Array.isArray(v)) return v.map(rewrite);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, rewrite(x)]));
    return v;
  };
  return templates.map((t) => (createdIds.has(t.id) && t.attributes ? { ...t, attributes: rewrite(t.attributes) } : t));
}

// The per-type HIGH-WATER mark over every numbered step (marketplace and native), for meta.stepIndexCounter.
export function stepIndexHighWater(templates) {
  const counter = new Map();
  for (const t of templates ?? []) {
    if (!requiresStepIndex(t) || !t.type || !Number.isFinite(Number(t.stepIndex)) || t.stepIndex === null) continue;
    counter.set(t.type, Math.max(counter.get(t.type) ?? 0, Number(t.stepIndex)));
  }
  return counter;
}

// Rename a step. The name is what every downstream reader — the canvas, an export, the
// next human — uses to know what the step does, so leaving it stale after a modifyStep is
// worse than leaving it generic. Whole-templates commit means this needs no transport
// work: the renamed step round-trips like any other modification (proven live on the UK
// account 2026-07-31 — version 14→15, 8 steps intact, attributes byte-identical, the
// workflow stayed published).
export function renameStep(templates, stepId, name) {
  // Named here rather than left to modifyStep's own guard: a bare pass-through reported an
  // unknown id as "modifyStep: no step with id …", naming the op renameStep never called.
  requireStep(templates, stepId, 'renameStep');
  if (typeof name !== 'string' || name.trim() === '')
    throw new Error(`renameStep: 'name' must be a non-empty string (got ${JSON.stringify(name)})`);
  return modifyStep(templates, stepId, {}, { name });
}

// Native GHL per-action pause. The flag lives at the template root (never in
// attributes), and the rest of the step must round-trip byte-for-byte in shape.
function setDisabledWhere(templates, matches, disabled) {
  const desired = disabled === true;
  if (desired) {
    const refused = templates.filter(matches).map(disableRefusal).filter(Boolean);
    if (refused.length) throw new Error(`STEP_NOT_DISABLEABLE: ${refused.join('; ')}`);
  }
  const changed = [];
  const out = templates.map((t) => {
    if (!matches(t) || Boolean(t.advanceCanvasMeta?.isDisabled) === desired) return t;
    changed.push(t.id);
    return {
      ...t,
      advanceCanvasMeta: { ...(t.advanceCanvasMeta ?? {}), isDisabled: desired },
    };
  });
  if (!changed.length) return { templates, diff: emptyDiff() };
  return {
    templates: out,
    diff: { createdSteps: [], modifiedSteps: changed, deletedSteps: [] },
  };
}

export function setStepDisabled(templates, stepId, disabled) {
  requireStep(templates, stepId, 'setStepDisabled');
  return setDisabledWhere(templates, (t) => t.id === stepId, disabled);
}

export function disableStepsByType(templates, type, disabled) {
  return setDisabledWhere(templates, (t) => t.type === type, disabled);
}

// Append newStep to the tail of a BRANCH scope. `branchEntryId` is the branch-entry step
// id (nodeType branch-yes/branch-no, or a transition step for finder/split containers).
//
// Branch membership is derived by WALKING the scope's `next` chain (scopeChain), not by
// filtering on `parent === branchEntryId`. The `parent` field is not reliable enough to
// decide this: the compiler sets it on seven of its eight container types but NOT on a
// nested if_else, and edit-mode runs on harvested workflows whose shape we don't control.
// When the filter missed a node, this fell through to the "empty branch" path and
// overwrote the branch-entry's `next` — silently orphaning the real branch content
// (which, carrying no id in deletedSteps, then rode along in templates[] as dead data).
// The next-chain is the graph's actual source of truth, so walk that.
export function appendToBranch(templates, branchEntryId, newStep) {
  // w6c-3: a Loop is a branch target too: the step goes at the END of its body (see appendToLoopBody).
  const entry = templates.find((t) => t.id === branchEntryId);
  if (entry?.type === 'loop') return appendToLoopBody(templates, entry, newStep);
  const step = { ...newStep, next: null };
  return appendSubgraphToBranch(templates, branchEntryId, { entry: step, templates: [step] });
}

// w6c-3 ({loop: idOrName}, orchestrator decision 2026-11-07): append one step at the END of a loop's body. The step is stamped
// parentContainerId = the loop and parent = the loop (as flattenGraph writes a body step). It hangs off the previous body step,
// or off the loop when the body is empty (as flattenGraph writes the first body step), and runs on to exitNext. The body's old
// last step now runs to it, and it runs to the continuation.
function appendToLoopBody(templates, loop, newStep) {
  if (newStep.type === 'loop' || newStep.kind === 'loop')
    throw new Error(nestedLoopText('appendToBranch', newStep.name ?? 'Loop', loop));
  const cont = exitOf(templates, loop);
  const tail = openBodyTail(templates, loop);
  const step = { ...newStep, next: cont, parentKey: tail ? tail.id : loop.id, parentContainerId: loop.id, parent: loop.id, order: 0 };
  const out = templates.map((t) => {
    if (tail && t.id === tail.id) return { ...t, next: step.id };
    if (!tail && t.id === loop.id) return { ...t, next: step.id };
    if (t.id === cont) return { ...t, parentKey: step.id };   // GHL checks that a step's parentKey is the step whose next names it
    return t;
  });
  out.push(step);
  return { templates: out, diff: { createdSteps: [step.id], modifiedSteps: [tail ? tail.id : loop.id, ...(cont ? [cont] : [])], deletedSteps: [] } };
}

// GHL refuses a loop in a loop. The text names the place that works: after the outer one.
export const nestedLoopText = (label, name, outer) => `${label}: the loop '${name}' cannot sit inside the body of the loop '${outer.name ?? outer.id}' — GHL refuses a nested loop (loop_unsupported_action_error). `
  + `Put it after that loop: {"op":"insertAfter","afterId":"${outer.id}","step":{…}}.`;

/**
 * A loop that an op just placed as one plain step gets its body (bl-1056). What the op put into `next` is what comes AFTER the
 * loop: that goes into exitNext, the loop's own next is its first body step, and the last body step runs on to what follows, as
 * flattenGraph writes it. A body that ends in a container hands over to nothing: there only exitNext names what follows.
 */
export function openLoop(r, sub) {
  if (!sub.isLoop) return r;
  const { id } = sub.entry;
  const body = sub.templates.filter((t) => t.id !== id);
  const cont = r.templates.find((t) => t.id === id).next ?? null;
  const opened = [...r.templates.map((t) => (t.id !== id ? t : { ...t, next: sub.bodyEntry ?? cont, attributes: { ...t.attributes, ...(cont ? { exitNext: cont } : {}) } })), ...body];
  const last = body.length ? bodyTailOf(opened, opened.find((t) => t.id === id)) : null;
  const hands = last && !Array.isArray(last.next) ? last.id : null;
  const templates = !cont ? opened : opened.map((t) => (t.id === hands ? { ...t, next: cont } : t.id === cont ? { ...t, parentKey: hands ?? id } : t));
  return { ...r, templates, diff: { ...r.diff, createdSteps: [...r.diff.createdSteps, ...body.map((t) => t.id)] } };
}

// The step a body goes on from. A body that ends in a container has none: what follows belongs into one of its branches.
function openBodyTail(templates, loop) {
  const tail = bodyTailOf(templates, loop);
  if (tail && Array.isArray(tail.next))
    throw new Error(`appendToBranch: the body of '${loop.name ?? loop.id}' ends in the container '${tail.name ?? tail.id}', which is terminal in its scope. Append to one of ITS branches instead.`);
  return tail;
}

// ---------------------------------------------------------------------------
// Container/multipath splicing (edit-add of a subgraph, not a single step)
//
// A container type (find_opportunity, if_else, workflow_split, the multipath waits…)
// compiles to a SUBGRAPH: an entry node whose `next` is an ARRAY of branch-entry ids,
// plus those branch entries (transition / branch-yes / branch-no nodes) and whatever
// the author hung under them. Splicing one in is not `insertAfter` with a fatter step:
// the container is TERMINAL in its scope, so whatever used to follow the anchor has to
// be RE-SCOPED onto one of the container's branches. Which branch is a semantic choice
// the caller must make (`attachTailTo`) — guessing it silently reroutes live traffic.
//
// Everything here re-points pointers and never copies a node: duplicating a shared tail
// is the defect that once produced ~60 dup templates and got rejected by GHL's publish
// validator with a misleading "Wait for reply doesn't reference the step" error.
// ---------------------------------------------------------------------------

// Walk the TOP-LEVEL chain of one scope from `startId`, following scalar `next`.
// Stops AT a container (array next) — a container is terminal in its scope; its
// branch children live in their own scopes and are not part of this chain.
export function scopeChain(byId, startId) {
  const out = [];
  const seen = new Set();
  let cur = startId ? byId.get(startId) : null;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push(cur);
    if (Array.isArray(cur.next)) break;
    // A loop's next is its body, which is a scope of its own: this one goes on at its exitNext.
    const next = cur.type === 'loop' ? cur.attributes?.exitNext : cur.next;
    cur = typeof next === 'string' ? byId.get(next) : null;
  }
  return out;
}

// A branch's own chain. In a loop the last step of a branch can run on to the step BEHIND the loop: that one is not in the
// branch, so the chain ends before it. Returns the steps, that step, and its loop.
function laneOf(templates, startId) {
  const chain = scopeChain(new Map(templates.map((t) => [t.id, t])), startId);
  const own = new Set(chain.map((n) => n.id));
  const loopOf = new Map(templates.filter((t) => t.type === 'loop' && !own.has(t.id)).map((t) => [t.attributes?.exitNext, t]));
  const at = chain.findIndex((n) => loopOf.has(n.id));
  return at === -1 ? { steps: chain, behind: null, loop: null } : { steps: chain.slice(0, at), behind: chain[at], loop: loopOf.get(chain[at].id) };
}

// The branches a compiled container offers a tail, in `next[]` order. Names come from
// the branch-entry nodes; the stable `__branchKey__` (find_opportunity's
// 'predefined_Opportunity Found') comes from the container's transitions[] and survives
// rename/localization, so it's the durable way to name a branch.
export function branchTargets(entry, templates) {
  const ids = Array.isArray(entry.next) ? entry.next : [];
  const trs = entry.attributes?.transitions ?? [];
  const byId = new Map(templates.map((t) => [t.id, t]));
  return ids.map((id, i) => {
    const node = byId.get(id);
    const tr = trs.find((t) => t.id === id) ?? trs[i];
    return { id, name: node?.name ?? tr?.name ?? null, key: tr?.meta?.__branchKey__ ?? null, nodeType: node?.nodeType ?? null };
  });
}

// Resolve which branch a tail belongs on. Matches an explicit branch id, a
// `__branchKey__`, or a display name. NEVER guesses between multiple branches: on
// find_opportunity the tail belongs on "Opportunity Found" ~always, but "~always" is
// exactly the kind of default that silently sends contacts down Not-Found in the
// exception case. Ambiguity and absence are both errors.
export function resolveBranchTarget(entry, templates, attachTailTo, opLabel = 'insertAfter') {
  // w6c-3 (plan Task 3): a Router lane is named {router: idOrName, branch: name}. The router must be this entry; the branch is
  // then matched as a plain name or id among its lanes.
  if (attachTailTo && typeof attachTailTo === 'object' && !Array.isArray(attachTailTo)) {
    // w6c-3: {loop: idOrName} is the body of that loop (the end of the body is where the tail goes; see appendToLoopBody).
    if (attachTailTo.loop !== undefined) {
      if (entry.type !== 'loop' || (attachTailTo.loop !== entry.id && attachTailTo.loop !== entry.name))
        throw new Error(`${opLabel}: the target loop '${attachTailTo.loop}' is not '${entry.name ?? entry.id}' here.`);
      return { id: entry.id, name: 'Loop body', key: null, nodeType: 'loop-body' };
    }
    if (attachTailTo.router === undefined)
      throw new Error(`${opLabel}: attachTailTo must name a branch of '${entry.type}' — a string, {router, branch} for a Router lane, or {loop} for a loop body.`);
    if (entry.type !== 'router' || (attachTailTo.router !== entry.id && attachTailTo.router !== entry.name))
      throw new Error(`${opLabel}: the target router '${attachTailTo.router}' is not '${entry.name ?? entry.id}' here.`);
    return resolveBranchTarget(entry, templates, attachTailTo.branch, opLabel);
  }
  const targets = branchTargets(entry, templates);
  const list = () => targets.map((t) => `'${t.name}'`).join(', ');
  if (!targets.length) throw new Error(`${opLabel}: '${entry.type}' compiled with no branches to attach the following steps to`);
  if (attachTailTo == null) {
    if (targets.length === 1) return targets[0];
    throw new Error(
      `${opLabel}: '${entry.type}' has ${targets.length} branches and there are steps after '${entry.name ?? entry.id}' that must land on ONE of them — `
      + `pass attachTailTo (options: ${list()}). For find_opportunity that is almost always 'Opportunity Found'.`);
  }
  const hits = targets.filter((t) => t.id === attachTailTo || t.key === attachTailTo || t.name === attachTailTo);
  if (!hits.length) throw new Error(`${opLabel}: no branch '${attachTailTo}' on '${entry.type}' (options: ${list()})`);
  if (hits.length > 1) throw new Error(`${opLabel}: '${attachTailTo}' matches ${hits.length} branches on '${entry.type}' — pass an explicit branch id (${hits.map((h) => h.id).join(', ')})`);
  return hits[0];
}

// Re-scope an existing chain (`tailId` and everything after it in its old scope) onto
// the end of `branchEntryId`'s scope. Pointers only — the nodes keep their ids and are
// never cloned. Their `parent` moves to the branch scope and `order` is renumbered to
// continue the branch's existing chain, which is what flattenGraph would have emitted
// had the author built this shape fresh.
function reScopeTailOntoBranch(templates, branchEntryId, tailId, modified) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const branchEntry = byId.get(branchEntryId);
  const existing = scopeChain(byId, typeof branchEntry.next === 'string' ? branchEntry.next : null);
  const last = existing[existing.length - 1] ?? null;
  if (last && Array.isArray(last.next))
    throw new Error(
      `insertAfter: branch '${branchEntry.name ?? branchEntryId}' already ends in the container '${last.name ?? last.id}', which is terminal in its scope — `
      + `the following steps cannot chain after it. Attach them to a branch of that inner container instead.`);
  const patch = new Map();
  let anchorId = last ? last.id : branchEntryId;
  if (last?.type === 'loop') {   // the branch ends in a loop: what follows goes behind it, not into its body
    const end = bodyTailOf(templates, last);
    patch.set(last.id, { ...(end ? {} : { next: tailId }), attributes: { ...last.attributes, exitNext: tailId } });
    if (end && !Array.isArray(end.next)) { anchorId = end.id; patch.set(end.id, { next: tailId }); }
    modified.add(last.id);
  } else patch.set(anchorId, { next: tailId });
  modified.add(anchorId);
  let order = existing.length;
  // From the end of a loop around this branch on, the steps are behind that loop: they are linked here, and keep their scope.
  const chain = scopeChain(byId, tailId);
  const from = laneOf(templates, tailId).steps.length;
  chain.forEach((n, i) => {
    const p = { ...(patch.get(n.id) ?? {}), ...(i < from ? { parent: branchEntryId, order: order++ } : {}) };
    if (i === 0) p.parentKey = anchorId;
    if (!Object.keys(p).length) return;
    patch.set(n.id, p);
    modified.add(n.id);
  });
  return templates.map((t) => (patch.has(t.id) ? { ...t, ...patch.get(t.id) } : t));
}

// Merge a compiled subgraph's nodes in after re-seating its entry into `position`.
//
// `prepend` puts the subgraph at the FRONT of templates[] instead of the back. That is not
// cosmetic: the BUILDER RESOLVES THE ROOT BY ARRAY POSITION, not by parentKey. Every
// UI-built workflow has its head at templates[0] (verified against a UI-built container
// workflow, 2026-07-19), and compileSubgraph's own head lookup falls back to `tpls[0]`.
// Appending a new HEAD therefore produced a graph that was correct by every pointer check
// — right parentKey, right branches, no orphans, clean round-trip, publish 200 — but whose
// container the canvas silently refused to render, showing the old head as the first step.
// Caught only by opening the builder on a live canary; the unit tests passed because they
// find the head by predicate rather than by position.
function spliceSubgraph(templates, sub, anchorId, position, prepend = false) {
  const entry = { ...sub.entry, ...position };
  if (position.parent == null) delete entry.parent;
  const rest = sub.templates.filter((t) => t.id !== sub.entry.id);
  const existing = templates.map((t) => (anchorId && t.id === anchorId ? { ...t, next: entry.id } : t));
  const out = prepend ? [entry, ...rest, ...existing] : [...existing, entry, ...rest];
  return { out, entry, created: [entry.id, ...rest.map((t) => t.id)] };
}

// Insert a CONTAINER subgraph immediately after `afterId`, re-scoping whatever followed
// the anchor onto the container's `attachTailTo` branch.
export function insertSubgraphAfter(templates, sub, afterId, attachTailTo) {
  const anchor = requireStep(templates, afterId, 'insertAfter');
  if (anchor.type === 'loop') return insertSubgraphAfterLoop(templates, sub, anchor, attachTailTo);
  if (Array.isArray(anchor.next))
    throw new Error(`insertAfter: '${anchor.name ?? afterId}' is a container — it is terminal in its scope. Use appendToBranch with one of its branch ids instead.`);
  return spliceAt(templates, sub, anchor, attachTailTo, scopeOf(anchor));
}

// The container takes the place right behind `anchor`, in the scope `parent`; what stood there goes onto one of its branches.
function spliceAt(templates, sub, anchor, attachTailTo, parent) {
  const tailId = typeof anchor.next === 'string' ? anchor.next : null;
  const { out, entry, created } = spliceSubgraph(templates, sub, anchor.id, {
    parentKey: anchor.id, order: (anchor.order ?? 0) + 1, parent,
  });
  const modified = new Set([anchor.id]);
  const templatesOut = tailId
    ? reScopeTailOntoBranch(out, resolveBranchTarget(entry, out, attachTailTo, 'insertAfter').id, tailId, modified)
    : out;
  return { templates: templatesOut, diff: { createdSteps: created, modifiedSteps: [...modified], deletedSteps: [] } };
}

// A container AFTER a loop: the loop's exitNext names it, and the old continuation goes onto one of its branches. A loop's
// `next` is its body, so splicing there would put the container into the loop and the body under one of its branches (bl-1568).
function insertSubgraphAfterLoop(templates, sub, loop, attachTailTo) {
  const cont = exitOf(templates, loop);
  const last = bodyTailOf(templates, loop);
  const tail = last ? handsOver(templates, loop) : null;   // see insertAfter: a body can end in a container
  const { out, entry, created } = spliceSubgraph(templates, sub, last ? tail?.id ?? null : loop.id, {
    parentKey: tail?.id ?? loop.id, order: (loop.order ?? 0) + 1, parent: loop.parent ?? null,
  });
  const linked = out.map((t) => (t.id === loop.id ? { ...t, attributes: { ...t.attributes, exitNext: entry.id } } : t));
  const modified = new Set([loop.id, ...(tail ? [tail.id] : [])]);
  const templatesOut = cont ? reScopeTailOntoBranch(linked, resolveBranchTarget(entry, linked, attachTailTo, 'insertAfter').id, cont, modified) : linked;
  return { templates: templatesOut, diff: { createdSteps: created, modifiedSteps: [...modified], deletedSteps: [] } };
}

// A container at the END of a loop's body. It is terminal there, so the continuation hangs off the loop again (exitNext).
function appendSubgraphToLoopBody(templates, loop, sub) {
  const cont = exitOf(templates, loop);
  const tail = openBodyTail(templates, loop);
  const { out, created } = spliceSubgraph(templates, sub, tail?.id ?? loop.id, { parentKey: tail?.id ?? loop.id, order: 0, parent: loop.id });
  return { templates: out.map((t) => (t.id === cont ? { ...t, parentKey: loop.id } : t)), diff: { createdSteps: created, modifiedSteps: [tail?.id ?? loop.id, ...(cont ? [cont] : [])], deletedSteps: [] } };
}

// Append a CONTAINER subgraph to the end of the root chain. Nothing follows the root
// tail by definition, so there is no tail to re-scope and attachTailTo is moot.
export function appendSubgraph(templates, sub) {
  const tail = rootTail(templates);
  if (tail && Array.isArray(tail.next))
    throw new Error(terminalAtTheEnd(templates, tail));
  if (tail?.type === 'loop') return insertSubgraphAfterLoop(templates, sub, tail);
  const { out, created } = spliceSubgraph(templates, sub, tail?.id ?? null, {
    parentKey: tail ? tail.id : null, order: tail ? (tail.order ?? 0) + 1 : 0, parent: null,
  });
  return { templates: out, diff: { createdSteps: created, modifiedSteps: tail ? [tail.id] : [], deletedSteps: [] } };
}

// Append a CONTAINER subgraph to the tail of a branch scope. Again nothing follows a
// scope's tail, so there is no tail to re-scope.
export function appendSubgraphToBranch(templates, branchEntryId, sub) {
  const branchEntry = requireStep(templates, branchEntryId, 'appendToBranch');
  if (branchEntry.type === 'loop') return appendSubgraphToLoopBody(templates, branchEntry, sub);
  if (!isLeg(branchEntry)) {
    const name = `'${branchEntry.name ?? branchEntryId}'`;
    throw new Error(Array.isArray(branchEntry.next)
      ? `appendToBranch: ${name} is the container, not a branch of it. Use {containerId: '${branchEntryId}', branch: '<name>'} (branches: ${branchTargets(branchEntry, templates).map((t) => `'${t.name}'`).join(', ')}).`
      : `appendToBranch: ${name} is a step, not a branch. To put a step after it use insertAfter {afterId: '${branchEntryId}'}.`);
  }
  const { steps: existing, behind, loop } = laneOf(templates, typeof branchEntry.next === 'string' ? branchEntry.next : null);
  const last = existing[existing.length - 1] ?? null;
  if (last && Array.isArray(last.next))
    throw new Error(`appendToBranch: branch '${branchEntry.name ?? branchEntryId}' already ends in the container '${last.name ?? last.id}', which is terminal in its scope. Append to one of ITS branches instead.`);
  if (last?.type === 'loop') return insertSubgraphAfterLoop(templates, sub, last);
  const anchorId = last ? last.id : branchEntryId;
  const { out, entry, created } = spliceSubgraph(templates, sub, anchorId, {
    parent: branchEntryId, parentKey: anchorId, order: existing.length,
  });
  // What stood behind the loop hangs under the new step now; a container hands over to nothing, so there it hangs off the loop.
  const runsOn = !Array.isArray(entry.next);
  const linked = !behind ? out : out.map((t) => (t.id === behind.id ? { ...t, parentKey: runsOn ? entry.id : loop.id } : t.id === entry.id && runsOn ? { ...t, next: behind.id } : t));
  return { templates: linked, diff: { createdSteps: created, modifiedSteps: [anchorId, ...(behind ? [behind.id] : [])], deletedSteps: [] } };
}

// ---------------------------------------------------------------------------
// Prepend / insertBefore
//
// Every other add op takes an anchor to sit AFTER, so nothing could become step 1 of an
// existing workflow — a real gap (adding a gate in front of a published workflow had to
// be done by hand in the UI). Two distinct cases hide behind one caller-facing op:
//
//   - `beforeId` has an inbound `next` → this is just insertAfter(that predecessor).
//     One code path, so mid-chain insertBefore inherits every guard insertAfter has.
//   - `beforeId` is the ROOT HEAD → a genuine prepend: the new step takes over as head.
//     For a CONTAINER that means the entire existing workflow becomes the tail and must
//     be re-scoped onto ONE branch. Same `attachTailTo` contract as insertAfter, but the
//     stakes are maximal: here the "tail" is 100% of the workflow's traffic, so a guess
//     would reroute everything. Ambiguity stays an error.
// ---------------------------------------------------------------------------

// Who points AT `id`. A container reaches its branch entries through its `next` ARRAY —
// that is structural wiring, not a chain edge, so it is reported separately and refused.
export function inboundOf(templates, id) {
  const viaBranch = templates.find((t) => Array.isArray(t.next) && t.next.includes(id));
  if (viaBranch) return { pred: viaBranch, viaBranchArray: true };
  return { pred: templates.find((t) => t.next === id) ?? null, viaBranchArray: false };
}

function rootHead(templates) {
  return templates.find((t) => (t.parentKey === null || t.parentKey === undefined) && t.parent == null) ?? null;
}

// The step after a loop hangs under the last body step, and before it is still a place AFTER the loop: between the two.
const loopThatEndsAt = (templates, id) => templates.find((t) => t.type === 'loop' && exitOf(templates, t) === id) ?? null;

function refuseBranchEntry(entry, beforeId, opLabel) {
  throw new Error(
    `${opLabel}: '${entry.name ?? beforeId}' is a BRANCH ENTRY of '${entry.name ?? ''}' — its position is structural `
    + `(the container's next[] is the branch wiring, not a chain), so nothing can be spliced in front of it. `
    + `Use appendToBranch to add steps INSIDE the branch instead.`);
}

// Make a plain step the new head of the root chain. The old head re-parents onto it and
// the whole root scope is renumbered, which is what flattenGraph would have emitted had
// the author built this shape fresh.
export function prependStep(templates, newStep, head = null) {
  const target = head ?? rootHead(templates);
  if (!target)
    throw new Error('prependStep: cannot locate the workflow head step (parentKey null, no parent) — refusing to guess which step is first.');
  const step = { ...newStep, next: target.id, parentKey: null, order: 0 };
  delete step.parent;
  const byId = new Map(templates.map((t) => [t.id, t]));
  const modified = new Set([target.id]);
  const order = new Map();
  scopeChain(byId, target.id).forEach((n, i) => { order.set(n.id, i + 1); modified.add(n.id); });
  const out = templates.map((t) => {
    let n = t;
    if (n.id === target.id) n = { ...n, parentKey: step.id };
    if (order.has(n.id)) n = { ...n, order: order.get(n.id) };
    return n;
  });
  out.unshift(step);
  return { templates: out, diff: { createdSteps: [step.id], modifiedSteps: [...modified], deletedSteps: [] } };
}

// Insert a plain step immediately BEFORE `beforeId`.
export function insertBefore(templates, newStep, beforeId) {
  const target = requireStep(templates, beforeId, 'insertBefore');
  const { pred, viaBranchArray } = inboundOf(templates, beforeId);
  if (viaBranchArray) refuseBranchEntry(target, beforeId, 'insertBefore');
  const ends = loopThatEndsAt(templates, beforeId);
  if (ends) return insertAfter(templates, newStep, ends.id);
  if (pred?.type === 'loop') {
    // X is the loop's first body step, so the new step is the new first one. insertAfter(loop) is the place AFTER the loop.
    if (newStep.type === 'loop' || newStep.kind === 'loop')
      throw new Error(nestedLoopText('insertBefore', newStep.name ?? 'Loop', pred));
    const step = { ...newStep, next: beforeId, parentKey: pred.id, parent: pred.id, parentContainerId: pred.id, order: 0 };
    const out = templates.map((t) => (t.id === pred.id ? { ...t, next: step.id } : t.id === beforeId ? { ...t, parentKey: step.id } : t));
    return { templates: [...out, step], diff: { createdSteps: [step.id], modifiedSteps: [pred.id, beforeId], deletedSteps: [] } };
  }
  if (pred) {
    // A step inserted before X belongs to X's scope. insertAfter takes the PREDECESSOR's scope, and before a lane's first
    // step the predecessor is the lane's transition, whose parent is the container (bl-400).
    const r = insertAfter(templates, newStep, pred.id);
    const created = r.diff.createdSteps[0];
    return { ...r, templates: r.templates.map((t) => {
      if (t.id !== created) return t;
      const { parent, ...rest } = t;
      return target.parent != null ? { ...rest, parent: target.parent } : rest;
    }) };
  }
  return prependStep(templates, newStep, target);
}

// Insert a CONTAINER subgraph immediately BEFORE `beforeId`, re-scoping what it displaces
// onto the container's `attachTailTo` branch.
export function insertSubgraphBefore(templates, sub, beforeId, attachTailTo) {
  const target = requireStep(templates, beforeId, 'insertSubgraphBefore');
  const { pred, viaBranchArray } = inboundOf(templates, beforeId);
  if (viaBranchArray) refuseBranchEntry(target, beforeId, 'insertBefore');
  const ends = loopThatEndsAt(templates, beforeId);
  if (ends) return insertSubgraphAfter(templates, sub, ends.id, attachTailTo);
  if (pred?.type === 'loop') return spliceAt(templates, sub, pred, attachTailTo, pred.id);   // the first body step
  if (pred) return insertSubgraphAfter(templates, sub, pred.id, attachTailTo);
  if (target.parent != null)
    throw new Error(`insertBefore: '${target.name ?? beforeId}' has no inbound edge but sits in a branch scope — the graph is malformed; repair it before editing.`);
  // Root prepend: the container becomes the head and the WHOLE existing chain is the tail.
  // prepend:true is REQUIRED — the new head must land at templates[0] or the builder will
  // not render it (see spliceSubgraph).
  const { out, entry, created } = spliceSubgraph(templates, sub, null, { parentKey: null, order: 0, parent: null }, true);
  const modified = new Set();
  const branch = resolveBranchTarget(entry, out, attachTailTo, 'insertBefore');
  const templatesOut = reScopeTailOntoBranch(out, branch.id, beforeId, modified);
  return { templates: templatesOut, diff: { createdSteps: created, modifiedSteps: [...modified], deletedSteps: [] } };
}

// Move an existing step to sit immediately AFTER `afterId` (reorder). Detaches it from
// its current position (rewiring its predecessor to its old next), then splices it in
// after the anchor, inheriting the anchor's scope. Everything is a modifiedStep (no
// create/delete — the step keeps its id).
export function moveStep(templates, stepId, afterId) {
  const step = requireStep(templates, stepId, 'moveStep');
  const anchor = requireStep(templates, afterId, 'moveStep');
  const isThere = anchor.type === 'loop' ? anchor.attributes?.exitNext === stepId : anchor.next === stepId;   // a loop's next is its body
  // The step after a loop hangs under the last body step already. To move it "after" that step is to move it INTO the loop.
  const intoLoop = isThere && anchor.type !== 'loop' ? loopThatEndsAt(templates, stepId) : null;
  if (stepId === afterId || (isThere && !intoLoop)) return { templates, diff: emptyDiff() };
  // Same trap as insertAfter: a container's `next` is its BRANCH ARRAY. Moving a step
  // "after" one would overwrite that array with a scalar id and orphan every branch —
  // silently, since the orphans carry no id in deletedSteps and just ride along in
  // templates[] as dead data. A container is terminal in its scope.
  if (Array.isArray(anchor.next))
    throw new Error(`moveStep: '${anchor.name ?? afterId}' is a container — it is terminal in its scope, and moving a step after it would orphan its branches. Move the step into one of its branches instead.`);
  if (Array.isArray(step.next))
    throw new Error(`moveStep: '${step.name ?? stepId}' is a container — moving a whole container subgraph is not supported (its branch children would keep pointing into the old scope). Rebuild it at the new position instead.`);
  if (step.type === 'loop')
    throw new Error(`moveStep: '${step.name ?? stepId}' is a loop — its next is its first body step, so a move would leave its body behind. Move the steps before or after it instead.`);
  if (intoLoop) {   // the links stay; the loop goes on one step later, and the step takes the scope of the body
    const cont = typeof step.next === 'string' ? step.next : null;
    const scope = scopeOf(anchor);
    const out = templates.map((t) => {
      if (t.id === intoLoop.id) return { ...t, attributes: { ...t.attributes, exitNext: cont } };
      if (t.id !== stepId) return t;
      const { parent, ...rest } = t;
      return scope != null ? { ...rest, parent: scope } : rest;
    });
    return { templates: out, diff: { createdSteps: [], modifiedSteps: [intoLoop.id, stepId], deletedSteps: [] } };
  }
  const before = templates.find((t) => t.next === stepId);
  // A step behind a loop whose body ends in a container: only the loop's exitNext names it.
  const loopBefore = before ? null : templates.find((t) => t.type === 'loop' && t.attributes?.exitNext === stepId);
  const oldPred = before ?? loopBefore;
  // The workflow's ENTRY step has no predecessor; moving it would make its old successor the
  // new entry, which must also land at templates[0] (lints/entry-step.mjs). Refused rather than
  // half-done: use insertBefore on the old root to put a new head in front of it instead.
  if (!oldPred)
    throw new Error(`moveStep: '${step.name ?? stepId}' has no predecessor (it is the workflow's entry step) — the entry cannot be moved; put a new head in front of it with insertBefore instead.`);
  const stepOldNext = typeof step.next === 'string' ? step.next : null;
  if (anchor.type === 'loop') {
    // After a loop is its continuation, never the head of its body (as insertAfter reads it): take the step out, then insert it.
    const without = templates.filter((t) => t.id !== stepId).map((t) => {
      let n = t;
      if (n.next === stepId) n = { ...n, next: stepOldNext };
      if (n.id === stepOldNext) n = { ...n, parentKey: oldPred.id };
      if (n.type === 'loop' && n.attributes?.exitNext === stepId) n = { ...n, attributes: { ...n.attributes, exitNext: stepOldNext } };
      return n;
    });
    const put = insertAfter(without, step, afterId);
    const at = new Map(put.templates.map((t) => [t.id, t]));
    return { templates: templates.map((t) => at.get(t.id)), diff: { createdSteps: [], modifiedSteps: [...new Set([oldPred.id, ...(stepOldNext ? [stepOldNext] : []), stepId, ...put.diff.modifiedSteps])], deletedSteps: [] } };
  }
  const anchorOldNext = typeof anchor.next === 'string' ? anchor.next : null;
  const modified = new Set();
  // Every `next` edge that moves takes its `parentKey` with it — parentKey is the stored
  // BACK-pointer to the same edge, and GHL's save validator rejects the document
  // (INVALID_STRUCTURE, next/parentKey mismatch) when the two disagree. The op used to re-link
  // `next` only, so nothing ever committed and the preview looked clean (D-15, D-64: every
  // reorder on the rails was done as deleteStep + insertBefore instead).
  const out = templates.map((t) => {
    if (t.id === oldPred.id && !loopBefore) { modified.add(t.id); t = { ...t, next: stepOldNext }; }
    // The step after a loop moves away: the loop goes on to the step behind it.
    if (t.type === 'loop' && t.attributes?.exitNext === stepId) { modified.add(t.id); t = { ...t, attributes: { ...t.attributes, exitNext: stepOldNext } }; }
    if (t.id === afterId) {
      modified.add(t.id);
      t = { ...t, next: stepId };
      // moving a step FORWARD onto its own successor: the anchor's predecessor is now the
      // moved step's old predecessor
      if (stepOldNext === afterId) t.parentKey = oldPred.id;
    }
    if (t.id === stepId) {
      modified.add(t.id);
      t = { ...t, next: anchorOldNext, parentKey: afterId };
      if (scopeOf(anchor) != null) t.parent = scopeOf(anchor); else delete t.parent;
    }
    // the step that used to follow the moved one now follows the moved one's old predecessor
    if (stepOldNext && t.id === stepOldNext && t.id !== afterId) { modified.add(t.id); t = { ...t, parentKey: oldPred.id }; }
    // the step that used to follow the anchor now follows the moved step
    if (anchorOldNext && t.id === anchorOldNext && t.id !== stepId) { modified.add(t.id); t = { ...t, parentKey: stepId }; }
    return t;
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: [...modified], deletedSteps: [] } };
}

// Add a new conditional branch to an existing if_else container. Mirrors the compiler's
// branch shape: a new branch-entry step (nodeType branch-yes), inserted into the
// container's next[] and attributes.branches[] BEFORE the else (which stays last), with
// every branch-entry's sibling[]/order kept in sync. `idGen` mints the new step id.
export function addBranch(templates, containerId, { name, conditions = [] }, idGen) {
  const container = requireStep(templates, containerId, 'addBranch');
  if (container.type === 'conversationai_ai_splitter' && Array.isArray(container.next)) return addSplitterBranch(templates, container, { name, conditions }, idGen);
  if (container.nodeType !== 'condition-node' || !Array.isArray(container.next))
    throw new Error(`addBranch: '${container.name ?? containerId}' is not an if/else container (nodeType `
      + `${container.nodeType ?? 'none'}) — addBranch takes the CONDITION NODE's id (or an AI SPLITTER's id), not a branch entry or a linear step.`);
  const newId = idGen();
  const next = [...container.next];
  const branches = [...(container.attributes?.branches || [])];
  const elseIdx = next.length - 1;                 // the else/branch-no (None) is always last
  next.splice(elseIdx, 0, newId);                  // insert the conditioned branch before None
  // Mirror the compiler's runtime-correct branch shape: a segment with a generated
  // __segmentId + fully-enriched conditions (not the bare authored tuple).
  branches.splice(elseIdx, 0, {
    id: newId, name,
    segments: conditions.length ? [{ __segmentId: idGen(), operator: 'and', conditions: conditions.map((c) => expandCondition(c, { idGen })) }] : [],
    operator: 'and',
    showErrors: false, branchNameError: 'Branch name cannot be empty!',
  });
  const allIds = next;
  const newEntry = {
    id: newId, type: 'if_else', name, order: next.indexOf(newId),
    parent: containerId, parentKey: containerId, cat: 'conditions', comments: [],
    sibling: allIds.filter((x) => x !== newId), nodeType: 'branch-yes',
    // the editor needs the real non-empty branch-yes attributes, NOT `{}`
    attributes: { if: false, conditionName: 'Condition', operator: 'and', branches: [] }, next: null,
  };
  const modified = [containerId];
  const out = templates.map((t) => {
    if (t.id === containerId) return { ...t, next, attributes: { ...t.attributes, branches } };
    if (t.parent === containerId && allIds.includes(t.id)) {
      modified.push(t.id);
      return { ...t, sibling: allIds.filter((x) => x !== t.id), order: next.indexOf(t.id) };
    }
    return t;
  });
  out.push(newEntry);
  return { templates: out, diff: { createdSteps: [newId], modifiedSteps: modified, deletedSteps: [] } };
}

// Add an intent branch to a Conversation-AI SPLITTER. Mirrors the compiler's splitter shape
// (compiler.mjs): one `attributes.transitions[]` row `{id, name, fields:{}, meta:{},
// conditionType:'user-defined'}` plus its own `type:'transition'` node under the container; the
// LLM routes on the branch NAME (against attributes.description), so `conditions` are not part
// of this shape and are refused rather than stored somewhere they would never be read. New
// branches go LAST — "No condition met" stays first, as the compiler emits it. Until this
// existed every new intent on a live flow bot was a hand-authored full-document PUT (Deposit
// S17 negatives, 2026-09-05), the most error-prone edit on the rails.
function addSplitterBranch(templates, container, { name, conditions = [] }, idGen) {
  if (typeof name !== 'string' || !name.trim())
    throw new Error(`addBranch: a splitter branch needs a 'name' — the splitter routes on the branch name and its description; there is no condition row.`);
  if (Array.isArray(conditions) && conditions.length)
    throw new Error(`addBranch: '${container.name ?? container.id}' is an AI splitter — its branches carry no conditions (the LLM routes on the branch name against attributes.description). Drop 'conditions', or put the routing hint in the name.`);
  const newId = idGen();
  const next = [...container.next, newId];
  const rows = [...(container.attributes?.transitions ?? [])];
  rows.push({ id: newId, name, fields: {}, meta: {}, conditionType: 'user-defined' });
  const entry = {
    id: newId, type: 'transition', name, cat: 'transition',
    parentKey: container.id, parent: container.id, order: next.length - 1, attributes: {}, next: null,
  };
  const out = templates.map((t) => (t.id === container.id
    ? { ...t, next, attributes: { ...t.attributes, transitions: rows } }
    : t));
  out.push(entry);
  return { templates: out, diff: { createdSteps: [newId], modifiedSteps: [container.id], deletedSteps: [] } };
}

// Delete a whole container (if_else / workflow_split / finder) and EVERYTHING under it —
// all branch-entries, their children, and any nested containers. Rewires the container's
// predecessor to null (a container is terminal in its scope — branches don't re-merge).
// Everything removed goes in deletedSteps.
export function deleteContainer(templates, containerId) {
  const head = requireStep(templates, containerId, 'deleteContainer');
  // w6c-3 (QA probe): a Loop goes with its body only; its continuation is re-attached to the loop's predecessor, not deleted.
  if (head.type === 'loop') return deleteLoopWithBody(templates, head);
  if (!Array.isArray(head.next)) {
    throw new Error(isLeg(head) ? `deleteContainer: '${head.name ?? containerId}' is a branch, not a container. ${branchHint(templates, head, 'deleteBranch')}`
      : `deleteContainer: '${head.name ?? containerId}' (${head.type}) is not a container. To delete this one step use deleteStep {stepId: '${containerId}'}.`);
  }
  const remove = insideOf(templates, containerId);
  refuseHolders(templates, remove, `deleteContainer: '${head.name ?? containerId}' or a step inside it is`);
  const pred = templates.find((t) => t.next === containerId);
  const out = templates.filter((t) => !remove.has(t.id)).map((t) => (pred && t.id === pred.id ? { ...t, next: null } : t));
  const mended = mendLoopEnds(out, loopsAround(templates, containerId), remove);
  return { templates: mended.templates, diff: { createdSteps: [], modifiedSteps: [...new Set([...(pred ? [pred.id] : []), ...mended.changed])], deletedSteps: [...remove] } };
}

// Dissolve a container, keeping ONE lane (bl-387): the kept branch's steps take the container's place in its scope; the
// container, every branch node and the other lanes' steps are deleted. For removing a test "gate" If/Else whose go-on lane
// should become top level — moveStep refuses to lift steps out of a container, and deleteContainer takes the lane with it.
export function dissolveContainer(templates, containerId, keep) {
  const container = requireStep(templates, containerId, 'dissolveContainer');
  if (!Array.isArray(container.next))
    throw new Error(`dissolveContainer: '${container.name ?? containerId}' is not a container — pass the if/else (or finder / splitter) step's id.`);
  if (keep == null || keep === '') throw new Error('dissolveContainer: name the branch to keep (`keep`: its display name, __branchKey__, or branch id).');
  const targets = branchTargets(container, templates);
  const list = () => targets.map((t) => `'${t.name}'`).join(', ');
  const hits = targets.filter((t) => t.id === keep || t.key === keep || t.name === keep);
  if (!hits.length) throw new Error(`dissolveContainer: no branch '${keep}' on '${container.name ?? containerId}' (branches: ${list()})`);
  if (hits.length > 1) throw new Error(`dissolveContainer: '${keep}' matches ${hits.length} branches — pass the branch id (${hits.map((h) => h.id).join(', ')})`);
  const byId = new Map(templates.map((t) => [t.id, t]));
  const entry = byId.get(hits[0].id);
  const all = insideOf(templates, containerId);
  const kept = insideOf(templates, hits[0].id);
  kept.delete(hits[0].id);
  const laneFirst = typeof entry?.next === 'string' && kept.has(entry.next) ? entry.next : null;
  const remove = new Set([...all].filter((id) => !kept.has(id)));
  refuseHolders(templates, remove, 'dissolveContainer: steps being removed are');
  const pred = templates.find((t) => t.next === containerId);
  const modified = new Set(pred ? [pred.id] : []);
  const out = templates.filter((t) => !remove.has(t.id)).map((t) => {
    let n = t;
    if (pred && n.id === pred.id) n = { ...n, next: laneFirst };
    if (n.parent === entry.id && kept.has(n.id)) {
      const { parent, ...rest } = n;
      n = container.parent != null ? { ...rest, parent: container.parent } : rest;
      modified.add(n.id);
    }
    if (n.id === laneFirst) { n = { ...n, parentKey: container.parentKey ?? null }; modified.add(n.id); }
    return n;
  });
  // the entry is templates[0], not the parentKey-less step (F5-34)
  if (templates[0]?.id === containerId && laneFirst) {
    const i = out.findIndex((t) => t.id === laneFirst);
    if (i > 0) out.unshift(...out.splice(i, 1));
  }
  const mended = mendLoopEnds(out, loopsAround(templates, containerId), remove);
  return { templates: mended.templates, diff: { createdSteps: [], modifiedSteps: [...new Set([...modified, ...mended.changed])], deletedSteps: [...remove] } };
}

// Delete ONE branch of a container, and everything under it. The builder's own "delete branch"
// does the same (EDIT-OPS §4: a deleted branch's subtree vanishes, it is not re-parented). Only
// AUTHOR-DEFINED branches can go: an if/else CONDITIONED branch, or a user-defined branch of an AI
// splitter / AI decision maker. Refused, each by name:
//   • the if/else None (else) branch — the builder always renders it; there is no condition-node
//     without one;
//   • the LAST conditioned branch of an if/else — the container then routes nothing; use
//     deleteContainer;
//   • a PRE-DEFINED branch (a finder's Found/Not Found, a booking node's two, a splitter's
//     "No condition met", the decision maker's Default Branch) — GHL generates those, the step
//     does not work without them;
//   • a workflow_split path — its weights must be re-balanced to 100 in the same write, which is a
//     decision this op will not make for you.
// `branch` is the display name, the stable __branchKey__, or the branch-entry id — never guessed:
// a name two branches share is refused.
export function deleteBranch(templates, containerId, branch) {
  const container = requireStep(templates, containerId, 'deleteBranch');
  if (!Array.isArray(container.next))
    throw new Error(`deleteBranch: '${container.name ?? containerId}' is not a container — deleteBranch takes the CONTAINER's id (the if/else condition node, AI splitter or AI decision maker).`);
  if (branch == null || branch === '')
    throw new Error(`deleteBranch: name the branch to delete — its display name, __branchKey__, or branch-entry id.`);
  const targets = branchTargets(container, templates);
  const list = () => targets.map((t) => `'${t.name}'`).join(', ');
  const hits = targets.filter((t) => t.id === branch || t.key === branch || t.name === branch);
  if (!hits.length) throw new Error(`deleteBranch: no branch '${branch}' on '${container.name ?? containerId}' (branches: ${list()})`);
  if (hits.length > 1) throw new Error(`deleteBranch: '${branch}' matches ${hits.length} branches on '${container.name ?? containerId}' — pass the branch id (${hits.map((h) => h.id).join(', ')})`);
  const hit = hits[0];
  const byId = new Map(templates.map((t) => [t.id, t]));
  const entry = byId.get(hit.id);
  // w6c-3: a router keeps at least one custom branch. Removing the last custom branch leaves a fallback-only router, which the
  // builder does not build; the caller deletes the router instead.
  if (container.type === 'router') {
    const rbs = container.attributes?.branches ?? [];
    const customs = rbs.filter((b) => (b.branchType ?? 'custom') === 'custom');
    const target = rbs.find((b) => b.id === hit.id);
    if ((target?.branchType ?? 'custom') === 'custom' && customs.length <= 1)
      throw new Error(`deleteBranch: '${hit.name}' is the only custom branch of '${container.name ?? containerId}' — a router keeps at least one custom branch. deleteStep takes single steps out of the branch. deleteContainer takes the router with every branch and step in it: ask the user before you use it.`);
  }

  let containerPatch;
  if (container.nodeType === 'condition-node') {
    if (entry?.nodeType === 'branch-no' || entry?.attributes?.else === true)
      throw new Error(`deleteBranch: '${hit.name}' is the None (else) branch of '${container.name ?? containerId}' — every if/else keeps one. deleteStep takes its steps out one by one. deleteContainer takes the whole if/else with every branch and step in it: ask the user before you use it.`);
    const conditioned = (container.attributes?.branches ?? []);
    if (conditioned.length <= 1)
      throw new Error(`deleteBranch: '${hit.name}' is the LAST conditioned branch of '${container.name ?? containerId}' — without it the if/else routes nothing. dissolveContainer {containerId: '${containerId}', keep: '<branch>'} removes the if/else and keeps the steps of the branch you name (branches: ${list()}). deleteContainer takes every branch and step in it: ask the user before you use it.`);
    containerPatch = { next: container.next.filter((id) => id !== hit.id),
      attributes: { ...container.attributes, branches: conditioned.filter((b) => b.id !== hit.id) } };
  } else if (container.type === 'workflow_split') {
    throw new Error(`deleteBranch: '${container.name ?? containerId}' is a split — removing a path means re-balancing the remaining weights to 100 in the same write, which this op does not decide for you. Set the weights in the HighLevel builder, or ask the user whether the whole split may go (deleteContainer takes every path and step in it).`);
  } else {
    const row = (container.attributes?.transitions ?? []).find((x) => x.id === hit.id);
    if (!row || row.conditionType !== 'user-defined')
      throw new Error(`deleteBranch: '${hit.name}' on '${container.type}' is a PRE-DEFINED branch — GHL generates it and the step does not work without it. Only author-defined branches can be deleted (branches: ${list()}).`);
    containerPatch = { next: container.next.filter((id) => id !== hit.id),
      attributes: { ...container.attributes, transitions: container.attributes.transitions.filter((x) => x.id !== hit.id) } };
  }

  const remove = insideOf(templates, hit.id);
  refuseHolders(templates, remove, `deleteBranch: a step in '${hit.name}' is`);
  const remaining = containerPatch.next;
  const modified = [containerId];
  const out = templates.filter((t) => !remove.has(t.id)).map((t) => {
    if (t.id === containerId) return { ...t, ...containerPatch };
    // the surviving branch entries: order follows next[], and an if/else entry's sibling[] lists the others
    if (remaining.includes(t.id) && (t.parent === containerId || t.parentKey === containerId)) {
      modified.push(t.id);
      const u = { ...t, order: remaining.indexOf(t.id) };
      if (Array.isArray(t.sibling)) u.sibling = remaining.filter((x) => x !== t.id);
      return u;
    }
    return t;
  });
  const mended = mendLoopEnds(out, loopsAround(templates, containerId), remove);
  return { templates: mended.templates, diff: { createdSteps: [], modifiedSteps: [...new Set([...modified, ...mended.changed])], deletedSteps: [...remove] } };
}

// The opportunity-association invariant on the EDIT path (compile()'s
// checkOpportunityAssociation never sees edits — edit-mode mutates compiled
// templates directly). Same rule, template-graph flavor: an opportunity-requiring
// step is only legal where an opportunity is guaranteed — rootAssoc (the caller
// verified ALL the workflow's triggers are opportunity-based), a create step
// earlier on the chain, or a find_opportunity "Opportunity Found" scope. Lexical
// per scope like the IR checker: goto edges don't propagate, containers are
// terminal in their scope (branches don't re-merge).
export function checkOpportunityAssociationTemplates(templates, rootAssoc = false) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const walkChain = (startId, assoc) => {
    let cur = startId != null ? byId.get(startId) : null;
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (REQUIRES_OPPORTUNITY.has(cur.type) && !assoc)
        throw new IRError('OPP_UNASSOCIATED',
          `step '${cur.name ?? cur.id}' (${cur.id}) updates an opportunity but none is associated on its path — ` +
          `add an internal_create_opportunity (a native create_opportunity does NOT bind its card) or a ` +
          `find_opportunity Found scope before it, or pass assumeAssociated:true ` +
          `if ALL the workflow's triggers are opportunity-based.`);
      if (CREATES_OPPORTUNITY.has(cur.type)) assoc = true;
      if (Array.isArray(cur.next)) {
        // container: recurse into each branch-entry/transition scope. Only
        // find_opportunity's "Opportunity Found" scope guarantees an opportunity.
        const trs = cur.attributes?.transitions ?? [];
        // stable pre-defined key first (survives rename/localization in harvested
        // workflows), then display name, then position (Found is always first).
        const foundId = cur.type === 'find_opportunity'
          ? (trs.find((t) => t.meta?.__branchKey__ === 'predefined_Opportunity Found')
             ?? trs.find((t) => t.name === 'Opportunity Found') ?? trs[0])?.id ?? null : null;
        for (const bid of cur.next) {
          const entry = byId.get(bid);
          if (!entry) continue;
          walkChain(typeof entry.next === 'string' ? entry.next : null, bid === foundId ? true : assoc);
        }
        return; // terminal in this scope
      }
      cur = typeof cur.next === 'string' ? byId.get(cur.next) : null;
    }
  };
  const head = templates.find((t) => (t.parentKey === null || t.parentKey === undefined) && t.parent == null);
  // Fail CLOSED: edit-mode runs on harvested workflows whose head shape isn't
  // guaranteed. If we can't find the root, we can't prove association — refuse
  // rather than silently pass an unassociated update (the exact bug class this
  // check exists to prevent).
  if (!head) {
    if (templates.some((t) => REQUIRES_OPPORTUNITY.has(t.type)))
      throw new IRError('OPP_UNASSOCIATED',
        'cannot locate the workflow head step (parentKey null, no parent) — unable to prove opportunity '
        + 'association for the update step(s) present. Fix the graph or pass assumeAssociated:true.');
    return;
  }
  walkChain(head.id, rootAssoc);
}

// Dead-branch risk: THIS edit created a container that took over an existing chain, and
// one of its branches carries those pre-existing steps while a SIBLING terminates
// immediately at END. That is a near-miss shape seen live — an if_else spliced in front of
// a release workflow put the whole existing chain on one branch and sent the other
// straight to END, so the normal path would never release anything. It is invisible in a
// diff (the branch is simply empty) and only readable off the canvas.
//
// Deliberately NARROW. It cannot know which branch is semantically "normal", so it does
// not try — it reports the choice the author actually made and makes them confirm it.
// Scoped to created containers that DISPLACED something, so:
//   - a fresh build never fires (nothing pre-existing on any branch);
//   - a container appended at a tail never fires (no chain displaced, empty branches are
//     the expected starting state);
//   - a legacy workflow's own asymmetric branches never fire (not created by this edit).
//
// One more exemption, and the reason for it: a branch carrying a PREDEFINED
// `__branchKey__` (find_opportunity's 'predefined_Opportunity Found', and the other
// finder/booking containers) is one whose meaning GHL defines, not the author. The tail
// belongs on Found ~always — resolveBranchTarget says so in as many words — and its
// Not-Found sibling dead-ending is the idiomatic shape, not a near-miss. Only
// AUTHOR-NAMED branches (if_else, workflow_split) are genuinely symmetric, and those are
// exactly where the routing choice is invisible without opening the canvas. Firing on the
// idiomatic case too would train the author to pass the override reflexively, which is
// how a fail-closed guard stops being one.
export function deadBranchRisk(templates, diff) {
  const created = new Set(diff.createdSteps ?? []);
  const byId = new Map(templates.map((t) => [t.id, t]));
  const risks = [];
  for (const t of templates) {
    if (!created.has(t.id) || !Array.isArray(t.next)) continue;
    const targets = branchTargets(t, templates);
    const predefined = new Set(targets.filter((x) => x.key != null).map((x) => x.id));
    const branches = t.next.map((id) => byId.get(id)).filter(Boolean);
    const ended = branches.filter((b) => b.next == null);
    const carrying = branches.filter((b) => typeof b.next === 'string'
      && !predefined.has(b.id)
      && scopeChain(byId, b.next).some((n) => !created.has(n.id)));
    if (ended.length && carrying.length)
      risks.push({
        containerId: t.id, name: t.name ?? t.id,
        carrying: carrying.map((b) => b.name ?? b.id),
        deadEnded: ended.map((b) => b.name ?? b.id),
      });
  }
  return risks;
}

// Build the COMMIT body for an edit. Edits must go through the plain PUT
// /workflow/{loc}/{wid} (the commit path, same as publish) — NOT /auto-save. An
// auto-save on a freshly-built workflow 422s "previous changes were not committed"
// because the build's auto-save session is still pending. The plain PUT with the
// whole GET-back object + edited workflowData + diff arrays commits directly.
// (verified 2026-07-11). Keep the server envelope (version/filePath/etc.) intact.
export function editCommitBody(fresh, newTemplates, diff, uid, opts = {}) {
  // Enforce the opportunity invariant only when THIS edit CREATES an
  // opportunity-requiring step (append/insert) — the real bug class. Gating on
  // modifiedSteps would brick unrelated edits: appending anything after an
  // existing update step marks it modified (wiring), and a legacy workflow's
  // pre-existing violation would then block every edit near it. opts.assumeAssociated
  // skips the check (edit-path analog of the IR's assocGuaranteed). NOT covered:
  // moving an existing update out of a Found scope, or deleting the create step a
  // downstream update depends on (a diff carries only ids, not intent).
  const created = new Set(diff.createdSteps ?? []);
  if (opts.assumeAssociated !== true
      && newTemplates.some((t) => created.has(t.id) && REQUIRES_OPPORTUNITY.has(t.type)))
    checkOpportunityAssociationTemplates(newTemplates, false);
  // w6c-3 (ruling 2026-11-07): an empty Loop body is refused (code loop-body-empty, with the loop's path). A stored empty loop
  // that this edit does not touch passes with a warning, so an unrelated edit is not blocked by a workflow's own shape.
  // Same stepId and still empty = a stored empty loop the write leaves as stored (the rules layer uses the same definition).
  const storedById = new Map((fresh?.workflowData?.templates ?? []).map((t) => [t.id, t]));
  for (const L of newTemplates.filter(isEmptyLoopTemplate)) {
    const was = storedById.get(L.id);
    if (was && isEmptyLoopTemplate(was)) {
      opts.warn?.(`loop-body-empty (stored, kept as stored): the Loop '${stepPathOf(newTemplates, L.id)}' has no actions inside it; GHL's validator refuses it on save.`);
      continue;
    }
    const path = stepPathOf(newTemplates, L.id);
    const e = new IRError('loop-body-empty', `loop-body-empty: the Loop '${path}' has no actions inside it (GHL's validator refuses this on save). Add a step to its body: {"op":"appendToBranch","branchEntryId":"${L.id}","step":{…}}. If the loop has no use any more, ask the user if it may go (deleteStep on the loop; the steps after it stay).`);
    e.path = path;
    throw e;
  }
  // A NAME on an opportunity write is a dead step (F5-09 / T1-1): the build path resolves names to
  // ids, the edit path never does, and GHL stores the word verbatim — the step saves, round-trips
  // clean and moves nothing. `modifyStep` merges an attrPatch straight onto the stored step without
  // ever reaching the compiler, so this commit is the first place that can see it.
  // `touched`/`touchedIds` in this function are declared inside LATER guard blocks, so this owns its set.
  const oppTouched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
  const oppTypes = new Set(['internal_update_opportunity', 'internal_create_opportunity']);
  for (const t of newTemplates) {
    if (!oppTouched.has(t.id) || !oppTypes.has(t.type)) continue;
    // Only a NON-EMPTY name leaks (leakedOppNames). The builder writes `pipeline: null` /
    // `stage: null` on its own update steps, so the old presence test aborted every edit whose
    // scope merely walked past a UI-stored step — and, because it named the step by DISPLAY NAME,
    // pointed at the wrong one of two steps sharing a name (R-57, GROM sandbox 2026-09-02).
    const leaked = leakedOppNames(t.attributes);
    if (leaked.length)
      throw new IRError('UNRESOLVED_NAME',
        `step '${t.id}' ('${t.name ?? t.id}', ${t.type}) carries name key(s) [${leaked.join(', ')}] — the edit `
        + `path does not resolve names to ids, so GHL would store the word and the step would move nothing. `
        + `Author pipelineId/stageId (from list_account_entities), or rebuild through build_workflow, which `
        + `resolves names. If this step was saved from the BUILDER, retypeStep it first in the same `
        + `edit_workflow call — {stepId, step:{type:'update_opportunity', name, attributes:{pipelineId, stageId}}} `
        + `— which recompiles the ids and drops the name keys.`);
  }
  // CONDITION SHAPE on the containers THIS edit touched. Same bypass as the opportunity-name
  // guard above, one layer deeper: `modifyStep` merges an attrPatch straight onto a stored step's
  // `attributes`, so an attrPatch aimed at a condition-node REPLACES `attributes.branches`
  // wholesale — the container keeps its graph wiring and loses `conditionName`, `operator`,
  // `__conditionId` and the compiled condition, and the export still looks tidy.
  //
  // The add paths already refuse this: compile() runs lintConditionShape, which is why
  // insertAfter/appendStep throw COND_SHAPE on a trigger-filter `{field, operator, value}`
  // condition rather than storing a branch no contact can ever match. modifyStep never reaches
  // compile(), so the SAME payload that is refused on one path was stored silently on the other.
  // The refusal already existed; it was simply not wired to the path that needed it.
  //
  // Scoped to touched steps, like every other guard here: a legacy workflow's pre-existing
  // condition residue must not brick an unrelated edit.
  {
    const touched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
    for (const t of newTemplates) {
      if (!touched.has(t.id)) continue;
      for (const b of t.attributes?.branches ?? []) {
        for (const seg of b?.segments ?? []) {
          for (const c of seg?.conditions ?? []) {
            if (!c || typeof c !== 'object') continue;
            try { lintConditionShape(c); } catch (err) {
              throw new IRError('COND_SHAPE',
                `step '${t.id}' ('${t.name ?? t.id}', ${t.type}) would store an unusable condition. `
                + `${err.message} `
                + `An attrPatch is merged onto the stored step WITHOUT the compiler, so it cannot build `
                + `this shape for you and replacing 'branches' drops the branch's identity with it. `
                + `To change a condition, retypeStep the container in the same edit_workflow call so it `
                + `recompiles, or use addBranch for a new conditioned branch.`);
            }
          }
        }
      }
    }
  }

  // FIELD enforcement on the steps THIS edit touched. Steps ADDED by ops were compiled through
  // compile() and its chokepoint already; `modifyStep` merges an attrPatch straight onto a stored
  // step and NEVER reaches the compiler — the long-known bypass (same reason tools.mjs runs
  // lintContactFieldTemplates on the modified set). Scoped to touched steps so a legacy
  // workflow's pre-existing violations on untouched steps never brick unrelated edits.
  // FAIL-OPEN when no catalog is passed: an unwired caller keeps its exact prior behaviour.
  if (opts.catalog) {
    const touched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
    enforceTemplates(newTemplates.filter((t) => touched.has(t.id)), opts.catalog,
      { warn: opts.warn, skipEnforcement: opts.skipEnforcement });
  }

  // Fail CLOSED on a step REFERENCE (goto target, wait reply/email-event lists, goal steps)
  // left dangling by this edit — scoped like the parentKey check below: only refs whose holder
  // was touched, or whose target this edit deleted, can block; legacy residue on untouched
  // steps does not brick unrelated edits. opts.allowDanglingStepRefs is the explicit hatch.
  if (opts.allowDanglingStepRefs !== true) {
    const touchedIds = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
    const deletedIds = new Set(diff.deletedSteps ?? []);
    const bad = danglingStepRefs(newTemplates)
      .filter((d) => touchedIds.has(d.id) || deletedIds.has(d.missing));
    if (bad.length)
      throw new Error(`edit would leave ${bad.length} dangling step reference(s): ` +
        bad.map((b) => `'${b.name ?? b.id}' (${b.type}) ${b.path} → missing '${b.missing}'`).join('; ') +
        `. GHL reports 0 errors on this and renders a broken link. Repoint the reference, or pass allowDanglingStepRefs:true.`);
  }
  // Fail CLOSED on a parentKey that references a deleted/nonexistent step, the way the
  // round-trip verifier fails on duplicate ids. Scope it to steps THIS edit created or
  // modified so a legacy workflow's pre-existing residue doesn't brick unrelated edits —
  // and so the repairParentKeys op (which modifies exactly the orphans) can still run to
  // clean it. Runtime walks `next`, so this is builder hygiene, not a live corruptor
  // (finding 2026-07-17f) — but the builder/validator may not stay forgiving, and a
  // dangling parentKey makes a graph unreadable. Pass allowDanglingParentKeys to override.
  // THE ENTRY STEP MUST BE templates[0]. The runtime enters at array index 0, NOT at the
  // parentKey-less step — proven live 2026-08-29 by runtime logs (F5-34): a root wired correctly
  // by parentKey/next but APPENDED to the end of the array never executed, and the builder drew it
  // as the head the whole time. This is unhatched on purpose where the edit CREATED the problem:
  // there is no legitimate reason to commit a document whose first element is not its entry.
  {
    const entryFindings = lintEntryStep(newTemplates).filter((f) => f.code === 'ENTRY_NOT_FIRST');
    if (entryFindings.length && opts.allowEntryNotFirst !== true) {
      throw new IRError('ENTRY_NOT_FIRST',
        `${entryFindings[0].msg} Move it to index 0 (an insert before the root must unshift, not push), `
        + 'or pass allowEntryNotFirst:true if you are deliberately committing a document the runtime will enter elsewhere.');
    }
  }
  if (opts.allowDanglingParentKeys !== true) {
    const touched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
    const bad = danglingParentKeys(newTemplates).filter((d) => touched.has(d.id));
    if (bad.length)
      throw new IRError('DANGLING_PARENTKEY',
        `edit left ${bad.length} step(s) with a parentKey pointing at a missing step: `
        + bad.map((d) => `'${d.name ?? d.id}' → ${d.parentKey}`).join(', ')
        + `. Add a repairParentKeys op, or pass allowDanglingParentKeys:true to commit anyway.`);
  }
  // Fail CLOSED on a goto THIS edit created or modified that now closes a cycle — the exact
  // shape the build path refuses unconditionally in compile() (goto-loops.mjs). Scoped to
  // touched steps like the parentKey check above: a legacy workflow's pre-existing loop must
  // not brick an unrelated edit near it. Unlike the build-path throw, this one carries a hatch
  // (opts.allowGotoLoops) — the build path authors a fresh workflow with no legitimate reason
  // to emit something GHL will immediately demote to draft, but the edit path runs over
  // harvested legacy data of uncertain provenance, the same reason every sibling guard here
  // (allowDanglingParentKeys, allowDanglingStepRefs, deadBranchAcknowledged) carries one.
  if (opts.allowGotoLoops !== true) {
    const touched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
    const loops = gotoLoops(newTemplates).filter((l) => touched.has(l.id));
    if (loops.length)
      throw new IRError('GOTO_LOOP',
        `edit would leave ${loops.length} goto step(s) jumping BACKWARD to a step that can reach `
        + `them again: ` + loops.map((l) => `'${l.name ?? l.id}' -> '${l.targetName ?? l.target}'`).join('; ')
        + `. GHL detects the cycle server-side, marks the node "Loop Locked", stamps the workflow `
        + `loopIdentified and forces its status to draft — a published workflow silently stops. `
        + `Point the goto forward, or pass allowGotoLoops:true to commit anyway.`);
  }
  // Fail CLOSED on a container this edit spliced in that routes the displaced chain down
  // one branch and a sibling straight to END. The author names the branch, so this is not
  // second-guessing them — it is surfacing a routing decision that is otherwise only
  // visible by opening the canvas. Pass deadBranchAcknowledged once it has been read.
  if (opts.deadBranchAcknowledged !== true) {
    const risks = deadBranchRisk(newTemplates, diff);
    if (risks.length)
      throw new IRError('DEAD_BRANCH',
        risks.map((r) =>
          `'${r.name}' routes the workflow's existing steps down ${r.carrying.map((b) => `'${b}'`).join(', ')} `
          + `while ${r.deadEnded.map((b) => `'${b}'`).join(', ')} ${r.deadEnded.length > 1 ? 'terminate' : 'terminates'} immediately at END`).join('; ')
        + `. Contacts taking the terminating branch reach the end of the workflow and nothing downstream runs. `
        + `Confirm that is intended (or attach steps to it / re-run with a different attachTailTo), then pass deadBranchAcknowledged:true.`);
  }
  // meta.stepIndexCounter, per marketplace action key. Emitted ONLY when this edit
  // actually touched a marketplace step: a native edit on a workflow that happens to
  // contain marketplace steps must not rewrite metadata it had no reason to look at, and
  // a native edit on a native workflow must send exactly the body it sent before this
  // feature existed (`...fresh` carries any pre-existing meta through untouched either way).
  //
  // MERGED over the stored map rather than replacing it — a key whose steps this edit
  // deleted keeps its stored entry, which is what the builder does too. And it is set to
  // the HIGH-WATER MARK read back off the templates, never accumulated onto the stored
  // number: see marketplaceStepIndexCounter.
  // Only the types this edit NUMBERED are written, each as max(stored, high-water): a type whose steps the edit
  // deleted keeps its stored entry, exactly as the builder's counter does.
  const touched = new Set([...(diff.createdSteps ?? []), ...(diff.modifiedSteps ?? [])]);
  const numberedTypes = new Set(newTemplates.filter((t) => requiresStepIndex(t) && touched.has(t.id)).map((t) => t.type));
  const hw = stepIndexHighWater(newTemplates);
  const counter = new Map([...numberedTypes].filter((k) => hw.has(k))
    .map((k) => [k, Math.max(Number(fresh.meta?.stepIndexCounter?.[k]) || 0, hw.get(k))]));
  const editTouchedMarketplace = counter.size > 0;
  // WORKFLOW-LEVEL SETTINGS (the Settings tab) — `updateSettings` ops arrive as opts.settingsPatch.
  // Stored values ⊕ patch go through the same contract the build path uses (settings.mjs): an
  // unknown key or impossible value REFUSES; the result is the exact key set the UI's own Save
  // PUT carries (live-proven 2026-08-22: window + meta.statsView round-trip). No patch → the
  // body below is byte-identical to what it was before this existed (`...fresh` carries the
  // stored settings through untouched).
  const settingsBody = opts.settingsPatch ? settingsCommitFields(fresh, opts.settingsPatch, uid, opts) : {};
  return {
    ...fresh,
    updatedBy: uid,
    status: fresh.status ?? 'draft',
    version: fresh.version,
    triggersChanged: false,
    // Terminals go on the wire with no `next` key — an explicit null is refused by the save
    // validator, including on steps this edit never touched. See terminals.mjs.
    // A legacy add_to_workflow step stored as {workflow_id, type} is missing
    // input_trigger_params, which blocks EVERY save on the workflow, not just this step —
    // same wire-assembly boundary, same reason. See terminals.mjs.
    workflowData: { templates: fillInputTriggerParams(stripNullNext(newTemplates)) },
    ...(counter.size > 0 && editTouchedMarketplace
      ? { meta: { ...(fresh.meta ?? {}),
        stepIndexCounter: { ...(fresh.meta?.stepIndexCounter ?? {}), ...Object.fromEntries(counter) } } }
      : {}),
    ...settingsBody,
    createdSteps: diff.createdSteps, modifiedSteps: diff.modifiedSteps, deletedSteps: diff.deletedSteps,
  };
}

/** The Settings-tab keys as currently stored on a workflow document (what the UI's drawer loads). */
export function settingsFromDoc(doc) {
  return {
    allowMultiple: doc.allowMultiple, allowMultipleOpportunity: doc.allowMultipleOpportunity,
    stopOnResponse: doc.stopOnResponse, autoMarkAsRead: doc.autoMarkAsRead,
    removeContactFromLastStep: doc.removeContactFromLastStep, timezone: doc.timezone,
    window: doc.window ?? null, senderAddress: doc.senderAddress ?? {}, eventStartDate: doc.eventStartDate ?? '',
    scheduledPauseDates: doc.scheduledPauseDates ?? [], workflowNote: doc.workflowNote ?? null,
    statsView: doc.meta?.statsView ?? false,
  };
}

/** Stored settings ⊕ patch → the top-level keys for the commit body (+ meta.statsView merge). */
export function settingsCommitFields(fresh, rawPatch, uid, opts = {}) {
  // The workflow's NAME rides the same top-level PUT as the Settings tab and is edited the same
  // way (ED-09: a whole-record PUT with `name` changed renames; the rename rail is a separate
  // endpoint that bumps `version`, R-66). Builder cap 1–100 characters (R-58): the API stores a
  // longer name, the drawer then refuses to save it.
  const { name, ...patch } = rawPatch ?? {};
  const out = {};
  if (name !== undefined) {
    if (typeof name !== 'string' || !name.trim() || name.length > 100)
      throw new IRError('SETTINGS_VALUE', `updateSettings: settings.name must be a non-empty string of at most 100 characters (the builder's cap) — got ${JSON.stringify(name)}`);
    out.name = name;
  }
  const unknown = Object.keys(patch).filter((k) => !KNOWN_SETTINGS_KEYS.has(k));
  if (unknown.length && opts.skipSettingsCheck !== true)
    throw new IRError('SETTINGS_KEY', `updateSettings: unknown settings key(s) [${unknown.join(', ')}] — known: name, ${[...KNOWN_SETTINGS_KEYS].join(', ')}`);
  const merged = { ...settingsFromDoc(fresh), ...patch };
  // the stored note keeps its authorship; a NEW/changed note is stamped by this edit
  if (typeof patch.workflowNote === 'string' && fresh.workflowNote?.content !== undefined && patch.workflowNote !== fresh.workflowNote.content)
    merged.workflowNote = { ...fresh.workflowNote, content: patch.workflowNote, updatedBy: uid, updatedAt: (opts.now ? new Date(opts.now) : new Date()).toISOString() };
  const { body } = normalizeSettings(merged, {
    uid, now: opts.now, warn: opts.warn, skipSettingsCheck: opts.skipSettingsCheck,
    senderRuleAdvisory: !('senderAddress' in patch),
  });
  const { statsView, ...top } = body;
  Object.assign(out, top);
  if ('statsView' in patch || fresh.meta?.statsView !== undefined) out.meta = { ...(fresh.meta ?? {}), statsView };
  return out;
}

// ─── Action NOTES (the node ⋯ → "Notes" popover; CommentSection.vue) ─────────────────────
// Stored on the step as `comments[]`, newest FIRST (the UI unshifts), each
// `{ id: uuid, userId, timestamp: moment.utc().format() → 'YYYY-MM-DDTHH:mm:ssZ', comment: HTML }`.
// Saved with the workflow — no separate endpoint. The count is not capped (the i18n "max 10"
// key has no consumer). An EDIT of an existing note overwrites userId + timestamp too.
export { stepNoteRecord };
export function addStepNote(templates, stepId, text, opts = {}) {
  const found = templates.find((t) => t.id === stepId);
  if (!found) throw new Error(`addStepNote: no step with id '${stepId}'`);
  const note = stepNoteRecord(text, opts);
  const out = templates.map((t) => (t.id === stepId ? { ...t, comments: [note, ...(Array.isArray(t.comments) ? t.comments : [])] } : t));
  return { templates: out, diff: { createdSteps: [], modifiedSteps: [stepId], deletedSteps: [] }, note };
}

// ─── DUPLICATE a step (the node ⋯ → "Copy action" + "Copy here" on the next plus node) ───
// UI rules (states/node.ts:242-284 cloneNode, PlusNode.vue:116-147 addNode, EDIT-OPS §5/§7):
//   • refused for containers (if_else/split/multipath), workflow_goal, loop (its body lives in
//     sibling templates) and goto (a second goto to the same target is a different intent);
//   • the copy carries name + attributes + advanceCanvasMeta (the DISABLED state travels);
//   • comments (notes) are NOT copied; a fresh id; inserted right after the source by default;
//   • an email built in the email builder gets `attributes.isCloned = true` written on the
//     SOURCE node (the UI mutates the source when you copy it) — mirrored, so the source lands
//     in modifiedSteps; a marketplace copy gets a fresh stepIndex via applyOps' renumbering.
const NOT_DUPLICABLE = new Set(['workflow_goal', 'loop', 'goto', 'if_else', 'workflow_split', 'wait']);
export function duplicateStep(templates, stepId, idGen, { afterId } = {}) {
  const src = templates.find((t) => t.id === stepId);
  if (!src) throw new Error(`duplicateStep: no step with id '${stepId}'`);
  if (Array.isArray(src.next) || NOT_DUPLICABLE.has(src.type) || src.attributes?.convertToMultipath === true || src.attributes?.isHybridAction === true)
    throw new Error(`duplicateStep: '${src.name ?? stepId}' (${src.type}) cannot be copied — the builder hides "Copy action" for containers/multipath waits, goals, loops and gotos. Build the container again instead.`);
  let tpls = templates;
  const modified = [];
  if (src.type === 'email' && src.attributes?.templatesource === 'email-builder' && src.attributes?.isCloned !== true) {
    tpls = tpls.map((t) => (t.id === stepId ? { ...t, attributes: { ...t.attributes, isCloned: true } } : t));
    modified.push(stepId);
  }
  // clone from the (possibly just-marked) source: the UI copies `currentNode.attributes` AFTER
  // markEmailAsCloned ran on it, so the copy carries isCloned too
  const marked = tpls.find((t) => t.id === stepId);
  const { comments, id: _id, next: _n, parentKey: _p, parent: _pa, order: _o, ...rest } = marked;
  const clone = { ...JSON.parse(JSON.stringify(rest)), id: idGen() };
  if (src.advanceCanvasMeta) clone.advanceCanvasMeta = JSON.parse(JSON.stringify(src.advanceCanvasMeta));
  const r = insertAfter(tpls, clone, afterId ?? stepId);
  if (!r.diff.createdSteps?.length) throw new Error(`duplicateStep: insert anchor '${afterId ?? stepId}' not found`);
  return { templates: r.templates, diff: { ...r.diff, modifiedSteps: [...new Set([...(r.diff.modifiedSteps ?? []), ...modified])] }, newId: clone.id };
}

// ─── FIND & REPLACE, tag mode (the magnifier rail panel; components/search-nodes/**) ──────
// The UI's TAG mode is the one non-literal replace: EXACT equality on tag arrays
// (`attributes.tags`, if/else `conditions[].conditionValue` where conditionSubType === 'tags'),
// a case-SENSITIVE string replace on `attributes.customTags`, and — for triggers — the same on
// `conditions[].value` (array → exact swap, string → replace). If the new tag already exists on a
// node the UI offers "the original tag will be removed" → the result is de-duplicated.
// (TEXT mode has no replace in the UI at all; custom-value mode is a substring replace — not here.)
const TAG_CONDITION_SUBTYPES = new Set(['tags']);
function swapInArray(arr, oldTag, newTag) {
  if (!Array.isArray(arr) || !arr.includes(oldTag)) return { arr, changed: false };
  const out = []; for (const v of arr) { const nv = v === oldTag ? newTag : v; if (!out.includes(nv)) out.push(nv); }
  return { arr: out, changed: true };
}
export function replaceTagInTemplates(templates, oldTag, newTag) {
  if (typeof oldTag !== 'string' || !oldTag || typeof newTag !== 'string' || !newTag) throw new Error(`replaceTag needs non-empty 'oldTag' and 'newTag' strings`);
  if (oldTag === newTag) throw new Error(`replaceTag: oldTag and newTag are the same ('${oldTag}') — nothing to do (the UI warns and no-ops)`);
  const modified = [];
  const out = templates.map((t) => {
    let changed = false;
    const attrs = t.attributes && typeof t.attributes === 'object' ? { ...t.attributes } : null;
    if (!attrs) return t;
    const r = swapInArray(attrs.tags, oldTag, newTag); if (r.changed) { attrs.tags = r.arr; changed = true; }
    if (typeof attrs.customTags === 'string' && attrs.customTags.includes(oldTag)) { attrs.customTags = attrs.customTags.split(oldTag).join(newTag); changed = true; }
    if (Array.isArray(attrs.branches)) {
      attrs.branches = attrs.branches.map((b) => {
        if (!Array.isArray(b?.segments)) return b;
        let bChanged = false;
        const segments = b.segments.map((s) => {
          if (!Array.isArray(s?.conditions)) return s;
          const conditions = s.conditions.map((c) => {
            if (!c || !TAG_CONDITION_SUBTYPES.has(c.conditionSubType)) return c;
            if (Array.isArray(c.conditionValue)) { const rr = swapInArray(c.conditionValue, oldTag, newTag); if (rr.changed) { bChanged = true; return { ...c, conditionValue: rr.arr }; } return c; }
            if (c.conditionValue === oldTag) { bChanged = true; return { ...c, conditionValue: newTag }; }
            return c;
          });
          return { ...s, conditions };
        });
        if (bChanged) changed = true;
        return { ...b, segments };
      });
    }
    if (!changed) return t;
    modified.push(t.id);
    return { ...t, attributes: attrs };
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: modified, deletedSteps: [] }, replaced: modified.length };
}
/** Trigger side: conditions[].value — array → exact swap, string → case-sensitive replace. Returns the rewritten conditions or null when untouched. */
// Find & Replace for a CUSTOM FIELD ID — the re-pointing half of a field-type conversion (F5-18:
// dataType is immutable, so a converted field is a NEW id and every reference to the old one must
// move). Only the places a field id actually lives are touched. Merge tags are deliberately NOT:
// they key off fieldKey, which the new field regenerates from its name, so prose is left alone.
export function replaceFieldIdInTemplates(templates, oldId, newId) {
  if (typeof oldId !== 'string' || !oldId || typeof newId !== 'string' || !newId)
    throw new Error("replaceFieldId needs non-empty 'oldId' and 'newId' strings");
  if (oldId === newId) throw new Error(`replaceFieldId: oldId and newId are the same ('${oldId}')`);
  const modified = [];
  let replaced = 0;
  const out = (templates ?? []).map((t) => {
    if (!t?.attributes || typeof t.attributes !== 'object') return t;
    const attrs = { ...t.attributes };
    let changed = false;
    const hit = () => { changed = true; replaced++; };
    // update_contact_field / create_update_contact
    if (Array.isArray(attrs.fields))
      attrs.fields = attrs.fields.map((f) => (f && f.field === oldId ? (hit(), { ...f, field: newId }) : f));
    // opportunity wire rows
    if (Array.isArray(attrs.__customInputFields__))
      attrs.__customInputFields__ = attrs.__customInputFields__.map((r) => (r && r.filterField === oldId ? (hit(), { ...r, filterField: newId }) : r));
    // if_else conditions
    if (Array.isArray(attrs.branches))
      attrs.branches = attrs.branches.map((b) => (!Array.isArray(b?.segments) ? b : ({
        ...b,
        segments: b.segments.map((sg) => (!Array.isArray(sg?.conditions) ? sg : ({
          ...sg,
          conditions: sg.conditions.map((c) => (c && c.conditionSubType === oldId ? (hit(), { ...c, conditionSubType: newId }) : c)),
        }))),
      })));
    if (!changed) return t;
    modified.push(t.id);
    return { ...t, attributes: attrs };
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: modified, deletedSteps: [] }, replaced };
}

// A literal string replace at ONE attribute path (dotted; a `[]` suffix expands an array level),
// optionally scoped to a step type. No regex and no path guessing: the caller says exactly where,
// so a rename in an SMS body cannot silently rewrite a webhook URL.
export function replaceInAttributes(templates, { type, path, find, replace } = {}) {
  if (typeof path !== 'string' || !path) throw new Error('replaceInAttributes needs a path');
  if (typeof find !== 'string' || !find) throw new Error('replaceInAttributes needs a non-empty find string');
  if (typeof replace !== 'string') throw new Error('replaceInAttributes needs a replace string');
  const modified = [];
  let replaced = 0;
  const out = (templates ?? []).map((t) => {
    if (type && t.type !== type) return t;
    if (!t?.attributes || typeof t.attributes !== 'object') return t;
    const attrs = JSON.parse(JSON.stringify(t.attributes));
    let changed = false;
    const visit = (obj, segs) => {
      // An empty segment list is a path that addresses nothing — `''`, `'[]'`, or the tail of a
      // recursion that ran out. Destructuring it gives head === undefined and `head.endsWith`
      // THROWS, which surfaced as ENGINE_ABORT "Cannot read properties of undefined (reading
      // 'endsWith')" and aborted every other op in the same batch. A malformed path is a refusal,
      // never a crash, and one bad op must not take its siblings with it.
      if (!segs.length) return;
      const [head, ...rest] = segs;
      if (head.endsWith('[]')) {
        const arr = obj?.[head.slice(0, -2)];
        if (!Array.isArray(arr)) return;
        // An array of SCALARS — `user_list[]` over assign_user's UserId[]. With no segment left
        // there is no property to descend into, so the element IS the value. Without this the op
        // could only ever reach arrays of OBJECTS, and a snapshot load never remaps user ids
        // (users are not an asset category), which made this the one defect the op could not fix.
        if (!rest.length) {
          arr.forEach((x, i) => {
            if (typeof x === 'string' && x.includes(find)) {
              arr[i] = x.split(find).join(replace);
              changed = true; replaced++;
            }
          });
          return;
        }
        arr.forEach((x) => visit(x, rest));
        return;
      }
      if (rest.length) { if (obj?.[head] && typeof obj[head] === 'object') visit(obj[head], rest); return; }
      if (typeof obj?.[head] === 'string' && obj[head].includes(find)) {
        obj[head] = obj[head].split(find).join(replace);
        changed = true; replaced++;
      }
    };
    visit(attrs, path.split('.'));
    if (!changed) return t;
    modified.push(t.id);
    return { ...t, attributes: attrs };
  });
  return { templates: out, diff: { createdSteps: [], modifiedSteps: modified, deletedSteps: [] }, replaced };
}

export function replaceTagInTriggerConditions(conditions, oldTag, newTag) {
  if (!Array.isArray(conditions)) return null;
  let changed = false;
  const out = conditions.map((c) => {
    if (!c || typeof c !== 'object') return c;
    if (Array.isArray(c.value)) { const r = swapInArray(c.value, oldTag, newTag); if (r.changed) { changed = true; return { ...c, value: r.arr }; } return c; }
    if (typeof c.value === 'string' && c.value.includes(oldTag)) { changed = true; return { ...c, value: c.value.split(oldTag).join(newTag) }; }
    return c;
  });
  return changed ? out : null;
}
