// The look of a page, measured in a browser (bl-1093, bl-1096): each value that a call names shows once, on the element, at 1280 and at 390.
// The markup and the base rules (fixtures/page-look.css) are made by us. They are not HighLevel's. Without a browser these tests are skipped, and say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAGE_SCOPE, cssValue } from '../core/style-layer.mjs';
import { findBrowser, lookOf } from './helpers/page-look.mjs';
import { pageOf } from './helpers/page-fake.mjs';

const BROWSER = findBrowser(); const NEEDS = { skip: BROWSER ? false : 'SKIPPED: no Chrome or Chromium on this machine, so nobody measured the look of a page (PAGE_LOOK_BROWSER names one)' };
const px = (value) => ({ value, unit: 'px' }); const v = (value) => ({ value }); const pct = (value) => ({ value, unit: '%' }); const em = (value) => ({ value, unit: 'em' });
const U = { action: v('url'), visitWebsite: v({ url: 'https://x.example', newTab: false }) }; const PAD = (a, b) => ({ paddingTop: px(a), paddingBottom: px(a), paddingLeft: px(b), paddingRight: px(b) });
const GREEN = { backgroundColor: v('#1f8f4e'), color: v('#ffffff') }; const FRAME = { borderWidth: px(2), borderStyle: v('solid'), borderColor: v('#ff0000') }; const AUTO = { marginLeft: v('auto'), marginRight: v('auto') };
const button = (styles) => ({ meta: 'button', html: 'Book a call', extra: U, styles }); const picture = (styles) => ({ meta: 'image', extra: { imageProperties: v({ url: 'https://x.example/a.png', altText: 'A' }) }, styles });
const heading = (styles = {}, more) => ({ meta: 'heading', tag: 'h2', html: '<h2>Our work</h2>', styles, ...more }); const text = (styles = {}, more) => ({ meta: 'paragraph', html: '<p>We answer each call.</p>', styles, ...more });
const form = (styles) => ({ meta: 'form', extra: { formId: { value: 'f'.repeat(20), text: 'Contact' } }, styles }); const video = (styles) => ({ meta: 'video', extra: { videoProperties: v({ url: 'https://www.youtube.com/watch?v=aaaaaaaaaaa', type: 'youtube' }) }, styles });

