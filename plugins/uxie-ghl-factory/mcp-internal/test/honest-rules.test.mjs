// The net of core/honest-writes.mjs with small made-up tools: each rule at its edge.
import test from 'node:test';
import assert from 'node:assert/strict';
import { honestWriteTool, created, changed, watched, showsBody } from '../core/honest-writes.mjs';
import { noisy } from './helpers/tools.mjs';

const quick = { rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, sleep: async () => {} };
const json = (body, status = 200) => ({ ok: status < 300, status, json: structuredClone(body) });
const lost = (r) => (r?.ok ? { ok: true, data: {} } : { ok: false, code: `HTTP_${r?.status}`, detail: 'x', remediation: 'Try again.', data: {} });
const next = () => ({ tool: 'get_calendar', args: {} });

/** handler(gw, args) is the tool; answer(method, path, body, state) is HighLevel. → the answer of the tool, and what was sent. */
async function go(rule, handler, answer, { gateway = (gw) => gw } = {}) {
  const calls = [];
  const call = async (method, path, body) => { calls.push(`${method} ${path}`); return answer(method, path, body, calls.filter((c) => !c.startsWith('GET')).length); };
  const tool = honestWriteTool({ name: 't', handler: async (args, deps) => handler(deps.makeGw(), args) }, { t: { next, ...rule } });
  const r = await tool.handler({}, { ...quick, makeGw: () => gateway(noisy({ call })) });
  return { r, sent: calls.filter((c) => !c.startsWith('GET')), gets: calls.filter((c) => c.startsWith('GET')) };
}

test('two creates in one call: the first new object is not taken for the second one', async () => {
  const rule = { writes: [created({ on: 'POST /things', kind: 'thing', again: '/things', rows: (j) => j.rows })] };
  const rows = [{ id: 'OLD', name: 'Old' }];
  const { r, sent } = await go(rule, async (gw) => { await gw.call('GET', '/things'); await gw.call('POST', '/things', { name: 'X', n: 1 }); return lost(await gw.call('POST', '/things', { name: 'X', n: 2 })); },
    (m, p, b, writes) => { if (m === 'GET') return json({ rows }); if (writes === 1) { rows.push({ id: 'N1', name: 'X' }); return json({ id: 'N1' }); } return json({}, 503); });
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r)); assert.equal(sent.length, 2); assert.match(r.remediation, /1 other write\(s\) of this call are saved\. Send only what is missing/);
});

test('a create whose list was not read before: one read, then unclear, and nothing is called new', async () => {
  let before = true;
  const rule = { writes: [created({ on: 'POST /things', kind: 'thing', list: async (ctx) => (await ctx.get('/things')).rows })] };
  const { r, gets } = await go(rule, async (gw) => { const w = await gw.call('POST', '/things', { name: 'X' }); return lost(w); },
    (m) => { if (m === 'GET') return before ? json({}, 502) : json({ rows: [{ id: 'A', name: 'Other' }] }); before = false; return json({}, 503); });
  assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.equal(gets.length, 2, 'one before, one after'); assert.doesNotMatch(r.detail, /New/);
});

test('two equal creates that are both meant are both sent, also when the first one had no clear answer', async () => {
  const rows = [];
  const rule = { writes: [created({ on: 'POST /things', kind: 'thing', list: async (ctx) => (await ctx.get('/things')).rows })] };
  const { r, sent } = await go(rule, async (gw) => { const one = await gw.call('POST', '/things', { name: 'X' }); const two = await gw.call('POST', '/things', { name: 'X' }); return { ok: true, data: { ids: [one.json.id, two.json.id] } }; },
    (m, p, b, writes) => { if (m === 'GET') return json({ rows }); rows.push({ id: `N${writes}`, name: 'X' }); return writes === 1 ? json({}, 503) : json({ id: 'N2' }); });
  assert.deepEqual(r.data.ids, ['N1', 'N2'], JSON.stringify(r)); assert.equal(sent.length, 2);
});

test('a write that ended without an answer and is sent again by an engine gets the same end, not a second send', async () => {
  const seen = [];
  const { sent } = await go({ noRead: 'no read here, for this test' }, async (gw) => { for (let i = 0; i < 2; i += 1) { try { await gw.call('POST', '/things', { name: 'X' }); } catch (e) { seen.push(e.message); } } return lost(null); }, () => { throw new Error('fetch failed'); });
  assert.equal(sent.length, 1); assert.deepEqual(seen, ['fetch failed', 'fetch failed']);
});

