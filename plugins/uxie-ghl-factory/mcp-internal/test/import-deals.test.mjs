import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeImportTools } from '../core/import-tools.mjs';
import { bringDeals } from '../core/import-deals.mjs';

// The kind "deals" of import_csv against a fake HighLevel. Every value is invented.
const LOC = 'FAKELOC0001', HEAD = 'Opportunity Name,Pipeline,Stage,Status,Lead Value,Full Name,Email', FILE = `${HEAD}\nRoof,Sales,New,open,1500,Ann Lee,ann@example.com\nWindows,sales,Closing,won,20.5,Bob Ray,`;
const FIELDS = { 'Opportunity Name': ['opportunityName', 'opportunity'], Pipeline: ['pipeline', 'opportunity'], Stage: ['pipelineStage', 'opportunity'], Status: ['status', 'opportunity'], 'Lead Value': ['monetaryValue', 'opportunity'], 'Contact ID': ['contactId', 'opportunity'], 'Full Name': ['name', 'contact'], Email: ['email', 'contact'], Source: ['source', 'contact'] };
const world = ({ fields = FIELDS, job = { status: 'complete', stats: { success: { created: 4 }, error: {} } }, refuse, store = 200, elsewhere = false, named = 'importId', start, deaf = false } = {}) => {
  const calls = [], puts = []; let head = [];
  const gwOf = (rail) => ({ call: async (method, path, body) => {
    calls.push({ rail, method, path, body }); if (refuse?.test(`${method} ${path} ${body?.step ?? ''}`)) return { ok: false, status: 422, json: { message: 'no' } };
    if (path.startsWith('/oauth/2/')) return { ok: true, status: 200, json: { token: 'made-up-custom' } };
    if (path.startsWith('/opportunities/pipelines')) return { ok: true, status: 200, json: { pipelines: [{ name: 'Sales', stages: [{ name: 'New' }, { name: 'Closing' }] }, { name: 'Twice', stages: [{ name: 'New' }] }, { name: 'Twice', stages: [{ name: 'New' }] }] } };
    if (body?.step === 1) return { ok: true, status: 201, json: { importRequestId: 'FAKEIMPORT1', properties: [], fileData: head.map((c) => ({ fileColumn: c, column: fields[c]?.[0] ?? null, documentType: fields[c]?.[1] ?? null })) } };
    if (body?.step === 2) { if (start === 'gone') throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); return start ? { ok: false, status: start, json: {} } : { ok: true, status: 201, json: {} }; }
    if (deaf) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
    return { ok: true, status: 200, json: { clickhouse: false, traceId: 'FAKETRACE', list: [{ importId: 'FAKEOTHER', status: 'failed' }, ...(job ? [{ [named]: named === 'title' ? calls.find((c) => c.body?.step === 2).body.importName : 'FAKEIMPORT1', ...job }] : [])] } };
  } });
  const fetchImpl = async (url, o) => {
    if (String(url).includes('identitytoolkit')) return new Response(JSON.stringify({ idToken: 'made-up-id', expiresIn: '3600' }));
    puts.push({ url: String(url), ...o }); head = String(o.body).split('\n')[0].split(','); return new Response(JSON.stringify({ name: elsewhere ? 'other/place' : new URL(url).searchParams.get('name') }), { status: store });
  };
  const tool = makeImportTools({ describe: (_, t) => t, schema: (x) => x, guard: async (go) => go(), wait: async () => {}, fetchImpl })[0];
  return { calls, puts, gwOf, fetchImpl, run: (args = {}) => tool.handler({ locationId: LOC, kind: 'deals', csv: FILE, confirm: true, ...args }, { state: {}, makeGw: ({ rail }) => gwOf(rail) }) };
};
const steps = (w) => w.calls.filter((c) => c.path === '/bulk-actions/import').map((c) => c.body);

