// A page that is too large for a call (bl-1090). Pages of 1.0 to 1.5 MB are normal in real accounts. HighLevel takes a page whole in one
// request, and so does our gateway; the limit is the call of the tool, which an agent has to write out and to read. So the page goes to a file
// on this computer (get_funnel view page, writeTo) and comes back from it (build_funnel_page contentPath). The call holds only the path.
//
// A file can be old, wrong, or holed: a read hides secrets behind a mark. So before a save the file is compared with the page as it is now:
//   - somebody saved the page since: refused, because a whole page would write over their work;
//   - the marks: the stored secrets go back to their places, or it is refused;
//   - only what the file changes is judged. A fault that the page has already is not a reason to refuse.
import { readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { CODES, REDACTED, fail, scrubSecrets } from './errors.mjs';
import { findCodeSecret } from './code-secrets.mjs';
import { auditPageData, refusedKindProblems, videoSourceProblems } from './funnel-pages.mjs';
import { popupRefProblems } from './page-popup.mjs';
import { fingerprint, holds, readCall, sameValue } from './read-back.mjs';
import { fillMarks } from './page-text.mjs';

/** The arguments of build_funnel_page that may stand in the file, under their own names. */
export const CONTENT_KEYS = Object.freeze(['sections', 'popups', 'typography', 'edits', 'seo', 'pageStyles', 'fonts', 'colors']);
const MOST_IDS = 10;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPage = (v) => isObject(v) && Array.isArray(v.sections) && (v.sections.length === 0 ? 'settings' in v || 'pageStyles' in v : v.sections.some((s) => isObject(s) && ('metaData' in s || 'elements' in s)));
const no = (detail, remediation = 'Nothing was written. Correct the file and send the same call again.') => ({ failure: fail(CODES.VALIDATION_FAILED, detail, remediation) });

/** What stands in the file: { page: {head, page} } for the data of a whole page, { args } for arguments of the tool, or { failure }. */
export function readContentFile(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return no('contentPath must be an absolute file path.', 'Pass e.g. "/Users/you/project/page.json".');
  let text; let content;
  try { text = readFileSync(path, 'utf8'); } catch (e) { return no(`contentPath could not be read: ${e.code ?? e.message}`, 'Pass the path of a file on this computer.'); }
  try { content = JSON.parse(text); } catch { return no('the file at contentPath is not JSON.', 'Write the page data, or {sections} / {edits} as for the call itself, as JSON.'); }
  // Our own file; the answer of a tool as a client saves it; the page data alone.
  const [head, page] = isPage(content?.pageData) ? [content, content.pageData] : isPage(content?.data) ? [{}, content.data] : [{}, content];
  if (isPage(page)) { const { pageData, ...rest } = head; return { page: { head: rest, page } }; }
  if (isObject(content?.pageData)) return no('the page data in the file has no sections.');
  if (!isObject(content)) return no('the file at contentPath holds no object.');
  const other = Object.keys(content).filter((k) => !CONTENT_KEYS.includes(k));
  if (other.length || !Object.keys(content).length) return no(`the file at contentPath may hold ${CONTENT_KEYS.join(', ')}, or the data of a page${other.length ? `; not ${other.slice(0, 5).join(', ')}` : ''}.`, 'All other arguments stand in the call.');
  return { args: content };
}

/** The page as it goes to the file. `read` is the answer of HighLevel; what a read hides is the mark there too. */
export const pageFileOf = (read, { locationId, funnelId, pageId }) => {
  const { traceId, ...page } = read;
  return { about: 'The data of a funnel page. Change pageData and send it with build_funnel_page {contentPath}. Keep the other lines: they show whose page it is and which state was read.',
    locationId, funnelId, pageId, base: fingerprint(read), pageData: scrubSecrets(page) };
};

const nodesOf = (page) => [...(page.sections ?? []).flatMap((s) => [{ ...s, elements: undefined, general: s.general }, ...(s.elements ?? [])]), ...(page.popupsList ?? []).flatMap((p) => p.elements ?? [])];

/** Does the page have the shape that HighLevel and its builder can read? The first fault in words, or null. */
function shapeFault(page) {
  if (!page.sections.length) return 'the page data has no sections: it would empty the page';
  const seen = new Set();
  for (const [i, s] of page.sections.entries()) {
    if (!isObject(s) || typeof s.id !== 'string' || !isObject(s.metaData)) return `sections[${i}] has no id or no metaData`;
    if (!Array.isArray(s.elements) || s.elements.some((e) => !isObject(e) || typeof e.id !== 'string')) return `sections[${i}] (${s.id}) has no list of elements, or an element has no id`;
    for (const id of [s.id, ...s.elements.map((e) => e.id)]) { if (seen.has(id)) return `the id ${id} stands twice in the page data: a copy needs an id of its own (the edit op clone makes one)`; seen.add(id); }
  }
  return null;
}

/** The sent page with the stored secrets at the places of their marks, and every text that is new: { page, lost: [place], changed: [{place, text}] }. */
function putBack(sent, stored) {
  const byId = new Map(nodesOf(stored).map((n) => [n.id, n]));
  const sections = new Map((stored.sections ?? []).map((s) => [s.id, s]));
  const lost = []; const changed = [];
  const text = (now, was, place) => {
    if (now === was) return now;
    if (typeof was === 'string' && scrubSecrets(was) === now) return was;
    if (now === REDACTED && was !== undefined) return was;       // the whole value was hidden
    const filled = now.includes(REDACTED) ? (typeof was === 'string' ? fillMarks(now, was) : null) : now;
    if (filled === null) { lost.push(place); return now; }
    changed.push({ place, text: now.replaceAll(REDACTED, '') });  // judged without the stored secret: that one was public before
    return filled;
  };
  const walk = (now, was, place) => {
    if (typeof now === 'string') return text(now, was, place);
    if (Array.isArray(now)) return now.map((item, i) => walk(item, isObject(item) && typeof item.id === 'string' ? (Array.isArray(was) ? was.find((x) => x?.id === item.id) : undefined) ?? byId.get(item.id) : was?.[i], isObject(item) && typeof item.id === 'string' ? item.id : `${place}[${i}]`));
    if (isObject(now)) return Object.fromEntries(Object.entries(now).map(([k, v]) => [k, walk(v, was?.[k], place ? `${place}.${k}` : k)]));
    return now;
  };
  return { page: walk(sent, { ...stored, sections: sent.sections.map((s) => sections.get(s?.id)).filter(Boolean) }, ''), lost, changed };
}

const messagesOf = (page) => [...auditPageData(page), ...popupRefProblems(page), ...videoSourceProblems(page), ...refusedKindProblems(page).map((p) => p.message)];
const bare = (node) => { const { updated, sequence, ...rest } = node; return rest; };

/** What the save changes, in numbers and in the first ids. */
function difference(before, after) {
  const [was, now] = [before, after].map((page) => new Map(nodesOf(page).map((n) => [n.id, bare(n)])));
  const added = [...now.keys()].filter((id) => !was.has(id)); const removed = [...was.keys()].filter((id) => !now.has(id));
  const changed = [...now].filter(([id, node]) => was.has(id) && !sameValue(node, was.get(id))).map(([id]) => id);
  const settings = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !['sections', 'popupsList', 'id', 'pageId', 'traceId'].includes(k) && !sameValue(before[k], after[k]));
  const order = (page) => (page.sections ?? []).map((s) => s.id).filter((id) => was.has(id) && now.has(id));
  const isMoved = !sameValue(order(before), order(after));
  const some = (ids) => (ids.length ? { ids: ids.slice(0, MOST_IDS) } : {});
  return { isSame: !added.length && !removed.length && !changed.length && !settings.length && !isMoved, changedIds: changed,
    row: { added: added.length, removed: removed.length, changed: changed.length, ...some([...changed, ...added, ...removed]), ...(settings.length ? { settings } : {}), ...(isMoved ? { order: 'the sections stand in another order' } : {}) } };
}

