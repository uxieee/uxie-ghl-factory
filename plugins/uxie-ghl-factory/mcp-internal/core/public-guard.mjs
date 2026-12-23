// Every way out of a call that changed something goes through the public check (core/public-state.mjs).
//
// A tool has many ways out after its first write: a second write that is refused, a read that fails, an error in our own code. A check
// inside the tool is skipped by every way out that comes before it: then a draft that HighLevel turned on, or a new page, stays public
// and nobody says it. So the check stands around the whole tool. It watches the requests of the call, so it knows the state from before
// the first write, and what the reads after the last write showed.
//
// It needs no request of its own when the tool has read the workflow after its last write. It has its own waiting time (6.5 seconds at
// most), used only for a state that is wrong or not known: the tool can have used up its own, and one read alone proves nothing.
// WHEN IT IS NOT CERTAIN THAT THE CHANGE IS OURS, THE GUARD TELLS AND DOES NOT TOUCH: a person can work in the same account in the same
// second. What counts as certain stands here in doubtAbout() for a workflow, and in newPageOf() of core/public-state.mjs for a page.
// A call whose writes were all refused (4xx) stored nothing: what moved meanwhile is the work of somebody else, and it is not even told.
import { ok } from './errors.mjs';
import { readFunnel } from './funnel-ops.mjs';
import { route } from './honest-writes.mjs';
import { sayBots } from './bots-of-flow.mjs';
import { isBotFlow, triggerRows } from '../../skills/create-ghl-workflow/engine/bot-flow.mjs';
import { funnelState, hideNewPages, keepWorkflowState, newPageNote, newPageOf, readTriggers, readWorkflow, rowsIn, savedBy, stateIn, tellBotFlow, unknownState } from './public-state.mjs';
import { isUncertainWrite, readBack, readBackWaits, readCall, sameValue } from './read-back.mjs';
import { readCache } from './read-cache.mjs';

const enc = encodeURIComponent;

/** The requests of one tool call. `isCheck(method, path)`: a POST that stores nothing. */
function watchCalls(deps, isCheck) {
  const writes = []; let gw = null;
  const before = [], now = [];      // the answers to the GETs before the first write, and after the last one
  const last = (list) => (matches) => list.findLast((r) => matches(r.path))?.json ?? null;
  const every = [];      // and all of them
  const makeGw = (...given) => {
    const target = deps.makeGw(...given);
    if (target === null || typeof target !== 'object') return target;
    return new Proxy(target, { get(_, prop) {
      const v = target[prop];
      if (typeof v !== 'function') return v;
      if (!['call', 'callWithMeta', 'stream'].includes(prop)) return v.bind(target);
      return async (...request) => {
        const [verb, path, body] = request; const method = String(verb).toUpperCase();
        if (method === 'GET') { const r = await v.apply(target, request); if (r?.ok) for (const list of [writes.length ? now : before, every]) list.push({ path: String(path), json: r.json }); return r; }
        if (isCheck(method, path)) return v.apply(target, request);
        const write = { path: String(path), body, json: null, accepted: false, stored: false };      // stored: it can be
        writes.push(write); now.length = 0; gw ??= target;
        try {
          const value = await v.apply(target, request);
          Object.assign(write, { json: value?.json ?? null, accepted: value?.ok === true, stored: value?.ok === true || isUncertainWrite({ value }) });
          return value;
        } catch (error) { write.stored = isUncertainWrite({ threw: true, error }); throw error; }
      };
    } });
  };
  return { makeGw, writes, before: last(before), now: last(now), first: (matches) => every.find((r) => matches(r.path))?.json ?? null, gw: () => gw, maybeStored: () => writes.some((w) => w.stored) };
}

const sendWith = (gw) => async ({ method, path, body }) => { try { await gw.call(method, path, body); } catch { /* the read after it decides */ } };

