// core/edit-verify.mjs (bl-1541): HighLevel can store the steps of an edit under new ids. That is a correct edit when
// every step stands at its place and every go-to points at the same step, so the comparison goes through a map of old
// and new ids. It never guesses: two steps that cannot be told apart make the answer "unclear".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyEdit, describeDifferences } from '../core/edit-verify.mjs';

const newId = (n) => `ffffffff-ffff-4fff-8fff-${String(n).padStart(12, '0')}`;
const oldId = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;

/** A ladder: an if/else with two branches, SMS steps in a chain below the first one, go-tos at the end of the second. */
function ladder(steps = 52, gotos = 9) {
  const id = oldId; const t = [];
  t.push({ id: id(0), type: 'if_else', name: 'Hold?', order: 0, parentKey: null, parent: null, next: [id(1), id(2)], attributes: { type: 'if_else' } });
  t.push({ id: id(1), type: 'if_else', name: 'Yes', order: 0, parentKey: id(0), parent: id(0), sibling: [id(2)], next: id(3), attributes: {} });
  t.push({ id: id(2), type: 'if_else', name: 'No', order: 1, parentKey: id(0), parent: id(0), sibling: [id(1)], next: id(steps - gotos), attributes: {} });
  for (let i = 3; i < steps; i++) {
    const first = i === 3 || i === steps - gotos;
    const parentKey = i === 3 ? id(1) : i === steps - gotos ? id(2) : id(i - 1);
    const last = i === steps - gotos - 1 || i === steps - 1;
    const isGoto = i >= steps - gotos;
    // the same name again and again, as in the real ladder: only the place tells the steps apart
    t.push({ id: id(i), type: isGoto ? 'goto' : 'sms', name: isGoto ? `Go to ${i}` : 'Send reminder', order: first ? 0 : 1, parentKey, parent: first ? (i === 3 ? id(1) : id(2)) : null,
      ...(last ? {} : { next: id(i + 1) }), attributes: isGoto ? { type: 'goto', targetNodeId: id(3 + (i % 5)) } : { body: `Text ${i}` } });
  }
  return t;
}
/** The document as HighLevel stores it when it gives every step a new id: each reference follows. */
const reminted = (templates) => JSON.parse(templates.reduce((text, s, i) => text.replaceAll(s.id, newId(i)), JSON.stringify(templates)));

test('bl-1541: 52 steps, 9 gotos, all ids new, same targets → saved, with idMap', () => {
  const sent = ladder(); assert.equal(sent.length, 52); assert.equal(sent.filter((s) => s.type === 'goto').length, 9);
  const r = verifyEdit(sent, [{ id: 'old', type: 'sms', name: 'Before', order: 0, parentKey: null }], reminted(sent));
  assert.equal(r.answer, 'saved', JSON.stringify(r.differences)); assert.equal(r.sameById, false);
  assert.equal(Object.keys(r.idMap).length, 52); assert.equal(r.idMap[oldId(0)], newId(0)); assert.deepEqual(r.differences, []);
});

test('the same ids → saved, sameById, and an empty idMap', () => {
  const sent = ladder(20, 3);
  const r = verifyEdit(sent, sent, structuredClone(sent));
  assert.equal(r.answer, 'saved'); assert.equal(r.sameById, true); assert.deepEqual(r.idMap, {});
});

test('one goto points to another step → not-saved and names it', () => {
  const sent = ladder(); const got = reminted(sent);
  const goto50 = got.find((s) => s.name === 'Go to 50'); goto50.attributes.targetNodeId = newId(1);
  const r = verifyEdit(sent, [], got);
  assert.equal(r.answer, 'not-saved'); assert.equal(r.differences.length, 1);
  assert.equal(r.differences[0].step, 'Go to 50'); assert.equal(r.differences[0].path, 'attributes.targetNodeId');
  assert.match(describeDifferences(r.differences), /"Go to 50": attributes\.targetNodeId points to "Yes", not to "Send reminder"/);
});

test('new ids, but a goto still holds the OLD id → not-saved: it points nowhere', () => {
  const sent = ladder(20, 3); const got = reminted(sent);
  got.find((s) => s.name === 'Go to 18').attributes.targetNodeId = sent.find((s) => s.name === 'Go to 18').attributes.targetNodeId;
  assert.equal(verifyEdit(sent, [], got).answer, 'not-saved');
});