test('showsBody: an empty value alone proves nothing', () => {
  assert.equal(showsBody({ id: 1, name: '' }, { name: '' }), false); assert.equal(showsBody({ id: 1, name: null }, { name: null }), false);
  assert.equal(showsBody({ id: 1, name: 'A', note: '' }, { name: 'A', note: '' }), true); assert.equal(showsBody({ id: 1, name: 'A' }, { name: 'B' }), false);
  assert.equal(showsBody({ id: 1 }, null), false); assert.equal(showsBody({ id: 1 }, undefined), false);
});

/** A change or delete of A1, read with GET `path`; the handler says ok at once, so only the rule judges. */
const change = ({ method = 'PUT', on = `${method} /things/{id}`, to = '/things/A1', body, read = '/things/A1', again = read, before, after, rule = {}, status = 503 }) => go({ writes: [changed({ on, again, ...rule })] },
  async (gw) => { await gw.call('GET', read); return lost(await gw.call(method, to, body)); }, (m, p, b, writes) => (m !== 'GET' ? json({}, status) : writes ? (typeof after === 'function' ? after() : json(after)) : json(before)));

test('a change: one field that the read does not show is enough to leave it unclear', async () => {
  const before = { id: 'A1', name: 'Old' };
  assert.equal((await change({ body: { name: 'New', hidden: true }, before, after: before })).r.code, 'VERIFY_UNCLEAR');
  assert.equal((await change({ body: { name: 'New' }, before, after: before })).r.code, 'VERIFY_FAILED');
  assert.equal((await change({ body: undefined, before, after: before })).r.code, 'VERIFY_FAILED'); assert.equal((await change({ body: null, before, after: before })).r.code, 'VERIFY_FAILED');
});

test('a change whose id stands in the body is judged on that object, not on another one', async () => {
  const list = (a, b) => ({ rows: [{ id: 'A1', name: a }, { id: 'B1', name: b }] });
  const args = { on: 'PUT /things', to: '/things', read: '/things', body: { id: 'A1', name: 'New' }, before: list('Old', 'Old') };
  assert.equal((await change({ ...args, after: list('Old', 'New') })).r.data.answer, 'not-saved'); assert.equal((await change({ ...args, after: list('New', 'Old') })).r.data.answer, 'saved');
});

test('a second write to the same object: the read from before the first one is no longer "before"', async () => {
  const { r, gets } = await go({ writes: [changed({ on: 'PUT /things/{id}', again: '/things/{id}' })] }, async (gw) => { await gw.call('GET', '/things/A1'); await gw.call('PUT', '/things/A1', { name: 'Mid' }); return lost(await gw.call('PUT', '/things/A1', { name: 'New' })); },
    (m, p, b, writes) => { if (m === 'GET') return json({ id: 'A1', name: 'Old' }); return json({}, writes === 1 ? 200 : 503); });   // the first change is not visible yet
  assert.equal(r.code, 'VERIFY_UNCLEAR', `never "not saved": ${JSON.stringify(r)}`); assert.equal(gets.length, 4);
});

test('a change: a third value ends the reads at once; a failed read is named as failed', async () => {
  const before = { id: 'A1', name: 'Old' };
  const third = await change({ body: { name: 'New' }, before, after: { id: 'A1', name: 'Third' } });
  assert.equal(third.gets.length, 2); assert.equal(third.r.code, 'VERIFY_UNCLEAR');
  const failed = await change({ body: { name: 'New' }, before, after: () => json({ id: 'A1', name: 'x' }, 502) });
  assert.equal(failed.gets.length, 4); assert.match(failed.r.detail, /3 of 3 reads failed \(HTTP 502\)/);
});

