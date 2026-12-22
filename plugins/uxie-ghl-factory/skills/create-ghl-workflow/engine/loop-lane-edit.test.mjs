// w6c-3 (bl-786's edit neighbour; plan row w6c-3): edit ops inside Router lanes and Loop bodies, and GHL's refusal of an empty
// Loop body (ruling 2026-11-07, DECISIONS.md "Empty Loop body: refuse offline on authoring"): build_workflow and edit_workflow
// refuse a result with an empty Loop body, code `loop-body-empty` with the Loop's path; a stored workflow that already holds one
// passes with a warning. RED first: these fail on the current engine, for the reasons named in each test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { compile } from './compiler.mjs';
import { liftWorkflow } from './lift.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { IRError } from './ir.mjs';
import { applyOps } from './edit-driver.mjs';
import { insertAfter, appendToBranch, deleteStep, editCommitBody } from './edit.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = (f) => join(HERE, '../../../../../../knowledge/sniffs/workflows-w6c-2026-11-06/fixtures', f);
const catalog = loadCatalog();
const ctx = (seed = 'a') => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen(seed), catalog });
const trig = [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }];
const tag = (ref, tags = ['x']) => ({ ref, kind: 'action', type: 'add_contact_tag', name: `Tag ${ref}`, attributes: { tags } });
const listLoop = (ref, body) => ({ ref, kind: 'loop', name: 'Loop', loopOver: 'list', items: '{{inboundWebhookRequest.items}}', mode: 'sequential', body });
const build = (graph) => compile({ name: 'L', triggers: trig, graph }, ctx()).autoSaveBody.workflowData.templates;
const byName = (ts, name) => ts.find((t) => t.name === name);
const fresh = (templates) => ({ _id: 'W', name: 'W', status: 'draft', workflowData: { templates } });
const newTag = (id) => ({ id, type: 'add_contact_tag', name: 'New', attributes: { tags: ['n'] }, order: 0 });

// 1. RED: insertAfter on a body step must keep the new step in the body. Today insertAfter sets only parent, not parentContainerId.
test('a step inserted after a body step carries parentContainerId = its loop', () => {
  const t = build([listLoop('l', [tag('b1'), tag('b2')])]);
  const loop = t.find((s) => s.type === 'loop');
  const b1 = byName(t, 'Tag b1');
  const { templates } = insertAfter(t, newTag('n1'), b1.id);
  const added = templates.find((s) => s.id === 'n1');
  assert.equal(added.parentContainerId, loop.id, 'the new step is inside the loop body, not after it');
});

// 2. RED: inserted after the last body step, the new step stays in the body and continues to exitNext; exitNext is unchanged.
test('a step inserted after the last body step stays in the body and continues to exitNext', () => {
  const t = build([listLoop('l', [tag('b1')]), tag('after')]);
  const loop = t.find((s) => s.type === 'loop');
  const after = byName(t, 'Tag after');
  const b1 = byName(t, 'Tag b1');
  const { templates } = insertAfter(t, newTag('n1'), b1.id);
  const added = templates.find((s) => s.id === 'n1');
  assert.equal(added.parentContainerId, loop.id);
  assert.equal(added.next, after.id, 'the new step continues to the continuation');
  assert.equal(templates.find((s) => s.id === loop.id).attributes.exitNext, after.id, 'exitNext is the continuation, unchanged');
});

// 3. RED: insertAfter on the loop step itself puts the step AFTER the loop (the continuation), not at the top of the body.
test('insertAfter on the loop step places the new step after the loop, not at the top of the body', () => {
  const t = build([listLoop('l', [tag('b1')]), tag('after')]);
  const loop = t.find((s) => s.type === 'loop');
  const b1 = byName(t, 'Tag b1');
  const after = byName(t, 'Tag after');
  const { templates } = insertAfter(t, newTag('n1'), loop.id);
  const L = templates.find((s) => s.id === loop.id);
  assert.equal(L.next, b1.id, 'the body entry is unchanged');
  assert.equal(L.attributes.exitNext, 'n1', 'the new step is the loop continuation');
  assert.equal(templates.find((s) => s.id === 'n1').next, after.id, 'and it continues to the old continuation');
  assert.equal(templates.find((s) => s.id === 'n1').parentContainerId, undefined, 'it is outside the body');
});

