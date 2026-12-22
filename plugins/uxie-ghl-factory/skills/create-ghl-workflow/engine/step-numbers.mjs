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

/** The references in the steps that an edit created, on the final document (bl-435, bl-1571).
 *
 *  `created`: id → {number, piece, list, twin}. `number` is what the author wrote on the step, or null: a written number says that the step
 *  is a copy, and which number it had where it comes from. `piece`: what was put in together, or one behind the other. `list`: what was
 *  put in by one op or one `steps` list. `twin`: made by duplicateStep, so it reads what its original reads.
 *
 *  A copy names the numbers of its own piece: its reference follows the nearest step in front of it that had the number there. A step of a
 *  kind that has no numbers (a text, a note, an If/Else) goes with the copied steps of its own list only: from another op it can
 *  just as well mean the workflow. Every other new step names the numbers of
 *  this workflow, so its references stay. They move only where nothing else can be meant: no step has the number, and in the piece it is
 *  the first (second, …) new step of its kind in front. Where two steps can be meant, the number stays and `warn` names both.
 *  `namespaces`: marketplace namespace → step type. Returns {templates, changed: [ids]}. */
export function settleNewReferences(templates, created, { warn = () => {}, namespaces = new Map() } = {}) {
  const kinds = new Map([...templates.filter((t) => t?.type && Number.isInteger(t.stepIndex)).map((t) => [String(t.type).toLowerCase(), t.type]), ...namespaces]);
  const typeOf = (ns) => producerTypeOf(ns) ?? kinds.get(String(ns).toLowerCase()) ?? null;
  const byId = new Map(templates.map((t) => [t.id, t]));
  const producers = stepProducers(templates);
  const answers = (type, n) => (producers.get(type)?.filter((p) => p.ns.has(n)).map((p) => p.step) ?? templates.filter((t) => t.type === type && t.stepIndex === n));
  // What each new step can be called by: its written number, or its place among the new ones of its kind in its piece.
  const steps = templates.filter((t) => created.has(t.id) && !created.get(t.id).twin).map((t) => ({ t, ...created.get(t.id) }));
  const places = new Map();
  for (const s of steps) {
    s.written = s.number !== null;
    s.copy = s.written || !Number.isInteger(s.t.stepIndex);
    if (s.number !== null || !Number.isInteger(s.t.stepIndex)) continue;
    const key = `${s.piece}:${s.t.type}`; s.number = (places.get(key) ?? 0) + 1; places.set(key, s.number);
  }
  const newSteps = new Map(steps.map((s) => [s.t.id, s]));
  const label = (t) => `'${t.name ?? t.id}'`;
  const changed = [];
  const out = templates.map((t) => {
    const me = newSteps.get(t.id);
    if (!me || !t.attributes) return t;
    const front = [];      // the new steps of its piece that ran before it, the nearest first
    for (let at = byId.get(t.parentKey), seen = new Set(); at && !seen.has(at.id); at = byId.get(at.parentKey)) { seen.add(at.id); const s = newSteps.get(at.id); if (s && s.piece === me.piece) front.push(s); }
    const only = (list) => (list.length && list.filter((s) => s.list === list[0].list).length === 1 ? list[0].t.stepIndex : undefined);
    const told = new Set();
    const attributes = mapRefs(t.attributes, (type, n) => {
      if (!type) return undefined;
      const called = (s) => s.t.type === type && s.number === n && s.t.id !== t.id;
      const near = front.filter(called);
      const copies = me.copy ? near.filter((s) => s.copy && (me.written || s.list === me.list)) : [];
      const copied = only(copies);
      if (copied !== undefined) return copied;
      const standing = answers(type, n).filter((s) => s.id !== t.id);
      if (standing.length) {
        const other = (near.length ? near : me.copy ? steps.filter((s) => s.piece === me.piece && s.copy && called(s)) : []).find((s) => s.t.stepIndex !== n);
        if (other && !created.has(standing[0].id) && !told.has(`${type}:${n}`)) {
          told.add(`${type}:${n}`);
          warn(`STEP_NUMBER_UNCLEAR: ${label(t)} reads number ${n} of ${type}. That is ${label(standing[0])}, which was in the workflow already. If you mean the new step ${label(other.t)}: it has number ${other.t.stepIndex} now, so write ${other.t.stepIndex} in place of ${n}.`);
        }
        return undefined;
      }
      if (near.length) return only(near);
      if (!me.copy) return undefined;
      const elsewhere = steps.filter((s) => s.copy && called(s));
      return elsewhere.length === 1 ? elsewhere[0].t.stepIndex : !elsewhere.length && t.type === type && me.number === n ? t.stepIndex : undefined;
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
