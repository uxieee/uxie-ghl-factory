// Task 11: an argument that a tool does not use is refused at every level, before any request, and the refusal names the path, the
// key and the allowed keys. zod dropped a nested unknown key before our check could see it, so the call answered ok and did nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TOOLS, registerTools } from '../core/tools.mjs';
import { openNested, unknownKeys, isFree } from '../core/strict-args.mjs';
import { OP_ARGS, EDIT_ARGS, unusedArgs, unusedEditArgs } from '../core/funnel-op-args.mjs';

const L = { locationId: 'LOC' };
const F = { ...L, funnelId: 'F1' };
const P = { ...F, pageId: 'P1', stepId: 'S1', stepName: 'Step 1' };

// Every call goes through a real McpServer, as an agent's call does. A gateway means a request: none may be made.
let client; let gateways = 0;
before(async () => {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerTools(server, { state: { tokenFile: null, allowedLocations: new Set(['LOC']) }, makeGw: () => { gateways += 1; throw new Error('no request is expected'); } });
  client = new Client({ name: 'test-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
});
after(() => client.close());

async function refused(name, args) {
  gateways = 0;
  const raw = await client.callTool({ name, arguments: args });
  const text = raw.content[0].text;
  assert.notEqual(raw.isError, true, `the SDK refused it, not the tool: ${text.slice(0, 300)}`);
  const r = JSON.parse(text);
  assert.equal(r.ok, false, text.slice(0, 300));
  assert.equal(r.code, 'VALIDATION_FAILED', text.slice(0, 300));
  assert.equal(gateways, 0, 'a request was made');
  return r;
}

test('bl-1084: set-cookie-consent with primaryColor → VALIDATION_FAILED, 0 requests', async () => {
  const r = await refused('edit_funnel', { ...F, op: 'set-cookie-consent', confirm: true, cookieConsent: { enabled: true, acknowledged: true, primaryColor: '#123456', policyLinkText: 'Policy' } });
  assert.match(r.detail, /cookieConsent\.primaryColor is not used here/);
  assert.match(r.detail, /cookieConsent\.policyLinkText is not used here/);
  assert.match(r.detail, /Allowed: enabled, acknowledged, complianceType, message, consentExpiration, position, buttons\./);
  assert.match(r.remediation, /builder/);
});

test('bl-935: update-step with step.name → refused, says to use name', async () => {
  const r = await refused('edit_funnel', { ...F, op: 'update-step', stepId: 'S1', step: { name: 'New name', url: '/new' }, confirm: true });
  assert.match(r.detail, /step is not used by update-step/);
  assert.match(`${r.detail} ${r.remediation}`, /`name`/);
  assert.match(`${r.detail} ${r.remediation}`, /`url`/);
});

test('bl-1246: set {nodeId, html} on a paragraph → refused, says extra.text.value', async () => {
  const r = await refused('build_funnel_page', { ...P, edits: [{ op: 'set', nodeId: 'paragraph-1', html: '<p>New</p>' }], confirm: true });
  assert.match(r.detail, /edits\[0\]\.html is not used here/);
  assert.match(r.remediation, /extra: \{text: \{value:/);
});

// The 13 tools of the plan, and the tools that got a nested object later. One invented key at one nested place each.
const NESTED = [
  ['list_workflows', { ...L, sort: { field: 'name', direction: 'asc', inventedKey: 1 } }, 'sort.inventedKey'],
  ['list_agent_sessions', { ...L, agentId: 'A1', metadataFilters: [{ key: 'k', value: 'v', inventedKey: 1 }] }, 'metadataFilters[0].inventedKey'],
  ['edit_workflow', { ...L, workflowId: 'W1', ops: [], previewToken: { version: 1, fingerprint: 'f', inventedKey: 1 } }, 'previewToken.inventedKey'],
  ['repair_workflow', { ...L, workflowId: 'W1', previewToken: { version: 1, fingerprint: 'f', inventedKey: 1 } }, 'previewToken.inventedKey'],
  ['rename_workflow', { ...L, renames: [{ workflowId: 'W1', name: 'A', inventedKey: 1 }] }, 'renames[0].inventedKey'],
  ['find_ghl_site', { ...L, route: { domain: 'www.example.com', path: '/a', inventedKey: 1 } }, 'route.inventedKey'],
  ['edit_redirects', { ...L, op: 'create', to: { type: 'funnel', funnelId: 'F1', stepId: 'S1', inventedKey: 1 } }, 'to.inventedKey'],
  ['edit_pipeline', { ...L, pipelineId: 'PL1', expectedName: 'A', updateStages: [{ id: 'ST1', name: 'A', inventedKey: 1 }] }, 'updateStages[0].inventedKey'],
  ['create_smart_list', { ...L, listName: 'A', groups: [{ match: 'AND', conditions: [], inventedKey: 1 }] }, 'groups[0].inventedKey'],
  ['build_funnel_page', { ...P, edits: [{ op: 'page', background: { color: '#fff', inventedKey: 1 } }] }, 'edits[0].background.inventedKey'],
  ['create_funnel', { ...L, name: 'A', kind: 'blog', blog: { domain: 'www.example.com', urlSlug: 'a', inventedKey: 1 } }, 'blog.inventedKey'],
  ['get_funnel', { ...F, view: 'stats', filters: { filters: [], inventedKey: 1 } }, 'filters.inventedKey'],
  ['edit_funnel', { ...F, op: 'add-header', header: { key: 'X-A', value: '1', inventedKey: 1 } }, 'header.inventedKey'],
];
for (const [name, args, where] of NESTED) {
  test(`${name}: an invented nested key is refused`, async () => {
    const tool = TOOLS.find((t) => t.name === name);
    const parsed = tool.inputSchema.safeParse(args);
    assert.ok(parsed.success, `the example itself is wrong: ${JSON.stringify(parsed.error?.issues)}`);
    const r = await refused(name, args);
    assert.ok(r.detail.includes(`${where} is not used here`), r.detail);
    assert.match(r.detail, /Allowed: \w/);
  });
}

test('an unknown argument at the top is named, with the allowed ones', async () => {
  const r = await refused('get_funnel', { ...F, inventedKey: 1 });
  assert.match(r.detail, /^inventedKey is not used here\. Allowed: .*locationId/);
});

test('a near name is suggested', async () => {
  assert.match((await refused('get_funnel', { ...F, viewe: 'summary' })).remediation, /`view`/);
  const r = await refused('build_funnel_page', { ...P, edits: [{ op: 'set', id: 'paragraph-1', extra: { text: { value: '<p>x</p>' } } }] });
  assert.match(r.remediation, /`nodeId`/);
});

test('an operation at the top of edit_workflow → refused, says to use ops', async () => {
  const r = await refused('edit_workflow', { ...L, workflowId: 'W1', op: 'replaceTag', oldTag: 'A', newTag: 'a' });
  assert.match(r.remediation, /`ops`: \[\{op, …\}\]/);
});

test('a key that looks like a token is not printed', async () => {
  const keys = [`ab${'9'.repeat(22)}`, 'k'.repeat(41), 'has space', '<b>', `pit-${'1a2b'.repeat(8)}`, 'x.y'];
  for (const key of keys) {
    for (const args of [{ ...F, [key]: 1 }, { ...F, view: 'stats', filters: { filters: [], [key]: 1 } }]) {
      const r = await refused('get_funnel', args);
      assert.ok(!JSON.stringify(r).includes(key), key);
      assert.match(r.detail, /name withheld/);
    }
  }
});

test('a nested value that looks like a credential is still refused without a word of it', async () => {
  const secret = `Bearer ${'x'.repeat(24)}`;
  const r = await refused('edit_funnel', { ...F, op: 'add-header', header: { key: 'X-A', value: '1', extraKey: secret } });
  assert.ok(!JSON.stringify(r).includes(secret));
  assert.match(r.detail, /credential-looking/);
});

test('optional, array, union and record shapes are walked', () => {
  const inner = z.object({ a: z.number() });
  const shape = openNested({
    opt: inner.optional(), nul: inner.nullable().optional(), def: inner.default({ a: 1 }), list: z.array(inner).optional(),
    either: z.union([z.string(), inner, z.object({ b: z.number() })]).optional(), map: z.record(z.string(), inner).optional(),
    deep: z.object({ list: z.array(z.object({ x: inner })) }).optional(), strict: inner.strict().optional(),
    free: z.object({ a: z.number() }).passthrough().optional(), any: z.record(z.string(), z.any()).optional(),
  });
  const parse = (v) => z.object(shape).passthrough().parse(v);
  const found = (v) => unknownKeys(shape, parse(v)).map((u) => `${u.path}|${u.key}|${u.allowed}`);
  assert.deepEqual(found({ opt: { a: 1, z: 1 } }), ['opt|z|a']);
  assert.deepEqual(found({ nul: { a: 1, z: 1 } }), ['nul|z|a']);
  assert.deepEqual(found({ nul: null }), []);
  assert.deepEqual(found({ def: { a: 1, z: 1 } }), ['def|z|a']);
  assert.deepEqual(found({ list: [{ a: 1 }, { a: 1, z: 1 }] }), ['list[1]|z|a']);
  assert.deepEqual(found({ either: 'text' }), []);
  assert.deepEqual(found({ either: { b: 1 } }), []);
  assert.deepEqual(found({ either: { b: 1, z: 1 } }), ['either|z|b']);
  assert.deepEqual(found({ map: { one: { a: 1, z: 1 } } }), ['map.one|z|a']);
  assert.deepEqual(found({ deep: { list: [{ x: { a: 1, z: 1 } }] } }), ['deep.list[0].x|z|a']);
  assert.deepEqual(found({ strict: { a: 1, z: 1 } }), ['strict|z|a']);
  assert.deepEqual(found({ free: { a: 1, z: 1 }, any: { z: { y: 1 } } }), []);
  assert.deepEqual(unknownKeys(shape, { top: 1 }), [{ path: '', key: 'top', allowed: Object.keys(shape) }]);
});

test('a spec tool still accepts a free key', () => {
  for (const [name, args] of [['build_workflow', { ...L, spec: { name: 'x', anyKey: { deep: 1 } } }], ['build_course', { ...L, spec: { anyKey: 1 } }],
    ['edit_workflow', { ...L, workflowId: 'W1', ops: [{ op: 'x', anyKey: 1 }] }]]) {
    const { inputSchema } = TOOLS.find((t) => t.name === name);
    assert.deepEqual(unknownKeys(inputSchema.shape, inputSchema.parse(args)), [], name);
  }
});

// Every nested object is judged, or is free for a reason. A new free object must be added here on purpose.
const FREE = {
  spec: 'the compiler of the spec judges it', 'templates[]': 'a stored workflow step', 'ops[]': 'the edit planner judges each op', lintPack: 'the lint pack loader judges it',
  'edits[].hoverAnimation': 'the animation compiler judges its knobs', activate: 'GHL channel settings', 'triggers[]': 'the trigger compiler judges it', riskThresholds: 'the forecast judges it', 'filters[]': 'the forecast judges it',
};
test('every nested object of every tool is judged, or is free for a named reason', () => {
  const walk = (type, path, out) => {
    const def = type?._zod?.def;
    if (!def) return;
    if (def.type === 'object') { if (path) out.push([path, isFree(type)]); for (const [k, v] of Object.entries(def.shape)) walk(v, path ? `${path}.${k}` : k, out); }
    if (def.type === 'array') walk(def.element, `${path}[]`, out);
    if (def.type === 'record') walk(def.valueType, `${path}{}`, out);
    if (def.type === 'union') def.options.forEach((o) => walk(o, path, out));
    if (def.innerType) walk(def.innerType, path, out);
  };
  const free = new Set();
  let judged = 0;
  for (const t of TOOLS) {
    const out = []; walk(t.inputSchema, '', out);
    for (const [path, isOpen] of out) { if (isOpen) free.add(path); else judged += 1; }
  }
  assert.deepEqual([...free].filter((p) => !(p in FREE)).sort(), []);
  assert.ok(judged > 40, `${judged} judged`);
});

test('the schema that an agent reads does not change', async () => {
  const { tools } = await client.listTools();
  const cookie = tools.find((t) => t.name === 'edit_funnel').inputSchema.properties.cookieConsent;
  assert.match(cookie.description, /set-cookie-consent/);
  assert.equal('additionalProperties' in cookie, false);
  assert.equal(tools.find((t) => t.name === 'update_schedule').inputSchema.properties.patch.additionalProperties, false);
});

test('edit_funnel: every op has its list, and names only real arguments', () => {
  const { shape } = TOOLS.find((t) => t.name === 'edit_funnel').inputSchema;
  assert.deepEqual(Object.keys(OP_ARGS).sort(), [...shape.op.options].sort());
  for (const [op, args] of Object.entries(OP_ARGS)) for (const a of args) assert.ok(a.split('.')[0] in shape, `${op}: ${a}`);
  assert.deepEqual(unusedArgs('delete-step', { ...F, op: 'delete-step', stepId: 'S1', expectName: 'A', confirm: true, confirmationToken: 'x' }), []);
  assert.deepEqual(unusedArgs('delete-step', { ...F, op: 'delete-step', stepId: 'S1', name: 'A' }), ['name']);
  assert.deepEqual(unusedArgs('delete-header', { ...F, op: 'delete-header', header: { key: 'X', expectValue: '1' } }), []);
  assert.deepEqual(unusedArgs('delete-header', { ...F, op: 'delete-header', header: { key: 'X', value: '1' } }), ['header.value']);
});

test('build_funnel_page: every edit op has its list, and a key of another op is refused', async () => {
  const edit = TOOLS.find((t) => t.name === 'build_funnel_page').inputSchema.shape.edits.unwrap().element.shape;
  assert.deepEqual(Object.keys(EDIT_ARGS).sort(), [...edit.op.options].sort());
  for (const [op, keys] of Object.entries(EDIT_ARGS)) for (const k of keys) assert.ok(k in edit, `${op}: ${k}`);
  assert.deepEqual(unusedEditArgs({ op: 'clone', nodeId: 'N1', after: 'N2' }), ['after']);
  const r = await refused('build_funnel_page', { ...P, edits: [{ op: 'clone', nodeId: 'N1', after: 'N2' }] });
  assert.match(r.detail, /edits\[0\]\.after is not used by clone\. Allowed: nodeId\./);
});

test('build_funnel_page: an argument for a whole page is refused next to edits, not dropped', async () => {
  const r = await refused('build_funnel_page', { ...P, edits: [{ op: 'remove-node', nodeId: 'N1' }], typography: { headlineFont: 'Inter' } });
  assert.match(r.detail, /typography is not used with `edits`/);
  assert.match(r.remediation, /op `page`/);
});
