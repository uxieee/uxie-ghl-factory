import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { makeWebhookTestTools } from '../core/webhook-test-tools.mjs';
import { CODES } from '../core/errors.mjs';
import { sendClassFor, ackTokenFor } from '../core/send-class.mjs';

const describe = (_tool, fallback) => fallback;
const schema = (shape) => z.object(shape).passthrough();
const guard = (fn) => fn();
const tools = makeWebhookTestTools({ describe, schema, guard });
const tool = tools.find((t) => t.name === 'test_custom_webhook');

const STEP = { id: 's1', type: 'custom_webhook', name: 'Hook', attributes: { url: 'https://example.com/hook', saveResponse: true, webhookResponse: { isSampleRequested: false, selectedContact: '' } } };
const workflow = (more = {}) => ({ _id: 'wid1', id: 'wid1', name: 'Send', status: 'draft', version: 3, updatedAt: 't1', workflowData: { templates: [STEP] }, ...more });

function mockGw(routes) {
  const calls = [];
  const gw = {
    uid: 'user1',
    async call(method, path, body) {
      calls.push({ method, path, body });
      const hit = routes.find((r) => r.method === method && path.startsWith(r.path));
      if (!hit) throw new Error(`unrouted ${method} ${path}`);
      return typeof hit.respond === 'function' ? hit.respond(path, body, calls) : hit.respond;
    },
  };
  return { gw, calls, deps: { makeGw: () => gw, state: {} } };
}

const args = { locationId: 'LOC', workflowId: 'wid1', stepId: 's1', contactId: 'c1' };

test('without confirm the tool asks first and sends nothing', async () => {
  const { calls, deps } = mockGw([{ method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } }]);
  const out = await tool.handler(args, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.CONFIRM_REQUIRED);
  assert.equal(out.data.preview.sends, true);
  assert.match(out.data.preview.sendClass.consequence, /SENDS/);
  assert.equal(calls.some((c) => c.method === 'POST'), false);
});

test('confirm without the send token sends nothing', async () => {
  const { calls, deps } = mockGw([{ method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } }]);
  const out = await tool.handler({ ...args, confirm: true }, deps);
  assert.equal(out.code, CODES.SEND_CLASS_ACK_REQUIRED);
  assert.equal(calls.some((c) => c.method === 'POST'), false);
});

test('a successful test stores the sample, drops a secret header, and a separate read shows it', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'set-cookie': '<redacted>', 'x-api-key': 'real-secret-key', 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  assert.equal(out.data.isSampleRequested, true);
  assert.equal(out.data.status, 200);
  const put = calls.find((c) => c.method === 'PUT');
  const sample = put.body.workflowData.templates[0].attributes.webhookResponse;
  assert.equal(sample.isSampleRequested, true);
  assert.equal(sample.headers['set-cookie'], undefined);
  assert.equal(sample.headers['content-type'], 'application/json');
  assert.equal(sample.headers['x-api-key'], undefined);
  assert.equal(calls.filter((c) => c.method === 'GET').length >= 3, true);
});

test('a read-back without a sample status is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const bare = structuredClone(stored);
      bare.workflowData.templates[0].attributes.webhookResponse.status = null;
      return { ok: true, status: 200, json: bare };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: {} } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a test answer with no status stores nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { data: { ok: true }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back that still holds an old secret header is not a saved sample', async () => {
  let stored = workflow({ workflowData: { templates: [{ ...STEP, attributes: { ...STEP.attributes, webhookResponse: { isSampleRequested: true, selectedContact: 'c1', status: 200, data: { ok: true }, headers: { 'set-cookie': 'old', 'content-type': 'application/json' } } } }] } });
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: stored.workflowData.templates[0].attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a secret-shaped content-type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Bearer secret-token-value' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a PUT that is accepted and not applied is not a saved sample', async () => {
  const stored = workflow({ workflowData: { templates: [{ ...STEP, attributes: { ...STEP.attributes, webhookResponse: { isSampleRequested: true, loading: false, selectedContact: 'c1', status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } }] } });
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: stored.workflowData.templates[0].attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a stored data object with another key order is still the saved sample', async () => {
  let stored = workflow();
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { b: 2, a: 1 }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => {
      stored = { ...stored, ...body, version: 4, updatedAt: 't2' };
      stored.workflowData.templates[0].attributes.webhookResponse.data = { a: 1, b: 2 };
      return { ok: true, status: 200, json: stored };
    } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
});

test('a Basic content-type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': ' Basic abcdefghijkl' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a version bump that leaves the old matching sample is not a saved sample', async () => {
  const stored = workflow({ workflowData: { templates: [{ ...STEP, attributes: { ...STEP.attributes, webhookResponse: { isSampleRequested: true, loading: false, selectedContact: 'c1', status: 200, data: { old: true }, headers: { 'content-type': 'application/json' } } } }] } });
  const bumped = { ...stored, version: 4, updatedAt: 't2' };
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => { reads += 1; return { ok: true, status: 200, json: reads < 3 ? stored : bumped }; } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: bumped }) },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: stored.workflowData.templates[0].attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a stored webhook body keeps its own traceId', async () => {
  let stored = workflow();
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true, traceId: 'abc' }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => {
      stored = { ...stored, ...body, version: 4, updatedAt: 't2' };
      stored.workflowData.templates[0].attributes.webhookResponse.data = { ok: true };
      return { ok: true, status: 200, json: stored };
    } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a short Bearer content-type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Bearer shorttok' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a JSON secret in content-type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': '{"token":"supersecret"}' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('an object content-type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': { authorization: 'Bearer secret-token-value' } } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a read-back sample with an extra secret header is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.authorization = 'Bearer leftover-secret';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a nested secret key on the stored sample is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.meta = { authorization: 'Bearer leftover-secret' };
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a content-type keeps only the media type', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json; charset=utf-8; auth=supersecretvalue123' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], 'application/json');
});

