// One save that changes only what the caller names. All else stays, or the answer says what changed, with the old content.
//
// core/route-saves.mjs knows what a save does to the fields that it does not name:
//   merges     the change goes out alone.
//   replaces   the whole object goes out, as it was read directly before, with the change laid over it.
//   unknown    the same, when the fields of the save are known; else the change alone, and the preview says that nobody knows.
// After the save a separate read is compared field by field. So a loss is an error, never an "ok" (bl-1579).
//
// Only null, "" or [] from the caller empties something. A nested object is laid over the stored one, field by field; undefined names nothing,
// at every depth, because a tool builds such an object from optional arguments.
import { CODES, fail, fromHttp, ok, scrubSecrets } from './errors.mjs';
import { holds, isBlank, leftBehind, readBack, readBackData, readBackFailure, readFailed, READ_NOISE, sameValue } from './read-back.mjs';
import { refuseMark } from './never-store-the-mark.mjs';
import { ROUTE_SAVES } from './route-saves.mjs';

const TIMES = /^(date_?updated|updated_?(at|by)|last_?updated.*)$/i;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** null, "", {}, [] and a field that is not there are the same thing: nothing is stored. */
const isEmpty = (v) => holds(null, v);
const same = (a, b) => sameValue(a, b) || (isEmpty(a) && isEmpty(b));
const pick = (keys, valueOf) => Object.fromEntries(keys.map((k) => [k, valueOf(k)]));

const specOf = (table, route) => { const spec = table[route]; if (!spec) throw new Error(`update-whole: no row for ${route} in the table of saves`); return spec; };
const fill = (path, params, write = encodeURIComponent) => path.replace(/\{([^}]+)\}/g, (_, name) => { if (!params?.[name]) throw new Error(`update-whole: ${name} is missing`); return write(params[name]); });

const named = (v) => (Array.isArray(v) ? v.map(named) : isMap(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => [k, named(x)])) : v);
// HighLevel can give the same content back in another form: a number as text, a list in another order, a new time inside an object.
// `inOrder`: for what the caller changed, the order and the times count.
const plain = (v, inOrder) => {
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) { const rows = v.map((x) => plain(x, inOrder)); return inOrder ? rows : rows.map((x) => [JSON.stringify(sortedKeys(x)), x]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, x]) => x); }
  return isMap(v) ? Object.fromEntries(Object.entries(v).filter(([k]) => inOrder || !TIMES.test(k)).map(([k, x]) => [k, plain(x, inOrder)])) : v;
};
const sortedKeys = (v) => (Array.isArray(v) ? v.map(sortedKeys) : isMap(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortedKeys(v[k])])) : v);
const alike = (a, b) => same(plain(a), plain(b));

const layOver = (stored, given) => (isMap(stored) && isMap(given) ? { ...stored, ...pick(Object.keys(given), (k) => layOver(stored[k], given[k])) } : given);
/** What the change empties: {path: old content}. */
const emptied = (stored, given, path) => (isMap(stored) && isMap(given) ? Object.assign({}, ...Object.keys(given).map((k) => emptied(stored[k], given[k], `${path}.${k}`)))
  : isEmpty(given) && !isEmpty(stored) ? { [path]: stored } : {});
/** Where the change says {} and something stands that is no object: nobody can say what it means, so it empties nothing. */
const noObject = (stored, given, path) => (!isMap(given) ? null : isMap(stored) ? Object.keys(given).map((k) => noObject(stored[k], given[k], `${path}.${k}`)).find(Boolean) ?? null
  : Object.keys(given).length === 0 && !isEmpty(stored) ? path : null);

