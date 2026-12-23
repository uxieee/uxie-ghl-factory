// "ok" without an effect must not happen (bl-1093, bl-1096): each value that a set names stands on the element or on its box, and nothing beats it,
// or the answer says in one sentence that it does not show. For every kind of element with rules of its own, on a new element and on one that an
// older version built, with each style on the box around it too. What nobody named stays. (page-look.test.mjs measures a part of this in a browser.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyPageEdits } from '../core/page-edit.mjs';
import { elementSizeCss } from '../core/funnel-pages.mjs';
import { TEXT_KINDS, cssValue } from '../core/style-layer.mjs';
import { ALIGNED, AUTO, FAMILY, KINDS, OWN, SEED, SETS, cascade, kebab, lost, px, rule, v } from './helpers/style-shows.mjs';

/** One element. `isOld`: with the styles of SEED, which an older version wrote on the element and on its box. */
const pageWith = (meta, isOld) => {
  const isText = TEXT_KINDS.has(meta); const node = { id: 'x-1', type: 'element', meta, child: [], class: { borders: v('noBorder') }, styles: isOld ? structuredClone(SEED) : {}, wrapper: structuredClone(OWN), extra: { nodeId: 'cx-1', desktopFontSize: px(18), mobileFontSize: px(14) } };
  const own = isText ? Object.fromEntries(Object.entries(SEED).filter(([k]) => k !== 'marginTop')) : SEED; const img = meta === 'image' ? rule('.x-1 .image-container img', { width: SEED.width, borderRadius: SEED.borderRadius, borderWidth: SEED.borderWidth, borderStyle: SEED.borderStyle, borderColor: SEED.borderColor }) : '';
  const css = rule(isText ? '#x-1' : '.x-1', OWN) + (isOld ? img + rule('.cx-1', own) + rule('.x-1', SEED) : ''); return { sections: [{ id: 's', metaData: { id: 's', child: ['x-1'] }, elements: [node], general: { sectionStyles: css } }] };
};
const run = (meta, isOld, layer, named) => { const page = pageWith(meta, isOld); const { pageData, report, errors } = applyPageEdits(page, [{ op: 'set', nodeId: 'x-1', [layer]: structuredClone(named) }], { compileSizes: elementSizeCss }); assert.deepEqual(errors, [], JSON.stringify(report)); const s = pageData.sections[0]; return { css: s.general.sectionStyles, node: s.elements[0], notes: report[0].changed.filter((x) => x.startsWith('note')), was: page.sections[0] }; };
for (const isOld of [false, true]) for (const layer of ['styles', 'mobileStyles']) test(`${isOld ? 'an element of an older version' : 'a new element'}, ${layer}: each value shows, or the answer says that it does not`, () => {
  const silent = []; for (const meta of KINDS) for (const named of SETS) { const r = run(meta, isOld, layer, named); const why = lost(meta, layer, named, isOld ? SEED : {}, r.node, r.notes, r.node, r.css); if (why.length) silent.push(`${meta} ${JSON.stringify(named)}: ${why.join(', ')}`); }
  assert.deepEqual(silent, []);
});

test('what the call does not name stays, on the element and on its box, at every width', () => {
  const moved = [];
  for (const meta of KINDS) for (const layer of ['styles', 'mobileStyles']) for (const named of SETS) {
    const r = run(meta, true, layer, named); const isText = TEXT_KINDS.has(meta); const family = new Set(Object.keys(named).map(FAMILY)); const isAuto = Object.values(named).some((x) => /auto/.test(cssValue(x) ?? '') && !named.width?.value?.startsWith?.('auto')); if (isAuto) family.add('text');
    for (const isPhone of [false, true]) { const a = cascade(r.was.general.sectionStyles, isText, isPhone), b = cascade(r.css, isText, isPhone); for (const where of ['box', 'el', 'img']) for (const p of Object.keys(a[where])) { const mine = family.has(p.split('-')[0]); if (mine && !(layer === 'mobileStyles' && !isPhone)) continue; if ((isAuto || (named.textAlign && ALIGNED.includes(meta)) || /%$/.test(cssValue(named.maxWidth) ?? '')) && where === 'box' && p === 'width' && !isText && (layer === 'styles' || isPhone)) continue;   // the box lets go of an old width, or the element would not move, and a percentage would count from there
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
  assert.deepEqual(say('form', AUTO), ['note: styles.marginLeft, styles.marginRight auto shows nothing: this form is as wide as its column; name a width in % too, or a maxWidth']); assert.deepEqual(say('form', { width: px(300), ...AUTO }), []);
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
