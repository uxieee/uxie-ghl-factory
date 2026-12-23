// The flow of a chat bot: a workflow of the type "agent", which people enter through a trigger of the bot.
//
// HighLevel has no draft for it. In its builder the switch between draft and published is locked as soon as the entry trigger is there, its
// list leaves such rows out of the bulk change, and live (2026-12-23) change-status answered 200 two times while every read went on saying
// "published". So "make it a draft again" is no way out here. Two things decide if the bot answers: a trigger that is on, and the
// mode of the bot. A trigger that is off is no lasting brake, because the builder turns it on when somebody opens the flow. The mode is one.
export const BOT_FLOW_RULE = 'HighLevel keeps the flow of a chat bot published; it has no draft. It answers nobody while its triggers are off, or while its bot is off.';
export const NO_SECOND_BUILD = 'Do not build it again: HighLevel does not delete such a flow while its bot exists.';

/** A trigger of the conversation AI: people come in when they write to the bot. */
const ofBot = (t) => /^conv_ai_/.test(String(t?.type ?? ''));
export const isBotFlow = (flow, triggers = flow?.triggers) => flow?.workflowType === 'agent' || (Array.isArray(triggers) && triggers.some(ofBot));
/** Does the flow hold a trigger or a step of the conversation AI? `flow`: its document, or its spec. */
export const holdsBotPart = (flow, triggers) => [triggers, flow?.workflowData?.templates, flow?.graph, flow?.steps].filter(Array.isArray).flat().some((part) => /^(?:conv_ai|conversationai)_/.test(String(part?.type ?? '')));

/** `active` is what HighLevel shows; without it the `status` of the trigger decides. A row with neither is not on and not off. */
export const isOn = (t) => (typeof t?.active === 'boolean' ? t.active : t?.status === 'published');
export const isOff = (t) => (typeof t?.active === 'boolean' ? !t.active : t?.status === 'draft');

/** The rows of a trigger list as HighLevel answers it, or null when it is no list. */
export const triggerRows = (json) => [json, json?.triggers, json?.data].find(Array.isArray) ?? null;

/** The bots that the triggers name, in a condition row with the field "botId". A trigger of a spec has the row in `filters`, or names the bot in
 *  convTriggerBotId. */
export const botIdsIn = (triggers) => [...new Set((triggers ?? []).flatMap((t) => [t?.conditions, t?.filters, [{ field: 'botId', value: t?.convTriggerBotId }]].filter(Array.isArray).flat())
  .filter((c) => c?.field === 'botId' && typeof c.value === 'string' && c.value).map((c) => c.value))];

const call = (tool, args) => `${tool} ${JSON.stringify(args)}`;
const change = ({ account, workflowId, triggers, trigger }) => call('edit_workflow', { locationId: account, workflowId, ops: triggers.map((t) => ({ op: 'modifyTrigger', ...(t?.id ?? t?._id ? { triggerId: t.id ?? t._id } : { name: t?.name }), trigger })), allowFlowTriggerEdit: true, confirm: true });
/** The call that switches these triggers off. It touches this flow only, and no bot. */
export const triggersOff = ({ account, workflowId, triggers }) => change({ account, workflowId, triggers, trigger: { active: false } });

/** A bot that people write to through this flow now, or of which nobody knows it: to close the flow takes their answers away. */
const mayBeOpen = (bot, workflowId, wasOpen) => !bot || (!bot.missing && bot.mode !== 'off' && bot.flow === workflowId && wasOpen);

/**
 * In whole sentences: what the bot of this flow does now, and what may be done to it. A copy of a flow names the bot of the original, and a
 * client can have that one live. So nobody is told to switch a bot off that people write to: only a bot that belongs to this flow alone and
 * that nobody could reach before.
 * `triggers`: the triggers of the flow, or null when no read showed them.
 * `bots`: what core/bots-of-flow.mjs has read: {id: {name, mode, flow}}, {id: {missing: true}}, or null when nobody could read it. When no trigger
 * names a bot, it holds the bot that is linked to this flow, if there is one.
 * `wasOpen`: people could enter this flow before this call. `toStop`: the user asked to stop this flow. Every call that takes the answers away from
 * people stands behind a yes of the user then.
 */
