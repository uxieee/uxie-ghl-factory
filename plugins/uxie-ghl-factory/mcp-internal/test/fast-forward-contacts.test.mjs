import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
// w7: these cases preview and publish in one process. The minimum age (20 s, a same-turn refusal) is lowered for them.
setPublishMinAgeForTests(0);
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';

const fastForwardTool = () => TOOLS.find((candidate) => candidate.name === 'fast_forward_contacts');
// bl-946: a confirmed fast-forward is two calls now. The first returns the confirmation token; the second presents it.
const ffHandler = async (args, deps) => {
  const handler = fastForwardTool().handler;
  if (args.confirm !== true || args.confirmationToken !== undefined) return handler(args, deps);
  const first = await handler(args, deps);
  if (!first.data?.confirmationToken) return first;
  return handler({ ...args, confirmationToken: first.data.confirmationToken }, deps);
};

function depsFixture({
  rows = [], getFailure = null, postFailure = null, throwAfterPostApply = false,
  workflowStatus = 'published', moveOnPost = true, templates, docFails = false,
} = {}) {
  const calls = [];
  let made = 0;
  rows = [...rows];
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET' && path.includes('/details-by-step?')) {
        if (getFailure) return getFailure;
        const query = new URLSearchParams(path.split('?')[1]);
        const skip = Number(query.get('skip'));
        const limit = Number(query.get('limit'));
        return {
          status: 200,
          ok: true,
          json: { totalCount: rows.length, rows: rows.slice(skip, skip + limit) },
        };
      }
      if (method === 'GET' && path === '/workflow/LOC/WID' && docFails) {
        const how = docFails === true ? '503' : docFails(calls.filter((c) => c.method === 'GET' && c.path === path).length);
        if (how === 'throw') throw new Error('fetch failed');
        if (how) return how === 'blank' ? { status: 200, ok: true, json: {} } : { status: 503, ok: false, json: {} };
      }
      if (method === 'GET' && path === '/workflow/LOC/WID') return { status: 200, ok: true, json: { status: workflowStatus, ...(templates ? { workflowData: { templates } } : {}) } };
      if (method === 'POST' && path.includes('/requeue-stuck-statuses/')) {
        if (throwAfterPostApply) throw new Error('transport lost after requeue applied');
        if (postFailure) return postFailure;
        // a published workflow releases the requeued ids from the step; a draft (bl-314) accepts and moves nobody
        if (moveOnPost && workflowStatus === 'published') rows = rows.filter((row) => !body.statusIds.includes(row._id));
        return { status: 200, ok: true, json: { queued: body.statusIds } };
      }
      return { status: 404, ok: false, json: { message: 'unstubbed' } };
    },
  };
  return {
    calls,
    made: () => made,
    deps: {
      state: { tokenFile: '/fixture/token.txt', allowedLocations: new Set(['LOC']) },
      makeGw: () => { made++; return gw; },
      sleep: async () => {},
    },
  };
}

// The roster pages read BEFORE the requeue POST (the bl-314 read-back after it is asserted on its own).
const rosterPagesBeforeWrite = (calls) => {
  const post = calls.findIndex(({ method }) => method === 'POST');
  return (post === -1 ? calls : calls.slice(0, post))
    .filter(({ path }) => path.includes('/details-by-step?')).map(({ path }) => path.match(/[?&]skip=(\d+)/)[1]);
};

const request = (selector, extra = {}) => ({
  locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', ...selector, ...extra,
});

async function previewFor(selector, rows) {
  const fixture = depsFixture({ rows });
  const result = await ffHandler(request(selector), fixture.deps);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  return { result, fixture };
}

test('fast_forward_contacts is registered with an optional previewToken', async () => {
  assert.ok(fastForwardTool(), 'fast_forward_contacts must exist');
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, { state: {}, makeGw: () => { throw new Error('unused'); } }, [fastForwardTool()]);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    assert.ok(listed.tools[0].inputSchema.properties.previewToken,
      'previewToken must be a declared MCP input, not an unknown passthrough field');
    assert.equal(listed.tools[0].inputSchema.properties.previewToken.type, 'string');
    assert.equal(listed.tools[0].inputSchema.required.includes('previewToken'), false);
  } finally {
    await client.close();
  }
});

test('fast_forward_contacts rejects zero, multiple, false, and empty selectors before account access', async () => {
  const invalidSelectors = [
    {},
    { contactId: '' },
    { statusIds: [] },
    { all: false },
    { contactId: 'CONTACT_1', all: true },
    { contactId: 'CONTACT_1', statusIds: ['STATUS_1'] },
    { statusIds: ['STATUS_1'], all: true },
    { contactId: '', all: true },
    { statusIds: [], all: true },
    { contactId: 'CONTACT_1', all: false },
  ];

  for (const selector of invalidSelectors) {
    const fixture = depsFixture();
    const result = await ffHandler({
      locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', ...selector,
    }, fixture.deps);

    assert.equal(result.ok, false, JSON.stringify(selector));
    assert.equal(result.code, 'VALIDATION_FAILED', JSON.stringify(selector));
    assert.equal(fixture.made(), 0, JSON.stringify(selector));
    assert.equal(fixture.calls.length, 0, JSON.stringify(selector));
  }
});

test('fast_forward_contacts preview walks every parked page and never writes', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    _id: `STATUS_${index + 1}`,
    contactId: `CONTACT_${index + 1}`,
  }));
  const fixture = depsFixture({ rows });
  const result = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', all: true,
  }, fixture.deps);

  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(result.data.preview.count, 51);
  assert.match(result.remediation, /confirm:true and .*previewToken/, 'without the token the next call is refused');
  assert.deepEqual(result.data.preview.statusIds, rows.map((row) => row._id));
  assert.match(result.data.preview.previewToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(result.data.preview.samples.statusIds, rows.slice(0, 10).map((row) => row._id));
  assert.deepEqual(result.data.preview.samples.contactIds, rows.slice(0, 10).map((row) => row.contactId));
  assert.deepEqual(
    rosterPagesBeforeWrite(fixture.calls),
    ['0', '50'],
  );
  assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
});

