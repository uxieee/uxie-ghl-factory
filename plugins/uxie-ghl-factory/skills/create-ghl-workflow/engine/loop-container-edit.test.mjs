// An edit around a loop writes what the builder writes (bl-1568). The builder keeps loop membership as one rule (recovered
// source, utils/loop.ts normalizeLoopMembership): every step that is reached from loop.next, without passing
// loop.attributes.exitNext, carries parentContainerId = the loop. Containers and their legs too: live captures show the tag on
// each of them. An If/Else that an edit inserted had none, so GHL read it as the step after the loop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const ctx = (s) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen(s), catalog, warn: () => {} });
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };
const tag = (ref) => ({ ref, kind: 'action', type: 'add_contact_tag', name: ref, attributes: { tags: [ref] } });
const gate = (then = [tag('a')], other = []) => ({ ref: 'g', kind: 'if_else', name: 'Gate', branches: [{ ref: 'y', name: 'Yes', conditions: [{ conditionType: 'contact_detail', tag: 'x' }], then }, { ref: 'n', name: 'No', else: true, then: other }] });
const loop = (...body) => ({ ref: 'l', kind: 'loop', name: 'Loop', items: '{{inboundWebhookRequest.items}}', body });
const build = (...graph) => compile({ name: 'W', triggers: [], graph }, ctx('c'))._templates;
const CLOSED = build(tag('top'), loop(tag('b1'), tag('b2')), tag('end'));
const OPEN = build(tag('top'), loop(tag('b1'), tag('b2')));
const BRANCHED = build(tag('top'), loop(tag('b1'), gate()), tag('end'));
const id = (T, name) => T.find((t) => t.name === name).id;
const run = (T, ...ops) => applyOps(structuredClone(T), ops, { ctx: ctx('e'), idGen: makeSeededIdGen('f'), stepIndexCounter: {} });

/** The builder's rule, written down a second time: the body in the order it is reached. */
function body(T) {
  const by = new Map(T.map((t) => [t.id, t]));
  const l = T.find((t) => t.type === 'loop');
  const seen = [];
  const walk = (x) => { if (!x || x === l.attributes.exitNext || seen.includes(x) || !by.has(x) || by.get(x).type === 'loop') return; seen.push(x); [].concat(by.get(x).next ?? []).forEach(walk); };
  walk(l.next);
  return seen.map((x) => by.get(x).name);
}
function sound(T, what) {
  const l = T.find((t) => t.type === 'loop');
  assert.deepEqual(T.filter((t) => t.parentContainerId === l.id).map((t) => t.name).sort(), body(T).sort(), `${what}: tagged = reached`);
  const by = new Map(T.map((t) => [t.id, t]));
  if (l.attributes.exitNext != null) {
    const end = by.get(l.attributes.exitNext);
    assert.ok(end, `${what}: the loop goes on to a step that exists`);
    // It hangs under the step whose next names it, or under the loop when the body ends in a branch.
    assert.equal(end.parentKey, (T.find((t) => [].concat(t.next ?? []).includes(end.id)) ?? l).id, `${what}: the step after the loop is linked`);
  }
  for (const t of T) {
    for (const n of [].concat(t.next ?? [])) assert.equal(by.get(n)?.parentKey, t.id, `${what}: ${t.name} → ${by.get(n)?.name} is linked both ways`);
    if (t.nodeType === 'condition-node') assert.ok(Array.isArray(t.next), `${what}: the branches of ${t.name} are still wired`);
  }
  // Every step can be reached from the first one.
  const all = new Set(); const go = (x) => { if (!x || all.has(x)) return; all.add(x); const t = by.get(x); [].concat(t?.next ?? [], t?.attributes?.exitNext ?? []).forEach(go); };
  go(T[0].id);
  assert.deepEqual(T.filter((t) => !all.has(t.id)).map((t) => t.name), [], `${what}: nothing is cut off`);
}
const exit = (T) => { const l = T.find((t) => t.type === 'loop'); return T.find((t) => t.id === l.attributes.exitNext)?.name ?? null; };

