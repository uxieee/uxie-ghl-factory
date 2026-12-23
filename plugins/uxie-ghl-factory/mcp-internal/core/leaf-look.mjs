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
import { placeBorder, placeStyles, showBorder, silentStyles } from './style-place.mjs';

const LAYERS = ['styles', ...LAYER_SPEC_KEYS];
// The keys of a `css` block, and the styles that say the same.
const OF_TEXT = { font: ['fontFamily'], color: ['color'], weight: ['fontWeight'], lineHeight: ['lineHeight'], letterSpacing: ['letterSpacing'], align: ['textAlign'] };
const OF_BUTTON = { font: ['fontFamily'], color: ['color'], weight: ['fontWeight'], background: ['backgroundColor', 'background'], radius: ['borderRadius'], borderColor: ['borderColor'], align: ['textAlign'] };
const isSame = (block, value) => [cssValue(value), value?.desktop].filter((x) => x !== undefined).some((x) => String(x) === String(block) || String(x) === `${block}px`);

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

/**
 * `e`: the spec of the element, its styles in the stored shape. `isPorted`: a kind whose whole sheet is made elsewhere.
 * → { maps: the maps for the node, finish(leaf): { css: what stands behind the generic layer of the node, notes } }
 */
export function leafLook(e, isPorted) {
  const given = Object.fromEntries(LAYERS.filter((layer) => e[layer]).map((layer) => [layer, layer === 'styles' ? e.styles : storedMap(e[layer])]));
  const { named, notes: against } = isPorted ? { named: given, notes: [] } : withoutBlock(e, given);
  const base = e.css ? nodeStylesFromCss(e.meta, e.css) : {};
  const { maps, moved, notes } = isPorted ? { maps: named, moved: [], notes: [] } : placeStyles(e.meta, named, { styles: base });
  return {
    maps: { ...maps, styles: { ...base, ...maps.styles } },
    finish(leaf) {
      const block = e.css ? (e.meta === 'button' ? buttonCss : textCss)(leaf.id, e.css) : '';
      if (isPorted) return { css: block, notes: [] };
      // The page builder gives some kinds a margin in their styles. The one that the call names replaces it.
      if (!TEXT_KINDS.has(e.meta)) for (const { from, to } of moved) { const side = to.split('.')[1]; if (from.startsWith('styles.') && /^margin/.test(side) && side in leaf.styles) leaf.styles[side] = { value: 0, unit: 'px' }; }
      const frame = placeBorder(e.meta, leaf.class, named, leaf.styles); if (frame.on) leaf.class = { ...leaf.class, ...showBorder(leaf) };
      const beside = block && LAYERS.map((layer) => namedCss(leaf, layer, Object.keys(maps[layer] ?? {}))).join('');
      const icons = iconCss(leaf, e.extra, e.styles);
      return { css: block + beside + mergeCss('', icons.css), notes: [...against, ...notes, ...silentStyles(leaf, named), ...LAYERS.slice(0, 1).concat(['tabletStyles', 'mobileStyles']).flatMap((layer) => silentKeys(leaf, layer, Object.keys(maps[layer] ?? {}))), ...icons.notes, ...frame.notes].map((note) => `${leaf.id}: ${note.replace(/^note: /, '')}`) };
    },
  };
}

const MOST = 10;
/** For an answer: the values that visitors do not see, or nothing. */
export const styleNotesOf = (notes) => (notes.length ? { styleNotes: [...notes.slice(0, MOST), ...(notes.length > MOST ? [`and ${notes.length - MOST} more`] : [])] } : {});
