import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { AUDIT_CAPABILITIES } from '../core/audit-capabilities.mjs';

const tool = TOOLS.find((t) => t.name === 'list_marketplace_apps');

const APP = {
  appId: 'APP1', name: 'Test App', companyName: 'Vendor', totalInstallations: 10,
  averageRating: 4.7, isInstalled: true,
  actions: [{ key: 'act_a', version: '1.0', templateId: 'T1',
              inputs: [{ field: 'message', title: 'Message', required: true, fieldType: 'textarea' }] }],
  triggers: [{ key: 'trg_a', version: '1.3', templateId: 'T2',
               customVars: [{ reference: 'payload.message.text', name: 'Message', fieldType: 'string' }] }],
};

const deps = (captured) => ({
  state: {},
  makeGw: () => ({
    call: async (method, path) => {
      captured.push(path);
      return { ok: true, status: 200, json: [APP] };
    },
  }),
});

test('the tool exists and declares only GET capabilities', () => {
  assert.ok(tool, 'list_marketplace_apps must be registered');
  assert.ok(tool.capabilities.length > 0);
  for (const c of tool.capabilities) assert.equal(c.method, 'GET');
});

test('compact mode returns identity plus keys and versions only', async () => {
  const paths = [];
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: true }, deps(paths));
  assert.equal(res.ok, true);
  const app = res.data.apps[0];
  assert.equal(app.appId, 'APP1');
  assert.equal(app.companyName, 'Vendor');
  assert.deepEqual(app.actions, [{ key: 'act_a', version: '1.0' }]);
  assert.equal(app.actions[0].inputs, undefined, 'compact must omit the full schema');
});

test('full mode returns inputs and customVars', async () => {
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: false }, deps([]));
  const app = res.data.apps[0];
  assert.equal(app.actions[0].inputs[0].field, 'message');
  assert.equal(app.triggers[0].customVars[0].reference, 'payload.message.text');
});

test('type:triggers reads only the triggers page', async () => {
  const paths = [];
  await tool.handler({ locationId: 'LOC', type: 'triggers', compact: true }, deps(paths));
  assert.ok(paths.every((p) => !p.includes('type=actions')));
  assert.ok(paths.some((p) => p.includes('type=triggers')));
});

test('appId filters to one app', async () => {
  const res = await tool.handler({ locationId: 'LOC', appId: 'OTHER', compact: true }, deps([]));
  assert.equal(res.data.apps.length, 0);
});

// depsFailing(failType) makes the leg named by failType (`'actions'` or `'triggers'`) come
// back non-ok, and every other leg succeed with [APP] — so these tests can prove a partial
// read is reported honestly rather than silently coerced into an empty, "confirmed none" leg.
const depsFailing = (failType) => ({
  state: {},
  makeGw: () => ({
    call: async (method, path) => (path.includes(`type=${failType}`)
      ? { ok: false, status: 500, json: { message: 'boom' } }
      : { ok: true, status: 200, json: [APP] }),
  }),
});

test('actions leg ok, triggers leg fails: complete:false, triggers is null (not []), sources names the failed leg, and actions data survives', async () => {
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: true }, depsFailing('triggers'));
  assert.equal(res.ok, true, 'a single failed leg must not fail the whole tool call');
  assert.equal(res.data.complete, false);
  assert.deepEqual(res.data.sources, { actions: 'ok', triggers: 'failed' });
  const app = res.data.apps[0];
  assert.equal(app.appId, 'APP1');
  assert.deepEqual(app.actions, [{ key: 'act_a', version: '1.0' }], 'the surviving leg must still carry its data');
  assert.equal(app.triggers, null, 'a failed leg must be null, never a silently empty array');
});

test('triggers leg ok, actions leg fails: complete:false, actions is null (not []), sources names the failed leg, and triggers data survives', async () => {
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: true }, depsFailing('actions'));
  assert.equal(res.ok, true, 'a single failed leg must not fail the whole tool call');
  assert.equal(res.data.complete, false);
  assert.deepEqual(res.data.sources, { actions: 'failed', triggers: 'ok' });
  const app = res.data.apps[0];
  assert.equal(app.appId, 'APP1');
  assert.deepEqual(app.triggers, [{ key: 'trg_a', version: '1.3' }], 'the surviving leg must still carry its data');
  assert.equal(app.actions, null, 'a failed leg must be null, never a silently empty array');
});

