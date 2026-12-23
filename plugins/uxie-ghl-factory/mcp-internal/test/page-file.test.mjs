// bl-1090: a large page (1.0 to 1.5 MB). The page goes to a file on this computer and comes back from it, so no call holds it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AT, LOC, para, pageOf, savedPage } from './helpers/page-fake.mjs';
import { tempDir } from './_tmp.mjs';
import { makeGateway } from '../core/gateway.mjs';

const words = (n) => 'We use your data with care. '.repeat(n);
const KEY = ['s3cr3t', 'k'.repeat(18), '77'].join('');
const fileIn = (name = 'page.json') => join(tempDir('page-file-'), name);
const read = (p, more = {}) => p.run('get_funnel', { locationId: LOC, funnelId: 'F1', view: 'page', pageId: 'P1', ...more });
/** Read the page to a file, change it there, save it. */
const trip = async (p, change, more = {}) => {
  const path = fileIn(); const out = await read(p, { writeTo: path }); assert.equal(out.ok, true, JSON.stringify(out).slice(0, 500));
  const file = JSON.parse(readFileSync(path, 'utf8')); const next = change(file) ?? file; writeFileSync(path, JSON.stringify(next));
  return { path, out, result: await p.build({ stepName: 'Terms', contentPath: path, ...more }) };
};
const nodes = (page) => page.sections.flatMap((s) => s.elements);

test('bl-1090: a page of 1.5 MB goes to a file, changes there, and is saved; no call or answer holds more than 3,000 characters', async () => {
  const p = await savedPage(Array.from({ length: 40 }, (_, i) => para(`<p>Part ${i}. ${words(1300)}</p>`))); assert.ok(JSON.stringify(p.db.page).length > 1_500_000, String(JSON.stringify(p.db.page).length));
  const { path, out, result } = await trip(p, (file) => { const node = nodes(file.pageData).find((n) => n.extra.text?.value.startsWith('<p>Part 7.')); node.extra.text.value = node.extra.text.value.replace('Part 7.', 'Chapter 7.'); });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 800)); assert.equal(result.data.stored, true); assert.equal(p.saves().length, 1); assert.ok(p.find('Chapter 7.')); assert.ok(!p.find('Part 7.')); assert.equal(p.db.page.sections.length, 40);
  for (const answer of [out, result]) assert.ok(JSON.stringify(answer).length < 3000, `${JSON.stringify(answer).length} characters`);
  assert.deepEqual([result.data.ops[0].added, result.data.ops[0].removed, result.data.ops[0].changed], [0, 0, 1]); assert.equal(statSync(path).mode & 0o777, 0o600);
});

test('our gateway sends 1.5 MB in one request, whole', async () => {
  const sent = []; const tokenFile = fileIn('token.txt'); const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  writeFileSync(tokenFile, `Authorization: Bearer ${part({ alg: 'none' })}.${part({ exp: 4102444800, authClassId: 'U'.repeat(20) })}.sig`);
  const gw = makeGateway({ tokenFile, loc: LOC, throttleMs: 0, jitterMs: 0, sleepImpl: async () => {}, fetchImpl: async (_url, init) => { sent.push(init.body); return new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }); } });
  const body = { pageData: { text: 'x'.repeat(1_500_000) } }; const r = await gw.call('POST', '/funnels/builder/autosave/P1', body); assert.equal(r.ok, true); assert.equal(sent.length, 1); assert.equal(sent[0], JSON.stringify(body));
});

