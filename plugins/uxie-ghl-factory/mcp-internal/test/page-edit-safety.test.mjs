// What a check of bl-1087 and bl-1090 found (2026-12-23): replace-text changed what no visitor reads, and a page file could move a hidden
// secret, break the page, or go out with another content than was shown. Each test is one of these findings.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AT, LOC, para, savedPage } from './helpers/page-fake.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { registerTools } from '../core/tools.mjs';
import { nearOf, placesWithoutCase } from '../core/page-text.mjs';
import { judgePlace } from '../core/text-places.mjs';
import { tempDir } from './_tmp.mjs';

const key = (x) => ['s3cr3t', x.repeat(18), '77'].join(''); const [A, B, C] = ['a', 'b', 'c'].map(key);      // made at run time
const PIT = ['pit-', '1a2b3c4d-'.repeat(4), 'ab'].join('');
const fileIn = (name = 'page.json') => join(tempDir('page-safety-'), name);
const read = (p, more = {}) => p.run('get_funnel', { locationId: LOC, funnelId: 'F1', view: 'page', pageId: 'P1', ...more });
const nodes = (page) => page.sections.flatMap((s) => s.elements);
const trip = async (p, change, more = {}) => {
  const path = fileIn(); const out = await read(p, { writeTo: path }); assert.equal(out.ok, true, JSON.stringify(out).slice(0, 500));
  const file = JSON.parse(readFileSync(path, 'utf8')); const next = change(file) ?? file; writeFileSync(path, typeof next === 'string' ? next : JSON.stringify(next));
  return { path, result: await p.build({ stepName: 'Terms', contentPath: path, ...more }) };
};
const inFile = (f, id) => nodes(f.pageData).find((n) => n.id === id);
const withText = async (value, more) => { const p = await savedPage([para('one', 'two')], more); const node = p.find('one'); node.extra.text.value = value; return { p, id: node.id, text: () => p.node(node.id).extra.text.value }; };
const swap = (oldText, newText, more) => ({ op: 'replace-text', oldText, newText, ...more });
const errorOf = (r) => r.data?.report?.[0]?.error ?? '';
const refused = (p, r, text, why = '') => { assert.equal(r.ok, false, why || JSON.stringify(r).slice(0, 300)); assert.match(JSON.stringify(r), text, why); assert.equal(p.saves().length, 0, why); };

// ── replace-text: what a plain word changes ──
test('a search in any capitals keeps its place after a letter that is longer in small letters, and shows no part of a secret', () => {
  for (const n of [1, 12, 30]) {
    const text = `${'\u0130'.repeat(n)} Go here token=${A} x`; const [place] = placesWithoutCase(text, 'gO'); assert.equal(text.slice(place.from, place.to), 'Go'); assert.match(nearOf(text, place), /Go here token= <redacted>/);
  }
  const text = `${'\u0130'.repeat(40)}token=${A} and more`; for (const place of placesWithoutCase(text, 'AND')) assert.doesNotMatch(nearOf(text, place), /aaa|s3c/); assert.equal(placesWithoutCase(text, A.slice(3, 9)).length, 0);
  assert.equal(placesWithoutCase('a.b axb', 'A.B').length, 1, 'a dot is a dot');
});

test('a place inside an entity is refused, with the stored form to send', async () => {
  for (const [html, oldText, stored] of [['<p>Tom &amp; Jerry</p>', '&', '&amp;'], ['<p>Tom &amp; Jerry</p>', 'amp', '&amp;'], ['<p>It&#39;s here</p>', '39', '&#39;'], ['<p>Sign&nbsp;up</p>', 'nbsp', '&nbsp;'], ['<p>Tom &amp; Jerry</p>', '; Jerry', '&amp; Jerry']]) {
    const { p, text } = await withText(html); const r = await p.edit(swap(oldText, 'and')); refused(p, r, /only a part of a character/, oldText); assert.ok(errorOf(r).includes(stored), errorOf(r)); assert.equal(text(), html);
  }
  const { p, text } = await withText('<p>It&#39;s 39 days</p>'); assert.equal((await p.edit(swap('39', '40'))).ok, true); assert.equal(text(), '<p>It&#39;s 40 days</p>');
  const amp = await withText('<p>Tom &amp; Jerry</p>'); assert.equal((await amp.p.edit(swap('&amp;', 'and'))).ok, true); assert.equal(amp.text(), '<p>Tom and Jerry</p>');
});

