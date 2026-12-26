import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { fileOf, makeMediaUploadTools } from '../core/media-upload.mjs';

// upload_media_file against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001', FILE = 'FAKEFILE001', PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('a picture')]);
const guard = async (go) => go(), tool = makeMediaUploadTools({ describe: (_, t) => t, schema: (x) => x, guard })[0];
const inDir = async (go) => { const dir = mkdtempSync(join(tmpdir(), 'ghl-upload-')); try { return await go(dir, (name, bytes = PNG) => { const p = join(dir, name); writeFileSync(p, bytes); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } };
const fake = (how = {}) => {
  const calls = [], file = { _id: FILE, altId: LOC, type: 'file', name: 'old.png', contentType: 'image/png', size: 3, url: 'https://storage.example.com/a.png', ...(how.there ?? {}) }; let sent = null;
  return { calls, call: async (method, path, body, options) => {
    calls.push({ method, path: path.split('?')[0], body, options }); const say = `${method} ${path}`; if (how.refuse?.test(say)) return { ok: false, status: 422, json: { message: 'no' } };
    if (method === 'PUT') { if (how.lost) throw new Error('fetch failed'); sent = body; return { ok: true, status: 200, json: null }; }
    if (path === '/medias/files/') { file.name = body.name; file.contentType = body.contentType; return { ok: true, status: 201, json: how.noPlace ? {} : { aknId: FILE, url: 'https://storage.googleapis.com/b/x?sig=1' } }; }
    if (path === `/medias/create-signed-url-for-replace?altId=${LOC}&altType=location`) return { ok: true, status: 201, json: { url: 'https://storage.googleapis.com/b/y?sig=1', tempPath: 'tmp/y' } };
    if (path === '/medias/files/verify' || path === `/medias/confirm-file-replace?altId=${LOC}&altType=location`) { if (!how.still) { file.size = sent.length; if (body.name) file.name = body.name; } return { ok: true, status: 201, json: { url: file.url, name: file.name } }; }
    return how.blind && sent ? { ok: true, status: 200, json: {} } : { ok: true, status: 200, json: { file: { ...file }, parentHierarchy: [] } };
  } };
};
const run = (args, gw = fake()) => tool.handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } }), steps = (gw) => gw.calls.map((c) => `${c.method} ${c.path.replace(/^https:.*/, 'the store')}`);

test('the tool stands in the list, and without confirm nothing leaves this computer', () => inDir(async (dir, put) => {
  assert.ok(TOOLS.some((t) => t.name === 'upload_media_file')); const gw = fake(), p = put('cup.png'), r = await run({ filePath: p, folderId: 'FAKEFOLDER1' }, gw);
  assert.deepEqual([r.data.preview, r.data.name, r.data.contentType, r.data.bytes, r.data.from, r.data.folder], [true, 'cup.png', 'image/png', PNG.length, p, 'FAKEFOLDER1']); assert.match(r.data.note, /everybody who has its address/); assert.equal(gw.calls.length, 0);
}));
test('a new file: the place, the bytes without a sign-in, the check, and a read of its own', () => inDir(async (dir, put) => {
  const gw = fake(), r = await run({ filePath: put('cup.png'), folderId: 'FAKEFOLDER1', confirm: true }, gw); assert.deepEqual([r.ok, r.data.uploaded, r.data.fileId, r.data.url], [true, true, FILE, 'https://storage.example.com/a.png']);
  assert.deepEqual(steps(gw), ['POST /medias/files/', 'PUT the store', 'POST /medias/files/verify', 'GET /medias/file/get-hierarchy']); assert.deepEqual(gw.calls[0].body, { name: 'cup.png', contentType: 'image/png', parentId: 'FAKEFOLDER1', altId: LOC, altType: 'location', size: PNG.length, mode: 'public' });
  assert.ok(PNG.equals(gw.calls[1].body)); assert.deepEqual(gw.calls[1].options, { signedUpload: true, headers: { 'content-type': 'image/png' } }); assert.deepEqual(gw.calls[2].body, { altId: LOC, altType: 'location', id: FILE, mode: 'public' });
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
  assert.equal((await go({ still: true })).code, 'VERIFY_FAILED'); assert.equal((await go({ blind: true })).code, 'VERIFY_UNCLEAR');
});
test('a file that should not leave this computer stays here', () => inDir(async (dir, put) => {
  mkdirSync(join(dir, '.ssh')); mkdirSync(join(dir, '.work')); const inHidden = join(dir, '.ssh', 'cup.png'); writeFileSync(join(dir, '.work', 'cup.png'), PNG); writeFileSync(join(dir, '.work', 'notes.md'), 'x'); assert.ok(!fileOf({ filePath: join(dir, '.work', 'cup.png') }).failure, 'a picture may stand in a hidden folder that holds no keys'); writeFileSync(inHidden, PNG); const link = join(dir, 'nice.png'); symlinkSync(inHidden, link); const asText = join(dir, 'notes.txt'); symlinkSync(put('cup.png'), asText);
  for (const [what, args] of Object.entries({
    'a folder for keys': { filePath: inHidden }, 'a text in a hidden folder': { filePath: join(dir, '.work', 'notes.md') }, 'a link into a hidden folder': { filePath: link }, 'a link to another kind': { filePath: asText }, 'a hidden file': { filePath: put('.env.png') }, 'a name that sounds like a secret': { filePath: put('my-passwords.csv', 'a,b') }, 'an unknown ending': { filePath: put('a.pem', 'x') }, 'no ending': { filePath: put('id', 'x') },
    'no picture inside': { filePath: put('no.png', 'hello') }, 'another ending in name': { filePath: put('b.png'), name: 'b.pdf' }, 'an empty file': { filePath: put('e.txt', '') }, 'bytes in a text file': { filePath: put('t.txt', Buffer.from([0xff, 0xfe, 0x00])) }, 'a short path': { filePath: 'cup.png' }, 'no such file': { filePath: join(dir, 'gone.png') }, 'a folder': { filePath: dir },
    'both': { filePath: put('c.png'), text: 'x' }, 'none of the two': {}, 'a text without a name': { text: 'x' }, 'a text as a picture': { text: 'x', name: 'x.png' }, 'a path as a name': { text: 'x', name: '../x.txt' }, 'a key in the text': { text: `aws_secret_access_key = "${'wJalrXUtnFEMI/K7MDENG/bPxRfiCY'}${'ABCDEFGHIJ'}"`, name: 'x.txt' },
  })) assert.ok(fileOf(args).failure, what);
  for (const args of [{ text: 'x', name: 'x.txt', folderId: '../a' }, { text: 'x', name: 'x.txt', replaceFileId: 'a/b' }, { text: 'x', name: 'x.txt', folderId: 'A', replaceFileId: 'B' }, { text: 'x', name: 'x.txt', locationId: 'a/b' }]) { const gw = fake(), r = await run({ ...args, confirm: true }, gw); assert.equal(r.ok, false, JSON.stringify(args)); assert.equal(gw.calls.length, 0); }
}));
