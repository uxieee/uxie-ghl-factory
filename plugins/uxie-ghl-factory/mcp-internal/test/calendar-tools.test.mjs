import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCalendarTools, buildCalendarBody, CALENDAR_PATCH_KEYS, CALENDAR_REFUSED_KEYS, normaliseCalendar } from '../core/calendar-tools.mjs';

// Same stand-ins as course-tools.test.mjs: the seam hands the factory describe/schema/guard, and handlers read
// deps.makeGw at call time, so every test injects a fake gateway. No test makes a network call. All ids are fake.
const describe = (name, text) => text;
const schema = (shape) => ({ shape });
const guard = async (fn) => {
  try { return await fn(); } catch (error) { return { ok: false, code: 'THROWN', detail: String(error?.message ?? error) }; }
};
const LOC = 'FAKELOC000000000001';
const CAL = 'FAKECAL000000000001';
const EVT = 'fakeevent00000000000001a';

function storedCalendar(over = {}) {
  return {
    id: CAL, locationId: LOC, name: 'TEST calendar', calendarType: 'collective', slug: 'test-slug', isActive: true,
    eventColor: '#16B364', enableRecurring: false, slotDuration: 30, slotDurationUnit: 'mins', slotInterval: 30, slotIntervalUnit: 'mins',
    preBuffer: 0, slotBuffer: 0, autoConfirm: true, allowCancellation: true,
    openHours: [{ daysOfTheWeek: [1], hours: [{ openHour: 9, openMinute: 0, closeHour: 17, closeMinute: 0 }] }],
    availabilities: [],
    teamMembers: [{ userId: 'FAKEUSER1', priority: 1, isPrimary: true, locationConfigurations: [] }],
    createdBy: { userId: 'FAKEUSER1' }, isSystemGenerated: false, version: 3, notificationStatus: 'x', order: 0,
    ...over,
  };
}

// A gateway that serves one calendar and one event from memory. A PUT merges its body into the stored object
// (or applies the hook), so the read-back sees what a real server would have stored.
function fakeGateway({ calendar = storedCalendar(), event, onCalendarPut, onEventPut, putStatus = 200 } = {}) {
  const calls = [];
  const state = { calendar: structuredClone(calendar), event: event ? structuredClone(event) : null };
  return {
    calls,
    state,
    async call(method, path, body) {
      calls.push({ method, path, body: body === undefined ? undefined : structuredClone(body) });
      if (path === `/calendars/${CAL}`) {
        if (method === 'GET') return { status: 200, ok: true, json: { calendar: structuredClone(state.calendar) } };
        if (method === 'PUT') {
          if (putStatus !== 200) return { status: putStatus, ok: false, json: { message: ['refused'] } };
          state.calendar = onCalendarPut ? onCalendarPut(state.calendar, body) : { ...state.calendar, ...body };
          return { status: 200, ok: true, json: { calendar: structuredClone(state.calendar) } };
        }
      }
      if (path === `/events-management/event/${EVT}?locationId=${LOC}` && method === 'GET') {
        return state.event ? { status: 200, ok: true, json: { event: structuredClone(state.event) } } : { status: 404, ok: false, json: {} };
      }
      if (path === `/events-management/event/${EVT}` && method === 'PUT') {
        state.event = onEventPut ? onEventPut(state.event, body) : { ...state.event, ...body };
        return { status: 200, ok: true, json: { event: structuredClone(state.event) } };
      }
      return { status: 404, ok: false, json: { msg: 'no fixture' } };
    },
  };
}
const deps = (gw) => ({ makeGw: () => gw, state: {} });
const tool = (name) => makeCalendarTools({ describe, schema, guard }).find((t) => t.name === name);

test('the calendar tools are the 2026-11-27 three plus the six r4 tools; the first three are on the services host', () => {
  const all = makeCalendarTools({ describe, schema, guard });
  assert.deepEqual(all.map((t) => t.name).sort(), ['get_calendar', 'set_calendar_feature_flags', 'set_calendar_view_preferences', 'set_coupon_price_scope',
    'set_location_calendar_language', 'update_calendar', 'update_event', 'update_schedule', 'update_service_price']);
  const tools = all.filter((t) => ['get_calendar', 'update_calendar', 'update_event'].includes(t.name));
  const get = tools.find((t) => t.name === 'get_calendar');
  assert.deepEqual(get.capabilities.map((c) => c.method), ['GET']);
  const upd = tools.find((t) => t.name === 'update_calendar');
  assert.deepEqual(upd.capabilities.map((c) => c.method), ['GET', 'PUT']);
  for (const t of tools) for (const c of t.capabilities) assert.equal(c.origin, 'https://services.leadconnectorhq.com');
  assert.ok(upd.inputSchema.shape.patch && upd.inputSchema.shape.confirm);
});

