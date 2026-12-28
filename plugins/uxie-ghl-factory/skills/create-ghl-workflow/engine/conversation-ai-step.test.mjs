// "Conversation AI" in an ordinary workflow: the AI asks, and the answer picks a way. The form is the builder's own; in this form the step asked,
// waited and went the author's way in a live chat (2026-12-29). Before, the engine stored it as a straight line without its ways.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { liftWorkflow } from './lift.mjs';

const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen('a'), catalog: loadCatalog() });
const tag = (ref, t) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [t] } });
const ATTRS = { question: 'Would you like your bread sliced?', personality: 'Friendly', intent: 'To help customers', additionalInstructions: 'One short sentence', showAdvBotConfig: false, channel: { id: 29, name: 'LIVE CHAT' }, timeout: { value: 10, type: 'minutes' }, skipAction: false, botResponsesLimit: 3, aiReplyWaitTime: 5 };
const step = (more = {}) => ({ ref: 'ask', kind: 'action', type: 'conversation_ai', name: 'Sliced or not', attributes: ATTRS, ...more });
const build = (...graph) => compile({ name: 'Bread', triggers: [{ ref: 't', type: 'contact_tag', name: 'Start', filters: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'ask' }] }], graph }, ctx()).autoSaveBody.workflowData.templates;

test('GHL’s two ways always stand there, and the author’s ways come after them', () => {
  const t = build(step({ branches: [{ name: 'Sliced', condition: 'The person wants it sliced', then: [tag('yes', 'sliced')] }], default: [tag('other', 'other')], onTimeout: [tag('late', 'late')] }));
  const ask = t.find((x) => x.type === 'conversation_ai'), ways = t.filter((x) => x.type === 'transition');
  assert.equal(ask.cat, 'multi-path'); assert.equal(ask.attributes.cat, 'multi-path'); assert.deepEqual(ask.next, ways.map((w) => w.id));
  assert.deepEqual(ask.attributes.transitions.map((x) => [x.name, x.condition, x.conditionType]), [['No Condition Met', 'No Condition Met', 'default'], ['Time Out', 'Bot times out', 'default'], ['Sliced', 'The person wants it sliced', 'user-defined']]);
  for (const [i, name] of ['other', 'late', 'yes'].entries()) { const w = ways[i], s = t.find((x) => x.name === name); assert.equal(w.next, s.id); assert.equal(s.parentKey, w.id); assert.equal(w.parentKey, ask.id); assert.equal(w.order, i); }
  assert.equal(ask.attributes.question, ATTRS.question); assert.equal(ask.attributes.skipAction, false);
});
test('without any way of the author the two ways of GHL still stand there', () => {
  const t = build(step()); assert.deepEqual(t.find((x) => x.type === 'conversation_ai').attributes.transitions.map((x) => x.name), ['No Condition Met', 'Time Out']); assert.equal(t.filter((x) => x.type === 'transition').length, 2);
});
test('a step after it in the same list is refused: it belongs into one of the ways', () => { assert.throws(() => build(step(), tag('after', 'after')), (e) => e.code === 'CONTAINER_NOT_LAST'); });
test('a way without a clear condition, with a name that GHL refuses, twice, or too many: refused', () => {
  const way = (more) => ({ name: 'Sliced', condition: 'wants it sliced', then: [], ...more }), no = (branches, code = 'CONVERSATION_AI_BRANCH') => assert.throws(() => build(step({ branches })), (e) => e.code === code, JSON.stringify(branches).slice(0, 120));
  for (const more of [{ condition: undefined }, { condition: '  ' }, { condition: 'a '.repeat(301) }, { name: undefined }, { name: 'S' }, { name: '1st' }, { name: 'yes, please' }, { name: 'x'.repeat(51) }, { name: 'Time Out' }, { name: 'no condition met' }]) no([way(more)]);
  no([way(), way({ name: 'sliced' })]); no([way({ conditions: [] })], 'BRANCH_KEY'); no(Array.from({ length: 9 }, (_, i) => way({ name: `Way ${i}` }))); assert.ok(build(step({ branches: Array.from({ length: 8 }, (_, i) => way({ name: `Way ${i}` })) })));
});
test('what is stored comes back as the author wrote it', () => {
  const graph = [step({ branches: [{ name: 'Sliced', condition: 'The person wants it sliced', then: [tag('yes', 'sliced')] }], default: [tag('other', 'other')], onTimeout: [] })], t = build(...graph);
  const back = liftWorkflow({ doc: { name: 'Bread', workflowData: { templates: t } } }, { catalog: loadCatalog() }), l = back.ir.graph[0]; assert.deepEqual([back.refusals, back.ir.stored.frozen], [[], {}]);
  assert.equal(l.type, 'conversation_ai'); assert.deepEqual(l.branches.map((b) => [b.name, b.condition, b.then.length]), [['Sliced', 'The person wants it sliced', 1]]); assert.equal(l.default.length, 1); assert.equal(l.onTimeout.length, 0); assert.deepEqual(l.attributes, ATTRS);
});
