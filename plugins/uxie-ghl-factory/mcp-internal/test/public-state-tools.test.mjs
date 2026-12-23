// The public state through the real tools (core/public-state.mjs): edit_workflow, repair_workflow, edit_funnel, build_funnel_page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const fast = { tries: 3, delays: [0, 0, 0] };

// ── workflows ──
const DOC = (status) => ({ _id: 'WID', id: 'WID', name: 'W', status, version: 7, dateUpdated: 'd7', workflowData: { templates: [
  { id: 's1', type: 'add_contact_tag', name: 'Head', next: 's2', parentKey: null, order: 0, attributes: { tags: ['a'] } },
  { id: 's2', type: 'add_contact_tag', name: 'Tail', next: null, parentKey: 's1', order: 1, attributes: { tags: ['b'] } }] } });
/** `turns`: the status that the document has after a save. `stuck`: change-status answers 200 and does nothing. */
function workflows({ status = 'draft', turns = null, stuck = false } = {}) {
  const calls = []; let doc = DOC(status);
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    calls.push({ method, path, body }); const j = (json) => ({ status: 200, ok: true, json: structuredClone(json) });
    if (path.startsWith('/workflow/LOC/WID') && method === 'GET') return j(doc);
    if (path === '/workflow/LOC/WID' && method === 'PUT') { doc = { ...doc, workflowData: structuredClone(body.workflowData), version: doc.version + 1, status: turns ?? doc.status }; return j({}); }
    if (path === '/workflow/LOC/change-status') { if (!stuck) doc = { ...doc, status: body.status, version: doc.version + 1, dateUpdated: 'd9' }; return j({}); }
    if (method === 'POST' && /\/validate-(workflows|assets)$/.test(path)) return j({ valid: true, errors: [], results: [] });   // a question, not a write
    if (method !== 'GET') throw new Error(`unexpected ${method} ${path}`);
    return j({ customFields: [], customValues: [], tags: [], triggers: [], pipelines: [], calendars: [], users: [], forms: [] });
  } };
  return { calls, doc: () => doc, deps: { state: { tokenFile: join(tempDir('public-state-'), 'token.txt') }, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw }, statusWrites: () => calls.filter((c) => c.path.endsWith('/change-status')) };
}
const deleteTail = (a) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'deleteStep', stepId: 's2' }], confirm: true }, a.deps);

test('bl-1242: deleteStep on a draft, HighLevel turns it on → it is a draft again, and the answer says so', async () => {
  const a = workflows({ turns: 'published' }); const r = await deleteTail(a);
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(a.doc().status, 'draft'); assert.equal(a.statusWrites().length, 1);
  assert.equal(r.data.status, 'draft'); assert.equal(r.data.publicState.changed, 'draft→published'); assert.equal(r.data.publicState.restored, true);
  // The next edit is not refused as stale: the record holds the version of the set-back.
  const next = await tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'renameStep', stepId: 's1', name: 'New name' }], confirm: true }, a.deps); assert.equal(next.ok, true, JSON.stringify(next).slice(0, 400));
});
test('bl-1242: the set-back does not work → PUBLIC_STATE_CHANGED, with the result of the edit', async () => {
  const a = workflows({ turns: 'published', stuck: true }); const r = await deleteTail(a);
  assert.equal(r.code, 'PUBLIC_STATE_CHANGED'); assert.match(r.remediation, /unpublish_workflows/); assert.equal(r.data.stepCount.after, 1); assert.equal(a.statusWrites().length, 1);
});
test('a workflow that keeps its status: no extra write, and no word about it', async () => {
  for (const status of ['draft', 'published']) { const a = workflows({ status }); const r = await deleteTail(a); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(a.statusWrites().length, 0); assert.equal('publicState' in r.data, false); assert.equal(r.data.status, status); }
});
test('repair_workflow: the same', async () => {
  const a = workflows({ turns: 'published' }); const T = structuredClone(DOC().workflowData.templates); T[0].attributes.tags = ['z'];
  const r = await tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm: true }, a.deps);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true);
});

