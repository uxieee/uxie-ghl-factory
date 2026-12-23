// platform tools (p2b-w1-plat-gaps): list_tasks, get_location, update_location (facebookUrl only), manage_custom_field,
// manage_custom_value (+ folders), manage_tag. Fake gateway with a store; sleep injected so lag re-reads do not wait.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { unexpectedLocationChanges, proveTarget } from '../core/platform-tools.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n);
const LOC = 'LOC1';

function fake({ lagReads = 0, applyPut = true, loc = null, extraChange = null } = {}) {
  const calls = [];
  const store = { customFields: [{ id: 'f1', name: 'Real field' }], customValues: [{ id: 'v1', name: 'Real value', value: 'x' }], tags: [{ id: 't1', name: 'vip' }], folders: [{ id: 'vf0', name: 'Real Folder' }] };
  let location = loc ?? { id: LOC, facebookUrl: '', social: { facebookUrl: '', twitter: 'tw' }, reseller: { dateUpdated: 1, a: 1 }, timezone: 'UTC' };
  let pendingLag = 0;
  const rails = [];
  const gw = (rail) => ({
    call: async (method, path, body, opts) => {
      calls.push({ method, path, body, base: opts?.base, rail });
      const p = path.split('?')[0];
      const m = p.match(/^\/locations\/LOC1\/(customFields|customValues|tags)(?:\/([A-Za-z0-9]+))?$/);
      if (p === '/locations/LOC1/customValues/search') return { ok: true, status: 200, json: { customValueFolders: pendingLag-- > 0 ? store.folders.filter((r) => !r.fresh) : store.folders } };
      if (m && opts?.base && method === 'POST') { const r = { id: `vf${store.folders.length}`, name: body.name, fresh: true }; store.folders.push(r); pendingLag = lagReads; return { ok: true, status: 201, json: { customValue: r } }; }
      if (m && opts?.base && method === 'DELETE') { store.folders = store.folders.filter((r) => r.id !== m[2]); return { ok: true, status: 200, json: { succeded: true } }; }
      if (m) {
        const rows = store[m[1]];
        if (method === 'GET' && m[2]) return { ok: true, status: 200, json: { [m[1].slice(0, -1)]: { ...rows.find((r) => r.id === m[2]) } } };
        if (method === 'GET') { const shown = pendingLag-- > 0 ? rows.filter((r) => !r.fresh) : rows; return { ok: true, status: 200, json: { [m[1]]: shown.map((r) => ({ ...r })) } }; }
        if (method === 'POST') { const r = { id: `${m[1][0]}${rows.length + 1}`, ...body, fresh: true }; rows.push(r); pendingLag = lagReads; return { ok: true, status: 201, json: { [m[1].slice(0, -1)]: r } }; }
        if (method === 'PUT') { if (applyPut) Object.assign(rows.find((r) => r.id === m[2]), body); return { ok: true, status: 200, json: { succeded: true } }; }
        if (method === 'DELETE') { store[m[1]] = rows.filter((r) => r.id !== m[2]); pendingLag = lagReads; return { ok: true, status: 200, json: { succeded: true } }; }
      }
      if (p === '/locations/LOC1/tasks/search') return { ok: true, status: 201, json: { tasks: [{ _id: 'k1', title: 'Call', status: 'incomplete' }] } };
      if (p === '/locations/LOC1' && method === 'GET') return { ok: true, status: 200, json: { location: structuredClone(location) } };
      if (p === '/locations/LOC1' && method === 'PUT') {
        if (applyPut) { location = { ...location, ...body, social: { ...location.social, facebookUrl: body.facebookUrl }, reseller: { ...location.reseller, dateUpdated: 2 } }; if (extraChange) Object.assign(location, extraChange); }
        return { ok: true, status: 200, json: { location } };
      }
      if (p === '/locations/LOC1/timezones') return { ok: true, status: 200, json: { timeZones: ['UTC'] } };
      if (p === '/labs/feature-flags/location/LOC1') return { ok: true, status: 200, json: { featureFlags: { location: { crm: {} } } } };
      return { ok: false, status: 404, json: { message: `no fixture ${method} ${p}` } };
    },
  });
  const h = { state: {}, sleep: async () => {}, makeGw: (o) => { rails.push(o.rail); return gw(o.rail); } };
  return { h, calls, store, rails, loc: () => location };
}
const writes = (calls) => calls.filter((c) => c.method !== 'GET' && !c.path.endsWith('/tasks/search'));

