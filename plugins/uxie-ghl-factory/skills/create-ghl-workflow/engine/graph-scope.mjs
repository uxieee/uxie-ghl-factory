// What stands inside what (bl-1570). Containers do not merge back: everything under the branches of a container is inside it,
// with ONE exception. A loop goes on after its body (attributes.exitNext), and that step hangs under the last body step, so it
// can hang under a branch of a container in the body. A walk down from that container that does not know the loop runs out of
// it and takes the rest of the workflow along.
//
// Two readings of the same fact, on purpose: insideOf walks down and says what a delete removes; keepsTheRest climbs up from
// every step that is gone and refuses the edit when one was not inside what the op named.
import { IRError } from './ir.mjs';
import { exitOf } from './loop-membership.mjs';

export const isLeg = (t) => t?.type === 'transition' || /^branch-/.test(t?.nodeType ?? '');
export const nextIds = (t) => [].concat(t?.next ?? []).filter((id) => typeof id === 'string' && id);

/** Links downwards. `chained` is next, `scoped` the steps whose parent is this one, `hung` those that only their parentKey
 *  puts here. A parentKey can be stale (a stored client workflow has one on its FIRST step, naming a step inside an If/Else),
 *  so it may widen what is protected, and never what is removed. The first step hangs under nothing. */
function readTree(templates) {
  const T = (templates ?? []).filter((t) => t && typeof t === 'object');
  const byId = new Map(T.map((t) => [t.id, t]));
  const namedBy = new Map();
  for (const t of T) for (const n of nextIds(t)) if (!namedBy.has(n)) namedBy.set(n, t.id);
  const scopes = new Map();
  const hooks = new Map();
  const add = (map, above, id) => { if (above != null) (map.get(above) ?? map.set(above, []).get(above)).push(id); };
  for (const t of T.slice(1)) { if (!namedBy.has(t.id)) add(hooks, t.parentKey, t.id); add(scopes, t.parent, t.id); }
  const scoped = (id) => scopes.get(id) ?? [];
  return { T, byId, namedBy, scoped, chained: (id) => nextIds(byId.get(id)).filter((n) => byId.has(n)), under: (id) => [...scoped(id), ...(hooks.get(id) ?? [])] };
}

/** Where a loop ends: its exitNext, or for a workflow saved without one the first step of the body that has no tag and no
 *  tagged step below it (the builder's inferLoopBoundaryId). Null when the body runs to the end of the workflow. */
function endOf(tree, loop) {
  const stored = exitOf(tree.T, loop);
  if (stored) return stored;
  const kids = (id) => [...tree.chained(id), ...tree.under(id)];
  const below = (id, seen = new Set()) => !seen.has(id) && (seen.add(id), tree.byId.get(id).parentContainerId === loop.id || kids(id).some((k) => below(k, seen)));
  const seen = new Set();
  const find = (id) => {
    if (seen.has(id) || !tree.byId.has(id)) return null;
    seen.add(id);
    if (!isLeg(tree.byId.get(id)) && !below(id)) return id;
    for (const k of kids(id)) { const end = find(k); if (end) return end; }
    return null;
  };
  return typeof loop.next === 'string' ? find(loop.next) : null;
}

export const loopEnd = (templates, loop) => endOf(readTree(templates), loop);

/** A workflow saved without the end of a loop: it is worked out before an op, so that every op sees where the body stops.
 *  settle(after) keeps the ends when the op changed the order of the steps (the builder writes them too), and else gives the
 *  loops back as they were stored. */
export function withLoopEnds(templates) {
  const missing = new Map(templates.filter((t) => t?.type === 'loop' && !exitOf(templates, t)).map((t) => [t.id, loopEnd(templates, t)]).filter(([, end]) => end));
  if (!missing.size) return { templates, settle: (after) => ({ templates: after, changed: [] }) };
  const stored = new Map(templates.map((t) => [t.id, t]));
  const order = (T) => JSON.stringify(T.map((t) => [t.id, t.next ?? null]));
  const seen = templates.map((t) => (missing.has(t.id) ? { ...t, attributes: { ...t.attributes, exitNext: missing.get(t.id) } } : t));
  const settle = (after) => {
    if (order(after) !== order(templates)) return { templates: after, changed: after.filter((t) => missing.has(t.id)).map((t) => t.id) };
    return { changed: [], templates: after.map((t) => {
      if (!missing.has(t.id)) return t;
      const { exitNext, ...attributes } = t.attributes; const was = stored.get(t.id).attributes;
      return { ...t, attributes: was && 'exitNext' in was ? { ...attributes, exitNext: was.exitNext } : attributes };
    }) };
  };
  return { templates: seen, settle };
}

