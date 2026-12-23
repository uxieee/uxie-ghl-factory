// Every way out of a call that changed something goes through the public check (core/public-state.mjs).
//
// A tool has many ways out after its first write: a second write that is refused, a read that fails, an error in our own code. A check
// inside the tool is skipped by every way out that comes before it: then a draft that HighLevel turned on, or a new page, stays public
// and nobody says it. So the check stands around the whole tool. It watches the requests of the call, so it knows the state from before
// the first write, and what the reads after the last write showed.
//
// It needs no request of its own when the tool has read the workflow after its last write. It has its own waiting time (6.5 seconds at
// most), used only for a state that is wrong or not known: the tool can have used up its own, and one read alone proves nothing.
// A call whose writes were all refused (4xx) stored nothing: what moved meanwhile is the work of somebody else, and it is left alone.
import { ok } from './errors.mjs';
import { readFunnel } from './funnel-ops.mjs';
import { route } from './honest-writes.mjs';
import { funnelState, hideNewPages, keepWorkflowState, newPageNote, newPageOf, unknownState, workflowState } from './public-state.mjs';
import { isUncertainWrite, readBack, readBackWaits, readCall } from './read-back.mjs';
import { readCache } from './read-cache.mjs';

const enc = encodeURIComponent;

/** The requests of one tool call. `isCheck(method, path)`: a POST that stores nothing. */
function watchCalls(deps, isCheck) {
  const writes = []; let gw = null;
  const before = [], now = [];      // the answers to the GETs before the first write, and after the last one
  const last = (list) => (matches) => list.findLast((r) => matches(r.path))?.json ?? null;
  const makeGw = (...given) => {
    const target = deps.makeGw(...given);
    if (target === null || typeof target !== 'object') return target;
    return new Proxy(target, { get(_, prop) {
      const v = target[prop];
      if (typeof v !== 'function') return v;
      if (!['call', 'callWithMeta', 'stream'].includes(prop)) return v.bind(target);
      return async (...request) => {
        const [verb, path, body] = request; const method = String(verb).toUpperCase();
        if (method === 'GET') { const r = await v.apply(target, request); if (r?.ok) (writes.length ? now : before).push({ path: String(path), json: r.json }); return r; }
        if (isCheck(method, path)) return v.apply(target, request);
        const write = { body, json: null, accepted: false, stored: false };      // stored: it can be
        writes.push(write); now.length = 0; gw ??= target;
        try {
          const value = await v.apply(target, request);
          Object.assign(write, { json: value?.json ?? null, accepted: value?.ok === true, stored: value?.ok === true || isUncertainWrite({ value }) });
          return value;
        } catch (error) { write.stored = isUncertainWrite({ threw: true, error }); throw error; }
      };
    } });
  };
  return { makeGw, writes, before: last(before), now: last(now), gw: () => gw, maybeStored: () => writes.some((w) => w.stored) };
}

const sendWith = (gw) => async ({ method, path, body }) => { try { await gw.call(method, path, body); } catch { /* the read after it decides */ } };

/** The answer of the tool with the public state in it. A public state that is wrong comes first; another failure stands beside it. */
function withState(answer, { publicState, failure = null, say = '', status }) {
  if (!publicState) return answer;
  if (say && answer.ok === true) return withState(answer, { publicState: { ...publicState, note: say }, status });
  const data = { ...answer.data, ...(status && 'status' in (answer.data ?? {}) ? { status } : {}), publicState };
  if (status && data.partialProgress?.verification) data.partialProgress = { ...data.partialProgress, verification: { ...data.partialProgress.verification, workflowStatus: status } };
  if (!failure) return { ...answer, ...(say ? { remediation: `${answer.remediation ?? ''} ${say}`.trim() } : {}), data: ok(data).data };
  if (answer.ok === true) return { ...failure, data: ok(data).data };
  return { ...failure, detail: `${failure.detail} This call has a second failure, ${answer.code}: ${answer.detail}`, remediation: `${failure.remediation} After that, for the second failure: ${answer.remediation}`,
    data: ok({ ...data, alsoFailed: { code: answer.code, ...(answer.status ? { status: answer.status } : {}) } }).data };
}

const stateIn = (doc) => (typeof doc?.status === 'string' ? { status: doc.status, version: doc.version ?? null, updatedAt: doc.dateUpdated ?? null } : null);

