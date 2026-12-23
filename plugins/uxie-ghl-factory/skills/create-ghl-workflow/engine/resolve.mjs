// Account-ID resolver. Turns human names in an IR into the real entity IDs the
// target sub-account uses, so ID-bearing steps/filters reference things that
// actually exist (not foreign corpus IDs). Two halves:
//   - buildResolvers(raw)  — pure: takes fetched entity lists, returns name→id lookups
//   - resolveIR(ir, r)     — pure: walks the IR, rewrites known name fields to IDs
// The live fetch (which endpoints, which token) lives in the caller; these stay pure
// so they're unit-testable offline.
import { isOppStageCondition } from './ir.mjs';
import { contactFieldsMeant, usersMeant } from './name-lookup.mjs';

const norm = (s) => String(s ?? '').trim().toLowerCase();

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
import { registryResolvers } from './entities.mjs';

export function buildResolvers(raw = {}) {
  // Registry-derived kinds first, so a hand-written entry below still wins for the shapes that
  // need custom matching (a pipeline stage, a user by email). Adding a NAMEABLE account object is
  // now a row in entities.mjs, not an edit here.
  const fromRegistry = registryResolvers(raw);
  const pipelines = raw.pipelines ?? [];
  const byName = (list, keyFns) => (q) => {
    const n = norm(q);
    return (list ?? []).find((x) => keyFns.some((f) => norm(f(x)) === n));
  };
  const pipeline = byName(pipelines, [(p) => p.name]);
  const only = (hits) => (hits.length === 1 ? hits[0].id : undefined);
  return {
    ...fromRegistry,
    pipeline,
    pipelineId: (q) => pipeline(q)?.id,
    // stage lookup: within a named pipeline if given, else across all pipelines
    stageId: (stageName, pipeName) => {
      const scope = pipeName ? [pipeline(pipeName)].filter(Boolean) : pipelines;
      for (const p of scope) { const s = (p.stages ?? []).find((x) => norm(x.name) === norm(stageName)); if (s) return s.id; }
      return undefined;
    },
    calendarId: (q) => byName(raw.calendars, [(c) => c.name])(q)?.id,
    formId: (q) => byName(raw.forms, [(f) => f.name])(q)?.id,
    surveyId: (q) => byName(raw.surveys, [(s) => s.name])(q)?.id,
    userId: (q) => only(usersMeant(raw.users, q)),
// for the rows of a contact step: `isSearch` is a find_contact
    customFieldId: (q, how) => only(contactFieldsMeant(raw.customFields, q, how)),
    /** The keys of the fields, or the e-mails of the users, when a name means more than one. */
    among: (kind, q, how) => { const hits = kind === 'user' ? usersMeant(raw.users, q) : contactFieldsMeant(raw.customFields, q, how); return hits.length > 1 ? hits.map((r) => r.label) : undefined; },
    customFieldName: (id) => (raw.customFields ?? []).find((c) => c.id === id)?.name,
    // AI agents (voice + conversation AI), matched by name
    agentId: (q) => byName(raw.agents, [(a) => a.name, (a) => a.agentName, (a) => a.title])(q)?.id,
    // SECOND-ORDER (G1–G3): workflows / custom values / trigger links / offers / course products
    workflowId: (q) => byName(raw.workflows, [(w) => w.name])(q)?.id,
    customValueId: (q) => byName(raw.customValues, [(v) => v.name, (v) => v.fieldKey, (v) => String(v.fieldKey ?? '').replace(/^\{\{\s*custom_values\./, '').replace(/\s*\}\}$/, '')])(q)?.id,
    triggerLinkId: (q) => byName(raw.triggerLinks, [(l) => l.name])(q)?.id,
    triggerLinkName: (id) => (raw.triggerLinks ?? []).find((l) => l.id === id)?.name,
    offerId: (q) => byName(raw.offers, [(o) => o.name, (o) => o.title])(q)?.id,
    membershipProductId: (q) => byName(raw.membershipProducts, [(m) => m.name, (m) => m.title])(q)?.id,
    // G4/G5/G6/G9
    smsTemplateId: (q) => byName(raw.smsTemplates, [(t) => t.name])(q)?.id,
    emailTemplateId: (q) => byName(raw.emailTemplates, [(t) => t.name])(q)?.id,
    productId: (q) => byName(raw.products, [(x) => x.name])(q)?.id,
    couponId: (q) => byName(raw.coupons, [(x) => x.code, (x) => x.name])(q)?.id,
    phoneNumber: (q) => byName(raw.phoneNumbers, [(x) => x.title, (x) => x.number])(q)?.number,
    funnelId: (q) => byName(raw.funnels, [(x) => x.name])(q)?.id,
    fbPageId: (q) => byName(raw.fbPages, [(x) => x.name])(q)?.id,
    documentTemplateId: (q) => byName(raw.documentTemplates, [(x) => x.name])(q)?.id,
    // G8: object schema key by key ('custom_objects.pet' or 'pet') or label ('Pet'/'Pets')
    customObjectKey: (q) => {
      const hit = byName(raw.objects, [(o) => o.key, (o) => String(o.key ?? '').replace(/^custom_objects\./, ''), (o) => o.singular, (o) => o.plural])(q);
      return hit?.key;
    },
  };
}

