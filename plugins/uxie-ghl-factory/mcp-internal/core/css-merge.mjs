// Put single values into a stylesheet: into the rule of the element that is there, not beside it (bl-490, bl-1103).
//
// A page that the page builder has saved holds one minified sheet, and rules of many elements stand in one list. To append a new rule leaves the
// old one: its other values, its !important, its icon. And a plain rule at the end wins over the rules for phones that stand before it. So a
// value replaces the old one where that stands; an element leaves a shared rule before its value changes; all other bytes stay.
import { blocks, splitSelectors } from './page-structure.mjs';

/** The value of a declaration that must go, in the CSS to add. */
export const GONE = '__gone__';
const plain = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([>,:()])\s*/g, '$1').trim();
const isGroup = (block) => block.body !== null && /^@(media|supports|container|layer)\b/i.test(block.prelude);

/** The declarations of a rule: [{prop, value, text}]. A ; in quotes or brackets ends none. */
function declarationsOf(body) {
  const parts = []; let depth = 0; let quote = null; let cur = '';
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (quote) { cur += c; if (c === '\\') cur += body[i += 1] ?? ''; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") quote = c; else if (c === '(') depth += 1; else if (c === ')') depth -= 1;
    if (c === ';' && depth <= 0) { parts.push(cur); cur = ''; } else cur += c;
  }
  parts.push(cur);
  return parts.map((text) => text.trim()).filter(Boolean).map((text) => { const at = text.indexOf(':'); return { prop: text.slice(0, at).trim().toLowerCase(), value: text.slice(at + 1).trim(), text }; });
}
const SIDES = ['top', 'right', 'bottom', 'left'];
/** `padding` and `margin` as four values, when one side of them must go. */
function withSides(list, gone) {
  return list.flatMap((d) => {
    if (!['padding', 'margin'].includes(d.prop) || !gone.some((prop) => prop.startsWith(`${d.prop}-`)) || /[(]/.test(d.value)) return [d];
    const isImportant = /!\s*important/i.test(d.value); const v = d.value.replace(/!\s*important/i, '').trim().split(/\s+/); const four = [v[0], v[1] ?? v[0], v[2] ?? v[0], v[3] ?? v[1] ?? v[0]];
    return SIDES.map((side, i) => { const value = `${four[i]}${isImportant ? '!important' : ''}`; return { prop: `${d.prop}-${side}`, value, text: `${d.prop}-${side}:${value}` }; });
  });
}
const write = (list) => list.map((d) => d.text).join(';');
const text = (block) => (block.body === null ? block.raw ?? `${block.prelude};` : `${block.prelude}{${block.body}}`);

const SHORT_NAMES = new Set(['padding', 'margin', 'background', 'border', 'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'overflow', 'flex', 'font', 'outline', 'text-decoration', 'list-style', 'transition', 'animation']);
/** The short names that set `prop` too. */
const coversOf = (prop) => (/^border-.*-radius$/.test(prop) ? ['border-radius'] : prop === 'line-height' ? ['font'] : prop.split('-').map((_, i, all) => all.slice(0, i).join('-')).filter((name) => SHORT_NAMES.has(name) && !(name === 'border' && prop === 'border-radius')));
const isEdge = (prop) => /^border(-|$)/.test(prop) && !/radius$/.test(prop);
/** Do the two decide the same thing, or a part of it? */
const isKin = (a, b) => a === b || coversOf(a).includes(b) || coversOf(b).includes(a) || (isEdge(a) && isEdge(b));
const CAN_SPLIT = new Set(['padding', 'margin']);

/**
 * One rule {selector, list} into the blocks of one level. Each value goes where the old one stands. When a block for devices has a value for the same thing,
 * it goes before that block: a build of ours wrote the colours of a button once more behind it, and a padding that went into that last rule won over the one
 * for the phone.
 */
function putRule(level, selector, wanted) {
  const isOurs = (block) => block.body !== null && !block.prelude.startsWith('@') && splitSelectors(block.prelude).some((s) => plain(s) === selector);
  const ours = level.filter(isOurs); const listOf = new Map(ours.map((block) => [block, declarationsOf(block.body)]));
  // What stands there last decides, a `margin` behind a `margin-left` too. When it is the same value already, nothing changes.
  const now = new Map(); for (const d of [...listOf.values()].flat()) { for (const prop of [...now.keys()]) if (coversOf(prop).includes(d.prop)) now.delete(prop); now.set(d.prop, d.value); }
  const list = wanted.filter((d) => (d.value === GONE ? true : plain(now.get(d.prop) ?? '') !== plain(d.value)));
  if (!list.length) return level;
  const names = new Set(list.map((d) => d.prop)); const gone = list.filter((d) => d.value === GONE).map((d) => d.prop);
  const place = new Map(); const over = [];   // block → the values that go into it; undefined: a rule of their own
  const has = (block, prop, except = () => false) => (listOf.get(block) ?? []).some((d) => isKin(d.prop, prop) && !except(d.prop));
  for (const d of list) {
    if (d.value === GONE) continue;
    const at = level.findIndex((block) => isGroup(block) && blocks(block.body).some((r) => r.body !== null && splitSelectors(r.prelude).some((s) => plain(s) === selector) && declarationsOf(r.body).some((x) => isKin(x.prop, d.prop))));
    const before = at === -1 ? ours : ours.filter((block) => level.indexOf(block) < at); const later = ours.filter((block) => !before.includes(block));
    // A short name behind the block that cannot be split keeps its say, so the value goes behind it.
    const fixed = later.filter((block) => has(block, d.prop, (x) => x === d.prop || CAN_SPLIT.has(x) || coversOf(x).includes(d.prop))).at(-1);
    const home = fixed ?? before.filter((block) => has(block, d.prop)).at(-1) ?? before.at(-1);
    place.set(home, [...(place.get(home) ?? []), d]); over.push([d.prop, ours.indexOf(home)]);
  }
  /** What a rule behind the new value would set again: a side of its `padding`, or the sides of a new `padding`. */
  const isOver = (block, prop) => over.some(([name, home]) => ours.indexOf(block) > home && coversOf(prop).includes(name));
  const out = level.flatMap((block) => {
    if (!isOurs(block)) return [block];
    const before = listOf.get(block); const split = [...gone, ...over.filter(([, home]) => ours.indexOf(block) > home).map(([name]) => name)];
    const rest = withSides(before, split).filter((d) => !names.has(d.prop) && !isOver(block, d.prop)); const own = [...rest, ...(place.get(block) ?? [])];
    if (own.length === before.length && own.every((d, i) => d.text === before[i].text)) return [block];
    const others = splitSelectors(block.prelude).filter((s) => plain(s) !== selector);
    return [...(others.length ? [{ ...block, prelude: others.join(',') }] : []), ...(own.length ? [{ prelude: selector, body: write(own) }] : [])];
  });
  if (!place.has(undefined)) return out;
  const rule = { prelude: selector, body: write(place.get(undefined)) }; const at = out.findIndex((block) => isGroup(block) && splitAll(block).has(selector));
  return at === -1 ? [...out, rule] : [...out.slice(0, at), rule, ...out.slice(at)];
}
/** Every selector in the rules of a group. */
const splitAll = (group) => new Set(blocks(group.body).filter((b) => b.body !== null).flatMap((b) => splitSelectors(b.prelude)).map(plain));

const said = (sheet, selector, query) => (query ? blocks(sheet ?? '').filter((b) => isGroup(b) && plain(b.prelude) === plain(query)).flatMap((b) => blocks(b.body)) : blocks(sheet ?? '')).filter((b) => b.body !== null && splitSelectors(b.prelude).some((s) => plain(s) === plain(selector))).flatMap((b) => declarationsOf(b.body));
/** The value that a selector gets for `prop` outside the rules for devices, or with `query` inside those of that device; or undefined. */
export const valueIn = (sheet, selector, prop, query) => said(sheet, selector, query).filter((d) => d.prop === prop).at(-1)?.value;
/** The same for one side of the margin, which can stand in `margin` too. */
export const marginIn = (sheet, selector, side, query) => withSides(said(sheet, selector, query), [`margin-${side}`]).filter((d) => d.prop === `margin-${side}`).at(-1)?.value.replace(/!\s*important/i, '').trim();
/** The declarations of `css` that `keep({selector, prop, value, group})` wants; group: the @media text around the rule, or ''. */
export const onlySome = (css, keep) => blocks(css).filter((b) => b.body !== null).map((b) => {
  const body = isGroup(b) ? blocks(b.body).filter((r) => r.body !== null).map((r) => ({ ...r, body: write(declarationsOf(r.body).filter((d) => keep({ selector: r.prelude, prop: d.prop, value: d.value, group: b.prelude }))) })).filter((r) => r.body).map(text).join('') : write(declarationsOf(b.body).filter((d) => keep({ selector: b.prelude, prop: d.prop, value: d.value, group: '' })));
  return body ? `${b.prelude}{${body}}` : '';
}).join('');

/** The widths of a rule for devices, or null when it asks for something else. */
const widthsOf = (group) => { const least = /min-width:\s*(\d+)px/i.exec(group.prelude); const most = /max-width:\s*(\d+)px/i.exec(group.prelude); return /^@media\b/i.test(group.prelude) && (least || most) ? [Number(least?.[1] ?? 0), Number(most?.[1] ?? Infinity)] : null; };
/** Is `group` for some of the widths of `whole`, and for no others? */
const isPartOf = (group, whole) => { const [a, b] = [widthsOf(group), widthsOf(whole)]; return Boolean(a && b) && a[0] >= b[0] && a[1] <= b[1] && plain(group.prelude) !== plain(whole.prelude); };
const hasAny = (group, selector, wanted) => { const names = new Set(wanted.map((d) => d.prop)); return blocks(group.body).some((r) => r.body !== null && splitSelectors(r.prelude).some((s) => plain(s) === selector) && declarationsOf(r.body).some((d) => names.has(d.prop))); };
const isPhone = (group) => (widthsOf(group)?.[1] ?? Infinity) <= 767;
/**
 * Would this block win over a rule of `selector` in `group` that stands before it? A plain rule of the selector does, and a rule for more devices.
 * A rule for small phones only (older pages have them, up to 480px) must not win over the value for the phone; one for tablets keeps its say in the
 * rule for everything from 768px.
 */
const beats = (block, group, selector, wanted) => (isGroup(block) ? (isPartOf(group, block) || (isPhone(group) && isPartOf(block, group))) && hasAny(block, selector, wanted) : block.body !== null && !block.prelude.startsWith('@') && splitSelectors(block.prelude).some((s) => plain(s) === selector));

/** The declarations that make `before` into `after`: what is new or other, and GONE for what is no longer there. For mergeCss. */
export function changesOf(before, after) {
  const list = (css) => {
    const out = new Map();
    const rule = (group, r) => { if (r.body !== null) for (const selector of splitSelectors(r.prelude)) for (const d of declarationsOf(r.body)) { const key = JSON.stringify([group, plain(selector), d.prop]); out.delete(key); out.set(key, d.value); } };
    for (const b of blocks(css ?? '')) { if (b.body === null) continue; if (isGroup(b)) for (const r of blocks(b.body)) rule(b.prelude, r); else rule('', b); }
    return out;
  };
  const was = list(before), is = list(after);
  const all = [...[...was.keys()].filter((k) => !is.has(k)).map((k) => [k, GONE]), ...[...is].filter(([k, v]) => was.get(k) !== v)];
  return all.map(([key, value]) => { const [group, selector, prop] = JSON.parse(key); const css = `${selector}{${prop}:${value}}`; return group ? `${group}{${css}}` : css; }).join('');
}

/** `sheet` with the declarations of `added`: each one replaces the old value of the same selector, on the same devices. */
export function mergeCss(sheet, added) {
  let level = blocks(sheet ?? '');
  for (const block of blocks(added ?? '')) {
    if (block.body === null) continue;
    if (!isGroup(block)) { for (const selector of splitSelectors(block.prelude)) level = putRule(level, plain(selector), declarationsOf(block.body)); continue; }
    for (const rule of blocks(block.body)) if (rule.body !== null) for (const selector of splitSelectors(rule.prelude)) {
      const wanted = declarationsOf(rule.body); const isSame = (b) => isGroup(b) && plain(b.prelude) === plain(block.prelude); const own = plain(selector);
      // The later rule wins. So the value goes into a block that stands after every rule which would win over it, or into a new one.
      const after = level.findLastIndex((b) => beats(b, block, own, wanted)); const usable = level.slice(after + 1).filter(isSame);
      const home = usable.filter((b) => splitAll(b).has(own)).at(-1) ?? usable.at(-1);
      // An old value can stand in another block of the same devices: there it goes.
      const fresh = wanted.filter((d) => d.value !== GONE); const isNew = !home && fresh.length > 0;
      const out = level.map((b) => { if (!isSame(b) || (b !== home && !splitAll(b).has(own))) return b; const body = putRule(blocks(b.body), own, b === home ? wanted : wanted.map((d) => ({ ...d, value: GONE }))).map(text).join(''); return body === blocks(b.body).map(text).join('') ? b : { ...b, body }; });
      if (isNew) { const made = { prelude: block.prelude, body: `${selector}{${write(fresh)}}` }; const at = out.findIndex((b, i) => i > after && isGroup(b) && isPartOf(b, block) && hasAny(b, own, wanted)); out.splice(at === -1 ? out.length : at, 0, made); }
      level = out.filter((b) => b.body !== '' || !isGroup(b));
    }
  }
  const made = level.map(text).join('');
  return made === blocks(sheet ?? '').map(text).join('') ? sheet ?? '' : made;
}
