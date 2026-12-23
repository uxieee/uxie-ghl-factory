// bl-1578: a server that is bound to one sub-account does not touch another one, also not by the id of an object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { guardCall, otherAccountsStatus, ownersIn, readAccounts } from '../core/foreign-accounts.mjs';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';

const MINE = 'LocMine0000000000001', SECOND = 'LocMine0000000000002', OTHER = 'LocOther000000000003', NEW = 'LocOther000000000004', THING = 'Thing000000000000001';
const TOOL = { name: 'made_up', inputSchema: z.object({ locationId: z.string(), thingId: z.string().optional(), targetLocationId: z.string().optional(), spec: z.any() }) };
const yes = (json) => ({ ok: true, status: 200, json: structuredClone(json) }), no = (status) => ({ ok: false, status, json: { message: 'no' } });
const LIST = { hit: [{ count: 4 }], locations: [MINE, SECOND, OTHER, NEW].map((_id) => ({ _id, name: 'x' })) };
/** answer(method, path, body): what HighLevel says, or undefined for the list of accounts. */
function world({ answer = () => undefined, allowed = [MINE], list = () => yes(LIST), login = { uid: 'U1', companyId: 'C1' } } = {}) {
  const calls = [], lists = [], state = { allowedLocations: allowed && new Set(allowed) };
  const makeGw = (options = {}) => ({ loc: options.loc, rail: options.rail ?? 'jwt', ...login, call: async (method, path, body, opts) => {
    if (path.startsWith('/locations/search?companyId=C1&limit=200') || path.startsWith('/users/')) { lists.push(path); return list(path); }
    calls.push({ method, path, body, opts }); return answer(method, path, body) ?? yes({});
  } });
  return { calls, lists, state, deps: { state, makeGw }, login, sent: () => calls.filter((c) => c.method !== 'GET').length };
}
const QUICK = { read: 60, write: 400, again: 5 * 60_000 };
/** One call of a tool whose handler is `run(gw, args)`. */
async function use(w, args, run, { tool = TOOL, ...more } = {}) {
  const all = { locationId: MINE, ...args }, g = guardCall({ tool, args: all, deps: w.deps, waits: QUICK, ...more }); assert.ok(g);
  const stopped = g.before(); if (stopped) return stopped;
  let r; try { r = { ok: true, data: await run(g.deps.makeGw({ loc: all.locationId, state: w.state }), all, g.deps) }; } catch (e) { r = { ok: false, code: e.code, detail: e.detail ?? e.message, remediation: e.remediation }; }
  return g.after(r);
}
const loaded = async (w) => { await use(w, { thingId: THING }, async (gw) => gw.call('PUT', '/warm-up', {})); w.calls.length = 0; assert.equal(otherAccountsStatus(w.state).layer, 'on'); return w; };
const refused = (r, text = /./, code = 'LOCATION_FORBIDDEN') => { assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(r.code, code); assert.match(r.detail, text); assert.match(r.remediation, /bound to the account of this folder.*open the folder of that client.*internal-connect/s); assert.doesNotMatch(JSON.stringify(r), /LocOther|LocMine/); };
const readThenWrite = async (gw) => { const r = await gw.call('GET', `/things/${THING}`); await gw.call('PUT', `/things/${THING}`, { name: 'New' }); return r.json; };

// ---- the answer says whose it is ----
test('ownersIn: the record at the top, in an envelope, and the rows of a list; not an old id deep inside', () => {
  for (const json of [{ locationId: MINE }, { location_id: MINE }, { altId: MINE, altType: 'location' }, { altId: MINE }, { alt_id: MINE }, { thing: { locationId: MINE } }, [{ locationId: MINE }], { rows: [{ locationId: MINE }] }, { data: { rows: [{ altId: MINE }] } }]) assert.deepEqual(ownersIn(json), [MINE], JSON.stringify(json));
  for (const json of [null, 'x', {}, { altId: MINE, altType: 'company' }, { locationId: 'default' }, { locationId: null }, { workflowData: { templates: [{ attributes: { locationId: OTHER } }] } }, { thing: { parts: { inner: { locationId: OTHER } } } }]) assert.deepEqual(ownersIn(json), [], JSON.stringify(json));
});

