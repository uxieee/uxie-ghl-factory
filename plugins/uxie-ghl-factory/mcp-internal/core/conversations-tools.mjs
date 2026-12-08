// W9 phase 2 (conversations E axis, p2b-w2-conv-gaps): what the public MCP does not cover in the inbox. Each route and
// parameter set is the one the 2026-12-03 runs sent live (knowledge corpus conversations/20-api). Same seam pattern as
// marketplace-tools.mjs: tools.mjs spreads makeConversationTools; handlers read h.makeGw. Nothing here sends; snippet writes preview unless confirm.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SERVICES = 'https://services.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const THREAD_ROW = ['id', 'contactId', 'contactName', 'fullName', 'lastMessageBody', 'lastMessageDate', 'lastMessageType', 'lastMessageDirection', 'unreadCount', 'assignedTo', 'type'];
const pick = (o, keys) => Object.fromEntries(keys.filter((k) => o?.[k] !== undefined).map((k) => [k, o[k]]));
const badId = (v, name) => (SAFE_ID.test(String(v ?? '')) ? null : fail(CODES.VALIDATION_FAILED, `${name} must be a plain id`, name === 'locationId' ? 'Pass the sub-account id.' : `Take ${name} from the previous page.`));
const arr = (v) => (Array.isArray(v) ? v : null);

// section → [path, host, how to read the answer (null = not the expected shape)]
const SECTIONS = {
  sla: [(l) => `/conversations/sla-settings/${l}`, SERVICES, (j) => (j && typeof j.enabled === 'boolean' ? j : null)],
  smsLimit: [(l) => `/conversations/messages/${l}/sms/usage`, SERVICES, (j) => (j && j.currentLimit !== undefined ? j : null)],
  subscriptionTypes: [(l) => `/conversations/preferences/custom-subtypes?locationId=${l}`, BACKEND, (j) => arr(j?.data)],
  savedViews: [(l) => `/conversations/filters/custom-views?locationId=${l}`, SERVICES, (j) => arr(j)],
  manualActions: [(l, a) => `/conversations/manual-actions/${l}/search?status=${a.status ?? 'not_completed'}&page=next${a.cursor ? `&cursor=${a.cursor}` : ''}`, SERVICES,
    (j) => (arr(j?.manualActions) ? { items: j.manualActions, nextCursor: j.pagination?.hasNext ? j.pagination.nextId : null } : null)],
};

const idOf = (r) => r?._id ?? r?.id;
const WAIT = (ms) => new Promise((r) => setTimeout(r, ms));
// the composer's own call: snippets and folders in one list. Writes show up late, so a read-back polls it.
async function snippetRows(gw, loc) {
  const r = await gw.call('GET', `/snippets/${loc}?all=true`, undefined, { base: SERVICES });
  const list = r.ok ? (arr(r.json) ?? arr(r.json?.snippets)) : null;
  return list ? { rows: list } : { error: r.ok ? fail(CODES.ENGINE_ABORT, 'the snippet list answered with no array.', 'Nothing was written; retry.') : fromHttp(r.status, r.json) };
}
async function seenAfter(gw, loc, h, test) {
  for (let i = 0; i < 5; i++) {
    const l = await snippetRows(gw, loc);
    if (l.rows && test(l.rows)) return true;
    await (h.sleep ?? WAIT)(1500);
  }
  return false;
}
const snippetRow = (r) => ({ id: idOf(r), ...pick(r, ['name', 'type', 'parentId', 'template', 'useForLiveChat']) });

