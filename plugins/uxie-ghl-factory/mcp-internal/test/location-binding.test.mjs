// The guard exists because one GHL login serves many client sub-accounts: the JWT carries no
// location claim, so the credential cannot tell clients apart. 39 tools take locationId as a
// free string and 17 of them mutate live accounts. Nothing else separates one client from another.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAllowedLocations, classifyCall, checkLocationBinding, locationPositions } from '../core/location-binding.mjs';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { CODES } from '../core/errors.mjs';

const PERMITTED = 'LOCPERMITTED0000001';
const FOREIGN = 'LOCFOREIGN000000001';
const FOREIGN20 = 'LocForeign0000000001';
const tool = (name) => TOOLS.find((t) => t.name === name);

test('parseAllowedLocations: unset in every shape it can arrive', () => {
  for (const raw of [undefined, null, '', '   ', ',', ' , ']) {
    assert.equal(parseAllowedLocations(raw), null, `${JSON.stringify(raw)} must mean unset`);
  }
});

test('parseAllowedLocations: a set, trimmed, order-independent', () => {
  const s = parseAllowedLocations(` ${PERMITTED} , ${FOREIGN} `);
  assert.equal(s.size, 2);
  assert.ok(s.has(PERMITTED) && s.has(FOREIGN));
});

test('tools that cannot name an account are unguarded', () => {
  for (const name of ['auth_status', 'set_token_file', 'search_step_types',
                      'describe_step_type', 'search_endpoints', 'describe_endpoint']) {
    assert.equal(classifyCall(tool(name), {}), 'unguarded', `${name} must never be guarded`);
  }
});

test('raw_request is classified per call, not by its empty capability list', () => {
  assert.equal(classifyCall(tool('raw_request'), { method: 'GET' }), 'read');
  assert.equal(classifyCall(tool('raw_request'), { method: 'DELETE' }), 'write');
});

test('typed tools are classified by declared capability', () => {
  assert.equal(classifyCall(tool('get_workflow'), {}), 'read');
  assert.equal(classifyCall(tool('build_workflow'), {}), 'write');
});

// 2026-09-21: twelve tools do their READING over POST (search, validators, Firestore's
// :runQuery, agent-log dashboards, a conflict check) and were misclassified `write` by the
// static method rule, so they were refused on an unbound registration although
// checkLocationBinding already permits reads unbound. Reverting the `tool.readOnly === true`
// branch in classifyCall makes every one of these FAIL back to 'write'.
test('readOnly-marked tools classify read and are PERMITTED unbound', () => {
  for (const name of ['find_workflows_using', 'check_workflow', 'list_agent_sessions']) {
    assert.equal(classifyCall(tool(name), {}), 'read', `${name} must classify read`);
    assert.equal(
      checkLocationBinding({ tool: tool(name), args: { locationId: PERMITTED }, allowed: null }),
      null,
      `${name} must be permitted on an unbound registration`,
    );
  }
});

// CONTROL. set_workflow_error_alerts always PUTs on a real write and carries no readOnly marker.
// The guard must not have been widened generally — only the twelve individually-cleared tools
// may pass unbound.
test('CONTROL: set_workflow_error_alerts still classifies write and is still refused unbound', () => {
  assert.equal(classifyCall(tool('set_workflow_error_alerts'), {}), 'write');
  const r = checkLocationBinding({
    tool: tool('set_workflow_error_alerts'),
    args: { locationId: PERMITTED, confirm: true },
    allowed: null,
  });
  assert.equal(r.code, CODES.LOCATION_UNBOUND);
});

// CONTROL. Proves the DEFAULT is unchanged: a tool with a non-GET capability and no readOnly
// marker is still classified from the static method rule.
test('CONTROL: a non-GET tool with no readOnly marker still classifies write', () => {
  assert.equal(tool('build_workflow').readOnly, undefined);
  assert.equal(classifyCall(tool('build_workflow'), {}), 'write');
});

test('the raw_request and get_account_workflow_overview per-call paths are unaffected by readOnly', () => {
  assert.equal(classifyCall(tool('raw_request'), { method: 'GET' }), 'read');
  assert.equal(classifyCall(tool('raw_request'), { method: 'DELETE' }), 'write');
  assert.equal(classifyCall(tool('get_account_workflow_overview'), {}), 'read');
  assert.equal(classifyCall(tool('get_account_workflow_overview'), { includeTriggerCounts: true }), 'write');
});

// GUARD: a tool marked readOnly but not ALSO advertised `risk: read` in its description would
// let the marker and the advertised risk contradict each other. (One-directional: a tool can
// say `risk: read` — e.g. get_studio_preview, which provisions a sandbox and was deliberately
// left OUT — without carrying the marker.)
test('GUARD: every readOnly-marked tool is also labelled risk: read in its description', () => {
  const offenders = TOOLS
    .filter((t) => t.readOnly === true)
    .filter((t) => !/risk:\s*read/i.test(t.description ?? ''))
    .map((t) => t.name);
  assert.deepEqual(offenders, [], 'a readOnly-marked tool must advertise risk: read');
});

test('unbound: reads pass, writes refuse with the binding command', () => {
  assert.equal(checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: null }), null);
  const r = checkLocationBinding({ tool: tool('build_workflow'), args: { locationId: PERMITTED }, allowed: null });
  assert.equal(r.code, CODES.LOCATION_UNBOUND);
  assert.match(r.remediation, /GHL_INTERNAL_LOCATIONS/);
  assert.match(r.remediation, new RegExp(PERMITTED), 'the refusal must name the attempted location so the user knows which account the bind proposal should include');
  assert.match(r.remediation, /internal-connect/, 'the remediation routes to bind mode, never a bare `claude mcp add` (which rewrites the entry)');
});

test('unbound: a raw GET is still usable, a raw DELETE is not', () => {
  assert.equal(checkLocationBinding({ tool: tool('raw_request'), args: { locationId: PERMITTED, method: 'GET', path: '/x' }, allowed: null }), null);
  const r = checkLocationBinding({ tool: tool('raw_request'), args: { locationId: PERMITTED, method: 'DELETE', path: '/x' }, allowed: null });
  assert.equal(r.code, CODES.LOCATION_UNBOUND);
});

