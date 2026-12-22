// bl-1564: search_endpoints refused 11 of 145 real calls for wrong arguments. A form with one clear meaning is accepted: a number
// or a switch as text, one value where a list is expected, JSON text where an object is expected, another name for the query.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { TOOLS, registerTools } from '../core/tools.mjs';
import { readArgs } from '../core/lenient-args.mjs';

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
    { search: 'list workflow folders', method: ['GET'], limit: 5 },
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
const read = (args, more) => readArgs({ ...shape, ...more }, args);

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
  assert.deepEqual(read({ list: 'Hello, world' }), { list: ['Hello, world'] }, 'a sentence is not cut');
});

test('null means "not given" in a read tool, and stays in a tool that writes', () => {
  assert.deepEqual(read({ n: null, s: 'a' }), { s: 'a' });
  assert.deepEqual(read({ n: null }, { confirm: z.boolean() }), { n: null });
});

test('another name of the search is not used in a tool that writes', () => {
  assert.deepEqual(readArgs({ search: z.string().optional() }, { query: 'x' }), { search: 'x' });
  assert.deepEqual(readArgs({ search: z.string().optional(), confirm: z.boolean() }, { query: 'x' }), { query: 'x' });
  assert.deepEqual(readArgs({ search: z.string().optional(), query: z.string().optional() }, { q: 'x' }), { q: 'x' }, 'two search arguments: not clear');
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
