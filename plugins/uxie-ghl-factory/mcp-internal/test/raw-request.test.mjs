import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../core/tools.mjs';

const rawRequestTool = () => TOOLS.find((candidate) => candidate.name === 'raw_request');

function fixture({ throwAfterApply = false, throwError = null, response } = {}) {
  const calls = [];
  let made = 0;
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (throwError) throw throwError;
      if (throwAfterApply) throw new Error('transport lost after raw write applied');
      return response ?? { status: 200, ok: true, json: { accepted: true } };
    },
  };
  return {
    calls,
    made: () => made,
    deps: {
      state: { tokenFile: '/fixture/token.txt' },
      makeGw: () => { made++; return gw; },
    },
  };
}

test('raw_request schema accepts confirmed non-GET requests with an optional body', () => {
  const parsed = rawRequestTool().inputSchema.safeParse({
    locationId: 'LOC', method: 'POST', path: '/widgets', body: { name: 'Widget' }, confirm: true,
  });
  assert.equal(parsed.success, true);
});

test('HEAD and OPTIONS normalize as arbitrary non-GET methods and require confirmation', async () => {
  for (const supplied of [' head ', 'options']) {
    const expected = supplied.trim().toUpperCase();
    const previewFixture = fixture();
    const preview = await rawRequestTool().handler({
      locationId: 'LOC', method: supplied, path: '/capabilities',
    }, previewFixture.deps);
    assert.equal(preview.code, 'CONFIRM_REQUIRED', supplied);
    assert.equal(preview.data.preview.method, expected, supplied);
    assert.equal(previewFixture.made(), 0, supplied);

    const confirmedFixture = fixture();
    const confirmed = await rawRequestTool().handler({
      locationId: 'LOC', method: supplied, path: '/capabilities', confirm: true,
    }, confirmedFixture.deps);
    assert.equal(confirmed.ok, true, supplied);
    assert.equal(confirmedFixture.calls[0].method, expected, supplied);
  }
});

test('invalid HTTP method tokens fail validation before gateway construction', async () => {
  for (const method of ['', 'POST /widgets', 'GET\r\nAuthorization: nope']) {
    const parsed = rawRequestTool().inputSchema.safeParse({ locationId: 'LOC', method, path: '/x' });
    assert.equal(parsed.success, false, JSON.stringify(method));

    const fx = fixture();
    const result = await rawRequestTool().handler({ locationId: 'LOC', method, path: '/x' }, fx.deps);
    assert.equal(result.ok, false, JSON.stringify(method));
    assert.equal(result.code, 'VALIDATION_FAILED', JSON.stringify(method));
    assert.equal(fx.made(), 0, JSON.stringify(method));
  }
});

test('non-GET raw_request without confirmation returns a scrubbed intent preview and makes no gateway', async () => {
  const fx = fixture();
  const result = await rawRequestTool().handler({
    locationId: 'LOC', method: 'PATCH', path: '/widgets/1', body: { enabled: true },
  }, fx.deps);

  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(result.data.preview, {
    method: 'PATCH', path: '/widgets/1', body: { enabled: true },
  });
  assert.equal(fx.made(), 0);
  assert.equal(fx.calls.length, 0);
});

test('confirmed non-GET raw_request sends the exact method, path, and body through the gateway', async () => {
  const fx = fixture();
  const body = { enabled: true };
  const result = await rawRequestTool().handler({
    locationId: 'LOC', method: 'PATCH', path: '/widgets/1', body, confirm: true,
  }, fx.deps);

  assert.equal(result.ok, true);
  assert.deepEqual(fx.calls, [{ method: 'PATCH', path: '/widgets/1', body }]);
  assert.equal(result.data.status, 200);
  assert.deepEqual(result.data.json, { accepted: true });
  assert.equal(result.data.partialProgress.write.acknowledged, true);
  assert.equal(result.data.partialProgress.write.ambiguous, false);
});