// ── funnels ──
/** `domain: false`: the funnel has none, and HighLevel makes no address. */
function funnels({ domain = true, variationHidden = false } = {}) {
  const calls = []; const row = (_id, typeId, path, type = 'page', publishStatus = null) => ({ _id, typeId, path, type, publishStatus, domain: 'www.example.com' });
  const db = { funnel: { _id: 'F1', name: 'F', type: 'funnel', url: '/f', domainId: domain ? 'D1' : '', steps: [{ id: 'S1', name: 'Sales', url: '/sales-page', type: 'optin_funnel_page', pages: ['P1'], sequence: 1, split: false, control_traffic: 100 }] },
    lookups: [row('L1', 'S1', '/sales-page', 'step', 'live'), row('L2', 'P1', '/sales-page-page', 'page', 'live')], pages: [{ _id: 'P1', name: 'Sales', stepId: 'S1' }] };
  if (variationHidden) { db.funnel.steps[0].pages.push('PV'); db.lookups.push(row('LV', 'PV', '/b', 'page', 'unpublished')); }
  const gw = { uid: 'U1', call: async (method, path, body) => {
    calls.push({ method, path, body }); const j = (json, status = 200) => ({ ok: true, status, json: structuredClone(json) });
    if (method === 'GET') {
      if (path.startsWith('/funnels/funnel/fetch/')) return j(db.funnel);
      if (path.startsWith('/funnels/lookup/list')) return j({ data: db.lookups });
      if (path.startsWith('/funnels/page/list')) return j(db.pages);
      if (path.startsWith('/funnels/domain/')) return j({ domains: [{ id: 'D1', url: 'www.example.com' }] });
      if (path.startsWith('/funnels/builder/page/data')) return j({ sections: [] });
      if (path.startsWith('/users/')) return j({ firstName: 'Test', lastName: 'User' });
    }
    if (path === '/funnels/funnel/create-step') { db.funnel.steps.push({ ...body.step, pages: ['PN'], sequence: 2 }); db.lookups.push(row('N1', body.step.id, '/x', 'step'), row('N2', 'PN', '/x-page')); return j({}, 201); }
    if (path === '/funnels/funnel/clone-funnel-step/') { db.funnel.steps.push({ ...db.funnel.steps[0], id: 'SC', url: '/sales-page-468236', pages: ['PC'] }); if (domain) db.lookups.push(row('C1', 'SC', '/sales-page-468236', 'step', 'live'), row('C2', 'PC', '/sales-page-468236-page', 'page', 'live')); return j({ status: 'ok' }, 201); }
    if (path === '/funnels/lookup/exists') return j({ exists: false });
    if (path === '/funnels/funnel/clone-control-page/') { db.pages.push({ _id: 'PV', name: 'Sales' }); db.lookups.push(row('V1', 'PV', '/sales')); return j({ pageId: 'PV' }, 201); }
    if (path.startsWith('/funnels/funnel/step/')) { Object.assign(db.funnel.steps[0], body.pages ? { pages: body.pages } : {}, 'split' in body ? { split: body.split, control_traffic: body.control_traffic } : {}); return j({}); }
    if (path === '/funnels/lookup/create') { db.lookups.push(row('V2', body.typeId, body.path)); return j({}, 201); }
    if (path === '/funnels/lookup/multiple') { for (const l of body.lookups) Object.assign(db.lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type }); return j({ ok: true }); }
    throw new Error(`unexpected ${method} ${path}`);
  } };
  return { db, calls, deps: { state: {}, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw }, open: () => db.lookups.filter((r) => r.publishStatus !== 'unpublished').map((r) => r.path), hides: () => calls.filter((c) => c.path === '/funnels/lookup/multiple') };
}
const edit = (a, args) => tool('edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', confirm: true, ...args }, a.deps);
const NEW_STEP = { op: 'create-step', step: { name: 'X', url: 'x' } }, OLD_PATHS = ['/sales-page', '/sales-page-page'];

test('bl-753, bl-1240: create-step → hidden with its stray, and the note names the call that publishes it; that call works', async () => {
  const a = funnels(); const r = await edit(a, NEW_STEP);
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(a.open(), OLD_PATHS); assert.equal(a.hides().length, 1); assert.deepEqual(a.hides()[0].body.lookups.map((l) => l.lookupId), ['N1', 'N2']);
  assert.deepEqual(r.data.publicState.stray.map((s) => s.path), ['/x-page']); assert.match(r.data.publicState.note, /^Hidden: nobody can open \/x yet\. /);
  const call = JSON.parse(/edit_funnel (\{.*?\})\./.exec(r.data.publicState.note)[1]); const p = await tool('edit_funnel').handler(call, a.deps); assert.equal(p.ok, true, JSON.stringify(p)); assert.ok(a.open().includes('/x'));
});
test('the preview says it before anything is written', async () => {
  const a = funnels(); const r = await edit(a, { ...NEW_STEP, confirm: false }); assert.match(r.data.preview.publicState, /hidden/); assert.equal(a.calls.filter((c) => c.method !== 'GET').length, 0);
});
test('leavePublic:true → no extra write, and the answer says it is live', async () => {
  const a = funnels(); const r = await edit(a, { ...NEW_STEP, leavePublic: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(a.hides().length, 0); assert.match(r.data.publicState.note, /^Public: everybody can open \/x now/);
});
test('bl-1095: a clone of a live step is hidden; without a domain there is nothing to hide', async () => {
  const a = funnels(); const r = await edit(a, { op: 'clone-step', stepId: 'S1' }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(a.open(), OLD_PATHS); assert.match(r.data.publicState.note, /^Hidden: nobody can open \/sales-page-468236 yet/);
  const b = funnels({ domain: false }); const s = await edit(b, { op: 'clone-step', stepId: 'S1' }); assert.equal(s.ok, true, JSON.stringify(s)); assert.equal(b.hides().length, 0); assert.match(s.data.publicState.note, /^No address/);
});
test('bl-1535: add-variation → the second path is listed and hidden, the path of the variation stays, and the split test starts', async () => {
  const a = funnels(); const r = await edit(a, { op: 'split-test', action: 'add-variation', stepId: 'S1', variationPath: '/48hours-b' }); assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(a.open(), [...OLD_PATHS, '/48hours-b']); assert.deepEqual(r.data.publicState.stray.map((s) => s.path), ['/sales']);
  const start = await edit(a, { op: 'split-test', action: 'start', stepId: 'S1' }); assert.equal(start.ok, true, JSON.stringify(start));
});
test('a split test does not start with a hidden variation: the answer names the call that publishes it', async () => {
  const a = funnels({ variationHidden: true }); const r = await edit(a, { op: 'split-test', action: 'start', stepId: 'S1' });
  assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /hidden.*"op":"publish-page","pageId":"PV"/s); assert.equal(a.db.funnel.steps[0].split, false);
});
