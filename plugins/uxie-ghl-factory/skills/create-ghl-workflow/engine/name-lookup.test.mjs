// One place turns a name into an id, and it never chooses between two things with one name (bl-1511, bl-1590).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KINDS, PLURAL, choicesOf, lookUp, nextStepFor, sayEach, unresolvedEntry } from './name-lookup.mjs';
import { buildResolvers, resolveIR } from './resolve.mjs';
import { accountLists } from './account-lists.mjs';

const tel = (n) => ['+', 1555000000, n].join('');   // made up, and put together here
const id = (n, letter = 'a') => `${letter.repeat(18)}${String(n).padStart(2, '0')}`;
const PIPES = [{ id: id(1, 'p'), name: 'Sales', stages: [{ id: id(1, 's'), name: 'New' }, { id: id(2, 's'), name: 'Won' }] }, { id: id(2, 'p'), name: 'Service', stages: [{ id: id(3, 's'), name: 'New' }, { id: id(4, 's'), name: 'Done' }] }];
const LISTS = {
  pipelines: PIPES, calendars: [{ id: id(1, 'c'), name: 'Intro call' }, { id: id(2, 'c'), name: 'Intro Call' }], forms: [{ id: id(1, 'f'), name: 'Contact' }, { id: id(2, 'f'), name: 'Contact' }],
  workflows: [{ id: id(1, 'w'), name: 'Welcome', status: 'draft' }, { id: id(2, 'w'), name: 'Welcome', status: 'published' }, { id: id(3, 'w'), name: 'Alone', status: 'draft' }],
  coupons: [{ id: id(1, 'k'), name: 'Spring', code: 'SPRING' }], phoneNumbers: [{ number: tel(1), title: 'Main' }, { number: tel(2), title: 'Main' }], objects: [{ key: 'custom_objects.pet', id: 'o1', singular: 'Pet', plural: 'Pets' }],
  customValues: [{ id: id(1, 'v'), name: 'Brand', fieldKey: '{{ custom_values.brand }}' }], callDispositions: [{ id: 'd1', name: 'Booked' }, { id: 'd2', name: 'Booked' }], lostReasons: [{ id: 'l1', name: 'Price' }, { id: 'l2', name: 'Price' }],
  users: [], customFields: [{ id: id(1, 'x'), name: 'City', fieldKey: 'contact.city_2', model: 'contact' }],
};

test('one thing with the name gives its id; a key or the id itself counts too, and exact letters go first', () => {
  for (const [kind, name, want] of [['workflow', 'Alone', id(3, 'w')], ['workflow', '  alone ', id(3, 'w')], ['workflow', id(1, 'w'), id(1, 'w')], ['calendar', 'Intro call', id(1, 'c')], ['calendar', 'Intro Call', id(2, 'c')], ['pipeline', 'sales', id(1, 'p')], ['coupon', 'SPRING', id(1, 'k')], ['object', 'pets', 'custom_objects.pet'], ['object', 'pet', 'custom_objects.pet'], ['customValue', 'brand', id(1, 'v')],
    ['customValue', 'custom_values.brand', id(1, 'v')], ['phoneNumber', tel(2), tel(2)], ['callDisposition', 'booked', 'Booked']]) assert.deepEqual(lookUp(kind, name, LISTS), { id: want }, `${kind} ${name}`);
  assert.deepEqual(lookUp('calendar', 'INTRO CALL', LISTS).among, [id(1, 'c'), id(2, 'c')], 'in other letters both are meant'); assert.throws(() => lookUp('kalender', 'x', LISTS), /no such kind of name/);
});

