// Where a loop goes on when its body ends in a container (bl-1573).
//
// HighLevel refuses a workflow in which a step's parentKey names a step whose next does not name it back. So the step after a
// loop hangs under ONE step of the body: under the last one, and when the body ends in a container under the first leaf of it
// (branches in their order; an empty branch is a leaf itself). The loop only names it in exitNext. Build and edit store the same.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { editCommitBody } from './edit.mjs';
import { liftWorkflow } from './lift.mjs';
import { handsOver } from './loop-membership.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
let run = 0;
const ctx = (more = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen(`d${run += 1}`), catalog, warn: () => {}, ...more });
const tag = (name) => ({ kind: 'action', type: 'add_contact_tag', name, attributes: { tags: ['x'] } });
const has = (field) => [{ conditionType: 'contact_detail', conditionSubType: field, conditionOperator: 'has_value' }];
const ask = (yes, no, name = 'Q') => ({ kind: 'if_else', name, branches: [{ name: `${name} yes`, conditions: has('email'), then: yes }, { name: `${name} no`, else: true, then: no }] });
const router = (a, b) => ({ kind: 'router', name: 'R', branches: [{ name: 'A', conditions: has('email'), then: a }, { name: 'B', branchType: 'fallback', then: b }] });
const find = (found, not) => ({ kind: 'action', type: 'find_opportunity', name: 'F', find: { filters: [{ field: 'status', operator: 'eq', value: 'open' }] }, onFound: found, onNotFound: not });
const loop = (body, name = 'L') => ({ kind: 'loop', name, items: '{{inboundWebhookRequest.items}}', body });

/** [how the body ends, the step that what follows hangs under] */
const ENDS = {
  'a plain step': [() => tag('last'), 'last'],
  'an if/else': [() => ask([tag('y1'), tag('y2')], [tag('n')]), 'y2'],
  'an if/else with an empty first branch': [() => ask([], [tag('n')]), 'Q yes'],
  'an if/else with two empty branches': [() => ask([], []), 'Q yes'],
  'an if/else in the first branch of an if/else': [() => ask([tag('y'), ask([tag('in')], [], 'Q2')], [tag('n')]), 'in'],
  'a router': [() => router([tag('a')], [tag('b')]), 'a'],
  'a router with an empty first branch': [() => router([], [tag('b')]), 'A'],
  'a finder with two branches': [() => find([tag('f')], [tag('m')]), 'f'],
  'a finder with an empty first branch': [() => find([], [tag('m')]), 'Opportunity Found'],
};

const build = (graph) => compile({ name: 'W', triggers: [], graph }, ctx())._templates;
const named = (T, name) => { const hits = T.filter((t) => t.name === name); assert.equal(hits.length, 1, `one step '${name}', not ${hits.length}`); return hits[0]; };
const edit = (T, ...ops) => ops.reduce((now, op) => applyOps(structuredClone(now), [typeof op === 'function' ? op(now) : op], { ctx: ctx(), idGen: makeSeededIdGen(`e${run += 1}`) }).templates, T);
const nexts = (t) => [].concat(t.next ?? []);

/** What HighLevel's validator asks of the links, and the end of the loop. `under` null: the loop is the last step. */
function goesOn(T, under, after = 'After', name = 'L') {
  const byId = new Map(T.map((t) => [t.id, t]));
  const wrong = [];
  for (const t of T) {
    if (t.parentKey != null && !nexts(byId.get(t.parentKey) ?? {}).includes(t.id)) wrong.push(`${t.name} names ${byId.get(t.parentKey)?.name ?? t.parentKey} before it, which does not name it`);
    for (const n of nexts(t)) if (byId.get(n)?.parentKey !== t.id) wrong.push(`${t.name} runs to ${byId.get(n)?.name ?? n}, which names another step`);
  }
  assert.deepEqual(wrong, []);
  const L = named(T, name);
  const body = T.filter((t) => t.parentContainerId === L.id);
  const out = body.filter((t) => nexts(t).some((n) => byId.get(n)?.parentContainerId !== L.id)).map((t) => t.name);
  assert.deepEqual(out, under ? [under] : [], 'one step of the body goes on behind the loop');
  assert.equal(L.attributes.exitNext ?? null, under ? named(T, after).id : null, 'the loop names what follows');
  if (under) assert.equal(named(T, after).parentContainerId, undefined, 'what follows is not in the loop');
  return T;
}

