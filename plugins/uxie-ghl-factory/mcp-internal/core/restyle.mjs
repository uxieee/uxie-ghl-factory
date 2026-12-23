// The CSS for the values that a `set` names, and only for those (bl-490, bl-1103, bl-1249).
//
// It wrote the whole style map of the element, on the class of its wrapper. So a new corner radius put the stored padding and colour of a button
// or a picture on the box around it too: twice the padding, a colour behind the button. The page builder writes them on the element (cID), and
// for a picture on the picture. Here each named value goes there, and css-merge.mjs puts it in the place of the old one.
import { GONE, onlySome, valueIn } from './css-merge.mjs';
import { PAGE_SCOPE, cssValue, nodeLayerCss } from './style-layer.mjs';

const kebab = (key) => key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const isGone = (key, value) => cssValue(value) === undefined || (key === 'background' && cssValue(value) === 'none');
const wrapperOf = (node) => `.${PAGE_SCOPE} .${node.id}`;

/** The rules for the named keys of one map of the node (styles, wrapper, mobileStyles, …). A value that is empty now is GONE. */
export function namedCss(node, layer, keys) {
  return keys.map((key) => {
    const value = node[layer]?.[key]; const gone = isGone(key, value);
    const css = nodeLayerCss({ id: node.id, type: node.type, meta: node.meta, extra: { nodeId: node.extra?.nodeId ?? node.id, elementVersion: node.extra?.elementVersion }, [layer]: { [key]: gone ? { value: GONE } : value } });
    // A width of the wrapper stops it from growing; without one, or with auto, it may grow again.
    return key === 'width' && (gone || cssValue(value) === 'auto') ? css.replace(/;flex:0 0 auto!important/g, '').replace(/(width:[^;}]+)/g, `$1;flex:${GONE}`) : css;
  }).join('');
}

/** What `set` wrote on the wrapper before (see above): the old value of a named key, unless the wrapper has that key itself. */
export function strayCss(sheet, node, before, keys) {
  if (node.type !== 'element') return '';
  return keys.filter((key) => !isGone(key, before.styles?.[key]) && node.wrapper?.[key] === undefined && valueIn(sheet, wrapperOf(node), kebab(key)) === cssValue(before.styles[key])).map((key) => `${wrapperOf(node)}{${kebab(key)}:${GONE}}`).join('');
}

/** The named keys that no rule of the element shows: a margin of a text belongs to its wrapper, the others wait for the page builder. */
export function silentKeys(node, keys) {
  return keys.filter((key) => !/^fontWeight/.test(key) && !isGone(key, node.styles?.[key]) && !namedCss(node, 'styles', [key])).map((key) => (/^margin/.test(key)
    ? `note: styles.${key} shows nothing on a ${node.meta}; use wrapper.${key}` : `note: visitors see styles.${key} of a ${node.meta} after the next save in the page builder`));
}

const DEVICES = { mobile: /max-width:\s*767px/, tablet: /max-width:\s*1024px/ };
/** Of the size rules of an element (`css`) only what the named sizes and weights decide. A size for all devices decides each device. */
export function namedSizes(css, { extra = {}, styles = {} }) {
  const isSub = (key) => /^subText|Sub$/.test(key); const isFor = (key, group) => (/mobile/i.test(key) ? DEVICES.mobile.test(group) : /tablet/i.test(key) ? DEVICES.tablet.test(group) : true);
  const named = [...Object.keys(extra).filter((key) => /FontSize$/.test(key)).map((key) => ['font-size', key]), ...Object.keys(styles).filter((key) => /^fontWeight/.test(key)).map((key) => ['font-weight', key])];
  // The page builder writes "undefined" for a size that is not set, and a browser drops it.
  return onlySome(css, ({ selector, prop, value, group }) => !/undefined|\[object/.test(value) && named.some(([of, key]) => of === prop && isSub(key) === selector.includes('.sub-heading-button') && isFor(key, group)));
}

const ICON = ['content', 'font-family', 'font-weight', 'color'];
/** The icons of a button, as the page builder writes them (buttonElementStyle), when the call names one: { css, notes }. */
export function iconCss(node, extra = {}, styles = {}) {
  if (node.meta !== 'button') return { css: '', notes: [] };
  const notes = []; const color = cssValue(node.styles?.iconColor) ?? GONE;
  const named = [['iconStart', 'start'], ['iconEnd', 'end']].filter(([key]) => extra[key] !== undefined || styles.iconColor !== undefined);
  const css = named.map(([key, side]) => {
    const { unicode, fontFamily, name } = node.extra?.[key]?.value ?? {}; const isSet = typeof unicode === 'string' && /^[\da-f]{2,6}$/i.test(unicode);
    if (!isSet && name) notes.push(`note: visitors see the icon ${key} after the next save in the page builder`);
    const rule = (pseudo, values) => `.${node.id} .button-icon-${side}${pseudo}{${ICON.map((prop, i) => `${prop}:${values?.[i] ?? GONE}`).join(';')}}`;
    // Older sheets write ::before.
    return rule('::before', null) + rule(':before', isSet ? [`"\\${unicode}"`, `"${String(fontFamily ?? '').replace(/["\\]/g, '')}"`, 'bold', color] : null);
  }).join('');
  return { css, notes };
}
