import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as edit from './edit.mjs';

const { appendStep, deleteStep, insertAfter, modifyStep, appendToBranch, moveStep, addBranch, deleteContainer,
  danglingParentKeys, repairParentKeys, editCommitBody } = edit;

let _n = 0;
const seqId = () => `gen${++_n}`;

const chain = () => [
  { id: 's1', type: 'add_contact_tag', name: 'A', next: 's2', parentKey: null, order: 0, attributes: {} },
  { id: 's2', type: 'sms', name: 'B', next: 's3', parentKey: 's1', order: 1, attributes: {} },
  { id: 's3', type: 'add_contact_tag', name: 'C', next: null, parentKey: 's2', order: 2, attributes: {} },
];

test('appendStep wires onto the tail and diffs correctly', () => {
  const { templates, diff } = appendStep(chain(), { id: 'sNew', type: 'email', name: 'D', attributes: {} });
  const tail = templates.find((t) => t.id === 's3');
  const added = templates.find((t) => t.id === 'sNew');
  assert.equal(tail.next, 'sNew');          // old tail now points to new step
  assert.equal(added.next, null);           // new step is the new tail
  assert.equal(added.parentKey, 's3');
  assert.deepEqual(diff, { createdSteps: ['sNew'], modifiedSteps: ['s3'], deletedSteps: [] });
});

test('deleteStep removes and rewires the predecessor (and re-points the orphan parentKey)', () => {
  const { templates, diff } = deleteStep(chain(), 's2');
  assert.equal(templates.find((t) => t.id === 's2'), undefined);
  assert.equal(templates.find((t) => t.id === 's1').next, 's3');   // s1 now skips to s3
  assert.equal(templates.find((t) => t.id === 's3').parentKey, 's1'); // orphan re-pointed at pred, not left dangling on s2
  assert.deepEqual(diff, { createdSteps: [], modifiedSteps: ['s1', 's3'], deletedSteps: ['s2'] });
  assert.equal(danglingParentKeys(templates).length, 0);
});

test('deleteStep of the head re-points the new head parentKey to null', () => {
  const { templates } = deleteStep(chain(), 's1');   // s1 is head (parentKey null); s2 becomes head
  assert.equal(templates.find((t) => t.id === 's2').parentKey, null);
  assert.equal(danglingParentKeys(templates).length, 0);
});

test('deleteStep on the tail leaves predecessor.next null', () => {
  const { templates, diff } = deleteStep(chain(), 's3');
  assert.equal(templates.find((t) => t.id === 's2').next, null);
  assert.deepEqual(diff.deletedSteps, ['s3']);
});

// D27: an unknown stepId used to return emptyDiff() here — a successful-looking no-op
// (ok, stepCount unchanged, createdSteps []) that hid a caller bug. Now it throws.
test('deleteStep of a missing id throws instead of returning a clean empty diff', () => {
  assert.throws(() => deleteStep(chain(), 'nope'), /deleteStep: no step with id 'nope'/);
});

test('insertAfter drops a step mid-chain and rewires', () => {
  const { templates, diff } = insertAfter(chain(), { id: 'sMid', type: 'email', name: 'M', attributes: {} }, 's1');
  const s1 = templates.find((t) => t.id === 's1'), mid = templates.find((t) => t.id === 'sMid');
  assert.equal(s1.next, 'sMid');           // s1 → new
  assert.equal(mid.next, 's2');            // new → s2 (s1's old next)
  assert.equal(mid.parentKey, 's1');
  assert.equal(templates.find((t) => t.id === 's2').parentKey, 'sMid'); // displaced successor re-points at the new step
  assert.deepEqual(diff, { createdSteps: ['sMid'], modifiedSteps: ['s1', 's2'], deletedSteps: [] });
});

test('modifyStep patches attributes in place', () => {
  const base = chain().map((t) => (t.id === 's2' ? { ...t, attributes: { body: 'old' } } : t));
  const { templates, diff } = modifyStep(base, 's2', { body: 'new', mediaUrl: 'x' });
  const s2 = templates.find((t) => t.id === 's2');
  assert.equal(s2.attributes.body, 'new');
  assert.equal(s2.attributes.mediaUrl, 'x');
  assert.deepEqual(diff, { createdSteps: [], modifiedSteps: ['s2'], deletedSteps: [] });
});

