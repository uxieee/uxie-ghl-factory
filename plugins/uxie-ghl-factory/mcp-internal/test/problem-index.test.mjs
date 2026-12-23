// The index from a business problem to the HighLevel features that help (ghl-orientation/references/problem-index.md).
// These tests check its shape and that every skill and official command it names exists. Whether "proven" is TRUE is
// checked outside this public repo, against the project's own records of live runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILLS = resolve(HERE, '../../skills');
const text = readFileSync(join(SKILLS, 'ghl-orientation/references/problem-index.md'), 'utf8');
const ops = new Map(JSON.parse(readFileSync(resolve(HERE, '../catalog/public-ops.json'), 'utf8')).ops.map((o) => [o.id, o]));

const HEADER = '| # | When the user says | What helps | It needs | Build it with | Status |';
const NUMBERS = Array.from({ length: 21 }, (_, i) => i + 1);
const rows = text.split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => {
  const cells = l.split('|').slice(1, -1).map((c) => c.trim());
  return { n: Number(cells[0]), cells, build: cells[4] ?? '', status: cells[5] };
});
const intro = text.slice(0, text.indexOf(HEADER));
const limits = new Map([...text.slice(text.indexOf('## When to choose')).matchAll(/^(\d+)\. (.+)$/gm)].map((m) => [Number(m[1]), m[2]]));
const named = (row) => [...row.build.matchAll(/`([^`]+)`/g)].map((m) => m[1]);

test('21 rows, each complete, with one of two statuses', () => {
  assert.ok(text.includes(HEADER), 'the table header');
  assert.deepEqual(rows.map((r) => r.n), NUMBERS);
  for (const r of rows) {
    assert.equal(r.cells.length, 6, `row ${r.n}`);
    assert.ok(['proven', 'not proven by us'].includes(r.status) && r.cells.every(Boolean), `row ${r.n}`);
  }
});

test('every row says what builds it, and everything it names exists', () => {
  for (const r of rows) {
    assert.ok(named(r).length, `row ${r.n} names nothing`);
    for (const name of named(r)) {
      if (name.includes('__')) {
        assert.ok(ops.has(name), `row ${r.n}: no official command ${name}`);
        assert.equal(ops.get(name).deprecated, false, `row ${r.n}: ${name} is deprecated`);
      } else assert.ok(existsSync(join(SKILLS, name, 'SKILL.md')), `row ${r.n}: no skill ${name}`);
    }
  }
});

test('every row says when to choose something else or what was not seen', () => {
  assert.deepEqual([...limits.keys()], NUMBERS);
});

test('it says what proven does not mean', () => {
  assert.match(text, /"Proven" is not permission/);
  assert.match(text, /each part was proven; the whole chain may not have been run together/i);
});

// The owner's rule: the rows are a starting point. An agent must be free to find a better answer, inside the safety rules.
test('the rows are examples, not the menu', () => {
  assert.match(intro, /These rows are examples, not the menu\./);
  assert.match(intro, /cause/);
  assert.match(intro, /do not force the nearest row/i);
  assert.match(intro, /combine features/i);
  for (const tool of ['`search_endpoints`', '`search_actions`']) assert.ok(intro.includes(tool), tool);
  assert.match(intro, /simplest answer first/i);
  assert.match(intro, /"proven", "not proven by us" or "new idea, not proven by us"/);
  assert.match(intro, /Try anything not proven on one TEST contact first/);
});

test('a new idea does not skip permission, consent or honesty', () => {
  assert.match(intro, /Get a yes before anything sends, calls, publishes or takes money/);
  assert.match(intro, /only people who agreed to that channel, and never those who opted out/);
  assert.match(intro, /say what is not proven/i);
});

// What real work paid for. Each line must keep these facts.
const FACTS = {
  6: [/trigger on "sent" works/, /the app's Send button was not tested/, /ends when the client opens the invoice/, /second workflow, with no trigger/],
  8: [/Not seen: whether the follow-up survives the client opening the estimate/],
  16: [/publish and pause adverts/, /read only/],
  19: [/arrive published and start at once/, /load draft copies \(`duplicate_workflow`\)/, /webhook steps still point to the first account/, /custom values can arrive blank/i, /conflict check does not see items built by hand/],
};
for (const [n, facts] of Object.entries(FACTS)) {
  test(`line ${n} keeps its warnings`, () => { for (const f of facts) assert.match(limits.get(Number(n)), f); });
}

test('it does not promise that a text message arrives', () => {
  assert.match(text, /never saw one arrive/);
});

test('it stays small', () => assert.ok(text.length < 9000, `${text.length}`));
