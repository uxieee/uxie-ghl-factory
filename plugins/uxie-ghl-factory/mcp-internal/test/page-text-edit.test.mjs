// bl-1087: one small change inside a large text, without sending the text. HighLevel stores the text of an element as one string of up
// to 40,000 characters; the tool changes it where it is stored, so nothing that stands beside the change is sent or lost.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AT, para, savedPage } from './helpers/page-fake.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { registerTools } from '../core/tools.mjs';

const LINK = '<a href="https://www.example.com/terms-9538">Privacy Policy</a>';
const words = (n) => 'We use your data with care. '.repeat(n);
// "Cookies: small files" is an ordinary sentence of a legal text, and the scan for credentials reads it as a label with a value.
const LEGAL = `<h2>Cookies: small files on your device</h2><p>${words(500)}</p><p>See our ${LINK}.</p><p>${words(500)}</p>`;
const change = (more) => ({ op: 'replace-text', oldText: 'https://www.example.com/terms-9538', newText: 'https://www.example.com/privacy-policy', ...more });

test('bl-1087: one link in a text of 28 KB changes, all else stays as it is, and neither the call nor the answer holds the text', async () => {
  const p = await savedPage([para('Intro'), para(LEGAL)]); const { id } = p.find('terms-9538'); const before = structuredClone(p.db.page);
  const edit = change({ nodeId: id }); const r = await p.edit(edit); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700));
  assert.equal(p.node(id).extra.text.value, LEGAL.replace('terms-9538', 'privacy-policy')); assert.equal(p.saves().length, 1); assert.equal(r.data.stored, true);
  const undone = structuredClone(p.db.page); undone.sections.flatMap((s) => s.elements).find((n) => n.id === id).extra.text.value = LEGAL;
  for (const page of [undone, before]) { delete page.id; delete page.traceId; for (const n of page.sections.flatMap((s) => s.elements)) delete n.updated; } assert.deepEqual(undone.sections, before.sections);
  assert.ok(JSON.stringify(r).length < 2500, `the answer has ${JSON.stringify(r).length} characters`); assert.match(r.data.ops[0].near, /privacy-policy">Privacy Policy/); assert.equal(r.data.ops[0].field, 'extra.text');
});

test('without nodeId the whole page is searched, so no read is needed before', async () => {
  const p = await savedPage([para('Intro'), para(LEGAL)]); const { id } = p.find('terms-9538');
  const r = await p.edit(change()); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(r.data.ops[0].nodeId, id); assert.match(p.node(id).extra.text.value, /privacy-policy/);
});

test('the text is not there: refused, nothing written; the answer says where it stands instead, or that the change is made already', async () => {
  const p = await savedPage([para('Intro'), para(LEGAL)]); const intro = p.find('Intro').id; const { id } = p.find('terms-9538');
  const no = await p.edit(change({ oldText: 'nowhere at all' })); assert.equal(no.code, 'VALIDATION_FAILED'); assert.match(no.data.report[0].error, /"nowhere at all" is not in a text of this page/);
  const other = await p.edit(change({ nodeId: intro })); assert.equal(other.ok, false); assert.match(other.data.report[0].error, /not in .*It stands in/); assert.deepEqual(other.data.report[0].places.map((x) => x.nodeId), [id]);
  const done = await p.edit(change({ oldText: 'https://www.example.com/old', newText: 'https://www.example.com/terms-9538' })); assert.match(done.data.report[0].error, /The new text stands there already/);
  const ghost = await p.edit(change({ nodeId: 'cparagraph-none' })); assert.match(ghost.data.report[0].error, /no node with this id/);
  assert.equal(p.saves().length, 0);
});

test('an address with & is stored as &amp;: the answer says so', async () => {
  const p = await savedPage([para('<p><a href="https://www.example.com/a?x=1&amp;y=2">Go</a></p>')]);
  const r = await p.edit(change({ oldText: 'a?x=1&y=2', newText: 'b?x=1&y=2' })); assert.equal(r.ok, false); assert.match(r.data.report[0].error, /stands there with &amp; for &/); assert.equal(p.saves().length, 0);
});

