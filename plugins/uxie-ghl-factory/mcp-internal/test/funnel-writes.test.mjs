// Every write op of edit_funnel after a 503 or a lost connection: a separate read decides, and the write is sent once.
// The fake stores each change, so a read shows what HighLevel would show.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { nextFunnelRead, recordReads } from '../core/funnel-writes.mjs';
import { newPageNote } from '../core/public-state.mjs';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
setPublishMinAgeForTests(0);

const tool = TOOLS.find((t) => t.name === 'edit_funnel');
const PIXEL = '1'.repeat(15);
const step = (n, more = {}) => ({ id: `S${n}`, name: `Step ${n}`, url: `/test-step-${n}`, type: 'optin_funnel_page', pages: [`P${n}`], sequence: n, split: false, control_traffic: 100, ...more });
const lookup = (n, more = {}) => ({ _id: `L${n}`, type: 'step', typeId: `S${n}`, path: `/test-step-${n}`, domain: 'www.example.com', publishStatus: 'live', ...more });
const start = () => ({
  funnel: { _id: 'F1', name: 'TEST-FUNNEL', type: 'funnel', url: '/test-funnel', domainId: 'D1', trackingCodeHead: 'old', trackingCodeBody: '', faviconUrl: '', isLivePaymentMode: false, chatWidgetId: '', imageOptimization: true,
    isGdprCompliant: true, isOptimisePageLoad: true, requireCreditCard: false, storeCurrencyFormatting: false, autoGenerateSchema: true, securityHeaders: [{ key: 'X-Old', value: '1' }],
    steps: [step(1), step(2), step(3, { pages: ['P3', 'P4'] })] },
  lookups: [lookup(1), lookup(2), lookup(3), lookup(4, { type: 'page', typeId: 'P1', path: '/test-step-1-page' })],
  pages: ['P1', 'P2', 'P3', 'P4', 'P5'].map((id) => ({ _id: id, name: `Page ${id}`, stepId: id === 'P5' ? 'S1' : `S${id === 'P4' ? 3 : id[1]}`, deleted: id === 'P5' })),
  events: [{ _id: 'E1', pixelId: PIXEL, level: 'funnel', events: ['purchase'], pageIds: [], conversionEnabled: false }],
  products: [{ _id: 'SP1', name: 'Widget', displayText: '', product: { _id: 'PR1' }, price: { _id: 'PC1' }, bumpProduct: false, quantity: { max: 1, allowMultiple: false }, authorizeAmount: 0 }],
  headers: [{ key: 'X-Old', value: '1' }],
  cookie: { isCookieEnabled: true, complianceType: 'opt-in', msgDescription: 'Old text', consentExpiration: 30, layoutSettings: { position: 'bottom' } },
  docs: [{ _id: 'F1', name: 'TEST-FUNNEL', type: 'funnel' }], copies: {},
});

