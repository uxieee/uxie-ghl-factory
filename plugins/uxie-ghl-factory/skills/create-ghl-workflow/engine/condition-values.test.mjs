// A condition on a closed list of HighLevel compares the exact text: "email" never matches the channel "Email" (bl-793).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkConditions, conditionRepairOps, enforceConditions, enforceEditConditions } from './condition-check.mjs';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const dnd = (conditionValue, conditionOperator = 'index-of-true') => ({ conditionType: 'contact_detail', conditionSubType: 'dnd_channels', conditionOperator, conditionValue });
const status = (conditionValue, conditionOperator = '==') => ({ conditionType: 'opportunities', conditionSubType: 'status', conditionOperator, conditionValue });
const doc = (...conditions) => [{ id: 'ie', type: 'if_else', nodeType: 'condition-node', name: 'Opted out?', next: ['y', 'n'], attributes: { if: true, branches: [{ id: 'y', name: 'Yes', operator: 'and', segments: [{ operator: 'and', conditions }] }] } }];
const valueOf = (T, i = 0) => T.find((t) => t.nodeType === 'condition-node').attributes.branches[0].segments[0].conditions[i].conditionValue;
const ctx = (warned = [], extra = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: (m) => warned.push(m), ...extra });
const tag = (ref) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [ref] } });
const build = (conditions, warned, extra) => compile({ name: 'WF', triggers: [], graph: [{ ref: 'ie', kind: 'if_else', name: 'Opted out?', branches: [{ ref: 'y', name: 'Yes', conditions, then: [tag('a')] }, { ref: 'n', name: 'No', else: true, then: [tag('b')] }] }] }, ctx(warned, extra))._templates;

test('the exact values are quiet; a merge tag and an operator without a value are not judged', () => {
  for (const c of [dnd('Email'), dnd(['Email', 'SMS', 'WhatsApp', 'Call', 'FB', 'GMB']), dnd('{{contact.channel}}'), dnd(['{{contact.channel}}']), dnd('email', 'has_value'), dnd(undefined, 'has_no_value'), status('open'), status('won', '!='), status(''), { ...dnd('sms', '=='), conditionSubType: 'email' }]) assert.deepEqual(checkConditions(doc(c), { catalog }), [], JSON.stringify(c));
});

test('a stored condition in the wrong letters is a fault, with the value to write; another word names the list', () => {
  const [f, ...more] = checkConditions(doc(dnd('email')), { catalog }); assert.equal(more.length, 0); assert.deepEqual([f.code, f.severity, f.branch], ['COND_VALUE', 'refuse', 'Yes']); assert.match(f.why, /exact text/); assert.match(f.fix, /conditionValue: "Email"/); assert.deepEqual(f.set, { conditionValue: 'Email' });
  assert.deepEqual(checkConditions(doc(dnd(['sms', 'Email', 'whatsapp'])), { catalog })[0].set, { conditionValue: ['SMS', 'Email', 'WhatsApp'] }); assert.deepEqual(checkConditions(doc(status('Won')), { catalog })[0].set, { conditionValue: 'won' });
  const [word] = checkConditions(doc(dnd(['Email', 'text message'])), { catalog }); assert.match(word.found, /text message/); assert.match(word.fix, /Call, SMS, Email, WhatsApp, FB, GMB/); assert.deepEqual(word.set, { conditionValue: '<value>' });
  const [op] = conditionRepairOps(doc(dnd('email')), [f]); assert.deepEqual(op.attrPatch.branches[0].segments[0].conditions[0].conditionValue, 'Email');
});

test('a build writes the right letters and says so; a word that is no channel is refused', () => {
  const warned = []; assert.equal(valueOf(build([dnd('email')], warned)), 'Email'); assert.equal(warned.filter((m) => /"email".*"Email"/.test(m)).length, 1); assert.deepEqual(valueOf(build([dnd(['sms'])], [])), ['SMS']);
  const quiet = []; build([dnd('Email')], quiet); assert.equal(quiet.some((m) => /dnd_channels/.test(m)), false);
  assert.throws(() => build([dnd('mail')], []), (e) => e.code === 'COND_VALUE' && /WhatsApp/.test(e.message)); assert.equal(valueOf(build([dnd('mail')], [], { skipConditionCheck: true })), 'mail'); assert.equal(valueOf(build([dnd('email')], [], { skipConditionCheck: true })), 'email', 'the way around changes nothing');
});

test('an edit corrects what it wrote; an old fault elsewhere is one warning and stays as it is', () => {
  const T = build([dnd('Email')], []); const id = T.find((t) => t.nodeType === 'condition-node').id; const edit = (find, replace, warned = [], from = T) => applyOps(structuredClone(from), [{ op: 'replaceInAttributes', type: 'if_else', path: 'branches[].segments[].conditions[].conditionValue', find, replace }], { ctx: ctx(warned, { idGen: makeSeededIdGen('e') }), idGen: makeSeededIdGen('f'), stepIndexCounter: {} });
  const warned = []; const r = edit('Email', 'sms', warned); assert.equal(valueOf(r.templates), 'SMS'); assert.equal(warned.some((m) => /"sms".*"SMS"/.test(m)), true); assert.throws(() => edit('Email', 'fax'), (e) => /COND_VALUE/.test(e.message));
  const old = structuredClone(T); old.find((t) => t.id === id).attributes.branches[0].segments[0].conditions[0].conditionValue = 'email'; const said = []; const after = applyOps(old, [{ op: 'modifyStep', stepId: old.find((t) => t.name === 'a').id, attrPatch: { tags: ['c'] } }], { ctx: ctx(said, { idGen: makeSeededIdGen('e') }), idGen: makeSeededIdGen('f'), stepIndexCounter: {} });
  assert.equal(valueOf(after.templates), 'email'); assert.equal(said.some((m) => /already wrong/.test(m) && /COND_VALUE/.test(m)), true);
});

test('the document of the caller stays as it is when an edit is checked', () => {
  const before = doc(dnd('Email')); const after = doc(dnd('email')); enforceEditConditions(after, before, ctx()); assert.equal(valueOf(after), 'Email'); assert.equal(valueOf(before), 'Email'); const T = doc(dnd('email')); const shared = T[0].attributes; enforceConditions(T, ctx()); assert.equal(valueOf(T), 'Email'); assert.equal(shared.branches[0].segments[0].conditions[0].conditionValue, 'email', 'a new object, so nobody else sees the change');
});
