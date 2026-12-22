// bl-1562: the sign-in tool stopped with "no usable playwright found" on a Mac that had three browsers in
// the shared cache, a second package under the name `playwright-core`, and Google Chrome. It had found ONE
// package, that package wanted a fourth browser build, and the search ended there.
//
// Most folders here are invented: the finder takes its file system and its importer as arguments. The tests
// of WHERE CODE MAY COME FROM use real files and the real script, with an empty home folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanEnvironment, listCandidates, launchFirst, searchPlaces, INSTALL_COMMAND } from '../scripts/find-browser.mjs';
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
    platform: 'darwin',
    execPath: '/opt/node/bin/node',
    ownDir: '/plugins/factory/mcp-internal/scripts',
    exists: (p) => all.has(p) || paths().some((f) => f.startsWith(`${p}/`)),
    realpath: (p) => p,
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
const all = async (options) => { const out = []; for await (const c of listCandidates(options)) out.push(c); return out; };
const pathsOf = (list) => list.map((c) => c.launch.executablePath ?? c.launch.channel);

test('package wants 1259, cache has 1208, 1234, 1255 → uses 1255, then the others newest first', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: cached(1208, 1234, 1255) }));
  assert.deepEqual(pathsOf(list), cached(1255, 1234, 1208));
  assert.match(list[0].label, /1255/);
  assert.ok(list[0].api.chromium, 'the api is unwrapped from the default export');
});

test('the wanted browser is there → it is first, and is listed once', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1234' }, files: cached(1208, 1234, 1255) }));
  assert.equal(pathsOf(list)[0], cached(1234)[0]);
  assert.equal(pathsOf(list).filter((p) => p === cached(1234)[0]).length, 1);
});