const site = async () => {
  const p = await savedPage([{ columns: [{ widthPct: 100, elements: [
    { meta: 'paragraph', html: '<h1 class="team-title" style="color: blue">OUR TEAM</h1><p>See <a href="https://www.example.com/join-us">this page</a></p>' },
    { meta: 'button', html: 'Call us', extra: { action: { value: 'url' }, visitWebsite: { value: { url: 'https://www.example.com/start', newTab: false } }, saleAction: { value: 'go-to-next-funnel-step' } } }] }] }]);
  p.find('OUR TEAM').extra.customClass = { value: ['team-box'] }; p.db.page.trackingCode = { headerCode: '<script>window.shop = "old-value"; // our note</script>', footerCode: '' }; assert.equal((await p.edit({ op: 'page', customCss: '.a{color:red}' })).ok, true); p.calls.length = 0;
  return { p, text: p.find('OUR TEAM').id, button: p.find('Call us').id };
};
test('a plain word that stands in no visible text is refused: a class, an action, a link, a style, code; the place and the call are named', async () => {
  const { p, text, button } = await site(); const was = structuredClone(p.db.page);
  for (const [word, field, id] of [['team-box', /customClass/, text], ['funnel', /saleAction/, button], ['url', /action/, button], ['start', /visitWebsite/, button], ['join-us', /extra\.text/, text], ['blue', /extra\.text/, text], ['title', /extra\.text/, text], ['old-value', /headerCode/, null], ['our note', /headerCode/, null], ['red', /customCss/, null]]) {
    const r = await p.edit(swap(word, 'x')); refused(p, r, /no visible text/, word); assert.match(JSON.stringify(r.data.report[0].places), field, word); if (id) assert.ok(errorOf(r).includes(`nodeId: "${id}"`), errorOf(r));
  }
  assert.deepEqual(p.db.page, was);
});

test('which settings hold words for a visitor, and which only look so', () => {
  const at = (field, text = 'classic') => judgePlace({ field, text, from: 0, to: text.length }, text, 'x').isVisible;
  for (const field of ['extra.text', 'extra.faqList.2.heading', 'extra.step1.btnText', 'extra.customText.paymentSection.footerText', 'extra.pricingTableColumns.0.button.text', 'extra.customCode', 'extra.menuItems.1.title']) assert.equal(at(field), true, field);
  for (const field of ['extra.step2.stripeLayout', 'extra.step1.fieldOptions.city', 'extra.step1.btnIcon', 'extra.surveyId.text', 'extra.customClass.0', 'extra.saleAction', 'extra.imageProperties.altText', 'extra.variantsStyling.dropdownColors.text', 'extra.menuItems.1.goTo', 'extra.inlineTypographies.0', 'customCss']) assert.equal(at(field), false, field);
});

test('it is changed when oldText shows the address, the piece of a tag or of code, or when nodeId names the element', async () => {
  for (const [edit, field] of [[swap('https://www.example.com/start', 'https://www.example.com/new'), 'extra.visitWebsite.url'], [swap('<a href="https://www.example.com/join-us"', '<a href="https://www.example.com/new"'), 'extra.text'], [swap('https://www.example.com/join-us', 'https://www.example.com/new'), 'extra.text'],
    [swap('"old-value";', '"new";'), 'trackingCode.headerCode'], [swap('.a{color:red}', '.a{color:new}'), 'customCss'], [swap('style="color: blue"', 'style="color: new"'), 'extra.text']]) {
    const { p } = await site(); const r = await p.edit(edit); assert.equal(r.ok, true, `${edit.oldText}: ${JSON.stringify(r).slice(0, 500)}`); assert.equal(r.data.ops[0].field, field); assert.match(JSON.stringify(p.db.page), /new/);
  }
  const { p, text, button } = await site(); assert.equal((await p.edit(swap('team-box', 'crew-box', { nodeId: text }))).ok, true); assert.deepEqual(p.node(text).extra.customClass.value, ['crew-box']);
  assert.equal((await p.edit(swap('join-us', 'new', { nodeId: text }))).ok, true); assert.equal((await p.edit(swap('start', 'new', { nodeId: button }))).ok, true); assert.equal(p.node(button).extra.visitWebsite.value.url, 'https://www.example.com/new');
  // Part of an address is not the whole address; a section does not name the element.
  for (const edit of [swap('https://www.example.com/ne', 'https://x.example/ne'), swap('crew-box', 'x', { nodeId: p.db.page.sections[0].id }), swap('<h1 class="team-title"', '<h1 class="crew-title"')]) { const saves = p.saves().length; const r = await p.edit(edit); assert.equal(r.ok, false, edit.oldText); assert.equal(p.saves().length, saves); }
});