// 4. RED: deleting the only body step leaves an empty loop: the edit is refused with loop-body-empty and the Loop's path.
test('an edit that empties a loop body is refused loop-body-empty, naming the loop', () => {
  const t = build([listLoop('l', [tag('b1')])]);
  const b1 = byName(t, 'Tag b1');
  const { templates, diff } = deleteStep(t, b1.id);
  assert.throws(() => editCommitBody(fresh(t), templates, diff, 'U', {}), (e) => e instanceof IRError && e.code === 'loop-body-empty'
    && /Loop/.test(e.message) && e.path === 'Loop');
  // The op of the text, in the same edit, repairs it.
  let said = ''; try { editCommitBody(fresh(t), templates, diff, 'U', {}); } catch (e) { said = e.message; }
  const op = JSON.parse(`${/\{"op":"appendToBranch"[^]*?(?=,"step")/.exec(said)[0]}}`);
  const fixed = applyOps(t, [{ op: 'deleteStep', stepId: b1.id }, { ...op, step: { type: 'add_contact_tag', name: 'New', attributes: { tags: ['n'] } } }], { ctx: ctx('n'), idGen: makeSeededIdGen('n') });
  assert.ok(editCommitBody(fresh(t), fixed.templates, fixed.diff, 'U', {}));
});

// 5. RED: a stored workflow that already holds an empty loop passes an unrelated edit, with a warning (not a refusal).
test('a stored empty loop passes an unrelated edit with a loop-body-empty warning', () => {
  const stored = JSON.parse(readFileSync(FIX('loop-list.json'), 'utf8')).templates;
  const warnings = [];
  assert.doesNotThrow(() => editCommitBody(fresh(stored), stored, { createdSteps: [], modifiedSteps: [], deletedSteps: [] }, 'U',
    { warn: (m) => warnings.push(m) }));
  assert.ok(warnings.some((m) => /loop-body-empty/.test(m)), 'the stored empty loop is reported');
});

// 6. CONTROL: a step appended to Branch 1 of the stored router-lane fixture (router-lane-steps.json, read back from GROM Sandbox)
// runs after the lane's existing Add Tag. Router-lane children carry parent and parentKey and no parentContainerId (as stored).
test('lane edit: a step appended to Branch 1 of the stored router lane runs after its existing step', () => {
  const stored = JSON.parse(readFileSync(FIX('router-lane-steps.json'), 'utf8')).templates;
  const b1 = stored.find((t) => t.name === 'Branch 1');
  const old = stored.find((t) => t.id === b1.next);
  const { templates } = appendToBranch(stored, b1.id, newTag('n1'));
  const added = templates.find((s) => s.id === 'n1');
  assert.equal(added.parentKey, old.id, 'the new step hangs off the lane\'s last step');
  assert.equal(templates.find((s) => s.id === old.id).next, 'n1', 'the lane runs on to the new step');
  assert.equal(added.parentContainerId, undefined, 'no parentContainerId on a router-lane child, as stored');
});

// 6b. CONTROL: insertAfter and deleteStep inside the stored router lane keep the lane's chain and its scope.
test('lane edit: insertAfter then deleteStep inside Branch 1 keep the lane chain (router-lane fixture)', () => {
  const stored = JSON.parse(readFileSync(FIX('router-lane-steps.json'), 'utf8')).templates;
  const b1 = stored.find((t) => t.name === 'Branch 1');
  const old = stored.find((t) => t.id === b1.next);
  const b = insertAfter(stored, newTag('n2'), old.id).templates;
  assert.equal(b.find((s) => s.id === 'n2').parentKey, old.id, 'the second step hangs off the first');
  assert.equal(b.find((s) => s.id === 'n2').parent, old.parent, 'and keeps the lane scope');
  const d = deleteStep(b, 'n2').templates;
  assert.equal(d.find((s) => s.id === old.id).next ?? null, null, 'deleting it returns the lane to its stored end');
});

