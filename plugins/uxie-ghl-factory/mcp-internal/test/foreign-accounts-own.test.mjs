// bl-1578: the limit to one account must not stop correct work. A workflow that came with a snapshot can hold an old link of the account where
// it was made. Every tool still reads, checks, changes and restores it, and none of them
// brings such an id to a new place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { registerTools } from '../core/tools.mjs';
import { tempDir } from './_tmp.mjs';
import { funnels, workflows } from './helpers/public-fakes.mjs';
import { AT, pageOf, para, savedPage } from './helpers/page-fake.mjs';

const OTHER = 'LocOther000000000003', NOBODY = 'LocNobody00000000009', link = (id) => `see https://app.example.com/v2/location/${id}/contacts`;
const clone = (v) => structuredClone(v), text = (r) => JSON.stringify(r).slice(0, 700), writes = (a) => a.calls.filter((c) => c.method !== 'GET' && !/\/validate-|run-test/.test(c.path)).map((c) => `${c.method} ${c.path.split('?')[0]}`);
const TRIGGER = { id: 'ta', type: 'contact_tag', name: 'A', active: false, workflow_id: 'WID', conditions: [{ operator: 'index-of-true', field: 'tagsAdded', value: 'a', title: 'Tag', type: 'select' }], actions: [{ workflow_id: 'WID', type: 'add_to_workflow' }] };
/** The shared fake has short names, and the guard looks at ids that look real: so they are changed on the way in and out. */
const REAL = { LOC: 'LocMine0000000000001', WID: '11111111-2222-4333-8444-555555555555', NEW: '66666666-2222-4333-8444-555555555555', ta: 'Trigger0000000000001' };
const real = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v).replace(/"(LOC|WID|NEW|ta)"/g, (_, k) => `"${REAL[k]}"`)));
const short = (v) => (v === undefined ? v : JSON.parse(Object.entries(REAL).reduce((text, [k, id]) => text.replaceAll(id, k), JSON.stringify(v))));
/** Our workflow in a server that is bound to its account. `put(doc, trigger, version)` places the old id; the login reaches the account OTHER too. */
function bound(put = () => {}) {
  const a = workflows({ triggers: [TRIGGER] }), { doc, triggers } = a.db, inner = a.gw.call, yes = (json) => ({ ok: true, status: 200, json: clone(json) });
  const version = { _id: 'WID-3', version: 3, status: 'published', name: 'W', workflowData: clone(doc.workflowData), triggersData: [clone(TRIGGER)], meta: {} }; put(doc, triggers[0], version);
  const answer = async (method, path, body) => {
    if (path.startsWith('/users/')) return yes({ roles: { locationIds: [OTHER] } }); if (path.endsWith('/history-by-number/3')) return yes(version); if (method === 'GET' && path === '/workflow/LOC/WID') return yes(doc);
    const trigger = method === 'PUT' && triggers.find((t) => path.split('?')[0] === `/workflow/LOC/trigger/${t.id}`); if (trigger) { a.calls.push({ method, path, body }); return yes(Object.assign(trigger, clone(body))); }      // the shared fake stores no change of a trigger
    const r = await inner(method, path, body); if (body?.status === 'published') for (const t of triggers) t.active = true; return r;
  };
  a.gw.call = async (method, path, body) => { const r = await answer(method, short(path), short(body)); return { ...r, json: real(r.json) }; }; a.gw.loc = REAL.LOC;
  a.deps.state.allowedLocations = new Set([REAL.LOC]); const tools = {}; registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, a.deps);
  return { ...a, run: async (name, args) => JSON.parse((await tools[name]({ locationId: REAL.LOC, workflowId: REAL.WID, ...args })).content[0].text) };
}
const PLACES = {
  'a link in the text of a step': (id) => (doc, trigger, version) => { doc.workflowData.templates[0].name = link(id); version.workflowData = clone(doc.workflowData); },
  'the bare id in a step': (id) => (doc, trigger, version) => { doc.workflowData.templates[0].cat = id; version.workflowData = clone(doc.workflowData); },
  'a link in a trigger': (id) => (doc, trigger, version) => { trigger.conditions[0].title = link(id); version.triggersData = [clone(trigger)]; },
  'the bare id in a trigger': (id) => (doc, trigger, version) => { trigger.conditions[0].origin = { location_id: id }; version.triggersData = [clone(trigger)]; },
  'a trigger of today only': (id) => (doc, trigger) => { trigger.conditions[0].title = link(id); },
  'a step of the old version only': (id) => (doc, trigger, version) => { version.workflowData.templates[0].name = link(id); },
  'a trigger of the old version only': (id) => (doc, trigger, version) => { version.triggersData[0].conditions[0].title = link(id); },
};
const steps = (a, change = () => {}) => { const all = clone(a.db.doc.workflowData.templates); all[1].attributes.tags = ['a']; change(all); return all; };
const file = (a) => { const path = join(tempDir('own-'), 'steps.json'); writeFileSync(path, JSON.stringify(steps(a))); return path; };
const edit = (op, more = { confirm: true }) => (a) => a.run('edit_workflow', { ops: [op], ...more }), later = { op: 'modifyStep', stepId: 's2', attrPatch: { tags: ['a'] } };
const restore = (more) => (a) => a.run('restore_workflow_version', { workflowName: 'W', version: 3, ...more });
const CALLS = {
  'an edit of another step': edit(later), 'its preview': edit(later, {}), 'a copy of the step': edit({ op: 'duplicateStep', stepId: 's1' }),
  'a new name for the trigger': edit({ op: 'modifyTrigger', name: 'A', trigger: { name: 'B' } }), 'a copy of the trigger': edit({ op: 'duplicateTrigger', name: 'A' }), 'a new trigger': edit({ op: 'addTrigger', trigger: { type: 'contact_created', name: 'N' } }),
  'a repair': (a) => a.run('repair_workflow', { templates: steps(a), confirm: true }), 'its preview ': (a) => a.run('repair_workflow', { templates: steps(a) }), 'a repair from a file': (a) => a.run('repair_workflow', { templatesPath: file(a), confirm: true }),
  'a publish': (a) => a.run('publish_workflow', { confirm: true }), 'its preview  ': (a) => a.run('publish_workflow', {}), 'a check of the stored steps': (a) => a.run('validate_workflow', {}), 'a check of new steps': (a) => a.run('validate_workflow', { templates: steps(a) }), 'the health check': (a) => a.run('check_workflow', {}),
  'a restore': restore({ confirm: true }), 'the preview of a restore': restore({}), 'a new workflow from a version': restore({ asNewWorkflowName: 'W copy', confirm: true }),
};