test('an object of another account: the tool never sees it, stops before its write, and the answer shows nothing', async () => {
  for (const record of [{ locationId: OTHER, secret: 'their text' }, { thing: { locationId: OTHER, secret: 'their text' } }, { altId: OTHER, altType: 'location', secret: 'their text' }]) {
    const w = world({ answer: () => yes(record) }), r = await use(w, {}, readThenWrite); refused(r, /this object belongs to another account/); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), /their text/);
  }
  const mine = world({ answer: () => yes({ thing: { locationId: MINE, steps: [{ a: { locationId: OTHER } }] } }) }), r = await use(mine, {}, readThenWrite); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(mine.sent(), 1);
});

test('a tool that hides the error of a read does not hide this one', async () => {
  const w = world({ answer: () => yes({ locationId: OTHER }) }); refused(await use(w, {}, async (gw) => { try { await gw.call('GET', '/things/x'); } catch { /* one leg of many */ } return { complete: true }; }), /belongs to another account/);
});

test('a list with rows of two accounts is an error, never a shorter list', async () => {
  for (const json of [{ rows: [{ locationId: MINE }, { locationId: OTHER }] }, [{ locationId: MINE }, { locationId: OTHER }], { data: { rows: [{ locationId: MINE }, { locationId: OTHER }] } }]) refused(await use(world({ answer: () => yes(json) }), {}, async (gw) => (await gw.call('GET', '/things')).json), /holds rows of another account/);
  assert.equal((await use(world({ answer: () => yes({ rows: [{ locationId: MINE }, { locationId: MINE }] }) }), {}, async (gw) => (await gw.call('GET', '/things')).json)).data.rows.length, 2);
});

test('the snapshots of an agency and the notifications of a user hold rows of many accounts, and stay readable', async () => {
  for (const path of ['/snapshots/v2/C1?limit=100', '/snapshots-appengine/snapshot/s1/get_assets', '/notifications/users/u1?skip=0']) assert.equal((await use(world({ answer: () => yes({ rows: [{ locationId: OTHER }, { locationId: MINE }] }) }), {}, async (gw) => (await gw.call('GET', path)).json)).ok, true, path);
  refused(await use(world({ answer: () => yes({ rows: [{ locationId: OTHER }] }) }), {}, async (gw) => (await gw.call('GET', '/snapshotsx/v2')).json));
});

test('the list of all accounts is not shown, also when nobody knows the list yet', async () => {
  refused(await use(world({ answer: () => yes({ locations: [{ _id: MINE }, { _id: OTHER, name: 'their name' }] }) }), {}, async (gw) => (await gw.call('GET', '/locations/search?limit=1')).json), /rows of another account/);
  assert.equal((await use(world({ answer: () => yes({ locations: [{ _id: MINE }] }) }), {}, async (gw) => (await gw.call('GET', '/locations/search?limit=1')).json)).ok, true);
});

test('a server for two accounts: the call names one, the object is of the other', async () => {
  const w = () => world({ allowed: [MINE, SECOND], answer: () => yes({ locationId: SECOND }) });
  const r = await use(w(), {}, readThenWrite); refused(r, /another account than the one that the call names/); assert.match(r.remediation, /Call again with the locationId/);
  assert.equal((await use(w(), { locationId: SECOND }, readThenWrite)).ok, true); assert.equal((await use(w(), { targetLocationId: SECOND }, readThenWrite)).ok, true, 'a call that names both');
  assert.equal((await use(w(), {}, async (_, __, deps) => { await deps.makeGw({ loc: SECOND }).call('GET', '/things'); })).ok, true, 'a tool that opens the second one on purpose');
});

test('a write that HighLevel took, and that answers with an object of another account, is told', async () => {
  const w = world({ answer: (m) => (m === 'PUT' ? yes({ locationId: OTHER }) : undefined) }), r = await use(w, {}, async (gw) => gw.call('PUT', '/things/abc', { a: 1 })); assert.equal(r.ok, false); assert.match(r.otherAccount, /belongs to another account/); assert.match(r.remediation, /has taken this write/);
});

