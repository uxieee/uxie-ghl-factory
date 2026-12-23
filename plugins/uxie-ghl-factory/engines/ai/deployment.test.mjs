import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileDeploymentIntent, planDeployment, verifyDeployment, executeDeployment, DEPLOY_PATH } from './deployment.mjs';

const row = (o) => ({ id: o.id, locationId: 'L', channel: 'SMS', providerId: 'SMS', agentId: 'X', agentProductType: 'conversation_ai',
  enabled: false, allIdentifiers: true, specificIdentifiers: [], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND',
  createdBy: 'u', updatedBy: 'u', updatedAt: 't0', deleted: false, ...o });
const TABLE = () => [
  row({ id: 'g1', channel: 'Live_Chat', providerId: 'Live_Chat', agentId: 'GROM', enabled: true, includeTags: ['rail-1'] }),
  row({ id: 's1', agentId: 'OTHER', enabled: true, includeTags: ['vip'] }),
  row({ id: 'w1', channel: 'WebChat', providerId: 'WebChat', agentId: 'ME', includeTags: ['probe'] }),
];

// A fake routing service with the measured semantics: POST creates (no conflict check), PATCH merges and runs the
// overlap check when the result is enabled, GET returns the whole table.
function fakeGw({ rows = TABLE(), tamper = null, conflict = true } = {}) {
  let table = rows; const calls = []; let n = 0;
  const clash = (r) => table.find((o) => o.id !== r.id && o.enabled && o.channel === r.channel && o.providerId === r.providerId && o.agentId !== r.agentId
    && !(o.includeTags.length && r.includeTags.length && !o.includeTags.some((t) => r.includeTags.includes(t))) && !o.includeTags.some((t) => r.excludeTags.includes(t)));
  return {
    calls, table: () => table,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET') return { ok: true, status: 200, json: structuredClone(table) };
      if (method === 'POST') { const r = row({ id: `new${++n}`, ...body, updatedAt: 't1' }); table = [...table, r]; if (tamper) table = tamper(table); return { ok: true, status: 201, json: structuredClone(r) }; }
      if (method === 'PATCH') {
        const id = decodeURIComponent(path.split('/').pop()); const cur = table.find((r) => r.id === id);
        const next = { ...cur, ...body, updatedAt: 't1' };
        if (conflict && next.enabled && clash(next)) { const c = clash(next); return { ok: false, status: 409, json: { message: 'Update conflicts with config for agent', conflictingConfig: { id: c.id, agentId: c.agentId } } }; }
        table = table.map((r) => (r.id === id ? next : r)); if (tamper) table = tamper(table); return { ok: true, status: 200, json: structuredClone(next) };
      }
      return { ok: false, status: 405, json: {} };
    },
  };
}
const intent = (o = {}) => compileDeploymentIntent({ agentId: 'ME', channel: 'WebChat', enabled: false, includeTags: ['probe'], ...o });

test('intent: the whole row is always explicit, with the editor\'s defaults', () => {
  const i = compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true, specificIdentifiers: ['PHONE-1'] });
  assert.deepEqual(i.identity, { agentId: 'ME', channel: 'SMS', providerId: 'SMS', agentProductType: 'conversation_ai' });
  assert.deepEqual(i.row, { enabled: true, allIdentifiers: false, specificIdentifiers: ['PHONE-1'], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND' });
  assert.equal(compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: false }).row.allIdentifiers, true);
});

test('intent: refuses what the editor refuses, and what the channel cannot hold', () => {
  const bad = [
    [{ channel: 'Voice' }, /channel must be one of/],
    [{ enabled: undefined }, /enabled must be true or false/],
    [{ includeTags: ['a'], excludeTags: ['a'] }, /may not be in both lists/],
    [{ channel: 'Email', specificIdentifiers: ['x@y.z'] }, /always "all"/],
    [{ channel: 'SMS', providerId: 'prov1', specificIdentifiers: ['+1'] }, /always "all"/],
    [{ channel: 'FB', providerId: 'prov1' }, /only offered for SMS or Email/],
    [{ channel: 'SMS', allIdentifiers: false }, /needs at least one specificIdentifier/],
    [{ includeTagsOperator: 'XOR' }, /AND or OR/],
  ];
  for (const [o, re] of bad) assert.throws(() => compileDeploymentIntent({ agentId: 'ME', channel: 'WebChat', enabled: false, ...o }), re);
});

