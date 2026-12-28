// Regression suite for the SILENT-failure class: shapes that compiled, published and
// round-tripped "clean" while doing nothing (or the wrong thing) at runtime. Every case
// here was found the hard way on a live account 2026-07-16. The rule these encode:
// the engine must never discard authored intent, and must never emit a structurally
// empty step. When it can't honour what was authored, it FAILS LOUD at compile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { requiresStepIndex, REQUIRES_STEP_INDEX } from './ir.mjs';
import { modifyStep } from './edit.mjs';

const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen('a'), catalog: loadCatalog() });
const tagTrigger = { ref: 't', type: 'contact_tag', name: 'T', filters: [] };
const wf = (graph, triggers = [tagTrigger]) => ({ name: 'WF', triggers, graph });
const build = (graph, triggers) => compile(wf(graph, triggers), ctx());
const templatesOf = (graph, triggers) => build(graph, triggers).autoSaveBody.workflowData.templates;
const throws = (graph, code, triggers) =>
  assert.throws(() => build(graph, triggers), (e) => e.name === 'IRError' && e.code === code,
    `expected IRError ${code}`);

// Some refusals are legitimately reachable through more than one guard — and which one fires
// first is an implementation detail that has already moved once. Assert the REFUSAL, and accept
// any of the guards that own it, rather than pinning the test to the order.
const throwsOneOf = (graph, codes, triggers) =>
  assert.throws(() => build(graph, triggers), (e) => e.name === 'IRError' && codes.includes(e.code),
    `expected IRError one of ${codes.join('/')}`);

// ─── Item 1: find_opportunity authored with kind: (no type:) dropped onFound ──────────
// The compiler gated the container on n.type === 'find_opportunity'; a node authored as
// { kind:'find_opportunity' } fell through to the linear path, so the ENTIRE onFound
// subtree was discarded and the build reported a clean round-trip for a fraction of the IR.
test('kind:find_opportunity is accepted as an alias and keeps its onFound subtree', () => {
  const t = templatesOf([{
    ref: 'f', kind: 'find_opportunity', name: 'F',
    find: { filters: [{ field: 'pipeline_id', value: 'PID' }], sorting: 'latest' },
    onFound: [
      { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['x'] } },
      { ref: 'b', kind: 'action', type: 'add_contact_tag', name: 'B', attributes: { tags: ['y'] } },
    ],
    onNotFound: [{ ref: 'c', kind: 'action', type: 'add_contact_tag', name: 'C', attributes: { tags: ['z'] } }],
  }]);
  const byType = t.map((x) => x.type);
  assert.equal(byType.filter((x) => x === 'find_opportunity').length, 1, 'container emitted');
  assert.equal(byType.filter((x) => x === 'add_contact_tag').length, 3, 'all 3 children survive');
  assert.equal(byType.filter((x) => x === 'transition').length, 2, 'Found/Not-Found transitions');
});

test('lc_merge_contact: the match key counts in both places, and an unknown one or two different ones are refused (bl-1710)', () => {
  const by = (more) => templatesOf([{ ref: 'm', kind: 'action', type: 'lc_merge_contact', name: 'M', ...more, onFound: [], onNotFound: [] }]).find((x) => x.type === 'lc_merge_contact').attributes.match_by;
  assert.deepEqual([by({}), by({ match_by: 'phone_number' }), by({ attributes: { match_by: 'phone_number' } }), by({ match_by: 'email', attributes: { match_by: 'email' } })], ['email', 'phone_number', 'phone_number', 'email']);
  for (const more of [{ match_by: 'phone' }, { attributes: { match_by: 'name' } }, { match_by: 'email', attributes: { match_by: 'phone_number' } }, { attributes: { matchBy: 'phone_number' } }, { attributes: { matchby: 'phone_number' } }]) assert.throws(() => by(more), (e) => e.code === 'MERGE_MATCH_BY', JSON.stringify(more));
});

test('an edit of the merge step has the same rule, and a key that would change nothing is refused (bl-1710)', () => {
  const at = [{ id: 's1', type: 'lc_merge_contact', name: 'M', attributes: { type: 'lc_merge_contact', match_by: 'email', cat: 'multi-path', transitions: [] } }], edit = (attrs, step) => (modifyStep(at, 's1', attrs, step).templates ?? modifyStep(at, 's1', attrs, step)).find((x) => x.id === 's1');
  assert.equal(edit({ match_by: 'phone_number' }).attributes.match_by, 'phone_number'); assert.equal(edit({}, { name: 'N' }).attributes.match_by, 'email');
  for (const [a, b] of [[{ match_by: 'phone' }], [{ matchBy: 'phone_number' }], [{}, { match_by: 'phone_number' }]]) assert.throws(() => edit(a, b), (e) => e.code === 'MERGE_MATCH_BY' || /match_by/.test(e.message), JSON.stringify([a, b]));
});

