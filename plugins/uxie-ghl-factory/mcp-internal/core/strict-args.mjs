// Unknown arguments are refused at every level (bl-935, bl-1084, bl-1246).
//
// zod drops an unknown key of a nested object before a tool sees it, so a call with a wrong key answered ok and changed nothing.
// openNested() makes every nested object pass such a key on; unknownKeys() then finds it and names the path, the key and the keys
// that are allowed there. A strict() object is opened too: its error comes from the SDK, prints the key whatever it holds, and does
// not say what is allowed. An object that is written `.passthrough()` is FREE: another module judges it, and it stays as it is.
import { z } from 'zod';
import { isSecretKey, containsSecrets } from './errors.mjs';

const WRAPPERS = new Set(['optional', 'nullable', 'default', 'prefault', 'nonoptional', 'readonly', 'catch']);
const JUDGED = new WeakSet(); // the objects that openNested() opened
const defOf = (type) => type?._zod?.def;
const copy = (type, change) => type.clone({ ...defOf(type), ...change }, { parent: true }); // parent: the description stays

/** A free object takes any key, because its own compiler judges the content. */
export function isFree(type) {
  const { type: kind, catchall } = defOf(type) ?? {};
  return kind === 'object' && !JUDGED.has(type) && !!catchall && defOf(catchall).type !== 'never';
}

function open(type) {
  const def = defOf(type);
  if (!def) return type;
  if (WRAPPERS.has(def.type)) {
    const inner = open(def.innerType);
    return inner === def.innerType ? type : copy(type, { innerType: inner });
  }
  if (def.type === 'array') {
    const element = open(def.element);
    return element === def.element ? type : copy(type, { element });
  }
  if (def.type === 'record') {
    const valueType = open(def.valueType);
    return valueType === def.valueType ? type : copy(type, { valueType });
  }
  if (def.type === 'union') {
    const options = def.options.map(open);
    return options.every((o, i) => o === def.options[i]) ? type : copy(type, { options });
  }
  if (def.type !== 'object' || JUDGED.has(type)) return type;
  const shape = openNested(def.shape);
  if (isFree(type)) return copy(type, { shape });
  const opened = copy(type, { shape, catchall: z.unknown() });
  JUDGED.add(opened);
  // What an agent reads of the schema stays as it was: `false` for a strict object, no word for a plain one.
  z.globalRegistry.add(opened, { additionalProperties: def.catchall ? false : undefined });
  return opened;
}

