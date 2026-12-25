// What a trigger does in a real run that its form does not show. Each rule needs the triggers AND the steps, and warns only when the
// workflow does what went wrong in a real account. On 2,538 stored workflows of real accounts they fire on 4 (2026-12-23).
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), list = (v) => (Array.isArray(v) ? v.filter(isMap) : []);
const rows = (trigger, field) => list(trigger.conditions).filter((c) => c.field === field), values = (c) => [c.value].flat();
const isNot = (c) => /^(!=|index-of-false|not-|is-not)/.test(String(c.operator ?? ''));
const SENDS = /sms|email|whatsapp|messenger|instagram|slack|notification|webhook|voicemail|call|gmb|live_chat|tiktok|google_sheets/i;
const CARD_TRIGGERS = new Set(['pipeline_stage_updated', 'opportunity_created', 'opportunity_changed', 'opportunity_status_changed']);

/** The pipeline and stage of a step that MAKES a card. A move is left out: a move to the stage where the card stands is no change. */
function newCard(step) {
  const a = step.attributes, input = (field) => list(a.__customInputFields__).find((r) => r.filterField === field)?.value;
  if (step.type === 'internal_create_opportunity') return { pipeline: a.pipelineId ?? input('pipelineId'), stage: a.pipelineStageId ?? input('pipelineStageId') };
  return step.type === 'create_opportunity' ? { pipeline: a.pipeline_id, stage: a.pipeline_stage_id } : null;
}
const texts = function* (v) { if (typeof v === 'string') yield v; else if (v && typeof v === 'object') for (const x of Object.values(v)) yield* texts(x); };

/** `settings`: the workflow document, or its settings. Without them nobody knows if HighLevel takes the second start. */
export function lintTriggerEffects(triggers, templates, settings) {
  const T = list(triggers), S = list(templates).filter((s) => isMap(s.attributes)), out = [], types = new Set(T.map((t) => t.type));
  const add = (code, trigger, msg, stepId) => out.push({ code, severity: 'warning', triggerId: trigger.id ?? trigger._id, name: trigger.name ?? trigger.type, type: trigger.type, ...(stepId ? { stepId } : {}), msg });
  // Both off: the second card was skipped as "active-already". With allowMultipleOpportunity on it ran again. allowMultiple off also keeps a contact out for good after its run
  // (our tests of 2026-09-28).
  const once = settings?.allowMultiple === false && settings.allowMultipleOpportunity === false;
  const tagged = new Set(S.filter((s) => s.type === 'add_contact_tag').flatMap((s) => [s.attributes.tags].flat()));
  for (const t of T) {
    if (t.type === 'invoice' && rows(t, 'invoice.status').some((c) => !isNot(c) && values(c).includes('viewed')) && S.some((s) => SENDS.test(s.type)) && ![...CARD_TRIGGERS].some((x) => types.has(x)))
      add('INVOICE_VIEWED_TWICE', t, 'One look at the invoice starts this workflow twice within two seconds. A check of the card does not stop the second run. Only move the card here, and send from a workflow that the new stage starts.');
    if (!once && ['pipeline_stage_updated', 'opportunity_created'].includes(t.type) && !rows(t, 'contact.tags').some((c) => isNot(c) && values(c).some((v) => tagged.has(v)))) {
      // Without a row the trigger listens to every pipeline and stage. A row can also leave one out.
      const listens = (field, id) => { const all = rows(t, field), named = all.filter((c) => !isNot(c)); return !all.some((c) => isNot(c) && values(c).includes(id)) && (!named.length || named.some((c) => values(c).includes(id))); };
      for (const s of S) { const card = newCard(s); if (card && listens('opportunity.pipelineId', card.pipeline) && listens('opportunity.pipelineStageId', card.stage))
        add('WORKFLOW_STARTS_ITSELF', t, `Step "${s.name ?? s.id}" can make a card where the trigger "${t.name ?? t.type}" listens, and a new card can start this workflow again. Seen once: the same contact was enrolled two or three times. Make the card in another workflow, let the trigger leave out a tag that is added before this step, or switch off both allowMultiple and allowMultipleOpportunity: then HighLevel skipped the second card (seen once, in a test), but then each contact can enter this workflow only once, ever, and a returning customer gets nothing.`, s.id); }
    }
    // Counted live on 25 December 2026: a visit that the office confirms later started these twice, `appointment` with status confirmed once.
    if (['customer_appointment', 'appointment'].includes(t.type) && settings?.allowMultiple !== false) {
      const status = rows(t, 'appointment.status').filter((c) => !isNot(c)), wait = S.find((s) => s.type === 'wait' && s.attributes.type === 'appointment' && s.attributes.appointmentStartAfter?.when !== 'after');
      const starts = t.type === 'customer_appointment' || !status.length || status.some((c) => new Set(values(c)).size > 1)
        || T.some((o) => o !== t && (o.type === 'customer_appointment' || (o.type === 'appointment' && rows(o, 'appointment.status').some((c) => !isNot(c) && values(c).some((v) => !status.some((x) => values(x).includes(v)))))));
      if (wait && starts && S.some((s) => SENDS.test(s.type)))
        add('REMINDER_TWICE', t, `A visit starts this workflow when it is booked, and again when the office confirms it. On a calendar that does not confirm by itself, the reminder behind "${wait.name ?? wait.id}" then goes out twice. Start it with "appointment" and status confirmed alone.`, wait.id);
    }
    if (t.type === 'dnd_contact' && !rows(t, 'contact.dnd').some((c) => String(c.value) === 'false') && !types.has('contact_tag') && !types.has('customer_reply'))
      add('DND_TRIGGER_REFUSED', t, 'HighLevel refuses most changes for this trigger ("DND trigger is not valid for this change"). For an opt-out, start from a tag that the workflow for STOP words adds.');
  }
  const invoice = T.find((t) => t.type === 'invoice');
  if (invoice && !types.has('payment_received')) for (const s of S) if ([...texts(s.attributes)].some((x) => /\{\{\s*payment\.invoice\.url\s*\}\}/.test(x)))
    add('TAG_OF_ANOTHER_TRIGGER', invoice, `Step "${s.name ?? s.id}": {{payment.invoice.url}} is empty in a run that an invoice trigger starts. Write {{invoice.url}}.`, s.id);
  return out;
}
