// bl-1564: search_endpoints refused 11 of 145 real calls for wrong arguments. A form with one clear meaning is accepted: a number
// or a switch as text, one value where a list is expected, JSON text where an object is expected, another name for the query.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { readArgs, isReader, markReader, lenient, understoodOf } from '../core/lenient-args.mjs';
import { scrubSecrets } from '../core/errors.mjs';
import { TOKENS } from './helpers/tokens.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';

let client;
before(async () => {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerTools(server, { state: { tokenFile: null }, makeGw: () => { throw new Error('no request is expected'); } });
  client = new Client({ name: 'test-client', version: '0.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
});
after(() => client.close());
const call = async (name, args) => {
  const raw = await client.callTool({ name, arguments: args });
  return raw.isError ? { protocolError: raw.content[0].text } : JSON.parse(raw.content[0].text);
};
const ids = (r) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); return r.data.results.map((x) => x.id); };

test('bl-1564: search_endpoints accepts the forms that agents send', async () => {
  const want = ids(await call('search_endpoints', { intent: 'list workflow folders', method: 'GET', limit: 5 }));
  assert.equal(want.length, 5);
  for (const args of [
    { intent: 'list workflow folders', method: 'GET', limit: '5' },
    { query: 'list workflow folders', method: 'get', limit: 5 },
    { q: 'list workflow folders', method: ' GET ', limit: 5 },
    { search: 'list workflow folders', method: ['GET'], limit: 5 }, { search: 'list workflow folders', method: ['get', 'GET'], limit: 5 },
    { keywords: ['list', 'workflow', 'folders'], method: 'GET', limit: 5 },
    { intent: ['list workflow folders'], method: 'GET', maxResults: 5 },
    { intent: 'list workflow folders', method: 'GET', limit: 5, locationId: 'LOC' },
  ]) assert.deepEqual(ids(await call('search_endpoints', args)), want, JSON.stringify(args));
});

test('search_endpoints: a path is a search too, and "any" or a list of methods works', async () => {
  assert.ok(ids(await call('search_endpoints', { path: '/workflow/{locationId}/list' })).length > 0);
  const any = ids(await call('search_endpoints', { intent: 'calendar' }));
  for (const method of ['any', 'ALL', '*', '']) assert.deepEqual(ids(await call('search_endpoints', { intent: 'calendar', method })), any, method);
  const two = await call('search_endpoints', { intent: 'calendar', method: 'GET, POST', limit: 50 });
  assert.deepEqual([...new Set(two.data.results.map((x) => x.method))].sort(), ['GET', 'POST']);
  assert.deepEqual(await call('search_endpoints', { intent: 'calendar', method: ['GET', 'POST'], limit: 50 }), two);
});

test('search_endpoints without a word to search says what to send', async () => {
  const r = await call('search_endpoints', { method: 'GET' });
  assert.match(r.protocolError ?? '', /intent/);
  const two = await call('search_endpoints', { query: 'a', keywords: 'b' });
  assert.equal(two.code, 'VALIDATION_FAILED');
  assert.match(two.detail, /keywords is not used here/);
});

test('every read tool with one search argument takes the other names of it', async () => {
  const r = await call('search_step_types', { query: 'send an sms', limit: '3' });
  assert.equal(r.ok, true); assert.equal(r.data.results.length, 3);
  assert.deepEqual(r.data.results, (await call('search_step_types', { intent: 'send an sms', limit: 3 })).data.results);
  const card = await call('describe_step_type', { type: r.data.results[0].type ?? r.data.results[0].key });
  assert.equal(card.ok, true, JSON.stringify(r.data.results[0])); assert.deepEqual(await call('describe_step_type', { stepType: r.data.results[0].type ?? r.data.results[0].key, locationId: 'LOC' }), card);
});

const shape = {
  n: z.number().optional(), b: z.boolean().default(false), s: z.string().optional(), list: z.array(z.string()).optional(), kinds: z.array(z.enum(['draft', 'published'])).optional(),
  nums: z.array(z.number()).optional(), one: z.enum(['Up', 'Down']).optional(), o: z.object({ x: z.number(), y: z.string().optional() }).passthrough().optional(),
  items: z.array(z.object({ x: z.number() }).passthrough()).optional(), either: z.union([z.number(), z.object({ x: z.number() }).passthrough()]).optional(), locationId: z.string().optional(),
};
const markedReader = (shapeOf) => { const inputSchema = lenient(z.object(shapeOf).passthrough()); markReader(inputSchema); return { name: 'words', description: 'a test tool', inputSchema, capabilities: [] }; };
const at = (reads) => ({ reads, path: [], lists: [], texts: [] });
const read = (args, more) => readArgs({ ...shape, ...more }, args, {}, at(true));
const write = (args, options, where = at(false)) => readArgs(shape, args, options, where);

