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

// A POST that reads is judged by its answer, and only where the answer is silent by its body. Recorded: each row of these two routes names its account.
const POSTS = CATALOGUE.filter((e) => e.method !== 'GET' && isCataloguedRead(e.method, e.path)), SAYS = /^\/(?:opportunities\/search|objects\/\{\w+\}\/records\/search)$/, fine = (json, status = 200) => ({ ok: true, status, json });
const CHAT = 'BotNobody00000000001', VOICE = 'f0'.repeat(12), MANAGED = 'aaaaaaaa-1111-4222-8333-00000000000d', CONTACT = 'ContactNew0000000001', FLOW = 'aaaaaaaa-1111-4222-8333-00000000000c', CURSOR = 'RowBefore00000000001', APP = 'a0'.repeat(12);
/** Each kind of object that such a body can name, and the one read that says whose it is. */
const KINDS = { chat: [CHAT, `ai /ai-employees/employees/${CHAT}`, (o) => o], voice: [VOICE, `ai /voice-ai/agents/${VOICE}`, (o) => o], managed: [MANAGED, `ai /agent-studio/super-agent/agents/${MANAGED}`, (o) => ({ agent: o })], contact: [CONTACT, `jwt /contacts/${CONTACT}`, (o) => ({ contact: { ...o, attributions: [{ id: 'x1', locationId: OTHER }] } })], workflow: [FLOW, `jwt /workflow/${MINE}/${FLOW}`, (o) => o] };
const ASKS = { chat: { employeeIds: [CHAT] }, voice: { agentIds: [VOICE] }, managed: { filters: { any: [{ agentId: MANAGED }] } }, contact: { filters: [{ field: 'contact_id', operator: 'eq', value: CONTACT }] }, workflow: { filters: [{ group: 'AND', filters: [{ key: 'workflowIds', values: [FLOW] }] }] } };
/** What is no object of ours, or belongs to no account: the next page, another system, a user, a word that nobody listed. */
const NEVER = { searchAfter: [1700000000000, CURSOR], startAfterId: CURSOR, pageToken: CURSOR, analyticsContext: { searchId: MANAGED, searchSessionId: MANAGED }, appIds: [APP], userIds: [CURSOR], filters: [{ field: 'assigned_to', operator: 'eq', value: [CURSOR] }, { field: 'pipeline_id', operator: 'eq', value: CURSOR }, { field: 'pipeline_stage_id', operator: 'eq', value: MANAGED }, { field: 'id', operator: 'eq', value: CURSOR }], companyId: CURSOR };
const poster = (e, w, tools = doors(w), path = fill(e.path, 'abc')) => ({ ask: (body, more) => tools.raw_request({ locationId: MINE, method: e.method, path, host: hostOf(e), body, confirm: true, ...more }), went: () => w.calls.filter((c) => c.method === e.method).length, tools });
/** record: what the record of a kind answers; rows: what the search answers. */
const reading = (e, { record = () => undefined, rows = { total: 7, words: WORDS } } = {}) => world({ allowed: [MINE], says: (m, path) => { const p = path.split('?')[0]; if (m === e.method) return fine(rows, 201); if (p.startsWith('/things')) return fine({ things: [{ id: CHAT, locationId: OTHER }, { id: CURSOR, locationId: OTHER }, { id: MANAGED, locationId: OTHER }] }); for (const [kind, [, read, form]] of Object.entries(KINDS)) if (p === read.split(' ')[1]) return record(kind, form); return undefined; } });
const NEXT = (e) => fill(e.path, 'abc');
test('the catalogue holds POSTs that read: two whose rows name their account, and the numbers of the bots', () => { assert.ok(POSTS.length >= 20, `${POSTS.length}`); assert.equal(new Set(POSTS.filter((e) => SAYS.test(e.path)).map((e) => e.path)).size, 2); assert.ok(POSTS.some((e) => e.path.endsWith('/fetch-dashboard-data'))); });
for (const e of POSTS) test(`the folder of a client, ${e.method} ${e.path}: ${SAYS.test(e.path) ? 'the rows say whose they are, and nothing in the body is asked for' : 'the owner of an object in the body is read once, when nobody knows it'}`, async () => {
  { const w = reading(e), { ask } = poster(e, w), r = await ask({ locationId: MINE, ...NEVER }); assert.equal(r.ok, true, words(r).slice(0, 400)); assert.deepEqual(asked(w), [`${e.method} ${NEXT(e)}`], 'one request, and no question'); }
  { const w = reading(e, { rows: { rows: [{ id: 'r1', locationId: MINE, name: WORDS }, { id: 'r2', locationId: OTHER, name: WORDS }] } }), r = await poster(e, w).ask({ locationId: MINE }); assert.equal(r.code, 'LOCATION_FORBIDDEN', 'a row of another account stops the answer'); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`)); }
  { const w = reading(e), { ask, went, tools } = poster(e, w); await tools.raw_request({ locationId: MINE, method: 'GET', path: '/things/a' }); for (const body of [{ agentIds: [CHAT] }, { filters: [{ field: 'pipeline_stage_id', value: MANAGED }] }, { searchAfter: [1, CURSOR] }]) { const r = await ask(body, { ownerUnknown: 'checked' }); assert.equal(r.code, 'LOCATION_FORBIDDEN', `known as foreign: ${JSON.stringify(body)}`); assert.match(r.detail, /in the query or the body of this POST request names an object of another account, as an earlier answer said/); } assert.equal((await ask({ filters: [{ field: 'assigned_to', value: [CURSOR] }], userIds: [CURSOR] })).ok, true, 'a user belongs to no account'); assert.equal(went(), 1); }
  { const at = fill(e.path, '0b'.repeat(12)), w = reading(e), r = await poster(e, w, doors(w), at).ask({ locationId: MINE, page: 1 }); assert.equal(r.ok, true, `its path is judged as the path of a read: ${words(r).slice(0, 200)}`); assert.deepEqual(asked(w), [`${e.method} ${at}`]); }
  for (const [kind, [id, read]] of Object.entries(KINDS)) {
    const body = { locationId: MINE, ...ASKS[kind] }, own = (k, form) => fine(form({ id, name: 'x', locationId: MINE }));
    const w = reading(e, { record: own }), { ask } = poster(e, w); for (const n of [1, 2]) { const r = await ask(body); assert.equal(r.ok, true, `${kind}, own: ${words(r).slice(0, 300)}`); assert.ok(words(r).includes(WORDS)); assert.equal(asked(w).length, SAYS.test(e.path) ? n : n + 1, `${kind}: one read, once`); }
    const inQuery = `?${new URLSearchParams({ locationId: MINE, [{ chat: 'employee_ids', voice: 'agentIds[]', managed: 'agentId', contact: 'contact_id', workflow: 'workflowId' }[kind]]: id })}`;
    { const f = reading(e, { record: (k, form) => fine(form({ id, name: WORDS, locationId: SAYS.test(e.path) ? MINE : OTHER })) }), p = poster(e, f, doors(f), `${NEXT(e)}${inQuery}`), r = await p.ask({ locationId: MINE }); assert.equal(r.ok, SAYS.test(e.path), `${kind} in the query: ${words(r).slice(0, 300)}`); if (!r.ok) { assert.match(r.detail, /in the query or the body of this POST request names an object of another account/); assert.equal(p.went(), 0); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`)); } }
    if (SAYS.test(e.path)) continue; assert.equal(w.rails.filter((x) => !/locations|users/.test(x))[0], read, kind);
    { const q = reading(e, { record: own }), p = poster(e, q, doors(q), `${NEXT(e)}${inQuery}`), r = await p.ask({ locationId: MINE, ...ASKS[kind] }); assert.equal(r.ok, true, `${kind}, own, in both places: ${words(r).slice(0, 300)}`); assert.equal(asked(q).length, 2, 'one read for the two places'); }
    { const f = reading(e, { record: (k, form) => fine(form({ id, name: WORDS, locationId: OTHER })) }), p = poster(e, f), r = await p.ask(body, { ownerUnknown: 'checked' }); assert.equal(r.code, 'LOCATION_FORBIDDEN', kind); assert.match(r.detail, /in the query or the body of this POST request names an object of another account/); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`)); assert.equal(p.went(), 0, `${kind}: nothing is sent`); }
    for (const [why, answer] of [[/answers HTTP 404/, () => no(404)], [/answers HTTP 403/, () => no(403)], [/answers HTTP 503/, () => no(503)], [/names no account/, (k, form) => fine(form({ id, name: 'x' }))], [/names no account/, () => fine({ id: 'another', locationId: MINE })]]) {
      const b = reading(e, { record: answer }), p = poster(e, b), r = await p.ask(body); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${kind} ${why}`); assert.match(r.detail, why); assert.match(r.remediation, /^Nothing was sent\..*list_account_entities.*ownerUnknown:"checked"/s, 'the list first, the word last'); assert.match(r.remediation, { managed: /get_ai_configuration_bundle shows/, contact: /POST \/contacts\/search .*shows/ }[kind] ?? /list_account_entities shows/); assert.equal(/again in a minute/.test(r.remediation), /503/.test(why)); assert.doesNotMatch(words(r), new RegExp(`${id}|${MINE}`)); assert.equal(p.went(), 0);
      assert.equal((await p.ask(body, { ownerUnknown: 'checked' })).ok, true, 'a deleted bot has numbers too'); }
  }
});
test('each list that a refusal names opens the same call', async () => {
  const lists = { chat: (p) => p.startsWith('/ai-employees/employees/search') && { employees: [{ id: CHAT, name: 'Bot' }], totalCount: 1 }, managed: (p) => p.startsWith('/agent-studio/agents/agents-with-folders') && { items: [{ id: MANAGED, name: 'Desk' }], total: 1 }, contact: (p) => p === '/contacts/search' && { contacts: [{ id: CONTACT, locationId: MINE }], total: 1 } };
  const run = { chat: (t) => t.list_account_entities({ locationId: MINE }), managed: (t) => t.get_ai_configuration_bundle({ locationId: MINE, companyId: 'Company0000000000001', maxPages: 100, view: 'summary' }), contact: (t) => t.raw_request({ locationId: MINE, method: 'POST', path: '/contacts/search', body: { locationId: MINE, page: 1, pageLimit: 20, query: 'x' }, confirm: true }) };
  for (const [kind, list] of Object.entries(lists)) { const w = world({ allowed: [MINE], says: (m, p) => { const json = list(p); return json ? fine(json) : p.startsWith('/agent-logs/') ? fine({ words: WORDS }) : KINDS[kind][1].endsWith(p.split('?')[0]) ? no(404) : undefined; } }), tools = doors(w), ask = () => tools.raw_request({ locationId: MINE, method: 'POST', path: '/agent-logs/logs', host: 'ai', body: { locationId: MINE, ...ASKS[kind] }, confirm: true });
    assert.equal((await ask()).code, 'LOCATION_FORBIDDEN', kind); await run[kind](tools); const r = await ask(); assert.equal(r.ok, true, `${kind}: ${words(r).slice(0, 300)}`); }
});
test('a write that nobody can judge names our own list first, too', async () => {
  const r = await doors(world({ allowed: [MINE] })).raw_request({ locationId: MINE, method: 'POST', path: '/things', body: { calendarId: CHAT }, confirm: true }); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.remediation, /list_account_entities.*ownerUnknown:"checked"/s);
});
test('a bot whose record says nothing: a list of this account opens it, as the refusal says', async () => {
  const w = world({ allowed: [MINE], says: (m, p) => (p.startsWith('/ai-employees/employees/search?') ? { ok: true, status: 200, json: { employees: [{ id: CHAT, name: 'Bot' }], totalCount: 1 } } : p.endsWith('/fetch-dashboard-data') ? { ok: true, status: 201, json: { words: WORDS } } : undefined) }), tools = doors(w), ask = () => tools.raw_request({ locationId: MINE, method: 'POST', path: `/ai-employees/employees/${MINE}/fetch-dashboard-data`, host: 'ai', body: { metrics: ['totalHumanHandoverTriggeredActions'], employeeIds: [CHAT] }, confirm: true });
  assert.equal((await ask()).code, 'LOCATION_FORBIDDEN'); await tools.raw_request({ locationId: MINE, method: 'GET', path: `/ai-employees/employees/search?locationId=${MINE}`, host: 'ai' }); const r = await ask(); assert.equal(r.ok, true, words(r).slice(0, 300)); assert.ok(words(r).includes(WORDS));
});
test('the same for a tool of its own: a foreign bot that an answer has shown is not asked for in the body of a read', async () => {
  const w = world({ allowed: [MINE], says: (m, p) => (p.startsWith('/things/search') ? { ok: true, status: 200, json: { things: [{ id: CHAT, locationId: OTHER }] } } : p === '/agent-logs/logs' ? { ok: true, status: 200, json: { words: WORDS } } : undefined) }), tools = doors(w);
  await tools.raw_request({ locationId: MINE, method: 'GET', path: `/things/search?locationId=${MINE}` }); const r = await tools.list_agent_sessions({ locationId: MINE, agentId: CHAT }); assert.equal(r.code, 'LOCATION_FORBIDDEN', words(r).slice(0, 300)); assert.equal(w.calls.some((c) => c.path === '/agent-logs/logs'), false);
});

