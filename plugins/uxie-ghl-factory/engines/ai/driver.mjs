// Execute a compiled AI-agent request plan through the MCP gateway. This module
// never owns credentials or fetches directly: every request is gw.call/gw.stream.

import { mergeTemplateConfig } from './studio-compiler.mjs';
import { isBaseOfRule, isRuleOfHighLevel } from './convai-compiler.mjs';

/** HighLevel puts the base of a knowledge rule on the list of the bot by itself, also when the save names that list (bl-1715). Then the longer list is what we expect. → the list, or null: nothing of that kind happened. */
const listWithRuleBases = (expected, after) => (expected?.knowledgeBaseTriggers !== undefined && Array.isArray(expected.knowledgeBaseIds) && Array.isArray(after?.knowledgeBaseIds) && after.knowledgeBaseIds.length > expected.knowledgeBaseIds.length
  && isBaseOfRule(expected.knowledgeBaseTriggers)('knowledgeBaseIds', expected.knowledgeBaseIds, after.knowledgeBaseIds) ? after.knowledgeBaseIds : null);

/**
 * A save that brings knowledge rules leaves only the bases of these rules on the list of the bot: a base that the same save names, or that stood there before, is lost. A new bot with a rule has an empty list
 * (live, 28 December 2026: p219-2fqf). A small second save with nothing but the list puts all of them there and leaves the rules as they are (p226). A save that takes all rules away empties the list too (p226-qahb), so there the bases of before come back as well. → the bases to save again, or null: nothing is missing, or the save brings no rules.
 */
export function basesToSaveAgain(rules, named, after) {
  const ofRules = (Array.isArray(rules) ? rules : []).flatMap((r) => (Array.isArray(r?.knowledgeBaseIds) ? r.knowledgeBaseIds : [])); if (!Array.isArray(rules) || !Array.isArray(after?.knowledgeBaseIds ?? [])) return null;
  const all = [...new Set([...(Array.isArray(named) ? named : []), ...ofRules])]; return all.every((id) => (after?.knowledgeBaseIds ?? []).includes(id)) ? null : all;
}

/** No rule was asked for, and HighLevel made its own one for all bases of the list. That is how it keeps a base without a rule, and no fault. */
const madeRule = (asked, after) => (asked === undefined || (Array.isArray(asked) && !asked.length)) && isRuleOfHighLevel(after?.knowledgeBaseTriggers, after?.knowledgeBaseIds);
const basesOf = (rules) => (Array.isArray(rules) ? rules : []).flatMap((r) => (Array.isArray(r?.knowledgeBaseIds) ? r.knowledgeBaseIds : []));
/** The list from before stays, but not a base that only the old rules named: with its rule replaced, the bot would go on answering from it. Named in the request it stays. → {keep, dropped} */
function listFromBefore(rules, named, before) {
  const list = Array.isArray(before?.knowledgeBaseIds) ? before.knowledgeBaseIds : []; if (Array.isArray(named)) return { keep: named, dropped: [] };
  // The rule that HighLevel made by itself came from the list, so it says nothing about where a base came from.
  const old = isRuleOfHighLevel(before?.knowledgeBaseTriggers, list) ? [] : basesOf(before?.knowledgeBaseTriggers), now = basesOf(rules), dropped = Array.isArray(rules) ? list.filter((id) => old.includes(id) && !now.includes(id)) : []; return { keep: list.filter((id) => !dropped.includes(id)), dropped };
}
/** The small second save, and the read after it. A break in between is told with the bases that are missing now: a second try would start from the short list and say that all is well. → {reread} or {broken} */
async function saveListAgain(gw, { path, readPath = path, locationId, bases, reread, options }) {
  const there = (o) => (o?.json?.employee ?? o?.json)?.knowledgeBaseIds ?? [], missing = bases.filter((id) => !there(reread).includes(id));
  try { const put = await gw.call('PUT', path, { locationId, knowledgeBaseIds: bases }, ...(options ? [options] : [])); return { reread: put?.ok ? await gw.call('GET', readPath, ...(options ? [undefined, options] : [])) : reread }; }
  catch (error) { return { broken: `The bot and its rules are saved, but HighLevel took ${missing.length === 1 ? 'the knowledge base' : 'the knowledge bases'} ${missing.join(', ')} off its list, and the second save that puts the list back broke off (${error?.code ?? error?.message ?? 'no answer'}). Read the bot. If a base is missing, save knowledgeBaseIds alone: ${JSON.stringify(bases)}.` }; }
}