async function manageSnippets(args, h, gw) {
  const loc = args.locationId; const a = args.action;
  const listed = await snippetRows(gw, loc); if (listed.error) return listed.error;
  const rows = listed.rows;
  const folders = rows.filter((r) => r.isFolder).map((r) => ({ id: idOf(r), name: r.name }));
  if (a === 'list') return ok({ snippets: rows.filter((r) => !r.isFolder).map(snippetRow), folders });
  const refuse = (msg, fix) => fail(CODES.VALIDATION_FAILED, msg, fix);
  const write = async (method, path, body) => { const r = await gw.call(method, path, body, { base: SERVICES }); return r.ok ? { json: r.json } : { error: fromHttp(r.status, r.json) }; };
  const folderKnown = (id) => id === '' || folders.some((f) => f.id === id);
  const preview = (extra) => ok({ preview: true, ...extra, note: 'Preview only: one read, no write. Send confirm:true to apply.' });

  if (a === 'create' || a === 'create_folder') {
    if (!args.name) return refuse(`${a} needs a name.`, 'Pass name.');
    let body = { name: args.name, isFolder: true };
    if (a === 'create') {
      const type = args.type ?? 'sms';
      if (type === 'sms' && !args.body) return refuse('a text snippet needs body.', 'Pass body.');
      if (type === 'email' && !(args.html && args.subject)) return refuse('an e-mail snippet needs subject and html.', 'Pass both.');
      if (!folderKnown(args.folderId ?? '')) return refuse('folderId is not one of the folders.', 'Take it from action:"list".');
      const template = type === 'email' ? { html: args.html, subject: args.subject, attachments: [] } : { body: args.body, attachments: [] };
      body = { name: args.name, template, useForLiveChat: false, urlAttachments: [], type, isFolder: false, parentId: args.folderId ?? '' };
    }
    if (!args.confirm) return preview({ body });
    const w = await write('POST', `/snippets/${loc}`, body); if (w.error) return w.error;
    const id = idOf(w.json?.snippet ?? w.json) ?? null;
    const applied = await seenAfter(gw, loc, h, (l) => l.some((r) => (id ? idOf(r) === id : r.name === args.name)));
    return ok({ id, applied });
  }

  const row = rows.find((r) => idOf(r) === args.id && !r.isFolder);
  if (!row || row.name !== args.expectedName) return refuse('no snippet with that id and expectedName.', 'Take both from action:"list".');
  const path = `/snippets/${loc}/${args.id}`;

  if (a === 'delete') {
    if (rows.filter((r) => r.name === args.expectedName).length !== 1) return refuse('that name is listed more than once; nothing was deleted.', 'Rename one in the app first.');
    if (!args.confirm) return preview({ target: snippetRow(row) });
    const w = await write('DELETE', path); if (w.error) return w.error;
    return ok({ id: args.id, applied: await seenAfter(gw, loc, h, (l) => !l.some((r) => idOf(r) === args.id)) });
  }
  if (a === 'move') {
    if (args.folderId === undefined || !folderKnown(args.folderId)) return refuse('move needs a listed folderId.', 'Take it from action:"list".');
    const body = { snippetIds: [args.id], parentId: args.folderId };
    if (!args.confirm) return preview({ target: snippetRow(row), body });
    const w = await write('POST', `/snippets/${loc}/bulk/move`, body); if (w.error) return w.error;
    return ok({ id: args.id, applied: await seenAfter(gw, loc, h, (l) => (l.find((r) => idOf(r) === args.id)?.parentId ?? '') === args.folderId) });
  }
  const changes = { ...pick(args, ['body', 'html', 'subject']) };
  if (!Object.keys(changes).length && args.name === undefined) return refuse('update needs name, body, subject or html.', 'Pass at least one.');
  const put = { name: args.name ?? row.name, template: { ...row.template, ...changes }, useForLiveChat: row.useForLiveChat ?? false, urlAttachments: row.urlAttachments ?? [] };
  if (!args.confirm) return preview({ before: snippetRow(row), put });
  const w = await write('PUT', path, put); if (w.error) return w.error;
  const applied = await seenAfter(gw, loc, h, (l) => { const r = l.find((x) => idOf(x) === args.id); return !!r && r.name === put.name && Object.entries(changes).every(([k, v]) => r.template?.[k] === v); });
  return ok({ id: args.id, applied });
}

const VIEWS = '/conversations/filters/custom-views';
const DRAFTS = '/conversations/messages/drafts';

