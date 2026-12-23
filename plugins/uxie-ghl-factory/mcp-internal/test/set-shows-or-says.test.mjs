// "ok" without an effect must not happen (bl-1093, bl-1096): each value that a set names stands on the element or on its box, and nothing beats it,
// or the answer says in one sentence that it does not show. For every kind of element with rules of its own, on a new element and on one that an
// older version built, with each style on the box around it too. What nobody named stays. (page-look.test.mjs measures a part of this in a browser.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPageEdits } from '../core/page-edit.mjs';
import { elementSizeCss } from '../core/funnel-pages.mjs';
import { PAGE_SCOPE, TEXT_KINDS, cssValue } from '../core/style-layer.mjs';

const px = (value) => ({ value, unit: 'px' }); const v = (value) => ({ value }); const pct = (value) => ({ value, unit: '%' }); const AUTO = { marginLeft: v('auto'), marginRight: v('auto') };
const KINDS = ['heading', 'sub-heading', 'paragraph', 'bulletList', 'rich-text', 'button', 'image', 'image-feature', 'svg', 'video', 'form', 'survey', 'calendar', 'divider', 'custom-code', 'social-icons', 'nav-menu', 'nav-menu-v2', 'faq', 'map', 'countdown', 'progress-bar', 'blog', 'number-counter', 'logo-showcase', 'qr-code', 'pricing-table', 'testimonial', 'image-slider'];
const VALUES = { textAlign: ['left', 'center', 'right'].map(v), marginLeft: [px(41), v('auto'), px(-15)], marginRight: [px(42), v('auto')], marginTop: [px(43), px(-15)], marginBottom: [px(44)], margin: [px(45), v('0 auto'), v('10px 20px'), v('calc(1px + 2px) 4px 5px')], paddingTop: [px(31)], paddingLeft: [px(33)], padding: [px(35), v('10px 20px')],
  backgroundColor: [v('#aa0001')], background: [v('#aa0002'), v('linear-gradient(90deg,#aa0003,#00aa04)')], color: [v('#aa0007')], borderRadius: [px(19), pct(50)], borderWidth: [px(5)], borderStyle: [v('dashed')], borderColor: [v('#aa0008')], border: [v('6px solid #aa0009')], borderTop: [v('6px solid #aa0009')], borderBottom: [v('6px solid #aa0009')],
  boxShadow: [v('0 4px 8px #aa000a')], width: [px(240), pct(50), pct(100), v('auto')], maxWidth: [px(240), pct(50)], height: [px(210)], minHeight: [px(211)], opacity: [v('0.4')], lineHeight: [v('3')], letterSpacing: [px(6)], fontFamily: [v('monospace')], fontSize: [px(39)], fontWeight: [v('200'), { desktop: '200', mobile: '200' }], textTransform: [v('uppercase')],
  textShadow: [v('0 1px 2px #aa000b')], display: [v('none'), v('flex')], alignSelf: [v('flex-end'), v('center')], order: [v('-1')], flex: [v('1')], position: [v('absolute')], transform: [v('rotate(5deg)')], objectFit: [v('cover')], iconColor: [v('#aa000f')], secondaryColor: [v('#aa0010')], linkTextColor: [v('#aa000c')], padingTop: [px(3)] };
const SETS = [...Object.entries(VALUES).flatMap(([key, list]) => list.map((value) => ({ [key]: value }))), AUTO, { borderWidth: px(5), borderStyle: v('solid'), borderColor: v('#aa0011') }, { width: px(240), ...AUTO }, { width: pct(50), ...AUTO }, { maxWidth: px(240), ...AUTO }];
const SEED = { paddingTop: px(11), paddingLeft: px(12), marginTop: px(13), marginLeft: px(14), backgroundColor: v('#0000aa'), color: v('#0000ab'), borderRadius: px(3), borderWidth: px(2), borderStyle: v('solid'), borderColor: v('#0000ac'), width: px(400), textAlign: v('right'), opacity: v('0.9') };

