// Claude Code gives the model one list of all skills, with a size limit. A skill that does not fit is listed by name only, so the
// model cannot see what it is for. The script reads that list from a session file, and makes a copy of the plugin in which the
// hidden texts are gone, because `claude plugin eval` loads this plugin alone and there every text fits.
// The session file's format is not documented. A list that cannot be read must stop the script, never read as "0 hidden".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './_tmp.mjs';

const SCRIPT = fileURLToPath(new URL('../../../../eval-harness/scripts/skill-visibility.mjs', import.meta.url));
const { parseListing, makeAsSeen } = await import(SCRIPT);

const LIST = '- uxie-ghl-factory:a: Text\n- uxie-ghl-factory:b\n- other:c: T\n- other:d';
// `skillCount` is the number of entries here, unless a test gives another one.
const row = (content, extra = {}) => {
  const skillCount = String(content).split('\n').filter((l) => l.startsWith('- ')).length;
  return `${JSON.stringify({ type: 'attachment', attachment: { type: 'skill_listing', content, isInitial: true, skillCount, ...extra } })}\n`;
};
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

const put = (file, text) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text); };
const skill = (name) => `---\nname: ${name}\ndescription: "What ${name} is for: a long text"\n---\n# ${name}\n\ndescription: this line is in the body\n`;
function plugin() {
  const dir = join(tempDir('skill-visibility-'), 'plugin');
  for (const n of ['a', 'b']) put(join(dir, 'skills', n, 'SKILL.md'), skill(n));
  put(join(dir, 'skills', 'a', 'references', 'r.md'), 'reference\n');
  put(join(dir, 'commands', 'k.md'), '---\ndescription: What the command is for\n---\nBody\n');
  put(join(dir, 'mcp-internal', 'node_modules', 'x', 'index.js'), 'x\n');
  put(join(dir, 'mcp-internal', 'core.mjs'), 'core\n');
  return dir;
}
const files = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();
const treeHash = (dir) => { const h = createHash('sha256'); for (const f of files(dir)) h.update(f).update(readFileSync(f)); return h.digest('hex'); };
const read = (...p) => readFileSync(join(...p), 'utf8');

test('splits shown and hidden by whether text follows the name', () => {
  assert.deepEqual(parseListing(row(LIST)), { total: 4, chars: 70, shown: ['a'], hidden: ['b'] });
});

test('no listing is an error, never "0 hidden"', () => {
  assert.throws(() => parseListing('{"type":"user"}\n'), /NO_LISTING/);
  assert.throws(() => parseListing(''), /NO_LISTING/);
});

test('a listing in a changed format is an error too', () => {
  assert.throws(() => parseListing(row('* uxie-ghl-factory:a: Text')), /NO_LISTING/, 'other bullet');
  assert.throws(() => parseListing(row('- other:c: T')), /NO_LISTING/, 'none of our skills');
  assert.throws(() => parseListing(row([{ name: 'uxie-ghl-factory:a' }])), /NO_LISTING/, 'content is not text');
  assert.throws(() => parseListing(row(LIST, { skillCount: 5 })), /NO_LISTING/, 'the count disagrees');
  assert.throws(() => parseListing(row(LIST, { isInitial: false })), /NO_LISTING/, 'an update is not the whole list');
});

test('a listing without its count is an error: nothing shows that all entries were read', () => {
  assert.throws(() => parseListing(row(LIST, { skillCount: undefined })), /NO_LISTING.*skillCount/);
});

test('a marker that we do not know is an error, never a text that the model can read', () => {
  for (const b of ['b: (description omitted)', 'b (description omitted)', 'b: [truncated]', 'b: <hidden>', 'b: …', 'b: ...', 'b: description omitted', 'b: Description not shown.']) {
    assert.throws(() => parseListing(row(`- uxie-ghl-factory:a: Text\n- uxie-ghl-factory:${b}`)), /NO_LISTING.*uxie-ghl-factory:b/, b);
  }
  // CONTROL: a real text may hold such a word, or start with a bracket.
  for (const t of ['Find why a form edit lost fields that the builder had hidden or omitted from the page.', '(Beta) Build a course.']) {
    assert.deepEqual(parseListing(row(`- uxie-ghl-factory:a: ${t}`)).shown, ['a'], t);
  }
});