// 6c. The router-lane fixture round-trips through lift and compile: the lane children compile back exactly as stored.
test('router-lane fixture: lift then compile reproduces the lane children as stored (no parentContainerId)', () => {
  const stored = JSON.parse(readFileSync(FIX('router-lane-steps.json'), 'utf8')).templates;
  const lifted = liftWorkflow({ doc: { workflowData: { templates: stored } } }, { catalog });
  const again = compile(structuredClone(lifted.ir), { ...ctx('r'), pinIds: true, pins: lifted.ir.stored.pins }).autoSaveBody.workflowData.templates;
  const byId = new Map(again.map((s) => [s.id, s]));
  for (const s of stored.filter((t) => t.parentKey)) assert.deepEqual(byId.get(s.id), s, `${s.name} (${s.id})`);
});

// 7. RED (build path): checkEmptyLoopBodies refuses an authored empty loop, naming the router lane it sits in.
test('build: an authored empty loop inside a router lane is refused, with its path', async () => {
  const mod = await import('./loop-authoring.mjs');
  assert.equal(typeof mod.checkEmptyLoopBodies, 'function', 'the build-side check is exported');
  const router = { ref: 'r', kind: 'router', name: 'Router', branches: [{ ref: 'a', name: 'Branch 1', branchType: 'always_run', then: [listLoop('l', [])] }] };
  assert.throws(() => mod.checkEmptyLoopBodies([router]), (e) => e.code === 'loop-body-empty' && e.path === 'Router > Branch 1 > Loop');
});

// 8. (build path, QA #3 and the 2026-11-07 clarification) build_workflow refuses an empty loop whatever the spec's origin: a spec
// exported from a stored workflow (its loop's ref is a stored id) is a NEW build and is refused, not warned.
test('build: an empty loop from an exported (stored) spec is still refused, with its path', async () => {
  const mod = await import('./loop-authoring.mjs');
  const exported = { graph: [listLoop('l', [])], stored: { order: ['l'] } };
  assert.throws(() => mod.checkEmptyLoopBodies(exported.graph), (e) => e.code === 'loop-body-empty' && e.path === 'Loop');
});

// ── bl-1056: an edit puts a Loop or a Router in, as a build writes it ────────────────────
//
// The two shapes that edit_workflow refused on 2026-11-10 (bl-1056):
// kind action, the settings in `attributes` as GHL stores them, the steps in `body` / `then`. The same shapes through a raw PUT
// were stored and read back.
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };
const edit = (T, ...ops) => applyOps(structuredClone(T), ops, { ctx: ctx('e'), idGen: makeSeededIdGen('f') }).templates;
const id = (T, name) => T.find((t) => t.name === name).id;
const has = (field) => ({ conditionType: 'contact_detail', conditionSubType: field, conditionOperator: 'has_value' });
const named = (ref) => ({ ...tag(ref), name: ref });
const LOOP_1056 = { ref: 'set-loop', kind: 'action', type: 'loop', name: 'X', attributes: { type: 'loop', loopOver: 'range', startNumber: '1', endNumber: '3', mode: 'sequential', limit: null, items: '' }, body: [named('in')] };
const ROUTER_1056 = { ref: 'set-router', kind: 'action', type: 'router', name: 'X', attributes: { routerName: 'X', branches: [{ name: 'B1', branchType: 'custom', showErrors: false, branchNameError: 'Branch name cannot be empty!', operator: 'and',
  segments: [{ operator: 'and', conditions: [has('first_name_lower_case')] }], then: [named('in')] }] } };

/** A document with names in place of ids, so that two of them compare. Order counts the place in one list; an edit counts anew. */
function readable(T) {
  const nameOf = new Map(T.map((t) => [t.id, t.name]));
  const minted = new Set(['__segmentId', '__conditionId']);
  const say = (v) => (typeof v === 'string' ? nameOf.get(v) ?? v : Array.isArray(v) ? v.map(say) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !minted.has(k)).map(([k, x]) => [k, say(x)])) : v);
  return Object.fromEntries(T.map((t) => { const { order, ...rest } = t; if (rest.next == null) delete rest.next; if (rest.parentKey == null) delete rest.parentKey; return [t.name, say(rest)]; }));
}
const gate = (ref, yes, no = []) => ({ ref, kind: 'if_else', name: ref, branches: [{ ref: `${ref}/Yes`, name: `${ref}/Yes`, conditions: [has('email')], then: yes }, { ref: `${ref}/No`, name: `${ref}/No`, else: true, then: no }] });
const loopOf = (ref, ...body) => ({ ref, kind: 'loop', name: ref, items: '{{inboundWebhookRequest.items}}', body });
const lanes = (ref, ...branches) => ({ ref, kind: 'router', name: ref, branches });
const branch = (name, field, ...then) => ({ ref: name, name, conditions: [has(field)], then });

