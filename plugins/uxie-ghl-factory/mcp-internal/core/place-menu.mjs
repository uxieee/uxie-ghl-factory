// The menu of a restaurant out of a file: one more place of upload_file_to_place (read in the public code of the app on 2026-12-30; a table ran live on the same day, a picture and a PDF did not):
//   POST /restaurants/menus/import/uploads {locationId, files: [{name, bytes, contentType}]}  → the job and one signed address for each file
//   PUT the bytes to that address, POST …/jobs/{id}/start {locationId}, GET …/jobs/{id} until HighLevel has read the file
// The menu itself does not change: the job is a draft until somebody commits it (POST …/jobs/{id}/commit with the draft). A file that does not arrive takes its job away again.
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { FILE_KINDS } from './media-upload.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com', SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, e = encodeURIComponent, AT = '/restaurants/menus/import', host = { base: BACKEND };
export const MENU_KINDS = Object.fromEntries(['pdf', 'jpg', 'jpeg', 'png', 'webp', 'csv', 'xlsx'].map((x) => [x, FILE_KINDS[x]]));
const inner = (j) => { const d = j?.data ?? j ?? {}; return d.import ?? d; };


export async function menuFile(args, { loc, file, about, gw, sleep = (ms) => new Promise((done) => setTimeout(done, ms)) }) {
  if (!args.confirm) return ok({ preview: true, ...about, note: 'Nothing was sent. With confirm:true HighLevel reads the file, by its AI when it is a picture or a PDF, and makes a DRAFT of a menu. Nothing stands in the menu before somebody adds the draft. What the reading costs is not known. This tool did not look at what the file shows.' });
  // The very first request can break off too, and then an import may have begun that nobody here can name.
  let asked; try { asked = await gw.call('POST', `${AT}/uploads`, { locationId: loc, files: [{ name: file.name, bytes: file.bytes.length, contentType: file.contentType }] }, host); } catch (error) { if (/^TOKEN_/.test(String(error?.code))) throw error; /* nothing left without a login */ asked = { ok: false, status: 'no answer' }; }
  if (!asked.ok && !(asked.status >= 400 && asked.status < 500)) return fail(CODES.VERIFY_UNCLEAR, `The request that begins an import broke off (${typeof asked.status === 'number' ? `HTTP ${asked.status}` : asked.status}). The file was not sent, and the menu did not change. HighLevel can have begun an import all the same.`, `Look at the open imports first: GET ${AT}/jobs?locationId=. Take a new one that stands there away with DELETE ${AT}/jobs/<its id>?locationId=, and only then try again.`);
  if (!asked.ok) return fromHttp(asked.status, asked.json);
  const job = inner(asked.json), id = job.jobId ?? job.id ?? job._id, to = Array.isArray(job.uploads) && job.uploads.length === 1 ? job.uploads[0].uploadUrl : null; if (!SAFE_ID.test(String(id ?? ''))) return fail(CODES.VERIFY_UNCLEAR, 'HighLevel began an import, and its answer names no id for it. The file was not sent.', `Look at the open imports first: GET ${AT}/jobs?locationId=.`);
  const path = `${AT}/jobs/${e(id)}`, half = async (why, begun = false) => { let gone = false;      // only a list without it proves that it is gone, whatever the delete answered
    try { await gw.call('DELETE', `${path}?locationId=${e(loc)}`, undefined, host); const l = await gw.call('GET', `${AT}/jobs?locationId=${e(loc)}&include=failed`, undefined, host), rows = l.ok ? [l.json, l.json?.data, l.json?.data?.imports, l.json?.imports].find(Array.isArray) : null; gone = Boolean(rows) && !rows.some((x) => [x?.id, x?._id, x?.jobId].includes(id) && x?.status !== 'discarded'); } catch { /* said below */ }
     return { ...fail(CODES.ENGINE_ABORT, `${why} The menu did not change. ${gone ? 'The begun import was taken away again.' : `The begun import ${id} may still stand among the drafts.`}`,
       begun ? `Do NOT send it again by yourself: HighLevel can have begun to read the file, and a reading can cost money. The import is ${id}. ${gone ? `Look at the open imports first: GET ${AT}/jobs?locationId=.` : `Read it with GET ${path}?locationId=, then take it away with DELETE on the same path.`}` : gone ? 'Try again once.' : `Take it away with DELETE ${path}?locationId= before you try again.`), data: { importId: id, importStands: !gone } }; };
  if (typeof to !== 'string') return half('HighLevel gave no place for the file, so it was not sent.');
  let sent; try { sent = await gw.call('PUT', to, file.bytes, { signedUpload: true, headers: { 'content-type': file.contentType } }); } catch { sent = { ok: false, status: 'no answer' }; } if (!sent.ok) return half(`The store of HighLevel did not take the file (${typeof sent.status === 'number' ? `HTTP ${sent.status}` : sent.status}).`);
  // A start or a read that breaks off (a timeout, a cut line, HTTP 5xx) says nothing about what HighLevel does with the file. So the import is named and taken away, and nobody sends the file twice.
  let begun; try { begun = await gw.call('POST', `${path}/start`, { locationId: loc }, host); } catch { begun = { ok: false, status: 'no answer' }; }
  const cut = (a) => !a.ok && !(a.status >= 400 && a.status < 500), said = (a) => (typeof a.status === 'number' ? `HTTP ${a.status}` : a.status);
  if (!begun.ok) return cut(begun) ? half(`The start of the reading broke off (${said(begun)}).`, true) : half(`HighLevel did not begin to read the file (${said(begun)}).`);
  // Only the words that the app knows are an end. Everything else goes on being asked, and ends as "still reading".
  let state = null, lost = 0; for (let i = 0; i < 20; i += 1) { await sleep(i ? 3000 : 1500); let a; try { a = await gw.call('GET', `${path}?locationId=${e(loc)}`, undefined, host); } catch { a = { ok: false, status: 'no answer' }; }
    lost = cut(a) ? lost + 1 : 0; if (lost === 3) return half(`HighLevel began to read the file, and three reads after it broke off (${said(a)}).`, true);
    state = a.ok ? inner(a.json).status ?? null : null; if (['ready', 'failed', 'discarded'].includes(state)) break; }
  const next = { read: `GET ${path}?locationId=`, add: `POST ${path}/commit {locationId, draft}`, away: `DELETE ${path}?locationId=` };
  if (state === 'failed' || state === 'discarded') return { ...fail(CODES.ENGINE_ABORT, `HighLevel took the file and could not make a menu of it (${state}). The menu did not change.`, 'Send a sharper picture, a PDF with text, or a csv. Read the import for its reason.'), data: { importId: id, next } };
  if (state !== 'ready') return ok({ uploaded: true, pending: true, ...about, importId: id, state, next, note: 'HighLevel took the file and was still reading it after one minute. Do NOT send it again. Read the import until it says ready or failed. The menu has not changed.' });
  return ok({ uploaded: true, ...about, importId: id, state, next, note: 'The read after it says that the draft of the menu is ready. NOTHING STANDS IN THE MENU YET: show the user the dishes and prices of the draft first (`next.read`), for a machine has read them. Then add it (`next.add`, with the draft of that read), or take it away (`next.away`). HighLevel keeps a draft for 14 days.' });
}
