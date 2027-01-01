// Snapshot reads and guards added 2026-12-03. Request paths, hosts and body shapes are the ones read live on 2026-12-01/02.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../core/tools.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n);
const C = 'COMPANY1';
const OK = (json, status = 200) => ({ ok: true, status, json });
const BAD = (status, json = {}) => ({ ok: false, status, json });

// `routes` is a list of [method, path regex, response | (body, path) => response]. Every call is recorded with its rail.
const gwWith = (routes) => {
  const calls = [];
  const make = ({ rail } = {}) => ({
    uid: 'USER1',
    companyId: null,
    call: async (method, path, body) => {
      calls.push({ method, path, body, rail: rail ?? 'backend' });
      if (method === 'GET' && /^\/locations\/[^/?]+$/.test(path)) return OK({ location: { companyId: C } });
      const hit = routes.find(([m, re]) => m === method && re.test(path));
      if (!hit) throw new Error(`unexpected ${method} ${path}`);
      return typeof hit[2] === 'function' ? hit[2](body, path) : hit[2];
    },
    readBackUntil: async (fn) => ({ hit: await fn(), attempts: 1 }),
  });
  return { calls, make, own: () => calls.filter((c) => !/^\/locations\/[^/?]+$/.test(c.path)) };
};
const run = async (name, args, routes = [], { allowed } = {}) => {
  const gw = gwWith(routes);
  const state = allowed === undefined ? {} : { allowedLocations: allowed === null ? null : new Set(allowed) };
  const r = await tool(name).handler({ locationId: 'LOC', ...args }, { state, makeGw: gw.make });
  return { r, gw };
};

// ── list_snapshots: one list route per tab ──────────────────────────────────────────────────────

