// test_custom_webhook: asks first, sends once, stores the answer as HighLevel's own drawer does, and hides only clear secrets.
// Until the check of 25 December it refused each answer that could look like a secret, after the request had gone out: 19 of 26 ordinary answers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { makeWebhookTestTools, hideSecrets, HIDDEN } from '../core/webhook-test-tools.mjs';
import { CODES } from '../core/errors.mjs';

const tool = makeWebhookTestTools({ describe: (_t, text) => text, schema: (shape) => z.object(shape).passthrough(), guard: (fn) => fn() }).find((t) => t.name === 'test_custom_webhook');
const args = { locationId: 'LOC', workflowId: 'wid1', stepId: 's1', contactId: 'c1' };
const hook = (url = 'https://example.com/hook') => ({ id: 's1', type: 'custom_webhook', name: 'Hook', next: 's2', attributes: { url, method: 'POST', headers: [{ key: 'X-Own', value: 'v' }], saveResponse: true, webhookResponse: { isSampleRequested: false, selectedContact: '' } } });
const OTHER = { id: 's2', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['a'] } };

/** A HighLevel that replaces the whole workflow on PUT, and counts each request that goes out. */
function world({ answer = { status: 200, data: { ok: true }, headers: {} }, url, on = {} } = {}) {
  let doc = { _id: 'wid1', name: 'Send', status: 'draft', version: 3, updatedAt: 't3', workflowData: { templates: [hook(url), OTHER] } };
  const calls = []; let reads = 0;
  const gw = { uid: 'user1', async call(method, path, body) {
    calls.push({ method, path, body });
    if (method === 'GET') { reads += 1; return on.read?.(reads, structuredClone(doc)) ?? { ok: true, status: 200, json: structuredClone(doc) }; }
    if (method === 'POST') return on.send?.() ?? { ok: true, status: 200, json: answer };
    const own = on.save?.(body); if (own) return own;
    doc = { ...structuredClone(body), _id: 'wid1', version: doc.version + 1, updatedAt: `t${doc.version + 1}` };
    return { ok: true, status: 200, json: structuredClone(doc) };
  } };
  const go = (more = {}) => tool.handler({ ...args, ...more }, { makeGw: () => gw, state: {} });
  const run = async () => { const p = await go(); return go({ confirm: true, acknowledge: p.data.preview.sendClass.ackToken }); };
  return { gw, calls, go, run, sent: () => calls.filter((c) => c.method === 'POST').length, step: () => doc.workflowData.templates[0], doc: () => doc };
}

test('without confirm it asks, names the way to say yes, and sends nothing', async () => {
  const w = world(), r = await w.go();
  assert.equal(r.code, CODES.CONFIRM_REQUIRED);
  assert.match(r.data.preview.sendClass.consequence, /SENDS/);
  assert.match(r.remediation, /data\.preview\.sendClass\.ackToken/);
  assert.equal(typeof r.data.preview.sendClass.ackToken, 'string');
  assert.equal(w.sent(), 0);
});
test('confirm without the word of the preview sends nothing', async () => {
  const w = world(); assert.equal((await w.go({ confirm: true })).code, CODES.SEND_CLASS_ACK_REQUIRED); assert.equal(w.sent(), 0);
});
test('the preview shows the address without what stands behind the question mark', async () => {
  const w = world({ url: 'https://me:pw123@example.com/hook?api_key=abc123&to=x' }), r = await w.go();
  assert.equal(r.data.preview.url, 'https://…@example.com/hook?api_key=…&to=…');
});
test('a step of another type and a step that is not there are refused before anything', async () => {
  const w = world();
  assert.match((await w.go({ stepId: 's2' })).detail, /not custom_webhook/);
  assert.match((await w.go({ stepId: 'nope' })).detail, /no step/);
  assert.equal(w.sent(), 0);
});