/** The list of bases has no order: the same bases in another order are the same list. */
const inOrderOf = (asked, after) => (Array.isArray(asked?.knowledgeBaseIds) && Array.isArray(after?.knowledgeBaseIds) && asked.knowledgeBaseIds.length === after.knowledgeBaseIds.length && asked.knowledgeBaseIds.every((id) => after.knowledgeBaseIds.includes(id)) && after.knowledgeBaseIds.every((id) => asked.knowledgeBaseIds.includes(id)) ? { knowledgeBaseIds: after.knowledgeBaseIds } : {});

export const AI_BASE = 'https://services.leadconnectorhq.com';

const kindFor = (create) => {
  if (create?.path === '/ai-employees/employees') return 'convai';
  if (create?.path === '/voice-ai/agents') return 'voiceai';
  if (create?.path === '/agent-studio/super-agents/build') return 'studio';
  if (create?.path === '/agent-studio/super-agent/agents/from-template') return 'studio';
  return null;
};

// The verification re-read MUST carry ?locationId= where the API requires it.
// LIVE-CAUGHT 2026-07-21 (GROM AU): `GET /voice-ai/agents/{id}` without it returns 403
// (with it: 200 — probed read-only against an existing agent). The driver reported that
// 403 as the whole operation failing, when create had returned 201 and the update 200 —
// i.e. a correct agent looked like a broken one because the CHECK was malformed.
const readPathFor = (kind, agentId, locationId) => {
  const loc = encodeURIComponent(locationId ?? '');
  return {
    convai: `/ai-employees/employees/${agentId}`,
    voiceai: `/voice-ai/agents/${agentId}?locationId=${loc}`,
    studio: `/agent-studio/super-agent/agents/${agentId}?locationId=${loc}`,
  }[kind];
};

const responseId = (body) => body?.id ?? body?._id ?? body?.agentId ?? body?.data?.id ?? body?.data?._id ?? body?.data?.agentId ?? null;

export function extractAgentId(kind, response) {
  if (kind === 'studio') {
    // Prefer the terminal frame, but a `done` that arrives after `agent_saved` carries
    // no id — reading ONLY the terminal event then loses the created agent's id and
    // orphans it (review D2). Recover the id from the earlier save event in that case.
    const fromTerminal = responseId(response?.terminal?.data);
    if (fromTerminal) return fromTerminal;
    for (const event of response?.events ?? []) {
      if (event?.event === 'agent_saved' || event?.event === 'done') {
        const id = responseId(event?.data);
        if (id) return id;
      }
    }
    // The template door answers plain JSON {id, config, …}, not a stream.
    return responseId(response?.json);
  }
  if (kind === 'convai') return response?.json?.id ?? response?.json?.data?.id ?? null;
  if (kind === 'voiceai') return response?.json?._id ?? response?.json?.id ?? response?.json?.data?._id ?? response?.json?.data?.id ?? null;
  return null;
}

const actionId = (body) => responseId(body);

export const STUDIO_TERMINAL_EVENTS = ['done', 'agent_saved', 'awaiting_input'];
const MAX_OPTIONS_SHOWN = 20;
/** The builder's pause, with its questions, or null when the stream did not stop for input. */
export function awaitingInput(events) {
  const list = Array.isArray(events) ? events : [];
  const wait = list.find((e) => e?.event === 'awaiting_input');
  if (!wait) return null;
  const questions = list.filter((e) => e?.event === 'build_question').map(({ data: q = {} }) => {
    const options = Array.isArray(q.options) ? q.options : [];
    return {
      id: q.id ?? null,
      prompt: q.prompt ?? null,
      allowMultiple: Boolean(q.allowMultiple),
      options: options.slice(0, MAX_OPTIONS_SHOWN).map((o) => ({ value: o?.value ?? null, label: o?.label ?? null })),
      ...(options.length > MAX_OPTIONS_SHOWN || q.hasMore ? { moreOptions: true, totalCount: q.totalCount ?? options.length } : {}),
    };
  });
  const started = list.find((e) => e?.event === 'conversation_started');
  return { sessionId: wait.data?.sessionId ?? null, count: Number(wait.data?.count ?? questions.length), questions,
    stale: list.some((e) => e?.event === 'answers_stale'),
    inlineQuestionsEnabled: typeof started?.data?.inlineQuestionsEnabled === 'boolean' ? started.data.inlineQuestionsEnabled : null };
}

