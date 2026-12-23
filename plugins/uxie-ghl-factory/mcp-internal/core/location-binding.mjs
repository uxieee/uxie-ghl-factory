// ONE GHL LOGIN SERVES MANY CLIENT SUB-ACCOUNTS. The JWT carries no location claim (spec P5), so
// the credential cannot distinguish them: 39 tools take `locationId` as a free string, 17 declare a
// non-GET capability, and nothing else stands between one client's account and another's. This
// module is that boundary.
//
// It is pure and takes the permitted set as an argument so it can be tested without a server, an
// env var, or a browser.
import { fail, CODES } from './errors.mjs';

// `null` means UNBOUND, which is not the same as "permits nothing" — see checkLocationBinding.
// Empty and whitespace-only strings are unset, not an empty allowlist: a registration that sets
// GHL_INTERNAL_LOCATIONS="" has said nothing, not "permit no locations".
export function parseAllowedLocations(raw) {
  if (typeof raw !== 'string') return null;
  const ids = raw.split(',').map((s) => s.trim()).filter(Boolean);
  return ids.length ? new Set(ids) : null;
}

// THE NAMES THAT STAND FOR A SUB-ACCOUNT, one list for the query, the body and the arguments of every tool. Each one was seen in
// the endpoint catalogue, in a capture or in a tool of ours. Compared without letter case and without `_`, because a server that
// reads `LocationId` as `locationId` must not find an account that this guard did not see.
// Left out on purpose: `excludedLocationIds` (what a push leaves out), `gmbLocationId` (a place at Google), `companyId` (an agency:
// the allowed set holds sub-accounts and says nothing about it).
const bare = (name) => String(name).toLowerCase().replace(/[^a-z0-9]/g, '');
const ACCOUNT_NAMES = new Set(['locationId', 'locationIds', 'locations', 'subLocationId', 'subAccountId', 'subAccountIds',
  'selectedLocationId', 'selectedLocationIds', 'targetLocationId', 'targetLocationIds', 'sourceLocationId'].map(bare));
// Two names say in a second field WHAT they name. `altId` is a sub-account when altType is location or is missing, and else a
// calendar or an agency. `entityId` is one only when entityType says so.
const TYPED_NAMES = new Map([['altid', { type: 'alttype', alone: true }], ['entityid', { type: 'entitytype', alone: false }]]);
const isAccountType = (v) => /^(location|subaccount)s?$/.test(bare(v));
/** @param typesOf (name of the second field) → its values beside this name */
function namesAccount(name, typesOf = () => []) {
  const typed = TYPED_NAMES.get(bare(name));
  if (!typed) return ACCOUNT_NAMES.has(bare(name));
  const types = typesOf(typed.type).flat().filter((t) => t !== undefined && t !== null && t !== '');
  return types.length ? types.some((t) => (typeof t === 'string' ? isAccountType(t) : typed.alone)) : typed.alone;
}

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
function valuesAt(v, [key, ...rest]) {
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
// `get_studio_preview` was investigated and EXCLUDED: its POST `/sandbox` route provisions
// (creates) a sandbox when one isn't ready, so it is a write despite reading like a preview.
export function classifyCall(tool, args) {
  if (!declaresLocation(tool)) return 'unguarded';
  if (tool.name === 'raw_request') return (args?.method ?? 'GET') === 'GET' ? 'read' : 'write';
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
  // The best literal count is computed across ALL methods, then only same-method rows that tie it
  // are kept. Scoring within one method first would miss a literal row that exists under another:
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
    if ((e.method ?? 'GET') === method) scored.push({ e, literals });
  }
  return scored.filter((s) => s.literals === globalBest).map((s) => s.e);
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
  const walk = (v, depth) => {
    if (bad.length) return true;
    if (depth > MAX_DEPTH) { tripped ??= 'depth'; return false; }
    if (++nodes > MAX_NODES) { tripped ??= 'nodes'; return false; }
    if (Array.isArray(v)) return v.every((x) => walk(x, depth + 1));
    if (!v || typeof v !== 'object') return true;
    for (const [k, x] of Object.entries(v)) {
      if (namesAccount(k, (type) => Object.keys(v).filter((n) => bare(n) === type).map((n) => v[n]))) {
        if (TYPED_NAMES.has(bare(k)) && (x === null || x === '')) continue;   // names nobody
        // The array branch below inspects x's elements without recursing through walk() -- count
        // them against the same node budget here, or an array at a matched key scans uncapped.
        if (Array.isArray(x) && (nodes += x.length) > MAX_NODES) { tripped ??= 'nodes'; return false; }
        const values = typeof x === 'string' ? [x] : (Array.isArray(x) && x.every((s) => typeof s === 'string') ? x : descriptorLocations(x));
        if (values === null) { bad.push({ unusable: true }); return true; }
        for (const id of values) {
          if (id === '' && depth > 0) { emptyNested++; continue; }
          if (!allowed.has(id)) { bad.push({ id }); return true; }
          anchored = true;
        }
      } else if (!walk(x, depth + 1)) return false;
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
      return fail(
        CODES.LOCATION_FORBIDDEN,
        `this registration is not permitted to act on ${outside} (argument ${at.join('.')})`,
        'Name only accounts this registration is bound to. If it should legitimately serve this one, run '
        + '/uxie-ghl-factory:internal-connect (bind mode) to extend GHL_INTERNAL_LOCATIONS additively. Nothing was read or sent.',
      );
    }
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
    const segs = url.pathname.split('/').filter(Boolean);
    if (isAgencyWideWrite(method, segs.map(decoded))) {
      return fail(CODES.LOCATION_DENYLISTED,
        'this endpoint writes settings across every location under the agency',
        'No per-location binding can sanction an agency-wide write. Make the change per location.');
    }
    let urlAnchored = false;
    // `filter[locationId]` and `locationIds[0]` name an account too, and a list can stand in one value: `a,b` or `["a","b"]`.
    const query = [...url.searchParams].map(([key, v]) => [key.split(/[[\]]+/).filter(Boolean), v]);
    const typesOf = (type) => query.filter(([names]) => names.some((n) => bare(n) === type)).map(([, v]) => v);
    for (const [names, v] of query) {
      const name = names.find((n) => namesAccount(n, typesOf));
      if (name === undefined || (v === '' && TYPED_NAMES.has(bare(name)))) continue;
      for (const id of /s$/.test(bare(name)) ? v.split(/[\s,"[\]]+/).filter(Boolean) : [v]) {
        if (!allowed.has(id)) return fail(CODES.LOCATION_FORBIDDEN,
          `the request targets ${id}, which this registration is not permitted to act on`,
          'Target a permitted account, or rebind the registration.');
        urlAnchored = true;
      }
    }
    for (const e of matchTemplates(url.pathname, method, opts.endpoints ?? [])) {
      // Every spelling of the route, not just the one that survived the catalogue's fold: a segment
      // another tree calls {locationId} is a location whatever this row calls it, and reading only
      // the canonical path turned a guard that failed closed on /lists/dynamic/{foreign} into one
      // that allowed it.
      const templates = [e.path ?? '', ...(e.aka ?? [])];
      for (const i of templates.flatMap((t) => locationPositions(t))) {
        const v = segs[i];
        if (v && !allowed.has(v)) return fail(CODES.LOCATION_FORBIDDEN,
          `the request path targets ${v}, which this registration is not permitted to act on`,
          'Target a permitted account, or rebind the registration.');
        if (v) urlAnchored = true;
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