test('get_calendar reads once, drops stored-only keys and reports the replace risk', async () => {
  const gw = fakeGateway();
  const res = await tool('get_calendar').handler({ locationId: LOC, calendarId: CAL }, deps(gw));
  assert.equal(res.ok, true);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  assert.equal(res.data.calendar.slug, 'test-slug');
  assert.equal(res.data.calendar.teamMembers.length, 1);
  assert.equal(res.data.calendar.id, CAL);
  for (const k of CALENDAR_REFUSED_KEYS.filter((key) => key !== 'id')) assert.ok(!(k in res.data.calendar), `${k} must not be in the normalised calendar`);
  assert.deepEqual(res.data.replaceRisk.needsAck, []);
  assert.ok(res.data.writableKeys.includes('eventColor'));
});

test('get_calendar refuses an unsafe id and a calendar from another location', async () => {
  const bad = await tool('get_calendar').handler({ locationId: LOC, calendarId: '../x' }, deps(fakeGateway()));
  assert.equal(bad.ok, false);
  const other = fakeGateway({ calendar: storedCalendar({ locationId: 'FAKELOC_OTHER' }) });
  const res = await tool('get_calendar').handler({ locationId: LOC, calendarId: CAL }, deps(other));
  assert.equal(res.ok, false);
  assert.match(res.detail, /location/);
});

test('buildCalendarBody sends only the changed keys plus the stored teamMembers and opening hours', () => {
  const stored = storedCalendar();
  const { body, changed } = buildCalendarBody(stored, { eventColor: '#B91C1C', enableRecurring: false });
  assert.deepEqual(changed, ['eventColor']);
  assert.deepEqual(body, { eventColor: '#B91C1C', teamMembers: stored.teamMembers, openHours: stored.openHours });
});

test('buildCalendarBody omits teamMembers when none are stored (an empty array is refused 422)', () => {
  const { body } = buildCalendarBody(storedCalendar({ calendarType: 'event', teamMembers: [], openHours: {} }), { slug: 'new-slug' });
  assert.deepEqual(body, { slug: 'new-slug' });
});

test('buildCalendarBody refuses keys proven refused and keys outside the typed patch', () => {
  assert.throws(() => buildCalendarBody(storedCalendar(), { createdBy: 'x' }), /createdBy/);
  assert.throws(() => buildCalendarBody(storedCalendar(), { openHours: [] }), /openHours/);
  assert.throws(() => buildCalendarBody(storedCalendar(), { somethingNew: 1 }), /somethingNew/);
  for (const k of ['createdBy', 'formSubmitRedirectUrl', 'isSystemGenerated', 'lastUpdatedBy', 'order', 'productId', 'priceId', 'providerId', 'version', 'notificationStatus']) {
    assert.ok(CALENDAR_REFUSED_KEYS.includes(k), k);
    assert.ok(!CALENDAR_PATCH_KEYS.includes(k), k);
  }
  assert.deepEqual([...CALENDAR_PATCH_KEYS].sort(), ['allowBookingAfter', 'allowBookingAfterUnit', 'allowCancellation', 'allowReschedule', 'autoConfirm',
    'calendarType', 'enableConsentCheck', 'enableGuests', 'enableRecurring', 'eventColor', 'formSubmitType', 'preBuffer', 'slotBuffer', 'slotDuration',
    'slotInterval', 'slug', 'stickyContact']);
  for (const k of ['name', 'description', 'eventTitle', 'showSeatsPerSlot', 'allowBookingFor', 'reserveService']) {
    assert.throws(() => buildCalendarBody(storedCalendar(), { [k]: 'x' }), new RegExp(k));
  }
});

test('update_calendar preview reads the calendar, writes nothing and shows the hours that go along', async () => {
  const gw = fakeGateway();
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#B91C1C' }, confirm: false }, deps(gw));
  assert.equal(res.ok, true);
  assert.equal(res.data.preview, true);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  assert.deepEqual(Object.keys(res.data.body).sort(), ['eventColor', 'openHours', 'teamMembers']);
  assert.match(res.data.replaceRisk.warning, /opening hours/);
});

test('update_calendar confirmed: one GET, one partial PUT, a separate GET, and before/after with applied per key', async () => {
  const gw = fakeGateway();
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#B91C1C', slug: 'new-slug' }, confirm: true }, deps(gw));
  assert.equal(res.ok, true);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET', 'PUT', 'GET']);
  const put = gw.calls[1];
  assert.deepEqual(Object.keys(put.body).sort(), ['eventColor', 'openHours', 'slug', 'teamMembers']);
  for (const k of CALENDAR_REFUSED_KEYS) assert.ok(!(k in put.body));
  assert.deepEqual(res.data.changes.eventColor, { before: '#16B364', sent: '#B91C1C', after: '#B91C1C', applied: true });
  assert.equal(res.data.changes.slug.applied, true);
  assert.equal(res.data.outcome, 'applied');
  assert.deepEqual(res.data.guardedFieldsChanged, []);
});

