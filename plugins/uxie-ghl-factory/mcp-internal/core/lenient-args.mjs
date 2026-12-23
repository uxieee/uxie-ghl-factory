// A wrong form of an argument that has one clear meaning is read, not refused (bl-1564: search_endpoints refused 11 of 145 real
// calls). An agent that calls a tool before it has read the schema sends numbers and switches as text, one value where a list is
// expected, an object as JSON text, and `query` for `intent`. A value is changed only when the schema refuses it AND the schema
// accepts the new form, so a right call is never touched and a doubtful one still gets the error of the schema.
//
// A list from a TEXT is a guess. A tool that reads may guess, and says what it understood. A tool that WRITES may not: with
// excludeTags "do not contact, customer" as one item neither tag was left out, and the bot wrote to people who must be left alone.
// So it takes only JSON text, one id and one value of an enum; for each other text it shows the form of the list. A tool counts as
// a writer until markReader() says that it is none.

import { containsSecrets, isSecretShapedValue } from './errors.mjs';
import { hideTokens } from './sent-tokens.mjs';

const READERS = new WeakSet();
/** This tool stores nothing: the forms that are a guess are accepted too. */
export const markReader = (inputSchema) => { READERS.add(inputSchema); };
export const isReader = (inputSchema) => READERS.has(inputSchema);

// What was made of a text, by the arguments that the tool gets: {'types': ['a', 'b']}.
const UNDERSTOOD = new WeakMap();
const MOST_ITEMS = 20;
const LONGEST_ITEM = 60;
const cut = (item) => { const text = typeof item === 'string' ? hideTokens(item) : item; return typeof text === 'string' && text.length > LONGEST_ITEM ? `${text.slice(0, LONGEST_ITEM)}…` : text; };
/**
 * How a text of these arguments was read, for the answer, or null. It repeats words of the caller: so only for a call that was not
 * refused. `scrub` takes the secrets out, before an item is cut: half a token is no longer known as one.
 */
export function understoodOf(args, scrub) {
  const lists = args && typeof args === 'object' ? UNDERSTOOD.get(args) : null;
  // An argument whose name is that of a secret comes back from `scrub` as one word.
  return lists ? Object.fromEntries(Object.entries(scrub(lists)).map(([key, found]) => [key, [].concat(found)]).map(([key, list]) => [key, [...list.slice(0, MOST_ITEMS).map(cut), ...(list.length > MOST_ITEMS ? [`… ${list.length - MOST_ITEMS} more`] : [])]])) : null;
}

