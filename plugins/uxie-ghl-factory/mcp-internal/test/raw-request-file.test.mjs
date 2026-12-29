// raw_request had no writeTo: a large answer of a route without a tool of its own filled the context of the agent (bl-1256).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TOOLS } from '../core/tools.mjs';
import { guardCall } from '../core/foreign-accounts.mjs';
import { tempDir } from './_tmp.mjs';
import { makeGateway } from '../core/gateway.mjs';

const rows = (n) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, name: `Row ${i}` }));
function account({ json = { templates: rows(500), total: 500, next: null, page: { size: 500 } }, ok = true, status = 200, during = () => {} } = {}) {
  const calls = []; const gw = { loc: 'LOC', uid: 'U', call: async (method, path, body) => { calls.push({ method, path, body }); during(); return { ok, status, json: structuredClone(json) }; } };
  return { calls, run: (args) => TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: 'LOC', method: 'GET', path: '/templates?limit=500', ...args }, { state: {}, makeGw: () => gw }) };
}
const fileIn = (name = 'answer.json') => join(tempDir('raw-file-'), name);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

test('a GET with writeTo puts the whole answer in the file and only its outline in the reply', async () => {
  const { run } = account(); const path = join(tempDir('raw-file-'), 'new', 'folder', 'a.json'); const r = await run({ writeTo: path }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.deepEqual(r.data, { status: 200, writtenTo: path, bytes: statSync(path).size, outline: { templates: 'list of 500', total: 'number', next: 'null', page: 'object' } });
  const file = read(path); assert.equal(file.json.templates.length, 500); assert.equal(file.status, 200); assert.deepEqual([file.writtenBy.tool, file.writtenBy.method, file.writtenBy.path, file.writtenBy.locationId], ['raw_request', 'GET', '/templates?limit=500', 'LOC']);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  const list = fileIn(); assert.equal((await account({ json: rows(3) }).run({ writeTo: list })).data.outline, 'list of 3'); assert.equal((await account({ json: 'text' }).run({ writeTo: fileIn() })).data.outline, 'string');
  const wide = (await account({ json: Object.fromEntries(rows(60).map((x) => [x.id, 1])) }).run({ writeTo: fileIn() })).data.outline; assert.equal(Object.keys(wide).length, 21); assert.equal(wide['…'], '40 more');
});

test('without writeTo nothing changes', async () => { const r = await account({ json: { a: 1 } }).run({}); assert.deepEqual(r.data, { status: 200, json: { a: 1 } }); });

test('the one rule for files: a path that is in use, or not absolute, stops the call before the request', async () => {
  const taken = fileIn(); writeFileSync(taken, 'my notes');
  for (const [writeTo, method] of [[taken, 'GET'], ['answer.json', 'GET'], [taken, 'POST']]) {
    const a = account(); const r = await a.run({ writeTo, method, ...(method === 'POST' ? { body: { a: 1 }, confirm: true } : {}) }); assert.equal(r.code, 'VALIDATION_FAILED', `${writeTo} ${method}`); assert.match(r.detail, /writeTo/); assert.equal(a.calls.length, 0);
  }
  assert.equal(readFileSync(taken, 'utf8'), 'my notes');
});

test('our own file of the same request is written again; of another request, or changed by somebody, it stays', async () => {
  const path = fileIn(); await account({ json: { a: 1 } }).run({ writeTo: path }); assert.equal((await account({ json: { a: 2 } }).run({ writeTo: path })).ok, true); assert.equal(read(path).json.a, 2);
  const other = await account().run({ writeTo: path, path: '/other' }); assert.equal(other.ok, false); assert.match(other.detail, /same request/); assert.equal((await account().run({ writeTo: path, method: 'POST', body: { q: 1 }, confirm: true })).ok, false);
  writeFileSync(path, JSON.stringify({ ...read(path), mine: 1 })); assert.equal((await account().run({ writeTo: path })).ok, false); assert.equal(read(path).mine, 1);
  const search = fileIn(); const post = (q) => account({ json: { q } }).run({ writeTo: search, method: 'POST', body: { q }, confirm: true }); assert.equal((await post('a')).ok, true); assert.equal((await post('a')).ok, true); assert.equal((await post('b')).ok, false); assert.equal(read(search).json.q, 'a');
});

test('a secret is hidden in the file as in the reply, and a refused request writes no file', async () => {
  const path = fileIn(); await account({ json: { hook: { authorization: 'x'.repeat(30) }, url: `https://files.example.com/a?x-goog-signature=${"y".repeat(30)}` } }).run({ writeTo: path }); const text = readFileSync(path, 'utf8'); assert.doesNotMatch(text, /x{30}|y{30}/); assert.match(text, /<redacted>/);
  // a token that its first letters give away, in the middle of a text or as a key
  const pit = ['pit', '0a1b2c3d', '0a1b', '4c3d', '8e4f', '0a1b2c3d4e5f'].join('-'); const notes = fileIn(); await account({ json: { note: `use ${pit} for it`, list: [`"${pit}"`], [pit]: 1, text: 'a \\ and a " stay' } }).run({ writeTo: notes }); assert.equal(readFileSync(notes, 'utf8').includes(pit.slice(4, 20)), false); assert.deepEqual(read(notes).json, { note: 'use <redacted> for it', list: ['"<redacted>"'], '<redacted>': 1, text: 'a \\ and a " stay' });
  const none = fileIn(); const r = await account({ ok: false, status: 404, json: { message: 'no' } }).run({ writeTo: none }); assert.equal(r.ok, false); assert.equal(existsSync(none), false);
});

test('a POST that searches can use it too; when the file fails after the request, the answer is in the reply and the call is not a failure', async () => {
  const path = fileIn(); const r = await account({ json: { contacts: rows(200) } }).run({ writeTo: path, method: 'POST', body: { q: 1 }, confirm: true }); assert.equal(r.ok, true); assert.deepEqual(r.data.outline, { contacts: 'list of 200' }); assert.equal(r.data.json, undefined); assert.equal(r.data.partialProgress.write.acknowledged, true);
  const late = fileIn(); const lost = await account({ json: { made: 'x1' }, during: () => writeFileSync(late, 'somebody') }).run({ writeTo: late, method: 'POST', body: { q: 1 }, confirm: true }); assert.equal(lost.ok, true); assert.deepEqual(lost.data.json, { made: 'x1' }); assert.match(lost.data.fileNote, /not written/); assert.equal(readFileSync(late, 'utf8'), 'somebody');
  const blocked = join(tempDir('raw-file-'), 'folder', 'a.json'); const noFolder = await account({ json: { made: 'x2' }, during: () => { writeFileSync(dirname(blocked), 'a file, not a folder'); } }).run({ writeTo: blocked, method: 'POST', body: { q: 1 }, confirm: true }); assert.equal(noFolder.ok, true); assert.deepEqual(noFolder.data.json, { made: 'x2' }); assert.match(noFolder.data.fileNote, /not written/);
});

test('the notes of a write stand beside the outline of the file: the note of a save, and what nobody could look at', async () => {
  const LOC = 'LocPermitted00000001', ID = 'Row00000000000000001', deps = (get) => ({ state: {}, makeGw: () => ({ loc: LOC, call: async (method, path) => (method === 'GET' ? get(path) : { ok: true, status: 200, json: { rows: rows(50) } }) }) }), raw = (args, get) => TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: LOC, host: 'ai', confirm: true, ...args }, deps(get));
  const boxes = { id: ID, name: 'Size', dataType: 'TEXTBOX_LIST', picklistOptions: [{ id: 'a', label: 'First' }], placeholder: '' }, one = fileIn(), saved = await raw({ method: 'PUT', path: `/locations/${LOC}/customFields/${ID}`, body: { name: 'x', placeholder: '', textBoxListOptions: [{ label: 'First' }] }, writeTo: one }, () => ({ ok: true, status: 200, json: { customField: boxes } }));
  assert.equal(saved.ok, true, JSON.stringify(saved)); assert.match(saved.data.note, /gives each text box a new id/); assert.deepEqual([saved.data.writtenTo, saved.data.outline, saved.data.json], [one, { rows: 'list of 50' }, undefined]); assert.equal(read(one).json.rows.length, 50);
  const lost = fileIn(), refused = await raw({ method: 'PUT', path: `/locations/${LOC}/customFields/${ID}`, body: { name: 'x' }, writeTo: lost }, () => ({ ok: true, status: 200, json: { customField: { ...boxes, dataType: 'TEXT', placeholder: 'For example M' } } })); assert.equal(refused.ok, false); assert.equal(existsSync(lost), false, 'a refused save writes no file');
  const two = fileIn(), blind = await raw({ method: 'POST', path: '/ai-employees/actions', body: { employeeId: 'b', type: 'appointmentBooking', name: 'Book', details: { calendarId: 'Calendar000000000002', calendarActionType: 'single' } }, writeTo: two }, () => ({ ok: false, status: 403, json: {} })); assert.equal(blind.ok, true, JSON.stringify(blind)); assert.match(blind.data.notChecked[0], /Nobody could read if the calendar/); assert.equal(blind.data.writtenTo, two);
});