test('bound: permitted passes, foreign refuses — on reads as well as writes', () => {
  const allowed = new Set([PERMITTED]);
  assert.equal(checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed }), null);
  for (const name of ['get_workflow', 'build_workflow']) {
    const r = checkLocationBinding({ tool: tool(name), args: { locationId: FOREIGN }, allowed });
    assert.equal(r.code, CODES.LOCATION_FORBIDDEN, `${name} must refuse a foreign location`);
  }
});

test('an absent locationId is skipped, not refused', () => {
  // search_merge_tags declares it optional and makes no gateway call without it.
  assert.equal(checkLocationBinding({ tool: tool('search_merge_tags'), args: {}, allowed: new Set([PERMITTED]) }), null);
});

test('INVARIANT: every tool with a capability declares locationId', () => {
  // This is what makes "guard only tools declaring locationId" safe rather than merely convenient.
  // It would fail silently the day a gateway-calling tool is added without the field.
  const offenders = TOOLS
    .filter((t) => (t.capabilities?.length ?? 0) > 0)
    .filter((t) => !Object.keys(t.inputSchema?.shape ?? {}).includes('locationId'))
    .map((t) => t.name);
  assert.deepEqual(offenders, [], 'a tool can reach an account without declaring locationId');
});

import { readFileSync } from 'node:fs';
const ENDPOINTS = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints;
const bound = { allowed: new Set([PERMITTED]), endpoints: ENDPOINTS };
const raw = (over) => ({ tool: tool('raw_request'), args: { locationId: PERMITTED, method: 'GET', path: '/x', ...over }, ...bound });

test('rule 2: a foreign location in the path is refused even when the argument is permitted', () => {
  const r = checkLocationBinding(raw({ path: `/workflow/${FOREIGN}/list` }));
  assert.equal(r.code, CODES.LOCATION_FORBIDDEN);
});

test('rule 2: the permitted location in the same position passes', () => {
  assert.equal(checkLocationBinding(raw({ path: `/workflow/${PERMITTED}/list` })), null);
});

test('rule 2: dot segments are refused AS A REWRITE, on the raw path', () => {
  // new URL() resolves these away, so a checker reading u.pathname sees nothing wrong. The test
  // must run on args.path or this is the exact bypass rule 2 exists to close.
  for (const path of [`/workflow/${PERMITTED}/../${FOREIGN}/list`,
                      `/workflow/${PERMITTED}/%2e%2e/${FOREIGN}/list`,
                      `/workflow/./${FOREIGN}/list`]) {
    assert.equal(checkLocationBinding(raw({ path })).code, CODES.LOCATION_PATH_REWRITE, path);
  }
});

test('rule 2: ordinary paths with spaces, non-ASCII or braces are NOT rewrites', () => {
  for (const path of ['/media/files/My File.png', '/emails/builder/Café', '/a/b^c', '/a/{tpl}/c']) {
    const r = checkLocationBinding(raw({ path }));
    assert.notEqual(r?.code, CODES.LOCATION_PATH_REWRITE, `${path} must not be reported as a rewrite`);
  }
});

test('rule 2: an off-origin path is refused', () => {
  assert.equal(checkLocationBinding(raw({ path: '//evil.example.com/x' })).code, CODES.LOCATION_PATH_REWRITE);
});

test('rule 2: query locationId is checked, including duplicates', () => {
  assert.equal(checkLocationBinding(raw({ path: `/calendars/?locationId=${FOREIGN}` })).code, CODES.LOCATION_FORBIDDEN);
  assert.equal(checkLocationBinding(raw({ path: `/calendars/?location_id=${FOREIGN}` })).code, CODES.LOCATION_FORBIDDEN);
  // .get() would return only the first and pass this.
  assert.equal(checkLocationBinding(raw({ path: `/calendars/?locationId=${PERMITTED}&locationId=${FOREIGN}` })).code,
    CODES.LOCATION_FORBIDDEN, 'every value of a repeated key must be checked');
});

test('rule 2: literal beats parameter — fully literal paths are not treated as locations', () => {
  // Without a specificity rule these unify with a location-bearing template and demand that a
  // literal segment be a permitted location.
  for (const path of ['/locations/search', '/workflows/statistics', '/workflow/oauth2/update-token']) {
    assert.equal(checkLocationBinding(raw({ path })), null, path);
  }
});

test('rule 2: an unrecognised path is allowed when bound', () => {
  // raw_request exists for endpoints the catalogue does not cover, so an unmatched path cannot be
  // refused outright without gutting the tool. Spec §5.4 row 3 additionally wants such a call
  // flagged `locationVerified: false`; that is DEFERRED — see the plan's self-review — because the
  // guard's only return channel is null-or-refusal and a flag needs a handler-side annotation.
  assert.equal(checkLocationBinding(raw({ path: '/no/such/endpoint/anywhere' })), null);
});

test('rule 2: an ambiguous template pair fails closed, per spec §5.3', () => {
  // /lists/dynamic/{smartListId} ties on literal count with /lists/dynamic/{locationId}, so the
  // union rule demands the segment be permitted. The spec sanctions this explicitly: refusing a
  // legitimate smartListId call is the right direction for an escape hatch. Pinned so an
  // implementer does not read it as a broken matcher.
  const r = checkLocationBinding(raw({ path: `/lists/dynamic/${FOREIGN}` }));
  assert.equal(r.code, CODES.LOCATION_FORBIDDEN);
});

test('the agency-wide writes are denylisted, and their sibling reads are not', () => {
  const p = `/workflow/${PERMITTED}/workflow-company-setting/settings`;
  assert.equal(checkLocationBinding(raw({ method: 'PUT', path: p })).code, CODES.LOCATION_DENYLISTED);
  assert.equal(checkLocationBinding(raw({ method: 'GET', path: p })), null, 'reads are unaffected');
});

