// The small rules under replace-text and the page file, each with its own examples: where a place stands (text-places.mjs) and which hidden
// secret a mark stands for (page-marks.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brokenTags, cutBy, isPlain, judgePlace } from '../core/text-places.mjs';
import { fillMarks, hiddenIn, wideOf } from '../core/page-marks.mjs';
import { onlyNew } from '../core/content-check.mjs';
import { scrubSecrets } from '../core/errors.mjs';
import { para, savedPage } from './helpers/page-fake.mjs';

const key = (x) => ['s3cr3t', x.repeat(18), '77'].join(''); const [A, B, C] = ['a', 'b', 'c'].map(key);      // made at run time
const LOGIN = ['ey', 'J'.repeat(12), 'q'.repeat(30)].join('');
const judge = (text, oldText, newText = 'NEW', field = 'extra.text') => { const from = text.indexOf(oldText); assert.notEqual(from, -1, oldText); return judgePlace({ field, text, from, to: from + oldText.length }, oldText, newText); };

test('what a visitor reads, and what not', () => {
  for (const [html, word] of [['<p>Our team</p>', 'team'], ['5 < 6 team', 'team'], ['<a title="a > b" href="/x">team</a>', 'team'], ["<p>don't <b>go</b> team</p>", 'team'], ['<script>let a = 1;</script>team', 'team'], ['<!-- a > b -->team', 'team'], ['<style>.a{}</style><p>team', 'team']]) assert.equal(judge(html, word).isVisible, true, html);
  for (const [html, word, where] of [['<a title="a > team" href="/x">x</a>', 'team', 'a tag'], ["<a title='the \" team'>x</a>", 'team', 'a tag'], ['<!-- <b>x</b> team -->', 'team', 'code'], ['<script>if (a < b) team = 1;</script>', 'team', 'code'], ['<STYLE>.team{color:red}</STYLE>', 'team', 'code'], ['<script>let team', 'team', 'code'], ['<p team', 'team', 'a tag'], ['<div class=team>', 'team', 'a tag']]) assert.deepEqual([judge(html, word).isVisible, judge(html, word).where, judge(html, word).isShown], [false, where, false], html);
});

test('an address is shown only as a whole, in a tag, in code and in a setting', () => {
  const url = 'https://a.example/shop';
  for (const text of [`<a href="${url}">x</a>`, `<a href='${url}'>x</a>`, `<a href=${url}>x</a>`, `<style>.a{background:url(${url})}</style>`, `<script>go("${url}")</script>`]) assert.equal(judge(text, url).isShown, true, text);
  for (const text of [`<a href="${url}/two">x</a>`, `<a href="${url}?a=1">x</a>`, `<a href="x:${url}">x</a>`, `<script>go("${url}s")</script>`]) assert.equal(judge(text, url).isShown, false, text);
  assert.equal(judge(url, url, 'x', 'extra.visitWebsite.url').isShown, true); assert.equal(judge(`${url}/two`, url, 'x', 'extra.visitWebsite.url').isShown, false);
  for (const [field, text] of [['extra.scrollToElement', '#form'], ['extra.action', '/x'], ['extra.popupId', '#a'], ['extra.customClass.0', '#a']]) assert.equal(judge(text, text, 'x', field).isShown, false, `${field} needs nodeId`);
  assert.equal(judge(`go("${url}")`, url, 'x', 'trackingCode.headerCode').isShown, true); assert.equal(judge('let a = "team";', 'team', 'x', 'trackingCode.headerCode').isShown, false);
});

test('a class or an id in a tag needs nodeId; another part of the same tag does not', () => {
  const tag = '<a class="btn" href="/x" id="go">Shop</a>';
  assert.equal(judge(tag, '<a class="btn" href="/x"', '<a class="btn" href="/y"').isShown, true); assert.equal(judge(tag, 'href="/x" id="go"', 'href="/y" id="go"').isShown, true);
  assert.equal(judge(tag, '<a class="btn"', '<a class="big"').isShown, false); assert.equal(judge(tag, 'id="go"', 'id="to"').isShown, false); assert.equal(judge(tag, tag, '').isShown, true, 'the whole element may go');
});