test('the limit of the account goes before the file: an answer of another account is in no file and in no reply', async () => {
  const MINE = 'LocMine0000000000001', OTHER = 'LocOther000000000003', tool = TOOLS.find((t) => t.name === 'raw_request');
  for (const [json, isTheirs] of [[{ thing: { locationId: OTHER, note: 'their text' } }, true], [{ rows: [{ locationId: MINE, note: 'our text' }, { locationId: OTHER, note: 'their text' }] }, true], [{ thing: { locationId: MINE, note: 'our text' } }, false]]) for (const method of ['GET', 'POST']) {
    const path = fileIn(), args = { locationId: MINE, method, path: '/things/search', writeTo: path, ...(method === 'POST' ? { body: { q: 'a' }, confirm: true } : {}) }, state = { allowedLocations: new Set([MINE]) };
    const deps = { state, makeGw: () => ({ loc: MINE, uid: 'U', companyId: 'C', call: async (_m, p) => (p.startsWith('/locations/search') ? { ok: true, status: 200, json: { hit: [{ count: 2 }], locations: [{ _id: MINE }, { _id: OTHER }] } } : { ok: true, status: 200, json: structuredClone(json) }) }) };
    const guard = guardCall({ tool, args, deps, waits: { read: 60, write: 400, again: 60_000 } }), r = guard.before() ?? await guard.after(await tool.handler(args, guard.deps)); assert.equal(r.ok, !isTheirs, `${method} ${JSON.stringify(r).slice(0, 300)}`); assert.equal(existsSync(path), !isTheirs); assert.doesNotMatch(JSON.stringify(r), /their text/); if (isTheirs) assert.equal(r.code, 'LOCATION_FORBIDDEN');
  }
});

