// A frame that an older version drew on the box around an element moves as a whole or not at all; a distance of a text counts once.
import test from 'node:test'; import assert from 'node:assert/strict';
import { mergeCss, valueIn } from '../core/css-merge.mjs'; import { deviceStrayCss, distanceCss, frameOnBox, namedCss, shortCss, strayCss } from '../core/restyle.mjs'; import { MOBILE_QUERY } from '../core/style-layer.mjs';
const px = (value) => ({ value, unit: 'px' }); const v = (value) => ({ value }); const S = '.hl_page-preview--content'; const box = (p, q) => (sheet) => valueIn(sheet, `${S} .x-1`, p, q); const el = (p, q) => (sheet) => valueIn(sheet, `${S} .cx-1`, p, q);
const FRAME = { borderWidth: px(2), borderStyle: v('solid'), borderColor: v('red') }; const node = (meta, styles, more) => ({ id: 'x-1', type: 'element', meta, extra: { nodeId: 'cx-1' }, styles, wrapper: { marginTop: px(0) }, ...more });
const OLD = `${S} .x-1{margin-top:0px}${S} .cx-1{border-width:2px;border-style:solid;border-color:red;padding-top:9px}${S} .x-1{border-width:2px;border-style:solid;border-color:red;padding-top:9px}`; const P3 = ['border-width', 'border-style', 'border-color'];

for (const meta of ['button', 'video', 'form', 'heading']) for (const [key, value] of [['borderWidth', px(6)], ['borderColor', v('blue')], ['borderStyle', v('dashed')]]) test(`${meta}: a new ${key} takes the whole frame from the box`, () => {
  const before = node(meta, { ...FRAME, paddingTop: px(9) }); const after = node(meta, { ...before.styles, [key]: value }); assert.equal(frameOnBox(OLD, before, before), true);
  const sheet = mergeCss(OLD, strayCss(OLD, after, before, [key]) + namedCss(after, 'styles', [key]));
  assert.deepEqual(P3.map((p) => box(p)(sheet)), [undefined, undefined, undefined], sheet); const at = { borderWidth: '2px', borderStyle: 'solid', borderColor: 'red', [key]: `${value.value}${value.unit ?? ''}` }; assert.deepEqual(P3.map((p) => el(p)(sheet)), [at.borderWidth, at.borderStyle, at.borderColor]);
  assert.equal(box('padding-top')(sheet), '9px', 'nobody named the padding');
});
test('a frame that stands only on the box comes to the element with it', () => { const old = `${S} .x-1{border-width:2px;border-style:solid;border-color:red}`; const before = node('button', FRAME); const after = node('button', { ...FRAME, borderWidth: px(6) }); const sheet = mergeCss(old, strayCss(old, after, before, ['borderWidth']) + namedCss(after, 'styles', ['borderWidth'])); assert.deepEqual(P3.map((p) => el(p)(sheet)), ['6px', 'solid', 'red']); assert.deepEqual(P3.map((p) => box(p)(sheet)), [undefined, undefined, undefined]); });
test('a call that names no border leaves the frame alone', () => { const before = node('button', { ...FRAME, paddingTop: px(9) }); const after = node('button', { ...before.styles, paddingTop: px(1) }); const sheet = mergeCss(OLD, strayCss(OLD, after, before, ['paddingTop']) + namedCss(after, 'styles', ['paddingTop'])); assert.deepEqual(P3.map((p) => box(p)(sheet)), ['2px', 'solid', 'red']); assert.equal(box('padding-top')(sheet), undefined); });
test('a border for phones takes the whole frame from the box there, and only there', () => {
  const after = node('image', FRAME, { mobileStyles: { borderWidth: px(1) } }); const sheet = mergeCss(OLD, deviceStrayCss(OLD, after, 'mobileStyles', ['borderWidth']) + namedCss(after, 'mobileStyles', ['borderWidth']));
  assert.deepEqual(P3.map((p) => box(p, MOBILE_QUERY)(sheet)), ['unset', 'unset', 'unset']); assert.deepEqual(P3.map((p) => box(p)(sheet)), ['2px', 'solid', 'red'], 'the desktop stays');
});
test('a page without an old frame: nothing moves', () => { const n = node('button', FRAME); const clean = `${S} .cx-1{border-width:2px}`; assert.equal(frameOnBox(clean, n, n), false); assert.equal(strayCss(clean, n, n, ['borderWidth']), ''); });
test('a distance for phones: the older distance on the text does not add to it', () => {
  const old = `${S} #x-1{margin-top:0px}${S} .x-1{margin-top:40px}`; const n = node('heading', { marginTop: px(40) }, { mobileWrapper: { marginTop: px(10) } }); const css = distanceCss(old, n, [['mobileStyles', 'marginTop']]) + namedCss(n, 'mobileWrapper', ['marginTop']); const sheet = mergeCss(old, css);
  assert.equal(box('margin-top', MOBILE_QUERY)(sheet), '0'); assert.equal(box('margin-top')(sheet), '40px', 'the desktop stays'); assert.equal(valueIn(sheet, `${S} #x-1`, 'margin-top', MOBILE_QUERY), '10px'); assert.equal(distanceCss('', n, [['mobileStyles', 'marginTop']]), ''); assert.equal(distanceCss(old, { ...n, meta: 'button' }, [['mobileStyles', 'marginTop']]), `${MOBILE_QUERY}{${S} .cx-1{margin-top:0}}`, 'a button has it on itself'); assert.equal(distanceCss(old, node('button', { marginTop: px(0) }), [['mobileStyles', 'marginTop']]), '');
});

