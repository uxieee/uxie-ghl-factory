// bl-1578: a server that is bound to one sub-account does not touch another one, also not by the id of an object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { guardCall, otherAccountsStatus, ownersIn, readAccounts } from '../core/foreign-accounts.mjs';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const MINE = 'LocMine0000000000001', SECOND = 'LocMine0000000000002', OTHER = 'LocOther000000000003', NEW = 'LocOther000000000004', THING = 'Thing000000000000001', NUMBER = '9'.repeat(20);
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
async function use(w, args, run, { tool = TOOL, args: extra, ...more } = {}) {
  const all = { locationId: MINE, ...extra, ...args }, g = guardCall({ tool, args: all, deps: w.deps, waits: QUICK, ...more }); assert.ok(g);
  const stopped = g.before(); if (stopped) return stopped;
  let r; try { r = { ok: true, data: await run(g.deps.makeGw({ loc: all.locationId, state: w.state }), all, g.deps) }; } catch (e) { r = { ok: false, code: e.code, detail: e.detail ?? e.message, remediation: e.remediation }; }
  return g.after(r);
}
/** A catalogue that knows a GET for every path; one that knows only the listed ones ("/things/{id}"). */
const any = (method, path) => path.split('?')[0].split('/').map((p) => (/^(?:\d+|(?=.*\d)[\w%-]{7,})$/.test(p) ? '{x}' : p)).join('/'), only = (...known) => (method, path) => known.find((k) => method === 'GET' && k.split('/').length === path.split('?')[0].split('/').length && k.split('/').every((p, i) => p.startsWith('{') || p === path.split('?')[0].split('/')[i])) ?? null;
const RAW = { name: 'raw_request', inputSchema: z.object({ locationId: z.string(), body: z.any(), ownerUnknown: z.string().optional() }) };
const loaded = async (w) => { await use(w, { thingId: THING }, async (gw) => gw.call('PUT', '/warm-up', {})); w.calls.length = 0; assert.equal(otherAccountsStatus(w.state).layer, 'on'); return w; };
const refused = (r, text = /./, code = 'LOCATION_FORBIDDEN') => { assert.equal(r.ok, false, JSON.stringify(r)); assert.equal(r.code, code); assert.match(r.detail, text); assert.match(r.remediation, /bound to the account of this folder.*open the folder of that client.*internal-connect/s); assert.doesNotMatch(JSON.stringify(r), /LocOther|LocMine/); };
const readThenWrite = async (gw) => { const r = await gw.call('GET', `/things/${THING}`); await gw.call('PUT', `/things/${THING}`, { name: 'New' }); return r.json; };

// ---- the answer says whose it is ----
test('ownersIn: the record at the top, in an envelope, and the rows of a list; not an old id deep inside', () => {
  for (const json of [{ locationId: MINE }, { location_id: MINE }, { altId: MINE, altType: 'location' }, { altId: MINE }, { alt_id: MINE }, { thing: { locationId: MINE } }, [{ locationId: MINE }], { rows: [{ locationId: MINE }] }, { data: { rows: [{ altId: MINE }] } }, { result: { rows: [{ altId: MINE }] } }]) assert.deepEqual(ownersIn(json), [MINE], JSON.stringify(json));
  for (const json of [null, 'x', {}, { altId: MINE, altType: 'company' }, { locationId: 'default' }, { locationId: NUMBER }, { locationId: null }, { workflowData: { templates: [{ attributes: { locationId: OTHER } }] } }, { thing: { parts: { inner: { locationId: OTHER } } } }]) assert.deepEqual(ownersIn(json), [], JSON.stringify(json));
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
  for (const path of ['/%6Cocations/search?limit=1', '/locations//search', '/locations/search/']) refused(await use(world({ answer: () => yes({ locations: [{ _id: OTHER, name: 'their name' }] }) }), {}, async (gw) => (await gw.call('GET', path)).json), /rows of another account/);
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
  const none = world(); await use(none, { cursor: `at=0123456789abcdef&q=%22${'B'.repeat(19)}%22` }, async () => 1); assert.deepEqual(none.lists, [], 'the 22 of %22 is no part of an id');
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
  const parts = [{ from: `shop-${OTHER}` }], w = () => loaded(world({ answer: (m) => (m === 'GET' ? yes({ parts }) : undefined) })), save = async (gw, { spec }) => { await gw.call('GET', `/things/${THING}`); return gw.call('PUT', `/things/${THING}`, { parts: spec }); };
  assert.equal((await use(await w(), { spec: parts }, save)).ok, true); refused(await use(await w(), { spec: [{ from: NEW }] }, save), /did not hold it/);
  const raw = { tool: RAW, rowOf: any, args: { ownerUnknown: 'checked' } }, put = (path) => async (gw, { body }) => gw.call('PUT', path, typeof body === 'string' ? JSON.parse(body) : body);
  for (const body of [{ parts }, JSON.stringify({ parts })]) for (const path of [`/things/${THING}`, `/things/${MINE}/${THING}`]) { const x = await w(); assert.equal((await use(x, { body }, put(path), raw)).ok, true, path); assert.deepEqual(x.calls.map((c) => c.method), ['GET', 'PUT']); }
  for (const more of [{ rowOf: () => null }, { tool: TOOL }]) { const x = await w(); await use(x, {}, async (gw) => gw.call('PUT', `/things/${THING}`, { a: 1 }), { ...raw, ...more }); assert.deepEqual(x.calls.map((c) => c.method), ['PUT']); }
  const shop = { business: { logo: parts[0].from } }, own = (verb, path) => async (gw) => { await gw.call('GET', path); return gw.call(verb, path, shop); }, a = () => loaded(world({ answer: (m) => (m === 'GET' ? yes({ location: shop }) : undefined) }));
  assert.equal((await use(await a(), {}, own('PUT', `/locations/${MINE}`))).ok, true, 'the account itself is the object'); refused(await use(await a(), {}, own('POST', `/things/${MINE}`)), /did not hold it/); refused(await use(await a(), {}, own('PUT', '/things')), /did not hold it/); refused(await use(await a(), {}, async (gw) => { await gw.call('GET', `/locations/${MINE}`); return gw.call('PUT', `/locations/${MINE}`, { business: { owner: OTHER } }); }), /did not hold it/);
  const x = await w(), r = await use(x, { spec: { note: NEW } }, async (gw) => { await gw.call('PUT', `/things/${THING}`, { a: 1 }); return 'saved without the note'; }); assert.equal(r.ok, true, 'the write did not carry it'); assert.equal(r.otherAccount, undefined);
});

// ---- time, and a list that does not come ----
const PATIENT = { waits: { ...QUICK, write: 5000 } }, slow = (ms, then) => () => new Promise((done) => setTimeout(() => done(then), ms));
test('a read goes on when the list is late; a write waits for it', async () => {
  const late = world({ list: slow(1500, yes(LIST)) }); let t = Date.now(); const r = await use(late, { thingId: THING }, async (gw) => (await gw.call('GET', `/things/${THING}`)).ok, PATIENT); assert.equal(r.ok, true); assert.ok(Date.now() - t < 1200, 'no longer than the wait of a read');
  const write = world({ list: slow(120, yes(LIST)) }); t = Date.now(); refused(await use(write, { spec: { shop: OTHER } }, async (gw) => gw.call('PUT', '/things/1', { shop: OTHER })), /holds the id of another account/); assert.ok(Date.now() - t >= 110); assert.equal(write.sent(), 0);
});

test('a read that was sent before the list was there is looked at when it comes', async () => {
  const w = world({ list: slow(30, yes(LIST)), answer: () => yes({ secret: 'their text' }) }), r = await use(w, { thingId: OTHER }, async (gw) => (await gw.call('GET', `/things/${OTHER}`)).json); refused(r, /the argument thingId/); assert.doesNotMatch(JSON.stringify(r), /their text/);
});

