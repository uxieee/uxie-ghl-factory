// Where a named style value shows, and which value shows nothing (bl-1093, bl-1096).
//
// Our older versions wrote every style on the box around the element too, and some values showed only there: the alignment of a button, the distance
// above and below a text, a border. The page builder keeps them elsewhere. Here each named value goes where the builder keeps it, and a value that
// cannot show gets a sentence, so that no call ends "ok" without an effect.
import { TEXT_KINDS, cssValue } from './style-layer.mjs';

const TEXT_MARGINS = ['marginTop', 'marginBottom']; const HEADINGS = new Set(['heading', 'sub-heading']);
const LAYERS = [['styles', 'wrapper'], ['tabletStyles', 'tabletWrapper'], ['mobileStyles', 'mobileWrapper']];
const EDGES = ['Top', 'Right', 'Bottom', 'Left']; const LEFT_RIGHT = ['marginLeft', 'marginRight']; const WIDTHS = ['width', 'maxWidth'];
const an = (meta) => (/^[aeiou]/.test(meta) ? `an ${meta}` : `a ${meta}`);
const isAuto = (value) => /^auto$/.test(String(cssValue(value) ?? ''));
const isPercent = (value) => /%/.test(cssValue(value) ?? '');   // calc(100% - 20px) too
const isWidth = (value) => cssValue(value) !== undefined && !/^(auto|none|100%)$/.test(cssValue(value));
/** "4px auto" → its words; brackets hold together. */
const words = (value) => String(cssValue(value) ?? '').match(/(?:[^\s(]+(?:\([^()]*(?:\([^()]*\)[^()]*)*\))?|\([^)]*\))+/g) ?? [];
const stored = (word) => { const m = /^(-?\d+(?:\.\d+)?)(px|%|em|rem|vh|vw)$/.exec(word); return m ? { value: Number(m[1]), unit: m[2] } : word === '0' ? { value: 0, unit: 'px' } : { value: word }; };
/** `margin` as its four sides, the only form that the page builder keeps. */
const sidesOf = (value) => { const w = words(value); const four = [w[0], w[1] ?? w[0], w[2] ?? w[0], w[3] ?? w[1] ?? w[0]]; return EDGES.map((edge, i) => [`margin${edge}`, w.length ? stored(four[i]) : { value: '' }]); };
/** What a map says about one side of the margin, also in the short form. */
export const marginOf = (map, side) => map?.[side] ?? (map?.margin === undefined ? undefined : Object.fromEntries(sidesOf(map.margin))[side]);
const isZero = (value) => /^0(px)?$/.test(String(cssValue(value) ?? '0'));
/** Two distances that stood one inside the other, as one. */
const plus = (a, b) => (isZero(b) || isAuto(a) || isAuto(b) ? a : isZero(a) ? b : a.unit === b.unit && [a, b].every((x) => Number.isFinite(Number(x.value))) ? { value: Number(a.value) + Number(b.value), unit: a.unit } : { value: `calc(${cssValue(a)} + ${cssValue(b)})` });
// They say where the box stands in its column. The element inside the box has no column.
const OF_THE_BOX = ['alignSelf', 'order', 'flex', 'flexGrow', 'flexShrink', 'flexBasis'];

// What they show is narrower than their box, whatever their width is.
const LOOSE = ['button', 'image', 'svg', 'qr-code'];
// Their alignment moves them in their box. A drawing (svg) stands in a block of its own, and only margins move that block.
const ALIGNED = ['button', 'image', 'qr-code'];

const notMoved = (at, what) => `${at} does not move a ${what} that has a maxWidth: name marginLeft / marginRight auto`;

/**
 * `named`: the maps of one call, in the stored shape. `node`: the element as it was. → { maps, moved: [{ from, to }], notes, split, placed }
 *
 * A side that goes to the wrapper takes the older values of the same side for phones and tablets along: they stood on the element, and would add to the
 * new one. split: { layer: { side: value } }, what stays of a stored `margin` when one side of it goes. placed: the layers in which the call says where
 * the element stands in its column. There its box must be as wide as the column (restyle.mjs takes an old width off it).
 */
