// Two more places of upload_file_to_place (read in the public code of the app on 2026-12-27):
//   form_picture:  POST /forms/image?locationId= or /surveys/image?locationId=  (form data: locationId, file, type, formId or surveyId; a quiz is stored as a form)
//                  answer: imageUrl. No read shows the picture before a form names it.
//   pdf_document:  POST /proposals/document, POST /proposals/{location}/upload-pdf?documentId=&order=1 (form data, part "file"), POST /proposals/process-pdf,
//                  GET /proposals/check-pdf-status/{job} until it is done, and the document itself is read after it
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { accountsOfRecord } from './foreign-accounts.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com', SERVICES = 'https://services.leadconnectorhq.com', SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, e = encodeURIComponent;
const inner = (j) => j?.data ?? j ?? {}, no = (why, next = 'Nothing was sent.') => fail(CODES.VALIDATION_FAILED, why, next);
const PARTS = { picture: 'builder', header: 'header', background: 'background' };
export const FORM_PARTS = Object.keys(PARTS);

/** The picture of a form, survey or quiz: it goes up, and the answer gives the address for the form. */
export async function formPicture(args, { loc, file, about, gw }) {
  const { formId, surveyId, formPart, confirm } = args, id = formId ?? surveyId;
  if ((formId === undefined) === (surveyId === undefined) || !SAFE_ID.test(String(id))) return no('form_picture needs formId (a form or a quiz) or surveyId, exactly one of them');
  if (!Object.hasOwn(PARTS, formPart ?? '')) return no(`form_picture needs formPart, the place in the form: ${FORM_PARTS.join(', ')}`);
  const kind = formId ? 'forms' : 'surveys', host = { base: BACKEND };
  const read = await gw.call('GET', `/${kind}/${e(id)}`, undefined, host); if (!read.ok) return fromHttp(read.status, read.json);
  const it = inner(read.json).form ?? inner(read.json).survey ?? inner(read.json); if (![it._id, it.id].includes(id) || it.deleted === true) return no(`HighLevel shows no ${formId ? 'form' : 'survey'} with this id, or it is deleted`);
  const owners = accountsOfRecord(inner(read.json).form ?? inner(read.json).survey ?? read.json); if (owners.length !== 1 || owners[0] !== loc) return no(`HighLevel does not say that this ${formId ? 'form' : 'survey'} belongs to the sub-account`);
  if (!confirm) return ok({ preview: true, ...about, formPart, note: 'Nothing was sent. With confirm:true the picture goes to the store of HighLevel, and everybody who has its address can open it. The form itself does not change. This tool did not look at what the file shows.' });
  const form = new FormData(); form.append('locationId', loc); form.append('file', new Blob([file.bytes], { type: file.contentType }), file.name); form.append('type', PARTS[formPart]); form.append(formId ? 'formId' : 'surveyId', id);
  const up = await gw.call('POST', `/${kind}/image?locationId=${e(loc)}`, form, host); if (!up.ok) return fromHttp(up.status, up.json);
  const url = inner(up.json).imageUrl; if (typeof url !== 'string' || !/^https:\/\//.test(url)) return fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the picture, and its answer names no address for it. The form was not changed.', 'Look at the picture in the builder of the form before you send it again.');
  return ok({ uploaded: true, ...about, formPart, imageUrl: url, urlForTheForm: `https://images.leadconnectorhq.com/image/f_webp/q_${formPart === 'picture' ? 85 : 100}/r_1000/u_${url}`, note: 'HighLevel took the picture. The form does not show it yet: the builder writes urlForTheForm into the form (the `url` of an image field, or the picture of its header or background). Save the form with it, and read the form after it.' });
}

/** A PDF becomes a new document: HighLevel makes one page of the document out of each page of the PDF. */
export async function pdfDocument(args, { loc, file, about, gw, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  const host = { base: SERVICES }, name = String(args.documentName ?? file.name.replace(/\.pdf$/i, '')).trim(); if (!name || name.length > 200) return no('documentName must have 1 to 200 letters');
  if (!args.confirm) return ok({ preview: true, ...about, documentName: name, note: 'Nothing was sent. With confirm:true a new document stands under Payments > Documents & Contracts as a draft, with the pages of the PDF. It goes to nobody. This tool did not look at what the file shows.' });
  const made = await gw.call('POST', '/proposals/document', { name, type: 'proposal', locale: 'en-US', locationId: loc }, host); if (!made.ok) return fromHttp(made.status, made.json);
  const doc = inner(made.json).document ?? inner(made.json), id = doc._id ?? doc.id; if (!SAFE_ID.test(String(id ?? ''))) return fail(CODES.VERIFY_UNCLEAR, 'HighLevel made a document, and its answer names no id for it. The PDF was not sent.', `Look for "${name}" in the list of documents.`);
  // From here on an empty draft stands in the account. Each answer says so.
  const half = (code, why) => ({ ...fail(code, `${why} The draft "${name}" (${id}) stands in the account, maybe without the pages: HighLevel can be slow.`, `Read the document first. The pages can still come. Only when they do not: delete the draft or use it, and send the PDF again.`), data: { documentId: id, documentName: name } });
  // What the draft holds before the PDF comes: a page that stands there already is no page of the PDF.
  const look = async () => { const a = await gw.call('GET', `/proposals/document/${e(id)}?locationId=${e(loc)}`, undefined, host); return a.ok ? inner(a.json).document ?? inner(a.json) : null; }, count = (d) => (Array.isArray(d?.pages) ? d.pages.length : 0);
  const before = await look(); if (!before) return half(CODES.VERIFY_UNCLEAR, 'Nobody can read the new draft, so the PDF was not sent.');
  const form = new FormData(); form.append('file', new Blob([file.bytes], { type: file.contentType }), file.name);
  const up = await gw.call('POST', `/proposals/${e(loc)}/upload-pdf?documentId=${e(id)}&order=1`, form, host), at = inner(up.json); if (!up.ok) return half(CODES.ENGINE_ABORT, `HighLevel did not take the PDF (HTTP ${up.status}).`);
  if (typeof at.url !== 'string' || typeof at.storagePath !== 'string') return half(CODES.ENGINE_ABORT, 'HighLevel took the PDF, and its answer names no place for it.');
  const begun = await gw.call('POST', '/proposals/process-pdf', { documentId: id, locationId: loc, files: [{ url: at.url, storagePath: at.storagePath, type: at.type, order: 1 }] }, host), job = inner(begun.json)._id; if (!begun.ok || !SAFE_ID.test(String(job ?? ''))) return half(CODES.ENGINE_ABORT, `HighLevel did not start to read the PDF (HTTP ${begun.status}).`);
  // Only a clear yes is a yes. A word that nobody here knows ("failed", "processing") goes on being asked, and ends as unclear.
  const done = (v) => v === true || /^(completed?|done|success)$/i.test(String(v ?? '')), broke = (x) => x?.error || /^(failed|error)$/i.test(String(x?.status ?? ''));
  let state; for (let i = 0; i < 20; i += 1) { await sleep(i ? 3000 : 1500); const a = await gw.call('GET', `/proposals/check-pdf-status/${e(job)}?locationId=${e(loc)}`, undefined, host); state = a.ok ? inner(a.json) : null; if (broke(state) || done(state?.status)) break; }
  if (broke(state)) return half(CODES.ENGINE_ABORT, 'HighLevel could not read the PDF.');
  if (!done(state?.status)) return half(CODES.VERIFY_UNCLEAR, 'HighLevel has not said within one minute that the PDF is done.');
  const told = Number.isInteger(state.meta?.pageCount) ? state.meta.pageCount : null, first = count(before), whole = (d) => count(d) >= (told ?? 1) && (count(d) > first || (told !== null && told > 0 && first <= 1 && count(d) === told && JSON.stringify(d.pages) !== JSON.stringify(before.pages)));
  let after; for (let i = 0; i < 4 && !whole(after); i += 1) { if (i) await sleep(3000); after = await look(); }
  if (!after) return half(CODES.VERIFY_UNCLEAR, 'HighLevel says that it read the PDF, and nobody can read the document now.');
  if (![after._id, after.id].includes(id) || after.locationId !== loc || after.name !== name || after.status !== 'draft') return { ...fail(CODES.VERIFY_UNCLEAR, `The read after it does not show this draft: ${![after._id, after.id].includes(id) ? 'another id' : after.locationId !== loc ? 'another sub-account' : after.name !== name ? 'another name' : `the state ${JSON.stringify(after.status ?? null)}`}.`, 'Read the document by its id before you go on.'), data: { documentId: id, documentName: name } };
  if (!whole(after)) return half(CODES.VERIFY_UNCLEAR, `HighLevel says that it read the PDF, and the document shows ${count(after)} pages${told === null ? '' : ` of ${told}`}, ${first} of them from before.`);
  return ok({ uploaded: true, ...about, documentId: id, documentName: name, pages: count(after), pagesOfThePdf: told, note: `The read after it shows ${count(after) === 1 ? 'one page' : `${count(after)} pages`} in the draft.${told === null ? ' HighLevel did not say how many pages the PDF has: compare it with the document.' : ''} Nobody got it. Fields for a signature do not stand in it yet.` });
}
