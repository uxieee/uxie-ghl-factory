// The answer of raw_request: in the reply, or in a file with its outline in the reply (writeTo, bl-1256).
import { CODES, fail, scrubSecrets } from './errors.mjs';
import { exportFileFault, writeExportFile } from './export-file.mjs';
import { fingerprint } from './read-back.mjs';
import { hideTokens } from './sent-tokens.mjs';
import { redactUrlTokens } from './url-token-redact.mjs';

const MOST_KEYS = 20;
const kindOf = (v) => (v === null ? 'null' : Array.isArray(v) ? `list of ${v.length}` : typeof v);
/** What an answer holds, without its values: the kind of each key of the first level. */
export function outlineOf(json) {
  if (json === null || typeof json !== 'object' || Array.isArray(json)) return kindOf(json);
  const all = Object.entries(json);
  return { ...Object.fromEntries(all.slice(0, MOST_KEYS).map(([key, v]) => [key, kindOf(v)])), ...(all.length > MOST_KEYS ? { '…': `${all.length - MOST_KEYS} more` } : {}) };
}

/**
 * @param request {locationId, method, path, body}: a file of the same request may be written again
 * @returns {fault, of(response)}: fault is the failure to answer before the request is sent. of() never fails after a write: an answer that
 *   does not get into its file comes back in the reply, because the request is done.
 */
export function rawAnswer(writeTo, { locationId, method, path, body }) {
  if (writeTo === undefined) return { fault: undefined, of: ({ status, json }) => ({ status, json }) };
  const ids = { tool: 'raw_request', locationId, method, path, ...(body === undefined ? {} : { body: fingerprint(body) }) };
  return {
    fault: exportFileFault(writeTo, ids),
    of: ({ status, json }) => {
      let written;
      try { written = writeExportFile(writeTo, JSON.parse(hideTokens(JSON.stringify(redactUrlTokens(scrubSecrets({ status, json }))))), ids); }
      catch (e) { written = { failure: fail(CODES.VALIDATION_FAILED, `${e.code ?? e.message}`, '') }; }
      if (written.failure) return { status, json, fileNote: `The file was not written (${written.failure.detail}). The request itself is done: do not send it again for the file.` };
      return { status, ...written, outline: outlineOf(json) };
    },
  };
}
