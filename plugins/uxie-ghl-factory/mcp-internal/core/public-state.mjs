// What people can open or start, before a write and after it.
//
// HighLevel can turn a draft workflow on while it saves an edit (bl-1242), and it makes the address of a new funnel page live at once,
// sometimes with a second address that nobody asked for (bl-753, bl-1240, bl-1095, bl-1535). A tool that only reads back what it wrote
// does not see that. So: compare the public state before and after, put a workflow back, and hide a new page until somebody publishes it.
//
// The tool passes `readBack` and `waits` (core/read-back.mjs), and `send`, which sends one request and says nothing about it: a separate
// read decides. Every write goes out once. Nothing here deletes a row, and no row that existed before the call is touched.
import { fail, CODES } from './errors.mjs';
import { normPath, readLookups } from './funnel-ops.mjs';

const enc = encodeURIComponent;
const refused = (response) => new Error(`HTTP ${response?.status ?? 'without a status'}`);
const call = (tool, args) => `${tool} ${JSON.stringify(args)}`;

/** In a lookup row only `unpublished` is hidden. A row that nobody has published yet has null, and it is live. */
export const isHidden = (row) => row?.publishStatus === 'unpublished';

/** The status of a workflow, with the version that belongs to it. Throws when HighLevel refused the read. */
export async function workflowState(gw, account, id) {
  const r = await gw.call('GET', `/workflow/${enc(account)}/${enc(id)}?includeScheduledPauseInfo=true`);
  if (!r?.ok) throw refused(r);
  if (typeof r.json?.status !== 'string') throw new Error('the answer holds no status');
  return { status: r.json.status, version: r.json.version ?? null, updatedAt: r.json.dateUpdated ?? null };
}

/** Every address of a funnel or website. Throws when HighLevel refused the read. */
export async function funnelState(gw, account, funnelId) {
  const { res, rows } = await readLookups(gw, account, funnelId);
  if (!res?.ok) throw refused(res);
  return { rows: rows.map((r) => ({ id: r._id, path: r.path, domain: r.domain ?? null, typeId: r.typeId, type: r.type, publishStatus: r.publishStatus ?? null })) };
}

/**
 * What a call opened and closed. `asked` is what the call was for: the new status of a workflow, or, for a funnel, the ids of the
 * steps and pages that it made (`typeIds`) and the paths that were asked for (`paths`; leave it out when HighLevel makes the path).
 * `stray`: a new address of such a page at another path.
 */
export function comparePublic(before, after, { asked } = {}) {
  if (!after?.rows) {
    const changed = `${before?.status}→${after?.status}`;
    const quiet = before?.status === after?.status || asked === after?.status;
    return { opened: !quiet && after?.status === 'published' ? [changed] : [], closed: !quiet && before?.status === 'published' ? [changed] : [], stray: [] };
  }
  const old = new Map((before?.rows ?? []).map((r) => [r.id, r]));
  const now = new Map(after.rows.map((r) => [r.id, r]));
  const opened = after.rows.filter((r) => !isHidden(r) && (!old.has(r.id) || isHidden(old.get(r.id))));
  const closed = [...old.values()].filter((r) => !isHidden(r) && (!now.has(r.id) || isHidden(now.get(r.id))));
  return { opened, closed, stray: opened.filter((r) => isStray(r, asked)) };
}
const isStray = (row, asked) => Boolean(asked?.paths?.length && asked.typeIds?.includes(row.typeId) && !asked.paths.map(normPath).includes(normPath(row.path)));

/** The one write that sets the status of a workflow. */
export const planStatus = ({ account, id, status, uid }) => ({ method: 'PUT', path: `/workflow/${enc(account)}/change-status`, body: { status, updatedBy: uid, workflowIds: [id] } });

