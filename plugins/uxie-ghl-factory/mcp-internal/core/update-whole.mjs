// One save that changes only what the caller names. All else stays, or the answer says what changed, with the old content.
//
// core/route-saves.mjs knows what a save does to the fields that it does not name:
//   merges     the change goes out alone.
//   replaces   the whole object goes out, as it was read directly before, with the change laid over it.
//   unknown    the same, when the fields of the save are known; else the change alone, and the preview says that nobody knows.
// After the save a separate read is compared field by field. So a loss is an error, never an "ok" (bl-1579).
//
// Only null, "" or [] from the caller empties something. A nested object is laid over the stored one, field by field.
import { CODES, fail, fromHttp, ok, scrubSecrets } from './errors.mjs';
import { holds, isBlank, leftBehind, readBack, readBackData, readBackFailure, readFailed, READ_NOISE, sameValue } from './read-back.mjs';
import { ROUTE_SAVES } from './route-saves.mjs';

const TIMES = /^(date_?updated|updated_?(at|by)|last_?updated.*)$/i;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** null, "", {}, [] and a field that is not there are the same thing: nothing is stored. */
const isEmpty = (v) => holds(null, v);
const same = (a, b) => sameValue(a, b) || (isEmpty(a) && isEmpty(b));
const pick = (keys, valueOf) => Object.fromEntries(keys.map((k) => [k, valueOf(k)]));

const specOf = (table, route) => { const spec = table[route]; if (!spec) throw new Error(`update-whole: no row for ${route} in the table of saves`); return spec; };
const fill = (path, params) => path.replace(/\{([^}]+)\}/g, (_, name) => { if (!params?.[name]) throw new Error(`update-whole: ${name} is missing`); return encodeURIComponent(params[name]); });

const layOver = (stored, given) => (isMap(stored) && isMap(given) ? { ...stored, ...pick(Object.keys(given), (k) => layOver(stored[k], given[k])) } : given);
/** What the change empties: {path: old content}. */
const emptied = (stored, given, path) => (isMap(stored) && isMap(given) ? Object.assign({}, ...Object.keys(given).map((k) => emptied(stored[k], given[k], `${path}.${k}`)))
  : isEmpty(given) && !isEmpty(stored) ? { [path]: stored } : {});

/** What will go out, and what it means. `before` is the stored object; `change` uses the names of the read. Nothing is sent here. */
export function planWhole({ route, before, change, table = ROUTE_SAVES }) {
  const spec = specOf(table, route);
  const { save, keys, names = {}, keeps = [], fixed = [], follows = [] } = spec;
  const named = Object.keys(change).filter((k) => change[k] !== undefined);
  const wanted = pick(named, (k) => layOver(before[k], change[k]));
  const changed = named.filter((k) => !same(before[k], wanted[k]));
  const whole = save !== 'merges';
  const kept = whole ? (keys ?? []).filter((k) => !named.includes(k) && before[k] !== undefined && before[k] !== null) : [];
  const strange = keys ? named.filter((k) => !keys.includes(k)) : [];
  const ours = new Set([...(keys ?? []), ...named, ...keeps, ...fixed, ...follows, ...READ_NOISE]);
  const refuse = strange.length ? { why: `this save does not take ${strange.join(', ')}`, instead: `It takes: ${keys.join(', ')}.` }
    : spec.refuse?.(before, change)
      ?? (save === 'replaces' && !keys ? { why: 'HighLevel empties what this save does not name, and it is not known which fields it takes, so the rest cannot be kept', instead: 'Make this change in HighLevel.' } : null);
  const values = { ...pick(kept, (k) => before[k]), ...pick(whole ? named : changed, (k) => wanted[k]) };
  return {
    save, changed, kept,
    changes: pick(changed, (k) => ({ from: before[k] ?? null, to: change[k] })),
    becomesEmpty: Object.assign({}, ...changed.map((k) => emptied(before[k], change[k], k))),
    notSent: whole ? Object.keys(before).filter((k) => !ours.has(k) && !TIMES.test(k) && !isEmpty(before[k])) : [],
    ...(refuse ? { refuse } : {}),
    wanted,
    body: Object.fromEntries(Object.entries(values).map(([k, v]) => [names[k] ?? k, v])),
  };
}

/** The stored object, or an error: a read that fails, is empty or does not hold it is never "an empty object". */
async function readObject({ gw, spec, params, id, options }) {
  const response = await gw.call('GET', fill(spec.read.path, params), undefined, options);
  if (!response?.ok) throw Object.assign(readFailed(response), { response });
  if (isBlank(response.json)) throw new Error('an empty answer');
  const { rows, one } = spec.read;
  const found = rows ? response.json[rows] : [response.json[one]];
  if (!Array.isArray(found)) throw new Error('the list answered without rows');
  const mine = found.filter((r) => isMap(r) && String(r.id ?? r._id) === String(id));
  if (mine.length !== 1) throw new Error(mine.length ? `${mine.length} objects carry this id` : 'the answer does not hold the object');
  return mine[0];
}

/**
 * Read, save once, read again and compare.
 *   route    a key of the table, 'PUT /things/{id}'. params: the ids for its path; the last one is the id of the object.
 *   change   {field: new value}, by the names of the read.
 *   before   the object, when the caller has read it directly before; else it is read here.
 *   options, delays, sleep   for the gateway and for the reads after the save.
 * answer:
 *   unread        the object could not be read: nothing was sent.        refused   plan.refuse {why, instead}: nothing was sent.
 *   nothing       it is stored like that already: nothing was sent.      preview   no confirm: nothing was sent.
 *   rejected      HighLevel refused the save (response).
 *   saved         and nothing else changed.                              also-changed   saved, but `also` changed too: {field: {before, now}}.
 *   not-saved, unclear   as in core/read-back.mjs.
 */
