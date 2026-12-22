// manage_snapshot: rename, per-asset status and delete of an own snapshot. Request paths, bodies and read shapes are the ones
// run live on 2026-12-03 (all writes carry ?companyId= on the default rail, as the app sends them).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = () => TOOLS.find((t) => t.name === 'manage_snapshot');
const C = 'COMPANY1';
const OK = (json, status = 200) => ({ ok: true, status, json });
const BAD = (status, json = {}) => ({ ok: false, status, json });

// A small agency: the own list, one snapshot's contents and its asset-status map. Writes change it unless told not to.
const world = ({ rows, contents, status = null, apply = true, answers = {}, total } = {}) => {
  const w = {
    rows: rows ?? [{ id: 's1', name: 'One', location_id: 'LOC' }],
    contents: contents ?? { tags: [{ id: 't1', name: 'a' }, { id: 't2', name: 'b' }], workflow: [{ id: 'w1', name: 'w' }] },
    status,
    calls: [],
  };
  const call = async (method, path, body, rail) => {
    w.calls.push({ method, path, body, rail });
    const u = new URL(path, 'https://x');
    const key = `${method} ${u.pathname}`;
    if (method === 'GET' && /^\/locations\/[^/]+$/.test(u.pathname)) return OK({ location: { companyId: C } });
    for (const [k, v] of Object.entries(answers)) if (key === k) return v;
    if (key === `GET /snapshots/v2/${C}`) {
      const skip = Number(u.searchParams.get('skip'));
      return OK({ snapshots: w.rows.slice(skip, skip + Number(u.searchParams.get('limit'))), totalCount: total ?? w.rows.length });
    }
    if (key === 'GET /snapshots-appengine/snapshot/s1/get_assets') return OK(w.contents);
    if (key === 'GET /snapshots/s1/assets-status') return OK(w.status ? { success: true, data: structuredClone(w.status) } : { success: false, data: {} });
    if (key === 'POST /snapshots/s1/assets-status') {
      if (apply) w.status = Object.fromEntries(Object.entries(body.assetsStatus).map(([c, ids]) => [c, Object.fromEntries(ids.map((i) => [i, true]))]));
      return OK({ success: true }, 201);
    }
    if (key === 'PATCH /snapshots/s1/assets-status') {
      if (apply) for (const [c, m] of Object.entries(body.assetsStatus)) w.status = { ...w.status, [c]: { ...w.status?.[c], ...m } };
      return OK({ success: true });
    }
    if (key === 'POST /snapshots-appengine/snapshot/s1/update') {
      if (apply) w.rows = w.rows.map((r) => (r.id === 's1' ? { ...r, name: body.name } : r));
      return OK({});
    }
    if (key === 'DELETE /snapshots-appengine/snapshot/s1') {
      if (apply) w.rows = w.rows.filter((r) => r.id !== 's1');
      return OK({});
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  w.make = ({ rail } = {}) => ({
    uid: 'USER1',
    companyId: null,
    call: (method, path, body) => call(method, path, body, rail ?? 'backend'),
    readBackUntil: async (fn) => { const hit = await fn(1); return { hit: hit || null, attempts: 1 }; },
  });
  w.writes = () => w.calls.filter((c) => c.method !== 'GET');
  return w;
};
const run = async (args, w = world(), { allowed = ['LOC'] } = {}) => {
  const state = { allowedLocations: allowed === null ? null : new Set(allowed) };
  const r = await tool().handler({ locationId: 'LOC', snapshotId: 's1', expectedName: 'One', confirm: false, ...args }, { state, makeGw: w.make });
  return { r, w };
};
const DEL = { action: 'delete' };
const REN = { action: 'rename', newName: 'Two' };
const FLAG = { action: 'set_asset_status', assetStatus: { tags: { t1: false } } };

test('each action previews without confirm and sends no write', async () => {
  for (const a of [DEL, REN, FLAG]) {
    const { r, w } = await run(a);
    assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r));
    assert.equal(r.data.preview.snapshot.name, 'One');
    assert.deepEqual(w.writes(), []);
  }
});

