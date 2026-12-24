// What a funnel page's version list says about what the public URL serves (fn-4, 2026-11-08). One function, used by build_funnel_page
// before its write and again after a verified publish (the read-back), so the note never describes a state the call has already changed.
// versions: get-versions rows, newest first ({version_id, pageType, updated_at: {_seconds}}); null when no read shows them.
// opts.justPublished: the version_id this call published. Only when the live row IS that version does the note say the publish took.
// opts.address: { hidden } from page-address.mjs. The public URL serves a version only when an address of the page is open; left out = open.
import { readCall } from './read-back.mjs';

/** The versions of a page, or null when no read shows them. */
export async function pageVersions(gw, pageId) {
  try { const r = await gw.call('GET', `/funnels/builder/get-versions?pageId=${encodeURIComponent(pageId)}`); return r?.ok && Array.isArray(r.json) ? r.json : null; } catch { return null; }
}
const millis = (v) => { const t = v?.updated_at ?? v?.updatedAt; return (typeof t?._seconds === 'number' ? t._seconds * 1000 + (t._nanoseconds ?? 0) / 1e6 : Date.parse(t)) || 0; };
const lookAt = (args) => `Look: ${readCall({ tool: 'get_funnel', args: { locationId: args.locationId, funnelId: args.funnelId, view: 'versions', pageId: args.pageId } })}.`;

/** For the preview of a draft (bl-875). A page without a live version serves its newest draft: visitors see unfinished work. rows: pageVersions(). */
export function draftNote(rows) {
  if (!rows?.length) return 'A published page shows neither content nor SEO changes until it is published again (publish:true). A page that was never published shows each draft to visitors at once.';
  return rows.some((v) => v.pageType === 'live') ? 'This page is published: visitors see neither content nor SEO changes until it is published again (publish:true).'
    : 'This page was never published, so visitors see this draft at once, if its address is open. To work unseen, hide the page first: edit_funnel op unpublish-page.';
}
/** The first sentence of the answer to a draft, or null. state: publishStateOf() after the save; address: pageAddress(). */
export function draftIsPublic(state, address, args) {
  if (address.hidden === true || state.pinned === true) return null;
  if (state.pinned === null) return `It is not known if visitors see this draft: the versions of the page could not be read. ${lookAt(args)}`;
  if (address.hidden === null) return null;      // publicState says that nobody knows it, and publishState what is served
  return `Visitors see this draft now: the page was never published, and its address is open. To hide it: ${readCall({ tool: 'edit_funnel', args: { locationId: args.locationId, funnelId: args.funnelId, op: 'unpublish-page', pageId: args.pageId, confirm: true } })}. To publish it on purpose: publish:true.`;
}

const FILE_HOST = /^(?:firebasestorage\.googleapis\.com|(?:[a-z0-9][a-z0-9._-]*\.)?storage\.googleapis\.com)$/i;
const pageShape = (page) => { if (!page || typeof page !== 'object') return null; const { traceId, ...rest } = page; return JSON.stringify(rest); };
async function readVersionFile(gw, url) {
  if (typeof url !== 'string' || !url) return null;
  try {
    if (typeof gw.readFile === 'function') { const r = await gw.readFile(url); return r?.ok ? r.json : null; }
    const u = new URL(url); if (u.protocol !== 'https:' || !FILE_HOST.test(u.hostname)) return null;
    const r = await fetch(url); if (!r.ok) return null; return await r.json();
  } catch { return null; }
}

/** For edit_funnel publish-page, which opens the address only (bl-1250): what visitors get there, when that is not the newest content. Null when it is.
 *  The time decides, not the place in the list: a live version can stand at the end. Live 2026-12-24 run 7t7b: HighLevel can stamp the live row later than a draft saved after the publish. Then the time says nothing is newer, and the content of the live file and of the working draft decides. step: the step that owns the page. */
