// A named style value goes where the page builder keeps it, and a value that cannot show gets a sentence (bl-1093, bl-1096).
import test from 'node:test'; import assert from 'node:assert/strict';
import { inFamilyOrder, isCssName, placeBorder, placeStyles, shortFirst, showBorder, silentStyles } from '../core/style-place.mjs';
import { normalizeStyleValue } from '../core/style-values.mjs';
const px = (value) => ({ value, unit: 'px' }); const v = (value) => ({ value }); const AUTO = { marginLeft: v('auto'), marginRight: v('auto') };
const moves = (r) => r.moved.map((m) => `${m.from} → ${m.to}`);

for (const kind of ['heading', 'sub-heading', 'paragraph', 'rich-text', 'bulletList']) test(`the distance above and below a ${kind} goes to its wrapper, for each device`, () => {
  const r = placeStyles(kind, { styles: { marginTop: px(40), color: v('red') }, mobileStyles: { marginBottom: px(10) }, tabletStyles: { marginTop: px(5) } });
  assert.deepEqual(r.maps, { styles: { color: v('red') }, wrapper: { marginTop: px(40) }, tabletStyles: {}, tabletWrapper: { marginTop: px(5) }, mobileStyles: {}, mobileWrapper: { marginBottom: px(10) } });
  assert.deepEqual(moves(r), ['styles.marginTop → wrapper.marginTop', 'tabletStyles.marginTop → tabletWrapper.marginTop', 'mobileStyles.marginBottom → mobileWrapper.marginBottom']); assert.deepEqual(r.notes, []);
});
test('every distance goes to the wrapper, on each kind of element: the page builder keeps none in the styles', () => {
  for (const kind of ['heading', 'button', 'image', 'video', 'form']) assert.deepEqual(placeStyles(kind, { styles: { marginTop: px(40), marginLeft: px(60), color: v('red') } }).maps, { styles: { color: v('red') }, wrapper: { marginTop: px(40), marginLeft: px(60) } }, kind);
});
test('margin as one value becomes the four sides; what the call names for one side goes first', () => {
  const sides = (value, more) => placeStyles('heading', { styles: { margin: v(value), ...more } }).maps.wrapper; const four = (a, b, c, d) => ({ marginTop: a, marginRight: b, marginBottom: c, marginLeft: d });
  assert.deepEqual(sides('10px'), four(px(10), px(10), px(10), px(10))); assert.deepEqual(sides('0 4px 5%'), four(px(0), px(4), { value: 5, unit: '%' }, px(4))); assert.deepEqual(sides('1px 2px 3px 4px'), four(px(1), px(2), px(3), px(4)));
  assert.deepEqual(sides('calc(1px + (2px * 2)) var(--gap)'), four(v('calc(1px + (2px * 2))'), v('var(--gap)'), v('calc(1px + (2px * 2))'), v('var(--gap)'))); assert.deepEqual(sides('10px', { marginTop: px(3) }), four(px(3), px(10), px(10), px(10)));
  assert.deepEqual(placeStyles('form', { styles: { width: px(300), margin: v('0 auto'), marginTop: px(1), marginBottom: px(2) } }).maps, { styles: { width: px(300), ...AUTO }, wrapper: { marginTop: px(1), marginBottom: px(2) } });
  assert.deepEqual(placeStyles('heading', { styles: { margin: v('') } }).maps, { styles: {}, wrapper: four(v(''), v(''), v(''), v('')) }, 'an empty one empties all');
});
test('where an element stands in its column is a matter of its box', () => assert.deepEqual(placeStyles('form', { styles: { alignSelf: v('center'), order: v('-1'), opacity: v('0.5') } }).maps, { styles: { opacity: v('0.5') }, wrapper: { alignSelf: v('center'), order: v('-1') } }));
test('a weight has one value for each device, in the styles', () => {
  const stored = { styles: { fontWeight: { value: 'normal', desktop: '700', mobile: '700' } } }; const at = (kind, named, node) => placeStyles(kind, named, node).maps;
  assert.deepEqual(at('heading', { styles: { fontWeight: v('200') } }, stored), { styles: { fontWeight: { value: '', desktop: '200', mobile: '200' } } }); assert.deepEqual(at('button', { mobileStyles: { fontWeight: v('200') } }, stored), { mobileStyles: {}, styles: { fontWeight: { value: 'normal', desktop: '700', mobile: '200' } } });
  assert.deepEqual(at('heading', { styles: { fontWeight: { value: '', desktop: '300' } } }, stored), { styles: { fontWeight: { value: '', desktop: '300' } } }, 'the shape of the page builder stays'); assert.deepEqual(at('form', { styles: { fontWeight: v('200') } }), { styles: { fontWeight: v('200') } });
});
test('a border as one value on a picture becomes the three keys that the page builder puts on the picture', () => {
  assert.deepEqual(placeStyles('image', { styles: { border: v('2px solid rgb(1, 2, 3)') } }).maps.styles, { borderWidth: px(2), borderStyle: v('solid'), borderColor: v('rgb(1, 2, 3)') }); assert.deepEqual(placeStyles('image', { styles: { border: v('none') } }).maps.styles, { border: v('none') }); assert.deepEqual(placeStyles('button', { styles: { border: v('2px solid red') } }).maps.styles, { border: v('2px solid red') });
});
test('a margin that the call names on the wrapper too: the wrapper wins, and the answer says it', () => {
  const r = placeStyles('heading', { styles: { marginTop: px(40) }, wrapper: { marginTop: px(8) } });
  assert.deepEqual(r.maps, { styles: {}, wrapper: { marginTop: px(8) } }); assert.deepEqual(r.notes, ['styles.marginTop shows nothing: this call names wrapper.marginTop too']); assert.deepEqual(r.moved, []);
});
test('an empty margin of a text empties the wrapper', () => assert.deepEqual(placeStyles('heading', { styles: { marginTop: v('') } }).maps, { styles: {}, wrapper: { marginTop: v('') } }));
test('the alignment of a button goes to its wrapper and stays for the words in it', () => {
  const r = placeStyles('button', { styles: { textAlign: v('right') }, mobileStyles: { textAlign: v('center') } });
  assert.deepEqual(r.maps, { styles: { textAlign: v('right') }, wrapper: { textAlign: v('right') }, mobileStyles: { textAlign: v('center') }, mobileWrapper: { textAlign: v('center') } });
  assert.deepEqual(moves(r), ['styles.textAlign → wrapper.textAlign', 'mobileStyles.textAlign → mobileWrapper.textAlign']);
  const own = placeStyles('button', { styles: { textAlign: v('left') }, wrapper: { textAlign: v('center') } }); assert.deepEqual(own.maps.wrapper, { textAlign: v('center') }); assert.deepEqual([own.moved, own.notes], [[], []]);
  for (const kind of ['image', 'heading', 'form']) assert.equal(placeStyles(kind, { styles: { textAlign: v('right') } }).maps.wrapper, undefined, kind);
});
for (const kind of ['button', 'image', 'qr-code']) test(`auto margins of a ${kind} go to its wrapper, and with a width in percent they become the alignment`, () => {
  assert.deepEqual(placeStyles(kind, { styles: { width: px(300), ...AUTO } }).maps, { styles: { width: px(300) }, wrapper: AUTO });
  assert.deepEqual(placeStyles(kind, { styles: { marginLeft: v('auto') } }).maps, { styles: {}, wrapper: { marginLeft: v('auto') } });
  assert.deepEqual(placeStyles(kind, { styles: { margin: v('0 auto') } }).maps, { styles: {}, wrapper: { marginTop: px(0), marginBottom: px(0), ...AUTO } });
  const half = { width: { value: 50, unit: '%' } }; const align = (map) => (kind === 'button' ? map.wrapper : map.styles).textAlign;
  assert.deepEqual(align(placeStyles(kind, { styles: { ...half, ...AUTO } }).maps), v('center')); assert.deepEqual(align(placeStyles(kind, { styles: { ...half, marginLeft: v('auto') } }).maps), v('right'));
  assert.deepEqual(align(placeStyles(kind, { styles: { ...half, marginRight: v('auto') } }).maps), v('left')); assert.deepEqual(align(placeStyles(kind, { styles: AUTO }, { styles: half }).maps), v('center'), 'the stored width counts');
  const r = placeStyles(kind, { styles: { ...half, ...AUTO } }); assert.equal(r.maps.styles.marginLeft, undefined); assert.equal(r.maps.styles.marginRight, undefined); assert.equal(r.moved.length, 2);
});
const pct = (value) => ({ value, unit: '%' });
test('auto margins of a drawing: on its box, and on the drawing itself with a width in percent or a maxWidth, because its alignment moves only what stands in it', () => {
  assert.deepEqual(placeStyles('svg', { styles: { width: px(300), ...AUTO } }).maps, { styles: { width: px(300) }, wrapper: AUTO }); assert.deepEqual(placeStyles('svg', { styles: { marginLeft: v('auto') } }).maps, { styles: {}, wrapper: { marginLeft: v('auto') } });
  for (const width of [{ width: pct(50) }, { maxWidth: pct(50) }, { maxWidth: px(300) }]) { const r = placeStyles('svg', { styles: { ...width, ...AUTO } }); assert.deepEqual([r.maps, r.notes], [{ styles: { ...width, ...AUTO } }, []]); assert.deepEqual(placeStyles('svg', { mobileStyles: { marginLeft: v('auto') } }, { styles: width }).maps, { mobileStyles: { marginLeft: v('auto') } }); }
});
test('a maxWidth in percent: a button is aligned, and the block around a picture has the margins', () => {
  assert.deepEqual(placeStyles('button', { styles: { maxWidth: pct(50), ...AUTO } }).maps, { styles: { maxWidth: pct(50) }, wrapper: { textAlign: v('center') } });
  for (const kind of ['image', 'qr-code']) { for (const width of [{ maxWidth: pct(50) }, { width: pct(30), maxWidth: px(400) }]) assert.deepEqual(placeStyles(kind, { styles: { ...width, ...AUTO } }).maps, { styles: { ...width, ...AUTO } }, kind); assert.deepEqual(placeStyles(kind, { styles: { maxWidth: px(400), ...AUTO } }).maps, { styles: { maxWidth: px(400) }, wrapper: AUTO }); }
});
test('a width in percent beside auto margins of the box: the margins go to where they work, or the width would count from a box that shrinks', () => {
  const box = { wrapper: AUTO }; const zero = { marginLeft: px(0), marginRight: px(0) }; const half = { styles: { width: pct(50) } };
  assert.deepEqual(placeStyles('button', half, box).maps, { styles: { width: pct(50) }, wrapper: { ...zero, textAlign: v('center') } }); assert.deepEqual(placeStyles('image', half, { wrapper: { marginLeft: v('auto') } }).maps, { styles: { width: pct(50), textAlign: v('right') }, wrapper: { marginLeft: px(0) } });
  for (const kind of ['svg', 'form', 'heading']) assert.deepEqual(placeStyles(kind, half, box).maps, { styles: { width: pct(50), ...AUTO }, wrapper: zero }, kind);
  assert.deepEqual(placeStyles('button', { mobileStyles: { width: pct(80) } }, { styles: { width: px(300) }, ...box }).maps, { mobileStyles: { width: pct(80) }, mobileWrapper: { ...zero, textAlign: v('center') } }, 'on the phone only'); assert.deepEqual(placeStyles('button', { ...half, wrapper: AUTO }).maps.wrapper, { ...zero, textAlign: v('center') }, 'both in one call');
  assert.deepEqual(placeStyles('button', { wrapper: AUTO }, half).maps.wrapper, { ...zero, textAlign: v('center') }); assert.deepEqual(placeStyles('button', { styles: { color: v('red') } }, { ...half, ...box }).maps, { styles: { color: v('red') } }, 'a call that names none of them changes none of them'); assert.deepEqual(placeStyles('button', { styles: { width: px(200) } }, box).maps, { styles: { width: px(200) } });
});
test('one short name and its parts in one call: the part decides, in any order', () => {
  assert.deepEqual(shortFirst(['paddingTop', 'color', 'padding']), ['color', 'padding', 'paddingTop']); assert.deepEqual(shortFirst(['paddingTop', 'color']), ['paddingTop', 'color']);
  const keys = (map, named) => Object.keys(inFamilyOrder({ ...map, ...named }, named)); assert.deepEqual(keys({ paddingTop: 1, color: 1 }, { padding: 2 }), ['paddingTop', 'color', 'padding'], 'an old part stays before the new short name');
  assert.deepEqual(keys({ paddingTop: 1, padding: 1 }, { paddingTop: 2 }), ['padding', 'paddingTop']); assert.deepEqual(keys({ paddingLeft: 1 }, { paddingTop: 3, padding: 2 }), ['paddingLeft', 'padding', 'paddingTop']); assert.deepEqual(keys({ b: 1, a: 1 }, { a: 2 }), ['b', 'a']);
});
test('a weight "normal" without a number is 500 on a heading, as the base styles of HighLevel show it, and 400 on other words', () => {
  const of = (kind, weight, text = '<h2>A</h2>') => placeStyles(kind, { styles: { fontWeight: weight } }, { extra: { text: v(text) } }).maps.styles.fontWeight; for (const kind of ['heading', 'sub-heading']) assert.deepEqual(of(kind, v('normal')), { value: '', desktop: '500', mobile: '500' }); assert.equal(of('paragraph', v('normal')).desktop, 'normal'); for (const text of ['<p>A</p>', 'A', undefined]) assert.equal(of('heading', v('normal'), text ?? '').desktop, 'normal', 'words outside an h tag'); assert.equal(placeStyles('heading', { styles: { fontWeight: v('normal') } }).maps.styles.fontWeight.desktop, 'normal'); assert.equal(placeStyles('heading', { mobileStyles: { fontWeight: v('normal') } }, { extra: { text: v('<h2>A</h2>') } }).maps.styles.fontWeight.mobile, 'normal', 'the phone has its own number'); assert.deepEqual(of('heading', { value: 'normal', desktop: '700' }), { value: 'normal', desktop: '700' });
  assert.deepEqual(normalizeStyleValue('fontWeight', 'normal'), v('400'), 'the word itself is CSS'); assert.deepEqual(normalizeStyleValue('fontStyle', 'normal'), v('normal'));
});
test('a picture with a maxWidth: its alignment cannot move it, and the answer says so', () => {
  const say = (styles, named = { styles: { textAlign: v('right') } }) => silentStyles({ meta: 'image', styles }, named).filter((x) => /maxWidth/.test(x)); assert.deepEqual(say({ maxWidth: px(400) }), ['styles.textAlign does not move a picture that has a maxWidth: name marginLeft / marginRight auto']);
  assert.deepEqual(say({ maxWidth: px(400), width: v('auto') }, { mobileStyles: { textAlign: v('right') } }).length, 1); for (const styles of [{}, { maxWidth: v('none') }, { maxWidth: px(400), width: px(200) }]) assert.deepEqual(say(styles), []); assert.deepEqual(say({ maxWidth: px(400) }, { styles: { color: v('red') } }), []);
});
test('auto margins of the box and a named alignment: the alignment decides; around a video without a width of its own they go to the video', () => {
  const box = { wrapper: AUTO }; const zero = { marginLeft: px(0), marginRight: px(0) }; for (const styles of [{}, { width: px(300) }, { width: pct(50) }]) { assert.deepEqual(placeStyles('button', { styles: { textAlign: v('right') } }, { styles, ...box }).maps, { styles: { textAlign: v('right') }, wrapper: { textAlign: v('right'), ...zero } }); assert.deepEqual(placeStyles('image', { styles: { textAlign: v('left') } }, { styles, ...box }).maps, { styles: { textAlign: v('left') }, wrapper: zero }); }
  assert.deepEqual(placeStyles('button', { styles: { textAlign: v('right') }, wrapper: AUTO }).maps.wrapper, { textAlign: v('right'), ...AUTO }, 'both in one call: the margins place it'); assert.deepEqual(placeStyles('video', { styles: { textAlign: v('left') } }, box).maps, { styles: { textAlign: v('left') } });
  for (const styles of [{ width: v('auto') }, { width: v('') }, { width: pct(100) }, { maxWidth: px(200) }, { width: v('calc(100% - 20px)') }]) assert.deepEqual(placeStyles('video', { styles }, { styles: {}, ...box }).maps, { styles: { ...styles, ...AUTO }, wrapper: zero }); assert.deepEqual(placeStyles('video', { styles: { width: px(500) } }, box).maps, { styles: { width: px(500) } });
  assert.deepEqual(placeStyles('form', { styles: { width: px(500) } }, { mobileStyles: { width: pct(100) }, ...box }).maps, { styles: { width: px(500) }, mobileStyles: AUTO, mobileWrapper: zero }, 'the phone has a percentage'); assert.match(placeStyles('form', { wrapper: AUTO }).notes.join(), /wrapper\.marginLeft, wrapper\.marginRight auto shows nothing: this form is as wide as its column/);
  assert.match(silentStyles({ meta: 'qr-code', styles: { maxWidth: px(200), width: px(100) } }, { styles: { textAlign: v('right') } }).join(), /does not move a qr-code that has a maxWidth/);
});
test('a phone width in percent decides for the phone only', () => {
  const r = placeStyles('button', { mobileStyles: { width: { value: 80, unit: '%' }, ...AUTO } }, { styles: { width: px(300) } }).maps; assert.deepEqual(r.mobileWrapper, { textAlign: v('center') }); assert.equal(r.wrapper, undefined);
});
test('auto margins of a button decide its place, and its textAlign the place of its words', () => {
  const r = placeStyles('button', { styles: { width: { value: 50, unit: '%' }, ...AUTO, textAlign: v('left') } }).maps; assert.deepEqual(r.wrapper, { textAlign: v('center') }); assert.deepEqual(r.styles.textAlign, v('left'));
});
test('auto margins of a video, a form or a text stay: they work there when it has a width, and else the answer says it', () => {
  for (const kind of ['video', 'form', 'heading']) {
    for (const width of [{ width: px(300) }, { width: { value: 50, unit: '%' } }, { maxWidth: px(300) }]) { const r = placeStyles(kind, { styles: { ...width, ...AUTO } }); assert.deepEqual(r.maps, { styles: { ...width, ...AUTO } }); assert.deepEqual(r.notes, []); }
    for (const width of [{}, { width: v('auto') }, { width: { value: 100, unit: '%' } }]) assert.match(placeStyles(kind, { styles: { ...width, ...AUTO } }).notes[0], new RegExp(`this ${kind} is as wide as its column; name a width in % too, or a maxWidth`));
    assert.deepEqual(placeStyles(kind, { styles: { margin: v('8px auto') } }, { styles: { width: px(300) } }), { split: {}, maps: { styles: AUTO, wrapper: { marginTop: px(8), marginBottom: px(8) } }, moved: [{ from: 'styles.margin', to: 'wrapper.marginTop' }, { from: 'styles.margin', to: 'wrapper.marginBottom' }], notes: [], placed: new Set(['styles']) });
  }
});
test('the maps of the call are not changed', () => { const call = { styles: { marginTop: px(4) } }; placeStyles('heading', call); assert.deepEqual(call, { styles: { marginTop: px(4) } }); });