test('fast_forward_contacts preview resolves contact and status selectors read-only', async () => {
  const rows = [
    { _id: 'STATUS_1', contactId: 'CONTACT_OTHER' },
    { _id: 'STATUS_2', contactId: 'CONTACT_TARGET' },
    { _id: 'STATUS_3', contactId: 'CONTACT_TARGET' },
  ];

  const byContact = depsFixture({ rows });
  const contactResult = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', contactId: 'CONTACT_TARGET',
  }, byContact.deps);
  assert.equal(contactResult.code, 'CONFIRM_REQUIRED');
  assert.equal(contactResult.data.preview.count, 2);
  assert.deepEqual(contactResult.data.preview.statusIds, ['STATUS_2', 'STATUS_3']);
  assert.match(contactResult.data.preview.previewToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(contactResult.data.preview.samples.statusIds, ['STATUS_2', 'STATUS_3']);
  assert.deepEqual(contactResult.data.preview.samples.contactIds, ['CONTACT_TARGET', 'CONTACT_TARGET']);
  assert.equal(byContact.calls.some(({ method }) => method === 'POST'), false);

  const byStatus = depsFixture({ rows });
  const statusResult = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', statusIds: ['STATUS_1', 'STATUS_3'],
  }, byStatus.deps);
  assert.equal(statusResult.code, 'CONFIRM_REQUIRED');
  assert.equal(statusResult.data.preview.count, 2);
  assert.deepEqual(statusResult.data.preview.statusIds, ['STATUS_1', 'STATUS_3']);
  assert.match(statusResult.data.preview.previewToken, /^[a-f0-9]{64}$/);
  assert.deepEqual(statusResult.data.preview.samples.statusIds, ['STATUS_1', 'STATUS_3']);
  assert.deepEqual(statusResult.data.preview.samples.contactIds, ['CONTACT_OTHER', 'CONTACT_TARGET']);
  assert.equal(byStatus.calls.some(({ method }) => method === 'POST'), false);
});

test('confirmed fast-forward requeues exact workflow-status ULIDs and reports attempted and moved IDs', async () => {
  const rows = [
    { _id: 'STATUS_ULID_1', contactId: 'CONTACT_1' },
    { _id: 'STATUS_ULID_2', contactId: 'CONTACT_2' },
  ];
  const selector = { statusIds: ['STATUS_ULID_1', 'STATUS_ULID_2'] };
  const preview = await previewFor(selector, rows);
  const fixture = depsFixture({ rows });
  const result = await ffHandler({
    locationId: 'LOC',
    workflowId: 'WID',
    stepId: 'STEP',
    ...selector,
    previewToken: preview.result.data.preview.previewToken,
    confirm: true,
  }, fixture.deps);

  assert.equal(result.ok, true);
  assert.equal(result.data.moved, 2);
  assert.deepEqual(result.data.statusIds, ['STATUS_ULID_1', 'STATUS_ULID_2']);
  assert.deepEqual(result.data.statusIdsAttempted, ['STATUS_ULID_1', 'STATUS_ULID_2']);
  assert.deepEqual(result.data.statusIdsMoved, ['STATUS_ULID_1', 'STATUS_ULID_2']);
  assert.deepEqual(fixture.calls.find(({ method }) => method === 'POST'), {
    method: 'POST',
    path: '/workflow/LOC/WID/requeue-stuck-statuses/STEP',
    body: {
      actionFrom: { userId: 'USER', channel: 'web_app', source: 'action_stats_page' },
      statusIds: ['STATUS_ULID_1', 'STATUS_ULID_2'],
    },
  });
  assert.equal(result.data.partialProgress.write.acknowledged, true);
  assert.equal(result.data.partialProgress.write.ambiguous, false);
});

test('confirmed statusIds resolve the same current parked set as preview when live and stale IDs are mixed', async () => {
  const rows = [
    { _id: 'STATUS_LIVE', contactId: 'CONTACT_LIVE' },
    { _id: 'STATUS_OTHER', contactId: 'CONTACT_OTHER' },
  ];
  const args = {
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP',
    statusIds: ['STATUS_LIVE', 'STATUS_STALE'],
  };
  const previewFixture = depsFixture({ rows });
  const preview = await ffHandler(args, previewFixture.deps);
  const confirmFixture = depsFixture({ rows });
  const confirmed = await ffHandler({
    ...args, confirm: true, previewToken: preview.data.preview.previewToken,
  }, confirmFixture.deps);

  assert.equal(preview.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(preview.data.preview.samples.statusIds, ['STATUS_LIVE']);
  assert.equal(confirmed.ok, true);
  assert.deepEqual(confirmed.data.statusIdsAttempted, preview.data.preview.statusIds);
  assert.deepEqual(confirmed.data.statusIdsMoved, ['STATUS_LIVE']);
  assert.deepEqual(confirmFixture.calls.find(({ method }) => method === 'POST').body.statusIds, ['STATUS_LIVE']);
});

test('statusIds preview exposes the full resolved set even when samples are truncated', async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    _id: `STATUS_${index + 1}`,
    contactId: `CONTACT_${index + 1}`,
  }));
  const statusIds = [...rows.map((row) => row._id), 'STATUS_STALE'];
  const previewFixture = depsFixture({ rows });
  const preview = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', statusIds,
  }, previewFixture.deps);
  const confirmFixture = depsFixture({ rows });
  const confirmed = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', statusIds, confirm: true,
    previewToken: preview.data.preview.previewToken,
  }, confirmFixture.deps);

  assert.equal(preview.data.preview.samples.statusIds.length, 10);
  assert.deepEqual(preview.data.preview.statusIds, rows.map((row) => row._id));
  assert.deepEqual(confirmed.data.statusIdsAttempted, preview.data.preview.statusIds);
});

