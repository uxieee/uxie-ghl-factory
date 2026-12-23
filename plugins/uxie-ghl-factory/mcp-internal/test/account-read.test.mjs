// bl-1588: in a folder without a client get_funnel and find_ghl_site look, change nothing, and say which account they looked at. In the folder of a client
// they do what they did before. Every request here goes to a small account that is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS, registerTools, isCataloguedRead } from '../core/tools.mjs';
import { saysAccount } from '../core/account-read.mjs';
import { classifyCall } from '../core/location-binding.mjs';
import { tempDir } from './_tmp.mjs';

const MINE = 'LocMine0000000000001', OTHER = 'LocOther000000000003', NAMES = { [MINE]: 'Bakery North', [OTHER]: 'Garage South' }, FUNNEL = 'FunnelMine0000000001', AWAY = 'FunnelAway0000000001', PAGE = 'PageMine000000000001', FAR = 'PageAway000000000001';
/** A step and a page can hold the id of an account that the funnel was copied from. That says nothing about the funnel. */
const funnel = (id, locationId, old = OTHER) => ({ _id: id, id, locationId, name: 'Spring sale', type: 'funnel', url: '/spring', steps: [{ id: 'S1', name: 'Start', url: '/start', ...(old ? { locationId: old } : {}), pages: [PAGE] }] });
/** What each of these routes says: words of the funnel, and none about its account. */
const WORDS = 'the words of this funnel', SILENT = { '/funnels/funnel/headers': { securityHeaders: [{ name: WORDS }] }, '/funnels/event': { events: [{ _id: 'e1', provider: WORDS }] }, '/funnels/funnel/cookie-consent': { message: WORDS }, '/funnels/order-form/products/': { products: [{ _id: 'p1', name: WORDS }] } };
/** HighLevel as it is: an object opens by its id alone, whatever account the call names. */
function world({ allowed = null, nameStatus = 200, record = null, old = allowed ? null : OTHER, says = () => undefined } = {}) {
  const calls = [], rails = [], yes = (json) => ({ ok: true, status: 200, json: structuredClone(json) });
  const call = async (method, path) => {
    const p = path.split('?')[0], q = new URLSearchParams(path.split('?')[1] ?? ''); calls.push({ method, path: p }); const own = says(method, path); if (own) return own;
    const one = /^\/locations\/(\w{20})$/.exec(p)?.[1]; if (one && nameStatus === 0) throw new Error('connection lost'); if (one) return nameStatus === 200 ? yes({ location: { id: one, name: NAMES[one] } }) : { ok: false, status: nameStatus, json: {} };
    if (p === '/locations/search') return yes({ hit: [{ count: 2 }], locations: Object.keys(NAMES).map((_id) => ({ _id })) });
    if (record && (/^\/funnels\/funnel\/fetch\//.test(p) || /^\/funnels\/page\/\w{18,}/.test(p))) { const r = record(p); if (r === 'lost') throw new TypeError('fetch failed'); if (r) return r; }
    if (SILENT[p]) return yes(SILENT[p]); if (p.startsWith('/funnels/builder/funnel-share-details/')) return yes({ data: { shareId: 'share-1', funnelName: WORDS } });
    if (p === `/funnels/funnel/fetch/${FUNNEL}`) return yes({ data: funnel(FUNNEL, MINE, old) }); if (p === `/funnels/funnel/fetch/${AWAY}`) return yes({ data: funnel(AWAY, OTHER) });
    if (p === '/funnels/funnel/list') return yes({ funnels: [funnel(FUNNEL, q.get('locationId') ?? MINE, old)], count: 1 }); if (p === '/funnels/lookup/domain-and-path') return yes({ data: { _id: 'L1', type: 'step', typeId: 'S1', funnelId: q.get('path') === '/far' ? AWAY : FUNNEL, domain: q.get('domain'), path: q.get('path') } }); if (p === '/vibe-ai/projects') return yes({ projects: [] });
    if (p === '/funnels/builder/page/data') return yes({ sections: [{ id: 'section-1', locationId: OTHER, elements: [{ id: 'heading-1', meta: 'heading', extra: { text: { value: 'Hello' } } }] }] });
    if (p === `/funnels/page/${PAGE}`) return yes({ _id: PAGE, locationId: MINE }); if (p === `/funnels/page/${FAR}`) return yes({ _id: FAR, locationId: OTHER });
    return yes({});
  };
  const makeGw = (how = {}) => ({ loc: how.loc, rail: how.rail ?? 'jwt', uid: 'U'.repeat(20), companyId: 'C1', call: (...a) => { rails.push(`${how.rail ?? 'jwt'} ${a[1].split('?')[0]}`); return call(...a); }, callWithMeta: call, readBackUntil: async (f) => ({ hit: await f(1), attempts: 1 }) });
  return { calls, rails, deps: { state: { allowedLocations: allowed && new Set(allowed), tokenFile: null }, makeGw, sleep: async () => {} }, writes: () => calls.filter((c) => c.method !== 'GET') };
}
/** Through the door that an agent uses: every guard of the server is on. */
const doors = (w, tools = TOOLS) => { const out = {}; registerTools({ registerTool: (name, _, run) => { out[name] = async (args) => JSON.parse((await run(args)).content[0].text); } }, w.deps, tools); return out; };
const LOOKS = { get_funnel: { locationId: MINE, funnelId: FUNNEL }, find_ghl_site: { locationId: MINE, site: 'Spring sale' } };

test('a folder without a client: both tools read, and the answer starts with the account', async () => {
  for (const [name, args] of [...Object.entries(LOOKS), ['find_ghl_site', { locationId: MINE, list: true }], ['get_funnel', { locationId: MINE, funnelId: FUNNEL, view: 'lookups' }], ['get_funnel', { locationId: MINE, funnelId: FUNNEL, view: 'page', pageId: PAGE }]]) {
    const w = world(), r = await doors(w)[name](args); assert.equal(r.ok, true, `${name} ${JSON.stringify(r).slice(0, 400)}`); assert.equal(Object.keys(r.data)[0], 'account'); assert.deepEqual(r.data.account, { id: MINE, name: 'Bakery North' }); assert.deepEqual(w.writes(), []);
  }
});

const VIEWS = { security: {}, events: {}, 'cookie-consent': {}, share: {}, 'step-products': { stepId: 'S1' } }, words = (r) => JSON.stringify(r);
const no = (status) => ({ ok: false, status, json: { message: 'no' } });
for (const [view, more] of Object.entries(VIEWS)) test(`view ${view} says nothing about the account: the record of the funnel is read, and only an own funnel is shown`, async () => {
  const ask = async (o, args = {}) => { const w = world(o), r = await doors(w).get_funnel({ locationId: MINE, funnelId: FUNNEL, view, ...more, ...args }); return { w, r }; };
  const own = await ask({}); assert.equal(own.r.ok, true, words(own.r).slice(0, 300)); assert.deepEqual(own.r.data.account, { id: MINE, name: 'Bakery North' }); assert.ok(words(own.r).includes(WORDS), 'the view is there');
  const away = await ask({}, { funnelId: AWAY }); assert.equal(away.r.ok, false); assert.equal(away.r.code, 'LOCATION_FORBIDDEN'); assert.match(away.r.detail, /funnel of this call \(funnelId\) stands in another account/); assert.doesNotMatch(words(away.r), new RegExp(`${WORDS}|${OTHER}|Garage South|Bakery North`)); assert.equal(away.w.calls.length, 1, 'the view is not even asked for');
  for (const [what, record, why, code] of [['no answer', () => 'lost', /gave no answer/, 'VERIFY_UNCLEAR'], ['HTTP 500', () => no(500), /answers HTTP 500/], ['HTTP 403', () => no(403), /answers HTTP 403/, 'ACCESS_DENIED'], ['HTTP 404', () => no(404), /answers HTTP 404/], ['no account in it', () => ({ ok: true, status: 200, json: { data: { _id: FUNNEL, name: 'x', steps: [{ id: 'S1', locationId: MINE }] } } }), /names none/, 'VERIFY_UNCLEAR'], ['two accounts in it', () => ({ ok: true, status: 200, json: { data: { _id: FUNNEL, locationId: MINE, altId: OTHER, altType: 'location' } } }), /names none|names more/, 'VERIFY_UNCLEAR']]) {
    const { w, r } = await ask({ record }); assert.equal(r.ok, false, what); if (code) assert.equal(r.code, code, what); assert.match(r.detail, /^The account of this funnel is not known/, what); assert.match(r.detail, why, what); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|Bakery North`), what); assert.equal(w.calls.length, 1, what);
  }
});

test('a page is judged by its own record too: a page of another account is not shown, and no file is written', async () => {
  for (const view of ['page', 'versions']) { const away = world(), r = await doors(away).get_funnel({ locationId: MINE, funnelId: FUNNEL, view, pageId: FAR, ...(view === 'page' ? { writeTo: join(tempDir('account-read-'), 'far.json') } : {}) }); assert.equal(r.code, 'LOCATION_FORBIDDEN', words(r)); assert.match(r.detail, /page of this call \(pageId\)/); assert.doesNotMatch(words(r), /Hello|LocOther/); assert.equal(away.calls.some((c) => /page\/data|get-versions/.test(c.path)), false); }
  const blind = await doors(world({ record: (p) => (p.startsWith('/funnels/page/') ? no(500) : null) })).get_funnel({ locationId: MINE, funnelId: FUNNEL, view: 'page', pageId: PAGE }); assert.equal(blind.ok, false); assert.match(blind.detail, /^The account of this page is not known/);
});

test('find_ghl_site: a row of another account stops the answer', async () => {
  const w = world(), call = w.deps.makeGw; w.deps.makeGw = (how) => { const gw = call(how); return { ...gw, call: async (method, path) => (path.startsWith('/funnels/funnel/list') ? { ok: true, status: 200, json: { funnels: [funnel(FUNNEL, MINE), funnel(AWAY, OTHER)], count: 2 } } : gw.call(method, path)) }; };
  for (const args of [{ list: true }, { site: 'Spring sale' }]) { const r = await doors(w).find_ghl_site({ locationId: MINE, ...args }); assert.equal(r.code, 'LOCATION_FORBIDDEN', words(r)); assert.doesNotMatch(words(r), /Spring sale|LocOther/); }
  const route = (path) => doors(world()).find_ghl_site({ locationId: MINE, route: { domain: 'www.example.com', path } }), own = await route('/start'), far = await route('/far'); assert.equal(own.ok, true, 'an old account id in a step says nothing about the funnel'); assert.deepEqual(own.data.account, { id: MINE, name: 'Bakery North' }); assert.equal(own.data.owner.funnel, 'Spring sale'); assert.equal(far.code, 'LOCATION_FORBIDDEN'); assert.doesNotMatch(words(far), /Spring sale|LocOther/);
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

// bl-1605: the same five answers in the folder of a client. The first look at a funnel reads its record, once, through every door.
const RECORD = (id) => `GET /funnels/funnel/fetch/${id}`, asked = (w) => w.calls.filter((c) => !c.path.startsWith('/locations/')).map((c) => `${c.method} ${c.path}`);
const ROUTES = { security: (f) => `/funnels/funnel/headers?locationId=${MINE}&funnelId=${f}`, events: (f) => `/funnels/event?funnelId=${f}&locationId=${MINE}`, 'cookie-consent': (f) => `/funnels/funnel/cookie-consent?funnelId=${f}`, share: (f) => `/funnels/builder/funnel-share-details/${f}`, 'step-products': (f) => `/funnels/order-form/products/?locationId=${MINE}&funnel=${f}&step=S1` };
for (const [view, more] of Object.entries(VIEWS)) test(`the folder of a client, view ${view}: a funnel that nobody knows yet is asked whose it is, once, before the view`, async () => {
  const get = (tools, funnelId) => tools.get_funnel({ locationId: MINE, funnelId, view, ...more }), raw = (tools, funnelId) => tools.raw_request({ locationId: MINE, method: 'GET', path: ROUTES[view](funnelId) });
  for (const door of [get, raw]) {
    const w = world({ allowed: [MINE] }), tools = doors(w), away = await door(tools, AWAY); assert.equal(away.ok, false, words(away).slice(0, 300)); assert.equal(away.code, 'LOCATION_FORBIDDEN'); assert.match(away.detail, /belongs to another account/); assert.doesNotMatch(words(away), new RegExp(`${WORDS}|${OTHER}|Garage South|share-1`)); assert.deepEqual(asked(w), [RECORD(AWAY)], 'the view is not even asked for');
    const again = await door(tools, AWAY); assert.equal(again.code, 'LOCATION_FORBIDDEN'); assert.deepEqual([...new Set(asked(w))], [RECORD(AWAY)], 'known now: the view is not asked for'); assert.equal(asked(w).length, view === 'share' ? 2 : 1, 'share ends with the id of the funnel: its record is asked again, because a funnel can move');
    w.calls.length = 0; const own = await door(tools, FUNNEL); assert.equal(own.ok, true, words(own).slice(0, 300)); assert.ok(words(own).includes(WORDS)); assert.equal('account' in own.data, false); assert.equal(asked(w).length, 2); assert.equal(asked(w)[0], RECORD(FUNNEL));
    w.calls.length = 0; assert.equal((await door(tools, FUNNEL)).ok, true); assert.equal(asked(w).length, 1, 'the second look reads no record');
    const copied = await door(doors(world({ allowed: [MINE], old: OTHER })), FUNNEL); assert.equal(copied.ok, true, `an old account id in a step says nothing about the funnel: ${words(copied).slice(0, 300)}`);
  }
  for (const [what, record] of [['no answer', () => 'lost'], ['HTTP 500', () => no(500)], ['HTTP 403', () => no(403)], ['HTTP 404', () => no(404)], ['no account in it', () => ({ ok: true, status: 200, json: { data: { _id: FUNNEL, name: 'x', steps: [{ id: 'S1', locationId: MINE }] } } })], ['two accounts in it', () => ({ ok: true, status: 200, json: { data: { _id: FUNNEL, locationId: MINE, altId: OTHER, altType: 'location' } } })]]) {
    const w = world({ allowed: [MINE], record }), r = await get(doors(w), FUNNEL); assert.equal(r.ok, false, what); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`), what); assert.deepEqual([...new Set(asked(w))], [RECORD(FUNNEL)], what);
    if (/account/.test(what)) assert.match(r.detail, /nobody can say whose funnel this is/, what);
  }
});
test('the folder of a client: the numbers and the orders of a foreign funnel are not shown through raw_request either', async () => {
  for (const path of [`/stats/?funnelId=${AWAY}&locationId=${MINE}`, `/stats/count?funnelId=${AWAY}&locationId=${MINE}&eventType=sale`, `/funnels/order?locationId=${MINE}&funnelId=${AWAY}`]) { const w = world({ allowed: [MINE] }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path }); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.deepEqual(asked(w), [RECORD(AWAY)], path); }
});