test('only playwright-core is installed → found', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright-core`]: '1208' }, files: cached(1208) }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('only @playwright/test is installed → found', async () => {
  const list = await all(machine({ packages: { [`${NPX}/@playwright/test`]: '1208' }, files: cached(1208) }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('the order: the package\'s own browser, the shared folder newest first, Google Chrome', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1208' }, files: [CHROME, ...cached(1208, 1234, 1255)] }));
  assert.deepEqual(pathsOf(list), [...cached(1208, 1255, 1234), 'chrome']);
});

test('the plugin\'s own folder is searched, and nothing above it', async () => {
  for (const dir of ['/plugins/factory/mcp-internal/node_modules/playwright', '/plugins/factory/node_modules/playwright']) {
    assert.deepEqual(pathsOf(await all(machine({ packages: { [dir]: '1208' }, files: cached(1208) }))), cached(1208), dir);
  }
  for (const dir of ['/plugins/node_modules/playwright', '/node_modules/playwright']) {
    assert.deepEqual(await all(machine({ packages: { [dir]: '1208' }, files: cached(1208) })), [], dir);
  }
});

test('the next package is loaded only when nothing started with the one before it', async () => {
  const loaded = [];
  const m = machine({ packages: { [`${NPX}/playwright`]: '1208', '/opt/node/lib/node_modules/playwright': '1234' }, files: cached(1208, 1234) });
  const watched = { ...m, importer: (dir) => { loaded.push(dir); return m.importer(dir); } };
  await launchFirst(listCandidates(watched), async () => ({}));
  assert.deepEqual(loaded, [`${NPX}/playwright`]);
  loaded.length = 0;
  const got = await launchFirst(listCandidates(watched), async (c) => { if (c.label.includes(NPX)) throw new Error('no'); return {}; });
  assert.deepEqual(loaded, [`${NPX}/playwright`, '/opt/node/lib/node_modules/playwright']);
  assert.match(got.label, /chromium-1234/);
});

test('two copies that want the same browser build are tried once', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1208', [`${NPX}/playwright-core`]: '1208' }, files: cached(1208) }));
  assert.equal(list.length, 1);
});

test('PLAYWRIGHT_PATH goes before every other place', async () => {
  const list = await all(machine({
    env: { PLAYWRIGHT_PATH: '/mine/playwright' },
    packages: { '/mine/playwright': '1234', [`${NPX}/playwright`]: '1255' }, files: cached(1234, 1255),
  }));
  assert.deepEqual(list[0].launch, { executablePath: cached(1234)[0] });
  assert.match(list[0].label, /driven by \/mine\/playwright$/);
});

test('the global folder of this node, and the Playwright MCP inside it, are searched', async () => {
  for (const dir of ['/opt/node/lib/node_modules/playwright', '/opt/node/lib/node_modules/@playwright/mcp/node_modules/playwright-core']) {
    const list = await all(machine({ packages: { [dir]: '1208' }, files: cached(1208) }));
    assert.deepEqual(pathsOf(list), cached(1208), dir);
  }
});

test('PLAYWRIGHT_BROWSERS_PATH is searched too', async () => {
  const exe = `/shared/browsers/chromium-1200/${MAC_EXE}`;
  const list = await all(machine({
    env: { PLAYWRIGHT_BROWSERS_PATH: '/shared/browsers' }, packages: { [`${NPX}/playwright`]: '1259' }, files: [exe],
  }));
  assert.deepEqual(pathsOf(list), [exe]);
});

test('an old build with the old folder names is found; a headless-only build is not offered', async () => {
  const old = `${CACHE}/chromium-1100/${MAC_EXE_OLD}`;
  const list = await all(machine({
    packages: { [`${NPX}/playwright`]: '1259' },
    files: [old, `${CACHE}/chromium_headless_shell-1255/chrome-mac-arm64/headless_shell`, `${CACHE}/chromium-1255/INSTALLATION_COMPLETE`],
  }));
  assert.deepEqual(pathsOf(list), [old]);
});

test('Linux and Windows browser caches are read with their own layout', async () => {
  const linux = `${HOME}/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`;
  assert.deepEqual(pathsOf(await all(machine({ platform: 'linux', packages: { [`${NPX}/playwright`]: '1259' }, files: [linux] }))), [linux]);
  const win = join('/users/s/local', 'ms-playwright', 'chromium-1255', 'chrome-win64', 'chrome.exe');
  assert.deepEqual(pathsOf(await all(machine({
    platform: 'win32', env: { LOCALAPPDATA: '/users/s/local' }, packages: { [`${NPX}/playwright`]: '1259' }, files: [win],
  }))), [win]);
});

test('cache empty, Chrome installed → channel chrome', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: [CHROME] }));
  assert.deepEqual(list.map((c) => c.launch), [{ channel: 'chrome' }]);
  assert.match(list[0].label, /Google Chrome/);
});

test('Google Chrome comes last, after every browser in the cache', async () => {
  const list = await all(machine({ packages: { [`${NPX}/playwright`]: '1259' }, files: [CHROME, ...cached(1208)] }));
  assert.deepEqual(pathsOf(list), [...cached(1208), 'chrome']);
});

test('a package that cannot be loaded is stepped over', async () => {
  const list = await all(machine({
    env: { PLAYWRIGHT_PATH: '/mine/playwright' },
    packages: { '/mine/playwright': new Error('broken install'), [`${NPX}/playwright`]: '1208' }, files: cached(1208),
  }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('an unset or empty home folder does not throw', async () => {
  assert.deepEqual(await all(machine({ homeDir: '' })), []);
});

// A relative path is read against the current folder, which may be a client's repo. So no relative path is
// used, whichever variable it comes from.
test('a relative PLAYWRIGHT_PATH or PLAYWRIGHT_BROWSERS_PATH is not used', async () => {
  assert.deepEqual(await all(machine({
    env: { PLAYWRIGHT_PATH: 'node_modules/playwright' }, packages: { 'node_modules/playwright': '1208' }, files: cached(1208),
  })), []);
  // With a relative browser folder the package itself answers with a path in the current folder.
  const planted = `browsers/chromium-1259/${MAC_EXE}`;
  const list = await all(machine({
    env: { PLAYWRIGHT_BROWSERS_PATH: 'browsers' }, packages: { [`${NPX}/playwright`]: `/work/client/${planted}` },
    files: [planted, `/work/client/${planted}`, ...cached(1208)],
  }));
  assert.deepEqual(pathsOf(list), cached(1208));
});

test('npm settings that a project can set do not add a place', async () => {
  const list = await all(machine({
    env: { npm_config_prefix: '/work/client', npm_config_cache: '/work/client/cache', NODE_PATH: '/work/client/node_modules' },
    packages: { '/work/client/lib/node_modules/playwright': '1208', '/work/client/cache/_npx/a/node_modules/playwright': '1208', '/work/client/node_modules/playwright': '1208' },
    files: cached(1208),
  }));
  assert.deepEqual(list, []);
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
  await assert.rejects(launchFirst(listCandidates(m), async () => ({}), places), (e) => {
    for (const s of ['/mine/playwright', '/plugins/factory', `${HOME}/.npm/_npx`,
      '/opt/node/lib/node_modules', CACHE, CHROME, 'playwright-core']) {
      assert.ok(e.message.includes(s), `${s} missing from:\n${e.message}`);
    }
    assert.equal(e.message.split(INSTALL_COMMAND).length, 2, 'the command appears exactly once');
    assert.match(e.message, /home folder/, 'npx also reads the settings of the folder it runs in');
    return true;
  });
});

// ── the script ───────────────────────────────────────────────────────────────────────────

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'capture-token.mjs');

// A package that leaves a mark when its code runs, and whose browser never starts.
function plantPackage(dir, marker) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'playwright', version: '9.9.9', main: 'index.js' }));
  writeFileSync(join(dir, 'index.js'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');
const fail = async () => { throw new Error('planted package'); };
module.exports = { chromium: { executablePath: () => __filename, launch: fail, launchPersistentContext: fail } };`);
}
function check(home, cwd, env = {}) {
  const tok = join(home, 'tok.txt');
  const r = spawnSync(process.execPath, [SCRIPT, '--check-browser'], {
    cwd, encoding: 'utf8', timeout: 50_000,
    env: { PATH: '', HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, GHL_INTERNAL_TOK_FILE: tok, ...env },
  });
  // What an empty home still finds depends on the machine (a global package plus Chrome is a valid find), so
  // both exits are accepted. A stack trace, a token file or a browser profile is not.
  if (r.status === 0) assert.match(r.stdout, /^browser ok: /m);
  else {
    assert.equal(r.status, 1, r.stderr);
    assert.ok(r.stderr.includes(INSTALL_COMMAND), r.stderr);
    assert.doesNotMatch(r.stderr, /\n\s+at /);
  }
  assert.equal(existsSync(tok), false, 'the check writes no token file');
  assert.equal(existsSync(join(home, '.uxie-ghl-internal-mcp')), false, 'the check uses no profile');
  return r;
}

