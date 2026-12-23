// The public state through the real tools (core/public-state.mjs): edit_workflow, repair_workflow, edit_funnel, build_funnel_page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { OLD_PATHS, funnels, workflows } from './helpers/public-fakes.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);

// ── workflows ──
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
  const a = workflows({ turns: 'published' }); const T = structuredClone(a.doc().workflowData.templates); T[0].attributes.tags = ['z'];
  const r = await tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm: true }, a.deps);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true);
});

// ── funnels ──
const edit = (a, args) => tool('edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', confirm: true, ...args }, a.deps);
const NEW_STEP = { op: 'create-step', step: { name: 'X', url: 'x' } };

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

// ── the content of a page ──
const buildPage = (a, args) => tool('build_funnel_page').handler({ locationId: 'LOC', funnelId: 'F1', confirm: true, ...args }, a.deps);
const css = [{ op: 'page', customCss: '.a{color:red}' }];

test('clone-step, then edits with publish:true → the first sentence says that nobody can open the page, not "published"; after publish-page the same call says published', async () => {
  const a = funnels(); const made = await tool('edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', op: 'clone-step', stepId: 'S1', confirm: true }, a.deps); assert.equal(made.ok, true, JSON.stringify(made).slice(0, 500));
  const copy = { pageId: 'PC', stepId: 'SC', stepName: 'Sales (Clone)', edits: css, publish: true };
  const r = await buildPage(a, copy); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700));
  assert.match(JSON.stringify(r.data), /^\{"publicState":\{"note":"Hidden: nobody can open \/sales-page-468236, \/sales-page-468236-page yet\. To open the page: edit_funnel /);
  assert.equal('published' in r.data, false); assert.equal(r.data.publicState.liveVersion, 'v1'); assert.doesNotMatch(JSON.stringify(r), /the public page changes|"verified":true/);
  const call = JSON.parse(r.data.publicState.note.match(/edit_funnel (\{.*?\})\./)[1]); assert.equal((await tool('edit_funnel').handler(call, a.deps)).ok, true);
  const again = await buildPage(a, { ...copy, edits: [{ op: 'page', customCss: '.a{color:blue}' }] }); assert.equal(again.ok, true, JSON.stringify(again).slice(0, 700));
  assert.equal(again.data.published.verified, true); assert.equal('publicState' in again.data, false);
});

test('edits as a draft on a hidden page: the first sentence says it too; on an open page nothing is added', async () => {
  const a = funnels({ variationHidden: true }); const hidden = await buildPage(a, { pageId: 'PV', stepId: 'S1', stepName: 'Sales', edits: css });
  assert.equal(hidden.ok, true, JSON.stringify(hidden).slice(0, 700)); assert.match(hidden.data.publicState.note, /^Hidden: nobody can open \/b yet/); assert.equal('liveVersion' in hidden.data.publicState, false);
  const open = await buildPage(a, { pageId: 'P2', stepId: 'S2', stepName: 'Thanks', edits: css }); assert.equal(open.ok, true); assert.equal('publicState' in open.data, false);
});

test('edits on an open page: a late list is read again and then it is published; without an address the domain of the funnel decides what the answer names', async () => {
  const lists = (a) => a.calls.filter((c) => c.path.startsWith('/funnels/lookup/list')).length; const onP1 = { pageId: 'P1', stepId: 'S1', stepName: 'Sales', edits: css, publish: true };
  const late = (k) => ({ path, n }) => (path.startsWith('/funnels/lookup/list') && n < k ? { json: { data: [] }, status: 200 } : null);
  const open = funnels(); assert.equal((await buildPage(open, onP1)).data.published.verified, true); assert.equal(lists(open), 1);
  const slow = funnels({ fault: late(2) }); const r = await buildPage(slow, onP1); assert.equal(r.data.published?.verified, true, JSON.stringify(r).slice(0, 600)); assert.equal('publicState' in r.data, false); assert.equal(lists(slow), 3);
  const never = await buildPage(funnels({ fault: late(99) }), onP1); assert.equal(never.data.publicState.hidden, null); assert.equal('published' in never.data, false); assert.doesNotMatch(never.data.publicState.note, /domain/);
  const bare = await buildPage(funnels({ domain: false, fault: late(99) }), onP1); assert.equal(bare.data.publicState.hidden, null); assert.match(bare.data.publicState.note, /"op":"settings"/);
});

test('the preview of a publish names the open address; create_funnel names the last step', async () => {
  const r = await buildPage(funnels(), { pageId: 'P1', stepId: 'S1', publish: true, confirm: false, sections: [{ columns: [{ widthPct: 100, elements: [{ meta: 'heading', html: 'Hi', tag: 'h1' }] }] }] });
  assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 400)); assert.match(r.data.preview.note, /if that address is open \(a new page is hidden until edit_funnel op publish-page\)/);
  assert.match(tool('create_funnel').description, /Next steps: .*build_funnel_page → edit_funnel publish-page\./);
});