const CATALOGUE = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints.filter((e, i, all) => all.findIndex((x) => x.method === e.method && x.path === e.path) === i), fill = (path, id) => path.split('?')[0].replace(/\{locationId\}/g, MINE).replace(/\{[^}]+\}/g, id);
const hostOf = (e) => (e.url?.startsWith('https://services.') ? 'ai' : 'workflow');

// A POST that reads chooses with its body what it shows, and its answer often names no account: the numbers of a bot, the logs of an agent.
const POSTS = CATALOGUE.filter((e) => e.method !== 'GET' && isCataloguedRead(e.method, e.path)), BOT = 'f0'.repeat(12), MINE_TOO = 'a0'.repeat(12), names = (id) => ({ 'in a list': { employeeIds: [id] }, alone: { agentId: id }, 'in a filter': { filters: [{ field: 'agentId', operator: 'eq', value: [id] }] }, 'deep in a filter': { filters: { any: [{ agentId: id }] } } });
test('the catalogue holds POSTs that read, and the numbers of the bots are one of them', () => { assert.ok(POSTS.length >= 20, `${POSTS.length}`); assert.ok(POSTS.some((e) => e.path.endsWith('/fetch-dashboard-data'))); });
for (const e of POSTS) test(`the folder of a client, ${e.method} ${e.path}: an object in the body that nobody knows is not asked for`, async () => {
  const path = fill(e.path, 'abc'), rows = (id, account) => (method, p) => (method === 'GET' && p.startsWith('/things/search') ? { ok: true, status: 200, json: { things: [{ id, locationId: account }] } } : method === e.method && p === path ? { ok: true, status: 200, json: { total: 7, words: WORDS } } : undefined);
  const ask = (tools, body, more) => tools.raw_request({ locationId: MINE, method: e.method, path, host: hostOf(e), body, confirm: true, ...more }), went = (w) => w.calls.filter((c) => c.method === e.method).length;
  for (const [where, body] of Object.entries(names(BOT))) {
    const w = world({ allowed: [MINE], says: rows(BOT, OTHER) }), tools = doors(w), r = await ask(tools, body); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${where}: ${words(r).slice(0, 300)}`); assert.match(r.detail, /nobody can say whose object/, where); assert.match(r.remediation, /ownerUnknown:"checked"/, where); assert.doesNotMatch(words(r), new RegExp(WORDS)); assert.equal(went(w), 0, where);
    assert.equal((await ask(tools, body, { ownerUnknown: 'checked' })).ok, true, `${where}: the way that it names`); assert.equal(went(w), 1);
    await tools.raw_request({ locationId: MINE, method: 'GET', path: `/things/search?locationId=${MINE}` }); const known = await ask(tools, body, { ownerUnknown: 'checked' }); assert.equal(known.code, 'LOCATION_FORBIDDEN', `${where}: known as foreign now`); assert.equal(went(w), 1, where);
  }
  for (const [where, body] of Object.entries(names(MINE_TOO))) { const w = world({ allowed: [MINE], says: rows(MINE_TOO, MINE) }), tools = doors(w); await tools.raw_request({ locationId: MINE, method: 'GET', path: `/things/search?locationId=${MINE}` }); const r = await ask(tools, { locationId: MINE, ...body }); assert.equal(r.ok, true, `${where}: ${words(r).slice(0, 300)}`); assert.equal(went(w), 1, where); }
  const inPath = fill(e.path, '0b'.repeat(12)), one = world({ allowed: [MINE], says: (m, p) => (p === inPath && m === e.method ? { ok: true, status: 200, json: { total: 1 } } : undefined) }), shown = await doors(one).raw_request({ locationId: MINE, method: e.method, path: inPath, host: hostOf(e), body: { locationId: MINE, page: 1 }, confirm: true }); assert.equal(shown.ok, true, `its path is judged as the path of a read: ${words(shown).slice(0, 200)}`); assert.deepEqual(asked(one), [`${e.method} ${inPath}`]);
  const free = world({ allowed: [MINE], says: rows(BOT, OTHER) }); assert.equal((await ask(doors(free), { locationId: MINE, page: 1, search: 'words' })).ok, true, 'a body that names no object'); assert.equal(went(free), 1);
});
test('the way of the skill: the bots of the account are listed, and then their numbers are shown', async () => {
  const w = world({ allowed: [MINE], says: (m, p) => (p.startsWith('/ai-employees/employees/search?') ? { ok: true, status: 200, json: { employees: [{ id: BOT, name: 'Bot' }], totalCount: 1 } } : p.endsWith('/fetch-dashboard-data') ? { ok: true, status: 201, json: { words: WORDS } } : undefined) }), tools = doors(w), ask = () => tools.raw_request({ locationId: MINE, method: 'POST', path: `/ai-employees/employees/${MINE}/fetch-dashboard-data`, host: 'ai', body: { metrics: ['totalHumanHandoverTriggeredActions'], employeeIds: [BOT] }, confirm: true });
  assert.equal((await ask()).code, 'LOCATION_FORBIDDEN'); await tools.raw_request({ locationId: MINE, method: 'GET', path: `/ai-employees/employees/search?locationId=${MINE}`, host: 'ai' }); const r = await ask(); assert.equal(r.ok, true, words(r).slice(0, 300)); assert.ok(words(r).includes(WORDS));
});
test('the same for a tool of its own: a foreign bot that an answer has shown is not asked for in the body of a read', async () => {
  const w = world({ allowed: [MINE], says: (m, p) => (p.startsWith('/things/search') ? { ok: true, status: 200, json: { things: [{ id: BOT, locationId: OTHER }] } } : p === '/agent-logs/logs' ? { ok: true, status: 200, json: { words: WORDS } } : undefined) }), tools = doors(w);
  await tools.raw_request({ locationId: MINE, method: 'GET', path: `/things/search?locationId=${MINE}` }); const r = await tools.list_agent_sessions({ locationId: MINE, agentId: BOT }); assert.equal(r.code, 'LOCATION_FORBIDDEN', words(r).slice(0, 300)); assert.equal(w.calls.some((c) => c.path === '/agent-logs/logs'), false);
});

// The id of a funnel or of a page in the PATH: the catalogue says which word of a route it is.
const NAMED = CATALOGUE.filter((e) => e.method === 'GET' && e.path.split('/').some((word, i, all) => /^\{(?:funnel|webinar)Id\}$/i.test(word) || (/^\{id\d*\}$/.test(word) && /funnel|webinar/i.test(all[i - 1])))).map((e) => ({ ...e, path: e.path.split('?')[0] })).filter((e) => e.path !== '/funnels/funnel/fetch/{funnelId}');
test('the routes that the check of 1.53 found are among them', () => { for (const path of ['/stats/webinar/{funnelId}/attendees/count', '/funnels/funnel/webinar/{funnelId}/notifications/stats', '/funnels/order-form/funnels/{id}/products', '/funnels/funnel/cf-download-url/{funnelId}', '/funnels/funnel/fetch-funnel-domain/{id}', '/funnels/builder/funnel-share-details/{funnelId}', '/funnels/funnel/{id}/step/{id2}']) assert.ok(NAMED.some((e) => e.path === path), path); });
const says = (method, path) => (/^\/(?:funnels\/(?:funnel\/fetch|page)\/\w{18,}|locations\/)/.test(path) ? undefined : { ok: true, status: 200, json: { words: WORDS } });
for (const e of NAMED) test(`the folder of a client, ${e.path} by raw_request: the funnel is asked whose it is, once, on its own host`, async () => {
  const at = (id) => e.path.replace(/\{(?:funnelId|id)\}/, id).replace(/\{[^}]+\}/g, 'S1'), ask = (tools, path) => tools.raw_request({ locationId: MINE, method: 'GET', path, host: hostOf(e) });
  for (const path of [at(AWAY), `${at(AWAY)}/`, at(AWAY).replace(/^\/(\w+)\//, '/$1//'), at(AWAY).replace('/stats/', '/%73tats/').replace('/funnels/', '/%66unnels/'), at(AWAY).replace(`/${AWAY}`, `%2F${AWAY}`), `${at(AWAY)}?locationId=${MINE}`]) { const w = world({ allowed: [MINE], says }), r = await ask(doors(w), path); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${path}: ${words(r).slice(0, 200)}`); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`)); assert.deepEqual(asked(w), [RECORD(AWAY)], path); }
  const w = world({ allowed: [MINE], says }), tools = doors(w); for (const n of [2, 1]) { w.calls.length = 0; const own = await ask(tools, at(FUNNEL)); assert.equal(own.ok, true, words(own).slice(0, 300)); assert.ok(words(own).includes(WORDS)); assert.equal(asked(w).length, n); }
  assert.ok(w.rails.includes(`jwt /funnels/funnel/fetch/${FUNNEL}`), `the record of a funnel lives on the first host: ${w.rails}`);
  const blind = world({ allowed: [MINE], says, record: () => no(404) }); assert.equal((await ask(doors(blind), at(FUNNEL))).ok, false); assert.deepEqual(asked(blind), [RECORD(FUNNEL)]);
});
test('the folder of a client: a funnel in the query of a route that nobody listed, and the page in a path', async () => {
  for (const path of [`/funnels/page/product?funnelId=${AWAY}&locationId=${MINE}`, `/stats/new-numbers?funnelId=${AWAY}`, `/funnels/anything/new?funnelId=${AWAY}`, `/stats/webinar/${AWAY}/a-new-count`, `/funnels/new-funnel-thing/${AWAY}`]) { const w = world({ allowed: [MINE], says }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path }); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.deepEqual(asked(w), [RECORD(AWAY)], path); }
  for (const path of ['/funnel-ai-v2/copilot/page-data/', '/funnels/page/page-domain/', '/funnel-ai-v2/copilot/assist-preference/']) { const w = world({ allowed: [MINE], says }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path: path + FAR }); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.deepEqual(asked(w), [`GET /funnels/page/${FAR}`], path); const own = await doors(world({ allowed: [MINE], says })).raw_request({ locationId: MINE, method: 'GET', path: path + PAGE }); assert.equal(own.ok, true, words(own).slice(0, 200)); }
  for (const path of [`/funnels/funnel/fetch/${FUNNEL}?locationId=${MINE}`, `/funnels/page/${PAGE}`]) { const w = world({ allowed: [MINE] }); assert.equal((await doors(w).raw_request({ locationId: MINE, method: 'GET', path })).ok, true); assert.equal(asked(w).length, 1, `${path}: the record itself`); }
  for (const path of [`/funnels/lookup/list?funnelId=${FUNNEL}&locationId=${MINE}`, `/funnels/page/list?funnelId=${FUNNEL}&locationId=${MINE}`]) { const w = world({ allowed: [MINE], says }); await doors(w).raw_request({ locationId: MINE, method: 'GET', path }); assert.equal(asked(w).length, 1, `${path}: its rows say whose they are`); }
});

test('only these two: every tool that writes is still refused in a folder without a client, before any request', async () => {
  const writers = TOOLS.filter((t) => classifyCall(t, {}) === 'write').map((t) => t.name); assert.ok(writers.length > 80, `${writers.length}`); for (const name of ['build_funnel_page', 'edit_funnel', 'create_funnel', 'edit_redirects']) assert.ok(writers.includes(name), name);
  for (const name of Object.keys(LOOKS)) assert.equal(classifyCall(TOOLS.find((t) => t.name === name), {}), 'read'); const other = { name: 'get_store', handler: async () => ({ ok: true }) }; assert.equal(saysAccount(other), other);
  const w = world(), all = doors(w); for (const [name, args] of [['build_funnel_page', { locationId: MINE, funnelId: FUNNEL, pageId: PAGE, stepId: 'S1', sections: [{}], confirm: true }], ['create_funnel', { locationId: MINE, kind: 'funnel', name: 'New', confirm: true }]]) { const r = await all[name](args); assert.equal(r.ok, false); assert.equal(r.code, 'LOCATION_UNBOUND', JSON.stringify(r).slice(0, 300)); } assert.deepEqual(w.calls, []);
});

test('a page goes to a file on this computer, and nothing goes to HighLevel', async () => {
  const writeTo = join(tempDir('account-read-'), 'page.json'), w = world(), r = await doors(w).get_funnel({ locationId: MINE, funnelId: FUNNEL, view: 'page', pageId: PAGE, writeTo }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.equal(existsSync(writeTo), true); assert.equal(r.data.account.name, 'Bakery North'); assert.deepEqual(w.writes(), []);
});