/** op, args; write: the one write that is answered badly; apply(db, body): what HighLevel stores; twice: a second send makes a second object. */
const OPS = [
  { op: 'settings', args: { settings: { headTrackingCode: 'new' } }, write: 'POST /funnels/funnel/update-settings', apply: (d, b) => { d.funnel.trackingCodeHead = b.headTrackingCode; } },
  { op: 'settings', name: 'settings, a code taken away', args: { settings: { headTrackingCode: '' } }, write: 'POST /funnels/funnel/update-settings', apply: (d, b) => { d.funnel.trackingCodeHead = b.headTrackingCode; } },
  { op: 'create-step', args: { step: { name: 'New', url: '/test-new' } }, twice: true, write: 'POST /funnels/funnel/create-step',
    apply: (d, b) => { d.funnel.steps.push({ ...b.step, url: '/test-new', pages: ['P9'], sequence: 9 }); d.lookups.push({ _id: 'L9', type: 'step', typeId: b.step.id, path: '/test-new' }); } },
  { op: 'update-step', args: { stepId: 'S3', name: 'Renamed' }, write: 'PUT /funnels/funnel/step/F1', apply: (d, b) => { d.funnel.steps.find((s) => s.id === b.stepId).name = b.name; } },
  { op: 'reorder-steps', args: { order: ['S2', 'S1', 'S3'] }, write: 'PATCH /funnels/funnel/update/F1', apply: (d, b) => { for (const x of b.steps) d.funnel.steps.find((s) => s.id === x.id).sequence = x.sequence; } },
  { op: 'clone-step', args: { stepId: 'S1' }, twice: true, write: 'POST /funnels/funnel/clone-funnel-step/', apply: (d) => { const id = `S8${d.funnel.steps.length}`, url = '/test-step-1-468236'; d.funnel.steps.push(step(8, { id, url, name: 'Step 1 (Clone)' })); d.lookups.push({ _id: `L${id}`, type: 'step', typeId: id, path: url }); } },
  { op: 'delete-step', args: { stepId: 'S2', expectName: 'Step 2' }, write: 'POST /funnels/funnel/delete-step', apply: (d, b) => { d.funnel.steps = d.funnel.steps.filter((s) => s.id !== b.stepId); d.lookups = d.lookups.filter((r) => r.typeId !== b.stepId); } },
  { op: 'unpublish-page', args: { pageId: 'P1' }, write: 'PUT /funnels/lookup/multiple', apply: (d, b) => { for (const l of b.lookups) Object.assign(d.lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type }); } },
  { op: 'publish-page', args: { pageId: 'P1' }, from: (d) => { for (const l of d.lookups) if (['S1', 'P1'].includes(l.typeId)) Object.assign(l, { publishStatus: 'unpublished', type: 'redirect' }); }, write: 'PUT /funnels/lookup/multiple',
    apply: (d, b) => { for (const l of b.lookups) Object.assign(d.lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type }); } },
  { op: 'set-cookie-consent', args: { cookieConsent: { message: 'New text' } }, write: 'POST /funnels/funnel/cookie-consent', apply: (d, b) => { d.cookie = { ...b }; } },
  { op: 'add-header', args: { header: { key: 'X-New', value: '2' } }, write: 'POST /funnels/funnel/headers', apply: (d, b) => { d.headers.push({ key: b.key, value: b.value }); } },
  { op: 'edit-header', args: { header: { key: 'X-Old', value: '2' } }, write: 'PUT /funnels/funnel/headers', apply: (d, b) => { d.headers.find((h) => h.key === b.key).value = b.value; } },
  { op: 'delete-header', args: { header: { key: 'X-Old', expectValue: '1' } }, write: 'POST /funnels/funnel/headers/delete', apply: (d, b) => { d.headers = d.headers.filter((h) => h.key !== b.key); } },
  { op: 'add-event', args: { event: { pixelId: PIXEL.replace('1', '2'), level: 'funnel', events: ['purchase'] } }, twice: true, write: 'POST /funnels/event', apply: (d, b) => { const row = { _id: `E${d.events.length + 1}`, pageIds: [], ...b }; d.events.push(row); return row; } },
  { op: 'edit-event', args: { event: { eventId: 'E1', expectPixelId: PIXEL, pixelId: PIXEL.replace('1', '3') } }, write: 'PATCH /funnels/event/E1', apply: (d, b) => { Object.assign(d.events[0], b); } },
  { op: 'delete-event', args: { event: { eventId: 'E1', expectPixelId: PIXEL } }, write: 'DELETE /funnels/event/E1', apply: (d) => { d.events = []; } },
  { op: 'split-test', name: 'split-test declare-winner', args: { action: 'declare-winner', stepId: 'S3', winnerPageId: 'P3' }, write: 'POST /funnels/funnel/update-funnel-and-page', apply: (d) => { Object.assign(d.funnel.steps[2], { pages: ['P3'], split: false }); d.pages[3].deleted = true; },
    from: (d) => { d.funnel.steps[2].split = true; } },
  { op: 'clone-funnel', args: { name: 'TEST-COPY' }, twice: true, write: 'POST /funnels/funnel/clone-funnel-to-locations', apply: (d, b) => { const id = `C${d.docs.length}`; d.docs.push({ _id: id, name: b.funnelName, type: 'funnel' }); d.copies[id] = { ...structuredClone(d.funnel), _id: id, name: b.funnelName }; } },
  { op: 'archive-page', args: { pageId: 'P4', expectName: 'Page P4' }, write: 'POST /funnels/funnel/update-funnel-and-page', apply: (d) => { d.funnel.steps[2].pages = ['P3']; d.pages[3].deleted = true; } },
  { op: 'restore-page', args: { pageId: 'P5' }, write: 'POST /funnels/funnel/update-funnel-and-page', apply: (d) => { d.funnel.steps[0].pages = ['P1', 'P5']; d.pages[4].deleted = false; d.lookups.push(lookup(5, { type: 'page', typeId: 'P5', path: '/page-p5' })); } },
  { op: 'import-page', args: { stepId: 'S1', sourceFunnelId: 'F1', sourceStepId: 'S2' }, twice: true, write: 'POST /funnels/funnel/clone-funnel-step/', apply: (d) => { const id = `P2${d.lookups.length}`; d.funnel.steps[0].pages.push(id); d.lookups.push(lookup(6, { _id: id, type: 'page', typeId: id, path: `/test-step-2-page-${700000 + d.lookups.length}` })); } },
  { op: 'add-step-product', args: { stepId: 'S1', expectName: 'Step 1', productId: 'PR2', priceId: 'PC2' }, twice: true, write: 'POST /funnels/order-form/products', apply: (d, b) => { const row = { ...b, _id: `SP${d.products.length + 1}` }; d.products.push(row); return row; } },
  { op: 'edit-step-product', args: { stepId: 'S1', stepProductId: 'SP1', expectName: 'Widget', displayText: 'New text' }, write: 'PUT /funnels/order-form/products/SP1', apply: (d, b) => { Object.assign(d.products[0], b); } },
  { op: 'delete-step-product', args: { stepId: 'S1', stepProductId: 'SP1', expectName: 'Widget' }, write: 'DELETE /funnels/order-form/products/SP1', apply: (d) => { d.products = []; } },
  { op: 'delete-funnel', args: { expectName: 'TEST-FUNNEL' }, from: (d) => { for (const l of d.lookups) l.publishStatus = 'unpublished'; }, write: 'POST /funnels/funnel/delete', apply: (d) => { d.gone = true; } },
  { op: 'delete-store', args: { expectName: 'TEST-FUNNEL' }, from: (d) => { d.funnel.isStoreActive = true; d.funnel.steps.push(step(7, { type: 'store', key: 'store-cart' })); }, write: 'POST /funnels/funnel/delete-store',
    apply: (d) => { d.funnel.isStoreActive = false; d.funnel.steps = d.funnel.steps.filter((s) => s.type !== 'store'); } },
  { op: 'add-product-page', args: { name: 'Detail', url: '/test-detail', productIds: ['PR1'] }, twice: true, from: (d) => { d.funnel.type = 'website'; d.funnel.isStoreActive = true; }, write: 'POST /funnels/funnel/create-custom-product-detail-page',
    apply: (d, b) => { d.funnel.steps.push({ ...b.step, pages: ['P10'] }); } },
];

