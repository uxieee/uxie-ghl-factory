// The flow of a chat bot has no draft at HighLevel. One place knows what such a flow is, if a trigger of it is on, and how to stop its bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_FLOW_RULE, aboutBots, botIdsIn, isBotFlow, isOff, isOn } from './bot-flow.mjs';

const LOC = 'L'.repeat(20), BOT = 'b'.repeat(20), OTHER = 'c'.repeat(20);
const bound = (id) => ({ type: 'conv_ai_trigger', conditions: [{ operator: '==', field: 'botId', value: id }] });

test('a flow of a bot is known by its type, or by a trigger of a bot; every other workflow is none', () => {
  assert.equal(isBotFlow({ workflowType: 'agent' }), true);
  assert.equal(isBotFlow({ triggers: [{ type: 'conv_ai_trigger' }] }), true);
  assert.equal(isBotFlow({}, [{ type: 'contact_tag' }, { type: 'conv_ai_autonomous_trigger' }]), true);
  for (const flow of [{}, null, { workflowType: 'business' }, { triggers: [{ type: 'contact_tag' }, null, {}] }]) assert.equal(isBotFlow(flow), false);
});

test('a trigger is on or off as HighLevel shows it, and one that says nothing is neither', () => {
  const rows = [[{ active: true, status: 'draft' }, 'on'], [{ active: false, status: 'published' }, 'off'], [{ status: 'published' }, 'on'], [{ status: 'draft' }, 'off'], [{}, 'unknown'], [{ active: null, status: 'x' }, 'unknown']];
  for (const [row, is] of rows) assert.deepEqual([isOn(row), isOff(row)], [is === 'on', is === 'off'], JSON.stringify(row));
});

test('the words about the bot: only a bot that belongs to this flow, and that nobody could reach before, gets the call that switches it off', () => {
  assert.deepEqual(botIdsIn([bound(BOT), bound(BOT), bound(OTHER), { conditions: [{ field: 'botId', value: '' }] }, {}]), [BOT, OTHER]); assert.match(BOT_FLOW_RULE, /it has no draft/);
  const entry = { id: 'T1', ...bound(BOT) }, say = (bot, more = {}) => aboutBots({ account: LOC, workflowId: 'W', triggers: [entry], bots: bot && { [BOT]: { name: 'Anna', ...bot } }, ...more });
  const off = `update_convai_agent {"locationId":"${LOC}","agentId":"${BOT}","spec":{"mode":"off"},"confirm":true}`;
  assert.ok(say({ mode: 'auto-pilot', flow: 'W' }).includes(off)); assert.match(say({ mode: 'suggestive', flow: 'W' }), /is on \(mode suggestive\)\. If it must not answer yet/);
  for (const [bot, more] of [[{ mode: 'auto-pilot', flow: 'ANOTHER' }], [{ mode: 'auto-pilot', flow: null }], [{ mode: 'auto-pilot', flow: 'W' }, { wasOpen: true }], [{ mode: 'suggestive', flow: 'ANOTHER' }, { toStop: true }], [null], [{ mode: 'off', flow: 'W' }], [{ missing: true }]]) assert.doesNotMatch(say(bot, more), /update_convai_agent/, JSON.stringify([bot, more]));
  const copy = say({ mode: 'auto-pilot', flow: 'ANOTHER' }); assert.match(copy, /"Anna" \(b+\) is LIVE \(mode auto-pilot\), and it works with the flow ANOTHER/); assert.match(copy, /needs a bot of its own before people may enter it: make a bot with mode "off" and objectiveBuilderWorkflowId "W"/);
  assert.ok(copy.includes('edit_workflow {"locationId":"' + LOC + '","workflowId":"W","ops":[{"op":"modifyTrigger","triggerId":"T1","trigger":{"convTriggerBotId":"<the id of the new bot>"}}],"allowFlowTriggerEdit":true,"confirm":true}'), copy);
  assert.match(say({ mode: 'auto-pilot', flow: 'W' }, { wasOpen: true }), /LIVE \(mode auto-pilot\) with this flow.*ask the user/); assert.match(say({ mode: 'off', flow: 'W' }), /is off\. Keep it off/);
  const stop = say({ mode: 'auto-pilot', flow: 'W' }, { wasOpen: true, toStop: true }); assert.match(stop, /Ask the user\. After a yes/); assert.ok(stop.includes(off));
  assert.match(say(null), /nobody could read if people write to it now\. Look first: get_ai_configuration_bundle/); assert.match(say({ missing: true }), /this account has no such bot/);
  assert.match(aboutBots({ account: LOC, workflowId: 'W', triggers: [] }), /No trigger names a bot.*mode "off"/); assert.match(aboutBots({ account: LOC, workflowId: 'W', triggers: null }), /not known which bot/);
  const two = aboutBots({ account: LOC, workflowId: 'W', triggers: [bound(BOT), bound(OTHER)], bots: { [BOT]: { mode: 'off' }, [OTHER]: { mode: 'auto-pilot', flow: 'W' } } }); assert.match(two, /is off/); assert.ok(two.includes(`"agentId":"${OTHER}"`)); assert.ok(!two.includes(`"agentId":"${BOT}"`));
});