test('locationPositions: both forms, and neither for a location-free template', () => {
  assert.deepEqual(locationPositions('/workflow/{locationId}/list'), [1]);
  assert.deepEqual(locationPositions('/locations/{id}'), [1]);          // {param} after a literal "locations"
  assert.deepEqual(locationPositions('/funnels/funnel/{id}'), []);
});

test('rule 3: a foreign location nested in the body is refused', () => {
  const r = checkLocationBinding(raw({ method: 'POST', body: { attributes: { locationId: FOREIGN } } }));
  assert.equal(r.code, CODES.LOCATION_FORBIDDEN);
});

test('rule 3: a STRING body is parsed before scanning', () => {
  // raw_request's handler does `if (typeof body === 'string') body = JSON.parse(body)`. Scanning
  // the unparsed string is a one-line escape from this rule.
  const r = checkLocationBinding(raw({ method: 'POST', body: JSON.stringify({ location_id: FOREIGN }) }));
  assert.equal(r.code, CODES.LOCATION_FORBIDDEN);
});

test('rule 3: an unparseable string body is passed through, not refused', () => {
  assert.equal(checkLocationBinding(raw({ method: 'POST', body: 'not json at all' })), null);
});

test('rule 3: a permitted location in the body passes', () => {
  assert.equal(checkLocationBinding(raw({ method: 'POST', body: { locationId: PERMITTED } })), null);
});

test('rule 3: non-string values at a matched key are refused, not ignored', () => {
  // [FOREIGN] is a valid string-ARRAY shape, so it is refused as a FOREIGN ID (the
  // `bad.push({id})` branch). `{ $ne: null }` and `42` are neither a string nor an all-string
  // array, so they are refused as an UNUSABLE SHAPE (the `bad.push({unusable:true})` branch).
  // Both branches return the same CODES.LOCATION_FORBIDDEN -- the code alone does not distinguish
  // "wrong account" from "wrong shape", only `detail` does, so both are asserted here.
  const foreignArray = checkLocationBinding(raw({ method: 'POST', body: { locationId: [FOREIGN] } }));
  assert.equal(foreignArray.code, CODES.LOCATION_FORBIDDEN);
  assert.match(foreignArray.detail, new RegExp(FOREIGN), 'must name the foreign id, not just refuse');

  for (const value of [{ $ne: null }, 42]) {
    const r = checkLocationBinding(raw({ method: 'POST', body: { locationId: value } }));
    assert.equal(r.code, CODES.LOCATION_FORBIDDEN, `locationId: ${JSON.stringify(value)} must not pass silently`);
    assert.match(r.detail, /not a string or list of strings/,
      `locationId: ${JSON.stringify(value)} must be refused as an unusable shape, not a foreign id`);
  }
});

// The flow editor's Knowledge Base tool node carries `additionalParameters.locationId` as a JSON-schema
// descriptor {type, description: <location id>} (live capture 2026-09-28). A descriptor is scanned, not refused.
test('rule 3: a schema descriptor naming the permitted location passes', () => {
  const body = { nodes: [{ nodeConfig: { params: { knowledgeBaseIds: ['kb1'], locationId: PERMITTED },
    additionalParameters: { query: { type: 'string', description: 'q' }, locationId: { type: 'string', description: PERMITTED } } } }] };
  assert.equal(checkLocationBinding(raw({ method: 'PATCH', body })), null);
});

test('rule 3: a schema descriptor naming a FOREIGN location is refused and named (control)', () => {
  for (const d of [{ type: 'string', description: FOREIGN }, { type: 'array', values: [PERMITTED, FOREIGN] }, { enum: [FOREIGN] }]) {
    const r = checkLocationBinding(raw({ method: 'PATCH', body: { additionalParameters: { locationId: d } } }));
    assert.equal(r?.code, CODES.LOCATION_FORBIDDEN, `${JSON.stringify(d)} must be refused`);
    assert.match(r.detail, new RegExp(FOREIGN), 'must name the foreign id');
  }
});

test('rule 3: a descriptor with any non-schema key, a bad type, or no value is still an unusable shape (control)', () => {
  for (const d of [{ type: 'string', description: PERMITTED, extra: 'x' }, { type: 'bogus', description: PERMITTED },
    { type: 'string' }, { description: { nested: PERMITTED } }, { $ne: null }]) {
    const r = checkLocationBinding(raw({ method: 'PATCH', body: { locationId: d } }));
    assert.equal(r?.code, CODES.LOCATION_FORBIDDEN, `${JSON.stringify(d)} must be refused`);
    assert.match(r.detail, /not a string or list of strings/, `${JSON.stringify(d)} must be refused as an unusable shape`);
  }
});

// The same editor body nests edge SNAPSHOTS that carry the untouched palette template one level down:
// `nodeConfig.nodeConfig.params.locationId: ""`. A nested empty id names no account; it passes only when a
// permitted location anchors the request elsewhere (coordinator ruling 2026-09-28).
test('rule 3: a nested empty locationId passes next to a permitted top-level anchor', () => {
  const body = { locationId: PERMITTED, edges: [{ targetNode: { nodeConfig: { nodeConfig: { params: { locationId: '' } } } } }] };
  assert.equal(checkLocationBinding(raw({ method: 'PATCH', body })), null);
});

test('rule 3: a nested empty locationId passes with a query anchor', () => {
  assert.equal(checkLocationBinding(raw({ method: 'PATCH', path: `/x?locationId=${PERMITTED}`, body: { a: { locationId: '' } } })), null);
});

test('rule 3: empty ids are refused as the TOP-LEVEL id, alone, beside a foreign id, and whitespace/"null" stay ids (controls)', () => {
  const cases = [
    [{ locationId: '' }, /targets , which/],
    [{ a: { locationId: '' }, b: [{ locationId: '' }] }, /only empty location ids/],
    [{ locationId: PERMITTED, a: { locationId: '' }, b: { locationId: FOREIGN } }, new RegExp(FOREIGN)],
    [{ locationId: PERMITTED, a: { locationId: ' ' } }, /targets  , which/],
    [{ locationId: PERMITTED, a: { locationId: 'null' } }, /targets null, which/],
  ];
  for (const [body, re] of cases) {
    const r = checkLocationBinding(raw({ method: 'PATCH', body }));
    assert.equal(r?.code, CODES.LOCATION_FORBIDDEN, `${JSON.stringify(body)} must be refused`);
    assert.match(r.detail, re, JSON.stringify(body));
  }
});

