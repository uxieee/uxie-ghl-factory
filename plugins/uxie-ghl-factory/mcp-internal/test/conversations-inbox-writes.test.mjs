import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConversationTools } from '../core/conversations-tools.mjs';
import { z } from 'zod';

const SERVICES = 'https://services.leadconnectorhq.com';
function setup({ stuck = false, listFails = false } = {}) {
  const calls = [];
  const views = [{ id: 'v1', name: 'Mine', filters: [], sortBy: 'last_message_date', sortDirection: 'desc' }];
  const drafts = [{ _id: 'd1', body: 'hello', channel: 'SMS', contactId: 'C1' }];
  const makeGw = () => ({ async call(method, path, body, opts) {
    assert.equal(opts.base, SERVICES);
    calls.push({ method, path, body });
    const url = path.split('?')[0];
    const okr = (json) => ({ ok: true, status: 200, json });
    if (method === 'GET' && listFails) return { ok: false, status: 500, json: {} };
    if (method === 'GET' && url.endsWith('/custom-views')) return okr(structuredClone(views));
    if (method === 'GET' && url.includes('/drafts/')) return okr({ drafts: structuredClone(drafts) });
    if (stuck) return okr({});
    if (url.endsWith('/custom-views')) { views.push({ id: 'v2', ...body }); return okr({ id: 'v2' }); }
    if (url.includes('/custom-views/')) { const i = views.findIndex((v) => v.id === url.split('/').pop()); if (method === 'PUT') Object.assign(views[i], body); else views.splice(i, 1); return okr({}); }
    if (url.endsWith('/drafts')) { drafts.push({ _id: 'd2', ...body }); return okr({ id: 'd2' }); }
    if (url.includes('/drafts/')) { drafts.splice(drafts.findIndex((d) => d._id === url.split('/').pop()), 1); return okr({}); }
    throw new Error(`unexpected ${method} ${url}`);
  } });
  const tools = makeConversationTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f() });
  const tool = tools.find((t) => t.name === 'manage_inbox_items');
  const run = (args) => tool.handler({ locationId: 'LOC1', confirm: false, ...args }, { state: {}, sleep: async () => {}, makeGw });
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { run, writes };
}

test('every write previews without confirm', async () => {
  const { run, writes } = setup();
  for (const a of [{ action: 'create_view', name: 'New' }, { action: 'update_view', id: 'v1', expectedName: 'Mine', name: 'B' }, { action: 'delete_view', id: 'v1', expectedName: 'Mine' },
    { action: 'save_draft', contactId: 'C1', body: 'x' }, { action: 'delete_draft', contactId: 'C1', id: 'd1' }]) {
    const r = await run(a); assert.equal(r.data.preview, true, a.action);
  }
  assert.equal(writes().length, 0);
});

test('create_view sends the app shape and reads it back', async () => {
  const { run, writes } = setup();
  const r = await run({ action: 'create_view', name: 'New', confirm: true });
  assert.deepEqual(writes()[0], { method: 'POST', path: '/conversations/filters/custom-views?locationId=LOC1', body: { name: 'New', filters: [], sortBy: 'last_message_date', sortDirection: 'desc' } });
  assert.equal(r.data.applied, true);
});

test('update_view keeps stored filters and order', async () => {
  const { run, writes } = setup();
  const r = await run({ action: 'update_view', id: 'v1', expectedName: 'Mine', name: 'B', confirm: true });
  assert.deepEqual(writes()[0].body, { name: 'B', filters: [], sortBy: 'last_message_date', sortDirection: 'desc' });
  assert.equal(r.data.applied, true);
});

test('delete_view refuses a wrong name', async () => {
  const { run, writes } = setup();
  const r = await run({ action: 'delete_view', id: 'v1', expectedName: 'Other', confirm: true });
  assert.equal(r.ok, false); assert.equal(writes().length, 0);
});

test('save_draft and delete_draft are read back from the contact list', async () => {
  const { run, writes } = setup();
  assert.equal((await run({ action: 'save_draft', contactId: 'C1', body: 'x', confirm: true })).data.applied, true);
  assert.deepEqual(writes()[0].body, { body: 'x', attachments: [], channel: 'SMS', contactId: 'C1', locationId: 'LOC1', mentions: [] });
  assert.equal((await run({ action: 'delete_draft', contactId: 'C1', id: 'd1', confirm: true })).data.applied, true);
  assert.equal(writes()[1].path, '/conversations/messages/drafts/d1');
});

