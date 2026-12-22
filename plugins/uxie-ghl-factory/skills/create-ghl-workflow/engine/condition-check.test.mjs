// One checker for the conditions of If/Else and Router branches (bl-818, bl-819, bl-1244, bl-1245, bl-1510, bl-1517).
//
// GHL validates no condition: a wrong number, a bare key or a list saves clean, opens clean and takes the wrong branch, or
// crashes the run. Every id and name here is invented; the shapes are the stored ones of the six rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkConditions, enforceConditions, enforceEditConditions, conditionRepairOps } from './condition-check.mjs';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { liftWorkflow } from './lift.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const ctx = (extra = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: () => {}, ...extra });
const codes = (F) => F.map((f) => f.code);
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };

// ── stored documents ─────────────────────────────────────────────────────────────────────
const cond = (conditionType, conditionSubType, conditionValue = '200', conditionOperator = '==') => ({ conditionType, conditionSubType, conditionOperator, conditionValue });
const step = (id, type, next, extra = {}) => ({ id, type, name: `${type} ${id}`, next, attributes: { type, ...(type === 'custom_webhook' ? { saveResponse: true } : {}) }, ...extra });
/** An If/Else whose Yes branch holds `conditions`; each branch leads to the given step or ends. */
const ifElse = (id, conditions, { yes = null, no = null, name = 'Check', type = 'if_else' } = {}) => [
  { id, type, nodeType: 'condition-node', name, next: [`${id}-y`, `${id}-n`],
    attributes: { if: true, branches: [{ id: `${id}-y`, name: 'Yes', operator: 'and', segments: [{ operator: 'and', conditions }] }] } },
  { id: `${id}-y`, type, nodeType: 'branch-yes', name: 'Yes', parent: id, parentKey: id, next: yes, attributes: type === 'router' ? { routerBranch: true } : { if: true } },
  { id: `${id}-n`, type, nodeType: type === 'router' ? 'branch-yes' : 'branch-no', name: 'None', parent: id, parentKey: id, next: no, attributes: type === 'router' ? { routerBranch: true } : { else: true } },
];
const tag0 = (id, next) => step(id, 'add_contact_tag', next, { attributes: { type: 'add_contact_tag', tags: ['x'] } });
const only = (conditions, before = []) => [...before, ...ifElse('ie', conditions)];

const math = (ref) => ({ ref, kind: 'action', type: 'math_operation', name: ref, attributes: { selectField: 'contact.seats', selectFieldtype: 'numerical', updateField: 'contact.seats', updateFieldType: 'numerical', operators: [{ operator: 'add', value: '1' }] } });
const tag = (ref) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [ref] } });
const check = (conditions, name = 'Held?') => ({ ref: 'ie', kind: 'if_else', name, branches: [{ ref: 'y', name: 'Yes', conditions, then: [tag('a')] }, { ref: 'n', name: 'No', else: true, then: [tag('b')] }] });
const build = (graph, extra) => compile({ name: 'WF', triggers: [], graph }, ctx(extra));
const stored = (sub = '1.result', conditions) => build([math('m1'), tag('t'), check(conditions ?? [cond('math_operation', sub, '0', '>')])], { skipConditionCheck: true })._templates;
const edit = (templates, ops, extra = {}) => applyOps(structuredClone(templates), ops, { ctx: ctx({ idGen: makeSeededIdGen('e'), ...extra }), idGen: makeSeededIdGen('f'), stepIndexCounter: { math_operation: 1 } });
const SUB = 'branches[].segments[].conditions[].conditionSubType';
const setSub = (find, replace) => ({ op: 'replaceInAttributes', type: 'if_else', path: SUB, find, replace });
const idOf = (T, name, type) => T.find((t) => t.name === name && (!type || t.type === type)).id;

test('bl-818: four webhooks, and a condition on 1.status after the third: number 1 never runs on this path', () => {
  const doc = (n) => [
    ...ifElse('gate', [cond('contact_detail', 'email', 'x')], { yes: 'w1', no: 'w3', name: 'Gate' }),
    step('w1', 'custom_webhook', 'w2', { stepIndex: 1, name: 'Check first' }), step('w2', 'custom_webhook', null, { stepIndex: 2, name: 'Notify' }),
    step('w3', 'custom_webhook', 'ie', { stepIndex: 3, name: 'Keep open' }), ...ifElse('ie', [cond('custom_webhook', `${n}.status`)], { yes: 'w4', name: 'Stayed open?' }),
    step('w4', 'custom_webhook', null, { stepIndex: 4, name: 'Close' }),
  ];
  const F = checkConditions(doc(1), { catalog });
  assert.deepEqual(codes(F), ['COND_OUTPUT_NOT_BEFORE']);
  assert.equal(F[0].severity, 'refuse');
  assert.deepEqual([F[0].stepId, F[0].stepName, F[0].branch], ['ie', 'Stayed open?', 'Yes']);
  assert.match(F[0].found, /1\.status/);
  assert.match(F[0].fix, /"3\.status"/, 'one webhook runs before it, so the right number is named');
  assert.match(F[0].fix, /Keep open/);
  assert.deepEqual(codes(checkConditions(doc(4), { catalog })), ['COND_OUTPUT_NOT_BEFORE'], 'number 4 runs after it');
  assert.deepEqual(checkConditions(doc(3), { catalog }), [], 'the right number is quiet');
  assert.deepEqual(codes(checkConditions(doc(7), { catalog })), ['COND_OUTPUT_INDEX']);
});

test('bl-819 and bl-1510: no step has that number, so nothing can fill it', () => {
  const doc = (n) => only([cond('math_operation', `${n}.result`, 0, '>')], [step('m1', 'math_operation', 'm2', { stepIndex: 10, name: 'Seats' }), step('m2', 'math_operation', 'ie', { stepIndex: 11, name: 'Held' })]);
  const F = checkConditions(doc(1), { catalog });
  assert.deepEqual(codes(F), ['COND_OUTPUT_INDEX']);
  assert.match(F[0].fix, /10 \('Seats'\)/);
  assert.match(F[0].fix, /11 \('Held'\)/, 'two can be meant, so both are listed and none is chosen');
  assert.deepEqual(checkConditions(doc(11), { catalog }), []);
});

test('bl-1245: with a stepIndex the number is the step\'s own, not its place in the array', () => {
  const steps = [step('a', 'math_operation', 'b', { stepIndex: 1, name: 'Minus' }), step('b', 'math_operation', 'ie', { stepIndex: 4, name: 'Held check' }), step('late', 'math_operation', null, { stepIndex: 2, name: 'Plus' })];
  const doc = (n) => [...steps, ...ifElse('ie', [cond('math_operation', `${n}.result`, 0, '>')], { yes: 'late' })];
  assert.deepEqual(checkConditions(doc(4), { catalog }), []);
  assert.deepEqual(codes(checkConditions(doc(2), { catalog })), ['COND_OUTPUT_NOT_BEFORE'], 'second in the chain, but it is number 4; number 2 runs later');
});