test('type:triggers with the triggers leg ok reports complete:true and marks the un-requested actions leg skipped, not failed', async () => {
  const paths = [];
  const res = await tool.handler({ locationId: 'LOC', type: 'triggers', compact: true }, deps(paths));
  assert.equal(res.ok, true);
  assert.equal(res.data.complete, true, 'an un-requested leg must never drag complete to false');
  assert.deepEqual(res.data.sources, { actions: 'skipped', triggers: 'ok' });
});

test('both legs failing still fails the whole call explicitly, unchanged', async () => {
  const failBoth = {
    state: {},
    makeGw: () => ({ call: async () => ({ ok: false, status: 500, json: { message: 'boom' } }) }),
  };
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: true }, failBoth);
  assert.equal(res.ok, false, 'both legs failing must still surface as an explicit tool failure');
});

// The tool declares ONE bare-path capability, not two: `/marketplace/core/search/module`
// is one endpoint called twice with different `type` values, so it binds to exactly one
// audit descriptor. `allowedQueryValues.type` is what now carries the "both call shapes
// (triggers and actions) are permitted" guarantee that a two-descriptor design used to
// carry — losing this assertion would silently narrow the descriptor to a single `type`
// without any test noticing.
test('its audit capability descriptor exists on the ai rail and permits both type values', () => {
  assert.equal(tool.capabilities.length, 1, 'the endpoint is called twice with different query values, not twice-declared');
  const cap = AUDIT_CAPABILITIES.find((c) => c.capabilityId === 'marketplace_module_search');
  assert.ok(cap, 'marketplace_module_search descriptor must exist');
  assert.equal(cap.method, 'GET');
  assert.equal(cap.authRail, 'ai');
  assert.equal(cap.host, 'services');
  assert.equal(cap.locationBinding, 'query');
  assert.deepEqual([...cap.allowedQueryValues.type].sort(), ['actions', 'triggers']);
});

// ---- p2b-w2-mkt-gaps: the app-store reads (knowledge corpus marketplace-apps/20-api, live R/R2 2026-12-01) ----
// Every route is a GET on the backend host. Five tools; none writes. The private-integration read carries a live key
// (`activeToken`) and no tool may return it.
const BACKEND = 'https://backend.leadconnectorhq.com';
const NEW_TOOLS = ['search_marketplace_apps', 'get_marketplace_app', 'list_installed_apps', 'list_private_integrations', 'get_agency_marketplace'];
const byName = (n) => TOOLS.find((t) => t.name === n);

// a fake gateway: every call is logged, answers come from `answer(method, path)` (first match wins)
function fakeGw(answer) {
  const calls = [];
  const h = {
    state: {},
    makeGw: (o) => ({
      call: async (method, path, body, opts) => {
        calls.push({ method, path, body, base: opts?.base, rail: o?.rail });
        const a = answer(method, path);
        return a ?? { ok: false, status: 404, json: { message: 'no such route in the fake' } };
      },
    }),
  };
  return { h, calls };
}
const okJson = (json) => ({ ok: true, status: 200, json });
const LOC_READ = { ok: true, status: 200, json: { location: { companyId: 'CMP1' } } };
const marketCalls = (calls) => calls.filter((c) => c.base === BACKEND);

test('the five app-store tools are registered, read-only, GET-only and name their origin', () => {
  for (const n of NEW_TOOLS) {
    const t = byName(n);
    assert.ok(t, `${n} must be registered`);
    assert.equal(t.readOnly, true, `${n} must be read-only`);
    assert.ok(t.capabilities.length > 0);
    for (const c of t.capabilities) assert.equal(c.method, 'GET', `${n} declares a non-GET capability`);
    assert.ok(t.capabilities.some((c) => c.origin === BACKEND), `${n} must declare a backend route`);
  }
});

