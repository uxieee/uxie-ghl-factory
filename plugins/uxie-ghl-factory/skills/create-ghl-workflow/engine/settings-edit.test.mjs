import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partitionOps, mergeSettingsOps, applyOp, SETTINGS_OPS } from './edit-driver.mjs';
import { editCommitBody, settingsFromDoc, settingsCommitFields } from './edit.mjs';

const fresh = () => ({
  _id: 'W', id: 'W', status: 'draft', version: 3, name: 'x',
  allowMultiple: false, allowMultipleOpportunity: true, stopOnResponse: false, autoMarkAsRead: false,
  removeContactFromLastStep: true, timezone: 'account', window: null, senderAddress: {}, eventStartDate: null,
  scheduledPauseDates: [], workflowNote: null, meta: null,
  workflowData: { templates: [{ id: 'a', type: 'sms', name: 'A', order: 0, attributes: { body: 'hi' }, next: null }] },
});
const noDiff = { createdSteps: [], modifiedSteps: [], deletedSteps: [] };

test('partitionOps lifts updateSettings out of the step/trigger streams; applyOp refuses it with a routing hint', () => {
  const { stepOps, triggerOps, settingsOps } = partitionOps([
    { op: 'renameStep', stepId: 'a', name: 'B' }, { op: 'updateSettings', settings: { stopOnResponse: true } }, { op: 'addTrigger', trigger: {} },
  ]);
  assert.equal(stepOps.length, 1); assert.equal(triggerOps.length, 1); assert.equal(settingsOps.length, 1);
  assert.ok(SETTINGS_OPS.has('updateSettings'));
  assert.throws(() => applyOp([], { op: 'updateSettings', settings: {} }, { ctx: {}, idGen: () => 'x' }), /SETTINGS op/);
});

test('mergeSettingsOps folds ops in order; null when none', () => {
  assert.equal(mergeSettingsOps([]), null);
  assert.deepEqual(mergeSettingsOps([{ op: 'updateSettings', settings: { timezone: 'contact', stopOnResponse: true } }, { op: 'updateSettings', settings: { stopOnResponse: false } }]), { timezone: 'contact', stopOnResponse: false });
  assert.throws(() => mergeSettingsOps([{ op: 'updateSettings' }]), /needs a 'settings' object/);
});

test('no settingsPatch → commit body byte-identical to before the op existed', () => {
  const f = fresh();
  const body = editCommitBody(f, f.workflowData.templates, noDiff, 'U');
  assert.equal(body.window, null); assert.equal(body.meta, null); assert.equal(body.allowMultiple, false);
  assert.deepEqual(Object.keys(body).sort(), [...Object.keys(f), 'updatedBy', 'triggersChanged', 'createdSteps', 'modifiedSteps', 'deletedSteps'].filter((k, i, a) => a.indexOf(k) === i).sort());
});

test('settingsPatch merges over the stored values and lands the UI\'s stored shapes', () => {
  const f = fresh();
  const body = editCommitBody(f, f.workflowData.templates, noDiff, 'U', {
    settingsPatch: { window: { days: [1, 2] }, stopOnResponse: true, workflowNote: 'hello', statsView: true },
    now: '2026-08-22T00:00:00.000Z',
  });
  assert.deepEqual(body.window, { condition: 'when', start: '08:00', end: '17:00', days: [1, 2] });
  assert.equal(body.stopOnResponse, true);
  assert.equal(body.allowMultiple, false, 'untouched stored values survive');
  assert.equal(body.timezone, 'account');
  assert.deepEqual(body.workflowNote, { content: 'hello', createdBy: 'U', createdByName: 'uxie-ghl-factory', createdAt: '2026-08-22T00:00:00.000Z', updatedBy: 'U', updatedByName: 'uxie-ghl-factory', updatedAt: '2026-08-22T00:00:00.000Z' });
  assert.deepEqual(body.meta, { statsView: true });
  assert.equal(body.eventStartDate, '', 'stored null is carried as the UI sends it');
});

test('window:null switches the time window off; meta is only touched when statsView is involved', () => {
  const f = { ...fresh(), window: { condition: 'when', start: '09:00', end: '18:00', days: [1] }, meta: { stepIndexCounter: { x: 1 } } };
  const body = editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch: { window: null } });
  assert.equal(body.window, null);
  assert.deepEqual(body.meta, { stepIndexCounter: { x: 1 } }, 'stored meta untouched when statsView is neither patched nor stored');
  const f2 = { ...fresh(), meta: { stepIndexCounter: { x: 1 }, statsView: true } };
  const body2 = editCommitBody(f2, f2.workflowData.templates, noDiff, 'U', { settingsPatch: { statsView: false } });
  assert.deepEqual(body2.meta, { stepIndexCounter: { x: 1 }, statsView: false });
});

