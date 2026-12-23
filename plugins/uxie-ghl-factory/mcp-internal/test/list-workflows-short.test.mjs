// bl-1565: in real use 14 of 61 list_workflows answers were too long for the client. The default answer is a short page;
// details:true gives the answer that the tool gave before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { TOKENS } from './helpers/tokens.mjs';
import { hideSent } from '../core/sent-tokens.mjs';
import { registerTools } from '../core/tools.mjs';
import { createHash } from 'node:crypto';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { shortRoster } from '../core/workflow-search.mjs';

const tool = TOOLS.find((t) => t.name === 'list_workflows');
const row = (n, more = {}) => ({ _id: `w${String(n).padStart(3, '0')}`, name: `Flow ${String(n).padStart(3, '0')}`, status: n % 2 ? 'draft' : 'published',
  parentId: n % 3 ? null : 'F1', updatedAt: `2026-10-${String((n % 28) + 1).padStart(2, '0')}T00:00:00Z`, createdAt: '2026-09-01T00:00:00Z',
  version: 7, updatedBy: 'U1', permissionMeta: { a: 'x'.repeat(300) }, ...more });
const walk = (rows, more = {}) => ({ appliedQueries: [{ limit: '100' }], boundLocationId: 'L', capabilityVersion: '1', complete: true, envelopeShape: { rowsKeys: ['rows'] },
  pagination: { pages: 1 }, reportedTotal: rows.length, sourceRoutes: [{ status: 200 }], terminalReason: 'unique_count_equals_reported_total', totalHistory: [rows.length],
  truncated: false, uniqueCount: rows.length, warnings: [], workflows: rows, partialWorkflows: null, ...more });
const list = async (result, args = {}) => {
  const res = await tool.handler(tool.inputSchema.parse({ locationId: 'L', ...args }),
    { state: {}, makeGw: () => ({ rail: 'jwt', call: async () => ({ ok: true, json: {} }) }), listWorkflowsComplete: async () => structuredClone(result) });
  assert.equal(res.ok, true, res.detail);
  return res.data;
};
const many = Array.from({ length: 250 }, (_, i) => row(i + 1));

test('the default answer has only id, name, status and folder for each workflow', async () => {
  const data = await list(walk([row(1), row(3)]));
  assert.deepEqual(data, { complete: true, total: 2, reportedTotal: 2, nextCursor: null, workflows: [
    { id: 'w001', name: 'Flow 001', status: 'draft', parentId: null },
    { id: 'w003', name: 'Flow 003', status: 'draft', parentId: 'F1' },
  ] });
});

test('a long list comes in pages of 100: the total is exact, and the answer says which rows are not in it', async () => {
  const first = await list(walk(many));
  assert.equal(first.workflows.length, 100);
  assert.equal(first.total, 250);
  assert.match(first.more, /150/); assert.match(first.more, /If the list changes between two pages, a row can repeat or be missing\.$/);
  assert.ok(JSON.stringify(first).length < 20_000, `${JSON.stringify(first).length} characters`);
  const second = await list(walk(many), { cursor: first.nextCursor });
  const last = await list(walk(many), { cursor: second.nextCursor });
  assert.equal(last.nextCursor, null);
  assert.equal(last.more, undefined);
  assert.deepEqual([...first.workflows, ...second.workflows, ...last.workflows].map((w) => w.id), many.map((w) => w._id));
});

test('the cursor alone goes on with the same list: every filter is in it, also the two that HighLevel applies', async () => {
  const all = Array.from({ length: 350 }, (_, i) => row(i + 1)); const asked = [];
  // HighLevel filters by status and by search; the rest is done here.
  const page = async (args) => {
    const res = await tool.handler(tool.inputSchema.parse({ locationId: 'L', ...args }), { state: {}, makeGw: () => ({ rail: 'jwt', call: async () => ({ ok: true, json: {} }) }), listWorkflowsComplete: async ({ input }) => {
      asked.push(input); return walk(all.filter((w) => (!input.status || w.status === input.status) && (!input.search || w.name.includes(input.search)))); } });
    assert.equal(res.ok, true, res.detail); return res.data;
  };
  for (const filters of [{ status: 'published' }, { search: 'Flow 1' }, { status: 'draft', search: 'Flow 2', folderId: 'root' }, { statuses: ['published'], updatedAfter: '2026-10-05T00:00:00Z', sort: { field: 'updatedAt', direction: 'desc' } }, { ids: all.slice(0, 7).map((w) => w._id) }]) {
    const seen = []; let next = await page({ ...filters, limit: 20 });
    const whole = await page({ ...filters, limit: 1000 });
    for (;;) { seen.push(...next.workflows); if (!next.nextCursor) break; assert.equal(next.total, whole.total); next = await page({ cursor: next.nextCursor, limit: 20 }); assert.equal(next.changed, undefined); }
    assert.deepEqual(seen, whole.workflows, JSON.stringify(filters)); assert.equal(seen.length, whole.total);
  }
  assert.ok(asked.every((input) => !('cursor' in input) && !('folderId' in input)));
});