test('setStepDisabled preserves config and position, flips both directions, and is idempotent', () => {
  assert.equal(typeof edit.setStepDisabled, 'function');
  const base = chain().map((t) => t.id === 's2' ? {
    ...t,
    attributes: { body: 'keep me', selectedUser: ['u1'] },
    advanceCanvasMeta: { position: { x: 12, y: 34 } },
  } : t);

  const disabled = edit.setStepDisabled(base, 's2', true);
  assert.deepEqual(disabled.diff, { createdSteps: [], modifiedSteps: ['s2'], deletedSteps: [] });
  assert.deepEqual(disabled.templates.find((t) => t.id === 's2'), {
    ...base.find((t) => t.id === 's2'),
    advanceCanvasMeta: { position: { x: 12, y: 34 }, isDisabled: true },
  });

  const alreadyDisabled = edit.setStepDisabled(disabled.templates, 's2', true);
  assert.strictEqual(alreadyDisabled.templates, disabled.templates);
  assert.deepEqual(alreadyDisabled.diff.modifiedSteps, []);

  const enabled = edit.setStepDisabled(disabled.templates, 's2', false);
  assert.equal(enabled.templates.find((t) => t.id === 's2').advanceCanvasMeta.isDisabled, false);
  assert.deepEqual(enabled.diff.modifiedSteps, ['s2']);

  const alreadyEnabled = edit.setStepDisabled(enabled.templates, 's2', false);
  assert.strictEqual(alreadyEnabled.templates, enabled.templates);
  assert.deepEqual(alreadyEnabled.diff.modifiedSteps, []);
});

