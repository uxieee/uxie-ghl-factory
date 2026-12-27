// A file or a table of this computer into a knowledge base, so that an agent of the account can answer from it (read in the public code of the app on 2026-12-27, shapes seen live on 2026-09-28):
//   file:   POST /knowledge-base/files (form data: knowledgeBaseId, file) → {fileId}, then GET …/files/{id}/status until "trained", then GET …/files/{id}
//   table:  POST /knowledge-base/table/location/{location}/kb/{base}/upload (form data: file, name) → {fileId}; GET …/{fileId} until "ANALYZED"; GET …/{fileId}/schema → the columns;
//           POST …/{fileId}/select-columns; GET …/{fileId} until "READY"
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { accountsOfRecord } from './foreign-accounts.mjs';
import { FILE_KINDS, fileOf } from './media-upload.mjs';

const SERVICES = 'https://services.leadconnectorhq.com', SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, e = encodeURIComponent;
const KINDS = { pdf: FILE_KINDS.pdf, doc: ['application/msword', /^d0cf11e0/], docx: FILE_KINDS.docx, md: FILE_KINDS.md, csv: FILE_KINDS.csv }, MOST = { file: 10_000_000, table: 50_000_000 };
const inner = (j) => j?.data ?? j ?? {}, no = (why, next = 'Nothing was sent.') => fail(CODES.VALIDATION_FAILED, why, next), same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/** The kind of a column as the app names it, out of the word that HighLevel found. */
const kindOf = (t) => { const w = String(t ?? 'string').toLowerCase(); return /int|float|decimal|numeric|number/.test(w) ? 'number' : /bool/.test(w) ? 'boolean' : /date|time/.test(w) ? 'date' : 'string'; };

