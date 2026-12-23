// raw_request and the table of saves (core/route-saves.mjs). Where HighLevel empties what a save does not name, a raw save that leaves a filled field
// out is refused, with the content to send (bl-1579). Only fields that a live save has emptied count. Where nobody knows what a save does to the
// rest, the save goes out, and its answer says that nobody knows.
import { CODES, fail, ok } from './errors.mjs';
import { rawHoursRefusal } from './calendar-hours.mjs';
import { ROUTE_SAVES } from './route-saves.mjs';

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFilled = (v) => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && Object.keys(v).length === 0);
const partsOf = (path) => { try { return decodeURIComponent(String(path).split('?')[0]).replace(/\/{2,}/g, '/').replace(/\/$/, '').split('/'); } catch { return []; } };

/** The row of the table that this request saves on: { route, row, params }, or null. */
export function savedRoute(method, path) {
  const parts = partsOf(path);
  for (const [route, row] of Object.entries(ROUTE_SAVES)) {
    const [verb, template] = route.split(' '), names = template.split('/');
    if (verb === method && names.length === parts.length && names.every((n, i) => (n.startsWith('{') ? parts[i] !== '' : n.toLowerCase() === parts[i].toLowerCase()))) return { route, row, params: Object.fromEntries(names.flatMap((n, i) => (n.startsWith('{') ? [[n.slice(1, -1), parts[i]]] : []))) };
  }
  return null;
}

/** A raw save that would empty something: the refusal, or null. read(path): a GET with the host and the login of this save. `notes` gets what such a
 *  save does all the same, for the answer: the boxes of a text box list get new ids. */
export async function rawSaveRefusal({ method, path, body, read, notes = [] }) {
  const { route, row, params } = savedRoute(method, path) ?? {};
  if (row?.save !== 'replaces' || !isMap(body)) return null;
  if (route === 'PUT /calendars/{calendarId}') return rawHoursRefusal({ method, path, body, read });
  const saveNames = (spec, k) => [spec.names?.[k] ?? k, ...(spec.also?.[k] ?? [])], isNamed = (spec, k) => saveNames(spec, k).some((n) => Object.hasOwn(body, n));
  // The parts of an object with a type of its own are known after the read only.
  if (!row.byType && row.empties.every((k) => isNamed(row, k))) return null;
  const refusal = (detail, how, data) => ({ ...fail(CODES.VALIDATION_FAILED, detail, `Nothing was sent. ${how} A field that you name with null or an empty value is emptied on purpose.`), ...(data ? { data: ok(data).data } : {}) });
  const from = readBefore({ method, path }), id = Object.values(params).at(-1);
  let answer; try { answer = await read(from); } catch (error) { if (error?.code === CODES.LOCATION_FORBIDDEN) throw error; answer = null; }
  const why = answer?.ok ? 'the answer came in another form' : answer?.status ? `HTTP ${answer.status}` : 'no answer';
  if ([400, 404, 422].includes(answer?.status)) return null;      // it is not there: HighLevel says so to the save too
  const { rows, one } = row.read, list = answer?.ok ? answer.json?.[rows] : null, stored = rows ? (Array.isArray(list) ? list.find((r) => (r?.id ?? r?._id) === id) ?? null : undefined) : answer?.ok && isMap(answer.json?.[one]) ? answer.json[one] : undefined;
  if (stored === null) return null;
  const blind = `HighLevel empties what a save on this route does not name, and nobody could read (${why}) if something stands in ${row.empties.join(', ')}`;
  // What such an object can lose depends on its type, and the read is the only one that says the type. So no body is complete.
  if (stored === undefined && row.byType) return fail(CODES.VALIDATION_FAILED, `${blind}, or in a part that only some types have`, `Nothing was sent, and it is not possible now: ${row.tool} needs the same read. Send it again in a minute. If the read is refused each time, this login may not see it: change it in HighLevel (${row.inApp}).`);
  if (stored === undefined) return refusal(blind, `Use ${row.tool}, or read ${from} and name ${row.empties.join(', ')} in the body too.`);
  const spec = { ...row, ...row.byType?.(stored) }, lost = spec.empties.filter((k) => isFilled(stored[k]) && !isNamed(spec, k)), fault = row.refuse?.(stored, body), warns = fault ? ` ${fault.why[0].toUpperCase()}${fault.why.slice(1)}. ${fault.instead}` : '';
  if (!lost.length) { if (fault) notes.push(warns.trim()); return null; }
  const nameOf = (k) => saveNames(spec, k)[0], keep = Object.fromEntries(lost.map((k) => [nameOf(k), stored[k]])), hidden = JSON.stringify(ok(keep).data) !== JSON.stringify(keep);
  return refusal(`HighLevel empties what a save on this route does not name. These are filled and not in the body: ${lost.map(nameOf).join(', ')}`,
    `Use ${row.tool}: it keeps them by itself.${hidden ? ' The stored text holds a secret, so it is not shown here to send along.' : ' Or send the same call with the fields of data.keep in the body.'}${warns}`, hidden ? null : { keep });
}

/** The GET that shows what this save changes, or null for a route that is not in the table. */
export function readBefore({ method, path }) {
  const { row, params } = savedRoute(method, path) ?? {};
  return row?.read ? row.read.path.replace(/\{([^}]+)\}/g, (_, name) => encodeURIComponent(params[name])) : null;
}

/** For the refusal of core/foreign-accounts.mjs, which comes before ours: what the body of this save has to hold too, or ''. */
export function alsoToHold({ method, path, body }) {
  const { row } = savedRoute(method, path) ?? {}, held = (k) => isMap(body) && [row.names?.[k] ?? k, ...(row.also?.[k] ?? [])].some((n) => Object.hasOwn(body, n));
  const open = row?.save === 'replaces' ? row.empties.filter((k) => !held(k)).map((k) => row.names?.[k] ?? k) : [];
  return open.length ? ` This save empties what it does not name, so the body must also hold ${open.join(', ')} when ${open.length > 1 ? 'they are' : 'it is'} filled.` : '';
}

/** For the answer of a raw save on a route where nobody knows what happens to the rest; else null. */
export function rawSaveNote({ method, path }) {
  return savedRoute(method, path)?.row.save === 'unknown' ? 'Nobody has seen if HighLevel keeps the fields that this save did not name. Read the object and compare it with what stood there before.' : null;
}
