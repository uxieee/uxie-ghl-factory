// Every fake HighLevel under a tool that reads back must answer as the real one does: with a new traceId in each answer
// (test/helpers/tools.mjs). Without it a page that was not stored looked "changed", and the tool said "saved".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { TOOLS as CORE } from '../core/tools.mjs';
import { TOOLS, noisy } from './helpers/tools.mjs';

const HERE = new URL('.', import.meta.url);

test('a test that sets the waits of a read-back takes its tools from helpers/tools.mjs', () => {
  const files = readdirSync(HERE).filter((f) => f.endsWith('.test.mjs') && /\brereadOptions\b/.test(readFileSync(new URL(f, HERE), 'utf8')) && !['read-noise.test.mjs', 'read-only-tools.test.mjs'].includes(f));   // the second one runs tools that write nothing
  assert.ok(files.length > 25, String(files.length));
  assert.deepEqual(files.filter((f) => !readFileSync(new URL(f, HERE), 'utf8').includes("from './helpers/tools.mjs'")), []);
  assert.deepEqual(files.filter((f) => /import \{[^}]*\bTOOLS\b[^}]*\} from '\.\.\/core\/tools\.mjs'/.test(readFileSync(new URL(f, HERE), 'utf8'))), []);
});

test('the fake: a new traceId in each answer that is an object, and nothing else changes', async () => {
  const gw = noisy({ uid: 'U', call: async (method, path) => ({ ok: true, status: 200, json: path === '/list' ? [1] : { a: 1 } }) });
  const [one, two] = [await gw.call('GET', '/x'), await gw.call('GET', '/x')];
  assert.notEqual(one.json.traceId, two.json.traceId); assert.equal(one.json.a, 1); assert.deepEqual((await gw.call('GET', '/list')).json, [1]); assert.equal(gw.uid, 'U');
  assert.deepEqual(TOOLS.map((t) => t.name), CORE.map((t) => t.name));
});
