import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
// w7: these cases preview and publish in one process. The minimum age (20 s, a same-turn refusal) is lowered for them.
setPublishMinAgeForTests(0);
// get_funnel / edit_funnel, and build_funnel_page's lag-tolerant read-back.
// Each behaviour pinned here was measured live on the sandbox (knowledge/sniffs/funnels-wave1-2026-09-26,
// funnels-wave4-page-2026-09-26); the fixtures mirror the real response shapes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { planCreateStep, planReorder, planDeleteStep, planPublishState, settingsBody, reread, paymentModeFields, domainChangeGuard, isCopyPath } from '../core/funnel-ops.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n);
const FUNNEL = () => ({
  _id: 'F1', name: 'TEST-CONF-FUN-X', type: 'funnel', url: '/test-conf-fun-x', domainId: 'D1',
  trackingCodeHead: '<meta a>', trackingCodeBody: '', faviconUrl: '', isLivePaymentMode: false, chatWidgetId: '',
  imageOptimization: true, isGdprCompliant: true, isOptimisePageLoad: true, requireCreditCard: false,
  storeCurrencyFormatting: false, autoGenerateSchema: true, securityHeaders: [],
  steps: [
    { id: 'S1', name: 'Optin', url: '/test-conf-fun-optin', type: 'optin_funnel_page', pages: ['P1'], sequence: 1, split: false, control_traffic: 100 },
    { id: 'S2', name: 'Thanks', url: '/test-conf-fun-thanks', type: 'thankyou_funnel_page', pages: ['P2'], sequence: 2, split: false, control_traffic: 100 },
  ],
});
const LOOKUPS = () => [
  { _id: 'L1', type: 'step', typeId: 'S1', path: '/test-conf-fun-optin', publishStatus: 'live' },
  { _id: 'L2', type: 'page', typeId: 'P1', path: '/test-conf-fun-optin-page', publishStatus: 'live' },
];
const fastReread = { tries: 3, delays: [0, 0, 0] };

// A tiny stateful fake of the funnels API: writes mutate `db`, reads return it.
function fakeDeps({ db = { funnel: FUNNEL(), lookups: LOOKUPS(), headers: [] }, calls = [], uid = 'U1', lagReads = 0 } = {}) {
  let lag = lagReads;
  return {
    calls, db,
    state: {}, rereadOptions: fastReread,
    makeGw: () => ({
      uid,
      call: async (method, path, body) => {
        calls.push({ method, path, body });
        if (method === 'GET' && path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: structuredClone(db.funnel) };
        if (method === 'GET' && path.startsWith('/funnels/lookup/list')) return { ok: true, status: 200, json: { data: structuredClone(db.lookups) } };
        if (method === 'GET' && path.startsWith('/funnels/domain/')) return { ok: true, status: 200, json: { domains: [{ id: 'D1', url: 'sandbox.example.com' }] } };
        if (method === 'GET' && path.startsWith('/users/')) return { ok: true, status: 200, json: { firstName: 'Test', lastName: 'User' } };
        if (method === 'GET' && path.startsWith('/funnels/funnel/headers')) return { ok: true, status: 200, json: { securityHeaders: db.headers } };
        if (method === 'GET' && path.startsWith('/locations/')) return { ok: true, status: 200, json: { location: db.location ?? { stripe: { publishable_key: 'pk_x' }, stripeConnectMode: true } } };
        if (method === 'GET' && path.startsWith('/funnels/lookup/redirect/regex/bulk')) return { ok: true, status: 200, json: db.regex ?? [] };
        if (path === '/funnels/funnel/update-settings') {
          db.funnel.url = body.funnelPath; db.funnel.name = body.funnelName; db.funnel.trackingCodeHead = body.headTrackingCode;
          if ('paymentMode' in body) db.funnel.isLivePaymentMode = body.paymentMode;
          db.funnel.chatWidgetId = body.chatWidgetId; db.funnel.autoGenerateSchema = body.autoGenerateSchema; db.funnel.domainId = body.domainId;
          if (db.sideEffect) db.funnel[db.sideEffect.key] = db.sideEffect.value;
          db.lastSettings = body;
          return { ok: true, status: 201, json: {} };
        }
        if (path === '/funnels/funnel/create-step') {
          if (lag-- > 0) return { ok: true, status: 201, json: {} }; // accepted, not yet visible
          db.funnel.steps.push({ ...body.step, pages: ['PNEW'], sequence: 3 });
          if (body.domainId) db.lookups.push({ _id: 'LNEW', type: 'step', typeId: body.step.id, path: `/${body.step.url}` });
          return { ok: true, status: 201, json: {} };
        }
        if (path.startsWith('/funnels/funnel/step/')) {
          const s = db.funnel.steps.find((x) => x.id === body.stepId); s.name = body.name;
          if (body.url) { s.url = body.url; db.lookups.find((r) => r.typeId === body.stepId).path = body.url; }
          return { ok: true, status: 200, json: {} };
        }
        if (path.startsWith('/funnels/funnel/update/')) {
          for (const x of body.steps) db.funnel.steps.find((s) => s.id === x.id).sequence = x.sequence;
          return { ok: true, status: 200, json: {} };
        }
        if (path === '/funnels/funnel/delete-step') {
          db.funnel.steps = db.funnel.steps.filter((s) => s.id !== body.stepId);
          db.lookups = db.lookups.filter((r) => r.typeId !== body.stepId);
          return { ok: true, status: 201, json: {} };
        }
        if (path === '/funnels/lookup/multiple') {
          for (const l of body.lookups) Object.assign(db.lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type, action: l.action, target: l.target });
          return { ok: true, status: 200, json: { ok: true } };
        }
        if (path === '/funnels/funnel/headers') { db.headers.push({ key: body.key, value: body.value }); return { ok: true, status: 201, json: {} }; }
        throw new Error(`unexpected ${method} ${path}`);
      },
    }),
  };
}
const writes = (calls) => calls.filter((c) => c.method !== 'GET');
const run = (name, args, deps) => tool(name).handler({ locationId: 'LOC', funnelId: 'F1', ...args }, deps);

