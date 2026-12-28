// Deterministic compiler: Conversation AI IR -> GHL internal /ai-employees/* payloads.
// See research/ai-agents-internal/conversation-ai-internal.md and
// captures/convai-{create,update,action,kb}.json + captures/convai-actions-all.json
// (the 6 additional action types) for the ground truth this traces to. This module
// produces request DESCRIPTORS ({method, path, body}) — it never makes a live call.
// Auth uses the gateway's `ai` rail: Bearer JWT and Firebase token-id together.
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseConvaiIR, parseConvaiPartialIR, IRError, checkRichElementSettings } from './convai-ir.mjs';

const PROMPT_KEYS = ['goal', 'personality', 'instructions'];
// HighLevel's own old texts for the three fields ("Your goal is to get the customer to book an appointment."). A PUT that holds fullPrompt writes
// them where the three are empty; "" counts as not given, and "" clears nothing (live 2026-12-24, runs look-bot-part-6huk and xkef). HighLevel's app
// sends "" on every save, so each bot that was saved there has them. Kept as digests, not as texts.
const GHL_DEFAULT_PROMPTS = { goal: '7546163ddfa25008', personality: 'a13b179188ca1b29', instructions: 'a9e52c17f84b0158' };
const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);
/** HighLevel puts the bases of a new knowledge rule on the bot's own list by itself (seen live on 28 December 2026: knowledgeBaseIds [] became the base of the rule).
 *  Only that: nothing goes from the list, and each new base stands in one of the rules that this save sent. */
export const isBaseOfRule = (rules) => { const bases = new Set((Array.isArray(rules) ? rules : []).flatMap((r) => (Array.isArray(r?.knowledgeBaseIds) ? r.knowledgeBaseIds : []))); return (key, before, after) => key === 'knowledgeBaseIds' && Array.isArray(after) && (before ?? []).every((id) => after.includes(id)) && after.every((id) => (before ?? []).includes(id) || bases.has(id)); };
/** Is this the rule that HighLevel makes by itself for a bot with knowledge bases and no rule of yours: one rule, mode "all", no text, and all bases of the list (live, 28 December 2026: p226-yvqz)?
 *  A rule of a user can look the same. Its id tells it: this plugin and the app of HighLevel write kbt_<time>_<word>, HighLevel's own rule has another form. */
export const isRuleOfHighLevel = (rules, list) => Array.isArray(rules) && rules.length === 1 && rules[0]?.mode === 'all' && !/^kbt_\d{13}_[a-z0-9]+$/.test(rules[0].id ?? '') && !String(rules[0].triggerCondition ?? '').trim() && Array.isArray(rules[0].knowledgeBaseIds) && rules[0].knowledgeBaseIds.length > 0
  && Array.isArray(list) && new Set(list).size === new Set(rules[0].knowledgeBaseIds).size && list.every((id) => rules[0].knowledgeBaseIds.includes(id));
/** Has HighLevel filled this field, which was empty before, with its own old text? */
export const isFilledByHighLevel = (key, before, after) => PROMPT_KEYS.includes(key) && !nonEmpty(before) && typeof after === 'string' && digest(after) === GHL_DEFAULT_PROMPTS[key];
const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';

export const AUTH_HEADER = 'ai';

// Static defaults exactly as captured in convai-create.json's request_body (the "Start
// from Scratch" preset) — used whenever the IR omits the corresponding optional field.
const DEFAULT_WAIT = { value: 2, unit: 'seconds' };
const DEFAULT_SLEEP = { enabled: false, onManualMessage: false, onWorkflowMessage: false, time: 2, timeUnit: 'hours' };
const DEFAULT_AUTOPILOT_MAX_MESSAGES = 75;

// summary{} default — identical shape/values to convai-create.json (no IR-level knobs for
// this yet; not part of the documented input shape).
function defaultSummary() {
  return {
    enabled: false,
    inactivity: { value: 15, unit: 'minutes' },
    minimumMessages: 3,
    workflowIds: [],
    // NO customFieldId here: the captured create body does not carry one, and inventing a key on
    // every create is the failure class this engine exists to prevent. An author who wants a
    // summary written to a contact field supplies summary.customFieldId and the spread carries it.
    emailNotifications: { admins: false, allUsers: false, contactAssignedUser: false, specificUsers: [], customEmail: '' },
  };
}

// Build the full create-body. Field names, order, and static defaults trace 1:1 to
// convai-create.json's `request_body`.
function buildCreateBody(ir, { locationId, defaultModel }) {
  const wait = ir.wait ?? {};
  const sleep = ir.sleep ?? {};
  const style = responseStyleFields(ir);
  return {
    locationId,
    employeeName: ir.name,
    businessName: ir.businessName ?? '',
    mode: ir.mode,
    channels: ir.channels,
    // Always false: a true is refused in compileConvaiAgent (the primary agent is location-wide).
    isPrimary: false,
    waitTime: wait.value ?? DEFAULT_WAIT.value,
    waitTimeUnit: wait.unit ?? DEFAULT_WAIT.unit,
    sleepEnabled: sleep.enabled ?? DEFAULT_SLEEP.enabled,
    sleepOnManualMessage: sleep.onManualMessage ?? DEFAULT_SLEEP.onManualMessage,
    sleepOnWorkflowMessage: sleep.onWorkflowMessage ?? DEFAULT_SLEEP.onWorkflowMessage,
    sleepTime: sleep.time ?? DEFAULT_SLEEP.time,
    sleepTimeUnit: sleep.timeUnit ?? DEFAULT_SLEEP.timeUnit,
    autoPilotMaxMessages: ir.autoPilotMaxMessages ?? DEFAULT_AUTOPILOT_MAX_MESSAGES,
    // actions are a separate resource (POST /ai-employees/actions, see compileConvaiAction
    // below) — they require the employeeId this create call returns, so the create body
    // itself always carries an empty array (matches convai-create.json's request_body).
    actions: [],
    personality: ir.personality ?? '',
    goal: ir.goal ?? '',
    instructions: ir.instructions ?? '',
    // The current builder's create: the whole prompt in fullPrompt, the three fields "" (agentBuilderApp
    // useConversationAIBuilder, AB/853927@544724). Only when authored; compileConvaiAgent refuses it beside the three.
    ...(ir.fullPrompt !== undefined ? { fullPrompt: ir.fullPrompt } : {}),
    tones: ir.tones ?? [],
    botType: ir.botType ?? 'PROMPT_BASED_BOT',
    knowledgeBaseIds: ir.knowledgeBaseIds ?? [],
    knowledgeBaseTriggers: normalizeKbTriggers(ir.knowledgeBaseTriggers),
    // Flow-bot agent-level booking switches (the builder deletes them for every other bot type; applyBotTypeCleanup
    // does the same). Only when authored.
    ...(ir.cancelEnabled !== undefined ? { cancelEnabled: ir.cancelEnabled } : {}),
    ...(ir.rescheduleEnabled !== undefined ? { rescheduleEnabled: ir.rescheduleEnabled } : {}),
    summary: mergeSummary(defaultSummary(), ir.summary),
    respondToImages: ir.respondToImages ?? false,
    respondToAudio: ir.respondToAudio ?? false,
    // Email channel (only when authored; checkEmailCreate requires channels to include "Email").
    ...(ir.emailWaitTime !== undefined ? { emailWaitTime: ir.emailWaitTime, emailWaitTimeUnit: ir.emailWaitTimeUnit } : {}),
    ...(ir.emailSettings !== undefined ? { emailSettings: ir.emailSettings } : {}),
    // Flow-Based Builder linkage. A FLOW_BUILDER_BOT's logic lives in a workflow whose
    // conv_ai_trigger is bound to this agent; once that workflow exists, the agent is
    // linked via objectiveBuilderWorkflowId + isObjectiveBuilderEnabled:true (usually a
    // follow-up PUT — see compileLinkFlowWorkflow / compileFlowBuilderBot). Emitting them
    // here too lets a caller create an already-linked agent when the workflow id is known.
    objectiveBuilderWorkflowId: ir.objectiveBuilderWorkflowId ?? '',
    isObjectiveBuilderEnabled: ir.isObjectiveBuilderEnabled ?? false,
    aiResponseLengthEnabled: style.aiResponseLengthEnabled ?? false,
    responseLength: style.responseLength ?? 'balanced',
    // Only when authored: applyBotTypeCleanup drops an empty llm, and the server picks its default. The builder REQUIRES a first model
    // for a fullPrompt create (validator AB/853927@572046), so the caller passes defaultModel: the one that HighLevel's list calls default
    // (needsModel says when). Never a fixed name here: gpt-4.1 stood here, HighLevel took it off the list, and every such create ended in a
    // false AGENT_VERIFICATION_FAILED (bl-1607, live 2026-12-24).
    ...(needsModel(ir) && defaultModel ? { llm: { primary: defaultModel, ...ir.llm } } : ir.llm ? { llm: { ...ir.llm } } : {}),
  };
}

/** A bot with the one prompt of the current builder, and no first model named. */
const needsModel = (ir) => ir.fullPrompt !== undefined && !ir.llm?.primary;

