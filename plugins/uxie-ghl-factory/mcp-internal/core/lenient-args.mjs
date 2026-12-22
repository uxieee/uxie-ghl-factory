// A wrong form of an argument that has one clear meaning is read, not refused (bl-1564: search_endpoints refused 11 of 145 real
// calls). An agent that calls a tool before it has read the schema sends numbers and switches as text, one value where a list is
// expected, an object as JSON text, and `query` for `intent`. A value is changed only when the schema refuses it AND the schema
// accepts the new form, so a right call is never touched and a doubtful one still gets the error of the schema.

const defOf = (type) => type?._zod?.def;
const accepts = (type, value) => type.safeParse(value).success;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const json = (text, first) => { try { return text.trim().startsWith(first) ? JSON.parse(text) : undefined; } catch { return undefined; } };
// A text is taken apart at its commas only when each part looks like an id: "Hello, world" is one value.
const ids = (text) => { const parts = text.split(',').map((p) => p.trim()); return parts.length > 1 && parts.every((p) => /^[\w-]{12,}$/.test(p)) ? parts : null; };

/** `value`, or the form of it that `type` accepts. */
export function fit(type, value) {
  if (value === undefined || accepts(type, value)) return value;
  const next = convert(type, value);
  return next !== undefined && accepts(type, next) ? next : value;
}

function convert(type, value) {
  const def = defOf(type);
  if (!def) return undefined;
  if (def.innerType) return convert(def.innerType, value);
  if (def.type === 'pipe') return convert(def.in, value);
  if (def.type === 'union') return def.options.map((o) => fit(o, value)).find((v, i) => accepts(def.options[i], v));
  if (def.type === 'array') return listOf(def.element, value);
  if (def.type === 'object' || def.type === 'record') {
    const read = typeof value === 'string' ? json(value, '{') : value;
    if (!isObject(read)) return undefined;
    const typeOf = (key) => (def.type === 'record' ? def.valueType : Object.hasOwn(def.shape, key) ? def.shape[key] : null);
    return Object.fromEntries(Object.entries(read).map(([key, v]) => [key, typeOf(key) ? fit(typeOf(key), v) : v]));
  }
  if (Array.isArray(value)) return value.length === 1 ? fit(type, value[0]) : undefined;
  if (def.type === 'number') return typeof value === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(value) ? Number(value) : undefined;
  if (def.type === 'boolean') return typeof value === 'string' && /^\s*(true|false)\s*$/i.test(value) ? value.trim().toLowerCase() === 'true' : undefined;
  if (def.type === 'string') return Number.isSafeInteger(value) ? String(value) : undefined;
  if (def.type === 'enum' && typeof value === 'string') {
    const same = Object.values(def.entries).filter((e) => String(e).toLowerCase() === value.trim().toLowerCase());
    return same.length === 1 ? same[0] : undefined;
  }
  return undefined;
}

/** A list from a list with wrong items, from JSON text, from a text with commas, or from one value. */
function listOf(element, value) {
  const each = (list) => list.map((item) => fit(element, item));
  if (Array.isArray(value)) return each(value);
  const single = fit(element, value);
  if (typeof value !== 'string') return [single];
  const parts = accepts(element, single) ? ids(value) : value.split(',').map((p) => p.trim());
  return each(json(value, '[') ?? parts ?? [value]);
}

// Names that agents use for one another. Only in a tool that reads, and only when the tool declares exactly one of the group.
const SAME = [['intent', 'query', 'search', 'q', 'keywords', 'keyword', 'text', 'searchTerm'], ['limit', 'maxResults', 'count', 'topK']];
const plain = (key) => key.toLowerCase().replace(/[^a-z0-9]/g, '');
const has = (names, key) => names.some((name) => plain(name) === plain(key));

/**
 * The arguments in the form that `shape` declares.
 * also: {argument: [more names of it]}, for this tool only. ignores: names that say nothing to this tool, for example the location
 * of a tool that reads no account.
 */
export function readArgs(shape, args, { also = {}, ignores = [] } = {}) {
  if (!isObject(args)) return args;
  const out = { ...args };
  const reads = !('confirm' in shape);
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
    const words = reads && SAME[0].includes(key) && Array.isArray(out[key]) && out[key].every((w) => typeof w === 'string');
    out[key] = fit(shape[key], words && !accepts(shape[key], out[key]) ? out[key].join(' ') : out[key]);   // several words are one search
  }
  return out;
}

/** The same schema, which reads its input with readArgs() first. What it says of itself (its JSON schema) does not change. */
export function lenient(inputSchema, options) {
  const run = inputSchema._zod.run;
  inputSchema._zod.run = (payload, ctx) => { payload.value = readArgs(inputSchema.shape, payload.value, options); return run(payload, ctx); };
  return inputSchema;
}
