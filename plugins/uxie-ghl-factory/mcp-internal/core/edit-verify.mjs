// Is the stored step graph the one that an edit sent?
//
// HighLevel can store the steps of an edit under new ids. When every step stands at its place and every go-to points at
// the same step as before, that edit is correct (bl-1541). So the steps that are missing under their own id are matched
// by type, name and place first; then the whole comparison goes through that map of old and new ids. Two steps that
// cannot be told apart are never guessed: the answer is "unclear".
import { leftBehind, sameValue } from './read-back.mjs';

/** Every value in `expected` that `actual` does not hold: [{path, expected, actual}]. More keys in `actual` are fine here;
 *  whether one of them is a value that the edit takes away is the question of leftBehind (read-back.mjs). */
export function expectedSubsetMismatches(expected, actual, path = '') {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return [{ path, expected, actual }];
    return expected.flatMap((value, index) => (
      index < actual.length
        ? expectedSubsetMismatches(value, actual[index], `${path}[${index}]`)
        : [{ path: `${path}[${index}]`, expected: value, actual: undefined }]
    ));
  }
  if (expected && typeof expected === 'object') {
    if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
      return [{ path, expected, actual }];
    }
    return Object.entries(expected).flatMap(([key, value]) => {
      const childPath = path ? `${path}.${key}` : key;
      if (!Object.hasOwn(actual, key)) return [{ path: childPath, expected: value, actual: undefined }];
      return expectedSubsetMismatches(value, actual[key], childPath);
    });
  }
  return Object.is(expected, actual) ? [] : [{ path, expected, actual }];
}

/** The comparison by id, as the tools report it in data.verify. `earlier` is each step before the edit, by its present id. */
function verifyEditRoundTrip(expectedTemplates, beforeTemplates, gotTemplates, earlier) {
  const expectedById = new Map(expectedTemplates.map((step) => [step.id, step]));
  const gotById = new Map(gotTemplates.map((step) => [step.id, step]));
  const expectedIds = new Set(expectedById.keys());
  const beforeIds = new Set(beforeTemplates.map((step) => step.id));
  const missingExpectedIds = [...expectedIds].filter((id) => !gotById.has(id));
  const removedStillPresent = [...beforeIds].filter((id) => !expectedIds.has(id) && gotById.has(id));
  const duplicateIds = gotTemplates
    .map((step) => step.id)
    .filter((id, index, ids) => ids.indexOf(id) !== index);
  const mismatchedGraphIds = [];
  const droppedAttributes = [];
  const valueMismatches = [];
  const removedStillHeld = [];

  for (const [id, expected] of expectedById) {
    const got = gotById.get(id);
    if (!got) continue;
    const graphKeys = ['next', 'parentKey', 'parent', 'order'];
    if (graphKeys.some((key) => JSON.stringify(got[key]) !== JSON.stringify(expected[key]))) {
      mismatchedGraphIds.push(id);
    }
    const dropped = Object.keys(expected.attributes ?? {})
      .filter((key) => !(key in (got.attributes ?? {})));
    if (dropped.length) droppedAttributes.push({ id, dropped });
    for (const mismatch of expectedSubsetMismatches(expected, got)) {
      valueMismatches.push({ id, ...mismatch });
    }
    for (const path of leftBehind(expected, earlier.get(id), got)) removedStillHeld.push({ id, path });
  }

  const stepCountMatch = gotTemplates.length === expectedTemplates.length;
  const roundTrip = stepCountMatch
    && missingExpectedIds.length === 0
    && removedStillPresent.length === 0
    && duplicateIds.length === 0
    && mismatchedGraphIds.length === 0
    && droppedAttributes.length === 0
    && valueMismatches.length === 0
    && removedStillHeld.length === 0;
  return {
    roundTrip,
    stepCountMatch,
    missingExpectedIds,
    removedStillPresent,
    duplicateIds: [...new Set(duplicateIds)],
    mismatchedGraphIds,
    droppedAttributes,
    valueMismatches,
    ...(removedStillHeld.length ? { removedStillHeld } : {}),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `value` with every old step id replaced by its new one: a whole string, a UUID inside a text (a merge tag), or a key
 *  (a split keeps its weights under the ids of its branches). */
function throughMap(value, idMap, key = '') {
  if (typeof value === 'string') {
    if (key === 'name' || key === 'type') return value;
    if (idMap.has(value)) return idMap.get(value);
    let text = value;
    for (const [from, to] of idMap) if (UUID_RE.test(from) && text.includes(from)) text = text.split(from).join(to);
    return text;
  }
  if (Array.isArray(value)) return value.map((item) => throughMap(item, idMap));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [idMap.get(k) ?? k, throughMap(v, idMap, k)]));
  return value;
}