/** What is put in. A container takes what follows into the branch `tail`; a loop never does. */
const PUT = {
  'the loop of bl-1056': [() => structuredClone(LOOP_1056)], 'the router of bl-1056': [() => structuredClone(ROUTER_1056), 'B1'],
  'a list loop, two steps': [() => loopOf('X', named('in'), named('in2'))],
  'a loop that ends in an If/Else': [() => loopOf('X', named('in'), gate('IG', [named('in2')]))], 'a loop that is only an If/Else': [() => loopOf('X', gate('IG', [], [named('in2')]))],
  'a router with a fallback': [() => lanes('X', branch('B1', 'first_name', named('in')), { ref: 'F', name: 'F', branchType: 'fallback', then: [] }), 'F'],
  'a router with a loop in a branch': [() => lanes('X', branch('B1', 'first_name', loopOf('XL', named('in'))), branch('B2', 'last_name')), 'B1'],
  'an If/Else with a loop in a branch': [() => gate('X', [loopOf('XL', named('in'))]), 'X/No'],
};
/** The authored list with X in its place: a container has the rest of the list in its branch. */
const authored = (X, tail, rest) => {
  if (!tail) return [X, ...rest];
  const rows = X.branches ?? X.attributes.branches;
  rows.find((b) => b.name === tail).then.push(...rest);
  return [X];
};
const a = () => named('a'), b = () => named('b');
const PLACES = {   // [without X, with X, the ops that put it there]
  'first': [[a(), b()], (x) => x([a(), b()]), (T) => [{ op: 'insertBefore', beforeId: id(T, 'a') }]],
  'between two steps': [[a(), b()], (x) => [a(), ...x([b()])], (T) => [{ op: 'insertAfter', afterId: id(T, 'a') }, { op: 'insertBefore', beforeId: id(T, 'b') }]],
  'last': [[a(), b()], (x) => [a(), b(), ...x([])], (T) => [{ op: 'appendStep' }, { op: 'insertAfter', afterId: id(T, 'b') }]],
  'between two steps of a branch': [[gate('G', [a(), b()])], (x) => [gate('G', [a(), ...x([b()])])], (T) => [{ op: 'insertAfter', afterId: id(T, 'a') }, { op: 'insertBefore', beforeId: id(T, 'b') }]],
  'first in a branch': [[gate('G', [a()])], (x) => [gate('G', x([a()]))], (T) => [{ op: 'insertAfter', afterId: id(T, 'G/Yes') }, { op: 'insertBefore', beforeId: id(T, 'a') }]],
  'last in a branch': [[gate('G', [a()])], (x) => [gate('G', [a(), ...x([])])], (T) => [{ op: 'appendToBranch', branchEntryId: id(T, 'G/Yes') }, { op: 'appendToBranch', containerId: id(T, 'G'), branch: 'G/Yes' }]],
  'in an empty branch': [[gate('G', [a()])], (x) => [gate('G', [a()], x([]))], (T) => [{ op: 'appendToBranch', branchEntryId: id(T, 'G/No') }]],
  'in a router branch': [[lanes('R', branch('R1', 'email', a(), b()))], (x) => [lanes('R', branch('R1', 'email', a(), ...x([b()])))], (T) => [{ op: 'insertAfter', afterId: id(T, 'a') }]],
  'after a loop': [[loopOf('L', named('p')), b()], (x) => [loopOf('L', named('p')), ...x([b()])], (T) => [{ op: 'insertAfter', afterId: id(T, 'L') }, { op: 'insertBefore', beforeId: id(T, 'b') }]],
  'after a last loop': [[loopOf('L', named('p'))], (x) => [loopOf('L', named('p')), ...x([])], (T) => [{ op: 'appendStep' }, { op: 'insertAfter', afterId: id(T, 'L') }]],
  'before a loop': [[a(), loopOf('L', named('p'))], (x) => [a(), ...x([loopOf('L', named('p'))])], (T) => [{ op: 'insertAfter', afterId: id(T, 'a') }, { op: 'insertBefore', beforeId: id(T, 'L') }]],
  'after a loop that ends in an If/Else': [[loopOf('L', gate('G', [named('p')])), b()], (x) => [loopOf('L', gate('G', [named('p')])), ...x([b()])], (T) => [{ op: 'insertAfter', afterId: id(T, 'L') }, { op: 'insertBefore', beforeId: id(T, 'b') }]],
};
/** Only where GHL allows it: a loop stands in no other loop. */
const IN_LOOP = {
  'in the body of a loop': [[loopOf('L', a(), b()), named('z')], (x) => [loopOf('L', a(), ...x([b()])), named('z')], (T) => [{ op: 'insertAfter', afterId: id(T, 'a') }, { op: 'insertBefore', beforeId: id(T, 'b') }]],
  'at the end of the body of a loop': [[loopOf('L', a()), named('z')], (x) => [loopOf('L', a(), ...x([])), named('z')], (T) => [{ op: 'appendToBranch', branchEntryId: id(T, 'L') }]],
};