test('the same for an id that the tool took from elsewhere, and for a POST that only reads', async () => {
  const w = world({ list: slow(30, yes(LIST)) }); refused(await use(w, {}, async (gw) => (await gw.call('GET', `/things/${OTHER}`)).json), /the path of this GET request/);
  const late = world({ list: slow(1500, yes(LIST)) }), t = Date.now(); assert.equal((await use(late, { thingId: THING }, async (gw) => gw.call('POST', '/things/search', { id: THING }), { ...PATIENT, isRead: (m, path) => m === 'POST' && path === '/things/search' })).ok, true); assert.ok(Date.now() - t < 1200, 'it does not wait as a write does');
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
  const raw = { name: 'raw_request', inputSchema: TOOL.inputSchema }, send = async (path) => { const x = of(MINE); await use(x, {}, async (gw) => gw.call('PUT', path, { a: 1 }), { tool: raw, rowOf: any, args: { ownerUnknown: 'checked' } }); return x.calls.map((c) => c.method); };
  assert.deepEqual(await send(`/things/${MINE}/${THING}`), ['GET', 'PUT'], 'our account in the path is no proof'); assert.deepEqual(await send(`/things/${MINE}`), ['PUT'], 'no object beside the account'); assert.deepEqual(await send('/workflow/oauth2/update-token-of-now'), ['PUT'], 'no object in the path');
  for (const id of [THING, 'Thing00000000000000%301', '1234567', '3f2b8a10-1111-4222-8333-444455556666']) assert.deepEqual(await send(`/things/${id}/name`), ['GET', 'PUT'], id);
  w = world({ answer: (m) => (m === 'GET' ? no(404) : undefined) }); const lost = await put(w); assert.match(lost.detail, /nobody can say whose object/, 'a read that fails proves nothing'); assert.equal(w.sent(), 0); assert.equal((await put(w, { ownerUnknown: 'checked' })).ok, true);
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

// ---- the second round: what an attack got through (point 1 to 6 of the check) ----
const whose = (owner, more = {}) => (method, path) => (method === 'GET' ? yes(path.split('?')[0] === `/things/${THING}` ? { thing: { id: THING, ...(owner ? { locationId: owner } : {}) } } : more[path.split('?')[0]] ?? {}) : undefined), methods = (w) => w.calls.map((c) => `${c.method} ${c.path}`);
const rawWrite = (w, path, { method = 'PUT', body = { a: 1 }, ...more } = {}) => use(w, { body }, async (gw) => gw.call(method, path, body), { tool: RAW, rowOf: only('/things/{id}', '/things/{id}/price', '/shops/{shop}/things/{id}'), ...more });
test('1. a raw write without its own GET reads the nearest object above it, also when the GET of the path itself does not say whose it is', async () => {
  for (const [method, tail] of [['DELETE', '/tags'], ['POST', '/tags'], ['PUT', '/steps/7'], ['PUT', '/price']]) {
    let w = world({ answer: whose(OTHER) }); refused(await rawWrite(w, `/things/${THING}${tail}`, { method }), /belongs to another account/); assert.equal(w.sent(), 0, tail); assert.ok(methods(w).at(-1) === `GET /things/${THING}`, methods(w).join());
    w = world({ answer: whose(MINE) }); assert.equal((await rawWrite(w, `/things/${THING}${tail}`, { method })).ok, true); assert.equal(w.sent(), 1, tail);
  }
});

test('1. our own account in the path is no proof: a foreign object is refused, and an object without an owner goes on', async () => {
  const path = `/shops/${MINE}/things/${THING}`, at = (owner) => (m) => (m === 'GET' ? yes({ id: THING, ...(owner ? { locationId: owner } : {}) }) : undefined);
  let w = world({ answer: at(OTHER) }); refused(await rawWrite(w, path), /belongs to another account/); assert.equal(w.sent(), 0); w = world({ answer: at(null) }); assert.equal((await rawWrite(w, path)).ok, true); assert.deepEqual(w.calls.map((c) => c.method), ['GET', 'PUT']);
});

test('1. an id of another account is named as such, before anybody is asked whose object it is', async () => {
  for (const [path, body, where] of [[`/x/${OTHER}`, { a: 1 }, /the path of this PUT/], [`/things/${THING}?shop=${OTHER}`, { a: 1 }, /"shop" in the query/], [`/other/${THING}`, { shop: OTHER }, /the body of this PUT.*\(shop\)/]]) for (const warm of [true, false]) { const w = world(); if (warm) await loaded(w); refused(await rawWrite(w, path, { body }), warm ? /holds the id of another account/ : where); assert.equal(w.sent(), 0); if (path.includes(OTHER)) assert.deepEqual(w.calls, [], 'and nothing was asked'); }
});

test('2. an account id with letters only is one too: the very first write to it does not leave', async () => {
  const letters = 'LocOtherNoDigitsHere', small = 'locothernodigitshere', list = () => yes({ hit: [{ count: 3 }], locations: [MINE, letters, small].map((_id) => ({ _id })) });
  for (const id of [letters, small]) for (const go of [async (gw) => gw.call('PUT', `/x/${id}`, { a: 1 }), async (gw) => gw.call('PUT', '/x/1', { shop: id })]) { const w = world({ list }); refused(await use(w, {}, go), /id of another account/); assert.equal(w.sent(), 0); }
  const w = world({ list }); await use(w, { thingId: NUMBER }, async () => 1); assert.deepEqual(w.lists, [], 'a plain number is no account');
});

test('3. an object id with letters only is read first like every other', async () => {
  const id = 'ThingWithoutAnyDigit', w = world({ answer: (m) => (m === 'GET' ? yes({ id, locationId: OTHER }) : undefined) }); refused(await rawWrite(w, `/things/${id}`), /belongs to another account/); assert.equal(w.sent(), 0);
  const host = world(); assert.match((await rawWrite(host, '/domains/send.example.com', { rowOf: (m, p) => (m === 'PUT' ? '/domains/{domain}' : null) })).detail, /whose object/); assert.equal(host.sent(), 0, 'the catalogue says that this part is an object');
});

test('4. "stored already" counts for the object of the path and for the same place in it, and for nothing else', async () => {
  const read = (path) => async (gw) => gw.call('GET', path), own = (m) => (m === 'GET' ? yes({ thing: { locationId: MINE, id: THING, images: [{ from: OTHER }], shop: { source: OTHER } } }) : undefined), T2 = 'Thing000000000000002', then = (method, path, body, first = `/things/${THING}`) => async (gw) => { await read(first)(gw); return gw.call(method, path, body); };
  const go = async (run, answer = own) => { const w = await loaded(world({ answer })); return [await use(w, {}, run), w.sent()]; };
  for (const [what, run, answer] of [
    ['another field of the same object', then('PUT', `/things/${THING}`, { owner: OTHER })], ['the known place, and a new one beside it', then('PUT', `/things/${THING}`, { images: [{ from: OTHER }], owner: OTHER })], ['a known name inside another one', then('PUT', `/things/${THING}`, { share: { source: OTHER } }), (m) => (m === 'GET' ? yes({ locationId: MINE, id: THING, source: OTHER }) : undefined)], ['a part of the object that was read', then('PUT', `/things/${THING}/parts/${T2}`, { images: [{ from: OTHER }] })],
    ['the account of the object', then('PUT', `/things/${THING}`, { source: OTHER })], ['one word less', then('PUT', `/things/${THING}`, { from: OTHER })],
    ['another object, the body names the one that was read', then('PUT', `/things/${T2}`, { parentId: THING, images: [{ from: OTHER }] })], ['a new object that names it', then('POST', '/things', { copyOf: THING, images: [{ from: OTHER }] })], ['another object, the query names it', then('PUT', `/things/${T2}?from=${THING}`, { images: [{ from: OTHER }] })],
    ['a folder that both name', then('PUT', `/things/${T2}`, { folderId: 'Folder00000000000001', from: OTHER }, '/things?folderId=Folder00000000000001'), (m) => (m === 'GET' ? yes({ rows: [{ locationId: MINE, id: THING, from: OTHER }] }) : undefined)], ['a long word that both hold', then('PUT', `/things/${T2}`, { type: 'workflow_email_template', from: OTHER }, '/things?type=workflow_email_template'), (m) => (m === 'GET' ? yes({ rows: [{ locationId: MINE, id: THING, from: OTHER }] }) : undefined)],
  ]) { const [r, sent] = await go(run, answer); refused(r, /did not hold it/); assert.equal(sent, 0, what); }
  for (const [what, body] of [['as it was read', { images: [{ from: OTHER }, { from: 'x' }] }], ['in an envelope', { thing: { images: [{ from: OTHER }], shop: { source: OTHER } } }]]) assert.equal((await go(then('PUT', `/things/${THING}`, body)))[0].ok, true, what);
  assert.equal((await go(then('POST', `/things/${THING}`, { shop: { source: OTHER } })))[0].ok, true, 'a POST on the object itself'); refused((await go(then('POST', `/things/${THING}/copy`, { shop: { source: OTHER } })))[0], /did not hold it/);
  const page = (m, path) => (m === 'GET' ? yes(path.startsWith('/page/data') ? { sections: [{ box: { from: OTHER } }] } : {}) : undefined); assert.equal((await go(async (gw) => { await gw.call('GET', `/page/data?pageId=${THING}`); return gw.call('POST', `/autosave/${THING}`, { pageData: { sections: [{ box: { from: OTHER } }] } }); }, page))[0].ok, true, 'the content of a page has its own read');
});

test('5. the address of a picture of another account is no access to it: allowed in arguments and bodies, never in a path or a query', async () => {
  const PICS = [`https://storage.googleapis.com/msgsndr/${OTHER}/media/a.png`, `https://assets.cdn.filesafe.space/${OTHER}/media/a.png`, `https:\\/\\/storage.googleapis.com\\/msgsndr\\/${OTHER}\\/media`, encodeURIComponent(`https://assets.cdn.filesafe.space/${OTHER}/media/a.png`)];
  for (const pic of PICS) { const w = await loaded(world()); assert.equal((await use(w, { thingId: pic, spec: { html: `<img src="${pic}">` } }, async (gw, a) => gw.call('POST', '/things', a.spec))).ok, true, pic); assert.equal(w.sent(), 1); }
  const w = await loaded(world()), pic = PICS[0]; for (const run of [async (gw) => gw.call('GET', `/x/msgsndr/${OTHER}/a`), async (gw) => gw.call('GET', `/x?u=${pic}`)]) refused(await use(w, {}, run), /the (path|query)|in the query/);
  for (const text of [`msgsndr/${OTHER}`, `/msgsndr/${OTHER}?a`, `/msgsndr/${OTHER}x/`, `msgsndr-${OTHER}/`, `https://x.invalid/${OTHER}/a.png`, `${pic}?for=${OTHER}`]) refused(await use(w, {}, async (gw) => gw.call('PUT', '/things/1', { a: text })), /the body/); const cold = world(); await use(cold, { spec: pic }, async () => 1); assert.deepEqual(cold.lists, [], 'and it asks for no list');
});

test('6. a snapshot that was made from an account outside the limit: its workflows are "unknown", and nobody asks that account', async () => {
  const FLOW = 'Workflow000000000001', SNAP = 'Snapshot000000000001', answer = (source) => (m, path) => (/^\/snapshots\/locations\/C1\?/.test(path) ? yes({ data: [MINE, SECOND].map((id) => ({ id, locationName: 'Shop' })), meta: { hasNext: false } }) : /get_assets\?/.test(path) ? yes({ data: { workflow: [{ id: FLOW }] } }) : /^\/snapshots\/v2\/C1\?/.test(path) ? yes({ snapshots: [{ _id: SNAP, locationId: source }] }) : path.startsWith(`/workflow/${source}/${FLOW}`) ? yes({ _id: FLOW, locationId: source, status: 'draft', name: 'Flow', workflowData: { templates: [] } }) : undefined);
  for (const [source, asked] of [[MINE, true], [OTHER, false]]) for (const warm of [true, false]) { const w = world({ allowed: [MINE, SECOND], answer: answer(source) }); if (warm) await loaded(w); const r = await server(w)('push_snapshot', { snapshotId: SNAP, assets: { workflow: [FLOW] }, targetLocationIds: [SECOND], confirm: true }); assert.notEqual(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r)); assert.equal(w.calls.some((c) => c.path.includes(`/workflow/${source}/`)), asked); if (!asked) assert.match(JSON.stringify(r), new RegExp(`"undetermined(Workflows)?":\\["${FLOW}"\\]`)); assert.doesNotMatch(JSON.stringify(r), /LocOther/); }
});

test('after a stop no later request of the same call leaves', async () => {
  const w = world({ answer: (m, path) => (path === '/things/a' ? yes({ locationId: OTHER }) : undefined) }), r = await use(w, {}, async (gw, _, deps) => { for (const go of [() => gw.call('GET', '/things/a'), () => gw.call('POST', '/things', { name: 'made anyway' }), () => gw.call('GET', '/things/b'), () => deps.makeGw({ loc: MINE }).call('PUT', '/things/c', {})]) await go().catch(() => {}); return 'done'; });
  refused(r, /belongs to another account/); assert.deepEqual(methods(w), ['GET /things/a']);
});

test('a second page of the list that fails takes nothing away from the first, and is tried again later', async () => {
  let now = 1e6, broken = true; const list = (path) => (/skip=0/.test(path) ? yes({ hit: [{ count: 3 }], locations: [MINE, OTHER].map((_id) => ({ _id })) }) : broken ? no(429) : yes({ hit: [{ count: 3 }], locations: [{ _id: NEW }] })), clock = () => now;
  for (const l of [list, (path) => { if (/skip=2/.test(path)) throw new Error('lost'); return list(path); }]) { const w = world({ list: l }); refused(await use(w, {}, async (gw) => gw.call('PUT', '/things/1', { shop: OTHER }), { clock }), /id of another account/); const s = otherAccountsStatus(w.state); assert.equal(s.layer, 'on'); assert.match(s.note, /a part of the list/); }
  const w = world({ list }), go = (shop) => use(w, {}, async (gw) => gw.call('PUT', '/things/1', { shop }), { clock }); refused(await go(OTHER)); assert.equal((await go(NEW)).ok, true, 'nobody knows it yet'); broken = false; now += 6 * 60_000; refused(await go(NEW)); assert.equal(otherAccountsStatus(w.state).note, undefined); assert.equal(w.lists.length, 4, 'two pages each time, and nothing in between');
});

// ---- what this server has seen already ----
test('an object that came in an answer of our account needs no question and no further read', async () => {
  const seen = async (json, path = '/things', method = 'GET', body) => { const w = world({ answer: (m, p) => (p.split('?')[0] === path.split('?')[0] ? yes(json) : undefined) }); await use(w, {}, async (gw) => gw.call(method, path, body)); w.calls.length = 0; const r = await rawWrite(w, `/other/${THING}`); return [r.ok, w.calls.length]; };
  for (const json of [{ rows: [{ id: THING, locationId: MINE }] }, { _id: THING, locationId: MINE }, { thing: { id: THING, location_id: MINE } }, [{ id: THING, altId: MINE, altType: 'location' }]]) assert.deepEqual(await seen(json), [true, 1], JSON.stringify(json));
  assert.deepEqual(await seen({ id: THING, locationId: MINE }, '/things', 'POST', { name: 'x' }), [true, 1], 'the answer of a create');
  for (const [what, ...more] of [['deep inside', { rows: [{ id: 'x', locationId: MINE, parts: [{ id: THING }] }] }], ['a row that does not say it', { locationId: MINE, rows: [{ id: THING }] }], ['a list of many accounts', { rows: [{ id: THING, locationId: MINE }] }, '/snapshots/v2/C1'], ['the echo of a change', { id: THING, locationId: MINE }, `/x/${THING}`, 'PUT', { locationId: MINE }], ['a change that answers with another id', { id: THING, locationId: MINE }, '/x/Thing000000000000009', 'PUT', { locationId: MINE }], ['a POST behind an object', { id: THING, locationId: MINE }, '/x/Thing000000000000009/y', 'POST', { locationId: MINE }], ['the echo of a POST on the object', { id: THING, locationId: MINE }, `/x/${THING}`, 'POST', { locationId: MINE }]]) assert.equal((await seen(...more))[0], false, what);
  const two = world({ allowed: [MINE, SECOND], answer: (m) => (m === 'GET' ? yes({ id: THING, locationId: SECOND }) : undefined) }); await use(two, { locationId: SECOND }, async (gw) => gw.call('GET', `/things/${THING}`)); two.calls.length = 0; refused(await rawWrite(two, `/things/${THING}`), /another account than the one that the call names/); assert.equal(two.sent(), 0, 'it is of our other account');
});

test('it keeps the last 50,000 of them', async () => {
  const old = 'Old00000000000000001', rows = [THING, old, ...Array.from({ length: 49_998 }, (_, i) => `Row${i}`)].map((id) => ({ id, locationId: MINE })), w = world({ answer: (m, path) => (path === '/things' ? yes({ rows }) : path === '/again' ? yes({ id: THING, locationId: MINE }) : path === '/new' ? yes({ id: 'New1', locationId: MINE }) : undefined) });
  await use(w, {}, async (gw) => { for (const path of ['/things', '/again', '/new']) await gw.call('GET', path); }); assert.equal((await rawWrite(w, `/other/${THING}`)).ok, true, 'seen again: it stays'); assert.match((await rawWrite(w, `/other/${old}`)).detail, /whose object/, 'the oldest one goes');
});

test('a write that names two objects needs an owner that somebody has seen, for each of them', async () => {
  const T2 = 'Thing000000000000002', w = world({ answer: (m, path) => (path === '/things' ? yes({ rows: [{ id: THING, locationId: MINE }] }) : path === `/things/${THING}/parts/${T2}` ? yes({ id: T2, locationId: OTHER }) : undefined) });
  await use(w, {}, async (gw) => gw.call('GET', '/things')); refused(await rawWrite(w, `/things/${THING}/parts/${T2}/price`, { rowOf: any }), /belongs to another account/); assert.deepEqual(methods(w).slice(1), [`GET /things/${THING}/parts/${T2}/price`, `GET /things/${THING}/parts/${T2}`], 'the nearest object, not the first one');
  const silent = await rawWrite(world(), `/things/${THING}/parts/${T2}/price?mode=a`, { rowOf: any }); assert.match(silent.remediation, new RegExp(`GET /things/${THING}/parts/${T2} was asked`));
});

test('the first read of a raw write: it carries the query, and one that fails proves nothing', async () => {
  let w = world({ answer: whose(MINE) }); await rawWrite(w, `/things/${THING}?kind=a`); assert.equal(methods(w)[0], `GET /things/${THING}?kind=a`);
  for (const bad of [() => { throw new Error('lost'); }, () => ({ ok: false, status: 400, json: { locationId: MINE } })]) { w = world({ answer: (m) => (m === 'GET' ? bad() : undefined) }); assert.match((await rawWrite(w, `/things/${THING}`)).detail, /whose object/); assert.equal(w.sent(), 0); }
  const shop = { business: { logo: `shop-${OTHER}` } }; w = await loaded(world({ answer: (m) => (m === 'GET' ? yes({ location: shop }) : undefined) })); assert.equal((await rawWrite(w, `/locations/${MINE}`, { rowOf: any, body: shop })).ok, true, 'the account itself holds the id already'); assert.equal(w.sent(), 1);
});

test('a fixed word or number of a route is no object', async () => {
  const row = (m) => (m === 'POST' ? '/things/search/2' : null), found = { rows: [{ id: THING, locationId: MINE }] }, w = world({ answer: (m) => (m === 'POST' ? yes(found) : undefined) }); assert.equal((await rawWrite(w, '/things/search/2', { method: 'POST', rowOf: row })).ok, true); assert.deepEqual(methods(w), ['POST /things/search/2']); assert.equal((await rawWrite(world(), '/things/search/2/', { method: 'POST', rowOf: row })).ok, true);
  assert.equal((await rawWrite(w, `/other/${THING}`)).ok, true, 'and its rows are seen'); assert.match((await rawWrite(world(), '/things/search/2', { method: 'POST' })).detail, /whose object/, 'a number of a route that nobody knows can be one');
  assert.match((await rawWrite(world(), `/things/search%2F${THING}/2`, { method: 'POST', rowOf: () => '/things/{word}/2' })).detail, /whose object/, 'a hidden part shifts nothing');
});

test('a list without rows: the user of the login says it', async () => {
  const w = world({ list: (path) => yes(path.startsWith('/users/') ? { roles: { locationIds: [MINE, OTHER] } } : { message: 'ok' }) }); await loaded(w); assert.equal(otherAccountsStatus(w.state).known, 1);
});

// ---- the points of the automatic review ----
const T2 = 'Thing000000000000002', byPath = (answers) => (m, path) => (m === 'GET' && Object.hasOwn(answers, path.split('?')[0]) ? yes(answers[path.split('?')[0]]) : undefined), ASKS = /nobody can say whose object/;
test('review 1. the parts of a path are the ones that go over the wire; a part that nobody can judge is not "no object"', async () => {
  for (const path of [`/calendars/${THING}#/x`, '/calendars/groups?a=1#b', '/calendars#']) for (const method of ['PUT', 'GET']) { const w = world(), r = await server(w)('raw_request', { method, path, body: method === 'GET' ? undefined : { a: 1 }, confirm: true }); assert.equal(r.code, 'VALIDATION_FAILED', path); assert.match(r.detail, /#/); assert.match(r.remediation, /%23/); assert.deepEqual(w.calls, []); }
  const w = world({ answer: whose(OTHER) }); refused(await rawWrite(w, `/things/${THING}#/x`), /belongs to another account/); assert.deepEqual(methods(w), [`GET /things/${THING}`]);
  for (const part of ['Thing%C3%A9', 'a~b', 'short.id', 'x%23y', 'x%2Fy', 'x@y', 'a+b', 'x%20y']) { const x = world(); assert.match((await rawWrite(x, `/other/${part}`)).detail, ASKS, part); assert.equal(x.sent(), 0, part); } assert.equal((await rawWrite(world(), '/other/plain-words_only')).ok, true);
  const late = world(); refused(await use(late, {}, async (gw) => gw.call('PUT', `/x?a=1?b=${OTHER}`, { a: 1 })), /in the query/); assert.equal(late.sent(), 0, 'a second question mark hides nothing');
});

test('review 2. an answer is a proof only when every owner in it is an account of this call; on the routes of many accounts a foreign one is asked for', async () => {
  const path = `/snapshots/${THING}`, go = (owner, more = {}) => { const w = world({ allowed: [MINE, SECOND], answer: byPath({ [path]: { id: THING, locationId: owner } }) }); return [w, () => rawWrite(w, path, { rowOf: any, ...more })]; };
  for (const owner of [OTHER, SECOND]) { const [w, put] = go(owner); assert.match((await put()).detail, ASKS); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(await put()), /Loc(?:Other|Mine)/); assert.equal((await go(owner, { args: { ownerUnknown: 'checked' } })[1]()).ok, true); }
  const [w, put] = go(MINE); assert.equal((await put()).ok, true); assert.match((await rawWrite(w, `/other/${THING}`)).detail, ASKS, 'nothing is remembered from there');
  const inside = `/snapshots/${MINE}/${THING}`, x = world({ answer: byPath({ [inside]: { id: THING, locationId: OTHER } }) }); assert.match((await rawWrite(x, inside, { rowOf: any })).detail, ASKS); assert.equal(x.sent(), 0);
});

test('review 3. the objects that the query and the fields of a raw write name', async () => {
  const post = (w, body, more = {}) => rawWrite(w, '/copies', { method: 'POST', body, ...more }), sent = async (body, more) => { const w = world(), r = await post(w, body, more); return [r, w]; };
  for (const body of [{ templateId: T2 }, { template_id: T2 }, { id: T2 }, { _id: T2 }, { ids: [T2] }, { contactIds: ['x', T2] }, { templateId: { id: T2 } }, [{ templateId: T2 }], { templateId: 123456 }, { templateId: ' ' + T2 + ' ' }, { templateId: '3f2b8a10-1111-4222-8333-444455556666' }]) { const [r, w] = await sent(body); assert.match(r.detail ?? '', ASKS, JSON.stringify(body)); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), new RegExp(T2)); }
  const [r, none] = await sent({ templateId: T2 }, { rowOf: any }); assert.deepEqual(none.calls, [], 'a list says nothing about it'); assert.doesNotMatch((await rawWrite(world(), `/other/${T2}`, { body: { id: T2 } })).detail, /"id"/, 'the path names it already'); assert.match(r.detail, /"templateId"/); assert.match(r.remediation, /list of this account.*ownerUnknown:"checked"/); const q = world(); assert.match((await rawWrite(q, `/copies?templateId=${T2}`, { method: 'POST' })).detail, ASKS); assert.equal(q.sent(), 0);
  for (const body of [{ locationId: MINE }, { companyId: 'Company0000000000001' }, { userId: 'User0000000000000001' }, { assignedTo: 'User0000000000000001' }, { templateId: 'default' }, { templateId: null }, { templateId: '' }, { order_id: 12 }, { valid: 'yes', note: `see ${T2}` }, { shopId: MINE }, { part: { templateId: T2 } }]) assert.equal((await sent(body))[0].ok, true, JSON.stringify(body));
  const once = world(); assert.match((await post(once, { templateId: T2 })).detail, ASKS); assert.equal((await post(once, { templateId: T2 }, { args: { ownerUnknown: 'checked' } })).ok, true);
  const known = world({ answer: byPath({ '/things': { rows: [{ id: T2, locationId: MINE }] } }) }); await use(known, {}, async (gw) => gw.call('GET', '/things')); assert.equal((await post(known, { templateId: T2 })).ok, true);
});