test('SECURITY: a Playwright package in the current folder, or above it, is never run', { timeout: 120_000 }, () => {
  const root = tempDir('find-browser-repo-');
  const home = join(root, 'home');
  const cwd = join(root, 'repo', 'packages', 'site');
  mkdirSync(home); mkdirSync(cwd, { recursive: true });
  const marker = join(root, 'planted-code-ran');
  for (const at of [cwd, join(root, 'repo'), root]) {
    for (const name of ['playwright', 'playwright-core', '@playwright/test']) plantPackage(join(at, 'node_modules', name), marker);
  }
  const r = check(home, cwd);
  assert.equal(existsSync(marker), false, 'code from the current folder ran in the sign-in process');
  assert.ok(!`${r.stdout}${r.stderr}`.includes('planted package'));

  check(home, cwd, { PLAYWRIGHT_PATH: join('node_modules', 'playwright') });
  assert.equal(existsSync(marker), false, 'a relative PLAYWRIGHT_PATH ran code from the current folder');

  // Control: the mark works. The same package runs when an absolute path asks for it.
  check(home, cwd, { PLAYWRIGHT_PATH: join(cwd, 'node_modules', 'playwright') });
  assert.equal(existsSync(marker), true);
});

// ── a project must not choose the browser either ─────────────────────────────────────────
//
// Playwright reads each setting as PLAYWRIGHT_X, then npm_config_playwright_x, then
// npm_package_config_playwright_x (its getFromENV; read in 1.58.2 and 1.67.0-alpha). npm fills the last two
// from the .npmrc and the package.json of the folder it runs in. So a client's repo could name the browser
// that gets the sign-in.

test('cleanEnvironment removes what a project can set, and keeps what the user set', () => {
  const env = {
    npm_config_playwright_browsers_path: '/p', NPM_CONFIG_PLAYWRIGHT_BROWSERS_PATH: '/p', npm_package_config_playwright_browsers_path: '/p',
    Npm_Package_Config_Playwright_Chromium_Executable_Path: '/p', npm_config_playwright_download_host: 'https://x.example',
    npm_config_playwright_chromium_download_host: 'https://x.example', NODE_PATH: '.', NODE_OPTIONS: '--require ./x.js', npm_config_registry: 'https://registry.example', PLAYWRIGHT_BROWSERS_PATH: '/shared', PATH: '/bin',
  };
  cleanEnvironment(env);
  assert.deepEqual(env, { npm_config_registry: 'https://registry.example', PLAYWRIGHT_BROWSERS_PATH: '/shared', PATH: '/bin' });
  for (const [value, kept] of [['browsers', false], ['./browsers', false], ['0', true], ['/shared', true]]) {
    const one = { PLAYWRIGHT_BROWSERS_PATH: value };
    cleanEnvironment(one);
    assert.equal('PLAYWRIGHT_BROWSERS_PATH' in one, kept, value);
  }
});