// The server's own words, whole. GHL answers a refused action with `{message: [..every rule it
// broke..]}`; reporting only `HTTP_422` left the caller guessing (live 2026-09-26: an action refused
// for "transferBotType must be one of the following values: Default, Custom" surfaced as a bare 422).
export const serverMessage = (json) => {
  const m = json?.message ?? json?.error ?? null;
  if (Array.isArray(m)) return m.join('; ');
  return typeof m === 'string' ? m : (json ? JSON.stringify(json).slice(0, 1000) : null);
};

const threadAgentId = (descriptor, agentId) => {
  const body = { ...(descriptor?.body ?? {}) };
  if ('employeeId' in body) body.employeeId = agentId;
  if ('agentId' in body) body.agentId = agentId;
  return { ...descriptor, path: descriptor.path.replaceAll('{agentId}', agentId), body };
};

// Separates "the server disagrees with us" from "we cannot see this field here".
// LIVE-CAUGHT 2026-07-21 (GROM AU): the Voice AI re-read returns voice/behavior settings
// nested under `agentSettings`, not top-level, so a CORRECT agent reported 37 "mismatches"
// — including fields the read never exposes flat. Reporting a false mismatch is worse than
// reporting nothing: it tells the caller their agent is broken when it is fine. Fields the
// read does not surface are now `unverified`, not `mismatched`.
const emptyClass = () => ({ mismatches: [], unverified: [], confirmed: [] });
const mergeClass = (parts) => parts.reduce((acc, part) => {
  acc.mismatches.push(...part.mismatches);
  acc.unverified.push(...part.unverified);
  acc.confirmed.push(...part.confirmed);
  return acc;
}, emptyClass());

// Voice AI writes FLAT and reads NESTED. The full-replace PUT sends ~55 fields at the top
// level; the GET returns most of them under `agentSettings`, with two of them wrapped as
// objects and one unit-converted:
//
//   sent  voiceId / language / voiceModel / ringDurationSeconds: 5
//   read  agentSettings.voice{voiceId,name,provider}
//         agentSettings.language{code,name}
//         agentSettings.voiceModel
//         agentSettings.ringDurationMs: 5000                  (seconds x 1000)
//
// LIVE-CAUGHT 2026-08-25 (test sub-account): a create->update->verify run that applied every
// field correctly reported 22 confirmed and **37 unverified**, because the comparison was
// flat-to-nested. Reclassifying absent keys as `unverified` (the 2026-07-21 fix) stopped the
// false mismatches but left two thirds of the write surface unwatched — a REAL failure in any
// of those 37 would have been reported as `unverified`, indistinguishable from "not exposed".
//
// Normalising the read closes that: the fields become visible, so they are genuinely confirmed
// or genuinely mismatched. Verified field-by-field against the compiler's DEFAULTS on the same
// live agent — all 37 had in fact persisted.
//
// Live result of this fix on the same agent: **37 unverified -> 4**, 52 confirmed, 0 mismatches.
//
// What remains unverified, and why — each checked against TWO live agents (a fresh probe and a
// fully configured production agent), because "absent from one read" is not "never exposed":
//   backchannelFrequency  CONDITIONAL — absent when `enableBackchannel:false`, present (0.5)
//                         when true. Unverifiable in the off state, correctly.
//   prompts               CONDITIONAL — absent on a fresh agent, `{}` on a configured one.
//   numberPoolId          UNKNOWN — absent on both, but neither agent has a pool assigned, so
//                         "never returned" and "returned only when set" are indistinguishable
//                         from this evidence. Do not assume.
//   knowledgeBasePrompt   UNKNOWN — absent even on an agent that HAS a knowledge base attached,
//                         so likely write-only, but not proven.
const normalizeRead = (kind, json) => {
  if (kind !== 'voiceai' || !json || typeof json !== 'object') return json;
  const settings = json.agentSettings;
  if (!settings || typeof settings !== 'object') return json;
  const lifted = { ...settings, ...json };          // top level wins on genuine collisions
  for (const [key, value] of Object.entries(settings)) {
    if (!(key in json)) lifted[key] = value;
  }
  // unwrap the two object-wrapped scalars back to what the PUT sent
  if (settings.voice && typeof settings.voice === 'object' && !('voiceId' in json)) {
    lifted.voiceId = settings.voice.voiceId;
  }
  if (settings.language && typeof settings.language === 'object' && !('language' in json)) {
    lifted.language = settings.language.code;
  }
  // and undo the unit conversion so `ringDurationSeconds` compares against what we sent
  if (typeof settings.ringDurationMs === 'number' && !('ringDurationSeconds' in json)) {
    lifted.ringDurationSeconds = settings.ringDurationMs / 1000;
  }
  // `inboundPhoneNumber` is written under that name and read back as `inboundNumber` — the same
  // class of rename as ringDurationMs. Verified on two live agents: both expose `inboundNumber`
  // at the top level and neither exposes `inboundPhoneNumber`.
  if ('inboundNumber' in json && !('inboundPhoneNumber' in json)) {
    lifted.inboundPhoneNumber = json.inboundNumber;
  }
  return lifted;
};