/** The one write that hides these addresses, as the "unpublish" button sends it. Visitors get the page "not found". */
export function planHide(rows, { uid } = {}) {
  if (!rows.length) return null;
  return { method: 'PUT', path: '/funnels/lookup/multiple', body: { lookups: rows.map((r) => ({ lookupId: r.id, target: '', action: null, publishStatus: 'unpublished', type: 'not_found_page', publishStatusUpdatedBy: uid })) } };
}

/**
 * After a write to a workflow: is it as public as before?
 * A draft that came back published goes back to draft, once. A published one that came back as a draft is only told: to publish it again
 * would start its messages, and a person may have stopped it.
 * Returns {publicState, failure, state}: `publicState` for the data of the answer (null when nothing changed), `failure` when the
 * workflow is not as it was, and `state` when the set-back worked (its version is newer than the one that the tool has read).
 */
export async function keepWorkflowState({ gw, account, id, before, after, asked, uid, send, readBack, waits }) {
  const { opened, closed } = comparePublic(before, after, { asked });
  const changed = opened[0] ?? closed[0];
  if (!changed) return { publicState: null, failure: null, state: null };
  if (closed.length) {
    return { publicState: { changed, restored: false }, state: null, failure: fail(CODES.PUBLIC_STATE_CHANGED,
      `The edit is saved, but the workflow is off now: it was published, and a separate read shows "${after.status}". This call did not ask for that.`,
      `Ask the user first: somebody can have stopped it. To turn it on again: ${call('publish_workflow', { locationId: account, workflowId: id, confirm: true })}. Do not send the edit again.`) };
  }
  let state = null;
  let result = { answer: 'unclear', why: 'this sign-in carries no user id, and HighLevel needs one to change the status' };
  if (uid) {
    await send(planStatus({ account, id, status: before.status, uid }));
    result = await readBack({ ...waits(), before: { status: after.status }, saved: (v) => v.status === before.status,
      read: async () => { state = await workflowState(gw, account, id); return { status: state.status }; } });
  }
  if (result.answer === 'saved') {
    return { failure: null, state, publicState: { changed, restored: true,
      note: `HighLevel published this ${before.status} while it saved the edit. It is a ${before.status} again. It was on for a short time, so tell the user.` } };
  }
  return { publicState: { changed, restored: false, answer: result.answer }, state: null, failure: fail(CODES.PUBLIC_STATE_CHANGED,
    `The edit is saved, but HighLevel turned the workflow on: it was a ${before.status}, and now it is published. ${result.answer === 'not-saved' ? 'The write that puts it back did not work' : 'It is not clear if it is back'}: ${result.why}.`,
    `Do this now, because a published workflow can send messages: ${call('unpublish_workflows', { locationId: account, workflowIds: [id], confirm: true })}. Do not send the edit again.`) };
}

const view = ({ id, path, domain }) => ({ id, path, ...(domain ? { domain } : {}) });
const pathsOf = (rows) => rows.map((r) => r.path).join(', ');

/**
 * After a call that made a step or a page: nobody can open it until it is published.
 * `created`: {typeIds: the ids of the new step and pages, pageId: the page to publish later, paths: the paths that were asked for, or null}.
 * `keepAsked`: the asked paths stay live (a split test sends its visitors there), only a stray one is hidden. `leavePublic`: no write.
 * Returns {publicState, failure}. `publicState.note` starts with the state in one short sentence, and then names the one next call.
 */
