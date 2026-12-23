// bl-1585: PUT /calendars/{id} keeps every field that a save does not name, but not the opening hours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { hoursToSend, rawHoursRefusal, sameHours } from '../core/calendar-hours.mjs';
import { TOOLS } from './helpers/tools.mjs';

const LOC = 'Loc00000000000000001', CAL = 'Calendar000000000001', tool = (name) => TOOLS.find((t) => t.name === name);
const open = (openHour = 9, closeHour = 12) => ({ openHour, openMinute: 0, closeHour, closeMinute: 30 }), day = (d, ...hours) => ({ daysOfTheWeek: [d].flat(), hours: hours.length ? hours : [open()] });
const WEEK = [day(1), day(2), day(3)];

test('hoursToSend: rows of one day each, as HighLevel takes them', () => {
  assert.deepEqual(hoursToSend(WEEK), { rows: WEEK }); assert.deepEqual(hoursToSend([day([1, 2, 3])]), { rows: WEEK }, 'a row with several days');
  assert.deepEqual(hoursToSend([day([1, 2]), day([2, 3], open(14, 17))]), { rows: [day(1), day(2, open(), open(14, 17)), day(3, open(14, 17))] }, 'a day in two rows keeps both times'); assert.deepEqual(hoursToSend([day(1), day(1)]), { rows: [day(1)] }, 'the same time twice is one');
  assert.deepEqual(hoursToSend([{ _id: 'x', id: 'y', ...day(5) }]), { rows: [day(5)] }, 'the ids of the rows stay out'); assert.deepEqual(hoursToSend([day(0), day(6)]), { rows: [day(0), day(6)] }, 'Sunday is 0');
  const stored = [day([1, 2])], before = structuredClone(stored); hoursToSend(stored); assert.deepEqual(stored, before, 'the stored object is not touched');
  for (const none of [undefined, null, '', {}, [], [day([])], [{ daysOfTheWeek: [1], hours: [] }]]) assert.deepEqual(hoursToSend(none), { rows: [] }, JSON.stringify(none));
  for (const odd of ['9 to 5', 7, true, { monday: [open()] }, [7], ['mon'], [null], [{ start: '09:00', end: '17:00' }], [{ daysOfTheWeek: 1, hours: [open()] }], [{ daysOfTheWeek: [1] }], [{ daysOfTheWeek: ['1'], hours: [open()] }], [{ daysOfTheWeek: [7], hours: [open()] }], [{ daysOfTheWeek: [1], hours: ['9-5'] }], [{ ...day(1), breaks: [open()] }], [day(1), 7]]) assert.equal(hoursToSend(odd).rows, null, JSON.stringify(odd));
});

test('sameHours: the order of the days and the form of the rows do not count, a lost minute does', () => {
  assert.equal(sameHours(WEEK, [day(3), day([2, 1])]), true); assert.equal(sameHours({}, []), true); assert.equal(sameHours(undefined, {}), true); assert.equal(sameHours([day(1, open(14, 17), open())], [day(1, open(), open(14, 17))]), true);
  for (const other of [{}, [], [day(1), day(2)], [day(1), day(2), day(3, open(9, 13))], [...WEEK, day(4)], 'x']) assert.equal(sameHours(WEEK, other), false, JSON.stringify(other)); assert.equal(sameHours([{ start: 1 }], [{ start: 1 }]), true); assert.equal(sameHours([{ start: 1 }], {}), false); assert.equal(sameHours([{ start: 1 }], [{ start: 2 }]), false);
});