test('rule 3: an array of permitted strings is allowed', () => {
  assert.equal(checkLocationBinding(raw({ method: 'POST', body: { locationId: [PERMITTED] } })), null);
});

test('rule 3: the membership product-clone bypass — a foreign target under `locations` is refused', () => {
  // POST /membership/locations/{locationId}/products/clone/{productId}, body: { locations: string[] }.
  // `locations` names the accounts the product is cloned INTO. Rule 1 sees only the (permitted)
  // source locationId argument, rule 2 sees only {locationId} in the path template (also
  // permitted), and rule 3 previously matched only `locationId`/`location_id` -- so this endpoint,
  // rawCallable with coveredBy:[], let a foreign target through silently. This pins the real
  // catalogue path, not an abstraction of it.
  const r = checkLocationBinding(raw({
    method: 'POST',
    path: `/membership/locations/${PERMITTED}/products/clone/PRODUCT0000000000001`,
    body: { locations: [FOREIGN] },
  }));
  assert.equal(r.code, CODES.LOCATION_FORBIDDEN);
});

test('rule 3: a permitted id under `locations` still passes', () => {
  const r = checkLocationBinding(raw({
    method: 'POST',
    path: `/membership/locations/${PERMITTED}/products/clone/PRODUCT0000000000001`,
    body: { locations: [PERMITTED] },
  }));
  assert.equal(r, null);
});

test('rule 3: `locationIds` is matched the same way as `locationId`', () => {
  // Not observed in any catalogued body today, but the same shape (a bulk list of accounts) could
  // land uncatalogued -- belt-and-braces, same direction as the clone-endpoint fix.
  const foreign = checkLocationBinding(raw({ method: 'POST', body: { locationIds: [FOREIGN] } }));
  assert.equal(foreign.code, CODES.LOCATION_FORBIDDEN);
  assert.equal(checkLocationBinding(raw({ method: 'POST', body: { locationIds: [PERMITTED] } })), null);
});

test('rule 3: an over-deep body reports a cap hit, never a location violation', () => {
  let deep = { locationId: PERMITTED };
  for (let i = 0; i < 40; i++) deep = { nested: deep };
  const r = checkLocationBinding(raw({ method: 'POST', body: deep }));
  assert.equal(r?.code, CODES.VALIDATION_FAILED, 'a cap hit is a cap hit, not a forbidden location');
});

test('rule 3: an over-long array at a matched key reports a cap hit, never a location violation', () => {
  // The array branch inspects x's elements without recursing through walk(), so those elements
  // must be counted against the same MAX_NODES budget separately -- otherwise
  // { locationId: Array(5_000_000).fill(PERMITTED) } scans uncapped. 10,001 permitted strings
  // trips the 10,000-node budget without slowing the suite down.
  const r = checkLocationBinding(raw({ method: 'POST', body: { locationId: Array(10_001).fill(PERMITTED) } }));
  assert.equal(r?.code, CODES.VALIDATION_FAILED, 'a cap hit is a cap hit, not a forbidden location');
});

import { readFileSync as rfs } from 'node:fs';

test('the full entry point parses GHL_INTERNAL_LOCATIONS into state', () => {
  for (const entry of ['../stdio.mjs']) {
    const src = rfs(new URL(entry, import.meta.url), 'utf8');
    assert.match(src, /allowedLocations/, `${entry} must put allowedLocations on state`);
    assert.match(src, /GHL_INTERNAL_LOCATIONS/, `${entry} must read GHL_INTERNAL_LOCATIONS`);
  }
});

test('registerTools calls the guard before the handler', () => {
  const src = rfs(new URL('../core/tools.mjs', import.meta.url), 'utf8');
  assert.match(src, /checkLocationBinding/, 'the guard must be wired into the choke point');
});

test('auth_status reports the binding as a COUNT, never the ids', async () => {
  const { authStatus } = await import('../core/auth.mjs');
  const s = authStatus({ tokenFile: '/nonexistent', allowedLocations: new Set([PERMITTED]) });
  assert.equal(s.allowedLocations, 1);
  assert.ok(!JSON.stringify(s).includes(PERMITTED), 'ids must not be echoed');
  assert.equal(authStatus({ tokenFile: '/nonexistent', allowedLocations: null }).allowedLocations, null);
});

