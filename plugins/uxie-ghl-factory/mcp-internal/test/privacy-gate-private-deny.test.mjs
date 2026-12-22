// The privacy gate also loads a deny list that lives in the private knowledge repo. New client names go there and not into this
// public repo: an unsalted hash of a short name can be guessed. The gate finds knowledge/ from the MAIN checkout, so a linked
// worktree anywhere on the disk still gets the list. Where knowledge/ exists, a list that cannot be used stops the gate; only a
// machine without knowledge/ (an outside clone) passes without it, and the gate says so.
// Every name in this file is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './_tmp.mjs';

const GATE = fileURLToPath(new URL('../../../../scripts/check-privacy.mjs', import.meta.url));
const OVERRIDE = 'PRIVACY_PRIVATE_DENY_FILE';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const DENY = { hashes: { [sha('zorblat dental')]: 'test', [sha('zorblatdental')]: 'test' }, skipped: { [sha('quuxley')]: 'an ordinary word' } };
const NAMED = 'about Zorblat Dental';

// The caller's own override and git variables must not reach the fixtures.
const cleanEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== OVERRIDE && !k.startsWith('GIT_')));
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, env: cleanEnv(), stdio: 'pipe' });

// <root>/plugin, a git repo that holds a committed copy of the gate. `deny`: the text of the private list, null for a
// knowledge/ without the list, undefined for no knowledge/ at all.
function fixture(deny) {
  const root = tempDir('privacy-private-deny-');
  const plugin = join(root, 'plugin');
  const list = join(root, 'knowledge', 'scripts', 'privacy-private-deny.json');
  mkdirSync(join(plugin, 'scripts'), { recursive: true });
  copyFileSync(GATE, join(plugin, 'scripts', 'check-privacy.mjs'));
  git(plugin, 'init', '-q');
  git(plugin, 'add', '.');
  git(plugin, 'commit', '-qm', 'fixture');
  if (deny !== undefined) mkdirSync(join(root, 'knowledge', 'scripts'), { recursive: true });
  if (typeof deny === 'string') writeFileSync(list, deny);
  return { root, plugin, list };
}
function runIn(checkout, line, { args = [], env = {} } = {}) {
  writeFileSync(join(checkout, 'page.md'), `${line}\n`);
  git(checkout, 'add', 'page.md');
  return spawnSync('node', [join(checkout, 'scripts', 'check-privacy.mjs'), ...args], { cwd: checkout, encoding: 'utf8', env: { ...cleanEnv(), ...env } });
}
const runGate = (line, deny, opts) => runIn(fixture(deny).plugin, line, opts);
const gate = (line, opts) => runGate(line, JSON.stringify(DENY), opts);
const gateAlone = (line, opts) => runGate(line, undefined, opts);
function stops(r, why) {
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, why);
  assert.doesNotMatch(r.stdout, /clean/);
  assert.doesNotMatch(r.stdout + r.stderr, /zorblat/i, 'the message names no client');
}

// ---- the main checkout
test('the plugin gate refuses a name that only the private file knows', () => {
  const r = gate(NAMED);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /page\.md:1 {2}\[client name\]/);
  assert.doesNotMatch(r.stdout + r.stderr, /zorblat/i, 'the matched name is not printed');
});
test('it also refuses the run-together spelling', () => assert.equal(gate('zorblatdental').status, 1));
test('the pre-commit form (--staged) refuses it too', () => assert.equal(gate(NAMED, { args: ['--staged'] }).status, 1));
test('CONTROL: a neutral line passes, and the output says how many private entries loaded', () => {
  const r = gate('about a dental client');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /private deny list: 2 entries/);
});
test('CONTROL: a name under "skipped" is not refused', () => assert.equal(gate('about Quuxley').status, 0));

test('a line recorded as a false hit passes, and only that exact line', () => {
  const line = 'e.x=zorblat||(dental={})';   // minified code: two tokens that join into the listed name by chance
  const deny = JSON.stringify({ ...DENY, falseHits: { [sha(line)]: 'vendored minified code' } });
  assert.equal(gate(line).status, 1, 'CONTROL: without the record it is refused');
  assert.equal(runGate(line, deny).status, 0);
  assert.equal(runGate(`${line};`, deny).status, 1, 'an edited line is checked again');
  assert.equal(runGate(`${line}\n${NAMED}`, deny).status, 1, 'every other line is still checked');
});