/** The same shape, in which every nested object passes unknown keys on. */
export function openNested(shape) {
  return Object.fromEntries(Object.entries(shape).map(([key, type]) => [key, open(type)]));
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function walk(type, value, path, out) {
  const def = defOf(type);
  if (!def || value === undefined || value === null) return;
  if (WRAPPERS.has(def.type)) walk(def.innerType, value, path, out);
  else if (def.type === 'array') { if (Array.isArray(value)) value.forEach((item, i) => walk(def.element, item, `${path}[${i}]`, out)); }
  else if (def.type === 'record') { if (isObject(value)) for (const [key, item] of Object.entries(value)) walk(def.valueType, item, `${path}.${isPrintable(key) ? key : '…'}`, out); }
  else if (def.type === 'union') {
    // Of the forms that accept the value, the one that knows most of its keys is the one that is meant.
    const fits = def.options.filter((o) => o.safeParse(value).success);
    const found = (fits.length ? fits : def.options).map((o) => { const list = []; walk(o, value, path, list); return list; });
    out.push(...found.sort((a, b) => a.length - b.length)[0]);
  } else if (def.type === 'object' && isObject(value)) check(def.shape, value, path, out, isFree(type));
}

function check(shape, value, path, out, free = false) {
  const allowed = Object.keys(shape);
  for (const [key, item] of Object.entries(value)) {
    if (Object.hasOwn(shape, key)) walk(shape[key], item, path ? `${path}.${key}` : key, out);
    else if (!free) out.push({ path, key, allowed });
  }
}

/** Every key in `args` that `shape` does not declare: {path (of its object, '' at the top), key, allowed}. */
export function unknownKeys(shape, args) {
  const out = [];
  check(shape, args ?? {}, '', out);
  return out;
}

/** A key is printed only if it can be a name: a caller can send a credential, an id or page text as a key. */
export const isPrintable = (key) => /^[A-Za-z][\w-]{0,39}$/.test(key) && (key.match(/\d/g) ?? []).length < 3 && !isSecretKey(key) && !containsSecrets(key);

const plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const distance = (a, b) => {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};
/** The one allowed key that is probably meant, or null. */
export function nearKey(key, allowed) {
  const k = plain(key);
  const only = (list) => (list.length === 1 ? list[0] : null);
  return only(allowed.filter((a) => plain(a) === k))
    ?? (k.length > 3 ? only(allowed.filter((a) => distance(plain(a), k) <= (k.length > 6 ? 2 : 1))) : null)
    ?? (k.length > 1 ? only(allowed.filter((a) => plain(a).endsWith(k) || (k.length > 4 && plain(a).startsWith(k)))) : null);
}

// What to do instead, where the allowed keys alone do not say it. `at` has no list positions: edits[], not edits[3].
const TEXT_IN_EXTRA = 'The text of an element goes in extra: {text: {value: "<p>…</p>"}}.';
const ADVICE = [
  { at: '', keys: ['op'], needs: 'ops', say: 'The operations go in the list `ops`: [{op, …}].' },
  { at: '', keys: ['op'], needs: 'edits', say: 'The operations go in the list `edits`: [{op, …}].' },
  { at: 'cookieConsent', say: 'Colours, fonts, the policy link, the cookie list and the regions stay on the builder\'s Cookie Consent panel.' },
  { at: 'edits[]', keys: ['html', 'text', 'content', 'value'], say: TEXT_IN_EXTRA },
  { at: 'edits[]', keys: ['id', 'elementId', 'sectionId'], say: 'The id of a section, row, column or element goes in `nodeId`, the id of a popup in `popupId`.' },
  { at: 'edits[]', keys: ['css'], say: 'A look goes in styles, or in appendCss of an op `page`.' },
  { at: 'edits[]', keys: ['seo', 'meta'], say: 'SEO goes in `seo`, next to edits.' },
];
const MOST = 5;

/** The refusal for a list of unknown keys: {detail, remediation}. */
export function unknownKeysText(found) {
  const name = ({ path, key }) => (isPrintable(key) ? (path ? `${path}.${key}` : key) : `a key${path ? ` in ${path}` : ''} (name withheld)`);
  const places = new Map();
  for (const f of found) places.set(f.path, [...(places.get(f.path) ?? []), f]);
  const lines = []; const advice = new Set(); let left = MOST;
  for (const [path, list] of places) {
    if (left <= 0) break;
    lines.push(`${list.slice(0, left).map((f) => `${name(f)} is not used here.`).join(' ')} Allowed: ${list[0].allowed.join(', ')}.`);
    for (const f of list.slice(0, left)) {
      const at = path.replace(/\[\d+\]/g, '[]');
      const said = ADVICE.find((a) => a.at === at && (!a.keys || a.keys.includes(f.key)) && (!a.needs || f.allowed.includes(a.needs)))?.say;
      const near = said || !isPrintable(f.key) ? null : nearKey(f.key, f.allowed);
      if (said) advice.add(said); else if (near) advice.add(`Use \`${near}\`, not \`${f.key}\`.`);
    }
    left -= list.length;
  }
  if (found.length > MOST) lines.push(`${found.length - MOST} more key(s) are not used.`);
  return { detail: lines.join(' '), remediation: [...advice, 'Nothing was sent. Correct the arguments and call again.'].join(' ') };
}