test('the text stands there several times: refused, and the places are named with what stands around them', async () => {
  const p = await savedPage([para(`<p>One ${LINK}</p><p>Two ${LINK}</p>`, `<p>Three ${LINK}</p>`)]); const [a, b] = p.db.page.sections[0].elements.filter((n) => n.meta === 'paragraph').map((n) => n.id);
  const r = await p.edit(change()); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.data.report[0].error, /stands 3 times/); assert.deepEqual(r.data.report[0].places.map((x) => x.nodeId), [a, a, b]);
  assert.match(r.data.report[0].places[1].near, /Two <a href/); assert.equal(p.saves().length, 0);
  const inB = await p.edit(change({ nodeId: b })); assert.equal(inB.ok, true, JSON.stringify(inB).slice(0, 400));
  const more = await p.edit(change({ oldText: `Two <a href="https://www.example.com/terms-9538`, newText: `Two <a href="https://www.example.com/privacy-policy` })); assert.equal(more.ok, true);
  assert.match(p.node(a).extra.text.value, /One <a href="[^"]*terms-9538.*Two <a href="[^"]*privacy-policy/);
  // Two places that share letters are two places.
  const q = await savedPage([para('aaa')]); assert.match((await q.edit(change({ oldText: 'aa', newText: 'b' }))).data.report[0].error, /stands 2 times/);
});

test('many places: ten are named, and the number is right', async () => {
  const p = await savedPage([para(...Array.from({ length: 14 }, (_, i) => `<p>${i} ${LINK}</p>`))]); const r = await p.edit(change());
  assert.match(r.data.report[0].error, /stands 14 times/); assert.equal(r.data.report[0].places.length, 10);
});

test('several changes in one call, in order; one that fails stops them all', async () => {
  const p = await savedPage([para(LEGAL)]);
  const r = await p.edit([change(), change({ oldText: 'Privacy Policy</a>', newText: 'Our privacy policy</a>' }), change({ oldText: 'small files', newText: 'files' })]); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
  assert.match(p.find('privacy-policy').extra.text.value, /Cookies: files on your device.*privacy-policy">Our privacy policy<\/a>/s); assert.equal(p.saves().length, 1);
  const no = await p.edit([change({ oldText: 'files on your', newText: 'data on your' }), change()]); assert.equal(no.ok, false); assert.equal(p.saves().length, 1);
});

test('the texts of a button, a link and own code; the copy in `element` is changed too', async () => {
  const p = await savedPage([{ columns: [{ widthPct: 100, elements: [{ meta: 'button', html: 'Call us', extra: { action: { value: 'url' }, visitWebsite: { value: { url: 'https://www.example.com/old', newTab: false } } } }, { meta: 'custom-code', extra: { customCode: { value: { rawCustomCode: '<div id="a">Our address: 1 Main Street</div>' } } } }] }] }], { asComposed: true });
  const button = p.find('Call us'); const r = await p.edit([change({ oldText: 'https://www.example.com/old', newText: 'https://www.example.com/new' }), change({ oldText: '1 Main Street', newText: '2 High Street' })]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(r.data.ops[0].field, 'extra.visitWebsite.url');
  for (const copy of [p.node(button.id), p.node(button.id).element]) assert.deepEqual(copy.extra.visitWebsite.value, { url: 'https://www.example.com/new', newTab: false });
  assert.match(p.find('2 High Street').extra.customCode.value.rawCustomCode, /address: 2 High Street/);
});

test('an id, a row or a section as nodeId: only the texts inside it count', async () => {
  const p = await savedPage([para(`<p>${LINK}</p>`), para(`<p>${LINK}</p>`)]); const [first, second] = p.db.page.sections.map((s) => s.id);
  const r = await p.edit(change({ nodeId: second })); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.match(JSON.stringify(p.db.page.sections[0]), /terms-9538/); assert.doesNotMatch(JSON.stringify(p.db.page.sections[1]), /terms-9538/);
  const row = p.db.page.sections[0].elements.find((n) => n.meta === 'row').id; assert.equal((await p.edit(change({ nodeId: row }))).ok, true); assert.ok(first);
  const q = await savedPage([para('Intro')]); const node = q.find('Intro'); node.extra.nodeId = `c${node.id}`; assert.match((await q.edit(change({ oldText: node.extra.nodeId, newText: 'x' }))).data.report[0].error, /is not in a text/);
});

test('the header code and the own CSS of the page: the same small change', async () => {
  const p = await savedPage([para('Intro')]); p.db.page.trackingCode = { headerCode: `<script>window.x = "old-value";</script>${'<!-- a -->'.repeat(2000)}`, footerCode: '' };
  assert.equal((await p.edit({ op: 'page', customCss: '.a{color:red}.b{color:blue}' })).ok, true);
  const r = await p.edit([change({ oldText: '"old-value";', newText: '"new-value";' }), change({ oldText: '{color:red}', newText: '{color:green}' })]); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700));
  assert.match(p.db.page.trackingCode.headerCode, /new-value/); assert.equal(p.db.page.general.general.pageStyles, '.a{color:green}.b{color:blue}'); assert.ok(p.db.page.pageStyles.endsWith('.a{color:green}.b{color:blue}')); assert.doesNotMatch(p.db.page.pageStyles, /color:red/);
  assert.deepEqual(r.data.ops.map((o) => o.field), ['trackingCode.headerCode', 'customCss']); assert.ok(JSON.stringify(r).length < 3000);
});

