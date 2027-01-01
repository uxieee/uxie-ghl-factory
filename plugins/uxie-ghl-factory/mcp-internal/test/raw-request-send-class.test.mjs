// raw_request's send-class branch (W5a Task 3, REV-I1/I4/I5). A write that can make GHL text people on its
// own (or sign compliance, or flip a one-way Lab) needs confirm:true AND acknowledge:<the preview's ackToken>.
// The preview names the consequence BEFORE anything is sent, the token binds to this exact request, and the
// `acknowledge` argument is accepted on the REGISTERED dispatch path (validateRegisteredArgs), not only on a
// direct handler() call.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { sendClassFor } from '../core/send-class.mjs';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';

const raw = () => TOOLS.find((t) => t.name === 'raw_request');
const L = 'Loc00000000000000001';
const PATH = '/ai-employees/employees/agent_1';
const ARM = { locationId: L, mode: 'auto-pilot' };

// A gateway whose call() THROWS: any request that reaches the wire fails the test loudly, unless the test
// asked for a working one.
function fixture({ works = false } = {}) {
  const calls = [];
  const gw = {
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (!works) throw new Error('the gateway was called — nothing should have been sent');
      return { ok: true, status: 200, json: { ok: true, locationId: L } };
    },
  };
  return { calls, deps: { state: { tokenFile: '/fixture/token.txt', allowedLocations: new Set([L]) }, makeGw: () => gw } };
}

test('confirm:false on a send-class write: CONFIRM_REQUIRED whose preview carries sendClass with an ackToken; nothing sent', async () => {
  const f = fixture();
  const out = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai' }, f.deps);
  assert.equal(out.code, 'CONFIRM_REQUIRED', JSON.stringify(out));
  const sc = out.data.preview.sendClass;
  assert.equal(sc.class, 'send');
  assert.equal(typeof sc.rule, 'string');
  assert.ok(sc.consequence.length > 20);
  assert.match(sc.ackToken, /^[0-9a-f]{16}$/);
  assert.match(out.remediation, /acknowledge/);
  assert.equal(f.calls.length, 0);
});

test('confirm:true without acknowledge: SEND_CLASS_ACK_REQUIRED, the token in data, nothing sent', async () => {
  const f = fixture();
  const preview = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai' }, f.deps);
  const out = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai', confirm: true }, f.deps);
  assert.equal(out.ok, false);
  assert.equal(out.code, 'SEND_CLASS_ACK_REQUIRED');
  assert.equal(out.data.sendClass.ackToken, preview.data.preview.sendClass.ackToken);
  assert.equal(f.calls.length, 0);
});

test('an ack computed for a DIFFERENT body is refused; a bare word is refused', async () => {
  const f = fixture();
  const other = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: { locationId: L, mode: 'suggestive' }, host: 'ai' }, f.deps);
  const otherToken = other.data.preview.sendClass.ackToken;
  for (const acknowledge of [otherToken, 'send', 'yes']) {
    const out = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai', confirm: true, acknowledge }, f.deps);
    assert.equal(out.code, 'SEND_CLASS_ACK_REQUIRED', acknowledge);
  }
  assert.equal(f.calls.length, 0);
});

test('the matching ack sends exactly once', async () => {
  const f = fixture({ works: true });
  const preview = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai' }, f.deps);
  const acknowledge = preview.data.preview.sendClass.ackToken;
  // key order differs from the preview: the token is over the canonical body
  const out = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body: { mode: 'auto-pilot', locationId: L }, host: 'ai', confirm: true, acknowledge }, f.deps);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(f.calls.length, 1);
  assert.deepEqual(f.calls[0], { method: 'PUT', path: PATH, body: { mode: 'auto-pilot', locationId: L } });
});

test('CONTROL: a non-send-class write is unchanged — no sendClass in its preview, confirm:true alone sends', async () => {
  const f = fixture({ works: true });
  const body = { locationId: L, mode: 'off' };
  const preview = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body, host: 'ai' }, f.deps);
  assert.equal(preview.code, 'CONFIRM_REQUIRED');
  assert.equal(preview.data.preview.sendClass, undefined);
  assert.doesNotMatch(preview.remediation, /acknowledge/);
  const out = await raw().handler({ locationId: L, method: 'PUT', path: PATH, body, host: 'ai', confirm: true }, f.deps);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(f.calls.length, 1);
});

test('the existing refusals still win: an empty send-class POST is EMPTY_WRITE_BODY, not an ack request', async () => {
  const f = fixture();
  const out = await raw().handler({ locationId: L, method: 'POST', path: '/agent-deployment/outbound-configs', body: {}, host: 'ai', confirm: true }, f.deps);
  assert.equal(out.code, 'EMPTY_WRITE_BODY');
  assert.equal(f.calls.length, 0);
});

