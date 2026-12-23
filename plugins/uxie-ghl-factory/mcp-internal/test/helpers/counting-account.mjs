// An account in memory that counts what a tool asks of it, and five kinds of workflow to build and to edit (bl-1572).
import { TOOLS } from '../../core/tools.mjs';

const LISTS = {
  '/opportunities/pipelines': { pipelines: [{ id: 'pipeSales0000000001', name: 'Sales', stages: [{ id: 'stageNew00000000001', name: 'New' }, { id: 'stageWon00000000001', name: 'Won' }] }] },
  '/calendars/': { calendars: [{ id: 'calendarIntro0000001', name: 'Intro call' }] },
  '/users/': { users: [{ id: 'userAda0000000000001', firstName: 'Ada', lastName: 'Example', name: 'Ada Example', email: 'ada@example.com', deleted: false }] },
  '/forms/': { forms: [{ id: 'formContact000000001', name: 'Contact form' }] },
  '/locations/LOC/customFields/search': { customFields: [{ id: 'fieldBudget000000001', name: 'Budget', fieldKey: 'contact.budget', dataType: 'TEXT', model: 'contact' }] },
  '/locations/LOC/customValues': { customValues: [{ id: 'valueBrand0000000001', name: 'Brand', fieldKey: '{{ custom_values.brand }}' }] },
  '/workflow/LOC/list': { count: 1, rows: [{ _id: 'workflowOther0000001', name: 'Other workflow', type: 'workflow', status: 'draft' }] },
  '/membership/locations/LOC/offers': [{ id: 'offerCourse000000001', title: 'Course' }],
  '/links/': { links: [{ id: 'linkPrices0000000001', name: 'Prices', redirectTo: 'https://example.com' }] },
  '/workflows-marketplace/location/LOC/assets': { actions: [], triggers: [] },
  '/phone-system/numbers': { phoneNumbers: [{ value: '+15551234567', title: 'Main line' }] },
  '/workflow/LOC/email/location-email-provider': { type: 'default', provider: { domain: 'mail.example.com' } },
};

export function countingAccount({ refuses = null, unreadable = [], lists = {} } = {}) {
  const LISTS_OF = { ...LISTS, ...lists };
  const asked = [];
  const workflows = new Map();
  const triggers = [];
  const tags = [];
  const answer = (json, status = 200) => ({ status, ok: status < 300, json: structuredClone(json) });
  const call = async (method, path, body) => {
    const [route, query = ''] = path.split('?');
    asked.push({ method, path, route, body });
    if (unreadable.includes(route)) return answer({ message: 'not now' }, 503);
    if (method === 'GET' && LISTS_OF[route]) return answer(LISTS_OF[route]);
    if (method === 'GET' && route === '/locations/LOC/tags') return answer({ tags });
    if (method === 'POST' && route === '/locations/LOC/tags') { tags.push({ id: `tag${tags.length}`, name: body.name }); return answer({ name: body.name }, 201); }
    if (route.endsWith('/validate-assets')) return answer({ errors: [], warnings: [] });
    if (route.endsWith('/validate-workflows')) return answer(refuses?.(body) ?? { valid: true });
    if (route.endsWith('/run-test')) return answer({ output: { ok: true }, hasError: false });
    if (method === 'POST' && route === '/workflow/LOC') { const id = `workflowNew000000000${workflows.size + 1}`; workflows.set(id, { ...body, id, _id: id, status: 'draft', version: 1 }); return answer({ id }, 201); }
    if (method === 'GET' && route === '/workflow/LOC/trigger') return answer({ triggers: triggers.filter((t) => t.workflow_id === new URLSearchParams(query).get('workflowId')) });
    if (method === 'POST' && route === '/workflow/LOC/trigger') { const { workflowId, ...rest } = body; triggers.push({ ...rest, workflow_id: workflowId, id: `trigger${triggers.length + 1}` }); return answer({ id: `trigger${triggers.length}` }, 201); }
    const [, id, last] = /^\/workflow\/LOC\/([^/]+)(\/auto-save)?$/.exec(route) ?? [];
    if (workflows.has(id) && method === 'GET') return answer(workflows.get(id));
    if (workflows.has(id) && method === 'PUT') { const was = workflows.get(id); workflows.set(id, { ...was, ...body, id, _id: id, status: last ? was.status : body.status ?? was.status, version: was.version + 1 }); return answer(workflows.get(id)); }
    return answer({ message: `no answer for ${method} ${route}` }, 404);
  };
  return { gw: { loc: 'LOC', uid: 'USER', call }, asked, workflows };
}