test('kind:find_contact and kind:lc_merge_contact are accepted as aliases too', () => {
  for (const kind of ['find_contact', 'lc_merge_contact']) {
    const t = templatesOf([{
      ref: 'f', kind, name: 'F',
      // find_contact requires search criteria (enforcement: GHL's own guard; 7/7 real nodes carry
      // fields). Shape copied from the verified-live capture. lc_merge_contact defaults match_by.
      find: { fields: [{"field":"email","value":"{{inboundWebhookRequest.user.email}}","title":"Email","type":"string","date":""}] },
      onFound: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['x'] } }],
      onNotFound: [],
    }]);
    assert.equal(t.filter((x) => x.type === kind).length, 1, `${kind} container emitted`);
    assert.equal(t.filter((x) => x.type === 'add_contact_tag').length, 1, `${kind} child survives`);
  }
});

// ─── Cross-cutting A: every authored node must reach the built payload ───────────────
// The backstop that would have caught item 1 on its own. Round-trip verification only
// proved that what was SENT came back — never that what was AUTHORED was sent.
test('compile reports the authored node count alongside the compiled count', () => {
  const built = build([
    { ref: 'f', kind: 'find_opportunity', name: 'F', find: { matchAny: true }, onFound: [
      { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['x'] } }], onNotFound: [] },
  ]);
  // 2 authored nodes (the container + its child); the compiler additionally emits the
  // two pre-defined transition steps, so compiled > authored is expected and fine.
  assert.equal(built.authored, 2);
  assert.ok(built.compiled >= built.authored);
});

test('a dropped authored node fails the build loudly', () => {
  // `branches` on a node the flattener routes to the LINEAR path: the branch children would
  // never be walked. This is item 1's exact failure mode through a different door.
  //
  // The guard that catches it MOVED EARLIER (2026-08-29, F5-14): SCOPE_OWNERS now owns
  // `branches`/`paths`/`target` the way it already owned onFound/onEvent/…, so parseIR refuses
  // the node by NAME before the flattener ever runs — a better error, at a better time, than the
  // NODE_DROPPED backstop that used to catch it after the fact. NODE_DROPPED stays as the
  // backstop for a node the flattener fails to visit for a reason no key check can see.
  throwsOneOf([{
    ref: 'x', kind: 'action', type: 'add_contact_tag', name: 'X', attributes: { tags: ['t'] },
    branches: [{ ref: 'b', name: 'B', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'tags', tag: 'y' }],
      then: [{ ref: 'dropped', kind: 'action', type: 'add_contact_tag', name: 'D', attributes: { tags: ['z'] } }] }],
  }], ['NODE_KEY', 'NODE_DROPPED']);
});

test('the refusal names the offending key (or, via the backstop, the node that vanished)', () => {
  assert.throws(() => build([{
    ref: 'x', kind: 'action', type: 'add_contact_tag', name: 'X', attributes: { tags: ['t'] },
    branches: [{ ref: 'b', name: 'B', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'tags', tag: 'y' }],
      then: [{ ref: 'ghost', kind: 'action', type: 'add_contact_tag', name: 'D', attributes: { tags: ['z'] } }] }],
  }]), /branches|ghost/);
});

// Defense in depth: even if the item-1 alias were removed, the drop cannot go quiet.
test('a container scope whose subtree is unreachable can never build silently', () => {
  // find_opportunity with NO scope handler match (type absent, alias disabled) must fail
  // one of the two guards — never compile to a partial workflow.
  assert.throws(() => build([{
    ref: 'f', kind: 'action', type: 'add_contact_tag', name: 'F', attributes: { tags: ['t'] },
    onFound: [{ ref: 'lost', kind: 'action', type: 'add_contact_tag', name: 'L', attributes: { tags: ['x'] } }],
  }]), (e) => e.name === 'IRError' && ['NODE_KEY', 'NODE_DROPPED'].includes(e.code));
});

// ─── Item 2: time wait built an EMPTY startAfter → fired INSTANTLY ───────────────────
// The single most dangerous bug in the set: 4 messages blasted at a live customer in 6
// seconds instead of over 6 days. waitAttributes only read node.config; an author
// mirroring the live blob shape (attributes.startAfter) got startAfter:{} and no window.
test('wait authored via attributes.startAfter compiles to a real startAfter + window', () => {
  const t = templatesOf([{
    ref: 'w', kind: 'wait', name: 'W',
    attributes: {
      type: 'time',
      startAfter: { type: 'days', value: 1, when: 'after' },
      window: { condition: 'when', days: [0, 1, 2, 3, 4, 5, 6], start: '07:00', end: '18:00' },
    },
  }]);
  assert.deepEqual(t[0].attributes.startAfter, { type: 'days', value: 1, when: 'after' });
  assert.equal(t[0].attributes.window.start, '07:00');
  assert.equal(t[0].attributes.window.end, '18:00');
});

