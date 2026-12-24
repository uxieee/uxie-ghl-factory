// W9 (calendar E axis): typed calendar and event tools. get_calendar reads one calendar, normalised. update_calendar
// changes named settings with the partial body proven live on 2026-11-09: {<changed keys>, teamMembers: <stored>}, each
// key set and restored on a TEST calendar and read back on a separate GET. update_event changes an event's type or
// location type with {locationId, status, <changed keys>}, proven live on 2026-11-27 on a TEST draft event, set and
// restored. Same seam pattern as course-tools.mjs: tools.mjs spreads makeCalendarTools; handlers read deps.makeGw at
// call time.
import { z } from 'zod';
import { CODES, ok, fail, fromHttp } from './errors.mjs';
import { isSafeId } from './course-tools.mjs';
import { hoursToSend, sameHours, teamOf } from './calendar-hours.mjs';
import { leavingOut } from './left-out.mjs';

const SERVICES = 'https://services.leadconnectorhq.com';
const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

// Keys the calendar update DTO refuses with 422 "property <key> should not exist" when a body echoes the GET
// (measured live 2026-11-09, plus the same refusal reported for the other stored-only keys).
export const CALENDAR_REFUSED_KEYS = Object.freeze([
  'id', 'locationId', 'deleted', 'createdBy', 'formSubmitRedirectUrl', 'isSystemGenerated', 'lastUpdatedBy', 'order',
  'productId', 'priceId', 'providerId', 'version', 'notificationStatus', 'createdAt', 'updatedAt', 'dateAdded', 'dateUpdated',
]);

// What is compared before and after each save. A save keeps what it does not name, but it empties openHours (live 2026-12-23), so the
// stored hours go along: core/calendar-hours.mjs. Nobody has seen a save on a calendar with availabilities (dates with hours of their
// own), and no body that carries them is proven: those need acceptReplaceRisk.
const COMPARED = ['openHours', 'availabilities', 'slotDuration', 'slotDurationUnit', 'slotInterval', 'slotIntervalUnit'];

// Typed keys: the 15 set+restore keys (every key here but slug and calendarType) were each set to a test value with the
// partial body, read back on a separate GET, restored and read back again on 2026-11-09 (a TEST collective calendar); slug
// was proven on 2026-11-27, and calendarType on 2026-11-27 (collective -> round_robin -> collective with the stored team,
// two separate reads each way; the change is not ignored, contrary to an earlier note made on a personal calendar). Only
// those two calendar types are typed: no other conversion has a set+restore record. Other stored settings (name, description, eventTitle, consentLabel, formSubmitThanksMessage, the
// same-user, client-portal and Google-invitation flags, reserveService, countAvailableDaysOnly, showSeatsPerSlot,
// allowBookingFor/Unit) have no set+restore record and are not typed yet; formSubmitRedirectURL did not read back.
const nullableInt = z.number().int().min(0).nullable();
export const CALENDAR_PATCH_SHAPE = {
  eventColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]{0,99}$/),
  enableRecurring: z.boolean(),
  autoConfirm: z.boolean(),
  allowCancellation: z.boolean(),
  allowReschedule: z.boolean(),
  enableConsentCheck: z.boolean(),
  enableGuests: z.boolean(),
  stickyContact: z.boolean(),
  formSubmitType: z.enum(['ThankYouMessage', 'RedirectURL']),
  preBuffer: z.number().int().min(0),
  slotBuffer: z.number().int().min(0),
  slotDuration: z.number().int().min(1),
  slotInterval: z.number().int().min(1),
  allowBookingAfter: nullableInt,
  allowBookingAfterUnit: z.string().nullable(),
  calendarType: z.enum(['round_robin', 'collective']),
};
export const CALENDAR_PATCH_KEYS = Object.freeze(Object.keys(CALENDAR_PATCH_SHAPE));

const NORMALISED_KEYS = ['id', 'name', 'calendarType', 'isActive', 'groupId', 'eventType', ...CALENDAR_PATCH_KEYS, ...COMPARED];

const isEmpty = (v) => v === undefined || v === null || v === ''
  || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);
// A null the server drops reads back absent: treat the two as equal.
const same = (a, b) => (isEmpty(a) && isEmpty(b) && !(typeof a === 'boolean' || typeof b === 'boolean')) || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export function normaliseCalendar(cal) {
  const out = {};
  for (const k of NORMALISED_KEYS) if (cal?.[k] !== undefined) out[k] = cal[k];
  out.teamMembers = (Array.isArray(cal?.teamMembers) ? cal.teamMembers : []).map((m) => ({
    userId: m?.userId ?? null, priority: m?.priority ?? null, isPrimary: m?.isPrimary ?? null,
    locationConfigurations: m?.locationConfigurations ?? [],
  }));
  return out;
}

