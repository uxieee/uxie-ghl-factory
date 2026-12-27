// Five small faults that a live run showed in December 2026: bl-1699, bl-1703, bl-1706, bl-1707, bl-1708.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { lintContactLessSteps } from './lints/contact-less-steps.mjs';
const catalog = loadCatalog(), ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen('s'), catalog });
const step = (type, attributes) => compile({ name: 'W', triggers: [], graph: [{ ref: 'c', kind: 'action', type, name: 'Step', attributes }] }, ctx()).autoSaveBody.workflowData.templates[0].attributes;

test('the rows of create_update_contact get title, type and date, and what the author wrote stays', () => {
  const { fields } = step('create_update_contact', { fields: [{ field: 'email', value: 'a@example.com' }, { field: 'firstName', value: 'Ana' }, { field: 'dateOfBirth', title: 'Date Of Birth', type: 'date', date: 'x', value: '' }] });
  assert.deepEqual(fields, [{ field: 'email', title: 'Email', type: 'string', date: '', value: 'a@example.com' }, { field: 'firstName', title: 'First Name', type: 'string', date: '', value: 'Ana' }, { field: 'dateOfBirth', title: 'Date Of Birth', type: 'date', date: 'x', value: '' }]);
});
test('a run that the clock starts holds no contact; a run by a tag does', () => {
  const steps = [{ id: '1', type: 'find_contact', name: 'Find' }, { id: '2', type: 'create_update_contact', name: 'Change' }];
  assert.deepEqual(lintContactLessSteps(steps, [{ type: 'scheduler_trigger' }]), []); assert.deepEqual(lintContactLessSteps(steps, [{ type: 'scheduler_trigger' }, { type: 'inbound_webhook' }]), []); assert.equal(lintContactLessSteps(steps, [{ type: 'scheduler_trigger' }, { type: 'contact_tag' }]).length, 2);
});
test('the free steps are not marked as paid, and the paid ones still are', () => {
  for (const type of ['text_formatter', 'datetime_formatter', 'workflow_ab_test']) assert.equal(catalog.step(type).premium, false, type); for (const type of ['chatgpt', 'custom_code', 'custom_webhook', 'google_sheets', 'slack_message', 'ai_agent']) assert.equal(catalog.step(type).premium, true, type);
});
test('the settings of a step for an own kind of object are known, and the card stays what it was otherwise', () => {
  for (const type of ['create_custom_object', 'update_custom_object']) { const card = catalog.step(type); for (const key of ['key', 'fields', 'makeAssociation', 'associations', 'followers', 'owner', 'clearOwner', 'clearFollowers']) assert.ok(card.attrKeys.includes(key), key); assert.equal(card.confidence, 'bundle-derived'); assert.equal(card.section, 'customObjects'); }
});
test('archive at a plain edit_conversation is refused with the way out', () => { assert.throws(() => step('edit_conversation', { archive: true }), /marketplace: true/); });
