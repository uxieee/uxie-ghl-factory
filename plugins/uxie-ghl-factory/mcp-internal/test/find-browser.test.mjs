// bl-1562: the sign-in tool stopped with "no usable playwright found" on a Mac that had three browsers in
// the shared cache, a second package under the name `playwright-core`, and Google Chrome. It had found ONE
// package, that package wanted a fourth browser build, and the search ended there.
//
// Every folder here is invented: the finder takes its file system and its importer as arguments, so no test
// opens a browser or reads this machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listCandidates, launchFirst, searchPlaces, INSTALL_COMMAND } from '../scripts/find-browser.mjs';
import { tempDir } from './_tmp.mjs';

const HOME = '/home-of/someone';
const CACHE = `${HOME}/Library/Caches/ms-playwright`;
const MAC_EXE = 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const MAC_EXE_OLD = 'chrome-mac/Chromium.app/Contents/MacOS/Chromium';
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const NPX = `${HOME}/.npm/_npx/aaaa1111/node_modules`;

/** A machine made of a list of files and a map of package folder → wanted browser build. */
function machine({ packages = {}, files = [], env = {}, ...rest } = {}) {
  const all = new Set([...files, ...Object.keys(packages).map((d) => `${d}/package.json`)]);
  const paths = () => [...all];
  return {
    env,
    homeDir: HOME,
    cwd: '/work/client/site',
    platform: 'darwin',
    execPath: '/opt/node/bin/node',
    ownDir: '/plugins/factory/mcp-internal/scripts',
    exists: (p) => all.has(p) || paths().some((f) => f.startsWith(`${p}/`)),
    readdir: (p) => {
      const names = new Set(paths().filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1).split('/')[0]));
      if (!names.size) throw Object.assign(new Error(`ENOENT: ${p}`), { code: 'ENOENT' });
      return [...names];
    },
    importer: async (dir) => {
      if (!(dir in packages)) throw new Error(`Cannot find package ${dir}`);
      const wanted = packages[dir];
      if (wanted instanceof Error) throw wanted;
      return { default: { chromium: { executablePath: () => (wanted.startsWith('/') ? wanted : `${CACHE}/chromium-${wanted}/${MAC_EXE}`) } } };
    },
    ...rest,
  };
}
const cached = (...revisions) => revisions.map((r) => `${CACHE}/chromium-${r}/${MAC_EXE}`);
const pathsOf = (list) => list.map((c) => c.launch.executablePath ?? c.launch.channel);

test('package wants 1259, cache has 1208, 1234, 1255 → uses 1255, then the others nearest first', async () => {
  const list = await listCandidates(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: cached(1208, 1234, 1255) }));
  assert.deepEqual(pathsOf(list), cached(1255, 1234, 1208));
  assert.match(list[0].label, /1255/);
  assert.ok(list[0].api.chromium, 'the api is unwrapped from the default export');
});

test('the wanted browser is there → it is first, and is listed once', async () => {
  const list = await listCandidates(machine({ packages: { [`${NPX}/playwright`]: '1234' }, files: cached(1208, 1234, 1255) }));
  assert.equal(pathsOf(list)[0], cached(1234)[0]);
  assert.equal(pathsOf(list).filter((p) => p === cached(1234)[0]).length, 1);
});

