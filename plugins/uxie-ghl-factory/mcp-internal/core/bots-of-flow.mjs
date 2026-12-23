// Which bot does a flow name, and do people write to it now? Asked before an answer says anything about the bot (engine/bot-flow.mjs).
import { botIdsIn } from '../../skills/create-ghl-workflow/engine/bot-flow.mjs';

const PAGE = 25, MOST_PAGES = 40;
/**
 * {id: {name, mode, flow} | {missing: true}} for the bots that these triggers name, or null when nobody could read it. `flow`: the workflow that the
 * bot works with. The list of this account comes first: a bot of another account is "missing" here, and its record is never opened.
 */
export async function readBots({ deps, account, triggers }) {
  const wanted = botIdsIn(triggers); if (!wanted.length) return {};
  try {
    const gw = deps.makeGw({ loc: account, rail: 'ai', state: deps.state }), found = {}, seen = new Set(); let whole = false;
    for (let page = 0, last = null; page < MOST_PAGES && !whole; page += 1) {
      const r = await gw.call('GET', `/ai-employees/employees/search?${new URLSearchParams({ locationId: account, limit: String(PAGE), ...(last ? { startAfter: last } : {}) })}`);
      const rows = r?.ok ? r.json?.employees : null; if (!Array.isArray(rows)) return null;
      const fresh = rows.filter((row) => !seen.has(row?.id ?? row?._id)); for (const row of fresh) seen.add(row?.id ?? row?._id);
      for (const row of fresh) if (wanted.includes(row?.id ?? row?._id)) found[row.id ?? row._id] = row;
      last = rows.at(-1)?.id ?? rows.at(-1)?._id;
      whole = rows.length < PAGE; if (!fresh.length || !last || wanted.every((id) => found[id])) break;
    }
    if (!whole && !wanted.every((id) => found[id])) return null;      // not the whole list: a bot that is not in it is not known
    const bots = {};
    for (const id of wanted) {
      if (!found[id]) { bots[id] = { missing: true }; continue; }
      const r = await gw.call('GET', `/ai-employees/employees/${encodeURIComponent(id)}`), record = r?.ok ? r.json?.employee ?? r.json : null;
      if (!record || typeof record.mode !== 'string') return null;
      bots[id] = { name: record.name ?? record.employeeName ?? found[id].name ?? null, mode: record.mode, flow: record.objectiveBuilderWorkflowId || null };
    }
    return bots;
  } catch { return null; }
}
