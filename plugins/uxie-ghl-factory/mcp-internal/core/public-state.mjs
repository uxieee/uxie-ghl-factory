// What people can open or start, before a write and after it.
//
// HighLevel can turn a draft workflow on while it saves an edit (bl-1242), and it makes the address of a new funnel page live at once,
// sometimes with a second address that nobody asked for (bl-753, bl-1240, bl-1095, bl-1535). A tool that only reads back what it wrote
// does not see that. So: compare the public state before and after, put a workflow back, and hide a new page until somebody publishes it.
//
// The rule for both: WHEN IT IS NOT CERTAIN THAT THE CHANGE IS OURS, TELL AND DO NOT TOUCH. A person can work in the same account in the
// same second, also with the same login. So a set-back needs proof that a save of this call did it, and a page is hidden only when its id
// was sent or answered in this call, or when it is the one new copy with the address that HighLevel gives to a copy.
//
// The guard (core/public-guard.mjs) passes `readBack` and `waits` (core/read-back.mjs), and `send`, which sends one request and says nothing about it: a separate
// read decides. Every write goes out once. Nothing here deletes a row, and no row that existed before the call is touched.
import { BOT_FLOW_RULE, isOn, seenTriggers, triggerRows, triggersOff } from '../../skills/create-ghl-workflow/engine/bot-flow.mjs';
import { fail, CODES } from './errors.mjs';
import { isCloneOf, isCopyPath, normPath, readLookups } from './funnel-ops.mjs';

const enc = encodeURIComponent;
const refused = (response) => new Error(`HTTP ${response?.status ?? 'without a status'}`);
const call = (tool, args) => `${tool} ${JSON.stringify(args)}`;

/** In a lookup row only `unpublished` is hidden. A row that nobody has published yet has null, and it is live. */
export const isHidden = (row) => row?.publishStatus === 'unpublished';

/** Every address row of a funnel, or null when nobody could read them. A failed read is never an empty list. */
export async function addressRows(gw, account, funnelId) {
  try { const { res, rows } = await readLookups(gw, account, funnelId); return res?.ok && [res.json, res.json?.data].some(Array.isArray) ? rows : null; } catch { return null; }
}
/** The same after a change of the domain: rows that still name another domain, or no rows at all, are from before the change. */
export async function addressRowsOf(gw, account, funnelId, { domain, readBack, waits }) {
  const isNew = (rows) => rows.length > 0 && rows.every((r) => !r.domain || r.domain === domain);
  const result = await readBack({ ...waits(), saved: isNew, read: async () => { const rows = await addressRows(gw, account, funnelId); if (!rows) throw new Error('the addresses could not be read'); return rows; } });
  return result.answer === 'saved' ? result.value : null;
}
/** For the preview of a change of the domain. off: the domain goes away. unread: the list gave no answer. gone: the funnel has a domain and steps, and no address. */
export const hiddenToday = (hidden, { off, unread, gone } = {}) => (hidden?.length ? [`Hidden today: ${pathsOf(hidden)}. ${off ? 'Without a domain no page has a public address. When you connect a domain again, they can be open: it was so once, after a domain was deleted and connected again.'
  : 'They can be open after the change: when a domain was deleted and connected again, every address was new and open (seen once). Another change of the domain was not tried.'}`]
  : unread ? ['The addresses could not be read, so nobody knows which pages are hidden today. Read them before you connect a domain again: get_funnel view "lookups".']
  : gone ? ['HighLevel lists no address of this funnel, so nobody knows which pages were hidden. After the change the answer names the open ones.'] : []);
/** The addresses that a new domain opened (bl-759, seen once, 2026-11-04: the domain was deleted and connected again by hand, 31 of 31 open). `rows`: after the change, null when not read.
 *  `hidden`: the rows that were hidden before, or null when there was no domain or no address. */