test('wait authored via node.config still works (canonical shape unchanged)', () => {
  const t = templatesOf([{
    ref: 'w', kind: 'wait', name: 'W',
    config: { unit: 'days', value: 1, when: 'after' },
    window: { condition: 'when', days: [1, 2], start: '07:00', end: '18:00' },
  }]);
  assert.deepEqual(t[0].attributes.startAfter, { type: 'days', value: 1, when: 'after' });
  assert.equal(t[0].attributes.window.condition, 'when');
});

test('a time wait with NO duration anywhere is rejected, never emitted empty', () => {
  throws([{ ref: 'w', kind: 'wait', name: 'W' }], 'EMPTY_STEP');
  throws([{ ref: 'w', kind: 'wait', name: 'W', attributes: { type: 'time' } }], 'EMPTY_STEP');
});

test('a time wait with an INCOMPLETE duration is rejected (partial startAfter never ships)', () => {
  throws([{ ref: 'w', kind: 'wait', name: 'W', config: { unit: 'days' } }], 'EMPTY_STEP');
  throws([{ ref: 'w', kind: 'wait', name: 'W', attributes: { type: 'time', startAfter: { type: 'days' } } }], 'EMPTY_STEP');
});

// The appointment-anchored wait (live-verified, workflow 07e) must keep passing through.
test('appointment-anchored wait passes its subtype fields through', () => {
  const t = templatesOf([{
    ref: 'w', kind: 'wait', name: 'W',
    attributes: {
      type: 'appointment',
      appointmentStartAfter: { when: 'before', type: 'hours', value: 24, distributed: {} },
      // 'skip' — the PAST-TIME behaviour. 'appointment' was here until 2026-08-29: it saves and
      // then fails the publish validator with "invalid value" (F5-33), and the compiler now
      // refuses it. This test is about subtype fields passing through, not about that value.
      appointmentCondition: 'skip',
    },
  }]);
  assert.equal(t[0].attributes.type, 'appointment');
  assert.deepEqual(t[0].attributes.appointmentStartAfter, { when: 'before', type: 'hours', value: 24, distributed: {} });
  assert.equal(t[0].attributes.appointmentCondition, 'skip');
});

// ─── Item 3: update_opportunity ignored the resolved pipeline/stage → EMPTY step ──────
// resolve.mjs already resolves attributes.pipeline/stage NAMES into pipelineId/stageId,
// but updateOpportunityAttributes only ever read attributes.updates — so the documented
// name-authoring path compiled to __customInputFields__: [] and no-op'd at runtime.
test('update_opportunity builds fields from resolved pipelineId/stageId', () => {
  const t = templatesOf([{
    ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U',
    assocGuaranteed: true,
    attributes: { pipeline: 'P', pipelineId: 'PID', stage: 'S', stageId: 'SID', allowBackward: true },
  }]);
  const f = t[0].attributes.__customInputFields__;
  const byField = Object.fromEntries(f.map((x) => [x.filterField, x.value]));
  assert.equal(byField.pipelineId, 'PID');
  assert.equal(byField.pipelineStageId, 'SID');
  assert.equal(t[0].attributes.allowBackward, true);
});

test('update_opportunity still honours an explicit updates[] (canonical shape unchanged)', () => {
  const t = templatesOf([{
    ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { allowBackward: true, updates: [
      { field: 'pipelineId', value: 'PID' }, { field: 'pipelineStageId', value: 'SID' },
    ] },
  }]);
  const f = t[0].attributes.__customInputFields__;
  assert.equal(f.length, 2);
  assert.equal(f[0].filterField, 'pipelineId');      // pipeline MUST precede stage
  assert.equal(f[1].filterField, 'pipelineStageId');
  assert.equal(f[1].value, 'SID');
});

// A stage write without its pipeline renders as a DISABLED node in the builder — GHL
// scopes the stage picker to a pipeline, so the step never runs. Live-confirmed
// 2026-07-25 on AU ("Duplicate opportunity / Disabled" with only a Pipeline Stage field).
test('update_opportunity rejects a stage without its pipeline, on both authoring paths', () => {
  throws([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { stageId: 'SID' } }], 'OPP_STAGE_NO_PIPELINE');
  throws([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { updates: [{ field: 'pipelineStageId', value: 'SID' }] } }], 'OPP_STAGE_NO_PIPELINE');
});

