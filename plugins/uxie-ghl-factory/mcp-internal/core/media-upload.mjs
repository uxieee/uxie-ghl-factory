// Put a file of this computer, or a text, into the media library of a sub-account, or in the place of a file that stands there already. As the media window of HighLevel does it (media-center app, read on 2026-12-26):
//   new:      POST /medias/files/ {name, contentType, size, parentId, altId, altType, mode} → {aknId, url}   ·   PUT url (the bytes)   ·   POST /medias/files/verify {id, altId, altType, mode} → {url, name}
//   replace:  POST /medias/create-signed-url-for-replace {fileId, contentType, size} → {url, tempPath}   ·   PUT url   ·   POST /medias/confirm-file-replace {fileId, tempPath, name}
// The address of a public file is open for everybody. So the file is named, with its folder, size and kind, before anything leaves this computer, and a file that looks like a secret never leaves it.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, extname, isAbsolute, sep } from 'node:path';
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { findCodeSecret } from './code-secrets.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, e = encodeURIComponent;
export const MOST_BYTES = 50_000_000;
/** The kinds of the media window that this tool takes: ending → [type, how the first bytes look]. `true`: a text, which must be readable as UTF-8. */
export const FILE_KINDS = {
  png: ['image/png', /^89504e47/], jpg: ['image/jpeg', /^ffd8ff/], jpeg: ['image/jpeg', /^ffd8ff/], gif: ['image/gif', /^47494638/], webp: ['image/webp', /^52494646.{8}57454250/],
  pdf: ['application/pdf', /^25504446/], mp4: ['video/mp4', /^.{8}66747970/], mov: ['video/quicktime', /^.{8}(66747970|6d6f6f76|77696465)/], mp3: ['audio/mpeg', /^(494433|ff[ef])/], wav: ['audio/wav', /^52494646.{8}57415645/],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', /^504b/], xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', /^504b/], pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', /^504b/],
  txt: ['text/plain', true], csv: ['text/csv', true], md: ['text/markdown', true],
};
const SECRET_NAME = /(^|[._\s-])(env|secrets?|credentials?|passwords?|tokens?|id_rsa|id_ed25519|private[._\s-]?key)([._\s-]|$)/i;
const KEY_FOLDER = /^\.(ssh|aws|gnupg|ghl|config|kube|docker|npm|azure|gcloud|password-store|mozilla|conductor)$|^Keychains$/i, TEXT_END = /\.(txt|csv|md)$/i;
const bad = (why, next = 'Nothing was sent.') => ({ failure: fail(CODES.VALIDATION_FAILED, why, next) });

