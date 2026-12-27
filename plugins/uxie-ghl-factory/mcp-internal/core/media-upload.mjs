// Put a file of this computer, or a text, into the media library of a sub-account, or in the place of a file that stands there already. As the media window of HighLevel does it (media-center app, read on 2026-12-26):
//   new:      POST /medias/files/ {name, contentType, size, parentId, altId, altType, mode} → {aknId, url}   ·   PUT url (the bytes)   ·   POST /medias/files/verify {id, altId, altType, mode} → {url, name}
//   replace:  POST /medias/create-signed-url-for-replace {fileId, contentType, size} → {url, tempPath}   ·   PUT url   ·   POST /medias/confirm-file-replace {fileId, tempPath, name}
// The address of a public file is open for everybody. So the file is named, with its folder, size and kind, before anything leaves this computer, and a file that looks like a secret never leaves it.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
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
/** "Password" in other languages: one list for the names of files and for texts. */
const FOREIGN = 'contrase[nñ]as?|passwor[td]s?|passw(?:[oö]|oe)rter|kennw(?:or[td]|(?:[oö]|oe)rter)|mots?[ ._-]?de[ ._-]?passe|senhas?|wachtwoord(?:en)?';
/** One way of writing for each letter: a Mac takes "ñ" in a name apart (n and a tilde), and a text can hold letters of double width. */
const oneWay = (v) => String(v).normalize('NFKC');
/** A name that sounds like keys or passwords, of a file or of a folder: also in one word (passwords2026, prodSecrets), and the exports of the programs that keep passwords. */
const SECRET_NAME = new RegExp(`(?:^|[^a-zñ])(?:${FOREIGN})(?![a-zñ])|${/secrets?(?![a-z])|credentials?(?![a-z])|passw(or)?ds?|passphrase|(^|[^a-z])(env|pwd|tokens?|id_(rsa|ed25519|ecdsa|dsa))([^a-z]|$)|(api|private|access|service|ssh|signing|license|encryption)[._\s-]?keys?(?![a-z])|recovery[._\s-]?(codes?|keys?|phrase)|backup[._\s-]?codes?|seed[._\s-]?phrase|bitwarden|lastpass|dashlane|keepass|1p(ass|ux)|netrc|htpasswd/.source}`, 'i');
/** A line that gives a secret away: a word for it, then a value. A sentence about passwords has no value behind the word. */
const secretName = (name) => { const n = oneWay(name); return SECRET_NAME.test(n) || SECRET_NAME.test(parted(n)); };
const SECRET_WORD = `(?:[a-z0-9]+[_.-])*(?:pass(?:word|wd|phrase|code)?|${FOREIGN}|pwd|secret|token|api[_ -]?key|(?:private|access|auth|service|signing|encryption|client|license)[_ -]?(?:key|secret))s?(?:[_.-][a-z0-9]+)*`;
const SECRET_LINE = new RegExp(`(?:^|[\\s,;{(\\["'|])${SECRET_WORD}["']?\\s*(?:[:=]|=>|\\|)\\s*["']?(?!\\{\\{|<|\\*{3}|\\.{3})[^\\s"',;|]{4,}`, 'im'), NETRC = /^\s*machine\s+\S+[\s\S]{0,200}?\bpassword\s+\S+/im, GOOGLE_KEY = /(?<![\w-])AIza[\w-]{30,}/;
/** A table with a column of secrets, and at least one row. */
const COLUMN = new RegExp(`^${SECRET_WORD}$`, 'i'), parted = (v) => v.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/([A-Z])([A-Z][a-z])/g, '$1_$2');
/** The head of a table can stand under a title, so every line with a row after it is looked at. */
const secretColumn = (t) => t.split(/\r?\n/).filter((l) => l.trim()).slice(0, -1).some((l) => /[,;\t|]/.test(l) && l.split(/[,;\t|]/).some((c) => c.length <= 200 && COLUMN.test(c.trim().replace(/^["']|["']$/g, ''))));
/** The text as a person reads it: without the marks of Markdown, and with camelCase in its words. A secret in bold is a secret. */
const readable = (t) => { const bare = t.replace(/\*{1,3}(?=\S)|(?<=\S)\*{1,3}|`+|(?<![A-Za-z0-9])_{1,3}(?=\S)|(?<=\S)_{1,3}(?![A-Za-z0-9])|~~/g, ''); return [t, bare, parted(bare)]; };
/** Codes to get back into an account: four or more lines that are each one code, or a row of 12 to 24 small words and nothing else (a seed phrase). */
const backCodes = (t) => { const l = t.split(/\r?\n/).map((x) => x.trim().replace(/^\d{1,2}[.)]\s*/, '')).filter(Boolean); return l.filter((x) => /^(?=.*\d)[a-z0-9]{4,8}([ -][a-z0-9]{4,8}){1,7}$/i.test(x) || /^\d{6,10}$/.test(x) || /^(?=.*\d)(?=.*[a-z])[a-z0-9]{8,16}$/i.test(x)).length >= 4 || l.some((x) => { const w = x.split(/\s+/); return [12, 15, 18, 21, 24].includes(w.length) && w.every((y) => /^[a-z]{3,8}$/.test(y)); }); };
/** Other ways in which people write a secret down. A value that follows without ":" or "=" has to look like a password (a digit, or a sign that no word has), so that a sentence stays a sentence. */
const VALUE = `["'“]?(?=[^\\s"'”]*[\\d!@#$%^&*?~+=])(?!\\{\\{|https?:)[^\\s"'”]{4,}["'”]?`, SAID_SO = [
  new RegExp(`(?:^|[\\s,;({\\["'|])${SECRET_WORD}\\s*[-–—>]+\\s*${VALUE}`, 'im'),                                   // password - Hunter2!x
  new RegExp(`(?:^|\\s)${SECRET_WORD}\\s+["'“][^\\s"'”]{4,}["'”]`, 'im'),                                              // wifi password "Hunter2!x"
  new RegExp(`^[ \\t]*(?:[\\w-]+ ){0,2}${SECRET_WORD}[ \\t]*:?[ \\t]*\\r?\\n(?:[ \\t]*\\r?\\n)?[ \\t]*${VALUE}[ \\t]*$`, 'im'),   // Password, and the value on the next line
  /^[ \t]*[\w.@+-]{2,60}[ \t]*\/[ \t]*(?=\S*[a-z])(?=\S*\d)(?=\S*[!@#$%^&*?])\S{6,}[ \t]*$/im,                    // admin / Hunter2!x
  /\b(?:seed|recovery|mnemonic|secret|backup)[ _-]?(?:phrase|words?)\b\W+(?:\d{1,2}[.)]\s*)?[a-z]{3,8}(?:[\s,]+(?:\d{1,2}[.)]\s*)?[a-z]{3,8}){11,23}\b/i,      // my seed phrase: twelve words
  new RegExp(`(?:^|[\\s,;({])(?:pass(?:word|wd|phrase|code)|pwd|${FOREIGN})s?[ \\t]+(?:for|of|to|at|on)[ \\t]+(?:[\\w'-]{1,30}[ \\t]+){0,4}[\\w'-]{1,30}[ \\t]*[:=][ \\t]*(?!\\{\\{|<|\\*{3})[^\\s"',;|]{4,}[ \\t]*$`, 'im'),      // the password for the shop: letmein
  /\bPIN\b[ \t]*(?:is|[:=-])?[ \t]*\d{4}(?![\d-])/i,      // Bank PIN 4711. A PIN code of six digits is an address in India
  /\b(?:recovery|backup|reset|2fa|mfa)[ _-]?codes?\b[^\n]{0,30}(?:\r?\n|:|\s)\s*(?:[-*•\d.)]+\s+)?(?=[a-z0-9-]*\d)[a-z0-9]{4,8}(?:[ -]?[a-z0-9]{4,8}){0,4}\b/i,      // recovery codes, also only one or two
];
/** The number of a payment card: 13 to 19 digits that pass the check of the card companies, with a word of cards or the three digits of the back near it. */
const isCard = (d) => { let n = 0; [...d].reverse().forEach((c, i) => { let x = Number(c); if (i % 2) { x *= 2; if (x > 9) x -= 9; } n += x; }); return n % 10 === 0; };
/** The date and the three digits often stand right behind the number, so each group of digits can be its start, and each card company has its own first digits and length. */
const CARD = [/^4(?:\d{12}|\d{15}|\d{18})$/, /^(?:5[1-5]|2[2-7])\d{14}$/, /^3[47]\d{13}$/, /^3[068]\d{12}$/, /^(?:35|6\d)\d{14}$/, /^6\d{18}$/];
const cardStarts = (run) => [...run.matchAll(/(?<!\d)\d/g)].some(({ index }) => { const d = run.slice(index, index + 80).replace(/\D/g, '');      /* 19 digits with at most three signs between them */ return [13, 14, 15, 16, 19].some((n) => d.length >= n && CARD.some((c) => c.test(d.slice(0, n))) && isCard(d.slice(0, n))); });
const cardIn = (t) => /(?<![a-z])(?:cvv2?|cvc2?|cards?|visa|mastercard|amex|exp(?:iry|ires)?)(?![a-z])/i.test(t) && (t.match(/\d(?:[ \t.\/-]{0,3}\d){12,}/g) ?? []).some((run) => { const all = run.replace(/\D/g, ''); return (all.length <= 19 && isCard(all)) || cardStarts(run); });
const secretText = (t) => readable(oneWay(t)).some((x) => SAID_SO.some((p) => p.test(x)) || cardIn(x) || Boolean(findCodeSecret(x)) || GOOGLE_KEY.test(x) || SECRET_LINE.test(x) || secretColumn(x) || NETRC.test(x) || backCodes(x.replace(/^[ \t]*(?:[-+>*•][ \t]+)+/gm, '')));
const KEY_FOLDER = /^\.(ssh|aws|gnupg|ghl|config|kube|docker|npm|azure|gcloud|password-store|mozilla|conductor)$|^Keychains$/i, TEXT_END = /\.(txt|csv|md)$/i;
const bad = (why, next = 'Nothing was sent.') => ({ failure: fail(CODES.VALIDATION_FAILED, why, next) });

/** The bytes of the file, its name and its kind, or why it does not go out. */
export function fileOf({ filePath, text, name }, kinds = FILE_KINDS) {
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
      if (parts.some(secretName)) return bad('the name of the file, or of a folder that it stands in, sounds like a secret (keys, passwords, tokens)', 'Copy it to a plain name in a plain folder when it may be public.');
      if (extname(filePath).toLowerCase() !== extname(real).toLowerCase()) return bad('filePath is a link to a file of another kind');
      if (s.size > MOST_BYTES) return bad(`the file has ${(s.size / 1e6).toFixed(1)} MB; this tool takes at most ${MOST_BYTES / 1e6} MB`, 'Load a larger file up in HighLevel: Media Storage, Upload.');
      bytes = readFileSync(real); called ??= basename(filePath); from = filePath;
    } catch (x) { return bad(`filePath could not be read: ${x.code ?? 'error'}`, 'Pass the path of a file on this computer.'); }
  } else { if (called === undefined) return bad('a text needs a name with its ending, for example "notes.md"'); bytes = Buffer.from(text, 'utf8'); }
  if (typeof called !== 'string' || !called.trim() || called.length > 200 || /[/\\\p{Cc}]/u.test(called)) return bad('name must be a plain file name of at most 200 letters');
  const end = extname(called).slice(1).toLowerCase(), kind = Object.hasOwn(kinds, end) ? kinds[end] : null;
  if (!kind) return bad(`the name ends with "${end.slice(0, 12)}"; this ${kinds === FILE_KINDS ? 'tool' : 'place'} takes ${Object.keys(kinds).join(', ')}`, 'Give the name with one of these endings, for example "logo.png".');
  if (from && extname(from).slice(1).toLowerCase() !== end && kinds[extname(from).slice(1).toLowerCase()]?.[0] !== kind[0]) return bad('the ending of name is another one than that of the file');
  if (!bytes.length) return bad('the file is empty');
  if (kind[1] === true) {
    let said; try { said = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return bad(`the file is no text in UTF-8, and its name says ${end}`); }
    if (said.includes('\0')) return bad(`the file is no plain text, and its name says ${end}`);
    if (secretText(said)) return bad(`the text holds something that looks like a key, a password or a token, and ${kinds === FILE_KINDS ? 'a file of the media library is open for everybody who has its address' : 'others can read it there'}`, 'Take it out, and send the file again.');
  } else if (text !== undefined || !kind[1].test(bytes.subarray(0, 16).toString('hex'))) return bad(text !== undefined ? 'text makes only txt, csv and md files' : `the file does not begin like a ${end} file`);
  if (secretName(called)) return bad('name sounds like a secret (keys, passwords, tokens)', 'Give the file a plain name when it may be public.');
  return { bytes, name: called, contentType: kind[0], from, unread: kind[1] !== true };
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
      if (!args.confirm) return ok({ preview: true, ...about, note: `Nothing was sent. With confirm:true the file goes to HighLevel, and everybody who has its address can open it.${f.unread ? ' This tool did not look at what the file shows or says: make sure that it holds nothing private.' : ' This tool looked for keys and passwords in the text and found none; it cannot find each of them, and it cannot know what else is private.'}${args.replaceFileId ? ' The file that stands there now is gone then; HighLevel keeps no older one.' : ''}` });

      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), here = { altId: loc, altType: 'location' }, inner = (j) => j?.data ?? j ?? {}, whose = `?altId=${e(loc)}&altType=location`;      // the app names only the file in a change; the account stands in the address here, so that the request says whose file it is
      const look = async (id) => { const a = await gw.call('GET', `/medias/file/get-hierarchy?altId=${e(loc)}&altType=location&fileId=${e(id)}`); return a.ok ? { file: inner(a.json).file ?? null, above: inner(a.json).parentHierarchy } : { failure: fromHttp(a.status, a.json) }; };
      let before = null;
      if (args.replaceFileId) {
        const now = await look(args.replaceFileId); if (now.failure) return now.failure; before = now.file;
        if (!before || String(before.altId) !== loc) return no('HighLevel does not show this file in the sub-account', 'Take the id from the list of the media library.');
        if (before.type !== 'file') return no('replaceFileId names a folder, not a file');
        if (typeof before.contentType === 'string' && before.contentType.toLowerCase() !== f.contentType) return no(`the file that stands there is ${before.contentType}, and the new one is ${f.contentType}`, 'Send a file of the same kind, or load it up as a new one.');
      }
      let folder = null;
      if (args.folderId !== undefined) {
        const f_ = await look(args.folderId); if (f_.failure) return f_.failure; folder = f_.file;
        if (!folder || String(folder.altId) !== loc || folder.type !== 'folder') return no('HighLevel does not show this folder in the sub-account', 'Take the id from the list of the folders of the media library.');
      }
      const asked = await gw.call('POST', args.replaceFileId ? `/medias/create-signed-url-for-replace${whose}` : '/medias/files/', args.replaceFileId ? { fileId: args.replaceFileId, contentType: f.contentType, size: f.bytes.length } : { name: f.name, contentType: f.contentType, parentId: args.folderId ?? '', ...here, size: f.bytes.length, mode: 'public' }); if (!asked.ok) return fromHttp(asked.status, asked.json);
      const { url, aknId, tempPath } = inner(asked.json), id = args.replaceFileId ?? aknId; if (typeof url !== 'string' || typeof id !== 'string' || !SAFE_ID.test(id) || (args.replaceFileId && typeof tempPath !== 'string')) return fail(CODES.ENGINE_ABORT, 'HighLevel gave no place for the file. Nothing was sent.', 'Try again once. If it stays so, load the file up in HighLevel.');
      const part = (what) => `${what} ${args.replaceFileId ? 'The file that stood there is still the old one.' : `An empty file may stand in the library now (${id}).`}`;
      let sent; try { sent = await gw.call('PUT', url, f.bytes, { signedUpload: true, headers: { 'content-type': f.contentType } }); } catch { return fail(CODES.ENGINE_ABORT, part('The file did not go through to the store of HighLevel.'), 'Look at the library before you send it again.'); }
      if (!sent.ok) return fail(CODES.ENGINE_ABORT, part(`The store of HighLevel did not take the file (HTTP ${sent.status}).`), 'Look at the library before you send it again.');
      const end = args.replaceFileId ? await gw.call('POST', `/medias/confirm-file-replace${whose}`, { fileId: id, tempPath, name: f.name }) : await gw.call('POST', '/medias/files/verify', { ...here, id, mode: 'public' }); if (!end.ok) return fromHttp(end.status, end.json);
      // A read of its own: the library shows the file with its name, its kind and its size.
      const now = await look(id), o = now.file; if (!o) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the file (${id}), and the read after it does not show it.`, 'Look at the library before you send it again.');
      // What the read does not say is not proven. Of another account, in another folder, or of another size is wrong.
      const inFolder = args.folderId === undefined ? null : o.parentId || (Array.isArray(now.above) ? now.above.at(-1)?._id ?? now.above.at(-1)?.id ?? '' : undefined);
      const facts = [['sub-account', o.altId, loc], ['name', o.name, f.name], ['size', o.size === undefined || o.size === null ? undefined : Number(o.size), f.bytes.length], ...(args.folderId === undefined ? [] : [['folder', inFolder, args.folderId]])];
      const wrong = facts.filter(([, got, want]) => got !== undefined && got !== want).map(([k, got, want]) => (k === 'sub-account' ? 'it belongs to another sub-account' : `${k} is ${got === '' ? 'the top of the library' : got}, not ${want}`));
      if (wrong.length) return fail(CODES.VERIFY_FAILED, `HighLevel took the file (${id}), and the read after it shows another one: ${wrong.join('; ')}.`, 'Look at the file in the library.');
      const silent = facts.filter(([, got]) => got === undefined).map(([k]) => k); if (silent.length) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the file (${id}), and the read after it does not say its ${silent.join(' and ')}, so nobody can say that ${args.replaceFileId ? 'the new file stands there' : 'all of it arrived'}.`, 'Look at the file in the library before you send it again.');
      return ok({ uploaded: true, ...about, fileId: id, url: o.url ?? inner(end.json).url ?? null, shown: { name: o.name, contentType: o.contentType ?? null, bytes: Number.isFinite(Number(o.size)) ? Number(o.size) : null }, note: args.replaceFileId ? 'The read after it shows the new file under the same id. A page can show the old one for some time, until its copy in between has ended.' : 'The read after it shows the file.' });
    }, args),
  }, {
    name: 'attach_file_to_field',
    description: describe('attach_file_to_field', 'Put a file of this computer (or a text that you write) into a field of the kind "file upload" of one contact, one opportunity or one record of a custom object: a contract at a person, a photo at a pet. Name fieldId, and one target: contactId, opportunityId, or objectKey with recordId. The files that stand in the field stay, and the new one is added; when the field takes no more files, nothing is sent. The save counts as a change of the contact, the opportunity or the record, so a workflow that waits for such a change starts. The address of the file can be opened by everybody who has it. Without confirm:true it says what would go out and sends nothing. For the media library take upload_media_file.'),
    inputSchema: schema({ locationId: z.string(), fieldId: z.string(), contactId: z.string().optional(), opportunityId: z.string().optional(), objectKey: z.string().optional(), recordId: z.string().optional(), filePath: z.string().optional(), text: z.string().optional(), name: z.string().optional(), confirm: z.boolean().default(false) }),
    capabilities: [cap('GET', '/locations/{locationId}/customFields/{id}'), cap('GET', '/contacts/{id}'), cap('GET', '/opportunities/{id}'), cap('GET', '/objects/{key}'), cap('GET', '/objects/{key}/records/{id}'), cap('POST', '/documents/upload'), cap('POST', '/locations/{locationId}/customFields/upload'), cap('PUT', '/contacts/{id}'), cap('PUT', '/opportunities/{id}'), cap('PUT', '/objects/{key}/records/{id}')],
    handler: async (args, h) => guard(async () => {
      const loc = args.locationId, no = (why, next) => bad(why, next).failure, { fieldId, contactId, opportunityId, objectKey, recordId } = args, inner = (j) => j?.data ?? j ?? {};
      for (const k of ['locationId', 'fieldId', 'contactId', 'opportunityId', 'recordId']) if (args[k] !== undefined && !SAFE_ID.test(args[k])) return no(`${k} must be a plain id`);
      if (objectKey !== undefined && !/^custom_objects\.[a-z0-9_]{1,80}$/.test(objectKey)) return no('objectKey must be the key of a custom object, such as custom_objects.pet');
      if ([contactId, opportunityId, recordId].filter((x) => x !== undefined).length !== 1 || (recordId === undefined) !== (objectKey === undefined)) return no('name one target: contactId, opportunityId, or objectKey with recordId');
      const f = fileOf(args); if (f.failure) return f.failure;
      const T = contactId ? { word: 'contact', id: contactId, path: `/contacts/${contactId}`, box: 'contact' } : opportunityId ? { word: 'opportunity', id: opportunityId, path: `/opportunities/${opportunityId}`, box: 'opportunity' } : { word: 'record', id: recordId, path: `/objects/${objectKey}/records/${recordId}?locationId=${e(loc)}`, box: 'record' };
      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state });
      // The field first: a file in a field of another kind is lost, or it breaks the field.
      const fr = await gw.call('GET', recordId ? `/objects/${objectKey}?locationId=${e(loc)}&fetchProperties=true` : `/locations/${loc}/customFields/${fieldId}`); if (!fr.ok) return fromHttp(fr.status, fr.json);
      const field = recordId ? (inner(fr.json).fields ?? []).find((x) => (x.id ?? x._id) === fieldId) : inner(fr.json).customField ?? inner(fr.json); if (!field || (field.id ?? field._id) !== fieldId) return no('HighLevel does not show this field', 'Take the id from the list of the custom fields.');
      if (field.dataType !== 'FILE_UPLOAD') return no(`the field is of the kind ${String(field.dataType)}, not a file upload`); if (!recordId && field.model !== undefined && field.model !== T.word) return no(`the field belongs to ${String(field.model)}, not to ${T.word}`);
      const read = async () => { const a = await gw.call('GET', T.path); return a.ok ? { it: inner(a.json)[T.box] ?? inner(a.json) } : { failure: fromHttp(a.status, a.json) }; };
      const tail = String(field.fieldKey ?? '').split('.').at(-1);
      /** What stands in the field. HighLevel keeps the files of a contact as an object by id, and those of an opportunity or of a record as a list. */
      const filesIn = (it) => { const row = recordId ? it.properties?.[tail] : (it.customFields ?? []).find((x) => x.id === fieldId), v = recordId ? row : row?.fieldValueFiles ?? row?.value ?? row?.fieldValue ?? row?.field_value; return v ?? null; };
      /** Only a shape that this tool knows is saved again. In any other one the files that stand there would be lost with the save. */
      const empty = (v) => v === undefined || v === null || v === '' || (typeof v === 'object' && !Object.keys(v).length), file = (x) => x !== null && typeof x === 'object' && !Array.isArray(x) && typeof x.url === 'string' && x.url !== '';
      const strange = (it) => { const row = recordId ? null : (it.customFields ?? []).find((x) => x.id === fieldId), v = filesIn(it), KNOWN = ['fieldValueFiles', 'value', 'fieldValue', 'field_value'], held = row ? Object.keys(row).filter((k) => (/value|file/i.test(k) || (row[k] !== null && typeof row[k] === 'object') || /^https?:/i.test(String(row[k]))) && !empty(row[k])) : []; if (held.some((k) => !KNOWN.includes(k)) || held.length > 1) return true; return !empty(v) && !(typeof v === 'object' && Array.isArray(v) === !contactId && Object.values(v).every(file)); };
      const listOf = (v) => (v && typeof v === 'object' ? Object.values(v) : []).filter((x) => x && typeof x === 'object' && x.url && !x.deleted && !x.meta?.deleted);
      const now = await read(); if (now.failure) return now.failure; if (now.it.locationId !== loc) return no(`HighLevel does not say that this ${T.word} belongs to the sub-account`);
      if (strange(now.it)) return no(`the field of this ${T.word} holds something that this tool cannot read, and a save would lose it`, 'Add the file in HighLevel.');
      const before = filesIn(now.it), standing = listOf(before), most = field.isMultipleFile === false || field.isMultiFileAllowed === false ? 1 : Number(field.maxFileLimit ?? field.maxNumberOfFiles ?? 0) || null;
      if (most && standing.length >= most) return no(`the field holds ${standing.length} file${standing.length === 1 ? '' : 's'} already, and it takes ${most}`, 'Take a file out in HighLevel first, or raise the limit of the field.');
      const about = { name: f.name, contentType: f.contentType, bytes: f.bytes.length, ...(f.from ? { from: f.from } : {}), field: field.name ?? fieldId, target: `${T.word} ${T.id}`, filesThereNow: standing.length };
      if (!args.confirm) return ok({ preview: true, ...about, note: `Nothing was sent. With confirm:true the file goes to HighLevel, and everybody who has its address can open it. A workflow that waits for a change of this ${T.word} starts then.${f.unread ? ' This tool did not look at what the file shows or says: make sure that it holds nothing private.' : ' This tool looked for keys and passwords in the text and found none; it cannot find each of them, and it cannot know what else is private.'}` });

      const form = new FormData(), blob = new Blob([f.bytes], { type: f.contentType }), many = String(most ?? 1 + standing.length), key = randomUUID(); let up, value, urls;
      if (contactId) { form.append(`${fieldId}_${key}`, blob, f.name); form.append('contact', JSON.stringify({ id: contactId, data: { location_id: loc } })); up = await gw.call('POST', `/documents/upload?locationId=${e(loc)}&contactId=${contactId}&customFieldId=${fieldId}&folderKey=CUSTOM_FIELDS`, form); }
      else { form.append(f.name, blob, f.name); form.append('id', fieldId); form.append('maxFiles', many); up = await gw.call('POST', `/locations/${loc}/customFields/upload`, form); }
      if (!up.ok) return fromHttp(up.status, up.json);
      if (contactId) { const got = inner(up.json).customField?.[fieldId], old = before && !Array.isArray(before) ? before : {}, all = Object.entries(got && typeof got === 'object' ? got : {}).filter(([k, x]) => k !== 'id' && x && typeof x === 'object' && x.url), mine = all.filter(([k]) => k === key),
        // The answer to a second file names the first one too. The new one stands under the key that we gave it; else it is the one whose key did not stand there before.
        fresh = Object.fromEntries(mine.length ? mine : all.filter(([k]) => !Object.hasOwn(old, k))); urls = Object.values(fresh).map((x) => x.url); value = { ...old, ...fresh }; }
      else { const got = inner(up.json).meta, fresh = Array.isArray(got) ? got.filter((x) => x?.url) : []; urls = fresh.map((x) => x.url); value = recordId ? { add: urls.map((url) => ({ url })) } : [...(Array.isArray(before) ? before : []), ...fresh.map((x) => ({ url: x.url, meta: { mimetype: x.mimetype, name: x.fieldname ?? f.name, size: x.size }, deleted: false }))]; }
      if (urls.length !== 1) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the file, and its answer ${urls.length ? 'names more than one new file, so nobody can say which one is yours' : 'names no address for it'}. The field of the ${T.word} was not changed.`, 'Look at the field in HighLevel before you send the file again.');
      const put = await gw.call('PUT', T.path, recordId ? { properties: { [tail]: value } } : { customFields: [{ id: fieldId, field_value: value }] }); if (!put.ok) return fromHttp(put.status, put.json);
      const after = await read(); if (after.failure) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the file and the save, and the ${T.word} could not be read after it.`, 'Look at the field in HighLevel.');
      const there = listOf(filesIn(after.it)), plain = (u) => { const [at, q = ''] = String(u).split('?'), left = q.split('&').filter((x) => x && !/^(x-goog|x-amz|googleaccessid|expires|signature|token|key-pair)/i.test(x)); return left.length ? `${at}?${left.join('&')}` : at; };      // without the words of a signature, which are new in each read
      if (!there.some((x) => plain(x.url) === plain(urls[0]))) return fail(CODES.VERIFY_FAILED, `HighLevel took the file and the save, and the read after it does not show the file in the field.`, 'Look at the field in HighLevel before you send the file again.');
      const lost = standing.filter((x) => !there.some((y) => plain(y.url) === plain(x.url))).length; if (lost) return fail(CODES.VERIFY_FAILED, `The file stands in the field, but ${lost} file${lost === 1 ? '' : 's'} that stood there before cannot be seen any more.`, 'Look at the field in HighLevel.');
      return ok({ attached: true, ...about, filesThereNow: there.length, url: urls[0], note: `The read after it shows the file in the field of the ${T.word}.` });
    }, args),
  }];
}