// The two source-grep tests above catch outright deletion of the wiring, but they say nothing
// about ORDER or actual effect: `assert.match(src, /checkLocationBinding/)` is satisfied even if
// the guard sits AFTER the handler in the `??` chain, or in a branch that never runs. These two
// drive registerTools end-to-end over a real McpServer/Client pair (the style already used in
// test/raw-request-storage-url.test.mjs) and prove the handler itself never executes on a refusal.
import { McpServer as LB_McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client as LB_Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport as LB_InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

async function withLbClient(deps, fn) {
  const server = new LB_McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new LB_Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = LB_InMemoryTransport.createLinkedPair();
  registerTools(server, deps, TOOLS.filter((t) => t.name === 'raw_request'));
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try { return await fn(client); } finally { await client.close(); await server.close(); }
}

test('registerTools refuses an unbound write BEFORE the handler runs, not after', async () => {
  const gwCalls = [];
  const deps = {
    state: { allowedLocations: null },
    // If the handler ran, it would call this to get a gateway and then call() through it.
    // Throwing here turns "the handler ran anyway" into a loud, unambiguous test failure
    // instead of a silently-swallowed side effect.
    makeGw: () => { gwCalls.push('makeGw'); throw new Error('the handler ran — the guard did not block it first'); },
  };
  await withLbClient(deps, async (client) => {
    const result = await client.callTool({
      name: 'raw_request',
      arguments: { locationId: PERMITTED, method: 'PUT', path: '/workflow/whatever/does-not-matter', confirm: true },
    });
    // If checkLocationBinding ran AFTER the handler (or not at all and the handler's own
    // makeGw() throw propagated), the SDK catches that exception and reports isError:true —
    // so isError being unset is itself part of the proof the handler never ran.
    assert.equal(result.isError, undefined, 'the handler must never execute on an unbound write — no exception should surface');
    const contract = JSON.parse(result.content[0].text);
    assert.equal(contract.ok, false);
    assert.equal(contract.code, CODES.LOCATION_UNBOUND);
    assert.equal(gwCalls.length, 0, 'makeGw (and therefore the handler body) must never be invoked when the guard refuses');
  });
});

test('registerTools lets a bound write reach the handler', async () => {
  const gwCalls = [];
  const deps = {
    state: { allowedLocations: new Set([PERMITTED]) },
    makeGw: () => ({
      call: async (method, path, body) => {
        gwCalls.push({ method, path, body });
        return { status: 200, ok: true, json: { done: true } };
      },
    }),
  };
  await withLbClient(deps, async (client) => {
    const result = await client.callTool({
      name: 'raw_request',
      arguments: { locationId: PERMITTED, method: 'PUT', path: '/workflow/oauth2/update-token', confirm: true, body: { x: 1 } },
    });
    assert.equal(result.isError, undefined);
    const contract = JSON.parse(result.content[0].text);
    assert.equal(contract.ok, true, JSON.stringify(contract));
    assert.equal(gwCalls.length, 1, 'a bound registration must actually reach the handler and call through the gateway');
  });
});

// ---------------------------------------------------------------------------
// 0.43.0 fix round 1 (Finding 1): checkLocationBinding's legacyLocationsEnvSet param — the
// symmetric counterpart to readCredentials' legacyTokenFileEnv. Unit-level coverage of the
// FLAG's effect; test/legacy-locations-env.test.mjs covers the real env-var resolution
// end-to-end through a spawned stdio.mjs.
// ---------------------------------------------------------------------------

test('legacyLocationsEnvSet true refuses a READ, before it ever falls into the unbound-reads-pass branch', () => {
  // Without this guard, allowed:null + a read returns null (permitted) two lines down — this is
  // the exact silent-widening path Finding 1 closed.
  const r = checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: null, legacyLocationsEnvSet: true });
  assert.equal(r.code, CODES.LEGACY_LOCATIONS_ENV);
  assert.match(r.remediation, /GHL_INTERNAL_LOCATIONS/);
});

test('legacyLocationsEnvSet true refuses a WRITE too, even when the registration happens to be bound', () => {
  const r = checkLocationBinding({ tool: tool('build_workflow'), args: { locationId: PERMITTED }, allowed: new Set([PERMITTED]), legacyLocationsEnvSet: true });
  assert.equal(r.code, CODES.LEGACY_LOCATIONS_ENV, 'the stale env var must refuse regardless of what the (would-be-ignored) bound set says');
});

test('legacyLocationsEnvSet names both variables and a runnable fix, presence-only never a value', () => {
  const r = checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: null, legacyLocationsEnvSet: true });
  assert.match(r.detail, /GHL_LOCATIONS/);
  assert.match(r.detail, /GHL_INTERNAL_LOCATIONS/);
  assert.match(r.remediation, /claude mcp add/);
  assert.match(r.remediation, /GHL_INTERNAL_LOCATIONS/);
});

test('legacyLocationsEnvSet false (the default) leaves every existing binding outcome unchanged', () => {
  assert.equal(checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: null }), null);
  assert.equal(checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: null, legacyLocationsEnvSet: false }), null);
  const unbound = checkLocationBinding({ tool: tool('build_workflow'), args: { locationId: PERMITTED }, allowed: null, legacyLocationsEnvSet: false });
  assert.equal(unbound.code, CODES.LOCATION_UNBOUND);
  const bound = checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: PERMITTED }, allowed: new Set([PERMITTED]), legacyLocationsEnvSet: false });
  assert.equal(bound, null);
  const forbidden = checkLocationBinding({ tool: tool('get_workflow'), args: { locationId: FOREIGN }, allowed: new Set([PERMITTED]), legacyLocationsEnvSet: false });
  assert.equal(forbidden.code, CODES.LOCATION_FORBIDDEN);
});

// A refusal that names no limit and no alternative does not stop the write — it MOVES it.
// On a live client build a caller read "too large or too deeply nested" as a blanket ceiling on
// the typed rail, concluded the MCP could not carry a funnel page write, and dropped to direct
// token-id calls outside the server entirely. The body went out anyway, with no location guard on
// it at all, and they did not realise that was the trade. So the message has to carry three
// things: which limit tripped, that it is a limit on CHECKABILITY rather than on capability, and
// the route that has no such limit.
test('the scan-cap refusal names WHICH limit tripped, and the way through', async () => {
  const { TOOLS } = await import('../core/tools.mjs');
  const tool = TOOLS.find((t) => t.name === 'raw_request');
  const allowed = new Set(['LOC']);
  const call = (body) => checkLocationBinding({ tool, args: { method: 'POST', path: '/x', locationId: 'LOC', body }, allowed });

  const deep = (n) => { const root = {}; let c = root; for (let i = 0; i < n; i++) { c.x = {}; c = c.x; } return root; };
  const byDepth = call(deep(40));
  assert.match(byDepth.detail, /nesting deeper than 32 levels/, 'name the depth cap and its value');

  const byNodes = call({ rows: Array.from({ length: 11000 }, (_, i) => ({ i })) });
  assert.match(byNodes.detail, /more than 10,000 nodes/, 'name the node cap and its value');

  // the two must be DISTINGUISHABLE — "shrink it" is the wrong advice for a deeply nested body
  assert.notEqual(byDepth.detail, byNodes.detail);

  for (const r of [byDepth, byNodes]) {
    assert.match(r.remediation, /typed tool/, 'name the route that has no such limit');
    assert.match(r.remediation, /search_endpoints/, 'and how to find it');
    assert.match(r.remediation, /no location guard at all/,
      'say plainly what going around this costs — that is the failure being prevented');
    assert.doesNotMatch(r.detail, /^the request body is too large/,
      'the old message named no limit and no alternative');
  }

  // CONTROL: the guard still allows an ordinary body, and still refuses a foreign account
  assert.equal(call({ locationId: 'LOC' }), null);
  assert.match(call({ locationId: 'FOREIGN' }).detail, /FOREIGN/);
});