export function aboutBots({ account, workflowId, triggers, bots = null, wasOpen = false, toStop = false }) {
  if (!triggers) return 'It is not known which bot the triggers name.';
  const own = `a bot with mode "off" and objectiveBuilderWorkflowId "${workflowId}"`, ids = botIdsIn(triggers), open = triggers.filter(isOn);
  const close = open.length ? triggersOff({ account, workflowId, triggers: open }) : '';
  const nameIt = (entries, id) => (entries.length ? change({ account, workflowId, triggers: entries, trigger: { convTriggerBotId: id } })
    : call('edit_workflow', { locationId: account, workflowId, ops: [{ op: 'addTrigger', trigger: { type: 'conv_ai_trigger', name: 'Chat Initiated', filters: [], convTriggerBotId: id, active: false } }], confirm: true }));
  const isOnOrOff = (bot) => (bot.mode === 'off' ? 'off' : `on (mode ${bot.mode})`);
  const alone = () => (toStop && close ? ` To close this flow only, without touching a bot: ${close}.` : '');
  if (!ids.length) {
    if (!bots) return `No trigger names a bot, and it is not known if one is linked to this flow already. Look first: ${call('get_ai_configuration_bundle', { locationId: account })} shows it as the agent whose objectiveBuilderWorkflowId is "${workflowId}". Only when there is none, make ${own}.${alone()}`;
    const [linked] = Object.entries(bots).filter(([, bot]) => bot.flow === workflowId);
    if (linked) return `No trigger names a bot, but the bot "${linked[1].name ?? 'no name'}" (${linked[0]}) is linked to this flow already, so do not make a second one. It is ${isOnOrOff(linked[1])}, and it brings nobody in before a trigger names it: ${nameIt(triggers.filter((t) => t?.type === 'conv_ai_trigger'), linked[0])}.${alone()}`;
    return `No trigger names a bot, so no bot brings people into this flow yet. Make ${own}, and keep it off until it may answer.${alone()}`;
  }
  const said = ids.map((id) => {
    const bot = bots?.[id], named = `"${bot?.name ?? 'no name'}" (${id})`, entries = triggers.filter((t) => botIdsIn([t]).includes(id));
    const another = `make ${own}, then name it in the trigger: ${nameIt(entries, '<the id of the new bot>')}`;
    if (!bot) {
      const look = `The trigger names the bot ${id}, and nobody could read if people write to it now. Look first: ${call('get_ai_configuration_bundle', { locationId: account, agentId: id })}.`;
      return toStop ? `${look} If they do, ask the user: when this flow is closed, they get no reply any more.${close ? ` After a yes: ${close}.` : ''}` : `${look} A bot that is live stays as it is, and this flow gets a bot of its own.`;
    }
    if (bot.missing) return `The trigger names the bot ${id}, and this account has no such bot, so nobody enters through it. To repair it, ${another}.`;
    if (bot.mode === 'off') return `Its bot ${named} is off. Keep it off until it may answer.`;
    const off = call('update_convai_agent', { locationId: account, agentId: id, spec: { mode: 'off' }, confirm: true });
    if (bot.flow === workflowId && !wasOpen) return `Its bot ${named} is on (mode ${bot.mode}). If it must not answer yet, this stops it: ${off}.`;
    const live = `The bot ${named} is LIVE (mode ${bot.mode})`;
    if (bot.flow === workflowId && toStop) return `${live} with this flow: people write to it now. Ask the user first, because people who write to it get no reply any more after any of these calls. After a yes: ${close ? `close this flow with ${close}. Or ` : ''}switch the whole bot off, on every channel, with ${off}. Or take it off one channel: set_agent_deployment with enabled:false.`;
    return bot.flow === workflowId ? `${live} with this flow: people write to it. Leave it as it is, and ask the user before anything else.`
      : `${live}, and it works ${bot.flow ? `with the flow ${bot.flow}` : 'without this flow'}: people write to it. Leave it as it is. This flow needs a bot of its own before people may enter it: ${another}.`;
  }).join(' ');
  return `${said}${ids.some((id) => mayBeOpen(bots?.[id], workflowId, wasOpen)) ? '' : alone()}`;
}

