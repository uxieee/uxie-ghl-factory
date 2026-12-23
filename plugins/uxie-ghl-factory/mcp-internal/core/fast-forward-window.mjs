// A move past a step never sends the message of that step (bl-494, bl-742).
//
// HighLevel holds an email or an SMS that comes due outside the send window of the workflow; the contact stands at it until the window
// opens. A fast-forward puts the contact on the NEXT step: the message is lost, and no log row says so. So nobody is moved past a held
// message until the caller has said that the message may be lost.

/** The steps that write to or call a contact. The window status alone is enough for one that is not in this list: the window holds only messages. */
const MESSAGES = new Set(['email', 'sms', 'messenger', 'fb_interactive_messenger', 'send_messenger_optin', 'instagram-dm', 'ig_interactive_messenger', 'gmb', 'tiktok-dm',
  'send_whatsapp_message', 'send_outbound_whatsapp_message', 'send_whatsapp_flow', 'whatsapp', 'whatsapp_v2', 'whatsapp_media', 'whatsapp_interactive_messages',
  'send_rcs', 'send-rcs', 'rcs_interactive_message', 'imessage_a', 'send_smart_message', 'call', 'voicemail', 'voice_ai_outbound_call', 'review_request']);
/** Steps that wait themselves. To move a contact past one of these is what the tool is for. */
const WAITS = new Set(['wait', 'drip']);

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

/** What the answers of the tool say about a move of `rows` from one step: { held, others, channel, detail, advice, warning }. */
export function messagesAtStep({ rows, templates, stepId }) {
  const held = heldMessages(rows, templates, stepId);
  const ids = new Set(held.map((h) => h.statusId));
  const rest = rows.filter((row) => !ids.has(row._id));
  const others = rest.map((row) => row._id);
  const type = rows.length ? typeOf(rows[0], templates, stepId) : null;
  const name = rows.length ? stepOf(rows[0], templates, stepId)?.name : null;
  const where = `${type ?? 'message'}${name ? ` "${name}"` : ''}`;
  const byWindow = rows.filter((row) => ids.has(row._id)).every((row) => isWindow(row.status));
  const detail = held.length ? `${held.length} of ${rows.length} contacts stand at the step ${where}${byWindow ? ', held by the send window of the workflow' : ', and nothing shows that it is sent'}. A move goes to the next step: this message would be skipped, not sent.` : null;
  const advice = held.length ? `${byWindow ? 'Leave them, and HighLevel sends it when the window opens.' : 'Leave them, and HighLevel can still send it.'}${others.length ? ` To move only the others: ${others.length > 10 ? 'the ids in otherStatusIds' : `statusIds ${JSON.stringify(others)}`}.` : ''} To move them without the message, add skipHeldMessage:true; ask the user first.` : null;
  const warning = rest.length && MESSAGES.has(type) ? `${rest.length} ${held.length ? 'more ' : ''}stand at the step ${where} too, and it is not known if this message was sent. A move does not send it.`
    : templates?.length !== 0 && rest.some((row) => !typeOf(row, templates, stepId) && !row.status) ? 'It is not known if this step is a message: the workflow does not show it. A move does not send the message of the step.' : null;
  return { held, others, channel: type, detail, advice, warning };
}
