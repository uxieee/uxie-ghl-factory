// A listed client name must not hide from the privacy gate behind a line break, a URL or HTML escape, or a file name, and
// --staged must judge the text that the commit will hold, not the working copy. Every name in this file is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './_tmp.mjs';

const GATE = fileURLToPath(new URL('../../../../scripts/check-privacy.mjs', import.meta.url));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const LIST = join(tempDir('privacy-hidden-list-'), 'deny.json');
writeFileSync(LIST, JSON.stringify({ hashes: Object.fromEntries(['zorblat dental', 'zorblatdental', 'quibnax', 'mirvex tolland group', 'mirvextollandgroup'].map((n) => [sha(n), 'test'])) }));
const ENV = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))), PRIVACY_PRIVATE_DENY_FILE: LIST };
const NAMES = /zorblat|quibnax|mirvex|tolland/i;

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: ENV, stdio: 'pipe' });
function put(repo, files) {
  for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(repo, name)), { recursive: true }); writeFileSync(join(repo, name), text); }
}
function repoOf(files) {
  const repo = tempDir('privacy-hidden-');
  git(repo, 'init', '-q');
  put(repo, files);
  return repo;
}
const gate = (repo, ...args) => spawnSync('node', [GATE, ...args], { cwd: repo, env: ENV, encoding: 'utf8' });
function refused(r, where, what) {
  assert.equal(r.status, 1, `${what}\n${r.stdout}${r.stderr}`);
  assert.match(r.stderr, where, what);
  assert.doesNotMatch(r.stdout + r.stderr, NAMES, 'the gate names no client');
}
const page = (text) => gate(repoOf({ 'page.md': text }));

test('a name split over two lines is refused, at the line where it starts', () => {
  for (const text of ['one\nwe met Zorblat\nDental today', 'one\r\nwe met Zorblat\r\nDental today', 'one\n// we met Zorblat\n// Dental today', 'one\n> met zorblat\n> dental', 'one\nthe Mirvex\nTolland Group', 'one\nthe Mirvex Tolland\nGroup', 'one\nMirvex\nTolland\nGroup']) {
    refused(page(text), /page\.md:2 {2}\[client name\]/, JSON.stringify(text));
  }
});
test('CONTROL: the words of a name in separate paragraphs, or in the wrong order, pass', () => {
  for (const text of ['about Zorblat\n\nDental care', 'dental\nzorblat', 'zorblat\nis dental']) assert.equal(page(text).status, 0, JSON.stringify(text));
});

test('a name written with a URL escape, an HTML entity or a string escape is refused', () => {
  for (const text of ['https://x.example.com/?q=Zorblat%20Dental', 'q=Zorblat%2520Dental', 'n=%5AorblatDental', 'Zorblat&nbsp;Dental', 'Zorblat&#160;Dental', 'Zorblat&#xA0;Dental', 'Zorblat&amp;nbsp;Dental', '{"t":"Zorblat\\nDental"}', '{"t":"Zorblat\\u00a0Dental"}', 'Mirvex%20Tolland&nbsp;Group']) {
    refused(page(text), /page\.md:1 {2}\[client name\]/, text);
  }
  refused(page('q=Zorblat%20\n%20Dental'), /page\.md:1/, 'escaped and split');
});
test('CONTROL: a broken escape is not an error, and a name beside one is still found', () => {
  assert.equal(page('100% sure, %zz and %E0%A4 &bogus; \\u12').status, 0);
  refused(page('%E0%A4 quibnax'), /page\.md:1/, 'raw text beside a broken escape');
  refused(page('%aquibnax quibnax%2'), /page\.md:1/, 'the raw line is still scanned');
});