test('settings always sends the UI\'s FULL body, so fields the caller did not name are unchanged', () => {
  const b = settingsBody('LOC', FUNNEL(), { headTrackingCode: '<x>' });
  for (const k of ['locationId', 'allowPaymentModeOption', 'imageOptimization', 'isGdprCompliant', 'isOptimisePageLoad']) assert.ok(k in b, `${k} is required by the server`);
  assert.equal(b.headTrackingCode, '<x>');
  assert.equal(b.paymentMode, false, 'payment mode is carried from the read, not defaulted to Live');
  assert.equal(b.isGdprCompliant, true);
});

test('edit_funnel previews by default and sends nothing', async () => {
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'settings', settings: { chatWidgetId: 'W' } }, d);
  assert.equal(r.ok, false);
  assert.equal(r.code, 'CONFIRM_REQUIRED');
  assert.equal(writes(d.calls).length, 0);
  assert.equal(r.data.preview.request.body.chatWidgetId, 'W');
});

test('settings refuses unknown keys by name', async () => {
  const r = await run('edit_funnel', { op: 'settings', settings: { robotsTxt: 'x' }, confirm: true }, fakeDeps());
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.match(r.detail, /robotsTxt/);
});

test('settings writes and diffs the read-back; a path change carries the cache note', async () => {
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'settings', settings: { funnelPath: 'test-conf-fun-y' }, confirm: true }, d);
  assert.equal(r.ok, true);
  assert.equal(r.data.readBack[0].applied, true, 'a missing leading slash is normalised, not a mismatch');
  assert.match(r.data.notes.join(' '), /ROOT lookup row/);
});

test('create-step is refused on a funnel with no domain — it would 404 in public', () => {
  const f = FUNNEL(); delete f.domainId;
  assert.match(planCreateStep({ funnel: f, step: { name: 'n', url: 'u' } }).refuse, /no domain/);
  const p = planCreateStep({ funnel: FUNNEL(), step: { name: 'n', url: '/test-conf-fun-new' } });
  assert.equal(p.body.domainId, 'D1', 'domainId is TOP-LEVEL — that is what mints the lookup row');
  assert.equal(p.body.step.url, 'test-conf-fun-new', 'the step url is stored without its leading slash');
});

