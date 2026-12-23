// The flow of a chat bot has no draft at HighLevel. One place knows what such a flow is, if a trigger of it is on, and how to stop its bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOT_FLOW_RULE, botIdsIn, botOff, isBotFlow, isOff, isOn } from './bot-flow.mjs';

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

test('the way to stop it is the mode of the bot: with the id from the trigger, or with the read that finds the bot', () => {
  assert.deepEqual(botIdsIn([bound(BOT), bound(BOT), bound(OTHER), { conditions: [{ field: 'botId', value: '' }] }, {}]), [BOT, OTHER]);
  const one = botOff({ account: LOC, workflowId: 'W', triggers: [bound(BOT)] });
  assert.ok(one.includes(`update_convai_agent {"locationId":"${LOC}","agentId":"${BOT}","spec":{"mode":"off"},"confirm":true}`), one);
  assert.match(botOff({ account: LOC, workflowId: 'W', triggers: [bound(BOT), bound(OTHER)] }), new RegExp(`the same for agentId ${OTHER}`));
  const none = botOff({ account: LOC, workflowId: 'W', triggers: [] });
  assert.match(none, /no trigger names one yet/); assert.match(botOff({ account: LOC, workflowId: 'W', triggers: null }), /^switch off the agent whose objectiveBuilderWorkflowId is "W"/); assert.match(none, /objectiveBuilderWorkflowId is "W"/); assert.match(none, /get_ai_configuration_bundle \{/); assert.match(none, /"mode":"off"/);
  assert.match(BOT_FLOW_RULE, /it has no draft/);
});
