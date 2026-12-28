import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executeAgentPlan, extractAgentId, executeAgentUpdate } from './driver.mjs';

const callResponse = (json, status = 200) => ({ status, ok: status >= 200 && status < 300, json });

test('extracts the live-recorded create id shapes for ConvAI, VoiceAI, and Studio SSE', () => {
  assert.equal(extractAgentId('convai', callResponse({ id: 'conv-1' })), 'conv-1');
  assert.equal(extractAgentId('voiceai', callResponse({ _id: 'voice-1' })), 'voice-1');
  assert.equal(extractAgentId('studio', { terminal: { data: { agentId: 'studio-1' } } }), 'studio-1');
});

test('executes create and actions, then re-reads and compares persisted state', async () => {
  const calls = [];
  const gw = {
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path === '/ai-employees/employees') return callResponse({ id: 'conv-1' }, 201);
      if (path === '/ai-employees/actions') return callResponse({ id: `action-${calls.length}` }, 201);
      if (path === '/ai-employees/employees/conv-1') return callResponse({ locationId: 'L', employeeName: 'Agent', mode: 'suggestive' });
      throw new Error('unexpected call');
    },
  };
  const result = await executeAgentPlan({
    gw,
    plan: {
      create: { method: 'POST', path: '/ai-employees/employees', body: { locationId: 'L', employeeName: 'Agent', mode: 'suggestive' } },
      actions: [{ method: 'POST', path: '/ai-employees/actions', body: { employeeId: null, name: 'handover' } }],
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.agentId, 'conv-1');
  assert.deepEqual(result.actionIds, ['action-2']);
  assert.equal(calls[1].body.employeeId, 'conv-1');
  assert.equal(calls.at(-1).method, 'GET');
});

test('a refused action is a PARTIAL BUILD: every action attempted, the agent and the server message named', async () => {
  let actionCalls = 0;
  const gw = {
    call: async (_method, path) => {
      if (path === '/voice-ai/agents') return callResponse({ _id: 'voice-1' }, 201);
      actionCalls++;
      if (actionCalls <= 3) return callResponse({ id: `action-${actionCalls}` }, 201);
      return callResponse({ message: ['transferBotType must be one of the following values: Default, Custom'] }, 422);
    },
  };
  const result = await executeAgentPlan({
    gw,
    plan: {
      create: { method: 'POST', path: '/voice-ai/agents', body: { locationId: 'L' } },
      actions: ['first', 'second', 'third', 'fourth', 'fifth'].map((name) => ({ method: 'POST', path: '/voice-ai/actions', body: { agentId: null, name } })),
    },
  });
  assert.equal(result.ok, false);
  assert.equal(result.phase, 'action');
  assert.equal(result.agentId, 'voice-1');
  assert.equal(result.code, 'AGENT_PARTIAL_BUILD');
  assert.deepEqual(result.actionIds, ['action-1', 'action-2', 'action-3']);
  assert.equal(result.actions.length, 5, 'the fifth action is attempted after the fourth is refused');
  assert.deepEqual(result.partialBuild.refused.map((r) => r.index), [3, 4]);
  assert.equal(result.partialBuild.refused[0].serverMessage, 'transferBotType must be one of the following values: Default, Custom');
  assert.match(result.partialBuild.summary, /agent voice-1 EXISTS with 3 of 5 actions/);
});

