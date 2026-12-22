// WHICH BROWSER CAN THE SIGN-IN OPEN? (bl-1562)
//
// Playwright is not a declared dependency: it would add browser downloads to every install of a plugin
// whose main job has nothing to do with browsers. It is almost always on the machine already, but in two
// halves that need not match. A Playwright PACKAGE pins one browser build and looks for that build only;
// the browser CACHE is shared, and holds whatever builds other projects downloaded.
//
// Measured 2026-12-22: one package was found, it wanted chromium-1259, and the sign-in stopped there. The
// same Mac had 1208, 1234 and 1255 in the cache, and Google Chrome. A package can drive a near build, so
// with each package this tries, in order: the browser it asks for, each browser in the shared cache
// (newest first), the installed Google Chrome. A file on disk is not proof that it starts, so
// launchFirst opens them one after another and stops at the first that does.
//
// WHERE CODE MAY COME FROM. The package runs in the process that handles the sign-in. So it is loaded only
// from places the user or npm filled: an absolute PLAYWRIGHT_PATH, this plugin's own folder, the npx cache,
// the global npm folders. NEVER from the current folder or a folder above it: in a client's repo that is
// somebody else's code. For the same reason no relative path is used, whichever variable it comes from. A
// package is loaded only when nothing started with the one before it.
//
// WHERE THE BROWSER MAY COME FROM. The browser gets the sign-in itself, and Playwright also takes its browser
// folder from npm_config_playwright_* and npm_package_config_playwright_*, which npm fills from the .npmrc and
// package.json of the folder it runs in. Two checks, each enough alone: those names are removed before the
// first package is loaded (cleanEnvironment), and a browser counts only when its real path, with links
// followed, is inside a trusted browser folder (listCandidates).
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import Module from 'node:module';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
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

const usable = (list) => [...new Set(list.filter((p) => typeof p === 'string' && isAbsolute(p)))];
const defaults = (o = {}) => ({
  env: process.env,
  homeDir: homedir(),
  exists: existsSync,
  readdir: readdirSync,
  realpath: realpathSync,
  // Playwright is CommonJS: `import()` gives its API under `default`.
  importer: (dir) => import(pathToFileURL(join(dir, 'index.js')).href),
  platform: process.platform,
  execPath: process.execPath,
  ownDir: dirname(fileURLToPath(import.meta.url)),
  ...o,
});

/** Remove, from this process only, what a project can use to bring its own code or browser into the sign-in:
 *  - every npm-provided Playwright setting, and a browser folder that is read against the current folder;
 *  - NODE_PATH: Playwright asks for optional modules by name (bufferutil), and with NODE_PATH=. the current
 *    folder answers. Node read it at the start, so its list of folders is made again;
 *  - NODE_OPTIONS: this process has used it already, but what Playwright starts would inherit it.
 *  What the user set with a full path for Playwright stays. */
export function cleanEnvironment(env = process.env) {
  for (const name of Object.keys(env)) if (/^(?:npm_(?:package_)?config_playwright_.*|node_path|node_options)$/i.test(name)) delete env[name];
  if (env === process.env) Module._initPaths();
  const folder = env.PLAYWRIGHT_BROWSERS_PATH;
  if (folder && folder !== '0' && !isAbsolute(folder)) delete env.PLAYWRIGHT_BROWSERS_PATH;
}

