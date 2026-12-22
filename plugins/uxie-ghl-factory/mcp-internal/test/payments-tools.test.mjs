// W9 phase 2 (payments, p2b-w3-pay-gaps): five read tools. Fakes carry the shapes the 2026-12-09 R / W1 runs recorded
// (knowledge sniffs w9p2-payments-2026-12-09). Nothing here writes; the one POST (gift-card sales) only reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { classifyCall } from '../core/location-binding.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n);
const LOC = 'LOC1';

// routes: [[regex over "METHOD path", respond(m,p,body) => {ok,status,json}]]
const deps = (routes, calls = []) => ({
  state: {},
  makeGw: () => ({
    call: async (m, p, b, o) => {
      calls.push({ m, p, b, o });
      const hit = routes.find(([re]) => re.test(`${m} ${p}`));
      if (!hit) return { ok: false, status: 404, json: { message: 'no route' } };
      const v = typeof hit[1] === 'function' ? hit[1](m, p, b) : hit[1];
      return v.ok === undefined ? { ok: true, status: 200, json: v } : v;
    },
  }),
});
// a by-id invoice read that belongs to LOC (top-level _id and altId, as the Sandbox readback records show)
const MINE = (id) => [new RegExp(`GET /invoices/${id}\\?`), { _id: id, altId: LOC, altType: 'location', liveMode: false, status: 'draft' }];
const bad = (status, message = 'x') => ({ ok: false, status, json: { message } });

const LINK = (o = {}) => ({
  _id: 'PL1', active: true, linkName: 'Deposit', liveMode: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
  priceData: [{ _id: 'pr1', amount: 50, currency: 'USD', quantity: '1', type: 'one_time' }], products: [],
  stats: { paymentLinkUsage: '3' }, altId: LOC, altType: 'location', companyId: 'CMP', captureCustomerAddress: true, branding: 'x', ...o,
});

test('all five tools exist, are read-only, and declare no write capability', () => {
  for (const n of ['get_payment_links', 'get_invoice_share_url', 'get_payment_documents', 'get_gift_card_sales', 'get_payment_mode']) {
    const t = tool(n);
    assert.ok(t, `${n} must be registered`);
    assert.equal(t.readOnly, true, n);
    assert.equal(classifyCall(t, { locationId: LOC }), 'read', n);
    for (const c of t.capabilities) assert.ok(c.method === 'GET' || (n === 'get_gift_card_sales' && c.method === 'POST'), `${n} ${c.method} ${c.path}`);
  }
});