test('the six tools are registered', () => {
  for (const n of ['list_tasks', 'get_location', 'update_location', 'manage_custom_field', 'manage_custom_value', 'manage_tag']) assert.ok(tool(n), n);
  assert.equal(tool('list_tasks').readOnly, true);
});

test('list_tasks posts the search body on backend and maps rows', async () => {
  const f = fake();
  const r = await tool('list_tasks').handler({ locationId: LOC, limit: 10, skip: 0 }, f.h);
  assert.equal(r.ok, true);
  assert.deepEqual(f.calls[0].body, { limit: 10, skip: 0 });
  assert.equal(f.calls[0].base, 'https://backend.leadconnectorhq.com');
  assert.equal(r.data.tasks[0].id, 'k1');
});

test('get_location reads the record and the optional legs', async () => {
  const f = fake();
  const r = await tool('get_location').handler({ locationId: LOC, timezones: true, labs: true }, f.h);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.timezones, ['UTC']);
  assert.ok(r.data.labs.crm);
  assert.equal(writes(f.calls).length, 0);
});

test('update_location previews without confirm and sends nothing', async () => {
  const f = fake();
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: 'https://x.example/p' }, f.h);
  assert.equal(r.ok, false);
  assert.equal(writes(f.calls).length, 0);
  assert.deepEqual(r.data.preview, { from: '', to: 'https://x.example/p' });
});

test('update_location sends exactly {facebookUrl} and accepts the mirror + dateUpdated', async () => {
  const f = fake();
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: 'https://x.example/p', confirm: true }, f.h);
  assert.equal(r.ok, true, JSON.stringify(r));
  const w = writes(f.calls);
  assert.equal(w.length, 1);
  assert.deepEqual(w[0].body, { facebookUrl: 'https://x.example/p' });
});

test('update_location refuses any other key in the arguments', async () => {
  const f = fake();
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: '', timezone: 'X', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.equal(writes(f.calls).length, 0);
});

test('update_location reports an unexpected changed key as residue', async () => {
  const f = fake({ extraChange: { timezone: 'Asia/Manila' } });
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: 'https://x.example/p', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.deepEqual(r.data.unexpectedKeys, ['timezone']);
});

test('update_location: accepted is not applied', async () => {
  const f = fake({ applyPut: false });
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: 'https://x.example/p', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.match(r.error?.message ?? JSON.stringify(r), /not applied/);
});