/** A calendar that behaves like HighLevel: a save keeps what it does not name, empties the hours, and refuses a row with several days. */
function world(more = {}, { put = null, get = null } = {}) {
  let calendar = { id: CAL, locationId: LOC, name: 'TEST calendar', calendarType: 'event', isActive: false, eventColor: '#16B364', slotDuration: 30, openHours: structuredClone(WEEK), availabilities: [], teamMembers: [], ...more }; const calls = [];
  const gw = { loc: LOC, rail: 'ai', call: async (method, path, body) => { calls.push({ method, path, body: structuredClone(body) });
    if (method === 'GET') return get?.(calls.filter((c) => c.method === 'GET').length) ?? { ok: true, status: 200, json: { calendar: structuredClone(calendar) } };
    if (Array.isArray(body.openHours) && body.openHours.some((r) => r.daysOfTheWeek.length !== 1)) return { ok: false, status: 422, json: { message: ['openHours.0.must be a valid day of week'] } };
    calendar = put ? put(calendar, body) : { ...calendar, openHours: {}, ...structuredClone(body) }; return { ok: true, status: 200, json: { calendar } }; } };
  return { calls, deps: { makeGw: () => gw, state: {}, sleep: async () => {} }, stored: () => calendar, puts: () => calls.filter((c) => c.method === 'PUT') };
}
const change = (w, args = {}) => tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#D50000' }, confirm: true, acceptReplaceRisk: false, ...args }, w.deps);

test('update_calendar sends the stored hours along, without a question, and reads them back', async () => {
  const w = world(), r = await change(w); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.data.outcome, 'applied'); assert.deepEqual(w.puts()[0].body, { eventColor: '#D50000', openHours: WEEK }); assert.deepEqual(w.stored().openHours, WEEK); assert.deepEqual(r.data.guardedFieldsChanged, []); assert.deepEqual(w.calls.map((c) => c.method), ['GET', 'PUT', 'GET']);
  const several = world({ openHours: [day([1, 2, 3])] }), s = await change(several); assert.equal(s.ok, true, JSON.stringify(s)); assert.deepEqual(several.puts()[0].body.openHours, WEEK); assert.equal(s.data.outcome, 'applied', 'the same hours in another form'); assert.deepEqual(s.data.guardedFieldsChanged, []);
  const preview = world(), p = await change(preview, { confirm: false }); assert.deepEqual(p.data.body.openHours, WEEK); assert.deepEqual(p.data.changed, ['eventColor']); assert.match(p.data.note, /opening hours/); assert.deepEqual(preview.puts(), []);
  for (const none of [{}, [], null]) { const e = world({ openHours: none }); assert.equal((await change(e)).ok, true); assert.deepEqual(e.puts()[0].body, { eventColor: '#D50000' }, JSON.stringify(none)); }
});

test('update_calendar: hours that are gone after the save are an error that holds them, and the way to put them back', async () => {
  for (const after of [{}, [day(1)]]) { const w = world({}, { put: (c, b) => ({ ...c, ...b, openHours: after }) }), r = await change(w); assert.equal(r.ok, false); assert.equal(r.code, 'ENGINE_ABORT'); assert.match(r.detail, /change is stored, but the opening hours/); assert.deepEqual(r.data.openHoursBefore, WEEK); assert.equal(r.data.changes.eventColor.applied, true); assert.match(r.remediation, /raw_request PUT \/calendars\/.*openHours/s); }
});

test('the question for acceptReplaceRisk is a question, not a failed connection, and the preview asks it already; hours in an unknown form are told as what they are', async () => {
  const dates = [{ _id: 'a', calendarId: CAL, date: '2027-01-05', hours: [open()], deleted: false }], odd = [{ start: '09:00', end: '17:00' }];
  for (const more of [{ availabilities: dates }, { openHours: odd }]) { const w = world(more), r = await change(w); assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r)); assert.match(r.remediation, /acceptReplaceRisk:true/); assert.match(r.remediation, /[Aa]sk the user/); assert.doesNotMatch(JSON.stringify(r), /transport/); assert.deepEqual(w.puts(), []);
    const p = await change(world(more), { confirm: false }); assert.equal(p.ok, true); assert.match(p.data.note, /acceptReplaceRisk:true/); }
  const r = await change(world({ openHours: odd })); assert.match(r.detail, /the opening hours stand in a form that nobody has seen, so the tool cannot send them along, and HighLevel empties hours that a save does not name/); assert.doesNotMatch((await change(world(), { confirm: false })).data.note, /acceptReplaceRisk/);
  const text = JSON.parse(readFileSync(new URL('../tool-descriptions.json', import.meta.url), 'utf8')).update_calendar.description; assert.match(text, /form that nobody has seen/);
});