const P = `.${PAGE_SCOPE}`; const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`); const rule = (sel, map) => `${P} ${sel}{${Object.entries(map).map(([k, x]) => `${kebab(k)}:${cssValue(x)}`).join(';')}}`;
const PHONE = '@media screen and (min-width:0px) and (max-width:767px)'; const OWN = { marginTop: px(0), marginBottom: px(0), marginLeft: px(0), marginRight: px(0) };
/** One element. `isOld`: with the styles of SEED, which an older version wrote on the element and on its box. */
const pageWith = (meta, isOld) => {
  const isText = TEXT_KINDS.has(meta); const node = { id: 'x-1', type: 'element', meta, child: [], class: { borders: v('noBorder') }, styles: isOld ? structuredClone(SEED) : {}, wrapper: structuredClone(OWN), extra: { nodeId: 'cx-1', desktopFontSize: px(18), mobileFontSize: px(14) } };
  const own = isText ? Object.fromEntries(Object.entries(SEED).filter(([k]) => k !== 'marginTop')) : SEED; const img = meta === 'image' ? rule('.x-1 .image-container img', { width: SEED.width, borderRadius: SEED.borderRadius, borderWidth: SEED.borderWidth, borderStyle: SEED.borderStyle, borderColor: SEED.borderColor }) : '';
  const css = rule(isText ? '#x-1' : '.x-1', OWN) + (isOld ? img + rule('.cx-1', own) + rule('.x-1', SEED) : ''); return { sections: [{ id: 's', metaData: { id: 's', child: ['x-1'] }, elements: [node], general: { sectionStyles: css } }] };
};
/** What the cascade gives: `where` → property → value. The two classes of a text stand on one element, so the later rule of the two decides. */
const cascade = (css, isText, isPhone) => {
  const out = { box: {}, el: {}, img: {} }; const SHORT = { margin: ['Top', 'Right', 'Bottom', 'Left'], padding: ['Top', 'Right', 'Bottom', 'Left'] };
  const place = (sel) => (sel.endsWith('.image-container img') || sel.endsWith('.img-container img') ? 'img' : sel === `${P} .cx-1` || (isText && sel === `${P} .x-1`) ? 'el' : sel === `${P} .x-1` || sel === `${P} #x-1` ? 'box' : null);
  const read = (text) => { for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const sel of m[1].split(',')) { const where = place(sel.trim()); if (!where) continue; for (const d of m[2].match(/(?:[^;(]|\([^)]*(?:\([^)]*\)[^)]*)*\))+/g) ?? []) { const [prop, ...rest] = d.split(':'); const value = rest.join(':').trim(); const p = prop.trim();
    if (SHORT[p]) { for (const side of SHORT[p]) delete out[where][`${p}-${side.toLowerCase()}`]; } if (p === 'background') delete out[where]['background-color']; if (p === 'border') for (const k of ['border-width', 'border-style', 'border-color', 'border-top', 'border-bottom']) delete out[where][k]; if (/^border-(width|style|color)$/.test(p)) for (const k of ['border-top', 'border-bottom']) delete out[where][k]; out[where][p] = value; } } };
  for (const part of css.split(/(@media[^{]+\{(?:[^{}]+\{[^{}]*\})*\})/)) { if (!part.startsWith('@media')) read(part); else if (isPhone && part.startsWith(PHONE)) read(part.slice(part.indexOf('{') + 1, -1)); } return out;
};
const isBorder = (key) => /^border(?!Radius)/.test(key); const words = (x) => cssValue(x); const FAMILY = (key) => key.replace(/[A-Z].*/, ''); const LOOSE = ['button', 'image', 'svg', 'qr-code'];

/** Why a named value does not show, or null. */
function lost(meta, layer, named, before, after, notes, node, css) {
  const at = cascade(css, TEXT_KINDS.has(meta), layer !== 'styles'); const said = (key) => notes.some((n) => n.includes(`${layer}.${key}`)); const out = [];
  for (const [key, value] of Object.entries(named)) {
    if (said(key)) continue; const want = words(value);
    if (key === 'fontWeight') { if (!(want === '200' && !TEXT_KINDS.has(meta) && meta !== 'button' ? at.el['font-weight'] === '200' : layer === 'styles' ? node.styles.fontWeight.desktop === '200' && node.styles.fontWeight.mobile === '200' : node.styles.fontWeight.mobile === '200') || !css.includes('font-weight:200')) out.push(key); continue; }
    if (key === 'secondaryColor' || key === 'linkTextColor' || key === 'iconColor') { out.push(key); continue; }
    if (/^margin/.test(key)) {   // the box carries it; auto margins need a width, or they become an alignment
      const isIt = /auto/.test(want); const align = meta === 'button' ? at.box['text-align'] : at.el['text-align']; const width = named.width ?? (layer === 'styles' ? before.width : before.width);
      if (isIt && LOOSE.includes(meta) && /%$/.test(cssValue(width) ?? '')) { if (!['center', 'right', 'left'].includes(align)) out.push(key); continue; }
      const holder = isIt && !LOOSE.includes(meta) ? at.el : at.box; const sides = key === 'margin' ? (isIt ? ['margin-left', 'margin-right'] : ['margin-top', 'margin-left']) : [kebab(key)];
      if (sides.some((side) => (isIt ? holder[side] !== 'auto' : key === 'margin' ? ['0px', undefined].includes(holder[side]) : holder[side] !== want))) out.push(key); continue;
    }
    if (['alignSelf', 'order', 'flex'].includes(key)) { if (at.box[kebab(key)] !== want) out.push(key); continue; }
    if (key === 'textAlign' && meta === 'button' && !named.marginLeft && at.box['text-align'] !== want) { out.push(key); continue; }
    const parts = key === 'border' && meta === 'image' ? [['border-width', '6px'], ['border-style', 'solid'], ['border-color', '#aa0009']] : [[kebab(key), want]];
    if (parts.some(([p, x]) => ![at.el[p], at.img[p]].includes(x))) out.push(key);
    if (isBorder(key) && node.class.borders.value === 'noBorder') out.push(`${key} (hidden by the class)`);
  }
  return out;
}

