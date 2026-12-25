import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

// The store internal tools (shipping profiles, pickup locations) against a fake gateway. Fake ids only.
const LOC = 'FAKELOC0001';
const T = (n) => TOOLS.find((t) => t.name === n);
const NAMES = ['list_shipping_profiles', 'create_shipping_profile', 'update_shipping_profile', 'delete_shipping_profile',
  'list_pickup_locations', 'create_pickup_location', 'update_pickup_location', 'delete_pickup_location'];
const BAD_ROUTE = /send|notify|payment|checkout|order|stripe|carrier/i;
const ADDRESS = { streetName: '1 Test St', city: 'Testville', state: 'CA', country: 'US', zipCode: '00000' };

// A fake that behaves like the live routes: altId+altType required on every call, limit/offset paging (page size 10),
// the list answers {data:[rows], total|totalCount}, a create answers 201 with the new row, an update/delete answers 200.
const fakeGw = ({ profiles = [], pickups = [], ignoreWrites = false, noId = false, stickyDelete = false, putChangesRelations = false } = {}) => {
  const P = new Map(profiles.map((x) => [x._id, { ...x }]));
  const K = new Map(pickups.map((x) => [x._id, { ...x }]));
  let n = 0; const mint = () => `FAKENEW${++n}`;
  const calls = [];
  const gw = {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const u = new URL(path, 'https://fake.test');
      const q = u.searchParams;
      if (q.get('altId') !== LOC || q.get('altType') !== 'location') return { ok: false, status: 422, json: { message: ['altId should not be empty'] } };
      const route = u.pathname;
      const store = route.startsWith('/store/shipping-profile') ? P : route.startsWith('/store/pickup-store') ? K : null;
      if (!store) throw new Error(`unexpected call ${method} ${path}`);
      const idm = route.match(/^\/store\/[a-z-]+\/([^/]+)$/);
      if (method === 'GET' && !idm) {
        const off = Number(q.get('offset') ?? 0); const lim = Number(q.get('limit') ?? 10);
        const rows = [...store.values()].slice(off, off + lim);
        return { ok: true, status: 200, json: { data: rows, ...(store === P ? { total: store.size } : { totalCount: store.size }), status: true } };
      }
      // The change of a pickup location comes to the address of the create with its _id, and the switch has its own address.
      if (route === '/store/pickup-store/update-active' && method === 'PATCH') { if (!ignoreWrites) K.get(body._id).isActive = body.isActive; return { ok: true, status: 200, json: {} }; }
      if (method === 'POST' && !idm && body._id) { if (!ignoreWrites) Object.assign(K.get(body._id), body); return { ok: true, status: 201, json: { data: { ...K.get(body._id) }, status: true } }; }
      if (method === 'POST' && !idm) {
        const id = mint();
        store.set(id, { _id: id, altId: LOC, altType: 'location', ...body });
        return { ok: true, status: 201, json: noId ? { status: true } : { data: { _id: id, ...body }, status: true } };
      }
      if (method === 'PUT' && idm) { if (!ignoreWrites) Object.assign(store.get(idm[1]), body, putChangesRelations ? { priceIds: ['FAKEPRICE9'] } : {}); return { ok: true, status: 200, json: {} }; }
      if (method === 'DELETE' && idm) { if (!stickyDelete) store.delete(idm[1]); return { ok: true, status: 200, json: {} }; }
      throw new Error(`unexpected call ${method} ${path}`);
    },
  };
  return { gw, P, K };
};
const run = (name, args, fx) => T(name).handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return fx.gw; } });
const writes = (fx) => fx.gw.calls.filter((x) => x.method !== 'GET');
const profile = (i) => ({ _id: `FAKEPROF${i}`, altId: LOC, altType: 'location', name: `Profile ${i}`, nameLowerCase: `profile ${i}`, priceIds: [], stores: [] });
const PICKUP = { name: 'TEST pickup', address: ADDRESS, pickupInstructions: 'ask at the desk', expectedPickupTime: { minHours: 1, maxHours: 2, text: 'soon' }, charge: { amount: 0, taxes: [] }, isActive: false };

