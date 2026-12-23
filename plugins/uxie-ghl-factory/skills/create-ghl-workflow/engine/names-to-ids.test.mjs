// A name in a field that holds an id (bl-1595). The table, the lookup, and what stays as it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NAMED_FIELDS, STORED, hasIdForm, namesInNode } from './names-to-ids.mjs';
import { choicesOf, lookUp } from './name-lookup.mjs';
import { buildResolvers, plausibleGhlId, resolveIR } from './resolve.mjs';
import { opsNeedResolution, resolveOps } from './edit-driver.mjs';

const id = (word) => word.padEnd(20, '0'), W1 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const LISTS = {
  pipelines: [{ id: id('PipeSales'), name: 'Sales', stages: [{ id: id('StNewSales'), name: 'New' }, { id: id('StWonSales'), name: 'Won' }] }, { id: id('PipeCare'), name: 'Care', stages: [{ id: id('StNewCare'), name: 'New' }, { id: id('StDone'), name: 'Done' }] }],
  calendars: [{ id: id('CalDisc'), name: 'Discovery' }], users: [{ id: id('UserMia'), firstName: 'Mia', lastName: 'Lee', name: 'Mia Lee', email: 'mia@example.com' }, { id: id('UserTomA'), name: 'Tom', email: 'tom.a@example.com' }, { id: id('UserTomB'), name: 'Tom', email: 'tom.b@example.com' }],
  workflows: [{ id: W1, name: 'Welcome' }], agents: [{ id: id('AgentDesk'), name: 'Front desk' }],
};
const NAME = { pipeline: ['Sales', id('PipeSales')], stage: ['Done', id('StDone')], calendar: ['Discovery', id('CalDisc')], user: ['Mia Lee', id('UserMia')], workflow: ['Welcome', W1], bot: ['Front desk', id('AgentDesk')], voiceAgent: ['Front desk', id('AgentDesk')] };
/** → {node, asked, unresolved} */
const run = (node, lists = LISTS) => { const asked = [], unresolved = []; namesInNode(node, (kind, name, how) => { asked.push(kind); return lookUp(kind, name, lists, how); }, unresolved); return { node, asked, unresolved }; };
/** A stage needs its pipeline beside it. */
const beside = (kind) => (kind === 'stage' ? { pipelineId: id('PipeCare') } : {});
const put = (path, value) => { const at = path.split('.'), out = {}; let o = out; for (const k of at.slice(0, -1)) o = o[k] = {}; o[at.at(-1)] = value; return out; }, get = (o, path) => path.split('.').reduce((v, k) => v?.[k], o);

test('every row of the table: a name becomes the id, alone and in a list; an id, a merge tag and nothing stay, and no list is read for them', () => {
  let n = 0;
  for (const [types, kind, keys] of NAMED_FIELDS) for (const type of types) for (const key of keys) { n += 1; const [name, want] = NAME[kind], at = `${type}.${key}`;
    for (const written of [name, ` ${name.toUpperCase()} `]) { const r = run({ type, attributes: { ...beside(kind), ...put(key, written) } }); assert.equal(get(r.node.attributes, key), want, at); assert.deepEqual(r.unresolved, []); }
    assert.deepEqual(get(run({ type, attributes: { ...beside(kind), ...put(key, [name, want]) } }).node.attributes, key), [want, want], at);
    for (const stays of [want, id('Another'), '{{contact.x}}', '', null, undefined, 7, [], [id('Another')], {}]) { const r = run({ type, attributes: put(key, structuredClone(stays)) }); assert.deepEqual(get(r.node.attributes, key), stays, at); assert.deepEqual([r.asked, r.unresolved], [[], []], at); }
    const none = run({ type, attributes: { ...beside(kind), ...put(key, 'Nobody has this') } }); assert.equal(get(none.node.attributes, key), 'Nobody has this'); assert.equal(none.unresolved.length, 1, at); assert.equal(none.unresolved[0].where, at); assert.ok(none.unresolved[0].known.length, at); }
  assert.ok(n > 35, String(n)); assert.deepEqual(run({ type: 'sms', attributes: { userId: 'Mia Lee', calendarId: 'Discovery' } }).asked, [], 'a step that is not in the table');
});

