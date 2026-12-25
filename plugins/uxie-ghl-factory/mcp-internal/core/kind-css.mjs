// The page builder's PER-KIND style layer, reimplemented as data: the rules a nav menu, an order form, a PDP block… adds
// on top of the generic layer (style-layer.mjs) every time the builder saves the page. Each kind's behaviour was measured
// offline, black box — the builder's fresh node, then one input at a time, then every pair of inputs that switches rules
// on or off (knowledge sniffs/funnels-wave30-kind-css-2026-09-29 14/15/16-*.mjs, learn/spec.*.json) — and stored in
// kind-css-spec.mjs (GENERATED) as ordered rules with holes and presence conditions. This module only renders that data.
//
// A node whose inputs fall outside what was measured (an unknown key, a value no probe covered) is REFUSED, not guessed:
// the caller keeps the builderStyling warning for it.
import { KIND_CSS_SPEC, KIND_CSS_SOURCE } from './kind-css-spec.mjs';

/** "#abc" / "#aabbcc" → "r,g,b"; anything else → "undefined" (what the builder writes for a colour it cannot read). */
const hexTriplet = (hex) => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(typeof hex === 'string' ? hex : '');
  if (!m) return 'undefined';
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',');
};

// How an input value is written into a rule. `palette` is the page's general.colors ([{ label, value }]).
// `or:X` — the value when it is set, else the literal X (a padding or border part with a fallback)
// `nn:X` — the value unless it is missing (absent or null), else the literal X; an empty string stays empty
// `m:[[key, X], …]` — the value, except that a value whose key is listed writes its X (a border style that falls back to
//   `solid`, a padding part to `0`): the fragment a literal class contributes to a rule shared with other inputs. An X of
//   `{ref: n}` writes what input n (an index into the spec's leaves) writes — a tablet size that falls back to the desktop one.
const LUT = new Map();
const lut = (name) => { let m = LUT.get(name); if (!m) { m = new Map(JSON.parse(name.slice(2))); LUT.set(name, m); } return m; };
export const lutKey = (v) => (v === undefined ? '\u2205' : JSON.stringify(v));
// logo-showcase duration and mobile size. The duration uses the logo count, the width, the spacing and the speed together.
// A missing width falls back to 75. A missing spacing falls back to 20. A missing speed falls back to 1. The string "0" does not fall back.
// count 0 writes 0.1. A speed of 11 or more writes 0.1. Mobile width and unit fall back to the desktop size, then to 75 and px.
const logoWidthPx = (value, unit, count) => {
  const s1 = value || '75';
  const l1 = unit || 'px';
  const n = s1 === 'auto' ? 100 : Number(s1);
  const u = s1 === 'auto' ? '%' : l1;
  if (u === '%') return n / 100 * 1170 / count;
  if (u === 'rem' || u === 'em') return n * 16;
  if (u === 'vh') return n / 100 * 800;
  if (u === 'vw') return n / 100 * 1200;
  return n;
};
const logoDuration = (node, mobile) => {
  const list = node?.extra?.sliderList?.value;
  const count = (list && list.length) || 0;
  const deskValue = node?.styles?.logoWidth?.value;
  const deskUnit = node?.styles?.logoWidth?.unit;
  const value = mobile ? (node?.mobileStyles?.logoWidth?.value || deskValue || '75') : deskValue;
  const unit = mobile ? (node?.mobileStyles?.logoWidth?.unit || deskUnit || 'px') : deskUnit;
  const spacing = node?.extra?.logoSpacing?.value || 20;
  const speed = node?.extra?.tickerSpeed?.value || 1;
  const width = logoWidthPx(value, unit, count);
  return String(Math.max(0.1, (width * count + spacing * (count - 1)) / 400 * ((11 - speed) * 2)));
};
export const transform = (name, v, palette, get = () => 'undefined', node = null) => {
  if (name === 'logoDur') return logoDuration(node, false);
  if (name === 'logoDurM') return logoDuration(node, true);
  if (name === 'logoMobW') return String(node?.mobileStyles?.logoWidth?.value || node?.styles?.logoWidth?.value || '75');
  if (name === 'logoMobU') return String(node?.mobileStyles?.logoWidth?.unit || node?.styles?.logoWidth?.unit || 'px');
  if (name.startsWith('or:')) return v ? String(v) : name.slice(3);
  if (name.startsWith('scale:')) return String(Math.round(Number(v) * Number(name.slice(6)))); // a size written as a share of a fixed maximum
  if (name.startsWith('nn:')) return v === undefined || v === null ? name.slice(3) : String(v);
  // `zf:X` — a size that writes its fallback X when it is zero or missing (numeric 0, "", null, absent) and the value
  //   otherwise; the string "0" writes 0 (store-product-detail under overrideDescriptionStyles, bl-330).
  if (name.startsWith('zf:')) return v === undefined || v === null || v === '' || v === 0 ? name.slice(3) : String(v);
  // `zt:X` — a tablet size that writes its fallback X only when the value is missing (null, absent); "" writes an empty value
  //   and 0 / "0" write 0 (store-custom-product-detail under overrideDescriptionStyles, bl-330).
  if (name.startsWith('zt:')) return v === undefined || v === null ? name.slice(3) : String(v);
  // `plus:N` — a line pagination width: absent writes NaN; null, "" and numeric 0 write N; a non-empty string joins N
  //   ("0" writes "0N"); a number writes value+N (image-slider, bl-298).
  if (name.startsWith('plus:')) {
    const n = Number(name.slice(5));
    if (v === undefined) return 'NaN';
    if (v === null || v === '') return String(n);
    if (typeof v === 'string') return `${v}${n}`;
    return String(Number(v) + n);
  }
  // `mul:K` — a rectangle pagination radius: Number(value)*K, with no rounding (1.5 writes 0.30000000000000004).
  if (name.startsWith('mul:')) return String(Number(v) * Number(name.slice(4)));
  // `pos:X` — a grid card radius that follows the gap: value > 0 writes X, otherwise 0
  //   (testimonial first grid-item block; spacing -1, 0, "", null and absent write 0, spacing 10 writes 8px).
  if (name.startsWith('pos:')) return v > 0 ? name.slice(4) : '0';
  // `mason` — horizontal gallery span: the number 2 writes 3; any other value writes 2*Number(value)-2.
  if (name === 'mason') return v === 2 ? '3' : String(2 * Number(v) - 2);
  // `half` — pricing-table border half: a number writes value/2; a string halves the first digit run and keeps the rest
  //   ("-2" writes 1, ".5" writes 2.5, "2px" writes 1px); anything else writes 0.
  if (name === 'half') {
    if (typeof v === 'number') return String(v / 2);
    if (typeof v === 'string') {
      const m = v.match(/(\d+(?:\.\d+)?)(.*)/);
      if (m) { const n = parseFloat(m[1]) / 2; return m[2] ? `${n}${m[2]}` : String(n); }
    }
    return '0';
  }
  if (name.startsWith('m:')) { const t = lut(name), k = lutKey(v); if (!t.has(k)) return String(v); const x = t.get(k); return typeof x === 'object' ? get(x.ref) : x; }
  return TRANSFORMS[name](v, palette);
};
export const TRANSFORMS = Object.freeze({
  id: (v) => String(v),
  // An order form's button gradient: the palette colour the value names — `var(--name)`, or a bare `name` — matched
  // against each entry's lower-cased label, else the palette's Primary; as "r,g,b".
  paletteRgb: (v, palette = []) => {
    const s = String(v); const name = (s.split('--')[1] ?? s).replace(')', '');
    const byLabel = (l) => palette.find((c) => typeof c?.label === 'string' && c.label.toLowerCase() === l);
    return hexTriplet((byLabel(name) ?? byLabel('primary'))?.value);
  },
});