test('delete_draft refuses a draft that contact does not hold', async () => {
  const { run, writes } = setup();
  const r = await run({ action: 'delete_draft', contactId: 'C1', id: 'zzz', confirm: true });
  assert.equal(r.ok, false); assert.equal(writes().length, 0);
});

test('update_view refuses a wrong name or an unknown id with no PUT', async () => {
  const { run, writes } = setup();
  for (const a of [{ id: 'v1', expectedName: 'Other' }, { id: 'zzz', expectedName: 'Mine' }]) {
    assert.equal((await run({ action: 'update_view', name: 'B', confirm: true, ...a })).ok, false);
  }
  assert.equal(writes().length, 0);
});

test('a 2xx that changed nothing is applied:false, and an unreadable list stops the write', async () => {
  const a = setup({ stuck: true });
  assert.equal((await a.run({ action: 'create_view', name: 'New', confirm: true })).data.applied, false);
  const b = setup({ listFails: true });
  assert.equal((await b.run({ action: 'delete_view', id: 'v1', expectedName: 'Mine', confirm: true })).ok, false);
  assert.equal(b.writes().length, 0);
});

function threads({ stuck = false, loc = 'LOC1' } = {}) {
  const calls = []; const db = { T1: { id: 'T1', locationId: loc }, T2: { id: 'T2', locationId: loc, starred: true } };
  const makeGw = () => ({ async call(method, path, body, opts) {
    assert.equal(opts.base, SERVICES); calls.push({ method, path, body });
    if (method === 'GET') { const t = db[path.split('/').pop()]; return t ? { ok: true, status: 200, json: structuredClone(t) } : { ok: false, status: 400, json: {} }; }
    assert.equal(path, '/conversations/bulk');
    if (!stuck) for (const id of body.conversationIds) db[id].starred = body.value;
    return { ok: true, status: 201, json: {} };
  } });
  const tool = makeConversationTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f() }).find((t) => t.name === 'manage_inbox_items');
  return { run: (a) => tool.handler({ locationId: 'LOC1', action: 'bulk_star', confirm: false, ...a }, { state: {}, sleep: async () => {}, makeGw }), writes: () => calls.filter((c) => c.method !== 'GET') };
}

test('bulk_star previews the threads and their current state without writing', async () => {
  const { run, writes } = threads();
  const r = await run({ conversationIds: ['T1', 'T2'], starred: true });
  assert.equal(r.data.preview, true); assert.deepEqual(r.data.targets, [{ id: 'T1', starred: false }, { id: 'T2', starred: true }]);
  assert.equal(writes().length, 0);
});

test('bulk_star sends the app shape for the named threads only and reads each back', async () => {
  const { run, writes } = threads();
  const r = await run({ conversationIds: ['T1', 'T2'], starred: false, confirm: true });
  assert.deepEqual(writes(), [{ method: 'POST', path: '/conversations/bulk', body: { locationId: 'LOC1', conversationIds: ['T1', 'T2'], action: 'starred', value: false, filter: 'selected' } }]);
  assert.equal(r.data.applied, true);
});

test('bulk_star reports applied false when the threads do not change', async () => {
  const { run } = threads({ stuck: true });
  assert.equal((await run({ conversationIds: ['T1'], starred: true, confirm: true })).data.applied, false);
});

test('bulk_star writes nothing for no ids, a missing flag, an unreadable thread, a bad id or another location', async () => {
  for (const [opts, a] of [[{}, { starred: true }], [{}, { conversationIds: [], starred: true }], [{}, { conversationIds: ['T1'] }], [{}, { conversationIds: ['T1', 'NOPE'], starred: true }], [{}, { conversationIds: ['a/b'], starred: true }], [{ loc: 'OTHER' }, { conversationIds: ['T1'], starred: true }]]) {
    const { run, writes } = threads(opts);
    const r = await run({ ...a, confirm: true });
    assert.equal(r.ok, false, JSON.stringify(a)); assert.equal(writes().length, 0);
  }
});