test('search_marketplace_apps sends the app\'s own browse request, resolving the agency id with one location read', async () => {
  const { h, calls } = fakeGw((m, p) => {
    if (p === '/locations/LOC') return LOC_READ;
    if (p.startsWith('/oauth/integration?')) return okJson({ integrations: [{ appId: 'A1', name: 'One', tagline: 't', companyName: 'V', isInstalled: false, averageRating: 4.5, totalReviews: 3, isPaidApp: false, totalInstallations: 9, activeToken: 'LEAK' }], count: 2357, timeTaken: 5, traceId: 'x' });
    return null;
  });
  const res = await byName('search_marketplace_apps').handler({ locationId: 'LOC' }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 2, 'one location read plus one browse read');
  assert.equal(calls[0].path, '/locations/LOC');
  assert.equal(calls[0].rail, 'ai', 'the location read goes through the ai rail (services host), as get_location does');
  assert.equal(calls[1].rail, undefined, 'the marketplace read uses the default rail');
  assert.equal(calls[1].method, 'GET');
  assert.equal(calls[1].base, BACKEND);
  assert.equal(calls[1].path, '/oauth/integration?limit=10&skip=0&companyId=CMP1&locationId=LOC&permissionType=approved&userTypes=Location');
  assert.equal(res.data.count, 2357);
  assert.equal(res.data.apps[0].appId, 'A1');
  assert.equal(res.data.apps[0].totalReviews, 3);
  assert.ok(!JSON.stringify(res).includes('LEAK'), 'rows are picked, not passed through');
});

test('search_marketplace_apps with companyId given makes no location read; query is encoded; filters add exactly two reads', async () => {
  const { h, calls } = fakeGw((m, p) => {
    if (p.startsWith('/oauth/integration?')) return okJson({ integrations: [], count: 0 });
    if (p === '/marketplace/public/categories?userTypes=Location') return okJson(['CRM', 'Sales']);
    if (p === '/marketplace/app/businesses?companyId=CMP1') return okJson([{ label: 'Gym', value: 'gym', key: 'gym' }]);
    return null;
  });
  const res = await byName('search_marketplace_apps').handler({ locationId: 'LOC', companyId: 'CMP1', query: 'a&b c', limit: 5, skip: 10, filters: true }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 3);
  assert.ok(calls.every((c) => c.path !== '/locations/LOC'));
  assert.equal(calls[0].path, '/oauth/integration?limit=5&skip=10&companyId=CMP1&locationId=LOC&permissionType=approved&userTypes=Location&query=a%26b%20c');
  assert.deepEqual(res.data.categories, ['CRM', 'Sales']);
  assert.deepEqual(res.data.businessTypes, [{ label: 'Gym', value: 'gym' }]);
  assert.equal(res.data.complete, true);
});

test('search_marketplace_apps: a failed filter leg is reported, never an empty list; a failed search is a failure', async () => {
  const half = fakeGw((m, p) => (p.startsWith('/oauth/integration?') ? okJson({ integrations: [], count: 0 }) : p.startsWith('/marketplace/public/categories') ? okJson(['CRM']) : null));
  const res = await byName('search_marketplace_apps').handler({ locationId: 'LOC', companyId: 'CMP1', filters: true }, half.h);
  assert.equal(res.ok, true);
  assert.equal(res.data.businessTypes, null);
  assert.equal(res.data.complete, false);
  assert.equal(res.data.sources.businessTypes, 'failed');
  const none = fakeGw(() => ({ ok: false, status: 500, json: {} }));
  const bad = await byName('search_marketplace_apps').handler({ locationId: 'LOC', companyId: 'CMP1' }, none.h);
  assert.equal(bad.ok, false);
});

test('app-store tools refuse ids that are not plain ids before any call', async () => {
  const { h, calls } = fakeGw(() => okJson({}));
  assert.equal((await byName('search_marketplace_apps').handler({ locationId: 'LOC/../x' }, h)).ok, false);
  assert.equal((await byName('search_marketplace_apps').handler({ locationId: 'LOC', companyId: 'a b' }, h)).ok, false);
  assert.equal((await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: '../x' }, h)).ok, false);
  assert.equal((await byName('list_private_integrations').handler({ locationId: 'a?b' }, h)).ok, false);
  assert.equal(calls.length, 0);
});

const DETAIL = { integration: { _id: 'i', appId: 'A1', name: 'One', description: 'd', companyName: 'V', allowedScopes: ['contacts.readonly'], version: '1.2', userTypes: ['Location'], subcategory: ['CRM'], totalInstallations: 9, hasExternalAuth: true, redirectUris: ['https://x.example/cb'], clientSecret: 'CLIENTSECRETVALUE', clientKeys: [{ id: 'k1', name: 'main', clientSecret: 'CLIENTSECRETVALUE2' }], reviewSummary: { helpfulUp: 1, helpfulDown: 0 }, supportConfig: { supportUrl: 'https://vendor.example/help', websiteUrl: 'https://vendor.example' } } };

