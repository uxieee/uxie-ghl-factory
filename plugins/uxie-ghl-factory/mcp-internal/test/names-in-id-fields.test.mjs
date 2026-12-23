// bl-1595 through the tools: a name in an id field becomes the id in a build, in an added step and in a changed step, or the call is refused before any write.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name), PIPE = 'PipeSales00000000001', STAGE = 'StageNew000000000001', CAL = 'CalendarDisc00000001', MIA = 'UserMiaLee0000000001', FLOW = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001', ST = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002', ST2 = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
const LISTS = { '/opportunities/pipelines': { pipelines: [{ id: PIPE, name: 'Sales', stages: [{ id: STAGE, name: 'New' }] }] }, '/calendars/': { calendars: [{ id: CAL, name: 'Discovery', isActive: true }] }, '/users/': { users: [{ id: MIA, name: 'Mia Lee', email: 'mia@example.com' }] }, '/workflow/LOC/list': { rows: [{ _id: FLOW, name: 'Welcome', status: 'draft' }], count: 1 } };
/** A small account. `fails`: the list that nobody can read. */
function world({ templates = [], fails = null } = {}) {
  const calls = []; let doc = { _id: 'WID', id: 'WID', locationId: 'LOC', name: 'W', status: 'draft', version: 3, allowMultiple: true, allowMultipleOpportunity: true, workflowData: { templates } };
  const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) });
  const call = async (method, path, body) => { const p = path.split('?')[0]; calls.push({ method, path: p, search: path.includes('search='), body: structuredClone(body) });
    if (method === 'GET' && p === fails) return j({ message: 'no' }, 500); if (method === 'GET' && LISTS[p]) return j(LISTS[p]); if (/validate-assets$/.test(p)) return j({ errors: [], warnings: [] }); if (/validate-workflows$/.test(p)) return j({ valid: true, errors: [], warnings: [] });
    if (p === '/workflow/LOC/trigger') return j(method === 'GET' ? [] : { id: 'T1' }); if (p === '/workflow/LOC' && method === 'POST') return j({ id: 'WID' }, 201); if (p.startsWith('/workflow/LOC/WID')) { if (method === 'PUT') doc = { ...doc, ...body, version: doc.version + 1 }; return j(doc); } if (p === '/workflow/LOC/change-status') return j({}); return j(/customFields/.test(p) ? { customFields: [] } : /customValues/.test(p) ? { customValues: [] } : /tags$/.test(p) ? { tags: [] } : {}); };
  const deps = { state: { tokenFile: '/x' }, sleep: async () => {}, makeGw: () => ({ loc: 'LOC', uid: 'U', companyId: 'C', call, readBackUntil: async (f) => { const hit = await f(1); return { hit, attempts: 1, last: hit }; } }) };
  return { calls, deps, writes: () => calls.filter((c) => c.method !== 'GET' && !/validate-/.test(c.path)), /** The whole list; a build also searches for its own name. */
    reads: (p) => calls.filter((c) => c.method === 'GET' && c.path === p && !c.search).length, saved: () => doc.workflowData.templates };
}
const card = (over = {}) => ({ type: 'create_opportunity', name: 'Card', attributes: { pipelineId: 'Sales', stageId: 'New', name: 'x', status: 'open', ...over } }), assign = (who) => ({ type: 'assign_user', name: 'Assign', attributes: { user_list: [who] } });
const build = (steps, w, more = {}) => tool('build_workflow').handler({ locationId: 'LOC', confirm: true, spec: { name: 'W', triggers: [], graph: steps.map((s, i) => ({ ref: `s${i}`, kind: 'action', ...s })) }, ...more }, w.deps);
const edit = (ops, w, more = {}) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops, ...more }, w.deps);
const stored = (id, type, attributes, more = {}) => ({ id, type, name: `Step ${type}`, order: 0, next: null, parentKey: null, attributes: { type, ...attributes }, ...more });

