// What stands inside what (bl-1570). Containers do not merge back: everything under the branches of a container is inside it,
// with ONE exception. A loop goes on after its body (attributes.exitNext), and that step hangs under the last body step, so it
// can hang under a branch of a container in the body. A walk down from that container that does not know the loop runs out of
// it and takes the rest of the workflow along.
//
// What a delete removes is worked out here. edit-net.mjs checks it afterwards, from the stored links alone: it uses nothing
// from this file that says where a loop ends.
import { exitOf, isLeg, makeLoopOf } from './loop-membership.mjs';

export { isLeg };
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
  return { T, byId, namedBy, scoped, chained: (id) => nextIds(byId.get(id)).filter((n) => byId.has(n)), hooked: (id) => hooks.get(id) ?? [], under: (id) => [...scoped(id), ...(hooks.get(id) ?? [])] };
}

/** Where a loop ends: its exitNext. For a workflow saved without one, what the builder infers (utils/loop.ts, inferLoopBoundaryId):
 *  the first step of the body that has no tag and no tagged step below it. A branch stands for its container
 *  (promoteLegToItsCondition), so a loop never ends in the middle of a condition; only an untagged transition in a container
 *  that is itself in the loop is walked through. Null when the body runs to the end of the workflow. */
function endOf(tree, loop) {
  const stored = exitOf(tree.T, loop);
  if (stored) return stored;
  const { byId } = tree;
  const kids = (id) => [...tree.chained(id), ...tree.hooked(id)];
  const tagged = (id, seen = new Set()) => !seen.has(id) && (seen.add(id), byId.get(id).parentContainerId === loop.id || kids(id).some((k) => tagged(k, seen)));
  const seen = new Set();
  const find = (id) => {
    if (seen.has(id) || !byId.has(id)) return null;
    seen.add(id);
    if (!tagged(id)) {
      const owner = containerOf(tree, id);
      if (owner === id || byId.get(id).type !== 'transition' || (owner && byId.get(owner).parentContainerId !== loop.id)) return owner;
    }
    for (const k of kids(id)) { const end = find(k); if (end) return end; }
    return null;
  };
  return typeof loop.next === 'string' ? find(loop.next) : null;
}

/** A branch stands for its container; every other step for itself. */
function containerOf(tree, id) {
  const seen = new Set();
  let at = id;
  while (at && !seen.has(at) && isLeg(tree.byId.get(at))) { seen.add(at); const t = tree.byId.get(at); at = tree.namedBy.get(at) ?? t.parentKey ?? t.parent ?? null; }
  return tree.byId.has(at) ? at : null;
}

export const loopEnd = (templates, loop) => endOf(readTree(templates), loop);

/** What stands inside a step and how it is linked, to see if an op touched it. */
const linksIn = (T, id) => JSON.stringify([...insideOf(T, id)].filter((x) => T.some((t) => t.id === x)).sort().map((x) => [x, T.find((t) => t.id === x).next ?? null]));

/** A workflow saved without the end of a loop: it is worked out before an op, so that every op sees where the body stops.
 *  settle(after) keeps that end when the op changed the body, as the builder writes it too. It gives the loop back as it was
 *  stored when the op did not touch it, and also when the end is not clear: a step that stands in the scope of the body, or that
 *  has tagged steps below it, is where the builder ends the loop, but nobody wrote that. `unclear` lists those loops, when the
 *  op changed something in them: [{loop, end}]. */
export function withLoopEnds(templates) {
  const missing = new Map(templates.filter((t) => t?.type === 'loop' && !exitOf(templates, t)).map((t) => [t.id, loopEnd(templates, t)]).filter(([, end]) => end));
  if (!missing.size) return { templates, settle: (after) => ({ templates: after, changed: [], unclear: [] }) };
  const stored = new Map(templates.map((t) => [t.id, t]));
  const seen = templates.map((t) => (missing.has(t.id) ? { ...t, attributes: { ...t.attributes, exitNext: missing.get(t.id) } } : t));
  const settle = (after) => {
    const changed = [];
    const unclear = [];
    const out = after.map((t) => {
      const end = missing.get(t.id);
      if (!end) return t;
      const notClear = stillInTheBody(templates, stored.get(t.id), end);
      if (t.attributes.exitNext !== end) {   // the op set it
        changed.push(t.id);
        if (notClear && after.some((x) => x.id === end)) unclear.push({ loop: t, end: stored.get(end) });
        return t;
      }
      const touched = [t.id, end].some((id) => linksIn(after, id) !== linksIn(seen, id));
      if (touched && !notClear) { changed.push(t.id); return t; }
      if (touched) unclear.push({ loop: t, end: stored.get(end) });
      const { exitNext, ...attributes } = t.attributes; const was = stored.get(t.id).attributes;
      return { ...t, attributes: was && 'exitNext' in was ? { ...attributes, exitNext: was.exitNext } : attributes };
    });
    return { templates: out, changed, unclear };
  };
  return { templates: seen, settle };
}

/** The end that was worked out for a loop still has marks of its body: a tag of the loop on it or below it, or a scope that is
 *  not the scope the loop stands in (in a document without scopes: a branch that opens with it). So an older edit put it INTO
 *  the loop, and wrote no tag. */