test('a WAIT cannot be switched off: GHL stores the flag and the wait still holds the contact (live 2026-09-25)', () => {
  const base = chain().map((t) => t.id === 's2'
    ? { ...t, type: 'wait', name: 'Wait 1 day', attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' } } }
    : t);
  assert.throws(() => edit.setStepDisabled(base, 's2', true), /STEP_NOT_DISABLEABLE.*'Wait 1 day' is a wait.*still holds the contact/);
  assert.throws(() => edit.disableStepsByType(base, 'wait', true), /STEP_NOT_DISABLEABLE/);
  // Clearing a stray flag stays possible: enabling is never refused.
  const stray = base.map((t) => t.id === 's2' ? { ...t, advanceCanvasMeta: { isDisabled: true } } : t);
  assert.equal(edit.setStepDisabled(stray, 's2', false).templates.find((t) => t.id === 's2').advanceCanvasMeta.isDisabled, false);
});

test('the other steps GHL\'s builder cannot switch off are refused too: goto, drip, goal, branching containers', () => {
  for (const type of ['goto', 'drip', 'workflow_goal']) {
    const base = chain().map((t) => t.id === 's2' ? { ...t, type } : t);
    assert.throws(() => edit.setStepDisabled(base, 's2', true), new RegExp(`STEP_NOT_DISABLEABLE.*is a ${type}`));
  }
  const container = chain().map((t) => t.id === 's2' ? { ...t, type: 'if_else', next: ['b1', 'b2'] } : t);
  assert.throws(() => edit.setStepDisabled(container, 's2', true), /STEP_NOT_DISABLEABLE.*branching step/);
});

test('disableStepsByType changes only matching steps that need a state flip', () => {
  assert.equal(typeof edit.disableStepsByType, 'function');
  const base = chain().map((t) => t.id === 's3'
    ? { ...t, advanceCanvasMeta: { position: { x: 3, y: 4 }, isDisabled: true } }
    : t);
  const { templates, diff } = edit.disableStepsByType(base, 'add_contact_tag', true);
  assert.deepEqual(diff.modifiedSteps, ['s1']);
  assert.equal(templates.find((t) => t.id === 's1').advanceCanvasMeta.isDisabled, true);
  assert.deepEqual(templates.find((t) => t.id === 's3').advanceCanvasMeta,
    { position: { x: 3, y: 4 }, isDisabled: true });
  assert.equal(templates.find((t) => t.id === 's2').advanceCanvasMeta, undefined);
});

// a branched graph: container B with a Yes branch-entry (has 1 child) and an empty No branch-entry
const branched = () => [
  { id: 'root1', type: 'add_contact_tag', name: 'Start', next: 'cont', parentKey: null, order: 0, attributes: {} },
  { id: 'cont', type: 'if_else', name: 'Check', nodeType: 'condition-node', next: ['yes', 'no'], parentKey: 'root1', order: 1,
    attributes: { branches: [{ id: 'yes', name: 'Yes', operator: 'and', segments: [] }, { id: 'no', name: 'No', operator: 'and', segments: [] }], conditionName: 'Check', if: true, operator: 'and', noneBranchName: 'No' } },
  { id: 'yes', type: 'if_else', name: 'Yes', nodeType: 'branch-yes', parent: 'cont', parentKey: 'cont', next: 'y1', order: 0, attributes: {} },
  { id: 'y1', type: 'sms', name: 'Yes step 1', parent: 'yes', parentKey: 'yes', next: null, order: 0, attributes: {} },
  { id: 'no', type: 'if_else', name: 'No', nodeType: 'branch-no', parent: 'cont', parentKey: 'cont', next: null, order: 1, attributes: {} },
];

test('appendToBranch chains onto a non-empty branch', () => {
  const { templates, diff } = appendToBranch(branched(), 'yes', { id: 'y2', type: 'email', name: 'Yes step 2', attributes: {} });
  const y1 = templates.find((t) => t.id === 'y1'), y2 = templates.find((t) => t.id === 'y2');
  assert.equal(y1.next, 'y2');
  assert.equal(y2.parent, 'yes');          // stays in the branch scope
  assert.equal(y2.parentKey, 'y1');
  assert.equal(y2.next, null);
  assert.deepEqual(diff, { createdSteps: ['y2'], modifiedSteps: ['y1'], deletedSteps: [] });
});

test('appendToBranch wires the entry for an empty branch', () => {
  const { templates, diff } = appendToBranch(branched(), 'no', { id: 'n1', type: 'sms', name: 'No step 1', attributes: {} });
  const no = templates.find((t) => t.id === 'no'), n1 = templates.find((t) => t.id === 'n1');
  assert.equal(no.next, 'n1');             // empty branch-entry now points to the new step
  assert.equal(n1.parent, 'no');
  assert.equal(n1.parentKey, 'no');
  assert.deepEqual(diff, { createdSteps: ['n1'], modifiedSteps: ['no'], deletedSteps: [] });
});

test('deleteStep works inside a branch (deletes the branch first child → empties it)', () => {
  const { templates } = deleteStep(branched(), 'y1');
  assert.equal(templates.find((t) => t.id === 'y1'), undefined);
  assert.equal(templates.find((t) => t.id === 'yes').next, null);   // yes branch is now empty
});

test('moveStep reorders within the root trunk', () => {
  // chain s1->s2->s3; move s3 to after s1 → s1->s3->s2
  const { templates, diff } = moveStep(chain(), 's3', 's1');
  const s1 = templates.find((t) => t.id === 's1'), s3 = templates.find((t) => t.id === 's3'), s2 = templates.find((t) => t.id === 's2');
  assert.equal(s1.next, 's3');
  assert.equal(s3.next, 's2');
  assert.equal(s2.next, null);            // s2 is now the tail (its old next s3 moved away)
  assert.equal(diff.createdSteps.length, 0);
  assert.equal(diff.deletedSteps.length, 0);
  assert.ok(diff.modifiedSteps.includes('s3'));
});

test('deleteContainer removes the if_else and all descendants, rewiring the predecessor', () => {
  const { templates, diff } = deleteContainer(branched(), 'cont');
  // container + both branch-entries + the Yes child (y1) all gone
  for (const id of ['cont', 'yes', 'no', 'y1']) assert.equal(templates.find((t) => t.id === id), undefined, `${id} should be removed`);
  assert.equal(templates.find((t) => t.id === 'root1').next, null);   // predecessor rewired
  assert.deepEqual(diff.deletedSteps.sort(), ['cont', 'no', 'y1', 'yes']);
  assert.deepEqual(diff.modifiedSteps, ['root1']);
});

test('moveStep does a cross-scope move (branch step → root trunk)', () => {
  // move y1 (inside the Yes branch) to after root1 (root trunk)
  const { templates } = moveStep(branched(), 'y1', 'root1');
  const y1 = templates.find((t) => t.id === 'y1');
  assert.equal(y1.parent, undefined);          // no longer in a branch scope
  assert.equal(y1.parentKey, 'root1');
  assert.equal(templates.find((t) => t.id === 'root1').next, 'y1');   // now in the trunk
  assert.equal(templates.find((t) => t.id === 'yes').next, null);     // Yes branch now empty
});

test('addBranch inserts a new conditional branch before the else', () => {
  _n = 0;
  const { templates, diff } = addBranch(branched(), 'cont', { name: 'Maybe', conditions: [{ conditionType: 'contact_detail' }] }, seqId);
  const cont = templates.find((t) => t.id === 'cont');
  // next was [yes, no] → now [yes, gen1, no] (new branch before the else)
  assert.deepEqual(cont.next, ['yes', 'gen1', 'no']);
  assert.equal(cont.attributes.branches[1].id, 'gen1');
  assert.equal(cont.attributes.branches[1].name, 'Maybe');
  assert.equal(cont.attributes.branches[1].segments.length, 1);
  const newEntry = templates.find((t) => t.id === 'gen1');
  assert.equal(newEntry.nodeType, 'branch-yes');
  assert.equal(newEntry.parent, 'cont');
  assert.deepEqual(newEntry.sibling.sort(), ['no', 'yes']);
  // existing branch-entries got the new sibling
  assert.ok(templates.find((t) => t.id === 'yes').sibling.includes('gen1'));
  assert.deepEqual(diff.createdSteps, ['gen1']);
});

// addBranch must emit the SAME runtime-correct branch shape as the compiler: a non-empty
// branch-yes `attributes`, a segment with a generated __segmentId, and fully-enriched
// conditions (not the bare authored tuple). An empty attributes / bare condition made the
// edited step uneditable in the builder and mis-shaped at runtime.
test('addBranch emits enriched conditions + non-empty branch-yes attributes', () => {
  _n = 0;
  const { templates } = addBranch(branched(), 'cont',
    { name: 'Maybe', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'fld', conditionOperator: 'contain', conditionValue: 'x' }] }, seqId);
  const cont = templates.find((t) => t.id === 'cont');
  const seg = cont.attributes.branches[1].segments[0];
  assert.equal(typeof seg.__segmentId, 'string');
  assert.ok(seg.__segmentId.length > 0);
  const cond = seg.conditions[0];
  assert.equal(typeof cond.__conditionId, 'string');
  assert.ok(cond.__conditionId.length > 0);
  assert.equal(cond.ifElseNodeId, '');
  assert.equal(cond.isWait, false);
  assert.equal(cond.__customFieldType__, 'standard');
  assert.ok(Array.isArray(cond.nestedDropdownTypes) && cond.nestedDropdownTypes.length > 0);
  assert.ok(Array.isArray(cond.allowIsOperatorTypes) && cond.allowIsOperatorTypes.length > 0);
  const newEntry = templates.find((t) => t.id === 'gen1');
  assert.deepEqual(newEntry.attributes, { if: false, conditionName: 'Condition', operator: 'and', branches: [] });
  assert.equal(newEntry.cat, 'conditions');
});

