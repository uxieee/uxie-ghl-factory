// The number of a step is the only link between it and what reads it: {{math_operation.3.result}}, or "3.result" in a
// condition. GHL stores no step id there. So when an edit changes a number, every reference moves with it, or the edit is
// refused and the readers are named (bl-1567).
import { IRError } from './ir.mjs';
import { STEP_OUTPUTS, findOutputRefs, producerTypeOf, stepProducers } from './step-outputs.mjs';

/** The number a stored step is read by. A math step without one is 0 for GHL; for another kind nobody knows it. */
export const numberOf = (t) => (Number.isInteger(t?.stepIndex) ? t.stepIndex : t?.type === 'math_operation' ? 0 : null);

const TAG = /(\{\{\s*\[?)([a-z_][a-z0-9_-]*)(\]?\.)(\d+)(?=\.)/gi;
const SUB = /^(\d+)(?=\.)/;

/** Every reference in a value, passed through `to(type, n)`; it answers with a new number, or undefined to leave it. */
function mapRefs(value, to, typeOf = producerTypeOf) {
  if (typeof value === 'string') return value.replace(TAG, (all, open, ns, close, n) => { const m = to(typeOf(ns), Number(n)); return m === undefined ? all : `${open}${ns}${close}${m}`; });
  if (Array.isArray(value)) return value.map((v) => mapRefs(v, to, typeOf));
  if (!value || typeof value !== 'object') return value;
  const out = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapRefs(v, to, typeOf)]));
  if (typeof out.conditionType === 'string' && typeof out.conditionSubType === 'string' && typeOf(out.conditionType)) {
    out.conditionSubType = out.conditionSubType.replace(SUB, (n) => to(typeOf(out.conditionType), Number(n)) ?? n);
  }
  return out;
}

/** The document after an edit, with every reference on the number its step has now. Steps whose attributes the edit wrote are
 *  left as the author wrote them. Returns {templates, changed: [ids]}. */
export function followStepNumbers(after, before) {
  const was = new Map((before ?? []).map((t) => [t?.id, t]));
  const same = (after ?? []).filter((t) => STEP_OUTPUTS[t?.type] && was.get(t.id)?.type === t.type);
  const moved = same.map((t) => ({ type: t.type, name: t.name ?? t.id, from: numberOf(was.get(t.id)), to: numberOf(t) })).filter((m) => m.from !== null && m.to !== null && m.from !== m.to);
  if (!moved.length) return { templates: after, changed: [] };

  const untouched = (t) => was.has(t.id) && JSON.stringify(was.get(t.id).attributes) === JSON.stringify(t.attributes);
  for (const m of moved) {
    const alsoFrom = same.filter((t) => t.type === m.type && numberOf(was.get(t.id)) === m.from).length > 1;
    const taken = after.filter((t) => t?.type === m.type && numberOf(t) === m.to).length > 1;
    if (!alsoFrom && !taken) continue;
    const readers = [];
    for (const t of after.filter(untouched)) mapRefs(t.attributes, (type, n) => { if (type === m.type && (n === m.from || n === m.to)) readers.push(`'${t.name ?? t.id}'`); });
    if (!readers.length) continue;
    throw new IRError('STEP_NUMBER_REFS', `STEP_NUMBER_REFS: '${m.name}' would change from ${m.type}.${m.from} to ${m.type}.${m.to}, and ${alsoFrom ? `more than one step is number ${m.from}` : `another step is number ${m.to} already`}, `
      + `so nobody can say which step these mean: ${[...new Set(readers)].join(', ')}. Leave the number as it is, or write the right number into those steps in the same edit.`);
  }
  const map = new Map(moved.map((m) => [`${m.type}:${m.from}`, m.to]));
  const changed = [];
  const templates = after.map((t) => {
    if (!untouched(t)) return t;
    let hit = false;
    const attributes = mapRefs(t.attributes, (type, n) => { const to = map.get(`${type}:${n}`); if (to !== undefined) hit = true; return to; });
    if (!hit) return t;
    changed.push(t.id);
    return { ...t, attributes };
  });
  return { templates, changed };
}

/** New steps are one piece when one stands behind the other: one list, one container, or one put in behind another. */
function pieces(templates, created) {
  const top = new Map([...created].map((id) => [id, id]));
  const find = (id) => { while (top.get(id) !== id) id = top.get(id); return id; };
  for (const t of templates) if (created.has(t.id) && created.has(t.parentKey)) top.set(find(t.id), find(t.parentKey));
  return find;
}