test('a word in a visible text and in a class: the visible one changes, and the answer names the other', async () => {
  const p = await savedPage([{ columns: [{ widthPct: 100, elements: [{ meta: 'paragraph', html: '<p>Our team</p>' }] }] }]); const { id } = p.find('Our team'); p.node(id).extra.customClass = { value: ['team-box'] };
  const r = await p.edit(swap('team', 'crew')); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.match(p.node(id).extra.text.value, /Our crew/); assert.deepEqual(p.node(id).extra.customClass.value, ['team-box']); assert.deepEqual(r.data.ops[0].alsoIn, ['extra.customClass.0']);
});

test('a change that leaves a tag without its end is refused; a cut through a tag that keeps it whole is not', async () => {
  const { p, text } = await withText('<p>Go <em>now</em> <a href="/a">Shop</a></p>'); refused(p, await p.edit(swap('em>now', 'x')), /no end/);
  assert.equal((await p.edit(swap('/a">Shop', '/b">Store'))).ok, true); assert.equal(text(), '<p>Go <em>now</em> <a href="/b">Store</a></p>');
});

test('two replace-texts that only together make a key, or a mark: refused', async () => {
  const { p } = await withText('<p>Go</p><script>const apiKey = "short"</script>'); const node = p.find('short').id;
  refused(p, await p.edit([swap('"short"', `"${A.slice(0, 9)}#"`, { nodeId: node }), swap('#', A.slice(9), { nodeId: node })]), /key/);
  refused(p, await p.edit([swap('>Go<', '>reda#<'), swap('reda#', '<redacted>'.slice(1, -1), { nodeId: node }), swap('>redacted<', '&lt;redacted&gt;', { nodeId: node })]), /mark|hidden/);
  // The same words beside a key that stands there already are no reason to refuse.
  const old = await withText(`<p>Alpha</p><script>const k = "${PIT}"</script>`); assert.equal((await old.p.edit(swap('Alpha', 'Omega'))).ok, true); assert.ok(old.text().includes(PIT));
});

// ── the mark of a hidden secret ──
const two = `<a href="/x?token=${A}&n=1">One</a><a href="/y?token=${B}&n=2">Two</a>`;
test('page file: a mark goes back only where it is certain which one it is', async () => {
  const cases = {
    'two links change places': (t) => { const [a, b] = t.split('</a>'); return `${b}</a>${a}</a>`; },
    'one link goes, a new one comes': (t) => `${t.split('</a>')[1]}</a><a href="/z?token= <redacted>&n=3">Three</a>`,
    'the first secret under the second address': (t) => `${t.split('</a>')[0].replace('/x', '/y').replace('n=1', 'n=2')}</a>`,
    'the mark goes, its name stays': (t) => t.replace(' <redacted>', ''),
    'a word in place of the mark': (t) => t.replace(' <redacted>', 'none'),
  };
  for (const [why, change] of Object.entries(cases)) { const { p, id, text } = await withText(two); const { result } = await trip(p, (f) => { inFile(f, id).extra.text.value = change(inFile(f, id).extra.text.value); }); if (why.startsWith('the first secret')) { if (result.ok) assert.doesNotMatch(text(), new RegExp(`/y[^"]*${A}`)); continue; } refused(p, result, /hidden|credential/, why); assert.equal(text(), two); }
  const { p, id, text } = await withText(two); const { result } = await trip(p, (f) => { inFile(f, id).extra.text.value = `<p>New first line</p>${inFile(f, id).extra.text.value.replace('>Two<', '>Second<')}`; }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 500)); assert.equal(text(), `<p>New first line</p>${two.replace('>Two<', '>Second<')}`);
});