test('only playwright-core is installed → found', async () => {
  const list = await listCandidates(machine({ packages: { [`${NPX}/playwright-core`]: '1208' }, files: cached(1208) }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('only @playwright/test is installed, in a folder above the working folder → found', async () => {
  const list = await listCandidates(machine({ packages: { '/work/client/node_modules/@playwright/test': '1208' }, files: cached(1208) }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('a package with its own browser goes before a package that must borrow one', async () => {
  const list = await listCandidates(machine({
    packages: { '/work/client/site/node_modules/playwright': '1259', [`${NPX}/playwright-core`]: '1208' }, files: cached(1208, 1255),
  }));
  assert.deepEqual(pathsOf(list), cached(1208, 1255));
});

test('PLAYWRIGHT_PATH goes before every other place', async () => {
  const list = await listCandidates(machine({
    env: { PLAYWRIGHT_PATH: '/mine/playwright' },
    packages: { '/mine/playwright': '1234', [`${NPX}/playwright`]: '1255' }, files: cached(1234, 1255),
  }));
  assert.deepEqual(pathsOf(list), cached(1234, 1255));
});

test('the global folder of this node, and the Playwright MCP inside it, are searched', async () => {
  for (const dir of ['/opt/node/lib/node_modules/playwright', '/opt/node/lib/node_modules/@playwright/mcp/node_modules/playwright-core']) {
    const list = await listCandidates(machine({ packages: { [dir]: '1208' }, files: cached(1208) }));
    assert.deepEqual(pathsOf(list), cached(1208), dir);
  }
});

test('PLAYWRIGHT_BROWSERS_PATH is searched too', async () => {
  const exe = `/shared/browsers/chromium-1200/${MAC_EXE}`;
  const list = await listCandidates(machine({
    env: { PLAYWRIGHT_BROWSERS_PATH: '/shared/browsers' }, packages: { [`${NPX}/playwright`]: '1259' }, files: [exe],
  }));
  assert.deepEqual(pathsOf(list), [exe]);
});

test('an old build with the old folder names is found; a headless-only build is not offered', async () => {
  const old = `${CACHE}/chromium-1100/${MAC_EXE_OLD}`;
  const list = await listCandidates(machine({
    packages: { [`${NPX}/playwright`]: '1259' },
    files: [old, `${CACHE}/chromium_headless_shell-1255/chrome-mac-arm64/headless_shell`, `${CACHE}/chromium-1255/INSTALLATION_COMPLETE`],
  }));
  assert.deepEqual(pathsOf(list), [old]);
});

test('Linux and Windows browser caches are read with their own layout', async () => {
  const linux = `${HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
  assert.deepEqual(pathsOf(await listCandidates(machine({ platform: 'linux', packages: { [`${NPX}/playwright`]: '1259' }, files: [linux] }))), [linux]);
  const win = join('/users/s/local', 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');
  assert.deepEqual(pathsOf(await listCandidates(machine({
    platform: 'win32', env: { LOCALAPPDATA: '/users/s/local' }, packages: { [`${NPX}/playwright`]: '1259' }, files: [win],
  }))), [win]);
});

test('cache empty, Chrome installed → channel chrome', async () => {
  const list = await listCandidates(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: [CHROME] }));
  assert.deepEqual(list.map((c) => c.launch), [{ channel: 'chrome' }]);
  assert.match(list[0].label, /Google Chrome/);
});

test('Google Chrome comes last, after every browser in the cache', async () => {
  const list = await listCandidates(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: [CHROME, ...cached(1208)] }));
  assert.deepEqual(pathsOf(list), [...cached(1208), 'chrome']);
});

test('a package that cannot be loaded is stepped over', async () => {
  const list = await listCandidates(machine({
    packages: { '/work/client/site/node_modules/playwright': new Error('broken install'), [`${NPX}/playwright`]: '1208' }, files: cached(1208),
  }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('an unset or empty home folder does not throw', async () => {
  assert.deepEqual(await listCandidates(machine({ homeDir: '' })), []);
});

// ── launchFirst ──────────────────────────────────────────────────────────────────────────

const three = ['one', 'two', 'three'].map((label) => ({ api: {}, launch: {}, label }));

test('first launch throws → the second is used, and the third is not opened', async () => {
  const opened = [];
  const got = await launchFirst(three, async (c) => {
    opened.push(c.label);
    if (c.label === 'one') throw new Error('spawn failed');
    return { from: c.label };
  });
  assert.deepEqual(got, { ctx: { from: 'two' }, label: 'two' });
  assert.deepEqual(opened, ['one', 'two']);
});

test('every launch throws → the message names each browser, its reason and one install command', async () => {
  await assert.rejects(
    launchFirst(three, async (c) => { throw new Error(`${c.label} is broken\n  long call log`); }),
    (e) => ['one: one is broken', 'two: two is broken', 'three: three is broken', INSTALL_COMMAND].every((s) => e.message.includes(s))
      && !e.message.includes('long call log'),
  );
});

test('the profile is open in another window → stop at once, and say so', async () => {
  let tries = 0;
  await assert.rejects(
    launchFirst(three, async () => { tries += 1; throw new Error('Failed to create a ProcessSingleton for your profile directory.'); }),
    /already open/,
  );
  assert.equal(tries, 1, 'the next browser would fail on the same profile');
});

test('nothing found → the message lists each place it looked and one install command', async () => {
  const m = machine({ env: { PLAYWRIGHT_PATH: '/mine/playwright' } });
  const places = searchPlaces(m);
  await assert.rejects(launchFirst(await listCandidates(m), async () => ({}), places), (e) => {
    for (const s of ['/mine/playwright', '/work/client/site', '/plugins/factory/mcp-internal/scripts', `${HOME}/.npm/_npx`,
      '/opt/node/lib/node_modules', CACHE, CHROME, 'playwright-core']) {
      assert.ok(e.message.includes(s), `${s} missing from:\n${e.message}`);
    }
    assert.equal(e.message.split(INSTALL_COMMAND).length, 2, 'the command appears exactly once');
    return true;
  });
});

// ── the script ───────────────────────────────────────────────────────────────────────────

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'capture-token.mjs');

test('--check-browser with a broken PLAYWRIGHT_PATH still searches, and never touches the token file', { timeout: 60_000 }, () => {
  // A copy of node_modules-free surroundings: an empty home and an empty working folder. What the search
  // finds then depends on the machine (a global package plus Chrome is a valid find), so both exits are
  // accepted; a stack trace, a token file or a profile is not.
  const home = tempDir('find-browser-home-');
  const tok = join(home, 'tok.txt');
  const r = spawnSync(process.execPath, [SCRIPT, '--check-browser'], {
    cwd: home, encoding: 'utf8', timeout: 50_000,
    env: { PATH: '', HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, GHL_INTERNAL_TOK_FILE: tok, PLAYWRIGHT_PATH: join(home, 'nowhere') },
  });
  if (r.status === 0) assert.match(r.stdout, /^browser ok: /m);
  else {
    assert.equal(r.status, 1, r.stderr);
    assert.ok(r.stderr.includes(INSTALL_COMMAND), r.stderr);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
  assert.equal(existsSync(tok), false);
  assert.equal(existsSync(join(home, '.uxie-ghl-internal-mcp')), false, 'the check uses no profile');
});

test('the sign-in uses the finder and no longer has a search of its own', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.match(src, /from '\.\/find-browser\.mjs'/);
  assert.doesNotMatch(src, /loadPlaywright/);
  assert.equal(execFileSync(process.execPath, ['--check', SCRIPT], { encoding: 'utf8' }), '');
});