// ---- the list of the other accounts ----
test('readAccounts: pages of 200, a server that gives fewer rows, and a login that may not ask', async () => {
  const many = Array.from({ length: 450 }, (_, i) => `Acc${String(i).padStart(17, '0')}`), gw = (size, count = true) => { const asked = []; return { asked, uid: 'U1', companyId: 'C1', call: async (_, path) => { asked.push(path); const skip = Number(new URLSearchParams(path.split('?')[1]).get('skip')); return yes({ ...(count ? { hit: [{ count: 450 }] } : {}), locations: many.slice(skip, skip + size).map((_id) => ({ _id })) }); } }; };
  for (const [size, count, requests] of [[200, true, 3], [100, true, 5], [200, false, 3]]) { const g = gw(size, count), r = await readAccounts(g); assert.equal(r.ids.size, 450); assert.equal(r.complete, true); assert.equal(g.asked.length, requests); }
  const user = (json, status = 401) => ({ uid: 'U1', companyId: 'C1', call: async (_, path) => (path.startsWith('/users/U1') ? yes(json) : no(status)) });
  assert.deepEqual([...(await readAccounts(user({ roles: { locationIds: [MINE, OTHER] } }))).ids], [MINE, OTHER]); assert.deepEqual([...(await readAccounts(user({ user: { locations: { [OTHER]: 'x' } } }, 403))).ids], [OTHER]);
  for (const bad of [user({ roles: { type: 'agency' } }), user({}, 500), { uid: 'U1', companyId: 'C1', call: async () => yes({ message: 'x' }) }, { call: async () => yes(LIST) }]) await assert.rejects(() => readAccounts(bad));
  const stuck = { uid: 'U1', companyId: 'C1', call: async () => yes({ hit: [{ count: 9 }], locations: [{ _id: MINE }] }) }; let asked = 0; const counted = { ...stuck, call: async () => { asked += 1; return stuck.call(); } }; assert.equal((await readAccounts(counted)).complete, false); assert.equal(asked, 2, 'the same page again ends it');
});

test('one list for a login, read only when a call holds what can be an account id', async () => {
  const w = world(); await use(w, { thingId: 'short' }, async (gw) => gw.call('GET', '/things/short')); assert.deepEqual(w.lists, []); assert.deepEqual(otherAccountsStatus(w.state), { layer: 'not read yet' });
  await use(w, { thingId: THING }, async (gw) => gw.call('GET', `/things/${THING}`)); await use(w, { thingId: THING }, async (gw) => gw.call('PUT', `/things/${THING}`, {})); assert.equal(w.lists.length, 1); assert.deepEqual(otherAccountsStatus(w.state), { layer: 'on', known: 3 - 0 });
  const none = world(); await use(none, { cursor: `at=0123456789abcdef&q=%22${'B'.repeat(20)}%22` }, async () => 1); assert.deepEqual(none.lists, [], 'the 22 of %22 is no part of an id');
  w.login.uid = 'U2'; await use(w, { thingId: THING }, async (gw) => gw.call('PUT', `/things/${THING}`, {})); assert.equal(w.lists.length, 2, 'another login');
});

test('the id of another account is refused in every argument, also encoded, inside a longer text and as a key', async () => {
  const w = await loaded(world()), hidden = [...OTHER].map((c) => `%${c.charCodeAt(0).toString(16)}`).join('');
  for (const args of [{ thingId: OTHER }, { thingId: ` ${OTHER} ` }, { thingId: `loc_${OTHER}` }, { thingId: hidden }, { thingId: encodeURIComponent(hidden) }, { thingId: `abc${OTHER}xyz` }]) { const r = await use(w, args, readThenWrite); refused(r, /the argument thingId holds the id of another account/); assert.equal(w.calls.length, 0, JSON.stringify(args)); }
  for (const spec of [{ steps: [{ url: `https://x.invalid/${OTHER}/a.png` }] }, { [OTHER]: true }, { list: [`{"locationId":"${OTHER}"}`] }, { text: `{"a":"\\u004coc${OTHER.slice(3)}"}` }]) { const r = await use(w, { spec }, async () => 'a preview'); refused(r, /the argument spec.* and the stored object does not hold it/); }
  assert.equal((await use(w, { thingId: THING, spec: { a: MINE, b: `x${'9'.repeat(30)}` } }, async () => 1)).ok, true);
});