test('a value is changed only when the schema refuses it and the new form fits', () => {
  assert.deepEqual(read({ n: '7' }), { n: 7 });
  assert.deepEqual(read({ n: ' -1.5 ' }), { n: -1.5 });
  assert.deepEqual(read({ b: 'true' }), { b: true });
  assert.deepEqual(read({ b: 'False' }), { b: false });
  assert.deepEqual(read({ s: 12 }), { s: '12' });
  assert.deepEqual(read({ list: 'one' }), { list: ['one'] });
  assert.deepEqual(read({ list: '["a","b"]' }), { list: ['a', 'b'] });
  assert.deepEqual(read({ kinds: 'draft, published' }), { kinds: ['draft', 'published'] });
  assert.deepEqual(read({ nums: ['1', 2] }), { nums: [1, 2] });
  assert.deepEqual(read({ one: 'up' }), { one: 'Up' });
  assert.deepEqual(read({ o: '{"x": 1}' }), { o: { x: 1 } });
  assert.deepEqual(read({ o: { x: '1', free: 'kept' } }), { o: { x: 1, free: 'kept' } });
  assert.deepEqual(read({ items: { x: '1' } }), { items: [{ x: 1 }] });
  assert.deepEqual(read({ either: '3' }), { either: 3 });
  assert.deepEqual(read({ location_id: 'LOC' }), { locationId: 'LOC' });
});

test('a form with more than one meaning stays as it is, so the schema refuses it', () => {
  for (const args of [{ n: 'many' }, { n: '' }, { n: '1,5' }, { n: '0x10' }, { b: 'yes' }, { b: 1 }, { list: { a: 1 } }, { kinds: 'draft, other' }, { one: 'sideways' }, { o: '{broken' }, { o: { x: 'no' } },
    { location_id: 'A', locationId: 'B' }, { s: ['a', 'b'] }, { s: true }]) assert.deepEqual(read(args), args, JSON.stringify(args));
  // a text that is right stays a text, also when it looks like something else
  for (const args of [{ s: '7' }, { s: 'true' }, { s: '["a"]' }, { list: ['a,b'] }]) assert.deepEqual(read(args), args, JSON.stringify(args));
});

const ID = 'a'.repeat(20);
test('a tool that WRITES never makes a list from a text, except from JSON text, one id and one value of an enum', () => {
  for (const [args, want] of [[{ list: '["a, b","c"]' }, ['a, b', 'c']], [{ list: ID }, [ID]], [{ list: ` ${'f'.repeat(24)} ` }, ['f'.repeat(24)]], [{ list: '00000000-0000-4000-8000-000000000000' }, ['00000000-0000-4000-8000-000000000000']]]) {
    const where = at(false);
    assert.deepEqual(write(args, {}, where).list, want, JSON.stringify(args)); assert.deepEqual(where.texts, []);
  }
  assert.deepEqual(write({ kinds: 'Draft' }), { kinds: ['draft'] }); assert.deepEqual(write({ items: { x: '1' } }), { items: [{ x: 1 }] }); assert.deepEqual(write({ nums: 3 }), { nums: [3] });
  for (const [args, path, form] of [[{ list: 'do not contact, customer' }, ['list'], '["first", "second"]'], [{ list: 'customer' }, ['list'], '["first", "second"]'], [{ list: `${ID}, ${ID}` }, ['list'], '["first", "second"]'], [{ list: '[broken' }, ['list'], '["first", "second"]'],
    [{ list: '' }, ['list'], '["first", "second"]'], [{ kinds: 'draft, published' }, ['kinds'], '["first", "second"]'], [{ nums: '1, 2' }, ['nums'], '[1, 2]'], [{ items: 'x' }, ['items'], '[{…}, {…}]']]) {
    const where = at(false);
    assert.deepEqual(write(args, {}, where), args, JSON.stringify(args)); assert.deepEqual(where.texts, [{ path, form }], JSON.stringify(args)); assert.deepEqual(where.lists, []);
  }
});

test('a tool that READS cuts a text at its commas, and notes what it understood', () => {
  for (const [args, want] of [[{ list: 'a, b' }, ['a', 'b']], [{ list: 'Hello, world,' }, ['Hello', 'world']], [{ list: 'one' }, ['one']], [{ kinds: 'draft, published' }, ['draft', 'published']]]) {
    const where = at(true); const key = Object.keys(args)[0];
    assert.deepEqual(readArgs(shape, args, {}, where)[key], want, JSON.stringify(args)); assert.deepEqual(where.lists, [{ path: [key], list: want }]);
  }
  const silent = at(true);
  readArgs(shape, { list: '["a","b"]', kinds: 'draft', nums: ['1'] }, {}, silent); readArgs(shape, { list: ID }, {}, silent); readArgs(shape, { kinds: 'draft, other' }, {}, silent);
  assert.deepEqual(silent.lists, [], 'JSON text, one id and one choice have one meaning; a text that does not fit was not understood');
});

