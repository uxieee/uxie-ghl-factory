// Account-ID resolver. Turns human names in an IR into the real entity IDs the
// target sub-account uses, so ID-bearing steps/filters reference things that
// actually exist (not foreign corpus IDs). Two halves:
//   - buildResolvers(raw)  — pure: takes fetched entity lists, returns name→id lookups
//   - resolveIR(ir, r)     — pure: walks the IR, rewrites known name fields to IDs
// The live fetch (which endpoints, which token) lives in the caller; these stay pure
// so they're unit-testable offline.
import { isOppStageCondition, walkNodes } from './ir.mjs';
import { ENTITY_REGISTRY } from './entities.mjs';
import { lookUp, unresolvedEntry } from './name-lookup.mjs';
import { STORED, namesInNode, pipelineOf } from './names-to-ids.mjs';

// Standard contact fields — their `field` key is a literal name, never a custom-field id,
// so the resolver leaves them alone.
const STANDARD_CONTACT_FIELDS = new Set([
  'phone', 'email', 'firstName', 'lastName', 'name', 'fullName', 'address', 'address1',
  'city', 'state', 'country', 'postalCode', 'companyName', 'businessName', 'website',
  'dateOfBirth', 'timezone', 'source', 'tags', 'dnd', 'gender', 'type', 'assignedTo',
]);

// raw = { pipelines:[{id,name,stages:[{id,name}]}], calendars:[{id,name}],
//         users:[{id,firstName,lastName,email,name}], forms:[{id,name}],
//         surveys:[{id,name}], customFields:[{id,name,fieldKey}], workflows:[{id,name,status}],
//         customValues:[{id,name,fieldKey}], triggerLinks:[{id,name}], offers:[{id,name}],
//         membershipProducts:[{id,name}] }
export function buildResolvers(raw = {}) {
  const idOf = (kind) => (q, how) => lookUp(kind, q, raw, how).id;
  return {
    /** { id } | { among } | { known } | {}: name-lookup.mjs. Every function below gives only the id, and undefined when two things have the name. */
    lookUp: (kind, q, how) => lookUp(kind, q, raw, how),
    pipeline: (q) => (raw.pipelines ?? []).find((p) => p.id === lookUp('pipeline', q, raw).id),
    pipelineId: idOf('pipeline'),
    // within the named pipeline; without one, only when no other pipeline has such a stage
    stageId: (stage, pipeline) => lookUp('stage', stage, raw, { pipeline }).id,
    calendarId: idOf('calendar'), formId: idOf('form'), surveyId: idOf('survey'), userId: idOf('user'),
    // for the rows of a contact step: `isSearch` is a find_contact
    customFieldId: idOf('contactField'),
    customFieldName: (id) => (raw.customFields ?? []).find((c) => c.id === id)?.name,
    agentId: idOf('agent'), workflowId: idOf('workflow'), customValueId: idOf('customValue'), triggerLinkId: idOf('triggerLink'),
    triggerLinkName: (id) => (raw.triggerLinks ?? []).find((l) => l.id === id)?.name,
    offerId: idOf('offer'), membershipProductId: idOf('membershipProduct'), smsTemplateId: idOf('smsTemplate'), emailTemplateId: idOf('emailTemplate'), productId: idOf('product'), couponId: idOf('coupon'),
    phoneNumber: idOf('phoneNumber'), funnelId: idOf('funnel'), fbPageId: idOf('fbPage'), documentTemplateId: idOf('documentTemplate'), customObjectKey: idOf('object'),
    // The kinds of the registry: a NAMEABLE account object is a row in entities.mjs, not an edit here.
    ...Object.fromEntries(ENTITY_REGISTRY.filter((e) => e.resolver).map((e) => [e.resolver.name, idOf(e.resolver.name)])),
  };
}

// True if the string already looks like a resolved id (leave it alone).
const looksLikeId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(v) && !/\s/.test(v);

// Every trigger-filter field resolveFilterValue rewrites. Fields ending .id / .pipelineId /
// .pipelineStageId / .assignedTo are caught by shape; these are the ones whose NAME does not say
// "id", so a shape test alone missed them: the build path never reported one that failed to
// resolve, and the edit path never even ran the resolver for them (2026-09-23).
const NAMED_ID_FILTER_FIELDS = new Set(['payment.global_product_ids', 'twoStepOrderForm.funnelId', 'video.funnelId',
  'facebook.pageId', 'documentCreatedByTemplateId', 'botId']);
/** A value shaped like a real GHL id: 20-24 letters/digits (location-scoped ids, Mongo ObjectIds) or a UUID. */
export const plausibleGhlId = (v) => typeof v === 'string' && (/^[A-Za-z0-9]{20,24}$/.test(v) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v));
/** True for a trigger-filter field whose value is an entity id the resolver can fill from a name. */
export const isIdBearingFilter = (field) => /\.(id|pipelineId|pipelineStageId|assignedTo)$/.test(field ?? '') || NAMED_ID_FILTER_FIELDS.has(field);

