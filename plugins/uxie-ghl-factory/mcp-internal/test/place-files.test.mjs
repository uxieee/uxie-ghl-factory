import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { makePlaceFileTools } from '../core/place-files.mjs';

// upload_file_to_place against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001', DISH = '0b6f1d1e-3c52-4a7b-9d8e-1f2a3b4c5d6e', tool = makePlaceFileTools({ describe: (_, t) => t, schema: (x) => x, guard: async (go) => go() })[0];
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]), TTF = Buffer.concat([Buffer.from('00010000', 'hex'), Buffer.alloc(40)]);
const inDir = async (go) => { const dir = mkdtempSync(join(tmpdir(), 'place-files-')); try { return await go((n, b) => { const p = join(dir, n); writeFileSync(p, b); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } };
const crm = ({ told, resigned = false, still = false, dish = {}, twice = false, refuse } = {}) => { const calls = [], fonts = [{ id: 'old', name: 'Old' }], item = { id: DISH, name: 'Rye', active: false, photoUrl: '', locationId: LOC, ...dish }; return { calls, call: async (method, path, body, o) => {
  assert.equal(o.base, `https://${path.startsWith('/brand') ? 'services' : 'backend'}.leadconnectorhq.com`); calls.push({ method, path, body }); if (refuse?.test(`${method} ${path}`)) return { ok: false, status: 422, json: { message: 'no' } };
  if (method === 'POST') { if (!still) { item.photoUrl = resigned ? `${item.photoUrl.split('?')[0]}?sig=2` : `https://store.test/${calls.length}.png`; fonts.push({ id: 'new', name: 'Bread Regular', family: 'Bread', format: 'ttf' }); if (twice) fonts.push({ id: 'new2' }); } return { ok: true, status: 201, json: told ? { data: { id: told } } : {} }; }
  return { ok: true, status: 200, json: path.includes('custom-fonts') ? { fonts: structuredClone(fonts) } : { item: { ...item } } }; } }; };
const run = (args, gw) => tool.handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return gw; } }), sent = (gw) => gw.calls.filter((c) => c.method !== 'GET');