test('which words are plain; a place that cuts a character; a tag without its end', () => {
  for (const text of ['team', 'Our team, 24/7', 'R&amp;D', "don't", 'a: b', '5 (five)']) assert.equal(isPlain(text), true, text);
  for (const text of ['https://a.example', '/shop', '#top', 'mailto:shop', '<b>', 'href="', "class = '", 'a { b', 'x;', 'go("a")', 'a=1']) assert.equal(isPlain(text), false, text);
  assert.deepEqual(cutBy('Hi \u{1F600}', { from: 3, to: 4 }), { from: 3, to: 5 }); assert.equal(cutBy('Hi \u{1F600}!', { from: 3, to: 5 }), null); assert.deepEqual(cutBy('a &amp; b', { from: 3, to: 6 }), { from: 2, to: 7 }); assert.equal(cutBy('a &amp; b', { from: 2, to: 7 }), null); assert.equal(cutBy('a & b;', { from: 3, to: 4 }), null);
  for (const [html, n] of [['<p>a</p>', 0], ['<p <b>a</b></p>', 1], ['<a title="a < b">x</a>', 0], ['5 < 6', 0], ['<x</em></p>', 1]]) assert.equal(brokenTags(html), n, html);
});

const fill = (stored, change, elsewhere) => fillMarks(change(scrubSecrets(stored)), stored, elsewhere);
test('one mark: the same text directly before and after it, else refused', () => {
  const link = `<a href="/x?token=${A}&n=1">Shop</a>`;
  assert.equal(fill(link, (t) => t.replace('Shop', 'Store')), link.replace('Shop', 'Store')); assert.equal(fill(link, (t) => `<p>First</p>${t}`), `<p>First</p>${link}`);
  for (const change of [(t) => t.replace('/x', '/y'), (t) => t.replace('n=1', 'n=2'), (t) => `${t}${t}`, (t) => t.replace(' <redacted>', '')]) assert.equal(fill(link, change), null, String(change));
  assert.equal(fill(link, () => '<p>No link</p>'), '<p>No link</p>', 'the whole link may go');
  // The same address stands in another element: with its surroundings it came from there.
  const other = `<a href="/x?token=${B}&n=1">Blog</a>`; assert.equal(fill(link, () => scrubSecrets(other), new Set(hiddenIn(other).map(wideOf))), null); assert.ok(fill(link, () => scrubSecrets(other)));
});

test('several marks: the same order; a deleted one leaves no doubt about the others', () => {
  const at = (name, secret) => `<a href="/${name}?token=${secret}&n=1">${name}</a>`; const three = at('a', A) + at('b', B) + at('c', C); const cut = (...names) => (t) => names.map((name) => t.split(/(?<=<\/a>)/).find((x) => x.includes(`>${name}<`))).join('');
  assert.equal(fill(three, cut('b', 'c')), at('b', B) + at('c', C)); assert.equal(fill(three, cut('b')), at('b', B)); for (const names of [['c', 'a'], ['b', 'a', 'c'], ['a', 'a'], ['c', 'b']]) assert.equal(fill(three, cut(...names)), null, names.join());
  // The words directly beside both marks are the same. A little more text says which one it is, or nobody can.
  const row = (name, secret) => `<p>${name} token=${secret} and more words after it</p>`; const two = row('The shop in our old town', A) + row('The blog in our new town', B);
  assert.equal(fill(two, (t) => t.slice(t.indexOf('<p>The blog'))), row('The blog in our new town', B)); assert.equal(fill(`<h1>Our sites</h1>${two}<p>End</p>`, (t) => t.replace(/<p>The shop.*?<\/p>/, '<p>Other words</p>')), `<h1>Our sites</h1><p>Other words</p>${row('The blog in our new town', B)}<p>End</p>`);
  assert.equal(fill(`<li>token=${A} x</li><li>token=${B} x</li>`, (t) => t.slice(0, t.indexOf('</li>') + 5)), null, 'nobody can say which row is left');
  assert.equal(fill(two, (t) => { const [a, b] = t.split(/(?<=<\/p>)/); return b + a; }), null, 'they changed places'); assert.equal(fill(two, (t) => t.replace('The shop', 'Our shop')), two.replace('The shop', 'Our shop'));
});

