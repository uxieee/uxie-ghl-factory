// raw_request had no writeTo: a large answer of a route without a tool of its own filled the context of the agent (bl-1256).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { TOOLS } from '../core/tools.mjs';
import { tempDir } from './_tmp.mjs';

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