async function manageInboxItems(args, h, gw) {
  const loc = args.locationId; const a = args.action;
  const refuse = (msg, fix) => fail(CODES.VALIDATION_FAILED, msg, fix);
  const preview = (extra) => ok({ preview: true, ...extra, note: 'Preview only: no write. Send confirm:true to apply.' });
  const send = async (method, path, body) => { const r = await gw.call(method, path, body, { base: SERVICES }); return r.ok ? { json: r.json } : { error: fromHttp(r.status, r.json) }; };
  const list = async (path, key) => {
    const r = await gw.call('GET', path, undefined, { base: SERVICES });
    const rows = r.ok ? (arr(r.json) ?? arr(r.json?.[key])) : null;
    return rows ? { rows } : { error: r.ok ? fail(CODES.ENGINE_ABORT, 'the list answered with no array.', 'Nothing was written; retry.') : fromHttp(r.status, r.json) };
  };
  const seen = async (path, key, test) => {
    for (let i = 0; i < 5; i++) {
      const l = await list(path, key);
      if (l.rows && test(l.rows)) return true;
      await (h.sleep ?? WAIT)(1500);
    }
    return false;
  };

  if (a === 'list_drafts' || a === 'save_draft' || a === 'delete_draft') {
    if (!args.contactId) return refuse(`${a} needs contactId.`, 'Pass contactId.');
    const path = `${DRAFTS}/${loc}/contacts/${args.contactId}`;
    const l = await list(path, 'drafts'); if (l.error) return l.error;
    if (a === 'list_drafts') return ok({ drafts: l.rows.map((r) => ({ id: idOf(r), ...pick(r, ['body', 'channel', 'subject']) })) });
    if (a === 'save_draft') {
      if (!args.body) return refuse('save_draft needs body.', 'Pass body.');
      const body = { body: args.body, attachments: [], channel: 'SMS', contactId: args.contactId, locationId: loc, mentions: [] };
      if (!args.confirm) return preview({ body });
      const before = new Set(l.rows.map(idOf));
      const w = await send('POST', DRAFTS, body); if (w.error) return w.error;
      return ok({ applied: await seen(path, 'drafts', (rows) => rows.some((r) => r.body === args.body && (!before.has(idOf(r)) || l.rows.find((x) => idOf(x) === idOf(r))?.body !== args.body))) });
    }
    const row = l.rows.find((r) => idOf(r) === args.id);
    if (!row) return refuse('that contact holds no draft with that id.', 'Take it from action:"list_drafts".');
    if (!args.confirm) return preview({ target: { id: args.id, body: row.body } });
    const w = await send('DELETE', `${DRAFTS}/${args.id}`); if (w.error) return w.error;
    return ok({ id: args.id, applied: await seen(path, 'drafts', (rows) => !rows.some((r) => idOf(r) === args.id)) });
  }

  const path = `${VIEWS}?locationId=${loc}`;
  const l = await list(path, 'views'); if (l.error) return l.error;
  if (a === 'create_view') {
    if (!args.name) return refuse('create_view needs a name.', 'Pass name.');
    const body = { name: args.name, filters: args.filters ?? [], sortBy: 'last_message_date', sortDirection: args.sortDirection ?? 'desc' };
    if (!args.confirm) return preview({ body });
    const before = new Set(l.rows.map(idOf));
    const w = await send('POST', path, body); if (w.error) return w.error;
    return ok({ id: idOf(w.json) ?? null, applied: await seen(path, 'views', (rows) => rows.some((r) => r.name === args.name && !before.has(idOf(r)))) });
  }
  const row = l.rows.find((r) => idOf(r) === args.id);
  if (!row || row.name !== args.expectedName) return refuse('no saved view with that id and expectedName.', 'Take both from read_conversation_settings (savedViews).');
  const one = `${VIEWS}/${args.id}?locationId=${loc}`;
  if (a === 'delete_view') {
    if (l.rows.filter((r) => r.name === args.expectedName).length !== 1) return refuse('that name is listed more than once; nothing was deleted.', 'Rename one in the app first.');
    if (!args.confirm) return preview({ target: { id: args.id, name: row.name } });
    const w = await send('DELETE', one); if (w.error) return w.error;
    return ok({ id: args.id, applied: await seen(path, 'views', (rows) => !rows.some((r) => idOf(r) === args.id)) });
  }
  const body = { name: args.name ?? row.name, filters: args.filters ?? row.filters ?? [], sortBy: row.sortBy ?? 'last_message_date', sortDirection: args.sortDirection ?? row.sortDirection ?? 'desc' };
  if (!args.confirm) return preview({ put: body });
  const w = await send('PUT', one, body); if (w.error) return w.error;
  return ok({ id: args.id, applied: await seen(path, 'views', (rows) => { const r = rows.find((x) => idOf(x) === args.id); return !!r && r.name === body.name && (r.sortDirection ?? 'desc') === body.sortDirection; }) });
}