test('all eight tools are registered, on the backend origin, none names a send, payment or carrier route', () => {
  for (const n of NAMES) {
    const t = T(n); assert.ok(t, n);
    for (const cap of t.capabilities) { assert.equal(cap.origin, 'https://backend.leadconnectorhq.com'); assert.equal(BAD_ROUTE.test(cap.path), false, `${n} ${cap.path}`); }
  }
});

test('list_shipping_profiles pages to the list total, reads only', async () => {
  const fx = fakeGw({ profiles: Array.from({ length: 13 }, (_, i) => profile(i + 1)) });
  const r = await run('list_shipping_profiles', {}, fx);
  assert.equal(r.ok, true); assert.equal(r.data.count, 13); assert.equal(r.data.complete, true);
  assert.deepEqual(r.data.profiles[0], { id: 'FAKEPROF1', name: 'Profile 1', priceCount: 0, storeCount: 0 });
  assert.equal(fx.gw.calls.length, 2); assert.equal(writes(fx).length, 0);
  assert.match(fx.gw.calls[1].path, /limit=10&offset=10/);
});

test('create_shipping_profile previews without confirm, then sends the proven body and reads back by the returned id', async () => {
  const fx = fakeGw();
  const p = await run('create_shipping_profile', { name: 'TEST profile' }, fx);
  assert.equal(p.data.preview, true); assert.equal(fx.gw.calls.length, 0);
  const r = await run('create_shipping_profile', { name: 'TEST profile', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created'); assert.equal(r.data.profile.name, 'TEST profile');
  assert.deepEqual(writes(fx)[0].body, { name: 'TEST profile', altId: LOC, altType: 'location' });
  assert.equal(writes(fx)[0].path, '/store/shipping-profile?altId=FAKELOC0001&altType=location');
});

test('create_shipping_profile with no id in the answer finds the row by a unique name, or says unconfirmed', async () => {
  const fx = fakeGw({ noId: true });
  const r = await run('create_shipping_profile', { name: 'TEST profile', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created');
  const fx2 = fakeGw({ noId: true, profiles: [{ ...profile(1), name: 'TEST profile' }] });
  const s = await run('create_shipping_profile', { name: 'TEST profile', confirm: true }, fx2);
  assert.equal(s.data.outcome, 'unconfirmed');
});

test('update_shipping_profile refuses a wrong expectedName, applies and reads back, and reports a silent no-op', async () => {
  const fx = fakeGw({ profiles: [profile(1), profile(2)] });
  const no = await run('update_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 2', name: 'x', confirm: true }, fx);
  assert.equal(no.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('update_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 1', name: 'Renamed', confirm: true }, fx);
  assert.equal(r.data.applied, true); assert.deepEqual(writes(fx)[0].body, { name: 'Renamed', altId: LOC, altType: 'location' });
  const fx2 = fakeGw({ profiles: [profile(1)], ignoreWrites: true });
  const s = await run('update_shipping_profile', { profileId: 'FAKEPROF1', name: 'Renamed', confirm: true }, fx2);
  assert.equal(s.data.outcome, 'not-applied');
});

test('update_shipping_profile refuses a profile that holds prices or stores, in preview and with confirm, and sends nothing', async () => {
  // the live PUT proof renamed only an empty profile; a PUT of {name, altId, altType} may drop priceIds and stores
  const full = { ...profile(1), priceIds: ['FAKEPRICE1', 'FAKEPRICE2'], stores: ['FAKESTORE1'] };
  const onlyPrices = { ...profile(2), priceIds: ['FAKEPRICE3'] };
  const onlyStores = { ...profile(3), stores: ['FAKESTORE2'] };
  const fx = fakeGw({ profiles: [full, onlyPrices, onlyStores] });
  for (const id of ['FAKEPROF1', 'FAKEPROF2', 'FAKEPROF3']) {
    for (const confirm of [false, true]) {
      const r = await run('update_shipping_profile', { profileId: id, name: 'Renamed', confirm }, fx);
      assert.equal(r.ok, false, `${id} confirm=${confirm}`);
      assert.match(JSON.stringify(r), /prices or stores|priceIds|stores/);
    }
  }
  assert.equal(writes(fx).length, 0);
  assert.deepEqual(fx.P.get('FAKEPROF1').priceIds, ['FAKEPRICE1', 'FAKEPRICE2']);
});

test('update_shipping_profile says not-applied when the price or store count changed across the write', async () => {
  const fx = fakeGw({ profiles: [profile(1)], putChangesRelations: true });
  const r = await run('update_shipping_profile', { profileId: 'FAKEPROF1', name: 'Renamed', confirm: true }, fx);
  assert.equal(r.data.outcome, 'not-applied');
  assert.equal(r.data.applied, false);
  assert.match(r.data.note, /count/);
});

test('delete_shipping_profile needs id AND name, confirm, a DELETE with the location query, and proves gone by a complete list', async () => {
  const fx = fakeGw({ profiles: [profile(1), profile(2)] });
  const wrong = await run('delete_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 2', confirm: true }, fx);
  assert.equal(wrong.ok, false); assert.equal(fx.P.size, 2);
  const missing = await run('delete_shipping_profile', { profileId: 'FAKENOPE', expectedName: 'Profile 1', confirm: true }, fx);
  assert.equal(missing.ok, false);
  const pv = await run('delete_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 1' }, fx);
  assert.equal(pv.data.preview, true); assert.equal(fx.P.size, 2);
  const d = await run('delete_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 1', confirm: true }, fx);
  assert.equal(d.data.outcome, 'deleted'); assert.equal(d.data.gone, true); assert.equal(fx.P.has('FAKEPROF2'), true);
  const del = writes(fx)[0];
  assert.equal(del.method, 'DELETE'); assert.match(del.path, /^\/store\/shipping-profile\/FAKEPROF1\?altId=FAKELOC0001&altType=location$/);
});

