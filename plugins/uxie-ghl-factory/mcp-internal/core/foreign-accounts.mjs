// One login reaches many sub-accounts, and HighLevel does not ask which one is meant: an object of another client opens by its id alone.
// core/location-binding.mjs refuses an account that a call NAMES. This file refuses the rest, for every tool, in one place (registerTools):
//
//   the answer   A record, or a row of a list, says whose it is. When it is not the account of the call, the tool never sees the answer: it
//                shows nothing, and it stops before its write. A list with rows of two accounts is an error, never a shorter list.
//   the list     The server knows the ids of the other accounts of this login. Such an id is refused anywhere in the arguments, and in the
//                path, the query and the body of each request, also on a route that no catalogue knows.
//   raw_request  A write to an object that no answer has shown yet reads it first. When nothing says whose it is, the call has to say it. The same
//                for the objects that its query and the top of its body name.
//
// Only for a server that is bound to accounts. The ids of the others stay in memory: no file, no log and no answer ever holds one.
// Reading the list never holds a read up for more than two seconds. A write waits for it. Without the list the first part and the rules by
// name stay, and auth_status says so.
import { afterSend, agencyAsked, heldBack, namesClient, namesKnown, namesOthers, onlyOurs, sameName, showsAccount, snapshotAddress, taken, withoutOtherIds } from './agency-answers.mjs';
import { safeSnapshots } from './snapshots.mjs';
import { CODES, fail } from './errors.mjs';
import { flatOf } from './raw-form.mjs';
import { accountArguments, valuesAt } from './location-binding.mjs';
import { alsoToHold, readBefore } from './raw-saves.mjs';
import { isAccountList, wirePathname, writeToUser } from './send-class.mjs';
import { onlyChecks } from './write-rules.mjs';

const WAITS = { read: 2_000, write: 15_000, again: 5 * 60_000 }, PAGE = 200, MOST_PAGES = 100;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const later = (ms) => new Promise((done) => { const t = setTimeout(done, ms); t.unref?.(); });

// ---- the ids in a text ----

const RUN = /[A-Za-z0-9]{20,}/g;
/** Only a plain number is surely no account: three of a hundred account ids hold no digit. */
const canBeAccount = (s) => /[A-Za-z]/.test(s);
/** %41 and \u0041 are the letter A, also when it was written twice (%2541). */
const decoded = (text) => { let out = text; for (let i = 0; i < 3 && /%[0-9a-f]{2}|\\u00[0-9a-f]{2}/i.test(out); i += 1) out = out.replace(/%([0-7][0-9a-f])|\\u00([0-7][0-9a-f])/gi, (_, a, b) => String.fromCharCode(parseInt(a ?? b, 16))); return out; };
/** Files stand at …/msgsndr/<account>/… and filesafe.space/<account>/…, and a copied page keeps the address. It opens for everybody and reaches
 *  no account, so an id at this place does not count in arguments and bodies. */
const ADDRESS = /((?:\/msgsndr|\.filesafe\.space)\\?\/)[A-Za-z0-9]{20}(?=\\?\/)/gi;
/** Each piece of 20 letters and digits that passes the test, also inside a longer run. Of the decoded text only: the 22 of %22 is no letter of an id. */
function* idsIn(text, test, address = false) {
  if (text.length < 20) return;
  for (const [run] of (address ? decoded(text) : decoded(text).replace(ADDRESS, '$1')).matchAll(RUN)) for (let i = 0; i + 20 <= run.length; i += 1) { if (test.starts && !test.starts(run, i)) continue; const id = run.slice(i, i + 20); if (test(id)) yield id; }
}
/** The test for a set of ids. starts() looks at three letters first: a picture of some megabytes has a million places where an id could begin. */
const threeAt = (s, i) => ((s.charCodeAt(i) & 63) << 12) | ((s.charCodeAt(i + 1) & 63) << 6) | (s.charCodeAt(i + 2) & 63);
function oneOf(ids) { const begin = new Uint8Array(1 << 18); for (const id of ids) begin[threeAt(id, 0)] = 1; return Object.assign((id) => ids.has(id), { starts: (s, i) => begin[threeAt(s, i)] === 1 }); }
const none = () => false;
const holdsId = (text, test) => !idsIn(text, test).next().done;
/** The same for a path or a query, where an address is no picture of a page but the place that is asked. */
const namesId = (text, test) => !idsIn(text, test, true).next().done;
/** Every place that holds such an id: {at: the names on the way, id}. A key can be one too. */
function* places(value, test, at = []) {
  if (typeof value === 'string') for (const id of new Set(idsIn(value, test))) yield { at, id };
  else if (Array.isArray(value)) for (const item of value) yield* places(item, test, at);
  else if (isMap(value) && !ArrayBuffer.isView(value)) for (const [key, item] of Object.entries(value)) { const inKey = [...new Set(idsIn(key, test))]; for (const id of inKey) yield { at, id }; yield* places(item, test, inKey.length ? at : [...at, key]); }
}
const holdsPlace = (value, test) => (typeof value === 'string' ? holdsId(value, test) : Array.isArray(value) ? value.some((x) => holdsPlace(x, test))
  : isMap(value) && !ArrayBuffer.isView(value) && Object.keys(value).some((key) => holdsId(key, test) || holdsPlace(value[key], test)));
