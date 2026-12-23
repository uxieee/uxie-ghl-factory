// The lists of an account (pipelines, users, forms, ...), read only when somebody looks at them (bl-1572).
//
// A build used to read all 26 of them, for an empty workflow too. Which lists a workflow needs is not written down anywhere
// here: a second table beside the resolver and the checks would drift from them, and a list left out of it would switch a check
// off without a word. So the code that uses the lists is run first, on empty lists that note who looks at them (readFor). What it
// looked at is read, and it runs again, because an answer can lead it to another list. It ends when it has looked at no list that
// was not read. After that the real run sees every row that it looks at.
//
// A list that nobody looked at is []. That is not "the account has none": `read` says which lists were read.
import { ENTITY_REGISTRY } from './entities.mjs';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** `call`, with one answer for each list: the second GET of the same path gets the first answer. Only for paths that `isList`
 *  knows: a workflow is read again on purpose, to see what was stored. A read that failed is not kept, so it can be tried again.
 *  A GET that says more than its path (a body, another host) is passed on as it is. */
export function askOnce(call, isList) {
  const answers = new Map();
  return (method, path, ...rest) => {
    if (method !== 'GET' || rest.some((x) => x !== undefined) || !isList(path)) return call(method, path, ...rest);
    if (!answers.has(path)) {
      const answer = Promise.resolve().then(() => call(method, path));
      const forget = () => answers.delete(path);
      answers.set(path, answer);
      answer.then((r) => { if (!r?.ok) forget(); }, forget);
    }
    return answers.get(path);
  };
}

/** Voice AI and Conversation AI agents: one list from two endpoints. A 404 is an answer: this account does not have the product. */
const AGENTS = ['/voice-ai/agents', '/ai-employees/employees/search'];
const agentPath = (route, loc) => `${route}?${new URLSearchParams({ locationId: String(loc) })}`;
const agentRows = (j, i) => ([j?.agents, j?.employees, j?.data, j].find(Array.isArray) ?? []).filter(isObj).map((a) => withAbout({ id: a.id || a._id, name: a.name || a.agentName || a.title }, a, ['voice', 'chat'][i]));

export const LIST_NAMES = [...ENTITY_REGISTRY.map((e) => e.key), 'agents'];
/** The folders of the workflows: looked at only when two workflows have one name (name-lookup.mjs), so no other answer holds them. */
const FOLDERS = { key: 'workflowFolders', path: (loc, { offset = 0, limit = 100 } = {}) => `/workflow/${encodeURIComponent(String(loc))}/list?${new URLSearchParams({ type: 'directory', limit: String(limit), offset: String(offset), sortBy: 'name', sortOrder: 'asc', includeCustomObjects: 'true', includeObjectiveBuilder: 'true' })}`,
  page: { limit: 100, total: (j) => j?.count }, pick: (j) => (Array.isArray(j?.rows) ? j.rows : []).filter((x) => isObj(x) && x.type === 'directory'), project: (x) => ({ id: x._id || x.id, name: x.name }) };
/** What the list says about a thing besides its name, for a person who must choose between two. Not enumerable: no answer that prints the rows grows. */
const withAbout = (row, x, product) => Object.defineProperty(row, 'about', { enumerable: false, value: {
  status: typeof x.status === 'string' ? x.status : typeof x.isActive === 'boolean' ? (x.isActive ? 'active' : 'not active') : undefined,
  folderId: x.type === 'workflow' ? x.parentId ?? undefined : undefined, folderName: x.folderName, changed: x.updatedAt ?? x.dateUpdated, ...(product ? { product } : {}) } });

const routeOf = (path) => path.split('?')[0];
/** Is this path one of the account lists, or a list of the app market? The answer is the same for the whole of one tool call. */
export function isAccountList(loc) {
  const routes = new Set([...ENTITY_REGISTRY.map((e) => routeOf(e.path(loc))), ...AGENTS, '/marketplace/core/search/module', `/workflows-marketplace/location/${loc}/assets`]);
  return (path) => routes.has(routeOf(path));
}

/** A walk to the total of the answer, to a short page, or to a page with nothing new: a service that ignores the offset gives page
 *  one again. */
