// Which parked contacts hold a message that was not sent yet (core/fast-forward-window.mjs; bl-494, bl-742).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { heldMessages } from '../core/fast-forward-window.mjs';

const steps = (type) => [{ id: 'S', type, name: 'N' }];
const row = (status, more) => ({ _id: 'E1', contactId: 'C1', currentStepId: 'S', ...(status === undefined ? {} : { status }), ...more });
const isHeld = (r, templates, stepId) => heldMessages([r], templates, stepId).length === 1;

test('one entry for each held message: {statusId, contactId, stepId, channel}', () => {
  assert.deepEqual(heldMessages([row('wait_window_time'), row('step', { _id: 'E2' })], steps('email')), [{ statusId: 'E1', contactId: 'C1', stepId: 'S', channel: 'email' }]);
  assert.deepEqual(heldMessages([], steps('email')), []);
});

test('every kind of message counts, also one that this list does not know: the window holds only messages', () => {
  for (const type of ['email', 'sms', 'instagram-dm', 'messenger', 'gmb', 'send_whatsapp_message', 'send_rcs', 'tiktok-dm', 'voicemail', 'call', 'review_request', 'a_new_message_step']) assert.equal(isHeld(row('wait_window_time'), steps(type)), true, type);
  for (const type of ['wait', 'drip']) assert.equal(isHeld(row('wait_window_time'), steps(type)), false, type);
});

test('at a message each waiting state counts, and a row without a state; a state that says something else does not', () => {
  for (const status of ['wait_window_time', 'waiting', 'wait_window_failed', undefined, null]) assert.equal(isHeld(row(status), steps('sms')), true, String(status));
  for (const status of ['step', 'finished', 'wait_finished', 'waiting_finished', 'retry', 'queued_to_continue', 'paused_due_to_draft_mode']) assert.equal(isHeld(row(status), steps('sms')), false, status);
  assert.equal(isHeld(row(undefined), steps('add_contact_tag')), false);
});

test('the step is no longer in the workflow, or the workflow could not be read: the row says what it is', () => {
  for (const templates of [[], null, undefined, steps('email').map((s) => ({ ...s, id: 'X' }))]) {
    assert.equal(isHeld(row('wait_window_time'), templates), true); assert.equal(heldMessages([row('wait_window_time')], templates)[0].channel, null);
    assert.equal(heldMessages([row('wait_window_time', { currentStepType: 'sms' })], templates)[0].channel, 'sms');
    assert.equal(isHeld(row('wait_window_time', { currentStepType: 'wait' }), templates), false); assert.equal(isHeld(row('wait_time'), templates), false); assert.equal(isHeld(row(undefined), templates), false);
  }
  const { currentStepId, ...bare } = row('wait_window_time'); assert.deepEqual(heldMessages([bare], steps('email'), 'S'), [{ statusId: 'E1', contactId: 'C1', stepId: 'S', channel: 'email' }]);
});
