// W6 item 10: workflow search over list_workflows' COMPLETE walk — folder, statuses, updated range, author, id list,
// sort, an exact total and a cursor. Shaped after GHL's public workflow search (filters + sort + limit/offset + total),
// which is allow-listed and refused on our accounts; computed client-side, the total is exact because the walk it reads
// is complete-or-refused. A row's folder is its `parentId` (null at the root).
import { createHash } from 'node:crypto';
import { ROSTER_STATUS_VALUES } from './audit-configuration.mjs';

export const SEARCH_SORT_FIELDS = Object.freeze(['name', 'updatedAt', 'createdAt']);
export const SEARCH_KEYS = Object.freeze(['folderId', 'statuses', 'updatedAfter', 'updatedBefore', 'updatedBy', 'ids', 'sort', 'limit', 'cursor']);

const idOf = (w) => w?._id ?? w?.id;
const time = (v, name) => {
  const t = Date.parse(v);
  if (!Number.isFinite(t)) throw new Error(`${name} must be an ISO date-time (e.g. 2026-10-01T00:00:00Z)`);
  return t;
};

// A cursor holds every filter of its list, so that the cursor alone gives the next page of the SAME list: status and search are
// applied by HighLevel, and a cursor without them mixed other rows in. It also holds the place: how many rows are done (o), how
// many the list had at its first page (n), and the id of the last row that was given (a).
const FILTER_KEYS = ['locationId', 'status', 'search', 'folderId', 'statuses', 'updatedAfter', 'updatedBefore', 'updatedBy', 'ids', 'sort'];
const MOST_IDS = 20;   // more ids make the cursor too long: then it holds only their sum
const sumOf = (ids) => createHash('sha256').update(JSON.stringify(ids)).digest('hex').slice(0, 16);
const isLong = (ids) => (ids?.length ?? 0) > MOST_IDS;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function writeCursor({ offset, total, last }, filters) {
  const given = FILTER_KEYS.filter((k) => filters[k] !== undefined);
  return String(new URLSearchParams([['o', offset], ['n', total], ['a', last ?? ''], ...given.map((k) => (k === 'ids' && isLong(filters.ids) ? ['idsSum', sumOf(filters.ids)] : [k, JSON.stringify(filters[k])]))]));
}
function readCursor(text) {
  const all = Object.fromEntries(new URLSearchParams(String(text)));
  const { o, n, a, idsSum, ...rest } = all;
  try {
    if (!/^\d+$/.test(o) || !/^\d+$/.test(n) || a === undefined || Object.keys(rest).some((k) => !FILTER_KEYS.includes(k))) throw new Error();
    return { offset: Number(o), total: Number(n), last: a, idsSum, filters: Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, JSON.parse(v)])) };
  } catch { throw new Error('cursor is not one that this tool gave'); }
}

/** What to do with a cursor that was refused. `advice` on the error says it when the cursor holds only the sum of its ids. */
export const CURSOR_ADVICE = 'Send the cursor without other filters, or start again without a cursor.';
const IDS_ADVICE = 'Send the cursor with the same ids in the same order, and no other filter, or start again without a cursor.';

/** The arguments of a call with the filters of its cursor. A filter next to a cursor must be the one of the cursor. */
export function withCursor(args) {
  if (args.cursor === undefined || args.cursor === null) return args;
  const { filters, idsSum } = readCursor(args.cursor);
  const other = FILTER_KEYS.filter((k) => args[k] !== undefined && !(k === 'ids' && idsSum ? sumOf(args.ids) === idsSum : same(args[k], filters[k])));
  const refuse = (text) => { throw Object.assign(new Error(text), { advice: idsSum ? IDS_ADVICE : CURSOR_ADVICE }); };
  if (other.length) refuse(`cursor belongs to a list with another ${other.join(', ')}`);
  if (idsSum && args.ids === undefined) refuse('cursor needs the same ids again: there are too many to keep in it');
  return { ...args, ...filters };
}

