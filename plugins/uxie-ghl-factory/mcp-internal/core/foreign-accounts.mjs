// One login reaches many sub-accounts, and HighLevel does not ask which one is meant: an object of another client opens by its id alone.
// core/location-binding.mjs refuses an account that a call NAMES. This file refuses the rest, for every tool, in one place (registerTools):
//
//   the answer   A record, or a row of a list, says whose it is. When it is not the account of the call, the tool never sees the answer: it
//                shows nothing, and it stops before its write. A list with rows of two accounts is an error, never a shorter list.
//   the list     The server knows the ids of the other accounts of this login. Such an id is refused anywhere in the arguments, and in the
//                path, the query and the body of each request, also on a route that no catalogue knows.
//
// Only for a server that is bound to accounts. The ids of the others stay in memory: no file, no log and no answer ever holds one.
// Reading the list never holds a read up for more than two seconds. A write waits for it. Without the list the first part and the rules by
// name stay, and auth_status says so.
import { CODES, fail } from './errors.mjs';
import { accountArguments, valuesAt } from './location-binding.mjs';

const WAITS = { read: 2_000, write: 15_000, again: 5 * 60_000 }, PAGE = 200, MOST_PAGES = 100;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const later = (ms) => new Promise((done) => { const t = setTimeout(done, ms); t.unref?.(); });

// ---- the ids in a text ----

const RUN = /[A-Za-z0-9]{20,}/g;
const looksLikeAccount = (s) => /\d/.test(s) && /[A-Za-z]/.test(s);
/** %41 and \u0041 are the letter A, also when it was written twice (%2541). */
const decoded = (text) => { let out = text; for (let i = 0; i < 3 && /%[0-9a-f]{2}|\\u00[0-9a-f]{2}/i.test(out); i += 1) out = out.replace(/%([0-7][0-9a-f])|\\u00([0-7][0-9a-f])/gi, (_, a, b) => String.fromCharCode(parseInt(a ?? b, 16))); return out; };
/** Each piece of 20 letters and digits that passes the test, also inside a longer run. Of the decoded text only: the 22 of %22 is no letter of an id. */
function* idsIn(text, test) {
  if (text.length < 20) return;
  for (const [run] of decoded(text).matchAll(RUN)) for (let i = 0; i + 20 <= run.length; i += 1) { if (test.starts && !test.starts(run, i)) continue; const id = run.slice(i, i + 20); if (test(id)) yield id; }
}
/** The test for a set of ids. starts() looks at three letters first: a picture of some megabytes has a million places where an id could begin. */
const threeAt = (s, i) => ((s.charCodeAt(i) & 63) << 12) | ((s.charCodeAt(i + 1) & 63) << 6) | (s.charCodeAt(i + 2) & 63);
function oneOf(ids) { const begin = new Uint8Array(1 << 18); for (const id of ids) begin[threeAt(id, 0)] = 1; return Object.assign((id) => ids.has(id), { starts: (s, i) => begin[threeAt(s, i)] === 1 }); }
const none = () => false;
const holdsId = (text, test) => !idsIn(text, test).next().done;
/** Every place that holds such an id: {at: the names on the way, id}. A key can be one too. */
function* places(value, test, at = []) {
  if (typeof value === 'string') for (const id of new Set(idsIn(value, test))) yield { at, id };
  else if (Array.isArray(value)) for (const item of value) yield* places(item, test, at);
  else if (isMap(value) && !ArrayBuffer.isView(value)) for (const [key, item] of Object.entries(value)) { const inKey = [...new Set(idsIn(key, test))]; for (const id of inKey) yield { at, id }; yield* places(item, test, inKey.length ? at : [...at, key]); }
}
const holdsPlace = (value, test) => (typeof value === 'string' ? holdsId(value, test) : Array.isArray(value) ? value.some((x) => holdsPlace(x, test))
  : isMap(value) && !ArrayBuffer.isView(value) && Object.keys(value).some((key) => holdsId(key, test) || holdsPlace(value[key], test)));
const routeOf = (path) => decoded(String(path).split('?')[0]);
const nameOf = (at) => at.filter((k) => /^[A-Za-z_][\w-]{0,39}$/.test(k)).slice(0, 6).join('.');

// ---- whose is it ----

const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9]{20}$/.test(v);
const accountsOf = (o) => [o.locationId, o.location_id, ...[['altId', 'altType'], ['alt_id', 'alt_type']].map(([id, type]) => (o[type] === undefined || /^location$/i.test(String(o[type])) ? o[id] : null))].filter(isId);
/** The accounts that the record of an answer names, and those of the rows of a list: at the top, or one envelope deeper. A step deep inside
 *  a workflow can hold an old id of the account that it was copied from: that is not whose the workflow is. */
