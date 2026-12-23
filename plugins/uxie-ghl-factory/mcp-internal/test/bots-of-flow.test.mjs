// Which bot does a flow name, and do people write to it now? The list of the account comes first, so a record of another account is never opened.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBots } from '../core/bots-of-flow.mjs';

const id = (n) => `Bot${String(n).padStart(17, '0')}`, names = (...ids) => ids.map((value) => ({ type: 'conv_ai_trigger', conditions: [{ field: 'botId', value }] }));
function world(count, { record = (r) => r, fail = () => false, ignoresPages = false } = {}) {
  const all = Array.from({ length: count }, (_, i) => ({ id: id(i), name: `Bot ${i}`, mode: 'off' })), asked = [];
  const call = async (method, path) => { asked.push(path); if (fail(path)) return { ok: false, status: 503 }; const [route, query] = path.split('?');
    if (route === '/ai-employees/employees/search') { const after = new URLSearchParams(query).get('startAfter'), from = ignoresPages || !after ? 0 : all.findIndex((b) => b.id === after) + 1; return { ok: true, status: 200, json: { employees: all.slice(from, from + 25) } }; }
    const bot = all.find((b) => route.endsWith(b.id)); return bot ? { ok: true, status: 200, json: record({ ...bot, mode: 'auto-pilot', objectiveBuilderWorkflowId: 'FLOW' }) } : { ok: false, status: 404 }; };
  return { asked, read: (triggers) => readBots({ deps: { state: {}, makeGw: ({ rail }) => (rail === 'ai' ? { call } : null) }, account: 'LOC', triggers }) };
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
test('what nobody could read is null, never "missing" or "off"', async () => {
  assert.equal(await world(3, { fail: () => true }).read(names(id(1))), null); assert.equal(await world(3, { fail: (p) => !p.includes('/search?') }).read(names(id(1))), null);
  assert.equal(await world(3, { record: ({ mode, ...r }) => r }).read(names(id(1))), null); assert.equal(await world(60, { fail: (p) => p.includes('startAfter') }).read(names(id(59))), null);
  assert.equal(await world(60, { ignoresPages: true }).read(names(id(59))), null, 'a list that gives page one again is not the whole list');
  assert.equal(await readBots({ deps: { state: {}, makeGw: () => { throw new Error('no login'); } }, account: 'LOC', triggers: names(id(1)) }), null);
});
