// update_voiceai_agent — change an EXISTING Voice AI agent, and prove only that changed.
//
// Measured on the designated test sub-account, 2026-09-28, on a TEST-CONF-AI agent, diffing every key before and after:
//   - `PUT /voice-ai/agents/{id}` with a PARTIAL body MERGES at the top level: the keys sent change, and every other
//     key survives, WITH ONE EXCEPTION: `agentSettings.languages` is reset to [] by any partial PUT that does not send
//     `languages` (measured 2026-09-30 on an agent whose editor Save had stored ["en-US"]: {voiceVolume} alone and
//     {sendPostCallNotificationTo} alone each wrote []; a later {languages:["en-US"]} restored it and touched nothing
//     else). So this module sends the stored list along whenever the caller did not name `languages` (see `carried`).
//     The flow builder sends bodies such as {locationId, agentName} / {locationId, llmModel} / {locationId, voiceId}.
//     The builder-save rail (?publishAgent=true&mode=update) merges a partial body the same way (languages not re-measured there).
//   - A NESTED object is validated whole: {sendPostCallNotificationTo:{admins:true}} answered 422 naming every missing
//     inner field and wrote nothing. So nested objects are laid over the stored one and sent whole.
//   - Writes are FLAT and reads are NESTED (most settings come back under `agentSettings`; voiceId inside
//     agentSettings.voice, language as agentSettings.language.code, ringDurationSeconds as ringDurationMs / 1000).
//   - 🔴 Some refusals come from the VOICE PROVIDER after GHL has stored the value: `llmModel: "bogus-llm"` and
//     `beginMessageDelayMs: 11000` (and `backchannelFrequency: 1.5`) answered HTTP 400 carrying the provider's error, and GHL kept the value, so
//     the GHL record and the provider agent diverged. This module restores the previous values when that happens.
//   - `knowledgeBaseIds` is stored on the agent AND makes the server mint (or remove) a KNOWLEDGE_BASE action. The
//     `knowledgeBasePrompt` is stored as that action's actionParameters.triggerPrompt — never on the agent — and is
//     IGNORED (200, nothing changes) unless `knowledgeBaseIds` rides in the same PUT (measured 2026-09-28).
//   - `llmModel` decides the provider: a speech-to-speech model flips provider RETELL → "lc", providerAgentId →
//     "lc_{agentId}", adds both entries to providerAgents and writes agentSettings.s2sBehaviour; a text model flips it
//     back (providerAgents and the old s2sBehaviour stay). Reported as the cascade, not as collateral.
import { IRError } from './convai-ir.mjs';
import { isS2sModel } from './voiceai-ir.mjs';

// Nested objects the PUT validates whole. Each is merged over the stored object before sending.
export const NESTED_WHOLE = ['aiDisclaimerConfiguration', 'sendPostCallNotificationTo', 'translation', 'noResponseConfig',
  'endCallConfig', 'userFirstFallback'];

// Inner keys the READ carries but the WRITE refuses. Measured 2026-09-28: the stored aiDisclaimerConfiguration reads
// `isGreetingMessageDynamic: null`, and echoing it answers 422 "property isGreetingMessageDynamic should not exist"
// (nothing written). The other five nested objects round-trip whole.
const READ_ONLY_INNER = { aiDisclaimerConfiguration: ['isGreetingMessageDynamic'] };
const writable = (key, v) => {
  if (key === 's2sBehaviour' && isObj(v)) return Object.fromEntries(Object.entries(v).filter(([k]) => S2S_KEYS.includes(k)));
  return isObj(v) && READ_ONLY_INNER[key]
    ? Object.fromEntries(Object.entries(v).filter(([k]) => !READ_ONLY_INNER[key].includes(k))) : v;
};

// s2sBehaviour (speech-to-speech agents only). Measured 2026-09-28: `PUT {s2sBehaviour:{…}}` MERGES into
// agentSettings.s2sBehaviour (keys not sent survive, voiceId/llmModel kept, totalTokens recomputed); `languages`
// REPLACES the stored list, and the server normalises each code to its base language (en-US → en, es-ES → es).
// GHL stores ANY string for responseDepth / vadEagerness ("extreme" was accepted); the enums below are the builder's,
// and refusing other values is this tool's rule so the builder can render what is written.
const S2S_KEYS = ['responseDepth', 'vadEagerness', 'languages'];
const S2S_ENUMS = { responseDepth: ['minimal', 'low', 'medium', 'high', 'xhigh'], vadEagerness: ['auto', 'low', 'medium', 'high'] };
export function compileS2sBehaviour(current, v) {
  const provider = current?.provider;
  if (provider !== 'lc') {
    throw new IRError('SPEC_KEY_UNAPPLIED', `s2sBehaviour applies only to a speech-to-speech agent; the stored agent's provider is `
      + `${JSON.stringify(provider)}. Switch it with llmModel (an s2s model such as gpt-realtime-2.1) in its own call first, `
      + 'or tune a text agent with responsiveness / interruptionSensitivity / modelTemperature and voiceModel. Nothing was sent.');
  }
  if (!isObj(v) || !Object.keys(v).length) throw new IRError('SCHEMA', `s2sBehaviour must be an object with any of ${S2S_KEYS.join(', ')}`);
  const other = Object.keys(v).filter((k) => !S2S_KEYS.includes(k));
  if (other.length) throw new IRError('SPEC_KEY_UNAPPLIED', `s2sBehaviour.${other.join(', ')} is not written by this tool (writable: ${S2S_KEYS.join(', ')}; the s2s voice and model follow llmModel). Nothing was sent.`);
  const out = {};
  for (const [k, allowed] of Object.entries(S2S_ENUMS)) {
    if (!(k in v)) continue;
    if (!allowed.includes(v[k])) {
      throw new IRError('SCHEMA', `s2sBehaviour.${k} must be one of ${allowed.join(', ')} — this tool's rule (GHL stores any string, `
        + 'but the builder cannot render one outside this list). Nothing was sent.');
    }
    out[k] = v[k];
  }
  if ('languages' in v) {
    if (!Array.isArray(v.languages) || !v.languages.length || v.languages.some((x) => typeof x !== 'string' || !x.trim())) {
      throw new IRError('SCHEMA', 's2sBehaviour.languages must be a non-empty array of language codes; it REPLACES the stored list');
    }
    // the server keeps only the base language: send what it will store, so the read-back verifies exactly
    out.languages = [...new Set(v.languages.map((x) => x.trim().split(/[-_]/)[0].toLowerCase()))];
  }
  return out;
}

