// The search index misses triggers (bl-1515: a draft with a refund trigger, the index says 0; bl-1496: five workflows with switched-off
// reply triggers are not in the steps). The list of each workflow has them. The fake below is an account with workflows and triggers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOST_WORKFLOWS, joinRoster, readTriggerRoster, rosterWarning } from '../core/trigger-roster.mjs';

const trigger = (id, type, more = {}) => ({ id, type, name: `T ${id}`, active: true, deleted: false, conditions: [], ...more });
/** `flows`: [id, status, triggers]. `broken`: ids whose trigger list cannot be read. `shape`: how HighLevel wraps the list. */
function account(flows, { broken = {}, shape = (rows) => rows, count, page = 100, listFails = null } = {}) {
  const calls = []; let open = 0, most = 0;
  const gw = { call: async (method, path) => {
    calls.push({ method, path }); const u = new URL(path, 'https://x.example'); open += 1; most = Math.max(most, open); await null; open -= 1;
    if (u.pathname === '/workflow/ACC/list') {
      if (listFails && Number(u.searchParams.get('offset')) >= listFails.from) return { ok: false, status: listFails.status, json: null };
      const from = Number(u.searchParams.get('offset')), size = Math.min(page, Number(u.searchParams.get('limit')));
      return { ok: true, status: 200, json: { count: count === undefined ? flows.length : count, rows: flows.slice(from, from + size).map(([id, status]) => ({ id, name: `W ${id}`, status, type: 'workflow', parentId: null })) } };
    }
    const id = u.searchParams.get('workflowId'); if (broken[id] === 'throws') throw new Error('socket hang up'); if (broken[id]) return broken[id];
    return { ok: true, status: 200, json: shape(flows.find((f) => f[0] === id)[2]) };
  } };
  return { gw, calls, atOnce: () => most, lists: () => calls.filter((c) => c.path.includes('/trigger?')).length };
}
const read = (a, types, more) => readTriggerRoster({ gw: a.gw, account: 'ACC', types, ...more });
const many = (n) => Array.from({ length: n }, (_, i) => [`w${i}`, 'draft', [trigger(`t${i}`, 'refund')]]);

