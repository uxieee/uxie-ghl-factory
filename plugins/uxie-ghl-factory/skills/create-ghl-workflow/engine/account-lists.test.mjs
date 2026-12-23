// A build reads the lists of an account that this workflow looks at, each once, and no other (bl-1572). A check that needs a list
// still has it: every kind of name and every check that uses a list is tried here with a name that only the account knows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountLists, askOnce, isAccountList, LIST_NAMES, unreadNote } from './account-lists.mjs';
import { ENTITY_REGISTRY } from './entities.mjs';
import { fetchEntities, orchestrate } from './orchestrate.mjs';
import { validateForWrite } from './write-validation.mjs';

const ID = (k) => k.padEnd(20, '0');
const ROWS = {
  pipelines: { pipelines: [{ id: ID('pipe'), name: 'Sales', stages: [{ id: ID('stage'), name: 'New' }] }] }, calendars: { calendars: [{ id: ID('cal'), name: 'Intro' }] },
  users: { users: [{ id: ID('user'), name: 'Ada Example', email: 'ada@example.com' }] }, forms: { forms: [{ id: ID('form'), name: 'Contact form' }] },
  customFields: { customFields: [{ id: ID('field'), name: 'Budget', fieldKey: 'contact.budget', dataType: 'TEXT', model: 'contact' }, { id: ID('date'), name: 'Renewal', fieldKey: 'contact.renewal', dataType: 'DATE', model: 'contact' }, { id: ID('opp'), name: 'Size', fieldKey: 'opportunity.size', dataType: 'TEXT', model: 'opportunity' }] },
  workflows: { count: 1, rows: [{ _id: ID('flow'), name: 'Other', type: 'workflow' }] }, customValues: { customValues: [{ id: ID('value'), name: 'Brand', fieldKey: '{{ custom_values.brand }}' }] },
  triggerLinks: { links: [{ id: ID('link'), name: 'Prices' }] }, offers: [{ id: ID('offer'), title: 'Course' }], membershipProducts: { products: [{ id: ID('course'), title: 'Lessons' }] },
  smsTemplates: { templates: [{ id: ID('sms'), name: 'Short', type: 'sms' }] }, emailTemplates: { builders: [{ id: ID('mail'), name: 'Long' }] }, products: { products: [{ _id: ID('prod'), name: 'Shoe' }] },
  phoneNumbers: { phoneNumbers: [{ value: '+15551234567', title: 'Main line' }] }, funnels: { funnels: [{ _id: ID('funnel'), name: 'Launch' }] }, fbPages: { pages: [{ facebookPageId: ID('page'), facebookPageName: 'Our page' }] },
  documentTemplates: { data: [{ _id: ID('doc'), name: 'Contract' }], total: 1 }, objects: { objects: [{ key: 'custom_objects.pet', id: ID('pet'), labels: { singular: 'Pet', plural: 'Pets' } }] },
  lostReasons: { lostReasons: [{ _id: ID('lost'), name: 'Too expensive' }], total: 1 }, callDispositions: { data: [{ id: ID('disp'), name: 'Booked' }] },
};
const nameOf = (path) => { const route = path.split('?')[0]; return ENTITY_REGISTRY.find((e) => e.path('LOC').split('?')[0] === route)?.key ?? (/^\/(voice-ai\/agents|ai-employees)/.test(route) ? 'agents' : null); };