test('a cursor next to another filter or another account is refused; next to the same filter it is fine', async () => {
  const run = (args) => tool.handler({ locationId: 'L', ...args }, { state: {}, makeGw: () => ({ rail: 'jwt', call: async () => ({ ok: true, json: {} }) }), listWorkflowsComplete: async () => walk(many) });
  const { nextCursor } = (await run({ status: 'published', sort: { field: 'name' } })).data;
  for (const other of [{ status: 'draft' }, { search: 'x' }, { folderId: 'F1' }, { sort: { field: 'updatedAt' } }, { ids: ['w001'] }]) {
    const r = await run({ ...other, cursor: nextCursor });
    assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(other)); assert.match(r.detail, /cursor/); assert.match(r.detail, new RegExp(Object.keys(other)[0])); assert.match(r.remediation, /cursor/);
  }
  assert.equal((await run({ status: 'published', sort: { field: 'name' }, cursor: nextCursor })).ok, true);
  for (const cursor of ['o100.abcdef012345', 'next', 'o=x&n=1', `${nextCursor}&other=1`]) assert.match((await run({ cursor })).detail, /not one that this tool gave/, cursor);
});

test('rows that were added, removed or moved between two pages: the answer says so', async () => {
  const first = await list(walk(many));
  for (const [now, why] of [[many.slice(1), /250.*249/], [[row(0), ...many], /250.*251/], [[row(0), ...many.slice(1)].filter((w) => w._id !== 'w050').concat(row(251)), /order/]]) {
    const next = await list(walk(now), { cursor: first.nextCursor });
    assert.match(next.changed, why); assert.match(next.changed, /missing or appear twice.*without a cursor/);
    if (next.nextCursor) assert.ok((await list(walk(now), { cursor: next.nextCursor })).changed || /order/.test(String(why)), 'the pages after it say so too');
  }
  assert.equal((await list(walk(many), { cursor: first.nextCursor })).changed, undefined);
});

test('a long list of ids is not put into the cursor: send the ids again', async () => {
  const ids = Array.from({ length: 200 }, (_, i) => many[i]._id.padEnd(36, 'x')); const rows = many.slice(0, 200).map((w, i) => ({ ...w, _id: ids[i] }));
  const first = await list(walk(rows), { ids, limit: 50 });
  assert.ok(first.nextCursor.length < 600, String(first.nextCursor.length)); assert.match(first.more, /and the same ids/);
  assert.equal((await list(walk(rows), { ids, limit: 50, cursor: first.nextCursor })).workflows[0].id, ids[50]);
  const deps = { state: {}, makeGw: () => ({ rail: 'jwt', call: async () => ({ ok: true, json: {} }) }), listWorkflowsComplete: async () => walk(rows) };
  const [x, y, ...rest] = ids;
  for (const wrong of [{}, { ids: ids.slice(1) }, { ids: [y, x, ...rest] }, { ids: ids.slice(1), status: 'draft' }, { ids, status: 'draft' }]) {
    const r = await tool.handler({ locationId: 'L', ...wrong, cursor: first.nextCursor }, deps);
    assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, 'status' in wrong && wrong.ids === ids ? /status/ : /ids/);
    assert.match(r.remediation, /^Send the cursor with the same ids in the same order, and no other filter/, 'the advice must work');
  }
  assert.match(first.more, /the same ids in the same order/);
});

