// Three more files that import_csv brings in, each on a way of its own (read in the public code of the app on 2026-12-26):
//   partners of the affiliate manager:  POST …/affiliates/upload (the file) → {filePath}   ·   POST …/affiliates/import/step-1 → which column goes into which field   ·   POST …/affiliates/import
//   reviews (of a business, not of a product):  POST /reputation/reviews/manual/csv-upload/initiate → {uploadUrl, uploadSessionId}   ·   PUT uploadUrl (the bytes)   ·   POST …/complete   ·   GET …/sessions/{id} until it is through
//   QR codes (public code of the app qr-code-list, read on 2026-12-27):  POST /qr-code/bulk-upload (the file) → {jobId}   ·   GET …/bulk-upload/jobs/{id} until it is through
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const e = encodeURIComponent, SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, small = (s) => String(s ?? '').trim().toLowerCase();
const inner = (j) => (j && typeof j === 'object' && j.data && typeof j.data === 'object' && !Array.isArray(j.data) ? j.data : j ?? {}), no = (why, next) => fail(CODES.VALIDATION_FAILED, why, next), TIMES = 20, PAUSE = 3000, LOOKED = 50, MAIL = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i;
/** The cells of one column, by the name in the head. */
const column = ([head, ...rows], name) => { const i = head.findIndex((x) => small(x) === small(name)); return i < 0 ? [] : rows.map((r) => String(r[i] ?? '').trim()); };