test('the words of HighLevel pass, each only where it belongs', () => {
  for (const [type, key, word] of [['task-notification', 'assignedTo', 'contact.assigned_user'], ['task-notification', 'assignedTo', 'contact_owner'], ['manual-call', 'assignedUser', 'opportunity_owner'], ['update_conversation_ai_status', 'assignedEmployeeId', 'keep-same']]) assert.deepEqual(run({ type, attributes: { [key]: word } }).asked, [], word);
  assert.equal(run({ type: 'create_opportunity', attributes: { pipelineId: 'contact_owner' } }).unresolved.length, 1); assert.equal(run({ type: 'task-notification', attributes: { assignedTo: 'keep-same' } }).unresolved.length, 1);
});

test('two objects with the name: both are said, and nothing is written; the same letters win', () => {
  const { node, unresolved } = run({ type: 'task-notification', attributes: { assignedTo: 'Tom' } }); assert.equal(node.attributes.assignedTo, 'Tom'); assert.equal(unresolved.length, 1); assert.deepEqual([unresolved[0].where, unresolved[0].name, unresolved[0].among], ['task-notification.assignedTo', 'Tom', ['tom.a@example.com', 'tom.b@example.com']]); assert.equal(run({ type: 'task-notification', attributes: { assignedTo: 'tom.b@example.com' } }).node.attributes.assignedTo, id('UserTomB'));
  const lists = { calendars: [{ id: id('CalUpper'), name: 'Demo' }, { id: id('CalLower'), name: 'demo' }] }, cal = (name) => run({ type: 'appointment_booking', attributes: { calendarId: name } }, lists); assert.equal(cal('demo').node.attributes.calendarId, id('CalLower')); assert.match(choicesOf(cal('DEMO').unresolved[0]), new RegExp(`2 have this name: ${id('CalUpper')}; ${id('CalLower')}`));
});

test('no match: the refusal has the names and ids of the account; without a list it says nothing about it', () => {
  const [u] = run({ type: 'create_opportunity', attributes: { pipelineId: 'Slaes' } }).unresolved; assert.equal(choicesOf(u), ` (the account has: "Sales" = ${id('PipeSales')}; "Care" = ${id('PipeCare')})`);
  for (const lists of [{}, { pipelines: [] }]) assert.equal(choicesOf(run({ type: 'create_opportunity', attributes: { pipelineId: 'Sales' } }, lists).unresolved[0]), '');
});

test('a stage is looked up inside its pipeline only', () => {
  const card = (attributes, more) => run({ type: 'create_opportunity', attributes, ...more }), stage = (r) => r.node.attributes.stageId;
  for (const pipelineId of [id('PipeCare'), 'Care']) assert.equal(stage(card({ stageId: 'New', pipelineId })), id('StNewCare')); for (const [name, has] of [['New', `2 have this name: ${id('StNewSales')} (pipeline "Sales"); ${id('StNewCare')} (pipeline "Care")`], ['Done', `the account has: "Done" = ${id('StDone')}`]]) { const r = card({ stageId: name }), [u] = r.unresolved; assert.equal(stage(r), name); assert.equal(r.unresolved.length, 1); assert.equal(u.where, 'create_opportunity.stageId (no pipeline is named beside it)'); assert.ok(choicesOf(u).includes(has), choicesOf(u)); }
  const wrong = card({ pipelineId: 'Sales', stageId: 'Done' }).unresolved; assert.equal(wrong.length, 1); assert.equal(wrong[0].where, 'create_opportunity.stageId'); assert.equal(choicesOf(wrong[0]), ` (the pipeline has: "New" = ${id('StNewSales')}; "Won" = ${id('StWonSales')})`);
  assert.deepEqual(card({ pipelineId: 'Slaes', stageId: 'Done' }).unresolved.map((u) => [u.where, u.name]), [['create_opportunity.pipelineId', 'Slaes'], ['create_opportunity.stageId', 'Done']], 'the pipeline is the fault, and it stands first'); assert.equal(card({ pipelineId: id('PipeGone'), stageId: 'Done' }).unresolved.length, 1, 'a pipeline that is not in the account');
});