// The builder renumbers priority 1..n on every save (AB/853927@544724) and mints each trigger's id client-side
// (`kbt_<ms>_<7 chars>`, as stored). A caller's id is kept.
// A change makes the id out of the rule itself: the preview and the write have to send the same body, because a yes can belong to exactly one body. A rule that stands there already keeps its id.
const sameRule = (a, b) => a?.mode === b?.mode && (a?.triggerCondition ?? '') === (b?.triggerCondition ?? '') && JSON.stringify(a?.knowledgeBaseIds ?? []) === JSON.stringify(b?.knowledgeBaseIds ?? []);
function ruleId(t, i, stored, used) {
  const kept = stored.find((s) => typeof s?.id === 'string' && !used.has(s.id) && sameRule(s, t)); if (kept) { used.add(kept.id); return kept.id; }
  const hash = createHash('sha256').update(JSON.stringify([i, t.mode, t.knowledgeBaseIds ?? [], t.triggerCondition ?? ''])).digest('hex');
  return `kbt_${String(BigInt(`0x${hash.slice(0, 16)}`)).padStart(13, '1').slice(0, 13)}_${BigInt(`0x${hash.slice(16, 32)}`).toString(36).padStart(7, '0').slice(0, 7)}`;
}
const newRuleId = () => `kbt_${Date.now()}_${Math.random().toString(36).slice(2, 9).padEnd(7, '0')}`;
/** The list of a change replaces the stored one. These stored rules are not in it, so they go. */
export function rulesThatGo(stored, sent) {
  const stay = new Set((sent ?? []).map((t) => t.id));
  return (Array.isArray(stored) ? stored : []).filter((s) => s && !stay.has(s.id)).map((s) => ({ id: s.id ?? null, mode: s.mode ?? null, triggerCondition: s.triggerCondition ?? '', knowledgeBaseIds: s.knowledgeBaseIds ?? [] }));
}
function normalizeKbTriggers(list, stored) {
  if (!Array.isArray(list)) return [];
  const used = new Set(list.map((t) => t.id).filter(Boolean));      // each stored id goes to one rule only
  return list.map((t, i) => ({
    id: t.id ?? (stored ? ruleId(t, i, stored, used) : newRuleId()),
    mode: t.mode,
    knowledgeBaseIds: t.knowledgeBaseIds ?? [],
    triggerCondition: t.triggerCondition ?? '',
    priority: i + 1,
  }));
}

// Every spec key create_convai_agent applies. Anything else is refused before a request is sent: a key the compiler
// does not know used to be dropped silently, and the create reported success without it.
export const CREATE_KEYS = new Set(['name', 'businessName', 'mode', 'channels', 'wait', 'sleep', 'autoPilotMaxMessages',
  'actions', 'personality', 'goal', 'instructions', 'fullPrompt', 'tones', 'botType', 'knowledgeBaseIds',
  'knowledgeBaseTriggers', 'summary', 'respondToImages', 'respondToAudio', 'objectiveBuilderWorkflowId',
  'isObjectiveBuilderEnabled', 'responseLength', 'aiResponseLengthEnabled', 'llm', 'isPrimary', 'cancelEnabled',
  'rescheduleEnabled', 'emailWaitTime', 'emailWaitTimeUnit', 'emailSettings']);
// Keys a caller plausibly reaches for, and where each one is written instead.
const CREATE_ELSEWHERE = {
  employeeName: 'the agent name is spec.name',
  flow: "a flow bot's logic is a workflow: create the agent with botType FLOW_BUILDER_BOT, build the workflow with "
    + 'build_workflow (a conv_ai_trigger bound to the agent), then link it with update_convai_agent '
    + '{isObjectiveBuilderEnabled:true, objectiveBuilderWorkflowId}',
  workingHours: 'working hours are their own resource: raw_request POST /ai-employees/employees/{id}/working-hours',
  folderId: 'folders are set after create: raw_request on the /ai-employees/employees/folders routes',
  brandId: 'form bots (FORM_BASED_BOT) are not built by this tool: raw_request with the Guided Form Setup body',
  steps: 'form bots (FORM_BASED_BOT) are not built by this tool: raw_request with the Guided Form Setup body',
  botInitialMessage: 'form bots (FORM_BASED_BOT) are not built by this tool: raw_request with the Guided Form Setup body',
  skipIfAlreadyFilled: 'form bots (FORM_BASED_BOT) are not built by this tool: raw_request with the Guided Form Setup body',
  notificationSettings: 'form bots (FORM_BASED_BOT) are not built by this tool: raw_request with the Guided Form Setup body',
  outboundOpeningMessage: 'set it after create with update_convai_agent (the outbound opener)',
  outboundDisclaimer: 'set it after create with update_convai_agent (the outbound AI disclaimer)',
  richElementSettings: 'set it after create with update_convai_agent (prompt bots only)',
};

// FLOW_BUILDER_BOT_V2 (W5a Decision 8, review REV-I6). A V2 agent is an employee record PLUS an agent-studio agent and
// version holding its graph; the editor makes all three, and its graph saves are a whole-graph PATCH no tool writes.
const V2 = 'FLOW_BUILDER_BOT_V2';
const V2_EDITOR = 'Build and edit V2 flow agents in the Conversation AI editor (Flow Builder V2): the agent\'s logic, name, '
  + 'mode, channels and prompt live on its agent-studio agent and version, which this tool does not write.';
// The V2 editor's only employee write (ui-capture-10-flowv2.json): PUT {locationId, cancelEnabled, rescheduleEnabled}.
const V2_KEYS = ['cancelEnabled', 'rescheduleEnabled'];

// Email-channel settings AT CREATE — the current builder's own create body carries them whenever `channels` includes
// "Email" (agentBuilderApp AB/853927@544724 deletes them otherwise), and the server stores them from the create
// (live 2026-09-29, knowledge/sniffs/ai-agents-t25-create-2026-09-29/live-t25.probe3-cai-email-at-create.json). The
// ranges are the editor's (the server itself stored a 361-minute wait, 09-26): enforced here so the agent stays
// saveable from the UI.
export const EMAIL_WAIT_RANGES = { seconds: [1, 21600], minutes: [1, 360], hours: [1, 6] };
const EMAIL_SETTINGS_KEYS = ['senderDetails', 'replyBehavior', 'emailFormat', 'signature', 'templateId'];
export const EMAIL_FORMATS = ['plain_text', 'design_editor'];
export function checkEmailCreate(spec) {
  const has = ['emailWaitTime', 'emailWaitTimeUnit', 'emailSettings'].filter((k) => spec?.[k] !== undefined);
  if (!has.length) return;
  if (!(spec.channels ?? []).includes('Email')) {
    throw new IRError('SPEC_KEY_UNAPPLIED', `[${has.join(', ')}] are the Email channel's settings, and channels does not include "Email" `
      + '(the builder drops them then). Add "Email" to channels, or leave them out. Nothing was sent.');
  }
  if ((spec.emailWaitTime === undefined) !== (spec.emailWaitTimeUnit === undefined)) {
    throw new IRError('SCHEMA', 'emailWaitTime and emailWaitTimeUnit go together (the email wait is required once either is set). Nothing was sent.');
  }
  if (spec.emailWaitTime !== undefined) {
    const range = EMAIL_WAIT_RANGES[spec.emailWaitTimeUnit];
    if (!range) throw new IRError('SCHEMA', `emailWaitTimeUnit must be one of ${Object.keys(EMAIL_WAIT_RANGES).join(', ')}. Nothing was sent.`);
    if (!Number.isInteger(spec.emailWaitTime) || spec.emailWaitTime < range[0] || spec.emailWaitTime > range[1]) {
      throw new IRError('SCHEMA', `emailWaitTime must be a whole number ${range[0]}–${range[1]} ${spec.emailWaitTimeUnit} (the editor's range). Nothing was sent.`);
    }
  }
  const es = spec.emailSettings;
  if (es === undefined) return;
  if (!es || typeof es !== 'object' || Array.isArray(es)) throw new IRError('SCHEMA', 'emailSettings must be an object. Nothing was sent.');
  const extra = Object.keys(es).filter((k) => !EMAIL_SETTINGS_KEYS.includes(k));
  if (extra.length) throw new IRError('SCHEMA', `emailSettings has unknown key(s) [${extra.join(', ')}]; its keys are ${EMAIL_SETTINGS_KEYS.join(', ')}. Nothing was sent.`);
  if (es.emailFormat !== undefined && !EMAIL_FORMATS.includes(es.emailFormat)) {
    throw new IRError('SCHEMA', `emailSettings.emailFormat must be one of ${EMAIL_FORMATS.join(', ')} (the server stores anything; the editor offers these). Nothing was sent.`);
  }
  const g = es.replyBehavior?.greetingPersonalization;
  if (g !== undefined && typeof g !== 'string') throw new IRError('SCHEMA', 'emailSettings.replyBehavior.greetingPersonalization must be a string (a non-string is refused field by field). Nothing was sent.');
}

export function refuseUnappliedCreateKeys(spec) {
  const unapplied = Object.keys(spec ?? {}).filter((k) => !CREATE_KEYS.has(k));
  if (!unapplied.length) return;
  const where = unapplied.filter((k) => k in CREATE_ELSEWHERE).map((k) => `${k}: ${CREATE_ELSEWHERE[k]}`);
  throw new IRError('SPEC_KEY_UNAPPLIED',
    `create_convai_agent cannot apply spec key(s) [${unapplied.join(', ')}], and refuses rather than creating an agent `
    + `without them. ${where.length ? `${where.join('; ')}. ` : ''}Nothing was sent. Applicable keys: ${[...CREATE_KEYS].sort().join(', ')}.`);
}

// A response style is inert unless its switch is on, so a caller who names a style without the
// switch gets the switch turned on with it. An explicit aiResponseLengthEnabled always wins.
function responseStyleFields(ir) {
  const out = {};
  if (ir.responseLength !== undefined) out.responseLength = ir.responseLength;
  if (ir.aiResponseLengthEnabled !== undefined) out.aiResponseLengthEnabled = ir.aiResponseLengthEnabled;
  else if (ir.responseLength !== undefined) out.aiResponseLengthEnabled = true;
  return out;
}

// THE SUMMARY IS SENT WHOLE. The PUT validates every inner field of `summary`, so a partial one is
// refused field by field — {enabled:false} alone answered 422 "summary.inactivity should not be
// empty", "summary.minimumMessages should not be empty", … (designated test sub-account, 2026-09-26).
// The authored keys are laid over the stored (or default) summary, emailNotifications one level
// deeper, and an ENABLED summary must name a workflow: the server answered "summary.workflowIds
// should not be empty" / "must be a UUID" to an enable without one.
export function mergeSummary(base, patch) {
  if (patch === undefined) return base;
  const b = base && typeof base === 'object' && !Array.isArray(base) ? base : {};
  const merged = { ...b, ...patch };
  if (patch.emailNotifications !== undefined) {
    merged.emailNotifications = { ...(b.emailNotifications ?? {}), ...patch.emailNotifications };
  }
  if (patch.inactivity !== undefined) merged.inactivity = { ...(b.inactivity ?? {}), ...patch.inactivity };
  if (merged.enabled === true && !(Array.isArray(merged.workflowIds) && merged.workflowIds.length > 0)) {
    throw new IRError('SCHEMA',
      'an enabled summary needs summary.workflowIds with at least one PUBLISHED workflow id (a UUID): the server '
      + 'refuses the enable without one. The picker offers published workflows only.');
  }
  return merged;
}

