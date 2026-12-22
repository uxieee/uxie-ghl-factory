// W9 phase 2 (payments, p2b-w3-pay-gaps): five READ tools over the payments / invoices / payment-links backend routes. Every
// route and parameter set below is one the 2026-12-09 R and W1 runs sent live on the Sandbox (knowledge corpus payments/20-api,
// sniffs w9p2-payments-2026-12-09). All on the backend host with the plain location Bearer. Nothing writes: gen-url never sends
// shortUrl (that mints a link), the gift-card sales route is a POST that only reads, and the layout / settings documents are read
// only (a settings POST round trip adds customFields and `deleted`, bl-1481). Same seam pattern as marketplace-tools.mjs.
//
// Query shape: the lists of this family take altId + altType, and the first variant that answered 200 for invoices and payment
// links was `altId=<loc>&altType=location`. A 400/422 tries the next variant; any other failure stops at once (a 401 is never
// retried with another shape).
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_DAYS = 366;
const MAX_PAGES = 20;

// the variants a list read tries, in order
const variants = (loc) => [`altId=${loc}&altType=location`, `locationId=${loc}`, `locationId=${loc}&altId=${loc}&altType=location`];

const modeOf = (liveMode) => (liveMode === true ? 'live' : liveMode === false ? 'test' : 'unknown');
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));

function checkIds(args, ...names) {
  for (const n of ['locationId', ...names]) {
    if (n !== 'locationId' && args[n] === undefined) continue;
    if (!SAFE_ID.test(String(args[n] ?? ''))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, n === 'locationId' ? 'Pass the sub-account id.' : `Take ${n} from the matching list tool.`);
  }
  return null;
}

// An invoice id can belong to another sub-account, and an error answer can describe that invoice. So only the fields that say what
// went wrong are passed on, as text, without a link, an e-mail address or an id.
const errorOnly = (v) => {
  const text = (x) => x.replace(/https?:\/\/\S+/g, '<url>').replace(/\S+@\S+/g, '<e-mail>').replace(/\b(?=[\w-]*\d)[\w-]{16,}\b|\b[A-Za-z0-9]{20,}\b/g, '<id>').slice(0, 300);
  const kept = Object.entries(v && typeof v === 'object' ? v : {}).filter(([k]) => ['statusCode', 'error', 'message', 'msg', 'code'].includes(k))
    .map(([k, x]) => [k, typeof x === 'string' ? text(x) : Array.isArray(x) ? x.filter((y) => typeof y === 'string').map(text) : x])
    .filter(([, x]) => ['string', 'number', 'boolean'].includes(typeof x) || Array.isArray(x));
  return Object.fromEntries(kept);
};