// A Managed Agent's config.tools is a set: the editor and the switches add ids in their own order, and nothing reads the
// order. Both sides are sorted before the comparison, so a reordered store confirms and a missing id still mismatches.
const sortStudioTools = (kind, obj) => {
  if (kind !== 'studio' || !Array.isArray(obj?.config?.tools)) return obj;
  return { ...obj, config: { ...obj.config, tools: [...obj.config.tools].sort() } };
};

const partitionVerification = (actual, expected) => {
  const result = emptyClass();
  for (const [key, value] of Object.entries(expected ?? {})) {
    if (value === undefined) continue;
    if (!actual || typeof actual !== 'object' || !(key in actual)) { result.unverified.push(key); continue; }
    const child = classify(actual[key], value, key);
    result.mismatches.push(...child.mismatches);
    result.unverified.push(...child.unverified);
    result.confirmed.push(...child.confirmed);
  }
  return result;
};

// Classify every authored leaf as confirmed (server agrees), mismatched (server
// disagrees), or unverified (the read does not expose it at this level).
// D1 (review): a key ABSENT from `actual` at ANY depth is unverified, not a mismatch.
// The old subset check applied that leniency only at the top level, so Studio's whole
// assertion — nested under `config` — counted every absent nested key as a mismatch and
// the top-level leniency protected nothing. Live proof passed only because the fields
// it checked happened to round-trip.
const classify = (actual, expected, path = '') => {
  if (expected === undefined) return emptyClass();
  if (expected === null || typeof expected !== 'object') {
    return Object.is(actual, expected)
      ? { mismatches: [], unverified: [], confirmed: [path || '$'] }
      : { mismatches: [path || '$'], unverified: [], confirmed: [] };
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      return { mismatches: [path || '$'], unverified: [], confirmed: [] };
    }
    return mergeClass(expected.map((item, index) => classify(actual[index], item, `${path}[${index}]`)));
  }
  if (!actual || typeof actual !== 'object' || Array.isArray(actual)) {
    return { mismatches: [path || '$'], unverified: [], confirmed: [] };
  }
  return mergeClass(Object.entries(expected).map(([key, value]) => {
    const child = path ? `${path}.${key}` : key;
    if (!(key in actual)) return { mismatches: [], unverified: [child], confirmed: [] };
    return classify(actual[key], value, child);
  }));
};

const failure = (code, phase, report, extra = {}) => ({
  ok: false,
  code,
  phase,
  partial: Boolean(report.agentId),
  ...report,
  ...extra,
});

