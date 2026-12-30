// The net under every write tool: a write that ends in a 5xx or without an answer is never reported as "failed".
//
// core/write-rules.mjs says for each write tool which read decides. This file watches the gateway of one tool call:
//   1. A write gets a clear answer: nothing changes.
//   2. A write gets a 5xx or no answer, and a rule names the read: read, then judge (core/read-back.mjs).
//      saved       the tool goes on as if HighLevel had said yes, with the object that the read found.
//      not-saved   the tool gets the error; the call answers VERIFY_FAILED.
//      unclear     the tool gets the error; the call answers VERIFY_UNCLEAR and names the read to do.
//   3. No rule names a read: unclear, with the read to do.
// Nothing here ever sends a write a second time.
import { CODES, ok } from './errors.mjs';
import { afterUncertainWrite, holds, isBlank, isUncertainWrite, leftBehind, readBackData, readBackFailure, readBackWaits, readCall, readFailed, sameValue, wasJudged } from './read-back.mjs';

// ---- the kinds of rule ----

/** 'PUT /calendars/{id}' → a pattern for that write; '/calendars/{id}' → a pattern for that read. The query does not count. */
export const route = (text) => new RegExp(`^${text.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{[^}]+\}/g, '[^/?]+').replace(/\/$/, '/?')}(\\?|$)`);

const pathOf = (path) => String(path).split('?')[0];
const idOf = (row) => row?._id ?? row?.id;
const clean = (name) => String(name ?? '').trim();

// The state from before the write may not slow down an ordinary create. What the tool has read already in this call is used first,
// and at most two more requests are made. A longer list is not known then, and an unclear end stays "unclear".
const MOST_READS_BEFORE = 2;
function sparing(ctx) {
  let left = MOST_READS_BEFORE;
  const call = async (method, path, ...rest) => {
    const own = ctx.own(path);
    if (own) return { ok: true, status: 200, json: own.json };
    if (left === 0) throw new Error('the list is too long to read before the write');
    left -= 1;
    return ctx.call(method, path, ...rest);
  };
  return { ...ctx, call, get: getWith(call) };
}
const EMPTY = 'an empty answer';
const getWith = (call) => async (path, options) => { const r = await call('GET', path, undefined, options); if (!r?.ok) throw readFailed(r); if (isBlank(r.json)) throw new Error(EMPTY); return r.json; };
/** The same path with the same query, in any order. */
const pathKey = (path) => { const [route, query = ''] = String(path).split('?'); return `${route}?${[...new URLSearchParams(query)].map((p) => p.join('=')).sort().join('&')}`; };

/**
 * A NEW object. It is looked for by its exact name in a list that is compared with the list from before the write.
 *   on        the write, as 'METHOD /path/{id}'.
 *   kind      what it is, for the text.
 *   list      async (ctx) => rows; or again: the path of a list that the tool itself reads before the write, with rows(json).
 *   name      (body, ctx) => the exact name that was sent.   nameOf(row), idOf(row)
 *   match     (row, body) => is this the row that was sent? For an object without a name.
 *   ownParent this same call made the object that the list belongs to: then its rows are known without a read before.
 *   inPlace   (row, body) => is the row in the folder (or the like) that was asked for?
 *   json      (row) => the answer that the tool expects from its create.
 */
export function created({ on, kind, list, again, rows, ownParent = false, name = (b) => b.name, nameOf = (r) => r?.name, idOf: id = idOf, match, inPlace = () => true, json = (row) => row }) {
  return { on: route(on), makes: true, prepare: async (ctx) => {
    const earlier = again && ctx.seen(again).at(-1);
    const readList = list ? (from = ctx) => list(from) : earlier && (async () => rows(await ctx.get(earlier.path, earlier.options)));
    if (!readList) return null;
    const old = ownParent ? [] : earlier && !earlier.stale ? rows(earlier.json) : await readList(sparing(ctx)).catch(() => null);
    const known = old && new Set([...old.map(id), ...(ownParent ? ctx.made : [])]);
    const wanted = match ? null : clean(name(ctx.body, ctx));
    const hits = (fresh) => fresh.filter((r) => (match ? match(r, ctx.body) : clean(nameOf(r)) === wanted && inPlace(r, ctx.body)));
    let fresh = [];
    let tooLong = false;
    return {
      used: earlier,
      adds: true,
      what: `the new ${kind}${wanted ?? ctx.body?.name ? ` "${wanted ?? ctx.body.name}"` : ''}`,
      before: known ? [] : undefined,
      read: async () => {
        try { fresh = (await readList()).filter((r) => !known?.has(id(r))); } catch (error) { tooLong = error?.tooLong === true; throw error; }
        return fresh;
      },
      saved: () => Boolean(known) && hits(fresh).length === 1,
      stop: ({ error }) => tooLong || (!known && !error),   // without the state before, more reads prove nothing more
      seen: () => (tooLong ? wanted ? `Look for "${wanted}" in it.` : '' : hits(fresh).length ? `${known ? 'New and' : 'Listed'} as sent: ${hits(fresh).map(id).join(', ')}.`
        : known && fresh.length ? `New, but not as sent: ${fresh.slice(0, 5).map((r) => `${nameOf(r) ? `"${nameOf(r)}" ` : ''}${id(r)}`).join(', ')}.` : ''),
      json: () => json(hits(fresh)[0]),
    };
  } };
}