test('page file: texts of two elements change places, rows without an id change their order: the secret does not move', async () => {
  const p = await savedPage([para('one', 'two')]); const [a, b] = [p.find('one'), p.find('two')]; a.extra.text.value = `<a href="/x?token=${A}&v=1">Shop</a>`; b.extra.text.value = `<a href="/x?token=${B}&v=1">Blog</a>`;
  const { result } = await trip(p, (f) => { const [x, y] = [inFile(f, a.id), inFile(f, b.id)]; [x.extra.text.value, y.extra.text.value] = [y.extra.text.value, x.extra.text.value]; }); refused(p, result, /hidden/);
  const rows = [{ title: 'Alpha', apiKey: A, link: `/x?token=${A}&n=1` }, { title: 'Beta', apiKey: B, link: `/y?token=${B}&n=2` }, { title: 'Gamma', apiKey: C, link: `/z?token=${C}&n=3` }];
  const after = async (change) => { const q = await savedPage([para('one')]); const id = q.find('one').id; q.node(id).extra.rows = { value: structuredClone(rows) }; const { result: r } = await trip(q, (f) => { change(inFile(f, id).extra.rows.value); }); return { q, r, now: q.node(id).extra.rows.value }; };
  assert.deepEqual((await after((list) => { list.shift(); })).now, rows.slice(1)); assert.deepEqual((await after((list) => { list.reverse(); })).now, [...rows].reverse());
  const one = await after((list) => { list[1].title = 'Beta 2'; }); assert.equal(one.r.ok, true, JSON.stringify(one.r).slice(0, 400)); assert.deepEqual(one.now[1], { ...rows[1], title: 'Beta 2' });
  const twins = await savedPage([para('one')]); const twin = twins.find('one').id; twins.node(twin).extra.rows = { value: [{ title: 'Same', apiKey: A }, { title: 'Same', apiKey: B }] }; const { result: gone } = await trip(twins, (f) => { inFile(f, twin).extra.rows.value.shift(); }); refused(twins, gone, /hidden/, 'nobody can say which twin is left');
  const named = await savedPage([para('one')]); const n = named.find('one').id; named.node(n).extra.map = { value: { [`token=${A}`]: 1, b: 2 } }; const { result: kept } = await trip(named, (f) => { inFile(f, n).extra.map.value.b = 3; }); assert.equal(kept.ok, true, JSON.stringify(kept).slice(0, 400)); assert.deepEqual(named.node(n).extra.map.value, { [`token=${A}`]: 1, b: 3 }, 'a name can be hidden too');
  for (const change of [(list) => { list[1] = { title: 'New', apiKey: '<redacted>' }; }, (list) => { list.unshift({ title: 'New', apiKey: '<redacted>' }); }, (list) => { list.shift(); list.push({ title: 'New', apiKey: '<redacted>', link: '' }); }, (list) => { [list[0], list[1]] = [{ ...list[1], title: 'B' }, { ...list[0], title: 'A' }]; }]) { const { q, r } = await after(change); refused(q, r, /hidden/, String(change)); }
});

test('page file: another form of the mark is refused; one that stood in the text before is not', async () => {
  for (const form of ['&lt;redacted&gt;', '%3Credacted%3E', '<REDACTED>', '< redacted >', '&#60;redacted&#62;']) {
    const { p, id, text } = await withText(`<a href="/x?token=${A}&n=1">One</a> two`); const { result } = await trip(p, (f) => { const n = inFile(f, id); n.extra.text.value = n.extra.text.value.replace('<redacted>', form).replace('One', 'Uno'); }); refused(p, result, /mark|hidden|credential/, form); assert.ok(text().includes(A));
    const plain = await withText('<p>one</p>'); const { result: r } = await trip(plain.p, (f) => { inFile(f, plain.id).extra.text.value = `<p>one ${form}</p>`; }); refused(plain.p, r, /mark|hidden/, `new ${form}`);
    const there = await withText(`<p>We write ${form} for a secret</p>`); const { result: ok } = await trip(there.p, (f) => { const n = inFile(f, there.id); n.extra.text.value = n.extra.text.value.replace('We', 'They'); }); assert.equal(ok.ok, true, `${form}: ${JSON.stringify(ok).slice(0, 400)}`); assert.equal(there.text(), `<p>They write ${form} for a secret</p>`);
    const e = await there.p.edit(swap(`${form} for a secret`, `${form} for a hidden value`)); if (!/^</.test(form)) assert.equal(e.ok, true, `${form}: ${errorOf(e)}`);
  }
});

test('a label that a read hides together with its value goes back whole', async () => {
  const code = `<script>const token = "${A}"; const size = 4;</script>`; const { p, id, text } = await withText(code); const { result } = await trip(p, (f) => { const n = inFile(f, id); n.extra.text.value = n.extra.text.value.replace('size = 4', 'size = 5'); });
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 500)); assert.equal(text(), code.replace('size = 4', 'size = 5'));
});

test('one of two links with a hidden secret can be deleted: by replace-text and by file', async () => {
  const [first, second] = two.split(/(?<=<\/a>)/); const shown = (t) => t.replace(/token=[^&]*/g, 'token= <redacted>');
  for (const [gone, rest] of [[first, second], [second, first]]) {
    const a = await withText(two); const r = await a.p.edit(swap(shown(gone), '')); assert.equal(r.ok, true, errorOf(r)); assert.equal(a.text(), rest);
    const b = await withText(two); const { result } = await trip(b.p, (f) => { inFile(f, b.id).extra.text.value = shown(rest); }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400)); assert.equal(b.text(), rest);
  }
  const c = await withText(two); const both = await c.p.edit(swap(shown(two), shown(second))); assert.equal(both.ok, true, errorOf(both)); assert.equal(c.text(), second);
  const d = await withText(two); for (const [oldText, newText] of [[shown(two), shown(second + first)], ['token= <redacted>&n=1', 'token=&n=1'], [' <redacted>&n=1', '&n=1'], ['/x?token= <redacted>&n=1', '/x?token=none&n=1']]) refused(d.p, await d.p.edit(swap(oldText, newText)), /hidden|mark/, oldText);
  // Two rows that read the same: nobody can say which one is gone.
  const e = await withText(`<li>token=${A}</li><li>token=${B}</li>`); const { result } = await trip(e.p, (f) => { inFile(f, e.id).extra.text.value = '<li>token= <redacted></li>'; }); refused(e.p, result, /hidden/);
});