export async function hideNewPages({ gw, account, funnelId, before, created, uid, hasDomain, leavePublic = false, keepAsked = false, send, readBack, waits }) {
  const at = { locationId: account, funnelId };
  const publish = call('edit_funnel', { ...at, op: 'publish-page', pageId: created.pageId, confirm: true });
  const unpublish = call('edit_funnel', { ...at, op: 'unpublish-page', pageId: created.pageId, confirm: true });
  const lookups = call('get_funnel', { ...at, view: 'lookups' });
  if (!hasDomain) return { failure: null, publicState: { hidden: [], stray: [], note: 'No address: this funnel has no domain, so nobody can open the page. It is public as soon as the funnel gets a domain.' } };

  const known = new Set(before.rows.map((r) => r.id));
  let others = [];
  const newRows = async () => {
    const fresh = (await funnelState(gw, account, funnelId)).rows.filter((r) => !known.has(r.id));
    others = fresh.filter((r) => !created.typeIds.includes(r.typeId));
    return fresh.filter((r) => created.typeIds.includes(r.typeId));
  };
  const asked = { typeIds: created.typeIds, paths: created.paths };
  const mustHide = (rows) => rows.filter((r) => !isHidden(r) && !(keepAsked && !isStray(r, asked)));

  // Each new step and page has one address or more, and they can show late. A short wait only: the write below finds a later one too.
  const first = waits();
  const seen = await readBack({ ...first, delays: first.delays.slice(0, 3), read: newRows, saved: (rows) => rows.length >= created.typeIds.length });
  let rows = seen.value ?? [];
  if (!rows.length) {
    return { publicState: { hidden: [], stray: [], answer: 'unclear' }, failure: fail(CODES.PUBLIC_STATE_CHANGED,
      `The page is made, but no read shows its address (${seen.why}). So it can be public now.`,
      `Do not create it again. Read ${lookups}. Is a row of page ${created.pageId} not "unpublished"? Then hide it: ${unpublish}.`) };
  }
  let open = leavePublic ? [] : mustHide(rows);
  for (const sent = new Set(); open.length;) {      // it ends: each address gets one write
    for (const r of open) sent.add(r.id);
    await send(planHide(open, { uid }));
    const result = await readBack({ ...waits(), before: rows, read: newRows, saved: (list) => list.length > 0 && !mustHide(list).length });
    rows = result.value ?? rows;
    if (result.answer === 'saved') break;
    const left = mustHide(rows);
    open = left.filter((r) => !sent.has(r.id));      // an address that showed only now: one more write, with that one alone
    if (!open.length) {
      return { publicState: { hidden: rows.filter(isHidden).map(view), stray: left.filter((r) => isStray(r, asked)).map(view), public: left.map(view), answer: result.answer }, failure: fail(CODES.PUBLIC_STATE_CHANGED,
        `The page is made, but it is not hidden: ${pathsOf(left)}. ${result.answer === 'not-saved' ? 'The write that hides it did not work' : 'It is not clear if the write that hides it worked'}: ${result.why}.`,
        `Do not create it again. Hide it: ${unpublish}. Then read ${lookups}.`) };
    }
  }
  const live = rows.filter((r) => !isHidden(r));
  const stray = rows.filter((r) => isStray(r, asked));
  const main = rows.filter((r) => !isStray(r, asked));
  const extra = !stray.length ? '' : ` HighLevel made ${pathsOf(stray)} for the same page too${leavePublic ? '.' : '; that is hidden.'}`;
  const note = !live.length ? `Hidden: nobody can open ${pathsOf(main.length ? main : rows)} yet. To publish it: ${publish}.${extra}`
    : `Public: everybody can open ${pathsOf(main.length ? main : live)} now${keepAsked && !leavePublic ? ', because a split test sends its visitors there' : ''}. To hide it: ${unpublish}.${extra}`;
  return { failure: null, publicState: { hidden: rows.filter(isHidden).map(view), stray: stray.map(view), ...(live.length ? { public: live.map(view) } : {}), ...(others.length ? { notOurs: others.map(view) } : {}), note } };
}

/** For a tool that saves the content of a page: is its address hidden? Then new content alone shows nothing to anybody. Null when it is not. */
export function hiddenPageNote({ rows, account, funnelId, pageId, stepId }) {
  const own = rows.filter((r) => r.typeId === pageId || r.typeId === stepId);
  if (!own.length || !own.every(isHidden)) return null;
  return `Hidden: the content is saved, but nobody can open ${pathsOf(own)} yet. To publish the page: ${call('edit_funnel', { locationId: account, funnelId, op: 'publish-page', pageId, confirm: true })}.`;
}