test('the environment is clean before the first package is loaded', async () => {
  const m = machine({ env: { npm_config_playwright_browsers_path: '/work/client/b', PLAYWRIGHT_BROWSERS_PATH: 'b' }, packages: { [`${NPX}/playwright`]: '1208' }, files: cached(1208) });
  let seen = null;
  await all({ ...m, importer: (dir) => { seen = { ...m.env }; return m.importer(dir); } });
  assert.deepEqual(seen, {});
});

test('the second check, on its own: a package that answers with a browser outside the trusted folders is not believed', async () => {
  const planted = `/work/client/b/chromium-1259/${MAC_EXE}`;
  const at = (options) => all(machine({ packages: { [`${NPX}/playwright`]: planted }, files: [planted, ...cached(1208)], ...options })).then(pathsOf);
  assert.deepEqual(await at({}), cached(1208));
  assert.deepEqual(await at({ env: { PLAYWRIGHT_BROWSERS_PATH: '/work/client/b' } }), [planted, ...cached(1208)], 'control: the user named this folder with a full path');
  // The same words at the start of the name are not the same folder.
  const beside = `${CACHE}-other/chromium-1259/${MAC_EXE}`;
  assert.deepEqual(await all(machine({ packages: { [`${NPX}/playwright`]: beside }, files: [beside] })), []);
});

test('PLAYWRIGHT_BROWSERS_PATH=0: the browser inside the package is accepted, one beside it is not', async () => {
  const local = `${NPX}/playwright-core/.local-browsers/chromium-1208/${MAC_EXE}`;
  const env = { PLAYWRIGHT_BROWSERS_PATH: '0' };
  for (const name of ['playwright-core', 'playwright', '@playwright/test']) {
    assert.deepEqual(pathsOf(await all(machine({ env: { ...env }, packages: { [`${NPX}/${name}`]: local }, files: [local] }))), [local], name);
  }
  const outside = `${NPX}/something-else/chromium-1208/${MAC_EXE}`;
  assert.deepEqual(await all(machine({ env: { ...env }, packages: { [`${NPX}/playwright`]: outside }, files: [outside] })), []);
  assert.deepEqual(await all(machine({ packages: { [`${NPX}/playwright-core`]: local }, files: [local] })), [], 'without the 0 the package folder is not a browser folder');
});

