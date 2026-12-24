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
    return { ok: true, status: 200, json: structuredClone(stored) };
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
