// bl-1607: gpt-4.1 stood in our code as the default model of a chat bot. HighLevel took it off its list, answered ok to it and stored another model, so
// every create with fullPrompt ended in a false "did not verify". Now the default comes from the list, a named model that is not on the list is refused
// before the save, and a bot that still holds such a model keeps it. The names below are made up: the list of today is no matter of a test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const LOC = 'LocMadeUp00000000001', BOT = 'BotMadeUp00000000001';
const LIST = [{ value: 'sun-2', label: 'Sun 2', costTier: 3, default: true, deprecation: null }, { value: 'moon-1', label: 'Moon 1', costTier: 1, deprecation: null },
  { value: 'mars-1', label: 'Mars 1', costTier: 2, deprecation: { replacement: 'moon-1', effectiveAt: '2027-01-31T00:00:00.000Z' } }];
const yes = (json, status = 200) => ({ ok: true, status, json: structuredClone(json) });

/** HighLevel as it was seen on 2026-12-24: a model that is not on its list is answered ok, and the default is stored. */
function world({ list = LIST, listStatus = 200, bot = null, forgets = false } = {}) {
  let stored = bot; const calls = [];
  const keep = (llm) => (!llm ? undefined : Object.fromEntries(Object.entries(llm).map(([k, v]) => [k, LIST.some((m) => m.value === v) ? v : LIST[0].value])));
  const call = async (method, path, body) => {
    const p = path.split('?')[0]; calls.push({ method, p, body: structuredClone(body) });
    if (p.endsWith('/employees/models')) return listStatus === 200 ? yes({ models: list }) : { ok: false, status: listStatus, json: { message: 'no' } };
    if (p.endsWith('/employees/search')) return yes({ employees: [], totalCount: 0 });
    if (method === 'GET') return yes(stored);
    const { employeeName, actions, ...rest } = body; const old = stored;
    stored = { ...stored, ...rest, id: BOT, name: employeeName ?? old.name, llm: body.llm ? keep(body.llm) : method === 'POST' ? { primary: LIST[0].value } : forgets ? keep(old.llm) : old.llm };
    return yes(method === 'POST' ? { id: BOT } : stored, method === 'POST' ? 201 : 200);
  };
  const run = (name, args) => tool(name).handler({ locationId: LOC, ...args }, { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, uid: 'u', call }) });
  const writes = () => calls.filter((c) => c.method !== 'GET');
  return { run, calls, writes, now: () => stored };
}
const NEW = { name: 'Desk', mode: 'off', channels: ['SMS'], fullPrompt: '## Goal\n\nAnswer.' };
const OLD = (llm) => ({ id: BOT, name: 'Desk', locationId: LOC, botType: 'PROMPT_BASED_BOT', mode: 'off', channels: ['SMS'], fullPrompt: '## Goal\n\nAnswer.', respondToImages: false, llm });