// ---- get_payment_links
test('get_payment_links asks with altId+altType and returns the money-mode fields, not the whole row', async () => {
  const calls = [];
  const r = await tool('get_payment_links').handler({ locationId: LOC }, deps([[/GET \/payment-links\//, { paymentLinks: [LINK()], total: 1, skip: 0, limit: 10 }]], calls));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(calls[0].p, /^\/payment-links\/\?altId=LOC1&altType=location&limit=10&offset=0$/);
  assert.equal(calls[0].m, 'GET');
  const l = r.data.links[0];
  assert.deepEqual(l, { id: 'PL1', name: 'Deposit', active: true, mode: 'test', liveMode: false, createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
    prices: [{ amount: 50, currency: 'USD', quantity: '1', type: 'one_time' }], usage: '3' });
  assert.equal(r.data.total, 1);
  assert.equal(r.data.complete, true);
});

test('get_payment_links: a live link says mode live, and a missing liveMode says unknown (never test)', async () => {
  const r = await tool('get_payment_links').handler({ locationId: LOC }, deps([[/GET \/payment-links\//, { paymentLinks: [LINK({ liveMode: true }), LINK({ _id: 'PL2', liveMode: undefined })], total: 2 }]]));
  assert.equal(r.data.links[0].mode, 'live');
  assert.equal(r.data.links[1].mode, 'unknown');
});

test('get_payment_links: a short first page of a longer list is NOT complete', async () => {
  const r = await tool('get_payment_links').handler({ locationId: LOC, limit: 1 }, deps([[/GET \/payment-links\//, { paymentLinks: [LINK()], total: 5 }]]));
  assert.equal(r.data.complete, false);
  assert.equal(r.data.total, 5);
});

test('get_payment_links with id pages until found, and names a miss as notFound after the last page', async () => {
  const calls = [];
  const pages = { 0: [LINK({ _id: 'A' })], 1: [LINK({ _id: 'B' })] };
  const routes = [[/GET \/payment-links\//, (m, p) => ({ paymentLinks: pages[Number(/offset=(\d+)/.exec(p)[1])] ?? [], total: 2 })]];
  const hit = await tool('get_payment_links').handler({ locationId: LOC, id: 'B', limit: 1 }, deps(routes, calls));
  assert.equal(hit.data.links.length, 1);
  assert.equal(hit.data.links[0].id, 'B');
  const miss = await tool('get_payment_links').handler({ locationId: LOC, id: 'ZZ', limit: 1 }, deps(routes));
  assert.equal(miss.ok, true);
  assert.equal(miss.data.links.length, 0);
  assert.equal(miss.data.notFound, true);
});

test('get_payment_links: a 422 on the first variant tries the next, and a 401 stops at once', async () => {
  const calls = [];
  const second = deps([[/GET \/payment-links\/\?locationId=/, { paymentLinks: [LINK()], total: 1 }], [/GET \/payment-links\/\?altId=/, bad(422, 'locationId is required')]], calls);
  const r = await tool('get_payment_links').handler({ locationId: LOC }, second);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(calls.length, 2);
  const c2 = [];
  const r2 = await tool('get_payment_links').handler({ locationId: LOC }, deps([[/GET/, bad(401, 'denied')]], c2));
  assert.equal(r2.ok, false);
  assert.equal(c2.length, 1, 'a 401 is never retried with another variant');
});

test('get_payment_links: a body with no paymentLinks array is an abort, not an empty list', async () => {
  const r = await tool('get_payment_links').handler({ locationId: LOC }, deps([[/GET/, { total: 0 }]]));
  assert.equal(r.ok, false);
});

test('get_payment_links rejects an id that is not a plain id', async () => {
  const calls = [];
  const r = await tool('get_payment_links').handler({ locationId: LOC, id: '../x' }, deps([[/GET/, {}]], calls));
  assert.equal(r.ok, false);
  assert.equal(calls.length, 0);
});

// ---- get_invoice_share_url
test('get_invoice_share_url returns the long URL, sends no shortUrl, and has no short option', async () => {
  const calls = [];
  const URL_ = 'https://pay.example.test/invoice/INV1';
  const t = tool('get_invoice_share_url');
  assert.equal(Object.keys(t.inputSchema.shape ?? t.inputSchema.properties ?? {}).includes('shortUrl'), false);
  const r = await t.handler({ locationId: LOC, invoiceId: 'INV1' }, deps([MINE('INV1'), [/GET \/invoices\/gen-url/, { url: URL_ }]], calls));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.data.url, URL_);
  assert.match(calls[0].p, /^\/invoices\/INV1\?altId=LOC1&altType=location$/);
  assert.match(calls[1].p, /^\/invoices\/gen-url\?id=INV1&type=invoice&altId=LOC1&altType=location$/);
  assert.doesNotMatch(calls[1].p, /short/i);
});

test('get_invoice_share_url finds the URL wherever the body carries it, and a body with none is an abort', async () => {
  const URL_ = 'https://pay.example.test/x';
  const nested = await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps([MINE('INV1'), [/GET/, { data: { link: URL_ } }]]));
  assert.equal(nested.data.url, URL_);
  const none = await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps([MINE('INV1'), [/GET/, { message: 'ok' }]]));
  assert.equal(none.ok, false);
});

test('get_invoice_share_url: the URL never appears in an error result', async () => {
  const URL_ = 'https://pay.example.test/secret-path';
  const r = await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps([MINE('INV1'), [/GET \/invoices\/gen-url/, { message: URL_, status: 'bad' }]]));
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(r).includes(URL_), false);
});

// ---- get_payment_documents
const INV_LAYOUT = {
  altId: LOC, altType: 'location', traceId: 'T1',
  businessDetails: { name: { visible: true }, phoneNo: { visible: false }, address: { city: { visible: true } }, website: { visible: true } },
  invoiceInformation: { invoiceNumber: { visible: true } },
  invoiceItem: { name: { visible: true, label: 'Item' }, qty: { visible: true, label: 'Qty' } },
  payButton: { label: 'Pay now', color: '#2563eb' }, border: { color: '#cccccc' },
};

test('get_payment_documents invoice_layout returns visibility flags and labels, drops ids and the traceId', async () => {
  const calls = [];
  const r = await tool('get_payment_documents').handler({ locationId: LOC, what: 'invoice_layout' }, deps([[/GET \/invoices\/layout/, INV_LAYOUT]], calls));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(calls[0].p, /^\/invoices\/layout\?altId=LOC1&altType=location$/);
  assert.equal(r.data.document.businessDetails.phoneNo.visible, false);
  assert.equal(r.data.document.invoiceItem.qty.label, 'Qty');
  assert.equal(r.data.document.payButton.color, '#2563eb');
  for (const k of ['altId', 'altType', 'traceId']) assert.equal(k in r.data.document, false, k);
});

test('get_payment_documents: a free-text string under any other key is replaced by its type, never returned', async () => {
  const doc = { ...INV_LAYOUT, businessDetails: { ...INV_LAYOUT.businessDetails, name: { visible: true, value: 'Real Business Name' } }, footer: 'Call 555-0100' };
  const r = await tool('get_payment_documents').handler({ locationId: LOC, what: 'invoice_layout' }, deps([[/GET/, doc]]));
  const s = JSON.stringify(r);
  assert.equal(s.includes('Real Business Name'), false);
  assert.equal(s.includes('555-0100'), false);
  assert.equal(r.data.document.footer, '<string>');
});

test('get_payment_documents estimate_layout reads the estimate route, and other values are refused', async () => {
  const calls = [];
  const est = { altId: LOC, altType: 'location', traceId: 'T', estimateItem: { name: { visible: true, label: 'Item' } } };
  const r = await tool('get_payment_documents').handler({ locationId: LOC, what: 'estimate_layout' }, deps([[/GET \/invoices\/estimate\/layout/, est]], calls));
  assert.equal(r.data.document.estimateItem.name.label, 'Item');
  assert.match(calls[0].p, /^\/invoices\/estimate\/layout\?/);
  const refused = await tool('get_payment_documents').handler({ locationId: LOC, what: 'payment_settings' }, deps([[/GET/, {}]], []));
  assert.equal(refused.ok, false);
});

// ---- get_gift_card_sales
const SALES = { analytics: [{ date: '2026-01-01', totalSales: 0, totalAmount: 0 }, { date: '2026-01-02', totalSales: 2, totalAmount: 50 }, { date: '2026-01-03', totalSales: 0, totalAmount: 0 }],
  summary: { totalSales: 2, totalAmount: 50, averageSalesPerDay: '0.67', averageAmountPerDay: '16.67' }, traceId: 'T' };

test('get_gift_card_sales posts the read body, keeps the days with sales and counts the empty ones', async () => {
  const calls = [];
  const r = await tool('get_gift_card_sales').handler({ locationId: LOC, startDate: '2026-01-01', endDate: '2026-01-03' }, deps([[/POST \/products\/gift-cards\/analytics\/line-chart\/sales/, { ok: true, status: 201, json: SALES }]], calls));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(calls[0].m, 'POST');
  assert.deepEqual(calls[0].b, { altId: LOC, altType: 'location', limit: 10, offset: 0, startDate: '2026-01-01', endDate: '2026-01-03' });
  assert.deepEqual(r.data.days, [{ date: '2026-01-02', totalSales: 2, totalAmount: 50 }]);
  assert.equal(r.data.daysInRange, 3);
  assert.equal(r.data.daysWithoutSales, 2);
  assert.equal(r.data.summary.totalAmount, 50);
});

test('get_gift_card_sales refuses a bad date, an inverted range and a range over 366 days before any call', async () => {
  for (const a of [{ startDate: '2026-1-1', endDate: '2026-01-03' }, { startDate: '2026-02-01', endDate: '2026-01-03' }, { startDate: '2025-01-01', endDate: '2026-12-31' }]) {
    const calls = [];
    const r = await tool('get_gift_card_sales').handler({ locationId: LOC, ...a }, deps([[/POST/, { ok: true, status: 201, json: SALES }]], calls));
    assert.equal(r.ok, false, JSON.stringify(a));
    assert.equal(calls.length, 0);
  }
});

test('get_gift_card_sales: a body with no analytics array is an abort', async () => {
  const r = await tool('get_gift_card_sales').handler({ locationId: LOC, startDate: '2026-01-01', endDate: '2026-01-03' }, deps([[/POST/, { ok: true, status: 201, json: { summary: {} } }]]));
  assert.equal(r.ok, false);
});

// ---- get_payment_mode
test('get_payment_mode reads an invoice by id and reports mode from liveMode', async () => {
  const calls = [];
  const t = tool('get_payment_mode');
  const test_ = await t.handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET \/invoices\/INV1/, { _id: 'INV1', altId: LOC, liveMode: false, status: 'draft' }]], calls));
  assert.deepEqual({ ...test_.data }, { kind: 'invoice', id: 'INV1', mode: 'test', liveMode: false, status: 'draft' });
  assert.match(calls[0].p, /^\/invoices\/INV1\?altId=LOC1&altType=location$/);
  const live = await t.handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET/, { _id: 'INV1', altId: LOC, liveMode: true, status: 'sent' }]]));
  assert.equal(live.data.mode, 'live');
});

test('get_payment_mode: an invoice of this sub-account with no liveMode is unknown', async () => {
  const none = await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET/, { _id: 'INV1', altId: LOC, status: 'draft' }]]));
  assert.equal(none.ok, true);
  assert.equal(none.data.mode, 'unknown');
});