test('update_opportunity reorders a trailing pipeline entry ahead of the stage', () => {
  const t = templatesOf([{
    ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { updates: [
      { field: 'pipelineStageId', value: 'SID' }, { field: 'pipelineId', value: 'PID' },
    ] },
  }]);
  const f = t[0].attributes.__customInputFields__;
  assert.equal(f[0].filterField, 'pipelineId');
  assert.equal(f[1].filterField, 'pipelineStageId');
});

test('create_opportunity rejects the GHL-side key spellings instead of dropping them', () => {
  throws([{ ref: 'c', kind: 'action', type: 'create_opportunity', name: 'C',
    attributes: { pipeline_id: 'PID', pipeline_stage_id: 'SID', name: 'x' } }], 'UNKNOWN_ATTR');
});

test('create_opportunity_strict rejects a stage without its pipeline', () => {
  throws([{ ref: 'c', kind: 'action', type: 'create_opportunity_strict', name: 'C',
    attributes: { stageId: 'SID', name: 'x' } }], 'OPP_STAGE_NO_PIPELINE');
});

// The upsert refuses the same authoring mistake by the rule GHL's own validator states
// ('pipeline_required'), which the builder's hasErrors getter checks first.
test('create_opportunity refuses a step with no pipeline at all', () => {
  throws([{ ref: 'c', kind: 'action', type: 'create_opportunity', name: 'C',
    attributes: { stageId: 'SID', name: 'x' } }], 'OPP_NO_PIPELINE');
});

// attributes.__customInputFields__ is the EMITTED shape; find_opportunity reads
// node-level find.filters and silently ignored it, compiling a filter-less finder.
test('find_opportunity rejects filters authored in the emitted shape', () => {
  throws([{ ref: 'f', kind: 'action', type: 'find_opportunity', name: 'F',
    attributes: { __customInputFields__: [{ filterField: 'pipeline_id', value: 'PID' }] },
    onFound: [], onNotFound: [] }], 'FIND_FILTERS_MISPLACED');
});

// bl-1509: the same loss through other doors. attributes.find and attributes.filters were never read, and a find with a
// misspelled key held no filter either: all three compiled to a finder that takes ANY opportunity of the contact.
const PIPE_FILTER = [{ field: 'pipeline_id', operator: 'eq', value: 'PID' }];
const finder = (extra, type = 'find_opportunity') => [{ ref: 'f', kind: 'action', type, name: 'Find card', onFound: [], onNotFound: [], ...extra }];
const refusal = (graph, triggers) => { try { build(graph, triggers); } catch (e) { return e; } return null; };

test('bl-1509: filters under attributes are refused, and the refusal shows the author\'s own filters in the right place', () => {
  for (const attributes of [{ find: { filters: PIPE_FILTER } }, { filters: PIPE_FILTER }, { find: { filters: PIPE_FILTER, sorting: 'earliest' } }]) {
    const e = refusal(finder({ attributes }));
    assert.equal(e?.code, 'FIND_FILTERS_MISPLACED', JSON.stringify(attributes));
    assert.match(e.message, /'Find card'|'f'/);
    assert.ok(e.message.includes(`find: ${JSON.stringify(attributes.find ?? { filters: attributes.filters })}`), e.message);
  }
  // Said twice, with the right place filled in: nothing is lost, so it still builds.
  assert.equal(refusal(finder({ find: { filters: PIPE_FILTER }, attributes: { find: { filters: PIPE_FILTER } } })), null);
  // Two different lists: one of them is lost, so it is refused although find.filters exists.
  const other = [{ field: 'status', operator: 'eq', value: 'open' }];
  for (const attributes of [{ find: { filters: other } }, { filters: other }]) assert.equal(refusal(finder({ find: { filters: PIPE_FILTER }, attributes }))?.code, 'FIND_FILTERS_MISPLACED', JSON.stringify(attributes));
  // The corrected call is the one the message shows.
  const t = templatesOf(finder({ find: { filters: PIPE_FILTER } }));
  assert.deepEqual(t[0].attributes.__customInputFields__, [{ __customInputs__: {}, filterField: 'pipeline_id', value: 'eq', secondValue: 'PID' }]);
});

