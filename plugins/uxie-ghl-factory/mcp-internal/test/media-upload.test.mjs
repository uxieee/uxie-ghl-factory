import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { fileOf, makeMediaUploadTools } from '../core/media-upload.mjs';

// upload_media_file against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001', FILE = 'FAKEFILE001', SHELF = 'FAKEFOLDER1', PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a picture')]);
const guard = async (go) => go(), tool = makeMediaUploadTools({ describe: (_, t) => t, schema: (x) => x, guard })[0], toField = makeMediaUploadTools({ describe: (_, t) => t, schema: (x) => x, guard })[1];
const inDir = async (go) => { const dir = mkdtempSync(join(tmpdir(), 'ghl-upload-')); try { return await go(dir, (name, bytes = PNG) => { const p = join(dir, name); writeFileSync(p, bytes); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } };
const fake = (how = {}) => {
  const calls = [], file = { _id: FILE, altId: LOC, type: 'file', name: 'old.png', contentType: 'image/png', size: 3, url: 'https://storage.example.com/a.png', ...(how.there ?? {}) }; let sent = null;
  return { calls, call: async (method, path, body, options) => {
    calls.push({ method, path: path.split('?')[0], body, options }); const say = `${method} ${path}`; if (how.refuse?.test(say)) return { ok: false, status: 422, json: { message: 'no' } };
    if (method === 'PUT') { if (how.lost) throw new Error('fetch failed'); sent = body; return { ok: true, status: 200, json: null }; }
    if (path.endsWith(`fileId=${SHELF}`)) return { ok: true, status: 200, json: { file: { _id: SHELF, altId: LOC, type: 'folder', name: 'Shelf', ...(how.shelf ?? {}) }, parentHierarchy: [] } };
    if (path === '/medias/files/') { file.name = body.name; file.parentId = body.parentId; file.contentType = body.contentType; return { ok: true, status: 201, json: how.noPlace ? {} : { aknId: FILE, url: 'https://storage.googleapis.com/b/x?sig=1' } }; }
    if (path === `/medias/create-signed-url-for-replace?altId=${LOC}&altType=location`) return { ok: true, status: 201, json: { url: 'https://storage.googleapis.com/b/y?sig=1', tempPath: 'tmp/y' } };
    if (path === '/medias/files/verify' || path === `/medias/confirm-file-replace?altId=${LOC}&altType=location`) { if (!how.still) { file.size = sent.length; if (body.name) file.name = body.name; } return { ok: true, status: 201, json: { url: file.url, name: file.name } }; }
    return how.blind && sent ? { ok: true, status: 200, json: {} } : { ok: true, status: 200, json: { file: { ...file, ...(sent ? how.after ?? {} : {}) }, parentHierarchy: [] } };
  } };
};
const run = (args, gw = fake()) => tool.handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } }), steps = (gw) => gw.calls.map((c) => `${c.method} ${c.path.replace(/^https:.*/, 'the store')}`);

