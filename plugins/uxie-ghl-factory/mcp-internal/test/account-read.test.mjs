// bl-1588: in a folder without a client get_funnel and find_ghl_site look, change nothing, and say which account they looked at. In the folder of a client
// they do what they did before. Every request here goes to a small account that is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS, registerTools } from '../core/tools.mjs';
import { saysAccount } from '../core/account-read.mjs';
import { classifyCall } from '../core/location-binding.mjs';
import { tempDir } from './_tmp.mjs';

const MINE = 'LocMine0000000000001', OTHER = 'LocOther000000000003', NAMES = { [MINE]: 'Bakery North', [OTHER]: 'Garage South' }, FUNNEL = 'FunnelMine0000000001', AWAY = 'FunnelAway0000000001', PAGE = 'PageMine000000000001', FAR = 'PageAway000000000001';
const funnel = (id, locationId) => ({ _id: id, id, locationId, name: 'Spring sale', type: 'funnel', url: '/spring', steps: [{ id: 'S1', name: 'Start', url: '/start', pages: [PAGE] }] });
/** HighLevel as it is: an object opens by its id alone, whatever account the call names. */
function world({ allowed = null, nameStatus = 200 } = {}) {
  const calls = [], yes = (json) => ({ ok: true, status: 200, json: structuredClone(json) });
  const call = async (method, path) => {
    const p = path.split('?')[0], q = new URLSearchParams(path.split('?')[1] ?? ''); calls.push({ method, path: p });
    const one = /^\/locations\/(\w{20})$/.exec(p)?.[1]; if (one && nameStatus === 0) throw new Error('connection lost'); if (one) return nameStatus === 200 ? yes({ location: { id: one, name: NAMES[one] } }) : { ok: false, status: nameStatus, json: {} };
    if (p === '/locations/search') return yes({ hit: [{ count: 2 }], locations: Object.keys(NAMES).map((_id) => ({ _id })) });
    if (p === `/funnels/funnel/fetch/${FUNNEL}`) return yes({ data: funnel(FUNNEL, MINE) }); if (p === `/funnels/funnel/fetch/${AWAY}`) return yes({ data: funnel(AWAY, OTHER) });
    if (p === '/funnels/funnel/list') return yes({ funnels: [funnel(FUNNEL, q.get('locationId') ?? MINE)], count: 1 }); if (p === '/vibe-ai/projects') return yes({ projects: [] });
    if (p === '/funnels/builder/page/data') return yes({ sections: [{ id: 'section-1', elements: [{ id: 'heading-1', meta: 'heading', extra: { text: { value: 'Hello' } } }] }] });
    if (p === `/funnels/page/${PAGE}`) return yes({ _id: PAGE, locationId: MINE }); if (p === `/funnels/page/${FAR}`) return yes({ _id: FAR, locationId: OTHER });
    return yes({});
  };
  const makeGw = (how = {}) => ({ loc: how.loc, rail: how.rail ?? 'jwt', uid: 'U'.repeat(20), companyId: 'C1', call, callWithMeta: call, readBackUntil: async (f) => ({ hit: await f(1), attempts: 1 }) });
  return { calls, deps: { state: { allowedLocations: allowed && new Set(allowed), tokenFile: null }, makeGw, sleep: async () => {} }, writes: () => calls.filter((c) => c.method !== 'GET') };
}
/** Through the door that an agent uses: every guard of the server is on. */
const doors = (w, tools = TOOLS) => { const out = {}; registerTools({ registerTool: (name, _, run) => { out[name] = async (args) => JSON.parse((await run(args)).content[0].text); } }, w.deps, tools); return out; };
const LOOKS = { get_funnel: { locationId: MINE, funnelId: FUNNEL }, find_ghl_site: { locationId: MINE, site: 'Spring sale' } };

test('a folder without a client: both tools read, and the answer starts with the account', async () => {
  for (const [name, args] of [...Object.entries(LOOKS), ['find_ghl_site', { locationId: MINE, list: true }], ['get_funnel', { locationId: MINE, funnelId: FUNNEL, view: 'lookups' }], ['get_funnel', { locationId: MINE, funnelId: FUNNEL, view: 'page', pageId: PAGE }]]) {
    const w = world(), r = await doors(w)[name](args); assert.equal(r.ok, true, `${name} ${JSON.stringify(r).slice(0, 400)}`); assert.equal(Object.keys(r.data)[0], 'account'); assert.deepEqual(r.data.account, { id: MINE, name: 'Bakery North' }); assert.deepEqual(w.writes(), []);
  }
});