// Live-verified 422 gap: POSTing a humanHandOver action without `details.enabled` /
// `details.triggerCondition` / `details.reactivateEnabled` is rejected by the API even
// though convai-action.json's request_body carries them. Defaults below match the
// capture's values for the two boolean flags; `triggerCondition` has no sane default (it's
// the bot's own decision trigger text) so it's required and length-validated instead.
//
// Second live-verified 422 gap (found re-testing the fix above, 2026-07-11): the API also
// requires `details.sleepTime` / `details.sleepTimeUnit` (number 1-30 / enum
// days|hours|minutes) for humanHandOver, even though it's unrelated to the handover
// semantics — it was present in convai-action.json's request_body all along
// (sleepTime: 8, sleepTimeUnit: "hours") but had been dropped from the defaults here.
// Third live-verified 422 gap (found 2026-07-15): the API now also REQUIRES
// `details.handoverType` (enum below) on humanHandOver — the first POST without it 422'd.
// It classifies WHY the bot hands off. Default 'custom' pairs with the always-present
// free-text triggerCondition (the bot's own decision text); override per intent.
export const HANDOVER_TYPES = ['contactRequest', 'lackOfInformation', 'failedToResolveIssue', 'custom'];
const HUMAN_HANDOVER_DETAIL_DEFAULTS = {
  enabled: true,
  reactivateEnabled: false,
  sleepTime: 8,
  sleepTimeUnit: 'hours',
  handoverType: 'custom',
};
const TRIGGER_CONDITION_MIN = 10;
const TRIGGER_CONDITION_MAX = 500;

function buildHumanHandOverDetails(details) {
  const triggerCondition = details.triggerCondition;
  if (
    typeof triggerCondition !== 'string' ||
    triggerCondition.length < TRIGGER_CONDITION_MIN ||
    triggerCondition.length > TRIGGER_CONDITION_MAX
  ) {
    throw new IRError(
      'SCHEMA',
      `humanHandOver action.details.triggerCondition must be a string between ${TRIGGER_CONDITION_MIN} and ${TRIGGER_CONDITION_MAX} chars (API-required; live-verified 422 without it), got: ${JSON.stringify(triggerCondition)}`,
    );
  }
  if (details.handoverType !== undefined && !HANDOVER_TYPES.includes(details.handoverType)) {
    throw new IRError(
      'SCHEMA',
      `humanHandOver action.details.handoverType must be one of ${HANDOVER_TYPES.join(', ')} (API-required; live-verified 422 without it, 2026-07-15), got: ${JSON.stringify(details.handoverType)}`,
    );
  }
  return { ...HUMAN_HANDOVER_DETAIL_DEFAULTS, ...details };
}

// --- Verified action-type detail builders ---------------------------------------
// Ground truth: research/ai-agents-internal/captures/convai-actions-all.json
// (captured 2026-07-11, POST /ai-employees/actions against a real test agent). Each
// builder validates the fields the capture's `requiredFieldsUI` (or, where the UI ships
// a pre-built default scenario needing only its enable toggle, the task's explicit
// required-field list) marks required, then merges the caller's details over the
// capture's literal default values for every optional field.

// appointmentBooking: only calendarId gated the modal's Proceed button (no asterisk
// shown, but functionally required — see the capture's requiredFieldsUI note). Every
// other field is an advanced-options toggle, defaulted to its captured off/null value.
const APPOINTMENT_BOOKING_DETAIL_DEFAULTS = {
  calendarActionType: 'single',
  onlySendLink: false,
  triggerWorkflow: false,
  workflowIds: null,
  sleepAfterBooking: false,
  sleepTimeUnit: null,
  sleepTime: null,
  transferBot: false,
  transferEmployee: null,
  cancelEnabled: false,
  rescheduleEnabled: false,
};

// Calendar modes, as the booking modal saves them (aiEmployeesApp d510c8@216557):
//   single    calendarId
//   multiple  calendarIds [{id, triggerCondition}] (1–50) + aiDescription (required) + fallbackCalendar / fallbackCalendarId
// The modal's third mode, "service" (calendarIds of service ids from GET /calendars/services), is REFUSED: the designated
// test sub-account has no calendar service, so it has never been executed live (coordinator ruling 2026-09-29).
export const CALENDAR_ACTION_TYPES = ['single', 'multiple'];
const MULTI_CALENDAR_MAX = 50;

function buildAppointmentBookingDetails(details) {
  const type = details.calendarActionType ?? 'single';
  if (type === 'service') {
    throw new IRError('SPEC_KEY_UNAPPLIED', 'appointmentBooking calendarActionType "service" is not written by this tool (never executed '
      + 'live: no calendar service to test against). The modal saves calendarIds [{id: <service id from GET /calendars/services>, '
      + 'triggerCondition: ""}] plus aiDescription: send it with raw_request POST /ai-employees/actions and read the action back. Nothing was sent.');
  }
  if (!CALENDAR_ACTION_TYPES.includes(type)) {
    throw new IRError('SCHEMA', `appointmentBooking details.calendarActionType must be one of ${CALENDAR_ACTION_TYPES.join(', ')}, got ${JSON.stringify(type)}`);
  }
  if (type === 'single') {
    if (typeof details.calendarId !== 'string' || details.calendarId.length === 0) {
      throw new IRError(
        'SCHEMA',
        `appointmentBooking action.details.calendarId is required (gates the calendar-selection step; convai-actions-all.json), got: ${JSON.stringify(details.calendarId)}`,
      );
    }
    for (const k of ['calendarIds', 'aiDescription', 'fallbackCalendar', 'fallbackCalendarId']) {
      if (details[k] !== undefined) throw new IRError('SCHEMA', `appointmentBooking details.${k} belongs to calendarActionType multiple; this action is single`);
    }
    return { ...APPOINTMENT_BOOKING_DETAIL_DEFAULTS, ...details };
  }
  if (details.calendarId !== undefined) {
    throw new IRError('SCHEMA', `appointmentBooking details.calendarId is the single-calendar field; a ${type} action lists calendarIds`);
  }
  const ids = details.calendarIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > MULTI_CALENDAR_MAX) {
    throw new IRError('SCHEMA', `appointmentBooking (${type}) details.calendarIds must list 1–${MULTI_CALENDAR_MAX} calendar ids`);
  }
  const calendarIds = ids.map((x, i) => {
    const entry = typeof x === 'string' ? { id: x } : x;
    if (!entry || typeof entry.id !== 'string' || !entry.id) throw new IRError('SCHEMA', `appointmentBooking details.calendarIds[${i}] needs an id`);
    if (entry.triggerCondition !== undefined && typeof entry.triggerCondition !== 'string') {
      throw new IRError('SCHEMA', `appointmentBooking details.calendarIds[${i}].triggerCondition must be a string`);
    }
    return { id: entry.id, triggerCondition: entry.triggerCondition ?? '' };
  });
  if (typeof details.aiDescription !== 'string' || !details.aiDescription.trim()) {
    throw new IRError('SCHEMA', `appointmentBooking (${type}) details.aiDescription is required: it tells the bot how to choose (the modal will not proceed without it)`);
  }
  const out = { ...APPOINTMENT_BOOKING_DETAIL_DEFAULTS, ...details, calendarActionType: type, calendarIds };
  out.fallbackCalendar = details.fallbackCalendar === true;
  if (out.fallbackCalendar && (typeof details.fallbackCalendarId !== 'string' || !details.fallbackCalendarId)) {
    throw new IRError('SCHEMA', 'appointmentBooking details.fallbackCalendar:true needs fallbackCalendarId');
  }
  out.fallbackCalendarId = out.fallbackCalendar ? details.fallbackCalendarId : null;
  return out;
}

// triggerWorkflow: workflowIds + triggerCondition are both marked required-with-asterisk
// in the capture (`name (Action name *)`, `workflowIds *`, `triggerCondition *`). name is
// the top-level action.name, already validated by compileConvaiAction. No optional
// fields observed for this type — nothing to default.
function buildTriggerWorkflowDetails(details) {
  if (!Array.isArray(details.workflowIds) || details.workflowIds.length === 0) {
    throw new IRError(
      'SCHEMA',
      `triggerWorkflow action.details.workflowIds must be a non-empty array (API-required per convai-actions-all.json), got: ${JSON.stringify(details.workflowIds)}`,
    );
  }
  if (typeof details.triggerCondition !== 'string' || details.triggerCondition.length === 0) {
    throw new IRError(
      'SCHEMA',
      `triggerWorkflow action.details.triggerCondition is required (API-required per convai-actions-all.json), got: ${JSON.stringify(details.triggerCondition)}`,
    );
  }
  return { ...details };
}

// updateContactField ("Contact Info" in the UI): contactFieldId + description are both
// marked required-with-asterisk in the capture. contactUpdateExamples is an array left
// empty by default; contactFieldName/contactFieldDataType/contactFieldKey are UI-derived
// from the picked field and passed through as given (no sane default — they describe
// whichever field the caller picked).
const UPDATE_CONTACT_FIELD_DETAIL_DEFAULTS = {
  contactUpdateExamples: [],
};

function buildUpdateContactFieldDetails(details) {
  if (typeof details.contactFieldId !== 'string' || details.contactFieldId.length === 0) {
    throw new IRError(
      'SCHEMA',
      `updateContactField action.details.contactFieldId is required (API-required per convai-actions-all.json), got: ${JSON.stringify(details.contactFieldId)}`,
    );
  }
  if (typeof details.description !== 'string' || details.description.length === 0) {
    throw new IRError(
      'SCHEMA',
      `updateContactField action.details.description is required (API-required per convai-actions-all.json), got: ${JSON.stringify(details.description)}`,
    );
  }
  return { ...UPDATE_CONTACT_FIELD_DETAIL_DEFAULTS, ...details };
}

