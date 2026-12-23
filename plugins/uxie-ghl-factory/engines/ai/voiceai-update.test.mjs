import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileVoiceAiPartialUpdate, executeVoiceAiUpdate, readFlat } from './voiceai-update.mjs';
import { serverMessage } from './driver.mjs';

const RECORD = () => ({
  id: 'A', agentName: 'TEST agent', locationId: 'L', llmModel: 'gpt-4.1', timezone: 'Europe/London',
  translation: { enabled: false, language: null },
  sendPostCallNotificationTo: { admins: true, allUsers: false, contactAssignedUser: false, specificUsers: [], customEmails: [] },
  agentSettings: { maxCallDuration: 900, beginMessageDelayMs: 0, voice: { voiceId: 'v1', name: 'Jessica', provider: 'RETELL' },
    language: { code: 'en-US', name: 'English' }, ringDurationMs: 5000, backchannelWords: [], enableBackchannel: false },
});

// A fake server with the measured semantics: top-level merge, flat write → nested read, nested objects whole.
function fakeGw({ record, refuse = null, storeOnRefuse = false, drop = [], collateral = null, wipeLanguages = false } = {}) {
  let rec = record; const calls = [];
  const SETTINGS = new Set(Object.keys(rec.agentSettings));
  const apply = (body) => {
    const next = structuredClone(rec);
    for (const [k, v] of Object.entries(body)) {
      if (k === 'locationId' || drop.includes(k)) continue;
      if (k === 'voiceId') next.agentSettings.voice = { ...next.agentSettings.voice, voiceId: v };
      else if (SETTINGS.has(k)) next.agentSettings[k] = v;
      else next[k] = v;
    }
    // measured 2026-09-30: a partial PUT that does not send `languages` resets agentSettings.languages to []
    if (wipeLanguages && !('languages' in body)) next.agentSettings.languages = [];
    if (collateral) collateral(next);
    return next;
  };
  return {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET') return { ok: true, status: 200, json: structuredClone(rec) };
      if (refuse && refuse(body)) {
        if (storeOnRefuse) rec = apply(body);
        return { ok: false, status: 400, json: { message: '400 request/body/model must be equal to one of the allowed values' } };
      }
      rec = apply(body);
      return { ok: true, status: 200, json: structuredClone(rec) };
    },
  };
}

test('only the spec keys are sent; nested objects are merged over the stored one and sent whole', () => {
  const plan = compileVoiceAiPartialUpdate(RECORD(), { maxCallDuration: 600, sendPostCallNotificationTo: { allUsers: true } }, { agentId: 'A', locationId: 'L' });
  assert.equal(plan.path, '/voice-ai/agents/A');
  assert.deepEqual(Object.keys(plan.body).sort(), ['locationId', 'maxCallDuration', 'sendPostCallNotificationTo']);
  assert.deepEqual(plan.body.sendPostCallNotificationTo, { admins: true, allUsers: true, contactAssignedUser: false, specificUsers: [], customEmails: [] });
});

test('action arrays, numbers, session variables and unknown keys are refused before anything is sent', () => {
  for (const spec of [{ smsActions: [] }, { inboundNumber: 'NUMBER-PLACEHOLDER' }, { agentSettings: {} }, { zzz: 1 }]) {
    assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), spec, { agentId: 'A', locationId: 'L' }), (e) => e.code === 'SPEC_KEY_UNAPPLIED');
  }
});

test('the provider-enforced delay bound is refused early (the provider refuses AFTER GHL stores)', () => {
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { beginMessageDelayMs: 11000 }, { agentId: 'A', locationId: 'L' }), /0–5000/);
  assert.doesNotThrow(() => compileVoiceAiPartialUpdate(RECORD(), { beginMessageDelayMs: 5000 }, { agentId: 'A', locationId: 'L' }));
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { backchannelFrequency: 1.5 }, { agentId: 'A', locationId: 'L' }), /0–1/);
  assert.doesNotThrow(() => compileVoiceAiPartialUpdate(RECORD(), { backchannelFrequency: 1 }, { agentId: 'A', locationId: 'L' }));
});

test('reads map flat write names to the nested read', () => {
  const r = RECORD();
  assert.equal(readFlat(r, 'voiceId'), 'v1');
  assert.equal(readFlat(r, 'language'), 'en-US');
  assert.equal(readFlat(r, 'ringDurationSeconds'), 5);
  assert.equal(readFlat(r, 'maxCallDuration'), 900);
});

