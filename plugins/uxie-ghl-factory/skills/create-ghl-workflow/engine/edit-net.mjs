// The net under every edit (bl-1570): after an op, nothing is gone that the op does not name, nothing is left behind from a
// branch that goes, and nothing is cut off. It throws before anything is written.
//
// It reads the STORED links alone (next, parent, a stored exitNext) and shares nothing with graph-scope.mjs, which works out
// what a delete removes: a check that asks the same function makes the same mistake. Where a loop has no stored end, it does
// not guess one. It refuses when the two do not agree.
//
// No text here may tell anybody to delete a step that the user did not name.
import { IRError } from './ir.mjs';

const isBranch = (t) => t?.type === 'transition' || /^branch-/.test(t?.nodeType ?? '');
const ids = (t) => [].concat(t?.next ?? []).filter((id) => typeof id === 'string' && id);
const nameOf = (t) => `'${t?.name ?? t?.id}'`;
const list = (steps) => steps.map(nameOf).join(', ');

function links(templates) {
  const T = (templates ?? []).filter((t) => t && typeof t === 'object');
  const byId = new Map(T.map((t) => [t.id, t]));
  const namedBy = new Map();
  for (const t of T) for (const n of ids(t)) if (!namedBy.has(n)) namedBy.set(n, t.id);
  const loops = T.filter((t) => t.type === 'loop');
  const hasEnd = (loop) => byId.has(loop.attributes?.exitNext) && !isBranch(byId.get(loop.attributes.exitNext));
  const exits = new Map(loops.filter(hasEnd).map((l) => [l.attributes.exitNext, l.id]));
  /** The steps above a step, nearest first. Behind a stored loop end the next one above is the loop: beside it, not in it.
   *  The first step stands in nothing, whatever is stored on it. */
  const above = (id, up) => {
    const path = [];
    const seen = new Set();
    for (let at = id; at && !seen.has(at);) {
      seen.add(at);
      const behind = exits.get(at);
      const next = behind ?? (at === T[0]?.id ? null : up(at));
      if (next) path.push({ id: next, through: at, beside: behind !== undefined });
      at = next;
    }
    return path;
  };
  const byRun = (id) => namedBy.get(id) ?? byId.get(id)?.parent ?? null;
  const byScope = (id) => byId.get(id)?.parent ?? null;
  /** The branch or step through which `id` stands in `target`, or null. */
  const inside = (id, target, up = byRun) => above(id, up).find((p) => p.id === target && !p.beside)?.through ?? null;
  /** The branch or container a step is stored in. Some documents store no scopes at all: there only the branch that opens with it. */
  const scoped = T.some((t) => isBranch(t) && t.parent != null);
  const placeOf = (t) => (scoped ? t.parent ?? null : namedBy.get(t.id) ?? null);
  return { T, byId, namedBy, loops, hasEnd, above, byRun, byScope, inside, placeOf };
}

/** Every step that a run can come to from the first one. A goto does not count: it is not what holds a step in its place. */
function reached(templates) {
  const byId = new Map((templates ?? []).map((t) => [t?.id, t]));
  const seen = new Set();
  const todo = [templates?.[0]?.id];
  while (todo.length) { const at = todo.pop(); const t = byId.get(at); if (!t || seen.has(at)) continue; seen.add(at); todo.push(...ids(t), ...(t.type === 'loop' ? [t.attributes?.exitNext] : [])); }
  return seen;
}

/** The steps that a run came to before a change, and that no run comes to after it. `alsoNew`: new steps that no run comes to. */
export function cutOffSteps(before, after, { alsoNew = false } = {}) {
  const was = reached(before);
  const old = new Set((before ?? []).map((t) => t?.id));
  const now = reached(after);
  return (after ?? []).filter((t) => !now.has(t.id) && (was.has(t.id) || (alsoNew && !old.has(t.id))));
}

/** What a change takes away: {count, steps: [{id, name, type}]}, or null for nothing. */
export function removedSteps(before, after) {
  const left = new Set((after ?? []).map((t) => t?.id));
  const steps = (before ?? []).filter((t) => t && !left.has(t.id)).map((t) => ({ id: t.id, name: t.name ?? null, type: t.type }));
  return steps.length ? { count: steps.length, steps } : null;
}

/** A whole document that replaces the stored one (repair_workflow): {removes, cutOff, warnings}. It names no op, so nothing is
 *  refused here: the answer says what goes, and what no run would come to. */
export function reviewReplacement(before, after) {
  const removes = removedSteps(before, after);
  const cutOff = cutOffSteps(before, after, { alsoNew: true });
  const warnings = [];
  if (removes) warnings.push(`REPAIR_REMOVES_STEPS: ${removes.count} stored step(s) are not in the document you sent, so this write removes them: ${list(removes.steps)}. Show this list to the user before you confirm. To keep a step, send it with its stored id.`);
  if (cutOff.length) {
    warnings.push(`REPAIR_CUTS_OFF: no run would come to ${cutOff.length} step(s) of the document you sent: ${list(cutOff)}. Link each one to the step before it: that step names it in next, and it names that step in parentKey `
      + '(after a loop, the loop names it in attributes.exitNext).');
  }
  return { removes, cutOff: cutOff.map((t) => ({ id: t.id, name: t.name ?? null, type: t.type })), warnings };
}

