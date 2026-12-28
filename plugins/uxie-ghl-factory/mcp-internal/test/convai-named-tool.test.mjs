// update_convai_agent end to end: what goes out for a prompt bot, and what the answer says. The rule itself: engines/ai/convai-named-fields.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = TOOLS.find((t) => t.name === 'update_convai_agent'), MODELS = ['moon-1', 'sun-2', 'mars-1'];
const BOT = (over = {}) => ({ id: 'A1', locationId: 'L', name: 'Bot', botType: 'PROMPT_BASED_BOT', mode: 'off', channels: ['SMS'], autoPilotMaxMessages: 20, fullPrompt: '## Goal\n\nold', llm: { primary: 'moon-1', secondary: 'sun-2' },
  summary: {}, emailSettings: {}, actions: [{ id: 'x1', type: 'stopBot' }], respondToAudio: false, builtWithAi: false, ...over });
const FILL = { goal: 'Your goal is to get the customer to book an appointment.' };
/** HighLevel as it was seen on 2026-12-24: it merges at the top, replaces llm whole, ignores "" in the three, and fills them at a save with fullPrompt. */
function world(record, { meanwhile, fillsAlways = false } = {}) {
  let stored = structuredClone(record); const puts = [];
  const call = async (method, path, body) => {
    if (path.includes('/employees/models')) return { ok: true, status: 200, json: { models: MODELS.map((value, i) => ({ value, default: i === 0 })) } };
    if (path.startsWith('/agent-deployment/')) return { ok: true, status: 200, json: path.includes('configs') ? { configs: [] } : { triggers: [] } };
    if (method === 'PUT') {
      puts.push(structuredClone(body)); const { actions, employeeName, locationId, ...b } = body; for (const k of ['goal', 'personality', 'instructions']) if (b[k] === '') delete b[k];
      stored = { ...stored, ...b, ...(employeeName ? { name: employeeName } : {}) }; if ((body.fullPrompt || fillsAlways) && !stored.goal) stored.goal = FILL.goal; Object.assign(stored, meanwhile ?? {});
    }
    return { ok: true, status: 200, json: JSON.parse(JSON.stringify(stored)) };      // over the wire: a key without a value is not there
  };
  return { puts, now: () => stored, run: (spec, confirm = true) => tool.handler({ locationId: 'L', agentId: 'A1', spec, confirm }, { makeGw: () => ({ loc: 'L', uid: 'u', call }), state: {}, sleep: async () => {} }) };
}