test('an If/Else inserted into a loop is in the loop: the step, its legs, what stands under them, and what it takes over', () => {
  const into = (T, op) => { const r = run(T, { ...(op.op === 'appendToBranch' ? {} : { attachTailTo: 'Yes' }), step: gate(), ...op }); return r.templates; };
  for (const [T, end] of [[CLOSED, 'end'], [OPEN, null]]) {
    for (const [what, op, want] of [
      ['after the first', { op: 'insertAfter', afterId: id(T, 'b1') }, ['b1', 'Gate', 'Yes', 'a', 'b2', 'No']], ['after the last', { op: 'insertAfter', afterId: id(T, 'b2') }, ['b1', 'b2', 'Gate', 'Yes', 'a', 'No']],
      ['before the first', { op: 'insertBefore', beforeId: id(T, 'b1') }, ['Gate', 'Yes', 'a', 'b1', 'b2', 'No']], ['before the last', { op: 'insertBefore', beforeId: id(T, 'b2') }, ['b1', 'Gate', 'Yes', 'a', 'b2', 'No']],
      ['at the end of the body', { op: 'appendToBranch', branchEntryId: id(T, 'Loop') }, ['b1', 'b2', 'Gate', 'Yes', 'a', 'No']],
    ]) {
      const got = into(T, op);
      sound(got, `${what}, ${end}`);
      assert.deepEqual(body(got), want, what); assert.equal(exit(got), end, what);
      assert.equal(got.find((t) => t.name === 'Gate').parent, id(T, 'Loop'), `${what}: its scope is the loop`);
    }
  }
});

test('a loop with no body: the step after it is after it', () => {
  for (const T of [build(tag('top'), loop(), tag('end')), build(tag('top'), loop())]) {
    for (const [op, step] of [[{ op: 'insertAfter', afterId: id(T, 'Loop') }, tag('NEW')], [{ op: 'insertAfter', afterId: id(T, 'Loop'), ...(T.length > 2 ? { attachTailTo: 'Yes' } : {}) }, gate([])]]) {
      const got = run(T, { ...op, step }).templates;
      sound(got, `${step.name}, empty`); assert.deepEqual(body(got), []); assert.equal(exit(got), step.name);
    }
  }
});

test('two loops, one behind the other: a step between them moves, and the second one is deleted', () => {
  const second = { ...loop(tag('c1')), ref: 'l2', name: 'Loop 2' };
  const T = build(tag('top'), loop(tag('b1')), tag('mid'), second, tag('end'));
  const moved = run(T, { op: 'moveStep', stepId: id(T, 'mid'), afterId: id(T, 'Loop 2') }).templates;
  assert.equal(exit(moved), 'Loop 2'); assert.equal(moved.find((t) => t.name === 'Loop 2').attributes.exitNext, id(T, 'mid'));
  assert.equal(moved.find((t) => t.name === 'Loop 2').parentKey, id(T, 'b1')); assert.deepEqual(body(moved), ['b1']);
  const close = build(tag('top'), loop(tag('b1'), gate()), second, tag('end'));
  const r = run(close, { op: 'deleteStep', stepId: id(close, 'Loop 2') });
  sound(r.templates, 'the second loop deleted'); assert.equal(exit(r.templates), 'end');
  assert.ok(r.diff.modifiedSteps.includes(id(close, 'Loop')), 'the loop itself is saved');
});

test('a branch behind a loop is dissolved: the kept steps are after the loop', () => {
  for (const first of [[tag('b1')], [tag('b1'), { ...gate([]), ref: 'g0', name: 'In', branches: gate([]).branches.map((b) => ({ ...b, ref: `${b.ref}0` })) }]]) {
    const T = build(tag('top'), loop(...first), gate([tag('keep')]));
    const got = run(T, { op: 'dissolveContainer', containerId: T.find((t) => t.name === 'Gate').id, keep: 'Yes' }).templates;
    sound(got, 'dissolved'); assert.equal(exit(got), 'keep');
  }
});