test('D1: a nested authored key absent from the re-read is unverified, not a mismatch', async () => {
  const gw = {
    call: async (method, path) => {
      if (path === '/ai-employees/employees') return callResponse({ id: 'conv-1' }, 201);
      if (path === '/ai-employees/employees/conv-1') return callResponse({ config: { name: 'X' } });
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  const result = await executeAgentPlan({
    gw,
    plan: { create: { method: 'POST', path: '/ai-employees/employees', body: {} } },
    verifyExpected: { config: { name: 'X', systemPrompt: 'Y' } },
  });
  assert.equal(result.ok, true);
  assert.equal(result.verification.verified, true);
  assert.deepEqual(result.verification.confirmed, ['config.name']);
  assert.deepEqual(result.verification.unverified, ['config.systemPrompt']);
  assert.deepEqual(result.verification.mismatches, []);
});

test('D3: created but re-read confirms nothing is inconclusive, not a success', async () => {
  const gw = {
    call: async (method, path) => {
      if (path === '/ai-employees/employees') return callResponse({ id: 'conv-1' }, 201);
      if (path === '/ai-employees/employees/conv-1') return callResponse({ unrelated: true });
      throw new Error(`unexpected ${method} ${path}`);
    },
  };
  const result = await executeAgentPlan({
    gw,
    plan: { create: { method: 'POST', path: '/ai-employees/employees', body: {} } },
    verifyExpected: { name: 'X', systemPrompt: 'Y' },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'AGENT_VERIFY_INCONCLUSIVE');
  assert.equal(result.agentId, 'conv-1');
  assert.equal(result.verification.verified, false);
  assert.deepEqual(result.verification.confirmed, []);
});

test('D2: recovers the Studio id from agent_saved when the terminal done frame omits it', () => {
  const response = {
    terminal: { event: 'done', data: { durationMs: 16553, mode: 'build' } },
    events: [
      { event: 'conversation_started', data: { conversationId: 'c-1' } },
      { event: 'agent_saved', data: { id: 'studio-42' } },
      { event: 'done', data: { durationMs: 16553, mode: 'build' } },
    ],
  };
  assert.equal(extractAgentId('studio', response), 'studio-42');
});

test('D2: AGENT_ID_MISSING reports a payload-free event map for cleanup', async () => {
  const gw = {
    call: async () => callResponse({}, 200),
    stream: async () => ({
      status: 200,
      ok: true,
      terminal: { event: 'done', data: {} },
      events: [
        { event: 'output_delta', data: 'a generated prompt fragment that must not leak' },
        { event: 'done', data: { mode: 'build' } },
      ],
    }),
  };
  const result = await executeAgentPlan({
    gw,
    plan: { create: { method: 'POST', path: '/agent-studio/super-agents/build', body: {} } },
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'AGENT_ID_MISSING');
  assert.deepEqual(result.events, [
    { event: 'output_delta', id: null },
    { event: 'done', id: null },
  ]);
});

// ── Voice AI: flat write, nested read ────────────────────────────────────────────────────
// LIVE 2026-08-25: a create->update->verify run that persisted every field reported 22
// confirmed / 37 unverified, because the PUT is flat and the GET nests under `agentSettings`.
// The shapes below are copied from that live re-read.
test('voiceai verify sees fields nested under agentSettings', async () => {
  const gw = { call: async (method, path) => {
    if (path === '/voice-ai/agents') return callResponse({ _id: 'agent1' }, 201);
    return callResponse({
      _id: 'agent1', agentName: 'Probe', locationId: 'loc1',
      agentSettings: {
        voice: { voiceId: 'g6xIsTj2HwM6VR4iXFCw', name: 'Jessica', provider: 'RETELL' },
        language: { code: 'en-US', name: 'English' },
        voiceModel: 'auto', responsiveness: 1, interruptionSensitivity: 0.75,
        sttMode: 'accurate', ringDurationMs: 5000, maxCallDuration: 900,
      },
      inboundNumber: null,     // the read's name for what the PUT sends as inboundPhoneNumber
    });
  } };
  const plan = {
    create: { method: 'POST', path: '/voice-ai/agents', body: { locationId: 'loc1' } },
    followUps: [], actions: [],
    verifyExpected: {
      agentName: 'Probe',
      voiceId: 'g6xIsTj2HwM6VR4iXFCw',   // sent flat, read as agentSettings.voice.voiceId
      language: 'en-US',                  // sent flat, read as agentSettings.language.code
      voiceModel: 'auto',                 // sent flat, read under agentSettings
      responsiveness: 1,
      sttMode: 'accurate',
      ringDurationSeconds: 5,             // sent in SECONDS, read as ringDurationMs 5000
      inboundPhoneNumber: null,           // sent under this name, read back as inboundNumber
      maxCallDuration: 900,
    },
  };
  const out = await executeAgentPlan({ plan, gw });
  assert.equal(out.ok, true);
  assert.deepEqual(out.verification.mismatches, []);
  assert.deepEqual(out.verification.unverified, [],
    'every flat field must resolve against the nested read — none may fall through to unverified');
  for (const k of ['voiceId', 'language', 'voiceModel', 'responsiveness', 'sttMode',
                   'ringDurationSeconds', 'inboundPhoneNumber', 'maxCallDuration']) {
    assert.ok(out.verification.confirmed.includes(k), `${k} should be confirmed, not unverified`);
  }
});

test('a genuinely wrong nested value is now a mismatch, not an unverified', async () => {
  // The point of normalising: a real failure in those 37 fields must be VISIBLE. Before the
  // fix it was reported as `unverified`, indistinguishable from "the read does not expose it".
  const gw = { call: async (method, path) => {
    if (path === '/voice-ai/agents') return callResponse({ _id: 'agent1' }, 201);
    return callResponse({ _id: 'agent1', agentName: 'Probe',
                          agentSettings: { voiceModel: 'auto', sttMode: 'fast' } });
  } };
  const plan = {
    create: { method: 'POST', path: '/voice-ai/agents', body: { locationId: 'loc1' } },
    followUps: [], actions: [],
    verifyExpected: { agentName: 'Probe', sttMode: 'accurate' },  // server says 'fast'
  };
  const out = await executeAgentPlan({ plan, gw });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'AGENT_VERIFICATION_FAILED');
  assert.ok(out.verification.mismatches.includes('sttMode'),
    'a wrong nested value must surface as a mismatch');
});

test('normalising is voiceai-only — convai reads are untouched', async () => {
  const gw = { call: async (method, path) => {
    if (path === '/ai-employees/employees') return callResponse({ id: 'emp1' }, 201);
    return callResponse({ id: 'emp1', name: 'Bot', agentSettings: { voiceModel: 'auto' } });
  } };
  const plan = {
    create: { method: 'POST', path: '/ai-employees/employees', body: { locationId: 'loc1' } },
    followUps: [], actions: [],
    verifyExpected: { name: 'Bot', voiceModel: 'auto' },
  };
  const out = await executeAgentPlan({ plan, gw });
  assert.ok(out.verification.unverified.includes('voiceModel'),
    'convai must NOT be flattened — its agentSettings is not the same contract');
});

// The collateral diff is the whole point: verifying only what we SET would repeat the original
// mistake, because it is the fields we did NOT set that a bad PUT silently resets.
test('executeAgentUpdate PUTs the full body, re-reads, and fails loudly when an unset key changed', async () => {
  const record = { id: 'A1', cancelEnabled: true, goal: 'g' };
  const plan = {
    update: { method: 'PUT', path: '/ai-employees/employees/A1', body: { locationId: 'LOC', employeeName: 'Bot', goal: 'g2', cancelEnabled: true, actions: null } },
    collateralKeys: ['cancelEnabled'], before: record, expected: { goal: 'g2' },
  };
  const okGw = { loc: 'LOC', call: async (m) => (m === 'PUT'
    ? { ok: true, status: 200, json: {} }
    : { ok: true, status: 200, json: { id: 'A1', cancelEnabled: true, goal: 'g2' } }) };
  const good = await executeAgentUpdate({ plan, gw: okGw });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.deepEqual(good.collateral.changed, []);

  const badGw = { loc: 'LOC', call: async (m) => (m === 'PUT'
    ? { ok: true, status: 200, json: {} }
    : { ok: true, status: 200, json: { id: 'A1', cancelEnabled: false, goal: 'g2' } }) };
  const bad = await executeAgentUpdate({ plan, gw: badGw });
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'AGENT_COLLATERAL_CHANGED');
  assert.deepEqual(bad.collateral.changed, [{ key: 'cancelEnabled', before: true, after: false }]);
  assert.match(bad.detail, /cancelEnabled true -> false/);
});

test('executeAgentUpdate reports an unreachable re-read as unproven, never as success', async () => {
  const gw = { loc: 'LOC', call: async (m) => (m === 'PUT' ? { ok: true, status: 200, json: {} } : { ok: false, status: 500, json: {} }) };
  const out = await executeAgentUpdate({ plan: { update: { method: 'PUT', path: '/ai-employees/employees/A1', body: {} }, before: {}, expected: {} }, gw });
  assert.equal(out.ok, false);
  assert.equal(out.code, 'AGENT_VERIFY_UNREACHABLE');
});

// bl-181 (live 2026-09-25, twice): the create body carries `actions: []` and the action is
// attached by its own POST, so the re-read correctly lists it — and the verifier called that a
// mismatch. Attached actions are verified by id instead.
const convaiWithAction = (readActions) => {
  const gw = { call: async (method, path) => {
    if (path === '/ai-employees/employees') return callResponse({ id: 'emp1' }, 201);
    if (path === '/ai-employees/actions') return callResponse({ id: 'act1' }, 201);
    return callResponse({ id: 'emp1', name: 'Bot', actions: readActions });
  } };
  const plan = {
    create: { method: 'POST', path: '/ai-employees/employees', body: { name: 'Bot', actions: [] } },
    followUps: [],
    actions: [{ method: 'POST', path: '/ai-employees/actions', body: { type: 'appointmentBooking' } }],
  };
  return executeAgentPlan({ plan, gw });
};

test('an attached action on the re-read is confirmed by id, not flagged against the empty create list', async () => {
  const out = await convaiWithAction([{ id: 'act1', type: 'appointmentBooking' }]);
  assert.equal(out.ok, true, JSON.stringify(out.verification));
  assert.ok(out.verification.confirmed.includes('actions[id=act1]'));
});

test('an attached action MISSING from the re-read is still a mismatch', async () => {
  const out = await convaiWithAction([]);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'AGENT_VERIFICATION_FAILED');
  assert.ok(out.verification.mismatches.some((m) => m.startsWith('actions (missing act1')));
});

// The write shape names the agent `employeeName`, the read shape `name`. Held to the raw read, every
// rename reported unverified: ["employeeName"], including renames that had landed (live 2026-09-25).
test('executeAgentUpdate verifies a rename against the read shape `name`, and a wrong name is a MISMATCH', async () => {
  const record = { id: 'A1', name: 'Old', goal: 'g' };
  const plan = {
    update: { method: 'PUT', path: '/ai-employees/employees/A1', body: { locationId: 'LOC', employeeName: 'New', goal: 'g', actions: null } },
    collateralKeys: ['goal'], before: record, expected: { employeeName: 'New' },
  };
  const gwWith = (name) => ({ loc: 'LOC', call: async (m) => (m === 'PUT' ? { ok: true, status: 200, json: {} } : { ok: true, status: 200, json: { id: 'A1', name, goal: 'g' } }) });
  const good = await executeAgentUpdate({ plan, gw: gwWith('New') });
  assert.equal(good.ok, true, JSON.stringify(good));
  assert.deepEqual(good.verification.confirmed, ['employeeName']);
  assert.deepEqual(good.verification.unverified, []);
  const bad = await executeAgentUpdate({ plan, gw: gwWith('Old') });
  assert.equal(bad.code, 'AGENT_VERIFY_MISMATCH');
});

// Voice AI action bodies carry `actionType`, not Conversation AI's `type`: the action report named every voice
// action `type: null` (live 2026-09-28, create_voiceai_agent report on TEST-CONF-AI-VAI-03).
test('a Voice AI action is labelled by its actionType in the report and in a partial-build summary', async () => {
  const gw = { call: async (method, path) => {
    if (path === '/voice-ai/agents') return callResponse({ id: 'va1' }, 201);
    if (path === '/voice-ai/actions') return { ok: false, status: 422, json: { message: ['Invalid actionParameters for the given actionType'] } };
    return callResponse({ id: 'va1' });
  } };
  const plan = { create: { method: 'POST', path: '/voice-ai/agents', body: { locationId: 'L' } }, followUps: [],
    actions: [{ method: 'POST', path: '/voice-ai/actions', body: { actionType: 'SMS', name: 'Send it' } }] };
  const out = await executeAgentPlan({ plan, gw });
  assert.equal(out.code, 'AGENT_PARTIAL_BUILD');
  const text = JSON.stringify(out);
  assert.ok(text.includes('"type":"SMS"'), text.slice(0, 600));
  assert.ok(/action 0 \(SMS "Send it"\) refused/.test(out.partialBuild.summary), out.partialBuild.summary);
});

test('a create that throws says why, so nobody sends the same one again (bl-1621)', async () => {
  const plan = { create: { method: 'POST', path: '/ai-employees/employees', body: { locationId: 'L' } }, actions: [] };
  const r = await executeAgentPlan({ gw: { call: async () => { throw Object.assign(new Error('autoPilotMaxMessages is over the limit'), { code: 'REFUSED' }); } }, plan });
  assert.deepEqual([r.ok, r.code, r.serverMessage], [false, 'REFUSED', 'autoPilotMaxMessages is over the limit']);
});
test('a refused build of Agent Studio says the words of HighLevel, not that the stream failed (bl-1621)', async () => {
  const plan = { create: { method: 'POST', path: '/agent-studio/super-agents/build', body: { locationId: 'L' } }, actions: [] };
  const error = Object.assign(new Error('SSE endpoint returned an unsuccessful HTTP response'), { code: 'SSE_HTTP', gatewayResponse: { status: 422, json: { message: 'instructions must be longer than 10 characters' } } });
  const gw = { stream: async () => { throw error; }, call: async () => { throw error; } }, r = await executeAgentPlan({ gw, plan }); assert.match(String(r.serverMessage), /longer than 10 characters/);
});

test('a new bot with a knowledge rule: HighLevel puts the base of the rule on the list of the bot, and that is no fault; another base is one (bl-1715)', async () => {
  const rule = { mode: 'custom', knowledgeBaseIds: ['kb1'], triggerCondition: 'When the guest asks for a price' }, make = async (named, after) => executeAgentPlan({
    gw: { call: async (method) => callResponse(method === 'POST' ? { id: 'conv-1' } : { employeeName: 'Agent', knowledgeBaseIds: after, knowledgeBaseTriggers: [rule] }, method === 'POST' ? 201 : 200) },
    plan: { create: { method: 'POST', path: '/ai-employees/employees', body: { employeeName: 'Agent', knowledgeBaseIds: named, knowledgeBaseTriggers: [rule] } }, actions: [] },
  });
  for (const [named, after] of [[[], ['kb1']], [['kb0'], ['kb0', 'kb1']]]) { const r = await make(named, after); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(r.known, ['knowledgeBaseIds']); }
  const same = await make(['kb0'], ['kb0']); assert.equal(same.ok, true); assert.equal(same.known, undefined);
  for (const [named, after] of [[[], ['kb9']], [['kb0'], ['kb1']], [['kb0'], ['kb0', 'kb1', 'kb9']]]) assert.equal((await make(named, after)).code, 'AGENT_VERIFICATION_FAILED', JSON.stringify([named, after]));
});

// ── bl-1715: a pretend HighLevel that does what the real one did on 28 December 2026 ──
const OWN = (ids) => ({ id: 'made-by-highlevel', mode: 'all', knowledgeBaseIds: [...ids], triggerCondition: '', priority: 1 });
/** A bot as HighLevel keeps it: a save with rules, also with none, leaves only the bases of the rules on the list; a create with a rule leaves the list as it was named; a save with the list alone stores it. how.deaf: the small second save is refused. */
const listLoser = (stored = {}, how = {}) => { const bot = { name: 'Agent', mode: 'off', knowledgeBaseIds: [], knowledgeBaseTriggers: [], ...stored }, sent = []; return { bot, sent, gw: { call: async (method, path, body) => { sent.push([method, path, body]);
  if (method === 'GET') return callResponse({ ...bot }); if (how.deaf && method === 'PUT' && Object.keys(body).length === 2) return { ok: false, status: 500, json: { message: 'busy' } };
  const { employeeName, locationId, ...more } = body; Object.assign(bot, more, employeeName ? { name: employeeName } : {}); if (method === 'PUT' && body.knowledgeBaseTriggers) bot.knowledgeBaseIds = body.knowledgeBaseTriggers.flatMap((r) => r.knowledgeBaseIds ?? []); /* a list without a rule: HighLevel makes one for all (p226-yvqz) */ if (!how.plain && bot.knowledgeBaseIds.length && !bot.knowledgeBaseTriggers.length) bot.knowledgeBaseTriggers = [OWN(bot.knowledgeBaseIds)]; return callResponse({ id: 'conv-1' }, method === 'POST' ? 201 : 200); } } }; };
const RULE = { id: 'kbt_1_a', mode: 'custom', knowledgeBaseIds: ['kb2'], triggerCondition: 'price', priority: 1 }, AT = '/ai-employees/employees/conv-1';
test('a rule and a list in one save: the list is saved again, alone, and nothing is lost (bl-1715)', async () => {
  const w = listLoser({ knowledgeBaseIds: ['kb1'] }), r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] } }, expected: { knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] }, before: { knowledgeBaseIds: ['kb1'] } } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb1', 'kb2']); assert.deepEqual(r.listSavedAgain, ['kb1', 'kb2']); assert.deepEqual(w.sent.filter(([m]) => m === 'PUT')[1], ['PUT', AT, { locationId: 'L', knowledgeBaseIds: ['kb1', 'kb2'] }]);
});
test('a rule alone for a bot that has a list: the bases from before come back (bl-1715)', async () => {
  const w = listLoser({ knowledgeBaseIds: ['kb0', 'kb1'] }), r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseTriggers: [RULE] } }, expected: { knowledgeBaseTriggers: [RULE] }, before: { knowledgeBaseIds: ['kb0', 'kb1'] }, collateralKeys: ['knowledgeBaseIds'], isKnown: (k, b, a) => k === 'knowledgeBaseIds' && b.every((x) => a.includes(x)) } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb0', 'kb1', 'kb2']);
});
test('no second save when nothing is missing, and none without a rule (bl-1715)', async () => {
  for (const [before, body] of [[['kb2'], { locationId: 'L', knowledgeBaseTriggers: [RULE] }], [['kb1'], { locationId: 'L', employeeName: 'New' }], [['kb1'], { locationId: 'L', knowledgeBaseIds: [] }]]) { const w = listLoser({ knowledgeBaseIds: before }), { locationId, ...expected } = body; const r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body }, expected, before: { knowledgeBaseIds: before } } }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(w.sent.filter(([m]) => m === 'PUT').length, 1); assert.equal(r.listSavedAgain, undefined); }
});
test('the second save is refused: the command says that the list is not as asked (bl-1715)', async () => {
  const w = listLoser({ knowledgeBaseIds: ['kb1'] }, { deaf: true }), r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] } }, expected: { knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] }, before: { knowledgeBaseIds: ['kb1'] } } });
  assert.equal(r.ok, false); assert.deepEqual(r.verification.mismatches, ['knowledgeBaseIds[0]']);
});
test('a new bot with a rule gets the base of the rule on its list, by a second save (bl-1715)', async () => {
  const w = listLoser(), r = await executeAgentPlan({ gw: w.gw, plan: { create: { method: 'POST', path: '/ai-employees/employees', body: { locationId: 'L', employeeName: 'Agent', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] } }, actions: [] } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb1', 'kb2']); assert.deepEqual(w.sent.filter(([m]) => m === 'PUT'), [['PUT', AT, { locationId: 'L', knowledgeBaseIds: ['kb1', 'kb2'] }]]);
});
test('a base that only the replaced rule named does not come back, and it is named; one that nobody asked to lose stays (bl-1715)', async () => {
  const OLD = { ...RULE, id: 'kbt_0', knowledgeBaseIds: ['kbOld'] }, before = { knowledgeBaseIds: ['kb0', 'kbOld'], knowledgeBaseTriggers: [OLD] };
  const go = async (more = {}) => { const w = listLoser(structuredClone(before)), body = { locationId: 'L', knowledgeBaseTriggers: [RULE], ...more }, { locationId, ...expected } = body; return [w, await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body }, expected, before, collateralKeys: more.knowledgeBaseIds ? [] : ['knowledgeBaseIds'] } })]; };
  const [w, r] = await go(); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb0', 'kb2']); assert.deepEqual([r.listLeftOff, r.listSavedAgain, r.listIsWhole], [['kbOld'], ['kb0', 'kb2'], true]);
  const [x, y] = await go({ knowledgeBaseIds: ['kb0', 'kbOld'] }); assert.equal(y.ok, true, JSON.stringify(y).slice(0, 700)); assert.deepEqual(x.bot.knowledgeBaseIds, ['kb0', 'kbOld', 'kb2']); assert.equal(y.listLeftOff, undefined);
});
test('only the old rule had a base: the new one takes its place, without a second save (bl-1715)', async () => {
  const before = { knowledgeBaseIds: ['kbOld'], knowledgeBaseTriggers: [{ ...RULE, knowledgeBaseIds: ['kbOld'] }] }, w = listLoser(structuredClone(before)), r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseTriggers: [RULE] } }, expected: { knowledgeBaseTriggers: [RULE] }, before, collateralKeys: ['knowledgeBaseIds'] } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb2']); assert.deepEqual(r.listLeftOff, ['kbOld']); assert.equal(w.sent.filter(([m]) => m === 'PUT').length, 1);
});
test('the second save breaks off: the command names the bases that HighLevel took away, for a bot of before and a new one (bl-1715)', async () => {
  for (const late of ['PUT', 'GET']) for (const born of [false, true]) {
    const w = listLoser({ knowledgeBaseIds: ['kb1'] }); let small = false; const gw = { call: async (method, path, body) => { if (method === 'PUT' && Object.keys(body).length === 2 && body.knowledgeBaseIds) { small = true; if (late === 'PUT') throw new Error('socket hang up'); } else if (method === 'GET' && small) throw new Error('socket hang up'); return w.gw.call(method, path, body); } };
    const body = { locationId: 'L', employeeName: 'Agent', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] }, r = born ? await executeAgentPlan({ gw, plan: { create: { method: 'POST', path: '/ai-employees/employees', body }, actions: [] } }) : await executeAgentUpdate({ gw, plan: { update: { method: 'PUT', path: AT, body }, expected: { knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [RULE] }, before: { knowledgeBaseIds: ['kb1'] } } });
    assert.deepEqual([r.ok, r.code], [false, 'AGENT_LIST_BROKEN_OFF'], JSON.stringify([late, born, r]).slice(0, 500)); assert.match(r.detail, born ? /kb2/ : /kb1/); assert.match(r.detail, /socket hang up/); assert.match(r.detail, /\["kb1","kb2"\]/);
  }
});
test('what the command says about a base of an old rule comes from the read after the save, never from the plan (bl-1715)', async () => {
  const before = { knowledgeBaseIds: ['kb0', 'kbOld'], knowledgeBaseTriggers: [{ ...RULE, knowledgeBaseIds: ['kbOld'] }] }, go = async (rules, gwOf) => { const w = listLoser(structuredClone(before)); return executeAgentUpdate({ gw: gwOf?.(w) ?? w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseTriggers: rules } }, expected: { knowledgeBaseTriggers: rules }, before, collateralKeys: ['knowledgeBaseIds'], isKnown: () => true } }); };
  const none = await go([]); assert.equal(none.ok, true, JSON.stringify(none).slice(0, 500)); assert.deepEqual([none.listSavedAgain, none.listIsWhole, none.listLeftOff, none.listStillOn], [['kb0'], true, ['kbOld'], undefined], 'all rules go: HighLevel empties the list, and the base that no rule named comes back');
  const keeps = (w) => ({ call: async (m, p, b) => { const r = await w.gw.call(m, p, b); if (m === 'PUT') w.bot.knowledgeBaseIds = [...new Set([...w.bot.knowledgeBaseIds, 'kb0', 'kbOld'])]; return r; } });
  const stays = await go([], keeps); assert.deepEqual([stays.ok, stays.listLeftOff, stays.listStillOn], [true, undefined, ['kbOld']], JSON.stringify(stays).slice(0, 500));
  const kept = await go([RULE], keeps); assert.deepEqual([kept.ok, kept.listLeftOff, kept.listStillOn], [true, undefined, ['kbOld']], JSON.stringify(kept).slice(0, 500));
});
test('a bot with a knowledge base and no rule: the rule that HighLevel makes is no fault, and the command says it (p226-yvqz)', async () => {
  const w = listLoser(), body = { locationId: 'L', employeeName: 'Agent', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [] }, r = await executeAgentPlan({ gw: w.gw, plan: { create: { method: 'POST', path: '/ai-employees/employees', body }, actions: [] } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual([r.known, r.ruleForAll], [['knowledgeBaseTriggers'], ['kb1']]);
  // Any other rule that nobody asked for is a fault: with a text, for one base of two, or two of them.
  for (const rules of [[{ ...OWN(['kb1']), triggerCondition: 'x' }], [{ ...OWN(['kb1']), mode: 'custom' }], [OWN(['kb9'])], [OWN(['kb1']), OWN(['kb1'])]]) { const gw = { call: async (m) => callResponse(m === 'POST' ? { id: 'conv-1' } : { name: 'Agent', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: rules }, m === 'POST' ? 201 : 200) }; assert.equal((await executeAgentPlan({ gw, plan: { create: { method: 'POST', path: '/ai-employees/employees', body }, actions: [] } })).ok, false, JSON.stringify(rules)); }
});
test('a first knowledge base for a bot: the rule of HighLevel is no change that nobody asked for; a rule that was there and is gone is one (p226-yvqz)', async () => {
  const go = async (stored, spec) => { const w = listLoser(stored), before = structuredClone(w.bot); return executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', ...spec } }, expected: spec, before, collateralKeys: ['knowledgeBaseTriggers'].filter((k) => !(k in spec)) } }); };
  const first = await go({}, { knowledgeBaseIds: ['kb1'] }); assert.equal(first.ok, true, JSON.stringify(first).slice(0, 600)); assert.deepEqual(first.ruleForAll, ['kb1']);
  const lost = await executeAgentUpdate({ gw: { call: async () => callResponse({ name: 'Agent', knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [OWN(['kb1'])] }) }, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', employeeName: 'Agent' } }, expected: { employeeName: 'Agent' }, before: { knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [{ ...RULE, knowledgeBaseIds: ['kb1'] }] }, collateralKeys: ['knowledgeBaseTriggers'] } }); assert.equal(lost.code, 'AGENT_COLLATERAL_CHANGED');
});
test('the first rule of yours beside the one that HighLevel made: the base from the list stays (p226-yvqz)', async () => {
  const before = { knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [OWN(['kb1'])] }, w = listLoser(structuredClone(before)), r = await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseTriggers: [RULE] } }, expected: { knowledgeBaseTriggers: [RULE] }, before, collateralKeys: ['knowledgeBaseIds'], isKnown: (k, b, a) => b.every((x) => a.includes(x)) } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(w.bot.knowledgeBaseIds, ['kb1', 'kb2']); assert.equal(r.listLeftOff, undefined);
});
test('a rule of the user that looks like the one of HighLevel is a rule of the user: its base goes with it (bl-1715, bl-1719)', async () => {
  const mine = (ids, id) => ({ id, mode: 'all', knowledgeBaseIds: ids, triggerCondition: '', priority: 1 }), before = { knowledgeBaseIds: ['kbOld'], knowledgeBaseTriggers: [mine(['kbOld'], 'kbt_1798390000000_abc1234')] };
  const go = async (rules) => { const w = listLoser(structuredClone(before)); return [w, await executeAgentUpdate({ gw: w.gw, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseTriggers: rules } }, expected: { knowledgeBaseTriggers: rules }, before, collateralKeys: ['knowledgeBaseIds'] } })]; };
  const [a, x] = await go([mine(['kb2'], 'kbt_1798390000001_abc1234')]); assert.equal(x.ok, true, JSON.stringify(x).slice(0, 500)); assert.deepEqual([a.bot.knowledgeBaseIds, x.listLeftOff], [['kb2'], ['kbOld']]);
  const [b, y] = await go([]); assert.equal(y.ok, true, JSON.stringify(y).slice(0, 500)); assert.deepEqual([b.bot.knowledgeBaseIds, b.bot.knowledgeBaseTriggers, y.listLeftOff], [[], [], ['kbOld']]);
});
test('the same bases in another order are the same list; a base more or less is not', async () => {
  const go = (after) => executeAgentUpdate({ gw: { call: async () => callResponse({ name: 'Agent', knowledgeBaseIds: after }) }, plan: { update: { method: 'PUT', path: AT, body: { locationId: 'L', knowledgeBaseIds: ['kb1', 'kb2'] } }, expected: { knowledgeBaseIds: ['kb1', 'kb2'] }, before: { knowledgeBaseIds: ['kb1'] } } });
  assert.equal((await go(['kb2', 'kb1'])).ok, true); for (const after of [['kb1'], ['kb1', 'kb3'], ['kb1', 'kb2', 'kb3'], ['kb1', 'kb1']]) assert.equal((await go(after)).ok, false, JSON.stringify(after));
});

