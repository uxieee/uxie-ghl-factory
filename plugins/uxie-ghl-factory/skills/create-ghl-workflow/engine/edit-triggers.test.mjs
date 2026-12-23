import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as editDriver from './edit-driver.mjs';
import { partitionOps, planTriggerOps, resolveTrigger, applyOps, externalRefsOf } from './edit-driver.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const ctx = () => ({ loc: 'LOC', cid: undefined, uid: 'UID', companyAge: 0, idGen: makeSeededIdGen('t'), catalog: loadCatalog() });
const WID = 'wid-1';

// the live GET /workflow/{loc}/trigger?workflowId= shape
const existing = () => [
  { id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: true, conditions: [] },
  { id: 'tr2', _id: 'tr2', type: 'contact_changed', name: 'Changed', active: true, conditions: [] },
];

const plan1 = (op, ex = existing(), workflowStatus) => planTriggerOps([op], { ctx: ctx(), wid: WID, uid: 'UID', existing: ex, workflowStatus })[0];

test('partitionOps splits trigger ops from step ops, preserving order within each', () => {
  const { stepOps, triggerOps } = partitionOps([
    { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'A' } },
    { op: 'deleteStep', stepId: 's1' },
    { op: 'deleteTrigger', triggerId: 'tr1' },
    { op: 'modifyStep', stepId: 's2' },
  ]);
  assert.deepEqual(stepOps.map((o) => o.op), ['deleteStep', 'modifyStep']);
  assert.deepEqual(triggerOps.map((o) => o.op), ['addTrigger', 'deleteTrigger']);
});

test('applyOps rejects a trigger op that was not partitioned out (clear message, not "unknown op")', () => {
  assert.throws(() => applyOps([], [{ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'A' } }],
    { ctx: ctx(), idGen: makeSeededIdGen('z') }), /TRIGGER op.*separate document/s);
});

test('addTrigger posts the FULL corpus-traced envelope, not a lean body', () => {
  const r = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'VIP', filters: [{ field: 'tagsAdded', value: 'vip' }] } });
  assert.equal(r.method, 'POST');
  assert.equal(r.path, '/workflow/LOC/trigger');
  const b = r.body;
  assert.equal(b.workflowId, WID);              // camelCase at root — snake_case silently no-ops
  assert.equal(b.status, 'draft');
  assert.deepEqual(b.schedule_config, {});
  assert.equal(b.masterType, 'highlevel');
  assert.equal(b.type, 'contact_tag');
  assert.equal(b.name, 'VIP');
  assert.deepEqual(b.actions, [{ workflow_id: WID, type: 'add_to_workflow' }]);  // snake_case here
  assert.equal(b.active, true);
  assert.equal(b.triggersChanged, true);
  assert.equal(b.location_id, 'LOC');
  assert.equal(b.company_age, 0);
});

test('addTrigger: a contact_tag value stays a plain STRING (array = dispatcher never subscribes)', () => {
  // the exact inert-trigger bug class: expandFilter must unwrap a single-element array
  const scalar = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'V', filters: [{ field: 'tagsAdded', value: 'vip' }] } });
  const wrapped = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'V', filters: [{ field: 'tagsAdded', value: ['vip'] }] } });
  assert.equal(scalar.body.conditions[0].value, 'vip');
  assert.equal(wrapped.body.conditions[0].value, 'vip', 'a single-element array must be unwrapped on the edit path too');
  assert.equal(Array.isArray(wrapped.body.conditions[0].value), false);
});

// A trigger's `active` is a read-only projection of its OWN `status` field
// ("draft"|"published") — `active === (status !== "draft")`. On POST, `status` follows the
// TARGET WORKFLOW's publish state: "published" lands the trigger active immediately; "draft"
// keeps draft-first true — a trigger added to a still-draft workflow stays inactive until the
// workflow itself is published. planTriggerOps cannot see the workflow document, so callers
// (mcp-internal/core/tools.mjs's edit_workflow, scripts/edit.mjs) pass it in as
// `workflowStatus`.
test('addTrigger sends status:"published" when the target workflow is already published — this is what activates it immediately, no publish cycle needed', () => {
  const r = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'VIP', filters: [] } }, existing(), 'published');
  assert.equal(r.body.status, 'published');
});

test('addTrigger sends status:"draft" when the target workflow is a draft — draft-first: stays inactive until the workflow itself publishes', () => {
  const r = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'VIP', filters: [] } }, existing(), 'draft');
  assert.equal(r.body.status, 'draft');
});

test('addTrigger defaults to status:"draft" when workflowStatus is not passed at all — the safe default for a caller not yet updated', () => {
  const r = plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'VIP', filters: [] } });
  assert.equal(r.body.status, 'draft');
});