test('review 3. a field that the stored object holds already is no new object, and an object of another account is refused at any depth', async () => {
  const at = `/things/${THING}`, stored = { id: THING, locationId: MINE, productId: T2, parts: [{ stepId: T2 }] }, w = () => world({ answer: byPath({ [at]: stored }) }); assert.equal((await rawWrite(w(), at, { body: { ...stored, name: 'New' } })).ok, true); assert.match((await rawWrite(w(), at, { body: { categoryId: T2 } })).detail, ASKS); assert.match((await rawWrite(w(), at, { body: { productId: 'Thing000000000000003' } })).detail, ASKS);
  const listed = async (body, more = {}) => { const x = world({ answer: byPath({ '/things': { rows: [{ id: THING, locationId: MINE }] }, '/things/a': { id: T2, locationId: OTHER }, [at]: stored }) }); await use(x, {}, async (gw) => gw.call('GET', '/things')); if (more.alien) await use(x, {}, async (gw) => gw.call('GET', '/things/a')); return rawWrite(x, at, { body }); };
  assert.equal((await listed({ productId: T2 })).ok, true, 'the object is known, its field is read'); assert.equal((await listed({ parts: [{ stepId: T2 }] }, { alien: true })).ok, true, 'an old reference stays possible to save'); refused(await listed({ parts: [{ otherId: T2 }] }, { alien: true }), /parts\.otherId/);
  const seen = async (body, allowed = [MINE], owner = OTHER) => { const x = world({ allowed, answer: byPath({ '/things/a': { id: T2, locationId: owner } }) }); await use(x, { locationId: owner === OTHER ? MINE : owner }, async (gw) => gw.call('GET', '/things/a')); x.calls.length = 0; return [await rawWrite(x, '/copies', { method: 'POST', body, args: { ownerUnknown: 'checked' } }), x]; };
  for (const body of [{ templateId: T2 }, { part: [{ templateId: T2 }] }]) for (const more of [[], [[MINE, SECOND], SECOND]]) { const [r, x] = await seen(body, ...more); refused(r, /templateId.*object of another account/); assert.deepEqual(x.calls, []); }
  const x = world({ answer: byPath({ '/things/a': { id: T2, locationId: OTHER } }) }); await use(x, {}, async (gw) => gw.call('GET', '/things/a')); x.calls.length = 0; refused(await rawWrite(x, `/other/${T2}`, { args: { ownerUnknown: 'checked' } }), /object of another account/); assert.deepEqual(x.calls, []);
});

test('review 4. the answer of a POST that only repeats what was sent proves nothing', async () => {
  for (const [path, body] of [['/things', { parentId: THING }], ['/things', { a: { b: [`x ${THING}`] } }], [`/things?from=${THING}`, { a: 1 }]]) { const w = world({ answer: (m) => (m === 'POST' ? yes({ id: THING, locationId: MINE }) : undefined) }); await use(w, {}, async (gw) => gw.call('POST', path, body)); assert.match((await rawWrite(w, `/other/${THING}`)).detail, ASKS, path); }
});

test('review 5. the object at the top speaks for itself: what stands inside it is no proof, no alarm and no other place', async () => {
  const outer = world({ answer: byPath({ [`/things/${THING}`]: { locationId: MINE, data: { id: THING } } }) }); assert.equal((await rawWrite(outer, `/things/${THING}`)).ok, true, 'the envelope names the account');
  const both = world({ answer: byPath({ '/things/a': { id: THING, locationId: MINE, altId: OTHER } }) }); refused(await use(both, {}, async (gw) => gw.call('GET', '/things/a'))); assert.match((await rawWrite(both, `/other/${THING}`)).detail, ASKS, 'a record of two accounts is a proof of none');
  assert.deepEqual(ownersIn({ id: THING, locationId: MINE, calendar: { locationId: OTHER }, more: { steps: [{ a: { locationId: OTHER } }] } }), [MINE]); assert.deepEqual(ownersIn({ data: { id: THING, locationId: MINE, calendar: { locationId: OTHER } } }), [MINE]);
  assert.deepEqual(ownersIn({ id: THING, calendar: { locationId: OTHER } }), [OTHER], 'a top that names nobody: the inside is looked at'); assert.deepEqual(ownersIn({ id: THING, locationId: MINE, rows: [{ locationId: OTHER }] }), [MINE, OTHER], 'rows are rows');
  const at = `/things/${THING}`, inside = world({ answer: byPath({ [at]: { id: THING, calendar: { id: T2, locationId: MINE } } }) }); assert.match((await rawWrite(inside, at)).detail, ASKS); assert.equal(inside.sent(), 0);
  const own = { id: THING, locationId: MINE, shop: { source: OTHER } }, go = async (body) => { const w = await loaded(world({ answer: byPath({ [at]: own }) })); return use(w, {}, async (gw) => { await gw.call('GET', at); return gw.call('PUT', at, body); }); }; assert.equal((await go({ shop: { source: OTHER } })).ok, true); refused(await go({ source: OTHER }), /did not hold it/);
});

test('review 6. our own account in the path is enough only when a read answered and named nobody, and only the account of this call', async () => {
  const at = `/shops/${MINE}/things/${THING}`, silent = byPath({ [at]: { id: THING } }); assert.equal((await rawWrite(world({ answer: silent }), at)).ok, true);
  for (const [why, answer, more] of [['no read in the catalogue', silent, { rowOf: () => null }], ['the read failed', (m) => (m === 'GET' ? no(500) : undefined), {}], ['the read was lost', (m) => { if (m === 'GET') throw new Error('lost'); }, {}], ['no body', (m) => (m === 'GET' ? { ok: true, status: 200, json: null } : undefined), {}]]) { const w = world({ answer }); assert.match((await rawWrite(w, at, more)).detail, ASKS, why); assert.equal(w.sent(), 0, why); }
  const second = `/shops/${SECOND}/things/${THING}`, w = world({ allowed: [MINE, SECOND], answer: byPath({ [second]: { id: THING } }) }); assert.match((await rawWrite(w, second)).detail, ASKS); assert.equal(w.sent(), 0);
});

// ---- one list of odd values for every check of this file ----
const GONE = Symbol('gone'), ODD = { 'a missing key': () => GONE, null: () => null, 'an empty list': () => [], 'an empty map': () => ({}), 'a list around it': (v) => [v], 'a map around it': (v) => ({ id: v }), 'a number': () => 7, true: () => true, 'an empty text': () => '' }, withOdd = (o, key, v) => { const copy = { ...o, [key]: v }; if (v === GONE) delete copy[key]; return copy; };
test('odd values: none of them is a proof that an object is ours, and an account inside one is still seen', async () => {
  const at = `/things/${THING}`, wraps = ['a list around it', 'a map around it'];
  for (const [name, odd] of Object.entries(ODD)) for (const key of ['locationId', 'location_id', 'altId', 'alt_id']) {
    const w = world({ answer: byPath({ [at]: withOdd({ id: THING }, key, odd(OTHER)) }) }), r = await rawWrite(w, at); assert.equal(w.sent(), 0, `${key}: ${name}`); assert.match(r.detail, wraps.includes(name) ? /another account/ : ASKS, `${key}: ${name}`);
    const list = await use(world({ answer: () => yes({ rows: [{ id: T2, locationId: MINE }, withOdd({ id: THING }, key, odd(OTHER))] }) }), {}, async (gw) => (await gw.call('GET', '/things')).json); assert.equal(list.ok, !wraps.includes(name), `row ${key}: ${name}`);
  }
  for (const [name, odd] of Object.entries(ODD)) {
    const type = world({ answer: byPath({ [at]: withOdd({ id: THING, altId: OTHER }, 'altType', odd('location')) }) }); refused(await rawWrite(type, at), /belongs to another account/); assert.equal(type.sent(), 0, `altType: ${name}`);
    const id = world({ answer: byPath({ '/things': withOdd({ locationId: MINE }, 'id', odd(THING)) }) }); await use(id, {}, async (gw) => gw.call('GET', '/things')); assert.match((await rawWrite(id, `/other/${THING}`)).detail, ASKS, `id: ${name}`);
    const word = world(); assert.match((await rawWrite(word, `/other/${THING}`, { args: withOdd({}, 'ownerUnknown', odd('checked')) })).detail, ASKS, `ownerUnknown: ${name}`); assert.equal(word.sent(), 0);
    const field = world(), r = await rawWrite(field, '/copies', { method: 'POST', body: withOdd({ a: 1 }, 'templateId', odd(T2)) }); assert.equal(r.ok, !wraps.includes(name), `templateId: ${name}`);
    const shop = await loaded(world()), s = await use(shop, {}, async (gw) => gw.call('PUT', '/things', withOdd({ a: 1 }, 'shop', odd(OTHER)))); assert.equal(s.ok, !wraps.includes(name), `an account in the body: ${name}`); assert.equal(shop.sent(), wraps.includes(name) ? 0 : 1);
    const said = { ok: true, status: 200 }, answer = world({ answer: (m) => (m === 'GET' ? withOdd(said, 'json', odd({ id: THING, locationId: MINE })) : undefined) }); const a = await rawWrite(answer, at); assert.equal(a.ok, wraps.includes(name), `the whole answer: ${name}`);
  }
  for (const [name, odd] of Object.entries(ODD)) { const rows = withOdd({ hit: [{ count: 2 }] }, 'locations', odd({ _id: OTHER })), l = world({ list: (path) => yes(path.startsWith('/users/') ? { roles: { locationIds: [OTHER] } } : rows) }); refused(await use(l, {}, async (gw) => gw.call('PUT', '/things', { shop: OTHER })), /id of another account/); assert.equal(l.sent(), 0, `the list: ${name}`);
    const count = world({ list: () => yes(withOdd({ locations: [{ _id: OTHER }] }, 'hit', odd([{ count: 9 }]))) }); refused(await use(count, {}, async (gw) => gw.call('PUT', '/things', { shop: OTHER })), /id of another account/, undefined); }
});

// ---- the last round: the second automatic review (1 to 4) and the third attack (5 to 7) ----
const T3 = 'Thing000000000000003', create = (w, query, body = { a: 1 }, more = {}) => rawWrite(w, `/copies${query}`, { method: 'POST', body, ...more }), CHECKED = { args: { ownerUnknown: 'checked' } };
test('last 1. each pair of the query by itself: a key twice, lists, brackets, JSON and other separators', async () => {
  const json = encodeURIComponent(JSON.stringify({ and: [{ templateId: T2 }] }));
  for (const q of [`templateId=x&templateId=${T2}`, `templateId=${T2}&templateId=x`, `ids[]=${T2}`, `ids%5B%5D=${T2}`, `ids[0]=${T2}`, `ids[]=x&ids[]=${T2}`, `filter[templateId]=${T2}`, `filter%5BtemplateId%5D=${T2}`, `filter[0][templateId]=${T2}`, `filter.templateId=${T2}`, `[templateId]=${T2}`, `[]=${T2}`, `=${T2}`, `filter=${json}`, `a=1;templateId=${T2}`, `a=1?templateId=${T2}`, `contact=${T2}`, `${T2}=1`, T2, `ids=x,${T2}`, `contacts=x,${T2}`, `templateId={${T2}`, `filter={"templateId":"${T2}","q":"a?b"}`, `templateId=%54${T2.slice(1)}`]) {
    const w = world(), r = await create(w, `?${q}`); assert.match(r.detail ?? '', ASKS, q); assert.equal(w.sent(), 0, q); assert.doesNotMatch(JSON.stringify(r), new RegExp(T2.slice(1)), q); assert.equal((await create(w, `?${q}`, undefined, CHECKED)).ok, true, q);
    const theirs = world({ answer: byPath({ '/things/a': { id: T2, locationId: OTHER } }) }); await use(theirs, {}, async (gw) => gw.call('GET', '/things/a')); refused(await create(theirs, `?${q}`, undefined, CHECKED), /object of another account/); assert.equal(theirs.sent(), 0, q);
  }
  for (const q of ['ids[0]=123456', 'filter.templateId=123456', 'template_ids=123456']) assert.match((await create(world(), `?${q}`)).detail ?? '', ASKS, q);
  for (const q of ['', 'page=2&limit=20', '&&=', 'a=&b', 'ids[]=', 'ids[]=12', 'filter[name]=x', 'filter={"name":"x"}', 'filter={broken', 'type=workflow_email_template', `locationId=${MINE}`, `filter[locationId]=${MINE}`, 'userId=User0000000000000001', 'filter[userId]=User0000000000000001', 'q=%E0%A4%A']) assert.equal((await create(world(), `?${q}`)).ok, true, q);
});

test('last 2. ownerUnknown:"checked" counts for one call and is no proof for the next one', async () => {
  const w = world(), path = `/other/${THING}`; for (let i = 0; i < 2; i += 1) { assert.match((await rawWrite(w, path)).detail ?? '', ASKS); assert.equal((await rawWrite(w, path, CHECKED)).ok, true); assert.match((await create(w, '', { templateId: T2 })).detail ?? '', ASKS); assert.equal((await create(w, '', { templateId: T2 }, CHECKED)).ok, true); }
  const two = world({ allowed: [MINE, SECOND] }); await rawWrite(two, path, { args: { locationId: SECOND, ownerUnknown: 'checked' } }); assert.match((await rawWrite(two, path)).detail ?? '', ASKS, 'it says nothing about the other account either');
  assert.match((await rawWrite(w, path)).remediation, /this one call/);
});

