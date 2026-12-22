// Which loop is a step in? The builder's own rule (recovered source, utils/loop.ts getInheritedLoopId): a step that hangs
// under a loop, or under a step of its body, joins that loop; the legs of a branch and the containers above them are asked
// upwards. The one exception is the step the loop goes on to (attributes.exitNext): it hangs under the last body step too,
// and it is outside.
const isLeg = (t) => t?.type === 'transition' || /^branch-/.test(t?.nodeType ?? '');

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