test('and in the path, the query and the body of each request, wherever the tool took it from', async () => {
  const w = await loaded(world());
  for (const [method, path, body, where] of [['GET', `/things/${OTHER}`, undefined, /the path of this GET request/], ['GET', `/things%2F${OTHER}`, undefined, /the path/], ['GET', `/things?folder=a&shop=${OTHER}`, undefined, /"shop" in the query/], ['PUT', '/things/1', { a: [{ shop: OTHER }] }, /the body of this PUT request.*\(a\.shop\)/], ['POST', '/things', `{"shop":"${OTHER}"}`, /the body/]]) {
    w.calls.length = 0; refused(await use(w, {}, async (gw) => gw.call(method, path, body)), where); assert.equal(w.calls.length, 0, path);
  }
});

test('each way to ask through the gateway is looked at, and the bytes of a file are not', async () => {
  for (const way of ['call', 'callWithMeta', 'stream']) {
    const w = await loaded(world()), sent = [], gw = { uid: 'U1', companyId: 'C1', loc: MINE, [way]: async (...a) => { sent.push(a); return yes({ locationId: SECOND }); } }, deps = { state: w.state, makeGw: () => gw };
    refused(await use({ ...w, deps }, {}, async (g) => { assert.equal(g.loc, MINE); return g[way]('POST', `/things/${OTHER}`, {}); }), /the path of this POST request/); assert.equal(sent.length, 0, way);
    const r = await use({ ...w, deps }, {}, async (g) => g[way]('GET', '/things')); refused(r, /belongs to another account/);
  }
  const w = await loaded(world()); assert.equal((await use(w, {}, async (gw) => gw.call('PUT', '/upload', `a text about ${OTHER}`, { signedUpload: true }))).ok, true); refused(await use(w, {}, async (gw) => gw.call('PUT', '/upload', `a text about ${OTHER}`)), /the body/);
});

test('rows that are accounts of others are refused on every route, also when the call names no account', async () => {
  const w = await loaded(world({ answer: () => yes({ accounts: [{ id: MINE }, { id: OTHER }] }) })), r = await use(w, {}, async (gw) => (await gw.call('GET', '/users/U1/accounts')).json); refused(r, /rows of another account/); assert.doesNotMatch(r.remediation, /Call again with the locationId/);
  const two = (owner) => world({ allowed: [MINE, SECOND], answer: () => yes({ locationId: owner }) }), read = async (gw) => gw.call('GET', '/things/x'); assert.equal((await use(two(SECOND), { locationId: undefined }, read)).ok, true); refused(await use(two(OTHER), { locationId: undefined }, read));
});

// ---- what is stored already ----
test('an old id of another account in our own stored object stays possible to save; one that the call adds is refused', async () => {
  const page = { locationId: MINE, id: THING, images: [{ src: `https://files.invalid/${OTHER}/a.png` }] }, answer = (m) => (m === 'GET' ? yes(page) : undefined), save = (body, path = `/things/${THING}`) => async (gw) => { await gw.call('GET', `/things/${THING}`); return gw.call('PUT', path, body); };
  const go = async (args, run) => { const w = await loaded(world({ answer })); return [await use(w, args, run), w]; };
  let [r, w] = await go({}, save({ ...page, title: 'New' })); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent(), 1);
  [r, w] = await go({ spec: { images: page.images } }, save({ ...page, title: 'New' })); assert.equal(r.ok, true, 'the caller sends back what is stored');
  [r, w] = await go({}, save({ ...page, images: [...page.images, { src: `https://files.invalid/${NEW}/b.png` }] })); refused(r, /the stored object did not hold it/); assert.equal(w.sent(), 0);
  [r, w] = await go({}, save({ images: page.images }, '/things/Thing000000000000002')); refused(r, /did not hold it/); assert.equal(w.sent(), 0, 'it is stored in another object');
  [r, w] = await go({}, async (gw) => gw.call('PUT', `/things/${THING}`, page)); refused(r, /did not hold it/); assert.equal(w.sent(), 0, 'nobody has read the object');
  const rows = await loaded(world({ answer: (m) => (m === 'GET' ? yes({ rows: [{ locationId: MINE, ...page }, { locationId: MINE, id: 'Thing000000000000002' }] }) : undefined) })), list = (id) => async (gw) => { await gw.call('GET', '/things'); return gw.call('PUT', `/things/${id}`, { images: page.images }); };
  assert.equal((await use(rows, {}, list(THING))).ok, true, 'the row of this object holds it'); refused(await use(rows, {}, list('Thing000000000000002')), /did not hold it/);
});