test('delete sends the appengine DELETE with the agency id on the default rail, and is verified by the own list', async () => {
  const { r, w } = await run({ ...DEL, confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(w.writes(), [{ method: 'DELETE', path: `/snapshots-appengine/snapshot/s1?companyId=${C}`, body: undefined, rail: 'backend' }]);
  assert.equal(r.data.verified, true);
  assert.equal(r.data.deleted, true);
});

test('delete accepted but still listed fails verification', async () => {
  const { r } = await run({ ...DEL, confirm: true }, world({ apply: false }));
  assert.equal(r.ok, false);
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r));
});

test('delete is not reported as done when the own list cannot be read in full afterwards', async () => {
  const w = world();
  const make = w.make;
  let wrote = false;
  w.make = (o) => {
    const g = make(o);
    return { ...g, call: async (m, p, b) => {
      if (wrote && m === 'GET' && p.startsWith('/snapshots/v2/')) return BAD(500);
      const res = await g.call(m, p, b);
      if (m === 'DELETE') wrote = true;
      return res;
    } };
  };
  const { r } = await run({ ...DEL, confirm: true }, w);
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r));
});

test('a wrong name, an id that is not in the own list, or an unreadable list sends nothing', async () => {
  for (const [args, w] of [
    [{ ...DEL, expectedName: 'one' }, world()],
    [DEL, world({ rows: [{ id: 'other', name: 'One', location_id: 'LOC' }] })],
    [DEL, world({ answers: { [`GET /snapshots/v2/${C}`]: BAD(500) } })],
    [DEL, world({ answers: { [`GET /snapshots/v2/${C}`]: OK({ nothing: true }) } })],
  ]) {
    const { r } = await run({ ...args, confirm: true }, w);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.deepEqual(w.writes(), []);
  }
});

test('the snapshot is looked for on every page of the own list', async () => {
  const rows = [...Array.from({ length: 130 }, (_, i) => ({ id: `x${i}`, name: 'n', location_id: 'LOC' })), { id: 's1', name: 'One', location_id: 'LOC' }];
  const { r, w } = await run({ ...DEL, confirm: true }, world({ rows }));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(w.calls.some((c) => c.path.includes('skip=100')));
});

test('a snapshot captured from a sub-account outside the binding is refused with nothing sent', async () => {
  for (const allowed of [['LOC'], null]) {
    const w = world({ rows: [{ id: 's1', name: 'One', location_id: 'CLIENT_B' }] });
    const { r } = await run({ ...DEL, confirm: true }, w, { allowed });
    assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r));
    assert.deepEqual(w.writes(), []);
  }
});

test('a wrong name on an unbound sub-account\'s snapshot answers the binding refusal, not the name', async () => {
  const w = world({ rows: [{ id: 's1', name: 'Client B master', location_id: 'CLIENT_B' }] });
  const { r } = await run({ ...DEL, confirm: true }, w);
  assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r));
  assert.doesNotMatch(JSON.stringify(r), /Client B master/);
});

test('rename sends only the name, with the agency id, and reads it back', async () => {
  const { r, w } = await run({ ...REN, confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(w.writes(), [{ method: 'POST', path: `/snapshots-appengine/snapshot/s1/update?companyId=${C}`, body: { name: 'Two' }, rail: 'backend' }]);
  assert.equal(r.data.name, 'Two');
  assert.equal(r.data.verified, true);
});

test('rename accepted but not applied fails verification', async () => {
  const { r } = await run({ ...REN, confirm: true }, world({ apply: false }));
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r));
});

