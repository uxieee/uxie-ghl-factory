// The flow of a chat bot: a workflow of the type "agent", which people enter through a trigger of the bot.
//
// HighLevel has no draft for it. In its builder the switch between draft and published is locked as soon as the entry trigger is there, its
// list leaves such rows out of the bulk change, and live (2026-12-23) change-status answered 200 two times while every read went on saying
// "published". So "make it a draft again" is no way out here. Two things decide if the bot answers: a trigger that is on, and the
// mode of the bot. A trigger that is off is no lasting brake, because the builder turns it on when somebody opens the flow. The mode is one.
export const BOT_FLOW_RULE = 'HighLevel keeps the flow of a chat bot published; it has no draft. It answers nobody while its triggers are off, or while its bot is off.';
export const NO_SECOND_BUILD = 'Do not build it again: HighLevel does not delete such a flow while its bot exists.';

export const isBotFlow = (flow, triggers = flow?.triggers) => flow?.workflowType === 'agent' || (Array.isArray(triggers) && triggers.some((t) => /^conv_ai_/.test(String(t?.type ?? ''))));

/** `active` is what HighLevel shows; without it the `status` of the trigger decides. A row with neither is not on and not off. */
export const isOn = (t) => (typeof t?.active === 'boolean' ? t.active : t?.status === 'published');
export const isOff = (t) => (typeof t?.active === 'boolean' ? !t.active : t?.status === 'draft');

/** The rows of a trigger list as HighLevel answers it, or null when it is no list. */
export const triggerRows = (json) => [json, json?.triggers, json?.data].find(Array.isArray) ?? null;

/** The bots that the triggers name, in a condition row with the field "botId". */
export const botIdsIn = (triggers) => [...new Set((triggers ?? []).flatMap((t) => (Array.isArray(t?.conditions) ? t.conditions : []))
  .filter((c) => c?.field === 'botId' && typeof c.value === 'string' && c.value).map((c) => c.value))];

const call = (tool, args) => `${tool} ${JSON.stringify(args)}`;
/** In words, to stand after a colon: how to switch the bot of this flow off. `triggers`: its triggers, or null when nobody has read them. */
export function botOff({ account, workflowId, triggers }) {
  const [first, ...others] = botIdsIn(triggers);
  const off = (agentId) => call('update_convai_agent', { locationId: account, agentId, spec: { mode: 'off' }, confirm: true });
  if (first) return `${off(first)}${others.length ? `, and the same for agentId ${others.join(', ')}` : ''}`;
  const find = `the agent whose objectiveBuilderWorkflowId is "${workflowId}" in ${call('get_ai_configuration_bundle', { locationId: account })}`;
  return triggers ? `make the bot with mode "off", because no trigger names one yet. If there is one already, it is ${find}: ${off('<its id>')}` : `switch off ${find}: ${off('<its id>')}`;
}

/** What a list of triggers says: how many are on, and the sentence about it. `triggers` null: no read showed them. */
export function seenTriggers(triggers) {
  if (!Array.isArray(triggers)) return { on: null, say: 'It is not known if a trigger of it is on' };
  const notOff = triggers.filter((t) => !isOff(t)); const named = (t) => `"${t?.name ?? t?.type}" (${t?.id ?? t?._id ?? 'no id'})`;
  if (!notOff.length) return { on: 0, say: triggers.length === 0 ? 'It has no trigger, so nobody enters it' : `Its trigger${triggers.length > 1 ? 's are' : ' is'} off, so nobody enters it` };
  const on = notOff.filter(isOn);
  if (!on.length) return { on: null, say: `It is not known if a trigger of it is on: ${notOff.map(named).join(', ')} does not say it` };
  return { on: on.length, say: `Its trigger${on.length > 1 ? 's' : ''} ${on.map(named).join(', ')} ${on.length > 1 ? 'are' : 'is'} on, so people who write to its bot can enter it` };
}

/** For the preview of a save of such a flow that is a draft now; null for every other workflow. */
export function botFlowSave({ account, flow, triggers }) {
  if (!isBotFlow(flow, triggers) || flow.status === 'published') return null;
  const { on, say } = seenTriggers(triggers);
  return `This is the flow of a chat bot. This save publishes it, because HighLevel has no draft for it. ${say}.${on === 0 ? '' : ` To keep the bot quiet, first: ${botOff({ account, workflowId: flow.id ?? flow._id, triggers })}.`}`;
}

/** The preview of a build. Nobody has seen yet that a trigger which is sent as "off" stays off on a published flow, so it is no promise. */
export const BOT_FLOW_PREVIEW = `${BOT_FLOW_RULE} build_workflow sends the triggers as off. After its last write it reads them and says what it sees: that is a read, not a promise. `
  + 'So keep the bot in mode "off" until it may answer. HighLevel does not delete such a flow while its bot exists.';

const publishedAs = { published: 'This is the flow of a chat bot, so HighLevel published it.', draft: 'This is the flow of a chat bot. It reads "draft" now, and the next save publishes it.' };
/**
 * A flow that was built, as the reads after the last write show it. `status`: null when no read showed it.
 * Returns {status, triggersOn, note}. With a trigger that is on (triggersOn 1 or more), or when that is not known (null), also
 * `wrong`, what is the matter, and `next`, what to do.
 */
export function builtBotFlow({ account, id, status, triggers }) {
  const { on, say } = seenTriggers(triggers); const off = botOff({ account, workflowId: id, triggers });
  const is = publishedAs[status] ?? 'This is the flow of a chat bot, and HighLevel publishes such a flow.';
  if (on === 0) return { status, triggersOn: 0, note: `${is} ${say}. It starts when you call publish_workflow, or when somebody opens it in the builder. To keep the bot quiet: ${off}.` };
  return { status, triggersOn: on, note: BOT_FLOW_RULE, wrong: `${is} ${say}.`,
    next: `${on ? 'Do this now' : `Look first: ${call('export_workflow', { locationId: account, workflowId: id })}. If a trigger is on`}: ${off}. ${NO_SECOND_BUILD} Go on with edit_workflow.` };
}