// stopBot: the capture's only required-with-asterisk field is `name` (the top-level
// action.name, already validated). GHL ships this action with one pre-built, pre-filled
// scenario ("Goodbye Detection") that only needs its enable toggle switched on — these
// defaults reproduce that pre-built scenario's literal values.
const STOP_BOT_DETAIL_DEFAULTS = {
  stopBotDetectionType: 'Goodbye',
  stopBotTriggerCondition: 'When the contact says goodbye or similar phrases ',
  finalMessage: 'Thank you for your time, Have a nice day.',
  reactivateEnabled: true,
  sleepTimeUnit: 'hours',
  sleepTime: 24,
  stopBotExamples: ['Bye', 'Goodbye', 'Thank you! have a nice day'],
  enabled: true,
  tags: ['stop bot'],
};

// The server needs at least two examples: one answered 422 "details.At least 2 examples are necessary"
// (designated test sub-account, 2026-09-26). Refused here so a create does not leave an agent behind
// without its Stop Bot.
function buildStopBotDetails(details) {
  const merged = { ...STOP_BOT_DETAIL_DEFAULTS, ...details };
  if (!Array.isArray(merged.stopBotExamples) || merged.stopBotExamples.length < 2) {
    throw new IRError('SCHEMA',
      `stopBot action.details.stopBotExamples needs at least 2 examples (server-enforced), got: ${JSON.stringify(merged.stopBotExamples)}`);
  }
  return merged;
}

// transferBot: the capture's UI-required-with-asterisk field is only `name`, but
// transferToBot (the target bot's employeeId) is what makes the action functional at
// all — the task spec calls it out as required, so it's validated here even though the
// UI didn't mark it with a visible asterisk (GHL ships it pre-filled with the location's
// primary bot, same "pre-built default scenario" pattern as stopBot).
const TRANSFER_BOT_DETAIL_DEFAULTS = {
  transferBotExamples: [],
  transferBotType: 'Default',
  enabled: true,
  transferBotTriggerCondition: "If bot doesn't know the answer",
};

function buildTransferBotDetails(details) {
  if (typeof details.transferToBot !== 'string' || details.transferToBot.length === 0) {
    throw new IRError(
      'SCHEMA',
      `transferBot action.details.transferToBot is required (target bot employeeId; convai-actions-all.json), got: ${JSON.stringify(details.transferToBot)}`,
    );
  }
  return { ...TRANSFER_BOT_DETAIL_DEFAULTS, ...details };
}

// advancedFollowup ("Auto Followup" in the UI): the capture's only required-with-asterisk
// field is `name` (top-level, already validated). Ships with a pre-built
// "Contact Stopped Replying" scenario (one followupSequence step, AI-authored message)
// that only needs its enable toggle switched on.
const ADVANCED_FOLLOWUP_DETAIL_DEFAULTS = {
  enabled: true,
  scenarioId: 'contactStoppedReplying',
  followupSequence: [
    { id: 1, followupTime: 15, followupTimeUnit: 'minutes', aiEnabledMessage: true, customMessage: null, workflowId: null, triggerWorkflow: false },
  ],
};

function buildAdvancedFollowupDetails(details) {
  return { ...ADVANCED_FOLLOWUP_DETAIL_DEFAULTS, ...details };
}

// Dispatch on action.type. Merges user-provided `details` over API-required/capture-
// grounded defaults for every VERIFIED_ACTION_TYPES entry (convai-ir.mjs). Any other
// (unlisted) type has no capture backing it — it stays pure passthrough rather than risk
// inventing fields the API doesn't expect.
function buildActionDetails(action) {
  const details = action.details ?? {};
  switch (action.type) {
    case 'humanHandOver': return buildHumanHandOverDetails(details);
    case 'appointmentBooking': return buildAppointmentBookingDetails(details);
    case 'triggerWorkflow': return buildTriggerWorkflowDetails(details);
    case 'updateContactField': return buildUpdateContactFieldDetails(details);
    case 'stopBot': return buildStopBotDetails(details);
    case 'transferBot': return buildTransferBotDetails(details);
    case 'advancedFollowup': return buildAdvancedFollowupDetails(details);
    default: return details; // unverified type — passthrough, no defaults injected
  }
}

// POST /ai-employees/actions — body: {employeeId, locationId, type, name, details}
// (convai-action.json). `agentId` defaults to null: at the point compileConvaiAgent()
// assembles these, the agent does not exist yet (employeeId is server-assigned on the
// create response) — the orchestrator must patch the real id into each action body
// after issuing the create request, before POSTing the actions. Call this directly with
// a known `agentId` to compile an action against an already-existing agent.
export function compileConvaiAction(action, { agentId = null, locationId } = {}) {
  if (!action || typeof action !== 'object') throw new IRError('SCHEMA', 'action must be an object');
  if (typeof action.type !== 'string' || !action.type) throw new IRError('SCHEMA', 'action.type is required');
  if (typeof action.name !== 'string' || !action.name) throw new IRError('SCHEMA', 'action.name is required');
  if (action.details !== undefined && (typeof action.details !== 'object' || action.details === null))
    throw new IRError('SCHEMA', 'action.details must be an object when present');
  const body = {
    employeeId: agentId,
    locationId,
    type: action.type,
    name: action.name,
    details: buildActionDetails(action),
  };
  return { method: 'POST', path: '/ai-employees/actions', body };
}

// POST /ai-employees/employees — full create. Returns the create descriptor plus the
// (employeeId-less) action descriptors for anything in ir.actions[].
// THE UI-SAVE RULE TABLE — the tier between "the API 422s" and "the API accepts but the write is
// inert". These bodies are accepted over the API and the UI then REFUSES to save the agent, so an
// operator who opens it can change nothing until the missing field is supplied. Ported verbatim
// from the shipped validator strings (conversation-ai-2026-08-25/i18n/cai-validators.json).
//
// The tone rule is bot-type-split because the bundle carries BOTH
//   "Personality, Instructions, and Goal should not be empty."
//   "Personality, Instructions, Goal, and Tone should not be empty."
// Only the second names Tone, so an empty tone list is a hard block for the flow builder and an
// advisory everywhere else until a live differential says otherwise.
const WAIT_BOUNDS = { seconds: [1, 21600], minutes: [1, 360], hours: [1, 6] };

export function uiSaveViolations(body, botType) {
  const v = [];
  const push = (field, rule, msg) => v.push({ field, rule, msg });
  if (!Array.isArray(body.channels) || !body.channels.length) push('channels', 'selectChannel', 'Please select at least one channel');
  // The current builder validates the ONE prompt (fullPrompt, "promptRequired", AB/853927@572046); the three-field rule
  // belongs to the legacy editor and would flag every fullPrompt agent.
  for (const f of nonEmpty(body.fullPrompt) ? [] : ['personality', 'goal', 'instructions']) {
    if (typeof body[f] !== 'string' || !body[f].trim()) {
      push(f, 'notEmpty', 'Personality, Instructions, and Goal should not be empty.');
    }
  }
  // A prompt bot has no tones: HighLevel refuses them there (applyBotTypeCleanup takes them out), so their absence is no fault of it.
  if (botType !== 'PROMPT_BASED_BOT' && (!Array.isArray(body.tones) || !body.tones.length)) {
    push('tones', 'toneEmpty', 'Personality, Instructions, Goal, and Tone should not be empty.');
  }
  if (Array.isArray(body.tones) && body.tones.length > 3) push('tones', 'errorMaxTones', 'You can select maximum of 3 tones.');
  const unit = body.waitTime?.unit ?? body.wait?.unit;
  const value = body.waitTime?.value ?? body.wait?.value;
  const bounds = WAIT_BOUNDS[unit];
  if (bounds && typeof value === 'number' && (value < bounds[0] || value > bounds[1])) {
    push('waitTime', `${unit}Error`, `Wait time must be between ${bounds[0]} and ${bounds[1]} ${unit}`);
  }
  return v;
}

// A violation is fatal only where it is PROVEN fatal. Everything else warns, because refusing a
// body the UI would in fact accept is its own kind of wrong.
const FATAL_FOR_FLOW_BOT = new Set(['toneEmpty', 'errorMaxTones', 'selectChannel']);