export function makeConversationTools({ describe, schema, guard }) {
  const ai = (args, h) => h.makeGw({ loc: args.locationId, rail: 'ai', state: h.state });
  return [
    {
      name: 'search_messages',
      description: describe('search_messages', 'Find the conversations whose MESSAGE TEXT matches (POST /conversations/message-search on services; a search, nothing is written). The public inbox search matches contact fields, not what a message said. Returns thread rows (contact, last message) and the totals. To list or read threads and messages, use the public MCP — risk: read.'),
      inputSchema: schema({ locationId: z.string(), text: z.string().min(1).max(200), limit: z.number().int().min(1).max(50).default(20) }),
      readOnly: true,
      capabilities: [{ method: 'POST', path: '/conversations/message-search', origin: SERVICES }],
      handler: async (args, h) => guard(async () => {
        const bad = badId(args.locationId, 'locationId'); if (bad) return bad;
        const r = await ai(args, h).call('POST', '/conversations/message-search', { locationId: args.locationId, query: args.text, pageLimit: args.limit ?? 20, sortDirection: 'desc' }, { base: SERVICES });
        if (!r.ok) return fromHttp(r.status, r.json);
        const list = arr(r.json?.conversations);
        if (!list) return fail(CODES.ENGINE_ABORT, 'the message search answered with no conversations array.', 'Nothing was concluded; retry.');
        return ok({ totalConversations: r.json.totalConversations ?? list.length, totalMessages: r.json.totalMessages ?? null, conversations: list.map((c) => pick(c, THREAD_ROW)) });
      }, args),
    },
    {
      name: 'read_conversation_settings',
      description: describe('read_conversation_settings', 'Read the inbox settings and queue: response-time targets (sla), the SMS usage limit (smsLimit), custom subscription types, saved inbox views, and one page of the manual-actions queue (the calls and texts a workflow parks for a person; page with cursor = nextCursor). One GET per section; sections picks which (default all). A section that fails is null and named in sources — risk: read.'),
      inputSchema: schema({ locationId: z.string(), sections: z.array(z.enum(Object.keys(SECTIONS))).min(1).optional(), status: z.enum(['not_completed', 'completed']).default('not_completed'), cursor: z.string().optional() }),
      readOnly: true,
      capabilities: Object.values(SECTIONS).map(([path, origin]) => ({ method: 'GET', path: path('{loc}', {}).split('?')[0], origin })),
      handler: async (args, h) => guard(async () => {
        const bad = badId(args.locationId, 'locationId') ?? (args.cursor === undefined ? null : badId(args.cursor, 'cursor'));
        if (bad) return bad;
        const gw = ai(args, h);
        // the ai rail may only reach services: the one backend section goes out on the ordinary rail
        const backend = () => h.makeGw({ loc: args.locationId, rail: 'jwt', state: h.state });
        const out = {}; const sources = {};
        for (const name of args.sections ?? Object.keys(SECTIONS)) {
          const [path, origin, read] = SECTIONS[name];
          const r = await (origin === BACKEND ? backend() : gw).call('GET', path(args.locationId, args), undefined, { base: origin });
          out[name] = r.ok ? read(r.json) : null;
          sources[name] = out[name] === null ? 'failed' : 'ok';
        }
        return ok({ ...out, sources, complete: Object.values(sources).every((s) => s === 'ok') });
      }, args),
    },
    {
      name: 'manage_snippets',
      description: describe('manage_snippets', 'The composer\'s snippets (/snippets/{locationId} on services): action list, create (sms, or email with subject and html), create_folder, update, move, delete — risk: destructive. Every write is a preview unless confirm; update, move and delete need the id AND expectedName from list, and delete refuses a name listed twice. Writes show up late, so each is read back by polling the list: applied:false means not seen yet. Merge tags GHL cannot resolve reach the customer as braces. No test send.'),
      inputSchema: schema({ locationId: z.string(), action: z.enum(['list', 'create', 'create_folder', 'update', 'move', 'delete']), id: z.string().optional(), expectedName: z.string().optional(), name: z.string().min(1).max(200).optional(), type: z.enum(['sms', 'email']).optional(), body: z.string().max(5000).optional(), subject: z.string().max(300).optional(), html: z.string().max(200000).optional(), folderId: z.string().optional(), confirm: z.boolean().default(false) }),
      readOnly: false,
      capabilities: [
        { method: 'GET', path: '/snippets/{loc}', origin: SERVICES },
        { method: 'POST', path: '/snippets/{loc}', origin: SERVICES },
        { method: 'PUT', path: '/snippets/{loc}/{id}', origin: SERVICES },
        { method: 'POST', path: '/snippets/{loc}/bulk/move', origin: SERVICES },
        { method: 'DELETE', path: '/snippets/{loc}/{id}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = badId(args.locationId, 'locationId') ?? (args.id === undefined ? null : badId(args.id, 'id'));
        return bad ?? manageSnippets(args, h, ai(args, h));
      }, args),
    },
    {
      name: 'manage_inbox_items',
      description: describe('manage_inbox_items', 'Inbox objects the public MCP does not cover: saved views (create_view, update_view, delete_view; list them with read_conversation_settings), a contact\'s SMS drafts (list_drafts, save_draft, delete_draft) — risk: destructive. Every write previews unless confirm and is read back. Saving a draft is not a send call; that nothing reaches the contact was not separately checked. Internal comments go through the public MCP\'s send (type InternalComment). Starring is proven on the public MCP; assignment there is blocked and followers are not proven there.'),
      inputSchema: schema({ locationId: z.string(), action: z.enum(['create_view', 'update_view', 'delete_view', 'list_drafts', 'save_draft', 'delete_draft']), id: z.string().optional(), expectedName: z.string().optional(), name: z.string().min(1).max(200).optional(), filters: z.array(z.record(z.string(), z.unknown())).optional(), sortDirection: z.enum(['asc', 'desc']).optional(), contactId: z.string().optional(), body: z.string().min(1).max(5000).optional(), confirm: z.boolean().default(false) }),
      readOnly: false,
      capabilities: [
        { method: 'GET', path: '/conversations/filters/custom-views', origin: SERVICES },
        { method: 'POST', path: '/conversations/filters/custom-views', origin: SERVICES },
        { method: 'PUT', path: '/conversations/filters/custom-views/{id}', origin: SERVICES },
        { method: 'DELETE', path: '/conversations/filters/custom-views/{id}', origin: SERVICES },
        { method: 'GET', path: '/conversations/messages/drafts/{loc}/contacts/{contactId}', origin: SERVICES },
        { method: 'POST', path: '/conversations/messages/drafts', origin: SERVICES },
        { method: 'DELETE', path: '/conversations/messages/drafts/{id}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = badId(args.locationId, 'locationId') ?? (args.id === undefined ? null : badId(args.id, 'id')) ?? (args.contactId === undefined ? null : badId(args.contactId, 'contactId'));
        return bad ?? manageInboxItems(args, h, ai(args, h));
      }, args),
    },
  ];
}