test('a secret without a name beside it, and a name that is hidden with its value', () => {
  const call = `<script>start("${LOGIN}"); go(1);</script>`; assert.equal(scrubSecrets(call), '<script>start("<redacted>"); go(1);</script>');
  assert.equal(fill(call, (t) => t.replace('go(1)', 'go(2)')), call.replace('go(1)', 'go(2)')); assert.equal(fill(call, (t) => t.replace('<redacted>', '')), null); assert.equal(fill(call, (t) => t.replace('start("<redacted>"); ', '')), '<script>go(1);</script>');
  const named = `const token = "${A}"; go(1);`; assert.equal(fill(named, (t) => t.replace('go(1)', 'go(2)')), named.replace('go(1)', 'go(2)')); assert.equal(fill(named, (t) => t.replace('token', 'other')), null);
});

test('what is new in a text: not the secrets, the keys and the marks that stand there already', () => {
  const pit = ['pit-', '1a2b3c4d-'.repeat(4), 'ab'].join('');
  assert.equal(onlyNew(`Go token=${A}&x`, `token=${A}&x`), 'Go token=,&x'); assert.equal(onlyNew(`k = "${pit}"; b`, `k = "${pit}"; a`), 'k = ""; b'); assert.ok(onlyNew(`token=${B}&x`, `token=${A}&x`).includes(B));
  assert.equal(onlyNew('b &lt;redacted&gt; &lt;redacted&gt;', 'a &lt;redacted&gt;'), 'b  &lt;redacted&gt;'); assert.equal(onlyNew('new', undefined), 'new');
});

const swap = (oldText, newText, more) => ({ op: 'replace-text', oldText, newText, ...more });
const withText = async (value) => { const p = await savedPage([para('one')]); const node = p.find('one'); node.extra.text.value = value; return { p, id: node.id, text: () => p.node(node.id).extra.text.value, error: async (edits) => { const r = await p.edit(edits); assert.equal(r.ok, false, JSON.stringify(r).slice(0, 300)); assert.equal(p.saves().length, 0); return r.data.report.map((x) => x.error ?? '').join(' '); } }; };
test('replace-text and the mark: a second one, another form, the word before it, and a text that speaks about it', async () => {
  const code = await withText(`<script>const token = "${A}"; go(1);</script>`);
  assert.match(await code.error(swap('token= <redacted>', 'other= <redacted>')), /the word before it/); assert.match(await code.error(swap('token= <redacted>', 'token= <redacted> <redacted>')), /A new secret cannot be written/); assert.match(await code.error(swap('go(1)', 'go("&lt;redacted&gt;")', { nodeId: code.id })), /another form of the mark/);
  assert.equal((await code.p.edit(swap('token= <redacted>; go(1);', 'token= <redacted>; go(2);'))).ok, true); assert.equal(code.text(), `<script>const token = "${A}"; go(2);</script>`);
  const about = await withText('<p>We write &quot;<redacted>&quot; for a secret.</p>'); const r = await about.p.edit(swap('&quot;<redacted>&quot; for a secret', '&quot;<redacted>&quot; for a password')); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(about.text(), '<p>We write &quot;<redacted>&quot; for a password.</p>');
  const mixed = await withText(`<p>We write <redacted> for /x?token=${A}&n=1</p>`); assert.equal((await mixed.p.edit(swap('<redacted> for /x?token= <redacted>&n=1', '<redacted> for /x?token= <redacted>&n=2'))).ok, false, 'the words beside the mark are other ones'); const words = await mixed.p.edit(swap('write <redacted> for /x?token= <redacted>&n=1', 'write <redacted> instead of /x?token= <redacted>&n=1')); assert.equal(words.ok, true, JSON.stringify(words).slice(0, 400)); assert.equal(mixed.text(), `<p>We write <redacted> instead of /x?token=${A}&n=1</p>`);
  const made = await withText('<p>Go</p>'); assert.match(await made.error([swap('Go', 'Go &lt;reda#'), swap('#', 'cted&gt;')]), /mark of a hidden secret/);
});

test('a whole address that a visitor reads and that is a link too: two places, so it is asked which one', async () => {
  const url = 'https://a.example/shop'; const both = await withText(`<a href="${url}">${url}</a>`); assert.match(await both.error(swap(url, 'https://a.example/new')), /stands 2 times/);
});