export function makeKnowledgeFileTools({ describe, schema, guard }) {
  const cap = (method, path) => ({ method, path, origin: SERVICES }), T = '/knowledge-base/table/location/{locationId}/kb/{id}';
  return [{
    name: 'add_file_to_knowledge_base',
    description: describe('add_file_to_knowledge_base', 'Teach the chat or voice agent a document or a table: put a PDF, Word or Markdown file of this computer (filePath: pdf, doc, docx, md, up to 10 MB) or a table (csv, up to 50 MB: a price list, a list of dishes, opening hours) into a knowledge base. For words or a table that the user wrote in the chat, pass text with name ("prices.md" or "prices.csv") in the place of filePath. Use it when the user says "train my bot on this file", "the bot must know our prices" or "upload this to the knowledge base". It waits until HighLevel has read the file, and says how many pieces or rows it holds. Without confirm:true it sends nothing and says which agents use the base (they can answer from the file at once) and whether a file with this name stands there already: HighLevel keeps both, and the agent can then answer with the old prices, so delete the old one first. For a table, columns names the columns that the agent may use; without it all are used. Never put a list of customers, passwords or staff data in: the agent can say to anybody what stands in the file. The base must exist (raw_request GET /knowledge-base/all). For questions with fixed answers take FAQs, for a website the crawler.'),
    inputSchema: schema({ locationId: z.string(), knowledgeBaseId: z.string(), filePath: z.string().optional(), text: z.string().optional(), name: z.string().optional(), tableName: z.string().optional(), columns: z.array(z.string()).min(1).max(200).optional(), confirm: z.boolean().default(false) }),
    capabilities: [cap('GET', '/knowledge-base/{id}'), cap('GET', '/knowledge-base/associated-entities'), cap('GET', '/knowledge-base/files/all'), cap('POST', '/knowledge-base/files'), cap('GET', '/knowledge-base/files/{id}/status'), cap('GET', '/knowledge-base/files/{id}'),
      cap('GET', T), cap('POST', `${T}/upload`), cap('GET', `${T}/{id}`), cap('GET', `${T}/{id}/schema`), cap('POST', `${T}/{id}/select-columns`)],
    handler: async (args, h) => guard(async () => {
      const { locationId: loc, knowledgeBaseId: base, confirm } = args, sleep = h.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms))); if (!SAFE_ID.test(String(loc ?? ''))) return no('locationId must be a plain id', 'Pass the sub-account id.'); if (!SAFE_ID.test(String(base ?? ''))) return no('knowledgeBaseId must be a plain id', 'Read GET /knowledge-base/all for the ids.');
      const f = fileOf({ filePath: args.filePath, text: args.text, name: args.name }, KINDS); if (f.failure) return f.failure; const table = f.contentType === 'text/csv', most = MOST[table ? 'table' : 'file'];
      if (!table && (args.tableName !== undefined || args.columns !== undefined)) return no('tableName and columns belong to a csv file only'); if (f.bytes.length > most) return no(`the file has ${(f.bytes.length / 1e6).toFixed(1)} MB; HighLevel takes at most ${most / 1e6} MB here`);
      const name = table ? String(args.tableName ?? f.name.replace(/\.csv$/i, '')).trim() : f.name; if (!name || name.length > 200) return no('tableName must have 1 to 200 letters');
      const gw = h.makeGw({ loc, rail: 'jwt', state: h.state }), get = (path) => gw.call('GET', path, undefined, { base: SERVICES }), at = `/knowledge-base/table/location/${e(loc)}/kb/${e(base)}`;

      // ── whose base, who answers from it, and what stands in it ──
      const seen = await get(`/knowledge-base/${e(base)}?locationId=${e(loc)}`); if (!seen.ok) return fromHttp(seen.status, seen.json);
      const it = inner(seen.json).knowledgeBase ?? inner(seen.json), owners = accountsOfRecord(it); if (![it.id, it._id].includes(base) || owners.length !== 1 || owners[0] !== loc) return no('HighLevel does not say that this knowledge base belongs to the sub-account');
      const used = await get(`/knowledge-base/associated-entities?locationId=${e(loc)}&knowledgeBaseId=${e(base)}`), users = used.ok ? inner(used.json).entities ?? used.json?.entities : null;
      const list = await get(table ? `${at}?limit=100` : `/knowledge-base/files/all?locationId=${e(loc)}&knowledgeBaseId=${e(base)}&limit=100`), rows = list.ok && Array.isArray(inner(list.json).files) ? inner(list.json).files : null, twins = rows?.filter((x) => same(x.name, name)).map((x) => x.id ?? x._id) ?? null;
      const about = { knowledgeBase: it.name ?? base, kind: table ? 'table' : 'file', name, contentType: f.contentType, bytes: f.bytes.length, from: f.from, agentsThatUseIt: Array.isArray(users) ? users.map((x) => x.name ?? x.id ?? 'an agent') : 'nobody could read it', sameNameInTheBase: twins ?? 'nobody could read it' };
      const old = twins?.length ? ` The base holds ${twins.length === 1 ? 'a' : twins.length} ${table ? 'table' : 'file'}${twins.length === 1 ? '' : 's'} with this name already. HighLevel keeps both, and an agent can answer from the old one: delete it (DELETE ${table ? at : '/knowledge-base/files'}/{id}).` : '';
      if (!confirm) return ok({ preview: true, ...about, note: `Nothing was sent. With confirm:true HighLevel reads the ${about.kind}, and each agent that uses this base can tell its content to anybody who asks.${old} This tool did not look at what the file says.` });

      // ── the file goes up ──
      const form = new FormData(), part = new Blob([f.bytes], { type: f.contentType }); if (table) { form.append('file', part, f.name); form.append('name', name); } else { form.append('knowledgeBaseId', base); form.append('file', part, f.name); }
      const up = await gw.call('POST', table ? `${at}/upload` : '/knowledge-base/files', form, { base: SERVICES }); if (!up.ok) return fromHttp(up.status, up.json);
      const id = inner(up.json).fileId ?? inner(up.json).id ?? up.json?.fileId; if (!SAFE_ID.test(String(id ?? ''))) return fail(CODES.VERIFY_UNCLEAR, `HighLevel took the ${about.kind}, and its answer names no id for it.`, 'Read the files of the base before you send it again.');
      const where = table ? `${at}/${e(id)}` : `/knowledge-base/files/${e(id)}`, more = table ? '' : `?locationId=${e(loc)}`, half = (code, why, next) => ({ ...fail(code, `${why} The ${about.kind} stands in the base with the id ${id}.`, next ?? `Read GET ${where}${more} before you send it again, or delete it: DELETE ${where}.`), data: { fileId: id, name } });
      const row = async () => { const a = await get(`${where}${more}`); return a.ok ? inner(a.json).file ?? inner(a.json) : null; }, broke = (s) => /fail|error|cancel|deleted/i.test(String(s ?? '')), until = async (ask, good, times) => { let s; for (let i = 0; i < times; i += 1) { await sleep(i ? 3000 : 1500); s = await ask(); if (good(s) || broke(s)) break; } return s; };
      let left = null;
      if (table) {
        const first = await until(async () => (await row())?.status, (s) => /^(analyzed|column_setup_required)$/i.test(String(s ?? '')), 20); if (broke(first)) return half(CODES.ENGINE_ABORT, `HighLevel could not read the table (${first}).`); if (!/^(analyzed|column_setup_required)$/i.test(String(first ?? ''))) return half(CODES.VERIFY_UNCLEAR, 'HighLevel has not said within one minute that it knows the columns, so no agent can use the table yet.');
        const s = await get(`${where}/schema`), d = inner(s.json), cols = [d.availableColumns, d.columns].find((x) => Array.isArray(x) && x.length); if (!s.ok || !cols) return half(CODES.ENGINE_ABORT, 'HighLevel names no columns for the table.');
        const missing = (args.columns ?? []).filter((c) => !cols.some((x) => x.name === c)); if (missing.length) return half(CODES.VALIDATION_FAILED, `The table has no column ${missing.map((x) => JSON.stringify(x)).join(', ')}. It has: ${cols.map((x) => x.name).join(', ')}. No agent can use the table yet.`, `Delete it (DELETE ${where}) and send it again with these names.`);
        const selectedColumns = cols.map((c) => { const t = c.originalType ?? c.type ?? 'string'; return { name: c.name, originalType: t, selectedType: kindOf(t), isSelected: args.columns ? args.columns.includes(c.name) : c.isSelected !== false, sampleValue: c.sampleValue ?? '', displayName: c.displayName ?? c.name, searchable: c.searchable !== false, required: c.required === true }; }); left = selectedColumns.filter((c) => !c.isSelected).map((c) => c.name);
        const chosen = await gw.call('POST', `${where}/select-columns`, { selectedColumns, processingOptions: { chunkSize: 1000, compressionType: 'snappy' } }, { base: SERVICES }); if (!chosen.ok) return half(CODES.ENGINE_ABORT, `HighLevel did not take the columns (HTTP ${chosen.status}), so no agent can use the table yet.`);
      }
      const end = await until(async () => (table ? (await row())?.status : inner((await get(`${where}/status${more}`)).json).status), (s) => /^(ready|trained)$/i.test(String(s ?? '')), 30);
      if (broke(end)) return half(CODES.ENGINE_ABORT, `HighLevel could not read the ${about.kind} to the end (${end}).`);
      const now = await row(); if (!now || ![now.id, now._id].includes(id) || (now.knowledgeBaseId !== undefined && now.knowledgeBaseId !== base)) return half(CODES.VERIFY_UNCLEAR, `HighLevel took the ${about.kind}, and the read after it does not show it in this base.`);
      const done = /^(ready|trained)$/i.test(String(end ?? '')), pieces = now.embeddedChunks ?? null, held = now.stats?.rowCount ?? null, bad = now.validationSummary?.invalidRows ?? 0;
      if (done && (table ? held === 0 : pieces === 0)) return half(CODES.VERIFY_FAILED, `HighLevel says that it is done, and the ${about.kind} gave ${table ? 'no rows' : 'no text (a scan or a picture has none)'}. An agent finds nothing in it.`);
      return ok({ uploaded: true, ready: done, ...about, fileId: id, ...(table ? { rows: held, rowsWithFaults: bad, columnsLeftOut: left } : { pieces }), note: `${done ? `The read after it shows the ${about.kind}, read to the end.` : `HighLevel took the ${about.kind} and is still reading it. No agent can answer from it before GET ${where}/status${more} says "trained".`}${bad ? ` ${bad} rows have faults and are not in it.` : ''}${old} Ask the base one question about it (POST /knowledge-base/chunks) before you tell the user that the agent knows it.` });
    }, args),
  }];
}