// `plan.verifyExpected` should describe the persisted state expected from the
// create/follow-up requests. It is compared as a recursive subset after a fresh GET.
export async function executeAgentPlan({ plan, gw, verifyExpected } = {}) {
  const kind = kindFor(plan?.create);
  const report = { kind, agentId: null, actionIds: [], followUps: [], actions: [], verification: null };
  if (!gw?.call || !plan?.create || !kind) return failure('AGENT_PLAN_INVALID', 'validation', report);

  let created;
  try {
    // awaiting_input ENDS a paused build's stream: no done, no agent_saved. The gateway throws SSE_INCOMPLETE on a stream
    // that closes without a terminal event, so a pause surfaced as a bare failure with the questions lost (live
    // 2026-09-29: a build that asked for a calendar closed with no done and saved no agent). It is a terminal here.
    created = kind === 'studio' && plan.create.json !== true
      ? await gw.stream('POST', plan.create.path, plan.create.body, { base: AI_BASE, terminalEvents: STUDIO_TERMINAL_EVENTS })
      : await gw.call(plan.create.method, plan.create.path, plan.create.body, { base: AI_BASE });
  } catch (error) {
    // The reason goes along: without it the caller sends the same create again (bl-1621).
    return failure(error?.code ?? 'AGENT_CREATE_FAILED', 'create', report, { serverMessage: serverMessage(error?.gatewayResponse?.json) ?? (typeof error?.message === 'string' && error.message ? error.message.slice(0, 300) : null) });
  }
  if (!created.ok) return failure(`HTTP_${created.status}`, 'create', report, { createStatus: created.status, serverMessage: serverMessage(created.json) });
  report.agentId = extractAgentId(kind, created);
  // THE BUILD CAN STOP AND ASK. The Managed Agent builder streams build_question events and then awaiting_input
  // {count, sessionId}, and waits for a re-POST carrying answeredQuestions / skippedQuestionIds (superagentsApp
  // 316f@4990, 3b22@51800). Treated as a finished build, that pause read as "did not complete" with no reason. It is
  // named here, with the questions, and nothing further is sent.
  const paused = kind === 'studio' ? awaitingInput(created.events) : null;
  if (paused) return failure('STUDIO_BUILD_AWAITING_INPUT', 'create', report, { awaitingInput: paused });
  if (!report.agentId) {
    // Surface a payload-free event map so a human can locate an agent the stream saved
    // but whose id we failed to extract (review D2). Only event names + any id per frame —
    // never the generated prompt/config bodies that output_delta frames carry.
    const extra = kind === 'studio'
      ? { events: (created.events ?? []).map((event) => ({ event: event?.event ?? null, id: responseId(event?.data) })) }
      : { createStatus: created.status };
    return failure('AGENT_ID_MISSING', 'create', report, extra);
  }

  for (let index = 0; index < (plan.followUps ?? []).length; index++) {
    let followUp = threadAgentId(plan.followUps[index], report.agentId);
    // READ-MERGE-WRITE on the template door: the PUT replaces the whole config, so it is the template's own config (the
    // create's answer) with the spec's keys on top — never a config rebuilt from defaults.
    if (followUp.mergeCreatedConfig) {
      const base = created.json?.config;
      if (!base || typeof base !== 'object') return failure('TEMPLATE_CONFIG_MISSING', 'follow_up', report);
      const { overrides, disableTriggers } = followUp.mergeCreatedConfig;
      report.templateConfig = { triggers: base.triggers ?? [], plugins: base.plugins ?? null, tools: base.tools ?? [] };
      report.mergedConfig = mergeTemplateConfig(base, overrides, { disableTriggers });
      followUp = { method: followUp.method, path: followUp.path, body: { ...followUp.body, config: report.mergedConfig } };
    }
    try {
      const result = await gw.call(followUp.method, followUp.path, followUp.body, { base: AI_BASE });
      const observed = { index, path: followUp.path, status: result.status };
      report.followUps.push(observed);
      if (!result.ok) return failure(`HTTP_${result.status}`, 'follow_up', report, { failedFollowUp: observed, serverMessage: serverMessage(result.json) });
    } catch (error) {
      const observed = { index, path: followUp.path, status: null, code: error?.code ?? 'FOLLOW_UP_FAILED' };
      report.followUps.push(observed);
      return failure(observed.code, 'follow_up', report, { failedFollowUp: observed });
    }
  }

  // A HALF-BUILT AGENT NEVER READS AS SUCCESS. The agent exists before its first action is posted, so
  // an action the server refuses leaves a real agent carrying only the actions before it. Every action
  // is attempted (one refusal does not hide the next one's), and the result names the agent, what
  // attached, what was refused and why, in the server's words.
  const refused = [];
  for (let index = 0; index < (plan.actions ?? []).length; index++) {
    const action = threadAgentId(plan.actions[index], report.agentId);
    // Conversation AI action bodies carry `type`, Voice AI ones `actionType`
    const label = { index, type: action.body?.type ?? action.body?.actionType ?? null, name: action.body?.name ?? null };
    try {
      const result = await gw.call(action.method, action.path, action.body, { base: AI_BASE });
      const observed = { ...label, path: action.path, status: result.status, id: actionId(result.json) };
      if (!result.ok) observed.serverMessage = serverMessage(result.json);
      report.actions.push(observed);
      if (!result.ok) { refused.push(observed); continue; }
      if (observed.id) report.actionIds.push(observed.id);
    } catch (error) {
      const observed = { ...label, path: action.path, status: null, id: null, code: error?.code ?? 'ACTION_FAILED' };
      report.actions.push(observed);
      refused.push(observed);
    }
  }
  if (refused.length) {
    return failure('AGENT_PARTIAL_BUILD', 'action', report, {
      partialBuild: {
        agentId: report.agentId,
        attached: report.actions.filter((a) => a.id && !refused.includes(a)).map(({ index, type, name, id }) => ({ index, type, name, id })),
        refused,
        summary: `agent ${report.agentId} EXISTS with ${report.actionIds.length} of ${(plan.actions ?? []).length} actions; `
          + refused.map((r) => `action ${r.index} (${r.type} "${r.name}") refused: ${r.serverMessage ?? r.code ?? `HTTP ${r.status}`}`).join('; '),
      },
    });
  }

  let reread;
  try { reread = await gw.call('GET', readPathFor(kind, report.agentId, gw.loc), undefined, { base: AI_BASE }); }
  catch (error) { return failure(error?.code ?? 'AGENT_VERIFY_FAILED', 'verify', report); }
  if (!reread.ok) return failure(`HTTP_${reread.status}`, 'verify', report, { verifyStatus: reread.status });
  if (kind === 'convai') {
    const again = basesToSaveAgain(plan.create.body?.knowledgeBaseTriggers, plan.create.body?.knowledgeBaseIds, reread.json?.employee ?? reread.json);
    if (again) {
      const at = readPathFor(kind, report.agentId, gw.loc), second = await saveListAgain(gw, { path: at.split('?')[0], readPath: at, locationId: plan.create.body.locationId, bases: again, reread, options: { base: AI_BASE } });
      if (second.broken) return failure('AGENT_LIST_BROKEN_OFF', 'verify', report, { detail: second.broken });
      reread = second.reread;
      if (!reread.ok) return failure(`HTTP_${reread.status}`, 'verify', report, { verifyStatus: reread.status });
      report.listSavedAgain = again; report.listIsWhole = basesToSaveAgain(plan.create.body?.knowledgeBaseTriggers, again, reread.json?.employee ?? reread.json) === null;
    }
  }

  let baseExpected = verifyExpected ?? plan.verifyExpected ?? plan.create.body;
  // The template door verifies what it authored, read off the merged config it actually sent.
  if (Array.isArray(plan.verifyMergedKeys) && report.mergedConfig) {
    baseExpected = { config: Object.fromEntries(plan.verifyMergedKeys.filter((k) => k in report.mergedConfig).map((k) => [k, report.mergedConfig[k]])) };
  }
  const actual = sortStudioTools(kind, normalizeRead(kind, reread.json));
  baseExpected = sortStudioTools(kind, baseExpected);
  // The create body carries `actions: []` because actions are attached AFTER create, by their
  // own POSTs. Comparing that empty list to the re-read — which now correctly lists what we
  // attached — failed every create that had an action (bl-181). What must hold instead is that
  // every action id we attached appears on the agent.
  const attachedActions = Array.isArray(baseExpected?.actions) && (plan.actions ?? []).length > 0;
  const expected = attachedActions ? { ...baseExpected } : baseExpected;
  if (attachedActions) delete expected.actions;
  const longer = listWithRuleBases(expected, actual), made = kind === 'convai' && madeRule(expected?.knowledgeBaseTriggers, actual); if (longer || made) report.known = [...(longer ? ['knowledgeBaseIds'] : []), ...(made ? ['knowledgeBaseTriggers'] : [])]; if (made) report.ruleForAll = actual.knowledgeBaseIds;
  const { mismatches, unverified, confirmed } = partitionVerification(actual, { ...expected, ...(kind === 'convai' ? inOrderOf(expected, actual) : {}), ...(longer ? { knowledgeBaseIds: longer } : {}), ...(made ? { knowledgeBaseTriggers: actual.knowledgeBaseTriggers } : {}) });
  if (attachedActions) {
    const onAgent = Array.isArray(actual?.actions)
      ? new Set(actual.actions.map((a) => (a && typeof a === 'object' ? a.id ?? a._id : a)))
      : null;
    if (!onAgent) unverified.push('actions');
    else {
      const missing = report.actionIds.filter((id) => !onAgent.has(id));
      if (missing.length || report.actionIds.length === 0) mismatches.push(`actions (missing ${missing.join(', ') || 'every attached id'})`);
      else confirmed.push(...report.actionIds.map((id) => `actions[id=${id}]`));
    }
  }
  report.verification = {
    path: readPathFor(kind, report.agentId, gw.loc),
    // D3 (review): "no mismatches" is not proof of success when NOTHING was actually
    // confirmed — e.g. every authored field landed in `unverified`. Require ≥1 confirmed
    // key so a read that exposes none of what we set cannot report `verified:true`.
    verified: mismatches.length === 0 && confirmed.length > 0,
    mismatches,
    // Keys the read exposes AND agrees with — the positive evidence `verified` rests on.
    confirmed,
    // Present in what we sent, absent from what the read exposes at this level — e.g. Voice
    // AI nests voice/behavior settings under `agentSettings`. NOT evidence of a problem.
    unverified,
  };
  if (mismatches.length) return failure('AGENT_VERIFICATION_FAILED', 'verify', report);
  // An agent was created but the re-read confirmed none of the fields we set: treat it as
  // an unproven write (possible orphan), not a success (review D3).
  if (confirmed.length === 0) return failure('AGENT_VERIFY_INCONCLUSIVE', 'verify', report);
  return { ok: true, ...report };
}