test('a clean update verifies and reports no collateral', async () => {
  const before = RECORD(); const gw = fakeGw({ record: before });
  const plan = compileVoiceAiPartialUpdate(before, { maxCallDuration: 600, voiceId: 'v2' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true);
  assert.deepEqual(r.verification.confirmed.sort(), ['maxCallDuration', 'voiceId']);
  assert.equal(r.collateral.unchanged, true);
});

test('a refusal that STILL STORED the value is detected and the previous value written back', async () => {
  const before = RECORD();
  const gw = fakeGw({ record: before, refuse: (b) => b.llmModel === 'bogus-llm', storeOnRefuse: true });
  const plan = compileVoiceAiPartialUpdate(before, { llmModel: 'bogus-llm' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'PROVIDER_REFUSED_BUT_STORED');
  assert.deepEqual(r.written, ['llmModel']);
  assert.equal(r.restored, true);
  assert.equal(gw.calls.filter((c) => c.method === 'PUT').at(-1).body.llmModel, 'gpt-4.1');
});

test('control: a refusal that wrote nothing is a plain failure and nothing is written back', async () => {
  const before = RECORD();
  const gw = fakeGw({ record: before, refuse: (b) => b.maxCallDuration > 7200, storeOnRefuse: false });
  const plan = compileVoiceAiPartialUpdate(before, { maxCallDuration: 7201 }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'AGENT_UPDATE_FAILED');
  assert.equal(gw.calls.filter((c) => c.method === 'PUT').length, 1);
});

test('a key accepted but not stored (backchannelWords while backchannel is off) is a mismatch, not a success', async () => {
  const before = RECORD(); const gw = fakeGw({ record: before, drop: ['backchannelWords'] });
  const plan = compileVoiceAiPartialUpdate(before, { backchannelWords: ['mm-hmm'] }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'AGENT_VERIFY_MISMATCH');
});

test('a field the update did not touch moving is reported as collateral', async () => {
  const before = RECORD();
  const gw = fakeGw({ record: before, collateral: (n) => { n.timezone = 'America/New_York'; } });
  const plan = compileVoiceAiPartialUpdate(before, { maxCallDuration: 600 }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED');
  assert.deepEqual(r.collateral.changed.map((c) => c.key), ['timezone']);
});

// T1b (2026-09-28): the knowledge-base action and the restore report.
function kbGw(before) {
  let rec = structuredClone(before); const calls = [];
  return { calls, call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') return { ok: true, status: 200, json: structuredClone(rec) };
    const next = structuredClone(rec);
    if ('knowledgeBaseIds' in body) {
      next.knowledgeBaseIds = body.knowledgeBaseIds;
      const others = (next.actions ?? []).filter((a) => a.actionType !== 'KNOWLEDGE_BASE');
      const kb = (rec.actions ?? []).find((a) => a.actionType === 'KNOWLEDGE_BASE') ?? { _id: 'kbact', actionType: 'KNOWLEDGE_BASE', actionParameters: {} };
      if (body.knowledgeBaseIds.length) {
        const params = { ...kb.actionParameters, knowledgeBaseId: body.knowledgeBaseIds[0], ...('knowledgeBasePrompt' in body ? { triggerPrompt: body.knowledgeBasePrompt } : {}) };
        next.actions = [...others, { ...kb, actionParameters: params }]; next.actionIds = [...others.map((a) => a._id), kb._id];
      } else { next.actions = others; next.actionIds = others.map((a) => a._id); }
    } // a lone knowledgeBasePrompt is ignored, as measured
    rec = next; return { ok: true, status: 200, json: structuredClone(rec) };
  } };
}

test('T1b: attaching a KB with a prompt verifies the prompt on the minted KNOWLEDGE_BASE action, and the action is not collateral', async () => {
  const before = { ...RECORD(), knowledgeBaseIds: [], actions: [{ _id: 'x1', actionType: 'SMS' }], actionIds: ['x1'] };
  const gw = kbGw(before);
  const plan = compileVoiceAiPartialUpdate(before, { knowledgeBaseIds: ['KB1'], knowledgeBasePrompt: 'use it' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed.sort(), ['knowledgeBaseIds', 'knowledgeBasePrompt']);
});

test('T1b: a lone knowledgeBasePrompt travels with the stored KB ids (alone it is ignored by the server)', async () => {
  const before = { ...RECORD(), knowledgeBaseIds: ['KB1'], actions: [{ _id: 'kbact', actionType: 'KNOWLEDGE_BASE', actionParameters: { knowledgeBaseId: 'KB1', triggerPrompt: 'old' } }], actionIds: ['kbact'] };
  const plan = compileVoiceAiPartialUpdate(before, { knowledgeBasePrompt: 'new' }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(plan.body.knowledgeBaseIds, ['KB1']);
  const r = await executeVoiceAiUpdate({ plan, before, gw: kbGw(before), serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.throws(() => compileVoiceAiPartialUpdate({ ...before, knowledgeBaseIds: [] }, { knowledgeBasePrompt: 'x' }, { agentId: 'A', locationId: 'L' }), /needs a knowledge base/);
});

test('T1b: control — a real non-KB action appearing during a KB change is still collateral', async () => {
  const before = { ...RECORD(), knowledgeBaseIds: [], actions: [], actionIds: [] };
  const base = kbGw(before);
  const gw = { calls: base.calls, call: async (m, p, b) => { const r = await base.call(m, p, b); if (m === 'GET' && base.calls.length > 1) { r.json.actions = [...(r.json.actions ?? []), { _id: 'rogue', actionType: 'SMS' }]; r.json.actionIds = [...(r.json.actionIds ?? []), 'rogue']; } return r; } };
  const plan = compileVoiceAiPartialUpdate(before, { knowledgeBaseIds: ['KB1'] }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED');
});

test('T1b: the restore report carries the values, and a restore that does not verify is its own loud code', async () => {
  const before = RECORD();
  const ok = fakeGw({ record: before, refuse: (b) => b.llmModel === 'bogus-llm', storeOnRefuse: true });
  const r1 = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(before, { llmModel: 'bogus-llm' }, { agentId: 'A', locationId: 'L' }), before, gw: ok, serverMessage });
  assert.deepEqual(r1.values.llmModel, { sent: 'bogus-llm', storedAfterRefusal: 'bogus-llm', restoredTo: 'gpt-4.1', readsNow: 'gpt-4.1' });
  // every PUT is refused and stored, so the write-back is refused too — and here it does not land
  const stuck = fakeGw({ record: before, refuse: () => true, storeOnRefuse: true });
  const origCall = stuck.call; let puts = 0;
  stuck.call = async (m, p, b) => { if (m === 'PUT' && ++puts > 1) return { ok: false, status: 400, json: { message: 'no' } }; return origCall(m, p, b); };
  const r2 = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(before, { llmModel: 'bogus-llm' }, { agentId: 'A', locationId: 'L' }), before, gw: stuck, serverMessage });
  assert.equal(r2.code, 'PROVIDER_REFUSED_RESTORE_FAILED');
  assert.deepEqual(r2.diverged, ['llmModel']);
});

test('T1b: a model change reports the provider cascade separately; the same fields moving on another change are collateral', async () => {
  const before = { ...RECORD(), provider: 'RETELL', providerAgentId: 'agent_x', providerAgents: [] };
  const flip = (n) => { n.provider = 'lc'; n.providerAgentId = 'lc_A'; n.providerAgents = [{ provider: 'RETELL' }, { provider: 'lc' }]; n.agentSettings.s2sBehaviour = { voiceId: 'marin' }; };
  const r = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(before, { llmModel: 'gpt-realtime-2.1' }, { agentId: 'A', locationId: 'L' }), before, gw: fakeGw({ record: before, collateral: flip }), serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.collateral.cascade.map((c) => c.key).sort(), ['agentSettings.s2sBehaviour', 'provider', 'providerAgentId', 'providerAgents']);
  const r2 = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(before, { maxCallDuration: 600 }, { agentId: 'A', locationId: 'L' }), before, gw: fakeGw({ record: before, collateral: flip }), serverMessage });
  assert.equal(r2.code, 'AGENT_COLLATERAL_CHANGED');
});