/** The bytes of the file, its name and its kind, or why it does not go out. */
export function fileOf({ filePath, text, name }) {
  if ((filePath === undefined) === (text === undefined)) return bad('pass filePath (a file on this computer) or text (what the file shall hold), one of the two');
  let bytes, called = name, from = null;
  if (filePath !== undefined) {
    if (!isAbsolute(filePath)) return bad('filePath must be an absolute path', 'Pass e.g. "/Users/you/Pictures/logo.png".');
    try {
      const real = realpathSync(filePath), s = statSync(real);
      if (!s.isFile()) return bad('filePath is no plain file');
      // The real place counts: a harmless name can be a link to a secret.
      const parts = [filePath, real].flatMap((p) => p.split(sep)), hidden = (p) => p.length > 1 && p.startsWith('.') && p !== '..';
      if ([basename(filePath), basename(real)].some(hidden) || parts.some((p) => KEY_FOLDER.test(p)) || (TEXT_END.test(real) && parts.some(hidden))) return bad('the file is hidden, or it stands in a folder for settings and keys, or it is a text in a hidden folder', 'Copy the file to a plain folder when it may be public.');
      if ([basename(filePath), basename(real)].some((n) => SECRET_NAME.test(n))) return bad('the name of the file sounds like a secret (keys, passwords, tokens)', 'Rename it when it may be public.');
      if (extname(filePath).toLowerCase() !== extname(real).toLowerCase()) return bad('filePath is a link to a file of another kind');
      if (s.size > MOST_BYTES) return bad(`the file has ${(s.size / 1e6).toFixed(1)} MB; this tool takes at most ${MOST_BYTES / 1e6} MB`, 'Load a larger file up in HighLevel: Media Storage, Upload.');
      bytes = readFileSync(real); called ??= basename(filePath); from = filePath;
    } catch (x) { return bad(`filePath could not be read: ${x.code ?? 'error'}`, 'Pass the path of a file on this computer.'); }
  } else { if (called === undefined) return bad('a text needs a name with its ending, for example "notes.md"'); bytes = Buffer.from(text, 'utf8'); }
  if (typeof called !== 'string' || !called.trim() || called.length > 200 || /[/\\\p{Cc}]/u.test(called)) return bad('name must be a plain file name of at most 200 letters');
  const end = extname(called).slice(1).toLowerCase(), kind = Object.hasOwn(FILE_KINDS, end) ? FILE_KINDS[end] : null;
  if (!kind) return bad(`the name ends with "${end.slice(0, 12)}"; this tool takes ${Object.keys(FILE_KINDS).join(', ')}`, 'Give the name with one of these endings, for example "logo.png".');
  if (from && extname(from).slice(1).toLowerCase() !== end && FILE_KINDS[extname(from).slice(1).toLowerCase()]?.[0] !== kind[0]) return bad('the ending of name is another one than that of the file');
  if (!bytes.length) return bad('the file is empty');
  if (kind[1] === true) {
    let said; try { said = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return bad(`the file is no text in UTF-8, and its name says ${end}`); }
    if (said.includes('\0')) return bad(`the file is no plain text, and its name says ${end}`);
    if (findCodeSecret(said)) return bad('the text holds something that looks like a key or a token, and a file of the media library is open for everybody who has its address', 'Take it out, and send the file again.');
  } else if (text !== undefined || !kind[1].test(bytes.subarray(0, 16).toString('hex'))) return bad(text !== undefined ? 'text makes only txt, csv and md files' : `the file does not begin like a ${end} file`);
  return { bytes, name: called, contentType: kind[0], from };
}

