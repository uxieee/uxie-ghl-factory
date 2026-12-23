// A set on an element that our own build made (bl-1093, bl-1096): the value for all widths leaves the ones for phones and tablets alone, a distance
// counts once, and auto margins show when the box around the element has an old width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPageEdits } from '../core/page-edit.mjs';
import { mergeCss, valueIn } from '../core/css-merge.mjs';
import { elementSizeCss } from '../core/funnel-pages.mjs';
import { MOBILE_QUERY, PAGE_SCOPE, TABLET_QUERY, TEXT_KINDS } from '../core/style-layer.mjs';

const P = `.${PAGE_SCOPE}`; const px = (value) => ({ value, unit: 'px' }); const v = (value) => ({ value }); const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const css = (map) => Object.entries(map).map(([k, x]) => `${kebab(k)}:${x.value}${x.unit ?? ''}`).join(';'); const OWN = { marginTop: px(0), marginBottom: px(0), marginLeft: px(0), marginRight: px(0) };
/** One element as the versions 1.50.0 and ae379f4e built it: its rule, the values for the devices, then the styles once more on the box, and for a
 *  button its colours in a rule of their own at the end. */
function built(meta, { styles = {}, mobileStyles = {}, tabletStyles = {}, wrapper = {}, mobileWrapper = {} } = {}) {
  const isText = TEXT_KINDS.has(meta); const own = Object.fromEntries(Object.entries(styles).filter(([k]) => !isText || !/^margin(Top|Bottom)$/.test(k))); const colours = { color: v('#fff'), backgroundColor: v('#1f8f4e') }; const all = { ...(meta === 'button' ? colours : {}), ...own };
  const box = `${P} ${isText ? '#' : '.'}x-1`; const device = (q, st, w) => (Object.keys({ ...st, ...w }).length ? `${q}{${Object.keys(w).length ? `${box}{${css(w)}}` : ''}${Object.keys(st).length ? `${P} .cx-1{${css(st)}}` : ''}}` : '');
  const sheet = `${box}{${css({ ...OWN, ...wrapper })}}${Object.keys(all).length ? `${P} .cx-1{${css(all)}}` : ''}${device(TABLET_QUERY, tabletStyles, {})}${device(MOBILE_QUERY, mobileStyles, mobileWrapper)}${Object.keys(styles).length ? `${P} .x-1{${css(styles)}}` : ''}${meta === 'button' ? `${P} .cx-1{${css({ ...colours, ...Object.fromEntries(Object.entries(styles).filter(([k]) => k in colours)) })}}` : ''}`;
  const node = { id: 'x-1', type: 'element', meta, child: [], class: { borders: v('noBorder') }, styles: { ...(meta === 'button' ? colours : {}), ...styles }, mobileStyles, tabletStyles, wrapper: { ...OWN, ...wrapper }, mobileWrapper, extra: { nodeId: 'cx-1', desktopFontSize: px(18), mobileFontSize: px(14) } };
  return { sections: [{ id: 's', metaData: { id: 's', child: ['x-1'] }, elements: [node], general: { sectionStyles: sheet } }] };
}
const set = (page, o) => { const { pageData, report, errors } = applyPageEdits(page, [{ op: 'set', nodeId: 'x-1', ...o }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, [], JSON.stringify(report)); return { page: pageData, sheet: pageData.sections[0].general.sectionStyles, node: pageData.sections[0].elements[0], changed: report[0].changed }; };
/** The rules in their order: which value of `prop` wins on the element, and which on its box, at a width. */
function shown(sheet, isText, prop, width) {
  const at = {}; const [family, side] = [prop.split('-')[0], prop.split('-')[1]]; const SIDES = ['top', 'right', 'bottom', 'left'];
  const read = (text) => { for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const s of m[1].split(',')) { const sel = s.trim(); const where = sel === `${P} .cx-1` || (isText && sel === `${P} .x-1`) ? 'el' : sel === `${P} .x-1` || sel === `${P} #x-1` ? 'box' : null; if (!where) continue; for (const d of m[2].split(';')) { const i = d.indexOf(':'); const [p, x] = [d.slice(0, i), d.slice(i + 1)]; if (p === prop) at[where] = x; else if (SIDES.includes(side) && p === family) { const w = x.split(' '); at[where] = [w[0], w[1] ?? w[0], w[2] ?? w[0], w[3] ?? w[1] ?? w[0]][SIDES.indexOf(side)]; } } } };
  for (const part of sheet.split(/(@media[^{]+\{(?:[^{}]+\{[^{}]*\})*\})/)) { if (!part.startsWith('@media')) read(part); else { const [, a, b] = /min-width:(\d+)px\) and \(max-width:(\d+)px/.exec(part); if (width >= a && width <= b) read(part.slice(part.indexOf('{') + 1, -1)); } }
  return at;
}
const sum = (at) => ['el', 'box'].reduce((n, k) => n + (parseFloat(at[k]) || 0), 0);
const KINDS = ['button', 'image', 'heading', 'paragraph', 'video', 'form'];

const PAIRS = { paddingTop: [px(30), px(5), px(6), px(40)], paddingLeft: [px(30), px(5), px(6), px(40)], backgroundColor: ['#010101', '#020202', '#030303', '#040404'].map(v), color: ['#010101', '#020202', '#030303', '#040404'].map(v), opacity: ['0.3', '0.5', '0.6', '0.4'].map(v), lineHeight: ['3', '1.5', '1.6', '2.4'].map(v), letterSpacing: [px(1), px(2), px(3), px(4)] };
for (const meta of KINDS) test(`${meta}: a value for all widths leaves the ones for the phone and the tablet alone`, () => {
  for (const [key, [all, phone, tablet, next]] of Object.entries(PAIRS)) for (const from of [{ [key]: all }, {}]) {
    const { sheet } = set(built(meta, { styles: from, mobileStyles: { [key]: phone }, tabletStyles: { [key]: tablet } }), { styles: { [key]: next } }); const text = (x) => `${x.value}${x.unit ?? ''}`;
    assert.deepEqual([1280, 900, 390].map((w) => shown(sheet, TEXT_KINDS.has(meta), kebab(key), w).el), [next, tablet, phone].map(text), `${key} ${JSON.stringify(from)}\n${sheet}`);
  }
});
test('a new place of a button: the phone and the tablet keep the place that they name', () => {
  const page = built('button', { styles: { textAlign: v('left') }, mobileStyles: { textAlign: v('center') }, tabletStyles: { textAlign: v('right') } }); const r = set(page, { styles: { textAlign: v('right') } }); const now = (w) => shown(r.sheet, false, 'text-align', w);
  assert.deepEqual([now(1280).box, now(900).box, now(390).box, now(390).el], ['right', 'right', 'center', 'center']); assert.deepEqual([r.node.mobileStyles.textAlign, r.node.mobileWrapper.textAlign], [v('center'), v('center')]); const own = built('button', { styles: { textAlign: v('left') }, mobileStyles: { textAlign: v('center') }, mobileWrapper: { textAlign: v('left') } }); assert.equal(shown(set(own, { styles: { textAlign: v('right') } }).sheet, false, 'text-align', 390).box, 'left', 'the wrapper has its own');
});
test('a short name and a side: the phone keeps its side, and the other sides of a later rule stay', () => {
  const { sheet } = set(built('button', { styles: { paddingTop: px(30) }, mobileStyles: { paddingTop: px(5) } }), { styles: { padding: v('11px 12px') } }); assert.deepEqual([1280, 390].map((w) => shown(sheet, false, 'padding-top', w).el), ['11px', '5px']); assert.equal(shown(sheet, false, 'padding-left', 390).el, '12px');
  const block = `${P} .cx-1{color:red}${MOBILE_QUERY}{${P} .cx-1{padding-top:5px}}${P} .cx-1{padding:16px 32px;border-radius:2px}`; const next = mergeCss(block, `${P} .cx-1{padding-top:40px}`); assert.deepEqual([1280, 390].map((w) => shown(next, false, 'padding-top', w).el), ['40px', '5px']); assert.deepEqual([1280, 390].map((w) => shown(next, false, 'padding-left', w).el), ['32px', '32px']);
  // A short name that cannot be split keeps its place: else the new colour would lose against it.
  const paint = mergeCss(`${P} .cx-1{color:red}${MOBILE_QUERY}{${P} .cx-1{background-color:blue}}${P} .cx-1{background:green}`, `${P} .cx-1{background-color:yellow}`); assert.match(paint, /background:green;background-color:yellow\}$/);
});
test('what a rule behind the new value sets again does not come back', () => {
  const at = (sheet, added) => mergeCss(sheet.replaceAll('.a', `${P} .cx-1`), added.replaceAll('.a', `${P} .cx-1`)).replaceAll(`${P} .cx-1`, '.a'); const phone = (body) => `${MOBILE_QUERY}{.a{${body}}}`;
  assert.equal(at(`.a{color:red}${phone('padding-top:5px')}.a{padding-top:9px;left:1px}`, '.a{padding:20px}'), `.a{color:red;padding:20px}${phone('padding-top:5px')}.a{left:1px}`);
  assert.equal(at('.a{border-width:1px}.a{border-top:6px solid red}', '.a{border-width:3px}'), '.a{border-top:6px solid red;border-width:3px}'); assert.equal(at('.a{line-height:1}.a{font:12px/1 x}', '.a{line-height:2}'), '.a{font:12px/1 x;line-height:2}');
  assert.equal(at(phone('padding-top:5px'), '.a{padding-top:9px}'), `.a{padding-top:9px}${phone('padding-top:5px')}`, 'without a rule for all widths it gets one, before the block');
});
test('distances of one call and of two boxes: what the call names for the phone goes first, and two that stood one inside the other are one', () => {
  for (const meta of ['form', 'heading']) { const isText = TEXT_KINDS.has(meta); const phone = (from, named) => sum(shown(set(built(meta, from), named).sheet, isText, 'margin-top', 390)); const old = { styles: { marginTop: px(30) }, mobileStyles: { marginTop: px(20) } };
    assert.equal(phone(old, { styles: { marginTop: px(50) }, mobileStyles: { marginTop: px(7) } }), 7, meta); assert.equal(phone(old, { styles: { marginTop: px(50) }, mobileWrapper: { marginTop: px(3) } }), 3, meta); assert.equal(phone({ ...old, mobileWrapper: { marginTop: px(4) } }, { styles: { marginTop: px(50) } }), 24, meta); assert.equal(phone({ ...old, wrapper: { marginTop: px(6) } }, { styles: { marginTop: px(50) } }), 26, meta);
    assert.equal(phone({ styles: { margin: v('30px 10px') } }, { mobileStyles: { marginTop: px(9) } }), 9, `${meta}: an older distance in one value`); }
  const text = set(built('heading', { styles: { margin: v('30px 10px'), marginLeft: px(3) } }), { styles: { marginTop: px(50) } }).node; assert.deepEqual([text.wrapper.marginBottom, text.styles.marginBottom, text.styles.marginLeft, text.styles.marginRight], [px(30), undefined, px(3), px(10)]);
  const mixed = set(built('form', { styles: { marginTop: px(1) }, mobileStyles: { marginTop: { value: 2, unit: 'em' } }, wrapper: { marginTop: px(6) } }), { styles: { marginTop: px(50) } }).node; assert.deepEqual(mixed.mobileWrapper.marginTop, v('calc(2em + 6px)'));
});
test('a value that stood nowhere goes before the first device block that has one, and else into the last rule', () => {
  const sheet = `${P} .cx-1{color:red}${MOBILE_QUERY}{${P} .cx-1{padding-top:5px}}${P} .cx-1{opacity:1}`; assert.equal(mergeCss(sheet, `${P} .cx-1{padding-top:9px}`), `${P} .cx-1{color:red;padding-top:9px}${MOBILE_QUERY}{${P} .cx-1{padding-top:5px}}${P} .cx-1{opacity:1}`); assert.equal(mergeCss(sheet, `${P} .cx-1{left:9px}`), sheet.replace('opacity:1', 'opacity:1;left:9px'));
});

