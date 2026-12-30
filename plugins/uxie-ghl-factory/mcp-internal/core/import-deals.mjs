// Deals (opportunities) of a CSV file, as the window Opportunities, Import does it (public code of the app bulk-actions, read on 2026-12-30; the same way ran in the app itself on 2026-09-28):
//   the file goes into HighLevel's file store at location/{loc}/bulk-import/{uuid}   ·   POST /bulk-actions/import {step: 1} → which column goes into which field   ·   POST /bulk-actions/import {step: 2} starts it   ·   POST …/import/external/fetch says how far it is.
// The file store wants the sign-in of the app at Google. It goes to this one address and nowhere else.
import { randomUUID } from 'node:crypto';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { getIdToken } from './ai-studio.mjs';
import { isUncertainWrite, markJudged } from './read-back.mjs';

const STORE = 'https://firebasestorage.googleapis.com/v0/b/highlevel-backend.appspot.com/o', SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/, IMPORT = '/bulk-actions/import';
const e = encodeURIComponent, small = (s) => String(s ?? '').trim().toLowerCase(), no = (why, next) => fail(CODES.VALIDATION_FAILED, why, next);
const TIMES = 6, PAUSE = 5000, MAIL = /^[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}$/i, STATES = ['open', 'won', 'lost', 'abandoned'];
const PERSON = ['First Name', 'Last Name', 'Full Name', 'Phone', 'Email'];
const at = ([head], name) => head.findIndex((x) => small(x) === small(name));
const column = (rows, name) => { const i = at(rows, name); return i < 0 ? [] : rows.slice(1).map((r) => String(r[i] ?? '').trim()); };

export const DEAL_KIND = { deals: { deals: true, needs: ['Opportunity Name', 'Pipeline', 'Stage'], columns: ['Opportunity Name', 'Pipeline', 'Stage', 'Status', 'Lead Value', 'Source', 'Contact ID', ...PERSON, 'Notes', 'Tags'] } };
/** The side (the deal or its person) and the field that a column belongs to. HighLevel proposes both from the head of the file; a wrong proposal would put a value where nobody looks for it. Source goes to the deal and to its person (live, 28 September 2026). */
const DEAL = 'opportunity', WHO = 'contact', EITHER = 'either', FIELD_OF = {
  'opportunity name': [DEAL, /^opportunityName$/i], pipeline: [DEAL, /^pipeline(Id|Name)?$/i], stage: [DEAL, /stage/i], status: [DEAL, /status/i], 'lead value': [DEAL, /monetaryValue|leadValue/i], 'contact id': [DEAL, /contactId/i],
  'first name': [WHO, /first.?name/i], 'last name': [WHO, /last.?name/i], 'full name': [WHO, /full.?name|^name$/i], phone: [WHO, /^phone/i], email: [WHO, /^email/i],
  source: [EITHER, /source/i], notes: [EITHER, /notes?$/i], tags: [EITHER, /tags?$/i],
};
const cellOf = (v) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
/** Deals for people who are there already (Contact ID alone), or deals that bring their person along. */
export const withPeople = (rows) => PERSON.some((c) => column(rows, c).some(Boolean));

