// WHICH BROWSER CAN THE SIGN-IN OPEN? (bl-1562)
//
// Playwright is not a declared dependency: it would add browser downloads to every install of a plugin
// whose main job has nothing to do with browsers. It is almost always on the machine already, but in two
// halves that need not match. A Playwright PACKAGE pins one browser build and looks for that build only;
// the browser CACHE is shared, and holds whatever builds other projects downloaded.
//
// Measured 2026-12-22: one package was found, it wanted chromium-1259, and the sign-in stopped there. The
// same Mac had 1208, 1234 and 1255 in the cache, a second package under the name `playwright-core`, and
// Google Chrome. So: list EVERY usable pair, best first, and try them in turn.
//
//   1. PLAYWRIGHT_PATH, then each package found, with the browser it asks for
//   2. each browser in the cache, with the package whose wanted build is nearest (nearest pair first)
//   3. the installed Google Chrome
//
// A file on disk is not proof that it starts, so the list is only an order; launchFirst does the proving.
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const INSTALL_COMMAND = 'npx -y playwright@1.62.1 install chromium';

const PACKAGES = ['playwright', 'playwright-core', '@playwright/test'];

// Where the browser sits inside `chromium-<build>/`. Newer builds are "Chrome for Testing", older ones are
// Chromium, and the folder names changed with them, so each layout is tried.
const MAC_TESTING = ['Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'];
const MAC_CHROMIUM = ['Chromium.app', 'Contents', 'MacOS', 'Chromium'];
const LAYOUTS = {
  darwin: ['chrome-mac-arm64', 'chrome-mac-x64', 'chrome-mac'].flatMap((d) => [[d, ...MAC_TESTING], [d, ...MAC_CHROMIUM]]),
  linux: [['chrome-linux64', 'chrome'], ['chrome-linux-arm64', 'chrome'], ['chrome-linux', 'chrome']],
  win32: [['chrome-win64', 'chrome.exe'], ['chrome-win', 'chrome.exe']],
};

const unique = (list) => [...new Set(list.filter(Boolean))];
const upwards = (dir) => {
  const out = [];
  for (let d = dir; d; d = dirname(d)) {
    out.push(d);
    if (dirname(d) === d) break;
  }
  return out;
};
const defaults = (o = {}) => ({
  env: process.env,
  homeDir: homedir(),
  cwd: process.cwd(),
  exists: existsSync,
  readdir: readdirSync,
  // Playwright is CommonJS: `import()` gives its API under `default`.
  importer: (dir) => import(pathToFileURL(join(dir, 'index.js')).href),
  platform: process.platform,
  execPath: process.execPath,
  ownDir: dirname(fileURLToPath(import.meta.url)),
  ...o,
});