test('stored already: an answer that does not repeat the id of the object, a list of steps, and a write of raw_request', async () => {
  const parts = [{ src: `https://files.invalid/${OTHER}/a.png` }], w = () => loaded(world({ answer: (m) => (m === 'GET' ? yes({ parts }) : undefined) })), save = async (gw, { spec }) => { await gw.call('GET', `/things/${THING}`); return gw.call('PUT', `/things/${THING}`, { parts: spec }); };
  assert.equal((await use(await w(), { spec: parts }, save)).ok, true); refused(await use(await w(), { spec: [{ src: NEW }] }, save), /did not hold it/);
  const raw = { tool: { name: 'raw_request', inputSchema: z.object({ locationId: z.string(), body: z.any() }) }, readOf: () => true }, put = (path) => async (gw, { body }) => gw.call('PUT', path, typeof body === 'string' ? JSON.parse(body) : body);
  for (const body of [{ parts }, JSON.stringify({ parts })]) for (const path of [`/things/${THING}`, `/things/${MINE}/${THING}`]) { const x = await w(); assert.equal((await use(x, { body }, put(path), raw)).ok, true, path); assert.deepEqual(x.calls.map((c) => c.method), ['GET', 'PUT']); }
  for (const more of [{ readOf: () => false }, { tool: TOOL, readOf: () => true }]) { const x = await w(); await use(x, {}, async (gw) => gw.call('PUT', `/things/${THING}`, { a: 1 }), { ...raw, ...more }); assert.deepEqual(x.calls.map((c) => c.method), ['PUT']); }
  const shop = { business: { logo: parts[0].src } }, own = (verb, path) => async (gw) => { await gw.call('GET', path); return gw.call(verb, path, shop); }, a = () => loaded(world({ answer: (m) => (m === 'GET' ? yes({ location: shop }) : undefined) }));
  assert.equal((await use(await a(), {}, own('PUT', `/locations/${MINE}`))).ok, true, 'the account itself is the object'); refused(await use(await a(), {}, own('POST', `/things/${MINE}`)), /did not hold it/); refused(await use(await a(), {}, own('PUT', '/things')), /did not hold it/);
  const x = await w(), r = await use(x, { spec: { note: NEW } }, async (gw) => { await gw.call('PUT', `/things/${THING}`, { a: 1 }); return 'saved without the note'; }); assert.equal(r.ok, true, 'the write did not carry it'); assert.equal(r.otherAccount, undefined);
});

// ---- time, and a list that does not come ----
const slow = (ms, then) => () => new Promise((done) => setTimeout(() => done(then), ms));
test('a read goes on when the list is late; a write waits for it', async () => {
  const late = world({ list: slow(200, yes(LIST)) }); let t = Date.now(); const r = await use(late, { thingId: THING }, async (gw) => (await gw.call('GET', `/things/${THING}`)).ok); assert.equal(r.ok, true); assert.ok(Date.now() - t < 150, 'no longer than the wait of a read');
  const write = world({ list: slow(120, yes(LIST)) }); t = Date.now(); refused(await use(write, { spec: { shop: OTHER } }, async (gw) => gw.call('PUT', '/things/1', { shop: OTHER })), /holds the id of another account/); assert.ok(Date.now() - t >= 110); assert.equal(write.sent(), 0);
});

