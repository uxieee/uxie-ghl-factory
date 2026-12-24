import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { compile, casingLint, normalizeCondition, expandCondition, IFELSE_NESTED_DROPDOWN_TYPES as ENGINE_NESTED, IFELSE_ALLOW_IS_OPERATOR_TYPES as ENGINE_ALLOW_IS } from './compiler.mjs';

// Frozen UI-hint arrays harvested verbatim from live UI-built if_else conditions
// (ghl-internal-api-research corpus, 2026-07-15 — the 10-item UI capture in
// correct-ifelse-reference.json). The compiler must emit these on every condition;
// the test pins the exact values independently of the compiler.
const IFELSE_NESTED_DROPDOWN_TYPES = ['inboundWebhookRequest', 'sheet', 'datetime_formatter',
  'custom_webhook', 'array_functions', 'ivr_gather', 'ivr_connect_call', 'custom_code',
  'ai_agent', 'task-notification'];
const IFELSE_ALLOW_IS_OPERATOR_TYPES = ['contact_reply', 'inboundWebhookRequest', 'custom_webhook',
  'custom_code', 'ai_agent', 'contact_detail', 'array_functions', 'appointment', 'service_booking',
  'rental_booking'];
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen('a'), catalog: loadCatalog() });

const linearIR = {
  name: 'Linear', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [
    { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'Tag A', attributes: { tags: ['a'] } },
    { ref: 'w', kind: 'wait', name: 'Wait', config: { unit: 'days', value: 1, when: 'after' } },
    { ref: 'b', kind: 'action', type: 'add_contact_tag', name: 'Tag B', attributes: { tags: ['b'] } },
  ],
};

test('linear chain wires next/parentKey/order and lean envelope', () => {
  const { autoSaveBody } = compile(linearIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  assert.equal(t.length, 3);
  // The root head must OMIT parentKey, not set it to null. GHL never emits null: across 310
  // live workflows / 3,958 nodes `parentKey === null` occurs 0 times, and 309/310 entry nodes
  // omit the key. A UI-built entry node captured 2026-08-21 has no parentKey property at all.
  // A server check shaped like `!node.parentKey` cannot tell null from absent.
  // See docs/superpowers/notes/2026-08-21-workflow-shape-findings.md F1.
  assert.ok(!('parentKey' in t[0]), 'root head must omit parentKey entirely, not emit null');
  assert.equal(t[0].next, t[1].id);
  assert.equal(t[1].parentKey, t[0].id);
  assert.equal(t[1].next, t[2].id);
  // Terminals ship with no `next` key at all — the save validator refuses an explicit
  // null (live A/B 2026-08-27, terminals.mjs). `next: null` is only the in-memory
  // end-of-chain marker; stripNullNext removes it at the autoSaveBody boundary.
  assert.ok(!('next' in t[2]), 'terminal must omit next entirely, not emit null');
  assert.deepEqual([t[0].order, t[1].order, t[2].order], [0, 1, 2]);
  assert.equal(t[1].attributes.type, 'time');
  assert.deepEqual(t[1].attributes.startAfter, { type: 'days', value: 1, when: 'after' });
  assert.equal(t[1].attributes.hybridActionType, 'wait');   // waits carry hybrid flags (real shape)
  assert.deepEqual(t[1].attributes.transitions, []);         // linear wait: empty transitions
  // root head: no parentKey in the key set at all (see the F1 note above)
  assert.deepEqual(Object.keys(t[0]).sort(), ['attributes', 'id', 'name', 'next', 'order', 'type']);
  // ...but a non-root node still carries it — the strip must be root-only.
  assert.equal(t[1].parentKey, t[0].id);
  assert.deepEqual(autoSaveBody.createdSteps, t.map((s) => s.id));
  assert.deepEqual(autoSaveBody.modifiedSteps, []);
});

test('disabled IR step emits native pause metadata without dropping canvas position', () => {
  const ir = {
    ...linearIR,
    graph: linearIR.graph.map((node, i) => i === 0 ? {
      ...node,
      disabled: true,
      advanceCanvasMeta: { position: { x: 248, y: 96 } },
    } : node),
  };
  const [step] = compile(ir, ctx()).autoSaveBody.workflowData.templates;
  assert.deepEqual(step.advanceCanvasMeta, {
    position: { x: 248, y: 96 },
    isDisabled: true,
  });
  assert.equal('isDisabled' in step.attributes, false);
});

test('disabled: true on a WAIT is refused — GHL ignores the flag there and the wait still runs (live 2026-09-25)', () => {
  const ir = { ...linearIR, graph: [...linearIR.graph, {
    ref: 'wOff', kind: 'action', type: 'wait', name: 'Wait 1 day', disabled: true,
    attributes: { type: 'time', startAfter: { type: 'days', value: 1, when: 'after' } } }] };
  assert.throws(() => compile(ir, ctx()), (e) => e.code === 'STEP_NOT_DISABLEABLE' && /'Wait 1 day' is a wait/.test(e.message));
});

test('disabled: true on an if_else container is refused — the builder cannot switch off a branching step', () => {
  const ir = { ...ifElseIR, graph: ifElseIR.graph.map((n) => n.kind === 'if_else' ? { ...n, disabled: true } : n) };
  assert.throws(() => compile(ir, ctx()), (e) => e.code === 'STEP_NOT_DISABLEABLE' && /branching step/.test(e.message));
});

const ifElseIR = {
  name: 'Branchy', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [
    { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['x'] } },
    { ref: 'b', kind: 'if_else', name: 'Check', branches: [
      // simple tag intent — the normalizer emits the correct tags/index-of-true/array shape
      { ref: 'y', name: 'Yes', conditions: [{ conditionType: 'contact_detail', tag: 'hv' }], then: [
        { ref: 'yt', kind: 'action', type: 'add_contact_tag', name: 'Premium', attributes: { tags: ['premium'] } } ] },
      { ref: 'n', name: 'No', else: true, then: [
        { ref: 'nt', kind: 'action', type: 'add_contact_tag', name: 'Standard', attributes: { tags: ['standard'] } } ] },
    ] },
  ],
};