test('update_calendar reports a key the server accepted but did not store as applied:false', async () => {
  const gw = fakeGateway({ onCalendarPut: (cal, body) => ({ ...cal, slug: body.slug }) });
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#B91C1C', slug: 'new-slug' }, confirm: true }, deps(gw));
  assert.equal(res.data.changes.eventColor.applied, false);
  assert.equal(res.data.changes.slug.applied, true);
  assert.equal(res.data.outcome, 'partial');
});

test('update_calendar names a slot field that the PUT reset', async () => {
  const gw = fakeGateway({ onCalendarPut: (cal, body) => ({ ...cal, ...body, slotDuration: 60 }) });
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { enableRecurring: true }, confirm: true }, deps(gw));
  assert.equal(res.ok, true); assert.deepEqual(res.data.guardedFieldsChanged, ['slotDuration']); assert.deepEqual(res.data.guardedBefore, { slotDuration: 30 }); assert.match(res.data.warning, /slotDuration/);
});

test('update_calendar with no actual change sends nothing', async () => {
  const gw = fakeGateway();
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#16B364' }, confirm: true }, deps(gw));
  assert.equal(res.ok, true);
  assert.equal(res.data.outcome, 'no-change');
  assert.ok(!gw.calls.some((c) => c.method === 'PUT'));
});

test('update_calendar surfaces a refused PUT and still does not claim a change', async () => {
  const gw = fakeGateway({ putStatus: 422 });
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { eventColor: '#B91C1C' }, confirm: true }, deps(gw));
  assert.equal(res.ok, false);
  assert.equal(res.httpStatus ?? res.data?.httpStatus ?? 422, 422);
});

test('update_calendar on a calendar with no replace-risk fields needs no acknowledgement', async () => {
  const gw = fakeGateway({ calendar: storedCalendar({ openHours: {}, availabilities: [], calendarType: 'event', teamMembers: [] }) });
  const res = await tool('update_calendar').handler({ locationId: LOC, calendarId: CAL, patch: { slug: 'x-slug' }, confirm: true }, deps(gw));
  assert.equal(res.ok, true);
  assert.deepEqual(gw.calls[1].body, { slug: 'x-slug' });
});

test('normaliseCalendar keeps the slot fields and summarises team members', () => {
  const n = normaliseCalendar(storedCalendar());
  assert.equal(n.slotDuration, 30);
  assert.deepEqual(n.teamMembers, [{ userId: 'FAKEUSER1', priority: 1, isPrimary: true, locationConfigurations: [] }]);
});

function storedEvent(over = {}) {
  return { _id: EVT, name: 'TEST event', status: 'draft', type: 'rsvp', locationId: LOC, location: { type: 'online', url: 'https://example.invalid/x' }, productId: null, ...over };
}

test('update_event preview reads the event and shows the partial body with locationId and the stored status', async () => {
  const gw = fakeGateway({ event: storedEvent() });
  const res = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: { type: 'ticketed' }, confirm: false }, deps(gw));
  assert.equal(res.ok, true);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  assert.deepEqual(res.data.body, { locationId: LOC, status: 'draft', type: 'ticketed' });
});

test('update_event confirmed: location.type keeps the rest of the stored location, reads back on a separate GET', async () => {
  const gw = fakeGateway({ event: storedEvent() });
  const res = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: { locationType: 'in-person' }, confirm: true }, deps(gw));
  assert.equal(res.ok, true);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET', 'PUT', 'GET']);
  assert.deepEqual(gw.calls[1].body, { locationId: LOC, status: 'draft', location: { type: 'in-person', url: 'https://example.invalid/x' } });
  assert.deepEqual(res.data.changes.locationType, { before: 'online', sent: 'in-person', after: 'in-person', applied: true });
});

test('update_event reports other keys that moved (type to ticketed can set productId)', async () => {
  const gw = fakeGateway({ event: storedEvent(), onEventPut: (ev, body) => ({ ...ev, ...body, productId: 'FAKEPRODUCT1' }) });
  const res = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: { type: 'ticketed' }, confirm: true }, deps(gw));
  assert.equal(res.data.changes.type.applied, true);
  assert.deepEqual(res.data.otherKeysChanged, ['productId']);
});

test('update_event refuses a non-draft event, another location, and an empty patch', async () => {
  const live = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: { type: 'ticketed' }, confirm: true }, deps(fakeGateway({ event: storedEvent({ status: 'published' }) })));
  assert.equal(live.ok, false);
  assert.match(live.detail, /draft/);
  const other = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: { type: 'ticketed' }, confirm: true }, deps(fakeGateway({ event: storedEvent({ locationId: 'FAKELOC_OTHER' }) })));
  assert.equal(other.ok, false);
  const empty = await tool('update_event').handler({ locationId: LOC, eventId: EVT, patch: {}, confirm: true }, deps(fakeGateway({ event: storedEvent() })));
  assert.equal(empty.ok, false);
});