// --- dangling parentKey (finding 2026-07-17f #4/#12) ---------------------------------

// A chain with a hand-injected dangling parentKey: s3 points at 'ghost' (not in the graph).
const withDangling = () => [
  { id: 's1', type: 'add_contact_tag', name: 'A', next: 's2', parentKey: null, order: 0, attributes: {} },
  { id: 's2', type: 'sms', name: 'B', next: 's3', parentKey: 's1', order: 1, attributes: {} },
  { id: 's3', type: 'add_contact_tag', name: 'C', next: null, parentKey: 'ghost', order: 2, attributes: {} },
];

test('danglingParentKeys detects a parentKey pointing at a missing step', () => {
  const bad = danglingParentKeys(withDangling());
  assert.equal(bad.length, 1);
  assert.deepEqual(bad[0], { id: 's3', name: 'C', parentKey: 'ghost' });
  assert.equal(danglingParentKeys(chain()).length, 0); // a clean chain has none
});

test('repairParentKeys re-points a dangling parentKey at its true inbound source', () => {
  const { templates, diff } = repairParentKeys(withDangling());
  assert.equal(templates.find((t) => t.id === 's3').parentKey, 's2'); // s2.next === s3
  assert.deepEqual(diff, { createdSteps: [], modifiedSteps: ['s3'], deletedSteps: [] });
  assert.equal(danglingParentKeys(templates).length, 0);
});

test('repairParentKeys nulls an orphan with no inbound edge and flags ambiguous ones', () => {
  // orphan with zero inbound → head → null
  const zero = [{ id: 'x', type: 'sms', name: 'X', next: null, parentKey: 'ghost', order: 0, attributes: {} }];
  const r0 = repairParentKeys(zero);
  assert.equal(r0.templates[0].parentKey, null);
  // orphan with two inbound edges → ambiguous, left untouched
  const two = [
    { id: 'a', type: 'sms', name: 'A', next: 'z', parentKey: null, order: 0, attributes: {} },
    { id: 'b', type: 'sms', name: 'B', next: 'z', parentKey: null, order: 1, attributes: {} },
    { id: 'z', type: 'sms', name: 'Z', next: null, parentKey: 'ghost', order: 2, attributes: {} },
  ];
  const r2 = repairParentKeys(two);
  assert.equal(r2.templates.find((t) => t.id === 'z').parentKey, 'ghost'); // untouched
  assert.equal(r2.ambiguous.length, 1);
  assert.equal(r2.ambiguous[0].id, 'z');
});

test('editCommitBody fails closed on a dangling parentKey among touched steps', () => {
  const fresh = { status: 'draft', version: 1, workflowData: { templates: withDangling() } };
  // s3 is dangling and is claimed as modified → must throw
  assert.throws(
    () => editCommitBody(fresh, withDangling(), { createdSteps: [], modifiedSteps: ['s3'], deletedSteps: [] }, 'uid'),
    (err) => err.code === 'DANGLING_PARENTKEY',
  );
  // pre-existing residue on an UNtouched step does not block an unrelated edit
  assert.doesNotThrow(
    () => editCommitBody(fresh, withDangling(), { createdSteps: [], modifiedSteps: ['s1'], deletedSteps: [] }, 'uid'),
  );
  // explicit override commits anyway
  assert.doesNotThrow(
    () => editCommitBody(fresh, withDangling(), { createdSteps: [], modifiedSteps: ['s3'], deletedSteps: [] }, 'uid', { allowDanglingParentKeys: true }),
  );
});

// A chain closed into a cycle by its own goto: g -> s1 -> s2 -> g. Mirrors withDangling()'s
// role for DANGLING_PARENTKEY — the fixture for GOTO_LOOP (edit.mjs ~889, goto-loops.mjs).
const withGotoLoop = () => [
  { id: 's1', type: 'sms', name: 'First', next: 's2', parentKey: null, order: 0, attributes: {} },
  { id: 's2', type: 'email', name: 'Second', next: 'g', parentKey: 's1', order: 1, attributes: {} },
  { id: 'g', type: 'goto', name: 'Back to first', parentKey: 's2', order: 2, attributes: { targetNodeId: 's1', type: 'goto' } },
];

