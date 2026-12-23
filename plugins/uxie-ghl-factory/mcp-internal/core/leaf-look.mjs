// The styles of a new element, as the page builder makes it (bl-490, bl-1096).
//
// A build and an insert wrote the style map of an element a second time, on the box around it: a colour became a band over the whole width, a padding
// counted twice, a width of 70 % was 70 % of 70 %, and a value for the phone lost against that second copy. Now each named value stands once, where
// the page builder keeps it (style-place.mjs). A `css` block still gives the base of an element. What the call names beside it stands over that base:
// before, the block hid every wrapper, style and phone value of the same element until somebody saved the page in the page builder.
import { buttonCss, nodeStylesFromCss, textCss } from './funnel-pages.mjs';
import { mergeCss } from './css-merge.mjs';
import { iconCss, namedCss, silentKeys } from './restyle.mjs';
import { LAYER_SPEC_KEYS, TEXT_KINDS, cssValue, storedMap } from './style-layer.mjs';
import { FRAME, NO_WORDS, placeBorder, placeStyles, shortFirst, showBorder, silentStyles } from './style-place.mjs';

const LAYERS = ['styles', ...LAYER_SPEC_KEYS];
// The keys of a `css` block, and the styles that say the same.
const OF_TEXT = { font: ['fontFamily'], color: ['color'], weight: ['fontWeight'], lineHeight: ['lineHeight'], letterSpacing: ['letterSpacing'], align: ['textAlign'] };
const OF_BUTTON = { font: ['fontFamily'], color: ['color'], weight: ['fontWeight'], background: ['backgroundColor', 'background'], radius: ['borderRadius'], borderColor: ['borderColor'], align: ['textAlign'] };
const isSame = (block, value) => [cssValue(value), value?.desktop].filter((x) => x !== undefined).some((x) => String(x) === String(block) || String(x) === `${block}px`);

const IN_PX = ['size', 'mobileSize', 'radius', 'letterSpacing'];
/** The keys that a `css` block has for this kind of element. It is no stylesheet: another key, a rule for :hover or a text did nothing, and nobody said so. */
const keysOf = (meta) => (meta === 'button' ? ['font', 'size', 'mobileSize', 'weight', 'color', 'background', 'borderColor', 'radius', 'align'] : NO_WORDS.includes(meta) ? ['align']
  : ['font', ...(TEXT_KINDS.has(meta) ? ['size', 'mobileSize'] : []), 'weight', 'color', 'lineHeight', 'letterSpacing', 'align']);
/** `css` as it can be used, and a sentence for the rest. */
function readBlock(meta, css) {
  if (css === undefined || css === null) return { notes: [] };
  const takes = `css of ${/^[aeiou]/.test(meta) ? 'an' : 'a'} ${meta} takes ${keysOf(meta).join(', ')}`; const more = 'the rest goes in styles and mobileStyles, and a rule such as :hover in the customCss of the page';
  if (typeof css !== 'object' || Array.isArray(css)) return { notes: [`css shows nothing, because it is ${Array.isArray(css) ? 'a list' : 'a text'}: ${takes}; ${more}`] };
  const notes = []; const known = Object.entries(css).filter(([key]) => keysOf(meta).includes(key)); const other = Object.keys(css).filter((key) => !keysOf(meta).includes(key));
  if (other.length) notes.push(`${other.map((key) => `css.${key}`).join(', ')} show${other.length > 1 ? '' : 's'} nothing: ${takes}; ${more}`);
  // "30px" is 30.
  const read = known.map(([key, x]) => [key, IN_PX.includes(key) && /^-?\d+(\.\d+)?(px)?$/.test(x) ? Number.parseFloat(x) : x]); const isBad = ([key, x]) => IN_PX.includes(key) && x !== undefined && x !== null && x !== '' && !Number.isFinite(x);
  for (const [key, x] of read.filter(isBad)) notes.push(`css.${key} shows nothing: ${JSON.stringify(x)} is no number of px`);
  return { css: Object.fromEntries(read.filter((x) => !isBad(x))), notes };
}

// The classes that say which border of an element HighLevel shows.
const BORDERS = ['noBorder', 'borderFull', 'borderTop', 'borderBottom', 'borderTopBottom'];
// What the class of an element says when it says nothing.
const PLAIN = /^$|none$|^radius0$|^btn-[vh]p$|^custom$/;
const NOT_TAKEN = ` is not taken over: a build follows only class.borders (${BORDERS.slice(0, 2).join(', ')}); name it in styles, or as an animation`;
/** The `class` of a copied element: { borders } for the new one, and a sentence for a class that a build does not take over. */
export function copiedClass(given) {
  const all = Object.entries(given ?? {}).map(([key, x]) => [key, x && typeof x === 'object' ? x.value : x]); const borders = all.find(([key]) => key === 'borders')?.[1]; const isKnown = BORDERS.includes(borders);
  // The numbers of an animation mean nothing without it.
  const left = all.filter(([key, x]) => typeof x === 'string' && !PLAIN.test(x) && !(key === 'borders' && isKnown) && !/^(animation|hover(?!Animation))/.test(key));
  return { ...(isKnown ? { borders } : {}), notes: left.length ? [`${left.map(([key, x]) => `class.${key} (${x})`).join(', ')}${NOT_TAKEN}`] : [] };
}

