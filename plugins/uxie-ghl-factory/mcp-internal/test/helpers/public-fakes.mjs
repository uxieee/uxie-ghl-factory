// Two made-up HighLevels that keep the public state themselves, so a test asks what a visitor can open or start, and not only what the
// tool said. `fault(request)` makes one request go wrong. It gets {method, path, body, written, n} (`written`: how many writes were sent
// before; `n`: how often this method and route was asked already) and returns nothing, or
//   {status, json}    this answer; a write is not stored
//   {status, stored}  a write is stored, and this is its answer
//   {lost, stored}    no answer
//   {old: true}       a read that shows the state from before the first write
import { join } from 'node:path';
import { tempDir } from '../_tmp.mjs';
import { STORE_PATHS } from '../../core/funnel-ops.mjs';

export const fast = { tries: 5, delays: [0, 0, 0, 0, 0] };
const CHECK = /\/(validate-workflows|validate-assets|lookup\/exists|invalidate-cache)$/;   // a question, not a write

function gateway({ db, fault, answer, ...more }) {
  const calls = []; const asked = new Map(); let old = null;
  const gw = { ...more, call: async (method, path, body) => {
    calls.push({ method, path, body });
    const key = `${method} ${path.split('?')[0]}`; const n = asked.get(key) ?? 0; asked.set(key, n + 1);
    const isWrite = method !== 'GET' && !CHECK.test(path);
    const wrong = fault?.({ method, path, body, n, written: calls.slice(0, -1).filter((c) => c.method !== 'GET' && !CHECK.test(c.path)).length });
    if (isWrite) old ??= structuredClone(db);
    const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) });
    if (wrong?.old && old) return j(answer(old, { method, path, body }));
    if (wrong && !wrong.old) {
      if (wrong.stored) answer(db, { method, path, body });
      if (wrong.lost) throw new Error('socket hang up');
      return j(wrong.json ?? { message: 'made to fail' }, wrong.status);
    }
    return j(answer(db, { method, path, body }), isWrite && method === 'POST' ? 201 : 200);
  } };
  return { calls, gw, deps: { state: { tokenFile: join(tempDir('public-'), 'token.txt') }, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw } };
}

const STEPS = [
  { id: 's1', type: 'add_contact_tag', name: 'Head', next: 's2', parentKey: null, order: 0, attributes: { tags: ['a'] } },
  { id: 's2', type: 'add_contact_tag', name: 'Tail', parentKey: 's1', order: 1, attributes: { tags: ['b'] } }];
/** The user ids of a made-up account have 20 letters, as the real ones: ours, that of somebody else, and that of the last save before the call. */
export const ME = 'ourOwnLogin'.padEnd(20, '0'), OTHER = 'aPersonNearby'.padEnd(20, '0'), EARLIER = 'whoMadeItOnce'.padEnd(20, '0');
/** Somebody else does something directly after the request that `matches`: `act()` changes the fake. */
export function meanwhile(a, matches, act) {
  const inner = a.gw.call; let done = false;
  a.gw.call = async (...q) => { try { return await inner(...q); } finally { if (!done && matches({ method: q[0], path: q[1] })) { done = true; act(a.db); } } };
  return a;
}
/** A person clicks "Publish" in HighLevel. A click is a save of its own: it carries the id of the person and the next version. */
export const publishes = (by) => ({ doc }) => Object.assign(doc, { status: 'published', updatedBy: by, version: doc.version + 1 });
/** `turns`: the status that the workflow has after a save of its steps. `stuck`: change-status answers 200 and does nothing. `version3`: what
 *  the history holds. With `deps.orchestrate` the fake makes the blank workflow NEW, as the builder does before it fills it from a version. */