test('a create with fullPrompt and no model takes the default of the list, says which, and verifies', async () => {
  const w = world(), p = await w.run('create_convai_agent', { spec: NEW }); assert.equal(p.code, 'CONFIRM_REQUIRED'); assert.equal(w.writes().length, 0); assert.match(p.data.preview.model, /^sun-2, HighLevel's default now/); assert.match(p.detail, /the list of models was read, and no write was made/);
  const r = await w.run('create_convai_agent', { spec: NEW, confirm: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(w.writes().map((c) => c.method), ['POST'], 'no second save for the model'); assert.deepEqual(w.writes()[0].body.llm, { primary: 'sun-2' });
  const second = world(); await second.run('create_convai_agent', { spec: { ...NEW, llm: { secondary: 'moon-1' } }, confirm: true }); assert.deepEqual(second.writes()[0].body.llm, { primary: 'sun-2', secondary: 'moon-1' });
});

test('a create with the three fields and no model sends none and reads no list', async () => {
  const { fullPrompt, ...rest } = NEW, w = world(), r = await w.run('create_convai_agent', { spec: { ...rest, goal: 'Answer.' }, confirm: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal('llm' in w.writes()[0].body, false); assert.equal(w.calls.some((c) => c.p.endsWith('/models')), false);
});

test('a named model that is not on the list: refused before the save, in a create and in a change, with what is offered', async () => {
  for (const [name, args, w] of [['create_convai_agent', { spec: { ...NEW, llm: { primary: 'dust-9' } } }, world()], ['create_convai_agent', { spec: { ...NEW, llm: { primary: 'moon-1', secondary: 'dust-9' } } }, world()], ['update_convai_agent', { agentId: BOT, spec: { llm: { primary: 'dust-9' } } }, world({ bot: OLD({ primary: 'moon-1' }) })]]) for (const confirm of [false, true]) {
    const r = await w.run(name, { ...args, confirm }); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r).slice(0, 400)); assert.equal(w.writes().length, 0, name); assert.match(r.detail, /does not offer dust-9 .*answer ok and store another model.*Nothing was written/);
    assert.match(r.remediation, /sun-2 \(Sun 2, price tier 3, the default\), moon-1 \(Moon 1, price tier 1\)/); assert.doesNotMatch(r.detail, /moon-1/);
  }
});

test('a named model that is on the list goes through; one that HighLevel retires is named with its date', async () => {
  const w = world({ bot: OLD({ primary: 'sun-2' }) }), r = await w.run('update_convai_agent', { agentId: BOT, spec: { llm: { primary: 'moon-1' } }, confirm: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(w.now().llm, { primary: 'moon-1' }); assert.equal('modelNote' in r.data, false);
  const m = await w.run('update_convai_agent', { agentId: BOT, spec: { llm: { primary: 'mars-1' } }, confirm: true }); assert.equal(m.ok, true); assert.match(m.data.modelNote, /retires mars-1 on 2027-01-31 and names moon-1 instead/);
  const c = world(), n = await c.run('create_convai_agent', { spec: { ...NEW, llm: { primary: 'mars-1' } }, confirm: true }); assert.equal(n.ok, true); assert.match(n.data.preview.modelNote, /retires mars-1/); assert.equal('notChecked' in n.data, false);
});

test('a bot whose stored model is gone: a change of another field sends no model, the bot keeps it, and the answer says so', async () => {
  const w = world({ bot: OLD({ primary: 'dust-9', secondary: 'moon-1' }) }), p = await w.run('update_convai_agent', { agentId: BOT, spec: { respondToImages: true } }); assert.equal(p.code, 'CONFIRM_REQUIRED'); assert.match(p.data.preview.modelNote, /does not offer dust-9 any more.*This change sends no model\./); assert.equal('llm' in p.data.preview.body, false);
  const r = await w.run('update_convai_agent', { agentId: BOT, spec: { respondToImages: true }, confirm: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal('llm' in w.writes()[0].body, false); assert.deepEqual(w.now().llm, { primary: 'dust-9', secondary: 'moon-1' }); assert.match(r.data.modelNote, /sent no model, and the stored one stays.*get_ai_agent_options/);
  const f = world({ bot: OLD({ primary: 'dust-9' }), forgets: true }), s = await f.run('update_convai_agent', { agentId: BOT, spec: { respondToImages: true }, confirm: true }); assert.equal(s.ok, true, 'the change is stored'); assert.match(s.data.modelNote, /put another one in its place at this save: dust-9 became sun-2\. Tell the user/);
  const still = world({ bot: OLD({ primary: 'moon-1' }) }), t = await still.run('update_convai_agent', { agentId: BOT, spec: { respondToImages: true }, confirm: true }); assert.equal('llm' in still.writes()[0].body, false, 'only what was named goes out'); assert.equal('modelNote' in t.data, false);
  const whole = world({ bot: OLD({ primary: 'moon-1' }) }); await whole.run('update_convai_agent', { agentId: BOT, spec: { respondToAudio: true }, confirm: true }); assert.deepEqual(whole.writes()[0].body.llm, { primary: 'moon-1' }, 'in a whole record an offered model goes back');
});

test('the list cannot be read: without a name the create is refused, with a name it goes on and says what nobody looked at', async () => {
  for (const more of [{ listStatus: 500 }, { list: LIST.map(({ default: _, ...m }) => m) }, { list: 'x' }]) {
    const w = world(more), r = await w.run('create_convai_agent', { spec: NEW, confirm: true }); assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(w.writes().length, 0); assert.match(`${r.detail} ${r.remediation}`, /could not be read.*Name one: llm \{primary\}/s);
    const n = await w.run('create_convai_agent', { spec: { ...NEW, llm: { primary: 'moon-1' } }, confirm: true }); assert.equal(n.ok, true, JSON.stringify(n).slice(0, 400)); assert.match(JSON.stringify(n.data.notChecked), /could not be read.*still offers moon-1/);
  }
  const u = world({ listStatus: 500, bot: OLD({ primary: 'dust-9' }) }), r = await u.run('update_convai_agent', { agentId: BOT, spec: { respondToAudio: true }, confirm: true }); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED', 'the model moved, and the tool says it'); assert.match(r.detail, /dust-9.*sun-2/);
});

test('the default of the list is the same as the second model of the caller: refused, with what to name', async () => {
  const w = world(), r = await w.run('create_convai_agent', { spec: { ...NEW, llm: { secondary: 'sun-2' } }, confirm: true }); assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(w.writes().length, 0); assert.match(`${r.detail} ${r.remediation}`, /must differ.*Name llm\.primary too/s);
});

test('no name of a model stands in the code of the chat bots', () => {
  for (const file of ['../../engines/ai/convai-compiler.mjs', '../../engines/ai/convai-ir.mjs', '../core/agent-check.mjs']) { const code = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''); assert.doesNotMatch(code, /['"`](?:gpt|claude|gemini)-[\w.-]+['"`]/, file); }
  assert.doesNotMatch(tool('create_convai_agent').description, /gpt-/);
});