// Top-level keys the update may send, beyond the nested ones: the flat builder-save field list (the create tool's
// follow-up PUT) plus the partial-save keys. Everything else is refused rather than silently sent.
export const WRITABLE = new Set([
  'advancedSettingsEnabled', 'agentName', 'agentPrompt', 'agentWorkingHours', 'ambientSoundVolume', 'backchannelFrequency',
  'backchannelWords', 'backgroundSound', 'beginMessageDelayMs', 'boostedKeywords', 'businessName', 'callEndWorkflowIds',
  'customSttConfig', 'denoisingMode', 'enableBackchannel', 'enableDynamicResponsiveness', 'enableDynamicVoiceSpeed',
  'endCallAfterSilenceMs', 'interruptionSensitivity', 'isAgentAsBackupDisabled', 'ivrOption', 'knowledgeBaseIds',
  'knowledgeBasePrompt', 'language', 'llmModel', 'maxCallDuration', 'modelTemperature', 'normalizeForSpeech',
  'pronunciationDictionary', 'reminderAfterIdleTimeSeconds', 'reminderFrequency', 'responsiveness', 'ringDurationSeconds',
  'saveCallSummaryAsNote', 'sendUserIdleReminders', 'sttMode', 'timezone', 'vocabSpecialization', 'voiceId', 'voiceModel',
  'voiceSpeed', 'voiceTemperature', 'voiceVolume', 'voicemailOption', 'welcomeMessage', 'welcomeMessageMode',
  ...NESTED_WHOLE, 'sessionVariables', 's2sBehaviour', 'prompts', 'disabledPrompts',
  // the builder's save sends these too (voiceAiApp 2cd393ea@118300–121361)
  'languages', 'beginAfterUserSilenceMs', 'spamConfig',
]);

// spamConfig { postCallAnalysis { enabled, blockThreshold, notifyModes admin|custom, notifyEmails } } — the after-call
// spam block. Two levels deep, so postCallAnalysis is laid over the stored one and sent whole.
const SPAM_KEYS = ['enabled', 'blockThreshold', 'notifyModes', 'notifyEmails'];
export function compileSpamConfigUpdate(current, v) {
  if (!isObj(v) || Object.keys(v).some((k) => k !== 'postCallAnalysis') || !isObj(v.postCallAnalysis)) {
    throw new IRError('SCHEMA', 'spamConfig must be { postCallAnalysis: { enabled?, blockThreshold?, notifyModes?, notifyEmails? } }');
  }
  const other = Object.keys(v.postCallAnalysis).filter((k) => !SPAM_KEYS.includes(k));
  if (other.length) throw new IRError('SPEC_KEY_UNAPPLIED', `spamConfig.postCallAnalysis.${other.join(', ')} is not a field (it takes ${SPAM_KEYS.join(', ')}). Nothing was sent.`);
  const stored = readFlat(current, 'spamConfig')?.postCallAnalysis;
  const p = { enabled: false, blockThreshold: 5, notifyModes: ['admin'], notifyEmails: [], ...(isObj(stored) ? stored : {}), ...v.postCallAnalysis };
  if (typeof p.enabled !== 'boolean') throw new IRError('SCHEMA', 'spamConfig.postCallAnalysis.enabled must be a boolean');
  if (typeof p.blockThreshold !== 'number') throw new IRError('SCHEMA', 'spamConfig.postCallAnalysis.blockThreshold must be a number');
  if (!Array.isArray(p.notifyModes) || !p.notifyModes.length || p.notifyModes.some((m) => m !== 'admin' && m !== 'custom')) {
    throw new IRError('SCHEMA', 'spamConfig.postCallAnalysis.notifyModes must be a non-empty array of admin, custom');
  }
  if (!Array.isArray(p.notifyEmails) || p.notifyEmails.some((e) => typeof e !== 'string' || !e.trim())) {
    throw new IRError('SCHEMA', 'spamConfig.postCallAnalysis.notifyEmails must be an array of email addresses');
  }
  // as the builder saves it: its four keys only (the read adds notifyMode / notifyEnabled, which the builder never sends),
  // emails only with the custom mode
  const notifyModes = [...new Set(p.notifyModes)];
  return { postCallAnalysis: { enabled: p.enabled, blockThreshold: p.blockThreshold, notifyModes,
    notifyEmails: notifyModes.includes('custom') ? p.notifyEmails.map((e) => e.trim()) : [] } };
}