export function compileConvaiAgent(ir, { locationId, warn, allowUiUnsaveable, defaultModel } = {}) {
  if (ir?.botType === V2) {
    throw new IRError('V2_CREATE_UNSUPPORTED', `create_convai_agent does not create ${V2} agents: GHL makes one as an employee `
      + `plus an agent-studio agent and version (two creates), and only the editor's create was captured. ${V2_EDITOR} Nothing was sent.`);
  }
  refuseUnappliedCreateKeys(ir);
  checkEmailCreate(ir);
  const norm = parseConvaiIR(ir);
  // THE PRIMARY AGENT IS LOCATION-WIDE. The builder's "Set as Primary" hands the location's inbound messages to this
  // agent and moves the old primary's contacts to it, and it is hidden when channelManagement is on. It is never
  // written by this tool (coordinator ruling 2026-09-29: not provable on the sandbox without moving another team's agent).
  if (norm.isPrimary === true) {
    throw new IRError('SPEC_KEY_UNAPPLIED',
      'isPrimary:true is refused: the primary agent is location-wide; setting it can unseat the current primary. Set it in '
      + 'the Conversation AI UI (Settings → primary agent). Nothing was sent.');
  }
  const botType = norm.botType ?? 'PROMPT_BASED_BOT';
  if (norm.fullPrompt !== undefined) {
    if (botType !== 'PROMPT_BASED_BOT') {
      throw new IRError('SPEC_KEY_UNAPPLIED', `fullPrompt is the prompt bot's builder field; this spec is ${botType}. Nothing was sent.`);
    }
    const alsoFields = PROMPT_KEYS.filter((k) => norm[k] !== undefined);
    if (alsoFields.length) {
      throw new IRError('FULLPROMPT_OWNS_PROMPT',
        `the spec sets fullPrompt AND [${alsoFields.join(', ')}], which is ambiguous: the bot answers from fullPrompt once it is `
        + 'stored, not from the three fields (live 2026-09-29). Nothing was sent. Pass the whole prompt as fullPrompt '
        + '(the builder writes "## Personality … ## Goal … ## Instructions …"), or the three fields without it.');
    }
  }
  // bl-181: on a prompt bot the booking switches live on the appointmentBooking ACTION (the builder strips the agent-level
  // pair for every bot type but the flow bot).
  const bookingSwitches = ['cancelEnabled', 'rescheduleEnabled'].filter((k) => norm[k] !== undefined);
  if (bookingSwitches.length && botType !== 'FLOW_BUILDER_BOT') {
    throw new IRError('SPEC_KEY_UNAPPLIED',
      `[${bookingSwitches.join(', ')}] are agent-level only on a FLOW_BUILDER_BOT; this spec is ${botType}. On a prompt bot set `
      + 'details.cancelEnabled / details.rescheduleEnabled on the appointmentBooking action in actions[] (a bot with the action '
      + 'flag on reschedules, live 2026-09-25). Nothing was sent.');
  }
  // THE SAME BOT-TYPE CLEANUP THE UPDATE PATH RUNS. It existed here only on update, so the CREATE
  // sent `tones` for a PROMPT_BASED_BOT and the server refused the whole call:
  // `422 "tones is only allowed when bot type is FLOW_BUILDER_BOT"` — every prompt-bot creation
  // through this tool failed (live, designated test sub-account, 2026-09-07). buildCreateBody
  // fills defaults for the full field set, so the filter has to run after it, exactly as on update.
  const rawBody = buildCreateBody(norm, { locationId, defaultModel });
  const body = applyBotTypeCleanup(rawBody);
  // The other way round: a bot of steps takes no model. Live 28 December 2026: 422 "llm is only allowed when bot type is PROMPT_BASED_BOT", for the whole create (bl-1713).
  if (body.botType === 'FLOW_BUILDER_BOT') delete body.llm;
  // Dropped keys are NAMED, never silently removed — the same doctrine the edit ops follow. A
  // caller who authored tones on a prompt bot asked for something this bot type cannot carry.
  for (const k of Object.keys(rawBody)) {
    if (k in body || norm[k] === undefined) continue;
    warn?.(`BOT_TYPE_KEY: '${k}' is not accepted for botType '${body.botType}' and was dropped — `
      + `the server refuses the whole create otherwise ("${k} is only allowed when bot type is ${k === 'llm' ? 'PROMPT_BASED_BOT"); the steps of a flow bot choose their own models' : 'FLOW_BUILDER_BOT")'}.`);
  }
  // A prompt bot created with NO goal, personality or instructions cannot be updated afterwards:
  // every PUT answers 500 "Something went wrong", even one that adds a goal, and some of its fields
  // land anyway (name and channels changed under a 500). Any ONE of the three is enough (live,
  // designated test sub-account 2026-09-25: goal-only, personality-only and instructions-only
  // agents all updated clean; the agent with none refused every update).
  // A fullPrompt counts: the builder itself creates prompt bots with the three fields "" and the prompt in fullPrompt.
  if (body.botType !== 'FLOW_BUILDER_BOT' && !nonEmpty(body.fullPrompt) && !PROMPT_KEYS.some((k) => nonEmpty(body[k]))) {
    throw new IRError('MISSING_FIELD',
      'a prompt-based agent needs a prompt: fullPrompt (the current builder\'s single prompt), or at least one of goal, '
      + 'personality or instructions. Created with none, GHL answers 500 to every later update of the agent, and some of '
      + 'that update still lands.');
  }
  const violations = uiSaveViolations(body, body.botType);
  const fatal = body.botType === 'FLOW_BUILDER_BOT' ? violations.filter((x) => FATAL_FOR_FLOW_BOT.has(x.rule)) : [];
  if (fatal.length && allowUiUnsaveable !== true) {
    throw new IRError('UI_SAVE_BLOCKED',
      `this agent would be created over the API and then be UNSAVEABLE from the UI: `
      + fatal.map((x) => `${x.field} — ${x.msg}`).join('; ')
      + '. Fix the field, or pass allowUiUnsaveable:true to create it anyway.');
  }
  for (const x of violations) {
    if (fatal.includes(x)) continue;
    warn?.(`UI_SAVE: ${x.field} — ${x.msg} (the API accepts this body; the UI will refuse to save the agent)`);
  }
  const create = { method: 'POST', path: '/ai-employees/employees', body };
  const actions = (norm.actions ?? []).map((a) => compileConvaiAction(a, { agentId: null, locationId }));
  for (const { body: a } of actions) if (a.type === 'humanHandOver' && a.details?.enabled !== false && !a.details?.assignToUserId) warn?.(`HANDOVER_TO_NOBODY: action "${a.name}" names no user. HighLevel stores it, but live it never ran without a user (0 of 4, 2026-12-24); with one it ran (2026-12-28). Ask which team member gets the talk and set details.assignToUserId; skipAssignToUser:false makes this person the owner of the contact.`);
  return { create, actions, authHeader: AUTH_HEADER, needsModel: needsModel(norm) && !defaultModel };
}

// IR key -> wire key, for the scalar fields a partial update may touch directly.
const UPDATE_FIELD_MAP = {
  name: 'employeeName',
  mode: 'mode',
  channels: 'channels',
  personality: 'personality',
  goal: 'goal',
  instructions: 'instructions',
  autoPilotMaxMessages: 'autoPilotMaxMessages',
  knowledgeBaseIds: 'knowledgeBaseIds',
  knowledgeBaseTriggers: 'knowledgeBaseTriggers',
  tones: 'tones',
  summary: 'summary',
  respondToImages: 'respondToImages',
  respondToAudio: 'respondToAudio',
  botType: 'botType',
  isObjectiveBuilderEnabled: 'isObjectiveBuilderEnabled',
  objectiveBuilderWorkflowId: 'objectiveBuilderWorkflowId',
  businessName: 'businessName',
  llm: 'llm',
  responseLength: 'responseLength',
  aiResponseLengthEnabled: 'aiResponseLengthEnabled',
  // The 2026-10 wave (W5a): each object sent whole as authored (checks in convai-ir.mjs). richElementSettings is
  // prompt-bot only, enforced below against the stored bot type.
  outboundOpeningMessage: 'outboundOpeningMessage',
  outboundDisclaimer: 'outboundDisclaimer',
  richElementSettings: 'richElementSettings',
};

// PUT /ai-employees/employees/:agentId takes a PARTIAL body. Measured 2026-10-30 with the at-risk booleans set AWAY
// from default first (knowledge sniffs/convai-wave-2026-10-29/live-partial-put-booleans.json): it MERGES on prompt,
// V1 flow and V2 agents. A reset of cancelEnabled/rescheduleEnabled was reported on 2026-08-28 (F5-04) and did not
// reproduce; what differed then is not known. compileConvaiUpdate (below) is the bare partial compiler, used only by
// compileLinkFlowWorkflow; update_convai_agent uses the read-merge-write compileConvaiUpdateFromRecord, which is safe
// either way. Only keys present on `partialIr` are emitted; no defaults (unlike create).
// THE UI'S OWN PRE-PUT CLEANUP, ported verbatim from useAIEmployee's `eo`
// (conversation-ai-2026-08-25/js/ai-employees.9a1987ebd670b158.js):
//
//   botType !== FLOW_BUILDER_BOT  -> delete cancelEnabled, rescheduleEnabled, tones
//   botType === FORM_BASED_BOT    -> delete personality, goal
//   otherwise                     -> delete skipIfAlreadyFilled, botInitialMessage, steps,
//                                    notificationSettings, brandId; prune empty llm.primary /
//                                    llm.secondary, and drop llm entirely when both are empty
//
// Sending a field the UI strips for this bot type is the same off-dialect guess that produced
// every other accepted-but-inert defect in this programme.
const FLOW_ONLY_KEYS = ['cancelEnabled', 'rescheduleEnabled', 'tones'];
const NON_FORM_KEYS = ['skipIfAlreadyFilled', 'botInitialMessage', 'steps', 'notificationSettings', 'brandId'];
// Keys GET returns that the update DTO REFUSES. The first eight are ordinary server metadata; the
// last three are the ones that made a read-merge-write impossible. `employeeType` and `errors`
// come back on every agent GET and 422 the PUT, so replaying them meant update_convai_agent could
// not touch a FLOW_BUILDER_BOT at all -- it failed safely, having written nothing, and the update
// had to be done by hand (R-21; the record shape re-read live 2026-09-02). `isDeleted` is the same
// class and is NOT covered by `deleted`.
// `rootParentAgentId` is minted by the UI's Duplicate and is likewise read-only (R-59).
// `workingHours` and `steps` are READ-ONLY PROJECTIONS the GET returns and the PUT's DTO refuses
// outright — `422 "property workingHours should not exist"` — so a read-merge-write that echoed
// them could not write ANY agent whose GET carried them (R-143, D-68: every agent-level edit on
// an agent with `workingHours: null` failed; the mode switch in backlog 28 failed the same way).
// The raw recipe that works strips exactly these two alongside the keys already listed here.
// `builtWithAi` came on 2026-12-24 and stopped every change of every chat bot (bl-1606). The next such key is left out by the save itself
// (mcp-internal/core/left-out.mjs), so this list only saves a request.
const SERVER_KEYS = new Set(['id', '_id', 'dateAdded', 'dateUpdated', 'createdAt', 'updatedAt', 'deleted', 'traceId',
  'employeeType', 'errors', 'isDeleted', 'rootParentAgentId', 'workingHours', 'steps', 'builtWithAi']);

// Keys the GET returns as `{}` when unconfigured and the PUT then refuses field by field. See
// compileConvaiUpdateFromRecord for the measurement; `promptId` is not here because it is a real
// id the write rail accepts.
const EMPTY_OBJECT_REFUSED_KEYS = ['summary', 'emailSettings'];