test('binary if_else: container + branch-yes/None-node wiring (runtime-correct structure)', () => {
  const { autoSaveBody } = compile(ifElseIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  const byRef = (name) => t.find((s) => s.name === name);
  const container = byRef('Check');
  assert.equal(container.type, 'if_else');
  assert.equal(container.nodeType, 'condition-node');
  assert.equal(container.parentKey, byRef('Tag').id);
  const yes = t.find((s) => s.name === 'Yes'), no = t.find((s) => s.name === 'No');
  assert.equal(yes.nodeType, 'branch-yes');
  assert.equal(no.nodeType, 'branch-no');
  // The None node is a SEPARATE node in next[] — next.length === conditioned + 1.
  // (This is the runtime fix: with the None fused onto the conditioned branch the
  // graph compile made the pre-container step terminal → end_of_workflow.)
  assert.equal(container.next.length, 2, 'next = [conditionedYes, None]');
  assert.equal(container.next[0], yes.id);
  assert.equal(container.next[1], no.id);
  // attributes.branches holds CONDITIONED branches ONLY — the None/else is NOT here.
  assert.equal(container.attributes.branches.length, 1);
  assert.equal(container.attributes.branches[0].id, yes.id);
  assert.ok(container.attributes.branches.every((b) => b.id !== no.id),
    'the None/else id must not appear as an attributes.branches entry');
  assert.equal(container.next.length, container.attributes.branches.length + 1);
  // conditioned branch carries a real segment (with a generated __segmentId)
  const seg = container.attributes.branches[0].segments[0];
  assert.equal(container.attributes.branches[0].segments.length, 1);
  assert.equal(typeof seg.__segmentId, 'string');
  assert.ok(seg.__segmentId.length > 0);
  // container attributes: label + version + none-branch name
  assert.equal(container.attributes.conditionName, 'Check');
  assert.equal(container.attributes.if, true);
  assert.equal(container.attributes.operator, 'and');
  assert.equal(container.attributes.currentRecipeType, 'CUSTOM');
  assert.equal(container.attributes.version, 2);
  assert.equal(container.attributes.noneBranchName, 'No');
  assert.equal(container.cat, 'conditions');
  assert.deepEqual(container.comments, []);
  assert.equal(container.attributes.branches[0].showErrors, false);
  // branch-yes node attributes are the real non-empty shape (NOT {})
  assert.deepEqual(yes.attributes, { if: false, conditionName: 'Condition', operator: 'and', branches: [] });
  // None node attributes are {else:true}; its next wires the fallback ladder
  assert.deepEqual(no.attributes, { else: true });
  assert.equal(yes.parent, container.id);
  assert.deepEqual(yes.sibling, [no.id]);
  assert.deepEqual(no.sibling, [yes.id]);
  assert.equal(yes.next, byRef('Premium').id);
  assert.equal(byRef('Premium').parent, yes.id);
  // Terminal: no `next` key on the wire (see terminals.mjs — the save validator refuses null).
  assert.ok(!('next' in byRef('Premium')), 'terminal must omit next entirely, not emit null');
  assert.equal(no.next, byRef('Standard').id, 'None node wires the else fallback ladder');
  assert.ok(['parent', 'sibling', 'cat', 'comments', 'nodeType', 'parentKey'].every((k) => k in yes));
});

test('if_else conditions get the full UI/runtime condition shape (not the bare 4 fields)', () => {
  const { autoSaveBody } = compile(ifElseIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  const container = t.find((s) => s.name === 'Check');
  const cond = container.attributes.branches[0].segments[0].conditions[0];
  assert.equal(cond.conditionType, 'contact_detail');
  // normalized tag shape: PLURAL subType, index-of-true operator, ARRAY value
  assert.equal(cond.conditionSubType, 'tags');
  assert.equal(cond.conditionOperator, 'index-of-true');
  assert.deepEqual(cond.conditionValue, ['hv']);
  // envelope fields the builder/runtime expect
  assert.equal(typeof cond.__conditionId, 'string');
  assert.ok(cond.__conditionId.length > 0);
  assert.equal(cond.ifElseNodeId, '');
  assert.equal(cond.isWait, false);
  assert.equal(cond.__customFieldType__, 'standard'); // contact_detail carries this
  assert.deepEqual(cond.nestedDropdownTypes, IFELSE_NESTED_DROPDOWN_TYPES);
  assert.deepEqual(cond.allowIsOperatorTypes, IFELSE_ALLOW_IS_OPERATOR_TYPES);
});

// Regression (root-caused 2026-07-15): when if_else branches omit `ref`, every
// ref-less branch used to collapse onto one refMap `undefined` key — duplicating
// branch ids in next[] (live symptom next:[b1,b2,b2]) and dropping later branches'
// segments. Mirrors the live "08 Deposit Paid Handler" defect: two conditioned
// branches + an else fallback, all authored WITHOUT refs.
const refLessMultiBranchIR = {
  name: 'PaidProduct', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [
    { kind: 'if_else', name: 'Which paid product?', branches: [
      { name: 'Treatment', conditions: [{ conditionType: 'contact_detail', tag: 'treatment' }], then: [
        { kind: 'action', type: 'add_contact_tag', name: 'Tag Treatment', attributes: { tags: ['treatment'] } } ] },
      { name: 'Course', conditions: [{ conditionType: 'contact_detail', tag: 'course' }], then: [
        { kind: 'action', type: 'add_contact_tag', name: 'Tag Course', attributes: { tags: ['course'] } } ] },
      { name: 'None', else: true, then: [
        { kind: 'action', type: 'add_contact_tag', name: 'Tag Fallback', attributes: { tags: ['fallback'] } } ] },
    ] },
  ],
};

test('if_else with ref-less branches: N conditioned + separate None node, per-branch segments', () => {
  const { autoSaveBody } = compile(refLessMultiBranchIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  const container = t.find((s) => s.name === 'Which paid product?');
  // next = [treatment, course, None] — 2 conditioned + 1 separate None node
  assert.equal(container.next.length, 3);
  assert.equal(new Set(container.next).size, 3, 'branch ids in next must be distinct');
  // attributes.branches holds the 2 CONDITIONED branches only (None excluded)
  const branchIds = container.attributes.branches.map((b) => b.id);
  assert.equal(branchIds.length, 2);
  assert.equal(new Set(branchIds).size, 2);
  assert.deepEqual(branchIds, container.next.slice(0, 2), 'conditioned ids lead next[]');
  assert.equal(container.next.length, branchIds.length + 1);
  // EVERY conditioned branch keeps its own segments (not just the first)
  const [treatment, course] = container.attributes.branches;
  assert.equal(treatment.segments.length, 1);
  assert.deepEqual(treatment.segments[0].conditions[0].conditionValue, ['treatment']);
  assert.equal(course.segments.length, 1, 'second conditioned branch must keep its condition');
  assert.deepEqual(course.segments[0].conditions[0].conditionValue, ['course']);
  // the None node is the 3rd next entry: nodeType branch-no, attributes {else:true}
  const noneNode = t.find((s) => s.id === container.next[2] && s.type === 'if_else');
  assert.equal(noneNode.nodeType, 'branch-no');
  assert.deepEqual(noneNode.attributes, { else: true });
  assert.equal(noneNode.next, t.find((s) => s.name === 'Tag Fallback').id, 'else fallback wired to None node');
  // the two conditioned nodes are branch-yes
  const yes0 = t.find((s) => s.id === container.next[0] && s.type === 'if_else');
  assert.equal(yes0.nodeType, 'branch-yes');
});

// An if_else with NO authored else branch still gets a synthesized None node
// (the builder always adds one; next.length === conditioned + 1). Its next is null.
const noElseIR = {
  name: 'NoElse', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [
    { kind: 'if_else', name: 'Gate', branches: [
      { name: 'A', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'field', conditionOperator: 'contain', conditionValue: 'a' }], then: [
        { kind: 'action', type: 'add_contact_tag', name: 'Tag A', attributes: { tags: ['a'] } } ] },
      { name: 'B', conditions: [{ conditionType: 'contact_detail', conditionSubType: 'field', conditionOperator: 'contain', conditionValue: 'b' }], then: [
        { kind: 'action', type: 'add_contact_tag', name: 'Tag B', attributes: { tags: ['b'] } } ] },
    ] },
  ],
};

test('if_else with no else branch synthesizes a terminal None node', () => {
  const { autoSaveBody } = compile(noElseIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  const container = t.find((s) => s.name === 'Gate');
  assert.equal(container.next.length, 3, '2 conditioned + synthesized None');
  assert.equal(container.attributes.branches.length, 2);
  assert.equal(container.attributes.noneBranchName, 'None');
  const noneNode = t.find((s) => s.id === container.next[2] && s.type === 'if_else');
  assert.equal(noneNode.nodeType, 'branch-no');
  assert.deepEqual(noneNode.attributes, { else: true });
  // Terminal: no `next` key on the wire, not next:null (see terminals.mjs — the save
  // validator refuses an explicit null; live A/B 2026-08-27).
  assert.ok(!('next' in noneNode), 'no fallback ladder → None must omit next entirely');
});

test('create body + auto-save envelope are well-formed', () => {
  const { createBody, autoSaveBody } = compile(linearIR, ctx());
  assert.equal(createBody.name, 'Linear');
  assert.equal(createBody.status, 'draft');
  assert.equal(createBody.company_id, 'CID');
  assert.deepEqual(createBody.workflowData, { templates: [] });
  assert.equal(autoSaveBody._id, autoSaveBody.id);
  assert.equal(autoSaveBody.locationId, 'LOC');
  assert.equal(autoSaveBody.dataVersion, 7);
  assert.equal(autoSaveBody.isAutoSave, true);
  assert.equal(autoSaveBody.autoSaveSession.workflowId, autoSaveBody.id);
  assert.equal(autoSaveBody.autoSaveSession.userId, 'UID');
});

test('trigger body casing: workflowId camel at root, location_id snake', () => {
  const { triggerBodies, _wid } = compile(linearIR, ctx());
  assert.equal(triggerBodies.length, 1);
  const tb = triggerBodies[0];
  assert.equal(tb.workflowId, _wid);
  assert.equal(tb.location_id, 'LOC');
  assert.equal(tb.company_id, 'CID');
  assert.equal(tb.type, 'contact_tag');
  assert.equal(tb.masterType, 'highlevel');
  assert.deepEqual(tb.actions, [{ workflow_id: _wid, type: 'add_to_workflow' }]);
});

// A tag TRIGGER condition takes a bare string value; an if/else tag CONDITION takes an
// array. They are different schemas that share the index-of-true operator. Array-wrapping
// a trigger's value saves and reads back fine but the dispatcher never subscribes to the
// tag event, so the trigger is inert. Ground truth: TagFilter.ts rows are type 'select',
// TriggerFilter.updateValue assigns a scalar for single-select, and TagSelect.vue emits
// `tags.map(t => t.value)[0]` when not `multiple`.
test('contact_tag trigger filter value is a string, not an array', () => {
  const ir = { name: 'TagTrig',
    triggers: [{ ref: 't', type: 'contact_tag', name: 'Tag added',
      filters: [{ on: 'tag-added', value: 'ai:off' }] }],
    graph: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'T', attributes: { tags: ['x'] } }] };
  const { triggerBodies } = compile(ir, ctx());
  const cond = triggerBodies[0].conditions[0];
  assert.equal(cond.value, 'ai:off');
  assert.equal(cond.field, 'tagsAdded');
  assert.equal(cond.operator, 'index-of-true');
  assert.equal(cond.type, 'select');
  assert.equal(cond.id, 'tag-added');
});

// Same conflation, wider blast radius: every trigger row that uses index-of-true is a
// single-select tag row (contact.tags on appointment, note_add, customer_reply, ...).
test('contact.tags filter on a non-tag trigger is also a string', () => {
  const ir = { name: 'ApptTagged',
    triggers: [{ ref: 't', type: 'appointment', name: 'Appt',
      filters: [{ on: 'contact.tags', value: 'vip' }] }],
    graph: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'T', attributes: { tags: ['x'] } }] };
  const { triggerBodies } = compile(ir, ctx());
  const cond = triggerBodies[0].conditions.find((c) => c.field === 'contact.tags');
  assert.equal(cond.value, 'vip');
});

// The other half of the conflation — if/else tag conditions must STAY arrays — is
// guarded by 'binary if_else: container + branch-yes/None-node wiring' above, which
// asserts conditionValue: ['hv'].

test('casingLint rejects snake workflow_id at trigger root', () => {
  assert.throws(() => casingLint({ triggerBodies: [{ workflow_id: 'x' }], autoSaveBody: {} }),
    (e) => e.code === 'CASING');
});

test('inline email fills required fields and omits template_id', () => {
  const ir = { name: 'E', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'e', kind: 'action', type: 'email', name: 'Hi', attributes: { subject: 'S', html: '<p>x</p>' } },
  ] };
  const { autoSaveBody } = compile(ir, ctx());
  const e = autoSaveBody.workflowData.templates[0].attributes;
  assert.equal('template_id' in e, false);        // inline: no template_id (a literal "none" errors)
  assert.equal(e.subject, 'S');
  assert.equal(e.html, '<p>x</p>');
  assert.deepEqual(e.conditions, []);
  assert.equal(e.syncEnabled, false);
  assert.equal(e.templateCreationMode, 'existing');
  assert.ok(e.trackingOptions && e.fieldDefaults);
});

