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
