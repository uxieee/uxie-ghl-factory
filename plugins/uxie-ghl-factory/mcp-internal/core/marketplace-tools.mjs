// W9 phase 2 (marketplace-apps E axis, p2b-w2-mkt-gaps): the app-store READS. Five tools, all GET, all on the backend host.
// Each route and parameter set below is the one the 2026-12-01 R/R2 runs sent live (knowledge corpus
// marketplace-apps/20-api: browse-and-app-reads, installed-private-and-agency-reads). Nothing here writes: install,
// uninstall, update, connect, billing and review sends are a non-goal, and the private-integration writes (create,
// edit, rotate, delete) are not proven (plan X2). Same seam pattern as platform-tools.mjs: tools.mjs spreads
// makeMarketplaceTools; handlers read h.makeGw.
//
// Secrets: a private-integration row carries its live key (`activeToken`), and an app record carries client keys and
// auth headers. A row is PICKED field by field, never passed through, and the result is scrubbed once more by key name,
// so a field the app adds later cannot leak by default.
//
// Not the same as list_marketplace_apps: that tool reads the workflow builder's trigger/action modules (services host,
// /marketplace/core/search/module). These read the app store the sub-account's Marketplace screen shows.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { resolveCompanyId } from './snapshots.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SERVICES = 'https://services.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SECRET_KEY = /secret|passw|authoriz|tokens?$|api[-_]?key|private[-_]?key|credential/i;

const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
// drop any property whose NAME looks like a secret, at every depth
export function scrub(v) {
  if (Array.isArray(v)) return v.map(scrub);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_KEY.test(k)).map(([k, x]) => [k, scrub(x)]));
  return v;
}

function checkIds(args, ...names) {
  for (const n of ['locationId', ...names]) {
    if (n !== 'locationId' && args[n] === undefined) continue;
    if (!SAFE_ID.test(String(args[n] ?? ''))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, n === 'locationId' ? 'Pass the sub-account id.' : `Take ${n} from the marketplace listing.`);
  }
  return null;
}

const APP_ROW = ['appId', 'name', 'tagline', 'companyName', 'logoUrl', 'isInstalled', 'averageRating', 'totalReviews', 'isPaidApp', 'isFreemium', 'hasFreeTrial', 'hasUsageBasedPrice', 'totalInstallations', 'private', 'isLCCertified', 'isWhiteLabelFriendly', 'userTypes', 'subcategory'];
const INSTALLED_ROW = [...APP_ROW, 'installedAt', 'isUpdateAvailable'];
// The store list that the app asks when a filter is on (GET /oauth/public/integration). The plain list answers 422 to a price filter.
const PRICES = ['free', 'freemium', 'oneTime', 'monthly', 'yearly', 'usageBased'];
const COLLECTIONS = ['topInstalledApps', 'newAndNoteworthyApps', 'topFreeApps', 'topPaidApps', 'conversationProviderApps', 'workflowAutomationApps', 'webWidgetApps'];
const APP_DETAIL = [...APP_ROW, 'description', 'version', 'allowedScopes', 'hasExternalAuth', 'hasSubAccountProfile', 'totalLocationInstallations', 'totalCompanyInstallations', 'previewImageUrls', 'supportConfig', 'reviewSummary', 'securityReview', 'paymentPlans', 'businessNiche'];
const rows = (json) => (Array.isArray(json?.integrations) ? json.integrations : null);

// bl-1471: a bound registration shows only the sub-accounts it names. An entry is an id or a row carrying one; an entry
// with no recognisable id, or a list that is not an array, is withheld.
const entryId = (e) => (typeof e === 'string' ? e : e?.locationId ?? e?.id ?? e?._id);
function boundList(list, allowed, hidden, label) {
  if (!allowed || list === null || list === undefined) return list;
  if (!Array.isArray(list)) { hidden[label] = 1; return null; }
  const kept = list.filter((e) => allowed.has(entryId(e)));
  hidden[label] = list.length - kept.length;
  return kept;
}