/** mode: '503' or 'lost' (stored all the same), 'unsaved' (503, not stored), 'unread' (503, stored, the reads after it fail), 'blind' (accepted, and the reads after it fail), 'late' (accepted; the first two reads of each path are old). */
function server(c, mode) {
  const db = start();
  c.from?.(db);
  const old = structuredClone(db);
  const calls = [];
  let written = false; const lateReads = new Map();
  let trace = 0;   // each answer has its own trace id: that is no change of the funnel
  const j = (json, status = 200) => ({ ok: status < 300, status, json: Array.isArray(json) ? structuredClone(json) : { ...structuredClone(json), traceId: `t${trace += 1}` } });
  const read = (path, d) => {
    const id = decodeURIComponent(path.split('/')[4]?.split('?')[0] ?? '');
    if (path.startsWith('/funnels/funnel/fetch/')) return d.gone ? j({ message: 'Funnel does not exist or is deleted' }, 400) : j(id === 'F1' ? d.funnel : d.copies[id]);
    if (path.startsWith('/funnels/lookup/list')) return j({ data: path.includes('funnelId=F1') ? d.lookups : [] });
    if (path.startsWith('/funnels/funnel/list')) return j({ funnels: d.docs, count: d.docs.length });
    if (path.startsWith('/funnels/page/list')) return j(d.pages);
    if (path.startsWith('/funnels/page/')) return j(d.pages.find((p) => path.includes(p._id)) ?? {});
    if (path.startsWith('/funnels/event')) return j({ events: d.events });
    if (path.startsWith('/funnels/order-form/products/')) return j({ products: d.products });
    if (path.startsWith('/funnels/funnel/headers')) return j({ securityHeaders: d.headers });
    if (path.startsWith('/funnels/funnel/cookie-consent')) return j({ data: d.cookie });
    if (path.startsWith('/funnels/domain/')) return j({ domains: [{ id: 'D1', url: 'www.example.com' }] });
    if (path.startsWith('/funnels/builder/page/data')) return j({ sections: [{ id: 'x', elements: [{ meta: 'store-pdp-v2-title' }] }] });
    if (path.startsWith('/users/')) return j({ firstName: 'Test' });
    if (/^\/products\/[^/]+\/price/.test(path)) return j({ prices: [{ _id: 'PC2', name: 'One', amount: 1, currency: 'USD', type: 'one_time' }] });
    if (/^\/products\//.test(path)) return j({ _id: path.split('/')[2].split('?')[0], name: 'Product' });
    if (path.startsWith('/locations/')) return j({ location: { stripe: { publishable_key: 'x' }, stripeConnectMode: true } });
    return j([]);
  };
  const call = async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') {
      if (written && ['unread', 'blind'].includes(mode)) return j({}, 502);
      if (written && mode === 'late') { const n = lateReads.get(path) ?? 0; lateReads.set(path, n + 1); if (n < 2) return read(path, old); }
      return read(path, db);
    }
    if (`${method} ${path}` === c.write) {
      let answer = {};
      if (mode === 'refused') return j({ message: 'not valid' }, 422);
      if (mode !== 'unsaved') answer = c.apply(db, body) ?? {};
      written = true;
      if (mode === 'lost') throw new Error('socket hang up');
      return ['late', 'ok', 'blind'].includes(mode) ? j(answer, 201) : j({ message: 'upstream' }, 503);
    }
    // A new page is hidden after the write (core/public-state.mjs).
    if (`${method} ${path}` === 'PUT /funnels/lookup/multiple') for (const l of body.lookups) Object.assign(db.lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type });
    return j({});
  };
  return { db, calls, deps: { state: {}, rereadOptions: { sleep: async () => {} }, makeGw: () => ({ call, uid: 'U1' }) } };
}
const run = async (c, mode) => {
  const s = server(c, mode);
  const args = { locationId: 'LOC', funnelId: 'F1', op: c.op, confirm: true, ...c.args };
  const first = await tool.handler(args, s.deps);
  const r = first.data?.confirmationToken ? await tool.handler({ ...args, confirmationToken: first.data.confirmationToken }, s.deps) : first;
  return { r, sent: s.calls.filter((x) => `${x.method} ${x.path}` === c.write).length, calls: s.calls };
};