/** What will go out, and what it means. `before` is the stored object; `change` uses the names of the read. Nothing is sent here. */
export function planWhole({ route, before, change: asked, params, table = ROUTE_SAVES }) {
  const row = specOf(table, route), spec = { ...row, ...row.byType?.(before) };
  const { save, keys, names = {}, keeps = [], fixed = [], follows = [], along = {} } = spec;
  const change = named(asked), fields = Object.keys(change);
  const wanted = pick(fields, (k) => layOver(before[k], change[k]));
  const changed = fields.filter((k) => !same(before[k], wanted[k]));
  const whole = save !== 'merges';
  const kept = whole ? (keys ?? []).filter((k) => !fields.includes(k) && before[k] !== undefined && before[k] !== null) : [];
  const strange = keys ? fields.filter((k) => !keys.includes(k)) : [];
  const ours = new Set([...(keys ?? []), ...fields, ...keeps, ...fixed, ...follows, ...Object.keys(along), ...READ_NOISE]);
  const values = { ...pick(kept, (k) => before[k]), ...pick(whole ? fields : changed, (k) => wanted[k]) };
  const body = { ...pick(Object.keys(along), (k) => fill(`{${along[k]}}`, params, String)), ...Object.fromEntries(Object.entries(values).map(([k, v]) => [names[k] ?? k, v])) };
  const odd = fields.map((k) => noObject(before[k], change[k], k)).find(Boolean), mark = refuseMark(body);
  const refuse = strange.length ? { why: `this save does not take ${strange.join(', ')}`, instead: `It takes: ${keys.join(', ')}.` }
    : odd ? { why: `${odd} is {}, but no object is stored there`, instead: 'To empty it, send null, "" or []. To keep it, leave it out.' }
    : mark ? { why: mark.detail.replace(/\.$/, ''), instead: mark.remediation }
    : spec.refuse?.(before, change)
      ?? (save === 'replaces' && !keys ? { why: 'HighLevel empties what this save does not name, and it is not known which fields it takes, so the rest cannot be kept', instead: 'Make this change in HighLevel.' } : null);
  return {
    save, changed, kept,
    changes: pick(changed, (k) => ({ from: before[k] ?? null, to: change[k] })),
    becomesEmpty: Object.assign({}, ...changed.map((k) => emptied(before[k], change[k], k))),
    notSent: whole ? Object.keys(before).filter((k) => !ours.has(k) && !TIMES.test(k) && !isEmpty(before[k])) : [],
    ...(refuse ? { refuse } : {}),
    wanted, body,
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
 *   before   the object, when the caller has read it directly before (readAt: when); else it is read here.
 *   options, delays, sleep   for the gateway and for the reads after the save.
 * answer:
 *   unread        the object could not be read: nothing was sent.        refused   plan.refuse {why, instead}: nothing was sent.
 *   nothing       it is stored like that already: nothing was sent.      preview   no confirm: nothing was sent.
 *   rejected      HighLevel refused the save (response).
 *   saved         and nothing else changed.                              also-changed   saved, but `also` changed too: {field: {before, now}}.
 *   not-saved, unclear   as in core/read-back.mjs; `also` stands here too when other fields moved.
 * readAge: ms from the read to the save, on a route that can overwrite what somebody else saved in between.
 */
export async function updateWhole({ gw, route, params, change, before, readAt, confirm = false, options, delays, sleep, clock = Date.now, table = ROUTE_SAVES }) {
  const spec = specOf(table, route);
  if (!spec.read) throw new Error(`update-whole: the table has no read for ${route}`);
  const [method, path] = route.split(' ');
  const id = params?.[path.match(/\{([^}]+)\}$/)[1]];
  const target = fill(path, params);
  const read = () => readObject({ gw, spec, params, id, options });
  let stored = before, at0 = readAt;
  if (stored === undefined) {
    try { stored = await read(); at0 = clock(); } catch (error) { return { answer: 'unread', why: error.message, response: error.response }; }
  }
  const plan = planWhole({ route, before: stored, change, params, table });
  const at = (answer, more = {}) => ({ answer, plan, before: stored, ...more });
  if (plan.refuse) return at('refused');
  if (!plan.changed.length) return at('nothing');
  if (confirm !== true) return at('preview');

  const readAge = plan.save === 'merges' || at0 === undefined ? 0 : clock() - at0;
  const write = await gw.call(method, target, plan.body, options);
  if (!write?.ok) return at('rejected', { response: write });

  const moves = (k) => TIMES.test(k) || READ_NOISE.includes(k) || (spec.follows ?? []).includes(k);
  const still = (row) => Object.fromEntries(Object.entries(row).filter(([k]) => !moves(k)));
  // The new value is there, and what the caller took away is gone.
  const shows = (now, k) => { const [given, want, old, got] = [plan.changes[k].to, plan.wanted[k], stored[k], now[k]].map((v) => plain(v, true)); return holds(given, got) && !leftBehind(want, old, got).length; };
  const back = await readBack({ read: async () => still(await read()), before: still(stored), saved: (now) => plan.changed.every((k) => shows(now, k)), ...(delays ? { delays } : {}), ...(sleep ? { sleep } : {}) });
  const saved = back.answer === 'saved', now = back.value ?? still(stored);
  const others = [...new Set([...Object.keys(still(stored)), ...Object.keys(now)])].filter((k) => !plan.changed.includes(k) && !alike(stored[k], now[k]));
  const lost = [...others.filter((k) => !isEmpty(stored[k])), ...(saved ? plan.changed.filter((k) => !isEmpty(stored[k]) && !holds(plain(plan.wanted[k]), plain(now[k]))) : [])];
  const added = others.filter((k) => isEmpty(stored[k]));
  return at(!saved ? back.answer : lost.length ? 'also-changed' : 'saved', { back, now, added, readAge, ...(lost.length ? { also: pick(lost, (k) => ({ before: stored[k], now: now[k] ?? null })) } : {}) });
}

const NOT_KNOWN = 'It is not known if HighLevel keeps the fields that this save does not name. After the save every field is compared.';
const NOT_SENT = 'HighLevel empties what a save does not name, and this save cannot name the fields in notSent. After the save every field is compared.';

const SOME_SECONDS = 5000;
const agedNote = ({ readAge }) => (readAge > SOME_SECONDS ? { note: `The object was read ${Math.round(readAge / 1000)} seconds before the save. What somebody else saved in this time is overwritten.` } : {});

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
  const { answer, plan, response, back, also = {} } = result, moved = Object.keys(also);
  const beside = () => ({ before: pick(moved, (k) => also[k].before), now: pick(moved, (k) => also[k].now) });
  if (answer === 'unread') {
    if (response && !response.ok) { const f = fromHttp(response.status, response.json); return { ...f, detail: `${what} could not be read, so nothing was sent. ${f.detail}` }; }
    return fail(CODES.ENGINE_ABORT, `${what} could not be read (${result.why}), so nothing was sent.`, 'Read it with a list or get tool first, then repeat the call.');
  }
  if (answer === 'refused') return fail(CODES.VALIDATION_FAILED, `${what} was not changed: ${plan.refuse.why}. Nothing was sent.`, plan.refuse.instead);
  if (answer === 'nothing') return ok({ ...data, unchanged: true });
  if (answer === 'preview') return { ...fail(CODES.CONFIRM_REQUIRED, `the preview of the change of ${what} is ready; no write was sent.`, 'Review data.preview, then repeat with confirm:true.'), data: { preview: { ...data, ...previewOf(result) } } };
  if (answer === 'rejected') return fromHttp(response?.status, response?.json);
  const applied = pick(plan.changed, (k) => plan.changes[k].to);
  if (answer === 'saved') return ok({ ...data, applied, readBacks: back.reads, ...agedNote(result), ...(result.added.length ? { alsoNew: result.added } : {}) });
  if (answer === 'also-changed') {
    return { ...fail(CODES.ENGINE_ABORT, `the change is stored, but more of ${what} changed: ${moved.join(', ')}.`,
      'data.before holds what stood there, data.now what stands there now. Do not send this update again. It can also be the work of another person at the same moment: ask the user before you put it back.'),
    data: { ...data, ...ok({ applied, ...beside(), ...agedNote(result) }).data } };
  }
  return { ...readBackFailure(back, { what: `the change of ${what}`, next, seen: moved.length ? `In these reads ${moved.join(', ')} changed too: data.before holds what stood there.` : '' }),
    data: { ...data, ...ok({ sent: applied, ...(moved.length ? beside() : {}) }).data, ...readBackData(back, next) } };
}
