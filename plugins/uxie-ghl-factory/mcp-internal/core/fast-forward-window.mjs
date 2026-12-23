// A move past a step never sends the message of that step (bl-494, bl-742).
//
// HighLevel holds an email or an SMS that comes due outside the send window of the workflow; the contact stands at it until the window
// opens. A fast-forward puts the contact on the NEXT step: the message is lost, and no log row says so. So nobody is moved past a held
// message until the caller has said that the message may be lost. The same when the plugin cannot see what the step is.
//
// The tool fast_forward_contacts and the script of the skill both ask checkMove(); neither has a rule of its own.

import { isBlank } from './read-back.mjs';

/** The steps that write to or call a contact. The window status alone is enough for one that is not in this list: the window holds only messages. */
const MESSAGES = new Set(['email', 'sms', 'messenger', 'fb_interactive_messenger', 'send_messenger_optin', 'instagram-dm', 'ig_interactive_messenger', 'gmb', 'tiktok-dm',
  'send_whatsapp_message', 'send_outbound_whatsapp_message', 'send_whatsapp_flow', 'whatsapp', 'whatsapp_v2', 'whatsapp_media', 'whatsapp_interactive_messages',
  'send_rcs', 'send-rcs', 'rcs_interactive_message', 'imessage_a', 'send_smart_message', 'call', 'voicemail', 'voice_ai_outbound_call', 'review_request']);
/** Steps that wait themselves. To move a contact past one of these is what the tool is for. */
const WAITS = new Set(['wait', 'drip']);
/** Not a held message, but a move past it still skips something: said, not refused. */
const TASKS = new Set(['manual-sms', 'manual-call', 'manual_sms', 'manual_call']);
const NOTICES = new Set(['internal_notification']);
/** A status that only a step that waits has. `waiting` alone is none: a message that is held can have it too. */
const CLEAR_WAIT = new Set(['wait_time', 'wait_time_future', 'wait_condition', 'wait_reply', 'wait_email_event', 'wait_link_clicked']);

const stepOf = (row, templates, stepId) => (templates ?? []).find((t) => t?.id === (row.currentStepId ?? stepId));
const typeOf = (row, templates, stepId) => stepOf(row, templates, stepId)?.type ?? row.currentStepType ?? null;
const isWindow = (status) => /^wait_window/.test(status ?? '');
const isWaiting = (status) => /^wait/.test(status ?? '') && !/finished$/.test(status);

/**
 * The contacts whose message is not sent yet: [{statusId, contactId, stepId, channel}]. rows: as details-by-step lists them. templates: the
 * steps of the workflow, or null when it could not be read. stepId: for a row that does not name its step.
 * A row at a message without any status counts too: nothing shows that the message is sent.
 */
export function heldMessages(rows, templates, stepId = null) {
  return rows.flatMap((row) => {
    const type = typeOf(row, templates, stepId);
    if (WAITS.has(type)) return [];
    const isHeld = isWindow(row.status) || (MESSAGES.has(type) && ((row.status ?? null) === null || isWaiting(row.status)));
    return isHeld ? [{ statusId: row._id, contactId: row.contactId, stepId: row.currentStepId ?? stepId, channel: type }] : [];
  });
}

const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** The workflow, read a second time after a failure; null when both reads failed. An empty answer is a failure too. */
async function readWorkflow(gw, wid, sleep) {
  for (const wait of [0, 1000]) {
    if (wait) await sleep(wait);
    try { const r = await gw.call('GET', `/workflow/${gw.loc}/${wid}`); if (r?.ok && !isBlank(r.json)) return r.json; } catch { /* the second read decides */ }
  }
  return null;
}

const listed = (ids, names) => (ids.length > 10 ? `the ids in ${names}` : `statusIds ${JSON.stringify(ids)}`);

/**
 * May these contacts leave their step? rows: the parked rows to move. flag: what the caller adds to move them all the same.
 *   workflow   the workflow, or null when it could not be read
 *   held       messages that a move would lose, as heldMessages() lists them
 *   notKnown   rows of which nothing says what the step is, because the workflow could not be read: [{statusId, contactId, stepId}]
 *   others     the status ids of all other rows
 *   refusal    { detail, advice } when there is one held or not known, else null; the caller moves nobody then, unless it was told to
 *   warning    what a move also means, or null
 */