const defOf = (type) => type?._zod?.def;
const accepts = (type, value) => type.safeParse(value).success;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const json = (text, first) => { try { return text.trim().startsWith(first) ? JSON.parse(text) : undefined; } catch { return undefined; } };
// An id of HighLevel: 20 letters and digits, 24 hex digits, or a UUID.
const isId = (text) => /^([A-Za-z0-9]{20}|[0-9a-f]{24}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.test(text);
const below = (at, key) => ({ ...at, path: [...at.path, key] });

/**
 * `value`, or the form of it that `type` accepts.
 * at: {reads, path, lists, texts}: is the tool a reader, where the value stands, and two lists to fill: the texts that were read
 * as a list, [{path, list}], and those that a writing tool does not take for a list, [{path, form}].
 */
export function fit(type, value, at = { reads: false, path: [], lists: [], texts: [] }) {
  if (value === undefined || accepts(type, value)) return value;
  const own = { ...at, lists: [], texts: [] };   // what is noted counts only when this form is used
  const next = convert(type, value, own);
  if (next === undefined || !accepts(type, next)) { at.texts.push(...own.texts); return value; }
  at.lists.push(...own.lists);
  return next;
}

function convert(type, value, at) {
  const def = defOf(type);
  if (!def) return undefined;
  if (def.innerType) return convert(def.innerType, value, at);
  if (def.type === 'pipe') return convert(def.in, value, at);
  if (def.type === 'union') return def.options.map((o) => fit(o, value, at)).find((v, i) => accepts(def.options[i], v));
  if (def.type === 'array') return listOf(def.element, value, at);
  if (def.type === 'object' || def.type === 'record') {
    const read = typeof value === 'string' ? json(value, '{') : value;
    if (!isObject(read)) return undefined;
    const typeOf = (key) => (def.type === 'record' ? def.valueType : Object.hasOwn(def.shape, key) ? def.shape[key] : null);
    return Object.fromEntries(Object.entries(read).map(([key, v]) => [key, typeOf(key) ? fit(typeOf(key), v, below(at, def.type === 'record' ? '…' : key)) : v]));   // the key of a record is text of the caller
  }
  if (Array.isArray(value)) return value.length === 1 ? fit(type, value[0], at) : undefined;
  if (def.type === 'number') return typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : undefined;
  if (def.type === 'boolean') return typeof value === 'string' && /^\s*(true|false)\s*$/i.test(value) ? value.trim().toLowerCase() === 'true' : undefined;
  if (def.type === 'string') return Number.isSafeInteger(value) ? String(value) : undefined;
  if (def.type === 'enum' && typeof value === 'string') {
    const same = Object.values(def.entries).filter((e) => String(e).toLowerCase() === value.trim().toLowerCase());
    return same.length === 1 ? same[0] : undefined;
  }
  return undefined;
}

const FORMS = { object: '[{…}, {…}]', record: '[{…}, {…}]', number: '[1, 2]' };
/** A list from a list with wrong items, from one value, or from a text: see the top of this file. */
function listOf(element, value, at) {
  const each = (list) => list.map((item, i) => fit(element, item, below(at, i)));
  if (Array.isArray(value)) return each(value);
  if (typeof value !== 'string') return [fit(element, value, below(at, 0))];
  const written = json(value, '[');
  if (written) return each(written);
  const one = value.trim();
  const isChoice = defOf(element)?.type === 'enum' && accepts(element, fit(element, one));
  if (isId(one) || isChoice) return each([one]);
  if (!at.reads) { at.texts.push({ path: at.path, form: FORMS[defOf(element)?.type] ?? '["first", "second"]' }); return undefined; }
  const parts = one.split(',').map((p) => p.trim()).filter(Boolean);
  // A token of HighLevel (pit-…) or an opaque Bearer in a search word: the check of the arguments does not know it, and the tool would
  // repeat it. What that check does know is left to it: its answer says more.
  if (!containsSecrets(one) && parts.some(isSecretShapedValue)) { at.texts.push({ path: at.path, form: null }); return undefined; }
  const list = each(parts);
  at.lists.push({ path: at.path, list });
  return list;
}

// Names that agents use for one another. Only in a tool that reads, and only when the tool declares exactly one of the group.
const SAME = [['intent', 'query', 'search', 'q', 'keywords', 'keyword', 'text', 'searchTerm'], ['limit', 'maxResults', 'count', 'topK']];
const plain = (key) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const has = (names, key) => names.some((name) => plain(name) === plain(key));
export const isSameWord = (a, b) => SAME.some((names) => has(names, a) && has(names, b));

/**
 * The arguments in the form that `shape` declares.
 * also: {argument: [more names of it]}, for this tool only. ignores: names that say nothing to this tool, for example the location
 * of a tool that reads no account. joins: arguments that are one text with commas, so a list of words is that text.
 * at: see fit().
 */
export function readArgs(shape, args, { also = {}, ignores = [], joins = [] } = {}, at = { reads: false, path: [], lists: [], texts: [] }) {
  if (!isObject(args)) return args;
  const out = { ...args };
  const { reads } = at;
  for (const key of Object.keys(args)) {
    if (Object.hasOwn(shape, key)) {
      // In a tool that reads, null is "not given". In a tool that writes it can mean "clear it", so there it stays.
      if (reads && out[key] === null && !accepts(shape[key], null) && accepts(shape[key], undefined)) delete out[key];
    } else if (has(ignores, key)) delete out[key];
    else {
      const group = reads ? SAME.find((names) => has(names, key)) ?? [] : [];
      const meant = Object.keys(shape).filter((name) => plain(name) === plain(key) || has(also[name] ?? [], key) || group.includes(name));
      if (meant.length === 1 && out[meant[0]] === undefined) { out[meant[0]] = out[key]; delete out[key]; }
    }
  }
  for (const key of Object.keys(out)) {
    if (!Object.hasOwn(shape, key)) continue;
    const isWords = reads && Array.isArray(out[key]) && out[key].every((w) => typeof w === 'string') && !accepts(shape[key], out[key]);
    const text = isWords && joins.includes(key) ? out[key].join(', ') : isWords && SAME[0].includes(key) ? out[key].join(' ') : null;   // several words are one search
    out[key] = fit(shape[key], text ?? out[key], below(at, key));
  }
  return out;
}

const placeOf = (path) => path.map((p, i) => (typeof p === 'number' ? `[${p}]` : i ? `.${p}` : p)).join('');

/** The same schema, which reads its input with readArgs() first. What it says of itself (its JSON schema) does not change. */
export function lenient(inputSchema, options) {
  const run = inputSchema._zod.run;
  inputSchema._zod.run = (payload, ctx) => {
    const at = { reads: isReader(inputSchema), path: [], lists: [], texts: [] };
    payload.value = readArgs(inputSchema.shape, payload.value, options, at);
    if (at.texts.length) {
      // The text itself is not repeated: it can hold a credential, and this error is made before our check for one.
      for (const { path, form } of at.texts) payload.issues.push({ code: 'custom', path, message: form ? `${placeOf(path)} is a list, and it is not clear which items this text means. Nothing was sent. Send a list: ${form}`
        : `${placeOf(path)} holds something that looks like a credential (value withheld). Nothing was sent. Take it out.` });
      return payload;
    }
    const note = (result) => {
      if (at.lists.length && result.value && typeof result.value === 'object') UNDERSTOOD.set(result.value, Object.fromEntries(at.lists.map(({ path, list }) => [placeOf(path), list])));
      return result;
    };
    const result = run(payload, ctx);
    return result instanceof Promise ? result.then(note) : note(result);
  };
  return inputSchema;
}