test('a find_opportunity with no filter is refused unless find.matchAny is true', () => {
  for (const extra of [{}, { find: {} }, { find: { filters: [] } }, { find: { sorting: 'latest' } }, { find: { filter: PIPE_FILTER } }, { find: { matchAny: 'yes' } }]) {
    const e = refusal(finder(extra));
    assert.equal(e?.code, 'FIND_FILTERS_MISSING', JSON.stringify(extra));
    assert.match(e.message, /find: \{ filters: \[\{ field: 'pipeline_id'/);
    assert.match(e.message, /find: \{ matchAny: true \}/);
  }
  const t = templatesOf(finder({ find: { matchAny: true, sorting: 'earliest' } }));
  assert.deepEqual(t[0].attributes.__customInputFields__, []);
  assert.equal(t[0].attributes.sorting, 'earliest');
  assert.ok(!JSON.stringify(t).includes('matchAny'), 'our own word is never sent to GHL');
});

test('co_find_company_record: filters under attributes are refused by name; with no filter it is refused as before', () => {
  const hook = [{ ref: 'h', type: 'inbound_webhook', name: 'hook', filters: [] }];
  const rows = [{ field: 'business.name__TEXT', value: 'Acme' }];
  for (const attributes of [{ find: { filters: rows } }, { filters: rows }]) {
    const e = refusal(finder({ attributes }, 'co_find_company_record'), hook);
    assert.equal(e?.code, 'FIND_FILTERS_MISPLACED', JSON.stringify(attributes));
    assert.ok(e.message.includes(`find: ${JSON.stringify({ filters: rows })}`), e.message);
  }
  for (const extra of [{}, { find: { matchAny: true } }]) assert.equal(refusal(finder(extra, 'co_find_company_record'), hook)?.code, 'FIND_COMPANY_FILTER');
});

// An unknown `event` leaves the builder's EVENT dropdown blank, so METHOD, CONTENT-TYPE
// and RAW BODY never render and the step saves with no method and no body.
test('custom_webhook rejects an unattested event value', () => {
  throws([{ ref: 'w', kind: 'action', type: 'custom_webhook', name: 'W',
    attributes: { event: 'workflow', method: 'GET', url: 'https://e.invalid/s' } }], 'WEBHOOK_EVENT');
});

// "Code must be tested before saving" is an EMPTY-output error, not a platform block on
// automation. Authoring a sample satisfies it; live-proven 2026-07-25 on AU.
test('custom_code rejects an empty output, accepts an authored sample', () => {
  throws([{ ref: 'c', kind: 'action', type: 'custom_code', name: 'C',
    attributes: { code: 'return { ok: true };' } }], 'CODE_OUTPUT_EMPTY');
  const t = templatesOf([{ ref: 'c', kind: 'action', type: 'custom_code', name: 'C',
    attributes: { code: 'return { ok: true };', output: { ok: true } } }]);
  assert.deepEqual(t[0].attributes.output, { ok: true });
});

test('custom_webhook requires a url', () => {
  throws([{ ref: 'w', kind: 'action', type: 'custom_webhook', name: 'W',
    attributes: { event: 'CUSTOM', method: 'GET' } }], 'WEBHOOK_URL');
});

test('update_opportunity with nothing to update is rejected, never emitted empty', () => {
  throws([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true, attributes: {} }], 'EMPTY_STEP');
  throws([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true, attributes: { updates: [] } }], 'EMPTY_STEP');
});

// ─── Item 4: a BACKWARD stage move is silently [skipped] unless allowBackward:true ────
// Not statically decidable (we can't know the contact's current stage), so the engine
// can't fail on it — but an unresolved-stage move that regresses is the single most
// common live symptom. The default must at least be explicit and documented.
test('update_opportunity allowBackward defaults to false and is honoured when set', () => {
  const upd = [{ field: 'pipelineId', value: 'PID' }, { field: 'pipelineStageId', value: 'SID' }];
  const off = templatesOf([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { updates: upd } }]);
  assert.equal(off[0].attributes.allowBackward, false);
  const on = templatesOf([{ ref: 'u', kind: 'action', type: 'update_opportunity', name: 'U', assocGuaranteed: true,
    attributes: { allowBackward: true, updates: upd } }]);
  assert.equal(on[0].attributes.allowBackward, true);
});

// ─── Cross-cutting B: unknown NODE-level keys are author intent being discarded ───────
// Attribute keys were already linted (ATTR_KEY); node-level keys were not. `onFound` on a
// node with no container handler, or a typo'd `attribute:`, silently vanished.
test('an unknown node-level key is rejected (NODE_KEY)', () => {
  throws([{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attribute: { tags: ['x'] } }], 'NODE_KEY');
});

test('a scope key on a node type that has no container handler is rejected (NODE_KEY)', () => {
  throws([{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['x'] },
    onFound: [{ ref: 'b', kind: 'action', type: 'add_contact_tag', name: 'B', attributes: { tags: ['y'] } }] }], 'NODE_KEY');
});