// Separate resources, or keys whose write lives elsewhere.
const ELSEWHERE = {
  actions: 'actions are their own resource (POST/PUT/DELETE /voice-ai/actions)',
  callTransferActions: 'actions are their own resource', contactFieldActions: 'actions are their own resource',
  workflowActions: 'actions are their own resource', smsActions: 'actions are their own resource',
  customActions: 'actions are their own resource', agentTransferActions: 'actions are their own resource',
  capActions: 'actions are their own resource', appointmentBookingAction: 'actions are their own resource',
  mcpServers: 'MCP servers are their own resource (/voice-ai/mcp/*)',
  inboundNumber: 'numbers are assigned on the deploy screen (location-wide)', inboundNumbers: 'numbers are assigned on the deploy screen (location-wide)',
  inboundPhoneNumber: 'numbers are assigned on the deploy screen (location-wide)', numberPoolId: 'numbers are assigned on the deploy screen (location-wide)',
  provider: 'the provider changes only through the upgrade (switch-provider) path',
  // Measured 2026-09-29 on a test agent: the builder save still sends patienceLevel, GHL answers 200 and stores it nowhere
  // (absent from every read, create PUT and partial PUT alike). A write that changes nothing is refused.
  patienceLevel: 'GHL accepts patienceLevel and stores nothing (a legacy control, measured 2026-09-29); tune responsiveness / interruptionSensitivity instead',
};

// Bounds the VOICE PROVIDER enforces after GHL has already stored the value (see the header). Refused here so the
// record never diverges. GHL's own validator refuses the other bounds with nothing written, so they need no copy here.
const PROVIDER_BOUNDS = {
  beginMessageDelayMs: [0, 5000, 'Begin message delay ms must be between 0 and 5 seconds'],
  // Measured 2026-09-28: 1.5 answered 400 "backchannel_frequency must be within [0,1]" and was stored.
  backchannelFrequency: [0, 1, 'backchannel_frequency must be within [0,1]'],
};

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Where the READ carries a flat write key. */
export function readFlat(record, key) {
  const s = record?.agentSettings ?? {};
  // on a speech-to-speech agent (provider lc) a flat voiceId lands in s2sBehaviour.voiceId; the TTS voice is untouched
  // (measured 2026-09-28: {voiceId:'cedar'} → agentSettings.s2sBehaviour.voiceId 'cedar', agentSettings.voice unchanged)
  if (key === 'voiceId') return (record?.provider === 'lc' ? s.s2sBehaviour?.voiceId : undefined) ?? s.voice?.voiceId ?? record?.voiceId;
  if (key === 'language') return isObj(s.language) ? s.language.code : (s.language ?? record?.language);
  if (key === 'ringDurationSeconds') return typeof s.ringDurationMs === 'number' ? s.ringDurationMs / 1000 : record?.ringDurationSeconds;
  if (key === 'welcomeMessage') return record?.welcomeMessage ?? record?.agentWelcomeMessage;
  if (key in (record ?? {})) return record[key];
  return s[key];
}

// sessionVariables: the PUT replaces the whole array (measured 2026-09-28; the builder uses PATCH, the PUT writes them
// too). So the update sends stored ∪ spec by name: an entry updates the stored variable of that name or is appended,
// `{ name, remove: true }` removes one, and nothing else stored is ever dropped. Server rules, pre-checked (each
// measured as a 422/400 that writes nothing): name `session.` + [A-Za-z0-9_-], ≤ 64 characters, unique; dataType one
// of string · number · boolean · object · array.
const SESSION_VAR_NAME = /^session\.[A-Za-z0-9_-]+$/;
const SESSION_VAR_TYPES = ['string', 'number', 'boolean', 'object', 'array'];
export function mergeSessionVariables(stored, entries) {
  if (!Array.isArray(entries) || !entries.length) {
    throw new IRError('SCHEMA', 'sessionVariables must be a non-empty array of { name, label?, dataType?, defaultValue?, description? } '
      + '(or { name, remove: true }). It is merged into the stored list by name; nothing stored is dropped unless removed by name.');
  }
  const out = (Array.isArray(stored) ? stored : []).map((v) => ({ ...v }));
  const seen = new Set();
  for (const e of entries) {
    if (!isObj(e) || typeof e.name !== 'string') throw new IRError('SCHEMA', 'each sessionVariables entry needs a string name');
    if (seen.has(e.name)) throw new IRError('SCHEMA', `sessionVariables names ${e.name} twice (the server refuses duplicates: 400 "Duplicate session variable name")`);
    seen.add(e.name);
    const i = out.findIndex((v) => v.name === e.name);
    if (e.remove === true) {
      if (i < 0) throw new IRError('SCHEMA', `cannot remove session variable ${e.name}: the agent has none of that name. Nothing was sent.`);
      out.splice(i, 1);
      continue;
    }
    if (!SESSION_VAR_NAME.test(e.name)) throw new IRError('SCHEMA', `session variable name ${JSON.stringify(e.name)} must be "session." followed by letters, numbers, underscores or dashes (server rule)`);
    if (e.name.length > 64) throw new IRError('SCHEMA', `session variable name ${e.name} exceeds 64 characters (server rule)`);
    const { remove, ...fields } = e;
    const next = i < 0 ? { label: e.name.slice('session.'.length), dataType: 'string', defaultValue: '', ...fields } : { ...out[i], ...fields };
    if (!SESSION_VAR_TYPES.includes(next.dataType)) throw new IRError('SCHEMA', `session variable ${e.name} dataType must be one of ${SESSION_VAR_TYPES.join(', ')} (server rule)`);
    if (i < 0) out.push(next); else out[i] = next;
  }
  return out;
}

