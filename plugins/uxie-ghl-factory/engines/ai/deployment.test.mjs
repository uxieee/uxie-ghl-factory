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
// The PATCH merges (live 2026-09-08), so the tool sends only what changes: what another person changed after our read stays.
// `also` is what else moves in the row at the write; `whole` is a server that REPLACES, which the comparison after the write must catch.
const LIVE = () => row({ id: 'me', agentId: 'ME', enabled: false, allIdentifiers: false, specificIdentifiers: ['+15551234567'], includeTags: ['lead'], includeTagsOperator: 'OR', excludeTags: ['customer', 'vip'], excludeTagsOperator: 'OR', note: 'kept' });
function server({ rows = [LIVE(), ...TABLE().filter((r) => r.id !== 's1')], also = {}, answer, whole = false, between } = {}) {
  let table = rows; const calls = [];
  const blank = whole ? { enabled: false, allIdentifiers: true, specificIdentifiers: [], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND' } : {};
  return { calls, row: () => table.find((r) => r.id === 'me'), sent: () => calls.filter((c) => c.method !== 'GET').map((c) => c.body), call: async (method, path, body) => {
    calls.push({ method, body });
    if (method === 'GET') return answer ?? { ok: true, status: 200, json: structuredClone(table) };
    if (method === 'POST') { table = [...table, row({ id: 'new', ...structuredClone(body) })]; return { ok: true, status: 201, json: { id: 'new' } }; }
    table = table.map((r) => (r.id === 'me' ? { ...r, ...between, ...blank, ...structuredClone(body), updatedAt: 't1', updatedBy: 'somebody', ...also } : r));
    return { ok: true, status: 200, json: {} };
  } };
}
const change = (args, gw, confirm = true) => executeDeployment({ gw, locationId: 'L', intent: compileDeploymentIntent({ agentId: 'ME', channel: 'SMS', ...args }), confirm });
const without = ({ updatedAt, updatedBy, ...r }) => r;

test('a change of enabled sends enabled alone, and every list, the numbers and the rest of the row stay', async () => {
  const gw = server(); const r = await change({ enabled: true }, gw);
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(r.preview.changed, ['enabled']); assert.deepEqual(gw.sent(), [{ enabled: true }]);
  assert.deepEqual(without(gw.row()), without({ ...LIVE(), enabled: true })); assert.deepEqual(r.verification.mismatches, []); assert.equal('alsoChanged' in r.verification, false);
});

test('each list that is named changes alone; an empty list empties it, and only it', async () => {
  for (const [args, want] of [
    [{ includeTags: ['new'] }, { includeTags: ['new'] }], [{ excludeTags: ['new'] }, { excludeTags: ['new'] }], [{ specificIdentifiers: ['+1234567890'] }, { specificIdentifiers: ['+1234567890'] }],
    [{ includeTags: [] }, { includeTags: [] }], [{ excludeTags: [] }, { excludeTags: [] }], [{ includeTagsOperator: 'AND' }, { includeTagsOperator: 'AND' }],
    [{ allIdentifiers: true }, { specificIdentifiers: [], allIdentifiers: true }], [{ allIdentifiers: true, specificIdentifiers: [] }, { specificIdentifiers: [], allIdentifiers: true }],
  ]) {
    const gw = server(); const r = await change({ enabled: false, ...args }, gw);
    assert.equal(r.ok, true, JSON.stringify(args)); assert.deepEqual(without(gw.row()), without({ ...LIVE(), ...want }), JSON.stringify(args)); assert.deepEqual(gw.sent(), [want]);
  }
});

test('the preview says what is kept, and what becomes empty with its old content', async () => {
  const gw = server();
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
    const gw = server({ answer }); const r = await change({ enabled: true }, gw);
    assert.equal(r.ok, false, JSON.stringify(answer)); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  }
  const text = (await change({ enabled: true }, server({ answer: { ok: true, status: 200, json: [{ ...LIVE(), excludeTags: 'customer' }] } }))).detail;
  assert.match(text, /stored excludeTags.*could not be read/);
});

test('a named tag that stands in the stored other list is refused, and the text says what to send', async () => {
  const gw = server(); const r = await change({ enabled: true, includeTags: ['vip'] }, gw);
  assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /vip.*excludeTags.*pass both lists/i); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
});