test('a refusal of our own handler does not speak of a failed connection', async () => {
  const w = { deps: { state: {}, makeGw: () => ({ loc: LOC, call: async () => ({ ok: true, status: 200, json: { event: { _id: CAL, id: CAL, locationId: LOC, status: 'published', type: 'rsvp' } } }) }) } };
  for (const [patch, says] of [[{ type: 'ticketed' }, /Nothing was sent/], [{ other: 1 }, /keys outside the typed patch/], [{}, /names no setting/]]) { const r = await tool('update_event').handler({ locationId: LOC, eventId: CAL, patch, confirm: true }, w.deps); assert.equal(r.ok, false); assert.match(r.detail, says); assert.doesNotMatch(r.remediation, /transport/); }
});

test('acceptReplaceRisk is asked only for dates with hours of their own, and for hours in a form that nobody knows', async () => {
  const dates = [{ _id: 'a', calendarId: CAL, date: '2027-01-05', hours: [open()], deleted: false }]; let w = world({ availabilities: dates }), r = await change(w); assert.equal(r.ok, false); assert.match(r.detail, /availabilities/); assert.doesNotMatch(r.detail, /opening hours/); assert.match(r.remediation, /acceptReplaceRisk:true/); assert.deepEqual(w.puts(), []);
  w = world({ availabilities: dates }); r = await change(w, { acceptReplaceRisk: true }); assert.equal(r.ok, true); assert.deepEqual(w.puts()[0].body, { eventColor: '#D50000', openHours: WEEK }, 'the hours go along all the same');
  const odd = [{ start: '09:00', end: '17:00' }]; w = world({ openHours: odd }); r = await change(w); assert.equal(r.ok, false); assert.match(r.detail, /opening hours/); assert.deepEqual(w.puts(), []); w = world({ openHours: odd }); r = await change(w, { acceptReplaceRisk: true }); assert.equal('openHours' in w.puts()[0].body, false); assert.deepEqual(r.data.guardedFieldsChanged, ['openHours']); assert.deepEqual(r.data.guardedBefore.openHours, odd);
  const read = await tool('get_calendar').handler({ locationId: LOC, calendarId: CAL }, world().deps); assert.deepEqual(read.data.replaceRisk.needsAck, []); assert.match(read.data.replaceRisk.warning, /opening hours.*along/); assert.deepEqual((await tool('get_calendar').handler({ locationId: LOC, calendarId: CAL }, world({ availabilities: dates }).deps)).data.replaceRisk.needsAck, ['availabilities']);
});

const raw = (w, args = {}) => tool('raw_request').handler({ locationId: LOC, method: 'PUT', path: `/calendars/${CAL}`, host: 'ai', body: { eventColor: '#D50000' }, confirm: true, ...args }, w.deps);
test('a raw PUT on a calendar that leaves the hours out is refused, with the hours to send', async () => {
  for (const path of [`/calendars/${CAL}`, `/calendars/${CAL}/`, `/calendars/${CAL}?a=1`, `/calendars/%43${CAL.slice(1)}`, `/%63alendars/${CAL}`]) { const w = world({ openHours: [day([1, 2, 3])] }), r = await raw(w, { path }); assert.equal(r.ok, false, path); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /openHours/); assert.doesNotMatch(r.detail + r.remediation, /slotDuration|enableRecurring/); assert.deepEqual(r.data.openHours, WEEK); assert.deepEqual(w.puts(), []); const again = await raw(w, { path, body: { eventColor: '#D50000', openHours: r.data.openHours } }); assert.equal(again.ok, true, JSON.stringify(again)); assert.equal(sameHours(w.stored().openHours, WEEK), true, 'one step repairs the call'); }
  for (const openHours of [WEEK, [], {}, null]) { const w = world(); await raw(w, { body: { eventColor: '#D50000', openHours } }); assert.deepEqual(w.calls.map((c) => c.method), ['PUT'], `named: ${JSON.stringify(openHours)}`); }
  for (const none of [{}, [], null, undefined]) { const w = world({ openHours: none }); assert.equal((await raw(w)).ok, true); assert.equal(w.puts().length, 1, 'no hours, nothing to lose'); }
});