// bookkeeping a stored node carries that no style function reads: its identity, tree links, the canonical `element` copy the
// wrapper writes, edit markers
const SKIP_TOP = new Set(['id', 'meta', 'type', 'children', 'child', 'tagName', 'title', 'element', 'updated', 'sequence', 'parentId']);
/** Every leaf path of a node the per-kind layer could read (arrays are leaves; the node's own id and kind are not). */
export function nodeLeafPaths(node) {
  const out = [];
  const walk = (v, p) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) { for (const [k, x] of Object.entries(v)) walk(x, [...p, k]); return; }
    out.push(p.join('.'));
  };
  for (const [k, v] of Object.entries(node ?? {})) if (!SKIP_TOP.has(k)) walk(v, [k]);
  return out.filter((p) => p !== 'extra.nodeId');
}
const getPath = (o, path) => path.split('.').reduce((x, k) => (x == null ? undefined : x[k]), o);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The class index of `value` for a spec leaf, or -1 when no measured class covers it. */
function classOf(leaf, value) {
  if (value === undefined) return leaf.classes.findIndex((c) => c.absent);
  for (let i = 0; i < leaf.classes.length; i++) {
    const c = leaf.classes[i];
    if (c.values && c.values.some((x) => same(x, value))) return i;
    if (c.also && c.also.some((x) => same(x, value))) return i; // values an open class writes through its fallback
  }
  // A leaf can have one open class per value type. The first open class is not the only one:
  // a size the builder writes as a number or as a string must match the open class of that type.
  const open = leaf.classes.findIndex((c) => c.open && typeof value === c.open);
  if (open >= 0) return open;
  return -1;
}