test('bl-1515: the index says 0, a draft holds a refund trigger → found, source "trigger list"', async () => {
  const a = account([['w1', 'published', [trigger('t1', 'contact_tag')]], ['w2', 'draft', [trigger('t2', 'refund', { active: false })]]]);
  const roster = await read(a, ['refund']); assert.equal(roster.complete, true); assert.equal(roster.workflows, 2);
  const flows = joinRoster({ returns: 'workflows', indexed: [], roster });
  assert.deepEqual(flows, [{ id: 'w2', name: 'W w2', status: 'draft', paused: null, folderId: null, source: 'trigger list', triggers: [{ id: 't2', name: 'T t2', type: 'refund', active: false, conditions: [] }] }]);
});
test('bl-1496: 5 workflows with inactive reply triggers appear in returns:steps', async () => {
  const flows = Array.from({ length: 21 }, (_, i) => [`w${i}`, 'published', [trigger(`t${i}`, 'customer_reply', { active: i < 16, conditions: [{ field: 'x' }] })]]);
  const roster = await read(account(flows), ['customer_reply']);
  const indexed = flows.slice(0, 16).map(([id, , [t]]) => ({ workflowId: id, stepId: t.id, type: t.type, docType: 'trigger', name: t.name, attributes: null }));
  const rows = joinRoster({ returns: 'steps', indexed, roster });
  assert.equal(rows.length, 21); assert.equal(rows.filter((r) => r.source === 'trigger list' && r.active === false).length, 5); assert.equal(rows.filter((r) => r.source === 'both').length, 16);
  assert.deepEqual(rows.at(-1), { workflowId: 'w20', stepId: 't20', type: 'customer_reply', docType: 'trigger', name: 'T t20', attributes: { conditions: [{ field: 'x' }] }, active: false, source: 'trigger list' });
});
test('the same trigger from both sources counts once, in both modes; what the index alone holds stays', async () => {
  const roster = await read(account([['w1', 'draft', [trigger('t1', 'refund'), trigger('t2', 'refund')]]]), ['refund']);
  const steps = joinRoster({ returns: 'steps', indexed: [{ workflowId: 'w1', stepId: 't1', type: 'refund' }, { workflowId: 'w9', stepId: 't9', type: 'refund' }], roster }); assert.equal(steps[0].active, true); assert.deepEqual(steps.map((r) => [r.stepId, r.source]), [['t1', 'both'], ['t9', 'search index'], ['t2', 'trigger list']]);
  const flows = joinRoster({ returns: 'workflows', indexed: [{ id: 'w1', name: 'W w1', status: 'draft', paused: true, folderId: 'f' }, { id: 'w9', name: 'Old' }], roster }); assert.deepEqual(flows.map((r) => [r.id, r.source, r.triggers?.length ?? null]), [['w1', 'both', 2], ['w9', 'search index', null]]); assert.equal(flows[0].paused, true);
});
test('rows of the index without an id are not taken for one', () => {
  const roster = { triggers: [] }; assert.equal(joinRoster({ returns: 'steps', indexed: [{ workflowId: null, stepId: null }, { workflowId: null, stepId: 's' }, { workflowId: 'w', stepId: null }, { workflowId: null, stepId: null }], roster }).length, 4); assert.equal(joinRoster({ returns: 'workflows', indexed: [{ id: null }, { id: null }], roster }).length, 2);
});
test('201 workflows → complete:false, with the number that was not read', async () => {
  assert.equal(MOST_WORKFLOWS, 200); const a = account(many(201)); const roster = await read(a, ['refund']);
  assert.equal(roster.complete, false); assert.equal(a.lists(), 200); assert.equal(roster.notRead, 1); assert.equal(roster.workflows, 201); assert.match(rosterWarning(roster), /1 of 201 workflows/);
  assert.equal(a.calls.length, 202, 'two pages of the list, and no third one');
  const few = account(many(5)); assert.equal((await read(few, ['refund'], { most: 3 })).notRead, 2); assert.equal(few.lists(), 3);
  const all = account(many(200)); assert.equal((await read(all, ['refund'])).complete, true); assert.equal(all.lists(), 200);
});
test('more than 200 workflows: the answer says how many are left and how to go on, and that call is complete', async () => {
  const { TOOLS } = await import('./helpers/tools.mjs'); const tool = TOOLS.find((t) => t.name === 'find_workflows_using');
  const ask = async (n, limit) => { const a = account(many(n)); const inner = a.gw.call; const call = (method, path, body) => (path === '/workflows/es/search' ? { ok: true, status: 200, json: { count: 0, workflows: [] } } : inner(method, path.replace('/ACC2/', '/ACC/'), body));
    return { a, r: await tool.handler({ locationId: 'ACC', types: ['refund'], kind: 'trigger', ...(limit ? { limit } : {}) }, { state: {}, makeGw: () => ({ call }) }) }; };
  const first = (await ask(330)).r.data; assert.deepEqual([first.complete, first.workflows, first.partialWorkflows.length, first.workflowsRead, first.workflowsNotRead], [false, null, 200, 200, 130]);
  assert.match(first.warnings[0].detail, /The triggers of 130 of 330 workflows were not read: one call reads 200\. .*To read all of them: the same call with limit: 330\./); assert.doesNotMatch(first.warnings[0].detail, /export_workflow/);
  const { a, r } = await ask(330, 330); assert.equal(r.data.complete, true); assert.equal(r.data.workflows.length, 330); assert.equal(a.lists(), 330); assert.deepEqual(r.data.warnings, []);
  const huge = (await ask(1205)).r.data.warnings[0].detail; assert.match(huge, /limit: 1000 reads the most that one call can, and 205 stay unread: read those with export_workflow\./);
  const most = await ask(1205, 5000); assert.equal(most.a.lists(), 1000); assert.equal(most.r.data.workflowsNotRead, 205); assert.match(most.r.data.warnings[0].detail, /one call reads 1000\. .*205 stay unread: read those with export_workflow\./); assert.doesNotMatch(most.r.data.warnings[0].detail, /limit: 1000 reads/);
  const small = await ask(3, 1); assert.equal(small.r.data.complete, true, 'a low limit is about the rows of the index, not about the workflows');
});
test('one read fails → complete:false, and the workflow is named', async () => {
  for (const [what, says] of [[{ ok: false, status: 503, json: null }, /503/], ['throws', /socket hang up/], [{ ok: true, status: 200, json: {} }, /no list/], [{ ok: true, status: 200, json: null }, /no list/]]) {
    const roster = await read(account(many(3), { broken: { w1: what } }), ['refund']); assert.equal(roster.complete, false); assert.equal(roster.notRead, 1); assert.deepEqual(roster.failed.map((f) => f.id), ['w1']); assert.match(roster.failed[0].why, says); assert.equal(roster.triggers.length, 2);
    assert.match(rosterWarning(roster), /1 of 3 workflows.*'W w1' \(w1\)/s);
  }
});
test('many reads fail: ten are named, the rest are counted', async () => {
  const broken = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`w${i}`, { ok: false, status: 503, json: null }])); const text = rosterWarning(await read(account(many(12), { broken }), ['refund']));
  assert.match(text, /12 of 12 workflows.*, and 2 more\./s); assert.equal(text.match(/HTTP 503/g).length, 10);
});
test('every way HighLevel wraps the list; a deleted trigger and another type do not count', async () => {
  const flows = [['w1', 'draft', [trigger('t1', 'refund'), trigger('t2', 'refund', { deleted: true }), trigger('t3', 'contact_tag')]], ['w2', 'draft', []]];
  for (const shape of [(rows) => rows, (rows) => ({ triggers: rows }), (rows) => ({ data: rows })]) { const roster = await read(account(flows, { shape }), ['refund', 'invoice']); assert.equal(roster.complete, true); assert.deepEqual(roster.triggers.map((t) => t.id), ['t1']); }
});
test('the workflow list is read to its end, with the workflows of an agent, and never more than a few reads at once', async () => {
  const a = account(many(130), { page: 50 }); const roster = await read(a, ['refund']); assert.equal(roster.triggers.length, 130); assert.equal(roster.complete, true); assert.equal(a.calls.length - a.lists(), 3, 'three pages of 50'); assert.ok(a.atOnce() <= 5, `${a.atOnce()} at once`);
  const q = new URL(a.calls[0].path, 'https://x.example').searchParams; assert.equal(q.get('includeObjectiveBuilder'), 'true'); assert.equal(q.get('includeCustomObjects'), 'true'); assert.equal(q.get('type'), 'workflow');
});
test('a list that is shorter than its own count, or has no count, or cannot be read: never complete', async () => {
  const short = await read(account(many(3), { count: 5 }), ['refund']); assert.equal(short.complete, false); assert.equal(short.notRead, 2); assert.equal(short.triggers.length, 3);
  const more = await read(account(many(3), { count: 1 }), ['refund']); assert.deepEqual([more.complete, more.notRead], [true, 0], 'every workflow of the list was read');
  const bare = account([...many(2), [undefined, 'draft', []]]), noId = await read(bare, ['refund']); assert.deepEqual([noId.complete, noId.notRead, bare.lists()], [false, 1, 2]);
  const none = await read(account(many(3), { count: null }), ['refund']); assert.equal(none.complete, false); assert.equal(none.notRead, null); assert.match(rosterWarning(none), /how many/);
  for (const from of [0, 100]) { const roster = await read(account(many(150), { listFails: { from, status: 503 } }), ['refund']); assert.equal(roster.complete, false); assert.equal(roster.triggers.length, from); assert.match(rosterWarning(roster), /503/); }
});
test('a complete roster has no warning', async () => { assert.equal(rosterWarning(await read(account(many(2)), ['refund'])), null); });