test('a secret that a read hides is the mark in the file, and the stored one goes back when the file is saved', async () => {
  const p = await savedPage([para('one', 'two')]); const node = p.find('one'); const text = `<p>Cookies: small files</p><a href="https://www.example.com/a?token=${KEY}&x=1">Go</a>`; node.extra.text.value = text; node.extra.apiKey = { value: KEY };
  const { path, result } = await trip(p, (file) => { assert.equal(JSON.stringify(file).includes(KEY), false); const n = nodes(file.pageData).find((x) => x.id === node.id); n.extra.text.value = n.extra.text.value.replace('>Go<', '>Open<'); });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 700)); assert.equal(p.node(node.id).extra.text.value, text.replace('>Go<', '>Open<')); assert.deepEqual(p.node(node.id).extra.apiKey, { value: KEY }); assert.equal(JSON.stringify(result).includes(KEY), false); assert.ok(path);
  for (const spoil of [(n) => { n.extra.text.value = n.extra.text.value.replaceAll('<redacted>', ''); n.extra.text.value += ' <redacted>'; }, (n) => { n.id = 'cparagraph-new'; }]) {
    const { result: no } = await trip(p, (file) => { spoil(nodes(file.pageData).find((x) => x.id === node.id)); }); assert.equal(no.ok, false); assert.match(no.detail, /hidden/); assert.equal(p.saves().length, 1);
  }
});

test('a hidden secret in a text that is JSON, and in an element that the file moves to another section, goes back too', async () => {
  const p = await savedPage([para('one'), para('two')]); const node = p.find('one'); const json = JSON.stringify({ token: KEY, size: 4 }); node.extra.text.value = `<a href="?token=${KEY}">Go</a>`; node.extra.setup = { value: json };
  const { result } = await trip(p, ({ pageData: { sections: [a, b] } }) => {
    const at = a.elements.findIndex((n) => n.id === node.id); const [moving] = a.elements.splice(at, 1); b.elements.push(moving);
    a.elements.find((n) => n.child?.includes(node.id)).child = []; b.elements.find((n) => n.meta === 'col').child.push(node.id);
  });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 700)); assert.ok(p.db.page.sections[1].elements.some((n) => n.id === node.id)); assert.equal(p.node(node.id).extra.setup.value, json); assert.equal(p.node(node.id).extra.text.value, `<a href="?token=${KEY}">Go</a>`);
});

test('the preview of a whole page with publish:true is short, and the save publishes the version of this save', async () => {
  const p = await savedPage(Array.from({ length: 6 }, (_, i) => para(`<p>Part ${i}. ${words(1300)}</p>`))); const change = (f) => { const n = nodes(f.pageData).find((x) => x.extra.text?.value.startsWith('<p>Part 3.')); n.extra.text.value = n.extra.text.value.replace('Part 3.', 'Chapter 3.'); };
  const { result: preview, path } = await trip(p, change, { publish: true, confirm: false }); assert.equal(preview.code, 'CONFIRM_REQUIRED'); assert.ok(JSON.stringify(preview).length < 3000, String(JSON.stringify(preview).length)); assert.equal(preview.data.preview.ops[0].changed, 1); assert.equal(p.saves().length, 0);
  const done = await p.build({ stepName: 'Terms', contentPath: path, publish: true }); assert.equal(done.ok, true, JSON.stringify(done).slice(0, 500)); assert.equal(done.data.published.verified, true);
});

test('somebody saved the page after it was read: refused, their work stays', async () => {
  const p = await savedPage([para('one', 'two')]);
  const { result } = await trip(p, (file) => { p.find('one').extra.text.value = 'a person was here'; nodes(file.pageData).find((n) => n.extra.text?.value === 'two').extra.text.value = 'TWO'; });
  assert.equal(result.code, 'PREVIEW_STALE', JSON.stringify(result).slice(0, 400)); assert.match(result.remediation, /view.*page.*writeTo/s); assert.equal(p.saves().length, 0);
});

test('page data without our head (a copy from another place): a preview first, then its token', async () => {
  const p = await savedPage([para('one', 'two')]); const path = fileIn(); const page = structuredClone(p.db.page); nodes(page).find((n) => n.extra.text?.value === 'two').extra.text.value = 'TWO'; writeFileSync(path, JSON.stringify(page));
  const straight = await p.build({ stepName: 'Terms', contentPath: path }); assert.equal(straight.ok, false); assert.match(straight.remediation, /previewToken/); assert.equal(p.saves().length, 0);
  const preview = await p.build({ stepName: 'Terms', contentPath: path, confirm: false }); assert.equal(preview.code, 'CONFIRM_REQUIRED', JSON.stringify(preview).slice(0, 400)); const { previewToken } = preview.data.preview; assert.ok(previewToken);
  assert.equal((await p.build({ stepName: 'Terms', contentPath: path, previewToken })).ok, true); assert.ok(p.find('TWO'));
  assert.equal((await p.build({ stepName: 'Terms', contentPath: path, previewToken })).code, 'PREVIEW_STALE');
});