const NOTHING = { on: false, isHidden: false, notes: [] }; const HIDDEN = { borders: { value: 'noBorder' } }; const FRAME = { borderWidth: px(4), borderStyle: v('solid'), borderColor: v('red') };
test('a named border switches the class on, and the answer says that nobody saw it live', () => {
  const r = placeBorder('image', HIDDEN, { styles: FRAME }, FRAME); assert.equal(r.on, true); assert.match(r.notes[0], /borderFull.*nobody has seen that on a live image yet/);
  for (const kind of ['button', 'section', 'row', 'col']) assert.deepEqual(placeBorder(kind, HIDDEN, { styles: FRAME }, FRAME), { on: true, isHidden: false, notes: [] }, `${kind}: recorded pages of the page builder have it`);
  const node = { classStr: 'noBorder radius0' }; assert.deepEqual(showBorder(node), { borders: { value: 'borderFull' } }); assert.equal(node.classStr, 'borderFull radius0');
  assert.equal(placeBorder('button', HIDDEN, { styles: { borderWidth: px(4) } }, FRAME).on, true, 'the stored style and colour count');
  assert.equal(placeBorder('heading', HIDDEN, { styles: { borderBottom: v('2px solid red') } }, { borderBottom: v('2px solid red') }).on, true, 'one side');
  assert.deepEqual(placeBorder('button', { borders: { value: 'borderFull' } }, { styles: FRAME }, FRAME), NOTHING); assert.deepEqual(placeBorder('image', {}, { styles: FRAME }, FRAME), NOTHING);
});
test('a frame that an older version drew on the box moves as a whole', () => {
  assert.equal(placeBorder('button', HIDDEN, { styles: { borderColor: v('blue') } }, { ...FRAME, borderColor: v('blue') }, true).on, true); assert.equal(placeBorder('button', HIDDEN, { styles: { borderStyle: v('none') } }, { ...FRAME, borderStyle: v('none') }, true).on, false);
  assert.equal(placeBorder('button', HIDDEN, { styles: { color: v('blue') } }, FRAME, true).on, false, 'the call names no border');
});
test('a border that cannot show gets a sentence and no class', () => {
  for (const [named, after] of [[{ borderColor: v('red') }, { ...FRAME, borderColor: v('red') }], [{ borderWidth: px(4) }, { borderWidth: px(4) }], [{ borderStyle: v('solid') }, { borderStyle: v('solid'), borderWidth: px(0) }]]) {
    const r = placeBorder('button', HIDDEN, { styles: named }, after); assert.equal(r.on, false, JSON.stringify(named)); assert.match(r.notes[0], /shows nothing: this button has no border; name borderWidth, borderStyle and borderColor/); }
  const phone = placeBorder('button', HIDDEN, { mobileStyles: { borderWidth: px(4) } }, {}); assert.equal(phone.on, false); assert.match(phone.notes[0], /mobileStyles\.borderWidth shows nothing/);
});
test('no border, a radius or an empty value: nothing to say', () => {
  for (const named of [{ borderWidth: px(0) }, { borderStyle: v('none') }, { borderRadius: px(8) }, { borderTopLeftRadius: px(8) }, { borderColor: v('') }, { color: v('red') }]) assert.deepEqual(placeBorder('button', HIDDEN, { styles: named }, named).notes, [], JSON.stringify(named));
});