export function workflows({ status = 'draft', turns = null, stuck = false, fault, triggers = [], version3 = null } = {}) {
  const db = { doc: { _id: 'WID', id: 'WID', name: 'W', status, version: 7, dateUpdated: 'd7', updatedBy: EARLIER, workflowNote: null, workflowData: { templates: structuredClone(STEPS) } }, triggers: structuredClone(triggers), notes: [], tags: ['a', 'b'], made: null };
  const answer = ({ doc: named, made, ...d }, { method, path, body }) => {
    const doc = made && (path.startsWith('/workflow/LOC/NEW') || body?.workflowIds?.includes('NEW')) ? made : named;
    const save = (change) => Object.assign(doc, change, { version: doc.version + 1, dateUpdated: `d${doc.version + 1}` });
    if (method === 'GET' && /^\/workflow\/LOC\/(WID|NEW)\?/.test(path)) return doc;
    if (method === 'GET' && path === '/workflow/LOC/WID/history-by-number/3') return version3;
    if (method === 'GET' && path.startsWith('/workflows/status/search/count-per-step')) return { data: [] };
    if (method === 'GET' && path.startsWith('/workflow/LOC/list?')) return { count: 0, rows: [] };
    if (method === 'GET' && path.startsWith('/workflow/LOC/trigger?')) return d.triggers.filter((t) => (t.workflowId === 'NEW') === path.includes('workflowId=NEW'));
    if (method === 'GET' && path === '/locations/LOC/tags') return { tags: d.tags.map((name) => ({ name })) };
    if (method === 'GET') return { customFields: [], customValues: [], triggers: [], pipelines: [], calendars: [], users: [], forms: [] };
    if (CHECK.test(path)) return { valid: true, errors: [], results: [] };
    if (path === '/workflow/LOC/change-status') { if (!stuck) save({ status: body.status, updatedBy: body.updatedBy }); return {}; }
    if (path === '/workflow/LOC/NEW/auto-save') { save({}); return {}; }
    if (method === 'PUT' && /^\/workflow\/LOC\/(WID|NEW)$/.test(path)) { save({ ...(body.isRestoreRequest ? { name: body.name, meta: body.meta } : {}), workflowData: structuredClone(body.workflowData), allowMultiple: body.allowMultiple, window: body.window, status: turns ?? body.status ?? doc.status, updatedBy: body.updatedBy }); return {}; }
    if (method === 'POST' && path === '/workflow/LOC') { db.made = { ...structuredClone(db.doc), ...body, _id: 'NEW', id: 'NEW', version: 2, workflowData: { templates: [] } }; return { id: 'NEW' }; }
    if (method === 'DELETE' && path.startsWith('/workflow/LOC/trigger/')) { d.triggers.splice(d.triggers.findIndex((t) => path.includes(`/${t.id}`)), 1); return {}; }
    if (path === '/workflow/LOC/trigger') { const row = { ...body, id: `t${d.triggers.length + 1}` }; d.triggers.push(row); return row; }
    if (path.includes('/update-workflow-note/')) { save({ workflowNote: { content: body.content } }); return {}; }
    if (path.startsWith('/workflows/sticky-note')) { d.notes.push(body); return { _id: `n${d.notes.length}` }; }
    if (path === '/locations/LOC/tags') { d.tags.push(body.name); return { tag: { name: body.name } }; }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const a = gateway({ db, fault, answer, loc: 'LOC', uid: ME });
  a.deps.orchestrate = async ({ name }, gw) => { const r = await gw.call('POST', '/workflow/LOC', { name, status: 'draft', updatedBy: ME }); await gw.call('GET', '/workflow/LOC/NEW?first=true'); await gw.call('PUT', '/workflow/LOC/NEW/auto-save', {}); return { wid: r.json?.id ?? null }; };
  return { ...a, db, doc: () => db.doc, statusWrites: () => a.calls.filter((c) => c.path.endsWith('/change-status')) };
}

const row = (_id, typeId, path, type = 'page', publishStatus = null) => ({ _id, typeId, path, type, publishStatus, domain: 'www.example.com' });
export const OLD_PATHS = ['/sales-page', '/sales-page-page', '/thanks'];
/** `domain: false`: the funnel has none, and HighLevel makes no address. `latePages`: so many reads show a new step without its page. */
export function funnels({ domain = true, variationHidden = false, archived = false, store = false, latePages = 0, fault } = {}) {
  const step = (id, name, url, pages, more) => ({ id, name, url, type: 'optin_funnel_page', pages, sequence: 1, split: false, control_traffic: 100, ...more });
  const db = { funnel: { _id: 'F1', name: 'F', type: store ? 'website' : 'funnel', ...(store ? { isStoreActive: true } : {}), url: '/f', domainId: domain ? 'D1' : '', steps: [step('S1', 'Sales', '/sales-page', ['P1']), step('S2', 'Thanks', '/thanks', ['P2'])] },
    lookups: [row('L1', 'S1', '/sales-page', 'step', 'live'), row('L2', 'P1', '/sales-page-page', 'page', 'live'), row('L3', 'S2', '/thanks', 'step', 'live')],
    pages: [{ _id: 'P1', name: 'Sales', stepId: 'S1' }, { _id: 'P2', name: 'Thanks', stepId: 'S2' }], saved: {}, versions: {} };
  if (variationHidden) { db.funnel.steps[0].pages.push('PV'); db.lookups.push(row('LV', 'PV', '/b', 'page', 'unpublished')); }
  if (archived) db.pages.push({ _id: 'PA', name: 'Old page', stepId: 'S1', deleted: true });
  const oldSteps = new Set(['S1', 'S2']); let funnelReads = 0;
  const answer = ({ funnel, lookups, pages, saved, versions }, { method, path, body }) => {
    const add = (...rows) => { if (domain) lookups.push(...rows); };
    if (method === 'GET') {
      if (path.startsWith('/funnels/funnel/fetch/')) {
        const news = funnel.steps.some((s) => !oldSteps.has(s.id)); if (news) funnelReads += 1;
        return news && funnelReads <= latePages ? { ...funnel, steps: funnel.steps.map((s) => (oldSteps.has(s.id) ? s : { ...s, pages: [] })) } : funnel;
      }
      if (path.startsWith('/funnels/lookup/list')) return { data: lookups };
      if (path.startsWith('/funnels/page/list')) return pages;
      if (path.startsWith('/funnels/page/')) return pages.find((p) => path.includes(`/${p._id}?`)) ?? { _id: path.split('/')[3].split('?')[0], locationId: 'LOC', funnelId: 'F1' };
      if (path.startsWith('/funnels/domain/')) return { domains: [{ id: 'D1', url: 'www.example.com' }] };
      if (path.startsWith('/funnels/builder/page/data')) return saved[new URL(path, 'https://x.example').searchParams.get('pageId')] ?? { sections: [{ id: 'x', elements: [{ meta: 'store-pdp-v2-title' }] }] };
      if (path.startsWith('/funnels/builder/get-versions')) return versions[path.split('pageId=')[1]] ?? [];
      if (path.startsWith('/users/')) return { firstName: 'Test', lastName: 'User' };
      if (path.startsWith('/products/')) return { _id: 'PR1', name: 'Widget' };
    }
    if (path === '/funnels/funnel/create-step' || path === '/funnels/funnel/create-custom-product-detail-page') {
      const url = `/${body.step.url}`; funnel.steps.push({ ...body.step, url, pages: ['PN'], sequence: 2 }); add(row('N1', body.step.id, url, 'step'), row('N2', 'PN', `${url}-page`)); return {};
    }
    if (path === '/funnels/funnel/clone-funnel-step/' && body.stepIdToImportInto) {
      funnel.steps.find((s) => s.id === body.stepIdToImportInto).pages.push('PI'); add(row('I1', 'PI', '/sales-page-page-700659')); return { status: 'ok', data: { stepIds: [body.stepIdToImportInto] } };
    }
    if (path === '/funnels/funnel/clone-funnel-step/') {
      funnel.steps.push({ ...funnel.steps[0], id: 'SC', name: `${funnel.steps[0].name} (Clone)`, url: '/sales-page-468236', pages: ['PC'] }); add(row('C1', 'SC', '/sales-page-468236', 'step', 'live'), row('C2', 'PC', '/sales-page-468236-page', 'page', 'live')); return { status: 'ok', data: { stepIds: ['SC'] } };
    }
    if (path === '/funnels/funnel/update-funnel-and-page' && body.restoreArchivePageId) { pages.find((p) => p._id === 'PA').deleted = false; funnel.steps[0].pages.push('PA'); add(row('R1', 'PA', '/old-page')); return {}; }
    if (path === '/funnels/store/create-in-funnel') {
      const createdPages = STORE_PATHS.slice(0, 5).map((p, i) => ({ key: p.slice(1), name: p.slice(1), stepId: `ST${i}`, pageId: `SP${i}` })); funnel.isStoreActive = true;
      for (const c of createdPages) { funnel.steps.push(step(c.stepId, c.name, `/${c.key}`, [c.pageId], { type: 'store' })); add(row(`A${c.stepId}`, c.stepId, `/${c.key}`, 'step'), row(`A${c.pageId}`, c.pageId, `/${c.key}-page`)); }
      return { success: true, totalPages: 5, createdPages };
    }
    if (path.startsWith('/funnels/builder/autosave/')) {
      const id = path.split('/')[4]; const all = versions[id] ??= []; saved[id] = body.pageData;
      all.unshift({ version_id: `v${all.length + 1}`, pageType: 'draft', updated_at: { _seconds: 100 * (all.length + 1), _nanoseconds: 0 } }); return {};
    }
    if (path === '/funnels/builder/publish-version') { versions[body.pageId].find((x) => x.version_id === body.versionId).pageType = 'live'; return {}; }
    if (path === '/funnels/lookup/exists') return { exists: false };
    if (path === '/funnels/funnel/clone-control-page/') { pages.push({ _id: 'PV', name: 'Sales', stepId: 'S1' }); add(row('V1', 'PV', '/sales')); return { pageId: 'PV' }; }
    if (path.startsWith('/funnels/funnel/step/')) { Object.assign(funnel.steps[0], body.pages ? { pages: body.pages } : {}, 'split' in body ? { split: body.split, control_traffic: body.control_traffic } : {}); return {}; }
    if (path === '/funnels/lookup/create') { add(row('V2', body.typeId, body.path)); return {}; }
    if (path === '/funnels/lookup/multiple') { for (const l of body.lookups) Object.assign(lookups.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type }); return { ok: true }; }
    throw new Error(`unexpected ${method} ${path}`);
  };
  const a = gateway({ db, fault, answer, uid: 'U1' });
  return { ...a, db, open: () => db.lookups.filter((r) => r.publishStatus !== 'unpublished').map((r) => r.path), hides: () => a.calls.filter((c) => c.path === '/funnels/lookup/multiple') };
}