test('without confirm nothing leaves this computer, and the user sees what will happen', async () => {
  const w = world(), r = await w.run({ confirm: false }); assert.equal(w.calls.length + w.puts.length, 0); assert.deepEqual([r.data.preview, r.data.deals, r.data.value, r.data.pipelines, r.data.stages], [true, 2, 1520.5, ['Sales', 'sales'], ['New', 'Closing']]); assert.match(r.data.whatHappens, /becomes a contact.*Workflows.*can send messages/s);
});
test('with confirm: the names, the file, the fields, the start, and what HighLevel counts', async () => {
  const w = world(), r = await w.run(); assert.deepEqual([r.ok, r.data.imported, r.data.finished, r.data.recordsMade, r.data.importId], [true, true, true, 4, 'FAKEIMPORT1']);
  assert.equal(w.puts.length, 1); const put = w.puts[0], place = new URL(put.url).searchParams.get('name'); assert.match(put.url, /^https:\/\/firebasestorage\.googleapis\.com\/v0\/b\/highlevel-backend\.appspot\.com\/o\?name=/); assert.match(place, new RegExp(`^location/${LOC}/bulk-import/[0-9a-f-]{36}$`)); assert.equal(put.headers.authorization, 'Firebase made-up-id'); assert.equal(put.redirect, 'error'); assert.equal(String(put.body), FILE.replace('Windows,sales', 'Windows,Sales'), 'the names go out as the account writes them'); assert.deepEqual(r.data.columnsGoTo, { 'Opportunity Name': 'opportunityName (deal)', Pipeline: 'pipeline (deal)', Stage: 'pipelineStage (deal)', Status: 'status (deal)', 'Lead Value': 'monetaryValue (deal)', 'Full Name': 'name (person)', Email: 'email (person)' });
  const [one, two] = steps(w); assert.deepEqual(one, { step: 1, filePath: place, locationId: LOC, documentType: 'contact_opportunity', customObjectKey: null });
  assert.deepEqual(two.keyMap, { opportunity: { 'Opportunity Name': 'opportunityName', Pipeline: 'pipeline', Stage: 'pipelineStage', Status: 'status', 'Lead Value': 'monetaryValue' }, contact: { 'Full Name': 'name', Email: 'email' } });
  assert.deepEqual(two.conflictResolution, { contact: { type: 'CREATE' }, opportunity: { type: 'CREATE' } }); assert.deepEqual([two.createSmartList, two.validateEmail, two.tags, 'campaignOrWorkflow' in two], [false, false, [], false]);
  assert.ok(w.calls.filter((c) => c.path.startsWith('/bulk-actions')).every((c) => c.rail === 'ai')); assert.ok(!JSON.stringify(r).includes('made-up'), 'no sign-in in the answer');
  assert.equal((await world({ named: 'title' }).run()).data.imported, true, 'the job is also known by its name');
});
test('deals for people who are there already go without the people', async () => {
  const w = world({ job: { status: 'complete', stats: { success: { created: 1 } } } }), r = await w.run({ csv: 'Opportunity Name,Pipeline,Stage,Contact ID\nRoof,Sales,New,FAKECONTACT1' }); assert.equal(r.data.imported, true); const [one, two] = steps(w); assert.equal(one.documentType, 'opportunity'); assert.deepEqual(two.conflictResolution, { opportunity: { type: 'CREATE' } }); assert.equal(two.keyMap.opportunity['Contact ID'], 'contactId');
});
test('a fault of the file stops it before anything goes out', async () => {
  const bad = (row, head = HEAD) => `${head}\n${row}`;
  for (const [csv, why] of [[bad(',Sales,New,open,1,Ann,'), /row 2 has nothing under Opportunity Name/], [bad('A,Sales,New,maybe,1,Ann,'), /status/], [bad('A,Sales,New,open,$5,Ann,'), /plain number/], [bad('A,Sales,New,open,1,,'), /names no person/], [bad('A,Sales,New,open,1,Ann,nobody'), /no address/], [bad('A,Sales,New,../x', 'Opportunity Name,Pipeline,Stage,Contact ID'), /no id/], [bad('A,Sales,New,Ann,X1', 'Opportunity Name,Pipeline,Stage,Full Name,Opportunity ID'), /only makes new deals/], ['Opportunity Name,Pipeline\nA,Sales', /Stage/], [bad('Roof,Sales,New,PERSON00001,Ann Lee,555-0100', 'Opportunity Name,Pipeline,Stage,Contact ID,Full Name,Phone'), /two ways/], [bad('Roof,Sales,New,PERSON00001,\nDoor,Sales,New,,Bob', 'Opportunity Name,Pipeline,Stage,Contact ID,Full Name'), /two ways/]]) {
    const w = world(), r = await w.run({ csv }); assert.equal(r.ok, false, csv); assert.match(r.detail, why); assert.equal(w.calls.length + w.puts.length, 0);
  }
});
test('a pipeline or a stage that the account does not have: the file stays here', async () => {
  for (const [line, why] of [['A,Buy,New', /no pipeline.*"Buy"/], ['A,Twice,New', /more than one pipeline/], ['A,Sales,Old', /no stage "Old"/]]) { const w = world(), r = await w.run({ csv: `Opportunity Name,Pipeline,Stage,Full Name\n${line},Ann` }); assert.equal(r.ok, false); assert.match(r.detail, why); assert.equal(w.puts.length + steps(w).length, 0); }
  assert.equal((await world({ refuse: /pipelines/ }).run()).ok, false);
});
test('a wrong or a missing field stops the import before its start; a column that HighLevel does not know is named', async () => {
  for (const fields of [{ ...FIELDS, Email: ['phone', 'contact'] }, { ...FIELDS, Stage: [null, null] }]) { const w = world({ fields }), r = await w.run(); assert.equal(r.ok, false); assert.match(r.detail, /wrong field, or into none/); assert.equal(steps(w).length, 1); }
  const r = await world().run({ csv: `${HEAD},Colour\nA,Sales,New,open,1,Ann,,red\nB,Sales,New,open,1,Bob,,blue` }); assert.deepEqual(r.data.columnsThatGoNowhere, ['Colour']);
});
test('no success without HighLevel\'s own word for it', async () => {
  for (const how of [{ store: 403 }, { elsewhere: true }]) { const w = world(how), r = await w.run(); assert.equal(r.ok, false); assert.equal(steps(w).length, 0); }
  for (const refuse of [/import 1/, /import 2/]) assert.equal((await world({ refuse }).run()).ok, false);
  for (const job of [{ status: 'failed', stats: {} }, { status: 'complete', stats: { success: { created: 2 }, error: { invalid: 2 } } }]) { const r = await world({ job }).run(); assert.equal(r.ok, false); assert.match(r.detail + r.remediation, /Do not send the whole file again|did not end well/); }
  for (const job of [null, { status: 'processing', stats: { success: { created: 1 } } }, { status: 'complete', stats: { success: { created: 3 } } }]) { const r = await world({ job }).run(); assert.equal(r.data.imported, null); assert.match(r.data.note, /Do not send the file again/); }
});
test('the sign-in goes to the one address of the file store only', async () => { const w = world(); await w.run(); assert.ok(w.puts.every((p) => new URL(p.url).host === 'firebasestorage.googleapis.com')); assert.ok(!w.calls.some((c) => JSON.stringify(c).includes('made-up-id'))); assert.equal(typeof bringDeals, 'function'); });
test('the side of a column counts too, and two columns never go into one field', async () => {
  const more = (head, row) => ({ csv: `${HEAD},${head}\nA,Sales,New,open,1,Ann,,${row}` });
  for (const [fields, args, why] of [[{ ...FIELDS, 'Full Name': ['name', 'opportunity'] }, {}, /Full Name → name of the deal/], [{ ...FIELDS, Notes: ['email', 'contact'] }, more('Notes', 'calm'), /Notes → email of the person/], [{ ...FIELDS, Tags: ['tags', 'business'] }, more('Tags', 'x'), /Tags → tags/], [{ ...FIELDS, Nick: ['name', 'contact'] }, more('Nick', 'An'), /Full Name and Nick → contact\.name/]]) { const w = world({ fields }), r = await w.run(args); assert.equal(r.ok, false); assert.match(r.detail, why); assert.equal(steps(w).length, 1); }
  const w = world({ fields: { ...FIELDS, Notes: ['notes', 'opportunity'], Tags: ['tags', 'contact'] }, job: { status: 'complete', stats: { success: { created: 2 } } } }), r = await w.run(more('Notes,Tags', 'calm,blue')); assert.equal(r.data.imported, true);
});
test('cells go out in clean quotes', async () => { const w = world({ job: null }); await w.run({ csv: `${HEAD}\n"Roof, ""big""",Sales,New,OPEN,1,Ann "A" Lee,` }); assert.equal(String(w.puts[0].body), `${HEAD}\n"Roof, ""big""",Sales,New,open,1,"Ann ""A"" Lee",`); });
test('no answer to the start: the list of the imports decides, and nobody sends the file again', async () => {
  for (const start of [504, 500, 408, 'gone']) {
    const seen = await world({ start }).run(); assert.deepEqual([seen.ok, seen.data?.imported], [true, true], `${start}: the list shows it`);
    const w = world({ start, job: null }), r = await w.run(); assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.match(r.detail, /may have started/); assert.match(r.remediation, /Do NOT send the file again.*after ten minutes/); assert.equal(steps(w).length, 2, 'the start goes out once');
  }
  const no = await world({ start: 422 }).run(); assert.equal(no.ok, false); assert.doesNotMatch(no.detail, /may have started/);
});
test('the net around every write keeps this answer', async () => {
  const { TOOLS } = await import('./helpers/tools.mjs'), t = TOOLS.find((x) => x.name === 'import_csv'); assert.ok(t);
  const { WRITE_RULES } = await import('../core/write-rules.mjs'), { honestWriteTool } = await import('../core/honest-writes.mjs'); const w = world({ start: 504, job: null });
  const inner = makeImportTools({ describe: (_, x) => x, schema: (x) => x, guard: async (go) => go(), wait: async () => {}, fetchImpl: w.fetchImpl })[0], r = await honestWriteTool(inner, WRITE_RULES).handler({ locationId: LOC, kind: 'deals', csv: FILE, confirm: true }, { state: {}, makeGw: ({ rail }) => w.gwOf(rail) });
  assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.match(r.remediation, /Do NOT send the file again/);
});
test('a look at the list that finds no answer never ends in "try again"', async () => {
  const lost = world({ start: 'gone', deaf: true }), r = await lost.run(); assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.match(r.remediation, /Do NOT send the file again/); assert.equal(steps(lost).length, 2);
  const taken = world({ deaf: true }), s = await taken.run(); assert.deepEqual([s.ok, s.data.imported, s.data.finished], [true, null, false]); assert.match(s.data.note, /has started.*Do not send the file again/s); assert.equal(steps(taken).length, 2);
});
