// A new element looks as the page builder makes it (bl-490, bl-1096): each value once, on the element or on its wrapper, never on both; a value beside a
// `css` block shows too; and a value that cannot show gets a sentence. For a build and an insert, which make an element in the same way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leafLook, styleNotesOf } from '../core/leaf-look.mjs';
import { elementSizeCss, makeLeaf } from '../core/funnel-pages.mjs';
import { TEXT_KINDS, cssValue, nodeLayerCss } from '../core/style-layer.mjs';
import { pageOf } from './helpers/page-fake.mjs';
import { AUTO, KINDS, SETS, cascade, lost, px, v } from './helpers/style-shows.mjs';

const P = '.hl_page-preview--content';
/** One element through the composer's own steps, with short ids. */
const make = (meta, spec) => { const look = leafLook({ meta, ...spec }, false); const leaf = makeLeaf({ meta, salt: 'x', ...(spec.extra ? { extra: spec.extra } : {}), ...look.maps }); const { css, notes } = look.finish(leaf); const short = (x) => x.replaceAll(leaf.id, 'x-1'); return { leaf, css: short(nodeLayerCss(leaf) + css + elementSizeCss(leaf)), notes: notes.map(short) }; };
const at = (r, isPhone = false) => cascade(r.css, TEXT_KINDS.has(r.leaf.meta), isPhone);

test('every value on every kind of element shows, or the answer says that it does not', () => {
  const silent = []; for (const meta of KINDS) { const plain = make(meta, {}).leaf.styles; for (const layer of ['styles', 'mobileStyles']) for (const named of SETS) { const r = make(meta, { [layer]: structuredClone(named) }); const why = lost(meta, layer, named, plain, r.leaf, r.notes, r.leaf, r.css); if (why.length) silent.push(`${meta} ${layer} ${JSON.stringify(named)}: ${why.join(', ')}`); } }
  assert.deepEqual(silent, []);
});

test('a style stands once: the box carries only the wrapper map', () => {
  for (const meta of KINDS) for (const styles of SETS) { const r = make(meta, { styles: structuredClone(styles) }); const box = at(r).box; const own = Object.fromEntries(Object.entries(r.leaf.wrapper).map(([k, x]) => [k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), cssValue(x)])); for (const [prop, value] of Object.entries(box)) if (prop !== 'flex' || styles.flex) assert.equal(value, own[prop], `${meta} ${JSON.stringify(styles)}: ${prop} on the box`); }
});

test('a distance replaces the one that the page builder gives this kind of element', () => { const svg = make('svg', { styles: { marginTop: px(5) } }); assert.deepEqual([svg.leaf.styles.marginTop, svg.leaf.wrapper.marginTop], [px(0), px(5)]); assert.notDeepEqual(make('svg', {}).leaf.styles.marginTop, undefined); });