test('a step with no stepIndex answers to both counts, as the output check does today', () => {
  const doc = (n) => only([cond('math_operation', `${n}.result`, 0, '>')], [step('m1', 'math_operation', 'm2'), step('m2', 'math_operation', 'ie')]);
  for (const n of [0, 1, 2]) assert.deepEqual(checkConditions(doc(n), { catalog }), [], `${n}`);
  assert.deepEqual(codes(checkConditions(doc(3), { catalog })), ['COND_OUTPUT_INDEX']);
});

test('no step of that kind at all: the fix says which step to add', () => {
  const F = checkConditions(only([cond('chatgpt', '1.response', 'YES')]), { catalog });
  assert.deepEqual(codes(F), ['COND_OUTPUT_INDEX']);
  assert.match(F[0].fix, /chatgpt step before/);
});

test('"before" follows every way a run can go: goto, a joined branch, a loop body, a router lane to its left', () => {
  const jump = [step('m', 'math_operation', 'g', { stepIndex: 1 }), { id: 'g', type: 'goto', name: 'Go', attributes: { targetNodeId: 'ie' } }, ...ifElse('ie', [cond('math_operation', '1.result', 0, '>')])];
  assert.deepEqual(checkConditions(jump, { catalog }), []);
  const viaBranch = [...ifElse('a', [cond('contact_detail', 'email', 'x')], { yes: 'm', no: 'g', name: 'A' }), step('m', 'math_operation', 'ie', { stepIndex: 1 }), { id: 'g', type: 'goto', name: 'Go', attributes: { targetNodeId: 'ie' } },
    ...ifElse('ie', [cond('math_operation', '1.result', 0, '>')])];
  assert.deepEqual(checkConditions(viaBranch, { catalog }), [], 'one way in passes it: allowed, the other way is the author\'s choice');
  const loop = [{ id: 'l', type: 'loop', name: 'Loop', next: 'after', attributes: {} }, step('m', 'math_operation', null, { stepIndex: 1, parentContainerId: 'l', parentKey: 'l' }), step('after', 'add_contact_tag', 'ie', { parentKey: 'l' }), ...ifElse('ie', [cond('math_operation', '1.result', 0, '>')])];
  assert.deepEqual(checkConditions(loop, { catalog }), []);
  const lanes = (yes, no) => [...ifElse('r', [cond('contact_detail', 'email', 'x')], { type: 'router', name: 'Router', yes, no }), step('m', 'math_operation', null, { stepIndex: 1 }), ...ifElse('ie', [cond('math_operation', '1.result', 0, '>')])];
  assert.deepEqual(checkConditions(lanes('m', 'ie'), { catalog }), [], 'a router runs its lanes left to right');
  assert.deepEqual(codes(checkConditions(lanes('ie', 'm'), { catalog })), ['COND_OUTPUT_NOT_BEFORE'], 'the lane to its right runs later');
});

test('a Router branch is checked like an If/Else branch', () => {
  const doc = [step('w', 'custom_webhook', 'r', { stepIndex: 2, name: 'Hook' }), ...ifElse('r', [cond('custom_webhook', '1.status'), cond('custom_values', 'seats_held', '1')], { type: 'router', name: 'Route' })];
  const F = checkConditions(doc, { catalog });
  assert.deepEqual(codes(F).sort(), ['COND_CUSTOM_VALUE_KEY', 'COND_OUTPUT_INDEX']);
  assert.ok(F.every((f) => f.stepId === 'r' && f.branch === 'Yes'));
});

test('Google Sheets: the condition group is `sheet`, the step is google_sheets', () => {
  const doc = (n) => only([cond('sheet', `${n}.A`, 'x')], [step('s', 'google_sheets', 'ie', { stepIndex: 2, attributes: { type: 'google_sheets', action: { id: 'lookup_row' } } })]);
  assert.deepEqual(checkConditions(doc(2), { catalog }), []);
  assert.match(checkConditions(doc(1), { catalog })[0].fix, /"2\.A"/);
});

test('bl-1244: a custom value is named with its braces', () => {
  for (const sub of ['{{custom_values.test_seats_held}}', '{{ custom_values.test_seats_held }}']) assert.deepEqual(checkConditions(only([cond('custom_values', sub, '1')]), { catalog }), [], sub);
  const [f] = checkConditions(only([cond('custom_values', 'test_seats_held', '1')]), { catalog });
  assert.equal(f.code, 'COND_CUSTOM_VALUE_KEY');
  assert.match(f.fix, /"\{\{custom_values\.test_seats_held\}\}"/);
  assert.match(checkConditions(only([cond('custom_values', 'custom_values.test_seats_held', '1')]), { catalog })[0].fix, /"\{\{custom_values\.test_seats_held\}\}"/);
  // An id says nothing about the key, unless the account's list is known.
  const id = 'Ab3De6Gh9Jk2Mn5Pq8St';
  assert.match(checkConditions(only([cond('custom_values', id, '1')]), { catalog })[0].fix, /<key>/);
  const customValues = [{ id, name: 'Seats held', fieldKey: '{{ custom_values.test_seats_held }}' }];
  for (const said of [id, 'Seats held', 'test_seats_held']) assert.match(checkConditions(only([cond('custom_values', said, '1')]), { catalog, customValues })[0].fix, /"\{\{custom_values\.test_seats_held\}\}"/, said);
});

test('bl-1517: "is active in" takes one workflow id as text', () => {
  const c = (v) => only([cond('workflow_contact', 'workflow_contact', v, 'index-of-true')]);
  assert.deepEqual(checkConditions(c('wf-one'), { catalog }), []);
  assert.deepEqual(checkConditions(c('any_other_workflow'), { catalog }), []);
  const [one] = checkConditions(c(['wf-one']), { catalog });
  assert.equal(one.code, 'COND_LIST_FOR_ONE');
  assert.match(one.fix, /conditionValue: "wf-one"/);
  const [two] = checkConditions(c(['wf-one', 'wf-two']), { catalog });
  assert.match(two.fix, /one condition for each/);
  assert.match(two.fix, /"or"/);
  assert.equal(checkConditions(c([]), { catalog })[0].code, 'COND_LIST_FOR_ONE');
  // A tag condition is a list by design.
  assert.deepEqual(checkConditions(only([cond('contact_detail', 'tags', ['vip'], 'index-of-true')]), { catalog }), []);
});