/** What each row must hold, said before anything goes out. */
export function faultInDeals(rows) {
  const row = (l, bad) => l.findIndex(bad) + 2, count = rows.length - 1, cells = (c) => { const l = column(rows, c); return l.length ? l : Array(count).fill(''); };
  if (at(rows, 'Opportunity ID') >= 0) return 'the file has a column Opportunity ID, and this tool only makes new deals: take the column out';
  for (const c of ['Opportunity Name', 'Pipeline', 'Stage']) { const i = row(cells(c), (v) => !v); if (i > 1) return `row ${i} has nothing under ${c}`; }
  const state = row(cells('Status'), (v) => v !== '' && !STATES.includes(small(v))); if (state > 1) return `row ${state} has a status that HighLevel does not know (${STATES.join(', ')})`;
  const worth = row(cells('Lead Value'), (v) => v !== '' && !/^\d+(\.\d+)?$/.test(v)); if (worth > 1) return `row ${worth} has no plain number under Lead Value (write 1500 or 1500.50, without a sign for the money and without a comma)`;
  const mail = row(cells('Email'), (v) => v !== '' && !MAIL.test(v)); if (mail > 1) return `row ${mail} has something under Email that is no address`;
  const ids = cells('Contact ID'), odd = row(ids, (v) => v !== '' && !SAFE_ID.test(v)); if (odd > 1) return `row ${odd} has something under Contact ID that is no id`;
  if (ids.some(Boolean) && withPeople(rows)) return 'the file names its people in two ways, by Contact ID and by name, phone or email: HighLevel would make people new who are there already. Take the columns of the person out, or the column Contact ID (two files when you need both)';
  const people = PERSON.map(cells), alone = row(ids, (v, i) => !v && !people.some((l) => l[i])); if (alone > 1) return `row ${alone} names no person: a deal needs a Contact ID, or a name, a phone number or an e-mail address`;
  return null;
}
/** What the user has to know before the yes. */
export function dealsBefore(rows) {
  const some = (c) => [...new Set(column(rows, c).filter(Boolean))], people = withPeople(rows), worth = column(rows, 'Lead Value').reduce((sum, v) => sum + (Number(v) || 0), 0);
  return { deals: rows.length - 1, value: Math.round(worth * 100) / 100, pipelines: some('Pipeline').slice(0, 20), stages: some('Stage').slice(0, 30), contacts: people ? 'made from the file' : 'the ones that the column Contact ID names',
    whatHappens: `Each row becomes a new deal${people ? ', and its person becomes a contact. Nobody measured what HighLevel does with a person who is a contact already: look for doubles after it' : ''}. Workflows that wait for a new deal${people ? ', a new contact' : ''} or a new tag start, and they can send messages. Bring in only people who agreed to hear from the business.` };
}

/** The bytes into HighLevel's file store. → the path that the import asks for, or null. */
async function intoTheStore({ gwJwt, loc, csv, cache, fetchImpl }) {
  const idToken = await getIdToken({ gwJwt, locationId: loc, cache, fetchImpl }), filePath = `location/${loc}/bulk-import/${randomUUID()}`;
  const res = await fetchImpl(`${STORE}?name=${e(filePath)}`, { method: 'POST', redirect: 'error', headers: { authorization: `Firebase ${idToken}`, 'content-type': 'text/csv' }, body: Buffer.from(csv, 'utf8') });
  if (!res.ok) return { status: res.status };
  const said = await res.json().catch(() => ({})); return said?.name === filePath ? { filePath } : { status: `${res.status}, and another place than the one that was asked for` };
}
const day = (d) => d.toISOString().slice(0, 19).replace('T', ' ');
const SIGNED = new Map();

