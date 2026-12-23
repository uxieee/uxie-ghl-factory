// Three rules that came from three places and meet in one call: a name becomes an id, a name that two things have is refused, and the flow of a chat bot is live
// at once. One test here needs at least two of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name), PIPE = 'PipeSales00000000001', CARE = 'PipeCare000000000001', STAGE = 'StageNew000000000001', DONE = 'StageDone00000000001', MIA = 'UserMiaLee0000000001', OTHER = 'UserOther00000000001', FLOW = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', ST = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', BOT = 'BotFrontDesk00000001', VOICE = 'VoiceDesk00000000001';
const lists = () => ({ '/opportunities/pipelines': { pipelines: [{ id: PIPE, name: 'Sales', stages: [{ id: STAGE, name: 'New' }] }, { id: CARE, name: 'Care', stages: [{ id: DONE, name: 'Done' }] }] }, '/users/': { users: [{ id: MIA, name: 'Mia Lee', email: 'mia@example.com' }] }, '/workflow/LOC/list': { rows: [{ _id: FLOW, name: 'Welcome', status: 'draft' }], count: 1 }, '/ai-employees/employees/search': { employees: [{ id: BOT, name: 'Front desk' }] }, '/voice-ai/agents': { agents: [{ id: VOICE, agentName: 'Front desk' }] } });
/** A small account. `has` replaces lists of it. */
function world({ templates = [], doc: more = {}, triggers = [], has = {} } = {}) {
  const calls = [], all = { ...lists(), ...has }; let doc = { _id: 'WID', id: 'WID', locationId: 'LOC', name: 'W', status: 'draft', version: 3, allowMultiple: true, allowMultipleOpportunity: true, workflowData: { templates }, ...more };
  const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) });
  const call = async (method, path, body) => { const p = path.split('?')[0], trigger = /^\/workflow\/LOC\/trigger\/(\w+)$/.exec(p), bot = /^\/ai-employees\/employees\/(\w+)$/.exec(p); calls.push({ method, path: p, body: structuredClone(body) });
    if (method === 'GET' && all[p]) return j(all[p]); if (/validate-assets$/.test(p)) return j({ errors: [], warnings: [] }); if (/validate-workflows$/.test(p)) return j({ valid: true, errors: [], warnings: [] });
    if (p === '/workflow/LOC/trigger') { if (method !== 'POST') return j(triggers); const id = `T${triggers.length + 1}`; triggers.push({ ...body, id, active: body.status === 'published' }); return j({ id }); }
    if (trigger) { const i = triggers.findIndex((t) => t.id === trigger[1]); if (method === 'PUT' && i >= 0) triggers[i] = { ...triggers[i], ...body, id: trigger[1] }; return j(triggers[i] ?? {}, i < 0 ? 404 : 200); }
    if (p === '/workflow/LOC' && method === 'POST') { doc = { ...doc, ...body, _id: 'WID', id: 'WID' }; return j({ id: 'WID' }, 201); } if (p.startsWith('/workflow/LOC/WID')) { if (method === 'PUT') doc = { ...doc, ...body, version: doc.version + 1 }; return j(doc); } if (p === '/workflow/LOC/change-status') return j({});
    if (bot) return bot[1] === BOT ? j({ id: BOT, name: 'Front desk', mode: 'off' }) : j({}, 404);
    return j(/customFields/.test(p) ? { customFields: [] } : /customValues/.test(p) ? { customValues: [] } : /tags$/.test(p) ? { tags: [] } : {}); };
  const deps = { state: { tokenFile: '/x' }, sleep: async () => {}, makeGw: () => ({ loc: 'LOC', uid: 'U', companyId: 'C', call, readBackUntil: async (f) => { const hit = await f(1); return { hit, attempts: 1, last: hit }; } }) };
  return { calls, deps, triggers, saved: () => doc.workflowData.templates, step: () => doc.workflowData.templates.find((s) => s.id === ST)?.attributes, writes: () => calls.filter((c) => c.method !== 'GET' && !/validate-/.test(c.path)) };
}
const edit = (ops, w, more = {}) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops, ...more }, w.deps);
const build = (steps, w, more = {}, spec = {}) => tool('build_workflow').handler({ locationId: 'LOC', confirm: true, spec: { name: 'W', triggers: [], graph: steps.map((s, i) => ({ ref: `s${i}`, kind: 'action', ...s })), ...spec }, ...more }, w.deps);
const stored = (id, type, attributes, more = {}) => ({ id, type, name: `Step ${type}`, order: 0, next: null, parentKey: null, attributes: { type: type.replace('-', '_'), ...attributes }, ...more });
const TAG = () => [stored(ST, 'add_contact_tag', { tags: ['a'] })], say = (r) => `${r.detail ?? ''} ${r.remediation ?? ''}`, count = (text, part) => text.split(part).length - 1, brief = (r) => JSON.stringify(r).slice(0, 900);
const card = (name, over = {}) => ({ type: 'create_opportunity', name, attributes: { pipelineId: 'Sales', stageId: 'New', name: 'x', status: 'open', ...over } }), task = (over) => ({ type: 'task-notification', name: 'Task', attributes: { title: 'Call', dueDate: 1, ...over } });