test('plan: create when the agent has no row on that channel; update names only the changed keys; noop when equal', () => {
  const t = TABLE();
  const c = planDeployment(t, compileDeploymentIntent({ agentId: 'ME', channel: 'Email', enabled: false }), { locationId: 'L' });
  assert.equal(c.action, 'create'); assert.equal(c.method, 'POST'); assert.equal(c.path, DEPLOY_PATH);
  assert.deepEqual(c.body, { locationId: 'L', agentId: 'ME', channel: 'Email', providerId: 'Email', agentProductType: 'conversation_ai', enabled: false, allIdentifiers: true, specificIdentifiers: [], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND' });
  const u = planDeployment(t, intent({ includeTags: ['probe', 'two'] }), { locationId: 'L' });
  assert.equal(u.action, 'update'); assert.equal(u.rowId, 'w1'); assert.deepEqual(u.changed, ['includeTags']); assert.equal(u.path, `${DEPLOY_PATH}/w1`);
  assert.equal(planDeployment(t, intent(), { locationId: 'L' }).action, 'noop');
});

test('plan: two rows for the same agent + channel + provider is ambiguous → refused', () => {
  const t = [...TABLE(), row({ id: 'w2', channel: 'WebChat', providerId: 'WebChat', agentId: 'ME' })];
  const p = planDeployment(t, intent(), { locationId: 'L' });
  assert.match(p.refuse, /2 rows .* ambiguous/); assert.deepEqual(p.rows, ['w1', 'w2']);
});

test('plan: enabling beside an overlapping enabled row of another agent names the likely 409; a disjoint scope does not', () => {
  const t = TABLE();
  const hit = planDeployment(t, compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true }), { locationId: 'L' });
  assert.deepEqual(hit.collisions.map((c) => c.rowId), ['s1']);
  const disjoint = planDeployment(t, compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true, excludeTags: ['vip'] }), { locationId: 'L' });
  assert.deepEqual(disjoint.collisions, []);
});

test('execute: preview makes only the read; confirm writes once and proves every other row identical', async () => {
  const gw = fakeGw();
  const pv = await executeDeployment({ gw, locationId: 'L', intent: intent({ includeTags: ['probe', 'two'] }), confirm: false });
  assert.equal(pv.confirmed, false); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  const r = await executeDeployment({ gw, locationId: 'L', intent: intent({ includeTags: ['probe', 'two'] }), confirm: true });
  assert.equal(r.ok, true); assert.equal(r.written, 'update');
  assert.deepEqual(gw.calls.slice(1).map((c) => c.method), ['GET', 'PATCH', 'GET']);
  assert.equal(r.verification.othersUnchanged, 2); assert.deepEqual(r.verification.changedOthers, []);
  assert.deepEqual(gw.table().find((x) => x.id === 'g1'), TABLE()[0]);
});

test('execute: create adds exactly one row and the rest are untouched', async () => {
  const gw = fakeGw();
  const r = await executeDeployment({ gw, locationId: 'L', intent: compileDeploymentIntent({ agentId: 'ME', channel: 'Email', enabled: false, includeTags: ['probe'] }), confirm: true });
  assert.equal(r.ok, true); assert.equal(r.written, 'create'); assert.equal(r.verification.rowId, 'new1'); assert.equal(r.verification.othersUnchanged, 3);
});

test('execute (control): a write that moves ANOTHER row fails verification and names that row', async () => {
  const gw = fakeGw({ tamper: (t) => t.map((x) => (x.id === 'g1' ? { ...x, enabled: false } : x)) });
  const r = await executeDeployment({ gw, locationId: 'L', intent: intent({ includeTags: ['probe', 'two'] }), confirm: true });
  assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_FAILED'); assert.deepEqual(r.verification.changedOthers, ['g1']);
});

test('execute: a 409 is returned with the colliding row, the table re-read, and nothing else attempted', async () => {
  const gw = fakeGw({ rows: [...TABLE(), row({ id: 'm1', agentId: 'ME' })] });
  const r = await executeDeployment({ gw, locationId: 'L', intent: compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true }), confirm: true });
  assert.equal(r.ok, false); assert.equal(r.http.status, 409); assert.equal(r.http.json.conflictingConfig.id, 's1');
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET', 'PATCH', 'GET']); assert.deepEqual(r.verification.changedOthers, []);
});

