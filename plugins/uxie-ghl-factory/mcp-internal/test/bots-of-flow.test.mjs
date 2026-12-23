// Which bot does a flow name, and do people write to it now? The list of the account comes first, so a record of another account is never opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBots, sayBots } from '../core/bots-of-flow.mjs';

const id = (n) => `Bot${String(n).padStart(17, '0')}`, names = (...ids) => ids.map((value) => ({ type: 'conv_ai_trigger', conditions: [{ field: 'botId', value }] }));
function world(count, { record = (r) => r, row = (r) => r, fail = () => false, ignoresPages = false } = {}) {
  const all = Array.from({ length: count }, (_, i) => ({ id: id(i), name: `Bot ${i}`, mode: 'off' })), asked = [];
  const call = async (method, path) => { asked.push(path); if (fail(path)) return { ok: false, status: 503 }; const [route, query] = path.split('?');
    if (route === '/ai-employees/employees/search') { const after = new URLSearchParams(query).get('startAfter'), from = ignoresPages || !after ? 0 : all.findIndex((b) => b.id === after) + 1; return { ok: true, status: 200, json: { employees: all.slice(from, from + 25).map(row) } }; }
    const bot = all.find((b) => route.endsWith(b.id)); return bot ? { ok: true, status: 200, json: record({ ...bot, mode: 'auto-pilot', objectiveBuilderWorkflowId: 'FLOW' }) } : { ok: false, status: 404 }; };
  return { asked, call, read: (triggers, linkedTo) => readBots({ deps: { state: {}, makeGw: ({ rail }) => (rail === 'ai' ? { call } : null) }, account: 'LOC', triggers, linkedTo }) };
}
test('the record says the mode and the flow; no trigger names a bot: nothing is asked', async () => {
  const w = world(3); assert.deepEqual(await w.read(names(id(1))), { [id(1)]: { name: 'Bot 1', mode: 'auto-pilot', flow: 'FLOW' } }); assert.equal(w.asked.length, 2);
  const none = world(3); assert.deepEqual(await none.read([{ type: 'contact_tag', conditions: [] }]), {}); assert.equal(none.asked.length, 0);
  assert.deepEqual((await world(3, { record: (r) => ({ employee: { ...r, objectiveBuilderWorkflowId: '' } }) }).read(names(id(0))))[id(0)], { name: 'Bot 0', mode: 'auto-pilot', flow: null });
});
test('a bot on a later page is found, and one that is in no page is missing, without a look at its record', async () => {
  const w = world(60); assert.equal((await w.read(names(id(59))))[id(59)].mode, 'auto-pilot'); assert.equal(w.asked.filter((p) => p.includes('/search?')).length, 3);
  const gone = world(60); assert.deepEqual(await gone.read(names('BotElsewhere00000001', id(2))), { BotElsewhere00000001: { missing: true }, [id(2)]: { name: 'Bot 2', mode: 'auto-pilot', flow: 'FLOW' } }); assert.equal(gone.asked.some((p) => p.includes('BotElsewhere')), false);
});
test('no trigger names a bot: the one that is linked to this flow is looked for, only among the bots that can have a flow', async () => {
  const kinds = (row) => ({ ...row, botType: row.name === 'Bot 2' ? 'FLOW_BUILDER_BOT' : 'PROMPT_BASED_BOT', isObjectiveBuilderEnabled: row.name === 'Bot 2' }), bare = [{ type: 'conv_ai_trigger', conditions: [] }], find = (w, linkedTo = 'FLOW', triggers = bare) => w.read(triggers, linkedTo);
  const w = world(30, { row: kinds }); assert.deepEqual(await find(w), { [id(2)]: { name: 'Bot 2', mode: 'auto-pilot', flow: 'FLOW' } }); assert.equal(w.asked.filter((p) => !p.includes('/search?')).length, 1); assert.deepEqual(await find(world(30, { row: kinds }), 'ANOTHER'), {});
  assert.equal(Object.keys(await find(world(3))).length, 1, 'a list that does not say the kind'); assert.equal(await find(world(60), 'ANOTHER'), null, 'too many to look at: not known'); assert.equal(await find(world(3, { fail: (p) => !p.includes('/search?') })), null);
  const none = world(3); assert.deepEqual(await find(none, null), {}); assert.deepEqual(await find(none, 'FLOW', null), {}); assert.deepEqual(none.asked, []);
});
test('the linked bot is looked for only in a flow with a trigger or a step of the conversation AI, and only in a few records', async () => {
  const say = async (flow, triggers, more = {}) => { const asked = [], w = world(3), makeGw = () => ({ call: async (m, path) => { asked.push(path); return w.call(m, path); } }); return { said: await sayBots({ deps: { state: {}, makeGw }, account: 'LOC', workflowId: 'FLOW', flow, triggers, ...more }), asked }; };
  const steps = (...types) => ({ workflowType: 'agent', workflowData: { templates: types.map((type) => ({ id: type, type })) } }), entry = [{ id: 'T1', type: 'conv_ai_trigger', conditions: [] }], tag = [{ id: 'T1', type: 'contact_tag', conditions: [] }];
  for (const [flow, triggers] of [[steps(), []], [steps('sms', 'add_contact_tag'), tag], [{ workflowType: 'agent' }, []], [steps('sms'), null]]) { const r = await say(flow, triggers); assert.deepEqual(r.asked, [], JSON.stringify(flow)); assert.match(r.said, triggers ? /No trigger names a bot, and it is not known if one is linked to this flow already\. Look first: get_ai_configuration_bundle/ : /not known which bot/); }
  for (const [flow, triggers] of [[steps(), entry], [steps('sms', 'conversationai_ai_message'), []], [{ workflowType: 'agent', graph: [{ kind: 'raw', type: 'conversationai_objective' }] }, tag], [steps(), [{ type: 'contact_tag', conditions: [{ field: 'botId', value: id(1) }] }]]]) { const r = await say(flow, triggers); assert.ok(r.asked.length >= 2, JSON.stringify(flow)); assert.match(r.said, /linked to this flow already, so do not make a second one|"Bot 1"/); }
  const fresh = await say(steps(), [], { isNew: true }); assert.match(fresh.said, /no bot brings people into this flow yet\. Make a bot/); assert.deepEqual(fresh.asked, []);
  assert.deepEqual(await say(steps('sms'), tag, { flow: { workflowType: null } }), { said: '', asked: [] }, 'no flow of a bot');
  const many = world(60); assert.equal(await many.read(entry, 'ANOTHER'), null); assert.equal(many.asked.filter((p) => !p.includes('/search?')).length, 10);
});
test('what nobody could read is null, never "missing" or "off"', async () => {
  assert.equal(await world(3, { fail: () => true }).read(names(id(1))), null); assert.equal(await world(3, { fail: (p) => !p.includes('/search?') }).read(names(id(1))), null);
  assert.equal(await world(3, { record: ({ mode, ...r }) => r }).read(names(id(1))), null); assert.equal(await world(60, { fail: (p) => p.includes('startAfter') }).read(names(id(59))), null);
  assert.equal(await world(60, { ignoresPages: true }).read(names(id(59))), null, 'a list that gives page one again is not the whole list');
  assert.equal(await readBots({ deps: { state: {}, makeGw: () => { throw new Error('no login'); } }, account: 'LOC', triggers: names(id(1)) }), null);
});
