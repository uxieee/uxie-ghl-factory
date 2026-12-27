import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { makeKnowledgeFileTools } from '../core/place-knowledge.mjs';

// add_file_to_knowledge_base against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001FAKELOC01', KB = 'BaseOfOurs0000000001', tool = makeKnowledgeFileTools({ describe: (_, t) => t, schema: (x) => x, guard: async (go) => go() })[0];
const inDir = async (go) => { const dir = mkdtempSync(join(tmpdir(), 'place-knowledge-')); try { return await go((n, b) => { const p = join(dir, n); writeFileSync(p, b); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } };
const COLS = [{ name: 'dish', type: 'string', sampleValue: 'Rye', required: true }, { name: 'price', type: 'float', sampleValue: '7' }, { name: 'since', type: 'datetime' }];
/** how: owner, users, twins, refuse (a pattern), slow (never done), fails, empty, lost (no id), elsewhere (the read shows another base), bad (rows with faults) */
const crm = (how = {}) => { const calls = [], T = `/knowledge-base/table/location/${LOC}/kb/${KB}`; let chosen = false, asked = 0; return { calls, call: async (method, path, body, o) => {
  assert.equal(o.base, 'https://services.leadconnectorhq.com'); calls.push({ method, path, body }); const good = (json, status = 200) => ({ ok: true, status, json }), p = path.split('?')[0]; if (how.refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } };
  if (p === `/knowledge-base/${KB}`) return good({ data: { id: KB, name: 'Shop', locationId: how.owner ?? LOC } }); if (p === '/knowledge-base/associated-entities') return good({ entities: how.users ?? [], partial: false });
  if (p === '/knowledge-base/files/all' || p === T) return good({ data: { files: how.twins ?? [] } }); if (method === 'POST' && (p === '/knowledge-base/files' || p === `${T}/upload`)) return good(how.lost ? { success: true } : { data: { fileId: 'File1' } }, 201);
  if (p === '/knowledge-base/files/File1/status') return good({ data: { status: how.fails ? 'failed' : how.slow || asked++ < 1 ? 'training' : 'trained' } });
  if (p === '/knowledge-base/files/File1') return good({ data: { id: 'File1', name: 'prices.md', knowledgeBaseId: how.elsewhere ? 'another' : KB, status: 'PROCESSED', embeddedChunks: how.empty ? 0 : 3 } });
  if (p === `${T}/File1`) return good({ data: { file: { id: 'File1', knowledgeBaseId: KB, status: how.fails ? 'VALIDATION_FAILED' : !chosen ? 'ANALYZED' : how.slow ? 'INDEXING' : 'READY', stats: { rowCount: how.empty ? 0 : 2 }, validationSummary: { invalidRows: how.bad ?? 0 } } } });
  if (p === `${T}/File1/schema`) return good({ data: { columns: how.bare ? [] : COLS } }); if (p === `${T}/File1/select-columns`) { chosen = true; return good({ data: { status: 'COLUMNS_VALIDATED' } }, 201); } return { ok: false, status: 404, json: {} }; } }; };
const run = (args, gw) => tool.handler({ locationId: LOC, knowledgeBaseId: KB, ...args }, { state: {}, sleep: async () => {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } }), sent = (gw) => gw.calls.filter((c) => c.method !== 'GET');

test('a document: the look names the agents and sends nothing; then the file goes up, and the answer waits until it is read', () => inDir(async (put) => {
  assert.ok(TOOLS.some((t) => t.name === 'add_file_to_knowledge_base')); const filePath = put('prices.md', '# Prices\nRye 7'), a = crm({ users: [{ id: 'b1', name: 'Front desk' }], twins: [{ id: 'Old1', name: 'Prices.md' }] }), look = await run({ filePath }, a);
  assert.deepEqual([look.data.preview, look.data.agentsThatUseIt, look.data.sameNameInTheBase], [true, ['Front desk'], ['Old1']]); assert.match(look.data.note, /can answer from the old one/); assert.equal(sent(a).length, 0);
  const gw = crm(), r = await run({ filePath, confirm: true }, gw); assert.deepEqual([r.data.uploaded, r.data.ready, r.data.fileId, r.data.pieces], [true, true, 'File1', 3]); const [p, ...rest] = sent(gw); assert.equal(rest.length, 0); assert.deepEqual([p.path, [...p.body.keys()], p.body.get('knowledgeBaseId'), p.body.get('file').type, p.body.get('file').name], ['/knowledge-base/files', ['knowledgeBaseId', 'file'], KB, 'text/markdown', 'prices.md']);
}));
test('a table: the columns are chosen with the kind that HighLevel found, and those that nobody named stay out', () => inDir(async (put) => {
  const filePath = put('menu.csv', 'dish,price,since\nRye,7,2026-01-01'), gw = crm({ bad: 1 }), r = await run({ filePath, tableName: 'Menu', columns: ['dish', 'price'], confirm: true }, gw); assert.deepEqual([r.data.ready, r.data.rows, r.data.rowsWithFaults, r.data.columnsLeftOut, r.data.name], [true, 2, 1, ['since'], 'Menu']); assert.match(r.data.note, /1 rows have faults/);
  const [up, pick] = sent(gw); assert.deepEqual([[...up.body.keys()], up.body.get('name'), up.body.get('file').type], [['file', 'name'], 'Menu', 'text/csv']); assert.deepEqual(pick.body.selectedColumns.map((c) => [c.name, c.selectedType, c.isSelected, c.required]), [['dish', 'string', true, true], ['price', 'number', true, false], ['since', 'date', false, false]]); assert.deepEqual(pick.body.processingOptions, { chunkSize: 1000, compressionType: 'snappy' });
  assert.equal((await run({ filePath, confirm: true }, crm())).data.name, 'menu'); const w = crm(), wrong = await run({ filePath, columns: ['cost'], confirm: true }, w); assert.equal(wrong.ok, false); assert.match(wrong.detail, /no column "cost".*dish, price, since/); assert.equal(sent(w).length, 1, 'the table went up, and nothing was chosen'); assert.equal(wrong.data.fileId, 'File1');
}));
test('words of the chat go in like a file: a text with a name, never a text and a file at once', async () => {
  const gw = crm(), r = await run({ text: 'dish,price\nRye,7', name: 'prices.csv', confirm: true }, gw); assert.deepEqual([r.data.ready, r.data.name, r.data.from], [true, 'prices', null]); assert.equal(sent(gw)[0].body.get('file').name, 'prices.csv');
  for (const args of [{ text: 'x' }, { text: 'x', name: 'a.pdf' }, { text: 'x', name: 'a.md', filePath: '/tmp/a.md' }, {}, { text: 'the password: hunter2hunter2', name: 'a.md' }]) { const w = crm(); assert.equal((await run({ ...args, confirm: true }, w)).ok, false, JSON.stringify(args)); assert.equal(w.calls.length, 0); }
});
test('no success when HighLevel does not say so, and the answer names what stands in the base', () => inDir(async (put) => {
  const doc = put('prices.md', 'Rye 7'), csv = put('menu.csv', 'dish\nRye'); for (const [filePath, how] of [[doc, { fails: true }], [doc, { empty: true }], [doc, { elsewhere: true }], [csv, { fails: true }], [csv, { empty: true }], [csv, { bare: true }], [csv, { refuse: /select-columns/ }], [csv, { refuse: /schema/ }]]) { const r = await run({ filePath, confirm: true }, crm(how)); assert.equal(r.ok, false, JSON.stringify(how)); assert.equal(r.data.fileId, 'File1', JSON.stringify(how)); }
  for (const filePath of [doc, csv]) { const r = await run({ filePath, confirm: true }, crm({ slow: true })); assert.deepEqual([r.ok, r.data.uploaded, r.data.ready], [true, true, false]); assert.match(r.data.note, /still reading it/); assert.equal((await run({ filePath, confirm: true }, crm({ lost: true }))).code, 'VERIFY_UNCLEAR'); assert.equal((await run({ filePath, confirm: true }, crm({ refuse: /^POST/ }))).ok, false); }
}));
test('a base of somebody else, a file of another kind, a secret and words that do not belong send nothing', () => inDir(async (put) => {
  const doc = put('prices.md', 'Rye 7'); for (const how of [{ owner: 'FAKELOC0002FAKELOC02' }, { owner: '' }, { refuse: /^GET \/knowledge-base\/Base/ }]) { const gw = crm(how); assert.equal((await run({ filePath: doc, confirm: true }, gw)).ok, false); assert.equal(sent(gw).length, 0, JSON.stringify(how)); }
  const seen = crm({ refuse: /associated|files\/all/ }), l = await run({ filePath: doc }, seen); assert.deepEqual([l.data.agentsThatUseIt, l.data.sameNameInTheBase], ['nobody could read it', 'nobody could read it'], 'a list that nobody could read is never an empty list');
  for (const args of [{ filePath: put('a.png', 'x') }, { filePath: put('a.txt', 'x') }, { filePath: put('fake.pdf', 'x') }, { filePath: put('fake.doc', 'x') }, { filePath: put('passwords.csv', 'a\nb') }, { filePath: doc, columns: ['a'] }, { filePath: doc, tableName: 'x' }, { filePath: doc, knowledgeBaseId: '../x' }]) { const gw = crm(); assert.equal((await run({ ...args, confirm: true }, gw)).ok, false, JSON.stringify(args)); assert.equal(gw.calls.length, 0, JSON.stringify(args)); }
}));