test('template email references template_id and drops html', () => {
  const ir = { name: 'E', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'e', kind: 'action', type: 'email', name: 'Hi', attributes: { subject: 'S', template_id: 'abc123' } },
  ] };
  const { autoSaveBody } = compile(ir, ctx());
  const e = autoSaveBody.workflowData.templates[0].attributes;
  assert.equal(e.template_id, 'abc123');
  assert.equal(e.templatesource, 'email-builder');
  assert.equal('html' in e, false);               // template mode: html lives in the template
});

test('multipath reply-wait: container + 2 transition steps + both paths', () => {
  const ir = { name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'sms', kind: 'action', type: 'sms', name: 'Ask', attributes: { body: 'Reply YES' } },
    { ref: 'w', kind: 'wait', waitType: 'reply', name: 'Wait for reply',
      reply: { steps: ['sms'], labels: ['Ask'] }, timeout: { unit: 'hours', value: 1, when: 'after' },
      onEvent: [{ ref: 'yes', kind: 'action', type: 'add_contact_tag', name: 'Replied', attributes: { tags: ['replied'] } }],
      onTimeout: [{ ref: 'no', kind: 'action', type: 'add_contact_tag', name: 'No reply', attributes: { tags: ['no-reply'] } }] },
  ] };
  const { autoSaveBody } = compile(ir, ctx());
  const t = autoSaveBody.workflowData.templates;
  const container = t.find((s) => s.type === 'wait' && s.attributes.convertToMultipath === true);
  assert.ok(container, 'multipath wait container exists');
  assert.equal(container.next.length, 2);
  assert.equal(container.attributes.transitions.length, 2);
  assert.equal(container.attributes.transitions[0].condition, 'primary');
  assert.equal(container.attributes.transitions[1].condition, 'timeout');
  // reply references the sms step's id
  assert.equal(container.attributes.reply[0], t.find((s) => s.name === 'Ask').id);
  // two transition entry steps
  const trans = t.filter((s) => s.type === 'transition');
  assert.equal(trans.length, 2);
  assert.equal(trans[0].parent, container.id);
  // children hang off the transitions
  assert.equal(t.find((s) => s.name === 'Replied').parent, container.next[0]);
  assert.equal(t.find((s) => s.name === 'No reply').parent, container.next[1]);
});

// Target 'end' lives in the Yes branch; the goto sits at the end of the None branch, so it cannot
// loop back to itself (a target that CAN reach the goto again closes a cycle and GOTO_LOOP refuses
// it — goto-loops.test.mjs owns that case). This fixture is only about the goto's own wire shape.
// It used to put 'Start' and the goto at ROOT, after the if_else — a shape nothing reaches, since a
// container's `next` is its branch array. CONTAINER_NOT_LAST now refuses that (2026-09-23).
const gotoIR = {
  name: 'Skip ahead', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [
    { ref: 'branch', kind: 'if_else', name: 'Split', branches: [
      { ref: 'yes', name: 'Yes', conditions: [{ conditionType: 'contact_detail', tag: 'x' }], then: [
        { ref: 'end', kind: 'action', type: 'add_contact_tag', name: 'End', attributes: { tags: ['e'] } },
      ] },
      { ref: 'no', name: 'No', else: true, then: [
        { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'Start', attributes: { tags: ['s'] } },
        { ref: 'g', kind: 'goto', target: 'end' },
      ] },
    ] },
  ],
};

test('goto emits targetNodeId, no next key, lean envelope', () => {
  const { autoSaveBody } = compile(gotoIR, ctx());
  const t = autoSaveBody.workflowData.templates;
  const start = t.find((s) => s.name === 'Start');
  const end = t.find((s) => s.name === 'End');
  const g = t.find((s) => s.type === 'goto');
  assert.equal(g.attributes.targetNodeId, end.id);
  assert.equal(g.attributes.type, 'goto');
  // Terminal: no `next` key on the wire, not next:null (see terminals.mjs — the save
  // validator refuses an explicit null; live A/B 2026-08-27).
  assert.ok(!('next' in g), 'goto is a terminal, so next must be absent, not null');
  assert.equal(g.parentKey, start.id);
  // lean: nothing beyond the in-branch envelope (`parent` is the branch scope, as on any branch step)
  assert.deepEqual(Object.keys(g).sort(), ['attributes', 'id', 'name', 'order', 'parent', 'parentKey', 'type']);
});

test('voice_ai_outbound_call: attributes + workflowsActionType INTERNAL (live-verified shape)', () => {
  const ir = { name: 'V', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'v', kind: 'action', type: 'voice_ai_outbound_call', name: 'Voice AI outbound call',
      attributes: { agentId: '6a2632febba50b0bbd1031d2', fromPhoneNumber: '+61400000000' } },
  ] };
  const { autoSaveBody } = compile(ir, ctx());
  const t = autoSaveBody.workflowData.templates[0];
  assert.equal(t.type, 'voice_ai_outbound_call');
  assert.equal(t.workflowsActionType, 'INTERNAL');
  assert.equal(t.attributes.agentId, '6a2632febba50b0bbd1031d2');
  assert.equal(t.attributes.fromPhoneNumber, '+61400000000');
  assert.equal(t.attributes.type, 'voice_ai_outbound_call');
  assert.equal(t.attributes.outboundGuidelines, '');
  assert.deepEqual(t.attributes.__customInputs__, {});
});

test('voice_ai_outbound_call: missing agentId or fromPhoneNumber rejected', () => {
  const missingAgent = { name: 'V', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'v', kind: 'action', type: 'voice_ai_outbound_call', name: 'Voice AI outbound call', attributes: { fromPhoneNumber: '+61400000000' } },
  ] };
  assert.throws(() => compile(missingAgent, ctx()), (e) => e.code === 'MISSING_FIELD');
  const missingPhone = { name: 'V', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'v', kind: 'action', type: 'voice_ai_outbound_call', name: 'Voice AI outbound call', attributes: { agentId: '6a2632febba50b0bbd1031d2' } },
  ] };
  assert.throws(() => compile(missingPhone, ctx()), (e) => e.code === 'MISSING_FIELD');
});

test('Appendix A acceptance: tagged-vip-nurture compiles to 8 steps, correct shape', () => {
  const ir = JSON.parse(readFileSync(join(__dir, 'fixtures/tagged-vip-nurture.ir.json'), 'utf8'));
  const { autoSaveBody, triggerBodies } = compile(ir, ctx());
  const t = autoSaveBody.workflowData.templates;
  assert.equal(t.length, 8);
  const byName = (n) => t.find((s) => s.name === n);
  assert.equal(byName('Has high-value tag?').nodeType, 'condition-node');
  assert.equal(byName('Yes').nodeType, 'branch-yes');
  assert.equal(byName('No').nodeType, 'branch-no');
  // Terminal: no `next` key on the wire, not next:null (see terminals.mjs — the save
  // validator refuses an explicit null; live A/B 2026-08-27).
  assert.ok(!('next' in byName('Tag premium')), 'terminal must omit next entirely, not emit null');
  assert.equal(byName('Tag premium').parent, byName('Yes').id);
  assert.equal(triggerBodies[0].type, 'contact_tag');
  // filter expansion enriches the lean {field,operator,value} into the full UI condition
  // shape, unwrapping the fixture's authored ['VIP'] to the scalar the dispatcher needs, lower-cased as GHL stores tags (the drawer's
  // tag picker shows "Select a tag" for a mixed-case value: live-W29-f-render-contact_tag-BEFORE-mixedcase.json)
  assert.deepEqual(triggerBodies[0].conditions, [{ field: 'tagsAdded', operator: 'index-of-true', value: 'vip', title: 'Tag added', type: 'select', id: 'tag-added' }]);
  assert.equal(autoSaveBody.createdSteps.length, 8);
});

test('empty triggers compile to zero triggerBodies', () => {
  const { triggerBodies, autoSaveBody } = compile({ name: 'W', triggers: [],
    graph: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'A', attributes: { tags: ['x'] } }] }, ctx());
  assert.deepEqual(triggerBodies, []);
  assert.equal(autoSaveBody.workflowData.templates.length, 1);
});

test('invented attribute key fails at compile (ATTR_KEY), not as a blank step', () => {
  const ir = { name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 's', kind: 'action', type: 'sms', name: 'S', attributes: { message: 'hi' } }] };
  assert.throws(() => compile(ir, ctx()), (e) => e.code === 'ATTR_KEY' && /message/.test(e.message) && /body/.test(e.message));
});

test('known + engine + resolver-intent attribute keys pass validation', () => {
  const ir = { name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [
      { ref: 's', kind: 'action', type: 'sms', name: 'S', attributes: { body: 'hi', attachments: [], template_id: 'X' } },
      { ref: 'u', kind: 'action', type: 'assign_user', name: 'U', attributes: { user: 'Jane Doe', user_list: ['UID1'] } },
    ] };
  const { autoSaveBody } = compile(ir, ctx());
  assert.equal(autoSaveBody.workflowData.templates.length, 2);
});

test('internal_notification derives attributes.type from the channel envelope', () => {
  const ir = { name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'n', kind: 'action', type: 'internal_notification', name: 'N',
      attributes: { sms: { body: 'ping', userType: 'assign', attachments: [] } } }] };
  const { autoSaveBody } = compile(ir, ctx());
  assert.equal(autoSaveBody.workflowData.templates[0].attributes.type, 'sms');
});

// The builder's editor form binds to the full per-channel shape; a drifted/partial shape
// fires at runtime but won't OPEN when clicked. The compiler emits the corpus-canonical
// field set per channel (harvested from 180 live steps, 2026-07-15), correctly typed.
const inA = (ir) => compile(ir, ctx()).autoSaveBody.workflowData.templates[0].attributes;

