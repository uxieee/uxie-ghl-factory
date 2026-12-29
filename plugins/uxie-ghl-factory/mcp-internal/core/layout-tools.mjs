// Document layouts (Payments, Invoices, Layouts): the page that a bill is printed on, as HTML with merge fields and CSS. One tool with actions.
// The service is new, asks for the sub-account in a header (gateway.mjs sends it), takes every request as POST, and leaves an empty list out of its answer.
// Every action was run live on 2026-12-26 on a TEST layout, each write read back on a separate request (two published versions, a bill that used it, the delete).
//
// draft_with_ai (core/layout-draft.mjs) asks HighLevel's AI for a page and stores none; it did not run live yet.
//
// Not here, on purpose: which layout a bill uses (PUT /invoices/{id} with documentLayout: {layoutId}; the skill says how), and the common layout of the sub-account.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { draftWithAi } from './layout-draft.mjs';
import { readBack } from './read-back.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com', SERVICE = '/layout-management/layout_management.v1.';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, WAITS = [0, 1500, 3000];
const PAPERS = { A4: 'PAPER_SIZE_A4', LETTER: 'PAPER_SIZE_LETTER' };
const SHOWN = 'LAYOUT_STATUS_PUBLISHED';
/** What a page may not hold. HighLevel makes a PDF and a web page of it that customers open, so nothing in it may run or load from elsewhere without the user knowing. */
const ACTIVE = /<\s*(script|iframe|object|embed|form|base|meta|link)\b|\son[a-z]+\s*=|javascript:/i;
const stateOf = (o) => (o.status === SHOWN ? 'published' : String(o.status ?? '').replace('LAYOUT_STATUS_', '').toLowerCase() || null);
const short = (o) => ({ id: o.id, name: o.name, state: stateOf(o), version: o.latestVersion ?? 0, documentTypeId: o.documentTypeId, updatedAt: o.updatedAt ?? null });
const whole = (o) => ({ ...short(o), description: o.description ?? '', paper: o.print?.paperSize?.replace('PAPER_SIZE_', '') ?? null, html: o.handlebarsSource ?? '', css: o.cssSource ?? '' });

