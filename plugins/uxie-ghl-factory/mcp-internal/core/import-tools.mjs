// Import a CSV file as HighLevel's own screens do it (products/443, ghl-payments/426, store-catalog/76, read on 2026-12-25): send the file, let HighLevel check it, start the import, ask how far it is.
// The file goes out as multipart form data (gateway.mjs sends a FormData body as it is). Nothing is imported when HighLevel's check names a fault.
//
// Not here, on purpose: contacts and deals (their import runs through bulk-actions, another contract) and invoices (data-bridge, which wants a mapping of the columns).
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_LETTERS = 2_000_000, MAX_ROWS = 5000;
const POLLS = 20, POLL_MS = 3000;
const e = encodeURIComponent;

/** `needs`: the columns without which a row says nothing. `columns`: the head of the sample file that the screen gives out. `exact`: HighLevel takes a file with exactly these columns only (live 2026-12-25: 422 "Invalid number of columns. Expected number: 29"), so the tool writes the missing ones, empty. */
export const KINDS = {
  products: {
    upload: (loc) => `/products/${e(loc)}/upload-csv`, preview: '/products/upload/preview', run: '/products/upload/import', state: (id) => `/products/check-file-status/${e(id)}`,
    needs: ['Handle', 'Title', 'Variant Price'], exact: true,
    columns: ['Handle', 'Title', 'Body (HTML)', 'Included in Online Store', 'Image Src', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'Variant Price', 'Variant Compare At Price', 'Track Inventory', 'Allow Out of Stock Purchases', 'Available Quantity', 'SKU', 'Weight Value', 'Weight Unit', 'Dimension Length', 'Dimension Width', 'Dimension Height', 'Dimension Unit', 'Product Label Enable', 'Label Title', 'Label Start Date', 'Label End Date', 'SEO Title', 'SEO Description'],
  },
  orders: {
    upload: (loc) => `/payments/file-upload/${e(loc)}/csv?entity=orders`, preview: '/payments/orders/upload/preview', run: '/payments/orders/import', state: (id, loc) => `/payments/file-upload/import-status/${e(id)}?locationId=${e(loc)}`,
    needs: ['Customer First Name', 'Currency', 'Amount', 'Line item Name'],
    columns: ['Customer First Name', 'Customer Last Name', 'Customer email', 'Customer Phone', 'Currency', 'Sub Total', 'Discount', 'Total Tax Amount', 'Amount', 'Order Date', 'Order Time', 'Payment Method', 'Payment Provider', 'Line item Name', 'Line Item Quantity', 'Line Item Price', 'Address Line 1', 'City', 'State', 'Country', 'Postal Code'],
  },
  transactions: {
    upload: (loc) => `/payments/file-upload/${e(loc)}/csv?entity=transactions`, preview: '/payments/transactions/upload/preview', run: '/payments/transactions/import', state: (id, loc) => `/payments/file-upload/import-status/${e(id)}?locationId=${e(loc)}`,
    needs: ['Customer First Name', 'Currency', 'Amount Paid'],
    columns: ['Customer First Name', 'Customer Last Name', 'Customer email', 'Customer Phone', 'Currency', 'Late Fees', 'Tip Amount', 'Amount Paid', 'Transaction Date', 'Transaction Time', 'Payment Method', 'Payment Provider', 'Address Line 1', 'City', 'State', 'Country', 'Postal Code'],
  },
  product_reviews: {
    upload: (loc) => `/store-catalog/reviews/${e(loc)}/upload-csv`, preview: '/store-catalog/reviews/upload/preview', run: '/store-catalog/reviews/upload/import', state: (id) => `/store-catalog/reviews/check-file-status/${e(id)}`,
    needs: ['Handle', 'Overall Rating', 'Name'], store: true, exact: true,
    columns: ['Handle', 'Overall Rating', 'Name', 'Email', 'Contact Number', 'Headline', 'Detailed Review', 'Status', 'Review Date', 'Source'],
  },
};

/** The rows of a CSV text: quotes, doubled quotes, and line ends inside quotes. → string[][] or null when a quote stays open. */
export function csvRows(text) {
  const rows = []; let row = [], cell = '', quoted = false; const src = String(text).replace(/^\uFEFF/, '');
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (quoted) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i += 1; } else quoted = false; } else cell += c; continue; }
    if (c === '"' && cell.trim() === '') { quoted = true; cell = ''; } else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && src[i + 1] === '\n') i += 1; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (quoted) return null;
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