test('a global section: refused, because a page shows the copy of the funnel and not this one', async () => {
  const p = await savedPage([para(LEGAL)]); p.db.page.sections[0].isGlobal = true;
  const r = await p.edit(change()); assert.equal(r.ok, false); assert.match(r.data.report[0].error, /global section/); assert.equal(p.saves().length, 0);
});

test('not saved: the answer is not ok, and names the element', async () => {
  const p = await savedPage([para(LEGAL)], { fault: ({ path, db }) => (path.startsWith('/funnels/builder/autosave/') && db.versions.length ? { ok: true, status: 201, json: {} } : null) });
  const r = await p.edit(change()); assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 500)); assert.equal(r.data.stored, false); assert.match(r.detail, /text/);
});

// ── a secret that a read hides ──
const KEY = ['s3cr3t', 'k'.repeat(18), '77'].join('');      // made at run time
const WITH_KEY = `<p>${words(20)}</p><a href="https://www.example.com/a?token=${KEY}&x=1">Go</a><p>End</p>`;
const throughServer = (p, args) => new Promise((resolve, reject) => { registerTools({ registerTool: (name, _meta, call) => { if (name === 'build_funnel_page') call({ ...AT, stepName: 'Terms', confirm: true, ...args }).then((r) => resolve(JSON.parse(r.content[0].text)), reject); } }, p.deps, TOOLS); });

test('a change beside a hidden secret: the stored secret stays, and no answer shows it', async () => {
  const p = await savedPage([para('x')]); const node = p.find('x'); node.extra.text.value = WITH_KEY;
  const r = await throughServer(p, { edits: [change({ oldText: '>Go</a><p>End', newText: '>Open</a><p>End' })] }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500));
  assert.equal(p.node(node.id).extra.text.value, WITH_KEY.replace('>Go<', '>Open<')); assert.equal(JSON.stringify(r).includes(KEY), false); assert.equal(JSON.stringify(r).includes(KEY.slice(0, 10)), false);
});

test('the mark of the hidden secret in oldText and newText, as a read shows it: the real secret goes back to its place', async () => {
  const p = await savedPage([para('x')]); const node = p.find('x'); node.extra.text.value = WITH_KEY;
  const shown = (await p.run('raw_request', { locationId: AT.locationId, method: 'GET', path: '/funnels/builder/page/data?pageId=P1' })); const text = JSON.stringify(shown).match(/a\?token=[^&]*&x=1/)[0]; assert.match(text, /<redacted>/);
  const r = await throughServer(p, { edits: [change({ oldText: text, newText: text.replace('a?', 'b?').replace('x=1', 'x=2') })] }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700));
  assert.equal(p.node(node.id).extra.text.value, WITH_KEY.replace('/a?', '/b?').replace('x=1', 'x=2')); assert.equal(JSON.stringify(r).includes(KEY), false);
});