test('after the write the whole row is compared: a change that nobody asked for fails, with the old and the new content', async () => {
  for (const [also, name] of [[{ excludeTags: [] }, 'excludeTags'], [{ note: 'other' }, 'note'], [{ deleted: true }, 'deleted'], [{ extra: 1 }, 'extra']]) {
    const r = await change({ enabled: true }, server({ also }));
    assert.equal(r.ok, false, name); assert.equal(r.code, 'VERIFY_FAILED'); assert.deepEqual(r.verification.mismatches, []);
    assert.deepEqual(r.verification.alsoChanged, { [name]: { before: LIVE()[name] ?? null, now: also[name] } }); assert.match(r.detail, new RegExp(`change is stored.*${name}`));
  }
  const lost = await change({ enabled: true }, server({ whole: true }));
  assert.equal(lost.ok, false); assert.deepEqual(Object.keys(lost.verification.alsoChanged), ['allIdentifiers', 'specificIdentifiers', 'includeTags', 'includeTagsOperator', 'excludeTags', 'excludeTagsOperator']);
  const notStored = await change({ enabled: true }, server({ also: { enabled: false } })); assert.deepEqual(notStored.verification.mismatches, ['enabled']); assert.equal(notStored.detail, undefined);
  assert.equal((await change({ enabled: true }, server({ also: { enabled: false, note: 'other' } }))).detail, undefined, 'the change itself is not stored');
});

test('an exclusion that another person adds after our read stays, and the answer names it', async () => {
  const added = ['customer', 'vip', 'lawyer']; const gw = server({ between: { excludeTags: added } }); const r = await change({ enabled: true }, gw);
  assert.deepEqual(gw.row().excludeTags, added); assert.deepEqual(r.verification.alsoChanged, { excludeTags: { before: ['customer', 'vip'], now: added } });
  assert.match(r.detail, /another person.*do not put.*back/i);
});

// ---- several tags ----
const AND = (o = {}) => ({ ...LIVE(), excludeTags: ['customer'], excludeTagsOperator: 'AND', ...o });
test('two or more excludeTags need an operator, in the preview too: with the stored AND, a person with one of the tags would be answered', async () => {
  for (const rows of [[AND()], [AND({ excludeTagsOperator: undefined })], [AND({ excludeTags: ['customer', 'vip'] })], []]) for (const confirm of [false, true]) {
    const gw = server({ rows }); const r = await change({ enabled: true, excludeTags: ['customer', 'vip'] }, gw, confirm);
    assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
    assert.match(r.detail, /excludeTagsOperator:"OR".*at least one of the tags.*excludeTagsOperator:"AND".*only.*all of them/);
  }
});

test('several excludeTags go through with a named operator, with a stored OR, and when the call does not name them', async () => {
  for (const [rows, args] of [[[AND()], { excludeTags: ['customer', 'vip'], excludeTagsOperator: 'OR' }], [[AND()], { excludeTags: ['customer', 'vip'], excludeTagsOperator: 'AND' }], [[LIVE()], { excludeTags: ['a', 'b', 'c'] }],
    [[AND({ excludeTags: ['customer', 'vip'], enabled: true })], { enabled: false }], [[AND()], { excludeTags: ['vip'] }], [[AND()], { excludeTags: ['vip', 'vip'] }], [[], { excludeTags: ['customer', 'vip'], excludeTagsOperator: 'OR' }]]) {
    const gw = server({ rows }); const r = await change({ enabled: true, ...args }, gw); assert.equal(r.ok, true, JSON.stringify([args, r])); assert.equal(gw.sent().length, 1);
  }
});

test('several includeTags with AND: a warning, no refusal, on a stored row and on a new one', async () => {
  for (const rows of [[{ ...LIVE(), includeTagsOperator: 'AND' }], []]) {
    const { preview } = await change({ enabled: true, includeTags: ['lead', 'new'] }, server({ rows }), false);
    assert.match(preview.warnings.join(), /all of them.*includeTagsOperator:"OR"/);
  }
  for (const args of [{ includeTags: ['lead', 'new'], includeTagsOperator: 'AND' }, { includeTags: ['new'] }, {}]) assert.equal('warnings' in (await change({ enabled: true, ...args }, server({ rows: [{ ...LIVE(), includeTagsOperator: 'AND' }] }), false)).preview, false, JSON.stringify(args));
  assert.equal('warnings' in (await change({ enabled: true, includeTags: ['a', 'b'] }, server(), false)).preview, false, 'OR is stored');
  assert.equal('warnings' in (await change({ enabled: true }, server({ rows: [{ ...LIVE(), includeTags: ['a', 'b'], includeTagsOperator: 'AND' }] }), false)).preview, false, 'the call does not name the list');
});