for (const [what, [end, under]] of Object.entries(ENDS)) {
  test(`build: a body that ends in ${what}, with and without steps after the loop`, () => {
    goesOn(build([tag('Head'), loop([tag('in the loop'), end()]), tag('After'), tag('After 2')]), under);
    goesOn(build([tag('Head'), loop([end()]), tag('After')]), under);
    goesOn(build([tag('Head'), loop([tag('in the loop'), end()])]), null);
    goesOn(build([tag('Head'), ask([loop([tag('in the loop'), end()], 'L'), tag('After')], [], 'Outer')]), under);
    goesOn(build([loop([end()]), ask([], [], 'After')]), under);
  });

  test(`edit: a loop whose body ends in ${what} is put in front of other steps, and behind them`, () => {
    const T = build([tag('Head'), tag('After'), tag('After 2')]);
    goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'Head').id, step: loop([tag('in the loop'), end()]) }), under);
    goesOn(edit(T, { op: 'insertBefore', beforeId: named(T, 'After').id, step: loop([end()]) }), under);
    goesOn(edit(T, { op: 'insertBefore', beforeId: named(T, 'Head').id, step: loop([end()]) }), under, 'Head');
    goesOn(edit(T, { op: 'appendStep', step: loop([end()]) }), null);
  });

  test(`edit: ${what} is put at the end of a body, with and without steps after the loop`, () => {
    const T = build([tag('Head'), loop([tag('in the loop')]), tag('After'), tag('After 2')]);
    goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'in the loop').id, step: end() }), under);
    goesOn(edit(T, { op: 'appendToBranch', branchEntryId: named(T, 'L').id, step: end() }), under);
    const last = build([tag('Head'), loop([tag('in the loop')])]);
    goesOn(edit(last, { op: 'insertAfter', afterId: named(last, 'in the loop').id, step: end() }), null);
    goesOn(edit(last, { op: 'appendToBranch', branchEntryId: named(last, 'L').id, step: end() }), null);
  });

  test(`edit: a step, a loop or a container goes behind a loop whose body ends in ${what}`, () => {
    for (const T of [build([loop([end()]), tag('Old')]), build([loop([end()])])]) {
      const at = named(T, 'L').id;
      const old = T.some((t) => t.name === 'Old');
      goesOn(edit(T, { op: 'insertAfter', afterId: at, step: tag('After') }), under);
      goesOn(edit(T, { op: 'insertAfter', afterId: at, step: loop([tag('z')], 'After') }), under);
      goesOn(edit(T, { op: 'insertAfter', afterId: at, step: ask([], [], 'After'), ...(old ? { attachTailTo: 'After no' } : {}) }), under);
      if (old) goesOn(edit(T, { op: 'insertBefore', beforeId: named(T, 'Old').id, step: tag('After') }), under);
      else goesOn(edit(T, { op: 'appendStep', step: tag('After') }), under);
    }
  });

  test(`edit: the step behind a loop whose body ends in ${what} is moved or deleted`, () => {
    const T = build([tag('Head'), loop([end()]), tag('Old'), tag('After')]);
    goesOn(edit(T, { op: 'deleteStep', stepId: named(T, 'Old').id }), under);
    goesOn(edit(T, { op: 'moveStep', stepId: named(T, 'Old').id, afterId: named(T, 'Head').id }), under);
    goesOn(edit(T, { op: 'moveStep', stepId: named(T, 'Old').id, afterId: named(T, 'After').id }), under);
    goesOn(edit(T, { op: 'deleteStep', stepId: named(T, 'Old').id }, (now) => ({ op: 'deleteStep', stepId: named(now, 'After').id })), null);
  });
}

const twoWays = () => build([tag('Head'), loop([tag('in the loop'), ask([tag('y')], [tag('n')])]), tag('After'), tag('After 2')]);

test('the branch that the author names keeps what follows, also when that branch ends in a container', () => {
  const T = build([tag('Head'), loop([tag('in the loop')]), tag('After')]);
  const put = (step, attachTailTo) => edit(T, { op: 'insertAfter', afterId: named(T, 'in the loop').id, step, attachTailTo });
  goesOn(put(ask([tag('y')], [tag('n')]), 'Q no'), 'n');
  goesOn(put(ask([tag('y')], []), 'Q no'), 'Q no');
  goesOn(put(ask([tag('y')], [ask([tag('deep')], [], 'Q2')]), 'Q no'), 'deep');
  assert.throws(() => put(ask([], []), 'Q maybe'), /no branch 'Q maybe'/);
});

