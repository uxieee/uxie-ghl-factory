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
    [{ op: 'addBranch', containerId: 's9', name: 'Won', conditions: [{ conditionType: 'opportunities', stage: 'stageWon000000000001' }, { conditionType: 'contact_detail', conditionSubType: 'tags', conditionValue: ['a'] }] }],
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

// ── the check of bl-1511: a name that stands for more than one thing, and the fields that only some steps know ─────────────
const twins = buildResolvers({
  customFields: [{ id: 'oppZone0000000000001', name: 'Zone', fieldKey: 'opportunity.zone', model: 'opportunity' }, { id: 'conZone0000000000001', name: 'Zone', fieldKey: 'contact.zone', model: 'contact' }, { id: 'oppDeal0000000000001', name: 'Deal Size', fieldKey: 'opportunity.deal_size', model: 'opportunity' },
    { id: 'conRef00000000000001', name: 'Referral', fieldKey: 'contact.referral', model: 'contact' }, { id: 'conRef00000000000002', name: 'Referral', fieldKey: 'contact.referral_2', model: 'contact' }, { id: 'conCity0000000000001', name: 'City', fieldKey: 'contact.city_2', model: 'contact' },
    { id: 'conNote0000000000001', name: 'note', fieldKey: 'contact.note', model: 'contact' }, { id: 'conNote0000000000002', name: 'Note', fieldKey: 'contact.note_2', model: 'contact' }, { id: 'conLong0000000000001', name: 'Lead_Qualification', fieldKey: 'contact.lead_qualification', model: 'contact' }, { id: 'plain000000000000001', name: 'Old', fieldKey: 'old' }, { id: 'oppNote0000000000001', name: 'Stage Note', fieldKey: 'stage_note', model: 'opportunity' }, { id: 'conTwin0000000000001', name: 'Membership_Status', fieldKey: 'contact.ms', model: 'contact' }, { id: 'conTwin0000000000002', name: 'Membership_Status', fieldKey: 'contact.ms_2', model: 'contact' }],
  users: [{ id: 'userAda0000000000001', name: 'Ada Example', email: 'ada@example.com' }, { id: 'userAda0000000000002', firstName: 'Ada', lastName: 'Example', email: 'ada2@example.com' }, { id: 'userBo00000000000001', name: 'Bo', email: 'bo@example.com' }, { id: 'userBo00000000000001', name: 'Bo', email: 'bo@example.com' }],
});
const field = (name, type = 'update_contact_field') => { const step = type === 'find_contact' ? { kind: 'find_contact', find: { fields: [{ field: name, value: 'v' }] } } : { type, attributes: { fields: [{ field: name, value: 'v' }] } }; const { ops: [op], unresolved } = resolveOps([{ op: 'appendStep', step }], twins, []); const [r] = op.step.find?.fields ?? op.step.attributes.fields; return unresolved.length ? unresolved[0].among ?? 'not found' : [r.field, r.title]; };

test('a contact step takes contact fields only, and a name of two fields stops with both keys', () => {
  assert.deepEqual(field('Zone'), ['conZone0000000000001', 'Zone'], 'the opportunity field stands first in the list'); assert.equal(field('Deal Size'), 'not found'); assert.equal(field('opportunity.zone'), 'not found'); assert.equal(field('Stage Note'), 'not found'); assert.deepEqual(field('Old'), ['plain000000000000001', 'Old']);
  for (const type of ['update_contact_field', 'create_update_contact', 'find_contact']) assert.deepEqual(field('Referral', type), ['contact.referral', 'contact.referral_2'], type);
  assert.deepEqual(field('contact.referral_2'), ['conRef00000000000002', 'Referral']); assert.deepEqual(field('Note'), ['conNote0000000000002', 'Note'], 'the exact letters decide'); assert.deepEqual(field('NOTE'), ['contact.note', 'contact.note_2']);
  assert.deepEqual(field('City'), ['contact.city_2', 'city'], 'a standard field has this label too'); assert.deepEqual(field('Lead_Qualification'), ['conLong0000000000001', 'Lead_Qualification'], 'a long word is not an id'); assert.deepEqual(field('Membership_Status'), ['contact.ms', 'contact.ms_2']); assert.deepEqual(field('xUnknownField000'), ['xUnknownField000', undefined], 'and an id that the list does not have stays');
});

test('a standard field by its label or its merge tag; "id" only in a search', () => {
  assert.deepEqual(field('First Name'), ['firstName', undefined]); assert.deepEqual(field('first_name'), ['firstName', undefined]); assert.deepEqual(field('contact.postal_code'), ['postalCode', undefined]); assert.deepEqual(field('street address'), ['address1', undefined]); assert.deepEqual(field('firstname'), ['firstName', undefined]);
  const own = resolveOps([{ op: 'appendStep', step: { type: 'update_contact_field', attributes: { fields: [{ field: 'Zone', title: 'My zone', value: 1 }] } } }], twins, []).ops[0].step.attributes.fields[0]; assert.deepEqual(own, { field: 'conZone0000000000001', title: 'My zone', value: 1 });
  assert.deepEqual(field('id', 'find_contact'), ['id', undefined]); assert.deepEqual(field('Contact ID', 'find_contact'), ['id', undefined]); assert.equal(field('id'), 'not found'); assert.equal(field('Contact ID', 'create_update_contact'), 'not found');
  assert.equal(opsNeedResolution([{ op: 'appendStep', step: { kind: 'find_contact', find: { fields: [{ field: 'id', value: '{{contact.id}}' }] } } }]), false);
});

test('two users with one name: the edit stops with both e-mails; an e-mail is enough, and one user listed twice is one', () => {
  const who = (assignedTo) => { const { ops: [op], unresolved } = resolveOps([{ op: 'appendStep', step: { type: 'task-notification', attributes: { assignedTo } } }], twins, []); return unresolved[0]?.among ?? op.step.attributes.assignedTo; };
  assert.deepEqual(who('Ada Example'), ['ada@example.com', 'ada2@example.com']); assert.equal(who('ada2@example.com'), 'userAda0000000000002'); assert.equal(who('Bo'), 'userBo00000000000001');
  const { unresolved } = resolveOps([{ op: 'appendStep', step: { type: 'assign_user', attributes: { user: 'Ada Example' } } }, { op: 'addTrigger', trigger: { type: 'task_added', filters: [{ field: 'task.assignedTo', value: 'Ada Example' }] } }], twins, []); assert.deepEqual(unresolved.map((u) => [u.where, u.among?.length]).sort(), [['assign_user.user', 2], ['trigger task_added filter task.assignedTo', 2]]);
});