test('last 3. our own account in the path is accepted only when the exact path answered with the object and named nobody', async () => {
  const path = `/shops/${MINE}/things/${THING}`, go = async (at, answers) => { const w = world({ answer: byPath(answers) }), r = await rawWrite(w, at); return [r, w]; };
  assert.equal((await go(path, { [path]: { id: THING } }))[0].ok, true); assert.equal((await go(path, { [path]: { data: { thing: { _id: THING } } } }))[0].ok, true);
  for (const tail of ['/price', '/tags']) { const [r, w] = await go(path + tail, { [path]: { id: THING } }); assert.match(r.detail ?? '', ASKS, `only the parent answered: ${tail}`); assert.equal(w.sent(), 0); assert.equal((await go(path + tail, { [path]: { id: THING, locationId: MINE } }))[0].ok, true, 'and names our account'); }
  const inner = `${path}/parts/${T2}`, rowOf = only('/shops/{shop}/things/{id}/parts/{part}', '/shops/{shop}/things/{id}'), front = async (thing) => { const w = world({ answer: byPath({ [inner]: { id: T2 }, [path]: thing }) }), r = await rawWrite(w, inner, { rowOf }); return [r, w]; };
  { const [r, w] = await front({ id: THING }); assert.match(r.detail ?? '', ASKS, 'the object in front is not shown by it'); assert.match(r.detail, /"things" in the path/); assert.equal(w.sent(), 0); assert.equal((await front({ id: THING, locationId: MINE }))[0].ok, true); refused((await front({ id: THING, locationId: OTHER }))[0], /belongs to another account/); }
  for (const json of [{}, [], { data: null }, { thing: null }, { thing: {} }, { id: T2 }, { things: [] }, { message: 'nothing here' }]) { const [r, w] = await go(path, { [path]: json }); assert.match(r.detail ?? '', ASKS, JSON.stringify(json)); assert.equal(w.sent(), 0); }
});

test('last 4. rows of another account in a list below our own object are not shown', async () => {
  const own = { id: THING, locationId: MINE }, row = { id: T2, locationId: OTHER, secret: 'their text' };
  for (const json of [{ ...own, contacts: { rows: [row] } }, { data: { ...own, contacts: { rows: [row] } } }, { ...own, contacts: { rows: [{ id: T3, locationId: MINE }, row] } }, { ...own, more: { steps: [{ altId: OTHER, altType: 'location', secret: 'their text' }] } }, { ...own, rows: [row] }]) {
    const w = world({ answer: () => yes(json) }), r = await use(w, {}, readThenWrite); refused(r, /holds rows of another account/); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), /their text/);
  }
  for (const json of [{ ...own, contacts: { rows: [{ id: T3, locationId: MINE }] } }, { ...own, template: { id: T2, locationId: OTHER } }, { ...own, steps: { list: [{ attributes: { locationId: OTHER } }] } }]) assert.equal((await use(world({ answer: () => yes(json) }), {}, readThenWrite)).ok, true, JSON.stringify(json));
  for (const [name, odd] of Object.entries(ODD)) { const wraps = ['a list around it', 'a map around it'].includes(name); assert.equal((await use(world({ answer: () => yes({ ...own, contacts: { rows: [withOdd({ id: T2 }, 'locationId', odd(OTHER))] } }) }), {}, readThenWrite)).ok, !wraps, name); }
  const inside = world({ answer: byPath({ [`/things/${THING}`]: { id: THING, contacts: { rows: [{ id: T2, locationId: MINE }] } } }) }); assert.match((await rawWrite(inside, `/things/${THING}`)).detail ?? '', ASKS, 'rows of ours do not prove the object above them'); assert.equal(inside.sent(), 0);
});

test('last 5. the rows of a list that was asked with our account are ours, also when they do not say it', async () => {
  const after = async (path, json, { method = 'GET', body, status, allowed, ...more } = {}) => { const w = world({ allowed, answer: (m, p) => (p === path ? (status ? { ok: false, status, json } : yes(json)) : undefined) }); await loaded(w); await use(w, {}, async (gw) => gw.call(method, path, body), { rowOf: SHOPS, ...more }); w.calls.length = 0; return rawWrite(w, `/other/${THING}`); }, SHOPS = only('/shops/{locationId}/things', '/stores/{storeId}/things'), rows = { rows: [{ id: THING, name: 'x' }] };
  for (const path of [`/things?locationId=${MINE}`, `/things?altId=${MINE}&altType=location&limit=20`, `/shops/${MINE}/things`, `/things?location_id=${MINE}`, `/things?alt_id=${MINE}&alt_type=location`, `/things/locations/${MINE}/all?page=2`]) for (const json of [rows, [{ _id: THING }], { data: rows }, { result: { rows: [{ id: THING }] }, total: 1 }, { rows: [{ id: THING, locationId: null }] }, { rows: [{ id: THING, altType: 'location' }] }]) assert.equal((await after(path, json)).ok, true, `${path} ${JSON.stringify(json)}`);
  assert.equal((await after(`/things/search?locationId=${MINE}`, rows, { method: 'POST', body: { a: 1 }, isRead: () => true })).ok, true, 'a POST that only reads');
  for (const path of [`/things?loc=${MINE}`, `/things?q=${MINE}`, `/things?altId=${MINE}`, `/things?altId=${MINE}&altType=company`, `/things?filter[locationId]=${MINE}`, `/things/${MINE}`, `/stores/${MINE}/things`, `/things?sort=locationId&by=${MINE}`]) assert.match((await after(path, rows)).detail ?? '', ASKS, `no known place for the account: ${path}`);
  assert.match((await after(`/shops/${MINE}/things`, rows, { rowOf: () => null })).detail ?? '', ASKS, 'a route that nobody knows'); assert.match((await after(`/things?locationId=${MINE}&shop=${SECOND}`, rows, { allowed: [MINE, SECOND] })).detail ?? '', ASKS, 'a second account anywhere');
  for (const [why, path, json, more] of [['no account was asked', '/things', rows], ['an object in the path', `/things/${T2}/parts?locationId=${MINE}`, rows], ['an object in the query', `/things?locationId=${MINE}&folderId=${T2}`, rows], ['the id itself in the query', `/things?locationId=${MINE}&q=${THING}`, rows], ['the id in a text of the query', `/things?locationId=${MINE}&q=about%20${THING}`, rows], ['a row of two of our accounts', `/things?locationId=${MINE}`, { rows: [{ id: THING, locationId: MINE, altId: SECOND }] }, { allowed: [MINE, SECOND], args: { targetLocationId: SECOND } }], ['snapshots', `/snapshots/v2?locationId=${MINE}`, rows], ['notifications', `/notifications/users?locationId=${MINE}`, rows],
    ['a record and no row', `/things?locationId=${MINE}`, { id: THING }], ['a map and no row', `/things?locationId=${MINE}`, { thing: { id: THING } }], ['deeper in a row', `/things?locationId=${MINE}`, { rows: [{ id: T3, parts: [{ id: THING }] }] }], ['a row of the agency', `/things?locationId=${MINE}`, { rows: [{ id: THING, altId: 'Company0000000000001', altType: 'company' }] }], ['a row that holds another account', `/things?locationId=${MINE}`, { rows: [{ id: THING, madeFrom: OTHER }] }],
    ['an answer that failed', `/things?locationId=${MINE}`, rows, { status: 400 }], ['a write', `/things?locationId=${MINE}`, rows, { method: 'POST', body: { a: 1 } }], ['a POST that names it', `/things/search?locationId=${MINE}`, rows, { method: 'POST', body: { ids: [THING] }, isRead: () => true }], ['a POST that names another object', `/things/search?locationId=${MINE}`, rows, { method: 'POST', body: { folderId: T2 }, isRead: () => true }], ['two of our accounts', `/things?locationId=${MINE}&altId=${SECOND}`, rows, { allowed: [MINE, SECOND], args: { targetLocationId: SECOND } }]]) assert.match((await after(path, json, more)).detail ?? '', ASKS, why);
  for (const [name, odd] of Object.entries(ODD)) assert.match((await after(`/things?locationId=${MINE}`, { rows: [withOdd({ name: 'x' }, 'id', odd(THING))] })).detail ?? '', ASKS, `id: ${name}`);
  const folder = world({ answer: byPath({ '/folders': { rows: [{ id: T2, locationId: MINE }] }, '/things': { rows: [{ id: THING }, { id: 12 }, { id: 'step-1' }, { id: T3 }] }, '/things/a': { id: T3, locationId: OTHER } }) }); for (const path of ['/things/a', '/folders', `/things?locationId=${MINE}&folderId=${T2}`]) await use(folder, {}, async (gw) => gw.call('GET', path));
  assert.equal((await rawWrite(folder, `/other/${THING}`)).ok, true, 'a folder that is known as ours'); assert.match((await rawWrite(folder, '/other/12')).detail ?? '', ASKS, 'a small number is no id'); refused(await rawWrite(folder, `/other/${T3}`), /object of another account/);
  const two = world({ allowed: [MINE, SECOND], answer: byPath({ '/things': rows }) }); await use(two, { locationId: SECOND }, async (gw) => gw.call('GET', `/things?locationId=${SECOND}`)); refused(await rawWrite(two, `/other/${THING}`), /another account than the one that the call names/); assert.equal((await rawWrite(two, `/other/${THING}`, { args: { locationId: SECOND } })).ok, true);
});

test('last 6. a read proves only the object that it asked for: an unseen id behind it is asked for', async () => {
  const rowOf = only('/people/{id}', '/people/{id}/notes/{note}'), at = (tail) => `/people/${THING}${tail}`, own = { [at('')]: { person: { id: THING, locationId: MINE } } };
  for (const method of ['POST', 'PUT', 'DELETE']) for (const seen of [false, true]) { const w = world({ answer: byPath(own) }); if (seen) await use(w, {}, async (gw) => gw.call('GET', at(''))); const r = await rawWrite(w, at(`/flow/${T2}`), { method, rowOf }); assert.match(r.detail ?? '', ASKS, `${method} ${seen}`); assert.match(r.detail, /"flow" in the path of this/); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), new RegExp(T2)); assert.equal((await rawWrite(w, at(`/flow/${T2}`), { method, rowOf, ...CHECKED })).ok, true); }
  const known = world({ answer: byPath({ ...own, '/flows': { rows: [{ id: T2, locationId: MINE }] } }) }); await use(known, {}, async (gw) => gw.call('GET', '/flows')); assert.equal((await rawWrite(known, at(`/flow/${T2}`), { rowOf })).ok, true, 'the first one is read, the second one is known');
  const note = (owner, person = own[at('')]) => world({ answer: byPath({ [at('')]: person, [at(`/notes/${T2}`)]: { id: T2, locationId: owner } }) }); assert.equal((await rawWrite(note(MINE), at(`/notes/${T2}`), { rowOf })).ok, true, 'each has its own read'); refused(await rawWrite(note(OTHER), at(`/notes/${T2}`), { rowOf }), /belongs to another account/);
  const front = note(MINE, { person: { id: THING, locationId: OTHER } }); refused(await rawWrite(front, at(`/notes/${T2}`), { rowOf }), /belongs to another account/); assert.equal(front.sent(), 0, 'the object in front is one too');
  assert.equal((await rawWrite(world({ answer: byPath(own) }), at('/steps/7'), { rowOf })).ok, true, 'a small number behind an object is a place in it');
  assert.doesNotMatch((await rawWrite(world(), `/x/${OTHER.slice(0, 10)}/${OTHER.slice(10)}`)).detail, /LocOther/, 'half an id is no word of the path'); assert.doesNotMatch((await rawWrite(world(), `/x/ThingWithoutAnyDigit/${T2}`)).detail, /"ThingWithoutAnyDigit"/);
  const both = world({ answer: byPath({ [at(`/notes/${T2}`)]: { note: { id: T2, locationId: MINE }, person: { id: THING, locationId: MINE } } }) }); assert.equal((await rawWrite(both, at(`/notes/${T2}`), { rowOf })).ok, true); assert.equal(both.calls.length, 2, 'one read that shows both');
  const many = world({ answer: byPath({ [`/snapshots/${THING}/price`]: { id: THING, locationId: OTHER }, [`/snapshots/${THING}`]: { id: THING, locationId: MINE } }) }); assert.match((await rawWrite(many, `/snapshots/${THING}/price`, { rowOf: any })).detail ?? '', ASKS, 'a foreign owner stays one'); assert.equal(many.sent(), 0);
});

test('last 7. a value of the body that is exactly an id names an object, under any name', async () => {
  const IDS = [T2, ` ${T2} `, 'ThingWithoutAnyDigit', '5f2b8a101111422283334444', '3f2b8a10-1111-4222-8333-444455556666'];
  for (const id of IDS) for (const body of [{ contacts: [id] }, { contacts: ['x', id] }, [id], { email_template: id }, { contact: id }, { tags: [[id]] }]) { const w = world(), r = await create(w, '', body); assert.match(r.detail ?? '', ASKS, JSON.stringify(body)); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), new RegExp(id.trim())); assert.equal((await create(w, '', body, CHECKED)).ok, true); }
  { const w = world(), r = await create(w, '', { [T2]: true }); assert.match(r.detail ?? '', ASKS, 'a key'); assert.equal(w.sent(), 0); assert.doesNotMatch(JSON.stringify(r), new RegExp(T2)); }
  for (const body of ['x', ['x'], 7, null, { name: 'twentylettersinaword' }, { text: `about ${T2} and more` }, { phone: `+${'5'.repeat(11)}` }, { amount: 12345678 }, { amount: NUMBER }, { assignedTo: 'User0000000000000001' }, { followers: ['User0000000000000001'] }, { users: ['User0000000000000001'] }, { createdBy: 'User0000000000000001' }, { locations: [MINE] }, { company: 'Company0000000000001' }, { picture: `https://files.test/${T2}.png` }, { part: { contact: T2 } }]) assert.equal((await create(world(), '', body)).ok, true, JSON.stringify(body));
  const kept = world({ answer: byPath({ [`/things/${THING}`]: { id: THING, locationId: MINE, contact: T2, list: [T3] } }) }); assert.equal((await rawWrite(kept, `/things/${THING}`, { body: { contact: T2, list: [T3], name: 'x' } })).ok, true, 'it stands there already'); assert.match((await rawWrite(kept, `/things/${THING}`, { body: [T2] })).detail ?? '', ASKS, 'a list has no place in it');
  const keyed = world({ answer: byPath({ [`/things/${THING}`]: { id: THING, locationId: MINE, [T2]: 1 } }) }); assert.equal((await rawWrite(keyed, `/things/${THING}`, { body: { [T2]: 2 } })).ok, true, 'a key that stands there already'); assert.match((await rawWrite(keyed, `/things/${THING}/price`, { body: { templateId: T3 }, rowOf: any })).detail ?? '', ASKS); assert.deepEqual(methods(keyed).slice(-2), [`GET /things/${THING}/price`, `GET /things/${THING}`], 'and no read more');
  const price = `/things/${THING}/price`, brief = world({ answer: byPath({ [price]: { id: THING, locationId: MINE } }) }); assert.match((await rawWrite(brief, price, { body: { templateId: T3 }, rowOf: any })).detail ?? '', ASKS); assert.deepEqual(methods(brief), [`GET ${price}`], 'the object is shown: one read'); assert.match((await rawWrite(brief, `/things/${THING}/copies`, { method: 'POST', body: { templateId: T3 }, rowOf: any })).detail ?? '', ASKS); assert.equal(brief.calls.length, 1, 'no read helps a create');
  assert.match((await create(world(), '', JSON.stringify({ templateId: T2 }))).detail ?? '', ASKS, 'a body that is a text');
  const theirs = async (body) => { const w = world({ answer: byPath({ '/things/a': { id: T2, locationId: OTHER } }) }); await use(w, {}, async (gw) => gw.call('GET', '/things/a')); const r = await create(w, '', body, CHECKED); assert.equal(w.sent(), 0); return r; }; for (const body of [{ contacts: [T2] }, [T2], { a: { b: [T2] } }, { a: { [T2]: 1 } }]) refused(await theirs(body), /object of another account/);
  for (const [name, odd] of Object.entries(ODD)) assert.equal((await create(world(), '', withOdd({ a: 1 }, 'contact', odd(T2)))).ok, name !== 'a list around it', name);
  const w = world(), text = await server(w)('raw_request', { method: 'POST', path: '/contacts/bulk/tags/update/add', host: 'ai', body: JSON.stringify({ contacts: [T2], tags: ['x'], locationId: MINE }), confirm: true }); assert.match(text.detail ?? '', ASKS, 'the body as JSON text'); assert.equal(w.sent(), 0);
});