test('an unknown key or impossible value refuses at commit; a stored note keeps its authorship on edit', () => {
  const f = fresh();
  assert.throws(() => editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch: { allowReEntry: true } }), (e) => e.code === 'SETTINGS_KEY');
  assert.throws(() => editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch: { timezone: 'UTC' } }), (e) => e.code === 'SETTINGS_VALUE');
  const f2 = { ...fresh(), workflowNote: { content: 'old', createdBy: 'X', createdByName: 'Xander', createdAt: '2025-01-01T00:00:00.000Z', updatedBy: 'X', updatedAt: '2025-01-01T00:00:00.000Z' } };
  const body = editCommitBody(f2, f2.workflowData.templates, noDiff, 'U', { settingsPatch: { workflowNote: 'new' }, now: '2026-08-22T00:00:00.000Z' });
  assert.deepEqual(body.workflowNote, { content: 'new', createdBy: 'X', createdByName: 'Xander', createdAt: '2025-01-01T00:00:00.000Z', updatedBy: 'U', updatedByName: 'uxie-ghl-factory', updatedAt: '2026-08-22T00:00:00.000Z' });
});

test('a legacy doc with From name but no From email does not brick an unrelated settings edit (advisory), but a senderAddress edit is held to the rule', () => {
  const f = { ...fresh(), senderAddress: { from_name: 'Legacy' } };
  const seen = [];
  const body = editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch: { stopOnResponse: true }, warn: (m) => seen.push(m) });
  assert.deepEqual(body.senderAddress, { from_name: 'Legacy' });
  assert.ok(seen.some((m) => /pre-existing/.test(m)));
  assert.throws(() => editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch: { senderAddress: { from_name: 'New' } } }), (e) => e.code === 'SETTINGS_VALUE');
});

test('settingsFromDoc mirrors what the Settings drawer loads', () => {
  const s = settingsFromDoc({ ...fresh(), meta: { statsView: true }, window: { condition: 'when', start: '08:00', end: '17:00', days: [1] } });
  assert.equal(s.statsView, true); assert.equal(s.window.start, '08:00'); assert.equal(s.eventStartDate, '');
  assert.deepEqual(Object.keys(settingsCommitFields(fresh(), {}, 'U')).sort(), ['allowMultiple', 'allowMultipleOpportunity', 'autoMarkAsRead', 'eventStartDate', 'removeContactFromLastStep', 'scheduledPauseDates', 'senderAddress', 'stopOnResponse', 'timezone', 'window', 'workflowNote']);
});

// ED-09 (backlog 20): the engine could not rename a workflow — updateSettings had no `name` key —
// while a whole-record PUT with `name` changed renames cleanly. `name` rides the same PUT.
test('updateSettings carries `name` as the top-level rename, capped at the builder\'s 100 characters', () => {
  const fresh = { _id: 'W', name: 'Old', status: 'draft', version: 1, allowMultiple: true, allowMultipleOpportunity: true, stopOnResponse: false, autoMarkAsRead: false, timezone: 'account' };
  const body = editCommitBody(fresh, [{ id: 's', type: 'sms', name: 'S', next: null, parentKey: null, order: 0, attributes: { body: 'x' } }],
    { createdSteps: [], modifiedSteps: [], deletedSteps: [] }, 'UID', { settingsPatch: mergeSettingsOps([{ op: 'updateSettings', settings: { name: 'AI Flow - Front Desk (v2.4)' } }]) });
  assert.equal(body.name, 'AI Flow - Front Desk (v2.4)');
  assert.equal(body.stopOnResponse, false, 'a name-only patch leaves the Settings-tab keys as stored');
  assert.throws(() => editCommitBody(fresh, [], { createdSteps: [], modifiedSteps: [], deletedSteps: [] }, 'UID',
    { settingsPatch: { name: 'x'.repeat(101) } }), /at most 100 characters/);
  assert.throws(() => editCommitBody(fresh, [], { createdSteps: [], modifiedSteps: [], deletedSteps: [] }, 'UID',
    { settingsPatch: { name: '   ' } }), /non-empty/);
});

// ---- window and senderAddress are laid over the stored ones, key by key (bl-1581) ----
// The document PUT replaces: what the body leaves out is gone. So the body itself must hold what stays.
const stored = () => ({ ...fresh(), window: { condition: 'when', start: '07:00', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] }, senderAddress: { from_name: 'Sam', from_email: 'sam@example.com', from_number: '+15551234567' } });
const saved = (settingsPatch, f = stored()) => editCommitBody(f, f.workflowData.templates, noDiff, 'U', { settingsPatch });
test('a part of senderAddress or window keeps the rest', () => {
  for (const [patch, want] of [
    [{ from_number: '+1234567890' }, { from_number: '+1234567890' }], [{ from_name: 'Kim' }, { from_name: 'Kim' }], [{ from_email: 'kim@example.com' }, { from_email: 'kim@example.com' }], [{}, {}],
  ]) assert.deepEqual(saved({ senderAddress: patch }).senderAddress, { ...stored().senderAddress, ...want }, JSON.stringify(patch));
  for (const [patch, want] of [[{ start: '09:00' }, { start: '09:00' }], [{ end: '18:00' }, { end: '18:00' }], [{ days: [1, 2] }, { days: [1, 2] }], [{}, {}], [true, {}]]) {
    assert.deepEqual(saved({ window: patch }).window, { ...stored().window, ...want }, JSON.stringify(patch));
  }
  const both = saved({ senderAddress: { from_number: '+1234567890' } }); assert.deepEqual(both.window, stored().window);
});