test('an object that stands in another account than the one of the call: the answer names the one that was read', async () => {
  for (const args of [{ funnelId: AWAY }, { funnelId: FUNNEL, view: 'page', pageId: FAR }]) { const r = await doors(world()).get_funnel({ locationId: MINE, ...args }); assert.equal(r.ok, true); assert.deepEqual([r.data.account.id, r.data.account.name], [OTHER, 'Garage South']); assert.match(r.data.account.attention, new RegExp(`named the account ${MINE}`)); }
});

test('a name that cannot be read: the read stands, and the answer says so', async () => {
  const r = await doors(world({ nameStatus: 403 })).get_funnel(LOOKS.get_funnel); assert.equal(r.ok, true); assert.deepEqual(r.data.account, { id: MINE, name: null, nameNotRead: 'HTTP 403' });
  const lost = await doors(world({ nameStatus: 0 })).get_funnel(LOOKS.get_funnel); assert.equal(lost.ok, true, JSON.stringify(lost).slice(0, 300)); assert.equal(lost.data.account.nameNotRead, 'no answer');
  const w = world(), no = await doors(w).find_ghl_site({ locationId: MINE }); assert.equal(no.ok, false); assert.equal('account' in (no.data ?? {}), false, 'a call that read nothing names nobody'); assert.deepEqual(w.calls, []);
});

test('the folder of a client: no word more, no request more, and another account is refused as before', async () => {
  for (const [name, args] of Object.entries(LOOKS)) {
    const w = world({ allowed: [MINE] }), r = await doors(w)[name](args); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.equal('account' in r.data, false); assert.equal(w.calls.some((c) => /^\/locations\/\w{20}$/.test(c.path)), false);
    const far = world({ allowed: [MINE] }), no = await doors(far)[name]({ ...args, locationId: OTHER }); assert.equal(no.code, 'LOCATION_FORBIDDEN'); assert.deepEqual(far.calls, []);
  }
  for (const args of [{ funnelId: AWAY }, { funnelId: FUNNEL, view: 'page', pageId: FAR }]) { const r = await doors(world({ allowed: [MINE] })).get_funnel({ locationId: MINE, ...args }); assert.equal(r.ok, false, JSON.stringify(args)); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.doesNotMatch(JSON.stringify(r), /Garage South|Spring sale/); }
});

test('only these two: every tool that writes is still refused in a folder without a client, before any request', async () => {
  const writers = TOOLS.filter((t) => classifyCall(t, {}) === 'write').map((t) => t.name); assert.ok(writers.length > 80, `${writers.length}`); for (const name of ['build_funnel_page', 'edit_funnel', 'create_funnel', 'edit_redirects']) assert.ok(writers.includes(name), name);
  for (const name of Object.keys(LOOKS)) assert.equal(classifyCall(TOOLS.find((t) => t.name === name), {}), 'read'); const other = { name: 'get_store', handler: async () => ({ ok: true }) }; assert.equal(saysAccount(other), other);
  const w = world(), all = doors(w); for (const [name, args] of [['build_funnel_page', { locationId: MINE, funnelId: FUNNEL, pageId: PAGE, stepId: 'S1', sections: [{}], confirm: true }], ['create_funnel', { locationId: MINE, kind: 'funnel', name: 'New', confirm: true }]]) { const r = await all[name](args); assert.equal(r.ok, false); assert.equal(r.code, 'LOCATION_UNBOUND', JSON.stringify(r).slice(0, 300)); } assert.deepEqual(w.calls, []);
});

test('a page goes to a file on this computer, and nothing goes to HighLevel', async () => {
  const writeTo = join(tempDir('account-read-'), 'page.json'), w = world(), r = await doors(w).get_funnel({ locationId: MINE, funnelId: FUNNEL, view: 'page', pageId: PAGE, writeTo }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.equal(existsSync(writeTo), true); assert.equal(r.data.account.name, 'Bakery North'); assert.deepEqual(w.writes(), []);
});
