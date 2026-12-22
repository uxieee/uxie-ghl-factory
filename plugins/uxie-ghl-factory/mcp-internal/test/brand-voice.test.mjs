import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

// list_brand_voices / create_brand_voice against a fake gateway. Fake ids only.
const list = TOOLS.find((t) => t.name === 'list_brand_voices');
const create = TOOLS.find((t) => t.name === 'create_brand_voice');
const LOC = 'FAKELOC0001';
const PAID = /generat|\/ai(\/|$|-)|ai-|credit|wallet|charge|billing/i;

const gwFor = ({ existing = [], storeName = null, wrap = 'brandVoices' } = {}) => {
  const calls = [];
  const store = new Map(existing.map((v) => [v._id, v]));
  const gw = {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET' && path === `/brand-boards/voices/${LOC}`) {
        const rows = [...store.values()].map(({ answers, ...thin }) => thin);
        return { ok: true, status: 200, json: wrap ? { [wrap]: rows } : rows };
      }
      if (method === 'POST' && path === '/brand-boards/voices/') {
        const rec = { _id: 'FAKEVOICE9', locationId: body.locationId, name: storeName ?? body.name, isDefault: false,
          answers: { toneOfVoice: 'professional' }, createdAt: 't', updatedAt: 't' };
        store.set(rec._id, rec);
        return { ok: true, status: 201, json: rec };
      }
      const m = path.match(new RegExp(`^/brand-boards/voices/${LOC}/([^/?]+)$`));
      if (m && method === 'GET') {
        const rec = store.get(m[1]);
        return rec ? { ok: true, status: 200, json: rec } : { ok: false, status: 404, json: { message: 'not found' } };
      }
      throw new Error(`unexpected call ${method} ${path}`);
    },
    readBackUntil: async (fn) => ({ hit: await fn(), attempts: 1 }),
  };
  return gw;
};
const run = (tool, args, opts) => {
  const gw = gwFor(opts);
  return tool.handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'ai'); return gw; } })
    .then((r) => ({ r, gw }));
};
const EXISTING = [{ _id: 'FAKEVOICE1', name: 'Alpha', isDefault: true, createdAt: 'c', updatedAt: 'u', answers: { toneOfVoice: 'friendly' } }];

test('list_brand_voices returns thin rows', async () => {
  const { r } = await run(list, {}, { existing: EXISTING });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.data.voices, [{ id: 'FAKEVOICE1', name: 'Alpha', createdAt: 'c', updatedAt: 'u', isDefault: true }]);
});

test('list_brand_voices reads one by id', async () => {
  const { r, gw } = await run(list, { id: 'FAKEVOICE1' }, { existing: EXISTING });
  assert.equal(r.ok, true);
  assert.equal(r.data.voice.id, 'FAKEVOICE1');
  assert.deepEqual(r.data.answers, { toneOfVoice: 'friendly' });
  assert.equal(gw.calls[0].path, `/brand-boards/voices/${LOC}/FAKEVOICE1`);
});

test('create_brand_voice previews by default and writes nothing', async () => {
  const { r, gw } = await run(create, { name: 'Beta' }, { existing: EXISTING });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(r.data.preview.creates, { locationId: LOC, name: 'Beta' });
  assert.equal(gw.calls.filter((c) => c.method !== 'GET').length, 0);
});

test('create_brand_voice confirm writes once and reads back by id on a separate GET', async () => {
  const { r, gw } = await run(create, { name: 'Beta', confirm: true }, { existing: EXISTING });
  assert.equal(r.ok, true, JSON.stringify(r));
  const posts = gw.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.deepEqual(posts[0].body, { locationId: LOC, name: 'Beta' });
  const after = gw.calls.slice(gw.calls.indexOf(posts[0]) + 1);
  assert.deepEqual(after.map((c) => `${c.method} ${c.path}`), [`GET /brand-boards/voices/${LOC}/FAKEVOICE9`]);
  assert.equal(r.data.id, 'FAKEVOICE9');
  assert.equal(r.data.storedName, 'Beta');
  assert.equal(r.data.nameKept, true);
  assert.equal(r.data.readBack, true);
});

test('create_brand_voice refuses a name already on the location', async () => {
  const { r, gw } = await run(create, { name: ' alpha ', confirm: true }, { existing: EXISTING });
  assert.equal(r.ok, false);
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.equal(gw.calls.filter((c) => c.method === 'POST').length, 0);
});

test('create_brand_voice refuses an empty name', async () => {
  const { r, gw } = await run(create, { name: '  ', confirm: true });
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.equal(gw.calls.length, 0);
});

test('create_brand_voice reports a name the server did not keep', async () => {
  const { r } = await run(create, { name: 'Gamma', confirm: true }, { storeName: 'New Brand Voice', wrap: null });
  assert.equal(r.ok, true);
  assert.equal(r.data.storedName, 'New Brand Voice');
  assert.equal(r.data.nameKept, false);
  assert.match(r.data.note, /New Brand Voice/);
});

test('brand voice tools never call a generation, AI-credit or billing route', async () => {
  const runs = [
    await run(list, {}, { existing: EXISTING }),
    await run(list, { id: 'FAKEVOICE1' }, { existing: EXISTING }),
    await run(create, { name: 'Delta' }, { existing: EXISTING }),
    await run(create, { name: 'Delta', confirm: true }, { existing: EXISTING }),
    await run(create, { name: 'Alpha', confirm: true }, { existing: EXISTING }),
  ];
  const paths = runs.flatMap(({ gw }) => gw.calls.map((c) => c.path));
  assert.ok(paths.length > 0);
  for (const p of paths) assert.doesNotMatch(p, PAID);
  for (const t of [list, create]) for (const c of t.capabilities) assert.doesNotMatch(c.path, PAID);
});
