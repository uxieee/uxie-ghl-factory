import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lintTriggerEffects } from './trigger-effects.mjs';
import { runLints } from './runner.mjs';

const row = (field, value, operator = '==') => ({ field, operator, value }), trigger = (type, ...conditions) => ({ id: `t-${type}`, name: type, type, conditions });
const step = (type, attributes = {}, name = type) => ({ id: `s-${name}`, type, name, attributes }), codes = (triggers, templates, settings) => lintTriggerEffects(triggers, templates, settings).map((f) => f.code);
const VIEWED = trigger('invoice', row('invoice.status', 'viewed')), STAGE = trigger('pipeline_stage_updated', row('opportunity.pipelineId', 'P1'), row('opportunity.pipelineStageId', 'A'));
const create = (pipelineId, stage, name = 'Card') => step('internal_create_opportunity', { pipelineId, __customInputFields__: [{ filterField: 'pipelineStageId', value: stage }] }, name);

test('bl-368: an invoice view with a step that sends or posts, and not when another trigger of the workflow takes the card on', () => {
  const [f] = lintTriggerEffects([VIEWED], [step('sms')]); assert.equal(f.code, 'INVOICE_VIEWED_TWICE'); assert.equal(f.severity, 'warning'); assert.equal(f.triggerId, 't-invoice');
  assert.equal(f.msg, 'One look at the invoice starts this workflow twice within two seconds. A check of the card does not stop the second run. Only move the card here, and send from a workflow that the new stage starts.');
  assert.deepEqual(codes([trigger('invoice', row('invoice.status', ['sent', 'viewed'], 'is-any-of'))], [step('slack_message')]), ['INVOICE_VIEWED_TWICE']);
  assert.deepEqual(codes([VIEWED], [step('internal_update_opportunity'), step('if_else'), step('add_contact_tag')]), [], 'it only moves the card');
  assert.deepEqual(codes([VIEWED, STAGE], [step('sms')]), [], 'the new stage starts the messages'); assert.deepEqual(codes([trigger('invoice', row('invoice.status', 'paid'))], [step('sms')]), []); assert.deepEqual(codes([trigger('invoice', row('invoice.status', 'viewed', '!='))], [step('sms')]), []);
});

test('bl-412: a card that is made where the trigger of the same workflow listens', () => {
  const [f] = lintTriggerEffects([STAGE], [create('P1', 'A', 'Make the card')]); assert.equal(f.code, 'WORKFLOW_STARTS_ITSELF');
  assert.equal(f.msg, 'Step "Make the card" can make a card where the trigger "pipeline_stage_updated" listens, and a new card can start this workflow again. Seen once: the same contact was enrolled two or three times. Make the card in another workflow, let the trigger leave out a tag that is added before this step, or switch off both allowMultiple and allowMultipleOpportunity: then HighLevel skipped the second card (seen once, in a test), but then each contact can enter this workflow only once, ever, and a returning customer gets nothing.');
  assert.deepEqual(codes([STAGE], [step('create_opportunity', { pipeline_id: 'P1', pipeline_stage_id: 'A' })]), ['WORKFLOW_STARTS_ITSELF']);
  assert.deepEqual(codes([trigger('opportunity_created', row('opportunity.pipelineId', 'P1'))], [create('P1', 'B')]), ['WORKFLOW_STARTS_ITSELF'], 'the trigger names no stage');
  assert.deepEqual(codes([STAGE], [create('P1', 'B')]), [], 'another stage'); assert.deepEqual(codes([STAGE], [create('P2', 'A')]), [], 'another pipeline'); assert.deepEqual(codes([STAGE], [create('{{x}}', 'A')]), [], 'nobody can say');
  assert.deepEqual(codes([STAGE], [step('internal_update_opportunity', { __customInputFields__: [{ filterField: 'pipelineId', value: 'P1' }, { filterField: 'pipelineStageId', value: 'A' }] })]), [], 'a move to the stage where the card stands is no change');
  const guarded = trigger('pipeline_stage_updated', row('opportunity.pipelineId', 'P1'), row('contact.tags', 'guard', '!='));
  assert.deepEqual(codes([guarded], [step('add_contact_tag', { tags: ['guard'] }), create('P1', 'A')]), [], 'the tag keeps the second run out'); assert.deepEqual(codes([guarded], [create('P1', 'A')]), ['WORKFLOW_STARTS_ITSELF'], 'nobody adds the tag');
});

test('bl-412: a trigger without a pipeline row listens to all pipelines', () => {
  const any = trigger('opportunity_created'), WARNS = ['WORKFLOW_STARTS_ITSELF']; for (const t of [any, trigger('pipeline_stage_updated'), trigger('opportunity_created', row('opportunity.status', 'open'))]) assert.deepEqual(codes([t], [create('P1', 'A')]), WARNS); assert.deepEqual(codes([any], [create('P1', 'A', 'One'), create('P2', 'B', 'Two')]), [...WARNS, ...WARNS]);
  assert.deepEqual(codes([any], [create('P1', 'A')], { allowMultiple: false, allowMultipleOpportunity: false }), []); assert.deepEqual(codes([any], [step('internal_update_opportunity')]), []);
  const not = trigger('opportunity_created', row('opportunity.pipelineId', 'P1', '!=')); assert.deepEqual(codes([not], [create('P1', 'A')]), [], 'it leaves this pipeline out'); assert.deepEqual(codes([not], [create('P2', 'A')]), WARNS); assert.deepEqual(codes([trigger('pipeline_stage_updated', row('opportunity.pipelineId', 'P1'), row('opportunity.pipelineStageId', ['A', 'B'], 'is-not-any-of'))], [create('P1', 'A')]), [], 'it leaves this stage out');
});

