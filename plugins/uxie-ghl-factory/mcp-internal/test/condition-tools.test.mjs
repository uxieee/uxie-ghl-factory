// The four tools that judge a stored workflow give the same code for the same bad condition (Task 12). Build and edit refuse
// inside the engine: engine/condition-check.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const doc = (sub) => [
  { id: 'm1', type: 'math_operation', name: 'Seats', stepIndex: 10, next: 'ie', parentKey: null, order: 0,
    attributes: { type: 'math_operation', selectField: 'contact.seats', selectFieldtype: 'numerical', updateField: 'contact.seats', updateFieldType: 'numerical', operators: [{ operator: 'add', value: 1 }] } },
  { id: 'ie', type: 'if_else', nodeType: 'condition-node', name: 'Seats left?', next: ['y', 'n'], parentKey: 'm1', order: 1, cat: 'conditions', attributes: { if: true, operator: 'and', conditionName: 'Condition',
    branches: [{ id: 'y', name: 'Yes', operator: 'and', segments: [{ __segmentId: 's', operator: 'and', conditions: [{ __conditionId: 'c', conditionType: 'math_operation', conditionSubType: sub, conditionOperator: '>', conditionValue: '0' }] }] }] } },
  { id: 'y', type: 'if_else', nodeType: 'branch-yes', name: 'Yes', parent: 'ie', parentKey: 'ie', order: 0, cat: 'conditions', sibling: ['n'], next: 't', attributes: { if: true } },
  { id: 'n', type: 'if_else', nodeType: 'branch-no', name: 'None', parent: 'ie', parentKey: 'ie', order: 1, cat: 'conditions', sibling: ['y'], attributes: { else: true } },
  { id: 't', type: 'add_contact_tag', name: 'Tag', parent: 'y', parentKey: 'y', order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] } },
];
function gateway(templates) {
  const writes = [];
  const body = { _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 7, workflowData: { templates } };
  return { writes, gw: { loc: 'LOC', uid: 'USER', call: async (method, path) => {
    if (method === 'PUT') writes.push(path);
    if (path.includes('/validate-workflows')) return { ok: true, status: 200, json: { valid: true, errors: [] } };
    if (path.includes('/validate-assets')) return { ok: true, status: 200, json: { errors: [], warnings: [] } };
    if (path.includes('/trigger')) return { ok: true, status: 200, json: { triggers: [] } };
    if (path.includes('/workflows-marketplace/')) return { ok: true, status: 200, json: { actions: [], triggers: [] } };
    if (path.startsWith('/workflow/LOC/WID')) return { ok: true, status: 200, json: structuredClone(body) };
    return { ok: true, status: 200, json: {} };
  } } };
}
const call = async (name, templates, extra = {}) => {
  const { gw, writes } = gateway(templates);
  return { r: await tool(name).handler({ locationId: 'LOC', workflowId: 'WID', ...extra }, { state: {}, makeGw: () => gw }), writes };
};

test('publish_workflow refuses a condition on a number no step has, and names the right one', async () => {
  const { r, writes } = await call('publish_workflow', doc('1.result'), { confirm: true });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^COND_OUTPUT_INDEX/);
  assert.match(r.detail, /"10\.result"/);
  assert.deepEqual(writes, []);
  // The op that repairs it comes with the refusal: exactly this step, exactly this condition.
  assert.deepEqual(r.data.repairOps, [{ op: 'modifyStep', stepId: 'ie', attrPatch: { branches: [{ id: 'y', segments: [{ __segmentId: 's', conditions: [{ __conditionId: 'c', conditionSubType: '10.result' }] }] }] } }]);
  const through = await call('publish_workflow', doc('1.result'), { skipConditionCheck: true });
  assert.equal(through.r.code, 'CONFIRM_REQUIRED', 'the way through reaches the preview');
  assert.equal((await call('publish_workflow', doc('10.result'))).r.code, 'CONFIRM_REQUIRED', 'control: the right number');
});

test('repair_workflow refuses it, also when the repair is about another step', async () => {
  const templates = doc('1.result').map((t) => (t.id === 't' ? { ...t, attributes: { ...t.attributes, tags: ['b'] } } : t));
  const { r, writes } = await call('repair_workflow', doc('1.result'), { templates, confirm: true });
  assert.equal(r.ok, false);
  assert.match(r.detail, /^COND_OUTPUT_INDEX/);
  assert.deepEqual(writes, []);
  assert.doesNotMatch(String((await call('repair_workflow', doc('1.result'), { templates, skipConditionCheck: true })).r.detail), /COND_OUTPUT_INDEX/);
});

test('validate_workflow lists it beside GHL\'s own verdict', async () => {
  const { r } = await call('validate_workflow', doc('1.result'));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.conditionIssues.map((f) => f.code), ['COND_OUTPUT_INDEX']);
  assert.equal((await call('validate_workflow', doc('10.result'))).r.data.conditionIssues, undefined);
});

test('check_workflow lists it under lints', async () => {
  const { r } = await call('check_workflow', doc('1.result'));
  assert.equal(r.ok, true);
  const hits = r.data.lints.platform.filter((f) => f.rule === 'COND_OUTPUT_INDEX');
  assert.deepEqual(hits.map((f) => [f.severity, f.stepId]), [['error', 'ie']]);
  assert.match(hits[0].msg, /"10\.result"/);
});

test('a word that the picker does not have: check_workflow says "error", as publish_workflow refuses it; in a Router it is a warning in both', async () => {
  const wrong = (type) => doc('10.result').map((t) => { if (t.id !== 'ie') return t; const x = structuredClone(t); x.attributes.branches[0].segments[0].conditions[0] = { __conditionId: 'c', conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: 'between', conditionValue: 'x' }; return { ...x, type }; });
  const lint = async (type) => (await call('check_workflow', wrong(type))).r.data.lints.platform.filter((f) => f.rule === 'ifelse-vocab').map((f) => f.severity);
  assert.deepEqual(await lint('if_else'), ['error']); assert.match((await call('publish_workflow', wrong('if_else'))).r.detail, /^IFELSE_VOCAB/);
  assert.deepEqual(await lint('router'), ['warning']); assert.doesNotMatch(String((await call('publish_workflow', wrong('router'))).r.detail), /IFELSE_VOCAB/);
});

test('a webhook that does not save its response: listed as a warning, and publish goes on', async () => {
  const hook = doc('1.status').map((t) => (t.id === 'm1' ? { ...t, type: 'custom_webhook', stepIndex: 1, name: 'Hook', attributes: { type: 'custom_webhook', event: 'CUSTOM', method: 'POST', url: 'https://hooks.example.com/x', saveResponse: false } } : t));
  Object.assign(hook[1].attributes.branches[0].segments[0].conditions[0], { conditionType: 'custom_webhook', conditionOperator: '==', conditionValue: '200' });
  const { r } = await call('check_workflow', hook);
  assert.deepEqual(r.data.lints.platform.filter((f) => /^COND_/.test(f.rule)).map((f) => [f.rule, f.severity]), [['COND_OUTPUT_NOT_SAVED', 'warning']]);
  assert.deepEqual((await call('validate_workflow', hook)).r.data.conditionIssues.map((f) => f.severity), ['warn']);
  assert.doesNotMatch(String((await call('publish_workflow', hook)).r.detail), /COND_/);
});