const near = (a, b, what) => assert.ok(Math.abs(a - b) <= 1.5, `${what}: ${a}, wanted ${b}`);
const middle = (e) => near(e.el.x + e.el.w / 2, e.column / 2, 'the middle of the element'); const left = (e) => near(e.el.x, 0, 'its left edge'); const right = (e) => near(e.el.x + e.el.w, e.column, 'its right edge');
const gap = (a, b, wanted) => near(b.el.y - (a.el.y + a.el.h), wanted, 'the distance'); const once = (e) => { assert.deepEqual(e.colours, ['rgb(31, 143, 78)'], 'the colour stands once'); };
/** name: [the elements, what a visitor must see at a width] */
const CASES = {
  'a button in the middle': [[heading(), text(), button({ ...GREEN, ...PAD(14, 28), borderRadius: px(8), textAlign: v('center') })], ([, , b]) => { middle(b); once(b); near(b.el.h - b.words.h, 28, 'padding'); }],
  'a button on the right': [[text(), button({ ...GREEN, ...PAD(14, 28), textAlign: v('right') })], ([, b]) => { right(b); once(b); }],
  'a button of 300 with auto margins': [[text(), button({ ...GREEN, width: px(300), ...AUTO })], ([, b]) => { middle(b); near(b.el.w, 300, 'width'); }],
  'a button of 50 % with auto margins': [[button({ ...GREEN, width: pct(50), ...AUTO })], ([b]) => { middle(b); near(b.el.w, b.column / 2, 'width'); }],
  'distances between texts': [[heading({ marginBottom: px(40) }), text({ marginBottom: px(30) }), button(GREEN)], ([h, t, b]) => { gap(h, t, 40); gap(t, b, 30); }],
  'a button with a border': [[text(), button({ backgroundColor: v('#ffffff'), ...PAD(14, 28), ...FRAME })], ([, b]) => { assert.deepEqual(b.frames, ['2px rgb(255, 0, 0)']); left(b); }],
  'a picture with a border': [[picture({ width: px(300), ...FRAME }), text()], ([p]) => { assert.deepEqual(p.frames, ['2px rgb(255, 0, 0)']); near(p.el.w, 300, 'width'); }],
  'a picture of 300': [[picture({ width: px(300), textAlign: v('center') }), heading()], ([p]) => { middle(p); near(p.el.w, 300, 'width'); }],
  'a button with a distance above': [[text(), button({ ...GREEN, ...PAD(14, 28), marginTop: px(24) })], ([t, b]) => { gap(t, b, 24); once(b); }],
  'a button with colour and padding': [[text(), button({ ...GREEN, ...PAD(14, 28), borderRadius: px(8) })], ([t, b]) => { once(b); left(b); gap(t, b, 0); near(b.el.w - b.words.w, 56, 'padding'); }],
  'a card around a picture': [[picture({ backgroundColor: v('#1f8f4e'), ...PAD(20, 20), width: px(200), ...AUTO })], ([p]) => { middle(p); once(p); near(p.box.w, 240, 'the card'); near(p.el.w, 200, 'the picture'); }],
  'other values for the phone': [[heading({ textAlign: v('left'), lineHeight: em(2) }, { mobileStyles: { textAlign: v('center'), lineHeight: em(1.2) } }), text({ marginTop: px(40) }, { mobileStyles: { marginTop: px(10) } })], ([h, t], width) => { assert.equal(h.align, width === 390 ? 'center' : 'left'); gap(h, t, width === 390 ? 10 : 40); }],
  'half to see through': [[picture({ opacity: v('0.5'), width: px(300) }), button({ ...GREEN, opacity: v('0.8') })], ([p, b]) => { near(p.opacity * 100, 50, 'opacity'); near(b.opacity * 100, 80, 'opacity'); }],
  'a drawing of 50 % with auto margins': [[{ meta: 'svg', styles: { width: pct(50), ...AUTO } }, text()], ([d]) => { middle(d); near(d.el.w, d.column / 2, 'width'); }],
  'a video of 70 %': [[heading(), video({ width: pct(70) }), text()], ([, m]) => near(m.el.w, m.column * 0.7, 'width')],
  'a form as a card': [[heading(), form({ backgroundColor: v('#1f8f4e'), ...PAD(30, 30), boxShadow: v('0 6px 18px rgba(0,0,0,.25)') })], ([, f]) => { once(f); assert.equal(f.shadows, 1); near(f.words.x, 30, 'padding'); near(f.words.w, f.column - 60, 'inside'); }],
  'a text with colour and padding': [[heading({ backgroundColor: v('#1f8f4e'), ...PAD(20, 20) }), text({ ...PAD(8, 20) })], ([h]) => { once(h); near(h.el.w, h.column, 'width'); }],
};
const section = (elements) => ({ columns: [{ widthPct: 100, elements }] }); const MAPS = ['styles', 'mobileStyles']; const plain = ({ styles, mobileStyles, ...rest }) => rest;
const leaves = (page) => page.sections.map((s) => s.elements.filter((n) => n.type === 'element'));
const ok = (r) => { assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); return r; };