/** Every place the search looks, found or not. The error message prints the same list the search walks. */
export function searchPlaces(options) {
  const { env, homeDir, readdir, platform, execPath, ownDir } = defaults(options);
  const win = platform === 'win32';
  const list = (dir) => { try { return readdir(dir); } catch { return []; } };
  const under = (base, ...parts) => (base ? join(base, ...parts) : null);

  const explicit = env.PLAYWRIGHT_PATH;
  const pluginDir = dirname(dirname(ownDir)); // <plugin>/mcp-internal/scripts
  const npxRoots = usable([win ? under(env.LOCALAPPDATA, 'npm-cache', '_npx') : null, under(homeDir, '.npm', '_npx')]);
  const globals = usable(win
    ? [under(env.APPDATA, 'npm', 'node_modules'), join(dirname(execPath), 'node_modules')]
    : [join(dirname(dirname(execPath)), 'lib', 'node_modules'), '/opt/homebrew/lib/node_modules', '/usr/local/lib/node_modules']);

  const packages = [
    ...(!explicit ? [] : isAbsolute(explicit) ? [{ where: `PLAYWRIGHT_PATH: ${explicit}`, exact: [explicit] }]
      : [{ where: `PLAYWRIGHT_PATH: ${explicit} (not used: it must be a full path)`, exact: [] }]),
    { where: pluginDir, modules: [join(dirname(ownDir), 'node_modules'), join(pluginDir, 'node_modules')] },
    ...npxRoots.map((root) => ({ where: root, modules: list(root).map((d) => join(root, d, 'node_modules')) })),
    // A global install of the Playwright MCP keeps its Playwright inside its own folder.
    ...globals.map((root) => ({ where: root, modules: [root, join(root, '@playwright', 'mcp', 'node_modules')] })),
  ];

  const caches = usable([
    env.PLAYWRIGHT_BROWSERS_PATH,
    platform === 'darwin' ? under(homeDir, 'Library', 'Caches', 'ms-playwright')
      : win ? under(env.LOCALAPPDATA, 'ms-playwright') : under(env.XDG_CACHE_HOME || under(homeDir, '.cache'), 'ms-playwright'),
  ]);

  // The places Playwright's own `channel: 'chrome'` reads.
  const chrome = platform === 'darwin' ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
    : win ? usable([env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']]).map((d) => join(d, 'Google', 'Chrome', 'Application', 'chrome.exe'))
      : ['/opt/google/chrome/chrome'];

  return { packages, caches, chrome };
}

const buildOf = (path) => /chromium-(\d+)/.exec(path ?? '')?.[1] ?? null;

/** The real path of `file` when it lies inside one of `folders`, links followed on both sides; else null. */
function realPathInside(file, folders, { realpath }) {
  const real = (p) => { try { return realpath(p); } catch { return null; } };
  const target = isAbsolute(file) ? real(file) : null;
  return target && folders.map(real).some((folder) => {
    const rest = folder && relative(folder, target);
    return rest && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
  }) ? target : null;
}

/** The folders where a package keeps its own browsers (PLAYWRIGHT_BROWSERS_PATH=0). They sit in
 *  playwright-core, which npm puts beside `playwright` and `@playwright/test`. */
function packageFolders(dir) {
  const modules = basename(dirname(dir)) === '@playwright' ? dirname(dirname(dir)) : dirname(dir);
  return [dir, join(modules, 'playwright-core')];
}

/** The browsers in the shared cache that have a window, newest build first. */
function cachedBrowsers(caches, o) {
  const { exists, readdir, platform } = o;
  const found = [];
  for (const cache of caches) {
    let names = [];
    try { names = readdir(cache); } catch { continue; }
    for (const name of names) {
      if (!/^chromium-\d+$/.test(name)) continue; // chromium_headless_shell-… has no window
      const exe = (LAYOUTS[platform] ?? LAYOUTS.linux).map((parts) => join(cache, name, ...parts)).find((p) => exists(p));
      const real = exe && realPathInside(exe, caches, o);
      if (real) found.push({ exe: real, build: buildOf(name) });
    }
  }
  return found.sort((a, b) => b.build - a.build);
}

/** Every browser the sign-in can try, best first, one at a time: {api, launch: {executablePath}|{channel},
 *  label}. A generator, so a package is loaded only when the caller asks for more. */
export async function* listCandidates(options) {
  const o = defaults(options);
  const { env, exists, importer } = o;
  cleanEnvironment(env);
  const places = searchPlaces(o);
  const cached = cachedBrowsers(places.caches, o);
  const hasChrome = places.chrome.some((p) => exists(p));

  const dirs = usable(places.packages.flatMap((p) => p.exact ?? p.modules.flatMap((m) => PACKAGES.map((name) => join(m, name)))));
  const wantedBefore = new Set();
  for (const dir of dirs) {
    if (!exists(join(dir, 'package.json'))) continue;
    let api;
    let own = null;
    try {
      const mod = await importer(dir);
      api = mod?.chromium ? mod : mod?.default;
    } catch { continue; } // a broken install; the next one may work
    if (!api?.chromium) continue;
    try { own = api.chromium.executablePath() || null; } catch { /* no build for this system: it can still borrow one */ }
    // Same wanted build = same Playwright version, and everything was tried with that one already.
    if (own && wantedBefore.has(own)) continue;
    wantedBefore.add(own);

    const trusted = env.PLAYWRIGHT_BROWSERS_PATH === '0' ? [...places.caches, ...packageFolders(dir)] : places.caches;
    const ownReal = own && exists(own) ? realPathInside(own, trusted, o) : null;
    const candidate = (launch, what) => ({ api, launch, label: `${what}, driven by ${dir}` });
    if (ownReal) yield candidate({ executablePath: ownReal }, `chromium-${buildOf(own) ?? 'own'} (${ownReal})`);
    for (const { exe, build } of cached) {
      if (exe === ownReal) continue;
      yield candidate({ executablePath: exe }, `chromium-${build}${buildOf(own) ? `, in place of chromium-${buildOf(own)}` : ''} (${exe})`);
    }
    if (hasChrome) yield candidate({ channel: 'chrome' }, 'the installed Google Chrome');
  }
}

// One browser profile can be open in one browser only. Another browser meets the same lock, so trying on
// would end in a list of failures that hides the real cause.
const PROFILE_IN_USE = /ProcessSingleton|SingletonLock|existing browser session|profile (?:directory )?(?:is )?(?:already )?in use/i;
const firstLine = (e) => String(e?.message ?? e).split('\n')[0].trim();

/** Open the first candidate that really starts. `open(candidate)` does the opening; `places` (from
 *  searchPlaces) is only for the message when there is nothing to open. */
export async function launchFirst(candidates, open, places = searchPlaces()) {
  const failed = [];
  for await (const candidate of candidates) {
    try {
      return { ctx: await open(candidate), label: candidate.label };
    } catch (e) {
      if (PROFILE_IN_USE.test(String(e?.message ?? e))) {
        throw new Error('The sign-in browser for this folder is already open in another window. Close that window, then run this again.');
      }
      failed.push(`  - ${candidate.label}: ${firstLine(e)}`);
    }
  }
  const fix = `\nFix it with one command, run in your home folder, then try again:\n  ${INSTALL_COMMAND}`;
  if (failed.length) throw new Error(`No browser started. It tried:\n${failed.join('\n')}${fix}`);
  throw new Error([
    'No browser found that this tool can open. It needs a Playwright package and a browser. It looked here:',
    `Playwright package (${PACKAGES.join(', ')}):`,
    ...places.packages.map((p) => `  - ${p.where}`),
    'Browser:',
    ...[...places.caches, ...places.chrome].map((p) => `  - ${p}`),
  ].join('\n') + fix);
}