/** The references in the steps that an edit created, on the final document (bl-435, bl-1571).
 *
 *  `created`: id → {number, copy}. `copy` is true when the author wrote a number on the step: it was that number in the workflow it
 *  comes from. Then a reference to an earlier step of the same piece names the piece, and follows that step to its new number. Every
 *  other new step names the numbers of this workflow, so its references stay. They move only where nothing else can be meant: no step
 *  has the number, and exactly one new step before it was compiled or copied with it (for a copy: one copied step anywhere in the edit).
 *  Where two steps can be meant, the number stays and `warn` names both.
 *  `namespaces`: marketplace namespace → step type. Returns {templates, changed: [ids]}. */
export function settleNewReferences(templates, created, { warn = () => {}, namespaces = new Map() } = {}) {
  const kinds = new Map([...templates.filter((t) => t?.type && Number.isInteger(t.stepIndex)).map((t) => [String(t.type).toLowerCase(), t.type]), ...namespaces]);
  const typeOf = (ns) => producerTypeOf(ns) ?? kinds.get(String(ns).toLowerCase()) ?? null;
  const byId = new Map(templates.map((t) => [t.id, t]));
  const producers = stepProducers(templates);
  const answers = (type, n) => (producers.get(type)?.filter((p) => p.ns.has(n)).map((p) => p.step) ?? templates.filter((t) => t.type === type && t.stepIndex === n));
  const pieceOf = pieces(templates, new Set(created.keys()));
  const before = (id, reader) => { const seen = new Set(); for (let at = byId.get(reader)?.parentKey; at && !seen.has(at); at = byId.get(at)?.parentKey) { if (at === id) return true; seen.add(at); } return false; };
  const label = (t) => `'${t.name ?? t.id}'`;
  const changed = [];
  const out = templates.map((t) => {
    if (!created.has(t.id) || !t.attributes) return t;
    const { copy, number } = created.get(t.id);
    const told = new Set();
    const attributes = mapRefs(t.attributes, (type, n) => {
      if (!type) return undefined;
      const came = [...created].filter(([id, c]) => id !== t.id && c.number === n && byId.get(id)?.type === type).map(([id]) => byId.get(id));
      const piece = came.filter((c) => pieceOf(c.id) === pieceOf(t.id));
      const ahead = piece.filter((c) => before(c.id, t.id));   // a step reads only what ran before it
      const copies = ahead.filter((c) => created.get(c.id).copy);
      if (copy && copies.length === 1) return numberOf(copies[0]) ?? undefined;
      const standing = answers(type, n).filter((s) => s.id !== t.id);
      if (standing.length) {
        const other = (copy && !ahead.length ? piece : ahead).find((c) => numberOf(c) !== n);
        if (other && !created.has(standing[0].id) && !told.has(`${type}:${n}`)) {
          told.add(`${type}:${n}`);
          warn(`STEP_NUMBER_UNCLEAR: ${label(t)} reads number ${n} of ${type}. That is ${label(standing[0])}, which was in the workflow already. If you mean the new step ${label(other)}: it has number ${numberOf(other)} now, so write ${numberOf(other)} in place of ${n}.`);
        }
        return undefined;
      }
      const only = ahead.length ? ahead : copy ? came.filter((c) => created.get(c.id).copy) : [];
      if (only.length === 1) return numberOf(only[0]) ?? undefined;
      return !only.length && copy && t.type === type && number === n ? numberOf(t) ?? undefined : undefined;
    }, typeOf);
    if (JSON.stringify(attributes) === JSON.stringify(t.attributes)) return t;
    changed.push(t.id);
    return { ...t, attributes };
  });
  return { templates: out, changed };
}

/** The steps whose merge tags had a step to read before the edit and have none after it. */
export function readersThatLost(after, before) {
  const dead = (T) => {
    const producers = stepProducers(T);
    const out = new Map();
    const walk = (v, id) => {
      if (typeof v === 'string') for (const r of findOutputRefs(v)) { if (!(producers.get(r.type) ?? []).some((p) => p.ns.has(r.n))) (out.get(id) ?? out.set(id, new Set()).get(id)).add(`${r.type}.${r.n}`); }
      else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, id);
    };
    for (const t of T ?? []) walk(t?.attributes, t?.id);
    return out;
  };
  const then = dead(before);
  return [...dead(after)].filter(([id, refs]) => [...refs].some((r) => !then.get(id)?.has(r))).map(([id]) => id);
}
