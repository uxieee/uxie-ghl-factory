// The number of a step is the only link between it and the merge tags and conditions that read it (bl-1567). 19 of 20 stored
// math steps have no number, and GHL reads them as 0. An edit that gave such a step a number by the way left
// {{math_operation.0.result}} in the other steps empty, without a word. Every id and name here is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { followStepNumbers } from './step-numbers.mjs';

const catalog = loadCatalog();
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };
const run = (T, ops, { counter = {}, said = [] } = {}) => applyOps(structuredClone(T), ops, { ctx: { loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen('e'), catalog, warn: (m) => said.push(String(m)) }, idGen: makeSeededIdGen('f'), stepIndexCounter: counter });
const mathAttrs = { type: 'math_operation', selectField: 'contact.seats', selectFieldtype: 'numerical', updateField: 'contact.seats', updateFieldType: 'numerical', operators: [{ operator: 'add', value: 1 }] };
const math = (id, next, parentKey, extra = {}) => ({ id, type: 'math_operation', name: `Math ${id}`, next, parentKey, order: 0, attributes: structuredClone(mathAttrs), ...extra });
const text = (id, body, next, parentKey) => ({ id, type: 'add_contact_tag', name: `Tag ${id}`, next, parentKey, order: 0, attributes: { type: 'add_contact_tag', tags: [body] } });
const check = (id, sub, parentKey, yes = null) => [
  { id, type: 'if_else', nodeType: 'condition-node', name: 'Held?', next: [`${id}y`, `${id}n`], parentKey, order: 0, cat: 'conditions', attributes: { if: true, operator: 'and', conditionName: 'Condition',
    branches: [{ id: `${id}y`, name: 'Yes', operator: 'and', segments: [{ __segmentId: 's', operator: 'and', conditions: [{ __conditionId: 'c', conditionType: 'math_operation', conditionSubType: sub, conditionOperator: '>', conditionValue: '0' }] }] }] } },
  { id: `${id}y`, type: 'if_else', nodeType: 'branch-yes', name: 'Yes', parent: id, parentKey: id, order: 0, cat: 'conditions', sibling: [`${id}n`], next: yes, attributes: { if: true } },
  { id: `${id}n`, type: 'if_else', nodeType: 'branch-no', name: 'None', parent: id, parentKey: id, order: 1, cat: 'conditions', sibling: [`${id}y`], next: null, attributes: { else: true } },
];
const newMath = { ref: 'm', kind: 'action', type: 'math_operation', name: 'New', attributes: mathAttrs };
const newTag = { ref: 't', kind: 'action', type: 'add_contact_tag', name: 'X', attributes: { tags: ['x'] } };
const DOC = [math('m1', 'm2', null), math('m2', 't', 'm1'), text('t', 'left {{math_operation.0.result}}', 'ie', 'm2'), ...check('ie', '0.result', 't')];
const numbers = (r) => r.templates.filter((t) => t.type === 'math_operation').map((t) => `${t.name}:${t.stepIndex ?? '-'}`);

test('an edit of or beside a math step with no number leaves it without one', () => {
  for (const [what, ops] of Object.entries({
    rename: [{ op: 'renameStep', stepId: 'm1', name: 'Math m1' }], 'rename, second': [{ op: 'renameStep', stepId: 'm2', name: 'Math m2' }],
    modify: [{ op: 'modifyStep', stepId: 'm1', attrPatch: { operators: [{ operator: 'add', value: 2 }] } }], 'insert after': [{ op: 'insertAfter', afterId: 'm2', step: newTag }],
    'insert before': [{ op: 'insertBefore', beforeId: 'm1', step: newTag }], note: [{ op: 'addStepNote', stepId: 'm1', text: 'x' }], pause: [{ op: 'setStepDisabled', stepId: 'm1', disabled: true }],
    move: [{ op: 'moveStep', stepId: 'm2', afterId: 't' }], 'same type again': [{ op: 'retypeStep', stepId: 'm1', step: { type: 'math_operation', name: 'Math m1', attributes: mathAttrs } }],
  })) {
    const said = [];
    const r = run(what === 'move' ? DOC.filter((t) => !t.id.startsWith('ie')).map((t) => (t.id === 't' ? { ...t, next: null } : t)) : DOC, ops, { said });
    assert.deepEqual(numbers(r), ['Math m1:-', 'Math m2:-'], what);
    assert.deepEqual(said.filter((m) => /math_operation/.test(m)), [], what);
  }
});

