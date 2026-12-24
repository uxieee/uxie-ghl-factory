// A funnel page on a fake HighLevel, for the tools that change one. The page is as the builder saves it: a node has no `element` copy.
import { TOOLS } from './tools.mjs';
import { tempDir } from '../_tmp.mjs';
import { join } from 'node:path';

export const LOC = 'L'.repeat(20);
export const AT = { locationId: LOC, funnelId: 'F1', pageId: 'P1', stepId: 'S1' };
const tool = (name) => TOOLS.find((t) => t.name === name);

/** stored: the page data, or null for a step that nobody has saved yet. fault({method, path, body, calls}): an answer instead of the real one.
 *  others: {pageId: page data} of the other pages of the funnel.
 *  versions: the versions from before, newest first, as get-versions gives them. schemas: {id: jsonLd}. hasAi: HighLevel writes a schema at a
 *  publish of a version that names none (the setting autoGenerateSchema). */
export function pageOf({ stored = null, meta = { title: 'T' }, isFirst = true, others = {}, versions = [], schemas = {}, hasAi = false, files = {}, fault } = {}) {
  const db = { others, page: stored, record: { _id: 'P1', locationId: LOC, funnelId: 'F1', name: 'Terms', url: '/terms', meta }, versions: structuredClone(versions), schemas: structuredClone(schemas) };
  const calls = [];
  const ok = (json, status = 200) => ({ ok: true, status, json: structuredClone(json) });
  const gw = { loc: LOC, uid: 'U'.repeat(20), readFile: async (url) => (files[url] ? { ok: true, json: structuredClone(files[url]) } : { ok: false, status: 404, json: null }), call: async (method, path, body) => {
    calls.push({ method, path, body });
    const wrong = fault?.({ method, path, body, calls, db }); if (wrong) return wrong;
    if (path.startsWith('/funnels/builder/autosave/')) {
      db.page = structuredClone(body.pageData); db.versions.unshift({ version_id: `v${db.versions.length + 1}`, pageType: 'draft', meta: body.meta, ...('schemaMarkupId' in body ? { schemaMarkupId: body.schemaMarkupId } : {}), updated_at: { _seconds: 1000 + db.versions.length, _nanoseconds: 0 } });
      return ok({ status: true }, 201);
    }
    if (path === '/funnels/builder/publish-version') {
      for (const v of db.versions) v.pageType = v.version_id === body.versionId ? 'live' : 'draft';
      const row = db.versions.find((v) => v.version_id === body.versionId); const isWritten = hasAi && !row.schemaMarkupId;
      if (isWritten) { row.schemaMarkupId = `ai-${body.versionId}`; db.schemas[row.schemaMarkupId] = { '@type': 'WebPage' }; }
      return ok({ status: true, isSchemaMarkupAutoGenTriggered: isWritten }, 201);
    }
    if (path.startsWith('/schema-markup/schemas/')) { const id = new URL(path, 'https://x.example').pathname.split('/').pop(); return db.schemas[id] ? ok({ id, jsonLd: db.schemas[id] }) : { ok: false, status: 404, json: { message: 'none' } }; }
    // A step that nobody has saved answers 200 without sections (seen live 2026-11-06).
    if (path.startsWith('/funnels/builder/page/data')) { const id = new URL(path, 'https://x.example').searchParams.get('pageId'); return ok({ ...((id === 'P1' ? db.page : db.others[id]) ?? {}), traceId: `t${calls.length}` }); }
    if (path.startsWith('/funnels/builder/get-versions')) return ok(db.versions);
    if (path.startsWith('/funnels/funnel/fetch/')) return ok({ data: { _id: 'F1', name: 'F', locationId: LOC, domainId: 'D1', steps: [{ id: 'S1', name: 'Terms', type: 'optin_funnel_page', pages: isFirst ? ['P1'] : ['P0', 'P1'] }, ...Object.keys(others).filter((id) => id !== 'P9').map((id) => ({ id: `S-${id}`, name: `Step ${id}`, type: 'optin_funnel_page', pages: [id] }))] } });
    if (path.startsWith('/funnels/lookup/list')) return ok({ data: [{ _id: 'L1', typeId: 'P1', type: 'page', path: '/terms', publishStatus: 'live' }] });
    if (method === 'POST' && path.startsWith('/funnels/funnel/funnel-page/')) { Object.assign(db.record, { name: body.name, url: body.url, meta: body.meta ?? db.record.meta }); return ok({}, 201); }
    if (path.startsWith('/funnels/page/')) return ok({ ...db.record, versionHistory: db.versions.map(({ version_id: versionId, updated_at: at, pageType, schemaMarkupId }) => ({ versionId, pageType, updatedAt: new Date(at._seconds * 1000).toISOString(), ...(schemaMarkupId === undefined ? {} : { schemaMarkupId }) })) });
    return ok({});
  } };
  const deps = { state: { tokenFile: join(tempDir('page-'), 'token.txt'), allowedLocations: new Set([LOC]) }, makeGw: () => gw, sleep: async () => {}, rereadOptions: { sleep: async () => {} } };
  const run = (name, args) => tool(name).handler({ ...args }, deps);
  return { db, calls, gw, deps, run,
    build: (args) => run('build_funnel_page', { ...AT, confirm: true, ...args }),
    edit: (edits, more) => run('build_funnel_page', { ...AT, stepName: 'Terms', confirm: true, edits: [].concat(edits), ...more }),
    saves: () => calls.filter((c) => c.path.startsWith('/funnels/builder/autosave/')),
    node: (id) => db.page.sections.flatMap((s) => [...s.elements, ...(s.id === id ? [s.metaData] : [])]).find((n) => n.id === id),
    find: (text) => db.page.sections.flatMap((s) => s.elements).find((n) => JSON.stringify(n.extra ?? {}).includes(text)) };
}

/** A page with these sections, as the builder leaves it. asComposed: with the `element` copies of our own composer. */
export async function savedPage(sections, { asComposed = false, ...more } = {}) {
  const p = pageOf(more);
  const r = await p.build({ sections }); if (!r.ok) throw new Error(JSON.stringify(r).slice(0, 600));
  if (!asComposed) for (const s of db(p)) for (const e of s.elements) delete e.element;
  p.calls.length = 0;
  return p;
}
const db = (p) => p.db.page.sections;
export const para = (...texts) => ({ columns: [{ widthPct: 100, elements: texts.map((html) => ({ meta: 'paragraph', html })) }] });