// ── what a page file may bring ──
test('page file: a new value under a name of a secret, a new secret-like text, another account: the same checks as for arguments', async () => {
  const cases = [[(n) => { n.extra.apiKey = { value: 'plain words' }; }, /credential/], [(n) => { n.extra.settings = { password: true }; }, /credential/], [(n) => { n.extra.rows = { value: [{ id: 'r1', credentials: { login: 'x' } }] }; }, /credential/], [(n) => { n.extra.note = { value: `token: ${A}` }; }, /credential|key/], [(n) => { n.extra.target = { newLocations: ['Q'.repeat(20)] }; }, /not permitted/], [(n) => { n.extra.pair = { value: [{ name: 'Authorization', value: '[redacted]' }] }; }, /mark/]];
  for (const [change, text] of cases) { const { p, id } = await withText('one'); const { result } = await trip(p, (f) => { change(inFile(f, id)); }); refused(p, result, text, String(change)); assert.equal(JSON.stringify(result).includes(A), false); assert.ok(JSON.stringify(result).includes(id), 'the place is named'); }
  // The name of a pair stands beside its value, and only the value is new.
  const pair = await savedPage([para('one')]); pair.find('one').extra.pair = { value: [{ name: 'Authorization', value: '' }] }; const { result: marked } = await trip(pair, (f) => { inFile(f, pair.find('one').id).extra.pair.value[0].value = '[redacted]'; }); refused(pair, marked, /mark/);
  const p = await savedPage([para('one')]); const id = p.find('one').id; Object.assign(p.node(id).extra, { apiKey: { value: A }, target: { newLocations: ['Q'.repeat(20)] } }); const { result } = await trip(p, (f) => { inFile(f, id).extra.text.value = 'ONE'; }); assert.equal(result.ok, true, `what the page has already is no reason: ${JSON.stringify(result).slice(0, 400)}`);
});

test('page file: key-like text that stands there already is no reason to refuse a change of a word; a second key is', async () => {
  const old = `<p>Alpha</p><script>const k = "${PIT}"; const clientSecret = "${A}"</script>`; const { p, id, text } = await withText(old);
  const { result } = await trip(p, (f) => { const n = inFile(f, id); n.extra.text.value = n.extra.text.value.replace('Alpha', 'Omega'); }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 500)); assert.equal(text(), old.replace('Alpha', 'Omega'));
  const saves = p.saves().length; const more = await trip(p, (f) => { const n = inFile(f, id); n.extra.text.value += `<script>const other = "${PIT.replace('1a', '9f')}"</script>`; }); assert.equal(more.result.ok, false); assert.match(JSON.stringify(more.result), /key|token/i); assert.match(more.result.remediation, /replace-text/); assert.equal(p.saves().length, saves);
});