test('aiDisclaimerConfiguration: the read-only isGreetingMessageDynamic the read carries is not echoed, and the change verifies', async () => {
  const before = RECORD();
  before.aiDisclaimerConfiguration = { disclaimerEnabled: true, outboundDisclaimerType: 'concise', outboundDisclaimerMessage: 'm', outboundIntentMessage: '', isGreetingMessageDynamic: null, playDisclaimerOnEveryCall: true };
  // measured: echoing the key answers 422 "property isGreetingMessageDynamic should not exist" and writes nothing
  const gw = fakeGw({ record: before, refuse: (b) => b.aiDisclaimerConfiguration && 'isGreetingMessageDynamic' in b.aiDisclaimerConfiguration });
  gw.call = ((inner) => async (m, p, b) => {
    const r = await inner(m, p, b);
    if (m === 'PUT' && r.ok) r.json.aiDisclaimerConfiguration = { ...r.json.aiDisclaimerConfiguration, isGreetingMessageDynamic: null };
    return r;
  })(gw.call);
  const plan = compileVoiceAiPartialUpdate(before, { aiDisclaimerConfiguration: { playDisclaimerOnEveryCall: false } }, { agentId: 'A', locationId: 'L' });
  assert.equal('isGreetingMessageDynamic' in plan.body.aiDisclaimerConfiguration, false);
  assert.equal(plan.body.aiDisclaimerConfiguration.outboundDisclaimerType, 'concise');
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed, ['aiDisclaimerConfiguration']);
});

test('aiDisclaimerConfiguration: a spec that sends isGreetingMessageDynamic is refused before sending', () => {
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { aiDisclaimerConfiguration: { isGreetingMessageDynamic: true } }, { agentId: 'A', locationId: 'L' }),
    (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /read-only/.test(e.message));
});

test('sessionVariables: merged into the stored list by name — nothing stored is dropped unless removed by name', () => {
  const rec = RECORD();
  rec.sessionVariables = [{ name: 'session.a', label: 'A', dataType: 'string', defaultValue: '' }, { name: 'session.b', label: 'B', dataType: 'number', defaultValue: '0' }];
  const add = compileVoiceAiPartialUpdate(rec, { sessionVariables: [{ name: 'session.c', label: 'C' }] }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(add.body.sessionVariables.map((v) => v.name), ['session.a', 'session.b', 'session.c']);
  assert.deepEqual(add.body.sessionVariables[2], { name: 'session.c', label: 'C', dataType: 'string', defaultValue: '' });
  const upd = compileVoiceAiPartialUpdate(rec, { sessionVariables: [{ name: 'session.b', defaultValue: '5' }] }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(upd.body.sessionVariables[1], { name: 'session.b', label: 'B', dataType: 'number', defaultValue: '5' });
  assert.equal(upd.body.sessionVariables.length, 2);
  const rm = compileVoiceAiPartialUpdate(rec, { sessionVariables: [{ name: 'session.a', remove: true }] }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(rm.body.sessionVariables.map((v) => v.name), ['session.b']);
});

test('sessionVariables: the server rules are refused before sending', () => {
  const rec = RECORD(); rec.sessionVariables = [{ name: 'session.a', label: 'A', dataType: 'string', defaultValue: '' }];
  const bad = [[{ name: 'ticket_id' }], [{ name: 'session.' + 'x'.repeat(60) }], [{ name: 'session.c', dataType: 'date' }],
    [{ name: 'session.c' }, { name: 'session.c' }], [{ name: 'session.zz', remove: true }], []];
  for (const sessionVariables of bad) {
    assert.throws(() => compileVoiceAiPartialUpdate(rec, { sessionVariables }, { agentId: 'A', locationId: 'L' }), (e) => e.code === 'SCHEMA', JSON.stringify(sessionVariables));
  }
});

test('sessionVariables: a merged write verifies by value', async () => {
  const before = RECORD(); before.sessionVariables = [{ name: 'session.a', label: 'A', dataType: 'string', defaultValue: '' }];
  const gw = fakeGw({ record: before });
  const plan = compileVoiceAiPartialUpdate(before, { sessionVariables: [{ name: 'session.b', label: 'B' }] }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed, ['sessionVariables']);
});

const S2S = () => { const r = RECORD(); r.provider = 'lc'; r.agentSettings.s2sBehaviour = { totalTokens: 1187, voiceId: 'marin', llmModel: 'gpt-realtime-2.1', responseDepth: 'high', vadEagerness: 'low', languages: ['es'] }; return r; };
// the measured server: s2sBehaviour merges into agentSettings.s2sBehaviour, languages replace + normalise, totalTokens recomputed
function s2sGw(record) {
  const gw = fakeGw({ record });
  const inner = gw.call;
  gw.call = async (m, p, b) => {
    if (m === 'PUT' && b?.s2sBehaviour) {
      const { s2sBehaviour, ...rest } = b;
      const r = await inner(m, p, rest);
      const cur = r.json.agentSettings.s2sBehaviour;
      const inc = { ...s2sBehaviour, ...(s2sBehaviour.languages ? { languages: s2sBehaviour.languages.map((x) => x.split('-')[0]) } : {}) };
      r.json.agentSettings.s2sBehaviour = { ...cur, ...inc, totalTokens: cur.totalTokens + 1 };
      await inner('PUT', p, { agentSettings: r.json.agentSettings });
      return r;
    }
    return inner(m, p, b);
  };
  return gw;
}

test('s2sBehaviour: a non-s2s agent is refused before anything is sent (the stored provider decides)', () => {
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { s2sBehaviour: { vadEagerness: 'high' } }, { agentId: 'A', locationId: 'L' }),
    (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /llmModel/.test(e.message));
  // a spec that also switches the model is still judged by the STORED provider
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { llmModel: 'gpt-realtime-2.1', s2sBehaviour: { vadEagerness: 'high' } }, { agentId: 'A', locationId: 'L' }),
    (e) => e.code === 'SPEC_KEY_UNAPPLIED');
});