const queryOf = (path) => (String(path).includes('?') ? String(path).slice(String(path).indexOf('?') + 1) : '');
/** The parts of a path as they go over the wire, by the parser that fetch uses. */
const partsOf = (path) => (wirePathname(String(path)) ?? String(path).split(/[?#]/)[0]).replace(/\/+$/, '').split('/');
/** Names an object: a number, a long word with a digit, or 20 letters of both sizes (three of a hundred ids hold no digit). */
const isObjectId = (part) => /^(?:\d+|(?=.*\d)[\w-]{16,})$/.test(part) || /^(?=.*[a-z])(?=.*[A-Z])[A-Za-z]{20}$/.test(part);
const isPlain = (part) => /^[\w-]*$/.test(part);
/** The fields that name an object: id, _id, ids, templateId, contact_ids. Accounts have their own rules, and a user belongs to no account. */
const NAMES_OBJECT = /^(?:_?ids?|\w*(?:Ids?|_ids?))$/, NO_OBJECT = /^(?:locations?|alt|sub_?accounts?|company|companies|agency|agencies|users?|assigned_?(?:to|users?)|followers?|\w+ed_?by)(?:_?ids?)?$/i;
const wordsIn = (v) => (['string', 'number'].includes(typeof v) ? decoded(String(v)).match(/[\w-]+/g) ?? [] : v !== null && typeof v === 'object' ? Object.values(v).flatMap(wordsIn) : []);
/** The ids that a text is, alone or with commas between: 20 letters and digits, 24 hexadecimal ones, or a UUID. They count under any name. */
const exactIds = (v) => (typeof v === 'string' ? decoded(v).split(',').map((s) => s.trim()).filter((s) => /^(?:[a-f0-9]{24}|[a-f0-9]{8}-[a-f0-9-]{27})$/i.test(s) || (/^[A-Za-z0-9]{20}$/.test(s) && /[A-Za-z]/.test(s) && isObjectId(s))) : []);
/** A key that is the name of a field and only has the length of an id: notificationSettings, templateImageEnabled. Words of a lower and then upper first letters,
 *  each of three letters or more (the first of two), perhaps with Id behind them. An id as a key has digits, or does not read like this; one that cannot be told is asked for. */
const IS_WORD = /^[a-z]{2,}(?:[A-Z][a-z]{2,})+(?:Ids?)?$/;
/** {at, id} for each object that a value names: at its top, or with `deep` everywhere. word: it is the name of a field. Such a one is never asked for, and still compared with the other accounts. */
function* objectsNamed(value, deep, at = []) {
  for (const o of [value].flat(Infinity)) {
    if (!isMap(o)) { for (const id of exactIds(o)) yield { at, id }; continue; }
    for (const [key, v] of Object.entries(o)) {
      const here = [...at, key], items = [v].flat(Infinity); for (const id of exactIds(key)) yield { at, id, word: IS_WORD.test(id) };
      if (!NO_OBJECT.test(key)) for (const id of [...(NAMES_OBJECT.test(key) ? wordsIn(v).filter((w) => isObjectId(w) && !/^\d{1,3}$/.test(w)) : []), ...items.flatMap(exactIds)]) yield { at: here, id };
      if (deep) yield* objectsNamed(items.filter(isMap), deep, here);
    }
  }
}
const asJson = (text) => { if (typeof text !== 'string' || !/^\s*[{[]/.test(text)) return text; try { return JSON.parse(text); } catch { return text; } };
/** The query as a list of fields, each pair by itself: a key can stand twice, and ids[], filter[templateId] and filter={"templateId": …} name one too.
 *  Some servers split at ";" also, and a second "?" is no second query for others. */
const fieldsOf = (path) => { const query = queryOf(path); return [query, ...query.split(/[&;?]/)].flatMap((part) => [...new URLSearchParams(part)]).map(([key, v]) => key.split(/[[\].]+/).filter((k) => k && !/^\d+$/.test(k)).reduceRight((inner, k) => ({ [k]: inner }), asJson(v))); };
/** What stands at a place of an object, lists on the way included. */
const standsAt = (object, at) => at.reduce((list, key) => list.flat(Infinity).filter(isMap).map((o) => o[key]), [object]);
const nameOf = (at) => at.filter((k) => /^[A-Za-z_][\w-]{0,39}$/.test(k)).slice(0, 6).join('.');

// ---- whose is it ----

const isId = (v) => typeof v === 'string' && /^[A-Za-z0-9]{20}$/.test(v);
const hasId = (o) => [o.id, o._id].some((id) => ['string', 'number'].includes(typeof id) && id !== '');
/** The accounts that a record names itself. altId is one unless a word says that it is something else. A list or {id} around it changes nothing. */
const accountsOf = (o) => [o.locationId, o.location_id, ...[['altId', 'altType'], ['alt_id', 'alt_type']].map(([id, type]) => (typeof o[type] === 'string' && o[type] && !/^location$/i.test(o[type]) ? null : o[id]))]
  .flat().flatMap((v) => (isMap(v) ? [v.id, v._id] : [v])).filter((id) => isId(id) && canBeAccount(id));
/** The answer, and what its "data" envelopes hold: {data: {post: {…}}}. */
const layersOf = (json) => { const layers = []; for (let v = Array.isArray(json) ? { rows: json } : json; isMap(v); v = v.data) layers.push(v); return layers; };
/** The maps that stand in an answer, and the rows of its lists: at the top, or one envelope deeper. */
const partsIn = (top) => Object.entries(top).filter(([key, part]) => key !== 'data' || !isMap(part)).map(([, part]) => part);
const mapsIn = (json) => layersOf(json).flatMap((top) => [top, ...partsIn(top).filter(isMap)]);
/** A row of a list, or the rows of a group: HighLevel lists the actions of a bot by their type ({type, actions: […]}). A row with an id or an account of
 *  its own is no group but an object, and what its lists hold are its parts. */
const rowsOf = (row) => (hasId(row) || accountsOf(row).length ? [row] : [row, ...Object.values(row).filter(Array.isArray).flat().filter(isMap)]);
const rowsIn = (json) => layersOf(json).flatMap(partsIn).flatMap((part) => (Array.isArray(part) ? part.filter(isMap).flatMap(rowsOf) : isMap(part) ? Object.values(part).filter(Array.isArray).flat() : [])).filter(isMap);
const recordsIn = (json) => [...mapsIn(json), ...rowsIn(json)];
/** The records of an answer that speak for themselves. Each row does. A map does not when the object around it names its account itself: a copied object can
 *  keep an old id of the account that it was made in, also beside its own id. */
const speakersIn = (json) => { const quiet = new Set(layersOf(json).filter((top) => hasId(top) && accountsOf(top).length).flatMap(partsIn)); return recordsIn(json).filter((o) => !quiet.has(o)); };
/** The accounts that an answer shows. */
export const ownersIn = (json) => speakersIn(json).flatMap(accountsOf);
/** The accounts that prove whose the object is that was asked for. When the top is that object, only what it says itself. */
export const provenBy = (json) => { const layers = layersOf(json), i = layers.findIndex(hasId); return i < 0 ? ownersIn(json) : layers.slice(0, i + 1).flatMap(accountsOf); };
/** The accounts that the record of ONE object names itself, each once. [] when the answer holds no such record: what stands inside it is no word about the object. */
export const accountsOfRecord = (json) => { const layers = layersOf(json), i = layers.findIndex(hasId); return i < 0 ? [] : [...new Set(layers.slice(0, i + 1).flatMap(accountsOf))]; };
/** Two answers hold rows of several accounts on purpose (of 394 routes in our captures): the snapshots of an agency, where the account is the
 *  one that the snapshot was made from, and the notifications of a user. The snapshot tools have a limit of their own, raw_request shows no snapshot of another
 *  account, and of the notifications only those of our accounts are shown (agency-answers.mjs). */
const MANY_ACCOUNTS = /^\/(?:snapshots(?:-appengine)?|notifications\/users)(?:\/|\?|$)/i, NOTIFICATIONS = /^\/notifications\//i;
/** An answer about a page or a funnel often names no account. Its record does, and is read once before. Which word of a request holds the id: {word} is its name in
 *  the route of the catalogue, or the route says {id} behind a word like `behind`; in the query it is one of `query`, on the routes `on`. A route that the catalogue
 *  does not know: each id behind such a word. within: where such a word is ours; the page of /ad-publishing is one of Facebook.
 *  itself: the read of the record. rows: lists whose rows say whose they are. alone: only what the record says itself counts (a step can keep the id of the account
 *  that the funnel was copied from), and it has to say it. */
const OWNER_FIRST = [
  { alone: true, within: /^\/(?:funnels|stats)\//i, word: /^funnelId$/i, behind: /^(?!.*page).*(?:funnel|webinar)/i, on: /^\/(?:funnels|stats)(?:\/|$)/i, query: ['funnelId', 'funnel', 'webinarId'], itself: /^\/funnels\/funnel\/fetch\//i, rows: /^\/funnels\/(?:lookup|page)\/list$/i,
    record: (id, account) => `/funnels/funnel/fetch/${encodeURIComponent(id)}${account ? `?locationId=${encodeURIComponent(account)}` : ''}` },
  { within: /^\/(?:funnels|funnel-ai[\w-]*|preview)\//i, word: /^pageId$/i, behind: /^(?:pages?|page-data|page-domain|funnel-page|preview)$/i, on: /^\/funnels\/builder\/(?:page\/data|get-versions)$/i, query: ['pageId'], itself: /^\/funnels\/page\/[^/]+$/i, record: (id) => `/funnels/page/${encodeURIComponent(id)}` },
];
/** A POST that reads is judged by its answer: lookAt stops a foreign row. In these answers every row names its account (recorded), so nothing in the body is asked for. */
const SAYS_ITSELF = /^\/(?:opportunities\/search|objects\/[^/]+\/records\/search)$/i;
/** Every other such answer can be silent: numbers, logs. Then these words of the body and the query are objects of ours, and a read says whose they are. Only these: a cursor
 *  (searchAfter), an id of another system (appIds, analyticsContext) and a user, who belongs to no account, are never asked for.
 *  reads: its record, or the routes that can hold it, asked until one knows it. ofList: the read is a list of this account, whose rows are its own when they name nobody.
 *  list: what a refusal names; it opens the same call. The id of a bot shows by its form which kind it is; an older agent of the Agent Studio has the form of a Managed Agent. */
const SWEEP = 'list_account_entities shows the bots, workflows and more of this account in one call';
const recordOfBot = (id, account) => (id.includes('-') ? { rail: 'ai', reads: ['super-agent/agents', 'agents'].map((kind) => `/agent-studio/${kind}/${id}?locationId=${account}`), list: 'get_ai_configuration_bundle shows the Managed Agents of this account (list_account_entities does not)' }
  : { rail: 'ai', reads: [id.length === 24 ? `/voice-ai/agents/${id}?locationId=${account}` : `/ai-employees/employees/${id}`], list: SWEEP });
const inList = (path, what) => (_, account) => ({ rail: 'jwt', ofList: true, reads: [path.replace('{loc}', account)], list: `raw_request GET ${path.replace('{loc}', '<this account>')} shows the ${what} of this account` });
/** Also a form that no other id has (pool_…). */
const anyId = (v) => [...new Set([...exactIds(v), ...wordsIn(v).filter((w) => isObjectId(w) && !/^\d{1,3}$/.test(w))])];
const ASKED = [[/^(?:agent|employee|bot)Ids?$/i, recordOfBot], [/^workflowIds?$/i, (id, account) => ({ rail: 'jwt', reads: [`/workflow/${account}/${id}`], list: SWEEP })],
  [/^contactIds?$/i, (id) => ({ rail: 'jwt', reads: [`/contacts/${id}`], list: 'raw_request POST /contacts/search {locationId, page, pageLimit, query} shows the contacts of this account (list_account_entities does not)' })],
  [/^(?:numberPoolIds?|selectedPool)$/i, inList('/phone-system/number-pools?locationId={loc}', 'number pools'), anyId], [/^dispositions?(?:Ids?)?$/i, inList('/phone-system/call-dispositions?locationId={loc}&page=1&limit=50', 'call outcomes'), anyId]];
/** One request looks up so many objects at most; an older agent takes two reads. */
const MOST_ASKED = 25;
const camel = (word) => word.replace(/[_\s-]+(\w)/g, (_, c) => c.toUpperCase());
/** A filter says in its field what its value is: {field: "pipeline_id", value: "…"} reads as {pipelineId: "…"}. */
const inWords = (v) => {
  if (Array.isArray(v)) return v.map(inWords); if (!isMap(v)) return v;
  const word = ['field', 'key'].map((k) => v[k]).find((x) => typeof x === 'string'), out = {};
  for (const [key, x] of Object.entries(v)) out[word && /^values?$/.test(key) ? camel(word) : key] = inWords(x);
  return out;
};
/** {at, id, rail, reads, …} for each object of ASKED that a body names. */
function* askedIn(value, account, at = []) {
  for (const o of [value].flat(Infinity).filter(isMap)) for (const [key, v] of Object.entries(o)) {
    const [, record, idsOf = exactIds] = ASKED.find(([word]) => word.test(camel(key))) ?? [];
    if (record) for (const id of [v].flat(Infinity).flatMap(idsOf)) yield { at: [...at, key], id, ...record(id, account) };
    yield* askedIn(v, account, [...at, key]);
  }
}
/** Here the rows ARE the accounts of the login. */
const LIST_OF_ACCOUNTS = /^\/locations\/search(?:\/|$)/i;

// ---- the list of the other accounts ----

/** The ids of all sub-accounts that this login reaches. One request for each 200. A login that may not ask for the list (401, 403) reads its own user. */
export async function readAccounts(gw) {
  const ids = new Set(), names = new Map(); let total = null, refused = null;
  for (let page = 0; gw.companyId && page < MOST_PAGES; page += 1) {
    let r; try { r = await gw.call('GET', `/locations/search?${new URLSearchParams({ companyId: gw.companyId, limit: String(PAGE), skip: String(ids.size) })}`); } catch (error) { if (!ids.size) throw error; }
    if (!r?.ok) { refused = r?.status ?? 'no answer'; break; }
    const rows = r.json?.locations; if (!Array.isArray(rows)) break;
    const before = ids.size; for (const row of rows) { const id = row?._id ?? row?.id; if (isId(id)) { ids.add(id); if (typeof row.name === 'string' && row.name.trim()) names.set(id, sameName(row.name)); } }
    total = Number.isFinite(r.json?.hit?.[0]?.count) ? r.json.hit[0].count : total;
    if (ids.size === before || (total === null ? rows.length < PAGE : ids.size >= total)) break;
  }
  if (refused !== null && ids.size) return { ids, names, complete: false };      // what the first pages said stays true
  if (refused !== null && ![401, 403].includes(refused)) throw new Error(`the list answered HTTP ${refused}`);
  if (!ids.size && gw.uid) {
    const r = await gw.call('GET', `/users/${encodeURIComponent(gw.uid)}`), user = r?.json?.user ?? r?.json;
    if (!r?.ok) throw new Error(`the list answered HTTP ${refused ?? 'nothing'}, and the user of this login HTTP ${r?.status ?? 'nothing'}`);
    for (const id of [...(user?.roles?.locationIds ?? []), ...Object.keys(isMap(user?.locations) ? user.locations : {})]) if (isId(id)) ids.add(id);
  }
  if (!ids.size) throw new Error('no answer names the accounts of this login');
  return { ids, names, complete: total === null || ids.size >= total };
}

const LISTS = new WeakMap();   // the state of a server → its list
const listOf = (state) => { if (!LISTS.has(state)) LISTS.set(state, { status: 'not read yet' }); return LISTS.get(state); };
const loginOf = (gw) => `${gw?.uid ?? ''} ${gw?.companyId ?? ''}`;
/** Starts to read the list, once for a login. A failed read is tried again after some minutes. */
function startList({ state, makeGw, loc, clock, waits }) {
  const list = listOf(state), wait = clock() - list.triedAt < waits.again; let gw;
  if (list.status === 'reading' || (list.status === 'off' && wait)) return list;
  try { gw = makeGw({ loc, rail: 'jwt', state }); } catch { return list; }   // no login: the tool itself says it
  const login = loginOf(gw); if (list.status === 'on' && list.login === login && (list.complete || wait)) return list;
  Object.assign(list, { status: 'reading', login, triedAt: clock(), others: null, ourNames: null, otherNames: null, why: null });
  list.ready = Promise.race([readAccounts(gw), later(waits.write).then(() => { throw new Error('no answer in time'); })])
    .then(({ ids, names, complete }) => { list.ourNames = [...state.allowedLocations].every((id) => names.has(id)) ? new Set([...state.allowedLocations].map((id) => names.get(id))) : null; list.others = new Set([...ids].filter((id) => !state.allowedLocations.has(id))); list.isOther = oneOf(list.others); const our = new Set([...state.allowedLocations].map((id) => names.get(id))); list.otherNames = new Set([...names].filter(([id, name]) => !state.allowedLocations.has(id) && !our.has(name)).map(([, name]) => name)); list.named = names.size > 0; list.status = 'on'; list.complete = complete; })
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

// ---- the objects that this server has seen ----

const SEEN = new WeakMap(), PARTS = new WeakMap(), MOST_SEEN = 50_000;   // the state of a server → {id of an object → its account}, and {id of a part → {account, kind}}
const of = (maps, state) => { if (!maps.has(state)) maps.set(state, new Map()); return maps.get(state); }, seenBy = (state) => of(SEEN, state), partsBy = (state) => of(PARTS, state);
const keep = (seen, id, account) => { seen.delete(id); seen.set(id, account); }, trim = (seen) => { for (const id of seen.keys()) { if (seen.size <= MOST_SEEN) break; seen.delete(id); } };
/** The ids of a row that does not say whose it is. Not when it names something else (the agency, an id for which `other` holds), and not an id that the
 *  request held. */
const quietIds = (o, sent, other) => (accountsOf(o).length || Object.entries(o).some(([key, v]) => /^alt_?type$/i.test(key) && typeof v === 'string' && v && !/^location$/i.test(v)) || holdsPlace(o, other) ? []
  : [o.id, o._id].filter((x) => ['string', 'number'].includes(typeof x)).map(String).filter((id) => isObjectId(id) && !/^\d{1,3}$/.test(id) && !sent.includes(id)));
const plain = (word) => String(word ?? '').toLowerCase().replace(/[^a-z]/g, ''), kindOf = (list) => plain(list).replace(/s$/, '');
/** The name under which each record of an answer stands: {template: {…}}, {templates: [{…}]}. */
const namesIn = (json) => new Map(layersOf(json).flatMap(Object.entries).flatMap(([key, part]) => (Array.isArray(part) ? part.filter(isMap).map((o) => [o, key]) : isMap(part) ? [[part, key], ...Object.entries(part).filter(([, v]) => Array.isArray(v)).flatMap(([k, rows]) => rows.filter(isMap).map((o) => [o, k]))] : [])));
/** The ids of a record. Some have no id and no _id, and say it with their own name: {template: {templateId, locationId, …}} of the messages that ask for a review. Only the
 *  name under which the record stands counts: a folderId beside it names something else. */
const idsOfRecord = (o, name) => (hasId(o) ? [o.id, o._id] : Object.entries(o).filter(([key, v]) => kindOf(name).length > 2 && plain(key) === `${kindOf(name)}id` && isObjectId(String(v)) && !/^\d{1,3}$/.test(String(v))).map(([, v]) => v));
/** Keeps the ids of the records and rows that name their account themselves. `sent`: the text of the request, for a POST: an answer that only repeats
 *  an id proves nothing. The rows of a list inside such a record are parts of it: a row of "stages" is known as a stage (pipelineStageId), and as
 *  nothing else, because an object can hold ids that somebody wrote into it. */
function remember(state, json, sent = '', other = none) {
  const seen = seenBy(state), names = namesIn(json);
  for (const o of speakersIn(json)) {
    const [account, second] = new Set(accountsOf(o)); if (!account || second) continue;
    for (const id of idsOfRecord(o, names.get(o))) if (['string', 'number'].includes(typeof id) && !sent.includes(String(id))) keep(seen, String(id), account);
    keepParts(state, o, account, sent, other);
  }
  trim(seen);
}
function keepParts(state, o, account, sent, other) {
  const parts = partsBy(state);
  for (const [list, rows] of Object.entries(o)) if (Array.isArray(rows) && kindOf(list).length > 2) for (const row of rows.filter(isMap)) for (const id of quietIds(row, sent, other)) { const known = parts.get(id); keep(parts, id, known && known.account !== account ? {} : { account, kind: kindOf(list) }); }
  trim(parts);
}
/** Does anything in this answer, at any depth, name an account for which `isOurs` does not hold? */
const namesOther = (v, isOurs) => (Array.isArray(v) ? v.some((x) => namesOther(x, isOurs)) : isMap(v) && (!accountsOf(v).every(isOurs) || Object.values(v).some((x) => namesOther(x, isOurs))));
/** What a create of our own made for this account is of this account, also when the answer does not say it (bl-1611: a new course answers {id, title}, and its
 *  first chapter was refused). That is the record at the top, or the part that the route itself names: {group: {…}} of /calendars/groups. Not another part
 *  beside it, such as the user or a template, and not when the answer names another account anywhere. When that part has no id of its own it can be a wrapper
 *  around the record: {setup: {floorPlan: {…}, tables: […]}} of /restaurants/floor/plans/quick-setup. Then the same rule holds once more inside it, and its lists are parts. */
const madeIn = (json, path) => {
  const route = plain(partsOf(path).filter((part) => !isObjectId(part)).join('')), names = (key) => key !== 'data' && kindOf(key).length > 2 && route.includes(kindOf(key));
  const named = (o) => Object.entries(o).filter(([key, part]) => isMap(part) && names(key)).map(([, part]) => part);
  return layersOf(json).flatMap((top) => [top, ...named(top).flatMap((part) => (hasId(part) || !named(part).some(hasId) ? [part] : [part, ...named(part).filter(hasId)]))]);
};
/** The creates whose answer may be read with other eyes: HighLevel's app names the agency in each of them, and the answer names what was made by its id. Beside `id` and `_id` only the words in the row are free. An allow list: an address that is not here, and every
 *  other word (templateId, userId, altId, …), stays strict. None of them makes an account or an agency. */
const CREATES = [[/^\/content\/posts$/, ['postId']], [/^\/content\/images$/, ['imageId']], [/^\/agent-logs\/metrics-layouts$/, ['layoutId']]];
/** Four searches that the endpoint list calls a write. They only read, so a held-back answer must not say that something was written. */
const SEARCHES = /^\/(?:contacts\/search\/(?:2|ids(?:\/es)?)|conversations\/search\/v2)$/;
const createAt = (verb, path) => (verb === 'POST' ? CREATES.find(([re]) => re.test(partsOf(path).map(decoded).join('/'))) : undefined);
/** The records that such a create has made: the one at the top of the answer, or the part that the route names, and only when it names no account that is not ours. */
const recordsMade = (json, path, allowed) => madeIn(json, String(path)).filter((o) => accountsOf(o).every((id) => allowed.has(id)));
/** The answer of such a create without the ids of what it made. Every row of a list, every other part and everything deeper down stays. So the strict look at an answer about the agency does not take the new object for an account of somebody else,
 *  when the login cannot read the list of the accounts. What is known as another account stays too. */
const withoutMade = (json, path, words, allowed, known) => { const made = new Set(recordsMade(json, path, allowed)); return withoutIds(json, known, (v) => (made.has(v) ? ['id', '_id', ...words] : [])); };
/** An answer without the fields that free(record) names. An id that is known as another account stays. */
const withoutIds = (json, known, free) => {
  const copy = (v) => { if (Array.isArray(v)) return v.map(copy); if (!isMap(v)) return v; const words = free(v); return Object.fromEntries(Object.entries(v).filter(([key, x]) => !(words.includes(key) && typeof x === 'string' && !holdsId(x, known))).map(([key, x]) => [key, copy(x)])); };
  return copy(json);
};
/** A field for an account, a client or an agency, in any spelling. */
const FOR_ACCOUNT = /location|account|client|compan|agenc|tenant|organi[sz]ation|business|workspace|^alt_?id/i;
/** Does a record say anything of somebody else: a field for an account with an id that is not ours, at any depth? */
const saysAccount = (v, isOurs, key = '') => (Array.isArray(v) ? v.some((x) => saysAccount(x, isOurs, key)) : isMap(v) ? Object.entries(v).some(([k, x]) => saysAccount(x, isOurs, k)) : typeof v === 'string' && /ids?$/i.test(key) && FOR_ACCOUNT.test(key) && v !== '' && !isOurs(v));
/** A record that names our account in its own field for one (accountsOf), and no other account or agency beside it, is ours: so its own id is none of somebody else. Only `id` and `_id`. A list around it, a part inside it and every other word say nothing about it. */
const withoutOurs = (json, allowed, companyId, known) => withoutIds(json, known, (v) => (accountsOf(v).length && accountsOf(v).every((id) => allowed.has(id)) && !Object.entries(v).some(([key, x]) => !isMap(x) && !(Array.isArray(x) && x.some(isMap)) && saysAccount(x, (id) => allowed.has(id) || id === companyId, key)) ? ['id', '_id'] : []));
function rememberMade(state, json, path, account, sent, other) {
  if (namesOther(json, (id) => id === account)) return;
  const seen = seenBy(state);
  const made = madeIn(json, path), idsOf = (o) => (!accountsOf(o).length ? quietIds(o, sent, other) : holdsPlace(o, other) ? [] : quietIds({ id: o.id, _id: o._id }, sent, other));      // it may name our account itself: every name in the answer is that one
  for (const o of made) {
    const ids = idsOf(o); for (const id of ids) if (!seen.has(id)) keep(seen, id, account);
    if (ids.length || (!hasId(o) && Object.values(o).some((part) => isMap(part) && hasId(part) && made.includes(part) && idsOf(part).length))) keepParts(state, o, account, sent, other);
  }
  trim(seen);
}
/** The rows of a list that was asked for one account, or for an object of it, belong to it, also when they do not say it: HighLevel answers with its
 *  objects only. */
function rememberRows(state, json, account, sent, other) {
  const seen = seenBy(state);
  for (const o of rowsIn(json)) for (const id of quietIds(o, sent, other)) if (!seen.has(id)) keep(seen, id, account);
  trim(seen);
}

// ---- one call of a tool ----

const HOW = 'This server is bound to the account of this folder. For another client, open the folder of that client, or bind this folder to it on purpose with /uxie-ghl-factory:internal-connect (bind mode).';
const refusal = (detail, more = 'Nothing was sent.') => fail(CODES.LOCATION_FORBIDDEN, detail, `${more} ${HOW}`);
const thrown = (failure) => Object.assign(new Error(failure.detail), { code: failure.code, detail: failure.detail, remediation: failure.remediation });

/**
 * The guard for one call, or null when the server is not bound or the tool names no account.
 * isRead(method, path): a POST that only reads. rowOf(method, path): the path of the catalogue ("/calendars/{id}"), or null. asksBy(method, path): the
 * words of the query that the catalogue knows for this route.
 * isCheck(method, path): a request that only judges its body and stores nothing. A tool can say that it copies: call(method, path, body, {copyOf: [the
 * objects as it has read them]}), and what an object of another account means for its answer: {ifForeign: {detail, remediation}}. raw_request has no such word.
 * → { deps: for the tool, before(): a refusal or null, after(result): the answer or a refusal }
 */
export function guardCall({ tool, args, deps, isRead = () => false, isCheck = onlyChecks, rowOf = () => null, asksBy = () => [], clock = Date.now, waits = WAITS }) {
  const { state } = deps, allowed = state?.allowedLocations;
  if (!allowed || !accountArguments(tool).length) return null;
  const named = accountArguments(tool).flatMap((at) => valuesAt(args, at)).filter((v) => typeof v === 'string' && allowed.has(v));
  const requests = [], answers = [];   // of this call; looked at only when an id of another account turns up
  let violation = null, landed = 0, brought = null;
  const own = new Set(named);
  const mine = () => (own.size ? own : allowed);
  const theirs = () => listOf(state).isOther ?? none;
  const mayBeOther = (id) => canBeAccount(id) && !allowed.has(id);
  const checks = (method, path) => isCheck(method, partsOf(path).join('/'));      // the path as it goes over the wire
  const start = () => startList({ state, makeGw: deps.makeGw, loc: named[0], clock, waits });
  const stop = (failure) => { violation ??= failure; throw thrown(failure); };

  /** The parts of a path, and the places of those that name an object, or that nobody can judge (%C3%A9, a.b). The catalogue knows the fixed words
   *  of a route, also a number (/contacts/search/2). */
  const objectsOf = (method, path) => {
    const wire = partsOf(path), parts = wire.map(decoded), known = String(rowOf(method, path) ?? '').split('?')[0].replace(/\/+$/, '').split('/'), row = known.length === parts.length ? known : null;
    return { wire, parts, row, at: parts.flatMap((part, i) => (!allowed.has(part) && (row ? row[i].startsWith('{') && (isObjectId(part) || !/^[A-Za-z_-]*$/.test(part)) : isObjectId(part) || !isPlain(part)) ? [i] : [])) };
  };

  /** The object that a write changes: the last one of its path. Or the account itself (/locations/<id>). A POST that goes on behind it makes something new,
   *  or only checks the object. */
  const targetOf = ({ method, path }) => {
    const { parts, at } = objectsOf(method, path), i = at.at(-1), last = parts.length - 1;
    return (i === undefined ? !allowed.has(parts[last]) || method === 'POST' : method === 'POST' && i < last && !checks(method, path)) ? null : parts[i ?? last];
  };
  /** What this call has read of that object: the record with its id, and the answer of a GET that asked for it. */
  const readsOf = (target) => answers.flatMap(({ path, json }) => {
    const query = decoded(queryOf(path)), asked = targetOf({ method: 'GET', path }) === target || query.split('&').some((pair) => pair.split('=')[1] === target), found = [];
    const visit = (v) => { if (Array.isArray(v)) v.forEach(visit); else if (isMap(v)) { if ([v.id, v._id].some((id) => String(id) === target)) found.push(v); Object.values(v).forEach(visit); } }; visit(json);
    if (asked) for (const top of layersOf(json)) { found.push(top); if (hasId(top)) break; found.push(...Object.values(top).filter(isMap)); }      // the top is the object: only its own places count
    return found;
  });
  /** Did this id stand at the same place of the same object when this call read it? Then it is stored there already, and no save brings it. The
   *  body may hold the object in an envelope ({pageData: …}). An id at the top of a body says whose the object is or shall be: never through an envelope. */
  const storedIn = ({ at, id }, reads) => reads.some((object) => [...places(object, (x) => x === id)].some((p) => { const there = p.at.join('.'); return there === at.join('.') || (at.length > 2 && there === at.slice(1).join('.')); }));
  /** The compiled styles of a page are one long text that each save makes anew from the styles of its parts. So an id in it is compared with the styles
   *  of the stored page, wherever they stand. Not the own CSS of the page (general.general.pageStyles): somebody writes that. */
  const fromStyles = ({ at, id }, reads) => at.length <= 2 && at.at(-1) === 'pageStyles' && reads.some((object) => [...places(object, (x) => x === id)].some((p) => p.at.some((key) => /(?:styles?|css)$/i.test(key))));
  /** The same id at the same place inside anything that this call has read. Enough for a check: it stores nothing, and the write that comes after it has
   *  to pass by itself. The first word is the envelope of the check ({templates: …, newTriggers: …}), so an id at the top does not count. */
  const readInCall = ({ at, id }) => at.length > 1 && answers.some(({ json }) => [...places(json, (x) => x === id)].some((p) => p.at.slice(1 - at.length).join('.') === at.slice(1).join('.')));
  /** What is wrong with a request, as a refusal, or null: first the address, then the body, which may need a read of the object before. */
  const addressFault = ({ method, path }) => {
    const route = String(path).split('?')[0], query = queryOf(path);
    if (namesId(route, theirs())) return refusal(`the path of this ${method} request holds the id of another account`);
    for (const pair of query.split('&')) if (namesId(pair, theirs())) return refusal(`"${nameOf([decoded(pair.split('=')[0])]) || 'a value'}" in the query of this ${method} request holds the id of another account`);
    return null;
  };
  const faultOf = ({ method, path, body, copyOf = [] }) => {
    const fault = addressFault({ method, path }); if (fault || !holdsPlace(body, theirs())) return fault;
    const target = targetOf({ method, path }), reads = target ? readsOf(target) : [], fine = new Set(), check = tool.name !== 'raw_request' && checks(method, path);
    const copied = (x) => (storedIn(x, copyOf.filter(isMap)) || (x.at.length > 1 && storedIn({ ...x, at: x.at.slice(1) }, copyOf.filter(isMap)))) && answers.some(({ json }) => holdsPlace(json, (id) => id === x.id));
    for (const { at, id } of places(body, theirs())) {
      const place = `${id} ${at.join('.')}`; if (fine.has(place)) continue;
      if (storedIn({ at, id }, reads) || fromStyles({ at, id }, reads) || (check && readInCall({ at, id })) || copied({ at, id })) fine.add(place); else return refusal(`the body of this ${method} request holds the id of another account${nameOf(at) ? ` (${nameOf(at)})` : ''}, and the stored object did not hold it`);
    }
    return null;
  };

  /** Did an earlier answer show this object as one of another account? */
  const isTheirs = (id) => { const seen = seenBy(state); return seen.has(id) && !mine().has(seen.get(id)); };
  const ofServer = (id) => (allowed.has(seenBy(state).get(id)) ? ' Call again with the locationId of the account that holds it.' : '');
  /** `get`: the start of the path that ends with this object. The object can have moved since then, and only its own GET says so. */
  const isOf = (id, what, get = '') => {
    const row = get && rowOf('GET', get);
    return refusal(`${what} names an object of another account${ofServer(id) ? ' than the one that the call names' : ''}, as an earlier answer said`,
      `Nothing was sent.${ofServer(id)} If the object has moved to this account, read it by itself first (${row ? `GET ${String(row).split('?')[0]}` : 'its own GET, with its id at the end of the path'}): when that answer names this account, the same call goes through.`);
  };
  /** A read that names such an object in its path, its query or (a POST that reads) its body: the notes of a contact, the actions of a bot. The rows of such a list often do not say
   *  whose they are, so it is refused before it is sent. Not the GET of the object itself: see movedHere(). */
  const readsTheirs = ({ method, path, body }) => {
    if (MANY_ACCOUNTS.test(String(path))) return null;
    const { wire, parts, at } = objectsOf(method, path), i = at.find((x) => !NO_OBJECT.test(parts[x - 1]) && isTheirs(parts[x])); if (i !== undefined && !(method === 'GET' && i === parts.length - 1)) return isOf(parts[i], `the path of this ${method} request`, wire.slice(0, i + 1).join('/'));
    const named = [...objectsNamed(fieldsOf(path), true), ...(method === 'GET' ? [] : objectsNamed(inWords(asJson(body)), true))].find(({ id }) => isTheirs(id)); return named ? isOf(named.id, `"${nameOf(named.at) || 'a value'}" in the ${method === 'GET' ? 'query' : 'query or the body'} of this ${method} request`) : null;
  };

  /** The GET of an object that an earlier answer showed as one of another account. Its answer decides: when the object names our account now, the old mark
   *  is forgotten. When it does not say whose it is, nothing is shown. */
  const movedHere = ({ method, path }, json) => {
    const { parts, at } = objectsOf(method, path), id = parts[at.at(-1)]; if (method !== 'GET' || MANY_ACCOUNTS.test(String(path)) || at.at(-1) !== parts.length - 1 || NO_OBJECT.test(parts.at(-2)) || !isTheirs(id)) return;
    const itself = speakersIn(json).filter((o) => [o.id, o._id].some((x) => String(x) === id)), said = itself.length ? itself.map(accountsOf) : [provenBy(json)];
    if (said.every((accounts) => accounts.length && accounts.every((x) => mine().has(x)))) seenBy(state).delete(id);
    else stop(refusal('this object belongs to another account, as an earlier answer said, and its own GET does not say whose it is now', `Nothing is shown, and this request changed nothing.${ofServer(id)} If the object has moved to this account, ask for a list of this account whose rows name the account: when the object is in it, the same call goes through.`));
  };

  /** Stops the tool when the answer belongs to another account. words: {detail, remediation} of a tool that knows what this object is for: another
   *  folder is no way out for a part that OUR object names. */
  /**
   * The id of what a create of CREATES has made, or undefined: then the refusal says to look for it in HighLevel. Only when the answer says it surely: one record, that the request does not name, and that says nothing of an account or a client beside ours.
   * Without the whole list of the accounts an id with the form of an account is said only when the record or the request names our account.
   */
  const madeBy = (verb, { path, body }, json, companyId) => {
    if (!createAt(verb, path)) return undefined;
    const list = listOf(state), whole = list.status === 'on' && list.complete, sent = decoded(`${path} ${JSON.stringify(body) ?? ''}`), names = list.otherNames ?? new Set(), known = (text) => holdsId(text, theirs()), isOurs = (id) => allowed.has(id) || id === companyId;
    const made = recordsMade(json, path, allowed).filter(hasId), [o] = made, id = String(o?.id ?? o?._id); if (made.length !== 1 || !isObjectId(id) || sent.includes(id) || isOurs(id) || known(id)) return undefined;
    const { id: _, _id: __, ...all } = o, rest = Object.fromEntries(Object.entries(all).filter(([, x]) => !Array.isArray(x)));      // a list beside it is no part of the record
    if (saysAccount(rest, isOurs) || namesClient(rest, allowed, known) || namesKnown(rest, known, names)) return undefined;
    return whole || !/^[A-Za-z0-9]{20}$/.test(id) || [...allowed].some((ours) => sent.includes(ours)) || accountsOf(o).length ? id : undefined;
  };
  const lookAt = (json, path, verb, wrote = null, words = null) => {
    if (MANY_ACCOUNTS.test(String(path))) return;
    const owners = ownersIn(json), foreign = owners.filter((id) => !mine().has(id));
    const rows = layersOf(json).flatMap((top) => [top, ...Object.values(top)]).flat().filter(isMap).map((row) => row._id ?? row.id).filter(isId);
    const listed = rows.some((id) => theirs()(id) || (LIST_OF_ACCOUNTS.test(partsOf(path).map(decoded).join('/').replace(/\/{2,}/g, '/')) && !allowed.has(id)));
    if (!foreign.length && !listed) return;
    const ofServer = !listed && foreign.every((id) => allowed.has(id));
    if (!wrote) remember(state, json, '', theirs());      // whose these objects are is known now, for the next call
    if (words && !wrote) stop(fail(CODES.LOCATION_FORBIDDEN, words.detail, words.remediation));
    stop(afterSend(wrote, listed || foreign.length < owners.length ? `the answer to this ${verb} request holds rows of another account` : `this object belongs to another account${ofServer ? ' than the one that the call names' : ''}`,
      `Nothing is shown, and this request changed nothing.${ofServer ? ' Call again with the locationId of the account that holds it.' : ''}`, HOW));
  };

  /**
   * A write of raw_request to an object that no answer has shown as ours: HighLevel does not say whose it is. So the guard asks: the GET of the same
   * path, then the GET of each object in it. A foreign owner ends the call, and a read proves only the object that it asked for. An own account in
   * the path is enough only when the exact path answered with the object and named nobody, and only for that object. The objects that the query and the top of the body name
   * are not read: they are known from an answer, or stand at the same place of the stored object already. For the rest the caller has to say it:
   * then this gives the refusal that asks for it. The word counts for the one call and is never remembered.
   */
  const readFirst = async (target, { method, path, body }, options) => {
    if (tool.name !== 'raw_request') return null;
    const seen = seenBy(state), { wire, parts, at } = objectsOf(method, path), object = targetOf({ method, path }), query = queryOf(path), fields = fieldsOf(path), content = asJson(body);
    const known = (id) => seen.has(id) || allowed.has(id) || at.some((i) => parts[i] === id);
    const inPath = at.find((i) => isTheirs(parts[i])); if (inPath !== undefined) return isOf(parts[inPath], `the path of this ${method} request`, wire.slice(0, inPath + 1).join('/'));
    const open = new Set(at.filter((i) => !seen.has(parts[i]) && !(i > at[0] && /^\d{1,3}$/.test(parts[i])))), said = new Map(), last = at.at(-1);      // a small number behind an object is a place in it
    const named = (deep) => [...objectsNamed(fields, true), ...objectsNamed(content, deep)];
    const stored = ({ at: place, id }) => object && readsOf(object).some((o) => (place.length ? [place, ...(place.length > 2 ? [place.slice(1)] : [])].some((p) => wordsIn(standsAt(o, p)).includes(id)) : Object.hasOwn(o, id)));
    const isPart = ({ at: place, id }) => { const part = partsBy(state).get(id); return part?.kind && mine().has(part.account) && plain(place.at(-1)).includes(part.kind); };
    const unknown = () => named(false).filter((x) => !x.word && !known(x.id) && !isPart(x) && !stored(x)), alien = () => named(true).find((x) => isTheirs(x.id) && !stored(x));
    const exact = wire.join('/'), gets = [...new Set([exact, ...at.map((i) => wire.slice(0, i + 1).join('/')).reverse()])].filter((p) => (object || at.length) && rowOf('GET', p));
    let shown = false;      // the object that the write changes, with its owner
    for (const get of gets) {
      const i = at.findLast((x) => x < get.split('/').length); if (said.get(i)?.how === 'foreign' || !(open.has(i) || (i === last && !shown && object && (holdsPlace(body, theirs()) || unknown().length || alien())))) continue;
      const asked = query ? `${get}?${query}` : get, note = (how) => said.set(i, { get, how }); let answer; if (!said.has(i)) note('failed'); try { answer = await target.call('GET', asked, undefined, options); } catch { continue; }      // a read that fails proves nothing
      if (!answer?.ok || answer.json === null || typeof answer.json !== 'object') continue;
      lookAt(answer.json, asked, 'GET'); answers.push({ path: asked, json: answer.json }); note('silent');
      if (!MANY_ACCOUNTS.test(asked)) { remember(state, answer.json, '', theirs()); for (const x of open) if (mine().has(seen.get(parts[x]))) open.delete(x); }
      const owners = provenBy(answer.json);
      if (owners.some((id) => !mine().has(id))) note('foreign'); else if (owners.length) { open.delete(i); shown ||= i === last; }
      else if (get === exact && parts.some((part) => mine().has(part)) && recordsIn(answer.json).some((o) => [o.id, o._id].some((id) => String(id) === parts[i]))) open.delete(i);
    }
    const theirsNamed = alien(); if (theirsNamed) return isOf(theirsNamed.id, `"${nameOf(theirsNamed.at) || 'a value'}" in this ${method} request`);
    const names = unknown(); if ((!open.size && !names.length) || args.ownerUnknown === 'checked') return null;
    const i = Math.max(...open), read = said.get(i), word = /^[A-Za-z][A-Za-z_-]{0,39}$/.test(parts[i - 1] ?? '') && !isObjectId(parts[i - 1]) ? parts[i - 1] : '';
    const lists = i > at[0] && at.every((x) => x === i || !open.has(x)) && rowOf('GET', wire.slice(0, i).join('/')) ? `Ask GET ${wire.slice(0, i).join('/')} first: it stands below an object that is known as ours now, so the server remembers its rows, and the same call goes through. ` : '';
    const list = [...new Set(names.map((x) => (nameOf(x.at) ? `"${nameOf(x.at)}"` : 'a value')))].slice(0, 5).join(', ');
    return fail(CODES.LOCATION_FORBIDDEN, `nobody can say whose object ${[open.size && `${word ? `"${word}" in ` : ''}the path of this ${method} request names`, list && `${list} in this ${method} request names`].filter(Boolean).join(', and whose object ')}: HighLevel takes the id of every account of this login`,
      `Nothing was sent. ${!open.size ? '' : !read ? 'No read of the catalogue shows it. ' : `GET ${read.get} ${{ failed: 'was asked and gave no answer', foreign: 'was asked and names another account too', silent: 'was asked and names no account' }[read.how]}. `}${lists}${lists && !list ? '' : `Find ${[open.size && !lists && 'the object', list].filter(Boolean).join(' and ')} in a list of this account: list_account_entities reads pipelines, calendars, bots, workflows, forms and more in one call. Any other list counts too when its request names this account (locationId in the query, or in the path of a known route) or an object that is known as ours: the server remembers the rows, and the same call goes through. `}If you know it from elsewhere, send the same call with ownerUnknown:"checked", which counts for this one call.${alsoToHold({ method, path, body: content })}`);
  };

  /** A change of a user that brings the list of the accounts that this user may open. HighLevel can take such a list as the whole new one, and a read through this server can have shown a
   *  shorter one (withoutOtherIds). So the stored user is read first: when somebody can open an account that is not ours, or nobody can read that, such a change takes access away, or can do it.
   *  The same for the role and the rights (writeToUser, send-class.mjs: the same words that ask for the second yes): nobody has seen that HighLevel keeps the list when the role is new, and a
   *  write of permissions took other rights away. */
  const userFault = async (target, { method, path, body }, options) => {
    const write = writeToUser(method, decoded(path), body); if (!write || !(write.rights.length || write.accounts)) return null;
    const isList = (key) => isAccountList(plain(key)), held = [...write.rights, ...(write.accounts ? ['locationIds'] : [])].join(', ');
    const say = (why) => fail(CODES.LOCATION_FORBIDDEN, `this ${method} request holds fields that say what a user may do and open (${held}), and ${why}. HighLevel can take a list as the whole new one, and can drop rights that the request did not name: then the user could lose what belongs to others`,
      'Nothing was sent. Send the change without them: leave out locationIds, roles as a whole, type and role, and permissions, scopes, scopesAssignedToOnly. A first name, a phone or a signature goes without them. Who may open which account is changed by the owner in HighLevel (Settings, My Staff).');
    for (const id of write.users) {
      let read; try { read = id === undefined ? null : await target.call('GET', `/users/${encodeURIComponent(id)}`, undefined, options); } catch { /* a read that fails says nothing */ }
      const user = read?.ok ? read.json?.user ?? read.json : null, lists = []; const visit = (v) => { if (Array.isArray(v)) v.forEach(visit); else if (isMap(v)) for (const [key, x] of Object.entries(v)) { if (isList(key)) lists.push(Array.isArray(x) ? x : isMap(x) ? Object.keys(x) : [x]); visit(x); } }; visit(user);
      if (!isMap(user) || ![user.id, user._id].includes(id) || !lists.length) return say('nobody can read which ones the stored user has');
      if (!lists.flat().every((x) => typeof x === 'string' && allowed.has(x))) return say('the stored user can open accounts that this server is not bound to');
    }
    return null;
  };

  /** The account that a list was asked for, at a place where HighLevel reads it: locationId, altId with altType=location, the {locationId} of a known
   *  route, or /locations/<id>. Or the account of the object that the list stands below (/contacts/<id>/notes), or is asked for in a word of the query that the catalogue
   *  knows for this route (/ai-employees/actions/search?employeeId=<id>, which refuses a locationId). Null when the request names more: an
   *  object that is not known as its own, a user (whose lists can hold the objects of all accounts), or a second account; and when the path ends
   *  with an object, whose lists are its content. */
  const askedFor = ({ method, path, body }) => {
    const { parts, at, row } = objectsOf(method, path), above = at.map((i) => (NO_OBJECT.test(parts[i - 1]) || NO_OBJECT.test((row?.[i] ?? '').replace(/[{}]/g, '')) ? null : seenBy(state).get(parts[i]))), fields = fieldsOf(path), pairs = [...new URLSearchParams(queryOf(path))], ofLocation = pairs.some(([key, v]) => /^alt(?:Type|_type)$/.test(key) && v === 'location');
    const [account] = [...parts.filter((_, i) => row?.[i] === '{locationId}' || parts[i - 1] === 'locations'), ...pairs.filter(([key]) => /^location(?:Id|_id)$/.test(key) || (ofLocation && /^alt(?:Id|_id)$/.test(key)))
      .map(([, v]) => v), ...above, ...pairs.filter(([key]) => NAMES_OBJECT.test(key) && !NO_OBJECT.test(key) && asksBy(method, path).includes(key)).map(([, v]) => seenBy(state).get(v))].filter((x) => allowed.has(x));
    const second = [...parts, ...wordsIn(fields)].some((x) => allowed.has(x) && x !== account);
    return at.at(-1) === parts.length - 1 || !account || second || above.some((owner) => owner !== account) || [...objectsNamed([...fields, asJson(body)], true)].some(({ id, word }) => !word && !allowed.has(id) && seenBy(state).get(id) !== account) ? null : account;
  };

  /** The account that a create names, in its path, its query or at the top of its body. Null when it names a second one, or an object, at any depth, that is not
   *  known as one of this account: such an answer teaches nothing, and so does one after ownerUnknown:"checked". */
  const madeFor = ({ method, path, body }) => {
    const { parts, at } = objectsOf(method, path), content = asJson(body), fields = fieldsOf(path), seen = seenBy(state);
    const [account, second] = new Set([...parts.filter((part) => allowed.has(part)), ...fields.flatMap(accountsOf), ...(isMap(content) ? accountsOf(content) : [])]);
    if (second || !mine().has(account) || wordsIn([parts, fields, content]).some((x) => allowed.has(x) && x !== account)) return null;
    const isOurs = (id, place = []) => id === account || seen.get(id) === account || (partsBy(state).get(id)?.account === account && plain(place.at(-1)).includes(partsBy(state).get(id).kind));
    return at.every((i) => isOurs(parts[i])) && [...objectsNamed([...fields, content], true)].every((x) => x.word || isOurs(x.id, x.at)) ? account : null;
  };

  /** Can the answer of a create be judged? It can hold the id of another account at a place that does not say so ({source: …}); only the list of the other
   *  accounts tells (bl-1613). So an id that nobody knows waits for that list, and without the whole list the answer teaches nothing. */
  const isKnown = async (json, { path, body }) => {
    const seen = seenBy(state), own = new Set(madeIn(json, String(path)).flatMap((o) => [o.id, o._id]).map(String)), sent = decoded(`${path} ${JSON.stringify(body) ?? ''}`), whole = () => listOf(state).status === 'on' && listOf(state).complete;
    if (whole() || !holdsPlace(json, (id) => mayBeOther(id) && !own.has(id) && !sent.includes(id) && !mine().has(seen.get(id)))) return true;
    await start().ready; return whole();
  };

  /** The pages or funnels of an entry of OWNER_FIRST that a request names. */
  const namedBy = ({ within, word, behind, on, query, itself, rows }, method, path) => {
    const parts = partsOf(path).map(decoded).join('/').replace(/\/{2,}/g, '/').split('/'), route = parts.join('/'); if (itself.test(route)) return [];
    const known = String((method === 'GET' && rowOf(method, route)) || '').split('?')[0].replace(/\/+$/, '').split('/'), row = known.length === parts.length ? known : null;
    const holds = (part, i) => (row ? word.test(row[i].replace(/[{}]/g, '')) || (/^\{id\d*\}$/i.test(row[i]) && behind.test(row[i - 1])) : isObjectId(part) && behind.test(parts[i - 1] ?? ''));
    return [...(method === 'GET' && within.test(route) ? parts.filter(holds).flatMap(wordsIn) : []), ...(on.test(route) && !rows?.test(route) ? fieldsOf(path).flatMap((field) => query.flatMap((key) => wordsIn(field[key]))) : [])];
  };
  /** A POST that reads, and whose answer can be silent: whose are the objects that its body and its query name? Each is read once, when no answer has shown it yet. */
  const bodyFirst = async ({ path, body }) => {
    const route = partsOf(path).map(decoded).join('/').replace(/\/{2,}/g, '/'), known = (id) => mine().has(seenBy(state).get(id)), asks = new Map(), isRaw = tool.name === 'raw_request'; if (SAYS_ITSELF.test(route)) return null;
    for (const x of askedIn([...fieldsOf(path), inWords(asJson(body))], named[0])) if (!known(x.id) && !asks.has(x.id)) asks.set(x.id, x);
    if (asks.size > MOST_ASKED) return fail(CODES.LOCATION_FORBIDDEN, `this POST request names ${asks.size} objects that no answer has shown yet, and more than ${MOST_ASKED} are not looked up one by one`,
      `Nothing was sent, and nothing was read. ${[...new Set([...asks.values()].map((x) => x.list))].join('. ')}. The server remembers what such a list shows, and then the same call goes through. Or send it with ${MOST_ASKED} at a time.`);
    for (const { at, id, rail, reads, ofList, list } of asks.values()) {
      if (known(id)) continue;      // the list that was read for the one before
      const word = `"${nameOf(at)}" in the query or the body of this POST request`, tried = []; let owners = [], isBusy = false;
      for (const read of reads) {
        let answer = null; try { answer = await deps.makeGw({ loc: named[0], rail, state }).call('GET', read); } catch (error) { if (error?.code) throw error; }
        const rows = answer?.ok ? recordsIn(answer.json).filter((o) => hasId(o)) : [], ownersOf = (o) => { const said = [...new Set(accountsOf(o))]; return ofList && !said.length ? [named[0]] : said; };
        if (ofList) for (const o of rows) { const [account, second] = ownersOf(o); if (account && !second) keep(seenBy(state), String(o.id ?? o._id), account); }
        const object = rows.find((o) => [o.id, o._id].some((x) => String(x) === id)); owners = object ? ownersOf(object) : []; if (owners.length) break;
        isBusy ||= !answer || answer.status === 429 || answer.status >= 500;
        tried.push(`GET ${read.split('?')[0].replace(id, '{id}').replace(named[0], '{locationId}')} ${!answer ? 'gave no answer' : !answer.ok ? `answers HTTP ${answer.status}` : ofList ? 'does not hold it' : 'names no account'}`);
      }
      if (owners.length === 1) keep(seenBy(state), id, owners[0]);
      if (owners.some((x) => !mine().has(x))) return refusal(`${word} names an object of another account${owners.every((x) => allowed.has(x)) ? ' than the one that the call names' : ''}`);
      if (owners.length || (isRaw && args.ownerUnknown === 'checked')) continue;
      return fail(CODES.LOCATION_FORBIDDEN, `nobody can say whose object ${word} names: ${tried.join(', and ')}, and the answer to this request would not say it either`,
        `Nothing was sent. ${isBusy ? 'Send the same call again in a minute. ' : ''}${list}: take the id from there, and the same call goes through. Only for an object that is deleted, and that you know as one of this account: ${isRaw ? '' : `raw_request POST ${route} with `}ownerUnknown:"checked", for this one call.`);
    }
    return null;
  };
  /** Whose page or funnel is it? Asked once for each, before its content is read. Gives the answer of HighLevel when it is an error, so that the tool can say it.
   *  The record lives on the first host, whatever host the request goes to. */
  const ownerFirst = async ({ method, path }) => {
    for (const row of OWNER_FIRST) for (const id of new Set((method === 'GET' || !row.alone) ? namedBy(row, method, path) : [])) {
      if (mine().has(seenBy(state).get(id))) continue;
      const record = row.record(id, named[0]), answer = await deps.makeGw({ loc: named[0], rail: 'jwt', state }).call('GET', record); let said = answer?.json;
      if (!answer?.ok) { if (answer?.status === 404 && !row.alone) continue; return answer; }
      if (row.alone) {
        const owners = accountsOfRecord(said); said = { _id: id, locationId: owners[0] };
        if (owners.length !== 1) stop(fail(CODES.VERIFY_UNCLEAR, `nobody can say whose funnel this is: its record names ${owners.length ? 'more than one account' : 'no account'}`, 'Nothing of it is shown, and this request changed nothing. find_ghl_site with list:true shows the funnels of this account.'));
      }
      lookAt(said, record, 'GET'); remember(state, said, '', theirs());
    }
    return null;
  };

  const send = async (run, target, method, path, body, options) => {
    if (violation) throw thrown(violation);      // a tool that hides an error does not go on
    const verb = String(method).toUpperCase(), request = { method: verb, path, body: options?.signedUpload === true ? undefined : typeof options?.asForm === 'string' && body !== undefined ? flatOf(body, options.asForm) : body, copyOf: [options?.copyOf ?? []].flat(Infinity) };
    const isWrite = verb !== 'GET' && !isRead(verb, String(path)), check = checks(verb, path), changes = isWrite && !check && !(verb === 'POST' && SEARCHES.test(partsOf(path).map(decoded).join('/').replace(/\/{2,}/g, '/')));
    const now = listOf(state); if ((now.status !== 'on' || !now.complete) && (namesId(String(path), mayBeOther) || holdsPlace(request.body, mayBeOther))) { const list = start(); if (isWrite) await list.ready; }
    // The body holds the id of another account: perhaps the stored object holds it already, and the save sends it along. The table of saves knows the read.
    const from = isWrite && tool.name === 'raw_request' && !addressFault(request) && holdsPlace(request.body, theirs()) ? readBefore(request) : null;
    if (from && !answers.some((x) => x.path === from)) await send(() => target.call('GET', from, undefined, options), target, 'GET', from, undefined, options).catch((error) => { if (violation) throw error; });
    const user = isWrite && !addressFault(request) ? await userFault(target, request, options) : null, unknown = isWrite && !user && !addressFault(request) ? await readFirst(target, request, options) : null, fault = user ?? faultOf(request) ?? unknown ?? (isWrite ? null : readsTheirs(request) ?? (verb === 'GET' ? null : await bodyFirst(request))); if (fault) stop(fault);
    if (listOf(state).status !== 'on') requests.push(request);
    let answer = (await ownerFirst(request)) ?? await run();
    if (!answer?.ok) return answer;
    if (changes) landed += 1; const write = changes ? { get id() { return madeBy(verb, request, answer.json, target.companyId); } /* asked only when it is needed: by then the list of the accounts is there, or it will not come */, makes: verb === 'POST' && !objectsOf(verb, path).at.length } : null;
    // A request for the agency can answer with the names of its clients, and without an id that lookAt would see (agency-answers.mjs).
    // Without the whole list of the other accounts nobody can know an id, so each one that may be an account counts as another one.
    const raw = tool.name === 'raw_request', shelf = raw ? snapshotAddress(path) : null, many = MANY_ACCOUNTS.test(String(path)), asked = raw && !many && !shelf ? agencyAsked(path, request.body, target.companyId, allowed) : null;
    if (many && NOTIFICATIONS.test(String(path))) { const list = start(); await list.ready; answer = { ...answer, json: onlyOurs(answer.json, allowed, (text) => holdsId(text, theirs())) }; }
    else if (shelf) {
      // The gallery belongs to no client: only a known other account holds it back.
      if (shelf === 'gallery' ? holdsPlace(answer.json, theirs()) : showsAccount(answer.json, allowed)) stop(afterSend(write, 'this answer names snapshots, or places of them, of other clients of the agency', 'Nothing is shown, and this request changed nothing.', `list_snapshots shows the list without the names and the accounts of the others, and get_snapshot_loads shows the loads of our own accounts.`));
      if (shelf !== 'gallery') answer = { ...answer, json: safeSnapshots(answer.json, allowed, shelf === 'parts') };
    }
    if (asked) {
      // Our account in the request decides only about a bare name that is no known account. What is known is held back either way, and without the whole list the look is the strict one.
      const list = start(); await list.ready; const sure = list.status === 'on' && list.complete, isOther = sure ? theirs() : (id) => mayBeOther(id) && id !== target.companyId && id !== target.uid, holds = (text) => holdsId(text, isOther), names = list.otherNames ?? new Set();
      if (asked === 'ours' && sure && list.named) { answer = { ...answer, json: withoutOtherIds(answer.json, holds) }; if (namesOthers(answer.json, allowed, list.ourNames ?? null, holds, names)) stop(heldBack(write)); }
      // Two things are left out of it: the id of a record that names our account itself (withoutOurs), and the ids of what a create of CREATES has made.
      else if (namesClient(withoutOurs(asked === 'ours' && changes && createAt(verb, path) ? withoutMade(answer.json, path, createAt(verb, path)[1], allowed, theirs()) : answer.json, allowed, target.companyId, theirs()), allowed, holds) || namesKnown(answer.json, (text) => holdsId(text, theirs()), names)) stop(heldBack(write));
    }
    lookAt(answer.json, path, verb, write, options?.ifForeign); movedHere(request, answer.json);
    if (verb === 'GET') answers.push({ path: String(path), json: answer.json });
    let made = changes && verb === 'POST' ? madeFor(request) : null;
    if (made && !(await isKnown(answer.json, request))) made = null;
    // The answer of a change or a check can repeat what the call sent; a read and a create say it themselves.
    if (check || MANY_ACCOUNTS.test(String(path))) return answer;
    const text = () => decoded(`${path} ${JSON.stringify(request.body) ?? ''}`), account = isWrite ? null : askedFor(request);
    if (!isWrite || (verb === 'POST' && !objectsOf(verb, path).at.length)) remember(state, answer.json, isWrite ? text() : '', theirs());
    if (account) rememberRows(state, answer.json, account, text(), theirs());
    if (made) rememberMade(state, answer.json, String(path), made, text(), theirs());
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
      return ['call', 'callWithMeta', 'stream'].includes(prop) ? (...given) => { const [a, b, c, o] = given, sent = o?.copyOf === undefined && o?.ifForeign === undefined ? given : [a, b, c, (({ copyOf: _, ifForeign: __, ...rest }) => rest)(o)]; return send(() => v.apply(target, sent), target, ...given); } : v.bind(target);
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
      if (!landed) return violation; const { wrote, madeId } = violation;
      // The answer of the write itself was held back: that it is done comes first. The words of the tool about a write whose end nobody knows do not fit then.
      return { ...result, ok: false, otherAccount: violation.detail, ...(wrote ? { remediation: [tool.name === 'raw_request' ? violation.remediation : taken(wrote), tool.name === 'raw_request' ? null : result?.remediation].filter(Boolean).join(' '), ...(madeId ? { madeId } : {}) } : {}) };
    },
  };
}