export function ownersIn(json) {
  const top = Array.isArray(json) ? { rows: json } : json, found = [];
  if (!isMap(top)) return found;
  found.push(...accountsOf(top));
  for (const part of Object.values(top)) {
    if (Array.isArray(part)) found.push(...part.filter(isMap).flatMap(accountsOf));
    else if (isMap(part)) found.push(...accountsOf(part), ...Object.values(part).filter(Array.isArray).flatMap((rows) => rows.filter(isMap).flatMap(accountsOf)));
  }
  return found;
}
/** Two answers hold rows of several accounts on purpose (of 394 routes in our captures): the snapshots of an agency, where the account is the
 *  one that the snapshot was made from, and the notifications of a user. The snapshot tools have a limit of their own. */
const MANY_ACCOUNTS = /^\/(?:snapshots(?:-appengine)?|notifications\/users)(?:\/|\?|$)/i;
/** Here the rows ARE the accounts of the login. */
const LIST_OF_ACCOUNTS = /^\/locations\/search(?:\/|\?|$)/i;

// ---- the list of the other accounts ----

/** The ids of all sub-accounts that this login reaches. One request for each 200. A login that may not ask for the list (401, 403) reads its own user. */
export async function readAccounts(gw) {
  const ids = new Set(); let total = null, refused = null;
  for (let page = 0; gw.companyId && page < MOST_PAGES; page += 1) {
    const r = await gw.call('GET', `/locations/search?${new URLSearchParams({ companyId: gw.companyId, limit: String(PAGE), skip: String(ids.size) })}`);
    if (!r?.ok) { refused = r?.status ?? 'no answer'; break; }
    const rows = r.json?.locations; if (!Array.isArray(rows)) break;
    const before = ids.size; for (const row of rows) if (isId(row?._id ?? row?.id)) ids.add(row._id ?? row.id);
    total = Number.isFinite(r.json?.hit?.[0]?.count) ? r.json.hit[0].count : total;
    if (ids.size === before || (total === null ? rows.length < PAGE : ids.size >= total)) break;
  }
  if (refused !== null && ![401, 403].includes(refused)) throw new Error(`the list answered HTTP ${refused}`);
  if (!ids.size && gw.uid) {
    const r = await gw.call('GET', `/users/${encodeURIComponent(gw.uid)}`), user = r?.json?.user ?? r?.json;
    if (!r?.ok) throw new Error(`the list answered HTTP ${refused ?? 'nothing'}, and the user of this login HTTP ${r?.status ?? 'nothing'}`);
    for (const id of [...(user?.roles?.locationIds ?? []), ...Object.keys(isMap(user?.locations) ? user.locations : {})]) if (isId(id)) ids.add(id);
  }
  if (!ids.size) throw new Error('no answer names the accounts of this login');
  return { ids, complete: total === null || ids.size >= total };
}

const LISTS = new WeakMap();   // the state of a server → its list
const listOf = (state) => { if (!LISTS.has(state)) LISTS.set(state, { status: 'not read yet' }); return LISTS.get(state); };
const loginOf = (gw) => `${gw?.uid ?? ''} ${gw?.companyId ?? ''}`;
/** Starts to read the list, once for a login. A failed read is tried again after some minutes. */
function startList({ state, makeGw, loc, clock, waits }) {
  const list = listOf(state); let gw;
  if (list.status === 'reading' || (list.status === 'off' && clock() - list.triedAt < waits.again)) return list;
  try { gw = makeGw({ loc, rail: 'jwt', state }); } catch { return list; }   // no login: the tool itself says it
  const login = loginOf(gw); if (list.status === 'on' && list.login === login) return list;
  Object.assign(list, { status: 'reading', login, triedAt: clock(), others: null, isOther: none, why: null });
  list.ready = Promise.race([readAccounts(gw), later(waits.write).then(() => { throw new Error('no answer in time'); })])
    .then(({ ids, complete }) => { list.others = new Set([...ids].filter((id) => !state.allowedLocations.has(id))); list.isOther = oneOf(list.others); list.status = 'on'; list.complete = complete; })
    .catch((error) => { list.status = 'off'; list.why = String(error?.message ?? error).replace(RUN, '…').slice(0, 160); });
  return list;
}
/** For auth_status: is the list there? Numbers and words only. */
export function otherAccountsStatus(state) {
  if (!state?.allowedLocations) return { layer: 'off', why: 'this server is not bound to an account' };
  const { status, others, complete, why } = listOf(state);
  return status === 'on' ? { layer: 'on', known: others.size, ...(complete ? {} : { note: 'HighLevel gave a part of the list only' }) }
    : status === 'off' ? { layer: 'off', why: `the list of the other accounts could not be read: ${why}. The rules by name, and the look at whose record it is, stay on.` } : { layer: status };
}