test('a build and an added step save the ids; each list is read once, also for many steps, and no list for a step with ids', async () => {
  const steps = [card(), card(), assign('Mia Lee'), assign('mia@example.com'), { type: 'add_to_workflow', name: 'Go', attributes: { workflow_id: 'Welcome' } }], want = [PIPE, PIPE, MIA, MIA, FLOW], ids = (w) => w.saved().filter((s) => s.id !== ST).map((s) => s.attributes.pipeline_id ?? s.attributes.user_list?.[0] ?? s.attributes.workflow_id);
  const b = world(); await build(steps, b); assert.deepEqual(ids(b), want); const e = world({ templates: [stored(ST, 'add_contact_tag', { tags: ['a'] })] }), r = await edit(steps.map((step) => ({ op: 'appendStep', step })), e); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.deepEqual(ids(e), want);
  for (const w of [b, e]) for (const list of ['/opportunities/pipelines', '/users/', '/workflow/LOC/list']) assert.equal(w.reads(list), 1, list);
  const plain = world(); await build([card({ pipelineId: PIPE, stageId: STAGE }), assign(MIA)], plain); assert.deepEqual([plain.reads('/opportunities/pipelines'), plain.reads('/users/')], [0, 0]);
});

test('no match, two matches and a list that nobody can read: refused before any write, with names and ids', async () => {
  const say = (r) => `${r.detail ?? ''} ${r.remediation ?? ''}`, tag = [stored(ST, 'add_contact_tag', { tags: ['a'] })];
  for (const go of [(step, w) => build([step], w), (step, w) => edit([{ op: 'appendStep', step }], w)]) {
    const none = world({ templates: tag }), r = await go(card({ pipelineId: 'Slaes' }), none); assert.equal(r.ok, false); assert.match(say(r), new RegExp(`Slaes.*the account has: "Sales" = ${PIPE}`)); assert.deepEqual(none.writes(), []);
    const blind = world({ templates: tag, fails: '/opportunities/pipelines' }), b = await go(card(), blind); assert.equal(b.ok, false); assert.match(say(b), /could not be READ.*pipelines \(HTTP 500\)/); assert.deepEqual(blind.writes(), []);
    const byId = world({ templates: tag, fails: '/opportunities/pipelines' }); await go(card({ pipelineId: PIPE, stageId: STAGE }), byId); assert.ok(byId.writes().length, 'an id needs no list');
  }
  const twice = LISTS['/users/'].users; LISTS['/users/'].users = [...twice, { id: 'UserMiaTwo0000000001', name: 'Mia Lee', email: 'mia.two@example.com' }]; try { const w = world({ templates: tag }), r = await edit([{ op: 'appendStep', step: assign('Mia Lee') }], w); assert.match(r.detail, /2 have this name: mia@example\.com; mia\.two@example\.com; write one of these/); assert.deepEqual(w.writes(), []); } finally { LISTS['/users/'].users = twice; }
});

test('a changed step: the id is saved, no key for the name stays, and an old name in another step stays as it was', async () => {
  const old = stored(ST2, 'remove_opportunity', { pipeline_id: 'An old name', opportunity_to_be_found: 'any' }, { order: 1, parentKey: ST }), change = async (type, attributes, attrPatch) => { const w = world({ templates: [stored(ST, type, attributes, { next: ST2 }), old] }), r = await edit([{ op: 'modifyStep', stepId: ST, attrPatch }], w); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(w.saved().find((s) => s.id === ST2).attributes.pipeline_id, 'An old name'); return w.saved().find((s) => s.id === ST).attributes; };
  const other = 'UserOther00000000001'; for (const patch of [{ user_list: ['Mia Lee'] }, { user: 'Mia Lee' }]) { const a = await change('assign_user', { user_list: [other], only_unassigned_contact: false }, patch); assert.deepEqual([a.user_list, 'user' in a], [[MIA], false]); }
  for (const patch of [{ calendarId: 'Discovery' }, { calendar: 'Discovery' }]) { const a = await change('appointment_booking', { calendarId: CAL, startDateTime: '2027-01-01T10:00:00Z' }, patch); assert.deepEqual([a.calendarId, 'calendar' in a], [CAL, false]); }
});

test('ignoreUnresolved writes it anyway, and the answer says so', async () => { const w = world({ templates: [stored(ST, 'add_contact_tag', { tags: ['a'] })] }), r = await edit([{ op: 'appendStep', step: assign('Nobody') }], w, { ignoreUnresolved: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.ok(r.data.warnings.some((x) => /UNRESOLVED \(ignored\): assign_user\.user_list 'Nobody'/.test(x))); });
