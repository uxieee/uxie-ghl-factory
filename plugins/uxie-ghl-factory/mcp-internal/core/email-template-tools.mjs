// Email templates of the builder family. The plugin login cannot use the official v3 template
// commands (HTTP 403, live 2026-12-24). These tools use the builder routes that the same login
// can reach. Every write was proven live on a TEST template and read back on a separate request.
// The stored HTML is not the same bytes as the HTML that was sent, so a read-back looks for the
// text. A write without the signed-in user answers HTTP 422.
// Same seam pattern as brand-kit-tools.mjs: tools.mjs spreads makeEmailTemplateTools.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PAGE = 20;
const MOST_PAGES = 20;
const MOST_STEPS = 5000;

const idOf = (r) => r?.id ?? r?._id ?? r?.redirect ?? null;
const nameOf = (r) => r?.name ?? r?.title ?? null;
const rowOf = (r) => ({ id: idOf(r), name: nameOf(r), title: r?.title ?? r?.name ?? null, type: r?.type ?? null, updatedAt: r?.updatedAt ?? r?.lastUpdated ?? null });

const LOOKS_HTML = /<[a-z][\s\S]*>/i;
const SKIP_HTML_KEYS = new Set(['name', 'title', 'previewUrl', 'traceId', 'templateSource']);
const htmlBodiesOf = (o, out = []) => {
  if (typeof o === 'string') { if (LOOKS_HTML.test(o) || o.trim() !== '') out.push(o); }
  else if (Array.isArray(o)) o.forEach((x) => htmlBodiesOf(x, out));
  else if (o && typeof o === 'object') Object.entries(o).forEach(([k, x]) => { if (!SKIP_HTML_KEYS.has(k)) htmlBodiesOf(x, out); });
  return out;
};
const htmlOf = (json) => {
  if (!json || typeof json !== 'object') return '';
  if (json.editorData != null) {
    if (typeof json.editorData === 'string') return json.editorData;
    if (typeof json.editorData.html === 'string') return json.editorData.html;
    return htmlBodiesOf(json.editorData).find((s) => LOOKS_HTML.test(s)) ?? htmlBodiesOf(json.editorData)[0] ?? '';
  }
  if (typeof json.html === 'string') return json.html;
  if (typeof json.editorContent === 'string') return json.editorContent;
  return '';
};
const textOfHtml = (html) => String(html).replace(/<[^>]+>/g, '').trim();
const SHORT_TEXT = 8;
const storedHolds = (json, html) => {
  const body = htmlOf(json);
  if (!body) return false;
  if (body === html) return true;
  const want = textOfHtml(html);
  if (want.length < SHORT_TEXT) return false;
  return textOfHtml(body).includes(want);
};

function checkIds(args, ...names) {
  if (!SAFE_ID.test(String(args.locationId ?? ''))) return fail(CODES.VALIDATION_FAILED, 'locationId must be a plain id', 'Pass the sub-account id.');
  for (const n of names) if (!SAFE_ID.test(String(args[n] ?? ''))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, 'Take it from list_email_templates.');
  return null;
}

async function listTemplates(gw, loc) {
  const all = [];
  for (let page = 0, offset = 0; page < MOST_PAGES; page += 1) {
    const r = await gw.call('GET', `/emails/builder?locationId=${encodeURIComponent(loc)}&limit=${PAGE}&offset=${offset}`);
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    const rows = Array.isArray(r.json?.builders) ? r.json.builders : Array.isArray(r.json?.templates) ? r.json.templates : null;
    if (!rows) return { error: fail(CODES.ENGINE_ABORT, 'the builder template list answered with no recognisable array.', 'Nothing was concluded; retry.') };
    for (const row of rows) { if (idOf(row)) all.push(row); }
    if (!rows.length || rows.length < PAGE) return { rows: all };
    offset += rows.length;
  }
  return { error: fail(CODES.ENGINE_ABORT, 'the builder template list has too many pages.', 'Nothing was concluded; list a smaller set by hand.') };
}

function proveTarget(rows, id, expectedName) {
  const byId = rows.filter((r) => idOf(r) === id);
  if (byId.length !== 1) return `${byId.length} rows carry that id`;
  if (expectedName !== undefined && nameOf(byId[0]) !== expectedName) return 'the stored name does not match expectedName';
  return null;
}