export async function updateWhole({ gw, route, params, change, before, confirm = false, options, delays, sleep, table = ROUTE_SAVES }) {
  const spec = specOf(table, route);
  if (!spec.read) throw new Error(`update-whole: the table has no read for ${route}`);
  const [method, path] = route.split(' ');
  const id = params?.[path.match(/\{([^}]+)\}$/)[1]];
  const target = fill(path, params);
  const read = () => readObject({ gw, spec, params, id, options });
  let stored = before;
  if (stored === undefined) {
    try { stored = await read(); } catch (error) { return { answer: 'unread', why: error.message, response: error.response }; }
  }
  const plan = planWhole({ route, before: stored, change, table });
  const at = (answer, more = {}) => ({ answer, plan, before: stored, ...more });
  if (plan.refuse) return at('refused');
  if (!plan.changed.length) return at('nothing');
  if (confirm !== true) return at('preview');

  const write = await gw.call(method, target, plan.body, options);
  if (!write?.ok) return at('rejected', { response: write });

  const moves = (k) => TIMES.test(k) || READ_NOISE.includes(k) || (spec.follows ?? []).includes(k);
  const still = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !moves(k)));
  // The new value is there, and what the caller took away is gone.
  const shows = (now, k) => holds(change[k], now[k]) && !leftBehind(plan.wanted[k], stored[k], now[k]).length;
  const back = await readBack({ read: async () => still(await read()), before: still(stored), saved: (now) => plan.changed.every((k) => shows(now, k)), ...(delays ? { delays } : {}), ...(sleep ? { sleep } : {}) });
  if (back.answer !== 'saved') return at(back.answer, { back });

  const now = back.value;
  const moved = Object.keys(still(stored)).filter((k) => (plan.changed.includes(k) ? !holds(plan.wanted[k], now[k]) : !same(stored[k], now[k])));
  const lost = moved.filter((k) => !isEmpty(stored[k]));
  const added = Object.keys(now).filter((k) => !plan.changed.includes(k) && isEmpty(stored[k]) && !isEmpty(now[k]));
  return at(lost.length ? 'also-changed' : 'saved', { back, now, added, ...(lost.length ? { also: pick(lost, (k) => ({ before: stored[k], now: now[k] ?? null })) } : {}) });
}

const NOT_KNOWN = 'It is not known if HighLevel keeps the fields that this save does not name. After the save every field is compared.';
const NOT_SENT = 'HighLevel empties what a save does not name, and this save cannot name the fields in notSent. After the save every field is compared.';

/** What a tool shows before a save. */
export function previewOf({ plan }) {
  const note = plan.notSent.length ? (plan.save === 'unknown' ? NOT_KNOWN : NOT_SENT) : null;
  return {
    from: scrubSecrets(pick(plan.changed, (k) => plan.changes[k].from)),
    to: pick(plan.changed, (k) => plan.changes[k].to),
    ...(plan.kept.length ? { kept: plan.kept } : {}),
    ...(Object.keys(plan.becomesEmpty).length ? { becomesEmpty: scrubSecrets(plan.becomesEmpty) } : {}),
    ...(plan.notSent.length ? { notSent: plan.notSent } : {}), ...(note ? { note } : {}),
  };
}

/** The answer of a tool. what: "the custom value". next: the read to do when it stays unclear, {tool, args}. data: what each answer carries. */
export function updateAnswer(result, { what, next, data = {} }) {
  const { answer, plan, response, back } = result;
  if (answer === 'unread') {
    if (response && !response.ok) { const f = fromHttp(response.status, response.json); return { ...f, detail: `${what} could not be read, so nothing was sent. ${f.detail}` }; }
    return fail(CODES.ENGINE_ABORT, `${what} could not be read (${result.why}), so nothing was sent.`, 'Read it with a list or get tool first, then repeat the call.');
  }
  if (answer === 'refused') return fail(CODES.VALIDATION_FAILED, `${what} was not changed: ${plan.refuse.why}. Nothing was sent.`, plan.refuse.instead);
  if (answer === 'nothing') return ok({ ...data, unchanged: true });
  if (answer === 'preview') return { ...fail(CODES.CONFIRM_REQUIRED, `the preview of the change of ${what} is ready; no write was sent.`, 'Review data.preview, then repeat with confirm:true.'), data: { preview: { ...data, ...previewOf(result) } } };
  if (answer === 'rejected') return fromHttp(response?.status, response?.json);
  const applied = pick(plan.changed, (k) => plan.changes[k].to);
  if (answer === 'saved') return ok({ ...data, applied, readBacks: back.reads, ...(result.added.length ? { alsoNew: result.added } : {}) });
  if (answer === 'also-changed') {
    const { also } = result, keys = Object.keys(also);
    return { ...fail(CODES.ENGINE_ABORT, `the change is stored, but more of ${what} changed: ${keys.join(', ')}.`,
      'data.before holds what stood there, data.now what stands there now. Do not send this update again. It can also be the work of another person at the same moment: ask the user before you put it back.'),
    data: { ...data, ...ok({ applied, before: pick(keys, (k) => also[k].before), now: pick(keys, (k) => also[k].now) }).data } };
  }
  return { ...readBackFailure(back, { what: `the change of ${what}`, next }), data: { ...data, ...ok({ sent: applied }).data, ...readBackData(back, next) } };
}