const DELETES = { deleteStep: 'stepId', deleteContainer: 'containerId', dissolveContainer: 'containerId', deleteBranch: 'containerId' };
const LOOK = (loop) => `HighLevel stored no end for the loop ${nameOf(loop)}, so the workflow does not say which steps stand in the loop and which come after it. `
  + 'HighLevel can show a step of the loop after the loop. Open the workflow in HighLevel. Move such a step back into its place in the loop first (ask the user where it belongs), and then save: '
  + 'that stores which steps stand in the loop. Then read the workflow again and repeat the edit.';
const FAULT = 'The links of these steps do not agree with the place they stand in, or this is a fault of the tool. Show the names to the user and report it with the workflow id. Do not delete these steps to get past this message.';

export function keepsTheRest(op, before, after) {
  const L = links(before);
  const left = new Map(after.map((t) => [t.id, t]));
  const gone = L.T.filter((t) => !left.has(t.id));
  const target = op[DELETES[op.op]] ?? null;
  const label = `${op.op}${target ? ` on ${nameOf(L.byId.get(target) ?? { id: target })}` : ''}`;
  /** A loop without a stored end can end at an untagged step that a tagged step of its body runs to. */
  const open = L.loops.filter((l) => !L.hasEnd(l));
  const mayEnd = (id) => { const by = L.byId.get(L.namedBy.get(id)); return !isBranch(L.byId.get(id)) && !L.byId.get(id)?.parentContainerId && by && !isBranch(by) && open.find((l) => l.id === by.parentContainerId); };

  if (gone.length) {
    const through = new Set();
    let unclear = null;
    const extra = gone.filter((t) => {
      if (t.id === target) return op.op === 'deleteBranch';
      const leg = target ? L.inside(t.id, target) : null;
      if (!leg) return true;
      through.add(leg);
      // It stands inside by the run. When a loop can end on the way, its stored scope must say so too.
      const path = [t.id, ...L.above(t.id, L.byRun).map((p) => p.id)];
      const end = path.slice(0, path.indexOf(target)).find((id) => mayEnd(id));
      if (!end || L.inside(end, target, L.byScope)) return false;
      unclear = mayEnd(end);
      return true;
    });
    if (op.op === 'deleteBranch' && through.size > 1) extra.push(...gone.filter((t) => [...through].slice(1).includes(t.id)));
    if (extra.length) {
      throw new IRError('EDIT_REMOVES_MORE', `EDIT_REMOVES_MORE: ${label} would also remove ${extra.length} step(s) that it does not name and that do not stand inside it: ${list(extra)}. `
        + `Nothing was written. ${unclear ? LOOK(unclear) : FAULT}`);
    }
    // A step whose branch goes goes along; it does not stay and run for everybody.
    const torn = L.T.filter((t) => left.has(t.id) && target && L.inside(t.id, target) && !left.has(L.placeOf(t)) && isBranch(L.byId.get(L.placeOf(t))));
    const lanes = new Set(torn.map((t) => L.inside(t.id, target)));
    if (torn.length && !(op.op === 'dissolveContainer' && lanes.size === 1)) {
      const loop = open.find((l) => l.id === target || L.inside(target, l.id));
      throw new IRError('EDIT_LEAVES_BEHIND', `EDIT_LEAVES_BEHIND: ${label} would remove a branch and leave ${torn.length} step(s) of it, which would then run for every contact: ${list(torn)}. `
        + `Nothing was written. ${loop ? LOOK(loop) : FAULT}`);
    }
  }

  // Behind the end that this edit gives to a loop stands no step of a branch: that would take the step out of its branch. The
  // end itself can be new, or the step that the op moves: then the step it runs to counts.
  for (const loop of open) {
    const todo = [left.get(loop.id)?.attributes?.exitNext], seen = new Set();
    while (todo.length && (!L.byId.has(todo[0]) || todo[0] === op.stepId)) { const at = left.get(todo.shift()); if (at && !seen.has(at.id)) { seen.add(at.id); todo.push(...ids(at)); } }
    const end = L.byId.get(todo[0]);
    if (!end || (op.op === 'dissolveContainer' && L.inside(end.id, target))) continue;   // that op moves it on purpose
    const branch = L.placeOf(end);
    if (branch !== (loop.parent ?? null) && isBranch(L.byId.get(branch))) throw new IRError('EDIT_LEAVES_BEHIND', `EDIT_LEAVES_BEHIND: ${label} would take ${nameOf(end)} out of the branch ${nameOf(L.byId.get(branch))}, so that it runs for every contact. Nothing was written. ${LOOK(loop)}`);
  }

  const cut = cutOffSteps(before, after);
  if (cut.length) {
    const loop = open.find((l) => cut.some((t) => L.inside(t.id, l.id)));
    throw new IRError('EDIT_CUTS_OFF', `EDIT_CUTS_OFF: after ${label} no run would come to ${cut.length} step(s): ${list(cut)}. Nothing was written. `
      + (loop ? LOOK(loop) : 'Name another place for the step that you add or move: an id from the workflow as it is now, and the op for that place (insertAfter, insertBefore, appendToBranch). Do not delete these steps to get past this message.'));
  }
}