test('page file: what would break the page after the save is refused, with the place', async () => {
  const cases = { 'a text without {value}': (f, id) => { inFile(f, id).extra.text = 'NEW'; }, 'text null': (f, id) => { inFile(f, id).extra.text = null; }, 'the value null': (f, id) => { inFile(f, id).extra.text.value = null; }, 'the value a number': (f, id) => { inFile(f, id).extra.text.value = 5; }, 'a list as text': (f, id) => { inFile(f, id).extra.text.value = ['a']; }, 'extra gone': (f, id) => { delete inFile(f, id).extra; },
    'a column without child': (f) => { delete nodes(f.pageData).find((n) => n.type === 'col').child; }, 'a circle': (f) => { const [row, col] = ['row', 'col'].map((t) => nodes(f.pageData).find((n) => n.type === t)); col.child.push(row.id); }, 'in no child list': (f, id) => { const col = nodes(f.pageData).find((n) => n.type === 'col'); col.child = col.child.filter((c) => c !== id); }, 'twice in a child list': (f, id) => { nodes(f.pageData).find((n) => n.type === 'col').child.push(id); },
    'a new element without {value}': (f, id) => { const s = f.pageData.sections[0]; s.elements.push({ ...structuredClone(inFile(f, id)), id: 'paragraph-new', extra: { ...structuredClone(inFile(f, id).extra), nodeId: 'cparagraph-new', text: 'NEW' } }); s.elements.find((n) => n.type === 'col').child.push('paragraph-new'); },
    'the sheet of a section gone': (f) => { delete f.pageData.sections[0].general.sectionStyles; }, 'the popups gone': (f) => { delete f.pageData.popupsList; }, 'the tracking code gone': (f) => { delete f.pageData.trackingCode; }, 'a part that no page has': (f) => { f.pageData.seo = { title: 'x' }; }, 'the funnel of another': (f) => { f.pageData.funnelId = 'F9'; }, 'the section of another page': (f) => { f.pageData.sections[0].pageId = 'P9'; } };
  for (const [why, change] of Object.entries(cases)) { const p = await savedPage([para('one', 'two')]); const { id } = p.find('one'); const { result } = await trip(p, (f) => { change(f, id); }); refused(p, result, /./, why); assert.notEqual(result.code, 'ENGINE_ABORT', why); }
  // The step decides what may stand on it, as in every other edit.
  const q = await savedPage([para('one')]); const { result: wrongStep } = await trip(q, (f) => { inFile(f, q.find('one').id).meta = 'store-pdp-v2-description'; }); refused(q, wrongStep, /product-page blocks belong on a step/);
  // A fault that the page has already is no reason to refuse.
  const p = await savedPage([para('one', 'two')]); const col = p.db.page.sections[0].elements.find((n) => n.type === 'col'); col.child = col.child.filter((c) => c !== p.find('two').id); const { result } = await trip(p, (f) => { inFile(f, p.find('one').id).extra.text.value = 'ONE'; }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
});

test('page file: the copy of an element in `element` changes with it, as in every other edit', async () => {
  const p = await savedPage([para('one')], { asComposed: true }); const { id } = p.find('one'); const { result } = await trip(p, (f) => { inFile(f, id).extra.text.value = 'ONE'; }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400)); assert.equal(p.node(id).element.extra.text.value, 'ONE');
});

test('contentPath takes the arguments of the tool or our own page file; raw page data and a saved answer are refused with the call that makes the file', async () => {
  const p = await savedPage([para('one', 'two')]); const path = fileIn(); const put = async (content, more) => { writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content)); return p.build({ stepName: 'Terms', contentPath: path, ...more }); };
  const page = structuredClone(p.db.page); for (const content of [page, { pageData: page }, { ok: true, data: page }, { data: { pageData: page } }, { sections: page.sections }]) for (const more of [{}, { confirm: false }]) refused(p, await put(content, more), /get_funnel \{.*\\"view\\":\\"page\\".*writeTo/, JSON.stringify(Object.keys(content)));
  await trip(p, (f) => { Object.assign(f, { confirm: true, publish: true }); }).then(({ result }) => refused(p, result, /confirm, publish/)); await trip(p, (f) => { f.seo = { title: 'x' }; }).then(({ result }) => refused(p, result, /seo/)); await trip(p, (f) => { delete f.base; }).then(({ result }) => refused(p, result, /writeTo/));
  // A byte order mark is no fault; a file that no page can fill is one.
  const { result } = await trip(p, (f) => { inFile(f, p.find('one').id).extra.text.value = 'ONE'; return `\uFEFF${JSON.stringify(f)}`; }); assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  const saves = p.saves().length; const big = await put(`{"edits": "${'x'.repeat(5_100_000)}`); assert.equal(big.ok, false); assert.match(big.detail, /5\.1 MB/); assert.equal(p.saves().length, saves);
});

test('no name and no value from the file comes back when it is a secret', async () => {
  const p = await savedPage([para('one')]); const path = fileIn(); const through = (args) => new Promise((resolve, reject) => { registerTools({ registerTool: (name, _meta, call) => { if (name === 'build_funnel_page') call({ ...AT, stepName: 'Terms', confirm: true, ...args }).then((r) => resolve(r.content[0].text), reject); } }, p.deps, TOOLS); });
  for (const content of [{ [PIT]: 1 }, { edits: [{ op: PIT }] }, { sections: [{ columns: [{ widthPct: 100, elements: [{ meta: 'button', html: 'Go', extra: { action: { value: PIT } } }] }] }] }, { [`${'n'.repeat(3000)}`]: 1 }]) { writeFileSync(path, JSON.stringify(content)); const text = await through({ contentPath: path }); assert.equal(JSON.parse(text).ok, false); assert.equal(text.includes(PIT.slice(0, 16)), false, text.slice(0, 300)); assert.doesNotMatch(text, /n{200}/); }
  assert.equal(p.saves().length, 0);
});