// The registered path: registerTools → validateRegisteredArgs (undeclared keys refused) → binding → handler.
async function withClient(deps, fn) {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, deps, TOOLS.filter((t) => t.name === 'raw_request'));
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try { return await fn(client); } finally { await client.close(); await server.close(); }
}
const contractOf = (result) => JSON.parse(result.content[0].text);

test('REGISTERED dispatch: `acknowledge` is accepted by the schema, and the matching token sends once', async () => {
  const f = fixture({ works: true });
  const base = { locationId: L, method: 'PUT', path: PATH, body: ARM, host: 'ai' };
  await withClient(f.deps, async (client) => {
    const preview = contractOf(await client.callTool({ name: 'raw_request', arguments: base }));
    assert.equal(preview.code, 'CONFIRM_REQUIRED', JSON.stringify(preview));
    const acknowledge = preview.data.preview.sendClass.ackToken;
    assert.match(acknowledge, /^[0-9a-f]{16}$/, 'the token must survive the output scrubber');
    const wrong = contractOf(await client.callTool({ name: 'raw_request', arguments: { ...base, confirm: true, acknowledge: '0000000000000000' } }));
    assert.equal(wrong.code, 'SEND_CLASS_ACK_REQUIRED', JSON.stringify(wrong));
    assert.equal(f.calls.length, 0);
    const sent = contractOf(await client.callTool({ name: 'raw_request', arguments: { ...base, confirm: true, acknowledge } }));
    assert.equal(sent.ok, true, JSON.stringify(sent));
    assert.deepEqual(f.calls.map((c) => c.method), ['GET', 'PUT'], 'whose agent is it, then the write');
  });
});

// W5a final review C1: a non-canonical path (dot-segments raw or %2e-encoded, backslash, control characters) is
// REFUSED before the confirm gate — nothing is sent, with or without a token. The review proved each spelling below
// reached the gated route with confirm:true and no acknowledge.
test('C1: every bypass spelling is refused, nothing sent, even with confirm:true', async () => {
  const spellings = [
    ['POST', '/x/../agent-deployment/outbound-configs', { locationId: L, agentId: 'agent_1', channel: 'SMS', enabled: true }],
    ['POST', '/./agent-deployment/outbound-triggers', { locationId: L, agentId: 'agent_1', type: 'contact_tag', enabled: true }],
    ['POST', '/agent-deployment\\outbound-configs', { locationId: L, enabled: true }],
    ['POST', '/agent-deploy\tment/outbound-configs', { locationId: L, enabled: true }],
    ['POST', '/agent-deployment/outbound-configs\n', { locationId: L, enabled: true }],
    ['POST', '/%2e%2e/agent-deployment/outbound-configs', { locationId: L, enabled: true }],
    ['POST', '/x/%2e%2e%2fagent-deployment/outbound-configs', { locationId: L, enabled: true }],
    ['PUT', '/ai-employees/employees/./agent_1', ARM],
    ['PUT', '/ai-employees/employees/x/../agent_1', ARM],
    ['POST', '/bulk-actions/x/../request', { bulkActionType: 'bulk-conversation-ai', locationId: L }],
    ['GET', '/x/../agent-deployment/outbound-configs?locationId=loc_1', undefined],
  ];
  for (const [method, path, body] of spellings) {
    const f = fixture();
    const out = await raw().handler({ locationId: L, method, path, body, host: 'ai', confirm: true }, f.deps);
    assert.equal(out.ok, false, `${JSON.stringify(path)} ${JSON.stringify(out)}`);
    assert.equal(out.code, 'VALIDATION_FAILED', JSON.stringify(path));
    assert.match(out.detail, /non-canonical/i);
    assert.equal(f.calls.length, 0, JSON.stringify(path));
  }
});

test('C1 control: canonical paths (query, encoded %2F, trailing /) are not refused by the canonical-path guard', async () => {
  for (const path of ['/agent-deployment/outbound-configs?locationId=loc_1&agentId=a.b', '/agent-deployment/outbound-configs/', '/workflow/loc_1/list?name=a b']) {
    const f = fixture({ works: true });
    const out = await raw().handler({ locationId: L, method: 'GET', path, host: 'ai' }, f.deps);
    assert.equal(out.ok, true, `${path} ${JSON.stringify(out)}`);
    assert.equal(f.calls.length, 1);
  }
});