test('deleteTrigger issues the DELETE with the required userId query param', () => {
  const r = plan1({ op: 'deleteTrigger', triggerId: 'tr1' });
  assert.equal(r.method, 'DELETE');
  assert.equal(r.path, '/workflow/LOC/trigger/tr1?userId=UID');
});

test('deleteTrigger resolves a name matcher instead of a raw id', () => {
  assert.equal(plan1({ op: 'deleteTrigger', name: 'VIP added' }).path, '/workflow/LOC/trigger/tr1?userId=UID');
});

// buildTrigger runs its own goto-target check (compiler.mjs) and never saw the stored
// trigger's targetActionId here — it wasn't in the object passed in, only spliced onto the
// PUT body afterward by spread order (`{ ...t, ...merged }`). That made the check warn
// TRIGGER_TARGET on every modify of a goto trigger even though the field itself survived.
test('modifyTrigger on a conv_ai_autonomous_trigger forwards the stored targetActionId — no TRIGGER_TARGET warning, and the target is preserved on purpose', () => {
  const warnings = [];
  const c = { ...ctx(), warn: (w) => warnings.push(w) };
  const ex = [{
    id: 'tr1', _id: 'tr1', type: 'conv_ai_autonomous_trigger', name: 'Custom trigger',
    active: true, conditions: [], targetActionId: 'step-xyz',
  }];
  // A real change (the name), so a PUT is planned: a patch that changes nothing plans a NOOP
  // since the strictness pass (edit-op-strictness.test.mjs) and carries no body at all.
  const r = planTriggerOps(
    [{ op: 'modifyTrigger', triggerId: 'tr1', trigger: { name: 'Custom trigger, renamed', filters: [] } }],
    { ctx: c, wid: WID, uid: 'UID', existing: ex },
  )[0];
  assert.equal(r.body.targetActionId, 'step-xyz',
    'the stored target must be forwarded into the rebuild, not merely survive via spread order');
  assert.ok(!warnings.some((w) => /TRIGGER_TARGET/.test(w)),
    `modifying a goto trigger with a stored target must not warn about a missing one: ${JSON.stringify(warnings)}`);
});

// REVIEW FIX: the object buildTrigger rebuilds from must never carry `target` on the edit
// SUPERSEDED by Plan 2 Task 1. `target` used to be refused outright on the edit path: buildTrigger
// was called with no refMap (there was no IR graph here, only the live roster), so ANY `target`
// hit its `if (!targetActionId) throw REF_DANGLING` branch whether or not the ref was valid, and
// the message coached the caller to keep retrying refs that could never resolve. The edit path now
// HAS a reference universe — the live step roster in ctx.externalRefs — so `target` resolves, and
// only a genuinely unresolvable one is refused. That refusal is still REF_DANGLING, and it must
// still name the alternative.
test('modifyTrigger refuses an UNRESOLVABLE `target`, naming targetActionId as the alternative', () => {
  const ex = [{
    id: 'tr1', _id: 'tr1', type: 'conv_ai_autonomous_trigger', name: 'Custom trigger',
    active: true, conditions: [], targetActionId: 'step-xyz',
  }];
  assert.throws(
    () => planTriggerOps(
      [{ op: 'modifyTrigger', triggerId: 'tr1', trigger: { target: 'some-ref', filters: [] } }],
      { ctx: { ...ctx(), externalRefs: externalRefsOf([{ id: 'step-xyz', name: 'Real step' }]) },
        wid: WID, uid: 'UID', existing: ex },
    ),
    (e) => e.code === 'REF_DANGLING' && /some-ref/.test(e.message),
  );
});

test('modifyTrigger can change targetActionId directly via the op (a real step id, not a ref)', () => {
  const ex = [{
    id: 'tr1', _id: 'tr1', type: 'conv_ai_autonomous_trigger', name: 'Custom trigger',
    active: true, conditions: [], targetActionId: 'step-old',
  }];
  const r = planTriggerOps(
    [{ op: 'modifyTrigger', triggerId: 'tr1', trigger: { targetActionId: 'step-new', filters: [] } }],
    { ctx: ctx(), wid: WID, uid: 'UID', existing: ex },
  )[0];
  assert.equal(r.body.targetActionId, 'step-new',
    'an author-supplied targetActionId must override the stored one');
});

