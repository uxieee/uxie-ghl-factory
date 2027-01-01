// Snapshots: the agency-scoped capture surface, and the four calls that do something other than
// what their name suggests.
//
// This surface is different in kind from every other one the plugin touches. It is AGENCY-scoped,
// not sub-account scoped: a mistake is not confined to one location. And three of its traps are
// silent — they answer 200 and produce a snapshot that is wrong rather than an error you can see:
//
//   1. /snapshots/create captures a category you OMIT, whole. The appengine create excludes it.
//   2. A refresh with `extras: {}` re-captures the whole account, silently replacing a curated
//      snapshot with everything.
//   3. A bad id, a bad category or a mismatched location_id gives 200 and an EMPTY snapshot.
//      Nothing is validated and nothing is reported.
//   4. The conflicts endpoint refuses the key names the UI itself displays.
//
// Corpus: knowledge/corpus/platform/20-api/snapshots-authoring.md (the write half, proven-live
// 2026-09-07 from the snapshotsApp remote's public source maps) and snapshots.md (the read half).

/** Agency-scoped routes take ?companyId=. It is NOT in the JWT — resolve it from the location. */
export async function resolveCompanyId(gw, locationId) {
  if (typeof gw.companyId === 'string' && gw.companyId) return gw.companyId;
  const r = await gw.call('GET', `/locations/${encodeURIComponent(locationId)}`);
  if (!r.ok) return null;
  const id = (r.json?.location ?? r.json ?? {}).companyId;
  return typeof id === 'string' && id ? id : null;
}

/**
 * The agency's own sub-accounts, exactly as the push wizard offers them: `GET /snapshots/locations/{companyId}`
 * ({ data: [{ id, locationName, deleted }], meta: { hasNext } }), walked page by page. A push queues ANY target id it
 * is given, so this list is the only thing standing between a mistyped id and a client account.
 * Returns { locations: [{ id, name }] } or { failure: { status, json } } — a list that cannot be read in full is a
 * failure, never a short list (a short list would turn a real target into "unknown", and an empty one into "all unknown").
 */
export async function listAgencyLocations(gw, companyId, { pageSize = 100, maxPages = 50 } = {}) {
  const locations = [];
  let skip = 0;
  for (let page = 0; page < maxPages; page++) {
    const r = await gw.call('GET', `/snapshots/locations/${encodeURIComponent(companyId)}?limit=${pageSize}&skip=${skip}`);
    if (!r.ok) return { failure: { status: r.status, json: r.json } };
    const rows = Array.isArray(r.json?.data) ? r.json.data : null;
    if (!rows) return { failure: { status: r.status, json: r.json } };
    for (const row of rows) {
      const id = row?.id ?? row?._id;
      if (id && row.deleted !== true) locations.push({ id: String(id), name: row.locationName ?? row.name ?? null });
    }
    if (!r.json?.meta?.hasNext || rows.length === 0) return { locations };
    skip += rows.length;
  }
  return { failure: { status: 0, json: { message: `the agency's sub-account list ran past ${maxPages} pages` } } };
}

/**
 * Split the requested target ids into the ones the agency owns (with their names, in the order asked) and the ones it
 * does not. A repeated id is reported once in `resolved`.
 */
export function resolveTargets(ids, locations) {
  const byId = new Map((locations ?? []).map((l) => [l.id, l]));
  const resolved = []; const unknown = []; const seen = new Set();
  for (const id of ids ?? []) {
    if (seen.has(id)) continue;
    seen.add(id);
    const hit = byId.get(id);
    if (hit) resolved.push({ id: hit.id, name: hit.name }); else unknown.push(id);
  }
  return { resolved, unknown };
}

/**
 * Flatten a preFetchAssets response into `{category: Set(id)}`.
 * The shape varies per category, so every plausible id key is accepted rather than assuming one —
 * an id this misses would be reported as unknown, which is a refusal on a valid asset.
 */
