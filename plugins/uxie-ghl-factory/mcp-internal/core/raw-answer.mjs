// The answer of raw_request: in the reply, or in a file with its outline in the reply (writeTo, bl-1256).
import { CODES, fail, scrubSecrets, showEmailTalk } from './errors.mjs';
import { exportFileFault, writeExportFile } from './export-file.mjs';
import { basename, extname } from 'node:path';
import { fingerprint } from './read-back.mjs';
import { hideTokens } from './sent-tokens.mjs';
import { redactUrlTokens } from './url-token-redact.mjs';
import { writeNewFile } from './new-file.mjs';

const MOST_KEYS = 20;
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? `list of ${v.length}` : typeof v);
/** What an answer holds, without its values: the kind of each key of the first level. */
export function outlineOf(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return kindOf(json);
  const all = Object.entries(json);
  return { ...Object.fromEntries(all.slice(0, MOST_KEYS).map(([key, v]) => [key, kindOf(v)])), ...(all.length > MOST_KEYS ? { '…': `${all.length - MOST_KEYS} more` } : {}) };
}

// The content comes from outside and the path from the caller. So the name has to end as this kind of file ends: no script, no settings file and no name that begins with a dot can come out of it.
const PICTURE = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'heic', 'avif', 'ico'], SOUND = ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'webm'], FILM = ['mp4', 'mov', 'webm', 'm4v', 'mpeg'], ZIP = ['zip', 'gz'], OFFICE = ['docx', 'xlsx', 'pptx', 'doc', 'xls', 'ppt', 'odt', 'ods', 'csv'], FONT = ['ttf', 'otf', 'woff', 'woff2'];
const endingsOf = (type) => (type === 'application/pdf' ? ['pdf'] : type.startsWith('image/') ? PICTURE : type.startsWith('audio/') ? SOUND : type.startsWith('video/') ? FILM : type.startsWith('font/') ? FONT : /zip/.test(type) ? ZIP : /msword|vnd\./.test(type) ? OFFICE : ['pdf', ...PICTURE, ...SOUND, ...FILM, ...ZIP, ...OFFICE, ...FONT]);
const nameFault = (path, type) => { const name = basename(String(path)), end = extname(name).slice(1).toLowerCase(), good = endingsOf(type); return !name.startsWith('.') && good.includes(end) ? null : `the name of a file of the kind ${type} has to end in .${good.slice(0, 4).join(', .')}${good.length > 4 ? ' or the like' : ''}, and may not begin with a dot`; };

/** A PDF, a picture or a zip: the bytes go to a new file as they came, and never over a file that stands there. Without writeTo the reply says only what came. */
function fileAnswer({ status, file: { bytes, size, contentType } }, writeTo, method, unsure) {
  const file = { contentType, size: bytes?.length ?? size };
  if (!bytes) return { status, file, fileNote: 'The file is too large for this tool (more than 200 MB), so it was not loaded. The user can load it in the app.' };
  // The limit of the account reads the ids in an answer. Bytes name nobody, and an id in the address proves nothing about the other ids there: on a bound server somebody has to have looked.
  if (unsure && writeTo !== undefined) return { status, file, fileNote: 'The file was not written: this server is limited to its sub-accounts, and a file does not say whose it is. When you know from elsewhere that it is of this sub-account, send ownerUnknown:"checked" with it.' };
  if (writeTo === undefined) return { status, file, fileNote: `The answer is a file and no text, so it does not stand here. ${method === 'GET' ? `Send the same request with writeTo: an absolute path of a new file.${unsure ? ' This server is limited to its sub-accounts, and a file does not say whose it is: look first that it is of this one, and send ownerUnknown:"checked" too.' : ''}` : 'The request itself is done: do not send it again for the file.'}` };
  const wrong = nameFault(writeTo, contentType);
  let written; try { written = wrong ? { failure: { detail: wrong } } : writeNewFile(writeTo, bytes, { example: '/Users/you/project/report.pdf' }); } catch (e) { written = { failure: { detail: String(e.code ?? e.message) } }; }
  return written.failure ? { status, file, fileNote: `The file was not written (${written.failure.detail}). ${method === 'GET' ? 'Send it again with the path of a new file.' : 'The request itself is done: do not send it again for the file.'}` } : { status, ...written, contentType };
}

/** Text that came under the name of a file (a CSV): the limit of the account finds no ids in it, so on a bound server it is held back in the same way. */
const heldText = ({ status, textFile }, method) => ({ status, file: textFile, fileNote: `The text of this file stands nowhere here: this server is limited to its sub-accounts, and a file does not say whose it is. ${method === 'GET' ? 'Look first that it is of this sub-account, then send the same request with ownerUnknown:"checked".' : 'The request itself is done: do not send it again for the file.'}` });

/** The reply of raw_request with the name of an email talk in it, which its secrets-hiding would take away (bl-1726). Nothing else of the reply changes. */
export const withEmailTalk = (reply, json, path) => (reply.ok === true && reply.data?.json ? { ...reply, data: { ...reply.data, json: showEmailTalk(reply.data.json, json, path) } } : reply);

/**
 * @param request {locationId, method, path, body}: a file of the same request may be written again
 * @returns {fault, of(response)}: fault is the failure to answer before the request is sent. of() never fails after a write: an answer that
 *   does not get into its file comes back in the reply, because the request is done.
 */
export function rawAnswer(writeTo, { locationId, method, path, body }, { bound = false } = {}) {
  const unsure = bound;
  if (writeTo === undefined) return { fault: undefined, of: (r) => (r.textFile && bound ? heldText(r, method) : r.file ? fileAnswer(r, undefined, method, bound) : { status: r.status, json: r.json }) };
  const ids = { tool: 'raw_request', locationId, method, path, ...(body === undefined ? {} : { body: fingerprint(body) }) };
  return {
    fault: exportFileFault(writeTo, ids),
    of: ({ status, json, file, textFile }) => {
      if (textFile && bound) return heldText({ status, textFile }, method);
      if (file) return fileAnswer({ status, file }, writeTo, method, unsure);
      let written;
      try { written = writeExportFile(writeTo, JSON.parse(hideTokens(JSON.stringify(redactUrlTokens({ status, json: showEmailTalk(scrubSecrets(json), json, path) })))), ids); }
      catch (e) { written = { failure: fail(CODES.VALIDATION_FAILED, `${e.code ?? e.message}`, '') }; }
      if (written.failure) return { status, json, fileNote: `The file was not written (${written.failure.detail}). The request itself is done: do not send it again for the file.` };
      return { status, ...written, outline: outlineOf(json) };
    },
  };
}