test('a delete: the list that held the object must still be there, wherever it stands in the answer', async () => {
  const A = { id: 'A1' }; const B = { id: 'B1' };
  const del = (before, after) => change({ method: 'DELETE', read: '/things', before, after });
  const good = [[[A, B], [B]], [[A], []], [{ rows: [A] }, { rows: [] }], [{ meta: { x: 1 }, folders: [B], rows: [A] }, { meta: { x: 1 }, folders: [B], rows: [] }], [{ data: { rows: [A] } }, { data: { rows: [] } }], [[{ id: 'G', items: [A] }], [{ id: 'G', items: [] }]], [[B, { id: 'G', items: [A] }], [B, { id: 'G', items: [] }]],
    [{ rows: [A] }, { rows: [{ id: 'A1', deleted: true }] }]];
  for (const [before, after] of good) assert.equal((await del(before, after)).r.data.answer, 'saved', JSON.stringify([before, after]));
  const blind = [[[A], {}], [[A], null], [{ rows: [A] }, {}], [{ rows: [A] }, { rows: null }], [{ meta: { x: 1 }, folders: [B], rows: [A] }, { meta: { x: 1 }, folders: [B] }], [{ data: { rows: [A] } }, { data: {} }], [[{ id: 'G', items: [A] }], [{ id: 'G' }]], [[B, { id: 'G', items: [A] }], [B, { id: 'G' }]]];
  for (const [before, after] of blind) assert.equal((await del(before, after)).r.code, 'VERIFY_UNCLEAR', JSON.stringify([before, after]));
  assert.equal((await del([A], [{ id: 'A1', deleted: false }])).r.ok, false);
  assert.equal((await del([B], [B])).r.code, 'VERIFY_UNCLEAR', 'an object that was not in the list before is not "deleted"');
});

test('the reason why no read was made is the one of that route', async () => {
  const why = async (noRead, path = '/things/A1') => (await go({ noRead }, async (gw) => lost(await gw.call('PUT', path, {})), () => json({}, 503))).r.detail;
  assert.match(await why('the whole tool has no read'), /: the whole tool has no read\./);
  const table = { 'PUT /other/{id}': 'other reason', 'PUT /things/{id}?mode=a': 'this reason', '*': 'any reason' };
  assert.match(await why(table), /: this reason\./); assert.match(await why(table, '/more'), /: any reason\./);
  assert.match(await why({ 'PUT /other/{id}': 'other reason' }), /the state before the write was not read/); assert.match(await why(undefined), /the state before the write was not read/);
});

test('a stream that broke off may have made the object; a refusal of the stream did not', async () => {
  const stream = async (error) => (await go({ noRead: 'no read here, for this test' }, async (gw) => { try { await gw.stream('POST', '/build', {}); } catch (e) { return { ok: false, code: e.code ?? 'X', data: {} }; } return { ok: true, data: {} }; }, null, { gateway: () => ({ stream: async () => { throw Object.assign(new Error('x'), error); } }) })).r.code;
  for (const code of ['SSE_INCOMPLETE', 'SSE_EXPECTED']) assert.equal(await stream({ code, remediation: 'y' }), 'VERIFY_UNCLEAR', code);
  assert.equal(await stream({ code: 'HTTP_502', remediation: 'y', gatewayResponse: { status: 502 } }), 'VERIFY_UNCLEAR'); assert.equal(await stream({ code: 'HTTP_500', remediation: 'y', gatewayResponse: { status: 500 } }), 'VERIFY_UNCLEAR');
  assert.equal(await stream({ code: 'HTTP_422', remediation: 'y', gatewayResponse: { status: 422 } }), 'HTTP_422'); assert.equal(await stream({ code: 'TOKEN_EXPIRED', remediation: 'y' }), 'TOKEN_EXPIRED');
});

test('every way to send a write is watched: call, callWithMeta, stream', async () => {
  for (const way of ['call', 'callWithMeta', 'stream']) {
    const { r } = await go({ noRead: 'no read here, for this test' }, async (gw) => lost(await gw[way]('POST', '/things', {})), null, { gateway: () => ({ [way]: async () => json({}, 503), note: 'x' }) });
    assert.equal(r.code, 'VERIFY_UNCLEAR', way);
  }
});

test('what counts as the proof of a tool after a watched write', async () => {
  const says = async (result) => (await go({ writes: [watched({ on: 'POST /go' })] }, async (gw) => { await gw.call('POST', '/go', {}); return result; }, () => json({}, 503))).r;
  for (const data of [{ verified: true }, { applied: { name: 'x' } }, { outcome: 'created' }]) assert.equal((await says({ ok: true, data })).data.answer, 'saved', JSON.stringify(data));
  for (const data of [{}, { verified: {} }, { verified: 'yes' }, { outcome: 'accepted' }, { verified: true, applied: false }, { applied: false }]) assert.equal((await says({ ok: true, data })).code, 'VERIFY_UNCLEAR', JSON.stringify(data));
  assert.equal((await says({ ok: false, code: 'X', data: { verified: true } })).code, 'VERIFY_UNCLEAR');
});