// Keys that say where a write goes, not what it changes.
const SCOPE = new Set(['locationId', 'companyId', 'userId', 'altId', 'altType', 'id', '_id', 'traceId']);
/** Every object in a read; `pairs` gives each with the object at the same place in the read before the write. */
const objects = function* (node) { for (const [found] of pairs(node)) yield found; };
const pairs = function* (node, other) {
  if (!node || typeof node !== 'object') return;
  if (!Array.isArray(node)) yield [node, other];
  for (const [key, child] of Object.entries(node)) yield* pairs(child, other?.[key]);
};
const wants = (body) => Object.entries(body && typeof body === 'object' ? body : {}).filter(([k, v]) => !SCOPE.has(k) && v !== undefined);
/** Does one object in the read hold everything that was sent, and nothing that the write takes away? */
export const showsBody = (value, body, before) => {
  const sent = wants(body);
  if (!sent.some(([, v]) => v !== null && v !== '')) return false;
  for (const [node, old] of pairs(value, before)) {
    if (sent.every(([k, v]) => k in node && holds(v, node[k]) && !leftBehind(v, old?.[k], node[k]).length)) return true;
  }
  return false;
};
/** Does the read show every field that was sent? If not, an unchanged read does not prove that nothing was saved. */
const canSee = (value, body) => {
  const keys = new Set();
  for (const node of objects(value)) for (const k of Object.keys(node)) keys.add(k);
  return wants(body).every(([k]) => keys.has(k));
};

/** Is the list that held the object `id` in `earlier` still a list in `fresh`? Only such a list proves that the object is gone. */
const listIsThere = (earlier, fresh, id) => {
  if (Array.isArray(earlier)) return Array.isArray(fresh) && (earlier.some((row) => idOf(row) === id) || earlier.some((row, i) => listIsThere(row, fresh[i], id)));
  return isObject(earlier) && isObject(fresh) && Object.keys(earlier).some((key) => listIsThere(earlier[key], fresh[key], id));
};

/**
 * A CHANGE or a delete. The tool itself reads the object before the write; the same read is done again after it.
 *   on      the write, as 'METHOD /path/{id}'.
 *   again   the path of a GET that the tool made before the write.
 *   path    (ctx) => the read, for a tool that makes none before the write. Then "not saved" is proven only with `start`:
 *           the part as it is in an object that this same call has just made.
 *   saved   (value, ctx, before) => does the read show the new value? Left out: a delete is saved when the object is gone, another
 *           write when one object in the read holds all that was sent.
 *   part    (json, ctx) => the part that the write changes. Left out: the object with the id from the path of the write.
 *   adds    the write adds something to a list: a second send can add it twice.
 *   seesAll the read shows every change of this write, also when it does not hold the fields by the name that was sent.
 * When the state moved but `saved` does not know the new value, the tool goes on and its own check decides.
 */