test('editCommitBody fails closed on a goto loop among touched steps, has an allowGotoLoops hatch, and does not brick an edit that never touched the loop', () => {
  const fresh = { status: 'draft', version: 1, workflowData: { templates: withGotoLoop() } };
  // (a) the edit modified the goto itself (e.g. renamed it) — the loop it still closes must throw
  assert.throws(
    () => editCommitBody(fresh, withGotoLoop(), { createdSteps: [], modifiedSteps: ['g'], deletedSteps: [] }, 'uid'),
    (err) => err.code === 'GOTO_LOOP' && /allowGotoLoops:true/.test(err.message),
  );
  // (b) opts.allowGotoLoops:true lets that same edit commit anyway
  assert.doesNotThrow(
    () => editCommitBody(fresh, withGotoLoop(), { createdSteps: [], modifiedSteps: ['g'], deletedSteps: [] }, 'uid', { allowGotoLoops: true }),
  );
  // (c) the most valuable case: a PRE-EXISTING loop on a step this edit did NOT touch must not
  // brick an unrelated edit — the same scoping that protects DANGLING_PARENTKEY and every
  // sibling hatch here. A legacy workflow harvested with a loop nobody is editing must stay
  // editable elsewhere.
  assert.doesNotThrow(
    () => editCommitBody(fresh, withGotoLoop(), { createdSteps: [], modifiedSteps: ['s1'], deletedSteps: [] }, 'uid'),
  );
});

test('a repairParentKeys op commits cleanly through editCommitBody', async () => {
  const { applyOps } = await import('./edit-driver.mjs');
  const { templates, diff } = applyOps(withDangling(), [{ op: 'repairParentKeys' }], { ctx: {}, idGen: () => 'x' });
  assert.equal(danglingParentKeys(templates).length, 0);
  const fresh = { status: 'draft', version: 1, workflowData: { templates } };
  assert.doesNotThrow(() => editCommitBody(fresh, templates, diff, 'uid'));
});

test('every op refuses an unknown stepId/anchor instead of returning a clean empty diff', async () => {
  const {
    deleteStep, insertAfter, modifyStep, insertBefore, insertSubgraphBefore, insertSubgraphAfter,
    appendSubgraphToBranch, appendToBranch, moveStep, addBranch, deleteContainer, retypeStep, setStepDisabled,
  } = await import('./edit.mjs');
  const templates = [{ id: 'real', type: 'sms', name: 'Text', order: 0, attributes: {} }];
  const newStep = { id: 'new', type: 'email', name: 'Mail', attributes: {} };
  const sub = { entry: newStep, templates: [newStep] };

  assert.throws(() => deleteStep(templates, 'ghost'), /deleteStep: no step with id 'ghost'/);
  assert.throws(() => insertAfter(templates, newStep, 'ghost'), /insertAfter: no step with id 'ghost'/);
  assert.throws(() => modifyStep(templates, 'ghost', { a: 1 }), /modifyStep: no step with id 'ghost'/);
  assert.throws(() => insertBefore(templates, newStep, 'ghost'), /insertBefore: no step with id 'ghost'/);
  assert.throws(() => insertSubgraphBefore(templates, sub, 'ghost', null), /insertSubgraphBefore: no step with id 'ghost'/);
  // the eight that still returned emptyDiff() on a ghost anchor at 0.37.1 (T2-5)
  assert.throws(() => insertSubgraphAfter(templates, sub, 'ghost', null), /insertAfter: no step with id 'ghost'/);
  assert.throws(() => appendSubgraphToBranch(templates, 'ghost', sub), /appendToBranch: no step with id 'ghost'/);
  assert.throws(() => appendToBranch(templates, 'ghost', newStep), /appendToBranch: no step with id 'ghost'/);
  assert.throws(() => moveStep(templates, 'ghost', 'real'), /moveStep: no step with id 'ghost'/);
  assert.throws(() => moveStep(templates, 'real', 'ghost'), /moveStep: no step with id 'ghost'/);
  assert.throws(() => addBranch(templates, 'ghost', { name: 'B' }, () => 'x'), /addBranch: no step with id 'ghost'/);
  assert.throws(() => addBranch(templates, 'real', { name: 'B' }, () => 'x'), /addBranch: 'Text' is not an if\/else container/);
  assert.throws(() => deleteContainer(templates, 'ghost'), /deleteContainer: no step with id 'ghost'/);
  assert.throws(() => retypeStep(templates, 'ghost', newStep), /retypeStep: no step with id 'ghost'/);
  assert.throws(() => setStepDisabled(templates, 'ghost', true), /setStepDisabled: no step with id 'ghost'/);
});

test('a truncated stepId is refused rather than silently ignored', async () => {
  const { modifyStep } = await import('./edit.mjs');
  const templates = [{ id: '00000000-0000-4000-8000-0000000000e1', type: 'sms', name: 'Text' }];
  assert.throws(() => modifyStep(templates, '00000000', { body: 'hi' }),
    /modifyStep: no step with id '00000000'/);
});