function account({ fails = [], answers = {} } = {}) {
  const asked = []; let steps = [];
  const call = async (method, path, body) => {
    asked.push({ method, path, body });
    const name = method === 'GET' ? nameOf(path) : null;
    if (fails.includes(name)) return { ok: false, status: 503, json: {} };
    const other = answers[path.split('?')[0]] ?? answers[name];
    if (other instanceof Error) throw other;
    if (other) return { ok: false, status: other, json: {} };
    if (name === 'agents') return { ok: true, status: 200, json: { agents: path.includes('voice') ? [{ id: ID('agent'), name: 'Front desk' }] : [] } };
    if (name) return { ok: true, status: 200, json: structuredClone(ROWS[name] ?? {}) };
    if (path.endsWith('/tags')) return { ok: true, status: 200, json: { tags: [{ name: 'lead' }] } };
    if (method === 'PUT' && path.endsWith('/auto-save')) { steps = body.workflowData.templates; return { ok: true, status: 200, json: {} }; }
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID?')) return { ok: true, status: 200, json: { status: 'draft', workflowData: { templates: steps } } };
    if (method === 'GET' && path.startsWith('/workflow/LOC/trigger?')) return { ok: true, status: 200, json: { triggers: [] } };
    return { ok: true, status: 200, json: method === 'POST' && path === '/workflow/LOC' ? { id: 'WID' } : path.endsWith('/validate-workflows') ? { valid: true } : { errors: [], warnings: [] } };
  };
  return { gw: { loc: 'LOC', uid: 'USER', call }, asked, lists: () => asked.filter((r) => r.method === 'GET').map((r) => nameOf(r.path)).filter(Boolean) };
}
const act = (type, attributes, more = {}) => ({ kind: 'action', type, name: type, attributes, ...more });
const note = (html) => act('add_notes', { html });
const build = async (spec, opts = {}, how = {}) => { const a = account(how); const report = await orchestrate({ name: 'W', triggers: [], graph: [], ...spec }, a.gw, opts); return { report, asked: a.asked, lists: [...new Set(a.lists())].sort(), all: a.lists() }; };
const filter = (type, field, value) => ({ triggers: [{ type, name: 'T', filters: [{ field, operator: 'is-any-of', value }] }] });
const has = (conditionSubType) => ({ graph: [{ kind: 'if_else', name: 'C', branches: [{ name: 'yes', conditions: [{ conditionType: 'contact_detail', conditionSubType, conditionOperator: 'has_value' }], then: [] }, { name: 'no', else: true, then: [] }] }] });
const deal = (attributes) => ({ graph: [{ ...act('find_opportunity', {}), find: { filters: [{ field: 'status', operator: 'eq', value: 'open' }] }, onFound: [act('update_opportunity', attributes)], onNotFound: [] }] });

test('no step and no trigger: no list is read', async () => {
  for (const graph of [[], [act('add_contact_tag', { tags: ['lead'] }), { kind: 'wait', name: 'w', config: { unit: 'days', value: 1, when: 'after' } }], [note('{{contact.first_name}} {{location.name}}')]]) {
    const { report, lists } = await build({ graph });
    assert.equal(report.aborted, null);
    assert.deepEqual(lists, []);
    assert.deepEqual(report.resolvedFrom, {});
  }
});

/** [what the spec names, the one list, what the build stores or says when it has the list, the same spec with an unknown name] */
const NAMES = {
  'a pipeline and its stage': [deal({ pipeline: 'Sales', stage: 'New', status: 'open' }), ['pipelines'], ID('stage')],
  'a lost reason': [deal({ pipelineId: ID('pipe'), status: 'lost', lostReason: 'Too expensive' }), ['lostReasons', 'pipelines'], ID('lost')],
  'a user': [{ graph: [act('assign_user', { user: 'ada@example.com' })] }, ['users'], ID('user')],
  'a workflow': [{ graph: [act('add_to_workflow', { workflow: 'Other' })] }, ['workflows'], ID('flow')],
  'an offer': [{ graph: [act('membership_grant_offer', { offer: 'Course' })] }, ['offers'], ID('offer')],
  'a custom value to write': [{ graph: [act('update_custom_value', { customValue: 'Brand', new_value: 'x' })] }, ['customValues'], ID('value')],
  'a custom field to write': [{ graph: [act('update_contact_field', { fields: [{ field: 'Budget', value: 'x' }] })] }, ['customFields'], ID('field')],
  'a text template': [{ graph: [act('sms', { template: 'Short', body: 'x' })] }, ['phoneNumbers', 'smsTemplates'], ID('sms')],
  'an e-mail template': [{ graph: [act('email', { template: 'Long', subject: 'x' })] }, ['emailTemplates'], ID('mail')],
  'a phone agent': [{ graph: [act('voice_ai_outbound_call', { agent: 'Front desk', fromPhoneNumber: '+15551234567' })] }, ['agents', 'agents'], ID('agent')],
  'a form in a filter': [filter('form_submission', 'form.id', ['Contact form']), ['forms'], ID('form')],
  'a calendar in a filter': [filter('appointment', 'calendar.id', ['Intro']), ['calendars'], ID('cal')],
  'a link in a filter': [filter('trigger_link', 'link.id', ['Prices']), ['triggerLinks'], ID('link')],
  'a page in a filter': [filter('facebook_lead_gen', 'facebook.pageId', ['Our page']), ['fbPages'], ID('page')],
};
for (const [what, [spec, needs, stored]] of Object.entries(NAMES)) {
  test(`${what}: only its list is read, once, and the name becomes the id`, async () => {
    const { report, asked, all } = await build(spec, { ignoreAssetErrors: true, skipWorkflowRules: true, allowValidationFailure: true });
    assert.equal(report.aborted, null);
    assert.deepEqual([...all].sort(), needs, 'each list once (agents: two products)');
    assert.ok(JSON.stringify(asked.filter((r) => r.method !== 'GET')).includes(stored), 'the id is in what is written');
    assert.deepEqual(Object.keys(report.resolvedFrom).sort(), [...new Set(needs)].filter((k) => k !== 'phoneNumbers'), 'the numbers are read by the check of the account, not for a name');
  });
}