for (const meta of KINDS) test(`${meta}: a new distance does not add to an older one, on any width`, () => {
  const isText = TEXT_KINDS.has(meta); const at = (r, side, w) => sum(shown(r.sheet, isText, side, w));
  for (const side of ['marginTop', 'marginLeft']) {
    const page = built(meta, { styles: { [side]: px(30) }, mobileStyles: { [side]: px(20) }, tabletStyles: { [side]: px(25) } }); const all = set(page, { styles: { [side]: px(50) } });
    assert.deepEqual([1280, 900, 390].map((w) => at(all, kebab(side), w)), [50, 25, 20], `${side}\n${all.sheet}`); assert.deepEqual([all.node.wrapper[side], all.node.mobileWrapper[side], all.node.tabletWrapper[side]], [px(50), px(20), px(25)]);
    const phone = set(page, { mobileStyles: { [side]: px(7) } }); assert.equal(at(phone, kebab(side), 390), 7); assert.equal(at(phone, kebab(side), 1280), at({ sheet: page.sections[0].general.sectionStyles }, kebab(side), 1280), 'the desktop stays');
  }
});
for (const meta of ['heading', 'form', 'button']) test(`${meta}: a stored margin in one value is split when one side of it moves`, () => {
  const isText = TEXT_KINDS.has(meta); const page = built(meta, { styles: { margin: v('30px 10px') } }); const was = page.sections[0].general.sectionStyles; const r = set(page, { styles: { marginTop: px(50) } });
  assert.equal(sum(shown(r.sheet, isText, 'margin-top', 1280)), 50, r.sheet); for (const side of ['margin-left', 'margin-right', 'margin-bottom']) assert.equal(sum(shown(r.sheet, isText, side, 1280)), sum(shown(was, isText, side, 1280)), `${side}: nobody named it`);
  assert.equal(r.node.styles.margin, undefined); assert.deepEqual(r.node.wrapper.marginTop, px(50)); const phone = set(built(meta, { mobileStyles: { margin: v('6px 7px') } }), { mobileStyles: { marginTop: px(9) } }); assert.deepEqual(['margin-top', 'margin-left'].map((s) => sum(shown(phone.sheet, isText, s, 390))), [9, 7], phone.sheet);
});