test('arguments that do not fit the action are refused before anything is read', async () => {
  for (const a of [
    { action: 'rename' }, { action: 'rename', newName: '   ' }, { action: 'rename', newName: 'One' },
    { action: 'set_asset_status' }, { action: 'set_asset_status', assetStatus: { tags: {} } },
    { action: 'delete', newName: 'Two' }, { action: 'delete', assetStatus: { tags: { t1: false } } },
    { action: 'delete', expectedName: '' }, { action: 'rename', newName: 'Two', assetStatus: { tags: { t1: false } } },
  ]) {
    const { r, w } = await run({ ...a, confirm: true });
    assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify([a, r]));
    assert.deepEqual(w.calls, []);
  }
});

test('asset status: an id that is not in the snapshot is refused with nothing sent', async () => {
  const { r, w } = await run({ action: 'set_asset_status', assetStatus: { tags: { nope: false } }, confirm: true });
  assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r));
  assert.deepEqual(w.writes(), []);
});

test('asset status with a map already there is one PATCH, read back, other entries compared', async () => {
  const w = world({ status: { tags: { t1: true, t2: true } } });
  const { r } = await run({ ...FLAG, confirm: true }, w);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(w.writes(), [{ method: 'PATCH', path: `/snapshots/s1/assets-status?companyId=${C}`, body: { assetsStatus: { tags: { t1: false } } }, rail: 'backend' }]);
  assert.deepEqual(w.status, { tags: { t1: false, t2: true } });
  assert.equal(r.data.verified, true);
});

test('asset status with no map yet creates it for every asset first, as the app does, and the preview says so', async () => {
  const pre = await run(FLAG);
  assert.equal(pre.r.data.preview.createsMap, true);
  const { r, w } = await run({ ...FLAG, confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(w.writes().map((c) => [c.method, c.body]), [
    ['POST', { assetsStatus: { tags: ['t1', 't2'], workflow: ['w1'] } }],
    ['PATCH', { assetsStatus: { tags: { t1: false } } }],
  ]);
  assert.deepEqual(w.status, { tags: { t1: false, t2: true }, workflow: { w1: true } });
});

test('asset status accepted but not applied fails verification', async () => {
  const { r } = await run({ ...FLAG, confirm: true }, world({ status: { tags: { t1: true } }, apply: false }));
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r));
});

test('asset status: a change to an entry that was not asked for fails verification, with or without a map before', async () => {
  for (const status of [{ tags: { t1: true, t2: true } }, null]) {
    const w = world({ status });
    const make = w.make;
    w.make = (o) => {
      const g = make(o);
      return { ...g, call: async (m, p, b) => {
        const res = await g.call(m, p, b);
        if (m === 'PATCH') w.status.tags.t2 = false;
        return res;
      } };
    };
    const { r } = await run({ ...FLAG, confirm: true }, w);
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r));
    assert.deepEqual(r.data.mismatched, []);
    assert.deepEqual(r.data.otherChanged, ['tags/t2']);
  }
});

test('asset status: a PATCH refused after the map was created says the map was created', async () => {
  const { r } = await run({ ...FLAG, confirm: true }, world({ answers: { 'PATCH /snapshots/s1/assets-status': BAD(400) } }));
  assert.equal(r.ok, false);
  assert.equal(r.data.mapCreated, true, JSON.stringify(r));
});

test('asset status: an unreadable or unexpected status body sends nothing', async () => {
  for (const answer of [BAD(500), OK({ nothing: true })]) {
    const w = world({ answers: { 'GET /snapshots/s1/assets-status': answer } });
    const { r } = await run({ ...FLAG, confirm: true }, w);
    assert.equal(r.ok, false);
    assert.deepEqual(w.writes(), []);
  }
});

test('a throw after the write is not reported as nothing sent', async () => {
  const w = world();
  const make = w.make;
  w.make = (o) => { const g = make(o); return { ...g, call: async (m, p, b) => { if (m === 'DELETE') throw new Error('socket hang up'); return g.call(m, p, b); } }; };
  const { r } = await run({ ...DEL, confirm: true }, w);
  assert.equal(r.ok, false);
  assert.doesNotMatch(JSON.stringify(r), /nothing was (sent|written)/i);
});