export function makeLayoutTools(deps) {
  const { describe, schema, guard } = deps, bad = (why, next) => fail(CODES.VALIDATION_FAILED, why, next);
  const preview = (msg, data) => ({ ...fail(CODES.CONFIRM_REQUIRED, `${msg} preview is ready; no write was sent.`, 'Review data.preview, then repeat with confirm:true.'), data: { preview: data } });
  const cap = (what) => ({ method: 'POST', path: `${SERVICE}${what}`, origin: BACKEND });
  return [{
    name: 'manage_document_layouts',
    description: describe('manage_document_layouts', 'The document layouts of a sub-account (Payments, Invoices, Layouts): how a bill looks on paper and on its public page. Actions: list (the layouts, and the kinds of documents with the merge fields that each one offers), get (html, css, versions; with version: the text of that published version), create, update, publish, delete. html is a Handlebars page: {{invoiceNumber}}, {{#each invoiceItems}}…{{/each}}; css is its look. A new layout is a draft; publish makes a numbered version that bills can use, and an update after that is a draft again until the next publish. Every write is a preview unless confirm; update, publish and delete need layoutId AND expectedName from list. A page with a script, a form, an iframe or an address that loads code is refused. risk: destructive (delete takes every version with it; what a bill that used it looks like then is not measured). draft_with_ai asks the AI of HighLevel for a page: prompt says what it shall look like (up to 1000 letters), html and css are the page to change when there is one; the answer holds html and css, or questions of the AI, and NOTHING is stored: show it to the user, then store it with create or update. HighLevel names no price for it. A bill uses a layout when it is saved with documentLayout: {layoutId}. Proven live 2026-12-26, each write by a separate read; draft_with_ai not yet.'),
    inputSchema: schema({ locationId: z.string(), action: z.enum(['list', 'get', 'create', 'update', 'publish', 'delete', 'draft_with_ai']), layoutId: z.string().optional(), expectedName: z.string().optional(), version: z.number().int().min(1).optional(), documentKind: z.string().max(60).optional(), name: z.string().min(1).max(200).optional(), description: z.string().max(500).optional(), html: z.string().min(1).max(200000).optional(), css: z.string().max(100000).optional(), paper: z.enum(['A4', 'LETTER']).optional(), changeNote: z.string().max(300).optional(), prompt: z.string().max(1000).optional(), confirm: z.boolean().default(false) }),
    readOnly: false,
    capabilities: ['DocumentTypeService/ListDocumentTypes', 'LayoutService/ListLayouts', 'LayoutService/GetLayout', 'LayoutService/ListLayoutVersions', 'LayoutService/GetLayoutVersion', 'LayoutService/CreateLayout', 'LayoutService/UpdateLayout', 'LayoutService/PublishLayout', 'LayoutService/DeleteLayout', 'AIService/Chat'].map(cap),
    handler: async (args, h) => guard(async () => {
      const loc = args.locationId; if (!SAFE_ID.test(String(loc ?? ''))) return bad('locationId must be a plain id', 'Pass the sub-account id.');
      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), ask = (what, body) => gw.call('POST', `${SERVICE}${what}`, body), anchor = { anchorId: loc, anchorType: 'ANCHOR_TYPE_LOCATION' };
      const napping = deps.sleep ? { sleep: deps.sleep } : {}, { action } = args;
      /** All layouts of the sub-account, page by page. The service leaves the key of an empty list out. → {rows} or {error} */
      const all = async () => {
        const rows = []; let pageToken;
        for (let n = 0; n < 20; n += 1) { const r = await ask('LayoutService/ListLayouts', { anchor, pageSize: 50, ...(pageToken ? { pageToken } : {}) }); if (!r.ok) return { error: fromHttp(r.status, r.json) }; rows.push(...(r.json?.layouts ?? [])); pageToken = r.json?.meta?.nextPageToken ?? r.json?.nextPageToken; if (!pageToken) return { rows }; }
        return { error: fail(CODES.ENGINE_ABORT, 'the list of the layouts does not end after 1000 rows.', 'Open Payments, Invoices, Layouts in HighLevel.') };
      };
      const kinds = async () => { const r = await ask('DocumentTypeService/ListDocumentTypes', { pageSize: 50 }); return r.ok ? { rows: r.json?.documentTypes ?? [] } : { error: fromHttp(r.status, r.json) }; };
      const one = async (id) => { const r = await ask('LayoutService/GetLayout', { id }); return r.ok && r.json?.layout?.id === id ? { row: r.json.layout } : { error: r.ok ? fail(CODES.ENGINE_ABORT, 'HighLevel answered without that layout.', 'Take the id from action list.') : fromHttp(r.status, r.json) }; };

      if (action === 'list') {
        const l = await all(); if (l.error) return l.error; const k = await kinds(); if (k.error) return k.error;
        return ok({ layouts: l.rows.map(short), documentKinds: k.rows.map((x) => ({ key: x.key, name: x.displayName, id: x.id, fields: (x.fields ?? []).map((f) => f.name) })) });
      }
      if (args.prompt !== undefined && action !== 'draft_with_ai') return bad('prompt belongs to draft_with_ai only', 'Leave it out. Nothing was sent.');
      /** The kind of document that the user named, or the invoice. → {kind} or {error} */
      const kindOf = async () => { const k = await kinds(); if (k.error) return k; const key = args.documentKind ?? 'invoice', kind = k.rows.find((x) => x.key === key) ?? (args.documentKind ? undefined : k.rows.find((x) => x.key === 'internal-dt-invoice')); return kind ? { kind } : { error: bad(`this sub-account has no kind of document "${key}"`, `It has: ${k.rows.map((x) => x.key).join(', ') || 'none'}.`) }; };
      if (action === 'draft_with_ai') return draftWithAi(args, { gw, at: `${SERVICE}AIService/Chat`, kindOf, preview, bad, paper: PAPERS[args.paper ?? 'A4'], active: ACTIVE });
      if (action !== 'create' && !SAFE_ID.test(String(args.layoutId ?? ''))) return bad('layoutId must be a plain id', 'Take it from action list.');
      if (action === 'get') {
        const l = await all(); if (l.error) return l.error; if (!l.rows.some((x) => x.id === args.layoutId)) return bad('no layout of this sub-account has that id', 'Take it from action list.');
        if (args.version !== undefined) { const v = await ask('LayoutService/GetLayoutVersion', { layoutId: args.layoutId, version: args.version }); if (!v.ok) return fromHttp(v.status, v.json); const o = v.json?.layoutVersion ?? {}; return ok({ layoutId: args.layoutId, version: o.version ?? args.version, changeNote: o.changeNote ?? '', html: o.handlebarsSource ?? '', css: o.cssSource ?? '' }); }
        const o = await one(args.layoutId); if (o.error) return o.error; const v = await ask('LayoutService/ListLayoutVersions', { layoutId: args.layoutId, pageSize: 50 }); if (!v.ok) return fromHttp(v.status, v.json);
        return ok({ layout: whole(o.row), versions: (v.json?.layoutVersions ?? []).map((x) => ({ version: x.version, changeNote: x.changeNote ?? '', createdAt: x.createdAt ?? null })) });
      }
      const wild = [args.html, args.css].find((x) => ACTIVE.test(x ?? '')); if (wild !== undefined) return bad(`the page holds "${ACTIVE.exec(wild)[0].trim()}". A layout is a picture of a document: customers open it, and nothing in it may run.`, 'Take it out. Nothing was sent.');

      if (action === 'create') {
        if (!args.name || !args.html) return bad('create needs name and html', 'Pass both; css and paper are optional.');
        const k = await kindOf(); if (k.error) return k.error; const { kind } = k;
        const l = await all(); if (l.error) return l.error; if (l.rows.some((x) => x.name === args.name)) return bad('a layout with that name is there already', 'Take another name, or change that one with action update.');
        const body = { anchor, documentTypeId: kind.id, name: args.name, description: args.description ?? '', handlebarsSource: args.html, cssSource: args.css ?? '', paperSize: PAPERS[args.paper ?? 'A4'] };
        if (!args.confirm) return preview('create layout', { name: args.name, documentKind: kind.key, paper: args.paper ?? 'A4', html: args.html, css: args.css ?? '', note: 'It is made as a draft. No bill uses it.' });
        const w = await ask('LayoutService/CreateLayout', body); if (!w.ok) return fromHttp(w.status, w.json); const id = w.json?.layout?.id;
        const r = await readBack({ read: all, saved: (v) => !v.error && v.rows.some((x) => x.id === id && x.name === args.name), delays: WAITS, ...napping });
        return ok({ outcome: r.answer === 'saved' ? 'created' : 'unconfirmed', layoutId: id ?? null, state: 'draft', ...(r.answer === 'saved' ? {} : { note: 'The list does not show it yet. Read action list before you send it again.' }) });
      }

      const l = await all(); if (l.error) return l.error; const row = l.rows.find((x) => x.id === args.layoutId); if (!row) return bad('no layout of this sub-account has that id', 'Take it from action list.');
      if (row.name !== args.expectedName) return bad('the stored name is not expectedName. Nothing was sent.', 'Read action list again, and pass the name exactly.');
      const o = await one(row.id); if (o.error) return o.error; const now = o.row;
      if (action === 'update') {
        const next = { name: args.name ?? now.name, description: args.description ?? now.description ?? '', handlebarsSource: args.html ?? now.handlebarsSource ?? '', cssSource: args.css ?? now.cssSource ?? '' }, KEYS = ['name', 'description', 'handlebarsSource', 'cssSource'], changes = KEYS.filter((k) => next[k] !== (now[k] ?? ''));
        if (args.paper !== undefined) return bad('the size of the paper is set with create only: a change of it is not measured', 'Leave paper out.'); if (!changes.length) return bad('nothing of the layout would change', 'Pass name, description, html or css.');
        if (!args.confirm) return preview('update layout', { layoutId: row.id, name: now.name, changes: Object.fromEntries(changes.map((k) => [k, { from: now[k] ?? '', to: next[k] }])), note: stateOf(now) === 'published' ? 'Bills keep the published version until the next publish.' : 'It stays a draft.' });
        const w = await ask('LayoutService/UpdateLayout', { layout: { id: row.id, anchor, documentTypeId: now.documentTypeId, ...next } }); if (!w.ok) return fromHttp(w.status, w.json);
        const r = await readBack({ read: () => one(row.id), saved: (v) => !v.error && KEYS.every((k) => (v.row[k] ?? '') === next[k]), delays: WAITS, ...napping }); return r.answer === 'saved' ? ok({ outcome: 'updated', layoutId: row.id, changed: changes, state: stateOf(r.value.row), version: r.value.row.latestVersion ?? 0 }) : fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the change, and a separate read does not show it.', 'Read action get before you send it again.');
      }
      if (action === 'publish') {
        if (!args.confirm) return preview('publish layout', { layoutId: row.id, name: now.name, nextVersion: (now.latestVersion ?? 0) + 1, changeNote: args.changeNote ?? '', note: 'Bills that use this layout can show the new version to customers.' });
        const w = await ask('LayoutService/PublishLayout', { id: row.id, changeNote: args.changeNote ?? '' }); if (!w.ok) return fromHttp(w.status, w.json);
        const r = await readBack({ read: () => one(row.id), saved: (v) => !v.error && v.row.status === SHOWN && (v.row.latestVersion ?? 0) > (now.latestVersion ?? 0), delays: WAITS, ...napping }); return r.answer === 'saved' ? ok({ outcome: 'published', layoutId: row.id, version: r.value.row.latestVersion }) : fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the publish, and a separate read shows no new version.', 'Read action get before you send it again.');
      }
      if (l.rows.filter((x) => x.name === row.name).length !== 1) return bad('that name stands in the list twice, so nobody can say which one is meant', 'Give one of them another name first.');
      if (!args.confirm) return preview('delete layout', { layoutId: row.id, name: now.name, versions: now.latestVersion ?? 0, note: 'Every version goes, and it cannot be brought back. What a bill that uses it looks like then is not measured.' });
      const w = await ask('LayoutService/DeleteLayout', { id: row.id }); if (!w.ok) return fromHttp(w.status, w.json);
      const r = await readBack({ read: all, saved: (v) => !v.error && !v.rows.some((x) => x.id === row.id), delays: WAITS, ...napping }); return r.answer === 'saved' ? ok({ outcome: 'deleted', layoutId: row.id, name: row.name }) : fail(CODES.VERIFY_UNCLEAR, 'HighLevel took the delete, and the list still shows the layout.', 'Read action list before you send it again.');
    }, args),
  }];
}