export function stillInTheBody(templates, loop, end) {
  const step = templates.find((t) => t.id === end);
  return [...insideOf(templates, end)].some((id) => templates.find((t) => t.id === id).parentContainerId === loop.id)
    || (step.parent != null ? step.parent !== loop.parent : !templates.some((t) => isLeg(t) && t.parent != null) && templates.some((t) => isLeg(t) && t.next === end));
}

/** The loops around a step: [{loop, end}]. As the builder walks a body: by next, and by the parentKey of a step that no next names.
 *  Not by scope: an older edit left the scope of a branch in the body on the steps behind the loop. */
export function loopsAround(templates, id, tree = readTree(templates)) {
  const out = [];
  for (const loop of tree.T.filter((t) => t.type === 'loop' && t.id !== id)) {
    const end = endOf(tree, loop);
    const seen = new Set(end ? [end] : []);
    const todo = nextIds(loop);
    while (todo.length) { const at = todo.pop(); if (seen.has(at)) continue; seen.add(at); todo.push(...tree.chained(at), ...tree.hooked(at)); }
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

/**
 * After an op: the loops as the builder writes them (utils/loop.ts, normalizeLoopMembership). A step that the op created or
 * moved carries parentContainerId = the loop its place is in, containers and their legs too, and nothing where it is outside.
 * A loop whose exitNext is gone goes on to the step that took its place. A loop without an end is read by its tags alone. So when
 * an op takes the end away, or changes the body of such a loop, every step of the body gets its tag, also one that an older edit
 * left without. Steps the op did not place keep what is stored in every other case.
 * Returns {templates, changed: [ids]}.
 */
export function settleLoops(after, before, { created = [], moved = [] } = {}) {
  if (!after.some((t) => t?.type === 'loop')) return { templates: after, changed: [] };
  const byId = new Map(after.map((t) => [t.id, t]));
  const was = new Map(before.map((t) => [t.id, t]));
  const changed = new Set();
  const put = (id, step) => { byId.set(id, step); changed.add(id); };

  for (const t of after) {
    const gone = t.type === 'loop' ? t.attributes?.exitNext : null;
    if (typeof gone !== 'string' || byId.has(gone) || !was.has(gone)) continue;
    const { parentKey } = was.get(gone);
    const heir = parentKey == null ? null : after.find((x) => x.parentKey === parentKey && !x.parentContainerId && was.get(x.id)?.parentKey !== parentKey)?.id;   // what hangs now where it hung
    put(t.id, { ...t, attributes: { ...t.attributes, exitNext: heir ?? null } });
  }

  for (const loop of before.filter((t) => t.type === 'loop' && byId.has(t.id))) {
    const now = [...byId.values()];
    if (exitOf(now, byId.get(loop.id)) || (!exitOf(before, loop) && linksIn(now, loop.id) === linksIn(before, loop.id))) continue;
    for (const id of insideOf(before, loop.id)) if (id !== loop.id && byId.has(id) && !moved.includes(id) && byId.get(id).parentContainerId !== loop.id) put(id, { ...byId.get(id), parentContainerId: loop.id });
  }

  const open = [...created, ...moved].filter((id) => byId.has(id));
  const had = new Map(open.map((id) => [id, byId.get(id).parentContainerId]));
  for (const id of open) { const { parentContainerId, ...rest } = byId.get(id); byId.set(id, rest); }
  // What runs to a step of a body is in that body, also where the container above it has no tag.
  const exits = new Set([...byId.values()].filter((t) => t.type === 'loop').map((t) => t.attributes?.exitNext));
  const runsTo = (id, seen = new Set()) => {
    if (seen.has(id) || exits.has(id) || !byId.has(id)) return null;
    seen.add(id);
    const t = byId.get(id);
    return t.parentContainerId ?? (open.includes(id) ? nextIds(t).map((n) => runsTo(n, seen)).find(Boolean) ?? null : null);
  };
  for (const id of open) { const loop = runsTo(id); if (loop) byId.set(id, { ...byId.get(id), parentContainerId: loop }); }
  for (let more = true; more;) {   // a leg is placed once its container is
    more = false;
    const loopOf = makeLoopOf([...byId.values()]);
    for (const id of open) {
      if (byId.get(id).parentContainerId) continue;
      const loop = loopOf(byId.get(id));
      if (loop) { byId.set(id, { ...byId.get(id), parentContainerId: loop }); more = true; }
    }
  }
  // Under a container that an older edit left without a tag there is no tag to go by; the end of the loop still says it.
  for (const id of open.filter((x) => !byId.get(x).parentContainerId)) {
    const around = loopsAround([...byId.values()], id).find(({ loop, end }) => end && loop.attributes.exitNext === end);
    if (around) byId.set(id, { ...byId.get(id), parentContainerId: around.loop.id });
  }
  for (const id of open) if (byId.get(id).parentContainerId !== had.get(id)) changed.add(id);
  return changed.size ? { templates: after.map((t) => byId.get(t.id)), changed: [...changed] } : { templates: after, changed: [] };
}