// The editor moved to ai/agent-builder (build 872, captured 2026-10-29:
// analysis/2026-10-29-plugin-improvement-recon/conversation-ai-bundles/bundles/agentBuilderApp-872/
// static_js_async_agent-builder.b09001e57c95de06.js, the save function `X`). Its cleanup adds three rules
// before the ones above:
//   isOutboundEnabled (a LOCATION feature flag, not an agent field) off -> delete outboundOpeningMessage, outboundDisclaimer
//   not (PROMPT_BASED_BOT and richElementSettings set)                  -> delete richElementSettings
//   isChannelManagementEnabled off and no "Email" in channels           -> delete emailWaitTime, emailWaitTimeUnit, emailSettings
// The two flags come from the account, so they are `flags` here. A flag we were not given is UNKNOWN, and its rule
// is skipped: the old behaviour, not a guess. The editor also blanks personality/goal/instructions on every save;
// that is NOT ported: beside a fullPrompt "" clears nothing (see GHL_DEFAULT_PROMPTS), and blanking a legacy three-field agent is unproven.
const OUTBOUND_KEYS = ['outboundOpeningMessage', 'outboundDisclaimer'];
const EMAIL_KEYS = ['emailWaitTime', 'emailWaitTimeUnit', 'emailSettings'];

/**
 * The keys of the save that were seen to go ALONE on a prompt bot: the new value was stored, and no other field of the read moved. Live 2026-12-24
 * (runs look-bot-fields-fb9s, look-bot-part-6huk and xkef); mode on and off 2026-10-29, respondToImages 2026-10-30 (sniffs/convai-wave-2026-10-29:
 * live-outbound-runtime-L5-L7.json, calls 6 and 12; live-partial-put-booleans.json).
 * A change that names only these sends only these: it cannot write over what another person changed meanwhile, a key that only the read has cannot
 * stop it, and a save without fullPrompt does not make HighLevel fill the three old texts. For any other key the whole record goes, as before.
 * A key gets in here after a live look with a NEW value, and not before. llm and summary go whole: HighLevel drops what is left out of llm (bl-1609),
 * and refuses a part of a summary.
 */
export const SENT_ALONE = new Set(['employeeName', 'businessName', 'mode', 'autoPilotMaxMessages', 'llm', 'summary', 'waitTime', 'waitTimeUnit', 'sleepEnabled', 'sleepOnManualMessage',
  'sleepOnWorkflowMessage', 'sleepTime', 'sleepTimeUnit', 'fullPrompt', ...PROMPT_KEYS, 'respondToImages']);
/** Together only: the switch is refused without a length (422), and a length is not stored while the switch is off (live 2026-12-24). Both alone: not looked at. */
const STYLE_KEYS = ['responseLength', 'aiResponseLengthEnabled'];
/** These go with the whole record, and the read of a bot shows them when they hold something (bl-1615). */
const SHOWN_KEYS = ['channels', 'knowledgeBaseIds', 'knowledgeBaseTriggers', 'respondToAudio'];

export function applyBotTypeCleanup(body, flags = {}) {
  const b = { ...body };
  const { isOutboundEnabled, isChannelManagementEnabled } = flags ?? {};
  if (isOutboundEnabled === false) for (const k of OUTBOUND_KEYS) delete b[k];
  if (!(b.botType === 'PROMPT_BASED_BOT' && b.richElementSettings)) delete b.richElementSettings;
  if (isChannelManagementEnabled === false && !(Array.isArray(b.channels) && b.channels.includes('Email'))) {
    for (const k of EMAIL_KEYS) delete b[k];
  }
  if (b.botType !== 'FLOW_BUILDER_BOT') for (const k of FLOW_ONLY_KEYS) delete b[k];
  if (b.botType === 'FORM_BASED_BOT') {
    delete b.personality; delete b.goal;
  } else {
    for (const k of NON_FORM_KEYS) delete b[k];
    if (b.llm) {
      const llm = { ...b.llm };
      if (!llm.primary) delete llm.primary;
      if (!llm.secondary) delete llm.secondary;
      if (!llm.primary && !llm.secondary) delete b.llm; else b.llm = llm;
    }
  }
  return b;
}