test('internal_notification sms/user: selectedUser coerced to array + full fields', () => {
  const a = inA({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ kind: 'action', type: 'internal_notification', name: 'N',
      attributes: { sms: { body: 'ping', userType: 'user', selectedUser: 'USER123' } } }] });
  assert.equal(a.type, 'sms');
  assert.deepEqual(a.sms.selectedUser, ['USER123'], 'sms selectedUser must be an ARRAY');
  assert.equal(a.sms.body, 'ping');
  assert.equal(a.sms.userType, 'user');
  assert.deepEqual(a.sms.attachments, []);
});

test('internal_notification email: full editable shape (from/userType/subject/html/attachments)', () => {
  const a = inA({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ kind: 'action', type: 'internal_notification', name: 'N',
      attributes: { email: { userType: 'all', subject: 'Hi', html: '<p>x</p>' } } }] });
  assert.equal(a.type, 'email');
  assert.deepEqual(Object.keys(a.email).sort(),
    ['attachments', 'from_email', 'from_name', 'html', 'subject', 'userType']);
  assert.equal(a.email.userType, 'all'); // 'all' only when authored — there is no implicit broadcast (bl-260)
  assert.equal(a.email.subject, 'Hi');
});

test('internal_notification notification: nested type + string selectedUser', () => {
  const a = inA({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ kind: 'action', type: 'internal_notification', name: 'N',
      attributes: { notification: { body: 'hey', title: 'T', userType: 'user', selectedUser: ['U1'] } } }] });
  assert.equal(a.type, 'notification');
  assert.equal(a.notification.type, 'send_notification'); // nested subtype the editor needs
  assert.equal(a.notification.title, 'T');
  assert.equal(a.notification.redirectPage, 'contact');
  assert.equal(a.notification.selectedUser, 'U1', 'notification selectedUser is a STRING (not array)');
});

// ---------------------------------------------------------------------------
// Condition normalizer (2026-07-15 follow-up): the author writes simple INTENT and
// the compiler emits the correct GHL shape per type. A wrong hand-crafted shape
// compiles clean but matches WRONGLY at runtime — these pin the captured-correct shapes.

test('normalizeCondition: tag intent → tags/index-of-true/ARRAY (subType is PLURAL)', () => {
  const n = normalizeCondition({ conditionType: 'contact_detail', tag: 'vip' });
  assert.equal(n.conditionType, 'contact_detail');
  assert.equal(n.conditionSubType, 'tags');
  assert.equal(n.conditionOperator, 'index-of-true');
  assert.deepEqual(n.conditionValue, ['vip']);
  // intent-only key must NOT leak into the stored shape
  assert.ok(!('tag' in n));
});

test('normalizeCondition: not:true tag → index-of-false', () => {
  const n = normalizeCondition({ conditionType: 'contact_detail', tag: 'vip', not: true });
  assert.equal(n.conditionSubType, 'tags');
  assert.equal(n.conditionOperator, 'index-of-false');
  assert.deepEqual(n.conditionValue, ['vip']);
  assert.ok(!('not' in n));
});

test('normalizeCondition: WRONG legacy tag shape (tag/contains/string) is rewritten to correct', () => {
  const n = normalizeCondition({ conditionType: 'contact_detail', conditionSubType: 'tag', conditionOperator: 'contains', conditionValue: 'vip' });
  assert.equal(n.conditionSubType, 'tags');
  assert.equal(n.conditionOperator, 'index-of-true');
  assert.deepEqual(n.conditionValue, ['vip']);
});

test('normalizeCondition: already-correct tag shape round-trips unchanged (idempotent)', () => {
  const input = { conditionType: 'contact_detail', conditionSubType: 'tags', conditionOperator: 'index-of-true', conditionValue: ['vip'] };
  const n = normalizeCondition(input);
  assert.equal(n.conditionSubType, 'tags');
  assert.equal(n.conditionOperator, 'index-of-true');
  assert.deepEqual(n.conditionValue, ['vip']);
});

test('normalizeCondition: opportunity stage intent → pipelineStageId/==/string', () => {
  const n = normalizeCondition({ conditionType: 'opportunities', stage: 'STAGE_ID_123' });
  assert.equal(n.conditionType, 'opportunities');
  assert.equal(n.conditionSubType, 'pipelineStageId');
  assert.equal(n.conditionOperator, '==');
  assert.equal(n.conditionValue, 'STAGE_ID_123'); // a STRING, not an array
  assert.ok(!('stage' in n));
});

test('normalizeCondition: opportunity stage — resolved conditionValue (an id) wins over the raw stage name', () => {
  // resolve.mjs writes the resolved id into conditionValue before compile
  const n = normalizeCondition({ conditionType: 'opportunities', stage: 'Booked', conditionValue: 'STAGE_ID_XYZ' });
  assert.equal(n.conditionValue, 'STAGE_ID_XYZ');
});

// Opportunity-stage ALIAS canonicalization. Confirmed live 2026-07-16 on workflow
// "08 Deposit Paid Handler" (37d8de74): a stage condition authored with the singular
// type + snake_case subType compiled AND published clean, but the branch was dead at
// runtime and rendered a blank "Select" in the builder. GHL only maps the plural
// type + camelCase subType back to a known field, so every accepted spelling must
// canonicalize to opportunities/pipelineStageId before it is stored.
for (const [label, authored] of [
  ['singular type + snake_case subType (the live-confirmed break)',
    { conditionType: 'opportunity', conditionSubType: 'pipeline_stage_id', conditionValue: 'STAGE_ID_123' }],
  ['lean IR: opportunity_stage + field:pipeline_stage',
    { conditionType: 'opportunity_stage', field: 'pipeline_stage', conditionValue: 'STAGE_ID_123' }],
  ['lean IR: opportunities + field:pipelineStageId',
    { conditionType: 'opportunities', field: 'pipelineStageId', conditionValue: 'STAGE_ID_123' }],
  ['singular type + stage intent key',
    { conditionType: 'opportunity', stage: 'STAGE_ID_123' }],
]) {
  test(`normalizeCondition: opp-stage alias → canonical shape — ${label}`, () => {
    const n = normalizeCondition(authored);
    assert.equal(n.conditionType, 'opportunities');
    assert.equal(n.conditionSubType, 'pipelineStageId');
    assert.equal(n.conditionOperator, '==');
    assert.equal(n.conditionValue, 'STAGE_ID_123'); // a STRING, not an array
    // intent-only authoring keys must not survive into the stored condition
    assert.ok(!('stage' in n));
    assert.ok(!('field' in n));
  });
}

test('expandCondition: opp-stage alias emits the full canonical envelope', () => {
  const out = expandCondition({ conditionType: 'opportunity', conditionSubType: 'pipeline_stage_id', conditionValue: 'STAGE_ID_123' }, ctx());
  assert.equal(out.conditionType, 'opportunities');
  assert.equal(out.conditionSubType, 'pipelineStageId');
  assert.equal(out.conditionOperator, '==');
  assert.equal(out.conditionValue, 'STAGE_ID_123');
  assert.equal(out.ifElseNodeId, '');
  assert.equal(out.isWait, false);
  assert.ok(out.__conditionId);
  assert.deepEqual(out.nestedDropdownTypes, IFELSE_NESTED_DROPDOWN_TYPES);
  assert.deepEqual(out.allowIsOperatorTypes, IFELSE_ALLOW_IS_OPERATOR_TYPES);
  // opportunities conditions do NOT carry the contact_detail-only __customFieldType__
  assert.ok(!('__customFieldType__' in out));
});

test('COND_SHAPE lint: a dead opp-stage shape hard-fails instead of saving silently', () => {
  // Defence in depth for any path that reaches expandCondition without canonicalizing:
  // these two spellings publish clean but never evaluate, so fail at compile instead.
  assert.throws(
    () => expandCondition({ conditionType: 'opportunity', conditionSubType: 'somethingElse', conditionValue: 'X' }, ctx()),
    (e) => e.code === 'COND_SHAPE' && /opportunities/.test(e.message));
  assert.throws(
    () => expandCondition({ conditionType: 'contact_detail', conditionSubType: 'pipeline_stage_id', conditionValue: 'X' }, ctx()),
    (e) => e.code === 'COND_SHAPE' && /pipelineStageId/.test(e.message));
});

test('normalizeCondition: trigger identity → trigger/==/value', () => {
  const n = normalizeCondition({ conditionType: 'trigger', conditionValue: 'TRIG_1' });
  assert.equal(n.conditionType, 'trigger');
  assert.equal(n.conditionOperator, '==');
  assert.equal(n.conditionValue, 'TRIG_1');
});

test('normalizeCondition: custom text field → contain + lowercased value', () => {
  const n = normalizeCondition({ conditionType: 'contact_detail', conditionSubType: 'FIELD_ID', conditionValue: 'Treatment' });
  assert.equal(n.conditionSubType, 'FIELD_ID');
  assert.equal(n.conditionOperator, 'contain');
  assert.equal(n.conditionValue, 'treatment');
});

test('normalizeCondition: number/date field keeps == and does NOT lowercase', () => {
  const n = normalizeCondition({ conditionType: 'contact_detail', conditionSubType: 'FIELD_ID', conditionOperator: '==', conditionValue: 'ABC' });
  assert.equal(n.conditionOperator, '==');
  assert.equal(n.conditionValue, 'ABC');
});

test('engine exports the 10-item UI-hint arrays (matches the live capture)', () => {
  assert.deepEqual(ENGINE_NESTED, IFELSE_NESTED_DROPDOWN_TYPES);
  assert.deepEqual(ENGINE_ALLOW_IS, IFELSE_ALLOW_IS_OPERATOR_TYPES);
  assert.equal(ENGINE_NESTED.length, 10);
  assert.equal(ENGINE_ALLOW_IS.length, 10);
});

