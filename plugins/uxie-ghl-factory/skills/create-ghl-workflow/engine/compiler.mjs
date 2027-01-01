// Deterministic compiler: IR -> GHL builder-API payloads (create/auto-save/trigger).
// See docs/superpowers/specs/2026-07-10-create-ghl-workflow-v2-design.md §5.
import { mergeKeyOf, parseIR, IRError, collectRefs, checkOpportunityAssociation, canonicalizeOppStageCondition,
  lintConditionShape, walkNodes, OPP_STAGE_TYPE, OPP_STAGE_SUBTYPE, requiresStepIndex } from './ir.mjs';
import { checkOppFieldShape, STANDARD_OPP_FIELDS, defaultOppFieldShape, OPP_CUSTOM_FIELD_PREFIX } from './opp-shapes.mjs';
import { checkGoghlSyntax } from './goghl.mjs';
import { checkWebhookRefs } from './webhook-rail.mjs';
import { checkStepOutputRefs } from './step-outputs.mjs';
import { normalizeSettings } from './settings.mjs';
import { stripNullNext } from './terminals.mjs';
import { stepNotesToComments } from './step-notes.mjs';
import { disableRefusal } from './disable-rules.mjs';
import { checkContactFieldShape } from './contact-field-shapes.mjs';
import { normalizeContactRows, CONTACT_ROW_TITLES } from './contact-row-types.mjs';
import { numberFormatterFieldTypes, isZeroSkip, noFind, REPLACE_TEXT } from './lints/formatter-skips.mjs';
import { lintContactLessSteps } from './lints/contact-less-steps.mjs';
import { lintSmsTemplateBody } from './lints/sms-template-body.mjs';
import { lintEventStartRecurring } from './lints/event-start-recurring.mjs';
import { enforceRequiredFields, INNER_ATTRIBUTE_TYPE } from './required-fields.mjs';
import { coerceDefault } from './action-schema.mjs';
import { enforceTemplates } from './enforce.mjs';
import { checkStepRefs, resolveAuthoredStepRefs } from './graph-refs.mjs';
import { applyUiDefaults } from './ui-defaults.mjs';
import { enforceConditions } from './condition-check.mjs';
import { enforceDueDates, enforceOneUser } from './due-date.mjs';
import { refuseBadFilterRows } from './finder-filters.mjs';
import { checkMergeTags } from './merge-tags.mjs';
import { gotoLoops } from './goto-loops.mjs';
import { storedLayerIds, frozenTemplates, overlayStored } from './stored.mjs';
import { applyHtmlDefaults } from './email-defaults.mjs';
import { checkRouters } from './router-authoring.mjs';
import { checkLoops } from './loop-authoring.mjs';
import { linkLoopEnds } from './loop-membership.mjs';
import { readContainerForms } from './container-forms.mjs';
import { MAX_SPLIT_PATHS, STORED_SPLIT_CONDITION, splitModeOf, TYPES_OUTSIDE_CATALOG } from './ir.mjs';
import OBSERVED_TRIGGER_FILTERS from '../catalog/observed-trigger-filters.json' with { type: 'json' };
import { checkScheduleTimes, reminderHourWarning } from './trigger-times.mjs';
import { oldStart } from './old-starts.mjs';
import { stepSender } from './email-sender.mjs';

// NINE step types take a DEDICATED attribute builder instead of the generic normalizeAttrs path,
// and normalizeAttrs is where enforceRequiredFields is wired. So every one of them reached GHL
// having run none of the conditional defaults or coupled-field rules.
//
// This was first found on `wait` and patched there, per-branch. That was treating the symptom:
// live-fire then showed `email` and `custom_webhook` were dead the same way — including
// `email.html`, the rule that stops a step sending a BLANK email, which is the highest-value
// refusal in the engine. Unit tests could not see any of it, because they call
// enforceRequiredFields directly and so never exercise this dispatch.
//
// The seam now wraps the whole dedicated-builder set, so adding a tenth builder cannot silently
// disarm its rules. The generic path is untouched: normalizeAttrs still calls enforceRequiredFields
// itself, deliberately BEFORE its ATTR_KEY check, and double-enforcing there would be wasteful and
// would double any warning.
export const DEDICATED_ATTRIBUTES = [
  [(n) => n.marketplace === true, (n, ctx) => marketplaceAttributes(n, ctx)],
  [(n) => n.kind === 'wait', (n, ctx) => waitAttributes(n, ctx)],
  [(n) => n.type === 'email', (n, ctx) => emailAttributes(n, ctx)],
  [(n) => n.type === 'custom_webhook', (n) => webhookAttributes(n.attributes ?? {}, n.ref)],
  [(n) => n.type === 'custom_code', (n) => codeAttributes(n.attributes ?? {}, n.ref)],
  [(n) => n.type === 'voice_ai_outbound_call', (n) => voiceAiOutboundCallAttributes(n.attributes ?? {})],
  [(n) => n.type === 'internal_notification', (n, ctx) => internalNotificationAttributes(n.attributes ?? {}, ctx)],
  [(n) => n.type === 'create_opportunity', (n, ctx) => createOpportunityAttributes(n.attributes ?? {}, n.ref, ctx)],
  [(n) => n.type === 'create_opportunity_strict', (n, ctx) => createOpportunityStrictAttributes(n.attributes ?? {}, n.ref, ctx)],
  [(n) => n.type === 'update_opportunity', (n, ctx) => updateOpportunityAttributes(n.attributes ?? {}, n.ref, ctx)],
];

function attributesFor(node, ctx) {
  for (const [matches, build] of DEDICATED_ATTRIBUTES) {
    if (!matches(node)) continue;
    // typeFor() is what the emitted template will carry, and it is what the rules key off —
    // a wait has kind:'wait' and no `type` at all, so passing the node unchanged finds nothing.
    return enforceRequiredFields({ ...node, type: typeFor(node) }, build(node, ctx), ctx);
  }
  // Generic path: the author supplies intent attributes; the compiler fills the
  // two structural fields the corpus shows on this type but a human never hand-writes:
  //   - attributes.type  (mirrors the step type — present on ~all linear action types)
  //   - __customInputs__  (the internal-action field envelope — present on INTERNAL types)
  // Both are catalog-gated so we never inject a field the verified-live example lacks.
  // create_update_contact rows are titled (and the documented object-map form converted) BEFORE
  // normalizeAttrs: its required-field checks iterate fields[] and threw a TypeError on the map form.
  const attrsIn = node.type === 'create_update_contact' ? withContactRowTitles(node.attributes ?? {}) : (node.attributes ?? {});
  const normalized = normalizeAttrs(node, attrsIn, ctx);
  // w6d-3 (bl-386): each contact-field row stores the builder's type, not the author's word (contact-row-types.mjs). Advisory.
  // create_update_contact stores the same rows, and HighLevel refuses one without type and date (live 27 December 2026, bl-1707).
  const out = ['update_contact_field', 'create_update_contact'].includes(node.type) && Array.isArray(normalized?.fields)
    ? { ...normalized, fields: normalizeContactRows(normalized.fields, { customFields: ctx?.customFields, warn: ctx?.warn, ref: node.ref ?? node.name ?? '?' }) }
    : normalized;
  // Advisory only — see contact-field-shapes.mjs for why this warns rather than throws.
  // Runs on the compiled attrs (post-normalize) so it sees exactly what will be sent.
  if (node.type === 'update_contact_field')
    checkContactFieldShape(out, { ref: node.ref ?? node.name ?? '?', warn: ctx?.warn });
  if (node.type === 'workflow_goal') return withGoalConditionIds(out, ctx);
  if (node.type === 'number_formatter') return withNumberFormatterFieldTypes(out, node);
  if (node.type === 'text_formatter') return withoutZeroTrimSkip(out, node, ctx);
  return out;
}

// number_formatter's format.fromFieldType / toFieldType are the action's own `<from>_to_<to>` split —
// the builder derives them (NumberFormatter.ts setFieldTypes) and GHL SKIPS the step at run time when
// they differ (live 2026-09-25, lints/formatter-skips.mjs). Fill them when absent; refuse a
// contradiction rather than silently rewrite what the author wrote.
function withNumberFormatterFieldTypes(attrs, node) {
  const want = numberFormatterFieldTypes(attrs?.action);
  if (!want) return attrs;
  const format = { ...(attrs.format ?? {}) };
  for (const k of ['fromFieldType', 'toFieldType']) {
    if (format[k] === undefined) format[k] = want[k];
    else if (format[k] !== want[k])
      throw new IRError('FORMATTER_FIELD_TYPE',
        `number_formatter '${node.ref ?? node.name}' has format.${k} '${format[k]}' but action '${attrs.action}' needs `
        + `'${want[k]}'. GHL saves this and then skips the step on every run (invalid-data), leaving its output empty. `
        + `Omit ${k} (the compiler derives it) or set '${want[k]}'.`);
  }
  return { ...attrs, format };
}

// text_formatter trim with extras.skip 0 is skipped at run time ("Invalid data. key: skip, value: 0",
// live 2026-09-25); omitting skip trims from the start, which is what skip 0 means. Drop it.
function withoutZeroTrimSkip(attrs, node, ctx) {
  if (noFind(attrs)) throw new IRError('FORMATTER_EXTRAS', `text_formatter '${node.ref ?? node.name}': ${REPLACE_TEXT}`);
  if (attrs?.formatterType !== 'trim' || !isZeroSkip(attrs?.extras?.skip)) return attrs;
  const { skip, ...extras } = attrs.extras;
  ctx?.warn?.(`FORMATTER_SKIP_ZERO: text_formatter '${node.ref ?? node.name}' trim skip ${JSON.stringify(skip)} removed — `
    + `GHL skips the step at run time when skip is 0; without it the trim starts at the first character.`);
  return { ...attrs, extras };
}

// create_update_contact rows: GHL's builder decides "Email or Phone is mapped" by the row TITLE
// (CreateUpdateContact.ts:229-231 — `field.title === 'Email' || field.title === 'Phone'`), not by the
// field key, so a row authored as {field:'email'} with no title is refused (live 2026-09-28, knowledge
// sniffs/workflows-wave1-2026-09-25/live-3G-contacts-run1-title-rule.json). Fill the drawer's title for
// the standard keys, and accept the object-map form the IR docs show ({ email: '...', firstName: '...' }).
function withContactRowTitles(attrs) {
  let fields = attrs?.fields;
  if (fields && !Array.isArray(fields) && typeof fields === 'object')
    fields = Object.entries(fields).map(([field, value]) => ({ field, title: '', type: 'string', date: '', value }));
  if (!Array.isArray(fields)) return attrs;
  return { ...attrs, fields: fields.map((f) => (f && typeof f === 'object' && !f.title && CONTACT_ROW_TITLES[f.field]
    ? { ...f, title: CONTACT_ROW_TITLES[f.field] } : f)) };
}

// Every workflow_goal condition carries an `id`. Without one GHL refuses the whole save with
// "ID is required" (measured live 2026-09-25, sniffs/workflows-wave1-2026-09-25/
// live-B-semantics-run1-goal-id-missing.json) — and no author writes a UUID by hand. An id the
// author did supply is kept.
function withGoalConditionIds(attrs, ctx) {
  if (!Array.isArray(attrs?.segments)) return attrs;
  return {
    ...attrs,
    segments: attrs.segments.map((seg) => (!Array.isArray(seg?.conditions) ? seg : {
      ...seg,
      conditions: seg.conditions.map((c) => (c && typeof c === 'object' && !c.id ? { ...c, id: ctx.idGen() } : c)),
    })),
  };
}

// edit_conversation's dataTransformer (live asset, 2026-09-28: knowledge sniffs/workflows-wave1-2026-09-25/
// live-3S-edit-conversation-asset.json): `read` / `archive` select values 'true'/'false' become booleans and any
// other value ('none', '') removes the key. GHL's validator refuses the strings ("Read: Expected boolean,
// received string"), and the default fill above writes the asset's STRING default "true" for an omitted
// `read` — so without this an archive-only step could not be built (live-3S2-...-run1-read-default-string-refused.json).
const ASSET_SAVE_TRANSFORMS = Object.freeze({
  edit_conversation(attrs) {
    for (const k of ['read', 'archive']) {
      const v = attrs[k];
      if (v === true || v === false) continue;
      if (v === 'true' || v === 'false') attrs[k] = v === 'true';
      else delete attrs[k];
    }
    delete attrs.__none_values__;
  },
});

// Envelope keys the builder stores on a marketplace step but no app `inputs` list
// declares. They are structural, so they are never "unknown".
const MARKETPLACE_ENVELOPE_KEYS = new Set([
  '__customInputs__', '__dynamicAttachments__', '__customInputFields__', 'type',
]);

// Resolve a marketplace node against the live per-location index, or fail closed.
// An uninstalled app is fatal: the step saves, and then never runs.
//
// `kind` ('action' | 'trigger') is REQUIRED and comes from the CALL SITE, never guessed:
// action and trigger keys are not one namespace — `contact_engagement_score` is a REAL,
// observed collision in the live catalog (an action with required inputs AND a trigger
// with none). marketplaceAttributes (the STEP path) always asks for 'action'; buildTrigger
// (the TRIGGER path) always asks for 'trigger'. See marketplace.mjs's buildMarketplaceIndex
// for the split index this depends on.
// The keys a step's OWN dynamic generator defines as inputs (bl-311 b). The builder renders and saves them, but the
// static `inputs` list only shows the DYNAMIC placeholder, so a correct key read as "not declared": associate_records'
// associatedObject / filter_on / associationLabel and add|remove_associated_records' WorkflowId / associationLabel
// (live assets 2026-09-29, knowledge sniffs/workflows-wave1-2026-09-25/live-R7-8-assets-all.json). Read only from that
// step's own generator source, only as `field: "<key>"` definitions — no blanket suppression.
export function generatorDeclaredKeys(entry) {
  const src = (entry?.inputs ?? []).filter((f) => f?.field === 'DYNAMIC')
    .map((f) => f?.dynamicFieldsConfig?.customGenerator ?? '').join('\n');
  return new Set([...src.matchAll(/["']?field["']?\s*:\s*["'`]([A-Za-z_][A-Za-z0-9_]*)["'`]/g)].map((m) => m[1]));
}

export function marketplaceEntry(node, ctx, kind) {
  const entry = ctx?.marketplace?.get?.(node.type, kind);
  const readFailed = ctx?.marketplace?.readFailed ?? {};
  const modulesLeg = kind === 'action' ? 'actions' : 'triggers';
  if (!entry) {
    // A failed ASSETS read is not evidence the key is absent from this location. Saying
    // "no such key" on a read that never succeeded is the same false-confidence class as
    // reporting an uninstalled app (F5-11).
    if (readFailed.assets)
      throw new IRError('MARKETPLACE_READ_FAILED',
        `'${node.type}' on '${node.ref}' is flagged marketplace:true, but the marketplace assets read for this `
        + `location FAILED, so whether the key exists here is UNKNOWN. This is a read failure, not evidence the `
        + `app is missing — retry; if it persists, check the token and /workflows-marketplace/location/{loc}/assets.`);
    // An author who wrote marketplace:true on a key that belongs to the OTHER kind (a
    // trigger key on a step, or vice versa) gets a message that says so, not the generic
    // "nothing publishes that key" — that collision is exactly what this check exists to
    // catch.
    const otherKind = kind === 'action' ? 'trigger' : 'action';
    const existsAsOtherKind = ctx?.marketplace?.get?.(node.type, otherKind);
    throw new IRError('MARKETPLACE_KEY_UNKNOWN',
      existsAsOtherKind
        ? `'${node.type}' on '${node.ref}' is flagged marketplace:true and was looked up as a `
          + `marketplace ${kind}, but '${node.type}' is only published in this location as a `
          + `marketplace ${otherKind}. This node is using a ${otherKind} key in a ${kind} slot — `
          + `fix the type, or move this node to where a ${otherKind} key belongs.`
        : `'${node.type}' on '${node.ref}' is flagged marketplace:true but no installed or available `
          + `marketplace ${kind} in this location publishes that key. Run list_marketplace_apps for `
          + `this locationId to see what is actually there, or drop the marketplace flag if you `
          + `meant a native step.`);
  }
  // A FIRST-PARTY asset has no app to install (marketplace.mjs, `firstParty`). Gating it on the
  // third-party module list refused 138 of GHL's own steps and triggers outright.
  if (!entry.installed && entry.firstParty !== true) {
    // A failed INSTALL-TRUTH read is not evidence the app is uninstalled. This is the exact
    // sentence that sent an operator to install an app that was already there (F5-11).
    if (readFailed[modulesLeg])
      throw new IRError('MARKETPLACE_READ_FAILED',
        `'${node.type}' on '${node.ref}' belongs to "${entry.appName}", but the install-truth read `
        + `(/marketplace/core/search/module?type=${modulesLeg}) FAILED for this location, so installed / not `
        + `installed is UNKNOWN. This is a read failure, not evidence the app is uninstalled — retry before `
        + `installing anything.`);
    throw new IRError('MARKETPLACE_APP_NOT_INSTALLED',
      `'${node.type}' on '${node.ref}' belongs to "${entry.appName}", which is NOT installed in this `
      + `location. The step would save and never run. Install the app in the sub-account first.`);
  }
  return entry;
}

function marketplaceAttributes(node, ctx) {
  // A marketplace STEP is always an action key — never a trigger key.
  const entry = marketplaceEntry(node, ctx, 'action');
  const out = { ...(node.attributes ?? {}) };
  // The live shape always repeats the step type inside attributes. This is NOT gated on
  // meta.attrKeys the way the native path is — that gate reads the native catalog, which
  // by definition does not describe a third-party app.
  // …except where the stored inner spelling differs from the step key: task-notification stores
  // attributes.type 'task_notification' (INNER_ATTRIBUTE_TYPE). Forcing the key here contradicted the
  // document gate's INNER_TYPE check, so a marketplace-authored Add Task could not be built at all
  // (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/live-3W-ifelse-output-groups-run2-task-inner-type.json).
  out.type = INNER_ATTRIBUTE_TYPE[node.type] ?? node.type;
  // The native path injects __customInputs__ via normalizeAttrs when the catalog
  // says usesCustomInputs — marketplace bypasses that path entirely (there is no
  // native catalog meta for a third-party type), so it must inject its own copy.
  // Live-confirmed 2026-08-16 (the marketplace-canary client account): the stored step carries
  // attributes.__customInputs__ = {} even though the app's own `inputs` list never
  // declares that key. Only fill when the author left it out — never clobber an
  // author-supplied value.
  if (out.__customInputs__ === undefined) out.__customInputs__ = {};

  const blank = (v) => v === undefined || v === null
    || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

  // Some inputs carry a structural default in the app's own schema (an internal
  // provider id, a merge-tag like {{contact.phone_raw}}) that a human author would
  // never hand-write — mirrors the native path's structural-field fill (see
  // normalizeAttrs above). Only fills when the author left the field blank.
  // Defaults arrive as STRINGS regardless of declared type (action-schema.mjs's
  // coerceDefault comment: `value: "true"` on a checkbox) — reuse that coercion
  // rather than trusting the literal, or a checkbox/numerical default round-trips
  // as the wrong JS type.
  //
  // Where this value actually comes from, and what is still unverified: at runtime
  // `entry.inputs` is `ctx.marketplace`'s live join against
  // `/workflows-marketplace/location/{loc}/assets` for the TARGET location — not a
  // baked snapshot (`fixtures/marketplace-assets.json` is a test fixture only). So
  // the default written here is whatever that location's own API returns for this
  // app right now. What is NOT yet verified is whether that value is the same one
  // GHL's own builder UI pre-fills into the field when a human adds this step —
  // Task 5 carries a live-verification item for that gap.
  //
  // Filling a REQUIRED, non-empty field inside a check whose job is to fail closed
  // is a real, silent risk on its own (e.g. conversation_provider is an opaque
  // internal id) — so unlike the undeclared-key warning below, this one fires on
  // every field the fill populates, unconditionally, not just on a surprising key.
  for (const f of entry.inputs) {
    if (!f?.field || f.value === undefined || !blank(out[f.field])) continue;
    const coerced = coerceDefault(f.value, f.fieldType);
    if (coerced === undefined) continue;
    out[f.field] = coerced;
    ctx?.warn?.(`MARKETPLACE_DEFAULT_FILLED: step '${node.ref}' (${node.type}) left '${f.field}' `
      + `blank; filled it with the value "${entry.appName}" declares in its own schema (${typeof coerced === 'object' ? JSON.stringify(coerced) : coerced}). `
      + `Confirm this is what you intend.`);
  }

  // The builder runs an asset's `dataTransformer` on the drawer values before it saves. We cannot run
  // GHL's code, so the few whose output GHL's validator then TYPES are mirrored here, verbatim in effect.
  const saveTransform = ASSET_SAVE_TRANSFORMS[node.type];
  if (saveTransform) saveTransform(out);

  // Required inputs, fail-closed. Same semantics as action-schema.mjs: absent AND empty
  // both count as missing, because the builder rejects both.
  const missing = entry.inputs
    .filter((f) => f?.required === true && f.field && f.field !== 'DYNAMIC' && blank(out[f.field]))
    .map((f) => f.field);
  if (missing.length)
    throw new IRError('MARKETPLACE_REQUIRED_FIELD',
      `marketplace step '${node.ref}' (${node.type}, "${entry.appName}") is missing required `
      + `input(s): ${missing.join(', ')}. The builder would show "Resolve N Errors".`);

  // Values the SERVER refused when a step was run with them (measured live, GROM Sandbox 2026-09-30, knowledge
  // sniffs/workflows-wave1-2026-09-25/live-W37-rec-read*.json): refuse at author time instead of publishing a step that
  // fails or is skipped at run time.
  const refused = ASSET_VALUE_REFUSALS[node.type]?.(out);
  if (refused)
    throw new IRError('MARKETPLACE_VALUE_REFUSED', `marketplace step '${node.ref}' (${node.type}, "${entry.appName}"): ${refused}`);

  // Unknown keys WARN rather than throw: `connected_phone` in the live capture maps to a
  // DYNAMIC pseudo-field that `inputs` does not list under that name, so a hard allowlist
  // would reject a shape the builder accepts.
  const declared = new Set([...entry.inputs.map((f) => f?.field).filter(Boolean), ...generatorDeclaredKeys(entry)]);
  for (const key of Object.keys(out)) {
    if (MARKETPLACE_ENVELOPE_KEYS.has(key) || declared.has(key)) continue;
    ctx?.warn?.(`marketplace step '${node.ref}' (${node.type}) sets '${key}', which "${entry.appName}" `
      + `does not declare in its inputs. It will be stored verbatim; confirm the key is right.`);
  }
  const behaviour = ASSET_BEHAVIOUR_WARNINGS[node.type]?.(out);
  if (behaviour) ctx?.warn?.(`${behaviour.code}: step '${node.ref}' (${node.type}): ${behaviour.message}`);
  return out;
}

// What a correct asset step DOES that its drawer does not say — measured live, so an author hears it before the run
// (coordinator ruling 2026-09-29). Warnings, not refusals: each is legal and sometimes intended.
// Values the server refused at run time. Each returns the reason, or null.
const RECURRING_WEEKDAYS = new Set(['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su', 'td']);
const ASSET_VALUE_REFUSALS = {
  // Run 1: dayOfWeek 1 -> HTTP 500 'InvoiceSchedule validation failed: schedule.rrule.dayOfWeek: `1` is not a valid enum value'
  // (the run failed). Run 2: numOfWeek 0 -> 422 'data.numOfWeek value must be between -2 and 4 and not equal to 0' (the run was skipped).
  create_recurring_invoice: (a) => {
    const dow = a?.dayOfWeek;
    if (dow !== undefined && dow !== null && dow !== '' && !RECURRING_WEEKDAYS.has(String(dow)))
      return `dayOfWeek must be one of mo, tu, we, th, fr, sa, su, td (got ${JSON.stringify(dow)}); the server refuses any other value and the run fails.`;
    const nw = a?.numOfWeek;
    if (nw === 0 || nw === '0')
      return 'numOfWeek 0 is refused by the server (422 "value must be between -2 and 4 and not equal to 0") and the run is skipped; use 1-4, -1 (last) or -2 (action date).';
    return null;
  },
};

const ASSET_BEHAVIOUR_WARNINGS = {
  // A stored `count` does not end the schedule when an endDate is also present: the schedule kept its endDate, showed 31
  // invoices remaining and stayed ACTIVE (live-W37-rec-readback.json; cancelled in its own call).
  create_recurring_invoice: (a) => (a?.endType === 'after' && a?.endDate !== undefined && a?.endDate !== null && String(a.endDate).trim() !== '' ? { code: 'RECURRING_COUNT_IGNORED',
    message: `endType 'after' with count ${JSON.stringify(a.count)} AND endDate ${JSON.stringify(a.endDate)}: the stored count was NOT applied when measured; the schedule ran until its endDate (31 invoices remaining) and stayed active. `
      + 'Treat endDate as the real end, or cancel the schedule right after the first run (POST /invoices/schedule/{id}/cancel). Whether the server accepts an ABSENT endDate with a count is unmeasured.' } : null),
  // A differential on two PUBLISHED company workflows: the step named one, and the record's runs in BOTH ended in the
  // same second (knowledge sniffs/workflows-wave1-2026-09-25/live-R7-7-remove-differential.json; corpus 40-rules/
  // remove-associated-records-ends-every-run.md).
  remove_associated_records_from_workflow: () => ({ code: 'REMOVE_ENDS_OTHER_RUNS',
    message: 'GHL ends the associated record\'s runs in OTHER workflows too, not only the one named in WorkflowId '
      + '(measured: a company in two published workflows left both). Do not use it while the record must stay in another '
      + 'workflow; put the exit inside that workflow instead.' }),
  // Company-mode clear logs success and changes nothing (live-R7-2-company-runtime.json; contact mode does apply,
  // live-R7-6-contact-mode-runtime.json; corpus 40-rules/company-field-clear-not-applied.md).
  clear_fields_of_company_or_associated_contact: (a) => (a?.associationId === 'COMPANY' ? { code: 'CLEAR_NOT_APPLIED',
    message: 'clearing a COMPANY field logs success and leaves the value unchanged (measured). Only contact mode '
      + '(associationId BUSINESSES_CONTACTS_ASSOCIATION) has been shown to blank a field.' } : null),
  clear_associated_company_fields: () => ({ code: 'CLEAR_NOT_APPLIED',
    message: 'clearing a company field logs success and leaves the value unchanged (measured twice, 2026-09-28), and on a '
      + 'contact with no company the step FAILS (an error notification to every admin). No step has been shown to blank a company field.' }),
};

// Fill structural attribute fields from the catalog's verified-live shape. Only
// touches fields the real persisted example carried, so a bare intent authoring
// (e.g. { points: 5, operator: 'add' } for contact_engagement_score) round-trips
// into the exact stored shape without the author knowing the envelope.
function normalizeAttrs(node, attrs, ctx) {
  const meta = ctx?.catalog?.step(node.type);
  if (!meta) return attrs;
  // Fill defaultable required fields and hard-fail the rest BEFORE the key check, so a
  // node that is merely missing a default does not first trip ATTR_KEY on the injected
  // key. A missing required field is what makes the builder show "Resolve N Errors" on a
  // workflow this engine reported as a clean pass.
  // ctx carries `warn` — the warn-tier couplings (GHL's own result:'warning' rules) are silently
  // dropped without it, which is the failure mode that made them invisible in the first place.
  const out = { ...enforceRequiredFields(node, attrs, ctx) };
  if (meta.usesCustomInputs && !('__customInputs__' in out)) out.__customInputs__ = {};
  if (Array.isArray(meta.attrKeys) && meta.attrKeys.includes('type') && !('type' in out)) {
    // internal_notification's attributes.type is the CHANNEL, not the step type —
    // derive it from whichever channel envelope the author supplied.
    // Three-way, and the middle case is the one that bit. internal_notification's inner type is
    // the CHANNEL, not the step type. task-notification's inner type is the same action spelled
    // with an underscore, and copying the row's hyphen there produces a step that saves, publishes
    // and round-trips clean while the builder's drawer refuses to bind — see INNER_ATTRIBUTE_TYPE.
    // Everything else mirrors the row type, which is right for 53 of the 56 captured examples.
    out.type = node.type === 'internal_notification'
      ? (['sms', 'email', 'notification', 'whatsapp'].find((c) => c in out) ?? node.type)
      : (INNER_ATTRIBUTE_TYPE[node.type] ?? node.type);
  }
  checkAttrKeys(node, out, meta, ctx);
  if (node.type === 'ai_agent') checkAiAgentAttrs(node, out, ctx);
  if (node.type === 'google_sheets') checkGoogleSheetsAttrs(node, out);
  return out;
}

// integrationAccountId — which connected account an INTEGRATION_AI app step or trigger uses. GHL stores it on the
// step / trigger ROOT only when set (models/actions/Marketplace.ts:600; models/Triggers/TriggerMain.ts:912,991), offers
// the account picker only for INTEGRATION_AI (MarketplaceAction.vue:17; TriggerOptions.vue:801-803), and gates SAVE of a
// step without one: shouldGateForIATF = INTEGRATION_AI && appId && no id (helpers/iatf-account.ts:134-139) →
// "Choose a connected account before publishing" (Marketplace.ts:771-782). A tool (useAsTool) is exempt — it falls back to
// the location's default account — and there is no trigger save gate (TriggerMain.hasErrors does not read it).
// INTERNAL (first-party) and unlabelled third-party assets never carry it, so it is refused there.
function integrationAccountFor(node, publisher, kind, ctx) {
  const id = node.integrationAccountId;
  const where = `${kind} '${node.ref ?? node.name ?? node.type}' (${node.type})`;
  if (id === undefined || id === null || id === '') {
    if (publisher === 'INTEGRATION_AI' && kind === 'step')
      ctx?.warn?.(`${where}: Choose a connected account before publishing — an INTEGRATION_AI app step with no `
        + 'integrationAccountId is saved with an error by GHL\'s builder and cannot be published until someone picks the '
        + 'account in the step. Pass integrationAccountId (the connected account id) to set it here.');
    return {};
  }
  if (publisher !== 'INTEGRATION_AI')
    throw new IRError('INTEGRATION_ACCOUNT_NOT_APPLICABLE', `${where}: integrationAccountId applies only to INTEGRATION_AI `
      + `app ${kind}s; this one is ${publisher ? `labelled ${publisher}` : (node.marketplace === true ? 'an unlabelled third-party app' : 'not a marketplace ' + kind)}, `
      + 'and GHL never stores an account on it.');
  if (typeof id !== 'string' || !id.trim())
    throw new IRError('INTEGRATION_ACCOUNT_NOT_APPLICABLE', `${where}: integrationAccountId must be the connected account's id string.`);
  return { integrationAccountId: id };
}

// GHL's own save rules for a Sheets step: GoogleSheetsApi.hasErrors (models/actions/premium-actions/GoogleSheetsApi.ts:
// 367-386) and the per-action getters it reads (:193-363); isValidNumeric / isValidRowSpec (utils/validation.ts:84-150);
// isValidGoogleSheetsColor (constants/google-sheets-colors.ts:28-97). A step failing any of these is saved with the
// builder's error badge and blocks publish, so the engine refuses it instead of writing it.
const SHEETS_TARGET_ROW_ACTIONS = new Set(['update_row', 'update_multiple_rows', 'delete_row', 'format_row', 'remove_row']);
const SHEETS_ROW_SPEC_ACTIONS = new Set(['format_row', 'remove_row']);
const SHEETS_COLUMN_RANGE_ACTIONS = new Set(['create_row', 'create_multiple_rows', 'update_row', 'update_multiple_rows', 'update_row_from_lookup']);
const SHEETS_LOOKUP_ACTIONS = new Set(['lookup_row', 'lookup_multiple_rows']);
const SHEETS_THEME_COLORS = new Set(['TEXT', 'BACKGROUND', 'ACCENT1', 'ACCENT2', 'ACCENT3', 'ACCENT4', 'ACCENT5', 'ACCENT6', 'LINK']);
const sheetsNumeric = (v) => {
  if (!v && v !== 0) return false;
  if (typeof v === 'string') return v.includes('{{') || /^\d{1,}(\.\d{1,})?$/.test(v);
  return true;
};
const sheetsRowSpec = (v) => {
  if (!v && v !== 0) return false;
  const spec = String(v).trim();
  if (!spec) return false;
  if (spec.includes('{{')) return true;
  const tokens = spec.split(',').map((x) => x.trim()).filter(Boolean);
  if (!tokens.length) return false;
  let dataRow = false;
  for (const tok of tokens) {
    if (/^\d+$/.test(tok)) { const r = Number(tok); if (r < 1) return false; if (r > 1) dataRow = true; continue; }
    const m = tok.match(/^(\d+)\s*-\s*(\d+)$/);
    if (!m) return false;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a < 1 || a > b) return false;
    if (b > 1) dataRow = true;
  }
  return dataRow;
};
const sheetsColor = (v) => !v || v.includes('{{') || SHEETS_THEME_COLORS.has(v.trim().toUpperCase())
  || /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(v.trim());
export function checkGoogleSheetsAttrs(node, a) {
  const where = `google_sheets '${node.ref ?? node.name ?? node.id}'`;
  const bad = [];
  const action = a.action?.id;
  for (const k of ['action', 'account', 'drive', 'spreadsheet', 'sheet'])
    if (!a[k]?.id) bad.push(`${k}.id is empty${k === 'account' ? ' (the connected Google account: connect one in the sub-account, then use its id from GET /integrations/google/connections)' : ''}`);
  const hasColumnRange = SHEETS_COLUMN_RANGE_ACTIONS.has(action) || a.options?.createOnEmptyLookup === true;
  if (hasColumnRange) {
    const cr = a.columnRange;
    if (!Array.isArray(cr) || cr.length !== 2 || cr.some((x) => !x)) bad.push('columnRange must be [from, to], both set');
    const vals = a.values;
    const empty = !vals || (Array.isArray(vals) ? (!vals.length || vals.every((x) => !x)) : (typeof vals === 'object' && !Object.keys(vals).length));
    if (empty) bad.push('values needs at least one non-empty cell');
  }
  if (SHEETS_TARGET_ROW_ACTIONS.has(action)) {
    const ok = SHEETS_ROW_SPEC_ACTIONS.has(action) ? sheetsRowSpec(a.targetRow) : sheetsNumeric(a.targetRow);
    if (!ok) bad.push(SHEETS_ROW_SPEC_ACTIONS.has(action)
      ? `targetRow '${a.targetRow ?? ''}' is not a row spec (5, 2, 4-6) that includes a data row above 1`
      : `targetRow '${a.targetRow ?? ''}' is not a row number`);
  }
  if (action === 'lookup_multiple_rows' && !sheetsNumeric(a.rowCount)) bad.push('rowCount is required for lookup_multiple_rows');
  if (SHEETS_LOOKUP_ACTIONS.has(action)) {
    const lc = a.lookupColumns;
    if (!lc?.main?.column) bad.push('Lookup Column is missing (lookupColumns.main.column)');
    if (!lc?.main?.value) bad.push('Lookup Value is missing (lookupColumns.main.value)');
    if (lc?.extra) {
      if (!lc.extra.column) bad.push('Extra Lookup Column is missing');
      else if (lc.extra.column === lc.main?.column) bad.push('Extra Lookup Column cannot be the same as the Lookup Column');
      if (!lc.extra.value) bad.push('Extra Lookup Value is missing');
    }
  }
  if (action === 'format_row') {
    const f = a.formatting ?? {};
    const size = f.fontSize;
    if (!(f.backgroundColor || f.textColor || f.bold != null || f.italic != null || f.strikethrough != null || (size != null && String(size).trim() !== '')))
      bad.push('formatting needs at least one option (backgroundColor, textColor, bold, italic, strikethrough, fontSize)');
    if (size != null && String(size).trim() !== '' && (!/^\d+$/.test(String(size).trim()) || Number(size) < 1 || Number(size) > 400))
      bad.push(`formatting.fontSize ${JSON.stringify(size)} must be a whole number 1-400`);
    if (!sheetsColor(f.backgroundColor) || !sheetsColor(f.textColor))
      bad.push('formatting colours are #RGB / #RRGGBB, a merge tag or a theme token (TEXT, BACKGROUND, ACCENT1-6, LINK)');
  }
  if (bad.length)
    throw new IRError('SHEETS_INCOMPLETE', `${where} (${action || 'no action'}): ${bad.join('; ')}. GHL's builder saves this `
      + 'step with an error badge and refuses to publish it (GoogleSheetsApi.hasErrors).');
}