test('every op of edit_funnel has a case: a new op cannot call a saved change "failed"', () => {
  const elsewhere = ['add-store'];   // funnel-objects.test.mjs
  assert.deepEqual(tool.inputSchema.shape.op.options.filter((op) => !elsewhere.includes(op) && !OPS.some((c) => c.op === op)), []);
});

for (const c of OPS) {
  const name = c.name ?? c.op;
  test(`${name}: accepted → ok, and with late reads too`, async () => {
    for (const mode of ['ok', 'late']) {
      const { r, sent } = await run(c, mode);
      assert.equal(r.ok, true, `${mode}: ${JSON.stringify(r).slice(0, 700)}`); assert.equal(sent, 1); assert.equal('writeAnswer' in r.data, false);
    }
  });
  test(`${name}: 503 or no answer, but it is saved → ok, sent once`, async () => {
    for (const mode of ['503', 'lost']) {
      const { r, sent } = await run(c, mode);
      assert.equal(r.ok, true, `${mode}: ${JSON.stringify(r).slice(0, 700)}`); assert.equal(sent, 1);
      assert.equal(r.data.answer, 'saved'); assert.equal(r.data.writeAnswer, mode === 'lost' ? 'no answer' : 503); assert.match(r.data.writeNote, /Do not send it again/);
    }
  });
  test(`${name}: 503 and nothing changed → VERIFY_FAILED`, async () => {
    const { r, sent } = await run(c, 'unsaved');
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 700)); assert.equal(r.data.answer, 'not-saved'); assert.equal(sent, 1); assert.doesNotMatch(r.detail, /The reads show/);
    if (c.twice) assert.match(r.remediation, /Directly before you send it again, read once more: \w+ \{/); else assert.match(r.remediation, /send the same call again/);
  });
  test(`${name}: a refusal stays a refusal, and nothing is read for it`, async () => {
    const { r, sent } = await run(c, 'refused');
    assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r).slice(0, 500)); assert.equal(sent, 1); assert.equal(r.data?.answer, undefined);
  });
  test(`${name}: accepted or 503, and a read after it answers 404, 400, or 200 without a list → VERIFY_UNCLEAR, never ok`, async () => {
    for (const [status, more] of [[404], [400], [200], [200, { message: 'partial' }]]) for (const mode of ['503', 'ok', 'unsaved']) {
      const s = server(c, mode); const inner = s.deps.makeGw().call; let sent = 0;
      const call = async (method, path, body) => {
        if (`${method} ${path}` === c.write) { sent += 1; return inner(method, path, body); }
        return sent && method === 'GET' ? { ok: status === 200, status, json: { traceId: 't', ...more } } : inner(method, path, body);
      };
      if (c.op === 'delete-funnel' && status !== 200) continue;   // here that refusal is the answer: the funnel is gone
      const r = await tool.handler({ locationId: 'LOC', funnelId: 'F1', op: c.op, confirm: true, ...c.args }, { ...s.deps, makeGw: () => ({ call, uid: 'U1' }) });
      assert.equal(r.code, 'VERIFY_UNCLEAR', `${status} ${mode}: ${JSON.stringify(r).slice(0, 600)}`); assert.equal(sent, 1);
    }
  });
  test(`${name}: 503 or accepted, and the reads after it fail → VERIFY_UNCLEAR with the read to do, never ok`, async () => {
    for (const mode of ['unread', 'blind']) {
      const { r, sent } = await run(c, mode);
      assert.equal(r.code, 'VERIFY_UNCLEAR', `${mode}: ${JSON.stringify(r).slice(0, 700)}`); assert.equal(sent, 1);
      assert.match(r.detail, /5 of 5 reads failed \(HTTP 502\)/); assert.equal(r.data.op, c.op); assert.doesNotMatch(r.detail, /undefined|The reads show/);
      const [first, rest] = r.remediation.split('before it.'); assert.match(first, /^Read first: (get_funnel|find_ghl_site) \{.*\}\. Do not send the write again $/);
      if (newPageNote({ op: c.op, ...c.args })) assert.match(rest, /^ The new page can be public already\./); else assert.equal(rest, '');
      const next = TOOLS.find((t) => t.name === r.data.nextRead.tool); assert.ok(next.inputSchema.safeParse(r.data.nextRead.args).success, JSON.stringify(r.data.nextRead));
    }
  });
}