test('modifyTrigger PUTs the full merged object and keeps the server id', () => {
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { filters: [{ field: 'tagsAdded', value: 'gold' }] } });
  assert.equal(r.method, 'PUT');
  assert.equal(r.path, '/workflow/LOC/trigger/tr1');
  assert.equal(r.body.id, 'tr1');
  assert.equal(r.body._id, 'tr1');
  assert.equal(r.body.type, 'contact_tag');     // unspecified fields carry over from the live trigger
  assert.equal(r.body.name, 'VIP added');
  assert.equal(r.body.conditions[0].value, 'gold');
  assert.equal(r.body.workflowId, WID);
});

// BUG (live, client-affecting — fixed 2026-08-28): modifyTrigger rebuilds its PUT body through
// buildTrigger, which hardcodes `status: 'draft'` (correct ONLY on the fresh-workflow BUILD
// path — see compiler.mjs). Left in place, that 'draft' rode every modifyTrigger PUT and
// DEACTIVATED the trigger being edited on a published workflow — the long-standing "modifyTrigger
// flips active to FALSE" observation from 17 Aug, finally explained by the mechanism measured
// 2026-08-28: `active` is a read-only projection of the trigger's own `status` field
// (`active === (status !== 'draft')`), and a bare PUT with no explicit intent must send NO
// `status` key at all — absent is proven to leave it unchanged. This is the regression test.
test('modifyTrigger on a published trigger sends NO status key for a pure content edit — it must never carry buildTrigger\'s hardcoded draft status', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: true, conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { filters: [{ field: 'tagsAdded', value: 'gold' }] } }, ex);
  assert.equal('status' in r.body, false,
    'a content-only modifyTrigger must never leak buildTrigger\'s hardcoded draft status onto the PUT — that is what deactivated a live, published trigger on every edit');
});

// Task 9 (workflow save-correctness): modifyTrigger used to hard-code `active: op.trigger?.active
// ?? true` — so editing anything else about a trigger GHL's own API had landed OFF (every
// API-created trigger, per addTrigger's doc comment above) silently switched it back ON. There is
// a standing project rule against enabling anything found off. The fix preserves the STORED
// active flag when the caller doesn't mention it at all. This test and 'defaults to OFF, not
// ON' below also now pin the third/fourth translate cases below: an ABSENT `active` never
// provokes a status write, only a genuine attempted CHANGE does.
test('modifyTrigger preserves a stored INACTIVE trigger — it must never force-activate a trigger the caller did not ask to touch', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: false, conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { filters: [{ field: 'tagsAdded', value: 'gold' }] } }, ex);
  assert.equal(r.body.active, false, 'a trigger found OFF must stay OFF unless the caller explicitly asks to activate it');
});

// A genuine attempted `active` CHANGE is translated into the corresponding `status` write —
// see edit-driver.mjs's translateActiveToStatus for the mechanism.
test('modifyTrigger translates active:false→true (a genuine change) into status:"published"', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: false, conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { active: true, filters: [] } }, ex);
  assert.equal(r.body.status, 'published', 'an explicit activation must translate into the field that actually controls it');
});

test('modifyTrigger translates active:true→false (a genuine change) into status:"draft"', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: true, conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { active: false, filters: [] } }, ex);
  assert.equal(r.body.status, 'draft', 'an explicit deactivation must translate into the field that actually controls it');
});

test('modifyTrigger allows an explicit active value that MATCHES the stored trigger — a harmless no-op echo, and sends NO status write for it', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', active: true, conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { active: true, filters: [] } }, ex);
  // Since the strictness pass a patch that changes nothing is planned as a NOOP — no PUT at all,
  // so no status write can ride it. (D-67: a no-op PUT "verified" a write that never happened.)
  assert.equal(r.noop, true, 'echoing the current value back must not be refused — it is simply nothing to send');
  assert.equal(r.method, undefined, 'matching the stored value is not a change — no PUT, hence no status write');
});

test('modifyTrigger on a stored trigger with no active flag at all defaults to OFF, not ON, and sends no status write', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', conditions: [] }];
  // Nothing changes here either (stored conditions [] ≡ filters []), so the plan is a NOOP with no
  // body; the "no status write" promise holds by construction. The default-OFF rule itself is
  // pinned by the `active: true` → status:"published" test below (true !== absent-as-false).
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { filters: [] } }, ex);
  assert.equal(r.noop, true);
  assert.equal(r.method, undefined, 'active being absent everywhere is not a change — no PUT, no status write');
});