test('what does not belong on this page, or would break it, is refused before the save, with the place', async () => {
  const cases = [
    [(f) => { f.pageId = 'P2'; }, /another page/], [(f) => { f.pageData.pageId = 'P2'; }, /another page/], [(f) => { f.pageData.sections = []; }, /no sections/], [(f) => { delete f.pageData.sections[0].elements; }, /elements/],
    [(f) => { nodes(f.pageData).at(-1).id = nodes(f.pageData)[0].id; }, /twice/], [(f) => { f.pageData.sections[0].metaData.child = ['ghost']; }, /ghost/], [(f) => { delete f.pageData.settings; }, /background/],
    [(f) => { nodes(f.pageData).find((n) => n.extra.text?.value === 'two').extra.text.value = `<script>const apiKey = "${KEY}"</script>`; }, /key|secret/i], [(f) => { f.pageData.trackingCode = { headerCode: `<script>const apiKey = "${KEY}"</script>`, footerCode: '' }; }, /headerCode/],
    [() => undefined, /nothing to save|same as/],
  ];
  for (const [spoil, text] of cases) {
    const p = await savedPage([para('one', 'two')]); const { result } = await trip(p, (file) => { spoil(file); });
    assert.equal(result.ok, false, String(spoil)); assert.match(JSON.stringify(result), text, String(spoil)); assert.equal(p.saves().length, 0, String(spoil)); assert.equal(JSON.stringify(result).includes(KEY), false);
  }
});

test('a fault that the page has already does not stop the save; a changed global section does', async () => {
  const p = await savedPage([para('one'), para('two')]); p.db.page.sections[0].isGlobal = true;
  const fine = await trip(p, (f) => { nodes(f.pageData).find((n) => n.extra.text?.value === 'two').extra.text.value = 'TWO'; }); assert.equal(fine.result.ok, true, JSON.stringify(fine.result).slice(0, 600));
  const no = await trip(p, (f) => { nodes(f.pageData).find((n) => n.extra.text?.value === 'one').extra.text.value = 'ONE'; }); assert.equal(no.result.ok, false); assert.match(no.result.detail, /global section/);
});

test('sections, popups, edits and the other arguments can stand in the file too: the same rules as inline', async () => {
  const p = pageOf(); const path = fileIn(); const put = (o) => writeFileSync(path, JSON.stringify(o));
  put({ sections: [para(words(2000))], typography: { headlineFont: 'Lora' } }); const built = await p.build({ contentPath: path }); assert.equal(built.ok, true, JSON.stringify(built).slice(0, 500)); assert.equal(p.db.page.sections.length, 1);
  put({ edits: [{ op: 'append-section', section: para('More') }] }); assert.equal((await p.build({ stepName: 'Terms', contentPath: path })).ok, true); assert.ok(p.find('More'));
  const saves = p.saves().length;
  for (const [content, more, text] of [[{ sections: [para('x')] }, { sections: [para('y')] }, /both/], [{ sectoins: [] }, {}, /sectoins/], [{ sections: [para('x')], confirm: true }, {}, /confirm/], [{ edits: [{ op: 'set', nodeId: 'a', extra: { apiKey: KEY } }] }, { stepName: 'Terms' }, /credential|key/i], [{ edits: [{ op: 'set', nodeId: 'a', extra: { text: { value: '<redacted>' } } }] }, { stepName: 'Terms' }, /mark/], [{ edits: [{ op: 'fly' }] }, { stepName: 'Terms' }, /op/]]) {
    put(content); const r = await p.build({ contentPath: path, ...more }); assert.equal(r.ok, false, JSON.stringify(content)); assert.match(JSON.stringify(r), text, JSON.stringify(content)); assert.equal(JSON.stringify(r).includes(KEY), false);
  }
  writeFileSync(path, 'not json'); assert.match((await p.build({ contentPath: path })).detail, /JSON/); assert.match((await p.build({ contentPath: 'page.json' })).detail, /absolute/); assert.match((await p.build({ contentPath: fileIn('none.json') })).detail, /read/);
  assert.equal(p.saves().length, saves);
});