test('a step after the anchor that is still in the loop needs the choice, as before', () => {
  const T = build([loop([tag('one'), tag('two')]), tag('After')]);
  assert.throws(() => edit(T, { op: 'insertAfter', afterId: named(T, 'one').id, step: ask([], []) }), /pass attachTailTo/);
  goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'one').id, step: ask([], []), attachTailTo: 'Q no' }), 'two');
});

test('an op on the branch that goes on behind the loop: what follows stays behind it', () => {
  const T = twoWays();
  const id = (name) => named(T, name).id;
  goesOn(edit(T, { op: 'appendToBranch', branchEntryId: id('Q yes'), step: tag('y2') }), 'y2');
  goesOn(edit(T, { op: 'insertAfter', afterId: id('y'), step: tag('y2') }), 'y2');
  goesOn(edit(T, { op: 'appendToBranch', branchEntryId: id('Q yes'), step: ask([], [tag('n2')], 'Q2') }), 'Q2 yes');
  goesOn(edit(T, { op: 'insertAfter', afterId: id('y'), step: ask([tag('y2')], [], 'Q2') }), 'y2');
  goesOn(edit(T, { op: 'deleteStep', stepId: id('y') }), 'Q yes');
  goesOn(edit(T, { op: 'moveStep', stepId: id('y'), afterId: id('n') }), 'Q yes');
  goesOn(edit(T, { op: 'moveStep', stepId: id('y'), afterId: id('Head') }), 'Q yes');
  goesOn(edit(T, { op: 'moveStep', stepId: id('in the loop'), afterId: id('y') }), 'in the loop');
  goesOn(edit(T, { op: 'deleteContainer', containerId: id('Q') }), 'in the loop');
  goesOn(edit(T, { op: 'dissolveContainer', containerId: id('Q'), keep: 'Q yes' }), 'y');
  goesOn(edit(T, { op: 'dissolveContainer', containerId: id('Q'), keep: 'Q no' }), 'n');
});

test('an op on another branch leaves the end where it is', () => {
  const T = twoWays();
  const id = (name) => named(T, name).id;
  for (const op of [{ op: 'appendToBranch', branchEntryId: id('Q no'), step: tag('n2') }, { op: 'appendToBranch', branchEntryId: id('Q no'), step: ask([], [], 'Q2') },
    { op: 'deleteStep', stepId: id('n') }, { op: 'addBranch', containerId: id('Q'), name: 'Q new', conditions: has('phone') }]) goesOn(edit(T, op), 'y');
});

test('the branch that goes on behind the loop is deleted: the first leaf that is left takes its place', () => {
  const three = ask([tag('y')], [tag('n')]);
  three.branches.splice(1, 0, { name: 'Q more', conditions: has('phone'), then: [tag('m')] });
  const T = build([loop([three]), tag('After')]);
  goesOn(edit(T, { op: 'deleteBranch', containerId: named(T, 'Q').id, branch: 'Q yes' }), 'm');
  goesOn(edit(T, { op: 'deleteBranch', containerId: named(T, 'Q').id, branch: 'Q more' }), 'y');
});

test('a branch that ends in such a loop takes the steps of the workflow: they go behind that loop', () => {
  const T = build([tag('Head'), tag('After')]);
  goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'Head').id, step: ask([loop([ask([tag('y')], [])])], [], 'Outer'), attachTailTo: 'Outer yes' }), 'y');
});

test('an if/else at the end of a body is no dead branch: what follows the loop runs behind the loop', () => {
  const T = build([tag('Head'), loop([tag('in the loop')]), tag('After')]);
  const r = applyOps(structuredClone(T), [{ op: 'insertAfter', afterId: named(T, 'in the loop').id, step: ask([], []) }], { ctx: ctx(), idGen: makeSeededIdGen('dead') });
  editCommitBody({ workflowData: { templates: T } }, r.templates, r.diff, 'UID');
  const inside = build([tag('Head'), loop([tag('one'), tag('two')]), tag('After')]);
  const cut = applyOps(structuredClone(inside), [{ op: 'insertAfter', afterId: named(inside, 'one').id, step: ask([], []), attachTailTo: 'Q yes' }], { ctx: ctx(), idGen: makeSeededIdGen('dead2') });
  assert.throws(() => editCommitBody({ workflowData: { templates: inside } }, cut.templates, cut.diff, 'UID'), /DEAD_BRANCH|terminates immediately/);
});