test('a read that was sent before the list was there is looked at when it comes', async () => {
  const w = world({ list: slow(30, yes(LIST)), answer: () => yes({ secret: 'their text' }) }), r = await use(w, { thingId: OTHER }, async (gw) => (await gw.call('GET', `/things/${OTHER}`)).json); refused(r, /the argument thingId/); assert.doesNotMatch(JSON.stringify(r), /their text/);
});

test('the same for an id that the tool took from elsewhere, and for a POST that only reads', async () => {
  const w = world({ list: slow(30, yes(LIST)) }); refused(await use(w, {}, async (gw) => (await gw.call('GET', `/things/${OTHER}`)).json), /the path of this GET request/);
  const late = world({ list: slow(200, yes(LIST)) }), t = Date.now(); assert.equal((await use(late, { thingId: THING }, async (gw) => gw.call('POST', '/things/search', { id: THING }), { isRead: (m, path) => m === 'POST' && path === '/things/search' })).ok, true); assert.ok(Date.now() - t < 150, 'it does not wait as a write does');
});

test('another login has another list, also when the call holds no id', async () => {
  const w = world({ list: () => yes({ hit: [{ count: 2 }], locations: [MINE, w.login.uid === 'U1' ? OTHER : NEW].map((_id) => ({ _id })) }) }); await loaded(w); w.login.uid = 'U2';
  refused(await use(w, {}, async (gw) => gw.call('PUT', '/things/1', { shop: NEW })), /\(shop\)/); assert.equal(w.lists.length, 2);
});

test('auth_status tells of a part of a list, and an error of the list shows no id', async () => {
  const part = world({ list: () => yes({ ...LIST, hit: [{ count: 9 }] }) }); await loaded(part); assert.match(otherAccountsStatus(part.state).note, /a part of the list/);
  const bad = world({ list: () => { throw new Error(`no such thing ${OTHER}`); } }); await use(bad, { thingId: THING }, async (gw) => gw.call('PUT', `/things/${THING}`, {})); const s = otherAccountsStatus(bad.state); assert.match(s.why, /no such thing …/); assert.doesNotMatch(JSON.stringify(s), /LocOther/);
});

test('no list: the rest goes on, auth_status says it, and it is tried again after some minutes only', async () => {
  let now = 1e6; const w = world({ list: () => no(500) }), clock = () => now, write = () => use(w, { thingId: THING }, async (gw) => gw.call('PUT', `/things/${THING}`, { a: 1 }), { clock });
  assert.equal((await write()).ok, true); await write(); assert.equal(w.lists.length, 1); const s = otherAccountsStatus(w.state); assert.equal(s.layer, 'off'); assert.match(s.why, /HTTP 500.*stay on/); now += 6 * 60_000; await write(); assert.equal(w.lists.length, 2);
  const never = world({ list: () => new Promise(() => {}) }), t = Date.now(); assert.equal((await use(never, { thingId: THING }, async (gw) => gw.call('PUT', `/things/${THING}`, { a: 1 }))).ok, true); assert.ok(Date.now() - t < 2000); assert.match(otherAccountsStatus(never.state).why, /no answer in time/);
});

test('an unbound server stays as it is, and so does a tool that names no account', () => {
  const w = world({ allowed: null }); assert.equal(guardCall({ tool: TOOL, args: { locationId: MINE }, deps: w.deps }), null); assert.equal(otherAccountsStatus(w.state).layer, 'off'); assert.equal(guardCall({ tool: { name: 'x', inputSchema: z.object({ a: z.string() }) }, args: {}, deps: world().deps }), null);
});