async function readData(gw, loc, id) {
  const r = await gw.call('GET', `/emails/builder/data/${encodeURIComponent(loc)}/${encodeURIComponent(id)}?isInternal=false`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  return { json: r.json, html: htmlOf(r.json), holdsMso: /mso/i.test(htmlOf(r.json)) };
}

/** Which steps of workflows name this template, whatever their type: an e-mail step, an internal notification, or one that we do not know. The search has no stable order over pages, so a short answer is asked again in one bigger call. */
async function workflowsUsing(gw, loc, templateId) {
  const ask = (pageLimit) => gw.call('POST', '/workflows/es/search', {
    locationId: loc, pageLimit, offset: 0,
    filters: [{ field: 'docType', operator: 'eq', value: 'action' }],
  });
  let r = await ask(100);
  const count = r.ok ? r.json?.count : null;
  if (r.ok && Array.isArray(r.json?.workflows) && typeof count === 'number' && count > r.json.workflows.length) r = await ask(Math.min(count, MOST_STEPS));
  const rows = r.ok ? r.json?.workflows : null;
  if (!Array.isArray(rows)) return { unreadable: true, complete: false, status: r.status, workflows: [] };
  const hits = [];
  for (const step of rows) {
    if (names(step, templateId)) hits.push({ workflowId: step.workflowId ?? step.workflowJoinField?.parent ?? null, name: step.name ?? step.workflowName ?? null, stepId: step.id ?? step._id ?? null });
  }
  return { unreadable: false, complete: typeof r.json?.count === 'number' && r.json.count <= rows.length, workflows: hits };
}
const names = (v, id) => v === id || (v !== null && typeof v === 'object' && Object.values(v).some((x) => names(x, id)));
/** What an answer says about the use: never an empty list that only means "we could not look". */
const useOf = (used) => ({ workflows: used.workflows, workflowsComplete: used.complete,
  ...(used.complete ? {} : { workflowsNote: used.unreadable ? `HighLevel did not answer the search for workflows (HTTP ${used.status}), so nobody knows which workflows use this template.` : 'Not every workflow step could be read, so more workflows can use this template.' }) });

const metaOf = (gw, loc, id) => gw.call('GET', `/emails/builder/meta/${encodeURIComponent(loc)}/${encodeURIComponent(id)}`);
/** Our write stores plain HTML. So the template has to be one for sure; the blocks of any other type are gone after it. */
const isPlainHtml = (type) => type === 'html';

/** A call that ends without an answer, as an answer with status 0. */
const answered = async (call) => { try { return await call(); } catch { return { ok: false, status: 0, json: null }; } };
const needUser = (gw) => (typeof gw.uid === 'string' && gw.uid.trim() !== '' ? null : fail(CODES.VALIDATION_FAILED, 'this login has no signed-in user, and a builder template write needs one', 'Nothing was sent. Sign in again.'));

export function makeEmailTemplateTools(deps) {
  const { describe, schema, guard } = deps;
  const gwFor = (args, h) => h.makeGw({ loc: args.locationId, rail: 'jwt', state: h.state });
  return [
    {
      name: 'list_email_templates',
      description: describe('list_email_templates', 'List the builder e-mail templates of the sub-account (GET /emails/builder, pages of 20): id, name, title, type — risk: read. The plugin login cannot use the official v3 template list.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [{ method: 'GET', path: '/emails/builder', origin: BACKEND }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const { rows, error } = await listTemplates(gwFor(args, h), args.locationId);
        if (error) return error;
        return ok({ count: rows.length, templates: rows.map(rowOf) });
      }, args),
    },
    {
      name: 'get_email_template',
      description: describe('get_email_template', 'Read one builder e-mail template: meta, stored HTML, whether the HTML holds Outlook lines, and the workflows whose email step names this template — risk: read. The stored HTML is not compared byte for byte.'),
      inputSchema: schema({ locationId: z.string(), templateId: z.string() }),
      capabilities: [
        { method: 'GET', path: '/emails/builder/meta/{locationId}/{templateId}', origin: BACKEND },
        { method: 'GET', path: '/emails/builder/data/{locationId}/{templateId}', origin: BACKEND },
        { method: 'POST', path: '/workflows/es/search', origin: BACKEND },
      ],
      readOnly: true,
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'templateId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const meta = await gw.call('GET', `/emails/builder/meta/${encodeURIComponent(args.locationId)}/${encodeURIComponent(args.templateId)}`);
        if (!meta.ok) return fromHttp(meta.status, meta.json);
        const data = await readData(gw, args.locationId, args.templateId);
        if (data.error) return data.error;
        const used = await workflowsUsing(gw, args.locationId, args.templateId);
        return ok({
          template: { id: args.templateId, name: nameOf(meta.json), title: meta.json?.title ?? meta.json?.name ?? null, type: meta.json?.type ?? null },
          html: data.html, holdsMso: data.holdsMso, sameBytes: false,
          ...useOf(used), workflowsUnreadable: used.unreadable,
        });
      }, args),
    },
    {
      name: 'create_email_template',
      description: describe('create_email_template', 'Create one builder e-mail template and write its HTML (POST /emails/builder, then POST /emails/builder/data) — risk: write. Preview unless confirm. Reads the HTML back on a separate request and looks for the sent text, not the same bytes.'),
      inputSchema: schema({ locationId: z.string(), name: z.string().min(1).max(200), html: z.string().min(1), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'POST', path: '/emails/builder', origin: BACKEND },
        { method: 'POST', path: '/emails/builder/data', origin: BACKEND },
        { method: 'GET', path: '/emails/builder/data/{locationId}/{templateId}', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const gw = gwFor(args, h);
        const missing = needUser(gw); if (missing) return missing;
        const createBody = { locationId: args.locationId, type: 'html', title: args.name, name: args.name, updatedBy: gw.uid, isPlainText: false };
        if (!args.confirm) return ok({ preview: true, body: { create: createBody, html: args.html }, note: 'Preview only, nothing sent. Confirm to create and read back.' });
        const made = await gw.call('POST', '/emails/builder', createBody);
        if (!made.ok) return fromHttp(made.status, made.json);
        const id = idOf(made.json) ?? idOf(made.json?.data) ?? idOf(made.json?.json);
        if (!id) return fail(CODES.ENGINE_ABORT, 'the create answered with no template id', 'Read the list before you try again.');
        const wrote = await answered(() => gw.call('POST', '/emails/builder/data', { locationId: args.locationId, templateId: id, updatedBy: gw.uid, html: args.html, editorType: 'html', previewText: '', isPlainText: false }));
        if (!wrote.ok) {
          const why = wrote.status ? fromHttp(wrote.status, wrote.json) : fail(CODES.VERIFY_UNCLEAR, 'HighLevel gave no answer', '');
          return { ...why, detail: `The template "${args.name}" was made (id ${id}), and its HTML is not known to be stored: ${why.detail ?? `HTTP ${wrote.status}`}`,
            remediation: `Do not create it again: that makes a second one. Repair the HTML and send it with update_email_template {templateId: "${id}", expectedName: "${args.name}"}, or take the empty one away with delete_email_template.`, data: { answer: 'unclear', template: { id, name: args.name }, holdsText: false } };
        }
        const data = await readData(gw, args.locationId, id);
        if (data.error) return data.error;
        const applied = storedHolds(data.json, args.html);
        return ok({ outcome: applied ? 'created' : 'unconfirmed', template: { id, name: args.name }, holdsText: applied, sameBytes: data.html === args.html, holdsMso: data.holdsMso, httpStatus: wrote.status });
      }, args),
    },
    {
      name: 'update_email_template',
      description: describe('update_email_template', 'Change the HTML of one builder e-mail template (POST /emails/builder/data) — risk: write. Refuses unless exactly one stored row has that id and expectedName. Preview unless confirm. Keeps the stored preview text. A template of the block editor loses its blocks, so it is refused without replaceDesign:true. Reads the HTML back on a separate request and looks for the sent text, not the same bytes. Names the workflows that use the template.'),
      inputSchema: schema({ locationId: z.string(), templateId: z.string(), expectedName: z.string().min(1), html: z.string().min(1), replaceDesign: z.boolean().optional(), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/emails/builder', origin: BACKEND },
        { method: 'GET', path: '/emails/builder/meta/{locationId}/{templateId}', origin: BACKEND },
        { method: 'POST', path: '/emails/builder/data', origin: BACKEND },
        { method: 'GET', path: '/emails/builder/data/{locationId}/{templateId}', origin: BACKEND },
        { method: 'POST', path: '/workflows/es/search', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'templateId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const missing = needUser(gw); if (missing) return missing;
        const pre = await listTemplates(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.templateId, args.expectedName);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check the id with list_email_templates.');
        const before = await readData(gw, args.locationId, args.templateId); if (before.error) return before.error;
        const meta = await metaOf(gw, args.locationId, args.templateId); if (!meta.ok) return fromHttp(meta.status, meta.json);
        const type = meta.json?.type ?? before.json?.type ?? null, kept = [meta.json, before.json].find((x) => typeof x?.previewText === 'string')?.previewText, previewText = kept ?? '', isPlainText = meta.json?.isPlainText === true;
        if (!isPlainHtml(type) && args.replaceDesign !== true) return fail(CODES.VALIDATION_FAILED, `"${args.expectedName}" ${type ? `was made with the block editor (type ${type})` : 'does not say of which type it is, so it can be one of the block editor'}. This write stores plain HTML: blocks are gone then, and nobody can bring them back`,
          'Nothing was sent. Make a second template with create_email_template and leave this one, or ask the person. If they agree to lose the blocks, send the same call with replaceDesign:true.');
        const unknownPreview = kept === undefined ? { previewTextNote: 'HighLevel does not show the preview text of this template, so this write empties it if there is one. Look at it in the app.' } : {};
        const using = useOf(await workflowsUsing(gw, args.locationId, args.templateId));
        if (!args.confirm) return ok({ preview: true, type, before: { html: before.html, holdsMso: before.holdsMso, previewText }, ...using, ...unknownPreview, note: 'Preview only: reads, no write. Each workflow that names this template sends the new text from the write on.' });
        const wrote = await gw.call('POST', '/emails/builder/data', { locationId: args.locationId, templateId: args.templateId, updatedBy: gw.uid, html: args.html, editorType: 'html', previewText, isPlainText });
        if (!wrote.ok) return fromHttp(wrote.status, wrote.json);
        const after = await readData(gw, args.locationId, args.templateId); if (after.error) return after.error;
        const applied = storedHolds(after.json, args.html);
        return ok({ outcome: applied ? 'applied' : 'not-applied', applied, before: { html: before.html, previewText }, ...unknownPreview, after: { html: after.html, holdsMso: after.holdsMso, sameBytes: after.html === args.html }, ...using });
      }, args),
    },
    {
      name: 'delete_email_template',
      description: describe('delete_email_template', 'Delete one builder e-mail template (DELETE /emails/builder/{locationId}/{templateId}) — risk: destructive. Refuses unless a fresh list shows exactly that id with expectedName. Needs confirm. Re-lists after: the id must be gone. Names the workflows that still use it before the delete. When not every workflow could be read, it is refused without evenIfUseUnknown:true.'),
      inputSchema: schema({ locationId: z.string(), templateId: z.string(), expectedName: z.string().min(1), evenIfUseUnknown: z.boolean().optional(), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/emails/builder', origin: BACKEND },
        { method: 'DELETE', path: '/emails/builder/{locationId}/{templateId}', origin: BACKEND },
        { method: 'POST', path: '/workflows/es/search', origin: BACKEND },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'templateId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const missing = needUser(gw); if (missing) return missing;
        const pre = await listTemplates(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.templateId, args.expectedName);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was deleted.');
        const used = await workflowsUsing(gw, args.locationId, args.templateId);
        if (!args.confirm) return ok({ preview: true, target: rowOf(pre.rows.find((r) => idOf(r) === args.templateId)), ...useOf(used), note: 'Preview only. Confirm to delete. Workflows were searched; e-mail campaigns were not.' });
        if (!used.complete && args.evenIfUseUnknown !== true) return fail(CODES.VALIDATION_FAILED, `refused: ${useOf(used).workflowsNote}`, 'Nothing was deleted. Try again in a minute. If the person wants it gone all the same, send the same call with evenIfUseUnknown:true.');
        const d = await gw.call('DELETE', `/emails/builder/${encodeURIComponent(args.locationId)}/${encodeURIComponent(args.templateId)}`);
        if (!d.ok) return fromHttp(d.status, d.json);
        const post = await listTemplates(gw, args.locationId);
        if (post.error) return fail(CODES.VERIFY_UNCLEAR, 'the template was sent for delete, but the list after it could not be read, so nobody can say that it is gone', 'Read list_email_templates. Do not send the write again before it.');
        const gone = !post.rows.some((r) => idOf(r) === args.templateId);
        if (!gone) return fail(CODES.VERIFY_FAILED, 'the delete answered, and the list still shows the template', 'Read list_email_templates. Do not send the write again before it.');
        return ok({ outcome: 'deleted', gone: true, ...useOf(used), httpStatus: d.status });
      }, args),
    },
  ];
}