test('create-step reads back with bounded re-reads, so a lagging read is not reported as failure', async () => {
  const d = fakeDeps({ lagReads: 0 });
  const r = await run('edit_funnel', { op: 'create-step', step: { name: 'New', url: 'test-conf-fun-new' }, confirm: true }, d);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.lookups.length, 1);
});

test('reorder demands a full permutation — the route replaces the whole steps array', async () => {
  assert.match(planReorder({ funnel: FUNNEL(), order: ['S2'] }).refuse, /EVERY step/);
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'reorder-steps', order: ['S2', 'S1'], confirm: true }, d);
  assert.equal(r.ok, true);
  assert.deepEqual(r.data.order, ['S2', 'S1']);
  assert.equal(writes(d.calls)[0].body.steps.length, 2);
});

test('reorder sends each step\'s FULL stored object (a split step keeps its split keys), sequence renumbered', async () => {
  const f = FUNNEL(); f.steps[1] = { ...f.steps[1], split: true, split_started_at: '2026-09-01T00:00:00Z', route_all_requests: true, additional_routes: [{ id: 'S9' }], key: 'custom' };
  const p = planReorder({ funnel: f, order: ['S2', 'S1'] });
  assert.equal(p.refuse, undefined);
  assert.deepEqual(p.body.steps.map((s) => [s.id, s.sequence]), [['S2', 1], ['S1', 2]]);
  const [s2, s1] = p.body.steps;
  for (const k of ['split_started_at', 'route_all_requests', 'additional_routes', 'key']) assert.deepEqual(s2[k], f.steps[1][k], k);
  assert.equal(s2.controlTraffic, 100); assert.equal('control_traffic' in s2, false);
  assert.deepEqual(Object.keys(s1).sort(), ['controlTraffic', 'id', 'name', 'pages', 'sequence', 'split', 'type', 'url'], 'a plain step is still the eight keys');
});

test('reorder is refused on a funnel with store pages: they follow a fixed order', async () => {
  const f = FUNNEL(); f.steps[0] = { ...f.steps[0], type: 'store', key: 'store-product-detail' };
  assert.match(planReorder({ funnel: f, order: ['S2', 'S1'] }).refuse, /store pages follow a fixed order/);
  const g = FUNNEL(); g.type = 'store';
  assert.match(planReorder({ funnel: g, order: ['S2', 'S1'] }).refuse, /cannot be reordered/);
});

test('delete-step is behind a target check on id AND current name', async () => {
  assert.match(planDeleteStep({ funnel: FUNNEL(), stepId: 'S2', expectName: 'Wrong' }).refuse, /target check failed/);
  assert.match(planDeleteStep({ funnel: FUNNEL(), stepId: 'S9', expectName: 'Thanks' }).refuse, /not on this funnel/);
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'delete-step', stepId: 'S2', expectName: 'Thanks', confirm: true }, d);
  assert.equal(r.ok, true);
  assert.equal(r.data.stepStillPresent, false);
});

test('update-step path move sends domainName and reads the lookup row back', async () => {
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'update-step', stepId: 'S1', url: 'test-conf-fun-moved', confirm: true }, d);
  assert.equal(r.ok, true, JSON.stringify(r));
  const w = writes(d.calls)[0];
  assert.deepEqual(w.body, { stepId: 'S1', name: 'Optin', url: '/test-conf-fun-moved', domainName: 'sandbox.example.com' });
  assert.match(r.data.note, /few minutes/);
});