test('a real stepId still works exactly as before', async () => {
  const { modifyStep } = await import('./edit.mjs');
  const templates = [{ id: 'real', type: 'sms', name: 'Text', attributes: { body: 'old' } }];
  const { templates: out, diff } = modifyStep(templates, 'real', { body: 'new' });
  assert.equal(out[0].attributes.body, 'new');
  assert.deepEqual(diff.modifiedSteps, ['real']);
});

// F5-34: the runtime enters at templates[0], not at the parentKey-less step. A root APPENDED to
// the end of the array never executes, and the builder draws it as the head the whole time.
test('a commit whose entry step is not templates[0] is refused', () => {
  const stored = [
    { id: 'a', type: 'add_contact_tag', name: 'Head', next: null, parentKey: null, order: 0, attributes: { tags: ['x'] } },
  ];
  const fresh = { status: 'draft', version: 1, workflowData: { templates: stored } };
  // a root appended AFTER its successor — wired right, ordered wrong
  const bad = [
    { id: 'b', type: 'sms', name: 'Text', next: null, parentKey: 'a2', order: 1, attributes: { body: 'hi' } },
    { id: 'a2', type: 'remove_from_workflow', name: 'Remove', next: 'b', parentKey: null, order: 0, attributes: {} },
  ];
  const diff = { createdSteps: ['a2', 'b'], modifiedSteps: [], deletedSteps: ['a'] };
  assert.throws(() => editCommitBody(fresh, bad, diff, 'uid', { assumeAssociated: true }),
    (e) => e.code === 'ENTRY_NOT_FIRST' && /index 1/.test(e.message));
  assert.doesNotThrow(() => editCommitBody(fresh, bad, diff, 'uid', { assumeAssociated: true, allowEntryNotFirst: true }));
});

test('the same document with the entry FIRST commits cleanly', () => {
  const stored = [{ id: 'a', type: 'add_contact_tag', name: 'Head', next: null, parentKey: null, order: 0, attributes: { tags: ['x'] } }];
  const fresh = { status: 'draft', version: 1, workflowData: { templates: stored } };
  const good = [
    { id: 'a2', type: 'remove_from_workflow', name: 'Remove', next: 'b', parentKey: null, order: 0, attributes: {} },
    { id: 'b', type: 'sms', name: 'Text', next: null, parentKey: 'a2', order: 1, attributes: { body: 'hi' } },
  ];
  assert.doesNotThrow(() => editCommitBody(fresh, good, { createdSteps: ['a2', 'b'], modifiedSteps: [], deletedSteps: ['a'] }, 'uid', { assumeAssociated: true }));
});

// R-57 (GROM Sandbox, 2026-09-02). Inserting a step near an EXISTING opportunity step that the
// BUILDER saved aborted the whole edit with "carries name key(s) [pipeline, stage]". The builder
// writes `pipeline: null` / `stage: null` on its own update steps, so testing key PRESENCE flags a
// step that leaks no name at all. lints/opportunity.mjs already learned this (isLeakedName wants a
// non-empty string); the commit guard had not, so the two disagreed about the same shape.
test('editCommitBody: a builder-written null pipeline/stage is not a leaked name', () => {
  const templates = [
    { id: 's1', type: 'add_contact_tag', name: 'A', next: 's2', parentKey: null, order: 0, attributes: {} },
    {
      id: 's2',
      type: 'internal_update_opportunity',
      name: 'Move the card back',
      next: null,
      parentKey: 's1',
      order: 1,
      // Exactly what the UI stores: the ids that do the work, plus null name keys beside them.
      attributes: {
        pipeline: null,
        stage: null,
        __customInputFields__: [
          { filterField: 'pipelineId', value: 'PPPPPPPPPPPPPPPPPPPP' },
          { filterField: 'pipelineStageId', value: 'SSSSSSSSSSSSSSSSSSSS' },
        ],
      },
    },
  ];
  const diff = { createdSteps: [], modifiedSteps: ['s2'], deletedSteps: [] };
  assert.doesNotThrow(() => editCommitBody({ version: 1 }, templates, diff, 'uid'));
});

test('editCommitBody: a REAL leaked name still fails closed, and names the offending step id', () => {
  const templates = [
    {
      id: 'sDup',
      type: 'internal_update_opportunity',
      name: 'Move the card back',
      next: null,
      parentKey: null,
      order: 0,
      attributes: { pipeline: 'Main', stage: null, __customInputFields__: [] },
    },
  ];
  const diff = { createdSteps: [], modifiedSteps: ['sDup'], deletedSteps: [] };
  assert.throws(
    () => editCommitBody({ version: 1 }, templates, diff, 'uid'),
    (e) => e.code === 'UNRESOLVED_NAME'
      // R-57 lost three attempts to a message that named the step by DISPLAY NAME while two steps
      // shared one. The id is the only handle that disambiguates.
      && e.message.includes('sDup')
      && /\[pipeline\]/.test(e.message)
      && !/stage/.test(e.message.split('carries name key')[1].split(']')[0])
      // and it must say how to clear it on a UI-stored step: the names in a change of this step
      && /"op":"modifyStep","stepId":"sDup","attrPatch":\{"pipeline":"…","stage":"…"\}/.test(e.message),
  );
});