test('a loop that names a step which is not there: the edit works, and only a step after the loop changes that', () => {
  const T = structuredClone(CLOSED);
  T.find((t) => t.type === 'loop').attributes.exitNext = 'gone';
  assert.equal(run(T, { op: 'renameStep', stepId: id(T, 'top'), name: 'Top' }).templates.find((t) => t.type === 'loop').attributes.exitNext, 'gone');
  const open = structuredClone(OPEN);
  open.find((t) => t.type === 'loop').attributes.exitNext = 'gone';
  const got = run(open, { op: 'insertAfter', afterId: id(open, 'Loop'), step: tag('NEW') }).templates;
  sound(got, 'after a dangling exit'); assert.equal(exit(got), 'NEW'); assert.equal(got.find((t) => t.name === 'NEW').next, null);
});

test('deeper down: after a step in a branch in a loop, and in a branch that the same edit adds', () => {
  const T = run(BRANCHED, { op: 'insertAfter', afterId: id(BRANCHED, 'a'), step: { ...gate([tag('c')]), ref: 'g2', name: 'Inner' } }).templates;
  sound(T, 'inner'); assert.ok(body(T).includes('Inner') && body(T).includes('c'));
  const gateId = BRANCHED.find((t) => t.nodeType === 'condition-node').id;
  const added = run(BRANCHED, { op: 'addBranch', containerId: gateId, name: 'Vip', conditions: [{ conditionType: 'contact_detail', tag: 'vip' }] }, { op: 'appendToBranch', containerId: gateId, branch: 'Vip', step: tag('v') }).templates;
  sound(added, 'added branch'); assert.ok(body(added).includes('Vip') && body(added).includes('v'));
  const router = run(CLOSED, { op: 'insertAfter', afterId: id(CLOSED, 'b2'), attachTailTo: 'One', step: { ref: 'r', kind: 'router', name: 'Route', branches: ['One', 'Two'].map((name) => ({ ref: name, name, conditions: [{ conditionType: 'contact_detail', conditionSubType: 'email', conditionOperator: '==', conditionValue: `${name}@example.com` }], then: [] })) } }).templates;
  sound(router, 'router'); assert.ok(['Route', 'One', 'Two'].every((n) => body(router).includes(n)));
});

test('after a loop is after it, for an If/Else and for a step, also when the body ends in a branch or the loop is last', () => {
  for (const [what, T, step, op, want] of [
    ['If/Else after the loop', CLOSED, gate(), { op: 'insertAfter', attachTailTo: 'Yes' }, ['b1', 'b2']], ['If/Else after the last loop', OPEN, gate(), { op: 'insertAfter' }, ['b1', 'b2']], ['If/Else after a body that ends in a branch', BRANCHED, { ...gate([]), name: 'After' }, { op: 'insertAfter', attachTailTo: 'Yes' }, ['b1', 'Gate', 'Yes', 'a', 'No']],
    ['step after a body that ends in a branch', BRANCHED, tag('NEW'), { op: 'insertAfter' }, ['b1', 'Gate', 'Yes', 'a', 'No']], ['append to a last loop', OPEN, tag('NEW'), { op: 'appendStep' }, ['b1', 'b2']], ['append an If/Else to a last loop', OPEN, gate(), { op: 'appendStep' }, ['b1', 'b2']],
  ]) {
    const got = run(T, { ...op, ...(op.op === 'insertAfter' ? { afterId: id(T, 'Loop') } : {}), step }).templates;
    sound(got, what); assert.deepEqual(body(got), want, what); assert.equal(exit(got), step.name, what);
  }
  const later = run(CLOSED, { op: 'appendStep', step: tag('NEW') }).templates;
  sound(later, 'append after the step after the loop'); assert.equal(exit(later), 'end');
  const past = run(BRANCHED, { op: 'appendStep', step: tag('NEW') }).templates;
  sound(past, 'append, body ends in a branch'); assert.equal(past.find((t) => t.name === 'NEW').parentKey, id(BRANCHED, 'end'));
});