test('bl-1056: a Loop and a Router that an edit puts in are stored exactly as a build stores them, in every place', () => {
  let cells = 0;
  for (const [what, [make, tail]] of Object.entries(PUT)) for (const [place, [without, withX, ops]] of [...Object.entries(PLACES), ...(tail && !/loop/.test(what) ? Object.entries(IN_LOOP) : [])]) {
    const T = build(structuredClone(without));
    const want = readable(build(withX((rest) => authored(make(), tail, rest))));
    for (const op of ops(T)) {
      const got = edit(T, { ...op, step: make(), ...(tail && !/^append/.test(op.op) ? { attachTailTo: tail } : {}) });
      const is = readable(got);
      // A step in the branch can hand over to what follows the loop, or the loop alone names it: GHL reads both (bl-1568).
      if (IN_LOOP[place]) for (const doc of [is, want]) { delete doc.z.parentKey; for (const t of Object.values(doc)) if (t.next === 'z') delete t.next; }
      assert.deepEqual(is, want, `${what}, ${place}, ${op.op}`);
      cells += 1;
    }
  }
  assert.ok(cells >= 150, `${cells} cells`);
});

test('bl-1056: the stored Loop is the shape that GHL stored and gave back', () => {
  const T = edit(build([a()]), { op: 'appendStep', step: structuredClone(LOOP_1056) });
  const X = T.find((t) => t.type === 'loop'), body = T.find((t) => t.name === 'in');
  // The shape from a live proof (stored, read back on a separate request); ids and names invented.
  assert.deepEqual(X.attributes, { type: 'loop', items: '', limit: null, mode: 'sequential', loopOver: 'range', startNumber: '1', endNumber: '3' });
  const r = applyOps(build([a()]), [{ op: 'appendStep', step: structuredClone(LOOP_1056) }], { ctx: ctx('e'), idGen: makeSeededIdGen('f') });
  assert.deepEqual(r.diff.createdSteps.length, 2, 'the save lists the loop and its body as new');
  // A loop without a body, and its first step in the same edit; alone it is refused at the save (loop-body-empty).
  const T0 = build([a(), b()]);
  const empty = edit(T0, { op: 'insertAfter', afterId: id(T0, 'a'), step: loopOf('X') }).find((t) => t.name === 'X');
  assert.deepEqual([empty.next, empty.attributes.exitNext], [id(T0, 'b'), id(T0, 'b')], 'an empty loop runs to what follows, as GHL stores it');
  const late = edit(T0, { op: 'insertAfter', afterId: id(T0, 'a'), step: loopOf('X') }, { op: 'appendToBranch', branchRef: 'X', step: named('in') });
  assert.deepEqual(readable(late), readable(build([a(), loopOf('X', named('in')), b()])));
  assert.deepEqual([X.parentKey, X.next, body.parentKey, body.parentContainerId, body.next ?? null], [id(T, 'a'), body.id, X.id, X.id, null]);
});