/** The same values, named in three ways. */
const WAYS = {
  async build() { const p = pageOf(); ok(await p.build({ sections: Object.values(CASES).map(([elements]) => section(elements)) })); return p.db.page; },
  async insert() {
    const p = pageOf(); const all = Object.values(CASES).map(([elements]) => elements); ok(await p.build({ sections: all.map(() => section([])) })); const columns = p.db.page.sections.map((s) => s.elements.find((n) => n.type === 'col').id);
    ok(await p.edit(all.flatMap((elements, i) => elements.map((element) => ({ op: 'insert', parentId: columns[i], element }))))); for (const s of p.db.page.sections) { const order = s.elements.find((n) => n.type === 'col').child; s.elements.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)); } return p.db.page;
  },
  async set() {
    const p = pageOf(); const all = Object.values(CASES).map(([elements]) => elements); ok(await p.build({ sections: all.map((e) => section(e.map(plain))) })); const nodes = leaves(p.db.page);
    ok(await p.edit(all.flatMap((elements, i) => elements.flatMap((e, j) => { const named = Object.fromEntries(MAPS.filter((m) => e[m] && Object.keys(e[m]).length).map((m) => [m, e[m]])); return Object.keys(named).length ? [{ op: 'set', nodeId: nodes[i][j].id, ...named }] : []; })))); return p.db.page;
  },
};
for (const [way, make] of Object.entries(WAYS)) test(`${way}: each value shows once, on the element`, NEEDS, async (t) => {
  const look = lookOf(await make(), [1280, 390], BROWSER);
  for (const width of [1280, 390]) for (const [i, [name, [, check]]] of Object.entries(CASES).entries()) await t.test(`${name}, ${width}`, () => check(look[width][i], width));
});

test('what stands beside a css block shows too, on the element, at 1280 and at 390', NEEDS, async (t) => {
  const css = { font: 'Arial', color: '#222222', size: 20 }; const block = { font: 'Arial', background: '#1f8f4e', color: '#ffffff', size: 16 };
  const LIST = { 'the block alone': [[text({}, { css, styles: undefined }), { ...button(), css: block, styles: undefined }], ([a, b]) => { assert.equal(a.align, 'center'); gap(a, b, 0); middle(b); once(b); near(b.el.h - b.words.h, 33, 'padding and border; the letters are 17 or 18 px high, by the browser'); }],
    'distances': [[text({ marginBottom: px(30) }, { css }), { ...button({ marginTop: px(12) }), css: block, mobileWrapper: { marginTop: 4 } }], ([a, b], width) => gap(a, b, width === 390 ? 34 : 42)],
    'other values for the phone': [[text({}, { css: { ...css, align: 'left' }, mobileStyles: { textAlign: 'center' } }), { ...button({ borderRadius: px(20) }), css: block, mobileWrapper: { textAlign: 'left' } }], ([a, b], width) => { assert.equal(a.align, width === 390 ? 'center' : 'left'); (width === 390 ? left : middle)(b); }],
    'a place, a colour and a width': [[text({ backgroundColor: v('#1f8f4e'), paddingTop: px(9) }, { css }), { ...button({ textAlign: v('right'), width: px(200) }), css: block }], ([a, b]) => { once(a); right(b); near(b.el.w, 200, 'width'); }] };
  const p = pageOf(); ok(await p.build({ sections: Object.values(LIST).map(([elements]) => section(elements)) })); const look = lookOf(p.db.page, [1280, 390], BROWSER); for (const width of [1280, 390]) for (const [i, [name, [, check]]] of Object.entries(LIST).entries()) await t.test(`${name}, ${width}`, () => check(look[width][i], width));
});

/** The page as our versions before 1.51 built it: the styles of each element stand on the box around it too. */
const older = async (elements) => {
  const p = pageOf(); ok(await p.build({ sections: [section(elements.map(plain))] })); const s = p.db.page.sections[0]; const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  leaves(p.db.page)[0].forEach((node, i) => { const { styles = {} } = elements[i]; node.styles = { ...node.styles, ...styles };
    const own = Object.entries(styles).map(([k, x]) => `${kebab(k)}:${cssValue(x)}`).join(';'); const box = `.${PAGE_SCOPE} .${node.id}`; const text = /heading|paragraph/.test(node.meta); const el = Object.entries(styles).filter(([k]) => !text || !/^margin(Top|Bottom)$/.test(k)).map(([k, x]) => `.${PAGE_SCOPE} ${node.meta === 'image' && k === 'width' ? `.${node.id} .image-container img` : `.c${node.id}`}{${kebab(k)}:${cssValue(x)}}`).join(''); if (own) s.general.sectionStyles += `${el}${box}{${own}}`; });
  return p;
};
const both = (page) => { const look = lookOf(page, [1280, 390], BROWSER); return [look[1280][0], look[390][0]]; };
const change = async (elements, k, named) => { const p = await older(elements); const before = both(p.db.page); ok(await p.edit({ op: 'set', nodeId: leaves(p.db.page)[0][k].id, ...named })); return { before, after: both(p.db.page) }; };
const shape = (list) => list.map(({ box, el, words, frames, opacity, shadows, align }) => ({ box, el, words, frames, opacity, shadows, align }));