const small = (s) => String(s).trim().toLowerCase();
/** What can be said about the file before anything leaves this computer. */
export function lookAt(kind, csv) {
  const k = KINDS[kind], rows = csvRows(csv);
  if (!rows) return { fault: 'a quote in the file is never closed' };
  if (rows.length < 2) return { fault: 'the file has no row below its head' };
  const head = rows[0].map((x) => x.trim()), have = new Set(head.map(small)), missing = k.needs.filter((c) => !have.has(small(c)));
  if (missing.length) return { fault: `the head of the file does not hold ${missing.join(', ')}` };
  const odd = rows.slice(1).findIndex((r) => r.length !== head.length); if (odd >= 0) return { fault: `row ${odd + 2} has ${rows[odd + 1].length} cells, and the head has ${head.length}` };
  if (rows.length - 1 > MAX_ROWS) return { fault: `the file has ${rows.length - 1} rows; this tool takes at most ${MAX_ROWS}` };
  const known = new Set(k.columns.map(small)), strange = head.filter((c) => !known.has(small(c))), names = head.map(small);
  if (new Set(names).size !== names.length) return { fault: 'a column stands in the head twice' };
  if (k.exact && strange.length) return { fault: `HighLevel takes exactly ${k.columns.length} columns here, and ${strange.join(', ')} is none of them` };
  return { rows: rows.length - 1, columns: head, notInTheSample: strange, ...(k.exact ? { added: k.columns.filter((c) => !have.has(small(c))), file: wholeFile(k.columns, names, rows.slice(1)) } : {}) };
}
/** The file as HighLevel wants it: every column of the sample, in its order. A column that the file did not have is empty. */
const cellOf = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const wholeFile = (columns, names, rows) => [columns, ...rows.map((r) => columns.map((c) => r[names.indexOf(small(c))] ?? ''))].map((r) => r.map(cellOf).join(',')).join('\n');

