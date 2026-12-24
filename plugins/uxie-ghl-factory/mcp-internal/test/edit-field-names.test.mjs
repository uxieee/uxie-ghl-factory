// bl-1511: an edit stored the NAME of a custom field in a contact step, and the step wrote nothing in the run. A build stored the id.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tempDir } from './_tmp.mjs';
import { countingAccount, ask, names, KINDS } from './helpers/counting-account.mjs';

const FIELD = 'fieldBudget000000001';
async function workflow(steps = [], more = {}) {
  const account = countingAccount(more); const at = { tokenFile: join(tempDir('names-'), 'token.txt') };
  const { result: { data: { wid: workflowId } } } = await ask(account, 'build_workflow', { spec: KINDS['tag and wait'].spec }, at);
  const T = () => account.workflows.get(workflowId).workflowData.templates;
  const edit = (ops, args = {}) => ask(account, 'edit_workflow', { workflowId, ops, confirm: true, ...args }, at);
  for (const step of steps) assert.equal((await edit([{ op: 'appendStep', step }])).result.ok, true);
  return { edit, first: T()[0].id, step: (name) => T().find((t) => t.name === name) };
}
const set = (fields) => ({ type: 'update_contact_field', name: 'Set', attributes: { fields } });
const find = (fields) => ({ ref: 'fc', kind: 'find_contact', name: 'Find', find: { fields }, onFound: [], onNotFound: [] });
const lists = (asked) => names(asked).filter((x) => /^GET \/locations/.test(x));

test('appendStep with the name of a custom field stores its id, title and type, for one read of the list', async () => {
  const w = await workflow();
  const { result, asked } = await w.edit([{ op: 'appendStep', step: set([{ field: 'Budget', value: 5000 }, { field: 'city', value: 'Oslo' }]) }]);
  assert.equal(result.ok, true); assert.deepEqual(lists(asked), ['GET /locations/LOC/customFields/search']);
  assert.deepEqual(w.step('Set').attributes.fields, [{ field: FIELD, value: 5000, title: 'Budget', type: 'string', date: '' }, { field: 'city', value: 'Oslo', title: 'City', type: 'string', date: '' }]);
});

test('a Find Contact step and a change of a stored step get it too', async () => {
  const w = await workflow([set([{ field: 'city', value: 'Oslo' }]), find([{ field: 'Budget', value: 1 }])]); const row = (value) => [{ field: FIELD, value, title: 'Budget', type: 'string', date: '' }];
  assert.deepEqual(w.step('Find').attributes.fields, row(1));
  const { result } = await w.edit(['Find', 'Set'].map((n) => ({ op: 'modifyStep', stepId: w.step(n).id, attrPatch: { fields: [{ field: 'contact.budget', value: 2 }] } })));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300)); assert.deepEqual([w.step('Find').attributes.fields, w.step('Set').attributes.fields], [row(2), row(2)]);
});

test('a name that the account does not have stops the edit and is named; ignoreUnresolved still writes it', async () => {
  const w = await workflow(); const ops = [{ op: 'appendStep', step: set([{ field: 'Budgett', value: 1 }]) }];
  const { result, asked } = await w.edit(ops); assert.equal(result.code, 'UNRESOLVED_DEPS'); assert.match(result.detail, /update_contact_field\.field 'Budgett'/); assert.equal(asked.some((r) => r.method === 'PUT'), false);
  assert.equal((await w.edit(ops, { ignoreUnresolved: true })).result.ok, true);
});