// ── D-15 / D-64 (backlog 12): moveStep must move the parentKey back-pointers with the edges ──
// GHL's save validator refuses a document whose `next` and `parentKey` disagree
// (INVALID_STRUCTURE), so a reorder that re-linked `next` only never committed — the preview
// looked clean and nothing landed. Every reorder on the rails was done as deleteStep +
// insertBefore instead.
const parentKeysConsistent = (templates) => {
  for (const t of templates) {
    const pred = templates.find((p) => p.next === t.id);
    if (pred && t.parentKey !== pred.id) return `'${t.id}' parentKey=${t.parentKey} but predecessor is '${pred.id}'`;
  }
  return null;
};

test('moveStep backward (s3 after s1) keeps every parentKey consistent with its predecessor', () => {
  const { templates } = moveStep(chain(), 's3', 's1');
  const byId = Object.fromEntries(templates.map((t) => [t.id, t]));
  assert.equal(byId.s3.parentKey, 's1');
  assert.equal(byId.s2.parentKey, 's3', 'the step that used to follow the anchor now follows the moved step');
  assert.equal(parentKeysConsistent(templates), null);
});

test('moveStep forward onto its own successor (s2 after s3) re-parents the anchor onto the old predecessor', () => {
  const { templates } = moveStep(chain(), 's2', 's3');
  const byId = Object.fromEntries(templates.map((t) => [t.id, t]));
  assert.equal(byId.s1.next, 's3');
  assert.equal(byId.s3.parentKey, 's1');
  assert.equal(byId.s3.next, 's2');
  assert.equal(byId.s2.parentKey, 's3');
  assert.equal(byId.s2.next, null);
  assert.equal(parentKeysConsistent(templates), null);
});

test('moveStep refuses to move the entry step, naming insertBefore', () => {
  assert.throws(() => moveStep(chain(), 's1', 's2'), /entry step.*insertBefore/s);
});

// ── Deposit S17 negatives (backlog 18): addBranch on an AI SPLITTER ─────────────────────────
const splitter = () => [
  { id: 'sp', type: 'conversationai_ai_splitter', name: 'Route', cat: 'multi-path', order: 0, parentKey: null, next: ['t0', 't1'],
    attributes: { description: 'route', type: 'conversationai_ai_splitter', cat: 'multi-path', convertToMultipath: true, __customInputs__: {},
      transitions: [
        { id: 't0', name: 'No condition met', fields: {}, meta: { __branchKey__: 'k0' }, conditionType: 'pre-defined' },
        { id: 't1', name: 'Wanting to book', fields: {}, meta: {}, conditionType: 'user-defined' } ] } },
  { id: 't0', type: 'transition', name: 'No condition met', cat: 'transition', parentKey: 'sp', parent: 'sp', order: 0, attributes: {}, next: null },
  { id: 't1', type: 'transition', name: 'Wanting to book', cat: 'transition', parentKey: 'sp', parent: 'sp', order: 1, attributes: {}, next: null },
];

test('addBranch on a conversationai_ai_splitter appends a user-defined transition row + node, last, with the compiler\'s shape', () => {
  _n = 0;
  const { templates, diff } = addBranch(splitter(), 'sp', { name: 'Just asking if confirmed' }, seqId);
  const sp = templates.find((t) => t.id === 'sp');
  assert.deepEqual(sp.next, ['t0', 't1', 'gen1']);
  assert.deepEqual(sp.attributes.transitions[2], { id: 'gen1', name: 'Just asking if confirmed', fields: {}, meta: {}, conditionType: 'user-defined' });
  const entry = templates.find((t) => t.id === 'gen1');
  assert.deepEqual(entry, { id: 'gen1', type: 'transition', name: 'Just asking if confirmed', cat: 'transition', parentKey: 'sp', parent: 'sp', order: 2, attributes: {}, next: null });
  assert.deepEqual(diff, { createdSteps: ['gen1'], modifiedSteps: ['sp'], deletedSteps: [] });
  // conditions are not part of a splitter branch — refused, not silently stored
  assert.throws(() => addBranch(splitter(), 'sp', { name: 'X', conditions: [{ a: 1 }] }, seqId), /carry no conditions/);
  assert.throws(() => addBranch(splitter(), 'sp', { name: '' }, seqId), /needs a 'name'/);
});

