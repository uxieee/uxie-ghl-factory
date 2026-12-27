import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { KINDS, csvRows, lookAt, makeImportTools } from '../core/import-tools.mjs';
import { makeGateway } from '../core/gateway.mjs';

// import_csv against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001', STORE = 'FAKESTORE01', GOODS = 'Handle,Title,Variant Price\nmug,"A mug, blue",12\nmug,,14';
const guard = async (go) => go(), tool = makeImportTools({ describe: (_, t) => t, schema: (x) => x, guard, wait: async () => {} })[0];
const fake = ({ errors = [], stuck = false, noId = false, refuse, reviews } = {}) => {
  const calls = []; let polls = 0;
  return { calls, call: async (method, path, body) => {
    calls.push({ method, path, body }); const say = `${method} ${path}`; if (refuse?.test(say)) return { ok: false, status: 422, json: { message: 'no' } };
    if (/csv(\?|$)/.test(path)) return { ok: true, status: 201, json: noId ? { status: true } : { _id: 'FAKEDOC1', storagePath: 'imports/a.csv' } };
    if (path.endsWith('/preview')) return { ok: true, status: 201, json: { errors, previewRows: [] } };
    if (path.endsWith('/import')) return { ok: true, status: 201, json: reviews ? { data: { async: false, imported: 2, skipped: 1, failed: 0 } } : { message: 'ok' } };
    polls += 1; return { ok: true, status: 200, json: { meta: { numOfRows: 2, processedRows: stuck ? 0 : Math.min(2, polls) }, status: 'processing' } };
  } };
};
const run = (args, gw) => tool.handler({ locationId: LOC, kind: 'products', csv: GOODS, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } });

test('the tool stands in the list, and without confirm nothing leaves this computer', async () => {
  assert.ok(TOOLS.some((t) => t.name === 'import_csv')); const gw = fake(), r = await run({}, gw); assert.equal(r.data.preview, true); assert.equal(r.data.rows, 2); assert.deepEqual(r.data.columns, ['Handle', 'Title', 'Variant Price']); assert.equal(gw.calls.length, 0);
});
test('with confirm: the file, the check, the import, and then the question how far it is, until each row is done', async () => {
  const gw = fake(), r = await run({ confirm: true }, gw); assert.equal(r.data.finished, true); assert.equal(r.data.processedRows, 2);
  assert.deepEqual(gw.calls.map((c) => `${c.method} ${c.path}`), [`POST /products/${LOC}/upload-csv`, 'POST /products/upload/preview', 'POST /products/upload/import', 'GET /products/check-file-status/FAKEDOC1', 'GET /products/check-file-status/FAKEDOC1']);
  const file = gw.calls[0].body.get('file'), rows = csvRows(await file.text()); assert.deepEqual(rows[0], KINDS.products.columns, 'HighLevel wants all 29 columns, in its order'); assert.equal(rows[0].length, 29); assert.deepEqual(rows.slice(1).map((x) => [x.length, x[0], x[1], x[11]]), [[29, 'mug', 'A mug, blue', '12'], [29, 'mug', '', '14']]); assert.equal(r.data.emptyColumnsAdded.length, 26); assert.equal(file.type, 'text/csv'); assert.deepEqual(gw.calls[2].body, { locationId: LOC, documentId: 'FAKEDOC1', storagePath: 'imports/a.csv' });
});
test('orders and transactions name their kind in the address, and reviews name their store', async () => {
  for (const kind of ['orders', 'transactions']) { const gw = fake(), csv = `${KINDS[kind].columns.join(',')}\n${KINDS[kind].columns.map(() => 'x').join(',')}`; assert.equal((await run({ kind, csv, confirm: true }, gw)).data.finished, true); assert.deepEqual(gw.calls.slice(0, 4).map((c) => c.path), [`/payments/file-upload/${LOC}/csv?entity=${kind}`, `/payments/${kind}/upload/preview`, `/payments/${kind}/import`, `/payments/file-upload/import-status/FAKEDOC1?locationId=${LOC}`]); }
  const csv = 'Handle,Overall Rating,Name\nmug,5,Ann', gw = fake({ reviews: true }), r = await run({ kind: 'product_reviews', csv, storeId: STORE, confirm: true }, gw); assert.deepEqual([r.data.importedRows, r.data.skipped, r.data.failed], [2, 1, 0]); assert.deepEqual(gw.calls[1].body, { locationId: LOC, documentId: 'FAKEDOC1', storeId: STORE });
  for (const args of [{ kind: 'product_reviews', csv }, { kind: 'product_reviews', csv, storeId: '../x' }, { storeId: STORE }, { locationId: 'a/b' }]) { const x = fake(); assert.equal((await run({ ...args, confirm: true }, x)).ok, false); assert.equal(x.calls.length, 0); }
});
test('a fault that HighLevel names stops the import', async () => {
  const gw = fake({ errors: ['Row 2: Title is missing', { row: 3, message: 'price' }] }), r = await run({ confirm: true }, gw); assert.equal(r.ok, false); assert.match(r.detail, /2 faults.*Title is missing.*row: 3, message: price/); assert.ok(!gw.calls.some((c) => c.path.endsWith('/import')));
  for (const refuse of [/upload-csv/, /preview/, /\/import$/]) { const x = fake({ refuse }), y = await run({ confirm: true }, x); assert.equal(y.ok, false); assert.ok(!x.calls.some((c) => c.method === 'GET')); } const z = fake({ noId: true }); assert.equal((await run({ confirm: true }, z)).ok, false); assert.equal(z.calls.length, 1);
});
test('an import that HighLevel ends badly is no success, and the file does not go out again', async () => {
  const end = (state, more = {}) => { const gw = fake(more), call = gw.call; gw.call = async (method, path, body) => (method === 'GET' ? { ok: true, status: 200, json: state } : call(method, path, body)); return run({ confirm: true }, gw); };
  for (const state of [{ status: 'failed', meta: { numOfRows: 2, processedRows: 2 } }, { status: 'failed', meta: { numOfRows: 2, processedRows: 0 } }, { status: 'processing', meta: { numOfRows: 2, processedRows: 2, failedRows: 2 }, errors: ['Row 2: no price'] }, { status: true, meta: { numOfRows: 2, processedRows: 2, importedRows: 0 } }, { status: false, meta: { state: 'failed', numOfRows: 2 } }]) { const r = await end(state); assert.equal(r.ok, false, JSON.stringify(state)); assert.match(r.detail, /did not end well/); assert.match(r.remediation ?? r.next ?? JSON.stringify(r), /Do not send the whole file again/); if (state.errors) assert.match(r.detail, /Row 2: no price/); }
  const good = await end({ status: true, meta: { numOfRows: 2, processedRows: 2, skippedRows: 1 } }); assert.deepEqual([good.ok, good.data.finished, good.data.skipped], [true, true, 1]);
  const csv = 'Handle,Overall Rating,Name\nmug,5,Ann'; for (const data of [{ async: false, imported: 0, skipped: 0, failed: 2 }, { async: false, imported: 0, skipped: 2, failed: 0 }, { async: false, imported: 1, failed: 1, errors: ['Row 3'] }]) { const gw = fake(), call = gw.call; gw.call = async (method, path, body) => (path.endsWith('/import') ? { ok: true, status: 201, json: { data } } : call(method, path, body)); assert.equal((await run({ kind: 'product_reviews', csv, storeId: STORE, confirm: true }, gw)).ok, false, JSON.stringify(data)); }
  for (const said of [{ success: false }, { valid: false }, { invalidRows: 1 }]) { const gw = fake(), call = gw.call; gw.call = async (method, path, body) => (path.endsWith('/preview') ? { ok: true, status: 201, json: said } : call(method, path, body)); assert.equal((await run({ confirm: true }, gw)).ok, false, JSON.stringify(said)); assert.ok(!gw.calls.some((c) => c.path.endsWith('/import'))); }
});
test('the preview of a product file says what customers will see at once', async () => {
  const csv = 'Handle,Title,Variant Price,Included in Online Store,Image Src\nmug,Mug,12,TRUE,https://example.com/a.png\nmug,,14,TRUE,\ncup,Cup,5,FALSE,', r = await run({ csv }, fake()); assert.deepEqual([r.data.products, r.data.productsInTheOnlineStore, r.data.pictures], [2, 1, 1]); assert.match(r.data.note, /1 of the 2 products will stand in the online store at once/); assert.match(r.data.note, /Handle that stands in the sub-account already is not measured/);
  const calm = await run({}, fake()); assert.equal(calm.data.productsInTheOnlineStore, 0); assert.ok(!/online store at once/.test(calm.data.note)); const other = await run({ kind: 'orders', csv: `${KINDS.orders.columns.join(',')}\n${KINDS.orders.columns.map(() => 'x').join(',')}` }, fake()); assert.ok(!('products' in other.data));
});
test('an import that does not end is not called finished, and nobody should send it again', async () => { const r = await run({ confirm: true }, fake({ stuck: true })); assert.equal(r.data.finished, false); assert.equal(r.data.imported, null); assert.match(r.data.note, /Do not send the file again/); });
test('a file with a fault of its own never leaves this computer', async () => {
  for (const csv of ['Handle,Title', 'Handle,Title\nmug,x', 'Handle,Title,Variant Price\nmug,"x,12', 'Handle,Title,Variant Price\nmug,x', `Handle,Title,Variant Price\n${'a,b,1\n'.repeat(5001)}`]) { const gw = fake(), r = await run({ csv, confirm: true }, gw); assert.equal(r.ok, false, csv.slice(0, 40)); assert.equal(gw.calls.length, 0); }
  assert.deepEqual(csvRows('\uFEFFa,"b ""c""\nd"\r\n1,2\r\n\r\n'), [['a', 'b "c"\nd'], ['1', '2']]); assert.deepEqual(lookAt('products', `${GOODS.replace('Title', 'title ')}`).columns, ['Handle', 'title', 'Variant Price']); assert.match(lookAt('products', 'Handle,Title,Variant Price,Colour\na,b,1,c').fault, /exactly 29 columns.*Colour/); assert.match(lookAt('products', 'Handle,Title,title,Variant Price\na,b,c,1').fault, /twice/); assert.deepEqual(lookAt('orders', `${KINDS.orders.columns.join(',')},Colour\n${'x,'.repeat(21)}c`).notInTheSample, ['Colour']); assert.equal(lookAt('orders', `${KINDS.orders.needs.join(',')}\na,USD,1,x`).file, undefined, 'an order file goes out as it is');
});
test('the request layer sends form data as it is, without a content type of its own', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs'), { tmpdir } = await import('node:os'), { join } = await import('node:path'), dir = mkdtempSync(join(tmpdir(), 'import-csv-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), tokenFile = join(dir, 'token'); writeFileSync(tokenFile, `Bearer ${part({ alg: 'none' })}.${part({ exp: Math.floor(Date.now() / 1000) + 3600 })}.x\n`);
  const sent = [], gw = makeGateway({ tokenFile, loc: LOC, throttleMs: 0, jitterMs: 0, legacyTokenFileEnv: false, fetchImpl: async (url, o) => { sent.push({ url, ...o }); return new Response('{"_id":"FAKEDOC1"}', { status: 201 }); } });
  const form = new FormData(); form.append('file', new Blob([GOODS], { type: 'text/csv' }), 'products.csv'); await gw.call('POST', `/products/${LOC}/upload-csv`, form); await gw.call('POST', '/products/upload/preview', { locationId: LOC });
  assert.ok(sent[0].body instanceof FormData); assert.ok(!Object.keys(sent[0].headers).some((k) => k.toLowerCase() === 'content-type')); assert.match(new Headers(sent[0].headers).get('authorization') ?? '', /^Bearer /); assert.equal(sent[1].body, JSON.stringify({ locationId: LOC })); assert.equal(sent[1].headers['content-type'], 'application/json');
});
test('an import that is "completed" with a list of errors is no success, a list of failed rows is counted, and a difference of the rows is named (bl-1631)', async () => {
  const end = (state) => { const gw = fake(), call = gw.call; gw.call = async (method, path, body) => (method === 'GET' ? { ok: true, status: 200, json: state } : call(method, path, body)); return run({ confirm: true }, gw); };
  const a = await end({ status: 'completed', meta: { numOfRows: 2, processedRows: 2 }, errors: ['Row 3: no title'] }); assert.equal(a.ok, false); assert.match(a.detail, /Row 3: no title/); const b = await end({ status: 'completed', meta: { numOfRows: 2, processedRows: 2, failedRows: [{ row: 2 }, { row: 3 }] } }); assert.equal(b.ok, false); assert.match(b.detail, /2 failed/);
  const c = await end({ status: true, meta: { numOfRows: 1, processedRows: 1 } }); assert.equal(c.data.finished, true); assert.match(c.data.note, /the file has 2 rows, and HighLevel counts 1/); const d = await end({ status: true, meta: { numOfRows: 2, processedRows: 2 } }); assert.doesNotMatch(d.data.note, /HighLevel counts/);
  for (const said of [{ status: false }, { errorCount: 2 }, { invalidRows: [{ row: 2 }] }]) { const gw = fake(), call = gw.call; gw.call = async (method, path, body) => (path.endsWith('/preview') ? { ok: true, status: 201, json: said } : call(method, path, body)); assert.equal((await run({ confirm: true }, gw)).ok, false, JSON.stringify(said)); assert.ok(!gw.calls.some((x) => x.path.endsWith('/import'))); }
});
test('the preview says when a product does not say if it goes into the online store', async () => {
  assert.match((await run({}, fake())).data.onlineStoreNotSaid, /Write FALSE/); const csv = (v) => `Handle,Title,Variant Price,Included in Online Store\nmug,Mug,12,${v}\nmug,,14,`; assert.equal((await run({ csv: csv('FALSE') }, fake())).data.onlineStoreNotSaid, undefined); assert.match((await run({ csv: csv('') }, fake())).data.onlineStoreNotSaid, /not measured/);
});