test('compile: opportunity-stage if_else condition gets the correct stored shape', () => {
  const ir = {
    name: 'Stage gate', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [
      { kind: 'if_else', name: 'Which stage?', branches: [
        { name: 'Won', conditions: [{ conditionType: 'opportunities', stage: 'STAGE_WON' }], then: [
          { kind: 'action', type: 'add_contact_tag', name: 'Tag won', attributes: { tags: ['won'] } } ] },
        { name: 'None', else: true, then: [] },
      ] },
    ],
  };
  const { autoSaveBody } = compile(ir, ctx());
  const container = autoSaveBody.workflowData.templates.find((s) => s.name === 'Which stage?');
  const cond = container.attributes.branches[0].segments[0].conditions[0];
  assert.equal(cond.conditionType, 'opportunities');
  assert.equal(cond.conditionSubType, 'pipelineStageId');
  assert.equal(cond.conditionOperator, '==');
  assert.equal(cond.conditionValue, 'STAGE_WON');
  // opportunities conditions do NOT carry the contact_detail-only __customFieldType__
  assert.ok(!('__customFieldType__' in cond));
});

test('email sender: ctx.senderDefault overrides the location fallback when the node omits from_*', () => {
  const ir = { triggers: [{ type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'e', type: 'email', name: 'Mail', attributes: { subject: 'Hi', html: '<p>x</p>' } }] };
  const built = compile(ir, { ...ctx(),
    senderDefault: { from_name: '{{ custom_values.sender_name }}', from_email: '{{ custom_values.sender_email }}' } });
  const email = built.autoSaveBody.workflowData.templates.find((t) => t.type === 'email');
  assert.equal(email.attributes.from_name, '{{ custom_values.sender_name }}');
  assert.equal(email.attributes.from_email, '{{ custom_values.sender_email }}');
});

// The drawer's own option list (Wait.ts:1588 startAfterTypeOptions, bundle-2026-08-21-3) maps the
// plural LABEL "hours" to the VALUE 'hour', so seconds|minutes|hour|days are the only values the UI
// can ever write. Stored workflows nonetheless contain both spellings (startAfter blocks across
// corpus+sniffs: minutes x71, days x10, hours x4, hour x1) — a stored 'hours' therefore came from an
// API write, not the drawer, which is exactly the population where accepted-but-inert values live.
// So 'hours' is accepted with a warning, an unknown unit is refused outright.
test('wait units: seconds/minutes/hour/days accepted; hours warns; anything else is WAIT_UNIT', () => {
  const ir = (unit) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'w', kind: 'wait', name: 'Wait', config: { unit, value: 5, when: 'after' } }] });
  for (const unit of ['seconds', 'minutes', 'hour', 'days']) assert.doesNotThrow(() => compile(ir(unit), ctx()), unit);
  const warns = [];
  compile(ir('hours'), { ...ctx(), warn: (m) => warns.push(m) });
  assert.ok(warns.some((w) => /WAIT_UNIT_SOFT/.test(w)), JSON.stringify(warns));
  assert.throws(() => compile(ir('fortnights'), ctx()), (e) => e.code === 'WAIT_UNIT');
});

// F5-17: a trigger's id is server-minted on the POST, which happens AFTER the auto-save carrying
// the graph — so an if_else routing on "which trigger fired" had no id to point at and could not
// be authored in one build. The IR can now name the trigger by ref.
test('trigger-identity routing: {conditionType:"trigger", trigger:"<ref>"} resolves to a minted placeholder id', () => {
  const ir = { name: 'Router', triggers: [
    { ref: 'booked', type: 'call_status', name: 'Booked', filters: [{ field: 'custom_disposition', value: ['Booked'] }] },
    { ref: 'na', type: 'call_status', name: 'No Answer', filters: [{ field: 'custom_disposition', value: ['No Answer'] }] } ],
    graph: [{ ref: 'r', kind: 'if_else', name: 'Which call?', branches: [
      { ref: 'b1', name: 'Booked', conditions: [{ conditionType: 'trigger', trigger: 'booked' }], then: [] },
      { ref: 'b2', name: 'Else', else: true, then: [] } ] }] };
  const out = compile(ir, ctx());
  const booked = out.triggerBodies.find((t) => t.name === 'Booked');
  assert.ok(booked._placeholderId, 'every trigger body carries the placeholder it was minted');
  assert.equal(out._triggerRefs.get('booked'), booked._placeholderId);
  const cond = out._templates.find((t) => t.type === 'if_else').attributes.branches[0].segments[0].conditions[0];
  assert.equal(cond.conditionType, 'trigger');
  assert.equal(cond.conditionValue, booked._placeholderId);
});

test('a trigger ref that names no trigger is REF_DANGLING, not a silently dead branch', () => {
  const ir = { name: 'R', triggers: [{ ref: 'booked', type: 'call_status', name: 'B', filters: [] }],
    graph: [{ ref: 'r', kind: 'if_else', name: 'G', branches: [
      { ref: 'b1', name: 'B', conditions: [{ conditionType: 'trigger', trigger: 'ghost' }], then: [] },
      { ref: 'b2', name: 'E', else: true, then: [] } ] }] };
  assert.throws(() => compile(ir, ctx()), (e) => e.code === 'REF_DANGLING' && /ghost/.test(e.message));
});

// The builder's addPredeterminedIdIfRequired (TriggerMain.ts:701) sets predeterminedId ONLY for
// inbound_webhook and resets it to '' for everything else. Sending it everywhere would be an
// off-dialect guess, so the engine matches the builder exactly.
test('predeterminedId is sent for inbound_webhook only — the one type the builder predetermines', () => {
  const ir = { name: 'W', triggers: [
    { ref: 'hook', type: 'inbound_webhook', name: 'Hook', filters: [] },
    { ref: 'tag', type: 'contact_tag', name: 'Tagged', filters: [] } ],
    graph: [{ ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'T', attributes: { tags: ['x'] } }] };
  const out = compile(ir, ctx());
  const hook = out.triggerBodies.find((t) => t.name === 'Hook');
  const tag = out.triggerBodies.find((t) => t.name === 'Tagged');
  assert.equal(hook.predeterminedId, hook._placeholderId);
  assert.equal(tag.predeterminedId, undefined, 'a non-webhook trigger must not declare one');
  assert.ok(tag._placeholderId, 'but it still gets a placeholder for routing');
});

// The specific_date wait had no builder branch at all, so a date-field wait could only be written
// as raw attributes — and a real build authored `timePeriodInputMode`, which belongs to TIME
// delays, producing a wait that stored clean and did nothing.
test('specific_date wait: dynamic mode compiles the drawer shape from a lean intent; the wrong-mode key is refused', () => {
  const ir = (attrs) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'w', kind: 'wait', name: 'Until callback', waitType: 'specific_date', attributes: attrs }] });
  const { autoSaveBody } = compile(ir({ dynamicSpecificDate: '{{contact.next_callback_on}}', specificDateProceed: 'before', specificDateOffsetHours: 1 }), ctx());
  const a = autoSaveBody.workflowData.templates.find((t) => t.type === 'wait').attributes;
  assert.deepEqual(
    { mode: a.specificDateInputMode, dyn: a.dynamicSpecificDate, proceed: a.specificDateProceed,
      d: a.specificDateOffsetDays, h: a.specificDateOffsetHours, m: a.specificDateOffsetMinutes, passed: a.specificDatePassed },
    { mode: 'dynamic', dyn: '{{contact.next_callback_on}}', proceed: 'before', d: 0, h: 1, m: 0, passed: 'skip' });
  assert.throws(() => compile(ir({ specificDate: '2026-09-01', timePeriodInputMode: 'dynamic' }), ctx()),
    (e) => e.code === 'WAIT_SPECIFIC_DATE' && /timePeriodInputMode belongs to TIME delays/.test(e.message));
});

test("GHL's own specific-date rules are ported: no time, a non-merge-tag dynamic date, and a zero offset are all refused", () => {
  const build = (attrs) => compile({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'w', kind: 'wait', name: 'W', waitType: 'specific_date', attributes: attrs }] }, ctx());
  // standard mode with no hour/period — checkForSpecificDateError
  assert.throws(() => build({ specificDate: '2026-09-01' }), (e) => e.code === 'REQUIRED_FIELD');
  // dynamic mode whose value is not a merge tag
  assert.throws(() => build({ dynamicSpecificDate: 'next tuesday' }), (e) => e.code === 'REQUIRED_FIELD' || /merge tag/.test(e.message));
  // before/after with every offset zero — checkForDateOffsetError
  assert.throws(() => build({ dynamicSpecificDate: '{{x}}', specificDateProceed: 'before',
    specificDateOffsetDays: 0, specificDateOffsetHours: 0, specificDateOffsetMinutes: 0 }),
    (e) => /offset/.test(e.message));
  // specific_step with no step
  assert.throws(() => build({ dynamicSpecificDate: '{{x}}', specificDatePassed: 'specific_step' }),
    (e) => e.code === 'REQUIRED_FIELD');
  // and a complete one compiles
  assert.doesNotThrow(() => build({ specificDate: '2026-09-01', specificTimeHour: 9, specificTimePeriod: 'AM' }));
});