// The opposite corner (review round 1): the op REQUESTS active:true while the STORED trigger
// has NO active field at all — not `false`, simply absent. storedActive defaults to false
// (Task 9's rule, same default the test above pins for the no-request case), so true !== false
// IS a genuine change and must still translate to a real status write. This is not the same
// case triggerRequiresPublish's modifyTrigger exclusion covers (tools.mjs) — that exclusion is
// about whether a self-contained modifyTrigger write ever needs a publish, not about whether
// it produces a status write at all.
test('modifyTrigger treats active:true as a genuine change when the stored trigger has NO active field at all (absent defaults to false)', () => {
  const ex = [{ id: 'tr1', _id: 'tr1', type: 'contact_tag', name: 'VIP added', conditions: [] }];
  const r = plan1({ op: 'modifyTrigger', triggerId: 'tr1', trigger: { active: true, filters: [] } }, ex);
  assert.equal(r.body.status, 'published', 'stored active absent must default to false, so requesting active:true is a genuine change');
});

test('resolveTrigger: ambiguity is an error, never a silent pick', () => {
  const dupes = [{ id: 'a', type: 'contact_tag', name: 'Dup' }, { id: 'b', type: 'contact_tag', name: 'Dup' }];
  assert.throws(() => resolveTrigger({ op: 'deleteTrigger', name: 'Dup' }, dupes), /2 triggers match.*explicit triggerId/s);
});

test('resolveTrigger: a miss names what is actually there', () => {
  assert.throws(() => resolveTrigger({ op: 'deleteTrigger', triggerId: 'nope' }, existing()), /no trigger nope/);
  assert.throws(() => resolveTrigger({ op: 'deleteTrigger', name: 'Ghost' }, existing()), /no trigger matching name 'Ghost'/);
  assert.throws(() => resolveTrigger({ op: 'deleteTrigger' }, existing()), /needs a triggerId, or a name\/type/);
});

// HISTORY (do not re-propose either of these):
//   RETIRED 2026-08-27 (Task 9, workflow save-correctness): shouldActivateTriggers /
//   triggerActivationBody implemented a draft→published double full-document PUT, forcing
//   every trigger's `active` onto that PUT's oldTriggers/newTriggers roster. Live-proven
//   INERT — GHL accepts the PUT, bumps the version, and the stored trigger's `active` flag
//   never moves.
//   RETIRED 2026-08-28: what replaced it, planTriggerActivation() (formerly exported from
//   this module), built one PUT /workflow/{loc}/trigger/{triggerId} per inactive trigger,
//   carrying the whole record with active:true. This module used to unit-test that planner
//   directly (only-inactive-gets-a-PUT, whole-record-not-a-patch, all-active-plans-nothing).
//   Measurement (throwaway probes on the designated test sub-account, 2026-08-28, three
//   experiments) proved the write itself was inert: a publish with ZERO trigger writes
//   still activates every trigger sub-second after the publish PUT returns, and a
//   per-trigger PUT with active:false against a published workflow returns 200 with the
//   trigger reading active:true regardless. `active` is a SERVER-MANAGED PROJECTION of the
//   workflow's publish state, not a field this endpoint's body controls in either
//   direction. The planner was removed rather than kept unused — see edit-driver.mjs for
//   the full record. The three unit tests above are replaced by the one below, which pins
//   the new contract: this module offers no per-trigger activation planner at all. The
//   integration-level assertions (publish sends no such write; the post-write verification
//   still fires and fails loudly on an inactive trigger) live in
//   mcp-internal/test/publish-workflow.test.mjs and orchestrate.test.mjs, where the actual
//   publish handlers run.
test('edit-driver exports no per-trigger activation planner — activation is not a write this module offers', () => {
  assert.equal('planTriggerActivation' in editDriver, false,
    'planTriggerActivation was removed 2026-08-28 as a proven-inert write; do not reintroduce it here');
});

// Plan 2 Task 1: `target` on the EDIT path used to be refused outright (TARGET_REF_UNSUPPORTED)
// because buildTrigger had no refMap here. It now resolves against the live step roster the tool
// seeds into ctx.externalRefs, so a caller can point a goto trigger at a step by id or by name.
test('modifyTrigger/addTrigger resolve `target` against the live step roster (id or unique name); unknown throws REF_DANGLING', () => {
  const existing = [{ id: 'tr1', _id: 'tr1', type: 'conv_ai_autonomous_trigger', name: 'Book', conditions: [], active: true, workflow_id: 'WID' }];
  const live = [{ id: 's9', type: 'conversationai_ai_message', name: 'Ask date', attributes: {} }];
  const c = { ...ctx(), externalRefs: externalRefsOf(live) };
  const plan = planTriggerOps([{ op: 'modifyTrigger', triggerId: 'tr1', trigger: { target: 'Ask date' } }], { ctx: c, wid: 'WID', uid: 'U', existing, workflowStatus: 'published' });
  assert.equal(plan[0].body.targetActionId, 's9');
  const add = planTriggerOps([{ op: 'addTrigger', trigger: { type: 'conv_ai_autonomous_trigger', name: 'Cancel', filters: [], target: 's9' } }], { ctx: c, wid: 'WID', uid: 'U', existing, workflowStatus: 'published' });
  assert.equal(add[0].body.targetActionId, 's9');
  assert.throws(() => planTriggerOps([{ op: 'modifyTrigger', triggerId: 'tr1', trigger: { target: 'nope' } }], { ctx: c, wid: 'WID', uid: 'U', existing, workflowStatus: 'published' }),
    (e) => e.code === 'REF_DANGLING');
});