const MAX_PAGES = 60;
async function readRows(e, loc, get) {
  if (!e.page) { const json = await get(e.path(loc)); return json ? e.pick(json).map((x) => withAbout(e.project(x), x)) : []; }
  const rows = [], seen = new Set();
  for (let i = 0; i < MAX_PAGES; i += 1) {
    const json = await get(e.path(loc, { offset: i * e.page.limit, limit: e.page.limit }));
    if (!json) break;
    const got = e.pick(json).map((x) => withAbout(e.project(x), x));
    const fresh = got.filter((x) => { const k = x.id ?? JSON.stringify(x); if (seen.has(k)) return false; seen.add(k); return true; });
    rows.push(...fresh);
    const total = Number(e.page.total(json));
    if (!fresh.length || got.length < e.page.limit || (Number.isFinite(total) && rows.length >= total)) break;
  }
  return rows;
}

/** An empty list that notes that somebody looks at it. */
const noting = (note) => new Proxy([], {
  get(t, p, r) { note(); return Reflect.get(t, p, r); },
  has(t, p) { note(); return Reflect.has(t, p); },
  ownKeys(t) { note(); return Reflect.ownKeys(t); },
});

/** What a "not found" must say with it: the lists that could not be read, or '' when every list was. */
export const unreadNote = (unreadable) => (unreadable.length ? ' NOTE: these account lists could not be READ, so a name above may exist and simply be unseen: '
  + `${unreadable.map((b) => `${b.key} (${b.why ?? (b.status ? `HTTP ${b.status}` : 'no response')})`).join(', ')}.` : '');

/**
 * @param call     gateway `call(method, path) -> {ok, status, json}`
 * @param readers  {name: async () => rows}: another way to read a list. It can answer undefined for "could not look", where a
 *                 check makes a difference between that and an empty list. What it throws comes out of readFor.
 * @returns {readFor(probe), readAll(), rows(), read, unreadable}
 *   readFor(probe): probe(lists) runs the code that uses the lists, without a lasting effect: it can run more than once, and what
 *     it returns or throws is dropped.
 *   rows(): name → rows; [] for a list that was not read, and for one that could not be read.
 *   unreadable: [{key, status, error?, why?}], the lists whose read failed, each once. Such a list looks like one of an account that has none.
 */
export function accountLists({ call, loc, readers = {} }) {
  const ask = askOnce(call, isAccountList(loc));
  const read = new Map();
  const unreadable = [];
  const load = async (name) => {
    const failed = (how) => { if (!unreadable.some((b) => b.key === name)) unreadable.push({ key: name, status: null, ...how }); };
    if (readers[name]) {
      const rows = await readers[name]();
      if (rows === undefined) failed({ why: 'no usable answer' });
      return rows;
    }
    const get = async (path) => {
      try {
        const r = await ask('GET', path);
        if (r?.ok) return r.json;
        if (name !== 'agents' || r?.status !== 404) failed({ status: r?.status ?? null });
      } catch (e) { failed({ error: String(e?.message ?? e).slice(0, 120) }); }
      return null;
    };
    try {
      if (name !== 'agents') return await readRows(name === FOLDERS.key ? FOLDERS : ENTITY_REGISTRY.find((e) => e.key === name), loc, get);
      return (await Promise.all(AGENTS.map((route) => get(agentPath(route, loc))))).flatMap(agentRows);
    } catch { return []; }   // an answer in a form that nobody knows
  };
  const readNames = async (names) => {
    const got = await Promise.all(names.map(async (name) => [name, await load(name)]));
    for (const [name, rows] of got) read.set(name, rows);
  };
  const view = (unread) => { const of = (name) => (read.has(name) ? read.get(name) : unread(name)); return Object.defineProperty(Object.fromEntries(LIST_NAMES.map((name) => [name, of(name)])), FOLDERS.key, { enumerable: false, value: of(FOLDERS.key) }); };
  return {
    read,
    unreadable,
    rows: () => view(() => []),
    readAll: () => readNames(LIST_NAMES.filter((name) => !read.has(name))),
    async readFor(probe) {
      for (;;) {
        const seen = new Set();
        try { probe(view((name) => noting(() => seen.add(name)))); } catch { /* the real run says it */ }
        if (!seen.size) return;
        await readNames([...seen]);
      }
    },
  };
}