test('set_agent_deployment {excludeTags: "do not contact, customer"} is refused before anything is sent, and shows the list', async () => {
  const args = { locationId: 'LOC', agentId: ID, channel: 'SMS', enabled: true, confirm: true };
  for (const tags of ['do not contact, customer', 'customer']) {
    const { protocolError } = await call('set_agent_deployment', { ...args, excludeTags: tags });
    assert.match(protocolError ?? '', /excludeTags is a list/); assert.match(protocolError, /Nothing was sent\. Send a list: \[\\?"first\\?", \\?"second\\?"\]/); assert.ok(!protocolError.includes('customer'), 'the text is not repeated');
  }
  const { protocolError } = await call('edit_workflow', { locationId: 'LOC', workflowId: ID, ops: 'delete step 1' });
  assert.match(protocolError ?? '', /ops is a list.*Send a list: \[\{…\}, \{…\}\]/);
  assert.match((await call('create_smart_list', { locationId: 'LOC', listName: 'X', conditions: 'tag is vip, active' })).protocolError ?? '', /conditions is a list/);
});

test('no tool that can store something counts as a reader, also when it asks for no confirm', () => {
  const readers = TOOLS.filter((t) => isReader(t.inputSchema)).map((t) => t.name);
  assert.deepEqual(readers.filter((n) => WRITE_RULES[n] && !WRITE_RULES[n].leaveAlone), []); assert.deepEqual(readers.filter((n) => 'confirm' in TOOLS.find((t) => t.name === n).inputSchema.shape), []);
  assert.ok(TOOLS.some((t) => WRITE_RULES[t.name] && !WRITE_RULES[t.name].leaveAlone && !('confirm' in t.inputSchema.shape)), 'there are such tools');
  for (const name of ['search_endpoints', 'find_workflows_using', 'list_workflows', 'get_funnel']) assert.ok(readers.includes(name), name);
});

test('every write tool: no list argument takes a text with commas, at any depth', () => {
  const lists = (type, path = []) => { const def = type?._zod?.def; if (!def) return []; if (def.innerType) return lists(def.innerType, path); if (def.type === 'array') return [path]; if (def.type === 'object') return Object.entries(def.shape).flatMap(([k, t]) => lists(t, [...path, k])); return []; };
  let seen = 0;
  for (const tool of TOOLS.filter((t) => 'confirm' in t.inputSchema.shape || (WRITE_RULES[t.name] && !WRITE_RULES[t.name].leaveAlone))) for (const path of lists(tool.inputSchema)) {
    const args = {}; path.reduce((o, k, i) => (o[k] = i === path.length - 1 ? 'one, two' : {}), args); seen += 1;
    const { error } = tool.inputSchema.safeParse(args);
    assert.ok(error?.issues.some((i) => i.path.join('.') === path.join('.')), `${tool.name} ${path.join('.')} took a text for a list`);
  }
  assert.ok(seen > 40, String(seen));
});