export function openedByDomain(rows, hidden) {
  if (hidden && !hidden.length) return [];
  if (!rows) return [`It is not known ${hidden ? `if the pages that you had hidden (${pathsOf(hidden)}) are` : 'which pages are'} open now: no read shows the new addresses. Look with get_funnel view "lookups".`];
  const open = rows.filter((r) => !isHidden(r) && r.deleted !== true && (hidden ? hidden.some((h) => h.typeId === r.typeId) : ['step', 'page'].includes(r.type)));
  if (!open.length) return [];
  const one = open.length === 1, paths = pathsOf(open), hide = `Hide ${one ? 'it' : 'them'} with edit_funnel op unpublish-page.`;
  return [hidden ? `${one ? '1 address that you had hidden is' : `${open.length} addresses that you had hidden are`} open now: ${paths}. ${hide}`
    : `${one ? '1 address is' : `${open.length} addresses are`} open now: ${paths}. When a domain was deleted and connected again, every page was open, also the hidden ones (seen once). ${hide}`];
}

/** The status of a workflow, with the version that belongs to it and who saved that. Null for a document without a status. */
export const stateIn = (doc) => (typeof doc?.status === 'string' ? { status: doc.status, version: doc.version ?? null, updatedAt: doc.dateUpdated ?? null, updatedBy: doc.updatedBy || null } : null);

/** The workflow as it is stored. Throws when HighLevel refused the read, and for an answer without a status. */
export async function readWorkflow(gw, account, id) {
  const r = await gw.call('GET', `/workflow/${enc(account)}/${enc(id)}?includeScheduledPauseInfo=true`);
  if (!r?.ok) throw refused(r);
  if (!stateIn(r.json)) throw new Error('the answer holds no status');
  return r.json;
}

/** The triggers of a workflow. Throws when HighLevel refused the read, and for an answer that is no list. */
export async function readTriggers(gw, account, id) {
  const r = await gw.call('GET', `/workflow/${enc(account)}/trigger?${new URLSearchParams({ workflowId: id })}`);
  if (!r?.ok) throw refused(r);
  const rows = triggerRows(r.json);
  if (!rows) throw new Error('the answer holds no list of triggers');
  return rows;
}

/** Who saved this version, in words. A person has an id of 20 letters and digits. A part of HighLevel writes its name: "system", "snapshot",
 *  "clone_workflow", "copy_workflows" and "workflow-scheduled-pause" were seen. */
export const savedBy = (by, uid) => (!by ? 'nobody' : by === uid ? 'this sign-in' : /^[A-Za-z0-9]{20}$/.test(by) ? `another sign-in (${by})` : `HighLevel ("${by}")`);

/** Every address of a funnel or website. Throws when HighLevel refused the read. */
export async function funnelState(gw, account, funnelId) {
  const { res, rows } = await readLookups(gw, account, funnelId);
  if (!res?.ok) throw refused(res);
  return { rows: rowsIn(rows) };
}
/** The addresses in a list as HighLevel answers it. */
export const rowsIn = (json) => (Array.isArray(json) ? json : json?.data ?? []).map((r) => ({ id: r._id, path: r.path, domain: r.domain ?? null, typeId: r.typeId, type: r.type, publishStatus: r.publishStatus ?? null }));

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
 * `doubt`: why it is not certain that this call published it, or null. With a doubt it is only told too.
 * `saved`: false when the edit failed, or when no read proves it: then nothing is said about it.
 * Returns {publicState, failure, state}: `publicState` for the data of the answer (null when nothing changed), `failure` when the
 * workflow is not as it was, and `state` when the set-back worked (its version is newer than the one that the tool has read).
 */
