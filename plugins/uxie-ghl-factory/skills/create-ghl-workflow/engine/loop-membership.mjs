// Which loop is a step in? The builder's own rule (recovered source, utils/loop.ts getInheritedLoopId): a step that hangs
// under a loop, or under a step of its body, joins that loop; the legs of a branch and the containers above them are asked
// upwards. The one exception is the step the loop goes on to (attributes.exitNext): it hangs under the last body step too,
// and it is outside.
export const isLeg = (t) => t?.type === 'transition' || /^branch-/.test(t?.nodeType ?? '');

/** (step) → the id of its loop, or null. Built once for a document. */
export function makeLoopOf(templates) {
  const byId = new Map((templates ?? []).filter((t) => t && typeof t === 'object').map((t) => [t.id, t]));
  const exits = new Set([...byId.values()].filter((t) => t.type === 'loop').map((t) => t.attributes?.exitNext));
  return (step) => {
    const seen = new Set();
    for (let t = step; t && !seen.has(t.id);) {
      seen.add(t.id);
      if (exits.has(t.id)) return null;
      if (t.parentContainerId) return t.parentContainerId;
      const above = byId.get(t.parentKey ?? t.parent);
      if (above?.type === 'loop') return above.id;
      if (above?.parentContainerId && !exits.has(above.id)) return above.parentContainerId;
      if (!isLeg(above)) return null;
      t = above;
    }
    return null;
  };
}

/** The step a loop goes on to, when the document holds it; else null. A branch is no such step (the builder does not believe it either). */
export function exitOf(templates, loop) {
  const id = loop?.attributes?.exitNext;
  return typeof id === 'string' && templates.some((t) => t.id === id && !isLeg(t)) ? id : null;
}

/** The last step of a loop's own chain (a container ends it), or null for a loop with no body. */
export function bodyTailOf(templates, loop) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const exit = exitOf(templates, loop);
  const seen = new Set();
  let tail = null;
  for (let t = byId.get(loop.next); t && t.id !== exit && !seen.has(t.id); t = typeof t.next === 'string' ? byId.get(t.next) : null) { seen.add(t.id); tail = t; }
  return tail;
}

/** The first step below `id` that runs to nothing: down the chain, and in a container down its branches in their order. An
 *  empty branch is such a step itself. `exit` is where a loop goes on: it is not below. */
export function leafBelow(templates, id, exit = null) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  const seen = new Set();
  const walk = (at) => {
    const t = byId.get(at);
    if (!t || at === exit || seen.has(at)) return null;
    seen.add(at);
    for (const n of [].concat(t.next ?? [])) { const leaf = walk(n); if (leaf) return leaf; }
    return t;
  };
  return walk(id);
}

/** The step that hands over to what follows a loop. HighLevel links that step from ONE step of the body and refuses the
 *  workflow when its parentKey names a step that does not name it back: so it is the step whose next names it already, wherever
 *  it hangs in the body; else the first leaf of the body (utils/canvas_helper.ts, getLoopExitAnchorId). Null: the loop has no
 *  body, and names what follows itself. */
export function handsOver(templates, loop) {
  const exit = exitOf(templates, loop);
  return (exit && templates.find((t) => t.id !== loop.id && t.next === exit)) || leafBelow(templates, loop.next, exit);
}

/** A compiled document: every loop with a body goes on from one step of it. `ends` holds the ids of steps that come from a
 *  stored workflow as they are, and went on from there to what followed their loop: that place is kept. `from(loop)` names a
 *  place that was stored beside the spec. Writes on the steps. */
export function linkLoopEnds(templates, { ends = new Set(), from = () => null } = {}) {
  const byId = new Map(templates.map((t) => [t.id, t]));
  for (const loop of templates.filter((t) => t.type === 'loop')) {
    const exit = exitOf(templates, loop);
    const body = new Set();
    const walk = (id) => {
      const t = byId.get(id);
      if (!t || id === exit || body.has(t)) return;
      body.add(t);
      if (!ends.has(id)) [].concat(t.next ?? []).forEach(walk);
    };
    walk(loop.next);
    if (!body.size) continue;
    const kept = [...body].filter((t) => ends.has(t.id));
    const last = kept[0] ?? leafBelow(templates, body.has(byId.get(from(loop))) ? from(loop) : loop.next, exit);
    if (!exit) { for (const t of kept) delete t.next; continue; }
    last.next = exit;
    byId.get(exit).parentKey = last.id;
  }
}