// ---- a file that is no text (a PDF, a picture) ----
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.from([0, 255, 254, 128, 10, 0xc3, 0x28]), Buffer.from('%%EOF')]);
const online = (type, bytes, status = 200) => { const file = join(tempDir('raw-token-'), 'tok.txt'), part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); writeFileSync(file, `Bearer eyJhbGciOiJIUzI1NiJ9.${part({ authClassId: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })}.${'s'.repeat(40)}\n`, { mode: 0o600 });
  const gw = makeGateway({ tokenFile: file, loc: 'LOC', throttleMs: 0, jitterMs: 0, fetchImpl: async () => new Response(bytes, { status, headers: { 'content-type': type } }) }), ask = (args, state = {}) => TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: 'LOC', method: 'GET', path: '/workflow/LOC/v3/ai/reports/w/r', ...args }, { state, makeGw: () => gw }); return { gw, ask }; };
test('a PDF goes byte for byte into the new file, and the reply says what it is', async () => {
  const path = fileIn('report.pdf'), r = await online('application/pdf', PDF).ask({ writeTo: path }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(readFileSync(path), PDF); assert.deepEqual(r.data, { status: 200, writtenTo: path, bytes: PDF.length, contentType: 'application/pdf' }); assert.equal(statSync(path).mode & 0o777, 0o600);
});
test('a file without writeTo does not come as broken text: the reply says how to get it', async () => {
  const r = await online('image/png', PDF).ask({}); assert.deepEqual(r.data.file, { contentType: 'image/png', size: PDF.length }); assert.match(r.data.fileNote, /with writeTo/); assert.doesNotMatch(JSON.stringify(r), /%PDF/);
  const w = await online('application/pdf', PDF).ask({ method: 'POST', body: { a: 1 }, confirm: true }); assert.match(w.data.fileNote, /do not send it again/);
});
test('a file never goes over something that stands there, also when it is an earlier export of ours', async () => {
  const path = fileIn('there.pdf'); writeFileSync(path, 'notes of a person'); const r = await online('application/pdf', PDF).ask({ writeTo: path }); assert.equal(r.ok, false); assert.equal(readFileSync(path, 'utf8'), 'notes of a person');
  const again = fileIn('export.pdf'); await online('application/json', '{"a":1}').ask({ writeTo: again }); const before = readFileSync(again, 'utf8'), over = await online('application/pdf', PDF).ask({ writeTo: again }); assert.match(over.data.fileNote, /was not written/); assert.equal(readFileSync(again, 'utf8'), before);
});
test('plain text under the name of a file stays text, and can still be saved as .csv (it was so before 1.68)', async () => {
  for (const type of ['application/octet-stream', 'application/vnd.ms-excel', 'application/msword']) { const csv = 'name,town\nZoë,Köln\n', r = await online(type, csv).ask({}); assert.equal(r.data.json, csv, type); assert.equal('file' in r.data, false); const path = fileIn('list.csv'); assert.equal((await online(type, csv).ask({ writeTo: path })).data.writtenTo, path); assert.match(readFileSync(path, 'utf8'), /Köln/); }
  assert.equal((await online('application/vnd.ms-excel', PDF).ask({})).data.file.contentType, 'application/vnd.ms-excel');
});
test('a server with a limit holds the text of a file back too, in the reply and in the file, until somebody has looked', async () => {
  const state = { allowedLocations: new Set(['LOC']) }, csv = 'name,town\nA person of somebody else,Bonn\n'; for (const writeTo of [undefined, fileIn('held.csv')]) { const r = await online('application/vnd.ms-excel', csv).ask({ ...(writeTo ? { writeTo } : {}), path: '/exports/42' }, state); assert.match(r.data.fileNote, /ownerUnknown:"checked"/); assert.doesNotMatch(JSON.stringify(r), /somebody else/); if (writeTo) assert.equal(existsSync(writeTo), false); }
  assert.equal((await online('application/vnd.ms-excel', csv).ask({ path: '/exports/42', ownerUnknown: 'checked' }, state)).data.json, csv); assert.deepEqual((await online('application/octet-stream', '{"a":1}').ask({}, state)).data.json, { a: 1 }, 'JSON is read by the limit itself');
});
test('a file of more than 200 MB is not loaded', async () => {
  const gw = online('application/zip', PDF).gw, big = { status: 200, ok: true, headers: { get: (n) => ({ 'content-type': 'video/mp4', 'content-length': String(300 * 1024 * 1024) })[n.toLowerCase()] ?? null }, arrayBuffer: async () => assert.fail('it was loaded') }; assert.ok(gw);
  const file = join(tempDir('raw-token-'), 'tok.txt'), part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); writeFileSync(file, `Bearer eyJhbGciOiJIUzI1NiJ9.${part({ authClassId: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })}.${'s'.repeat(40)}\n`, { mode: 0o600 });
  const r = await TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: 'LOC', method: 'GET', path: '/x', writeTo: fileIn('a.mp4') }, { state: {}, makeGw: () => makeGateway({ tokenFile: file, loc: 'LOC', throttleMs: 0, jitterMs: 0, fetchImpl: async () => big }) }); assert.match(r.data.fileNote, /too large/); assert.equal(r.data.file.size, 300 * 1024 * 1024);
});
test('describe_endpoint: a route that answers with a file names writeTo; a fenced one stays fenced', async () => {
  const rows = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints, tell = async (id) => JSON.stringify((await TOOLS.find((t) => t.name === 'describe_endpoint').handler({ id }, { state: {} })).data);
  const pdf = rows.find((e) => e.path.includes('/v3/ai/reports/')), fenced = rows.find((e) => e.path === '/workflow/{locationId}/{workflowId}/download'); assert.match(await tell(pdf.id), /"writeTo":"<absolute path/); assert.doesNotMatch(await tell(pdf.id), /notRawCallable/); assert.match(await tell(fenced.id), /notRawCallable/); assert.doesNotMatch(await tell(fenced.id), /"writeTo"/);
});
test('a server with a limit says at the first try all that the second one needs', async () => { const r = await online('application/pdf', PDF).ask({}, { allowedLocations: new Set(['LOC']) }); assert.match(r.data.fileNote, /writeTo/); assert.match(r.data.fileNote, /ownerUnknown:"checked"/); });
test('JSON stays JSON: with the type octet-stream, with a +json type, and for a caller that asks for no file; a refusal keeps its words', async () => {
  for (const type of ['application/octet-stream', 'application/vnd.api+json', 'image/svg+xml', 'application/json']) assert.deepEqual((await online(type, '{"a":1}').ask({})).data.json, { a: 1 }, type);
  assert.equal(typeof (await online('application/pdf', PDF).gw.call('GET', '/x')).json, 'string'); const no = await online('application/pdf', '{"message":"gone"}', 404).ask({ writeTo: fileIn() }); assert.equal(no.ok, false); assert.match(JSON.stringify(no), /gone/);
});
test('a server with a limit writes a file only when somebody has looked, whatever the address says', async () => {
  const state = { allowedLocations: new Set(['LOC']) }, one = fileIn('a.pdf'), r = await online('application/pdf', PDF).ask({ writeTo: one, path: '/files/42/download' }, state); assert.match(r.data.fileNote, /whose it is/); assert.equal(existsSync(one), false);
  assert.equal((await online('application/pdf', PDF).ask({ writeTo: one, path: '/files/42/download', ownerUnknown: 'checked' }, state)).data.writtenTo, one); const two = fileIn('b.pdf'); for (const path of ['/workflow/LOC/v3/ai/reports/w/r', '/files/42?of=LOC']) assert.match((await online('application/pdf', PDF).ask({ writeTo: two, path }, state)).data.fileNote, /whose it is/); assert.equal(existsSync(two), false);
});
test('the name has to end as the kind of file ends: no script, no settings file, no name with a dot in front', async () => {
  for (const [type, name] of [['application/pdf', 'run.sh'], ['application/pdf', '.zshenv'], ['application/pdf', '.report.pdf'], ['application/pdf', 'report'], ['application/pdf', 'report.png'], ['application/octet-stream', 'start.command'], ['application/octet-stream', 'a.plist'], ['image/png', 'a.html'], ['application/zip', 'a.js']]) { const path = fileIn(name), r = await online(type, PDF).ask({ writeTo: path }); assert.match(r.data.fileNote ?? '', /has to end in/, `${type} ${name}`); assert.equal(existsSync(path), false); }
  for (const [type, name] of [['application/pdf', 'A.PDF'], ['image/jpeg', 'a.jpg'], ['application/octet-stream', 'a.pdf'], ['application/zip', 'a.zip'], ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'a.xlsx'], ['audio/mpeg', 'a.mp3'], ['application/vnd.ms-excel', 'old-letters.csv']]) { const path = fileIn(name); assert.equal((await online(type, PDF).ask({ writeTo: path })).data.writtenTo, path, `${type} ${name}`); }
});