// T1-4 residue: the drawer's "Assigned owners" block was absent from the allowlist, so the
// builder's own fields were reported as dropped and could not be authored at all.
test('in-app notification: assignedOwners defaults on assign, alsoNotify* pass through, nothing warns', () => {
  const warns = [];
  const a = (attrs) => {
    const { autoSaveBody } = compile({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
      graph: [{ ref: 'n', kind: 'action', type: 'internal_notification', name: 'Ping', attributes: attrs }] }, { ...ctx(), warn: (m) => warns.push(m) });
    return autoSaveBody.workflowData.templates.find((t) => t.type === 'internal_notification').attributes.notification;
  };
  const assign = a({ type: 'notification', notification: { body: 'b', title: 'T', userType: 'assign' } });
  assert.deepEqual(assign.assignedOwners, ['contact_owner'], 'the drawer defaults Contact owner when switching to assign');
  const explicit = a({ type: 'notification', notification: { body: 'b', title: 'T', userType: 'assign', assignedOwners: ['opportunity_owner'], alsoNotifyContactFollowers: true } });
  assert.deepEqual(explicit.assignedOwners, ['opportunity_owner']);
  assert.equal(explicit.alsoNotifyContactFollowers, true);
  const all = a({ type: 'notification', notification: { body: 'b', title: 'T', userType: 'all', assignedOwners: ['contact_owner'] } });
  assert.equal('assignedOwners' in all, false, 'cleared on any other userType so state cannot leak');
  assert.ok(!warns.some((w) => /NOTIFICATION_KEY_DROPPED/.test(w)), warns.join('\n'));
});

// F5-29: the note drawer has exactly ten swatches. An off-palette hex saves and renders, but the
// swatch row shows nothing selected — a one-digit typo is invisible until someone opens the step.
test('add_notes: an off-palette hex warns with the nearest swatch named; palette members are silent', () => {
  const warns = [];
  const build = (color) => compile({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'n', kind: 'action', type: 'add_notes', name: 'Note', attributes: { html: 'x', color } }] }, { ...ctx(), warn: (m) => warns.push(m) });
  build('#CEF9FE');
  assert.ok(warns.some((w) => /COUPLED_SOFT/.test(w) && /#CFF9FE/.test(w)), warns.join('\n'));
  warns.length = 0;
  build('#CFF9FE'); build('#FEF0C7');
  assert.deepEqual(warns, []);
});

// F5-33: three workflows passed check_workflow with 0 errors and were refused by the publish PUT.
// One reason was appointmentCondition:'appointment' — a natural-looking guess that saves and then
// cannot be published. It is the PAST-TIME behaviour, not "which appointment".
test("appointmentCondition: 'appointment' is refused at compile, naming the real four values", () => {
  const build = (appointmentCondition) => compile({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'w', kind: 'wait', name: 'W', waitType: 'appointment',
      attributes: { type: 'appointment', appointmentCondition, appointmentStartAfter: { when: 'before', type: 'hours', value: 1 } } }] }, ctx());
  assert.throws(() => build('appointment'),
    (e) => e.code === 'WAIT_APPOINTMENT_CONDITION'
        && /skip \| next \| specific-step \| exit/.test(e.message)
        && /PAST-TIME behaviour/.test(e.message));
  for (const ok of ['skip', 'next', 'exit']) assert.doesNotThrow(() => build(ok), ok);
});

// `template_id: "none"` is the BUILDER's inline-mode switch, and this handler's own comment says a
// literal "none" errors — but `if (a.template_id)` is truthy for it, so the step was emitted with
// template_id:"none" and GHL's asset validator faults it exactly like a bogus id:
// "Referenced Email Template does not exist or does not belong to this location"
// (proven live 2026-09-12, knowledge/sniffs/live-2026-09-12-peer-batch2; omitting the key is clean).
test('an email authored with template_id "none" compiles to the INLINE shape, not a dead template ref', () => {
  const ir = { name: 'E', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'e', kind: 'action', type: 'email', name: 'Mail', attributes: { subject: 'S', html: '<p>hi</p>', template_id: 'none' } },
  ] };
  const { autoSaveBody } = compile(ir, ctx());
  const step = autoSaveBody.workflowData.templates.find((s) => s.type === 'email');
  assert.equal('template_id' in step.attributes, false, 'the literal "none" must never reach the wire');
  assert.equal('templatesource' in step.attributes, false);
  assert.equal(step.attributes.html, '<p>hi</p>');
});

test('an email with a REAL template_id still compiles to the template shape', () => {
  const ir = { name: 'E', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'e', kind: 'action', type: 'email', name: 'Mail', attributes: { subject: 'S', template_id: '6a2632febba50b0bbd1031d2' } },
  ] };
  const step = compile(ir, ctx()).autoSaveBody.workflowData.templates.find((s) => s.type === 'email');
  assert.equal(step.attributes.template_id, '6a2632febba50b0bbd1031d2');
  assert.equal(step.attributes.templatesource, 'email-builder');
});

// wave22: a branching wait's timeout is the author's `timeout`. A user_replied wait's attributes carry the drawer's seed
// startAfter {minutes, 0} (Wait.ts:583-586); spread after the timeout it silently replaced it, and the builder then shows
// Timeout OFF on a wait that branches (live 2026-09-29, knowledge sniffs/workflows-wave1-2026-09-25/ui/walk-w22-render-eed39b62.json).
const urWait = (over = {}) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 'w', kind: 'wait', waitType: 'user_replied', name: 'Wait for staff',
    attributes: { type: 'user_replied', channel: ['any_channel'], repliedBy: ['any_user'], startAfter: { type: 'minutes', value: 0, when: 'after' } },
    timeout: { unit: 'days', value: 1 }, onEvent: [{ ref: 'y', kind: 'action', type: 'add_contact_tag', name: 'Y', attributes: { tags: ['y'] } }],
    onTimeout: [{ ref: 'n', kind: 'action', type: 'add_contact_tag', name: 'N', attributes: { tags: ['n'] } }], ...over }] });
test('branching wait: the author\'s timeout wins over an attributes.startAfter seed', () => {
  const c = compile(urWait(), ctx()).autoSaveBody.workflowData.templates.find((s) => s.type === 'wait');
  assert.deepEqual(c.attributes.startAfter, { type: 'days', value: 1, when: 'after' });
});
test('branching wait: a timeout of 0 is refused (the drawer refuses to save it and shows the toggle off)', () => {
  assert.throws(() => compile(urWait({ timeout: { unit: 'minutes', value: 0 } }), ctx()), /WAIT_TIMEOUT|timeout/i);
  const noTimeout = urWait(); delete noTimeout.graph[0].timeout;
  assert.throws(() => compile(noTimeout, ctx()), /WAIT_TIMEOUT|timeout/i);
});
test('CONTROL: a branching reply wait with a positive timeout compiles unchanged', () => {
  const ir = { name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
    { ref: 'sms', kind: 'action', type: 'sms', name: 'Ask', attributes: { body: 'Reply YES' } },
    { ref: 'w', kind: 'wait', waitType: 'reply', name: 'Wait for reply', reply: { steps: ['sms'], labels: ['Ask'] }, timeout: { unit: 'hours', value: 2 },
      onEvent: [{ ref: 'y', kind: 'action', type: 'add_contact_tag', name: 'Y', attributes: { tags: ['y'] } }],
      onTimeout: [{ ref: 'n', kind: 'action', type: 'add_contact_tag', name: 'N', attributes: { tags: ['n'] } }] }] };
  const c = compile(ir, ctx()).autoSaveBody.workflowData.templates.find((s) => s.type === 'wait');
  assert.deepEqual(c.attributes.startAfter, { type: 'hours', value: 2, when: 'after' });
});

// wave22 (completeness sweep 2026-09-29 §3 #5): emailAttributes built a fixed key set, so "send to associated contacts"
// (emailRecipients + associationLabels, Email.ts:108-164) and the linked-snippet attachment snapshot vanished silently.
const emailIR = (attrs) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 'e', kind: 'action', type: 'email', name: 'Mail', attributes: { subject: 'S', html: '<p>x</p>', ...attrs } }] });
const emailOf = (ir, c = ctx()) => compile(ir, c).autoSaveBody.workflowData.templates.find((s) => s.type === 'email').attributes;
test('email: emailRecipients, associationLabels and linkedSnippetAttachmentUrls reach the wire', () => {
  const a = emailOf(emailIR({ emailRecipients: 'all_associated_contacts', associationLabels: [{ associationId: 'ASSOC1' }, { associationId: 'ASSOC2', label: 'Manager' }],
    linkedSnippetAttachmentUrls: ['https://x.test/a.pdf'] }));
  assert.equal(a.emailRecipients, 'all_associated_contacts');
  assert.deepEqual(a.associationLabels, [{ associationId: 'ASSOC1' }, { associationId: 'ASSOC2', label: 'Manager' }]);
  assert.deepEqual(a.linkedSnippetAttachmentUrls, ['https://x.test/a.pdf']);
});
test('email: an unknown emailRecipients mode is refused with the four real ones named', () => {
  assert.throws(() => emailOf(emailIR({ emailRecipients: 'everyone' })), /enrolled_contacts.*most_recently_associated.*earliest_associated.*all_associated_contacts/);
});
test('email: a fan-out mode with no association label warns (the drawer flags it outside Company workflows)', () => {
  const warns = []; emailOf(emailIR({ emailRecipients: 'most_recently_associated' }), { ...ctx(), warn: (w) => warns.push(w) });
  assert.ok(warns.some((w) => /associationLabels/.test(w)), JSON.stringify(warns));
});
test('CONTROL: an email with none of these keys compiles without them', () => {
  const a = emailOf(emailIR({}));
  for (const k of ['emailRecipients', 'associationLabels', 'linkedSnippetAttachmentUrls']) assert.equal(k in a, false, k);
});