export async function checkMove({ gw, workflowId, stepId, rows, flag, sleep = pause }) {
  const workflow = await readWorkflow(gw, workflowId, sleep);
  const templates = workflow && (workflow.workflowData?.templates ?? []);
  const held = heldMessages(rows, templates, stepId);
  const heldIds = new Set(held.map((h) => h.statusId));
  const rest = rows.filter((row) => !heldIds.has(row._id));
  const unseen = rest.filter((row) => !typeOf(row, templates, stepId) && !CLEAR_WAIT.has(row.status));
  const notKnown = workflow ? [] : unseen.map((row) => ({ statusId: row._id, contactId: row.contactId, stepId: row.currentStepId ?? stepId }));
  const unread = new Set(notKnown.map((n) => n.statusId));
  const others = rest.filter((row) => !unread.has(row._id)).map((row) => row._id);

  const nameAt = (row) => { const type = typeOf(row, templates, stepId); const name = stepOf(row, templates, stepId)?.name; return `${type ?? 'message'}${name ? ` "${name}"` : ''}`; };
  const byWindow = rows.filter((row) => heldIds.has(row._id)).every((row) => isWindow(row.status));
  const detail = [
    held.length ? `${held.length} of ${rows.length} contacts stand at the step ${nameAt(rows.find((row) => heldIds.has(row._id)))}${byWindow ? ', held by the send window of the workflow' : ', and nothing shows that it is sent'}. A move goes to the next step: this message would be skipped, not sent.` : '',
    notKnown.length ? `The workflow could not be read (two tries), so for ${notKnown.length} of ${rows.length} contacts it is not known if this step is a message. A move does not send the message of the step.` : '',
  ].filter(Boolean).join(' ');
  const advice = [
    held.length ? (byWindow ? 'Leave them, and HighLevel sends it when the window opens.' : 'Leave them, and HighLevel can still send it.') : '',
    notKnown.length ? 'Try again in a minute.' : '',
    others.length ? `To move only the others: ${listed(others, 'otherStatusIds')}.` : '',
    `To move them ${held.length ? 'without the message' : 'all the same'}, add ${flag}; ask the user first.`,
  ].filter(Boolean).join(' ');

  const first = rest.find((row) => typeOf(row, templates, stepId)); const type = first && typeOf(first, templates, stepId);
  const stand = first && `${rest.length} ${held.length ? 'more ' : ''}stand at the step ${nameAt(first)}`;
  const warning = MESSAGES.has(type) ? `${stand}${held.length ? ' too' : ''}, and it is not known if this message was sent. A move does not send it.`
    : TASKS.has(type) ? `${stand}: a person still has to do this task, and a move goes past it.`
      : NOTICES.has(type) ? `${stand}: it is not known if this notification was sent. A move does not send it.`
        : notKnown.length ? 'The workflow could not be read, so it is not known if this step is a message. A move does not send the message of the step.'
          : templates?.length && unseen.length ? 'It is not known if this step is a message: the workflow does not show it. A move does not send the message of the step.' : null;
  return { workflow, held, notKnown, others, refusal: held.length || notKnown.length ? { detail, advice } : null, warning };
}

/** For the answer after a move: the messages that are lost, and the rows of which it is not known. hasLeft(statusId): has the contact left the step? */
export function lostMessages({ held, notKnown }, hasLeft = () => true) {
  const [lost, unclear] = [held, notKnown].map((list) => list.filter((row) => hasLeft(row.statusId)));
  return { ...(lost.length ? { messagesNotSent: lost } : {}), ...(unclear.length ? { messagesNotKnown: unclear } : {}) };
}
/** For an answer that moved nobody: what stands in the way, in full. */
export const inTheWay = ({ held, notKnown, others }) => ({ ...(held.length ? { heldMessages: held } : {}), ...(notKnown.length ? { messagesNotKnown: notKnown } : {}), ...(others.length ? { otherStatusIds: others } : {}) });
