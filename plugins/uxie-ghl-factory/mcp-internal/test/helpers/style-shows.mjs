// Every value that a call can name on an element, and whether the stylesheet shows it. For the tests of a set and of a build.
import { PAGE_SCOPE, TEXT_KINDS, cssValue } from '../../core/style-layer.mjs';

export const px = (value) => ({ value, unit: 'px' }); export const v = (value) => ({ value }); const pct = (value) => ({ value, unit: '%' }); export const AUTO = { marginLeft: v('auto'), marginRight: v('auto') };
export const KINDS = ['heading', 'sub-heading', 'paragraph', 'bulletList', 'rich-text', 'button', 'image', 'image-feature', 'svg', 'video', 'form', 'survey', 'calendar', 'divider', 'custom-code', 'social-icons', 'nav-menu', 'nav-menu-v2', 'faq', 'map', 'countdown', 'progress-bar', 'blog', 'number-counter', 'logo-showcase', 'qr-code', 'pricing-table', 'testimonial', 'image-slider'];
const VALUES = { textAlign: ['left', 'center', 'right'].map(v), marginLeft: [px(41), v('auto'), px(-15)], marginRight: [px(42), v('auto')], marginTop: [px(43), px(-15)], marginBottom: [px(44)], margin: [px(45), v('0 auto'), v('10px 20px'), v('calc(1px + 2px) 4px 5px')], paddingTop: [px(31)], paddingLeft: [px(33)], padding: [px(35), v('10px 20px')],
  backgroundColor: [v('#aa0001')], background: [v('#aa0002'), v('linear-gradient(90deg,#aa0003,#00aa04)')], color: [v('#aa0007')], borderRadius: [px(19), pct(50)], borderWidth: [px(5)], borderStyle: [v('dashed')], borderColor: [v('#aa0008')], border: [v('6px solid #aa0009')], borderTop: [v('6px solid #aa0009')], borderBottom: [v('6px solid #aa0009')],
  boxShadow: [v('0 4px 8px #aa000a')], width: [px(240), pct(50), pct(100), v('auto')], maxWidth: [px(240), pct(50)], height: [px(210)], minHeight: [px(211)], opacity: [v('0.4')], lineHeight: [v('3')], letterSpacing: [px(6)], fontFamily: [v('monospace')], fontSize: [px(39)], fontWeight: [v('200'), { desktop: '200', mobile: '200' }], textTransform: [v('uppercase')],
  textShadow: [v('0 1px 2px #aa000b')], display: [v('none'), v('flex')], alignSelf: [v('flex-end'), v('center')], order: [v('-1')], flex: [v('1')], position: [v('absolute')], transform: [v('rotate(5deg)')], objectFit: [v('cover')], iconColor: [v('#aa000f')], secondaryColor: [v('#aa0010')], linkTextColor: [v('#aa000c')], padingTop: [px(3)] };
export const SETS = [...Object.entries(VALUES).flatMap(([key, list]) => list.map((value) => ({ [key]: value }))), AUTO, { borderWidth: px(5), borderStyle: v('solid'), borderColor: v('#aa0011') }, { width: px(240), ...AUTO }, { width: pct(50), ...AUTO }, { maxWidth: px(240), ...AUTO }];
export const SEED = { paddingTop: px(11), paddingLeft: px(12), marginTop: px(13), marginLeft: px(14), backgroundColor: v('#0000aa'), color: v('#0000ab'), borderRadius: px(3), borderWidth: px(2), borderStyle: v('solid'), borderColor: v('#0000ac'), width: px(400), textAlign: v('right'), opacity: v('0.9') };