// ---- a linked worktree, in a place where ../../knowledge does not lead to knowledge/
function worktreeOf(f) {
  const wt = join(f.root, 'elsewhere', 'deep', 'copy');
  git(f.plugin, 'worktree', 'add', '-q', '--detach', wt);
  return wt;
}
test('a linked worktree far from knowledge/ finds the list through the main checkout', () => {
  const wt = worktreeOf(fixture(JSON.stringify(DENY)));
  assert.equal(runIn(wt, NAMED).status, 1);
  assert.equal(runIn(wt, NAMED, { args: ['--staged'] }).status, 1);
  const ok = runIn(wt, 'about a dental client');
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /private deny list: 2 entries/);
});
test('a linked worktree also stops when knowledge/ holds no list', () => stops(runIn(worktreeOf(fixture(null)), 'x'), /private deny list is missing/));

// ---- an outside clone
test('without any knowledge/ the gate passes, and one line says the private list was not applied', () => {
  const r = gateAlone('x');
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.match(/^private deny list: absent.*not applied.*$/gm)?.length, 1, r.stdout);
  assert.equal(gateAlone(NAMED).status, 0, 'CONTROL: only the private file knows this name');
});

// ---- knowledge/ is there, but the list cannot be used
test('knowledge/ without the list stops the gate', () => stops(runGate('x', null), /private deny list is missing/));
test('a knowledge link that leads nowhere stops the gate', () => {
  const f = fixture(undefined);
  symlinkSync(join(f.root, 'not-mounted'), join(f.root, 'knowledge'));
  stops(runIn(f.plugin, 'x'), /private deny list is missing/);
});
test('an empty list stops the gate', () => {
  for (const empty of ['{"hashes":{}}', JSON.stringify({ hashes: {}, skipped: DENY.skipped })]) stops(runGate('x', empty), /private deny list is empty/);
});
test('an unreadable list stops the gate', { skip: process.getuid?.() === 0 && 'root reads every file' }, () => {
  const f = fixture(JSON.stringify(DENY));
  chmodSync(f.list, 0o000);
  stops(runIn(f.plugin, 'x'), /private deny list is unreadable/);
});
test('a malformed list stops the gate, and its content is not printed', () => {
  for (const bad of ['', '{ not json', '[]', '{}', 'null', '{"hashes":[]}', '{"hashes":{"zorblat dental":"plain text"}}', '{"hashes":{},"skipped":{"zorblat":"x"}}', '{"hashes":{},"falseHits":{"zorblat":"x"}}']) {
    stops(runGate('a neutral line', bad), /private deny list is malformed/);
  }
});

// ---- the override
test('the override names the list file, with or without a knowledge/ beside the checkout', () => {
  const env = { [OVERRIDE]: fixture(JSON.stringify(DENY)).list };
  for (const deny of [undefined, null, JSON.stringify({ hashes: { [sha('other')]: 'test' } })]) {
    assert.equal(runGate(NAMED, deny, { env }).status, 1);
    const ok = runGate('about a dental client', deny, { env });
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /private deny list: 2 entries/);
  }
});
test('an override that leads to no usable list stops the gate; it never falls back', () => {
  const good = JSON.stringify(DENY);
  stops(runGate('x', good, { env: { [OVERRIDE]: '/nonexistent/zorblat.json' } }), /private deny list is missing/);
  stops(runGate('x', undefined, { env: { [OVERRIDE]: '/nonexistent/zorblat.json' } }), /private deny list is missing/);
  stops(runGate('x', good, { env: { [OVERRIDE]: fixture('{"hashes":{}}').list } }), /private deny list is empty/);
});
test('an override set to nothing is no override: the normal lookup applies', () => assert.equal(gate(NAMED, { env: { [OVERRIDE]: '' } }).status, 1));

test('--hash still works when the list is missing: it scans nothing', () => {
  const r = runGate('x', null, { args: ['--hash', 'Quuxley'] });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, new RegExp(`^${sha('quuxley')} `));
});