// Task 5 (41a3d91) declared get_account_workflow_overview's opt-in POST capability correctly, but
// classifyCall's static rule then read that ONE capability as reclassifying the WHOLE tool as a
// write — including its default call, where includeTriggerCounts is false and no POST is ever
// made. Classified per call, in the style of raw_request, so the default read path never inherits
// the opt-in write's restrictions.
test('get_account_workflow_overview: classified per call, not by its opt-in POST capability', () => {
  const t = tool('get_account_workflow_overview');
  assert.equal(classifyCall(t, {}), 'read');
  assert.equal(classifyCall(t, { includeTriggerCounts: false }), 'read');
  assert.equal(classifyCall(t, { includeTriggerCounts: true }), 'write');
});

test('REGRESSION: an unbound registration must not refuse a default overview read', () => {
  const t = tool('get_account_workflow_overview');
  // Reverting the classifyCall fix makes this fail: the static rule sees the declared POST
  // capability and files every call as a write, so LOCATION_UNBOUND fires even here.
  assert.equal(checkLocationBinding({ tool: t, args: { locationId: PERMITTED }, allowed: null }), null);

  // includeTriggerCounts:true genuinely POSTs, so on an unbound registration it must still refuse.
  const r = checkLocationBinding({ tool: t, args: { locationId: PERMITTED, includeTriggerCounts: true }, allowed: null });
  assert.equal(r.code, CODES.LOCATION_UNBOUND);
});

// CONTROL: set_workflow_error_alerts declares only unconditional PUTs (no opt-in argument gates
// them), so it must still classify as a write from its static capability list and still be
// refused on an unbound registration — proving the fix narrows the rule to the opt-in shape
// rather than widening the guard generally.
test('CONTROL: set_workflow_error_alerts (a genuine, unconditional write) is unaffected', () => {
  const t = tool('set_workflow_error_alerts');
  assert.equal(classifyCall(t, { locationId: PERMITTED, addUsers: ['u1'] }), 'write');
  const r = checkLocationBinding({ tool: t, args: { locationId: PERMITTED, addUsers: ['u1'] }, allowed: null });
  assert.equal(r.code, CODES.LOCATION_UNBOUND);
});

test("raw_request: HighLevel's own filter form names the account in its value, and the word beside it only says how to compare", () => {
  const ask = (rows) => checkLocationBinding(raw({ path: `/reputation/reviews?${rows.map(([k, v]) => `filterParams[locationId][0][${k}]=${encodeURIComponent(v)}`).join('&')}&pageNumber=1` }));
  for (const word of ['eq', 'EQ', 'is', 'in', '=']) assert.equal(ask([['condition', word], ['value', PERMITTED]]), null, word);
  for (const word of ['ne', 'neq', 'not_in', 'gt', 'exists', '', 'eq,ne']) assert.equal(ask([['condition', word], ['value', PERMITTED]])?.code, CODES.LOCATION_FORBIDDEN, `"${word}" can mean every other account`);
  assert.equal(ask([['condition', 'eq'], ['value', FOREIGN]])?.code, CODES.LOCATION_FORBIDDEN, 'the value is looked at as before');
  assert.equal(ask([['value', PERMITTED], ['condition', FOREIGN]])?.code, CODES.LOCATION_FORBIDDEN, 'an id where the word stands');
  for (const word of ['$ne', 'ne', 'not', 'nin][0', 'not_in', 'exists']) assert.equal(checkLocationBinding(raw({ path: `/reputation/reviews?filters[locationId][${word}]=${PERMITTED}` }))?.code, CODES.LOCATION_FORBIDDEN, word);
  for (const form of ['', '[0]', '[]', '[in][0]', '[0][value]']) assert.equal(checkLocationBinding(raw({ path: `/reputation/reviews?filters[locationId]${form}=${PERMITTED}` })), null, form);
});

test('the same rule holds in a body: a filter on the sub-account may only say that it is this one', () => {
  const ask = (body) => checkLocationBinding(raw({ method: 'POST', path: '/reputation/reviews/search', body: { locationId: PERMITTED, ...body } }))?.code ?? null, NO = CODES.LOCATION_FORBIDDEN;
  for (const body of [{ filterParams: { locationId: [{ condition: 'eq', value: PERMITTED }] } }, { filterParams: { locationId: { operator: 'is', value: PERMITTED } } }, { filters: [{ field: 'locationId', operator: 'eq', value: PERMITTED }] }, { filters: [{ field: 'locationId', operator: 'eq', value: [PERMITTED] }] }, { filters: [{ field: 'status', operator: 'neq', value: 'x' }] }, { filters: [{ field: 'city', operator: 'not_in', value: ['x'] }] }]) assert.equal(ask(body), null, JSON.stringify(body));
  for (const word of ['ne', 'not_in', 'exists', '', null, true, 5, ['eq'], { not: 'eq' }]) {
    assert.equal(ask({ filterParams: { locationId: [{ condition: word, value: PERMITTED }] } }), NO, `condition ${JSON.stringify(word)}`);
    assert.equal(ask({ filters: [{ field: 'locationId', operator: word, value: PERMITTED }] }), NO, `row ${JSON.stringify(word)}`);
  }
  for (const body of [{ filters: { locationId: { $ne: PERMITTED } } }, { filters: { locationId: { value: PERMITTED, not: true } } }, { filters: [{ field: 'locationId', operator: 'eq', value: FOREIGN20 }] }, { filters: [{ field: 'location_id', operator: 'in', value: [PERMITTED, FOREIGN20] }] }]) assert.equal(ask(body), NO, JSON.stringify(body));
});