export function changed({ on, again, path, start, saved, part, adds = false, seesAll = Boolean(saved), json = (value) => value }) {
  return { on: route(on), prepare: async (ctx) => {
    const reads = again ? ctx.seen(again) : [];
    if (!reads.length && !path) return null;
    const isDelete = ctx.method === 'DELETE';
    const segments = pathOf(ctx.path).split('/').filter(Boolean).map(decodeURIComponent).reverse();
    const ids = isDelete ? segments.slice(0, 1) : [...segments, idOf(ctx.body ?? {})].filter(Boolean);
    const target = (j) => { for (const id of ids) for (const node of objects(j)) if (idOf(node) === id) return node; return null; };
    // The read that holds the object: a list can have pages.
    const earlier = reads.findLast((r) => target(r.json)) ?? reads.at(-1) ?? { path: path(ctx), options: ctx.options, stale: start === undefined };
    const byId = pathOf(earlier.path).split('/').map(decodeURIComponent).includes(ids[0]);
    const partOf = part ? (j) => part(j, ctx) : (j) => target(j) ?? (isDelete ? null : j);
    // Not known: a write of this call to the same object came after the read, or the read never held the object to delete.
    const held = (earlier.json === undefined ? start : partOf(earlier.json)) ?? null;
    const before = earlier.stale || held === null ? undefined : held;
    let last = before;
    const moved = () => !sameValue(last, before);
    return {
      used: earlier,
      adds,
      what: `the ${isDelete ? 'delete' : 'change'} (${ctx.method} ${pathOf(ctx.path)})`,
      before,
      read: async () => {
        const r = await ctx.call('GET', earlier.path, undefined, earlier.options);
        const gone = isDelete && byId && (r?.status === 404 || r?.status === 410);
        if (!r?.ok && !gone) throw readFailed(r);
        if (!gone && isBlank(r.json)) throw new Error(EMPTY);
        if (isDelete && !gone && held !== null && !byId && !listIsThere(earlier.json, r.json, ids[0])) throw new Error('the list answered without rows');
        last = gone ? null : partOf(r.json) ?? null;
        return last;
      },
      saved: (v) => (saved ? saved(v, ctx, held) : isDelete ? held !== null && (v === null || v.deleted === true) : v !== null && showsBody(v, ctx.body, held)),
      stop: ({ error }) => !error && before !== undefined && moved(),
      seen: () => '',
      visible: () => isDelete || seesAll || canSee(before, ctx.body),
      goOn: (result) => result.answer === 'unclear' && !result.error && moved(),
      json: () => json(last),
    };
  } };
}

/** A write that starts work which the tool itself then watches: go on, and the tool's own check decides. */
export const watched = ({ on, json = {} }) => ({ on: route(on), watched: true, prepare: async () => ({ what: 'the change', goOnAtOnce: true, json: () => json }) });

// ---- one tool call ----

/** Why no read was made after this write, from the row of the tool. */
const noReadWhy = ({ noRead }, { method, path }) => {
  if (typeof noRead === 'string') return noRead;
  const key = Object.keys(noRead ?? {}).find((r) => r !== '*' && route(r.split('?')[0]).test(`${method} ${path}`)) ?? '*';
  return noRead?.[key] ?? 'the state before the write was not read';
};

const MOST_NAMED = 5;
// The words with which the tools say that their own read shows the change.
const PROVEN = new Set(['applied', 'created', 'deleted', 'duplicated', 'imported', 'archived', 'added', 'no-change', 'granted', 'already-had', 'revoked', 'already-absent']);
// A stream that broke off, or a 5xx to it, may have made the object all the same.
const brokenStream = ({ threw, error }) => threw && (['SSE_INCOMPLETE', 'SSE_EXPECTED'].includes(error?.code) || error?.gatewayResponse?.status >= 500);
const isObject = (v) => v !== null && typeof v === 'object';
/** Through ok(), which takes every secret out of what a tool returns. */
const dataOf = (data) => ({ data: ok(data).data });
const checksOf = (data) => [...['applied', 'verified', 'appliedVerified', 'deleted', 'gone'].map((k) => data?.[k]), data?.verification?.verified];
/** The tool's own read does not show the change, or it could not be read. */
const deniedByTool = ({ data }) => checksOf(data).includes(false) || (typeof data?.outcome === 'string' && !PROVEN.has(data.outcome));
const provenByTool = (result) => result?.ok === true && !deniedByTool(result)
  && (checksOf(result.data).some((v) => v === true || (isObject(v) && Object.keys(v).length > 0)) || PROVEN.has(result.data?.outcome));

