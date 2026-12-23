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

// The three stored forms of a card step. An author's words are the same for all of them, in a new step and in a changed one.
const rowsOf = (pairs) => Object.entries(pairs).map(([filterField, value]) => ({ filterField, value })), CUSTOM = 'customObject.color';
const CARDS = {
  create_opportunity: { was: { pipeline_id: PIPE, pipeline_stage_id: STAGE, opportunity_name: 'x', opportunity_status: 'open' }, read: (a) => [a.pipeline_id, a.pipeline_stage_id, a.opportunity_status] },
  internal_update_opportunity: { was: { allowBackward: false, __customInputs__: {}, __customInputFields__: rowsOf({ pipelineId: PIPE, pipelineStageId: STAGE, status: 'open', name: 'x' }) } },
  internal_create_opportunity: { was: { pipelineId: PIPE, __customInputs__: {}, __customInputFields__: rowsOf({ pipelineStageId: STAGE, status: 'open', name: 'x' }) }, read: (a) => [a.pipelineId, cell(a, 'pipelineStageId'), cell(a, 'status')] },
};
const cell = (a, field) => a.__customInputFields__.find((r) => r.filterField === field)?.value, cardOf = (type) => CARDS[type].read ?? ((a) => ['pipelineId', 'pipelineStageId', 'status'].map((k) => cell(a, k)));
const changed = async (type, attrPatch, was = {}, more = {}) => { const w = world({ templates: [stored(ST, type, { ...CARDS[type].was, ...was })] }), r = await edit([{ op: 'modifyStep', stepId: ST, attrPatch }], w, more); return { w, r, card: r.ok ? cardOf(type)(w.step()) : null }; };
test('a changed card step takes the words of a new one: names, ids and the older spellings, and no word stays beside the id', async () => {
  for (const type of Object.keys(CARDS)) for (const [patch, want] of [
    [{ pipeline: 'Care', stage: 'Done' }, [CARE, DONE, 'open']], [{ pipelineId: CARE, stageId: DONE }, [CARE, DONE, 'open']], [{ pipelineId: 'Care', stageId: 'Done', status: 'won' }, [CARE, DONE, 'won']], [{ pipeline: 'Care', pipelineStageId: DONE }, [CARE, DONE, 'open']],
    [{ stage: 'New' }, [PIPE, STAGE, 'open']], [{ status: 'abandoned' }, [PIPE, STAGE, 'abandoned']]]) {
    const { w, r, card: now } = await changed(type, patch), at = `${type} ${JSON.stringify(patch)}`; assert.equal(r.ok, true, `${at} ${brief(r)}`); assert.deepEqual(now, want, at);
    const a = w.step(); for (const key of ['pipeline', 'stage', 'stageId', 'pipelineStageId', 'status', ...(type === 'internal_create_opportunity' ? [] : ['pipelineId'])]) assert.ok(a[key] == null, `${at} leaves ${key}`); if (type === 'internal_create_opportunity') assert.equal(a.pipelineId, want[0]);
    if (a.__customInputFields__) { const at2 = a.__customInputFields__.map((x) => x.filterField); assert.ok(at2.indexOf('pipelineId') < at2.indexOf('pipelineStageId')); assert.equal(at2.includes('pipelineId'), type === 'internal_update_opportunity'); assert.equal(new Set(at2).size, at2.length); assert.equal(cell(a, 'name'), 'x', 'what the patch does not name stays'); }
  }
  const twin = await changed('internal_create_opportunity', { pipeline: 'Care', stage: 'Done' }, { __customInputFields__: rowsOf({ pipelineId: PIPE, pipelineStageId: STAGE }) }); assert.deepEqual([twin.w.step().pipelineId, cell(twin.w.step(), 'pipelineId'), cell(twin.w.step(), 'pipelineStageId')], [CARE, CARE, DONE]);
});
test('the stored keys and the rows themselves pass as they did, also beside a word', async () => {
  const old = await changed('create_opportunity', { pipeline_id: CARE, pipeline_stage_id: DONE, opportunity_status: 'won' }); assert.equal(old.r.ok, true, brief(old.r)); assert.deepEqual(old.card, [CARE, DONE, 'won']); const alone = await changed('create_opportunity', { pipeline_id: CARE }); assert.equal(alone.r.ok, true, brief(alone.r));
  for (const type of ['internal_update_opportunity', 'internal_create_opportunity']) { const rows = rowsOf({ pipelineId: CARE, pipelineStageId: DONE, [CUSTOM]: 'red' }), { w, r } = await changed(type, { __customInputFields__: rows }); assert.equal(r.ok, true, brief(r)); assert.deepEqual(w.step().__customInputFields__, rows); const both = await changed(type, { __customInputFields__: rows, status: 'won' }); assert.equal(cell(both.w.step(), CUSTOM), 'red'); assert.equal(cell(both.w.step(), 'status'), 'won', brief(both.r)); const whole = await changed(type, { pipelineId: CARE, __customInputFields__: rows }); assert.equal(whole.r.ok, true, 'the rows bring their stage'); }
  const own = await changed('create_opportunity', { opportunity_status: 'Done' }); assert.equal(own.r.ok, true, brief(own.r)); const worth = await changed('create_opportunity', { value: 5 }); assert.equal(worth.w.step().monetary_value, '5', 'as a new step has it');
  const turned = await changed('internal_update_opportunity', { pipeline: 'Care', stage: 'Done' }, { __customInputFields__: rowsOf({ pipelineStageId: STAGE, pipelineId: PIPE }) }); assert.deepEqual(turned.w.step().__customInputFields__.map((x) => x.value), [CARE, DONE], 'the pipeline stands first');
});
test('a changed row takes the form of its new value, and what the page builder left out stays out', async () => {
  const day = (more) => ({ filterField: 'forecastExpectedCloseDate', value: '{{right_now.middle_endian_date}}', valueFieldType: 'string', __customInputs__: { value: 'date' }, ...more }), at = (w) => w.step().__customInputFields__.find((r) => r.filterField === 'forecastExpectedCloseDate');
  for (const more of [{}, { dataType: 'DATE' }]) { const { w, r } = await changed('internal_update_opportunity', { forecastExpectedCloseDate: '2027-01-12' }, { __customInputFields__: [day(more)] }); assert.equal(r.ok, true, brief(r)); const row = at(w); assert.equal(row.value, '2027-01-12'); assert.deepEqual(row.__customInputs__, {}); assert.notEqual(row.valueFieldType, 'string'); assert.equal('dataType' in row, 'dataType' in more); }
});
test('a changed card step that cannot work is refused before a write, and the refusal says what to send', async () => {
  for (const type of Object.keys(CARDS)) for (const [patch, want] of [[{ pipeline: 'Care' }, /names another pipeline and no stage[^]*"stage"/], [{ stageId: DONE, pipelineStageId: STAGE }, /'stageId' and 'pipelineStageId' are the same field/], [{ stage: 'Nwe' }, new RegExp(`the pipeline has: "New" = ${STAGE}`)], ...(type === 'create_opportunity' ? [[{ status: 'closed' }, /open \| won \| lost \| abandoned/]] : [])]) {
    const { w, r } = await changed(type, patch); assert.equal(r.ok, false, `${type} ${JSON.stringify(patch)}`); assert.match(say(r), want, type); assert.deepEqual(w.writes(), []);
  }
  const bare = await changed('internal_update_opportunity', { stageId: STAGE }, { __customInputFields__: rowsOf({ status: 'open' }) }); assert.equal(bare.r.ok, false); assert.match(say(bare.r), /the step has no pipeline[^]*"pipeline"/); const none = await changed('internal_update_opportunity', { status: null }); assert.match(say(none.r), /\[status\] is null/);
  const far = await changed('create_opportunity', { forecastProbability: 5 }); assert.match(say(far.r), /update_opportunity step after it/);
});
test('a status in capital letters is written as HighLevel writes it, in a new and in a changed step; a merge tag stays', async () => {
  for (const type of Object.keys(CARDS)) { for (const [status, want] of [['Won', 'won'], [' LOST ', 'lost'], ['{{contact.Status}}', '{{contact.Status}}']]) { const { r, card: now } = await changed(type, { status }); assert.equal(r.ok, true, brief(r)); assert.equal(now[2], want, type); } }
  for (const type of ['create_opportunity', 'update_opportunity', 'create_opportunity_strict']) { const w = world(), r = await build([{ type, name: 'Card', attributes: { pipelineId: PIPE, stageId: STAGE, status: 'Won' } }], w, {}, { triggers: [{ type: 'opportunity_created', name: 'Card', filters: [{ field: 'opportunity.pipelineId', value: CARE }] }] }); assert.ok(w.saved().length, `${type} ${brief(r)}`); const a = w.saved()[0].attributes; assert.equal(a.opportunity_status ?? cell(a, 'status'), 'won', type); }
  const rows = await changed('internal_update_opportunity', { updates: [{ field: 'status', value: 'Won' }] }); assert.equal(rows.card[2], 'won', brief(rows.r));
});
test('null in the author\'s word is refused in all three kinds of card steps, and the refusal says how to empty the field', async () => {
  for (const type of Object.keys(CARDS)) for (const patch of [{ stageId: null }, { status: null }, { value: null }, { pipelineId: null }]) { const { w, r } = await changed(type, patch); assert.equal(r.ok, false, `${type} ${JSON.stringify(patch)}`); assert.match(say(r), new RegExp(`\\[${Object.keys(patch)[0]}\\] is null[^]*${type === 'create_opportunity' ? 'send ""' : '__customInputFields__'}`)); assert.deepEqual(w.writes(), []); }
  const empty = await changed('create_opportunity', { stageId: '' }); assert.equal(empty.r.ok, true, brief(empty.r)); assert.equal(empty.w.step().pipeline_stage_id, ''); const cleared = await changed('create_opportunity', { lostReasonId: null }, { opportunity_status: 'lost', lostReasonId: 'ReasonPrice000000001' }); assert.equal(cleared.r.ok, true, 'a stored key passes as it did');
});
test('words that the page builder left in a stored card step: naming them again writes the ids and takes the words away', async () => {
  const left = { pipeline: 'Sales', stage: 'New', __customInputFields__: rowsOf({ status: 'open' }) }, { w, r } = await changed('internal_update_opportunity', { pipeline: 'Care', stage: 'Done' }, left); assert.equal(r.ok, true, brief(r)); assert.deepEqual([cell(w.step(), 'pipelineId'), cell(w.step(), 'pipelineStageId'), w.step().pipeline ?? null, w.step().stage ?? null], [CARE, DONE, null, null]);
  const other = await changed('internal_update_opportunity', { allowBackward: true }, left); assert.equal(other.r.ok, false); assert.match(say(other.r), new RegExp(`"op":"modifyStep","stepId":"${ST}","attrPatch":\\{"pipeline"`)); assert.deepEqual(other.w.writes(), []);
});
test('a lost reason belongs to a lost card: another status takes it away', async () => {
  const has = { __customInputFields__: rowsOf({ pipelineId: PIPE, pipelineStageId: STAGE, status: 'lost', lostReasonId: 'ReasonPrice000000001' }) }, won = await changed('internal_update_opportunity', { status: 'won' }, has); assert.equal(won.r.ok, true, brief(won.r)); assert.deepEqual([cell(won.w.step(), 'status'), cell(won.w.step(), 'lostReasonId')], ['won', undefined]);
  const kept = await changed('internal_update_opportunity', { value: 5 }, has); assert.equal(kept.r.ok, true, brief(kept.r)); assert.equal(cell(kept.w.step(), 'lostReasonId'), 'ReasonPrice000000001'); assert.equal(String(cell(kept.w.step(), 'monetaryValue')), '5');
  const lost = { opportunity_status: 'lost', lostReasonId: 'ReasonPrice000000001' }; for (const [patch, was, want] of [[{ status: 'won' }, lost, ['won', null]], [{ value: 5 }, lost, ['lost', 'ReasonPrice000000001']], [{ status: 'lost', lostReasonId: 'ReasonPrice000000001' }, {}, ['lost', 'ReasonPrice000000001']]]) { const { w, r } = await changed('create_opportunity', patch, was); assert.equal(r.ok, true, brief(r)); assert.deepEqual([w.step().opportunity_status, w.step().lostReasonId ?? null], want, JSON.stringify(patch)); }
  const open = await changed('create_opportunity', { lostReasonId: 'ReasonPrice000000001' }); assert.equal(open.r.ok, false); assert.match(say(open.r), /"status": "lost", "lostReason"/);
});
test('a create-or-update step: of its two switches one at most is on, and a stage needs a pipeline', async () => {
  const on = await changed('create_opportunity', { allowMultiple: true }, { allow_backward: true }); assert.deepEqual([on.w.step().allow_multiple, on.w.step().allow_backward], [true, false], brief(on.r)); const back = await changed('create_opportunity', { allowBackward: true }, { allow_multiple: true }); assert.deepEqual([back.w.step().allow_multiple, back.w.step().allow_backward], [false, true]);
  const both = await changed('create_opportunity', { allowBackward: true, allowMultiple: true }); assert.match(say(both.r), /Send one of them/); assert.deepEqual(both.w.writes(), []); const bare = await changed('create_opportunity', { stageId: STAGE }, { pipeline_id: '', pipeline_stage_id: '' }); assert.equal(bare.r.ok, false); assert.match(say(bare.r), /the step has no pipeline/);
});

