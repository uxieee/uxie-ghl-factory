// Page SEO lives on the page RECORD's `meta` (GET /funnels/page/{pageId}).
//
// Measured 2026-09-28 (knowledge sniffs/funnels-wave10-e-plan-2026-09-28 live-route.funnel-page-meta.json):
// POST /funnels/funnel/funnel-page/{pageId} {name, url, meta} writes it, and the new meta reads back on a
// separate GET. It is the route the UI's "Edit page details" uses for {name, url}. (The builder's SEO
// panel writes the same document Firestore-direct; this module does not.) The autosave body's `meta`
// lands on the DRAFT VERSION only — the public page renders the SERVED version's meta — so a record
// write is not a changed page until a version carrying the meta is published.
//
// The route also writes name and url. So the body carries the values from the fresh record read the
// target check just did, and the read-back verifies they are still those values: a mismatch means the
// page was renamed or moved between the read and the write, and is reported, never papered over.
import { CODES, fail, fromHttp } from './errors.mjs';
import { SEO_KEYS, seoDiff, seoMeta } from './page-edit.mjs';
import { withFailureData } from './page-writes.mjs';
import { afterUncertainWrite, readBack, readBackData, readBackFailure, readFailed } from './read-back.mjs';

const LINK_FORM = '[{name: "canonical", content: "<address>"}]';
/** The canonical links as HighLevel reads them: {name, content}. A link as {rel, href} was stored, and then nothing read it (bl-1097). */
function canonicalLinks(links) {
  return links.map((link) => {
    const { rel, href, name, content, ...rest } = typeof link === 'string' ? { content: link } : link ?? {};
    const address = content ?? href; const kind = name ?? rel ?? 'canonical';
    const isClear = typeof address === 'string' && address.trim() !== '' && String(kind).toLowerCase() === 'canonical' && !Object.keys(rest).length && (content === undefined || href === undefined);
    if (!isClear) throw new Error(`seo.canonicalMeta takes ${LINK_FORM}, and this is another form or has no address`);
    return { name: 'canonical', content: address.trim() };
  });
}
/** The SEO values of a call in the stored form: { seo } or { failure }. */
export function storedSeo(seo) {
  if (!Array.isArray(seo?.canonicalMeta)) return { seo };
  try { return { seo: { ...seo, canonicalMeta: canonicalLinks(seo.canonicalMeta) } }; } catch (e) { return { failure: fail(CODES.VALIDATION_FAILED, e.message, 'Nothing was written. Give the address of the page that search engines shall show. [] takes the link away.') }; }
}

/** The one POST: the record's own name and url, and every one of the 8 meta keys. */
export function metaPost(pageId, record, meta) {
  return {
    method: 'POST',
    path: `/funnels/funnel/funnel-page/${encodeURIComponent(pageId)}`,
    body: { name: record.name, url: record.url, meta: Object.fromEntries(SEO_KEYS.map((k) => [k, meta[k]])) },
  };
}

/**
 * The target check the write needs beyond the step/page one: the page RECORD must resolve and belong
 * to the bound location and to this funnel, before its name/url/meta are written back.
 */
export function checkRecord(record, { pageId, locationId, funnelId }) {
  if (!record || (record._id ?? record.id) !== pageId) return { ok: false, reason: `GET /funnels/page/${pageId} did not return that page` };
  if (record.locationId !== locationId) return { ok: false, reason: `page ${pageId} belongs to another location` };
  if (record.funnelId !== funnelId) return { ok: false, reason: `page ${pageId} belongs to funnel ${record.funnelId}, not ${funnelId}` };
  if (record.deleted === true) return { ok: false, reason: `page ${pageId} is deleted` };
  if (typeof record.name !== 'string' || typeof record.url !== 'string') return { ok: false, reason: `page ${pageId}'s record has no name/url to write back` };
  return { ok: true };
}