// System-prompt sections (measured 2026-09-28 on a test agent, each read back): `prompts` holds only the overridden
// sections; a PUT MERGES by section and `{section: null}` REMOVES the override (the section returns to Default).
// GHL STORES exactly these five — the builder's System Prompts sections. /prompts/defaults is NOT the list: it serves
// endCall / endCallSts / endCallSpamDetection / greetingRule, which a prompts write answers 200 and silently DROPS, and
// it does not serve personality / appointmentBooking, which are stored.
export const PROMPT_SECTIONS = ['personality', 'appointmentBooking', 'dateAndTimeAwareness', 'numericAndEmailHandling', 'emailConfirmationProcess'];
const PROMPT_ELSEWHERE = {
  endCall: 'the hangup prompt is endCallConfig.instruction (send endCallConfig)',
  endCallSts: 'the speech-to-speech hangup prompt is endCallConfig.instruction (send endCallConfig)',
  endCallSpamDetection: 'the spam rule is endCallConfig.spamDetectionInstruction (send endCallConfig)',
  greetingRule: 'GHL does not store it: a prompts write answered 200 and dropped it',
};
export function compilePrompts(v) {
  if (!isObj(v) || !Object.keys(v).length) throw new IRError('SCHEMA', 'prompts must be an object of { section: text | null }');
  const elsewhere = Object.keys(v).filter((k) => k in PROMPT_ELSEWHERE);
  if (elsewhere.length) {
    throw new IRError('SPEC_KEY_UNAPPLIED', elsewhere.map((k) => `prompts.${k}: ${PROMPT_ELSEWHERE[k]}`).join('; ') + '. Nothing was sent.');
  }
  const unknown = Object.keys(v).filter((k) => !PROMPT_SECTIONS.includes(k));
  if (unknown.length) {
    throw new IRError('SPEC_KEY_UNAPPLIED', `unknown system-prompt section(s) [${unknown.join(', ')}]. Sections GHL stores: `
      + `${PROMPT_SECTIONS.join(', ')}. Nothing was sent. If GHL has added a section, write it with raw_request (PUT /voice-ai/agents/{id} {prompts}) and read the agent back: a section it does not store answers 200 and is dropped.`);
  }
  for (const [k, text] of Object.entries(v)) {
    if (text !== null && (typeof text !== 'string' || !text.trim())) {
      throw new IRError('SCHEMA', `prompts.${k} must be text, or null to reset the section to GHL's default`);
    }
  }
  return { ...v };
}

// A new name or new hours go by PATCH, and with nothing else beside them. The plain PUT brings an old agent up to date while it saves: another model
// (gpt-4o became gpt-4.1), another voice provider, filled defaults (bl-468). What is shown of PATCH, by this tool with the login of
// the app, live 2026-12-24 (TESTPN-261223-f1-8ku5): the name alone and the hours alone were stored and no other field moved; on a COPY the first change, the name,
// set the voice provider from ELEVEN_LABS to RETELL, the voice id stayed the same, and the hours after it moved nothing. Not run: an agent of an older model, a
// speech-to-speech agent, the hours as the first change of a copy. So the read after it compares every field, as always.
const BY_PATCH = ['agentName', 'agentWorkingHours'];
const baseCode = (code) => code.trim().split(/[-_]/)[0].toLowerCase();
const OLD_MODEL = 'gpt-4o';   // the one that a save was seen to replace
/** A copy, or an agent of an older version, shows another voice provider beside its own. */
const isUnsettled = (record) => typeof record?.provider === 'string' && record.provider !== 'lc' && typeof record.agentSettings?.voice?.provider === 'string' && record.agentSettings.voice.provider !== record.provider;
/** What a save can move beside the keys that it names, in words for the person: only what was seen. */
function warningsFor(current, spec, { isPatch, cut }) {
  const seen = current.agentSettings?.voice?.provider, own = current.provider, says = [];
  if (isUnsettled(current)) says.push(`This agent shows the voice provider ${seen} beside its own ${own}: it is a copy, or an agent of an older version. ${isPatch ? `A first change can set it to ${own}: seen live on a copy, with the name alone.${'agentName' in spec ? '' : ' The hours as the first change of a copy were not run.'}`
    : 'This save can change more than you name (seen: the model gpt-4o became gpt-4.1, and another voice provider). The answer lists it.'}`);
  else if (!isPatch && spec.llmModel === undefined && readFlat(current, 'llmModel') === OLD_MODEL) says.push(`This agent has the model ${OLD_MODEL}: a save like this once made gpt-4.1 of it, with another voice provider. The answer lists what changed.`);
  if (cut) says.push(`This save sends only ${cut.sent} of its languages (${cut.stored.join(', ')}): HighLevel refuses two in this place for a speech-to-speech model.${cut.isKept ? ' s2sBehaviour holds them all.' : ` ${cut.next}`}`);
  return says.join(' ');
}