// Invoices: another service, with the format of the dates and a tax for each tax of the file.
const BILL = `${KINDS.invoices.needs.join(',')},TaxName,TaxRate,Status\n1001,Design,Ann,ann@example.com,2026-01-02,2026-01-16,USD,Logo,100,City tax,8,Draft\n1001,Design,Ann,ann@example.com,2026-01-02,2026-01-16,USD,Card,20,,,Draft\n1002,Advice,Bob,bob@example.com,2026-01-02,2026-01-16,USD,Hour,50,,,Paid`;
const bridge = ({ valid = true, taxes = { 'City tax': '8%' }, refuse, list = ['INV-1001', '1002'], noJob = false } = {}) => { const calls = []; return { calls, call: async (method, path, body) => {
  calls.push({ method, path, body }); if (refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } };
  if (path.endsWith('/upload')) return { ok: true, status: 201, json: { validationResult: { valid, errors: valid ? [] : ['Row 2: the date is wrong'] }, job: noJob ? null : { _id: 'FAKEJOB1', count: 2 }, taxMapping: taxes } };
  if (method === 'GET') return { ok: true, status: 200, json: { invoices: list.map((invoiceNumber) => ({ invoiceNumber })) } }; return { ok: true, status: 200, json: {} };
} }; }, bills = (args, gw) => run({ kind: 'invoices', csv: BILL, ...args }, gw), TAX = { taxes: { 'City tax': 'FAKETAX1' } };
test('invoices: the preview counts bills, customers, states and taxes, and nothing leaves', async () => { const gw = bridge(), r = await bills({}, gw); assert.deepEqual([r.data.invoices, r.data.customers, r.data.statesInTheFile, r.data.taxesInTheFile], [2, 2, ['Draft', 'Paid'], ['City tax']]); assert.match(r.data.note, /YYYY-MM-DD.*not measured/s); assert.equal(gw.calls.length, 0); });
test('invoices: the file with its dates, the taxes, the start, and then the list', async () => {
  const gw = bridge(), r = await bills({ ...TAX, dateFormat: 'DD.MM.YYYY', confirm: true }, gw); assert.deepEqual([r.data.finished, r.data.invoicesInTheList], [true, 2]);
  assert.deepEqual(gw.calls.map((c) => `${c.method} ${c.path}`), ['POST /data-bridge/import-csv/upload', 'PATCH /data-bridge/import-csv/FAKEJOB1', 'POST /data-bridge/import-csv/FAKEJOB1/start', `GET /invoices/?altId=${LOC}&altType=location&limit=100&offset=0`]);
  const form = gw.calls[0].body; assert.deepEqual(['altId', 'altType', 'issueDateFmt', 'dueDateFmt'].map((k) => form.get(k)), [LOC, 'location', 'DD.MM.YYYY', 'DD.MM.YYYY']); assert.equal(await form.get('file').text(), BILL); assert.deepEqual(gw.calls[1].body, { taxMapping: { 'City tax': 'FAKETAX1' }, altId: LOC, altType: 'location' }); assert.deepEqual(gw.calls[2].body, { altId: LOC, altType: 'location' });
});
test('invoices: a fault, a tax that nobody named and a refused step start nothing, and the waiting import goes', async () => {
  for (const [gw, args, why] of [[bridge({ valid: false }), TAX, /1 fault.*the date is wrong/], [bridge(), {}, /"City tax" \(8%\)/], [bridge(), { taxes: { 'City tax': 'a/b' } }, /"City tax"/], [bridge({ refuse: /PATCH/ }), TAX, /./]]) { const r = await bills({ ...args, confirm: true }, gw); assert.equal(r.ok, false); assert.match(r.detail, why); assert.ok(!gw.calls.some((c) => c.path.endsWith('/start'))); assert.equal(gw.calls.at(-1).method, 'DELETE'); }
  for (const gw of [bridge({ refuse: /upload/ }), bridge({ noJob: true }), bridge({ refuse: /start/ })]) assert.equal((await bills({ ...TAX, confirm: true }, gw)).ok, false);
});
test('invoices: when the list does not show them, the tool does not say that it is through; and the words for invoices belong to invoices', async () => {
  const r = await bills({ ...TAX, confirm: true }, bridge({ list: ['1002'] })); assert.deepEqual([r.data.finished, r.data.imported, r.data.invoicesInTheList], [false, null, 1]);
  for (const more of [{ dateFormat: 'YYYY-MM-DD' }, { taxes: {} }]) { const gw = fake(); assert.equal((await run({ ...more, confirm: true }, gw)).ok, false); assert.equal(gw.calls.length, 0); } const gw = bridge(); assert.equal((await bills({ csv: BILL.replace('*Currency', 'Currency'), confirm: true }, gw)).ok, false); assert.equal(gw.calls.length, 0);
});