test('s2sBehaviour: enums are this tool\'s rule and the error lists the allowed values; unknown inner keys refused', () => {
  assert.throws(() => compileVoiceAiPartialUpdate(S2S(), { s2sBehaviour: { responseDepth: 'extreme' } }, { agentId: 'A', locationId: 'L' }),
    (e) => /minimal, low, medium, high, xhigh/.test(e.message) && /GHL stores any string/.test(e.message));
  assert.throws(() => compileVoiceAiPartialUpdate(S2S(), { s2sBehaviour: { vadEagerness: 'sometimes' } }, { agentId: 'A', locationId: 'L' }), /auto, low, medium, high/);
  assert.throws(() => compileVoiceAiPartialUpdate(S2S(), { s2sBehaviour: { voiceId: 'cedar' } }, { agentId: 'A', locationId: 'L' }), (e) => e.code === 'SPEC_KEY_UNAPPLIED');
});

test('s2sBehaviour: only the sent keys go out; languages are sent as base codes (what the server stores)', () => {
  const plan = compileVoiceAiPartialUpdate(S2S(), { s2sBehaviour: { vadEagerness: 'medium', languages: ['en-US', 'fr', 'en-GB'] } }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(plan.body.s2sBehaviour, { vadEagerness: 'medium', languages: ['en', 'fr'] });
});

test('s2sBehaviour: a merged write verifies the sent keys and the others are untouched (totalTokens ignored)', async () => {
  const before = S2S(); const gw = s2sGw(before);
  const plan = compileVoiceAiPartialUpdate(before, { s2sBehaviour: { vadEagerness: 'medium' } }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed, ['s2sBehaviour']);
});

test('an s2s agent: a prompt change that makes GHL recount s2sBehaviour.totalTokens is not collateral; a real s2s key moving still is', async () => {
  const before = S2S();
  const gw = fakeGw({ record: before, collateral: (n) => { n.agentSettings.s2sBehaviour = { ...n.agentSettings.s2sBehaviour, totalTokens: 1180 }; } });
  const plan = compileVoiceAiPartialUpdate(before, { agentPrompt: 'shorter prompt' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  const gw2 = fakeGw({ record: S2S(), collateral: (n) => { n.agentSettings.s2sBehaviour = { ...n.agentSettings.s2sBehaviour, vadEagerness: 'high' }; } });
  const r2 = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(S2S(), { agentPrompt: 'x' }, { agentId: 'A', locationId: 'L' }), before: S2S(), gw: gw2, serverMessage });
  assert.equal(r2.code, 'AGENT_COLLATERAL_CHANGED');
});

test('an s2s agent: voiceId is read from s2sBehaviour.voiceId, verifies, and is not collateral', async () => {
  const before = S2S();
  const gw = fakeGw({ record: before });
  gw.call = ((inner) => async (m, p, b) => {
    if (m === 'PUT' && b?.voiceId) { const r = await inner('GET', p); const rec = r.json; rec.agentSettings.s2sBehaviour = { ...rec.agentSettings.s2sBehaviour, voiceId: b.voiceId, totalTokens: 1190 }; await inner('PUT', p, { agentSettings: rec.agentSettings }); return { ok: true, status: 200, json: rec }; }
    return inner(m, p, b);
  })(gw.call);
  const plan = compileVoiceAiPartialUpdate(before, { voiceId: 'cedar' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed, ['voiceId']);
  assert.equal(readFlat(RECORD(), 'voiceId'), 'v1'); // a text agent still reads the TTS voice
});

test('prompts: only the five sections GHL stores; the dropped ones are refused with where they live; values text or null', () => {
  const opts = { agentId: 'A', locationId: 'L' };
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { prompts: { endCall: 'x' } }, opts), (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /endCallConfig.instruction/.test(e.message));
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { prompts: { greetingRule: 'x' } }, opts), /does not store it/);
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { prompts: { bogus: 'x' } }, opts), (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /dateAndTimeAwareness/.test(e.message) && /raw_request/.test(e.message) && /read the agent back/.test(e.message));
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { prompts: { personality: '' } }, opts), /text, or null/);
  const plan = compileVoiceAiPartialUpdate(RECORD(), { prompts: { personality: 'Warm.', emailConfirmationProcess: null } }, opts);
  assert.deepEqual(plan.body.prompts, { personality: 'Warm.', emailConfirmationProcess: null });
});