export function manifestIndex(prefetch) {
  const out = {};
  const idOf = (row) => (typeof row === 'string' ? row : (row?.id ?? row?._id ?? row?.value ?? null));
  const walk = (node, category) => {
    if (Array.isArray(node)) {
      for (const row of node) {
        const id = idOf(row);
        if (id) (out[category] ??= new Set()).add(String(id));
        // Workflow folders nest inside `workflow`; field folders inside `custom_fields`.
        if (row && typeof row === 'object') {
          for (const [k, v] of Object.entries(row)) if (Array.isArray(v)) walk(v, category);
        }
      }
      return;
    }
    if (node && typeof node === 'object') for (const [k, v] of Object.entries(node)) walk(v, category ?? k);
  };
  const root = prefetch?.data ?? prefetch ?? {};
  for (const [category, node] of Object.entries(root)) walk(node, category);
  return out;
}

/**
 * Check a requested `selectedAssets` against the account's own manifest.
 * This is the ONLY thing that catches trap 3 before the write: an unknown id is accepted with a
 * 200 and silently produces an empty snapshot.
 */
export function checkSelection(selectedAssets, index, knownCategories) {
  const unknownCategories = [];
  const unknownIds = [];
  let requested = 0;
  for (const [category, ids] of Object.entries(selectedAssets ?? {})) {
    if (knownCategories && knownCategories.size && !knownCategories.has(category)) unknownCategories.push(category);
    const have = index[category];
    for (const id of (Array.isArray(ids) ? ids : [])) {
      requested += 1;
      // No manifest for the category means it could not be checked, not that the id is wrong.
      if (have && !have.has(String(id))) unknownIds.push(`${category}/${id}`);
    }
  }
  return { requested, unknownCategories, unknownIds };
}

/**
 * What the stored snapshot actually carries, against what was asked for. Trap 3's only detector
 * after the fact: the create returns 200 either way.
 */
export function diffStored(requested, storedIndex) {
  const missing = [];
  for (const [category, ids] of Object.entries(requested ?? {})) {
    const have = storedIndex[category];
    for (const id of (Array.isArray(ids) ? ids : [])) {
      if (!have || !have.has(String(id))) missing.push(`${category}/${id}`);
    }
  }
  return missing;
}

/** The conflicts endpoint's real key names. The ones the UI shows answer 400 ["Required","Required"]. */
export const CONFLICT_KEYS = { locations: 'selectedLocationIds', assets: 'selectedSnapshotAssets' };
export const CONFLICT_UI_KEYS = { locations: 'locationIds', assets: 'selectedAssets' };

// ---------------------------------------------------------------------------------------------
// Loading a snapshot into sub-accounts (the "push").
//
// This is the most dangerous call the plugin can make, and the danger is not the endpoint — it is
// the shape of the request. Two proven behaviours make the obvious implementation harmful:
//
//   1. Loaded workflows arrive PUBLISHED when the source workflow is published. On 2026-09-08 a
//      load put 26 workflows live on an account taking roughly 230 enrollments a week. Nothing in
//      the response says so: the push answers 201 "queued".
//   2. The wizard's Assets step renders NO Workflows row, while the push body it sends carries
//      every workflow id in the snapshot. A tool built by mirroring the UI ships workflows nobody
//      chose. So `assets` here is REQUIRED and explicit — never inferred, never defaulted to
//      "everything in the snapshot".
//
// Corpus: platform/20-api/snapshots-authoring.md, platform/40-rules/snapshot-carry-matrix.md.

/** Every category the push body carries. Absent categories are NOT loaded; empty arrays are sent. */
export const PUSH_CATEGORIES = Object.freeze([
  'agent_studio', 'teams', 'calendars', 'campaigns', 'chat_widget', 'custom_fields', 'custom_values',
  'folders', 'knowledge_bases', 'membership_offers', 'membership_products', 'pipelines',
  'sectionTemplates', 'social_planner', 'surveys', 'tags', 'text_templates', 'links', 'triggers',
  'workflow',
]);