// the share URL sits under a url-or-link key, top level or one level down; never read out of `message` or any other key
function findUrl(json) {
  for (const o of [json, json?.data, json?.result]) {
    if (!o || typeof o !== 'object' || Array.isArray(o)) continue;
    for (const [k, v] of Object.entries(o)) if (/url|link/i.test(k) && typeof v === 'string' && /^https?:\/\//.test(v)) return v;
  }
  return null;
}

// layout documents: booleans stay, `label` and `color` strings stay (column headings and hex colours, short), every other string
// is replaced by its type, ids and the per-response traceId are dropped
const DROP = /^(altId|altType|locationId|companyId|traceId|_id|id|__v)$/;
function layoutValue(key, v) {
  if (Array.isArray(v)) return v.map((x) => layoutValue(key, x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !DROP.test(k)).map(([k, x]) => [k, layoutValue(k, x)]));
  if (typeof v === 'string') return (key === 'label' || key === 'color') && v.length <= 60 ? v : '<string>';
  return v;
}

const LAYOUTS = { invoice_layout: '/invoices/layout', estimate_layout: '/invoices/estimate/layout' };

const linkRow = (l) => ({
  id: l._id ?? l.id,
  name: l.linkName ?? l.name,
  active: l.active,
  mode: modeOf(l.liveMode),
  liveMode: l.liveMode,
  createdAt: l.createdAt,
  updatedAt: l.updatedAt,
  prices: Array.isArray(l.priceData) ? l.priceData.map((p) => pick(p, ['amount', 'currency', 'quantity', 'type'])) : [],
  usage: l.stats?.paymentLinkUsage,
});

export function makePaymentsTools({ describe, schema, guard }) {
  const be = (args, h) => h.makeGw({ loc: args.locationId, state: h.state });
  const get = (gw, path) => gw.call('GET', path, undefined, { base: BACKEND });

  // one GET with the query variants tried in order; only a 400/422 moves to the next
  async function readVariants(gw, loc, base, extra = '') {
    let last = null;
    for (const q of variants(loc)) {
      const sep = base.includes('?') ? '&' : '?';
      last = await get(gw, `${base}${sep}${q}${extra}`);
      if (last.ok || (last.status !== 400 && last.status !== 422)) return last;
    }
    return last;
  }

  // bl-1551: HighLevel may answer for an invoice id of any sub-account that this login can reach. So both invoice tools read the invoice
  // first, and go on only when the stored invoice itself names the asked id (_id) and this sub-account (altId). A missing or another
  // value is refused, before a share URL is asked for. The words are fixed: no id, mode or address of the other invoice is in them.
  async function readOwnInvoice(gw, loc, id) {
    const r = await readVariants(gw, loc, `/invoices/${id}`);
    if (!r.ok) return { error: fromHttp(r.status, errorOnly(r.json)) };
    if (r.json?._id === id && r.json.altId === loc) return { invoice: r.json };
    return { error: fail(CODES.LOCATION_FORBIDDEN, 'the answer does not show this invoice as one of this sub-account, so nothing of it is returned.',
      'Take the invoice id from the invoice list of this sub-account, or pass the locationId of the sub-account that owns the invoice.') };
  }

  // payment links, paged: with a total the page loop ends at it; an empty page also ends it
  async function linkPages(gw, loc, { limit, offset, until }) {
    const rows = [];
    let total = null;
    let off = offset;
    for (let i = 0; i < MAX_PAGES; i++) {
      const r = await readVariants(gw, loc, '/payment-links/', `&limit=${limit}&offset=${off}`);
      if (!r.ok) return { error: fromHttp(r.status, r.json) };
      const page = r.json?.paymentLinks;
      if (!Array.isArray(page)) return { error: fail(CODES.ENGINE_ABORT, 'the payment-links read answered with no paymentLinks array.', 'Nothing was concluded; retry.') };
      if (Number.isInteger(r.json.total)) total = r.json.total;
      rows.push(...page);
      off += page.length;
      if (until?.(rows) || page.length === 0 || (total !== null && off >= total) || !until) break;
    }
    const complete = total !== null ? offset + rows.length >= total : false;
    return { rows, total, complete };
  }

  return [
    {
      name: 'get_payment_links',
      description: describe('get_payment_links', 'List the payment links of a sub-account, or find one by id (GET /payment-links/ on backend, altId + altType in the query). Each row: name, active, whether it is LIVE or TEST mode (mode: live | test | unknown, from liveMode: read it before any checkout, a live link takes real money), prices (amount, currency, quantity, type) and usage count. `products` is empty on this list by design: the product detail is /payment-links/preview, not this tool. total comes from the server; complete is true only when every row was read. Read-only.'),
      inputSchema: schema({ locationId: z.string(), id: z.string().optional(), limit: z.number().int().min(1).max(50).default(10), offset: z.number().int().min(0).default(0) }),
      readOnly: true,
      capabilities: [{ method: 'GET', path: '/payment-links/', origin: BACKEND }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'id'); if (bad) return bad;
        const gw = be(args, h);
        const limit = args.limit ?? 10;
        const offset = args.offset ?? 0;
        if (args.id) {
          const r = await linkPages(gw, args.locationId, { limit: 50, offset: 0, until: (rows) => rows.some((l) => (l._id ?? l.id) === args.id) });
          if (r.error) return r.error;
          const hit = r.rows.find((l) => (l._id ?? l.id) === args.id);
          return ok(hit ? { links: [linkRow(hit)], total: r.total } : { links: [], total: r.total, notFound: true });
        }
        const r = await linkPages(gw, args.locationId, { limit, offset });
        if (r.error) return r.error;
        return ok({ links: r.rows.map(linkRow), total: r.total, offset, limit, complete: r.complete });
      }, args),
    },
    {
      name: 'get_invoice_share_url',
      description: describe('get_invoice_share_url', 'Read the public (long) URL of one invoice (GET /invoices/gen-url on backend, type=invoice). The URL is a capability: anyone holding it can open the invoice, so it is returned to you only and never logged or recorded. There is no short-link option on purpose: shortUrl=true mints a new link, which is a write. Payment-link share URLs are not proven on this route. Read-only.'),
      inputSchema: schema({ locationId: z.string(), invoiceId: z.string() }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/invoices/{id}', origin: BACKEND },
        { method: 'GET', path: '/invoices/gen-url', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'invoiceId'); if (bad) return bad;
        const gw = be(args, h);
        const own = await readOwnInvoice(gw, args.locationId, args.invoiceId);
        if (own.error) return own.error;
        const r = await readVariants(gw, args.locationId, `/invoices/gen-url?id=${args.invoiceId}&type=invoice`);
        if (!r.ok) return fromHttp(r.status, errorOnly(r.json));
        const url = findUrl(r.json);
        if (!url) return fail(CODES.ENGINE_ABORT, 'the share-url read answered with no URL.', 'Nothing was concluded; check the invoice id and retry.');
        return ok({ invoiceId: args.invoiceId, url, kind: 'long' });
      }, args),
    },
    {
      name: 'get_payment_documents',
      description: describe('get_payment_documents', 'Read the invoice or estimate document layout (what: invoice_layout | estimate_layout; GET /invoices/layout or /invoices/estimate/layout on backend): which business and item fields show, the column labels, the pay-button label and colour. Booleans, labels and colours are returned; any other text value is replaced by "<string>" and ids are dropped, so a business name or a footer never leaves. Payment settings and misc-charges are not offered until their reads are credited. Read-only.'),
      inputSchema: schema({ locationId: z.string(), what: z.enum(['invoice_layout', 'estimate_layout']) }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/invoices/layout', origin: BACKEND },
        { method: 'GET', path: '/invoices/estimate/layout', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const path = LAYOUTS[args.what];
        if (!path) return fail(CODES.VALIDATION_FAILED, 'what must be invoice_layout or estimate_layout', 'Pass one of the two.');
        const r = await readVariants(be(args, h), args.locationId, path);
        if (!r.ok) return fromHttp(r.status, r.json);
        if (!r.json || typeof r.json !== 'object' || Array.isArray(r.json)) return fail(CODES.ENGINE_ABORT, 'the layout read did not answer with a document.', 'Nothing was concluded; retry.');
        return ok({ what: args.what, document: layoutValue('', r.json) });
      }, args),
    },
    {
      name: 'get_gift_card_sales',
      description: describe('get_gift_card_sales', 'Gift-card sales per day over a date range (POST /products/gift-cards/analytics/line-chart/sales on backend: a POST that only reads, nothing is created). startDate and endDate are YYYY-MM-DD, at most 366 days apart. Returns the summary and the days that had sales; daysInRange and daysWithoutSales say how many empty days were left out. Read-only.'),
      inputSchema: schema({ locationId: z.string(), startDate: z.string(), endDate: z.string() }),
      readOnly: true,
      capabilities: [{ method: 'POST', path: '/products/gift-cards/analytics/line-chart/sales', origin: BACKEND }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        if (!DAY.test(args.startDate) || !DAY.test(args.endDate)) return fail(CODES.VALIDATION_FAILED, 'startDate and endDate must be YYYY-MM-DD', 'Pass plain days.');
        const a = Date.parse(`${args.startDate}T00:00:00Z`);
        const b = Date.parse(`${args.endDate}T00:00:00Z`);
        if (Number.isNaN(a) || Number.isNaN(b) || b < a) return fail(CODES.VALIDATION_FAILED, 'endDate must be a real day on or after startDate', 'Fix the range.');
        if ((b - a) / 86400000 + 1 > MAX_DAYS) return fail(CODES.VALIDATION_FAILED, `the range may span at most ${MAX_DAYS} days`, 'Ask in smaller ranges.');
        const body = { altId: args.locationId, altType: 'location', limit: 10, offset: 0, startDate: args.startDate, endDate: args.endDate };
        const r = await be(args, h).call('POST', '/products/gift-cards/analytics/line-chart/sales', body, { base: BACKEND });
        if (!r.ok) return fromHttp(r.status, r.json);
        const rows = r.json?.analytics;
        if (!Array.isArray(rows)) return fail(CODES.ENGINE_ABORT, 'the gift-card sales read answered with no analytics array.', 'Nothing was concluded; retry.');
        const days = rows.filter((d) => (d?.totalSales ?? 0) > 0 || (d?.totalAmount ?? 0) > 0).map((d) => pick(d, ['date', 'totalSales', 'totalAmount']));
        return ok({ startDate: args.startDate, endDate: args.endDate, summary: r.json.summary ?? null, days, daysInRange: rows.length, daysWithoutSales: rows.length - days.length });
      }, args),
    },
    {
      name: 'get_payment_mode',
      description: describe('get_payment_mode', 'Say whether one invoice or one payment link is LIVE or TEST mode, read back from the stored object (kind: invoice | payment_link). mode is live or test only when the object carries a boolean liveMode and the id matches; anything else is unknown, and unknown is a refusal to send money, never a default to test. A link or invoice that does not exist is notFound. Coupons carry no mode field and orders are not read here. Read-only.'),
      inputSchema: schema({ locationId: z.string(), kind: z.enum(['invoice', 'payment_link']), id: z.string() }),
      readOnly: true,
      capabilities: [
        { method: 'GET', path: '/invoices/{id}', origin: BACKEND },
        { method: 'GET', path: '/payment-links/', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'id'); if (bad) return bad;
        const gw = be(args, h);
        if (args.kind === 'invoice') {
          const own = await readOwnInvoice(gw, args.locationId, args.id);
          if (own.error) return own.error;
          const { liveMode: live, status = null } = own.invoice;
          return ok({ kind: 'invoice', id: args.id, mode: modeOf(live), liveMode: typeof live === 'boolean' ? live : null, status });
        }
        if (args.kind === 'payment_link') {
          const r = await linkPages(gw, args.locationId, { limit: 50, offset: 0, until: (rows) => rows.some((l) => (l._id ?? l.id) === args.id) });
          if (r.error) return r.error;
          const hit = r.rows.find((l) => (l._id ?? l.id) === args.id);
          if (!hit) return ok({ kind: 'payment_link', id: args.id, mode: 'unknown', liveMode: null, notFound: true });
          return ok({ kind: 'payment_link', id: args.id, mode: modeOf(hit.liveMode), liveMode: typeof hit.liveMode === 'boolean' ? hit.liveMode : null, active: hit.active ?? null });
        }
        return fail(CODES.VALIDATION_FAILED, 'kind must be invoice or payment_link', 'Pass one of the two.');
      }, args),
    },
  ];
}