for (const [what, call] of Object.entries(CALLS)) test(`an old id of another account in our own workflow does not stop ${what.trim()}`, async () => {
  for (const [where, place] of Object.entries(PLACES)) {
    const a = bound(place(OTHER)), base = bound(place(NOBODY)), got = await call(a), want = await call(base); assert.ok(want.ok || want.code === 'CONFIRM_REQUIRED', `${where}: ${text(want)}`);
    assert.notEqual(got.code, 'LOCATION_FORBIDDEN', `${where}: ${text(got)}`); assert.equal(got.otherAccount, undefined, where); assert.equal(got.ok, want.ok, `${where}: ${text(got)}`); assert.equal(got.code, want.code, where); assert.deepEqual(writes(a), writes(base), where);
  }
});

test('a tool does not bring the id to a new place, and it says so before anything is changed', async () => {
  const has = PLACES['a link in the text of a step'](OTHER), none = () => {}, moved = { op: 'modifyStep', stepId: 's2', attrPatch: { tags: [link(OTHER)] } }, trigger = { op: 'addTrigger', trigger: { type: 'contact_created', name: link(OTHER) } };
  for (const [what, put, call] of [
    ['an edit', none, edit(moved)], ['an edit, and another step holds it', has, edit(moved)], ['a preview', none, edit(moved, {})], ['a trigger', none, edit(trigger)], ['an edit and a trigger', none, (a) => a.run('edit_workflow', { ops: [later, trigger], confirm: true })],
    ['a repair', none, (a) => a.run('repair_workflow', { templates: steps(a, (all) => { all[1].name = link(OTHER); }), confirm: true })], ['a repair, at another place', has, (a) => a.run('repair_workflow', { templates: steps(a, (all) => { all[1].attributes.origin = OTHER; }), confirm: true })],
    ['a check', none, (a) => a.run('validate_workflow', { templates: steps(a, (all) => { all[1].name = link(OTHER); }) })],
  ]) { const a = bound(put), r = await call(a); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${what}: ${text(r)}`); assert.deepEqual(writes(a), [], what); assert.doesNotMatch(JSON.stringify(r), /LocOther/, what); }
});

test('a global section of another page of our funnel comes with the old link that it holds; the link in a new section is refused', async () => {
  const head = structuredClone((await savedPage([para(link(OTHER))])).db.page); Object.assign(head, { id: 'P2', pageId: 'P2' }); head.sections[0].isGlobal = true; const section = { globalSection: { id: head.sections[0].id, fromPageId: 'P2' } };
  const on = async (page, args) => { const inner = page.gw.call, tools = {}; page.gw.call = async (method, path, body) => (path.startsWith('/users/') ? { ok: true, status: 200, json: { roles: { locationIds: [OTHER] } } } : inner(method, path, body)); registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, page.deps); return JSON.parse((await tools.build_funnel_page({ ...AT, confirm: true, ...args })).content[0].text); };
  const fresh = pageOf({ others: { P2: head } }), built = await on(fresh, { sections: [section] }); assert.equal(built.ok, true, text(built)); assert.ok(JSON.stringify(fresh.db.page).includes(link(OTHER)));
  const stored = await savedPage([para('Own')], { others: { P2: head } }), added = await on(stored, { stepName: 'Terms', edits: [{ op: 'append-section', section }] }); assert.equal(added.ok, true, text(added)); assert.ok(JSON.stringify(stored.db.page).includes(link(OTHER)));
  for (const [page, args] of [[pageOf({ others: { P2: head } }), { sections: [para(link(OTHER))] }], [await savedPage([para('Own')], { others: { P2: head } }), { stepName: 'Terms', edits: [{ op: 'append-section', section: para(link(OTHER)) }] }]]) { const r = await on(page, args); assert.equal(r.code, 'LOCATION_FORBIDDEN', text(r)); assert.equal(JSON.stringify(page.db.page ?? '').includes(OTHER), false); }
});

test('bl-1591: a page whose compiled styles hold an old id outside a picture address is edited, written from a file and published; a new one in its styles is refused', async () => {
  const rule = (id) => ` .c-old{background-image:url(https://app.example.com/v2/location/${id}/a.png)} .o-${id}{color:red}`;
  const on = async (page, args) => { const inner = page.gw.call, tools = {}; page.gw.call = async (method, path, body) => (path.startsWith('/users/') ? { ok: true, status: 200, json: { roles: { locationIds: [OTHER] } } } : inner(method, path, body)); registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, page.deps); const run = async (name, more) => JSON.parse((await tools[name](more)).content[0].text); return run('build_funnel_page', { ...AT, stepName: 'Terms', confirm: true, ...(typeof args === 'function' ? await args(page, run) : args) }); };
  const stored = async (id, where = 'pageStyles') => { const p = await savedPage([para('Our shop', 'Second')]); if (where === 'pageStyles') p.db.page.pageStyles += rule(id); if (where === 'text') p.db.page.sections[0].elements[0].note = link(id); if (where === 'section') p.db.page.sections[0].general = { ...p.db.page.sections[0].general, sectionStyles: `${p.db.page.sections[0].general?.sectionStyles ?? ''}${rule(id)}` }; return p; };
  const TEXT = { edits: [{ op: 'replace-text', oldText: 'shop', newText: 'store' }] }, CSS = { edits: [{ op: 'page', appendCss: '.a{color:red}' }] }; const file = async (p, run) => { const path = join(tempDir('own-'), 'page.json'), r = await run('get_funnel', { locationId: AT.locationId, funnelId: 'F1', view: 'page', pageId: 'P1', writeTo: path }); assert.equal(r.ok, true, text(r)); const page = JSON.parse(readFileSync(path, 'utf8')); page.pageData.pageStyles = `.first{top:0}${page.pageData.pageStyles}`; writeFileSync(path, JSON.stringify(page)); return { contentPath: path }; };
  for (const [what, args] of [['a text', TEXT], ['more styles', CSS], ['a copy of an element', async (p) => ({ edits: [{ op: 'clone', nodeId: p.db.page.sections[0].elements.at(-1).id }] })], ['a file', file], ['a text, and publish', { ...TEXT, publish: true }]]) {
    const got = [], [a, b] = [await stored(OTHER), await stored(NOBODY)]; for (const p of [a, b]) got.push(await on(p, args)); const [r, want] = got;
    assert.equal(want.ok, true, `${what}: ${text(want)}`); assert.equal(r.ok, true, `${what}: ${text(r)}`); assert.equal(r.otherAccount, undefined, what); assert.ok(a.db.page.pageStyles.includes(OTHER), what); assert.equal(a.saves().length, 1);
  }
  const inSection = await stored(OTHER, 'section'), moved = await on(inSection, { edits: [{ op: 'page', customCss: rule(OTHER) }] }); assert.equal(moved.code, 'LOCATION_FORBIDDEN', 'own CSS is written by somebody, and the page did not hold it there'); assert.equal(inSection.saves().length, 0);
  const bring = async (p, run) => { const made = await file(p, run), page = JSON.parse(readFileSync(made.contentPath, 'utf8')); page.pageData.pageStyles += rule(OTHER); writeFileSync(made.contentPath, JSON.stringify(page)); return made; };
  for (const where of ['none', 'text']) { const p = await stored(OTHER, where), r = await on(p, bring); assert.equal(r.code, 'LOCATION_FORBIDDEN', `compiled styles, ${where}: ${text(r)}`); assert.equal(p.saves().length, 0); }
  for (const where of ['none', 'text']) { const p = await stored(OTHER, where), r = await on(p, { edits: [{ op: 'page', appendCss: rule(OTHER) }] }); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${where}: ${text(r)}`); assert.equal(p.saves().length, 0); assert.doesNotMatch(JSON.stringify(r), /LocOther/); }
});

test('the settings and the cookie banner of our own funnel are saved with the old link that they hold; a new one is refused', async () => {
  const account = () => { const a = funnels(), inner = a.gw.call, sent = [], tools = {}; let banner = { isCookieEnabled: true, msgDescription: 'We use cookies', policy: { url: link(OTHER) } }; Object.assign(a.db.funnel, { locationId: REAL.LOC, trackingCodeHead: `<!-- ${link(OTHER)} -->`, trackingCodeBody: '', isLivePaymentMode: true });
    a.gw.call = async (method, path, body) => { const yes = (json) => ({ ok: true, status: 200, json: clone(json) }); if (path.startsWith('/users/')) return yes({ roles: { locationIds: [OTHER] } }); if (path.startsWith('/funnels/funnel/cookie-consent')) { if (method !== 'GET') { sent.push(body); banner = body; } return yes(banner); } if (path === '/funnels/funnel/update-settings') { sent.push(body); Object.assign(a.db.funnel, { faviconUrl: body.faviconUrl, trackingCodeHead: body.headTrackingCode, trackingCodeBody: body.bodyTrackingCode }); return yes({}); } return inner(method, path, body); };
    a.deps.state.allowedLocations = new Set([REAL.LOC]); registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, a.deps); return { sent, run: async (args) => JSON.parse((await tools.edit_funnel({ locationId: REAL.LOC, funnelId: 'F1', confirm: true, ...args })).content[0].text) }; };
  for (const [args, kept] of [[{ op: 'settings', settings: { faviconUrl: 'https://www.example.com/f.png' } }, 'headTrackingCode'], [{ op: 'set-cookie-consent', cookieConsent: { message: 'New words' } }, 'policy']]) { const a = account(), r = await a.run(args); assert.equal(r.ok, true, text(r)); assert.equal(a.sent.length, 1); assert.ok(JSON.stringify(a.sent[0][kept]).includes(link(OTHER))); }
  for (const args of [{ op: 'settings', settings: { bodyTrackingCode: link(OTHER) } }, { op: 'set-cookie-consent', cookieConsent: { message: link(OTHER) } }]) { const a = account(), r = await a.run(args); assert.equal(r.code, 'LOCATION_FORBIDDEN', text(r)); assert.equal(a.sent.length, 0); }
});