export async function keepWorkflowState({ gw, account, id, before, after, asked, uid, doubt = null, saved = true, send, readBack, waits }) {
  const known = typeof before?.status === 'string' && typeof after?.status === 'string';
  const { opened, closed } = known ? comparePublic(before, after, { asked }) : { opened: [], closed: [] };
  const changed = opened[0] ?? closed[0];
  const edit = (rest) => (saved ? `The edit is saved, but ${rest}` : `${rest[0].toUpperCase()}${rest.slice(1)}`);
  const again = saved ? ' Do not send the edit again.' : '';
  if (!changed) return { publicState: null, failure: null, state: null };
  const by = savedBy(after.updatedBy, uid);
  if (opened.length && doubt) {
    return { publicState: { changed, savedBy: by, restored: false }, state: null, failure: fail(CODES.PUBLIC_STATE_CHANGED,
      edit(`the workflow is published now: it was a ${before.status}. It is not certain that this call did it (${doubt}), so it was not put back.`),
      `Ask the user first: somebody can have published it. To turn it off: ${call('unpublish_workflows', { locationId: account, workflowIds: [id], confirm: true })}.${again}`) };
  }
  if (closed.length) {
    return { publicState: { changed, savedBy: by, restored: false }, state: null, failure: fail(CODES.PUBLIC_STATE_CHANGED,
      edit(`the workflow is off now: it was published, and a separate read shows "${after.status}". This call did not ask for that.`),
      `Ask the user first: somebody can have stopped it. To turn it on again: ${call('publish_workflow', { locationId: account, workflowId: id, confirm: true })}.${again}`) };
  }
  let state = null;
  let result = { answer: 'unclear', why: 'this sign-in carries no user id, and HighLevel needs one to change the status' };
  if (uid) {
    await send(planStatus({ account, id, status: before.status, uid }));
    result = await readBack({ ...waits(), before: { status: after.status }, saved: (v) => v.status === before.status,
      read: async () => { state = stateIn(await readWorkflow(gw, account, id)); return { status: state.status }; } });
  }
  if (result.answer === 'saved') {
    return { failure: null, state, publicState: { changed, savedBy: by, restored: true,
      note: `HighLevel published this ${before.status} while it saved the edit. It is a ${before.status} again. It was on for a short time, so tell the user.` } };
  }
  return { publicState: { changed, savedBy: by, restored: false, answer: result.answer }, state: null, failure: fail(CODES.PUBLIC_STATE_CHANGED,
    `${edit('HighLevel turned the workflow on')}: it was a ${before.status}, and now it is published. ${result.answer === 'not-saved' ? 'The write that puts it back did not work' : 'It is not clear if it is back'}: ${result.why}.`,
    `Do this now, because a published workflow can send messages: ${call('unpublish_workflows', { locationId: account, workflowIds: [id], confirm: true })}.${again}`) };
}

/**
 * After a save of the flow of a chat bot that is published now. HighLevel publishes such a flow with every save and has no draft for it
 * (bot-flow.mjs), so nothing is put back, whoever did it. What counts: which trigger is on that was off before, and did this call ask for it?
 * `triggers`, `old`: as the reads after the last write and before the first one show them, or null. `asked`: the ids of the triggers that this
 * call itself switched on. `about(wasOpen)`: reads what the bot does now and says it (core/bots-of-flow.mjs); asked only when there is something to tell.
 */
export async function tellBotFlow({ account, id, before, after, triggers, old, asked = [], about: sayIt, uid, saved = true }) {
  const wasDraft = before.status !== 'published', { on, say } = seenTriggers(triggers), was = (t) => old?.find((x) => (x.id ?? x._id) === (t.id ?? t._id));
  const news = (triggers ?? []).filter((t) => isOn(t) && (wasDraft || (!asked.includes(t.id ?? t._id) && !isOn(was(t))))), unknown = on === null || (!wasDraft && !old && news.length > 0);
  if (!wasDraft && !unknown && !news.length) return { publicState: null };
  const about = await sayIt(!wasDraft && (!old || old.some(isOn)));
  const names = news.map((t) => `"${t.name ?? t.type}" (${t.id ?? t._id})`).join(', '), many = news.length > 1;
  const is = wasDraft ? `this is the flow of a chat bot, and it is published now: it was a ${before.status}. ${say}.` : `this is the flow of a chat bot, and ${many ? 'triggers of it are' : 'a trigger of it is'} on now: ${names}. Before this call ${many ? 'they were' : 'it was'} off, or not there, and this call did not ask for it.`;
  const starts = `${is[0].toUpperCase()}${is.slice(1)}`, look = `Look: ${call('export_workflow', { locationId: account, workflowId: id })}.`;
  const publicState = { changed: wasDraft ? `${before.status}→${after.status}` : unknown ? 'not known' : 'trigger off→on', savedBy: savedBy(after.updatedBy, uid), restored: false, triggersOn: on };
  if (unknown) return { publicState: { ...publicState, answer: 'unclear' }, failure: null, say: `${wasDraft ? starts : `This is the flow of a chat bot, and it is not known if a trigger of it came on with this save.`} ${look} ${about}` };
  if (news.length) return { publicState, say: '', failure: fail(CODES.PUBLIC_STATE_CHANGED, saved ? `The edit is saved, but ${is}` : starts, `Do this now, it switches off what came on: ${triggersOff({ account, workflowId: id, triggers: news })}. ${about}${saved ? ' Do not send the edit again.' : ''}`) };
  return { publicState: { ...publicState, note: `${starts} ${BOT_FLOW_RULE} ${about}` }, failure: null, say: '' };
}