test('a reservation of a restaurant: the preview names who is told, confirm alone stops, the acknowledge sends once', async () => {
  const at = '/restaurants/reservations', path = `${at}/res_1?locationId=${L}`, body = { locationId: L, partySize: 2 };
  for (const [method, p, b] of [['POST', at, body], ['PATCH', path, body], ['POST', `${at}/res_1/cancel`, { locationId: L, reason: 'x' }], ['POST', `${at}/walk-ins`, body], ['DELETE', path, undefined]]) {
    const f = fixture({ works: true }), args = { locationId: L, method, path: p, ...(b ? { body: b } : {}), ownerUnknown: 'checked' };
    const preview = await raw().handler(args, f.deps), sc = preview.data?.preview?.sendClass;
    assert.equal(preview.code, 'CONFIRM_REQUIRED', `${method} ${p} ${JSON.stringify(preview)}`); assert.match(sc.consequence, /the guest by email and by text, and the staff in the app/);
    const half = await raw().handler({ ...args, confirm: true }, f.deps); assert.equal(half.code, 'SEND_CLASS_ACK_REQUIRED', `${method} ${p}`); assert.equal(f.calls.length, 0);
    const out = await raw().handler({ ...args, confirm: true, acknowledge: sc.ackToken }, f.deps); assert.equal(out.ok, true, JSON.stringify(out)); assert.equal(f.calls.length, 1);
  }
});

test('CONTROL: the search of reservations asks for no acknowledge, and a staff notice says in its preview what can not come back', async () => {
  const f = fixture({ works: true }), at = '/restaurants/reservations', args = { locationId: L, method: 'POST', path: `${at}/search`, body: { locationId: L, pageSize: 5 } };
  assert.equal((await raw().handler(args, f.deps)).data?.preview?.sendClass, undefined);
  assert.equal((await raw().handler({ ...args, confirm: true }, f.deps)).ok, true); assert.equal(f.calls.length, 1);
  const put = await raw().handler({ locationId: L, method: 'PUT', path: `${at}/notifications/newReservation/inApp`, body: { locationId: L, recipients: { mode: 'ASSIGNED_USERS', userIds: ['user_1'] } }, ownerUnknown: 'checked' }, f.deps);
  assert.equal(put.code, 'CONFIRM_REQUIRED', JSON.stringify(put)); assert.equal(put.data.preview.sendClass, undefined); assert.match(put.data.preview.trap.note, /NEVER GO BACK TO 'NOBODY PICKED'/);
});