test('a style that shows nothing on this element gets a sentence', () => {
  const say = (kind, styles, layer = 'styles') => silentStyles({ meta: kind }, { [layer]: styles });
  assert.match(say('heading', { fontSize: px(40) })[0], /styles\.fontSize does not size the words of a heading: that is extra\.desktopFontSize/); assert.match(say('paragraph', { fontSize: px(40) }, 'mobileStyles')[0], /^mobileStyles\.fontSize/);
  assert.match(say('button', { fontSize: px(40) })[0], /does not size the words of a button/); assert.match(say('image', { color: v('red') })[0], /styles\.color shows nothing on an image: it has no words/); assert.match(say('button', { iconColor: v('red') })[0], /this button has none/); for (const kind of ['divider', 'svg', 'map']) assert.match(say(kind, { fontWeight: { value: '', desktop: '700' } })[0], /has no words/); assert.match(say('countdown', { fontWeight: { value: '', desktop: '700' } })[0], /^visitors see styles\.fontWeight of a countdown after the next save/); assert.match(say('image', { objectFit: v('cover') })[0], /does not reach a picture/);
  assert.match(say('video', { textAlign: v('center') })[0], /does not move a video/); assert.match(say('heading', { padingTop: px(4) })[0], /styles\.padingTop is no CSS property/); assert.match(say('heading', { iconColor: v('red') })[0], /no CSS property/);
});
test('the colour of a sub text, with and without one', () => { const styles = { secondaryColor: v('red') }; assert.match(silentStyles({ meta: 'button' }, { styles })[0], /this button has none/); assert.deepEqual(silentStyles({ meta: 'button', extra: { subText: v('now') } }, { styles }), []); });
test('a style that shows is not named', () => {
  for (const [kind, styles] of [['button', { color: v('red'), textAlign: v('left'), fontWeightSub: { value: '', desktop: '600' } }], ['heading', { color: v('red'), linkTextColor: v('red'), textShadow: v('none'), fontWeight: { value: '', desktop: '700', mobile: '700' } }], ['image', { width: px(3), textAlign: v('left'), opacity: v('0.5'), paddingTop: px(3) }], ['video', { width: px(3), marginLeft: v('auto') }], ['form', { color: v('red'), textAlign: v('left') }]]) assert.deepEqual(silentStyles({ meta: kind }, { styles }), [], kind);
  assert.deepEqual(silentStyles({ meta: 'heading' }, { styles: { fontSize: v('') } }), [], 'an empty value takes a style away');
});
test('names of CSS properties, in both spellings', () => { for (const k of ['paddingTop', 'padding-top', 'borderBottomLeftRadius', 'borderTopWidth', '--x', 'webkitLineClamp', 'maxWidth', 'zIndex']) assert.ok(isCssName(k), k); for (const k of ['padingTop', 'iconColor', 'colour', 'padding_top', 'bold']) assert.ok(!isCssName(k), k); });