// ---- the five points of the check of 274c88bd ----
const LOGS = POSTS.find((e) => e.path === '/agent-logs/logs'), CALLS = POSTS.filter((e) => e.path.startsWith('/reporting/calls/')), many = (n) => Array.from({ length: n }, (_, i) => `ContactMany${String(i).padStart(9, '0')}`);
const crowd = (more = () => undefined) => world({ allowed: [MINE], says: (m, path) => { const own = more(m, path); if (own) return own; const p = path.split('?')[0]; if (p === '/agent-logs/logs') return fine({ words: WORDS }, 201); if (p === '/contacts/search') return fine({ contacts: many(26).map((id) => ({ id, locationId: MINE })) }); const id = /^\/contacts\/(\w{20})$/.exec(p)?.[1]; return id ? fine({ contact: { id, locationId: MINE } }) : undefined; } });
test('at most 25 objects of one request are looked up: with more, nothing is read, and the list that opens the call is named', async () => {
  let w = crowd(), p = poster(LOGS, w), r = await p.ask({ locationId: MINE, contactIds: many(25) }); assert.equal(r.ok, true, words(r).slice(0, 300)); assert.equal(asked(w).length, 26);
  w = crowd(); p = poster(LOGS, w); for (const more of [{}, { ownerUnknown: 'checked' }]) { r = await p.ask({ locationId: MINE, contactIds: many(26) }, more); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.detail, /names 26 objects that no answer has shown yet.*more than 25/s); assert.match(r.remediation, /^Nothing was sent, and nothing was read\..*POST \/contacts\/search .*shows the contacts.*25 at a time/s); assert.doesNotMatch(r.remediation, /ownerUnknown/); assert.deepEqual(asked(w), [], 'not one read'); }
  await p.tools.raw_request({ locationId: MINE, method: 'POST', path: '/contacts/search', body: { locationId: MINE, page: 1, pageLimit: 100, query: 'x' }, confirm: true }); w.calls.length = 0; assert.equal((await p.ask({ locationId: MINE, contactIds: many(26) })).ok, true, 'the list opens it'); assert.equal(asked(w).length, 1);
  w = crowd(); p = poster(LOGS, w); assert.equal((await p.ask({ locationId: MINE, contactIds: many(3) })).ok, true); w.calls.length = 0; assert.equal((await p.ask({ locationId: MINE, contactIds: [...many(26), ...many(26)] })).ok, true, 'what is known, and what stands there twice, does not count'); assert.equal(asked(w).length, 24);
  w = crowd(); r = await poster(LOGS, w).ask({ locationId: MINE, contactIds: many(20), agentIds: [CHAT, VOICE, MANAGED], workflowIds: [FLOW, FLOW.replace('c', 'b'), FLOW.replace('c', 'a')] }); assert.match(r.remediation, /list_account_entities shows.*get_ai_configuration_bundle shows|get_ai_configuration_bundle shows.*list_account_entities shows/s, 'each list that is needed'); assert.match(r.remediation, /contacts\/search/);
});
test('an older agent of the Agent Studio has the same kind of id as a Managed Agent: both routes are asked before a refusal', async () => {
  const NEW = `/agent-studio/super-agent/agents/${MANAGED}`, OLD = `/agent-studio/agents/${MANAGED}`, run = async (old, now = no(404)) => { const w = crowd((m, path) => ({ [NEW]: now, [OLD]: old })[path.split('?')[0]]), r = await poster(LOGS, w).ask({ locationId: MINE, agentId: MANAGED }); return { w, r }; }, agent = (locationId) => fine({ id: MANAGED, productSlug: 'agent_studio', folderId: OTHER, locationId, versions: [{ id: 'v1' }] });
  const own = await run(agent(MINE)); assert.equal(own.r.ok, true, words(own.r).slice(0, 300)); assert.deepEqual(asked(own.w), [`GET ${NEW}`, `GET ${OLD}`, 'POST /agent-logs/logs']); assert.ok(own.w.rails.includes(`ai ${OLD}`));
  const away = await run(agent(OTHER)); assert.equal(away.r.code, 'LOCATION_FORBIDDEN'); assert.match(away.r.detail, /names an object of another account/); assert.equal(asked(away.w).length, 2);
  const none = await run(no(404)); assert.equal(none.r.code, 'LOCATION_FORBIDDEN'); assert.match(none.r.detail, /super-agent\/agents\/\{id\} answers HTTP 404.*GET \/agent-studio\/agents\/\{id\} answers HTTP 404/s); assert.doesNotMatch(words(none.r), new RegExp(MANAGED));
  const now = await run(no(500), fine({ agent: { id: MANAGED, locationId: MINE } })); assert.equal(now.r.ok, true); assert.equal(asked(now.w).length, 2, 'the first one knows it: the other is not asked'); assert.match((await run(no(500))).r.remediation, /again in a minute/);
});
for (const e of CALLS) test(`${e.path}: a number pool and a call outcome are looked for in the list of this account`, async () => {
  const LISTS = { pool: ['/phone-system/number-pools', 'PoolMine000000000001', 'numberPools'], outcome: ['/phone-system/call-dispositions', 'OutcomeMine000000001', 'dispositions'] }, T2 = 'PoolTheirs0000000002';
  const run = async (body, { status = 200, row = {} } = {}) => { const w = crowd((m, path) => { const p = path.split('?')[0]; if (p === e.path) return fine({ words: WORDS }, 201); const l = Object.values(LISTS).find((x) => x[0] === p); return l && (status === 200 ? fine({ [l[2]]: [{ id: l[1], name: 'x', ...row }, { id: `${l[1].slice(0, 19)}9`, name: 'y', ...row }] }) : no(status)); }), p = poster(e, w); return { w, p, r: await p.ask({ locationId: MINE, ...body }) }; };
  for (const [body, list] of [[{ numberPoolId: LISTS.pool[1] }, LISTS.pool], [{ number_pool_ids: [LISTS.pool[1], `${LISTS.pool[1].slice(0, 19)}9`] }, LISTS.pool], [{ selectedPool: LISTS.pool[1] }, LISTS.pool], [{ dispositions: [LISTS.outcome[1]] }, LISTS.outcome]]) {
    const own = await run(body); assert.equal(own.r.ok, true, `${JSON.stringify(body)} ${words(own.r).slice(0, 300)}`); assert.deepEqual(asked(own.w), [`GET ${list[0]}`, `POST ${e.path}`], 'one list, also for two of them'); assert.equal((await own.p.ask({ locationId: MINE, ...body })).ok, true); assert.equal(asked(own.w).length, 3);
    assert.match((await run(body, { row: { locationId: OTHER } })).r.detail, /another account/); const off = await run(body, { status: 403 }); assert.equal(off.r.code, 'LOCATION_FORBIDDEN'); assert.match(off.r.detail, /answers HTTP 403/); assert.equal(off.p.went(), 0);
  }
  for (const body of [{ numberPoolId: T2 }, { numberPoolId: `pool_${'f0'.repeat(12)}` }, { selectedPool: T2 }, { dispositions: [T2] }]) { const { r, p } = await run(body); assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(body)); assert.match(r.detail, /does not hold it/); assert.equal(p.went(), 0); }
  const plain = await run({ selectedPool: 'all', dispositions: [], userId: '', campaign: ['Spring'] }); assert.equal(plain.r.ok, true); assert.equal(asked(plain.w).length, 1, 'the body that the screen sends');
});
test('a tool of our own that reads by a POST asks whose the bot is, once, at the first look', async () => {
  const run = (record) => { const w = crowd((m, path) => (path.split('?')[0] === `/ai-employees/employees/${CHAT}` ? record : undefined)); return { w, ask: (more) => doors(w).list_agent_sessions({ locationId: MINE, agentId: CHAT, ...more }), tools: doors(w) }; };
  const away = run(fine({ id: CHAT, name: WORDS, locationId: OTHER })), r = await away.ask(); assert.equal(r.code, 'LOCATION_FORBIDDEN', words(r).slice(0, 300)); assert.doesNotMatch(words(r), new RegExp(`${WORDS}|${OTHER}`)); assert.deepEqual(asked(away.w), [`GET /ai-employees/employees/${CHAT}`]);
  const own = run(fine({ id: CHAT, locationId: MINE })); for (const n of [2, 3]) { const o = await own.tools.list_agent_sessions({ locationId: MINE, agentId: CHAT }); assert.equal(o.ok, true, words(o).slice(0, 300)); assert.equal(asked(own.w).length, n); }
  const gone = run(no(404)), g = await gone.ask(); assert.equal(g.code, 'LOCATION_FORBIDDEN'); assert.match(g.remediation, /list_account_entities shows.*raw_request POST \/agent-logs\/logs with ownerUnknown:"checked"/s); assert.equal(gone.w.calls.some((c) => c.path === '/agent-logs/logs'), false);
  const free = run(no(404)); assert.equal((await free.tools.list_agent_sessions({ locationId: MINE, agentName: 'Bot' })).ok, true); assert.equal(asked(free.w).length, 1, 'no id, no question');
});

