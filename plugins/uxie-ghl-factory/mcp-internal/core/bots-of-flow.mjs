// Which bot does a flow name, and do people write to it now? Every tool that can open a flow, or close one, says it with sayBots(): a build, a copy,
// a publish, an edit that adds a trigger or switches one on, a save that publishes. The words stand in engine/bot-flow.mjs.
import { aboutBots, botIdsIn, holdsBotPart, isBotFlow } from '../../skills/create-ghl-workflow/engine/bot-flow.mjs';

/**
 * What to say about the bot of this flow, or '' for a workflow that is none. `flow`: its document or its spec. `isNew`: this call has just made it, or will
 * make it, so no bot can be linked to it yet. `wasOpen` and `toStop`: see aboutBots().
 */
export async function sayBots({ deps, account, workflowId, flow, triggers, isNew = false, wasOpen = false, toStop = false }) {
  if (!isBotFlow(flow, triggers)) return '';
  const nothingOfBot = !isNew && !botIdsIn(triggers).length && !holdsBotPart(flow, triggers);      // then nobody looks through the bots of the account
  return aboutBots({ account, workflowId, triggers, bots: nothingOfBot ? null : await readBots({ deps, account, triggers, linkedTo: isNew ? null : workflowId }), wasOpen, toStop });
}

const PAGE = 25, MOST_PAGES = 40, MOST_RECORDS = 10;      // a record is one request: with more bots than this, the answer names the read that shows them all
const idOf = (row) => row?.id ?? row?._id;
/** Can the bot of this row be linked to a flow? The list says the kind of a bot, and not its flow. */
const canHaveFlow = (row) => row.isObjectiveBuilderEnabled === true || row.botType === 'FLOW_BUILDER_BOT' || (row.botType === undefined && row.isObjectiveBuilderEnabled === undefined);
/**
 * {id: {name, mode, flow} | {missing: true}} for the bots that these triggers name, or null when nobody could read it. `flow`: the workflow that the
 * bot works with. The list of this account comes first: a bot of another account is "missing" here, and its record is never opened.
 * When no trigger names a bot: the bot that is linked to the flow `linkedTo`, or {} when there is none.
 */
export async function readBots({ deps, account, triggers, linkedTo = null }) {
  const wanted = botIdsIn(triggers); if (!wanted.length && (!linkedTo || !triggers)) return {};
  try {
    const gw = deps.makeGw({ loc: account, rail: 'ai', state: deps.state }), rows = new Map(); let whole = false;
    for (let page = 0, last = null; page < MOST_PAGES && !whole; page += 1) {
      const r = await gw.call('GET', `/ai-employees/employees/search?${new URLSearchParams({ locationId: account, limit: String(PAGE), ...(last ? { startAfter: last } : {}) })}`);
      const got = r?.ok ? r.json?.employees : null; if (!Array.isArray(got)) return null;
      const size = rows.size; for (const row of got) if (idOf(row)) rows.set(idOf(row), row);
      last = idOf(got.at(-1)); whole = got.length < PAGE;
      if (rows.size === size || !last || (wanted.length && wanted.every((id) => rows.has(id)))) break;
    }
    const record = async (id) => {
      const r = await gw.call('GET', `/ai-employees/employees/${encodeURIComponent(id)}`), found = r?.ok ? r.json?.employee ?? r.json : null;
      if (typeof found?.mode !== 'string') throw new Error('no record');
      return { name: found.name ?? found.employeeName ?? rows.get(id).name ?? null, mode: found.mode, flow: found.objectiveBuilderWorkflowId || null };
    };
    if (!wanted.length) {
      const some = [...rows.values()].filter(canHaveFlow);
      for (const row of some.slice(0, MOST_RECORDS)) { const bot = await record(idOf(row)); if (bot.flow === linkedTo) return { [idOf(row)]: bot }; }
      return whole && some.length <= MOST_RECORDS ? {} : null;
    }
    if (!whole && !wanted.every((id) => rows.has(id))) return null;      // not the whole list: a bot that is not in it is not known
    const bots = {};
    for (const id of wanted) bots[id] = rows.has(id) ? await record(id) : { missing: true };
    return bots;
  } catch { return null; }
}
