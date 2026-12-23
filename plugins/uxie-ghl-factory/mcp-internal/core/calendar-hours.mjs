// The opening hours of a calendar (bl-1585). PUT /calendars/{id} keeps every other field that a save does not name, but it empties openHours (live
// 2026-12-23), and nothing in the answer says so. So each save carries the stored hours. HighLevel takes them as rows of ONE day each; it refuses
// a row with several days with 422. (Where a schedule governs the calendar, the times come from the schedule, not from here.)
import { CODES, fail } from './errors.mjs';

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), KNOWN = ['daysOfTheWeek', 'hours', 'id', '_id'];
const isEmpty = (v) => v === undefined || v === null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0);

/** The stored hours as a save takes them. → { rows }: [] when there are none, null when they stand in a form that nobody has seen. */
export function hoursToSend(stored) {
  if (isEmpty(stored)) return { rows: [] };
  const known = (row) => isMap(row) && Array.isArray(row.daysOfTheWeek) && row.daysOfTheWeek.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) && Array.isArray(row.hours) && row.hours.every(isMap) && Object.keys(row).every((k) => KNOWN.includes(k));
  if (!Array.isArray(stored) || !stored.every(known)) return { rows: null };
  const days = new Map();
  for (const { daysOfTheWeek, hours } of stored) for (const d of daysOfTheWeek) for (const time of hours) { const same = days.get(d) ?? days.set(d, new Map()).get(d); same.set(JSON.stringify(sorted(time)), time); }
  return { rows: [...days].map(([d, times]) => ({ daysOfTheWeek: [d], hours: [...times.values()].map((t) => structuredClone(t)) })) };
}
const sorted = (o) => Object.fromEntries(Object.keys(o).sort().map((k) => [k, o[k]]));
/** The same times on the same days? The order and the form of the rows do not count. */
export function sameHours(a, b) {
  const plain = (v) => { const { rows } = hoursToSend(v); return JSON.stringify(rows === null ? v : rows.map(({ daysOfTheWeek, hours }) => [daysOfTheWeek[0], hours.map((t) => JSON.stringify(sorted(t))).sort()]).sort(([x], [y]) => x - y)); };
  return plain(a) === plain(b);
}

/** A collective calendar refuses a save without its team ("isPrimary" required), and every one refuses an empty team. */
export const teamOf = (calendar) => (Array.isArray(calendar?.teamMembers) && calendar.teamMembers.length ? { teamMembers: calendar.teamMembers } : {});

const CALENDAR = /^\/calendars\/[^/]+$/i, decoded = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
/**
 * A raw PUT of a calendar that does not name openHours: the refusal that holds the hours to send, or null. read(path): the GET of the calendar.
 */
export async function rawHoursRefusal({ method, path, body, read }) {
  const route = String(path).split('?')[0].replace(/\/{2,}/g, '/').replace(/\/$/, '');
  if (method !== 'PUT' || !CALENDAR.test(decoded(route)) || !isMap(body) || Object.hasOwn(body, 'openHours')) return null;
  const refusal = (detail, how, data) => ({ ...fail(CODES.VALIDATION_FAILED, detail, `Nothing was sent. ${how} To clear them on purpose, name openHours with an empty value.`), ...(data ? { data } : {}) });
  let answer; try { answer = await read(route); } catch (error) { if (error?.code === CODES.LOCATION_FORBIDDEN) throw error; answer = null; }
  if ([400, 404, 422].includes(answer?.status)) return null;      // no such calendar: HighLevel says it to the save too
  const calendar = answer?.ok ? answer.json?.calendar ?? answer.json : null;
  if (!isMap(calendar)) return refusal('this save does not name openHours, so HighLevel empties the opening hours, and nobody could read if the calendar holds some', 'Read the calendar, then name openHours in the body too.');
  const { rows } = hoursToSend(calendar.openHours); if (rows?.length === 0) return null;
  const team = Object.hasOwn(body, 'teamMembers') ? {} : teamOf(calendar);
  return refusal('this save does not name openHours, and HighLevel empties the opening hours of a calendar that a save does not name. It keeps the other fields',
    (rows ? 'Send the same call with openHours as data.openHours holds them, one row for each day.' : 'The hours stand in a form that nobody has seen; data.openHours holds them as they are. Try them in the body: a wrong form is refused and changes nothing.')
    + (team.teamMembers ? ' This calendar has a team, and HighLevel can refuse a save without it: send data.teamMembers as teamMembers too.' : ''), { openHours: rows ?? calendar.openHours, ...team });
}