/**
 * Build the push body.
 *
 * The target location id appears in THREE places — inside `selectedLocationsData.<tab>`, in the
 * top-level `selectedLocationIds`, and as the KEY of `skipData`. Getting one of them wrong is not
 * an error, it is a load that targets the wrong set, so they are derived from one argument here
 * rather than passed separately.
 *
 * Every category is present, empty arrays included, exactly as the wizard sends it.
 */
export function buildPushBody(targetLocationIds, selectedAssets, { overwriteConflicts = false } = {}) {
  const targets = [...targetLocationIds];
  const assets = {};
  for (const c of PUSH_CATEGORIES) assets[c] = [...(selectedAssets?.[c] ?? [])];
  // A category the caller named that is not in the wizard's list is still sent: the vocabulary is
  // GHL's, and silently dropping a category would be the same class of bug as inventing one.
  for (const [c, ids] of Object.entries(selectedAssets ?? {})) if (!(c in assets)) assets[c] = [...ids];
  const tab = (ids) => ({
    selectedLocationIds: ids,
    excludedLocationIds: [],
    isGlobalSelectChecked: false,
    selectedLocationsCount: ids.length,
  });
  return {
    selectedSnapshotAssets: assets,
    snapshotType: 'own',
    selectedLocationsData: { all: tab([]), available: tab(targets), linked: tab([]) },
    selectedLocationIds: targets,
    globalLocationConflictSelect: false,
    shouldOverwriteAllConflicts: overwriteConflicts,
    skipData: Object.fromEntries(targets.map((id) => [id, { assets: {}, skipAllConflicts: false }])),
  };
}

// ---------------------------------------------------------------------------------------------
// Reads. Paths and body shapes as read live on 2026-12-01 and 2026-12-02, all on the backend host.
// Each row mapper names the fields it returns: a share row can carry fields nobody asked to see.

const q = (o) => new URLSearchParams(o).toString();
const seg = (s) => encodeURIComponent(s);

/** The account from which a snapshot was made: HighLevel writes it as location_id, locationId or sourceLocationId, and the three count as the same. Two different ones: nobody knows which, so it is none of ours. */
const sourcesOf = (s) => [...new Set(['location_id', 'locationId', 'sourceLocationId', 'source_location_id'].map((k) => s?.[k]).filter((v) => typeof v === 'string' && v !== ''))];
const ownRow = (s) => ({
  id: s.id ?? s._id ?? null,
  name: s.name ?? null,
  status: s.status ?? null,
  locationId: sourcesOf(s).join(',') || null,
  updatedAt: s.updatedAt ?? s.dateUpdated ?? null,
});

/** One list per tab of the Account Snapshots screen. `rows` returns null when the body carries no list. */
export const SNAPSHOT_LISTS = Object.freeze({
  own: {
    path: ({ companyId, skip, limit }) => `/snapshots/v2/${seg(companyId)}?${q({ companyId, skip, limit, type: 'own' })}`,
    rows: (j) => j?.snapshots ?? j?.data ?? (Array.isArray(j) ? j : null),
    row: ownRow,
  },
  imported: {
    path: ({ companyId, skip, limit }) => `/snapshots/v2/${seg(companyId)}?${q({ companyId, skip, limit, type: 'imported' })}`,
    rows: (j) => j?.snapshots ?? null,
    row: ownRow,
  },
  shared: {
    path: ({ companyId, skip, limit }) => `/snapshots/list/share-accounts/v2?${q({ companyId, skip, limit, sort_by: 'name', order: 'asc' })}`,
    rows: (j) => j?.shareAccounts ?? null,
    row: (s) => ({
      id: s.snapshotId ?? null,
      shareId: s._id ?? null,
      name: s.name ?? null,
      status: s.status ?? null,
      locationId: sourcesOf(s).join(',') || null,
      type: s.type ?? null,
      version: s.snapshotVersion ?? s.version ?? null,
      updatedAt: s.updatedAt ?? s.dateUpdated ?? null,
    }),
  },
  templates: {
    path: ({ companyId, skip, limit }) => `/snapshots/snapshot-templates/list-v2?${q({ companyId, skip, limit, sort_by: 'name', order: 'asc' })}`,
    rows: (j) => j?.data ?? null,
    row: (s) => ({
      id: s.snapshotId ?? null,
      templateId: s._id ?? null,
      name: s.name ?? null,
      category: s.category ?? null,
      overview: s.overview ?? null,
      version: s.version ?? null,
      updatedAt: s.updatedAt ?? null,
    }),
  },
});