export const P = `.${PAGE_SCOPE}`; export const kebab = (k) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`); export const rule = (sel, map) => `${P} ${sel}{${Object.entries(map).map(([k, x]) => `${kebab(k)}:${cssValue(x)}`).join(';')}}`;
export const PHONE = '@media screen and (min-width:0px) and (max-width:767px)'; export const OWN = { marginTop: px(0), marginBottom: px(0), marginLeft: px(0), marginRight: px(0) };
/** What the cascade gives: `where` → property → value. The two classes of a text stand on one element, so the later rule of the two decides. */
export const cascade = (css, isText, isPhone) => {
  const out = { box: {}, el: {}, img: {} }; const SHORT = { margin: ['Top', 'Right', 'Bottom', 'Left'], padding: ['Top', 'Right', 'Bottom', 'Left'] };
  const place = (sel) => (sel.endsWith('.image-container img') || sel.endsWith('.img-container img') ? 'img' : sel === `${P} .cx-1` || (isText && sel === `${P} .x-1`) ? 'el' : sel === `${P} .x-1` || sel === `${P} #x-1` ? 'box' : null);
  const read = (text) => { for (const m of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) for (const sel of m[1].split(',')) { const where = place(sel.trim()); if (!where) continue; for (const d of m[2].match(/(?:[^;(]|\([^)]*(?:\([^)]*\)[^)]*)*\))+/g) ?? []) { const [prop, ...rest] = d.split(':'); const value = rest.join(':').trim(); const p = prop.trim();
    if (SHORT[p]) { for (const side of SHORT[p]) delete out[where][`${p}-${side.toLowerCase()}`]; } if (p === 'background') delete out[where]['background-color']; if (p === 'border') for (const k of ['border-width', 'border-style', 'border-color', 'border-top', 'border-bottom']) delete out[where][k]; if (/^border-(width|style|color)$/.test(p)) for (const k of ['border-top', 'border-bottom']) delete out[where][k]; out[where][p] = value; } } };
  for (const part of css.split(/(@media[^{]+\{(?:[^{}]+\{[^{}]*\})*\})/)) { if (!part.startsWith('@media')) read(part); else if (isPhone && part.startsWith(PHONE)) read(part.slice(part.indexOf('{') + 1, -1)); } return out;
};
const isBorder = (key) => /^border(?!Radius)/.test(key); const words = (x) => cssValue(x); export const FAMILY = (key) => key.replace(/[A-Z].*/, ''); export const LOOSE = ['button', 'image', 'svg', 'qr-code']; export const ALIGNED = ['button', 'image', 'qr-code'];

/** Why a named value does not show, or null. */
export function lost(meta, layer, named, before, after, notes, node, css) {
  const at = cascade(css, TEXT_KINDS.has(meta), layer !== 'styles'); const said = (key) => notes.some((n) => n.includes(`${layer}.${key}`)); const out = [];
  for (const [key, value] of Object.entries(named)) {
    if (said(key)) continue; const want = words(value);
    if (key === 'fontWeight') { if (!(want === '200' && !TEXT_KINDS.has(meta) && meta !== 'button' ? at.el['font-weight'] === '200' : layer === 'styles' ? node.styles.fontWeight.desktop === '200' && node.styles.fontWeight.mobile === '200' : node.styles.fontWeight.mobile === '200') || !css.includes('font-weight:200')) out.push(key); continue; }
    if (key === 'secondaryColor' || key === 'linkTextColor' || key === 'iconColor') { out.push(key); continue; }
    if (/^margin/.test(key)) {   // the box carries it; auto margins need a width, or they become an alignment
      const isIt = /auto/.test(want); const align = meta === 'button' ? at.box['text-align'] : at.el['text-align']; const width = named.width ?? (layer === 'styles' ? before.width : before.width);
      const isHalf = /%$/.test(cssValue(width) ?? ''); if (isIt && ALIGNED.includes(meta) && isHalf) { if (!['center', 'right', 'left'].includes(align)) out.push(key); continue; }
      const holder = isIt && (!LOOSE.includes(meta) || (meta === 'svg' && (isHalf || named.maxWidth))) ? at.el : at.box; const sides = key === 'margin' ? (isIt ? ['margin-left', 'margin-right'] : ['margin-top', 'margin-left']) : [kebab(key)];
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