test('an answer in a "data" envelope says whose it is like every other', async () => {
  for (const json of [{ data: { post: { locationId: MINE } } }, { data: { data: { post: { locationId: MINE } } } }]) assert.ok(ownersIn(json).length && ownersIn(json).every((id) => id === MINE), JSON.stringify(json));
  assert.deepEqual(ownersIn({ data: { post: { parts: { inner: { locationId: OTHER } } } } }), []); assert.deepEqual(ownersIn({ other: { post: { inner: { locationId: OTHER } } } }), []);
  refused(await use(world({ answer: () => yes({ data: { post: { locationId: OTHER, secret: 'their text' } } }) }), {}, readThenWrite), /this object belongs to another account/);
  const w = world({ answer: (m) => (m === 'GET' ? yes({ data: { post: { _id: THING, locationId: MINE } } }) : undefined) }), put = (g) => g.call('PUT', `/posts/${THING}`, {});
  assert.equal((await use(w, {}, put, { tool: RAW, rowOf: any })).ok, true); assert.equal((await use(w, {}, put, { tool: RAW, rowOf: any })).ok, true); assert.equal(w.calls.filter((c) => c.method === 'GET').length, 1, 'known after the first read');
});

test('a write whose owner nothing says is refused once: the text names the read that would show it, or says that there is none', async () => {
  const w = world({ answer: (m) => (m === 'GET' ? yes({ name: 'x' }) : undefined) }), path = `/things/${THING}/price`, r = await rawWrite(w, path); assert.equal(r.ok, false); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.detail, /nobody can say whose object/i); assert.match(r.remediation, new RegExp(`GET /things/${THING}`)); assert.match(r.remediation, /ownerUnknown:"checked"/); assert.equal(w.sent(), 0);
  assert.equal((await rawWrite(w, path, { args: { ownerUnknown: 'checked' } })).ok, true); assert.equal(w.sent(), 1);
  const blind = await rawWrite(world(), `/other/${THING}`); assert.match(blind.remediation, /no read of the catalogue shows it/i); const foreign = world({ answer: whose(OTHER) }); refused(await rawWrite(foreign, `/things/${THING}`, { args: { ownerUnknown: 'checked' } }), /belongs to another account/);
  assert.equal((await rawWrite(world(), '/things', { method: 'POST' })).ok, true, 'a create names no object'); assert.equal((await server(world())('raw_request', { method: 'PUT', path: '/x/12345678', body: { a: 1 }, confirm: true, ownerUnknown: 'yes' })).ok, false, 'only the exact word');
});

// ---- the check of the candidate 1.50.0: requests that only judge, copies, parts of our own records, and a page that does not say whose it is ----
const STEP = 'Step0000000000000001', CONTACT = 'Contact0000000000001', NOTE = 'Note0000000000000001', FLOW = 'Workflow000000000001';
test('a request that only checks its body: an id counts that this call has read at the same place; it is no write, and its answer proves nothing', async () => {
  const doc = { id: FLOW, locationId: MINE, name: 'Ours', from: OTHER, steps: [{ id: 's1', text: `see ${OTHER}` }] }, rows = [{ id: 't1', title: `go ${OTHER}` }], answer = (m, path) => (m === 'GET' ? yes(path.includes('trigger') ? rows : path === '/words' ? [OTHER] : doc) : yes({ valid: true, rows: [{ id: THING, locationId: MINE }] }));
  const check = (path, body, more = {}) => async (gw) => { await gw.call('GET', `/workflow/${MINE}/${FLOW}`); await gw.call('GET', `/workflow/${MINE}/trigger?workflowId=${FLOW}`); await gw.call('GET', '/words'); return gw.call('POST', path, body, more); }, ASSETS = `/workflow/${MINE}/validate-assets`, WHOLE = `/workflow/${MINE}/${FLOW}/validate-workflows`;
  for (const [path, body] of [[ASSETS, { templates: doc.steps, triggers: rows }], [WHOLE, { ...doc, newTriggers: rows }], [`/workflow/${MINE}/scheduler-trigger/preview`, { conditions: rows }], ['/workflow/custom-code/run-test', { attributes: doc.steps[0] }]]) { const w = await loaded(world({ answer })), r = await use(w, {}, check(path, body)); assert.equal(r.ok, true, `${path} ${JSON.stringify(r)}`); }
  for (const [path, body] of [[ASSETS, { shop: OTHER }], [ASSETS, { templates: [{ shop: OTHER }] }], [ASSETS, { templates: [{ text: NEW }] }], [ASSETS, OTHER], [ASSETS, [OTHER]], [WHOLE, { ...doc, shop: OTHER }], ['/workflow/custom-code/run-test', { location_id: OTHER }], [`${ASSETS}/save`, { templates: doc.steps }], [`/things/${MINE}/validate-assets`, { templates: doc.steps }], ['/things', { templates: doc.steps }]]) { const w = await loaded(world({ answer })); refused(await use(w, {}, check(path, body)), /the body of this POST request/); assert.equal(w.sent(), 0, path); }
  // raw_request writes its body itself: only what the workflow in the path holds
  let w = await loaded(world({ answer })); refused(await use(w, { body: 1 }, check(ASSETS, { templates: doc.steps }), { tool: RAW, rowOf: any }), /the body/); w = await loaded(world({ answer })); assert.equal((await use(w, { body: 1 }, check(WHOLE, doc), { tool: RAW, rowOf: any })).ok, true);
  // a foreign answer after the check stops a call that has changed nothing; and nothing is learnt from the check
  w = await loaded(world({ answer: (m, path) => (path === '/late' ? yes({ locationId: OTHER }) : answer(m, path)) })); const r = await use(w, {}, async (gw) => { await check(ASSETS, { templates: [] })(gw); return gw.call('GET', '/late'); }); refused(r, /belongs to another account/); assert.equal(r.otherAccount, undefined);
  assert.match((await rawWrite(w, `/other/${THING}`)).detail, /whose object/);
});

test('a tool that copies our own object says so: the same places count, and only what this call has read', async () => {
  const source = { id: 'v3', name: 'Old', steps: [{ text: `see ${OTHER}` }], triggers: [{ title: `go ${OTHER}` }] }, answer = (m) => (m === 'GET' ? yes(source) : undefined), sentOptions = [];
  const go = async (body, copyOf, { read = true, ...more } = {}) => { const w = await loaded(world({ answer })), r = await use(w, {}, async (gw) => { const v = read ? (await gw.call('GET', '/things/v3')).json : source; return gw.call('POST', '/things', body, { host: 'x', copyOf: copyOf(v) }); }, more); sentOptions.push(w.calls.at(-1)?.opts); return [r, w]; };
  for (const [body, copyOf] of [[{ steps: source.steps }, (v) => v], [{ data: { steps: source.steps } }, (v) => [v]], [{ title: `go ${OTHER}` }, (v) => v.triggers[0]], [{ newTriggers: source.triggers }, (v) => [v, v.triggers]]]) { const [r, w] = await go(body, copyOf); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent(), 1); }
  assert.deepEqual(sentOptions.at(-1), { host: 'x' }, 'HighLevel and the gateway never see the word');
  for (const [body, copyOf, more] of [[{ shop: OTHER }, (v) => v], [{ steps: [{ from: OTHER }] }, (v) => v], [{ steps: [{ text: NEW }] }, (v) => v], [{ steps: source.steps }, () => []], [{ steps: source.steps }, () => null], [{ steps: source.steps }, (v) => v, { read: false }]]) { const [r, w] = await go(body, copyOf, more); refused(r, /the body of this POST request/); assert.equal(w.sent(), 0); }
});

const learnt = async (json, path = `/pipelines?locationId=${MINE}`, more = {}) => { const w = await loaded(world({ answer: (m, p) => (m === 'GET' && p === path ? yes(json) : undefined), ...more })); await use(w, { body: 1 }, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any }); w.calls.length = 0; return w; };
test('a part of our own record is known as what it is: the stage of a pipeline as a stage', async () => {
  const pipeline = (more = {}) => ({ id: THING, locationId: MINE, stages: [{ id: STEP, name: 'New' }], ...more }), add = (w, body, more) => rawWrite(w, '/deals', { method: 'POST', body, ...more });
  for (const json of [{ pipelines: [pipeline()] }, pipeline(), { pipeline: pipeline() }]) { const w = await learnt(json); assert.equal((await add(w, { pipelineId: THING, pipelineStageId: STEP })).ok, true); assert.equal((await add(w, { stage_id: STEP })).ok, true); assert.equal((await rawWrite(w, `/deals?stageId=${STEP}`, { method: 'POST' })).ok, true); }
  const w = await learnt({ pipelines: [pipeline()] }); for (const body of [{ contactId: STEP }, { id: STEP }, { thingIds: [STEP] }]) { assert.match((await add(w, body)).detail, /whose object/, JSON.stringify(body)); } assert.equal(w.sent(), 0);
  assert.match((await rawWrite(w, `/stages/${STEP}`)).detail, /whose object/, 'a write to it still reads first');
  for (const json of [{ pipelines: [pipeline({ locationId: undefined })] }, { pipelines: [pipeline({ stages: [{ id: STEP, altType: 'company' }] })] }, { pipelines: [pipeline({ stages: [{ id: STEP, from: OTHER }] })] }, { pipelines: [pipeline({ stages: [{ id: STEP, owner: { locationId: NEW } }] })] }, { pipelines: [pipeline({ stages: { a: { b: [{ id: STEP }] } } })] }]) { const x = await learnt(json); assert.match((await add(x, { pipelineStageId: STEP })).detail, /whose object/, JSON.stringify(json)); assert.equal(x.sent(), 0); }
  const two = await learnt({ pipelines: [pipeline({ locationId: SECOND })] }, `/pipelines?locationId=${SECOND}`, { allowed: [MINE, SECOND] }); two.calls.length = 0; assert.match((await add(two, { pipelineStageId: STEP })).detail, /whose object/, 'the stage of the other account of this server'); assert.equal(two.sent(), 0);
  const short = await learnt({ pipelines: [pipeline({ stages: [], ids: [{ id: STEP }] })] }); assert.match((await add(short, { contactId: STEP })).detail, /whose object/, 'a list whose name says nothing');
  const both = await learnt({ rows: [pipeline({ id: 'Thing000000000000002', locationId: SECOND }), pipeline()] }, '/pipelines', { allowed: [MINE, SECOND] }); await use(both, { body: 1, locationId: undefined }, async (gw) => gw.call('GET', '/pipelines'), { tool: RAW, rowOf: any }); assert.match((await add(both, { stageId: STEP })).detail, /whose object/, 'the same id in two accounts');
  const made = world({ answer: (m, p) => (m === 'POST' && p === '/pipelines' ? yes(pipeline()) : undefined) }); await rawWrite(made, '/pipelines', { method: 'POST', body: { stages: [{ id: STEP }] } }); assert.match((await add(made, { stageId: STEP })).detail, /whose object/, 'an id that we sent ourselves');
});

test('the rows of a list below our own object are ours, and the refusal of a write to one names that list', async () => {
  const known = only('/contacts/{id}', '/contacts/{id}/notes', '/contacts/{id}/notes/{note}'), of = (owner, rows = [{ id: NOTE, body: 'Called', contactId: CONTACT }]) => world({ answer: (m, p) => (m !== 'GET' ? undefined : p === `/contacts/${CONTACT}` ? yes({ contact: { id: CONTACT, locationId: owner } }) : p === `/contacts/${CONTACT}/notes` ? yes({ notes: rows }) : yes({ note: { id: NOTE, body: 'Called' } })) });
  const write = (w, more = {}) => rawWrite(w, `/contacts/${CONTACT}/notes/${NOTE}`, { rowOf: known, ...more }), list = (w) => use(w, { body: 1 }, async (gw) => gw.call('GET', `/contacts/${CONTACT}/notes`), { tool: RAW, rowOf: known });
  let w = of(MINE), r = await write(w); assert.match(r.detail, /whose object "notes" in the path/); assert.ok(r.remediation.includes(`GET /contacts/${CONTACT}/notes first`), r.remediation); assert.match(r.remediation, /the same call goes through.*ownerUnknown:"checked"/s); assert.equal(w.sent(), 0);
  await list(w); r = await write(w); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent(), 1);
  w = of(MINE); await list(w); assert.match((await write(w)).detail, /whose object/, 'the contact was not known when the list came'); await list(w); assert.equal((await write(w)).ok, true);
  w = of(MINE, [{ id: NOTE, from: OTHER }]); await loaded(w); await write(w); await list(w); assert.match((await write(w)).detail, /whose object/, 'a row that names another account'); assert.equal(w.sent(), 0);
  w = of(OTHER); await list(w); refused(await write(w), /belongs to another account/); assert.equal(w.sent(), 0);
  const lost = world({ answer: () => no(503) }); r = await write(lost); assert.doesNotMatch(r.remediation, /notes first/, 'the contact could not be read'); assert.match(r.remediation, /Find the object in a list/);
  w = of(MINE); r = await write(w, { rowOf: only('/contacts/{id}') }); assert.doesNotMatch(r.remediation, /notes first/, 'no such list is known');
  // a user belongs to no account, so the lists below one can hold the objects of all
  for (const row of ['/user/{id}/calendars', '/calendars/{userId}/list']) { const path = row.replace(/\{.*\}/, THING), u = world({ answer: (m, p) => (m !== 'GET' ? undefined : yes(p === path ? { rows: [{ id: STEP }] } : { users: [{ id: THING }] })) }); for (const ask of [`/staff?locationId=${MINE}`, path]) await use(u, { body: 1 }, async (gw) => gw.call('GET', ask), { tool: RAW, rowOf: only(row) }); assert.match((await rawWrite(u, `/other/${STEP}`)).detail, /whose object/, row); }
  const inside = world({ answer: (m, p) => (m === 'GET' ? yes(p === `/things/${THING}` ? { id: THING, locationId: MINE, items: [{ id: STEP }] } : { items: [{ id: STEP }] }) : undefined) }); for (let i = 0; i < 2; i += 1) await use(inside, { body: 1 }, async (gw) => gw.call('GET', `/things/${THING}`), { tool: RAW, rowOf: any }); assert.match((await rawWrite(inside, `/other/${STEP}`)).detail, /whose object/, 'the lists inside an object are its content');
});

