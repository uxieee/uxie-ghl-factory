// Where two parts meet that were built apart: each of them has its own tests, and none of those looks at the other part. The calls go
// through the registered server, so the arguments are read, the answers are cleaned, and every check stands where it stands for an agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerTools } from '../core/tools.mjs';
import { TOOLS, noisy } from './helpers/tools.mjs';
import { OLD_PATHS, funnels, workflows } from './helpers/public-fakes.mjs';
import { TOKENS } from './helpers/tokens.mjs';
import { hasToken } from '../core/sent-tokens.mjs';
import { accountArguments } from '../core/location-binding.mjs';
import { REDACTED } from '../core/errors.mjs';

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

// ── the account limit and the mark of a hidden secret see the arguments in their final form ──
const OURS = 'ourAccount'.padEnd(20, '1'), THEIRS = 'theirAccount'.padEnd(20, '2');
/** The answer to a call on a server that is bound to one account, and how many gateways the call asked for. */
async function bound(name, args) {
  let tool, gateways = 0;
  registerTools({ registerTool: (n, { inputSchema }, run) => { if (n === name) tool = { inputSchema, run }; } }, { state: { tokenFile: null, allowedLocations: new Set([OURS]) }, makeGw: () => { gateways += 1; throw new Error('no request is expected'); } });
  const parsed = tool.inputSchema.safeParse(args);
  return { gateways: () => gateways, r: parsed.success ? JSON.parse((await tool.run(parsed.data)).content[0].text) : { ok: false, code: 'SCHEMA' } };
}
test('lenient inputs and the account limit: a foreign account is refused in every form that is read as the argument, before any request', async () => {
  const more = { push_snapshot: { snapshotId: 's', assets: { workflows: ['a'] }, confirm: true }, check_snapshot_conflicts: { snapshotId: 's', assets: { workflows: ['a'] } }, copy_workflow_to_location: { workflowId: 'w', confirm: true }, get_snapshot_loads: { what: 'by_location' } };
  const found = TOOLS.flatMap((t) => accountArguments(t).filter((at) => at.join() !== 'locationId').map((at) => [t.name, at])); assert.deepEqual(found.map(([n]) => n).sort(), Object.keys(more).sort(), 'a new tool with such an argument needs a case here');
  const refused = async (name, args) => { const { r, gateways } = await bound(name, args); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${name} ${JSON.stringify(args)}: ${JSON.stringify(r).slice(0, 300)}`); assert.equal(gateways(), 0); };
  for (const [name, [key]] of found) {
    const forms = [THEIRS, [THEIRS], ...(/s$/.test(key) ? [JSON.stringify([OURS, THEIRS]), [OURS, THEIRS]] : [])];
    for (const form of forms) for (const k of [key, key.toLowerCase(), key.replace(/[A-Z]/g, (c) => `_${c}`)]) await refused(name, { locationId: OURS, ...more[name], [k]: form });
  }
  for (const k of ['locationId', 'LocationID', 'location_id']) for (const form of [THEIRS, [THEIRS]]) await refused('list_workflows', { [k]: form });
  const step = { op: 'appendStep', step: { type: 'copy_contact', name: 'x', attributes: { newLocations: [{ value: THEIRS, label: 'x' }] } } };
  for (const ops of [[step], step, JSON.stringify([step]), [JSON.stringify(step)]]) await refused('edit_workflow', { locationId: OURS, workflowId: 'w', ops, confirm: true });
  for (const body of [{ locationId: THEIRS }, JSON.stringify({ locationId: THEIRS })]) await refused('raw_request', { locationId: OURS, method: 'post', path: '/calendars/', body });
});
test('lenient inputs and the mark: a list or an object that came as a text is refused at its place in the final form, before any request', async () => {
  const cases = [['set_agent_deployment', { agentId: 'a', channel: 'SMS', enabled: true, excludeTags: JSON.stringify(['vip', REDACTED]) }, 'excludeTags[1]'], ['edit_funnel', { funnelId: 'f', op: 'add-header', header: JSON.stringify({ key: 'Authorization', value: '[redacted]' }) }, 'header.value'],
    ['edit_workflow', { workflowId: 'w', ops: JSON.stringify([{ op: 'addTrigger', trigger: { type: 'x', name: REDACTED } }]) }, 'ops[0].trigger.name']];
  for (const [name, args, place] of cases) for (const confirm of [undefined, true]) { const { r, gateways } = await bound(name, { locationId: OURS, ...args, ...(confirm ? { confirm } : {}) }); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r).slice(0, 300)); assert.ok(r.detail.includes(` in ${place} is a mark`), r.detail); assert.equal(gateways(), 0); }
});
test('the cursor of list_workflows carries no account: one that names an account in any way is not ours, and the limit counts for the call', async () => {
  for (const cursor of [`o=100&n=200&locationId=${THEIRS}`, `o=100&locationIds=${THEIRS}`, `o=100&l=${THEIRS}`]) { const { r, gateways } = await bound('list_workflows', { locationId: OURS, cursor }); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r)); assert.ok(gateways() <= 1, 'the tool asks nothing; the server may ask which accounts this login reaches (core/foreign-accounts.mjs)'); assert.ok(!JSON.stringify(r).includes(THEIRS)); }
  const { r } = await bound('list_workflows', { LocationID: THEIRS, cursor: 'o=100' }); assert.equal(r.code, 'LOCATION_FORBIDDEN');
});

test('a token that is hidden because the call sent it: the answer says so, its text is refused in a write, and a read gives the whole text', async () => {
  const token = TOKENS['pit-']; const value = `the key is ${token}, keep it`; const rows = [{ id: 'v'.repeat(20), name: 'TEST-A', value: 'old' }];
  const a = { deps: { state: {}, rereadOptions: { tries: 3, delays: [0, 0, 0] }, sleep: async () => {} }, gw: { uid: 'U1', rail: 'ai', call: async (method, path, body) => { if (method === 'PUT') Object.assign(rows[0], body); return { ok: true, status: 200, json: structuredClone(method === 'GET' ? { customValues: rows } : { customValue: rows[0] }) }; } } };
  const save = (v) => ask(a, 'manage_custom_value', { action: 'update', id: rows[0].id, expectedName: 'TEST-A', value: v, confirm: true });
  const first = await save(value); assert.equal(first.ok, true, JSON.stringify(first).slice(0, 400)); assert.equal(rows[0].value, value);
  const copied = first.data.applied.value; assert.ok(copied.includes(REDACTED)); assert.match(first.hidden, /You sent it in this call.*read the text again/); assert.ok(!first.hidden.includes(REDACTED), 'the word itself is not taught');
  const second = await save(copied.replace('keep', 'hold')); assert.equal(second.code, 'VALIDATION_FAILED'); assert.match(second.detail, /is a mark/); assert.equal(rows[0].value, value, 'the token is still there');
  const read = await ask(a, 'raw_request', { method: 'GET', path: '/locations/LOC/customValues' }); const text = JSON.stringify(read); assert.ok(text.includes(token)); assert.equal('hidden' in read, false);
  const third = await save(value.replace('keep', 'hold')); assert.equal(third.ok, true); assert.equal(rows[0].value, value.replace('keep', 'hold')); assert.equal('hidden' in await save('no token'), false);
});

test('settings that are laid over the stored ones: over those of now, and not of the preview, with every list of the account read once', async () => {
  const a = workflows(); a.db.doc.window = { condition: 'when', start: '07:00', end: '20:00', days: [1, 2] }; const args = { workflowId: 'WID', ops: JSON.stringify([{ op: 'updateSettings', settings: { window: { start: '09:00' } } }]) };
  const p = await ask(a, 'edit_workflow', args); assert.equal(p.code, 'CONFIRM_REQUIRED', JSON.stringify(p).slice(0, 400)); Object.assign(a.db.doc, { window: { ...a.db.doc.window, end: '18:00' }, version: a.db.doc.version + 1 });
  const r = await ask(a, 'edit_workflow', { ...args, confirm: true, previewToken: p.data.preview.previewToken }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(a.doc().window, { condition: 'when', start: '09:00', end: '18:00', days: [1, 2] });
});

test('set_agent_deployment asks who is left out, and the call that it names is read as it is meant, also in small letters', async () => {
  const rows = []; const a = { deps: { state: {} }, gw: { uid: 'U1', call: async (method, path, body) => { if (method === 'POST') rows.push({ id: 'r1', ...body }); return { ok: true, status: 200, json: structuredClone(method === 'POST' ? { id: 'r1' } : rows) }; } } };
  const call = (more) => ask(a, 'set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: false, excludeTags: JSON.stringify(['do not contact, ever', 'customer']), confirm: true, ...more });
  const asked = await call({}); assert.equal(asked.code, 'VALIDATION_FAILED'); assert.match(asked.detail, /has 2 tags.*excludeTagsOperator:"OR"/); assert.equal(rows.length, 0);
  assert.equal((await call({ excludeTagsOperator: 'both' })).ok, false); assert.equal((await call({ excludeTagOperator: 'OR' })).code, 'VALIDATION_FAILED'); assert.equal(rows.length, 0);
  const r = await call({ excludeTagsOperator: 'or' }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual([rows[0].excludeTags, rows[0].excludeTagsOperator, rows[0].channel], [['do not contact, ever', 'customer'], 'OR', 'SMS']);
});