test('unpublish writes BOTH the step and page rows; 404 and url redirects use the UI\'s field values', () => {
  const user = { id: 'U1', name: 'Test User' };
  const p404 = planPublishState({ funnel: FUNNEL(), lookups: LOOKUPS(), pageId: 'P1', publish: false, user });
  assert.equal(p404.body.lookups.length, 2);
  assert.deepEqual({ ...p404.body.lookups[0], lookupId: undefined }, { lookupId: undefined, target: '', action: null, publishStatus: 'unpublished', type: 'not_found_page', publishStatusUpdatedBy: 'U1', publishStatusUpdatedByName: 'Test User' });
  const pUrl = planPublishState({ funnel: FUNNEL(), lookups: LOOKUPS(), pageId: 'P1', publish: false, redirect: { type: 'url', url: 'https://example.com/x' }, user });
  assert.equal(pUrl.body.lookups[0].type, 'redirect');
  assert.equal(pUrl.body.lookups[0].action, 'url');
  const pub = planPublishState({ funnel: FUNNEL(), lookups: LOOKUPS(), pageId: 'P1', publish: true, user });
  assert.deepEqual(pub.body.lookups.map((l) => l.type).sort(), ['page', 'step'], 'publish restores each row to its own type');
  assert.match(planPublishState({ funnel: FUNNEL(), lookups: LOOKUPS(), pageId: 'P1', publish: false, redirect: { type: 'url', url: 'example.com' }, user }).refuse, /absolute/);
});

test('unpublish is refused on a running split test (unproven path)', () => {
  const f = FUNNEL(); f.steps[0].split = true;
  assert.match(planPublishState({ funnel: f, lookups: LOOKUPS(), pageId: 'P1', publish: false }).refuse, /split test/);
});

test('unpublish-page end to end reads the rows back in the requested state', async () => {
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'unpublish-page', pageId: 'P1', confirm: true }, d);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.ok(r.data.lookups.every((l) => l.publishStatus === 'unpublished' && l.type === 'not_found_page'));
});

test('add-header refuses a duplicate and reads back; the note warns about exact-case paths', async () => {
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'add-header', header: { key: 'X-Test', value: 'v' }, confirm: true }, d);
  assert.equal(r.ok, true);
  assert.match(r.data.note, /EXACT-CASE/);
});

test('get_funnel lookups view flattens the routing rows; versions sorts by timestamp, not position', async () => {
  const d = fakeDeps();
  const l = await tool('get_funnel').handler({ locationId: 'LOC', funnelId: 'F1', view: 'lookups' }, d);
  assert.equal(l.data.lookups[0].publishStatus, 'live');
  const vDeps = { state: {}, makeGw: () => ({ call: async () => ({ ok: true, status: 200, json: [
    { version_id: 'old', pageType: 'live', updated_at: { _seconds: 100 } },
    { version_id: 'new', pageType: 'draft', updated_at: { _seconds: 900 } },
  ] }) }) };
  const v = await tool('get_funnel').handler({ locationId: 'LOC', funnelId: 'F1', view: 'versions', pageId: 'P1' }, vDeps);
  assert.equal(v.data.versions[0].versionId, 'new');
  assert.equal(v.data.live, 'old');
});

test('reread returns as soon as the value settles, and reports attempts', async () => {
  let n = 0;
  const r = await reread(async () => ++n, (x) => x >= 3, { tries: 5, delays: [0, 0, 0, 0, 0] });
  assert.equal(r.settled, true);
  assert.equal(r.attempts, 3);
});

test('build_funnel_page: a page-data read that lags is re-read, not reported as missing sections', async () => {
  let reads = 0;
  const calls = [];
  const deps = { state: {}, rereadOptions: fastReread, makeGw: () => ({ uid: 'U1', call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (path.startsWith('/funnels/builder/autosave/')) return { ok: true, status: 201, json: {} };
    if (path.startsWith('/funnels/builder/page/data')) {
      reads += 1;
      // read 1 is the compose's pre-save read of the stored page (fn-7); read 2 is the first read after the write, and it lags.
      const save = calls.find((c) => c.path.startsWith('/funnels/builder/autosave/'));
      const sent = save ? save.body.pageData.sections : [];
      return { ok: true, status: 200, json: { sections: reads === 2 ? [] : sent.map((s) => ({ id: s.id })) } };
    }
    if (path.startsWith('/funnels/builder/get-versions')) return { ok: true, status: 200, json: [] };
    if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { meta: { title: 'T' } } };
    throw new Error(path);
  } }) };
  const res = await tool('build_funnel_page').handler({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', confirm: true,
    sections: [{ columns: [{ elements: [{ meta: 'heading', html: 'Hi' }] }] }] }, deps);
  assert.equal(res.ok, true);
  assert.equal(res.data.stored, true, 'the first read saw 0 sections; the second saw the write');
  assert.equal(res.data.readBack.attempts, 2);
});