test('controls: the rows proven live in the corpus page give no finding', () => {
  const producers = ['number_formatter', 'text_formatter', 'math_operation', 'datetime_formatter', 'custom_code', 'array_functions', 'task-notification', 'chatgpt', 'custom_webhook'];
  const chain = [...producers.map((t, i) => step(`p${i}`, t, producers[i + 1] ? `p${i + 1}` : 'a1', { stepIndex: 1 })), step('a1', 'ai_agent', 'a2', { stepIndex: 1 }), step('a2', 'ai_agent', 'ie', { stepIndex: 2 })];
  const F = checkConditions(only([
    cond('custom_values', '{{custom_values.region}}', 'north'), cond('workflow_contact', 'workflow_contact', 'wf-one', 'index-of-true'), cond('workflow_contact', 'workflow_contact', 'wf-one', 'index-of-false'),
    cond('number_formatter', '1.result', '40', '>'), cond('text_formatter', '1.result', 'ALPHA'), cond('math_operation', '1.result', '40', '>'), cond('datetime_formatter', '1.days', '1000', '<'),
    cond('custom_code', '1.output.v', '40', '>'), cond('array_functions', '1.sum', '40', '>'), cond('task-notification', '1.title', 'T-alpha'), cond('chatgpt', '1.response', 'YES'), cond('custom_webhook', '1.status', '200'),
    cond('inboundWebhookRequest', 'tcwf.kind', 'alpha'), cond('ai_agent', '2.verdict', 'match'), cond('trigger', 'trigger', 'trigger-id'), cond('opportunities', 'monetaryParsedValue', '100', '>'),
  ], chain), { catalog });
  assert.deepEqual(F, []);
});

test('the vocabulary findings come out of the same door; onlyIds limits the steps that are judged', () => {
  const doc = [...ifElse('a', [cond('contact_detail', 'email', 'x', 'between')], { name: 'A', yes: 'b' }), ...ifElse('b', [cond('custom_values', 'bare', '1')], { name: 'B' })];
  assert.deepEqual(checkConditions(doc, { catalog }).map((f) => [f.code, f.stepId, f.severity]), [['IFELSE_VOCAB', 'a', 'refuse'], ['COND_CUSTOM_VALUE_KEY', 'b', 'refuse']]);
  assert.deepEqual(codes(checkConditions(doc, { catalog, onlyIds: new Set(['b']) })), ['COND_CUSTOM_VALUE_KEY']);
  for (const bad of [undefined, null, [], [null], [{ id: 'x' }], [{ id: 'x', type: 'if_else', nodeType: 'condition-node', attributes: { branches: [null, { segments: [null, { conditions: [null, 'x', {}] }] }] } }]]) checkConditions(bad, { catalog });
});

// ── loops, math steps with no number, a webhook that saves nothing ───────────────────────
const inLoop = (conditions, { over = 'list', tagged = true } = {}) => {
  const T = [{ id: 'l', type: 'loop', name: 'Each order', next: 'ie', attributes: { type: 'loop', loopOver: over, items: '{{inboundWebhookRequest.items}}', exitNext: 'after' } },
    ...ifElse('ie', conditions, { yes: 'after' }), step('after', 'add_contact_tag', null, { parentKey: 'ie-y' })];
  if (tagged) for (const t of T.slice(1, 4)) t.parentContainerId = 'l';
  T[1].parentKey = 'l';
  return T;
};

test('inside a loop body a condition can read the current item, exactly as the builder stores it', () => {
  for (const sub of ['{{loopItem.status}}', '{{loopItem}}', '{{ loopItem.address.city }}', '{{loopItem.[Order status]}}']) {
    for (const tagged of [true, false]) assert.deepEqual(checkConditions(inLoop([cond('custom_values', sub, 'open')], { tagged }), { catalog }), [], `${sub} ${tagged}`);
  }
  assert.deepEqual(checkConditions(inLoop([cond('custom_values', '{{loopCounter}}', '3')], { over: 'range' }), { catalog }), []);
  // Deeper in the body: an If/Else in a branch of an If/Else, and only the outer one says which loop it is in.
  const outer = inLoop([cond('contact_detail', 'email', 'x')]);
  outer.find((t) => t.id === 'ie-n').next = 'in';
  const inner = ifElse('in', [cond('custom_values', '{{loopItem.status}}', 'open')], { name: 'Inner' });
  inner[0].parentKey = 'ie-n';
  assert.deepEqual(checkConditions([...outer, ...inner], { catalog }), []);
});

test('a step after a step in a branch inside a loop is in the loop, also when nothing on it says so', () => {
  const T = inLoop([cond('contact_detail', 'email', 'x')]);
  T.push(step('in', 'add_contact_tag', 'late', { parentKey: 'ie-n', parent: 'ie-n', parentContainerId: 'l' }));
  T.find((t) => t.id === 'ie-n').next = 'in';
  const late = ifElse('late', [cond('custom_values', '{{loopItem.status}}', 'open')], { name: 'Late' });
  Object.assign(late[0], { parentKey: 'in', parent: 'ie-n' });
  assert.deepEqual(checkConditions([...T, ...late], { catalog }), []);
});