test('verify: the target must equal the intent', () => {
  const t = TABLE(); const after = t.map((x) => (x.id === 'w1' ? { ...x, includeTags: ['other'] } : x));
  const v = verifyDeployment(t, after, intent(), 'w1');
  assert.equal(v.verified, false); assert.deepEqual(v.mismatches, ['includeTags']);
});

test('measured 2026-09-29: a POST that drops an EMPTY list (excludeTags: [] stored absent) still verifies, and a later update does not call it changed', async () => {
  const drop = (t) => t.map((x) => { if (!x.id.startsWith('new')) return x; const { excludeTags, ...rest } = x; return excludeTags?.length ? x : rest; });
  const gw = fakeGw({ tamper: drop });
  const i = compileDeploymentIntent({ agentId: 'ME', channel: 'Email', enabled: false, includeTags: ['probe'] });
  const r = await executeDeployment({ gw, locationId: 'L', intent: i, confirm: true });
  assert.equal('excludeTags' in gw.table().find((x) => x.id === 'new1'), false);
  assert.equal(r.ok, true); assert.deepEqual(r.verification.mismatches, []); assert.deepEqual(r.verification.row.excludeTags, []);
  const u2 = planDeployment(gw.table(), compileDeploymentIntent({ agentId: 'ME', channel: 'Email', enabled: false, includeTags: ['probe'], includeTagsOperator: 'OR' }), { locationId: 'L' });
  assert.deepEqual(u2.changed, ['includeTagsOperator']);
});