test('a new name sends the name, and the three old texts stay empty', async () => {
  const w = world(BOT({ newKeyOfTheRead: 1 })), p = await w.run({ name: 'New' }, false); assert.deepEqual(p.data.preview.body, { locationId: 'L', employeeName: 'New' }); assert.deepEqual(p.data.preview.changingKeys, ['locationId', 'employeeName']);
  const r = await w.run({ name: 'New' }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(w.puts, [{ locationId: 'L', employeeName: 'New' }]); assert.equal(w.now().goal, undefined); assert.equal('promptNote' in r.data, false); assert.equal(r.data.promptOwner, 'fullPrompt');
});
test('a field that nobody has looked at sends the whole record without the unchanged fullPrompt, so nothing is filled either', async () => {
  const w = world(BOT()), r = await w.run({ respondToAudio: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal('fullPrompt' in w.puts[0], false); assert.deepEqual(w.puts[0].channels, ['SMS']); assert.equal(w.now().goal, undefined); assert.equal(w.now().fullPrompt, '## Goal\n\nold');
});
test('a new fullPrompt lets HighLevel fill, and the answer says so', async () => { const w = world(BOT()), r = await w.run({ fullPrompt: 'new' }); assert.equal(r.ok, true); assert.deepEqual(w.puts[0], { locationId: 'L', fullPrompt: 'new' }); assert.match(r.data.promptNote, /into goal,/); });
test("on a bot that answers from the three, HighLevel's old text in an empty one is a change that nobody asked for", async () => {
  const { fullPrompt, ...old } = BOT({ personality: 'p' }), r = await world(old, { fillsAlways: true }).run({ name: 'New' }); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); assert.deepEqual(r.data.collateral.changed.map((c) => c.key), ['goal']); assert.equal('promptNote' in r.data, false);
});
test('a new knowledge rule: HighLevel puts its base on the list of the bot too, and that is no fault (seen live on 28 December 2026)', async () => {
  const rule = { mode: 'custom', knowledgeBaseIds: ['kb1'], triggerCondition: 'When the guest asks for a price' }, go = (after, before = []) => world(BOT({ knowledgeBaseIds: before }), { meanwhile: { knowledgeBaseIds: after } }).run({ knowledgeBaseTriggers: [rule] });
  const r = await go(['kb1']); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.match(r.data.knowledgeNote, /knowledge base of your rule on the list of the bot too/); assert.equal('promptNote' in r.data, false); assert.equal((await go(['kb0', 'kb1'], ['kb0'])).ok, true); const same = await go([]); assert.equal(same.ok, true); assert.match(same.data.knowledgeNote, /does not hold all knowledge bases/);      // the second save did not help either
  // Another base, or one that is gone, is a change that nobody asked for. And without a rule in the request a new base is one too.
  for (const [after, before] of [[['kb1', 'kb9'], []], [['kb1'], ['kb0']], [['kb9'], []]]) { const bad = await go(after, before); assert.equal(bad.code, 'AGENT_COLLATERAL_CHANGED', JSON.stringify([after, before])); assert.deepEqual(bad.data.collateral.changed.map((c) => c.key), ['knowledgeBaseIds']); }
  const other = await world(BOT({ knowledgeBaseIds: [], knowledgeBaseTriggers: [{ ...rule, id: 'kbt_1_old', priority: 1 }] }), { meanwhile: { knowledgeBaseIds: ['kb1'] } }).run({ name: 'New' }); assert.equal(other.code, 'AGENT_COLLATERAL_CHANGED');
});
test('the list of bases and a new rule in one request: the base of the rule comes to the list, and that is no fault (bl-1715)', async () => {
  const rule = { mode: 'custom', knowledgeBaseIds: ['kb1'], triggerCondition: 'When the guest asks for a price' }, go = (named, after) => world(BOT({ knowledgeBaseIds: [] }), { meanwhile: { knowledgeBaseIds: after } }).run({ knowledgeBaseIds: named, knowledgeBaseTriggers: [rule] });
  for (const [named, after] of [[['kb0'], ['kb0', 'kb1']], [[], ['kb1']], [['kb0'], ['kb1', 'kb0']]]) { const r = await go(named, after); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.match(r.data.knowledgeNote, /knowledge base of your rule/); }
  const same = await go(['kb0'], ['kb0']); assert.equal(same.ok, true); assert.match(same.data.knowledgeNote, /does not hold all knowledge bases/);
  for (const [named, after] of [[['kb0'], ['kb1']], [['kb0'], ['kb0', 'kb9']], [['kb0'], ['kb0', 'kb1', 'kb9']]]) assert.equal((await go(named, after)).code, 'AGENT_VERIFY_MISMATCH', JSON.stringify([named, after]));
});
test('what stands there already sends nothing, in the preview and after the yes', async () => {
  for (const confirm of [false, true]) { const w = world(BOT()), r = await w.run({ fullPrompt: '## Goal\n\nold' }, confirm); assert.equal(r.ok, true); assert.deepEqual(r.data, { unchanged: true, note: 'The bot holds exactly this already. Nothing was sent.' }); assert.equal(w.puts.length, 0); }
});
test('one model named: the other one stays; null takes it away; one that is gone is not sent back, and the answer says it', async () => {
  const w = world(BOT()), r = await w.run({ llm: { primary: 'mars-1' } }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(w.now().llm, { primary: 'mars-1', secondary: 'sun-2' }); assert.equal('modelNote' in r.data, false);
  const n = world(BOT()), s = await n.run({ llm: { secondary: null } }); assert.equal(s.ok, true, JSON.stringify(s).slice(0, 500)); assert.deepEqual(n.now().llm, { primary: 'moon-1' });
  const kept = await world(BOT(), { meanwhile: { llm: { primary: 'moon-1', secondary: 'sun-2' } } }).run({ llm: { secondary: null } }); assert.equal(kept.code, 'AGENT_VERIFY_MISMATCH'); assert.deepEqual(kept.data.verification.mismatches, ['llm.secondary']);
  const g = world(BOT({ llm: { primary: 'moon-1', secondary: 'dust-9' } })), p = await g.run({ llm: { primary: 'mars-1' } }, false); assert.match(p.data.preview.modelNote, /does not offer dust-9 any more.*does not send it back, and HighLevel drops what is not sent\./);
  const d = await g.run({ llm: { primary: 'mars-1' } }); assert.equal(d.ok, true, JSON.stringify(d).slice(0, 500)); assert.deepEqual(g.puts[0].llm, { primary: 'mars-1' }); assert.match(d.data.modelNote, /did not send it back, and it is gone at this save: dust-9 became nothing\. Tell the user/);
  const first = world(BOT({ llm: { primary: 'dust-9', secondary: 'sun-2' } })), f = await first.run({ llm: { secondary: 'mars-1' } }); assert.match(f.detail, /does not offer the first model of this bot, dust-9, any more\. Nothing was sent\. Name llm\.primary too/); assert.equal(first.puts.length, 0);
});
test('a flow bot keeps its second model too, one that is gone is not sent back, and null takes it away', async () => {
  const flow = (llm) => { const { fullPrompt, ...r } = BOT({ botType: 'FLOW_BUILDER_BOT', goal: 'g', tones: ['friendly'], cancelEnabled: true, llm }); return r; };
  const w = world(flow({ primary: 'moon-1', secondary: 'sun-2' })), r = await w.run({ llm: { primary: 'mars-1' } }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(w.puts[0].llm, { primary: 'mars-1', secondary: 'sun-2' }); assert.deepEqual(w.puts[0].tones, ['friendly'], 'the whole record goes'); assert.deepEqual(w.now().llm, { primary: 'mars-1', secondary: 'sun-2' });
  const n = await w.run({ llm: { secondary: null } }); assert.equal(n.ok, true, JSON.stringify(n).slice(0, 500)); assert.deepEqual(w.now().llm, { primary: 'mars-1' });
  const g = world(flow({ primary: 'moon-1', secondary: 'dust-9' })), d = await g.run({ llm: { primary: 'mars-1' } }); assert.equal(d.ok, true, JSON.stringify(d).slice(0, 500)); assert.deepEqual(g.puts[0].llm, { primary: 'mars-1' }); assert.match(d.data.modelNote, /does not offer dust-9 any more/);
});
test('another person changes the channels at the same time: their change stays, and the answer says that ours is stored', async () => {
  const w = world(BOT(), { meanwhile: { channels: ['SMS', 'IG'] } }), r = await w.run({ name: 'New' }); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); assert.match(r.detail, /^What you named is stored\./); assert.match(r.remediation, /^Do not send the change again: it is stored\./); assert.deepEqual(w.now().channels, ['SMS', 'IG']); assert.equal('channels' in w.puts[0], false);
});
test('an empty text on a bot of the old kind, and the switch of the length alone, are refused before the save', async () => {
  const { fullPrompt, ...old } = BOT({ personality: 'p', goal: 'g' }); for (const [record, spec, says] of [[old, { personality: '' }, /ignores an empty text in \[personality\]/], [BOT(), { aiResponseLengthEnabled: true }, /only together with a length/]]) { const w = world(record), r = await w.run(spec); assert.equal(r.ok, false); assert.match(r.detail, says); assert.equal(w.puts.length, 0); }
});

// ---- bl-1614 to bl-1617: a save of the whole record ----
const FLOW = (over = {}) => { const { fullPrompt, ...r } = BOT({ botType: 'FLOW_BUILDER_BOT', goal: 'g', knowledgeBaseIds: ['kb1'], ...over }); return r; };
test('an action that is gone after a save of the whole record is told, for a prompt bot and a flow bot; the same actions in another order are not', async () => {
  for (const record of [BOT(), FLOW()]) for (const actions of [[], null, [{ id: 'x2', type: 'stopBot' }]]) {
    const r = await world(record, { meanwhile: { actions } }).run({ channels: ['SMS', 'IG'] }); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED', JSON.stringify(r).slice(0, 400)); assert.deepEqual(r.data.collateral.changed.map((c) => c.key), ['actions']);
  }
  const two = [{ id: 'x1', type: 'stopBot' }, { id: 'x2', type: 'humanHandOver' }], w = world(BOT({ actions: two }), { meanwhile: { actions: [...two].reverse() } }), r = await w.run({ channels: ['IG'] });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(w.puts[0].actions, null, 'the save sends none, as the app does'); assert.equal(r.data.preview.changingKeys.includes('actions'), false, 'nobody asked for a change of the actions');
});
test('channels, knowledge bases and voice notes that the read does not show after the save are not stored', async () => {
  const w = (gone) => world(BOT({ knowledgeBaseIds: ['kb1'], knowledgeBaseTriggers: [{ knowledgeBaseId: 'kb1', triggerText: 'x' }] }), { meanwhile: { [gone]: undefined } });
  for (const [key, spec] of [['channels', { channels: ['IG'] }], ['knowledgeBaseIds', { knowledgeBaseIds: ['kb2'] }], ['respondToAudio', { respondToAudio: true }]]) {
    const r = await w(key).run(spec); assert.equal(r.code, 'AGENT_VERIFY_MISMATCH', `${key}: ${JSON.stringify(r).slice(0, 400)}`); assert.ok(r.data.verification.mismatches.some((m) => m.startsWith(key)), key); assert.deepEqual(r.data.verification.unverified.filter((m) => m.startsWith(key)), []);
  }
  const flow = await world(FLOW(), { meanwhile: { channels: undefined } }).run({ channels: ['IG'] }); assert.equal(flow.code, 'AGENT_VERIFY_MISMATCH');
  const off = await w('knowledgeBaseIds').run({ knowledgeBaseIds: [] }); assert.equal(off.ok, true, `an empty list that is not shown says the same: ${JSON.stringify(off).slice(0, 400)}`);
});
test('a spec that names nothing is refused, and one whose fields stand there already sends nothing, on each kind of bot', async () => {
  for (const record of [BOT({ respondToAudio: true }), FLOW({ respondToAudio: true })]) for (const confirm of [false, true]) {
    const empty = world(record), r = await empty.run({}, confirm); assert.equal(r.ok, false); assert.match(r.detail, /names no field/); assert.match(r.remediation, /Nothing was sent/); assert.equal(empty.puts.length, 0);
    for (const spec of [{ name: 'Bot' }, { channels: ['SMS'] }, { respondToAudio: true, mode: 'off' }, { llm: { secondary: 'sun-2', primary: 'moon-1' } }]) {
      const w = world(record), s = await w.run(spec, confirm); assert.deepEqual([s.ok, s.data?.unchanged, w.puts.length], [true, true, 0], `${record.botType} ${JSON.stringify(spec)} ${JSON.stringify(s).slice(0, 300)}`);
    }
  }
  const one = world(BOT()); await one.run({ channels: ['SMS'], name: 'New' }); assert.equal(one.puts.length, 1, 'one field that changes is a save');
  const off = world((() => { const { respondToAudio, ...r } = BOT(); return r; })()); await off.run({ respondToAudio: false }); assert.equal(off.puts.length, 1, 'a switch that the read does not show is not known, so it goes');
});
test('a prompt that is lost or changed by a save of the whole record is told by its name', async () => {
  for (const fullPrompt of [undefined, '', 'something else']) {
    const w = world(BOT(), { meanwhile: { fullPrompt } }), r = await w.run({ channels: ['IG'] }); assert.equal('fullPrompt' in w.puts[0], false, 'it does not go out');
    assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED', JSON.stringify(r).slice(0, 300)); assert.deepEqual(r.data.collateral.changed.map((c) => c.key), ['fullPrompt']); assert.match(r.detail, /fullPrompt/);
  }
});

// 28 December 2026 (proof p207): the compiler said what it left out, and create_convai_agent kept that to itself.
test('create_convai_agent says what it leaves out: the model of a bot of steps, in the preview and in the refusal to write', async () => {
  const create = TOOLS.find((t) => t.name === 'create_convai_agent'), call = async (method, path) => (path.includes('/employees/models') ? { ok: true, status: 200, json: { models: MODELS.map((value, i) => ({ value, default: i === 0 })) } } : { ok: false, status: 404, json: {} });
  const base = { name: 'Bot', mode: 'off', channels: ['SMS'], personality: 'Kind', goal: 'Say the hours', instructions: 'Be short' }, ask = (spec) => create.handler({ locationId: 'L', spec: { ...base, ...spec } }, { makeGw: () => ({ loc: 'L', call }), state: {} });
  const flow = await ask({ botType: 'FLOW_BUILDER_BOT', tones: ['friendly'], llm: { primary: 'moon-1' } }); assert.equal(flow.code, 'CONFIRM_REQUIRED', JSON.stringify(flow).slice(0, 600)); assert.match(flow.data.preview.warnings.join(), /BOT_TYPE_KEY: 'llm'.*PROMPT_BASED_BOT/); assert.equal(flow.data.preview.create.body?.llm, undefined);
  const plain = await ask({ llm: { primary: 'moon-1' } }); assert.equal(plain.data.preview.warnings, undefined, 'nothing is left out, so nothing is said');
});
