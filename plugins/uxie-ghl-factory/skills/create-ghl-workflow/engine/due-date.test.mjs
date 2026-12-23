// The due date of an "Add Task" step is a number of days, "now", or {duration, unit}; HighLevel's form knows no hours (bl-744).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { buildMarketplaceIndex } from './marketplace.mjs';
import { dueDateFault, enforceDueDates } from './due-date.mjs';

const catalog = loadCatalog();
const ctx = (extra = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: () => {}, ...extra });
const task = (dueDate, more = {}) => ({ ref: 't', kind: 'action', type: 'task-notification', name: 'Call back', attributes: { title: 'Call', body: 'Ring them', ...(dueDate === undefined ? {} : { dueDate }), ...more } });
const build = (step, extra) => compile({ name: 'WF', triggers: [], graph: [step] }, ctx(extra))._templates;
const edit = (T, ops) => applyOps(structuredClone(T), ops, { ctx: ctx({ idGen: makeSeededIdGen('e') }), idGen: makeSeededIdGen('f'), stepIndexCounter: {} }).templates;
const due = (T) => T.find((t) => t.type === 'task-notification').attributes.dueDate;

test('the forms that HighLevel stores and reads pass as they are', () => {
  for (const form of [1, 14, '3', 'now', '{{contact.follow_up_days}}', { duration: 1, unit: 'days', time: 1788199200000, skipWeekends: false }, { duration: 2, unit: 'weeks' }, { duration: 0, unit: 'days' }, { duration: 1, unit: 'months', skipWeekends: true }, { duration: 1, unit: 'years' }]) {
    assert.equal(dueDateFault(form), null, JSON.stringify(form)); assert.deepEqual(due(build(task(form))), form);
  }
});

test('a form that the task step cannot read is refused before anything is sent, with the form to write', () => {
  const refused = (form, ...words) => assert.throws(() => build(task(form)), (e) => { assert.equal(e.code, 'DUE_DATE', JSON.stringify(form)); assert.match(e.message, /'Call back'/); for (const w of words) assert.match(e.message, w); return true; });
  refused({ duration: 48, unit: 'hours' }, /days, weeks, months or years/, /"duration":2,"unit":"days"/);
  refused({ duration: 30, unit: 'minutes' }, /days, weeks, months or years/, /"now"/);
  refused({ duration: 1, unit: 'day' }, /"unit":"days"/); refused({ duration: 2 }, /unit/); refused({ unit: 'days' }, /duration/); refused({ duration: 'soon', unit: 'days' }, /duration/); refused({ duration: -1, unit: 'days' }, /duration/);
  refused({ value: 2, unit: 'days' }, /duration/); refused([2, 'days'], /is \[2,"days"\], which is not a number of days/);
  refused(0, /published/, /Write dueDate: "now"/); refused(-1, /number of days/); refused(1.5, /number of days/); refused('', /number of days/);
  refused('2026-12-31', /number of days/); refused('2 days', /"duration":2,"unit":"days"/); refused('tomorrow', /number of days/);
  refused({ duration: 1, unit: 'days', time: '09:00' }, /time/, /milliseconds/);
});

test('an edit is held to the same rule in the step that it writes, and only there', () => {
  const T = build(task(1)); const id = T[0].id;
  assert.throws(() => edit(T, [{ op: 'modifyStep', stepId: id, attrPatch: { dueDate: { duration: 48, unit: 'hours' } } }]), (e) => e.code === 'DUE_DATE');
  assert.throws(() => edit(T, [{ op: 'appendStep', step: { ...task({ duration: 1, unit: 'hours' }), ref: 'u' } }]), (e) => e.code === 'DUE_DATE');
  assert.deepEqual(due(edit(T, [{ op: 'modifyStep', stepId: id, attrPatch: { dueDate: { duration: 2, unit: 'days' } } }])), { duration: 2, unit: 'days' });
  const old = structuredClone(T); old[0].attributes.dueDate = { duration: 48, unit: 'hours' };
  const after = edit(old, [{ op: 'modifyStep', stepId: id, attrPatch: { title: 'Ring' } }]);
  assert.deepEqual([due(after), after[0].attributes.title], [{ duration: 48, unit: 'hours' }, 'Ring']);
});

test('a task from the action catalogue of the account is held to it too, and a step of another type is not', () => {
  const assets = { actions: [{ appName: 'contact', actions: [{ key: 'task-notification', workflowsActionType: 'INTERNAL', section: 'contact', inputs: [{ field: 'title', fieldType: 'string', required: true }, { field: 'dueDate', fieldType: 'duration-picker', required: true }] }] }] };
  assert.throws(() => build({ ...task({ duration: 1, unit: 'hours' }), marketplace: true }, { marketplace: buildMarketplaceIndex({ assets, modules: { actions: [], triggers: [] } }) }), (e) => e.code === 'DUE_DATE');
  assert.equal(build({ ref: 'n', kind: 'action', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['a'] } }).length, 1);
  enforceDueDates([{ id: 'l', type: 'lc_linear_create_issue', attributes: { dueDate: '2026-12-31' } }]);
});

test('a task without a due date is not judged here: other rules name a missing field', () => {
  assert.equal(dueDateFault(undefined), null); assert.equal(build(task(undefined)).length, 1);
});