const AUTO = { marginLeft: v('auto'), marginRight: v('auto') };
for (const meta of ['form', 'video', 'custom-code', 'divider', 'heading']) test(`${meta}: auto margins on an element with a width from an older build: the box lets go of it`, () => {
  for (const width of [px(400), { value: 50, unit: '%' }]) for (const named of [AUTO, { margin: v('0 auto') }]) { const { sheet, changed } = set(built(meta, { styles: { width } }), { styles: named }); const isText = TEXT_KINDS.has(meta); if (!isText) assert.equal(valueIn(sheet, `${P} .x-1`, 'width'), undefined, sheet); const now = (p) => shown(sheet, isText, p, 1280).el; assert.deepEqual([now('margin-left'), now('margin-right'), now('width')], ['auto', 'auto', `${width.value}${width.unit}`]); assert.equal(changed.some((x) => /auto shows nothing/.test(x)), false); assert.equal(changed.some((x) => /the width is 50% of the column now; an older version/.test(x)), width.unit === '%' && !isText); }
  const phone = set(built(meta, { styles: { width: px(400) } }), { mobileStyles: AUTO }); if (!TEXT_KINDS.has(meta)) { assert.equal(valueIn(phone.sheet, `${P} .x-1`, 'width'), '400px', 'the desktop stays'); assert.equal(valueIn(phone.sheet, `${P} .x-1`, 'width', MOBILE_QUERY), 'unset'); }
});