test('the rows of a list that stand in groups count as rows: the actions of a bot by their type', async () => {
  const BOTS = `/bots/${THING}`, LIST = `/actions/search?botId=${THING}&locationId=${MINE}`, groups = (rows, more = {}) => ({ success: true, data: [{ type: 'booking', actions: rows, ...more }, { type: 'handover', actions: [] }] });
  const of = (json) => world({ answer: (m, p) => (m !== 'GET' ? undefined : p === BOTS ? yes({ id: THING, locationId: MINE }) : p === LIST ? yes(json) : undefined) }), read = (w, path) => use(w, { body: 1 }, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any });
  const save = (w) => rawWrite(w, `/actions/${STEP}`, { method: 'PUT', body: { name: 'New' } }), go = async (json) => { const w = await loaded(of(json)); await read(w, BOTS); const list = await read(w, LIST), r = await save(w); return { w, list, r }; };
  const own = await go(groups([{ id: STEP, name: 'Book' }])); assert.equal(own.list.ok, true); assert.equal(own.r.ok, true, JSON.stringify(own.r)); assert.equal(own.w.sent(), 1);
  assert.equal((await go(groups([{ id: STEP, locationId: MINE }]))).r.ok, true, 'a row that names our account');
  // the same rules as for a row at the top
  const theirs = await go(groups([{ id: STEP, locationId: OTHER }])); refused(theirs.list, /belongs to another account|holds rows of another account/); assert.equal(theirs.w.sent(), 0);
  for (const [what, json] of [['a row that holds the id of another account', groups([{ id: STEP, from: OTHER }])], ['a row of the agency', groups([{ id: STEP, altType: 'company' }])], ['a group with an id is an object, and its lists are its parts', groups([{ id: STEP }], { id: 'Group000000000000001' })], ['two levels deeper', groups([{ kind: 'x', rows: [{ id: STEP }] }])]]) { const { w, r } = await go(json); assert.match(r.detail ?? '', /whose object|belongs to another account/, what); assert.equal(w.sent(), 0, what); }
  // HighLevel takes no locationId here (422): the list is asked for the bot alone. A bot that is known as ours is enough, when the catalogue knows this word of the query
  const SHORT = `/actions/search?botId=${THING}&skip=0&limit=50`, by = (...names) => ({ asksBy: () => names }), ask = async (path, more, first = BOTS) => { const w = await loaded(world({ answer: (m, p) => (m !== 'GET' ? undefined : p === BOTS ? yes({ id: THING, locationId: MINE }) : p === `/bots/${NOTE}` ? yes({ id: NOTE, name: 'silent' }) : yes(groups([{ id: STEP }]))) })); if (first) await read(w, first); await use(w, { body: 1 }, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any, ...more }); return { w, r: await save(w) }; };
  const good = await ask(SHORT, by('botId')); assert.equal(good.r.ok, true, JSON.stringify(good.r)); assert.equal(good.w.sent(), 1);
  for (const [what, path, more, first] of [['a word that the catalogue does not know', SHORT, by('other')], ['the bot is not known as ours', SHORT, by('botId'), null], ['a second object that nobody knows', `${SHORT}&formId=${NOTE}`, by('botId', 'formId')], ['a user', `/actions/search?userId=${THING}`, by('userId')], ['an own account beside it, of this server', `${SHORT}&x=${SECOND}`, by('botId')]]) { const { w, r } = await ask(path, more, first); assert.match(r.detail ?? '', /whose object/, what); assert.equal(w.sent(), 0, what); }
  const early = await loaded(of(groups([{ id: STEP }]))); await read(early, LIST); assert.match((await save(early)).detail, /whose object/, 'the bot was not known as ours when the list came');
});

test('a list that is asked for an object of another account is refused before it is sent, once an answer has said whose the object is', async () => {
  const LIST = `/actions/search?botId=${THING}&skip=0`, BELOW = `/bots/${THING}/notes`, of = (owner, more = {}) => world({ answer: (m, p) => (m !== 'GET' ? undefined : p === `/bots/${THING}` ? yes({ id: THING, locationId: owner }) : yes({ data: [{ type: 'x', actions: [{ id: STEP, name: 'Hello' }] }] })), ...more });
  const read = (w, path, more = {}) => use(w, {}, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any, ...more });
  for (const path of [LIST, `/actions/search?skip=0&botId=${THING}`, `/actions/search?botIds=${STEP},${THING}`, `/actions/search?botId[]=${THING}`, `/actions/search?filter={"botId":"${THING}"}`, BELOW]) {
    const w = await loaded(of(OTHER)); refused(await read(w, `/bots/${THING}`), /another account/); w.calls.length = 0; const r = await read(w, path); assert.equal(r.code, 'LOCATION_FORBIDDEN', path); assert.equal(w.calls.length, 0, `${path}: not even asked`); assert.doesNotMatch(JSON.stringify(r), /LocOther|Hello/);
    const own = await loaded(of(MINE)); await read(own, `/bots/${THING}`); assert.equal((await read(own, path)).ok, true, path);
  }
  const unknown = await loaded(of(OTHER)); assert.equal((await read(unknown, LIST)).ok, true, 'nobody has said yet whose it is');
  const two = await loaded(of(SECOND, { allowed: [MINE, SECOND] })); await read(two, `/bots/${THING}`); const r = await read(two, LIST); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.remediation, /locationId of the account that holds it/); assert.equal((await use(two, { locationId: SECOND }, async (gw) => gw.call('GET', LIST), { tool: RAW, rowOf: any })).ok, true);
  const people = await loaded(world({ answer: (m, p) => (m === 'GET' && p === `/people/${THING}` ? yes({ id: THING, locationId: OTHER }) : undefined) })); await read(people, `/people/${THING}`); assert.equal((await read(people, `/tasks?userId=${THING}`)).ok, true, 'a user belongs to no account');
});

test('our own object that holds a copy of itself, or a part, with the account where it was made stays readable, and its parts teach nothing', async () => {
  const OLD = { id: THING, locationId: OTHER }, own = { id: THING, locationId: MINE, name: 'x' }, read = (w, path) => use(w, {}, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any });
  for (const [what, record] of Object.entries({ 'a copy of itself': { ...own, meta: OLD }, 'under _id': { ...own, meta: { _id: THING, location_id: OTHER } }, 'in an envelope': { data: { ...own, meta: OLD } }, 'before its own words': { meta: OLD, ...own } })) {
    const w = await loaded(world({ answer: (m, p) => (p === `/things/${THING}` ? yes(record) : undefined) })); for (const path of [`/things/${THING}`, `/things/${THING}`, `/things/${THING}/notes`, `/notes?thingId=${THING}`]) assert.equal((await read(w, path)).ok, true, `${what}: ${path}`);
  }
  // A part that says "ours" proves nothing either: somebody can have written it into our object.
  const w = await loaded(world({ answer: (m, p) => (p === `/things/${THING}` ? yes({ ...own, template: { id: STEP, locationId: OTHER }, note: { id: NOTE, locationId: MINE } }) : p === `/notes/${NOTE}` ? no(404) : undefined) })); await read(w, `/things/${THING}`); assert.equal((await read(w, `/parts?templateId=${STEP}`)).ok, true);
  const r = await rawWrite(w, `/notes/${NOTE}`, { method: 'PUT', body: { text: 'x' }, rowOf: any }); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.detail, /nobody can say whose object/); assert.equal(w.sent(), 0);
  // Without a word of its own at the top, the part is the object: {contact: {…}}.
  const theirs = await loaded(world({ answer: (m, p) => (p === `/things/${THING}` ? yes({ thing: OLD }) : undefined) })); refused(await read(theirs, `/things/${THING}`), /belongs to another account/); assert.equal((await read(theirs, `/things/${THING}/notes`)).code, 'LOCATION_FORBIDDEN');
});

test('an object that moved to this account: its own GET is asked again, and its answer decides', async () => {
  const GET = `/things/${THING}`, BELOW = [`${GET}/notes`, `/notes?thingId=${THING}`, `${GET}/notes/${NOTE}`], read = (w, path, more = {}) => use(w, {}, async (gw) => gw.call('GET', path), { tool: RAW, rowOf: any, ...more });
  const of = async (then, more = {}) => { let now = yes({ id: THING, locationId: OTHER }); const w = await loaded(world({ answer: (m, p) => (m === 'GET' && p.split('?')[0] === GET ? now : undefined), ...more })); refused(await read(w, GET), /belongs to another account/); now = then; w.calls.length = 0; return w; };
  for (const [what, then] of Object.entries({ 'the record': yes({ id: THING, locationId: MINE }), 'in an envelope': yes({ thing: { _id: THING, location_id: MINE, name: 'x' } }), 'without its id': yes({ name: 'x', locationId: MINE }), 'under a new id': yes({ id: STEP, locationId: MINE }), 'with a copy of itself from before': yes({ id: THING, locationId: MINE, meta: { id: THING, locationId: OTHER } }) })) {
    const w = await of(then); for (const path of BELOW) { const r = await read(w, path); assert.equal(r.code, 'LOCATION_FORBIDDEN', what); assert.match(r.remediation, path.startsWith('/things') ? /Nothing was sent\..*moved to this account.*\(GET \/things\/\{x\}\)/ : /Nothing was sent\..*moved to this account.*\(its own GET/, path); assert.doesNotMatch(JSON.stringify(r), /LocOther|LocMine/); } assert.equal(w.calls.length, 0, 'lists and query words are not sent');
    const put = await rawWrite(w, GET, { method: 'PUT', body: { name: 'New' }, rowOf: any }); assert.equal(put.code, 'LOCATION_FORBIDDEN'); assert.match(put.remediation, /Nothing was sent\..*\(GET \/things\/\{x\}\)/); assert.equal(w.sent(), 0, 'a write is refused as before');
    const search = await use(w, {}, async (gw) => gw.call('POST', GET, {}), { rowOf: any, isRead: () => true }); assert.equal(search.code, 'LOCATION_FORBIDDEN', 'a search by POST is no GET of the object'); assert.equal(w.calls.length, 0);
    assert.equal((await read(w, GET)).ok, true, what); for (const path of BELOW) assert.equal((await read(w, path)).ok, true, `${what}: ${path}`);
  }
  for (const [what, then] of Object.entries({ 'no account': yes({ id: THING, name: 'their text' }), 'the account of something else': yes({ thing: { id: THING, name: 'their text' }, page: { locationId: MINE } }), 'rows of ours, and the object says nothing': yes({ id: THING, rows: [{ id: STEP, locationId: MINE, name: 'their text' }] }), 'a part of it says it': yes({ id: THING, name: 'their text', meta: { id: THING, locationId: MINE } }), 'nothing': yes({}), 'both': yes({ rows: [{ id: THING, locationId: MINE }, { id: THING, locationId: OTHER, name: 'their text' }] }), 'still theirs': yes({ id: THING, locationId: OTHER, name: 'their text' }), 'no JSON': { ok: true, status: 200, json: null } })) {
    const w = await of(then); let saw = false; const r = await use(w, {}, async (gw) => { await gw.call('GET', GET); saw = true; }, { tool: RAW, rowOf: any }); refused(r, /another account/); assert.equal(saw, false, 'the tool never sees it'); assert.match(r.remediation, /Nothing is shown/, what); assert.doesNotMatch(r.remediation, /Nothing was sent/, what); assert.doesNotMatch(JSON.stringify(r), /their text/);
    assert.deepEqual(w.calls.map((c) => c.path), [GET]); for (const path of BELOW) assert.equal((await read(w, path)).code, 'LOCATION_FORBIDDEN', `${what}: the mark stays`); assert.equal(w.calls.length, 1);
  }
  let listed = null; listed = await of(null, { answer: (m, p) => (p.split('?')[0] === GET ? yes({ id: THING, ...(listed ? {} : { locationId: OTHER }) }) : p.startsWith('/things?') ? yes({ things: [{ id: THING, locationId: MINE }] }) : undefined) });
  assert.match((await read(listed, GET)).remediation, /ask for a list of this account whose rows name the account/); await read(listed, `/things?locationId=${MINE}`); assert.equal((await read(listed, BELOW[0])).ok, true, 'the way out of the refusal works');
  const agency = await of(yes({})); assert.equal((await read(agency, `/companies/${THING}`)).ok, true, 'an agency is no object of an account');
  const gone = await of(no(404)); assert.equal((await read(gone, GET)).data.status, 404, 'an error holds nothing of the object, so the tool may say it'); assert.equal((await read(gone, BELOW[0])).code, 'LOCATION_FORBIDDEN', 'and it proves nothing');
  const other = await of(yes({ id: THING, locationId: MINE })); assert.equal((await read(other, `${GET}?thingId=${THING}`)).code, 'LOCATION_FORBIDDEN', 'the query names it too'); assert.equal(other.calls.length, 0);
  // Two accounts in one server: the object goes from the second one to the first.
  let owner = SECOND; const two = await loaded(world({ allowed: [MINE, SECOND], answer: (m, p) => (p === GET ? yes({ id: THING, locationId: owner }) : undefined) })); await read(two, GET); let r = await read(two, BELOW[0]); assert.match(r.remediation, /locationId of the account that holds it/); r = await read(two, GET); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.remediation, /locationId of the account that holds it/); owner = MINE; assert.equal((await read(two, GET)).ok, true); assert.equal((await read(two, BELOW[0])).ok, true);
});

test('a raw save of a custom value with the old text in it, as data.keep gives it, goes through; the id at a new place is refused', async () => {
  const LIST = `/locations/${MINE}/customValues`, path = `${LIST}/${THING}`, old = `see https://app.example.com/v2/location/${OTHER}/a`, of = (rows, more = {}) => world({ answer: (m, p) => (m === 'GET' ? (p === LIST ? yes({ customValues: rows }) : no(404)) : undefined), ...more });
  const row = { id: THING, locationId: MINE, name: 'Link', value: old }, save = (w, body) => rawWrite(w, path, { method: 'PUT', body, rowOf: only('/locations/{loc}/customValues') });
  let w = await loaded(of([row])), r = await save(w, { name: 'New', value: old }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent(), 1); assert.equal(w.calls.filter((c) => (c.path ?? c[1]) === LIST).length, 1, 'one read of the list');
  w = await loaded(of([row])); r = await use(w, { body: { name: 'New', value: old } }, async (gw, args) => { await gw.call('GET', LIST); return gw.call('PUT', path, args.body); }, { tool: RAW, rowOf: any }); assert.equal(r.ok, true); assert.equal(w.calls.filter((c) => c.path === LIST).length, 1, 'the call has read it already');
  for (const [what, rows, body] of [['at another field', [row], { name: old, value: 'x' }], ['another value holds it', [{ ...row, value: 'x' }, { ...row, id: STEP }], { name: 'New', value: old }], ['nothing holds it', [{ ...row, value: 'x' }], { name: 'New', value: old }], ['the value is not in the list', [], { name: 'New', value: old }]]) { w = await loaded(of(rows)); r = await save(w, body); assert.equal(r.code, 'LOCATION_FORBIDDEN', what); assert.equal(w.sent(), 0, what); assert.doesNotMatch(JSON.stringify(r), /LocOther/); }
  w = await loaded(of([{ ...row, locationId: OTHER }])); refused(await save(w, { name: 'New', value: old }), /another account/); assert.equal(w.sent(), 0);
  w = await loaded(world({ answer: () => no(503) })); assert.equal((await save(w, { name: 'New', value: old })).code, 'LOCATION_FORBIDDEN', 'the list could not be read'); assert.equal(w.sent(), 0);
});

test('the first refusal of a save that empties what it does not name says it already, so the second call is right', async () => {
  const path = `/locations/${MINE}/customValues/${THING}`, w = world({ answer: (m) => (m === 'GET' ? no(404) : undefined) }), save = (body, p = path) => rawWrite(w, p, { method: 'PUT', body, rowOf: only('/locations/{loc}/customValues') });
  const r = await save({ name: 'New name' }); assert.match(r.detail, /whose object/); assert.match(r.remediation, /empties what it does not name, so the body must also hold value when it is filled/); assert.match(r.remediation, /the same call goes through/); assert.equal(w.sent(), 0);
  assert.doesNotMatch((await save({ name: 'New name', value: 'Text' })).remediation, /must also hold/, 'the body names it already');
  assert.doesNotMatch((await save({ name: 'New name' }, `/things/${THING}`)).remediation, /must also hold/, 'a route that is not in the table'); assert.equal(w.sent(), 0);
});

