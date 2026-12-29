// The menu of a restaurant out of a file (upload_file_to_place, place "menu_file") against a fake HighLevel. Every value is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makePlaceFileTools } from '../core/place-files.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { plainDir } from './helpers/plain-dir.mjs';

const LOC = 'FAKELOC0001FAKELOC01', JOB = '0b6f1d1e-3c52-4a7b-9d8e-1f2a3b4c5d6e', UP = 'https://store.storage.googleapis.com/menu?sig=1', AT = '/restaurants/menus/import', tool = makePlaceFileTools({ describe: (_, t) => t, schema: (x) => x, guard: async (go) => go() })[0];
const inDir = async (go) => { const dir = plainDir('place-menu'); try { return await go((n, b) => { const p = join(dir, n); writeFileSync(p, b); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } }, CSV = Buffer.from('category,name,price\r\nBread,Rye,4.00\r\n'), PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(40)]);
const store = ({ refuse, cut = false, states = ['processing', 'ready'], list, stays = false, answer = { import: { jobId: JOB, uploads: [{ fileIndex: 0, uploadUrl: UP }] } } } = {}) => { const calls = []; let n = 0; return { calls, call: async (method, path, body, o) => { calls.push({ method, path, body, o });
  if (method === 'PUT') { assert.equal(o.signedUpload, true); if (cut) throw new Error('cut'); } else assert.equal(o.base, 'https://backend.leadconnectorhq.com'); if (refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } };
  return { ok: true, status: 200, json: /\/jobs\?/.test(path) ? list ?? { data: { imports: stays ? [{ id: JOB, status: 'uploading' }] : [{ id: 'another', status: 'ready' }] } } : path.endsWith('/uploads') ? { data: answer } : method === 'GET' ? { data: { import: { id: JOB, status: states[Math.min(n++, states.length - 1)] } } } : {} }; } }; };
const run = (args, gw) => tool.handler({ locationId: LOC, place: 'menu_file', ...args }, { state: {}, makeGw: () => gw, sleep: async () => {} }), steps = (gw) => gw.calls.map((c) => `${c.method} ${c.path}`);

