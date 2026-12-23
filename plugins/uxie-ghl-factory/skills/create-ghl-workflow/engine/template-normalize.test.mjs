// modifyStep was a raw shallow merge: a wait window patched without `days` and a notification
// patched with a flat `notificationType` were written as given (F5-20) while the build path's
// builders knew the full shape all along.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalizeStoredAttributes, NORMALIZE_SKIP } from './template-normalize.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('n'), catalog: loadCatalog(), warn: () => {} });

test('a wait window patched without days comes back with the UI default and windowCondition', () => {
  const t = { id: 'w', type: 'wait', name: 'Wait', attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' }, window: { condition: 'when', start: '08:00', end: '18:00' } } };
  const { attributes } = normalizeStoredAttributes(t, ctx());
  assert.deepEqual(attributes.window, { condition: 'when', days: [0, 1, 2, 3, 4, 5, 6], start: '08:00', end: '18:00' });
  assert.deepEqual(attributes.windowCondition, { field: '', operator: '', value: '' });
  assert.equal(attributes.isHybridAction, true);
});

test("an in-app notification keeps the drawer's own `type` key without reporting it dropped", () => {
  const t = { id: 'n', type: 'internal_notification', name: 'Ping', attributes: { type: 'notification', notification: { type: 'send_notification', body: 'hi', title: 'T', userType: 'all', redirectPage: 'conversation' } } };
  const r = normalizeStoredAttributes(t, ctx());
  assert.equal(r.attributes.notification.redirectPage, 'conversation');
  assert.equal(r.attributes.notification.type, 'send_notification');
  assert.ok(!r.warnings.some((w) => /NOTIFICATION_KEY_DROPPED/.test(w)), JSON.stringify(r.warnings));
});

test('skipped types are returned unchanged with a warning naming retypeStep', () => {
  const t = { id: 'o', type: 'internal_update_opportunity', name: 'Move', attributes: { allowBackward: false, __customInputFields__: [], __customInputs__: {} } };
  const { attributes, warnings } = normalizeStoredAttributes(t, ctx());
  assert.deepEqual(attributes, t.attributes);
  assert.match(warnings[0], /retypeStep/);
  assert.ok(NORMALIZE_SKIP.has('internal_update_opportunity'));
});

// THE LOSS GUARD. Re-running a builder over stored attributes is only safe if it is
// information-preserving; this asserts that over every shipped capture, which is the closest
// thing to the live population the repo holds.
test('every shipped step example survives normalisation: no throw, and nothing it carried is lost', () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), '../catalog/step-examples');
  const lost = [];
  let checked = 0;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const ex = JSON.parse(readFileSync(join(dir, f), 'utf8'));
    const tpl = ex.templates?.[0] ?? ex;
    if (!tpl?.type || !tpl.attributes || NORMALIZE_SKIP.has(tpl.type) || tpl.isMarketplaceAction) continue;
    checked++;
    let out;
    try { out = normalizeStoredAttributes(tpl, ctx()).attributes; } catch (e) { lost.push(`${f}: THREW ${e.code ?? ''} ${String(e.message).slice(0, 90)}`); continue; }
    for (const [k, v] of Object.entries(tpl.attributes)) {
      if (!(k in out)) lost.push(`${f}: LOST key ${k}`);
      else if (JSON.stringify(out[k]) !== JSON.stringify(v) && !['window', 'notification'].includes(k)) lost.push(`${f}: CHANGED ${k}: ${JSON.stringify(v)} -> ${JSON.stringify(out[k])}`);
    }
  }
  assert.ok(checked >= 20, `expected to check a real sample, checked ${checked}`);
  assert.deepEqual(lost, []);
});

test('modifyStep through applyOps applies the normalisation', () => {
  const stored = [{ id: 'w', type: 'wait', name: 'Wait', next: null, parentKey: null, order: 0, attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' }, cat: '', isHybridAction: true, hybridActionType: 'wait', convertToMultipath: false, transitions: [] } }];
  const { templates } = applyOps(stored, [{ op: 'modifyStep', stepId: 'w', attrPatch: { window: { condition: 'when', start: '09:00', end: '17:00' } } }], { ctx: ctx(), idGen: makeSeededIdGen('m') });
  assert.deepEqual(templates[0].attributes.window.days, [0, 1, 2, 3, 4, 5, 6]);
});

// Backlog 6 (D-85, D-89): MODIFY_NOT_NORMALISED fired on EVERY modifyStep of a goto, an
// opportunity step or a custom_code step — 100% noise, and a correct edit was indistinguishable
// from a suspect one. The warning now keys off the keys the patch INTRODUCED.
test('a same-shape patch on a skipped type (goto targetNodeId, opportunity rows) is silent', () => {
  const stored = [
    { id: 'g', type: 'goto', name: 'Jump', next: null, parentKey: null, order: 0, attributes: { targetNodeId: 'a', type: 'goto' } },
    { id: 'o', type: 'internal_update_opportunity', name: 'Move', next: null, parentKey: 'g', order: 1,
      attributes: { allowBackward: false, __customInputFields__: [{ filterField: 'pipelineStageId', value: 'st1' }], __customInputs__: {} } },
  ];
  const warns = [];
  const c = { ...ctx(), warn: (w) => warns.push(w) };
  applyOps(stored, [
    { op: 'modifyStep', stepId: 'g', attrPatch: { targetNodeId: 'b' } },
    { op: 'modifyStep', stepId: 'o', attrPatch: { __customInputFields__: [{ filterField: 'pipelineStageId', value: 'st2' }] } },
  ], { ctx: c, idGen: makeSeededIdGen('q') });
  assert.deepEqual(warns.filter((w) => /MODIFY_NOT_NORMALISED/.test(w)), [], warns.join('\n'));
});

test('a patch that INTRODUCES a key on a skipped type warns and names the key', () => {
  const stored = [{ id: 'o', type: 'internal_update_opportunity', name: 'Move', next: null, parentKey: null, order: 0,
    attributes: { allowBackward: false, __customInputFields__: [], __customInputs__: {} } }];
  const warns = [];
  const c = { ...ctx(), warn: (w) => warns.push(w) };
  applyOps(stored, [{ op: 'modifyStep', stepId: 'o', attrPatch: { stageTitle: 'Booked' } }], { ctx: c, idGen: makeSeededIdGen('r') });
  const hit = warns.find((w) => /MODIFY_NOT_NORMALISED/.test(w));
  assert.ok(hit, warns.join('\n'));
  assert.match(hit, /introduces key\(s\) \[stageTitle\]/);
  assert.match(hit, /retypeStep/);
});

// wave22: re-targeting a goto that lost its target (an edge deleted on the advanced canvas) adds targetNodeId back.
// That is the goto's wire key, so it must not draw MODIFY_NOT_NORMALISED; an author-shape key still does.
test('a goto re-targeted after losing its target draws no MODIFY_NOT_NORMALISED; a foreign key still warns', () => {
  const goto = { id: 'g', type: 'goto', name: 'Go', attributes: { type: 'goto', targetNodeId: 'B' } };
  assert.deepEqual(normalizeStoredAttributes(goto, {}, { novelKeys: ['targetNodeId'] }).warnings, []);
  assert.equal(normalizeStoredAttributes({ ...goto, attributes: { ...goto.attributes, stage: 'x' } }, {}, { novelKeys: ['stage'] }).warnings.length, 1);
});