test('get_payment_mode reads a payment link through the list, and a missing link is notFound, not test', async () => {
  const t = tool('get_payment_mode');
  const routes = [[/GET \/payment-links\//, { paymentLinks: [LINK({ _id: 'PL9', liveMode: true })], total: 1 }]];
  const hit = await t.handler({ locationId: LOC, kind: 'payment_link', id: 'PL9' }, deps(routes));
  assert.equal(hit.data.mode, 'live');
  const miss = await t.handler({ locationId: LOC, kind: 'payment_link', id: 'NOPE' }, deps(routes));
  assert.equal(miss.data.mode, 'unknown');
  assert.equal(miss.data.notFound, true);
});

test('get_payment_mode takes invoice and payment_link only (coupons carry no mode field; orders are not credited)', () => {
  const t = tool('get_payment_mode');
  for (const bad_ of ['coupon', 'order']) assert.equal(t.inputSchema.safeParse?.({ locationId: LOC, kind: bad_, id: 'X' }).success ?? false, false, bad_);
});

test('get_payment_mode: a 404 on the invoice is an error result, never a mode', async () => {
  const r = await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET/, bad(404, 'not found')]]));
  assert.equal(r.ok, false);
});

// ---- bl-1551: an invoice read must belong to the asked sub-account, checked BEFORE anything else is read or returned
const OTHER_LOC = 'OTHERLOC9';
const INV_CASES = [
  ['altId is another sub-account', { _id: 'INV1', altId: OTHER_LOC, liveMode: true }],
  ['altId is missing', { _id: 'INV1', liveMode: true }],
  ['altId is null', { _id: 'INV1', altId: null, liveMode: true }],
  ['_id is a different invoice', { _id: 'INV2', altId: LOC, liveMode: true }],
  ['_id is missing (only id)', { id: 'INV1', altId: LOC, liveMode: true }],
  ['the body is an array', [{ _id: 'INV1', altId: LOC }]],
  ['the body is a string', 'INV1'],
  ['the body is null', null],
  ['only another field names this sub-account', { _id: 'INV1', locationId: LOC, liveMode: true }],
];
const NOTMINE = (r) => {
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(r.code, 'LOCATION_FORBIDDEN');
  const text = JSON.stringify(r);
  assert.equal(text.includes(OTHER_LOC), false, 'the other sub-account id must not be echoed');
  assert.equal(text.includes('INV2'), false, 'nor the id of the other invoice');
  assert.match(r.remediation, /invoice list of this sub-account, or pass the locationId/);
  assert.doesNotMatch(text, /https?:\/\//);
};
for (const [why, body] of INV_CASES) {
  test(`get_invoice_share_url refuses and never calls gen-url when ${why}`, async () => {
    const calls = [];
    const r = await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps([[/GET \/invoices\/INV1/, { ok: true, status: 200, json: body }], [/GET \/invoices\/gen-url/, { url: 'https://pay.example.test/secret' }]], calls));
    NOTMINE(r);
    assert.equal(JSON.stringify(r).includes('pay.example.test'), false);
    assert.deepEqual(calls.map((c) => c.p.split('?')[0]), ['/invoices/INV1']);
  });
  test(`get_payment_mode (invoice) refuses when ${why}, with one read`, async () => {
    const calls = [];
    const r = await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET \/invoices\/INV1/, { ok: true, status: 200, json: body }]], calls));
    NOTMINE(r);
    assert.deepEqual(calls.map((c) => c.p.split('?')[0]), ['/invoices/INV1']);
  });
}
for (const status of [401, 404]) {
  test(`both invoice tools stop on a ${status} from the invoice read, and gen-url is never called`, async () => {
    const calls = [];
    const routes = [[/GET \/invoices\/INV1/, bad(status, 'https://pay.example.test/leak OTHERLOC9')], [/GET \/invoices\/gen-url/, { url: 'https://pay.example.test/x' }]];
    const a = await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps(routes, calls));
    const b = await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps(routes, calls));
    for (const r of [a, b]) { assert.equal(r.ok, false); assert.equal(JSON.stringify(r).includes('pay.example.test'), false); }
    assert.equal(calls.some((c) => c.p.startsWith('/invoices/gen-url')), false);
    assert.equal(calls.length, 2, 'a 401 or 404 is never retried with another query variant');
  });
}
test('get_invoice_share_url declares the invoice read it now makes', () => {
  const caps = tool('get_invoice_share_url').capabilities.map((c) => `${c.method} ${c.path}`);
  assert.deepEqual(caps.sort(), ['GET /invoices/gen-url', 'GET /invoices/{id}']);
});
test('the check holds for every form of the query: a second form that answers with a foreign invoice is refused too', async () => {
  const calls = [];
  const routes = [[/GET \/invoices\/INV1\?altId=/, bad(422)], [/GET \/invoices\/INV1\?locationId=/, { _id: 'INV1', altId: OTHER_LOC, liveMode: true }], [/GET \/invoices\/gen-url/, { url: 'https://pay.example.test/x' }]];
  NOTMINE(await tool('get_invoice_share_url').handler({ locationId: LOC, invoiceId: 'INV1' }, deps(routes, calls)));
  NOTMINE(await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps(routes, calls)));
  assert.equal(calls.some((c) => c.p.startsWith('/invoices/gen-url')), false);
});