test('a short name takes the place of the long ones, and a long one leaves the rest of the short one', () => {
  const old = `${S} .x-1{padding-top:9px;padding-left:8px;background-color:red}`; const go = (meta, was, named) => { const before = node(meta, was); const after = node(meta, { ...was, ...named }); const keys = Object.keys(named); const css = `${S} .cx-1{${Object.entries(was).map(([k, x]) => `${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}:${x.value}${x.unit ?? ''}`).join(';')}}`; const both = css + css.replace('.cx-1', '.x-1'); return mergeCss(both, strayCss(both, after, before, keys) + shortCss(after, 'styles', keys) + namedCss(after, 'styles', keys)); };
  assert.ok(old); const LONGS = { paddingTop: px(9), paddingLeft: px(8), backgroundColor: v('red') };
  for (const meta of ['heading', 'form']) { const sheet = go(meta, LONGS, { padding: px(35), background: v('blue') }); assert.equal(sheet, `${S} .cx-1{padding:35px;background:blue}`, meta); }
  const SHORT = { padding: v('5px 6px'), background: v('red') }; assert.equal(go('heading', SHORT, { paddingTop: px(1), backgroundColor: v('blue') }), `${S} .cx-1{padding:5px 6px;background:red;padding-top:1px;background-color:blue}`);
  assert.equal(go('form', SHORT, { paddingTop: px(1), backgroundColor: v('blue') }), `${S} .cx-1{padding:5px 6px;background:red;padding-top:1px;background-color:blue}${S} .x-1{padding-right:6px;padding-bottom:5px;padding-left:6px}`, 'the other three sides of the box stay');
});

test('one side for the phone, and the box has an old `padding`: that side lets go there; a value that is taken away in the same call comes back', () => {
  const old = `${S} .cx-1{padding:9px}${S} .x-1{padding:9px;width:300px}${MOBILE_QUERY}{${S} .x-1{width:unset}}`; const n = node('form', { padding: px(9), width: px(300) }, { mobileStyles: { paddingTop: px(2), width: v('') } });
  const sheet = mergeCss(old, deviceStrayCss(old, n, 'mobileStyles', ['paddingTop', 'width'])); assert.equal(box('padding-top', MOBILE_QUERY)(sheet), 'unset'); assert.equal(box('width', MOBILE_QUERY)(sheet), undefined); assert.equal(box('padding')(sheet), '9px', 'the desktop stays');
});