test('the photo of a dish: a look first, then the file in the part "photo", and a read that shows a new address', () => inDir(async (put) => {
  assert.ok(TOOLS.some((t) => t.name === 'upload_file_to_place')); const filePath = put('cup.png', PNG), a = crm(), look = await run({ place: 'dish_photo', menuItemId: DISH, filePath }, a); assert.deepEqual([look.data.preview, look.data.dish, look.data.photoNow], [true, 'Rye', false]); assert.equal(sent(a).length, 0);
  const gw = crm(), r = await run({ place: 'dish_photo', menuItemId: DISH, filePath, confirm: true }, gw); assert.equal(r.data.uploaded, true); assert.match(r.data.photoUrl, /^https:\/\/store\.test/); const [p] = sent(gw); assert.equal(p.path, `/restaurants/menus/items/${DISH}/photo?locationId=${LOC}`); assert.deepEqual([[...p.body.keys()], p.body.get('photo').type, p.body.get('photo').size], [['photo'], 'image/png', PNG.length]);
  assert.equal((await run({ place: 'dish_photo', menuItemId: DISH, filePath, confirm: true }, crm({ still: true }))).ok, false, 'no new photo is no success');
  assert.equal((await run({ place: 'dish_photo', menuItemId: DISH, filePath, confirm: true }, crm({ resigned: true, dish: { photoUrl: 'https://store.test/a.png?sig=1' } }))).code, 'VERIFY_UNCLEAR', 'the old photo with a new signature is no new photo');
  for (const how of [{ dish: { id: 'another' } }, { dish: { locationId: 'FAKELOC0002' } }, { dish: { locationId: undefined } }, { refuse: /^GET/ }]) { const w = crm(how); assert.equal((await run({ place: 'dish_photo', menuItemId: DISH, filePath, confirm: true }, w)).ok, false); assert.equal(sent(w).length, 0, JSON.stringify(how)); }
}));
test('a font: only with the word that the user may use it, and one new font in the list', () => inDir(async (put) => {
  const filePath = put('bread.ttf', TTF), silent = crm(); assert.equal((await run({ place: 'brand_font', filePath, confirm: true }, silent)).ok, false); assert.equal(sent(silent).length, 0); assert.equal((await run({ place: 'brand_font', filePath }, silent)).data.preview, true);
  const gw = crm(), r = await run({ place: 'brand_font', filePath, fontRights: true, confirm: true }, gw); assert.deepEqual([r.data.uploaded, r.data.fontId, r.data.shown.family], [true, 'new', 'Bread']); const [p] = sent(gw); assert.equal(p.path, `/brand-boards/custom-fonts/${LOC}`); assert.deepEqual([[...p.body.keys()], p.body.get('file').type], [['file'], 'font/ttf']);
  assert.equal((await run({ place: 'brand_font', filePath, fontRights: true, confirm: true }, crm({ twice: true, told: 'new2' }))).data.fontId, 'new2', 'the answer names our font');
  for (const how of [{ still: true }, { twice: true }, { told: 'another' }]) assert.equal((await run({ place: 'brand_font', filePath, fontRights: true, confirm: true }, crm(how))).ok, false, JSON.stringify(how));
}));
test('a file of another kind, a target that does not belong, and a name that sounds like a secret stay here', () => inDir(async (put) => {
  const png = put('cup.png', PNG), ttf = put('bread.ttf', TTF), text = put('a.txt', Buffer.from('x')), fake = put('fake.ttf', PNG), key = put('api-key.png', PNG);
  for (const args of [{ place: 'dish_photo', menuItemId: DISH, filePath: ttf }, { place: 'dish_photo', menuItemId: DISH, filePath: text }, { place: 'dish_photo', filePath: png }, { place: 'dish_photo', menuItemId: '../x', filePath: png }, { place: 'dish_photo', menuItemId: DISH, filePath: key }, { place: 'dish_photo', menuItemId: DISH, filePath: png, fontRights: true }, { place: 'brand_font', filePath: png, fontRights: true }, { place: 'brand_font', filePath: fake, fontRights: true }, { place: 'brand_font', filePath: ttf, menuItemId: DISH, fontRights: true }]) { const gw = crm(); assert.equal((await run({ ...args, confirm: true }, gw)).ok, false, JSON.stringify(args)); assert.equal(gw.calls.length, 0, JSON.stringify(args)); }
}));
test('a picture for a comment of a blog: the look sends nothing, then the place, the bytes, and what the comment has to say', () => inDir(async (put) => {
  const filePath = put('cup.png', PNG), AT = 'https://store.storage.googleapis.com/a?sig=1', OPEN = 'https://files.test/a.png';
  const store = ({ answer = { uploadUrl: AT, contentType: 'image/png', url: OPEN }, status = 200, cut = false, shut = false } = {}) => { const calls = []; return { calls, call: async (method, path, body, o) => { calls.push({ method, path, body, o }); if (method === 'PUT') { if (cut) throw new Error('cut'); return { ok: status < 300, status, json: null }; } return shut ? { ok: false, status: 403, json: { message: 'no' } } : { ok: true, status: 201, json: answer }; } }; }, at = { place: 'blog_comment', filePath };
  const look = store(), l = await run(at, look); assert.equal(l.data.preview, true); assert.equal(look.calls.length, 0);
  const gw = store(), r = await run({ ...at, confirm: true }, gw); assert.deepEqual([r.data.uploaded, r.data.attachments], [true, [{ mediaType: 'IMAGE', url: OPEN }]]); assert.match(r.data.note, /No comment has it yet/); const [a, b] = gw.calls; assert.deepEqual([a.path, a.body, a.o.base], ['/blogs/comments/attachments', { locationId: LOC, contentType: 'image/png', size: PNG.length }, 'https://backend.leadconnectorhq.com']); assert.deepEqual([b.path, b.body.length, b.o.signedUpload, b.o.headers['content-type'], gw.calls.length], [AT, PNG.length, true, 'image/png', 2]);
  for (const answer of [{}, { uploadUrl: AT }, { url: OPEN }, { uploadUrl: AT, url: 'http://files.test/a' }, { uploadUrl: AT, url: OPEN, contentType: 'image/jpeg' }]) { const w = store({ answer }); assert.equal((await run({ ...at, confirm: true }, w)).ok, false, JSON.stringify(answer)); assert.equal(w.calls.length, 1); }
  for (const how of [{ status: 403 }, { cut: true }, { shut: true }]) assert.equal((await run({ ...at, confirm: true }, store(how))).ok, false, JSON.stringify(how));
  for (const more of [{ menuItemId: DISH }, { fontRights: true }, { filePath: put('bread.ttf', TTF) }]) { const w = store(); assert.equal((await run({ ...at, confirm: true, ...more }, w)).ok, false, JSON.stringify(more)); assert.equal(w.calls.length, 0); }
}));