export function placeStyles(meta, named, node = {}) {
  const maps = Object.fromEntries(Object.entries(named).filter(([, map]) => map).map(([layer, map]) => [layer, { ...map }]));
  const moved = []; const notes = []; const placed = new Set();
  const widthAt = (own, key) => [named[own], node[own], named.styles, node.styles].map((map) => map?.[key]).find((x) => x !== undefined);
  const isText = TEXT_KINDS.has(meta); const isPart = (own) => WIDTHS.some((key) => isPercent(widthAt(own, key))); const isFixed = (own) => isWidth(widthAt(own, 'width')) && !isPercent(widthAt(own, 'width'));
  const names = (layer, keys) => keys.some((key) => named[layer]?.[key] !== undefined); const isPlacing = (own, box) => names(own, [...WIDTHS, 'margin', ...LEFT_RIGHT]) || names(box, ['margin', ...LEFT_RIGHT]);
  /** Does the call name an alignment for this layer, and no auto margins, which would go first? */
  const isAlignedBy = (own, box) => ALIGNED.includes(meta) && [own, ...(meta === 'button' ? [box] : [])].some((layer) => cssValue(named[layer]?.textAlign) !== undefined) && ![own, box].some((layer) => LEFT_RIGHT.some((side) => isAuto(marginOf(named[layer], side))));
  const noWidth = (keys) => `${keys.join(', ')} auto shows nothing: this ${meta} is as wide as its column; name a width in % too, or a maxWidth`;
  /** Who carries auto margins. The box, for what is narrower than it. But a box with auto margins is as wide as what stands in it, and a percentage would count from there.
   *  Then a button or a picture is aligned instead. A maxWidth is on the block around a picture or a drawing, and only margins of its own move that block. */
  const holderOf = (own) => {
    if (!LOOSE.includes(meta)) return 'element'; const hasMost = meta !== 'button' && isWidth(widthAt(own, 'maxWidth'));
    return meta === 'svg' ? (hasMost || isPart(own) ? 'element' : 'box') : !isPart(own) ? 'box' : hasMost ? 'element' : 'alignment';
  };
  const align = (own, box, sides) => { const layer = meta === 'button' ? box : own; if (named[box]?.textAlign === undefined) maps[layer] = { ...maps[layer], textAlign: { value: sides.length === 2 ? 'center' : sides[0] === 'marginLeft' ? 'right' : 'left' } }; return layer; };
  for (const [own, box] of LAYERS) {
    if ((ALIGNED.includes(meta) && cssValue(named[own]?.textAlign) !== undefined) || (meta === 'button' && cssValue(named[box]?.textAlign) !== undefined)) placed.add(own);
    if (!named[own]) continue;
    const move = (key, target, value, layer = box) => {
      delete maps[own][key];
      // What the call names itself goes first.
      if (named[layer]?.[target] !== undefined) { notes.push(`${own}.${key} shows nothing: this call names ${layer}.${target} too`); return; }
      maps[layer] = { ...maps[layer], [target]: value }; moved.push({ from: `${own}.${key}`, to: `${layer}.${target}` });
    };
    if (meta === 'image' && words(named[own].border).length === 3) for (const word of words(named[own].border)) {   // the page builder puts these three on the picture
      const key = /^(\d|\.\d|thin$|medium$|thick$)/.test(word) ? 'borderWidth' : /^(none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/.test(word) ? 'borderStyle' : 'borderColor'; if (named[own][key] === undefined) move('border', key, stored(word), own);
    }
    // A weight has one value for each device, in the styles.
    const weight = (TEXT_KINDS.has(meta) || meta === 'button') && named[own].fontWeight; const device = { tabletStyles: 'tablet', mobileStyles: 'mobile' }[own];
    if (weight && (device || (cssValue(weight) !== undefined && weight.desktop === undefined && weight.mobile === undefined))) {
      // The page builder stores "normal" and no number, and the words in an <h2> then have the 500 of the base styles.
      const value = !device && HEADINGS.has(meta) && cssValue(weight) === 'normal' && /<h[1-6]\b/i.test(node.extra?.text?.value) ? '500' : String(cssValue(weight) ?? weight[device] ?? '');
      if (device) { delete maps[own].fontWeight; moved.push({ from: `${own}.fontWeight`, to: 'styles.fontWeight' }); }
      maps.styles = { ...maps.styles, fontWeight: device ? { ...(maps.styles?.fontWeight ?? node.styles?.fontWeight ?? { value: '' }), [device]: value } : { value: '', desktop: value, mobile: value } };
    }
    for (const key of OF_THE_BOX) if (named[own][key] !== undefined) move(key, key, named[own][key]);
    const margins = [...(named[own].margin === undefined ? [] : sidesOf(named[own].margin).filter(([side]) => named[own][side] === undefined).map(([side, value]) => ['margin', side, value])), ...EDGES.map((edge) => `margin${edge}`).filter((side) => named[own][side] !== undefined).map((side) => [side, side, named[own][side]])];
    const autos = margins.filter(([, side, value]) => /Left|Right/.test(side) && isAuto(value)).sort((a, b) => a[1].localeCompare(b[1]));
    for (const [key, side, value] of margins) if (!autos.some(([, auto]) => auto === side)) move(key, side, value);
    if (autos.length) {
      placed.add(own); const how = holderOf(own);
      if (how === 'alignment') {
        delete maps[own][autos[0][0]]; const layer = align(own, box, autos.map(([, side]) => side)); for (const [key] of autos) { delete maps[own][key]; moved.push({ from: `${own}.${key}`, to: `${layer}.textAlign` }); }
      } else if (how === 'box') for (const [key, side, value] of autos) move(key, side, value);
      else {
        delete maps[own].margin; for (const [, side, value] of autos) maps[own][side] = value;
        if (!WIDTHS.some((key) => isWidth(widthAt(own, key)))) notes.push(noWidth(autos.map(([, side]) => `${own}.${side}`)));
      }
    }
    // Its own rule aligns the words in a wide button. Its box aligns the button.
    if (meta === 'button' && named[own].textAlign !== undefined && maps[box]?.textAlign === undefined) { maps[box] = { ...maps[box], textAlign: named[own].textAlign }; moved.push({ from: `${own}.textAlign`, to: `${box}.textAlign` });
      // The phone and the tablet keep the place that they name themselves.
      if (own === 'styles') for (const [device, its] of LAYERS.slice(1)) if (cssValue(node[device]?.textAlign) !== undefined && node[its]?.textAlign === undefined && named[device]?.textAlign === undefined && named[its]?.textAlign === undefined) { maps[its] = { ...maps[its], textAlign: node[device].textAlign }; moved.push({ from: `${device}.textAlign`, to: `${its}.textAlign`, isKept: true }); }
    }
  }
  // A box with auto margins is as wide as what stands in it: a percentage counts from there, a video or a form without a width is 0 px wide, and an
  // alignment moves nothing. The margins are from this call, from an older one, or from the CSS of the box alone (restyle.mjs). They go where they work.
  // Where the call names an alignment, that one decides, and they go.
  const dropped = [];
  for (const [own, box] of LAYERS) {
    const isAligned = isAlignedBy(own, box); if (!isPlacing(own, box) && !isAligned && !(own !== 'styles' && isPlacing('styles', 'wrapper'))) continue;
    if (isPart(own) && names(own, WIDTHS)) placed.add(own);
    const sides = LEFT_RIGHT.filter((side) => isAuto([maps[box], node[box], maps.wrapper, node.wrapper].map((map) => marginOf(map, side)).find((x) => x !== undefined))); if (!sides.length) continue;
    const how = isPart(own) || (!LOOSE.includes(meta) && !isText && !isFixed(own)) ? holderOf(own) : 'box'; if (how === 'box' && !isAligned) { if (names(own, WIDTHS)) placed.add(own); continue; }
    const hasMost = isAligned && meta !== 'button' && isWidth(widthAt(own, 'maxWidth')); if (hasMost && meta === 'image' && isWidth(widthAt(own, 'width'))) notes.push(notMoved(`${own}.textAlign`, 'picture'));   // without a width silentStyles says it
    if (hasMost && how === 'box') continue;
    placed.add(own); maps[box] = { ...maps[box], ...Object.fromEntries(sides.map((side) => [side, { value: 0, unit: 'px' }])) };
    if (how === 'element') {
      maps[own] = { ...maps[own], ...Object.fromEntries(sides.map((side) => [side, { value: 'auto' }])) };
      if (sides.some((side) => isAuto(marginOf(named[box], side))) && !WIDTHS.some((key) => isWidth(widthAt(own, key)))) notes.push(noWidth(sides.map((side) => `${box}.${side}`)));
      continue;
    }
    const layer = isAligned ? (meta === 'button' ? box : own) : align(own, box, LEFT_RIGHT.filter((side) => sides.includes(side) || isAuto(marginOf(named[own], side))));
    for (const side of sides) { const isOwn = isAuto(marginOf(node[own], side)); if (isOwn) dropped.push([own, side]); moved.push({ from: `${isOwn ? own : box}.${side}`, to: `${layer}.textAlign` }); }
  }
  const split = {};
  const gone = moved.filter(({ to }) => /\.margin/.test(to)).map(({ from, to }) => [from.split('.')[0], to.split('.')[1]]);
  /** An older value of one side, from the element to its box. */
  const carry = (own, box, side) => {
    const old = marginOf(node[own], side); if (old === undefined || marginOf(named[own], side) !== undefined) return;
    if (named[box]?.[side] === undefined) maps[box] = { ...maps[box], [side]: plus(old, node[box]?.[side] ?? node.wrapper?.[side]) };
    moved.push({ from: `${own}.${side}`, to: `${box}.${side}` }); gone.push([own, side]);
  };
  for (const [own, side] of [...gone]) if (own === 'styles') for (const [device, box] of LAYERS.slice(1)) carry(device, box, side);
  gone.push(...dropped);
  for (const [own, box] of LAYERS) {
    const sides = gone.filter(([layer]) => layer === own).map(([, side]) => side); if (!sides.length || node[own]?.margin === undefined) continue;
    // Above and below a text, the page builder shows only the distance of the wrapper.
    if (isText) for (const side of TEXT_MARGINS) if (!sides.includes(side) && node[own][side] === undefined) { carry(own, box, side); sides.push(side); }
    split[own] = Object.fromEntries(sidesOf(node[own].margin).filter(([side]) => !sides.includes(side) && node[own][side] === undefined && named[own]?.[side] === undefined));
  }
  return { maps, moved, notes, split, placed };
}

/** A short name stands for these. The later of the two decides, so an old one must not stay behind the new one. */
export const LONG = Object.freeze({
  margin: EDGES.map((edge) => `margin${edge}`), padding: EDGES.map((edge) => `padding${edge}`), background: ['backgroundColor', 'backgroundImage', 'backgroundPosition', 'backgroundRepeat', 'backgroundSize', 'backgroundAttachment'],
  border: ['borderWidth', 'borderStyle', 'borderColor', ...EDGES.map((edge) => `border${edge}`)], borderRadius: ['borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius'],
});
/** The names of one call: a short name before its own parts, so that the part decides, in whatever order the call names them. */
export const shortFirst = (keys) => { const late = keys.filter((key) => Object.keys(LONG).some((name) => keys.includes(name) && LONG[name].includes(key))); return [...keys.filter((key) => !late.includes(key)), ...late]; };
/** The same in a stored map, where the page builder compiles key after key: what `named` names goes behind the rest of its family. */
export function inFamilyOrder(map, named) {
  const isKin = (key) => LONG[key] || Object.keys(LONG).some((name) => name in map && LONG[name].includes(key));
  for (const key of shortFirst(Object.keys(named).filter((key) => key in map && isKin(key)))) { const value = map[key]; delete map[key]; map[key] = value; }
  return map;
}

const BORDER = /^border(?!.*Radius|Collapse|Spacing|Image)/;
/** A frame is these three. A browser draws one that has a style and no width, so they move together. */
export const FRAME = Object.freeze(['borderWidth', 'borderStyle', 'borderColor']);
// On recorded pages the page builder shows the border of these through a class.
const SEEN = new Set(['button', 'section', 'row', 'col']);
/** The class that shows a border, for this node. */
export const showBorder = (node) => { if (typeof node.classStr === 'string') node.classStr = node.classStr.replace(/\bnoBorder\b/, 'borderFull'); return { borders: { value: 'borderFull' } }; };
const DEVICE_LAYERS = ['tabletStyles', 'mobileStyles'];
/**
 * HighLevel's class `noBorder` hides every border of an element. → { on, notes }: `on` when the call names a border that must show, so the class
 * must become `borderFull`. `styles`: the styles after the call. `onBox`: an older version drew this frame on the box around the element. Then each
 * named part of the border takes the whole frame from there.
 */
export function placeBorder(meta, cls, named, styles, onBox = false) {
  const off = { on: false, isHidden: false, notes: [] }; const now = cls?.borders?.value ?? cls?.borders; const half = { borderTop: 'top border', borderBottom: 'bottom border', borderTopBottom: 'top and bottom border' }[now];
  // A class for one side hides the others. Whoever names a whole border may want all four.
  if (half && (named.styles?.border !== undefined || (named.styles?.borderWidth !== undefined && named.styles?.borderStyle !== undefined))) return { ...off, notes: [`this ${meta} shows only its ${half} (class ${now}); choose another border in the page builder for all four sides`] };
  if (now !== 'noBorder') return off;
  const keys = Object.keys(named.styles ?? {}).filter((key) => BORDER.test(key) && cssValue(named.styles[key]) !== undefined);
  const device = DEVICE_LAYERS.flatMap((layer) => Object.keys(named[layer] ?? {}).filter((key) => BORDER.test(key)).map((key) => `${layer}.${key}`));
  const isNone = (key) => /^(0\D*|none|hidden)(\s|$)/.test(cssValue(styles[key]) ?? '');
  const lines = keys.filter((key) => /(Width|Style)$|^border(Top|Right|Bottom|Left)?$/.test(key) && !isNone(key));
  const whole = lines.some((key) => !FRAME.includes(key)) || (cssValue(styles.borderWidth) !== undefined && !isNone('borderWidth') && cssValue(styles.borderStyle) !== undefined && !isNone('borderStyle'));
  if ((lines.length || (onBox && keys.length)) && whole) return { on: true, isHidden: false, notes: SEEN.has(meta) ? [] : [`the border needs HighLevel's class borderFull, which this call sets; nobody has seen that on a live ${meta} yet, so look at the page`] };
  const shown = keys.filter((key) => !isNone(key));
  return { on: false, isHidden: true, notes: [...(shown.length ? [`${shown.map((key) => `styles.${key}`).join(', ')} shows nothing: this ${meta} has no border; name borderWidth, borderStyle and borderColor`] : []),
    ...(device.length ? [`${device.join(', ')} shows nothing: this ${meta} has no border; name it in styles first`] : [])] };
}

// The styles of an element that visitors see are CSS properties. (Standard names, without the ones that make no sense on an element.)
const names = (list) => list.trim().split(/\s+/);
const CSS = new Set([...names(`accentColor alignContent alignItems alignSelf all animation animationDelay animationDirection animationDuration
  animationFillMode animationIterationCount animationName animationPlayState animationTimingFunction appearance aspectRatio backdropFilter backfaceVisibility background
  backgroundAttachment backgroundBlendMode backgroundClip backgroundColor backgroundImage backgroundOrigin backgroundPosition backgroundPositionX backgroundPositionY
  backgroundRepeat backgroundSize blockSize border borderBlock borderCollapse borderColor borderImage borderInline borderRadius borderSpacing borderStyle borderWidth bottom
  boxDecorationBreak boxShadow boxSizing breakAfter breakBefore breakInside captionSide caretColor clear clip clipPath color colorScheme columnCount columnFill columnGap columnRule
  columnSpan columnWidth columns contain content contentVisibility cursor direction display filter flex flexBasis flexDirection flexFlow flexGrow flexShrink flexWrap
  float font fontFamily fontFeatureSettings fontKerning fontOpticalSizing fontSize fontSizeAdjust fontStretch fontStyle fontSynthesis fontVariant fontVariantCaps
  fontVariantLigatures fontVariantNumeric fontVariationSettings fontWeight gap grid gridArea gridAutoColumns gridAutoFlow gridAutoRows gridColumn gridColumnEnd gridColumnStart
  gridRow gridRowEnd gridRowStart gridTemplate gridTemplateAreas gridTemplateColumns gridTemplateRows height hyphens imageRendering inlineSize inset insetBlock insetInline
  isolation justifyContent justifyItems justifySelf left letterSpacing lineBreak lineHeight listStyle listStyleImage listStylePosition listStyleType margin marginBlock
  marginInline mask maskClip maskImage maskMode maskOrigin maskPosition maskRepeat maskSize maxHeight maxWidth minHeight minWidth mixBlendMode objectFit objectPosition opacity
  order orphans outline outlineColor outlineOffset outlineStyle outlineWidth overflow overflowAnchor overflowWrap overflowX overflowY overscrollBehavior padding paddingBlock
  paddingInline perspective perspectiveOrigin placeContent placeItems placeSelf pointerEvents position quotes resize right rotate rowGap scale scrollBehavior scrollMargin
  scrollPadding scrollSnapAlign scrollSnapStop scrollSnapType scrollbarColor scrollbarWidth shapeMargin shapeOutside tabSize tableLayout textAlign textAlignLast textDecoration
  textDecorationColor textDecorationLine textDecorationStyle textDecorationThickness textEmphasis textIndent textJustify textOrientation textOverflow textRendering textShadow
  textTransform textUnderlineOffset textWrap top touchAction transform transformOrigin transformStyle transition transitionDelay transitionDuration transitionProperty
  transitionTimingFunction translate unicodeBidi userSelect verticalAlign visibility whiteSpace widows width willChange wordBreak wordSpacing wordWrap writingMode zIndex zoom`),
...EDGES.flatMap((edge) => [`margin${edge}`, `padding${edge}`, `border${edge}`, `border${edge}Color`, `border${edge}Style`, `border${edge}Width`]),
'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomLeftRadius', 'borderBottomRightRadius']);
export const isCssName = (key) => CSS.has(key) || /^(--|webkit|Webkit)/.test(key) || (key.includes('-') && CSS.has(key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())));
const OF_TEXT = new Set(names('color font fontFamily fontSize fontWeight fontStyle fontVariant letterSpacing lineHeight textDecoration textIndent textShadow textTransform whiteSpace wordSpacing'));
// Keys that the page builder has and that a rule of our own writes, or that have a sentence of their own (restyle.mjs).
const KNOWN = { button: ['iconColor', 'secondaryColor'], text: ['boldTextColor', 'italicTextColor', 'underlineTextColor', 'linkTextColor'] };