test('bl-412: with both re-entry settings off HighLevel skips the second start, so there is nothing to say', () => {
  const both = (allowMultiple, allowMultipleOpportunity) => codes([STAGE], [create('P1', 'A')], { allowMultiple, allowMultipleOpportunity }), WARNS = ['WORKFLOW_STARTS_ITSELF'];
  assert.deepEqual(both(false, false), []); assert.deepEqual(both(false, true), WARNS, 'the second card ran again in our test, with re-entry off'); for (const [a, b] of [[true, true], [true, false], [undefined, false], [false, undefined], [null, null], ['false', 'false'], [0, 0]]) assert.deepEqual(both(a, b), WARNS, `${a} ${b}`);
  assert.deepEqual(codes([STAGE], [create('P1', 'A')], null), WARNS, 'nobody knows the settings'); assert.deepEqual(codes([VIEWED], [step('sms')], { allowMultiple: false, allowMultipleOpportunity: false }), ['INVOICE_VIEWED_TWICE'], 'only for this warning');
});

test('bl-365: do-not-disturb as the only way in for an opt-out', () => {
  const dnd = trigger('dnd_contact', row('contact.dnd', 'true')); const [f] = lintTriggerEffects([dnd], []); assert.equal(f.code, 'DND_TRIGGER_REFUSED');
  assert.equal(f.msg, 'HighLevel refuses most changes for this trigger ("DND trigger is not valid for this change"). For an opt-out, start from a tag that the workflow for STOP words adds.');
  assert.deepEqual(codes([dnd, trigger('contact_tag')], []), []); assert.deepEqual(codes([dnd, trigger('customer_reply')], []), []); assert.deepEqual(codes([dnd, trigger('mailgun_email_event')], []), ['DND_TRIGGER_REFUSED']);
  assert.deepEqual(codes([trigger('dnd_contact', row('contact.dnd', 'false'))], []), [], 'the words are about an opt-out');
});

test('bl-367: a payment tag under an invoice trigger', () => {
  const link = step('update_contact_field', { fields: [{ value: 'Pay here: {{ payment.invoice.url }}' }] }, 'Link'), [f] = lintTriggerEffects([trigger('invoice', row('invoice.status', 'sent'))], [link]);
  assert.equal(f.code, 'TAG_OF_ANOTHER_TRIGGER'); assert.equal(f.stepId, 's-Link'); assert.equal(f.msg, 'Step "Link": {{payment.invoice.url}} is empty in a run that an invoice trigger starts. Write {{invoice.url}}.');
  assert.deepEqual(codes([trigger('invoice'), trigger('payment_received')], [link]), [], 'a payment fills it'); assert.deepEqual(codes([trigger('payment_received')], [link]), []); assert.deepEqual(codes([], [link]), []); assert.deepEqual(codes([trigger('invoice')], [step('sms', { body: '{{invoice.url}}' })]), []);
});

test('check_workflow shows them, and odd input never throws', () => {
  const doc = { templates: [step('sms')], triggers: [VIEWED] }; assert.ok(runLints(doc, { packs: ['platform'] }).platform.some((f) => f.rule === 'INVOICE_VIEWED_TWICE' && f.triggerId === 't-invoice'));
  const card = { templates: [create('P1', 'A')], triggers: [STAGE] }, says = (settings) => runLints({ ...card, settings }, { packs: ['platform'] }).platform.some((f) => f.rule === 'WORKFLOW_STARTS_ITSELF'); assert.deepEqual([says(undefined), says({ allowMultiple: false, allowMultipleOpportunity: true }), says({ allowMultiple: false, allowMultipleOpportunity: false })], [true, true, false]);
  for (const [t, s] of [[null, null], [[null, {}], [null, {}]], [[VIEWED], undefined], [[{ type: 'invoice', conditions: 'x' }], [{ type: 'sms', attributes: null }]]]) assert.deepEqual(lintTriggerEffects(t, s), []);
});

test('bl-1626: a reminder that a booking starts goes out twice when the office confirms later', () => {
  const wait = step('wait', { type: 'appointment', appointmentStartAfter: { type: 'hours', value: 24, when: 'before' } }), send = step('sms'), is = (v, op) => trigger('appointment', row('appointment.status', v, op)), booked = trigger('customer_appointment', row('calendar.id', 'C'));
  const [f] = lintTriggerEffects([booked], [wait, send]); assert.equal(f.code, 'REMINDER_TWICE'); assert.equal(f.severity, 'warning'); assert.equal(f.stepId, 's-wait'); assert.match(f.msg, /status confirmed alone/);
  for (const t of [[trigger('appointment')], [is(['new', 'confirmed'], 'is-any-of')], [is('new'), { ...is('confirmed'), id: 't2' }], [is('confirmed'), booked]]) assert.ok(codes(t, [wait, send]).includes('REMINDER_TWICE'), JSON.stringify(t));
  for (const [why, t, s, more] of [['the right start', [is('confirmed')], [wait, send]], ['a follow-up after the visit', [booked], [step('wait', { type: 'appointment', appointmentStartAfter: { type: 'hours', value: 1, when: 'after' } }), send]], ['no wait: a confirmation of the booking', [booked], [send]], ['nothing is sent', [booked], [wait, step('add_contact_tag')]], ['a contact runs once', [booked], [wait, send], { allowMultiple: false }]])
    assert.deepEqual(codes(t, s, more), [], why);
});