// ── what is shown is what goes out ──
test('publish from a file needs the token of a preview, and the token covers the content of the file', async () => {
  const { p, id } = await withText('one'); const { result: straight, path } = await trip(p, (f) => { inFile(f, id).extra.text.value = 'GOOD'; }, { publish: true }); refused(p, straight, /previewToken/); assert.equal(straight.code, 'CONFIRM_REQUIRED');
  const send = (more) => p.build({ stepName: 'Terms', contentPath: path, publish: true, ...more }); const { previewToken } = (await send({ confirm: false })).data.preview; assert.ok(previewToken);
  const good = readFileSync(path, 'utf8'); writeFileSync(path, good.replace('GOOD', 'EVIL')); const evil = await send({ previewToken }); refused(p, evil, /file.*changed/); assert.equal(evil.code, 'PREVIEW_STALE');
  writeFileSync(path, good); const r = await send({ previewToken }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(r.data.published.verified, true);
  // The same for arguments in a file, in both modes.
  for (const [content, other] of [[{ edits: [swap('GOOD', 'BETTER')] }, { edits: [swap('GOOD', 'EVIL')] }], [{ sections: [para('GOOD')] }, { sections: [para('EVIL')] }]]) {
    const args = fileIn('args.json'); writeFileSync(args, JSON.stringify(content)); const go = (more) => p.build({ stepName: 'Terms', contentPath: args, publish: true, ...more }); const saves = p.saves().length;
    assert.equal((await go()).code, 'CONFIRM_REQUIRED'); const { preview } = (await go({ confirm: false })).data; const token = preview.previewToken; assert.ok(token); if (content.edits) assert.match(JSON.stringify(preview.ops), /BETTER/, 'the preview shows what goes out'); writeFileSync(args, JSON.stringify(other)); assert.equal((await go({ previewToken: token })).code, 'PREVIEW_STALE'); assert.equal(p.saves().length, saves);
    writeFileSync(args, JSON.stringify(content)); const done = await go({ previewToken: token }); assert.equal(done.ok, true, JSON.stringify(done).slice(0, 400));
  }
});

test('the state in the file is always checked: the token of another preview does not replace it', async () => {
  const { p, id } = await withText('one'); const { path } = await trip(p, (f) => { inFile(f, id).extra.text.value = 'ONE'; }, { confirm: false }); assert.equal((await p.edit(swap('two', 'WORK OF SOMEBODY'))).ok, true); const saves = p.saves().length;
  const fresh = await trip(p, (f) => { inFile(f, id).extra.text.value = 'X'; }, { confirm: false }); const { previewToken } = fresh.result.data.preview;
  for (const more of [{}, { previewToken }, { previewToken, publish: true }]) { const r = await p.build({ stepName: 'Terms', contentPath: path, ...more }); assert.equal(r.code, 'PREVIEW_STALE', JSON.stringify(r).slice(0, 300)); } assert.equal(p.saves().length, saves); assert.ok(p.find('WORK OF SOMEBODY'));
});

// ── the answer after the save ──
const FOOTER = '<!-- a tag -->';
test('a part that the file takes away and a 503: not "saved" while the old part still stands there', async () => {
  let isDown = false; const fault = (c) => (isDown && c.path.startsWith('/funnels/builder/autosave/') ? { ok: false, status: 503, json: {} } : null);
  for (const change of [(f) => { delete f.pageData.trackingCode.footerCode; }, (f) => { delete nodes(f.pageData).find((n) => n.meta === 'paragraph').extra.own; }]) {
    isDown = false; const p = await savedPage([para('one')], { fault }); p.db.page.trackingCode = { headerCode: '', footerCode: FOOTER }; p.find('one').extra.own = { value: 'x' }; isDown = true; const { result } = await trip(p, change); assert.equal(result.ok, false, String(change)); assert.equal(result.data.answer, 'not-saved'); assert.equal(p.saves().length, 1);
  }
});

test('saved, but HighLevel stores another value at one place: "saved", and the place is named; it is not published', async () => {
  const store = (c, change) => { c.db.page = structuredClone(c.body.pageData); change(c.db.page); c.db.versions.unshift({ version_id: `v${c.db.versions.length + 1}`, pageType: 'draft', meta: c.body.meta, updated_at: { _seconds: 9, _nanoseconds: 0 } }); return { ok: true, status: 201, json: { status: true } }; };
  let on = false; const fault = (c) => (on && c.path.startsWith('/funnels/builder/autosave/') ? store(c, (page) => { const col = nodes(page).find((n) => n.type === 'col'); col.extra.bgImage = { value: { url: 'https://x.example/other.png' } }; }) : null);
  for (const publish of [false, true]) {
    on = false; const p = await savedPage([para('one', 'two')], { fault }); const { id } = p.find('one'); on = true; const { result: first, path } = await trip(p, (f) => { inFile(f, id).extra.text.value = 'ONE'; }, publish ? { publish, confirm: false } : {});
    const r = publish ? await p.build({ stepName: 'Terms', contentPath: path, publish, previewToken: first.data.preview.previewToken }) : first; assert.equal(r.data.answer, 'saved', JSON.stringify(r).slice(0, 700)); assert.match(JSON.stringify(r.data.differs) ?? '', /bgImage/, JSON.stringify(r).slice(0, 1500)); assert.doesNotMatch(JSON.stringify(r), /did not save|send the same call again/i);
    assert.equal(r.ok, !publish); if (publish) { assert.match(r.detail, /saved.*not published/is); assert.equal(p.calls.some((c) => c.path.endsWith('publish-version')), false); }
  }
  // The changed place itself holds a third value: not "not saved", and not "saved".
  on = false; const own = await savedPage([para('one')], { fault: (c) => (on && c.path.startsWith('/funnels/builder/autosave/') ? store(c, (page) => { nodes(page).find((n) => n.meta === 'paragraph').extra.text.value = 'theirs'; }) : null) }); on = true; const { result } = await trip(own, (f) => { inFile(f, own.find('one').id).extra.text.value = 'ONE'; }); assert.equal(result.code, 'VERIFY_UNCLEAR', JSON.stringify(result).slice(0, 400)); assert.match(JSON.stringify(result), /extra\.text/);
});

test('set and replace-text: HighLevel stores a third value at the changed place: never "did not save, send it again"', async () => {
  for (const edit of [swap('one', 'ONE'), { op: 'set', extra: { text: { value: 'ONE' } } }]) {
    let on = false; const p = await savedPage([para('one')], { fault: (c) => { if (!on || !c.path.startsWith('/funnels/builder/autosave/')) return null; c.db.page = structuredClone(c.body.pageData); nodes(c.db.page).find((n) => n.meta === 'paragraph').extra.text.value = 'theirs'; return { ok: true, status: 201, json: {} }; } }); const { id } = p.find('one'); on = true;
    const r = await p.edit({ ...edit, nodeId: id }); assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 400)); assert.match(r.remediation, /Do not send the write again/);
  }
});