const groupBy = (items, keyOf) => {
  const groups = new Map();
  for (const item of items) { const key = keyOf(item); groups.set(key, [...(groups.get(key) ?? []), item]); }
  return groups;
};

/**
 * Old id → new id for the steps that are not stored under the id that was sent. A stored step is a candidate only when
 * nobody sent it AND it was not there before: a read of the old version must never look like new ids.
 * A place is the step before it, the branch it sits in, and its number there. The walk goes from the start of the
 * workflow downwards, because a place is named by the ids of the steps above it.
 */
function matchByPlace(expected, before, got) {
  const gotIds = new Set(got.map((s) => s.id));
  const sentIds = new Set(expected.map((s) => s.id));
  const beforeIds = new Set(before.map((s) => s.id));
  const idMap = new Map();
  const twins = [];
  let open = expected.filter((s) => !gotIds.has(s.id));
  let strays = got.filter((s) => !sentIds.has(s.id) && !beforeIds.has(s.id));
  const openIds = new Set(open.map((s) => s.id));
  const settled = (id) => !openIds.has(id) || idMap.has(id);
  const placeOf = (s, map) => JSON.stringify([s.type, s.name, ...[s.parentKey, s.parent].map((id) => map.get(id) ?? id ?? null)]);
  // First with the number of the step at its place; then without it, when the rest already leaves one step only.
  for (const withOrder of [true, false]) {
    const keyOf = (s, map) => placeOf(s, map) + (withOrder ? `#${s.order ?? ''}` : '');
    for (let moved = true; moved;) {
      moved = false;
      const ready = open.filter((s) => settled(s.parentKey) && settled(s.parent));
      for (const [key, sent] of groupBy(ready, (s) => keyOf(s, idMap))) {
        const stored = strays.filter((s) => keyOf(s, new Map()) === key);
        if (sent.length !== 1 || stored.length !== 1) continue;
        idMap.set(sent[0].id, stored[0].id);
        strays = strays.filter((s) => s !== stored[0]);
        moved = true;
      }
      open = open.filter((s) => !idMap.has(s.id));
    }
  }
  for (const [key, sent] of groupBy(open.filter((s) => settled(s.parentKey) && settled(s.parent)), (s) => placeOf(s, idMap))) {
    const stored = strays.filter((s) => placeOf(s, new Map()) === key);
    if (stored.length && (sent.length > 1 || stored.length > 1)) twins.push({ step: sent[0].name, type: sent[0].type, count: Math.max(sent.length, stored.length) });
  }
  return { idMap, twins };
}

/**
 * Compare what was sent with what is stored: {answer, sameById, idMap, differences, report}.
 * saved: every step is stored as sent, under its own id or under the new id in idMap ({old: new}).
 * not-saved: `differences` names each step that is not as sent. unclear: two steps cannot be told apart.
 * report: the comparison by id for data.verify, with `reminted`: [{from, to}].
 */