test('a delete that leaves the row listed says still-listed', async () => {
  const fx = fakeGw({ profiles: [profile(1)], stickyDelete: true });
  const d = await run('delete_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 1', confirm: true }, fx);
  assert.equal(d.data.outcome, 'still-listed'); assert.equal(d.data.gone, false);
});

test('a list too long to page inside the cap is not proof of gone', async () => {
  const fx = fakeGw({ profiles: Array.from({ length: 205 }, (_, i) => profile(i + 1)) });
  const d = await run('delete_shipping_profile', { profileId: 'FAKEPROF1', expectedName: 'Profile 1', confirm: true }, fx);
  assert.equal(d.data.outcome, 'unproven'); assert.equal(d.data.gone, null);
});

test('list_pickup_locations returns the row summary, reads only', async () => {
  const fx = fakeGw({ pickups: [{ _id: 'FAKEPICK1', altId: LOC, altType: 'location', ...PICKUP, deleted: false }] });
  const r = await run('list_pickup_locations', {}, fx);
  assert.equal(r.data.count, 1); assert.equal(r.data.pickups[0].id, 'FAKEPICK1'); assert.equal(r.data.pickups[0].isActive, false);
  assert.equal(writes(fx).length, 0);
});

test('create_pickup_location sends the proven body (address, instructions, time, charge, isActive, location), previews first, reads back', async () => {
  const fx = fakeGw();
  const p = await run('create_pickup_location', { ...PICKUP }, fx);
  assert.equal(p.data.preview, true); assert.equal(fx.gw.calls.length, 0);
  const r = await run('create_pickup_location', { ...PICKUP, confirm: true }, fx);
  assert.equal(r.data.outcome, 'created');
  assert.deepEqual(writes(fx)[0].body, { ...PICKUP, altId: LOC, altType: 'location' });
});

test('create_pickup_location refuses instructions over 2000 characters and an inactive default is kept', async () => {
  const fx = fakeGw();
  const long = await run('create_pickup_location', { ...PICKUP, pickupInstructions: 'x'.repeat(2001), confirm: true }, fx).catch((e) => ({ ok: false, error: e }));
  assert.equal(long.ok, false); assert.equal(fx.gw.calls.length, 0);
  const noActive = { ...PICKUP }; delete noActive.isActive;
  const r = await run('create_pickup_location', { ...noActive, confirm: true }, fx);
  assert.equal(writes(fx)[0].body.isActive, false); assert.equal(r.data.outcome, 'created');
});