const pct = (value) => ({ value, unit: '%' }); const boxOf = (r, key, query) => valueIn(r.sheet, `${P} .x-1`, key, query);
const TWICE = /the width is \d+% of the column now(?: on a (phone|tablet))?; an older version of this tool counted the percentage twice/;
for (const meta of ['button', 'image', 'qr-code']) test(`${meta}: a new place on an element with a width from an older build: the box lets go of it`, () => {
  for (const width of [px(400), pct(50)]) for (const key of ['width', 'maxWidth']) for (const named of [{ textAlign: v('center') }, { textAlign: v('right') }, AUTO, { margin: v('0 auto') }, { marginLeft: v('auto') }]) {
    const page = built(meta, { styles: { [key]: width } }); const what = `${key} ${JSON.stringify(named)}`; const wide = set(page, { styles: named }); assert.equal(boxOf(wide, kebab(key)), undefined, `${what}\n${wide.sheet}`); assert.deepEqual(wide.node.styles[key], width, what);
    const half = wide.changed.filter((x) => /an older version/.test(x)); if (width.unit === '%' && meta !== 'qr-code') { assert.equal(half.length, 1, what); assert.match(half[0], key === 'width' ? TWICE : /the maximum width is 50% of the column now;/); } else assert.deepEqual(half, meta === 'image' && key === 'width' ? ['note: the picture is 400px wide now, as its width says; an older version of this tool took its padding off that'] : []);
    for (const [layer, query, where] of [['mobileStyles', MOBILE_QUERY, 'phone'], ['tabletStyles', TABLET_QUERY, 'tablet']]) { const one = set(page, { [layer]: named }); assert.equal(boxOf(one, kebab(key)), `${width.value}${width.unit}`, 'the desktop stays'); assert.equal(boxOf(one, kebab(key), query), 'unset', `${what} ${where}\n${one.sheet}`); const said = one.changed.filter((x) => /an older version/.test(x)); assert.equal(said.length, width.unit === '%' && meta !== 'qr-code' ? 1 : 0); if (said.length) assert.match(said[0], new RegExp(`now on a ${where};`)); assert.deepEqual(set(one.page, { [layer]: named }).changed.filter((x) => /an older version/.test(x)), [], 'once'); }
  }
  const place = (r) => (meta === 'button' ? r.node.wrapper : r.node.styles).textAlign; const p = set(built(meta, { styles: { width: pct(50) } }), { styles: AUTO }); assert.deepEqual(place(p), v('center'));
  const other = set(built(meta, { styles: { width: px(400), color: v('#010101') } }), { styles: { color: v('#020202') } }); assert.equal(boxOf(other, 'width'), '400px', 'a call that names no place'); if (meta === 'button') assert.equal(boxOf(set(built(meta, { styles: { width: px(400) } }), { wrapper: { textAlign: v('right') } }), 'width'), undefined, 'the place of a button on its wrapper');
});
test('a drawing with a width in percent or a maxWidth and auto margins stands where they say, on a new page and on an older one', () => {
  for (const width of [{ width: pct(50) }, { maxWidth: pct(50) }, { maxWidth: px(300) }]) for (const named of [AUTO, { margin: v('0 auto') }]) { const r = set(built('svg', { styles: width }), { styles: named }); assert.deepEqual([r.node.styles.marginLeft, r.node.styles.marginRight], [v('auto'), v('auto')]); assert.equal(boxOf(r, kebab(Object.keys(width)[0])), undefined); assert.deepEqual([shown(r.sheet, false, 'margin-left', 1280).el, shown(r.sheet, false, 'margin-right', 390).el], ['auto', 'auto'], r.sheet); }
});
test('a width in percent after auto margins counts from the column, not from a box that shrinks', () => {
  const old = set(built('button', { styles: { width: pct(50) } }), { wrapper: AUTO }); assert.equal(boxOf(old, 'width'), undefined, old.sheet); assert.deepEqual(old.node.wrapper.textAlign, v('center')); assert.match(old.changed.filter((x) => /older version/.test(x)).join(), TWICE);
  const page = set(built('button', {}), { styles: AUTO }).page; const r = set(page, { styles: { width: pct(30) } }); assert.deepEqual([r.node.wrapper.marginLeft, r.node.wrapper.textAlign, r.node.styles.width], [px(0), v('center'), pct(30)]); assert.deepEqual([shown(r.sheet, false, 'margin-left', 1280).box, shown(r.sheet, false, 'text-align', 1280).box], ['0px', 'center']); assert.ok(r.changed.includes('wrapper.marginLeft → wrapper.textAlign'), JSON.stringify(r.changed));
});
test('a short name and its part in one call: the part decides, in the sheet and in the node, on every width', () => {
  for (const meta of ['button', 'heading']) for (const from of [{}, { paddingTop: px(3) }, { padding: px(3) }]) for (const named of [{ paddingTop: px(30), padding: v('10px 20px') }, { padding: v('10px 20px'), paddingTop: px(30) }]) for (const layer of ['styles', 'mobileStyles']) {
    const r = set(built(meta, { [layer]: from }), { [layer]: named }); const w = layer === 'styles' ? 1280 : 390; assert.deepEqual(['padding-top', 'padding-left'].map((side) => shown(r.sheet, meta === 'heading', side, w).el), ['30px', '20px'], r.sheet); assert.ok(Object.keys(r.node[layer]).indexOf('padding') < Object.keys(r.node[layer]).indexOf('paddingTop'), 'the page builder compiles key after key');
  }
  const later = set(built('button', { styles: { paddingTop: px(3), padding: px(9) } }), { styles: { paddingTop: px(30) } }); assert.deepEqual(Object.keys(later.node.styles).slice(-2), ['padding', 'paddingTop']); const one = set(later.page, { styles: { padding: px(7) } }); assert.deepEqual(Object.keys(one.node.styles).slice(-2), ['paddingTop', 'padding']);
});