async function workflowAfter({ args: { locationId: account, workflowId: id }, deps, log, answer, waits }) {
  const isDoc = (path) => path.split('?')[0] === `/workflow/${enc(account)}/${enc(id)}`;
  const before = stateIn(log.before(isDoc));
  if (!before) return answer;
  const gw = log.gw();
  let after = stateIn(log.now(isDoc));
  if (!after) {
    const { delays, sleep } = waits();
    const read = await readBack({ delays: delays.slice(0, 2), sleep, read: () => workflowState(gw, account, id), saved: () => true });
    if (read.answer !== 'saved') return withState(answer, unknownState({ account, id, before, why: read.why }));
    after = read.value;
  }
  const { publicState, failure, state } = await keepWorkflowState({ gw, account, id, before, after, saved: answer.ok === true, uid: gw.uid, readBack, waits, send: sendWith(gw) });
  if (state) {
    // The set-back is a new version. This project made it, so it is no news to the next edit.
    const cache = readCache(deps.state); const seen = cache.read(account, id);
    if (seen && seen.version === after.version) cache.write(account, id, { ...seen, version: state.version, updatedAt: state.updatedAt });
  }
  return withState(answer, { publicState, failure, status: (state ?? after).status });
}

async function pagesAfter({ args, log, answer, waits }) {
  // With leavePublic a page may be public: then only an answer that is ok says so.
  if (!newPageNote(args) || (answer.ok !== true && args.leavePublic === true)) return answer;
  const { locationId: account, funnelId } = args;
  const gw = log.gw();
  const isFunnel = (path) => path.startsWith(`/funnels/funnel/fetch/${enc(funnelId)}?`);
  const isRows = (path) => path.startsWith('/funnels/lookup/list') && path.includes(`funnelId=${enc(funnelId)}`);
  const docOf = (json) => json?.data ?? json;
  const old = docOf(log.before(isFunnel));
  const hasDomain = Boolean(old?.domainId);
  if (answer.ok !== true && !hasDomain) return answer;      // no domain, no address
  const listed = log.before(isRows);
  const before = { rows: (Array.isArray(listed) ? listed : listed?.data ?? []).map((r) => ({ id: r._id })) };
  // No write was accepted, and the reads say that nothing was saved. After an accepted write they can be late, so that one goes on.
  if (answer.data?.answer === 'not-saved' && !log.writes.some((w) => w.accepted)) {
    const look = await funnelState(gw, account, funnelId).catch(() => null);
    if (look?.rows.every((r) => before.rows.some((b) => b.id === r.id))) return answer;
  }
  const pageIn = (now) => newPageOf(args, { old, now, writes: log.writes });
  return withState(answer, await hideNewPages({ gw, account, funnelId, before, op: args.op, created: pageIn(docOf(log.now(isFunnel))), find: async () => pageIn((await readFunnel(gw, account, funnelId)).funnel),
    made: answer.ok === true, hasDomain, leavePublic: args.leavePublic === true, uid: gw.uid, readBack, waits, send: sendWith(gw) }));
}

// Per tool: the check, and the read that shows the public state, for the case that the check itself breaks.
const seeWorkflow = ({ locationId, workflowId }) => readCall({ tool: 'export_workflow', args: { locationId, workflowId } });
const CHECKS = { edit_workflow: [workflowAfter, seeWorkflow], repair_workflow: [workflowAfter, seeWorkflow],
  edit_funnel: [pagesAfter, ({ locationId, funnelId }) => readCall({ tool: 'get_funnel', args: { locationId, funnelId, view: 'lookups' } })] };

/** Put the check around one tool; every other tool stays as it is. `rule`: its row in core/write-rules.mjs. */
export function publicGuard(tool, rule) {
  if (!CHECKS[tool.name]) return tool;
  const [check, see] = CHECKS[tool.name];
  const isCheck = (method, path) => (rule?.reads ?? []).some((r) => route(r).test(`${method} ${path}`));
  const handler = async (args, deps) => {
    if (typeof deps?.makeGw !== 'function') return tool.handler(args, deps);
    const log = watchCalls(deps, isCheck);
    const answer = await tool.handler(args, { ...deps, makeGw: log.makeGw });
    if (!log.maybeStored()) return answer;
    try { return await check({ args, deps, log, answer, waits: readBackWaits(deps) }); }
    catch (error) { return withState(answer, { publicState: { answer: 'unclear' }, say: `The check of what is public stopped (${error?.message ?? error}). Look at it: ${see(args)}.` }); }
  };
  handler.inner = tool.handler.inner;
  return { ...tool, handler };
}