export function compileVoiceAiPartialUpdate(current, spec, { agentId, locationId } = {}) {
  if (!agentId) throw new IRError('MISSING_FIELD', 'update_voiceai_agent requires agentId');
  if (!isObj(current)) throw new IRError('SCHEMA', 'the CURRENT agent record is required — read it first');
  if (!isObj(spec) || !Object.keys(spec).length) throw new IRError('SCHEMA', 'spec must name at least one field to change');
  const elsewhere = Object.keys(spec).filter((k) => k in ELSEWHERE);
  if (elsewhere.length) {
    throw new IRError('SPEC_KEY_UNAPPLIED', `update_voiceai_agent does not write [${elsewhere.join(', ')}]: `
      + elsewhere.map((k) => `${k} — ${ELSEWHERE[k]}`).join('; ') + '. Nothing was sent.');
  }
  const unknown = Object.keys(spec).filter((k) => !WRITABLE.has(k));
  if (unknown.length) {
    throw new IRError('SPEC_KEY_UNAPPLIED', `unknown or read-only key(s) [${unknown.join(', ')}] — refused rather than sent. `
      + `Writable keys: ${[...WRITABLE].sort().join(', ')}.`);
  }
  for (const [k, [lo, hi, msg]] of Object.entries(PROVIDER_BOUNDS)) {
    if (k in spec && (typeof spec[k] !== 'number' || spec[k] < lo || spec[k] > hi)) {
      throw new IRError('SCHEMA', `${k} must be ${lo}–${hi} (${msg}). The provider enforces this AFTER GHL stores the value, `
        + 'so an out-of-range write leaves the agent diverged; it is refused here. Nothing was sent.');
    }
  }
  const at = locationId ?? current.locationId; const isPatch = Object.keys(spec).every((k) => BY_PATCH.includes(k));
  const willSpeak = spec.llmModel === undefined ? current.provider === 'lc' : isS2sModel(spec.llmModel);   // a speech-to-speech model keeps its languages in s2sBehaviour (bl-473)
  const body = { locationId: at };
  // A lone knowledgeBasePrompt is accepted and ignored, so it travels with the stored KB ids, as the builder sends it.
  if ('knowledgeBasePrompt' in spec && !('knowledgeBaseIds' in spec)) {
    const ids = Array.isArray(current.knowledgeBaseIds) ? current.knowledgeBaseIds : [];
    if (!ids.length) {
      throw new IRError('SCHEMA', 'knowledgeBasePrompt needs a knowledge base on the agent: none is attached, and the '
        + 'prompt lives on the knowledge-base action the attach creates. Send knowledgeBaseIds with it. Nothing was sent.');
    }
    body.knowledgeBaseIds = ids;
  }
  const expected = {};
  for (const [k, v] of Object.entries(spec)) {
    if (NESTED_WHOLE.includes(k)) {
      if (!isObj(v)) throw new IRError('SCHEMA', `${k} must be an object (it is sent whole, merged over the stored one)`);
      const refused = Object.keys(v).filter((x) => READ_ONLY_INNER[k]?.includes(x));
      if (refused.length) {
        throw new IRError('SPEC_KEY_UNAPPLIED', `${k}.${refused.join(', ')} is read-only: the agent read carries it but the `
          + 'write refuses it (422 "should not exist"). Drop it from the spec. Nothing was sent.');
      }
      const stored = readFlat(current, k);
      body[k] = writable(k, { ...(isObj(stored) ? stored : {}), ...v });
    } else if (k === 'prompts') {
      body[k] = compilePrompts(v);
    } else if (k === 'disabledPrompts') {
      // whole-array replace, as the builder sends it; clearing ([]) is not measured (the builder never sends an empty list)
      if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x.trim())) {
        throw new IRError('SCHEMA', 'disabledPrompts must be a non-empty array of section names (it replaces the stored list). '
          + 'An empty list is refused: clearing it has not been measured. Nothing was sent.');
      }
      body[k] = [...v];
    } else if (k === 's2sBehaviour') {
      body[k] = compileS2sBehaviour(current, v);
    } else if (k === 'sessionVariables') {
      body[k] = mergeSessionVariables(current.sessionVariables, v);
    } else if (k === 'spamConfig') {
      body[k] = compileSpamConfigUpdate(current, v);
    } else if (k === 'languages') {
      if (!Array.isArray(v) || !v.length || v.some((x) => typeof x !== 'string' || !x.trim())) {
        throw new IRError('SCHEMA', 'languages must be a non-empty array of language codes (the builder\'s multi-select; it replaces the stored list)');
      }
      if (willSpeak && v.length > 1) {
        throw new IRError('SPEC_KEY_UNAPPLIED', `a speech-to-speech agent takes no list of languages here (HighLevel answers 422 "No single speech-to-text provider supports this combination"). `
          + `${spec.llmModel === undefined ? 'Send' : 'Change llmModel in its own call, then send'} {"s2sBehaviour":{"languages":${JSON.stringify([...new Set(v.map(baseCode))])}}}. Nothing was sent.`);
      }
      body[k] = [...v];
    } else if (k === 'beginAfterUserSilenceMs') {
      const mode = spec.welcomeMessageMode ?? readFlat(current, 'welcomeMessageMode');
      if (mode !== 'user_first') {
        throw new IRError('SPEC_KEY_UNAPPLIED', `beginAfterUserSilenceMs applies only with welcomeMessageMode "user_first" (the agent's is ${JSON.stringify(mode)}); send welcomeMessageMode with it. Nothing was sent.`);
      }
      if (typeof v !== 'number' || v < 0) throw new IRError('SCHEMA', 'beginAfterUserSilenceMs must be a non-negative number of milliseconds');
      body[k] = v;
    } else {
      body[k] = v;
    }
    expected[k] = body[k];
  }
  // GHL resets agentSettings.languages to [] on a partial PUT that omits it (header). Read-modify-write: carry the stored
  // list unless the caller named `languages`. It is not an expected/verified key: the collateral diff still compares it
  // before and after, so a server that stops honouring it is reported as AGENT_COLLATERAL_CHANGED, not hidden.
  const storedLanguages = current.agentSettings?.languages; const stored = Array.isArray(storedLanguages) && storedLanguages.length ? [...storedLanguages] : null;
  const carried = !('languages' in spec) && stored ? (willSpeak ? stored.slice(0, 1) : stored) : null; const setKeys = Object.keys(spec);
  const warned = (patch, short = null) => { const warning = warningsFor(current, spec, { isPatch: patch, cut: short }); return warning ? { warning } : {}; };
  if (isPatch) {
    const { locationId: _query, ...fields } = body;
    return { method: 'PATCH', path: `/voice-ai/agents/${agentId}`, writePath: `/voice-ai/agents/${agentId}?locationId=${encodeURIComponent(at)}`, locationId: at, body: fields, expected, setKeys, ...(stored ? { languages: willSpeak ? stored.slice(0, 1) : stored, storedLanguages: stored, codes: willSpeak ? [...new Set(stored.map(baseCode))] : null } : {}), ...warned(true) };
  }
  if (carried) body.languages = carried;
  const codes = carried && carried.length < stored.length ? [...new Set(stored.map(baseCode))] : null, holdsAll = (list) => Array.isArray(list) && codes.every((c) => list.includes(c));
  // Known before the save only for an agent that speaks already: a new model writes s2sBehaviour anew.
  const cut = codes && { sent: carried[0], stored, codes, isKept: holdsAll(spec.s2sBehaviour?.languages ?? (spec.llmModel === undefined ? readFlat(current, 's2sBehaviour')?.languages : null)),
    next: `Send {"s2sBehaviour":{"languages":${JSON.stringify(codes)}}} next, or it speaks only ${carried[0]}.` };
  return { method: 'PUT', path: `/voice-ai/agents/${agentId}`, writePath: `/voice-ai/agents/${agentId}`, locationId: at, body, expected, setKeys, ...(carried ? { carried: { languages: carried } } : {}),
    ...(cut ? { cut } : {}), ...warned(false, cut) };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const KB_KEYS = ['knowledgeBaseIds', 'knowledgeBasePrompt'];