// The review of 2026-12-25: a list of known bad words is never whole. So an address may hold only the known good words behind the name of the account, and a "not" above it counts too.
test('raw_request: an unknown word beside the account in a filter, or a "not" above it, is refused', () => {
  const NO = CODES.LOCATION_FORBIDDEN, path = (q) => checkLocationBinding(raw({ path: `/reputation/reviews?${q}=${PERMITTED}` }))?.code, body = (b) => checkLocationBinding(raw({ method: 'POST', path: '/contacts/search', body: b }))?.code;
  for (const q of ['locationId', 'filter[locationId]', 'filter.locationId', 'locationIds[0]', 'filters[0][locationId][value]', 'filters[locationId][$in][0]', 'filters[locationId][eq]', 'filterParams[locationId][0][value]']) assert.equal(path(q), undefined, q);
  for (const q of ['not[locationId]', '$not[locationId]', 'filters[$nor][0][locationId]', 'must_not[locationId]', 'exclude[locationId]', 'filters[locationId][ $ne ]', 'filters[locationId][isNot]', 'filters[locationId][other]', 'filters[locationId][$all]', 'filters[locationId][not][0]']) assert.equal(path(encodeURIComponent(q)), NO, q);
  for (const b of [{ locationId: PERMITTED, filters: { $not: { locationId: PERMITTED } } }, { locationId: PERMITTED, filters: { $nor: [{ locationId: PERMITTED }] } }, { locationId: PERMITTED, bool: { must_not: [{ term: { locationId: PERMITTED } }] } }, { locationId: PERMITTED, not: [{ field: 'locationId', operator: 'eq', value: PERMITTED }] }, { filters: [{ field: 'locationId', op: 'ne', value: PERMITTED }] }, { filters: [{ field: 'locationId', operator: 'eq', value: PERMITTED, negate: true }] }, { filters: { locationId: { value: PERMITTED, $all: [] } } }]) assert.equal(body(b), NO, JSON.stringify(b));
  for (const b of [{ locationId: PERMITTED, filters: [{ field: 'tags', operator: 'not_contains', value: 'x' }] }, { locationId: PERMITTED, filters: { $not: { city: 'Rome' } } }, { locationId: PERMITTED, exclude: ['a'] }]) assert.equal(body(b), undefined, JSON.stringify(b));
});

test('raw_request: rows, lists and texts in JSON are read in the address as in the body', () => {
  const NO = CODES.LOCATION_FORBIDDEN, body = (b) => checkLocationBinding(raw({ method: 'POST', path: '/contacts/search', body: { locationId: PERMITTED, ...b } }))?.code, url = (q) => checkLocationBinding(raw({ path: `/contacts/x?${new URLSearchParams(q)}` }))?.code;
  const flat = (o, at = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flat(v, at ? `${at}[${k}]` : k) : [[at ? `${at}[${k}]` : k, String(v)]]));
  const row = (more) => ({ filters: [{ field: 'locationId', operator: 'eq', value: PERMITTED, ...more }] });
  for (const good of [row({}), row({ value: [PERMITTED] }), row({ field: 'city', operator: 'ne', value: 'Rome' }), row({ operator: 'in', value: PERMITTED }), { filters: { locationId: { $in: [PERMITTED] } } }, { filters: { locationId: { condition: 'eq', value: PERMITTED, label: 'Ours' } } }]) { assert.equal(body(good), undefined, JSON.stringify(good)); if (!JSON.stringify(good).includes('label')) assert.equal(url(flat(good)), undefined, `address ${JSON.stringify(good)}`); /* a label in the address is refused: the safe side */ assert.equal(url([['filters', JSON.stringify(good.filters)]]), undefined, `text ${JSON.stringify(good)}`); assert.equal(body({ filters: JSON.stringify(good.filters) }), undefined); }
  for (const evil of [row({ operator: 'ne' }), row({ value: FOREIGN20 }), row({ value: [PERMITTED, FOREIGN20] }), row({ value: `${PERMITTED},${FOREIGN20}` }), row({ value: [[PERMITTED, [FOREIGN20]]] }), row({ value: { id: FOREIGN20 } }), row({ values: [FOREIGN20] }), row({ value: 'short' }), row({ or: [{ value: FOREIGN20 }] }), { filters: [{ fieldName: 'locationId', operator: 'eq', value: FOREIGN20 }] }, { filters: [{ column: 'contact.location_id', operator: 'ne', value: PERMITTED }] }, { filters: [{ name: 'targetLocationId', operator: 'eq', value: FOREIGN20 }] },
    { filters: { locationId: { id: PERMITTED, value: [FOREIGN20] } } }, { filters: { locationId: { value: PERMITTED, values: [FOREIGN20] } } }, { filters: { locationId: { value: PERMITTED, $in: [FOREIGN20] } } }, { filters: { locationId: { id: PERMITTED, more: { $ne: PERMITTED } } } }, { filters: { not: { locationId: PERMITTED } } }, { filters: { locationId: FOREIGN20 } }]) { assert.equal(body(evil), NO, JSON.stringify(evil)); assert.equal(url(flat(evil)), NO, `address ${JSON.stringify(evil)}`); assert.equal(url([['filters', JSON.stringify(evil.filters)]]), NO, `text ${JSON.stringify(evil)}`); assert.equal(body({ filters: JSON.stringify(evil.filters) }), NO, `text in the body ${JSON.stringify(evil)}`); }
  for (const value of [undefined, null, 5, {}, []]) assert.equal(body({ filters: [{ field: 'locationId', operator: 'eq', value }] }), NO, 'nobody can read it');
  // The data of a webhook is no filter.
  for (const pair of [{ key: 'location_id', value: '{{location.id}}' }, { key: 'locationId', value: PERMITTED }, { name: 'locationId', type: 'text' }]) assert.equal(body({ customData: [pair] }), undefined, JSON.stringify(pair)); assert.equal(body({ customData: [{ key: 'location_id', value: FOREIGN20 }] }), NO);
  // Plain addresses stay as they were.
  for (const q of [[['query', 'a.b [c]']], [['filter', '{not json']], [['tags[]', 'a'], ['tags[]', 'b']], [['__proto__[x]', '1']]]) assert.equal(url(q), undefined, JSON.stringify(q));
});