test('disabledPrompts: a non-empty list replaces; an empty list is refused (clearing unmeasured)', () => {
  assert.throws(() => compileVoiceAiPartialUpdate(RECORD(), { disabledPrompts: [] }, { agentId: 'A', locationId: 'L' }), /empty list is refused/);
  assert.deepEqual(compileVoiceAiPartialUpdate(RECORD(), { disabledPrompts: ['personality'] }, { agentId: 'A', locationId: 'L' }).body.disabledPrompts, ['personality']);
});

// the measured server: prompts merge by section, null removes the override
function promptsGw(record) {
  const gw = fakeGw({ record }); const inner = gw.call;
  gw.call = async (m, p, b) => {
    if (m === 'PUT' && b?.prompts) {
      const { prompts, ...rest } = b; const r = await inner(m, p, rest);
      const next = { ...(r.json.prompts ?? {}) };
      for (const [k, v] of Object.entries(prompts)) { if (v === null) delete next[k]; else next[k] = v; }
      r.json.prompts = next; await inner('PUT', p, { prompts: next }); return r;
    }
    return inner(m, p, b);
  };
  return gw;
}

test('prompts: set one section + reset another verifies per section; the untouched override stays; a moved one is collateral', async () => {
  const before = RECORD(); before.prompts = { dateAndTimeAwareness: 'custom date', numericAndEmailHandling: 'custom numbers' };
  const opts = { agentId: 'A', locationId: 'L' };
  const plan = compileVoiceAiPartialUpdate(before, { prompts: { emailConfirmationProcess: 'Spell it back.', numericAndEmailHandling: null } }, opts);
  const r = await executeVoiceAiUpdate({ plan, before, gw: promptsGw(before), serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.verification.confirmed, ['prompts']);
  const b2 = RECORD(); b2.prompts = { dateAndTimeAwareness: 'custom date' };
  const gw2 = promptsGw(b2); const inner = gw2.call;
  gw2.call = async (m, p, b) => { const r2 = await inner(m, p, b); if (m === 'PUT' && b?.prompts) { await inner('PUT', p, { prompts: { ...r2.json.prompts, dateAndTimeAwareness: 'moved' } }); } return r2; };
  const r2 = await executeVoiceAiUpdate({ plan: compileVoiceAiPartialUpdate(b2, { prompts: { personality: 'x' } }, opts), before: b2, gw: gw2, serverMessage });
  assert.equal(r2.code, 'AGENT_COLLATERAL_CHANGED');
  assert.deepEqual(r2.collateral.changed.map((c) => c.key), ['prompts.dateAndTimeAwareness']);
});

// A rename re-templates the prompt (live 2026-09-28, twice): GHL rewrites every occurrence of the old name inside
// agentPrompt. Expected, not collateral — ONLY when the diff is exactly old name → new name at every occurrence.
const withPrompt = (p) => ({ ...RECORD(), agentName: 'My Agent 861', agentPrompt: p });
const retemplate = (old, neu) => (next) => { next.agentPrompt = next.agentPrompt.split(old).join(neu); };

test('a rename whose only prompt change is the name re-templated at every occurrence verifies, with a note', async () => {
  const before = withPrompt('You are My Agent 861, a helper. Sign off as My Agent 861.');
  const gw = fakeGw({ record: before, collateral: retemplate('My Agent 861', 'TEST-CONF-AI-X') });
  const plan = compileVoiceAiPartialUpdate(before, { agentName: 'TEST-CONF-AI-X' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.collateral.unchanged, true);
  assert.deepEqual(r.collateral.retemplated, [{ key: 'agentPrompt', from: 'My Agent 861', to: 'TEST-CONF-AI-X' }]);
  assert.match(r.collateral.note, /re-templated/);
});

test('CONTROL: a rename plus ANY other prompt change is still collateral', async () => {
  const before = withPrompt('You are My Agent 861, a helper.');
  const gw = fakeGw({ record: before, collateral: (n) => { retemplate('My Agent 861', 'TEST-CONF-AI-X')(n); n.agentPrompt += ' Extra.'; } });
  const plan = compileVoiceAiPartialUpdate(before, { agentName: 'TEST-CONF-AI-X' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.ok, false); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED');
  assert.deepEqual(r.collateral.changed.map((c) => c.key), ['agentPrompt']);
});

test('CONTROL: only SOME occurrences re-templated, or a prompt change with no rename, is still collateral', async () => {
  const partial = withPrompt('You are My Agent 861. Sign off as My Agent 861.');
  const gw1 = fakeGw({ record: partial, collateral: (n) => { n.agentPrompt = n.agentPrompt.replace('My Agent 861', 'TEST-CONF-AI-X'); } });
  const p1 = compileVoiceAiPartialUpdate(partial, { agentName: 'TEST-CONF-AI-X' }, { agentId: 'A', locationId: 'L' });
  const r1 = await executeVoiceAiUpdate({ plan: p1, before: partial, gw: gw1, serverMessage });
  assert.equal(r1.code, 'AGENT_COLLATERAL_CHANGED');
  const plain = withPrompt('You are My Agent 861.');
  const gw2 = fakeGw({ record: plain, collateral: (n) => { n.agentPrompt = 'Something else.'; } });
  const p2 = compileVoiceAiPartialUpdate(plain, { maxCallDuration: 600 }, { agentId: 'A', locationId: 'L' });
  const r2 = await executeVoiceAiUpdate({ plan: p2, before: plain, gw: gw2, serverMessage });
  assert.equal(r2.code, 'AGENT_COLLATERAL_CHANGED');
});

// ---- agentSettings.languages: GHL resets it on any partial PUT that omits it (measured 2026-09-30) ----
const WITH_LANGS = () => { const r = RECORD(); r.agentSettings.languages = ['en-US']; return r; };

test('languages: the stored list rides along on an update that does not name it', () => {
  const plan = compileVoiceAiPartialUpdate(WITH_LANGS(), { voiceVolume: 0.6 }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(plan.body.languages, ['en-US']);
  assert.deepEqual(plan.carried, { languages: ['en-US'] });
  assert.deepEqual(plan.setKeys, ['voiceVolume']); // carried, not "set": verification and collateral treat it as untouched
});

test('languages: a spec that names languages is sent as named; nothing stored is carried over it', () => {
  const plan = compileVoiceAiPartialUpdate(WITH_LANGS(), { languages: ['fr-FR'] }, { agentId: 'A', locationId: 'L' });
  assert.deepEqual(plan.body.languages, ['fr-FR']);
  assert.equal(plan.carried, undefined);
});

test('languages: nothing stored (the create default []) means nothing is carried', () => {
  const rec = RECORD(); rec.agentSettings.languages = [];
  const plan = compileVoiceAiPartialUpdate(rec, { voiceVolume: 0.6 }, { agentId: 'A', locationId: 'L' });
  assert.equal('languages' in plan.body, false);
});

test('CONTROL: without the carry the measured server wipes languages and the update reports collateral; with it languages survive', async () => {
  const oldPlan = compileVoiceAiPartialUpdate(WITH_LANGS(), { maxCallDuration: 600 }, { agentId: 'A', locationId: 'L' });
  delete oldPlan.body.languages; delete oldPlan.carried; // what the tool sent before the fix
  const b1 = WITH_LANGS();
  const wiped = await executeVoiceAiUpdate({ plan: oldPlan, before: b1, gw: fakeGw({ record: b1, wipeLanguages: true }), serverMessage });
  assert.equal(wiped.code, 'AGENT_COLLATERAL_CHANGED');
  assert.deepEqual(wiped.collateral.changed, [{ key: 'agentSettings.languages', before: ['en-US'], after: [] }]);

  const b2 = WITH_LANGS(); const gw = fakeGw({ record: b2, wipeLanguages: true });
  const plan = compileVoiceAiPartialUpdate(b2, { maxCallDuration: 600 }, { agentId: 'A', locationId: 'L' });
  const kept = await executeVoiceAiUpdate({ plan, before: b2, gw, serverMessage });
  assert.equal(kept.ok, true);
  assert.equal(kept.collateral.unchanged, true);
  assert.deepEqual((await gw.call('GET')).json.agentSettings.languages, ['en-US']);
});

test('languages: the write-back after a provider refusal carries them too (it is a partial PUT as well)', async () => {
  const before = WITH_LANGS();
  const gw = fakeGw({ record: before, wipeLanguages: true, storeOnRefuse: true, refuse: (b) => b.llmModel === 'bogus-llm' });
  const plan = compileVoiceAiPartialUpdate(before, { llmModel: 'bogus-llm' }, { agentId: 'A', locationId: 'L' });
  const r = await executeVoiceAiUpdate({ plan, before, gw, serverMessage });
  assert.equal(r.code, 'PROVIDER_REFUSED_BUT_STORED');
  const undo = gw.calls.filter((c) => c.method === 'PUT').at(-1).body;
  assert.deepEqual(undo.languages, ['en-US']);
  assert.deepEqual((await gw.call('GET')).json.agentSettings.languages, ['en-US']);
});

// ---- a new name and new hours leave the rest alone (bl-468, bl-1596, bl-1597) ----
// The plain PUT brings an old agent up to date while it saves: another model, another voice provider, filled defaults. PATCH with the name alone changed
// nothing else (110 filled fields compared, live 2026-12-23), and the builder uses the same route with the login of the app.
const small = (before, spec, more = {}) => { const gw = fakeGw({ record: before, ...more }); const plan = compileVoiceAiPartialUpdate(before, spec, { agentId: 'A', locationId: 'L' }); return { gw, plan, run: (how) => executeVoiceAiUpdate({ plan, before, gw, serverMessage, sleep: async () => {}, ...how }), sent: () => gw.calls.filter((c) => c.method !== 'GET') }; };
const HOURS = [{ dayOfTheWeek: 1, intervals: [{ startHour: 9, startMinute: 0, endHour: 17, endMinute: 0 }] }];

test('a name, hours, or both go by PATCH and carry nothing else; every other key goes by the PUT, as before', async () => {
  for (const spec of [{ agentName: 'New' }, { agentWorkingHours: HOURS }, { agentName: 'New', agentWorkingHours: HOURS }]) {
    const s = small({ ...RECORD(), agentWorkingHours: [] }, spec); const r = await s.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.sent().map((c) => [c.method, c.path, c.body]), [['PATCH', '/voice-ai/agents/A?locationId=L', spec]]); assert.deepEqual(r.verification.confirmed.sort(), Object.keys(spec).sort());
  }
  for (const spec of [{ agentName: 'New', maxCallDuration: 600 }, { agentPrompt: 'New' }]) { const s = small(RECORD(), spec); assert.equal((await s.run()).ok, true); assert.deepEqual(s.sent().map((c) => [c.method, c.path, c.body.locationId]), [['PUT', '/voice-ai/agents/A', 'L']]); }
});
test('a refused PATCH is not sent again by another way, and what it stored goes back by PATCH', async () => {
  let s = small(RECORD(), { agentName: 'New' }, { refuse: () => true }), r = await s.run(); assert.equal(r.code, 'AGENT_UPDATE_FAILED'); assert.equal(s.sent().length, 1);
  s = small(RECORD(), { agentName: 'New' }, { refuse: (b) => b.agentName === 'New', storeOnRefuse: true }); r = await s.run(); assert.equal(r.code, 'PROVIDER_REFUSED_BUT_STORED'); assert.equal(r.restored, true); assert.deepEqual(s.sent().map((c) => [c.method, c.body]), [['PATCH', { agentName: 'New' }], ['PATCH', { agentName: 'TEST agent' }]]);
});
test('a list of languages that a PATCH empties is put back, and only that', async () => {
  const before = RECORD(); before.agentSettings.languages = ['en-US', 'es']; let s = small(before, { agentName: 'New' }, { wipeLanguages: true }), r = await s.run();
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.sent().map((c) => [c.method, c.body]), [['PATCH', { agentName: 'New' }], ['PATCH', { languages: ['en-US', 'es'] }]]); assert.match(r.notes.join(), /languages.*back/);
  s = small(before, { agentName: 'New' }); r = await s.run(); assert.equal(s.sent().length, 1, 'nothing emptied: one write'); assert.equal(r.notes, undefined);
  s = small(before, { agentName: 'New' }, { wipeLanguages: true, refuse: (b) => 'languages' in b }); r = await s.run(); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); assert.deepEqual(r.collateral.changed.map((c) => c.key), ['agentSettings.languages']); assert.match(r.detail, /update_voiceai_agent.*languages/);
});
test('the old name in the texts of the agent is named: a PATCH leaves it there', async () => {
  const before = { ...RECORD(), agentPrompt: 'You are TEST agent. TEST agent is kind.', welcomeMessage: 'Hi, TEST agent here.' }; let r = await small(before, { agentName: 'Mia' }).run();
  assert.equal(r.ok, true); assert.match(r.notes.join(), /old name "TEST agent" still stands in agentPrompt \(2 times\) and welcomeMessage \(once\)/);
  r = await small(before, { agentName: 'TEST agent B' }, { collateral: (n) => { n.agentPrompt = n.agentPrompt.replaceAll('TEST agent', 'TEST agent B'); n.welcomeMessage = 'Hi.'; } }).run(); assert.equal((r.notes ?? []).join(), '', 'the new name holds the old one'); r = await small(RECORD(), { agentWorkingHours: HOURS }).run(); assert.equal(r.notes, undefined);
});
test('a copy gets its own voice provider back at its first change: that is no side effect, another voice is one', async () => {
  const copy = () => { const r = { ...RECORD(), provider: 'RETELL' }; r.agentSettings.voice.provider = 'ELEVEN_LABS'; return r; }; const settle = (more) => (n) => { n.agentSettings.voice = { ...n.agentSettings.voice, provider: 'RETELL', ...more }; };
  for (const spec of [{ agentName: 'New' }, { maxCallDuration: 600 }]) { const r = await small(copy(), spec, { collateral: settle() }).run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.collateral.unchanged, true); assert.match(r.notes.join(), /voice provider reads RETELL now, before ELEVEN_LABS.*voice id is the same.*nobody has compared the sound/); }
  for (const bad of [settle({ voiceId: 'other' }), settle({ provider: 'SYNTHFLOW' })]) { const r = await small(copy(), { agentName: 'New' }, { collateral: bad }).run(); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); }
});
test('before a change of a copy or an old agent, the plan says what the save can change, and no more than was seen', () => {
  const old = () => { const r = { ...RECORD(), provider: 'RETELL' }; r.agentSettings.voice.provider = 'ELEVEN_LABS'; return r; }, warn = (before, spec) => compileVoiceAiPartialUpdate(before, spec, { agentId: 'A', locationId: 'L' }).warning;
  assert.match(warn(old(), { maxCallDuration: 600 }), /ELEVEN_LABS.*RETELL.*gpt-4o became gpt-4\.1/s);
  for (const spec of [{ agentName: 'New' }, { agentWorkingHours: HOURS }]) { assert.match(warn(old(), spec), /ELEVEN_LABS.*RETELL.*(?:seen|live)/s, 'a rename moved the voice provider of a copy, live'); assert.equal(/hours as the first change of a copy were not run/.test(warn(old(), spec)), !('agentName' in spec), 'what was not run is said where it matters'); assert.equal(warn({ ...RECORD(), provider: 'RETELL' }, spec), undefined); }
  for (const text of [warn(old(), { maxCallDuration: 600 }), warn(old(), { agentName: 'New' })]) assert.doesNotMatch(text, /changed nothing else|leaves/);
  assert.equal(warn({ ...RECORD(), provider: 'RETELL' }, { maxCallDuration: 600 }), undefined); assert.equal(warn(RECORD(), { maxCallDuration: 600 }), undefined);
  const gpt4o = { ...RECORD(), provider: 'RETELL', llmModel: 'gpt-4o' }; assert.match(warn(gpt4o, { maxCallDuration: 600 }), /gpt-4o.*gpt-4\.1/s, 'the same provider on both sides, and still an old agent'); assert.equal(warn(gpt4o, { llmModel: 'gpt-4.1' }), undefined, 'the caller chooses the model'); assert.equal(warn(gpt4o, { agentName: 'New' }), undefined);
});
test('a PATCH that answers 200 and stores nothing: nothing was saved, after two reads; a slow read is no such answer', async () => {
  let s = small(RECORD(), { agentName: 'New' }, { drop: ['agentName'] }), r = await s.run(); assert.equal(r.ok, false); assert.equal(r.code, 'AGENT_VERIFY_MISMATCH'); assert.match(r.detail, /saved nothing.*agentName/s); assert.doesNotMatch(r.detail, /backchannel/); assert.deepEqual(r.unsaved, ['agentName']); assert.equal(s.sent().length, 1, 'it is not sent again'); assert.equal(s.gw.calls.filter((c) => c.method === 'GET').length, 2);
  s = small({ ...RECORD(), agentWorkingHours: [] }, { agentName: 'New', agentWorkingHours: HOURS }, { drop: ['agentWorkingHours'] }); r = await s.run(); assert.match(r.detail, /saved agentName.*not agentWorkingHours/s); assert.deepEqual(r.unsaved, ['agentWorkingHours']);
  { const x = small(RECORD(), { agentName: 'New' }, { drop: ['agentName'] }), { gw } = x, call = gw.call; let n = 0; gw.call = async (m, p, b) => (m === 'GET' && (n += 1) === 2 ? { ok: false, status: 503, json: {} } : call(m, p, b)); const lost = await x.run(); assert.equal(lost.code, 'AGENT_VERIFY_UNREACHABLE', JSON.stringify(lost)); assert.match(lost.detail, /nobody knows if it is saved.*before you send it again/s); assert.equal(lost.unsaved, undefined); }
  s = small(RECORD(), { agentName: 'New' }); const { gw } = s, call = gw.call; let reads = 0; gw.call = async (m, p, b) => { if (m === 'GET' && (reads += 1) === 1) return { ok: true, status: 200, json: RECORD() }; return call(m, p, b); }; let slept = 0; r = await s.run({ sleep: async (ms) => { slept += ms; } }); assert.equal(r.ok, true, JSON.stringify(r)); assert.ok(slept > 0 && slept <= 6500, `${slept}`);
});

