// core/read-back.mjs: one read-back helper with three answers (saved, not-saved, unclear), and what a tool does
// after a write that HighLevel answered with a 5xx or not at all. A write that landed is never called failed, and a
// failed read is never called proof.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readBack, afterUncertainWrite, readBackWaits, isUncertainWrite, readFailed, readBackFailure, sameValue, leftBehind, holds, READ_NOISE, READ_BACK_DELAYS_MS, workflowReadBack, triggerReadBack } from '../core/read-back.mjs';
import { reread } from '../core/funnel-ops.mjs';
import { readBackWithBackoff, verifyPipeline, isReadBackLag, READBACK_DELAYS_MS } from '../core/pipelines.mjs';
import { settle } from '../core/platform-tools.mjs';
import { makeGateway } from '../core/gateway.mjs';
import { tempDir } from './_tmp.mjs';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const noSleep = async () => {};
const fakeJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ authClassId: 'u-1', exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.sig`;
/** A read that gives these values in turn; the last one stays. An Error in the list is thrown. */
const reads = (...values) => {
  let i = 0;
  const fn = async () => { const v = values[Math.min(i, values.length - 1)]; i += 1; if (v instanceof Error) throw v; return structuredClone(v); };
  fn.count = () => i;
  return fn;
};
const lost = { value: null, threw: true, error: new Error('socket hang up'), failure: null };
const status = (n) => ({ value: { status: n, ok: n < 300, json: {} }, threw: false, error: null, failure: null });

test('bl-1089: the first reads show the old canonical, the third shows the new one → saved', async () => {
  const slept = [];
  const read = reads('/old', '/old', '/new');
  const r = await readBack({ read, saved: (v) => v === '/new', before: '/old', sleep: async (ms) => { slept.push(ms); } });
  assert.equal(r.answer, 'saved'); assert.equal(r.reads, 3); assert.equal(r.value, '/new');
  assert.equal(read.count(), 3, 'no read after the proof');
  assert.deepEqual(slept, [500, 1000]);
});

test('bl-1535: start reads the previous controlTraffic first → saved after a re-read', async () => {
  const r = await readBack({ read: reads({ split: true, controlTraffic: 50 }, { split: true, controlTraffic: 30 }),
    saved: (v) => v.split === true && v.controlTraffic === 30, before: { split: true, controlTraffic: 50 }, sleep: noSleep });
  assert.equal(r.answer, 'saved'); assert.equal(r.reads, 2);
});

test('bl-1556: PUT answers 503 and the version did not move → not-saved, safe to send again', async () => {
  const r = await afterUncertainWrite({ write: status(503), readBack: { read: reads({ version: 8 }), saved: (v) => v.version === 9, before: { version: 8 }, sleep: noSleep } });
  assert.equal(r.answer, 'not-saved'); assert.equal(r.httpStatus, 503);
  assert.equal(r.reads, READ_BACK_DELAYS_MS.length, 'every read ran before it said so');
  const f = readBackFailure(r, { what: 'the edit', next: { tool: 'get_workflow_digest', args: { workflowId: 'W' } } });
  assert.equal(f.code, 'VERIFY_FAILED'); assert.match(f.remediation, /send .*again/i); assert.doesNotMatch(f.remediation, /do not send/i);
});

test('bl-1559: PUT answers 503 and the workflow reads published → saved, ok:true, writeAnswer 503', async () => {
  const r = await afterUncertainWrite({ write: status(503), readBack: { read: reads({ status: 'published', version: 4 }), saved: (v) => v.status === 'published', before: { status: 'draft', version: 3 }, sleep: noSleep } });
  assert.equal(r.answer, 'saved'); assert.equal(r.writeAnswer, 503); assert.match(r.writeNote, /503/); assert.match(r.writeNote, /not send it again/i);
});

test('the connection drops and the read also fails → unclear, never saved and never failed', async () => {
  const r = await afterUncertainWrite({ write: lost, readBack: { read: reads(new Error('fetch failed')), saved: () => true, before: 1, sleep: noSleep } });
  assert.equal(r.answer, 'unclear'); assert.equal(r.httpStatus, null); assert.equal(r.writeAnswer, 'no answer');
  assert.match(r.why, /fetch failed/);
  const f = readBackFailure(r, { what: 'the edit', next: { tool: 'get_workflow_digest', args: { locationId: 'L', workflowId: 'W' } } });
  assert.equal(f.ok, false); assert.equal(f.code, 'VERIFY_UNCLEAR');
  assert.match(f.remediation, /get_workflow_digest \{"locationId":"L","workflowId":"W"\}/, 'the exact read: tool and arguments');
  assert.match(f.remediation, /do not send the write again before it/i);
});

test('a third value (someone else edited) → unclear and shows it', async () => {
  const r = await readBack({ read: reads('C'), saved: (v) => v === 'B', before: 'A', sleep: noSleep });
  assert.equal(r.answer, 'unclear'); assert.equal(r.value, 'C'); assert.match(r.why, /neither/);
});

test('one failed read among reads of the old state → unclear: not-saved needs every read', async () => {
  const r = await readBack({ read: reads('A', readFailed({ status: 503 }), 'A'), saved: (v) => v === 'B', before: 'A', sleep: noSleep });
  assert.equal(r.answer, 'unclear'); assert.match(r.why, /1 of 5 reads failed/); assert.match(r.why, /HTTP 503/);
});

test('a failed read does not hide a later proof → saved', async () => {
  const r = await readBack({ read: reads(readFailed({ status: 503 }), 'B'), saved: (v) => v === 'B', before: 'A', sleep: noSleep });
  assert.equal(r.answer, 'saved'); assert.equal(r.reads, 2);
});

test('the last two reads differ, the state before is unknown, or only one read ran → unclear', async () => {
  assert.equal((await readBack({ read: reads('C', 'C', 'C', 'C', 'A'), saved: (v) => v === 'B', before: 'A', sleep: noSleep })).answer, 'unclear');
  assert.equal((await readBack({ read: reads('A'), saved: (v) => v === 'B', sleep: noSleep })).answer, 'unclear');
  assert.equal((await readBack({ read: reads('A'), saved: (v) => v === 'B', before: 'A', delays: [0], sleep: noSleep })).answer, 'unclear');
});

test('a refusal is not an uncertain write: no read, answer null, and the caller reports the refusal', async () => {
  for (const write of [status(400), status(422), status(429), { value: null, threw: true, error: Object.assign(new Error('x'), { code: 'TOKEN_MISSING', remediation: 'sign in' }) }]) {
    const read = reads('A');
    const r = await afterUncertainWrite({ write, readBack: { read, saved: () => true, sleep: noSleep } });
    assert.equal(r.answer, null); assert.equal(read.count(), 0);
    assert.equal(isUncertainWrite(write), false);
  }
  for (const write of [status(500), status(503), status(524), lost]) assert.equal(isUncertainWrite(write), true);
});

test('object key order is not a difference; a missing key and undefined are the same; array order is a difference', () => {
  assert.equal(sameValue({ rel: 'canonical', href: '/x' }, { href: '/x', rel: 'canonical' }), true);
  assert.equal(sameValue({ a: 1, b: undefined }, { a: 1 }), true);
  assert.equal(sameValue([1, 2], [2, 1]), false);
  assert.equal(sameValue({ a: null }, {}), false);
});

test('the traceId of an answer is not a difference and not a rest; nothing else is left out', () => {
  assert.deepEqual([...READ_NOISE], ['traceId']);
  assert.equal(sameValue({ a: 1, traceId: 'x' }, { a: 1, traceId: 'y' }), true); assert.equal(sameValue({ a: 1, traceId: 'x' }, { a: 1 }), true);
  assert.equal(sameValue([{ page: { status: 200, json: { traceId: 'x' } } }], [{ page: { status: 200, json: { traceId: 'y' } } }]), true);
  for (const key of ['updatedAt', 'dateUpdated', 'version', 'trace', 'requestId']) assert.equal(sameValue({ [key]: 'x' }, { [key]: 'y' }), false, key);
  assert.deepEqual(leftBehind({ a: 1 }, { a: 1, traceId: 'x' }, { a: 1, traceId: 'y' }), []); assert.deepEqual(leftBehind({ a: 1 }, { a: 1, b: 2 }, { a: 1, b: 2 }), ['b']);
  assert.equal(holds({ a: 1, traceId: 'x' }, { a: 1, traceId: 'y' }), true); assert.equal(holds({ a: 1, traceId: 'x' }, { a: 2, traceId: 'x' }), false);
});

test('one tool call waits 6.5 seconds at most in all, however many read-backs it does', async () => {
  let waited = 0;
  const waits = readBackWaits({ sleep: async (ms) => { waited += ms; } });
  assert.equal(READ_BACK_DELAYS_MS.reduce((a, b) => a + b, 0), 6500);
  for (let i = 0; i < 4; i++) await readBack({ read: reads('A'), saved: () => false, before: 'A', ...waits() });
  assert.ok(waited <= 6500, `${waited} ms`);
  const late = await readBack({ read: reads('B'), saved: (v) => v === 'B', before: 'A', ...waits() });
  assert.equal(late.answer, 'saved', 'with no time left it still reads once');
});

test('a workflow save that changes nothing one can see (the same steps again) cannot be proven after a 503: a version that moved can be the save of another person', async () => {
  const doc = (version, more = {}) => ({ version, workflowData: { templates: [{ id: 's1', name: 'A' }] }, ...more });
  const judge = (stored, opts = {}) => readBack({ sleep: noSleep, ...workflowReadBack({ get: async () => ({ ok: true, json: stored }), before: doc(7), sentTemplates: doc(7).workflowData.templates,
    check: (t) => ({ saved: sameValue(t, doc(7).workflowData.templates) }), ...opts }) });
  assert.equal((await judge(doc(8), { acknowledged: false })).answer, 'unclear');
  assert.equal((await judge(doc(7), { acknowledged: false })).answer, 'not-saved');
  assert.equal((await judge(doc(7))).answer, 'saved', 'HighLevel said yes, and the steps are as sent');
  // a setting that is off reads back as null, '' or not at all; HighLevel may add keys to a stored one
  assert.equal((await judge(doc(8, { eventStartDate: null }), { settings: { eventStartDate: '', senderAddress: {} } })).answer, 'saved');
  assert.equal((await judge(doc(8, { window: { start: '08:00', end: '17:00', days: [1], note: 1 } }), { settings: { window: { start: '08:00', end: '17:00', days: [1] } } })).answer, 'saved');
  assert.equal((await judge(doc(8, { timezone: 'account' }), { settings: { timezone: 'contact' } })).answer, 'unclear');
  // a setting that loses one of its parts is saved only when that part is gone
  const window = (more) => ({ start: '08:00', end: '17:00', ...more }); const before = doc(7, { window: window({ breakAt: '12:00' }) });
  const parts = async (stored) => (await judge(doc(8, { window: stored }), { before, settings: { window: window() }, acknowledged: false })).answer;
  assert.equal(await parts(window({ breakAt: '12:00' })), 'unclear'); assert.equal(await parts(window()), 'saved');
});

test('a new trigger after an earlier one without an id: a stray row could be either of them → unclear, never not-saved', async () => {
  const idOf = (t) => t.id; const before = [{ id: 'old' }]; const request = { method: 'POST' };
  const judge = (rows, earlier) => readBack({ sleep: noSleep, saved: () => false, ...triggerReadBack({ request, earlier, before, idOf, read: async () => rows }) });
  assert.equal((await judge([{ id: 'old' }], [])).answer, 'not-saved');
  assert.equal((await judge([{ id: 'old' }, { id: 'x' }], [{ returnedId: 'x' }])).answer, 'not-saved', 'the earlier trigger is known by its id');
  assert.equal((await judge([{ id: 'old' }, { id: 'x' }], [{ returnedId: null }])).answer, 'unclear');
  const change = (rows) => readBack({ sleep: noSleep, saved: () => false, ...triggerReadBack({ request: { method: 'PUT', triggerId: 'old' }, earlier: [], before, idOf, read: async () => rows }) });
  assert.equal((await change([{ id: 'old' }, { id: 'by someone else' }])).answer, 'not-saved', 'only its own row counts');
});

// ── the four old helpers are thin adapters: same values, same number of reads, same waits as the code they replace ──
const old = {
  async reread(readFn, okFn, { tries = 5, delays = [0, 500, 1000, 2000, 3000], sleep } = {}) {
    let last;
    for (let i = 0; i < tries; i++) { if (delays[i]) await sleep(delays[i]); last = await readFn(); if (okFn(last)) return { value: last, attempts: i + 1, settled: true }; }
    return { value: last, attempts: tries, settled: false };
  },
  async readBackUntil(fn, { pollMs = 1500, maxPolls = 8, sleepImpl } = {}) {
    let last = null;
    for (let attempt = 1; attempt <= maxPolls; attempt++) {
      if (attempt > 1) await sleepImpl(pollMs);
      try { const hit = await fn(attempt); if (hit !== null && hit !== undefined && hit !== false) return { hit, attempts: attempt, last: hit }; last = hit ?? null; } catch (error) { last = { error: String(error?.message ?? error) }; }
    }
    return { hit: null, attempts: maxPolls, last };
  },
  async readBackWithBackoff({ read, body, removedIds = [], sleep, delays = READBACK_DELAYS_MS }) {
    let last = null;
    for (let i = 0; i < delays.length; i++) {
      if (delays[i]) await sleep(delays[i]);
      const r = await read(); if (r.failure) return { failure: r.failure };
      const mismatches = verifyPipeline(body, r.row); last = { row: r.row, mismatches, attempts: i + 1 };
      if (!mismatches.length || !isReadBackLag(body, r.row, mismatches, removedIds)) return { ...last, lag: false };
    }
    return { ...last, lag: true };
  },
  async settle(read, done, sleep) {
    let last = null;
    for (let n = 0; n < 3; n++) { if (n) await sleep(5000); last = await read(); if (last.error) return { ...last, reads: n + 1 }; if (done(last.rows)) return { ...last, reads: n + 1, settled: true }; }
    return { ...last, reads: 3, settled: false };
  },
};
/** Runs a helper and records its result or its throw, its waits and its number of reads. */
const trace = async (run, values) => {
  const slept = []; const read = reads(...values);
  let result; try { result = await run(read, async (ms) => { slept.push(ms); }); } catch (e) { result = { thrown: e.message }; }
  return { result, slept, reads: read.count() };
};

test('each of the four old helpers gives the same result as before on its own fixtures', async () => {
  const boom = new Error('read broke');
  for (const values of [[3], [1, 2, 3], [1], [1, boom, 3], [boom], [undefined]]) {
    for (const opts of [{}, { tries: 2, delays: [0, 0] }, { tries: 3, delays: [0, 40] }]) {
      const run = (fn) => (read, sleep) => fn(read, (x) => x >= 3, { ...opts, sleep });
      assert.deepEqual(await trace(run(reread), values), await trace(run(old.reread), values), `reread ${values} ${JSON.stringify(opts)}`);
    }
  }
  const tokenFile = join(tempDir('read-back-'), 'token.txt'); writeFileSync(tokenFile, `Bearer ${fakeJwt}\n`);
  const gw = makeGateway({ tokenFile, loc: 'LOC', sleepImpl: async () => { throw new Error('the injected sleep must be used'); } });
  for (const values of [[{ id: 'X' }], [null, false, undefined, { id: 'X' }], [null], [false], [boom], [null, boom], [boom, 'late']]) {
    for (const opts of [{ maxPolls: 4 }, { pollMs: 0, maxPolls: 2 }, {}]) {
      const run = (fn) => (read, sleepImpl) => fn(read, { ...opts, sleepImpl });
      assert.deepEqual(await trace(run(gw.readBackUntil), values), await trace(run(old.readBackUntil), values), `readBackUntil ${values} ${JSON.stringify(opts)}`);
    }
  }
  const seen = []; await gw.readBackUntil(async (n) => { seen.push(n); return null; }, { maxPolls: 3, sleepImpl: noSleep });
  assert.deepEqual(seen, [1, 2, 3], 'the attempt number still reaches the reader');

  const stage = (id, position) => ({ id, name: id, position });
  const row = (...ids) => ({ row: { name: 'P', stages: ids.map(stage) } });
  const body = { name: 'P', stages: ['a', 'b', 'c'].map(stage) };
  for (const values of [[row('a', 'b', 'c')], [row('a', 'b'), row('a', 'b', 'c')], [row('a', 'b')], [row('a', 'x', 'c')], [{ failure: { code: 'X' } }], [row('a', 'b'), { failure: { code: 'X' } }], [boom]]) {
    const run = (fn) => (read, sleep) => fn({ read, body, sleep });
    assert.deepEqual(await trace(run(readBackWithBackoff), values), await trace(run(old.readBackWithBackoff), values), `readBackWithBackoff ${JSON.stringify(values)}`);
  }
  for (const values of [[{ rows: [1] }], [{ rows: [] }, { rows: [1] }], [{ rows: [] }], [{ error: { code: 'E' } }], [{ rows: [] }, { error: { code: 'E' } }], [boom]]) {
    const run = (fn) => (read, sleep) => fn(read, (rows) => rows.length > 0, sleep);
    assert.deepEqual(await trace(run(settle), values), await trace(run(old.settle), values), `settle ${JSON.stringify(values)}`);
  }
});