test('the content of a page does not say whose it is: its record is read first, once', async () => {
  const PAGE = 'Page0000000000000001', DATA = `/funnels/builder/page/data?pageId=${PAGE}`, VERSIONS = `/funnels/builder/get-versions?pageId=${PAGE}`, RECORD = `/funnels/page/${PAGE}`;
  const of = (record) => world({ answer: (m, p) => (p === RECORD ? record : yes({ sections: [{ id: 'x', title: 'their text' }] })) }), read = (w, path, more) => use(w, {}, async (gw) => (await gw.call('GET', path)).json, more);
  for (const path of [DATA, VERSIONS, `/funnels/builder/page%2Fdata?pageId=${PAGE}`, `/funnels//builder/page/data?x=1&pageId=${PAGE}`, `/funnels/builder/page/data?%70ageId=${PAGE}`, `/funnels/builder/page/data?pageId[]=${PAGE}`, `/funnels/builder/page/data?pageId=${PAGE}&pageId=x`, `/funnels/builder/page/data?pageId=%20${PAGE},`]) for (const tool of [TOOL, RAW]) { const w = of(yes({ _id: PAGE, locationId: OTHER, funnelId: 'F' })), r = await read(w, path, { tool, rowOf: any }); refused(r, /belongs to another account/); assert.deepEqual(methods(w), [`GET ${RECORD}`], path); assert.doesNotMatch(JSON.stringify(r), /their text/); }
  const two = world({ answer: (m, p) => (p === RECORD ? yes({ _id: PAGE, locationId: OTHER }) : p.startsWith('/funnels/page/') ? yes({ _id: THING, locationId: MINE }) : yes({ sections: ['their text'] })) }); refused(await read(two, `/funnels/builder/page/data?pageId=${THING}&pageId=${PAGE}`), /belongs to another account/);
  let w = of(yes({ _id: PAGE, locationId: MINE })); assert.equal((await read(w, DATA)).ok, true); await read(w, VERSIONS); assert.deepEqual(methods(w), [`GET ${RECORD}`, `GET ${DATA}`, `GET ${VERSIONS}`]);
  w = of(no(503)); const r = await use(w, {}, async (gw) => (await gw.call('GET', DATA)).status); assert.equal(r.data, 503, 'the tool sees that HighLevel did not answer'); assert.deepEqual(methods(w), [`GET ${RECORD}`]);
  w = of(no(404)); assert.equal((await read(w, DATA)).ok, true); assert.deepEqual(methods(w), [`GET ${RECORD}`, `GET ${DATA}`], 'a page that is not there belongs to nobody'); w = world({ allowed: [MINE, SECOND], answer: (m, p) => (p === RECORD ? yes({ _id: PAGE, locationId: SECOND }) : yes({})) }); refused(await read(w, DATA), /another account than the one that the call names/); refused(await read(w, DATA), /another account/); assert.equal((await read(w, DATA, { args: { locationId: SECOND } })).ok, true);
  const foreign = () => of(yes({ _id: PAGE, locationId: OTHER })), path = join(tempDir('page-'), 'page.json');
  for (const args of [{ view: 'page', pageId: PAGE }, { view: 'versions', pageId: PAGE }, { view: 'page', pageId: PAGE, writeTo: path }]) { const x = foreign(), a = await server(x)('get_funnel', { funnelId: THING, ...args }); refused(a, /belongs to another account/); assert.doesNotMatch(JSON.stringify(a), /their text/); } assert.equal(existsSync(path), false);
});

// ---- bl-1611: what our own create made is ours, also when its answer does not say it ----
const COURSE = `/membership/locations/${MINE}`;
/** answers: {"/path": the answer of a POST there}. post(path, body) → the answer of raw_request; next(): how many POSTs left. */
const maker = (answers, more) => { const w = world({ answer: (m, p) => (m === 'POST' && Object.hasOwn(answers, p) ? (answers[p].status ? answers[p] : yes(answers[p])) : undefined), ...more }); return Object.assign(w, { post: (path, body, extra = {}) => rawWrite(w, path, { method: 'POST', body, ...extra }) }); };
const usesIt = async (w, id = THING) => { const n = w.calls.length, r = await w.post('/notes', { thingId: id }); assert.equal(w.calls.length - n, r.ok ? 1 : 0, 'and nothing was read for it'); if (!r.ok) assert.match(r.detail, ASKS); return r.ok; };

test('a course, its chapter, its lesson and its offer, one after the other: each answer holds an id and no account', async () => {
  const w = maker({ [`${COURSE}/products`]: { id: THING, title: 'x' }, [`${COURSE}/categories`]: { id: T2, title: 'x', productId: THING }, [`${COURSE}/posts`]: { id: T3 }, [`${COURSE}/offers`]: { id: STEP } });
  for (const [what, body] of [['products', { title: 'x' }], ['categories', { title: 'x', productId: THING, parentCategory: null }], ['posts', { title: 'x', productId: THING, categoryId: T2, lockedByPost: null }], ['offers', { title: 'x', products: [THING] }]]) { const r = await w.post(`${COURSE}/${what}`, body); assert.equal(r.ok, true, `${what}: ${JSON.stringify(r)}`); }
  assert.deepEqual([w.calls.length, w.sent()], [4, 4], 'no read between them'); assert.equal((await rawWrite(w, `${COURSE}/posts/${T3}`, { body: { title: 'y' } })).ok, true);
});

test('the account stands in the path, in the query, or at the top of the body, and the record at the top of the answer or under the name that the route has', async () => {
  for (const [path, body, json] of [['/things', { locationId: MINE }, { id: THING }], ['/things', { altId: MINE, altType: 'location' }, { _id: THING }], [`/things?locationId=${MINE}`, { a: 1 }, { data: { id: THING } }], ['/calendars/groups', { locationId: MINE }, { group: { id: THING }, traceId: 'x' }], ['/calendars/service-menus', { locationId: MINE }, { serviceMenu: { id: THING } }], [`/locations/${MINE}/customValues`, { name: 'x' }, { customValue: { id: THING } }], [`/workflow/${MINE}`, { name: 'x' }, { id: FLOW }]]) {
    const w = maker({ [path]: json }); assert.equal((await w.post(path, body)).ok, true, path); assert.equal(await usesIt(w, json.id === FLOW ? FLOW : THING), true, `${path} ${JSON.stringify(json)}`);
  }
  const tool = maker({ '/things': { id: THING } }); await use(tool, {}, async (gw) => gw.call('POST', '/things', { locationId: MINE })); assert.equal(await usesIt(tool), true, 'made by another tool of ours');
});

test('a new pipeline, and then a deal in its first stage', async () => {
  const w = maker({ '/opportunities/pipelines': { id: THING, stages: [{ id: STEP, name: 'New' }] }, '/things': { id: T2 } }); await w.post('/opportunities/pipelines', { locationId: MINE, name: 'x', stages: [{ name: 'New' }] });
  assert.equal((await w.post('/deals', { pipelineId: THING, pipelineStageId: STEP })).ok, true); assert.match((await w.post('/deals', { contactId: STEP })).detail, ASKS, 'a stage is known as a stage only');
  await w.post('/things', { locationId: MINE, pipelineStageId: STEP }); assert.equal(await usesIt(w, T2), true, 'and what is made in that stage is ours too');
});

test('a record that stands in a wrapper of the same create, with its rows beside it: both are ours, and nothing else in there', async () => {
  const at = '/restaurants/floor/plans/quick-setup', make = async (setup, body = { locationId: MINE, planName: 'x' }) => { const w = maker({ [at]: { success: true, data: { setup } } }); await loaded(w); assert.equal((await w.post(at, body)).ok, true); return w; };
  const w = await make({ floorPlan: { _id: THING, name: 'x' }, tables: [{ _id: STEP, label: 'T1' }], maker: { id: T3 } });
  assert.equal(await usesIt(w), true); const n = w.calls.length; assert.equal((await rawWrite(w, `/restaurants/floor/${THING}`, { body: { name: 'y' } })).ok, true); assert.equal(w.calls.length, n + 1, 'no read before it');
  assert.equal((await w.post(`/restaurants/floor/${THING}/joins`, { locationId: MINE, tableIds: [STEP] })).ok, true, 'its table, under the name of a table'); assert.equal(await usesIt(w, STEP), false, 'a table is known as a table only'); assert.equal(await usesIt(w, T3), false, 'a part that the route does not name');
  const named = await make({ floorPlan: { _id: THING, locationId: MINE } }); assert.equal(await usesIt(named), true, 'it names our account itself');
  for (const [what, setup, body] of [['another account beside it', { floorPlan: { _id: THING }, from: { locationId: OTHER } }], ['another account in it', { floorPlan: { _id: THING, source: OTHER } }], ['one level deeper', { plan: { floorPlan: { floorPlan: { _id: THING } } } }], ['no account in the request', { floorPlan: { _id: THING } }, { planName: 'x' }], ['an id that we sent', { floorPlan: { _id: THING } }, { locationId: MINE, planName: `copy of ${THING}` }]]) assert.equal(await usesIt(await make(setup, body)), false, what);
});

test('it teaches nothing when somebody else could be meant', async () => {
  const at = '/things', mine = { locationId: MINE };
  for (const [what, body, json, extra] of [
    ['no account in the request', { a: 1 }, { id: THING }], ['an account of the agency kind', { altId: MINE, altType: 'company' }, { id: THING }], ['the account only deep inside the body', { a: mine }, { id: THING }],
    ['a part that the route does not name', mine, { user: { id: THING }, template: { id: THING } }], ['a list', mine, { rows: [{ id: THING }] }], ['deep inside', mine, { id: 'x', thing: { part: { id: THING } } }],
    ['an id that we sent', { ...mine, name: `copy of ${THING}` }, { id: THING }], ['a record of another kind of account', mine, { id: THING, altId: 'Company0000000000001', altType: 'company' }],
    ['another account inside the answer', mine, { id: THING, parts: [{ from: { locationId: OTHER } }] }], ['another account of a word nobody expects', mine, { id: THING, source: OTHER }], ['an account that is on no list', mine, { id: THING, parts: [{ from: { locationId: 'LocGhost000000000005' } }] }], ['the request names such a one too', { ...mine, altId: 'LocGhost000000000005' }, { id: THING }],
    ['an object in the body that nobody knows', { ...mine, content: { from: { id: T2 } } }, { id: THING }], ['the same, with the word of the user', { ...mine, sourceId: T2 }, { id: THING }, CHECKED],
  ]) { const w = maker({ [at]: json }); await loaded(w); const r = await w.post(at, body, extra); assert.equal(r.ok, true, `${what}: ${JSON.stringify(r)}`); assert.equal(await usesIt(w), false, what); }
  for (const [what, path, more] of [['a check', at, { isCheck: () => true }], ['a POST that reads', at, { isRead: () => true }], ['a route of many accounts', '/snapshots/v2/new', {}], ['an error', at, {}, no(422)]]) { const w = maker({ [path]: what === 'an error' ? no(422) : { id: THING } }); await w.post(path, mine, more); assert.equal(await usesIt(w), false, what); }
  const behind = maker({ [`/shops/${T2}/things`]: { id: THING } }); assert.equal((await behind.post(`/shops/${T2}/things`, mine, CHECKED)).ok, true); assert.equal(await usesIt(behind), false, 'behind an object that nobody knows');
  const put = world({ answer: (m) => (m === 'PUT' ? yes({ id: THING }) : undefined) }); await rawWrite(put, '/things/new', { body: mine }); assert.match((await rawWrite(put, '/notes', { method: 'POST', body: { thingId: THING } })).detail, ASKS, 'a PUT is no create');
  const stopped = maker({ [at]: { id: THING, locationId: OTHER } }); refused(await stopped.post(at, mine), /belongs to another account/); assert.equal(await usesIt(stopped), false);
});

test('with two accounts: it is of the one that the create names, and an object that is known already keeps its account', async () => {
  const w = maker({ '/things': { id: THING } }, { allowed: [MINE, SECOND] }); await w.post('/things', { locationId: SECOND }, { args: { locationId: SECOND } }); const r = await w.post('/notes', { thingId: THING }); assert.match(r.detail, /names an object of another account/);
  const both = maker({ '/things': { id: THING } }, { allowed: [MINE, SECOND] }); await both.post('/things', { locationId: MINE, note: `for ${SECOND}` }); assert.equal(await usesIt(both), false, 'two of our accounts in one request');
  const known = world({ allowed: [MINE, SECOND], answer: (m, p) => (p === '/things' ? yes(m === 'GET' ? { id: THING, locationId: SECOND } : { id: THING }) : undefined) }); await use(known, { locationId: SECOND }, async (gw) => gw.call('GET', '/things')); await rawWrite(known, '/things', { method: 'POST', body: { locationId: MINE } }); assert.match((await rawWrite(known, '/notes', { method: 'POST', body: { thingId: THING } })).detail, /names an object of another account/);
});

// ---- bl-1613: the answer of a create is compared with the list of the other accounts, so the list has to be there ----
const FROM = { '/things': { id: THING, source: OTHER } }, MAKE = ['/things', { locationId: MINE }];

test('the list comes late: the first create waits for it when its answer holds an id that nobody knows, and learns nothing from the id of another account', async () => {
  const late = (ms) => () => new Promise((r) => { setTimeout(() => r(yes(LIST)), ms); });
  const w = maker(FROM, { list: late(30) }), r = await w.post(...MAKE); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.lists.length, 1); assert.equal(await usesIt(w), false);
  const user = maker({ '/things': { id: THING, createdBy: 'User0000000000000001' } }, { list: late(30) }); await user.post(...MAKE); assert.equal(user.lists.length, 1); assert.equal(await usesIt(user), true, 'the list is there and does not hold it');
});

test('the list fails, or holds a part only: an answer with an id that nobody knows teaches nothing, one with its own id does', async () => {
  for (const [what, list] of [['it fails', () => no(500)], ['a part of it', (path) => (/skip=0/.test(path) ? yes({ ...LIST, hit: [{ count: 9 }] }) : no(500))]]) {
    const w = maker({ '/things': { id: THING, createdBy: 'User0000000000000001' } }, { list }); assert.equal((await w.post(...MAKE)).ok, true, what); assert.equal(await usesIt(w), false, what);
    const plainOne = maker({ '/things': { id: THING, title: 'x' } }, { list }); await plainOne.post(...MAKE); assert.equal(await usesIt(plainOne), true, `${what}, and the answer holds nothing strange`);
  }
});

test('controls: no list is read for an answer that holds the new id and our account only; with a list that fails, an id that we sent is not strange', async () => {
  const w = maker({ '/things': { id: THING, locationId: MINE, part: { id: THING } } }); await w.post(...MAKE); assert.equal(w.lists.length, 0); assert.equal(await usesIt(w), true);
  const sent = maker({ '/things': { id: THING, folder: STEP } }, { list: () => no(500) }); await sent.post('/things', { locationId: MINE, note: `in ${STEP}` }); assert.equal(await usesIt(sent), true);
});

test('the course steps of the live round, through the real raw_request', async () => {
  const uuid = (n) => `${String(n).repeat(8)}-aaaa-4aaa-8aaa-${String(n).repeat(12)}`, ids = { products: uuid(1), categories: uuid(2), posts: uuid(3), offers: uuid(4) }, w = world({ answer: (m, p) => (m === 'POST' ? yes({ id: ids[p.split('/').at(-1)], title: 'x' }) : undefined) }), send = server(w);
  const make = (what, body) => send('raw_request', { method: 'POST', path: `${COURSE}/${what}`, body, confirm: true });
  for (const [what, body] of [['products', { title: 'Course', description: 'x' }], ['categories', { title: 'Chapter', productId: ids.products, sequenceNo: 0, dripDays: 3, parentCategory: null, visibility: 'draft', lockedBy: null, lockedByCategory: null, posterImage: '', commentPermission: null, metadata: null }], ['posts', { title: 'Lesson', productId: ids.products, categoryId: ids.categories, sequenceNo: 0, posterImage: null, lockedByPost: null }], ['offers', { title: 'Offer', products: [ids.products] }]]) { const r = await make(what, body); assert.equal(r.ok, true, `${what}: ${JSON.stringify(r).slice(0, 500)}`); }
  assert.equal(w.sent(), 4); const other = server(world()); assert.match((await other('raw_request', { method: 'POST', path: `${COURSE}/categories`, body: { title: 'Chapter', productId: ids.products }, confirm: true })).detail, ASKS, 'a course that nobody made here is still asked for');
});

