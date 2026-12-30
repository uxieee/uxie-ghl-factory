import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';

// Can somebody who knows only the NAME of a HighLevel feature find the way to it? The fixture is a fixed list of
// [the name, the way, its place when the list was made]: a route, a tool, or a step type for that feature. The way has
// to stand under the first ten answers of search_endpoints (or of search_step_types for a step or a start of a
// workflow), and not more than five places below the place in the list, or three when it stood under the first three.
//
// It keeps a new sentence, or a change of the search, from pushing another way out of sight. When one goes missing or
// sinks, the sentence of ITS row is the thing to repair, short and true, in the words of an owner.
// A line may change or go only when a record of a live run shows that the way was wrong; the commit then says so, and
// the number below changes with it.
//
// Not in the list, so nothing here watches them: the features that only search_actions of the public server finds,
// the ones that only the names and descriptions of our tools show, and the ones that nobody finds yet.
const WAYS = JSON.parse(readFileSync(new URL('./fixtures/ways-to-a-feature.json', import.meta.url), 'utf8'));
const NUMBER = 800, FIRST = 10, sinks = (place) => (place <= 3 ? 3 : 5);
const ask = async (tool, intent) => (await TOOLS.find((t) => t.name === tool).handler({ intent, limit: FIRST }, {})).data.results ?? [];
const shape = (path) => path.replace(/\{\w+\}|:\w+/g, '*').replace(/\/$/, '');

test('the list is whole: each line once, with its place, and none is lost', () => {
  assert.equal(WAYS.length, NUMBER);
  assert.equal(new Set(WAYS.map(([name, way]) => `${name} -> ${way}`)).size, NUMBER);
  for (const [name, way, place] of WAYS) assert.ok(name && way && Number.isInteger(place) && place >= 1 && place <= FIRST, `${name} -> ${way}: ${place}`);
});
test('each feature of the list is found by its name, and its way does not sink', async () => {
  const lost = [], sunk = [];
  for (const [name, way, place] of WAYS) {
    const [kind, what] = [way.split(' ')[0], way.split(' ').slice(1).join(' ')];
    const now = 1 + (kind === 'type' ? (await ask('search_step_types', name)).findIndex((r) => r.type === what)
      : (await ask('search_endpoints', name)).findIndex((r) => (kind === 'tool' ? (r.coveredBy ?? []).includes(what)
        : r.method === kind && shape(r.path) === shape(what))));
    if (!now) lost.push(`${name} -> ${way}`); else if (now > place + sinks(place)) sunk.push(`${name} -> ${way}: place ${place}, now ${now}`);
  }
  assert.deepEqual({ lost, sunk }, { lost: [], sunk: [] });
});
