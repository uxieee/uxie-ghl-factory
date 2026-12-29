// The answer of raw_request: in the reply, or in a file with its outline in the reply (writeTo, bl-1256).
import { CODES, fail, scrubSecrets } from './errors.mjs';
import { exportFileFault, writeExportFile } from './export-file.mjs';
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

/** A PDF, a picture or a zip: the bytes go to a new file as they came, and never over a file that stands there. Without writeTo the reply says only what came. */
function fileAnswer({ status, file: { bytes, contentType } }, writeTo, method, unsure) {
  const file = { contentType, size: bytes.length };
  // The limit of the account reads the ids in an answer. Bytes name nobody, so on a bound server the address has to name the sub-account.
  if (unsure) return { status, file, fileNote: 'The file was not written: this server is limited to its sub-accounts, and neither the path nor the file says whose file it is. When you know from elsewhere that it is of this sub-account, send ownerUnknown:"checked" with it.' };
  if (writeTo === undefined) return { status, file, fileNote: `The answer is a file and no text, so it does not stand here. ${method === 'GET' ? 'Send the same request with writeTo: an absolute path of a new file.' : 'The request itself is done: do not send it again for the file.'}` };
  let written; try { written = writeNewFile(writeTo, bytes, { example: '/Users/you/project/report.pdf' }); } catch (e) { written = { failure: { detail: String(e.code ?? e.message) } }; }
  return written.failure ? { status, file, fileNote: `The file was not written (${written.failure.detail}). ${method === 'GET' ? 'Send it again with the path of a new file.' : 'The request itself is done: do not send it again for the file.'}` } : { status, ...written, contentType };
}

/**
 * @param request {locationId, method, path, body}: a file of the same request may be written again
 * @returns {fault, of(response)}: fault is the failure to answer before the request is sent. of() never fails after a write: an answer that
 *   does not get into its file comes back in the reply, because the request is done.
 */
export function rawAnswer(writeTo, { locationId, method, path, body }, { bound = false } = {}) {
  const unsure = bound && !String(path).includes(locationId);
  if (writeTo === undefined) return { fault: undefined, of: (r) => (r.file ? fileAnswer(r, undefined, method, false) : { status: r.status, json: r.json }) };
  const ids = { tool: 'raw_request', locationId, method, path, ...(body === undefined ? {} : { body: fingerprint(body) }) };
  return {
    fault: exportFileFault(writeTo, ids),
    of: ({ status, json, file }) => {
      if (file) return fileAnswer({ status, file }, writeTo, method, unsure);
      let written;
      try { written = writeExportFile(writeTo, JSON.parse(hideTokens(JSON.stringify(redactUrlTokens(scrubSecrets({ status, json }))))), ids); }
      catch (e) { written = { failure: fail(CODES.VALIDATION_FAILED, `${e.code ?? e.message}`, '') }; }
      if (written.failure) return { status, json, fileNote: `The file was not written (${written.failure.detail}). The request itself is done: do not send it again for the file.` };
      return { status, ...written, outline: outlineOf(json) };
    },
  };
}