test('a wait that waits for an event does not go into a loop: HighLevel refuses it, and the text says which wait can', () => {
  const reply = { kind: 'wait', waitType: 'reply', name: 'answer', timeout: { unit: 'days', value: 1 }, onEvent: [tag('y')], onTimeout: [tag('n')] };
  assert.throws(() => build([loop([reply]), tag('After')]), /loop_unsupported_wait_error.*time-based waits only/s);
  goesOn(build([loop([{ kind: 'wait', name: 'a day', config: { unit: 'days', value: 1, when: 'after' } }]), tag('After')]), 'a day');
});

// ── a stored workflow, read as a spec and built again ──
const stored = (T) => ({ name: 'W', locationId: 'LOC', companyId: 'CID', workflowData: { templates: T } });
const again = (ir) => compile(structuredClone(ir), ctx({ pinIds: true, pins: ir.stored.pins, skipConditionCheck: true })).autoSaveBody.workflowData.templates;
const lift = (T) => { const { ir, report } = liftWorkflow({ doc: stored(T) }, { catalog }); assert.ok(ir); return { ir, report }; };
const wire = (T) => structuredClone(T).map((t) => { if (t.next === null) delete t.next; return t; });

test('a stored loop that goes on from an empty branch: the spec shows what follows behind the loop', () => {
  for (const branch of ['Q yes', 'Q no']) {
    const T = build([tag('Head'), loop([tag('in the loop')]), tag('After')]);
    const W = wire(goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'in the loop').id, step: ask([], []), attachTailTo: branch }), branch));
    const { ir, report } = lift(W);
    assert.deepEqual(report.frozen, []);
    assert.deepEqual([ir.graph.map((n) => n.name), ir.graph[1].body[1].branches.map((b) => b.then)], [['Head', 'L', 'After'], [[], []]]);
    assert.deepEqual(again(ir), W);
  }
});

for (const [branch, under] of [['Q yes', 'y'], ['Q no', 'n']]) {
  test(`a stored loop that goes on from '${branch}': the spec shows what follows behind the loop, and builds the same`, () => {
    const T = build([tag('Head'), loop([tag('in the loop')]), tag('After'), tag('After 2')]);
    const W = wire(goesOn(edit(T, { op: 'insertAfter', afterId: named(T, 'in the loop').id, step: ask([tag('y')], [tag('n')]), attachTailTo: branch }), under));
    const { ir, report } = lift(W);
    assert.deepEqual(report.frozen, []);
    assert.deepEqual(ir.graph.map((n) => n.name), ['Head', 'L', 'After', 'After 2']);
    assert.deepEqual(ir.graph[1].body[1].branches.map((b) => b.then.map((n) => n.name)), [['y'], ['n']]);
    assert.deepEqual(again(ir), W);
    // the author changes the spec: one step behind the loop still, under the end of the same branch
    const at = ir.graph[1].body[1].branches[branch === 'Q yes' ? 0 : 1].then;
    at.push(tag('more'));
    goesOn(again(ir), 'more');
    at.length = 0;   // the stored place is gone: the first leaf
    const first = branch === 'Q yes' ? 'Q yes' : 'y';
    goesOn(again(ir), first);
    ir.graph.splice(2, 0, tag('Between'));
    goesOn(again(ir), first, 'Between');
    ir.graph[1].body.pop();
    goesOn(again(ir), 'in the loop', 'Between');
    ir.graph.splice(2);
    goesOn(again(ir), null);
  });
}