/** After a write to a workflow, when no read shows its status: what is not known, how to see it, and the call that sets it back. `bot`: for the
 *  flow of a chat bot, what is to say about its bot. */
export function unknownState({ account, id, before, why, bot = '' }) {
  const was = before.status === 'published' ? 'published' : `a ${before.status}`;
  if (bot) return { publicState: { answer: 'unclear', before: before.status }, say: `It is not known if the flow is still ${was} (${why}). HighLevel publishes the flow of a chat bot when it saves it. Look: ${call('export_workflow', { locationId: account, workflowId: id })}. ${bot}` };
  const back = before.status === 'published' ? `Is it off? Ask the user, then: ${call('publish_workflow', { locationId: account, workflowId: id, confirm: true })}.`
    : `Is it published? HighLevel can do that while it saves. Then: ${call('unpublish_workflows', { locationId: account, workflowIds: [id], confirm: true })}.`;
  return { publicState: { answer: 'unclear', before: before.status }, say: `It is not known if the workflow is still ${was} (${why}). Read ${call('export_workflow', { locationId: account, workflowId: id })}. ${back}` };
}

const view = ({ id, path, domain }) => ({ id, path, ...(domain ? { domain } : {}) });
const MOST_NAMED = 5;
const named = (list) => `${list.slice(0, MOST_NAMED).join(', ')}${list.length > MOST_NAMED ? ` and ${list.length - MOST_NAMED} more` : ''}`;
const pathsOf = (rows) => named(rows.map((r) => r.path));
const picture = (rows) => JSON.stringify([...rows].sort((a, b) => String(a.id).localeCompare(String(b.id))));

/** The ops of edit_funnel whose page comes with a step of its own. */
const OWN_STEP = new Set(['create-step', 'clone-step', 'add-product-page', 'add-store']);
/** A custom product page was only seen in a store without a domain, where it has no address. In a store with one it is not known. */
const ADDRESS_NOT_PROVEN = new Set(['add-product-page']);

/**
 * After a call that made a step or a page: nobody can open it until it is published.
 * `rows`: the addresses that the tool itself has read after its last write, or null. That read counts as the first one here.
 * `find(rows)`: what the call made, from newPageOf and these new addresses, or null when that is not known (yet). It is asked again until
 *  it knows every page, because HighLevel can show a new step without its page. Only a page that is known to be of this call is hidden,
 *  and an address whose owner is not known is told, never called "hidden".
 * `made`: the tool has proven that the page is there. False after a failure: then the page can be there or not.
 * `leavePublic`: no write. HighLevel can show an address late, so the END counts only when two reads in a row are equal. One read is enough
 *  to start hiding: the two reads after that write look for late addresses too.
 * Returns {publicState, failure, say}. `publicState.note` starts with the state in one short sentence, and then names the one next call.
 * `say`: what is not known, for the answer about the other failure.
 */