const run = (meta, isOld, layer, named) => { const page = pageWith(meta, isOld); const { pageData, report, errors } = applyPageEdits(page, [{ op: 'set', nodeId: 'x-1', [layer]: structuredClone(named) }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, [], JSON.stringify(report)); const s = pageData.sections[0]; return { css: s.general.sectionStyles, node: s.elements[0], notes: report[0].changed.filter((x) => x.startsWith('note')), was: page.sections[0] }; };
for (const isOld of [false, true]) for (const layer of ['styles', 'mobileStyles']) test(`${isOld ? 'an element of an older version' : 'a new element'}, ${layer}: each value shows, or the answer says that it does not`, () => {
  const silent = []; for (const meta of KINDS) for (const named of SETS) { const r = run(meta, isOld, layer, named); const why = lost(meta, layer, named, isOld ? SEED : {}, r.node, r.notes, r.node, r.css); if (why.length) silent.push(`${meta} ${JSON.stringify(named)}: ${why.join(', ')}`); }
  assert.deepEqual(silent, []);
});

test('what the call does not name stays, on the element and on its box, at every width', () => {
  const moved = [];
  for (const meta of KINDS) for (const layer of ['styles', 'mobileStyles']) for (const named of SETS) {
    const r = run(meta, true, layer, named); const isText = TEXT_KINDS.has(meta); const family = new Set(Object.keys(named).map(FAMILY)); const isAuto = Object.values(named).some((x) => /auto/.test(cssValue(x) ?? '') && !named.width?.value?.startsWith?.('auto')); if (isAuto) family.add('text');
    for (const isPhone of [false, true]) { const a = cascade(r.was.general.sectionStyles, isText, isPhone), b = cascade(r.css, isText, isPhone); for (const where of ['box', 'el', 'img']) for (const p of Object.keys(a[where])) { const mine = family.has(p.split('-')[0]); if (mine && !(layer === 'mobileStyles' && !isPhone)) continue; if (isAuto && where === 'box' && p === 'width' && !LOOSE.includes(meta) && !isText && (layer === 'styles' || isPhone)) continue;   // the box lets go of an old width, or nobody would see the auto margins
      if (a[where][p] !== b[where][p]) moved.push(`${meta} ${layer} ${JSON.stringify(named)} ${isPhone ? 'phone' : 'wide'} ${where} ${p}: ${a[where][p]} → ${b[where][p]}`); } }
  }
  assert.deepEqual(moved, []);
});

test('a distance counts once: the element keeps none, and on a phone the older one is zero', () => {
  for (const meta of KINDS) for (const named of [{ marginTop: px(43) }, { margin: px(43) }, { marginLeft: px(43) }]) for (const isOld of [true, false]) {
    const wide = run(meta, isOld, 'styles', named); const at = cascade(wide.css, TEXT_KINDS.has(meta), false).el; for (const side of named.margin ? ['margin-top', 'margin-left'] : [kebab(Object.keys(named)[0])]) assert.ok(['0px', undefined].includes(at[side]), `${meta} ${side}: ${at[side]}`); for (const k of named.margin ? ['marginTop', 'marginLeft'] : Object.keys(named)) assert.deepEqual(wide.node.styles[k], isOld && !TEXT_KINDS.has(meta) ? px(0) : undefined, `${meta} ${k}: the page builder gives some kinds this key, so it stays, with nothing in it`);
    const phone = cascade(run(meta, isOld, 'mobileStyles', named).css, TEXT_KINDS.has(meta), true).el; for (const side of named.margin ? ['margin-top', 'margin-left'] : [kebab(Object.keys(named)[0])]) assert.ok(['0', undefined].includes(phone[side]), `${meta} ${side} on the phone: ${phone[side]}`);
  }
  // a text whose older side margin stands only on itself
  const page = pageWith('heading', false); page.sections[0].elements[0].styles.marginLeft = px(14); page.sections[0].general.sectionStyles += rule('.cx-1', { marginLeft: px(14) }); const { pageData } = applyPageEdits(page, [{ op: 'set', nodeId: 'x-1', mobileStyles: { marginLeft: px(5) } }], { compileSizes: elementSizeCss });
  const now = cascade(pageData.sections[0].general.sectionStyles, true, true); assert.deepEqual([now.el['margin-left'], now.box['margin-left']], ['0', '5px']);
});

test('the frame of an older version stays whole on the phone when the class hides a new one; a short name beats a long one that stands behind it', () => {
  const phone = cascade(run('button', true, 'mobileStyles', { borderWidth: px(5) }).css, false, true); assert.deepEqual([phone.box['border-width'], phone.box['border-style']], ['2px', 'solid']);
  const page = pageWith('form', false); Object.assign(page.sections[0].elements[0].styles, { padding: px(35), paddingTop: px(11) }); page.sections[0].general.sectionStyles += rule('.cx-1', { padding: px(35), paddingTop: px(11) }); const { pageData } = applyPageEdits(page, [{ op: 'set', nodeId: 'x-1', styles: { padding: px(35) } }], { compileSizes: elementSizeCss });
  assert.deepEqual(cascade(pageData.sections[0].general.sectionStyles, false, false).el, { padding: '35px' });
});

test('a sentence for one key does not cover another: the exact words', () => {
  const say = (meta, named, layer = 'styles') => run(meta, false, layer, named).notes;
  assert.deepEqual(say('form', AUTO), ['note: styles.marginLeft, styles.marginRight auto shows nothing: this form is as wide as its column; name a width too']); assert.deepEqual(say('form', { width: px(300), ...AUTO }), []);
  assert.deepEqual(say('heading', { fontSize: px(40) }), ['note: styles.fontSize does not size the words of a heading: that is extra.desktopFontSize and extra.mobileFontSize']); assert.deepEqual(say('qr-code', { width: px(4) }, 'mobileStyles'), ['note: visitors see mobileStyles.width of a qr-code after the next save in the page builder']);
  assert.deepEqual(say('button', { borderColor: v('red') }), ['note: styles.borderColor shows nothing: this button has no border; name borderWidth, borderStyle and borderColor']); assert.deepEqual(say('button', { color: v('red'), paddingTop: px(4) }), []);
});

test('a border on a section, a row or a column needs the same class', () => {
  const group = (type, cls) => ({ id: `${type}-1`, type, meta: type, child: [], class: { borders: v(cls) }, styles: {}, wrapper: {}, extra: { elementVersion: v(2) } });
  const go = (type, styles, cls = 'noBorder') => { const node = group(type, cls); const section = type === 'section' ? { id: 'section-1', metaData: { ...node, classStr: `${cls} radius0` }, elements: [], general: { sectionStyles: '' } } : { id: 's', metaData: { id: 's', child: [] }, elements: [node], general: { sectionStyles: '' } }; const { pageData, report, errors } = applyPageEdits({ sections: [section] }, [{ op: 'set', nodeId: `${type}-1`, styles }]); assert.deepEqual(errors, [], JSON.stringify(report)); const s = pageData.sections[0]; return { node: type === 'section' ? s.metaData : s.elements[0], changed: report[0].changed, expect: report[0].expect, css: s.general.sectionStyles }; };
  const FRAME = { borderWidth: px(2), borderStyle: v('solid'), borderColor: v('red') };
  for (const type of ['section', 'row', 'col']) {
    const r = go(type, FRAME); assert.deepEqual(r.node.class.borders, v('borderFull'), type); assert.deepEqual(r.expect.class.borders, v('borderFull'), `${type}: the read after the save checks it`); assert.match(r.css, /border-width:2px/); assert.deepEqual(r.changed.filter((x) => x.startsWith('note')), []);
    const half = go(type, { borderColor: v('red') }); assert.deepEqual(half.node.class.borders, v('noBorder')); assert.match(half.changed.join(), /note: styles\.borderColor shows nothing/); assert.deepEqual(go(type, FRAME, 'borderBottom').node.class.borders, v('borderBottom'), 'another border stays');
  }
  assert.equal(go('section', FRAME).node.classStr, 'borderFull radius0');
});