test('many wrong names in one call: each name, each list of the account and each list of doubled names stands once', async () => {
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)), id = (word, i) => `${word}${String(i).padStart(20 - word.length, '0')}`, has = { '/opportunities/pipelines': { pipelines: many(20, (i) => ({ id: id('Pipe', i), name: `Pipeline number ${i}`, stages: [{ id: id('Stage', i), name: `Stage ${i}` }] })) }, '/users/': { users: many(20, (i) => ({ id: id('User', i), name: `Person ${i}`, email: `person.${i}@example.com` })) }, '/workflow/LOC/list': { rows: many(20, (i) => ({ _id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`, name: i < 10 ? 'Follow up' : `Flow ${i}`, status: i % 2 ? 'published' : 'draft' })), count: 20 } };
  const steps = [...many(4, (i) => card(`Card ${i}`, { pipelineId: i < 3 ? 'Slaes' : 'Sails' })), ...many(4, (i) => ({ type: 'assign_user', name: `A ${i}`, attributes: { user_list: ['Mia'] } })), ...many(4, (i) => ({ type: 'add_to_workflow', name: `G ${i}`, attributes: { workflow_id: 'Follow up' } }))];
  for (const go of [(w) => build(steps, w), (w) => edit(steps.map((step) => ({ op: 'appendStep', step })), w)]) {
    const w = world({ templates: TAG(), has }), r = await go(w), all = JSON.stringify(r); assert.equal(r.code, 'UNRESOLVED_DEPS', brief(r)); assert.deepEqual(w.writes(), []);
    for (const name of ['Slaes', 'Sails', 'Mia', 'Follow up']) assert.ok(r.detail.includes(name), name); assert.match(r.detail, /Slaes.{0,60}\(3 times\)/); assert.match(r.detail, /the same list as at 'Slaes'/);
    for (const part of ['"Pipeline number 7" = ', '"Person 7" = ', '000000000007 (published)']) assert.equal(count(r.detail, part), 1, part); assert.ok(all.length < 7000, `${all.length} characters`); assert.doesNotMatch(r.detail, /\.\./);
  }
});
test('one wrong name of a stage in two pipelines: two entries, each with the stages of its pipeline', async () => {
  const r = await edit([{ op: 'appendStep', step: card('One', { stageId: 'Nwe' }) }, { op: 'appendStep', step: card('Two', { pipelineId: 'Care', stageId: 'Nwe' }) }], world({ templates: TAG() })); for (const part of [`the pipeline has: "New" = ${STAGE}`, `the pipeline has: "Done" = ${DONE}`]) assert.equal(count(r.detail, part), 1, r.detail);
});
test('names that go out anyway are named once too, with the number of steps', async () => {
  const w = world({ templates: TAG() }), r = await edit([1, 2, 3].map((i) => ({ op: 'appendStep', step: task({ user: 'Nobody', title: `Call ${i}` }) })), w, { ignoreUnresolved: true }); assert.equal(r.ok, true, brief(r));
  assert.deepEqual(r.data.warnings.filter((x) => /UNRESOLVED/.test(x)), ["UNRESOLVED (ignored): task-notification.assignedTo 'Nobody' (3 times)"]);
});
test('a dry run says what the account has, as the build does', async () => {
  const w = world(), r = await build([card('Card', { pipelineId: 'Slaes' })], w, { dryRun: true }); assert.match(JSON.stringify(r), /DEPENDENCY_UNRESOLVED/); assert.match(JSON.stringify(r.data ?? r).replaceAll('\\"', '"'), new RegExp(`Slaes \\(the account has: "Sales" = ${PIPE}; "Care" = ${CARE}\\)`)); assert.deepEqual(w.writes(), []);
});

test('a task: `user` becomes assignedTo in a build, in an added step and in a changed step, and no key `user` is saved', async () => {
  const b = world(); await build([task({ user: 'Mia Lee' })], b); assert.deepEqual([b.saved()[0].attributes.assignedTo, 'user' in b.saved()[0].attributes], [MIA, false]);
  const e = world({ templates: TAG() }), r = await edit([{ op: 'appendStep', step: task({ user: 'mia@example.com' }) }], e); assert.equal(r.ok, true, brief(r)); const added = e.saved().find((s) => s.type === 'task-notification').attributes; assert.deepEqual([added.assignedTo, 'user' in added], [MIA, false]);
  for (const patch of [{ user: 'Mia Lee' }, { user: MIA }, { assignedTo: 'Mia Lee' }]) { const w = world({ templates: [stored(ST, 'task-notification', { title: 'Call', assignedTo: OTHER, dueDate: 1 })] }), c = await edit([{ op: 'modifyStep', stepId: ST, attrPatch: patch }], w); assert.equal(c.ok, true, brief(c)); assert.deepEqual([w.step().assignedTo, 'user' in w.step()], [MIA, false], JSON.stringify(patch)); }
});
test('a task with a wrong or a doubled name of a user is refused once, and nothing is written', async () => {
  const twins = { '/users/': { users: [{ id: MIA, name: 'Mia Lee', email: 'mia@example.com' }, { id: OTHER, name: 'Mia Lee', email: 'mia.two@example.com' }] } };
  for (const key of ['user', 'assignedTo']) for (const [has, name, want] of [[{}, 'Nobody', /the account has: "Mia Lee" = mia@example\.com/], [twins, 'Mia Lee', /2 have this name: mia@example\.com; mia\.two@example\.com/]]) for (const go of [(w) => build([task({ [key]: name })], w), (w) => edit([{ op: 'appendStep', step: task({ [key]: name }) }], w)]) {
    const w = world({ templates: TAG(), has }), r = await go(w); assert.equal(r.code, 'UNRESOLVED_DEPS', brief(r)); assert.match(say(r), want); assert.equal(count(r.detail, `(${want.source.startsWith('2') ? '2 have' : 'the account has'}`), 1); assert.deepEqual(w.writes(), []);
  }
});
test('a changed step: the name of a stage is looked up in the pipeline that the step has', async () => {
  const change = async (attrPatch) => { const w = world({ templates: [stored(ST, 'create_opportunity', { pipeline_id: PIPE, pipeline_stage_id: STAGE, opportunity_name: 'x', opportunity_status: 'open' })] }); return { w, r: await edit([{ op: 'modifyStep', stepId: ST, attrPatch }], w) }; };
  for (const patch of [{ stageId: 'Done' }, { stage: 'Done' }]) { const { w, r } = await change(patch); assert.equal(r.ok, false, brief(r)); assert.match(r.detail, new RegExp(`the pipeline has: "New" = ${STAGE}`)); assert.deepEqual(w.writes(), []); }
});

const ENTRY = (over = {}) => ({ id: 'T1', type: 'conv_ai_trigger', name: 'Chat Initiated', status: 'draft', active: false, workflow_id: 'WID', conditions: [{ operator: '==', field: 'botId', value: 'BotOther000000000001', title: '', type: 'input' }], ...over }), AGENT = { workflowType: 'agent', status: 'published' };
const botsOf = (t) => t.conditions.filter((c) => c.field === 'botId').map((c) => c.value), ABOUT = `Its bot "Front desk" (${BOT}) is off`;
test('a trigger of a bot flow by the name of its bot: the id is saved, in one row, and the words about the bot name this bot', async () => {
  const trigger = { type: 'conv_ai_trigger', name: 'Chat Initiated', convTriggerBotId: 'Front desk' }, change = [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { convTriggerBotId: 'Front desk' } }];
  const ask = world({ templates: TAG(), doc: AGENT, triggers: [ENTRY()] }), preview = await edit(change, ask, { allowFlowTriggerEdit: true, confirm: false }); assert.equal(preview.code, 'CONFIRM_REQUIRED', brief(preview)); assert.ok(JSON.stringify(preview.data).replaceAll('\\"', '"').includes(ABOUT), brief(preview)); assert.deepEqual(ask.writes(), []);
  for (const go of [(w) => edit(change, w, { allowFlowTriggerEdit: true }), (w) => { w.triggers.length = 0; return edit([{ op: 'addTrigger', trigger }], w, { allowFlowTriggerEdit: true }); }, (w) => { w.triggers.length = 0; return build([{ type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['a'] } }], w, {}, { workflowType: 'agent', triggers: [trigger] }); }]) {
    const w = world({ templates: TAG(), doc: AGENT, triggers: [ENTRY()] }), r = await go(w); assert.equal(r.ok, true, brief(r)); assert.deepEqual(w.triggers.map(botsOf), [[BOT]]); assert.ok(JSON.stringify(r.data).replaceAll('\\"', '"').includes(ABOUT), brief(r)); assert.equal(count(JSON.stringify(r), 'Keep it off until it may answer'), 1);
  }
});
test('a bot flow with a name of a bot that nobody has, or that two bots have, is refused before any write; a phone agent of this name is no bot', async () => {
  const two = { '/ai-employees/employees/search': { employees: [{ id: BOT, name: 'Front desk' }, { id: 'BotFrontTwo000000001', name: 'Front desk' }] } };
  for (const [has, name, want] of [[{}, 'Fornt desk', new RegExp(`the account has: "Front desk" = ${BOT}\\)`)], [two, 'Front desk', /2 have this name: Bot\w+; Bot\w+; write one of these/]]) {
    const trigger = { type: 'conv_ai_trigger', name: 'Chat Initiated', convTriggerBotId: name };
    for (const go of [(w) => edit([{ op: 'modifyTrigger', triggerId: 'T1', trigger: { convTriggerBotId: name } }], w, { allowFlowTriggerEdit: true }), (w) => edit([{ op: 'addTrigger', trigger }], w, { allowFlowTriggerEdit: true }), (w) => build([{ type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['a'] } }], w, {}, { workflowType: 'agent', triggers: [trigger] })]) {
      const w = world({ templates: TAG(), doc: AGENT, triggers: [ENTRY()], has }), r = await go(w); assert.equal(r.code, 'UNRESOLVED_DEPS', brief(r)); assert.match(r.detail, want); assert.equal(say(r).includes(VOICE), false); assert.deepEqual(w.writes(), []);
    }
  }
});
test('a bot flow with three wrong names in one edit: one refusal names all three', async () => {
  const w = world({ templates: TAG(), doc: AGENT, triggers: [ENTRY()] }), r = await edit([{ op: 'modifyTrigger', triggerId: 'T1', trigger: { convTriggerBotId: 'Fornt desk' } }, { op: 'appendStep', step: card('Card', { stageId: 'Nwe' }) }, { op: 'appendStep', step: task({ user: 'Nobody' }) }], w, { allowFlowTriggerEdit: true });
  assert.equal(r.code, 'UNRESOLVED_DEPS', brief(r)); assert.match(r.detail, /^3 name\(s\)/); for (const part of [`"Front desk" = ${BOT}`, `the pipeline has: "New" = ${STAGE}`, '"Mia Lee" = mia@example.com']) assert.equal(count(r.detail, part), 1, part); assert.deepEqual(w.writes(), []);
});
test('one name for a chat bot and a phone agent: each step takes its own kind, and no extra key stays', async () => {
  for (const [type, was, patch, key, want] of [['voice_ai_outbound_call', { agentId: 'AgentOther0000000001' }, { agent: 'Front desk' }, 'agentId', VOICE], ['voice_ai_outbound_call', { agentId: 'AgentOther0000000001' }, { agentId: 'Front desk' }, 'agentId', VOICE], ['conversationai_transfer_bot', { assignedEmployeeId: 'AgentOther0000000001' }, { employee: 'Front desk' }, 'assignedEmployeeId', BOT], ['conversationai_transfer_bot', { assignedEmployeeId: 'AgentOther0000000001' }, { assignedEmployeeId: 'Front desk' }, 'assignedEmployeeId', BOT]]) {
    const w = world({ templates: [stored(ST, type, was)] }), r = await edit([{ op: 'modifyStep', stepId: ST, attrPatch: patch }], w); assert.equal(w.step()[key], want, `${type} ${JSON.stringify(patch)} ${brief(r)}`); assert.deepEqual([w.step().agent, w.step().employee], [undefined, undefined]);
  }
});

test('a card by names in a workflow that starts on cards of this pipeline: the check for a workflow that starts itself reads the ids', async () => {
  const start = { id: 'T1', type: 'opportunity_created', name: 'Card', status: 'draft', active: false, workflow_id: 'WID', conditions: [{ field: 'opportunity.pipelineId', operator: '==', title: 'In pipeline', type: 'select', id: 'in-pipeline', value: PIPE }] }, warned = (r) => JSON.stringify(r).includes('WORKFLOW_STARTS_ITSELF');
  const go = async (over) => { const w = world({ templates: TAG(), triggers: [structuredClone(start)] }); return edit([{ op: 'appendStep', step: card('Card', over) }], w); };
  const byId = await go({ pipelineId: PIPE, stageId: STAGE }), byName = await go({}), elsewhere = await go({ pipelineId: 'Care', stageId: 'Done' }); assert.deepEqual([warned(byId), warned(byName), warned(elsewhere)], [true, true, false], brief(byName));
  // The other way round: the card stands there, and the trigger names the pipeline.
  const listen = async (value) => edit([{ op: 'addTrigger', trigger: { type: 'opportunity_created', name: 'Card', filters: [{ field: 'opportunity.pipelineId', value }] } }], world({ templates: [stored(ST, 'create_opportunity', { pipeline_id: PIPE, pipeline_stage_id: STAGE, opportunity_name: 'x', opportunity_status: 'open' })] }));
  const [id, name, care] = [await listen(PIPE), await listen('Sales'), await listen('Care')]; assert.deepEqual([warned(id), warned(name), warned(care)], [true, true, false], brief(name));
});

test('the refusal of a formatter that HighLevel skips names the one word that lets it through, and a list with another step does not', async () => {
  const bad = () => [stored(ST, 'text_formatter', { formatterType: 'replace_text', field: 'a+b', extras: { search: '+', replace: '%2B' } }, { name: 'Old name' })], go = async (more) => { const w = world({ templates: bad() }); return { w, r: await edit([{ op: 'renameStep', stepId: ST, name: 'Encode' }], w, more) }; };
  const first = await go({}); assert.equal(first.r.code, 'VALIDATION_FAILED', brief(first.r)); assert.ok(first.r.remediation.includes('allowValidationFailure: ["FORMATTER_RUNTIME_SKIP:Encode"]'), first.r.remediation); assert.deepEqual(first.w.writes(), []);
  const other = await go({ allowValidationFailure: ['FORMATTER_RUNTIME_SKIP:Another'] }); assert.equal(other.r.ok, false); assert.deepEqual(other.w.writes(), []); const named = await go({ allowValidationFailure: ['FORMATTER_RUNTIME_SKIP:Encode'] }); assert.equal(named.r.ok, true, brief(named.r)); assert.equal(named.w.saved()[0].name, 'Encode'); assert.ok(named.r.data.warnings.some((x) => /^VALIDATION BYPASSED[^]*Encode/.test(x)));
});