test('known node-level keys on their proper containers still pass', () => {
  assert.doesNotThrow(() => templatesOf([{
    ref: 'i', kind: 'if_else', name: 'I',
    branches: [
      { ref: 'b1', name: 'Yes', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'tags', tag: 'x' }],
        then: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['q'] } }] },
      { ref: 'b2', name: 'None', else: true, then: [] },
    ],
  }]));
});

// ─── Item N: an unknown step TYPE built a step the builder cannot render or open ──────
// LIVE-CAUGHT 2026-07-21 (GROM AU, MCP build_workflow). `send_internal_notification`
// (real slug: `internal_notification`) compiled clean, built, round-tripped, and
// reported warnings:[] — but in the builder the node rendered as a bare box with no
// action icon, and its step editor would NOT open. Control test on a UI-built
// internal_notification step in the same account opened its editor normally, proving
// the defect was ours, not the browser.
test('an unknown step type fails loudly (STEP_TYPE_UNKNOWN), never builds', () => {
  assert.throws(
    () => build([{ ref: 'a', kind: 'action', type: 'send_internal_notification', name: 'Notify', attributes: {} }]),
    (e) => /STEP_TYPE_UNKNOWN/.test(e.message),
    'unknown step type must abort the build',
  );
});

test('STEP_TYPE_UNKNOWN says what an author can do: another slug, or marketplace: true for a step of an app', () => {
  assert.throws(() => build([{ ref: 'a', kind: 'action', type: 'workflow_ai_claude_action', name: 'Ask', attributes: {} }]),
    (e) => /STEP_TYPE_UNKNOWN/.test(e.message) && /marketplace: true/.test(e.message) && /build_workflow does not take it/.test(e.message));
});

test('STEP_TYPE_UNKNOWN suggests the real catalog slug when one is close', () => {
  assert.throws(
    () => build([{ ref: 'a', kind: 'action', type: 'send_internal_notification', name: 'N', attributes: {} }]),
    (e) => /internal_notification/.test(e.message),
    'the error must point at the real slug',
  );
});

test('a known step type still compiles', () => {
  const t = templatesOf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'email', email: { subject: 's', html: '<p>x</p>', to: 'x@y.z' } } }]);   // html: enforcement — a bodyless email notification is refused
  assert.equal(t.length, 1);
  assert.equal(t[0].type, 'internal_notification');
});

test('allowUnknownStepTypes is an explicit, deliberate override', () => {
  const built = compile(wf([{ ref: 'a', kind: 'action', type: 'not_a_real_type', name: 'X', attributes: {} }]),
    { ...ctx(), allowUnknownStepTypes: true });
  assert.equal(built.autoSaveBody.workflowData.templates[0].type, 'not_a_real_type');
});

// ─── Item N+1: internal_notification silently dropped an authored `to` ────────────────
// LIVE-CAUGHT 2026-07-21 (GROM AU). Authoring userType:'custom_email' with
// email.to persisted WITHOUT a `to` key and with no warning; the builder's
// "To Custom Email" field came up empty, so the notification would reach nobody.
// A UI-built step in the same account carries `to` alongside userType custom_email.
test('internal_notification emits an authored email.to', () => {
  const t = templatesOf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'email', email: { userType: 'custom_email', to: 'ops@example.com', subject: 's', html: '<p>x</p>' } } }]);
  assert.equal(t[0].attributes.email.to, 'ops@example.com');
});

test("userType 'custom_email' without a `to` fails loudly, never builds a dead notification", () => {
  throws([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'email', email: { userType: 'custom_email', subject: 's' } } }], 'MISSING_FIELD');
});

test('a non-custom_email notification still omits `to`', () => {
  const t = templatesOf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'email', email: { userType: 'all', subject: 's', html: '<p>x</p>' } } }]);
  assert.equal('to' in t[0].attributes.email, false);
});

// bl-186: the SMS channel had the same hole. "Custom Number" is userType 'custom_sms' + sms.to
// (SMS.ts); 14 stored UI-built steps carry exactly {body, to, userType, attachments}.
test("internal_notification emits an authored sms.to for userType 'custom_sms'", () => {
  const warnings = [];
  const c = { ...ctx(), warn: (m) => warnings.push(m) };
  const built = compile(wf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'sms', sms: { userType: 'custom_sms', to: '{{custom_values.owner_phone}}', body: 'b' } } }]), c);
  const sms = built.autoSaveBody.workflowData.templates[0].attributes.sms;
  assert.deepEqual(sms, { body: 'b', to: '{{custom_values.owner_phone}}', userType: 'custom_sms', attachments: [] });
  assert.equal(warnings.some((w) => /NOTIFICATION_KEY_DROPPED/.test(w)), false, JSON.stringify(warnings));
});