test('confirmed stale-only statusIds resolve empty and do not POST', async () => {
  const rows = [{ _id: 'STATUS_OTHER', contactId: 'CONTACT_OTHER' }];
  const preview = await previewFor({ statusIds: ['STATUS_STALE'] }, rows);
  const fixture = depsFixture({ rows });
  const result = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP',
    statusIds: ['STATUS_STALE'], confirm: true,
    previewToken: preview.result.data.preview.previewToken,
  }, fixture.deps);

  assert.equal(result.ok, true);
  assert.equal(result.data.moved, 0);
  assert.deepEqual(result.data.statusIdsAttempted, []);
  assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
});

test('confirmed all selector walks every 50-row page before one exact requeue', async () => {
  const rows = Array.from({ length: 51 }, (_, index) => ({
    _id: `STATUS_${index + 1}`,
    contactId: `CONTACT_${index + 1}`,
  }));
  const preview = await previewFor({ all: true }, rows);
  const fixture = depsFixture({ rows });
  const result = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', all: true, confirm: true,
    previewToken: preview.result.data.preview.previewToken,
  }, fixture.deps);

  assert.equal(result.ok, true);
  assert.equal(result.data.moved, 51);
  assert.deepEqual(result.data.statusIdsAttempted, rows.map((row) => row._id));
  assert.deepEqual(result.data.statusIdsMoved, rows.map((row) => row._id));
  // bl-946: the gate's first call reads the roster too; the pages read immediately before the write are the ones that count.
  assert.deepEqual(
    rosterPagesBeforeWrite(fixture.calls).slice(-2),
    ['0', '50'],
  );
  assert.equal(fixture.calls.filter(({ method }) => method === 'POST').length, 1);
});

test('requeue applied then transport throws is an urgent ambiguous failure, never a bare success', async () => {
  const rows = [{ _id: 'STATUS_ULID_1', contactId: 'CONTACT_1' }];
  const preview = await previewFor({ statusIds: ['STATUS_ULID_1'] }, rows);
  const fixture = depsFixture({
    rows,
    throwAfterPostApply: true,
  });
  const result = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', statusIds: ['STATUS_ULID_1'], confirm: true,
    previewToken: preview.result.data.preview.previewToken,
  }, fixture.deps);

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.match(result.detail, /0 of 1 have left the step, 1 still stand at it/);
  assert.match(result.remediation, /^Read first: get_contacts_at_step \{"locationId":"LOC","workflowId":"WID","stepId":"STEP"\}\. Do not send the write again before it\./);
  assert.match(result.remediation, /STATUS_ULID_1/);
  assert.match(result.remediation, /CONTACT_1/);
  assert.match(result.remediation, /runtime logs/i);
  assert.doesNotMatch(result.remediation, /draft|republish/i);
  assert.equal(result.data.moved, 0);
  assert.deepEqual(result.data.statusIdsAttempted, ['STATUS_ULID_1']);
  assert.deepEqual(result.data.statusIdsStillParked, ['STATUS_ULID_1']);
  assert.equal(result.data.partialProgress.write.attempted, true);
  assert.equal(result.data.partialProgress.write.acknowledged, false);
  assert.equal(result.data.partialProgress.write.ambiguous, true);
});

test('a move that ends in 503 or without an answer: a read decides, and nothing is sent twice', async () => {
  const rows = [{ _id: 'STATUS_1', contactId: 'CONTACT_1' }, { _id: 'STATUS_2', contactId: 'CONTACT_2' }];
  const { previewToken } = (await previewFor({ all: true }, rows)).result.data.preview;
  // left: who stands at the step after the move; 'fails' / 'blank': the read after it cannot be used
  const move = async (left, status) => {
    let sent = 0;
    const fixture = depsFixture({ rows }); const inner = fixture.deps.makeGw().call;
    const call = async (method, path, body) => {
      if (method === 'POST') { sent += 1; if (!status) throw new Error('fetch failed'); return { ok: false, status, json: { message: 'upstream' } }; }
      if (!sent || !path.includes('/details-by-step?')) return inner(method, path, body);
      if (left === 'fails') return { ok: false, status: 502, json: {} };
      return { ok: true, status: 200, json: left === 'blank' ? {} : { totalCount: left.length, rows: left } };
    };
    const r = await ffHandler(request({ all: true }, { confirm: true, previewToken }), { ...fixture.deps, makeGw: () => ({ call, loc: 'LOC', uid: 'USER' }) });
    assert.equal(sent, 1);
    return r;
  };
  for (const status of [503, 500, null]) {
    const all = await move([], status);
    assert.equal(all.ok, true, JSON.stringify(all)); assert.equal(all.data.moved, 2); assert.equal(all.data.answer, 'saved'); assert.equal(all.data.writeAnswer, status ?? 'no answer');
    const some = await move([rows[1]], status);
    assert.equal(some.code, 'VERIFY_UNCLEAR'); assert.equal(some.data.moved, 1); assert.deepEqual(some.data.statusIdsStillParked, ['STATUS_2']); assert.match(some.detail, /1 of 2 have left the step, 1 still stand at it/);
    const none = await move(rows, status);
    assert.equal(none.code, 'VERIFY_UNCLEAR', 'also when nobody has left yet: the move can come late'); assert.equal(none.data.answer, 'unclear'); assert.equal(none.data.nextRead.tool, 'get_contacts_at_step');
    for (const bad of ['fails', 'blank']) { const r = await move(bad, status); assert.equal(r.code, 'VERIFY_UNCLEAR', bad); assert.equal(r.data.moved, null); assert.doesNotMatch(r.detail, /have left the step/); }
  }
});