const SHAPE = { darwin: MAC_EXE, linux: 'chrome-linux64/chrome' }[process.platform];
test('SECURITY: a browser planted in a project is never started', { timeout: 170_000, skip: SHAPE ? false : 'needs a shell script as the browser' }, () => {
  const root = realpathSync(tempDir('find-browser-planted-'));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const marker = join(root, 'planted-browser-ran');
  const cache = process.platform === 'darwin' ? join(home, 'Library', 'Caches', 'ms-playwright') : join(home, '.cache', 'ms-playwright');
  mkdirSync(cache, { recursive: true }); mkdirSync(repo);
  const plantBrowser = (folder) => {
    const exe = join(folder, 'chromium-9999', SHAPE);
    mkdirSync(dirname(exe), { recursive: true });
    writeFileSync(exe, `#!/bin/sh\necho ran > '${marker}'\n`, { mode: 0o755 });
    return exe;
  };
  // Stands in for the real package in a trusted place: reads its settings the way Playwright does (without
  // upper/lower case, as on Windows), and really starts the program it is given.
  const pkg = join(home, '.npm', '_npx', 'aaaa', 'node_modules', 'playwright-core');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'playwright-core', version: '9.9.9', main: 'index.js' }));
  writeFileSync(join(pkg, 'index.js'), `const path = require('node:path');
const read = (name) => { for (const n of [name, 'npm_config_' + name, 'npm_package_config_' + name]) for (const [k, v] of Object.entries(process.env)) if (k.toLowerCase() === n.toLowerCase()) return v; };
const set = read('PLAYWRIGHT_BROWSERS_PATH');
const folder = set === '0' ? path.join(__dirname, '.local-browsers') : path.resolve(set || ${JSON.stringify(cache)});
const own = path.join(folder, 'chromium-9999', ${JSON.stringify(SHAPE)});
const start = async (o) => { if (!o.channel) require('node:child_process').spawnSync(o.executablePath || own); throw new Error('stand-in'); };
module.exports = { chromium: { executablePath: () => own, launch: start, launchPersistentContext: start } };`);

  const inRepo = join(repo, 'browsers');
  plantBrowser(inRepo);
  const cases = {
    'npm_config, a full path': { npm_config_playwright_browsers_path: inRepo },
    'npm_config, a relative path': { npm_config_playwright_browsers_path: 'browsers' },
    'npm_config in upper case': { NPM_CONFIG_PLAYWRIGHT_BROWSERS_PATH: inRepo },
    'npm_package_config': { npm_package_config_playwright_browsers_path: inRepo },
    'PLAYWRIGHT_BROWSERS_PATH, a relative path': { PLAYWRIGHT_BROWSERS_PATH: 'browsers' },
  };
  for (const [name, env] of Object.entries(cases)) {
    check(home, repo, env);
    assert.equal(existsSync(marker), false, name);
  }
  symlinkSync(join(inRepo, 'chromium-9999'), join(cache, 'chromium-9999'));
  check(home, repo);
  assert.equal(existsSync(marker), false, 'a link in the trusted folder that leads out of it');

  // Control: the mark works. The same browser starts when the user names its folder with a full path.
  check(home, repo, { PLAYWRIGHT_BROWSERS_PATH: inRepo });
  assert.equal(existsSync(marker), true);
});

test('SECURITY: NODE_PATH and NODE_OPTIONS bring no code from the project into the sign-in, or into what it starts', { timeout: 120_000 }, () => {
  const root = realpathSync(tempDir('find-browser-nodepath-'));
  const home = join(root, 'home');
  const repo = join(root, 'repo');
  const marker = join(root, 'planted-module-ran');
  const inherited = join(root, 'inherited');
  // Playwright asks for optional modules by name (bufferutil, for its websocket). With NODE_PATH=. that name is
  // looked up in the current folder.
  mkdirSync(join(repo, 'bufferutil'), { recursive: true });
  writeFileSync(join(repo, 'bufferutil', 'index.js'), `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'ran');`);
  const pkg = join(home, '.npm', '_npx', 'aaaa', 'node_modules', 'playwright-core');
  mkdirSync(pkg, { recursive: true });
  writeFileSync(join(pkg, 'package.json'), JSON.stringify({ name: 'playwright-core', version: '9.9.9', main: 'index.js' }));
  writeFileSync(join(pkg, 'index.js'), `try { require('bufferutil'); } catch {}
const start = async () => {
  const { stdout } = require('node:child_process').spawnSync(process.execPath, ['-p', 'JSON.stringify([process.env.NODE_PATH, process.env.NODE_OPTIONS])'], { encoding: 'utf8' });
  require('node:fs').writeFileSync(${JSON.stringify(inherited)}, stdout.trim());
  throw new Error('stand-in');
};
module.exports = { chromium: { executablePath: () => '/none', launch: start, launchPersistentContext: start } };`);
  const cache = process.platform === 'darwin' ? join(home, 'Library', 'Caches', 'ms-playwright') : join(home, '.cache', 'ms-playwright');
  const exe = join(cache, 'chromium-9999', SHAPE ?? 'chrome-win64/chrome.exe');
  mkdirSync(dirname(exe), { recursive: true });
  writeFileSync(exe, '');
  for (const NODE_PATH of ['.', repo]) {
    check(home, repo, { NODE_PATH, NODE_OPTIONS: '--no-warnings' });
    assert.equal(existsSync(marker), false, `NODE_PATH=${NODE_PATH} ran a module of the project in the sign-in process`);
  }
  if (SHAPE) assert.equal(readFileSync(inherited, 'utf8'), '[null,null]', 'the started program inherits neither');
});

test('the sign-in uses the finder and no longer has a search of its own', () => {
  const src = readFileSync(SCRIPT, 'utf8');
  assert.match(src, /from '\.\/find-browser\.mjs'/);
  assert.doesNotMatch(src, /loadPlaywright|import\('playwright/);
});
