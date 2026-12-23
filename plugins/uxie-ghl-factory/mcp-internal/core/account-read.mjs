// A folder without a client (bl-1588). There the server may look and may write nothing, and the login reaches every sub-account of the agency. So the answer
// of these two tools starts with the account that they read: a wrong id in the call must not look like the site of this client.
//
// In a folder that is bound to a client nothing of this runs: there core/location-binding.mjs and core/foreign-accounts.mjs refuse each other account.
import { ownersIn } from './foreign-accounts.mjs';

/** Only these two, both cleared by reading each of their routes (see classifyCall in location-binding.mjs). */
const LOOKS = new Set(['get_funnel', 'find_ghl_site']);
const enc = encodeURIComponent;

/** What HighLevel says about one account: its id and its name. */
async function named(gw, id) {
  let r; try { r = await gw.call('GET', `/locations/${enc(id)}`); } catch { r = null; }
  const name = r?.ok ? r.json?.location?.name ?? r.json?.name ?? null : null;
  return { id, name, ...(name ? {} : { nameNotRead: r ? `HTTP ${r.status}` : 'no answer' }) };
}

/** The tool as it is, and on a server without a client with `account` as the first thing of its answer. */
export function saysAccount(tool) {
  if (!LOOKS.has(tool.name)) return tool;
  const handler = async (args, deps) => {
    if (!deps?.state || deps.state.allowedLocations !== null) return tool.handler(args, deps);
    const seen = new Set();
    const makeGw = (how) => { const gw = deps.makeGw(how); return new Proxy(gw, { get: (target, key) => { const own = Reflect.get(target, key, target); return key !== 'call' ? (typeof own === 'function' ? own.bind(target) : own)
      : async (...sent) => { const r = await target.call(...sent); if (r?.ok) for (const id of ownersIn(r.json)) seen.add(id); return r; }; } }); };
    const result = await tool.handler(args, { ...deps, makeGw });
    if (result?.ok !== true) return result;
    const gw = deps.makeGw({ loc: args.locationId, state: deps.state });
    // The content of a page does not say whose it is. Its record does.
    if (!seen.size && args.pageId) { try { const r = await gw.call('GET', `/funnels/page/${enc(args.pageId)}`); if (r?.ok) for (const id of ownersIn(r.json)) seen.add(id); } catch { /* then the account of the call is named */ } }
    const others = [...seen].filter((id) => id !== args.locationId), isOther = others.length > 0;
    const account = { ...await named(gw, isOther ? others[0] : args.locationId), ...(isOther ? { attention: `The call named the account ${args.locationId}, and what was read stands in ${others.length === 1 ? 'this other one' : `${others.length} other ones: ${others.slice(0, 5).join(', ')}`}. Check the ids before you go on.` } : {}) };
    return { ...result, data: { account, ...result.data } };
  };
  return { ...tool, handler: Object.assign(handler, { inner: tool.handler }) };   // inner: a test reads the text of the tool itself
}