test('a name in a file name or a folder name is refused, and the path is printed without it', () => {
  for (const [name, shown] of [
    ['docs/zorblat-dental-logo.txt', /docs\/\*+\.txt {2}\[client name in the path\]/], ['docs/ZorblatDental.md', /docs\/\*+\.md/], ['quibnax/page.md', /\*+\/page\.md/],
    ['docs/zorblat/dental.md', /docs\/\*+\/\*+\.md/], ['docs/Zorblat%20Dental.md', /docs\/\*+\.md/], ['docs/zorblat dental.md', /docs\/\*+\.md/],
  ]) refused(gate(repoOf({ [name]: 'a neutral page' })), shown, name);
});
test('a path is checked for a binary file too, and a hit inside such a file prints the path without the name', () => {
  refused(gate(repoOf({ 'img/quibnax.png': '\0\0binary' })), /img\/\*+\.png {2}\[client name in the path\]/, 'binary');
  refused(gate(repoOf({ 'img/quibnax.md': 'about quibnax' })), /img\/\*+\.md:1 {2}\[client name\]/, 'content hit');
});
test('a path in a generated folder that is not read is checked as well', () => {
  refused(gate(repoOf({ 'mcp-internal/dist/quibnax.js': 'x', 'page.md': 'x' })), /dist\/\*+\.js/, 'dist');
});

// ---- --staged judges the commit
function committed(files) { const repo = repoOf(files); git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'start'); return repo; }
test('--staged reads the staged text: a clean working copy does not hide it', () => {
  const repo = committed({ 'page.md': 'start' });
  put(repo, { 'page.md': 'about Quibnax' });
  git(repo, 'add', '.');
  put(repo, { 'page.md': 'a neutral page' });
  refused(gate(repo, '--staged'), /page\.md:1/, 'changed after the add');
  rmSync(join(repo, 'page.md'));
  refused(gate(repo, '--staged'), /page\.md:1/, 'deleted after the add');
});
test('CONTROL: text that is only in the working copy is not part of the commit', () => {
  const repo = committed({ 'page.md': 'start' });
  put(repo, { 'page.md': 'a neutral page' });
  git(repo, 'add', '.');
  put(repo, { 'page.md': 'about Quibnax' });
  assert.equal(gate(repo, '--staged').status, 0);
  assert.equal(gate(repo).status, 1, 'the full run reads the working copy');
});
const LONG = Array.from({ length: 40 }, (_, i) => `neutral line ${i}`).join('\n');
test('--staged includes a renamed file, for its new path and for its text', () => {
  const repo = committed({ 'page.md': LONG, 'other.md': LONG.replace(/neutral/g, 'plain') });
  renameSync(join(repo, 'page.md'), join(repo, 'quibnax.md'));
  git(repo, 'add', '-A');
  assert.match(execFileSync('git', ['diff', '--cached', '--name-status'], { cwd: repo, env: ENV, encoding: 'utf8' }), /^R/, 'CONTROL: git sees a rename');
  refused(gate(repo, '--staged'), /\*+\.md {2}\[client name in the path\]/, 'renamed to a client name');
  git(repo, 'reset', '-q', '--hard');
  renameSync(join(repo, 'page.md'), join(repo, 'moved.md'));
  put(repo, { 'moved.md': `${LONG}\nabout Quibnax` });
  git(repo, 'add', '-A');
  refused(gate(repo, '--staged'), /moved\.md:41/, 'renamed and edited');
});
test('--staged includes a copied file, also when git is set to detect copies', () => {
  const repo = committed({ 'page.md': LONG });
  git(repo, 'config', 'diff.renames', 'copies');
  put(repo, { 'page.md': `${LONG}\nmore`, 'copy.md': `${LONG}\nabout Quibnax` });
  git(repo, 'add', '-A');
  refused(gate(repo, '--staged'), /copy\.md:41/, 'copied');
});
test('--staged passes a commit that only deletes', () => {
  const repo = committed({ 'page.md': 'start', 'other.md': 'x' });
  rmSync(join(repo, 'page.md'));
  git(repo, 'add', '-A');
  assert.equal(gate(repo, '--staged').status, 0);
});
test('--staged stops on an entry whose text it cannot read', () => {
  const repo = committed({ 'page.md': 'start' });
  git(repo, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},linked`);
  const r = gate(repo, '--staged');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /linked {2}\[staged text could not be read\]/);
});