test('the user of a task and the stage of a new branch are names that an edit resolves as well', async () => {
  const gate = { ref: 'ie', kind: 'if_else', name: 'Gate', branches: [{ ref: 'y', name: 'Yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'tags', conditionOperator: 'index-of-true', conditionValue: ['a'] }], then: [] }, { ref: 'n', name: 'No', else: true, then: [] }] };
  const w = await workflow([gate]);
  const { result } = await w.edit([{ op: 'insertAfter', afterId: w.first, step: { type: 'task-notification', name: 'Task', attributes: { title: 'x', body: 'y', dueDate: 1, assignedTo: 'Ada Example' } } }, { op: 'addBranch', containerId: w.step('Gate').id, name: 'Won', conditions: [{ conditionType: 'opportunities', stage: 'Won' }] }]);
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300)); assert.equal(w.step('Task').attributes.assignedTo, 'userAda0000000000001');
  assert.equal(w.step('Gate').attributes.branches.find((b) => b.name === 'Won').segments[0].conditions[0].conditionValue, 'stageWon00000000001');
});

test('an edit and a build stop at a name of two fields or two users, name both, and write nothing', async () => {
  const twice = { '/locations/LOC/customFields/search': { customFields: [{ id: 'oppRef00000000000001', name: 'Referral', fieldKey: 'opportunity.referral', dataType: 'TEXT', model: 'opportunity' }, { id: 'conRef00000000000001', name: 'Referral', fieldKey: 'contact.referral', dataType: 'TEXT', model: 'contact' }, { id: 'conRef00000000000002', name: 'Referral', fieldKey: 'contact.referral_2', dataType: 'TEXT', model: 'contact' }] },
    '/users/': { users: [{ id: 'userAda0000000000001', name: 'Ada Example', email: ['ada', 'example.com'].join('@') }, { id: 'userAda0000000000002', name: 'Ada Example', email: ['ada2', 'example.com'].join('@') }] } };
  const w = await workflow([], { lists: twice }); const { result, asked } = await w.edit([{ op: 'appendStep', step: set([{ field: 'Referral', value: 1 }]) }, { op: 'insertAfter', afterId: w.first, step: { type: 'assign_user', name: 'Owner', attributes: { user: 'Ada Example' } } }]);
  assert.equal(result.code, 'UNRESOLVED_DEPS'); assert.match(result.detail, /mean more than one thing/); assert.match(result.detail, /'Referral' \(2 have this name: contact\.referral; contact\.referral_2; write one of these\)/); assert.match(result.detail, /'Ada Example' \(2 have this name: ada\S+; ada2\S+;/); assert.equal(asked.some((r) => r.method === 'PUT'), false);
  assert.equal((await w.edit([{ op: 'appendStep', step: set([{ field: 'contact.referral_2', value: 1 }]) }])).result.ok, true); assert.equal(w.step('Set').attributes.fields[0].field, 'conRef00000000000002');
  const at = { tokenFile: join(tempDir('names-'), 'token.txt') }; const account = countingAccount({ lists: twice }); const built = await ask(account, 'build_workflow', { spec: { name: 'W', triggers: [], graph: [{ ref: 's', kind: 'action', ...set([{ field: 'Referral', value: 1 }]) }] } }, at);
  assert.equal(built.result.code, 'UNRESOLVED_DEPS'); assert.match(built.result.detail, /Referral \(update_contact_field\.field\) \(2 have this name: contact\.referral; contact\.referral_2; write one of these\)\.$/); assert.match(built.result.remediation, /^Write the id of the one that you mean/); assert.equal(account.workflows.size, 0);
});

test('bl-1590: a published workflow and a draft with one name: a build and an edit stop, list both and choose none; the id goes through', async () => {
  const twice = { '/workflow/LOC/list': { count: 3, rows: [{ _id: 'workflowDraft0000001', name: 'Welcome', type: 'workflow', status: 'draft', parentId: 'folderOld00000000001', updatedAt: '2026-11-02T10:00:00.000Z' }, { _id: 'workflowLive00000001', name: 'Welcome', type: 'workflow', status: 'published', updatedAt: '2026-12-01T10:00:00.000Z' }, { _id: 'folderOld00000000001', name: 'Old', type: 'directory' }] } };
  const add = (attributes) => ({ type: 'add_to_workflow', name: 'Go on', attributes }); const both = /\(2 have this name, published ones first: workflowLive00000001 \(published, changed 2026-12-01\); workflowDraft0000001 \(draft, folder "Old", changed 2026-11-02\); write one of these ids\)/;
  const w = await workflow([], { lists: twice }); const { result, asked } = await w.edit([{ op: 'appendStep', step: add({ workflow: 'Welcome' }) }]); assert.equal(result.code, 'UNRESOLVED_DEPS'); assert.match(result.detail, both); assert.equal(asked.some((r) => r.method === 'PUT'), false);
  assert.equal((await w.edit([{ op: 'appendStep', step: add({ workflow: 'workflowDraft0000001' }) }])).result.ok, true); assert.equal(w.step('Go on').attributes.workflow_id, 'workflowDraft0000001');
  const account = countingAccount({ lists: twice }); const built = await ask(account, 'build_workflow', { spec: { name: 'W', triggers: [], graph: [{ ref: 's', kind: 'action', ...add({ workflow: 'Welcome' }) }] } }, { tokenFile: join(tempDir('names-'), 'token.txt') }); assert.equal(built.result.code, 'UNRESOLVED_DEPS'); assert.match(built.result.detail, both); assert.equal(account.workflows.size, 0);
});