test('get_marketplace_app: the detail alone is one call, no location read, and carries the scopes the app asks for', async () => {
  const { h, calls } = fakeGw((m, p) => (p === '/marketplace/public/app/A1' ? okJson(DETAIL) : null));
  const res = await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'A1' }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { method: 'GET', path: '/marketplace/public/app/A1', body: undefined, base: BACKEND, rail: undefined });
  assert.equal(res.data.app.name, 'One');
  assert.deepEqual(res.data.app.allowedScopes, ['contacts.readonly']);
  assert.equal(res.data.complete, true);
});

test('get_marketplace_app releaseNotes: the notes of the live version, only when the answer names this app and this version', async () => {
  const run = async (notes, latest = { _id: 'V9', version: '1.2' }) => {
    const { h } = fakeGw((m, p) => (p === '/marketplace/public/app/A1' ? okJson(DETAIL) : p === '/marketplace/app/A1/versions/latest?isLive=true' ? okJson(latest) : p === '/marketplace/app/A1/versions/V9/releaseNotes' && notes ? okJson(notes) : null));
    return (await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'A1', releaseNotes: true }, h)).data;
  };
  const good = await run({ appId: 'A1', version: '1.2', versionId: 'V9', agencyNotes: 'For agencies', subAccountNotes: '', updatedAt: '2026-12-01', other: 1 });
  assert.deepEqual(good.releaseNotes, { version: '1.2', versionId: 'V9', agencyNotes: 'For agencies', subAccountNotes: '', updatedAt: '2026-12-01' });
  assert.equal(good.sources.releaseNotes, 'ok');
  for (const bad of [await run(null), await run({ appId: 'B2', versionId: 'V9', agencyNotes: 'x' }), await run({ appId: 'A1', versionId: 'V8', agencyNotes: 'x' }), await run({ appId: 'A1', versionId: 'V9' }, { version: '1.2' }), await run({ appId: 'A1', versionId: '../x' }, { _id: '../x', version: '1.2' })]) {
    assert.equal(bad.releaseNotes, null); assert.equal(bad.sources.releaseNotes, 'failed'); assert.equal(bad.complete, false);
  }
  assert.equal((await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'A1' }, fakeGw((m, p) => (p === '/marketplace/public/app/A1' ? okJson(DETAIL) : null)).h)).data.releaseNotes, undefined);
});

test('get_marketplace_app never returns a secret from the app record or the latest-version read', async () => {
  const latest = { appId: 'A1', version: '1.2', isAppStudioApp: false, allowedScopes: ['contacts.readonly'], externalAuthConfig: { requestConfig: { headers: [{ key: 'Authorization', value: 'HEADERSECRETVALUE' }] } }, clientSecret: 'CLIENTSECRETVALUE3' };
  const { h } = fakeGw((m, p) => (p === '/marketplace/public/app/A1' ? okJson(DETAIL) : p === '/marketplace/app/A1/versions/latest?isLive=true' ? okJson(latest) : p === '/marketplace/app/versions?appId=A1' ? okJson([{ version: '1.2', status: 'live' }]) : null));
  const res = await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'A1', versions: true }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  const text = JSON.stringify(res);
  for (const s of ['CLIENTSECRETVALUE', 'CLIENTSECRETVALUE2', 'CLIENTSECRETVALUE3', 'HEADERSECRETVALUE']) assert.ok(!text.includes(s), `${s} leaked`);
  assert.equal(res.data.versions.list[0].version, '1.2');
  assert.equal(res.data.versions.latest.version, '1.2');
});