test('raw_request: inside a filter only known words may stand around the sub-account', () => {
  const NO = CODES.LOCATION_FORBIDDEN, body = (b) => checkLocationBinding(raw({ method: 'POST', path: '/contacts/search', body: { locationId: PERMITTED, ...b } }))?.code, mine = { field: 'locationId', operator: 'eq', value: PERMITTED };
  for (const evil of [{ 'filter.not.locationId': PERMITTED }, { 'locationId[$ne]': PERMITTED }, { 'filter[locationId][isNot]': PERMITTED }, { filters: { 'locationId.$ne': PERMITTED } }, { filters: [{ ...mine, matcher: 'x' }] }, { filters: [{ field: 'locationId', type: 'not', value: PERMITTED }] }, { filters: [{ field: 'locationId', type: 'is_not', value: PERMITTED }] }, { filters: [{ field: 'locationId', test: 'other', value: PERMITTED }] },
    { filters: [{ operator: 'not', filters: [mine] }] }, { filters: [{ group: 'NOT', filters: [mine] }] }, { logic: 'nor', filters: [mine] }, { exclude: true, filters: [mine] }, { filters: { isNotOneOf: { locationId: PERMITTED } } }, { filters: { 'must-not': [mine] } }, { filters: { '!': { locationId: PERMITTED } } }, { where: { noneOf: [mine] } }, { query: { bool: { mustNot: { locationId: PERMITTED } } } }]) assert.equal(body(evil), NO, JSON.stringify(evil));
  for (const good of [{ filters: [{ group: 'AND', filters: [mine, { field: 'tags', operator: 'not_contains', value: 'x' }] }] }, { logic: 'and', filters: [mine] }, { exclude: false, filters: [mine] }, { 'filter.locationId': PERMITTED }, { 'filters[0].locationId.value': PERMITTED }, { filters: { isNotOneOf: { city: 'Rome' } } }, { doNotContact: { locationId: PERMITTED } }, { filters: [{ field: 'status', operator: 'not', value: 'x' }] }, { customData: [{ key: 'location_id', value: PERMITTED, note: 'x' }] }]) assert.equal(body(good), undefined, JSON.stringify(good));
});

test('raw_request: a row that nobody knows, a group that is no "and", a word beside the filter in the address, and other names of a filter', () => {
  const NO = CODES.LOCATION_FORBIDDEN, mine = { field: 'locationId', operator: 'eq', value: PERMITTED }, body = (b) => checkLocationBinding(raw({ method: 'POST', path: '/contacts/search', body: { locationId: PERMITTED, ...b } }))?.code, url = (q) => checkLocationBinding(raw({ path: `/contacts/x?${new URLSearchParams(q)}` }))?.code;
  for (const evil of [{ filters: [{ field: 'locationId', isnt: PERMITTED }] }, { filters: [{ field: 'locationId' }] }, { filters: [{ field: 'locationId', other: [FOREIGN20] }] }, { filters: [{ op: 'or', filters: [mine, { field: 'status', operator: 'eq', value: 'x' }] }] }, { logic: 'any', filters: [mine] }, { filters: [{ operator: 'is not', filters: [mine] }] }, { filters: [{ field: 'x', operator: 'not_any', filters: [mine] }] }, { filters: [{ operator: 'xor', rows: [mine] }] }, { type: 'or', filters: [mine] },
    { searchFilters: [{ ...mine, operator: 'ne' }] }, { filterGroups: { not: [mine] } }, { segmentRules: { exclude: [mine] } }, { data: { notIn: [mine] } }, { advancedQuery: { noneOf: [mine] } }]) assert.equal(body(evil), NO, JSON.stringify(evil));
  for (const good of [{ type: 'contact', filters: [mine] }, { filters: [{ group: 'AND', filters: [mine] }] }, { filters: [{ group: 'OR', filters: [{ field: 'city', operator: 'eq', value: 'Rome' }] }] }, { searchFilters: [mine] }, { filters: [{ field: 'tags', operator: 'not_contains', value: ['x'] }] }]) assert.equal(body(good), undefined, JSON.stringify(good));
  const flat = [['filters[0][field]', 'locationId'], ['filters[0][operator]', 'eq'], ['filters[0][value]', PERMITTED]]; assert.equal(url(flat), undefined); assert.equal(url([...flat, ['logic', 'and']]), undefined); assert.equal(url([...flat, ['type', 'contact']]), undefined);
  for (const more of [['exclude', 'true'], ['not', '1'], ['logic', 'or'], ['operator', 'nor'], ['negate', 'yes'], ['type', 'not']]) assert.equal(url([...flat, more]), NO, more.join('='));
});

test('raw_request: a filter that is sent as a text in JSON is read under each name of a filter, and a joining word in a list counts', () => {
  const NO = CODES.LOCATION_FORBIDDEN, body = (b) => checkLocationBinding(raw({ method: 'POST', path: '/contacts/search', body: { locationId: PERMITTED, ...b } }))?.code, row = (operator, value = PERMITTED) => JSON.stringify([{ field: 'locationId', operator, value }]);
  for (const name of ['filters', 'searchFilters', 'criteria', 'rules', 'segmentRules', 'where', 'conditions']) { assert.equal(body({ [name]: row('ne') }), NO, name); assert.equal(body({ [name]: row('eq', FOREIGN20) }), NO, name); assert.equal(body({ [name]: row('eq') }), undefined, name); }
  assert.equal(body({ logic: ['and', 'or'], filters: JSON.parse(row('eq')) }), NO); assert.equal(body({ logic: ['and'], filters: JSON.parse(row('eq')) }), undefined); assert.equal(body({ criteria: '[not json' }), undefined);
});
