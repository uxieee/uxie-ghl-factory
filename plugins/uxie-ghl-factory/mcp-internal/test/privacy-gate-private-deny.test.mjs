// The privacy gate also loads a deny list that lives in the private knowledge repo, when knowledge/ sits beside this checkout.
// New client names go there and not into this public repo: an unsalted hash of a short name can be guessed.
// Every name in this file is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './_tmp.mjs';

const GATE = fileURLToPath(new URL('../../../../scripts/check-privacy.mjs', import.meta.url));
const sha = (s) => createHash('sha256').update(s).digest('hex');
const DENY = { hashes: { [sha('zorblat dental')]: 'test', [sha('zorblatdental')]: 'test' }, skipped: { [sha('quuxley')]: 'an ordinary word' } };

// A throwaway <tmp>/plugin git repo that holds a copy of the gate and one page. `deny` is the text of the private file,
// null for a knowledge/ without the file, undefined for no knowledge/ at all.
function runGate(line, deny, args = []) {
  const root = tempDir('privacy-private-deny-');
  const plugin = join(root, 'plugin');
  mkdirSync(join(plugin, 'scripts'), { recursive: true });
  execFileSync('git', ['init', '-q', plugin]);
  copyFileSync(GATE, join(plugin, 'scripts', 'check-privacy.mjs'));
  writeFileSync(join(plugin, 'page.md'), `${line}\n`);
  if (deny !== undefined) mkdirSync(join(root, 'knowledge', 'scripts'), { recursive: true });
  if (typeof deny === 'string') writeFileSync(join(root, 'knowledge', 'scripts', 'privacy-private-deny.json'), deny);
  execFileSync('git', ['-C', plugin, 'add', 'page.md']);
  return spawnSync('node', [join(plugin, 'scripts', 'check-privacy.mjs'), ...args], { cwd: plugin, encoding: 'utf8' });
}
const gate = (line, args) => runGate(line, JSON.stringify(DENY), args);
const gateAlone = (line) => runGate(line, undefined);

test('the plugin gate refuses a name that only the private file knows', () => {
  const r = gate('about Zorblat Dental');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /page\.md:1 {2}\[client name\]/);
  assert.doesNotMatch(r.stdout + r.stderr, /zorblat/i, 'the matched name is not printed');
});
test('it also refuses the run-together spelling', () => assert.equal(gate('zorblatdental').status, 1));
test('the pre-commit form (--staged) refuses it too', () => assert.equal(gate('about Zorblat Dental', ['--staged']).status, 1));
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
  assert.equal(runGate(`${line}\nabout Zorblat Dental`, deny).status, 1, 'every other line is still checked');
});

test('without knowledge/ beside it, the gate says the private list is absent', () => {
  const r = gateAlone('x');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /private deny list: absent/);
  assert.equal(gateAlone('about Zorblat Dental').status, 0, 'CONTROL: only the private file knows this name');
});
test('a knowledge/ without the file also says absent', () => assert.match(runGate('x', null).stdout, /private deny list: absent/));

test('a malformed private file stops the gate, and its content is not printed', () => {
  for (const bad of ['{ not json', '[]', '{}', 'null', '{"hashes":[]}', '{"hashes":{"zorblat dental":"plain text"}}', '{"hashes":{},"skipped":{"zorblat":"x"}}', '{"hashes":{},"falseHits":{"zorblat":"x"}}']) {
    const r = runGate('a neutral line', bad);
    assert.equal(r.status, 1, bad);
    assert.match(r.stderr, /private deny list is malformed/, bad);
    assert.doesNotMatch(r.stdout + r.stderr, /zorblat/i);
  }
});
