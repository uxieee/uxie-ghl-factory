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

/** The step that hands over to what follows a loop: the one whose next names it, wherever it hangs in the body; else the last
 *  body step, when that is not a container. Null: only exitNext names what follows, and it hangs off the loop itself. */
export function handsOver(templates, loop) {
  const exit = exitOf(templates, loop);
  const naming = exit && templates.find((t) => t.id !== loop.id && t.next === exit);
  if (naming) return naming;
  const last = bodyTailOf(templates, loop);
  return last && !Array.isArray(last.next) ? last : null;
}