const CSS = { font: 'var(--arial)', color: '#222222', size: 20 }; const BLOCK = { font: 'var(--arial)', background: '#1f8f4e', color: '#ffffff', size: 16 };
test('beside a css block: what only the styles, the wrapper or a phone value names shows', () => {
  const text = make('paragraph', { css: CSS, styles: { backgroundColor: v('#eeeeee'), marginBottom: px(30), textAlign: v('left') }, wrapper: { marginTop: 40 }, mobileStyles: { textAlign: 'center', color: '#000000' }, mobileWrapper: { marginTop: 10 } }); assert.deepEqual(text.notes, []);
  assert.deepEqual([at(text).el['background-color'], at(text).el['text-align'], at(text).box['margin-top'], at(text).box['margin-bottom']], ['#eeeeee', 'left', '40px', '30px']); assert.deepEqual([at(text, true).el['text-align'], at(text, true).el.color, at(text, true).box['margin-top']], ['center', '#000000', '10px']); assert.equal(at(text).el.color, '#222222');
  const button = make('button', { css: BLOCK, styles: { borderRadius: px(20), paddingTop: px(2), textAlign: v('right') }, mobileWrapper: { textAlign: 'left' } }); assert.deepEqual(button.notes, []); assert.deepEqual([at(button).el['border-radius'], at(button).el['padding-top'], at(button).box['text-align'], at(button, true).box['text-align']], ['20px', '2px', 'right', 'left']);
});
test('the weight of the block stays for the desktop beside one for the phone', () => assert.deepEqual(make('heading', { css: { ...CSS, weight: 700 }, mobileStyles: { fontWeight: '400' } }).leaf.styles.fontWeight, { value: '', desktop: '700', mobile: '400' }));
test('beside a css block that names the same property: the block shows, the node agrees with it, and the answer names both', () => {
  const pairs = [['paragraph', { color: '#111111' }, { color: v('#222222') }, 'color', 'color'], ['paragraph', { align: 'left' }, { textAlign: v('right') }, 'align', 'textAlign'], ['heading', { lineHeight: '1.2em' }, { lineHeight: { value: 2, unit: 'em' } }, 'lineHeight', 'lineHeight'], ['button', { background: '#111111' }, { backgroundColor: v('#222222') }, 'background', 'backgroundColor'], ['button', { radius: 4 }, { borderRadius: px(20) }, 'radius', 'borderRadius'], ['button', { align: 'left' }, { textAlign: v('right') }, 'align', 'textAlign'], ['heading', { weight: 600 }, { fontWeight: v('300') }, 'weight', 'fontWeight']];
  for (const [meta, css, styles, key, name] of pairs) { const r = make(meta, { css: { ...(meta === 'button' ? BLOCK : CSS), ...css }, styles }); assert.deepEqual(r.notes, [`x-1: styles.${name} shows nothing: css.${key} of this element says something else, and that one shows`]); assert.equal(r.css, make(meta, { css: { ...(meta === 'button' ? BLOCK : CSS), ...css } }).css, `${meta} ${key}`); assert.notDeepEqual(r.leaf.styles[name], styles[name]); }
  const both = make('button', { css: { ...BLOCK, align: 'left' }, wrapper: { textAlign: 'right' } }); assert.match(both.notes[0], /wrapper\.textAlign shows nothing: css\.align/); assert.equal(at(both).box['text-align'], 'left');
  for (const [css, styles] of [[{ radius: 4 }, { borderRadius: px(4) }], [{ color: '#ffffff' }, { color: v('#ffffff') }], [{ weight: 600 }, { fontWeight: { value: '', desktop: '600', mobile: '600' } }]]) assert.deepEqual(make('button', { css: { ...BLOCK, ...css }, styles }).notes, [], 'the same value twice is no conflict');
  const phone = make('paragraph', { css: { ...CSS, align: 'left' }, mobileStyles: { textAlign: 'right' } }); assert.deepEqual(phone.notes, []); assert.equal(at(phone, true).el['text-align'], 'right'); assert.equal(at(phone).el['text-align'], 'left');
});
test('a colour for the phone on a button without a css block shows', () => { const r = make('button', { mobileStyles: { backgroundColor: '#cc0000' } }); assert.equal(at(r, true).el['background-color'], '#cc0000'); assert.equal(at(r).el['background-color'], 'var(--cobalt)'); });
test('an icon of a new button shows', () => { const r = make('button', { extra: { iconEnd: v({ name: 'star', unicode: 'f005', fontFamily: 'Font Awesome 5 Free' }) } }); assert.match(r.css, /\.x-1 \.button-icon-end:before\{content:"\\f005"/); assert.equal(r.css.includes('__gone__'), false); assert.equal(make('button', {}).css.includes(':before'), false); });

test('through the tool: a build, an insert, a new section and a popup name the values that nobody sees, in the preview and after the save', async () => {
  const bad = { meta: 'heading', html: '<h2>A</h2>', styles: { fontSize: '40px' } }; const section = { columns: [{ widthPct: 100, elements: [bad] }] }; const is = (list) => { assert.equal(list?.length, 1, JSON.stringify(list)); assert.match(list[0], /^heading-\w+: styles\.fontSize does not size the words of a heading/); };
  const p = pageOf(); const preview = await p.build({ sections: [section], confirm: false }); is(preview.data.preview.styleNotes); const built = await p.build({ sections: [section] }); assert.equal(built.ok, true); is(built.data.styleNotes); assert.equal('styleNotes' in (await pageOf().build({ sections: [{ columns: [{ widthPct: 100, elements: [{ ...bad, styles: { color: 'red' } }] }] }] })).data, false);
  const col = p.db.page.sections[0].elements.find((n) => n.type === 'col').id; for (const edit of [{ op: 'insert', parentId: col, element: bad }, { op: 'append-section', section }]) { const r = await p.edit(edit); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); is(r.data.styleNotes); }
  is((await p.edit({ op: 'insert', parentId: col, element: bad }, { confirm: false })).data.preview.styleNotes);
  assert.deepEqual(styleNotesOf([]), {}); assert.equal(styleNotesOf(Array(14).fill('x')).styleNotes.at(-1), 'and 4 more'); assert.ok(AUTO && P);
});
