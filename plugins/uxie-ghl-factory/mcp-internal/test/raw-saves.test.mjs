// bl-1579, the last part: a raw save on a route that empties what it does not name (core/route-saves.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rawSaveNote, rawSaveRefusal, savedRoute } from '../core/raw-saves.mjs';
import { ROUTE_SAVES } from '../core/route-saves.mjs';
import { TOOLS } from './helpers/tools.mjs';

const LOC = 'LocPermitted00000001', ID = 'Row00000000000000001', VALUES = `/locations/${LOC}/customValues`, FIELDS = `/locations/${LOC}/customFields`;
const VALUE = { id: ID, name: 'Phone line', value: 'Call us at noon', parentId: 'Folder00000000000001' }, FIELD = { id: ID, name: 'Size', dataType: 'TEXT', placeholder: 'For example M' }, FILES = { ...FIELD, dataType: 'FILE_UPLOAD', placeholder: '', picklistOptions: ['.pdf'], isMultiFileAllowed: true, maxFileLimit: 2 };
function world({ value = VALUE, field = FIELD, get = null } = {}) {
  const calls = [], call = async (method, path, body) => { calls.push({ method, path, body }); if (method !== 'GET') return { ok: true, status: 200, json: { ok: 1 } }; return get?.(path) ?? { ok: true, status: 200, json: path === VALUES ? { customValues: [{ ...value, id: 'Row00000000000000002', value: 'other' }, value] } : { customField: field } }; };
  return { calls, puts: () => calls.filter((c) => c.method !== 'GET'), deps: { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, call }) } };
}
const raw = (w, args) => TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: LOC, method: 'PUT', host: 'ai', confirm: true, ...args }, w.deps);

test('a raw save that would empty a filled field is refused; it names the field, its content and the tool that keeps it', async () => {
  let w = world(), r = await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'Main line' } }); assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /empties.*: value/); assert.deepEqual(r.data.keep, { value: 'Call us at noon' }); assert.match(r.remediation, /manage_custom_value/); assert.match(r.remediation, /null or an empty/); assert.deepEqual(w.puts(), []);
  r = await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'Main line', ...r.data.keep } }); assert.equal(r.ok, true, 'one step repairs the call'); assert.equal(w.puts().length, 1);
  w = world(); r = await raw(w, { path: `${FIELDS}/${ID}`, body: { name: 'Shirt size' } }); assert.match(r.detail, /: placeholder/); assert.deepEqual(r.data.keep, { placeholder: 'For example M' }); assert.match(r.remediation, /manage_custom_field/);
  w = world({ field: FILES }); r = await raw(w, { path: `${FIELDS}/${ID}`, body: { name: 'Papers' } }); assert.deepEqual(r.data.keep, { acceptedFormat: ['.pdf'] }, 'by the name of the save'); assert.deepEqual(w.puts(), []);
  for (const body of [{ name: 'x', acceptedFormat: ['.pdf'] }, { name: 'x', options: ['.pdf'] }]) { w = world({ field: FILES }); assert.equal((await raw(w, { path: `${FIELDS}/${ID}`, body })).ok, true, JSON.stringify(body)); }
  for (const body of [{ name: 'x', placeholder: '' }, { name: 'x', picklistOptions: ['.pdf'] }]) { w = world({ field: FILES }); assert.deepEqual((await raw(w, { path: `${FIELDS}/${ID}`, body })).data.keep, { acceptedFormat: ['.pdf'] }, `the save takes only its own names: ${JSON.stringify(body)}`); assert.deepEqual(w.puts(), []); }
  const { id: _id, ...bare } = VALUE; w = world({ value: { _id, ...bare } }); assert.equal((await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' } })).ok, false, 'a row with _id');
});