// ---- 1.80: the role and the rights of an existing user ask for the second yes ----
// On one account a write with `permissions` and without `scopes` took 72 rights away at once, and HighLevel answered 200. Every id is invented.
const PERSON = 'PersonOfOurs00000001', AT_USER = `/users/${PERSON}`;
const RIGHTS = [{ permissions: { campaignsEnabled: false } }, { scopes: [] }, { scopes: ['contacts.readonly'] }, { scopesAssignedToOnly: [] }, { role: 'admin' }, { type: 'agency' }, { type: 'account', role: 'user' }, { roles: { type: 'account', role: 'user' } }, { Permissions: {} }, { scopes_assigned_to_only: [] }, { 'roles.role': 'admin' }, { 'permissions[campaignsEnabled]': false }, { user: { permissions: {} } }, { firstName: 'Ana', permissions: null }, [{ role: 'admin' }], JSON.stringify({ scopes: [] }), 'role=admin'];
test('rights of a user: each write to an existing user that holds them is of the class that cannot be undone, in any spelling', () => {
  for (const body of RIGHTS) for (const method of ['PUT', 'put', 'PATCH', 'POST']) for (const path of [AT_USER, `/Users/${PERSON}/`, `//users//${PERSON}`, `/%75sers/${PERSON}?locationId=${L}`]) { const c = sendClassFor(method, path, body); assert.equal(c?.rule, 'user-rights', `${method} ${path} ${JSON.stringify(body)}`); assert.equal(c.class, 'irreversible'); assert.match(c.consequence, /72 rights/); }
  for (const path of [`${AT_USER}?role=admin`, `${AT_USER}?permissions[x]=false`, `${AT_USER}/permissions`, `${AT_USER}/scopes`, `${AT_USER}/role`]) assert.equal(sendClassFor('PUT', path, { a: 1 })?.rule, 'user-rights', path);
});
test('rights of a user: a plain change, a new user, a read and a search stay with one yes', () => {
  for (const body of [{ firstName: 'Ana' }, { firstName: 'Ana', lastName: 'B', phone: '<a number>', emailSignature: '<p>role, type and permissions</p>' }, { locationWiseMeetingLocation: { [L]: 'x' } }, { locationWiseOpenHours: { [L]: [{ daysOfTheWeek: [1], hours: [] }] } }, {}, undefined]) assert.equal(sendClassFor('PUT', AT_USER, body), null, JSON.stringify(body));
  for (const [method, path] of [['POST', '/users/'], ['POST', '/users'], ['GET', AT_USER], ['POST', '/users/search'], ['POST', '/users/search/filter-by-email'], ['DELETE', AT_USER], ['PUT', `/contacts/${PERSON}`]]) assert.equal(sendClassFor(method, path, method === 'GET' || method === 'DELETE' ? undefined : { type: 'account', role: 'user', scopes: [], permissions: {} }), null, `${method} ${path}`);
});
test('rights of a user through raw_request: one yes sends nothing and says why; the second one goes with the same body only', async () => {
  const body = { permissions: { campaignsEnabled: false } }, callRaw = (f, more) => raw().handler({ locationId: L, ownerUnknown: 'checked', ...more }, f.deps);
  const first = fixture(), r = await callRaw(first, { method: 'PUT', path: AT_USER, body, confirm: true }); assert.equal(r.code, 'SEND_CLASS_ACK_REQUIRED', JSON.stringify(r).slice(0, 300)); assert.match(r.detail, /rights|role/); assert.equal(first.calls.filter((c) => c.method !== 'GET').length, 0);
  const token = r.data.sendClass.ackToken, other = fixture(), no = await callRaw(other, { method: 'PUT', path: AT_USER, body: { permissions: {} }, confirm: true, acknowledge: token }); assert.equal(no.code, 'SEND_CLASS_ACK_REQUIRED'); assert.equal(other.calls.filter((c) => c.method !== 'GET').length, 0);
  const works = fixture({ works: true }), ok = await callRaw(works, { method: 'PUT', path: AT_USER, body, confirm: true, acknowledge: token }); assert.notEqual(ok.code, 'SEND_CLASS_ACK_REQUIRED'); assert.deepEqual(works.calls.filter((c) => c.method === 'PUT').map((c) => [c.path, c.body]), [[AT_USER, body]]);
});
test('rights of a user as a list of changes, and a user who is named in the body or in the address of /users', () => {
  const rights = (method, path, body) => sendClassFor(method, path, body)?.rule === 'user-rights';
  for (const path of ['/permissions', '/permissions/campaignsEnabled', 'permissions.campaignsEnabled', '/scopes/0', '/roles/role', '/role', '/scopesAssignedToOnly/-', '/Scopes', 'scopes[0]']) for (const body of [[{ op: 'replace', path, value: false }], { changes: [{ op: 'remove', path }] }, { operations: [{ op: 'move', from: path, path: '/x' }] }, [{ key: path, value: 1 }], [{ field: path, value: 1 }], JSON.stringify([{ op: 'add', path, value: 1 }])]) assert.ok(rights('PATCH', AT_USER, body), JSON.stringify(body));
  for (const body of [[{ op: 'replace', path: '/firstName', value: 'role' }], [{ op: 'replace', path: '/emailSignature', value: '/permissions' }]]) assert.ok(!rights('PATCH', AT_USER, body), JSON.stringify(body));
  const RIGHT = { permissions: {} }; for (const path of ['/users', '/users/', '/USERS/', '//users', `/users/?locationId=${L}`]) { for (const who of [{ id: PERSON }, { _id: PERSON }, { userId: PERSON }, { user_id: PERSON }, { userIds: [PERSON] }, { ids: [PERSON] }, { user: { id: PERSON } }]) for (const method of ['POST', 'PUT', 'PATCH']) { assert.ok(rights(method, path, { ...who, ...RIGHT }), `${method} ${path} ${JSON.stringify(who)}`); assert.ok(!rights(method, path, { ...who, firstName: 'Ana' }), 'a plain change'); } assert.ok(rights('PUT', path, RIGHT), 'a PUT changes somebody, also when it does not say whom'); }
  for (const query of [`?userId=${PERSON}`, `?id=${PERSON}`, `?ids[]=${PERSON}`]) assert.ok(rights('POST', `/users/${query}`, RIGHT), query); assert.ok(rights('POST', `/users?id=${PERSON}&role=admin`, {}));
  assert.ok(!rights('POST', '/users/', { companyId: 'AgencyOfOurs00000001', firstName: 'Ana', type: 'account', role: 'user', locationIds: [L], permissions: {}, scopes: [] }), 'a new user'); assert.ok(!rights('POST', '/users/', { id: '', userId: null, role: 'user' }), 'an empty id names nobody'); assert.ok(!rights('POST', '/users/search', { id: PERSON, role: 'user' }));
});