export async function hideNewPages({ gw, account, funnelId, before, op, rows: listed = null, find, made = true, uid, hasDomain, leavePublic = false, send, readBack, waits }) {
  const at = { locationId: account, funnelId };
  const lookups = call('get_funnel', { ...at, view: 'lookups' });
  let created = null;
  const complete = () => Boolean(created && created.pageIds.length >= (created.expects ?? 1));
  /** The call for the first page, and the ids of the others. */
  const forPages = (name, more) => {
    const [first = '<the typeId of its row with type "page">', ...rest] = created?.pageIds ?? [];
    return `${call('edit_funnel', { ...at, op: name, pageId: first, ...more, confirm: true })}${rest.length ? `, and the same for page ${rest.join(', ')}` : ''}`;
  };
  const publish = () => forPages('publish-page');
  // unpublish-page hides the step and every page on it, and HighLevel refuses it while a split test runs. Right for a new step only.
  const away = () => (OWN_STEP.has(op) ? `To hide it: ${forPages('unpublish-page')}.` : `To take it away: ${forPages('archive-page', { expectName: '<the name of the page>' })}.`);
  const takeAway = () => (OWN_STEP.has(op) ? away() : `${away()} Do not use unpublish-page: it would hide the whole step.`);
  if (!hasDomain) return { failure: null, publicState: { hidden: [], stray: [], note: 'No address: this funnel has no domain, so nobody can open the page. It is public as soon as the funnel gets a domain.' } };

  const known = new Set(before.rows.map((r) => r.id));
  let others = [];
  const newRows = async (all) => {
    const fresh = all.filter((r) => !known.has(r.id));
    if (!complete()) created = await find(fresh, { again: reads > 0 }) ?? created;
    const mine = new Set(created?.typeIds);
    others = fresh.filter((r) => !mine.has(r.typeId));
    return fresh.filter((r) => mine.has(r.typeId));
  };
  const stray = (r) => isStray(r, created);
  const mustHide = (rows) => rows.filter((r) => !isHidden(r) && !(created?.keepAsked && !stray(r)));
  const seen = new Map();      // every address of the page that a read showed, and the read that showed it first
  let reads = 0;
  const look = async (all) => {
    const rows = await newRows(all);
    reads += 1;
    for (const r of rows) if (!seen.has(r.id)) seen.set(r.id, reads);
    return rows;
  };
  /** Reads until `enough(rows, same)`, where `same` says that the read before was equal. The answer is about the last read that worked. */
  const settle = async (enough, { old, from = null, delays }) => {
    let last = from && picture(from);
    return readBack({ delays, sleep: waits().sleep, ...(old ? { before: old } : {}), read: async () => look((await funnelState(gw, account, funnelId)).rows),
      saved: (rows) => { const same = last === picture(rows); last = picture(rows); return rows.length > 0 && complete() && enough(rows, same); } });
  };

  const toHide = (rows) => !leavePublic && mustHide(rows).length > 0;
  const own = listed ? await look(listed) : [];
  // At most three reads, so that the rest of the waiting time is there for the reads after the write. The read of the tool was the first.
  const first = own.length && complete() && toHide(own) ? { value: own } : await settle((rows, same) => same || toHide(rows), { from: own.length ? own : null, delays: waits().delays.slice(own.length ? 1 : 0, 3) });
  let rows = first.value ?? own;
  const openOthers = () => others.filter((r) => !isHidden(r));
  if (!rows.length) {
    const open = openOthers();
    const publicState = { hidden: [], stray: [], answer: 'unclear', ...(open.length ? { public: open.map(view) } : {}) };
    const which = open.length ? ` New and open: ${pathsOf(open)}. It is not known which of them this call made, so nothing was hidden.` : '';
    if (!made) return { failure: null, publicState, say: `The new page can be public already.${which} Read ${lookups}. Is a new row not "unpublished"? ${takeAway()}` };
    if (ADDRESS_NOT_PROVEN.has(op) && !open.length) {
      return { failure: null, publicState: { ...publicState, note: `Not known: the page is made, and no read shows an address of it. Before you say that nobody can open it, read ${lookups}. Is a new row not "unpublished"? ${takeAway()}` } };
    }
    return { publicState, failure: fail(CODES.PUBLIC_STATE_CHANGED, `The page is made, but no read shows its address (${first.why}). So it can be public now.${which}`,
      `Do not create it again. Read ${lookups}. Is a row of page ${created?.pageIds[0] ?? 'of this call'} not "unpublished"? ${takeAway()}`) };
  }
  let open = toHide(rows) ? mustHide(rows) : [];
  for (const sent = new Set(); open.length;) {      // it ends: each address gets one write
    for (const r of open) sent.add(r.id);
    await send(planHide(open, { uid }));
    const result = await settle((list, same) => same && !mustHide(list).length, { old: rows, delays: waits().delays });
    const now = result.value?.length ? result.value : null;
    const left = mustHide(now ?? rows);
    rows = now ?? rows;
    if (!left.length) break;
    open = left.filter((r) => !sent.has(r.id));      // an address that showed only now: one more write, with that one alone
    if (!open.length) {
      return { publicState: { hidden: rows.filter(isHidden).map(view), stray: left.filter(stray).map(view), public: left.map(view), answer: result.answer }, failure: fail(CODES.PUBLIC_STATE_CHANGED,
        now ? `The page is made, but it is not hidden: ${pathsOf(left)}. ${result.answer === 'not-saved' ? 'The write that hides it did not work' : 'It is not clear if the write that hides it worked'}: ${result.why}.`
          : `The page is made, and it can be public: ${pathsOf(left)}. After the write that hides it, no read shows an address (${result.why}).`,
        `Do not create it again. ${now ? '' : `Read ${lookups}. Is a row of page ${created.pageIds[0]} not "unpublished"? `}${takeAway()}${now ? ` Then read ${lookups}.` : ''}`) };
    }
  }
  if (!complete() && !leavePublic) {
    const more = openOthers();
    return { publicState: { hidden: rows.filter(isHidden).map(view), stray: [], answer: 'unclear', ...(more.length ? { public: more.map(view) } : {}) }, failure: fail(CODES.PUBLIC_STATE_CHANGED,
      `The step is made and ${pathsOf(rows.filter(isHidden))} is hidden, but HighLevel does not show its page yet, so the page can be public${more.length ? ` at ${pathsOf(more)}` : ' at an address that no read shows'}.`,
      `Do not create it again. Read ${lookups}. Is a new row not "unpublished"? ${takeAway()}`) };
  }
  const live = rows.filter((r) => !isHidden(r));
  const strays = rows.filter(stray);
  const main = rows.filter((r) => !stray(r));
  const second = main.length ? strays : [];      // when no address is the asked one, the note names them all already
  const firstRead = Math.min(...seen.values());
  const late = rows.filter((r) => seen.get(r.id) > firstRead);
  const foreign = openOthers();
  const extra = (!second.length ? '' : ` HighLevel made ${pathsOf(second)} for the same page too${leavePublic ? '.' : '; that is hidden.'}`)
    + (late.length ? ` ${pathsOf(late)} showed only in a later read, so look at ${lookups} once more before you tell the user that it is done.` : '')
    + (foreign.length ? ` ${pathsOf(foreign)} ${foreign.length > 1 ? 'are' : 'is'} new and open too, and this call did not make ${foreign.length > 1 ? 'them' : 'it'} as far as it knows: look at ${lookups}.` : '');
  // A copy for a split test that has no path yet cannot be published: its step or its path is still missing.
  const next = created.keepAsked ? '' : ` To publish it: ${publish()}.`;
  const note = !live.length ? `Hidden: nobody can open ${pathsOf(main.length ? main : rows)} yet.${next}${second.length ? ` It opens ${pathsOf(second)} too.` : ''}${extra}`
    : `Public: everybody can open ${pathsOf(main.length ? main : live)} now${created.keepAsked && !leavePublic ? ', because a split test sends its visitors there' : ''}. ${away()}${extra}`;
  return { failure: null, publicState: { hidden: rows.filter(isHidden).map(view), stray: strays.map(view), ...(live.length ? { public: live.map(view) } : {}), ...(late.length ? { late: late.map(view) } : {}), ...(others.length ? { notOurs: others.map(view) } : {}), note } };
}