test('executeAgentUpdate: the rule for all talks that HighLevel writes itself gets a new id at every save, and that is no change (seen live on 28 December 2026)', async () => {
  const rule = (more = {}) => ({ id: 'old-id', mode: 'all', knowledgeBaseIds: ['kb1'], triggerCondition: '', priority: 2, ...more });
  const go = async (after, before = [rule()]) => executeAgentUpdate({ gw: { call: async (method) => (method === 'PUT' ? { ok: true, status: 200, json: {} } : { ok: true, status: 200, json: { mode: 'auto-pilot', knowledgeBaseTriggers: after } }) },
    plan: { update: { method: 'PUT', path: '/ai-employees/employees/b1', body: { locationId: 'L', mode: 'auto-pilot' } }, expected: { mode: 'auto-pilot' }, before: { mode: 'off', knowledgeBaseTriggers: before }, collateralKeys: ['knowledgeBaseTriggers'], isAlone: true } });
  const r = await go([rule({ id: 'new-id' })]); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(r.collateral.changed, []);
  for (const after of [[rule({ id: 'new-id', knowledgeBaseIds: ['kb9'] })], [rule({ id: 'new-id', priority: 1 })], [rule({ id: 'new-id' }), rule({ id: 'x' })], []]) { const bad = await go(after); assert.equal(bad.code, 'AGENT_COLLATERAL_CHANGED', JSON.stringify(after)); }
  const own = { mode: 'custom', triggerCondition: 'When somebody asks for a price' }, moved = await go([rule({ ...own, id: 'new-id' })], [rule(own)]); assert.equal(moved.code, 'AGENT_COLLATERAL_CHANGED', 'the id of an own rule is ours');
});
