import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConversationTools } from '../core/conversations-tools.mjs';
import { z } from 'zod';

const SERVICES = 'https://services.leadconnectorhq.com';
function setup({ status = 'active', stuck = false, loc = 'LOC1', config = true, extra = {} } = {}) {
  const calls = []; const cfg = { _id: 'cfg1', status, ...extra };
  const makeGw = () => ({ async call(method, path, body, opts) {
    assert.equal(opts.base, SERVICES); calls.push({ method, path, body });
    const url = path.split('?')[0]; const okr = (json) => ({ ok: true, status: 200, json });
    if (url === '/conversations/T1') return okr({ id: 'T1', locationId: loc, contactId: 'C1' });
    if (method === 'GET' && url === '/conversations-ai/employeeConfigs') return okr(config ? structuredClone(cfg) : {});
    if (method === 'PUT' && url === '/conversations-ai/employeeConfigs/cfg1') { if (!stuck) cfg.status = body.data.status; return okr({}); }
    throw new Error(`unexpected ${method} ${url}`);
  } });
  const tool = makeConversationTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f() }).find((t) => t.name === 'manage_thread_ai');
  return { run: (a) => tool.handler({ locationId: 'LOC1', conversationId: 'T1', confirm: false, ...a }, { state: {}, sleep: async () => {}, makeGw }), writes: () => calls.filter((c) => c.method !== 'GET'), calls };
}

const NONE = { sleepingTill: null, reactivateAfterTimeValue: null, reactivateAfterTimeUnit: null, assignedEmployeeId: null };

test('read answers the full summary and says it may create the configuration', async () => {
  const { run, writes, calls } = setup({ status: 'inactive', extra: { sleepingTill: 'S', reactivateAfterTimeValue: 2, reactivateAfterTimeUnit: 'hour', assignedEmployee: { id: 'E1' } } });
  const { note, ...rest } = (await run({ action: 'read' })).data;
  assert.deepEqual(rest, { status: 'inactive', configId: 'cfg1', contactId: 'C1', sleepingTill: 'S', reactivateAfterTimeValue: 2, reactivateAfterTimeUnit: 'hour', assignedEmployeeId: 'E1' });
  assert.match(note, /creates one/);
  assert.equal(calls[1].path, '/conversations-ai/employeeConfigs?locationId=LOC1&contactId=C1&conversationId=T1&includeWorkingHours=true');
  assert.equal(writes().length, 0);
});

test('a preview makes no configuration read (that read can create one)', async () => {
  for (const action of ['pause', 'resume']) {
    const a = setup(); const r = await a.run({ action });
    assert.equal(r.data.preview, true);
    assert.deepEqual(a.calls.map((c) => c.path), ['/conversations/T1']);
    assert.match(r.data.note, action === 'pause' ? /off indefinitely/ : /may then message the contact/);
  }
});

test('a reactivation pair is sent only when given, and needs both halves', async () => {
  const a = setup(); await a.run({ action: 'resume', confirm: true, reactivateAfterTimeValue: 3, reactivateAfterTimeUnit: 'day' });
  assert.deepEqual(a.writes(), [], 'already active');
  const b = setup(); await b.run({ action: 'pause', confirm: true, reactivateAfterTimeValue: 3, reactivateAfterTimeUnit: 'day' });
  assert.deepEqual(b.writes()[0].body.data, { status: 'inactive', reactivateAfterTimeValue: 3, reactivateAfterTimeUnit: 'day' });
  const c = setup(); assert.equal((await c.run({ action: 'pause', confirm: true, reactivateAfterTimeValue: 3 })).ok, false); assert.equal(c.writes().length, 0);
});

test('pause and resume send only the status and read it back', async () => {
  for (const [from, action, to] of [['active', 'pause', 'inactive'], ['inactive', 'resume', 'active']]) {
    const { run, writes } = setup({ status: from });
    const r = await run({ action, confirm: true });
    assert.deepEqual(writes(), [{ method: 'PUT', path: '/conversations-ai/employeeConfigs/cfg1', body: { locationId: 'LOC1', data: { status: to } } }]);
    assert.deepEqual(r.data, { applied: true, before: { status: from, ...NONE }, after: { status: to, ...NONE }, status: to });
  }
});

test('a thread already in the wanted state is left alone; a write that does not stick is not applied', async () => {
  const a = setup({ status: 'inactive' }); const r = await a.run({ action: 'pause', confirm: true });
  assert.equal(r.data.unchanged, true); assert.equal(a.writes().length, 0);
  assert.equal((await setup({ stuck: true }).run({ action: 'pause', confirm: true })).data.applied, false);
});

test('nothing is written for another sub-account, a missing config, an unknown status or a bad id', async () => {
  for (const [opts, args] of [[{ loc: 'OTHER' }, {}], [{ config: false }, {}], [{ status: 'something' }, {}], [{}, { conversationId: 'a/b' }]]) {
    const { run, writes } = setup(opts);
    const r = await run({ action: 'pause', confirm: true, ...args });
    assert.equal(r.ok, false, JSON.stringify([opts, args])); assert.equal(writes().length, 0);
  }
});