// bl-473, the other tool: a speech-to-speech agent keeps its languages in s2sBehaviour, and a save with two of them beside such a model answers 422.
test('two languages for a speech-to-speech agent are refused with the call that works; a change to such a model carries one of the stored list', async () => {
  const plan = (before, spec) => compileVoiceAiPartialUpdate(before, spec, { agentId: 'A', locationId: 'L' }); const refused = (before, spec) => assert.throws(() => plan(before, spec), (e) => e.code === 'SPEC_KEY_UNAPPLIED' && /s2sBehaviour.*\["en","es"\]/.test(e.message) && /Nothing was sent/.test(e.message));
  refused({ ...RECORD(), provider: 'lc' }, { languages: ['en-US', 'es'] }); refused(RECORD(), { llmModel: 'gpt-realtime-2.1', languages: ['en-US', 'es'] }); assert.deepEqual(plan(RECORD(), { languages: ['en-US', 'es'] }).body.languages, ['en-US', 'es'], 'a text model keeps the list'); assert.deepEqual(plan({ ...RECORD(), provider: 'lc' }, { llmModel: 'gpt-4.1', languages: ['en-US', 'es'] }).body.languages, ['en-US', 'es'], 'back to a text model');
  // A speech agent with two languages in both places: the save names one of the list, says so before, and does not say that the other is lost.
  const both = (codes) => { const r = { ...RECORD(), provider: 'lc', llmModel: 'gpt-realtime-2.1' }; r.agentSettings.languages = ['en-US', 'es']; r.agentSettings.s2sBehaviour = { languages: codes }; return r; };
  for (const [codes, isKept] of [[['en', 'es'], true], [['en'], false]]) { const s = small(both(codes), { maxCallDuration: 600 }); assert.deepEqual(s.plan.body.languages, ['en-US']); assert.match(s.plan.warning, /sends only en-US.*en-US, es/s, 'the cut is named before the save'); assert[isKept ? 'doesNotMatch' : 'match'](s.plan.warning, /Send \{"s2sBehaviour"/); const r = await s.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(/speaks only/.test((r.notes ?? []).join()), !isKept, JSON.stringify(r.notes)); assert.ok(r.collateral.cascade.some((c) => c.key === 'agentSettings.languages'), 'the cut stands in the answer'); }
  { const text = { ...RECORD(), provider: 'RETELL' }; text.agentSettings.languages = ['en-US', 'es']; text.agentSettings.s2sBehaviour = { languages: ['en', 'es'] }; const { plan: p } = small(text, { llmModel: 'gpt-realtime-2.1' }); assert.match(p.warning, /sends only en-US.*Send \{"s2sBehaviour"/s, 'a new speech model writes s2sBehaviour anew: the old one is no proof'); assert.doesNotMatch(p.warning, /holds them all/); }
  // The name of a speech agent, and HighLevel empties the list: one language goes back, and no advice that this tool refuses.
  for (const [codes, isKept] of [[['en', 'es'], true], [['en'], false]]) { const s = small(both(codes), { agentName: 'New' }, { wipeLanguages: true }); const r = await s.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.sent().map((c) => c.body), [{ agentName: 'New' }, { languages: ['en-US'] }]); assert.match(r.notes.join(), /en-US was put back/); assert.equal(/Send \{"s2sBehaviour":\{"languages":\["en","es"\]\}\}/.test(r.notes.join()), !isKept); }
  { const r = await small(both(['en']), { agentName: 'New' }, { wipeLanguages: true, refuse: (b) => 'languages' in b }).run(); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); const advice = JSON.parse(/update_voiceai_agent (\{.*\})/.exec(r.detail)[1]); assert.deepEqual(advice, { s2sBehaviour: { languages: ['en', 'es'] } }); assert.doesNotThrow(() => plan(both(['en']), advice), 'the tool takes its own advice'); }
  { const s = small(both(['en']), { s2sBehaviour: { languages: ['en', 'es'] } }); const r = await s.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.doesNotMatch((r.notes ?? []).join(), /speaks only/); }
  const before = RECORD(); before.agentSettings.languages = ['en-US', 'es']; const s = small(before, { llmModel: 'gpt-realtime-2.1' }); assert.deepEqual(s.plan.body.languages, ['en-US']); const r = await s.run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.match(r.notes.join(), /s2sBehaviour.*\["en","es"\]/); assert.deepEqual(plan(before, { llmModel: 'gpt-4.1-mini' }).body.languages, ['en-US', 'es']);
});