/** For a server that is bound to sub-accounts: a row that does not name one of them as its source keeps its id and its state, and loses the name and the account.
 *  otherAccount: true, or 'nobody knows' when the row names no account at all. `name`: the exact name that the owner gave: who knows it already may see which row it is.
 *  The gallery of templates belongs to no client and does not come here. */
export function hideOtherAccounts(rows, allowed, name) {
  if (!allowed) return { rows, hidden: 0 };
  const isAsked = (row) => typeof name === 'string' && name.trim() !== '' && row.name === name;
  const shown = rows.map((row) => (allowed.has(row.locationId) ? row : { ...row, name: isAsked(row) ? row.name : null, locationId: null, otherAccount: row.locationId ? true : 'nobody knows' }));
  return { rows: shown, hidden: shown.filter((row) => row.otherAccount).length };
}

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), isOurs = (row, allowed) => { const from = sourcesOf(row); return from.length > 0 && from.every((id) => allowed.has(id)); };
/** All that goes out about a snapshot that does not say that it was made from one of our accounts: its id, its state, its version and its days. Each value has to read like one: a name does not get through in them. */
const IDS = (v) => typeof v === 'string' && /^(?=.*\d)[\w-]{1,64}$/.test(v), WORD = (v) => typeof v === 'string' && /^[a-z][a-z_-]{0,39}$/i.test(v) && !/\s/.test(v), DAY = (v) => (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}(?:T[\d:.]+(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(v));
const STATES = new Set(['completed', 'complete', 'done', 'success', 'processing', 'in_progress', 'in-progress', 'inprogress', 'pending', 'queued', 'started', 'created', 'ready', 'live', 'active', 'inactive', 'draft', 'published', 'archived', 'deleted', 'failed', 'error', 'cancelled']);
const STATE = (v) => WORD(v) && STATES.has(v.toLowerCase()), NUMBER = (v) => typeof v === 'number' || (typeof v === 'string' && /^\d{1,6}(?:\.\d{1,6}){0,3}$/.test(v));
const SAFE = { id: IDS, _id: IDS, snapshotId: IDS, status: STATE, state: STATE, version: NUMBER, snapshotVersion: NUMBER, createdAt: DAY, updatedAt: DAY, dateAdded: DAY, dateUpdated: DAY };
/** One record of a snapshot, as it may go out on a server that is bound to sub-accounts (`allowed`). */
export function safeSnapshot(row, allowed) {
  if (!allowed || !isMap(row) || isOurs(row, allowed)) return row; const state = row.dehydrationStatus?.state;
  return { ...Object.fromEntries(Object.entries(SAFE).filter(([k, is]) => Object.hasOwn(row, k) && is(row[k])).map(([k]) => [k, row[k]])), ...(STATE(state) ? { dehydrationStatus: { state } } : {}), name: null, locationId: null, otherAccount: sourcesOf(row).length ? true : 'nobody knows' };
}
/** The same for a raw answer, at any depth: a record with a name that does not say that it was made from one of our accounts. `parts`: the answer lists what one snapshot holds, so
 *  a name is that of a part, and only the name of the snapshot itself counts. */
export function safeSnapshots(json, allowed, parts = false) {
  let hidden = 0; const NAME = parts ? /^snapshot_?(?:name|title|label|description)$/i : /(?:name|title|titledata|label|description)$/i, LIST = /snapshots?$|share_?accounts?$|^(?:rows|data|items|list|results)$/i, says = (v) => (typeof v === 'string' ? v.trim() !== '' : isMap(v) || Array.isArray(v));
  const visit = (v) => { if (Array.isArray(v)) return v.map(visit); if (!isMap(v)) return v; if (isOurs(v, allowed)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Array.isArray(x) && LIST.test(k) ? visit(x) : x]));      // a list of snapshots can stand beside our own account
    if (!Object.entries(v).some(([k, x]) => NAME.test(k) && says(x))) return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, visit(x)])); hidden += 1;
    return parts ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, NAME.test(k) ? null : visit(x)])) : safeSnapshot(v, allowed); };
  const shown = visit(json); return hidden ? (isMap(shown) ? { ...shown, hiddenOutsideBinding: hidden } : { rows: shown, hiddenOutsideBinding: hidden }) : json;
}