test('a border where the class shows one side only, and a border for the phone where there is none: a sentence', () => {
  const FRAME = { borderWidth: px(2), borderStyle: v('solid'), borderColor: v('red') }; const section = (cls, o) => { const { report, errors, pageData } = applyPageEdits({ sections: [{ id: 's', metaData: { id: 's', type: 'section', meta: 'section', child: [], class: { borders: v(cls) }, styles: {}, wrapper: {}, extra: {} }, elements: [], general: { sectionStyles: '' } }] }, [{ op: 'set', nodeId: 's', ...o }]); assert.deepEqual(errors, [], JSON.stringify(report)); return { notes: report[0].changed.filter((x) => x.startsWith('note')).join(), cls: pageData.sections[0].metaData.class.borders.value }; };
  assert.match(section('borderBottom', { styles: FRAME }).notes, /this section shows only its bottom border/); assert.match(section('borderTop', { styles: { border: v('2px solid red') } }).notes, /only its top border/); assert.equal(section('borderBottom', { styles: FRAME }).cls, 'borderBottom'); assert.equal(section('borderBottom', { styles: { borderColor: v('red') } }).notes, ''); assert.equal(section('borderFull', { styles: FRAME }).notes, '');
  assert.match(section('noBorder', { mobileStyles: { borderWidth: px(2) } }).notes, /mobileStyles\.borderWidth shows nothing: this section has no border/); assert.equal(section('borderFull', { mobileStyles: { borderWidth: px(2) } }).notes, '');
});