test('raw write applied then transport throws is unclear, with the read to do', async () => {
  const fx = fixture({ throwAfterApply: true });
  const result = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', body: { name: 'Widget' }, confirm: true,
  }, fx.deps);

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.match(result.data.writeError.detail, /transport lost after raw write applied/);
  assert.match(result.remediation, /^Read first: raw_request \{"locationId":"LOC","method":"GET","path":"\/widgets"\}\. Do not send the write again before it\.$/);
  assert.doesNotMatch(result.remediation, /workflow|draft|republish|triggers/i);
  assert.equal(result.data.partialProgress.write.attempted, true);
  assert.equal(result.data.partialProgress.write.acknowledged, false);
  assert.equal(result.data.partialProgress.write.ambiguous, true);
});

test('raw_request rejects credentials in path, body, or unknown args without echoing or gateway access', async () => {
  const secret = 'eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz.signature';
  const cases = [
    { locationId: 'LOC', method: 'POST', path: `/widgets?jwt=${secret}`, confirm: true },
    { locationId: 'LOC', method: 'POST', path: '/widgets', body: { authorization: `Bearer ${secret}` }, confirm: true },
    { locationId: 'LOC', method: 'POST', path: '/widgets', surprise: { apiKey: secret }, confirm: true },
  ];

  for (const args of cases) {
    const fx = fixture();
    const result = await rawRequestTool().handler(args, fx.deps);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'VALIDATION_FAILED');
    assert.doesNotMatch(JSON.stringify(result), /eyJ/);
    assert.equal(fx.made(), 0);
    assert.equal(fx.calls.length, 0);
  }
});

test('raw_request rejects opaque common credentials before preview or confirmed gateway access', async () => {
  const secrets = ['opaque-refresh-value', 'opaque-session-value', 'opaque-cookie-value'];
  const cases = [
    { locationId: 'LOC', method: 'POST', path: `/widgets?refreshToken=${secrets[0]}` },
    { locationId: 'LOC', method: 'POST', path: '/widgets', body: { sessionToken: secrets[1] } },
    { locationId: 'LOC', method: 'POST', path: '/widgets', cookie: secrets[2], confirm: true },
  ];

  for (const args of cases) {
    const fx = fixture();
    const result = await rawRequestTool().handler(args, fx.deps);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'VALIDATION_FAILED');
    for (const secret of secrets) assert.doesNotMatch(JSON.stringify(result), new RegExp(secret));
    assert.equal(fx.made(), 0);
    assert.equal(fx.calls.length, 0);
  }
});

test('raw_request fails closed for secret-keyed nested objects and arrays across previews and upstream failures', async () => {
  const previewMarker = 'preview-nested-marker';
  const successMarker = 'success-nested-marker';
  const httpMarker = 'http-nested-marker';
  const transportMarker = 'transport-nested-marker';

  const previewFixture = fixture();
  const preview = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets',
    body: { refresh_token: { previewMarker } },
  }, previewFixture.deps);
  assert.equal(preview.code, 'VALIDATION_FAILED');
  assert.doesNotMatch(JSON.stringify(preview), new RegExp(previewMarker));
  assert.equal(previewFixture.made(), 0);

  const successFixture = fixture({
    response: { status: 200, ok: true, json: { sessionToken: [{ successMarker }], safe: true } },
  });
  const success = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', confirm: true, allowEmptyBody: true,
  }, successFixture.deps);
  assert.equal(success.ok, true);
  assert.equal(success.data.json.sessionToken, '<redacted>');
  assert.doesNotMatch(JSON.stringify(success), new RegExp(successMarker));

  const httpFixture = fixture({
    response: { status: 500, ok: false, json: { credentials: { nested: [httpMarker] } } },
  });
  const http = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', confirm: true, allowEmptyBody: true,
  }, httpFixture.deps);
  assert.equal(http.code, 'VERIFY_UNCLEAR');
  assert.equal(http.data.writeError.code, 'HTTP_500');
  assert.doesNotMatch(JSON.stringify(http), new RegExp(httpMarker));

  const transportFixture = fixture({
    throwError: new Error(JSON.stringify({ refresh_token: [{ transportMarker }] })),
  });
  const transport = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', confirm: true, allowEmptyBody: true,
  }, transportFixture.deps);
  assert.equal(transport.code, 'VERIFY_UNCLEAR');
  assert.doesNotMatch(JSON.stringify(transport), new RegExp(transportMarker));
});