import { applyOps as applyOpsDriver } from './edit-driver.mjs';
import { loadCatalog as loadCatalogForSplitter } from './catalog.mjs';
import { makeSeededIdGen as seededIdGenForSplitter } from './idgen.mjs';
test('the new splitter branch is reachable by name for appendToBranch, and addSplitterBranch is accepted as the op name', () => {
  const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: seededIdGenForSplitter('sc'), catalog: loadCatalogForSplitter(), warn: () => {} });
  const makeSeededIdGen = seededIdGenForSplitter;
  const applyOps = applyOpsDriver;
  const { templates } = applyOps(splitter(), [
    { op: 'addSplitterBranch', containerId: 'sp', name: 'Wants more info' },
    { op: 'appendToBranch', containerId: 'sp', branch: 'Wants more info', step: { kind: 'action', type: 'add_notes', name: 'Note', attributes: { html: 'asked' } } },
  ], { ctx: ctx(), idGen: makeSeededIdGen('sb') });
  const sp = templates.find((t) => t.id === 'sp');
  const newId = sp.next[2];
  const entry = templates.find((t) => t.id === newId);
  assert.equal(entry.type, 'transition');
  const note = templates.find((t) => t.type === 'add_notes');
  assert.equal(entry.next, note.id);
  assert.equal(note.parentKey, newId);
});

// ── Backlog 5: replaceInAttributes already reaches NESTED paths — pinned so it stays so ──────
test('replaceInAttributes reaches __customInputFields__[].value and branches[].segments[].conditions[].conditionValue', () => {
  const stored = [
    { id: 'o', type: 'internal_update_opportunity', name: 'Move', attributes: { __customInputFields__: [{ filterField: 'pipelineStageId', value: 'OLDSTAGE' }] } },
    { id: 'c', type: 'if_else', name: 'Branch', attributes: { branches: [{ id: 'b', segments: [{ conditions: [{ conditionSubType: 'x', conditionValue: 'OLDSTAGE' }] }] }] } },
  ];
  const r1 = edit.replaceInAttributes(stored, { path: '__customInputFields__[].value', find: 'OLDSTAGE', replace: 'NEWSTAGE' });
  assert.equal(r1.templates[0].attributes.__customInputFields__[0].value, 'NEWSTAGE');
  assert.equal(r1.replaced, 1);
  const r2 = edit.replaceInAttributes(stored, { path: 'branches[].segments[].conditions[].conditionValue', find: 'OLDSTAGE', replace: 'NEWSTAGE' });
  assert.equal(r2.templates[1].attributes.branches[0].segments[0].conditions[0].conditionValue, 'NEWSTAGE');
  assert.deepEqual(r2.diff.modifiedSteps, ['c']);
});


// ── an ARRAY OF SCALARS, and the crash that guarded it ───────────────────────────────────────
// Reported live 2026-09-15 while re-pointing 22 workflows after a cross-account snapshot load.
// assign_user.user_list is UserId[] — a bare string array — and a snapshot NEVER remaps user ids,
// because users are not an asset category. So a foreign user id in user_list is guaranteed on every
// load, and replaceInAttributes was the one op that could not reach it: user_list, user_list[],
// userId, assignTo, users[], selectedUsers[] all matched 0 while the preflight was simultaneously
// naming that exact step as holding a foreign user.
test('replaceInAttributes reaches an array of SCALARS, not just arrays of objects', () => {
  const stored = [{ id: 's1', type: 'assign_user', attributes: { user_list: ['OLDUSER', 'KEEPUSER'] } }];
  const r = edit.replaceInAttributes(stored, { path: 'user_list[]', find: 'OLDUSER', replace: 'NEWUSER' });
  assert.equal(r.replaced, 1, 'one element replaced');
  assert.deepEqual(r.templates[0].attributes.user_list, ['NEWUSER', 'KEEPUSER'],
    'the matching element is replaced and the others are untouched');
});

test('a path that addresses nothing REFUSES, it does not crash', () => {
  // `path: 'user_list[]'` inside a multi-op call returned ENGINE_ABORT
  // "Cannot read properties of undefined (reading 'endsWith')" and took the whole batch with it.
  // An unguarded destructure of an empty segment list is not a validation error, it is a crash,
  // and a crash in one op must never abort the others.
  const stored = [{ id: 's1', type: 'assign_user', attributes: { user_list: ['A'] } }];
  // A MISSING path is a refusal with a message, and that is correct — asserting it does not throw
  // would have removed a good validation error. The distinction being pinned here is that a
  // refusal NAMES the problem, while a crash does not.
  assert.throws(() => edit.replaceInAttributes(stored, { path: '', find: 'A', replace: 'B' }),
    /needs a path/, 'a missing path is refused BY NAME');
  // A path that is present but addresses nothing must return a no-op, not an ENGINE_ABORT.
  const r = edit.replaceInAttributes(stored, { path: '[]', find: 'A', replace: 'B' });
  assert.equal(r.replaced, 0, 'a path that matches nothing replaces nothing');
  assert.deepEqual(r.templates[0].attributes.user_list, ['A'], 'and changes nothing');
});

test('an array of objects still works — the scalar case must not regress it', () => {
  const stored = [{ id: 's1', type: 'x', attributes: { rows: [{ value: 'OLD' }, { value: 'KEEP' }] } }];
  const r = edit.replaceInAttributes(stored, { path: 'rows[].value', find: 'OLD', replace: 'NEW' });
  assert.equal(r.replaced, 1);
  assert.equal(r.templates[0].attributes.rows[0].value, 'NEW');
  assert.equal(r.templates[0].attributes.rows[1].value, 'KEEP');
});
