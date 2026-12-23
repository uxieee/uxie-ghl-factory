// Sentences that an agent needed on client work and did not get. Each one stands in the answer that it reads at that moment, and only then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { unknownKeys, unknownKeysText } from '../core/strict-args.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name), yes = (json) => ({ ok: true, status: 200, json }), no = (status) => ({ ok: false, status, json: { message: 'no' } });
/** routes: [start of "METHOD path", answer or function]. */
async function run(name, args, routes) {
  const calls = [], call = async (method, path, body) => { const at = `${method} ${path}`; calls.push(at); const hit = routes.find(([start]) => at.startsWith(start)); return structuredClone(hit ? (typeof hit[1] === 'function' ? hit[1](path, body) : hit[1]) : yes({})); };
  return { r: await tool(name).handler({ locationId: 'LOC', ...args }, { state: { tokenFile: '/x' }, sleep: async () => {}, makeGw: () => ({ loc: 'LOC', uid: 'U', call }) }), calls };
}
const step = (id, type, attributes, more = {}) => ({ id, type, name: `Step ${id}`, attributes, ...more });

test('bl-1251: a copy that writes real custom values says it, in the preview and in the answer', async () => {
  const add = step('a', 'math_operation', { updateField: '{{custom_values.seats_left}}' }), set = step('b', 'update_custom_value', { custom_value_id: 'CV1', name: 'From Email' });
  const copy = (templates, confirm) => run('duplicate_workflow', { workflowId: 'w1', newName: 'Copy', confirm }, [['GET /workflow/LOC/trigger', yes([])], ['GET /workflow/LOC/', yes({ id: 'w1', name: 'W', status: 'draft', workflowData: { templates } })], ['POST ', yes({ id: 'w2' })]]).then(({ r }) => r);
  const words = '2 steps of the copy write real custom values: "Step a" ({{custom_values.seats_left}}), "Step b" (From Email). A test run of the copy changes them for everybody. Switch these steps off, or point them at a test value first.';
  assert.equal((await copy([add, set], false)).data.preview.realValues, words); const done = await copy([add, set], true); assert.equal(done.ok, true, JSON.stringify(done)); assert.equal(done.data.preview.realValues, words);
  assert.match((await copy([add], false)).data.preview.realValues, /^1 step of the copy writes real custom values: /);
  const blind = await run('duplicate_workflow', { workflowId: 'w1', newName: 'Copy' }, [['GET /workflow/LOC/trigger', yes([])], ['GET /workflow/LOC/', yes({ id: 'w1', name: 'W', status: 'draft' })]]); assert.equal(blind.r.data.preview.realValues, 'HighLevel sent no steps for this workflow, so nobody looked if the copy writes real custom values. Look at the copy before a test run.');
  for (const plain of [step('c', 'math_operation', { updateField: 'zZECmVUnJjF1' }), { ...add, advanceCanvasMeta: { isDisabled: true } }, step('d', 'sms', { body: '{{custom_values.x}}' })]) assert.equal('realValues' in (await copy([plain], false)).data.preview, false);
});

test('bl-1513: unpublish_workflows says what happens to the people in a wait, in its text, its preview and its answer', async () => {
  const words = /People in a wait: seen for time waits only\. At least 8 were held: when the wait ended, the log said paused_due_to_draft_mode, and no later step ran \(one was watched for 70 minutes\)\. 1 went on, in a scheduled pause: the next step ran on time\. So a message can still go out\. What a new publish does with them is not known\./;
  assert.match(tool('unpublish_workflows').description, words); let status = 'published';
  const routes = [['GET /workflow/LOC/w1', () => yes({ id: 'w1', name: 'W', status })], ['PUT ', () => { status = 'draft'; return yes({}); }]];
  assert.match((await run('unpublish_workflows', { workflowIds: ['w1'] }, routes)).r.data.preview.note, words); const { r } = await run('unpublish_workflows', { workflowIds: ['w1'], confirm: true }, routes); assert.equal(r.ok, true); assert.match(r.data.note, words);
});

test('bl-379: a workflowId given to find_workflows_using gets the call that answers the question', () => {
  const tried = (name, args) => unknownKeysText(unknownKeys(tool(name).inputSchema.shape ?? tool(name).inputSchema, args));
  const { detail, remediation } = tried('find_workflows_using', { locationId: 'LOC', workflowId: 'w1' }); assert.match(detail, /workflowId is not used here/);
  assert.match(remediation, /To find who adds people to a workflow or takes them out: types \["add_to_workflow", "remove_from_workflow"\], returns "steps"\. Then compare attributes\.workflow_id with your id \(remove_from_workflow holds a list\)\./);
  assert.doesNotMatch(tried('list_workflows', { locationId: 'LOC', workflowId: 'w1' }).remediation, /add_to_workflow/);
});