// wave22 (completeness sweep 2026-09-29 §3 #10): internal_notification email/sms/whatsapp dropped the drawer's own
// recipient keys — followers toggles (FollowerToggleSection.vue), assigned owners (Email.ts:299-320, SMS.ts:262-266,
// WhatsApp.ts:64-72) and the internal email's bcc (SendEmail.vue:171-216).
const notifIR = (channel, b) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 'n', kind: 'action', type: 'internal_notification', name: 'Notify', attributes: { type: channel, [channel]: b } }] });
const notifOf = (ir, warns = []) => compile(ir, { ...ctx(), warn: (w) => warns.push(w) }).autoSaveBody.workflowData.templates.find((s) => s.type === 'internal_notification').attributes;
test('internal_notification email/sms/whatsapp keep assigned owners + follower toggles; email keeps bcc', () => {
  for (const ch of ['email', 'sms', 'whatsapp']) {
    const warns = [];
    const a = notifOf(notifIR(ch, { userType: 'assign', assignedOwners: ['contact_owner', 'opportunity_owner'], alsoNotifyContactFollowers: true,
      alsoNotifyOpportunityFollowers: true, ...(ch === 'email' ? { subject: 's', html: '<p>h</p>', bcc: '{{custom_values.ops_inbox}}' } : { body: 'b' }) }), warns);
    assert.deepEqual(a[ch].assignedOwners, ['contact_owner', 'opportunity_owner'], ch);
    assert.equal(a[ch].alsoNotifyContactFollowers, true, ch); assert.equal(a[ch].alsoNotifyOpportunityFollowers, true, ch);
    if (ch === 'email') assert.equal(a.email.bcc, '{{custom_values.ops_inbox}}');
    assert.deepEqual(warns.filter((w) => /NOTIFICATION_KEY_DROPPED/.test(w)), [], ch);
  }
});
test('internal_notification sms/email/whatsapp assign with no owners stamps none (undefined = contact owner in the builder)', () => {
  assert.equal('assignedOwners' in notifOf(notifIR('sms', { userType: 'assign', body: 'b' })).sms, false);
});
test('internal_notification whatsapp refuses a userType the drawer cannot produce', () => {
  assert.throws(() => notifOf(notifIR('whatsapp', { userType: 'all', body: 'b' })), /whatsapp.*assign.*user/i);
});
test('CONTROL: a particular-user email notification carries no owner/follower keys', () => {
  const a = notifOf(notifIR('email', { userType: 'user', selectedUser: ['U1'], subject: 's', html: '<p>h</p>' }));
  for (const k of ['assignedOwners', 'alsoNotifyContactFollowers', 'bcc']) assert.equal(k in a.email, false, k);
});

// wave22 (completeness sweep 2026-09-29 §3 #9): a 3-path split defaulted to 33/33/33 = 99, which the drawer marks red
// (Split.ts randomSplitWeightageInvalid: the total must be exactly 100); no 5-path cap (MAX_TRANSITION_COUNT); stale
// modes accepted though the drawer offers only random-split.
const splitIR = (paths, extra = {}) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 's', kind: 'split', name: 'Split', paths: paths.map((p, i) => ({ ref: `p${i}`, name: `Path ${i}`, then: [], ...p })), ...extra }] });
const weightsOf = (ir) => { const c = compile(ir, ctx()).autoSaveBody.workflowData.templates.find((t) => t.type === 'workflow_split');
  return c.attributes.paths.map((p) => c.attributes.extras.weightDistribution[p.id]); };
test('split: default weights total exactly 100 (remainder on the last path)', () => {
  assert.deepEqual(weightsOf(splitIR([{}, {}, {}])), [33, 33, 34]);
  assert.deepEqual(weightsOf(splitIR([{}, {}])), [50, 50]);
  assert.equal(weightsOf(splitIR([{}, {}, {}, {}, {}, ])).reduce((a, b) => a + b, 0), 100);
});
test('split: more than 5 paths, a stale mode, or authored weights not totalling 100 are refused', () => {
  // w6c-4 (plan Task 4): up to 10 paths; a split may now be even, weighted or random (even-split is valid); a bogus mode is refused.
  assert.throws(() => compile(splitIR(Array.from({ length: 11 }, () => ({}))), ctx()), /10/);
  assert.throws(() => compile(splitIR([{}, {}], { condition: 'bogus-split' }), ctx()), /bogus-split/);
  assert.throws(() => compile(splitIR([{ weight: 60 }, { weight: 30 }], { mode: 'weighted' }), ctx()), /100/);
});
test('CONTROL: authored weights totalling 100 compile as written', () => {
  assert.deepEqual(weightsOf(splitIR([{ weight: 70 }, { weight: 30 }], { mode: 'weighted' })), [70, 30]);
  // w6c-4 (plan Task 4): weights are whole percentages summing to 100; a fraction is refused (split-modes.test).
  assert.deepEqual(weightsOf(splitIR([{ weight: 33 }, { weight: 33 }, { weight: 34 }], { mode: 'weighted' })), [33, 33, 34]);
});

// wave23 W23-1 (completeness sweep 2026-09-29 §4 #24): the drawer writes skills, mcpConnections, templateId and
// disableToolOutputGuards on an ai_agent (models/actions/AIAgent.ts; hooks/use-agent-skill-attachment.ts). The 7-key
// example made ATTR_KEY refuse all four at compile, and the gate refuse builder-made agents on publish/edit.
const agentIR = (attrs) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 'a', kind: 'action', type: 'ai_agent', name: 'Agent', attributes: { prompt: 'Answer {{contact.first_name}}', outputFormat: 'text', ...attrs } }] });
const agentOf = (ir, c = ctx()) => compile(ir, c).autoSaveBody.workflowData.templates.find((s) => s.type === 'ai_agent').attributes;
const BEFORE = Date.parse('2026-10-01T00:00:00Z'), AFTER = Date.parse('2026-10-28T00:00:00Z'); // AFTER is past the 2026-10-27T16:00Z skills gate
test('ai_agent: skills, mcpConnections, templateId and disableToolOutputGuards compile through verbatim', () => {
  const skills = [{ id: 'builtin:web_search', name: 'Web search' }, { id: '6650aa11bb22cc33dd44ee55', name: 'Refunds' }];
  const mcp = [{ connectionId: 'c1', name: 'Docs', serverUrl: 'https://mcp.x.test', selectedTools: ['search'] }];
  const a = agentOf(agentIR({ skills, mcpConnections: mcp, templateId: 'tpl_1', disableToolOutputGuards: true }), { ...ctx(), now: AFTER });
  assert.deepEqual(a.skills, skills); assert.deepEqual(a.mcpConnections, mcp);
  assert.equal(a.templateId, 'tpl_1'); assert.equal(a.disableToolOutputGuards, true);
});
test('ai_agent: an invented key is still refused (ATTR_KEY guard stays armed)', () => {
  assert.throws(() => agentOf(agentIR({ skillz: [] })), (e) => e.code === 'ATTR_KEY' && /skillz/.test(e.message));
});
test('ai_agent skills: >10, a bad shape, an extra key and a duplicate id are refused', () => {
  const s = (n) => Array.from({ length: n }, (_, i) => ({ id: `builtin:k${i}`, name: `K${i}` }));
  assert.doesNotThrow(() => agentOf(agentIR({ skills: s(10) }), { ...ctx(), now: AFTER }));
  for (const bad of [s(11), 'builtin:x', [{ id: '', name: 'x' }], [{ id: 'builtin:x' }], [{ id: 'builtin:x', name: 'x', extra: 1 }],
    [{ id: 'builtin:x', name: 'x' }, { id: 'builtin:x', name: 'y' }]])
    assert.throws(() => agentOf(agentIR({ skills: bad })), (e) => e.code === 'AGENT_SKILLS', JSON.stringify(bad));
});
// w6c-7 (bl-787): the skills gate moved to 2026-10-27T16:00Z (RL). Before it skills are REFUSED, not warned; after it they are accepted.
test('ai_agent skills are refused before 2026-10-27T16:00Z (the builder hides Skills) and accepted after', () => {
  const sk = [{ id: 'builtin:x', name: 'X' }];
  assert.throws(() => agentOf(agentIR({ skills: sk }), { ...ctx(), now: BEFORE }), (e) => e.code === 'AGENT_SKILLS_GATE');
  assert.deepEqual(agentOf(agentIR({ skills: sk }), { ...ctx(), now: AFTER }).skills, sk);
});
test('ai_agent: mcpConnections / templateId / disableToolOutputGuards shapes are checked; tools+MCP over 10 warns', () => {
  assert.throws(() => agentOf(agentIR({ mcpConnections: [{ name: 'no id' }] })), (e) => e.code === 'AGENT_MCP');
  assert.throws(() => agentOf(agentIR({ templateId: 7 })), (e) => e.code === 'AGENT_TEMPLATE');
  assert.throws(() => agentOf(agentIR({ disableToolOutputGuards: 'yes' })), (e) => e.code === 'AGENT_GUARDS');
  const w = []; const mcp = Array.from({ length: 11 }, (_, i) => ({ connectionId: `c${i}`, name: `M${i}`, serverUrl: 'https://m.x.test', selectedTools: [] }));
  agentOf(agentIR({ mcpConnections: mcp }), { ...ctx(), warn: (m) => w.push(m) });
  assert.ok(w.some((m) => /11 tools \+ MCP/.test(m)), JSON.stringify(w));
});
test('CONTROL: an ai_agent with none of the four keys compiles without them and without a skills warning', () => {
  const w = []; const a = agentOf(agentIR({}), { ...ctx(), now: BEFORE, warn: (m) => w.push(m) });
  for (const k of ['skills', 'mcpConnections', 'templateId', 'disableToolOutputGuards']) assert.equal(k in a, false, k);
  assert.equal(w.filter((m) => /skill/i.test(m)).length, 0);
});