export function contentNote(rows, args, step) {
  const live = (rows ?? []).filter((v) => v.pageType === 'live').sort((a, b) => millis(b) - millis(a))[0];
  if (rows?.length && !live) return 'This page was never published, so visitors get its newest draft.';
  if (!live || !rows.every(millis)) return `It is not known if visitors get the newest content: the versions of the page could not be ${rows?.length ? 'compared' : 'read'}. ${lookAt(args)}`;
  const count = new Set(rows.filter((v) => v.version_id !== live.version_id && millis(v) > millis(live)).map((v) => v.version_id)).size; if (!count) return null;
  return newerDraftNote(live, count, args, step);
}
function newerDraftNote(live, count, args, step) {
  const publish = readCall({ tool: 'build_funnel_page', args: { locationId: args.locationId, funnelId: args.funnelId, pageId: args.pageId, stepId: step?.id, stepName: step?.name, seo: {}, publish: true, confirm: true } });
  return `Visitors get the version of ${new Date(millis(live)).toISOString().slice(0, 10)}, not the newer draft: ${count === 1 ? '1 draft was' : `${count} drafts were`} saved since. This op opens the address and does not publish content. To publish the draft: ${publish}.`;
}
/** The same warning, after a read of the working draft and of the live file when the time shows no newer draft. */
export async function contentNoteOf(gw, args, step) {
  const rows = await pageVersions(gw, args.pageId), note = contentNote(rows, args, step); if (note) return note;
  const live = (rows ?? []).filter((v) => v.pageType === 'live').sort((a, b) => millis(b) - millis(a))[0]; if (!live) return null;
  let current = null; try { const r = await gw.call('GET', `/funnels/builder/page/data?pageId=${encodeURIComponent(args.pageId)}`); current = r?.ok ? r.json : null; } catch { current = null; }
  const published = await readVersionFile(gw, live.page_download_url); if (!pageShape(current) || !pageShape(published) || pageShape(current) === pageShape(published)) return null;
  return newerDraftNote(live, 1, args, step);
}

export function publishStateOf(versions, { justPublished = null, address = null } = {}) {
  if (versions === null) return { versions: null, pinned: null, draftsSincePublish: null, staleBySeconds: null, servingNote: 'The versions of this page could not be read, so it is not known if the public URL serves the draft this call just wrote or an older version.' };
  const rows = Array.isArray(versions) ? versions : [];
  const liveIdx = rows.findIndex((v) => v.pageType === 'live');
  const newest = rows[0] ?? null;
  const pinnedTo = liveIdx >= 0 ? rows[liveIdx] : null;
  const secs = (v) => v?.updated_at?._seconds ?? 0;
  const publishTook = justPublished !== null && liveIdx >= 0 && pinnedTo.version_id === justPublished;
  // Measured 2026-09-29 (knowledge sniffs/funnels-wave14-object-tools-2026-09-29 live-differential.first-version-live.json):
  // on a NEW page the SECOND autosave flipped the FIRST version to `live`, so "newest draft is served" lasted one
  // save. Older never-published pages were measured (2026-09-10) holding many drafts and no live version, so this
  // is not every page — but a caller must know it can happen on the very next write.
  const secondSave = '🔴 On a new page GHL was measured turning the FIRST version live on the SECOND save; if it does here, the next write will not be public until a publish (publish:true). publishState on the next run shows which happened.';
  const open = publishTook
    ? `Verified after this call's publish: the public URL serves version ${justPublished}, the one this call published.`
    : liveIdx >= 0
      ? 'This page is PINNED to a published version. The public URL serves that version, NOT the draft this call just wrote.'
      : `This page has never been published, so the public URL serves the draft this call just wrote. ${secondSave}`;
  const serves = publishTook ? `version ${justPublished}, the one this call published.`
    : liveIdx >= 0 ? 'the published version, NOT the draft this call just wrote.' : `the draft this call just wrote. ${secondSave}`;
  const servingNote = address?.hidden === true ? `Nobody can open the page yet (see publicState). When it is open, the public URL serves ${serves}`
    : address?.hidden === null ? `It is not known if people can open the page (see publicState). If they can, the public URL serves ${serves}` : open;
  return {
    versions: rows.length,
    pinned: liveIdx >= 0,
    // Drafts stacked behind the pinned version: work the public cannot see.
    draftsSincePublish: liveIdx >= 0 ? liveIdx : null,
    staleBySeconds: liveIdx >= 0 ? Math.max(0, secs(newest) - secs(pinnedTo)) : null,
    servingNote,
  };
}