/** The kind of thing in a trigger filter. The builder's Template dropdown of the Documents & Contracts and the estimate trigger offers exactly the
 *  /proposals/templates ids: proven by differential on the sandbox 2026-09-23. */
const FILTER_KIND = { 'opportunity.pipelineId': 'pipeline', 'opportunity.pipelineStageId': 'stage', 'calendar.id': 'calendar', 'form.id': 'form', 'survey.id': 'survey', 'opportunity.assignedTo': 'user', 'task.assignedTo': 'user',
  'link.id': 'triggerLink', 'membership.product.id': 'membershipProduct', 'offer.id': 'offer', 'workflow.id': 'workflow', 'payment.global_product_ids': 'product', 'twoStepOrderForm.funnelId': 'funnel', 'video.funnelId': 'funnel',
  'facebook.pageId': 'fbPage', botId: 'bot', documentCreatedByTemplateId: 'documentTemplate' };

/** Does this trigger name its bot by its name? */
export const namesBot = (t) => typeof t?.convTriggerBotId === 'string' && t.convTriggerBotId.trim() !== '' && !t.convTriggerBotId.includes('{{') && !plausibleGhlId(t.convTriggerBotId);

// Walk every node scope (mirrors ir.mjs SCOPE_KEYS) applying `visit`.
const SCOPE_KEYS = ['onEvent', 'onTimeout', 'onFound', 'onNotFound', 'default'];
function walk(nodes, visit) {
  for (const n of nodes ?? []) {
    visit(n);
    for (const b of n.branches ?? []) walk(b.then, visit);
    for (const p of n.paths ?? []) walk(p.then, visit);
    for (const k of SCOPE_KEYS) walk(n[k], visit);
  }
}

