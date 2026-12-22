// One checker for the conditions of If/Else and Router branches (bl-818, bl-819, bl-1244, bl-1245, bl-1510, bl-1517).
//
// GHL validates no condition: a wrong number, a bare key or a list saves clean, opens clean and takes the wrong branch, or
// crashes the run. Every id and name here is invented; the shapes are the stored ones of the six rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkConditions, enforceConditions } from './condition-check.mjs';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { liftWorkflow } from './lift.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const ctx = (extra = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('c'), catalog, warn: () => {}, ...extra });
const codes = (F) => F.map((f) => f.code);

// ── stored documents ─────────────────────────────────────────────────────────────────────
const cond = (conditionType, conditionSubType, conditionValue = '200', conditionOperator = '==') => ({ conditionType, conditionSubType, conditionOperator, conditionValue });
const step = (id, type, next, extra = {}) => ({ id, type, name: `${type} ${id}`, next, attributes: { type }, ...extra });
/** An If/Else whose Yes branch holds `conditions`; each branch leads to the given step or ends. */
const ifElse = (id, conditions, { yes = null, no = null, name = 'Check', type = 'if_else' } = {}) => [
  { id, type, nodeType: 'condition-node', name, next: [`${id}-y`, `${id}-n`],
    attributes: { if: true, branches: [{ id: `${id}-y`, name: 'Yes', operator: 'and', segments: [{ operator: 'and', conditions }] }] } },
  { id: `${id}-y`, type, nodeType: 'branch-yes', name: 'Yes', parent: id, parentKey: id, next: yes, attributes: type === 'router' ? { routerBranch: true } : { if: true } },
  { id: `${id}-n`, type, nodeType: type === 'router' ? 'branch-yes' : 'branch-no', name: 'None', parent: id, parentKey: id, next: no, attributes: type === 'router' ? { routerBranch: true } : { else: true } },
];
const only = (conditions, before = []) => [...before, ...ifElse('ie', conditions)];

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

// ── build ────────────────────────────────────────────────────────────────────────────────
const math = (ref) => ({ ref, kind: 'action', type: 'math_operation', name: ref, attributes: { selectField: 'contact.seats', selectFieldtype: 'numerical', updateField: 'contact.seats', updateFieldType: 'numerical', operators: [{ operator: 'add', value: '1' }] } });
const tag = (ref) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [ref] } });
const check = (conditions, name = 'Held?') => ({ ref: 'ie', kind: 'if_else', name, branches: [{ ref: 'y', name: 'Yes', conditions, then: [tag('a')] }, { ref: 'n', name: 'No', else: true, then: [tag('b')] }] });
const build = (graph, extra) => compile({ name: 'WF', triggers: [], graph }, ctx(extra));
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };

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

// ── edit ─────────────────────────────────────────────────────────────────────────────────
const stored = (sub = '1.result', conditions) => build([math('m1'), tag('t'), check(conditions ?? [cond('math_operation', sub, '0', '>')])], { skipConditionCheck: true })._templates;
const edit = (templates, ops, extra = {}) => applyOps(structuredClone(templates), ops, { ctx: ctx({ idGen: makeSeededIdGen('e'), ...extra }), idGen: makeSeededIdGen('f'), stepIndexCounter: { math_operation: 1 } });
const SUB = 'branches[].segments[].conditions[].conditionSubType';
const setSub = (find, replace) => ({ op: 'replaceInAttributes', type: 'if_else', path: SUB, find, replace });
const idOf = (T, name, type) => T.find((t) => t.name === name && (!type || t.type === type)).id;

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
