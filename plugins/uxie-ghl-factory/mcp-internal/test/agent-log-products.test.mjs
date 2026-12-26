import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

test('the Sessions table takes the runs of Content AI too, and the tabs beside it do not', () => {
  const of = (n) => TOOLS.find((t) => t.name === n), schemaOf = (n) => { const s = of(n).inputSchema; return typeof s.safeParse === 'function' ? s : null; };
  const names = (n) => JSON.stringify(schemaOf(n) ? schemaOf(n).shape.products.unwrap().element.options ?? schemaOf(n).shape.products.unwrap().element.enum : of(n).inputSchema.products.unwrap().element.options);
  assert.match(names('list_agent_sessions'), /content_ai_text.*content_ai_image/);
  const others = TOOLS.filter((t) => t.name !== 'list_agent_sessions' && t.capabilities?.some((c) => ['/agent-logs/contacts', '/agent-logs/metrics'].includes(c.path))); assert.equal(others.length, 2);
  for (const t of others) assert.doesNotMatch(names(t.name), /content_ai/, t.name);
});