// Blog posts: one blog, a waiting list of the rows, and then one more request.
const POSTS = 'Blog Post Title,Blog Post Content,Publish Date\nBread,<p>Warm</p>,\nCake,<p>Sweet</p>,2026-01-02';
const press = ({ rows = [{ blogData: [{ title: 'Bread' }] }, { blogData: [{ title: 'Cake' }] }], end = 'completed', refuse, noId = false } = {}) => { const calls = []; let started = false; return { calls, call: async (method, path, body) => {
  calls.push({ method, path, body }); if (refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } };
  if (path.startsWith('/blogs/site/import-csv')) return { ok: true, status: 201, json: noId ? {} : { importId: 'FAKEIMPORT1' } };
  if (path.startsWith('/blogs/posts/trigger/import')) { started = true; return { ok: true, status: 200, json: { success: true } }; }
  return { ok: true, status: 200, json: { result: { status: started ? end : 'in-progress' }, resultLinks: rows.map((r) => ({ ...r, isProcessed: started })) } };
} }; }, posts = (args, gw) => run({ kind: 'blog_posts', csv: POSTS, blogId: 'FAKEBLOG1', ...args }, gw);
test('blog posts: the preview counts the days, and nothing leaves', async () => { const gw = press(), r = await posts({}, gw); assert.deepEqual([r.data.posts, r.data.withAPublishDate, r.data.pictures], [2, 1, 0]); assert.match(r.data.note, /1 of the 2 have one/); assert.equal(gw.calls.length, 0); });
test('blog posts: the file goes to one blog, every row is looked at, and only then the posts are made', async () => {
  const gw = press(), r = await posts({ confirm: true }, gw); assert.deepEqual([r.data.finished, r.data.importId, r.data.blogId], [true, 'FAKEIMPORT1', 'FAKEBLOG1']);
  assert.deepEqual(gw.calls.map((c) => `${c.method} ${c.path}`), [`POST /blogs/site/import-csv?blogId=FAKEBLOG1&locationId=${LOC}`, `GET /blogs/site/import/FAKEIMPORT1?locationId=${LOC}&limit=60`, `GET /blogs/posts/trigger/import?importId=FAKEIMPORT1&locationId=${LOC}`, `GET /blogs/site/import/FAKEIMPORT1?locationId=${LOC}&limit=60`]); assert.equal(await gw.calls[0].body.get('file').text(), POSTS);
});
test('blog posts: a row that HighLevel did not read, a refused step or no id makes no post', async () => {
  for (const gw of [press({ rows: [{ blogData: [{ title: 'Bread' }] }] }), press({ rows: [{ blogData: [{}] }, { blogData: [{ title: 'Cake' }] }] }), press({ refuse: /import-csv/ }), press({ noId: true })]) { const r = await posts({ confirm: true }, gw); assert.equal(r.ok, false); assert.ok(!gw.calls.some((c) => /trigger/.test(c.path))); }
  assert.equal((await posts({ confirm: true }, press({ refuse: /trigger/ }))).ok, false); assert.equal((await posts({ confirm: true }, press({ end: 'failed' }))).ok, false); const slow = await posts({ confirm: true }, press({ end: 'in-progress' })); assert.deepEqual([slow.data.finished, slow.data.imported], [false, null]);
});
test('blog posts: blogId belongs to blog posts, and only to them', async () => { for (const [args, gw] of [[{ kind: 'blog_posts', csv: POSTS }, press()], [{ blogId: 'FAKEBLOG1' }, fake()]]) { const r = await run({ ...args, confirm: true }, gw); assert.equal(r.ok, false); assert.match(r.detail, /blogId/); assert.equal(gw.calls.length, 0); } });

