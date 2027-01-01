// ONE GHL LOGIN SERVES MANY CLIENT SUB-ACCOUNTS. The JWT carries no location claim (spec P5), so
// the credential cannot distinguish them: 39 tools take `locationId` as a free string, 17 declare a
// non-GET capability, and nothing else stands between one client's account and another's. This
// module is that boundary.
//
// It is pure and takes the permitted set as an argument so it can be tested without a server, an
// env var, or a browser.
import { fail, CODES } from './errors.mjs';
import { readsAgencyBookings, refuseAgencyAnswer } from './agency-answers.mjs';

// `null` means UNBOUND, which is not the same as "permits nothing" — see checkLocationBinding.
// Empty and whitespace-only strings are unset, not an empty allowlist: a registration that sets
// GHL_INTERNAL_LOCATIONS="" has said nothing, not "permit no locations".
export function parseAllowedLocations(raw) {
  if (typeof raw !== 'string') return null;
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

// WHAT NAMES A SUB-ACCOUNT, one rule for the query, the body, the path and the arguments of every tool. A name counts when it ends in
// "location id" or "sub-account id", whatever stands before it (target…, share_…, filter.…), so a new name falls under the limit by
// itself. Compared without letter case and signs, because a server that reads `LocationId` as `locationId` must not find an account
// that this guard did not see. Some names are none: what a push leaves out, a place at Google, HighLevel's own marketplace, and an allocation.
const bare = (name) => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
const partsOf = (name) => String(name).split(/[.[\]]+/).filter(Boolean);
const ACCOUNT_NAME = /(?:location|subaccount)ids?$|^(?:new)?(?:locations|subaccounts)$/;
const NO_ACCOUNT = new Set(['excludedlocationids', 'gmblocationid', 'marketplacelocationid', 'allocationid', 'allocationids']);
const isAccountType = (v) => /^(location|subaccount)s?$/.test(bare(v));
// Two names say in a second field WHAT they name. `altId` is a sub-account unless altType says that it is one of four other things;
// `entityId` is one only when entityType says so.
const TYPED_NAMES = new Map([
  ['altid', { type: 'alttype', isAccount: (types) => !types.length || types.some((t) => !/^(calendar|product|company|agency)$/.test(bare(t))) }],
  ['entityid', { type: 'entitytype', isAccount: (types) => types.some(isAccountType) }],
]);
/** @param typesOf (name of the second field) → its values beside this name */
const namesAccount = (name, typesOf = () => []) => partsOf(name).some((part) => {
  const typed = TYPED_NAMES.get(bare(part));
  return typed ? typed.isAccount(typesOf(typed.type).flat().filter((t) => t !== undefined && t !== null && t !== '')) : ACCOUNT_NAME.test(bare(part)) && !NO_ACCOUNT.has(bare(part));
});
const hasPart = (name, part) => partsOf(name).some((p) => bare(p) === part);
// An account id is 20 letters and digits (a place at Google can be 20 digits). Under these three names every value is one; elsewhere
// only what looks like one is, so `meetingLocationId: "default"` and /locations/search name nobody.
const ALWAYS = new Set(['locationid', 'locationids', 'locations']);
const always = (name) => ALWAYS.has(bare(name));
const looksLikeAccount = (v) => typeof v === 'string' && /^(?=.*[A-Za-z])[A-Za-z0-9]{20}$/.test(v.trim());
/** The ids in one text. Under a name in the plural it can hold a list: `a,b` or `["a","b"]`. */
const textIds = (name, v) => (/s$/.test(bare(name)) ? v.split(/[\s,"[\]]+/).filter(Boolean) : [v]);
/** The ids of a record in a list of accounts: {value: id, label}, or a record with its own id. */
const recordIds = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? [x.value, x.id, x._id].filter((v) => typeof v === 'string') : []);

/** Every argument of a tool that names a sub-account, as a path into the arguments. Read from the schema, so a new tool falls
 *  under the limit by itself. What a free object holds (a spec, a body) is no argument. */
const ARGUMENTS = new WeakMap();
export function accountArguments(tool) {
  const schema = tool?.inputSchema;
  if (!schema || typeof schema !== 'object') return [];
  if (ARGUMENTS.has(schema)) return ARGUMENTS.get(schema);
  const found = new Map();
  const walk = (s, path, above) => {
    if (!s || typeof s !== 'object' || above.includes(s)) return;
    const next = [...above, s];
    for (const [k, v] of Object.entries(s.shape ?? {})) {
      if (namesAccount(k)) found.set([...path, k].join('.'), [...path, k]);
      else walk(v, [...path, k], next);
    }
    const d = s._def ?? {};
    for (const x of [d.innerType, d.in, d.element, ...(d.options ?? []), ...(d.items ?? []), d.left, d.right]) walk(x, path, next);
    walk(d.valueType, [...path, '*'], next);
  };
  walk(schema, [], []);
  ARGUMENTS.set(schema, [...found.values()]);
  return ARGUMENTS.get(schema);
}
export function valuesAt(v, [key, ...rest]) {
  if (Array.isArray(v)) return v.flatMap((x) => valuesAt(x, key === undefined ? [] : [key, ...rest]));
  if (key === undefined) return v === undefined || v === null ? [] : [v];
  if (!v || typeof v !== 'object') return [];
  return key === '*' ? Object.values(v).flatMap((x) => valuesAt(x, rest)) : valuesAt(v[key], rest);
}

const declaresLocation = (tool) => accountArguments(tool).length > 0;

// A tool that cannot NAME an account cannot target one. Six tools declare no `locationId` and make
// no gateway call; guarding them would lock out `auth_status` and `set_token_file` on an unbound
// registration -- the two tools you need when a credential is broken. `audit-profile.mjs:26`
// exempts `auth_status` for the same reason.
//
// A tool's `capabilities` list is a STATIC declaration of every route it can EVER call, which is
// exactly right for the catalogue's `coveredBy` and for proof fingerprints — an undeclared route
// must not exist. But `some(c => c.method !== 'GET')` reads that static list as if it were the
// route taken on THIS call. Two tools break that assumption, each by making a non-GET capability
// reachable only through an argument rather than through every call: `raw_request`'s method IS the
// argument, and `get_account_workflow_overview`'s POST (`/workflows/trigger/logs/count`) fires
// only when `includeTriggerCounts: true` — its default call never reaches it. Both are classified
// PER CALL so their default, always-GET path stays a `read`; a tool whose whole capability list is
// unconditional (e.g. `set_workflow_error_alerts`, which always PUTs on a real write) is still
// classified from the static list, because for it the list and the call always agree.
//
// METHOD IS NOT A RELIABLE PROXY FOR MUTATION. Measured 2026-09-21: twelve tools do their READING
// over POST — search (`find_workflows_using`, `/workflows/es/search`), validators
// (`check_workflow`'s scheduler preview, `validate_workflow`, `search_merge_tags`'s asset
// preflight), Firestore's `:runQuery` (the three AI Studio history reads), aggregate dashboards
// (`list_agent_sessions`, `list_agent_contacts`, `get_agent_metrics`) and a conflict check
// (`check_snapshot_conflicts`) — because GHL's own builder issues those as POST bodies, not
// because any of them write. `some(c => c.method !== 'GET')` classified all twelve `write` and
// they were refused on an unbound registration even though `checkLocationBinding` already permits
// reads unbound — the POLICY was right, the METHOD-AS-PROXY IMPLEMENTATION was wrong for them.
//
// The fix is an explicit declaration, not a widened method rule: a tool whose non-GET routes are
// verified reads sets `readOnly: true` on the tool definition, cleared ONE AT A TIME by reading
// its handler and every route it calls (see readonly-post-report.md, 2026-09-21). The static
// method rule stays the DEFAULT for every tool that has not been individually cleared this way —
// widening it generally would have re-opened the exact class LOCATION_UNBOUND exists to catch.
// `get_funnel` and `find_ghl_site` were cleared the same way on 2026-12-24 (bl-1588, with the owner's yes): one POST each, a list of webinar
// sessions and a count of clicks. Without a client their answer names the account that they read (account-read.mjs).
// `get_studio_preview` was investigated and EXCLUDED: its POST `/sandbox` route provisions
// (creates) a sandbox when one isn't ready, so it is a write despite reading like a preview.
export function classifyCall(tool, args) {
  if (!declaresLocation(tool)) return 'unguarded';
  if (tool.name === 'raw_request') return (args?.method ?? 'GET') === 'GET' || readsAgencyBookings(args) ? 'read' : 'write';   // the bookings of the agency are read with a POST (agency-answers.mjs)
  if (tool.name === 'get_account_workflow_overview') return args?.includeTriggerCounts === true ? 'write' : 'read';
  if (tool.readOnly === true) return 'read';
  return tool.capabilities?.some((c) => c.method !== 'GET') ? 'write' : 'read';
}

// 0.44.1: this used to print a copy-paste `claude mcp add -e GHL_INTERNAL_LOCATIONS=...` — the
// exact command 0.44.0's rule 1 forbids on an existing registration, because `claude mcp add`
// rewrites the whole server entry and drops every env var not on that command line (the token
// file included). The safe rebind path is internal-connect's bind mode, which discovers the
// agency, proposes, and writes additively.
const bindCommand = (locationId) =>
  `Bind this registration to the accounts it may touch (this call targeted ${locationId}), then retry:\n`
  + '  run /uxie-ghl-factory:internal-connect — bind mode discovers the agency, proposes\n'
  + '  GHL_INTERNAL_LOCATIONS, and writes it additively. Do NOT rebind with a bare `claude mcp add`:\n'
  + '  on an existing registration it rewrites the server entry and drops the sibling env vars.';

// 0.43.0 hard rename. GHL_LOCATIONS is presence-checked ONLY (never read as a value) by the
// caller that computes legacyLocationsEnvSet — see stdio.mjs. Mirrors LEGACY_TOKEN_FILE_ENV's
// remediation in core/auth.mjs.
const LEGACY_LOCATIONS_REMEDIATION = 'Rename the env var on this registration, then retry — same '
  + 'value, new name:\n'
  + '  claude mcp add --transport stdio --scope local -e GHL_INTERNAL_LOCATIONS="<same value you '
  + 'had after -e GHL_LOCATIONS=...>" ... (GHL_INTERNAL_LOCATIONS replaces GHL_LOCATIONS; keep '
  + 'the existing -e GHL_INTERNAL_TOK_FILE=... and the same server name)';

const DEFAULT_BASE = 'https://backend.leadconnectorhq.com';
const AI_BASE = 'https://services.leadconnectorhq.com';
// A `.` or `..` SEGMENT, raw or percent-encoded. Tested against the raw argument, never against
// URL.pathname -- by the time new URL() has resolved, the dot segments are gone and the check
// silently passes the traversal it exists to catch.
const DOT_SEGMENT = /(^|\/)(\.|%2e|\.\.|%2e%2e|\.%2e|%2e\.)(\/|$)/i;

// Locations occupy two shapes in a catalogue template: an explicit {locationId} slot, and a
// {param} slot immediately after a literal `location`/`locations` segment (7 rows, all GET).
// Positions, never id shapes: every GHL object id is 20-24 alphanumerics, so workflow, step and
// location ids are indistinguishable by appearance.
export function locationPositions(templatePath) {
  const segs = templatePath.replace(/\{query\}$/, '').split('/').filter(Boolean);
  const out = [];
  segs.forEach((seg, i) => {
    if (!seg.startsWith('{')) return;
    if (seg === '{locationId}' || /^\{location_?[Ii]d\}$/.test(seg)) out.push(i);
    else if (i > 0 && /^locations?$/i.test(segs[i - 1])) out.push(i);
  });
  return out;
}

const decoded = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

// Literal beats parameter. Without it, 13+ fully-literal paths (/locations/search,
// /workflows/statistics, /workflow/oauth2/update-token) unify with a location-bearing template and
// demand that a literal segment be a permitted location.
export function matchTemplates(pathname, method, endpoints) {
  const segs = pathname.split('/').filter(Boolean).map(decoded);
  const scored = [];
  // The best literal count is computed across ALL methods, then the same-method rows that tie it
  // are kept, if there are any. Scoring within one method first would miss a literal row that exists under another:
  // /workflow/oauth2/update-token is a PUT, so a GET of that path finds no same-method literal
  // match, unifies with GET /workflow/{locationId}/{id}, and demands that `oauth2` be a permitted
  // location. Seven fully-literal paths are wrongly refused that way.
  let globalBest = -1;
  for (const e of endpoints) {
    const t = (e.path ?? '').replace(/\{query\}$/, '').split('/').filter(Boolean);
    if (t.length !== segs.length) continue;
    let literals = 0, ok = true;
    for (let i = 0; i < t.length; i++) {
      if (t[i].startsWith('{')) continue;
      if (t[i].toLowerCase() !== segs[i].toLowerCase()) { ok = false; break; }   // a server can read another letter case as the same route
      literals++;
    }
    if (!ok) continue;
    if (literals > globalBest) globalBest = literals;
    scored.push({ e, literals });
  }
  const best = scored.filter((s) => s.literals === globalBest).map((s) => s.e);
  const own = best.filter((e) => (e.method ?? 'GET') === method);
  // A method that the catalogue does not know for this path: what the other methods call an account is one for it too.
  return own.length ? own : best;
}

// Agency-wide writes: they mutate EVERY location under the agency, so no per-location binding can
// sanction them. Matched by method and segment position -- a path-only pattern also matches two
// sibling GETs and would contradict "reads are unaffected". The id in seg[1] is never shape-matched.
const isAgencyWideWrite = (method, segs) =>
  method !== 'GET' && segs[0]?.toLowerCase() === 'workflow' && segs[2]?.toLowerCase() === 'workflow-company-setting';

const MAX_DEPTH = 32;
const MAX_NODES = 10_000;

// A matched key's value is checked when it is a string OR an array of strings; any other type at a
// matched key is REFUSED. Ignoring them would let {"locationId": ["FOREIGN"]} and
// {"locationId": {"$ne": null}} past, because the strings under them sit at array indices and
// nested keys rather than at the exact key.
// A JSON-schema DESCRIPTOR under a location key. GHL's flow editor writes a Knowledge Base tool node with
// `additionalParameters.locationId: {type: "string", description: "<the location id>"}` — the tool's
// parameter schema, whose values name the location. Such an object is scanned instead of refused: its
// keys must ALL be schema words, `type` must be a JSON-schema type name, and every other string value
// must be a location this registration may act on. Any other key → still unusable.
const DESCRIPTOR_KEYS = new Set(['type', 'description', 'values', 'enum', 'default']);
const SCHEMA_TYPES = new Set(['string', 'array', 'object', 'number', 'integer', 'boolean', 'null']);
function descriptorLocations(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const keys = Object.keys(x);
  if (!keys.length || !keys.every((k) => DESCRIPTOR_KEYS.has(k))) return null;
  if (x.type !== undefined && !(typeof x.type === 'string' && SCHEMA_TYPES.has(x.type))) return null;
  const ids = [];
  for (const k of keys) {
    if (k === 'type') continue;
    const v = x[k];
    if (typeof v === 'string') ids.push(v);
    else if (Array.isArray(v) && v.every((s) => typeof s === 'string')) ids.push(...v);
    else return null;
  }
  return ids.length ? ids : null;
}

// How a filter compares the sub-account. Only "equal" stays inside the account that the value names; every other word can mean all the rest. One rule for the address and for the body.
const COMPARES = /^(condition|operator|comparator|comparison|op|matchtype)$/, isEqual = (v) => typeof v === 'string' && /^(eq|equals?|is|in|==?)$/i.test(v.trim());
const TURNS = /^\$?(ne|neq|nin|nor|not|none|not[_-]?(in|eq|equals?)|is[_-]?not|must[_-]?not|exclud(e|es|ed|ing)|except|without|negated?|invert(ed)?)$/i;
/** A word that turns a filter round can stand inside another one: isNotOneOf, must-not, "!". Read like this only inside a filter, so that a field of a form with such a name stays free. */
const wordsOf = (k) => String(k).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9!]+/).filter(Boolean), turnsIn = (k) => TURNS.test(String(k).trim()) || String(k).includes('!') || wordsOf(k).some((w) => TURNS.test(w));
const FILTER = /filter|quer(y|ies)|criteri|condition|where|segment|^(must|should|bool|and|or|rules?)$/, LOGIC = /^(condition|operator|comparator|comparison|op|matchtype|logic|group|grouptype|relation|type|mode|join|combinator)$/;
/** What a group says about its rows: only "all of them" keeps an account row in force. "or", "none", "not" and every unknown word can reach the other accounts. A `type` or `mode` can say something else ("contact"), so there only a turning word counts. */
const groupTurns = (o) => Object.entries(o).some(([k, x]) => (turnsIn(k) && typeof x !== 'object' && meansYes(x)) || (LOGIC.test(bare(k)) && [x].flat().some((w) => typeof w === 'string' && (/^(type|mode)$/.test(bare(k)) ? turnsIn(w) || /^(or|any|should)$/i.test(w.trim()) : !/^(and|all|must|eq|equals?|&&)?$/i.test(w.trim())))));
const NOT_THIS = { test: (k) => { const w = String(k).trim(); return TURNS.test(w) || /^\$?(gte?|lte?|exists|regex)$/i.test(w) || (w.startsWith('$') && !/^\$(eq|in)$/i.test(w)); } };
/** What may stand behind the name of the account in an address: a number, the place of the value, or a word for "equal". Every other word is refused, because nobody knows what it means. */
const BEHIND = /^(\d+|values?|\$?(eq|equals?|in|is))$/i;
const OTHERS = () => fail(CODES.LOCATION_FORBIDDEN, 'the filter on the sub-account does not say "eq", so it can reach other accounts', 'Compare the sub-account with "eq", and give its id as the value. Nothing was sent.');
/** A record of a filter below the name of an account, at any depth: {condition: "ne", value: <id>} or {"$ne": <id>}. Beside a comparison only its value may stand. */
const BESIDE = /^(value|values|label|name|id|type|field|key|property)$/;
const reachesOthers = (o, depth = 0) => {
  if (!o || typeof o !== 'object') return false;
  if (depth > 20) return true;
  if (Array.isArray(o)) return o.some((x) => reachesOthers(x, depth + 1));
  const keys = Object.keys(o), compared = keys.some((k) => COMPARES.test(bare(k)));
  return keys.some((k) => NOT_THIS.test(k) || (COMPARES.test(bare(k)) ? !isEqual(o[k]) : compared && !BESIDE.test(bare(k))) || reachesOthers(o[k], depth + 1));
};
/** Every id that one value of a filter holds, in a text, a list or a record. null = something in it cannot be read, or it holds nothing. */
const VALUE_AT = /^(values?|_?id|\$?(eq|equals?|in|is))$/i;
const heldIds = (v, depth = 0) => {
  if (typeof v === 'string') { const l = v.split(/[\s,;|"'[\]]+/).filter(Boolean); return l.length ? l : null; }
  if (!v || typeof v !== 'object' || depth > 20) return null;
  const parts = Array.isArray(v) ? v : Object.keys(v).filter((k) => VALUE_AT.test(k)).map((k) => v[k]), l = parts.map((x) => heldIds(x, depth + 1));
  return l.length && l.every(Boolean) ? l.flat() : null;
};
/** A row of a filter that names the account in a value: {field: "locationId", operator: "eq", value: <id>}. → {ids, compared}, or null when it is no such row.
 *  A pair without a comparison ({key: "location_id", value: "{{location.id}}"}, the data of a webhook) is no filter: there only what looks like an account is one. */
const SELECTS = /^(field|fieldname|key|property|name|column|attribute|path)$/;
const rowOnAccount = (o, inFilter) => {
  const keys = Object.keys(o); if (!keys.some((k) => SELECTS.test(bare(k)) && typeof o[k] === 'string' && namesAccount(o[k].trim()))) return null;
  // In a filter every such row counts, also one whose words nobody knows: then it cannot be read, and it is refused.
  const compared = inFilter || keys.some((k) => COMPARES.test(bare(k))), at = keys.filter((k) => /^values?$/.test(bare(k)));
  return compared || at.length ? { compared, ids: at.length ? heldIds(at.map((k) => o[k])) : null } : null;
};
/** A text that is a list or a record in JSON. */
const parsed = (v) => { if (typeof v !== 'string' || !/^\s*[[{]/.test(v)) return undefined; try { const x = JSON.parse(v); return x && typeof x === 'object' ? x : undefined; } catch { return undefined; } };
/** The address as a body would say it: a[b][0][c]=1 → {a: {b: [{c: "1"}]}}, and a text in JSON as what it says. So one rule reads both. */
function asBody(query) {
  const root = Object.create(null);
  for (const [key, v] of query) {
    const parts = partsOf(key).map((p) => p.trim()), value = parsed(v) ?? v; if (!parts.length || (parts.length === 1 && value === v && !turnsIn(key) && !LOGIC.test(bare(key)))) continue;      // a plain name is looked at by itself; a word that turns a filter round stands beside it here too
    let at = root;
    parts.forEach((p, i) => {
      if (i < parts.length - 1) { if (!at[p] || typeof at[p] !== 'object' || Array.isArray(at[p])) at[p] = Object.assign(Object.create(null), at[p] === undefined ? {} : { value: at[p] }); at = at[p]; }
      else if (at[p] === undefined) at[p] = value;
      else if (at[p] && typeof at[p] === 'object' && !Array.isArray(at[p])) at[p].value = [at[p].value, value].flat().filter((x) => x !== undefined);
      else at[p] = [at[p], value].flat();
    });
  }
  const lists = (o) => { if (!o || typeof o !== 'object') return o; if (Array.isArray(o)) return o.map(lists); const k = Object.keys(o); return k.length && k.every((x) => /^\d+$/.test(x)) ? k.map((x) => lists(o[x])) : Object.fromEntries(k.map((x) => [x, lists(o[x])])); };
  return lists(root);
}

const meansYes = (v) => Boolean(v) && !/^(false|0)$/i.test(String(v));
const EVERY_ACCOUNT = () => fail(CODES.LOCATION_FORBIDDEN,
  'isGlobalSelectChecked: true means every account of the agency, and this registration is bound to some of them',
  'Send isGlobalSelectChecked: false and name the accounts in selectedLocationIds, or use push_snapshot. Nothing was sent.');

const refuseId = (id, at) => fail(CODES.LOCATION_FORBIDDEN,
  `this registration is not permitted to act on ${id} (argument ${at})`,
  'Name only accounts this registration is bound to. If it should legitimately serve this one, run '
  + '/uxie-ghl-factory:internal-connect (bind mode) to extend GHL_INTERNAL_LOCATIONS additively. Nothing was read or sent.');

/** The accounts that a step sends to, in a spec, in ops or in templates: `newLocations`, and each {value: id} under a name of an
 *  account. A plain `locationId` in a step is no target: a workflow that was exported from another account still holds that id.
 *  The tools call this too, for what they read from a file. */
export function refuseForeignTargets(value, allowed) {
  if (!allowed) return null;
  const find = (v) => {
    if (!v || typeof v !== 'object') return null;
    for (const [k, x] of Object.entries(v)) {
      if (!Array.isArray(v) && ACCOUNT_NAME.test(bare(k)) && !NO_ACCOUNT.has(bare(k))) {
        const id = (Array.isArray(x) ? x : [x]).flatMap((item) => (bare(k) === 'newlocations' && typeof item === 'string' ? [item] : recordIds(item)))
          .find((i) => looksLikeAccount(i) && !allowed.has(i.trim()));
        if (id) return refuseId(id, k);
      }
      const deeper = find(x);
      if (deeper) return deeper;
    }
    return null;
  };
  return find(value);
}

function scanBodyLocations(value, allowed) {
  let nodes = 0;
  // WHICH cap tripped, not merely THAT one did. A refusal that names no limit reads as a generic
  // size ceiling, and a caller who reads it that way concludes the typed rail cannot carry their
  // payload at all — see the note at the refusal below for what that actually cost.
  let tripped = null;
  const bad = [];
  // An EMPTY id nested below the body's top level names no account (the flow editor's edge snapshots
  // carry the untouched palette template, `nodeConfig.nodeConfig.params.locationId: ""`). It is counted,
  // not refused — and the caller refuses the request unless a bound location anchors it elsewhere.
  let emptyNested = 0;
  let anchored = false;
  // `turned`: a word above says "not", so an account below it means all the others.
  const walk = (v, depth, turned = false, inFilter = false, below = false) => {
    if (bad.length) return true;
    if (depth > MAX_DEPTH) { tripped ??= 'depth'; return false; }
    if (++nodes > MAX_NODES) { tripped ??= 'nodes'; return false; }
    if (Array.isArray(v)) return v.every((x) => walk(x, depth + 1, turned, inFilter, below));
    if (!v || typeof v !== 'object') return true;
    // A word beside a group turns the whole group round: {operator: "not", filters: [...]}, {filters: [...], exclude: true}.
    const leaf = Object.keys(v).some((k) => SELECTS.test(bare(k))) && !Object.values(v).some((x) => x && typeof x === 'object' && !(Array.isArray(x) && x.every((y) => typeof y !== 'object')));
    if (!leaf && (inFilter || Object.keys(v).some((k) => FILTER.test(bare(k))))) turned ||= groupTurns(v);
    const row = rowOnAccount(v, inFilter);
    if (row) {
      // In a filter only known words may stand beside the account, and a "type" may not say "not".
      const strangeWord = (inFilter || row.compared) && Object.entries(v).some(([k, x]) => !(SELECTS.test(bare(k)) || BESIDE.test(bare(k)) || COMPARES.test(bare(k))) || (LOGIC.test(bare(k)) && typeof x === 'string' && turnsIn(x)));
      if (turned || (row.compared && below) || strangeWord || reachesOthers(v)) { bad.push({ others: true }); return true; }
      if (row.compared && !row.ids) { bad.push({ unusable: true }); return true; }
      const strange = (row.ids ?? []).find((id) => (row.compared || looksLikeAccount(id)) && !allowed.has(id)); if (strange) { bad.push({ id: strange }); return true; }
    }
    for (const [k, was] of Object.entries(v)) {
      const x = FILTER.test(bare(k)) ? parsed(was) ?? was : was;      // a filter can be sent as a text in JSON
      if (bare(k) === 'isglobalselectchecked' && meansYes(x)) { bad.push({ everyAccount: true }); return true; }
      // A key with dots or brackets is a path, as in an address: "filter.not.locationId", "locationId[$ne]".
      const path = partsOf(k).map((p) => p.trim()), named = path.length > 1 ? path.findIndex((p) => namesAccount(p)) : -1;
      if (named >= 0 && (path.slice(0, named).some(turnsIn) || path.slice(named + 1).some((p) => !BEHIND.test(p)))) { bad.push({ others: true }); return true; }
      if (namesAccount(k, (type) => Object.keys(v).filter((n) => hasPart(n, type)).map((n) => v[n]))) {
        if (!always(k) && typeof x !== 'string' && (x === null || typeof x !== 'object')) continue;   // a number, yes or no, nothing: names nobody
        // The array branch below inspects x's elements without recursing through walk() -- count
        // them against the same node budget here, or an array at a matched key scans uncapped.
        if (Array.isArray(x) && (nodes += x.length) > MAX_NODES) { tripped ??= 'nodes'; return false; }
        const items = Array.isArray(x) ? x : [x];
        const readable = items.every((s) => typeof s === 'string' || heldIds(s));
        const values = readable ? items.flatMap((s) => (typeof s !== 'string' ? heldIds(s) : always(k) ? [s] : textIds(k, s))) : descriptorLocations(x);
        if (values === null) { bad.push({ unusable: true }); return true; }
        if (turned || items.some(reachesOthers)) { bad.push({ others: true }); return true; }
        for (const id of values) {
          if (!always(k) && !looksLikeAccount(id)) continue;
          if (id === '' && depth > 0) { emptyNested++; continue; }
          if (!allowed.has(id)) { bad.push({ id }); return true; }
          anchored = true;
        }
        if (items.some((s) => typeof s === 'object') && !walk(x, depth + 1, turned, inFilter, below)) return false;   // a record of the list can hold more
      } else { const within = inFilter || path.some((p) => FILTER.test(bare(p))); if (!walk(x, depth + 1, turned || (within ? path.some(turnsIn) : TURNS.test(k.trim())), within, below || path.some(turnsIn))) return false; }
    }
    return true;
  };
  const withinCaps = walk(value, 0);
  return { withinCaps, bad, tripped, emptyNested, anchored };
}

export function checkLocationBinding({ tool, args, allowed, legacyLocationsEnvSet = false, ...opts }) {
  const kind = classifyCall(tool, args);
  if (kind === 'unguarded') return null;

  // Checked BEFORE the read/write split below, on every guarded call: an unbound registration's
  // READS pass silently (see the `allowed === null` branch), so a registration that migrated
  // GHL_INTERNAL_TOK_FILE but left GHL_LOCATIONS stale would go on refusing writes (already
  // fail-safe) while quietly WIDENING every read from its bound set to the credential's full
  // reach — the exact silent-widening class LEGACY_TOKEN_FILE_ENV exists to catch on the
  // token side. Refused for both reads and writes rather than letting either slip through.
  if (legacyLocationsEnvSet) {
    return fail(
      CODES.LEGACY_LOCATIONS_ENV,
      'GHL_LOCATIONS is set but GHL_INTERNAL_LOCATIONS is not. GHL_LOCATIONS no longer does '
      + 'anything (renamed in 0.43.0), so this registration would silently widen from its bound '
      + 'set to every location this credential reaches on reads, while still refusing writes.',
      LEGACY_LOCATIONS_REMEDIATION,
    );
  }

  const declared = args?.locationId;
  // Absence is not a refusal: search_merge_tags declares locationId optional and makes no gateway
  // call without it.
  const hasDeclared = typeof declared === 'string' && declared.length > 0;

  if (allowed === null) {
    if (kind === 'read') return null;
    return fail(
      CODES.LOCATION_UNBOUND,
      'this registration may not write: it declares no permitted locations'
        + (hasDeclared ? ` (the call targeted ${declared})` : ''),
      bindCommand(hasDeclared ? declared : '<locationId>'),
    );
  }

  // An answer about the whole agency can name other clients without an id, so its address is refused: first, for each method, and with no word that opens it.
  const agencyWide = tool.name === 'raw_request' ? refuseAgencyAnswer(args?.path) : null;
  if (agencyWide) return agencyWide;

  if (hasDeclared && !allowed.has(declared)) {
    return fail(
      CODES.LOCATION_FORBIDDEN,
      `this registration is not permitted to act on ${declared}`,
      'Target an account this registration is bound to. If it should legitimately serve this one, '
      + 'run /uxie-ghl-factory:internal-connect (bind mode) to extend GHL_INTERNAL_LOCATIONS '
      + 'additively — never a bare `claude mcp add`, which rewrites the entry.',
    );
  }

  for (const at of accountArguments(tool)) {
    if (at.length === 1 && at[0] === 'locationId') continue;   // checked above
    const outside = valuesAt(args, at).find((id) => id !== '' && !allowed.has(String(id).trim()));
    if (outside !== undefined) {
      return refuseId(outside, at.join('.'));
    }
  }
  if (kind === 'write' && tool.name !== 'raw_request') {
    const foreign = refuseForeignTargets(args, allowed);
    if (foreign) return foreign;
  }

  if (tool.name === 'raw_request') {
    const path = String(args?.path ?? '');
    const method = String(args?.method ?? 'GET');
    const base = args?.host === 'ai' ? AI_BASE : (opts.base ?? DEFAULT_BASE);
    if (DOT_SEGMENT.test(path.split('?')[0])) {
      return fail(CODES.LOCATION_PATH_REWRITE,
        'the request path contains a relative segment and would resolve to a different target',
        'Send the fully-resolved path. The guard refuses paths it would have to rewrite.');
    }
    let url;
    try { url = new URL(path, base); } catch {
      return fail(CODES.LOCATION_PATH_REWRITE, 'the request path could not be resolved',
        'Send an absolute internal path beginning with /.');
    }
    if (url.origin !== new URL(base).origin) {
      return fail(CODES.LOCATION_PATH_REWRITE,
        'the request path resolves to a different origin',
        'Send an absolute internal path beginning with /.');
    }
    const segs = url.pathname.split('/').filter(Boolean).map(decoded);
    if (isAgencyWideWrite(method, segs)) {
      return fail(CODES.LOCATION_DENYLISTED,
        'this endpoint writes settings across every location under the agency',
        'No per-location binding can sanction an agency-wide write. Make the change per location.');
    }
    let urlAnchored = false;
    // `filter[locationId]` and `locationIds[0]` name an account too.
    const query = [...url.searchParams];
    const typesOf = (type) => query.filter(([name]) => hasPart(name, type)).map(([, v]) => v);
    for (const [key, v] of query) {
      if (bare(key) === 'isglobalselectchecked' && meansYes(v)) return EVERY_ACCOUNT();
      const name = partsOf(key).find((n) => namesAccount(n, typesOf));
      if (name === undefined) continue;
      // HighLevel's own filter form: filterParams[locationId][0][condition]=eq beside filterParams[locationId][0][value]=<id>. The word says how to compare, and only
      // "equal" stays inside the account that the value names (and which is looked at like every other). Any other word can mean all the rest.
      const last = partsOf(key).at(-1), behind = partsOf(key).slice(partsOf(key).indexOf(name) + 1);
      const compares = last !== name && COMPARES.test(bare(last));
      if (partsOf(key).slice(0, partsOf(key).indexOf(name)).some(turnsIn) || (compares ? behind.slice(0, -1) : behind).some((p) => !BEHIND.test(p))) return OTHERS();
      if (compares) { if (isEqual(v)) continue; return OTHERS(); }
      for (const id of textIds(name, v)) {
        if (!always(name) && !looksLikeAccount(id)) continue;
        if (!allowed.has(id)) return fail(CODES.LOCATION_FORBIDDEN,
          `the request targets ${id}, which this registration is not permitted to act on`,
          'Target a permitted account, or rebind the registration.');
        urlAnchored = true;
      }
    }
    // A filter in the address is read by the rule of the body too: rows ({field: "locationId", operator, value}), and a text in JSON.
    const { withinCaps, bad: found } = scanBodyLocations(asBody(query), allowed);
    if (!withinCaps) return fail(CODES.LOCATION_FORBIDDEN, 'the filter in the address is too large to check', 'Send a shorter filter. Nothing was sent.');
    if (found.length) return found[0].everyAccount ? EVERY_ACCOUNT() : found[0].others ? OTHERS() : found[0].unusable ? fail(CODES.LOCATION_FORBIDDEN, 'the filter in the address names the sub-account in a form that this guard cannot read', 'Send the id of the sub-account as a plain text. Nothing was sent.') : refuseId(found[0].id, 'path');
    // The place in the path says it, for every method and also on a route that no catalogue knows. An encoded slash ends a segment
    // too. /google/locations/ holds places at Google.
    const places = segs.flatMap((v) => v.split(/[/;?#]/));
    const afterLocation = places.find((v, i) => i > 0 && isAccountType(places[i - 1]) && bare(places[i - 2] ?? '') !== 'google' && looksLikeAccount(v) && !allowed.has(v.trim()));
    if (afterLocation) {
      return fail(CODES.LOCATION_FORBIDDEN, `the request path targets ${afterLocation}, which this registration is not permitted to act on`,
        'Target a permitted account, or rebind the registration.');
    }
    for (const e of matchTemplates(url.pathname, method, opts.endpoints ?? [])) {
      const isOwnRow = (e.method ?? 'GET') === method;
      // Every spelling of the route, not just the one that survived the catalogue's fold: a segment
      // another tree calls {locationId} is a location whatever this row calls it, and reading only
      // the canonical path turned a guard that failed closed on /lists/dynamic/{foreign} into one
      // that allowed it.
      const templates = [e.path ?? '', ...(e.aka ?? [])];
      for (const i of templates.flatMap((t) => locationPositions(t))) {
        const v = segs[i];
        if (v && !allowed.has(v) && (isOwnRow || looksLikeAccount(v))) return fail(CODES.LOCATION_FORBIDDEN,
          `the request path targets ${v}, which this registration is not permitted to act on`,
          'Target a permitted account, or rebind the registration.');
        if (v && allowed.has(v)) urlAnchored = true;
      }
    }

    let body = args?.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = undefined; } }
    if (body !== undefined) {
      const { withinCaps, bad, tripped, emptyNested, anchored } = scanBodyLocations(body, allowed);
      // NAME the limit and NAME the way through. The old message said only that the body was "too
      // large or too deeply nested", which is true and useless: a caller on a live client build
      // read it as a blanket size ceiling on the typed rail, concluded the MCP could not carry a
      // funnel page write, and dropped to direct token-id calls OUTSIDE the server. The guard did
      // not prevent an unvouched write — it relocated one somewhere with no guard at all, and the
      // caller never realised that was the trade they had made.
      //
      // The way through always exists: this scan only ever inspects `args.body`, and raw_request is
      // the only tool that HAS an args.body. Every typed tool builds its own body and never reaches
      // this cap, so the fix is a typed tool, not a smaller payload.
      if (!withinCaps) {
        const limit = tripped === 'depth'
          ? `nesting deeper than ${MAX_DEPTH} levels`
          : `more than ${MAX_NODES.toLocaleString('en-US')} nodes`;
        return fail(CODES.VALIDATION_FAILED,
          `the request body has ${limit}, which is past what the account-reference scan can vouch for — `
          + 'so this raw_request is refused rather than sent unchecked',
          'This is a limit on what raw_request can be CHECKED for, not a limit on what this server can '
          + 'write. Use the typed tool for this surface — a typed tool builds its own body and never '
          + 'reaches this scan, so a page, workflow or course of any size goes through it. '
          + 'search_endpoints names the covering tool in `coveredBy`. Do NOT work around this by '
          + 'calling the API directly: that sends the same body with no location guard at all.');
      }
      if (bad.length) {
        const first = bad[0];
        if (first.everyAccount) return EVERY_ACCOUNT();
        if (first.others) return OTHERS();
        return first.unusable
          ? fail(CODES.LOCATION_FORBIDDEN,
              'the request body carries a locationId that is not a string or list of strings',
              'Send locationId as a string. The guard cannot check any other shape.')
          : fail(CODES.LOCATION_FORBIDDEN,
              `the request body targets ${first.id}, which this registration is not permitted to act on`,
              'Target a permitted account, or rebind the registration.');
      }
      if (emptyNested && !anchored && !urlAnchored) {
        return fail(CODES.LOCATION_FORBIDDEN,
          'the request body carries only empty location ids, and no permitted location anchors the request',
          'Put the permitted locationId in the body, the query or the path. An empty id names no account.');
      }
    }
  }

  return null;
}
