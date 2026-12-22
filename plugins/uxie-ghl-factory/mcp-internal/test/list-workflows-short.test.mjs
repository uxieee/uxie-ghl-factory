// bl-1565: in real use 14 of 61 list_workflows answers were too long for the client. The default answer is a short page;
// details:true gives the answer that the tool gave before.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../core/tools.mjs';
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
  assert.match(first.more, /150/);
  assert.ok(JSON.stringify(first).length < 20_000, `${JSON.stringify(first).length} characters`);
  const second = await list(walk(many), { cursor: first.nextCursor });
  const last = await list(walk(many), { cursor: second.nextCursor });
  assert.equal(last.nextCursor, null);
  assert.equal(last.more, undefined);
  assert.deepEqual([...first.workflows, ...second.workflows, ...last.workflows].map((w) => w.id), many.map((w) => w._id));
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