function watchWrites({ rule, args, deps, isRead }) {
  const waits = readBackWaits(deps);
  const seen = [];        // the GETs of this call, newest last
  const uncertain = [];   // the writes without a clear answer
  let landed = 0;         // the writes that HighLevel accepted
  const made = new Set(); // the ids in their answers
  let readError = null;   // why the LAST call of the tool failed, when that call was a read

  async function send(target, run, method, path, body, options) {
    const verb = String(method).toUpperCase();
    if (verb === 'GET') {
      readError = 'no answer';
      const r = await run();
      readError = !r?.ok ? `HTTP ${r?.status ?? 'without a status'}` : isBlank(r.json) ? EMPTY : null;
      if (r?.ok) seen.push({ path, options, json: r.json });
      return r;
    }
    readError = null;
    if (rule.reads?.some((r) => route(r).test(`${verb} ${path}`)) || (rule.anyRoute && isRead(verb, path))) return run();
    const call = (...given) => target.call(...given);
    const ctx = { method: verb, path, body, options, args, gw: target, call, made,
      get: getWith(call), own: (p) => seen.findLast((g) => !g.stale && pathKey(g.path) === pathKey(p)),
      seen: (paths) => seen.filter((g) => [paths].flat().some((p) => route(p).test(g.path))) };
    // Some engines try a failed write again. After an unclear end that makes a duplicate: the first answer is given again.
    const same = uncertain.find((e) => e.method === verb && e.path === path && sameValue(e.body, body) && !e.handedOver);
    if (same) { if (same.write.threw) throw same.write.error; return same.write.value; }
    const found = (rule.writes ?? []).find((w) => w.on.test(`${verb} ${path}`));
    // A rule that cannot find its read must not stop the write: then no read decides, and an uncertain end is unclear.
    const plan = found ? await found.prepare(ctx).catch(() => null) : null;
    let write;
    try { write = { value: await run(), threw: false, error: null }; } catch (error) { write = { value: null, threw: true, error }; }
    // What was read before this write is no longer "before" for the next write to the same object.
    for (const g of plan?.used ? [plan.used] : seen) g.stale = true;
    const answer = () => { if (write.threw) throw write.error; return write.value; };
    if (!isUncertainWrite(write) && !brokenStream(write)) {
      if (write.value?.ok) { landed += 1; made.add(idOf(write.value.json)); }
      return answer();
    }
    const entry = { write, method: verb, path, body, plan, result: null, toolDecides: false };
    uncertain.push(entry);
    if (!plan) return answer();
    if (!plan.goOnAtOnce) {
      const { read, saved, before, stop } = plan;
      entry.result = await afterUncertainWrite({ write, readBack: { read, saved, before, stop, ...waits() } });
      if (entry.result.answer === 'not-saved' && plan.visible && !plan.visible()) {
        entry.result = { ...entry.result, answer: 'unclear', why: 'the read does not show every field that was sent' };
      }
    }
    entry.toolDecides = Boolean(plan.goOnAtOnce || plan.goOn?.(entry.result));
    if (entry.result?.answer !== 'saved' && !entry.toolDecides) return answer();
    entry.handedOver = true;
    const json = plan.json();
    made.add(idOf(json));
    return { ok: true, status: write.value?.status ?? null, json };
  }

  const gateway = (target) => (!isObject(target) ? target : new Proxy(target, {
    get(_, prop) {
      const v = target[prop];
      if (typeof v !== 'function') return v;
      if (prop === 'call' || prop === 'callWithMeta' || prop === 'stream') {
        return (...given) => send(target, () => v.apply(target, given), ...given);
      }
      return v.bind(target);
    },
  }));

  // HighLevel accepted the write. "ok" while the read of the tool does not show it is no "ok"; and a tool that stops
  // because its read failed must not look like a write that failed: the error of a READ would make the agent send again.
  const isUnproven = (result) => (result?.ok !== true ? Boolean(readError) && !result?.data?.answer
    : typeof rule.noRead !== 'string' && (deniedByTool(result) || (Boolean(readError) && !rule.inTool && !provenByTool(result))));
  function unproven(result) {
    const data = isObject(result.data) ? result.data : {};
    const next = rule.next ? rule.next(args, data) : null;
    const why = `HighLevel accepted the write, but the read after it ${readError ? `failed (${readError})` : 'does not show the full change'}`;
    const failure = readBackFailure({ answer: 'unclear', why }, { what: 'the change', next });
    const also = result.ok ? '' : rule.also?.(data);
    return { ...failure, ...(also ? { remediation: `${failure.remediation} ${also}` } : {}), ...dataOf({ ...data, answer: 'unclear', nextRead: next,
      ...(result.ok ? {} : { toolSaid: { code: result.code, detail: result.detail, remediation: result.remediation } }) }) };
  }

  function finish(result) {
    if (result?.code === CODES.CONFIRM_REQUIRED) return result;   // a preview: what it sent was a check
    if (!uncertain.length) return landed && isUnproven(result) ? unproven(result) : result;
    const proven = provenByTool(result);
    const mine = uncertain.filter((e) => e.result || e.toolDecides || !wasJudged(e.write));
    if (!mine.length) return result;            // the tool judged them itself
    if (rule.inTool && result?.ok === false && ['not-saved', 'unclear'].includes(result.data?.answer)) return result;
    const open = mine.filter((e) => !(e.result?.answer === 'saved' || (proven && (e.toolDecides || !e.result))));
    const statusOf = (e) => e.write.value?.status ?? 'no answer';
    if (!open.length) {
      if (isUnproven(result)) return unproven(result);
      if (!isObject(result?.data)) return result;
      if (result.ok !== true) return { ...result, data: { ...result.data, alsoSaved: mine.map((e) => e.plan.what) } };
      return { ...result, data: { ...result.data, answer: 'saved', writeAnswer: statusOf(mine.at(-1)),
        writeNote: `HighLevel ${statusOf(mine.at(-1)) === 'no answer' ? 'gave no answer to the write' : `answered ${statusOf(mine.at(-1))} to the write`}, but a separate read shows the change. Do not send it again.` } };
    }
    const next = rule.next ? rule.next(args, result?.data ?? {}) : null;
    const worst = open.find((e) => e.result?.answer !== 'not-saved') ?? open[0];
    const judgedAs = worst.result?.answer === 'not-saved' ? worst.result
      : { reads: worst.result?.reads ?? 0, answer: 'unclear',
        why: worst.toolDecides ? 'the reads after it do not show the full change' : worst.result?.why ?? noReadWhy(rule, worst) };
    const others = landed + mine.length - open.length;
    // Every open write is named: a build with two lost triggers says which two.
    const isLost = (e) => e.result?.answer === 'not-saved';
    const named = (list) => { const all = [...new Set(list.map((e) => e.plan?.what ?? `the write (${e.method} ${pathOf(e.path)})`))]; return `${all.slice(0, MOST_NAMED).join(', ')}${all.length > MOST_NAMED ? ` and ${all.length - MOST_NAMED} more` : ''}`; };
    const lost = judgedAs.answer === 'not-saved' ? [] : open.filter(isLost);
    const failure = readBackFailure(judgedAs, { what: named(open.filter((e) => !lost.includes(e))), next, seen: [judgedAs.answer === 'unclear' && Number.isInteger(statusOf(worst)) ? `HighLevel answered HTTP ${statusOf(worst)} to it${result?.ok === false ? ' (data.writeError has its words)' : ''}.` : '', worst.plan?.seen?.(), lost.length ? `Not saved: ${named(lost)}.` : ''].filter(Boolean).join(' '), adds: worst.plan?.adds,
      ...(others > 0 ? { again: `${others} other write(s) of this call are saved. ${worst.plan?.adds || !next ? '' : `Read: ${readCall(next)}. `}Send only what is missing.` } : {}) });
    const also = rule.also?.(result?.data ?? {});
    return { ...failure, ...(also ? { remediation: `${failure.remediation} ${also}` } : {}), ...dataOf({ ...(isObject(result?.data) ? result.data : {}), ...readBackData({ ...judgedAs, writeAnswer: statusOf(worst) }, next),
      ...(result?.ok === false ? { writeError: { code: result.code, detail: result.detail } } : {}) }) };
  }
  return { gateway, finish };
}

/** Put the net under one tool. A tool without a rule stays as it is; test/honest-writes.test.mjs refuses a write tool without one. */
export function honestWriteTool(tool, rules, { isRead = () => false } = {}) {
  const rule = rules[tool.name];
  if (!rule || rule.leaveAlone) return tool;
  const handler = async (args, deps) => {
    if (typeof deps?.makeGw !== 'function') return tool.handler(args, deps);
    const watch = watchWrites({ rule, args: args ?? {}, deps, isRead });
    return watch.finish(await tool.handler(args, { ...deps, makeGw: (...given) => watch.gateway(deps.makeGw(...given)) }));
  };
  handler.inner = tool.handler;
  return { ...tool, handler };
}