/** Checks that look at a list without a name to resolve: [a spec with something the account has, with something it has not, the list, the refusal] */
const CHECKS = {
  'a tag of a custom field': [{ graph: [note('{{contact.budget}}')] }, { graph: [note('{{contact.budgett}}')] }, 'customFields', /MERGE_TAG_UNKNOWN/],
  'a tag of a custom value': [{ graph: [note('{{custom_values.brand}}')] }, { graph: [note('{{custom_values.brandd}}')] }, 'customValues', /MERGE_TAG_UNKNOWN/],
  'a condition on a custom field': [has(ID('field')), has(ID('nofield')), 'customFields', /IFELSE_VOCAB/],
  'a custom field of an opportunity': [deal({ pipelineId: ID('pipe'), updates: [{ field: ID('opp'), value: 'x' }] }), deal({ pipelineId: ID('pipe'), updates: [{ field: ID('noopp'), value: 'x' }] }), 'customFields', /OPP_FIELD_UNKNOWN/],
  'the date field of a reminder': [{ triggers: [{ type: 'custom_date_reminder', name: 'T', config: { field: 'Renewal' } }] }, { triggers: [{ type: 'custom_date_reminder', name: 'T', config: { field: 'Renewall' } }] }, 'customFields', /UNRESOLVED_NAME/],
};
for (const [what, [good, bad, list, refusal]] of Object.entries(CHECKS)) {
  test(`${what}: the list is read, and an unknown one is refused as before`, async () => {
    const right = await build(good, { skipWorkflowRules: true });
    assert.equal(right.report.aborted, null);
    assert.ok(right.lists.includes(list), `read: ${right.lists}`);
    assert.equal(right.all.filter((x) => x === list).length, 1);
    const wrong = await build(bad, { skipWorkflowRules: true });
    assert.match(wrong.report.aborted ?? 'built', refusal);
    assert.ok(wrong.lists.includes(list));
    assert.ok(!wrong.asked.some((r) => r.method !== 'GET'), 'nothing was sent');
  });
}

test('a call result that the account does not have is still named, and a known one is not', async () => {
  const spec = (value) => ({ triggers: [{ type: 'call_status', name: 'T', filters: [{ field: 'custom_disposition', operator: 'is-any-of', value: [value] }] }] });
  const said = async (value) => { const { report, lists } = await build(spec(value), { skipWorkflowRules: true }); assert.deepEqual(lists, ['callDispositions']); return report.warnings.some((w) => /TRIGGER_DISPOSITION_UNKNOWN/.test(w)); };
  assert.deepEqual([await said('Bookedd'), await said('Booked')], [true, false]);
});