export function makeMarketplaceTools({ describe, schema, guard }) {
  const be = (args, h) => h.makeGw({ loc: args.locationId, state: h.state });
  const get = (gw, path) => gw.call('GET', path, undefined, { base: BACKEND });
  // one optional leg: 'ok' with its json, or 'failed' (never a silent empty)
  const leg = async (gw, path) => { const r = await get(gw, path); return r.ok ? { status: 'ok', json: r.json } : { status: 'failed', httpStatus: r.status }; };
  const finish = (data, sources) => ok(scrub({ ...data, sources, complete: Object.values(sources).every((s) => s === 'ok') }));
  const companyOf = async (args, h) => {
    const bound = Boolean(h.state?.allowedLocations);
    if (args.companyId && !bound) return { id: args.companyId };
    // the location record lives on the services host: read it through the ai rail, as get_location does (the default
    // rail's host is backend)
    const id = await resolveCompanyId(h.makeGw({ loc: args.locationId, rail: 'ai', state: h.state }), args.locationId);
    if (!id) return { error: fail(CODES.ENGINE_ABORT, 'the agency id of this sub-account could not be read (GET /locations/{id}).', bound ? 'Retry; no marketplace call was sent.' : 'Pass companyId, or retry; no marketplace call was sent.') };
    if (args.companyId && args.companyId !== id) return { error: fail(CODES.LOCATION_FORBIDDEN, 'companyId is not the agency of this sub-account, and this registration is bound.', 'Leave companyId out. No marketplace call was sent.') };
    return { id };
  };
  const companyIdSchema = z.string().optional();

  return [
    {
      name: 'search_marketplace_apps',
      description: describe('search_marketplace_apps', 'Search the app store as the sub-account\'s Marketplace screen does (GET /oauth/integration on backend: limit, skip, optional query; the agency id is read once from GET /locations/{id} unless companyId is passed). On a bound registration a companyId that is not this sub-account\'s agency is refused. filters:true adds the category list and the business-type list (two more GETs): their values are what category and businessTypes take. price, category, businessTypes and collection narrow the list as the filters of the store do (GET /oauth/public/integration instead). Rows carry name, tagline, vendor, rating, installs and price flags, not the full app: use get_marketplace_app for one. A read; nothing is installed — risk: read.'),
      inputSchema: schema({ locationId: z.string(), companyId: companyIdSchema, query: z.string().max(200).optional(), limit: z.number().int().min(1).max(50).default(10), skip: z.number().int().min(0).default(0), filters: z.boolean().default(false), price: z.array(z.enum(PRICES)).min(1).max(6).optional(), category: z.string().min(1).max(100).optional(), businessTypes: z.array(z.string().min(1).max(100)).min(1).max(20).optional(), collection: z.enum(COLLECTIONS).optional() }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/locations/{loc}', origin: SERVICES },
        { method: 'GET', path: '/oauth/integration', origin: BACKEND },
        { method: 'GET', path: '/oauth/public/integration', origin: BACKEND },
        { method: 'GET', path: '/marketplace/public/categories', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/businesses', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'companyId'); if (bad) return bad;
        const gw = be(args, h);
        const c = await companyOf(args, h); if (c.error) return c.error;
        const q = args.query ? `&query=${encodeURIComponent(args.query)}` : '';
        const narrow = [...(args.price ?? []).map((p) => `priceFilter[]=${p}`), ...(args.category ? [`subcategory=${encodeURIComponent(args.category)}`] : []), ...(args.businessTypes ?? []).map((b) => `businesses[]=${encodeURIComponent(b)}`), ...(args.collection ? [`collectionType=${args.collection}`] : [])];
        const r = await get(gw, `/oauth/${narrow.length ? 'public/' : ''}integration?limit=${args.limit ?? 10}&skip=${args.skip ?? 0}&companyId=${c.id}&locationId=${args.locationId}&permissionType=approved&userTypes=Location${narrow.length ? `&distributionTypeFilter=All&removeWhiteLabelBreachingApps=false&${narrow.join('&')}` : ''}${q}`);
        if (!r.ok) return fromHttp(r.status, r.json);
        const list = rows(r.json);
        if (!list) return fail(CODES.ENGINE_ABORT, 'the app search answered with no integrations array.', 'Nothing was concluded; retry.');
        const out = { count: r.json.count ?? list.length, limit: args.limit ?? 10, skip: args.skip ?? 0, apps: list.map((a) => pick(a, APP_ROW)) };
        const sources = {};
        if (args.filters) {
          const cats = await leg(gw, '/marketplace/public/categories?userTypes=Location');
          const biz = await leg(gw, `/marketplace/app/businesses?companyId=${c.id}`);
          out.categories = cats.status === 'ok' && Array.isArray(cats.json) ? cats.json : null;
          out.businessTypes = biz.status === 'ok' && Array.isArray(biz.json) ? biz.json.map((b) => pick(b, ['label', 'value'])) : null;
          sources.categories = out.categories ? 'ok' : 'failed';
          sources.businessTypes = out.businessTypes ? 'ok' : 'failed';
        }
        return finish(out, sources);
      }, args),
    },
    {
      name: 'get_marketplace_app',
      description: describe('get_marketplace_app', 'Read one app-store app: its page (GET /marketplace/public/app/{appId}: description, vendor, rating, installs, the scopes it asks for, support links). Optional legs, one GET each unless noted: plans (payment plans for this sub-account), versions (the version list and the latest live version: two GETs), ratings (rating summary plus the caller\'s review-summary vote: two GETs), scopes (the scope catalogue, to label allowedScopes), releaseNotes (what is new in the live version: two GETs; a sub-account sees subAccountNotes, or agencyNotes when that is empty; the text is the vendor\'s). A failed leg is reported null in `sources`, never as empty. Client keys, auth headers and any secret-named field are never returned. A read — risk: read.'),
      inputSchema: schema({ locationId: z.string(), appId: z.string(), plans: z.boolean().default(false), versions: z.boolean().default(false), ratings: z.boolean().default(false), scopes: z.boolean().default(false), releaseNotes: z.boolean().default(false) }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/marketplace/public/app/{appId}', origin: BACKEND },
        { method: 'GET', path: '/marketplace/public/app/{appId}/payment-plans', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/versions', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/{appId}/versions/latest', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/{appId}/versions/{versionId}/releaseNotes', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/{appId}/rating', origin: BACKEND },
        { method: 'GET', path: '/marketplace/app/{appId}/review-summary/vote', origin: BACKEND },
        { method: 'GET', path: '/oauth/static/scopes', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'appId'); if (bad) return bad;
        const gw = be(args, h); const app = args.appId; const loc = args.locationId;
        const r = await get(gw, `/marketplace/public/app/${app}`);
        if (!r.ok) return fromHttp(r.status, r.json);
        const detail = r.json?.integration;
        if (!detail || typeof detail !== 'object') return fail(CODES.ENGINE_ABORT, 'the app read carried no integration.', 'Nothing was concluded; retry.');
        const out = { app: pick(detail, APP_DETAIL) };
        const sources = {};
        if (args.plans) {
          const p = await leg(gw, `/marketplace/public/app/${app}/payment-plans?locationId=${loc}`);
          sources.plans = p.status === 'ok' && Array.isArray(p.json) ? 'ok' : 'failed';
          out.plans = p.status === 'ok' && Array.isArray(p.json) ? p.json : null;
        }
        if (args.versions) {
          const list = await leg(gw, `/marketplace/app/versions?appId=${app}`);
          const latest = await leg(gw, `/marketplace/app/${app}/versions/latest?isLive=true`);
          sources.versions = list.status === 'ok' && latest.status === 'ok' ? 'ok' : 'failed';
          out.versions = {
            list: list.status === 'ok' && Array.isArray(list.json) ? list.json.map((v) => pick(v, ['version', 'status', 'name', 'appCreatedAt'])) : null,
            latest: latest.status === 'ok' && latest.json ? pick(latest.json, ['version', 'isAppStudioApp', 'allowedScopes', 'hasExternalAuth', 'status']) : null,
          };
        }
        if (args.releaseNotes) {
          const live = await leg(gw, `/marketplace/app/${app}/versions/latest?isLive=true`), id = live.json?._id;
          const n = live.status === 'ok' && SAFE_ID.test(String(id ?? '')) ? await leg(gw, `/marketplace/app/${app}/versions/${id}/releaseNotes`) : null;
          const fits = n?.status === 'ok' && n.json?.appId === app && n.json.versionId === id;
          sources.releaseNotes = fits ? 'ok' : 'failed';
          out.releaseNotes = fits ? pick(n.json, ['version', 'versionId', 'agencyNotes', 'subAccountNotes', 'updatedAt']) : null;
        }
        if (args.ratings) {
          const rt = await leg(gw, `/marketplace/app/${app}/rating?limit=10&skip=0&metadata=true&sort=desc&locationId=${loc}&isLocationView=true`);
          const vote = await leg(gw, `/marketplace/app/${app}/review-summary/vote`);
          sources.ratings = rt.status === 'ok' && vote.status === 'ok' ? 'ok' : 'failed';
          out.ratings = rt.status === 'ok' ? { total: rt.json?.total ?? null, reviews: Array.isArray(rt.json?.reviews) ? rt.json.reviews : null, metadata: rt.json?.metadata ?? null, vote: vote.status === 'ok' ? (vote.json?.vote ?? null) : null } : null;
        }
        if (args.scopes) {
          const sc = await leg(gw, '/oauth/static/scopes?isMarketplace=true');
          const want = new Set(Array.isArray(detail.allowedScopes) ? detail.allowedScopes : []);
          sources.scopes = sc.status === 'ok' && Array.isArray(sc.json) ? 'ok' : 'failed';
          out.scopes = sources.scopes === 'ok' ? sc.json.filter((s) => want.has(s?.scope)).map((s) => pick(s, ['scope', 'label', 'parentCategory', 'type', 'description'])) : null;
        }
        return finish(out, sources);
      }, args),
    },
    {
      name: 'list_installed_apps',
      description: describe('list_installed_apps', 'List the app-store apps INSTALLED in a sub-account, as its Installed Apps tab asks (GET /oauth/v2/integration with onlyInstalled=true on backend; the agency id is read once from GET /locations/{id} unless companyId is passed). On a bound registration a companyId that is not this sub-account\'s agency is refused. Each row says when the app was installed (installedAt) and whether a newer version waits (isUpdateAvailable), where HighLevel says so. Not list_marketplace_apps, which reads workflow triggers and actions. A read — risk: read.'),
      inputSchema: schema({ locationId: z.string(), companyId: companyIdSchema, query: z.string().max(200).default(''), limit: z.number().int().min(1).max(100).default(50), skip: z.number().int().min(0).default(0) }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/locations/{loc}', origin: SERVICES },
        { method: 'GET', path: '/oauth/v2/integration', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'companyId'); if (bad) return bad;
        const gw = be(args, h);
        const c = await companyOf(args, h); if (c.error) return c.error;
        const r = await get(gw, `/oauth/v2/integration?limit=${args.limit ?? 50}&skip=${args.skip ?? 0}&query=${encodeURIComponent(args.query ?? '')}&companyId=${c.id}&locationId=${args.locationId}&userTypes=Location&onlyInstalled=true&permissionType=approved&sortOrder=desc`);
        if (!r.ok) return fromHttp(r.status, r.json);
        const list = rows(r.json);
        if (!list) return fail(CODES.ENGINE_ABORT, 'the installed-apps read answered with no integrations array.', 'Nothing was concluded; retry.');
        return ok(scrub({ count: r.json.count ?? list.length, skip: args.skip ?? 0, apps: list.map((a) => pick(a, INSTALLED_ROW)) }));
      }, args),
    },
    {
      name: 'list_private_integrations',
      description: describe('list_private_integrations', 'List the sub-account\'s private integrations by METADATA only (GET /marketplace/private-integration/location/{locationId} on backend): id, name, description, scopes, who made and changed it, dates, last use, and `hasKey`. The key itself (`activeToken`) is read by the server and dropped here: it is never returned, logged or kept. Create, edit, rotate and delete are not supported. A read — risk: read.'),
      inputSchema: schema({ locationId: z.string() }),
      readOnly: true,
      capabilities: [{ method: 'GET', path: '/marketplace/private-integration/location/{loc}', origin: BACKEND }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const r = await get(be(args, h), `/marketplace/private-integration/location/${args.locationId}`);
        if (!r.ok) return fromHttp(r.status, r.json);
        if (!Array.isArray(r.json)) return fail(CODES.ENGINE_ABORT, 'the private-integration read did not answer with a list.', 'Nothing was concluded; retry. An empty account answers [].');
        const integrations = r.json.map((p) => ({
          id: p._id ?? p.id,
          ...pick(p, ['name', 'description', 'scopes', 'createdAt', 'updatedAt', 'lastUsed']),
          createdBy: p.createdBy?.name ?? null,
          updatedBy: p.updatedBy?.name ?? null,
          hasKey: typeof p.activeToken === 'string' && p.activeToken !== '',
        }));
        return ok(scrub({ count: integrations.length, integrations }));
      }, args),
    },
    {
      name: 'get_agency_marketplace',
      description: describe('get_agency_marketplace', 'Read the agency-level marketplace view for a sub-account\'s agency: what the agency lets sub-accounts see and install (GET /marketplace/whitelabel/{companyId}); apps:true adds the agency app list (appsLimit, appsSkip); earnings:true adds the earnings summary and its filter values (two GETs). The agency id is read once from GET /locations/{id} unless companyId is passed. On a bound registration a companyId that is not this sub-account\'s agency is refused; clientBlackList, apps.clientWhiteList and earnings.filters.locations show only bound sub-accounts, and hiddenOutsideBinding counts what was left out. Read-only: nothing about the agency is changed — risk: read.'),
      inputSchema: schema({ locationId: z.string(), companyId: companyIdSchema, apps: z.boolean().default(false), appsLimit: z.number().int().min(1).max(100).default(25), appsSkip: z.number().int().min(0).default(0), earnings: z.boolean().default(false) }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/locations/{loc}', origin: SERVICES },
        { method: 'GET', path: '/marketplace/whitelabel/{companyId}', origin: BACKEND },
        { method: 'GET', path: '/marketplace/whitelabel/{companyId}/apps', origin: BACKEND },
        { method: 'GET', path: '/marketplace/billing/earnings/dashboard/summary', origin: BACKEND },
        { method: 'GET', path: '/marketplace/billing/earnings/dashboard/filters/', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'companyId'); if (bad) return bad;
        const gw = be(args, h);
        const c = await companyOf(args, h); if (c.error) return c.error;
        const r = await get(gw, `/marketplace/whitelabel/${c.id}`);
        if (!r.ok) return fromHttp(r.status, r.json);
        const settings = r.json?.config;
        if (!settings || typeof settings !== 'object') return fail(CODES.ENGINE_ABORT, 'the agency marketplace read carried no config.', 'Nothing was concluded; retry.');
        const out = { settings: pick(settings, ['allowMarketplace', 'enableThirdParty', 'enableLeadConnector', 'showAllApps', 'allowNewPublicApps', 'hideLabel', 'autoApproveLeadConnectorApps', 'approvedAppsOnly', 'clientBlackList', 'featureFlags']) };
        const sources = {};
        const allowed = h.state?.allowedLocations ?? null;
        const hidden = {};
        if (allowed) out.settings.clientBlackList = boundList(out.settings.clientBlackList, allowed, hidden, 'clientBlackList');
        if (args.apps) {
          const a = await leg(gw, `/marketplace/whitelabel/${c.id}/apps?skip=${args.appsSkip ?? 0}&limit=${args.appsLimit ?? 25}`);
          const list = a.status === 'ok' ? rows(a.json) : null;
          sources.apps = list ? 'ok' : 'failed';
          out.apps = list ? { count: a.json.count ?? list.length, approvedAppsOnly: a.json.approvedAppsOnly ?? null, clientWhiteList: boundList(a.json.clientWhiteList ?? null, allowed, hidden, 'clientWhiteList'), rows: list.map((x) => pick(x, APP_ROW)) } : null;
        }
        if (args.earnings) {
          const s = await leg(gw, `/marketplace/billing/earnings/dashboard/summary?companyId=${c.id}`);
          const f = await leg(gw, `/marketplace/billing/earnings/dashboard/filters/?companyId=${c.id}`);
          sources.earnings = s.status === 'ok' && f.status === 'ok' ? 'ok' : 'failed';
          out.earnings = {
            summary: s.status === 'ok' ? pick(s.json, ['uniqueAppInstalled', 'activeInstallations', 'subAccountsActive']) : null,
            filters: f.status === 'ok' ? { modes: f.json?.modes ?? null, apps: f.json?.apps ?? null, locations: boundList(f.json?.locations ?? null, allowed, hidden, 'earningsLocations') } : null,
          };
        }
        if (allowed) out.hiddenOutsideBinding = hidden;
        return finish(out, sources);
      }, args),
    },
  ];
}