/** What a save can lose, because nobody has proven that it stays. needsAck: these need acceptReplaceRisk. */
function replaceRisk(cal) {
  const odd = hoursToSend(cal?.openHours).rows === null, dates = !isEmpty(cal?.availabilities);
  const why = [odd && 'the opening hours stand in a form that nobody has seen, so the tool cannot send them along, and HighLevel empties hours that a save does not name',
    dates && 'it holds availabilities (dates with hours of their own), and nobody has proven that a save keeps them'].filter(Boolean).join('; and ');
  return {
    needsAck: [...(odd ? ['openHours'] : []), ...(dates ? ['availabilities'] : [])],
    warning: why ? `A save can take something from this calendar: ${why}. The tool reads them after the save and names each one that moved.`
      : 'A save keeps the fields that it does not name. It would empty the opening hours, so the tool sends the stored ones along.',
  };
}

/** The partial PUT body: the changed keys, plus the stored team members and opening hours when there are any. Throws on any other key. */
export function buildCalendarBody(stored, patch) {
  const keys = Object.keys(patch ?? {});
  const refused = keys.filter((k) => CALENDAR_REFUSED_KEYS.includes(k) || COMPARED.includes(k) && !CALENDAR_PATCH_KEYS.includes(k));
  if (refused.length) throw new Error(`update_calendar: these keys are not sent (refused by the server or no proven write shape): ${refused.join(', ')}`);
  const unknown = keys.filter((k) => !CALENDAR_PATCH_KEYS.includes(k));
  if (unknown.length) throw new Error(`update_calendar: keys outside the typed patch: ${unknown.join(', ')}. Writable: ${CALENDAR_PATCH_KEYS.join(', ')}`);
  const changed = keys.filter((k) => !same(stored?.[k], patch[k]));
  const body = Object.fromEntries(changed.map((k) => [k, patch[k]]));
  Object.assign(body, teamOf(stored));
  const { rows } = hoursToSend(stored?.openHours); if (rows?.length) body.openHours = rows;
  return { body, changed };
}