test('list_snapshots type:imported reads the same route with type=imported, and an empty tab is returned as empty', async () => {
  const { r, gw } = await run('list_snapshots', { type: 'imported' }, [['GET', /^\/snapshots\/v2\//, OK({ snapshots: [], totalCount: 0 })]]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().map((c) => c.path), [`/snapshots/v2/${C}?companyId=${C}&skip=0&limit=20&type=imported`]);
  assert.deepEqual([r.data.type, r.data.count, r.data.totalCount, r.data.snapshots], ['imported', 0, 0, []]);
});

test('list_snapshots without a type still reads the account\'s own list', async () => {
  const { r, gw } = await run('list_snapshots', {}, [['GET', /^\/snapshots\/v2\//, OK({ snapshots: [{ _id: 's1', name: 'One', locationId: 'SRC' }], totalCount: 1 })]]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(gw.own()[0].path, /&type=own$/);
  assert.equal(r.data.type, 'own');
  assert.equal(r.data.snapshots[0].id, 's1');
});

test('list_snapshots type:shared reads the share list and returns no field it does not name', async () => {
  const row = { _id: 'share1', snapshotId: 's9', name: 'Shared one', sourceLocationId: 'SRC', status: 'accepted', type: 'normal', snapshotVersion: 3, version: 2, companyId: C, someLink: 'https://example.invalid/capability' };
  const { r, gw } = await run('list_snapshots', { type: 'shared' }, [['GET', /^\/snapshots\/list\/share-accounts\/v2\?/, OK({ shareAccounts: [row], totalCount: 1 })]]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().map((c) => c.path), [`/snapshots/list/share-accounts/v2?companyId=${C}&skip=0&limit=20&sort_by=name&order=asc`]);
  assert.deepEqual(r.data.snapshots, [{ id: 's9', shareId: 'share1', name: 'Shared one', status: 'accepted', locationId: 'SRC', type: 'normal', version: 3, updatedAt: null }]);
  assert.equal(r.data.totalCount, 1);
});

test('list_snapshots type:templates reads the template gallery', async () => {
  const row = { _id: 't1', snapshotId: 's7', name: 'Dental', category: 'Health', overview: 'x', version: 4, imageUrl: 'https://example.invalid/i.png', setupUrl: 'https://example.invalid/setup' };
  const { r, gw } = await run('list_snapshots', { type: 'templates', limit: 5, skip: 10 }, [['GET', /^\/snapshots\/snapshot-templates\/list-v2\?/, OK({ data: [row], totalCount: 20 })]]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().map((c) => c.path), [`/snapshots/snapshot-templates/list-v2?companyId=${C}&skip=10&limit=5&sort_by=name&order=asc`]);
  assert.deepEqual(r.data.snapshots, [{ id: 's7', templateId: 't1', name: 'Dental', category: 'Health', overview: 'x', version: 4, updatedAt: null }]);
  assert.equal(r.data.totalCount, 20);
});

test('list_snapshots on a bound server: a snapshot of another account keeps its id and its state, and loses the name and the account', async () => {
  const own = [{ _id: 's1', name: 'Ours', locationId: 'LOC', status: 'completed' }, { _id: 's2', name: 'Client A', locationId: 'ELSEWHERE', status: 'completed' }, { _id: 's3', name: 'Client B' }], lists = { own: [/^\/snapshots\/v2\//, { snapshots: own, totalCount: 3 }], imported: [/^\/snapshots\/v2\//, { snapshots: own, totalCount: 3 }], shared: [/share-accounts/, { shareAccounts: own.map((s) => ({ _id: `h${s._id}`, snapshotId: s._id, name: s.name, sourceLocationId: s.locationId, status: s.status })), totalCount: 3 }] };
  for (const [type, [at, json]] of Object.entries(lists)) {
    const { r } = await run('list_snapshots', { type }, [['GET', at, OK(json)]], { allowed: ['LOC'] }); assert.equal(r.ok, true, type); assert.deepEqual([r.data.count, r.data.totalCount, r.data.hiddenOutsideBinding], [3, 3, 2], type); assert.doesNotMatch(JSON.stringify(r), /Client|ELSEWHERE/, type);
    assert.deepEqual(r.data.snapshots.map((s) => [s.id, s.name, s.locationId, s.otherAccount ?? false]), [['s1', 'Ours', 'LOC', false], ['s2', null, null, true], ['s3', null, null, 'nobody knows']], type);
    const asked = async (name) => (await run('list_snapshots', { type, name }, [['GET', at, OK(json)]], { allowed: ['LOC'] })).r.data.snapshots.map((s) => [s.name, s.locationId]); assert.deepEqual(await asked('Client A'), [['Ours', 'LOC'], ['Client A', null], [null, null]], type); for (const name of ['client a', 'Client', ' ', '']) assert.deepEqual(await asked(name), [['Ours', 'LOC'], [null, null], [null, null]], `${type} ${name}`);
    const open = (await run('list_snapshots', { type }, [['GET', at, OK(json)]], { allowed: null })).r; assert.deepEqual(open.data.snapshots.map((s) => s.name), ['Ours', 'Client A', 'Client B'], type); assert.equal(open.data.hiddenOutsideBinding, undefined, type);
  }
  const gallery = (await run('list_snapshots', { type: 'templates' }, [['GET', /list-v2/, OK({ data: [{ _id: 't1', snapshotId: 's7', name: 'Dental' }], totalCount: 1 })]], { allowed: ['LOC'] })).r; assert.equal(gallery.data.snapshots[0].name, 'Dental');
});

test('get_snapshot_contents on a bound server: of a snapshot of another account only its id, state, version and days go out', async () => {
  const full = { _id: 's1', name: 'Client A', description: 'For Client A', companyName: 'Client A', createdBy: { name: 'Ana' }, image: 'https://x.test/client-a.png', status: 'completed', version: 2, dehydrationStatus: { state: 'completed', by: 'Client A' }, createdAt: '2026-12-01T10:00:00.000Z', updatedAt: 1767225600000, notes: ['Client A'] };
  const read = async (more, allowed = ['LOC']) => (await run('get_snapshot_contents', { snapshotId: 's1', include: ['details'] }, [['GET', /^\/snapshots\/s1\/assets\?/, OK({ tags: [] })], ['GET', /snapshotDetails\/s1/, OK({ ...full, ...more })]], { allowed })).r.data.details, safe = { _id: 's1', status: 'completed', version: 2, createdAt: full.createdAt, updatedAt: full.updatedAt, dehydrationStatus: { state: 'completed' }, name: null, locationId: null };
  for (const key of ['location_id', 'locationId', 'sourceLocationId']) { assert.deepEqual(await read({ [key]: 'ELSEWHERE' }), { ...safe, otherAccount: true }, key); assert.deepEqual(await read({ [key]: 'LOC' }), { ...full, [key]: 'LOC' }, key); } assert.deepEqual(await read({}), { ...safe, otherAccount: 'nobody knows' }); assert.deepEqual(await read({ locationId: 'LOC', sourceLocationId: 'ELSEWHERE' }), { ...safe, otherAccount: true }, 'two accounts'); assert.deepEqual(await read({ locationId: 'ELSEWHERE' }, null), { ...full, locationId: 'ELSEWHERE' }, 'a server that is not bound');
});
test('get_snapshot_contents on a bound server: the details of a snapshot of another account do not name it', async () => {
  const at = (locationId) => [['GET', /^\/snapshots\/s1\/assets\?/, OK({ tags: [{ id: 't1', name: 'vip' }] })], ['GET', /snapshotDetails\/s1/, OK({ _id: 's1', name: 'Client A', locationId })]], read = async (locationId, allowed) => (await run('get_snapshot_contents', { snapshotId: 's1', include: ['details'] }, at(locationId), { allowed })).r;
  const other = await read('ELSEWHERE', ['LOC']); assert.equal(other.ok, true); assert.deepEqual([other.data.details.name, other.data.details.otherAccount], [null, true]); assert.doesNotMatch(JSON.stringify(other), /Client A|ELSEWHERE/); assert.equal((await read('LOC', ['LOC'])).data.details.name, 'Client A'); assert.equal((await read('ELSEWHERE', null)).data.details.name, 'Client A');
});

test('list_snapshots reports a body without the expected list as a failure, never as an empty list', async () => {
  for (const type of ['own', 'shared', 'templates']) {
    const { r } = await run('list_snapshots', { type }, [['GET', /^\/snapshots\//, OK({ oops: 1 })]]);
    assert.equal(r.ok, false, type);
    assert.equal(r.code, 'INVALID_RESPONSE_BODY', type);
  }
});

// ── get_snapshot_contents include ───────────────────────────────────────────────────────────────

const CONTENTS = ['GET', /^\/snapshots\/s1\/assets\?/, OK({ tags: [{ id: 't1', name: 'a' }], workflow: [] })];
const DETAILS = ['GET', /^\/snapshots\/snapshotDetails\/s1\?/, OK({ _id: 's1', name: 'One', locationId: 'LOC', version: 2, dehydrationStatus: { state: 'completed' }, assetDataPaths: { tags: ['gs://internal/path'] } })];
const VERSIONS = ['GET', /^\/snapshots\/snapshot-versions\/s1\?/, OK({ items: [{ _id: 'v2', version: 2, updateSummary: { added: 1, removed: 0, synced: 3 }, createdAt: '2026-12-01T00:00:00Z', companyId: C }], total: 1 })];
const RESTRICTED = ['GET', /^\/snapshots\/s1\/restricted-assets\?/, OK({ isRestricted: false, restrictedAssets: {} })];
const DEPS = ['GET', /^\/snapshots\/snapshot-asset-dependencies\/s1\/graph\?/, OK({})];

test('get_snapshot_contents without include makes only the contents read, on the AI host', async () => {
  const { r, gw } = await run('get_snapshot_contents', { snapshotId: 's1' }, [CONTENTS]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().map((c) => [c.rail, c.path]), [['ai', `/snapshots/s1/assets?companyId=${C}`]]);
  assert.equal('details' in r.data, false);
});

test('get_snapshot_contents include reads each asked item once, on the backend, and drops the storage paths', async () => {
  const { r, gw } = await run('get_snapshot_contents', { snapshotId: 's1', include: ['details', 'versions', 'restricted', 'dependencies'] },
    [CONTENTS, DETAILS, VERSIONS, RESTRICTED, DEPS]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().filter((c) => c.rail === 'backend').map((c) => c.path), [
    `/snapshots/snapshotDetails/s1?companyId=${C}`,
    `/snapshots/snapshot-versions/s1?companyId=${C}&page=1&limit=20`,
    `/snapshots/s1/restricted-assets?companyId=${C}`,
    `/snapshots/snapshot-asset-dependencies/s1/graph?companyId=${C}`,
  ]);
  assert.equal(r.data.details.locationId, 'LOC');
  assert.equal('assetDataPaths' in r.data.details, false);
  assert.deepEqual(r.data.versions, { total: 1, items: [{ id: 'v2', version: 2, updateSummary: { added: 1, removed: 0, synced: 3 }, createdAt: '2026-12-01T00:00:00Z' }] });
  assert.deepEqual(r.data.restricted, { isRestricted: false, restrictedAssets: {} });
  assert.deepEqual(r.data.dependencies, {});
});

test('get_snapshot_contents reports a failed include item as failed and keeps the contents', async () => {
  const { r } = await run('get_snapshot_contents', { snapshotId: 's1', include: ['dependencies'] },
    [CONTENTS, ['GET', /snapshot-asset-dependencies/, BAD(500)]]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.dependencies, { readFailed: true, status: 500 });
  assert.equal(r.data.totalAssets, 1);
});

// ── get_snapshot_manifest restricted ────────────────────────────────────────────────────────────

const PREFETCH = ['GET', /^\/snapshots\/v2\/preFetchAssets\/LOC\?/, OK({ data: { tags: [{ id: 't1' }] } })];
const NAMES = ['GET', /^\/snapshots\/assets\/asset-names\?/, OK({ assets: [] })];

test('get_snapshot_manifest restricted:true adds one read of the source account\'s IP-protected assets', async () => {
  const route = ['GET', /^\/snapshots\/snapshot-ipp-assets\/LOC\?/, OK({ isRestricted: false, restrictedAssets: {} })];
  const without = await run('get_snapshot_manifest', {}, [PREFETCH, NAMES]);
  assert.equal(without.r.ok, true, JSON.stringify(without.r));
  assert.equal('restrictedSource' in without.r.data, false);
  const { r, gw } = await run('get_snapshot_manifest', { restricted: true }, [PREFETCH, NAMES, route]);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(gw.own().length, 3);
  assert.equal(gw.own()[2].path, `/snapshots/snapshot-ipp-assets/LOC?companyId=${C}`);
  assert.deepEqual(r.data.restrictedSource, { isRestricted: false, restrictedAssets: {} });
});

// ── get_snapshot_loads ──────────────────────────────────────────────────────────────────────────

const LOADS = {
  targets: {
    args: { snapshotId: 's1' },
    path: `/snapshots/locations/${C}?snapshotId=s1&companyId=${C}&skip=0&limit=20`,
    json: { data: [{ id: 'SRC', _id: 'SRC', locationName: 'Source', deleted: false, isLinked: false }], meta: { hasNext: false, itemCount: 1 } },
    expect: { rows: [{ id: 'SRC', name: 'Source', deleted: false, isLinked: false }], total: 1, hasNext: false },
  },
  in_progress: {
    args: { snapshotId: 's1' },
    path: `/snapshots/snapshot-push/s1/push-in-progress?companyId=${C}`,
    json: { success: true, inProgress: false },
    expect: { inProgress: false },
  },
  linked: {
    args: { snapshotId: 's1', page: 2, limit: 10 },
    path: `/snapshots/location-assets/s1?companyId=${C}&page=2&take=10&q=`,
    json: { data: [{ _id: 'st1', locationId: 'TGT', isEnabled: true, locationName: 'Target' }], meta: { page: 2, hasNextPage: false } },
    expect: { rows: [{ snapshotStatusId: 'st1', locationId: 'TGT', name: 'Target', isEnabled: true }], meta: { page: 2, hasNextPage: false } },
  },
  linked_versions: {
    args: { snapshotId: 's1', snapshotStatusId: 'st1' },
    path: `/snapshots/location-assets/s1/assets-list?companyId=${C}&snapshotStatusId=st1`,
    json: { snapshotAssets: { tags: [{ id: 't1', name: 'a' }] }, selectedAssets: {} },
    expect: { snapshotAssets: { tags: [{ id: 't1', name: 'a' }] }, selectedAssets: {} },
  },
  batches: {
    args: { snapshotId: 's1' },
    path: `/snapshots/push-batch/v2/s1/batches?companyId=${C}&skip=0&limit=20&sortOrder=desc`,
    json: { batches: [{ _id: 'b1', status: 'completed', snapshotVersion: 1, totalLocations: 1, completedLocations: 1, failedLocations: 0, totalProcessed: 1, createdAt: 'd', userId: 'U', companyId: C }], totalCount: 1 },
    expect: { rows: [{ batchId: 'b1', status: 'completed', version: 1, totalLocations: 1, completedLocations: 1, failedLocations: 0, totalProcessed: 1, createdAt: 'd' }], total: 1 },
  },
  batch: {
    args: { batchId: 'b1' },
    path: `/snapshots/push-batch/b1?companyId=${C}`,
    json: { _id: 'b1', snapshotId: 's1', totalLocations: 1, compiledTitleData: { tags: [{ id: 't1', name: 'a' }] }, userId: 'U', companyId: C, __v: 0 },
    expect: { batch: { _id: 'b1', snapshotId: 's1', totalLocations: 1, compiledTitleData: { tags: [{ id: 't1', name: 'a' }] } } },
  },
  by_location: {
    args: { targetLocationId: 'TGT' },
    path: `/snapshots/locations/TGT/snapshot-history?companyId=${C}&page=1&limit=20&query=`,
    json: { data: [{ id: 'h1', snapshotId: 's1', snapshotName: 'One', lastLoadedVersion: 1 }], meta: { hasNext: false } },
    expect: { rows: [{ id: 'h1', snapshotId: 's1', snapshotName: 'One', lastLoadedVersion: 1 }], meta: { hasNext: false } },
  },
  status_history: {
    args: { snapshotId: 's1', targetLocationId: 'TGT' },
    path: `/snapshots/snapshot-status/s1/location/TGT/history?companyId=${C}&limit=20`,
    json: { data: [], meta: { itemCount: 0 } },
    expect: { rows: [], meta: { itemCount: 0 } },
  },
};

for (const [what, c] of Object.entries(LOADS)) {
  test(`get_snapshot_loads ${what}: one GET on the backend, shaped as read live`, async () => {
    const { r, gw } = await run('get_snapshot_loads', { what, ...c.args }, [['GET', /^\/snapshots\//, OK(c.json)]]);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(gw.own().map((x) => [x.method, x.rail, x.path]), [['GET', 'backend', c.path]]);
    for (const [k, v] of Object.entries(c.expect)) assert.deepEqual(r.data[k], v, k);
    assert.equal(r.data.what, what);
  });

  test(`get_snapshot_loads ${what}: a missing id is refused before any call, and an upstream refusal is passed on`, async () => {
    for (const key of Object.keys(c.args).filter((k) => k !== 'page' && k !== 'limit')) {
      const { [key]: _drop, ...rest } = c.args;
      const { r, gw } = await run('get_snapshot_loads', { what, ...rest });
      assert.equal(r.code, 'VALIDATION_FAILED', `${key} missing`);
      assert.match(r.detail, new RegExp(key));
      assert.equal(gw.calls.length, 0, 'not even the company read');
    }
    const { r } = await run('get_snapshot_loads', { what, ...c.args }, [['GET', /^\/snapshots\//, BAD(403, { message: 'no' })]]);
    assert.equal(r.code, 'ACCESS_DENIED');
  });
}

test('get_snapshot_loads targets says the list includes the source and is not the list of valid targets', async () => {
  const { r } = await run('get_snapshot_loads', { what: 'targets', snapshotId: 's1' }, [['GET', /^\/snapshots\//, OK(LOADS.targets.json)]]);
  assert.match(r.data.note, /includes the snapshot's own source/);
});

test('get_snapshot_loads in_progress:false does not claim the load landed', async () => {
  const { r } = await run('get_snapshot_loads', { what: 'in_progress', snapshotId: 's1' }, [['GET', /^\/snapshots\//, OK({ success: true, inProgress: false })]]);
  assert.match(r.data.note, /does not show that a load has landed/);
});

test('get_snapshot_loads refuses to read the history of an account a bound registration does not name', async () => {
  for (const what of ['by_location', 'status_history']) {
    const { r, gw } = await run('get_snapshot_loads', { what, snapshotId: 's1', targetLocationId: 'OTHER' }, [], { allowed: ['LOC'] });
    assert.equal(r.code, 'LOCATION_FORBIDDEN', what);
    assert.equal(gw.calls.length, 0);
    // CONTROL: an unbound registration still reads
    const open = await run('get_snapshot_loads', { what, snapshotId: 's1', targetLocationId: 'OTHER' }, [['GET', /^\/snapshots\//, OK({ data: [], meta: {} })]], { allowed: null });
    assert.equal(open.r.ok, true, JSON.stringify(open.r));
  }
});

// A bound registration reads about the accounts it names, whichever read carries them.
const ROWS_TARGETS = OK({ data: [{ id: 'LOC', locationName: 'Source' }, { id: 'OTHER', locationName: 'Other client' }], meta: { hasNext: false, itemCount: 2 } });
const linkedPage = (rows, hasNextPage = false) => OK({ data: rows, meta: { hasNextPage } });
const LINKED_ROWS = [{ _id: 'st-mine', locationId: 'TGT', locationName: 'Target' }, { _id: 'st-other', locationId: 'OTHER', locationName: 'Other client' }];
const ASSETS_LIST = ['GET', /assets-list/, OK({ snapshotAssets: { tags: [] }, selectedAssets: {} })];

test('get_snapshot_loads targets and linked leave out accounts a bound registration does not name, and say how many', async () => {
  for (const [what, response, kept] of [['targets', ROWS_TARGETS, 'LOC'], ['linked', linkedPage(LINKED_ROWS), 'TGT']]) {
    const { r } = await run('get_snapshot_loads', { what, snapshotId: 's1' }, [['GET', /^\/snapshots\//, response]], { allowed: ['LOC', 'TGT'] });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.data.rows.map((x) => x.locationId ?? x.id), [kept], what);
    assert.equal(r.data.hiddenOutsideBinding, 1, what);
    assert.equal(JSON.stringify(r.data).includes('Other client'), false, what);
    // CONTROL: an unbound registration sees every row
    const open = await run('get_snapshot_loads', { what, snapshotId: 's1' }, [['GET', /^\/snapshots\//, response]], { allowed: null });
    assert.equal(open.r.data.rows.length, 2);
    assert.equal('hiddenOutsideBinding' in open.r.data, false);
  }
});

test('get_snapshot_loads linked_versions on a bound registration refuses a row that is not a bound account\'s', async () => {
  for (const snapshotStatusId of ['st-other', 'st-unknown']) {
    const { r, gw } = await run('get_snapshot_loads', { what: 'linked_versions', snapshotId: 's1', snapshotStatusId },
      [ASSETS_LIST, ['GET', /^\/snapshots\/location-assets\/s1\?/, linkedPage(LINKED_ROWS)]], { allowed: ['LOC', 'TGT'] });
    assert.equal(r.code, 'LOCATION_FORBIDDEN', `${snapshotStatusId}: ${JSON.stringify(r)}`);
    assert.equal(gw.calls.some((c) => c.path.includes('assets-list')), false, 'the account\'s assets are not read');
  }
});

test('get_snapshot_loads linked_versions on a bound registration finds a bound row on a later page, then reads it', async () => {
  const pages = ['GET', /^\/snapshots\/location-assets\/s1\?/, (_b, path) => (/page=1&/.test(path)
    ? linkedPage([LINKED_ROWS[1]], true) : linkedPage([LINKED_ROWS[0]]))];
  const { r, gw } = await run('get_snapshot_loads', { what: 'linked_versions', snapshotId: 's1', snapshotStatusId: 'st-mine' },
    [ASSETS_LIST, pages], { allowed: ['LOC', 'TGT'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(gw.own().map((c) => c.path.split('?')[0]), ['/snapshots/location-assets/s1', '/snapshots/location-assets/s1', '/snapshots/location-assets/s1/assets-list']);
});

// As read live 2026-12-03: location-assets answers 400 "take must not be greater than 50".
const cappedLinked = (pages) => ['GET', /^\/snapshots\/location-assets\/s1\?/, (_b, path) => {
  const q = new URLSearchParams(path.split('?')[1]);
  return Number(q.get('take')) > 50 ? BAD(400, { message: ['take must not be greater than 50'], statusCode: 400 }) : pages(Number(q.get('page')));
}];

test('get_snapshot_loads linked_versions on a bound registration never asks for more rows than GHL allows', async () => {
  const { r } = await run('get_snapshot_loads', { what: 'linked_versions', snapshotId: 's1', snapshotStatusId: 'st-mine' },
    [ASSETS_LIST, cappedLinked(() => linkedPage(LINKED_ROWS))], { allowed: ['LOC', 'TGT'] });
  assert.equal(r.ok, true, JSON.stringify(r));
});

test('get_snapshot_loads linked refuses a limit over 50 before reading, and takes 50', async () => {
  for (const allowed of [['LOC', 'TGT'], null]) {
    const over = await run('get_snapshot_loads', { what: 'linked', snapshotId: 's1', limit: 51 }, [cappedLinked(() => linkedPage(LINKED_ROWS))], { allowed });
    assert.equal(over.r.code, 'VALIDATION_FAILED', JSON.stringify(over.r));
    assert.match(over.r.detail, /50/);
    assert.equal(over.gw.calls.length, 0, 'nothing is read');
    const max = await run('get_snapshot_loads', { what: 'linked', snapshotId: 's1', limit: 50 }, [cappedLinked(() => linkedPage(LINKED_ROWS))], { allowed });
    assert.equal(max.r.ok, true, JSON.stringify(max.r));
  }
});

test('get_snapshot_loads batch returns only the fields it names', async () => {
  const { r } = await run('get_snapshot_loads', { what: 'batch', batchId: 'b1' },
    [['GET', /^\/snapshots\/push-batch\/b1\?/, OK({ _id: 'b1', snapshotId: 's1', totalLocations: 1, selectedLocationIds: ['OTHER'], userId: 'U' })]], { allowed: ['LOC'] });
  assert.deepEqual(r.data.batch, { _id: 'b1', snapshotId: 's1', totalLocations: 1 });
});

// ── push_snapshot: bound targets only ───────────────────────────────────────────────────────────

const PUSH_ROUTES = [
  ['GET', /^\/snapshots\/locations\/COMPANY1\?/, OK({ data: [{ id: 'TGT', locationName: 'Target' }, { id: 'OTHER', locationName: 'Other' }], meta: { hasNext: false } })],
  ['GET', /\/get_assets\?/, OK({ data: { tags: [{ id: 't1' }], workflow: [{ id: 'wf1' }] } })],
  ['GET', /^\/snapshots\/v2\/COMPANY1\?/, OK({ snapshots: [{ _id: 's1', locationId: 'SRC' }] })],
  ['GET', /^\/workflow\/SRC\/wf1/, OK({ status: 'draft', name: 'Loaded flow' })],
  ['POST', /set_assets_to_locations/, OK({ success: true }, 201)],
];
const PUSH = { snapshotId: 's1', assets: { tags: ['t1'] } };

test('push_snapshot REFUSES a target outside the bound locations, in preview and in confirm, before anything is read or sent', async () => {
  for (const confirm of [false, true]) {
    for (const targetLocationIds of [['OTHER'], ['TGT', 'OTHER']]) {
      const { r, gw } = await run('push_snapshot', { ...PUSH, targetLocationIds, confirm }, PUSH_ROUTES, { allowed: ['LOC', 'TGT'] });
      assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r));
      assert.match(r.detail, /OTHER/);
      assert.equal(gw.calls.length, 0, 'nothing read, nothing sent');
    }
  }
});

test('push_snapshot REFUSES on a registration with no bound locations', async () => {
  const { r, gw } = await run('push_snapshot', { ...PUSH, targetLocationIds: ['TGT'], confirm: true }, PUSH_ROUTES);
  assert.equal(r.code, 'LOCATION_FORBIDDEN', JSON.stringify(r));
  assert.equal(gw.calls.length, 0);
});

test('push_snapshot to bound targets goes through, and its stand-down plan says to wait until each workflow is seen', async () => {
  const { r, gw } = await run('push_snapshot', { snapshotId: 's1', assets: { workflow: ['wf1'] }, targetLocationIds: ['TGT'], confirm: true }, PUSH_ROUTES, { allowed: ['LOC', 'TGT', 'SRC'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(gw.calls.filter((c) => c.method === 'POST').length, 1);
  assert.match(r.data.standDown.howToFind, /until you see each named workflow/);
  assert.match(r.data.standDown.howToFind, /can arrive after/);
});

// ── refresh_snapshot: nothing is sent that was not checked ──────────────────────────────────────

const SOURCE_PREFETCH = ['GET', /^\/snapshots\/v2\/preFetchAssets\/LOC\?/, OK({ data: { tags: [{ id: 't1' }, { id: 't2' }], workflow: [{ id: 'wf1' }] } })];
const refreshRoutes = ({ details = DETAILS, prefetch = SOURCE_PREFETCH, contents = { tags: [{ id: 't1', name: 'a' }] }, versions = VERSIONS } = {}) => [
  details, prefetch, versions,
  ['POST', /^\/snapshots-appengine\/v2\/snapshots\/s1\/refresh\?/, OK({ success: true })],
  ['GET', /^\/snapshots\/s1\/assets\?/, OK(contents)],
];
const posts = (gw) => gw.calls.filter((c) => c.method === 'POST');
const refresh = (selectedAssets, opts = {}, confirm = true) => run('refresh_snapshot', { snapshotId: 's1', selectedAssets, confirm }, refreshRoutes(opts));

test('refresh_snapshot refuses a selection with no ids: empty category arrays are not a selection', async () => {
  const { r, gw } = await refresh({ tags: [], workflow: [] });
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.equal(gw.calls.length, 0);
});

test('refresh_snapshot refuses an id or a category the source account does not have', async () => {
  for (const [selected, key, value] of [
    [{ tags: ['t1', 'NOPE'] }, 'unknownIds', ['tags/NOPE']],
    [{ tags: ['t1'], pipelines: ['p1'] }, 'unknownCategories', ['pipelines']],
  ]) {
    const { r, gw } = await refresh(selected);
    assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r));
    assert.deepEqual(r.data[key], value);
    assert.equal(posts(gw).length, 0);
  }
});

test('refresh_snapshot refuses when the source manifest cannot be read', async () => {
  const { r, gw } = await refresh({ tags: ['t1'] }, { prefetch: ['GET', /preFetchAssets/, BAD(500)] });
  assert.equal(r.ok, false);
  assert.equal(posts(gw).length, 0);
  assert.match(r.remediation, /nothing was sent/i);
});

test('refresh_snapshot refuses a snapshot whose source is another sub-account, or cannot be read', async () => {
  const other = await refresh({ tags: ['t1'] }, { details: ['GET', /snapshotDetails\/s1/, OK({ _id: 's1', locationId: 'ELSEWHERE' })] });
  assert.equal(other.r.code, 'VALIDATION_FAILED', JSON.stringify(other.r));
  assert.match(other.r.detail, /not captured from/);
  assert.equal(posts(other.gw).length, 0);
  const unread = await refresh({ tags: ['t1'] }, { details: ['GET', /snapshotDetails\/s1/, BAD(500)] });
  assert.equal(unread.r.ok, false);
  assert.equal(posts(unread.gw).length, 0);
});

test('refresh_snapshot preview shows exactly what will be sent, with empty categories left out', async () => {
  const { r, gw } = await refresh({ tags: ['t1'], workflow: [] }, {}, false);
  assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r));
  assert.deepEqual(r.data.preview.resends, { extras: { selectedAssets: { tags: ['t1'] }, exemptClone: [] } });
  assert.equal(posts(gw).length, 0);
});

test('refresh_snapshot sends the checked selection, then reads the version list and the contents back', async () => {
  const { r, gw } = await refresh({ tags: ['t1'], workflow: [] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(posts(gw)[0].body, { extras: { selectedAssets: { tags: ['t1'] }, exemptClone: [] } });
  const after = gw.calls.slice(gw.calls.indexOf(posts(gw)[0]) + 1).map((c) => c.path.split('?')[0]);
  assert.deepEqual(after, ['/snapshots/snapshot-versions/s1', '/snapshots/s1/assets']);
  assert.equal(r.data.latestVersion.version, 2);
  assert.deepEqual([r.data.contentsAfter.extra, r.data.contentsAfter.notSeen], [[], []]);
  assert.equal(r.data.verified, false);
  assert.equal('alarm' in r.data, false);
});

test('refresh_snapshot raises an alarm when the snapshot holds assets that were not selected', async () => {
  const { r } = await refresh({ tags: ['t1'] }, { contents: { tags: [{ id: 't1' }, { id: 't2', name: 'b' }], workflow: [{ id: 'wf1', name: 'w' }] } });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.contentsAfter.extra, ['tags/t2', 'workflow/wf1']);
  assert.match(r.data.alarm, /2 asset\(s\) that were not selected/);
});

test('refresh_snapshot reports a selected id not yet seen, and says the refresh is asynchronous rather than failed', async () => {
  const { r } = await refresh({ tags: ['t1', 't2'] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.contentsAfter.notSeen, ['tags/t2']);
  assert.equal('alarm' in r.data, false);
  assert.match(r.data.note, /asynchronous/i);
});

test('refresh_snapshot says so when the contents cannot be read back', async () => {
  const gw = refreshRoutes();
  gw[gw.length - 1] = ['GET', /^\/snapshots\/s1\/assets\?/, BAD(400)];
  const { r } = await run('refresh_snapshot', { snapshotId: 's1', selectedAssets: { tags: ['t1'] }, confirm: true }, gw);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.contentsAfter, { readFailed: true, status: 400 });
});