test('not saved: the answer is not ok and names what is missing', async () => {
  const p = await savedPage([para('one', 'two')], { fault: ({ path, db }) => (path.startsWith('/funnels/builder/autosave/') && db.versions.length ? { ok: false, status: 503, json: {} } : null) });
  const { result } = await trip(p, (f) => { nodes(f.pageData).find((n) => n.extra.text?.value === 'two').extra.text.value = 'TWO'; }); assert.equal(result.code, 'VERIFY_FAILED', JSON.stringify(result).slice(0, 500)); assert.equal(result.data.answer, 'not-saved'); assert.equal(p.saves().length, 1);
});

// ── get_funnel view page: what stands on a page, without the page ──
test('view page lists the elements with the first words of their text; search finds the element by its text', async () => {
  const p = await savedPage([{ entranceAnimation: { name: 'fadeInUp' }, ...para('<h1>Terms &amp; more</h1>', `<p>${words(900)}<a href="https://www.example.com/terms-9538">Privacy</a></p>`) }, para('Last')]);
  const all = await read(p); assert.equal(all.ok, true, JSON.stringify(all).slice(0, 400)); assert.equal(all.data.total, 3); assert.equal(all.data.sections.length, 2); assert.equal(all.data.sections[0].animation, 'fadeInUp');
  const big = all.data.elements[1]; assert.equal(big.id, p.find('terms-9538').id); assert.equal(big.section, p.db.page.sections[0].id); assert.match(big.text, /^We use your data/); assert.ok(big.text.length < 90); assert.ok(big.chars > 25_000); assert.ok(JSON.stringify(all).length < 2500);
  const hit = await read(p, { search: 'TERMS-9538' }); assert.deepEqual(hit.data.elements.map((e) => e.id), [big.id]); assert.match(hit.data.elements[0].near, /terms-9538">Privacy/); assert.equal((await read(p, { search: 'nowhere' })).data.total, 0);
  const second = await read(p, { limit: 1, offset: 1 }); assert.deepEqual([second.data.elements.length, second.data.elements[0].id, second.data.nextOffset], [1, big.id, 2]);
});

test('view page never shows a hidden secret, says an empty page is empty, and needs a pageId', async () => {
  const p = await savedPage([para('one')]); p.find('one').extra.text.value = `token=${KEY} and more`;
  for (const more of [{}, { search: 'token' }, { search: 'and more' }, { search: KEY.slice(3, 12) }]) assert.equal(JSON.stringify(await read(p, more)).includes(KEY.slice(0, 9)), false);
  // The first words end inside a login: half of it is no longer known as one.
  p.db.page.sections[0].elements.find((n) => n.meta === 'paragraph').extra.text.value = `${'x '.repeat(33)}${['ey', 'J'.repeat(12), 'q'.repeat(30)].join('')}`; assert.doesNotMatch(JSON.stringify(await read(p)), /eyJJ/);
  const empty = await read(pageOf()); assert.equal(empty.ok, true); assert.equal(empty.data.total, 0); assert.match(empty.data.note, /empty/);
  assert.match((await read(p, { pageId: undefined })).detail, /pageId/); assert.match((await read(p, { writeTo: 'x.json' })).detail, /absolute/); assert.equal((await read(pageOf(), { writeTo: fileIn() })).ok, false);
  assert.match((await p.run('get_funnel', { locationId: LOC, funnelId: 'F1', view: 'summary', writeTo: fileIn() })).detail, /writeTo/); assert.ok(AT);
});