/** The answer of the tool with the public state in it. A public state that is wrong comes first; another failure stands beside it. */
function withState(answer, { publicState, failure = null, say = '', status, ofBot = false }) {
  if (!publicState) return answer;
  if (say && answer.ok === true) return withState(answer, { publicState: { ...publicState, note: say }, status, ofBot });
  const told = { ...answer.data };      // ofBot: these words speak of the bot too, after the last write, so what the tool said of it goes
  if (ofBot) { delete told.botFlow; if (told.preview?.botFlow) told.preview = { ...told.preview, botFlow: undefined }; }
  const data = { ...told, ...(status && 'status' in (answer.data ?? {}) ? { status } : {}), publicState };
  if (status && data.to && 'status' in data.to) data.to = { ...data.to, status };
  if (status && data.partialProgress?.verification) data.partialProgress = { ...data.partialProgress, verification: { ...data.partialProgress.verification, workflowStatus: status } };
  if (!failure) return { ...answer, ...(say ? { remediation: `${answer.remediation ?? ''} ${say}`.trim() } : {}), data: ok(data).data };
  if (answer.ok === true) return { ...failure, data: ok(data).data };
  return { ...failure, detail: `${failure.detail} This call has a second failure, ${answer.code}: ${answer.detail}`, remediation: `${failure.remediation} After that, for the second failure: ${answer.remediation}`,
    data: ok({ ...data, alsoFailed: { code: answer.code, ...(answer.status ? { status: answer.status } : {}) } }).data };
}

const stepsIn = (doc) => doc?.workflowData?.templates;
/**
 * Why it is not certain that this call turned the workflow on, or null when it is. HighLevel does it inside a save of ours (bl-1242: one
 * save, one version, 23 to 24). A person who clicks "Publish" makes a version of their own and leaves their id. With the same login in
 * the browser the id is ours too, and an id that was there before this call says nothing: then only the number of versions shows it.
 */
function doubtAbout({ id, account, log, answer, was, now, uid }) {
  const doc = `/workflow/${enc(account)}/${enc(id)}`, note = `/workflow/${enc(account)}/update-workflow-note/${enc(id)}`;
  const ids = (steps) => (steps ?? []).map((s) => s?.id);
  const shows = (w) => (w.path === note ? now.workflowNote?.content === w.body?.content
    : w.path === doc && sameValue(ids(stepsIn(now)), ids(stepsIn(w.body))) && !sameValue(stepsIn(now), stepsIn(was)));
  // A tool goes on after a write without a clear answer only when a read showed it. For the last one, what is stored decides.
  const isIn = (w) => w.accepted || (w.stored && (w !== log.writes.at(-1) || answer.ok === true || shows(w)));
  const saves = log.writes.filter((w) => w.path.startsWith(`/workflow/${enc(account)}/`) && isIn(w));
  if (!saves.length) return 'no save of this call reached the workflow';
  const by = stateIn(now).updatedBy;
  if (by && by !== uid && by !== stateIn(was).updatedBy) return `it was last saved by ${savedBy(by, uid)}`;
  const mine = saves.filter((w) => [doc, note, `${doc}/auto-save`].includes(w.path)).length;      // a trigger makes no version: a live restore replaced one and saved once, 5 to 6
  const moved = now.version - was.version;
  if (Number.isNaN(moved)) return 'its version is not known';
  return moved > mine ? `it has ${moved} version${moved > 1 ? 's' : ''} since this call began, and it saved ${mine}` : null;
}

