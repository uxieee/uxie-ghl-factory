// A save that is refused for a key which only HighLevel's own read put there (bl-1606).
//
// Some tools read an object, change it and send the whole of it back. When HighLevel adds a key to the read that its save does not know, every
// change of every such object fails with 422 "property X should not exist". Four times so far; the last was builtWithAi, on each chat bot.
// HighLevel's own app must save without that key too. So: leave it out and send once more, and say it.
//
// Only when all of this is true:
//   - the answer is 422 and names nothing but unknown keys: then nothing was stored, and a second send is safe;
//   - the key stands in the body with the value of the read, and neither the caller nor the tool named it;
//   - it is at most three keys. More is a change of the whole route, and a person should look.
//
// Used where a key that is left out cannot change who gets a message, what a flow does or what a page shows. NOT used, so there the refusal stays:
//   - the steps and triggers of a workflow, the outbound triggers of a bot, the order of funnel steps (a running split test), the cookie banner,
//     the configuration of a Managed Agent made from a template, forms and page content;
//   - core/update-whole.mjs (custom fields, values, tags): it sends only the fields that its table knows, so a new key of the read never goes out,
//     and on a route that replaces, a known field that is left out could be emptied.
import { refusedKeys } from './refused-fields.mjs';

const MOST = 3;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** "rows.0.b" → ["rows", "*", "b"]: a key of one row is a key of each row. */
const stepsOf = (key) => key.split('.').map((step) => (/^\d+$/.test(step) ? '*' : step));

function valuesAt(node, [step, ...rest]) {
  if (step === undefined) return node === undefined ? [] : [node];
  if (step === '*') return Array.isArray(node) ? node.flatMap((row) => valuesAt(row, rest)) : [];
  return isMap(node) && Object.hasOwn(node, step) ? valuesAt(node[step], rest) : [];
}
function without(node, [step, ...rest]) {
  if (step === '*') return Array.isArray(node) ? node.map((row) => without(row, rest)) : node;
  if (!isMap(node) || !Object.hasOwn(node, step)) return node;
  return Object.fromEntries(Object.entries(node).flatMap(([k, v]) => (k !== step ? [[k, v]] : rest.length ? [[k, without(v, rest)]] : [])));
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shown = (values) => { const text = values.length ? JSON.stringify(values.length === 1 ? values[0] : values) : 'nothing'; return text.length > 80 ? `${text.slice(0, 80)}…` : text; };
const pathOf = (path) => String(path).split('?')[0];

/**
 * The gateway for one save. gw is used as before; the second send happens inside it.
 *   read    what was read, in the shape of the body. Left out: the last GET of the same address through this gateway.
 *   named   what the caller named and what the tool sets itself, in the shape of the body.
 *   on      the addresses that count, for a tool with many saves. Left out: each PUT, POST and PATCH.
 *   shape   (answer of a GET) => the object in the shape of the body, to see what stands there after the save.
 * said(after): {leftOut: one line} for the answer, or {} when nothing was left out. after: the object as it reads now, when `shape` cannot give it.
 */
export function leavingOut(gw, { read, named = {}, on, shape = (json) => json }) {
  const got = new Map(), left = [];
  const call = async (method, path, body, ...rest) => {
    const first = await gw.call(method, path, body, ...rest), at = pathOf(path);
    if (String(method).toUpperCase() === 'GET') { if (first?.ok) got.set(at, shape(first.json)); return first; }
    if (first?.status !== 422 || (on && !on.test(at))) { if (first?.ok) got.delete(at); return first; }
    const stored = read ?? got.get(at);
    const keys = [...new Map(refusedKeys(first.json).map(stepsOf).map((steps) => [steps.join('.'), steps])).values()];
    const isOnlyRead = (steps) => { const sent = valuesAt(body, steps), had = valuesAt(stored, steps); return steps.at(-1) !== '*' && sent.length > 0 && sent.every((v) => had.some((h) => same(h, v))) && !valuesAt(named, steps).length; };
    if (!keys.length || keys.length > MOST || !keys.every(isOnlyRead)) return first;
    left.push(...keys.map((steps) => ({ at, steps, before: valuesAt(stored, steps) })));
    got.delete(at);
    return gw.call(method, path, keys.reduce(without, body), ...rest);
  };
  const line = (after) => {
    const names = [...new Set(left.map((l) => `\`${l.steps.join('.').replaceAll('.*', '[]')}\``))], one = names.length === 1;
    const start = `HighLevel's read gives ${names.join(', ')}, but its save refuses ${one ? 'that key' : 'those keys'}. So the save went out without ${one ? 'it' : 'them'}`;
    const seen = left.map((l) => ({ ...l, now: after ?? got.get(l.at) })); if (seen.some((l) => l.now === undefined)) return `${start}.`;
    const moved = seen.map((l) => ({ ...l, now: valuesAt(l.now, l.steps) })).filter((l) => !same(l.now, l.before));
    return moved.length ? `${start}, and the stored value changed: ${moved.map((l) => `\`${l.steps.join('.').replaceAll('.*', '[]')}\` read ${shown(l.before)} before and reads ${shown(l.now)} now`).join('; ')}. Tell the user.` : `${start}; the stored value is the same as before.`;
  };
  return { gw: new Proxy(gw, { get: (target, prop) => (prop === 'call' ? call : typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop]) }), said: (after) => (left.length ? { leftOut: line(after) } : {}) };
}