/** The name that the app gives to an import, for example 27_DEC_2026_3_40_AM. */
const importName = (d = new Date()) => { const h = d.getUTCHours(); return `${d.getUTCDate()}_${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getUTCMonth()]}_${d.getUTCFullYear()}_${h % 12 || 12}_${String(d.getUTCMinutes()).padStart(2, '0')}_${h < 12 ? 'AM' : 'PM'}`; };
export const MORE_KINDS = {
  partners: { more: 'partners', needs: ['First Name', 'Email'], columns: ['First Name', 'Last Name', 'Email', 'Phone Number', 'Industry', 'Website'] },
  qr_codes: { more: 'qr_codes', needs: ['url', 'name'], columns: ['url', 'name'], exact: true },
  reviews: { more: 'reviews', needs: ['name', 'rating'], columns: ['name', 'comment', 'rating', 'profile photo', 'images', 'date'] },
};
/** The field that a column belongs to. HighLevel proposes it from the head of the file, and a wrong proposal would put a first name into a last name. */
const FIELD_OF = { 'first name': /first.?name/i, 'last name': /last.?name/i, email: /email/i, 'phone number': /phone/i, industry: /industry/i, website: /website/i };
/** The two names of a partner as the list shows them. */
const nameOf = (o) => [small(o?.firstName ?? o?.first_name), small(o?.lastName ?? o?.last_name)];
/** What each row must hold, said before anything goes out. HighLevel would leave such a row out, or take it for another one. */
export function faultInRows(kind, rows) {
  const row = (l, bad) => l.findIndex(bad) + 2;
  if (kind === 'partners') {
    const mails = column(rows, 'Email'), odd = row(mails, (m) => !MAIL.test(m)); if (odd > 1) return `row ${odd} has no e-mail address under Email, and HighLevel knows a partner by it`;
    const twice = row(mails, (m, i) => mails.findIndex((x) => small(x) === small(m)) !== i); if (twice > 1) return `row ${twice} has the same address as a row above it`;
  }
  if (kind === 'qr_codes') {
    const odd = row(column(rows, 'url'), (v) => !/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(v)); if (odd > 1) return `row ${odd} has no web address under url (it begins with https://)`;
    const masked = row(column(rows, 'url'), (v) => /^https?:\/\/[^/?#]*@/i.test(v)); if (masked > 1) return `row ${masked} has an @ before the name of the website: such an address shows one website and opens another one`;
    const nameless = row(column(rows, 'name'), (v) => !v); if (nameless > 1) return `row ${nameless} has no name`;
  }
  if (kind === 'reviews') {
    const odd = row(column(rows, 'rating'), (v) => !/^[1-5]$/.test(v)); if (odd > 1) return `row ${odd} has no whole number from 1 to 5 under rating`;
    const nameless = row(column(rows, 'name'), (v) => !v); if (nameless > 1) return `row ${nameless} has no name`;
    const day = row(column(rows, 'date'), (v) => v !== '' && !(/^\d{4}-\d{2}-\d{2}$/.test(v) && Date.parse(v) <= Date.now())); if (day > 1) return `row ${day} has a date that is not written as 2026-12-31, or that has not come yet`;
  }
  return null;
}
/** The addresses that the codes will open, and how many of them this list leaves out. */
const shownOf = (l) => { const all = [...new Set(l)]; return { addresses: all.slice(0, 50), ...(all.length > 50 ? { addressesNotShown: all.length - 50 } : {}) }; };
/** What the user has to know before the yes. */
export const beforehand = (kind, rows, { updateExisting = false } = {}) => (kind === 'qr_codes' ? { qrCodes: rows.length - 1, ...shownOf(column(rows, 'url')), whatHappens: 'Each row becomes a QR code that opens its web address. The codes work at once, for everybody who scans them.' } : kind === 'partners'
  ? { partners: rows.length - 1, partnersWhoAreThere: updateExisting ? 'A partner who has one of these addresses already gets the values of the file. An empty cell clears nothing.' : 'A partner who has one of these addresses already stays as they are. To give them the values of the file, pass updateExisting: true.', whatHappens: 'HighLevel makes a contact for each address that it does not know. The partners come in without a campaign, so none of them has a link yet. Whether HighLevel writes to them is not measured.' }
  : { reviews: rows.length - 1, pictures: ['profile photo', 'images'].flatMap((c) => column(rows, c)).filter(Boolean).length, whatHappens: 'Each row becomes a review of the kind "manual". A review widget on a website can show it at once, and a workflow that waits for a new review starts. Bring in only reviews that real customers wrote.' });

/** The partners of a file: sent, its columns tied to the fields as HighLevel proposes, started, and then looked for in the list by their addresses. */
export async function bringPartners({ gw, loc, about, csv, rows, wait, updateExisting = false }) {
  const A = `/affiliate-manager/${e(loc)}`, form = new FormData(); form.append('file', new Blob([csv], { type: 'text/csv' }), 'partners.csv');
  // Who of them is there before? Said in the answer, so that nobody takes an old partner for a new one.
  const want = column(rows, 'Email').slice(0, 10), find = async (m) => { const a = await gw.call('GET', `${A}/affiliates?limit=20&skip=0&query=${e(m)}`), l = a.ok ? inner(a.json).affiliates ?? [] : []; return Array.isArray(l) ? l.find((o) => small(o.email) === small(m)) : undefined; };
  // A partner who was there before counts only when the names of the file stand there now. An empty cell says nothing.
  const [firsts, lasts] = ['First Name', 'Last Name'].map((c) => column(rows, c)), asWanted = (m, o) => { const i = want.indexOf(m), [a, b] = nameOf(o); return (!firsts[i] || small(firsts[i]) === a) && (!lasts[i] || small(lasts[i]) === b); };
  const before = [], same = []; for (const m of want) { const o = await find(m); if (o) { before.push(m); if (asWanted(m, o)) same.push(m); } }
  const up = await gw.call('POST', `${A}/affiliates/upload`, form); if (!up.ok) return fromHttp(up.status, up.json);
  const file = inner(up.json); if (typeof file.filePath !== 'string') return fail(CODES.ENGINE_ABORT, 'HighLevel took the file and did not say where it lies. No partner was made.', 'Try again once. If it stays so, import the file in HighLevel.');
  const step = await gw.call('POST', `${A}/affiliates/import/step-1`, file); if (!step.ok) return fromHttp(step.status, step.json);
  const said = inner(step.json), heads = Array.isArray(said.headers) ? said.headers : [], keyMap = Object.fromEntries(heads.map((h) => [h.fileColumn, h.column || '']));
  const mailTo = keyMap[Object.keys(keyMap).find((k) => small(k) === 'email')]; if (!/email/i.test(mailTo ?? '')) return no('HighLevel did not find the column of the addresses in the file. No partner was made.', 'Name the columns as in the sample file: First Name, Last Name, Email, Phone Number, Industry, Website.');
  const loose = heads.filter((h) => !h.column).map((h) => h.fileColumn), astray = heads.filter((h) => h.column && FIELD_OF[small(h.fileColumn)] && !FIELD_OF[small(h.fileColumn)].test(h.column)).map((h) => `${h.fileColumn} → ${h.column}`), lost = loose.filter((c) => FIELD_OF[small(c)] && column(rows, c).some(Boolean));
  if (astray.length || lost.length) return no(`HighLevel would put columns of the file into the wrong field, or into none: ${[...astray, ...lost.map((c) => `${c} → nowhere`)].join('; ')}. No partner was made.`, 'Take the column out of the file, or import the file in HighLevel and set the fields by hand.');
  const go = await gw.call('POST', `${A}/affiliates/import`, { filePath: file.filePath, keyMap, importName: importName(), conflictOption: updateExisting ? 'BOTH' : 'CREATE', updatedEmptyField: false }); if (!go.ok) return fromHttp(go.status, go.json);
  // Nothing says how far such an import is. So the list of the partners is asked for the first addresses of the file.
  const there = new Set(), more = { wereThereBefore: before.length, ...(loose.length ? { columnsThatGoNowhere: loose } : {}) };
  for (let i = 0; i < TIMES; i += 1) {
    for (const m of want) if (!there.has(m)) { const o = await find(m); if (o && (!updateExisting || !before.includes(m) || asWanted(m, o))) there.add(m); }
    if (there.size === want.length && !updateExisting && before.length === want.length) return ok({ imported: want.length === rows.length - 1 ? false : null, finished: want.length === rows.length - 1, ...about, ...more, partnersInTheList: there.size, note: `${want.length === rows.length - 1 ? 'Each address of the file stood' : `The first ${want.length} addresses of the file stood`} in the list of the partners before the import, and these partners stay as they are. To give them the values of the file, pass updateExisting: true.` });
    if (there.size === want.length && updateExisting && same.length === want.length) return ok({ imported: null, finished: false, ...about, ...more, partnersInTheList: there.size, note: `These partners stood in the list before, with the same first and last name. So nobody can say from the list whether HighLevel took over the other columns. Look at one of them in HighLevel. Do not send the file again.` });
    if (there.size === want.length) return ok({ imported: true, finished: want.length === rows.length - 1, ...about, ...more, partnersInTheList: there.size, note: `${want.length === rows.length - 1 ? 'Each address' : `Each of the first ${want.length} addresses`} of the file stands in the list of the partners. ${before.length} of them stood there before the import${updateExisting && before.length ? ', and they have the first and last name of the file now; the other columns were not compared' : ''}. Put them into a campaign next.` });
    await wait(PAUSE);
  }
  return ok({ imported: null, finished: false, ...about, ...more, partnersInTheList: there.size, note: 'The import has started. The list of the partners does not show every address of the file yet, or a partner who was there before does not have the names of the file. Do not send the file again: read the list later. In three live tests no partner came out of such a file; when the list stays as it is, make the partners one by one.' });
}

/** The QR codes of a file: sent, followed until HighLevel is through, and then looked for in the list by their names. */
export async function bringQrCodes({ gw, loc, about, csv, rows, wait }) {
  const Q = `locationId=${e(loc)}`, sent = rows.length - 1, want = new Map(), links = column(rows, 'url'), bare = (v) => String(v ?? '').trim().replace(/\/$/, ''), key = (name, url) => `${small(name)}\n${bare(url)}`; column(rows, 'name').forEach((name, i) => { const k = key(name, links[i]); want.set(k, { name, url: links[i], rows: (want.get(k)?.rows ?? 0) + 1 }); });
  // How many codes have this name and this address? null: the list did not say. Counted before and after, so that a code that was there before proves nothing.
  const names = [...want.values()].slice(0, LOOKED), many = async ({ name, url }) => { const a = await gw.call('GET', `/qr-code/?${Q}&skip=0&limit=100&flattenDirs=true&name=${e(name)}`), l = a.ok ? inner(a.json).records ?? a.json?.records : null; return Array.isArray(l) ? l.filter((o) => o?.deleted !== true && small(o?.name) === small(name) && (o.url === undefined || bare(o.url) === bare(url))).length : null; };
  const before = []; for (const n of names) before.push(await many(n));
  const form = new FormData(); form.append('file', new Blob([csv], { type: 'text/csv' }), 'qr_codes.csv'); form.append('locationId', loc); form.append('type', 'URL');
  const up = await gw.call('POST', `/qr-code/bulk-upload?${Q}`, form); if (!up.ok) return fromHttp(up.status, up.json);
  const id = inner(up.json).jobId; if (typeof id !== 'string' || !SAFE_ID.test(id)) return fail(CODES.ENGINE_ABORT, 'HighLevel took the file and gave no id for the import. Nobody can say if codes were made.', 'Look at the list of the QR codes before you send the file again.');
  let s = {}; for (let i = 0; i < TIMES; i += 1) { const a = await gw.call('GET', `/qr-code/bulk-upload/jobs/${e(id)}?${Q}`); if (a.ok) s = inner(a.json); if (/^(COMPLETED|FAILED|CANCELLED)$/.test(String(s.status))) break; await wait(PAUSE); }
  const came = new Set(); for (let i = 0; i < 4 && came.size < names.length; i += 1) { if (i) await wait(PAUSE); for (const [k, n] of names.entries()) if (!came.has(k)) { const now = await many(n); if (now !== null && before[k] !== null && now - before[k] >= n.rows) came.add(k); } }
  const told = s.processedRecords, done = told === undefined || told === null || told === '' || Number.isNaN(Number(told)) ? null : Number(told), old = before.filter((x) => x > 0).length, said = { jobId: id, state: s.status ?? null, ...(done === null ? {} : { processedRows: done }), codesInTheList: came.size, ...(old ? { namesThatWereThereBefore: old } : {}) };
  const faults = [s.uploadErrors ?? []].flat().map((x) => (typeof x === 'string' ? x : JSON.stringify(x))), failed = Number(s.failedRecords) || 0;
  if (/^(FAILED|CANCELLED)$/.test(String(s.status)) || failed) return fail(CODES.ENGINE_ABORT, `HighLevel took the file, and the import did not end well: the state is ${s.status}, ${failed} of ${sent} rows failed${faults.length ? `. It says: ${faults.slice(0, 10).join(' | ')}` : ''}. (job ${id}, new codes stand in the list for ${came.size} of ${names.length} names)`, 'Do not send the whole file again. Read the list, and send only the rows that are missing.');
  if (s.status !== 'COMPLETED') return ok({ imported: null, finished: false, ...about, ...said, note: 'The import has started, and HighLevel has not said yet that it is through. Do not send the file again: read the list of the QR codes later.' });
  if (done === 0 && !came.size) return ok({ imported: false, finished: true, ...about, ...said, note: 'HighLevel says that it is through, and that it took no row. The list shows no new code. Look at the file before you send it again.' });
  const lacks = [...(faults.length ? [`it names faults: ${faults.slice(0, 10).join(' | ')}`] : []), ...(done !== null && done !== sent ? [`HighLevel speaks of ${done} rows, and the file has ${sent}`] : []), ...(came.size < names.length ? [`for ${names.length - came.size} of the rows the list does not show a new code with this name and this address`] : []), ...(want.size > names.length ? [`only the first ${names.length} of ${want.size} codes were looked for`] : [])];
  if (lacks.length) return ok({ imported: null, finished: false, ...about, ...said, note: `HighLevel says that it is through, but ${lacks.join('; ')}. Read the list of the QR codes before you send anything again.` });
  return ok({ imported: true, finished: true, ...about, ...said, note: 'HighLevel says that it is through, and the list of the QR codes shows a new code for each row of the file.' });
}

/** The reviews of a file: the place, the bytes, the start, and then the numbers that HighLevel gives. */
export async function bringReviews({ gw, loc, about, csv, rows, wait }) {
  const sentRows = rows.length - 1, R = '/reputation/reviews/manual/csv-upload', bytes = Buffer.from(csv, 'utf8');
  const first = await gw.call('POST', `${R}/initiate`, { fileName: 'reviews.csv', fileSize: bytes.length, mimeType: 'text/csv', locationId: loc, source: -1, encoding: 'utf-8' }); if (!first.ok) return fromHttp(first.status, first.json);
  const { uploadUrl, uploadSessionId: id } = inner(first.json); if (typeof uploadUrl !== 'string' || !SAFE_ID.test(String(id ?? ''))) return fail(CODES.ENGINE_ABORT, 'HighLevel gave no place for the file. No review was made.', 'Try again once. If it stays so, import the file in HighLevel.');
  const stop = () => gw.call('POST', `${R}/cancel`, { uploadSessionId: id, locationId: loc }).catch(() => null);
  let sent; try { sent = await gw.call('PUT', uploadUrl, bytes, { signedUpload: true, headers: { 'content-type': 'text/csv' } }); } catch { sent = { ok: false, status: 'no answer' }; }
  if (!sent.ok) { await stop(); return fail(CODES.ENGINE_ABORT, `The store of HighLevel did not take the file (HTTP ${sent.status}). No review was made.`, 'Send the file again later.'); }
  const go = await gw.call('POST', `${R}/complete`, { uploadSessionId: id, locationId: loc }); if (!go.ok) return fromHttp(go.status, go.json);
  let now = {};
  for (let i = 0; i < TIMES; i += 1) {
    const a = await gw.call('GET', `${R}/sessions/${e(id)}?locationId=${e(loc)}`); now = a.ok ? inner(a.json) : {}; const s = now.stats ?? {}, numbers = { rowsInHighLevel: s.totalRows ?? null, came: s.successfulRows ?? null, failed: s.failedRows ?? 0, skipped: s.skippedRows ?? 0 };
    if (/^(completed?|completed_with_errors|partial|partially_completed|failed|failure|error|cancell?ed)$/i.test(String(now.status ?? '').trim())) {
      const rowsThatFailed = numbers.failed > 0 ? await gw.call('GET', `${R}/sessions/${e(id)}/failed-records?locationId=${e(loc)}`).then((x) => { const l = [inner(x.json), inner(x.json).records, inner(x.json).failedRecords, x.json?.data].find(Array.isArray) ?? []; return l.slice(0, 5).map((o) => String(o.errorMessage ?? o.error ?? o.reason ?? 'no reason').slice(0, 200)); }, () => []) : [];
      if (/^completed?$/i.test(now.status) && numbers.came === null && !numbers.failed) return ok({ imported: null, finished: true, ...about, uploadId: id, ...numbers, note: 'HighLevel says that the import is through, and it does not say how many rows came in. Read the list of the reviews before you say that it worked. Do not send the file again.' });
      if (!/^completed?$/i.test(now.status) || numbers.failed > 0 || numbers.came !== sentRows) return fail(CODES.ENGINE_ABORT, `HighLevel took the file, and the import did not end well: the state is "${now.status}", ${numbers.came ?? 'no word about'} rows came in, ${numbers.failed} failed, ${numbers.skipped} were left out${rowsThatFailed.length ? `. It says: ${rowsThatFailed.join(' | ')}` : now.errorMessage ? `. It says: ${now.errorMessage}` : ''}. (upload ${id})`, 'Do not send the whole file again: rows that came in would come in twice. Read the list of the reviews, and send only the rows that are missing.');
      return ok({ imported: true, finished: true, ...about, uploadId: id, ...numbers, note: 'HighLevel says that the rows came in. Read the list of the reviews to see them.' });
    }
    await wait(PAUSE);
  }
  return ok({ imported: null, finished: false, ...about, uploadId: id, state: now.status ?? null, note: 'The import has started, and HighLevel has not said yet that it is through. Do not send the file again: read the list of the reviews later.' });
}
