// A page that is too large for a call (bl-1090). Pages of 1.0 to 1.5 MB are normal in real accounts. HighLevel takes a page whole in one
// request, and so does our gateway; the limit is the call of the tool, which an agent has to write out and to read. So the page goes to a file
// on this computer (get_funnel view page, writeTo) and comes back from it (build_funnel_page contentPath). The call holds only the path.
//
// A file can be old, wrong, or holed: a read hides secrets behind a mark. So before a save the file is compared with the page as it is now:
//   - somebody saved the page since: refused, because a whole page would write over their work;
//   - the marks: the stored secrets go back to their places where that is certain, or it is refused;
//   - only what the file changes is judged. A fault that the page has already is not a reason to refuse.
import { readFileSync, statSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { CODES, REDACTED, fail, scrubSecrets } from './errors.mjs';
import { findCodeSecret } from './code-secrets.mjs';
import { onlyNew, refuseContent } from './content-check.mjs';
import { auditPageData, refusedKindProblems, videoSourceProblems } from './funnel-pages.mjs';
import { fillMarks, hiddenIn, wideOf } from './page-marks.mjs';
import { asOriginal, looksAsBefore, originalsOf } from './page-file-notes.mjs';
import { popupRefProblems } from './page-popup.mjs';
import { shapeFaults, treeFaults } from './page-tree.mjs';
import { fingerprint, holds, leftBehind, readCall, sameValue } from './read-back.mjs';
import { isPrintable } from './strict-args.mjs';

/** The arguments of build_funnel_page that may stand in the file, under their own names. */
export const CONTENT_KEYS = Object.freeze(['sections', 'popups', 'typography', 'edits', 'seo', 'pageStyles', 'fonts', 'colors']);
const HEAD_KEYS = ['about', 'locationId', 'funnelId', 'pageId', 'base', 'digest', 'pageData'];
const MOST_IDS = 10;
const MOST_BYTES = 5_000_000;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPage = (v) => isObject(v) && Array.isArray(v.sections) && ('settings' in v || 'popupsList' in v || v.sections.some((s) => isObject(s) && ('metaData' in s || 'elements' in s)));
const no = (detail, remediation = 'Nothing was written. Correct the file and send the same call again.') => ({ failure: fail(CODES.VALIDATION_FAILED, detail, remediation) });
const named = (keys) => `${[...new Set(keys.map((k) => (isPrintable(k) ? k : '(a name that is not shown)')))].slice(0, 5).join(', ')}${keys.length > 5 ? ` and ${keys.length - 5} more` : ''}`;
const pageRead = ({ locationId, funnelId, pageId }) => readCall({ tool: 'get_funnel', args: { locationId, funnelId, view: 'page', pageId, writeTo: '<a new path>' } });

/** What stands in the file: { page: {head, page} } for our own page file, { args } for arguments of the tool, or { failure }. raw: all of it. */
export function readContentFile(path, call) {
  if (typeof path !== 'string' || !isAbsolute(path)) return no('contentPath must be an absolute file path.', 'Pass e.g. "/Users/you/project/page.json".');
  let text; let raw;
  try {
    const { size } = statSync(path);
    if (size > MOST_BYTES) return no(`the file at contentPath is too large: ${(size / 1e6).toFixed(1)} MB. A page has 1 to 1.5 MB; more than ${MOST_BYTES / 1e6} MB is not read.`, 'Nothing was sent. Look whether it is the right file.');
    text = readFileSync(path, 'utf8');
  } catch (e) { return no(`contentPath could not be read: ${e.code ?? e.message}`, 'Pass the path of a file on this computer.'); }
  try { raw = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { return no('the file at contentPath is not JSON in UTF-8.', 'Write {sections} or {edits} as for the call itself, as JSON, or use the page file of get_funnel.'); }
  const of = (result) => ({ ...result, raw });
  const toPage = `Nothing was sent. To change a whole page, make its file with ${pageRead(call)}, change pageData there and send it.`;
  if (!isObject(raw)) return of(no('the file at contentPath holds no object.'));
  if (isObject(raw.pageData) && typeof raw.base === 'string') {
    const { pageData, ...head } = raw;
    const beside = Object.keys(raw).filter((k) => !HEAD_KEYS.includes(k));
    if (beside.length) return of(no(`beside pageData the page file holds ${named(beside)}, and that was not read there.`, 'Nothing was sent. Such arguments stand in the call.'));
    return isPage(pageData) ? of({ page: { head, page: pageData } }) : of(no('the page data in the file has no sections.'));
  }
  if ([raw, raw.data, raw.pageData, raw.data?.pageData].some(isPage)) return of(no('the file holds the data of a page, but it does not say which state of the page it was made from.', toPage));
  const other = Object.keys(raw).filter((k) => !CONTENT_KEYS.includes(k));
  if (other.length || !Object.keys(raw).length) return of(no(`the file at contentPath may hold ${CONTENT_KEYS.join(', ')}${other.length ? `; not ${named(other)}` : ''}.`, `All other arguments stand in the call. ${toPage}`));
  return of({ args: raw });
}

/** The page as it goes to the file. `read` is the answer of HighLevel; what a read hides is the mark there too. */
export const pageFileOf = (read, { locationId, funnelId, pageId }) => {
  const { traceId, ...page } = read; const pageData = scrubSecrets(page);
  return { about: 'The data of a funnel page. Change pageData and send it with build_funnel_page {contentPath}. Keep the other lines: they show whose page it is and which state was read.',
    locationId, funnelId, pageId, base: fingerprint(read), digest: fingerprint(pageData), pageData };
};
/** Is this text our own file of the same page, and as we wrote it? Then a new read may replace it. */
export function isUnchangedPageFile(text, { locationId, pageId }) {
  let file; try { file = JSON.parse(text); } catch { return false; }
  return isObject(file) && isObject(file.pageData) && typeof file.base === 'string' && file.locationId === locationId && file.pageId === pageId && file.digest === fingerprint(file.pageData);
}

const groupsOf = (page) => [...(page.sections ?? []), ...(page.popupsList ?? [])].filter(isObject);
const nodesOf = (page) => [...(page.sections ?? []).flatMap((s) => [{ ...s, elements: undefined, general: s.general }, ...(s.elements ?? [])]), ...(page.popupsList ?? []).flatMap((p) => p?.elements ?? [])];

/** Does the page data have sections with elements, each with an id of its own? The first fault in words, or null. */
function outlineFault(page) {
  if (!page.sections.length) return 'the page data has no sections: it would empty the page';
  const seen = new Set();
  for (const [i, s] of page.sections.entries()) {
    if (!isObject(s) || typeof s.id !== 'string' || !isObject(s.metaData)) return `sections[${i}] has no id or no metaData`;
    if (!Array.isArray(s.elements) || s.elements.some((e) => !isObject(e) || typeof e.id !== 'string')) return `sections[${i}] (${s.id}) has no list of elements, or an element has no id`;
    for (const id of [s.id, ...s.elements.map((e) => e.id)]) { if (seen.has(id)) return `the id ${id} stands twice in the page data: a copy needs an id of its own (the edit op clone makes one)`; seen.add(id); }
  }
  if (page.popupsList !== undefined && (!Array.isArray(page.popupsList) || page.popupsList.some((p) => !isObject(p) || typeof p.id !== 'string' || !Array.isArray(p.elements) || p.elements.some((e) => !isObject(e) || typeof e.id !== 'string')))) return 'popupsList has a popup without an id or without a list of elements';
  return null;
}
/** The first part that says that it belongs to another page, funnel or account, and did not say so before. */
function foreignPart(page, stored, args) {
  const own = { pageId: args.pageId, funnelId: args.funnelId, locationId: args.locationId, stepId: args.stepId };
  const before = new Map((stored.sections ?? []).map((s) => [s.id, s]));
  for (const [part, was, name] of [[page, stored, 'the page data'], ...page.sections.map((s) => [s, before.get(s.id), s.id])]) for (const [key, id] of Object.entries(own)) if (part[key] !== undefined && id !== undefined && part[key] !== id && part[key] !== was?.[key]) return `${name} has the ${key} of another page`;
  return null;
}

const at = (v, key) => (v !== null && typeof v === 'object' && Object.hasOwn(v, key) ? v[key] : undefined);
const hasMark = (v) => JSON.stringify(v ?? null).includes(REDACTED);
/** For each row of a list without ids: the stored row that it was, and whether that is certain. */
function pairRows(now, was, key) {
  const texts = now.map((row) => JSON.stringify(row)); const shown = was.map((row) => JSON.stringify(scrubSecrets(row, key)));
  const indexes = (list, text) => list.flatMap((t, i) => (t === text ? [i] : []));
  const pairs = texts.map((text, i) => {
    const same = indexes(shown, text);
    if (!same.length) return null;
    if (same.every((j) => sameValue(was[j], was[same[0]]))) return { was: was[same[0]], isSure: true, at: same };
    const rows = indexes(texts, text);
    return { was: was[same[rows.indexOf(i)]], isSure: rows.length === same.length, at: same };
  });
  const used = new Set(pairs.flatMap((p) => p?.at ?? [])); const left = was.flatMap((_, j) => (used.has(j) ? [] : [j])); const changed = pairs.flatMap((p, i) => (p ? [] : [i]));
  // One row changed and all others stand where they stood: it is that row, when it still says something that it said before.
  const isOne = changed.length === 1 && left.length === 1 && changed[0] === left[0] && now.length === was.length;
  const isAlike = (row, old) => !isObject(row) || !isObject(old) || Object.entries(row).some(([k, v]) => !['', null, true, false, REDACTED].includes(v) && JSON.stringify(v) === JSON.stringify(scrubSecrets({ [k]: at(old, k) })[k]));
  return pairs.map((p, i) => p ?? { was: was[i], isSure: isOne && isAlike(now[i], was[i]) });
}

/** The sent page with the stored secrets at the places of their marks: { page, lost: [place], parts: [{place, part}] }. A part holds what is
 *  new in one element or in the settings of the page, under its own keys, for the check of content. */
function putBack(sent, stored) {
  const storedNodes = new Map(groupsOf(stored).flatMap((g) => (g.elements ?? []).map((e) => [e.id, e]))); const storedGroups = new Map(groupsOf(stored).map((g) => [g.id, g]));
  const lost = []; const parts = [];
  let marks = null;      // the surroundings of all hidden values of the page, for a text that moved
  const elsewhere = (own) => {
    if (!marks) { marks = new Map(); const visit = (v) => { if (typeof v === 'string') { if (!marks.has(v)) { const found = hiddenIn(v); if (found?.length) marks.set(v, found.map(wideOf)); } } else if (v && typeof v === 'object') Object.values(v).forEach(visit); }; visit(stored); }
    return new Set([...marks].flatMap(([text, wides]) => (text === own ? [] : wides)));
  };
  const text = (now, was, place, isSure) => {
    if (now === was) return [now, undefined];
    if (typeof was === 'string' && isSure && scrubSecrets(was) === now) return [was, undefined];
    if (now === REDACTED && was !== undefined && isSure) return [was, undefined];       // the whole value was hidden
    const holed = now.includes(REDACTED); const wasText = typeof was === 'string';
    const filled = holed && !(wasText && isSure) ? null : wasText && isSure ? fillMarks(now, was, holed ? elsewhere(was) : undefined) : now;
    if (filled === null) { lost.push(place); return [now, undefined]; }
    return [filled, onlyNew(filled, was)];
  };
  const walk = (now, was, place, isSure = true, key = '') => {
    if (typeof now === 'string') return text(now, was, place, isSure);
    if (Array.isArray(now)) {
      const old = Array.isArray(was) ? was : []; let isNew = !Array.isArray(was); const fresh = [];
      const byId = now.length > 0 && now.every((row) => isObject(row) && typeof row.id === 'string');
      const pairs = byId ? now.map((row) => ({ was: old.find((o) => o?.id === row.id), isSure })) : pairRows(now, old, key).map((p) => ({ ...p, isSure: isSure && p.isSure }));
      const list = now.map((row, i) => { const [value, part] = walk(row, pairs[i].was, byId ? `${place}.${row.id}` : `${place}[${i}]`, pairs[i].isSure, key); if (part !== undefined) { fresh[i] = part; isNew = true; } return value; });
      return [list, isNew ? fresh : undefined];
    }
    if (!isObject(now)) return [now, sameValue(now, was) ? undefined : now];
    let isNew = !isObject(was); const fresh = [];
    const entries = Object.entries(now).map(([shownKey, v]) => {
      let k = shownKey;
      if (shownKey.includes(REDACTED) && at(was, shownKey) === undefined) {      // a name can be hidden too
        const names = Object.keys(isObject(was) ? was : {}).filter((name) => Object.keys(scrubSecrets({ [name]: 0 }))[0] === shownKey);
        if (names.length === 1 && isSure) [k] = names; else lost.push(`${place} (a name)`);
      }
      const [value, part] = walk(v, at(was, k), `${place}.${k === shownKey ? k : '…'}`, isSure, k);
      if (part !== undefined) { isNew = true; fresh.push([k, part]); }
      return [k, value];
    });
    // The name of a pair stands next to its value, and the check of content reads both.
    if (fresh.some(([k]) => k === 'value')) for (const k of ['key', 'name']) if (typeof now[k] === 'string' && !fresh.some(([f]) => f === k)) fresh.push([k, now[k]]);
    return [Object.fromEntries(entries), isNew ? Object.fromEntries(fresh) : undefined];
  };
  const node = (now, was) => { const [value, part] = walk(now, was, now.id); if (part !== undefined) parts.push({ place: now.id, part: { [now.id]: part } }); return withCopy(value, was); };
  const group = (g) => { const was = storedGroups.get(g.id); return { ...node({ ...g, elements: undefined }, was && { ...was, elements: undefined }), elements: g.elements.map((e) => node(e, storedNodes.get(e.id))) }; };
  const { sections, popupsList, ...rest } = sent; const { sections: _, popupsList: __, ...storedRest } = stored;
  const [page, part] = walk(rest, storedRest, 'the page');
  if (part !== undefined) parts.push({ place: 'the page', part });
  return { page: { ...page, sections: sections.map(group), ...(popupsList === undefined ? {} : { popupsList: popupsList.map(group) }) }, lost, parts };
}
/** The builder reads a second copy of an element in `element`. Every other edit changes both, so this one does too. */
function withCopy(node, was) {
  const copied = (now, old) => (isObject(now?.element) && isObject(old?.element) ? { ...now, element: Object.fromEntries(Object.entries(now.element).map(([k, v]) => [k, sameValue(old.element[k], old[k]) && !sameValue(now[k], old[k]) && now[k] !== undefined ? now[k] : v])) } : now);
  return isObject(node.metaData) ? { ...node, metaData: copied(node.metaData, was?.metaData) } : copied(node, was);
}

const messagesOf = (page, step) => [...auditPageData(page, step ? { stepType: step.type, stepKey: step.key } : {}), ...treeFaults(page), ...popupRefProblems(page), ...videoSourceProblems(page), ...refusedKindProblems(page).map((p) => p.message)];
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

const HOW_ELSE = 'To change only some words in a text, use the edit op replace-text: it leaves the rest of the text as it is.';
/**
 * The page data of a file, ready to save over `stored` (the answer of the page read): { page, row, looksAsBefore? } or { failure }.
 * allowed: the accounts of this registration. step: the step of the page, for the elements that only some steps can hold.
 */
export function fitPageFile({ head, page: sent }, read, { args, allowed, step }) {
  const { traceId, ...stored } = read;
  const id = [head.pageId, sent.pageId, sent.id].find((x) => x !== undefined && x !== args.pageId);
  if (id !== undefined || (head.locationId !== undefined && head.locationId !== args.locationId) || (head.funnelId !== undefined && head.funnelId !== args.funnelId)) return no(`the file holds the data of another page${id === undefined ? ' (of another funnel or location)' : ` (${isPrintable(String(id)) ? id : '…'})`}, not of ${args.pageId}.`, 'Nothing was written. To copy a page use edit_funnel op clone-step or import-page.');
  if (head.base !== fingerprint(stored)) {
    return { failure: fail(CODES.PREVIEW_STALE, 'the page was saved after it was read for this file, and to save the file would write over that work. Nothing was written.', `Read it again: ${pageRead(args)}. Then make your change in the new file.`) };
  }
  const fault = outlineFault(sent) ?? foreignPart(sent, stored, args);
  if (fault) return no(`${fault}.`);
  const { page, lost, parts } = putBack({ ...sent, sections: sent.sections.map((s, i) => ({ ...s, sequence: i })) }, stored);
  if (lost.length) return no(`"${REDACTED}" stands for a hidden secret, and at ${lost.slice(0, 5).join(', ')}${lost.length > 5 ? ` and ${lost.length - 5} more places` : ''} it is not certain which one goes there: leave the marks in their order, each with the text directly beside it, in the same element or row.`, `Nothing was written. ${HOW_ELSE}`);
  for (const { place, part } of parts) {
    const secret = textsIn(part).map(([path, text]) => ({ path, hit: findCodeSecret(text) })).find((x) => x.hit);
    if (secret) return no(`${secret.path} holds ${secret.hit.what}.`, `Nothing was written. ${secret.hit.change} ${HOW_ELSE}`);
    const refused = refuseContent({ page: part }, { allowed, advice: 'Nothing was written. No key and no password goes into a page. An ordinary sentence with such a word goes in with the edit op replace-text.' });
    if (refused) return { failure: { ...refused, detail: `${place}: ${refused.detail}` } };
  }
  const { isSame, changedIds, row } = difference(stored, page);
  if (isSame) return no('the file says the same as the stored page: there is nothing to save.', 'Change pageData in the file first.');
  const shared = page.sections.filter((s) => s.isGlobal === true && [s.id, ...s.elements.map((e) => e.id)].some((i) => changedIds.includes(i)));
  if (shared.length) return no(`the file changes the global section ${shared[0].id}: a page shows the copy that the funnel keeps, so this change would show nowhere.`, 'Nothing was written. Change a global section in the page builder.');
  // Each fault that the page has already counts once: a second one of the same kind is new, but not in a copy of the element that has it.
  const faults = messagesOf({ sections: [], ...stored }, step); const known = [...faults]; const originals = originalsOf(page, stored); const inOriginal = asOriginal(originals);
  const isKnown = (message) => { const i = known.indexOf(message); if (i !== -1) { known.splice(i, 1); return true; } const was = inOriginal(message); return was !== message && faults.includes(was); };
  const problems = [...shapeFaults(page, stored, originals), ...messagesOf(page, step).filter((message) => !isKnown(message))];
  if (problems.length) {
    const before = new Set(nodesOf(stored).map((n) => n.id)); const isNew = nodesOf(page).some((n) => !before.has(n.id) && problems.some((message) => message.includes(n.id)));
    return no(`HighLevel would save this page, and then it would fail: ${problems.slice(0, 5).join('; ')}${problems.length > 5 ? `; and ${problems.length - 5} more` : ''}.`, isNew ? 'Nothing was written. To copy an element or a section, use the edit op clone. For a new one use the edit op insert or append-section. Or correct the file and send the same call again.' : undefined);
  }
  const looks = looksAsBefore(page, stored);
  return { page, row, ...(looks ? { looksAsBefore: looks } : {}) };
}
/** Every text with its path; a name that could be a secret itself is not shown. */
const textsIn = (v, path = '') => (typeof v === 'string' ? [[path, v]] : v && typeof v === 'object' ? Object.entries(v).flatMap(([k, x]) => { const name = /^[\w-]{1,60}$/.test(k) && findCodeSecret(k) === null ? k : '…'; return textsIn(x, path ? `${path}.${name}` : name); }) : []);

/** The places where `got` does not hold what `want` says: an element is named by its id. */
function unequal(want, got, path = '') {
  const name = (key) => (path ? `${path}.${key}` : key);
  if (Array.isArray(want) && Array.isArray(got) && want.length === got.length && want.every((v, i) => at(v, 'id') === at(got[i], 'id'))) return want.flatMap((v, i) => unequal(v, got[i], typeof at(v, 'id') === 'string' ? v.id : `${path}[${i}]`));
  if (isObject(want) && isObject(got)) return Object.keys(want).flatMap((k) => unequal(want[k], got[k], name(k)));
  return holds(want, got) ? [] : [path];
}
const body = (page) => { const { id, pageId, traceId, ...rest } = page ?? {}; return rest; };
const touches = (a, b) => a === b || a.startsWith(`${b}.`) || a.startsWith(`${b}[`) || b.startsWith(`${a}.`) || b.startsWith(`${a}[`);
/**
 * Is the page stored as it was sent? { applied, notApplied, differs }. notApplied: a change of ours that is not there. differs: HighLevel stores
 * another value than was sent at a place that we did not change; the save itself landed.
 */
export function landedOf(sent, before, got) {
  const [want, was, now] = [sent, before, got].map(body);
  const ours = unequal(want, was); const wrong = unequal(want, now);
  const notApplied = [...new Set([...wrong.filter((path) => ours.some((o) => touches(path, o))), ...leftBehind(want, was, now)])];
  return { applied: !notApplied.length, ...(notApplied.length ? { notApplied: notApplied.slice(0, MOST_IDS) } : {}), ...(!notApplied.length && wrong.length ? { differs: wrong.slice(0, MOST_IDS) } : {}) };
}