test('two steps with the same name and type in one place → unclear, not a guess', () => {
  const twin = (id, body) => ({ id, type: 'sms', name: 'Send', order: 0, parentKey: 'root', parent: 'root', attributes: { body } });
  const root = { id: 'root', type: 'if_else', name: 'Which?', order: 0, parentKey: null, attributes: {} };
  const r = verifyEdit([root, twin('a', 'one'), twin('b', 'two')], [], [root, twin('x', 'one'), twin('y', 'two')]);
  assert.equal(r.answer, 'unclear'); assert.equal(r.differences[0].kind, 'ambiguous'); assert.equal(r.differences[0].step, 'Send');
  assert.match(describeDifferences(r.differences), /2 steps "Send" .*cannot be told apart/);
});

test('a missing step → not-saved, an extra step → not-saved; both are named', () => {
  const sent = ladder(20, 3);
  const missing = verifyEdit(sent, [], reminted(sent).filter((s) => s.name !== 'Go to 19'));
  assert.equal(missing.answer, 'not-saved'); assert.ok(missing.differences.some((d) => d.kind === 'missing' && d.step === 'Go to 19'));
  const extra = verifyEdit(sent, [], [...reminted(sent), { id: 'other', type: 'sms', name: 'Added by someone', order: 0, parentKey: null }]);
  assert.equal(extra.answer, 'not-saved'); assert.ok(extra.differences.some((d) => d.kind === 'extra' && d.step === 'Added by someone'));
});

test('a read that still shows the old version is never matched as new ids, even when names and places are the same', () => {
  const sent = ladder(20, 3); const before = reminted(sent);
  const r = verifyEdit(sent, before, structuredClone(before));
  assert.equal(r.answer, 'not-saved'); assert.deepEqual(r.idMap, {}); assert.ok(r.differences.some((d) => d.kind === 'still-there'));
});

test('a changed text or a changed place is a difference also when the ids are new; more keys in the store are not', () => {
  const sent = ladder(20, 3);
  const text = reminted(sent); text[4].attributes.body = 'Other text';
  const t = verifyEdit(sent, [], text);
  assert.equal(t.answer, 'not-saved'); assert.deepEqual(t.differences.map((d) => [d.step, d.path]), [['Send reminder', 'attributes.body']]);
  const more = reminted(sent).map((s) => ({ ...s, workflowId: 'W', attributes: { ...s.attributes, extra: 1 } }));
  assert.equal(verifyEdit(sent, [], more).answer, 'saved');
});

test('nothing to compare → unclear', () => {
  assert.equal(verifyEdit(ladder(20, 3), [], undefined).answer, 'unclear');
});

test('a merge tag that holds a step id follows the new id', () => {
  const sent = ladder(20, 3); sent[5].attributes.body = `Order {{workflow.${oldId(3)}.number}}`;
  assert.equal(verifyEdit(sent, [], reminted(sent)).answer, 'saved');
});

test('a readable old id follows the map as a whole value only; a text that just contains it stays as it is', () => {
  const sent = [{ id: 's1', type: 'sms', name: 'First', order: 0, parentKey: null, next: 's2', attributes: { body: 'class1 s1x' } },
    { id: 's2', type: 'goto', name: 'Back', order: 0, parentKey: 's1', attributes: { targetNodeId: 's1' } }];
  const stored = [{ ...sent[0], id: newId(1), next: newId(2) }, { ...sent[1], id: newId(2), parentKey: newId(1), attributes: { targetNodeId: newId(1) } }];
  assert.equal(verifyEdit(sent, [], stored).answer, 'saved');
});

test('a split that keeps its weights under the ids of its branches: the keys follow the new ids', () => {
  const sent = ladder(20, 3); sent[0].attributes.extras = { weightDistribution: { [oldId(1)]: 60, [oldId(2)]: 40 } };
  assert.equal(verifyEdit(sent, [], reminted(sent)).answer, 'saved');
  const swapped = reminted(sent); swapped[0].attributes.extras.weightDistribution = { [newId(1)]: 40, [newId(2)]: 60 };
  assert.equal(verifyEdit(sent, [], swapped).answer, 'not-saved');
});