const HOLE = /\u0000(\d+):([^\u0000]+)\u0000/g;

/** A row gate holds when one class tuple matches, and any `gt` / `ngt` compare holds.
 *  `gt: [leaf, n]` is the builder test `value > n`. `ngt` is the opposite. */
function gateHolds(when, cls, node, spec) {
  if (when.t && !when.t.some((tuple) => tuple.every((c, k) => cls[when.g[k]] === c))) return false;
  if (when.gt) {
    const [leaf, n] = when.gt;
    if (!(getPath(node, spec.leaves[leaf].path) > n)) return false;
  }
  if (when.ngt) {
    const [leaf, n] = when.ngt;
    if (getPath(node, spec.leaves[leaf].path) > n) return false;
  }
  return true;
}

/**
 * The per-kind CSS the builder writes for `node`, or { refused } naming the first input the measurements do not cover.
 * Kinds with no spec return { refused: 'kind' }.
 */
export function kindCss(node, palette = [], spec = KIND_CSS_SPEC[node?.meta]) {
  if (!spec) return { refused: 'kind' };
  const known = new Set(spec.leaves.map((l) => l.path));
  // `class.*` keys the measurements did not include (an entrance or hover animation's timing knobs) are accepted when every
  // `class.*` key that WAS measured never reached this kind's CSS
  const classFree = spec.leaves.filter((l) => l.path.startsWith('class.')).every((l) => l.free);
  const unknown = nodeLeafPaths(node).find((p) => !known.has(p) && !(classFree && p.startsWith('class.')));
  if (unknown) return { refused: `input ${unknown} was not measured for ${node.meta}` };
  const cls = [];
  for (const [i, leaf] of spec.leaves.entries()) {
    if (leaf.free) continue;
    const v = getPath(node, leaf.path);
    const c = classOf(leaf, v);
    if (c < 0) return { refused: `${leaf.path} = ${JSON.stringify(v)} is outside the measured values for ${node.meta}` };
    cls[i] = c;
  }
  // what input n writes (through its own hole transform); a guard stops two inputs that name each other
  const render = (n, depth = 0) => transform(spec.leaves[n].xf ?? 'id', getPath(node, spec.leaves[n].path), palette, (r) => (depth > 4 ? 'undefined' : render(r, depth + 1)), node);
  const fill = (t) => t.replace(HOLE, (_, i, f) => transform(f, getPath(node, spec.leaves[+i].path), palette, (r) => render(r), node)).split('__ID__').join(node.id);
  let css = '', media = null, sel = null;
  const close = () => { if (sel !== null) css += '}'; sel = null; };
  for (const [m, s, p, v, when] of spec.rows) {
    // A RAW row is a whole rule the builder writes with its own line structure (a malformed declaration ends at the newline,
    // so the newlines are part of the rule). Its template is written verbatim, holes filled; it closes any open block first.
    if (m === 'raw') { if (when && !gateHolds(when, cls, node, spec)) continue; close(); if (media) { css += '}'; media = null; } css += fill(s); continue; }
    if (when && !gateHolds(when, cls, node, spec)) continue;
    const M = fill(m), S = fill(s);
    if (M !== media) { close(); if (media) css += '}'; media = M; if (M) css += `${M}{`; }
    if (S !== sel) { close(); sel = S; css += `${S}{`; }
    css += `${fill(p)}:${fill(v)};`;
  }
  close(); if (media) css += '}';
  return { css };
}

export const KIND_CSS_KINDS = Object.freeze(Object.keys(KIND_CSS_SPEC));
/** The order and store elements: an edit makes both layers of their style anew, and an unmeasured state is refused (since 1.24.0). For every other
 *  kind the edit goes the ordinary way, and the style of the kind follows only where it changes and was measured. */
export const WHOLE_STYLE_KINDS = Object.freeze(new Set(KIND_CSS_KINDS.filter((k) => /^(two-setp-order|one-step-order|store-pdp-v2-|collection-list$|featured-products?$|store-product-)/.test(k))));
/** What an edit of a page needs to know about the style of a kind. */
export const kindLayerFor = ({ css, refusal }) => ({ handles: (meta) => WHOLE_STYLE_KINDS.has(meta), adds: (meta) => KIND_CSS_KINDS.includes(meta) && !WHOLE_STYLE_KINDS.has(meta), css, refusal });
/** The kinds whose per-kind CSS the checker did NOT reproduce on the pinned builder (`verified: false` in the spec's checked report):
 *  a page that writes one gets a warning, so no one reads a verified claim it does not have (w7-5b, 976028e2). */
export const kindCssUnverifiedKinds = () => Object.keys(KIND_CSS_SOURCE.checked ?? {}).filter((k) => KIND_CSS_SOURCE.checked[k]?.verified === false);