test('the tool stands in the list, and without confirm nothing leaves this computer', () => inDir(async (dir, put) => {
  assert.ok(TOOLS.some((t) => t.name === 'upload_media_file')); const gw = fake(), p = put('cup.png'), r = await run({ filePath: p, folderId: 'FAKEFOLDER1' }, gw);
  assert.deepEqual([r.data.preview, r.data.name, r.data.contentType, r.data.bytes, r.data.from, r.data.folder], [true, 'cup.png', 'image/png', PNG.length, p, 'FAKEFOLDER1']); assert.match(r.data.note, /everybody who has its address/); assert.match(r.data.note, /did not look at what the file shows/); assert.match((await run({ text: 'Hello', name: 'a.md' }, gw)).data.note, /looked for keys and passwords/); assert.equal(gw.calls.length, 0);
}));
test('a new file: the place, the bytes without a sign-in, the check, and a read of its own', () => inDir(async (dir, put) => {
  const gw = fake(), r = await run({ filePath: put('cup.png'), folderId: 'FAKEFOLDER1', confirm: true }, gw); assert.deepEqual([r.ok, r.data.uploaded, r.data.fileId, r.data.url], [true, true, FILE, 'https://storage.example.com/a.png']);
  assert.deepEqual(steps(gw), ['GET /medias/file/get-hierarchy', 'POST /medias/files/', 'PUT the store', 'POST /medias/files/verify', 'GET /medias/file/get-hierarchy']); assert.deepEqual(gw.calls[1].body, { name: 'cup.png', contentType: 'image/png', parentId: 'FAKEFOLDER1', altId: LOC, altType: 'location', size: PNG.length, mode: 'public' });
  assert.ok(PNG.equals(gw.calls[2].body)); assert.deepEqual(gw.calls[2].options, { signedUpload: true, headers: { 'content-type': 'image/png' } }); assert.deepEqual(gw.calls[3].body, { altId: LOC, altType: 'location', id: FILE, mode: 'public' });
}));
test('a text becomes a file, and a file takes the place of another one of the same kind', async () => {
  const gw = fake(), r = await run({ text: '# Hello', name: 'notes.md', confirm: true }, gw); assert.equal(r.data.contentType, 'text/markdown'); assert.equal(gw.calls[1].body.toString(), '# Hello');
  const again = fake({ there: { name: 'notes.md', contentType: 'text/markdown' } }), x = await run({ text: '# Bye now', name: 'notes.md', replaceFileId: FILE, confirm: true }, again); assert.equal(x.data.uploaded, true); assert.deepEqual(steps(again), ['GET /medias/file/get-hierarchy', 'POST /medias/create-signed-url-for-replace', 'PUT the store', 'POST /medias/confirm-file-replace', 'GET /medias/file/get-hierarchy']);
  assert.deepEqual(again.calls[1].body, { fileId: FILE, contentType: 'text/markdown', size: 9 }); assert.deepEqual(again.calls[3].body, { fileId: FILE, tempPath: 'tmp/y', name: 'notes.md' });
  for (const there of [{ contentType: 'image/png' }, { contentType: 'text/markdown', type: 'folder' }, { contentType: 'text/markdown', altId: 'SOMEBODY001' }]) { const w = fake({ there }), y = await run({ text: 'x', name: 'notes.md', replaceFileId: FILE, confirm: true }, w); assert.equal(y.ok, false, JSON.stringify(there)); assert.equal(w.calls.length, 1, 'only the look'); }
});
test('what does not go well is said: no place, a lost upload, a refusal, a read that shows the old file or nothing', async () => {
  const go = (how) => run({ text: 'a new text', name: 'a.txt', confirm: true }, fake(how));
  assert.match((await go({ noPlace: true })).detail, /no place/); assert.match((await go({ lost: true })).detail, /did not go through/); assert.equal((await go({ refuse: /^PUT/ })).ok, false); assert.equal((await go({ refuse: /verify/ })).ok, false);
  // The last read: another place, another account, or a size that it does not say.
  const shelf = (how) => run({ text: 'a new text', name: 'a.txt', folderId: SHELF, confirm: true }, fake(how)); assert.equal((await shelf({})).data.uploaded, true);
  for (const [after, code, why] of [[{ parentId: '' }, 'VERIFY_FAILED', /folder is the top of the library/], [{ parentId: 'FAKEFOLDER2' }, 'VERIFY_FAILED', /folder is/], [{ altId: 'SOMEBODY001' }, 'VERIFY_FAILED', /another sub-account/], [{ size: undefined }, 'VERIFY_UNCLEAR', /does not say its size/], [{ size: null }, 'VERIFY_UNCLEAR', /size/], [{ altId: undefined }, 'VERIFY_UNCLEAR', /sub-account/], [{ size: 'big' }, 'VERIFY_FAILED', /size/]]) { const r = await shelf({ after }); assert.deepEqual([r.ok, r.code], [false, code], JSON.stringify(after)); assert.match(r.detail, why); }
  for (const how of [{ shelf: { altId: 'SOMEBODY001' } }, { shelf: { type: 'file' } }, { refuse: /FAKEFOLDER1/ }]) { const gw = fake(how), r = await run({ text: 'x', name: 'a.txt', folderId: SHELF, confirm: true }, gw); assert.equal(r.ok, false, JSON.stringify(how)); assert.equal(gw.calls.length, 1, 'only the look at the folder'); }
  { const r = await run({ text: 'longer', name: 'notes.md', replaceFileId: FILE, confirm: true }, fake({ there: { name: 'notes.md', contentType: 'text/markdown' }, after: { size: undefined } })); assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.match(r.detail, /new file stands there/); }
  assert.equal((await go({ still: true })).code, 'VERIFY_FAILED'); assert.equal((await go({ blind: true })).code, 'VERIFY_UNCLEAR');
});
test('a file that should not leave this computer stays here', () => inDir(async (dir, put) => {
  mkdirSync(join(dir, '.ssh')); mkdirSync(join(dir, '.work')); const inHidden = join(dir, '.ssh', 'cup.png'); writeFileSync(join(dir, '.work', 'cup.png'), PNG); writeFileSync(join(dir, '.work', 'notes.md'), 'x'); assert.ok(!fileOf({ filePath: join(dir, '.work', 'cup.png') }).failure, 'a picture may stand in a hidden folder that holds no keys'); writeFileSync(inHidden, PNG); const link = join(dir, 'nice.png'); symlinkSync(inHidden, link); const asText = join(dir, 'notes.txt'); symlinkSync(put('cup.png'), asText);
  for (const [what, args] of Object.entries({
    'a folder for keys': { filePath: inHidden }, 'a text in a hidden folder': { filePath: join(dir, '.work', 'notes.md') }, 'a link into a hidden folder': { filePath: link }, 'a link to another kind': { filePath: asText }, 'a hidden file': { filePath: put('.env.png') }, 'a name that sounds like a secret': { filePath: put('my-passwords.csv', 'a,b') }, 'an unknown ending': { filePath: put('a.pem', 'x') }, 'no ending': { filePath: put('id', 'x') },
    'no picture inside': { filePath: put('no.png', 'hello') }, 'another ending in name': { filePath: put('b.png'), name: 'b.pdf' }, 'an empty file': { filePath: put('e.txt', '') }, 'bytes in a text file': { filePath: put('t.txt', Buffer.from([0xff, 0xfe, 0x00])) }, 'a short path': { filePath: 'cup.png' }, 'no such file': { filePath: join(dir, 'gone.png') }, 'a folder': { filePath: dir },
    'both': { filePath: put('c.png'), text: 'x' }, 'none of the two': {}, 'a text without a name': { text: 'x' }, 'a text as a picture': { text: 'x', name: 'x.png' }, 'a path as a name': { text: 'x', name: '../x.txt' }, 'a key in the text': { text: `aws_secret_access_key = "${'wJalrXUtnFEMI/K7MDENG/bPxRfiCY'}${'ABCDEFGHIJ'}"`, name: 'x.txt' },
  })) assert.ok(fileOf(args).failure, what);
  const says = (text, name = 'x.txt') => Boolean(fileOf({ text, name }).failure);
  for (const t of ['DB_PASSWORD=hunter2isweak', 'url,username,password\nshop.example,ana,blue-cup', 'machine shop.example login ana password bluecup', `AIza${'SyA1234567890abcdefghijklmnopqrstuv'}`, 'Password: blue cup', '"client_secret": "abcd1234"', '| Token | abcd1234 |', 'ab12-cd34\nef56-gh78\nij90-kl12\nmn34-op56', '123456\n234567\n345678\n456789', 'apple river stone cloud table green water light house paper chair bread', '1. a1b2c3d4\n2. e5f6g7h8\n3. i9j0k1l2\n4. m3n4o5p6', 'site;"Secret"\na;b']) assert.ok(says(t), t);
  for (const t of ['We open at nine. Call us at 555 0100.', '# Prices\n\n- Rye: 6\n- Oat: 7', 'Forgot your password? Ask us at the desk.', 'name,price,colour\ncup,5,blue\njug,9,green', 'Key facts: the mill is old.', 'You need a password to see the course.', 'password: {{custom_values.wifi}}', 'Monday 9-17\nTuesday 9-17\nWednesday 9-17\nThursday 9-17']) assert.ok(!says(t), t);
  for (const n of ['api-keys.csv', 'passwords2026.csv', '1PasswordExport.csv', 'bitwarden_export.csv', 'recovery-codes.txt', 'prodSecrets.txt', 'my.env.txt']) { assert.ok(fileOf({ filePath: put(n, 'a,b') }).failure, n); assert.ok(says('a,b', n), n); } for (const n of ['monkey.txt', 'environment.txt', 'secretary.txt', 'keyboard.csv', 'tokenism.md']) assert.ok(!fileOf({ filePath: put(n, 'a,b') }).failure, n);
  mkdirSync(join(dir, 'secrets')); writeFileSync(join(dir, 'secrets', 'cup.png'), PNG); assert.ok(fileOf({ filePath: join(dir, 'secrets', 'cup.png') }).failure, 'a folder called secrets');
  for (const args of [{ text: 'x', name: 'x.txt', folderId: '../a' }, { text: 'x', name: 'x.txt', replaceFileId: 'a/b' }, { text: 'x', name: 'x.txt', folderId: 'A', replaceFileId: 'B' }, { text: 'x', name: 'x.txt', locationId: 'a/b' }]) { const gw = fake(), r = await run({ ...args, confirm: true }, gw); assert.equal(r.ok, false, JSON.stringify(args)); assert.equal(gw.calls.length, 0); }
}));

