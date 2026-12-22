// The two writes of a funnel page, each judged by a separate read (read-back.mjs): the draft save and the publish.
import { fromHttp, ok } from './errors.mjs';
import { afterUncertainWrite, holds, leftBehind, readBack, readBackData, readBackFailure, readFailed, sameValue } from './read-back.mjs';

const withFailureData = (failure, data) => ({ ...failure, data: ok(data).data });
const isDraftSaved = 'The draft IS saved; only the publish is missing.';

/**
 * The read-back of a FULL page build. A full build gives its sections the same ids each time, so the ids prove nothing:
 * the content decides, and what the build takes away must be gone.
 * read()    the stored page (a gateway answer).   before: the stored page from before the write, {} for a new page.
 */
export function pageReadBack({ read, pageData, before }) {
  let wrong = [];
  const judge = (stored) => {
    const seen = Object.keys(pageData).filter((k) => pageData[k] !== undefined && k in stored);
    wrong = seen.filter((k) => !holds(pageData[k], stored[k]) || leftBehind(pageData[k], before[k], stored[k]).length);
    // A field that the read does not show can only be proven by a page that changed.
    return seen.includes('sections') && !wrong.length && !sameValue(stored, before);
  };
  return {
    before,
    read: async () => { const r = await read(); if (!r.ok && r.status !== 404) throw readFailed(r); return (r.ok && r.json) || {}; },
    saved: judge,
    seen: () => (wrong.length ? `Not as sent: ${wrong.join(', ')}.` : ''),
  };
}

/**
 * Publish ONE stored version of a page and read it back: { failure } or { published, rows, landed }.
 * The draft is saved before this call, and every answer that is not "published" says so.
 * send(write) is safeGatewayCall; rows: the version list from before the write.
 */
export async function publishPageVersion({ gw, args, versionId, rows, waits, send }) {
  const list = `/funnels/builder/get-versions?pageId=${encodeURIComponent(args.pageId)}`;
  const next = { tool: 'get_funnel', args: { locationId: args.locationId, funnelId: args.funnelId, view: 'versions', pageId: args.pageId } };
  let latest = rows;
  const typeOf = (all) => { const mine = all.filter((v) => v.version_id === versionId).map((v) => v.pageType); return mine.includes('live') ? 'live' : mine[0] ?? null; };
  const options = { before: typeOf(rows), saved: (type) => type === 'live', read: async () => {
    const r = await gw.call('GET', list);
    if (!r.ok || !Array.isArray(r.json)) throw readFailed(r);
    latest = r.json;
    return typeOf(latest);
  } };
  const text = { what: `the publish of version ${versionId}`, next,
    again: `Do not send the page again. Publish version ${versionId} in the builder, or with raw_request POST /funnels/builder/publish-version {pageId, versionId, userId}.` };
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
  return { published, rows: latest, landed };
}
