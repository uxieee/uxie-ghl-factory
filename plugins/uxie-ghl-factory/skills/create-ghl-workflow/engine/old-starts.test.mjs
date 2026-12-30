// appointment_v3 and customer_appointment_v3 are stored and switched on, and a new visit does not start them (live, 30 December 2026): every way to such a start says so and names the start of today.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { planTriggerOps } from './edit-driver.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { oldStart, oldStarts } from './old-starts.mjs';

const mk = () => { const said = []; return { said, ctx: { loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 27, idGen: makeSeededIdGen('a'), catalog: loadCatalog(), customFields: [], warn: (w) => said.push(w) } }; };
const PAIRS = [['appointment_v3', 'appointment'], ['customer_appointment_v3', 'customer_appointment']];
const start = (type) => ({ ref: 't', type, name: 'Visit', filters: [{ field: 'calendar.id', operator: '==', value: 'CAL' }] });
const olds = (said) => said.filter((w) => w.startsWith('OLD_START'));

test('a build with an old start warns once, names the start of today, and still builds; the start of today says nothing', () => {
  for (const [old, today] of PAIRS) {
    const a = mk(), out = compile({ name: 'W', triggers: [start(old)], graph: [] }, a.ctx);
    assert.ok(JSON.stringify(out).includes(`"${old}"`), 'it is a warning, not a refusal'); assert.equal(olds(a.said).length, 1, JSON.stringify(a.said));
    assert.match(a.said.join('\n'), new RegExp(`OLD_START: 'Visit' has the type '${old}'.*Use the type '${today}'\\.`)); assert.equal(a.said.some((w) => /TRIGGER_UNKNOWN/.test(w)), false, 'no second warning that sends the reader elsewhere');
    const b = mk(); compile({ name: 'W', triggers: [start(today)], graph: [] }, b.ctx); assert.deepEqual(olds(b.said), []);
  }
});

test('an edit warns too: a new start, a changed one and a copy; an old one that is deleted says nothing', () => {
  const existing = [{ id: 'T1', type: 'appointment_v3', name: 'Visit', masterType: 'highlevel', active: true, conditions: [], actions: [] }, { id: 'T2', type: 'appointment', name: 'Now', masterType: 'highlevel', active: true, conditions: [], actions: [] }];
  const said = (op) => { const m = mk(); planTriggerOps([op], { ctx: m.ctx, wid: 'W', uid: 'U', existing, workflowStatus: 'draft' }); return olds(m.said).length; };
  assert.equal(said({ op: 'addTrigger', trigger: start('customer_appointment_v3') }), 1); assert.equal(said({ op: 'modifyTrigger', triggerId: 'T1', trigger: { name: 'Visits' } }), 1); assert.equal(said({ op: 'duplicateTrigger', triggerId: 'T1' }), 1);
  assert.equal(said({ op: 'addTrigger', trigger: start('appointment') }), 0); assert.equal(said({ op: 'modifyTrigger', triggerId: 'T2', trigger: { name: 'Visits' } }), 0); assert.equal(said({ op: 'duplicateTrigger', triggerId: 'T2' }), 0); assert.equal(said({ op: 'deleteTrigger', triggerId: 'T1' }), 0);
});

test('the words hold for stored starts, and odd input says nothing', () => {
  assert.match(oldStart({ type: 'appointment_v3' }), /'appointment_v3' has the type 'appointment_v3'/); assert.equal(oldStarts([{ type: 'appointment_v3', name: 'A' }, { type: 'appointment', name: 'B' }]).length, 1);
  for (const t of [null, undefined, {}, { type: 'constructor' }, { type: 'APPOINTMENT_V3' }]) assert.equal(oldStart(t), null); for (const l of [null, undefined, {}, []]) assert.deepEqual(oldStarts(l), []);
});