/** The details drawer, one GET per item asked for. */
export const SNAPSHOT_INCLUDES = Object.freeze({
  details: {
    path: (id, companyId) => `/snapshots/snapshotDetails/${seg(id)}?${q({ companyId })}`,
    // assetDataPaths are internal storage paths: nothing a caller can use.
    shape: (j) => { const { assetDataPaths, ...rest } = j ?? {}; return rest; },
  },
  versions: {
    path: (id, companyId) => `/snapshots/snapshot-versions/${seg(id)}?${q({ companyId, page: '1', limit: '20' })}`,
    shape: (j) => ({
      total: j?.total ?? null,
      items: (j?.items ?? []).map((v) => ({ id: v._id ?? null, version: v.version ?? null, updateSummary: v.updateSummary ?? null, createdAt: v.createdAt ?? null })),
    }),
  },
  restricted: {
    path: (id, companyId) => `/snapshots/${seg(id)}/restricted-assets?${q({ companyId })}`,
    shape: (j) => j,
  },
  dependencies: {
    path: (id, companyId) => `/snapshots/snapshot-asset-dependencies/${seg(id)}/graph?${q({ companyId })}`,
    shape: (j) => j,
  },
});

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const list = (v) => (Array.isArray(v) ? v : null);

/**
 * Where a snapshot went and how a load stands. `needs` are the ids the route cannot do without.
 * `shape` returns null when the body does not carry what the route answered live, so it is never read as "empty".
 */
const BATCH_FIELDS = ['_id', 'snapshotId', 'status', 'snapshotVersion', 'compiledTitleData', 'totalLocations',
  'completedLocations', 'failedLocations', 'totalProcessed', 'createdAt', 'updatedAt'];