// ai_agent keys the drawer writes beyond the example's seven (catalogue correction in required-fields.mjs).
// Limits are the builder's: MAX_SKILLS_PER_ACTION = 10 (hooks/use-agent-skill-attachment.ts:26), a budget separate
// from AIAgent.MAX_TOOLS = 10, which counts tools + MCP connections (models/actions/AIAgent.ts:155-162). The tool cap
// is a picker limit, not a save gate (hasErrors does not read it), so exceeding it warns rather than refuses.
// The Skills section is behind a DATE gate, isLevelUp2026Enabled (states/app.ts:1080-1094): the gate date moved to
// 2026-10-27T16:00Z (RL). Skills before it are REFUSED (the builder does not show them, and the skills service answered 404 on the
// test sub-account), not warned. Web search is `nativeTools`: the engine default is OFF; it is emitted only when the spec asks for it.
export const AI_AGENT_MAX_SKILLS = 10;
export const AI_AGENT_MAX_TOOLS = 10;
export const AI_AGENT_SKILLS_PUBLIC_AT = Date.parse('2026-10-27T16:00:00.000Z');
export const AI_AGENT_NATIVE_TOOL_NAMES = ['web_search'];
const NATIVE_TOOL_KEYS = ['id', 'toolName', 'description', 'attributes'];
export function checkAiAgentAttrs(node, a, ctx, now = ctx?.now ?? Date.now()) {
  const where = `ai_agent '${node.ref ?? node.name ?? node.id}'`;
  if (a.nativeTools !== undefined) {
    if (!Array.isArray(a.nativeTools))
      throw new IRError('AGENT_NATIVE_TOOLS', `${where}: nativeTools must be an array of {id, toolName, description, attributes}, not ${typeof a.nativeTools}.`);
    // An empty list deletes the key, as the builder does: no web search is switched on.
    if (a.nativeTools.length === 0) delete a.nativeTools;
    else for (const t of a.nativeTools) {
      const keys = t && typeof t === 'object' && !Array.isArray(t) ? Object.keys(t) : null;
      if (!keys || keys.length !== NATIVE_TOOL_KEYS.length || keys.some((k) => !NATIVE_TOOL_KEYS.includes(k))
        || typeof t.id !== 'string' || !t.id.trim() || typeof t.description !== 'string' || !t.attributes || typeof t.attributes !== 'object' || Array.isArray(t.attributes))
        throw new IRError('AGENT_NATIVE_TOOLS', `${where}: each nativeTools entry is exactly {id, toolName, description, attributes}; got ${JSON.stringify(t)}.`);
      if (!AI_AGENT_NATIVE_TOOL_NAMES.includes(t.toolName))
        throw new IRError('AGENT_NATIVE_TOOLS', `${where}: toolName '${t.toolName}' is not a native tool the engine knows (${AI_AGENT_NATIVE_TOOL_NAMES.join(', ')}).`);
    }
  }
  if (a.skills !== undefined) {
    if (!Array.isArray(a.skills))
      throw new IRError('AGENT_SKILLS', `${where}: skills must be an array of {id, name}, not ${typeof a.skills}.`);
    if (a.skills.length > AI_AGENT_MAX_SKILLS)
      throw new IRError('AGENT_SKILLS', `${where}: ${a.skills.length} skills — the builder attaches at most `
        + `${AI_AGENT_MAX_SKILLS} per step (MAX_SKILLS_PER_ACTION).`);
    const seen = new Set();
    for (const s of a.skills) {
      const keys = s && typeof s === 'object' && !Array.isArray(s) ? Object.keys(s) : null;
      if (!keys || typeof s.id !== 'string' || !s.id.trim() || typeof s.name !== 'string' || keys.some((k) => k !== 'id' && k !== 'name'))
        throw new IRError('AGENT_SKILLS', `${where}: each skill is exactly {id, name} with a non-empty string id `
          + `(builtin:<key> or a skill document id from GET /workflow/agent/{loc}/skills); got ${JSON.stringify(s)}.`);
      if (seen.has(s.id)) throw new IRError('AGENT_SKILLS', `${where}: skill '${s.id}' is attached twice.`);
      seen.add(s.id);
    }
    if (a.skills.length && now < AI_AGENT_SKILLS_PUBLIC_AT)
      throw new IRError('AGENT_SKILLS_GATE', `${where}: skills are refused before 2026-10-27T16:00Z — GHL's builder hides the Skills `
        + 'section until then (a date gate), and the skills service answered 404 to list and resolve on the test sub-account '
        + '(2026-09-29). Remove the skills, or build after the gate and check GET /workflow/agent/{loc}/skills on the target account.');
  }
  if (a.mcpConnections !== undefined && (!Array.isArray(a.mcpConnections)
    || a.mcpConnections.some((c) => !c || typeof c !== 'object' || typeof c.connectionId !== 'string' || !c.connectionId)))
    throw new IRError('AGENT_MCP', `${where}: mcpConnections is the drawer's [{connectionId, name, serverUrl, selectedTools}] `
      + 'list; the engine passes it through but does not author it — connect MCP servers in the builder.');
  if (a.templateId !== undefined && a.templateId !== null && typeof a.templateId !== 'string')
    throw new IRError('AGENT_TEMPLATE', `${where}: templateId is the id string of an applied agent template (set by the builder).`);
  if (a.disableToolOutputGuards !== undefined && typeof a.disableToolOutputGuards !== 'boolean')
    throw new IRError('AGENT_GUARDS', `${where}: disableToolOutputGuards is a boolean switch.`);
  const toolCount = (Array.isArray(a.tools) ? a.tools.length : 0) + (Array.isArray(a.mcpConnections) ? a.mcpConnections.length : 0);
  if (toolCount > AI_AGENT_MAX_TOOLS)
    ctx?.warn?.(`${where}: ${toolCount} tools + MCP connections — the builder's picker stops at ${AI_AGENT_MAX_TOOLS} (AIAgent.MAX_TOOLS).`);
}

// Attribute keys the compiler/orchestrator/resolver own, plus the documented
// name-authoring intent keys (the resolver adds the resolved id but keeps the name).
// `pipeline` and `stage` are NOT here. The opportunity types never reach this generic path any
// more (parseIR canonicalises the wire names), and whitelisting them was the ONLY way a NAME could
// reach the wire — the comment above claimed the resolver keeps the name beside the id, but on
// this path the resolver never ran at all (F5-09 / T1-1).
export const ENGINE_ATTR_KEYS = new Set(['type', '__customInputs__', '__customInputFields__', '_template',
  'user', 'calendar', 'agent', 'employee', 'assignedEmployeeId']);

// An invented attribute key (e.g. `message` instead of `body` on sms) saves fine
// but renders a blank step at runtime — fail at compile instead. Enforced only
// where the catalog carries a verified-live example whose key set we trust;
// bundle-derived/marketplace shapes are too loosely known to fail closed on.
const knownAttrKeySet = (meta) => new Set([...(meta.attrKeys ?? []), ...(meta.requiredFields ?? []).map((k) => k.split('.')[0]), ...ENGINE_ATTR_KEYS]);
// ctx.__storedAttrKeys: on modifyStep, the keys the STORED step already carried. Those are GHL's, not an author's guess — a
// key GHL added to the type after the catalogue was cut must not refuse every later edit of the step (W6a item 13).
function checkAttrKeys(node, out, meta, ctx) {
  if (meta.confidence !== 'verified-live' || !Array.isArray(meta.attrKeys) || meta.attrKeys.length === 0) return;
  const known = knownAttrKeySet(meta);
  const stored = ctx?.__storedAttrKeys;
  const bad = Object.keys(out).filter((k) => !known.has(k) && !stored?.has(k));
  if (bad.length)
    throw new IRError('ATTR_KEY',
      `unknown attribute key(s) [${bad.join(', ')}] on '${node.ref}' (${node.type}) — ` +
      `known keys for this type: ${meta.attrKeys.join(', ')}. ${node.type === 'edit_conversation' && bad.includes('archive') ? 'HighLevel draws this step from its app list, and archive belongs to that form: write marketplace: true at the step. ' : ''}An invented key saves but renders a blank step; ` +
      `check the corpus example (${meta.example ?? 'catalog'}) for the real shape.`);
}

// Opportunity actions store their fields in a __customInputFields__ array
// (live-verified shape). Each field = {filterField, value, dataType, valueFieldType, __customInputs__}.
// The IR supplies resolved pipelineId + stageId (the orchestrator resolves names→ids via the
// pipelines list, like tags/templates).
// A numeric opp field (valueFieldType 'numerical', e.g. monetaryValue) must carry a
// NUMBER on the wire, not a stringified one. The builder stores it in a numeric model
// and silently drops a string: the field renders EMPTY and the next UI save blanks the
// value (live-verified 2026-07-18 on a client account). Runtime
// coerced the string fine, so this was invisible until a node was reopened. A value that
// is NOT a finite number (a {{merge-field}} token, an empty string) is left untouched —
// there is no better shape for it and coercing would corrupt it (NaN / a spurious 0).
function coerceOppValue(value, valueFieldType) {
  if (valueFieldType !== 'numerical') return value;
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return value;
}
/** HighLevel knows the four words in small letters only. Anything else, such as a merge tag, stays as it is. */
const cardStatus = (value) => { const word = String(value ?? '').trim().toLowerCase(); return OPP_STATUSES.has(word) ? word : value; };
// customInputs: the row's __customInputs__ — empty for most rows; a DATE custom field carries {value:'date'} (bl-407).
function oppField(filterField, value, dataType, valueFieldType, customInputs = {}) {
  const f = { __customInputs__: customInputs, filterField, value: filterField === 'status' ? cardStatus(value) : coerceOppValue(value, valueFieldType), valueFieldType };
  if (dataType !== undefined) f.dataType = dataType;   // absence is legal; never inject a dialect
  return f;
}
// Emit a standard opportunity field on the NAME-authoring path, using the shape the builder's
// own picker assigns it. The name path (unlike updates[]) has always emitted an explicit
// dataType, so this keeps that contract for the fields added 2026-08-03 too.
function stdOppField(filterField, value) {
  const { valueFieldType, dataType } = defaultOppFieldShape(filterField);
  return oppField(filterField, value, dataType, valueFieldType);
}

// `lostReasonId` is meaningless — and actively deleted — without `status: 'lost'` in the SAME
// step. This is not a UI nicety. The builder's own field-picker generator (shipped inside the
// action asset, see catalog/opp-field-rulebook.json) enforces it twice:
//   handleStatusField()        disables the Lost Reason option unless a status entry exists
//                              whose value is 'lost'
//   checkForDependantOptions() SPLICES an existing lostReasonId entry straight out of
//                              __customInputFields__ when status is absent or not 'lost'
// Identical code in the create asset and the update asset. Live-confirmed in the UI on Grom UK
// 2026-08-03: the Lost Reason picker only appears once Status is set to Lost.
// So a step carrying a lost reason without the lost status is the exact failure class
// EMPTY_STEP / OPP_UNASSOCIATED exist to prevent — it saves, it round-trips, and the reason
// silently evaporates. Fail loud at compile instead.
// Also puts status BEFORE the lost reason, which is the only order the builder can produce
// (fidelity, not correctness — the generator's lookups are findIndex-based, order-independent).
function enforceLostReasonPrerequisite(f, ref, stepType) {
  const lostAt = f.findIndex((x) => x.filterField === 'lostReasonId');
  if (lostAt === -1) return;
  const statusAt = f.findIndex((x) => x.filterField === 'status');
  const statusVal = statusAt === -1 ? undefined : f[statusAt].value;
  if (statusAt === -1 || String(statusVal).toLowerCase() !== 'lost')
    throw new IRError('OPP_LOST_REASON_NO_LOST_STATUS',
      `${stepType} '${ref}' sets 'lostReasonId' but ${
        statusAt === -1
          ? "the step has no 'status' field"
          : `the step's status is '${statusVal}', not 'lost'`
      }. GHL only accepts a lost reason on an opportunity being marked LOST: the builder `
      + `disables the Lost Reason picker until Status is 'lost', and DELETES an existing `
      + `lostReasonId entry when it isn't — so this step would save, round-trip clean, and `
      + `drop the reason. Set status to 'lost' in the same step${
        statusAt === -1 ? '' : ", or drop 'lostReasonId'"
      }.${
        statusVal !== undefined && /\{\{/.test(String(statusVal))
          ? " (A merge-field status can't be proven to be 'lost' at compile time — author the "
            + 'literal status on the step that sets the lost reason.)'
          : ''
      }`);
  if (statusAt > lostAt) f.splice(lostAt, 0, f.splice(statusAt, 1)[0]);
}
// create_opportunity's author keys, mirroring UPDATE_OPP_AUTHOR_KEYS below. Without this
// guard the generic checkAttrKeys pass is skipped wholesale for this type (it validates
// against the EMITTED keys, none of which an author writes here), so a typo — or the
// natural mistake of writing the GHL-side spellings `pipeline_id` / `pipeline_stage_id` —
// dropped SILENTLY and produced an opportunity with no pipeline and no stage. It built
// clean, verified clean, and the builder showed no error. Live-diagnosed 2026-07-25 on AU.
// lostReasonId / forecastExpectedCloseDate / forecastProbability added 2026-08-03 — they are
// in the builder's picker for BOTH create and update (the create asset carries the same
// standardFieldMappingOptions() table, lost-reason gate included) but were missing from the
// engine's field table. Author key == emitted filterField for all three; no alias is invented.
const CREATE_OPP_AUTHOR_KEYS = new Set([
  'pipelineId', 'stageId', 'status', 'name', 'source', 'value',
  'lostReasonId', 'forecastExpectedCloseDate', 'forecastProbability',
  'pipeline', 'stage', 'lostReason',    // pre-resolve name path (resolve.mjs → *Id)
  'customFields',   // w6d-4 (bl-402): [{field:'custom_fields.<id>', value}], the same rows as updates[] on the update step
]);
const CREATE_OPP_ALIASES = {
  pipelineStageId: 'stageId', stage_id: 'stageId', pipeline_stage_id: 'stageId',
  pipeline_id: 'pipelineId', monetaryValue: 'value',
};
// A pipeline/stage/lost-reason NAME that was never resolved to an id is not a shape the builder can
// paper over: written verbatim it moves nothing (F5-09 / T1-1). A build and an edit resolve names first
// (resolveIR, resolveOps); what is still a name here was compiled without them.
function refuseUnresolvedOppNames(a, ref, stepType, ctx) {
  const missing = [];
  if (a.pipeline != null && a.pipelineId == null) missing.push(`pipeline '${a.pipeline}'`);
  if (a.stage != null && a.stageId == null) missing.push(`stage '${a.stage}'`);
  if (a.lostReason != null && a.lostReasonId == null) missing.push(`lostReason '${a.lostReason}'`);
  if (!missing.length) return;
  const detail = `${stepType} '${ref}' names ${missing.join(' and ')} but no id was resolved for it. `
    + `build_workflow and edit_workflow read the account's pipelines for this; without them write `
    + `pipelineId/stageId from list_account_entities. A name written to the wire moves nothing.`;
  // `ignoreUnresolved` is the caller's documented, deliberate "build it anyway, pointing at
  // nothing" — the same opt-out orchestrate applies to the dependency abort. Honour it here too
  // (loudly) rather than silently revoking a hatch: an unreachable hatch is its own defect class.
  if (ctx?.ignoreUnresolved === true) { ctx.warn?.(`UNRESOLVED_NAME (ignored): ${detail}`); return; }
  throw new IRError('UNRESOLVED_NAME', detail);
}

// THE UPSERT. `create_opportunity` is the builder's own "Create/Update Opportunity" action
// (`recovered-source/src/models/actions/CreateOpportunity.ts:26`, locale key
// `create_update_opportunity`): if the running contact already has an opportunity in that
// pipeline it UPDATES it, and only creates when there is none. That is what an author asking for
// "create an opportunity" almost always means, and it is what the drawer offers.
//
// The engine used to compile this intent to `internal_create_opportunity`, a picker-invisible
// helper with no validator and no upsert semantics: it CREATES, always, and answers
// `400 OPPORTUNITY_NO_DUPLICATE` at runtime the moment the contact already has a card. Nothing in
// build, publish or round-trip saw it — the step saves, verifies, and silently no-ops for every
// returning contact. One client build had 31 such steps retyped by hand (2026-09-06).
//
// Measured end to end on the test sub-account 2026-09-07, one contact, both step types:
// create_opportunity created a card and then UPDATED THE SAME ID on a second run (value and stage
// both moved, createdAt unchanged, still one card); internal_create_opportunity on that same
// contact answered 400 OPPORTUNITY_NO_DUPLICATE with meta.existingId naming that card, and the log
// row reads `status: "skipped"`, `isSkipped: true`, `needRetry: false`. The run does NOT fail —
// which is why nothing ever surfaced it. Anything asserting this step ran must look for `skipped`,
// not for the absence of an error.
//
// The two switches are the drawer's, and they are mutually exclusive there:
//   allowBackward → allow_backward  "allow opportunity to move to any previous stage in pipeline"
//   allowMultiple → allow_multiple  "allow duplicate opportunities" — the opt-OUT of the upsert
// Both default false when absent, exactly as the drawer renders an undefined value.
const UPSERT_OPP_AUTHOR_KEYS = new Set([
  'pipelineId', 'stageId', 'status', 'name', 'source', 'value', 'lostReasonId',
  'allowBackward', 'allowMultiple',
  'pipeline', 'stage', 'lostReason',    // pre-resolve name path (resolve.mjs → *Id)
]);
const UPSERT_OPP_ALIASES = {
  pipelineStageId: 'stageId', stage_id: 'stageId', pipeline_stage_id: 'stageId',
  pipeline_id: 'pipelineId', monetaryValue: 'value', monetary_value: 'value',
  opportunity_name: 'name', opportunity_source: 'source', opportunity_status: 'status',
  allow_backward: 'allowBackward', allow_multiple: 'allowMultiple',
};
// Only the STRICT type carries these: they are top-level filterFields on the internal helper's
// picker, and the legacy action has no slot for them — its extras live in `fields[]`, whose shape
// no capture in this repo proves. Emitting a guess is how a step round-trips clean and drops a
// value, so this refuses and names the alternative instead.
const STRICT_ONLY_OPP_KEYS = new Set(['forecastExpectedCloseDate', 'forecastProbability']);

const OPP_STATUSES = new Set(['open', 'won', 'lost', 'abandoned']);