// ---- who will be answered ----
test('the preview says in one sentence who will be answered, and where', async () => {
  const says = async (args, rows = []) => (await change({ enabled: true, ...args }, server({ rows }), false)).preview.audience;
  assert.equal(await says({}), 'This agent will answer every contact on every number of this channel.');
  assert.equal(await says({ enabled: false }), 'This row is off: the agent answers nobody here. When it is on, this agent will answer every contact on every number of this channel.');
  assert.equal(await says({ channel: 'WebChat' }), 'This agent will answer every contact on every chat widget of this channel.');
  assert.equal(await says({ providerId: 'prov1' }), 'This agent will answer every contact on every number of this provider.');
  assert.equal(await says({ includeTags: ['a'], excludeTags: ['x'], specificIdentifiers: ['N1', 'N2'] }), 'This agent will answer every contact with the tag "a", except contacts with the tag "x", only on N1, N2.');
  assert.equal(await says({ includeTags: ['a', 'b'], includeTagsOperator: 'OR', excludeTags: ['x', 'y'], excludeTagsOperator: 'OR' }), 'This agent will answer every contact with at least one of the tags "a", "b", except contacts with at least one of the tags "x", "y", on every number of this channel.');
  assert.equal(await says({ includeTags: ['a', 'b'], includeTagsOperator: 'AND', excludeTags: ['x', 'y'], excludeTagsOperator: 'AND' }), 'This agent will answer every contact with all of the tags "a", "b", except contacts with all of the tags "x", "y", on every number of this channel.');
  assert.match(await says({ excludeTags: [] }, [LIVE()]), /with the tag "lead", only on \+15551234567\.$/);
});

test('no providerId, and the agent has another row on the channel: the row is named and nothing is written', async () => {
  const other = { ...LIVE(), id: 'mp', providerId: 'prov1', enabled: true };
  for (const enabled of [true, false]) {
    const gw = server({ rows: [other] }); const r = await change({ enabled }, gw);
    assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /row mp .*on.*providerId:"prov1".*providerId:"SMS"/); assert.deepEqual(gw.calls.map((c) => c.method), ['GET']);
  }
  assert.match((await change({ enabled: true }, server({ rows: [{ ...LIVE(), id: 'v', agentProductType: 'voice_ai' }] }))).detail, /agentProductType:"voice_ai"/);
  assert.equal((await change({ enabled: true, providerId: 'SMS' }, server({ rows: [other] }))).written, 'create');
  for (const rows of [[{ ...other, agentId: 'OTHER', enabled: false }], [{ ...other, channel: 'WhatsApp' }]]) assert.equal((await change({ enabled: true }, server({ rows }))).written, 'create');
  const both = await change({ enabled: false }, server({ rows: [{ ...LIVE(), enabled: true }, other] })); assert.equal(both.written, 'update'); assert.match(both.preview.warnings.join(), /row mp/);
  const off = await change({ enabled: false }, server({ rows: [LIVE(), other] })); assert.equal(off.preview.action, 'noop'); assert.match(off.preview.warnings.join(), /row mp \(on\)/);
});

test('kept lists count for the collision check, and a row without a list or without allIdentifiers is sent as it is', async () => {
  const rival = row({ id: 's1', agentId: 'OTHER', enabled: true, includeTags: ['customer'] });
  assert.deepEqual((await change({ enabled: true }, server({ rows: [LIVE(), rival] }), false)).preview.collisions, []);
  assert.equal((await change({ enabled: true, excludeTags: [], includeTags: [] }, server({ rows: [LIVE(), rival] }), false)).preview.collisions.length, 1);
  const { excludeTags, allIdentifiers, ...bare } = LIVE(); const gw = server({ rows: [bare] });
  const { preview } = await change({ enabled: true }, gw, false);
  assert.deepEqual(preview.changed, ['enabled']); assert.deepEqual(preview.body, { enabled: true }); assert.equal('becomesEmpty' in preview, false);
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