const MODEL_CASCADE = new Set(['provider', 'providerAgentId', 'providerAgents', 'agentSettings.s2sBehaviour']);
const kbActions = (record) => (record?.actions ?? []).filter((a) => a?.actionType === 'KNOWLEDGE_BASE');

/** The value the READ shows for a set key; knowledgeBasePrompt lives on the KNOWLEDGE_BASE action(s). */
function readSet(record, key) {
  if (key === 'knowledgeBasePrompt') {
    const prompts = [...new Set(kbActions(record).map((a) => a.actionParameters?.triggerPrompt))];
    return prompts.length === 1 ? prompts[0] : prompts;
  }
  return writable(key, readFlat(record, key));
}
const IGNORE = new Set(['updatedAt', 'traceId', '__v']);

/** Every readable field of a record, flattened one level (agentSettings.* and top level) for the collateral diff. */
function fields(record) {
  const out = {};
  for (const [k, v] of Object.entries(record ?? {})) if (!IGNORE.has(k) && k !== 'agentSettings') out[k] = v;
  for (const [k, v] of Object.entries(record?.agentSettings ?? {})) out[`agentSettings.${k}`] = v;
  // s2sBehaviour.totalTokens is DERIVED: GHL recounts the prompt's tokens on every write (measured 2026-09-28: an
  // agentPrompt / welcomeMessage change moved it 1187 → 1180 and nothing else). It is not collateral.
  if (isObj(out['agentSettings.s2sBehaviour'])) {
    const { totalTokens, ...rest } = out['agentSettings.s2sBehaviour'];
    out['agentSettings.s2sBehaviour'] = rest;
  }
  return out;
}

// The read-side names each set key can surface under, so the collateral diff does not flag the key we set.
function readNames(key) {
  if (key === 'voiceId') return ['agentSettings.voice', 'voiceId'];
  if (key === 'language') return ['agentSettings.language', 'language'];
  if (key === 'ringDurationSeconds') return ['agentSettings.ringDurationMs'];
  if (key === 'welcomeMessage') return ['welcomeMessage', 'agentWelcomeMessage'];
  return [key, `agentSettings.${key}`];
}

