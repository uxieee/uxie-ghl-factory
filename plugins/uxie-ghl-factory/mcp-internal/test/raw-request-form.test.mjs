// raw_request asForm (1.75): plain form fields without a file, for a short list of requests. The body is an object for every check, and only the gateway makes the form.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from '../core/tools.mjs';
import { guardCall } from '../core/foreign-accounts.mjs';
import { checkLocationBinding } from '../core/location-binding.mjs';
import { flatOf, formFault } from '../core/raw-form.mjs';
import { makeGateway } from '../core/gateway.mjs';
import { tempDir } from './_tmp.mjs';

const MINE = 'LocMine0000000000001', OTHER = 'LocOther000000000003', ANA = 'Contact0000000000001', PATH = '/calendars/bookings/create', tool = TOOLS.find((t) => t.name === 'raw_request');
const BODY = () => ({ bookingData: { contactId: ANA, appointmentStatus: 'booked', appointmentTitle: 'Ana "at" the lake', selectedSlotInfo: { services: [{ id: '6a0000000000000000000001', price: 0 }], timezone: 'UTC' } }, formId: 'Form0000000000000001', formData: { first_name: 'Ana', size: 'a, b' } });
function world({ status = 201, json = { serviceBooking: { _id: 'b1', locationId: MINE } }, contact = { contact: { id: ANA, locationId: MINE } }, allowed = null } = {}) {
  const sent = [], file = join(tempDir('raw-form-'), 'tok.txt'), part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); writeFileSync(file, `Bearer eyJhbGciOiJIUzI1NiJ9.${part({ authClassId: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })}.${'s'.repeat(40)}\n`, { mode: 0o600 });
  const answer = (o, code = 200) => new Response(JSON.stringify(o), { status: code, headers: { 'content-type': 'application/json' } });
  const gw = makeGateway({ tokenFile: file, loc: MINE, throttleMs: 0, jitterMs: 0, fetchImpl: async (url, init) => { const { pathname } = new URL(url); if (init.method === 'POST' && pathname === PATH) { sent.push(init); return answer(json, status); } return pathname.startsWith('/contacts/') ? answer(contact) : pathname.startsWith('/locations/search') ? answer({ hit: [{ count: 2 }], locations: [{ _id: MINE }, { _id: OTHER }] }) : answer({}, 404); } });
  const state = allowed ? { allowedLocations: new Set(allowed) } : {};
  const run = async (more = {}) => { const args = { locationId: MINE, method: 'POST', path: PATH, body: BODY(), asForm: true, confirm: true, ...more }, deps = { state, makeGw: () => gw }; if (!allowed) return tool.handler(args, deps); const g = guardCall({ tool, args, deps, waits: { read: 60, write: 400, again: 60_000 } }); return g.before() ?? await g.after(await tool.handler(args, g.deps)); };
  return { sent, run };
}

test('the three parts go out as a form: a text as it is, an object as JSON, the account in the header, and the boundary by fetch itself', async () => {
  const w = world(), r = await w.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent.length, 1); const [{ body, headers }] = w.sent; assert.ok(body instanceof FormData);
  assert.deepEqual([...body.keys()], ['bookingData', 'formId', 'formData']); assert.deepEqual(JSON.parse(body.get('bookingData')), BODY().bookingData); assert.equal(body.get('formId'), BODY().formId); assert.deepEqual(JSON.parse(body.get('formData')), BODY().formData);
  assert.equal(headers.locationid, MINE); assert.equal(Object.keys(headers).some((k) => k.toLowerCase() === 'content-type'), false);
});

test('without asForm the same request goes as JSON, as before', async () => {
  const w = world(), flat = { ...BODY().bookingData, locationId: MINE }; assert.equal((await w.run({ asForm: undefined, body: flat })).ok, true); assert.deepEqual(JSON.parse(w.sent[0].body), flat); assert.equal(w.sent[0].headers.locationid, undefined);
});

