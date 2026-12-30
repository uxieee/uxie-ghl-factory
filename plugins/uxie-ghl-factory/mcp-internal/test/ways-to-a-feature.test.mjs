import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';

// Can somebody who knows only the NAME of a HighLevel feature find the way to it? The fixture is a fixed list of
// [the name, the way]: a route, a tool, or a step type that ran live for that feature. The way has to stand under
// the first ten answers of search_endpoints (or of search_step_types for a step or a start of a workflow).
//
// It keeps a new sentence from pushing another way out of sight. When one goes missing, the sentence of ITS row is
// the thing to repair, in the words of an owner; do not take the line out of the list to make this pass.
const WAYS = JSON.parse(readFileSync(new URL('./fixtures/ways-to-a-feature.json', import.meta.url), 'utf8'));
const ask = async (tool, intent) => (await TOOLS.find((t) => t.name === tool).handler({ intent, limit: 10 }, {})).data.results ?? [];
const shape = (path) => path.replace(/\{\w+\}|:\w+/g, "*").replace(/\/$/, "");

test('each feature of the list is found by its name', async () => {
  assert.ok(WAYS.length > 400, `only ${WAYS.length} features`);
  const lost = [];
  for (const [name, way] of WAYS) {
    const [kind, what] = [way.split(' ')[0], way.split(' ').slice(1).join(' ')];
    const hit = kind === 'type' ? (await ask('search_step_types', name)).some((r) => r.type === what)
      : (await ask('search_endpoints', name)).some((r) => (kind === 'tool' ? (r.coveredBy ?? []).includes(what)
        : r.method === kind && shape(r.path) === shape(what)));
    if (!hit) lost.push(`${name} -> ${way}`);
  }
  assert.deepEqual(lost, []);
});