export function searchWorkflowRoster(rows, given = {}) {
  const opts = withCursor(given);
  const { folderId, statuses, updatedAfter, updatedBefore, updatedBy, ids, sort, limit, cursor } = opts;
  if (statuses?.some((s) => !ROSTER_STATUS_VALUES.includes(s))) throw new Error(`statuses must be from ${ROSTER_STATUS_VALUES.join(', ')}`);
  if (sort?.field !== undefined && !SEARCH_SORT_FIELDS.includes(sort.field)) throw new Error(`sort field must be one of ${SEARCH_SORT_FIELDS.join(', ')}`);
  if (sort?.direction !== undefined && !['asc', 'desc'].includes(sort.direction)) throw new Error('sort direction must be asc or desc');
  const after = updatedAfter !== undefined ? time(updatedAfter, 'updatedAfter') : null;
  const before = updatedBefore !== undefined ? time(updatedBefore, 'updatedBefore') : null;
  const want = ids?.length ? new Set(ids) : null;
  const wantStatus = statuses?.length ? new Set(statuses) : null;

  let out = rows.filter((w) => {
    if (folderId !== undefined && (folderId === 'root' ? w.parentId != null : w.parentId !== folderId)) return false;
    if (wantStatus && !wantStatus.has(w.status)) return false;
    const u = Date.parse(w.updatedAt);
    if (after !== null && !(u >= after)) return false;
    if (before !== null && !(u < before)) return false;
    if (updatedBy !== undefined && w.updatedBy !== updatedBy) return false;
    if (want && !want.has(idOf(w))) return false;
    return true;
  });
  const field = sort?.field ?? 'name';
  const dir = sort?.direction === 'desc' ? -1 : 1;
  const keyOf = (w) => (field === 'name' ? String(w.name ?? '').toLowerCase() : Date.parse(w[field]) || 0);
  out = out.map((w, i) => ({ w, i })).sort((a, b) => {
    const x = keyOf(a.w), y = keyOf(b.w);
    return (x < y ? -1 : x > y ? 1 : a.i - b.i) * (x === y ? 1 : dir);
  }).map((x) => x.w);

  const total = out.length;
  const from = cursor === undefined || cursor === null ? { offset: 0, total } : readCursor(cursor);
  const end = limit ? from.offset + limit : total;
  const page = out.slice(from.offset, end);
  const next = end < total ? writeCursor({ offset: end, total: from.total, last: idOf(out[end - 1]) }, opts) : null;
  // The place of a page is a number of rows, so a row that came or went since the page before moves all the others.
  const isMoved = from.offset > 0 && String(idOf(out[from.offset - 1]) ?? '') !== from.last;
  const changed = from.total !== total ? `it had ${from.total} rows at the first page and has ${total} now` : isMoved ? 'the order of its rows is another one now' : null;
  return { workflows: page, total, nextCursor: next, ...(changed ? { changed: `The list changed between two pages (${changed}): a row can be missing or appear twice. For an exact list start again without a cursor.` } : {}) };
}

// bl-1565: the default answer. The full rows with the record of the walk were too long for the client in 14 of 61 real calls.
const SHORT_PAGE = 100;

export function shortRoster(result, search = {}) {
  const times = [search.updatedAfter !== undefined || search.updatedBefore !== undefined || search.sort?.field === 'updatedAt' ? 'updatedAt' : null,
    search.sort?.field === 'createdAt' ? 'createdAt' : null].filter(Boolean);
  const short = (w) => ({ id: w.id ?? w._id ?? null, name: w.name ?? null, status: w.status ?? null, parentId: w.parentId ?? null,
    ...(w.workflowType ? { workflowType: w.workflowType } : {}), ...Object.fromEntries(times.map((k) => [k, w[k] ?? null])) });
  if (result?.complete !== true || !Array.isArray(result.workflows)) {
    const read = Array.isArray(result?.partialWorkflows) ? result.partialWorkflows : null;
    return { complete: false, workflows: null, reportedTotal: result?.reportedTotal ?? null, terminalReason: result?.terminalReason ?? null, warnings: result?.warnings ?? [],
      partialCount: read?.length ?? 0, partialWorkflows: read && read.slice(0, SHORT_PAGE).map(short) };
  }
  const { workflows, total, nextCursor, changed } = searchWorkflowRoster(result.workflows, { ...search, limit: search.limit ?? SHORT_PAGE });
  const left = nextCursor ? total - readCursor(nextCursor).offset : 0;
  return { complete: true, total, reportedTotal: result.reportedTotal ?? null, nextCursor, ...(changed ? { changed } : {}),
    ...(left ? { more: `${left} more workflow(s) are not in this answer: call again with this nextCursor as cursor${isLong(search.ids) ? ' and the same ids in the same order' : ''}. If the list changes between two pages, a row can repeat or be missing.` } : {}), workflows: workflows.map(short) };
}