test('a math step that an edit adds gets the next number, and the stored ones stay as they are', () => {
  const r = run(DOC, [{ op: 'insertAfter', afterId: 't', step: newMath, attachTailTo: undefined }]);
  assert.deepEqual(numbers(r), ['Math m1:-', 'Math m2:-', 'New:1']);
  const counted = run(DOC, [{ op: 'insertAfter', afterId: 't', step: newMath }], { counter: { math_operation: 6 } });
  assert.deepEqual(numbers(counted), ['Math m1:-', 'Math m2:-', 'New:7']);
});

test('a step that becomes another type gets a number of that type', () => {
  const T = [text('t', 'a', 'u', null), text('u', 'b', null, 't')];
  const r = run(T, [{ op: 'retypeStep', stepId: 't', step: { type: 'math_operation', name: 'Now math', attributes: mathAttrs } }]);
  assert.deepEqual(numbers(r), ['Now math:1']);
});

test('a number that the author changes takes every reference with it, in merge tags and in conditions', () => {
  const T = [math('m1', 'm2', null, { stepIndex: 1 }), math('m2', 't', 'm1', { stepIndex: 11 }), text('t', '{{math_operation.1.result}} and {{ math_operation.11.result }}, not 1.result', 'ie', 'm2'), ...check('ie', '1.result', 't')];
  const r = run(T, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 3 } }]);
  assert.deepEqual(numbers(r), ['Math m1:3', 'Math m2:11']);
  assert.equal(r.templates.find((t) => t.id === 't').attributes.tags[0], '{{math_operation.3.result}} and {{ math_operation.11.result }}, not 1.result');
  assert.equal(r.templates.find((t) => t.id === 'ie').attributes.branches[0].segments[0].conditions[0].conditionSubType, '3.result');
  for (const id of ['m1', 't', 'ie']) assert.ok(r.diff.modifiedSteps.includes(id), `${id} is saved`);
  // Two steps change places: each reference follows its own step.
  const swap = run(T, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 11 } }, { op: 'modifyStep', stepId: 'm2', attrPatch: {}, stepPatch: { stepIndex: 1 } }]);
  assert.equal(swap.templates.find((t) => t.id === 't').attributes.tags[0], '{{math_operation.11.result}} and {{ math_operation.1.result }}, not 1.result');
});

test('a text that the edit wrote itself already has the new numbers, and stays as the author wrote it', () => {
  const T = [math('m1', 'm2', null, { stepIndex: 1 }), math('m2', 't', 'm1', { stepIndex: 11 }), text('t', 'old', null, 'm2')];
  const number = (stepId, stepIndex) => ({ op: 'modifyStep', stepId, attrPatch: {}, stepPatch: { stepIndex } });
  const write = { op: 'modifyStep', stepId: 't', attrPatch: { tags: ['{{math_operation.1.result}}'] } };
  assert.equal(run(T, [number('m1', 11), number('m2', 1), write]).templates[2].attributes.tags[0], '{{math_operation.1.result}}');
  assert.equal(refusal(() => run(T, [number('m1', 11), write])), null, 'the only reader was written in this edit');
});