// The id of a funnel or of a page in the PATH: the catalogue says which word of a route it is.
const NAMED = CATALOGUE.filter((e) => e.method === 'GET' && e.path.split('/').some((word, i, all) => /^\{funnelId\}$/i.test(word) || (/^\{id\d*\}$/.test(word) && /funnel|webinar/i.test(all[i - 1])))).map((e) => ({ ...e, path: e.path.split('?')[0] })).filter((e) => e.path !== '/funnels/funnel/fetch/{funnelId}');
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
  for (const path of [`/funnels/page/product?funnelId=${AWAY}&locationId=${MINE}`, `/stats/new-numbers?funnelId=${AWAY}`, `/funnels/anything/new?funnelId=${AWAY}`, `/stats/webinar/${AWAY}/a-new-count`, `/funnels/new-funnel-thing/${AWAY}`, `/stats/webinar-sessions?webinarId=${AWAY}`, `/funnels/order-form/products/?funnel=${AWAY}&step=S1`]) { const w = world({ allowed: [MINE], says }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path }); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.deepEqual(asked(w), [RECORD(AWAY)], path); }
  for (const path of ['/funnel-ai-v2/copilot/page-data/', '/funnels/page/page-domain/', '/funnel-ai-v2/copilot/assist-preference/', '/preview/', '/funnels/funnel/funnel-page/']) { const w = world({ allowed: [MINE], says }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path: path + FAR }); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.deepEqual(asked(w), [`GET /funnels/page/${FAR}`], path); const own = await doors(world({ allowed: [MINE], says })).raw_request({ locationId: MINE, method: 'GET', path: path + PAGE }); assert.equal(own.ok, true, words(own).slice(0, 200)); }
  for (const path of ['/ad-publishing/facebook/page/102345678901234/instagram', `/ad-publishing/facebook/page/${FAR}/instagram`, `/other/funnel/${AWAY}`]) { const w = world({ allowed: [MINE], says }), r = await doors(w).raw_request({ locationId: MINE, method: 'GET', path }); assert.equal(r.ok, true, `${path}: no page and no funnel of ours`); assert.equal(asked(w).length, 1, path); }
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