// wave23 W23-2 (completeness sweep 2026-09-29 §4 #25-26): lookup/from-lookup/format_row keys were refused as invented,
// and the only "required" check was oAuthId — a key the builder never writes — so a Sheets step with no account compiled
// clean. The engine now enforces GoogleSheetsApi.hasErrors (GoogleSheetsApi.ts:193-386).
const G = { account: { id: 'acc1', name: 'A' }, drive: { id: 'd1', name: 'D' }, spreadsheet: { id: 's1', name: 'S' }, sheet: { id: 'sh1', name: 'Sh' } };
const sheetsIR = (attrs) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }], graph: [
  { ref: 'g', kind: 'action', type: 'google_sheets', name: 'Sheet', attributes: { ...G, ...attrs } }] });
const sheetsOf = (ir, c = ctx()) => compile(ir, c).autoSaveBody.workflowData.templates.find((s) => s.type === 'google_sheets').attributes;
const act = (id) => ({ action: { id, name: id } });
test('google_sheets: complete lookup, from-lookup and format_row steps compile with their keys', () => {
  const lk = sheetsOf(sheetsIR({ ...act('lookup_row'), lookupColumns: { main: { column: 'A', value: '{{contact.email}}' }, extra: { column: 'B', value: 'x' } },
    options: { lookupSearchMethod: 'bottom_to_top', lookupCaseSensitive: false }, sheetHeaders: ['Email', 'Name'] }));
  assert.deepEqual(lk.lookupColumns.extra, { column: 'B', value: 'x' });
  const fl = sheetsOf(sheetsIR({ ...act('update_row_from_lookup'), lookupStep: { label: '#1 L', value: 'L1', id: 'L1', stepIndex: 1 }, columnRange: ['A', 'B'], values: ['1', ''] }));
  assert.equal(fl.lookupStep.stepIndex, 1);
  const fr = sheetsOf(sheetsIR({ ...act('format_row'), targetRow: '2, 4-6', formatting: { bold: true, backgroundColor: '#FFF2CC', fontSize: 12 } }));
  assert.deepEqual(fr.formatting, { bold: true, backgroundColor: '#FFF2CC', fontSize: 12 });
});
test('google_sheets: each GHL save rule refuses (SHEETS_INCOMPLETE) with the failing field named', () => {
  const cases = [
    [{ ...act('create_row'), account: { id: '', name: '' }, columnRange: ['A', 'B'], values: ['x'] }, /account\.id is empty/],
    [{ ...act('create_row'), sheet: undefined, columnRange: ['A', 'B'], values: ['x'] }, /sheet\.id is empty/],
    [{ action: { id: '' }, columnRange: ['A', 'B'], values: ['x'] }, /action\.id is empty/],
    [{ ...act('create_row'), columnRange: ['A'], values: ['x'] }, /columnRange/],
    [{ ...act('create_row'), columnRange: ['A', 'B'], values: ['', ''] }, /values needs/],
    [{ ...act('lookup_row'), options: { createOnEmptyLookup: true }, lookupColumns: { main: { column: 'A', value: 'v' } } }, /columnRange/],
    [{ ...act('update_row'), columnRange: ['A', 'B'], values: ['x'], targetRow: '2-3' }, /not a row number/],
    [{ ...act('remove_row'), targetRow: '1' }, /data row above 1/],
    [{ ...act('lookup_multiple_rows'), lookupColumns: { main: { column: 'A', value: 'v' } } }, /rowCount/],
    [{ ...act('lookup_row'), lookupColumns: { main: { column: 'A' } } }, /Lookup Value is missing/],
    [{ ...act('lookup_row'), lookupColumns: { main: { column: 'A', value: 'v' }, extra: { column: 'A', value: 'w' } } }, /cannot be the same/],
    [{ ...act('format_row'), targetRow: '2', formatting: {} }, /at least one option/],
    [{ ...act('format_row'), targetRow: '2', formatting: { fontSize: 401 } }, /1-400/],
    [{ ...act('format_row'), targetRow: '2', formatting: { textColor: 'red' } }, /theme token/],
  ];
  for (const [attrs, re] of cases)
    assert.throws(() => sheetsOf(sheetsIR(attrs)), (e) => e.code === 'SHEETS_INCOMPLETE' && re.test(e.message), JSON.stringify(attrs));
});
test('google_sheets: merge tags satisfy row/count/colour rules (they resolve at runtime, as in GHL)', () => {
  assert.doesNotThrow(() => sheetsOf(sheetsIR({ ...act('format_row'), targetRow: '{{contact.row}}', formatting: { textColor: '{{custom_values.c}}' } })));
  assert.doesNotThrow(() => sheetsOf(sheetsIR({ ...act('lookup_multiple_rows'), rowCount: '{{contact.n}}', lookupColumns: { main: { column: 'A', value: 'v' } } })));
});
test('google_sheets: an invented key is still refused; oAuthId is no longer a "known" key', () => {
  assert.throws(() => sheetsOf(sheetsIR({ ...act('create_row'), columnRange: ['A', 'B'], values: ['x'], oAuthId: 'x' })), (e) => e.code === 'ATTR_KEY' && /oAuthId/.test(e.message));
});
test('CONTROL: a complete create_row compiles exactly as before (no lookup/format keys added)', () => {
  const a = sheetsOf(sheetsIR({ ...act('create_row'), columnRange: ['A', 'C'], values: ['{{contact.email}}', '', 'x'] }));
  for (const k of ['lookupColumns', 'lookupStep', 'formatting']) assert.equal(k in a, false, k);
  assert.deepEqual(a.columnRange, ['A', 'C']);
});

// wave23 W23-3/W23-4 (completeness sweep 2026-09-29 §4 #22-23): an authored router compiled into one lane-less step that
// validated clean and could not branch; an authored loop compiled as a straight line. Both are refused by name now.
const oneNode = (node) => ({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
  graph: [node, { ref: 'x', kind: 'action', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['a'] } }] });
// w6c-1 (bl-784): the router is authored now. The refusal test became "router now compiles" (router-authoring.test.mjs holds
// the full contract and the refusals); a router with no branches is still a router root, not a linear step.
test('router: an authored router compiles to a condition-node root with its lanes (w6c-1: no longer refused)', () => {
  const t = compile({ name: 'W', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'r', kind: 'router', name: 'R', branches: [{ ref: 'a', name: 'All', branchType: 'always_run', then: [] }] }] },
  ctx()).autoSaveBody.workflowData.templates;
  const root = t.find((s) => s.type === 'router' && s.nodeType === 'condition-node');
  assert.ok(root, 'the router root is emitted');
  const lanes = t.filter((s) => s.nodeType === 'branch-yes');
  assert.equal(lanes.length, 1, 'one lane per branch');
  assert.deepEqual(root.next, lanes.map((l) => l.id), 'root next = its lane ids');
  assert.equal(lanes[0].name, 'All');
});
test('loop (w6c-2): an authored loop compiles to a loop step, not a refusal; compile accepts a list loop with no body (graph-rules checkLoopHasBody refuses it on the edit path; the engine does not name GHL\'s loop-body-empty offline)', () => {
  const t = compile({ ...oneNode({ ref: 'l', kind: 'loop', name: 'L', loopOver: 'list', items: '{{inboundWebhookRequest.items}}', mode: 'sequential', body: [] }) }, ctx()).autoSaveBody.workflowData.templates;
  const loop = t.find((s) => s.type === 'loop');
  assert.ok(loop, 'a loop step is emitted');
  assert.equal(loop.attributes.loopOver, 'list');
  assert.equal(loop.attributes.items, '{{inboundWebhookRequest.items}}');
});
test('CONTROL: a raw (builder-made) router step is carried through; if_else still compiles', () => {
  const raw = { ref: 'r', kind: 'raw', type: 'router', name: 'R', attributes: { routerName: 'R', branches: [], version: 1 } };
  assert.doesNotThrow(() => compile(oneNode(raw), ctx()));
  const ifElse = { ref: 'i', type: 'if_else', name: 'If', branches: [{ name: 'A', conditions: [{ conditionType: 'contact_detail', tag: 'a' }], then: [] }, { name: 'None', else: true, then: [] }] };
  assert.doesNotThrow(() => compile({ ...oneNode(ifElse), graph: [ifElse] }, ctx()));
});
test('bl-312: saveResponse true without a saved test warns that the drawer needs the test', () => {
  const warnings = [];
  const ir = { name: 'Hook', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'h', kind: 'action', type: 'custom_webhook', name: 'Hook', attributes: { event: 'CUSTOM', method: 'POST', url: 'https://example.com/hook', saveResponse: true } }] };
  const step = compile(ir, { ...ctx(), warn: (m) => warnings.push(m) }).autoSaveBody.workflowData.templates[0];
  assert.equal(step.attributes.saveResponse, true);
  assert.equal(step.attributes.webhookResponse.isSampleRequested, false);
  assert.ok(warnings.some((w) => /saveResponse/.test(w) && /test/.test(w) && /Hook/.test(w)), warnings.join('\n'));
});
test('bl-312: a saved webhook test does not warn', () => {
  const warnings = [];
  const ir = { name: 'Hook', triggers: [{ ref: 't', type: 'contact_tag', name: 'T', filters: [] }],
    graph: [{ ref: 'h', kind: 'action', type: 'custom_webhook', name: 'Hook', attributes: { event: 'CUSTOM', method: 'POST', url: 'https://example.com/hook', saveResponse: true,
      webhookResponse: { isSampleRequested: true, status: 200, data: { ok: true }, headers: {}, selectedContact: '' } } }] };
  compile(ir, { ...ctx(), warn: (m) => warnings.push(m) });
  assert.equal(warnings.filter((w) => /saveResponse/.test(w)).length, 0, warnings.join('\n'));
});