test("userType 'custom_sms' without a `to` fails loudly, never builds a dead notification", () => {
  throws([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'sms', sms: { userType: 'custom_sms', body: 'b' } } }], 'MISSING_FIELD');
});

test('a non-custom_sms notification still omits `to`', () => {
  const t = templatesOf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'sms', sms: { userType: 'all', body: 'b' } } }]);
  assert.equal('to' in t[0].attributes.sms, false);
});

test('an unemitted notification key warns instead of vanishing silently', () => {
  const warnings = [];
  const c = { ...ctx(), warn: (m) => warnings.push(m) };
  compile(wf([{ ref: 'a', kind: 'action', type: 'internal_notification', name: 'N',
    attributes: { type: 'sms', sms: { body: 'b', userType: 'all', bogusKey: 'x' } } }]), c);
  assert.ok(warnings.some((w) => /NOTIFICATION_KEY_DROPPED/.test(w) && /bogusKey/.test(w)),
    `expected a drop warning, got: ${JSON.stringify(warnings)}`);
});

// The WEBHOOK_METHOD guard compared method.toUpperCase() but emitted the author's
// original string, so `method: 'post'` passed validation and went on the wire lowercase —
// a casing the corpus does not attest. Found reviewing ff927f8.
test('custom_webhook method is normalized to the attested casing, not just validated in it', () => {
  const out = compile({
    name: 'W', triggers: [],
    graph: [{ ref: 'w', kind: 'action', type: 'custom_webhook', name: 'Hook',
      attributes: { event: 'CUSTOM', method: 'post', url: 'https://example.com/h' } }],
  }, ctx());
  const hook = out.autoSaveBody.workflowData.templates.find((s) => s.type === 'custom_webhook');
  assert.equal(hook.attributes.method, 'POST');
});

// The drawer offers HEAD and OPTIONS as well; the compiler used to refuse both (completeness sweep 2026-09-29, contradiction 5).
test('custom_webhook accepts the drawer\'s HEAD and OPTIONS methods and still refuses anything else', () => {
  for (const method of ['HEAD', 'options']) {
    const out = compile({ name: 'W', triggers: [], graph: [{ ref: 'w', kind: 'action', type: 'custom_webhook', name: 'Hook',
      attributes: { event: 'CUSTOM', method, url: 'https://example.com/h' } }] }, ctx());
    assert.equal(out.autoSaveBody.workflowData.templates.find((s) => s.type === 'custom_webhook').attributes.method, method.toUpperCase());
  }
  assert.throws(() => compile({ name: 'W', triggers: [], graph: [{ ref: 'w', kind: 'action', type: 'custom_webhook', name: 'Hook',
    attributes: { event: 'CUSTOM', method: 'TRACE', url: 'https://example.com/h' } }] }, ctx()), (e) => e.code === 'WEBHOOK_METHOD' || /method 'TRACE'/.test(String(e.message)));
});

// An unrecognised `kind` used to select a handler by OMISSION: no branch matched, nothing
// validated, and the compiler emitted nodeType undefined / attributes {} / next null. Clean write,
// errorCount 0, verify.roundTrip true, dead step. Every guard downstream is keyed on `kind`, so a
// bad one does not trip them — it switches them off. That is the whole silent-failure class in one
// field, which is why this fails closed rather than warning.
//
// The value seen in the wild, twice, on two accounts weeks apart, was `kind:'step'` — and that is
// OUR OWN CATALOGUE talking. All 385 step types in catalog.data.json carry "kind":"step" as a
// taxonomy field, so an author who calls describe_step_type and copies what it shows lands exactly
// here. Two keys named `kind`, two disjoint vocabularies, the catalogue read first.
test('an unrecognised node kind is refused, not handled by omission (KIND_UNKNOWN)', () => {
  // the wild payload: kind from the catalogue, a real if_else type, a friendly branch condition
  const wild = { ref: 'x', kind: 'step', type: 'if_else', name: 'X PROBE',
    branches: [{ name: 'Text message rail', condition: { conditionType: 'contact_detail' } }] };
  throws([wild], 'KIND_UNKNOWN');
  throws([{ ...wild, kind: 'trigger' }], 'KIND_UNKNOWN');   // the catalogue's other taxonomy value
  throws([{ ...wild, kind: 'ACTION' }], 'KIND_UNKNOWN');    // case matters; near-misses fail loud
  throws([{ ...wild, kind: 'bogus' }], 'KIND_UNKNOWN');

  // the message has to teach, because the author copied the value from a tool we ship
  assert.throws(() => build([wild]), (e) => {
    assert.match(e.message, /describe_step_type/);
    assert.match(e.message, /EMPTY step/);
    return true;
  });

  // CONTROL: every legal spelling still compiles, including omitting kind entirely (the
  // engine infers if_else from `type`) — the guard must not close the door on valid authoring.
  const ok = { ref: 'g', type: 'if_else', name: 'Gate', branches: [
    { ref: 'y', name: 'Yes', conditions: [{ conditionType: 'contact_detail', tag: 'vip' }], then: [] },
    { ref: 'n', name: 'No', else: true, then: [] } ] };
  assert.doesNotThrow(() => build([ok]));
  assert.doesNotThrow(() => build([{ ...ok, kind: 'if_else' }]));
  assert.doesNotThrow(() => build([{ ref: 'a', kind: 'action', type: 'add_contact_tag',
    name: 'Tag', attributes: { tags: ['x'] } }]));
});