test('an id of a pipeline that the account does not have is still named after the build', async () => {
  const said = async (pipelineId) => { const { report, lists } = await build(deal({ pipelineId, stageId: ID('stage'), status: 'open' })); assert.deepEqual(lists, ['pipelines']); return report.warnings.filter((w) => /matches nothing in this account's pipelines/.test(w)).length; };
  assert.deepEqual([await said(ID('pipe')), await said(ID('nopipe'))], [0, 1]);
});

test('an unknown name is refused, and a list that could not be read is named; one that nobody looked at is not', async () => {
  const spec = { graph: [act('assign_user', { user: 'Nobody' })] };
  const missing = await build(spec, {}, { fails: ['forms'] });
  assert.match(missing.report.aborted, /Missing account dependencies: Nobody \(assign_user\.user\)/);
  assert.doesNotMatch(missing.report.aborted, /could not be READ/);
  const blind = await build(spec, {}, { fails: ['users', 'forms'] });
  assert.match(blind.report.aborted, /could not be READ[^]*users \(HTTP 503\)/);
  assert.deepEqual(blind.report.unreadableEntities, [{ key: 'users', status: 503 }]);
});

test('an agent that is not found while the agent lists do not answer: the lists are named, so that nobody creates the agent again', async () => {
  const spec = { graph: [act('voice_ai_outbound_call', { agent: 'Front desk', fromPhoneNumber: '+15551234567' })] };
  const [VOICE, CHAT] = ['/voice-ai/agents', '/ai-employees/employees/search'];
  const run = async (answers) => { const { report } = await build(spec, {}, { answers }); return [report.aborted, report.unreadableEntities]; };
  for (const [answers, said, entry] of [
    [{ agents: 429 }, 'agents (HTTP 429)', { key: 'agents', status: 429 }],
    [{ agents: 500 }, 'agents (HTTP 500)', { key: 'agents', status: 500 }],
    [{ agents: new Error('socket hang up') }, 'agents (no response)', { key: 'agents', status: null, error: 'socket hang up' }],
    [{ [VOICE]: 429, [CHAT]: 404 }, 'agents (HTTP 429)', { key: 'agents', status: 429 }],
    [{ [VOICE]: 429 }, 'agents (HTTP 429)', { key: 'agents', status: 429 }],
  ]) {
    const [aborted, unread] = await run(answers);
    assert.ok(aborted.includes(`Missing account dependencies: Front desk (voice_ai_outbound_call.agent)`), aborted);
    assert.ok(aborted.endsWith(`NOTE: these account lists could not be READ, so a name above may exist and simply be unseen: ${said}.`), aborted);
    assert.deepEqual(unread, [entry]);
  }
  // 404: this account does not have the product. That is an answer.
  for (const answers of [{ agents: 404 }, { [VOICE]: 404 }]) {
    const [aborted, unread] = await run(answers);
    if (answers.agents) { assert.match(aborted, /Front desk/); assert.doesNotMatch(aborted, /could not be READ/); }
    assert.equal(unread, undefined);
  }
  assert.equal((await run({ [CHAT]: 429 }))[0], null, 'found in the other list');
  assert.deepEqual((await fetchEntities(account({ answers: { agents: 429 } }).gw)).unreadable, [{ key: 'agents', status: 429 }]);
});

test('a number named by its title: the list that gives the number is the one that the check of the account uses', async () => {
  const { report, all, asked } = await build({ settings: { senderAddress: { from_number: 'Main line' } }, graph: [act('sms', { body: 'Hello' })] });
  assert.equal(report.aborted, null);
  assert.deepEqual(all, ['phoneNumbers']);
  assert.ok(JSON.stringify(asked.filter((r) => r.method === 'PUT')).includes('+15551234567'));
  assert.equal(report.readiness.find((c) => c.key === 'sms_number')?.ok, true);
});

test('an answer that leads to another list: that one is read too', async () => {
  const a = account(); const lists = accountLists(a.gw); const runs = [];
  await lists.readFor((rows) => { runs.push(1); if (rows.pipelines.some((p) => p.name === 'Sales')) rows.users.find(() => false); });
  assert.deepEqual([a.lists(), runs.length, [...lists.read.keys()]], [['pipelines', 'users'], 3, ['pipelines', 'users']]);
  await lists.readFor((rows) => { rows.pipelines.length; rows.users.length; Array.isArray(rows.forms); });
  assert.deepEqual(a.lists(), ['pipelines', 'users'], 'known lists, and one that is only passed on, are not read');
  assert.deepEqual(lists.rows().forms, []);
});

test('code that stops at a list, or at something else, ends too', async () => {
  const a = account(); const lists = accountLists(a.gw);
  await lists.readFor((rows) => { if (!rows.users.length) throw new Error('no users'); throw new Error('another fault'); });
  await lists.readFor(() => { throw new Error('a fault before any list'); });
  assert.deepEqual(a.lists(), ['users']);
});

test('another way to read a list: undefined stays undefined, and what it throws comes out', async () => {
  const lists = accountLists({ ...account().gw, readers: { customFields: async () => undefined, users: async () => { throw new Error('lost'); } } });
  let last;
  await lists.readFor((rows) => { last = rows.customFields; rows.customFields?.length; });
  assert.deepEqual([last, lists.rows().customFields, unreadNote(lists.unreadable)], [undefined, undefined, ' NOTE: these account lists could not be READ, so a name above may exist and simply be unseen: customFields (no usable answer).']);
  await assert.rejects(lists.readFor((rows) => rows.users.length), /lost/);
});

test('one answer for each list; a workflow is asked for again, and so is a list whose read failed', async () => {
  let n = 0; let down = true;
  const call = async (method, path) => { n += 1; return { ok: !(down && path.startsWith('/users/')), n }; };
  const ask = askOnce(call, isAccountList('LOC'));
  const two = async (method, path) => { const from = n; await Promise.all([ask(method, path), ask(method, path)]); await ask(method, path); return n - from; };
  assert.deepEqual([await two('GET', '/calendars/?locationId=LOC'), await two('GET', '/workflows-marketplace/location/LOC/assets?workflowTypes=x'), await two('GET', '/workflow/LOC/WID?x=1'), await two('GET', '/workflow/LOC/trigger?workflowId=W'), await two('GET', '/locations/LOC/tags'), await two('POST', '/calendars/?locationId=LOC')], [1, 1, 3, 3, 3, 3]);
  assert.equal(await two('GET', '/users/?locationId=LOC'), 2, 'asked again after the failure');
  down = false; await ask('GET', '/users/?locationId=LOC'); assert.equal(await two('GET', '/users/?locationId=LOC'), 0);
});

test('a GET that says more than its path (a body, another host) is passed on as it is', async () => {
  const got = [];
  const ask = askOnce(async (...request) => { got.push(request); return { ok: true }; }, isAccountList('LOC'));
  const path = '/calendars/?locationId=LOC';
  for (const more of [[undefined, 'https://other.example.com'], [undefined, 'https://other.example.com'], [{ a: 1 }], []]) await ask('GET', path, ...more);
  assert.deepEqual(got, [['GET', path, undefined, 'https://other.example.com'], ['GET', path, undefined, 'https://other.example.com'], ['GET', path, { a: 1 }], ['GET', path]]);
});

test('a tool that shows every list still gets every list', async () => {
  const a = account(); const all = await fetchEntities(a.gw);
  assert.deepEqual(Object.keys(all).sort(), [...LIST_NAMES].sort());
  assert.deepEqual([...new Set(a.lists())].sort(), LIST_NAMES.filter((k) => k !== 'eventTickets').sort(), 'events and their tickets are one request');
  assert.equal(new Set(a.asked.map((r) => r.path)).size, a.asked.length, 'no path twice');
});

test('the stored document is judged only when HighLevel finds a fault in the new one', async () => {
  const fault = { valid: false, errorMessage: 'x', errorMetadata: { validationType: 'structural', errors: [{ message: 'old fault', stepId: 's' }] } };
  const run = async (answer, stored) => { let n = 0; const v = await validateForWrite({ call: async () => ({ ok: true, json: answer }), loc: 'LOC', wid: 'WID', document: { workflowData: { templates: [] } }, baseline: async () => { n += 1; return stored; }, intent: 'edit' }); return [n, v.blockedLayers.includes('server'), v.preExisting]; };
  assert.deepEqual(await run({ valid: true }, null), [0, false, 0]);
  const [asked, blocked] = await run(fault, { ran: true, valid: true, findings: [] });
  assert.deepEqual([asked, blocked], [1, true]);
  const same = await validateForWrite({ call: async () => ({ ok: true, json: fault }), loc: 'LOC', wid: 'WID', document: { workflowData: { templates: [] } }, intent: 'edit' });
  assert.deepEqual((await run(fault, { ran: true, valid: false, findings: same.server.findings })).slice(0, 2), [1, false], 'a fault that was there before does not block');
});
