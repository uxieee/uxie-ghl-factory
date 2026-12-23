// A set never makes an element narrower than 40 px, or than the width that the call asks for (bl-1096).
// Older versions wrote the width and the auto margins of an element on the box around it too. A box with auto margins is only as wide as what stands
// in it, so a percentage in it counts from nothing: a video became invisible. Here each kind is built in each old form, and one value is set.
import { test } from 'node:test'; import assert from 'node:assert/strict';
import { applyPageEdits } from '../core/page-edit.mjs'; import { elementSizeCss } from '../core/funnel-pages.mjs';
import { marginOf, placeStyles } from '../core/style-place.mjs'; import { MOBILE_QUERY, PAGE_SCOPE, TABLET_QUERY, TEXT_KINDS, cssValue, nodeLayerCss } from '../core/style-layer.mjs';
import { marginIn, mergeCss, valueIn } from '../core/css-merge.mjs'; import { findBrowser, lookOf } from './helpers/page-look.mjs'; import { ALIGNED, AUTO, KINDS, LOOSE, OWN, kebab, px, v } from './helpers/style-shows.mjs';

const pct = (value) => ({ value, unit: '%' }); const BROWSER = findBrowser(); const NEEDS = { skip: BROWSER ? false : 'SKIPPED: no Chrome or Chromium on this machine, so nobody measured a width (PAGE_LOOK_BROWSER names one)' };
const WIDTHS = [{}, { width: px(300) }, { width: pct(50) }, { width: pct(100) }, { maxWidth: px(300) }, { maxWidth: pct(50) }, { width: pct(100), maxWidth: px(300) }]; const PHONE = { mobileStyles: { width: pct(100) } };
const SHORT = { margin: v('0 auto') }; const LEFT = { marginLeft: v('auto') };
/** Where the auto margins stand: with the styles, on the element and on the box (up to 1.50.0); on the box alone; in the map of the wrapper; as the version before this one built it. */
const FORMS = { 'no auto margins': (s) => old(s), 'auto in the styles': (s) => old({ ...s, ...AUTO }), 'auto in one value': (s) => old({ ...s, ...SHORT }), 'auto on one side': (s) => old({ ...s, ...LEFT }), 'auto in the CSS of the box': (s) => { const o = old({ ...s, ...AUTO }); return { ...o, styles: s }; },
  'auto in the wrapper': (s) => ({ ...old(s), wrapper: { ...OWN, ...AUTO } }), 'a build of 1.51': (s, meta) => { const { maps } = placeStyles(meta, { styles: { ...s, ...AUTO } }); return { ...maps, wrapper: { ...OWN, ...maps.wrapper }, onBox: {} }; } };
const old = (styles) => ({ styles, onBox: styles, wrapper: OWN });
const SETS = [{ width: px(200) }, { width: pct(40) }, { width: pct(100) }, { width: v('auto') }, { width: v('') }, { width: v('calc(100% - 40px)') }, { maxWidth: px(200) }, { maxWidth: pct(40) }, { margin: v('0 auto') }, { marginLeft: px(0) }, { marginRight: v('auto') }, { textAlign: v('left') }, { textAlign: v('center') }, { textAlign: v('right') }].map((styles) => ({ styles }));
const ON_PHONE = [{ width: pct(80) }, { textAlign: v('right') }, { margin: v('0 auto') }].map((mobileStyles) => ({ mobileStyles }));