export const NO_WORDS = ['image', 'video', 'svg', 'divider', 'qr-code', 'map'];

/** One sentence for each named style that shows nothing on this kind of element, whatever its value is. */
export function silentStyles(node, named) {
  const { meta } = node; const isText = TEXT_KINDS.has(meta); const out = [];
  for (const [own] of LAYERS) for (const [key, value] of Object.entries(named[own] ?? {})) {
    const at = `${own}.${key}`; const isWeight = /^fontWeight/.test(key);
    if (cssValue(value) === undefined && isWeight && value && !isText && meta !== 'button' && !NO_WORDS.includes(meta)) out.push(`visitors see ${at} of ${an(meta)} after the next save in the page builder`);
    if (cssValue(value) === undefined && !(isWeight && NO_WORDS.includes(meta))) continue;
    if ((isText || meta === 'button') && key === 'fontSize') out.push(`${at} does not size the words of ${an(meta)}: that is extra.desktopFontSize and extra.mobileFontSize`);
    else if (NO_WORDS.includes(meta) && OF_TEXT.has(key)) out.push(`${at} shows nothing on ${an(meta)}: it has no words`);
    else if (/^object(Fit|Position)$/.test(key)) out.push(`${at} shows nothing: it does not reach a picture`);
    else if (['image', 'qr-code'].includes(meta) && key === 'textAlign' && isWidth(node[own]?.maxWidth ?? node.styles?.maxWidth) && !(meta === 'image' && isWidth(node[own]?.width ?? node.styles?.width))) out.push(notMoved(at, meta === 'image' ? 'picture' : meta));
    else if (meta === 'video' && key === 'textAlign') out.push(`${at} does not move a video: name a width and marginLeft / marginRight auto`);
    else if (meta === 'button' && key === 'secondaryColor' && !cssValue(node.extra?.subText)) out.push(`${at} is the colour of the sub text, and this button has none`);
    else if (meta === 'button' && key === 'iconColor' && own === 'styles' && !['iconStart', 'iconEnd'].some((icon) => node.extra?.[icon]?.value?.unicode || node.extra?.[icon]?.value?.name)) out.push(`${at} is the colour of the icon, and this button has none`);
    else if (!isCssName(key) && !isWeight && !(own === 'styles' && (KNOWN[isText ? 'text' : meta] ?? []).includes(key))) out.push(`${at} is no CSS property: visitors see nothing of it, unless the page builder knows it and saves the page`);
  }
  return out;
}