/**
 * The page data of a file, ready to save over `stored` (the answer of the page read): { page, row, token } or { failure }.
 * token: the state of the stored page. A file without our head needs it back from a preview.
 */
export function fitPageFile({ head, page: sent }, stored, { args }) {
  const token = fingerprint(stored);
  const ids = [head.pageId, sent.pageId, sent.id].filter((id) => id !== undefined && id !== args.pageId);
  if (ids.length || (head.locationId !== undefined && head.locationId !== args.locationId)) return no(`the file holds the data of another page (${ids[0] ?? 'of another location'}), not of ${args.pageId}.`, 'Nothing was written. To copy a page use edit_funnel op clone-step or import-page.');
  const fault = shapeFault(sent);
  if (fault) return no(`${fault}.`);
  const reread = readCall({ tool: 'get_funnel', args: { locationId: args.locationId, funnelId: args.funnelId, view: 'page', pageId: args.pageId, writeTo: '<path>' } });
  if ((head.base ?? args.previewToken) !== undefined && (args.previewToken ?? head.base) !== token) {
    return { failure: fail(CODES.PREVIEW_STALE, 'the page was saved after it was read for this file, and to save the file would write over that work. Nothing was written.', `Read it again: ${reread}. Then make your change in the new file.`) };
  }
  if (head.base === undefined && args.previewToken === undefined && args.confirm === true) {
    return no('the file does not say which state of the page it was made from, so it could write over the work of somebody else.', `Call without confirm first and send the previewToken of that preview, or make the file with ${reread}.`);
  }
  const { page, lost, changed } = putBack({ ...sent, sections: sent.sections.map((s, i) => ({ ...s, sequence: i })) }, stored);
  if (lost.length) return no(`"${REDACTED}" stands for a hidden secret, and at ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more places` : ''} it is not clear which one: the text must hold the mark as often as before, in the same element.`);
  const secret = changed.map(({ place, text }) => ({ place, hit: findCodeSecret(text) })).find((x) => x.hit);
  if (secret) return no(`${secret.place} holds ${secret.hit.what}.`, `Nothing was written. ${secret.hit.change}`);
  const { isSame, changedIds, row } = difference(stored, page);
  if (isSame) return no('the file says the same as the stored page: there is nothing to save.', 'Change pageData in the file first.');
  const shared = page.sections.filter((s) => s.isGlobal === true && [s.id, ...s.elements.map((e) => e.id)].some((id) => changedIds.includes(id)));
  if (shared.length) return no(`the file changes the global section ${shared[0].id}: a page shows the copy that the funnel keeps, so this change would show nowhere.`, 'Nothing was written. Change a global section in the page builder.');
  // Each fault that the page has already counts once: a second one of the same kind is new.
  const known = messagesOf({ sections: [], ...stored }); const problems = messagesOf(page).filter((m) => { const at = known.indexOf(m); if (at === -1) return true; known.splice(at, 1); return false; });
  if (problems.length) return no(`HighLevel would save this page, and then it would fail: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? `; and ${problems.length - 5} more` : ''}.`);
  return { page, row, token };
}

/** Is the page stored as it was sent? The parts that are not. */
export function notStored(sent, stored) {
  const idsOf = (page) => (page.sections ?? []).map((s) => [s.id, ...(s.elements ?? []).map((e) => e.id)]);
  return Object.keys(sent).filter((k) => !['id', 'pageId'].includes(k) && (!holds(sent[k], stored?.[k]) || (k === 'sections' && !sameValue(idsOf(sent), idsOf(stored)))));
}