test('a field that is named, also with an empty value, goes out', async () => {
  for (const value of ['New', '', null, []]) { const w = world(); assert.equal((await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x', value } })).ok, true); assert.deepEqual(w.calls.map((c) => c.method), ['PUT'], `no read is needed: ${JSON.stringify(value)}`); }
  for (const value of [undefined, null, '']) { const w = world({ value: { ...VALUE, value } }); assert.equal((await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' } })).ok, true, 'nothing stands there'); }
  const w = world({ field: { ...FIELD, placeholder: '', dataType: 'RADIO', picklistOptions: ['S'] } }); assert.equal((await raw(w, { path: `${FIELDS}/${ID}`, body: { name: 'x' } })).ok, true, 'the options of a radio field stay by themselves');
});

test('a raw save of a list of text boxes says that each box gets a new id, in the refusal and in the answer', async () => {
  const BOXES = { ...FIELD, dataType: 'TEXTBOX_LIST', picklistOptions: [{ id: 'a', label: 'First' }] }, body = { name: 'x', textBoxListOptions: [{ label: 'First' }] };
  const first = await raw(world({ field: BOXES }), { path: `${FIELDS}/${ID}`, body }); assert.equal(first.ok, false); assert.match(first.remediation, /gives each text box a new id/); assert.match(first.remediation, /Settings, Custom Fields/);
  const w = world({ field: BOXES }), r = await raw(w, { path: `${FIELDS}/${ID}`, body: { ...body, placeholder: '' } }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.puts().length, 1); assert.match(r.data.note, /gives each text box a new id, and nobody has seen what happens to the answers/);
  assert.equal('note' in (await raw(world({ field: { ...FIELD, dataType: 'RADIO' } }), { path: `${FIELDS}/${ID}`, body: { name: 'x', placeholder: 'y' } })).data, false);
});

test('a preview sends nothing, and a stored secret is not shown', async () => {
  let w = world(); assert.equal((await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' }, confirm: false })).code, 'CONFIRM_REQUIRED'); assert.deepEqual(w.calls, []);
  w = world({ value: { ...VALUE, value: `Bearer eyJ${'a'.repeat(24)}.eyJ${'b'.repeat(24)}.${'c'.repeat(30)}` } }); const r = await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' } }); assert.equal(r.ok, false); assert.match(r.detail, /: value/); assert.doesNotMatch(JSON.stringify(r), /eyJ/); assert.match(r.remediation, /manage_custom_value/);
});

test('an object that nobody can read: refused, unless HighLevel says that it is not there', async () => {
  const go = (answer) => raw(world({ get: () => { if (answer instanceof Error) throw answer; return answer; } }), { path: `${VALUES}/${ID}`, body: { name: 'x' } });
  for (const bad of [{ ok: false, status: 500, json: {} }, { ok: false, status: 403, json: {} }, { ok: true, status: 200, json: {} }, { ok: true, status: 200, json: null }, { ok: true, status: 200, json: { customValues: 'x' } }, new Error('lost')]) { const r = await go(bad); assert.equal(r.ok, false, JSON.stringify(bad)); assert.match(r.detail, /nobody could read/); assert.match(r.remediation, /value/); }
  for (const gone of [{ ok: false, status: 404, json: {} }, { ok: false, status: 400, json: {} }, { ok: true, status: 200, json: { customValues: [] } }]) assert.equal((await go(gone)).ok, true, JSON.stringify(gone));
  for (const json of [{}, { customField: 'x' }, { customField: null }, []]) { const w = world({ get: () => ({ ok: true, status: 200, json }) }), r = await raw(w, { path: `${FIELDS}/${ID}`, body: { name: 'x' } }); assert.match(r.detail ?? '', /nobody could read/, JSON.stringify(json)); assert.deepEqual(w.puts(), []); }
  for (const body of [null, undefined, [{ name: 'x' }], 'x']) assert.equal(await rawSaveRefusal({ method: 'PUT', path: `${VALUES}/${ID}`, body, read: async () => { throw new Error('no read'); } }), null, 'no body of an object');
  await assert.rejects(rawSaveRefusal({ method: 'PUT', path: `${VALUES}/${ID}`, body: { name: 'x' }, read: async () => { throw Object.assign(new Error('of another account'), { code: 'LOCATION_FORBIDDEN' }); } }), /another account/);
});

test('a route that nobody knows only gets a note, and a route that keeps the rest gets none', async () => {
  const w = world(), r = await raw(w, { path: `/locations/${LOC}/tags/${ID}`, body: { name: 'lead' } }); assert.equal(r.ok, true); assert.match(r.data.note, /[Nn]obody has seen/); assert.match(r.data.note, /read/i); assert.equal(w.calls.length, 1);
  for (const path of [`/membership/locations/${LOC}/posts/x1`, '/opportunities/x1', '/things/x1']) { const x = world(), y = await raw(x, { path, body: { name: 'x' } }); assert.equal(y.ok, true); assert.equal('note' in y.data, false, path); assert.equal(x.calls.length, 1); }
  assert.equal(rawSaveNote({ method: 'GET', path: `/locations/${LOC}/tags/${ID}` }), null);
});

test('which row of the table a path belongs to', () => {
  const of = (method, path) => savedRoute(method, path)?.route ?? null;
  assert.equal(of('PUT', `${VALUES}/${ID}`), 'PUT /locations/{loc}/customValues/{id}'); assert.deepEqual(savedRoute('PUT', `${VALUES}/${ID}/?a=1`).params, { loc: LOC, id: ID }); assert.equal(of('PUT', `/locations/${LOC}/custom%56alues/${ID}`), 'PUT /locations/{loc}/customValues/{id}'); assert.equal(of('PUT', '/%E0%A4%A'), null);
  for (const [m, p] of [['GET', `${VALUES}/${ID}`], ['POST', VALUES], ['PUT', VALUES], ['DELETE', `${VALUES}/${ID}`], ['PUT', `${VALUES}/${ID}/x`], ['PUT', `/x${VALUES}/${ID}`], ['PUT', `/locations//customValues/${ID}`]]) assert.equal(of(m, p), null, `${m} ${p}`);
  for (const route of Object.keys(ROUTE_SAVES)) { const [m, p] = route.split(' '); assert.equal(of(m, p.replace(/\{[^}]+\}/g, 'x1')), route); }
});

test('a field that nobody can read: naming the placeholder is not enough, so the refusal says that it is not possible now', async () => {
  for (const [bad, why] of [[{ ok: false, status: 403, json: {} }, /HTTP 403/], [{ ok: false, status: 503, json: {} }, /HTTP 503/], [new Error('lost'), /no answer/], [{ ok: true, status: 200, json: {} }, /another form/]]) for (const body of [{ name: 'x' }, { name: 'x', placeholder: 'y' }]) {
    const w = world({ get: () => { if (bad instanceof Error) throw bad; return bad; } }), r = await raw(w, { path: `${FIELDS}/${ID}`, body }); assert.equal(r.ok, false); assert.match(r.detail, why); assert.match(r.remediation, /not possible now/); assert.match(r.remediation, /manage_custom_field needs the same read/); assert.match(r.remediation, /Settings, Custom Fields/); assert.doesNotMatch(r.remediation, /name placeholder|in the body too/); assert.deepEqual(w.puts(), []); }
  // For a value the text is all that can be lost, so naming it is a way that works.
  const w = world({ get: () => ({ ok: false, status: 403, json: {} }) }), r = await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' } }); assert.match(r.remediation, /name value in the body too/); assert.equal((await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x', value: 'y' } })).ok, true);
});

test('a stored text with a secret is not offered to send along, because the shown one is not the stored one', async () => {
  const w = world({ value: { ...VALUE, value: `Bearer eyJ${'a'.repeat(24)}.eyJ${'b'.repeat(24)}.${'c'.repeat(30)}` } }), r = await raw(w, { path: `${VALUES}/${ID}`, body: { name: 'x' } }); assert.match(r.remediation, /Use manage_custom_value/); assert.doesNotMatch(r.remediation, /data\.keep/); assert.match(r.remediation, /holds a secret/); assert.equal(r.data, undefined);
});

test('other letters in the fixed words of the path do not get around the table', async () => {
  for (const path of [`/locations/${LOC}/CustomValues/${ID}`, `//locations/${LOC}/customValues/${ID}`, `/Locations/${LOC}//customvalues/${ID}/`]) { const w = world(), r = await raw(w, { path, body: { name: 'x' } }); assert.equal(r.ok, false, path); assert.deepEqual(w.puts(), [], path); }
});