// ---- a list that the caller does not name (bl-1580) ----
// This server REPLACES the row: a key that the PATCH leaves out falls back to its default. So a test passes only if the tool itself
// sends what must stay.
const LIVE = () => row({ id: 'me', agentId: 'ME', enabled: false, allIdentifiers: false, specificIdentifiers: ['+15551234567'], includeTags: ['lead'], includeTagsOperator: 'OR', excludeTags: ['customer', 'vip'], excludeTagsOperator: 'OR', note: 'kept' });
function replacing({ rows = [LIVE(), ...TABLE().filter((r) => r.id !== 's1')], also = {}, answer } = {}) {
  let table = rows; const calls = [];
  const blank = { enabled: false, allIdentifiers: true, specificIdentifiers: [], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND' };
  return { calls, row: () => table.find((r) => r.id === 'me'), call: async (method, path, body) => {
    calls.push({ method, body });
    if (method === 'GET') return answer ?? { ok: true, status: 200, json: structuredClone(table) };
    table = table.map((r) => (r.id === 'me' ? { ...r, ...blank, ...structuredClone(body), updatedAt: 't1', updatedBy: 'somebody', ...also } : r));
    return { ok: true, status: 200, json: {} };
  } };
}
const change = (args, gw, confirm = true) => executeDeployment({ gw, locationId: 'L', intent: compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', ...args }), confirm });
const without = ({ updatedAt, updatedBy, ...r }) => r;

test('a change of enabled keeps every list, the numbers and the rest of the row, also on a server that replaces', async () => {
  const gw = replacing(); const before = LIVE();
  const r = await change({ enabled: true }, gw);
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(r.preview.changed, ['enabled']);
  assert.deepEqual(without(gw.row()), without({ ...before, enabled: true }));
  assert.deepEqual(r.verification.mismatches, []);
});

test('each list that is named changes alone; an empty list empties it, and only it', async () => {
  for (const [args, want] of [
    [{ includeTags: ['new'] }, { includeTags: ['new'] }], [{ excludeTags: ['new'] }, { excludeTags: ['new'] }], [{ specificIdentifiers: ['+1234567890'] }, { specificIdentifiers: ['+1234567890'] }],
    [{ includeTags: [] }, { includeTags: [] }], [{ excludeTags: [] }, { excludeTags: [] }], [{ includeTagsOperator: 'AND' }, { includeTagsOperator: 'AND' }],
    [{ allIdentifiers: true }, { specificIdentifiers: [], allIdentifiers: true }], [{ allIdentifiers: true, specificIdentifiers: [] }, { specificIdentifiers: [], allIdentifiers: true }],
  ]) {
    const gw = replacing(); const r = await change({ enabled: false, ...args }, gw);
    assert.equal(r.ok, true, JSON.stringify(args)); assert.deepEqual(without(gw.row()), without({ ...LIVE(), ...want }), JSON.stringify(args));
  }
});

test('the preview says what is kept, and what becomes empty with its old content', async () => {
  const gw = replacing();
  const { preview } = await change({ enabled: true, excludeTags: [] }, gw, false);
  assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  assert.deepEqual(preview.kept, { allIdentifiers: false, specificIdentifiers: ['+15551234567'], includeTags: ['lead'], includeTagsOperator: 'OR', excludeTagsOperator: 'OR' });
  assert.deepEqual(preview.becomesEmpty, { excludeTags: ['customer', 'vip'] });
  const all = (await change({ enabled: true, allIdentifiers: true }, gw, false)).preview;
  assert.deepEqual(all.becomesEmpty, { specificIdentifiers: ['+15551234567'] });
  assert.equal('becomesEmpty' in (await change({ enabled: true }, gw, false)).preview, false);
});

test('a row that cannot be read is never written: a failed read, no list, and a list that is no list', async () => {
  for (const answer of [{ ok: false, status: 500, json: {} }, { ok: true, status: 200, json: null }, { ok: true, status: 200, json: { message: 'x' } }, { ok: true, status: 200, json: [{ ...LIVE(), excludeTags: 'customer' }] }]) {
    const gw = replacing({ answer }); const r = await change({ enabled: true }, gw);
    assert.equal(r.ok, false, JSON.stringify(answer)); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  }
  const text = (await change({ enabled: true }, replacing({ answer: { ok: true, status: 200, json: [{ ...LIVE(), excludeTags: 'customer' }] } }))).detail;
  assert.match(text, /stored excludeTags.*could not be read/);
});

test('a named tag that stands in the stored other list is refused, and the text says what to send', async () => {
  const gw = replacing(); const r = await change({ enabled: true, includeTags: ['vip'] }, gw);
  assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /vip.*excludeTags.*pass both lists/i); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
});

test('after the write the whole row is compared: a change that nobody asked for fails and is named', async () => {
  for (const [also, name] of [[{ excludeTags: [] }, 'excludeTags'], [{ note: 'other' }, 'note'], [{ deleted: true }, 'deleted'], [{ extra: 1 }, 'extra']]) {
    const r = await change({ enabled: true }, replacing({ also }));
    assert.equal(r.ok, false, name); assert.equal(r.code, 'VERIFY_FAILED'); assert.deepEqual(r.verification.mismatches, [name]);
  }
});

test('kept lists count for the collision check, and a row without a list or without allIdentifiers is sent as it is', async () => {
  const rival = row({ id: 's1', agentId: 'OTHER', enabled: true, includeTags: ['customer'] });
  assert.deepEqual((await change({ enabled: true }, replacing({ rows: [LIVE(), rival] }), false)).preview.collisions, []);
  assert.equal((await change({ enabled: true, excludeTags: [], includeTags: [] }, replacing({ rows: [LIVE(), rival] }), false)).preview.collisions.length, 1);
  const { excludeTags, allIdentifiers, ...bare } = LIVE(); const gw = replacing({ rows: [bare] });
  const { preview } = await change({ enabled: true }, gw, false);
  assert.deepEqual(preview.changed, ['enabled']); assert.deepEqual(preview.body.excludeTags, []); assert.equal('allIdentifiers' in preview.body, false); assert.equal('becomesEmpty' in preview, false);
});

test('specificIdentifiers: [] alone is refused: it would open every number, and the text gives the two correct calls', () => {
  for (const enabled of [true, false]) for (const channel of ['SMS', 'WhatsApp', 'IG', 'FB', 'Live_Chat', 'TIKTOK']) {
    assert.throws(() => compileDeploymentIntent({ agentId: 'ME', channel, enabled, specificIdentifiers: [] }),
      (e) => e.code === 'VALIDATION_FAILED' && /every number/.test(e.message) && /allIdentifiers:true/.test(e.message) && /enabled:false/.test(e.message), `${channel} ${enabled}`);
  }
  assert.throws(() => compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true, allIdentifiers: false, specificIdentifiers: [] }), /needs at least one specificIdentifier/);
});

test('specificIdentifiers: [] is accepted with allIdentifiers:true, and on a channel that has no list of numbers', () => {
  const wanted = compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', enabled: true, allIdentifiers: true, specificIdentifiers: [] });
  assert.equal(wanted.row.allIdentifiers, true); assert.deepEqual(wanted.row.specificIdentifiers, []);
  for (const o of [{ channel: 'Email' }, { channel: 'WebChat' }, { channel: 'SMS', providerId: 'prov1' }]) assert.equal(compileDeploymentIntent({ agentId: 'ME', enabled: true, specificIdentifiers: [], ...o }).row.allIdentifiers, true);
});