const tool = (name) => TOOLS.find((t) => t.name === name);
/** One call of a tool → {result, asked}: the requests of this call alone. */
export async function ask(account, name, args, state) {
  const from = account.asked.length;
  const result = await tool(name).handler({ locationId: 'LOC', ...args }, { state, makeGw: () => account.gw });
  return { result, asked: account.asked.slice(from) };
}
export const names = (asked) => asked.map((r) => `${r.method} ${r.route.replace(/workflowNew\d+/, '{id}')}`);

const act = (type, attributes, name = type) => ({ kind: 'action', type, name, attributes });
const tag = (name = 'a tag') => act('add_contact_tag', { tags: ['lead'] }, name);
const wait = (name = 'a wait') => ({ kind: 'wait', name, config: { unit: 'days', value: 1, when: 'after' } });
const mail = act('email', { subject: 'Hello {{contact.first_name}}', html: '<p>Hello</p>', from_name: 'Example', from_email: '' }, 'mail');
const deal = (then = []) => ({ kind: 'action', type: 'find_opportunity', name: 'find', find: { filters: [{ field: 'status', operator: 'eq', value: 'open' }] },
  onFound: [act('update_opportunity', { pipeline: 'Sales', stage: 'Won', status: 'won' }, 'won'), ...then], onNotFound: [act('create_opportunity', { name: 'Deal', pipeline: 'Sales', stage: 'New', status: 'open' }, 'deal')] });
const has = (field) => [{ conditionType: 'contact_detail', conditionSubType: field, conditionOperator: 'has_value' }];

/** name → {spec, ops(document)} */
export const KINDS = {
  empty: { spec: { name: 'Empty', triggers: [], graph: [] }, ops: () => [{ op: 'appendStep', step: wait('first') }] },
  'tag and wait': { spec: { name: 'Tag', triggers: [], graph: [tag(), wait()] }, ops: (id) => [{ op: 'insertAfter', afterId: id('a tag'), step: wait('second') }] },
  'form and e-mail': {
    spec: { name: 'Form', triggers: [{ type: 'form_submission', name: 'the form', filters: [{ field: 'form.id', operator: 'is-any-of', value: ['Contact form'] }] }], graph: [mail] },
    ops: (id) => [{ op: 'modifyStep', stepId: id('mail'), attrPatch: { subject: 'Hello again' } }],
  },
  opportunities: {
    spec: { name: 'Deal', triggers: [], graph: [deal()] },
    ops: (id) => [{ op: 'insertAfter', afterId: id('won'), step: act('update_opportunity', { pipeline: 'Sales', stage: 'New', status: 'open' }, 'open again') }],
  },
  large: {
    spec: { name: 'Large', triggers: [{ type: 'contact_tag', name: 'tagged', filters: [{ field: 'tagsAdded', operator: 'index-of-true', value: ['lead'] }] }], graph: [
      tag(), wait(), mail, act('sms', { body: 'Hello {{contact.first_name}}' }, 'text'), act('add_notes', { html: 'a note from {{custom_values.brand}}' }, 'note'),
      act('assign_user', { user: 'Ada Example' }, 'owner'), act('remove_contact_tag', { tags: ['old'] }, 'untag'), act('update_contact_field', { fields: [{ field: 'Budget', value: 'high', type: 'string' }] }, 'field'),
      act('webhook', { method: 'POST', url: 'https://example.com/hook' }, 'hook'), act('add_to_workflow', { workflow: 'Other workflow' }, 'other'), act('membership_grant_offer', { offer: 'Course' }, 'course'),
      { kind: 'loop', name: 'each', loopOver: 'range', startNumber: '1', endNumber: '3', body: [tag('in the loop')] },
      { kind: 'if_else', name: 'known', branches: [{ name: 'yes', conditions: has('email'), then: [act('dnd_contact', { dnd_contact: 'enable' }, 'quiet'), deal()] }, { name: 'no', else: true, then: [] }] },
    ] },
    ops: (id) => [{ op: 'insertAfter', afterId: id('hook'), step: act('assign_user', { user: 'Ada Example' }, 'owner again') }],
  },
};