test('the last full list wins, a later update and a broken line do not', () => {
  const text = row('- uxie-ghl-factory:a\n- uxie-ghl-factory:b') + row(LIST, { skillCount: 4 }) + row('- other:e: T', { isInitial: false }) + '{"attachment":{"type":"skill_listing"';
  assert.deepEqual(parseListing(text).shown, ['a']);
});

test('a text of several lines, and a name with an alias, count once', () => {
  const p = parseListing(row('- uxie-ghl-factory:a: Text\nSecond line: more\n- other:c (d): T', { skillCount: 2 }));
  assert.deepEqual([p.total, p.shown, p.hidden], [2, ['a'], []]);
});

test('the "." of an as-seen copy counts as hidden', () => {
  assert.deepEqual(parseListing(row('- uxie-ghl-factory:a: Text\n- uxie-ghl-factory:b: .')).hidden, ['b']);
});

test('as-seen changes only the hidden skills and leaves the source alone', () => {
  const src = plugin();
  const out = join(tempDir('skill-visibility-'), 'seen');
  const before = treeHash(src);
  makeAsSeen({ pluginDir: src, outDir: out, hidden: ['b', 'k'] });
  assert.equal(read(out, 'skills/a/SKILL.md'), skill('a'));
  assert.equal(read(out, 'skills/b/SKILL.md'), skill('b').replace('"What b is for: a long text"', '"."'));
  assert.equal(read(out, 'commands/k.md'), '---\ndescription: "."\n---\nBody\n');
  assert.equal(read(out, 'skills/a/references/r.md'), 'reference\n');
  assert.ok(existsSync(join(out, 'mcp-internal/core.mjs')));
  assert.ok(!existsSync(join(out, 'mcp-internal/node_modules')));
  assert.equal(treeHash(src), before);
});

test('as-seen refuses a hidden name it cannot find, and a folder that is not empty', () => {
  const src = plugin();
  const out = join(tempDir('skill-visibility-'), 'seen');
  assert.throws(() => makeAsSeen({ pluginDir: src, outDir: out, hidden: ['zz'] }), /zz/);
  assert.ok(!existsSync(out), 'nothing is written before the names are checked');
  put(join(out, 'keep.txt'), 'x');
  assert.throws(() => makeAsSeen({ pluginDir: src, outDir: out, hidden: ['b'] }), /not empty/);
  assert.throws(() => makeAsSeen({ pluginDir: src, outDir: join(src, 'seen'), hidden: ['b'] }), /inside/);
});

test('the report counts skills apart from commands, and exits 1 without a listing', () => {
  const dir = tempDir('skill-visibility-');
  const good = join(dir, 'good.jsonl');
  const empty = join(dir, 'empty.jsonl');
  put(good, row('- uxie-ghl-factory:ghl-orientation: Text\n- uxie-ghl-factory:ghl-events\n- uxie-ghl-factory:brief\n- other:c: T'));
  put(empty, '{"type":"user"}\n');
  const r = run('report', good);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /1 of 2 skills show their text/);
  assert.match(r.stdout, /by name only: ghl-events$/m);
  assert.match(r.stdout, /0 of 1 commands show their text/);
  const e = run('report', empty);
  assert.equal(e.status, 1);
  assert.match(e.stderr, /NO_LISTING/);
  assert.doesNotMatch(e.stdout, /show their text/);
});

test('the as-seen command takes the hidden names from a session, or hides all', () => {
  const src = plugin();
  const dir = tempDir('skill-visibility-');
  const session = join(dir, 's.jsonl');
  put(session, row(LIST));
  const one = run('as-seen', src, join(dir, 'one'), '--from', session);
  assert.equal(one.status, 0, one.stderr);
  assert.match(read(dir, 'one/skills/a/SKILL.md'), /What a is for/);
  assert.doesNotMatch(read(dir, 'one/skills/b/SKILL.md'), /What b is for/);
  const all = run('as-seen', src, join(dir, 'all'), '--hide-all');
  assert.equal(all.status, 0, all.stderr);
  for (const f of ['skills/a/SKILL.md', 'skills/b/SKILL.md', 'commands/k.md']) assert.match(read(dir, 'all', f), /^description: "\."$/m, f);
  assert.equal(run('as-seen', src, join(dir, 'none')).status, 2);
});