// True if the string already looks like a resolved id (leave it alone).
const looksLikeId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{16,}$/.test(v) && !/\s/.test(v);

// Every trigger-filter field resolveFilterValue rewrites. Fields ending .id / .pipelineId /
// .pipelineStageId / .assignedTo are caught by shape; these are the ones whose NAME does not say
// "id", so a shape test alone missed them: the build path never reported one that failed to
// resolve, and the edit path never even ran the resolver for them (2026-09-23).
const NAMED_ID_FILTER_FIELDS = new Set(['payment.global_product_ids', 'twoStepOrderForm.funnelId', 'video.funnelId',
  'facebook.pageId', 'documentCreatedByTemplateId']);
/** A value shaped like a real GHL id: 20-24 letters/digits (location-scoped ids, Mongo ObjectIds) or a UUID. */
export const plausibleGhlId = (v) => typeof v === 'string' && (/^[A-Za-z0-9]{20,24}$/.test(v) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v));
/** True for a trigger-filter field whose value is an entity id the resolver can fill from a name. */
export const isIdBearingFilter = (field) => /\.(id|pipelineId|pipelineStageId|assignedTo)$/.test(field ?? '') || NAMED_ID_FILTER_FIELDS.has(field);

// Rewrite a filter value that references an entity by name → its id.
// The NAME is looked up FIRST, and a value that matches no name passes through unchanged (an id
// never matches a name). looksLikeId used to short-circuit this, and it accepts any 16+ character
// run of letters, digits, '-' and '_': a name with no spaces ('TEST-CONF-doc-template', 'Spring_Promo_2026')
// was taken for an id and stored as the word. Measured live 2026-09-23 on a document template.
function resolveFilterValue(field, value, r) {
  const one = (v) => {
    if (typeof v !== 'string' || !v) return v;
    if (field === 'opportunity.pipelineId') return r.pipelineId(v) ?? v;
    if (field === 'opportunity.pipelineStageId') return r.stageId(v) ?? v;
    if (field === 'calendar.id') return r.calendarId(v) ?? v;
    if (field === 'form.id') return r.formId(v) ?? v;
    if (field === 'survey.id') return r.surveyId(v) ?? v;
    if (field === 'opportunity.assignedTo' || field === 'task.assignedTo') return r.userId(v) ?? v;
    if (field === 'link.id') return r.triggerLinkId(v) ?? v;                       // trigger_link
    if (field === 'membership.product.id') return r.membershipProductId(v) ?? v;   // course triggers
    if (field === 'offer.id') return r.offerId(v) ?? v;                            // offer/membership triggers
    if (field === 'workflow.id') return r.workflowId(v) ?? v;                      // customer_reply
    if (field === 'payment.global_product_ids') return r.productId(v) ?? v;        // payment_received
    if (field === 'twoStepOrderForm.funnelId') return r.funnelId(v) ?? v;          // two-step order form
    if (field === 'video.funnelId') return r.funnelId(v) ?? v;                     // video_event
    if (field === 'facebook.pageId') return r.fbPageId(v) ?? v;                    // facebook_lead_gen
    // Documents & Contracts and the estimate trigger. The builder's Template dropdown
    // (/workflows-marketplace/triggers/options/proposal_estimate_update/documentCreatedByTemplateId)
    // offers exactly the /proposals/templates ids, labelled by template name: proven by differential
    // on the sandbox 2026-09-23 ({options:[]} before a template existed, that template's id after).
    if (field === 'documentCreatedByTemplateId') return r.documentTemplateId(v) ?? v;
    return v;
  };
  return Array.isArray(value) ? value.map(one) : one(value);
}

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
  // OBJECT-BASED workflow (G8): `object: "Pet" | "custom_objects.pet"` → customObjectType.
  // The create/save carry it top-level (utils/create-workflow-blank.ts); the compiler enforces
  // the object-workflow action allow-list.
  if (ir.object && !ir.customObjectType) {
    const key = r.customObjectKey?.(ir.object);
    if (key) { ir.customObjectType = key; delete ir.object; }
    else unresolved.push({ where: 'workflow.object', name: ir.object });
  }
  // settings.senderAddress.from_number may name a number by its TITLE ("Main Line") —
  // resolve to the E.164 value the doc stores (G9). A merge tag or +digits passes through.
  const fn = ir.settings?.senderAddress?.from_number;
  if (typeof fn === 'string' && fn && !/^\+?[0-9 ()-]{6,}$/.test(fn) && !fn.includes('{{')) {
    const num = r.phoneNumber?.(fn);
    if (num) ir.settings.senderAddress.from_number = num;
    else unresolved.push({ where: 'settings.senderAddress.from_number', name: fn });
  }
  const miss = (where, name, kind, how) => { const among = kind && typeof name === 'string' ? r.among?.(kind, name, how) : undefined; unresolved.push({ where, name, ...(among ? { among } : {}) }); };
  const need = (id, where, name, kind) => { if (!id) miss(where, name, kind); return id; };
  // The rows of a contact step name a custom field, or a standard one by its label. A long word can be a name, so the list is asked before it passes for an id.
  const resolveRows = (rows, where, isSearch) => {
    for (const f of rows) {
      if (!f || f.field == null || STANDARD_CONTACT_FIELDS.has(f.field) || (isSearch && f.field === 'id') || plausibleGhlId(f.field)) continue;
      const id = r.customFieldId(f.field, { isSearch });
      if (id) { const title = f.title || r.customFieldName?.(id); f.field = id; if (title) f.title = title; }
      else if (!looksLikeId(f.field) || r.among?.('contactField', f.field, { isSearch })) miss(where, f.field, 'contactField', { isSearch });
    }
  };

  for (const t of ir.triggers ?? []) {
    for (const f of t.filters ?? []) {
      if (f.value == null) continue;
      const field = f.field ?? f.on;
      const before = JSON.stringify(f.value);
      f.value = resolveFilterValue(field ?? '', f.value, r);
      if (JSON.stringify(f.value) === before && isIdBearingFilter(field) && !Array.isArray(f.value) && !looksLikeId(f.value)) {
        // couldn't resolve a name-looking value on an id field
        miss(`trigger ${t.type} filter ${field}`, f.value, /\.assignedTo$/.test(field) ? 'user' : undefined);
      }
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
      if (a.pipeline && !a.pipelineId) a.pipelineId = need(r.pipelineId(a.pipeline), `${type}.pipeline`, a.pipeline);
      if (a.stage && !a.stageId) a.stageId = need(r.stageId(a.stage, a.pipeline), `${type}.stage`, a.stage);
      // A lost reason is a nameable account object (entities.mjs). Without this the author had to
      // find the id by hand, and an update_opportunity with status 'lost' and no lostReasonId
      // records no reason at all.
      if (a.lostReason && !a.lostReasonId) a.lostReasonId = need(r.lostReasonId(a.lostReason), `${type}.lostReason`, a.lostReason);
      if (a.lostReasonId) delete a.lostReason;
    }
    // assign_user: user name/email → user_list
    if (type === 'assign_user' && a.user && !a.user_list) {
      const id = need(r.userId(a.user), 'assign_user.user', a.user, 'user');
      if (id) a.user_list = [id];
    }
    // task-notification / opportunity owner: assignedTo/owner name → id (skip literals like contact_owner)
    if (type === 'task-notification' && a.assignedTo && !looksLikeId(a.assignedTo) && !/_/.test(a.assignedTo)) {
      a.assignedTo = need(r.userId(a.assignedTo), 'task.assignedTo', a.assignedTo, 'user') ?? a.assignedTo;
    }
    // link_clicked wait: link NAMES → ids, and linksLabel = the links' names — the builder stores both (Wait.ts:66,789).
    // Without linksLabel the drawer rewrites the step on open and asks to discard changes on close (live 2026-09-29).
    const waitType = n.waitType ?? (type === 'wait' ? a.type : undefined);
    if ((n.kind === 'wait' || type === 'wait') && (a.type ?? waitType) === 'link_clicked' && Array.isArray(a.link)) {
      a.link = a.link.map((l) => (looksLikeId(l) ? l : need(r.triggerLinkId(l), 'wait.link', l) ?? l));
      if (!Array.isArray(a.linksLabel)) {
        const names = a.link.map((id) => r.triggerLinkName?.(id));
        if (names.every(Boolean)) a.linksLabel = names;
      }
    }
    // appointment_booking: calendar name → calendarId
    if (type === 'appointment_booking' && a.calendar && !a.calendarId) {
      a.calendarId = need(r.calendarId(a.calendar), 'appointment_booking.calendar', a.calendar);
    }
    // add_to_workflow / remove_from_workflow: workflow NAME → workflow_id (G1)
    if ((type === 'add_to_workflow' || type === 'remove_from_workflow') && a.workflow && !a.workflow_id) {
      a.workflow_id = need(r.workflowId(a.workflow), `${type}.workflow`, a.workflow);
      if (a.workflow_id) delete a.workflow;   // intent key consumed (ATTR_KEY guard owns the rest)
    }
    // update_custom_value: custom value NAME/key → custom_value_id (G3)
    if (type === 'update_custom_value' && (a.customValue ?? a.custom_value) && !a.custom_value_id) {
      const q = a.customValue ?? a.custom_value;
      a.custom_value_id = need(r.customValueId(q), 'update_custom_value.customValue', q);
      delete a.customValue; delete a.custom_value;
      if (a.custom_value_id && !a.name) a.name = q;
    }
    // membership offers: offer NAME → offer_id (G2)
    if ((type === 'membership_grant_offer' || type === 'membership_revoke_offer') && a.offer && !a.offer_id) {
      a.offer_id = need(r.offerId(a.offer), `${type}.offer`, a.offer);
      delete a.offer;
    }
    // template library by NAME (G4): email → email-builder template; sms family → SMS/WA template
    if (type === 'email' && a.template && !a.template_id) {
      a.template_id = need(r.emailTemplateId(a.template), 'email.template', a.template);
      if (a.template_id) { a.templatesource = a.templatesource ?? 'email-builder'; delete a.template; }
    }
    if (['sms', 'manual-sms', 'whatsapp', 'messenger', 'instagram-dm', 'fb_interactive_messenger', 'ig_interactive_messenger'].includes(type) && a.template && !a.template_id) {
      a.template_id = need(r.smsTemplateId(a.template), `${type}.template`, a.template);
      if (a.template_id) delete a.template;
    }
    // proposals/estimates: document TEMPLATE name → templateId (G18)
    if (type === 'proposals_estimates_send_document' && a.template && !a.templateId) {
      a.templateId = need(r.documentTemplateId(a.template), 'proposals_estimates_send_document.template', a.template);
      if (a.templateId) delete a.template;
    }
    // The rows of a contact step: a human field NAME → its id. The walk reaches the container node of a find_contact; its filter rows stand in
    // find.fields or attributes.fields (w6d-4, bl-879). A name GHL would not find is reported, not sent as a name.
    if ((type === 'update_contact_field' || type === 'create_update_contact') && Array.isArray(a.fields)) resolveRows(a.fields, `${type}.field`, false);
    if (type === 'find_contact') resolveRows(Array.isArray(n.find?.fields) ? n.find.fields : (Array.isArray(a.fields) ? a.fields : []), 'find_contact.field', true);
    // AI agents by name: voice_ai_outbound_call.agent → agentId;
    // conversationai_* / update_conversation_ai_status .employee → assignedEmployeeId
    if (type === 'voice_ai_outbound_call' && a.agent && !a.agentId) {
      a.agentId = need(r.agentId(a.agent), 'voice_ai_outbound_call.agent', a.agent);
    }
    if (a.employee && !a.assignedEmployeeId && /^(conversationai_|update_conversation_ai_status)/.test(type ?? '')) {
      a.assignedEmployeeId = need(r.agentId(a.employee), `${type}.employee`, a.employee);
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
        const id = r.stageId(cond.stage, cond.pipeline);
        if (id) cond.conditionValue = id;
        else unresolved.push({ where: 'if_else opportunities.stage', name: cond.stage });
      }
    }
  });

  return { ir, unresolved };
}