test('outside a loop, or in the other kind of loop, the current item is empty: refused, with the form that works', () => {
  const [out] = checkConditions(only([cond('custom_values', '{{loopItem.status}}', 'open')]), { catalog });
  assert.deepEqual([out.code, out.severity], ['COND_LOOP_FIELD', 'refuse']);
  assert.match(out.why, /outside/);
  assert.match(out.fix, /body of the loop/);
  // The step after the loop hangs under the last body step, and is outside.
  const T = inLoop([cond('contact_detail', 'email', 'x')]);
  T.find((t) => t.id === 'after').next = 'z';
  const after = ifElse('z', [cond('custom_values', '{{loopItem.status}}', 'open')], { name: 'After' });
  after[0].parentKey = 'after';
  assert.deepEqual(checkConditions([...T, ...after], { catalog }).map((f) => [f.code, f.stepId]), [['COND_LOOP_FIELD', 'z']]);
  assert.match(checkConditions(inLoop([cond('custom_values', '{{loopItem.status}}', 'open')], { over: 'range' }), { catalog })[0].fix, /\{\{loopCounter\}\}/);
  assert.match(checkConditions(inLoop([cond('custom_values', '{{loopCounter}}', '3')]), { catalog })[0].fix, /\{\{loopItem/);
  const [bare] = checkConditions(inLoop([cond('custom_values', 'loopItem.status', 'open')]), { catalog });
  assert.equal(bare.code, 'COND_CUSTOM_VALUE_KEY');
  assert.match(bare.fix, /"\{\{loopItem\.status\}\}"/, 'the braces are missing, not the custom value');
});

test('another merge tag under custom_values is a warning: nobody has measured it', () => {
  const [f] = checkConditions(only([cond('custom_values', '{{contact.city}}', 'x')]), { catalog });
  assert.deepEqual([f.code, f.severity], ['COND_CUSTOM_VALUE_KEY', 'warn']);
});

test('a math step with no number is number 0, on every branch, and 0 is what the fix names', () => {
  const doc = (n, extra = {}) => [...ifElse('gate', [cond('contact_detail', 'email', 'x')], { yes: 'm1', no: 'm2', name: 'Gate' }), step('m1', 'math_operation', null, { name: 'Plus' }), step('m2', 'math_operation', 'm3', { name: 'Minus' }),
    step('m3', 'math_operation', 'ie', { name: 'Times', ...extra }), ...ifElse('ie', [cond('math_operation', `${n}.result`, 0, '>')])];
  assert.deepEqual(checkConditions(doc(0), { catalog }), [], 'the first math step is on the other branch');
  const one = only([cond('math_operation', '7.result', 0, '>')], [step('m1', 'math_operation', 'ie', { name: 'Seats' })]);
  assert.match(checkConditions(one, { catalog })[0].fix, /"0\.result"/);
  assert.match(checkConditions(one, { catalog })[0].fix, /Seats/);
  const both = checkConditions(doc(7, { stepIndex: 4 }), { catalog })[0].fix;
  assert.match(both, /0 \('Minus'\)/); assert.match(both, /4 \('Times'\)/);
  // A number of its own is not 0.
  assert.deepEqual(codes(checkConditions(only([cond('math_operation', '0.result', 0, '>')], [step('m1', 'math_operation', 'ie', { stepIndex: 1 })]), { catalog })), ['COND_OUTPUT_INDEX']);
  // For another kind of step no number is known, so none is named.
  const other = checkConditions(only([cond('text_formatter', '7.result', 'A')], [step('f', 'text_formatter', 'ie', { name: 'Upper' })]), { catalog })[0];
  assert.doesNotMatch(other.fix, /"\d+\.result"/); assert.match(other.fix, /'Upper'/); assert.match(other.fix, /no number/);
});

test('custom_webhook: 1.status is empty while the step does not save its response, so that is a warning', () => {
  const doc = (attributes) => only([cond('custom_webhook', '1.status')], [step('w', 'custom_webhook', 'ie', { stepIndex: 1, name: 'Hook', attributes: { type: 'custom_webhook', ...attributes } })]);
  for (const a of [{ saveResponse: false }, {}]) {
    const F = checkConditions(doc(a), { catalog });
    assert.deepEqual(F.map((f) => [f.code, f.severity]), [['COND_OUTPUT_NOT_SAVED', 'warn']]);
    assert.match(F[0].fix, /saveResponse: true/); assert.match(F[0].fix, /'Hook'/);
  }
  assert.deepEqual(checkConditions(doc({ saveResponse: true }), { catalog }), []);
  const said = [];
  enforceConditions(doc({}), ctx({ warn: (m) => said.push(m) }));
  assert.equal(said.filter((m) => /COND_OUTPUT_NOT_SAVED/.test(m)).length, 1, 'said, and not refused');
});

test('small rules that nothing else shows', () => {
  // Two webhooks with no number can both be the one that is named: one of them saves its response, so nobody can say it is empty.
  const hook = (id, next, saveResponse) => step(id, 'custom_webhook', next, { attributes: { type: 'custom_webhook', saveResponse } });
  assert.deepEqual(checkConditions(only([cond('custom_webhook', '1.status')], [hook('w1', 'w2', true), hook('w2', 'ie', false)]), { catalog }), []);
  // Only a math step is number 0 wherever it stands.
  const two = (type) => [...ifElse('g', [cond('contact_detail', 'email', 'x')], { yes: 'a', no: 'b', name: 'Gate' }), step('a', type, null), step('b', type, 'ie'), ...ifElse('ie', [cond(type, '0.result', 'A')])];
  assert.deepEqual(checkConditions(two('math_operation'), { catalog }), []);
  assert.deepEqual(codes(checkConditions(two('text_formatter'), { catalog })), ['COND_OUTPUT_NOT_BEFORE']);
  // Rows with no id, or with the same id twice, cannot be merged: the op holds them whole.
  for (const ids of [[undefined, undefined], ['c1', 'c1'], ['c1', undefined]]) {
    const rows = [cond('custom_values', 'seats', '1'), cond('contact_detail', 'email', 'x')].map((c, i) => ({ ...c, ...(ids[i] ? { __conditionId: ids[i] } : {}) }));
    const T = only(rows);
    assert.deepEqual(conditionRepairOps(T, checkConditions(T, { catalog }))[0].attrPatch.branches[0].segments[0].conditions, [{ ...rows[0], conditionSubType: '{{custom_values.seats}}' }, rows[1]], ids.join());
  }
  // The hatch works for an edit too.
  const T = stored();
  assert.equal(refusal(() => edit(T, [setSub('1.result', '8.result')], { skipConditionCheck: true })), null);
});

test('loop membership, as the builder reads it', () => {
  const item = (T) => codes(checkConditions(T, { catalog }));
  const F = [cond('custom_values', '{{loopItem.status}}', 'open')];
  const loop = (attributes = {}) => ({ id: 'l', type: 'loop', name: 'Each', next: 'a', attributes: { type: 'loop', loopOver: 'list', items: '{{x.items}}', ...attributes } });
  const body = (next, extra = {}) => step('a', 'add_contact_tag', next, { parentKey: 'l', parentContainerId: 'l', ...extra });
  const at = (parentKey) => { const T = ifElse('ie', F); T[0].parentKey = parentKey; return T; };
  assert.deepEqual(item([loop(), body('ie'), ...at('a')]), [], 'after a body step');
  // A step further down, under a step that is itself not in the loop, is not in it.
  assert.deepEqual(item([loop(), body('b'), step('b', 'add_contact_tag', 'ie', { parentKey: 'a' }), ...at('b')]), ['COND_LOOP_FIELD']);
  // The legs of a wait or a split carry no tag: the step they belong to is asked.
  assert.deepEqual(item([loop(), body(['p']), { id: 'p', type: 'transition', name: 'Path', parentKey: 'a', parent: 'a', next: 'ie', attributes: {} }, ...at('p')]), []);
  // The step the loop goes on to can hold an old tag. It is outside, and so is what follows it.
  assert.deepEqual(item([loop({ exitNext: 'z' }), body('z'), step('z', 'add_contact_tag', 'ie', { parentKey: 'a', parentContainerId: 'l' }), ...at('z')]), ['COND_LOOP_FIELD']);
});

test('the picker vocabulary refuses in an If/Else and only warns in a Router', () => {
  const doc = (type) => ifElse('r', [cond('contact_detail', 'email', 'x', 'between')], { type, name: 'Route' });
  assert.deepEqual(checkConditions(doc('if_else'), { catalog }).map((f) => [f.code, f.severity]), [['IFELSE_VOCAB', 'refuse']]);
  assert.deepEqual(checkConditions(doc('router'), { catalog }).map((f) => [f.code, f.severity]), [['IFELSE_VOCAB', 'warn']]);
  const said = [];
  assert.doesNotThrow(() => enforceConditions(doc('router'), ctx({ warn: (m) => said.push(m) })));
  assert.equal(said.filter((m) => /IFELSE_VOCAB/.test(m)).length, 1, 'and says it');
  assert.throws(() => enforceConditions(doc('if_else'), ctx()), (e) => e.code === 'IFELSE_VOCAB');
});

test('steps kept as GHL stored them count as producers, and only as that', () => {
  const kept = [step('m1', 'math_operation', 'ie', { stepIndex: 5, name: 'Kept' }), ...ifElse('old', [cond('custom_values', 'bare', '1')], { name: 'Kept check' })];
  const own = ifElse('ie', [cond('math_operation', '5.result', 0, '>')]);
  assert.equal(refusal(() => enforceConditions(own, ctx()))?.code, 'COND_OUTPUT_INDEX', 'control: without them number 5 does not exist');
  assert.equal(refusal(() => enforceConditions(own, ctx(), kept.slice(0, 1))), null);
});

// ── build ────────────────────────────────────────────────────────────────────────────────

test('build refuses each fault with its own code, names the step and gives the fix', () => {
  for (const [code, conditions, fix] of [
    ['COND_OUTPUT_INDEX', [cond('math_operation', '3.result', '0', '>')], /1 \('m1'\)/],
    ['COND_CUSTOM_VALUE_KEY', [cond('custom_values', 'seats', '1')], /\{\{custom_values\.seats\}\}/],
    ['COND_LIST_FOR_ONE', [cond('workflow_contact', undefined, ['wf-one'], 'index-of-true')], /"wf-one"/],
  ]) {
    const e = refusal(() => build([math('m1'), math('m2'), check(conditions)]));
    assert.equal(e?.name, 'IRError', code); assert.equal(e.code, code);
    assert.match(e.message, /'Held\?'/); assert.match(e.message, /'Yes'/); assert.match(e.message, fix);
    assert.equal(e.findings[0].code, code);
  }
  assert.equal(refusal(() => build([math('m1'), math('m2'), check([cond('math_operation', '2.result', '0', '>')])])), null);
  assert.equal(refusal(() => build([math('m1'), check([cond('custom_values', 'seats', '1')])], { skipConditionCheck: true })), null, 'the way through');
});

test('build: several faults come in one refusal; the vocabulary refusal keeps its code and its own way through', () => {
  const e = refusal(() => build([math('m1'), check([cond('math_operation', '9.result', '0', '>'), cond('custom_values', 'seats', '1')])]));
  assert.match(e.message, /9\.result[\s\S]*seats/);
  assert.equal(e.findings.length, 2);
  const vocab = [math('m1'), check([cond('contact_detail', 'email', 'x', 'between')])];
  assert.equal(refusal(() => build(vocab))?.code, 'IFELSE_VOCAB');
  assert.equal(refusal(() => build(vocab, { skipIfElseVocab: true })), null);
});

test('a stored workflow that already holds a fault can still be lifted; the build of it says what is wrong', () => {
  const good = build([math('m1'), check([cond('math_operation', '1.result', '0', '>')])]).autoSaveBody;
  const doc = { name: 'WF', locationId: 'LOC', companyId: 'CID', meta: good.meta, workflowData: structuredClone(good.workflowData) };
  doc.workflowData.templates.find((t) => t.nodeType === 'condition-node').attributes.branches[0].segments[0].conditions[0].conditionSubType = '5.result';
  const lifted = liftWorkflow({ doc }, { catalog });
  assert.ok(lifted.ir);
  assert.equal(refusal(() => compile(structuredClone(lifted.ir), ctx({ pinIds: true, pins: lifted.ir.stored.pins })))?.code, 'COND_OUTPUT_INDEX');
});

test('a step that a lifted spec carries as stored still counts for the condition after it', () => {
  const loop = { ref: 'l', kind: 'loop', name: 'Each order', items: '{{inboundWebhookRequest.items}}', body: [math('m1')] };
  const good = build([loop, check([cond('math_operation', '1.result', '0', '>')])]).autoSaveBody;
  const doc = { name: 'WF', locationId: 'LOC', companyId: 'CID', meta: good.meta, workflowData: structuredClone(good.workflowData) };
  doc.workflowData.templates.find((t) => t.type === 'loop').attributes.futureOption = 'x';   // our form cannot write this, so the loop and its body stay as stored
  const lifted = liftWorkflow({ doc }, { catalog });
  assert.deepEqual(lifted.report.frozen.map((f) => f.name), ['Each order']);
  assert.equal(refusal(() => compile(structuredClone(lifted.ir), ctx({ pinIds: true, pins: lifted.ir.stored.pins }))), null);
});

test('the first step after a loop with no body is outside it', () => {
  const T = [{ id: 'l', type: 'loop', name: 'Empty', next: 'ie', attributes: { type: 'loop', loopOver: 'list', items: '{{inboundWebhookRequest.items}}', exitNext: 'ie' } }, ...ifElse('ie', [cond('custom_values', '{{loopItem.status}}', 'open')])];
  T[1].parentKey = 'l';
  assert.deepEqual(codes(checkConditions(T, { catalog })), ['COND_LOOP_FIELD']);
});

// ── edit ─────────────────────────────────────────────────────────────────────────────────

test('bl-1510: delete and append renumber the math step; the condition nobody touched is refused, with the new number', () => {
  const T = stored();
  const e = refusal(() => edit(T, [{ op: 'deleteStep', stepId: idOf(T, 'm1') }, { op: 'insertBefore', beforeId: idOf(T, 't'), step: math('again') }]));
  assert.equal(e?.code, 'COND_OUTPUT_INDEX');
  assert.match(e.message, /"2\.result"/);
  assert.match(e.message, /same edit/);
  const done = edit(T, [{ op: 'deleteStep', stepId: idOf(T, 'm1') }, { op: 'insertBefore', beforeId: idOf(T, 't'), step: math('again') },
    setSub('1.result', '2.result')]);
  assert.ok(JSON.stringify(done.templates).includes('2.result'), 'the same edit with the condition corrected goes through');
});

test('an edit refuses the condition it writes, and one it puts in front of its own step', () => {
  const T = stored();
  assert.equal(refusal(() => edit(T, [setSub('1.result', '8.result')]))?.code, 'COND_OUTPUT_INDEX');
  const bare = check([cond('custom_values', 'seats', '1')], 'New check');
  assert.equal(refusal(() => edit(T, [{ op: 'insertBefore', beforeId: idOf(T, 't'), step: bare, attachTailTo: 'Yes' }]))?.code, 'COND_CUSTOM_VALUE_KEY');
  const later = build([tag('t'), math('m1'), check([cond('math_operation', '1.result', '0', '>')])])._templates;
  const moved = refusal(() => edit(later, [{ op: 'moveStep', stepId: idOf(later, 'm1'), afterId: idOf(later, 'a') }]));
  assert.equal(moved?.code, 'COND_OUTPUT_NOT_BEFORE', 'the math step now runs after the condition that reads it');
});

/** The ops in the message, as an agent would copy them. */
const opsIn = (e) => [...e.message.matchAll(/^\s*(\{"op":.*\})$/gm)].map((m) => JSON.parse(m[1]));

test('the refusal of an edit carries an op that repairs exactly that step, and it works as it stands', () => {
  // Number 11 and number 1 in one workflow: a replace of the text "1.result" would change both, and other steps too.
  const eleven = [cond('math_operation', '1.result', '0', '>'), cond('text_formatter', '11.result', 'A')];
  const T = build([math('m1'), { ref: 'f', kind: 'action', type: 'text_formatter', name: 'Case', attributes: { type: 'text_formatter', formatterType: 'upper_case', field: '{{math_operation.1.result}} 1.result' } }, tag('t'), check(eleven)],
    { skipConditionCheck: true, skipEnforcement: true, ignoreUnresolved: true })._templates;
  T.find((t) => t.name === 'Case').stepIndex = 11;
  const ops = [{ op: 'deleteStep', stepId: idOf(T, 'm1') }, { op: 'insertBefore', beforeId: idOf(T, 't'), step: math('again') }];
  const e = refusal(() => edit(T, ops));
  assert.equal(e?.code, 'COND_OUTPUT_INDEX');
  assert.doesNotMatch(e.message, /replaceInAttributes|retypeStep/);
  const [fix, ...more] = opsIn(e);
  assert.deepEqual(more, []);
  assert.deepEqual([fix.op, fix.stepId, Object.keys(fix.attrPatch)], ['modifyStep', idOf(T, 'Held?', 'if_else'), ['branches']]);
  const done = edit(T, [...ops, fix]).templates;
  const branches = (X) => X.find((t) => t.name === 'Held?').attributes.branches;
  const want = structuredClone(branches(T));
  want[0].segments[0].conditions[0].conditionSubType = '2.result';
  assert.deepEqual(branches(done), want, 'one field of one condition changed, and nothing else in the step');
  assert.deepEqual(done.find((t) => t.name === 'Case').attributes, T.find((t) => t.name === 'Case').attributes);
});

test('the op in the refusal: every sure fault of the step at once, a hole where the author must choose, and the same for a Router', () => {
  const T = stored(null, [cond('custom_values', 'seats', '1'), cond('math_operation', '1.result', '0', '>'), cond('workflow_contact', 'workflow_contact', ['wf-one'], 'index-of-true')]);
  const e = refusal(() => edit(T, [{ op: 'modifyStep', stepId: idOf(T, 'Held?', 'if_else'), attrPatch: { conditionName: 'x', branches: T.find((t) => t.name === 'Held?').attributes.branches.map((b) => ({ ...b, name: 'Yes, held' })) } }]));
  const [fix] = opsIn(e);
  const after = edit(T, [fix]).templates.find((t) => t.name === 'Held?').attributes.branches[0].segments[0].conditions;
  assert.deepEqual(after.map((c) => [c.conditionSubType, c.conditionValue]), [['{{custom_values.seats}}', '1'], ['1.result', '0'], ['workflow_contact', 'wf-one']]);
  // Two steps can be meant: the number is left open, and the text says so.
  const two = build([math('m1'), math('m2'), check([cond('math_operation', '2.result', '0', '>')])])._templates;
  const open = refusal(() => edit(two, [setSub('2.result', '9.result')]));
  assert.match(JSON.stringify(opsIn(open)), /<number>\.result/);
  assert.match(open.message, /fill in every <…>[^\n]*<number>/i);
  // A Router: the same op, merged row by row on the ids.
  const R = build([math('m1'), { ref: 'r', kind: 'router', name: 'Route', branches: [{ ref: 'r1', name: 'One', conditions: [cond('math_operation', '1.result', '0', '>')], then: [tag('a')] }, { ref: 'r2', name: 'Two', conditions: [cond('contact_detail', 'email', 'x@example.com')], then: [] }] }])._templates;
  const route = (X) => X.find((t) => t.type === 'router' && t.nodeType === 'condition-node').attributes.branches;
  const bad = structuredClone(R);
  route(bad)[0].segments[0].conditions[0].conditionSubType = '4.result';
  const [op] = conditionRepairOps(bad, checkConditions(bad, { catalog }));
  assert.deepEqual(route(edit(bad, [op]).templates), route(R), 'one field of one condition, and every other key as it was');
});

test('a fault with no sure correction still names the op and the step', () => {
  const T = stored();
  const id = idOf(T, 'Held?', 'if_else');
  const branches = structuredClone(T.find((t) => t.id === id).attributes.branches);
  branches[0].segments[0].conditions[0] = { ...branches[0].segments[0].conditions[0], conditionType: 'custom_values', conditionSubType: '{{loopItem.status}}', conditionOperator: '==' };
  const e = refusal(() => edit(T, [{ op: 'modifyStep', stepId: id, attrPatch: { branches } }]));
  assert.equal(e?.code, 'COND_LOOP_FIELD');
  assert.match(e.message, new RegExp(`"op":"modifyStep","stepId":"${id}"`));
});

test('a step that the edit itself adds has no op to repair it: correct it where it is written', () => {
  const T = stored();
  const e = refusal(() => edit(T, [{ op: 'insertBefore', beforeId: idOf(T, 't'), step: check([cond('math_operation', '9.result', '0', '>')], 'New check'), attachTailTo: 'Yes' }]));
  assert.deepEqual(opsIn(e), []);
  assert.match(e.message, /'New check'[^\n]*op that adds it/);
});

test('one fault is the same fault before and after an edit, also when only its number code changes', () => {
  // 2.result: number 2 does not exist before the edit; the edit adds a math step after the check, which takes number 2.
  const T = stored('2.result');
  const said = [];
  const r = edit(T, [{ op: 'insertAfter', afterId: idOf(T, 'a'), step: math('later') }], { warn: (m) => said.push(m) });
  assert.ok(r.templates.some((t) => t.name === 'later' && t.stepIndex === 2));
  assert.equal(said.filter((m) => /COND_OUTPUT_NOT_BEFORE/.test(m) && /did not write/.test(m)).length, 1, 'an older fault, so a warning');
});

test('a branch that the same edit adds has another id on the next try: the op names it by its name', () => {
  const T = stored();
  const ie = idOf(T, 'Held?', 'if_else');
  const renumber = [{ op: 'deleteStep', stepId: idOf(T, 'm1') }, { op: 'insertBefore', beforeId: idOf(T, 't'), step: math('again') }];
  const add = (conditions, name = 'Vip') => ({ op: 'addBranch', containerId: ie, name, conditions });
  const vip = [cond('contact_detail', 'email', 'x@example.com')];
  // Another id each time, as in real life.
  let n = 0;
  const live = (ops) => applyOps(structuredClone(T), ops, { ctx: ctx({ idGen: makeSeededIdGen(`e${n += 1}`) }), idGen: makeSeededIdGen(`f${n}`), stepIndexCounter: { math_operation: 1 } });
  const e = refusal(() => live([...renumber, add(vip)]));
  const [fix] = opsIn(e);
  assert.deepEqual(fix.attrPatch.branches.map((b) => Object.keys(b)), [['id', 'segments'], ['name']]);
  const done = live([...renumber, add(vip), fix]).templates.find((t) => t.id === ie).attributes.branches;
  assert.deepEqual(done.map((b) => [b.name, b.segments[0].conditions[0].conditionSubType]), [['Yes', '2.result'], ['Vip', 'email']]);
  // The fault is in the new branch: the correction goes into the op that adds it.
  const inNew = refusal(() => live([add([cond('math_operation', '7.result', '0', '>'), cond('contact_detail', 'email', 'x@example.com')])]));
  const [own] = opsIn(inNew);
  assert.deepEqual(own, add([cond('math_operation', '1.result', '0', '>'), cond('contact_detail', 'email', 'x@example.com')]));
  assert.ok(live([own]));
  // Two branches with one name: nobody can say which, so the copied op is refused with a reason, and nothing is lost.
  const twin = refusal(() => live([...renumber, add(vip, 'Yes')]));
  assert.match(refusal(() => live([...renumber, add(vip, 'Yes'), ...opsIn(twin)]))?.message, /'Yes'[^\n]*(?:2|two) branches/);
});

test('a step that the edit adds: the corrected condition is given whole, for the op that adds it', () => {
  const T = stored();
  const step = check([cond('contact_detail', 'email', 'x@example.com'), cond('math_operation', '9.result', '0', '>')], 'New check');
  const e = refusal(() => edit(T, [{ op: 'insertBefore', beforeId: idOf(T, 'm1'), step, attachTailTo: 'Yes' }]));
  assert.match(e.message, /'New check'[^\n]*condition 2 of branch 'Yes'/);
  assert.match(e.message, /<number>/, 'the only math step runs after it');
  const after = refusal(() => edit(T, [{ op: 'insertAfter', afterId: idOf(T, 'm1'), step, attachTailTo: 'Yes' }]));
  step.branches[0].conditions[1] = JSON.parse(/^\s*(\{"conditionType".*\})$/m.exec(after.message)[1]);
  assert.deepEqual(step.branches[0].conditions[1], cond('math_operation', '1.result', '0', '>'));
  assert.ok(edit(T, [{ op: 'insertAfter', afterId: idOf(T, 'm1'), step, attachTailTo: 'Yes' }]));
});

test('a hole of our own advice that was copied as it stands is refused by name, wherever it stands', () => {
  const doc = (c) => only([c], [step('m1', 'math_operation', 'm2', { stepIndex: 3, name: 'Seats' }), step('m2', 'math_operation', 'ie', { stepIndex: 4, name: 'Held' })]);
  for (const [c, hole, says] of [
    [cond('math_operation', '<number>.result', '0', '>'), '<number>', /3 \('Seats'\), 4 \('Held'\)/], [cond('chatgpt', '<number>.response', 'YES'), '<number>', /put a chatgpt step/],
    [cond('custom_values', '{{custom_values.<key>}}', '1'), '<key>', /list_account_entities/], [cond('workflow_contact', 'workflow_contact', '<workflow id>', 'index-of-true'), '<workflow id>', /id of one workflow/],
    [cond('workflow_contact', 'workflow_contact', ['<workflow id>'], 'index-of-true'), '<workflow id>', /id of one workflow/], [cond('custom_values', '{{loopItem.<field>}}', '1'), '<field>', /real value/],
    [cond('contact_detail', '<field>', '1'), '<field>', /real value/],
  ]) {
    const F = checkConditions(doc(c), { catalog }).filter((f) => f.code === 'COND_PLACEHOLDER');
    assert.deepEqual(F.map((f) => [f.code, f.severity]), [['COND_PLACEHOLDER', 'refuse']], JSON.stringify(c));
    assert.ok(F[0].why.includes(hole)); assert.match(F[0].fix, says);
  }
  assert.deepEqual(checkConditions(doc(cond('contact_detail', 'email', '<someone@example.com>')), { catalog }), [], 'other text in angle brackets is a value');
});

test('{{region}} under custom_values is a custom value without its namespace', () => {
  const [f] = checkConditions(only([cond('custom_values', '{{region}}', 'north')]), { catalog });
  assert.deepEqual([f.code, f.severity], ['COND_CUSTOM_VALUE_KEY', 'refuse']);
  assert.match(f.fix, /"\{\{custom_values\.region\}\}"/);
});

test('every advice, copied as it stands into the next call, repairs the step or is refused with a reason', () => {
  const math2 = [math('m1'), math('m2')];
  const loopOver = (body, extra = {}) => ({ ref: 'l', kind: 'loop', name: 'Each', items: '{{inboundWebhookRequest.items}}', ...extra, body });
  const hook = { ref: 'w', kind: 'action', type: 'custom_webhook', name: 'Hook', attributes: { type: 'custom_webhook', event: 'CUSTOM', method: 'POST', url: 'https://hooks.example.com/x' } };
  // [code, the steps around the check, a good condition, the bad one]
  const good = cond('contact_detail', 'email', 'x@example.com');
  const CASES = [
    ['COND_OUTPUT_INDEX', (c) => [math('m1'), c], cond('math_operation', '9.result', '0', '>')], ['COND_OUTPUT_INDEX', (c) => [...math2, c], cond('math_operation', '9.result', '0', '>')], ['COND_OUTPUT_INDEX', (c) => [tag('t'), c], cond('chatgpt', '1.response', 'YES')],
    ['COND_OUTPUT_NOT_BEFORE', (c) => [math('m1'), { ...c, branches: [{ ...c.branches[0], then: [math('m2')] }, c.branches[1]] }], cond('math_operation', '2.result', '0', '>')],
    ['COND_CUSTOM_VALUE_KEY', (c) => [c], cond('custom_values', 'seats', '1')], ['COND_CUSTOM_VALUE_KEY', (c) => [c], cond('custom_values', 'Ab3De6Gh9Jk2Mn5Pq8St', '1')], ['COND_CUSTOM_VALUE_KEY', (c) => [c], cond('custom_values', '{{region}}', '1')],
    ['COND_LIST_FOR_ONE', (c) => [c], cond('workflow_contact', 'workflow_contact', ['wf-one'], 'index-of-true')], ['COND_LIST_FOR_ONE', (c) => [c], cond('workflow_contact', 'workflow_contact', ['wf-one', 'wf-two'], 'index-of-true')],
    ['COND_LOOP_FIELD', (c) => [c], cond('custom_values', '{{loopItem.status}}', 'open')], ['COND_LOOP_FIELD', (c) => [loopOver([c]), tag('z')], cond('custom_values', '{{loopCounter}}', '1'), 'LOOP_BODY'],
    ['COND_LOOP_FIELD', (c) => [loopOver([c], { loopOver: 'range', items: undefined, startNumber: '1', endNumber: '3' }), tag('z')], cond('custom_values', '{{loopItem}}', '1')],
    ['COND_PLACEHOLDER', (c) => [math('m1'), c], cond('math_operation', '<number>.result', '0', '>')], ['COND_PLACEHOLDER', (c) => [c], cond('custom_values', '{{custom_values.<key>}}', '1')],
    ['IFELSE_VOCAB', (c) => [c], cond('contact_detail', 'email', 'x', 'between')], ['IFELSE_VOCAB', (c) => [c], cond('no_such_group', 'x', 'x')], ['IFELSE_VOCAB', (c) => [c], cond('date_time', 'no_such_field', '1')],
  ];
  const seen = { repaired: 0, refused: 0 };
  const judge = (run, what) => {
    const e = refusal(run);
    if (!e) { seen.repaired += 1; return; }
    seen.refused += 1;
    assert.equal(e.name, 'IRError', `${what}: ${e.message}`);
    assert.match(e.message, /<[a-z ]+> is a hole|is not (?:legal|one GHL|a field)/, `${what} says why: ${e.message}`);
  };
  for (const [code, around, bad, buildCode = code] of CASES) {
    const what = `${code} ${bad.conditionSubType} ${bad.conditionValue}`;
    // 1. in an edit: the ops of the message, as the last of the same edit
    const T = build(around(check([good])))._templates;
    const id = idOf(T, 'Held?', 'if_else');
    const branches = structuredClone(T.find((t) => t.id === id).attributes.branches);
    branches[0].segments[0].conditions[0] = { __conditionId: branches[0].segments[0].conditions[0].__conditionId, ...bad };
    const ops = [{ op: 'modifyStep', stepId: id, attrPatch: { branches } }];
    const e = refusal(() => edit(T, ops));
    assert.equal(e?.code, code, what);
    const fix = opsIn(e);
    if (code !== 'COND_PLACEHOLDER') assert.equal(fix.length, 1, `${what} names an op: ${e.message}`);
    if (fix.length) judge(() => edit(T, [...ops, ...fix]), `${what}, edit`);
    // 2. in a build: every `key: "value"` of the Fix, written into the condition
    const b = refusal(() => build(around(check([bad]))));
    assert.equal(b?.code, buildCode, `${what}, build`);
    const said = Object.fromEntries([...(b.findings?.[0].fix ?? '').matchAll(/(condition[A-Za-z]+): "([^"]+)"/g)].slice(0, 1).map((m) => [m[1], m[2]]));
    if (Object.keys(said).length) judge(() => build(around(check([{ ...bad, ...said }]))), `${what}, build fix`);
    // 3. in a step and in a branch that an edit adds
    const plain = build([math('m0'), tag('t'), check([good], 'Old')])._templates;
    const branch = { op: 'addBranch', containerId: idOf(plain, 'Old', 'if_else'), name: 'Added', conditions: [bad] };
    const inBranch = refusal(() => edit(plain, [branch]));
    if (inBranch?.message.includes('{"op":"addBranch"')) judge(() => edit(plain, opsIn(inBranch).filter((o) => o.op === 'addBranch')), `${what}, added branch`);
  }
  assert.ok(seen.repaired >= 15 && seen.refused >= 10, JSON.stringify(seen));
  // The one advice that is a warning.
  const warned = [];
  const T = build([hook, check([cond('custom_webhook', '1.status')])], { warn: (m) => warned.push(m) })._templates;
  assert.ok(warned.some((m) => /COND_OUTPUT_NOT_SAVED/.test(m) && /saveResponse: true/.test(m)));
  assert.deepEqual(checkConditions(edit(T, [{ op: 'modifyStep', stepId: idOf(T, 'Hook'), attrPatch: { saveResponse: true } }]).templates, { catalog }), []);
});

test('a condition on the current loop item builds, and can be added to a loop by an edit; after the loop it is refused', () => {
  const item = (name) => check([cond('custom_values', '{{loopItem.status}}', 'open')], name);
  const loop = (body) => ({ ref: 'l', kind: 'loop', name: 'Each order', items: '{{inboundWebhookRequest.items}}', body });
  const T = build([loop([tag('first'), item('Open?')]), tag('end')])._templates;
  assert.equal(T.find((t) => t.name === 'Open?').attributes.branches[0].segments[0].conditions[0].conditionSubType, '{{loopItem.status}}');
  assert.equal(refusal(() => build([loop([tag('first')]), item('Late?')]))?.code, 'COND_LOOP_FIELD');
  const plain = build([loop([tag('first'), tag('second')]), tag('end')])._templates;
  const add = (after, name) => edit(plain, [{ op: 'insertAfter', afterId: idOf(plain, after), step: item(name), attachTailTo: 'Yes' }]);
  assert.ok(add('first', 'Open?').templates.some((t) => t.name === 'Open?'));
  assert.equal(refusal(() => add('end', 'Late?'))?.code, 'COND_LOOP_FIELD');
});

test('a Router condition that this edit wrote is not called one that it did not write', () => {
  const R = [tag0('t', 'r'), ...ifElse('r', [cond('contact_detail', 'email', 'x')], { type: 'router', name: 'Route' })];
  const said = [];
  const branches = structuredClone(R.find((t) => t.id === 'r').attributes.branches);
  branches[0].segments[0].conditions[0].conditionOperator = 'between';
  enforceEditConditions(R.map((t) => (t.id === 'r' ? { ...t, attributes: { ...t.attributes, branches } } : t)), R, ctx({ warn: (m) => said.push(m) }));
  assert.equal(said.length, 1);
  assert.match(said[0], /IFELSE_VOCAB/); assert.match(said[0], /this edit wrote/); assert.doesNotMatch(said[0], /did not write/);
});

test('the message says what is not checked: conditions inside a Wait step', () => {
  assert.match(refusal(() => enforceConditions(only([cond('custom_values', 'a', '1')]), ctx())).message, /Wait step[^\n]*not checked/);
});

test('an older fault in a step the edit does not change is a warning, not a refusal', () => {
  const T = stored(null, [cond('custom_values', 'seats', '1'), cond('math_operation', '6.result', '0', '>')]);
  const said = [];
  const r = edit(T, [{ op: 'insertBefore', beforeId: idOf(T, 't'), step: tag('x') }, { op: 'renameStep', stepId: idOf(T, 'm1'), name: 'Seats' }], { warn: (m) => said.push(m) });
  assert.ok(r.templates.length > T.length);
  const about = said.filter((m) => /COND_/.test(m));
  assert.equal(about.length, 1, 'one warning for all of them');
  assert.match(about[0], /COND_CUSTOM_VALUE_KEY[\s\S]*COND_OUTPUT_INDEX/);
  // Rewiring the step (a new step right before it) does not count as changing its conditions.
  assert.ok(edit(T, [{ op: 'insertAfter', afterId: idOf(T, 't'), step: tag('y') }]).templates.length > T.length);
  // Changing one of its conditions does: then every fault in that step must go.
  assert.equal(refusal(() => edit(T, [setSub('6.result', '1.result')]))?.code, 'COND_CUSTOM_VALUE_KEY');
});

test('enforceConditions: quiet on a good document, one throw with every finding on a bad one', () => {
  assert.deepEqual(enforceConditions(only([cond('custom_values', '{{custom_values.a}}', '1')]), ctx()), []);
  const e = refusal(() => enforceConditions(only([cond('custom_values', 'a', '1')]), ctx()));
  assert.equal(e.code, 'COND_CUSTOM_VALUE_KEY');
  assert.match(e.message, /GHL has no validator/);
});