test('a search word that holds a token is not in the cursor: the same search again gives the next page', async () => {
  const token = TOKENS['pit-']; const deps = { state: {}, makeGw: () => ({ rail: 'jwt', call: async () => ({ ok: true, json: {} }) }), listWorkflowsComplete: async ({ input }) => walk(input.search ? many.slice(0, 150) : many) };
  const go = (args) => tool.handler({ locationId: 'L', limit: 60, ...args }, deps);
  const search = `flow ${token}`;
  const first = (await go({ search, status: 'draft' })).data;
  assert.ok(first.nextCursor && !decodeURIComponent(first.nextCursor).includes(token) && hideSent(first.nextCursor, { search }) === first.nextCursor, 'what is taken out of an answer does not touch the cursor');
  assert.match(first.more, /and the same search\./);
  const second = (await go({ search, cursor: first.nextCursor })).data;
  assert.equal(second.total, 150); assert.equal(second.workflows[0].id, many[60]._id); assert.equal((await go({ search, cursor: second.nextCursor })).data.nextCursor, null);
  for (const wrong of [{}, { search: 'flow' }, { search: `${search}x` }, { search, status: 'published' }]) {
    const r = await go({ ...wrong, cursor: first.nextCursor });
    assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(wrong)); assert.match(r.detail, wrong.status ? /status/ : /search/); assert.match(r.remediation, /^Send the cursor with the same search, and no other filter/);
  }
  assert.equal(new URLSearchParams((await go({ search: 'flow' })).data.nextCursor).get('search'), '"flow"', 'a plain word stays in the cursor');
});

test('the account never comes from a cursor: a hand-made cursor cannot switch it, and the call must name it', async () => {
  const sum = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex').slice(0, 16);
  const [mine, other] = ['A'.repeat(20), 'B'.repeat(20)]; const calls = [];
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerTools(server, { state: { allowedLocations: new Set([mine]) }, makeGw: ({ loc }) => ({ rail: 'jwt', call: async (_, path) => { calls.push(loc); return { ok: true, json: {}, path }; } }), listWorkflowsComplete: async ({ input }) => { calls.push(input.locationId); return walk(many); } });
  const client = new Client({ name: 'test-client', version: '0.0.0' }); const [x, y] = InMemoryTransport.createLinkedPair();
  await server.connect(y); await client.connect(x);
  const ask = async (args) => { const { isError, content } = await client.callTool({ name: 'list_workflows', arguments: args }); return isError ? { code: 'SDK', detail: content[0].text } : JSON.parse(content[0].text); };
  const cursor = (...pairs) => String(new URLSearchParams([['o', '0'], ['n', '0'], ['a', ''], ...pairs])); const B = JSON.stringify(other);
  const attacks = [cursor(['locationId', B]), cursor(['sum.locationId', sum(mine)], ['locationId', B]), cursor(['at', sum(mine)], ['locationId', B]), cursor(['at', sum(other)]), cursor(['at', sum(mine)], ['at', sum(other)]), cursor(['at', sum(other)], ['at', sum(mine)], ['locationId', B]), cursor(), cursor(['at', B]),
    cursor(['at', sum(mine)], ['sum.search', sum('x')], ['search', '"y"']), cursor(['at', sum(mine)], ['search', '"x"'], ['search', '"y"'])];
  for (const text of attacks) for (const args of [{ locationId: mine }, { locationId: mine, search: 'x' }, {}, { locationId: other }]) {
    const r = await ask({ ...args, cursor: text });
    assert.notEqual(r.ok, true, `${JSON.stringify(args)} ${text}: ${JSON.stringify(r).slice(0, 300)}`);
  }
  assert.deepEqual(calls, [], 'no request was made');
  const first = await ask({ locationId: mine });
  assert.ok(!first.data.nextCursor.includes(mine), 'the cursor holds only a sum of the account');
  assert.equal((await ask({ locationId: mine, cursor: first.data.nextCursor })).data.workflows[0].id, 'w101'); assert.deepEqual([...new Set(calls)], [mine]);
  const elsewhere = await tool.handler({ locationId: other, cursor: first.data.nextCursor }, { state: {}, makeGw: () => { throw new Error('a request'); } });
  assert.match(elsewhere.detail, /another account/); assert.match(elsewhere.remediation, /locationId/);
  assert.match((await tool.handler({ cursor: first.data.nextCursor }, { state: {}, makeGw: () => { throw new Error('a request'); } })).detail, /account/);
  await client.close();
});