// add-variation is three writes: clone the control page, put the clone on the step, give it a path.
const VARIATION = { op: 'split-test', args: { action: 'add-variation', stepId: 'S1', variationPath: '/test-b' } };
const WRITES = {
  'POST /funnels/funnel/clone-control-page/': (d) => { d.pages.push({ _id: 'PV', name: 'Step 1', stepId: 'S1', deleted: false }); return { pageId: 'PV' }; },
  'PUT /funnels/funnel/step/F1': (d, b) => { d.funnel.steps[0].pages = b.pages; },
  'POST /funnels/lookup/create': (d, b) => { d.lookups.push({ _id: 'LV', ...b }); },
};
for (const [bad, apply] of Object.entries(WRITES)) {
  const go = async (mode) => {
    const c = { ...VARIATION, write: bad, apply };
    const s = server(c, mode); const inner = s.deps.makeGw().call;
    const call = async (method, path, body) => {
      const key = `${method} ${path}`;
      if (key !== bad && WRITES[key]) { s.calls.push({ method, path, body }); return { ok: true, status: 201, json: WRITES[key](s.db, body) ?? {} }; }
      if (path === '/funnels/lookup/exists') return { ok: true, status: 200, json: { exists: false } };
      return inner(method, path, body);
    };
    const r = await tool.handler({ locationId: 'LOC', funnelId: 'F1', op: c.op, confirm: true, ...c.args }, { ...s.deps, makeGw: () => ({ call, uid: 'U1' }) });
    return { r, sent: Object.keys(WRITES).map((w) => s.calls.filter((x) => `${x.method} ${x.path}` === w).length) };
  };
  test(`split-test add-variation: 503 to ${bad}, but it is saved → ok, each write sent once`, async () => {
    const { r, sent } = await go('503');
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(r.data.variationPageId, 'PV'); assert.deepEqual(sent, [1, 1, 1]); assert.equal(r.data.answer, 'saved');
  });
  test(`split-test add-variation: 503 to ${bad}, not saved or not readable → the honest answer, and nothing more is sent`, async () => {
    for (const [mode, code] of [['unsaved', 'VERIFY_FAILED'], ['unread', 'VERIFY_UNCLEAR']]) {
      const { r, sent } = await go(mode);
      assert.equal(r.code, code, JSON.stringify(r).slice(0, 700)); const at = Object.keys(WRITES).indexOf(bad); assert.deepEqual(sent, [0, 1, 2].map((i) => (i <= at ? 1 : 0)));
      if (at > 0) assert.equal(r.data.variationPageId, 'PV', 'the clone that exists is named');
    }
  });
}