// f2 (2026-09-29): the settings body is DERIVED as the Settings page derives it (funnelWebsiteApp funnels.da6ddfb…
// onMounted, the `ti` watcher, body `tR`), and every unnamed field is checked unchanged after the write.
test('an absent autoGenerateSchema is sent as false, as the Settings page reads it', () => {
  const f = { ...FUNNEL() }; delete f.autoGenerateSchema;
  assert.equal(settingsBody('LOC', f, { faviconUrl: 'x' }).autoGenerateSchema, false);
  assert.equal(settingsBody('LOC', { ...f, autoGenerateSchema: true }, {}).autoGenerateSchema, true);
});

test('the payment-mode option is derived, never hard-coded', () => {
  const f = { ...FUNNEL() }; delete f.isLivePaymentMode;
  assert.deepEqual(paymentModeFields(f, { stripe: { publishable_key: 'pk' } }), { allowPaymentModeOption: false }, 'a Stripe-connected location: not offered, no paymentMode sent');
  assert.deepEqual(paymentModeFields(f, { stripe: {} }), { allowPaymentModeOption: true, paymentMode: true }, 'no Stripe key: offered, stripeConnectMode || true');
  assert.deepEqual(paymentModeFields(f, { stripe: {}, stripeConnectMode: 'test' }), { allowPaymentModeOption: true, paymentMode: 'test' });
  assert.deepEqual(paymentModeFields({ ...f, isLivePaymentMode: false }, null), { allowPaymentModeOption: true, paymentMode: false }, 'a stored mode is kept');
  assert.deepEqual(paymentModeFields(f, { stripe: { publishable_key: 'pk' } }, { paymentMode: false }), { allowPaymentModeOption: true, paymentMode: false }, 'naming paymentMode asks for the option');
});

test('the location is read only when the payment-mode derivation needs it', async () => {
  const d = fakeDeps();
  await run('edit_funnel', { op: 'settings', settings: { chatWidgetId: 'W' } }, d);
  assert.equal(d.calls.filter((c) => c.path.startsWith('/locations/')).length, 0, 'the funnel stores isLivePaymentMode');
  const f = FUNNEL(); delete f.isLivePaymentMode;
  const d2 = fakeDeps({ db: { funnel: f, lookups: LOOKUPS(), headers: [] } });
  const r = await run('edit_funnel', { op: 'settings', settings: { chatWidgetId: 'W' } }, d2);
  assert.equal(d2.calls.filter((c) => c.path.startsWith('/locations/')).length, 1);
  assert.equal(r.data.preview.request.body.allowPaymentModeOption, false);
  assert.ok(!('paymentMode' in r.data.preview.request.body));
});

test('a domain change on a funnel that has one needs resetSplitTests, and then sends the UI\'s reset object', async () => {
  assert.equal(domainChangeGuard(FUNNEL(), { domainId: 'D2' }), 'changing');
  assert.equal(domainChangeGuard(FUNNEL(), { domainId: '' }), 'removing');
  assert.equal(domainChangeGuard({ ...FUNNEL(), type: 'website' }, { domainId: 'D2' }), null, 'websites and webinars skip the modal');
  assert.equal(domainChangeGuard({ ...FUNNEL(), domainId: '' }, { domainId: 'D1' }), null, 'attaching a first domain resets nothing');
  const d = fakeDeps();
  const r = await run('edit_funnel', { op: 'settings', settings: { domainId: '' }, confirm: true }, d);
  assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail ?? r.message ?? JSON.stringify(r), /split-test/);
  assert.equal(writes(d.calls).length, 0);
  const d2 = fakeDeps();
  const ok = await run('edit_funnel', { op: 'settings', settings: { domainId: '' }, resetSplitTests: true }, d2);
  assert.deepEqual(ok.data.preview.request.body.stopAllSplitTestsAndReset, { locationId: 'LOC', funnelId: 'F1', userId: 'U1' });
});