test('a page of an older version: what the call does not name looks as before', NEEDS, async (t) => {
  const old = [text(), button({ ...GREEN, ...PAD(14, 28), ...FRAME, textAlign: v('center') }), heading({ marginBottom: px(40) }), text()];
  await t.test('a colour', async () => { const { before, after } = await change(old, 1, { styles: { color: v('#000000') } }); assert.deepEqual(after.map(shape), before.map(shape)); assert.equal(after[0][1].colour, 'rgb(0, 0, 0)'); });
  await t.test('a padding for the phone', async () => { const { before, after } = await change(old, 1, { mobileStyles: { paddingTop: px(2) } }); assert.deepEqual(shape(after[0]), shape(before[0])); });
  await t.test('a new place of the button', async () => { const { before, after } = await change(old, 1, { styles: { textAlign: v('left') } }); assert.ok(after[0][1].box.x === before[0][1].box.x && after[0][1].el.x < before[0][1].el.x); assert.deepEqual([after[0][1].frames, after[0][1].colours], [before[0][1].frames, before[0][1].colours]); });
  for (const [key, value] of [['borderWidth', px(6)], ['borderColor', v('#0000ff')]]) await t.test(`${key}: the frame moves as a whole`, async () => { const { before, after } = await change(old, 1, { styles: { [key]: value } }); assert.match(before[0][1].frames.join(), /^around it 2px/); for (const list of after) assert.deepEqual(list[1].frames, [key === 'borderWidth' ? '6px rgb(255, 0, 0)' : '2px rgb(0, 0, 255)']); });
  const wide = (map) => [text(), button({ ...GREEN, ...map })]; const photo = (map) => [picture(map), text()]; const drawing = (styles) => [{ meta: 'svg', styles }];
  for (const [name, elements, k, named, place, part] of [['a button of 400, to the middle', wide({ width: px(400) }), 1, { textAlign: v('center') }, middle], ['a button of 400, to the right', wide({ width: px(400) }), 1, { textAlign: v('right') }, right], ['a button of 50 %, with auto margins', wide({ width: pct(50) }), 1, AUTO, middle, 0.5], ['a picture of 300, to the right', photo({ width: px(300) }), 0, { textAlign: v('right'), paddingRight: px(0) }, right], ['a picture of 50 %, to the middle', photo({ width: pct(50) }), 0, { textAlign: v('center') }, middle, 0.5], ['a drawing of 50 %, with auto margins', drawing({ width: pct(50) }), 0, AUTO, middle, 0.5]]) await t.test(name, async () => { const { after } = await change(elements, k, { styles: named }); place(after[0][k]); if (part) { place(after[1][k]); near(after[0][k].el.w / after[0][k].column, part, 'width'); } });
  await t.test('a border for the phone alone: nothing moves', async () => { const { before, after } = await change(old, 1, { mobileStyles: { borderWidth: px(6) } }); assert.deepEqual(after.map(shape), before.map(shape)); });
  await t.test('a new distance below a heading', async () => { const { after } = await change(old, 2, { styles: { marginBottom: px(15) } }); for (const list of after) gap(list[2], list[3], 15); });
  await t.test('a new distance for the phone', async () => { const { after } = await change(old, 2, { mobileStyles: { marginBottom: px(15) } }); gap(after[0][2], after[0][3], 40); gap(after[1][2], after[1][3], 15); });
});

test('without a browser the tests are skipped, not passed', () => { assert.equal(findBrowser({ PAGE_LOOK_BROWSER: 'none' }), null); assert.equal(findBrowser({ PAGE_LOOK_BROWSER: '/x/chrome' }), '/x/chrome'); });