test('the read that an answer names is the view that shows the change', () => {
  const next = (op, more = {}) => nextFunnelRead({ locationId: 'LOC', funnelId: 'F1', op, stepId: 'S1', name: 'Copy', ...more });
  assert.deepEqual(next('clone-funnel'), { tool: 'find_ghl_site', args: { locationId: 'LOC', list: true, search: 'Copy' } });
  assert.deepEqual(next('delete-step'), { tool: 'get_funnel', args: { locationId: 'LOC', funnelId: 'F1', view: 'summary' } });
  assert.deepEqual(next('delete-event').args.view, 'events');
  assert.deepEqual(next('edit-step-product'), { tool: 'get_funnel', args: { locationId: 'LOC', funnelId: 'F1', view: 'step-products', stepId: 'S1' } });
});

test('recordReads keeps what each GET answered, also a lost one, and leaves the rest of the gateway as it is', async () => {
  const gw = { uid: 'U1', who() { return this === gw; }, call: async (method, path) => { if (path === '/lost') throw new Error('fetch failed'); return { ok: true, status: 200, json: { method, path } }; } };
  const kept = new Map(); const serve = new Map([['/known', { ok: true, status: 200, json: 'served' }]]);
  const rec = recordReads(gw, { kept, serve });
  assert.equal(rec.uid, 'U1'); assert.equal(rec.who(), true);
  assert.equal((await rec.call('GET', '/known')).json, 'served'); assert.equal((await rec.call('GET', '/a')).json.path, '/a'); await rec.call('PUT', '/b');
  await assert.rejects(rec.call('GET', '/lost'), /fetch failed/);
  assert.deepEqual([...kept.keys()], ['/known', '/a', '/lost']); assert.deepEqual(kept.get('/lost'), { ok: false, status: null, json: null });
});

test('a third state is unclear and says what the reads show', async () => {
  const c = OPS.find((x) => x.op === 'update-step');
  const { r } = await run({ ...c, apply: (d) => { d.funnel.steps[2].name = 'Somebody else'; } }, '503');
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.match(r.detail, /The reads show: the step did not read back as requested\./);
});

test('set-cookie-consent: "no banner yet" (404) is a state; a banner read that fails is not', async () => {
  const c = { ...OPS.find((x) => x.op === 'set-cookie-consent'), args: { cookieConsent: { enabled: true, acknowledged: true } }, from: (d) => { d.cookie = null; } };
  const go = async (after) => {
    const s = server(c, 'unsaved'); const inner = s.deps.makeGw().call; let sent = 0;
    const call = async (method, path, body) => {
      if (`${method} ${path}` === c.write) sent += 1;
      return method === 'GET' && path.startsWith('/funnels/funnel/cookie-consent') ? { ok: false, status: sent ? after.status : 404, json: { message: sent ? after.message : 'Data url not found' } } : inner(method, path, body);
    };
    return tool.handler({ locationId: 'LOC', funnelId: 'F1', op: c.op, confirm: true, ...c.args }, { ...s.deps, makeGw: () => ({ call, uid: 'U1' }) });
  };
  assert.equal((await go({ status: 404, message: 'Data url not found' })).code, 'VERIFY_FAILED');
  for (const after of [{ status: 404, message: 'no route' }, { status: 500, message: 'Data url not found' }]) assert.equal((await go(after)).code, 'VERIFY_UNCLEAR', JSON.stringify(after));
});