test('the mark is lost, doubled or new in newText: refused, the stored secret is not touched', async () => {
  const p = await savedPage([para('x')]); const node = p.find('x'); node.extra.text.value = WITH_KEY; const mark = 'token= <redacted>';
  for (const [oldText, newText] of [[mark, 'token=none'], [mark, `${mark} ${mark}`], ['>Go<', '>Go <redacted><'], ['<redacted>', 'x']]) {
    const r = await throughServer(p, { edits: [change({ oldText, newText })] }); assert.equal(r.ok, false, newText); assert.match(JSON.stringify(r), /hidden/); assert.equal(p.saves().length, 0, newText);
  }
  assert.equal(p.node(node.id).extra.text.value, WITH_KEY);
});

test('a search cannot find out a hidden secret, and a place inside one shows only the mark', async () => {
  const p = await savedPage([para('x')]); const node = p.find('x'); node.extra.text.value = `${WITH_KEY}<a href="?token=${KEY}">Two</a>`; node.extra.apiKey = { value: `only-here-${KEY}` };
  const inside = await p.edit(change({ oldText: 'kkkkkkkkkkkkkk', newText: 'x' })); assert.equal(inside.ok, false); assert.doesNotMatch(JSON.stringify(inside), /s3cr3t/); assert.match(inside.data.report[0].places[0].near, /<redacted>/);
  assert.match((await p.edit(change({ oldText: 'only-here-', newText: 'x' }))).data.report[0].error, /is not in a text/);
  // The label is far away from the place: without it, nothing knows that these letters are a secret.
  const long = await savedPage([para('x')]); long.find('x').extra.text.value = `<a href="?token=${'m'.repeat(90)}77${'n'.repeat(90)}">Go</a> 77`; const near = await long.edit(change({ oldText: '77', newText: '78' })); assert.equal(near.ok, true, 'the visible 77 is meant'); assert.match(near.data.ops[0].near, /<redacted>.* 78$/); assert.doesNotMatch(JSON.stringify(near), /mmm|nnn/);
  assert.match((await p.edit(change({ oldText: 'dacted>&x=1">Go</a><p>End</p><a href="?token= <redacted>', newText: 'x' }))).data.report[0].error, /is not in a text/);
});

test('a real key in newText is refused as in all page code; the mark in another op or argument too', async () => {
  const p = await savedPage([para(LEGAL)]);
  for (const edits of [[change({ newText: `apiKey = "${KEY}"` })], [change(), { op: 'set', nodeId: 'x', extra: { text: { value: 'a <redacted> b' } } }], [change({ nodeId: '<redacted>' })]]) {
    const r = await throughServer(p, { edits }); assert.equal(r.ok, false); assert.equal(p.saves().length, 0);
  }
  const words = await throughServer(p, { edits: [change({ oldText: 'Cookies: small files', newText: 'Cookies: very small files' })] }); assert.equal(words.ok, true, JSON.stringify(words).slice(0, 400));
});

test('wrong arguments: said before any request', async () => {
  const p = await savedPage([para(LEGAL)]);
  for (const [edit, text] of [[change({ oldText: '' }), /oldText/], [{ op: 'replace-text', oldText: 'a' }, /newText/], [change({ newText: 'https://www.example.com/terms-9538' }), /same/], [change({ extra: {} }), /extra/]]) { const r = await p.edit(edit); assert.equal(r.ok, false); assert.match(JSON.stringify(r), text); }
  assert.equal(p.saves().length, 0); assert.equal((await p.edit(change({ oldText: 'small files ', newText: '' }))).ok, true, 'an empty newText takes the text away');
});