/** A copy of such a flow in another account. `triggers`: those of the original, or null when no read showed them. */
export const copyElsewhere = (triggers) => `${BOT_FLOW_RULE} ${!triggers ? 'It is not known if the copy names a bot.' : botIdsIn(triggers).length ? 'The copy names a bot of the source account.' : 'The copy names no bot.'} Make one in the target account before people can enter.`;

/** What a list of triggers says: how many are on, and the sentence about it. `triggers` null: no read showed them. */
export function seenTriggers(triggers) {
  if (!Array.isArray(triggers)) return { on: null, say: 'It is not known if a trigger of it is on' };
  const notOff = triggers.filter((t) => !isOff(t)); const named = (t) => `"${t?.name ?? t?.type}" (${t?.id ?? t?._id ?? 'no id'})`;
  if (!notOff.length) return { on: 0, say: triggers.length === 0 ? 'It has no trigger, so nobody enters it' : `Its trigger${triggers.length > 1 ? 's are' : ' is'} off, so nobody enters it` };
  const on = notOff.filter(isOn);
  if (!on.length) return { on: null, say: `It is not known if a trigger of it is on: ${notOff.map(named).join(', ')} does not say it` };
  return { on: on.length, say: `Its trigger${on.length > 1 ? 's' : ''} ${on.map(named).join(', ')} ${on.length > 1 ? 'are' : 'is'} on, so ${on.some(ofBot) ? 'people who write to its bot can enter it' : `${on.length > 1 ? 'they' : 'it'} can start this flow`}` };
}

/** For the preview of a save of such a flow that is a draft now; null for every other workflow. */
export function botFlowSave({ flow, triggers }) {
  if (!isBotFlow(flow, triggers) || flow.status === 'published') return null;
  const { say } = seenTriggers(triggers);
  return `This is the flow of a chat bot. This save publishes it, because HighLevel has no draft for it. ${say}.`;
}

/** The preview of a build. Nobody has seen yet that a trigger which is sent as "off" stays off on a published flow, so it is no promise. */
export const BOT_FLOW_PREVIEW = `${BOT_FLOW_RULE} build_workflow sends the triggers as off. After its last write it reads them and says what it sees: that is a read, not a promise. `
  + 'So make its bot with mode "off", and keep it off until it may answer. HighLevel does not delete such a flow while its bot exists.';

const publishedAs = { published: 'This is the flow of a chat bot, so HighLevel published it.', draft: 'This is the flow of a chat bot. It reads "draft" now, and the next save publishes it.' };
/**
 * A flow that was built, as the reads after the last write show it. `status`: null when no read showed it. `about`: what sayBots() says of its bot.
 * Returns {status, triggersOn, note}. With a trigger that is on (triggersOn 1 or more), or when that is not known (null), also
 * `wrong`, what is the matter, and `next`, what to do.
 */
export function builtBotFlow({ account, id, status, triggers, about = aboutBots({ account, workflowId: id, triggers }) }) {
  const { on, say } = seenTriggers(triggers);
  const is = publishedAs[status] ?? 'This is the flow of a chat bot, and HighLevel publishes such a flow.';
  if (on === 0) return { status, triggersOn: 0, note: `${is} ${say}. It starts when you call publish_workflow, or when somebody opens it in the builder. ${about}` };
  const off = on ? `Do this now, it switches off what is on: ${triggersOff({ account, workflowId: id, triggers: triggers.filter(isOn) })}.` : `Look first: ${call('export_workflow', { locationId: account, workflowId: id })}.`;
  return { status, triggersOn: on, note: BOT_FLOW_RULE, wrong: `${is} ${say}.`, next: `${off} ${about} ${NO_SECOND_BUILD} Go on with edit_workflow.` };
}

/** What a build says when HighLevel refused a trigger of such a flow. A new trigger on a published workflow is on at once, unless it is sent as off. */
export const ADD_IT_OFF = 'Add it with edit_workflow (addTrigger) and "active": false in the trigger: this flow is published, so a new trigger would be on at once.';