// READ-MERGE-WRITE. `PUT /ai-employees/employees/:agentId` takes a partial body. It MERGED on 2026-10-30 with
// non-default booleans set first (live-partial-put-booleans.json); a reset of cancelEnabled/rescheduleEnabled was
// reported 2026-08-28 (F5-04) and did not reproduce. The prompt-bot editor PUTs the whole record, and so do we: the
// read-merge-write is kept because it is safe whichever of the two is true.
//
// EXCEPT FLOW_BUILDER_BOT_V2: the only V2 employee write ever captured is the V2 editor's partial
// {locationId, cancelEnabled, rescheduleEnabled} (ui-capture-10-flowv2.json), and a whole-record PUT on V2 was never
// measured. So V2 gets exactly that body and nothing else; every other spec key is refused (V2_KEY_REFUSED).
//
// `collateralKeys` is every writable key this update does NOT set — the keys the caller must
// prove unchanged after the write, which is the only way to know a reset did not happen.
export function compileConvaiUpdateFromRecord(current, partialIr, { agentId, locationId, gone = [] } = {}) {
  if (!agentId) throw new IRError('MISSING_FIELD', 'compileConvaiUpdateFromRecord requires agentId');
  if (!current || typeof current !== 'object' || Array.isArray(current)) {
    throw new IRError('SCHEMA',
      'compileConvaiUpdateFromRecord requires the CURRENT record — GET it first. The update is a read-merge-write: '
      + 'a partial PUT merged on 2026-10-30, but a reset of omitted booleans was reported on 2026-08-28.');
  }
  if (current.botType === V2) return compileV2Update(current, partialIr, { agentId, locationId });
  if (partialIr?.botType === V2) {
    throw new IRError('V2_CREATE_UNSUPPORTED', `an agent cannot be turned into a ${V2} agent here: a V2 agent is an employee plus `
      + `an agent-studio agent and version. ${V2_EDITOR} Nothing was sent.`);
  }
  const norm = parseConvaiPartialIR(partialIr);
  checkRichElementSettings(norm.richElementSettings, { botType: norm.botType ?? current.botType ?? 'PROMPT_BASED_BOT' });
  // THE BUILDER NOW SAVES ONE PROMPT. The current Conversation AI builder writes the prompt as a single
  // `fullPrompt` markdown document ("## Personality … ## Goal … ## Instructions …") and sends the three
  // fields as "". Once `fullPrompt` is stored the bot answers from it (live 2026-09-29: a trial reply carried
  // the fullPrompt marker while `instructions` held another). HighLevel ignored other words in the three then, and
  // stored them on 2026-12-24; "" it ignores. Either way an edit of the three is not an edit of what the bot says, so it is refused
  // before sending. What `fullPrompt: ""` does is not measured: an empty one counts as absent and is
  // never written.
  const storedFullPrompt = nonEmpty(current.fullPrompt) ? current.fullPrompt : null;
  const fieldsAsked = PROMPT_KEYS.filter((k) => partialIr?.[k] !== undefined);
  const fullPromptOwns = (message) => Object.assign(new IRError('FULLPROMPT_OWNS_PROMPT', message), { currentFullPrompt: storedFullPrompt });
  if (fieldsAsked.length && fieldsAsked.every((k) => partialIr[k] === '') && (storedFullPrompt || nonEmpty(norm.fullPrompt))) {
    throw fullPromptOwns(`HighLevel ignores an empty text in [${fieldsAsked.join(', ')}] beside a fullPrompt: it clears nothing (live 2026-12-24). Nothing was sent. `
      + 'Leave the three out; what the bot says stands in fullPrompt.');
  }
  if (norm.fullPrompt !== undefined) {
    if (!nonEmpty(norm.fullPrompt)) throw new IRError('SCHEMA', 'fullPrompt must be a non-empty string: the whole prompt, as the builder stores it. An empty one is not written (its effect is unmeasured).');
    if (fieldsAsked.length) {
      throw fullPromptOwns(`the spec sets fullPrompt AND [${fieldsAsked.join(', ')}], which is ambiguous: the bot answers from fullPrompt `
        + 'once it is stored, and not from the three fields. Nothing was sent. Pass the whole prompt as fullPrompt alone.');
    }
    if ((current.botType ?? 'PROMPT_BASED_BOT') !== 'PROMPT_BASED_BOT') {
      throw new IRError('SPEC_KEY_UNAPPLIED', `fullPrompt is the prompt bot's builder field; this agent is ${current.botType}. Nothing was sent.`);
    }
  } else if (storedFullPrompt && fieldsAsked.length) {
    throw fullPromptOwns(`this agent's prompt lives in fullPrompt (the current builder saved it), so the bot answers from fullPrompt, `
      + `not from [${fieldsAsked.join(', ')}] (live 2026-09-29). Nothing was sent. Pass the whole new `
      + 'prompt as spec.fullPrompt; the stored one is returned as currentFullPrompt.');
  }
  // See compileConvaiAgent: a prompt bot stored with none of the three prompt fields 500s on every
  // PUT, including one that supplies them, and the 500 still applies part of the body. Refuse
  // before sending rather than half-write. A stored fullPrompt is a prompt: the builder itself saves
  // such agents with the three fields empty.
  if (current.botType !== 'FLOW_BUILDER_BOT' && !storedFullPrompt && !PROMPT_KEYS.some((k) => nonEmpty(current[k]))) {
    throw new IRError('AGENT_UNUPDATABLE',
      'this agent has no goal, personality or instructions, and GHL answers 500 to every update of such an '
      + 'agent (live 2026-09-25), even one that adds them, while still applying part of the change. Nothing '
      + 'was sent. Give it a prompt in the Conversation AI builder, or create a new agent with at least one of '
      + 'goal, personality or instructions.');
  }
  const isPromptBot = current.botType === 'PROMPT_BASED_BOT';
  if (isPromptBot) checkWhatIsIgnored(current, norm);
  const body = {};
  for (const [k, v] of Object.entries(current)) if (!SERVER_KEYS.has(k) && k !== 'name') body[k] = v;
  // AN EMPTY NESTED OBJECT IS THE SERVER'S "UNSET", AND THE PUT REFUSES IT BACK. The GET returns
  // `summary: {}` and `emailSettings: {}` on an agent that has neither configured; echo either one
  // and the DTO validates its INNER fields and 422s ("summary.enabled must be a boolean value",
  // "summary.minimumMessages must be an integer number", …). Live-proven on the designated test
  // sub-account 2026-09-07: the identical PUT succeeds with the two empty objects dropped, and the
  // read-back shows them still `{}` with every collateral field intact — so dropping them resets
  // nothing. Same class as `workingHours` above, one level in: a key whose stored STATE the write
  // rail cannot accept. Only an EMPTY one is dropped; a configured summary still round-trips, and
  // a caller that sets one still sends it.
  const isEmptyObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0;
  for (const k of EMPTY_OBJECT_REFUSED_KEYS) if (body[k] === null || isEmptyObject(body[k])) delete body[k];
  body.locationId = locationId ?? current.locationId;
  body.employeeName = current.employeeName ?? current.name;

  const setKeys = new Set(['locationId']);
  for (const [irKey, wireKey] of Object.entries(UPDATE_FIELD_MAP)) {
    if (norm[irKey] !== undefined) { body[wireKey] = norm[irKey]; setKeys.add(wireKey); }
  }
  // HighLevel answers 422 to a rule without an id or a place in the row (live 28 December 2026, bl-1713).
  if (norm.knowledgeBaseTriggers !== undefined) body.knowledgeBaseTriggers = normalizeKbTriggers(norm.knowledgeBaseTriggers, Array.isArray(current.knowledgeBaseTriggers) ? current.knowledgeBaseTriggers : []);
  // A new list, and the only rule is the one that HighLevel made from the old list: the rule goes along with the list. Sent back as it was, it would take the new bases off the list again.
  else if (Array.isArray(norm.knowledgeBaseIds) && isRuleOfHighLevel(current.knowledgeBaseTriggers, current.knowledgeBaseIds)) {
    body.knowledgeBaseTriggers = norm.knowledgeBaseIds.length ? [{ ...current.knowledgeBaseTriggers[0], knowledgeBaseIds: norm.knowledgeBaseIds }] : []; setKeys.add('knowledgeBaseTriggers');
  }
  // Laid over the STORED summary, never sent partial (see mergeSummary). An unconfigured agent stores
  // `summary: {}`, which is no base at all, so the create default stands in for it.
  if (norm.summary !== undefined) {
    const stored = current.summary && typeof current.summary === 'object' && Object.keys(current.summary).length ? current.summary : defaultSummary();
    body.summary = mergeSummary(stored, norm.summary);
  }
  for (const [k, v] of Object.entries(responseStyleFields(norm))) { body[k] = v; setKeys.add(k); }
  if (norm.name !== undefined) { body.employeeName = norm.name; setKeys.add('employeeName'); }
  if (norm.fullPrompt !== undefined) { body.fullPrompt = norm.fullPrompt; setKeys.add('fullPrompt'); }
  // A flow bot's agent-level booking switches (the builder keeps them only for FLOW_BUILDER_BOT). On any other bot type
  // they stay unapplied and are refused below with the pointer to the action-level pair.
  const flowBot = (norm.botType ?? current.botType) === 'FLOW_BUILDER_BOT';
  const flowSwitches = flowBot ? ['cancelEnabled', 'rescheduleEnabled'] : [];
  for (const k of flowSwitches) if (norm[k] !== undefined) { body[k] = norm[k]; setKeys.add(k); }
  // `wait` and `sleep` are NOT in UPDATE_FIELD_MAP because they fan out to several wire keys.
  // compileConvaiUpdate (the pre-0.64.0 partial-PUT compiler) handled them here and this
  // read-merge-write replacement did not, so from 0.64.0 until 2026-09-10 a spec carrying either
  // was VALIDATED by parseConvaiPartialIR — which checks both — and then silently dropped. The
  // resulting PUT changed nothing, the read-back found nothing missing because nothing was meant
  // to change, and the tool reported success. Found on a live client account by a peer whose
  // waitTime control probe did not land either, which is what separated "my payload was wrong"
  // from "this path drops payloads".
  if (norm.wait !== undefined) {
    if (norm.wait.value !== undefined) { body.waitTime = norm.wait.value; setKeys.add('waitTime'); }
    if (norm.wait.unit !== undefined) { body.waitTimeUnit = norm.wait.unit; setKeys.add('waitTimeUnit'); }
  }
  if (norm.sleep !== undefined) {
    const sl = norm.sleep;
    if (sl.enabled !== undefined) { body.sleepEnabled = sl.enabled; setKeys.add('sleepEnabled'); }
    if (sl.onManualMessage !== undefined) { body.sleepOnManualMessage = sl.onManualMessage; setKeys.add('sleepOnManualMessage'); }
    if (sl.onWorkflowMessage !== undefined) { body.sleepOnWorkflowMessage = sl.onWorkflowMessage; setKeys.add('sleepOnWorkflowMessage'); }
    if (sl.time !== undefined) { body.sleepTime = sl.time; setKeys.add('sleepTime'); }
    if (sl.timeUnit !== undefined) { body.sleepTimeUnit = sl.timeUnit; setKeys.add('sleepTimeUnit'); }
  }
  // FAIL CLOSED on a spec key this compiler cannot apply. Restoring wait/sleep fixes the two keys
  // that were lost; it does not fix the SHAPE that lost them, which is a compiler that iterates
  // what it knows and never looks at what it was handed. A caller who misspells a key, or reaches
  // for one this rail does not carry, otherwise gets a clean success and no change — the same
  // silent-discard class as an unrecognised node kind.
  const applicable = new Set([...Object.keys(UPDATE_FIELD_MAP), 'wait', 'sleep', 'fullPrompt', ...flowSwitches]);
  const unapplied = Object.keys(partialIr ?? {}).filter((k) => !applicable.has(k));
  if (unapplied.length) {
    const actionsAsked = unapplied.includes('actions');
    const bookingSwitches = unapplied.filter((k) => k === 'rescheduleEnabled' || k === 'cancelEnabled');
    throw new IRError('SPEC_KEY_UNAPPLIED',
      `update_convai_agent cannot apply spec key(s) [${unapplied.join(', ')}], and refuses rather than `
      + 'writing a PUT that silently changes nothing. '
      + (actionsAsked
        ? 'Actions are a SEPARATE resource on this rail: the agent PUT always sends actions:null, the way '
          + 'the UI does, so an action list here would never have landed. Use the action endpoints. '
        : '')
      // bl-181: the caller who reaches for these wants the bot to reschedule/cancel. On a prompt-based
      // bot the UI strips them from the agent (FLOW_ONLY_KEYS); the switch that works is on the
      // appointmentBooking ACTION. Live 2026-09-25: agent-level rescheduleEnabled false + action-level
      // true, and the bot rescheduled in chat.
      + (bookingSwitches.length
        ? `On a prompt-based bot [${bookingSwitches.join(', ')}] live on the appointmentBooking ACTION, not the agent: `
          + 'set details.rescheduleEnabled / details.cancelEnabled on that action (create_convai_agent actions[], '
          + 'or the action endpoints). A bot with the agent-level flag false and the action flag true reschedules. '
        : '')
      + `Applicable keys: ${[...applicable].sort().join(', ')}.`);
  }
  // Actions are their own resource; the record PUT always sends null, as the UI does.
  // WRITE-ONLY: the server stores the real action list and the re-read returns `[]` (or the
  // actions), never the `null` we sent — so holding the read-back to that null reports
  // `mismatches: ["actions"]` on every successful update. Live-proven on the designated test
  // sub-account 2026-09-07: a PUT that demonstrably wrote `personality` was reported
  // AGENT_VERIFY_MISMATCH purely on this key. Same class as the trigger POST's camelCase
  // `workflowId`, which is likewise a write shape absent from the read shape. It stays out of
  // `expected` and out of `collateralKeys` — nothing about it can be verified from this record.
  body.actions = null;
  setKeys.add('actions');
  const writeOnlyKeys = ['actions'];

  // gone: stored models that HighLevel does not offer any more. Sent back, it stores another one in the place (bl-1607), so they stay out.
  if (gone.length && norm.llm === undefined) delete body.llm;
  if (norm.llm !== undefined) body.llm = bothModels(current.llm, norm.llm, gone);

  const cleaned = applyBotTypeCleanup(body);
  const named = Object.keys(cleaned).filter((k) => setKeys.has(k) && k !== 'locationId' && k !== 'actions');
  const isAlone = isPromptBot && named.length > 0 && named.every((k) => SENT_ALONE.has(k));
  const sent = isAlone ? Object.fromEntries(['locationId', ...named].map((k) => [k, cleaned[k]])) : { ...cleaned };
  // Not sent when it stands there already: fullPrompt, because a save that holds it makes HighLevel fill the three old texts, and "" where nothing stands.
  const isThere = (k) => (k === 'fullPrompt' ? Boolean(storedFullPrompt) && sent[k] === current[k] : isPromptBot && setKeys.has(k) && sent[k] === '' && !nonEmpty(current[k]));
  for (const k of ['fullPrompt', ...PROMPT_KEYS]) if (k in sent && isThere(k)) { delete sent[k]; setKeys.delete(k); }

  // Compared after the save: what it does not name. The three always, for HighLevel can fill them. Sent alone, nothing went back, so all that the read holds.
  // The actions in each case: the whole record goes with actions:null, and that has to leave them where they are (bl-1614).
  const others = isAlone ? Object.keys(current).filter((k) => !SERVER_KEYS.has(k)).map((k) => (k === 'name' ? 'employeeName' : k)) : [...Object.keys(cleaned), ...(storedFullPrompt ? ['fullPrompt'] : [])];
  const collateralKeys = [...new Set([...others, ...PROMPT_KEYS, 'actions'])].filter((k) => k === 'actions' || !(setKeys.has(k) || (k === 'llm' && gone.length)));
  return {
    method: 'PUT',
    path: `/ai-employees/employees/${agentId}`,
    body: sent,
    authHeader: AUTH_HEADER,
    collateralKeys,
    writeOnlyKeys: isAlone ? [] : writeOnlyKeys,
    isAlone,
    namesNothing: !named.length,
    // What was named stands there already. A switch that the read does not show is not known, so it goes.
    isEmpty: named.length > 0 && named.every((k) => !setKeys.has(k) || isDeepStrictEqual(cleaned[k], k === 'employeeName' ? current.employeeName ?? current.name : current[k])),
    // The read shows these when they are stored. So a named one that it does not show is not stored. On another kind of bot: the models, when the read had them.
    mustShow: named.filter((k) => SHOWN_KEYS.includes(k) || (isPromptBot ? SENT_ALONE.has(k) || STYLE_KEYS.includes(k) : k === 'llm' && Boolean(current.llm))),
    ...(norm.llm?.secondary === null ? { mustBeGone: ['llm.secondary'] } : {}),
    // Which field the bot answers from after this write: fullPrompt once one is stored, else the three fields.
    promptOwner: storedFullPrompt || nonEmpty(cleaned.fullPrompt) ? 'fullPrompt' : 'fields',
  };
}