/** A property that the block names itself keeps the value of the block. What only `styles` or `wrapper` names, and each value for a phone or a tablet, stands over it. */
function withoutBlock(e, named) {
  const notes = []; const out = { ...named };
  for (const [key, styles] of Object.entries(e.css ? (e.meta === 'button' ? OF_BUTTON : OF_TEXT) : {})) for (const layer of ['styles', ...(e.meta === 'button' && key === 'align' ? ['wrapper'] : [])]) for (const name of styles) {
    if (e.css[key] === undefined || e.css[key] === null || e.css[key] === '' || out[layer]?.[name] === undefined) continue;
    if (!isSame(e.css[key], out[layer][name])) notes.push(`${layer}.${name} shows nothing: css.${key} of this element says something else, and that one shows`);
    out[layer] = Object.fromEntries(Object.entries(out[layer]).filter(([k]) => k !== name));
  }
  return { named: out, notes };
}

/** Stands in the notes of a page for each element that gets a frame because the call names one, and no class beside it. */
export const FRAMED = Symbol('framed');
/**
 * `spec`: the spec of the element, its styles in the stored shape. `isPorted`: a kind whose whole sheet is made elsewhere.
 * → { maps: the maps for the node, css: its css block as read, cls: its classes, finish(leaf): { css: what stands behind the generic layer of the node, notes, isFramed } }
 */
export function leafLook(spec, isPorted) {
  const block = readBlock(spec.meta, spec.css); const e = { ...spec, css: block.css }; const { borders, notes: ofClass } = copiedClass(spec.class);
  const given = Object.fromEntries(LAYERS.filter((layer) => e[layer]).map((layer) => [layer, layer === 'styles' ? e.styles : storedMap(e[layer])]));
  const { named, notes: against } = isPorted ? { named: given, notes: [] } : withoutBlock(e, given);
  const base = e.css ? nodeStylesFromCss(e.meta, e.css) : {};
  // The block draws a frame of its own colour. A style that says "none" takes it away.
  const none = base.borderColor && [['border', /^(0\D*|none|hidden)(\s|$)/], ['borderStyle', /^(none|hidden)$/], ['borderWidth', /^0\D*$/]].find(([key, is]) => is.test(cssValue(named.styles?.[key]) ?? ''))?.[0];
  if (none) { for (const key of FRAME) delete base[key]; against.push(`css.borderColor shows nothing: styles.${none} of this element takes the border away`); }
  const { maps, moved, notes } = isPorted ? { maps: named, moved: [], notes: [] } : placeStyles(e.meta, named, { styles: base, extra: { text: { value: e.html ?? cssValue(e.extra?.text) } } });
  return {
    maps: { ...maps, styles: { ...base, ...maps.styles } }, css: e.css, cls: borders ? { borders: { value: borders } } : {},
    finish(leaf) {
      const own = e.css ? (e.meta === 'button' ? buttonCss : textCss)(leaf.id, e.css) : ''; const sentences = (list) => list.map((note) => `${leaf.id}: ${note.replace(/^note: /, '')}`);
      if (isPorted) return { css: own, notes: sentences([...block.notes, ...ofClass]) };
      // The page builder gives some kinds a margin in their styles. The one that the call names replaces it.
      if (!TEXT_KINDS.has(e.meta)) for (const { from, to } of moved) { const side = to.split('.')[1]; if (from.startsWith('styles.') && /^margin/.test(side) && side in leaf.styles) leaf.styles[side] = { value: 0, unit: 'px' }; }
      // The page builder keeps the width and the colour of a border beside the class that hides it. So the class of a copied element decides.
      const frame = borders ? { notes: [] } : placeBorder(e.meta, leaf.class, { ...named, styles: { ...Object.fromEntries(FRAME.filter((key) => base[key]).map((key) => [key, base[key]])), ...named.styles } }, leaf.styles); if (frame.on) leaf.class = { ...leaf.class, ...showBorder(leaf) };
      const beside = own && LAYERS.map((layer) => namedCss(leaf, layer, shortFirst(Object.keys(maps[layer] ?? {})))).join('');
      const icons = iconCss(leaf, e.extra, e.styles);
      const list = [...block.notes, ...ofClass, ...against, ...notes, ...silentStyles(leaf, named), ...['styles', 'tabletStyles', 'mobileStyles'].flatMap((layer) => silentKeys(leaf, layer, Object.keys(maps[layer] ?? {}))), ...icons.notes, ...frame.notes];
      return { css: own + beside + mergeCss('', icons.css), notes: sentences(list), isFramed: Boolean(frame.on) };
    },
  };
}

const MOST = 10;
/** The classes that a copy loses, as one sentence for all its elements: a picture that was round is square now, and that must not stand behind "and 20 more". */
function lostClasses(notes) {
  if (notes.length < 2) return notes; const count = new Map(); for (const note of notes) for (const name of note.slice(note.indexOf(': ') + 2, -NOT_TAKEN.length).split(/, (?=class\.)/)) count.set(name, (count.get(name) ?? 0) + 1);
  const all = [...count].sort((a, b) => b[1] - a[1]); return [`${notes.length} elements: ${all.slice(0, 5).map(([name, n]) => `${name} on ${n}`).join(', ')}${all.length > 5 ? ` and ${all.length - 5} more` : ''}${NOT_TAKEN}`];
}
/** For an answer: the values that visitors do not see, or nothing. A frame that a copy did not have in its source comes first, then the classes that it loses, and both always. */
export function styleNotesOf(notes) {
  const isLost = (note) => note !== FRAMED && note.endsWith(NOT_TAKEN); const list = notes.filter((note) => note !== FRAMED && !isLost(note)); const n = notes.filter((note) => note === FRAMED).length; if (!notes.length) return {};
  return { styleNotes: [...(n ? [`${n} element${n > 1 ? 's get' : ' gets'} a frame, because the call names a border. Is this a copy? If its source has class.borders noBorder, send class along, or leave the border keys out`] : []), ...lostClasses(notes.filter(isLost)), ...list.slice(0, MOST), ...(list.length > MOST ? [`and ${list.length - MOST} more`] : [])] };
}
