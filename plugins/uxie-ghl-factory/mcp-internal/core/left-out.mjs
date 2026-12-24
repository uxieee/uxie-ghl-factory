// A save that is refused for a key which only HighLevel's own read put there (bl-1606).
//
// Some tools read an object, change it and send the whole of it back. When HighLevel adds a key to the read that its save does not know, every
// change of every such object fails with 422 "property X should not exist". Four times so far; the last was builtWithAi, on each chat bot.
// HighLevel's own app must save without that key too. So: leave it out and send once more, and say it.
//
// Only when all of this is true:
//   - the answer is 422 and names nothing but unknown keys: then nothing was stored, and a second send is safe;
//   - each of them stands in the body with the value of the read, and neither the caller nor the tool named it;
//   - each is a key of the body itself. Inside an object or a list that HighLevel replaces whole, a missing key is a lost value;
//   - none is an id: without it a save can meet another object, or make a new one;
//   - it is at most three keys. More is a change of the whole route, and a person should look.
//
// Used where a key that is left out cannot change who gets a message, what a flow does or what a page shows. NOT used, so there the refusal stays:
//   - the steps and triggers of a workflow, the outbound triggers of a bot, the order of funnel steps (a running split test), the cookie banner,
//     the configuration of a Managed Agent made from a template, forms and page content;
//   - core/update-whole.mjs (custom fields, values, tags): it sends only the fields that its table knows, so a new key of the read never goes out,
//     and on a route that replaces, a known field that is left out could be emptied;
//   - the voice agent, an event and a snippet: they send back only the inside of an object as it was read, never a key of the body.
import { refusedKeys } from './refused-fields.mjs';

const MOST = 3;
const IS_ID = /(?:^_?id|Ids?)$/;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const shown = (value) => { const text = value === undefined ? 'nothing' : JSON.stringify(value); return text.length > 80 ? `${text.slice(0, 80)}…` : text; };
const pathOf = (path) => String(path).split('?')[0];

/**
 * The gateway for one save. gw is used as before; the second send happens inside it.
 *   read    what was read, in the shape of the body. Left out: the last GET of the same address through this gateway.
 *   named   the keys of the body that the caller named or the tool sets itself.
 *   on      the addresses that count, for a tool with many saves. Left out: each PUT, POST and PATCH.
 *   shape   (answer of a GET) => the object in the shape of the body, to see what stands there after the save.
 * said(after): {leftOut: one line} for the answer, or {} when nothing was left out. after: the object as it reads now, when `shape` cannot give it.
 */
export function leavingOut(gw, { read, named = [], on, shape = (json) => json }) {
  const got = new Map(), left = [];
  const call = async (method, path, body, ...rest) => {
    const first = await gw.call(method, path, body, ...rest), at = pathOf(path);
    if (String(method).toUpperCase() === 'GET') { if (first?.ok) got.set(at, shape(first.json)); return first; }
    if (first?.status !== 422 || (on && !on.test(at))) { if (first?.ok) got.delete(at); return first; }
    const stored = read ?? got.get(at), keys = [...new Set(refusedKeys(first.json))];
    const isOnlyRead = (key) => isMap(body) && isMap(stored) && Object.hasOwn(body, key) && same(body[key], stored[key]) && !named.includes(key) && !IS_ID.test(key);
    if (!keys.length || keys.length > MOST || !keys.every(isOnlyRead)) return first;
    left.push(...keys.map((key) => ({ at, key, before: stored[key] })));
    got.delete(at);
    return gw.call(method, path, Object.fromEntries(Object.entries(body).filter(([k]) => !keys.includes(k))), ...rest);
  };
  const line = (after) => {
    const names = [...new Set(left.map((l) => `\`${l.key}\``))], one = names.length === 1;
    const start = `HighLevel's read gives ${names.join(', ')}, but its save refuses ${one ? 'that key' : 'those keys'}. So the save went out without ${one ? 'it' : 'them'}`;
    const seen = left.map((l) => ({ ...l, now: after ?? got.get(l.at) })); if (!seen.every((l) => isMap(l.now))) return `${start}.`;
    const moved = seen.map((l) => ({ ...l, now: l.now[l.key] })).filter((l) => !same(l.now, l.before));
    return moved.length ? `${start}, and the stored value changed: ${moved.map((l) => `\`${l.key}\` read ${shown(l.before)} before and reads ${shown(l.now)} now`).join('; ')}. Tell the user.` : `${start}; the stored value is the same as before.`;
  };
  return { gw: new Proxy(gw, { get: (target, prop) => (prop === 'call' ? call : typeof target[prop] === 'function' ? target[prop].bind(target) : target[prop]) }), said: (after) => (left.length ? { leftOut: line(after) } : {}) };
}