test('confirmed raw HTTP and transport failures scrub opaque credentials from upstream errors', async () => {
  const httpSecret = 'opaque-access-value';
  const httpFixture = fixture({
    response: { status: 500, ok: false, json: { refresh_token: httpSecret } },
  });
  const httpResult = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', confirm: true, allowEmptyBody: true,
  }, httpFixture.deps);
  assert.equal(httpResult.code, 'VERIFY_UNCLEAR');
  assert.equal(httpResult.data.writeError.code, 'HTTP_500');
  assert.doesNotMatch(JSON.stringify(httpResult), new RegExp(httpSecret));
  assert.match(httpResult.remediation, /raw_request/);
  assert.doesNotMatch(httpResult.remediation, /workflow|draft|republish|triggers/i);

  const transportSecret = 'opaque-session-value';
  const transportFixture = fixture({
    throwError: new Error(`socket lost; session_token=${transportSecret}`),
  });
  const transportResult = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/widgets', confirm: true, allowEmptyBody: true,
  }, transportFixture.deps);
  assert.equal(transportResult.code, 'VERIFY_UNCLEAR');
  assert.doesNotMatch(JSON.stringify(transportResult), new RegExp(transportSecret));
});

test('raw write remediations stay endpoint-specific even for workflow-shaped HTTP codes', async () => {
  const fx = fixture({ response: { status: 409, ok: false, json: { message: 'conflict' } } });
  const result = await rawRequestTool().handler({
    locationId: 'LOC', method: 'POST', path: '/arbitrary-resource', confirm: true, allowEmptyBody: true,
  }, fx.deps);

  assert.equal(result.code, 'VERSION_CONFLICT');
  assert.match(result.remediation, /raw request|target resource|endpoint/i);
  assert.doesNotMatch(result.remediation, /workflow|draft|republish|triggers/i);
});

// host:'ai' must switch BOTH the base and the auth rail — the AI host 401s a Bearer-only
// call. Before this, AI-host endpoints were unreachable through raw_request (its guard
// rejected them), which during live cleanup looked like "object gone" when it still existed.
test('raw_request host:"ai" routes to the AI base on the AI rail', async () => {
  const seen = { railArg: undefined, callOpts: undefined };
  const deps = {
    state: { tokenFile: '/fixture/token.txt' },
    makeGw: (args) => {
      seen.railArg = args.rail;
      return { loc: 'LOC', uid: 'U', call: async (_m, _p, _b, opts) => { seen.callOpts = opts; return { status: 200, ok: true, json: { ok: true } }; } };
    },
  };
  const r = await rawRequestTool().handler(
    { locationId: 'LOC', method: 'GET', path: '/voice-ai/agents/x', host: 'ai' }, deps);
  assert.equal(r.ok, true);
  assert.equal(seen.railArg, 'ai', 'AI host must use the ai rail (token-id)');
  assert.equal(seen.callOpts?.base, 'https://services.leadconnectorhq.com');
});

test('raw_request default host stays on the workflow backend and Bearer rail', async () => {
  const seen = { railArg: 'UNSET', callOpts: 'UNSET' };
  const deps = {
    state: { tokenFile: '/fixture/token.txt' },
    makeGw: (args) => {
      seen.railArg = args.rail;
      return { loc: 'LOC', uid: 'U', call: async (_m, _p, _b, opts) => { seen.callOpts = opts; return { status: 200, ok: true, json: {} }; } };
    },
  };
  await rawRequestTool().handler({ locationId: 'LOC', method: 'GET', path: '/workflow/LOC/list' }, deps);
  assert.equal(seen.railArg, undefined, 'default must not force a rail (gateway default = jwt)');
  // The invariant is that the DEFAULT rail gets no base override -- not that callOpts is absent.
  // raw_request now always passes headers (sourceid), which the memberships surface requires on
  // every request; asserting `undefined` was pinning the implementation, not the guarantee.
  assert.equal(seen.callOpts?.base, undefined, 'default must not pass a base override');
  assert.equal(seen.callOpts?.headers?.sourceid, 'LOC', 'sourceid must carry the locationId');
});

test('raw_request names the version of the reports service on its own routes, and on no other route', async () => {
  const seen = []; const deps = { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => ({ loc: 'LOC', uid: 'U', call: async (_m, _p, _b, opts) => { seen.push(opts.headers); return { status: 200, ok: true, json: {} }; } }) };
  for (const path of ['/reporting/dashboards?locationId=LOC', '/contacts/abc?next=/reporting/']) await rawRequestTool().handler({ locationId: 'LOC', method: 'GET', path, host: 'ai' }, deps);
  assert.deepEqual(seen, [{ sourceid: 'LOC', 'X-Reporting-API-Version': '3' }, { sourceid: 'LOC' }]);
});