/**
 * What an op of edit_funnel made, or null: the op makes no page, or it is not known which page it is. `old` and `now`: the funnel before
 * and after the write. `writes`: [{body, json}], what was sent and answered. `rows`: the new addresses. An id in the request or in the
 * answer decides. Without one it is the one new step with the name and the address of a clone of `source`, the step that was copied, or
 * the one new page of its step with the address of a copy of it. `pageIds` is empty for a step that HighLevel shows without its page.
 * A split test sends visitors to the path of the variation, so that one stays (`keepAsked`).
 */
export function newPageOf({ op, action, stepId, pageId, variationPath }, { old, now, writes = [], rows = [], source }) {
  const stepIn = (funnel) => (funnel?.steps ?? []).find((s) => s.id === stepId);
  const newSteps = (now?.steps ?? []).filter((s) => !(old?.steps ?? []).some((o) => o.id === s.id));
  const newPages = (stepIn(now)?.pages ?? []).filter((p) => !(stepIn(old)?.pages ?? []).includes(p));
  const { body, json } = writes[0] ?? {};
  const steps = (list, more) => (list.length ? { typeIds: list.flatMap((s) => [s.id, ...(s.pages ?? [])]), pageIds: list.flatMap((s) => s.pages ?? []), paths: list.map((s) => s.url), ...more } : null);
  const page = (id, more) => (id ? { typeIds: [id], pageIds: [id], paths: null, ...more } : null);
  const only = (list) => (list.length === 1 ? list : []);
  switch (op) {
    case 'create-step': case 'add-product-page': return body?.step?.id ? steps([newSteps.find((s) => s.id === body.step.id) ?? body.step]) : null;
    case 'clone-step': { const told = newSteps.filter((s) => json?.data?.stepIds?.includes(s.id)); return steps(only(told.length ? told : newSteps.filter((s) => isCloneOf(s, source)))); }
    case 'add-store': return steps(json?.createdPages?.map((p) => ({ id: p.stepId, pages: [p.pageId] })) ?? newSteps.filter((s) => s.type === 'store'), { paths: null, expects: 5 });
    case 'restore-page': return page(pageId);
    case 'import-page': return page(only(newPages.filter((p) => rows.some((r) => r.typeId === p && isCopyPath(r.path, source?.url, '-page'))))[0]);
    // The id of the copy, or without an answer the page that this call then put on the step.
    case 'split-test': return action === 'add-variation' ? page(json?.pageId ?? writes.find((w) => w.body?.pages)?.body.pages[1], { paths: [variationPath], keepAsked: true }) : null;
    default: return null;
  }
}