test('ambiguous fast-forward recursively scrubs credential-looking parked identities in the direct handler', async () => {
  const parkedStatusCredential = 'eyJhbGciOiJIUzI1NiJ9.parked-status-credential-fixture.signature';
  const parkedContactCredential = 'eyJhbGciOiJIUzI1NiJ9.parked-contact-credential-fixture.signature';
  const rows = [{ _id: parkedStatusCredential, contactId: parkedContactCredential }];
  const preview = await previewFor({ all: true }, rows);
  const fixture = depsFixture({ rows, throwAfterPostApply: true });

  const result = await ffHandler(request({ all: true }, {
    confirm: true,
    previewToken: preview.result.data.preview.previewToken,
  }), fixture.deps);

  const serialized = JSON.stringify(result);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.doesNotMatch(serialized, new RegExp(parkedStatusCredential.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(serialized, new RegExp(parkedContactCredential.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(serialized, /<redacted>/);
});

test('ambiguous fast-forward scrubs credential-looking parked identities through real MCP tools/call', async () => {
  const parkedStatusCredential = 'eyJhbGciOiJIUzI1NiJ9.mcp-status-credential-fixture.signature';
  const parkedContactCredential = 'eyJhbGciOiJIUzI1NiJ9.mcp-contact-credential-fixture.signature';
  const fixture = depsFixture({
    rows: [{ _id: parkedStatusCredential, contactId: parkedContactCredential }],
    throwAfterPostApply: true,
  });
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, fixture.deps, [fastForwardTool()]);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const previewResult = await client.callTool({
      name: 'fast_forward_contacts',
      arguments: request({ all: true }),
    });
    const previewContract = JSON.parse(previewResult.content[0].text);
    // bl-946: a confirmed call is two calls: the first returns the confirmation token, the second presents it.
    const tokenResult = await client.callTool({
      name: 'fast_forward_contacts',
      arguments: request({ all: true }, {
        confirm: true,
        previewToken: previewContract.data.preview.previewToken,
      }),
    });
    const confirmationToken = JSON.parse(tokenResult.content[0].text).data.confirmationToken;
    const confirmedResult = await client.callTool({
      name: 'fast_forward_contacts',
      arguments: request({ all: true }, {
        confirm: true,
        previewToken: previewContract.data.preview.previewToken,
        confirmationToken,
      }),
    });
    const serialized = JSON.stringify(confirmedResult);
    const contract = JSON.parse(confirmedResult.content[0].text);
    assert.equal(contract.ok, false);
    assert.equal(contract.code, 'VERIFY_UNCLEAR');
    assert.equal(serialized.includes(parkedStatusCredential), false);
    assert.equal(serialized.includes(parkedContactCredential), false);
    assert.match(serialized, /<redacted>/);
  } finally {
    await client.close();
  }
});

test('malformed selected parked rows fail closed before preview hashing or confirmation writes', async () => {
  const scenarios = [
    { label: 'all selector', selector: { all: true }, rows: [null] },
    {
      label: 'contact selector',
      selector: { contactId: 'CONTACT_TARGET' },
      rows: [{ _id: '   ', contactId: 'CONTACT_TARGET' }],
    },
    {
      label: 'status selector',
      selector: { statusIds: ['STATUS_TARGET'] },
      rows: [{ _id: 'STATUS_TARGET', contactId: '' }],
    },
  ];

  for (const scenario of scenarios) {
    for (const confirmation of [false, true]) {
      const fixture = depsFixture({ rows: scenario.rows });
      const result = await ffHandler(request(scenario.selector, confirmation ? {
        confirm: true,
        previewToken: '0'.repeat(64),
      } : {}), fixture.deps);

      assert.equal(result.ok, false, `${scenario.label} confirm=${confirmation}`);
      assert.equal(result.code, 'VALIDATION_FAILED', `${scenario.label} confirm=${confirmation}`);
      assert.match(result.detail, /malformed.*parked/i, `${scenario.label} confirm=${confirmation}`);
      assert.equal(JSON.stringify(result).includes('"statusIds":[null]'), false);
      assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false,
        `${scenario.label} confirm=${confirmation}`);
    }
  }
});

test('preview maps structured details-by-step HTTP failures through the stable HTTP contract', async () => {
  const cases = [
    { status: 401, code: 'TOKEN_EXPIRED' },
    { status: 422, code: 'VALIDATION_FAILED' },
    { status: 429, code: 'RATE_LIMITED' },
  ];
  for (const scenario of cases) {
    const fixture = depsFixture({
      getFailure: { status: scenario.status, ok: false, json: { message: 'preview rejected' } },
    });
    const result = await ffHandler({
      locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', all: true,
    }, fixture.deps);

    assert.equal(result.ok, false, String(scenario.status));
    assert.equal(result.code, scenario.code, String(scenario.status));
    assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
  }
});

test('requeue maps known HTTP failures without marking the responded write ambiguous', async () => {
  const cases = [
    { status: 401, code: 'TOKEN_EXPIRED' },
    { status: 422, code: 'VALIDATION_FAILED' },
    { status: 429, code: 'RATE_LIMITED' },
  ];
  for (const scenario of cases) {
    const rows = [{ _id: 'STATUS_1', contactId: 'CONTACT_1' }];
    const preview = await previewFor({ statusIds: ['STATUS_1'] }, rows);
    const fixture = depsFixture({
      rows,
      postFailure: { status: scenario.status, ok: false, json: { message: 'requeue rejected' } },
    });
    const result = await ffHandler({
      locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', statusIds: ['STATUS_1'], confirm: true,
      previewToken: preview.result.data.preview.previewToken,
    }, fixture.deps);

    assert.equal(result.ok, false, String(scenario.status));
    assert.equal(result.code, scenario.code, String(scenario.status));
    assert.equal(result.data.partialProgress.write.attempted, true, String(scenario.status));
    assert.equal(result.data.partialProgress.write.acknowledged, false, String(scenario.status));
    assert.equal(result.data.partialProgress.write.ambiguous, false, String(scenario.status));
  }
});

test('preview token is stable across parked-row response order and binds selector scope', async () => {
  const rows = [
    { _id: 'STATUS_2', contactId: 'CONTACT_2' },
    { _id: 'STATUS_1', contactId: 'CONTACT_1' },
  ];
  const first = await previewFor({ all: true }, rows);
  const reordered = await previewFor({ all: true }, [...rows].reverse());
  const otherStep = depsFixture({ rows });
  const other = await ffHandler({
    locationId: 'LOC', workflowId: 'WID', stepId: 'OTHER_STEP', all: true,
  }, otherStep.deps);

  assert.equal(first.result.data.preview.previewToken, reordered.result.data.preview.previewToken);
  assert.notEqual(first.result.data.preview.previewToken, other.data.preview.previewToken);
});

test('confirm refuses missing or tampered preview tokens with a fresh read-only preview', async () => {
  const rows = [{ _id: 'STATUS_1', contactId: 'CONTACT_1' }];
  for (const previewToken of [undefined, 'tampered']) {
    const fixture = depsFixture({ rows });
    const result = await ffHandler(request(
      { statusIds: ['STATUS_1'] },
      { confirm: true, ...(previewToken ? { previewToken } : {}) },
    ), fixture.deps);

    assert.equal(result.ok, false);
    assert.equal(result.code, 'PREVIEW_STALE');
    assert.deepEqual(result.data.preview.statusIds, ['STATUS_1']);
    assert.match(result.data.preview.previewToken, /^[a-f0-9]{64}$/);
    assert.match(result.remediation, /reconfirm|confirm/i);
    assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
  }
});

test('all:true token goes stale when a new parked enrollment appears', async () => {
  const before = [{ _id: 'STATUS_1', contactId: 'CONTACT_1' }];
  const preview = await previewFor({ all: true }, before);
  const fixture = depsFixture({ rows: [
    ...before,
    { _id: 'STATUS_2', contactId: 'CONTACT_2' },
  ] });
  const result = await ffHandler(request({ all: true }, {
    confirm: true, previewToken: preview.result.data.preview.previewToken,
  }), fixture.deps);

  assert.equal(result.code, 'PREVIEW_STALE');
  assert.deepEqual(result.data.preview.statusIds, ['STATUS_1', 'STATUS_2']);
  assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
});

test('contact token goes stale when the selected enrollment or contact association changes', async () => {
  const preview = await previewFor(
    { contactId: 'CONTACT_TARGET' },
    [{ _id: 'STATUS_1', contactId: 'CONTACT_TARGET' }],
  );
  const fixture = depsFixture({
    rows: [{ _id: 'STATUS_1', contactId: 'CONTACT_OTHER' }],
  });
  const result = await ffHandler(request({ contactId: 'CONTACT_TARGET' }, {
    confirm: true, previewToken: preview.result.data.preview.previewToken,
  }), fixture.deps);

  assert.equal(result.code, 'PREVIEW_STALE');
  assert.deepEqual(result.data.preview.statusIds, []);
  assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
});

test('statusIds token goes stale when the requested live/stale resolution changes', async () => {
  const selector = { statusIds: ['STATUS_1', 'STATUS_2'] };
  const preview = await previewFor(selector, [
    { _id: 'STATUS_1', contactId: 'CONTACT_1' },
    { _id: 'STATUS_2', contactId: 'CONTACT_2' },
  ]);
  const fixture = depsFixture({ rows: [{ _id: 'STATUS_1', contactId: 'CONTACT_1' }] });
  const result = await ffHandler(request(selector, {
    confirm: true, previewToken: preview.result.data.preview.previewToken,
  }), fixture.deps);

  assert.equal(result.code, 'PREVIEW_STALE');
  assert.deepEqual(result.data.preview.statusIds, ['STATUS_1']);
  assert.equal(fixture.calls.some(({ method }) => method === 'POST'), false);
});

test('duplicate requested statusIds are deduplicated in first-occurrence order before preview and POST', async () => {
  const rows = [
    { _id: 'STATUS_1', contactId: 'CONTACT_1' },
    { _id: 'STATUS_2', contactId: 'CONTACT_2' },
  ];
  const selector = { statusIds: ['STATUS_2', 'STATUS_1', 'STATUS_2', 'STATUS_1'] };
  const preview = await previewFor(selector, rows);
  assert.equal(preview.result.data.preview.count, 2);
  assert.deepEqual(preview.result.data.preview.statusIds, ['STATUS_2', 'STATUS_1']);

  const fixture = depsFixture({ rows });
  const result = await ffHandler(request(selector, {
    confirm: true, previewToken: preview.result.data.preview.previewToken,
  }), fixture.deps);
  assert.equal(result.ok, true);
  assert.equal(result.data.moved, 2);
  assert.deepEqual(result.data.statusIdsAttempted, ['STATUS_2', 'STATUS_1']);
  assert.deepEqual(fixture.calls.find(({ method }) => method === 'POST').body.statusIds, ['STATUS_2', 'STATUS_1']);
});

// bl-314 (reported on a client account 2026-09-29): on a DRAFT workflow GHL accepts the requeue and moves nobody.
test('bl-314: a draft is warned in the preview, and moved counts only what a re-read shows has left the step', async () => {
  const rows = [{ _id: 'S1', contactId: 'C1' }, { _id: 'S2', contactId: 'C2' }];
  const selector = { statusIds: ['S1', 'S2'] };
  const pv = depsFixture({ rows, workflowStatus: 'draft' });
  const preview = await ffHandler(request(selector), pv.deps);
  assert.match(preview.data.preview.warning, /'draft', not published/);
  const fx = depsFixture({ rows, workflowStatus: 'draft' });
  const r = await ffHandler(request(selector, { confirm: true, previewToken: preview.data.preview.previewToken }), fx.deps);
  assert.equal(r.ok, true);
  assert.equal(r.data.moved, 0, 'GHL accepted but nobody left the step');
  assert.deepEqual(r.data.statusIdsStillParked, ['S1', 'S2']);
  assert.equal(r.data.verified, true);
  assert.match(r.data.note, /GHL accepted 2 but 2 still sit at this step/);
  assert.ok(fx.calls.filter(({ path }) => path.includes('/details-by-step?')).length > 1, 'the step was re-read after the write');
});

test('bl-314 CONTROL: a published workflow reports the ids that really left, with no warning', async () => {
  const rows = [{ _id: 'S1', contactId: 'C1' }];
  const templates = [{ id: 'STEP', type: 'wait' }];
  const pv = depsFixture({ rows, templates });
  const preview = await ffHandler(request({ statusIds: ['S1'] }), pv.deps);
  assert.equal(preview.data.preview.warning, undefined);
  const fx = depsFixture({ rows, templates });
  const r = await ffHandler(request({ statusIds: ['S1'] }, { confirm: true, previewToken: preview.data.preview.previewToken }), fx.deps);
  assert.deepEqual([r.data.moved, r.data.statusIdsMoved, r.data.statusIdsStillParked, r.data.verified], [1, ['S1'], [], true]);
  // A workflow that shows no steps at all: moved, and said that nobody knows what the step is.
  const empty = await ffHandler(request({ statusIds: ['S1'] }), depsFixture({ rows }).deps);
  assert.match(empty.data.preview.warning, /not known if this step is a message/);
});

test('bl-314: a failed re-read reports moved as unverified, never as the attempted count', async () => {
  const rows = [{ _id: 'S1', contactId: 'C1' }];
  const pv = depsFixture({ rows });
  const preview = await ffHandler(request({ statusIds: ['S1'] }), pv.deps);
  const fx = depsFixture({ rows });
  let posted = false;
  const call = fx.deps.makeGw().call;
  const gw = { loc: 'LOC', uid: 'USER', call: async (m, p, b) => {
    if (m === 'POST') posted = true;
    if (posted && m === 'GET' && p.includes('/details-by-step?')) return { status: 500, ok: false, json: { message: 'down' } };
    return call(m, p, b);
  } };
  const r = await ffHandler(request({ statusIds: ['S1'] }, { confirm: true, previewToken: preview.data.preview.previewToken }),
    { ...fx.deps, makeGw: () => gw });
  assert.equal(r.data.verified, false);
  assert.equal(r.data.moved, 0);
  assert.match(r.data.note, /moved is unverified/);
});

// 2026-11-18 (repo owner): the bl-946 token is gone. The roster previewToken still binds the move to the exact parked roster the preview
// saw (a correctness check, not a yes): with it and confirm:true, one call moves them once.
test('2026-11-18: fast-forward with the roster preview token and confirm:true moves them once, with no confirmation token', async () => {
  const rows = [{ _id: 'STATUS_A', contactId: 'C_A' }];
  const selector = { statusIds: ['STATUS_A'] };
  const preview = await previewFor(selector, rows);
  const base = { locationId: 'LOC', workflowId: 'WID', stepId: 'STEP', ...selector, previewToken: preview.result.data.preview.previewToken };
  const fixture = depsFixture({ rows });
  const out = await fastForwardTool().handler({ ...base, confirm: true }, fixture.deps);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(fixture.calls.filter(({ method }) => method === 'POST').length, 1, 'one call requeues once');
});

// ── a message that waits for the send window (bl-494, bl-742) ──
// HighLevel moves a contact to the NEXT step. At an email or an SMS that means: the message is never sent, and no log row says so.
const at = (type, name = 'The step') => [{ id: 'STEP', type, name }, { id: 'AFTER', type: 'add_contact_tag', name: 'After' }];
const row = (n, status, more) => ({ _id: `STATUS_${n}`, contactId: `CONTACT_${n}`, currentStepId: 'STEP', ...(status ? { status } : {}), ...more });
const posts = (fixture) => fixture.calls.filter(({ method }) => method === 'POST').map(({ body }) => body.statusIds);
/** Preview, then confirm with its token. */
const move = async (options, selector = { all: true }, more = {}) => {
  const preview = await ffHandler(request(selector, more), depsFixture(options).deps);
  assert.equal(preview.code, 'CONFIRM_REQUIRED', JSON.stringify(preview));
  const fixture = depsFixture(options);
  const result = await ffHandler(request(selector, { ...more, confirm: true, previewToken: preview.data.preview.previewToken }), fixture.deps);
  return { preview, result, sent: posts(fixture) };
};

for (const [bl, type, word] of [['bl-494', 'email', 'an email'], ['bl-742', 'sms', 'an SMS']]) {
  test(`${bl}: parked at ${word} in wait_window_time → refused, "this message would be skipped, not sent"`, async () => {
    const { preview, result, sent } = await move({ rows: [row(1, 'wait_window_time')], templates: at(type, 'Day 1') }, { contactId: 'CONTACT_1' });
    assert.equal(result.ok, false); assert.equal(result.code, 'VALIDATION_FAILED'); assert.deepEqual(sent, []);
    assert.match(result.detail, new RegExp(`1 of 1 .*${type} "Day 1".*send window.*this message would be skipped, not sent\\. Nobody was moved`));
    assert.match(result.remediation, /HighLevel sends it when the window opens.*skipHeldMessage:true/);
    assert.deepEqual(result.data.heldMessages, [{ statusId: 'STATUS_1', contactId: 'CONTACT_1', stepId: 'STEP', channel: type }]);
    assert.match(preview.detail, /this message would be skipped, not sent/); assert.deepEqual(preview.data.preview.heldMessages, { count: 1, channel: type }); assert.match(preview.remediation, /skipHeldMessage:true/);
  });
}

test('skipHeldMessage:true → moves, and the answer lists each message that will not be sent', async () => {
  const options = { rows: [row(1, 'wait_window_time'), row(2, 'wait_window_time')], templates: at('sms') };
  const { preview, result, sent } = await move(options, { all: true }, { skipHeldMessage: true });
  assert.equal(result.ok, true, JSON.stringify(result)); assert.deepEqual(sent, [['STATUS_1', 'STATUS_2']]); assert.match(preview.detail, /2 of 2.*skipped, not sent/);
  assert.deepEqual(result.data.messagesNotSent, [1, 2].map((n) => ({ statusId: `STATUS_${n}`, contactId: `CONTACT_${n}`, stepId: 'STEP', channel: 'sms' })));
  // The token of a preview without the flag fits: that preview named the messages.
  const plain = await ffHandler(request({ all: true }), depsFixture(options).deps); const fixture = depsFixture(options);
  assert.equal((await ffHandler(request({ all: true }, { confirm: true, skipHeldMessage: true, previewToken: plain.data.preview.previewToken }), fixture.deps)).ok, true); assert.equal(posts(fixture).length, 1);
  // Who still stands at the step keeps the message.
  const stays = await move({ ...options, moveOnPost: false }, { all: true }, { skipHeldMessage: true });
  assert.equal(stays.result.data.moved, 0); assert.equal('messagesNotSent' in stays.result.data, false);
});

test('a move without a clear answer also names the messages', async () => {
  const options = { rows: [row(1, 'wait_window_time')], templates: at('email') };
  const lost = await move({ ...options, throwAfterPostApply: true }, { all: true }, { skipHeldMessage: true });
  assert.equal(lost.result.code, 'VERIFY_UNCLEAR'); assert.equal(lost.result.data.heldMessages.length, 1);
  const { previewToken } = lost.preview.data.preview; const fixture = depsFixture(options); const inner = fixture.deps.makeGw().call;
  const call = async (method, path, body) => { const r = await inner(method, path, body); return method === 'POST' ? { ok: false, status: 503, json: {} } : r; };
  const saved = await ffHandler(request({ all: true }, { confirm: true, skipHeldMessage: true, previewToken }), { ...fixture.deps, makeGw: () => ({ call, loc: 'LOC', uid: 'USER' }) });
  assert.equal(saved.ok, true, JSON.stringify(saved)); assert.equal(saved.data.messagesNotSent.length, 1);
  // Accepted, and the step cannot be read afterwards: the message counts as lost.
  const blind = depsFixture(options); const ask = blind.deps.makeGw().call; let moved = false;
  const half = async (method, path, body) => { if (moved && path.includes('/details-by-step?')) return { ok: false, status: 502, json: {} }; moved ||= method === 'POST'; return ask(method, path, body); };
  const unread = await ffHandler(request({ all: true }, { confirm: true, skipHeldMessage: true, previewToken }), { ...blind.deps, makeGw: () => ({ call: half, loc: 'LOC', uid: 'USER' }) });
  assert.equal(unread.data.verified, false); assert.equal(unread.data.messagesNotSent.length, 1);
});

test('parked at a normal wait → works as before', async () => {
  for (const [type, status] of [['wait', 'wait_time'], ['wait', 'wait_window_time'], ['drip', 'wait_window_time'], ['wait', null], ['add_contact_tag', 'step']]) {
    const { preview, result, sent } = await move({ rows: [row(1, status)], templates: at(type) });
    assert.equal(result.ok, true, `${type} ${status}: ${JSON.stringify(result)}`); assert.equal(result.data.moved, 1); assert.deepEqual(sent, [['STATUS_1']]);
    for (const key of ['heldMessages', 'warning']) assert.equal(key in preview.data.preview, false, `${type} ${status}`); assert.equal('messagesNotSent' in result.data, false);
  }
});

test('mixed rows → nothing moves until the caller chooses', async () => {
  const options = { rows: [row(1, 'wait_window_time'), row(2, 'step'), row(3, 'step')], templates: at('email') };
  const { preview, result, sent } = await move(options);
  assert.equal(result.code, 'VALIDATION_FAILED'); assert.deepEqual(sent, []); assert.match(result.detail, /1 of 3/); assert.equal(result.data.heldMessages.length, 1);
  assert.match(result.remediation, /To move only the others: statusIds \["STATUS_2","STATUS_3"\]/); assert.match(preview.data.preview.warning, /2 .*email.*not known.*sent.*does not send it/);
  assert.deepEqual(result.data.otherStatusIds, ['STATUS_2', 'STATUS_3']);
  const many = await move({ rows: [row(0, 'wait_window_time'), ...Array.from({ length: 11 }, (_, i) => row(i + 1, 'step'))], templates: at('email') });
  assert.match(many.result.remediation, /only the others: the ids in otherStatusIds\./); assert.equal(many.result.data.otherStatusIds.length, 11); assert.equal(many.preview.data.preview.otherStatusIds.length, 11);
  const others = await move(options, { statusIds: ['STATUS_2', 'STATUS_3'] }); assert.equal(others.result.ok, true); assert.deepEqual(others.sent, [['STATUS_2', 'STATUS_3']]);
  assert.match(others.result.data.warning, /not known/);
});

test('the preview is refused as before when the list is stale, and a contact that is held only now is not moved', async () => {
  const early = depsFixture({ rows: [row(1, 'step')], templates: at('email') }); const { previewToken } = (await ffHandler(request({ all: true }), early.deps)).data.preview;
  const now = depsFixture({ rows: [row(1, 'wait_window_time')], templates: at('email') });
  const r = await ffHandler(request({ all: true }, { confirm: true, previewToken }), now.deps); assert.match(r.detail, /skipped, not sent/); assert.deepEqual(posts(now), []);
  const other = depsFixture({ rows: [row(1, 'wait_window_time'), row(2, 'wait_window_time')], templates: at('email') });
  assert.equal((await ffHandler(request({ all: true }, { confirm: true, skipHeldMessage: true, previewToken }), other.deps)).code, 'PREVIEW_STALE'); assert.deepEqual(posts(other), []);
});

// The workflow says what the step is. `docFails` true or a function of the number of the read: '503', 'throw', 'blank' or nothing.
const twice = (how) => (n) => (n <= 2 ? how : null);
const reads = (fixture) => fixture.calls.filter(({ method, path }) => method === 'GET' && path === '/workflow/LOC/WID').length;
/** A preview that could read the workflow, then a confirm for which it fails. */
const confirmWith = async (docFails, { rows = [row(1, null)], type = 'email', more = {} } = {}) => {
  const options = { rows, templates: at(type) }; const { data } = await ffHandler(request({ all: true }), depsFixture(options).deps);
  const fixture = depsFixture({ ...options, docFails }); const result = await ffHandler(request({ all: true }, { ...more, confirm: true, previewToken: data.preview.previewToken }), fixture.deps);
  return { preview: data.preview, result, sent: posts(fixture), reads: reads(fixture) };
};

test('the workflow cannot be read at confirm, twice (503, a thrown read, an empty answer) → refused: it is not known if the step is a message', async () => {
  for (const how of ['503', 'throw', 'blank']) {
    const { preview, result, sent, reads: n } = await confirmWith(twice(how)); assert.equal(preview.heldMessages.count, 1, 'the preview named it');
    assert.equal(result.ok, false, how); assert.deepEqual(sent, [], how); assert.equal(n, 2); assert.match(result.detail, /could not be read.*not known if this step is a message.*Nobody was moved/); assert.match(result.remediation, /again/); assert.match(result.remediation, /skipHeldMessage:true/);
    assert.deepEqual(result.data.messagesNotKnown, [{ statusId: 'STATUS_1', contactId: 'CONTACT_1', stepId: 'STEP' }]); assert.equal('heldMessages' in result.data, false);
  }
});

test('the first read fails and the second works → judged by the workflow', async () => {
  const once = (n) => (n === 1 ? '503' : null);
  const mail = await confirmWith(once); assert.match(mail.result.detail, /skipped, not sent/); assert.deepEqual(mail.sent, []); assert.equal(mail.reads, 2);
  const wait = await confirmWith(once, { type: 'wait' }); assert.equal(wait.result.ok, true); assert.equal(wait.sent.length, 1); assert.equal((await confirmWith(null, { type: 'wait' })).reads, 1, 'no second read when the first works');
});

test('skipHeldMessage:true with a workflow that cannot be read → moves, and the rows are "not known", not "no message"', async () => {
  const { result, sent } = await confirmWith(twice('503'), { rows: [row(1, null), row(2, 'wait_window_time'), row(3, 'wait_time')], more: { skipHeldMessage: true } });
  assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(sent.length, 1); assert.deepEqual(result.data.messagesNotKnown.map((m) => m.statusId), ['STATUS_1']); assert.deepEqual(result.data.messagesNotSent.map((m) => m.statusId), ['STATUS_2']);
  assert.match(result.data.warning, /could not be read/);
  const lost = await confirmWith(twice('503'), { more: { skipHeldMessage: true } }); assert.equal('messagesNotSent' in lost.result.data, false);
});

test('a row that names its own step, or has a clear wait status, does not need the workflow', async () => {
  for (const r of [row(1, null, { currentStepType: 'wait' }), row(1, 'wait_time'), row(1, 'wait_reply'), row(1, 'wait_condition'), row(1, 'step', { currentStepType: 'add_contact_tag' })]) {
    const { result, sent } = await confirmWith(twice('503'), { rows: [r], type: 'wait' }); assert.equal(result.ok, true, JSON.stringify([r, result])); assert.equal(sent.length, 1); assert.equal('messagesNotKnown' in result.data, false);
  }
  const mail = await confirmWith(twice('503'), { rows: [row(1, null, { currentStepType: 'sms' })] }); assert.match(mail.result.detail, /skipped, not sent/);
  const held = await confirmWith(twice('503'), { rows: [row(1, 'wait_window_time')] }); assert.match(held.result.detail, /skipped, not sent/);
  // "waiting" and "step" do not say at which kind of step.
  for (const status of ['waiting', 'step', 'retry']) assert.match((await confirmWith(twice('503'), { rows: [row(1, status)] })).result.detail, /not known if this step is a message/, status);
  // One row is enough: nobody moves, and the ids that can move are named.
  const mixed = await confirmWith(twice('503'), { rows: [row(1, null), row(2, 'wait_time')] }); assert.equal(mixed.result.ok, false); assert.deepEqual(mixed.sent, []); assert.deepEqual(mixed.result.data.otherStatusIds, ['STATUS_2']);
});

test('the preview says that the step could not be read; a step that is gone from the workflow gets a warning', async () => {
  const fixture = depsFixture({ rows: [row(1, null)], templates: at('email'), docFails: twice('503') }); const preview = await ffHandler(request({ all: true }), fixture.deps);
  assert.equal(preview.code, 'CONFIRM_REQUIRED'); assert.match(preview.detail, /could not be read/); assert.equal(preview.data.preview.messagesNotKnown.count, 1); assert.match(preview.data.preview.previewToken, /^[a-f0-9]{64}$/);
  const gone = await move({ rows: [row(1, null)], templates: [{ id: 'OTHER', type: 'sms' }] }); assert.equal(gone.result.ok, true); assert.match(gone.preview.data.preview.warning, /not known.*message/);
});

test('a manual step and an internal notification: a warning, no refusal; with the window status they are held', async () => {
  for (const [type, text] of [['manual-sms', /a person still has to do this task, and a move goes past it/i], ['manual-call', /a person still has to do this task, and a move goes past it/i], ['internal_notification', /not known if (it|this notification) was sent/]]) {
    for (const status of [null, 'step', 'waiting']) {
      const { preview, result, sent } = await move({ rows: [row(1, status)], templates: at(type, 'Tell them') }); assert.equal(result.ok, true, `${type} ${status}`); assert.equal(sent.length, 1);
      for (const said of [preview.data.preview.warning, result.data.warning]) { assert.match(said ?? '', text, `${type} ${status}`); assert.match(said, new RegExp(`${type} "Tell them"`)); } assert.equal('heldMessages' in preview.data.preview, false);
    }
    const held = await move({ rows: [row(1, 'wait_window_time')], templates: at(type) }); assert.equal(held.result.ok, false); assert.deepEqual(held.sent, []); assert.match(held.result.detail, /skipped, not sent/);
  }
});
