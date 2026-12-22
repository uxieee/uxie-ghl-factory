// The read-back of edit_funnel. Each op has its own check: it reads the funnel and says ok, or what is wrong. This file
// runs that check again and again (read-back.mjs) and compares what it reads with the same reads from before the write.
import { ok } from './errors.mjs';
import { afterUncertainWrite, isBlank, readBack, readBackData, readBackFailure } from './read-back.mjs';

/**
 * A gateway that keeps the answer to each GET in `kept` (path → answer). `serve`: answers that are known already, given
 * without a call.
 */
export function recordReads(gw, { kept = new Map(), serve = null } = {}) {
  return new Proxy(gw, { get(target, prop) {
    const v = target[prop];
    if (prop !== 'call') return typeof v === 'function' ? v.bind(target) : v;
    return async (method, path, ...rest) => {
      if (String(method).toUpperCase() !== 'GET') return v.call(target, method, path, ...rest);
      let r = serve?.get(path);
      if (!r) { try { r = await v.call(target, method, path, ...rest); } catch (error) { kept.set(path, { ok: false, status: null, json: null }); throw error; } }
      kept.set(path, r);
      return r;
    };
  } });
}

// What a read must hold to say anything: "not there any more" is proven by a list without the row, never by an answer without a list.
const listIn = (...keys) => (j) => Array.isArray(j) || keys.some((k) => Array.isArray(j?.[k]));
const READS = [['/funnels/funnel/fetch/', (j) => { const doc = j?.data ?? j; return Boolean(doc?._id ?? doc?.id); }], ['/funnels/funnel/headers', listIn('securityHeaders')], ['/funnels/lookup/list', listIn('data')],
  ['/funnels/page/list', listIn('data')], ['/funnels/event', listIn('events')], ['/funnels/order-form/products', listIn('products')], ['/funnels/funnel/list', listIn('funnels', 'data')]];
const isReadable = (path, json) => { const rule = READS.find(([start]) => path.startsWith(start)); return rule ? rule[1](json) : !isBlank(json); };
/** Two refusals are answers: a deleted funnel (400 or 404 to its own id), and a funnel that has no cookie banner yet (404). */
const isAnswer = (op, path, r) => (r?.ok ? isReadable(path, r.json) : (op === 'delete-funnel' && path.startsWith('/funnels/funnel/fetch/') && (r?.status === 400 || r?.status === 404))
  || (r?.status === 404 && path.startsWith('/funnels/funnel/cookie-consent') && /data url not found/i.test(JSON.stringify(r.json ?? ''))));
const failedRead = (kept, op) => [...kept].find(([path, r]) => !isAnswer(op, path, r))?.[1];
const withoutTrace = ({ status, json }) => ({ status, json: json && typeof json === 'object' && !Array.isArray(json) ? { ...json, traceId: undefined } : json });
const valueOf = (kept) => Object.fromEntries([...kept].map(([path, r]) => [path, withoutTrace(r)]));

/** The view of get_funnel that shows what an op changes. */
const VIEWS = { settings: 'settings', 'publish-page': 'lookups', 'unpublish-page': 'lookups', 'add-header': 'security', 'edit-header': 'security', 'delete-header': 'security', 'add-event': 'events', 'edit-event': 'events',
  'delete-event': 'events', 'set-cookie-consent': 'cookie-consent', 'archive-page': 'archived-pages', 'restore-page': 'archived-pages', 'add-step-product': 'step-products', 'edit-step-product': 'step-products', 'delete-step-product': 'step-products' };
const ADDS = new Set(['create-step', 'clone-step', 'add-event', 'clone-funnel', 'import-page', 'add-step-product', 'add-product-page', 'add-store']);
export function nextFunnelRead({ locationId, funnelId, op, stepId, name }) {
  if (op === 'clone-funnel') return { tool: 'find_ghl_site', args: { locationId, list: true, search: name } };
  const view = VIEWS[op] ?? 'summary';
  return { tool: 'get_funnel', args: { locationId, funnelId, view, ...(view === 'step-products' ? { stepId } : {}) } };
}

/**
 * check(gw) → the answer of the op as its reads show it: ok(...) or a failure with its own words.
 * planned: the reads that the plan of the op made already. Call before() ahead of the write, then settle() after it.
 */
export function funnelReadBack({ gw, args, check, planned, waits }) {
  const next = nextFunnelRead(args);
  let last = null;
  let earlier;
  const options = () => ({ before: earlier, saved: () => last?.ok === true, read: async () => {
    const kept = new Map();
    last = await check(recordReads(gw, { kept }));
    const failed = failedRead(kept, args.op);
    // Also when the check says ok: a list that could not be read is empty, and "it is not there any more" would follow.
    if (failed) { last = null; throw new Error(failed.ok ? 'an answer without the list' : failed.status ? `HTTP ${failed.status}` : 'no answer'); }
    return valueOf(kept);
  } });
  return {
    before: async () => {
      const kept = new Map();
      try { await check(recordReads(gw, { kept, serve: planned })); if (!failedRead(kept, args.op)) earlier = valueOf(kept); } catch { earlier = undefined; }
    },
    /** write: a write without a clear answer; left out for an accepted one. → { ok, landed } or { failure }. */
    settle: async (write) => {
      const result = write ? await afterUncertainWrite({ write, readBack: { ...options(), ...waits() } }) : await readBack({ ...options(), ...waits() });
      if (result.answer === null) return { refused: true };
      if (result.answer === 'saved') return { ok: last, landed: write ? { answer: 'saved', writeAnswer: result.writeAnswer, writeNote: result.writeNote } : null };
      const data = { ...(last?.data ?? { op: args.op }), ...readBackData(result, next) };
      // HighLevel accepted the write and every read worked: the check of the op knows best what is wrong.
      if (!write && last) return { failure: { ...last, data: ok(data).data } };
      const found = last?.detail?.replace(/^.*? answered .*? but /, '') ?? '';
      return { failure: { ...readBackFailure(result, { what: `the ${args.op}`, next, adds: ADDS.has(args.op), seen: result.answer === 'unclear' && found ? `The reads show: ${found}.` : '' }), data: ok(data).data } };
    },
  };
}