/** One sentence for the preview of such an op; null for every other one, so it also says which ops make a page. */
export function newPageNote({ op, action, leavePublic }) {
  if (op === 'split-test') return action === 'add-variation' ? 'The path of the variation will be public at once, because a split test sends its visitors there. Another path that HighLevel makes for it will be hidden.' : null;
  if (!OWN_STEP.has(op) && op !== 'restore-page' && op !== 'import-page') return null;
  return leavePublic ? 'The page will be public at once.' : 'The page will be hidden: nobody can open it until you publish it (op publish-page). leavePublic:true leaves it public at once.';
}

/** Before a split test starts: is the variation hidden? Then half of the visitors would get "not found". `rows` as HighLevel lists them. */
export function hiddenVariation({ rows, account, funnelId, pages }) {
  const own = rows.filter((r) => r.typeId === pages[1]);
  if (!own.length || !own.every(isHidden)) return null;
  return `the variation (page ${pages[1]}) is hidden, so the visitors that the split test sends there would get "not found". Publish it first: ${call('edit_funnel', { locationId: account, funnelId, op: 'publish-page', pageId: pages[1], confirm: true })}. Then start the split test again.`;
}

/** For a tool that saves the content of a page: is its address hidden? Then new content alone shows nothing to anybody. Null when it is not. */
export function hiddenPageNote({ rows, account, funnelId, pageId, stepId }) {
  const own = rows.filter((r) => r.typeId === pageId || r.typeId === stepId);
  if (!own.length || !own.every(isHidden)) return null;
  return `Hidden: nobody can open ${pathsOf(own)} yet. To open the page: ${call('edit_funnel', { locationId: account, funnelId, op: 'publish-page', pageId, confirm: true })}.`;
}