// ── a file into a field of a contact, an opportunity or a record ──
const FIELD = 'FAKEFIELD01', WHO = 'FAKEPERSON1', KEY = 'custom_objects.pet', U = (n) => `https://storage.example.com/${n}.png`;
const crm = (how = {}) => {
  const calls = [], field = { id: FIELD, name: 'Papers', dataType: 'FILE_UPLOAD', model: 'contact', fieldKey: `${KEY}.papers`, maxFileLimit: 2, ...how.field }, kept = { contact: how.before ?? {}, opportunity: how.before ?? [], record: how.before ?? [] }, base = { id: WHO, locationId: LOC, ...how.it };
  const it = (kind) => (kind === 'record' ? { ...base, properties: { title: 'Rex', papers: kept.record } } : { ...base, customFields: [{ id: 'OTHERFIELD1', value: 'x' }, ...(Object.keys(kept[kind]).length ? [kind === 'contact' ? { id: FIELD, value: kept.contact } : { id: FIELD, fieldValueFiles: kept.opportunity }] : [])] });
  return { calls, kept, call: async (method, path, body) => {
    calls.push({ method, path, body }); if (how.refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } }; const j = (json) => ({ ok: true, status: 200, json }), kind = path.startsWith('/contacts') ? 'contact' : path.startsWith('/opportunities') ? 'opportunity' : 'record';
    if (path.includes('/customFields/upload')) return j(how.mute ? {} : { uploadedFiles: {}, meta: [{ url: U('new'), mimetype: 'image/png', fieldname: 'cup.png', size: 17 }] });
    if (path.startsWith('/documents/upload')) { const name = [...body.keys()].find((k) => k.startsWith(FIELD)); return j(how.mute ? {} : { customField: { [FIELD]: { id: FIELD, [name.slice(FIELD.length + 1)]: { url: U('new'), documentId: 'D1', meta: { originalname: 'cup.png', size: 17 } } } } }); }
    if (path.includes('/customFields/')) return j({ customField: field }); if (path.startsWith(`/objects/${KEY}?`)) return j({ object: {}, fields: [field] });
    if (method === 'PUT' && !how.still) { if (kind === 'record') kept.record = [...(how.wipes ? [] : kept.record), ...body.properties.papers.add]; else kept[kind] = how.wipes ? { x: { url: U('new'), meta: {} } } : body.customFields[0].field_value; }
    return j({ [kind]: it(kind) });
  } };
};
const attach = (args, gw = crm()) => toField.handler({ locationId: LOC, fieldId: FIELD, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } }), wrote = (gw) => gw.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path.split('?')[0]}`);
test('a file goes into a field of a contact, an opportunity and a record, beside the one that stands there', () => inDir(async (dir, put) => {
  assert.ok(TOOLS.some((t) => t.name === 'attach_file_to_field')); const filePath = put('cup.png');
  { const gw = crm({ before: { old: { url: U('old'), meta: { size: 1 } } } }), dry = await attach({ contactId: WHO, filePath }, gw); assert.deepEqual([dry.data.preview, dry.data.field, dry.data.target, dry.data.filesThereNow, wrote(gw).length], [true, 'Papers', `contact ${WHO}`, 1, 0]); const r = await attach({ contactId: WHO, filePath, confirm: true }, gw); assert.deepEqual([r.data.attached, r.data.filesThereNow, r.data.url], [true, 2, U('new')]);
    assert.deepEqual(wrote(gw), ['POST /documents/upload', `PUT /contacts/${WHO}`]); const up = gw.calls.find((c) => c.method === 'POST'); assert.match(up.path, new RegExp(`locationId=${LOC}&contactId=${WHO}&customFieldId=${FIELD}&folderKey=CUSTOM_FIELDS$`)); assert.deepEqual(JSON.parse(up.body.get('contact')), { id: WHO, data: { location_id: LOC } }); const part = [...up.body.entries()][0]; assert.match(part[0], new RegExp(`^${FIELD}_[0-9a-f-]{36}$`)); assert.ok(PNG.equals(Buffer.from(await part[1].arrayBuffer()))); assert.equal(part[1].type, 'image/png'); }
  { const gw = crm({ field: { model: 'opportunity' }, before: [{ url: U('old'), meta: {} }] }), r = await attach({ opportunityId: WHO, filePath, confirm: true }, gw); assert.deepEqual([r.data.attached, r.data.filesThereNow], [true, 2]); assert.deepEqual(wrote(gw), [`POST /locations/${LOC}/customFields/upload`, `PUT /opportunities/${WHO}`]); assert.deepEqual([gw.calls.find((c) => c.method === 'POST').body.get('id'), gw.calls.find((c) => c.method === 'POST').body.get('maxFiles')], [FIELD, '2']); assert.deepEqual(gw.kept.opportunity[1], { url: U('new'), meta: { mimetype: 'image/png', name: 'cup.png', size: 17 }, deleted: false }); }
  { const gw = crm(), r = await attach({ objectKey: KEY, recordId: WHO, filePath, confirm: true }, gw); assert.equal(r.data.attached, true); assert.deepEqual(gw.calls.at(-2).body, { properties: { papers: { add: [{ url: U('new') }] } } }); assert.deepEqual(wrote(gw), [`POST /locations/${LOC}/customFields/upload`, `PUT /objects/${KEY}/records/${WHO}`]); }
}));
test('a file into a field: what cannot be right sends nothing, and what the read does not show is no success', async () => {
  const say = { text: 'We open at nine.', name: 'a.txt', confirm: true }, all = { before: [{ url: U('a') }, { url: U('b') }] };
  for (const [what, args, how] of [['no target', {}], ['two targets', { contactId: WHO, opportunityId: WHO }], ['a record without a kind', { recordId: WHO }], ['a kind without a record', { objectKey: KEY, contactId: WHO }], ['a standard object', { objectKey: 'contact', recordId: WHO }], ['an id with a slash', { contactId: 'a/b' }], ['another kind of field', { contactId: WHO }, { field: { dataType: 'TEXT' } }], ['a field of deals', { contactId: WHO }, { field: { model: 'opportunity' } }], ['another field', { contactId: WHO }, { field: { id: 'OTHERFIELD1' } }], ['a person of another account', { contactId: WHO }, { it: { locationId: 'SOMEBODY001' } }], ['a person of nobody', { contactId: WHO }, { it: { locationId: undefined } }], ['a record of another account', { objectKey: KEY, recordId: WHO }, { it: { locationId: 'SOMEBODY001' } }], ['a full field', { opportunityId: WHO }, { ...all, field: { model: 'opportunity' } }], ['a full field for one', { contactId: WHO }, { before: { x: { url: U('a') } }, field: { isMultipleFile: false } }], ['a secret', { contactId: WHO, text: 'Password: bluecup' }]]) { const gw = crm(how), r = await attach({ ...say, ...args }, gw); assert.equal(r.ok, false, what); assert.equal(wrote(gw).length, 0, what); }
  for (const [what, how, code, writes] of [['no address', { mute: true }, 'VERIFY_UNCLEAR', 1], ['the save does nothing', { still: true }, 'VERIFY_FAILED', 2], ['the old one is gone', { wipes: true, before: { old: { url: U('old') } } }, 'VERIFY_FAILED', 2]]) { const gw = crm(how), r = await attach({ ...say, contactId: WHO }, gw); assert.deepEqual([r.ok, r.code, wrote(gw).length], [false, code, writes], what); }
  for (const refuse of [/^POST/, /^PUT/]) assert.equal((await attach({ ...say, contactId: WHO }, crm({ refuse }))).ok, false);
});