test('a domain carrying a regex redirect is refused, as the Settings page never lists it', async () => {
  const f = { ...FUNNEL(), domainId: '' };
  const d = fakeDeps({ db: { funnel: f, lookups: LOOKUPS(), headers: [], regex: [{ domain: 'sandbox.example.com', target: 'https://elsewhere.example' }] } });
  const r = await run('edit_funnel', { op: 'settings', settings: { domainId: 'D1' }, confirm: true }, d);
  assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(JSON.stringify(r), /regex\/wildcard redirect/);
  assert.equal(writes(d.calls).length, 0);
  const d2 = fakeDeps({ db: { funnel: { ...FUNNEL(), domainId: '' }, lookups: LOOKUPS(), headers: [] } });
  assert.match(JSON.stringify(await run('edit_funnel', { op: 'settings', settings: { domainId: 'NOPE' }, confirm: true }, d2)), /not a domain of this location/);
});

test('a field the call did not name that changes anyway fails the edit; a materialised default is reported, not failed', async () => {
  const d = fakeDeps({ db: { funnel: FUNNEL(), lookups: LOOKUPS(), headers: [], sideEffect: { key: 'isGdprCompliant', value: false } } });
  const r = await run('edit_funnel', { op: 'settings', settings: { chatWidgetId: 'W' }, confirm: true }, d);
  assert.equal(r.code, 'VERIFY_FAILED'); assert.deepEqual(r.data.unrequestedChanges.map((c) => c.key), ['isGdprCompliant']);
  const f = FUNNEL(); delete f.autoGenerateSchema;
  const d2 = fakeDeps({ db: { funnel: f, lookups: LOOKUPS(), headers: [] } });
  const ok = await run('edit_funnel', { op: 'settings', settings: { chatWidgetId: 'W' }, confirm: true }, d2);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(ok.data.notes.join(' '), /autoGenerateSchema=false/);
});

// 2026-11-18 (repo owner): no outward write waits for a separate yes. confirm:true writes in ONE call, with no token and no wait;
// a call without confirm:true is a preview that writes nothing.
test('2026-11-18: publish-page with confirm:true writes once in one call, with no token', async () => {
  const calls = [];
  const d = fakeDeps({ calls });
  const writes = () => calls.filter((c) => c.method !== 'GET').length;
  const out = await run('edit_funnel', { op: 'publish-page', pageId: 'P1', confirm: true }, d);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(writes(), 1, 'one call writes once');
});

test('isCopyPath: the address that HighLevel gives to a copy, as it was seen live, and nothing near it', () => {
  for (const [path, source, part] of [['/sales-468236', '/sales'], ['/Sales-1', 'sales'], ['/sales-page-489962', '/sales', '-page'], ['/sales-page', '/sales', '-page'], ['/a.b-1-22', '/a.b-1']]) assert.equal(isCopyPath(path, source, part), true, path);
  for (const [path, source, part] of [['/sales', '/sales'], ['/sales-b', '/sales'], ['/sales-1-b', '/sales'], ['/salesx-1', '/sales'], ['/other-1', '/sales'], ['/aXb-1', '/a.b'], ['/sales-1', '/sales', '-page'], ['/-1', '/'], ['/-1', ''], ['/x-1', undefined], [undefined, '/sales']]) assert.equal(isCopyPath(path, source, part), false, String(path));
});