// ---- through the server ----
function server(w) { const tools = {}; registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, { ...w.deps, sleep: async () => {}, rereadOptions: { tries: 2, delays: [0, 0], sleep: async () => {} } }); return async (n, args) => JSON.parse((await tools[n]({ ...(n === 'auth_status' ? {} : { locationId: MINE }), ...args })).content[0].text); }
test('raw_request: a write by id reads first whose object it is, when the call does not name the account', async () => {
  const of = (owner) => world({ answer: (m) => (m === 'GET' ? yes({ calendar: { id: THING, locationId: owner } }) : undefined) }), put = (w, more = {}) => server(w)('raw_request', { method: 'PUT', path: `/calendars/${THING}`, host: 'ai', body: { eventColor: '#ffffff' }, confirm: true, ...more });
  let w = of(OTHER); refused(await put(w), /belongs to another account/); assert.equal(w.sent(), 0);
  w = of(MINE); assert.equal((await put(w)).ok, true); assert.deepEqual(w.calls.map((c) => c.method), ['GET', 'PUT']);
  w = of(MINE); assert.equal((await put(w, { body: { locationId: MINE, eventColor: '#ffffff' } })).ok, true); assert.deepEqual(w.calls.map((c) => c.method), ['GET', 'PUT'], 'an account in the body does not say whose the object is');
  w = of(OTHER); refused(await put(w, { body: { locationId: MINE, eventColor: '#ffffff' } }), /belongs to another account/); assert.equal(w.sent(), 0);
  const raw = { name: 'raw_request', inputSchema: TOOL.inputSchema }, send = async (path) => { const x = of(MINE); await use(x, {}, async (gw) => gw.call('PUT', path, { a: 1 }), { tool: raw, readOf: () => true }); return x.calls.map((c) => c.method); };
  assert.deepEqual(await send(`/things/${MINE}/${THING}`), ['PUT'], 'the path says whose it is'); assert.deepEqual(await send('/workflow/oauth2/update-token-of-now'), ['PUT'], 'no object in the path');
  for (const id of [THING, 'Thing00000000000000%301', '1234567', '3f2b8a10-1111-4222-8333-444455556666']) assert.deepEqual(await send(`/things/${id}/name`), ['GET', 'PUT'], id);
  w = world({ answer: (m) => (m === 'GET' ? no(404) : undefined) }); assert.equal((await put(w)).ok, true, 'a read that fails proves nothing');
  w = of(OTHER); refused(await server(w)('raw_request', { method: 'DELETE', path: `/calendars/${THING}`, host: 'ai', confirm: true }), /belongs to another account/); assert.equal(w.sent(), 0);
});

test('the tools of the order: a form, an agent, a funnel and a smart list of another account', async () => {
  const theirs = (m, path) => (m !== 'GET' ? undefined : yes(/forms/.test(path) ? { form: { _id: THING, locationId: OTHER, name: 'Theirs', formData: { form: { fields: [] } } } } : /funnel/.test(path) ? { _id: THING, id: THING, locationId: OTHER, name: 'Theirs', steps: [] } : /employees/.test(path) ? { id: THING, locationId: OTHER, name: 'Theirs' } : { list: { id: THING, locationId: OTHER, name: 'Theirs' }, smartList: { id: THING, locationId: OTHER, name: 'Theirs' } }));
  for (const [name, args] of [['get_form', { formId: THING }], ['update_form_data', { formId: THING, name: 'Mine', confirm: true }], ['update_convai_agent', { agentId: THING, spec: { name: 'Mine' }, confirm: true }], ['get_funnel', { funnelId: THING }], ['edit_funnel', { op: 'rename-funnel', funnelId: THING, name: 'Mine', confirm: true }], ['check_smart_lists', { listId: THING }]]) {
    const w = world({ answer: theirs }), r = await server(w)(name, args); if (r.code !== 'VALIDATION_FAILED') refused(r); assert.notEqual(r.ok, true, name); assert.equal(w.sent(), 0, name); assert.doesNotMatch(JSON.stringify(r), /Theirs/, name);
  }
});

test('auth_status says if the other accounts are known, without an id', async () => {
  const w = await loaded(world()), status = (await server(w)('auth_status', {})); assert.deepEqual(status.data.otherAccounts, { layer: 'on', known: 3 }); assert.doesNotMatch(JSON.stringify(status), /LocOther/); assert.equal((await server(world({ allowed: null }))('auth_status', {})).data.otherAccounts.layer, 'off');
});