test('addTrigger with active:false is sent as off, also to a published workflow; without it the status of the workflow counts', () => {
  const add = (trigger, status) => plan1({ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'New', ...trigger } }, existing(), status);
  assert.deepEqual([add({ active: false }, 'published').body.status, add({ active: false }, 'published').staysOff], ['draft', true]);
  assert.deepEqual([add({}, 'published').body.status, 'staysOff' in add({}, 'published')], ['published', false]); assert.equal(add({ active: true }, 'draft').body.status, 'draft');
});

test('modifyTrigger with convTriggerBotId alone names another bot, keeps every other row, and is refused beside rows that would lose it', () => {
  const row = (field, value) => ({ operator: '==', field, value, title: '', type: 'input' }), entry = (conditions) => [{ id: 'tr1', _id: 'tr1', type: 'conv_ai_trigger', name: 'Chat', active: false, conditions }];
  const change = (trigger, conditions) => planTriggerOps([{ op: 'modifyTrigger', triggerId: 'tr1', trigger }], { ctx: { ...ctx(), allowFlowTriggerEdit: true }, wid: WID, uid: 'UID', existing: entry(conditions) })[0];
  for (const rows of [[], [row('botId', 'OLD')], [row('other', 'x'), row('botId', 'OLD')]]) { const r = change({ convTriggerBotId: 'NEW' }, rows); assert.equal(r.method, 'PUT', JSON.stringify(r)); assert.deepEqual(r.body.conditions, [...rows.filter((c) => c.field !== 'botId'), row('botId', 'NEW')]); assert.deepEqual(r.requested.conditions, r.body.conditions); assert.equal('status' in r.body, false); }
  assert.equal(change({ convTriggerBotId: 'OLD' }, [row('botId', 'OLD')]).noop, true, 'the same bot: nothing to send');
  assert.throws(() => change({ convTriggerBotId: 'NEW', conditions: [row('other', 'x')] }, []), /holds no botId row, so convTriggerBotId would be lost/);
  assert.deepEqual(change({ convTriggerBotId: 'NEW', conditions: [row('botId', 'NEW')] }, []).body.conditions, [row('botId', 'NEW')]);
});

test('after an edit only what this edit made as on, or was asked to switch on, may be switched on', () => {
  const old = [{ id: 'on', name: 'On', active: true }, { id: 'off', name: 'Off', active: false }], post = (name, status, madeId) => ({ method: 'POST', body: { name, status }, madeId }), put = (triggerId, status) => ({ method: 'PUT', triggerId, body: { ...(status ? { status } : {}) } });
  const is = (t, ...plan) => editDriver.mustBeOn(t, { plan });
  assert.equal(is({ id: 'n', name: 'New' }, post('New', 'published', 'n')), true); assert.equal(is({ id: 'n', name: 'New' }, post('New', 'draft', 'n')), false, 'sent as off');
  assert.equal(is(old[1], put('off', 'published')), true, 'asked for'); assert.equal(is(old[0], put('on', 'draft')), false); assert.equal(is(old[1], put('off', 'published'), put('off', 'draft')), false, 'the last word counts');
  assert.equal(is(old[1], post('New', 'published', 'n')), false, 'it was off before'); assert.equal(is(old[1], put('off')), false, 'only a new name');
  assert.equal(is({ ...old[0], active: false }, post('New', 'published', 'n')), false, 'somebody switched it off meanwhile'); assert.equal(is({ ...old[0], active: false }, put('on')), false, 'the same, and this edit only gave it a name');
  assert.equal(is({ id: 'x', name: 'New' }, post('New', 'published', 'n')), false, 'somebody else added one with the same name, as off'); assert.equal(is({ id: 'x', name: 'New' }, post('New', 'published')), false, 'HighLevel named no id for ours: nobody can say which one it is');
  assert.equal(is({ id: 'x', name: 'New' }, { noop: true, triggerId: 'x', body: { status: 'published' } }), false);
});