async function workflowAfter({ args: { locationId: account, workflowId }, deps, log, answer, waits, made = null }) {
  const id = made ?? workflowId;
  const isDoc = (path) => path.split('?')[0] === `/workflow/${enc(account)}/${enc(id)}`;
  // A workflow that this call made was asked for as a draft, whatever the first read of it shows.
  const was = made ? { ...log.first(isDoc), status: 'draft' } : log.before(isDoc); const before = stateIn(was);
  if (!before) return answer;
  const gw = log.gw();
  const isList = (path) => path.startsWith(`/workflow/${enc(account)}/trigger?`) && new URLSearchParams(path.split('?')[1]).get('workflowId') === id;
  const oldTriggers = triggerRows(log.before(isList));
  let now = log.now(isDoc);
  if (!stateIn(now)) {
    const { delays, sleep } = waits();
    const read = await readBack({ delays: delays.slice(0, 2), sleep, read: () => readWorkflow(gw, account, id), saved: () => true });
    if (read.answer !== 'saved') {
      const bot = await sayBots({ deps, account, workflowId: id, flow: was, triggers: oldTriggers, wasOpen: before.status === 'published' });
      return withState(answer, { ...unknownState({ account, id, before, why: read.why, bot }), ofBot: bot !== '' });
    }
    now = read.value;
  }
  const after = stateIn(now);
  if (after.status === 'published') {
    // The flow of a chat bot goes on with every save, and it cannot go back: its triggers decide. They are read after the last write.
    const { delays, sleep } = waits();
    const read = async () => (await readBack({ delays: delays.slice(0, 2), sleep, read: () => readTriggers(gw, account, id), saved: () => true })).value ?? null;
    const seen = triggerRows(log.now(isList)), opened = before.status !== 'published';
    if (isBotFlow(now) || isBotFlow({}, seen ?? oldTriggers ?? (opened ? await read() : null))) {
      const triggers = seen ?? await read();
      // The triggers that this call itself switched on: a new one that it sent as "published", or an old one.
      const asked = log.writes.filter((w) => w.stored && w.body?.status === 'published' && w.path.split('?')[0].includes('/trigger')).map((w) => w.json?.id ?? w.json?._id ?? decodeURIComponent(/\/trigger\/([^/?]+)/.exec(w.path)?.[1] ?? ''));
      const told = await tellBotFlow({ account, id, before, after, triggers, old: oldTriggers, asked, about: (wasOpen) => sayBots({ deps, account, workflowId: id, flow: now, triggers: triggers ?? oldTriggers, wasOpen }), uid: gw.uid, saved: answer.ok === true });
      return withState(answer, { ...told, status: after.status, ofBot: true });
    }
  }
  const { publicState, failure, state } = await keepWorkflowState({ gw, account, id, before, after, saved: answer.ok === true, uid: gw.uid, readBack, waits, send: sendWith(gw),
    doubt: after.status === before.status ? null : doubtAbout({ id, account, log, answer, was, now, uid: gw.uid }) });
  if (state) {
    // The set-back is a new version. This project made it, so it is no news to the next edit.
    const cache = readCache(deps.state); const seen = cache.read(account, id);
    if (seen && seen.version === after.version) cache.write(account, id, { ...seen, version: state.version, updatedAt: state.updatedAt });
  }
  return withState(answer, { publicState, failure, status: (state ?? after).status });
}

/** restore_workflow_version: the workflow itself, or with asNewWorkflowName the one that it made. The source is not written then. */
const restoredAfter = (call) => {
  if (!call.args.asNewWorkflowName) return workflowAfter(call);
  const made = call.answer.data?.to?.workflowId ?? call.answer.data?.partialProgress?.workflowCreated;
  return made ? workflowAfter({ ...call, made }) : call.answer;
};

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
  const before = { rows: rowsIn(log.before(isRows)) };
  // No write was accepted, and the reads say that nothing was saved. After an accepted write they can be late, so that one goes on.
  const notSaved = answer.data?.answer === 'not-saved' && !log.writes.some((w) => w.accepted);
  if (notSaved) {
    const look = await funnelState(gw, account, funnelId).catch(() => null);
    if (look?.rows.every((r) => before.rows.some((b) => b.id === r.id))) return answer;
  }
  // The step that is copied; for an import it can stand in another funnel.
  const from = args.op === 'import-page' ? { id: args.sourceStepId, funnel: docOf(log.before((path) => path.startsWith(`/funnels/funnel/fetch/${enc(args.sourceFunnelId)}?`))) } : { id: args.stepId, funnel: old };
  const source = from.funnel?.steps?.find((s) => s.id === from.id);
  let now = docOf(log.now(isFunnel));
  const find = async (rows, { again }) => {
    if (again || !now) now = await readFunnel(gw, account, funnelId).then((r) => r.funnel, () => null) ?? now;
    // A new address after "not saved" can be ours, late, or the work of a person. Then only an id that we sent decides.
    return notSaved && !log.writes[0].body?.step?.id ? null : newPageOf(args, { old, now, writes: log.writes, rows, source });
  };
  const listed = log.now(isRows);
  return withState(answer, await hideNewPages({ gw, account, funnelId, before, op: args.op, rows: listed && rowsIn(listed), find,
    made: answer.ok === true, hasDomain, leavePublic: args.leavePublic === true, uid: gw.uid, readBack, waits, send: sendWith(gw) }));
}

// Per tool: the check, and the read that shows the public state, for the case that the check itself breaks.
const seeWorkflow = ({ locationId, workflowId }) => readCall({ tool: 'export_workflow', args: { locationId, workflowId } });
const CHECKS = { edit_workflow: [workflowAfter, seeWorkflow], repair_workflow: [workflowAfter, seeWorkflow], restore_workflow_version: [restoredAfter, seeWorkflow],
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