// ---- one call of a tool ----

const HOW = 'This server is bound to the account of this folder. For another client, open the folder of that client, or bind this folder to it on purpose with /uxie-ghl-factory:internal-connect (bind mode).';
const refusal = (detail, more = 'Nothing was sent.') => fail(CODES.LOCATION_FORBIDDEN, detail, `${more} ${HOW}`);
const thrown = (failure) => Object.assign(new Error(failure.detail), { code: failure.code, detail: failure.detail, remediation: failure.remediation });

/**
 * The guard for one call, or null when the server is not bound or the tool names no account.
 * isRead(method, path): a POST that only reads. readOf(path): is there a GET of the same path?
 * → { deps: for the tool, before(): a refusal or null, after(result): the answer or a refusal }
 */
export function guardCall({ tool, args, deps, isRead = () => false, readOf = () => false, clock = Date.now, waits = WAITS }) {
  const { state } = deps, allowed = state?.allowedLocations;
  if (!allowed || !accountArguments(tool).length) return null;
  const named = accountArguments(tool).flatMap((at) => valuesAt(args, at)).filter((v) => typeof v === 'string' && allowed.has(v));
  const requests = [], answers = [];   // of this call; looked at only when an id of another account turns up
  let violation = null, landed = 0, brought = null;
  const own = new Set(named);
  const theirs = () => listOf(state).isOther ?? none;
  const mayBeOther = (id) => looksLikeAccount(id) && !allowed.has(id);
  const start = () => startList({ state, makeGw: deps.makeGw, loc: named[0], clock, waits });
  const stop = (failure) => { violation ??= failure; throw thrown(failure); };

  /** The ids of a request: which object it is about. An own account does not count, unless the route ends with it (/locations/<id>). */
  const objectIds = (path, body, verb) => {
    const out = new Set(), route = routeOf(path), short = isMap(body) ? Object.values(body).filter((v) => typeof v === 'string' && v.length < 80) : [];
    if (verb !== 'POST' && allowed.has(route.split('/').pop())) out.add(route);
    for (const text of [String(path), ...short]) for (const m of decoded(text).matchAll(/[A-Za-z0-9][A-Za-z0-9_-]{15,}/g)) if (!allowed.has(m[0])) out.add(m[0]);
    return out;
  };
  /** Did this id stand in the same object when this call read it? Then it is stored there already, and no save brings it. */
  const storedIn = (id, targets) => {
    const holds = (v, around) => (typeof v === 'string' ? around && holdsId(v, (x) => x === id) : Array.isArray(v) ? v.some((x) => holds(x, around))
      : isMap(v) && Object.entries(v).some(([k, x]) => { const inside = around || targets.has(v.id ?? v._id); return holds(k, inside) || holds(x, inside); }));
    return answers.some(({ ids, json }) => holds(json, [...ids].some((x) => targets.has(x))));
  };
  /** What is wrong with a request, as a refusal, or null. */
  const faultOf = ({ method, path, body }) => {
    const [route, query = ''] = String(path).split('?');
    if (holdsId(route, theirs())) return refusal(`the path of this ${method} request holds the id of another account`);
    for (const pair of query.split('&')) if (holdsId(pair, theirs())) return refusal(`"${nameOf([decoded(pair.split('=')[0])]) || 'a value'}" in the query of this ${method} request holds the id of another account`);
    if (!holdsPlace(body, theirs())) return null;
    const targets = objectIds(path, body, method), stored = new Map();
    for (const { at, id } of places(body, theirs())) {
      if (!stored.has(id)) stored.set(id, storedIn(id, targets));
      if (!stored.get(id)) return refusal(`the body of this ${method} request holds the id of another account${nameOf(at) ? ` (${nameOf(at)})` : ''}, and the stored object did not hold it`);
    }
    return null;
  };

  /** Stops the tool when the answer belongs to another account. */
  const lookAt = (json, path, verb, wrote = false) => {
    if (MANY_ACCOUNTS.test(String(path))) return;
    const mine = own.size ? own : allowed, owners = ownersIn(json), foreign = owners.filter((id) => !mine.has(id));
    const rows = [json, ...Object.values(isMap(json) ? json : {})].flat().filter(isMap).map((row) => row._id ?? row.id).filter(isId);
    const listed = rows.some((id) => theirs()(id) || (LIST_OF_ACCOUNTS.test(String(path)) && !allowed.has(id)));
    if (!foreign.length && !listed) return;
    const ofServer = !listed && foreign.every((id) => allowed.has(id));
    stop(refusal(listed || foreign.length < owners.length ? `the answer to this ${verb} request holds rows of another account` : `this object belongs to another account${ofServer ? ' than the one that the call names' : ''}`,
      wrote ? 'HighLevel has taken this write: look at the object in HighLevel.' : `Nothing is shown, and this request changed nothing.${ofServer ? ' Call again with the locationId of the account that holds it.' : ''}`));
  };

  /** A write of raw_request to an object reads it first: HighLevel does not say whose it is. An own account in the path says it; one in the
   *  body does not. A body with an id of another account needs the stored object in any case. */
  const readFirst = async (target, { path, body }, options) => {
    const route = routeOf(path), hasObject = route.split('/').some((part) => /^(?:\d+|(?=.*\d)[\w-]{16,})$/.test(part));
    if (tool.name !== 'raw_request' || !hasObject || !readOf(String(path)) || (holdsId(route, (id) => allowed.has(id)) && !holdsPlace(body, theirs()))) return;
    let before; try { before = await target.call('GET', path, undefined, options); } catch { return; }      // a read that fails proves nothing: HighLevel answers the write
    if (before?.ok) { lookAt(before.json, path, 'GET'); answers.push({ ids: objectIds(path), json: before.json }); }
  };

  const send = async (run, target, method, path, body, options) => {
    const verb = String(method).toUpperCase(), request = { method: verb, path, body: options?.signedUpload === true ? undefined : body };
    const isWrite = verb !== 'GET' && !isRead(verb, String(path));
    if (listOf(state).status !== 'on' && holdsPlace([path, request.body], mayBeOther)) { const list = start(); if (isWrite) await list.ready; }
    if (isWrite) await readFirst(target, request, options);
    const fault = faultOf(request); if (fault) stop(fault);
    if (listOf(state).status !== 'on') requests.push(request);
    const answer = await run();
    if (!answer?.ok) return answer;
    if (isWrite) landed += 1;
    lookAt(answer.json, path, verb, isWrite);
    if (verb === 'GET') answers.push({ ids: objectIds(path), json: answer.json });
    return answer;
  };

  const makeGw = (options = {}, ...rest) => {
    const target = deps.makeGw(options, ...rest), { login } = listOf(state);
    if (login && (target?.uid || target?.companyId) && login !== loginOf(target)) LISTS.set(state, { status: 'not read yet' });   // another login: another list
    if (typeof options?.loc === 'string' && allowed.has(options.loc)) own.add(options.loc);
    if (target === null || typeof target !== 'object') return target;
    return new Proxy(target, { get(_, prop) {
      const v = target[prop];
      if (typeof v !== 'function') return v;
      return ['call', 'callWithMeta', 'stream'].includes(prop) ? (...given) => send(() => v.apply(target, given), target, ...given) : v.bind(target);
    } });
  };

  /** The arguments: a plain value is refused at once. An id inside a larger content (steps, a page, a body) can stand in the stored object
   *  already; then the request decides, and after the call the id must have been seen there. */
  const argumentFault = () => {
    const { locationId, ...others } = args; brought = [];   // locationId: core/location-binding.mjs
    if (holdsPlace(others, theirs())) for (const { at, id } of places(others, theirs())) {
      if (at.length === 1 && !isMap(args[at[0]]) && !(tool.name === 'raw_request' && at[0] === 'body')) return refusal(`the argument ${nameOf(at) || 'of this call'} holds the id of another account`);
      brought.push({ at, id });
    }
    return null;
  };
  return {
    deps: { ...deps, makeGw },
    before() {
      if (!holdsPlace(args, mayBeOther)) return null;
      return start().status === 'on' ? argumentFault() : null;
    },
    async after(result) {
      const list = listOf(state);
      if (!violation && list.status === 'reading' && requests.length) await Promise.race([list.ready, later(Math.max(0, waits.read - (clock() - list.triedAt)))]);
      if (!violation && !landed && list.status === 'on') {
        violation = (brought ? null : argumentFault()) ?? requests.map(faultOf).find(Boolean) ?? null;
        const added = violation ? null : brought.find(({ id }) => !answers.some(({ json }) => holdsPlace(json, (x) => x === id)));
        if (added) violation = refusal(`the argument ${nameOf(added.at)} holds the id of another account, and the stored object does not hold it`);
      }
      if (!violation) return result;
      return landed ? { ...result, ok: false, otherAccount: violation.detail } : violation;
    },
  };
}