const WAIT_MS = 2_000;   // before the second read of a PATCH that seems to have saved nothing
const later = (ms) => new Promise((done) => { setTimeout(done, ms); });
export async function executeVoiceAiUpdate({ plan, before, gw, serverMessage, sleep = later }) {
  const read = async () => {
    const r = await gw.call('GET', `${plan.path}?locationId=${encodeURIComponent(plan.locationId)}`);
    const record = r?.ok ? r.json?.agent ?? r.json : null;
    // An answer without a record is no read. Taken for one, every value looks changed, and the old ones are written back.
    return Object.keys(record ?? {}).some((k) => k !== 'traceId') ? record : null;
  };
  const put = await gw.call(plan.method, plan.writePath, plan.body);
  let after = await read();
  if (!after) return { ok: false, code: 'AGENT_VERIFY_UNREACHABLE', detail: 'the write answered but the agent could not be re-read; nothing is proven' };

  if (!put?.ok) {
    // A refusal may still have stored the value (provider-side refusals do). Put back what changed.
    const stored = plan.setKeys.filter((k) => !same(readFlat(after, k), readFlat(before, k)));
    const message = serverMessage(put?.json) ?? `HTTP ${put?.status ?? '?'}`;
    if (!stored.length) return { ok: false, code: 'AGENT_UPDATE_FAILED', status: put?.status ?? null, detail: message, written: [] };
    const undo = plan.method === 'PATCH' ? {} : { locationId: plan.locationId, ...(plan.carried ?? {}) }; // the write-back is a partial PUT too: it must carry languages
    for (const k of stored) {
      // prompts merge by section: restore exactly the sections sent (a stored text, or null where none was stored)
      undo[k] = k === 'prompts'
        ? Object.fromEntries(Object.keys(plan.body.prompts).map((s) => [s, before?.prompts?.[s] ?? null]))
        : writable(k, readFlat(before, k) ?? (k === 'agentWorkingHours' ? [] : undefined));
    }
    const u = await gw.call(plan.method, plan.writePath, undo);
    const again = await read();
    const diverged = stored.filter((k) => !same(readFlat(again, k), readFlat(before, k)));
    const restored = diverged.length === 0 && Boolean(u?.ok);
    // Both facts, with values: what the refusal left stored, and what the record reads after the write-back.
    const values = Object.fromEntries(stored.map((k) => [k, { sent: plan.body[k], storedAfterRefusal: readFlat(after, k),
      restoredTo: readFlat(before, k), readsNow: again ? readFlat(again, k) : undefined }]));
    if (!restored) {
      return {
        ok: false, code: 'PROVIDER_REFUSED_RESTORE_FAILED', status: put?.status ?? null, detail: message,
        written: stored, restored: false, values, diverged,
        warning: `🔴 The refusal stored [${stored.join(', ')}] and writing the previous values back did NOT verify for `
          + `[${diverged.join(', ') || stored.join(', ')}]. The GHL record and the voice provider now DISAGREE on those fields — `
          + 're-read the agent and write a valid value for each.',
      };
    }
    return {
      ok: false, code: 'PROVIDER_REFUSED_BUT_STORED', status: put?.status ?? null, detail: message,
      written: stored, restored: true, values,
      warning: `The refusal came back AFTER GHL stored [${stored.join(', ')}] — the GHL record and the voice provider disagreed. `
        + 'The previous values were written back and read back (data.values shows sent / stored / restored / now).',
    };
  }

  // Yes, and the agent reads as before: a slow read, or nothing was saved. Only a second read tells.
  const asBefore = (record) => plan.setKeys.filter((k) => !same(readFlat(record, k), plan.body[k]) && same(readFlat(record, k), readFlat(before, k)));
  if (plan.method === 'PATCH' && asBefore(after).length) {
    await sleep(WAIT_MS); const again = await read();
    if (!again) return { ok: false, code: 'AGENT_VERIFY_UNREACHABLE', detail: `HighLevel answered yes, the first read showed ${asBefore(after).join(' and ')} as before, and the second read gave no agent: nobody knows if it is saved. Read the agent before you send it again` };
    after = again;
  }

  // A PUT that does not send the languages empties them. If a PATCH does the same, the list goes back, by the same way.
  const inSpeechHolds = (codes) => { const list = readFlat(after, 's2sBehaviour')?.languages; return Array.isArray(list) && codes.every((c) => list.includes(c)); }, notes = plan.cut && !inSpeechHolds(plan.cut.codes) ? [`A speech-to-speech agent keeps its languages in s2sBehaviour. ${plan.cut.next}`] : []; const languagesOf = (record) => record?.agentSettings?.languages; let isLost = plan.languages && !same(languagesOf(after), plan.storedLanguages);
  if (isLost) {
    await gw.call(plan.method, plan.writePath, { languages: plan.languages }); const again = await read();
    if (again) { after = again; isLost = !same(languagesOf(after), plan.languages); if (!isLost) notes.push(plan.languages.length === plan.storedLanguages.length ? 'HighLevel emptied the list of languages with this change; it was put back and read.' : `HighLevel emptied the list of languages with this change. ${plan.languages[0]} was put back and read: beside a speech-to-speech model HighLevel refuses more than one here.${inSpeechHolds(plan.codes) ? ' s2sBehaviour holds them all.' : ` Send {"s2sBehaviour":{"languages":${JSON.stringify(plan.codes)}}} for the others.`}`); }
  }

  const confirmed = []; const mismatches = [];
  // s2sBehaviour is a merge: verify the keys sent, and treat any other s2sBehaviour key moving as collateral below
  const pick = (o, keys) => Object.fromEntries(keys.filter((x) => isObj(o) && x in o).map((x) => [x, o[x]]));
  const got = (k) => {
    if (k === 's2sBehaviour') return pick(readFlat(after, k), Object.keys(plan.expected[k]));
    // the read adds notifyMode / notifyEnabled beside the four keys sent: verify the four
    if (k === 'spamConfig') return { postCallAnalysis: pick(readFlat(after, k)?.postCallAnalysis, Object.keys(plan.expected[k].postCallAnalysis)) };
    // a section sent as null is verified by its ABSENCE from the stored overrides
    if (k === 'prompts') return Object.fromEntries(Object.keys(plan.expected.prompts).map((s) => [s, after?.prompts?.[s] ?? null]));
    return readSet(after, k);
  };
  for (const k of plan.setKeys) (same(got(k), plan.expected[k]) ? confirmed : mismatches).push(k);
  const setNames = new Set(plan.setKeys.flatMap(readNames));
  const b = fields(before); const a = fields(after);
  const changed = []; const cascade = [];
  const modelChange = plan.setKeys.includes('llmModel');
  const kbChange = plan.setKeys.some((k) => KB_KEYS.includes(k));
  const nonKb = (list) => JSON.stringify((list ?? []).filter((x) => x?.actionType !== 'KNOWLEDGE_BASE'));
  const kbIds = new Set([...kbActions(before), ...kbActions(after)].map((x) => x._id));
  // A rename re-templates the prompt: GHL rewrites every occurrence of the old agentName inside agentPrompt (live
  // 2026-09-28, twice). That is expected ONLY when agentName was sent, agentPrompt was not, and replacing the old name
  // with the new one at every occurrence reproduces the new prompt exactly — any other prompt change stays collateral.
  const retemplated = [];
  const oldName = readFlat(before, 'agentName'); const newName = plan.body.agentName;
  const renameOnly = plan.setKeys.includes('agentName') && !plan.setKeys.includes('agentPrompt')
    && typeof oldName === 'string' && oldName.length > 0 && typeof newName === 'string' && oldName !== newName;
  const isRetemplate = (x, y) => renameOnly && typeof x === 'string' && typeof y === 'string' && x.includes(oldName)
    && x.split(oldName).join(newName) === y;
  for (const k of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (setNames.has(k)) continue;
    // an s2s voice change moves s2sBehaviour.voiceId: expected, while any other s2s key moving stays collateral
    if (k === 'agentSettings.s2sBehaviour' && plan.setKeys.includes('voiceId')) {
      const omitVoice = (o) => (isObj(o) ? Object.fromEntries(Object.entries(o).filter(([x]) => x !== 'voiceId')) : o);
      if (same(omitVoice(b[k]), omitVoice(a[k]))) continue;
    }
    // Attaching or detaching a knowledge base mints or removes its KNOWLEDGE_BASE action: expected, not collateral.
    if (kbChange && k === 'actions' && nonKb(b[k]) === nonKb(a[k])) continue;
    if (kbChange && k === 'actionIds' && same((b[k] ?? []).filter((x) => !kbIds.has(x)), (a[k] ?? []).filter((x) => !kbIds.has(x)))) continue;
    if (same(b[k], a[k])) continue;
    // A copy shows another voice provider until its first change; then it has its own again (bl-1597).
    if (k === 'agentSettings.voice' && isObj(b[k]) && isObj(a[k]) && a[k].provider !== b[k].provider && a[k].provider === after.provider && same({ ...b[k], provider: null }, { ...a[k], provider: null })) {
      notes.push(`The voice provider reads ${a[k].provider} now, before ${b[k].provider}: a copy, or an agent of an older version, gets its own back at a change. The voice id is the same; nobody has compared the sound.`); continue;
    }
    if ((modelChange || plan.cut || plan.codes) && k === 'agentSettings.languages' && same(a[k], plan.body.languages ?? plan.languages)) { cascade.push({ key: k, before: b[k], after: a[k] }); continue; }
    if (k === 'agentPrompt' && isRetemplate(b[k], a[k])) { retemplated.push({ key: k, from: oldName, to: newName }); continue; }
    if (b[k] === undefined && isObj(a[k]) && !Object.keys(a[k]).length) continue; // e.g. prompts: undefined -> {}
    if (modelChange && MODEL_CASCADE.has(k)) { cascade.push({ key: k, before: b[k], after: a[k] }); continue; }
    changed.push({ key: k, before: b[k], after: a[k] });
  }
  if (plan.setKeys.includes('prompts')) {
    const pb = before?.prompts ?? {}; const pa = after?.prompts ?? {};
    for (const s of new Set([...Object.keys(pb), ...Object.keys(pa)])) {
      if (s in plan.expected.prompts) continue;
      if (!same(pb[s], pa[s])) changed.push({ key: `prompts.${s}`, before: pb[s], after: pa[s] });
    }
  }
  if (plan.setKeys.includes('s2sBehaviour')) {
    const sb = readFlat(before, 's2sBehaviour') ?? {}; const sa = readFlat(after, 's2sBehaviour') ?? {};
    const sent = Object.keys(plan.expected.s2sBehaviour);
    for (const k of new Set([...Object.keys(sb), ...Object.keys(sa)])) {
      if (sent.includes(k) || k === 'totalTokens') continue; // totalTokens is recomputed by the server on every write
      if (!same(sb[k], sa[k])) changed.push({ key: `agentSettings.s2sBehaviour.${k}`, before: sb[k], after: sa[k] });
    }
  }
  // Where the old name still stands, a caller still hears it.
  if (plan.setKeys.includes('agentName') && typeof oldName === 'string' && oldName.trim().length > 1 && typeof newName === 'string' && oldName !== newName) {
    const left = ['agentPrompt', 'welcomeMessage'].filter((k) => !plan.setKeys.includes(k)).map((k) => [k, String(readFlat(after, k) ?? '').split(newName).join('').split(oldName).length - 1]).filter(([, n]) => n > 0);
    if (left.length) notes.push(`The old name "${oldName}" still stands in ${left.map(([k, n]) => `${k} (${n === 1 ? 'once' : `${n} times`})`).join(' and ')}: callers hear it there. Change these texts in a call of their own, if they must hear the new name.`);
  }
  const verification = { verified: mismatches.length === 0 && confirmed.length > 0, confirmed, mismatches };
  const collateral = { unchanged: changed.length === 0, changed, ...(cascade.length ? { cascade } : {}),
    ...(retemplated.length ? { retemplated, note: `GHL re-templated the agent name inside agentPrompt ("${oldName}" → "${newName}" at every occurrence); nothing else in the prompt moved` } : {}) };
  if (changed.length) {
    return { ok: false, code: 'AGENT_COLLATERAL_CHANGED', verification, collateral,
      ...(notes.length ? { notes } : {}), detail: `the update moved ${changed.length} field(s) it was not asked to touch: ${changed.map((c) => c.key).join(', ')}${isLost ? `. The list of languages was emptied and did not go back: send it with update_voiceai_agent ${JSON.stringify(plan.codes?.length > 1 ? { s2sBehaviour: { languages: plan.codes } } : { languages: plan.languages })}` : ''}` };
  }
  const unsaved = plan.method === 'PATCH' ? asBefore(after) : [];
  if (unsaved.length) {
    const saved = plan.setKeys.filter((k) => !unsaved.includes(k));
    return { ok: false, code: 'AGENT_VERIFY_MISMATCH', verification, collateral, unsaved, ...(notes.length ? { notes } : {}),
      detail: `HighLevel answered yes and saved ${saved.length ? `${saved.join(' and ')}, but not ${unsaved.join(' and ')}` : `nothing of ${unsaved.join(' and ')}`}: two reads show it as before` };
  }
  if (mismatches.length) {
    return { ok: false, code: 'AGENT_VERIFY_MISMATCH', verification, collateral, ...(notes.length ? { notes } : {}),
      detail: `accepted but not stored as sent: [${mismatches.join(', ')}] — e.g. backchannelWords reads back [] while enableBackchannel is off` };
  }
  return { ok: true, verification, collateral, ...(notes.length ? { notes } : {}) };
}
