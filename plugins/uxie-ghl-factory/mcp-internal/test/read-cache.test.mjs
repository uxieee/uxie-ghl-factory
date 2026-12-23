// The stale-read window is real and silent: an agent exports a workflow, reasons about it, and
// commits ops minutes later against a document someone else has since edited. The PUT carries the
// whole templates array, so the other edit is simply gone and nothing reports it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync, readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCache, scrubUpstream } from '../core/read-cache.mjs';
import { tempDir } from './_tmp.mjs';

const state = () => ({ tokenFile: join(tempDir('ghl-cache-'), 'tok.txt') });

test('a snapshot round-trips, and the file is 0600', () => {
  const c = readCache(state());
  assert.equal(c.read('LOC', 'WID'), null, 'no snapshot yet');
  assert.equal(c.write('LOC', 'WID', { version: 7, templates: [{ id: 's1' }] }), true);
  const back = c.read('LOC', 'WID');
  assert.equal(back.version, 7);
  assert.deepEqual(back.templates, [{ id: 's1' }]);
  const mode = statSync(c.pathFor('LOC', 'WID')).mode & 0o777;
  assert.equal(mode, 0o600, `cache file mode ${mode.toString(8)}`);
});

test('anything credential-shaped is redacted before it is written', () => {
  const c = readCache(state());
  c.write('LOC', 'WID', { version: 1, templates: [{ id: 's', attributes: { headers: { Authorization: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc' } } }] });
  const raw = readFileSync(c.pathFor('LOC', 'WID'), 'utf8');
  assert.ok(!/eyJhbGciOi/.test(raw), 'a bearer token must never reach the cache file');
  assert.match(raw, /<redacted>/);
});

test('scrubUpstream walks arrays and nested objects', () => {
  const out = scrubUpstream({ a: ['eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz', { b: 'Bearer eyJhbGciOiJIUzI1NiJ9.zzz' }] });
  assert.deepEqual(out, { a: ['<redacted>', { b: '<redacted>' }] });
});

test('GHL_READ_CACHE=0 disables it entirely, and every failure degrades to "no cache"', () => {
  const prev = process.env.GHL_READ_CACHE;
  process.env.GHL_READ_CACHE = '0';
  try {
    const c = readCache(state());
    assert.equal(c.enabled, false);
    assert.equal(c.write('LOC', 'WID', { version: 1 }), false);
    assert.equal(c.read('LOC', 'WID'), null);
  } finally { if (prev === undefined) delete process.env.GHL_READ_CACHE; else process.env.GHL_READ_CACHE = prev; }
  const broken = readCache({ tokenFile: '/proc/nonexistent/deep/tok.txt' });
  assert.equal(broken.write('LOC', 'WID', { version: 1 }), false, 'an unwritable root is not an error');
  assert.equal(broken.read('LOC', 'WID'), null);
});

test('a test without a token file writes nothing into the home folder of the user, in no test file', () => {
  const home = tempDir('ghl-home-');
  const env = { ...process.env, HOME: home, USERPROFILE: home, TMPDIR: tempDir('ghl-tmp-') };
  delete env.NODE_TEST_CONTEXT;   // a run of its own, not a part of this one
  const run = spawnSync(process.execPath, ['--test', 'test/edit-workflow-validation-parity.test.mjs', 'test/read-tools.test.mjs'], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout.slice(-600));
  assert.deepEqual(readdirSync(home).filter((f) => f.startsWith('.uxie')), []);
  assert.deepEqual(readdirSync(env.TMPDIR).filter((f) => f.startsWith('ghl-read-cache-')), [], 'and the temp folder is removed at the end');
});

test('for a user the place stays as it was; under the test runner it is a temp folder', () => {
  const place = readCache({}).pathFor('LOC', 'WID');
  assert.ok(place.startsWith(tmpdir()), place); assert.equal(readCache({}).pathFor('LOC', 'WID'), place, 'one folder for the whole process');
  assert.equal(readCache({}).write('LOC', 'WID', { version: 1 }), true); assert.equal(readCache({}).read('LOC', 'WID').version, 1); assert.ok(existsSync(place));
  const kept = process.env.NODE_TEST_CONTEXT;
  delete process.env.NODE_TEST_CONTEXT;
  try { assert.equal(readCache({}).pathFor('LOC', 'WID'), join(homedir(), '.uxie-ghl-internal-mcp', 'cache', 'LOC', 'workflows', 'WID', 'last-read.json')); } finally { process.env.NODE_TEST_CONTEXT = kept; }
  assert.equal(readCache({ tokenFile: '/a/b/tok.txt' }).pathFor('LOC', 'WID'), '/a/b/LOC/workflows/WID/last-read.json');
});
