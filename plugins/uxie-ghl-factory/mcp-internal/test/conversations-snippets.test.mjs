import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = TOOLS.find((t) => t.name === 'manage_snippets');
const SERVICES = 'https://services.leadconnectorhq.com';

// a small store behaving as the proven routes do; mode.noapply: the write answers 2xx and nothing changes
function fake(mode = {}) {
  const rows = [
    { _id: 'f1', name: 'Folder', isFolder: true },
    { _id: 's1', name: 'Hello', type: 'sms', template: { body: 'Hi', attachments: [] } },
    { _id: 's2', name: 'Twin', type: 'sms', template: { body: 'a' } },
    { _id: 's3', name: 'Twin', type: 'sms', template: { body: 'b' } },
  ];
  const writes = [];
  const deps = { state: {}, sleep: async () => {}, makeGw: () => ({ call: async (method, path, body, opts) => {
    assert.equal(opts?.base, SERVICES);
    if (method === 'GET') return mode.listFails ? { ok: false, status: 500, json: {} } : { ok: true, status: 200, json: { snippets: structuredClone(rows) } };
    writes.push({ method, path, body });
    if (mode.noapply) return { ok: true, status: 200, json: { snippet: { id: 'n1' } } };
    if (method === 'POST' && path === '/snippets/LOC1') { rows.push({ _id: 'n1', ...body }); return { ok: true, status: 201, json: { snippet: { id: 'n1' } } }; }
    if (method === 'POST') { for (const r of rows) if (body.snippetIds.includes(r._id)) r.parentId = body.parentId; return { ok: true, status: 201, json: { success: true } }; }
    const id = path.split('/').pop(); const i = rows.findIndex((r) => r._id === id);
    if (method === 'PUT') Object.assign(rows[i], body); else rows.splice(i, 1);
    return { ok: true, status: 200, json: { success: true } };
  } }) };
  return { deps, writes, rows };
}
const run = (args, f) => tool.handler({ locationId: 'LOC1', ...args }, f.deps);

test('list returns snippets and folders, and nothing is written', async () => {
  const f = fake(); const res = await run({ action: 'list' }, f);
  assert.equal(res.ok, true); assert.equal(res.data.snippets.length, 3); assert.deepEqual(res.data.folders, [{ id: 'f1', name: 'Folder' }]);
  assert.equal(f.writes.length, 0);
});

test('every write previews without confirm and sends nothing', async () => {
  for (const a of [{ action: 'create', name: 'N', body: 'x' }, { action: 'create_folder', name: 'F2' }, { action: 'update', id: 's1', expectedName: 'Hello', body: 'y' }, { action: 'move', id: 's1', expectedName: 'Hello', folderId: 'f1' }, { action: 'delete', id: 's1', expectedName: 'Hello' }]) {
    const f = fake(); const res = await run(a, f);
    assert.equal(res.ok, true, a.action); assert.equal(res.data.preview, true); assert.equal(f.writes.length, 0, a.action);
  }
});

test('create sends the proven text body and reads the new row back', async () => {
  const f = fake(); const res = await run({ action: 'create', name: 'N', body: 'x', confirm: true }, f);
  assert.deepEqual(f.writes, [{ method: 'POST', path: '/snippets/LOC1', body: { name: 'N', template: { body: 'x', attachments: [] }, useForLiveChat: false, urlAttachments: [], type: 'sms', isFolder: false, parentId: '' } }]);
  assert.equal(res.data.id, 'n1'); assert.equal(res.data.applied, true);
});

test('create e-mail needs a subject and html', async () => {
  const f = fake(); const res = await run({ action: 'create', type: 'email', name: 'N', body: 'x', confirm: true }, f);
  assert.equal(res.ok, false); assert.equal(f.writes.length, 0);
});

test('update keeps the stored template keys, changes only what was asked, and reads it back', async () => {
  const f = fake(); const res = await run({ action: 'update', id: 's1', expectedName: 'Hello', body: 'y', confirm: true }, f);
  assert.deepEqual(f.writes[0].body, { name: 'Hello', template: { body: 'y', attachments: [] }, useForLiveChat: false, urlAttachments: [] });
  assert.equal(res.data.applied, true);
});

test('a 2xx that changed nothing is reported as not applied', async () => {
  for (const a of [{ action: 'update', id: 's1', expectedName: 'Hello', body: 'y' }, { action: 'delete', id: 's1', expectedName: 'Hello' }, { action: 'move', id: 's1', expectedName: 'Hello', folderId: 'f1' }]) {
    const res = await run({ ...a, confirm: true }, fake({ noapply: true }));
    assert.equal(res.data.applied, false, a.action);
  }
});

test('a wrong name, an unknown id or a doubled name refuses a delete before any write', async () => {
  for (const a of [{ id: 's1', expectedName: 'Other' }, { id: 'zz', expectedName: 'Hello' }, { id: 's2', expectedName: 'Twin' }]) {
    const f = fake(); const res = await run({ action: 'delete', confirm: true, ...a }, f);
    assert.equal(res.ok, false); assert.equal(f.writes.length, 0);
  }
});

test('an unreadable list stops every action before any write', async () => {
  const f = fake({ listFails: true }); const res = await run({ action: 'delete', id: 's1', expectedName: 'Hello', confirm: true }, f);
  assert.equal(res.ok, false); assert.equal(f.writes.length, 0);
});

test('move refuses a folder that is not listed', async () => {
  const f = fake(); const res = await run({ action: 'move', id: 's1', expectedName: 'Hello', folderId: 'nope', confirm: true }, f);
  assert.equal(res.ok, false); assert.equal(f.writes.length, 0);
});