test('an error body of an invoice read keeps only what the error says: no name, address, amount, id or link of the invoice', async () => {
  const [invoice, account] = ['f'.repeat(24), 'L'.repeat(20)];
  const other = { statusCode: 403, error: 'Forbidden', message: [`Invoice ${invoice} of ${account} is not yours`, 'write to test-person@example.com, see https://pay.example.test/x'],
    altId: account, invoice: { _id: invoice, contactDetails: { name: 'Test Person' }, total: 1234 }, traceId: 'trace-1' };
  for (const [name, args] of [['get_invoice_share_url', { invoiceId: 'INV1' }], ['get_payment_mode', { kind: 'invoice', id: 'INV1' }]]) for (const own of [true, false]) {
    if (own && name === 'get_payment_mode') continue;   // it makes one read only
    const r = await tool(name).handler({ locationId: LOC, ...args }, deps([...(own ? [MINE('INV1')] : []), [/GET/, { ok: false, status: 403, json: other }]]));
    assert.equal(r.ok, false); const text = JSON.stringify(r);
    for (const secret of ['Test Person', '1234', 'ffffffff', 'LLLLLLLL', 'example.com', 'example.test', 'trace-1']) assert.equal(text.includes(secret), false, `${name} ${own}: ${secret} in ${text}`);
    assert.match(text, /Forbidden/); assert.match(text, /is not yours/); assert.equal(r.status, 403);
  }
  const plain = await tool('get_payment_mode').handler({ locationId: LOC, kind: 'invoice', id: 'INV1' }, deps([[/GET/, { ok: false, status: 502, json: '<html>Test Person</html>' }]]));
  assert.equal(JSON.stringify(plain).includes('Test Person'), false);
});