test('a webhook answer that holds a secret stores nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: '{"token":"supersecret"}', headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a JWT used as a key in the webhook answer stores nothing', async () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyJzdWIiOiIxMjM0NTY3ODkwIn0';
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { [jwt]: true }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back with a JWT key on the stored sample is not a saved sample', async () => {
  const jwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyJzdWIiOiIxMjM0NTY3ODkwIn0';
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse[jwt] = true;
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('Basic credentials that are not at the start of a string store nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'hdr Basic YWJjZGVmZ2hpamts' }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back that still holds Basic credentials in a note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('Basic credentials with no space, a colon, an equals, or a slash store nothing', async () => {
  for (const note of ['hdr BasicYWJjZGVmZ2hpamts', 'hdr Basic:YWJjZGVmZ2hpamts', 'hdr Basic=YWJjZGVmZ2hpamts', 'Basic/YWJjZGVmZ2hpamts']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('Bearer credentials with a slash store nothing', async () => {
  for (const note of ['Bearer/secret-token-value', 'xx Bearer/secret-token-value']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with Basic and no space is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr BasicYWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a Basic content-type media type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Basic/YWJjZGVmZ2hpamts' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a credential-shaped content-type media type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'secret/abc123secret' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('a Bearer content-type media type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Bearer/secret-token-value' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('Basic or Bearer with a separator and a space stores nothing', async () => {
  for (const note of ['hdr Basic: YWJjZGVmZ2hpamts', 'hdr Basic= YWJjZGVmZ2hpamts', 'hdr Basic/ YWJjZGVmZ2hpamts', 'hdr Bearer: secret-token-value', 'hdr Bearer= secret-token-value', 'hdr Bearer/ secret-token-value']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with Basic, a colon and a space is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic: YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('glued Basic or Bearer credentials with a dash, an underscore, or a dot store nothing', async () => {
  for (const note of ['Bearersecret-token-value', 'Basicsecret-token-value', 'Bearersecret_token.value']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a content-type that glues Basic credentials after the media type is not stored', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'text/plainBasicYWJjZGVmZ2hpamts' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
});

test('Basic or Bearer with space before the separator stores nothing', async () => {
  for (const note of ['hdr Basic : YWJjZGVmZ2hpamts', 'hdr Basic = YWJjZGVmZ2hpamts', 'hdr Basic / YWJjZGVmZ2hpamts', 'hdr Bearer : secret-token-value', 'hdr BASIC : YWJjZGVmZ2hpamts', 'hdr Basic\t:\tYWJjZGVmZ2hpamts']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with Basic, space, colon and space is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic : YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a prefixed Bearer credential with a tilde stores nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'hdr Bearer abc~secretvalue99' }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back sibling with a prefixed Bearer tilde credential is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Bearer abc~secretvalue99';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('Basic credentials split by a zero-width space store nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'Basic\u200bYWJjZGVmZ2hpamts' }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back sibling with Basic and a zero-width space is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'Basic\u200bYWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('Basic or Bearer split by other invisible characters stores nothing', async () => {
  for (const note of ['Basic\u2060YWJjZGVmZ2hpamts', 'Basic\u200eYWJjZGVmZ2hpamts', 'Basic\u00adYWJjZGVmZ2hpamts', 'hdr Bearer\u2060abc~secretvalue99']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with Basic and a word joiner is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'Basic\u2060YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('quoted Basic or Bearer credentials store nothing', async () => {
  for (const note of ['hdr Basic "YWJjZGVmZ2hpamts"', 'hdr Bearer "secret-token-value"']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with quoted Basic credentials is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic "YWJjZGVmZ2hpamts"';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a Bearer credential with punctuation in the first eight letters stores nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'hdr Bearer abc!secretvalue99' }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back sibling with a punctuated Bearer credential is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Bearer abc!secretvalue99';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('percent-encoded Basic credentials store nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'hdr Basic%20YWJjZGVmZ2hpamts' }, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('double-quoted Basic or Bearer credentials store nothing', async () => {
  for (const note of ['hdr Basic ""YWJjZGVmZ2hpamts""', 'hdr Bearer ""secret-token-value""']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with double-quoted Basic credentials is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic ""YWJjZGVmZ2hpamts""';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a quote and a space before Basic or Bearer credentials store nothing', async () => {
  for (const note of ['hdr Basic " YWJjZGVmZ2hpamts"', 'hdr Bearer " secret-token-value"']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with a quote and a space before Basic credentials is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic " YWJjZGVmZ2hpamts"';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('HTML-entity separators before Basic or Bearer credentials store nothing', async () => {
  for (const note of ['hdr Basic &nbsp; YWJjZGVmZ2hpamts', 'hdr Basic &#32; YWJjZGVmZ2hpamts', 'hdr Basic &#x20; YWJjZGVmZ2hpamts', 'hdr Bearer &nbsp; secret-token-value']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with an HTML-entity Basic separator is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic &nbsp; YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('percent-decoding that splits a credential still stores nothing', async () => {
  for (const note of ['hdr Bearer abcdefg%20hijklmnop', 'hdr Basic YWJjZGV%20mZ2hpamts']) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with a percent-split Bearer credential is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Bearer abcdefg%20hijklmnop';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('other HTML space, quote, and percent entities store nothing', async () => {
  for (const note of [
    'hdr Basic &ensp; YWJjZGVmZ2hpamts',
    'hdr Basic &emsp; YWJjZGVmZ2hpamts',
    'hdr Bearer &ensp; secret-token-value',
    'hdr BASIC &ensp; YWJjZGVmZ2hpamts',
    'hdr Basic &nbsp YWJjZGVmZ2hpamts',
    'hdr Basic &#32 YWJjZGVmZ2hpamts',
    'hdr Basic &#x20 YWJjZGVmZ2hpamts',
    'hdr Basic &Tab; YWJjZGVmZ2hpamts',
    'hdr Basic &quot; YWJjZGVmZ2hpamts &quot;',
    'hdr Basic &apos; YWJjZGVmZ2hpamts &apos;',
    'hdr Basic &#37;20 YWJjZGVmZ2hpamts',
    'hdr Bearer &#37;20 secret-token-value',
    'hdr Basic ` YWJjZGVmZ2hpamts`',
    'hdr Basic “ YWJjZGVmZ2hpamts”',
    'hdr Basic + YWJjZGVmZ2hpamts',
    'hdr &amp;#66;asic YWJjZGVmZ2hpamts',
    'hdr Basic\u034fYWJjZGVmZ2hpamts',
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with an HTML en-space Basic note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic &ensp; YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('leftover HTML entities, punctuation separators, and nearby secret shapes store nothing', async () => {
  for (const note of [
    'hdr Basic &numsp; YWJjZGVmZ2hpamts',
    'hdr Bearer &zwj; secret-token-value',
    'hdr Basic &zwnj; YWJjZGVmZ2hpamts',
    'hdr Basic &sol; YWJjZGVmZ2hpamts',
    'hdr Basic &colon; YWJjZGVmZ2hpamts',
    'hdr Basic &plus; YWJjZGVmZ2hpamts',
    'hdr Basic &ldquo; YWJjZGVmZ2hpamts &rdquo;',
    'hdr Basic &grave; YWJjZGVmZ2hpamts',
    'hdr Basic, YWJjZGVmZ2hpamts',
    'hdr Basic| YWJjZGVmZ2hpamts',
    'hdr Basic; YWJjZGVmZ2hpamts',
    'hdr Bearer, secret-token-value',
    'passwd=secret-value-99',
    'pwd=secret-value-99',
    'Token secret-token-value',
    'Digest secret-token-value',
    'AKIAIOSFODNN7EXAMPLE',
    'Bearer abcdefg',
    'Basic "ab cd ef gh"',
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note }, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, note);
    assert.equal(calls.some((c) => c.method === 'PUT'), false, note);
  }
});

test('a read-back sibling with a leftover HTML entity Basic note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic &numsp; YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('dot, hyphen, underscore, tilde, realm, header pairs, and nearby tokens store nothing', async () => {
  for (const data of [
    { note: 'Basic. YWJjZGVmZ2hpamts' },
    { note: 'Basic- YWJjZGVmZ2hpamts' },
    { note: 'Basic_ YWJjZGVmZ2hpamts' },
    { note: 'Basic~ YWJjZGVmZ2hpamts' },
    { note: 'Bearer- secret-token-value' },
    { note: 'Basic realm="YWJjZGVmZ2hpamts"' },
    { note: 'WWW-Authenticate: Basic realm="YWJjZGVmZ2hpamts"' },
    { name: 'X-Api-Key', value: 'secret-value-99' },
    { name: 'Cookie', value: 'session=secret-value-99' },
    { note: 'used pit-00000000-bbbb-cccc-dddd-eeeeeeeeeeee' },
    { note: 'used sk_live_51JexampleSecretValue99' },
    { note: '-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----' },
    { note: 'passwd secret-value-99' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a dotted Basic note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'hdr Basic. YWJjZGVmZ2hpamts';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('capital header pairs, nearby tokens, spaced Basic, and look-alike letters store nothing', async () => {
  for (const data of [
    { Name: 'X-Api-Key', Value: 'secret-value-99' },
    { Name: 'Cookie', Value: 'session=secret-value-99' },
    { header: 'X-Api-Key', value: 'secret-value-99' },
    { headerName: 'X-Api-Key', headerValue: 'secret-value-99' },
    { n: 'X-Api-Key', v: 'secret-value-99' },
    { note: 'used ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    { note: 'used AIzaSyA-exampleGoogleApiKeyValue99' },
    { note: 'used rk_test_51JexampleSecretValue99' },
    { note: 'used xoxb-1234567890-secret' },
    { note: 'used pk_test_51JexampleSecretValue99' },
    { note: 'used whsec_51JexampleSecretValue99' },
    { note: 'used sk-proj-51JexampleSecretValue99' },
    { note: 'used ASIAABCDEFGHIJKLMNOP' },
    { note: 'api key secret-value-99' },
    { note: 'Basic ab cd ef gh ij kl' },
    { note: 'Βasic YWJjZGVmZ2hpamts' },
    { note: 'Bаsic YWJjZGVmZ2hpamts' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a capital Name header pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.Name = 'X-Api-Key';
      extra.workflowData.templates[0].attributes.webhookResponse.Value = 'secret-value-99';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('other header pairs, longer spaced Basic, more look-alikes, and more nearby tokens store nothing', async () => {
  for (const data of [
    { k: 'X-Api-Key', v: 'abc123XYZ987654321' },
    { keyName: 'X-Api-Key', keyValue: 'abc123XYZ987654321' },
    { header: 'X-Api-Key', val: 'abc123XYZ987654321' },
    { name: 'X-Api-Key', val: 'abc123XYZ987654321' },
    { Header: 'Authorization', Val: 'abc123XYZ987654321' },
    { headerName: 'X-Api-Key', headerVal: 'abc123XYZ987654321' },
    { 'header name': 'X-Api-Key', value: 'abc123XYZ987654321' },
    { name: 'Authorizаtion', value: 'abc123XYZ987654321' },
    { name: 'Cookiе', value: 'abc123XYZ987654321' },
    { name: 'X-Api-Kеy', value: 'abc123XYZ987654321' },
    { note: 'Basic abcde fghij klmno pqrst' },
    { note: 'Basic abcdef ghijkl mnopqr' },
    { note: 'Вasic YWJjZGVmZ2hpamts' },
    { note: 'Тоken secret-token-value' },
    { note: 'used github_pat_11AAAAAAA0exampleTokenValue99' },
    { note: 'used sk-ant-api03-exampleSecretValue99' },
    { note: 'used sk-exampleSecretValue99xxxx' },
    { note: 'used xoxe-1234567890-secret' },
    { note: 'used npm_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    { note: 'used SG.exampleSecretValue99.exampleSecretValue99' },
    { note: 'used xapp-1-A123-secret-value' },
    { note: 'api.key secret-value-99' },
    { note: 'private key secret-value-99' },
    { note: 'auth secret-value-99' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a k/v header pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.k = 'X-Api-Key';
      extra.workflowData.templates[0].attributes.webhookResponse.v = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('split pair names, spaced labels, two-group Basic, and more look-alikes store nothing', async () => {
  for (const data of [
    { name: 'Authori\u200bzation', value: 'abc123XYZ987654321' },
    { name: 'Authori\u200czation', value: 'abc123XYZ987654321' },
    { name: 'Authori\u0301zation', value: 'abc123XYZ987654321' },
    { name: 'X API KEY', value: 'abc123XYZ987654321' },
    { name: 'Set Cookie', value: 'abc123XYZ987654321' },
    { name: 'Subscription-Key', value: 'abc123XYZ987654321' },
    { name: 'Ocp-Apim-Subscription-Key', value: 'abc123XYZ987654321' },
    { name: 'X-Functions-Key', value: 'abc123XYZ987654321' },
    { note: 'Токен abc123XYZ987654321' },
    { note: 'токен abc123XYZ987654321' },
    { note: 'Веагег abc123XYZ987654321' },
    { note: 'authorization abc123XYZ987654321' },
    { note: 'cookie abc123XYZ987654321' },
    { note: 'session abc123XYZ987654321' },
    { note: 'passphrase abc123XYZ987654321' },
    { note: 'signing key abc123XYZ987654321' },
    { note: 'Basic abcdef ghijkl' },
    { note: 'Bearer abcdef ghijkl' },
    { note: 'Digest abcdef ghijkl' },
    { note: 'Basic abc-de fgh-ij klm-no' },
    { note: 'used glpat-aaaaaaaaaaaaaaaaaaaa' },
    { note: 'used shpat_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' },
    { note: 'used ya29.a0AfH6SMBexampleTokenValue99' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a split Authorization pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.name = 'Authori\u200bzation';
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('more pair names, dotted Basic, more labels, and a Negotiate type store nothing', async () => {
  for (const data of [
    { name: 'X-Goog-Api-Key', value: 'abc123XYZ987654321' },
    { name: 'hmac', value: 'abc123XYZ987654321' },
    { name: 'X-Hub-Signature', value: 'abc123XYZ987654321' },
    { name: 'passphrase', value: 'abc123XYZ987654321' },
    { name: 'pwd', value: 'abc123XYZ987654321' },
    { name: 'auth', value: 'abc123XYZ987654321' },
    { name: 'sid', value: 'abc123XYZ987654321' },
    { name: 'X-Shopify-Access-Token', value: 'abc123XYZ987654321' },
    { name: 'DD-API-KEY', value: 'abc123XYZ987654321' },
    { name: 'api.key', value: 'abc123XYZ987654321' },
    { name: 'X.Api.Key', value: 'abc123XYZ987654321' },
    { note: 'hmac abc123XYZ987654321' },
    { note: 'signature abc123XYZ987654321' },
    { note: 'credential abc123XYZ987654321' },
    { note: 'access key abc123XYZ987654321' },
    { note: 'access_key abc123XYZ987654321' },
    { note: 'subscription key abc123XYZ987654321' },
    { note: 'functions key abc123XYZ987654321' },
    { note: 'Basic abc.de fgh.ij' },
    { note: 'Basic ab.cd ef.gh' },
    { note: 'Basic abc~de fgh~ij' },
    { note: 'Bearer ab.cd ef.gh' },
    { note: 'Bearer abc~de fgh~ij' },
    { note: 'Digest abc.de fgh.ij' },
    { note: 'Negotiate abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Negotiate/abc123XYZ987654321' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put?.body.workflowData.templates[0].attributes.webhookResponse.headers?.['content-type'], undefined);
  assert.equal(out.ok, true);
});

test('a read-back sibling with an X-Goog-Api-Key pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.name = 'X-Goog-Api-Key';
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('dotted keys, subscription keys, colon pair names, and more schemes store nothing', async () => {
  for (const data of [
    { 'api.key': 'abc123XYZ987654321' },
    { 'X.Api.Key': 'abc123XYZ987654321' },
    { meta: { 'X.Api.Key': 'abc123XYZ987654321' } },
    { headers: { 'api.key': 'abc123XYZ987654321' } },
    { 'api．key': 'abc123XYZ987654321' },
    { 'api..key': 'abc123XYZ987654321' },
    { 'api._key': 'abc123XYZ987654321' },
    { 'subscription-key': 'abc123XYZ987654321' },
    { 'Subscription-Key': 'abc123XYZ987654321' },
    { 'functions-key': 'abc123XYZ987654321' },
    { 'X-Functions-Key': 'abc123XYZ987654321' },
    { 'Ocp-Apim-Subscription-Key': 'abc123XYZ987654321' },
    { name: 'X-Api-Key:', value: 'abc123XYZ987654321' },
    { name: 'Authorization:', value: 'abc123XYZ987654321' },
    { name: 'hmac=', value: 'abc123XYZ987654321' },
    { name: 'api.key:', value: 'abc123XYZ987654321' },
    { name: 'Custom-Webhook-Response-Header-X-Goog-Api-Key-Name', value: 'abc123XYZ987654321' },
    { note: 'sid abc123XYZ987654321' },
    { note: 'sid=abc123XYZ987654321' },
    { note: 'jwt abc123XYZ987654321' },
    { note: 'Basic abc!de fgh!ij' },
    { note: 'NTLM abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a dotted api.key field is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse['api.key'] = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('punctuated pair names, more key names, punctuated Basic, and Kerberos store nothing', async () => {
  for (const data of [
    { name: 'sid;', value: 'abc123XYZ987654321' },
    { name: 'jwt;', value: 'abc123XYZ987654321' },
    { name: 'auth;', value: 'abc123XYZ987654321' },
    { name: 'pwd;', value: 'abc123XYZ987654321' },
    { name: 'session;', value: 'abc123XYZ987654321' },
    { name: 'key;', value: 'abc123XYZ987654321' },
    { name: 'sid/', value: 'abc123XYZ987654321' },
    { name: 'sid,', value: 'abc123XYZ987654321' },
    { name: ':sid', value: 'abc123XYZ987654321' },
    { 'sid;': 'abc123XYZ987654321' },
    { 'jwt;': 'abc123XYZ987654321' },
    { 'X-Azure-Key': 'abc123XYZ987654321' },
    { 'X-Master-Key': 'abc123XYZ987654321' },
    { app_key: 'abc123XYZ987654321' },
    { consumer_key: 'abc123XYZ987654321' },
    { license_key: 'abc123XYZ987654321' },
    { encryption_key: 'abc123XYZ987654321' },
    { webhook_key: 'abc123XYZ987654321' },
    { shared_key: 'abc123XYZ987654321' },
    { name: 'api-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx-key', value: 'abc123XYZ987654321' },
    { note: 'Basic abc@de fgh@ij' },
    { note: 'Basic abc#de fgh#ij' },
    { note: 'Basic abc$de fgh$ij' },
    { note: 'Basic abc*de fgh*ij' },
    { note: 'NTLM abc@de fgh@ij' },
    { note: 'Negotiate abc@de fgh@ij' },
    { note: 'Kerberos abc123XYZ987654321' },
    { note: 'Hawk abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'Kerberos/abc123XYZ987654321' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put?.body.workflowData.templates[0].attributes.webhookResponse.headers?.['content-type'], undefined);
  assert.equal(out.ok, true);
});

test('a read-back sibling with a sid; pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.name = 'sid;';
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('inner punctuation, punctuated labels, session cookies, and csrf store nothing', async () => {
  for (const data of [
    { name: 'si;d', value: 'abc123XYZ987654321' },
    { name: 'si,d', value: 'abc123XYZ987654321' },
    { name: 'si/d', value: 'abc123XYZ987654321' },
    { name: 'si:d', value: 'abc123XYZ987654321' },
    { name: 'jw;t', value: 'abc123XYZ987654321' },
    { name: 'author;ization', value: 'abc123XYZ987654321' },
    { name: 'sess;ion', value: 'abc123XYZ987654321' },
    { 'si;d': 'abc123XYZ987654321' },
    { note: 'sid; abc123XYZ987654321' },
    { note: 'sid, abc123XYZ987654321' },
    { note: 'sid/ abc123XYZ987654321' },
    { note: 'jwt; abc123XYZ987654321' },
    { note: 'auth; abc123XYZ987654321' },
    { note: 'pwd; abc123XYZ987654321' },
    { note: 'session; abc123XYZ987654321' },
    { note: 'key; abc123XYZ987654321' },
    { JSESSIONID: 'abc123XYZ987654321' },
    { PHPSESSID: 'abc123XYZ987654321' },
    { 'connect.sid': 'abc123XYZ987654321' },
    { csrf: 'abc123XYZ987654321' },
    { xsrf: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a si;d pair is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.name = 'si;d';
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('inner-punctuated labels, more session cookies, hawk keys, pass, and sig store nothing', async () => {
  for (const data of [
    { note: 'si;d abc123XYZ987654321' },
    { note: 'jw;t abc123XYZ987654321' },
    { note: 'sess;ion abc123XYZ987654321' },
    { note: 'si.d=abc123XYZ987654321' },
    { note: 's.i.d=abc123XYZ987654321' },
    { laravel_session: 'abc123XYZ987654321' },
    { ci_session: 'abc123XYZ987654321' },
    { name: 'laravel_session', value: 'abc123XYZ987654321' },
    { note: 'laravel_session=abc123XYZ987654321' },
    { _gh_sess: 'abc123XYZ987654321' },
    { 'rack.session': 'abc123XYZ987654321' },
    { hawk: 'abc123XYZ987654321' },
    { name: 'hawk', value: 'abc123XYZ987654321' },
    { note: 'pass abc123XYZ987654321' },
    { note: 'sig abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a si;d note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'si;d abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('sess notes, gh_sess notes, oauth, CFID, and wordpress cookies store nothing', async () => {
  for (const data of [
    { note: '_gh_sess=abc123XYZ987654321' },
    { note: '_gh_sess abc123XYZ987654321' },
    { note: '_gh_sess:abc123XYZ987654321' },
    { note: '_gh;sess=abc123XYZ987654321' },
    { note: '_gh.sess=abc123XYZ987654321' },
    { note: 'gh_sess=abc123XYZ987654321' },
    { note: '_gh_sess&#61;abc123XYZ987654321' },
    { note: '_gh_sess%3Dabc123XYZ987654321' },
    { note: 'sess=abc123XYZ987654321' },
    { note: 'SESS abc123XYZ987654321' },
    { note: 'se;ss=abc123XYZ987654321' },
    { oauth: 'abc123XYZ987654321' },
    { name: 'oauth', value: 'abc123XYZ987654321' },
    { CFID: 'abc123XYZ987654321' },
    { name: 'CFID', value: 'abc123XYZ987654321' },
    { wordpress_logged_in: 'abc123XYZ987654321' },
    { name: 'wordpress_logged_in', value: 'abc123XYZ987654321' },
    { note: 'wordpress_logged_in=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a _gh_sess note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = '_gh_sess=abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a list that holds a secret name beside its value stores nothing', async () => {
  for (const data of [
    ['oauth', 'abc123XYZ987654321'],
    ['CFID', 'abc123XYZ987654321'],
    ['wordpress_logged_in', 'abc123XYZ987654321'],
    ['_gh_sess', 'abc123XYZ987654321'],
    ['gh_sess', 'abc123XYZ987654321'],
    ['sess', 'abc123XYZ987654321'],
    ['session', 'abc123XYZ987654321'],
    ['sid', 'abc123XYZ987654321'],
    ['jwt', 'abc123XYZ987654321'],
    ['cookie', 'abc123XYZ987654321'],
    ['api_key', 'abc123XYZ987654321'],
    ['X-Azure-Key', 'abc123XYZ987654321'],
    ['Basic', 'abc123XYZ987654321'],
    ['Bearer', 'abc123XYZ987654321'],
    ['token', 'abc123XYZ987654321'],
    ['password', 'abc123XYZ987654321'],
    ['secret', 'abc123XYZ987654321'],
    { items: ['oauth', 'abc123XYZ987654321'] },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a list of oauth and a value is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.pair = ['oauth', 'abc123XYZ987654321'];
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('otp, totp, and SAML answers store nothing', async () => {
  for (const data of [
    { otp: 'abc123XYZ987654321' },
    { totp: 'abc123XYZ987654321' },
    { SAMLResponse: 'abc123XYZ987654321' },
    { name: 'otp', value: 'abc123XYZ987654321' },
    { name: 'SAMLResponse', value: 'abc123XYZ987654321' },
    ['otp', 'abc123XYZ987654321'],
    ['SAMLResponse', 'abc123XYZ987654321'],
    { note: 'otp=abc123XYZ987654321' },
    { note: 'SAMLResponse=abc123XYZ987654321' },
    { note: 'totp abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with an otp leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.otp = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('nearby one-time codes and a Hawk subtype store nothing', async () => {
  for (const data of [
    { '2fa': 'abc123XYZ987654321' },
    { verification_code: 'abc123XYZ987654321' },
    { sms_code: 'abc123XYZ987654321' },
    { backup_codes: 'abc123XYZ987654321' },
    { security_code: 'abc123XYZ987654321' },
    { access_code: 'abc123XYZ987654321' },
    { login_code: 'abc123XYZ987654321' },
    { authCode: 'abc123XYZ987654321' },
    { name: 'sms_code', value: 'abc123XYZ987654321' },
    { note: '2fa=abc123XYZ987654321' },
    { note: 'verification_code=abc123XYZ987654321' },
    { note: 'authCode=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  for (const type of ['application/hawk', 'application/negotiate']) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': type } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined, type);
    assert.equal(out.ok, true, type);
  }
});

test('a read-back sibling with a 2fa leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse['2fa'] = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('recovery codes and prefixed auth media types store nothing', async () => {
  for (const data of [
    { recovery_code: 'abc123XYZ987654321' },
    { recoveryCode: 'abc123XYZ987654321' },
    { recovery_codes: 'abc123XYZ987654321' },
    { email_code: 'abc123XYZ987654321' },
    { confirmation_code: 'abc123XYZ987654321' },
    { one_time_code: 'abc123XYZ987654321' },
    { name: 'recovery_code', value: 'abc123XYZ987654321' },
    ['email_code', 'abc123XYZ987654321'],
    { note: 'recovery_code=abc123XYZ987654321' },
    { note: 'one_time_code=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  for (const type of ['Negotiate/json', 'ntlm/json', 'kerberos/json', 'application/negotiate.', 'application/x-negotiate', 'application/vnd.negotiate', 'application/x-hawk', 'application/vnd.hawk']) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': type } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined, type);
    assert.equal(out.ok, true, type);
  }
});

test('a read-back sibling with a recovery_code leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.recovery_code = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('confirm, reset, and activation codes and SPNEGO media types store nothing', async () => {
  for (const data of [
    { confirm_code: 'abc123XYZ987654321' },
    { confirmCode: 'abc123XYZ987654321' },
    { confirm_codes: 'abc123XYZ987654321' },
    { 'confirm-code': 'abc123XYZ987654321' },
    { name: 'confirm_code', value: 'abc123XYZ987654321' },
    ['confirm_code', 'abc123XYZ987654321'],
    { note: 'conf;irm_code=abc123XYZ987654321' },
    { reset_code: 'abc123XYZ987654321' },
    { resetCode: 'abc123XYZ987654321' },
    { activation_code: 'abc123XYZ987654321' },
    { note: 'reset_code=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { status_code: 200, ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true);
  }
  for (const type of ['spnego/json', 'application/spnego', 'application/x-spnego']) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': type } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined, type);
    assert.equal(out.ok, true, type);
  }
});

test('a read-back sibling with a confirm_code leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.confirm_code = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('verify, validation, and unlock code notes store nothing', async () => {
  for (const data of [
    { note: 'verify_code=abc123XYZ987654321' },
    { note: 'verifyCode=abc123XYZ987654321' },
    { note: 'VERIFY_CODE=abc123XYZ987654321' },
    { note: 'ver;ify_code=abc123XYZ987654321' },
    { note: 'verify_code&#61;abc123XYZ987654321' },
    { note: 'verify_code%3Dabc123XYZ987654321' },
    { note: 'verify_code abc123XYZ987654321' },
    'verify_code=abc123XYZ987654321',
    { note: 'validation_code=abc123XYZ987654321' },
    { note: 'validate_code=abc123XYZ987654321' },
    { note: 'unlock_code=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { note: 'status_code=200' }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true);
  }
});

test('a read-back sibling with a verify_code note is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.note = 'verify_code=abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a code name with a following suffix stores nothing', async () => {
  for (const data of [
    { verify_code_value: 'abc123XYZ987654321' },
    { verifyCodeValue: 'abc123XYZ987654321' },
    { verify_code_hash: 'abc123XYZ987654321' },
    { verify_code_id: 'abc123XYZ987654321' },
    { verify_code2: 'abc123XYZ987654321' },
    { validation_code_value: 'abc123XYZ987654321' },
    { validate_code_value: 'abc123XYZ987654321' },
    { unlock_code_value: 'abc123XYZ987654321' },
    { name: 'verify_code_value', value: 'abc123XYZ987654321' },
    ['verify_code_value', 'abc123XYZ987654321'],
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a verify_code_value leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.verify_code_value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a short code name with a long value stores nothing', async () => {
  for (const data of [
    { code: 'abc123XYZ987654321' },
    { codes: 'abc123XYZ987654321' },
    { vcode: 'abc123XYZ987654321' },
    { v_code: 'abc123XYZ987654321' },
    { scode: 'abc123XYZ987654321' },
    { acode: 'abc123XYZ987654321' },
    { mcode: 'abc123XYZ987654321' },
    { name: 'code', value: 'abc123XYZ987654321' },
    ['code', 'abc123XYZ987654321'],
    { note: 'code=abc123XYZ987654321' },
    { note: 'v_code=abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { code: 200 }, headers: { 'content-type': 'code/abc123XYZ987654321' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    const put = calls.find((c) => c.method === 'PUT');
    assert.equal(put.body.workflowData.templates[0].attributes.webhookResponse.headers['content-type'], undefined);
    assert.equal(out.ok, true);
  }
});

test('a read-back sibling with a short code leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.code = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('short code suffixes, nested code values, and long numeric codes store nothing', async () => {
  for (const data of [
    { code: ['abc123XYZ987654321'] },
    { codes: ['abc123XYZ987654321'] },
    { vcode: ['abc123XYZ987654321'] },
    { code: { value: 'abc123XYZ987654321' } },
    { code: { nested: 'abc123XYZ987654321' } },
    { code_value: 'abc123XYZ987654321' },
    { codeValue: 'abc123XYZ987654321' },
    { codes_value: 'abc123XYZ987654321' },
    { vcode_value: 'abc123XYZ987654321' },
    { v_code_value: 'abc123XYZ987654321' },
    { scode_hash: 'abc123XYZ987654321' },
    { code2: 'abc123XYZ987654321' },
    { name: 'code_value', value: 'abc123XYZ987654321' },
    ['code_value', 'abc123XYZ987654321'],
    { note: 'code_value=abc123XYZ987654321' },
    { note: 'co;de=abc123XYZ987654321' },
    { note: 'code is abc123XYZ987654321' },
    { code: 123456789 },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a code_value leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.code_value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a short code key that hides the value in an object key or split pieces stores nothing', async () => {
  for (const data of [
    { code: { abc123XYZ987654321: true } },
    { codes: { abc123XYZ987654321: 'used' } },
    { vcode: { abc123XYZ987654321: false } },
    { code: [{ abc123XYZ987654321: true }] },
    { code: { nested: { abc123XYZ987654321: 1 } } },
    { code: ['a','b','c','1','2','3','X','Y','Z','9','8','7','6','5','4','3','2','1'] },
    { codes: ['abc','123','XYZ','987','654','321'] },
    { vcode: ['abc123','XYZ987','654321'] },
    { code: { 0: 'a', 1: 'b', 2: 'c', 3: '1', 4: '2', 5: '3', 6: 'X', 7: 'Y', 8: 'Z', 9: '9', 10: '8', 11: '7', 12: '6', 13: '5', 14: '4', 15: '3', 16: '2', 17: '1' } },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a code object key leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.code = { abc123XYZ987654321: true };
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a short code key that splits the value across short keys or nested pieces stores nothing', async () => {
  for (const data of [
    { code: { abc123: true, XYZ987: true, 654321: true } },
    { codes: { a: true, b: true, c: true, 1: true, 2: true, 3: true, X: true, Y: true, Z: true } },
    { vcode: { abc123: 'used', XYZ987: 'used', 654321: 'used' } },
    { code: [{ abc123: true }, { XYZ987: true }, { 654321: true }] },
    { code: [['abc','123'],['XYZ','987'],['654','321']] },
    { code: [['a'],['b'],['c'],['1'],['2'],['3'],['X'],['Y'],['Z'],['9'],['8'],['7'],['6'],['5'],['4'],['3'],['2'],['1']] },
    { code: { a: { v: 'abc123' }, b: { v: 'XYZ987' }, c: { v: '654321' } } },
    { code: [{ v: 'abc123' }, { v: 'XYZ987' }, { v: '654321' }] },
    { code: { 0: { ch: 'a' }, 1: { ch: 'b' }, 2: { ch: 'c' }, 3: { ch: '1' }, 4: { ch: '2' }, 5: { ch: '3' }, 6: { ch: 'X' }, 7: { ch: 'Y' }, 8: { ch: 'Z' }, 9: { ch: '9' }, 10: { ch: '8' }, 11: { ch: '7' }, 12: { ch: '6' }, 13: { ch: '5' }, 14: { ch: '4' }, 15: { ch: '3' }, 16: { ch: '2' }, 17: { ch: '1' } } },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a split short-key leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.code = { abc123: true, XYZ987: true, 654321: true };
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a sample with a short status number still stores', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { code: 200, status_code: 200, ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  assert.equal(calls.some((c) => c.method === 'PUT'), true);
});

test('a short code name split across list pieces stores nothing', async () => {
  for (const data of [
    ['c','o','d','e','abc123XYZ987654321'],
    ['co','de','abc123XYZ987654321'],
    ['cod','e','abc123XYZ987654321'],
    ['c','o','d','e','s','abc123XYZ987654321'],
    { name: ['code'], value: 'abc123XYZ987654321' },
    { name: ['c','ode'], value: 'abc123XYZ987654321' },
    { Name: ['C','ODE'], Value: 'abc123XYZ987654321' },
    { name: { 0: 'c', 1: 'ode' }, value: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a split code-name leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.parts = ['c','o','d','e','abc123XYZ987654321'];
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('an ordinary status word under a short code name still stores', async () => {
  let stored = workflow();
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { code: 'SUCCESS', wrap: { message: 'ok' }, inner: { code: { message: 'ok' } } }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  assert.equal(calls.some((c) => c.method === 'PUT'), true);
});

test('a reverse or object-spelled short code name stores nothing', async () => {
  for (const data of [
    ['abc123XYZ987654321','c','o','d','e'],
    ['abc123XYZ987654321','co','de'],
    ['abc123XYZ987654321','c','o','d','e','s'],
    { c: true, o: true, d: true, e: true, value: 'abc123XYZ987654321' },
    { 0: 'c', 1: 'o', 2: 'd', 3: 'e', 4: 'abc123XYZ987654321' },
    { 0: 'co', 1: 'de', 2: 'abc123XYZ987654321' },
    { a: 'c', b: 'o', c: 'd', d: 'e', payload: 'abc123XYZ987654321' },
    { n1: 'c', n2: 'ode', value: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back sibling with a reverse split code-name leftover is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.parts = ['abc123XYZ987654321','c','o','d','e'];
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('nearby split secret names and reverse object keys store nothing', async () => {
  for (const data of [
    { c: 1, o: 1, d: 1, e: 1, value: 'abc123XYZ987654321' },
    { c: 0, o: 0, d: 0, e: 0, value: 'abc123XYZ987654321' },
    { c: [], o: [], d: [], e: [], value: 'abc123XYZ987654321' },
    { c: {}, o: {}, d: {}, e: {}, value: 'abc123XYZ987654321' },
    { c: 'x', o: 'x', d: 'x', e: 'x', value: 'abc123XYZ987654321' },
    { value: 'abc123XYZ987654321', e: true, d: true, o: true, c: true },
    { o: true, c: true, e: true, d: true, value: 'abc123XYZ987654321' },
    { Name: ['Author', 'ization'], Value: 'abc123XYZ987654321' },
    { name: ['Authori', 'zation'], value: 'abc123XYZ987654321' },
    ['v','e','r','i','f','y','c','o','d','e','abc123XYZ987654321'],
    { p1: 'abc123', a: 'c', p2: 'XYZ987', b: 'o', p3: '654321', c: 'd', d: 'e' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of reverse object keys is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.e = true;
      extra.workflowData.templates[0].attributes.webhookResponse.d = true;
      extra.workflowData.templates[0].attributes.webhookResponse.o = true;
      extra.workflowData.templates[0].attributes.webhookResponse.c = true;
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a nested split secret name stores nothing', async () => {
  for (const data of [
    { c: true, o: true, d: true, e: true, nest: { payload: 'abc123XYZ987654321' } },
    { parts: { c: true, o: true, d: true, e: true }, value: 'abc123XYZ987654321' },
    { left: { c: true, o: true }, right: { d: true, e: true }, value: 'abc123XYZ987654321' },
    { Author: true, ization: true, nest: { value: 'abc123XYZ987654321' } },
    { t: true, o: true, k: true, e: true, n: true, wrap: { v: 'abc123XYZ987654321' } },
    { p1: { v: 'abc123' }, a: 'c', p2: 'XYZ987', b: 'o', p3: '654321', c: 'd', d: 'e' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a nested split name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.parts = { c: true, o: true, d: true, e: true };
      extra.workflowData.templates[0].attributes.webhookResponse.value = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('an ordinary code sample with a sibling long id still stores', async () => {
  for (const data of [
    { code: 'SUCCESS', requestId: 'abc123XYZ987654321' },
    { code: 200, requestId: 'abc123XYZ987654321' },
    { code: { message: 'ok' }, requestId: 'abc123XYZ987654321' },
    { code: 200, status_code: 200, ok: true, requestId: 'abc123XYZ987654321' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a nested split secret name still stores nothing when an ordinary code key is present', async () => {
  for (const data of [
    { code: 'SUCCESS', c: true, o: true, d: true, e: true, nest: { payload: 'abc123XYZ987654321' } },
    { code: 200, parts: { c: true, o: true, d: true, e: true }, value: 'abc123XYZ987654321' },
    { code: { message: 'ok' }, left: { c: true, o: true }, right: { d: true, e: true }, value: 'abc123XYZ987654321' },
    { vcode: 'SUCCESS', c: true, o: true, d: true, e: true, nest: { payload: 'abc123XYZ987654321' } },
    { codes: 'ok', t: true, o: true, k: true, e: true, n: true, wrap: { v: 'abc123XYZ987654321' } },
    { code: 200, Author: true, ization: true, nest: { value: 'abc123XYZ987654321' } },
    { wrap: { code: 200, c: true, o: true, d: true, e: true, payload: 'abc123XYZ987654321' } },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a nested split name with an ordinary code key is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.code = 'SUCCESS';
      extra.workflowData.templates[0].attributes.webhookResponse.c = true;
      extra.workflowData.templates[0].attributes.webhookResponse.o = true;
      extra.workflowData.templates[0].attributes.webhookResponse.d = true;
      extra.workflowData.templates[0].attributes.webhookResponse.e = true;
      extra.workflowData.templates[0].attributes.webhookResponse.nest = { payload: 'abc123XYZ987654321' };
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('an ordinary zip or http code sample with a kept content-type still stores', async () => {
  for (const data of [
    { zip_code: '90210' },
    { http_code: 200 },
    { area_code: '415' },
    { sku_code: 'AB' },
    { zip_code: 90210 },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a reverse chunked secret name, a headers split, or a slash-shaped split still stores nothing', async () => {
  for (const data of [
    { de: true, co: true, payload: 'abc123XYZ987654321' },
    { n1: 'de', n2: 'co', value: 'abc123XYZ987654321' },
    { e: true, cod: true, payload: 'abc123XYZ987654321' },
    { ode: true, c: true, payload: 'abc123XYZ987654321' },
    { ken: true, to: true, payload: 'abc123XYZ987654321' },
    { ization: true, Author: true, payload: 'abc123XYZ987654321' },
    { headers: { c: true, o: true, d: true, e: true }, payload: 'abc123XYZ987654321' },
    { Headers: { Author: true, ization: true }, payload: 'abc123XYZ987654321' },
    { c: true, o: true, d: true, e: true, payload: 'abc123X/YZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a reverse chunked secret name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.de = true;
      extra.workflowData.templates[0].attributes.webhookResponse.co = true;
      extra.workflowData.templates[0].attributes.webhookResponse.payload = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('a digit-stuffed split name or a boolean code fragment stores nothing', async () => {
  for (const data of [
    { c1: true, o: true, d: true, e: true, payload: 'abc123XYZ987654321' },
    { c2: true, o: true, d: true, e: true, payload: 'abc123XYZ987654321' },
    { c0de: true, payload: 'abc123XYZ987654321' },
    { de1: true, co: true, payload: 'abc123XYZ987654321' },
    { tok1: true, en: true, payload: 'abc123XYZ987654321' },
    { t0: true, ken: true, payload: 'abc123XYZ987654321' },
    { v: true, code: true, payload: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a digit-stuffed split name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.c1 = true;
      extra.workflowData.templates[0].attributes.webhookResponse.o = true;
      extra.workflowData.templates[0].attributes.webhookResponse.d = true;
      extra.workflowData.templates[0].attributes.webhookResponse.e = true;
      extra.workflowData.templates[0].attributes.webhookResponse.payload = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, CODES.VERIFY_FAILED);
});

test('an ordinary decoded, barcode, encode, unicode, note, or traceId sample still stores', async () => {
  for (const data of [
    { decoded: true },
    { barcode: '12345' },
    { encode: 'utf8' },
    { unicode: 'ok' },
    { note: 'the code is ready' },
    { note: 'decoded successfully now' },
    { message: 'payload encoded' },
    { ok: true, traceId: 'abc123XYZ987654321' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a failed test stores nothing', async () => {
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 500, data: {}, headers: {} } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('leet names, stuffed names, and a credential used as a key store nothing', async () => {
  for (const data of [
    { c0d3: true, payload: 'abc123XYZ987654321' },
    { cod3: true, payload: 'abc123XYZ987654321' },
    { tok3n: true, payload: 'abc123XYZ987654321' },
    { t0k3n: true, payload: 'abc123XYZ987654321' },
    { to: true, k3n: true, payload: 'abc123XYZ987654321' },
    { c0d3: 'abc123XYZ987654321' },
    { passw0rd: 'abc123XYZ987654321' },
    { s3cret: 'abc123XYZ987654321' },
    { tok3n: 'abc123XYZ987654321' },
    { cook1e: true, payload: 'abc123XYZ987654321' },
    { sess1on: true, payload: 'abc123XYZ987654321' },
    { api: true, k3y: true, payload: 'abc123XYZ987654321' },
    { note: 'c0de=abc123XYZ987654321' },
    { note: 'the c0de is abc123XYZ987654321' },
    { note: 't0ken=abc123XYZ987654321' },
    { cXode: true, payload: 'abc123XYZ987654321' },
    { cXoXdXe: true, payload: 'abc123XYZ987654321' },
    { xxc0de: true, payload: 'abc123XYZ987654321' },
    { abc123XYZ987654321: true },
    { c0de: true, abc123XYZ987654321: true },
    { o: true, t: true, p: true, payload: 'abc123XYZ987654321' },
    { 2: true, f: true, a: true, payload: 'abc123XYZ987654321' },
    { code: 'abcdefghij' },
    { c0de: true, payload: 'abcdefghij' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a leet secret name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.c0d3 = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('four extra letters in a secret name, or a mixed-case key, store nothing', async () => {
  for (const data of [
    { cXXXXode: 'abc123XYZ987654321' },
    { cxxxxode: 'abc123XYZ987654321' },
    { cXXXXode: true, payload: 'abc123XYZ987654321' },
    { cXoXdXeX: true, payload: 'abc123XYZ987654321' },
    { tXXXXoken: 'abc123XYZ987654321' },
    { sXXXXecret: 'abc123XYZ987654321' },
    { cXXXXookie: 'abc123XYZ987654321' },
    { pXXXXassword: 'abc123XYZ987654321' },
    { oXXXXtp: true, payload: 'abc123XYZ987654321' },
    { note: 'cXXXXode=abc123XYZ987654321' },
    { note: 'tXXXXoken=abc123XYZ987654321' },
    { aBcDeFgHiJ: true },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of four extra letters in a secret name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cXXXXode = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('mixed extra letters in a secret name, or an alternating mixed-case key, store nothing', async () => {
  for (const data of [
    { cabcdode: 'abc123XYZ987654321' },
    { tabcdoken: 'abc123XYZ987654321' },
    { sabcdcret: 'abc123XYZ987654321' },
    { cabcdokie: 'abc123XYZ987654321' },
    { cookabcdie: 'abc123XYZ987654321' },
    { cabcdeode: 'abc123XYZ987654321' },
    { oabcdtp: true, payload: 'abc123XYZ987654321' },
    { note: 'cabcdode=abc123XYZ987654321' },
    { note: 'cXYZWode=abc123XYZ987654321' },
    { nest: { cabcdode: 'abc123XYZ987654321' } },
    ['cabcdode', 'abc123XYZ987654321'],
    { cXX: true, XXode: true, payload: 'abc123XYZ987654321' },
    { aBcDeFgHi: true },
    { aBcDeFgHiJk: true },
    { AbCdEfGhIj: true },
    { QwErTyUiOp: true },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of mixed extra letters in a secret name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cabcdode = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('seven mixed extra letters, stuffed hawk names, or alternating values store nothing', async () => {
  for (const data of [
    { cabcdefgode: 'abc123XYZ987654321' },
    { sxxxxxxxecret: 'abc123XYZ987654321' },
    { tabcdefgoken: 'abc123XYZ987654321' },
    { pabcdefgassword: 'abc123XYZ987654321' },
    { cabcdefgookie: 'abc123XYZ987654321' },
    { sabcdefgession: 'abc123XYZ987654321' },
    { note: 'cabcdefgode=abc123XYZ987654321' },
    { nest: { cabcdefgode: 'abc123XYZ987654321' } },
    ['cabcdefgode', 'abc123XYZ987654321'],
    { name: 'cabcdefgode', value: 'abc123XYZ987654321' },
    { cabcdefgode: true, payload: 'abc123XYZ987654321' },
    { habcdawk: 'abc123XYZ987654321' },
    { jabcdwt: 'abc123XYZ987654321' },
    { hoabcdtp: 'abc123XYZ987654321' },
    { sabcdess: 'abc123XYZ987654321' },
    { axxxxuthorization: 'abc123XYZ987654321' },
    { name: 'aBcDeFgHi', value: 'abc123XYZ987654321' },
    { Name: 'aBcDeFgHi', Value: 'abc123XYZ987654321' },
    { items: ['aBcDeFgHi'] },
    ['aBcDeFgHi', 'abc123XYZ987654321'],
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of seven mixed extra letters is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cabcdefgode = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('seventeen mixed extra letters, stuffed oauth names, or otp with five extras store nothing', async () => {
  for (const data of [
    { cxxxxxxxxxxxxxxxxxode: 'abc123XYZ987654321' },
    { coaaaaaaaaaaaaaaaaade: 'abc123XYZ987654321' },
    { txxxxxxxxxxxxxxxxxoken: 'abc123XYZ987654321' },
    { sxxxxxxxxxxxxxxxxxecret: 'abc123XYZ987654321' },
    { note: 'cxxxxxxxxxxxxxxxxxode=abc123XYZ987654321' },
    { nest: { cxxxxxxxxxxxxxxxxxode: 'abc123XYZ987654321' } },
    ['cxxxxxxxxxxxxxxxxxode', 'abc123XYZ987654321'],
    { name: 'cxxxxxxxxxxxxxxxxxode', value: 'abc123XYZ987654321' },
    { cxxxxxxxxxxxxxxxxxode: true, payload: 'abc123XYZ987654321' },
    { haxxxxxxxxxxxxxxxxxwk: 'abc123XYZ987654321' },
    { oxxxxxxauth: 'abc123XYZ987654321' },
    { cxxxxxxfidxx: 'abc123XYZ987654321' },
    { hxxxxxxmacxx: 'abc123XYZ987654321' },
    { otxxxxxxp: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of seventeen mixed extra letters is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cxxxxxxxxxxxxxxxxxode = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('padded stuffed names, reverse oauth names, or an unwrapped secret answer store nothing', async () => {
  for (const data of [
    { cxxxxxxxxxxxxxxxxxodeaaaaaaaaaa: 'abc123XYZ987654321' },
    { aaaaaaaaaacxxxxxxxxxxxxxxxxxode: 'abc123XYZ987654321' },
    { oxxxxxxauthaaaaa: 'abc123XYZ987654321' },
    { cxxxxxxfidxxaaaaa: 'abc123XYZ987654321' },
    { hxxxxxxmacxxaaaaa: 'abc123XYZ987654321' },
    { haxxxxxxxxxxxxxxxxxwkaaaaaaaaaa: 'abc123XYZ987654321' },
    { otxxxxxxpaaaa: 'abc123XYZ987654321' },
    { successcxxxxxxxxxxxxxxxxxode: 'abc123XYZ987654321' },
    { messageoxxxxxxauth: 'abc123XYZ987654321' },
    { textotxxxxxxp: 'abc123XYZ987654321' },
    { applicationhaxxxxxxxxxxxxxxxxxwk: 'abc123XYZ987654321' },
    { zipcodecxxxxxxxxxxxxxxxxxode: 'abc123XYZ987654321' },
    { statuscodeoxxxxxxauth: 'abc123XYZ987654321' },
    { note: 'cxxxxxxxxxxxxxxxxxodeaaaaaaaaaa=abc123XYZ987654321' },
    { name: 'cxxxxxxxxxxxxxxxxxodeaaaaaaaaaa', value: 'abc123XYZ987654321' },
    ['aaacode', 'abc123XYZ987654321'],
    { note: 'aaacode=abc123XYZ987654321' },
    { pinaaaaa: 'abc123XYZ987654321' },
    { o: true, a: true, u: true, t: true, h: true, payload: 'abc123XYZ987654321' },
    { c: true, f: true, i: true, d: true, payload: 'abc123XYZ987654321' },
    { h: true, m: true, a: true, c: true, payload: 'abc123XYZ987654321' },
    { htuoa: 'abc123XYZ987654321' },
    { difc: 'abc123XYZ987654321' },
    { camh: 'abc123XYZ987654321' },
    { kwah: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, token: 'abc123XYZ987654321', ok: true } } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(calls.some((c) => c.method === 'PUT'), false);
});

test('a read-back leftover of a padded stuffed secret name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cxxxxxxxxxxxxxxxxxodeaaaaaaaaaa = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('pending samples still store, and padded auth names or sibling secrets store nothing', async () => {
  for (const data of [
    { status: 'pending' },
    { result: 'pending' },
    { message: 'pending' },
    { note: 'pending' },
    { code: 'pending' },
    { ok: true, status: 'pending' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
  for (const json of [
    { status: 200, data: { aaauth: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { authxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { passxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { sigxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { keyxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { sidxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { basicxyz: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { resultoxxxxxxauth: 'abc123XYZ987654321' }, headers: {} },
    { status: 200, data: { ok: true }, token: 'abc123XYZ987654321' },
    { status: 200, data: { ok: true }, headers: {}, authorization: 'Bearer abc123XYZ987654321' },
    { json: { status: 200, token: 'abc123XYZ987654321', ok: true } },
    { json: { status: 200, data: { ok: true }, token: 'abc123XYZ987654321' } },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(json));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(json));
  }
});

test('a read-back leftover of a padded auth name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.aaauth = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('ordinary monkey, turkey, donkey, or author notes still store', async () => {
  for (const data of [
    { monkey: true },
    { turkey: true },
    { donkey: true },
    { hockey: true },
    { jockey: true },
    { note: 'monkey' },
    { note: 'monkey business' },
    { note: 'turkey sandwich' },
    { message: 'the donkey is ready' },
    { note: 'passenger list here' },
    { note: 'keyword search now' },
    { note: 'author wrote this' },
    { note: 'signature required now' },
    { note: 'monkey keys' },
    { monkey: 'keys' },
    { note: 'keys' },
    { note: 'the key is ready' },
    { barcode: '1234567' },
    { barcode: '123456789012' },
    { turkey: true },
    { author: true },
    { note: 'hockey league table' },
    { note: 'jockey club members' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('split sid, sig, basic, pass, auth, or key names store nothing', async () => {
  for (const data of [
    { s: true, i: true, d: true, payload: 'abc123XYZ987654321' },
    { s: true, i: true, g: true, payload: 'abc123XYZ987654321' },
    { b: true, a: true, s: true, i: true, c: true, payload: 'abc123XYZ987654321' },
    ['p', 'a', 's', 's', 'abc123XYZ987654321'],
    { a: true, u: true, t: true, h: true, payload: 'abc123XYZ987654321' },
    { k: true, e: true, y: true, payload: 'abc123XYZ987654321' },
    { note: 'token abcdefghijk' },
    { note: 'key abcdefghijk' },
    { note: 'signature=abc123XYZ987654321' },
    { signature: 'abc123XYZ987654321' },
    { turkeyauth: 'abc123XYZ987654321' },
    { authorauth: 'abc123XYZ987654321' },
    { monkeyauth: 'abc123XYZ987654321' },
    { keys: 'abc123XYZ987654321' },
    { jwtturkey: 'abc123XYZ987654321' },
    { otpturkey: 'abc123XYZ987654321' },
    { csrfmonkey: 'abc123XYZ987654321' },
    { hawkturkey: 'abc123XYZ987654321' },
    { sessturkey: 'abc123XYZ987654321' },
    { nested: { jwtturkey: 'abc123XYZ987654321' } },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of turkeyauth or authorauth is not a saved sample', async () => {
  for (const leftover of ['turkeyauth', 'authorauth', 'keys']) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        extra.workflowData.templates[0].attributes.webhookResponse[leftover] = 'abc123XYZ987654321';
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, leftover);
    assert.equal(out.code, 'VERIFY_FAILED', leftover);
  }
});

test('a read-back leftover of jwtturkey is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.jwtturkey = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('a split csrf, xsrf, or mfa name stores nothing', async () => {
  for (const data of [
    ['c', 's', 'r', 'f', 'abc123XYZ987654321'],
    { c: true, s: true, r: true, f: true, payload: 'abc123XYZ987654321' },
    { nested: { list: ['c', 's', 'r', 'f', 'abc123XYZ987654321'] } },
    { 'c s r f': 'abc123XYZ987654321' },
    ['x', 's', 'r', 'f', 'abc123XYZ987654321'],
    { x: true, s: true, r: true, f: true, payload: 'abc123XYZ987654321' },
    { 'x s r f': 'abc123XYZ987654321' },
    ['m', 'f', 'a', 'abc123XYZ987654321'],
    { m: true, f: true, a: true, payload: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a split csrf name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.c = true;
      extra.workflowData.templates[0].attributes.webhookResponse.s = true;
      extra.workflowData.templates[0].attributes.webhookResponse.r = true;
      extra.workflowData.templates[0].attributes.webhookResponse.f = true;
      extra.workflowData.templates[0].attributes.webhookResponse.payload = 'abc123XYZ987654321';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});


test('a split secret name with an ordinary-looking leftover stores nothing', async () => {
  for (const data of [
    ['c', 's', 'r', 'f', 'abcdefghijk'],
    { c: true, s: true, r: true, f: true, payload: 'abcdefghijk' },
    { nested: { list: ['c', 's', 'r', 'f', 'abcdefghijk'] } },
    { x: true, s: true, r: true, f: true, payload: 'abcdefghijk' },
    ['m', 'f', 'a', 'abcdefghijk'],
    { o: true, t: true, p: true, payload: 'abcdefghijk' },
    { j: true, w: true, t: true, payload: 'abcdefghijk' },
    { h: true, a: true, w: true, k: true, payload: 'abcdefghijk' },
    { 2: true, f: true, a: true, payload: 'abcdefghijk' },
    { s: true, nested: { e: true, inner: { s: true, deep: { s: true, payload: 'abcdefghijk' } } } },
    { c: true, s: true, r: true, f: true, abcdefghijk: true },
    { c: true, o: true, d: true, e: true, payload: 'abcdefghij' },
    { csrf: 'abcdefghijk' },
    { note: 'token abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a split csrf name with an ordinary-looking value is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.c = true;
      extra.workflowData.templates[0].attributes.webhookResponse.s = true;
      extra.workflowData.templates[0].attributes.webhookResponse.r = true;
      extra.workflowData.templates[0].attributes.webhookResponse.f = true;
      extra.workflowData.templates[0].attributes.webhookResponse.payload = 'abcdefghijk';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});

test('an ordinary leftover without a split secret name still stores', async () => {
  for (const data of [
    { payload: 'abcdefghijk' },
    { note: 'abcdefghijk' },
    { message: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('ordinary decoded, unicode, barcode, description, or encode notes still store', async () => {
  for (const data of [
    { code: 'decoded' },
    { code: 'unicode' },
    { code: 'barcode' },
    { code: 'encode' },
    { description: 'ok' },
    { description: 'hello' },
    { note: 'please encode this' },
    { message: 'please encode this' },
    { payload: 'please encode this' },
    { text: 'please encode this' },
    { note: 'please encode that' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('combined ordinary note and description samples still store', async () => {
  for (const data of [
    { note: 'please encode this', description: 'ok' },
    { note: 'hello', description: 'ok' },
    { note: 'abcdefghijk', description: 'ok' },
    { note: 'please encode that', description: 'ok' },
    { note: 'please encode this', ok: true },
    { text: 'please encode this', description: 'ok' },
    { barcode: '1234567', description: 'ok' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a stuffed secret name with a long leftover, a junk suffix, or a leet at-sign stores nothing', async () => {
  for (const data of [
    { cabcdefghijkode: 'abcdefghijk' },
    { tmnopqrstuvoken: 'abcdefghijk' },
    { sabcdefghijkecret: 'abcdefghijk' },
    { chelloworldode: 'abcdefghijk' },
    { turkeyauthzz: 'abcdefghijk' },
    { turkeyauthxx: 'abcdefghijk' },
    { monkeyauthzz: 'abcdefghijk' },
    { 'p@ssword': 'abcdefghijk' },
    { note: 'p@ssword abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a long stuffed code name is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
      reads += 1;
      if (reads < 3) return { ok: true, status: 200, json: stored };
      const extra = structuredClone(stored);
      extra.workflowData.templates[0].attributes.webhookResponse.cabcdefghijkode = 'abcdefghijk';
      return { ok: true, status: 200, json: extra };
    } },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
});


test('a one-letter suffix, a mixed suffix, an extra stuffed letter, a spaced stuffed name, or a split token name stores nothing', async () => {
  for (const data of [
    { turkeyauthz: 'abcdefghijk' },
    { turkeyauthab: 'abcdefghijk' },
    { turkeyauthxy: 'abcdefghijk' },
    { monkeyauthz: 'abcdefghijk' },
    { xcabcdefghijkode: 'abcdefghijk' },
    { cabcdefghijkodex: 'abcdefghijk' },
    { abcdefghijkcode: 'abcdefghijk' },
    { sabcdefghijkecretzz: 'abcdefghijk' },
    { 'c abcdefghijk ode': 'abcdefghijk' },
    { tok: 'enabcdefghijk' },
    { to: 'kenabcdefghijk' },
    { se: 'cretabcdefghijk' },
    { c: 'odeabcdefghijk' },
    { a: 'c', b: 'abcdefghijkode' },
    { a: 'cabcd', b: 'efghijkode' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a one-letter stuffed suffix or a long prefix before code is not a saved sample', async () => {
  for (const leftover of [
    { turkeyauthz: 'abcdefghijk' },
    { abcdefghijkcode: 'abcdefghijk' },
    { xcabcdefghijkode: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
  }
});


test('a one-letter stuffed suffix, a reverse split stuffed name, a split mfa name, or a signature leftover stores nothing', async () => {
  for (const data of [
    { cabcdodez: 'abcdefghijk' },
    { cabcdefghijkodez: 'abcdefghijk' },
    { cabcdefghijkodeq: 'abcdefghijk' },
    { qcabcdefghijkode: 'abcdefghijk' },
    { abcdefghijkcodez: 'abcdefghijk' },
    { abcdefghijkcodes: 'abcdefghijk' },
    { sabcdefghijkecretz: 'abcdefghijk' },
    { sabcdcretz: 'abcdefghijk' },
    { cabcdokiez: 'abcdefghijk' },
    { a: 'abcdefghijkode', b: 'c' },
    { a: 'efghijkode', b: 'cabcd' },
    { parts: ['abcdefghijkode', 'c'] },
    { mf: 'aabcdefghijk' },
    { m: 'faabcdefghijk' },
    { note: 'signature abcdefghijk' },
    { note: 'signatures abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a one-letter stuffed suffix or a reverse split stuffed name is not a saved sample', async () => {
  for (const leftover of [
    { cabcdodez: 'abcdefghijk' },
    { cabcdefghijkodez: 'abcdefghijk' },
    { sabcdefghijkecretz: 'abcdefghijk' },
    { a: 'abcdefghijkode', b: 'c' },
    { mf: 'aabcdefghijk' },
    { note: 'signature abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover.note || leftover.a ? { data: leftover } : leftover);
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
  }
});

test('ordinary monkey keys still store beside another ordinary field', async () => {
  for (const data of [
    { note: 'monkey keys', description: 'ok' },
    { description: 'monkey keys' },
    { payload: 'monkey keys' },
    { note: 'signature required now' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a two-letter wrap, a split token or cookie name, a split stuffed code, or a signature with a copula stores nothing', async () => {
  for (const data of [
    { acabcdodez: 'abcdefghijk' },
    { bcabcdodez: 'abcdefghijk' },
    { qcabcdodez: 'abcdefghijk' },
    { acabcdodeq: 'abcdefghijk' },
    { asabcdcretz: 'abcdefghijk' },
    { sabcdcretza: 'abcdefghijk' },
    { asabcdefghijkecretz: 'abcdefghijk' },
    { toke: 'nabcdefghijk' },
    { secr: 'etabcdefghijk' },
    { cook: 'ieabcdefghijk' },
    { a: 'co', b: 'okabcdefghijk' },
    { c: 'abcdodezabcdefghijk' },
    { ca: 'bcdodezabcdefghijk' },
    { cab: 'cdodezabcdefghijk' },
    { cabcdod: 'ezabcdefghijk' },
    { note: 'the signature is abcdefghijk' },
    { note: 'signature is abcdefghijk' },
    { note: 'signature was abcdefghijk' },
    { note: 'the signatures are abcdefghijk' },
    { note: 'p@ssword abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a two-letter wrap, a split token name, or a signature with a copula is not a saved sample', async () => {
  for (const leftover of [
    { acabcdodez: 'abcdefghijk' },
    { asabcdcretz: 'abcdefghijk' },
    { toke: 'nabcdefghijk' },
    { c: 'abcdodezabcdefghijk' },
    { note: 'the signature is abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover.note ? { data: leftover } : leftover);
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
  }
});

test('ordinary passenger, signature, http, zip, and decoded notes still store', async () => {
  for (const data of [
    { note: 'passenger boarding' },
    { note: 'passenger list' },
    { note: 'passenger list here' },
    { note: 'signature missing now' },
    { note: 'signature is ready' },
    { note: 'http code 200' },
    { note: 'zip code 90210' },
    { note: 'code decoded now' },
    { note: 'error code 500' },
    { result: 'pending' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a three-letter wrap of a stuffed secret, cookie, or password name, or a signature with a buffer word, stores nothing', async () => {
  for (const data of [
    { xyzsabcdcretz: 'abcdefghijk' },
    { aaasabcdcretz: 'abcdefghijk' },
    { sabcdcretzxyz: 'abcdefghijk' },
    { xyzsabcdcret: 'abcdefghijk' },
    { xyzsabcdefghijkecret: 'abcdefghijk' },
    { xyzcabcdokie: 'abcdefghijk' },
    { xyzcabcdokiez: 'abcdefghijk' },
    { qqqcabcdokie: 'abcdefghijk' },
    { 'xyzp@ssword': 'abcdefghijk' },
    { 'xyzp@sswordz': 'abcdefghijk' },
    { note: 'the signature equals abcdefghijk' },
    { description: 'the signature equals abcdefghijk' },
    { payload: 'the signature equals abcdefghijk' },
    { note: 'the signature equal abcdefghijk' },
    { note: 'the signatures equal abcdefghijk' },
    { note: 'the signature of abcdefghijk' },
    { note: 'the signature value abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a three-letter wrap of a stuffed secret or cookie name is not a saved sample', async () => {
  for (const leftover of [
    { xyzsabcdcretz: 'abcdefghijk' },
    { xyzcabcdokie: 'abcdefghijk' },
    { xyzcabcdokiez: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
  }
});

test('a longer wrap of a stuffed secret or cookie name stores nothing', async () => {
  for (const data of [
    { vwxyzsabcdcret: 'abcdefghijk' },
    { vwxyzcabcdokie: 'abcdefghijk' },
    { abcdesabcdcret: 'abcdefghijk' },
    { vwxyzsabcdcretz: 'abcdefghijk' },
    { uvwxyzsabcdcret: 'abcdefghijk' },
    { abcdefghijklsabcdcret: 'abcdefghijk' },
    { sabcdcretabcdefghijkl: 'abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a longer wrap of a stuffed secret or cookie name is not a saved sample', async () => {
  for (const leftover of [
    { vwxyzsabcdcret: 'abcdefghijk' },
    { vwxyzcabcdokie: 'abcdefghijk' },
    { abcdefghijklsabcdcret: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
  }
});

test('ordinary decoded payload or unicode text notes still store', async () => {
  for (const data of [
    { note: 'decoded payload' },
    { note: 'unicode text' },
    { note: 'encoded payload' },
    { note: 'barcode scan' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data) + ' ' + (out.message || out.code || ''));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a nested longer wrap or a longer wrap in a note stores nothing', async () => {
  for (const data of [
    { nested: { vwxyzsabcdcret: 'abcdefghijk' } },
    { note: 'vwxyzsabcdcret abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a stuffed secret name beside an animal word and a wrap stores nothing', async () => {
  for (const data of [
    { sabcdcretdonkeyvwxyz: 'abcdefghijk' },
    { sabcdcretdonkeyvwx: 'abcdefghijk' },
    { sabcdcretmonkeyvwxyz: 'abcdefghijk' },
    { sabcdcretturkeyvwxyz: 'abcdefghijk' },
    { sabcdcrethockeyvwxyz: 'abcdefghijk' },
    { sabcdcretjockeyvwxyz: 'abcdefghijk' },
    { cabcdokiedonkeyvwxyz: 'abcdefghijk' },
    { tabcdeokendonkeyvwxyz: 'abcdefghijk' },
    { sabcdeessiondonkeyvwxyz: 'abcdefghijk' },
    { abcsabcdcretdonkeyvwxyz: 'abcdefghijk' },
    { sabcdcret_donkey_vwxyz: 'abcdefghijk' },
    { SABCDCRETDONKEYVWXYZ: 'abcdefghijk' },
    { xsabcdcretdonkeyvwxyz: 'abcdefghijk' },
    { sabcdcretdonkeyvwxyzx: 'abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a stuffed secret name beside an animal word is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { calls, deps } = (() => {
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        extra.workflowData.templates[0].attributes.webhookResponse.sabcdcretdonkeyvwxyz = 'abcdefghijk';
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    return { calls, deps: { makeGw: () => gw, state: {} } };
  })();
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
  assert.equal(calls.some((c) => c.method === 'PUT'), true);
});

test('ordinary encode, keyboard, passenger, signature, and sign notes still store', async () => {
  for (const data of [
    { note: 'encode this' },
    { note: 'decode this' },
    { note: 'encode this payload' },
    { note: 'decode this payload' },
    { note: 'encode decode unicode' },
    { description: 'encode this' },
    { note: 'keyboard keys' },
    { note: 'passenger keys' },
    { result: 'keyboard keys' },
    { note: 'signatures are ready' },
    { note: 'keys are ready' },
    { note: 'please sign here' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('an animal word beside code stores nothing', async () => {
  for (const data of [
    { monkeycode: 'abcdefghijk' },
    { donkeycode: 'abcdefghijk' },
    { turkeycode: 'abcdefghijk' },
    { hockeycode: 'abcdefghijk' },
    { jockeycode: 'abcdefghijk' },
    { monkeycodes: 'abcdefghijk' },
    { nested: { monkeycode: 'abcdefghijk' } },
    { monkeycode: 'abc123XYZ987654321' },
    { donkeycode: 'abc123XYZ987654321' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of an animal word beside code is not a saved sample', async () => {
  let stored = workflow();
  let reads = 0;
  const { calls, deps } = (() => {
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        extra.workflowData.templates[0].attributes.webhookResponse.monkeycode = 'abcdefghijk';
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    return { calls, deps: { makeGw: () => gw, state: {} } };
  })();
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'VERIFY_FAILED');
  assert.equal(calls.some((c) => c.method === 'PUT'), true);
});

test('ordinary keys-are-here notes still store', async () => {
  for (const data of [
    { note: 'keys are here' },
    { note: 'keys are now' },
    { note: 'the keys are here' },
    { note: 'keys are ready' },
    { note: 'monkey keys' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('an animal or author word beside keys stores nothing', async () => {
  for (const data of [
    { monkeykeys: 'abcdefghijk' },
    { authorkeys: 'abcdefghijk' },
    { hockeykeys: 'abcdefghijk' },
    { turkeykeys: 'abcdefghijk' },
    { donkeykeys: 'abcdefghijk' },
    { jockeykeys: 'abcdefghijk' },
    { nested: { monkeykeys: 'abcdefghijk' } },
    { monkeykeys: 'abc123XYZ987654321' },
    { keys: 'abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a leftover credential after an ordinary signature or sign note stores nothing', async () => {
  for (const data of [
    { note: 'signature is ready abcdefghijk' },
    { note: 'signature is here abcdefghijk' },
    { note: 'signature ready abcdefghijk' },
    { result: 'signature is ready abcdefghijk' },
    { note: 'please sign abcdefghijk' },
    { note: 'please sign here abcdefghijk' },
    { note: 'keys are here abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of monkeykeys or a signature leftover is not a saved sample', async () => {
  for (const leftover of [
    { monkeykeys: 'abcdefghijk' },
    { note: 'signature is ready abcdefghijk' },
    { note: 'please sign here abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, { makeGw: () => gw, state: {} });
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(leftover));
  }
});

test('ordinary notes still store beside another ordinary field, and boarding pass notes store', async () => {
  for (const data of [
    { note: 'keys are here', description: 'ok' },
    { note: 'the keys are here', description: 'ok' },
    { note: 'keys are ready', description: 'ok' },
    { note: 'signature is ready', description: 'ok' },
    { note: 'please sign here', description: 'ok' },
    { note: 'keyboard keys', description: 'ok' },
    { note: 'keys are here', message: 'ok' },
    { description: 'keys are here', note: 'ok' },
    { note: 'boarding pass here' },
    { note: 'boarding pass' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(data));
  }
});

test('a keys name with the credential in a list or nested object stores nothing', async () => {
  for (const data of [
    { keys: ['abcdefghijk'] },
    { keys: { value: 'abcdefghijk' } },
    { monkeykeys: ['abcdefghijk'] },
    { monkeykeys: { value: 'abcdefghijk' } },
    { MonkeyKeys: ['abcdefghijk'] },
    { monkey_keys: ['abcdefghijk'] },
    { nested: { keys: ['abcdefghijk'] } },
    { list: ['monkeykeys', 'abcdefghijk'] },
    { list: ['monkeykeys', 'abc123XYZ987654321'] },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of nested keys or a list of monkeykeys is not a saved sample', async () => {
  for (const leftover of [
    { keys: ['abcdefghijk'] },
    { monkeykeys: ['abcdefghijk'] },
    { monkeykeys: { value: 'abcdefghijk' } },
    { list: ['monkeykeys', 'abcdefghijk'] },
  ]) {
    let stored = workflow();
    let reads = 0;
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, { makeGw: () => gw, state: {} });
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(leftover));
  }
});


test('a keys credential used as an object key, or split across short pieces, stores nothing', async () => {
  for (const data of [
    { keys: { abcdefghijk: true } },
    { keys: { abcdefghijk: 'ok' } },
    { keys: { ABCDEFGHIJK: true } },
    { keys: { abcdefghijk: '' } },
    { keys: { abcdefghijk: null } },
    { keys: { value: { abcdefghijk: true } } },
    { monkeykeys: { abcdefghijk: 'ok' } },
    { MonkeyKeys: { abcdefghijk: true } },
    { monkey_keys: { abcdefghijk: 'ok' } },
    { nested: { keys: { abcdefghijk: true } } },
    { keys: ['abcde', 'fghijk'] },
    { keys: ['abcdef', 'ghijk'] },
    { keys: [['abcde', 'fghijk']] },
    { monkeykeys: ['abcde', 'fghijk'] },
    { nested: { monkeykeys: ['abcde', 'fghijk'] } },
    { keys: { a: 'abcde', b: 'fghijk' } },
    { list: ['keys', 'abcde', 'fghijk'] },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a keys credential as an object key or split pieces is not a saved sample', async () => {
  for (const leftover of [
    { keys: { abcdefghijk: true } },
    { monkeykeys: { abcdefghijk: 'ok' } },
    { keys: ['abcde', 'fghijk'] },
    { keys: { a: 'abcde', b: 'fghijk' } },
    { nested: { keys: { abcdefghijk: true } } },
  ]) {
    let stored = workflow();
    let reads = 0;
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, { makeGw: () => gw, state: {} });
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(leftover));
  }
});

test('ordinary keys notes and short ordinary keys values still store', async () => {
  for (const data of [
    { note: 'keys are here', description: 'ok' },
    { note: 'boarding pass' },
    { keys: ['ok'] },
    { keys: { note: 'here' } },
    { list: ['keys', 'ok'] },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});


test('a keys name with a prefix, a number, or a split across fields stores nothing', async () => {
  for (const data of [
    { thekeys: ['abcdefghijk'] },
    { TheKeys: ['abcde', 'fghijk'] },
    { thekeys: ['abcde', 'fghijk'] },
    { thekeys: [['abcde', 'fghijk']] },
    { nested: { thekeys: ['abcdefghijk'] } },
    { my_keys: ['abcdefghijk'] },
    { my_keys: ['abcde', 'fghijk'] },
    { nested: { my_keys: ['abcdefghijk'] } },
    { keys2: ['abcdefghijk'] },
    { keys2: ['abcde', 'fghijk'] },
    { keys: 'abcde', extra: 'fghijk' },
    { keys: 'abcdef', extra: 'ghijk' },
    { a: 'keys', b: 'abcde', c: 'fghijk' },
    { monkeypwd: 'abcdefghijk' },
    { donkeypwd: 'abcdefghijk' },
    { catpwd: 'abcdefghijk' },
    { pw: 'abcdefghijk' },
    { pword: 'abcdefghijk' },
    { monkeypw: 'abcdefghijk' },
  ]) {
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: { ok: true, status: 200, json: workflow() } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: {} } } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify(data));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify(data));
  }
});

test('a read-back leftover of a prefixed keys name or an animal password name is not a saved sample', async () => {
  for (const leftover of [
    { thekeys: ['abcdefghijk'] },
    { my_keys: ['abcdefghijk'] },
    { keys2: ['abcdefghijk'] },
    { keys: 'abcde', extra: 'fghijk' },
    { a: 'keys', b: 'abcde', c: 'fghijk' },
    { monkeypwd: 'abcdefghijk' },
    { pw: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const calls = [];
    const gw = { uid: 'user1', async call(method, path, body) {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/workflow/LOC/wid1')) {
        reads += 1;
        if (reads < 3) return { ok: true, status: 200, json: stored };
        const extra = structuredClone(stored);
        Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
        return { ok: true, status: 200, json: extra };
      }
      if (method === 'POST' && path.startsWith('/workflow/LOC/run-single-action')) return { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } };
      if (method === 'PUT' && path.startsWith('/workflow/LOC/wid1')) { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; }
      throw new Error(`unrouted ${method} ${path}`);
    } };
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, { makeGw: () => gw, state: {} });
    assert.equal(out.ok, false, JSON.stringify(leftover));
    assert.equal(out.code, 'VERIFY_FAILED', JSON.stringify(leftover));
    assert.equal(calls.some((c) => c.method === 'PUT'), true, JSON.stringify(leftover));
  }
});

test('ordinary words under a keys name still store', async () => {
  for (const data of [
    { keys: ['payload'] },
    { keys: ['description'] },
    { keys: { note: 'payload' } },
    { list: ['keys', 'payload'] },
    { keys: ['content'] },
    { keys: ['request'] },
    { keys: ['response'] },
    { keys: { note: 'description' } },
    { monkeykeys: ['payload'] },
    { keys: { payload: 'ok' } },
    { note: 'payload' },
    { keys: ['ok'] },
    { keys: { note: 'here' } },
    { list: ['keys', 'ok'] },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('ordinary words such as string, spring, and a keys label with a number still store', async () => {
  for (const data of [
    { note: 'string' },
    { type: 'string' },
    { note: 'decoded string' },
    { note: 'encoded string' },
    { note: 'unicode string' },
    { note: 'the string is ready' },
    { note: 'spring' },
    { note: 'spring is here' },
    { note: 'single' },
    { note: 'your keys' },
    { yourkeys: ['payload'] },
    { keys3: ['description'] },
    { keys: ['string'] },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('nearby ordinary words such as stringing, and a keys label with a nested ordinary note, still store', async () => {
  for (const data of [
    { keys: ['stringing'] },
    { keys: ['stringify'] },
    { keys: ['springs'] },
    { keys: ['singles'] },
    { keys: ['payloads'] },
    { keys: ['contents'] },
    { keys: ['requests'] },
    { keys: ['responses'] },
    { monkeykeys: ['stringing'] },
    { list: ['keys', 'stringing'] },
    { keys: { note: 'stringing' } },
    { note: 'keys stringing' },
    { keys3: { note: 'description' } },
    { keys3: { note: 'payload' } },
    { keys2: { note: 'description' } },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('an ordinary leftover keys sample at the sample root still counts as saved', async () => {
  for (const leftover of [
    { keys: ['payload'] },
    { yourkeys: ['payload'] },
    { keys3: ['description'] },
    { note: 'your keys' },
    { note: 'keys stringing' },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads >= 3) {
          const extra = structuredClone(stored);
          Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
          return { ok: true, status: 200, json: extra };
        }
        return { ok: true, status: 200, json: stored };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ leftover, out }));
  }
});


test('ordinary English inflections such as stringified and specified still store', async () => {
  for (const data of [
    { keys: ['stringified'] },
    { keys: ['stringifies'] },
    { keys: ['stringifying'] },
    { keys: ['stringers'] },
    { keys: ['springy'] },
    { note: 'keys sprung' },
    { keys: ['responded'] },
    { keys: ['responding'] },
    { keys: ['described'] },
    { keys: ['describing'] },
    { keys: ['scanned'] },
    { keys: ['scanning'] },
    { keys: ['specified'] },
    { note: 'specified' },
    { keys: ['classified'] },
    { note: 'classified' },
    { keys: ['identified'] },
    { keys: ['modified'] },
    { keys: ['notified'] },
    { note: 'keys stringified' },
    { keys: { note: 'stringified' } },
    { list: ['keys', 'stringified'] },
    { monkeykeys: ['stringified'] },
    { yourkeys: ['stringified'] },
    { keys3: ['stringified'] },
    { keys2: { note: 'stringified' } },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('an ordinary leftover inflection at the sample root still counts as saved', async () => {
  for (const leftover of [
    { keys: ['stringified'] },
    { keys: ['specified'] },
    { keys: ['scanned'] },
    { note: 'specified' },
    { note: 'keys stringified' },
    { keys2: { note: 'stringified' } },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads >= 3) {
          const extra = structuredClone(stored);
          Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
          return { ok: true, status: 200, json: extra };
        }
        return { ok: true, status: 200, json: stored };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ leftover, out }));
  }
});

test('a credential still stores nothing after ordinary inflections are kept', async () => {
  for (const data of [
    { keys: ['abcdefghijk'] },
    { yourkeys: ['abcdefghijk'] },
    { keys3: ['abcdefghijk'] },
    { api_keys: 'abcdefghijk' },
    { monkeykeys: ['abcdefghijk'] },
    { keys: { abcdefghijk: true } },
    { keys: ['abcde', 'fghijk'] },
    { note: 'p@ssword' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify({ data, out }));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify({ data, out }));
  }
});


test('nearby ordinary English forms such as specification and unclassified still store', async () => {
  for (const data of [
    { keys: ['specification'] },
    { note: 'specification' },
    { note: 'keys specification' },
    { list: ['keys', 'specification'] },
    { keys: { note: 'specification' } },
    { monkeykeys: ['specification'] },
    { yourkeys: ['specification'] },
    { keys3: ['specification'] },
    { keys2: { note: 'specification' } },
    { keys: ['specifications'] },
    { note: 'specifications' },
    { keys: ['classification'] },
    { keys: ['classifications'] },
    { keys: ['identification'] },
    { keys: ['identifications'] },
    { keys: ['modification'] },
    { keys: ['modifications'] },
    { keys: ['notification'] },
    { keys: ['notifications'] },
    { keys: ['unspecified'] },
    { note: 'keys unspecified' },
    { keys: ['unclassified'] },
    { note: 'unclassified' },
    { note: 'keys unclassified' },
    { note: 'keys unidentified' },
    { note: 'keys unmodified' },
    { note: 'keys unnotified' },
    { note: 'keys undescribed' },
    { note: 'keys unscanned' },
    { keys: ['unidentified'] },
    { keys: ['unmodified'] },
    { keys: ['unnotified'] },
    { keys: ['undescribed'] },
    { keys: ['unscanned'] },
    { keys: ['descriptive'] },
    { keys: ['respondent'] },
    { keys: ['respondents'] },
    { keys: ['stringent'] },
    { keys: ['stringently'] },
    { keys: ['stringification'] },
    { keys: ['responsiveness'] },
    { note: 'responsiveness' },
    { keys: ['specifically'] },
    { keys: ['classically'] },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('an ordinary leftover English form at the sample root still counts as saved', async () => {
  for (const leftover of [
    { keys: ['specification'] },
    { note: 'specification' },
    { note: 'keys specification' },
    { keys: ['unclassified'] },
    { note: 'unclassified' },
    { keys: ['responsiveness'] },
    { note: 'responsiveness' },
    { keys: ['specifically'] },
    { keys2: { note: 'specification' } },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads >= 3) {
          const extra = structuredClone(stored);
          Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
          return { ok: true, status: 200, json: extra };
        }
        return { ok: true, status: 200, json: stored };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ leftover, out }));
  }
});

test('a credential still stores nothing after ordinary English forms are kept', async () => {
  for (const data of [
    { keys: ['abcdefghijk'] },
    { yourkeys: ['abcdefghijk'] },
    { keys3: ['abcdefghijk'] },
    { api_keys: 'abcdefghijk' },
    { monkeykeys: ['abcdefghijk'] },
    { keys: { abcdefghijk: true } },
    { keys: ['abcde', 'fghijk'] },
    { note: 'p@ssword' },
    { note: 'keys abcdefghijk' },
    { monkeycode: 'abcdefghijk' },
    { pw: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify({ data, out }));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify({ data, out }));
  }
});


test('nearby ordinary English words such as specific and classic still store', async () => {
  for (const data of [
    { keys: ['specific'] },
    { keys: ['specifics'] },
    { keys: ['SPECIFIC'] },
    { keys: ['unspecific'] },
    { keys: ['nonspecific'] },
    { note: 'keys specific' },
    { list: ['keys', 'specific'] },
    { keys: { note: 'specific' } },
    { monkeykeys: ['specific'] },
    { yourkeys: ['specific'] },
    { keys3: ['specific'] },
    { keys2: { note: 'specific' } },
    { keys: ['stringency'] },
    { keys: ['stringencies'] },
    { note: 'keys stringency' },
    { keys: ['frequency'] },
    { keys: ['consistency'] },
    { keys: ['efficiency'] },
    { keys: ['urgency'] },
    { keys: ['emergency'] },
    { keys: ['currency'] },
    { keys: ['latency'] },
    { keys: ['classic'] },
    { keys: ['generic'] },
    { keys: ['numeric'] },
    { keys: ['organic'] },
    { keys: ['dynamic'] },
    { keys: ['automatic'] },
    { note: 'keys classic' },
    { keys: { note: 'classic' } },
    { keys2: { note: 'classic' } },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('an ordinary leftover English word at the sample root still counts as saved', async () => {
  for (const leftover of [
    { keys: ['specific'] },
    { note: 'keys specific' },
    { keys: ['stringency'] },
    { keys: ['frequency'] },
    { keys: ['classic'] },
    { keys2: { note: 'classic' } },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads >= 3) {
          const extra = structuredClone(stored);
          Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
          return { ok: true, status: 200, json: extra };
        }
        return { ok: true, status: 200, json: stored };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ leftover, out }));
  }
});

test('a credential still stores nothing after ordinary English words are kept', async () => {
  for (const data of [
    { keys: ['abcdefghijk'] },
    { yourkeys: ['abcdefghijk'] },
    { keys3: ['abcdefghijk'] },
    { api_keys: 'abcdefghijk' },
    { monkeykeys: ['abcdefghijk'] },
    { keys: { abcdefghijk: true } },
    { keys: ['abcde', 'fghijk'] },
    { note: 'p@ssword' },
    { note: 'keys abcdefghijk' },
    { keys: ['password'] },
    { monkeycode: 'abcdefghijk' },
    { pw: 'abcdefghijk' },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify({ data, out }));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify({ data, out }));
  }
});


test('ordinary English words beside a keys label in a list still store', async () => {
  for (const data of [
    { list: ['keys', 'specifics'] },
    { list: ['keys', 'unspecific'] },
    { list: ['keys', 'stringency'] },
    { list: ['keys', 'stringencies'] },
    { list: ['keys', 'frequency'] },
    { list: ['keys', 'consistency'] },
    { list: ['keys', 'efficiency'] },
    { list: ['keys', 'emergency'] },
    { list: ['keys', 'dependency'] },
    { list: ['keys', 'transparency'] },
    { list: ['keys', 'redundancy'] },
    { list: ['keys', 'sufficiency'] },
    { list: ['keys', 'automatic'] },
    { list: ['keys', 'systematic'] },
  ]) {
    let stored = workflow();
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ data, out }));
  }
});

test('an ordinary leftover English word beside a keys label in a list still counts as saved', async () => {
  for (const leftover of [
    { list: ['keys', 'specifics'] },
    { list: ['keys', 'stringency'] },
    { list: ['keys', 'frequency'] },
    { list: ['keys', 'automatic'] },
  ]) {
    let stored = workflow();
    let reads = 0;
    const { deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => {
        reads += 1;
        if (reads >= 3) {
          const extra = structuredClone(stored);
          Object.assign(extra.workflowData.templates[0].attributes.webhookResponse, leftover);
          return { ok: true, status: 200, json: extra };
        }
        return { ok: true, status: 200, json: stored };
      } },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, true, JSON.stringify({ leftover, out }));
  }
});

test('a credential still stores nothing after ordinary English words in a keys list are kept', async () => {
  for (const data of [
    { list: ['keys', 'abcdefghijk'] },
    { list: ['keys', 'abcde', 'fghijk'] },
    { keys: ['abcdefghijk'] },
  ]) {
    let stored = workflow();
    const { calls, deps } = mockGw([
      { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
      { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data, headers: { 'content-type': 'application/json' } } } },
      { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
    ]);
    const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
    const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
    const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
    assert.equal(out.ok, false, JSON.stringify({ data, out }));
    assert.equal(calls.some((c) => c.method === 'PUT'), false, JSON.stringify({ data, out }));
  }
});

test('the sample write keeps the stored status and does not switch a trigger', async () => {
  let stored = workflow({ status: 'published' });
  const { calls, deps } = mockGw([
    { method: 'GET', path: '/workflow/LOC/wid1', respond: () => ({ ok: true, status: 200, json: stored }) },
    { method: 'POST', path: '/workflow/LOC/run-single-action', respond: { ok: true, status: 200, json: { status: 200, data: { ok: true }, headers: { 'content-type': 'application/json' } } } },
    { method: 'PUT', path: '/workflow/LOC/wid1', respond: (_p, body) => { stored = { ...stored, ...body, version: 4, updatedAt: 't2' }; return { ok: true, status: 200, json: stored }; } },
  ]);
  const body = { type: 'custom_webhook', contactId: 'c1', locationId: 'LOC', attributes: STEP.attributes };
  const token = ackTokenFor('POST', '/workflow/LOC/run-single-action', body, sendClassFor('POST', '/workflow/LOC/run-single-action', body).rule);
  const out = await tool.handler({ ...args, confirm: true, acknowledge: token }, deps);
  assert.equal(out.ok, true);
  const put = calls.find((c) => c.method === 'PUT');
  assert.equal(put.body.status, 'published');
  assert.equal(put.body.triggersChanged, false);
});