async function readCalendar(gw, calendarId, locationId) {
  const r = await gw.call('GET', `/calendars/${calendarId}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const cal = r.json?.calendar ?? r.json;
  if (!cal || typeof cal !== 'object') throw new Error('the calendar read returned no calendar');
  if (cal.locationId !== locationId) throw new Error('the calendar does not belong to this location; nothing was sent');
  return { cal };
}

const EVENT_PATCH_SHAPE = {
  type: z.enum(['rsvp', 'ticketed']),
  locationType: z.enum(['online', 'in-person']),
};
const EVENT_TS = /^(updatedAt|updated_at|lastUpdated|modifiedAt|lastModified|dateUpdated)$/;
const eventField = { type: (e) => e?.type ?? null, locationType: (e) => e?.location?.type ?? null };

async function readEvent(gw, eventId, locationId) {
  const r = await gw.call('GET', `/events-management/event/${eventId}?locationId=${encodeURIComponent(locationId)}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const ev = r.json?.event ?? r.json?.data ?? r.json;
  if (!ev || typeof ev !== 'object') throw new Error('the event read returned no event');
  if (ev.locationId !== locationId) throw new Error('the event does not belong to this location; nothing was sent');
  return { ev };
}

export function makeCalendarTools(deps) {
  const { describe, schema, guard } = deps;
  return [
    {
      name: 'get_calendar',
      description: describe(
        'get_calendar',
        'Read one calendar (GET /calendars/{id}, services host), normalised: its settings, slot fields, openHours, availabilities '
          + 'and team members, with stored-only keys dropped. Also returns writableKeys (what update_calendar accepts) and replaceRisk '
          + '(stored fields that nobody has proven to stay after a save). Reads only.',
      ),
      inputSchema: schema({ locationId: z.string(), calendarId: z.string().regex(SAFE_ID) }),
      capabilities: [{ method: 'GET', path: '/calendars/{calendarId}', origin: SERVICES }],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.calendarId)) throw new Error('get_calendar: calendarId must be a plain id');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'ai', state: handlerDeps.state });
        const { cal, error } = await readCalendar(gw, args.calendarId, args.locationId);
        if (error) return error;
        return ok({ calendar: normaliseCalendar(cal), writableKeys: CALENDAR_PATCH_KEYS, replaceRisk: replaceRisk(cal) });
      }, args),
    },
    {
      name: 'update_calendar',
      description: describe(
        'update_calendar',
        // The text that a client sees stands in tool-descriptions.json.
        'Change named settings on one calendar, and keep its opening hours.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        calendarId: z.string().regex(SAFE_ID),
        patch: z.object(CALENDAR_PATCH_SHAPE).partial().strict(),
        confirm: z.boolean().default(false),
        acceptReplaceRisk: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/calendars/{calendarId}', origin: SERVICES },
        { method: 'PUT', path: '/calendars/{calendarId}', origin: SERVICES },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.calendarId)) throw new Error('update_calendar: calendarId must be a plain id');
        const patch = args.patch ?? {};
        if (!Object.keys(patch).length) throw new Error('update_calendar: patch names no setting');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'ai', state: handlerDeps.state });
        const { cal: before, error } = await readCalendar(gw, args.calendarId, args.locationId);
        if (error) return error;
        const { body, changed } = buildCalendarBody(before, patch);
        const risk = replaceRisk(before);
        if (!changed.length) return ok({ outcome: 'no-change', calendarId: args.calendarId, note: 'every patched key already holds that value; nothing was sent' });
        if (!args.confirm) {
          return ok({ preview: true, calendarId: args.calendarId, changed, body, replaceRisk: risk,
            note: `Preview only: one read, no write. Confirm to send this body and read the calendar back on a separate request.${body.openHours ? ' The stored opening hours go along, because HighLevel empties them otherwise.' : ''}${risk.needsAck.length ? ` ${risk.warning} So confirm needs acceptReplaceRisk:true too: ask the user first.` : ''}` });
        }
        if (risk.needsAck.length && args.acceptReplaceRisk !== true) {
          return { ...fail(CODES.CONFIRM_REQUIRED, `update_calendar: nothing was sent. ${risk.warning}`, 'Ask the user. To save anyway, send the same call with acceptReplaceRisk:true: the answer then holds the old content of each one that moved.'), data: { calendarId: args.calendarId, changed, replaceRisk: risk } };
        }
        const put = await gw.call('PUT', `/calendars/${args.calendarId}`, body);
        if (!put.ok) return { ...fromHttp(put.status, put.json), httpStatus: put.status, sent: Object.keys(body) };
        const { cal: after, error: readError } = await readCalendar(gw, args.calendarId, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const changes = Object.fromEntries(changed.map((k) => [k, { before: before[k] ?? null, sent: body[k], after: after[k] ?? null, applied: same(after[k], body[k]) }]));
        const appliedCount = changed.filter((k) => changes[k].applied).length;
        const guardedFieldsChanged = COMPARED.filter((k) => !changed.includes(k) && !(k === 'openHours' ? sameHours(before[k], after[k]) : same(before[k], after[k])));
        if (body.openHours && guardedFieldsChanged.includes('openHours')) {
          return { ...fail(CODES.ENGINE_ABORT, 'the change is stored, but the opening hours of the calendar are not the ones that were sent along.',
            `Do not send this update again. It can also be the work of another person at the same moment: ask the user. To put the old hours back: raw_request PUT /calendars/${args.calendarId}, host "ai", body data.putBack (openHours as they were${before.teamMembers?.length ? ", and the team" : ""}).`),
          data: { calendarId: args.calendarId, changes, putBack: { openHours: body.openHours, ...teamOf(before) }, openHoursBefore: body.openHours, openHoursNow: after.openHours ?? null, guardedFieldsChanged } };
        }
        return ok({
          outcome: appliedCount === changed.length ? 'applied' : appliedCount ? 'partial' : 'not-applied',
          calendarId: args.calendarId,
          changes,
          guardedFieldsChanged,
          ...(guardedFieldsChanged.length ? {
            guardedBefore: Object.fromEntries(guardedFieldsChanged.map((k) => [k, before[k] ?? null])),
            warning: `The save changed fields that it did not name: ${guardedFieldsChanged.join(', ')}. guardedBefore holds the old content. Put it back in HighLevel when no tool takes it.`,
          } : {}),
          readBack: `calendar read on a separate GET after the PUT${body.openHours ? '. The opening hours went along as they stood directly before the save: a change that somebody made in that moment is written over' : ''}`,
        });
      }, args),
    },
    {
      name: 'update_event',
      description: describe(
        'update_event',
        'Change an event\'s type (rsvp or ticketed) or its location type (online or in-person). Reads the event, then sends '
          + '{locationId, status (as stored), changed keys} with PUT /events-management/event/{id} (services host); a location change keeps '
          + 'the rest of the stored location object. Proven only on a draft event, so a non-draft event is refused. Preview (confirm false) '
          + 'makes one read, no write. Reads back on a separate GET and returns before, after and applied per key, and otherKeysChanged '
          + '(a switch to ticketed can set productId).',
      ),
      inputSchema: schema({
        locationId: z.string(),
        eventId: z.string().regex(SAFE_ID),
        patch: z.object(EVENT_PATCH_SHAPE).partial().strict(),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/events-management/event/{eventId}?locationId={loc}', origin: SERVICES },
        { method: 'PUT', path: '/events-management/event/{eventId}', origin: SERVICES },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.eventId)) throw new Error('update_event: eventId must be a plain id');
        const patch = args.patch ?? {};
        const keys = Object.keys(patch);
        const unknown = keys.filter((k) => !(k in EVENT_PATCH_SHAPE));
        if (unknown.length) throw new Error(`update_event: keys outside the typed patch: ${unknown.join(', ')}`);
        if (!keys.length) throw new Error('update_event: patch names no setting');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'ai', state: handlerDeps.state });
        const { ev: before, error } = await readEvent(gw, args.eventId, args.locationId);
        if (error) return error;
        if (before.status !== 'draft') throw new Error(`update_event: the event is ${before.status ?? 'of unknown status'}; this write is proven only on a draft event. Nothing was sent.`);
        const changed = keys.filter((k) => eventField[k](before) !== patch[k]);
        if (!changed.length) return ok({ outcome: 'no-change', eventId: args.eventId, note: 'every patched key already holds that value; nothing was sent' });
        const body = { locationId: args.locationId, status: before.status };
        if (changed.includes('type')) body.type = patch.type;
        if (changed.includes('locationType')) body.location = { ...(before.location ?? {}), type: patch.locationType };
        if (!args.confirm) {
          return ok({ preview: true, eventId: args.eventId, changed, body,
            note: 'Preview only: one read, no write. Confirm to send this body and read the event back on a separate request.' });
        }
        const save = leavingOut(gw, { read: { location: before.location }, named: { ...body, location: { type: patch.locationType } } }), put = await save.gw.call('PUT', `/events-management/event/${args.eventId}`, body);
        if (!put.ok) return { ...fromHttp(put.status, put.json), httpStatus: put.status };
        const { ev: after, error: readError } = await readEvent(gw, args.eventId, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const changes = Object.fromEntries(changed.map((k) => [k, { before: eventField[k](before), sent: patch[k], after: eventField[k](after), applied: eventField[k](after) === patch[k] }]));
        const touched = new Set([...(changed.includes('type') ? ['type'] : []), ...(changed.includes('locationType') ? ['location'] : [])]);
        const allKeys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
        const otherKeysChanged = allKeys.filter((k) => !touched.has(k) && !EVENT_TS.test(k) && JSON.stringify(before[k]) !== JSON.stringify(after[k]));
        const appliedCount = changed.filter((k) => changes[k].applied).length;
        return ok({
          outcome: appliedCount === changed.length ? 'applied' : appliedCount ? 'partial' : 'not-applied',
          eventId: args.eventId,
          changes,
          otherKeysChanged, ...save.said(after),
          readBack: 'event read on a separate GET after the PUT',
        });
      }, args),
    },
    ...makeR4Tools(deps),
  ];
}