const inner = (json) => (json && typeof json === 'object' && json.data && typeof json.data === 'object' && !Array.isArray(json.data) ? { ...json, ...json.data } : json ?? {});
const wordsOf = (x) => (typeof x === 'string' ? x : x && typeof x === 'object' ? Object.entries(x).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ') : String(x));

/** What a product file puts before the eyes of customers, and what it brings along: the user has to see it before the yes. */
function shownBy(kind, seen, csv) {
  if (kind !== 'products') return {};
  const [head, ...rows] = csvRows(csv), at = (c) => head.findIndex((x) => small(x) === small(c)), cell = (r, c) => String(r[at(c)] ?? '').trim(), unsaid = at('Included in Online Store') < 0 || rows.some((r) => !cell(r, 'Included in Online Store') && cell(r, 'Title')), of = (r) => cell(r, 'Handle'), online = rows.filter((r) => /^(true|yes|1)$/i.test(cell(r, 'Included in Online Store')));
  return { products: new Set(rows.map(of)).size, productsInTheOnlineStore: new Set(online.map(of)).size, pictures: rows.filter((r) => cell(r, 'Image Src')).length, ...(unsaid ? { onlineStoreNotSaid: 'At least one product does not say TRUE or FALSE under "Included in Online Store". What HighLevel does then is not measured. Write FALSE to keep it out of the store.' } : {}) };
}
const FAILED = /fail|error|invalid|cancel/i;
/** What HighLevel says about the rows: how many failed, were left out or came in. The names are the ones that its own page reads (store-catalog/76). */
/** A number, or a list of rows: then its length. */
const countOf = (v) => (Array.isArray(v) ? v.length : Number(v ?? 0) || 0);
const rowsSaid = (o) => ({ failed: countOf(o?.failedRows ?? o?.failed ?? o?.errorCount), skipped: countOf(o?.skippedRows ?? o?.skipped), imported: [o?.importedRows, o?.imported].find((v) => typeof v === 'number') ?? null });
const faultsOf = (...o) => o.flatMap((x) => [x?.errors ?? [], x?.error ?? [], x?.errorMessage ?? []].flat()).filter(Boolean).map(wordsOf);
/** An import that HighLevel took and did not finish well is no success, and the file does not go out again as a whole. */
const badEnd = (about, documentId, said, faults) => fail(CODES.ENGINE_ABORT, `HighLevel took the file, and the import did not end well: ${said}${faults.length ? `. It says: ${faults.slice(0, 10).join(' | ')}` : ''}. (kind ${about.kind}, ${about.rows} rows, documentId ${documentId})`, 'Do not send the whole file again: rows that came in would come in twice. Read the list, and send only the rows that are missing, after a repair.');

export function makeImportTools(deps) {
  const { describe, schema, guard } = deps;
  const wait = deps.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const cap = (method, path) => ({ method, path, origin: BACKEND });
  return [{
    name: 'import_csv',
    description: describe('import_csv', 'Import a CSV file into the sub-account, as the import windows of HighLevel do it: products (with their sizes, colours and prices), orders, transactions, or product reviews. kind says which; csv is the text of the file. Without confirm nothing leaves this computer: the tool checks the head and the rows, and names the columns. A product or review file needs only the columns that you use: the tool adds the others, empty, because HighLevel wants all of them. The preview says how many products go into the online store and how many pictures come along. With confirm the file goes to HighLevel, HighLevel checks it, and only when it finds no fault the import starts; then the tool asks how far it is, and an import with failed rows is an error. risk: write. An import cannot be taken back: each row has to be deleted by hand, and imported orders and transactions have no delete. Orders and transactions can make contacts, and whether they start workflows is not measured. Contacts, deals and invoices are not imported here (proven live 2026-12-26: products, orders and transactions, each seen by a separate read; product reviews stand only in the code of the app).'),
    inputSchema: schema({ locationId: z.string(), kind: z.enum(['products', 'orders', 'transactions', 'product_reviews']), csv: z.string().min(1), storeId: z.string().optional(), confirm: z.boolean().default(false) }),
    capabilities: [
      cap('POST', '/products/{locationId}/upload-csv'), cap('POST', '/products/upload/preview'), cap('POST', '/products/upload/import'), cap('GET', '/products/check-file-status/{documentId}'),
      cap('POST', '/payments/file-upload/{locationId}/csv'), cap('POST', '/payments/orders/upload/preview'), cap('POST', '/payments/orders/import'), cap('POST', '/payments/transactions/upload/preview'), cap('POST', '/payments/transactions/import'), cap('GET', '/payments/file-upload/import-status/{documentId}'),
      cap('POST', '/store-catalog/reviews/{locationId}/upload-csv'), cap('POST', '/store-catalog/reviews/upload/preview'), cap('POST', '/store-catalog/reviews/upload/import'), cap('GET', '/store-catalog/reviews/check-file-status/{documentId}'),
    ],
    handler: async (args, h) => guard(async () => {
      const loc = args.locationId, k = KINDS[args.kind], bad = (why, next) => fail(CODES.VALIDATION_FAILED, why, next);
      if (!SAFE_ID.test(String(loc ?? ''))) return bad('locationId must be a plain id', 'Pass the sub-account id.');
      if (k.store && !SAFE_ID.test(String(args.storeId ?? ''))) return bad('product reviews belong to a store: storeId is missing', 'Pass the id of the store (Sites, Stores).');
      if (!k.store && args.storeId !== undefined) return bad(`storeId belongs to product_reviews only, not to ${args.kind}`, 'Leave it out.');
      if (args.csv.length > MAX_LETTERS) return bad(`the file has ${args.csv.length} letters; this tool takes at most ${MAX_LETTERS}`, 'Cut it into parts, each with the head.');
      const seen = lookAt(args.kind, args.csv); if (seen.fault) return bad(`${seen.fault}. Nothing was sent.`, `The sample file of HighLevel has these columns: ${k.columns.join(', ')}.`);
      const about = { kind: args.kind, rows: seen.rows, columns: seen.columns, ...(seen.notInTheSample.length ? { columnsThatTheSampleDoesNotHave: seen.notInTheSample } : {}), ...(seen.added?.length ? { emptyColumnsAdded: seen.added } : {}), ...shownBy(args.kind, seen, args.csv) };
      if (!args.confirm) return ok({ preview: true, ...about, note: `Nothing was sent. HighLevel checks the file itself after confirm:true, and an import cannot be taken back.${about.productsInTheOnlineStore ? ` ${about.productsInTheOnlineStore} of the ${about.products} products will stand in the online store at once, where customers see them.` : ''}${args.kind === 'products' ? ' What HighLevel does with a Handle that stands in the sub-account already is not measured: look for it in the list first.' : ''}` });

      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), form = new FormData(); form.append('file', new Blob([seen.file ?? args.csv], { type: 'text/csv' }), `${args.kind}.csv`);
      const up = await gw.call('POST', k.upload(loc), form); if (!up.ok) return fromHttp(up.status, up.json);
      const file = inner(up.json), documentId = file._id ?? file.id; if (typeof documentId !== 'string') return fail(CODES.ENGINE_ABORT, 'HighLevel took the file and gave no id for it. Nothing was imported.', 'Try again once. If it stays so, import the file in HighLevel.');
      const body = { locationId: loc, documentId, ...(k.store ? { storeId: args.storeId } : { storagePath: file.storagePath }) };
      const look = await gw.call('POST', k.preview, body); if (!look.ok) return fromHttp(look.status, look.json);
      const said = inner(look.json), faults = faultsOf(said); if (!faults.length && (said.success === false || said.valid === false || said.status === false || countOf(said.invalidRows) > 0 || countOf(said.errorCount) > 0)) faults.push(`the check says no, without a reason (${['success', 'valid', 'status', 'invalidRows', 'errorCount'].filter((x) => said[x] !== undefined).map((x) => `${x}: ${said[x]}`).join(', ')})`);
      if (faults.length) return bad(`HighLevel's check of the file names ${faults.length} fault${faults.length === 1 ? '' : 's'}, so nothing was imported: ${faults.slice(0, 10).join(' | ')}`, 'Repair these rows, and send the file again.');
      const go = await gw.call('POST', k.run, body); if (!go.ok) return fromHttp(go.status, go.json);
      const now = inner(go.json), first = rowsSaid(now);
      if (k.store && now.async === false) { if (first.failed > 0 || first.imported === 0 || FAILED.test(String(now.status ?? ''))) return badEnd(about, documentId, `${first.imported ?? 'no word about'} rows came in, ${first.failed} failed, ${first.skipped} were left out`, faultsOf(now)); return ok({ imported: true, finished: true, ...about, documentId, importedRows: first.imported, skipped: first.skipped, failed: first.failed, ...(faultsOf(now).length ? { highLevelSays: faultsOf(now).slice(0, 10) } : {}) }); }
      let state = null;
      for (let i = 0; i < POLLS; i += 1) {
        const a = await gw.call('GET', k.state(documentId, loc)), b = inner(a.json), meta = b.meta ?? {};
        if (a.ok) {
          const all = Number(meta.numOfRows), done = Number(meta.processedRows ?? 0), r = rowsSaid(meta); state = { ...(Number.isFinite(all) ? { rowsInHighLevel: all } : {}), processedRows: done, status: b.status ?? null, ...(r.skipped ? { skipped: r.skipped } : {}) };
          const ended = b.status === true || (all > 0 && done >= all), broken = [b.status, meta.state, meta.status].some((x) => typeof x === 'string' && FAILED.test(x));
          if (broken || (ended && (r.failed > 0 || r.imported === 0 || faultsOf(b, meta).length))) return badEnd(about, documentId, `${broken ? `the state is "${[b.status, meta.state, meta.status].find((x) => typeof x === 'string' && FAILED.test(x))}"` : 'it is through'}, ${done} of ${Number.isFinite(all) ? all : 'an unknown number of'} rows were processed, ${r.failed} failed${Number.isFinite(all) && all !== about.rows ? `; the file has ${about.rows} rows, and HighLevel counts ${all}` : ''}`, faultsOf(b, meta));
          if (ended) return ok({ imported: true, finished: true, ...about, documentId, ...state, note: `HighLevel says that each row is processed.${Number.isFinite(all) && all !== about.rows ? ` But the file has ${about.rows} rows, and HighLevel counts ${all}: rows are missing, or it counts another thing (a product with its sizes can be one).` : ''} Read the list to see what it made of them.` });
        }
        await wait(POLL_MS);
      }
      return ok({ imported: null, finished: false, ...about, documentId, ...(state ?? {}), note: 'The import has started, and HighLevel has not said yet that it is through. Do not send the file again: read the list later.' });
    }, args),
  }];
}