test('null or "" removes one key, and null removes all of them', () => {
  for (const gone of [null, '']) assert.deepEqual(saved({ senderAddress: { from_number: gone } }).senderAddress, { from_name: 'Sam', from_email: 'sam@example.com' });
  assert.deepEqual(saved({ senderAddress: { from_name: null, from_email: '' } }).senderAddress, { from_number: '+15551234567' });
  assert.deepEqual(saved({ senderAddress: null }).senderAddress, {}); assert.equal(saved({ window: null }).window, null); assert.equal(saved({ window: false }).window, null);
  assert.deepEqual(saved({ window: { days: null } }).window.days, [1, 2, 3, 4, 5], 'the default of the builder');
  assert.deepEqual(saved({ window: { start: '' } }).window, { ...stored().window, start: '08:00' });
  assert.throws(() => saved({ senderAddress: { from_email: null } }), (e) => /From Name requires From Email/.test(e.message));
});

test('nothing stored: a part is taken as given, with the defaults of the builder', () => {
  assert.deepEqual(saved({ senderAddress: { from_number: '+1234567890' } }, fresh()).senderAddress, { from_number: '+1234567890' });
  assert.deepEqual(saved({ window: { start: '09:00' } }, fresh()).window, { condition: 'when', start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] });
});

test('two updateSettings operations in one edit are laid over each other', () => {
  const patch = mergeSettingsOps([{ op: 'updateSettings', settings: { senderAddress: { from_name: 'Kim' }, window: { start: '09:00' } } }, { op: 'updateSettings', settings: { senderAddress: { from_number: '+1234567890' }, window: { end: '18:00' } } }]);
  const body = saved(patch); assert.deepEqual(body.senderAddress, { from_name: 'Kim', from_email: 'sam@example.com', from_number: '+1234567890' });
  assert.deepEqual(body.window, { ...stored().window, start: '09:00', end: '18:00' });
});

test('a stored From name without From email does not stop a change of the number', () => {
  assert.deepEqual(saved({ senderAddress: { from_number: '+1234567890' } }, { ...fresh(), senderAddress: { from_name: 'Legacy' } }).senderAddress, { from_name: 'Legacy', from_number: '+1234567890' });
});

test('the order of the operations counts: null first empties the setting, and what comes after starts from nothing', () => {
  const two = (k, ...values) => saved(mergeSettingsOps(values.map((v) => ({ op: 'updateSettings', settings: { [k]: v } }))))[k];
  assert.deepEqual(two('senderAddress', null, { from_number: '+1234567890' }), { from_number: '+1234567890' });
  assert.deepEqual(two('senderAddress', { from_name: 'Kim' }, null, { from_number: '+1234567890' }), { from_number: '+1234567890' });
  assert.deepEqual(two('senderAddress', { from_number: '+1234567890' }, null), {});
  const fromNothing = { condition: 'when', start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] };
  for (const off of [null, false]) {
    assert.deepEqual(two('window', off, { start: '09:00' }), fromNothing); assert.deepEqual(two('window', { days: [6] }, off, { start: '09:00' }), fromNothing);
    assert.deepEqual(two('window', off, true), { ...fromNothing, start: '08:00' }); assert.equal(two('window', { start: '09:00' }, off), null);
  }
  assert.deepEqual(two('window', { start: '09:00' }, true), { ...stored().window, start: '09:00' }); assert.deepEqual(two('window', true, { start: '09:00' }), { ...stored().window, start: '09:00' });
  assert.deepEqual(two('senderAddress', { from_number: null }, { from_name: 'Kim' }), { from_name: 'Kim', from_email: 'sam@example.com' });
});

test('a value that is no object is refused with the correct form, alone or before another operation', () => {
  const ops = (...values) => mergeSettingsOps(values.map((settings) => ({ op: 'updateSettings', settings })));
  for (const wrong of [true, false, '', '+1234567890', ['Sam'], 5]) for (const list of [[{ senderAddress: wrong }], [{ senderAddress: wrong }, { senderAddress: { from_name: 'Kim' } }]]) {
    assert.throws(() => ops(...list), (e) => /senderAddress must be an object.*from_number.*null/.test(e.message), JSON.stringify(wrong));
  }
  for (const wrong of ['09:00', ['09:00'], 9]) assert.throws(() => ops({ window: wrong }, { window: { start: '09:00' } }), (e) => /window must be an object.*start.*null/.test(e.message));
  assert.throws(() => saved({ senderAddress: true }), /senderAddress must be an object/);
});

test('a key that does not exist is refused, also with null', () => {
  for (const patch of [{ senderAddress: { from_nmber: null } }, { senderAddress: { number: '' } }, { window: { from: null } }]) assert.throws(() => saved(patch), /unknown key/);
});