export const SNAPSHOT_LOADS = Object.freeze({
  targets: {
    needs: ['snapshotId'],
    rowLocation: 'id',
    path: (a) => `/snapshots/locations/${seg(a.companyId)}?${q({ snapshotId: a.snapshotId, companyId: a.companyId, skip: a.skip, limit: a.limit })}`,
    shape: (j) => list(j?.data) && ({
      rows: j.data.map((r) => ({ id: r.id ?? r._id ?? null, name: r.locationName ?? null, deleted: r.deleted ?? null, isLinked: r.isLinked ?? null })),
      total: j.meta?.itemCount ?? null,
      hasNext: j.meta?.hasNext ?? null,
    }),
    note: 'This list includes the snapshot\'s own source sub-account, so it is not the list of valid targets.',
  },
  in_progress: {
    needs: ['snapshotId'],
    path: (a) => `/snapshots/snapshot-push/${seg(a.snapshotId)}/push-in-progress?${q({ companyId: a.companyId })}`,
    shape: (j) => (typeof j?.inProgress === 'boolean' ? { inProgress: j.inProgress } : null),
    note: 'inProgress:false does not show that a load has landed. Read the target itself: a loaded workflow can arrive after the other assets.',
  },
  linked: {
    needs: ['snapshotId'],
    rowLocation: 'locationId',
    maxLimit: 50,   // read live 2026-12-03: more answers 400 "take must not be greater than 50"
    path: (a) => `/snapshots/location-assets/${seg(a.snapshotId)}?${q({ companyId: a.companyId, page: a.page, take: a.limit, q: '' })}`,
    shape: (j) => list(j?.data) && ({
      rows: j.data.map((r) => ({ snapshotStatusId: r._id ?? null, locationId: r.locationId ?? null, name: r.locationName ?? null, isEnabled: r.isEnabled ?? null })),
      meta: j.meta ?? null,
    }),
    note: 'Pass a row\'s snapshotStatusId to what:"linked_versions".',
  },
  linked_versions: {
    needs: ['snapshotId', 'snapshotStatusId'],
    path: (a) => `/snapshots/location-assets/${seg(a.snapshotId)}/assets-list?${q({ companyId: a.companyId, snapshotStatusId: a.snapshotStatusId })}`,
    shape: (j) => (j?.snapshotAssets ? pick(j, ['snapshotAssets', 'selectedAssets']) : null),
  },
  batches: {
    needs: ['snapshotId'],
    path: (a) => `/snapshots/push-batch/v2/${seg(a.snapshotId)}/batches?${q({ companyId: a.companyId, skip: a.skip, limit: a.limit, sortOrder: 'desc' })}`,
    shape: (j) => list(j?.batches) && ({
      rows: j.batches.map((b) => ({
        batchId: b._id ?? null, status: b.status ?? null, version: b.snapshotVersion ?? null,
        ...pick(b, ['totalLocations', 'completedLocations', 'failedLocations', 'totalProcessed', 'createdAt']),
      })),
      total: j.totalCount ?? null,
    }),
    note: 'Pass a row\'s batchId to what:"batch".',
  },
  batch: {
    needs: ['batchId'],
    path: (a) => `/snapshots/push-batch/${seg(a.batchId)}?${q({ companyId: a.companyId })}`,
    // Named fields only: a push batch is agency-wide, and a field added later could name another account.
    shape: (j) => (j?._id ? { batch: pick(j, BATCH_FIELDS) } : null),
  },
  by_location: {
    needs: ['targetLocationId'],
    path: (a) => `/snapshots/locations/${seg(a.targetLocationId)}/snapshot-history?${q({ companyId: a.companyId, page: a.page, limit: a.limit, query: '' })}`,
    shape: (j) => list(j?.data) && ({ rows: j.data, meta: j.meta ?? null }),
  },
  status_history: {
    needs: ['snapshotId', 'targetLocationId'],
    path: (a) => `/snapshots/snapshot-status/${seg(a.snapshotId)}/location/${seg(a.targetLocationId)}/history?${q({ companyId: a.companyId, limit: a.limit })}`,
    shape: (j) => list(j?.data) && ({ rows: j.data, meta: j.meta ?? null }),
  },
});

/** Drop categories that name no id: they select nothing, and a refresh body should show only what it captures. */
export function withoutEmptyCategories(selectedAssets) {
  return Object.fromEntries(Object.entries(selectedAssets ?? {}).filter(([, ids]) => Array.isArray(ids) && ids.length > 0));
}

/**
 * What a snapshot holds after a refresh, against what was selected.
 * `extra` is an asset nobody selected (in any category); `notSeen` is a selected id the contents do not show yet;
 * `notChecked` are selected categories the contents read does not return at all.
 */