// Rewrite known name fields → ids, in place. Returns { ir, unresolved:[{where,name}] }.
// Convention: authors may put a human name in `pipeline`/`stage`/`calendar`/`user`
// (alongside or instead of the id field); the resolver fills the id field.
export function resolveIR(ir, r) {
  const unresolved = [];
  const ask = (kind, name, how) => (typeof name === 'string' ? r.lookUp?.(kind, name, how) ?? {} : {});
  const miss = (where, name, hit) => { unresolved.push(unresolvedEntry(where, name, hit)); };
  /** The id of a name, or undefined and an entry in `unresolved`. */
  const need = (kind, name, where, how) => { const hit = ask(kind, name, how); if (!hit.id) miss(where, name, hit); return hit.id; };
  // OBJECT-BASED workflow (G8): `object: "Pet" | "custom_objects.pet"` → customObjectType.
  // The create/save carry it top-level (utils/create-workflow-blank.ts); the compiler enforces
  // the object-workflow action allow-list.
  if (ir.object && !ir.customObjectType) {
    const key = need('object', ir.object, 'workflow.object');
    if (key) { ir.customObjectType = key; delete ir.object; }
  }
  // settings.senderAddress.from_number may name a number by its TITLE ("Main Line") —
  // resolve to the E.164 value the doc stores (G9). A merge tag or +digits passes through.
  const fn = ir.settings?.senderAddress?.from_number;
  if (typeof fn === 'string' && fn && !/^\+?[0-9 ()-]{6,}$/.test(fn) && !fn.includes('{{')) {
    const num = need('phoneNumber', fn, 'settings.senderAddress.from_number');
    if (num) ir.settings.senderAddress.from_number = num;
  }
  // The rows of a contact step name a custom field, or a standard one by its label. A long word can be a name, so the list is asked before it passes for an id.
  const resolveRows = (rows, where, isSearch) => {
    for (const f of rows) {
      if (!f || f.field == null || STANDARD_CONTACT_FIELDS.has(f.field) || (isSearch && f.field === 'id') || plausibleGhlId(f.field)) continue;
      const hit = ask('contactField', f.field, { isSearch }), { id } = hit;
      if (id) { const title = f.title || r.customFieldName?.(id); f.field = id; if (title) f.title = title; }
      else if (!looksLikeId(f.field) || hit.among) miss(where, f.field, hit);
    }
  };

  // The NAME is looked up FIRST, and a value in the form of an id that matches no name passes through (an id never matches a name). looksLikeId used to
  // short-circuit this, and it accepts any run of 16 letters, digits, '-' and '_': 'TEST-CONF-doc-template' was stored as the word (live 2026-09-23).
  for (const t of ir.triggers ?? []) {
    // The bot of an entry trigger. A name went out as it stood, and the answer then said that the account has no such bot, so make one.
    if (namesBot(t)) t.convTriggerBotId = need('bot', t.convTriggerBotId, `trigger ${t.type ? `${t.type} ` : ''}convTriggerBotId`) ?? t.convTriggerBotId;
    const fieldOf = (f) => f.field ?? f.on ?? ''; const beside = (t.filters ?? []).find((f) => fieldOf(f) === 'opportunity.pipelineId')?.value;
    const pipelines = (Array.isArray(beside) ? beside : [beside]).filter((v) => typeof v === 'string' && v && !v.includes('{{'));
    for (const f of t.filters ?? []) {
      const field = fieldOf(f), kind = FILTER_KIND[field]; if (f.value == null) continue;
      // A list was never judged before 1.52.0, and an app has its own fields that end in ".id" (payload.sender.id), so in a list only a field of the table is.
      const isOurs = Array.isArray(f.value) ? Boolean(kind) : isIdBearingFilter(field), where = `trigger ${t.type ? `${t.type} ` : ''}filter ${field}`;
      const one = (v) => {
        if (typeof v !== 'string' || !v) return v;
        const hit = kind ? ask(kind, v, kind === 'stage' && pipelines.length === 1 ? { pipeline: pipelines[0] } : {}) : {}; if (hit.id) return hit.id;
        if (hit.among || (isOurs && !looksLikeId(v))) miss(where, v, hit);
        return v;
      };
      f.value = Array.isArray(f.value) ? f.value.map(one) : one(f.value);
    }
  }

  walk(ir.graph, (n) => {
    const a = n.attributes ?? {};
    const type = n.type ?? n.kind;   // a finder can be written with its kind alone
    // opportunity steps: pipeline/stage names → ids
    // `create_opportunity_strict` resolves names exactly like `create_opportunity`: it is the
    // same authoring surface pointed at the create-only internal helper. Leaving it out meant a
    // pipeline NAME on a strict step never resolved and never even reported as unresolved.
    if (type === 'create_opportunity' || type === 'create_opportunity_strict' || type === 'update_opportunity' || type === 'find_opportunity') {
      if (a.pipeline && !a.pipelineId) a.pipelineId = need('pipeline', a.pipeline, `${type}.pipeline`);
      if (a.stage && !a.stageId) a.stageId = need('stage', a.stage, `${type}.stage`, { pipeline: a.pipeline ?? a.pipelineId ?? pipelineOf(n[STORED]) });      // a changed step: the pipeline that it has
      // A lost reason is a nameable account object (entities.mjs). Without this the author had to
      // find the id by hand, and an update_opportunity with status 'lost' and no lostReasonId
      // records no reason at all.
      if (a.lostReason && !a.lostReasonId) a.lostReasonId = need('lostReasonId', a.lostReason, `${type}.lostReason`);
      if (a.lostReasonId) delete a.lostReason;
    }
    // assign_user: user name/email → user_list
    if (type === 'assign_user' && a.user && !a.user_list) {
      const id = need('user', a.user, 'assign_user.user');
      if (id) { a.user_list = [id]; delete a.user; }
    }
    // Both words in one step: one user is one field, and two users are refused (due-date.mjs). What has no id here is named below.
    if (type === 'task-notification' && a.user !== undefined && a.assignedTo !== undefined) {
      const idOf = (v) => (typeof v !== 'string' || !v || v.includes('{{') || plausibleGhlId(v) ? v : ask('user', v).id), [user, assigned] = [idOf(a.user), idOf(a.assignedTo)];
      if (a.user && user === undefined) need('user', a.user, 'task-notification.user');
      if (!a.user || user === assigned) delete a.user; else if (user !== undefined) a.user = user;
    }
    // The user of a task stands in assignedTo. `user` was saved beside it, and the task went to nobody. The name in it becomes the id below (names-to-ids.mjs).
    if (type === 'task-notification' && a.user && a.assignedTo === undefined) { a.assignedTo = a.user; delete a.user; }
    // link_clicked wait: link NAMES → ids, and linksLabel = the links' names — the builder stores both (Wait.ts:66,789).
    // Without linksLabel the drawer rewrites the step on open and asks to discard changes on close (live 2026-09-29).
    const waitType = n.waitType ?? (type === 'wait' ? a.type : undefined);
    if ((n.kind === 'wait' || type === 'wait') && (a.type ?? waitType) === 'link_clicked' && Array.isArray(a.link)) {
      a.link = a.link.map((l) => (looksLikeId(l) ? l : need('triggerLink', l, 'wait.link') ?? l));
      if (!Array.isArray(a.linksLabel)) {
        const names = a.link.map((id) => r.triggerLinkName?.(id));
        if (names.every(Boolean)) a.linksLabel = names;
      }
    }
    // appointment_booking: calendar name → calendarId
    if (type === 'appointment_booking' && a.calendar && !a.calendarId) {
      a.calendarId = need('calendar', a.calendar, 'appointment_booking.calendar');
      if (a.calendarId) delete a.calendar;
    }
    // add_to_workflow / remove_from_workflow: workflow NAME → workflow_id (G1)
    if ((type === 'add_to_workflow' || type === 'remove_from_workflow') && a.workflow && !a.workflow_id) {
      a.workflow_id = need('workflow', a.workflow, `${type}.workflow`);
      if (a.workflow_id) delete a.workflow;   // intent key consumed (ATTR_KEY guard owns the rest)
    }
    // update_custom_value: custom value NAME/key → custom_value_id (G3)
    if (type === 'update_custom_value' && (a.customValue ?? a.custom_value) && !a.custom_value_id) {
      const q = a.customValue ?? a.custom_value;
      a.custom_value_id = need('customValue', q, 'update_custom_value.customValue');
      delete a.customValue; delete a.custom_value;
      if (a.custom_value_id && !a.name) a.name = q;
    }
    // membership offers: offer NAME → offer_id (G2)
    if ((type === 'membership_grant_offer' || type === 'membership_revoke_offer') && a.offer && !a.offer_id) {
      a.offer_id = need('offer', a.offer, `${type}.offer`);
      delete a.offer;
    }
    // template library by NAME (G4): email → email-builder template; sms family → SMS/WA template
    if (type === 'email' && a.template && !a.template_id) {
      a.template_id = need('emailTemplate', a.template, 'email.template');
      if (a.template_id) { a.templatesource = a.templatesource ?? 'email-builder'; delete a.template; }
    }
    if (['sms', 'manual-sms', 'whatsapp', 'messenger', 'instagram-dm', 'fb_interactive_messenger', 'ig_interactive_messenger'].includes(type) && a.template && !a.template_id) {
      a.template_id = need('smsTemplate', a.template, `${type}.template`);
      if (a.template_id) delete a.template;
    }
    // proposals/estimates: document TEMPLATE name → templateId (G18)
    if (type === 'proposals_estimates_send_document' && a.template && !a.templateId) {
      a.templateId = need('documentTemplate', a.template, 'proposals_estimates_send_document.template');
      if (a.templateId) delete a.template;
    }
    // The rows of a contact step: a human field NAME → its id. The walk reaches the container node of a find_contact; its filter rows stand in
    // find.fields or attributes.fields (w6d-4, bl-879). A name GHL would not find is reported, not sent as a name.
    if ((type === 'update_contact_field' || type === 'create_update_contact') && Array.isArray(a.fields)) resolveRows(a.fields, `${type}.field`, false);
    if (type === 'find_contact') resolveRows(Array.isArray(n.find?.fields) ? n.find.fields : (Array.isArray(a.fields) ? a.fields : []), 'find_contact.field', true);
    // AI agents by name: voice_ai_outbound_call.agent → agentId;
    // conversationai_* / update_conversation_ai_status .employee → assignedEmployeeId
    if (type === 'voice_ai_outbound_call' && a.agent && !a.agentId) {
      a.agentId = need('voiceAgent', a.agent, 'voice_ai_outbound_call.agent');
      if (a.agentId) delete a.agent;
    }
    if (a.employee && !a.assignedEmployeeId && /^(conversationai_|update_conversation_ai_status)/.test(type ?? '')) {
      a.assignedEmployeeId = need('bot', a.employee, `${type}.employee`);
      if (a.assignedEmployeeId) delete a.employee;
    }
    n.attributes = a;

    // if_else opportunity-stage conditions: resolve a pipeline-stage NAME → id so the
    // author can write { conditionType:'opportunities', stage:'Booked' }. Only the `stage`
    // INTENT key is resolved (a full-shape condition already carries the id in conditionValue,
    // which the compiler's normalizeCondition reads first — leave it alone). The resolved id
    // is written to conditionValue. (Tag conditions need no resolution — a tag is a literal.)
    for (const b of n.branches ?? []) {
      for (const cond of b.conditions ?? []) {
        // Match via the shared alias-aware predicate, NOT an exact type compare: an
        // aliased spelling ({conditionType:'opportunity'}) must resolve too, else the
        // stage NAME survives into conditionValue and the branch dies a second way.
        if (!cond || !isOppStageCondition(cond) || cond.stage == null) continue;
        if (looksLikeId(cond.stage)) { cond.conditionValue = cond.stage; continue; }
        const id = need('stage', cond.stage, 'if_else opportunities.stage', { pipeline: cond.pipeline });
        if (id) cond.conditionValue = id;
      }
    }
  });

  // A name that stands in the id field itself, in every step and scope.
  walkNodes(ir.graph, (n) => namesInNode(n, ask, unresolved));
  return { ir, unresolved };
}