test('without confirm nothing goes out, and the preview shows the object and says that it goes as a form', async () => {
  const w = world(), r = await w.run({ confirm: false }); assert.equal(r.code, 'CONFIRM_REQUIRED'); assert.match(r.data.preview.sentAs, /form fields/); assert.deepEqual(r.data.preview.body, BODY()); assert.equal(w.sent.length, 0);
});

test('only the short list, and only its exact parts', async () => {
  const b = BODY(), at = (path) => ({ path }), cases = [
    [at('/calendars/bookings'), /goes only with POST \/calendars\/bookings\/create/], [at(`${PATH}?a=1`), /goes only with/], [at('/medias/upload-file'), /goes only with/], [{ method: 'PUT' }, /goes only with/], [{ host: 'ai' }, /goes only with/],
    [{ body: undefined }, /exactly the parts/], [{ body: { ...b, file: 'x' } }, /exactly the parts/], [{ body: { bookingData: b.bookingData, formId: b.formId } }, /exactly the parts/], [{ body: b.bookingData }, /exactly the parts/],
    [{ body: { ...b, bookingData: JSON.stringify(b.bookingData) } }, /bookingData is no object/], [{ body: { ...b, formData: '{}' } }, /formData is no object/], [{ body: { ...b, formData: {} } }, /formData is no object/], [{ body: { ...b, formId: 'a b' } }, /formId is no id/], [{ body: { ...b, formId: '' } }, /formId is no id/],
    [{ body: { ...b, bookingData: { ...b.bookingData, locationId: MINE } } }, /names a sub-account/], [{ body: { ...b, bookingData: { ...b.bookingData, selectedSlotInfo: { subAccountId: MINE } } } }, /names a sub-account/], [{ body: { ...b, bookingData: { ...b.bookingData, selectedSlotInfo: { services: [{ subAccountId: MINE }] } } } }, /names a sub-account/]];
  for (const [more, why] of cases) for (const confirm of [true, false]) { const w = world(), r = await w.run({ ...more, confirm }); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(more).slice(0, 120)); assert.match(r.detail, why); assert.equal(w.sent.length, 0); }
  assert.equal(formFault({ method: 'POST', path: PATH, body: b }), null);
});

test('the checks of a body read the parts: another account anywhere, a hidden value, and a person that nobody knows', async () => {
  const b = BODY();
  for (const body of [{ ...b, formData: { ...b.formData, locationId: OTHER } }, { ...b, bookingData: { ...b.bookingData, meta: { locationId: OTHER } } }]) assert.equal(checkLocationBinding({ tool, args: { locationId: MINE, method: 'POST', path: PATH, body, asForm: true }, allowed: new Set([MINE]) })?.code, 'LOCATION_FORBIDDEN');
  const hidden = world(), r = await hidden.run({ body: { ...b, bookingData: { ...b.bookingData, notes: '<redacted>' } } }); assert.equal(r.ok, false); assert.equal(hidden.sent.length, 0);
  // The person stands in a part, and is asked for as in the JSON booking: nobody knows whose it is, so the call has to say it.
  const open = world({ allowed: [MINE] }), asked = await open.run(); assert.equal(asked.code, 'LOCATION_FORBIDDEN'); assert.match(asked.detail, /contactId/); assert.equal(open.sent.length, 0);
  const said = world({ allowed: [MINE] }); assert.equal((await said.run({ ownerUnknown: 'checked' })).ok, true); assert.equal(said.sent.length, 1);
  const alien = world({ allowed: [MINE], json: { serviceBooking: { _id: 'b1', locationId: OTHER } } }), theirs = await alien.run({ ownerUnknown: 'checked' }); assert.equal(theirs.code, 'LOCATION_FORBIDDEN');
});

test('flatOf shows a form as the one object that it means', () => {
  assert.deepEqual(flatOf({ bookingData: { contactId: 'c' }, formId: 'f', formData: { a: 1 } }, MINE), { formId: 'f', formData: { a: 1 }, contactId: 'c', locationId: MINE }); assert.equal(flatOf(undefined, MINE), undefined);
});