// ── partners and reviews of the business (import-more.mjs) ──
const PARTNERS = 'First Name,Last Name,Email\nAna,Reyes,ana@example.com\nLeo,Cruz,leo@example.com', REVIEWS = 'name,comment,rating,date\nAna,"Good bread, warm",5,2026-01-02\nLeo,Fine,4,';
const said = (json, status = 200) => ({ ok: status < 300, status, json });
const partnerWorld = ({ heads = {}, named = {}, asleep = false, lost = false, noMail = false, noPlace = false, old = [] } = {}) => { let through = false; const calls = [], gw = { calls, call: async (method, path, body) => {
  calls.push({ method, path, body }); if (path.endsWith('/upload')) return said(noPlace ? {} : { filePath: 'imports/p.csv', name: 'partners.csv' }, 201);
  if (path.endsWith('/step-1')) return said({ headers: [{ fileColumn: 'First Name', column: heads.first ?? 'first_name' }, { fileColumn: 'Last Name', column: heads.last ?? 'last_name' }, { fileColumn: 'Email', column: noMail ? '' : 'email' }], properties: [] }, 201);
  if (path.endsWith('/import')) { through = !asleep; return said({ ok: true }, 201); } const q = new URL(`https://x.test${path}`).searchParams.get('query'); return said({ affiliates: lost || !(through || old.includes(q)) ? [{ email: 'another@example.com' }] : [{ email: q.toUpperCase(), ...(!through && named[q] ? named[q] : q.startsWith('ana') ? { firstName: 'Ana', lastName: 'Reyes' } : { firstName: 'Leo', lastName: 'Cruz' }) }] });
} }; return gw; };
const reviewWorld = ({ state = 'completed', stats = { totalRows: 2, successfulRows: 2, failedRows: 0, skippedRows: 0 }, store = 200, place = 'https://storage.googleapis.com/b/reviews.csv?sig=x' } = {}) => { const calls = [], gw = { calls, call: async (method, path, body, o) => {
  calls.push({ method, path, body, o }); if (path.endsWith('/initiate')) return said({ data: { uploadUrl: place, uploadSessionId: 'FAKESESSION1' } }, 201); if (method === 'PUT') return said(null, store);
  if (path.includes('/failed-records')) return said({ data: [{ errorMessage: 'rating is missing' }] }); if (path.includes('/sessions/')) return said({ data: { status: state, stats } }); return said({ data: {} }, 201);
} }; return gw; };
test('partners: a look first, then the file, the columns that HighLevel proposes, the import, and a read of the list for each address', async () => {
  const none = partnerWorld(), look = await run({ kind: 'partners', csv: PARTNERS }, none); assert.equal(look.data.preview, true); assert.equal(look.data.partners, 2); assert.match(look.data.whatHappens, /contact/); assert.equal(none.calls.length, 0);
  const gw = partnerWorld(), r = await run({ kind: 'partners', csv: PARTNERS, confirm: true }, gw); assert.deepEqual([r.data.imported, r.data.finished, r.data.partnersInTheList], [true, true, 2]); const go = gw.calls.find((c) => c.path.endsWith('/affiliates/import')).body;
  assert.deepEqual([go.filePath, go.keyMap, go.conflictOption, go.updatedEmptyField], ['imports/p.csv', { 'First Name': 'first_name', 'Last Name': 'last_name', Email: 'email' }, 'CREATE', false]); assert.equal(r.data.wereThereBefore, 0); assert.equal(await gw.calls.find((c) => c.path.endsWith('/upload')).body.get('file').text(), PARTNERS);
  const again = partnerWorld({ old: ['ana@example.com'] }), two = await run({ kind: 'partners', csv: PARTNERS, confirm: true, updateExisting: true }, again), how2 = again.calls.find((c) => c.path.endsWith('/affiliates/import')).body; assert.deepEqual([how2.conflictOption, how2.updatedEmptyField, two.data.wereThereBefore], ['BOTH', false, 1], 'an update is asked for, and an empty cell clears nothing');
  assert.match(look.data.partnersWhoAreThere, /stays as they are/); assert.equal((await run({ kind: 'reviews', csv: 'name,rating\nAna,5', updateExisting: true }, partnerWorld())).ok, false);
  const late = await run({ kind: 'partners', csv: PARTNERS, confirm: true }, partnerWorld({ lost: true })); assert.deepEqual([late.ok, late.data.imported, late.data.partnersInTheList], [true, null, 0]);
  for (const how of [{ noMail: true }, { noPlace: true }]) { const w = partnerWorld(how), a = await run({ kind: 'partners', csv: PARTNERS, confirm: true }, w); assert.equal(a.ok, false); assert.ok(!w.calls.some((c) => c.path.endsWith('/affiliates/import')), JSON.stringify(how)); }
});
test('partners: what was there before is no success of the import', async () => {
  const old = ['ana@example.com', 'leo@example.com'], other = { 'ana@example.com': { firstName: 'Anna', lastName: 'Reyes' } }, go = (how, more = {}) => run({ kind: 'partners', csv: PARTNERS, confirm: true, ...more }, partnerWorld({ old, ...how }));
  assert.deepEqual([(await go({})).data.imported, (await go({}, { updateExisting: true })).data.imported], [false, null], 'they stood there, with the same names'); assert.equal((await go({ named: other, asleep: true }, { updateExisting: true })).data.imported, null, 'nothing happened'); assert.equal((await go({ named: other }, { updateExisting: true })).data.imported, true, 'the new name stands there');
});
test('partners: a column that HighLevel puts into the wrong field, or into none, stops the import before it starts', async () => {
  for (const heads of [{ first: 'last_name' }, { first: '' }, { last: 'first_name' }]) { const w = partnerWorld({ heads }), a = await run({ kind: 'partners', csv: PARTNERS, confirm: true }, w); assert.equal(a.ok, false); assert.match(a.detail, /wrong field, or into none/); assert.ok(!w.calls.some((c) => c.path.endsWith('/affiliates/import')), JSON.stringify(heads)); }
});
test('reviews: fewer rows than the file has, another state, or no numbers are no success', async () => {
  const go = (how) => run({ kind: 'reviews', csv: REVIEWS, confirm: true }, reviewWorld(how)); assert.equal((await go({ stats: { totalRows: 2, successfulRows: 1, failedRows: 0, skippedRows: 1 } })).ok, false); assert.equal((await go({ state: 'PARTIALLY_COMPLETED' })).ok, false);
  for (const how of [{ stats: {} }, { state: 'INCOMPLETE' }]) { const a = await go(how); assert.deepEqual([a.ok, a.data.imported], [true, null], JSON.stringify(how)); } assert.equal((await go({ state: 'COMPLETED' })).data.imported, true);
});
test('partners and reviews: a row that says nothing useful stops the file before anything goes out', async () => {
  for (const [kind, csv, word] of [['partners', 'First Name,Email\nAna,ana', /row 2/], ['partners', 'First Name,Email\nAna,a@example.com\nLeo,A@example.com', /row 3/], ['partners', 'First Name,Phone Number\nAna,1', /Email/], ['reviews', 'name,rating\nAna,6', /row 2/], ['reviews', 'name,rating\n ,5', /no name/], ['reviews', 'name,rating,date\nAna,5,2099-01-01', /date/], ['reviews', 'name,rating,date\nAna,5,01/02/2026', /date/], ['reviews', 'name,comment\nAna,x', /rating/]]) { const gw = partnerWorld(), r = await run({ kind, csv, confirm: true }, gw); assert.equal(r.ok, false, csv); assert.match(r.detail ?? JSON.stringify(r), word); assert.equal(gw.calls.length, 0); }
  for (const more of [{ storeId: STORE }, { blogId: 'B1' }, { dateFormat: 'YYYY-MM-DD' }]) assert.equal((await run({ kind: 'reviews', csv: REVIEWS, ...more }, reviewWorld())).ok, false);
});
test('reviews: the bytes go to the store without a login, and only a clean end is a success', async () => {
  const gw = reviewWorld(), r = await run({ kind: 'reviews', csv: REVIEWS, confirm: true }, gw); assert.deepEqual([r.data.imported, r.data.finished, r.data.came, r.data.uploadId], [true, true, 2, 'FAKESESSION1'], JSON.stringify(r));
  const put = gw.calls.find((c) => c.method === 'PUT'); assert.equal(put.body.toString(), REVIEWS); assert.deepEqual([put.o.signedUpload, put.o.headers], [true, { 'content-type': 'text/csv' }]); assert.deepEqual(gw.calls[0].body, { fileName: 'reviews.csv', fileSize: Buffer.byteLength(REVIEWS), mimeType: 'text/csv', locationId: LOC, source: -1, encoding: 'utf-8' });
  for (const how of [{ state: 'failed' }, { stats: { totalRows: 2, successfulRows: 1, failedRows: 1 } }, { stats: { totalRows: 2, successfulRows: 0, failedRows: 0, skippedRows: 2 } }, { store: 403 }, { place: null }]) { const w = reviewWorld(how), a = await run({ kind: 'reviews', csv: REVIEWS, confirm: true }, w); assert.equal(a.ok, false, JSON.stringify(how)); if (how.store) assert.ok(w.calls.some((c) => c.path.endsWith('/cancel')) && !w.calls.some((c) => c.path.endsWith('/complete'))); if (how.stats?.failedRows) assert.match(a.detail, /rating is missing/); }
  const slow = await run({ kind: 'reviews', csv: REVIEWS, confirm: true }, reviewWorld({ state: 'processing' })); assert.deepEqual([slow.ok, slow.data.imported], [true, null]);
});