// stepIndex is how a merge tag finds its producer: {{custom_code.N.output.slot}} resolves N as the
// PER-TYPE, 1-BASED index (GHL's utils/step_index.ts:6-46, corpus ACTION-DRAWERS.md:66-70). The
// compiler used to emit a GLOBAL, ZERO-BASED index for anything the catalogue flagged `premium`,
// so the emitted and the referenced index agreed in essentially no case, and the tag rendered
// empty at runtime behind a clean write and errorCount 0.
//
// Nothing in this suite caught it, which is why these assertions are on the VALUE and not merely
// on presence. The zero is the tell: no 1-based vocabulary can ever legitimately produce it.
test('stepIndex is per-type and 1-based, never a global running index', () => {
  const tag = (n) => ({ ref: 't' + n, kind: 'action', type: 'add_contact_tag', name: 'Tag ' + n,
    attributes: { tags: ['x'] } });
  const code = (n) => ({ ref: 'c' + n, kind: 'action', type: 'custom_code', name: 'Code ' + n,
    attributes: { code: 'return {slot:1}', language: 'javascript', output: { slot: 1 } } });
  const hook = (n) => ({ ref: 'h' + n, kind: 'action', type: 'custom_webhook', name: 'Hook ' + n,
    attributes: { event: 'CUSTOM', method: 'post', url: 'https://example.com/h' } });
  const idx = (graph, type) => templatesOf(graph).filter((t) => t.type === type).map((t) => t.stepIndex);

  // a lone producer is 1 — NOT 0, and NOT its position in the workflow
  assert.deepEqual(idx([code(1)], 'custom_code'), [1]);
  assert.deepEqual(idx([tag(1), tag(2), tag(3), tag(4), code(1)], 'custom_code'), [1],
    'four unrelated steps ahead of it must not advance its per-type index');
  assert.deepEqual(idx([tag(1), code(1), code(2)], 'custom_code'), [1, 2]);

  // two producer TYPES interleaved keep independent counters — one does not consume the other's slot
  const mixed = [code(1), hook(1), code(2), hook(2)];
  assert.deepEqual(idx(mixed, 'custom_code'), [1, 2]);
  assert.deepEqual(idx(mixed, 'custom_webhook'), [1, 2]);

  // the counter the BUILDER reads must record native producers, or the next step a human drops on
  // the canvas is numbered 1 again and steals this step's references (ACTION-DRAWERS.md:512-514)
  assert.deepEqual(build(mixed).autoSaveBody.meta.stepIndexCounter,
    { custom_code: 2, custom_webhook: 2 });

  // INVARIANT preserved: a build with nothing indexable emits no meta key at all
  assert.equal('meta' in build([tag(1)]).autoSaveBody, false);
});

// The gate itself, as a unit. The old one was the catalogue's `premium` flag — a paid/integration
// marker standing in for GHL's requiresStepIndex set. It covered 250 types where GHL names 15 and
// MISSED seven that GHL requires, so those seven were written with no stepIndex at all.
test('requiresStepIndex matches GHL\'s set, including the seven the premium flag missed', () => {
  // the seven `premium` never covered
  for (const type of ['number_formatter', 'ivr_gather', 'ivr_collect_voicemail', 'ivr_connect_call',
    'array_functions', 'math_operation', 'task-notification'])
    assert.equal(requiresStepIndex({ type }), true, `${type} requires a stepIndex`);

  // the rest of GHL's explicit list
  for (const type of REQUIRES_STEP_INDEX) assert.equal(requiresStepIndex({ type }), true);

  // marketplace actions always carry one, whatever their type
  assert.equal(requiresStepIndex({ type: 'anything_at_all', isMarketplaceAction: true }), true);

  // and an ordinary action does not
  assert.equal(requiresStepIndex({ type: 'add_contact_tag' }), false);
  assert.equal(requiresStepIndex({ type: 'send_email' }), false);
});