const lines = (map) => Object.entries(map).map(([k, x]) => `${kebab(k)}:${cssValue(x)}`).join(';');
function pageOfOld(meta, form, width, more = {}) {
  const { onBox, ...maps } = FORMS[form](width, meta); const node = { id: 'x-1', type: 'element', meta, child: [], class: { borders: v('noBorder') }, ...maps, ...more, extra: { nodeId: 'cx-1', text: v(TEXT_KINDS.has(meta) ? '<h2>Our work for you</h2>' : 'Book a call') } };
  const rest = Object.keys(onBox).length ? `.${PAGE_SCOPE} .x-1{${lines(onBox)}}` : ''; return { sections: [{ id: 's', metaData: { id: 's', child: ['x-1'] }, elements: [node], general: { sectionStyles: nodeLayerCss(node) + rest } }] };
}
const set = (page, named) => { const { pageData, report, errors } = applyPageEdits(structuredClone(page), [{ op: 'set', nodeId: 'x-1', ...structuredClone(named) }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, [], JSON.stringify(report)); return { page: pageData, notes: report[0].changed.filter((x) => x.startsWith('note: ')) }; };
const CASES = KINDS.flatMap((meta) => [...WIDTHS.map((width) => [width]), [{ width: px(300) }, PHONE]].flatMap(([width, more]) => Object.keys(FORMS).map((form) => ({ meta, width, more, form }))));

/** Each different sheet once: most kinds are built alike. */
function measured(pages) {
  const shape = (meta) => (TEXT_KINDS.has(meta) ? 'text' : ['button', 'image'].includes(meta) ? meta : ['svg', 'qr-code'].includes(meta) ? 'drawing' : 'other'); const keyOf = (page) => `${shape(page.sections[0].elements[0].meta)} ${page.sections[0].general.sectionStyles}`;
  const keys = [...new Set(pages.map(keyOf))]; const first = new Map(pages.map((page) => [keyOf(page), page]).reverse());
  const look = lookOf({ sections: keys.map((key, i) => JSON.parse(JSON.stringify(first.get(key).sections[0]).replaceAll('x-1', `x-${i}q`))) }, [1280, 390], BROWSER); return (page, width) => look[width][keys.indexOf(keyOf(page))][0];
}
const asPx = (value, column) => { const text = cssValue(value); return text === undefined || /^(auto|none)$/.test(text) ? undefined : /^calc/.test(text) ? column - 40 : text.endsWith('%') ? (parseFloat(text) / 100) * column : parseFloat(text); };
const effective = (node, named, key, isPhone) => [...(isPhone ? [named.mobileStyles, node.mobileStyles] : []), named.styles, node.styles].map((map) => map?.[key]).find((x) => x !== undefined);

test('a set never makes an element narrower than 40 px, or than what it asks for: each kind, each old form', NEEDS, () => {
  const all = CASES.flatMap((c) => { const page = pageOfOld(c.meta, c.form, c.width, c.more); return [...SETS, ...ON_PHONE].map((named) => ({ ...c, named, page, ...(({ page: after, notes }) => ({ after, notes }))(set(page, named)) })); });
  const at = measured(all.flatMap(({ page, after }) => [page, after])); const wrong = [];
  for (const { meta, form, width, more, named, page, after, notes } of all) for (const screen of [1280, 390]) {
    const [was, is] = [at(page, screen), at(after, screen)]; const isPhone = screen === 390; const styles = { ...named.styles, ...(isPhone ? named.mobileStyles : {}) }; const key = Object.keys(styles)[0]; const node = page.sections[0].elements[0]; const say = (what) => wrong.push(`${meta}, ${form}, ${JSON.stringify({ ...width, ...more })}, ${JSON.stringify(named)}, ${screen}: ${what}; el ${JSON.stringify(is.el)}, before ${JSON.stringify(was.el)} ${notes.join(' ')}`);
    // An alignment does nothing to the box of these kinds, and a call for the phone nothing to the desktop.
    const isIdle = !key || (key === 'textAlign' && !ALIGNED.includes(meta)); if (is.el.w < Math.min(40, isIdle ? was.el.w : 40)) say('narrower than 40'); if (isIdle) continue;
    const isWidth = /[wW]idth/.test(key); const most = asPx(effective(node, named, 'maxWidth', isPhone), is.column) ?? Infinity; const isBlock = ['image', 'qr-code'].includes(meta) && most < Infinity;   // the maxWidth is on the block around a picture, and a percentage counts from that block
    const wanted = asPx(effective(node, named, 'width', isPhone), isBlock ? Math.min(most, is.column) : is.column);
    // The width of a QR code stands in no rule of ours: the page builder writes it, and the answer says so.
    if (isWidth && meta !== 'qr-code' && (wanted !== undefined || (!LOOSE.includes(meta) && !TEXT_KINDS.has(meta) && most < Infinity)) && is.el.w < Math.min(wanted ?? is.column, most, ...(isPhone && meta === 'image' ? [is.column] : [])) - 1.5) say(`narrower than ${wanted} / ${most}`);
    if (key === 'textAlign' && !notes.some((note) => note.includes('textAlign does not move'))) { const place = { left: is.el.x, right: is.column - is.el.x - is.el.w, center: (is.column - is.el.w) / 2 - is.el.x }[cssValue(styles.textAlign)]; if (is.el.w <= is.column && Math.abs(place) > 1.5) say(`not ${cssValue(styles.textAlign)}`); }
    // Who names a width alone keeps the place in the middle.
    if (isWidth && /styles|one value|1\.51|wrapper/.test(form) && !/one side/.test(form) && !isBlock && is.el.w < is.column && Math.abs((is.column - is.el.w) / 2 - is.el.x) > 1.5) say('not in the middle');
  }
  assert.equal(wrong.length, 0, `${wrong.length} of ${all.length * 2}\n${wrong.slice(0, 40).join('\n')}`);
});

// The same without a browser: no box with auto margins around a width that counts from it, and none around a video or a form that has no width of its own.
test('after a new width, margin or alignment no box keeps auto margins around a percentage', () => {
  const BOX = `.${PAGE_SCOPE} .x-1`; const EL = `.${PAGE_SCOPE} .cx-1`; const IMG = `${BOX} .image-container img`; const wrong = [];
  for (const c of CASES) if (!TEXT_KINDS.has(c.meta)) { const page = pageOfOld(c.meta, c.form, c.width, c.more); for (const named of [...SETS, ...ON_PHONE]) {
    const isPlacing = ALIGNED.includes(c.meta) || !Object.values(named)[0].textAlign; if (!isPlacing) continue; const sheet = set(page, named).page.sections[0].general.sectionStyles;
    for (const query of named.styles ? [undefined, TABLET_QUERY, MOBILE_QUERY] : [MOBILE_QUERY]) {
      const at = (read, selector, prop) => (query && read(sheet, selector, prop, query)) ?? read(sheet, selector, prop); const isAuto = ['left', 'right'].some((side) => at(marginIn, BOX, side) === 'auto'); if (!isAuto) continue;
      const width = at(valueIn, c.meta === 'image' ? IMG : EL, 'width'); const most = at(valueIn, EL, 'max-width'); if (/%/.test(`${width} ${most}`) || (!LOOSE.includes(c.meta) && !/^\d/.test(width ?? ''))) wrong.push(`${c.meta}, ${c.form}, ${JSON.stringify({ ...c.width, ...c.more })}, ${JSON.stringify(named)}, ${query ?? 'all'}: ${width} / ${most}`); } } }
  assert.equal(wrong.length, 0, `${wrong.length}\n${wrong.slice(0, 40).join('\n')}`);
});
test('what goes where: the box gets 0, a video its own auto margins, a button or a picture the alignment', () => {
  const after = (meta, form, width, styles) => { const r = set(pageOfOld(meta, form, width), { styles }); const node = r.page.sections[0].elements[0]; return { ...r, node, box: ['left', 'right'].map((side) => marginIn(r.page.sections[0].general.sectionStyles, `.${PAGE_SCOPE} .x-1`, side)) }; }; const zero = ['0px', '0px'];
  for (const form of ['auto in the styles', 'auto in one value', 'auto in the CSS of the box']) { const video = after('video', form, { width: px(300) }, { width: pct(40) }); assert.deepEqual([video.box, video.node.styles.marginLeft, video.node.styles.marginRight], [zero, v('auto'), v('auto')], form);
    const button = after('button', form, { width: px(300) }, { width: pct(40) }); assert.deepEqual([button.box, button.node.wrapper.textAlign], [zero, v('center')], form); assert.ok(!/auto/.test(JSON.stringify([button.node.styles, button.node.wrapper])), 'no map keeps what the box lost'); }
  const right = after('button', 'auto in the styles', { width: pct(50) }, { textAlign: v('right') }); assert.deepEqual([right.box, right.node.wrapper.textAlign], [zero, v('right')]); assert.match(right.notes.join(), /the width is 50% of the column now/);
  assert.deepEqual(after('image', 'auto in the wrapper', { width: px(300) }, { textAlign: v('left') }).box, zero); assert.deepEqual(after('form', 'auto in the styles', { width: px(300) }, { width: px(500) }).box, ['auto', 'auto'], 'a width in px needs no change');
  const most = after('image', 'auto in the styles', { width: px(200), maxWidth: px(300) }, { textAlign: v('right') }); assert.deepEqual([most.box, most.notes.filter((x) => /textAlign does not move a picture that has a maxWidth/.test(x)).length], [['auto', 'auto'], 1]);
});
test('a value behind which the short name stands is not there: it is written', () => assert.equal(mergeCss('.a{margin-left:0}.a{margin:0 auto}', '.a{margin-left:0}'), '.a{margin:0 auto;margin-left:0}'));
