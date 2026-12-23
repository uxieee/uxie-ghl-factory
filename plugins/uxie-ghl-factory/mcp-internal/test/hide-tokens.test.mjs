// A token that a caller puts into an argument does not come back in the answer of that call (bl-1575). One place does it:
// hideSent() in core/sent-tokens.mjs, over the finished answer. What HighLevel stores is shown as it is: token-round-trip.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { ok, fail, fromHttp, containsSecrets } from '../core/errors.mjs';
import { hideTokens, hideSent, hasToken } from '../core/sent-tokens.mjs';
import { run, TOKENS as T } from './helpers/tokens.mjs';

test('a token is hidden wherever it stands in a text, and the words around it stay', () => {
  for (const [name, token] of Object.entries(T)) {
    for (const [text, want] of [[token, '<redacted>'], [`the key is ${token} please`, 'the key is <redacted> please'], [`"${token}"`, '"<redacted>"'], [`(key=${token};x)`, '(key=<redacted>;x)'], [`a_${token},b`, 'a_<redacted>,b'], [`${token}\n${token}`, '<redacted>\n<redacted>'], [`/hooks/key%20is%20${token}%20x`, '/hooks/key%20is%20<redacted>%20x'], [`\\n${token}\\t`, '\\n<redacted>\\t']]) {
      assert.equal(hideTokens(text), want, `${name}: ${text.slice(0, 20)}`);
    }
    assert.equal(hasToken({ a: [`x ${token}`] }), true, name); assert.equal(hasToken({ a: ['x'], b: undefined }), false);
  }
});

test('an error text that comes from HighLevel is hidden by its shape; a text that the caller copies back is not', () => {
  for (const [name, token] of Object.entries(T)) {
    for (const body of [{ message: `bad key ${token}` }, `bad key ${token}`, { errors: [{ value: token }] }]) for (const status of [400, 401, 403, 404, 409, 422, 500]) assert.ok(!JSON.stringify(fromHttp(status, body)).includes(token), `${name} ${status}`);
    assert.ok(JSON.stringify(fail('X', `the stored prompt is: ${token}`, '')).includes(token), name);
  }
});

test('of an answer only the tokens of this call are hidden: as sent, in other capitals, in an address, or cut', () => {
  const other = `pit-${'9f8e7d6c-9f8e-4d6c-8b5a-9f8e7d6c5b4a'}`;
  for (const [name, token] of Object.entries(T)) {
    const args = { types: ['a', `the key is ${token} please`], deep: { [token]: 1 } };
    const cutAt = token.slice(0, 20);
    for (const text of [token, token.toLowerCase(), encodeURIComponent(`x ${token} y`), `${cutAt}…`, `x_${token}_y`, `${cutAt}.`, `${cutAt}...`, `${cutAt}/next`, `${cutAt}%20next`, `${cutAt}-x`, `${cutAt}~`, `${token}-copy`, `${token}/a`, `${token}${token}`]) {
      const out = hideSent(`stored ${other} and ${text}.`, args);
      assert.ok(out.startsWith(`stored ${other} and `), `${name}: ${out}`); assert.ok(out.includes('<redacted>') && !out.toLowerCase().includes(token.slice(0, 17).toLowerCase()), `${name}: ${out}`);
    }
    assert.equal(hideSent(`stored ${token}`, { types: ['a'] }), `stored ${token}`, `${name}: a token that this call did not send stays`);
    // ok() and fail() leave it: a read must show what is stored.
    assert.ok(JSON.stringify(ok({ value: `x ${token}` })).includes(token), name); assert.ok(JSON.stringify(fail('X', `x ${token}`, '')).includes(token), name);
  }
  const signing = `whsec${'_'}${run(20)}+/${run(10)}==`;
  assert.equal(hideSent(`/a?b=${encodeURIComponent(signing)}&c`, { a: signing }), '/a?b=<redacted>&c', 'written for an address');
  const stored = `${T['sk-ant-'].slice(0, 15)}${run(30, 'Zz9')}`;
  assert.equal(hideSent(`stored ${stored}`, { a: T['sk-ant-'] }), `stored ${stored}`, 'another token of the same maker stays');
  assert.equal(hideSent(`İ ${T['pit-'].slice(0, 20)}. and /a%20b`, { a: T['pit-'] }), 'İ <redacted>. and /a%20b', 'only the letters of the token go');
  const twice = `AMf${'-'}abcdefghijkl`.repeat(2);
  assert.equal(hideSent(`a ${twice} b`, { a: twice }), 'a <redacted> b', 'a token that repeats itself');
  assert.equal(hideSent('x', undefined), 'x'); assert.equal(hideSent('sk-ant-api03-other', { a: T['sk-ant-'] }), 'sk-ant-api03-other', 'the same first letters are not the same token');
});