test('two things with the name: every hit, nothing chosen', () => {
  const hit = lookUp('workflow', 'Welcome', LISTS); assert.deepEqual(hit, { among: [`${id(2, 'w')} (published)`, `${id(1, 'w')} (draft)`], isPublishedFirst: true }); assert.equal(hit.id, undefined);
  assert.equal(choicesOf(hit), ` (2 have this name, published ones first: ${id(2, 'w')} (published); ${id(1, 'w')} (draft); write one of these ids)`);
  assert.deepEqual(lookUp('form', 'contact', LISTS), { among: [id(1, 'f'), id(2, 'f')] }); assert.deepEqual(lookUp('phoneNumber', 'Main', LISTS).among, [tel(1), tel(2)]); assert.deepEqual(lookUp('lostReasonId', 'Price', LISTS).among, ['l1', 'l2']);
  const drafts = { workflows: LISTS.workflows.map((w) => ({ ...w, status: 'draft' })) }; assert.equal('isPublishedFirst' in lookUp('workflow', 'Welcome', drafts), false); const both = { workflows: LISTS.workflows.map((w) => ({ ...w, status: 'published' })) }; assert.equal('isPublishedFirst' in lookUp('workflow', 'Welcome', both), false);
});

test('a stage: only in the named pipeline; without one it is refused when two pipelines have it', () => {
  const at = (name, pipeline) => lookUp('stage', name, LISTS, { pipeline }); assert.deepEqual(at('New', 'Service'), { id: id(3, 's') }); assert.deepEqual(at('New', id(1, 'p')), { id: id(1, 's') }); assert.deepEqual(at('Won'), { id: id(2, 's') });
  assert.deepEqual(at('New').among, [`${id(1, 's')} (pipeline "Sales")`, `${id(3, 's')} (pipeline "Service")`]); assert.deepEqual(at('Won', 'Service'), { known: [`"New" = ${id(3, 's')}`, `"Done" = ${id(4, 's')}`], what: 'pipeline' }); assert.deepEqual(at('New', 'Nobody'), {});
  assert.equal(choicesOf(at('Won', 'Service')), ` (the pipeline has: "New" = ${id(3, 's')}; "Done" = ${id(4, 's')})`); assert.match(choicesOf(at('Ghost')), /the account has: "New" = \S+ \(pipeline "Sales"\)/);
  const twins = { pipelines: [PIPES[0], { ...PIPES[1], name: 'Sales' }] }; const hit = lookUp('stage', 'Won', twins, { pipeline: 'Sales' }); assert.deepEqual(hit, { among: [id(1, 'p'), id(2, 'p')], what: 'pipeline' }, 'the pipeline itself is in doubt'); assert.match(choicesOf(hit), /2 have the name of the pipeline/);
});

test('nothing with the name: what there is, when the list is short', () => {
  assert.deepEqual(lookUp('pipeline', 'Sale', LISTS), { known: [`"Sales" = ${id(1, 'p')}`, `"Service" = ${id(2, 'p')}`] }); assert.deepEqual(lookUp('user', 'Ada', LISTS), {}); assert.equal(choicesOf({}), ''); assert.deepEqual(lookUp('workflow', '', LISTS).id, undefined); assert.deepEqual(lookUp('workflow', 'x', undefined), {});
  const entry = unresolvedEntry('a.b', 'Sale', lookUp('pipeline', 'Sale', LISTS)); assert.deepEqual({ ...entry }, { where: 'a.b', name: 'Sale' }); assert.equal(sayEach([entry])[0], `a.b 'Sale' (the account has: "Sales" = ${id(1, 'p')}; "Service" = ${id(2, 'p')})`);
});