test('update_pickup_location sends the whole form with the _id, and a switch alone goes to its own address; both are read back', async () => {
  const row = () => ({ _id: 'FAKEPICK1', altId: LOC, altType: 'location', ...PICKUP }), id = { pickupId: 'FAKEPICK1', expectedName: 'TEST pickup' }, fx = fakeGw({ pickups: [row(), { ...row(), _id: 'FAKEPICK2', name: 'other' }] });
  const p = await run('update_pickup_location', { ...id, name: 'TEST window' }, fx); assert.equal(p.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('update_pickup_location', { ...id, name: 'TEST window', charge: { amount: 3 }, confirm: true }, fx); assert.equal(r.data.outcome, 'applied'); assert.deepEqual(writes(fx)[0].body, { ...PICKUP, name: 'TEST window', charge: { amount: 3, taxes: [] }, _id: 'FAKEPICK1', altId: LOC, altType: 'location' }); assert.equal(fx.K.size, 2, 'no second one was made');
  const on = await run('update_pickup_location', { pickupId: 'FAKEPICK1', expectedName: 'TEST window', isActive: true, confirm: true }, fx); assert.equal(on.data.after.isActive, true); assert.deepEqual([writes(fx)[1].method, writes(fx)[1].path.split('?')[0], writes(fx)[1].body], ['PATCH', '/store/pickup-store/update-active', { altId: LOC, altType: 'location', _id: 'FAKEPICK1', isActive: true }]);
  for (const args of [{ pickupId: 'FAKEPICK2', expectedName: 'TEST window', isActive: false }, { ...id, isActive: false }, { pickupId: 'FAKEPICK1', expectedName: 'TEST window' }]) assert.equal((await run('update_pickup_location', { ...args, confirm: true }, fx)).ok, false); assert.equal(writes(fx).length, 2);
  const taxed = fakeGw({ pickups: [{ ...row(), charge: { amount: 1, taxes: [{ _id: 'FAKETAX1', rate: 5 }] } }] }), tax = await run('update_pickup_location', { ...id, charge: { amount: 3 }, confirm: true }, taxed); assert.equal(tax.data.outcome, 'applied'); assert.deepEqual(writes(taxed)[0].body.charge, { amount: 3, taxes: [{ _id: 'FAKETAX1', rate: 5 }] }, 'the taxes that stand there stay'); const none = fakeGw({ pickups: [{ ...row(), charge: { amount: 1, taxes: [{ _id: 'FAKETAX1', rate: 5 }] } }] }); await run('update_pickup_location', { ...id, charge: { amount: 3, taxes: [] }, confirm: true }, none); assert.deepEqual(writes(none)[0].body.charge.taxes, [], 'an empty list takes them away');
  const times = fakeGw({ pickups: [row()] }); assert.equal((await run('update_pickup_location', { ...id, expectedPickupTime: { minHours: 9, maxHours: 1, text: 'x' }, confirm: true }, times)).ok, false); assert.equal(writes(times).length, 0);
  const deaf = fakeGw({ pickups: [row()], ignoreWrites: true }), d = await run('update_pickup_location', { ...id, name: 'TEST window', confirm: true }, deaf); assert.equal(d.data.outcome, 'not-applied'); assert.deepEqual(d.data.notStored, ['name']);
});

test('delete_pickup_location needs id AND name and proves gone by a complete list', async () => {
  const fx = fakeGw({ pickups: [{ _id: 'FAKEPICK1', altId: LOC, altType: 'location', ...PICKUP }] });
  const wrong = await run('delete_pickup_location', { pickupId: 'FAKEPICK1', expectedName: 'other', confirm: true }, fx);
  assert.equal(wrong.ok, false); assert.equal(fx.K.size, 1);
  const d = await run('delete_pickup_location', { pickupId: 'FAKEPICK1', expectedName: 'TEST pickup', confirm: true }, fx);
  assert.equal(d.data.outcome, 'deleted'); assert.equal(d.data.gone, true);
});

test('a bad id refuses before any call', async () => {
  const fx = fakeGw();
  const r = await run('delete_shipping_profile', { profileId: '../x', expectedName: 'a', confirm: true }, fx);
  assert.equal(r.ok, false); assert.equal(fx.gw.calls.length, 0);
  const s = await T('list_pickup_locations').handler({ locationId: 'a/b' }, { state: {}, makeGw: () => fx.gw });
  assert.equal(s.ok, false); assert.equal(fx.gw.calls.length, 0);
});