test('a stored step that the spec cannot express, at the end of a body: what follows is linked again when the spec changes', () => {
  const twice = (t) => { t.attributes.branches[0].segments.push(structuredClone(t.attributes.branches[0].segments[0])); };
  for (const [end, change, under] of [[() => tag('odd'), (t) => { t.attributes.unknownKey = 1; t.isHybridAction = true; t.nodeType = 'odd'; }, 'odd'], [() => ask([tag('y')], [tag('n')]), twice, 'y'], [() => ask([], [tag('n')]), twice, 'Q yes']]) {
    const T = build([tag('Head'), loop([tag('in the loop'), end()]), tag('After')]);
    change(T.find((t) => t.name === end().name));
    const W = wire(T);
    const { ir } = lift(W);
    assert.deepEqual(again(ir), W);
    ir.graph.splice(2, 0, tag('Between'));
    goesOn(again(ir), under, 'Between');
  }
});

test('a stored loop that the spec cannot express keeps its body when the spec changes what follows', () => {
  const T = build([tag('Head'), loop([tag('in the loop'), ask([tag('y')], [tag('n')])]), tag('After')]);
  named(T, 'L').attributes.limit = 5;
  const W = wire(T);
  const { ir, report } = lift(W);
  assert.deepEqual(report.frozen.map((f) => f.name), ['L']);
  assert.deepEqual(again(ir), W);
  ir.graph.splice(2, 0, tag('Between'));
  goesOn(again(ir), 'y', 'Between');
  ir.graph.splice(2);
  goesOn(again(ir), null);
});

test('two stored loops in a row that the spec cannot express: each goes on from its own body', () => {
  const T = build([tag('Head'), loop([ask([tag('y')], [tag('n')])]), loop([tag('in 2'), ask([], [], 'Q2')], 'L2'), tag('After')]);
  for (const name of ['L', 'L2']) named(T, name).attributes.limit = 5;
  const W = wire(T);
  const { ir } = lift(W);
  assert.deepEqual(again(ir), W);
  ir.graph.splice(2, 0, tag('Between'));
  const now = goesOn(again(ir), 'y', 'Between');
  goesOn(now, 'Q2 yes', 'After', 'L2');
  const [head, first, , second, after] = ir.graph;
  ir.graph = [head, second, after, first];
  goesOn(goesOn(again(ir), 'Q2 yes', 'After', 'L2'), null);
});

test('a stored workflow with the old, wrong link comes back exactly as it is stored', () => {
  for (const change of [() => {}, (T) => { named(T, 'L').attributes.limit = 5; }]) {
    const T = twoWays();
    delete named(T, 'y').next;
    named(T, 'After').parentKey = named(T, 'L').id;
    change(T);
    const W = wire(T);
    assert.deepEqual(again(lift(W).ir), W);
  }
});

test('a stored loop with a container that an older edit left without its tag: the same, and right when the spec changes what follows', () => {
  const T = build([tag('Head'), loop([tag('in the loop'), ask([], [tag('n')])]), tag('After'), tag('After 2')]);
  const under = new Set(['Q', 'Q yes', 'Q no']);
  const W = wire(T).map((t) => { if (!under.has(t.name)) return t; const { parentContainerId, ...rest } = t; return rest; });
  const { ir } = lift(W);
  assert.deepEqual(again(ir), W);
  ir.graph.splice(2, 0, tag('Between'));
  const now = again(ir);
  assert.deepEqual([named(now, 'Q yes').next, named(now, 'Between').parentKey, named(now, 'Between').next, named(now, 'After').parentKey], [named(now, 'Between').id, named(now, 'Q yes').id, named(now, 'After').id, named(now, 'Between').id]);
});

test('a loop without a body goes on by itself', () => {
  const T = build([tag('Head'), loop([tag('only')]), tag('After')]);
  const empty = edit(T, { op: 'deleteStep', stepId: named(T, 'only').id });
  assert.deepEqual([handsOver(empty, named(empty, 'L')), named(empty, 'L').next, named(empty, 'After').parentKey], [null, named(empty, 'After').id, named(empty, 'L').id]);
  const more = edit(empty, { op: 'insertAfter', afterId: named(empty, 'L').id, step: tag('Between') });
  assert.deepEqual([named(more, 'L').next, named(more, 'Between').parentKey, named(more, 'L').attributes.exitNext], [named(more, 'Between').id, named(more, 'L').id, named(more, 'Between').id]);
  goesOn(edit(empty, { op: 'appendToBranch', branchEntryId: named(empty, 'L').id, step: ask([], [tag('n')]) }), 'Q yes');
  assert.deepEqual(again(lift(wire(empty)).ir ?? { graph: [] }), wire(empty));
});