export function makeMediaUploadTools({ describe, schema, guard }) {
  const cap = (method, path) => ({ method, path, origin: BACKEND });
  return [{
    name: 'upload_media_file',
    description: describe('upload_media_file', 'Put a file into the media library of the sub-account: a file of this computer (filePath: png, jpg, gif, webp, pdf, mp4, mov, mp3, wav, docx, xlsx, pptx, txt, csv, md, up to 50 MB), or a text that you write (text with name, for txt, csv and md). folderId says the folder. With replaceFileId the file takes the place of one that stands there: its id stays, so pages that use it show the new one. The answer holds the address of the file, for a page, an email, a product or a field. The address is open for everybody who has it. Without confirm:true it says what would go out and sends nothing. For a file that has a web address already, the public command for media files (hosted) needs no copy on this computer.'),
    inputSchema: schema({ locationId: z.string(), filePath: z.string().optional(), text: z.string().optional(), name: z.string().optional(), folderId: z.string().optional(), replaceFileId: z.string().optional(), confirm: z.boolean().default(false) }),
    capabilities: [cap('POST', '/medias/files/'), cap('POST', '/medias/files/verify'), cap('POST', '/medias/create-signed-url-for-replace'), cap('POST', '/medias/confirm-file-replace'), cap('GET', '/medias/file/get-hierarchy')],
    handler: async (args, h) => guard(async () => {
      const loc = args.locationId, no = (why, next) => bad(why, next).failure;
      if (!SAFE_ID.test(String(loc ?? ''))) return no('locationId must be a plain id', 'Pass the sub-account id.');
      for (const k of ['folderId', 'replaceFileId']) if (args[k] !== undefined && !SAFE_ID.test(args[k])) return no(`${k} must be a plain id`, 'Take it from the list of the media library.');
      if (args.folderId !== undefined && args.replaceFileId !== undefined) return no('a file that takes the place of another one stays in its folder', 'Leave folderId out.');
      const f = fileOf(args); if (f.failure) return f.failure;
      const about = { name: f.name, contentType: f.contentType, bytes: f.bytes.length, ...(f.from ? { from: f.from } : {}), ...(args.replaceFileId ? { replaces: args.replaceFileId } : { folder: args.folderId ?? 'the top of the library' }) };
      if (!args.confirm) return ok({ preview: true, ...about, note: `Nothing was sent. With confirm:true the file goes to HighLevel, and everybody who has its address can open it.${args.replaceFileId ? ' The file that stands there now is gone then; HighLevel keeps no older one.' : ''}` });

      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), here = { altId: loc, altType: 'location' }, inner = (j) => j?.data ?? j ?? {}, whose = `?altId=${e(loc)}&altType=location`;      // the app names only the file in a change; the account stands in the address here, so that the request says whose file it is
      const look = async (id) => { const a = await gw.call('GET', `/medias/file/get-hierarchy?altId=${e(loc)}&altType=location&fileId=${e(id)}`); return a.ok ? { file: inner(a.json).file ?? null } : { failure: fromHttp(a.status, a.json) }; };
      let before = null;
      if (args.replaceFileId) {
        const now = await look(args.replaceFileId); if (now.failure) return now.failure; before = now.file;
        if (!before || String(before.altId) !== loc) return no('HighLevel does not show this file in the sub-account', 'Take the id from the list of the media library.');
        if (before.type !== 'file') return no('replaceFileId names a folder, not a file');
        if (typeof before.contentType === 'string' && before.contentType.toLowerCase() !== f.contentType) return no(`the file that stands there is ${before.contentType}, and the new one is ${f.contentType}`, 'Send a file of the same kind, or load it up as a new one.');
      }
      const asked = await gw.call('POST', args.replaceFileId ? `/medias/create-signed-url-for-replace${whose}` : '/medias/files/', args.replaceFileId ? { fileId: args.replaceFileId, contentType: f.contentType, size: f.bytes.length } : { name: f.name, contentType: f.contentType, parentId: args.folderId ?? '', ...here, size: f.bytes.length, mode: 'public' }); if (!asked.ok) return fromHttp(asked.status, asked.json);
      const { url, aknId, tempPath } = inner(asked.json), id = args.replaceFileId ?? aknId; if (typeof url !== 'string' || typeof id !== 'string' || !SAFE_ID.test(id) || (args.replaceFileId && typeof tempPath !== 'string')) return fail(CODES.ENGINE_ABORT, 'HighLevel gave no place for the file. Nothing was sent.', 'Try again once. If it stays so, load the file up in HighLevel.');
      const part = (what) => `${what} ${args.replaceFileId ? 'The file that stood there is still the old one.' : `An empty file may stand in the library now (${id}).`}`;
      let sent; try { sent = await gw.call('PUT', url, f.bytes, { signedUpload: true, headers: { 'content-type': f.contentType } }); } catch { return fail(CODES.ENGINE_ABORT, part('The file did not go through to the store of HighLevel.'), 'Look at the library before you send it again.'); }
      if (!sent.ok) return fail(CODES.ENGINE_ABORT, part(`The store of HighLevel did not take the file (HTTP ${sent.status}).`), 'Look at the library before you send it again.');
      const end = args.replaceFileId ? await gw.call('POST', `/medias/confirm-file-replace${whose}`, { fileId: id, tempPath, name: f.name }) : await gw.call('POST', '/medias/files/verify', { ...here, id, mode: 'public' }); if (!end.ok) return fromHttp(end.status, end.json);
      // A read of its own: the library shows the file with its name, its kind and its size.
      const now = await look(id), o = now.file; if (!o) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the file (${id}), and the read after it does not show it.`, 'Look at the library before you send it again.');
      const wrong = [['name', o.name, f.name], ['size', Number(o.size), f.bytes.length]].filter(([, got, want]) => got !== undefined && !Number.isNaN(got) && got !== want).map(([k, got, want]) => `${k} is ${got}, not ${want}`);
      if (wrong.length) return fail(CODES.VERIFY_FAILED, `HighLevel took the file (${id}), and the read after it shows another one: ${wrong.join('; ')}.`, 'Look at the file in the library.');
      return ok({ uploaded: true, ...about, fileId: id, url: o.url ?? inner(end.json).url ?? null, shown: { name: o.name, contentType: o.contentType ?? null, bytes: Number.isFinite(Number(o.size)) ? Number(o.size) : null }, note: args.replaceFileId ? 'The read after it shows the new file under the same id. A page can show the old one for some time, until its copy in between has ended.' : 'The read after it shows the file.' });
    }, args),
  }];
}