test('only the same type counts, and the bracketed tags of a task move too', () => {
  const at = (id, type, stepIndex, body) => ({ id, type, name: id, stepIndex, attributes: { body } });
  const before = [at('a', 'text_formatter', 5), at('m', 'math_operation', 5), at('n', 'task-notification', 2), at('r', 'sms', undefined, '{{math_operation.5.result}} {{[task-notification].2.title}}')];
  const after = [{ ...before[0], type: 'math_operation', stepIndex: 6 }, before[1], { ...before[2], stepIndex: 4 }, before[3]];
  assert.equal(followStepNumbers(after, before).templates[3].attributes.body, '{{math_operation.5.result}} {{[task-notification].4.title}}');
  assert.deepEqual(followStepNumbers(after, before).changed, ['r']);
});

test('a number that cannot be followed is refused, and the steps that read it are named', () => {
  // Two math steps are number 0: whose result a reference means is not written anywhere.
  const e = refusal(() => run(DOC, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 1 } }]));
  assert.equal(e?.code, 'STEP_NUMBER_REFS');
  assert.match(e.message, /'Tag t'/); assert.match(e.message, /'Held\?'/); assert.match(e.message, /math_operation\.0/);
  // With one of them it is clear.
  const one = [math('m1', 't', null), text('t', '{{math_operation.0.result}}', null, 'm1')];
  assert.equal(run(one, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 1 } }]).templates[1].attributes.tags[0], '{{math_operation.1.result}}');
  // A number that another step has already.
  const T = [math('m1', 'm2', null, { stepIndex: 1 }), math('m2', 't', 'm1', { stepIndex: 2 }), text('t', '{{math_operation.1.result}}', null, 'm2')];
  assert.equal(refusal(() => run(T, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 2 } }]))?.code, 'STEP_NUMBER_REFS');
  // The reader of the number that was there first: it would now read two steps.
  assert.equal(refusal(() => run([T[0], T[1], text('t', '{{math_operation.2.result}}', null, 'm2')], [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 2 } }]))?.code, 'STEP_NUMBER_REFS');
  // Nobody reads it: nothing to follow.
  assert.equal(refusal(() => run([math('m1', 'm2', null), math('m2', null, 'm1')], [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 1 } }])), null);
});

test('a step that goes away: the steps that still read it are named in a warning, also when the edit does not touch them', () => {
  const T = [math('m1', 'a', null, { stepIndex: 1 }), text('a', 'x', 'b', 'm1'), text('b', '{{math_operation.1.result}}', null, 'a')];
  const said = [];
  run(T, [{ op: 'deleteStep', stepId: 'm1' }], { said });
  assert.ok(said.some((m) => /math_operation\.1\.result/.test(m) && /Tag b/.test(m)), said.join('\n'));
  // A reference that was dead before is not blamed on this edit.
  const old = [];
  run([...T.slice(1).map((t) => (t.id === 'a' ? { ...t, parentKey: null } : t))], [{ op: 'renameStep', stepId: 'a', name: 'A' }], { said: old });
  assert.deepEqual(old.filter((m) => /math_operation/.test(m)), []);
});

test('the advice of STEP_NUMBER_REFS, followed as it stands, repairs the edit: leave the number, or write the right one into the steps it names', () => {
  const T = [math('m1', 'm2', null, { stepIndex: 1 }), math('m2', 't', 'm1', { stepIndex: 2 }), text('t', '{{math_operation.1.result}}', null, 'm2')];
  const number = { op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { stepIndex: 2 } };
  const e = refusal(() => run(T, [number]));
  assert.match(e.message, /Leave the number as it is, or write the right number into those steps in the same edit/);
  const named = T.find((t) => e.message.includes(`'${t.name}'. Leave`));
  assert.equal(named.id, 't', 'the text names the step to write');
  assert.ok(run(T, [{ op: 'modifyStep', stepId: 'm1', attrPatch: {}, stepPatch: { name: 'Same number' } }]));
  const r = run(T, [number, { op: 'modifyStep', stepId: named.id, attrPatch: { tags: ['{{math_operation.2.result}}'] } }]);
  assert.equal(r.templates.find((t) => t.id === 't').attributes.tags[0], '{{math_operation.2.result}}');
});