/** Name/url that did not read back as sent — a concurrent rename or move between our read and our write. */
export function recordDrift(sent, after) {
  const drift = [];
  if (after?.name !== sent.name) drift.push({ key: 'name', sent: sent.name, readBack: after?.name ?? null });
  if (after?.url !== sent.url) drift.push({ key: 'url', sent: sent.url, readBack: after?.url ?? null });
  return drift;
}

/**
 * The SEO write of a page and the check of it, for both modes of build_funnel_page. record: the page record as it was read.
 * It answers { failure } when the record is not that of this page, else:
 *   before, meta   the SEO values from before, and the ones to send: also as `meta` of the draft
 *   next           the read of the record, for the reader of an answer
 *   send(...)      the one POST: { failure } or { landed }, landed when only a read showed that it is saved
 *   standing(waits)  one sentence for the answer when the draft failed after it
 *   check(waits)   reads the record again: { result, wrong, view, failure }. view goes into the answer; failure: name or address changed
 */
export function seoWriteOf({ gw, args, record }) {
  // It writes the RECORD (name, url and meta), so the record must be that of this location and funnel: the check of step and page is not enough.
  const target = checkRecord(record, args);
  if (!target.ok) return { failure: fail(CODES.VALIDATION_FAILED, `SEO target check refused: ${target.reason}`, 'Nothing was written. Pass a page of this location and funnel.') };
  const before = record.meta ?? {};
  const meta = seoMeta(before, args.seo);
  const request = metaPost(args.pageId, record, meta);
  const path = `/funnels/page/${encodeURIComponent(args.pageId)}`;
  const next = { tool: 'raw_request', args: { locationId: args.locationId, method: 'GET', path } };
  const partOf = (r) => ({ name: r?.name, url: r?.url, meta: r?.meta ?? {} });
  let last = null;
  const options = { before: partOf(record), saved: (v) => seoDiff(v.meta, args.seo).length === 0, read: async () => {
    const r = await gw.call('GET', path);
    if (!r.ok) throw readFailed(r);
    last = r.json ?? {};
    return partOf(last);
  } };
  const send = async ({ call, waits }) => {
    const write = await call(() => gw.call(request.method, request.path, request.body));
    if (!write.threw && write.value.ok) return {};
    const judged = await afterUncertainWrite({ write, readBack: { ...options, ...waits() } });
    if (judged.answer === null) return { failure: withFailureData(write.threw ? write.failure : fromHttp(write.value.status, write.value.json), { note: 'nothing was written: the page-record SEO write was refused, so the autosave was not sent' }) };
    if (judged.answer !== 'saved') return { failure: withFailureData(readBackFailure(judged, { what: 'the SEO values', next, seen: 'The page draft was not sent.' }), { pageId: args.pageId, ...readBackData(judged, next) }) };
    return { landed: { writeAnswer: judged.writeAnswer, writeNote: judged.writeNote } };
  };
  const check = async (waits) => {
    last = null;
    const result = await readBack({ ...options, ...waits() });
    const wrong = last ? seoDiff(last.meta ?? {}, args.seo) : [];
    const drift = last ? recordDrift(request.body, last) : [];
    return { result, wrong,
      view: { applied: result.answer === 'saved', ...(wrong.length ? { notApplied: wrong } : {}), attempts: result.reads, recordRoute: request.path, ...(drift.length ? { recordDrift: drift } : {}) },
      failure: drift.length ? fail(CODES.VERIFY_FAILED, `the SEO was written but the page record's ${drift.map((d) => d.key).join(' and ')} did not read back as sent`,
        'The page was probably renamed or moved between this call\'s read and its write (the SEO route writes name and url too). Re-read the page record and the step; restore the name/url if ours overwrote a concurrent change.') : null };
  };
  /** For the answer when the page draft failed after send(): are the SEO values there? Only a read can say it, also after a 201. */
  const standing = async (waits) => {
    const { result, wrong } = await check(waits);
    if (result.answer === 'saved') return 'The SEO values are on the page record already.';
    return `The SEO values were sent, but a read does not show them on the page record${wrong.length ? ` (${wrong.join(', ')})` : ''}.`;
  };
  return { before, meta, next, send, check, standing };
}