// ── what an edit takes away ──────────────────────────────────────────────────────────────────────────────────────
// More keys in the store than were sent are HighLevel's own additions, but only when they were not there before.
const oneStep = (attributes) => [{ id: 's1', type: 'sms', name: 'Send', order: 0, parentKey: null, attributes }];
const REMOVALS = [
  ['a tag from a list', { tags: ['one', 'two'] }, { tags: ['one'] }],
  ['the first tag of a list', { tags: ['one', 'two'] }, { tags: ['two'] }],
  ['the last tag', { tags: ['one'] }, { tags: [] }],
  ['one of two equal values', { tags: ['one', 'one'] }, { tags: ['one'] }],
  ['an attachment', { body: 'Hi', attachments: [{ url: 'https://example.com/a.png' }] }, { body: 'Hi', attachments: [] }],
  ['a condition row', { branches: [{ id: 'b1', conditions: [{ field: 'a' }, { field: 'b' }] }] }, { branches: [{ id: 'b1', conditions: [{ field: 'a' }] }] }],
  ['a branch', { branches: [{ id: 'b1' }, { id: 'b2' }] }, { branches: [{ id: 'b1' }] }],
  ['an attribute key', { body: 'Hi', from: 'Team' }, { body: 'Hi' }],
  ['a key inside a row', { rows: [{ id: 'r1', a: 1, b: 2 }] }, { rows: [{ id: 'r1', a: 1 }] }],
];
for (const [name, before, after] of REMOVALS) {
  test(`an edit that takes away ${name}: still there → not-saved and named; gone → saved; also with new ids`, () => {
    const same = verifyEdit(oneStep(after), oneStep(before), oneStep(before));
    assert.equal(same.answer, 'not-saved'); assert.equal(same.report.roundTrip, false);
    assert.match(describeDifferences(same.differences), /"Send": attributes\.\w+.* still holds what the edit takes away/);
    assert.equal(verifyEdit(oneStep(after), oneStep(before), oneStep({ ...after, addedByHighLevel: true })).answer, 'saved', 'a new key of HighLevel is no difference');
    const renamed = (attributes) => [{ ...oneStep(attributes)[0], id: newId(1) }];
    assert.equal(verifyEdit(oneStep(after), oneStep(before), renamed(before)).answer, 'not-saved', 'new id, old value');
    assert.equal(verifyEdit(oneStep(after), oneStep(before), renamed(after)).answer, 'saved', 'new id, new value');
  });
}

test('the end of a chain that still points at the next step is a difference: nothing was sent for it, only the graph comparison sees it', () => {
  const sent = [{ id: 's1', type: 'sms', name: 'First', order: 0, parentKey: null, attributes: {} }];
  const r = verifyEdit(sent, [], [{ ...sent[0], next: 's9' }]);
  assert.equal(r.answer, 'not-saved'); assert.deepEqual(r.report.mismatchedGraphIds, ['s1']); assert.equal(r.differences[0].path, 'next');
});

test('a removed step that is still there is named so, also when every other step is as sent', () => {
  const [a, b] = [{ id: 's1', type: 'sms', name: 'Keep', order: 0, parentKey: null, attributes: {} }, { id: 's2', type: 'sms', name: 'Remove', order: 0, parentKey: null, attributes: {} }];
  const r = verifyEdit([a], [a, b], [a, b]);
  assert.equal(r.answer, 'not-saved'); assert.deepEqual(r.report.removedStillPresent, ['s2']); assert.deepEqual(r.differences, [{ kind: 'still-there', step: 'Remove' }]);
});

test('a step whose NAME is the id of another step keeps its name in the map', () => {
  const sent = [{ id: 'wait', type: 'sms', name: 'First', order: 0, parentKey: null, next: 's2', attributes: {} }, { id: 's2', type: 'wait', name: 'wait', order: 0, parentKey: 'wait', attributes: {} }];
  const stored = [{ ...sent[0], id: newId(1), next: newId(2) }, { ...sent[1], id: newId(2), parentKey: newId(1) }];
  assert.equal(verifyEdit(sent, [], stored).answer, 'saved');
  assert.equal(verifyEdit(sent, [], [stored[0], { ...stored[1], name: newId(1) }]).answer, 'not-saved', 'the name is text, not a reference');
});