export function compareContents(selectedAssets, contents) {
  const extra = [];
  const notSeen = [];
  const notChecked = [];
  const held = {};
  for (const [category, rows] of Object.entries(contents ?? {})) {
    if (!Array.isArray(rows)) continue;
    held[category] = new Set(rows.map((r) => String(r?.id ?? r?._id ?? r)));
    const wanted = new Set((selectedAssets?.[category] ?? []).map(String));
    for (const id of held[category]) if (!wanted.has(id)) extra.push(`${category}/${id}`);
  }
  for (const [category, ids] of Object.entries(selectedAssets ?? {})) {
    if (!held[category]) { notChecked.push(category); continue; }
    for (const id of ids) if (!held[category].has(String(id))) notSeen.push(`${category}/${id}`);
  }
  return { extra: extra.sort(), notSeen, notChecked };
}

/** Categories the caller actually asked to load — the ones with at least one id. */
export function nonEmptyCategories(selectedAssets) {
  return Object.entries(selectedAssets ?? {})
    .filter(([, ids]) => Array.isArray(ids) && ids.length > 0)
    .map(([c]) => c);
}

/**
 * One own snapshot by id, reading every page of the list. `absent` is only returned once the whole list was read, so it can
 * stand as proof that a delete happened. Imported and shared snapshots are other lists and are never found here.
 */
export async function findOwnSnapshot(gw, companyId, snapshotId, { pageSize = 100, maxPages = 50 } = {}) {
  let seen = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const r = await gw.call('GET', SNAPSHOT_LISTS.own.path({ companyId, skip: String(seen), limit: String(pageSize) }));
    if (!r.ok) return { failed: r };
    const rows = SNAPSHOT_LISTS.own.rows(r.json);
    if (!Array.isArray(rows)) return { badBody: r.status };
    const found = rows.map(SNAPSHOT_LISTS.own.row).find((row) => row.id === snapshotId);
    if (found) return { found };
    seen += rows.length;
    const total = r.json?.totalCount;
    if (typeof total === 'number' ? seen >= total : rows.length < pageSize) return { absent: true };
    if (rows.length === 0) break;
  }
  return { incomplete: true };
}

/** Why a manage_snapshot call's arguments do not fit its action, or null. Checked before anything is read. */
export function manageArgsProblem({ action, expectedName, newName, assetStatus }) {
  if (!String(expectedName ?? '').trim()) return 'expectedName is required: the snapshot is only touched when its id and name both match';
  const flags = Object.values(assetStatus ?? {}).some((ids) => Object.keys(ids ?? {}).length > 0);
  if (action === 'rename') {
    if (assetStatus !== undefined) return 'rename takes newName only, not assetStatus';
    if (!String(newName ?? '').trim()) return 'rename needs a non-empty newName';
    if (newName === expectedName) return 'newName is the current name';
    return null;
  }
  if (action === 'set_asset_status') {
    if (newName !== undefined) return 'set_asset_status takes assetStatus only, not newName';
    return flags ? null : 'set_asset_status needs assetStatus: {category: {assetId: true|false}}';
  }
  if (action === 'delete') {
    return newName === undefined && assetStatus === undefined ? null : 'delete takes no newName or assetStatus';
  }
  return `unknown action: ${action}`;
}

/**
 * Where an asset-status map differs from what was asked. A requested id must be stored as asked; any other id must read as
 * before, where an id with no entry counts as true (the app's own default).
 */
export function assetStatusDrift({ before, requested, after }) {
  const mismatched = [];
  const otherChanged = [];
  for (const [category, ids] of Object.entries(requested)) {
    for (const [id, value] of Object.entries(ids)) if (after?.[category]?.[id] !== value) mismatched.push(`${category}/${id}`);
  }
  const categories = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const category of categories) {
    const ids = new Set([...Object.keys(before?.[category] ?? {}), ...Object.keys(after?.[category] ?? {})]);
    for (const id of ids) {
      if (requested[category] && Object.hasOwn(requested[category], id)) continue;
      if ((before?.[category]?.[id] ?? true) !== (after?.[category]?.[id] ?? true)) otherChanged.push(`${category}/${id}`);
    }
  }
  return { mismatched, otherChanged };
}