/** A client whose tools reach a HighLevel that holds nothing. more: what else the server is started with. */
async function reading(tools, more = {}) {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' }); const asked = [];
  registerTools(server, { state: { allowedLocations: new Set(['LOC']) }, makeGw: () => ({ rail: 'jwt', call: async (method, path, body) => { asked.push(body); return { ok: true, status: 200, json: { workflows: [], total: 0, count: 0, hits: [] } }; } }), ...more }, tools);
  const reader = new Client({ name: 'test-client', version: '0.0.0' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await reader.connect(a);
  return { asked, reader, ask: async (name, args) => (await reader.callTool({ name, arguments: args })).content[0].text };
}

test('a call that is refused never repeats the text of a list: a token in it appears nowhere in the answer', async () => {
  const { asked, reader, ask } = await reading();
  const jwt = `eyJ${'h'.repeat(20)}.${'p'.repeat(24)}.sig`; const pit = `pit-${'0a1b2c3d'.repeat(4)}`;
  for (const token of [jwt, pit, `Bearer ${jwt}`]) for (const types of [`contact_tag, ${token}`, token, `${token}, ${token}`]) {
    for (const more of [{}, { inventedKey: 1 }, { locationId: 'OTHER' }, { limit: 0 }]) {
      const text = await ask('find_workflows_using', { locationId: 'LOC', types, ...more });
      assert.ok(!text.includes(token) && !text.includes(token.slice(-24)), `${JSON.stringify(more)}: ${text.slice(0, 400)}`); assert.ok(!text.includes('understood'), text.slice(0, 400));
    }
  }
  // Refused for another reason, and nothing in it is secret: still not a word of the text.
  for (const more of [{ inventedKey: 1 }, { locationId: 'OTHER' }]) {
    const r = JSON.parse(await ask('find_workflows_using', { locationId: 'LOC', types: 'first_word, second_word', ...more }));
    assert.equal(r.ok, false); assert.equal('understood' in r, false); assert.ok(!JSON.stringify(r).includes('second_word'));
  }
  assert.equal(asked.length, 0, 'no request was made');
  await reader.close();
});

test('what was understood is scrubbed and short, also when the check of the arguments does not know the secret', async () => {
  const words = markedReader({ words: z.array(z.string()) }); const secret = `ey${'J'.repeat(30)}`;
  const { reader, ask } = await reading([{ ...words, handler: async () => ({ ok: true, data: {} }) }]);
  const { understood } = JSON.parse(await ask('words', { words: `${'w'.repeat(300)}, ${Array.from({ length: 40 }, (_, i) => `n${i}`).join(', ')}` }));
  assert.ok(understood.words[0].length <= 61, String(understood.words[0].length)); assert.match(understood.words[0], /^w+…$/); assert.equal(understood.words.length, 21); assert.equal(understood.words.at(-1), '… 21 more');
  assert.ok(!(await ask('words', { words: `a, ${secret}` })).includes(secret));
  assert.equal(understoodOf(words.inputSchema.parse({ words: `${'w'.repeat(48)} ${TOKENS['pit-']}, two` }), scrubSecrets).words[0], `${'w'.repeat(48)} <redacted>`, 'hidden before it is cut');
  assert.deepEqual(understoodOf(words.inputSchema.parse({ words: 'one, two' }), () => ({ words: '<redacted>' })), { words: ['<redacted>'] }, 'a list that was taken out whole');
  assert.deepEqual(understoodOf(words.inputSchema.parse({ words: `one, ${secret}` }), scrubSecrets).words[0], 'one'); assert.ok(!JSON.stringify(understoodOf(words.inputSchema.parse({ words: `one, ${secret}` }), scrubSecrets)).includes(secret));
  await reader.close();
});

test('a read tool says how it read a text: find_workflows_using types "a, b"', async () => {
  const { asked, reader, ask } = await reading();
  const go = async (types) => JSON.parse(await ask('find_workflows_using', { locationId: 'LOC', types }));
  const text = await go('contact_tag, customer_reply');
  assert.deepEqual(text.understood, { types: ['contact_tag', 'customer_reply'] }, JSON.stringify(text).slice(0, 300));
  const { understood, ...rest } = text;
  assert.deepEqual(await go(['contact_tag', 'customer_reply']), rest); assert.deepEqual(asked[0], asked[1]);
  await reader.close();
});

test('null means "not given" in a read tool, and stays in a tool that writes', () => {
  assert.deepEqual(read({ n: null, s: 'a' }), { s: 'a' });
  assert.deepEqual(write({ n: null }), { n: null });
});

test('another name of the search is not used in a tool that writes', () => {
  assert.deepEqual(readArgs({ search: z.string().optional() }, { query: 'x' }, {}, at(true)), { search: 'x' });
  assert.deepEqual(readArgs({ search: z.string().optional() }, { query: 'x' }), { query: 'x' }, 'a tool counts as a writer until it is known to read');
  assert.deepEqual(readArgs({ search: z.string().optional(), query: z.string().optional() }, { q: 'x' }, {}, at(true)), { q: 'x' }, 'two search arguments: not clear');
});

test('the caller\'s object is not changed, and the schema that an agent reads is the same', async () => {
  const args = { n: '7', location_id: 'LOC' }; read(args);
  assert.deepEqual(args, { n: '7', location_id: 'LOC' });
  const { inputSchema } = (await client.listTools()).tools.find((t) => t.name === 'search_endpoints');
  assert.deepEqual(inputSchema.required, ['intent']);
  assert.deepEqual(Object.keys(inputSchema.properties), ['intent', 'method', 'limit']);
});

test('text that hides a credential in JSON is still refused', async () => {
  const secret = `Bearer ${'x'.repeat(24)}`;
  const tool = TOOLS.find((t) => t.name === 'validate_workflow');
  assert.ok(tool);
  const r = await call('validate_workflow', { locationId: 'LOC', spec: JSON.stringify({ name: 'x', note: secret }) });
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.ok(!JSON.stringify(r).includes(secret));
});