test('get_marketplace_app: each leg is its own read with the app\'s own params, and a failed leg is reported null', async () => {
  const { h, calls } = fakeGw((m, p) => {
    if (p === '/marketplace/public/app/A1') return okJson(DETAIL);
    if (p === '/marketplace/public/app/A1/payment-plans?locationId=LOC') return okJson([]);
    if (p === '/marketplace/app/A1/rating?limit=10&skip=0&metadata=true&sort=desc&locationId=LOC&isLocationView=true') return okJson({ reviews: [], total: 0, metadata: { appAverage: 0 } });
    if (p === '/marketplace/app/A1/review-summary/vote') return okJson({ vote: null });
    return null; // scopes leg and versions legs answer 404
  });
  const res = await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'A1', plans: true, ratings: true, scopes: true }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.deepEqual(calls.map((c) => c.path), [
    '/marketplace/public/app/A1',
    '/marketplace/public/app/A1/payment-plans?locationId=LOC',
    '/marketplace/app/A1/rating?limit=10&skip=0&metadata=true&sort=desc&locationId=LOC&isLocationView=true',
    '/marketplace/app/A1/review-summary/vote',
    '/oauth/static/scopes?isMarketplace=true',
  ]);
  assert.deepEqual(res.data.plans, []);
  assert.equal(res.data.ratings.total, 0);
  assert.equal(res.data.ratings.vote, null);
  assert.equal(res.data.scopes, null);
  assert.equal(res.data.complete, false);
  assert.equal(res.data.sources.scopes, 'failed');
  assert.equal(res.data.sources.plans, 'ok');
  assert.equal(res.data.versions, undefined, 'a leg that was not asked for is absent');
});

test('get_marketplace_app: an app the store does not know is a failure, not an empty app', async () => {
  const { h } = fakeGw(() => ({ ok: false, status: 404, json: { message: 'not found' } }));
  assert.equal((await byName('get_marketplace_app').handler({ locationId: 'LOC', appId: 'NOPE' }, h)).ok, false);
});

test('list_installed_apps sends the sub-account view of the installed list', async () => {
  const { h, calls } = fakeGw((m, p) => (p === '/locations/LOC' ? LOC_READ : p.startsWith('/oauth/v2/integration?') ? okJson({ integrations: [{ appId: 'A1', name: 'One', isInstalled: true, companyName: 'V', averageRating: 4, totalReviews: 1 }], count: 1 }) : null));
  const res = await byName('list_installed_apps').handler({ locationId: 'LOC' }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls[1].path, '/oauth/v2/integration?limit=50&skip=0&query=&companyId=CMP1&locationId=LOC&userTypes=Location&onlyInstalled=true&permissionType=approved&sortOrder=desc');
  assert.equal(calls[1].base, BACKEND);
  assert.equal(res.data.count, 1);
  assert.equal(res.data.apps[0].isInstalled, true);
});

const PRIV = [{ _id: 'P1', name: 'My key', description: 'd', activeToken: 'pit-SECRETKEYVALUE', scopes: ['contacts.readonly'], createdBy: { name: 'Pat', userId: 'U1' }, updatedBy: { name: 'Pat', userId: 'U1', email: null }, createdAt: '2026-01-01', updatedAt: '2026-01-02', lastUsed: '2026-01-03', token: 'OTHERSECRET', previousTokens: ['OLDSECRET'] }];

test('list_private_integrations returns metadata only: the key is never returned', async () => {
  const { h, calls } = fakeGw((m, p) => (p === '/marketplace/private-integration/location/LOC' ? okJson(PRIV) : null));
  const res = await byName('list_private_integrations').handler({ locationId: 'LOC' }, h);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { method: 'GET', path: '/marketplace/private-integration/location/LOC', body: undefined, base: BACKEND, rail: undefined });
  const text = JSON.stringify(res);
  for (const s of ['SECRETKEYVALUE', 'OTHERSECRET', 'OLDSECRET']) assert.ok(!text.includes(s), `${s} leaked`);
  const row = res.data.integrations[0];
  assert.equal(row.id, 'P1');
  assert.equal(row.name, 'My key');
  assert.deepEqual(row.scopes, ['contacts.readonly']);
  assert.equal(row.hasKey, true);
  assert.equal(row.lastUsed, '2026-01-03');
  assert.equal(res.data.count, 1);
});

test('list_private_integrations: an answer that is not a list is a failure, never "no keys"', async () => {
  const { h } = fakeGw(() => okJson({ message: 'odd' }));
  assert.equal((await byName('list_private_integrations').handler({ locationId: 'LOC' }, h)).ok, false);
});