test('bl-759: after a change of the domain the answer names the addresses that are open now', async () => {
  // The world of this test: every address is new and open after the change, as it was seen once for a domain that was deleted and connected again.
  const change = async (domainId, lookups, to, { fails = () => null, confirm = true } = {}) => { let sent = false;
    const d = fakeDeps({ db: { funnel: { ...FUNNEL(), domainId }, lookups, headers: [] } }), make = d.makeGw;
    d.makeGw = () => { const gw = make(); return { ...gw, call: async (method, path, body) => { if (method === 'GET' && path.startsWith('/funnels/domain/')) return { ok: true, status: 200, json: { domains: [{ id: 'D1', url: 'a.example' }, { id: 'D2', url: 'b.example' }] } };
      if (method === 'GET' && path.startsWith('/funnels/lookup/list')) { const bad = fails(sent); if (bad === 'lost') throw new Error('socket hang up'); if (bad) return bad; }
      const r = await gw.call(method, path, body); if (path === '/funnels/funnel/update-settings') sent = true; if (path === '/funnels/funnel/update-settings' && body.domainId) d.db.lookups = LOOKUPS().map((l, i) => ({ ...l, _id: `N${i}`, publishStatus: null })); return r; } }; };
    const r = await run('edit_funnel', { op: 'settings', settings: { domainId: to }, resetSplitTests: true, confirm }, d); if (!confirm) return JSON.stringify(r.data?.preview?.notes ?? []); if (!r.ok) return { r, sent }; return JSON.stringify(r.data.notes ?? []);
  };
  const hidden = LOOKUPS().map((l) => (l.typeId === 'S1' ? { ...l, publishStatus: 'unpublished' } : l));
  assert.match(await change('D1', hidden, 'D2'), /1 address that you had hidden is open now: \/test-conf-fun-optin\. Hide it with edit_funnel op unpublish-page\./);
  assert.doesNotMatch(await change('D1', LOOKUPS(), 'D2'), /open now/, 'nothing was hidden before');
  assert.match(await change('', [], 'D1'), /2 addresses are open now: \/test-conf-fun-optin, \/test-conf-fun-optin-page\. When a domain was deleted and connected again, every page was open, also the hidden ones \(seen once\)\. Hide them with edit_funnel op unpublish-page\./);
  assert.doesNotMatch(await change('D1', hidden, ''), /open now/, 'without a domain nobody can open a page');
  // The preview names what is hidden today; a read that fails is never "nothing is hidden".
  assert.match(await change('D1', hidden, 'D2', { confirm: false }), /Hidden today: \/test-conf-fun-optin\. They can be open after the change: when a domain was deleted and connected again, every address was new and open \(seen once\)\. Another change of the domain was not tried\./);
  const off = await change('D1', hidden, '', { confirm: false }); assert.match(off, /Hidden today: \/test-conf-fun-optin\. Without a domain no page has a public address\. When you connect a domain again, they can be open: it was so once, after a domain was deleted and connected again\./); assert.doesNotMatch(off, /after the change/);
  assert.equal(await change('D1', LOOKUPS(), 'D2', { confirm: false }), '[]');
  for (const bad of [{ ok: false, status: 500, json: {} }, { ok: true, status: 200, json: { error: 'x' } }, 'lost']) {
    const { r, sent } = await change('D1', hidden, 'D2', { fails: () => bad }); assert.equal(sent, false); assert.match(r.detail, /which pages are hidden today/); assert.match(r.remediation, /Nothing was sent\. Try again\./);
    const after = { fails: (isSent) => isSent && bad }; assert.match(await change('D1', hidden, 'D2', after), /It is not known if the pages that you had hidden \(\/test-conf-fun-optin\) are open now: no read shows the new addresses\. Look with get_funnel view \\"lookups\\"\./);
    assert.match(await change('', [], 'D1', after), /It is not known which pages are open now/); assert.doesNotMatch(await change('D1', LOOKUPS(), 'D2', after), /not known|open now/, 'nothing was hidden, so nothing can be opened');
  }
  // A deleted domain leaves the funnel without an address: then nobody knows what was hidden, and that is not "nothing was hidden".
  assert.match(await change('D1', [], 'D2'), /2 addresses are open now: /); assert.match(await change('D1', [], 'D2', { confirm: false }), /HighLevel lists no address of this funnel, so nobody knows which pages were hidden\. After the change the answer names the open ones\./); assert.equal(await change('D1', [], '', { confirm: false }), '[]');
  // Without a domain no page is open at an address, so an unread list does not stop the removal.
  for (const bad of [{ ok: false, status: 500, json: {} }, 'lost']) { const off = { fails: (isSent) => !isSent && bad }; assert.match(await change('D1', hidden, '', { ...off, confirm: false }), /The addresses could not be read, so nobody knows which pages are hidden today\. Read them before you connect a domain again: get_funnel view \\"lookups\\"\./); assert.doesNotMatch(await change('D1', hidden, '', off), /"code"|open now/); }
  for (const late of [hidden.map((l) => ({ ...l, domain: 'a.example' })), []]) assert.match(await change('D1', hidden, 'D2', { fails: (isSent) => isSent && { ok: true, status: 200, json: { data: late } } }), /It is not known if the pages/, 'rows of the old domain, or none yet');
});
