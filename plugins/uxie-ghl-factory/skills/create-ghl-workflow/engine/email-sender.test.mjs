// bl-1612: our build wrote {{location.name}} into each e-mail step that names no sender, so the sender of the settings never counted. Live
// 2026-12-24, five delivered e-mails: the sender of the step wins, an empty one takes the sender of the settings, and without both the person
// sees a bare address.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { applyOps } from './edit-driver.mjs';
import { senderLine } from './email-sender.mjs';

const SETTINGS = { from_name: 'Office', from_email: 'office@example.com' };
const mail = (attributes = {}, name = 'Hello') => ({ kind: 'action', type: 'email', name, attributes: { subject: 'S', html: '<p>x</p>', ...attributes } });
const ctx = (more = {}) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 27, idGen: makeSeededIdGen('s'), catalog: loadCatalog(), warn: () => {}, ...more });
const sender = (graph, settings, more) => compile({ name: 'W', triggers: [], graph, ...(settings ? { settings } : {}) }, ctx(more)).autoSaveBody.workflowData.templates
  .filter((t) => t.type === 'email').map((t) => [t.attributes.from_name, t.attributes.from_email]);
const ACCOUNT = ['{{location.name}}', '{{location.email}}'];

test('the settings name a sender: a step that names none stays empty, so that the sender of the settings counts', () => {
  assert.deepEqual(sender([mail()], { senderAddress: SETTINGS }), [['', '']]);
  assert.deepEqual(sender([mail()], { senderAddress: { from_email: 'office@example.com' } }), [['', '']]);
});

test('nobody names a sender: the name and the address of the account, or the person sees a bare address', () => {
  assert.deepEqual(sender([mail()]), [ACCOUNT]);
  assert.deepEqual(sender([mail()], { senderAddress: { from_number: '+15551234567' } }), [ACCOUNT], 'a number is the sender of a text message');
});

test('what the step names stays, and a half sender is filled from the settings, because a name without an address is refused', () => {
  assert.deepEqual(sender([mail({ from_name: 'Ann', from_email: 'ann@example.com' })], { senderAddress: SETTINGS }), [['Ann', 'ann@example.com']]);
  assert.deepEqual(sender([mail({ from_name: 'Ann' })], { senderAddress: SETTINGS }), [['Ann', 'office@example.com']]);
  assert.deepEqual(sender([mail({ from_email: 'ann@example.com' })], { senderAddress: SETTINGS }), [['Office', 'ann@example.com']]);
  assert.deepEqual(sender([mail({ from_name: 'Ann' })]), [['Ann', '{{location.email}}']]);
  assert.deepEqual(sender([mail()], { senderAddress: SETTINGS }, { senderDefault: { from_name: 'All', from_email: 'all@example.com' } }), [['All', 'all@example.com']], 'senderDefault is named for each step');
});

test('an added step follows the settings that the edit gives it, in a branch too', () => {
  const before = [{ id: 's1', type: 'add_contact_tag', name: 'Tag', next: null, parentKey: null, order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] } }];
  const add = (more) => applyOps(before, [{ op: 'insertAfter', afterId: 's1', step: mail() }], { ctx: ctx(more), idGen: makeSeededIdGen('e') }).templates.find((t) => t.type === 'email').attributes;
  const a = add({ settingsSender: SETTINGS }); assert.deepEqual([a.from_name, a.from_email], ['', '']);
  const b = add({}); assert.deepEqual([b.from_name, b.from_email], ACCOUNT);
});

const step = (name, from_name, from_email) => ({ id: name, type: 'email', name, attributes: { from_name, from_email } });
test('the sentence says which sender each e-mail gets and where it is named', () => {
  assert.equal(senderLine([{ id: 'x', type: 'sms', name: 'x', attributes: {} }], SETTINGS), null, 'no e-mail, no sentence');
  const one = senderLine([step('A', '', ''), step('B', '', '')], SETTINGS);
  assert.match(one, /"Office" <office@example\.com>, from the settings \(2 e-mails\)/); assert.doesNotMatch(one, /does not count/);
  const mixed = senderLine([step('A', '', ''), step('B', 'Ann', 'ann@example.com')], SETTINGS);
  assert.match(mixed, /"Ann" <ann@example\.com>, from the step \(1 e-mail\)/); assert.match(mixed, /The sender of the settings does not count for 'B'/);
  assert.match(senderLine([step('A', ...ACCOUNT)], {}), /the name and address of the account \(1 e-mail\)/);
  assert.doesNotMatch(senderLine([step('A', 'Ann', 'ann@example.com')], {}), /does not count/, 'the settings name nobody');
  assert.match(senderLine([step('A', '', '')], {}), /no name.*bare address/); assert.match(senderLine([step('A', '', '')], { from_email: 'office@example.com' }), /<office@example\.com>.*bare address/);
  assert.match(one, /default sending domain/);
});

test('many steps with a sender of their own are counted, not listed', () => {
  const line = senderLine(Array.from({ length: 12 }, (_, i) => step(`M${i + 1}`, ...ACCOUNT)), SETTINGS);
  assert.match(line, /does not count for 'M1', 'M2', 'M3' and 9 more/); assert.ok(line.length < 420, String(line.length));
});