/** What HighLevel answers with ok and does not store on a prompt bot (live 2026-12-24, run look-bot-fields-fb9s). */
function checkWhatIsIgnored(current, norm) {
  const empty = PROMPT_KEYS.filter((k) => norm[k] === '' && nonEmpty(current[k]));
  if (empty.length) throw new IRError('SCHEMA', `HighLevel ignores an empty text in [${empty.join(', ')}]: it answers ok and keeps the old one. Nothing was sent. Write the text that shall stand there, or leave the field out.`);
  const { responseLength: length, aiResponseLengthEnabled: isOn } = norm;
  if (isOn === true && length === undefined && !current.responseLength) throw new IRError('SCHEMA', 'HighLevel switches aiResponseLengthEnabled on only together with a length. Nothing was sent. Name responseLength too: concise, balanced, detailed.');
  if (isOn === false && length !== undefined) throw new IRError('SCHEMA', 'HighLevel stores no responseLength while its switch is off. Nothing was sent. Name responseLength alone and the tool switches it on, or aiResponseLengthEnabled:false alone.');
}

/** One model named: the other one of the bot goes with it, for HighLevel drops the one that is left out (bl-1609). One that is gone from its list does not go. */
function bothModels(stored, asked, gone) {
  const kept = Object.fromEntries(['primary', 'secondary'].filter((k) => asked[k] === undefined && stored?.[k] && !gone.includes(stored[k])).map((k) => [k, stored[k]])), llm = { ...kept, ...asked };
  if (llm.secondary === null) delete llm.secondary;      // left out is taken away; the cleanup does not do it for a form bot
  if (!llm.primary && gone.includes(stored?.primary)) throw new IRError('SCHEMA', `HighLevel does not offer the first model of this bot, ${stored.primary}, any more. Nothing was sent. Name llm.primary too.`);
  if (llm.primary && llm.primary === llm.secondary) {
    const [other, place] = asked.primary === undefined ? ['primary', 'first'] : ['secondary', 'second'];
    throw new IRError('SCHEMA', `${llm.primary} is already the ${place} model of this bot, and HighLevel refuses the same one twice. Nothing was sent. Name llm.${other} too.`);
  }
  return llm;
}

// The V2 editor's own employee write, and nothing else (see compileConvaiUpdateFromRecord's header). A switch the spec
// does not name goes with its stored value, as the editor sends both switches' state on every save; one never stored
// goes as false, the state the editor's switch shows for it.
function compileV2Update(current, partialIr, { agentId, locationId }) {
  const keys = Object.keys(partialIr ?? {});
  const refused = keys.filter((k) => !V2_KEYS.includes(k));
  if (refused.length || !keys.length) {
    throw new IRError('V2_KEY_REFUSED',
      `this agent is ${V2}, and update_convai_agent writes only ${V2_KEYS.join(' and ')} on it (the V2 editor's own partial `
      + `PUT, the one V2 employee write that was captured). ${refused.length ? `Refused: [${refused.join(', ')}]. ` : 'The spec names neither. '}`
      + `${V2_EDITOR} A rename touches three records. Nothing was sent.`);
  }
  for (const k of V2_KEYS) {
    if (partialIr[k] !== undefined && typeof partialIr[k] !== 'boolean') throw new IRError('SCHEMA', `${k} must be a boolean. Nothing was sent.`);
  }
  const body = { locationId: locationId ?? current.locationId };
  for (const k of V2_KEYS) body[k] = partialIr[k] !== undefined ? partialIr[k] : current[k] === true;
  const setKeys = new Set(['locationId', ...keys]);
  const collateralKeys = Object.keys(current).filter((k) => !SERVER_KEYS.has(k) && !setKeys.has(k));
  return { method: 'PUT', path: `/ai-employees/employees/${agentId}`, body, authHeader: AUTH_HEADER, collateralKeys,
    isEmpty: keys.every((k) => partialIr[k] === current[k]), writeOnlyKeys: [], promptOwner: null, partialV2: true };
}

export function compileConvaiUpdate(partialIr, { agentId, locationId } = {}) {
  if (!agentId) throw new IRError('MISSING_FIELD', 'compileConvaiUpdate requires agentId');
  const norm = parseConvaiPartialIR(partialIr);
  const body = { locationId };
  for (const [irKey, wireKey] of Object.entries(UPDATE_FIELD_MAP)) {
    if (norm[irKey] !== undefined) body[wireKey] = norm[irKey];
  }
  if (norm.knowledgeBaseTriggers !== undefined) body.knowledgeBaseTriggers = normalizeKbTriggers(norm.knowledgeBaseTriggers, []);
  if (norm.wait !== undefined) {
    if (norm.wait.value !== undefined) body.waitTime = norm.wait.value;
    if (norm.wait.unit !== undefined) body.waitTimeUnit = norm.wait.unit;
  }
  if (norm.sleep !== undefined) {
    const s = norm.sleep;
    if (s.enabled !== undefined) body.sleepEnabled = s.enabled;
    if (s.onManualMessage !== undefined) body.sleepOnManualMessage = s.onManualMessage;
    if (s.onWorkflowMessage !== undefined) body.sleepOnWorkflowMessage = s.onWorkflowMessage;
    if (s.time !== undefined) body.sleepTime = s.time;
    if (s.timeUnit !== undefined) body.sleepTimeUnit = s.timeUnit;
  }
  return { method: 'PUT', path: `/ai-employees/employees/${agentId}`, body, authHeader: AUTH_HEADER };
}

// --- Flow-Based Builder (FLOW_BUILDER_BOT) ---------------------------------------
// A flow bot's logic IS a workflow: a create-ghl-workflow with a conv_ai_trigger bound
// to the agent (convTriggerBotId = agentId), whose steps are the conversationai_* nodes
// (+ custom_webhook to the worker). The agent is then linked to that workflow via a PUT
// setting isObjectiveBuilderEnabled:true + objectiveBuilderWorkflowId = the workflow id.
// Verified live 2026-07-14 (flow-builder-recon.md). Agent CRUD uses `token-id`; the flow
// workflow uses the create-ghl-workflow recipe (Authorization: Bearer) — two different
// auth rails, so this driver keeps the agent + workflow steps as separate descriptors.

// PUT that links an existing FLOW_BUILDER_BOT agent to its (now-created) flow workflow.
export function compileLinkFlowWorkflow(agentId, workflowId, { locationId } = {}) {
  if (!agentId) throw new IRError('MISSING_FIELD', 'compileLinkFlowWorkflow requires agentId');
  if (!workflowId) throw new IRError('MISSING_FIELD', 'compileLinkFlowWorkflow requires workflowId');
  return compileConvaiUpdate(
    { isObjectiveBuilderEnabled: true, objectiveBuilderWorkflowId: workflowId },
    { agentId, locationId },
  );
}

// Build a FLOW_BUILDER_BOT end to end. Returns an ordered PLAN of descriptors/factories —
// it makes no live calls (agentId + workflowId are runtime values the caller threads in):
//   1. createAgent          — POST the agent as FLOW_BUILDER_BOT (token-id).
//   2. flowWorkflow(agentId)— the flow workflow bound to the agent id. If a
//      `compileWorkflow` fn (create-ghl-workflow's compile) + `workflowCtx` are injected,
//      returns its compiled descriptors; otherwise returns the workflow IR for the caller
//      to compile. The conv_ai_trigger carries convTriggerBotId = agentId.
//   3. linkWorkflow(agentId, workflowId) — PUT linking the agent to the created workflow.
//
// `ir.flow` is a create-ghl-workflow IR (triggers optional — a conv_ai_trigger is injected/
// bound automatically). Its graph is the conversationai_* + custom_webhook steps.
export function compileFlowBuilderBot(ir, { locationId, compileWorkflow, workflowCtx } = {}) {
  const agentIr = { ...ir, botType: 'FLOW_BUILDER_BOT' };
  delete agentIr.flow;
  const createAgent = compileConvaiAgent(agentIr, { locationId });

  const flowWorkflow = (agentId) => {
    if (!agentId) throw new IRError('MISSING_FIELD', 'flowWorkflow requires the created agentId');
    const flow = ir.flow ?? { name: ir.name, triggers: [], graph: [] };
    // Bind (or inject) the conv_ai_trigger to this agent. A caller-supplied conv_ai_trigger
    // is honored; otherwise one is added. convTriggerBotId is what ties the workflow to the
    // agent so the flow builder opens it as the agent's canvas.
    const triggers = [...(flow.triggers ?? [])];
    const existing = triggers.find((t) => t.type === 'conv_ai_trigger');
    if (existing) {
      existing.convTriggerBotId = agentId;
    } else {
      triggers.unshift({ ref: 'conv_ai', type: 'conv_ai_trigger', name: 'Chat Initiated', filters: [], convTriggerBotId: agentId });
    }
    const workflowIr = { ...flow, triggers, workflowType: 'agent' };
    if (typeof compileWorkflow === 'function') return compileWorkflow(workflowIr, workflowCtx);
    return workflowIr;
  };

  return {
    createAgent,
    flowWorkflow,
    linkWorkflow: (agentId, workflowId) => compileLinkFlowWorkflow(agentId, workflowId, { locationId }),
    authHeader: AUTH_HEADER,
  };
}