test('a task with both words for its user: the same user is kept once, two users are refused', async () => {
  const at = (w) => { const a = w.saved().find((s) => s.type === 'task-notification').attributes; return [a.assignedTo, 'user' in a]; }, other = { '/users/': { users: [{ id: MIA, name: 'Mia Lee', email: 'mia@example.com' }, { id: OTHER, name: 'Tom Ash', email: 'tom@example.com' }] } };
  const ways = [(w, over) => build([task(over)], w), (w, over) => edit([{ op: 'appendStep', step: task(over) }], w), (w, over) => { w.saved().push(stored('aaaaaaaa-aaaa-4aaa-8aaa-000000000009', 'task-notification', { title: 'Call', assignedTo: OTHER, dueDate: 1 }, { order: 1, parentKey: ST })); w.saved()[0].next = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009'; return edit([{ op: 'modifyStep', stepId: 'aaaaaaaa-aaaa-4aaa-8aaa-000000000009', attrPatch: over }], w); }];
  for (const [i, go] of ways.entries()) {
    for (const both of [{ user: 'Mia Lee', assignedTo: MIA }, { user: MIA, assignedTo: 'mia@example.com' }]) { const w = world({ templates: TAG(), has: other }), r = await go(w, both); assert.equal(r.ok, true, `${i} ${brief(r)}`); assert.deepEqual(at(w), [MIA, false], `${i}`); }
    const w = world({ templates: TAG(), has: other }), r = await go(w, { user: 'Mia Lee', assignedTo: 'Tom Ash' }); assert.equal(r.ok, false, `${i}`); assert.match(say(r), /names two users[^]*Send one of the two words/); assert.deepEqual(w.writes(), []);
    const x = world({ templates: TAG(), has: other }), bad = await go(x, { user: 'Nobody', assignedTo: MIA }); assert.equal(bad.code, 'UNRESOLVED_DEPS', `${i} ${brief(bad)}`); assert.match(bad.detail, /Nobody'?[^;]{0,30} \(the account has: /); assert.deepEqual(x.writes(), []);
  }
});

test('what to do about a name: write the id of a doubled one, and make nothing for it, in a build and in an edit', async () => {
  const twins = { '/workflow/LOC/list': { rows: [1, 2].map((n) => ({ _id: `aaaaaaaa-aaaa-4aaa-8aaa-00000000001${n}`, name: 'Welcome', status: 'draft' })), count: 2 } }, to = (workflow_id) => ({ type: 'add_to_workflow', name: `To ${workflow_id}`, attributes: { workflow_id } });
  for (const go of [(w, steps) => build(steps, w), (w, steps) => edit(steps.map((step) => ({ op: 'appendStep', step })), w)]) {
    const w = world({ templates: TAG(), has: twins }), twice = await go(w, [to('Welcome')]); assert.equal(twice.code, 'UNRESOLVED_DEPS', brief(twice)); assert.match(twice.remediation, /^Write the id of the one that you mean; make or rename nothing for it\./); assert.doesNotMatch(say(twice), /[Cc]reate|make it first/); assert.equal(count(say(twice), 'the one that you mean'), 1, 'said once');
    const mixed = await go(w, [to('Welcome'), to('Ghost')]); assert.match(mixed.remediation, /For 'Welcome': write the id[^]*For 'Ghost': check the spelling[^]*with the user's yes/); assert.deepEqual(w.writes(), []);
  }
});
test('an account with many workflows: the answer gives the nearest names with their ids, and says how many there are', async () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({ _id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(i).padStart(12, '0')}`, name: i === 7 ? 'Follow up after call' : i === 8 ? 'Follow-up' : `Zz ${i}`, status: 'draft' }));
  const r = await edit([{ op: 'appendStep', step: { type: 'add_to_workflow', name: 'To', attributes: { workflow_id: 'Folow up after call' } } }], world({ templates: TAG(), has: { '/workflow/LOC/list': { rows, count: 60 } } })); assert.match(r.detail, /none of the 60 workflows in the account has this name; the nearest: "Follow up after call" = aaaaaaaa-aaaa-4aaa-8aaa-000000000007; "Follow-up" = /); assert.doesNotMatch(r.detail, /Zz/);
});
test('a changed trigger with a wrong name is named without the word "undefined"', async () => {
  const w = world({ templates: TAG(), triggers: [{ id: 'T1', type: 'opportunity_created', name: 'Card', status: 'draft', active: false, workflow_id: 'WID', conditions: [] }] }), r = await edit([{ op: 'modifyTrigger', triggerId: 'T1', trigger: { filters: [{ field: 'opportunity.pipelineId', value: 'Slaes' }] } }], w); assert.equal(r.code, 'UNRESOLVED_DEPS', brief(r)); assert.match(r.detail, /trigger filter opportunity\.pipelineId 'Slaes'/); assert.doesNotMatch(say(r), /undefined/);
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