test('a look sends nothing; then the job, the bytes, the start, and a read that says ready; the menu itself is never touched', () => inDir(async (put) => {
  const filePath = put('menu.csv', CSV), look = store(), l = await run({ filePath }, look); assert.equal(l.data.preview, true); assert.match(l.data.note, /DRAFT/); assert.equal(look.calls.length, 0);
  const gw = store(), r = await run({ filePath, confirm: true }, gw); assert.deepEqual([r.data.uploaded, r.data.importId, r.data.state, r.data.pending], [true, JOB, 'ready', undefined]); assert.match(r.data.note, /NOTHING STANDS IN THE MENU YET/);
  assert.deepEqual(steps(gw), [`POST ${AT}/uploads`, `PUT ${UP}`, `POST ${AT}/jobs/${JOB}/start`, ...Array(2).fill(`GET ${AT}/jobs/${JOB}?locationId=${LOC}`)]); assert.deepEqual(gw.calls[0].body, { locationId: LOC, files: [{ name: 'menu.csv', bytes: CSV.length, contentType: 'text/csv' }] }); assert.equal(Buffer.compare(gw.calls[1].body, CSV), 0); assert.deepEqual(gw.calls[2].body, { locationId: LOC }); assert.ok(!steps(gw).some((x) => /commit/.test(x)));
  assert.equal((await run({ filePath: put('menu.pdf', PDF), confirm: true }, store())).data.contentType, 'application/pdf');
}));
test('HighLevel still reads after a minute: that is no fault, and nobody sends the file again', () => inDir(async (put) => { const gw = store({ states: ['processing'] }), r = await run({ filePath: put('menu.csv', CSV), confirm: true }, gw); assert.deepEqual([r.ok, r.data.pending, r.data.state], [true, true, 'processing']); assert.match(r.data.note, /Do NOT send it again/); assert.equal(gw.calls.filter((c) => c.method === 'GET').length, 20); }));
test('a step that fails: no success, the menu did not change, and the begun import is taken away or named', () => inDir(async (put) => {
  const filePath = put('menu.csv', CSV);
  for (const how of [{ cut: true }, { refuse: /^PUT/ }, { refuse: /start/ }, { answer: { import: { jobId: JOB } } }, { answer: { import: { jobId: JOB, uploads: [] } } }]) { const gw = store(how), r = await run({ filePath, confirm: true }, gw); assert.equal(r.ok, false, JSON.stringify(how)); assert.equal(r.data.importStands, false); assert.deepEqual(steps(gw).slice(-2), [`DELETE ${AT}/jobs/${JOB}?locationId=${LOC}`, `GET ${AT}/jobs?locationId=${LOC}&include=failed`]); assert.match(r.detail, /menu did not change/); }
  // Only a list without it says that it is gone: not the 200 of the delete, not a list that nobody can read, and not an answer without a list.
  for (const how of [{ refuse: /start|DELETE/, stays: true }, { refuse: /start/, stays: true }, { refuse: /start|jobs\?/ }, { refuse: /start/, list: { traceId: 't' } }]) { const stuck = await run({ filePath, confirm: true }, store(how)); assert.equal(stuck.data.importStands, true, JSON.stringify([String(how.refuse), how.stays])); assert.match(stuck.detail, new RegExp(JOB)); }
  for (const how of [{ refuse: /uploads/ }, { answer: {} }]) { const gw = store(how); assert.equal((await run({ filePath, confirm: true }, gw)).ok, false); assert.equal(gw.calls.length, 1); }
  // The very first request breaks off: nobody can name an import that may have begun, so the tool sends nothing more and says where to look. A clear no of HighLevel stays a no, and a missing login says so itself.
  const first = (answer) => { const calls = []; return { calls, call: async (method, path) => { calls.push(`${method} ${path}`); if (answer instanceof Error) throw answer; return answer; } }; };
  for (const answer of [new Error('socket hang up'), Object.assign(new Error('x'), { code: 'ECONNRESET' }), { ok: false, status: 502, json: {} }, { ok: false, status: 0, json: null }]) { const gw = first(answer), r = await run({ filePath, confirm: true }, gw); assert.deepEqual([r.ok, r.code, gw.calls.length], [false, 'VERIFY_UNCLEAR', 1]); assert.match(r.remediation, /^Look at the open imports first: GET \/restaurants\/menus\/import\/jobs/); assert.match(r.detail, /The file was not sent, and the menu did not change/); }
  const plain = await run({ filePath, confirm: true }, first({ ok: false, status: 422, json: { message: 'x' } })); assert.equal(plain.ok, false); assert.ok(!/open imports/.test(plain.remediation ?? '')); await assert.rejects(run({ filePath, confirm: true }, first(Object.assign(new Error('x'), { code: 'TOKEN_EXPIRED' }))), { code: 'TOKEN_EXPIRED' });
  for (const state of ['failed', 'discarded']) { const r = await run({ filePath, confirm: true }, store({ states: [state] })); assert.equal(r.ok, false); assert.equal(r.data.importId, JOB); }
}));
test('the start or the read after it breaks off: the import is named and taken away, and the answer says do not send it again', () => inDir(async (put) => {
  const filePath = put('menu.csv', CSV), broken = (at, how, stays) => { const gw = store({ stays, states: ['processing'] }), { call } = gw; let n = 0; gw.call = async (method, path, body, o) => { const a = await call(method, path, body, o); if (!at(method, path, ++n)) return a; if (how === 'throws') throw new Error('timeout'); return { ok: false, status: how, json: null }; }; return gw; };
  const start = (m, p) => p.endsWith('/start'), read = (m, p) => m === 'GET' && !/jobs\?/.test(p);
  for (const [what, at] of [['start', start], ['read', read]]) for (const how of ['throws', 0, 504]) for (const stays of [false, true]) {
    const gw = broken(at, how, stays), r = await run({ filePath, confirm: true }, gw), why = `${what} ${how} ${stays}`; assert.equal(r.ok, false, why); assert.deepEqual(r.data, { importId: JOB, importStands: stays }, why); assert.match(r.remediation, /Do NOT send it again/, why); assert.match(r.remediation, new RegExp(JOB), why); assert.match(r.detail, /broke off/, why); assert.match(r.detail, /menu did not change/, why);
    assert.deepEqual(steps(gw).slice(-2), [`DELETE ${AT}/jobs/${JOB}?locationId=${LOC}`, `GET ${AT}/jobs?locationId=${LOC}&include=failed`], why); assert.equal(steps(gw).filter((x) => x.startsWith('PUT') || x.endsWith('/uploads')).length, 2, why);
  }
  // One read that breaks off is no end: the next one says that the draft is ready.
  const gw = store({ states: ['processing', 'ready'] }), { call } = gw; let n = 0; gw.call = async (method, path, body, o) => { const a = await call(method, path, body, o); if (read(method, path) && ++n === 1) throw new Error('timeout'); return a; }; const r = await run({ filePath, confirm: true }, gw); assert.deepEqual([r.ok, r.data.state], [true, 'ready']);
}));
test('another kind of file, and a part of another place, stay here', () => inDir(async (put) => {
  for (const more of [{ filePath: put('menu.gif', Buffer.from('474946383961', 'hex')) }, { filePath: put('menu.txt', CSV) }, { filePath: put('false.pdf', CSV) }, { filePath: put('menu.csv', CSV), menuItemId: 'x' }, { filePath: put('menu.csv', CSV), documentName: 'x' }, { filePath: put('menu.csv', CSV), fontRights: true }]) { const gw = store(); assert.equal((await run({ ...more, confirm: true }, gw)).ok, false, JSON.stringify(more)); assert.equal(gw.calls.length, 0); }
}));
test('after a lost answer the next look is at the imports, and at our own one when its id is known', () => { const next = WRITE_RULES.upload_file_to_place.next, a = { locationId: LOC, place: 'menu_file' }; assert.equal(next(a).args.path, `${AT}/jobs?locationId=${LOC}`); assert.equal(next(a, { importId: JOB }).args.path, `${AT}/jobs/${JOB}?locationId=${LOC}`); });