test('raw_request sends the name of a sitting with the AI Studio builder and with the AI of the email editor, and refuses any other session (bl-1726)', async () => {
  const seen = [], L = 'TestAccount000000001', S = '6b2ec1ff-6cdc-4e2f-81f6-000000000001', deps = { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => ({ loc: L, uid: 'U', call: async (_m, path, body) => { seen.push([path, body]); return { status: 202, ok: true, json: { message_id: 'm' } }; } }) };
  const go = (path, body) => rawRequestTool().handler({ locationId: L, method: 'POST', path, body, confirm: true, ownerUnknown: 'checked' }, deps), studio = { message: 'x', session_id: S, thread_id: 'main', alt_id: L, alt_type: 'location' }, mail = { locationId: L, query: 'x', sessionId: S };
  assert.equal((await go('/vibe-ai/projects/p1/chat', studio)).ok, true); assert.equal((await go('/email-ai/chat', mail)).ok, true); assert.deepEqual(seen, [['/vibe-ai/projects/p1/chat', studio], ['/email-ai/chat', mail]], 'word for word');
  for (const [path, body] of [['/vibe-ai/projects/p1/chat', { ...studio, session_id: 'a-name' }], ['/vibe-ai/projects/p1/edit-code', studio], ['/email-ai/chat', { ...mail, token: S }]]) { const r = await go(path, body); assert.equal(r.ok, false); assert.match(r.detail, /credential-looking/); assert.ok(!JSON.stringify(r).includes(S)); } assert.equal(seen.length, 2);
});

test('raw_request keeps the drawing of an AI by the name of its build, and deletes one talk of the email editor by its name, word for word', async () => {
  const L = 'TestAccount000000001', S = '6b2ec1ff-6cdc-4e2f-81f6-000000000001', TALK = '2W4Y6vA8cD0eF2gH4jK6', seen = [], deps = { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => ({ loc: L, uid: 'U', call: async (method, path, body) => { seen.push([method, path, body]); return { status: 200, ok: true, json: { success: true } }; } }) }, go = (o) => rawRequestTool().handler({ locationId: L, ownerUnknown: 'checked', confirm: true, ...o }, deps);
  const keep = { sessionId: S, locationId: L, action: 'keep' }, at = `/email-ai/chat?locationId=${L}&sessionId=${TALK}`, review = (body, more = {}) => go({ method: 'POST', path: '/agent-studio/vera/review', host: 'ai', body, ...more });
  // Nobody has measured what a kept drawing does to a live agent: confirm alone is not enough for "keep", for another word or for none. The exact word "discard" goes with confirm alone.
  let token; for (const body of [keep, { ...keep, action: 'Discard' }, { ...keep, action: 'publish' }, { ...keep, action: undefined }, { ...keep, action: ['discard'] }]) { const r = await review(body); assert.equal(r.code, 'SEND_CLASS_ACK_REQUIRED', JSON.stringify(body)); assert.match(r.detail, /callers or visitors can get the new version/); token ??= r.data.sendClass.ackToken; } assert.equal((await review({ ...keep, action: 'publish' }, { acknowledge: token })).code, 'SEND_CLASS_ACK_REQUIRED', 'the word for another body'); assert.equal(seen.length, 0);
  const drop = { ...keep, action: 'discard' }, d = await review(drop), a = await review(keep, { acknowledge: token }); assert.equal(d.ok, true, d.detail); const b = await go({ method: 'DELETE', path: at }); assert.equal(a.ok, true, a.detail); assert.equal(b.ok, true, b.detail); assert.deepEqual(seen.filter(([m]) => m !== 'GET'), [['POST', '/agent-studio/vera/review', drop], ['POST', '/agent-studio/vera/review', keep], ['DELETE', at, undefined]]);
  const n = seen.length; for (const o of [{ method: 'DELETE', path: `${at}x` }, { method: 'DELETE', path: `/email-ai/chat?sessionId=${S}&token=${TALK}` }, { method: 'POST', path: '/agent-studio/vera/review', host: 'ai', body: { ...keep, sessionId: TALK } }]) { const r = await go(o); assert.equal(r.ok, false); assert.match(r.detail, /credential-looking/); } assert.equal(seen.length, n);
  const first = await go({ method: 'DELETE', path: at, confirm: undefined }); assert.equal(first.ok === true && first.data?.status === 200, false, 'without confirm nothing goes'); assert.equal(seen.filter(([m]) => m === 'DELETE').length, 1);
});