/** The loops around a step: [{loop, end}]. */
export function loopsAround(templates, id, tree = readTree(templates)) {
  const out = [];
  for (const loop of tree.T.filter((t) => t.type === 'loop' && t.id !== id)) {
    const end = endOf(tree, loop);
    const seen = new Set(end ? [end] : []);
    const todo = nextIds(loop);
    while (todo.length) { const at = todo.pop(); if (seen.has(at)) continue; seen.add(at); todo.push(...tree.chained(at), ...tree.under(at)); }
    if (id !== end && seen.has(id)) out.push({ loop, end });
  }
  return out;
}

/** Every step inside `id`, itself included: what goes when it goes. For a loop its body; for a leg its lane. */
export function insideOf(templates, id) {
  const tree = readTree(templates);
  const walk = (starts, down, stop = new Set()) => {
    const seen = new Set();
    const todo = [...starts];
    while (todo.length) {
      const at = todo.pop();
      if (seen.has(at) || stop.has(at) || !tree.byId.has(at)) continue;
      seen.add(at);
      const t = tree.byId.get(at);
      todo.push(...tree.chained(at), ...down(at), ...(t.type === 'loop' ? [endOf(tree, t)] : []));
    }
    return seen;
  };
  const self = tree.byId.get(id);
  const ends = [...loopsAround(templates, id, tree).map((l) => l.end), ...(self?.type === 'loop' ? [endOf(tree, self)] : [])].filter(Boolean);
  const behind = walk(ends, tree.under, new Set([id]));   // from the end of a loop on, everything is behind it, whatever scope an older edit wrote on it
  return walk([id], tree.scoped, behind);
}

/** The step above, one level at a time, and never from behind a loop into it. */
function climber(templates) {
  const tree = readTree(templates);
  const ends = new Map(tree.T.filter((t) => t.type === 'loop').map((t) => [endOf(tree, t), t.id]).filter(([end]) => end));
  return (id, target) => {   // → the leg or step through which `id` is inside `target`, or null
    const seen = new Set();
    let at = id;
    while (at && !seen.has(at)) {
      seen.add(at);
      if (ends.has(at)) { at = ends.get(at); continue; }   // behind a loop: beside it, not in it
      const t = tree.byId.get(at);
      if (at === tree.T[0]?.id) return null;   // the first step stands in nothing, whatever its parentKey says
      const above = tree.namedBy.get(at) ?? t?.parent ?? null;
      if (above === target) return at;
      at = above;
    }
    return null;
  };
}

/** Every step that a run can come to from the first one. A goto does not count: it is not what holds a step in its place. */
function reached(templates) {
  const byId = new Map((templates ?? []).map((t) => [t?.id, t]));
  const seen = new Set();
  const todo = [templates?.[0]?.id];
  while (todo.length) { const at = todo.pop(); const t = byId.get(at); if (!t || seen.has(at)) continue; seen.add(at); todo.push(...nextIds(t), ...(t.type === 'loop' ? [t.attributes?.exitNext] : [])); }
  return seen;
}

const DELETES = { deleteStep: 'stepId', deleteContainer: 'containerId', dissolveContainer: 'containerId', deleteBranch: 'containerId' };

/** After one op: nothing is gone that the op does not name, and nothing is cut off. Throws before anything is written. */
export function keepsTheRest(op, before, after) {
  const left = new Set(after.map((t) => t.id));
  const gone = before.filter((t) => !left.has(t.id));
  const target = op[DELETES[op.op]];
  const nameOf = (t) => `'${t.name ?? t.id}'`;
  if (gone.length) {
    const inside = target ? climber(before) : () => null;
    const through = new Set();
    const extra = gone.filter((t) => {
      if (t.id === target) return op.op === 'deleteBranch';
      const leg = inside(t.id, target);
      if (leg) through.add(leg);
      return !leg;
    });
    if (op.op === 'deleteBranch' && through.size > 1) extra.push(...gone.filter((t) => [...through].slice(1).includes(t.id)));
    if (extra.length) {
      throw new IRError('EDIT_REMOVES_MORE', `EDIT_REMOVES_MORE: ${op.op}${target ? ` on ${nameOf(before.find((t) => t.id === target) ?? { id: target })}` : ''} would also remove ${extra.length} step(s) that it does not name `
        + `and that do not stand inside it: ${extra.map(nameOf).join(', ')}. Nothing was written. Delete those steps by name if you want them gone; if not, this is a fault of the tool: report it with the workflow id.`);
    }
  }
  const was = reached(before);
  const now = reached(after);
  const cut = after.filter((t) => was.has(t.id) && !now.has(t.id));
  if (cut.length) {
    throw new IRError('EDIT_CUTS_OFF', `EDIT_CUTS_OFF: after ${op.op} no run would come to ${cut.length} step(s) any more: ${cut.map(nameOf).join(', ')}. Nothing was written. `
      + 'Name another place for the step, or delete those steps by name first.');
  }
}