// READ-MERGE-WRITE for an existing agent, with a COLLATERAL DIFF.
//
// A partial PUT to /ai-employees/employees/:agentId reset omitted agent-level booleans on 2026-08-28 (F5-04); on
// 2026-10-30 the same differential, with the booleans set away from default first, MERGED on prompt, V1 flow and V2
// agents (knowledge sniffs/convai-wave-2026-10-29/live-partial-put-booleans.json). A prompt bot
// gets only the named fields where each was seen to go alone (SENT_ALONE, live 2026-12-24), V2 the V2 editor's own partial
// body, and any other change the whole record.
//
// Verifying only what we SET would repeat the original mistake: it is precisely the fields we did
// NOT set that a bad PUT silently resets. `collateralKeys` is that list, and any movement in it
// fails the update loudly rather than reporting a clean write.
const isNothing = (v) => v === undefined || v === null || v === '';
/** The read of a bot does not hold the same keys each time (two runs of 2026-12-24: one without sleepOnManualMessage, one without builtWithAi). So a key that is
 *  not there says the same as false, [] and {}: nothing is set. */
const isUnset = (v) => isNothing(v) || v === false || (typeof v === 'object' && !Object.keys(v).length);
/** The actions of a bot stand in it as {id, type}. Their order says nothing. */
const inOrder = (v) => (Array.isArray(v) ? [...v].sort((x, y) => String(x?.id ?? x).localeCompare(String(y?.id ?? y))) : v);
/** HighLevel gives its own rule for all talks (mode "all") a new id at every save (live 2026-12-28: a save of the mode alone, twice). The id of such a rule says nothing; all else in it does. */
const withoutOwnIds = (v) => (Array.isArray(v) ? v.map((r) => (r?.mode === 'all' ? { ...r, id: undefined } : r)) : v);
export async function executeAgentUpdate({ plan, gw } = {}) {
  // isKnown(key, before, after): a change that HighLevel makes by itself at such a save. It is reported in `known`, not as a failure.
  // mustShow: keys that the read shows when they are stored. mustBeGone: places that hold nothing after this save. isAlone: nothing went out but what was named.
  const { update, collateralKeys = [], before = {}, expected = {}, isKnown = () => false, mustShow = [], mustBeGone = [], isAlone = false } = plan ?? {};
  if (!update) return { ok: false, code: 'AGENT_PLAN_INVALID', phase: 'plan', detail: 'no update in the plan' };

  const put = await gw.call(update.method ?? 'PUT', update.path, update.body);
  if (!put?.ok) {
    // Every rule the server named, not the first 300 characters of them.
    return { ok: false, code: 'AGENT_UPDATE_FAILED', phase: 'update', status: put?.status ?? null,
      detail: serverMessage(put?.json) ?? `HTTP ${put?.status ?? '?'}` };
  }

  let reread = await gw.call('GET', update.path);
  const { keep, dropped } = listFromBefore(update.body?.knowledgeBaseTriggers, expected.knowledgeBaseIds, before), again = reread?.ok ? basesToSaveAgain(update.body?.knowledgeBaseTriggers, keep, reread.json?.employee ?? reread.json) : null;
  if (again) {
    const second = await saveListAgain(gw, { path: update.path, locationId: update.body.locationId, bases: again, reread });
    if (second.broken) return { ok: false, code: 'AGENT_LIST_BROKEN_OFF', phase: 'verify', agentId: update.path.split('/').pop(), detail: second.broken };
    reread = second.reread;
  }
  if (!reread?.ok) {
    return { ok: false, code: 'AGENT_VERIFY_UNREACHABLE', phase: 'verify',
      detail: 'the PUT succeeded but the record could not be re-read, so nothing is proven' };
  }
  // The WRITE shape names the agent `employeeName`; the READ shape calls it `name`. Compared raw,
  // every rename reported `unverified: ["employeeName"]` — including ones that had landed (live
  // 2026-09-25). Both sides are read through the same alias so the collateral check stays even.
  const readShape = (o) => (o && typeof o === 'object' && !('employeeName' in o) && 'name' in o ? { ...o, employeeName: o.name } : (o ?? {}));
  const after = readShape(reread.json?.employee ?? reread.json);
  const had = before?.knowledgeBaseTriggers, made = madeRule(expected.knowledgeBaseTriggers, after) && (expected.knowledgeBaseTriggers !== undefined || !(Array.isArray(had) && had.length));
  const longer = listWithRuleBases(expected, after), { mismatches: other, unverified: absent, confirmed } = partitionVerification(after, { ...expected, ...inOrderOf(expected, after), ...(longer ? { knowledgeBaseIds: longer } : {}), ...(made && expected.knowledgeBaseTriggers !== undefined ? { knowledgeBaseTriggers: after.knowledgeBaseTriggers } : {}) }), at = (o, place) => place.split('.').reduce((v, k) => v?.[k], o), isShown = (place) => mustShow.includes(place.split('.')[0]) && !isUnset(at(expected, place));
  const stays = mustBeGone.filter((place) => !isNothing(at(after, place))), mismatches = [...other, ...absent.filter(isShown), ...stays], unverified = absent.filter((place) => !isShown(place));

  const changed = []; const known = [...(longer ? ['knowledgeBaseIds'] : []), ...(made && expected.knowledgeBaseTriggers !== undefined ? ['knowledgeBaseTriggers'] : [])];
  const beforeRead = readShape(before);
  for (const key of collateralKeys) {
    const [b, a] = [beforeRead?.[key], after?.[key]].map((v) => (key === 'actions' ? inOrder(v) : key === 'knowledgeBaseTriggers' ? withoutOwnIds(v) : v));
    if (JSON.stringify(b) === JSON.stringify(a) || ((isNothing(b) || isNothing(a)) && isUnset(b) && isUnset(a))) continue;
    const isLeftOff = key === 'knowledgeBaseIds' && dropped.length && Array.isArray(a) && !a.some((id) => dropped.includes(id)) && keep.every((id) => a.includes(id)) && a.every((id) => keep.includes(id) || basesOf(update.body?.knowledgeBaseTriggers).includes(id));
    if (isLeftOff || (key === 'knowledgeBaseTriggers' && made) || isKnown(key, b, a)) known.push(key); else changed.push({ key, before: b, after: a });
  }

  const isOn = (id) => (Array.isArray(after?.knowledgeBaseIds) ? after.knowledgeBaseIds : dropped).includes(id), leftOff = dropped.filter((id) => !isOn(id)), stillOn = dropped.filter(isOn);
  const report = {
    agentId: update.path.split('/').pop(),
    after,   // the record as it reads now, for the caller's own notes
    known,
    ...(made ? { ruleForAll: after.knowledgeBaseIds } : {}),
    // Said from the read after the save, never from the plan.
    ...(leftOff.length ? { listLeftOff: leftOff } : {}), ...(stillOn.length ? { listStillOn: stillOn } : {}),
    ...(again ? { listSavedAgain: again, listIsWhole: basesToSaveAgain(update.body?.knowledgeBaseTriggers, again, after) === null } : {}),
    verification: { verified: mismatches.length === 0, mismatches, unverified, confirmed },
    collateral: { unchanged: changed.length === 0, changed },
  };
  const moved = changed.map((c) => `${c.key} ${JSON.stringify(c.before)} -> ${JSON.stringify(c.after)}`).join('; ');
  if (changed.length) {
    return { ok: false, code: 'AGENT_COLLATERAL_CHANGED', phase: 'verify', ...report,
      detail: isAlone && !mismatches.length ? `What you named is stored. This save sent nothing else, but ${changed.length} other field${changed.length === 1 ? ' reads' : 's read'} differently after it: ${moved}. HighLevel or another person changed ${changed.length === 1 ? 'it' : 'them'}.`
        : `the update moved ${changed.length} field(s) it was not asked to touch: ${moved}` };
  }
  if (mismatches.length) return { ok: false, code: 'AGENT_VERIFY_MISMATCH', phase: 'verify', ...report };
  return { ok: true, ...report };
}
