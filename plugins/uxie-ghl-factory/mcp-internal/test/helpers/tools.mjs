// The tools for a test with a made-up HighLevel. Import TOOLS from here, not from core/tools.mjs: then every answer of the
// fake carries what a real answer carries. HighLevel puts a new `traceId` in the body of each answer that is an object, so
// two reads of an unchanged page are never equal byte for byte. A fake without it hid a real fault (a page that was not
// stored counted as "changed"). test/read-noise.test.mjs refuses a read-back test that does not import from here.
import { TOOLS as CORE } from '../../core/tools.mjs';

let made = 0;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** A made-up gateway whose answers carry a new traceId each time, as the real ones do. */
export const noisy = (gw) => (!gw || typeof gw !== 'object' ? gw : new Proxy(gw, { get(target, prop) {
  const v = target[prop];
  if ((prop !== 'call' && prop !== 'callWithMeta') || typeof v !== 'function') return v;
  return async (...args) => { const r = await v.apply(target, args); return isMap(r?.json) ? { ...r, json: { ...r.json, traceId: `trace-${made += 1}` } } : r; };
} }));

const noisyDeps = (deps) => (typeof deps?.makeGw === 'function' ? { ...deps, makeGw: (...given) => noisy(deps.makeGw(...given)) } : deps);
export const TOOLS = CORE.map((tool) => {
  const handler = (args, deps) => tool.handler(args, noisyDeps(deps));
  if (tool.handler.inner) handler.inner = (args, deps) => tool.handler.inner(args, noisyDeps(deps));
  return { ...tool, handler };
});