/** Every place the search looks, found or not. The error message prints the same list the search walks. */
export function searchPlaces(options) {
  const { env, homeDir, cwd, readdir, platform, execPath, ownDir } = defaults(options);
  const win = platform === 'win32';
  const list = (dir) => { try { return readdir(dir); } catch { return []; } };
  const atHome = (...parts) => (homeDir ? join(homeDir, ...parts) : null);

  const npxRoots = unique([
    env.npm_config_cache && join(env.npm_config_cache, '_npx'),
    win ? env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'npm-cache', '_npx') : null,
    atHome('.npm', '_npx'),
  ]);
  const prefix = env.npm_config_prefix || env.NPM_CONFIG_PREFIX;
  const globals = unique(win
    ? [prefix && join(prefix, 'node_modules'), env.APPDATA && join(env.APPDATA, 'npm', 'node_modules'), join(dirname(execPath), 'node_modules')]
    : [prefix && join(prefix, 'lib', 'node_modules'), join(dirname(dirname(execPath)), 'lib', 'node_modules'),
      '/opt/homebrew/lib/node_modules', '/usr/local/lib/node_modules']);

  const packages = [
    ...(env.PLAYWRIGHT_PATH ? [{ where: `PLAYWRIGHT_PATH: ${env.PLAYWRIGHT_PATH}`, exact: [env.PLAYWRIGHT_PATH] }] : []),
    { where: `${ownDir} and the folders above it`, modules: upwards(ownDir).map((d) => join(d, 'node_modules')) },
    { where: `${cwd} and the folders above it`, modules: upwards(cwd).map((d) => join(d, 'node_modules')) },
    ...npxRoots.map((root) => ({ where: root, modules: list(root).map((d) => join(root, d, 'node_modules')) })),
    // A global install of the Playwright MCP keeps its Playwright inside its own folder.
    ...globals.map((root) => ({ where: root, modules: [root, join(root, '@playwright', 'mcp', 'node_modules')] })),
  ];

  // '0' means "inside the package itself"; the package answers that one through its own path.
  const shared = env.PLAYWRIGHT_BROWSERS_PATH;
  const caches = unique([
    shared && shared !== '0' ? shared : null,
    platform === 'darwin' ? atHome('Library', 'Caches', 'ms-playwright') : null,
    win ? env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'ms-playwright') : null,
    platform !== 'darwin' && !win ? atHome('.cache', 'ms-playwright') : null,
  ]);

  // The places Playwright's own `channel: 'chrome'` reads.
  const chrome = platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : win ? unique([env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']]).map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : ['/opt/google/chrome/chrome'];

  return { packages, caches, chrome };
}

const buildOf = (path) => Number(/chromium-(\d+)/.exec(path ?? '')?.[1] ?? NaN);

/** Every browser the sign-in can try, best first: {api, launch: {executablePath}|{channel}, label}. */
export async function listCandidates(options) {
  const o = defaults(options);
  const { exists, readdir, importer, platform } = o;
  const places = searchPlaces(o);

  const dirs = unique(places.packages.flatMap((p) => p.exact ?? p.modules.flatMap((m) => PACKAGES.map((name) => join(m, name)))))
    .filter((d) => exists(join(d, 'package.json')));
  const packages = [];
  for (const dir of dirs) {
    let api;
    let wanted = null;
    try {
      const mod = await importer(dir);
      api = mod?.chromium ? mod : mod?.default;
    } catch { continue; } // a broken install; the next one may work
    if (!api?.chromium) continue;
    try { wanted = api.chromium.executablePath(); } catch { /* no build for this system: it can still borrow one */ }
    packages.push({ dir, api, wanted, build: buildOf(wanted) });
  }

  const out = [];
  const seen = new Set();
  const add = (pkg, executablePath, label) => {
    if (seen.has(executablePath)) return;
    seen.add(executablePath);
    out.push({ api: pkg.api, launch: { executablePath }, label: `${label} (${executablePath}), driven by ${pkg.dir}` });
  };

  for (const pkg of packages) if (pkg.wanted && exists(pkg.wanted)) add(pkg, pkg.wanted, `chromium-${pkg.build || 'own'}`);

  const borrowed = [];
  for (const cache of packages.length ? places.caches : []) {
    let names = [];
    try { names = readdir(cache); } catch { continue; }
    for (const name of names) {
      if (!/^chromium-\d+$/.test(name)) continue; // chromium_headless_shell-… has no window
      const exe = (LAYOUTS[platform] ?? LAYOUTS.linux).map((parts) => join(cache, name, ...parts)).find((p) => exists(p));
      if (!exe) continue;
      const build = buildOf(name);
      const gap = (p) => (Number.isNaN(p.build) ? Infinity : Math.abs(p.build - build));
      const pkg = packages.reduce((best, p) => (gap(p) < gap(best) ? p : best));
      borrowed.push({ pkg, exe, build, gap: gap(pkg) });
    }
  }
  borrowed.sort((a, b) => (a.gap === b.gap ? b.build - a.build : a.gap - b.gap));
  for (const { pkg, exe, build } of borrowed) {
    add(pkg, exe, `chromium-${build}${Number.isNaN(pkg.build) ? '' : `, in place of chromium-${pkg.build}`}`);
  }

  // Chrome updates itself, so the newest package fits it best.
  const newest = packages.reduce((best, p) => (!best || (p.build || 0) > (best.build || 0) ? p : best), null);
  if (newest && places.chrome.some((p) => exists(p))) {
    out.push({ api: newest.api, launch: { channel: 'chrome' }, label: `the installed Google Chrome, driven by ${newest.dir}` });
  }
  return out;
}

// One browser profile can be open in one browser only. Another browser meets the same lock, so trying on
// would end in a list of failures that hides the real cause.
const PROFILE_IN_USE = /ProcessSingleton|SingletonLock|existing browser session|profile (?:directory )?(?:is )?(?:already )?in use/i;
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].trim();

/** Open the first candidate that really starts. `open(candidate)` does the opening; `places` (from
 *  searchPlaces) is only for the message when there is nothing to open. */
export async function launchFirst(candidates, open, places = searchPlaces()) {
  const failed = [];
  for (const candidate of candidates) {
    try {
      return { ctx: await open(candidate), label: candidate.label };
    } catch (e) {
      if (PROFILE_IN_USE.test(String(e?.message ?? e))) {
        throw new Error('The sign-in browser for this folder is already open in another window. Close that window, then run this again.');
      }
      failed.push(`  - ${candidate.label}: ${firstLine(e)}`);
    }
  }
  const fix = `\nFix it with one command, then run this again:\n  ${INSTALL_COMMAND}`;
  if (failed.length) throw new Error(`No browser started. It tried:\n${failed.join('\n')}${fix}`);
  throw new Error([
    'No browser found that this tool can open. It needs a Playwright package and a browser. It looked here:',
    `Playwright package (${PACKAGES.join(', ')}):`,
    ...places.packages.map((p) => `  - ${p.where}`),
    'Browser:',
    ...[...places.caches, ...places.chrome].map((p) => `  - ${p}`),
  ].join('\n') + fix);
}