test('the rows of a card, of a change and of a finder, as they are authored and as HighLevel stores them', () => {
  const S = id('PipeSales'), N = id('StNewSales'), M = id('UserMia');
  assert.deepEqual(run({ type: 'update_opportunity', attributes: { updates: [{ field: 'pipelineStageId', value: 'New' }, { field: 'pipelineId', value: 'Sales' }, { field: 'name', value: 'Sales' }] } }).node.attributes.updates.map((r) => r.value), [N, S, 'Sales'], 'in any order');
  assert.deepEqual(run({ type: 'internal_create_opportunity', attributes: { pipelineId: 'Sales', __customInputFields__: [{ filterField: 'pipelineStageId', value: 'New' }, { filterField: 'assignedTo', value: 'Mia Lee' }] } }).node.attributes, { pipelineId: S, __customInputFields__: [{ filterField: 'pipelineStageId', value: N }, { filterField: 'assignedTo', value: M }] });
  const author = { filters: [{ field: 'pipeline_id', operator: 'eq', value: 'Sales' }, { field: 'pipeline_stage_id', operator: 'eq', value: 'New' }, { field: 'assigned_to', operator: 'eq', value: 'Mia Lee' }, { field: 'status', operator: 'eq', value: 'open' }] }, want = [S, N, M, 'open'];
  for (const node of [{ type: 'find_opportunity', find: structuredClone(author) }, { kind: 'find_opportunity', find: structuredClone(author) }]) assert.deepEqual(run(node).node.find.filters.map((r) => r.value), want); assert.deepEqual(run({ type: 'find_opportunity', attributes: { find: structuredClone(author) } }).node.attributes.find.filters.map((r) => r.value), want);
  const stored = run({ type: 'find_opportunity', attributes: { __customInputFields__: [{ filterField: 'pipeline_id', value: 'eq', secondValue: 'Sales' }] } }); assert.deepEqual(stored.node.attributes.__customInputFields__[0], { filterField: 'pipeline_id', value: 'eq', secondValue: S });
  assert.deepEqual(run({ type: 'find_opportunity', find: { filters: [{ field: 'pipeline_id', value: 'exists' }, { filterField: 'pipeline_id', value: 'eq' }] } }).asked, [], 'an operator is no name');
});

test('the stage in a condition of an If/Else, as it is authored and as HighLevel stores it', () => {
  const cond = (value, pipeline = 'Care') => ({ conditionType: 'opportunities', conditionSubType: 'pipelineStageId', conditionOperator: '==', conditionValue: value, ...(pipeline ? { pipeline } : {}) }), D = id('StDone');
  assert.equal(run({ kind: 'if_else', branches: [{ conditions: [cond('Done')] }] }).node.branches[0].conditions[0].conditionValue, D); assert.deepEqual(run({ kind: 'if_else', branches: [{ conditions: [cond(['Done', D])] }] }).node.branches[0].conditions[0].conditionValue, [D, D]);
  assert.equal(run({ type: 'if_else', attributes: { branches: [{ segments: [{ conditions: [cond('Done')] }] }] } }).node.attributes.branches[0].segments[0].conditions[0].conditionValue, D); for (const [pipeline, where] of [[null, ['if_else opportunities stage (no pipeline is named beside it)']], ['Slaes', ['if_else opportunities pipeline', 'if_else opportunities stage']]]) assert.deepEqual(run({ kind: 'if_else', branches: [{ conditions: [cond('Done', pipeline)] }] }).unresolved.map((u) => u.where), where); assert.deepEqual(run({ kind: 'if_else', branches: [{ conditions: [cond(D, 'Slaes')] }] }).asked, [], 'an id needs no pipeline'); assert.equal(run({ kind: 'if_else', branches: [{ conditions: [cond('Done')] }] }).node.branches[0].conditions[0].pipeline, 'Care', 'the word of the author stays');
  assert.deepEqual(run({ kind: 'if_else', branches: [{ conditions: [{ conditionType: 'contact_details', conditionSubType: 'city', conditionValue: 'Done' }] }] }).asked, []);
});

test('an id that the account shows is an id, whatever its form; the form is the one that the rest of the engine knows', () => {
  assert.deepEqual(run({ type: 'create_opportunity', attributes: { pipelineId: 'P1' } }, { pipelines: [{ id: 'P1', name: 'Main' }] }).unresolved, []);
  for (const v of [id('x'), W1, W1.toUpperCase(), 'a'.repeat(24), 'a'.repeat(25), 'a'.repeat(19), 'Spring_Promo_2026_long', '', null, 5]) assert.equal(hasIdForm(v), plausibleGhlId(v), String(v));
});