function createOpportunityAttributes(a, ref, ctx) {
  refuseUnresolvedOppNames(a, ref, 'create_opportunity', ctx);
  const strictOnly = Object.keys(a).filter((k) => STRICT_ONLY_OPP_KEYS.has(k));
  if (strictOnly.length)
    throw new IRError('OPP_STRICT_ONLY_ATTR',
      `create_opportunity '${ref}' sets [${strictOnly.join(', ')}], which only the create-only `
      + `helper accepts. The builder's Create/Update Opportunity action has no top-level slot for `
      + `them — they would round-trip clean and never be written. Either drop them, or author the `
      + `step as type 'create_opportunity_strict' (which emits internal_create_opportunity and `
      + `does NOT update an existing card: the runtime answers 400 OPPORTUNITY_NO_DUPLICATE and marks the step SKIPPED, so the run walks on and nothing is written).`);
  const bad = Object.keys(a).filter((k) => !UPSERT_OPP_AUTHOR_KEYS.has(k));
  if (bad.length)
    throw new IRError('UNKNOWN_ATTR',
      `create_opportunity '${ref}' has unknown attribute key(s) [${bad.join(', ')}]${
        bad.some((k) => UPSERT_OPP_ALIASES[k])
          ? ` — did you mean ${bad.filter((k) => UPSERT_OPP_ALIASES[k]).map((k) => `'${UPSERT_OPP_ALIASES[k]}' (not '${k}')`).join(', ')}?`
          : ''
      }. Author keys: ${[...UPSERT_OPP_AUTHOR_KEYS].join(', ')}. You author camelCase; the wire `
      + `shape is snake_case (stageId → pipeline_stage_id). An ignored key compiles to a step that `
      + `saves, round-trips clean, and writes nothing.`);
  // GHL's own validator refuses a step with no pipeline (`pipeline_required`), and the drawer's
  // hasErrors getter agrees — `!this.attributes.pipeline_id` is its first clause.
  //
  // Keyed on "no pipeline was AUTHORED", not "no id resolved". An author who named a pipeline that
  // the account does not have has already met refuseUnresolvedOppNames above, which throws — or
  // warns and continues under the caller's deliberate `ignoreUnresolved` hatch. Throwing again
  // here would revoke that hatch, and an unreachable hatch is its own defect class.
  if (a.pipelineId == null && a.pipeline == null)
    throw new IRError('OPP_NO_PIPELINE',
      `create_opportunity '${ref}' has no pipelineId. GHL's createOpportunityActionValidator emits `
      + `'pipeline_required' without one and the builder renders the step with an error badge.`);
  if (a.status != null && !/\{\{/.test(String(a.status)) && !OPP_STATUSES.has(cardStatus(a.status)))
    throw new IRError('OPP_BAD_STATUS',
      `create_opportunity '${ref}' sets status '${a.status}'. GHL's Status enum is `
      + `${[...OPP_STATUSES].join(' | ')}.`);
  if (a.lostReasonId != null && cardStatus(a.status) !== 'lost')
    throw new IRError('OPP_LOST_REASON_NO_LOST_STATUS',
      `create_opportunity '${ref}' sets 'lostReasonId' but its status is `
      + `${a.status == null ? 'unset' : `'${a.status}'`}, not 'lost'. GHL only accepts a lost `
      + `reason on an opportunity being marked LOST — the builder disables the picker until then `
      + `and DELETES the entry when it isn't, so this step would save and drop the reason.`);
  // A stage-less step is legitimate here and NOT an error: this action updates, and a real
  // captured example is a status-only move with no stage at all. But a CREATE needs one, so the
  // ambiguity is worth a word rather than a refusal.
  if (a.stageId == null)
    ctx?.warn?.(`OPP_NO_STAGE: create_opportunity '${ref}' has no stageId. That is valid for a `
      + `step that only updates an existing card (status, value, name), but when no opportunity `
      + `exists yet the runtime needs a stage to create one. Author stageId unless this step is `
      + `deliberately update-only.`);
  const out = {
    type: 'create_opportunity',
    pipeline_id: a.pipelineId,
    // The builder writes all four of these on every save, empty string when unset, and the
    // captured corpus rows carry them at 100%. Matching that exactly keeps a round-trip clean.
    pipeline_stage_id: a.stageId ?? '',
    opportunity_name: a.name ?? '',
    opportunity_source: a.source ?? '',
    opportunity_status: cardStatus(a.status ?? 'open'),
    monetary_value: a.value == null ? '' : String(a.value),
    fields: [],
  };
  if (a.lostReasonId != null) out.lostReasonId = a.lostReasonId;
  // Emitted only when authored. The drawer treats undefined as false and the two are mutually
  // exclusive in its handlers, so authoring both is a contradiction, not a preference.
  if (a.allowBackward === true && a.allowMultiple === true)
    throw new IRError('OPP_BACKWARD_AND_MULTIPLE',
      `create_opportunity '${ref}' sets allowBackward and allowMultiple together. The builder's `
      + `own handlers clear one when the other is switched on: 'move to an earlier stage' acts on `
      + `the existing card, 'allow duplicates' refuses to touch it and makes a second one.`);
  if (a.allowBackward != null) out.allow_backward = a.allowBackward === true;
  if (a.allowMultiple != null) out.allow_multiple = a.allowMultiple === true;
  return out;
}

function createOpportunityStrictAttributes(a, ref, ctx) {
  refuseUnresolvedOppNames(a, ref, 'create_opportunity_strict', ctx);
  const bad = Object.keys(a).filter((k) => !CREATE_OPP_AUTHOR_KEYS.has(k));
  if (bad.length)
    throw new IRError('UNKNOWN_ATTR',
      `create_opportunity_strict '${ref}' has unknown attribute key(s) [${bad.join(', ')}]${
        bad.some((k) => CREATE_OPP_ALIASES[k])
          ? ` — did you mean ${bad.filter((k) => CREATE_OPP_ALIASES[k]).map((k) => `'${CREATE_OPP_ALIASES[k]}' (not '${k}')`).join(', ')}?`
          : ''
      }. Author keys: ${[...CREATE_OPP_AUTHOR_KEYS].join(', ')}. NOTE the asymmetry — you author `
      + `'stageId', which compiles to the filterField 'pipelineStageId'. An ignored key compiles `
      + `to a step that saves, round-trips clean, and creates an opportunity with no pipeline.`);
  // GHL's own create-opportunity validator requires BOTH pipeline and stage. A stage
  // without a pipeline renders as a DISABLED node in the builder (live-confirmed
  // 2026-07-25): the stage picker cannot resolve its options without a pipeline to
  // scope them to.
  if (a.stageId != null && a.pipelineId == null)
    throw new IRError('OPP_STAGE_NO_PIPELINE',
      `create_opportunity_strict '${ref}' sets stageId without pipelineId. GHL scopes the stage `
      + `picker to a pipeline, so a stage-only step renders DISABLED in the builder and `
      + `never runs. Always author pipelineId alongside stageId.`);
  const f = [];
  if (a.name != null) f.push(oppField('name', a.name, 'TEXT', 'string'));
  if (a.stageId != null) f.push(oppField('pipelineStageId', a.stageId, 'SINGLE_OPTIONS', 'select'));
  f.push(oppField('status', a.status ?? 'open', 'SINGLE_OPTIONS', 'select'));
  if (a.lostReasonId != null) f.push(stdOppField('lostReasonId', a.lostReasonId));
  if (a.source != null) f.push(oppField('source', a.source, 'TEXT', 'string'));
  if (a.value != null) f.push(oppField('monetaryValue', a.value, 'NUMERICAL', 'numerical'));
  if (a.forecastExpectedCloseDate != null) f.push(stdOppField('forecastExpectedCloseDate', a.forecastExpectedCloseDate));
  if (a.forecastProbability != null) f.push(stdOppField('forecastProbability', a.forecastProbability));
  // Custom fields go AFTER the standard rows (w6d-4, bl-402), in the same row shape as an update step's updates[] (resolveOppUpdateField).
  if (Array.isArray(a.customFields)) for (const u of a.customFields) f.push(resolveOppUpdateField(u, ref, ctx));
  enforceLostReasonPrerequisite(f, ref, 'create_opportunity_strict');
  for (const field of f) checkOppFieldShape(field, { ref, warn: ctx?.warn });
  return { pipelineId: a.pipelineId, type: 'internal_create_opportunity', __customInputFields__: f, __customInputs__: {} };
}
// update_opportunity fields come from EITHER an explicit updates[] (full control) or the
// documented name-authoring path — attributes.pipeline/stage, which resolve.mjs turns into
// pipelineId/stageId exactly like create_opportunity. Reading only `updates` made the
// documented path compile to __customInputFields__:[] — a step that round-trips clean and
// no-ops at runtime (live 2026-07-16: a "move to Deposit Paid" step that never moved
// anything). Both paths now work; neither may produce an empty field list.
//
// allowBackward gates BACKWARD stage moves. GHL logs a regression (e.g. Booked →
// Deposit Paid on a cancellation) as [skipped] when this is false — the default — and the
// opportunity never moves. Any step that can move an opp EARLIER in its pipeline must set
// allowBackward:true. See references/build-recipe.md §6.
// The name-authoring path's known keys. The generic unknown-key guard (checkAttrKeys)
// can't police this step: it validates against the catalog's EMITTED attrKeys
// (allowBackward/type/__customInputFields__/…), none of which an author writes here —
// so every authored key looks "unknown" to it and the check is skipped wholesale.
// That left this path silently dropping typos. The trap that actually bites is
// `pipelineStageId`: it is what GHL calls the field, it is what this function EMITS, and
// it is the name the field carries in every live blob — so it is the obvious thing to
// write. The author-side key is `stageId`. Writing the emitted name got you a step with
// a pipeline and no stage, which round-trips clean and no-ops at runtime (the live
// 2026-07-16 "move to Deposit Paid that never moved anything").
const UPDATE_OPP_AUTHOR_KEYS = new Set([
  'updates', 'pipelineId', 'stageId', 'status', 'name', 'source', 'value', 'allowBackward',
  // added 2026-08-03 — see CREATE_OPP_AUTHOR_KEYS. Author key == emitted filterField.
  'lostReasonId', 'forecastExpectedCloseDate', 'forecastProbability',
  'pipeline', 'stage', 'lostReason',    // pre-resolve name path (resolve.mjs → *Id)
]);
const UPDATE_OPP_ALIASES = { pipelineStageId: 'stageId', stage_id: 'stageId', pipeline_id: 'pipelineId', monetaryValue: 'value' };

// The row shape the builder stores for a custom opportunity field, by its dataType (w6d-4, bl-407 and bl-409). Only the dataTypes whose
// shape is evidenced are listed; the rest keep the engine's 'string' default. DATE: the UI's custom-input shape (a live UI-built row:
// __customInputs__ {value:'date'}, the value a merge tag such as {{right_now.middle_endian_date}}). NUMERICAL and MONETORY: 'numerical',
// the value a JSON number (a live UI-built row, bl-410).
const CUSTOM_ROW_SHAPE = Object.freeze({
  DATE: Object.freeze({ valueFieldType: 'custom-input', customInputs: Object.freeze({ value: 'date' }) }),
  NUMERICAL: Object.freeze({ valueFieldType: 'numerical' }),
  MONETORY: Object.freeze({ valueFieldType: 'numerical' }),
});

// Resolve one updates[] entry to a compiled oppField, classifying its filterField:
//   standard opp field  -> attested shape (omitted valueFieldType resolves from the table)
//   known custom field  -> row 2: warn, pass through (shape join is §7b, still blocked)
//   genuinely unknown    -> row 3: throw (a claim about the engine's own knowledge, safe)
function resolveOppUpdateField(u, ref, ctx) {
  const ff = u.field;
  if (STANDARD_OPP_FIELDS.has(ff)) {
    const vft = u.valueFieldType ?? defaultOppFieldShape(ff).valueFieldType;
    const f = oppField(ff, u.value, u.dataType, vft);   // dataType omitted unless authored
    checkOppFieldShape(f, { ref, warn: ctx?.warn });
    return f;
  }
  // A CUSTOM field must be addressed as `custom_fields.<id>`. The action turns filterField into a
  // TOP-LEVEL body property, and the opportunities DTO whitelists those — a bare id comes back
  // `property <id> should not exist` and the step SKIPS with a 400 buried in the log row
  // (live-proven, GROM sandbox 2026-08-30). The prefix is what makes it build a customFields
  // entry instead. Accept every spelling an author might reach for; emit only the wire one.
  const bare = ff.startsWith(OPP_CUSTOM_FIELD_PREFIX) ? ff.slice(OPP_CUSTOM_FIELD_PREFIX.length) : ff;
  const cf = ctx?.customFields?.find((c) => c.id === bare || c.fieldKey === bare);
  if (cf) {
    // entities.mjs already carries dataType per field, so the join this used to defer is
    // available: emit the account's own dataType rather than warning that it went unvalidated.
    const dataType = u.dataType ?? cf.dataType;
    const shape = CUSTOM_ROW_SHAPE[cf.dataType];
    // The drawer's own shapes (w6d-4): a DATE row is the custom-input shape with __customInputs__ {value:'date'} (bl-407); a NUMERICAL
    // row is 'numerical' and holds a JSON number (bl-409). Other custom fields keep the engine's 'string' default.
    const valueFieldType = u.valueFieldType ?? shape?.valueFieldType ?? 'string';
    if (valueFieldType === 'numerical' && typeof u.value === 'string' && /\{\{/.test(u.value))
      throw new IRError('OPP_NUMERIC_MERGE_TAG',
        `update_opportunity '${ref}': the numeric field '${cf.name ?? ff}' takes a merge tag (${u.value}). The builder's `
        + `numeric row does not take a merge tag from the UI (bl-410), so the value would not render. Author a literal number, `
        + `or put the merge tag in a text field.`);
    return oppField(`${OPP_CUSTOM_FIELD_PREFIX}${cf.id}`, u.value, dataType, valueFieldType, { ...(shape?.customInputs ?? {}) });
  }
  // Row 3 is a claim: "this field is genuinely unknown." The engine may only make that
  // claim when it actually HAS the account's field list. Only throw when a customFields
  // list WAS supplied (and the field isn't in it) — an empty array counts as a supplied
  // list. With no list in this compile context (e.g. a non-orchestrate caller that didn't
  // fetch fields), degrade to passthrough so a real custom field never hits a false throw.
  if (Array.isArray(ctx?.customFields)) {
    throw new IRError('OPP_FIELD_UNKNOWN',
      `update_opportunity '${ref}': filterField '${ff}' is neither a standard opportunity field `
      + `(${[...STANDARD_OPP_FIELDS].join(', ')}) nor a custom field in this account. `
      + `Pass explicit dataType/valueFieldType, or check the field id.`);
  }
  ctx?.warn?.(`OPP_SHAPE: update_opportunity '${ref}' filterField '${ff}' not classified `
    + `(no customFields list in this compile context) — emitted as authored`);
  return oppField(ff, u.value, u.dataType, u.valueFieldType ?? 'string');
}

function updateOpportunityAttributes(a, ref, ctx) {
  refuseUnresolvedOppNames(a, ref, 'update_opportunity', ctx);
  const bad = Object.keys(a).filter((k) => !UPDATE_OPP_AUTHOR_KEYS.has(k));
  if (bad.length)
    throw new IRError('UNKNOWN_ATTR',
      `update_opportunity '${ref}' has unknown attribute key(s) [${bad.join(', ')}]${
        bad.some((k) => UPDATE_OPP_ALIASES[k])
          ? ` — did you mean ${bad.filter((k) => UPDATE_OPP_ALIASES[k]).map((k) => `'${UPDATE_OPP_ALIASES[k]}' (not '${k}')`).join(', ')}?`
          : ''
      }. Author keys: ${[...UPDATE_OPP_AUTHOR_KEYS].join(', ')}. NOTE the asymmetry — you author 'stageId', `
      + `which compiles to the filterField 'pipelineStageId'; 'pipelineId' is the same on both sides. `
      + `An ignored key compiles to a step that saves, round-trips clean, and no-ops at runtime.`);
  const explicit = (a.updates ?? []).map((u) => resolveOppUpdateField(u, ref, ctx));
  const f = [];
  // bl-731: a pipeline and a stage authored beside updates[] are written too. Before this, the name path below ran only when updates[] was
  // empty, so a new step with pipelineId, stageId and updates[] kept only its custom-field rows and the card did not move.
  if (explicit.length) {
    // w6d-4 QA FAIL item 1 (orchestrator ruling): every name-path key authored beside updates[] is written too, as the same rows the name
    // path writes (the step's own __customInputFields__ list holds them with the pipeline and stage). A key already carried by an explicit
    // updates[] row is not written twice: the explicit row wins. Nothing authored is silently dropped (live readback: TEST-CONF-W6D-4-rows).
    const has = (ff) => explicit.some((x) => x.filterField === ff);
    if (a.pipelineId != null && !has('pipelineId')) f.push(oppField('pipelineId', a.pipelineId, 'SINGLE_OPTIONS', 'select'));
    if (a.stageId != null && !has('pipelineStageId')) f.push(oppField('pipelineStageId', a.stageId, 'SINGLE_OPTIONS', 'select'));
    if (a.status != null && !has('status')) f.push(oppField('status', a.status, 'SINGLE_OPTIONS', 'select'));
    if (a.lostReasonId != null && !has('lostReasonId')) f.push(stdOppField('lostReasonId', a.lostReasonId));
    if (a.name != null && !has('name')) f.push(oppField('name', a.name, 'TEXT', 'string'));
    if (a.source != null && !has('source')) f.push(oppField('source', a.source, 'TEXT', 'string'));
    if (a.value != null && !has('monetaryValue')) f.push(oppField('monetaryValue', a.value, 'NUMERICAL', 'numerical'));
    if (a.forecastExpectedCloseDate != null && !has('forecastExpectedCloseDate')) f.push(stdOppField('forecastExpectedCloseDate', a.forecastExpectedCloseDate));
    if (a.forecastProbability != null && !has('forecastProbability')) f.push(stdOppField('forecastProbability', a.forecastProbability));
    f.push(...explicit);
  }
  if (!explicit.length) {
    if (a.pipelineId != null) f.push(oppField('pipelineId', a.pipelineId, 'SINGLE_OPTIONS', 'select'));
    if (a.stageId != null) f.push(oppField('pipelineStageId', a.stageId, 'SINGLE_OPTIONS', 'select'));
    if (a.status != null) f.push(oppField('status', a.status, 'SINGLE_OPTIONS', 'select'));
    if (a.lostReasonId != null) f.push(stdOppField('lostReasonId', a.lostReasonId));
    if (a.name != null) f.push(oppField('name', a.name, 'TEXT', 'string'));
    if (a.source != null) f.push(oppField('source', a.source, 'TEXT', 'string'));
    if (a.value != null) f.push(oppField('monetaryValue', a.value, 'NUMERICAL', 'numerical'));
    if (a.forecastExpectedCloseDate != null) f.push(stdOppField('forecastExpectedCloseDate', a.forecastExpectedCloseDate));
    if (a.forecastProbability != null) f.push(stdOppField('forecastProbability', a.forecastProbability));
    for (const field of f) checkOppFieldShape(field, { ref, warn: ctx?.warn });
  }
  if (!f.length)
    throw new IRError('EMPTY_STEP',
      `update_opportunity '${ref}' has nothing to update — it would compile to ` +
      `__customInputFields__:[] and no-op at runtime while round-tripping clean. Author either ` +
      `attributes.updates:[{field,value}] or the name path attributes:{pipeline,stage,status,...}.`);
  // Runs before the pipeline reorder below so the final unshift still lands pipeline at [0].
  enforceLostReasonPrerequisite(f, ref, 'update_opportunity');
  // A stage write REQUIRES its pipeline, on either authoring path. GHL scopes the stage
  // picker to a pipeline, so a stage-only step renders as a DISABLED node in the builder
  // and never runs (live-confirmed 2026-07-25 on AU: a move-stage step authored with
  // stageId alone came back "Duplicate opportunity / Disabled"). The pipeline entry must
  // also come FIRST in __customInputFields__ so the stage resolves against it.
  const idx = (ff) => f.findIndex((x) => x.filterField === ff);
  const stageAt = idx('pipelineStageId');
  if (stageAt !== -1) {
    const pipeAt = idx('pipelineId');
    if (pipeAt === -1)
      throw new IRError('OPP_STAGE_NO_PIPELINE',
        `update_opportunity '${ref}' sets a pipeline stage without a pipeline. GHL scopes the `
        + `stage picker to a pipeline, so a stage-only step renders DISABLED in the builder and `
        + `never runs. Author pipelineId alongside stageId (or add a pipelineId entry to updates[]).`);
    if (pipeAt > stageAt) f.unshift(f.splice(pipeAt, 1)[0]);   // pipeline must precede stage
  }
  return { allowBackward: a.allowBackward ?? false, type: 'internal_update_opportunity', __customInputFields__: f, __customInputs__: {} };
}

// ── a CHANGE of a stored card step ──
// A patch is laid over the STORED attributes, and those have other keys than the ones an author writes: `stageId` stands as `pipeline_stage_id` in a
// "Create/Update opportunity" step and as a row of __customInputFields__ in the two others. So {stage: "Won"} and {pipelineId, stageId}, which a new step takes,
// were refused in a change, or stood beside the real value and did nothing. The stored keys themselves pass as they are.
const CARD_ALIASES = { ...CREATE_OPP_ALIASES, ...UPSERT_OPP_ALIASES }, CARD_NAMES = ['pipeline', 'stage', 'lostReason'];
const CARD_AUTHOR_KEYS = new Set([...UPDATE_OPP_AUTHOR_KEYS, 'customFields', 'allowMultiple'].filter((k) => !CARD_NAMES.includes(k)));
const UPSERT_WIRE = { pipelineId: 'pipeline_id', stageId: 'pipeline_stage_id', status: 'opportunity_status', name: 'opportunity_name', source: 'opportunity_source', value: 'monetary_value', allowBackward: 'allow_backward', allowMultiple: 'allow_multiple' };
const ROW_OF = { pipelineId: 'pipelineId', stageId: 'pipelineStageId', value: 'monetaryValue' };
export const CARD_STEPS = new Set(['create_opportunity', 'internal_create_opportunity', 'internal_update_opportunity']);
const isSet = (v) => v !== undefined && v !== null && v !== '';

/** The patch in the keys of the stored step. `target` is the stored step, `patch` has ids in the place of names already (resolve.mjs). */
export function cardPatch(target, patch, ctx) {
  if (!CARD_STEPS.has(target?.type) || !patch || typeof patch !== 'object' || Array.isArray(patch)) return patch;
  const ref = target.name ?? target.id, stored = target.attributes ?? {}, isUpsert = target.type === 'create_opportunity', isCreate = target.type === 'internal_create_opportunity';
  // The author's word for each key; two words for one thing must say the same.
  const lean = {}, rest = {}, from = {};
  for (const [key, value] of Object.entries(patch)) {
    const word = CARD_ALIASES[key] ?? key; if (!CARD_AUTHOR_KEYS.has(word) || (word === 'allowBackward' && !isUpsert)) { rest[key] = value; continue; }
    if (from[word] && JSON.stringify(lean[word]) !== JSON.stringify(value)) throw new IRError('TWO_VALUES', `modifyStep '${ref}': '${from[word]}' and '${key}' are the same field, and they have two values (${JSON.stringify(lean[word])} and ${JSON.stringify(value)}). Send one of them.`);
    lean[word] = word === 'status' ? cardStatus(value) : value; from[word] ??= key;
  }
  // null in the author's word. The stored key with null passes as it did.
  const empty = Object.keys(lean).filter((k) => lean[k] === null && !(isUpsert && from[k] === (UPSERT_WIRE[k] ?? k)));
  if (empty.length) throw new IRError('EMPTY_VALUE', `modifyStep '${ref}': [${empty.map((k) => from[k]).join(', ')}] is null. ${isUpsert ? 'To empty a field send "". The pipeline cannot be empty.' : 'To take a field away send "__customInputFields__" with the rows that stay.'}`);
  refuseUnresolvedOppNames({ ...rest, ...lean }, ref, target.type, ctx);
  if (!Object.keys(lean).length) return patch;
  // The name has its id now. A name that the builder left in the stored step goes too, else the save is refused for it.
  for (const name of CARD_NAMES) if (isSet(rest[name]) || (`${name}Id` in lean && isSet(stored[name]))) { if (isSet(stored[name])) rest[name] = null; else delete rest[name]; }
  const row = (rows, field) => rows.find((r) => r?.filterField === field)?.value, rows = [rest.__customInputFields__, stored.__customInputFields__].find(Array.isArray) ?? [];
  const pipeline = isUpsert ? stored.pipeline_id : isCreate ? stored.pipelineId : row(rows, 'pipelineId'), stage = isUpsert ? stored.pipeline_stage_id : row(rows, 'pipelineStageId');
  // By the author's word only: `pipeline_id` alone is a change of the stored form, and it passes as it did.
  if (from.pipelineId && from.pipelineId !== 'pipeline_id' && !Array.isArray(rest.__customInputFields__) && isSet(pipeline) && isSet(stage) && lean.pipelineId !== pipeline && lean.stageId === undefined)
    throw new IRError('OPP_PIPELINE_NO_STAGE', `modifyStep '${ref}' names another pipeline and no stage. The step keeps a stage of the old pipeline, and it would move nothing. Name both: {"pipeline": "…", "stage": "…"} or {"pipelineId": "…", "stageId": "…"}.`);
  const noPipeline = () => { throw new IRError('OPP_STAGE_NO_PIPELINE', `modifyStep '${ref}' sets a stage, and the step has no pipeline. A step with a stage alone does not run. Name both: {"pipeline": "…", "stage": "…"} or {"pipelineId": "…", "stageId": "…"}.`); };
  if (isUpsert) {
    if (isSet(lean.stageId) && from.stageId !== 'pipeline_stage_id' && !isSet(lean.pipelineId ?? pipeline)) noPipeline();
    if (from.status === 'status' && isSet(lean.status) && !/\{\{/.test(String(lean.status)) && !OPP_STATUSES.has(lean.status)) throw new IRError('OPP_BAD_STATUS', `create_opportunity '${ref}' sets status '${lean.status}'. GHL's Status enum is ${[...OPP_STATUSES].join(' | ')}.`);
    const strict = Object.keys(lean).filter((k) => STRICT_ONLY_OPP_KEYS.has(k) || ['updates', 'customFields'].includes(k)); if (strict.length) throw new IRError('OPP_STRICT_ONLY_ATTR', `modifyStep '${ref}': a create_opportunity step has no place for [${strict.join(', ')}]. Write that field with an update_opportunity step after it.`);
    // A lost reason belongs to a lost card, and of the two switches one at most is on: the drawer clears the other one.
    const isLost = cardStatus(lean.status ?? stored.opportunity_status) === 'lost';
    if (isSet(lean.lostReasonId) && !isLost) throw new IRError('OPP_LOST_REASON_NO_LOST_STATUS', `modifyStep '${ref}' sets a lost reason, and the status of the step is not 'lost': HighLevel drops the reason. Send both: {"status": "lost", "lostReason": "…"}.`);
    if (lean.status !== undefined && !isLost && isSet(stored.lostReasonId)) rest.lostReasonId = undefined;
    if (from.allowBackward === 'allowBackward' || from.allowMultiple === 'allowMultiple') {
      if (lean.allowBackward === true && lean.allowMultiple === true) throw new IRError('OPP_BACKWARD_AND_MULTIPLE', `modifyStep '${ref}' sets allowBackward and allowMultiple together. One works on the card that is there, the other makes a second card. Send one of them.`);
      if (lean.allowBackward === true && stored.allow_multiple === true) lean.allowMultiple = false; if (lean.allowMultiple === true && stored.allow_backward === true) lean.allowBackward = false;
    }
    return { ...rest, ...Object.fromEntries(Object.entries(lean).map(([k, v]) => [UPSERT_WIRE[k] ?? k, k === 'value' && from.value !== 'monetary_value' ? (v == null ? '' : String(v)) : v])) };
  }
  const { updates = [], customFields = [], ...own } = lean, more = [...updates, ...customFields], says = (field) => more.find((u) => u?.field === field)?.value;
  const setsStage = lean.stageId !== undefined || says('pipelineStageId') !== undefined, beside = lean.pipelineId ?? says('pipelineId') ?? pipeline;
  if (setsStage && !isSet(beside)) noPipeline();
  // The builders of a new step make the rows, with what they need from the stored one; only what the patch names is taken from them.
  const status = lean.status ?? says('status') ?? row(rows, 'status'), whole = { ...own, ...(setsStage ? { pipelineId: beside } : {}), ...((lean.lostReasonId ?? says('lostReasonId')) !== undefined && status !== undefined ? { status } : {}) };
  const built = isCreate ? createOpportunityStrictAttributes({ ...whole, ...(more.length ? { customFields: more } : {}) }, ref, ctx) : updateOpportunityAttributes({ ...whole, ...(more.length ? { updates: more } : {}) }, ref, ctx);
  const named = new Set([...Object.keys(own).map((k) => ROW_OF[k] ?? k), ...more.map((u) => u?.field)]), fresh = built.__customInputFields__.filter((f) => named.has(f.filterField) || f.filterField.startsWith(OPP_CUSTOM_FIELD_PREFIX));
  // A create-only step keeps its pipeline beside the rows. When a row holds it too, both must say the same.
  if (isCreate && lean.pipelineId !== undefined) fresh.push({ filterField: 'pipelineId', value: lean.pipelineId, only: true });
  // The whole row of the new value: a row for a merge tag has another form than one for a plain value. Only `dataType` stays away where the builder left it away.
  const lay = (r, { only, dataType, ...f }) => (only ? { ...r, value: f.value } : { ...r, ...f, ...(dataType !== undefined && 'dataType' in r ? { dataType } : {}) });
  const out = rows.map((r) => { const f = fresh.find((x) => x.filterField === r?.filterField); return f ? lay(r, f) : r; }); for (const f of fresh) if (!f.only && !out.some((r) => r?.filterField === f.filterField)) out.push(f);
  // As the builder does: another status takes the lost reason away, and the pipeline stands before its stage.
  const lost = named.has('status') && cardStatus(row(out, 'status')) !== 'lost' ? out.findIndex((r) => r?.filterField === 'lostReasonId') : -1; if (lost !== -1) out.splice(lost, 1);
  const [pipeAt, stageAt] = ['pipelineId', 'pipelineStageId'].map((f) => out.findIndex((r) => r?.filterField === f)); if (stageAt !== -1 && pipeAt > stageAt) out.unshift(...out.splice(pipeAt, 1));
  return { ...rest, __customInputFields__: out, ...(isCreate && lean.pipelineId !== undefined ? { pipelineId: lean.pipelineId } : {}) };
}

// voice_ai_outbound_call — places an outbound call from a configured Voice AI agent
// (live-verified 2026-07-11). `agentId` (the Voice AI agent record id) and
// `fromPhoneNumber` (the literal E.164 number string — NOT a number-pool/id reference)
// are both required in the captured schema (`required: true` on both dynamic-fields
// entries) — a step saved without them is broken, so we fail fast at compile time.
// `outboundGuidelines` is a frozen, non-interactive info-banner field; the builder
// always emits it empty on save. `__customInputs__` is an empty placeholder, unused.
function voiceAiOutboundCallAttributes(a) {
  if (!a.agentId) throw new IRError('MISSING_FIELD', "voice_ai_outbound_call requires 'agentId'");
  if (!a.fromPhoneNumber) throw new IRError('MISSING_FIELD', "voice_ai_outbound_call requires 'fromPhoneNumber'");
  return {
    agentId: a.agentId,
    fromPhoneNumber: a.fromPhoneNumber,
    outboundGuidelines: '',
    type: 'voice_ai_outbound_call',
    __customInputs__: {},
  };
}

// internal_notification — a staff-facing notification on one of 4 channels
// (email/sms/notification/whatsapp), discriminated by attributes.type. The channel object
// must carry the exact fields the builder's editor form binds to, or the editor WON'T OPEN
// when the step is clicked (it still fires fine at runtime — which is why this class of bug
// stayed invisible). Field sets are the corpus-canonical shape from 180 live UI-built steps
// (ghl-internal-api-research, harvested 2026-07-15). Two typing traps the generic passthrough
// missed: (1) selectedUser is an ARRAY for email/sms/whatsapp but a STRING for notification;
// (2) userType is always present. When userType is 'user', selectedUser names the recipients;
// for 'all'/'assign'/'custom_*' the corpus omits selectedUser.
// NOTE: "editor opens" is a client-side builder behavior that can only be *confirmed* in the
// live builder — this handler makes the emitted step match real editable steps field-for-field.
const NOTIFICATION_CHANNELS = ['email', 'sms', 'notification', 'whatsapp'];
function asUserArray(v) {
  if (v == null || v === '') return [];
  return Array.isArray(v) ? v : [v];
}
// Every key this handler is capable of emitting, per channel. Anything an author writes
// that is NOT here gets dropped by the allowlist — so we warn instead of vanishing it.
// This is the class fix for the `to` bug: the allowlist design is right (the editor binds
// to an exact field set), but a silent drop is how a "clean build" ships a dead step.
// "Assigned owners" and "also notify followers" exist on EVERY channel's drawer, not just in-app (Email.ts:299-320,
// SMS.ts:262-266, WhatsApp.ts:64-72, FollowerToggleSection.vue); they were dropped on email/sms/whatsapp (sweep 2026-09-29 §3 #10).
const RECIPIENT_EXTRA_KEYS = ['assignedOwners', 'alsoNotifyContactFollowers', 'alsoNotifyOpportunityFollowers'];
const NOTIFICATION_EMITTED_KEYS = {
  // template_id/templatesource: TEMPLATE-MODE notifications are real (3 published client-account
  // nodes carry email.template_id + templatesource:'email-builder' and NO inline html; GHL's own
  // guards exempt the body on !<channel>.template_id). Dropping them forced every notification
  // into inline mode and made template-mode impossible to author — found by the enforcement tests.
  email: ['from_name', 'from_email', 'to', 'userType', 'subject', 'html', 'attachments', 'selectedUser', 'cc', 'bcc', 'preHeader', 'template_id', 'templatesource',
    ...RECIPIENT_EXTRA_KEYS],
  sms: ['body', 'to', 'userType', 'attachments', 'selectedUser', 'template_id', ...RECIPIENT_EXTRA_KEYS],
  // `type` is the DRAWER's own key for the in-app channel (the stored shape reads
  // notification.type); `notificationType` is the authoring alias the builder accepted first.
  // Without `type` here, re-normalising a STORED notification reported its own real key as
  // dropped — see normalizeStoredAttributes.
  // assignedOwners + the alsoNotify* pair are real drawer keys (Notification.ts:21-23); without
  // them here the builder reported the drawer's own fields as dropped.
  notification: ['type', 'notificationType', 'body', 'title', 'redirectPage', 'userType', 'selectedUser',
    'assignedOwners', 'alsoNotifyContactFollowers', 'alsoNotifyOpportunityFollowers'],
  whatsapp: ['body', 'userType', 'selectedUser', 'template_id', ...RECIPIENT_EXTRA_KEYS],
};

// The drawer's "Assigned owners" block (Notification.ts:56-64, assigned-owners.ts). Switching
// userType to `assign` defaults the list to Contact owner; switching to anything else CLEARS it,
// so stale state cannot leak onto a notification that no longer routes by owner.
const ASSIGNED_OWNERS = new Set(['contact_owner', 'opportunity_owner']);
function assignedOwnerKeys(b, userType, { defaultOwners = true } = {}) {
  const out = {};
  if (userType === 'assign' && (defaultOwners || Array.isArray(b.assignedOwners))) {
    const authored = Array.isArray(b.assignedOwners)
      ? b.assignedOwners.map((v) => (typeof v === 'string' ? v : v?.value)).filter((v) => ASSIGNED_OWNERS.has(v))
      : [];
    out.assignedOwners = authored.length ? authored : ['contact_owner'];
  }
  if (b.alsoNotifyContactFollowers !== undefined) out.alsoNotifyContactFollowers = b.alsoNotifyContactFollowers;
  if (b.alsoNotifyOpportunityFollowers !== undefined) out.alsoNotifyOpportunityFollowers = b.alsoNotifyOpportunityFollowers;
  return out;
}

function internalNotificationAttributes(a, ctx) {
  const channel = (a.type && NOTIFICATION_CHANNELS.includes(a.type) ? a.type : null)
    ?? NOTIFICATION_CHANNELS.find((c) => c in a) ?? 'email';
  const b = a[channel] ?? {};
  const dropped = Object.keys(b).filter((k) => !NOTIFICATION_EMITTED_KEYS[channel].includes(k));
  if (dropped.length) {
    ctx?.warn?.(`NOTIFICATION_KEY_DROPPED: internal_notification (${channel}) — authored key(s) `
      + `[${dropped.join(', ')}] are not emitted by this channel's shape and were discarded. `
      + `Accepted author keys: ${NOTIFICATION_EMITTED_KEYS[channel].join(', ')}. If one of these IS real, `
      + 'harvest a live example and extend the handler rather than assuming it shipped.');
  }
  // No implicit 'all': it notifies EVERY user on the account (real staff). An author who names no
  // recipient gets a refusal, not a broadcast (bl-260). userType:'all' written out is still allowed.
  // A `to` names a custom recipient: that is the drawer's custom_email / custom_sms mode.
  const impliedCustom = b.to != null && b.to !== '' ? (channel === 'sms' ? 'custom_sms' : channel === 'email' ? 'custom_email' : null) : null;
  if (b.userType == null && impliedCustom == null && (b.selectedUser == null || b.selectedUser === ''))
    throw new IRError('MISSING_FIELD',
      `internal_notification (${channel}) names no recipient — set userType ('user' + selectedUser, 'assign', `
      + `'custom_email'/'custom_sms' + to, or 'all' explicitly). The old default was 'all', which notifies every user on the account.`);
  const userType = b.userType ?? impliedCustom ?? 'user';
  const wantsUsers = userType === 'user';
  if (channel === 'email') {
    // `to` carries the recipient for the custom_email userType — LIVE-CAUGHT 2026-07-21
    // (GROM AU): it was absent from this allowlist, so an authored `to` was silently
    // dropped and the builder's "To Custom Email" field came up EMPTY (the notification
    // would reach nobody). The 2026-07-15 corpus that seeded this handler happened to
    // contain no custom_email example; a UI-built step in the same account carries
    // `to: "{{inboundWebhookRequest.email}}"` alongside `userType: "custom_email"`.
    const wantsTo = userType === 'custom_email' || b.to != null;
    if (userType === 'custom_email' && (b.to == null || b.to === '')) {
      throw new IRError('MISSING_FIELD',
        "internal_notification with userType 'custom_email' requires attributes.email.to — "
        + 'without it the builder shows an empty "To Custom Email" and the notification reaches nobody.');
    }
    return { type: 'email', email: {
      from_name: b.from_name ?? ctx?.senderDefault?.from_name ?? '{{location.name}}',
      from_email: b.from_email ?? ctx?.senderDefault?.from_email ?? '{{location.email}}',
      ...(wantsTo ? { to: b.to } : {}),
      userType,
      subject: b.subject ?? '',
      // TEMPLATE-MODE: real published notifications carry email.template_id (+ templatesource
      // 'email-builder') and NO inline html key at all — GHL's guards exempt the body on
      // template_id, and the 3 live captures omit html entirely. Mirror them: template_id XOR
      // html, never both (an empty inline body next to a template invites GHL to prefer it).
      ...(b.template_id != null && b.template_id !== '' && b.template_id !== 'none'
        ? { template_id: b.template_id, ...(b.templatesource != null ? { templatesource: b.templatesource } : {}) }
        : { html: b.html ?? '' }),
      ...(b.cc != null ? { cc: b.cc } : {}),
      ...(b.bcc != null ? { bcc: b.bcc } : {}),
      ...(b.preHeader != null ? { preHeader: b.preHeader } : {}),
      attachments: b.attachments ?? [],
      ...(wantsUsers ? { selectedUser: asUserArray(b.selectedUser) } : {}),
      // undefined owners = contact owner in the builder (backward-compat default, SMS.ts/Email.ts validators): not stamped.
      ...assignedOwnerKeys(b, userType, { defaultOwners: false }),
    } };
  }
  if (channel === 'sms') {
    // `to` is the "Custom Number" recipient: userType 'custom_sms' + the number in sms.to
    // (SMS.ts ToTypeSMS / isToFieldValid). 14 UI-built steps in stored samples carry exactly
    // {body, to, userType, attachments}, `to` a literal number or a merge tag. It was missing
    // from this allowlist, so an authored number was dropped; GHL's validator still answers
    // valid on custom_sms without `to`, so nothing downstream catches the dead step.
    const wantsTo = userType === 'custom_sms' || b.to != null;
    if (userType === 'custom_sms' && (b.to == null || b.to === '')) {
      throw new IRError('MISSING_FIELD',
        "internal_notification with userType 'custom_sms' requires attributes.sms.to — "
        + 'without it the builder shows an empty "Custom Number" and GHL validates the step anyway.');
    }
    return { type: 'sms', sms: {
      body: b.body ?? '',
      ...(wantsTo ? { to: b.to } : {}),
      ...(b.template_id != null && b.template_id !== '' ? { template_id: b.template_id } : {}),
      userType,
      attachments: b.attachments ?? [],
      ...(wantsUsers ? { selectedUser: asUserArray(b.selectedUser) } : {}),
      // undefined owners = contact owner in the builder (backward-compat default, SMS.ts/Email.ts validators): not stamped.
      ...assignedOwnerKeys(b, userType, { defaultOwners: false }),
    } };
  }
  if (channel === 'notification') {
    // the in-app bell: selectedUser is a single STRING, and the object carries its own
    // nested `type` (send_notification) plus title/redirectPage the editor requires.
    const sel = asUserArray(b.selectedUser);
    return { type: 'notification', notification: {
      type: b.type ?? b.notificationType ?? 'send_notification',
      body: b.body ?? '',
      title: b.title ?? '',
      redirectPage: b.redirectPage ?? 'contact',
      userType,
      ...(wantsUsers ? { selectedUser: sel[0] ?? '' } : {}),
      ...assignedOwnerKeys(b, userType),
    } };
  }
  // whatsapp — the staff-facing channel of internal_notification (not the native action). Its drawer offers only
  // "Assigned owners" and "Particular user" (WhatsApp.ts getUserTypeOptions); anything else cannot be opened there.
  if (!['assign', 'user'].includes(userType))
    throw new IRError('NOTIFICATION_USER_TYPE', `internal_notification (whatsapp) userType '${userType}' — the drawer offers only `
      + "'assign' (assigned owners) and 'user' (a particular user).");
  return { type: 'whatsapp', whatsapp: {
    body: b.body ?? '',
    ...(b.template_id != null && b.template_id !== '' ? { template_id: b.template_id } : {}),
    userType,
    ...(wantsUsers ? { selectedUser: asUserArray(b.selectedUser) } : {}),
    ...assignedOwnerKeys(b, userType, { defaultOwners: false }),
  } };
}

// custom_webhook (outbound HTTP) — live-verified shape. body.rawData is a JSON STRING;
// headers/parameters are arrays of {key,value}; authorization is a {type,data} union.
// `event` classifies the outbound webhook and DRIVES THE PANEL: the builder renders
// METHOD, CONTENT-TYPE and RAW BODY only once EVENT resolves to a known value. An
// unrecognised value (e.g. the plausible-looking 'workflow') leaves the EVENT dropdown
// blank and those three controls never appear, so the step can carry neither a method
// nor a body — while round-tripping clean. Live-confirmed 2026-07-25 on AU. 'CUSTOM' is
// the only value attested in the corpus or the reference.
const WINDOW_CONDITION_FIELDS = new Set(['', 'day_month', 'month', 'year']);
const WINDOW_CONDITION_OPERATORS = new Set(['', '==', '!=']);
const WEBHOOK_EVENTS = new Set(['CUSTOM']);
// The drawer's Method select offers seven (models/actions/Webhook.ts): the five below plus HEAD and OPTIONS.
const WEBHOOK_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
function webhookAttributes(a, ref) {
  const ev = a.event ?? 'CUSTOM';
  if (!WEBHOOK_EVENTS.has(ev))
    throw new IRError('WEBHOOK_EVENT',
      `custom_webhook '${ref ?? '?'}' has event '${ev}'. Only ${[...WEBHOOK_EVENTS].join(', ')} is `
      + `attested. An unknown event leaves the builder's EVENT dropdown blank and METHOD, `
      + `CONTENT-TYPE and RAW BODY never render, so the step saves with no method and no body.`);
  // Normalize to the attested casing. The guard below compared .toUpperCase() but the
  // emitted value was the author's original, so `method: 'post'` passed validation and
  // went on the wire lowercase — a casing the corpus does not attest.
  const method = String(a.method ?? 'POST').toUpperCase();
  if (!WEBHOOK_METHODS.has(method))
    throw new IRError('WEBHOOK_METHOD',
      `custom_webhook '${ref ?? '?'}' has method '${method}'. Expected one of ${[...WEBHOOK_METHODS].join(', ')}.`);
  if (!a.url)
    throw new IRError('WEBHOOK_URL', `custom_webhook '${ref ?? '?'}' has no url — the validator requires one.`);
  return {
    event: ev,
    method,
    url: a.url ?? '',
    body: a.body ?? { contentType: 'application/json', rawData: a.rawData ?? '{}', keyValueData: [] },
    headers: a.headers ?? [],
    parameters: a.parameters ?? [],
    authorization: a.authorization ?? { type: 'NONE', data: null },
    saveResponse: a.saveResponse ?? false,
    webhookResponse: a.webhookResponse ?? { isSampleRequested: false, selectedContact: '' },
  };
}

// custom_code (JS sandbox) — `code` is a function body; `inputData` is a flat object
// {key:value}; `output` is a REQUIRED hand-populated sample of the return value (publish
// blocks on empty output). Sandbox HTTP uses customRequest.*, not fetch.
function codeAttributes(a, ref) {
  // An EMPTY `output` is what the builder reports as "Code must be tested before saving".
  // That message reads like a hard platform block on automation — it is not. Pressing
  // Test in the UI is merely how a human POPULATES `output`; authoring a representative
  // sample directly satisfies the validator with no UI visit. Live-proven 2026-07-25 on
  // AU: two custom_code nodes side by side, the one without `output` carried the error
  // badge, the one with it was clean. Defaulting to {} silently produced an unpublishable
  // step, so require it instead.
  const output = a.output ?? {};
  if (output === null || typeof output !== 'object' || Object.keys(output).length === 0)
    throw new IRError('CODE_OUTPUT_EMPTY',
      `custom_code '${ref ?? '?'}' has an empty \`output\`. The builder rejects this as `
      + `"Code must be tested before saving" and the step cannot be published. Author a `
      + `representative sample of what the code returns, e.g. output: { ok: true }.`);
  return {
    code: a.code ?? 'return {};',
    language: a.language ?? 'javascript',
    inputData: a.inputData ?? {},
    output,
  };
}

// wait — 9 subtypes discriminated by attributes.type. This builds LINEAR waits
// (single next). Multipath waits (timeout branching) are handled in flattenGraph.
// The drawer's option list (Wait.ts:1588 `startAfterTypeOptions`, bundle-2026-08-21-3) is
// [{label:'seconds',value:'seconds'},{label:'minutes',value:'minutes'},{label:'hours',value:'hour'},
// {label:'days',value:'days'}] — note the plural LABEL over the singular VALUE. So the UI can only
// ever write seconds|minutes|hour|days. Stored workflows hold both spellings (startAfter blocks
// across corpus+sniffs: minutes x71, days x10, hours x4, hour x1), so a stored 'hours' was written
// by an API call rather than the drawer; whether the scheduler honours it is UNPROVEN. Accepted
// with a warning until a live probe settles it; anything outside the set is refused, because an
// unknown unit saves clean and leaves the pause undefined.
const WAIT_UNITS = new Set(['seconds', 'minutes', 'hour', 'hours', 'days']);

// appointmentCondition is the PAST-TIME behaviour, not "which appointment" — the wait always
// targets the appointment in the workflow's context. Its enum is exactly these four
// (Wait.ts:44 appointmentConditionType). The value 'appointment' is a natural-looking guess that
// SAVES and then cannot be published: GHL's publish validator answers "invalid value", and 55
// legacy steps carry it. Refuse it at compile with the real vocabulary named (F5-33).
const APPOINTMENT_CONDITIONS = new Set(['skip', 'next', 'specific-step', 'exit']);

function waitAttributes(node, ctx) {
  const a = node.attributes ?? {};
  const hybrid = { cat: '', isHybridAction: true, hybridActionType: 'wait', convertToMultipath: false, transitions: [] };
  const wt = node.waitType ?? (node.config ? 'time' : (a.type ?? 'time'));
  if (wt === 'time') {
    // Duration may be authored two ways: the canonical node.config {unit,value,when},
    // or attributes.startAfter {type,value,when} — the shape a live workflow blob stores,
    // which is what an author mirroring a real export naturally writes. Reading only
    // node.config meant the blob shape compiled to startAfter:{} and the wait DID NOT
    // PAUSE: on a live account 2026-07-16 a warm-catch + nudge + 2 close messages + a tag
    // all fired within 6 SECONDS instead of over 6 days. An empty or partial startAfter
    // must never compile.
    const c = node.config ?? {};
    // DYNAMIC period / unit (the drawer's "custom value" inputs, Wait.ts:100-103): the runtime reads
    // them — a wait with startAfter.value 1 and dynamicTimePeriod {{contact.num}} = 3 held 3 min 4 s
    // (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/live-3C-waits.json). They were
    // dropped here, so a dynamic wait could not be built. startAfter still ships (the proven shape
    // carries both); the builder's own rule (checkForTimePeriodDynamicError, Wait.ts:1461-1470) is
    // that a dynamic input must be a {{merge tag}}.
    const dynPeriod = a.timePeriodInputMode === 'dynamic' || a.dynamicTimePeriod !== undefined;
    const dynUnit = a.unitInputMode === 'dynamic' || a.dynamicUnit !== undefined;
    for (const [on, key] of [[dynPeriod, 'dynamicTimePeriod'], [dynUnit, 'dynamicUnit']]) {
      const v = typeof a[key] === 'string' ? a[key].trim() : '';
      if (on && !(v.startsWith('{{') && v.endsWith('}}')))
        throw new IRError('WAIT_DYNAMIC',
          `wait '${node.ref}': ${key} must be a {{merge tag}} (got ${JSON.stringify(a[key])}) — the builder marks anything else as an error.`);
    }
    const dynamicKeys = {
      ...(dynPeriod ? { timePeriodInputMode: 'dynamic', dynamicTimePeriod: a.dynamicTimePeriod.trim() } : {}),
      ...(dynUnit ? { unitInputMode: 'dynamic', dynamicUnit: a.dynamicUnit.trim() } : {}),
    };
    const startAfter = { type: c.unit ?? a.startAfter?.type, value: c.value ?? a.startAfter?.value,
      when: c.when ?? a.startAfter?.when ?? 'after' };
    if (startAfter.type == null || startAfter.value == null)
      throw new IRError('EMPTY_STEP',
        `wait '${node.ref}' has no usable duration — a time wait needs config:{unit,value,when} ` +
        `(or attributes.startAfter:{type,value,when}). Got startAfter:${JSON.stringify(startAfter)}. ` +
        `An empty/partial startAfter compiles and publishes clean but the wait DOES NOT PAUSE at ` +
        `runtime — every following step fires immediately.`);
    if (!WAIT_UNITS.has(startAfter.type))
      throw new IRError('WAIT_UNIT',
        `wait '${node.ref}' has startAfter.type '${startAfter.type}' — the drawer offers `
        + `seconds | minutes | hour | days. An unknown unit saves and publishes clean, but the `
        + `scheduler's behaviour is undefined: the wait may not pause at all.`);
    if (startAfter.type === 'hours')
      ctx?.warn?.(`WAIT_UNIT_SOFT: wait '${node.ref}' uses 'hours'; the drawer writes the singular `
        + `'hour' (Wait.ts startAfterTypeOptions maps label "hours" -> value 'hour'). Both spellings `
        + `exist in stored workflows; prefer 'hour' until a live probe confirms the scheduler reads 'hours'.`);
    const base = { type: 'time', startAfter, ...dynamicKeys, ...hybrid };
    // "Advance window" — resume-on days + resume-between-hours (live-verified shape).
    // Accept it from either the node level or attributes, mirroring the duration.
    const w = node.window ?? a.window;
    if (w) {
      base.window = w.condition === 'exact'
        ? { condition: 'exact', days: w.days ?? [], start: w.start }
        : { condition: 'when', days: w.days ?? [0, 1, 2, 3, 4, 5, 6], start: w.start, end: w.end };
      // "Additional filter" of the Advance window: a field (Current Day of month / month / year), an operator and a value. Authored
      // on the node, its window or its attributes; the empty triple is the drawer's default. (An authored value used to be overwritten.)
      const wc = node.windowCondition ?? w.windowCondition ?? a.windowCondition;
      if (wc !== undefined && (wc === null || typeof wc !== 'object' || Array.isArray(wc)))
        throw new IRError('WAIT_WINDOW_CONDITION', `wait '${node.ref}': windowCondition must be {field, operator, value}.`);
      // The field/operator lists come from the completeness sweep's reading of the drawer (Current Day of month / month / year with == and !=);
      // the stored value shape has not been read from a builder save, so an unlisted one is passed through with a warning, not refused.
      if (wc && !WINDOW_CONDITION_FIELDS.has(wc.field ?? '')) ctx?.warn?.(`WAIT_WINDOW_CONDITION: wait '${node.ref}' windowCondition.field '${wc.field}' is not one of ${[...WINDOW_CONDITION_FIELDS].filter(Boolean).join(', ')} (the drawer offers Current Day of month, Current month, Current year); sent as authored.`);
      if (wc && !WINDOW_CONDITION_OPERATORS.has(wc.operator ?? '')) ctx?.warn?.(`WAIT_WINDOW_CONDITION: wait '${node.ref}' windowCondition.operator '${wc.operator}' is not '==' or '!='; sent as authored.`);
      base.windowCondition = { field: wc?.field ?? '', operator: wc?.operator ?? '', value: wc?.value ?? '' };
    }
    return base;
  }
  // other subtypes (appointment, email_event, link_clicked, condition, ...): the IR supplies
  // the subtype-specific fields in node.attributes; we set type + hybrid flags.
  if (a.appointmentCondition !== undefined && !APPOINTMENT_CONDITIONS.has(a.appointmentCondition)) {
    throw new IRError('WAIT_APPOINTMENT_CONDITION',
      `wait '${node.ref}' has appointmentCondition '${a.appointmentCondition}', which is not one of `
      + `${[...APPOINTMENT_CONDITIONS].join(' | ')}. It is the PAST-TIME behaviour (what to do when the `
      + `appointment time has already passed), not which appointment to wait for — the wait always targets `
      + `the appointment in the workflow's context. A wrong value SAVES and then fails the publish `
      + `validator with "invalid value".`);
  }
  if (wt === 'specific_date') {
    // The drawer's shape (Wait.ts: the specificDate* key block; setInitialSpecificDate() at :607
    // for the defaults; checkForSpecificDateError() at :1473 for what it refuses). A build once
    // authored `timePeriodInputMode` here — that key belongs to TIME delays, and the load-bearing
    // key for a date-field wait is `dynamicSpecificDate`.
    if (a.timePeriodInputMode !== undefined || a.dynamicTimePeriod !== undefined) {
      throw new IRError('WAIT_SPECIFIC_DATE',
        `wait '${node.ref}': timePeriodInputMode belongs to TIME delays; a specific_date wait's dynamic `
        + 'mode is specificDateInputMode + dynamicSpecificDate. Author dynamicSpecificDate: "{{merge}}" '
        + 'for a date-field wait.');
    }
    const dynamic = a.dynamicSpecificDate !== undefined || a.specificDateInputMode === 'dynamic';
    return {
      type: 'specific_date',
      specificDateInputMode: dynamic ? 'dynamic' : 'standard',
      // NO time defaults on the standard path. This builder runs BEFORE enforceRequiredFields, so
      // defaulting specificTimeHour/Period here would make GHL's own checkForSpecificDateError
      // rule (ported into COUPLED_FIELDS.wait) unreachable — the engine would bless a step the
      // builder marks red. Emit only what the author supplied.
      ...(dynamic
        ? { dynamicSpecificDate: a.dynamicSpecificDate }
        : { specificDate: a.specificDate,
            ...(a.specificTimeHour !== undefined ? { specificTimeHour: a.specificTimeHour } : {}),
            ...(a.specificTimeMinute !== undefined ? { specificTimeMinute: a.specificTimeMinute } : {}),
            ...(a.specificTimePeriod !== undefined ? { specificTimePeriod: a.specificTimePeriod } : {}),
            ...(a.specificTimeSecond !== undefined ? { specificTimeSecond: a.specificTimeSecond } : {}) }),
      // setInitialSpecificDate()'s own defaults, verbatim.
      specificDateProceed: a.specificDateProceed ?? 'on',
      specificDateOffsetDays: a.specificDateOffsetDays ?? 0,
      specificDateOffsetHours: a.specificDateOffsetHours ?? 0,
      specificDateOffsetMinutes: a.specificDateOffsetMinutes ?? 0,
      specificDatePassed: a.specificDatePassed ?? 'skip',
      ...(a.specificDateStep !== undefined ? { specificDateStep: a.specificDateStep } : {}),
      ...(a.window ? { window: a.window } : {}),
      ...hybrid,
    };
  }

  return { type: wt, ...a, ...hybrid };
}

// Email attributes — fills the fields the builder requires (live-verified 2026-07-10:
// a bare {subject,html} email shows an error until these are present). Handles both the
// inline-HTML path and the template path. For template mode the `template_id` must already
// exist (created via POST /emails/builder by the orchestrator) — a non-existent id errors.
const EMAIL_RECIPIENT_MODES = ['enrolled_contacts', 'most_recently_associated', 'earliest_associated', 'all_associated_contacts'];
function emailAttributes(node, ctx) {
  const a = node.attributes ?? {};
  const base = {
    trackingOptions: a.trackingOptions ?? { hasTrackingLinks: true, hasUtmTracking: true, hasTags: false },
    conditions: a.conditions ?? [],
    subject: a.subject ?? '',
    preHeader: a.preHeader ?? '',
    ...stepSender(a, ctx),
    templateCreationMode: a.templateCreationMode ?? 'existing',
    syncEnabled: a.syncEnabled ?? false,
    attachments: a.attachments ?? [],
    fieldDefaults: a.fieldDefaults ?? { subject: {} },
    // Real builder keys the ATTR_KEY guard already accepts. This base is a fixed list, so a key left
    // out of it was dropped silently: cc/bcc went out empty (live 2026-09-28, live-3AV).
    ...(a.cc != null ? { cc: a.cc } : {}),
    ...(a.bcc != null ? { bcc: a.bcc } : {}),
    ...(a.customSubtypeId != null ? { customSubtypeId: a.customSubtypeId } : {}),
    // "Send to associated contacts" and the linked-snippet file snapshot (Email.ts:108-164): the same fixed-list
    // trap as cc/bcc — they used to vanish with no warning (completeness sweep 2026-09-29 §3 #5).
    ...(a.emailRecipients != null ? { emailRecipients: a.emailRecipients } : {}),
    ...(a.associationLabels != null ? { associationLabels: a.associationLabels } : {}),
    ...(a.linkedSnippetAttachmentUrls != null ? { linkedSnippetAttachmentUrls: a.linkedSnippetAttachmentUrls } : {}),
  };
  if (a.emailRecipients != null && !EMAIL_RECIPIENT_MODES.includes(a.emailRecipients)) {
    throw new IRError('EMAIL_RECIPIENTS', `email "${node.name ?? node.ref}": emailRecipients '${a.emailRecipients}' is not one of `
      + `${EMAIL_RECIPIENT_MODES.join(' | ')} (Email.ts EmailRecipientMode).`);
  }
  if (a.emailRecipients && a.emailRecipients !== 'enrolled_contacts' && !(Array.isArray(a.associationLabels) && a.associationLabels.length)) {
    ctx?.warn?.(`email "${node.name ?? node.ref}": emailRecipients '${a.emailRecipients}' with no associationLabels — the drawer flags `
      + 'the step until a label is chosen, except in a Company workflow (Email.ts validateAssociationLabels).');
  }
  // "none" is the BUILDER's inline switch (Email.ts::selectTemplate clears template_id and
  // templatesource), and it is TRUTHY — so this branch used to emit template_id:"none" and GHL's
  // validate-assets faulted it exactly like a bogus id: "Referenced Email Template does not exist or
  // does not belong to this location" (proven live 2026-09-12; omitting the key, or "", is clean).
  const authoredTemplate = a.template_id === 'none' ? '' : a.template_id;
  if (authoredTemplate) {
    // template path: html lives in the template, not the step
    base.template_id = authoredTemplate;
    base.templatesource = a.templatesource ?? 'email-builder';
  } else {
    // inline path: NO template_id key (a literal "none" is faulted on the wire); html on the step
    // Body fallbacks: the send reads the inline data-cv-defaults attribute, not the map (email-defaults.mjs).
    const body = applyHtmlDefaults(a.html ?? '', a.htmlDefaults);
    if (body.dropped.length) ctx?.warn?.(`email "${node.name ?? node.ref}": htmlDefaults ${body.dropped.join(', ')} match no merge tag in the html (keys are "<tag>:<occurrence>", counted per tag) — dropped, as the builder does`);
    base.html = body.html;
    base.htmlDefaults = body.htmlDefaults;
  }
  return base;
}

// Re-run a STORED template's attributes through the same dispatch the BUILD path uses.
// modifyStep was a raw shallow merge — the long-known bypass: a wait window patched without
// `days`, a notification patched with a flat notificationType, were written as given while
// these builders knew the full shape all along (F5-20). This deliberately calls attributesFor,
// the one dispatch, rather than re-listing the dedicated builders here: a second copy of that
// table is exactly the divergence this whole change exists to remove.
// Only types whose AUTHOR shape is their WIRE shape can be re-run; template-normalize.mjs's
// NORMALIZE_SKIP holds the rest and routes them to retypeStep.
// opts.storedKeys — the attribute keys the stored step carried before the patch. They are exempt from the ATTR_KEY check, and
// one the catalogue does not know is put back if the type's builder dropped it: what GHL stored and we do not understand is
// kept, never lost (W6a item 13).
export function normalizeStoredAttributes(template, ctx, opts = {}) {
  const warnings = [];
  // COLLECT only — do not forward to ctx.warn here. The caller re-emits what it wants, and
  // forwarding as well reported every warning twice.
  const storedKeys = new Set(opts.storedKeys ?? []);
  const wctx = { ...ctx, warn: (m) => { warnings.push(m); }, __storedAttrKeys: storedKeys };
  const node = {
    ref: template.id,
    kind: template.type === 'wait' ? 'wait' : 'action',
    type: template.type,
    name: template.name,
    attributes: template.attributes ?? {},
  };
  const attributes = attributesFor(node, wctx);
  const meta = ctx?.catalog?.step?.(template.type);
  if (meta && attributes && storedKeys.size) {
    const known = knownAttrKeySet(meta);
    for (const k of storedKeys) if (!known.has(k) && !(k in attributes) && k in (template.attributes ?? {})) attributes[k] = template.attributes[k];
  }
  return { attributes, warnings };
}

function typeFor(node) {
  if (node.kind === 'wait') return 'wait';
  // `create_opportunity` is the builder's own Create/Update action and keeps its own wire name.
  // The create-only internal helper is reachable, but only by asking for it BY NAME.
  if (node.type === 'create_opportunity_strict') return 'internal_create_opportunity';
  if (node.type === 'update_opportunity') return 'internal_update_opportunity';
  return node.type; // action / raw
}

// GHL's native per-action pause is a top-level template flag. Only add it when
// author intent is explicitly disabled:true; false/absent keeps the existing
// emitted shape. Merge, rather than replace, canvas metadata so a position (or
// any future builder-owned metadata) survives unchanged.
function withStepDisabled(node, template, ctx) {
  let out = template;
  // Action NOTES (IR `notes: [..]`) → `comments[]` in CommentSection.vue's exact record shape,
  // newest first. Absent/empty → no `comments` key, so every prior emitted shape is unchanged.
  if (Array.isArray(node.notes) && node.notes.length) out = { ...out, comments: stepNotesToComments(node.notes, ctx ?? {}) };
  if (node.disabled !== true) return out;
  const refused = disableRefusal(out);
  if (refused) throw new IRError('STEP_NOT_DISABLEABLE', `disabled: true refused — ${refused}`);
  return {
    ...out,
    advanceCanvasMeta: {
      ...(node.advanceCanvasMeta ?? {}),
      ...(out.advanceCanvasMeta ?? {}),
      isDisabled: true,
    },
  };
}

// Resolve a stable id for a ref. NAMED refs (ref defined) are cached in refMap so
// goto/reply can target them and repeated mentions reuse the same id. REF-LESS
// nodes/branches (ref === undefined/null) must get a FRESH id on every call:
// caching them all under the single `undefined` key would collapse every anonymous
// branch onto ONE id — duplicating branch ids in a container's next[] and (because
// GHL dedupes branch entries by id) dropping the later branches' segments. That was
// the live if_else defect root-caused 2026-07-15 (next:[b1,b2,b2], "else" branch with
// empty segments). split/ai_decision never hit this because they mint ids positionally.
function idForRef(refMap, ctx, ref) {
  if (ref === undefined || ref === null) return ctx.idGen();
  if (!refMap.has(ref)) refMap.set(ref, ctx.idGen());
  return refMap.get(ref);
}

// Every id the compiler mints for itself (a transition, a segment, a condition, a branch key, a None lane) is named
// by the id that owns it and a slot, e.g. `<containerId>:transition:1`. With ctx.pinIds a stored workflow read back
// as a spec carries those ids in pins.slots, so the recompile reuses them instead of re-minting (W6 item 2). Without
// pinIds the lookup is skipped and idGen is called exactly as before. ctx.mintLog (a Map) records what was minted.
function mint(ctx, ownerId, slot) {
  const key = `${ownerId}:${slot}`;
  const id = (ctx.pinIds ? ctx.pins?.slots?.[key] : undefined) ?? ctx.idGen();
  ctx.mintLog?.set(key, id);
  return id;
}

// Frozen UI-hint arrays present on every live UI-built if_else condition (harvested
// 2026-07-15 from the ghl-internal-api-research corpus; the 10-item UI capture —
// correct-ifelse-reference.json). Constant across conditions — copied verbatim; the
// builder/runtime carry them on the stored condition object.
export const IFELSE_NESTED_DROPDOWN_TYPES = ['inboundWebhookRequest', 'sheet', 'datetime_formatter',
  'custom_webhook', 'array_functions', 'ivr_gather', 'ivr_connect_call', 'custom_code',
  'ai_agent', 'task-notification'];
export const IFELSE_ALLOW_IS_OPERATOR_TYPES = ['contact_reply', 'inboundWebhookRequest', 'custom_webhook',
  'custom_code', 'ai_agent', 'contact_detail', 'array_functions', 'appointment', 'service_booking',
  'rental_booking'];

// Intent-only authoring keys the normalizer consumes but that must NOT survive into the
// stored condition object (`tag`/`stage`/`not`/`trigger`), plus the four canonical shape
// fields the normalizer always sets explicitly. Everything else on the authored condition
// is passed through untouched (forward-compat: __conditionId, ifElseNodeId, envelope hints…).
const CONDITION_INTENT_KEYS = new Set(['tag', 'stage', 'not', 'trigger',
  'conditionType', 'conditionSubType', 'conditionOperator', 'conditionValue']);
function conditionExtras(c) {
  const out = {};
  for (const k of Object.keys(c)) if (!CONDITION_INTENT_KEYS.has(k)) out[k] = c[k];
  return out;
}

// Normalize an authored if_else condition into the correct GHL 4-tuple SHAPE by type.
// The per-type shapes were captured from live UI-built conditions (2026-07-15,
// correct-ifelse-reference.json + workflow fc0d50bc) and differ enough that authors must
// NOT hand-craft them — a wrong shape compiles clean but MATCHES WRONGLY at runtime (silent).
// So the author writes simple INTENT and the compiler emits the exact stored shape:
//
//   Tag       { conditionType:'contact_detail', tag:'vip' }            (add not:true for "does not have")
//     → conditionSubType:'tags', conditionOperator:'index-of-true'|'index-of-false',
//       conditionValue:['vip']   (ALWAYS an array; subType is 'tags' PLURAL, not 'tag')
//   Opp stage { conditionType:'opportunities', stage:'<id or name>' }  (name→id resolved in resolve.mjs; not:true or '!=' for "is not")
//     → conditionSubType:'pipelineStageId', conditionOperator:'=='|'!=', conditionValue:'<stageId>' (string)
//   Field     { conditionType:'contact_detail', conditionSubType:'<fieldId>', conditionValue:'X' }
//     → conditionOperator:'contain', conditionValue lowercased  (UI "Is <value>" → contain + lowercase)
//       number/date fields: pass conditionOperator:'==' explicitly (no lowercasing).
//   Trigger   { conditionType:'trigger', conditionValue:'<triggerId>' } → conditionOperator:'=='
//
// A full author-supplied shape round-trips unchanged (idempotent); a WRONG legacy tag shape
// ({conditionSubType:'tag', conditionOperator:'contains'}) is REWRITTEN to the correct one.
// Condition groups with no sub-type rows: picking the group sets conditionSubType to the group's own name.
const SELF_NAMED_SUBTYPE = new Set(['workflow_contact', 'workflow_object', 'ai_bot_booked_appointment']);

export function normalizeCondition(rawC, ctx) {
  // Canonicalize opp-stage aliases FIRST so the per-type dispatch below (and the
  // resolver, which shares this helper) only ever sees the one true spelling.
  const c = canonicalizeOppStageCondition(rawC);
  const extras = conditionExtras(c);
  const type = c.conditionType;

  // Tag on contact_detail: `tag` intent key, or a (correct/legacy) tags/tag subType.
  const tagIntent = c.tag !== undefined || c.conditionSubType === 'tags' || c.conditionSubType === 'tag';
  if (type === 'contact_detail' && tagIntent) {
    const raw = c.tag ?? c.conditionValue;
    const negate = c.not === true || c.conditionOperator === 'index-of-false'
      || c.conditionOperator === 'not-contains';
    return {
      ...extras,
      conditionType: 'contact_detail',
      conditionSubType: 'tags',
      conditionOperator: negate ? 'index-of-false' : 'index-of-true',
      // GHL stores tags lower case, and an if/else tag condition holding a capital letter NEVER MATCHES: with the same own contact and the
      // same tag, the lower-case condition took Yes and the mixed-case one took Else (live 2026-09-30, live-W31-ifelse-tag-result.json).
      conditionValue: raw == null ? [] : (Array.isArray(raw) ? raw : [raw]).map((v) => (typeof v === 'string' && !/\{\{/.test(v) ? v.toLowerCase() : v)),
    };
  }

  // Opportunity pipeline stage: `stage` intent key, or the pipelineStageId subType.
  // resolve.mjs turns a stage NAME into an id and writes it to conditionValue before compile;
  // conditionValue therefore wins over the raw `stage` name here.
  const stageIntent = c.stage !== undefined || c.conditionSubType === OPP_STAGE_SUBTYPE;
  if (type === OPP_STAGE_TYPE && stageIntent) {
    const raw = c.conditionValue ?? c.stage;
    // The builder offers exactly "is" (==) and "is not" (!=) here (Condition.ts opportinityOperatorOptions).
    // Forcing '==' stored a "stage is not Live" row as "is Live" and inverted the branch (bl-369).
    const op = c.conditionOperator;
    if ((op != null && op !== '==' && op !== '!=') || (c.not === true && op === '==')) {
      throw new IRError('OPP_STAGE_OPERATOR', `if_else pipeline stage condition: operator '${op}'${c.not === true ? ' with not:true' : ''} — `
        + 'the builder offers only is (==) or is not (!=) on a pipeline stage. Write conditionOperator:"!=" or not:true for "is not".');
    }
    return {
      ...extras,
      conditionType: OPP_STAGE_TYPE,
      conditionSubType: OPP_STAGE_SUBTYPE,
      conditionOperator: op === '!=' || c.not === true ? '!=' : '==',
      conditionValue: Array.isArray(raw) ? raw[0] : raw,
    };
  }

  // Trigger identity. The value is a trigger ID, which used to be server-minted AFTER the
  // auto-save — so an if_else routing on which trigger fired could not be authored in one pass
  // (F5-17). The IR may now name the trigger by REF: `{ conditionType:'trigger', trigger:'<ref>' }`
  // resolves through the placeholder ids compile() mints up front. A literal id passes straight
  // through, which is what an edit against a live trigger roster sends.
  if (type === 'trigger') {
    const refs = ctx?.__triggerRefs;
    let value = c.conditionValue ?? c.trigger;
    if (c.trigger !== undefined) {
      value = refs?.get(c.trigger);
      if (!value) {
        throw new IRError('REF_DANGLING',
          `REF_DANGLING: if_else condition targets trigger ref '${c.trigger}', which names no trigger `
          + 'in this IR. Give the trigger a `ref` and use the same string here, or pass a literal trigger id.');
      }
    } else if (refs?.has(value)) {
      value = refs.get(value);
    }
    return {
      ...extras,
      conditionType: 'trigger',
      // The builder sets this itself when the group is picked (models/conditions/Condition.ts:857-858), so an
      // author never names it — and without it GHL refuses the step: "Condition 1 … is missing its field"
      // (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/live-3V-ifelse-contact-groups-run1-trigger-subtype-refused.json).
      conditionSubType: c.conditionSubType ?? 'trigger',
      conditionOperator: c.conditionOperator ?? '==',
      conditionValue: value,
    };
  }

  // The other groups whose sub-type the builder fills itself (Condition.ts:860-868): one row, named after the group.
  if (SELF_NAMED_SUBTYPE.has(type) && c.conditionSubType === undefined)
    return { ...extras, conditionType: type, conditionSubType: type, conditionOperator: c.conditionOperator ?? '==', conditionValue: c.conditionValue };

  // contact_detail custom field: default to the UI's "Is <value>" → contain + lowercase.
  // number/date fields want '=='; the author signals that by passing conditionOperator:'=='.
  if (type === 'contact_detail') {
    const op = c.conditionOperator ?? 'contain';
    let val = c.conditionValue;
    if (op === 'contain' && typeof val === 'string') val = val.toLowerCase();
    return { ...extras, conditionType: 'contact_detail', conditionSubType: c.conditionSubType, conditionOperator: op, conditionValue: val };
  }

  // Anything else: pass the shape through as authored (operator defaults to '==').
  return {
    ...extras,
    conditionType: type,
    conditionSubType: c.conditionSubType,
    conditionOperator: c.conditionOperator ?? '==',
    conditionValue: c.conditionValue,
  };
}

// Enrich an authored if_else condition into the full stored shape. First NORMALIZE the shape
// by type (normalizeCondition), then add the envelope real conditions carry: a generated
// __conditionId, ifElseNodeId:"", isWait:false, the two constant UI-hint arrays, and (for
// contact_detail) __customFieldType__:"standard". Any envelope value the author supplied wins.
export function expandCondition(c, ctx, slotOwner = null) {
  // normalizeCondition canonicalizes every alias it recognizes; the lint is the
  // fail-closed backstop for a shape it could not (e.g. an opp type paired with an
  // unrecognized subType), which would otherwise be stored as a silently-dead branch.
  const n = lintConditionShape(normalizeCondition(c, ctx));
  const out = {
    conditionType: n.conditionType,
    conditionSubType: n.conditionSubType,
    conditionOperator: n.conditionOperator,
    conditionValue: n.conditionValue,
    __conditionId: n.__conditionId ?? (slotOwner ? mint(ctx, slotOwner.id, slotOwner.slot) : ctx.idGen()),
    ifElseNodeId: n.ifElseNodeId ?? '',
    isWait: n.isWait ?? false,
    nestedDropdownTypes: n.nestedDropdownTypes ?? IFELSE_NESTED_DROPDOWN_TYPES,
    allowIsOperatorTypes: n.allowIsOperatorTypes ?? IFELSE_ALLOW_IS_OPERATOR_TYPES,
  };
  // `appointment` joins contact_detail here on LIVE evidence: the UI-built relative-date
  // condition (workflow 07g, captured 2026-07-19) carries __customFieldType__:'standard'
  // even though it is not a custom field. Engine-built conditions lacked it — the same
  // fidelity gap class as the nested-if_else `parent` bug (v0.3.9), where UI-built nodes
  // all carried a key the compiler omitted and the compiler turned out to be the wrong one.
  // SUPPORT = 1 (one condition in the wild across 78 swept workflows); scoped to the two
  // types actually observed rather than emitted for every type on a corpus this thin.
  if (n.conditionType === 'contact_detail' || n.conditionType === 'appointment')
    out.__customFieldType__ = n.__customFieldType__ ?? 'standard';
  // carry any extra author-specified keys through untouched (forward-compat)
  for (const k of Object.keys(n)) if (!(k in out)) out[k] = n[k];
  // A value-less operator is stored with NO conditionValue (bl-415): a sent one read back missing and failed the round trip.
  if (VALUELESS_CONDITION_OPERATORS.has(out.conditionOperator)) delete out.conditionValue;
  return out;
}

// GHL stores these rows without a conditionValue key (16 has_value + 9 has_no_value stored client rows, none with one).
export const VALUELESS_CONDITION_OPERATORS = new Set(['has_value', 'has_no_value']);

// Flatten a linear scope into template objects, wiring next/parentKey/order.
// parentScopeId: the id set as `parent` for nodes in this scope (null at root).
// Returns { templates, entryId }.
// bl-1509: a finder reads its rows at NODE level (find.filters). `find` or `filters` written under attributes was dropped
// without a word, and the finder then took any card. The refusal carries the author's own rows, ready to paste.
function refuseMisplacedFilters(n) {
  const a = n.attributes ?? {};
  const own = a.find ?? (a.filters !== undefined ? { filters: a.filters } : undefined);
  if (own === undefined || (n.find && JSON.stringify(own.filters) === JSON.stringify(n.find.filters))) return;   // said twice: nothing is lost
  throw new IRError('FIND_FILTERS_MISPLACED',
    `${n.type} '${n.name ?? n.ref}' has its filters under attributes.${a.find !== undefined ? 'find' : 'filters'}, which this step never `
    + `reads. Move them out of attributes, beside 'type': find: ${JSON.stringify(own)}`);
}

export function flattenGraph(nodes, ctx, refMap, parentScopeId = null) {
  const templates = [];
  const ids = nodes.map((n) => idForRef(refMap, ctx, n.ref));
  nodes.forEach((n, i) => {
    // Record that this node was actually reached by the flattener. compile() diffs this
    // against the authored graph to prove nothing was silently dropped (see NODE_DROPPED).
    ctx.__visited?.add(n);
    const id = ids[i];
    const next = i < nodes.length - 1 ? ids[i + 1] : null;
    const parentKey = i > 0 ? ids[i - 1] : (parentScopeId ?? null);

    // A frozen node (stored.mjs): its stored templates are emitted by compile() after every pass, linked here.
    if (n.kind === 'stored') {
      ctx.__frozenLinks?.push({ storedId: n.ref, id, next, parentKey, parent: parentScopeId });
      return;
    }

    // w6c-1 (bl-784): an authored Router in GHL's stored shape (utils/router.ts:616-760; the bare-router fixture of w6c-0):
    // a condition-node root whose next is its lane ids in branch order, and one branch-yes lane per branch (parentKey = the
    // root, attributes.routerBranch true), each lane holding its own child sequence under `then`. The offline refusals
    // (checkRouters) ran before this pass.
    if (n.kind === 'router') {
      const bs = n.branches ?? [];
      const laneIds = bs.map((b) => idForRef(refMap, ctx, b.ref));
      const branchAttrs = bs.map((b, bi) => {
        const custom = (b.branchType ?? 'custom') === 'custom';
        const conds = Array.isArray(b.conditions) ? b.conditions : (b.segments?.[0]?.conditions ?? []);
        const op = b.op ?? b.segments?.[0]?.operator ?? 'and';
        const segments = custom && conds.length
          ? [{ __segmentId: mint(ctx, laneIds[bi], 'segment:0'), operator: op,
            conditions: conds.map((c, ci) => expandCondition(c, ctx, { id: laneIds[bi], slot: `segment:0:condition:${ci}` })) }]
          : [];
        return { id: laneIds[bi], name: b.name, branchType: b.branchType ?? 'custom', segments, operator: 'and',
          showErrors: false, branchNameError: 'Branch name cannot be empty!' };
      });
      const routerContainer = {
        id, type: 'router', name: n.name ?? 'Router', order: i, parentKey, next: laneIds, nodeType: 'condition-node',
        cat: 'conditions', comments: [],
        attributes: { routerName: n.name ?? 'Router', version: 1, branches: branchAttrs },
      };
      if (parentScopeId !== null) routerContainer.parent = parentScopeId;
      templates.push(withStepDisabled(n, routerContainer, ctx));
      bs.forEach((b, bi) => {
        const child = flattenGraph(b.then ?? [], ctx, refMap, laneIds[bi]);
        const lane = { id: laneIds[bi], type: 'router', name: b.name, order: 1, parent: id, parentKey: id, cat: 'conditions',
          comments: [], sibling: laneIds.filter((x) => x !== laneIds[bi]), nodeType: 'branch-yes', attributes: { routerBranch: true } };
        if (child.entryId) lane.next = child.entryId;
        templates.push(lane, ...child.templates);
      });
      return;
    }

    // w6c-2 (bl-785): an authored Loop. One loop step whose next is its first body step (or its continuation when the body is
    // empty); the body steps are tagged parentContainerId = the loop; attributes.exitNext = the continuation, which is the next
    // step in this list. The step of the body that runs on to it is linked by linkLoopEnds, once every step is there.
    // loop-authoring.mjs refused GHL's offline cases before this pass.
    if (n.kind === 'loop') {
      const range = (n.loopOver ?? 'list') === 'range';
      const exitNext = next;   // the continuation: the next step in this list, null when the loop ends the list
      const body = flattenGraph(n.body ?? [], ctx, refMap, id);
      for (const t of body.templates) t.parentContainerId = id;
      const attributes = { type: 'loop', items: range ? '' : String(n.items ?? '').trim(), limit: null,
        mode: n.mode ?? 'sequential', loopOver: range ? 'range' : 'list' };
      if (range) { attributes.startNumber = String(n.startNumber ?? '1'); attributes.endNumber = String(n.endNumber ?? '10'); }
      if (exitNext) attributes.exitNext = exitNext;
      const loopT = { id, type: 'loop', name: n.name ?? 'Loop', order: i, attributes, parentKey };
      const entry = body.entryId ?? exitNext;
      if (entry) loopT.next = entry;
      if (parentScopeId !== null) loopT.parent = parentScopeId;
      templates.push(withStepDisabled(n, loopT, ctx), ...body.templates);
      return;
    }

    if (n.kind === 'if_else') {
      // Runtime-correct structure, diffed against a live UI-built condition-node
      // (harvested 2026-07-15). CONDITIONED branches and the else/None are DIFFERENT
      // things: the container's next[] is [...conditionedBranchNodeIds, noneNodeId] — the
      // None is ALWAYS a SEPARATE node (even when no else is authored), never fused onto a
      // conditioned branch. `attributes.branches` holds the CONDITIONED branches ONLY.
      // The pre-2026-07-15 bug fused them (next.length === branches.length, else with a
      // phantom empty-segments entry); that broke the runtime graph compile so the step
      // BEFORE the container went terminal and the contact hit end_of_workflow there,
      // never reaching the condition. The earlier 2026-07-15 patch only de-duplicated the
      // reused else id (next:[b1,b2,b2]) — it did NOT split out the None node.
      // SETTLED 2026-07-17 by live capture: a nested if_else DOES carry
      // `parent = parentScopeId`, same as the other seven container types. Harvested from
      // UI-built workflows (e.g. "Ads Pixel - CRM Movement"): every nested condition-node
      // had `parent === its scope owner`, 6/6. This engine used to omit it — the only
      // container type that did — so engine-built nested if_else nodes (a client's 07b/11/11b)
      // are missing it while every UI-built one has it. Match the builder.
      const conditioned = n.branches.filter((b) => b.else !== true);
      const elseBranch = n.branches.find((b) => b.else === true);
      const conditionedIds = conditioned.map((b) => idForRef(refMap, ctx, b.ref));
      // else id reuses its ref (goto/reply targeting); a synthesized None gets a fresh id.
      const noneId = elseBranch ? idForRef(refMap, ctx, elseBranch.ref) : mint(ctx, id, 'none');
      const allBranchIds = [...conditionedIds, noneId];
      const noneName = elseBranch?.name ?? 'None';
      const ifElseContainer = {
        id, type: 'if_else', name: n.name, order: i,
        parentKey, next: allBranchIds, nodeType: 'condition-node',
        cat: 'conditions', comments: [],
        attributes: {
          currentRecipeType: 'CUSTOM',
          branches: conditioned.map((b, bi) => ({
            id: conditionedIds[bi], name: b.name,
            segments: (b.conditions && b.conditions.length)
              ? [{ __segmentId: mint(ctx, conditionedIds[bi], 'segment:0'), operator: b.op ?? 'and',
                conditions: b.conditions.map((c, ci) => expandCondition(c, ctx, { id: conditionedIds[bi], slot: `segment:0:condition:${ci}` })) }]
              : [],
            operator: 'and',
            showErrors: false, branchNameError: 'Branch name cannot be empty!',
          })),
          operator: 'and',
          if: true,
          conditionName: n.name,        // <- the builder's container display label
          version: 2,
          noneBranchName: noneName,
        },
      };
      if (parentScopeId !== null) ifElseContainer.parent = parentScopeId;
      templates.push(withStepDisabled(n, ifElseContainer, ctx));
      // conditioned branch nodes (branch-yes): the editor needs the real non-empty
      // attributes shape here, NOT `{}` (an empty attributes made the node uneditable).
      conditioned.forEach((b, bi) => {
        const child = flattenGraph(b.then ?? [], ctx, refMap, conditionedIds[bi]);
        templates.push({
          id: conditionedIds[bi], type: 'if_else', name: b.name, order: bi,
          parent: id, parentKey: id, cat: 'conditions', comments: [],
          sibling: allBranchIds.filter((x) => x !== conditionedIds[bi]),
          nodeType: 'branch-yes',
          attributes: { if: false, conditionName: 'Condition', operator: 'and', branches: [] },
          next: child.entryId,
        });
        templates.push(...child.templates);
      });
      // the None node (branch-no): a separate node; next = the else fallback ladder, or
      // null when no else was authored (the builder still renders the None terminus).
      const noneChild = flattenGraph(elseBranch?.then ?? [], ctx, refMap, noneId);
      templates.push({
        id: noneId, type: 'if_else', name: noneName, order: conditioned.length,
        parent: id, parentKey: id, cat: 'conditions', comments: [],
        sibling: allBranchIds.filter((x) => x !== noneId),
        nodeType: 'branch-no',
        attributes: { else: true },
        next: noneChild.entryId,
      });
      templates.push(...noneChild.templates);
      return;
    }

    // Conversation-AI "Book appointment" node — a multi-path INTERNAL step with two
    // PRE-DEFINED branches (Appointment Booked / Appointment Not booked). Same
    // transition-step mechanics as find_opportunity. Shape mirrors the live capture
    // flow-builder-captures/conv-ai-node-templates.json exactly (2026-07-14). Tails
    // hang off `onBooked` / `onNotBooked` scopes (both optional).
    if (n.type === 'conversationai_book_appointment') {
      // Container types build their attributes inline and never reach normalizeAttrs, so
      // the required-field check has to be invoked here too. Without it `calendarId`
      // compiled to `undefined` and the builder rendered "Select Calendar is a required
      // field" while the engine reported a clean pass.
      const attrs = enforceRequiredFields(n, n.attributes ?? {});
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const container = {
        id, type: 'conversationai_book_appointment', name: n.name ?? 'Book appointment',
        order: i, parentKey, cat: 'multi-path', workflowsActionType: 'INTERNAL', next: [t1, t2],
        attributes: {
          promptInstructions: attrs.promptInstructions ?? 'Get the customer to book an appointment',
          calendarId: attrs.calendarId,
          type: 'conversationai_book_appointment', __customInputs__: {},
          cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: t1, name: 'Appointment Booked', fields: { appointmentBooked: true, appointmentNotBooked: false }, meta: { __branchKey__: mint(ctx, t1, 'branchKey') }, conditionType: 'pre-defined' },
            { id: t2, name: 'Appointment Not booked', fields: { appointmentNotBooked: true }, meta: { __branchKey__: mint(ctx, t2, 'branchKey') }, conditionType: 'pre-defined' },
          ],
          __name__: n.name ?? 'Book appointment',
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const booked = flattenGraph(n.onBooked ?? [], ctx, refMap, t1);
      templates.push({ id: t1, type: 'transition', name: 'Appointment Booked', cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: booked.entryId });
      templates.push(...booked.templates);
      const notb = flattenGraph(n.onNotBooked ?? [], ctx, refMap, t2);
      templates.push({ id: t2, type: 'transition', name: 'Appointment Not booked', cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, next: notb.entryId });
      templates.push(...notb.templates);
      return;
    }

    // Conversation-AI "Services booking" node — the commerce-service sibling of
    // book_appointment, and a multi-path container for the SAME reason: the marketplace asset
    // gives it two pre-defined branches, "Appointment Booked" / "Appointment Not Booked".
    //
    // It was emitted as a PLAIN node until 2026-08-26 — the catalogue carried
    // isMultipathContainer:false (a 2026-07-15 panel read) and the compiler had no case for it,
    // so an authored node saved with no `cat`, no `transitions[]` and `next: null`: a step that
    // appears on the canvas and cannot branch.
    //
    // Note the branch name casing differs from book_appointment: the asset says "Appointment Not
    // Booked" here and "Appointment Not booked" there. Copied per-type from the asset rather than
    // shared, because GHL is not consistent and the name is what the builder matches on.
    if (n.type === 'conversationai_services_booking') {
      const attrs = enforceRequiredFields(n, n.attributes ?? {});
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const container = {
        id, type: 'conversationai_services_booking', name: n.name ?? 'Services booking',
        order: i, parentKey, cat: 'multi-path', workflowsActionType: 'INTERNAL', next: [t1, t2],
        attributes: {
          conversationai_services: attrs.conversationai_services,
          conversationai_booking_description: attrs.conversationai_booking_description
            ?? 'Get customer to book a service',
          type: 'conversationai_services_booking', __customInputs__: {},
          cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: t1, name: 'Appointment Booked', fields: { appointmentBooked: true, appointmentNotBooked: false }, meta: { __branchKey__: mint(ctx, t1, 'branchKey') }, conditionType: 'pre-defined' },
            { id: t2, name: 'Appointment Not Booked', fields: { appointmentNotBooked: true }, meta: { __branchKey__: mint(ctx, t2, 'branchKey') }, conditionType: 'pre-defined' },
          ],
          __name__: n.name ?? 'Services booking',
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const booked = flattenGraph(n.onBooked ?? [], ctx, refMap, t1);
      templates.push({ id: t1, type: 'transition', name: 'Appointment Booked', cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: booked.entryId });
      templates.push(...booked.templates);
      const notb = flattenGraph(n.onNotBooked ?? [], ctx, refMap, t2);
      templates.push({ id: t2, type: 'transition', name: 'Appointment Not Booked', cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, next: notb.entryId });
      templates.push(...notb.templates);
      return;
    }

    // Conversation-AI "AI splitter" node — an LLM routes the conversation to one of the
    // author-defined branches based on `attributes.description`, else the always-present
    // "No condition met" fallback (whose tail hangs off `default`). Shape mirrors the
    // captured example catalog/step-examples/conversationai_ai_splitter.json: the fallback
    // comes FIRST (conditionType:"pre-defined", meta.__branchKey__); each author branch is
    // conditionType:"user-defined" with empty meta. Each branch is a separate
    // type:"transition" node; routing is driven by description + branch name (fields stay {}).
    if (n.type === 'conversationai_ai_splitter') {
      // Same bypass as book_appointment above — enforce here, not in normalizeAttrs.
      // `description` is what the LLM routes on; it used to default to '' and render the
      // node with a red badge.
      const attrs = enforceRequiredFields(n, n.attributes ?? {});
      const authorBranches = n.branches ?? [];
      const noneId = mint(ctx, id, 'transition:0');
      const branchIds = authorBranches.map((_, bi) => mint(ctx, id, `transition:${bi + 1}`));
      const container = {
        id, type: 'conversationai_ai_splitter', name: n.name ?? 'AI splitter',
        order: i, parentKey, cat: 'multi-path', workflowsActionType: 'INTERNAL',
        next: [noneId, ...branchIds],
        attributes: {
          description: attrs.description ?? '',
          type: 'conversationai_ai_splitter', __customInputs__: {},
          cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: noneId, name: 'No condition met', fields: {}, meta: { __branchKey__: mint(ctx, noneId, 'branchKey') }, conditionType: 'pre-defined' },
            ...authorBranches.map((b, bi) => ({ id: branchIds[bi], name: b.name, fields: b.fields ?? {}, meta: {}, conditionType: 'user-defined' })),
          ],
          __name__: n.name ?? 'AI splitter',
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const none = flattenGraph(n.default ?? [], ctx, refMap, noneId);
      templates.push({ id: noneId, type: 'transition', name: 'No condition met', cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: none.entryId });
      templates.push(...none.templates);
      authorBranches.forEach((b, bi) => {
        const child = flattenGraph(b.then ?? [], ctx, refMap, branchIds[bi]);
        templates.push({ id: branchIds[bi], type: 'transition', name: b.name, cat: 'transition', parentKey: id, parent: id, order: bi + 1, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // "Conversation AI" in an ordinary workflow: the AI asks a question in a chat, and the answer picks a way. As a straight
    // line without its ways, and with skipAction on after the person had written before, it asked nothing (live, December 2026; which of the
    // two was the cause is not known). In the builder's form, with skipAction off, it asked, waited and went the way that fits (live 2026-12-29). `default` = "No Condition Met", `onTimeout` = "Time Out", `branches` = the author's ways.
    if (n.type === 'conversation_ai') {
      const name = n.name ?? 'Conversation AI';
      const ways = [{ name: 'No Condition Met', condition: 'No Condition Met', conditionType: 'default', then: n.default },
        { name: 'Time Out', condition: 'Bot times out', conditionType: 'default', then: n.onTimeout },
        ...(n.branches ?? []).map((b) => ({ name: b.name, condition: b.condition, conditionType: 'user-defined', then: b.then }))]
        .map((w, wi) => ({ ...w, id: mint(ctx, id, `transition:${wi}`) }));
      const container = { id, type: 'conversation_ai', name, order: i, parentKey, cat: 'multi-path', next: ways.map((w) => w.id),
        attributes: { ...enforceRequiredFields(n, attributesFor(n, ctx)), name, type: 'conversation_ai', cat: 'multi-path',
          transitions: ways.map((w) => ({ id: w.id, name: w.name, condition: w.condition, conditionType: w.conditionType, isPrimaryBranch: false, description: '', attributes: {} })) } };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      ways.forEach((w, wi) => {
        const child = flattenGraph(w.then ?? [], ctx, refMap, w.id);
        templates.push({ id: w.id, type: 'transition', name: w.name, cat: 'transition', parentKey: id, parent: id, order: wi, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // Multipath wait (reply/condition/email_event/link_clicked WITH a timeout) — a 2-path
    // container mirroring if_else: next=[primaryTransition, timeoutTransition], plus separate
    // type:"transition" entry steps that children hang off. Live-verified shape 2026-07-10.
    if (n.kind === 'wait' && (n.onEvent || n.onTimeout)) {
      const wt = n.waitType ?? 'reply';
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const eventDesc = n.reply?.labels?.length ? `What will happen when a contact replies on ${n.reply.labels.join(', ')}` : 'What will happen when the event fires';
      const timeoutDesc = n.timeout ? `What will happen after ${n.timeout.value} ${n.timeout.unit}` : 'What will happen on timeout';
      const startAfter = n.timeout ? { type: n.timeout.unit, value: n.timeout.value, when: n.timeout.when ?? 'after' } : undefined;
      // subtype-specific fields (reply references prior step ids — resolve via refMap)
      let subtype = {};
      if (wt === 'reply') {
        const replyIds = (n.reply?.steps ?? []).map((r) => idForRef(refMap, ctx, r));
        subtype = { reply: replyIds, replyLabel: n.reply?.labels ?? [] };
      } else {
        subtype = { ...(n.attributes ?? {}) };
      }
      // The timeout IS the branch: the builder offers "Enable branching" only under a switched-on Timeout and refuses to
      // save a timeout of 0 ("missed out on some fields"). The author's `timeout` wins over an attributes.startAfter — a
      // user_replied wait carries the drawer's seed {minutes, 0} (Wait.ts:583-586), which used to replace it and left
      // the builder showing Timeout OFF on a wait that branches (live 2026-09-29).
      const effective = startAfter ?? subtype.startAfter;
      if (!(Number(effective?.value) > 0)) {
        throw new IRError('WAIT_TIMEOUT',
          `branching wait '${n.ref}' needs a timeout greater than 0 (timeout: { unit, value }). Its second branch IS the `
          + 'timeout; the builder only branches a wait whose Timeout is on, refuses to save a timeout of 0, and shows a '
          + 'wait stored with none as not branching.');
      }
      const mkTrans = (tid, name, cond, primary, desc) => ({ id: tid, name, condition: cond, conditionType: 'user-defined', isPrimaryBranch: primary, description: '', attributes: { type: primary ? `wait_${wt}` : 'wait_timeout', description: desc } });
      const container = {
        id, type: 'wait', name: n.name, order: i, parentKey, next: [t1, t2], cat: 'multi-path',
        attributes: {
          type: wt, ...subtype, startAfter: effective, name: n.name, cat: 'multi-path',
          timePeriodInputMode: 'standard', unitInputMode: 'standard',
          isHybridAction: true, hybridActionType: 'wait', convertToMultipath: true,
          transitions: [mkTrans(t1, 'wait', 'primary', true, eventDesc), mkTrans(t2, 'timeout', 'timeout', false, timeoutDesc)],
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const prim = flattenGraph(n.onEvent ?? [], ctx, refMap, t1);
      templates.push({ id: t1, parentKey: id, parent: id, type: 'transition', name: 'wait', attributes: { type: `wait_${wt}`, description: eventDesc }, order: 0, cat: 'transition', next: prim.entryId });
      templates.push(...prim.templates);
      const tout = flattenGraph(n.onTimeout ?? [], ctx, refMap, t2);
      templates.push({ id: t2, parentKey: id, parent: id, type: 'transition', name: 'timeout', attributes: { type: 'wait_timeout', description: timeoutDesc }, order: 1, cat: 'transition', next: tout.entryId });
      templates.push(...tout.templates);
      return;
    }

    // find_opportunity — multipath container with PRE-DEFINED Found/Not-Found branches
    // (live-verified). Same transition-step mechanics as the multipath wait.
    //
    // ALWAYS a container, whether or not the author hung steps under a branch. This used to be
    // gated on `n.onFound || n.onNotFound`, so a finder authored with no branch keys fell through
    // to the linear emit: no cat, no transitions, a scalar `next` — a step that saves and
    // validates clean and cannot branch at runtime. Every live instance is a container (31/31 in
    // the harvest, convertToMultipath:true on all of them); the builder has no single-path form.
    // It bit edit_workflow hardest: an insert op carries the bare step, so every inserted
    // finder came out linear and attachTailTo had no branch to attach to (2026-09-23).
    if (n.type === 'find_opportunity') {
      // Filters are authored at NODE level as find.filters — NOT as
      // attributes.__customInputFields__ (the EMITTED shape). That key is on the engine's
      // accepted list, so the generic ATTR_KEY guard stays silent, and this handler never
      // reads it: the finder compiled with ZERO filters and matched an arbitrary
      // opportunity. Combined with sorting:'latest', a contact holding two cards resolved
      // at random. Built clean, verified clean, no builder error. Live-diagnosed
      // 2026-07-25 on AU.
      if (n.attributes?.__customInputFields__ !== undefined)
        throw new IRError('FIND_FILTERS_MISPLACED',
          `find_opportunity '${n.ref ?? n.name}' authors attributes.__customInputFields__, which this `
          + `step IGNORES — that is the emitted shape, not the author shape. Move it to the node-level `
          + `find.filters: [{ field: 'pipeline_id', operator: 'eq', value: '<pipelineId>' }]. Left as `
          + `authored, the finder compiles with NO filters and matches an arbitrary opportunity.`);
      refuseMisplacedFilters(n);
      refuseBadFilterRows(n);
      // No row at all compiles to a finder that takes ANY opportunity of the contact, and a misspelled key inside `find`
      // looks the same. GHL stores that form (lift.mjs reads it back), so it stays possible: the author says so.
      if (!(Array.isArray(n.find?.filters) && n.find.filters.length) && n.find?.matchAny !== true)
        throw new IRError('FIND_FILTERS_MISSING',
          `find_opportunity '${n.name ?? n.ref}' has no filter, so it would take any opportunity of the contact. Name the card: `
          + `find: { filters: [{ field: 'pipeline_id', operator: 'eq', value: '<pipelineId>' }] }. If any opportunity is what you `
          + `want, say so: find: { matchAny: true }.`);
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const fields = (n.find?.filters ?? []).map((f) => ({ __customInputs__: {}, filterField: f.field, value: f.operator ?? 'eq', secondValue: f.value }));
      const container = {
        id, type: 'find_opportunity', name: n.name, order: i, parentKey, cat: 'multi-path',
        workflowsActionType: 'INTERNAL', next: [t1, t2],
        attributes: {
          sorting: n.find?.sorting ?? 'latest', type: 'find_opportunity',
          __customInputFields__: fields, __customInputs__: {}, cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: t1, name: 'Opportunity Found', fields: [], meta: { __branchKey__: 'predefined_Opportunity Found' }, conditionType: 'pre-defined' },
            { id: t2, name: 'Opportunity Not Found', fields: [], meta: { __branchKey__: 'predefined_Opportunity Not Found' }, conditionType: 'pre-defined' },
          ],
          __name__: n.name,
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const found = flattenGraph(n.onFound ?? [], ctx, refMap, t1);
      templates.push({ id: t1, type: 'transition', name: 'Opportunity Found', cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: found.entryId });
      templates.push(...found.templates);
      const notf = flattenGraph(n.onNotFound ?? [], ctx, refMap, t2);
      templates.push({ id: t2, type: 'transition', name: 'Opportunity Not Found', cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, next: notf.entryId });
      templates.push(...notf.templates);
      return;
    }

    // co_find_company_record (Find company) — the company workflow's finder: a multipath container with PRE-DEFINED
    // "Company Found" / "Company Not Found" branches, emitted exactly as the builder stores it (knowledge
    // sniffs/workflows-wave1-2026-09-25/live-R7-1-builder-find-company-capture.json): `transitions[].fields` is an
    // OBJECT and each branch key a fresh uuid. Rows are authored at node level, find.filters: [{ field, value }], where
    // `field` is the builder's typed key `<field key>__<DATA TYPE>` (business.name__TEXT). GHL's rulebook requires an
    // inbound_webhook trigger (validateRequiredTriggersForActions), and the asset says the step is skipped when a
    // company trigger started the run.
    if (n.type === 'co_find_company_record') {
      if (n.attributes?.__customInputFields__ !== undefined)
        throw new IRError('FIND_FILTERS_MISPLACED',
          `co_find_company_record '${n.ref ?? n.name}' authors attributes.__customInputFields__ — that is the emitted shape. `
          + `Author find.filters: [{ field: 'business.name__TEXT', value: '{{inboundWebhookRequest.<path>}}' }].`);
      refuseMisplacedFilters(n);
      refuseBadFilterRows(n);
      const filters = n.find?.filters ?? [];
      const badField = filters.find((f) => !/^[a-z][a-z0-9_]*\.[A-Za-z0-9_]+__[A-Z_]+$/.test(String(f?.field ?? '')));
      if (!filters.length || badField)
        throw new IRError('FIND_COMPANY_FILTER',
          `co_find_company_record '${n.ref ?? n.name}' needs find.filters rows whose field is the builder's typed key `
          + `'<field key>__<DATA TYPE>' (e.g. business.name__TEXT)${badField ? `; got '${badField.field}'` : ''}.`);
      const filterOn = n.find?.filter_on ?? 'earliest';
      if (!['earliest', 'latest'].includes(filterOn))
        throw new IRError('FIND_COMPANY_FILTER', `co_find_company_record '${n.ref ?? n.name}': find.filter_on is 'earliest' or 'latest'.`);
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const container = {
        id, type: 'co_find_company_record', name: n.name, order: i, parentKey, cat: 'multi-path',
        workflowsActionType: 'INTERNAL', next: [t1, t2],
        attributes: {
          filter_on: filterOn, type: 'co_find_company_record',
          __customInputFields__: filters.map((f) => ({ __customInputs__: {}, filterField: f.field, valueField: f.value })),
          __customInputs__: {}, cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: t1, name: 'Company Found', fields: {}, meta: { __branchKey__: mint(ctx, t1, 'branchKey') }, conditionType: 'pre-defined' },
            { id: t2, name: 'Company Not Found', fields: {}, meta: { __branchKey__: mint(ctx, t2, 'branchKey') }, conditionType: 'pre-defined' },
          ],
          __name__: n.name,
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const found = flattenGraph(n.onFound ?? [], ctx, refMap, t1);
      templates.push({ id: t1, type: 'transition', name: 'Company Found', cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, ...(found.entryId ? { next: found.entryId } : {}) });
      templates.push(...found.templates);
      const notf = flattenGraph(n.onNotFound ?? [], ctx, refMap, t2);
      templates.push({ id: t2, type: 'transition', name: 'Company Not Found', cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, ...(notf.entryId ? { next: notf.entryId } : {}) });
      templates.push(...notf.templates);
      return;
    }

    if (n.kind === 'goto') {
      // Resolve the target id (forward refs legal — pre-assign if not seen yet;
      // the target node reuses this id when its own scope is walked).
      if (!refMap.has(n.target)) refMap.set(n.target, ctx.idGen());
      // Resolve-or-throw: refMap.get() on an unknown ref returned undefined, which emitted a
      // goto with NO targetNodeId — the broken-link node GHL's panel calls "0 Errors" (its
      // gotoValidator grades !targetExists as a warning). Found from a real client screenshot.
      const gotoTarget = refMap.get(n.target);
      if (!gotoTarget)
        throw new IRError('REF_DANGLING',
          `REF_DANGLING: goto '${n.ref}' targets ref '${n.target}', which does not exist in this IR. GHL would save ` +
          `this with a green "0 Errors" panel and a broken-link icon; the runtime would have nowhere to ` +
          `send the contact. Point \`target\` at a real node ref.`);
      const tmpl = {
        id, type: 'goto', name: n.name ?? 'Go To', order: i,
        attributes: { targetNodeId: gotoTarget, type: 'goto' },
        next: null, parentKey,
      };
      if (parentScopeId !== null) tmpl.parent = parentScopeId;
      templates.push(withStepDisabled(n, tmpl, ctx));
      return;
    }

    // w6c-5 (bl-788): the A/B Test step, GHL's workflow_ab_test container (fixtures/ab-test-event.json). Paths are the transitions
    // (2 to 10); extras carry the win criterion (metric: an event goal), the endCondition and afterEnd. No split weights: an A/B test
    // splits evenly by design. The event goal's condition is minted an id under the container (pinned on a recompile).
    if (n.kind === 'ab_test') {
      const pathIds = n.paths.map((p) => idForRef(refMap, ctx, p.ref));
      if (n.paths.length < 2 || n.paths.length > 10)
        throw new IRError('ab_test_paths_required', `ab_test_paths_required: an A/B test has 2 to 10 paths; '${n.ref}' has ${n.paths.length}.`);
      if (!n.metric) throw new IRError('ab_test_metric_required', `ab_test_metric_required: A/B test '${n.ref}' has no metric (the win criterion).`);
      if (n.metric.kind !== 'event')
        throw new IRError('ab_test_metric_unsupported', `ab_test '${n.ref}' metric '${n.metric.kind}': only the event metric is authored (contact-condition has no fixture yet).`);
      const GOALS = ['email_event', 'link_click', 'appointment_status', 'form_submission', 'payment_received', 'invoice_paid',
        'review_request_clicked', 'document_status', 'task_status', 'add_contact_tag', 'remove_contact_tag'];
      if (!GOALS.includes(n.metric.goal))
        throw new IRError('ab_test_goal_unsupported', `ab_test_goal_unsupported: goal '${n.metric.goal}' is not an A/B win criterion (allowed: ${GOALS.join(', ')}).`);
      // A goal must carry the reference its criterion watches, or the saved criterion is empty (QA follow-up 2). The keys are GHL's
      // (goal-action-validator.ts; ab-test-linked-steps.ts; InvoicePaidGoalCondition.ts). Tag and review goals have no confirmed key.
      const nonEmpty = (v) => Array.isArray(v) && v.length > 0;
      const GOAL_REFERENCE = {
        form_submission: (x) => nonEmpty(x.formIds),
        email_event: (x) => nonEmpty(x.stepIds),
        invoice_paid: (x) => nonEmpty(x.invoiceStepIds) && nonEmpty(x.invoiceStatuses),
        link_click: (x) => nonEmpty(x.linkIds),
        appointment_status: (x) => Boolean(x.calendarId),
        payment_received: (x) => nonEmpty(x.globalProductIds),
        document_status: (x) => Boolean(x.templateId),
        // wf-3 (bl-788): the contact-tag win goal. The builder keys it as tags[] (ContactTagGoalCondition), and ab-1 proved it live (2026-11-08):
        // the stored criterion was goal_condition add_contact_tag with extras.tags, and GHL counted the tag. Only this goal gets a key here.
        // wf-3b: every tag must be a non-blank string; a blank or whitespace-only name is not a tag GHL can match.
        add_contact_tag: (x) => nonEmpty(x.tags) && x.tags.every((t) => typeof t === 'string' && t.trim() !== ''),
      };
      const referenceOk = GOAL_REFERENCE[n.metric.goal];
      if (referenceOk && !referenceOk(n.metric.goalExtras ?? {}))
        throw new IRError('ab_test_goal_extras_missing', `ab_test_goal_extras_missing: a '${n.metric.goal}' goal has no reference to watch (its ${n.metric.goal === 'invoice_paid' ? 'invoiceStepIds and invoiceStatuses' : 'reference key'} is empty), so the criterion would save empty.`);
      if (!n.endCondition) throw new IRError('ab_test_end_condition_required', `ab_test_end_condition_required: A/B test '${n.ref}' has no endCondition.`);
      const ec = n.endCondition;
      let endCondition;
      // GHL stores the count under its own key (contacts: numberOfContacts; conversions: numberOfConversions) and marks a zero or
      // missing count invalid (AbTest.ts:447-448, `!n`). A date ends on endDate (AbTest.ts:360, :450), not value.
      if (ec.type === 'contacts' || ec.type === 'conversions') {
        const key = ec.type === 'contacts' ? 'numberOfContacts' : 'numberOfConversions';
        if (!(Number.isInteger(ec[key]) && ec[key] > 0))
          throw new IRError('ab_test_end_count_required', `ab_test_end_count_required: a ${ec.type} end needs a count above 0 (${key}); GHL marks a zero or missing count invalid.`);
        endCondition = { type: ec.type, [key]: ec[key] };
      } else if (ec.type === 'date') {
        // A local time in the location's zone, YYYY-MM-DDTHH:mm:ss. A Z or an offset is refused (ab_test_date_local).
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(String(ec.endDate ?? '')))
          throw new IRError('ab_test_date_local', `ab_test_date_local: the end date '${ec.endDate}' must be a local time YYYY-MM-DDTHH:mm:ss in the location's zone, never Z or an offset.`);
        endCondition = { type: 'date', endDate: ec.endDate };
      } else throw new IRError('ab_test_end_condition_required', `ab_test_end_condition_required: endCondition type '${ec.type}' is not contacts, conversions or date.`);
      // afterEnd is one of the two endings the builder offers (ab-test.interface.ts:39-42).
      const afterEnd = n.afterEnd ?? 'route_to_winner';
      if (afterEnd !== 'route_to_winner' && afterEnd !== 'keep_splitting')
        throw new IRError('ab_test_after_end_unknown', `ab_test_after_end_unknown: afterEnd '${afterEnd}' is not route_to_winner or keep_splitting.`);
      const names = n.paths.map((p, pi) => p.name ?? `Path ${String.fromCharCode(65 + pi)}`);
      const condId = mint(ctx, id, 'metric:condition:0');
      const extras = {
        metric: { kind: 'event', matchCriteria: { segments: [{ op: 'or', conditions: [{ id: condId, goal_condition: n.metric.goal, extras: n.metric.goalExtras ?? {} }] }] } },
        endCondition,
        afterEnd,
        ...(n.resetTestRun === true ? { resetTestRun: true } : {}),
      };
      const container = {
        id, type: 'workflow_ab_test', name: n.name ?? 'A/B Test', order: i, parentKey, cat: 'multi-path', next: pathIds,
        attributes: {
          name: n.name ?? 'A/B Test', cat: 'multi-path', type: 'workflow_ab_test',
          transitions: names.map((nm, pi) => ({ id: pathIds[pi], name: nm, condition: nm, conditionType: 'default', isPrimaryBranch: false, description: '', attributes: {} })),
          paths: names.map((nm, pi) => ({ name: nm, id: pathIds[pi] })),
          extras,
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      n.paths.forEach((p, pi) => {
        const child = flattenGraph(p.then ?? [], ctx, refMap, pathIds[pi]);
        templates.push({ id: pathIds[pi], type: 'transition', name: names[pi], cat: 'transition',
          parentKey: id, parent: id, order: pi, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // workflow_split — random/weighted A/B/N-way split (live-verified shape mirrors
    // catalog/step-examples/workflow_split.json). Each path gets a `transition` entry
    // step (conditionType:"default") that its children hang off. Weights live in
    // extras.weightDistribution (a `random` split with no weights defaults to even).
    if (n.kind === 'split') {
      // idForRef records the path's own ref -> its entry id, the way if_else already does for
      // its branches, so `appendToBranch { branchRef }` can anchor to a path authored earlier
      // in the same call. An unnamed path still gets a fresh id.
      const pathIds = n.paths.map((p) => idForRef(refMap, ctx, p.ref));
      // w6c-4 (plan Task 4, bl-786): the Split modes and up to MAX_SPLIT_PATHS (10) paths. even-split stores no weights;
      // weighted-split and random-split store whole percentages summing to exactly 100 (the drawer's randomSplitWeightageInvalid).
      // conditional-split is refused until its stored names are proven (SPLIT_MODE_UNPROVEN; w6c-4b). A split with no mode keeps
      // today's shape (random-split, even shares).
      const mode = splitModeOf(n);
      const storedName = STORED_SPLIT_CONDITION[mode];
      if (n.paths.length > MAX_SPLIT_PATHS) throw new IRError('SPLIT_ARITY', `split '${n.ref}' has ${n.paths.length} paths; the builder allows at most ${MAX_SPLIT_PATHS}.`);
      if (mode === 'conditional')
        throw new IRError('SPLIT_MODE_UNPROVEN', `split '${n.ref}': conditional-split is not authored. Its stored names are unproven: there is no split-conditional fixture, and the builder offered only Even, Weighted and Random on GROM Sandbox (2026-11-07). w6c-11's live differential must prove them before w6c-4b unlocks the mode.`);
      if (!storedName) throw new IRError('SPLIT_MODE', `split '${n.ref}' mode '${mode}': the builder offers even, weighted and random splits.`);
      const weighted = mode === 'weighted' || mode === 'random';
      // A weight is a whole percentage from 1 to 99 (w6c-11b, live: GHL refused 33.3 with "weightDistribution values must be integers
      // between 1 and 99"; 33 / 33 / 34 was accepted). A fraction, a 0 or 100, or a negative weight is refused: a -10 misroutes traffic
      // silently even when the total is 100 (QA fail #1).
      if (weighted && n.paths.some((p) => typeof p.weight === 'number' && (!Number.isInteger(p.weight) || p.weight < 1 || p.weight > 99)))
        throw new IRError('SPLIT_WEIGHT', `split '${n.ref}' weights are whole percentages from 1 to 99 that sum to 100; a weight outside that is refused.`);
      // A split with no mode drops authored weights (it keeps even shares). That is kept, for the existing shape, but it warns.
      if (mode === 'default' && n.paths.some((p) => p.weight !== undefined))
        ctx.warn?.(`split '${n.ref}': weights are authored but the split has no mode, so they are dropped and the paths get even shares. Set mode: weighted to use them.`);
      // An even split takes no weights. An authored weight would be dropped silently, so it is refused (QA fail #2).
      if (mode === 'even' && n.paths.some((p) => p.weight !== undefined))
        throw new IRError('SPLIT_WEIGHT', `split '${n.ref}': even-split takes no weights (its shares are equal); use mode weighted to set them.`);
      const evenShare = Math.floor(100 / n.paths.length);
      const even = (pi) => (pi === n.paths.length - 1 ? 100 - evenShare * (n.paths.length - 1) : evenShare);
      const weightDistribution = {};
      n.paths.forEach((p, pi) => { weightDistribution[pathIds[pi]] = weighted && typeof p.weight === 'number' ? p.weight : even(pi); });
      // The remainder of an even default goes to the last path, so the shares total 100 (an even default of 33 each totalled 99).
      if (mode !== 'even') {
        // Weights are whole percentages 1-99 (w6c-11b), so the total is an exact integer sum. Tenths are kept for the message only.
        const tenths = Object.values(weightDistribution).reduce((a, b) => a + Math.round(b * 10), 0);
        if (tenths !== 1000)
          throw new IRError('SPLIT_WEIGHT', `split '${n.ref}' weights total ${tenths / 10}; the builder requires exactly 100.0 and marks the step invalid otherwise.`);
      }
      // rememberPath: the builder writes it on even and weighted splits; a random split carries it only when the IR says so.
      const rememberPath = n.rememberPath === true || (n.rememberPath !== false && (mode === 'even' || mode === 'weighted'));
      const extras = {};
      if (rememberPath) extras.rememberPath = true;
      if (mode !== 'even') extras.weightDistribution = weightDistribution;
      const container = {
        id, type: 'workflow_split', name: n.name ?? 'Split', order: i, parentKey, cat: 'multi-path', next: pathIds,
        attributes: {
          name: n.name ?? 'Split', cat: 'multi-path', type: 'workflow_split',
          transitions: n.paths.map((p, pi) => ({
            id: pathIds[pi], name: p.name ?? `Path ${String.fromCharCode(65 + pi)}`,
            condition: p.name ?? `Path ${String.fromCharCode(65 + pi)}`,
            conditionType: 'default', isPrimaryBranch: false, description: '', attributes: {},
          })),
          paths: n.paths.map((p, pi) => ({ name: p.name ?? `Path ${String.fromCharCode(65 + pi)}`, id: pathIds[pi] })),
          condition: storedName,
          extras,
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      n.paths.forEach((p, pi) => {
        const child = flattenGraph(p.then ?? [], ctx, refMap, pathIds[pi]);
        templates.push({ id: pathIds[pi], type: 'transition', name: p.name ?? `Path ${String.fromCharCode(65 + pi)}`,
          cat: 'transition', parentKey: id, parent: id, order: pi, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // Pre-set 2-branch finder containers: find_contact (user-defined Found/Not-Found),
    // lc_merge_contact (pre-defined Duplicate Found/Not-Found). Same transition-step
    // mechanics as find_opportunity; shapes mirror the verified-live corpus examples.
    // Always a container, for the reason given at find_opportunity (harvest: 7/7 and 3/3).
    if (n.type === 'find_contact' || n.type === 'lc_merge_contact') {
      const t1 = mint(ctx, id, 'transition:0'), t2 = mint(ctx, id, 'transition:1');
      const isFC = n.type === 'find_contact';
      // The match key may stand beside `attributes` or in it (the key GHL stores). It was read from the first place only, so an author who
      // wrote attributes.match_by "phone_number" got a merge by email without a word (bl-1710).
      const mergeBy = isFC ? null : mergeKeyOf(n.name ?? n.ref, n, n.attributes) ?? 'email';
      const container = {
        id, type: n.type, name: n.name ?? (isFC ? 'Find Contact' : 'Merge Contact'), order: i, parentKey, cat: 'multi-path', next: [t1, t2],
        attributes: isFC ? {
          // w6d-4 (bl-751): the rows may be authored as find.fields or as attributes.fields (the key GHL stores); both are read.
          type: 'find_contact', fields: normalizeContactRows(n.find?.fields ?? n.attributes?.fields ?? [], { customFields: ctx?.customFields, warn: ctx?.warn, ref: n.ref ?? n.name ?? '?' }), convertToMultipath: true,
          name: n.name ?? 'Find Contact', cat: 'multi-path', isHybridAction: true, hybridActionType: 'find_contact',
          transitions: [
            { id: t1, name: 'Contact Found', condition: 'contact_found', conditionType: 'user-defined', isPrimaryBranch: true, description: '', attributes: { type: 'contact_found', description: 'Contact Found', cat: 'multi-path' } },
            { id: t2, name: 'Contact Not Found', condition: 'contact_not_found', conditionType: 'user-defined', isPrimaryBranch: false, description: '', attributes: { type: 'contact_not_found', description: 'Contact Not Found' } },
          ],
        } : {
          match_by: mergeBy, type: 'lc_merge_contact', __customInputs__: {}, cat: 'multi-path', convertToMultipath: true,
          transitions: [
            { id: t1, name: 'Duplicate Contact Found', fields: {}, meta: { __branchKey__: mint(ctx, t1, 'branchKey') }, conditionType: 'pre-defined' },
            { id: t2, name: 'Duplicate Contact Not Found', fields: {}, meta: { __branchKey__: mint(ctx, t2, 'branchKey') }, conditionType: 'pre-defined' },
          ],
          __name__: n.name ?? `Merge Contact by ${mergeBy}`,
        },
      };
      if (!isFC) container.workflowsActionType = 'INTERNAL';
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      const found = flattenGraph(n.onFound ?? [], ctx, refMap, t1);
      templates.push({ id: t1, type: 'transition', name: container.attributes.transitions[0].name, cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: found.entryId });
      templates.push(...found.templates);
      const notf = flattenGraph(n.onNotFound ?? [], ctx, refMap, t2);
      templates.push({ id: t2, type: 'transition', name: container.attributes.transitions[1].name, cat: 'transition', parentKey: id, parent: id, order: 1, attributes: {}, next: notf.entryId });
      templates.push(...notf.templates);
      return;
    }

    // AI intent detection — GHL's FIXED three-way sentiment router. The shape is the builder's own, captured from its
    // in-memory document under a write guard (knowledge sniffs/workflows-wave1-2026-09-25/live-3CB-intent-builder-specimen.json):
    // cat multi-path + convertToMultipath, three pre-defined transitions Positive/Negative/None with fields.branchKey
    // POSITIVE/NEGATIVE/NONE and meta.__branchKey__ 'predefined_<Name>', `next` = the three transition ids, every transition
    // order 1, and an omitted branch is an empty lane (its transition carries no `next`).
    if (n.kind === 'ai_intent') {
      const type = 'workflow_ai_intent_detection';
      const name = n.name ?? 'AI intent detection';
      const byKey = Object.fromEntries((n.branches ?? []).map((b) => [String(b.name).trim().toLowerCase(), b]));
      const lanes = [['positive', 'Positive', 'POSITIVE'], ['negative', 'Negative', 'NEGATIVE'], ['none', 'None', 'NONE']]
        .map(([key, label, branchKey]) => ({ key, label, branchKey, b: byKey[key], id: byKey[key]?.ref !== undefined ? idForRef(refMap, ctx, byKey[key].ref) : mint(ctx, id, `lane:${key}`) }));
      const container = {
        id, type, name, attributes: {
          inputText: n.inputText ?? n.attributes?.inputText, type, __customInputs__: {}, cat: 'multi-path', convertToMultipath: true,
          transitions: lanes.map((l) => ({ id: l.id, name: l.label, fields: { branchKey: l.branchKey }, meta: { __branchKey__: `predefined_${l.label}` }, conditionType: 'pre-defined' })),
          __name__: name,
        },
        order: i, parentKey, cat: 'multi-path', workflowsActionType: 'INTERNAL', next: lanes.map((l) => l.id),
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      for (const l of lanes) {
        const child = flattenGraph(l.b?.then ?? [], ctx, refMap, l.id);
        const tr = { id: l.id, parentKey: id, parent: id, type: 'transition', name: l.label, attributes: {}, order: 1, cat: 'transition' };
        if (child.entryId) tr.next = child.entryId;
        templates.push(tr);
        templates.push(...child.templates);
      }
      return;
    }

    // AI decision-maker / ConvAI splitter — N author-defined branches routed by an LLM,
    // plus an always-present pre-defined Default Branch (first). Mirrors the verified-live
    // workflow_ai_decision_maker corpus shape. Author supplies branches[{name,description,then}].
    if (n.kind === 'ai_decision') {
      // `ai_decision` is the IR kind, not a GHL step type — an author who spelled the type that
      // way (KIND_BY_TYPE accepts it) must still get the wire type on the step.
      const type = (n.type === undefined || n.type === 'ai_decision') ? 'workflow_ai_decision_maker' : n.type;
      const defId = mint(ctx, id, 'transition:0');
      const branchIds = n.branches.map((b) => idForRef(refMap, ctx, b.ref));   // see the split note above
      const transitions = [
        { id: defId, name: 'Default Branch', fields: { description: 'Go in this branch if none of the other branches make sense.', branchKey: 'none' }, meta: { __branchKey__: 'predefined_Default Branch' }, conditionType: 'pre-defined' },
        ...n.branches.map((b, bi) => ({
          id: branchIds[bi], name: b.name,
          fields: { description: b.description ?? '', branchKey: b.branchKey ?? `branch_${bi}` },
          meta: { __branchKey__: mint(ctx, branchIds[bi], 'branchKey') }, conditionType: 'user-defined',
        })),
      ];
      const container = {
        id, type, name: n.name ?? 'Workflow AI - Decision Maker', order: i, parentKey, cat: 'multi-path',
        workflowsActionType: 'INTERNAL', next: [defId, ...branchIds],
        attributes: {
          instructions: n.instructions ?? '', information: n.information ?? '',
          type, __customInputs__: {}, cat: 'multi-path', convertToMultipath: true,
          transitions, __name__: n.name ?? 'Workflow AI - Decision Maker',
        },
      };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      // Default branch tail (optional) + each author branch
      const def = flattenGraph(n.default ?? [], ctx, refMap, defId);
      templates.push({ id: defId, type: 'transition', name: 'Default Branch', cat: 'transition', parentKey: id, parent: id, order: 0, attributes: {}, next: def.entryId });
      templates.push(...def.templates);
      n.branches.forEach((b, bi) => {
        const child = flattenGraph(b.then ?? [], ctx, refMap, branchIds[bi]);
        templates.push({ id: branchIds[bi], type: 'transition', name: b.name, cat: 'transition', parentKey: id, parent: id, order: bi + 1, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // A question with buttons in the live chat: one branch per button, and "Timeout", which HighLevel always has and names by meta.key.
    if (n.type === 'live_chat_interactive_messenger' && n.marketplace === true) {
      const asset = marketplaceEntry({ type: n.type, ref: n.ref }, ctx, 'action'), name = n.name ?? 'Interactive response';
      const lateId = mint(ctx, id, 'transition:0');
      const lanes = [{ id: lateId, name: 'Timeout', fields: {}, meta: { key: 'chat_widget_interactive_timeout', __branchKey__: 'predefined_Timeout' }, conditionType: 'pre-defined', then: n.onTimeout },
        ...n.branches.map((b, bi) => ({ id: b.ref !== undefined ? idForRef(refMap, ctx, b.ref) : mint(ctx, id, `transition:${bi + 1}`), name: b.name.trim(),
          fields: { buttonType: b.buttonType ?? 'perform_actions', ...(b.url !== undefined ? { url: b.url } : {}) }, meta: {}, conditionType: 'user-defined', then: b.then }))];
      const container = { id, type: n.type, name, order: i, parentKey, cat: 'multi-path', next: lanes.map((l) => l.id),
        ...(asset.publisher ? { workflowsActionType: asset.publisher } : { isMarketplaceAction: true }), ...(asset.publisher && asset.showStepIndex ? { stepIndex: null } : {}),
        attributes: { ...attributesFor(n, ctx), cat: 'multi-path', convertToMultipath: true,
          transitions: lanes.map(({ then, ...row }) => row), __name__: name } };
      if (parentScopeId !== null) container.parent = parentScopeId;
      templates.push(withStepDisabled(n, container, ctx));
      lanes.forEach((l, li) => {
        const child = flattenGraph(l.then ?? [], ctx, refMap, l.id);
        templates.push({ id: l.id, type: 'transition', name: l.name, cat: 'transition', parentKey: id, parent: id, order: li, attributes: {}, next: child.entryId });
        templates.push(...child.templates);
      });
      return;
    }

    // Root-scope linear steps stay lean; steps inside a branch carry `parent`
    // (= the branch-entry id) while `parentKey` advances along the chain.
    const tmpl = { id, type: typeFor(n), name: n.name, order: i, attributes: attributesFor(n, ctx), next, parentKey };
    if (n.marketplace === true) {
      // WHICH WORKER RUNS THIS STEP is decided by one top-level key, and the builder writes exactly
      // one of two (Marketplace.ts): an asset GHL LABELS carries `workflowsActionType` with that
      // label; only an unlabelled third-party app's step carries `isMarketplaceAction: true`.
      // Stamping isMarketplaceAction on a first-party step builds, validates and publishes clean —
      // and at RUNTIME GHL routes it to the third-party app worker, finds no app, and SKIPS it:
      // "No app integration found for this action" (live 2026-09-19, the first time one was run).
      const asset = marketplaceEntry({ type: n.type, ref: n.ref }, ctx, 'action');
      if (asset.publisher) {
        tmpl.workflowsActionType = asset.publisher;
        if (asset.showStepIndex) tmpl.stepIndex = null; // numbered below, per type, like every other
      } else tmpl.isMarketplaceAction = true;
      Object.assign(tmpl, integrationAccountFor(n, asset.publisher, 'step', ctx));
    } else if (n.integrationAccountId !== undefined) integrationAccountFor(n, null, 'step', ctx);
    if (parentScopeId !== null) tmpl.parent = parentScopeId;
    templates.push(withStepDisabled(n, tmpl, ctx));
  });
  // A container is TERMINAL in its scope: its `next` is the branch array, so nothing points at a
  // step authored after it in the same list. That step compiled with a parentKey naming the
  // container and no inbound edge — unreachable, and every layer passed it (engine gate clean,
  // no rule finding). Which branch the tail belongs on is the author's call, exactly as
  // edit_workflow's attachTailTo makes it, so refuse rather than guess.
  // A step a goto lands on is reached by that edge, so it is not refused here (the tail after it
  // rides along on its scalar chain).
  nodes.forEach((n, i) => {
    if (i === nodes.length - 1) return;
    const own = templates.find((t) => t.id === ids[i]);
    if (!Array.isArray(own?.next)) return;
    if (nodes[i + 1].ref !== undefined && ctx.__gotoTargets?.has(nodes[i + 1].ref)) return;
    const tail = nodes.slice(i + 1).map((x) => `'${x.ref ?? x.name ?? x.type}'`).join(', ');
    throw new IRError('CONTAINER_NOT_LAST',
      `'${n.ref ?? n.name ?? n.type}' (${own.type}) is a branching step, so it must be the LAST step in its list — `
      + `${tail} after it would be unreachable. Move ${nodes.length - i > 2 ? 'them' : 'it'} into one of its branches `
      + `(onFound/onNotFound, branches[].then, paths[].then, default, onEvent/onTimeout, onBooked/onNotBooked).`);
  });
  // GHL OMITS `parentKey` on a root-scope entry node — it never emits null. Proven three ways
  // (2026-08-21): across 310 live workflows / 3,958 nodes `parentKey === null` occurs 0 times;
  // 309/310 entry nodes omit the key; and a UI-built entry node captured from the builder's own
  // PUT carries no parentKey property at all. A server check shaped like `!node.parentKey`
  // cannot distinguish null from absent, so emitting null risks a graph rejection the builder
  // itself would never provoke. Stripped here once rather than at each of the ~20 emission
  // sites above; every reader (edit.mjs, edit-driver.mjs) already tests `null || undefined`.
  // Only the root scope is affected — a nested scope passes a non-null parentScopeId, so its
  // entry node keeps a real parentKey. See notes/2026-08-21-workflow-shape-findings.md F1.
  for (const t of templates) if (t.parentKey === null) delete t.parentKey;
  return { templates, entryId: ids[0] ?? null };
}

export function casingLint({ triggerBodies, autoSaveBody }) {
  for (const tb of triggerBodies ?? []) {
    if ('workflow_id' in tb) throw new IRError('CASING', 'trigger root must use camelCase workflowId, not workflow_id');
    if (!('workflowId' in tb)) throw new IRError('CASING', 'trigger missing camelCase workflowId');
    for (const k of ['location_id', 'company_id']) if (!(k in tb)) throw new IRError('CASING', `trigger missing snake ${k}`);
  }
  if (autoSaveBody && ('location_id' in autoSaveBody || 'company_id' in autoSaveBody))
    throw new IRError('CASING', 'workflow body must use camelCase locationId/companyId');
}

// GHL's own filter component offers exactly two operators on a marketplace trigger's
// string filters. There is NO equals. An unsupported operator saves clean and then never
// matches, so it is fatal rather than advisory.
const MARKETPLACE_OPERATORS = new Set(['string-contains-any-of', 'is-not-empty']);

// A marketplace filter's operator menu depends on the FILTER TYPE the app declares, not on a
// single global rule. The old rule ("exactly two operators, and no equals") was a STRING-filter
// fact applied to every type, so a multiselect customVar could not be filtered at all (F5-19).
function marketplaceFilterCfg(entry, field) {
  return entry?.filters?.find((x) => x.field === field || x.reference === field)
    ?? entry?.customVars?.find((v) => v.reference === field || v.name === field)
    ?? null;
}
function marketplaceFilterType(entry, field) {
  return marketplaceFilterCfg(entry, field)?.fieldType ?? 'string';
}
// The drawer's operator model for ONE marketplace filter (MarketplaceFilter.ts, bundle 2026-09-25):
//  - an asset-declared customOperators list wins outright, in its declared order (:1418-1424, marketplaceFilterHelpers.ts:10-21);
//  - a multiselect offers is-any-of — or contains-any when the filter compares array to array (asset flag, or a
//    contact./business. custom field) — plus is-none-of / has_value / has_no_value, and array-contains-substring on an
//    INTEGRATION_AI trigger (:1449-1486, :309-321);
//  - any other type offers OperatorOptions[type] (numerical: == … between), a string the phrase menu;
//  - the pre-selected operator is the asset's defaultOperator, else the menu's first (:450-466 setDefaultOperator).
export function marketplaceOperatorModel(entry, field, table) {
  const cfg = marketplaceFilterCfg(entry, field);
  const ftype = cfg?.fieldType ?? 'string';
  const custom = Array.isArray(cfg?.customOperators)
    ? cfg.customOperators.filter((o) => o && typeof o === 'object' && typeof o.value === 'string' && typeof o.label === 'string').map((o) => o.value)
    : [];
  if (custom.length) return { ftype, menu: custom, def: cfg?.defaultOperator ?? custom[0], multi: false, arr: false };
  const multi = ftype === 'multiselect' || ftype === 'multiselect_with_pagination';
  const arr = multi && (cfg?.useArrayToArrayComparison === true || (ftype === 'multiselect' && /^(contact|business)\./.test(String(field ?? ''))));
  let menu = multi ? (arr ? table.menus.multiselectArrayToArray : table.menus.multiselect)
    : ftype === 'select_with_pagination' ? table.menus.select
      : (table.menus[ftype] ?? table.menus.string);
  if (multi && entry?.workflowsTriggerType === 'INTEGRATION_AI') menu = [...menu, ...(table.menus.integrationAiExtra ?? [])];
  const def = cfg?.defaultOperator ?? (multi ? (arr ? 'contains-any' : 'is-any-of') : (table.defaults[ftype] ?? table.defaults.string));
  return { ftype, menu, def, multi, arr };
}
// A stored multiselect row may carry the legacy index-of-true; the drawer rewrites it on load to the modern
// operator for its comparison mode (MarketplaceFilter.ts:322-331). The engine does the same instead of refusing.
function migrateLegacyMarketplaceOperator(op, model) {
  if (model.multi && op === 'index-of-true') return model.arr ? 'contains-any' : 'is-any-of';
  return op;
}

function checkMarketplaceFilters(triggers, ctx) {
  // Only a "contains" row can fire twice, and only beside another start with a row of the same field (bl-1642).
  const values = [], keep = (start, f, operator) => { if (operator === 'string-contains-any-of') for (const v of [].concat(f.value ?? [])) if (typeof v === 'string' && v) values.push({ start, field: f.field, v }); };
  const table = ctx?.catalog?.marketplaceFilterOperators ?? null;
  for (const [n, t] of triggers.entries()) {
    if (t.marketplace !== true) continue;
    const entry = ctx?.marketplace?.get?.(t.type, 'trigger') ?? null;
    for (const f of t.filters ?? []) {
      if (table) {
        // Per-type: default the operator the way the drawer defaults it, and refuse only what its
        // menu for THIS type does not offer.
        const model = marketplaceOperatorModel(entry, f.field, table);
        const { ftype, menu } = model;
        const migrated = migrateLegacyMarketplaceOperator(f.operator, model);
        if (migrated !== f.operator) {
          ctx?.warn?.(`MARKETPLACE_FILTER_OPERATOR_MIGRATED: '${t.name ?? t.type}' filter '${f.field}' used the legacy '${f.operator}'; the drawer rewrites it to '${migrated}' on load, so '${migrated}' is written.`);
          f.operator = migrated;
        }
        const operator = f.operator ?? model.def;
        if (!operator) {
          throw new IRError('MARKETPLACE_FILTER_OPERATOR',
            `trigger '${t.name ?? t.type}' filters '${f.field}' with no operator and this filter type `
            + `('${ftype}') has no default — pick one of [${menu.join(', ')}].`);
        }
        if (!menu.includes(operator)) {
          throw new IRError('MARKETPLACE_FILTER_OPERATOR',
            `trigger '${t.name ?? t.type}' filters '${f.field}' with operator '${operator}', which the `
            + `drawer does not offer for a '${ftype}' filter. Its menu is [${menu.join(', ')}]. An `
            + `unsupported operator saves and never matches.`);
        }
        keep(n, f, operator);
        continue;
      }
      // A marketplace trigger has no catalog filterRows, so expandFilter never runs to
      // backfill a default operator the way a native trigger's filters do. A missing
      // operator is therefore not "unspecified, fill it in" — it is the exact same fatal
      // shape as an unsupported one: the condition saves with no operator key at all and
      // never matches. Fold both into one throw rather than defaulting, which would invent
      // author intent (e.g. silently matching on a phrase nobody wrote).
      if (!f.operator)
        throw new IRError('MARKETPLACE_FILTER_OPERATOR',
          `trigger '${t.name ?? t.type}' filters '${f.field}' with no operator. A marketplace filter `
          + `requires one — GHL's marketplace filter component offers only `
          + `${[...MARKETPLACE_OPERATORS].join(' and ')}. A condition saved without an operator saves `
          + `clean and never matches.`);
      if (!MARKETPLACE_OPERATORS.has(f.operator))
        throw new IRError('MARKETPLACE_FILTER_OPERATOR',
          `trigger '${t.name ?? t.type}' filters '${f.field}' with operator '${f.operator}', which GHL's `
          + `marketplace filter component does not offer. The only operators are `
          + `${[...MARKETPLACE_OPERATORS].join(' and ')}. An unsupported operator saves and never matches.`);
      keep(n, f, f.operator);
    }
  }
  // A "contains" row matches a SUBSTRING, so one label containing another fires both starts. Warn — the author may have meant it.
  for (const a of values) {
    for (const b of values) {
      if (a.start !== b.start && a.field === b.field && a.v !== b.v && b.v.includes(a.v))
        ctx?.warn?.(`marketplace trigger filter values overlap: '${a.v}' is a substring of '${b.v}'. `
          + `A "contains" filter matches by substring, so anything matching '${b.v}' also fires '${a.v}'.`);
    }
  }
}

// Operators that take an array value (the compiler wraps a scalar automatically).
const ARRAY_OPS = new Set(['is-any-of', 'is-in-array', 'contains-any', 'contains-none',
  'string-contains-any-of', 'string-matches-any-of']);
// index-of-true/false are deliberately NOT array ops here. They are shared with if/else
// tag CONDITIONS, which do take an array (conditionValue: ['vip']) — but on a TRIGGER
// every row carrying them is a single-select tag row (tagsAdded/tagsRemoved/contact.tags),
// and the UI sends a bare string. An array saves and reads back fine, but the tag-event
// dispatcher never subscribes, leaving the trigger permanently inert.
const SCALAR_OPS = new Set(['index-of-true', 'index-of-false']);
// Default operator by filter-row type when the row/author didn't specify one.
// utils/conditions.ts (recovered source) — a custom field's wire condition `type`, by dataType.
const VALUE_TYPE_BY_DATATYPE = {
  TEXT: 'string', LARGE_TEXT: 'string', PHONE: 'string', URL: 'string', RICH_TEXT: 'string',
  NUMERICAL: 'numerical', MONETORY: 'numerical',
  SINGLE_OPTIONS: 'select', RADIO: 'select',
  MULTIPLE_OPTIONS: 'multiselect', CHECKBOX: 'multiselect',
  DATE: 'date', FILE_UPLOAD: 'file', SIGNATURE: 'string', TIME: 'string',
};
// The drawer forces `has-changed` on these — there is no value to compare.
const FORCED_HAS_CHANGED = new Set(['PHONE', 'FILE_UPLOAD', 'SIGNATURE']);

function defaultOp(type) {
  if (type === 'number' || type === 'date') return '==';
  if (type === 'string' || type === 'input') return 'is-any-of';
  return '=='; // select
}

// Expand an authored filter into the full GHL condition shape using the trigger's
// recovered filter model. The author may write a lean intent filter — `{ on, value }`
// (on = a row's id / label / field) or `{ field, value }` — and the compiler fills
// operator/title/type/id from the model row. A fully-specified filter (field+operator+
// title+type) passes through, so hand-authored conditions still work — save for the
// scalar-op value normalization below, which no shape is allowed to bypass.
// Instantiate a per-account custom-field row from the catalog's filterRowTemplates. The author
// may name the field by id, by `contact.<id>`, by display name, or by fieldKey; the account's own
// field list (ctx.customFields) is the only thing that can turn any of those into a wire row.
function instantiateRowTemplate(f, key, extra) {
  const templates = extra?.meta?.filterRowTemplates;
  const fields = extra?.ctx?.customFields;
  if (key == null || key === '' || !Array.isArray(templates) || !templates.length) return null;
  if (!Array.isArray(fields) || !fields.length) return null;

  const wanted = String(key).replace(/^(?:contact|opportunity)\./, '');
  const norm = (x) => String(x ?? '').toLowerCase().replace(/[\s_-]+/g, '');
  for (const tpl of templates) {
    const model = tpl.source === 'opportunityCustomFields' ? 'opportunity' : 'contact';
    const field = fields.find((c) => {
      if ((c.model ?? 'contact') !== model) return false;
      const keySuffix = String(c.fieldKey ?? '').split('.').pop();
      return c.id === wanted || norm(c.name) === norm(wanted) || c.fieldKey === key || norm(keySuffix) === norm(wanted);
    });
    if (!field) continue;

    const type = VALUE_TYPE_BY_DATATYPE[field.dataType] ?? 'string';
    const forced = FORCED_HAS_CHANGED.has(field.dataType) ? 'has-changed' : null;
    let menu = Array.isArray(tpl.operatorMenu) && tpl.operatorMenu.length ? tpl.operatorMenu : null;
    // contact_changed: a multi-select or checkbox custom field is offered Added / Removed, not Has changed / Has changed to
    // (ContactChangedFilter.getOperatorOptions; drawer walk 2026-09-30, live-W29-f-contact_changed-filters.json). Text-box-list
    // fields are not offered at all (getOptions).
    if (extra?.meta?.type === 'contact_changed') {
      if (field.dataType === 'TEXTBOX_LIST')
        throw new IRError('TRIGGER_FILTER_UNKNOWN', `contact_changed does not offer the text-box-list field '${field.name}' — the drawer's custom-field list leaves it out.`);
      if (field.dataType === 'MULTIPLE_OPTIONS' || field.dataType === 'CHECKBOX') menu = ['add-index-of-true', 'remove-index-of-true'];
    }
    let operator = f.operator ?? forced ?? tpl.defaultOperator ?? (menu ? null : defaultOp(type));
    if (operator == null) {
      throw new IRError('FILTER_OPERATOR_REQUIRED',
        `custom-field filter '${field.name}' has no default operator — the drawer forces a pick from `
        + `[${menu.join(', ')}]. Author one.`);
    }
    if (forced && f.operator && f.operator !== forced) {
      throw new IRError('FILTER_OPERATOR',
        `custom-field filter '${field.name}' is a ${field.dataType} field — the drawer offers only `
        + `'${forced}' for it (there is no value to compare), not '${f.operator}'.`);
    }
    if (menu && !menu.includes(operator) && operator !== forced) {
      throw new IRError('FILTER_OPERATOR',
        `custom-field filter '${field.name}' operator '${operator}' is not in the drawer's menu `
        + `[${menu.join(', ')}].`);
    }
    const cond = {
      operator,
      field: tpl.valuePattern.replace('{id}', field.id),
      title: f.title ?? field.name,
      type,
      id: field.id,
    };
    if (f.value !== undefined) cond.value = f.value;
    return cond;
  }
  return null;
}

// DEPENDENT drawer rows the recovered static model does not list and no UI-built trigger of this type
// was seen to store. The opportunity drawers append "Pipeline stage" only once an "In pipeline" row
// exists, always with operator '==', and delete it with that row (PipelineFilter.ts:220-233,
// OpportunityStatusFilter.ts:215, OpportunityChangedFilter.ts:389; bundle 2026-09-25). Authored without
// an operator it went out as 'none' and GHL's validator refused it — "Invalid value for the 'Pipeline
// Stage' filter" — while with '==' it saved and fired on a move INTO the stage and on a create in it
// (live 2026-09-28, sniffs/workflows-wave1-2026-09-25/live-3BP-opp-triggers.json, live-3BP2-stage-row-probe.json).
const PIPELINE_STAGE_ROW = { field: 'opportunity.pipelineStageId', title: 'Pipeline stage', type: 'select', operator: '==', requires: 'opportunity.pipelineId' };
// payment_received's drawer adds rows once a Source (or a Global product) is chosen (PaymentReceived.addDynamicFilterOptions,
// bundle 2026-09-29). Operators are the drawer's menus for the row's kind: a select is '==' / '!=' (string_without_empty), the
// form multi-select 'is-any-of' / 'is-none-of', the product price 'is-in-array' / 'is-not-in-array' (utils/conditions.ts). The
// drawer walk of 2026-09-30 (live-W29-f-payment_received-sources-*.json) shows which Source offers which row.
const PAY_SELECT = ['==', '!='];
const paymentRow = (field, title, requiresValue, extra = {}) => ({ field, title, type: 'select', operator: '==', operators: PAY_SELECT, requires: 'payment.source', requiresValue, ...extra });
export const DEPENDENT_TRIGGER_ROWS = {
  pipeline_stage_updated: [PIPELINE_STAGE_ROW],
  opportunity_status_changed: [PIPELINE_STAGE_ROW],
  opportunity_changed: [PIPELINE_STAGE_ROW],
  // scheduler_trigger, Daily: the drawer's "At what time" row is `scheduler.daily.times` (15-minute HH:MM grid, a list). The catalogue models
  // the weekly one and not the daily one, so a Daily interval written with a time went out with no operator, title or type — the drawer then
  // shows the Interval and NO time row (live-W30-f-render-scheduler_trigger*.json; corpus scheduler_trigger.md).
  scheduler_trigger: [
    { field: 'scheduler.daily.times', title: 'At what time', type: 'multiselect', operator: '==', operators: ['=='], requires: 'scheduler.interval', requiresValue: 'daily' },
  ],
  // inbound_trigger (inbound email): the recovered static model lists one row, but the drawer offers the email rows below, each with
  // its OWN operator menu and no default (InboundTriggerFilter.ts getStandardOperatorOptions; bundle 2026-08-21). A row authored
  // without an operator shows "Select operator". Read on a tool-built draft: "Subject / Contains / test"
  // (live-W33-render-build-h.json + live-W29-f-render-inbound_trigger.json).
  inbound_trigger: [
    { field: 'email.to', title: 'Email sent to / Mailbox', type: 'string', operators: ['==', 'contains-any', 'array-matches-any-fragment', 'array-not-matches-any-fragment'] },
    { field: 'email.cc', title: 'CC', type: 'string', operators: ['==', 'contains-any', 'array-matches-any-fragment', 'array-not-matches-any-fragment'] },
    { field: 'email.from.address', title: 'From', type: 'string', operators: ['==', 'array-matches-any-fragment', 'array-not-matches-any-fragment'] },
    { field: 'email.subject', title: 'Subject', type: 'string', operators: ['==', 'string-contains-any-of', 'string-contains-none-of'] },
    { field: 'email.body_plain', title: 'Body (plain text)', type: 'string', operators: ['string-contains-any-of', 'string-contains-none-of'] },
    { field: 'email.has_attachments', title: 'Has attachments', type: 'select', operator: '==', operators: ['=='] },
    { field: 'email.isReply', title: 'Trigger only for new email conversations', type: 'select', operator: '==', operators: ['=='] },
  ],
  payment_received: [
    paymentRow('payment.funnel.sub_source', 'Sub-Source', 'funnel'),
    paymentRow('payment.website.sub_source', 'Sub-Source', 'website'),
    paymentRow('payment.invoice.sub_source', 'Sub-Source', 'invoice'),
    paymentRow('payment.external.sub_source', 'Sub-Source', 'external'),
    paymentRow('payment.funnel.transaction_type', 'Transaction type', 'funnel'),
    paymentRow('payment.website.transaction_type', 'Transaction type', 'website'),
    paymentRow('payment.calendar.id', 'Calendar', 'calendar'),
    paymentRow('payment.form.id', 'Form is', 'form', { operator: 'is-any-of', operators: ['is-any-of', 'is-none-of'] }),
    { field: 'payment.global_product_price_ids', title: 'Product price', type: 'select', operator: 'is-in-array', operators: ['is-in-array', 'is-not-in-array'], requires: 'payment.global_product_ids' },
  ],
};

function expandFilter(f, rows, extra = {}) {
  // already complete — but still normalize a scalar-op value, so a hand-authored
  // ['tag'] can't silently reintroduce the inert-trigger bug via this passthrough.
  if (f.field && f.operator && f.title && f.type) {
    if (typeof f.type !== 'string' || typeof f.operator !== 'string')
      throw new IRError('FILTER_SHAPE',
        `trigger filter '${f.field}' was authored with a non-string type/operator; both are strings on the wire `
        + `and GHL returns 500 on an object-valued row.`);
    return SCALAR_OPS.has(f.operator) && Array.isArray(f.value) && f.value.length === 1
      ? { ...f, value: f.value[0] }
      : f;
  }
  const key = f.on ?? f.field ?? f.id;
  const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s_-]+/g, '');
  const row = rows.find((r) => r.id === key || r.value === key || r.label === key || norm(r.label) === norm(key) || norm(r.value) === norm(key));
  if (!row) {
    // No STATIC row matched. The drawer may still offer this row PER ACCOUNT FIELD — contact_changed
    // on a custom field is a row that exists only once the field does, which is why the engine could
    // not express it at all (F5-26). Instantiate from the catalog's row template.
    const instantiated = instantiateRowTemplate(f, key, extra);
    if (instantiated) return instantiated;
    // Unknown row — passthrough whatever was given, but never silently. GHL stores a filter it does
    // not understand with the same 200 as one it does, and the trigger then matches on nothing (or
    // everything). The model is the only place the difference is visible, so it is said here. With
    // no model for this trigger type there is nothing to compare against, and that is said too.
    const triggerType = extra?.meta?.type ?? extra?.meta?.id ?? '?';
    // SECOND ROW SOURCE. The recovered drawer model omits dependent rows the drawer only adds once a
    // parent is chosen (pipeline stage, lesson, category) — 9 of 35 UI-stored conditions miss it. A
    // UI-written trigger of this type was SEEN to store this field, so its title/type/id are filled
    // from that observation. The authored operator always wins; one is supplied only when exactly one
    // was ever observed, and that is said.
    const depRows = DEPENDENT_TRIGGER_ROWS[triggerType] ?? [];
    const byTitle = depRows.filter((r) => norm(r.title) === norm(key));
    const dep = depRows.find((r) => r.field === key) ?? (byTitle.length === 1 ? byTitle[0] : undefined);
    if (!dep && byTitle.length > 1)
      throw new IRError('TRIGGER_FILTER_AMBIGUOUS',
        `trigger filter '${key}' on '${triggerType}' names ${byTitle.length} rows (${byTitle.map((r) => r.field).join(', ')}); the drawer offers one per Source. Author the field id.`);
    if (dep) {
      const menu = dep.operators ?? [dep.operator];
      if (f.operator && !menu.includes(f.operator))
        throw new IRError('FILTER_OPERATOR',
          `trigger filter '${dep.title}' on '${triggerType}' is stored by the drawer with operator ${menu.map((o) => `'${o}'`).join(' or ')} only, not '${f.operator}'.`);
      if (!f.operator && !dep.operator && menu.length > 1)
        extra?.ctx?.warn?.(`🔴 TRIGGER_FILTER_NO_OPERATOR: filter '${dep.title}' on '${triggerType}' names no operator and the drawer offers ${menu.map((o) => `'${o}'`).join(', ')} with no default — the drawer would show "Select operator". It is sent without one.`);
      const { on: _on, ...rest } = f;
      return { ...rest, field: dep.field, ...((f.operator ?? dep.operator) ? { operator: f.operator ?? dep.operator } : {}), title: f.title ?? dep.title, type: f.type ?? dep.type };
    }
    const seen = (OBSERVED_TRIGGER_FILTERS[triggerType] ?? []).find((r) => r.field === key || r.id === key || norm(r.title) === norm(key));
    if (seen) {
      const operator = f.operator ?? (seen.operators.length === 1 ? seen.operators[0] : undefined);
      if (!f.operator)
        extra?.ctx?.warn?.(operator
          ? `TRIGGER_FILTER_OPERATOR_FILLED: filter '${key}' on '${triggerType}' named no operator; '${operator}' is the only one a UI-built trigger was seen to store, so it is used.`
          : `🔴 TRIGGER_FILTER_NO_OPERATOR: filter '${key}' on '${triggerType}' names no operator and more than one was observed (${seen.operators.join(', ')}). It is sent without one.`);
      const { on: _on, ...rest } = f;
      return { ...rest, field: seen.field, ...(operator ? { operator } : {}), title: f.title ?? seen.title, type: f.type ?? seen.type, ...(seen.id ? { id: f.id ?? seen.id } : {}) };
    }
    // THIRD ROW SOURCE: a GHL first-party (INTERNAL) marketplace trigger has no bundle-recovered rows — its drawer
    // is built from the live asset's `filters`, which the rulebook ships as `schemaFilters`
    // ({field, title, fieldType, …}). The builder stores such a row as {field, operator, value, title, id: field,
    // type: fieldType} (MarketplaceFilter.ts:718-723, TriggerFilter.ts:137-145,188-190). The operator is left to
    // the marketplace block below, which reads the LIVE asset (the rulebook drops useArrayToArrayComparison, so a
    // multiselect's comparison mode is known only there). A field the trigger does not declare is refused
    // loudly instead of stored unchecked (live 2026-09-29: business_created drew TRIGGER_FILTER_UNCHECKED).
    const meta = extra?.meta;
    const schema = meta?.workflowsTriggerType === 'INTERNAL' && Array.isArray(meta?.schemaFilters) ? meta.schemaFilters : [];
    if (schema.length && !rows.length) {
      const s = schema.find((r) => r.field === key || norm(r.field) === norm(key) || norm(r.title) === norm(key));
      if (!s) {
        extra?.ctx?.warn?.(`🔴 TRIGGER_FILTER_UNKNOWN: filter '${key}' (operator '${f.operator ?? 'none'}') is not a filter the `
          + `'${triggerType}' drawer offers — it is sent AS AUTHORED and GHL stores it without complaint. Filters this trigger `
          + `offers: ${schema.map((r) => `${r.field} (${r.title}, ${r.fieldType})`).join(', ')}.`);
        return f;
      }
      if (/^multiselect/.test(String(s.fieldType)) && !extra?.ctx?.marketplace?.get?.(triggerType, 'trigger'))
        extra?.ctx?.warn?.(`TRIGGER_FILTER_ARRAY_MODE_UNKNOWN: filter '${s.field}' on '${triggerType}' is a multiselect, and `
          + `without the live asset read the engine cannot tell whether the drawer compares it array-to-array `
          + `(contains-any) or by member (is-any-of). Author the trigger with marketplace:true so the asset is read.`);
      const { on: _on, ...rest } = f;
      return { ...rest, field: s.field, title: f.title ?? s.title, id: f.id ?? s.field, type: f.type ?? s.fieldType };
    }
    if (rows.length > 0 || (OBSERVED_TRIGGER_FILTERS[triggerType] ?? []).length > 0)
      extra?.ctx?.warn?.(`🔴 TRIGGER_FILTER_UNKNOWN: filter '${key}' (operator '${f.operator ?? 'none'}') is not a row the `
        + `'${triggerType}' drawer offers — it is sent AS AUTHORED, with no title/type, and GHL accepts a filter it does not `
        + `understand without complaint. Rows this trigger offers: ${[...new Set([...rows.map((r) => `${r.value ?? r.id} (${r.label})`), ...(OBSERVED_TRIGGER_FILTERS[triggerType] ?? []).map((r) => `${r.field} (${r.title})`)])].join(', ')}. `
        + `describe_step_type has the operators.`);
    else
      extra?.ctx?.warn?.(`TRIGGER_FILTER_UNCHECKED: filter '${key}' on '${triggerType}' could not be checked — no filter model `
        + `is recorded for this trigger type. It is sent as authored; read the trigger back before relying on it.`);
    return f;
  }
  const type = f.type ?? row.type ?? 'select';
  // TAKE THE DEFAULT OR REQUIRE A MENU MEMBER, NEVER INVENT. Where the drawer offers a menu and no
  // default, it forces the author to pick; the engine used to invent one from the row's TYPE, which
  // produced an operator the menu never contained — saves clean, never matches (F5-25).
  const menu = Array.isArray(row.operatorMenu) && row.operatorMenu.length ? row.operatorMenu : null;
  let operator = f.operator ?? (row.defaultOperator ?? undefined) ?? row.operator;
  if (operator === undefined || operator === null) {
    if (menu) {
      throw new IRError('FILTER_OPERATOR_REQUIRED',
        `trigger filter '${row.value}' has NO default operator — the drawer forces a pick from `
        + `[${menu.join(', ')}]. Author one. An invented operator saves clean and never matches.`);
    }
    operator = defaultOp(type);
  }
  if (menu && typeof operator === 'string' && !menu.includes(operator)) {
    throw new IRError('FILTER_OPERATOR',
      `trigger filter '${row.value}' operator '${operator}' is not in the drawer's menu for this row `
      + `[${menu.join(', ')}] — an off-menu operator saves clean and never matches.`);
  }
  // WIRE-SHAPE GUARD: a condition row's type/operator are STRINGS on the wire. An object here is
  // an unresolved catalog artefact (an enum the extractor could not resolve), and GHL answers 500
  // to the trigger POST — the whole build reported ok with every trigger failed (F5-16). Refuse at
  // compile with the fix named, instead of shipping a workflow with no working trigger.
  if (typeof type !== 'string' || typeof operator !== 'string') {
    const which = typeof type !== 'string' ? `type (${JSON.stringify(type)})` : `operator (${JSON.stringify(operator)})`;
    throw new IRError('FILTER_SHAPE',
      `trigger filter '${row.value}' resolved to a non-string ${which} — an unresolved catalog artefact. GHL returns `
      + `500 on an object-valued row. Fix the catalog row (TRIGGER_CORRECTIONS in required-fields.mjs, or regenerate `
      + `with the enum resolved) rather than authoring around it.`);
  }
  // payment_received's Global product row: the drawer's menu is Is / Is not = 'is-in-array' / 'is-not-in-array' (utils/conditions.ts
  // array_to_string), and the value is ONE product id, a string. Stored with '==' the drawer shows "Select operator"; stored with a
  // one-element ARRAY it shows the operator and an empty value (both read on a tool-built draft, live-W29-f-render-payment_received.json,
  // live-W29-f-render-payprod-*.json).
  const PRODUCT_ROW = row.value === 'payment.global_product_ids';
  if (PRODUCT_ROW) {
    if (!f.operator) operator = 'is-in-array';
    else if (!['is-in-array', 'is-not-in-array'].includes(operator))
      throw new IRError('FILTER_OPERATOR', `trigger filter 'payment.global_product_ids' operator '${operator}' is not in the drawer's menu [is-in-array, is-not-in-array] — the drawer would show "Select operator".`);
  }
  let value = f.value;
  // an array value with a scalar-equality operator means "one of" — upgrade to is-any-of
  // (e.g. form.id, whose recovered row has no operator and defaults to '==')
  if (Array.isArray(value) && operator === '==') operator = 'is-any-of';
  if (ARRAY_OPS.has(operator) && !Array.isArray(value) && !PRODUCT_ROW) value = [value];
  if (PRODUCT_ROW && Array.isArray(value)) {
    if (value.length > 1) throw new IRError('FILTER_VALUE', "trigger filter 'payment.global_product_ids' takes ONE product; use one trigger per product");
    value = value[0];
  }
  // Unwrap a convenience-authored ['tag'] back to the scalar the dispatcher requires.
  if (SCALAR_OPS.has(operator) && Array.isArray(value)) {
    if (value.length > 1) {
      throw new IRError('FILTER_VALUE',
        `trigger filter '${row.value}' (${operator}) takes a single tag, got ${value.length}; use one filter row per tag`);
    }
    value = value[0];
  }
  // A select row whose options are a fixed LIST stores the option's VALUE, not its label: the drawer shows "Success" and stores
  // 'succeeded', "Website" and stores 'website'. A label written to the wire matches nothing, and GHL accepts it (drawer walk +
  // catalog, payment_received). Map a label (case/space-insensitive) to its value; warn on anything that is neither.
  if (row.optionsSource === 'literal' && Array.isArray(row.options) && row.options.length && value !== undefined && value !== null && value !== '') {
    const normOpt = (x) => String(x ?? '').toLowerCase().replace(/[\s_-]+/g, '');
    const one = (v) => {
      if (typeof v !== 'string' || /\{\{/.test(v)) return v;
      const exact = row.options.find((o) => o.value === v);
      if (exact) return v;
      const byLabel = row.options.find((o) => normOpt(o.label) === normOpt(v) || normOpt(o.value) === normOpt(v));
      // An option value must be what the drawer stores — a string or a number. An object here is an enum the catalogue
      // never resolved, and writing it stores garbage the trigger never matches (bl-481).
      if (byLabel && byLabel.value !== null && typeof byLabel.value === 'object') {
        throw new IRError('FILTER_VALUE_UNRESOLVED', `trigger filter '${row.value}' option "${byLabel.label}" has no usable value in the catalogue `
          + `(${JSON.stringify(byLabel.value)}). Write the stored value itself, or fix the catalogue correction in required-fields.mjs.`);
      }
      if (byLabel) return byLabel.value;
      extra?.ctx?.warn?.(`TRIGGER_FILTER_VALUE_UNKNOWN: filter '${row.value}' value '${v}' is not one of the row's options `
        + `(${row.options.map((o) => `${o.value} = "${o.label}"`).join(', ')}) — it is stored as written and will match nothing.`);
      return v;
    };
    value = Array.isArray(value) ? value.map(one) : one(value);
  }
  // GHL stores tags in lower case and the drawer's tag picker lists them that way: a row written 'VIP' shows "Select a tag" in the
  // drawer (read on a tool-built draft, live-W29-f-render-contact_tag.json vs live-W29-f-render-taglower.json). Lower-case it.
  if (['contact.tags', 'tagsAdded', 'tagsRemoved'].includes(row.value)) {
    const low = (v) => (typeof v === 'string' && !/\{\{/.test(v) ? v.toLowerCase() : v);
    value = Array.isArray(value) ? value.map(low) : low(value);
  }
  const cond = { field: row.value, operator, value, title: f.title ?? row.label, type };
  if (row.id) cond.id = row.id;
  // FIDELITY, not correctness (Task 9, workflow save-correctness) — a live per-trigger PUT
  // capture of conv_ai_autonomous_trigger's condition rows (2026-08-27) shows two quirks the
  // generic row model above doesn't reproduce: customTriggerPriority's value is a NUMBER, and
  // customTriggerDescription's condition carries its text in BOTH `value` and `title` (the
  // generic model leaves title as the row's blank label). Neither was required for the write
  // to apply — proved live sending the plain-string/blank-title shape and reading it back
  // unchanged — so this is matching the builder byte-for-byte, not fixing a write that didn't
  // work. Only applies to the row-expansion path; a hand-authored complete filter row
  // (field+operator+title+type, handled above) is passed through untouched either way.
  if (cond.field === 'customTriggerPriority' && cond.value !== undefined && cond.value !== null && cond.value !== '') {
    const n = Number(cond.value);
    if (!Number.isNaN(n)) cond.value = n;
  }
  if (cond.field === 'customTriggerDescription') cond.title = String(cond.value ?? '');
  // birthday_reminder's Month is / Day is: the drawer stores the month as a NUMBER, its 0-based index (January = 0, May = 4), and the
  // day as a NUMBER. A month NAME or a day STRING matches nothing and the drawer shows "Select" (picked May and 16 in the drawer,
  // saved with writes blocked: live-W33-pick-birthday_reminder-Month_Day.json; rendered a name-authored draft: live-W33-render-build-h.json).
  // Authors write the month as a name or as the calendar number 1-12.
  if (cond.field === 'contact.birthMonth' && cond.value !== undefined && cond.value !== null && cond.value !== '') {
    const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
    const raw = typeof cond.value === 'string' ? cond.value.trim().toLowerCase() : cond.value;
    let idx = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) - 1 : typeof raw === 'number' ? raw - 1 : MONTHS.findIndex((m) => m === raw || m.slice(0, 3) === raw);
    if (!Number.isInteger(idx) || idx < 0 || idx > 11)
      throw new IRError('FILTER_VALUE', `trigger filter 'contact.birthMonth' takes a month name or the calendar number 1-12, got ${JSON.stringify(f.value)}. The drawer stores the 0-based index (January = 0).`);
    cond.value = idx;
  }
  if (cond.field === 'contact.birthDay' && cond.value !== undefined && cond.value !== null && cond.value !== '') {
    const d = Number(cond.value);
    if (!Number.isInteger(d) || d < 1 || d > 31)
      throw new IRError('FILTER_VALUE', `trigger filter 'contact.birthDay' takes a day number 1-31, got ${JSON.stringify(f.value)}.`);
    cond.value = d;
  }
  return cond;
}

// Mirrors the builder's own isGotoTriggerType(): the registry entry's isGotoTrigger flag.
// Falls back to the one known member so an older catalog still behaves.
function isGotoTriggerType(type, ctx) {
  const meta = ctx?.catalog?.trigger?.(type);
  if (meta && 'isGotoTrigger' in meta) return Boolean(meta.isGotoTrigger);
  return type === 'conv_ai_autonomous_trigger';
}

// custom_date_reminder needs TWO things, and an API write that sent only the first was silently
// dropped by the server (F5-08, settled 2026-08-29 by picking the field in the drawer and reading
// the result back):
//   1. `custom_date_reminder_config` — the schedule block. NOTE `runHour` is a STRING and an empty
//      `timezone` means "the account's".
//   2. a `conditions` ROW the validator actually reads. "Custom Date Field is required" was about
//      THIS, not about the config; a config with no matching row is discarded on save.
// Plus a root `match_year`. The engine takes one lean {field, runHour, offsetDays, matchYear} and
// emits all three, resolving the field by name/key/id against the account's own custom fields.
function customDateReminderParts(t, ctx) {
  const a = t.config ?? t.attributes ?? {};
  const wanted = a.field ?? a.customDateFieldId ?? a.fieldId;
  if (wanted === undefined || wanted === null || wanted === '') {
    throw new IRError('MISSING_FIELD',
      `custom_date_reminder '${t.name ?? t.ref}' needs the contact DATE field to watch — author `
      + `{ field: "<name | fieldKey | id>", runHour, offsetDays }. Without it GHL refuses the publish `
      + 'with "Custom Date Field is required".');
  }
  const norm = (x) => String(x ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  const fields = Array.isArray(ctx?.customFields) ? ctx.customFields : [];
  const hit = fields.find((f) => (f.model ?? 'contact') === 'contact'
    && (f.id === wanted || f.fieldKey === wanted
      || norm(f.name) === norm(wanted)
      || norm(String(f.fieldKey ?? '').split('.').pop()) === norm(wanted)));
  if (!hit && !/^[A-Za-z0-9_-]{16,}$/.test(String(wanted))) {
    throw new IRError('UNRESOLVED_NAME',
      `custom_date_reminder '${t.name ?? t.ref}' names date field '${wanted}', which is not one of this `
      + `account's ${fields.length} custom fields. A name written to the wire watches nothing.`);
  }
  const fieldId = hit?.id ?? wanted;
  const matchYear = a.matchYear ?? true;
  const hourSaid = reminderHourWarning(t.name ?? t.ref, a.runHour ?? 8);
  if (hourSaid) ctx?.warn?.(hourSaid);
  return {
    config: {
      recordType: a.recordType ?? 'contact',
      customDateFieldId: fieldId,
      customDateFieldType: hit?.dataType ?? a.customDateFieldType ?? 'DATE',
      matchYear,
      offsetDays: a.offsetDays ?? 0,
      // a STRING on the wire, not a number
      runHour: String(a.runHour ?? 8),
      // empty means "the account's timezone"
      timezone: a.timezone ?? '',
      last_run: '',
    },
    matchYear,
    condition: {
      operator: 'custom-field-eq',
      field: 'contact.customFields',
      value: fieldId,
      title: a.title ?? 'Contact date field',
      type: 'select',
      id: 'custom-field',
    },
  };
}

// opts.objectKey: the workflow's customObjectType. The builder stamps it on EVERY trigger of an object-based workflow
// (TriggerMain.ts:935-937) and the stored trigger keeps it; one created without it stores objectKey null (bl-311,
// live 2026-09-29: knowledge sniffs/workflows-wave1-2026-09-25/live-R7-4-pets-trigger-readback.json).
// opts.storedRows: the rows are the stored ones that an edit of something else sends back, so a wrong time in them is told, not refused.
export function buildTrigger(t, ctx, wid, refMap, { objectKey = null, storedRows = false } = {}) {
  const meta = ctx.catalog.trigger(t.type);
  const old = oldStart(t);
  if (old) ctx?.warn?.(old);
  else if (!meta && t.marketplace !== true && t.masterType === undefined) {
    ctx?.warn?.(`TRIGGER_UNKNOWN: '${t.name ?? t.type}' has the type '${t.type}', which this tool does not know. It is stored as masterType 'highlevel'. HighLevel's own newer starts are 'internal', and with the wrong word a start `
      + "can stay silent. If HighLevel lists it as INTERNAL (GET /workflows-marketplace/location/{locationId}/assets), give masterType:'internal'; for a start of an app give marketplace:true.");
  }
  if (t.type === 'relation_created') {
    ctx?.warn?.(`LINK_STARTS_TWICE: '${t.name ?? t.type}' starts the workflow twice for one link, once for each side (live 2026-12-30, seen for a record of an own object and a person). A step that sends a message could send it twice: let only one side go on, or do only what may happen twice.`);
  }
  const rows = meta?.filterRows ?? [];
  let conditions = (t.filters ?? []).map((f) => expandFilter(f, rows, { ctx, meta }));
  if (t.type === 'scheduler_trigger') checkScheduleTimes(conditions, t.name ?? t.ref ?? t.type, { stored: storedRows, warn: ctx?.warn });
  // A dependent row exists in the drawer only under its parent row, so a trigger carrying one without
  // the parent is one the builder cannot produce (and the stage id means nothing without its pipeline).
  for (const dep of DEPENDENT_TRIGGER_ROWS[t.type] ?? []) {
    if (!dep.requires || !conditions.some((c) => c?.field === dep.field)) continue;
    const parent = conditions.find((c) => c?.field === dep.requires);
    if (!parent)
      throw new IRError('TRIGGER_FILTER_PARENT',
        `trigger '${t.name ?? t.type}' (${t.type}) has a '${dep.title}' row but no '${dep.requires}' row — the drawer offers `
        + `'${dep.title}' only after that row is chosen. Add { field: '${dep.requires}', value: '${dep.requiresValue ?? '<pipeline id>'}' }.`);
    // payment_received: the row exists only under ONE Source value (a Funnel sub-source is not offered under Invoice).
    if (dep.requiresValue && String(parent.value) !== dep.requiresValue)
      throw new IRError('TRIGGER_FILTER_PARENT',
        `trigger '${t.name ?? t.type}' (${t.type}) has '${dep.field}' but '${dep.requires}' is '${parent.value}', not '${dep.requiresValue}' — `
        + `the drawer offers that row only while ${dep.requires} is '${dep.requiresValue}'.`);
  }
  // TRIGGER SEEDS — rows the UI adds to this trigger type by itself (TriggerMain.addMandatoryFilters,
  // on creation AND load). Only corpus-CONFIRMED rows are seeded (appointment.eventType == 'normal'
  // is present and FIRST on 95% of stored appointment triggers), with the exact stored shape.
  // Authored filters on the same field win. Hatch: ctx.skipTriggerSeeds. The stored rows of an old start stay as they are:
  // an edit of something else must not put a filter in front of them.
  if (ctx?.skipTriggerSeeds !== true && !storedRows) {
    const seedRows = (ctx?.catalog?.trigger?.(t.type)?.seededFilters?.rows ?? []).filter((r) => r.verdict === 'seed-confirmed' && r.seedRow?.field);
    for (const r of seedRows.reverse()) {
      if (conditions.some((c) => c?.field === r.seedRow.field)) continue;
      const { field, operator, type, title, value } = r.seedRow;
      conditions.unshift({ operator, field, ...(value !== null && value !== undefined ? { value } : {}), ...(title ? { title } : {}), ...(type ? { type } : {}) });
      if (field === 'appointment.eventType') {
        ctx?.warn?.(`EVENT_TYPE_NORMAL: '${t.name ?? t.type}' names no event type, so it got the filter Event type = "normal", as HighLevel's builder sets it. The builder names the three choices Normal, Recurring and Any. We read Normal as: a visit that repeats does not start it. Nobody has tested that. `
          + "For every visit add the filter { field: 'appointment.eventType', operator: '==', value: 'any' }, for repeating ones only the value 'recurring'.");
      }
    }
  }
  let marketplaceFields = {};
  let marketplaceMasterType = 'marketplace';
  if (t.marketplace !== true && t.integrationAccountId !== undefined) integrationAccountFor(t, null, 'trigger', ctx);
  if (t.marketplace === true) {
    // A marketplace TRIGGER is always a trigger key — never an action key.
    const entry = marketplaceEntry({ type: t.type, ref: t.name ?? t.type }, ctx, 'trigger');
    marketplaceFields = { version: entry.version, templateId: entry.templateId };
    // masterType, by the builder's own rule (TriggerMain.setTrigger): an asset GHL LABELS
    // (workflowsTriggerType — INTERNAL or INTEGRATION_AI) is 'internal'; only an unlabelled
    // third-party app's trigger is 'marketplace'. Emitting 'marketplace' for all of them made GHL's
    // validator refuse every first-party trigger: "Master Type has an invalid value". UI-built
    // evidence agrees — 16 stored triggers carry 'internal', none of 710 carries 'marketplace'.
    marketplaceMasterType = entry.publisher ? 'internal' : 'marketplace';
    // ...and the builder then copies the asset's label onto the trigger (TriggerMain.ts:930-931:
    // masterType 'internal' → workflowsTriggerType = the asset's). Without it the stored trigger lacked the
    // field a builder-made one carries (bl-311; it still fired: live-R7-1-builder-company-capture.json vs
    // live-R7-2-company-runtime.json).
    if (entry.publisher) marketplaceFields.workflowsTriggerType = entry.publisher;
    Object.assign(marketplaceFields, integrationAccountFor(t, entry.publisher, 'trigger', ctx));
    // A marketplace condition addresses the event payload by dotted path, and the stored
    // shape carries `id` and `field` as the SAME string. It also carries the filter's TYPE and
    // TITLE, and its operator defaults per type exactly as the drawer pre-selects one — the row
    // is otherwise emitted with no operator at all, which saves clean and never matches.
    const table = ctx?.catalog?.marketplaceFilterOperators ?? null;
    conditions = conditions.map((c) => {
      const model = table ? marketplaceOperatorModel(entry, c.field, table) : null;
      const ftype = model?.ftype ?? marketplaceFilterType(entry, c.field);
      // An asset filter carries `title` (the builder's row title: MarketplaceFilter.ts:718-723); a customVar
      // carries `name`. Reading only `.name` stored every first-party trigger row without its title (wave25).
      const assetFilter = entry?.filters?.find((x) => x.field === c.field || x.reference === c.field);
      const title = c.title ?? assetFilter?.title ?? assetFilter?.name
        ?? entry?.customVars?.find((v) => v.reference === c.field)?.name;
      return {
        ...c,
        id: c.id ?? c.field,
        ...(c.type ? {} : { type: ftype }),
        ...(title ? { title } : {}),
        ...(c.operator ? { operator: model ? migrateLegacyMarketplaceOperator(c.operator, model) : c.operator } : (model?.def ? { operator: model.def } : {})),
      };
    });
  }
  // call_status matches dispositions BY NAME, so a name that does not exist in
  // Settings -> Phone -> Call dispositions can never match — the trigger simply never fires and
  // nothing reports it. WARN rather than throw: the fetched list may be stale or absent.
  if (t.type === 'call_status' && Array.isArray(ctx?.callDispositions) && ctx.callDispositions.length) {
    const known = new Set(ctx.callDispositions.map((d) => String(d.name ?? '').toLowerCase()));
    for (const c of conditions) {
      if (c?.field !== 'custom_disposition') continue;
      for (const v of [].concat(c.value ?? [])) {
        if (typeof v !== 'string' || !v || known.has(v.toLowerCase())) continue;
        ctx?.warn?.(`TRIGGER_DISPOSITION_UNKNOWN: '${t.name ?? t.type}' matches disposition '${v}', which is `
          + `not one of this account's ${ctx.callDispositions.length} dispositions `
          + `(${ctx.callDispositions.map((d) => d.name).slice(0, 8).join(', ')}) — the trigger will never fire on it.`);
      }
    }
  }

  // trigger SHAPE rules from the catalog's filterChecks (extract-trigger-validators):
  // scheduler needs an interval, IVR needs a phone number — the IVR one is also BLOCKED by the
  // backend at save (beDedupeAssetType), so surfacing it here saves a doomed round-trip.
  for (const r of (meta?.filterChecks?.shapeRules ?? [])) {
    const row = conditions.find((c) => c.field === r.field);
    const empty = !row || row.value == null || row.value === '' || (Array.isArray(row.value) && !row.value.length);
    // quote the builder's own wording when the catalog carries it (i18n, from the compiled chunk)
    const ghlText = r.i18n && ctx?.catalog?.i18n?.[r.i18n] ? ` — GHL: "${ctx.catalog.i18n[r.i18n]}"` : '';
    if (empty) ctx?.warn?.(`TRIGGER_FILTER: '${t.name ?? t.type}' (${t.type}) — GHL requires filter '${r.field}'${r.beDedupeAssetType ? ' (the SERVER blocks the save without it)' : ''}${ghlText}`);
  }
  // OBJECT-BASED WORKFLOW (custom_object_created / custom_object_changed): a row's field is the object's FULL field key,
  // `custom_objects.<object>.<field>`. Authored as the bare label ("Name") it is stored as-is and the drawer shows the row as "Select"
  // with no field (read on an own object-mode draft, live-W31-g-custom_object-render-*.json); the full key renders. A bare name is
  // prefixed with the workflow's object key: lower-case, spaces to underscores — the shape GHL gives a field key — and SAID, because a
  // field whose key was edited away from its label would not match.
  if (typeof objectKey === 'string' && objectKey.startsWith('custom_objects.')) {
    conditions = conditions.map((c) => {
      if (!c || typeof c.field !== 'string' || c.field.startsWith('custom_objects.') || /^(contact|opportunity|business)\./.test(c.field)) return c;
      const slug = c.field.trim().toLowerCase().replace(/[\s-]+/g, '_');
      ctx?.warn?.(`TRIGGER_FILTER_OBJECT_FIELD: filter '${c.field}' on '${t.type}' is not a full field key — the drawer shows such a row as "Select" with no field. `
        + `Written as '${objectKey}.${slug}' (assumed from the label; author the full key '${objectKey}.<fieldKey>' if the field's key differs).`);
      return { ...c, field: `${objectKey}.${slug}` };
    });
  }
  // VALUE-LESS ROWS. The API stores a filter row with no value and reports success, but the builder refuses to SAVE a trigger
  // carrying one (TriggerMain.hasErrors -> checkForEmptyFilter, TriggerMain.ts:306-334): the Save trigger button stays blocked
  // until a value is chosen, so a person who opens the trigger later cannot re-save it (the block is read from source; the drawer's
  // "Select operator" / empty value for such a row is measured live, live-W29-f-render-payment-BEFORE-noop.json). Exempt exactly as the builder does:
  // operator 'has-changed', 'has_value', 'has_no_value', the two Facebook page/form fields, and a value of false or 0.
  for (const c of conditions) {
    if (!c || c.operator === 'has-changed' || c.operator === 'has_value' || c.operator === 'has_no_value'
      || c.field === 'facebook.pageId' || c.field === 'facebook.formId') continue;
    const emptyList = Array.isArray(c.value) && !c.value.length;
    const noValue = (!c.value || emptyList) && c.value !== false && c.value !== 0;
    if (noValue || !c.field || !c.operator) {
      ctx?.warn?.(`TRIGGER_FILTER_EMPTY_VALUE: '${t.name ?? t.type}' (${t.type}) row '${c?.title ?? c?.field ?? '?'}' `
        + `${!c.field ? 'has no field' : !c.operator ? 'has no operator' : `(${c.operator}) has no value`} — the API stores it, but the drawer then shows `
        + 'the row as "Select operator" or with an empty value, and the builder refuses to save the trigger until every row has a value (TriggerMain.hasErrors), so it cannot be edited and re-saved in the UI. '
        + "Give the row a value, or use 'has-changed' where the trigger offers it.");
    }
  }
  // opportunity_status_changed needs a "Moved from status" or "Moved to status" row. The builder
  // checks it client-side (TriggerMain.checkRequiredOpportunityStatusChanged, by filter id) and the
  // SERVER refuses the PUBLISH without it: MISSING_REQUIRED_TRIGGER_FIELDS "Opportunity Status is
  // required" (live 2026-09-25, sniffs/workflows-wave1-2026-09-25/live-C-opportunity.json). The draft
  // saves clean, so without this the build reports success on a workflow that can never go live.
  if (t.type === 'opportunity_status_changed'
    && !conditions.some((c) => ['moved-from-status', 'moved-to-status'].includes(c?.id)
      || ['opportunity.status', 'opportunity.oldStatus'].includes(c?.field)))
    throw new IRError('TRIGGER_REQUIRED_FILTER',
      `trigger '${t.name ?? t.type}' (opportunity_status_changed) has no status row — GHL refuses to publish it `
      + `("Opportunity Status is required"). Add { field: 'opportunity.status', value: '<open|won|lost|abandoned>' } `
      + `(Moved to status) and/or { field: 'opportunity.oldStatus', value: ... } (Moved from status).`);
  // FLOW-BOT BINDING — a FLOW_BUILDER_BOT's flow binds to its agent through a CONDITION ROW,
  // not through a top-level key.
  //
  // LIVE-PROVEN 2026-08-26 on the designated test account. The engine previously emitted
  // `convTriggerBotId` at the top level (added 2026-07-15 as a "fix" for a binding that was
  // being dropped). It never worked: a workflow built WITH convTriggerBotId:'<agent>' reads
  // back with conditions:[] and NO convTriggerBotId key at all -- GHL discards the key outright
  // rather than storing it verbatim. Every flow workflow the engine built was therefore
  // UNBOUND, while build reported verify.pass:1 and zero warnings.
  //
  // GHL's own client stores (capture 2026-04-20, catalog/trigger-examples/conv_ai_trigger.json):
  //   conditions: [{ operator: '==', field: 'botId', value: <AGENT_ID>, title: '', type: 'input' }]
  //
  // convTriggerBotId IS real -- but only as the BUILDER URL's query parameter
  // (?triggerType=conv_ai_trigger&convTriggerBotId=<id>), never as a stored field. Reading a
  // URL and writing it to the document is the same mistake that put `reactivate`,
  // `transfer_bot.prompt` and `continue.prompt` on this surface before they were corrected.
  if (t.convTriggerBotId && !conditions.some((c) => c?.field === 'botId')) {
    conditions = [...conditions,
      { operator: '==', field: 'botId', value: t.convTriggerBotId, title: '', type: 'input' }];
  }
  if (t.type === 'conv_ai_trigger' && !conditions.some((c) => c?.field === 'botId')) {
    ctx?.warn?.(`FLOW_BINDING: '${t.name ?? t.type}' (conv_ai_trigger) has no botId condition — `
      + 'the flow will NOT be bound to any agent and the bot will never enter it. '
      + 'Pass convTriggerBotId on the trigger with the FLOW_BUILDER_BOT\'s agent id.');
  }
  // GOTO TRIGGERS — `conv_ai_autonomous_trigger` ("Custom trigger" in the UI) is not an entry
  // trigger: its registry entry carries isGotoTrigger:true and it JUMPS the contact to a step,
  // named by `targetActionId`. Authors name the step by REF, exactly as `goto` does, and the ref
  // is resolved here against the same refMap the graph filled — buildTrigger runs after the
  // graph is flattened, so every ref is already seated.
  //
  // A literal `targetActionId` is also accepted, for the edit path where the caller holds a real
  // step id from an exported workflow rather than an IR ref.
  let targetActionId = t.targetActionId;
  if (t.target) {
    targetActionId = refMap?.get(t.target);
    if (!targetActionId) {
      throw new IRError('REF_DANGLING',
        `REF_DANGLING: trigger '${t.name ?? t.type}' targets ref '${t.target}', which does not `
        + 'exist in this IR. A goto trigger with no targetActionId saves and has nowhere to send '
        + 'the contact. Point `target` at a real node ref.');
    }
  }
  if (targetActionId && !isGotoTriggerType(t.type, ctx)) {
    ctx?.warn?.(`TRIGGER_TARGET: '${t.name ?? t.type}' (${t.type}) is not a goto trigger, so `
      + 'targetActionId will be stored and ignored. Only conv_ai_autonomous_trigger jumps.');
  }
  if (!targetActionId && isGotoTriggerType(t.type, ctx)) {
    ctx?.warn?.(`TRIGGER_TARGET: '${t.name ?? t.type}' is a goto trigger with NO target — the `
      + 'builder flags it as an incomplete trigger. Pass `target: "<step ref>"`.');
  }
  if (targetActionId && isGotoTriggerType(t.type, ctx)) {
    ctx?.warn?.(`GOTO_TRIGGER_RACE: '${t.name ?? t.type}' re-enters the flow at a step via `
      + 'targetActionId, and a run created this way can be KILLED by a SIBLING custom trigger. '
      + 'Measured 2026-08-27 over eleven reproductions: a remove_from_workflow with NO add '
      + '~15-18s after a successful jump strands the contact mid-conversation — 0/11 replies '
      + 'with priorities wrong, 5/5 once the trigger you always want to win (booking) held TOP '
      + 'priority, strictly above every sibling. The mechanism (break-out authority follows '
      + 'priority; matching runs against the WHOLE conversation; a non-atomic remove+add whose '
      + 'add is deduped) is an inferred model that fits every observation, not a measurement. '
      + 'Keep siblings at LOW sensitivity with latest-message-scoped descriptions. '
      + 'Distinct from a genuine second inbound message mid-run, which restarts the flow '
      + 'BENIGNLY — the restarted run reads the whole conversation and answers everything so '
      + 'far. GHL\'s own pattern avoids the jump entirely: land every trigger at the flow HEAD '
      + 'and route on trigger identity with a head if_else ({conditionType:"trigger", '
      + 'conditionSubType:"trigger", conditionValue:"<trigger id>"} — conditionSubType is '
      + 'mandatory).');
  }
  // custom_date_reminder: the config block AND the conditions row the validator reads.
  let cdr = null;
  if (t.type === 'custom_date_reminder') {
    cdr = customDateReminderParts(t, ctx);
    if (!conditions.some((c) => c?.id === 'custom-field')) conditions = [...conditions, cdr.condition];
  }

  return {
    // `status` ("draft"|"published") is the ACTIVATION FIELD — measured 2026-08-28 (throwaway
    // workflows on the designated test sub-account): a trigger's `active` flag is a READ-ONLY
    // PROJECTION of this field (`active === (status !== "draft")`), not something any write
    // controls directly. Hardcoding `status:'draft'` is correct ONLY here, on the fresh-
    // workflow BUILD path: compile() always creates a new workflow in draft (see orchestrate.mjs),
    // and its triggers must stay inactive until the workflow itself is published — draft-first
    // is a deliberate product policy, not just a side effect of this field. The EDIT path
    // (edit-driver.mjs's planTriggerOps: addTrigger/duplicateTrigger/modifyTrigger) calls this
    // same function but must NOT inherit this hardcoded value unexamined — an already-published
    // target workflow needs `status:'published'` instead, or a fresh trigger lands dead with
    // nothing that will ever activate it. See planTriggerOps's mechanism note for the full
    // history of what this field's absence caused (the modifyTrigger deactivation bug) and how
    // each edit-path caller decides `status` for itself.
    status: 'draft', workflowId: wid, schedule_config: {},
    ...(targetActionId ? { targetActionId } : {}),
    ...(cdr ? { custom_date_reminder_config: cdr.config, match_year: cdr.matchYear } : {}),
    conditions,
    type: t.type,
    masterType: t.marketplace === true ? marketplaceMasterType : (t.masterType ?? meta?.masterType ?? 'highlevel'),
    ...marketplaceFields,
    name: t.name,
    actions: [{ workflow_id: wid, type: 'add_to_workflow' }],
    // Marketplace triggers carry their schema flavour on the stored document. The builder
    // sends it (captured live 2026-07-27 from its own POST) and GHL persists it, so mirror
    // it wherever the catalog records one — and never invent it where it does not.
    ...(meta?.workflowsTriggerType ? { workflowsTriggerType: meta.workflowsTriggerType } : {}),
    ...(typeof objectKey === 'string' && objectKey.startsWith('custom_objects.') ? { objectKey } : {}),
    active: t.active !== false, triggersChanged: true,
    location_id: ctx.loc, company_id: ctx.cid, company_age: ctx.companyAge,
    // NOTE: convTriggerBotId is deliberately NOT emitted here — GHL discards it (see above).
    // The binding is the botId condition row.
  };
}

// ─── Flow-bot trigger rules ────────────────────────────────────────────────────────────────
//
// EVERY ONE OF THESE IS CLIENT-SIDE ONLY. Probed 2026-08-26 against the live trigger POST: the
// API accepted 8 custom triggers on one workflow (the drawer caps it at 3), a targetActionId
// naming no step, NO targetActionId at all, two triggers on the same target, priority "999",
// sensitivity "telepathic", and an unverified customTriggerType — all 200, all stored. So the
// builder's uiControls are the only thing that has ever enforced them, and an engine-built flow
// gets no enforcement at all unless it happens here.
const SENSITIVITY = new Set(['low', 'medium', 'high']);
const MAX_CUSTOM_TRIGGERS = 3;

function checkFlowTriggers(triggers, ctx) {
  const list = triggers ?? [];
  const gotos = list.filter((t) => t.type === 'conv_ai_autonomous_trigger');
  if (!gotos.length) return;

  // "Conversation AI trigger is mandatory for adding custom trigger."
  if (!list.some((t) => t.type === 'conv_ai_trigger')) {
    throw new IRError('FLOW_TRIGGER',
      'FLOW_TRIGGER: a conv_ai_autonomous_trigger ("Custom trigger") requires a conv_ai_trigger on '
      + 'the same workflow — it does not start a flow, it jumps into one. The API accepts it '
      + 'without one; the builder does not.');
  }
  if (gotos.length > MAX_CUSTOM_TRIGGERS) {
    throw new IRError('FLOW_TRIGGER',
      `FLOW_TRIGGER: ${gotos.length} custom triggers, but the builder allows at most `
      + `${MAX_CUSTOM_TRIGGERS} ("Can't add more than 3 custom triggers"). The API accepts more — `
      + 'live-proven with 8 — and the drawer then refuses to work with them.');
  }
  const seen = new Set();
  for (const t of gotos) {
    const by = (f) => (t.filters ?? []).find((x) => (x.field ?? x.on) === f)?.value;
    const where = `'${t.name ?? t.type}'`;

    const prio = by('customTriggerPriority');
    if (prio !== undefined && !(Number(prio) >= 1 && Number(prio) <= 10)) {
      throw new IRError('FLOW_TRIGGER',
        `FLOW_TRIGGER: ${where} has customTriggerPriority '${prio}'. The drawer's stepper is 1-10; `
        + 'the API stored 999 without complaint. Priority decides which scenario wins when several '
        + 'match, so an out-of-range value is not harmless.');
    }
    const sens = by('customTriggerSensitivity');
    if (sens !== undefined && !SENSITIVITY.has(String(sens))) {
      throw new IRError('FLOW_TRIGGER',
        `FLOW_TRIGGER: ${where} has customTriggerSensitivity '${sens}'. Allowed: `
        + `${[...SENSITIVITY].join(' | ')} (stored lower-case). The API accepted 'telepathic'.`);
    }
    // Two triggers on one target is accepted by the API and is almost certainly an authoring
    // slip: the same jump described twice, with whichever priority wins deciding silently.
    const target = t.target ?? t.targetActionId;
    if (target) {
      if (seen.has(target)) {
        ctx?.warn?.(`FLOW_TRIGGER: ${where} targets the same step as an earlier custom trigger. `
          + 'Both persist; which one runs is decided by customTriggerPriority.');
      }
      seen.add(target);
    }
  }
}

// EXTERNAL REFS — the edit path compiles one node at a time against a LIVE document. Without
// this, every reference check inside that compile was a false positive by construction: the
// refMap was empty and `seen` held one ref, so a goto to a step on the canvas threw
// REF_DANGLING (F5-12). Live ids resolve to themselves; a UNIQUE live name resolves to its id;
// an authored ref always wins a collision with a live name.
function seedRefMap(norm, externalRefs, pinIds = false, pinnable = null) {
  const refMap = new Map();
  // A spec read from a stored document names each step by its stored id: with pinIds the ref IS the id (W6 item 2). With
  // a stored layer only the ids it holds are pinned; a node an author added to the spec gets a fresh id, not its ref.
  if (pinIds) for (const r of collectRefs(norm)) if (!pinnable || pinnable.has(r)) refMap.set(r, r);
  if (!externalRefs) return refMap;
  const authored = new Set(collectRefs(norm));
  for (const id of externalRefs.ids ?? []) if (!authored.has(id)) refMap.set(id, id);
  for (const [name, id] of externalRefs.byName ?? []) if (id && !authored.has(name) && !refMap.has(name)) refMap.set(name, id);
  return refMap;
}

// Builder rules for the trigger list that the API does not enforce (measured 2026-09-30, sandbox, own drafts, all 200 and stored):
//  - `inbound_webhook` and `ivr_incoming_call` may appear once per workflow (trigger-filters.ts:33). The API stored two inbound
//    webhooks on one draft; the picker greys the type out and the canvas flags one card with an error badge.
//  - a Company (`workflowType: business`; 300 sandbox workflows read 2026-09-30 held only `business`, `agent` and no value at all for ordinary contact
//    workflows) or custom-object workflow is only offered its own trigger
//    set (TriggerMain.ts:240-292). The API stored a contact `contact_tag` trigger in a Company workflow; the picker never offers it.
//  - the 14 triggers in NEW_TRIGGERS hide the string operators `matches_intent` and `string-matches-any-of` (trigger.ts:1131-1160);
//    a stored one renders as "Select operator" and is kept on re-save.
const UNIQUE_ONLY_TRIGGERS = new Set(['inbound_webhook', 'ivr_incoming_call']);
const DEPRECATED_TRIGGER_OPERATORS = new Set(['matches_intent', 'string-matches-any-of']);
const DEPRECATED_OPERATOR_TRIGGERS = new Set(['tik_tok_form_submitted', 'order_submission', 'product_started', 'category_started', 'lesson_started',
  'lesson_completed', 'payment_received', 'affiliate_created', 'opportunity_decay', 'opportunity_status_changed', 'opportunity_created',
  'opportunity_changed', 'pipeline_stage_updated', 'ivr_incoming_call']);
// Only the Company values: GHL stores no workflowType on an ordinary contact workflow, so any other value must not turn the rule on.
const COMPANY_WORKFLOW_TYPES = new Set(['business', 'company']);
const CONFIG_KIND_TRIGGERS = new Set(['inbound_webhook', 'custom_date_reminder']);
const OBJECT_KIND_TRIGGERS = new Set(['custom_object_created', 'custom_object_changed', 'inbound_webhook', 'custom_date_reminder']);
function checkTriggerRules(norm, ctx) {
  const list = norm.triggers ?? [];
  for (const type of UNIQUE_ONLY_TRIGGERS) {
    const n = list.filter((t) => t.type === type).length;
    const hatch = ctx?.skipWorkflowRules === true || (Array.isArray(ctx?.skipWorkflowRules) && ctx.skipWorkflowRules.includes('TRIGGER_UNIQUE_ONLY'));
    if (n > 1 && !hatch) {
      throw new IRError('TRIGGER_UNIQUE_ONLY',
        `TRIGGER_UNIQUE_ONLY: ${n} '${type}' triggers on one workflow. The builder allows one ("Each workflow can only have one instance of this trigger, and one has already been created"): `
        + 'the picker greys the type out and the canvas flags the extra card with an error badge. The API stores them all (measured), so this would save and then not work in the editor. '
        + 'Keep one trigger, or pass skipWorkflowRules (true, or ["TRIGGER_UNIQUE_ONLY"]) to build it anyway.');
    }
  }
  const configKind = COMPANY_WORKFLOW_TYPES.has(norm.workflowType);
  const objectKind = Boolean(norm.customObjectType);
  if (configKind || objectKind) {
    const allowed = configKind ? CONFIG_KIND_TRIGGERS : OBJECT_KIND_TRIGGERS;
    for (const t of list) {
      if (t.marketplace === true || allowed.has(t.type)) continue;
      const cat = ctx?.catalog?.trigger?.(t.type)?.category ?? null;
      if (!cat || cat === 'events' || cat === 'company' || cat === 'custom_object') continue;
      ctx?.warn?.(`TRIGGER_KIND_MISMATCH: '${t.name ?? t.type}' (${t.type}, ${cat}) is not offered by the builder's trigger picker for a ${configKind ? `'${norm.workflowType}'` : 'custom-object'} workflow `
        + `(it offers ${configKind ? 'the app/marketplace triggers, Inbound webhook and Custom date reminder' : 'the two custom-object triggers, Inbound webhook, Custom date reminder and the app triggers'}). The API stores it anyway (measured), so it saves but cannot be edited or re-added in the builder.`);
    }
  }
  for (const t of list) {
    if (!DEPRECATED_OPERATOR_TRIGGERS.has(t.type)) continue;
    for (const f of t.filters ?? []) {
      if (DEPRECATED_TRIGGER_OPERATORS.has(f.operator)) {
        ctx?.warn?.(`TRIGGER_OPERATOR_DEPRECATED: '${t.name ?? t.type}' filter '${f.field ?? f.on}' uses '${f.operator}', which the builder no longer offers for ${t.type}: the row loads with an empty operator ("Select operator") and the stored value is kept on re-save. ${f.operator === 'matches_intent' ? 'In a live test with new deals a start with this row never ran, also not for exactly the same text. Use \'==\', \'string-contains-any-of\' or \'has_value\'.' : 'In a live test with new deals the stored row still worked. For a row that the builder can show, use \'string-contains-any-of\' or \'has_value\'.'}`);
      }
    }
  }
}

export function compile(ir, ctx) {
  // A spec lifted from a stored workflow carries its stored layer (stored.mjs): frozen subtrees and detached steps
  // live outside the graph, so their ids are known refs for the parse and for every reference check below.
  const stored = ir?.stored && typeof ir.stored === 'object' ? ir.stored : null;
  const layerIds = stored ? storedLayerIds(stored) : [];
  const externalRefs = layerIds.length
    ? { ...(ctx.externalRefs ?? {}), ids: new Set([...(ctx.externalRefs?.ids ?? []), ...layerIds]) }
    : ctx.externalRefs;
  if (Array.isArray(ir?.graph)) ir = { ...ir, graph: readContainerForms(ir.graph) };   // bl-1056: a Loop or Router written as GHL stores it
  checkLoops(ir?.graph, ctx);         // w6c-2: GHL's loop refusals on the raw IR (loop-authoring.mjs), before parse
  const norm = parseIR(ir, { externalRefs });
  checkRouters(norm.graph, ctx, (c) => normalizeCondition(c, ctx));      // w6c-1: GHL's offline router refusals (router-authoring.mjs), before any emit
  checkMarketplaceFilters(norm.triggers, ctx);
  checkFlowTriggers(norm.triggers, ctx);
  checkTriggerRules(norm, ctx);
  // update_opportunity needs an associated opportunity at runtime — enforce the
  // invariant with the catalog-derived set of opportunity-attaching triggers.
  const oppTriggerTypes = new Set(
    ctx.catalog.allTriggers().filter((t) => ctx.catalog.trigger(t)?.category === 'opportunities'));
  checkOpportunityAssociation(norm, oppTriggerTypes, new Set(stored?.accepted?.oppUnassociated ?? []), ctx);
  const storedIdSet = new Set([...(stored?.order ?? []), ...layerIds, ...(stored?.triggerIds ?? [])]);
  const refMap = seedRefMap(norm, externalRefs, ctx.pinIds === true, stored ? storedIdSet : null);
  // A NEW workflow from a lifted spec (no pinIds) takes fresh ids for its frozen and detached steps too.
  if (ctx.pinIds !== true) for (const lid of layerIds) refMap.set(lid, ctx.idGen());
  // ─── Authored-vs-compiled assertion ────────────────────────────────────────────────
  // Round-trip verification only ever proved that what was SENT came back. It never
  // checked that what was AUTHORED was sent — so a dropped subtree reported a clean
  // build for a fraction of the IR ("steps: 8 | round-trip: 8 clean" for a 51-step IR,
  // live 2026-07-16). We diff the node objects the flattener actually reached against the
  // authored graph. Node identity, not refs: `ref` is optional, and a ref-less node must
  // be provable too. Counts are NOT expected to match — containers legitimately add
  // transition/None steps, so compiled >= authored is normal and fine.
  const visited = new Set();
  // TRIGGER REFS (F5-17). Trigger ids are server-minted on the POST, which happens AFTER the
  // auto-save that carries the graph — so an if_else routing on trigger identity had no id to
  // point at while the document was being written. Mint a placeholder per trigger here, let the
  // conditions resolve against it, and reconcile with the server's real ids after the POST loop
  // (orchestrate swaps and re-PUTs once).
  //
  // We deliberately do NOT send predeterminedId for every trigger. The builder's own
  // addPredeterminedIdIfRequired() (TriggerMain.ts:701-706) sets it ONLY for `inbound_webhook`
  // and resets it to '' otherwise, with the comment "make sure it's reset so we dont declare it
  // for all new triggers". Emitting it everywhere would be exactly the off-dialect guess this
  // engine exists to prevent.
  const triggerRefs = new Map();
  // With pinIds (a spec lifted from a stored workflow, repaired in place) a trigger's ref IS its stored id: the triggers
  // already exist, nothing re-posts them, so a condition routing on trigger identity keeps pointing at them.
  ctx.__startTypes = norm.triggers.map((t) => t.type);      // what the starts fill in (merge-tags.mjs, STARTS_FILL_IN)
  norm.triggers.forEach((t, i) => triggerRefs.set(t.ref ?? `__trigger_${i}`,
    ctx.pinIds === true && t.ref != null && (!stored || storedIdSet.has(t.ref)) ? t.ref : ctx.idGen()));

  const gotoTargets = new Set();
  walkNodes(norm.graph, (n) => { if (n.kind === 'goto' && n.target) gotoTargets.add(n.target); });
  const frozenLinks = [];
  const { templates } = flattenGraph(norm.graph, { ...ctx, settingsSender: ctx.settingsSender ?? norm.settings?.senderAddress, __visited: visited, __triggerRefs: triggerRefs, __gotoTargets: gotoTargets, __frozenLinks: frozenLinks }, refMap, null);
  // Stored ids renamed for a new workflow: only ids the stored document holds, never a short authored ref name — and the
  // source's trigger ids, which a frozen step can route on, become the new triggers' ids (final review W6b).
  const idMap = stored && ctx.pinIds !== true ? new Map([...refMap].filter(([k]) => storedIdSet.has(k))) : null;
  if (idMap) for (const tid of stored.triggerIds ?? []) if (triggerRefs.has(tid)) idMap.set(tid, triggerRefs.get(tid));
  const ends = new Set();
  const frozenT = stored ? frozenTemplates(stored, frozenLinks, idMap, ends) : [];
  linkLoopEnds([...templates, ...frozenT], { ends, from: (loop) => (ctx.pinIds ? ctx.pins?.slots?.[`${loop.id}:goesOnFrom`] : null) });
  const detachedIds = (stored?.detached ?? []).map((t) => idMap?.get(t.id) ?? t.id);

  const missing = [];
  let authored = 0;
  walkNodes(norm.graph, (n) => {
    authored += 1;
    if (!visited.has(n)) missing.push(n.ref ?? `<${n.type ?? n.kind} "${n.name ?? '?'}">`);
  });
  if (missing.length)
    throw new IRError('NODE_DROPPED',
      `${missing.length} authored node(s) never reached the built payload: ${missing.join(', ')}. ` +
      `They were silently discarded — without this check the build would have reported a clean ` +
      `round-trip for an incomplete workflow. Usually this means a node carries a child scope ` +
      `(onFound/onEvent/…) that its type has no container handler for.`);

  // STEP_TYPE_UNKNOWN — fail closed on a type the catalog has never seen.
  //
  // LIVE-CAUGHT 2026-07-21 (GROM AU): `send_internal_notification` (the real slug is
  // `internal_notification`) compiled clean, built, round-tripped, and reported
  // warnings:[] — but the builder rendered a bare box with no action icon and its step
  // editor would NOT open. The catalog is complete (383 step types), so an unrecognised
  // type is an authoring error, not a gap. Silently shipping it produces exactly the
  // failure this engine exists to prevent: a workflow that saves and does nothing.
  //
  // Escape hatch, deliberately explicit: opts.allowUnknownStepTypes — for the documented
  // "harvest a live example and extend the catalog" path, where the author KNOWS the type
  // is real and the catalog is behind.
  if (!ctx.allowUnknownStepTypes) {
    // Marketplace steps are validated by marketplaceEntry() against the live
    // per-location index, not the offline native catalog — so this offline scan
    // must not also judge them, or every installed third-party app would 404 here.
    const unknown = [...new Set(templates
      // …and that includes a LABELLED asset step, which carries `workflowsActionType` instead of
      // isMarketplaceAction (the builder's shape) and was validated against the same live index.
      .filter((t) => t.isMarketplaceAction !== true && !ctx.catalog.step(t.type) && !TYPES_OUTSIDE_CATALOG.has(t.type)
        && !(typeof t.workflowsActionType === 'string' && ctx?.marketplace?.get?.(t.type, 'action')))
      .map((t) => t.type))];
    if (unknown.length) {
      const known = ctx.catalog.allSteps();
      const near = (bad) => known.filter((k) => k.includes(bad) || bad.includes(k)).slice(0, 3);
      throw new Error(`STEP_TYPE_UNKNOWN: ${unknown.map((u) => {
        const suggestions = near(u);
        return `'${u}'${suggestions.length ? ` — did you mean ${suggestions.map((s) => `'${s}'`).join(' / ')}?` : ''}`;
      }).join('; ')}. These types are not in the catalog, so the builder will not recognise them: ` +
        `the step saves, renders without its action icon, and its editor will not open. ` +
        `Find the real slug with search_step_types (or node scripts/query-catalog-cli.mjs <term>). ` +
        `A step of an app, or one of the Workflow AI steps (for example workflow_ai_claude_action), is not in this catalog: put marketplace: true on the node. ` +
        `(Only a script that calls the engine itself can pass allowUnknownStepTypes; build_workflow does not take it.)`);
    }
  }

  // situational injection (catalog-gated); parent/sibling/nodeType already set structurally
  // ONE rule for stepIndex, because GHL has one. `utils/step_index.ts:6-46`, recorded in
  // corpus/workflows/70-research/ACTION-DRAWERS.md:66-70:
  //
  //   "stepIndex — client-generated, monotonic, PER (workflow, type)"
  //   "getStepIndexByType increments workflow.meta.stepIndexCounter[type] and returns the
  //    NEW value (1-based)"
  //
  // This used to be two rules, and the premium half was wrong in three ways at once. It
  // assigned a single GLOBAL running index over every template, ZERO-based, gated on the
  // catalogue's `premium` flag — which is a paid/integration marker, not GHL's requiresStepIndex
  // set. The flag covers 250 types where GHL names 15, and misses 7 that GHL requires
  // (number_formatter, the three ivr_*, array_functions, math_operation, task-notification).
  //
  // What it cost: a merge tag {{custom_code.N.output.x}} resolves N as the per-type 1-based
  // index, so the emitted and the referenced index agreed in essentially no case. A lone
  // custom_code as the first step of a workflow was stamped `0`, which cannot be right under
  // any theory when every reference vocabulary here is 1-based. The reference then renders
  // empty at runtime — clean write, clean round-trip, errorCount 0, because GHL enforces a
  // validator on 51 of 385 step types and none of these is one of them.
  //
  // Worse, the two rules COLLIDED. 237 of the 250 premium types are also marketplace actions,
  // and the premium branch ran first and set `stepIndex`, so the `!('stepIndex' in t)` guard on
  // the marketplace branch then skipped the correct per-key counter. The comment claiming
  // "a marketplace type is never in the native catalog" was the load-bearing assumption, and it
  // was false for 237 types.
  //
  // The live confirmation that survives all of this (2026-08-16, marketplace-canary account):
  // one send_outbound_whatsapp_message step carries stepIndex:1 with
  // meta.stepIndexCounter {send_outbound_whatsapp_message: 1} — the same counter recorded
  // twice, running on the step and tallied at workflow level. That type is NOT premium in the
  // catalogue, which is exactly why it took the correct branch and looked fine.
  //
  // A stored step's stepIndex is kept (W6 item 2): a node that carries `stepIndex` gets that number, and the stored
  // meta.stepIndexCounter (ctx.pins.stepIndexCounter) seeds the tally, so a step added on repair continues past every
  // index the workflow ever issued — GHL never reuses one, and {{custom_code.N}} names the step by it.
  if (ctx.refLog) for (const [r, rid] of refMap) ctx.refLog.set(r, rid);
  const storedIndex = new Map();
  // Only a step the stored document holds keeps its index (a copied or added node does not), only while its type is the
  // stored type, and only once per type — a duplicate is renumbered (final review W6b).
  const storedOrder = new Set(stored?.order ?? []);
  walkNodes(norm.graph, (n) => {
    if (!Number.isInteger(n.stepIndex) || n.ref == null || !refMap.has(n.ref)) return;
    if (stored && !storedOrder.has(n.ref)) return;
    storedIndex.set(refMap.get(n.ref), { index: n.stepIndex, ref: n.ref });
  });
  const usedIndex = new Map();
  const stepIndexCounter = new Map(Object.entries((ctx.pinIds && ctx.pins?.stepIndexCounter) || stored?.pins?.stepIndexCounter || {}));
  for (const t of templates) {
    const meta = ctx.catalog.step(t.type);
    if (meta && meta.situational?.includes('workflowsActionType') && !('workflowsActionType' in t))
      t.workflowsActionType = 'INTERNAL';
    const kept = storedIndex.get(t.id);
    if (!usedIndex.has(t.type)) usedIndex.set(t.type, new Set());
    const used = usedIndex.get(t.type);
    if (kept && (!stored?.types?.[kept.ref] || stored.types[kept.ref] === t.type) && !used.has(kept.index)) {
      t.stepIndex = kept.index;
      used.add(kept.index);
      stepIndexCounter.set(t.type, Math.max(stepIndexCounter.get(t.type) ?? 0, t.stepIndex));
    } else if (t.stepIndex === null || (requiresStepIndex(t) && !('stepIndex' in t))) {
      const next = (stepIndexCounter.get(t.type) ?? 0) + 1;
      stepIndexCounter.set(t.type, next);
      t.stepIndex = next;
      used.add(next);
    }
  }
  // An edit compiles a new step alone, so a number given here says nothing about the workflow; one that the author wrote does (bl-1571).
  if (ctx.writtenNumbers) for (const t of templates) ctx.writtenNumbers.set(t.id, storedIndex.get(t.id)?.index ?? null);

  const wid = ctx.idGen();
  const sessionId = ctx.idGen();
  const createdSteps = templates.map((t) => t.id);

  // WORKFLOW-LEVEL SETTINGS (settings.mjs): every key the Settings tab can write, validated —
  // an unknown key REFUSES (it used to be silently dropped). Defaults are the UI's own
  // (allowMultiple TRUE: SettingState + corpus 313/326). The create POST carries the same
  // values the UI's create body inherits from SettingState; the autosave carries them all.
  const S = normalizeSettings(norm.settings, ctx).body;
  const createBody = {
    name: norm.name, status: 'draft', parentId: null, updatedBy: ctx.uid,
    ...(norm.customObjectType ? { customObjectType: norm.customObjectType } : {}),
    modifiedSteps: [], deletedSteps: [], createdSteps: [], senderAddress: S.senderAddress,
    stopOnResponse: S.stopOnResponse, allowMultiple: S.allowMultiple, allowMultipleOpportunity: S.allowMultipleOpportunity,
    autoMarkAsRead: S.autoMarkAsRead, eventStartDate: S.eventStartDate, timezone: '',
    workflowData: { templates: [] }, triggersChanged: false,
    company_id: ctx.cid, company_age: ctx.companyAge,
  };

  const autoSaveBody = {
    _id: wid, id: wid, locationId: ctx.loc, companyId: ctx.cid, companyAge: ctx.companyAge,
    name: norm.name, status: 'draft', version: 1, dataVersion: 7, type: 'workflow', parentId: null,
    // A FLOW_BUILDER_BOT's flow workflow persists with workflowType:"agent" (live capture
    // recon-flow-workflow-full.json). Plain workflows omit it. type stays "workflow".
    ...(norm.workflowType ? { workflowType: norm.workflowType } : {}),
    // OBJECT-BASED workflow (G8): the create/save carry the schema key top-level
    // (utils/create-workflow-blank.ts; isObjectBasedWF tests startsWith('custom_objects.')).
    ...(norm.customObjectType ? { customObjectType: norm.customObjectType } : {}),
    permission: 380, permissionMeta: { canRead: true, canWrite: true },
    creationSource: 'builder', originType: 'user', isTriggerBucketMigrated: true, deleted: false,
    timezone: S.timezone,
    allowMultiple: S.allowMultiple,
    allowMultipleOpportunity: S.allowMultipleOpportunity,
    removeContactFromLastStep: S.removeContactFromLastStep,
    stopOnResponse: S.stopOnResponse,
    autoMarkAsRead: S.autoMarkAsRead,
    scheduledPauseDates: S.scheduledPauseDates, senderAddress: S.senderAddress,
    eventStartDate: S.eventStartDate, updatedBy: ctx.uid,
    // Settings-tab keys the engine never carried before 2026-08-22 (live-proven on the UI's
    // own Save PUT): the time window and the workflow note. null = the UI's "off"/"empty".
    window: S.window, workflowNote: S.workflowNote,
    triggersChanged: false, isAutoSave: true,
    autoSaveSession: { workflowId: wid, id: sessionId, userId: ctx.uid, version: 1 },
    createdSteps, modifiedSteps: [], deletedSteps: [],
    // NOTE: this shares the `templates` array by reference (not stripped yet). Every pass
    // below (applyUiDefaults, enforceTemplates, ...) mutates the array's OBJECTS in place and
    // relies on this being the same array it is looking at — stripping here would replace
    // terminal steps with new objects the later passes never touch, so their defaults/
    // enforcement would silently vanish from what actually ships. The null-terminal strip
    // happens once, at the very end, right before `templates` stops changing. See below.
    workflowData: { templates },
    // Only present when the workflow actually HAS a step that carries a stepIndex. A build
    // with none must emit no `meta` key at all (an existing native-output test asserts this).
    //
    // Native producers belong in here too, and their absence was the second half of the same
    // defect: the counter was fed only by marketplace actions, so a workflow with a custom_code
    // step recorded nothing. ACTION-DRAWERS.md:512-514 states the consequence — the builder's
    // getStepIndexByType reads this counter, so with no entry the next UI-added step of that
    // type is numbered 1, collides with the existing step 1, and silently steals its references.
    ...(stepIndexCounter.size > 0 || S.statsView
      ? { meta: { ...(stepIndexCounter.size > 0 ? { stepIndexCounter: Object.fromEntries(stepIndexCounter) } : {}), ...(S.statsView ? { statsView: true } : {}) } }
      : {}),
  };

  const triggerBodies = norm.triggers.map((t, i) => {
    const body = buildTrigger(t, ctx, wid, refMap, { objectKey: norm.customObjectType ?? null, storedRows: ctx?.storedRows === true });
    const placeholder = triggerRefs.get(t.ref ?? `__trigger_${i}`);
    return {
      ...body,
      // `_placeholderId` is ENGINE-ONLY (stripped before the wire by orchestrate) — it is how the
      // POST result is matched back to the id the document already points at.
      _placeholderId: placeholder,
      // inbound_webhook is the one type the builder itself predetermines, so the receiving URL can
      // be shown before save. Matching it exactly means the id we routed on IS the id GHL keeps.
      ...(t.type === 'inbound_webhook' ? { predeterminedId: placeholder } : {}),
    };
  });
  // authored/compiled travel with the payload so the caller can report
  // `authored N → compiled M → round-tripped M` instead of a bare step count.
  // Enforcement chokepoint: every emitted node, whatever path built it (linear, wait containers,
  // edit-inserted subgraphs via compileSubgraph → this same compile). A fired THROW rule refuses
  // the build BEFORE anything reaches GHL — the acceptance criterion is that a build which passes
  // opens in the builder with zero errors, and one which would not never gets written.
  // UI defaults + constructor-forced fields FIRST, so enforcement sees the same initialized
  // shape the UI's validators see (ui-defaults.mjs; corpus-verified keys only)
  applyUiDefaults(templates, ctx?.catalog, ctx);
  // A goto that closes a cycle gets the WORKFLOW stamped loopIdentified by GHL's backend and
  // demoted to draft — for a published client flow that means it silently stops running. Refuse
  // it at author time rather than shipping a workflow the platform will lock. See goto-loops.mjs.
  // A loop the stored document already holds (stored.accepted.gotoLoops, the exact goto -> target pair) warns
  // instead: GHL accepted it once, and refusing would make the workflow unrepairable. A changed target is new.
  const acceptedLoops = new Set((stored?.accepted?.gotoLoops ?? []).map((k) => k.split('>').map((x) => idMap?.get(x) ?? x).join('>')));
  const allLoops = gotoLoops([...templates, ...frozenT]);
  for (const l of allLoops.filter((x) => acceptedLoops.has(`${x.id}>${x.target}`)))
    ctx?.warn?.(`GOTO_LOOP_STORED: goto '${l.name ?? l.id}' -> '${l.targetName ?? l.target}' closes a loop the stored workflow already holds; kept as stored.`);
  const loops = allLoops.filter((x) => !acceptedLoops.has(`${x.id}>${x.target}`));
  if (loops.length) {
    throw Object.assign(new IRError('GOTO_LOOP',
      `GOTO_LOOP: ${loops.length} goto step(s) jump BACKWARD to a step that can reach them again: `
      + loops.map((l) => `'${l.name ?? l.id}' -> '${l.targetName ?? l.target}'`).join('; ')
      + '. GHL detects the cycle server-side, marks the node "Loop Locked", stamps the workflow '
      + 'loopIdentified and forces its status to draft — a published workflow silently stops. '
      + 'Loops are not a legal flow shape here: restructure so the goto points forward. To repeat steps, use a '
      + 'loop step (kind loop, with its steps under `body`) instead of a goto.'), { loops });
  }
  // custom_code needs a SERVER test run before the builder accepts it: the drawer's Save requires
  // attributes.output to be the non-empty object returned by POST /custom-code/run-test, and editing
  // the code voids it (custom-code-components, recovered 2026-08-22). The engine can't run the test
  // offline, so an authored custom_code without a real output ships a step the builder will flag.
  if (typeof ctx?.warn === 'function') {
    for (const t of templates) {
      if (t?.type !== 'custom_code') continue;
      const out = t.attributes?.output;
      if (!out || typeof out !== 'object' || Array.isArray(out) || !Object.keys(out).length)
        ctx.warn(`custom_code '${t.name ?? t.id}': attributes.output is ${out === undefined ? 'missing' : 'empty'} — the builder requires a successful "Run test" (POST /custom-code/run-test) and will show an error on this step until one is run in the UI`);
    }
    for (const t of templates) {
      if (t?.type !== 'custom_webhook' || t.attributes?.saveResponse !== true) continue;
      const sample = t.attributes?.webhookResponse;
      const saved = sample && sample.isSampleRequested === true && Number(sample.status) < 400;
      if (!saved)
        ctx.warn(`custom_webhook '${t.name ?? t.id}': saveResponse is true, but no successful test is saved. The drawer refuses Save until a test request runs (POST /workflow/{locationId}/run-single-action) and webhookResponse.isSampleRequested is true with a status below 400. That test SENDS the request.`);
    }
  }
  // If/Else and Router conditions (condition-check.mjs) — GHL has NO validator for them; a wrong field, operator, step
  // number, custom-value key or list saves clean and matches wrongly at runtime
  enforceConditions(templates, ctx, frozenT);
  // The due date of a task step: HighLevel saves any form and shows a wrong one as an empty field (due-date.mjs)
  enforceDueDates(templates); enforceOneUser(templates);
  // merge tags: unknown key in a CLOSED namespace / unbalanced braces → advisory (merge-tags.mjs)
  checkMergeTags(templates, ctx?.catalog, ctx);
  // step-output references ({{custom_webhook.N.*}}, {{chatgpt.N.*}}, …): does the producer exist,
  // and is a referenced webhook actually saving its response? (step-outputs.mjs; advisory)
  checkStepOutputRefs(templates, ctx);
  // GoGHL interactive-message syntax (#btn/#list) + spintax — a malformed line sends as
  // literal text to the contact (goghl.mjs; advisory, hatch skipGoghlCheck)
  checkGoghlSyntax(templates, ctx);
  // inbound-webhook references ({{inboundWebhookRequest.*}}) against a SAMPLE payload when the
  // author supplies one (ctx.sampleWebhookPayload or ir.sampleWebhookPayload) — the pinned
  // reference's leaf paths are the only vocabulary at runtime (webhook-rail.mjs; advisory,
  // hatch skipWebhookCheck). Live-proven rail 2026-08-22.
  checkWebhookRefs(templates, ctx?.sampleWebhookPayload ?? norm?.sampleWebhookPayload ?? ir?.sampleWebhookPayload, ctx);
  // OBJECT-BASED workflows: the picker offers ONLY these actions (utils/workflows.ts
  // objectBasedInternalActionMap + objectBasedCrossEntityActionMap, recovered 2026-08-22) —
  // anything else is un-producible in the UI and unproven at runtime for object records.
  // Two additions from the 2026-09-29 source (this list had missed them): `router` is in objectBasedInternalActionMap, and the
  // three custom-object actions come from their OWN registry, always listed in an object-based workflow
  // (components/workflow/ActionOptions.vue; corpus steps/create_custom_object.md "Custom-object workflow: always in the picker").
  if (norm.customObjectType && ctx?.skipObjectRules !== true) {
    const OBJECT_ALLOWED = new Set(['if_else', 'router', 'email', 'wait', 'update_custom_value', 'goto',
      'datetime_formatter', 'number_formatter', 'text_formatter', 'math_operation', 'custom_code',
      'add_to_workflow', 'remove_from_workflow', 'remove_from_all_workflows', 'array_functions',
      'drip', 'add_notes', 'create_custom_object', 'update_custom_object', 'clear_custom_object_fields', 'transition']);
    // Marketplace steps: the orchestrator fetches the asset index FOR this workflow's kind (assetWorkflowTypes), so a step the index lists is
    // one the object workflow's picker offers (find_object_record: the asset's workflowTypes is ['custom_object']). They are not refused here.
    const objectMarketplace = (t) => Boolean(ctx?.marketplace?.get?.(t.type, 'action'));
    const bad = templates.filter((t) => !OBJECT_ALLOWED.has(t.type) && !objectMarketplace(t));
    if (bad.length)
      throw new IRError('OBJECT_STEP',
        `OBJECT_STEP: ${bad.length} step(s) not available in an object-based workflow (customObjectType ${norm.customObjectType}): `
        + bad.map((t) => `'${t.name ?? t.id}' (${t.type})`).join(', ')
        + `. The builder's picker offers only: ${[...OBJECT_ALLOWED].filter((x) => x !== 'transition').join(', ')}. `
        + `Remove them, target a contact workflow instead, or pass skipObjectRules: true.`);
    for (const tb of []) void tb;
  }
  for (const f of lintContactLessSteps(templates, norm.triggers)) ctx?.warn?.(`${f.code}: ${f.msg}`);
  for (const f of lintSmsTemplateBody(templates)) ctx?.warn?.(`${f.code}: ${f.msg}`);
  for (const f of lintEventStartRecurring(templates)) ctx?.warn?.(`${f.code}: ${f.msg}`);
  // Authored ref names in wait jump/reply fields → the minted step ids (graph-refs.mjs).
  resolveAuthoredStepRefs(templates, refMap);
  enforceTemplates(templates, ctx?.catalog, ctx);
  // Same chokepoint, third class: every intra-workflow step reference must resolve. The goto
  // emit above already throws with the authored ref name; this sweep catches every OTHER path
  // (wait reply/emailEventSteps/appointmentSpecificStep, workflow_goal ids, edit-composed graphs).
  checkStepRefs([...templates, ...frozenT], IRError, [...(ctx.externalRefs?.ids ?? []), ...detachedIds]);

  // Terminals ship with no `next` key. The graph keeps `next: null` internally because the
  // flattener and every edit op above read it as "end of chain"; it is stripped here, once,
  // at the boundary where the body is assembled — after every mutation pass, so nothing
  // written above is lost, and before anything reads `autoSaveBody` for the wire.
  // See terminals.mjs for the live A/B.
  //
  // `_templates` keeps the UNSTRIPPED graph available for internal reuse: compileSubgraph
  // (edit-driver.mjs) calls compile() to build the subgraph it splices into an edit, and reads
  // this instead of `autoSaveBody.workflowData.templates` so every node it inherits keeps the
  // SAME `next: null` convention the rest of the edit graph uses. This is NOT because any
  // splice/re-scope logic reads `next: null` as a sentinel — rootTail, scopeChain, inboundOf
  // and branchTargets are all absent-safe (`typeof x.next === 'string'` / `x.next == null`
  // checks) — it is so a node compileSubgraph hands to the edit graph looks like every other
  // node already in it, rather than an inconsistent shape depending on where it came from.
  //
  // HAZARD (latent, not exercised today): stripNullNext returns the SAME object reference for
  // a non-terminal step and a FRESH object for a terminal one, so `_templates` and
  // `autoSaveBody.workflowData.templates` are a PARTIAL alias, not two independent copies. A
  // mutation applied to a step object reached via `_templates` after this point lands on both
  // arrays for a non-terminal step and on only `_templates`' copy for a terminal one.
  // orchestrate.mjs:418 does exactly this kind of post-compile `t2.attributes = {...}`
  // mutation, but over `[autoSaveBody.workflowData.templates, createBody.workflowData.templates]`
  // — `_templates` is not in that list, so nothing reads or mutates through it today. If a
  // future caller adds it to a similar sweep, a terminal step's mutation could silently miss
  // the copy that reaches the wire.
  const _templates = templates;
  autoSaveBody.workflowData.templates = stripNullNext(templates);
  // The stored layer goes on last, after every pass: frozen and detached steps are GHL's own stored form and are not
  // re-normalised, and the residual restores what the compiler does not reproduce (stored.mjs).
  if (stored) {
    autoSaveBody.workflowData.templates = overlayStored(autoSaveBody.workflowData.templates, stored, { frozen: frozenT, idMap });
    autoSaveBody.createdSteps = autoSaveBody.workflowData.templates.map((t) => t.id);
  }

  const result = { createBody, autoSaveBody, triggerBodies, _wid: wid, _templates, _refMap: refMap, _triggerRefs: triggerRefs, authored, compiled: templates.length };
  casingLint(result);
  // The builder's drawer refuses to save a step or trigger name outside 1..100 characters ("Name should be between 1-100 characters. 101/100");
  // the API stores any length (measured 2026-09-30: a 101-character step built, read back and ran), so an over-long name builds a workflow
  // nobody can save from the editor. Advisory, like check_workflow's NAME_LENGTH.
  for (const t of templates) {
    const n = typeof t?.name === 'string' ? t.name : null;
    if (n && n.length > 100) ctx?.warn?.(`NAME_LENGTH: step '${n.slice(0, 40)}…' is ${n.length} characters; the builder's drawer refuses to save a name over 100 (\"Name should be between 1-100 characters\"), so this step could not be edited there. The API stores it.`);
  }
  for (const tb of triggerBodies ?? []) {
    const n = typeof tb?.name === 'string' ? tb.name : null;
    if (n && n.length > 100) ctx?.warn?.(`NAME_LENGTH: trigger '${n.slice(0, 40)}…' is ${n.length} characters; the builder refuses to save a trigger name over 100.`);
  }
  return result;
}
