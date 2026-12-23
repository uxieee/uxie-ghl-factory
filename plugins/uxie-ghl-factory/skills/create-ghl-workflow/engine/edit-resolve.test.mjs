// RC-A: the account resolver ran on the BUILD path only. An edit op naming a pipeline, stage,
// user or calendar had no resolver behind it, so the name either reached the wire verbatim
// (F5-09) or was refused with no way to satisfy it. The same resolver now runs over the ops.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { opsNeedResolution, resolveOps } from './edit-driver.mjs';
import { buildResolvers } from './resolve.mjs';

const resolvers = buildResolvers({
  pipelines: [{ id: 'P1', name: 'Main', stages: [{ id: 'S1', name: 'New' }, { id: 'S2', name: 'Engaged' }] }],
  users: [{ id: 'U1', name: 'Sam Setter', email: 'sam@example.com' }],
  calendars: [], forms: [], customFields: [], agents: [],
});

test('opsNeedResolution is true only when an op carries an intent name', () => {
  assert.equal(opsNeedResolution([{ op: 'renameStep', stepId: 's1', name: 'x' }]), false);
  assert.equal(opsNeedResolution([{ op: 'insertAfter', afterId: 's1', step: { type: 'update_opportunity', attributes: { pipeline: 'Main', stage: 'Engaged' } } }]), true);
  assert.equal(opsNeedResolution([{ op: 'modifyStep', stepId: 's1', attrPatch: { stage: 'Engaged' } }], [{ id: 's1', type: 'internal_update_opportunity' }]), true);
  assert.equal(opsNeedResolution([{ op: 'addTrigger', trigger: { type: 'pipeline_stage_updated', filters: [{ field: 'opportunity.pipelineStageId', value: 'Engaged' }] } }]), true);
});

test('resolveOps rewrites names to ids across step ops, modifyStep patches and trigger filters; unresolved names are reported', () => {
  const ops = [
    { op: 'insertAfter', afterId: 's1', step: { type: 'update_opportunity', name: 'Move', attributes: { pipeline: 'Main', stage: 'Engaged', status: 'open' } } },
    { op: 'modifyStep', stepId: 's2', attrPatch: { pipeline: 'Main', stage: 'New' } },
    { op: 'addTrigger', trigger: { type: 'pipeline_stage_updated', name: 'T', filters: [{ field: 'opportunity.pipelineStageId', value: 'Engaged' }] } },
    { op: 'appendStep', step: { type: 'assign_user', name: 'Assign', attributes: { user: 'sam@example.com' } } },
    { op: 'appendStep', step: { type: 'update_opportunity', name: 'Bad', attributes: { pipeline: 'Nope', stage: 'Engaged' } } },
  ];
  const stored = [{ id: 's2', type: 'internal_update_opportunity' }];
  const { ops: out, unresolved } = resolveOps(ops, resolvers, stored);
  assert.deepEqual({ pipelineId: out[0].step.attributes.pipelineId, stageId: out[0].step.attributes.stageId }, { pipelineId: 'P1', stageId: 'S2' });
  assert.deepEqual({ pipelineId: out[1].attrPatch.pipelineId, stageId: out[1].attrPatch.stageId }, { pipelineId: 'P1', stageId: 'S1' });
  assert.equal(out[2].trigger.filters[0].value, 'S2');
  assert.deepEqual(out[3].step.attributes.user_list, ['U1']);
  // A bad PIPELINE cascades to its stage: the stage lookup is scoped to the pipeline, so with no
  // pipeline there is nowhere to look. That is the build path's own behaviour (resolveIR), and
  // reporting both is honest — the root cause is named first.
  assert.deepEqual(unresolved.map((u) => u.name), ['Nope', 'Engaged']);
  assert.deepEqual(unresolved.map((u) => u.where), ['update_opportunity.pipeline', 'update_opportunity.stage']);
});

test('a resolvable pipeline with a ghost stage reports the STAGE alone', () => {
  const { unresolved } = resolveOps(
    [{ op: 'appendStep', step: { type: 'update_opportunity', name: 'S', attributes: { pipeline: 'Main', stage: 'Ghost' } } }],
    resolvers, []);
  assert.deepEqual(unresolved.map((u) => u.name), ['Ghost']);
});

// The plan's own version walked the graph array with one running index while pushing BOTH step
// nodes and modifyStep patch nodes into it, so a patch sitting between two steps shifted every
// later step onto the wrong node. Ordering is asserted directly.
test('a modifyStep patch between two step ops does not shift the later step onto the wrong node', () => {
  const ops = [
    { op: 'appendStep', step: { type: 'update_opportunity', name: 'First', attributes: { stage: 'New' } } },
    { op: 'modifyStep', stepId: 's2', attrPatch: { stage: 'Engaged' } },
    { op: 'appendStep', step: { type: 'update_opportunity', name: 'Third', attributes: { stage: 'New' } } },
  ];
  const { ops: out } = resolveOps(ops, resolvers, [{ id: 's2', type: 'internal_update_opportunity' }]);
  assert.equal(out[0].step.name, 'First');
  assert.equal(out[0].step.attributes.stageId, 'S1');
  assert.equal(out[1].attrPatch.stageId, 'S2');
  assert.equal(out[2].step.name, 'Third');
  assert.equal(out[2].step.attributes.stageId, 'S1');
});