test('a loop is put into no other loop: refused, with the place that works', () => {
  const T = build([loopOf('L', a(), gate('G', [b()])), named('z')]);
  for (const op of [{ op: 'insertAfter', afterId: id(T, 'a') }, { op: 'insertBefore', beforeId: id(T, 'a') }, { op: 'insertAfter', afterId: id(T, 'b') }, { op: 'appendToBranch', branchEntryId: id(T, 'G/No') }, { op: 'insertAfter', afterId: id(T, 'G/Yes') }]) {
    for (const step of [loopOf('X', named('in')), lanes('X', branch('B1', 'first_name', loopOf('XL', named('in'))))]) {
      const e = refusal(() => edit(T, { ...op, step, ...(step.kind === 'router' && op.op !== 'appendToBranch' ? { attachTailTo: 'B1' } : {}) }));
      assert.match(e?.message ?? 'not refused', /loop_unsupported_action_error/, `${JSON.stringify(op)} ${step.kind}`);
      assert.match(e.message, /'L'/);
    }
  }
  const e = refusal(() => edit(T, { op: 'insertAfter', afterId: id(T, 'b'), step: loopOf('X', named('in')) }));
  const fix = JSON.parse(/\{"op":"insertAfter","afterId":"[^"]+"/.exec(e.message)[0] + '}');
  assert.equal(edit(T, { ...fix, step: loopOf('X', named('in')) }).find((t) => t.name === 'L').attributes.exitNext, edit(T, { ...fix, step: loopOf('X', named('in')) }).find((t) => t.name === 'X').id, 'the place of the text works');
});

test('a last loop with a container that lost its tag, and tags below it in every branch: an op in it writes the missing tags, so that the body stays the body', () => {
  // HighLevel reads all of it as the body: every branch has a tagged step. Take one away, and it would end the loop at the router.
  const T = build([a(), loopOf('L', named('p'), lanes('R', branch('R1', 'email', named('r1')), branch('R2', 'phone', named('r2'))))]).map((t) => { if (!/^R/.test(t.name)) return t; const { parentContainerId, ...rest } = t; return rest; });
  const L = id(T, 'L');
  const inLoop = (X) => X.filter((t) => t.parentContainerId === L).map((t) => t.name).sort();
  assert.deepEqual(inLoop(T), ['p', 'r1', 'r2']);
  assert.deepEqual(inLoop(edit(T, { op: 'deleteStep', stepId: id(T, 'r1') })), ['R', 'R1', 'R2', 'p', 'r2']);
  assert.deepEqual(inLoop(edit(T, { op: 'insertBefore', beforeId: id(T, 'r1'), step: named('n') })), ['R', 'R1', 'R2', 'n', 'p', 'r1', 'r2']);
  assert.match(refusal(() => edit(T, { op: 'insertBefore', beforeId: id(T, 'r1'), step: loopOf('X', named('in')) }))?.message ?? 'not refused', /'X' cannot sit inside the body of the loop 'L'/);
  assert.deepEqual(inLoop(edit(T, { op: 'insertAfter', afterId: id(T, 'a'), step: named('n') })), ['p', 'r1', 'r2'], 'an op somewhere else writes nothing there');
});

test('a container that lost its tag, in a loop that has its end: a new step in it gets the tag; and when the end goes, the container is not taken for it', () => {
  const T = build([loopOf('L', gate('G', [named('g1')])), named('z')]).map((t) => { if (!/^G/.test(t.name)) return t; const { parentContainerId, ...rest } = t; return rest; });
  const L = id(T, 'L');
  assert.equal(edit(T, { op: 'appendToBranch', branchEntryId: id(T, 'G/No'), step: named('n') }).find((t) => t.name === 'n').parentContainerId, L);
  // z hangs off the loop, as G does. Without z the loop has no end: G is still its body.
  const last = edit(T, { op: 'deleteStep', stepId: id(T, 'z') });
  assert.equal(last.find((t) => t.name === 'L').attributes.exitNext, null);
  assert.deepEqual(last.filter((t) => t.parentContainerId === L).map((t) => t.name), ['G', 'G/Yes', 'g1', 'G/No']);
});

test('the rules for an authored loop hold for every spelling, in an edit and in a build', () => {
  const T = build([a()]);
  const both = (step) => [refusal(() => edit(T, { op: 'appendStep', step: structuredClone(step) })), refusal(() => build([a(), structuredClone(step)]))];
  const spellings = (settings) => [{ kind: 'loop', name: 'X', ...settings, body: [named('in')] }, { kind: 'action', type: 'loop', name: 'X', ...settings, body: [named('in')] }, { type: 'loop', name: 'X', attributes: { type: 'loop', ...settings }, body: [named('in')] }];
  for (const [settings, code] of [[{ items: '{{contact.tags}}' }, 'LOOP_ITEMS_CONTACT_FIELD'], [{ items: '' }, 'LOOP_ITEMS'], [{ loopOver: 'range', startNumber: '5', endNumber: '1' }, 'LOOP_RANGE'], [{ items: '{{inboundWebhookRequest.items}}', limit: 5 }, null]]) {
    for (const step of spellings(settings)) for (const e of both(step)) {
      if (code) assert.equal(e?.code, code, JSON.stringify(step)); else assert.match(e?.message ?? 'not refused', /limit/, JSON.stringify(step));
    }
  }
  // A setting that nothing reads is not dropped without a word.
  for (const e of both({ type: 'loop', name: 'X', attributes: { loopOver: 'range', body: [] }, body: [named('in')] })) { assert.equal(e?.code, 'LOOP_SETTING'); assert.match(e.message, /'body'[^]*beside attributes/); }
  for (const e of both({ type: 'loop', name: 'X', items: '{{inboundWebhookRequest.a}}', attributes: { items: '{{inboundWebhookRequest.b}}' }, body: [named('in')] })) assert.match(e?.message ?? 'not refused', /items[^]*twice/);
  assert.match(refusal(() => edit(T, { op: 'insertAfter', afterId: id(T, 'a'), step: loopOf('X', named('in')), attachTailTo: 'body' }))?.message ?? 'not refused', /insertAfter: attachTailTo/);
  assert.match(refusal(() => edit(T, { op: 'insertBefore', beforeId: id(T, 'a'), step: loopOf('X', named('in')), attachTailTo: 'body' }))?.message ?? 'not refused', /attachTailTo[^]*after the loop[^]*"body"/);
  assert.match(refusal(() => edit(T, { op: 'retypeStep', stepId: id(T, 'a'), step: { ...loopOf('X', named('in')), attributes: {} } }))?.message ?? 'not refused', /'loop'[^]*insertAfter/);
});

test('steps after a Loop in one insertAfter {steps}: the loop may stand in the middle, and a new step can go into it by its ref', () => {
  const T = build([a(), b()]);
  const got = edit(T, { op: 'insertAfter', afterId: id(T, 'a'), steps: [named('n1'), loopOf('X', named('in')), named('n2')] });
  assert.deepEqual(readable(got), readable(build([a(), named('n1'), loopOf('X', named('in')), named('n2'), b()])));
  const two = edit(T, { op: 'appendStep', step: loopOf('X', named('in')) }, { op: 'appendToBranch', branchRef: 'X', step: named('in2') });
  assert.deepEqual(readable(two), readable(build([a(), b(), loopOf('X', named('in'), named('in2'))])));
});

test('a tag, a trigger condition value and a third-party step inside a loop body are found before the write', async () => {
  const { collectOpTags, collectRequiredTags } = await import('./tags.mjs');
  const step = structuredClone(LOOP_1056); step.body[0].attributes.tags = ['in the body'];
  const inRouter = structuredClone(ROUTER_1056); inRouter.attributes.branches[0].segments[0].conditions = [{ conditionType: 'contact_detail', conditionSubType: 'tags', conditionOperator: 'index-of-true', conditionValue: ['in a condition'] }]; inRouter.attributes.branches[0].then[0].attributes.tags = ['in a lane'];
  const { expandInsertSteps } = await import('./edit-driver.mjs');
  assert.deepEqual(collectOpTags(expandInsertSteps([{ op: 'appendStep', step }, { op: 'appendStep', step: inRouter }])).sort(), ['in a condition', 'in a lane', 'in the body']);
  assert.deepEqual(collectRequiredTags({ graph: [loopOf('X', { ...named('q'), attributes: { tags: ['deep'] } })] }), ['deep']);
});
