// A set writes the values that it names, on the element, in the place of the old ones (bl-490, bl-1103, bl-1249, bl-1093).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPageEdits } from '../core/page-edit.mjs';
import { elementSizeCss } from '../core/funnel-pages.mjs';
import { effectiveDecls } from './helpers/effective-decls.mjs';

const v = (value, unit) => (unit ? { value, unit } : { value }); const P = '.hl_page-preview--content';
const PHONE = '@media screen and (min-width:0px) and (max-width:767px)'; const DESKTOP = '@media screen and (min-width:768px) and (max-width:10000px)';
const el = (meta, id, more = {}) => ({ id, type: 'element', meta, child: [], wrapper: { marginTop: v(0, 'px'), textAlign: v('center') }, tabletStyles: {}, mobileStyles: {}, tabletWrapper: {}, mobileWrapper: {}, customCss: [], ...more, extra: { nodeId: `c${id}`, ...more.extra } });
// As the page builder leaves it: one minified sheet, and elements with the same values stand in one rule.
const SHEET = `${P} .button-a,${P} .image-b{margin-top:0;text-align:center}${P} .cbutton-a,${P} .cbutton-z{background-color:var(--red);color:#fff;padding:10px 20px;border-radius:4px}${P} .image-b .image-container img{border-radius:0}${P} .cimage-b{padding:10px}.button-a .button-icon-end:before{content:"\uF061";font-family:"Font Awesome 5 Free";font-weight:700}${DESKTOP}{.button-a .button-icon-end,.button-a .main-heading-button{font-size:18px;font-weight:700}}${PHONE}{${P} .cimage-b{padding:0}.button-a .main-heading-button{font-size:14px;font-weight:700}}`;
const button = (id) => el('button', id, { styles: { backgroundColor: v('var(--red)'), color: v('#fff'), secondaryColor: v('#fff'), paddingTop: v(10, 'px'), paddingLeft: v(20, 'px'), borderRadius: v(4, 'px') }, extra: { desktopFontSize: v(18, 'px'), mobileFontSize: v(14, 'px'), iconStart: v({ name: '', unicode: '', fontFamily: '' }), iconEnd: v({ name: 'arrow-right', unicode: 'f061', fontFamily: 'Font Awesome 5 Free' }) } });
const image = el('image', 'image-b', { styles: { paddingTop: v(10, 'px'), paddingBottom: v(10, 'px'), paddingLeft: v(10, 'px'), paddingRight: v(10, 'px') }, mobileStyles: { paddingTop: v(0, 'px') } });
const page = (sheet = SHEET) => ({ sections: [{ id: 'section-1', metaData: { id: 'section-1', child: ['col-1'] }, elements: [{ id: 'col-1', type: 'col', meta: 'col', child: ['button-a', 'button-z', 'image-b'], extra: {} }, button('button-a'), button('button-z'), structuredClone(image)], general: { sectionStyles: sheet } }] });
const set = (o, sheet) => { const { pageData, report, errors } = applyPageEdits(page(sheet), [{ op: 'set', ...o }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, [], JSON.stringify(report)); return { css: pageData.sections[0].general.sectionStyles, changed: report[0].changed }; };

test('bl-1103: a corner radius for a picture goes on the picture, and nothing else is written', () => {
  const { css } = set({ nodeId: 'image-b', styles: { borderRadius: v(8, 'px') } }); assert.equal(css, SHEET.replace('img{border-radius:0}', 'img{border-radius:8px}'));
});

test('bl-490: a colour of a button replaces the old one, on the button; its neighbour with the same rule keeps its own', () => {
  const { css } = set({ nodeId: 'button-a', styles: { backgroundColor: v('blue'), paddingTop: v(16, 'px') } });
  assert.ok(css.includes(`${P} .cbutton-z{background-color:var(--red);color:#fff;padding:10px 20px;border-radius:4px}${P} .cbutton-a{color:#fff;padding:10px 20px;border-radius:4px;background-color:blue;padding-top:16px}`), css); assert.equal(css.split(`${P} .button-a`).length, 2, 'nothing new on the box around it');
  assert.ok(css.indexOf('.cbutton-a{') < css.indexOf('@media'), 'the rules for devices still win');
});

test('what a set of an older version wrote on the box around the element goes with the value; the box keeps its own', () => {
  const old = `${SHEET}${P} .button-a{background-color:var(--red);color:#fff;text-align:center;padding-top:10px}`; const { css } = set({ nodeId: 'button-a', styles: { backgroundColor: v('blue'), paddingTop: v(16, 'px') } }, old);
  assert.ok(css.endsWith(`${P} .button-a{color:#fff;text-align:center}`), css.slice(-200)); assert.equal(css.includes('background-color:var(--red);color:#fff;text-align'), false);
  // A value of the box that is not the old one of the element belongs to the box.
  assert.ok(set({ nodeId: 'button-a', styles: { backgroundColor: v('blue') } }, `${SHEET}${P} .button-a{background-color:#eee}`).css.endsWith(`${P} .button-a{background-color:#eee}`));
});

test('bl-1249: an icon that is taken away leaves no rule, a new one replaces the old one', () => {
  const none = v({ name: '', unicode: '', fontFamily: '' }); const { css } = set({ nodeId: 'button-a', extra: { iconEnd: none } }); assert.equal(css.includes(':before'), false); assert.ok(css.includes('.button-a .button-icon-end,.button-a .main-heading-button{font-size:18px'), 'its size stays');
  assert.equal(set({ nodeId: 'button-a', extra: { iconEnd: none } }, SHEET.replace('end:before', 'end::before')).css.includes(':before'), false, 'the older spelling too');
  const other = set({ nodeId: 'button-a', extra: { iconStart: v({ name: 'star', unicode: 'f005', fontFamily: 'Font Awesome 5 Free' }), iconEnd: v({ name: 'bolt', unicode: 'f0e7', fontFamily: 'Font Awesome 5 Free' }) } }).css; assert.deepEqual(effectiveDecls(other).filter((d) => d.includes('icon-end:before')).map((d) => d.split('|')[2]), ['content:"\\f0e7"', 'font-family:"Font Awesome 5 Free"', 'font-weight:bold']); assert.match(other, /\.button-a \.button-icon-start:before\{content:"\\f005"/); assert.equal(other.includes('\uF061'), false);
  const svg = set({ nodeId: 'button-a', extra: { iconEnd: v({ name: 'my-icon', svg: '<svg/>' }) } }); assert.match(svg.changed.join(), /icon iconEnd after the next save in the page builder/); assert.equal(svg.css.includes(':before'), false);
});

test('bl-1093: a value for the phone replaces the one for the phone; the others stay', () => {
  const { css } = set({ nodeId: 'image-b', mobileStyles: { paddingTop: v(3, 'px') } }); assert.equal(css, SHEET.replace(`${P} .cimage-b{padding:0}`, `${P} .cimage-b{padding:0;padding-top:3px}`));
  const wide = set({ nodeId: 'image-b', styles: { paddingTop: v(30, 'px') } }).css; assert.equal(wide, SHEET.replace(`${P} .cimage-b{padding:10px}`, `${P} .cimage-b{padding:10px;padding-top:30px}`), 'the phone keeps its 0');
});

test('a size changes only that size; an empty value takes the old one away', () => {
  const { css } = set({ nodeId: 'button-a', extra: { mobileFontSize: v(12, 'px') } }); assert.ok(css.includes('.button-a .main-heading-button{font-weight:700;font-size:12px}'), css); assert.ok(css.includes(`${DESKTOP}{.button-a .button-icon-end,.button-a .main-heading-button{font-size:18px;font-weight:700}}`)); assert.equal(css.includes('undefined'), false);
  const gone = set({ nodeId: 'button-a', styles: { paddingLeft: v(''), borderRadius: v('') } }).css; assert.deepEqual(effectiveDecls(gone).filter((d) => d.startsWith(`|${P} .cbutton-a|`)).map((d) => d.split('|')[2]), ['background-color:var(--red)', 'color:#fff', 'padding-bottom:10px', 'padding-right:20px', 'padding-top:10px']); assert.ok(gone.includes(`${P} .cbutton-z{background-color:var(--red);color:#fff;padding:10px 20px;border-radius:4px}`));
});

test('a value that no rule shows is named', () => {
  const data = page(); data.sections[0].elements.push(el('heading', 'heading-h', { styles: {} })); const { report } = applyPageEdits(data, [{ op: 'set', nodeId: 'heading-h', styles: { marginTop: v(5, 'px'), linkTextColor: v('red'), color: v('blue') } }], { compileSizes: elementSizeCss });
  assert.match(report[0].changed.join(' | '), /styles\.marginTop shows nothing on a heading; use wrapper\.marginTop/); assert.match(report[0].changed.join(' | '), /see styles\.linkTextColor of a heading after the next save/); assert.doesNotMatch(report[0].changed.join(' | '), /note: .*styles\.color/);
});

test('the edges: a value of the box, a column, the small text of a button, a colour of the icon, no background, a width', () => {
  const sheet = `${SHEET}${P} .col-1{padding-top:10px;color:red}`; const at = (o, more = {}) => { const data = page(sheet); const n = data.sections[0].elements.find((e) => e.id === o.nodeId); for (const [k, x] of Object.entries(more)) n[k] = { ...n[k], ...x }; const { pageData, errors } = applyPageEdits(data, [{ op: 'set', ...o }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, []); return pageData.sections[0].general.sectionStyles; };
  assert.ok(at({ nodeId: 'button-a', styles: { textAlign: v('left') } }, { styles: { textAlign: v('center') } }).includes(`${P} .button-a,${P} .image-b{margin-top:0;text-align:center}`), 'the box has this value itself');
  assert.equal(at({ nodeId: 'col-1', styles: { paddingTop: v(10, 'px') } }, { styles: { paddingTop: v(10, 'px') }, extra: { elementVersion: v(2) } }), sheet, 'the same value: nothing changes');
  const sub = { extra: { subTextDesktopFontSize: v(15, 'px'), subTextMobileFontSize: v(15, 'px') } }; assert.equal(at({ nodeId: 'button-a', extra: { desktopFontSize: v(30, 'px') } }, sub).includes('sub-heading'), false); assert.ok(at({ nodeId: 'button-a', extra: { subTextMobileFontSize: v(9, 'px') } }, sub).includes('.button-a .sub-heading-button{font-size:9px}'));
  assert.equal(at({ nodeId: 'button-a', styles: { fontWeight: v('bold') } }).includes('undefined'), false); assert.match(at({ nodeId: 'button-a', styles: { iconColor: v('green') } }), /icon-end:before\{[^}]*color:green/);
  const dark = `${P} .cimage-b{background:black}`; assert.equal(applyPageEdits(page(SHEET + dark), [{ op: 'set', nodeId: 'image-b', styles: { background: v('none') } }]).pageData.sections[0].general.sectionStyles, SHEET);
  const wide = at({ nodeId: 'button-a', wrapper: { width: v(50, '%') } }); assert.match(wide, /\.button-a\{margin-top:0;text-align:center;width:50%;flex:0 0 auto!important\}/); const back = applyPageEdits(page(wide), [{ op: 'set', nodeId: 'button-a', wrapper: { width: v('auto') } }]).pageData.sections[0].general.sectionStyles; assert.match(back, /\.button-a\{margin-top:0;text-align:center;width:auto\}/);
});