// ---- 1.79: the name of a field is no object, and a record can say its id with its own name ----
const TEXT = '/reputation/settings/review-request/sms/template', TEXTS = '/reputation/settings/review-request/sms/templates', MSG = 'aaaa1111bbbb2222cccc3333', FOLDER = 'dddd4444eeee5555ffff6666';
const WORDS = { templateName: 'Ask', templateMessage: 'Hello', templateImageEnabled: false, templateButtonEnabled: false, templateButtonName: 'Leave a review', templateImageUrl: '', templateCustomImageUrl: '' };
const ofMsg = (more = {}) => ({ templateId: MSG, locationId: MINE, ...WORDS, ...more }), change = (send, body = WORDS) => send('raw_request', { method: 'PUT', path: `${TEXT}?locationId=${MINE}&templateId=${MSG}`, body, confirm: true });

test('a field whose name has the length of an id is not asked for: the message that asks for a review, and the save of a contract', async () => {
  const w = world({ answer: (m) => (m === 'POST' ? yes({ template: ofMsg() }) : undefined) }), send = server(w), made = await send('raw_request', { method: 'POST', path: `${TEXT}?locationId=${MINE}`, body: WORDS, confirm: true });
  assert.equal(made.ok, true, JSON.stringify(made)); const changed = await change(send); assert.equal(changed.ok, true, `the id of the create is known: ${JSON.stringify(changed)}`); assert.equal(w.sent(), 2);
  for (const key of ['notificationSettings', 'templateImageEnabled', 'sourceConversationId']) { assert.equal(key.length, 20); const x = world(); assert.equal((await rawWrite(x, '/copies', { method: 'POST', body: { [key]: {} } })).ok, true, key); assert.match((await rawWrite(world(), '/copies', { method: 'POST', body: { [key]: T2 } })).detail, ASKS, `${key}: its value is still asked for`); }
});
test('a key that can be an id is still asked for, and one that is an account of somebody else is refused', async () => {
  for (const key of [T2, 'NotificationSettings', 'notificationSettingS', 'aBcDeFgHiJkLmNoPqRsT', 'notificationSettingX', 'noTificationSettings', MSG]) assert.match((await rawWrite(world(), '/copies', { method: 'POST', body: { [key]: {} } })).detail ?? 'sent', key === 'noTificationSettings' ? /sent/ : ASKS, key);
  const word = 'someOtherAccountName', w = await loaded(world({ list: () => yes({ hit: [{ count: 2 }], locations: [{ _id: MINE }, { _id: word }] }) })); assert.equal(word.length, 20); refused(await rawWrite(w, '/copies', { method: 'POST', body: { [word]: {} } }), /./); assert.equal(w.sent(), 0);
});
test('{templates: [{templateId, locationId}]}: the id is the one of the record, and only the name under which it stands counts', async () => {
  const after = async (json, body = WORDS) => { const w = world({ answer: (m) => (m === 'GET' ? yes(json) : undefined) }), send = server(w); await send('raw_request', { method: 'GET', path: `${TEXTS}?filters[locationId]=${MINE}&pagination[page]=0&pagination[size]=50` }); return change(send, body); };
  assert.equal((await after({ templates: [ofMsg()], count: 1 })).ok, true); assert.equal((await after({ data: { template: ofMsg() } })).ok, true);
  for (const [what, json] of [['a name that says something else', { rows: [ofMsg()] }], ['no account', { templates: [{ templateId: MSG, templateName: 'x' }] }], ['it has an id of its own', { templates: [ofMsg({ id: FOLDER })] }], ['deep inside', { templates: [{ id: FOLDER, locationId: MINE, template: { templateId: MSG } }] }]]) assert.match((await after(json)).detail ?? 'sent', ASKS, what);
  refused(await after({ templates: [ofMsg({ locationId: OTHER })] }), /./); const beside = world({ answer: (m) => (m === 'GET' ? yes({ templates: [ofMsg({ folderId: FOLDER })] }) : undefined) }), send = server(beside); await send('raw_request', { method: 'GET', path: `${TEXTS}?filters[locationId]=${MINE}&pagination[page]=0&pagination[size]=50` }); assert.match((await rawWrite(beside, '/copies', { method: 'POST', body: { folderId: FOLDER } })).detail, ASKS, 'the folder beside it is no id of the record');
  const echo = world({ answer: (m) => (m === 'POST' ? yes({ template: ofMsg() }) : undefined) }), say = server(echo); await say('raw_request', { method: 'POST', path: `${TEXT}?locationId=${MINE}`, body: { ...WORDS, templateName: `x ${MSG}` }, confirm: true }); assert.match((await change(say)).detail ?? 'sent', ASKS, 'an id that we sent ourselves teaches nothing');
});

// ---- 1.79: a change of a user never takes access to the accounts of others away ----
const USER = 'User0000000000000007', stored = (locationIds, more = {}) => ({ id: USER, firstName: 'Ana', roles: { type: 'account', role: 'user', locationIds }, ...more });
const people = (answer) => { const calls = [], tools = {}, state = { allowedLocations: new Set([MINE]) }, makeGw = (o = {}) => ({ loc: o.loc, rail: o.rail ?? 'jwt', uid: 'U1', companyId: 'C1', call: async (method, path, body) => { if (path.startsWith('/locations/search?companyId=C1')) return yes({ hit: [{ count: 2 }], locations: [{ _id: MINE, name: 'We' }, { _id: OTHER, name: 'Client A' }] }); calls.push({ method, path, body }); return method === 'GET' ? answer(path) : yes({ ok: true }); } }); registerTools({ registerTool: (name, def, h) => { tools[name] = h; } }, { state, makeGw });
  return { calls, writes: () => calls.filter((c) => c.method !== 'GET'), send: async (args) => JSON.parse((await tools.raw_request({ locationId: MINE, confirm: true, ownerUnknown: 'checked', ...args })).content[0].text) }; };

/** With the second yes, where the request needs one (role and rights, send-class.mjs). */
const twice = async (w, args) => { const first = await w.send(args); return first.code === 'SEND_CLASS_ACK_REQUIRED' ? w.send({ ...args, acknowledge: first.data.sendClass.ackToken }) : first; };
test('a user is read, and the form goes back with the shorter list: it is refused, and says why and what goes', async () => {
  const w = people(() => yes(stored([MINE, OTHER]))), read = await w.send({ method: 'GET', path: `/users/${USER}?companyId=C1&locationId=${MINE}` }); assert.equal(read.ok, true, read.detail); const form = read.data.json; assert.deepEqual(form.roles.locationIds, [MINE]); assert.equal(form.hiddenOutsideBinding, 1);
  const back = { method: 'PUT', path: `/users/${USER}`, body: { ...form, firstName: 'Anna' } }, r = await twice(w, back); assert.equal(r.ok, false); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.detail, /stored user can open accounts that this server is not bound to.*whole new one/); assert.match(r.remediation, /Nothing was sent.*leave out locationIds, roles as a whole, type and role, and permissions, scopes, scopesAssignedToOnly/s); assert.doesNotMatch(JSON.stringify(r), /LocOther|Client A/); assert.equal(w.writes().length, 0);
  const small = await w.send({ method: 'PUT', path: `/users/${USER}?locationId=${MINE}`, body: { firstName: 'Anna', locationId: MINE, companyId: 'C1' } }); assert.equal(small.ok, true, small.detail); assert.equal(w.writes().length, 1);
});
test('the list of a user in any spelling, by any method, and a stored user that nobody can read', async () => {
  const bodies = [{ locationIds: [MINE] }, { roles: { locationIds: [MINE] } }, { location_ids: [MINE] }, { 'roles.locationIds': [MINE] }, { 'roles[locationIds]': [MINE] }, { LocationIds: [] }, { user: { roles: { locationIds: [MINE] } } }, { roles: { type: 'account', role: 'admin' } }, { roles: { locations: [MINE] } }, { subAccountIds: [MINE] }, [{ locationIds: [MINE] }], JSON.stringify({ locationIds: [MINE] })];
  for (const body of bodies) for (const method of ['PUT', 'PATCH', 'POST']) for (const path of [`/users/${USER}`, `/Users/${USER}?locationId=${MINE}`, `/%75sers/${USER}/`]) { const w = people(() => yes(stored([MINE, OTHER]))), r = await twice(w, { method, path, body }); assert.equal(r.code, 'LOCATION_FORBIDDEN', `${method} ${path} ${JSON.stringify(body)}`); assert.equal(w.writes().length, 0, `${method} ${path} ${JSON.stringify(body)}`); }
  for (const [what, answer] of [['403', () => no(403)], ['it throws', () => { throw new Error('x'); }], ['no list in it', () => yes({ id: USER, firstName: 'Ana' })], ['another user', () => yes({ ...stored([MINE]), id: 'User0000000000000008' })], ['empty', () => yes(null)]]) { const w = people(answer), r = await w.send({ method: 'PUT', path: `/users/${USER}`, body: { locationIds: [MINE] } }); assert.equal(r.ok, false, what); assert.equal(w.writes().length, 0, what); assert.match(r.detail, /nobody can read which ones/, what); }
  for (const json of [stored([MINE], { locations: { [OTHER]: {} } }), stored([MINE, 'LocNobody00000000009']), { user: stored([OTHER]) }]) { const w = people(() => yes(json)); assert.equal((await w.send({ method: 'PUT', path: `/users/${USER}`, body: { locationIds: [MINE] } })).ok, false); assert.equal(w.writes().length, 0); }
});
test('a user who can open only our accounts: the change goes, with the list too', async () => { for (const json of [stored([MINE]), { user: stored([MINE]) }]) { const w = people(() => yes(json)), r = await twice(w, { method: 'PUT', path: `/users/${USER}`, body: { firstName: 'Anna', roles: { type: 'account', role: 'user', locationIds: [MINE] } } }); assert.equal(r.ok, true, r.detail); assert.equal(w.writes().length, 1); } });

test('a change of a user with only type and role gets the same look at the stored user', async () => {
  const bodies = [{ type: 'account', role: 'user' }, { role: 'admin' }, { type: 'agency' }, { Role: 'admin' }, { user: { role: 'admin' } }, { 'roles.role': 'admin' }, JSON.stringify({ type: 'account', role: 'user' })];
  const go = async (json, body, path = `/users/${USER}`) => { const w = people(() => yes(json)), first = await w.send({ method: 'PUT', path, body }), ack = first.data?.sendClass?.ackToken, r = await w.send({ method: 'PUT', path, body, acknowledge: ack }); return [first, r, w]; };
  for (const body of bodies) { const [first, r, w] = await go(stored([MINE, OTHER]), body); assert.equal(first.code, 'SEND_CLASS_ACK_REQUIRED', JSON.stringify(body)); assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(body)); assert.match(r.detail, /\((?:role|type|role, type|roles, role)\), and the stored user can open accounts that this server is not bound to/); assert.match(r.remediation, /type and role/); assert.equal(w.writes().length, 0);
    const [, ok, v] = await go(stored([MINE]), body); assert.equal(ok.ok, true, `${JSON.stringify(body)}: ${ok.detail}`); assert.equal(v.writes().length, 1); }
  const [, q, w] = await go(stored([MINE, OTHER]), { firstName: 'Ana' }, `/users/${USER}?role=admin`); assert.equal(q.code, 'LOCATION_FORBIDDEN'); assert.equal(w.writes().length, 0);
});
test('the look at the stored user: a list of changes, and a user who is named in the body or in the address of /users', async () => {
  const cases = [['PATCH', `/users/${USER}`, [{ op: 'replace', path: '/role', value: 'admin' }]], ['PUT', '/users/', { id: USER, locationIds: [MINE] }], ['POST', '/users', { userId: USER, type: 'account', role: 'user' }], ['POST', `/users/?userId=${USER}`, { roles: { role: 'user' } }], ['PUT', '/users/', { user: { _id: USER, role: 'user' } }]];
  for (const [method, path, body] of cases) { const what = `${method} ${path} ${JSON.stringify(body)}`, w = people(() => yes(stored([MINE, OTHER]))), r = await twice(w, { method, path, body }); assert.equal(r.code, 'LOCATION_FORBIDDEN', what); assert.match(r.detail, /stored user can open accounts/, what); assert.equal(w.writes().length, 0, what);
    const v = people(() => yes(stored([MINE]))), ok = await twice(v, { method, path, body }); assert.equal(ok.ok, true, `${what}: ${ok.detail}`); assert.equal(v.writes().length, 1, what); }
  // A list of changes that names locationIds does not get as far as this look: the rule about filters (location-binding.mjs) refuses it, also for a user with our accounts only.
  for (const body of [[{ op: 'replace', path: '/roles/locationIds', value: [MINE] }], [{ op: 'remove', path: '/locationIds/1' }], { changes: [{ field: 'locationIds', value: [MINE] }] }]) { const w = people(() => yes(stored([MINE, OTHER]))), r = await twice(w, { method: 'PATCH', path: `/users/${USER}`, body }); assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(body)); assert.equal(w.writes().length, 0, JSON.stringify(body)); }
  const nobody = people(() => yes(stored([MINE]))), r = await twice(nobody, { method: 'PUT', path: '/users/', body: { role: 'user' } }); assert.equal(r.code, 'LOCATION_FORBIDDEN'); assert.match(r.detail, /nobody can read which ones/); assert.equal(nobody.writes().length, 0);
  const two = people((path) => yes(path.endsWith(USER) ? stored([MINE]) : { ...stored([MINE, OTHER]), id: 'User0000000000000008' })), both = await twice(two, { method: 'PUT', path: '/users/', body: { ids: [USER, 'User0000000000000008'], role: 'user' } }); assert.equal(both.code, 'LOCATION_FORBIDDEN', 'one of two is enough'); assert.equal(two.writes().length, 0);
});
test('both gates read the same words: each word of role and rights, in the body and behind the id, starts the look at the stored user', async () => {
  const WORDS = { permissions: { campaignsEnabled: false }, scopes: [], scopesAssignedToOnly: [], role: 'user', type: 'account', roles: { role: 'user' } }, at = `/users/${USER}`;
  for (const [word, value] of Object.entries(WORDS)) for (const [path, body] of [[at, { [word]: value }], [at, { firstName: 'Ana', user: { [word]: value } }], [`${at}/${word}`, { value: 1 }], [`${at}/x/${word.toLowerCase()}/y`, { value: 1 }], [`${at}?${word}=x`, { value: 1 }], ['/users/', { id: USER, [word]: value }]]) for (const method of ['PUT', 'PATCH', 'POST']) {
    const what = `${method} ${path} ${JSON.stringify(body)}`, args = { method, path, body }, w = people(() => yes(stored([MINE, OTHER]))), first = await w.send(args); assert.equal(first.code, 'SEND_CLASS_ACK_REQUIRED', what); assert.equal(w.writes().length, 0, `${what}: before the second yes`);
    const r = await w.send({ ...args, acknowledge: first.data.sendClass.ackToken }); assert.equal(r.code, 'LOCATION_FORBIDDEN', what); assert.match(r.detail, /stored user can open accounts/, what); assert.ok(r.detail.includes(word), `${what}: it names the field: ${r.detail}`); assert.match(r.remediation, /permissions, scopes, scopesAssignedToOnly/); assert.doesNotMatch(JSON.stringify(r), /LocOther/); assert.equal(w.writes().length, 0, `${what}: after it`);
    const v = people(() => yes(stored([MINE]))), ask = await v.send(args); assert.equal(ask.code, 'SEND_CLASS_ACK_REQUIRED', what); assert.equal(v.writes().length, 0, what); const ok = await v.send({ ...args, acknowledge: ask.data.sendClass.ackToken }); assert.equal(ok.ok, true, `${what}: ${ok.detail}`); assert.equal(v.writes().length, 1, what); }
  for (const list of [[MINE], [MINE, OTHER]]) { const w = people(() => yes(stored(list))), r = await w.send({ method: 'PUT', path: at, body: { firstName: 'Ana' } }); assert.equal(r.ok, true, r.detail); assert.equal(w.writes().length, 1, 'a first name goes with one yes, whoever else the user can open'); }
});