const resolvers = buildResolvers(LISTS);
test('a build: the steps in every scope, and the key for the name does not stay beside the id', () => {
  const book = { kind: 'action', type: 'conversationai_book_appointment', attributes: { calendarId: 'Discovery' }, onBooked: [{ kind: 'action', type: 'assign_user', attributes: { user_list: ['Mia Lee'] } }] };
  const { ir, unresolved } = resolveIR({ graph: [book, { type: 'assign_user', attributes: { user: 'Mia Lee' } }, { type: 'appointment_booking', attributes: { calendar: 'Discovery' } }] }, resolvers); assert.deepEqual(unresolved, []);
  assert.equal(ir.graph[0].onBooked[0].attributes.user_list[0], id('UserMia')); assert.deepEqual(ir.graph[1].attributes, { user_list: [id('UserMia')] }); assert.deepEqual(ir.graph[2].attributes, { calendarId: id('CalDisc') });
});

test('a change of a stored step: what the call names becomes the id, what the step already holds stays', () => {
  const row = (filterField, value) => ({ filterField, value }), stored = [{ id: 's1', type: 'internal_update_opportunity', attributes: { __customInputFields__: [row('pipelineId', id('PipeCare')), row('pipelineStageId', 'Old name')] } }, { id: 's2', type: 'create_opportunity', attributes: { pipeline_id: id('PipeCare'), pipeline_stage_id: 'Old name' } }];
  const edit = (stepId, attrPatch) => { const ops = [{ op: 'modifyStep', stepId, attrPatch }]; assert.equal(opsNeedResolution(ops, stored), true); const { ops: [op], unresolved } = resolveOps(ops, resolvers, stored); return { patch: op.attrPatch, unresolved }; };
  const brought = edit('s1', { __customInputFields__: [row('pipelineId', 'Care'), row('pipelineStageId', 'Old name'), row('name', 'x')] }); assert.deepEqual([brought.unresolved, brought.patch.__customInputFields__.map((r) => r.value)], [[], [id('PipeCare'), 'Old name', 'x']], 'the row that the call brings along');
  assert.equal(edit('s1', { __customInputFields__: [row('pipelineId', id('PipeCare')), row('pipelineStageId', 'New')] }).patch.__customInputFields__[1].value, id('StNewCare')); assert.equal(edit('s2', { pipeline_stage_id: 'New' }).patch.pipeline_stage_id, id('StNewCare'), 'the pipeline of the stored step decides');
  assert.equal(edit('s2', { pipeline_stage_id: 'Old name' }).unresolved.length, 1, 'the call names this field'); assert.equal(opsNeedResolution([{ op: 'modifyStep', stepId: 's2', attrPatch: { opportunity_name: 'Sales' } }]), false);
  const branch = [{ op: 'addBranch', containerId: 'i', name: 'B', conditions: [{ conditionType: 'opportunities', conditionSubType: 'pipelineStageId', conditionOperator: '==', conditionValue: 'Done', pipeline: 'Care' }] }]; assert.equal(opsNeedResolution(branch), true); assert.equal(resolveOps(branch, resolvers, []).ops[0].conditions[0].conditionValue, id('StDone'));
  assert.equal(opsNeedResolution([{ op: 'modifyStep', stepId: 's', attrPatch: { user_list: [id('UserMia')], calendarId: '{{x}}' } }, { op: 'deleteStep', stepId: 'q' }, null]), false);
});

test('odd input never throws', () => { for (const node of [null, 5, {}, { type: 'create_opportunity' }, { type: 'create_opportunity', attributes: [] }, { type: 'find_opportunity', find: { filters: [null, 5, {}] } }, { type: 'internal_notification', attributes: { sms: 'x' } }, { kind: 'if_else', branches: [null, { conditions: 'x' }] }, { type: 'assign_user', attributes: { user_list: [null, {}] }, [STORED]: { type: 'assign_user' } }]) assert.deepEqual(run(node).unresolved, []); assert.equal(opsNeedResolution(undefined), false); });
