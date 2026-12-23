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

test('the box shows the old value of the element and has a value of its own: its own comes back, and a new distance goes there', () => {
  // what build_funnel_page makes: width and margin in the wrapper map, and the style of the element on the box
  const own = { wrapper: { marginTop: v(0, 'px'), width: v('auto'), height: v('auto') } }; const data = page(`${SHEET}${P} .image-b{width:300px;margin-top:30px;height:200px}`);
  Object.assign(data.sections[0].elements.find((e) => e.id === 'image-b'), own, { styles: { width: v(300, 'px'), marginTop: v(30, 'px'), height: v(200, 'px') } });
  const { pageData, errors } = applyPageEdits(data, [{ op: 'set', nodeId: 'image-b', styles: { width: v(500, 'px'), marginTop: v(50, 'px') } }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, []); const css = pageData.sections[0].general.sectionStyles;
  assert.ok(css.endsWith(`${P} .image-b{height:200px;width:auto;margin-top:50px}`), css.slice(-160)); assert.match(css, /\.image-container img\{[^}]*width:500px/); assert.doesNotMatch(css, /\.cimage-b\{[^}]*margin-top/, 'a distance stands on the box, once');
  // a box of its own width keeps that one, and a heading has its box elsewhere
  const wide = structuredClone(data); wide.sections[0].elements.find((e) => e.id === 'image-b').wrapper.width = v(80, '%'); assert.match(applyPageEdits(wide, [{ op: 'set', nodeId: 'image-b', styles: { width: v(500, 'px') } }], { compileSizes: elementSizeCss }).pageData.sections[0].general.sectionStyles, /\.image-b\{margin-top:30px;height:200px;width:80%;flex:0 0 auto!important\}$/);
  const text = page(`${P} .heading-h{color:red;padding-top:9px}`); text.sections[0].elements.push(el('heading', 'heading-h', { wrapper: { paddingTop: v(4, 'px') }, styles: { color: v('red'), paddingTop: v(9, 'px') } })); assert.equal(applyPageEdits(text, [{ op: 'set', nodeId: 'heading-h', styles: { paddingTop: v(20, 'px') } }], { compileSizes: elementSizeCss }).pageData.sections[0].general.sectionStyles, `${P} .heading-h{color:red}${P} .cheading-h{padding-top:20px}`);
});

test('a value for the phone, and an older version left the one for all widths on the box: the box lets go on the phone only', () => {
  // the styles of the element on its box, as our own older versions wrote them; the wrapper map says nothing about padding, and has a margin of its own
  const box = `${P} .image-b{margin-top:0;text-align:center;padding-top:30px;background-color:green;border-radius:9px;width:300px;height:7px}`; const styles = { paddingTop: v(30, 'px'), backgroundColor: v('green'), borderRadius: v(9, 'px'), width: v(300, 'px') };
  const at = (ops, sheet = box, more = {}) => { const data = page(sheet); Object.assign(data.sections[0].elements.find((e) => e.id === 'image-b'), { styles, wrapper: { marginTop: v(0, 'px'), width: v('auto') } }, more); const { pageData, errors } = applyPageEdits(data, ops.map((o) => ({ op: 'set', nodeId: 'image-b', ...o })), { compileSizes: elementSizeCss }); assert.deepEqual(errors, []); return pageData.sections[0].general.sectionStyles; };
  const phone = { mobileStyles: { paddingTop: v(3, 'px'), backgroundColor: v('red'), borderRadius: v(1, 'px'), width: v(200, 'px') } }; const css = at([phone]);
  assert.ok(css.startsWith(`${box}${PHONE}{${P} .image-b{padding-top:unset;background-color:unset;border-radius:unset;width:auto}`), css); assert.match(css, /\.cimage-b\{padding-top:3px;background-color:red\}/); assert.match(css, /container img\{border-radius:1px;width:200px\}/);
  assert.ok(at([{ tabletStyles: { paddingTop: v(3, 'px') } }]).includes(`(max-width:1024px){${P} .image-b{padding-top:unset}${P} .cimage-b{padding-top:3px}}`));
  assert.equal(at([phone, phone]), css, 'once is enough');
  // What the page builder wrote on the box stays: a value of the wrapper map, one that is not the style of the element, one for the phone.
  assert.equal(at([{ mobileStyles: { textAlign: v('left'), height: v(5, 'px'), marginTop: v(2, 'px') } }], box, { styles: { ...styles, marginTop: v(0, 'px') } }).includes('.image-b{unset'), false); assert.equal(/unset|\.image-b\{height/.test(at([{ mobileStyles: { height: v(5, 'px'), marginTop: v(2, 'px') } }], box, { styles: { ...styles, marginTop: v(0, 'px') } })), false);
  assert.equal(at([{ mobileStyles: { paddingTop: v(3, 'px') } }], `${box}${PHONE}{${P} .image-b{padding-top:12px}}`, { mobileWrapper: { paddingTop: v(12, 'px') } }), `${box}${PHONE}{${P} .image-b{padding-top:12px}${P} .cimage-b{padding-top:3px}}`);
  const both = box.replace('margin-top:0', 'margin-top:4px'); assert.equal(at([{ mobileStyles: { marginTop: v(2, 'px') } }], both, { styles: { ...styles, marginTop: v(4, 'px') }, wrapper: { marginTop: v(4, 'px') } }), `${both}${PHONE}{${P} .image-b{margin-top:2px}${P} .cimage-b{margin-top:0}}`, 'a distance stands on the box, and the one of the element does not add to it');
  const back = at([phone, { mobileStyles: Object.fromEntries(Object.keys(phone.mobileStyles).map((k) => [k, v('')])) }]); assert.equal(back.includes('unset'), false, back); assert.ok(back.startsWith(box), 'taken away again: the box shows what it showed');
  assert.equal(at([{ mobileStyles: { paddingTop: v('') } }]), box, 'a value that is taken away changes nothing on the box');
  // The next value for all widths, or one for the box, takes that away again.
  const wide = at([phone, { styles: { paddingTop: v(50, 'px') } }]); assert.equal(/padding-top:unset|padding-top:30px/.test(wide), false, wide); assert.match(wide, /border-radius:unset/); assert.match(wide, /\.cimage-b\{padding-top:50px\}/); assert.match(wide, /\.cimage-b\{padding-top:3px;background-color:red\}/);
  const kept = `${box}${PHONE}{${P} .image-b{width:auto;padding-top:12px}}`; assert.ok(at([{ styles: { width: v(500, 'px'), paddingTop: v(50, 'px') } }], kept, { mobileWrapper: { width: v('auto') } }).includes(`${PHONE}{${P} .image-b{width:auto;padding-top:12px}}`), 'a rule for the phone that is not ours stays');
  const own = at([phone, { wrapper: { width: v(80, '%'), paddingTop: v(5, 'px') } }]); assert.match(own, /^[^@]*\.image-b\{[^}]*padding-top:5px/); assert.equal(/width:auto|padding-top:unset/.test(own), false, own);
});

test('the same for a text: its two classes stand on one element, so the value moves to the class that the phone uses; a distance goes to the wrapper, and the older one does not add to it', () => {
  const data = page(`${P} .cheading-h{color:red}${PHONE}{${P} .cheading-h{color:blue}}${P} .heading-h{padding-top:30px;margin-top:9px;color:red}`); data.sections[0].elements.push(el('heading', 'heading-h', { styles: { paddingTop: v(30, 'px'), marginTop: v(9, 'px'), color: v('red') } }));
  const { pageData, errors } = applyPageEdits(data, [{ op: 'set', nodeId: 'heading-h', mobileStyles: { paddingTop: v(3, 'px'), marginTop: v(1, 'px') } }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, []);
  assert.equal(pageData.sections[0].general.sectionStyles, `${P} .cheading-h{color:red;padding-top:30px}${PHONE}{${P} .cheading-h{color:blue;padding-top:3px}${P} #heading-h{margin-top:1px}}${P} .heading-h{margin-top:9px;color:red}${PHONE}{${P} .heading-h{margin-top:0}}`);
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

test('a distance of a text goes to its wrapper, and a value that no rule shows is named', () => {
  const data = page(); data.sections[0].elements.push(el('heading', 'heading-h', { styles: {} })); const { report } = applyPageEdits(data, [{ op: 'set', nodeId: 'heading-h', styles: { marginTop: v(5, 'px'), linkTextColor: v('red'), color: v('blue') } }], { compileSizes: elementSizeCss });
  assert.match(report[0].changed.join(' | '), /styles\.marginTop → wrapper\.marginTop/); assert.match(report[0].changed.join(' | '), /see styles\.linkTextColor of a heading after the next save/); assert.doesNotMatch(report[0].changed.join(' | '), /note: .*styles\.color/);
});

test('the edges: a value of the box, a column, the small text of a button, a colour of the icon, no background, a width', () => {
  const sheet = `${SHEET}${P} .col-1{padding-top:10px;color:red}`; const at = (o, more = {}) => { const data = page(sheet); const n = data.sections[0].elements.find((e) => e.id === o.nodeId); for (const [k, x] of Object.entries(more)) n[k] = { ...n[k], ...x }; const { pageData, errors } = applyPageEdits(data, [{ op: 'set', ...o }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, []); return pageData.sections[0].general.sectionStyles; };
  assert.ok(at({ nodeId: 'button-a', styles: { textAlign: v('left') } }, { styles: { textAlign: v('center') } }).includes(`${P} .image-b{margin-top:0;text-align:center}${P} .button-a{margin-top:0;text-align:left}`), 'the box of a button aligns it');
  assert.equal(at({ nodeId: 'col-1', styles: { paddingTop: v(10, 'px') } }, { styles: { paddingTop: v(10, 'px') }, extra: { elementVersion: v(2) } }), sheet, 'the same value: nothing changes');
  const sub = { extra: { subTextDesktopFontSize: v(15, 'px'), subTextMobileFontSize: v(15, 'px') } }; assert.equal(at({ nodeId: 'button-a', extra: { desktopFontSize: v(30, 'px') } }, sub).includes('sub-heading'), false); assert.ok(at({ nodeId: 'button-a', extra: { subTextMobileFontSize: v(9, 'px') } }, sub).includes('.button-a .sub-heading-button{font-size:9px}'));
  assert.equal(at({ nodeId: 'button-a', styles: { fontWeight: v('bold') } }).includes('undefined'), false); assert.match(at({ nodeId: 'button-a', styles: { iconColor: v('green') } }), /icon-end:before\{[^}]*color:green/);
  const dark = `${P} .cimage-b{background:black}`; assert.equal(applyPageEdits(page(SHEET + dark), [{ op: 'set', nodeId: 'image-b', styles: { background: v('none') } }]).pageData.sections[0].general.sectionStyles, SHEET);
  const wide = at({ nodeId: 'button-a', wrapper: { width: v(50, '%') } }); assert.match(wide, /\.button-a\{margin-top:0;text-align:center;width:50%;flex:0 0 auto!important\}/); const back = applyPageEdits(page(wide), [{ op: 'set', nodeId: 'button-a', wrapper: { width: v('auto') } }]).pageData.sections[0].general.sectionStyles; assert.match(back, /\.button-a\{margin-top:0;text-align:center;width:auto\}/);
});