test('synthetic refs never leak onto the ops', () => {
  const { ops: out } = resolveOps([{ op: 'appendStep', step: { type: 'update_opportunity', name: 'X', attributes: { stage: 'New' } } },
    { op: 'addTrigger', trigger: { type: 'pipeline_stage_updated', name: 'T', filters: [] } }], resolvers, []);
  assert.equal(out[0].step.ref, undefined);
  assert.equal(out[1].trigger.ref, undefined);
});

// bl-1511: opsNeedResolution kept its own list of names, and the rows of a contact step were not on it: the word was stored as the field.
const account = buildResolvers({ customFields: [{ id: 'fieldBudget000000001', name: 'Budget', fieldKey: 'contact.budget', dataType: 'NUMERICAL' }], users: [{ id: 'userAda0000000000001', name: 'Ada Example' }], triggerLinks: [{ id: 'linkPrice00000000001', name: 'Price list' }] });
const row = (field, more = {}) => ({ field, value: 5000, ...more });

test('a custom field named in a row needs the account, in each place where a build resolves it', () => {
  const need = (ops, stored) => opsNeedResolution(ops, stored);
  const stored = [{ id: 's1', type: 'update_contact_field' }, { id: 's2', type: 'sms' }];
  assert.equal(need([{ op: 'appendStep', step: { type: 'update_contact_field', attributes: { fields: [row('Budget')] } } }]), true);
  assert.equal(need([{ op: 'appendStep', step: { type: 'create_update_contact', attributes: { fields: [row('email'), row('Budget')] } } }]), true);
  assert.equal(need([{ op: 'appendStep', step: { kind: 'find_contact', type: 'find_contact', find: { fields: [row('Budget')] }, onFound: [], onNotFound: [] } }]), true);
  assert.equal(need([{ op: 'appendStep', step: { kind: 'if_else', branches: [{ conditions: [], then: [{ type: 'update_contact_field', attributes: { fields: [row('Budget')] } }] }] } }]), true);
  assert.equal(need([{ op: 'modifyStep', stepId: 's1', attrPatch: { fields: [row('Budget')] } }], stored), true);
  assert.equal(need([{ op: 'appendStep', step: { type: 'task-notification', attributes: { assignedTo: 'Ada Example' } } }]), true);
  assert.equal(need([{ op: 'appendStep', step: { kind: 'wait', type: 'wait', attributes: { type: 'link_clicked', link: ['Price list'] } } }]), true);
  assert.equal(need([{ op: 'addBranch', containerId: 's9', name: 'Won', conditions: [{ conditionType: 'opportunities', stage: 'Won' }] }]), true);
});

test('ids, standard fields and texts need nothing, so such an edit reads no list for them', () => {
  const stored = [{ id: 's1', type: 'update_contact_field' }];
  for (const ops of [
    [{ op: 'appendStep', step: { type: 'update_contact_field', attributes: { fields: [row('fieldBudget000000001'), row('email')] } } }],
    [{ op: 'modifyStep', stepId: 's1', attrPatch: { fields: [row('fieldBudget000000001')] } }],
    [{ op: 'appendStep', step: { type: 'task-notification', attributes: { assignedTo: 'contact.assigned_user' } } }],
    [{ op: 'appendStep', step: { type: 'sms', attributes: { body: 'Budget' } } }],
    [{ op: 'addBranch', containerId: 's9', name: 'Won', conditions: [{ conditionType: 'opportunities', stage: 'stageWon00000000001' }, { conditionType: 'contact_detail', conditionSubType: 'tags', conditionValue: ['a'] }] }],
    [{ op: 'deleteStep', stepId: 's1' }], [null], [], undefined,
  ]) assert.equal(opsNeedResolution(ops, stored), false, JSON.stringify(ops));
});

test('the edit gets the id and the title of the field, as a build does', () => {
  const ops = [{ op: 'modifyStep', stepId: 's1', attrPatch: { fields: [row('budget'), row('email')] } }, { op: 'appendStep', step: { kind: 'find_contact', type: 'find_contact', find: { fields: [row('contact.budget')] }, onFound: [], onNotFound: [] } }, { op: 'appendStep', step: { type: 'update_contact_field', attributes: { fields: [row('Budgett')] } } }];
  const { ops: out, unresolved } = resolveOps(ops, account, [{ id: 's1', type: 'update_contact_field' }]);
  assert.deepEqual(out[0].attrPatch.fields, [row('fieldBudget000000001', { title: 'Budget' }), row('email')]);
  assert.equal(out[1].step.find.fields[0].field, 'fieldBudget000000001');
  assert.deepEqual(unresolved, [{ where: 'update_contact_field.field', name: 'Budgett' }]);
});

test('a new branch gets the id of the stage that its condition names', () => {
  const ops = [{ op: 'addBranch', containerId: 's9', name: 'Engaged', conditions: [{ conditionType: 'opportunities', stage: 'Engaged' }] }, { op: 'appendStep', step: { type: 'update_opportunity', attributes: { stage: 'New' } } }, { op: 'addBranch', containerId: 's9', name: 'Lost', conditions: [{ conditionType: 'opportunities', stage: 'Ghost' }] }];
  const { ops: out, unresolved } = resolveOps(ops, resolvers, []);
  assert.equal(out[0].conditions[0].conditionValue, 'S2'); assert.equal(out[1].step.attributes.stageId, 'S1'); assert.equal(ops[0].conditions[0].conditionValue, undefined);
  assert.deepEqual(unresolved, [{ where: 'if_else opportunities.stage', name: 'Ghost' }]);
});
