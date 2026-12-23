// Where two parts meet that were built apart: each of them has its own tests, and none of those looks at the other part. The calls go
// through the registered server, so the arguments are read, the answers are cleaned, and every check stands where it stands for an agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerTools } from '../core/tools.mjs';
import { noisy } from './helpers/tools.mjs';
import { OLD_PATHS, funnels, workflows } from './helpers/public-fakes.mjs';
import { TOKENS } from './helpers/tokens.mjs';
import { hasToken } from '../core/sent-tokens.mjs';

/** One call as an agent makes it. Resolves to the text of the answer. */
async function call(a, name, args) {
  let tool;
  registerTools({ registerTool: (n, { inputSchema }, run) => { if (n === name) tool = { inputSchema, run }; } }, { ...a.deps, state: { ...a.deps.state, allowedLocations: new Set(['LOC']) }, makeGw: () => noisy(a.gw) });
  const parsed = tool.inputSchema.safeParse({ locationId: 'LOC', ...args });
  return parsed.success ? (await tool.run(parsed.data)).content[0].text : JSON.stringify({ ok: false, code: 'SCHEMA', detail: parsed.error.message });
}
const ask = async (...given) => JSON.parse(await call(...given));
const lists = (a, route) => a.calls.filter((c) => c.method === 'GET' && c.path.split('?')[0] === route).length;

test('lean reads and the public check: each account list is read once, and the status and the new tag are read again after the write', async () => {
  const a = workflows({ turns: 'published', fault: (q) => (q.method === 'POST' && q.path === '/locations/LOC/tags' ? { lost: true, stored: true } : undefined) });
  const r = await ask(a, 'edit_workflow', { workflowId: 'WID', confirm: true, ops: [{ op: 'appendStep', step: { type: 'add_contact_tag', name: 'New tag', attributes: { tags: ['fresh'] } } },
    { op: 'appendStep', step: { type: 'add_notes', name: 'n1', attributes: { html: '{{custom_values.brand}}' } } }, { op: 'appendStep', step: { type: 'add_notes', name: 'n2', attributes: { html: '{{custom_values.brand}}' } } }], skipMergeTagCheck: true });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.deepEqual(r.data.createdTags, ['fresh']); assert.equal(lists(a, '/locations/LOC/tags'), 2, 'before the write and after it');
  assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true); assert.equal(lists(a, '/workflow/LOC/WID'), 3, 'before the save, after it, and after the set-back');
  for (const list of ['/locations/LOC/customValues', '/locations/LOC/customFields/search', '/users/']) assert.ok(lists(a, list) <= 1, list);
});

test('strict inputs and the trigger lists: a text with a comma is a list of types for the index and for the lists of the workflows', async () => {
  const flows = { w1: [{ id: 't1', type: 'refund', name: 'A', active: true }], w2: [{ id: 't2', type: 'order_submission', name: 'B', active: false }, { id: 't3', type: 'form_submission', name: 'C', active: true }] };
  const asked = []; const a = { deps: { state: {} }, gw: { uid: 'U1', call: async (method, path, body) => {
    const { pathname, searchParams } = new URL(path, 'https://x.example'); if (body) asked.push(JSON.stringify(body)); const j = (json) => ({ ok: true, status: 200, json });
    return j(pathname === '/workflows/es/search' ? { count: 0, workflows: [] } : pathname === '/workflow/LOC/list' ? { count: 2, rows: Object.keys(flows).map((id) => ({ id, name: id, status: 'draft' })) } : { triggers: flows[searchParams.get('workflowId')] });
  } } };
  const r = await ask(a, 'find_workflows_using', { types: 'refund, order_submission', kind: 'Trigger', returns: 'steps' });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(r.data.steps.map((s) => s.stepId), ['t1', 't2']); assert.deepEqual(r.understood, { types: ['refund', 'order_submission'] }); assert.match(asked[0], /"refund".*"order_submission"/);
});

const NEW_STEP = { funnelId: 'F1', op: 'create-step', step: { name: 'X', url: 'x' }, confirm: true };
const VARIATION = { funnelId: 'F1', op: 'split-test', action: 'add-variation', stepId: 'S1', variationPath: '/b2', confirm: true };
test('strict inputs and leavePublic: "true" as a text counts, for each op that makes a page and for the action of a split test', async () => {
  const a = funnels(); assert.equal((await ask(a, 'edit_funnel', { ...NEW_STEP, leavePublic: 'true' })).ok, true); assert.deepEqual(a.open(), [...OLD_PATHS, '/x', '/x-page']);
  const b = funnels(); const r = await ask(b, 'edit_funnel', { ...VARIATION, leavePublic: 'TRUE' }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(b.open(), [...OLD_PATHS, '/sales', '/b2']);
});
test('strict inputs and leavePublic: a wrong name, a doubtful value and an op without a new page are refused before anything is sent', async () => {
  for (const [args, says] of [[{ ...NEW_STEP, leavePublik: true }, /leavePublic/], [{ ...NEW_STEP, leavePublic: 'yes' }, /leavePublic|boolean/], [{ funnelId: 'F1', op: 'publish-page', pageId: 'P1', leavePublic: true, confirm: true }, /leavePublic is not used by publish-page/],
    [{ funnelId: 'F1', op: 'split-test', action: 'start', stepId: 'S1', leavePublic: true, confirm: true }, /leavePublic is not used by split-test start/]]) {
    const a = funnels(); const r = await ask(a, 'edit_funnel', args); assert.equal(r.ok, false); assert.match(`${r.detail} ${r.remediation}`, says); assert.equal(a.calls.length, 0);
  }
});

test('a token that the call sent, and the checks after the write: they compare the real text, and the answer does not repeat it', async () => {
  for (const [shape, token] of Object.entries(TOKENS)) {
    const a = workflows({ turns: 'published' }); const content = `the key is ${token}`;
    const text = await call(a, 'edit_workflow', { workflowId: 'WID', ops: [{ op: 'deleteStep', stepId: 's2' }, { op: 'setWorkflowNote', content }], confirm: true }); const r = JSON.parse(text);
    if (r.code === 'VALIDATION_FAILED') { assert.equal(a.calls.length, 0, shape); continue; }
    assert.equal(r.ok, true, `${shape}: ${text.slice(0, 600)}`); assert.equal(a.doc().workflowNote.content, content); assert.equal(r.data.workflowNote.applied, true); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true); assert.ok(!text.includes(token), shape);
  }
});
test('a token in the path of a new page: the page is found, hidden and not called a second address, and the answer does not repeat the token', async () => {
  let judged = 0;      // the shapes that stay a token in small letters, as a path has them
  for (const [shape, token] of Object.entries(TOKENS)) {
    const url = token.toLowerCase(); if (!hasToken(url)) continue;
    const a = funnels(); const text = await call(a, 'edit_funnel', { ...NEW_STEP, step: { name: 'X', url } }); const r = JSON.parse(text);
    if (!r.ok) { assert.equal(a.calls.filter((c) => c.method !== 'GET').length, 0, `${shape}: ${text.slice(0, 400)}`); continue; }      // refused before the write: no page
    judged += 1; assert.deepEqual(a.open(), OLD_PATHS, shape); assert.equal(r.data.publicState.stray.length, 1); assert.match(r.data.publicState.note, /^Hidden/); assert.ok(!text.includes(url), text.slice(0, 700));
  }
  assert.ok(judged >= 5, `${judged} shapes`);
});