test('a good answer is stored whole, the rest of the step and of the workflow stays', async () => {
  const w = world({ answer: { status: 201, data: { id: 7, list: [1, 2], traceId: 'own' }, headers: { 'Content-Type': 'application/json; charset=utf-8', 'set-cookie': 'a=b', 'x-api-key': 'k' } } });
  const before = structuredClone(w.doc()), r = await w.run();
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(w.sent(), 1);
  const { webhookResponse, ...rest } = w.step().attributes, { webhookResponse: _old, ...was } = before.workflowData.templates[0].attributes;
  assert.deepEqual(rest, was);
  assert.deepEqual(webhookResponse, { selectedContact: 'c1', isSampleRequested: true, loading: false, status: 201, data: { id: 7, list: [1, 2], traceId: 'own' }, headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(w.doc().workflowData.templates[1], OTHER); assert.equal(w.doc().name, 'Send');
  assert.equal(r.data.hidden, undefined);
});

const HONEST = [
  { phone: '(555) 010-2030' }, { total: 149.5, currency: 'USD' }, { id: '3f2b8c1e-9a7d-4c55-8e21-0b6f5d4a3c2b' }, { plan: 'Basic', seats: 3 }, { summary: 'The customer wants a new roof before spring.' },
  { status: 'ok', code: 200 }, { code: 'SAVE20' }, { pin: 'Map pin at the door' }, { keys: ['a', 'b'] }, { monkey: 'Bearer of good news' }, { session: 'Morning' }, { token: true }, { token: '' },
  { access: 'granted' }, { refresh: 'daily' }, { zip: '78701', city: 'Austin' }, { order: { number: '100045', lines: [{ sku: 'ROOF-12', qty: 2 }] } }, { signature: 'Dr. Anna Roe' }, { url: 'https://example.com/orders/100045' },
  { appointment: '2027-01-12T09:00:00Z' }, { score: 0.93, label: 'hot lead' }, { note: 'Call back. Password reset was sent.' }, { data: null }, { items: [] }, { name: 'Basic Smith' }, { key: 'color', value: 'red' }, 'plain text answer', [], { ok: true, count: 0 },
  { nextPageToken: 'CAUQAA12345678', previous_page_token: 'CAUQAA12345679', syncToken: 'CAUQAA12345670' }, { key: 'orders/2027/x.pdf' }, { signature: 'https://example.com/signed/anna.png' },
  { next_page_token: 'CAUQAA12345678', tokensUsed: '12345678', secretary: 'Johnson-Lee' },
];
test('ordinary answers of a business are stored word for word', async () => {
  for (const data of HONEST) {
    const w = world({ answer: { status: 200, data, headers: {} } }), r = await w.run();
    assert.equal(r.ok, true, JSON.stringify([data, r.detail])); assert.deepEqual(w.step().attributes.webhookResponse.data, data);
    assert.equal(r.data.hidden, undefined, JSON.stringify(data));
  }
});

test('the text of a clear secret is not stored, its field stays, and the answer names it', async () => {
  const data = { user: { id: 5, access_token: 'a8Fk29dkQpz71', refresh: '1//0gKx82jfLwQpT5zN7' }, apiKey: 'KEY12345678', headers: [{ key: 'X-Api-Key', value: 'zz99yy88xx77' }], note: 'use Bearer abcdefghijklmnop1234 now', jwt: 'eyJhbGciOiJIUzI1.xyJzdWIiOiIxMjM0.abc', pay: 'sk_live_abcdefgh12345678' };
  const w = world({ answer: { status: 200, data, headers: {} } }), r = await w.run(), kept = w.step().attributes.webhookResponse.data;
  assert.equal(r.ok, true); const text = JSON.stringify([w.doc(), r]);
  for (const secret of ['a8Fk29dkQpz71', '0gKx82jfLwQpT5zN7', 'KEY12345678', 'zz99yy88xx77', 'abcdefghijklmnop1234', 'eyJhbGciOiJIUzI1', 'sk_live_']) assert.ok(!text.includes(secret), secret);
  assert.deepEqual(Object.keys(kept), Object.keys(data)); assert.equal(kept.user.id, 5); assert.equal(kept.user.access_token, HIDDEN); assert.equal(kept.note, `use ${HIDDEN} now`);
  assert.deepEqual(r.data.hidden, ['data.user.access_token', 'data.user.refresh', 'data.apiKey', 'data.headers[0].value', 'data.note', 'data.jwt', 'data.pay']);
  assert.doesNotMatch(JSON.stringify(r.data.note), /redacted>/); assert.match(r.data.note, /named under hidden/);
});
test('a secret inside a text, inside an object, or by the shape that we know', () => {
  const { value, hidden } = hideSecrets({ body: '{"access_token":"a8Fk29dkQpz71","id":5}', token: { value: 'a8Fk29dkQpz71', expires: 3600 }, password: 48151623, ai: 'sk-proj-abcdefghijklmnopqrstuvwx', line: 'key AKIAABCDEFGHIJKLMNOP here', auth: 'see basic dXNlcjpwYXNzd29yZDEyMw==', plan: 'Basic plan for roofers' });
  assert.deepEqual(value, { body: `{"access_token":"${HIDDEN}","id":5}`, token: { value: HIDDEN, expires: 3600 }, password: HIDDEN, ai: HIDDEN, line: `key ${HIDDEN} here`, auth: `see ${HIDDEN}`, plan: 'Basic plan for roofers' });
  assert.deepEqual(hidden, ['data.body.access_token', 'data.token.value', 'data.password', 'data.ai', 'data.line', 'data.auth']);
  const plain = '{ "id": 5,  "note": "ok" }'; assert.equal(hideSecrets(plain).value, plain, 'a text without a secret keeps its own form');
});
test('bl-1624: the key of a Facebook page is hidden under its own name and under every other one', () => {
  const token = `EAA${'Gm0PX4ZCpsBA'.repeat(5)}`, { value, hidden } = hideSecrets({ page_token: 'a8Fk29dkQpz71', pageToken: 'a8Fk29dkQpz71', previous_token: 'a8Fk29dkQpz71', prevToken: 'a8Fk29dkQpz71', page: { note: `use ${token}` }, next_page_token: token, key: 'https://example.com/a.pdf?sig=1', signature: 'https://example.com/a.png?token=abc12345' });
  assert.deepEqual(value, { page_token: HIDDEN, pageToken: HIDDEN, previous_token: HIDDEN, prevToken: HIDDEN, page: { note: `use ${HIDDEN}` }, next_page_token: HIDDEN, key: HIDDEN, signature: HIDDEN }); assert.equal(hidden.length, 8);
});
test('a big answer is quick', () => {
  const rows = Array.from({ length: 3000 }, (_, i) => ({ id: i, name: `Person ${i}`, phone: `ext. ${i}`, note: 'A sentence with some words in it, nothing more.' }));
  const at = Date.now(); assert.deepEqual(hideSecrets(rows).value, rows); assert.ok(Date.now() - at < 1500, `${Date.now() - at} ms`);
});

test('an answer of 400 and more, or without a status, stores nothing and shows what came back', async () => {
  for (const answer of [{ status: 404, data: { message: 'no such order' }, headers: {} }, { data: { message: 'odd' }, headers: {} }]) {
    const w = world({ answer }), r = await w.run();
    assert.equal(r.ok, false); assert.equal(w.calls.some((c) => c.method === 'PUT'), false);
    assert.equal(r.data.sent, true); assert.deepEqual(r.data.data, answer.data); assert.equal(r.data.answer, answer.status ? 'received' : 'unclear'); assert.match(r.detail, /went out/); assert.match(r.remediation, /SENDS the request again/);
  }
});
test('when HighLevel refuses the test itself, the answer does not say that a request went out', async () => {
  const w = world({ on: { send: () => ({ ok: false, status: 422, json: { message: 'bad' } }) } }), r = await w.run();
  assert.equal(r.ok, false); assert.match(r.remediation, /no request went out/); assert.equal(r.data?.sent, undefined);
  const lost = await world({ on: { send: () => ({ ok: false, status: 502, json: {} }) } }).run();
  assert.match(lost.detail, /Nobody knows if the request went out/); assert.equal(lost.data.answer, 'unclear');
  for (const send of [() => { throw new Error('socket hang up'); }, () => ({ ok: false, status: 408, json: {} })]) assert.match((await world({ on: { send } }).run()).detail, /Nobody knows/);
});

// Each fault after the send: the answer says that the request is out, and never "try again" without that word.
const breaks = () => { throw new Error('socket hang up'); };
const AFTER = {
  'the save breaks off': { save: breaks },
  'the last read breaks off': { read: (n) => (n === 4 ? breaks() : null) },
  'the read after the send fails': { read: (n) => (n === 3 ? { ok: false, status: 500, json: {} } : null) },
  'the save is refused': { save: () => ({ ok: false, status: 422, json: { message: 'no' } }) },
  'the save ends without an answer': { save: () => ({ ok: false, status: 504, json: {} }) },
  'the last read fails': { read: (n) => (n === 4 ? { ok: false, status: 500, json: {} } : null) },
  'the save is accepted and not applied': { save: () => ({ ok: true, status: 200, json: {} }) },
  'the step is gone since': { read: (n, doc) => (n === 3 ? { ok: true, status: 200, json: { ...doc, workflowData: { templates: [OTHER] } } } : null) },
  'the save keeps another status': { read: (n, doc) => { if (n !== 4) return null; doc.workflowData.templates[0].attributes.webhookResponse.status = 500; return { ok: true, status: 200, json: doc }; } },
};
for (const [what, on] of Object.entries(AFTER)) test(`${what}: it says that the request went out, and what came back`, async () => {
  const w = world({ on }), r = await w.run();
  assert.equal(r.ok, false); assert.equal(w.sent(), 1); assert.equal(r.data.sent, true); assert.deepEqual(r.data.data, { ok: true });
  assert.match(r.detail, /^The request went out/); assert.match(r.remediation, /SENDS the request again/);
});
test('an older sample with the same words does not count as the new one', async () => {
  const w = world({ on: { save: () => ({ ok: true, status: 200, json: {} }), read: (n, doc) => { doc.workflowData.templates[0].attributes.webhookResponse = { selectedContact: 'c1', isSampleRequested: true, loading: false, status: 200, data: { ok: true }, headers: {} }; return { ok: true, status: 200, json: doc }; } } });
  assert.equal((await w.run()).code, CODES.VERIFY_FAILED);
});
test('the order of the keys does not matter', async () => {
  const w = world({ answer: { status: 200, data: { b: 1, a: { d: 2, c: 3 } }, headers: {} }, on: { read: (n, doc) => { if (n !== 4) return null; doc.workflowData.templates[0].attributes.webhookResponse.data = { a: { c: 3, d: 2 }, b: 1 }; return { ok: true, status: 200, json: doc }; } } });
  assert.equal((await w.run()).ok, true);
});

// Through the net that stands over every write tool (honest-writes.mjs): it must not replace these words by its own.
test('the words after the send reach the agent through the whole server', async () => {
  const { TOOLS } = await import('./helpers/tools.mjs'); const real = TOOLS.find((t) => t.name === 'test_custom_webhook');
  for (const on of [{ save: breaks }, { save: () => ({ ok: false, status: 502, json: {} }) }, { read: (n) => (n === 4 ? breaks() : null) }]) {
    const w = world({ on }), gw = w.gw, go = (more = {}) => real.handler({ ...args, ...more }, { makeGw: () => gw, state: {} });
    const p = await go(), r = await go({ confirm: true, acknowledge: p.data.preview.sendClass.ackToken });
    assert.match(r.detail, /^The request went out/, JSON.stringify(r)); assert.match(r.remediation, /SENDS the request again/);
  }
  const lost = world({ on: { send: breaks } }), p = await real.handler(args, { makeGw: () => lost.gw, state: {} });
  assert.match((await real.handler({ ...args, confirm: true, acknowledge: p.data.preview.sendClass.ackToken }, { makeGw: () => lost.gw, state: {} })).detail, /Nobody knows if the request went out/);
});