test('get_agency_marketplace: settings alone is one read after the agency id; apps and earnings are separate legs', async () => {
  const cfg = { config: { allowMarketplace: true, approvedAppsOnly: false, clientBlackList: [] }, traceId: 't' };
  const only = fakeGw((m, p) => (p === '/locations/LOC' ? LOC_READ : p === '/marketplace/whitelabel/CMP1' ? okJson(cfg) : null));
  const r1 = await byName('get_agency_marketplace').handler({ locationId: 'LOC' }, only.h);
  assert.equal(r1.ok, true, JSON.stringify(r1));
  assert.equal(only.calls.length, 2);
  assert.equal(r1.data.settings.allowMarketplace, true);

  const all = fakeGw((m, p) => {
    if (p === '/marketplace/whitelabel/CMP1') return okJson(cfg);
    if (p === '/marketplace/whitelabel/CMP1/apps?skip=0&limit=25') return okJson({ integrations: [{ appId: 'A1', name: 'One' }], count: 1, clientWhiteList: [], approvedAppsOnly: false });
    if (p === '/marketplace/billing/earnings/dashboard/summary?companyId=CMP1') return okJson({ uniqueAppInstalled: 1, activeInstallations: 2, subAccountsActive: 3 });
    if (p === '/marketplace/billing/earnings/dashboard/filters/?companyId=CMP1') return okJson({ modes: [{ value: 'a', label: 'A' }], apps: [{ appId: 'A1', appName: 'One' }], locations: [] });
    return null;
  });
  const r2 = await byName('get_agency_marketplace').handler({ locationId: 'LOC', companyId: 'CMP1', apps: true, earnings: true }, all.h);
  assert.equal(r2.ok, true, JSON.stringify(r2));
  assert.equal(all.calls.length, 4, 'no location read when companyId is given');
  assert.equal(r2.data.apps.count, 1);
  assert.equal(r2.data.earnings.summary.activeInstallations, 2);
  assert.equal(r2.data.earnings.filters.apps[0].appId, 'A1');
  assert.equal(r2.data.complete, true);
});

test('get_agency_marketplace: no agency id means no marketplace call', async () => {
  const { h, calls } = fakeGw(() => ({ ok: false, status: 403, json: {} }));
  const res = await byName('get_agency_marketplace').handler({ locationId: 'LOC' }, h);
  assert.equal(res.ok, false);
  assert.equal(marketCalls(calls).length, 0);
});

test('search_marketplace_apps: a filter asks the list of the store that takes filters, with each word of the app', async () => {
  const { h, calls } = fakeGw((m, p) => (p.startsWith('/oauth/public/integration?') ? okJson({ integrations: [{ appId: 'A1', isPaidApp: true }], count: 1 }) : null));
  const res = await byName('search_marketplace_apps').handler({ locationId: 'LOC', companyId: 'CMP1', price: ['monthly', 'yearly'], category: 'Sales & CRM', businessTypes: ['gym'], collection: 'topPaidApps', query: 'a b' }, h);
  assert.equal(res.ok, true, JSON.stringify(res)); assert.equal(res.data.count, 1); assert.equal(calls.length, 1);
  assert.equal(calls[0].path, '/oauth/public/integration?limit=10&skip=0&companyId=CMP1&locationId=LOC&permissionType=approved&userTypes=Location&distributionTypeFilter=All&removeWhiteLabelBreachingApps=false&priceFilter[]=monthly&priceFilter[]=yearly&subcategory=Sales%20%26%20CRM&businesses[]=gym&collectionType=topPaidApps&query=a%20b');
});

test('list_installed_apps says when an app was installed and whether a newer version waits', async () => {
  const { h } = fakeGw((m, p) => (p.startsWith('/oauth/v2/integration?') ? okJson({ integrations: [{ appId: 'A1', name: 'One', installedAt: '2026-01-02T03:04:05.000Z', isUpdateAvailable: true, activeToken: 'LEAK' }, { appId: 'A2' }], count: 2 }) : null));
  const res = await byName('list_installed_apps').handler({ locationId: 'LOC', companyId: 'CMP1' }, h);
  assert.deepEqual(res.data.apps, [{ appId: 'A1', name: 'One', installedAt: '2026-01-02T03:04:05.000Z', isUpdateAvailable: true }, { appId: 'A2' }]);
});