// ── the file that a read writes ──
test('writeTo never replaces a file, also not through a link; only our own page file of the same page that nobody changed', async () => {
  const { p } = await withText('one'); const path = fileIn('notes.txt'); writeFileSync(path, 'my notes'); const no = await read(p, { writeTo: path }); assert.equal(no.ok, false); assert.match(no.detail, /already/); assert.equal(readFileSync(path, 'utf8'), 'my notes');
  const link = fileIn('link.json'); symlinkSync(path, link); assert.equal((await read(p, { writeTo: link })).ok, false); assert.equal(readFileSync(path, 'utf8'), 'my notes'); const dead = fileIn('dead.json'); const target = fileIn('nothing-here.json'); symlinkSync(target, dead); assert.equal((await read(p, { writeTo: dead })).ok, false); assert.equal(existsSync(target), false); assert.equal(readlinkSync(dead), target);
  const own = fileIn(); assert.equal((await read(p, { writeTo: own })).ok, true); const toOwn = fileIn('to-own.json'); symlinkSync(own, toOwn); assert.equal((await read(p, { writeTo: toOwn })).ok, false, 'a link, also to our own file'); p.find('two').extra.text.value = 'TWO'; assert.equal((await read(p, { writeTo: own })).ok, true); assert.match(readFileSync(own, 'utf8'), /TWO/);
  const changed = JSON.parse(readFileSync(own, 'utf8')); nodes(changed.pageData).find((n) => n.extra.text?.value === 'one').extra.text.value = 'not saved yet'; writeFileSync(own, JSON.stringify(changed)); const keep = await read(p, { writeTo: own }); assert.equal(keep.ok, false); assert.match(readFileSync(own, 'utf8'), /not saved yet/);
  const other = await savedPage([para('one')]); const theirs = fileIn(); assert.equal((await read(other, { writeTo: theirs })).ok, true); const f = JSON.parse(readFileSync(theirs, 'utf8')); writeFileSync(theirs, JSON.stringify({ ...f, pageId: 'P2' })); assert.equal((await read(other, { writeTo: theirs })).ok, false);
});