test('a write that no rule knows is "saved" when the tool proves it, and an unclear end of a rule is not', async () => {
  const proof = { ok: true, data: { verified: true } };
  const unknown = await go({}, async (gw) => { await gw.call('POST', '/other', {}); return proof; }, () => json({}, 503));
  assert.equal(unknown.r.data.answer, 'saved');
  const two = [{ id: 'N1', name: 'X' }, { id: 'N2', name: 'X' }]; let made = false;
  const rule = { writes: [created({ on: 'POST /things', kind: 'thing', list: async (ctx) => (await ctx.get('/things')).rows })] };
  const unclear = await go(rule, async (gw) => { await gw.call('POST', '/things', { name: 'X' }); return proof; }, (m) => { if (m === 'GET') return json({ rows: made ? two : [] }); made = true; return json({}, 503); });
  assert.equal(unclear.r.code, 'VERIFY_UNCLEAR');
});

test('an accepted write: a read that failed before it says nothing about it; one that failed after it does', async () => {
  const answer = (failing) => (m, p) => (m === 'GET' && p === failing ? json({}, 502) : json({ id: 'A1' }));
  const tool = (inTool) => ({ ...(inTool ? { inTool } : {}) });
  const run = (failing, inTool) => go(tool(inTool), async (gw) => { await gw.call('GET', '/before'); await gw.call('PUT', '/things/A1', {}); if (failing === '/after') await gw.call('GET', '/after'); return { ok: true, data: {} }; }, answer(failing));
  assert.equal((await run('/before')).r.ok, true); assert.equal((await run('/after')).r.code, 'VERIFY_UNCLEAR'); assert.equal((await run('/after', true)).r.ok, true, 'a tool with its own read-back judges that itself');
});

test('a route that only reads is no write, whichever of them it is', async () => {
  for (const path of ['/check', '/search']) {
    const { r } = await go({ reads: ['POST /check', 'POST /search'] }, async (gw) => lost(await gw.call('POST', path, {})), () => json({}, 503));
    assert.equal(r.code, 'HTTP_503', path);
  }
});

test('the own honest answer of a tool is not written over; without a gateway the tool is called as it is', async () => {
  for (const answer of ['not-saved', 'unclear']) {
    const own = { ok: false, code: 'VERIFY_X', data: { answer } };
    assert.equal((await go({ inTool: true }, async (gw) => { await gw.call('PUT', '/x', {}); return own; }, () => json({}, 503))).r, own);
  }
  const said = { ok: true, data: { answer: 'unclear' } };
  assert.notEqual((await go({ inTool: true }, async (gw) => { await gw.call('PUT', '/x', {}); return said; }, () => json({}, 503))).r, said, 'only a failure is one');
  const plain = { ok: true }; const tool = honestWriteTool({ name: 't', handler: async () => plain }, { t: { next } });
  assert.equal(await tool.handler({}, {}), plain); assert.equal(await tool.handler({}, undefined), plain);
});

test('an accepted write, then the last read of the tool fails: "ok" stays only when the tool has its own proof of the change', async () => {
  const run = (data) => go({}, async (gw) => { await gw.call('PUT', '/things/A1', { name: 'New' }); await gw.call('GET', '/extra'); return { ok: true, data }; },
    (method) => (method === 'GET' ? json({}, 502) : json({ id: 'A1' })));
  for (const data of [{ applied: true }, { verified: { name: true } }, { outcome: 'created' }, { verification: { verified: true } }]) {
    const { r } = await run(data);
    assert.equal(r.ok, true, JSON.stringify(data)); assert.deepEqual(r.data, data, 'the answer of the tool is left as it is');
  }
  for (const data of [{}, { note: 'sent' }, { verified: {} }, { verification: {} }, { verification: { verified: false } }]) {
    const { r } = await run(data);
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(data)); assert.match(r.detail, /HighLevel accepted the write/);
  }
});