test('nothing with the name in a long list: the five nearest names with the id, and how many there are', () => {
  const words = ['Welcome new lead', 'Welcome back', 'Lead welcome', 'Welcome', 'Wellcome call', 'New lead welcome email', 'Invoice reminder']; const workflows = Array.from({ length: 30 }, (_, i) => ({ id: id(i + 1, 'w'), name: words[i] ?? `Zz ${i}`, status: 'draft' }));
  const hit = lookUp('workflow', 'Welcom new leads', { workflows }); assert.equal(hit.total, 30); assert.equal(hit.near.length, 5); assert.equal(hit.near[0], `"Welcome new lead" = ${id(1, 'w')}`); assert.ok(hit.near.every((x) => /[Ww]el/.test(x)), hit.near.join());
  assert.equal(choicesOf(hit), ` (none of the 30 workflows in the account has this name; the nearest: ${hit.near.join('; ')})`); assert.equal(choicesOf(lookUp('workflow', 'Qqq', { workflows })), ' (none of the 30 workflows in the account has this name; no name comes near)');
  assert.deepEqual(lookUp('contactField', 'Cityy', LISTS).near, ['"City" = contact.city_2', '"City" = city'], 'a field of the account and one that every account has'); assert.equal(lookUp('workflow', 'x', { workflows: workflows.slice(0, 20) }).known.length, 20, 'up to 20: all of them');
  assert.deepEqual(lookUp('workflow', 'VIP', { workflows: [...workflows, { id: id(40, 'w'), name: 'VIP customers of the north and the south' }] }).near, [`"VIP customers of the north and the south" = ${id(40, 'w')}`], 'a part of a long name');
  // Names in other scripts, of one letter, or of signs only: no error, and no wrong neighbour.
  for (const name of ['é', '東京', '🎉', '...']) assert.deepEqual(lookUp('workflow', name, { workflows }).near, [], name);
  const entry = unresolvedEntry('a.b', 'Welcom new leads', hit); assert.deepEqual(Object.keys(entry), ['where', 'name']); assert.match(sayEach([entry])[0], /none of the 30 workflows in the account/);
});