test('update_location refuses when the key is absent (a set would ADD it)', async () => {
  const f = fake({ loc: { id: LOC } });
  const r = await tool('update_location').handler({ locationId: LOC, facebookUrl: 'https://x.example/p', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.equal(writes(f.calls).length, 0);
});

test('unexpectedLocationChanges ignores only the allowed diffs', () => {
  const pre = { facebookUrl: '', social: { facebookUrl: '', a: 1 }, wordpressDetails: { x: { dateUpdated: 1 } }, name: 'n' };
  assert.deepEqual(unexpectedLocationChanges(pre, { facebookUrl: 'u', social: { facebookUrl: 'u', a: 1 }, wordpressDetails: { x: { dateUpdated: 2 } }, name: 'n' }), []);
  assert.deepEqual(unexpectedLocationChanges(pre, { ...pre, social: { facebookUrl: '', a: 2 } }), ['social']);
});

test('proveTarget needs id AND name AND a unique name', () => {
  const rows = [{ id: 'a', name: 'n' }, { id: 'b', name: 'm' }];
  assert.equal(proveTarget(rows, 'a', 'n'), null);
  assert.match(proveTarget(rows, 'a', 'm'), /does not match/);
  assert.match(proveTarget([...rows, { id: 'c', name: 'n' }], 'a', 'n'), /more than one/);
});

test('manage_custom_field create: preview, then POST {name,dataType} and read back through lag', async () => {
  const f = fake({ lagReads: 1 });
  const p = await tool('manage_custom_field').handler({ locationId: LOC, action: 'create', name: 'TEST-F', dataType: 'TEXT' }, f.h);
  assert.equal(p.ok, false); assert.equal(writes(f.calls).length, 0);
  const r = await tool('manage_custom_field').handler({ locationId: LOC, action: 'create', name: 'TEST-F', dataType: 'TEXT', confirm: true }, f.h);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(writes(f.calls)[0].body, { name: 'TEST-F', dataType: 'TEXT' });
  assert.equal(r.data.readBacks, 2);
});

test('manage_custom_field update refuses an unproven target and a dataType change', async () => {
  const f = fake();
  const a = await tool('manage_custom_field').handler({ locationId: LOC, action: 'update', id: 'f1', expectedName: 'Wrong', name: 'X', confirm: true }, f.h);
  assert.equal(a.ok, false);
  const b = await tool('manage_custom_field').handler({ locationId: LOC, action: 'update', id: 'f1', expectedName: 'Real field', dataType: 'NUMERICAL', confirm: true }, f.h);
  assert.equal(b.ok, false);
  assert.equal(writes(f.calls).length, 0);
});

test('manage_custom_field update: accepted is not applied', async () => {
  const f = fake({ applyPut: false });
  const r = await tool('manage_custom_field').handler({ locationId: LOC, action: 'update', id: 'f1', expectedName: 'Real field', name: 'TEST-R', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.equal(writes(f.calls).filter((c) => c.method === 'PUT').length, 1, 'never re-sends');
});

test('manage_custom_field delete reads back gone, one DELETE only', async () => {
  const f = fake({ lagReads: 1 });
  f.store.customFields.push({ id: 'f9', name: 'TEST-D' });
  const r = await tool('manage_custom_field').handler({ locationId: LOC, action: 'delete', id: 'f9', expectedName: 'TEST-D', confirm: true }, f.h);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(writes(f.calls).length, 1);
});

test('manage_custom_value create sends {name,value}; update sends both too, because HighLevel replaces the record (live 2026-12-23)', async () => {
  const f = fake();
  const r = await tool('manage_custom_value').handler({ locationId: LOC, action: 'create', name: 'TEST-V', value: 'v', confirm: true }, f.h);
  assert.equal(r.ok, true);
  const u = await tool('manage_custom_value').handler({ locationId: LOC, action: 'update', id: r.data.id, expectedName: 'TEST-V', value: 'w', confirm: true }, f.h);
  assert.equal(u.ok, true, JSON.stringify(u));
  assert.deepEqual(writes(f.calls)[1].body, { name: 'TEST-V', value: 'w' });
});

test('manage_custom_value folder create/delete go to backend and read the folder search', async () => {
  const f = fake();
  const c = await tool('manage_custom_value').handler({ locationId: LOC, folder: true, action: 'create', name: 'TEST-VF', confirm: true }, f.h);
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.deepEqual(writes(f.calls)[0].body, { name: 'TEST-VF', documentType: 'folder' });
  assert.equal(writes(f.calls)[0].base, 'https://backend.leadconnectorhq.com');
  const d = await tool('manage_custom_value').handler({ locationId: LOC, folder: true, action: 'delete', id: c.data.id, expectedName: 'TEST-VF', confirm: true }, f.h);
  assert.equal(d.ok, true, JSON.stringify(d));
});

test('manage_tag lower-cases the name and matches lower-case', async () => {
  const f = fake();
  const c = await tool('manage_tag').handler({ locationId: LOC, action: 'create', name: 'TEST-Tag', confirm: true }, f.h);
  assert.equal(c.ok, true, JSON.stringify(c));
  assert.deepEqual(writes(f.calls)[0].body, { name: 'test-tag' });
  const d = await tool('manage_tag').handler({ locationId: LOC, action: 'delete', id: c.data.id, expectedName: 'TEST-Tag', confirm: true }, f.h);
  assert.equal(d.ok, true, JSON.stringify(d));
});

test('a duplicate name is refused before any write', async () => {
  const f = fake();
  const r = await tool('manage_tag').handler({ locationId: LOC, action: 'create', name: 'VIP', confirm: true }, f.h);
  assert.equal(r.ok, false);
  assert.equal(writes(f.calls).length, 0);
});

test('services writes ride the ai rail; backend calls the default rail', async () => {
  const f = fake();
  await tool('manage_tag').handler({ locationId: LOC, action: 'create', name: 'x', confirm: true }, f.h);
  await tool('list_tasks').handler({ locationId: LOC }, f.h);
  assert.deepEqual(f.rails, ['ai', undefined]);
});

test('manage_custom_field create refuses any dataType other than TEXT (the only one proven)', async () => {
  for (const dataType of ['NUMERICAL', 'LARGE_TEXT', undefined]) {
    const f = fake();
    const r = await tool('manage_custom_field').handler({ locationId: LOC, action: 'create', name: 'TEST-F', dataType, confirm: true }, f.h);
    assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(writes(f.calls).length, 0);
  }
});