test('a step before the first body step is the new first body step', () => {
  for (const T of [CLOSED, OPEN]) { const got = run(T, { op: 'insertBefore', beforeId: id(T, 'b1'), step: tag('NEW') }).templates; sound(got, 'before the first'); assert.deepEqual(body(got), ['NEW', 'b1', 'b2']); }
  const into = run(CLOSED, { op: 'appendToBranch', branchEntryId: id(CLOSED, 'Loop'), step: tag('NEW') }).templates;
  sound(into, 'at the end of the body'); assert.deepEqual(body(into), ['b1', 'b2', 'NEW']);
  assert.match(refusal(() => run(BRANCHED, { op: 'appendToBranch', branchEntryId: id(BRANCHED, 'Loop'), step: tag('NEW') }))?.message, /'Gate'[^\n]*terminal/);
});

test('a step that moves into a loop, out of it, or away from its end takes the tag that its new place has', () => {
  const move = (T, step, after) => run(T, { op: 'moveStep', stepId: id(T, step), afterId: id(T, after) }).templates;
  for (const [what, got, want, end] of [
    ['into the body', move(CLOSED, 'end', 'b1'), ['b1', 'end', 'b2'], null], ['out of the body', move(CLOSED, 'b2', 'end'), ['b1'], 'end'], ['to behind the loop', move(CLOSED, 'b1', 'Loop'), ['b2'], 'b1'], ['from behind a last loop', move(OPEN, 'b2', 'Loop'), ['b1'], 'b2'],
    ['the step before the loop', move(run(CLOSED, { op: 'insertAfter', afterId: id(CLOSED, 'top'), step: tag('pre') }).templates, 'pre', 'b2'), ['b1', 'b2', 'pre'], 'end'],
  ]) { sound(got, what); assert.deepEqual(body(got), want, what); assert.equal(exit(got), end, what); }
  assert.equal(move(CLOSED, 'b1', 'Loop').find((t) => t.name === 'b1').parent, undefined, 'its scope is the scope of the loop');
});

test('a copy takes the tag of the place it is put, and a deleted step behind the loop hands its place on', () => {
  const copy = (from, after) => run(CLOSED, { op: 'duplicateStep', stepId: id(CLOSED, from), afterId: id(CLOSED, after) }).templates;
  sound(copy('b1', 'end'), 'copy out'); sound(copy('end', 'b1'), 'copy in');
  const two = run(CLOSED, { op: 'appendStep', step: tag('end2') }).templates;
  const got = run(two, { op: 'deleteStep', stepId: id(two, 'end') }).templates;
  sound(got, 'delete'); assert.equal(exit(got), 'end2');
  const none = run(CLOSED, { op: 'deleteStep', stepId: id(CLOSED, 'end') }).templates;
  sound(none, 'delete the last'); assert.equal(exit(none), null);
  const hung = run(BRANCHED, { op: 'appendStep', step: tag('end2') }).templates;   // the body ends in a branch, so the step hangs off the loop
  sound(run(hung, { op: 'deleteStep', stepId: id(hung, 'end') }).templates, 'delete, body ends in a branch');
});

test('a step appended to a workflow that ends in an If/Else is refused, not written over its branches', () => {
  assert.match(refusal(() => run(build(tag('top'), gate()), { op: 'appendStep', step: tag('NEW') }))?.message, /'Gate'[^\n]*terminal[^\n]*appendToBranch/);
});

test('steps that the edit does not touch keep what is stored, also when an older edit left them without a tag', () => {
  const T = structuredClone(BRANCHED);
  for (const t of T) if (t.type === 'if_else') delete t.parentContainerId;
  const r = run(T, { op: 'renameStep', stepId: id(T, 'top'), name: 'Top' });
  assert.deepEqual(r.templates.filter((t) => t.name !== 'Top'), T.filter((t) => t.name !== 'top'));
  assert.deepEqual(r.diff.modifiedSteps, [id(T, 'top')]);
});
