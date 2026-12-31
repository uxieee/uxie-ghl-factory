// Two older starts of a visit that stay silent. HighLevel stores them, the builder opens them, and a workflow with one of them can be published, so it looks right.
// Live, 30 December 2026: one new visit started the workflows with the two starts of today once each, and those with the two old ones not at all.
// Nobody read whether the old start itself is on. A moved or a cancelled visit was not tried.
const TODAY = new Map([['appointment_v3', 'appointment'], ['customer_appointment_v3', 'customer_appointment']]);

/** The older kind that a start of today took the place of, or null. */
export const olderKindOf = (type) => [...TODAY].find(([, today]) => today === type)?.[0] ?? null;

/** What to say about one start (an authored or a stored one), or null when it is not one of the two. */
export const oldStart = (t) => (TODAY.has(t?.type)
  ? `OLD_START: '${t.name ?? t.type}' has the type '${t.type}'. HighLevel stores it, and the workflow with it can be published, but a new visit did not start it (live 2026-12-30). The same visit started '${TODAY.get(t.type)}'. Use the type '${TODAY.get(t.type)}'.`
  : null);

/** The same for each start of a stored workflow. */
export const oldStarts = (triggers) => (Array.isArray(triggers) ? triggers : []).map(oldStart).filter(Boolean);