test('the account limit is checked again on the arguments after the cursor was opened', async () => {
  const r = await tool.handler({ locationId: 'B'.repeat(20) }, { state: { allowedLocations: new Set(['A'.repeat(20)]) }, makeGw: () => { throw new Error('a request'); } });
  assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r).slice(0, 300));
});

test('limit sets the size of a page', async () => {
  assert.equal((await list(walk(many), { limit: 5 })).workflows.length, 5);
  assert.equal((await list(walk(many), { limit: 250 })).nextCursor, null);
});

test('details:true gives the answer as it was before: full rows, all of them, and the record of the walk', async () => {
  assert.deepEqual(await list(walk(many), { details: true }), walk(many));
  const searched = await list(walk(many), { details: true, folderId: 'F1', limit: 2 });
  assert.equal(searched.workflows.length, 2);
  assert.deepEqual(searched.workflows[0], row(3));
  assert.equal(searched.total, 83);
  assert.deepEqual(searched.search, { folderId: 'F1', limit: 2 });
  assert.equal(searched.terminalReason, 'unique_count_equals_reported_total');
});

test('a filter gives its own total next to the total of the walk', async () => {
  const data = await list(walk(many), { folderId: 'F1', limit: 2 });
  assert.equal(data.total, 83);
  assert.equal(data.reportedTotal, 250);
});

test('a row shows the time that the caller sorted or filtered by', async () => {
  const sorted = await list(walk([row(1), row(2)]), { sort: { field: 'updatedAt', direction: 'desc' } });
  assert.deepEqual(sorted.workflows.map((w) => w.updatedAt), [row(2).updatedAt, row(1).updatedAt]);
  assert.equal((await list(walk([row(1)]), { updatedAfter: '2026-10-01T00:00:00Z' })).workflows[0].updatedAt, row(1).updatedAt);
  assert.equal((await list(walk([row(1)]), { sort: { field: 'createdAt' } })).workflows[0].createdAt, row(1).createdAt);
  assert.equal('updatedAt' in (await list(walk([row(1)]), { sort: { field: 'name' } })).workflows[0], false);
});

test('a row keeps the type of a workflow that is not a standard one', async () => {
  const data = await list(walk([row(1, { workflowType: 'agent' }), row(2)]));
  assert.equal(data.workflows[0].workflowType, 'agent');
  assert.equal('workflowType' in data.workflows[1], false);
});

test('a walk that is not complete gives no list, says why, and keeps the rows that it read, short', async () => {
  const warnings = [{ code: 'PAGE_BUDGET_EXHAUSTED' }];
  const data = await list(walk(many, { complete: false, truncated: true, terminalReason: 'page_budget_exhausted', reportedTotal: 900, warnings, workflows: null, partialWorkflows: many }));
  assert.equal(data.complete, false);
  assert.equal(data.workflows, null);
  assert.equal(data.total, undefined);
  assert.equal(data.reportedTotal, 900);
  assert.equal(data.terminalReason, 'page_budget_exhausted');
  assert.deepEqual(data.warnings, warnings);
  assert.equal(data.partialCount, 250);
  assert.equal(data.partialWorkflows.length, 100);
  assert.deepEqual(Object.keys(data.partialWorkflows[0]), ['id', 'name', 'status', 'parentId']);
});

test('a walk that read nothing has null under both names, never an empty list', async () => {
  const data = await list(walk([], { complete: false, workflows: null, partialWorkflows: null, reportedTotal: null, warnings: [{ code: 'ROSTER_READ_FAILED' }] }));
  assert.equal(data.workflows, null);
  assert.equal(data.partialWorkflows, null);
});

test('a row without a name, a status or a folder says null, so that the caller sees the gap', () => {
  assert.deepEqual(shortRoster(walk([{ id: 'w1' }])).workflows, [{ id: 'w1', name: null, status: null, parentId: null }]);
});

test('the description names the short rows, the pages and details, and did not grow', () => {
  assert.match(tool.description, /details:true/);
  assert.match(tool.description, /nextCursor/);
  assert.ok(tool.description.length <= 868, `${tool.description.length} characters`);
});