/** The deals of a file: names checked, the file sent, its columns tied to the fields as HighLevel proposes, started, and then asked how far it is. */
export async function bringDeals({ gw, ai, loc, about, rows, wait, fetchImpl = fetch, cache = SIGNED, now = () => new Date() }) {
  // A pipeline or a stage that the account does not have: said before anything goes out.
  const p = await gw.call('GET', `/opportunities/pipelines?locationId=${e(loc)}`); if (!p.ok) return fromHttp(p.status, p.json);
  const have = p.json?.pipelines; if (!Array.isArray(have)) return fail(CODES.ENGINE_ABORT, 'HighLevel did not say which pipelines the sub-account has. Nothing was sent.', 'Try again.');
  const lines = column(rows, 'Pipeline'), steps = column(rows, 'Stage'), clean = rows.map((r) => r.map((v) => String(v ?? '').trim())), put_ = (i, name, v) => { const k = at(rows, name); if (k >= 0) clean[i][k] = v; };
  for (const [i, line] of lines.entries()) {
    const same = have.filter((x) => small(x?.name) === small(line)); if (same.length !== 1) return no(`row ${i + 2}: the sub-account has ${same.length ? 'more than one pipeline' : 'no pipeline'} with the name "${line}". Nothing was sent.`, `Pipelines: ${have.map((x) => x?.name).join(', ')}.`);
    const stages = Array.isArray(same[0].stages) ? same[0].stages : [], step = stages.filter((s) => small(s?.name) === small(steps[i])); if (step.length !== 1) return no(`row ${i + 2}: the pipeline "${line}" has ${step.length ? 'more than one stage' : 'no stage'} "${steps[i]}". Nothing was sent.`, `Its stages: ${stages.map((s) => s?.name).join(', ')}.`);
    // The file goes out with the names as the account writes them, and with each cell in clean quotes.
    put_(i + 1, 'Pipeline', String(same[0].name)); put_(i + 1, 'Stage', String(step[0].name)); if (column(rows, 'Status')[i]) put_(i + 1, 'Status', small(column(rows, 'Status')[i]));
  }
  const csv = clean.map((r) => r.map(cellOf).join(',')).join('\n');
  const put = await intoTheStore({ gwJwt: gw, loc, csv, cache, fetchImpl }); if (!put.filePath) return fail(CODES.ENGINE_ABORT, `The file store of HighLevel did not take the file (HTTP ${put.status}). No deal was made.`, 'Try again later, or import the file in HighLevel (Opportunities, Import).');
  const people = withPeople(rows), documentType = people ? 'contact_opportunity' : 'opportunity';
  const first = await ai.call('POST', IMPORT, { step: 1, filePath: put.filePath, locationId: loc, documentType, customObjectKey: null }); if (!first.ok) return fromHttp(first.status, first.json);
  const said = first.json?.data?.importRequestId ? first.json.data : first.json ?? {}, id = said.importRequestId, heads = Array.isArray(said.fileData) ? said.fileData : [];
  if (typeof id !== 'string' || !SAFE_ID.test(id) || !heads.length) return fail(CODES.ENGINE_ABORT, 'HighLevel took the file and did not say how it reads it. No deal was made.', 'Try again once. If it stays so, import the file in HighLevel.');
  const keyMap = {}, tied = new Map(), taken = new Map();
  for (const h of heads) if (h?.column && h.documentType) { (keyMap[h.documentType] ??= {})[h.fileColumn] = h.column; const c = small(h.fileColumn), to = `${h.documentType}.${h.column}`; tied.set(c, [...(tied.get(c) ?? []), { side: h.documentType, field: h.column }]); taken.set(to, [...(taken.get(to) ?? []), h.fileColumn]); }
  const used = rows[0].filter((c) => column(rows, c).some(Boolean)), aims = (c) => tied.get(small(c)) ?? [], sides = people ? [DEAL, WHO] : [DEAL], right = (c, t) => { const [side, field] = FIELD_OF[small(c)]; return sides.includes(t.side) && (side === EITHER || t.side === side) && field.test(t.field); };
  const astray = used.filter((c) => FIELD_OF[small(c)] && aims(c).some((t) => !right(c, t))).map((c) => `${c} → ${aims(c).map((t) => `${t.field} of the ${t.side === WHO ? 'person' : 'deal'}`).join(' and ')}`), lost = used.filter((c) => FIELD_OF[small(c)] && !aims(c).length), double = [...taken].filter(([, l]) => new Set(l.map(small)).size > 1).map(([to, l]) => `${l.join(' and ')} → ${to}`);
  if (astray.length || lost.length || double.length) return no(`HighLevel would put columns of the file into the wrong field, or into none: ${[...astray, ...lost.map((c) => `${c} → nowhere`), ...double].join('; ')}. No deal was made.`, 'Name the columns as in the sample file, take the column out, or import the file in HighLevel and set the fields by hand.');
  const nowhere = used.filter((c) => !tied.has(small(c))), began = now(), importName = `deals-${id.slice(-6)}-${day(began).replace(/[ :]/g, '_')}`;
  const start = { value: null, threw: false, error: null }; try { start.value = await ai.call('POST', IMPORT, { step: 2, importRequestId: id, locationId: loc, documentType, customObjectKey: null, notUpdateEmptyValuesList: [], keyMap, importName, createSmartList: false, conflictResolution: { ...(people ? { contact: { type: 'CREATE' } } : {}), opportunity: { type: 'CREATE' } }, tags: [], validateEmail: false }); } catch (error) { start.threw = true; start.error = error; }
  // An answer that is lost or that is a fault of the server does not say that nothing happened: the list of the imports has to say it.
  const status = start.value?.status, unsure = isUncertainWrite(start) || status === 408; if (unsure) markJudged(start); else if (start.threw) throw start.error; else if (!start.value.ok) return fromHttp(status, start.value.json);
  const more = { importId: id, importName, columnsGoTo: Object.fromEntries(used.filter((c) => aims(c).length).map((c) => [c, aims(c).map((t) => `${t.field} (${t.side === WHO ? 'person' : 'deal'})`).join(', ')])), ...(nowhere.length ? { columnsThatGoNowhere: nowhere } : {}) }, list = { locationId: loc, opType: ['bulk-import-external', 'bulk-import-v2'], limit: 20, from: day(new Date(began.getTime() - 864e5)), to: day(new Date(began.getTime() + 864e5)), timezone: 'UTC', startAfter: null, status: null };
  let job = null;
  for (let i = 0; i < TIMES; i += 1) {
    // A look that finds no answer says nothing about the import: it counts as "not shown".
    const a = await ai.call('POST', `${IMPORT}/external/fetch`, list).catch(() => null), all = a?.ok ? [a.json?.list, a.json?.data?.list, a.json?.data, a.json?.requests, a.json].find(Array.isArray) ?? [] : [];
    job = all.find((x) => x?.importId === id || x?.opSpecs?.importId === id || x?.title === importName) ?? job; if (/^(complete|completed|failed|error|cancell?ed)$/i.test(String(job?.status ?? ''))) break; await wait(PAUSE);
  }
  if (unsure && !job) return fail(CODES.VERIFY_UNCLEAR, `HighLevel did not say if it started the import (${status ? `HTTP ${status}` : 'no answer'}), and its list of the imports does not show it yet. The import may have started. (import ${id}, ${importName})`, 'Do NOT send the file again. Look at the list of the imports in HighLevel (Settings, Import data), and after ten minutes at the deals of the pipeline. Only when both show nothing did it not start.');
  const s = job?.stats ?? {}, sum = (o) => Object.values(o && typeof o === 'object' ? o : {}).reduce((n, v) => n + (Number(v) || 0), 0), made = sum(s.success), bad = sum(s.error), state = job?.status ?? null, numbers = { state, ...(job ? { recordsMade: made, recordsFailed: bad } : {}) };
  if (/^(failed|error|cancell?ed)$/i.test(String(state)) || bad) return fail(CODES.ENGINE_ABORT, `HighLevel took the file, and the import did not end well: the state is "${state}", ${made} records were made, ${bad} failed. (import ${id})`, 'Do not send the whole file again: some deals can be there already. Read the deals of the pipeline first.');
  const wanted = (rows.length - 1) * (people ? 2 : 1);
  if (/^completed?$/i.test(String(state)) && made === wanted) return ok({ imported: true, finished: true, ...about, ...more, ...numbers, note: `HighLevel says that it is through and counts ${made} new records${people ? ' (deals and contacts together)' : ''}. Read the deals of the pipeline to see them.` });
  return ok({ imported: null, finished: /^completed?$/i.test(String(state)), ...about, ...more, ...numbers, note: `${/^completed?$/i.test(String(state)) ? `HighLevel says that it is through, but it counts ${made} new records and the file asks for ${wanted}` : 'The import has started. A small file was in after about half a minute once, and after seven minutes another time'}. Do not send the file again: read the deals of the pipeline (now, and once more after ten minutes). HighLevel shows the import under Settings, Import data.` });
}