// ---------------------------------------------------------------------------------------------------------------------
// W9 r4 (calendar E axis, second batch). Each tool below types one write whose route and body shape were proven live:
// set on a TEST object, read back on a separate request, restored and read back again. The host each one dials is the
// host that run used (services = the 'ai' rail, backend = the 'jwt' rail). Every tool reads first, previews by default
// (reads only, no write), sends only on confirm, and reads back on a separate request.
// ---------------------------------------------------------------------------------------------------------------------
const clone = (o) => JSON.parse(JSON.stringify(o));
const outcomeOf = (applied, total) => (applied === total ? 'applied' : applied ? 'partial' : 'not-applied');
const keyDiff = (a, b, skip) => [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])]
  .filter((k) => !skip.includes(k) && JSON.stringify(a?.[k]) !== JSON.stringify(b?.[k])).sort();
const STAMP_KEYS = ['updatedAt', 'lastUpdatedBy', '__v', 'dateUpdated', 'lastUpdated', 'traceId'];
const wrote = (put) => (put.ok ? null : { ...fromHttp(put.status, put.json), httpStatus: put.status });
const PREVIEW_NOTE = 'Preview only: reads, no write. Confirm to send this body and read it back on a separate request.';

// Location feature flags: the three switches the app's account preferences save. The proven write sends all three.
const FLAG_KEYS = ['isServiceMenuEnabled', 'isRoomEnabled', 'isEquipmentEnabled'];
async function readFlags(gw, loc) {
  const r = await gw.call('GET', `/calendars/location-settings/${loc}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const s = r.json?.locationSettings ?? r.json;
  if (s?.locationId && s.locationId !== loc) throw new Error('the location settings read belongs to another location; nothing was sent');
  return { flags: s?.featureFlags ?? null };
}

// Schedules: the body is the GET object with the read-only keys removed (userId or locationId in the body answer 422; the
// binding is calendarIds alone). Proven: name and timezone, each set and restored.
const SCHEDULE_READ_ONLY = ['id', '_id', 'userId', 'locationId', 'createdBy', 'deleted', 'dateAdded', ...STAMP_KEYS];
// Availability rules: one entry per day, {type:'wday', day:'<lowercase weekday>', intervals:[{from:'HH:MM', to:'HH:MM'}]} (the shape
// proven on the schedule PUT). Compared on type/day/intervals only, so ids the server adds do not read as a change.
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const SCHEDULE_RULES = z.array(z.object({ type: z.literal('wday'), day: z.enum(WEEKDAYS), intervals: z.array(z.object({ from: HHMM, to: HHMM }).strict()).min(1).max(12) }).strict())
  .min(1).max(7).refine((rs) => new Set(rs.map((r) => r.day)).size === rs.length, 'one rule per day');
const ruleKey = (rs) => JSON.stringify((Array.isArray(rs) ? rs : []).map((r) => ({ type: r?.type ?? null, day: r?.day ?? null,
  intervals: (Array.isArray(r?.intervals) ? r.intervals : []).map((i) => ({ from: i?.from ?? null, to: i?.to ?? null })) }))
  .sort((a, b) => WEEKDAYS.indexOf(a.day) - WEEKDAYS.indexOf(b.day)));
const schedSame = (k, a, b) => (k === 'rules' ? ruleKey(a) === ruleKey(b) : a === b);
async function readSchedule(gw, id, loc) {
  const r = await gw.call('GET', `/calendars/schedules/${id}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const s = r.json?.schedule ?? r.json;
  if (!s || typeof s !== 'object') throw new Error('the schedule read returned no schedule');
  if (s.locationId !== loc) throw new Error('the schedule does not belong to this location; nothing was sent');
  return { sched: s };
}

// Per-user calendar view preferences: POST the whole prior body with one key changed (PUT on this path is 404).
async function readFeatures(gw, loc, user) {
  const r = await gw.call('GET', `/calendars/user-settings/${loc}/${user}/features`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const f = r.json;
  if (!f || typeof f !== 'object') throw new Error('the user-settings read returned no body');
  if (f.locationId !== loc || f.userId !== user) throw new Error('the user-settings body belongs to another user or location; nothing was sent');
  const body = clone(f); delete body.traceId;
  return { features: body };
}
const featureValue = { activeView: (f) => f?.calendarFilters?.meetings?.activeView ?? null, timezonePreference: (f) => f?.userTimezonePreference ?? null };

// Location calendar settings: the app's account-preferences write, exactly four keys. Notification language follows
// `language` here (there is no calendar-level key).
const LOCATION_BODY_KEYS = ['appStartDayOfWeek', 'startDayOfWeek', 'language', 'use24hFormat'];
function locationBody(cs) {
  if (!cs) return null;
  const h24 = 'use_24hFormat' in cs ? cs.use_24hFormat : 'use24hFormat' in cs ? cs.use24hFormat : undefined;
  if (!('appStartDayOfWeek' in cs) || !('startDayOfWeek' in cs) || !('language' in cs) || h24 === undefined) return null;
  return { appStartDayOfWeek: String(cs.appStartDayOfWeek), startDayOfWeek: String(cs.startDayOfWeek), language: cs.language, use24hFormat: Boolean(h24) };
}
async function readLocationCalendarSettings(gw, loc) {
  const r = await gw.call('GET', `/locations/${loc}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const l = r.json?.location ?? r.json;
  if (l?.id && l.id !== loc) throw new Error('the location read returned another location; nothing was sent');
  return { cs: l?.calendarSettings ?? null };
}

// Services: the PUT is a whole-document write. The price lives in variants[i].payment.amount; the top-level payment.amount
// is accepted and not applied. A PUT has rewritten the variant ids on one of two runs, so they are compared, never assumed.
async function readService(gw, id, loc) {
  const r = await gw.call('GET', `/calendars/services/${id}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const s = r.json?.service ?? r.json;
  if (!s || typeof s !== 'object') throw new Error('the service read returned no service');
  if (s.locationId !== loc) throw new Error('the service does not belong to this location; nothing was sent');
  return { svc: s };
}
const stripStamps = (o) => JSON.parse(JSON.stringify(o, (k, v) => (STAMP_KEYS.includes(k) ? undefined : v)));
const variantIds = (s) => (Array.isArray(s?.variants) ? s.variants.map((v) => v?.variantId ?? null) : []);

// Coupons: the coupon form PUT, proven only on a scheduled TEST coupon. Clearing the price scope sends priceIds null (an
// empty array is refused 422). The read is the location's coupon list.
const couponListPath = (loc) => `/payments/coupon/list?altId=${loc}&altType=location&limit=100&offset=0`;
async function readCoupon(gw, id, loc) {
  const r = await gw.call('GET', couponListPath(loc));
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const c = (Array.isArray(r.json?.data) ? r.json.data : []).find((x) => x?._id === id) ?? null;
  if (!c) throw new Error('the coupon is not in this location\'s first 100 coupons; nothing was sent');
  if (c.altId !== loc) throw new Error('the coupon belongs to another location; nothing was sent');
  return { coupon: c };
}
const couponForm = (c, priceIds) => ({ id: c._id, altId: c.altId, altType: 'location', name: c.name, code: c.code, discountType: c.discountType,
  discountValue: c.discountValue, limitPerCustomer: c.limitPerCustomer ?? 1, usageLimit: c.usageLimit, applyToFuturePayments: c.applyToFuturePayments ?? false,
  productIds: c.productIds, startDate: c.startDate, endDate: c.endDate, priceIds });
const samePriceIds = (stored, want) => JSON.stringify([...(stored ?? [])].sort()) === JSON.stringify([...(want ?? [])].sort());

function makeR4Tools({ describe, schema, guard }) {
  return [
    {
      name: 'set_calendar_feature_flags',
      description: describe(
        'set_calendar_feature_flags',
        'Turn the location\'s calendar modules on or off: isServiceMenuEnabled, isRoomEnabled, isEquipmentEnabled (the switches the '
          + 'account preferences save). Reads GET /calendars/location-settings/{locationId}, then POSTs all three switches to '
          + '/calendars/location-settings/{locationId}/feature-flags (services host) and reads back on a separate GET. Preview '
          + '(confirm false) reads only. Refuses when a stored switch is missing (no guessed body).',
      ),
      inputSchema: schema({
        locationId: z.string(),
        flags: z.object(Object.fromEntries(FLAG_KEYS.map((k) => [k, z.boolean()]))).partial().strict(),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/calendars/location-settings/{locationId}', origin: SERVICES },
        { method: 'POST', path: '/calendars/location-settings/{locationId}/feature-flags', origin: SERVICES },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        const want = args.flags ?? {};
        if (!Object.keys(want).length) throw new Error('set_calendar_feature_flags: flags names no switch');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'ai', state: handlerDeps.state });
        const { flags: before, error } = await readFlags(gw, args.locationId);
        if (error) return error;
        if (!before || FLAG_KEYS.some((k) => typeof before[k] !== 'boolean')) throw new Error('set_calendar_feature_flags: the stored featureFlags lack one of the three switches; nothing was sent');
        const changed = Object.keys(want).filter((k) => before[k] !== want[k]);
        if (!changed.length) return ok({ outcome: 'no-change', note: 'every switch already holds that value; nothing was sent' });
        const body = Object.fromEntries(FLAG_KEYS.map((k) => [k, k in want ? want[k] : before[k]]));
        if (!args.confirm) return ok({ preview: true, changed, body, note: PREVIEW_NOTE });
        const put = await gw.call('POST', `/calendars/location-settings/${args.locationId}/feature-flags`, body);
        if (wrote(put)) return wrote(put);
        const { flags: after, error: readError } = await readFlags(gw, args.locationId);
        if (readError) return { ...readError, note: 'the POST answered 2xx but the read-back failed; the change is unverified' };
        const changes = Object.fromEntries(changed.map((k) => [k, { before: before[k], sent: body[k], after: after?.[k] ?? null, applied: after?.[k] === body[k] }]));
        return ok({ outcome: outcomeOf(changed.filter((k) => changes[k].applied).length, changed.length), changes, readBack: 'location settings read on a separate GET after the POST' });
      }, args),
    },
    {
      name: 'update_schedule',
      description: describe(
        'update_schedule',
        'Rename an availability schedule, change its timezone, or replace its availability rules (one {type wday, day, intervals '
          + '[{from, to}]} entry per day). Reads GET /calendars/schedules/{id}, then PUTs the read object with '
          + 'the read-only keys removed (id, userId, locationId, createdBy, deleted, stamps) and the patched keys changed, and reads '
          + 'back on a separate GET (backend host). calendarIds are re-sent as stored, never edited; rules are re-sent as stored unless patched. Preview (confirm false) '
          + 'reads only. Returns before, after and applied per key, and any other key that moved.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        scheduleId: z.string().regex(SAFE_ID),
        patch: z.object({ name: z.string().min(1).max(200), timezone: z.string().regex(/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/), rules: SCHEDULE_RULES }).partial().strict(),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/calendars/schedules/{scheduleId}', origin: BACKEND },
        { method: 'PUT', path: '/calendars/schedules/{scheduleId}', origin: BACKEND },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.scheduleId)) throw new Error('update_schedule: scheduleId must be a plain id');
        const patch = args.patch ?? {};
        if (!Object.keys(patch).length) throw new Error('update_schedule: patch names no setting');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'jwt', state: handlerDeps.state });
        const { sched: before, error } = await readSchedule(gw, args.scheduleId, args.locationId);
        if (error) return error;
        const changed = Object.keys(patch).filter((k) => !schedSame(k, before[k], patch[k]));
        if (!changed.length) return ok({ outcome: 'no-change', scheduleId: args.scheduleId, note: 'every patched key already holds that value; nothing was sent' });
        const body = clone(before);
        for (const k of SCHEDULE_READ_ONLY) delete body[k];
        for (const k of changed) body[k] = patch[k];
        if (!args.confirm) return ok({ preview: true, scheduleId: args.scheduleId, changed, body, note: PREVIEW_NOTE });
        const save = leavingOut(gw, { read: before, named: patch }), put = await save.gw.call('PUT', `/calendars/schedules/${args.scheduleId}`, body);
        if (wrote(put)) return wrote(put);
        const { sched: after, error: readError } = await readSchedule(gw, args.scheduleId, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const changes = Object.fromEntries(changed.map((k) => [k, { before: before[k] ?? null, sent: body[k], after: after[k] ?? null, applied: schedSame(k, after[k], body[k]) }]));
        return ok({
          outcome: outcomeOf(changed.filter((k) => changes[k].applied).length, changed.length),
          scheduleId: args.scheduleId, changes,
          otherKeysChanged: keyDiff(before, after, [...changed, ...STAMP_KEYS]), ...save.said(after),
          readBack: 'schedule read on a separate GET after the PUT',
        });
      }, args),
    },
    {
      name: 'set_calendar_view_preferences',
      description: describe(
        'set_calendar_view_preferences',
        'Change one user\'s calendar view preferences: the appointments view (activeView calendar or list) or the timezone the '
          + 'calendar is shown in (timezonePreference {label, value}). Reads GET /calendars/user-settings/{locationId}/{userId}/features, '
          + 'then POSTs the whole body back with that key changed to /calendars/user-settings/features (backend host; a PUT there is '
          + '404) and reads back on a separate GET. Preview (confirm false) reads only.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        userId: z.string().regex(SAFE_ID),
        patch: z.object({
          activeView: z.enum(['calendar', 'list']),
          timezonePreference: z.object({ label: z.string().min(1).max(120), value: z.string().min(1).max(80) }).strict(),
        }).partial().strict(),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/calendars/user-settings/{locationId}/{userId}/features', origin: BACKEND },
        { method: 'POST', path: '/calendars/user-settings/features', origin: BACKEND },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.userId)) throw new Error('set_calendar_view_preferences: userId must be a plain id');
        const patch = args.patch ?? {};
        if (!Object.keys(patch).length) throw new Error('set_calendar_view_preferences: patch names no setting');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'jwt', state: handlerDeps.state });
        const { features: before, error } = await readFeatures(gw, args.locationId, args.userId);
        if (error) return error;
        const changed = Object.keys(patch).filter((k) => JSON.stringify(featureValue[k](before)) !== JSON.stringify(patch[k]));
        if (!changed.length) return ok({ outcome: 'no-change', note: 'every patched key already holds that value; nothing was sent' });
        const body = clone(before);
        if (changed.includes('activeView')) {
          if (!body.calendarFilters?.meetings || typeof body.calendarFilters.meetings !== 'object') throw new Error('set_calendar_view_preferences: the stored body has no calendarFilters.meetings; nothing was sent');
          body.calendarFilters.meetings.activeView = patch.activeView;
        }
        if (changed.includes('timezonePreference')) body.userTimezonePreference = { ...patch.timezonePreference };
        if (!args.confirm) return ok({ preview: true, changed, body, note: PREVIEW_NOTE });
        const named = { calendarFilters: { meetings: { activeView: patch.activeView } }, userTimezonePreference: patch.timezonePreference };
        const save = leavingOut(gw, { read: before, named }), put = await save.gw.call('POST', '/calendars/user-settings/features', body);
        if (wrote(put)) return wrote(put);
        const { features: after, error: readError } = await readFeatures(gw, args.locationId, args.userId);
        if (readError) return { ...readError, note: 'the POST answered 2xx but the read-back failed; the change is unverified' };
        const changes = Object.fromEntries(changed.map((k) => [k, { before: featureValue[k](before), sent: patch[k], after: featureValue[k](after),
          applied: JSON.stringify(featureValue[k](after)) === JSON.stringify(patch[k]) }]));
        return ok({ outcome: outcomeOf(changed.filter((k) => changes[k].applied).length, changed.length), changes, ...save.said(after), readBack: 'user settings read on a separate GET after the POST' });
      }, args),
    },
    {
      name: 'set_location_calendar_language',
      description: describe(
        'set_location_calendar_language',
        'Set the language of the location\'s calendar settings, which the calendar notifications follow (there is no per-calendar '
          + 'language key). Reads GET /locations/{locationId}, then PUTs exactly the four calendar-settings keys the app\'s account '
          + 'preferences send (appStartDayOfWeek, startDayOfWeek, language, use24hFormat), with only language changed (services host), '
          + 'and reads back on a separate GET. Empty string is the default. Preview (confirm false) reads only.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        language: z.string().regex(/^([a-z]{2}([_-][A-Za-z]{2})?)?$/),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/locations/{locationId}', origin: SERVICES },
        { method: 'PUT', path: '/locations/{locationId}', origin: SERVICES },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'ai', state: handlerDeps.state });
        const { cs, error } = await readLocationCalendarSettings(gw, args.locationId);
        if (error) return error;
        const stored = locationBody(cs);
        if (!stored) throw new Error('set_location_calendar_language: the stored calendarSettings lack one of the four keys this write sends; nothing was sent');
        if (stored.language === args.language) return ok({ outcome: 'no-change', note: 'the language already holds that value; nothing was sent' });
        const body = { ...stored, language: args.language };
        if (!args.confirm) return ok({ preview: true, body, note: PREVIEW_NOTE });
        const put = await gw.call('PUT', `/locations/${args.locationId}`, body);
        if (wrote(put)) return wrote(put);
        const { cs: csAfter, error: readError } = await readLocationCalendarSettings(gw, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const after = locationBody(csAfter);
        const otherKeysChanged = LOCATION_BODY_KEYS.filter((k) => k !== 'language' && after?.[k] !== stored[k]);
        return ok({ outcome: after?.language === args.language ? 'applied' : 'not-applied',
          changes: { language: { before: stored.language, sent: args.language, after: after?.language ?? null, applied: after?.language === args.language } },
          otherKeysChanged, readBack: 'location read on a separate GET after the PUT' });
      }, args),
    },
    {
      name: 'update_service_price',
      description: describe(
        'update_service_price',
        'Change the price of one variant of a service (variants[i].payment.amount; the top-level payment.amount is accepted and not '
          + 'applied). Reads GET /calendars/services/{id}, then PUTs the whole service back with that one amount changed and the stamps '
          + 'removed (backend host; the PUT is a whole-document write), and reads back on a separate GET. Compares every variantId '
          + 'before and after, because a PUT has rewritten them. Preview (confirm false) reads only.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        serviceId: z.string().regex(SAFE_ID),
        variantIndex: z.number().int().min(0),
        amount: z.number().min(0),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/calendars/services/{serviceId}', origin: BACKEND },
        { method: 'PUT', path: '/calendars/services/{serviceId}', origin: BACKEND },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.serviceId)) throw new Error('update_service_price: serviceId must be a plain id');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'jwt', state: handlerDeps.state });
        const { svc: before, error } = await readService(gw, args.serviceId, args.locationId);
        if (error) return error;
        const v = Array.isArray(before.variants) ? before.variants[args.variantIndex] : undefined;
        if (!v || typeof v?.payment?.amount !== 'number') throw new Error(`update_service_price: the service has no variants[${args.variantIndex}].payment.amount; nothing was sent`);
        if (v.payment.amount === args.amount) return ok({ outcome: 'no-change', note: 'the variant already has that amount; nothing was sent' });
        const body = stripStamps(before);
        body.variants[args.variantIndex].payment.amount = args.amount;
        if (!args.confirm) return ok({ preview: true, serviceId: args.serviceId, variantIndex: args.variantIndex, from: v.payment.amount, to: args.amount, note: PREVIEW_NOTE });
        const save = leavingOut(gw, { read: before, named: { variants: [{ payment: { amount: args.amount } }] } }), put = await save.gw.call('PUT', `/calendars/services/${args.serviceId}`, body);
        if (wrote(put)) return wrote(put);
        const { svc: after, error: readError } = await readService(gw, args.serviceId, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const got = after?.variants?.[args.variantIndex]?.payment?.amount ?? null;
        const variantIdsChanged = JSON.stringify(variantIds(before)) !== JSON.stringify(variantIds(after));
        const a = stripStamps(after); const b = stripStamps(before);
        if (a.variants?.[args.variantIndex]?.payment) a.variants[args.variantIndex].payment.amount = null;
        if (b.variants?.[args.variantIndex]?.payment) b.variants[args.variantIndex].payment.amount = null;
        a.variants = (a.variants ?? []).map((x) => ({ ...x, variantId: null })); b.variants = (b.variants ?? []).map((x) => ({ ...x, variantId: null }));
        return ok({
          outcome: got === args.amount ? 'applied' : 'not-applied',
          serviceId: args.serviceId,
          changes: { [`variants[${args.variantIndex}].payment.amount`]: { before: v.payment.amount, sent: args.amount, after: got, applied: got === args.amount } },
          variantIdsChanged,
          otherKeysChanged: keyDiff(b, a, []), ...save.said(after),
          ...(variantIdsChanged ? { variantIdsBefore: variantIds(before), variantIdsAfter: variantIds(after),
            warning: 'The PUT rewrote the variantId of one or more variants. Anything holding the old variant ids (links, bookings) may need the new ones.' } : {}),
          readBack: 'service read on a separate GET after the PUT',
        });
      }, args),
    },
    {
      name: 'set_coupon_price_scope',
      description: describe(
        'set_coupon_price_scope',
        'Limit a coupon to given price ids (for example an event ticket price), or clear that limit with an empty list. Proven only '
          + 'on a scheduled coupon, so any other status is refused. Reads the coupon from GET /payments/coupon/list, then PUTs the '
          + 'coupon form to /payments/coupon with priceIds set (clearing sends priceIds null; an empty array is refused 422) on the '
          + 'backend host, and reads back from the list on a separate GET. Preview (confirm false) reads only.',
      ),
      inputSchema: schema({
        locationId: z.string(),
        couponId: z.string().regex(SAFE_ID),
        priceIds: z.array(z.string().regex(SAFE_ID)).max(50),
        confirm: z.boolean().default(false),
      }),
      capabilities: [
        { method: 'GET', path: '/payments/coupon/list?altId={loc}&altType=location&limit=100&offset=0', origin: BACKEND },
        { method: 'PUT', path: '/payments/coupon', origin: BACKEND },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        if (!isSafeId(args.couponId)) throw new Error('set_coupon_price_scope: couponId must be a plain id');
        const gw = handlerDeps.makeGw({ loc: args.locationId, rail: 'jwt', state: handlerDeps.state });
        const { coupon: before, error } = await readCoupon(gw, args.couponId, args.locationId);
        if (error) return error;
        if (before.status !== 'scheduled') throw new Error(`set_coupon_price_scope: the coupon is ${before.status ?? 'of unknown status'}; this write is proven only on a scheduled coupon. Nothing was sent.`);
        if (samePriceIds(before.priceIds, args.priceIds)) return ok({ outcome: 'no-change', note: 'the coupon already has that price scope; nothing was sent' });
        const body = couponForm(before, args.priceIds.length ? args.priceIds : null);
        if (!args.confirm) return ok({ preview: true, couponId: args.couponId, body, note: PREVIEW_NOTE });
        const put = await gw.call('PUT', '/payments/coupon', body);
        if (wrote(put)) return wrote(put);
        const { coupon: after, error: readError } = await readCoupon(gw, args.couponId, args.locationId);
        if (readError) return { ...readError, note: 'the PUT answered 2xx but the read-back failed; the change is unverified' };
        const applied = samePriceIds(after.priceIds, args.priceIds);
        return ok({
          outcome: applied ? 'applied' : 'not-applied', couponId: args.couponId,
          changes: { priceIds: { before: before.priceIds ?? null, sent: body.priceIds, after: after.priceIds ?? null, applied } },
          otherKeysChanged: keyDiff(before, after, ['priceIds', ...STAMP_KEYS]),
          readBack: 'coupon read from the list on a separate GET after the PUT',
        });
      }, args),
    },
  ];
}