test('near names that two things share: what tells them apart stands with each', () => {
  const twin = (n, more) => ({ id: id(n, 'w'), name: 'Welcome', ...more }), rest = Array.from({ length: 20 }, (_, i) => ({ id: id(i + 10, 'w'), name: `Zz ${i}`, status: 'draft' })), pair = [twin(1, { status: 'published', parentId: 'd1', updatedAt: '2026-12-01T10:00:00.000Z' }), twin(2, { status: 'draft', updatedAt: '2026-11-02T10:00:00.000Z' })], one = { id: id(3, 'w'), name: 'Welcome all', status: 'draft' };
  const want = [`"Welcome" = ${id(1, 'w')} (published, folder "Old", changed 2026-12-01)`, `"Welcome" = ${id(2, 'w')} (draft, changed 2026-11-02)`, `"Welcome all" = ${id(3, 'w')}`], workflowFolders = [{ id: 'd1', name: 'Old' }];
  assert.deepEqual(lookUp('workflow', 'Welcom', { workflows: [...pair, one, ...rest], workflowFolders }).near, want); assert.deepEqual(lookUp('workflow', 'Welcom', { workflows: [...pair, one], workflowFolders }).known, want, 'in a short list too');
  const small = { id: id(4, 'w'), name: 'WELCOME', status: 'published' }; assert.ok(lookUp('workflow', 'Welcom', { workflows: [pair[1], small] }).known.every((x) => /\((?:draft|published)/.test(x)), 'also when only the letters differ');
});

test('each kind has its word, so two kinds with the same number never point at each other', () => {
  assert.deepEqual(KINDS.filter((kind) => !PLURAL[kind]), [], 'a kind without a word');
  const many = (letter) => Array.from({ length: 21 }, (_, i) => ({ id: id(i, letter), name: `Zz ${i}` })), lists = { workflows: many('w'), forms: many('f') }, entry = (kind) => unresolvedEntry(kind, 'Qqq', lookUp(kind, 'Qqq', lists)), [a, b] = sayEach([entry('workflow'), entry('form')]);
  assert.match(a, /none of the 21 workflows /); assert.match(b, /none of the 21 forms /); const again = sayEach([entry('workflow'), unresolvedEntry('later', 'Xxx', lookUp('workflow', 'Xxx', lists))]); assert.doesNotMatch(again.join(), /same list/, 'where no list stands, nothing points to one');
  const word = (kind, name, l) => choicesOf(lookUp(kind, 'Qqq', { [name]: l ?? many('x') })); for (const [kind, name, want] of [['bot', 'agents', 'chat bots'], ['voiceAgent', 'agents', 'phone agents'], ['user', 'users', 'users'], ['emailTemplate', 'emailTemplates', 'email templates'], ['lostReasonId', 'lostReasons', 'lost reasons'], ['customValue', 'customValues', 'custom values'], ['triggerLink', 'triggerLinks', 'trigger links']]) assert.match(word(kind, name), new RegExp(`none of the 21 ${want} in the account`), kind);
  const stages = [{ id: 'P', name: 'Sales', stages: many('s') }]; assert.match(choicesOf(lookUp('stage', 'Qqq', { pipelines: stages }, { pipeline: 'Sales' })), /none of the 21 stages in the pipeline/); assert.match(choicesOf(lookUp('contactField', 'Qqq', {})), /none of the \d+ contact fields in the account/);
});

test('what to do next: a doubled name is never made or renamed; only a name that nobody has', () => {
  const twice = unresolvedEntry('a', 'Welcome', lookUp('workflow', 'Welcome', LISTS)), nobody = unresolvedEntry('b', 'Ghost', lookUp('pipeline', 'Ghost', LISTS));
  assert.equal(nextStepFor([twice]), 'Write the id of the one that you mean; make or rename nothing for it.'); assert.match(nextStepFor([nobody]), /^Check the spelling\. Only when the account really does not have it: make it first, with the user's yes\.$/);
  assert.equal(nextStepFor([twice, nobody]), "For 'Welcome': write the id of the one that you mean; make or rename nothing for it. For 'Ghost': check the spelling. Only when the account really does not have it: make it first, with the user's yes.");
});

const step = (type, attributes, more = {}) => ({ ref: 'x', kind: 'action', type, attributes, ...more });
/** Every key of a step and every trigger filter that takes a name: two things with the name stop it, and nothing is written into the id field. */
const TWICE = { ...LISTS, calendars: [1, 2].map((n) => ({ id: id(n, 'c'), name: 'Twice' })), pipelines: PIPES.map((p) => ({ ...p, name: 'Twice' })), agents: [1, 2].map((n) => ({ id: id(n, 'g'), name: 'Twice' })) };
for (const key of ['workflows', 'forms', 'surveys', 'triggerLinks', 'offers', 'membershipProducts', 'smsTemplates', 'emailTemplates', 'documentTemplates', 'products', 'funnels', 'fbPages', 'lostReasons', 'customValues']) TWICE[key] = [1, 2].map((n) => ({ id: id(n, 'z'), name: 'Twice' }));
TWICE.users = [1, 2].map((n) => ({ id: id(n, 'u'), name: 'Twice' })); TWICE.objects = [1, 2].map((n) => ({ key: `custom_objects.o${n}`, singular: 'Twice' })); TWICE.phoneNumbers = [1, 2].map((n) => ({ number: tel(n), title: 'Twice' }));
const STEPS = [['create_opportunity', { pipeline: 'Twice' }, 'pipelineId'], ['create_opportunity', { stage: 'New' }, 'stageId'], ['update_opportunity', { lostReason: 'Twice' }, 'lostReasonId'], ['assign_user', { user: 'Twice' }, 'user_list'], ['appointment_booking', { calendar: 'Twice' }, 'calendarId'], ['add_to_workflow', { workflow: 'Twice' }, 'workflow_id'], ['remove_from_workflow', { workflow: 'Twice' }, 'workflow_id'],
  ['update_custom_value', { customValue: 'Twice' }, 'custom_value_id'], ['membership_grant_offer', { offer: 'Twice' }, 'offer_id'], ['membership_revoke_offer', { offer: 'Twice' }, 'offer_id'], ['email', { template: 'Twice' }, 'template_id'], ['sms', { template: 'Twice' }, 'template_id'], ['proposals_estimates_send_document', { template: 'Twice' }, 'templateId'], ['voice_ai_outbound_call', { agent: 'Twice' }, 'agentId'], ['update_conversation_ai_status', { employee: 'Twice' }, 'assignedEmployeeId']];
for (const [type, attributes, key] of STEPS) test(`${type}.${Object.keys(attributes)[0]}: a name of two is refused with both`, () => {
  const ir = { graph: [step(type, { ...attributes })] }; const { unresolved } = resolveIR(ir, buildResolvers(TWICE)); assert.equal(unresolved.length, 1); assert.equal(unresolved[0].among.length, 2); assert.equal(ir.graph[0].attributes[key], undefined);
});
const FILTERS = ['opportunity.pipelineId', 'opportunity.pipelineStageId', 'calendar.id', 'form.id', 'survey.id', 'opportunity.assignedTo', 'task.assignedTo', 'link.id', 'membership.product.id', 'offer.id', 'workflow.id', 'payment.global_product_ids', 'twoStepOrderForm.funnelId', 'video.funnelId', 'facebook.pageId', 'documentCreatedByTemplateId'];
for (const field of FILTERS) test(`the trigger filter ${field}: a name of two is refused, as one value and in a list`, () => {
  const name = field.endsWith('StageId') ? 'New' : 'Twice'; for (const value of [name, [name]]) { const ir = { triggers: [{ type: 't', filters: [{ field, value }] }] }; const { unresolved } = resolveIR(ir, buildResolvers(TWICE)); assert.equal(unresolved.length, 1, field); assert.equal(unresolved[0].among.length, 2); assert.deepEqual(ir.triggers[0].filters[0].value, value); }
});
test('the same for the object of a workflow, the sender number, a wait for a link and a branch on a stage', () => {
  const ir = { object: 'Twice', settings: { senderAddress: { from_number: 'Twice' } }, graph: [{ ref: 'w', kind: 'wait', attributes: { type: 'link_clicked', link: ['Twice'] } }, { ref: 'i', kind: 'if_else', branches: [{ conditions: [{ conditionType: 'opportunities', stage: 'New' }] }] }] };
  const { unresolved } = resolveIR(ir, buildResolvers(TWICE)); assert.deepEqual(unresolved.map((u) => [u.where, u.among.length]), [['workflow.object', 2], ['settings.senderAddress.from_number', 2], ['wait.link', 2], ['if_else opportunities.stage', 2]]); assert.equal(ir.customObjectType, undefined); assert.equal(ir.graph[1].branches[0].conditions[0].conditionValue, undefined);
});
test('a stage in a trigger filter is one of the pipeline in the filter beside it, in any order, by name or id', () => {
  for (const pipeline of ['Service', [id(2, 'p')]]) for (const turn of [(x) => x, (x) => x.reverse()]) { const filters = turn([{ field: 'opportunity.pipelineId', value: pipeline }, { field: 'opportunity.pipelineStageId', value: 'New' }]); const { unresolved } = resolveIR({ triggers: [{ type: 't', filters }] }, buildResolvers(LISTS)); assert.deepEqual(unresolved, []); assert.equal(filters.find((f) => /Stage/.test(f.field)).value, id(3, 's')); }
  const step2 = { graph: [step('create_opportunity', { pipelineId: id(2, 'p'), stage: 'New' })] }; resolveIR(step2, buildResolvers(LISTS)); assert.equal(step2.graph[0].attributes.stageId, id(3, 's'), 'an id of the pipeline in the step counts too');
});
test('a branch on a stage takes the pipeline that stands beside it; a long word that two things have is no id', () => {
  const ir = { graph: [{ ref: 'i', kind: 'if_else', branches: [{ conditions: [{ conditionType: 'opportunities', stage: 'New', pipeline: 'Service' }] }] }] }; assert.deepEqual(resolveIR(ir, buildResolvers(LISTS)).unresolved, []); assert.equal(ir.graph[0].branches[0].conditions[0].conditionValue, id(3, 's'));
  const long = { forms: [1, 2].map((n) => ({ id: id(n, 'f'), name: 'Spring_Promo_Form_2026' })) }; assert.equal(resolveIR({ triggers: [{ type: 't', filters: [{ field: 'form.id', value: 'Spring_Promo_Form_2026' }] }] }, buildResolvers(long)).unresolved[0].among.length, 2);
});
test('an unknown word in a list of ids is named too; an id and a merge tag pass', () => {
  const go = (value) => resolveIR({ triggers: [{ type: 't', filters: [{ field: 'form.id', value }] }] }, buildResolvers(LISTS)).unresolved.map((u) => u.name); assert.deepEqual(go(['Ghost', id(9, 'f')]), ['Ghost']); assert.deepEqual(go([id(9, 'f')]), []);
});

test('a list for a field of an app that ends in ".id" goes out as it is; one value there, and our own fields, are judged as before', () => {
  const go = (field, value, type = 'app_trigger') => resolveIR({ triggers: [{ ...(type ? { type } : {}), filters: [{ field, value }] }] }, buildResolvers(LISTS)).unresolved.map((u) => u.where);
  assert.deepEqual(go('payload.sender.id', ['ada', 'bob']), []); assert.deepEqual(go('payload.sender.id', 'ada'), ['trigger app_trigger filter payload.sender.id']); assert.deepEqual(go('form.id', ['Ghost']), ['trigger app_trigger filter form.id']);
  assert.deepEqual(go('form.id', 'Ghost', null), ['trigger filter form.id'], 'a changed trigger names no type');
});

test('two workflows with one name: their folders are read then, and only then', async () => {
  const rows = [{ _id: id(1, 'w'), name: 'Welcome', type: 'workflow', status: 'draft', parentId: id(1, 'd'), updatedAt: '2026-11-02T10:00:00.000Z' }, { _id: id(2, 'w'), name: 'Welcome', type: 'workflow', status: 'published', parentId: id(2, 'd'), updatedAt: '2026-12-01T10:00:00.000Z' }, { _id: id(3, 'w'), name: 'Alone', type: 'workflow', status: 'draft', parentId: null }];
  const go = async (name, folders = [{ _id: id(1, 'd'), name: 'Old', type: 'directory' }]) => { const asked = []; const lists = accountLists({ loc: 'LOC', call: async (_method, path) => { asked.push(new URL(path, 'https://x.example').searchParams.get('type')); return { ok: true, status: 200, json: { count: 3, rows: asked.at(-1) === 'directory' ? folders : rows } }; } }); const probe = (l) => resolveIR({ graph: [step('add_to_workflow', { workflow: name })] }, buildResolvers(l)); await lists.readFor(probe); return { asked, lists, unresolved: probe(lists.rows()).unresolved }; };
  assert.deepEqual((await go('Alone')).asked, ['workflow']); const two = await go('Welcome'); assert.deepEqual(two.asked, ['workflow', 'directory']);
  assert.deepEqual(two.unresolved[0].among, [`${id(2, 'w')} (published, folder "${id(2, 'd')}", changed 2026-12-01)`, `${id(1, 'w')} (draft, folder "Old", changed 2026-11-02)`], 'a folder without a name keeps its id');
  assert.equal(/updatedAt|about|changed/.test(JSON.stringify(two.lists.rows())), false); assert.deepEqual((await go('Welcome', [{ _id: id(1, 'd'), name: 'Old', type: 'directory' }, ...rows])).lists.rows().workflowFolders.map((f) => f.name), ['Old'], 'a service that ignores the type'); assert.equal('workflowFolders' in JSON.parse(JSON.stringify(two.lists.rows())), false, 'no answer that prints the lists grows'); assert.deepEqual(two.lists.unreadable, []);
});