export function verifyEdit(expected, before, got) {
  if (!Array.isArray(expected) || !Array.isArray(got)) return { answer: 'unclear', sameById: false, idMap: {}, differences: [{ kind: 'unread' }], report: null };
  const { idMap, twins } = matchByPlace(expected, before ?? [], got);
  const sent = idMap.size ? expected.map((step) => throughMap(step, idMap)) : expected;
  const earlier = new Map((before ?? []).map((step) => [idMap.get(step.id) ?? step.id, idMap.size ? throughMap(step, idMap) : step]));
  const report = { ...verifyEditRoundTrip(sent, before ?? [], got, earlier), reminted: [...idMap].map(([from, to]) => ({ from, to })) };
  const sameById = !idMap.size && !report.missingExpectedIds.length;
  const result = (answer, differences) => ({ answer, sameById, idMap: Object.fromEntries(idMap), differences, report });
  if (report.roundTrip) return result('saved', []);
  if (twins.length) return result('unclear', twins.map((t) => ({ kind: 'ambiguous', ...t })));

  const sentById = new Map(sent.map((s) => [s.id, s]));
  const gotById = new Map(got.map((s) => [s.id, s]));
  const beforeIds = new Set((before ?? []).map((s) => s.id));
  const nameOf = (id) => (typeof id === 'string' ? (gotById.get(id) ?? sentById.get(id))?.name ?? null : null);
  const differences = [
    ...report.missingExpectedIds.map((id) => ({ kind: 'missing', step: sentById.get(id).name ?? id })),
    ...got.filter((s) => !sentById.has(s.id)).map((s) => ({ kind: beforeIds.has(s.id) ? 'still-there' : 'extra', step: s.name ?? s.id })),
    ...report.duplicateIds.map((id) => ({ kind: 'double', step: nameOf(id) ?? id })),
  ];
  const seen = new Set();
  const add = (id, path, want, have) => {
    if (seen.has(`${id} ${path}`)) return;
    seen.add(`${id} ${path}`);
    const names = { want: nameOf(want), have: nameOf(have) };
    differences.push({ kind: 'changed', step: nameOf(id) ?? id, path, ...(names.want || names.have ? { pointsTo: names.have, expected: names.want } : {}) });
  };
  for (const m of report.valueMismatches) add(m.id, m.path, m.expected, m.actual);
  for (const { id, path } of report.removedStillHeld ?? []) {
    // A next step that is still there is told by the graph comparison below, with its name.
    if (['next', 'parentKey', 'parent', 'order'].includes(path)) continue;
    differences.push({ kind: 'still-held', step: nameOf(id) ?? id, path });
  }
  // A place that the store has and nobody sent, such as a next step after the last one: only the graph comparison sees it.
  for (const id of report.mismatchedGraphIds) {
    for (const key of ['next', 'parentKey', 'parent', 'order']) {
      const [want, have] = [sentById.get(id)[key], gotById.get(id)[key]];
      if (!sameValue(want, have) && !report.valueMismatches.some((m) => m.id === id && m.path.startsWith(key))) add(id, key, want, have);
    }
  }
  return result('not-saved', differences);
}

/** The differences in words, the first `limit` of them. */
export function describeDifferences(differences, limit = 5) {
  const one = (d) => ({
    ambiguous: () => `${d.count} steps "${d.step}" (${d.type}) stand in one place and cannot be told apart`,
    unread: () => 'the steps could not be read',
    missing: () => `the step "${d.step}" is missing`,
    'still-held': () => `"${d.step}": ${d.path} still holds what the edit takes away`,
    'still-there': () => `the step "${d.step}" is still there`,
    extra: () => `the step "${d.step}" was not sent`,
    double: () => `the step "${d.step}" is stored twice`,
    changed: () => `"${d.step}": ${d.path} ${'pointsTo' in d ? `points to ${d.pointsTo ? `"${d.pointsTo}"` : 'no step'}, not to ${d.expected ? `"${d.expected}"` : 'no step'}` : 'is not as sent'}`,
  })[d.kind]();
  const more = differences.length - limit;
  return differences.length ? `${differences.slice(0, limit).map(one).join('; ')}${more > 0 ? `; and ${more} more (data.verify)` : ''}.` : '';
}