test('bl-462: a trigger of a workflow that is gone is named and not counted, and only when HighLevel answers 404 for the workflow', async () => {
  const row = (flow, id) => ({ docType: 'trigger', docKey: 'appointment', workflowJoinField: { parent: flow }, meta: { id, type: 'appointment', name: id } }), trigger = { id: 't1', type: 'appointment', name: 't1', active: true, conditions: [] };
  const routes = (gone, count = 1) => [['POST /workflows/es/search', (_, body) => yes(body.filters[0].operator === 'has_child' ? { count: 2, workflows: [{ id: 'w1', name: 'Here' }, { id: 'w9', name: 'Old' }] } : { count: 3, workflows: [row('w1', 't1'), row('w9', 't8'), row('w9', 't9')] })],
    ['GET /workflow/LOC/list', yes({ count, rows: [{ id: 'w1', name: 'Here', status: 'published' }] })], ['GET /workflow/LOC/trigger', yes([trigger])], ['GET /workflow/LOC/w9', gone]];
  const ask = { types: ['appointment'], kind: 'trigger' }, steps = (await run('find_workflows_using', { ...ask, returns: 'steps' }, routes(no(404)))).r.data;
  assert.equal(steps.gone, '2 triggers belong to workflows that no longer exist. They start nothing and are not counted.'); assert.equal(steps.count, 1); assert.deepEqual(steps.steps.map((s) => s.stepId), ['t1']);
  const flows = (await run('find_workflows_using', ask, routes(no(404)))).r.data; assert.equal(flows.gone, '1 workflow of the search index no longer exists. Its triggers start nothing and are not counted.'); assert.deepEqual(flows.workflows.map((w) => w.id), ['w1']);
  for (const [other, known] of [[no(403), false], [no(500), false], [yes({ id: 'w9', status: 'draft' }), true]]) { const r = (await run('find_workflows_using', { ...ask, returns: 'steps' }, routes(other))).r.data; assert.equal(r.count, 3, 'it stays when nobody knows'); assert.equal(r.gone, known ? undefined : 'It is not known if 1 workflow of these rows still exists: it is not in the list of workflows, and its own read failed. Its rows are counted.'); }
  const short = await run('find_workflows_using', { ...ask, returns: 'steps' }, routes(no(404), 5)); assert.ok(!short.calls.some((c) => c.includes('/w9')), 'the list was not read to its end'); assert.equal(short.r.data.gone, 'It is not known if 1 workflow of these rows still exists: the list of workflows was not read to its end. Its rows are counted.');
});

test('bl-1530: a plain Split asked for A/B numbers names the tool that has them', async () => {
  const ask = (type) => run('get_ab_test_stats', { workflowId: 'w1', stepId: 's1' }, [['GET /workflow/LOC/w1', yes({ workflowData: { templates: [step('s1', type, {})] } })]]).then(({ r }) => r);
  const r = await ask('workflow_split'); assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(r.remediation, 'This is a plain Split, not an A/B Test step. get_workflow_step_counts with groupBy ["stepId"] gives one row for each path, and one for each step inside it.');
  assert.equal((await ask('sms')).remediation, 'Use the step id of a workflow_ab_test step.'); assert.ok(tool('get_workflow_step_counts').inputSchema.shape?.groupBy ?? tool('get_workflow_step_counts').inputSchema.groupBy);
});

test('bl-1561: an email that HighLevel holds back because of the address is explained once', async () => {
  const bad = { _id: 'l1', type: 'email', status: 'error', contactId: 'C', meta: { status: 400, data: { canonicalCode: 'CONVERSATIONS_MSG_INVALID_EMAIL' } } }, logs = (rows, more) => run('get_workflow_logs', { workflowId: 'w1', ...more }, [['GET /workflows/logs/v2', yes({ logs: rows })]]).then(({ r }) => r.data);
  assert.equal((await logs([bad, { ...bad, _id: 'l2' }])).invalidEmail, '2 emails did not go out: HighLevel marked the address as invalid (validEmail is false on the contact). It sends no email to this person, and the later steps still run as if the email went out. A good address can be refused too. The setting is "Verify Email" in Settings, Business Profile.');
  assert.match((await logs([bad])).invalidEmail, /^1 email did not go out: /); assert.equal('invalidEmail' in await logs([{ _id: 'l1', type: 'email', status: 'success', meta: {} }, { _id: 'l3', type: 'email', status: 'error', meta: { data: { canonicalCode: 'OTHER' } } }]), false);
});

test('the trigger warnings: a list of triggers that cannot be read is named, in a check and in an edit', async () => {
  const flow = yes({ id: 'w1', name: 'W', status: 'draft', version: 1, workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Tag', next: null, parentKey: null, order: 0, attributes: { tags: ['a'] } }] } });
  for (const list of [no(500), yes({ message: 'x' })]) { const { r } = await run('check_workflow', { workflowId: 'w1' }, [['GET /workflow/LOC/trigger', list], ['GET /workflow/LOC/w1', flow]]); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.ok(r.data.lints.notEvaluable.includes('triggers: their list could not be read, so nobody looked at what they do in a real run'), JSON.stringify(r.data.lints.notEvaluable)); }
  const { r } = await run('check_workflow', { workflowId: 'w1' }, [['GET /workflow/LOC/trigger', yes([])], ['GET /workflow/LOC/w1', flow]]); assert.ok(!r.data.lints.notEvaluable.some((x) => /^triggers:/.test(x)));
  const edit = await run('edit_workflow', { workflowId: 'w1', confirm: false, ops: [{ op: 'modifyStep', stepId: 's1', stepPatch: { name: 'Tag 2' } }] }, [['GET /workflow/LOC/trigger', no(500)], ['GET /workflow/LOC/w1', yes({ ...flow.json, workflowData: { templates: [{ id: 's1', type: 'wait', name: 'Wait', next: null, parentKey: null, order: 0, attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' } } }] } })]]); assert.match(JSON.stringify(edit.r), /nobody looked at what the triggers do in a real run/);
});
