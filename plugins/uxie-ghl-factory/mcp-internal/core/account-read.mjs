// A folder without a client (bl-1588). There the server may look and may write nothing, and the login reaches every sub-account of the agency. HighLevel opens an
// object by its id alone, whatever account the call names. So the answer of these two tools starts with the account that was read, and that account is never taken
// from the call: a wrong id must not look like the site of this client.
//
//   get_funnel      The record of the funnel says whose it is, and the record of the page. Both are read before the view: five views (security, events,
//                   cookie-consent, share, step-products) answer without a word about the account. An old account id inside a page or a step says nothing.
//   find_ghl_site   Asks for the lists of one account, by its id. A record or a row that says another account itself stops the answer.
//
// Another account, or one that nobody can read: nothing of the object is shown. No answer names the other account.
// In a folder that is bound to a client nothing of this runs: there core/location-binding.mjs and core/foreign-accounts.mjs refuse each other account, for
// every tool. For these five views foreign-accounts.mjs reads the same record first, once, when nobody knows yet whose the funnel is (OWNER_FIRST, bl-1605).
import { CODES, fail, fromHttp } from './errors.mjs';
import { accountsOfRecord, provenBy } from './foreign-accounts.mjs';

const enc = encodeURIComponent;
/** Only these two, both cleared by reading each of their routes (see classifyCall in location-binding.mjs): the records that say whose the object of a call is. */
const RECORDS = {
  get_funnel: ({ locationId, funnelId, pageId }) => [['funnel', 'funnelId', `/funnels/funnel/fetch/${enc(funnelId)}?locationId=${enc(locationId)}`], ...(pageId ? [['page', 'pageId', `/funnels/page/${enc(pageId)}?locationId=${enc(locationId)}`]] : [])],
  find_ghl_site: () => [],
};
const FIND = 'find_ghl_site with list:true shows what an account holds.';
const isOther = (what) => fail(CODES.LOCATION_FORBIDDEN, `${what} stands in another account than the one that locationId names. Nothing of it is shown.`, `Send the locationId of the account that it stands in, or the right id. ${FIND}`);
const notKnown = (what, key, r, owners) => {
  const known = r?.ok === false ? fromHttp(r.status, r.json) : null;
  return fail(known?.code ?? CODES.VERIFY_UNCLEAR, `The account of this ${what} is not known: ${r ? (r.ok ? `its record names ${owners ? 'more than one' : 'none'}` : `its record answers HTTP ${r.status}`) : 'its record gave no answer'}. So nothing of it is shown.`,
    [401, 403, 429].includes(r?.status) || r?.status >= 500 || !r ? known?.remediation ?? 'Send the same call again in a minute.' : `Check ${key} and locationId. ${FIND}`);
};

/** What HighLevel says about one account: its id and its name. */
async function named(gw, id) {
  let r; try { r = await gw.call('GET', `/locations/${enc(id)}`); } catch { r = null; }
  const name = r?.ok ? r.json?.location?.name ?? r.json?.name ?? null : null;
  return { id, name, ...(name ? {} : { nameNotRead: r ? `HTTP ${r.status}` : 'no answer' }) };
}

/** The tool as it is, and on a server without a client with `account` as the first thing of its answer. guard: turns what a login throws into an answer. */
export function saysAccount(tool, guard) {
  const recordsOf = RECORDS[tool.name]; if (!recordsOf) return tool;
  const handler = (args, deps) => (!deps?.state || deps.state.allowedLocations !== null ? tool.handler(args, deps) : guard(async () => {
    const gw = deps.makeGw({ loc: args.locationId, state: deps.state });
    for (const [what, key, path] of recordsOf(args)) {
      let r; try { r = await gw.call('GET', path); } catch (error) { if (error?.code) throw error; }
      const owners = r?.ok ? accountsOfRecord(r.json) : [];
      if (owners.length !== 1) return notKnown(what, key, r, owners.length);
      if (owners[0] !== args.locationId) return isOther(`The ${what} of this call (${key})`);
    }
    const seen = new Set();
    const makeGw = (how) => { const one = deps.makeGw(how); return new Proxy(one, { get: (target, key) => { const own = Reflect.get(target, key, target); return key !== 'call' ? (typeof own === 'function' ? own.bind(target) : own)
      : async (...sent) => { const r = await target.call(...sent); if (r?.ok) for (const id of provenBy(r.json)) seen.add(id); return r; }; } }); };
    const result = await tool.handler(args, recordsOf(args).length ? deps : { ...deps, makeGw });
    if ([...seen].some((id) => id !== args.locationId)) return isOther('A part of this answer');
    return result?.ok === true ? { ...result, data: { account: await named(gw, args.locationId), ...result.data } } : result;
  }, args));
  return { ...tool, handler: Object.assign(handler, { inner: tool.handler }) };   // inner: a test reads the text of the tool itself
}