test('what only looks like one stays: ids, words, and the keys that a page shows to everybody', () => {
  for (const text of ['f'.repeat(24), 'a1'.repeat(12), '00000000-0000-4000-8000-000000000000', 'cockpit-0a1b2c3d0a1b2c3d0a1b', 'pit-stop at the arm-pit-line', 'risk-proj-management-dashboard-2026-plan', 'desk-ant-farm', 'sk-ant-colony-optimisation-guide', 'sk-proj-management-in-2026-for-teams', 'sk-ant-Colony-Optimisation-Guide', 'SG.1 and SG.2', 'AKIA', 'AKIAsmall', 'AMf-1', 'whsec_', 'sk_live_', 'github_pat_',
    `pk${'_live_'}${run(24)}`, `AI${'za'}${run(35)}`, 'Basic subscription information', 'https://example.com/a?key=1']) assert.equal(hideTokens(text), text, text);
});

test('page code with such a text is not refused: only answers hide it', () => {
  for (const [name, token] of Object.entries(T).filter(([n]) => ['sk-proj-', 'sk-ant-', 'whsec_', 'github_pat_', 'SG.', 'AKIA', 'AMf-'].includes(n))) {
    assert.equal(containsSecrets({ note: `x ${token}` }), false, name);
  }
});

/** A client over the real server; HighLevel holds nothing. */
async function client(tools) {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' }); const sent = [];
  const answer = async (method, path, body) => { sent.push(`${path} ${JSON.stringify(body ?? '')}`); return { ok: true, status: 200, json: { workflows: [], total: 0, count: 0, hits: [] } }; };
  registerTools(server, { state: { allowedLocations: new Set(['LOC']) }, sleep: async () => {}, rereadOptions: { tries: 1, delays: [0], sleep: async () => {} }, makeGw: () => ({ rail: 'jwt', uid: 'U', loc: 'LOC', companyId: 'CMP', call: answer, callWithMeta: answer }) }, tools);
  const c = new Client({ name: 'test-client', version: '0.0.0' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await c.connect(a);
  return { sent, close: () => c.close(), ask: async (name, args) => (await c.callTool({ name, arguments: args })).content[0].text };
}

test('find_workflows_using: a token inside a word group or as an item of a real list is hidden, and the search goes on', async () => {
  const { ask, close } = await client();
  for (const [name, token] of Object.entries(T)) {
    for (const types of [`the key is ${token} please, contact_tag`, `contact_tag, key=${token}`, ['contact_tag', token], ['contact_tag', `the key is ${token} please`]]) {
      const text = await ask('find_workflows_using', { locationId: 'LOC', types });
      assert.ok(!text.includes(token) && !text.includes(token.slice(-16)), `${name}: ${text.slice(0, 300)}`);
      const r = JSON.parse(text);
      assert.equal(r.ok, true, `${name} ${JSON.stringify(types).slice(0, 40)}: ${text.slice(0, 300)}`); assert.ok(r.data.searched.includes('contact_tag')); assert.ok(r.data.searched.some((s) => s.includes('<redacted>')));
    }
  }
  await close();
});

test('no tool repeats a token: every text argument of every tool, in the preview or the answer', async () => {
  const { ask, close } = await client();
  const token = T['pit-']; const text = `TEST the key is ${token} please`;
  const fill = (type, depth = 0) => {
    const def = type?._zod?.def;
    if (!def || depth > 6) return undefined;
    if (def.innerType) return fill(def.innerType, depth);
    if (def.type === 'pipe') return fill(def.in, depth);
    if (def.type === 'string') return text;
    if (def.type === 'number') return 1;
    if (def.type === 'boolean') return false;
    if (def.type === 'enum') return Object.values(def.entries)[0];
    if (def.type === 'literal') return def.values[0];
    if (def.type === 'array') { const item = fill(def.element, depth + 1); return item === undefined ? undefined : [item]; }
    if (def.type === 'union') return fill(def.options[0], depth);
    if (def.type === 'record') { const v = fill(def.valueType, depth + 1); return v === undefined ? { any: text } : { any: v }; }
    if (def.type === 'object') return Object.fromEntries(Object.entries(def.shape).map(([k, t]) => [k, fill(t, depth + 1)]).filter(([, v]) => v !== undefined).concat(Object.keys(def.shape).length ? [] : [['name', text]]));
    return text;
  };
  let repeated = 0; let asked = 0;
  for (const tool of TOOLS.filter((t) => t.name !== 'set_token_file')) {
    const all = { ...fill(tool.inputSchema), locationId: 'LOC' };
    delete all.confirm; delete all.tokenFile; delete all.writeTo; delete all.specPath; delete all.opsPath;
    if (!('locationId' in tool.inputSchema.shape)) delete all.locationId;
    // All arguments at once, and each text argument on its own next to the ones that must be there.
    const must = Object.fromEntries(Object.entries(all).filter(([k]) => !tool.inputSchema.shape[k]?.safeParse(undefined).success));
    for (const args of [all, must, ...Object.keys(all).filter((k) => !(k in must)).map((k) => ({ ...must, [k]: all[k] }))]) {
      const answer = await ask(tool.name, args); asked += 1;
      assert.ok(!answer.includes(token) && !answer.includes(token.slice(4)), `${tool.name} ${Object.keys(args)}: ${answer.slice(Math.max(0, answer.indexOf(token.slice(4)) - 200), answer.indexOf(token.slice(4)) + 60)}`);
      if (answer.includes('<redacted>')) repeated += 1;
    }
  }
  assert.ok(asked > 600 && repeated > 40, `${asked} calls, ${repeated} answers repeat a text`);
  await close();
});