test('raw_request sends the name of an email talk as HighLevel gives it, and shows it only in the answers of these two addresses (bl-1726)', async () => {
  const L = 'TestAccount000000001', S = '2W4Y6vA8cD0eF2gH4jK6', seen = [], said = { sessionId: S, templateId: 'TemplateOfOurs', traceId: 'x', transport: 'firestore' }; let json = said;
  const deps = { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => ({ loc: L, uid: 'U', call: async (_m, path, body) => { seen.push([path, body]); return { status: 200, ok: true, json }; } }) }, go = (method, path, body) => rawRequestTool().handler({ locationId: L, method, path, ...(body ? { body, confirm: true } : {}), ownerUnknown: 'checked' }, deps);
  const begun = await go('POST', '/email-ai/chat/session', { locationId: L, templateId: 'TemplateOfOurs' }); assert.deepEqual(begun.data.json, said); const mail = { locationId: L, query: 'x', sessionId: begun.data.json.sessionId }, sent = await go('POST', '/email-ai/chat', mail); assert.equal(sent.ok, true, sent.detail); assert.deepEqual(seen[1], ['/email-ai/chat', mail], 'word for word'); assert.equal(sent.data.json.sessionId, S); assert.equal((await go('GET', `/email-ai/chat?locationId=${L}&templateId=x`)).data.json.sessionId, S);
  json = { data: { ...said } }; assert.equal((await go('GET', `/email-ai/chat?locationId=${L}`)).data.json.data.sessionId, S);
  // Another address, another place in the answer, another key and another form stay hidden.
  for (const path of ['/email-ai/chatter', '/email-ai/chat/session/x', '/vibe-ai/projects/p1/chat', '/contacts/?next=/email-ai/chat', '/x/email-ai/chat']) { json = said; assert.equal((await go('GET', path)).data.json.sessionId, '<redacted>', path); }
  for (const x of [{ sessionId: `${S}x` }, { sessionId: `AKIA${S.slice(4)}` }, { sessionId: 'eyJhbGciOiJIUzI1NiJ9' + '.eyJzdWIiOiIxIn0.c2lnbmF0dXJl' }, { session: S }, { sessionToken: S }, { conversations: [{ sessionId: S }] }, { data: { inner: { sessionId: S } } }, [{ sessionId: S }]]) { json = x; const r = JSON.stringify((await go('GET', `/email-ai/chat?locationId=${L}`)).data.json); assert.ok(!r.includes(S) && !r.includes('eyJ') && !r.includes('AKIA'), r); }
});

test('raw_request names the workflow of a talk with the assistant in the header, as the builder does, and on no other route (bl-1716)', async () => {
  const seen = [], W = '6b2ec1ff-6cdc-4e2f-81f6-000000000001', L = 'TestAccount000000001', S = `v3-${W}-${L}`, deps = { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => ({ loc: L, uid: 'U', call: async (_m, _p, _b, opts) => { seen.push(opts.headers['x-workflow-id']); return { status: 200, ok: true, json: {} }; } }) };
  const go = (path, body) => rawRequestTool().handler({ locationId: L, method: 'POST', path, body, confirm: true, ownerUnknown: 'checked' }, deps);
  await go(`/workflow/${L}/v3/ai/message`, { sessionId: S, messages: [] }); await go(`/workflow/${L}/v3/ai/message`, { messages: [] }); await go(`/workflow/${L}/${W}/x`, { sessionId: S }); assert.deepEqual(seen, [W, undefined, undefined]);
  const other = await go(`/workflow/${L}/v3/ai/message`, { sessionId: `v3-${W}-TestAccount000000002`, messages: [] }); assert.deepEqual([other.ok, seen.length], [false, 3]); assert.match(other.detail, /another sub-account/);
});