test('the other calendar routes, a preview and a calendar that nobody can read', async () => {
  for (const [method, path] of [['PUT', '/calendars/groups/x1'], ['PUT', `/calendars/schedules/${CAL}`], ['POST', '/calendars/'], ['DELETE', `/calendars/${CAL}`], ['PUT', '/calendars'], ['PUT', `/x/calendars/${CAL}`]]) assert.equal(await rawHoursRefusal({ method, path, body: { a: 1 }, read: async () => { throw new Error('no read'); } }), null, `${method} ${path}`);
  for (const body of [null, undefined, [{ a: 1 }], 'x']) assert.equal(await rawHoursRefusal({ method: 'PUT', path: `/calendars/${CAL}`, body, read: async () => { throw new Error('no read'); } }), null, 'no body of a calendar'); assert.equal(await rawHoursRefusal({ method: 'PUT', path: '/calendars/%E0%A4%A', body: { a: 1 }, read: async () => ({ ok: false, status: 404 }) }), null);
  const w = world(); assert.equal((await raw(w, { confirm: false })).code, 'CONFIRM_REQUIRED'); assert.deepEqual(w.calls, []);
  const go = (answer) => rawHoursRefusal({ method: 'PUT', path: `/calendars/${CAL}`, body: { a: 1 }, read: async () => { if (answer instanceof Error) throw answer; return answer; } });
  for (const status of [400, 404, 422]) assert.equal(await go({ ok: false, status, json: {} }), null, 'HighLevel itself says that it is not there'); for (const lost of [{ ok: false, status: 500, json: {} }, { ok: false, status: 403, json: {} }, { ok: true, status: 200, json: null }, { ok: true, status: 200, json: 'x' }, new Error('lost')]) { const r = await go(lost); assert.match(r.detail, /nobody could read/); assert.match(r.remediation, /name openHours/); }
  const forbidden = Object.assign(new Error('of another account'), { code: 'LOCATION_FORBIDDEN' }); await assert.rejects(go(forbidden), /another account/, 'the limit to one account is never a question about hours');
  const odd = await go({ ok: true, status: 200, json: { calendar: { openHours: [{ start: 1 }] } } }); assert.match(odd.detail, /openHours/); assert.deepEqual(odd.data.openHours, [{ start: 1 }]); assert.equal(await go({ ok: true, status: 200, json: { id: CAL, openHours: {} } }), null, 'without the envelope');
});

const TEAM = [{ userId: 'User0000000000000001', isPrimary: true, priority: 0.5 }];
test('hours that are gone: the body that puts them back also works for a calendar with a team', async () => {
  const strict = { calendarType: 'collective', teamMembers: TEAM }; let gone = true;
  const w = world(strict, { put: (c, b) => (gone ? { ...c, ...b, openHours: {} } : { ...c, ...b }) }), r = await change(w); assert.equal(r.code, 'ENGINE_ABORT'); assert.deepEqual(r.data.putBack, { openHours: WEEK, teamMembers: TEAM }); assert.match(r.remediation, /body data\.putBack/); gone = false;
  assert.equal((await raw(w, { body: r.data.putBack })).ok, true); assert.deepEqual(w.stored().openHours, WEEK); const bare = world({}, { put: (c, b) => ({ ...c, ...b, openHours: {} }) }); assert.deepEqual((await change(bare)).data.putBack, { openHours: WEEK });
});

test('a raw PUT on a calendar with a team gets the team to send too', async () => {
  let w = world({ calendarType: 'collective', teamMembers: TEAM }), r = await raw(w); assert.deepEqual(r.data, { openHours: WEEK, teamMembers: TEAM }); assert.match(r.remediation, /teamMembers/); r = await raw(w, { body: { eventColor: '#D50000', ...r.data } }); assert.equal(r.ok, true);
  w = world({ calendarType: 'collective', teamMembers: TEAM }); r = await raw(w, { body: { teamMembers: TEAM } }); assert.deepEqual(r.data, { openHours: WEEK }); assert.doesNotMatch(r.remediation, /teamMembers/); r = await raw(world()); assert.deepEqual(r.data, { openHours: WEEK });
});

test('the answer says when the hours were read: a change in the same moment is written over', async () => {
  const w = world(), r = await change(w); assert.match(r.data.readBack, /as they stood directly before the save/); const none = await change(world({ openHours: {} })); assert.doesNotMatch(none.data.readBack, /hours/);
});