// ── QR codes (import-more.mjs) ──
const CODES_FILE = 'name,url\nBread,https://www.example.com/bread\nCake,https://www.example.com/cake';
// `there`: how many codes have this name before the file, `makes`: how many come for each row, `done`: the rows of which HighLevel speaks.
const qrWorld = ({ state = 'COMPLETED', failed = 0, there = 0, makes = 1, done, blind = false, told, odd = {}, noId = false, refuse = false } = {}) => { const calls = [], sent = [], gw = { calls, call: async (method, path, body) => {
  calls.push({ method, path, body }); if (path.startsWith('/qr-code/bulk-upload?')) { if (refuse) return said({ message: 'VALIDATION_FAILED', errors: ['row 2'] }, 400); sent.push(...(await body.get('file').text()).split('\n').slice(1).map((l) => l.split(',').reverse())); return said(noId ? {} : { jobId: 'FAKEJOB1' }, 201); }
  if (path.includes('/bulk-upload/jobs/')) return said({ id: 'FAKEJOB1', status: state, totalRecords: sent.length, processedRecords: done ?? sent.length - failed, failedRecords: failed, uploadErrors: failed ? [{ row: 2, message: 'bad address' }] : told ?? [] });
  if (blind) return said({ message: 'no' }, 500); const name = new URL(`https://x.test${path}`).searchParams.get('name'), mine = sent.filter((x) => x[0] === name), old = Array.from({ length: there }, () => ({ name })), fresh = mine.slice(0, Math.floor(makes * mine.length)).map(([, url]) => ({ name, url, ...odd })); return said({ records: [{ name: `${name} old` }, ...old, ...fresh] });
} }; return gw; };
test('QR codes: a look first; then the file in the order of the sample, the job, and a read of the list for each name', async () => {
  const none = qrWorld(), look = await run({ kind: 'qr_codes', csv: CODES_FILE }, none); assert.deepEqual([look.data.preview, look.data.qrCodes, look.data.addresses.length, none.calls.length], [true, 2, 2, 0]); assert.match(look.data.whatHappens, /work at once/);
  const gw = qrWorld(), r = await run({ kind: 'qr_codes', csv: CODES_FILE, confirm: true }, gw); assert.deepEqual([r.data.imported, r.data.finished, r.data.codesInTheList, r.data.jobId], [true, true, 2, 'FAKEJOB1']);
  const f = gw.calls.find((c) => c.method === 'POST').body; assert.equal(await f.get('file').text(), 'url,name\nhttps://www.example.com/bread,Bread\nhttps://www.example.com/cake,Cake'); assert.deepEqual([f.get('type'), f.get('locationId')], ['URL', LOC]); assert.deepEqual(gw.calls.map((c) => c.method), ['GET', 'GET', 'POST', 'GET', 'GET', 'GET']);
});
test('QR codes: a bad row, a bad end, a missing id or a missing name is no success', async () => {
  for (const csv of ['url,name\nexample.com,Bread', 'url,name\nhttps://www.example.com/x,', 'url\nhttps://www.example.com/x', 'url,name,colour\nhttps://www.example.com/x,Bread,red', 'url,name\nmailto:a@example.com,Bread', 'url,name\nhttps://bank.example.com@www.example.com/a,Bread']) { const gw = qrWorld(), r = await run({ kind: 'qr_codes', csv, confirm: true }, gw); assert.equal(r.ok, false, csv); assert.equal(gw.calls.length, 0, csv); }
  for (const how of [{ state: 'FAILED' }, { state: 'CANCELLED' }, { failed: 1 }, { noId: true }, { refuse: true }]) assert.equal((await run({ kind: 'qr_codes', csv: CODES_FILE, confirm: true }, qrWorld(how))).ok, false, JSON.stringify(how));
  for (const how of [{ makes: 0 }, { makes: 0, there: 1 }, { done: 1 }, { blind: true }, { done: '0' }, { told: ['row 2: the address was changed'] }, { odd: { url: 'https://www.example.org/' } }, { odd: { deleted: true } }, { state: 'PENDING' }]) { const r = await run({ kind: 'qr_codes', csv: CODES_FILE, confirm: true }, qrWorld(how)); assert.deepEqual([r.ok, r.data.imported, r.data.finished], [true, null, false], JSON.stringify(how)); }
});
test('QR codes: "imported" is said only when the list shows a new code for each row', async () => {
  const go = async (csv, how) => (await run({ kind: 'qr_codes', csv, confirm: true }, qrWorld(how))).data, file = (n, name = (i) => `Code ${i}`) => ['name,url', ...Array.from({ length: n }, (_, i) => `${name(i)},https://www.example.com/${i}`)].join('\n');
  const none = await go(CODES_FILE, { makes: 0, done: 0, there: 1 }); assert.deepEqual([none.imported, none.namesThatWereThereBefore, none.codesInTheList], [false, 2, 0]);
  const old = await go(CODES_FILE, { there: 1 }); assert.deepEqual([old.imported, old.namesThatWereThereBefore], [true, 2]);
  const twice = file(2, () => 'Bread'); assert.equal((await go(twice)).imported, true); assert.equal((await go(twice, { makes: 0.5, done: 1 })).imported, null, 'one of two rows with one name');
  const many = await go(file(60)); assert.equal(many.imported, null); assert.match(many.note, /only the first 50 of 60 codes/); assert.equal((await go(file(50))).imported, true);
  const look = await run({ kind: 'qr_codes', csv: file(60) }, qrWorld()); assert.deepEqual([look.data.qrCodes, look.data.addresses.length, look.data.addressesNotShown], [60, 50, 10]);
});
