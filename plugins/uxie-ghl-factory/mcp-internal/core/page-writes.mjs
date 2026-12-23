// The two writes of a funnel page, each judged by a separate read (read-back.mjs): the draft save and the publish.
import { CODES, fail, fromHttp, ok } from './errors.mjs';
import { afterUncertainWrite, holds, leftBehind, readBack, readBackData, readBackFailure, readCall, readFailed, sameValue } from './read-back.mjs';

export const withFailureData = (failure, data) => ({ ...failure, data: ok(data).data });
const isDraftSaved = 'The draft IS saved; only the publish is missing.';

const versionsPath = (args) => `/funnels/builder/get-versions?pageId=${encodeURIComponent(args.pageId)}`;
const versionsRead = (args) => ({ tool: 'get_funnel', args: { locationId: args.locationId, funnelId: args.funnelId, view: 'versions', pageId: args.pageId } });
const byHand = (version) => `Do not send the page again. Publish ${version} in the builder, or with raw_request POST /funnels/builder/publish-version {pageId, versionId, userId}.`;

/** The ids of the sections in `pageData` that `stored` does not hold. */
export const missingSections = (pageData, stored) => { const ids = new Set((stored?.sections ?? []).map((s) => s.id)); return pageData.sections.map((s) => s.id).filter((id) => !ids.has(id)); };

/** The version ids of a page from before a save, or null when they could not be read. */
export async function versionsBefore({ gw, args }) {
  try { const r = await gw.call('GET', versionsPath(args)); return r.ok && Array.isArray(r.json) ? new Set(r.json.map((v) => v.version_id)) : null; } catch { return null; }
}

/**
 * The version that THIS save made: { versionId, rows } or { failure }. The version list can be one read old, and then its newest
 * row is the version from before; to publish that one puts the old page in public and looks like success.
 * saved: the answer to the save. It names the file of the page (pageDataUrl), and the version row names the same file
 * (page_download_path): proven live on 2026-12-23 (t11b). So a new row with another file is the save of somebody else.
 * earlier: versionsBefore(), for a save whose answer was lost, or a list without files: then the one row that was not there
 * before is the version, when it does not name another user as its author.
 */
export async function builtVersion({ gw, args, saved, earlier, waits }) {
  const file = saved?.pageDataUrl;
  let rows = [];
  const isOurs = (v) => !v.updated_by || !gw.uid || v.updated_by === gw.uid;
  const mine = () => (file && rows.some((v) => v.page_download_path) ? rows.filter((v) => v.page_download_path === file) : earlier ? rows.filter((v) => !earlier.has(v.version_id) && isOurs(v)) : []);
  const result = await readBack({ ...waits(), saved: () => mine().length === 1 && Boolean(mine()[0].version_id), read: async () => {
    const r = await gw.call('GET', versionsPath(args));
    if (!r.ok || !Array.isArray(r.json)) throw readFailed(r);
    rows = r.json;
  } });
  if (result.answer === 'saved') return { versionId: mine()[0].version_id, rows };
  const next = versionsRead(args);
  const why = result.error ? `the versions could not be read (${result.error.message})` : mine().length > 1 ? 'the version list shows more than one new version, so another person saved the page too' : 'the version list does not show the version of this save yet';
  return { rows, failure: { ...fail(CODES.VERIFY_UNCLEAR, `The draft IS saved, but nothing was published: ${why}.`, `Read first: ${readCall(next)}. ${byHand('the version of this save')}`), data: ok({ answer: 'unclear', nextRead: next }).data } };
}

/**
 * The read-back of a FULL page build. A full build gives its sections the same ids each time, so the ids prove nothing:
 * the content decides, and what the build takes away must be gone.
 * read()    the stored page (a gateway answer).   before: the stored page from before the write, {} for a new page.
 * accepted  HighLevel said yes to the write. Then a page that is as sent already is enough, and so is a page that changed and
 *           holds all sections: HighLevel can store a value in another form. The OLD page is never enough.
 */
export function pageReadBack({ read, pageData, before, accepted = false }) {
  let wrong = [];
  const judge = (stored) => {
    const seen = Object.keys(pageData).filter((k) => pageData[k] !== undefined && k in stored);
    wrong = seen.filter((k) => !holds(pageData[k], stored[k]) || leftBehind(pageData[k], before[k], stored[k]).length);
    const asSent = seen.includes('sections') && !wrong.length;
    const moved = !sameValue(stored, before);
    // A field that the read does not show can only be proven by a page that changed.
    return accepted ? asSent || (moved && missingSections(pageData, stored).length === 0) : asSent && moved;
  };
  return {
    before,
    read: async () => { const r = await read(); if (!r.ok && r.status !== 404) throw readFailed(r); return (r.ok && r.json) || {}; },
    saved: judge,
    seen: () => (wrong.length ? `Not as sent: ${wrong.join(', ')}.` : ''),
  };
}

/**
 * Publish ONE stored version of a page and read it back: { failure } or { published, rows, landed, response }.
 * The draft is saved before this call, and every answer that is not "published" says so.
 * send(write) is safeGatewayCall; rows: the version list from before the write.
 */
export async function publishPageVersion({ gw, args, versionId, rows, waits, send }) {
  const next = versionsRead(args);
  let latest = rows;
  const typeOf = (all) => { const mine = all.filter((v) => v.version_id === versionId).map((v) => v.pageType); return mine.includes('live') ? 'live' : mine[0] ?? null; };
  const options = { before: typeOf(rows), saved: (type) => type === 'live', read: async () => {
    const r = await gw.call('GET', versionsPath(args));
    if (!r.ok || !Array.isArray(r.json)) throw readFailed(r);
    latest = r.json;
    return typeOf(latest);
  } };
  const text = { what: `the publish of version ${versionId}`, next,
    again: byHand(`version ${versionId}`) };
  const write = await send(() => gw.call('POST', '/funnels/builder/publish-version', { pageId: args.pageId, versionId, userId: gw.uid }));
  let landed = null;
  let result;
  if (write.threw || !write.value.ok) {
    result = await afterUncertainWrite({ write, readBack: { ...options, ...waits() } });
    if (result.answer === null) {
      const refused = write.threw ? write.failure : fromHttp(write.value.status, write.value.json);
      return { failure: { ...refused, detail: `The publish was refused: ${refused.detail} ${isDraftSaved}` } };
    }
    if (result.answer === 'saved') landed = { writeAnswer: result.writeAnswer, writeNote: result.writeNote };
  } else result = await readBack({ ...options, ...waits() });
  // A published version is stamped `live`, NOT `published`.
  const published = { versionId, status: write.value?.status ?? 'no answer', pageType: typeOf(latest), verified: result.answer === 'saved' };
  if (!published.verified) {
    return { failure: withFailureData(readBackFailure(result, { ...text, seen: `That version did not read back as live. ${isDraftSaved}` }), { published, ...readBackData(result, next) }) };
  }
  return { published, rows: latest, landed, response: write.value?.json };
}
