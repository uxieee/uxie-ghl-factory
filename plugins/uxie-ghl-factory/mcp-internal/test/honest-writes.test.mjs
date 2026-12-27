// Every write tool answers one of three things after a 5xx or a lost connection: saved, not saved, or unclear with the
// read to do. The first tests are the permanent table: a new write tool without a row in core/write-rules.mjs fails here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TOOLS } from './helpers/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { honestWriteTool, created, changed, watched, route } from '../core/honest-writes.mjs';
import { afterUncertainWrite } from '../core/read-back.mjs';
import { fail } from '../core/errors.mjs';

const LOC = 'L'.repeat(20);
const ID = (letter) => letter.repeat(20);
const quick = { rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, sleep: async () => {} };
const byName = new Map(TOOLS.map((t) => [t.name, t]));
const writesOf = (t) => (t.capabilities ?? []).filter((c) => c.method !== 'GET');
const writeTools = TOOLS.filter((t) => t.name === 'raw_request' || (!t.readOnly && writesOf(t).length));

// ---- the table ----

test('every write tool has a row in write-rules.mjs, and every row is a write tool', () => {
  assert.deepEqual(writeTools.map((t) => t.name).filter((n) => !WRITE_RULES[n]), [], 'no row: the tool can call a saved change "failed"');
  assert.deepEqual(Object.keys(WRITE_RULES).filter((n) => !writeTools.some((t) => t.name === n)), []);
});

test('the net is under every write tool; the exceptions are these, each with its reason', () => {
  const alone = Object.entries(WRITE_RULES).filter(([, r]) => r.leaveAlone);
  assert.deepEqual(alone.map(([n]) => n).sort(), ['get_account_workflow_overview', 'get_studio_preview']);
  for (const [name, r] of alone) assert.ok(r.leaveAlone.length > 20, name);
  for (const t of writeTools) assert.equal(typeof t.handler.inner, WRITE_RULES[t.name].leaveAlone ? 'undefined' : 'function', t.name);
});

test('these tools make no read of their own after an uncertain write, each with its reason; they answer "unclear"', () => {
  const unread = Object.entries(WRITE_RULES).filter(([, r]) => typeof r.noRead === 'string');
  assert.deepEqual(unread.map(([n]) => n).sort(), ['add_file_to_knowledge_base', 'answer_studio_question', 'attach_file_to_field', 'cancel_studio_generation', 'create_studio_agent', 'declare_ab_test_winner', 'generate_studio_site',
    'import_csv', 'manage_internal_chat', 'push_snapshot', 'raw_request', 'refresh_snapshot', 'set_studio_secrets', 'test_custom_code', 'upload_file_to_place', 'upload_media_file']);
});

test('every write route of a tool is explained: a rule, a read, or a reason why no read is made', () => {
  for (const t of writeTools) {
    const r = WRITE_RULES[t.name];
    if (r.leaveAlone || r.inTool || typeof r.noRead === 'string' || r.noRead?.['*']) continue;
    for (const c of writesOf(t)) {
      const call = `${c.method} ${c.path}`;
      const why = r.writes?.some((w) => w.on.test(call)) || r.reads?.some((p) => route(p).test(call)) || Object.keys(r.noRead ?? {}).includes(call);
      assert.ok(why, `${t.name}: ${call} has no rule`);
    }
    for (const w of r.writes ?? []) assert.ok(writesOf(t).some((c) => w.on.test(`${c.method} ${c.path}`)), `${t.name}: the rule ${w.on} fits no route of the tool`);
  }
});

// Enough arguments for `next` of every tool.
const ARGS = { templateId: 'TPL1', locationId: LOC, workflowId: ID('w'), agentId: ID('a'), contactId: ID('c'), conversationId: ID('v'), stepId: ID('s'), triggerId: ID('t'), offerId: ID('o'), quizId: ID('q'),
  projectId: ID('p'), messageId: ID('m'), formId: ID('f'), funnelId: ID('d'), snapshotId: ID('n'), calendarId: ID('k'), eventId: ID('e'), scheduleId: ID('h'), userId: ID('u'), serviceId: ID('r'),
  blogId: ID('b'), postId: ID('i'), kind: 'category', name: 'TEST-X', newName: 'TEST-X', workflowIds: [ID('w')], renames: [{ workflowId: ID('w'), newName: 'x' }], targetLocationId: LOC,
  spec: { name: 'TEST-X' }, text: 'hello', path: '/calendars/x', method: 'PUT', model: 'contact' };

test('the read that each row names is a real tool, and its arguments pass that tool\'s own check', () => {
  for (const [name, r] of Object.entries(WRITE_RULES)) {
    if (r.leaveAlone) continue;
    if (r.next === null) { assert.ok(r.noRead.length > 40, `${name}: why no read shows it`); continue; }
    for (const data of [{}, { workflowId: ID('w'), productId: ID('p') }]) {
      const { tool, args } = r.next(ARGS, data);
      const target = byName.get(tool);
      assert.ok(target, `${name} names ${tool}`);
      const schema = typeof target.inputSchema.safeParse === 'function' ? target.inputSchema : z.object(target.inputSchema).strict();
      const parsed = schema.safeParse(args);
      assert.ok(parsed.success, `${name} → ${tool} ${JSON.stringify(args)}: ${parsed.error?.message}`);
      assert.deepEqual(Object.keys(args).filter((k) => !(k in (target.inputSchema.shape ?? target.inputSchema))), [], `${name} → ${tool}`);
    }
  }
});

test('the reads that need a switch have it on: without it they show nothing of the change', () => {
  const next = (name, data = {}) => WRITE_RULES[name].next(ARGS, data);
  assert.deepEqual(next('create_funnel'), { tool: 'find_ghl_site', args: { locationId: LOC, list: true, search: 'TEST-X' } });
  assert.deepEqual(next('edit_redirects'), { tool: 'find_ghl_site', args: { locationId: LOC, includeRedirects: true } });
  assert.deepEqual(next('build_workflow'), { tool: 'list_workflows', args: { locationId: LOC, search: 'TEST-X' } });
  assert.deepEqual(next('build_workflow', { wid: 'W9' }), { tool: 'get_workflow_digest', args: { locationId: LOC, workflowId: 'W9' } });
  assert.match(next('create_custom_field_folder').args.path, /model=contact/); assert.match(WRITE_RULES.create_custom_field_folder.next({ locationId: LOC }, {}).args.path, /model=contact/);
});

test('raw_request: a POST that the catalogue knows as a read is not a write that can be lost', async () => {
  const gw = { call: async () => ({ ok: false, status: 503, json: {} }) };
  const go = (path) => byName.get('raw_request').handler({ locationId: LOC, method: 'POST', path, body: { a: 1 }, confirm: true }, { ...quick, state: { allowedLocations: new Set([LOC]) }, makeGw: () => gw });
  assert.equal((await go('/workflows/es/search')).code, 'HTTP_503'); assert.equal((await go('/calendars/x')).code, 'VERIFY_UNCLEAR');
});

test('no tool under the net can say "failed" after a 503 or a lost connection, whatever its own code answers', async () => {
  for (const [name, rule] of Object.entries(WRITE_RULES)) {
    if (rule.leaveAlone) continue;
    for (const lost of [false, true]) {
      const tool = honestWriteTool({ name, handler: async (args, deps) => {
        const gw = deps.makeGw({});
        try { const w = await gw.call('POST', '/not/a/known/route', {}); return fail(`HTTP_${w.status}`, 'upstream returned 503', 'Try again.'); } catch (e) { return fail('ENGINE_ABORT', e.message, 'Try again.'); }
      } }, WRITE_RULES);
      const r = await tool.handler(ARGS, { ...quick, makeGw: () => ({ call: async () => { if (lost) throw new Error('fetch failed'); return { ok: false, status: 503, json: {} }; } }) });
      assert.equal(r.code, 'VERIFY_UNCLEAR', name);
      if (rule.next === null) assert.match(r.remediation, /^No tool can read this\. .*Do not send the write again before it\.$/, name);
      else { assert.match(r.remediation, /^Read first: \w+ \{.*\}\. Do not send the write again before it\.$/, name); assert.ok(r.data.nextRead?.tool, name); }
      assert.equal(r.data.writeError.code, lost ? 'ENGINE_ABORT' : 'HTTP_503', name);
    }
  }
});

test('an accepted write, and a refusal, go through unchanged', async () => {
  for (const status of [200, 422]) {
    const answer = { ok: status < 300, code: 'X', data: { a: 1 } };
    const tool = honestWriteTool({ name: 'update_calendar', handler: async (_, deps) => { await deps.makeGw().call('PUT', `/calendars/${ID('k')}`, {}); return answer; } }, WRITE_RULES);
    assert.equal(await tool.handler(ARGS, { ...quick, makeGw: () => ({ call: async () => ({ ok: status < 300, status, json: {} }) }) }), answer);
  }
});

test('a write that the tool itself judged with the read-back helper is left alone', async () => {
  const own = { ok: false, code: 'VERIFY_FAILED', data: { answer: 'not-saved' } };
  const tool = honestWriteTool({ name: 'edit_funnel', handler: async (_, deps) => {
    const write = { value: await deps.makeGw().call('PUT', '/x', {}), threw: false };
    await afterUncertainWrite({ write, readBack: { read: async () => 1, saved: () => false, before: 1, delays: [0, 0] } });
    return own;
  } }, WRITE_RULES);
  assert.equal(await tool.handler(ARGS, { ...quick, makeGw: () => ({ call: async () => ({ ok: false, status: 503, json: {} }) }) }), own);
});

// ---- the rules ----

/** One tool with one change rule over a stored object; `after` is what the write does before it answers 503. */
async function change({ before, body, after, verified = false, rule = { on: 'PUT /things/{id}', again: '/things/{id}' }, method = 'PUT' }) {
  let stored = before;
  const sent = [];
  const tool = honestWriteTool({ name: 't', handler: async (_, deps) => {
    const gw = deps.makeGw();
    await gw.call('GET', '/things/A1');
    const w = await gw.call(method, '/things/A1', body);
    if (!w.ok) return fail(`HTTP_${w.status}`, 'upstream returned 503', 'Try again.');
    return { ok: true, data: { applied: verified } };
  } }, { t: { next: () => ({ tool: 'get_calendar', args: {} }), writes: [changed(rule)] } });
  const result = await tool.handler({}, { ...quick, makeGw: () => ({ call: async (m, path, b) => {
    if (m === 'GET') return stored === null ? { ok: false, status: 404, json: {} } : { ok: true, status: 200, json: structuredClone(stored) };
    sent.push(b); stored = after; return { ok: false, status: 503, json: {} };
  } }) });
  return { result, sent };
}

test('a change: saved when a read shows it, not saved when nothing moved, unclear when something else moved', async () => {
  const before = { id: 'A1', name: 'Old', slots: 3, v: 1 };
  const yes = await change({ before, body: { name: 'New' }, after: { ...before, name: 'New', v: 2 }, verified: true });
  assert.equal(yes.result.data.answer, 'saved');
  assert.equal(yes.result.data.writeAnswer, 503);
  assert.equal(yes.sent.length, 1);
  const no = await change({ before, body: { name: 'New' }, after: before });
  assert.equal(no.result.code, 'VERIFY_FAILED');
  assert.equal(no.result.data.answer, 'not-saved');
  const other = await change({ before, body: { name: 'New' }, after: { ...before, slots: 4, v: 2 } });
  assert.equal(other.result.code, 'VERIFY_UNCLEAR');
});

test('a change that only takes something away is not "saved" while the old value is still there', async () => {
  const before = { id: 'A1', tags: ['one', 'two'], rules: { a: 1, b: 2 } };
  for (const body of [{ tags: ['one'] }, { rules: { a: 1 } }]) {
    assert.equal((await change({ before, body, after: before })).result.data.answer, 'not-saved', JSON.stringify(body));
    assert.equal((await change({ before, body, after: { ...before, ...body }, verified: true })).result.data.answer, 'saved', JSON.stringify(body));
  }
  // A value that HighLevel adds by itself was not there before: it does not count.
  assert.equal((await change({ before, body: { rules: { a: 5 } }, after: { ...before, rules: { a: 5, addedByHighLevel: true } }, verified: true })).result.data.answer, 'saved');
});

test('a read that does not show the field cannot prove "not saved"', async () => {
  const before = { id: 'A1', name: 'Old' };
  const r = await change({ before, body: { hidden: true }, after: before });
  assert.equal(r.result.code, 'VERIFY_UNCLEAR');
  assert.match(r.result.detail, /does not show every field/);
});

test('a delete: gone is saved, still there is not saved', async () => {
  const before = { id: 'A1', name: 'Old' };
  const rule = { on: 'DELETE /things/{id}', again: '/things/{id}' };
  assert.equal((await change({ before, method: 'DELETE', after: null, rule, verified: true })).result.data.answer, 'saved');
  assert.equal((await change({ before, method: 'DELETE', after: before, rule })).result.code, 'VERIFY_FAILED');
});

test('watched: the tool\'s own check decides, and without its proof the answer is unclear, never "failed"', async () => {
  for (const verified of [true, false]) {
    const tool = honestWriteTool({ name: 't', handler: async (_, deps) => { const w = await deps.makeGw().call('POST', '/go', {}); return w.ok ? { ok: true, data: { verified } } : fail('HTTP_503', 'x', 'y'); } },
      { t: { next: () => ({ tool: 'x', args: {} }), writes: [watched({ on: 'POST /go' })] } });
    const r = await tool.handler({}, { ...quick, makeGw: () => ({ call: async () => { throw new Error('fetch failed'); } }) });
    assert.equal(verified ? r.data.answer : r.code, verified ? 'saved' : 'VERIFY_UNCLEAR');
  }
});

test('a 503 that a read showed as saved, and then the tool\'s own read fails → unclear, not the error of that read', async () => {
  let gets = 0;
  const tool = honestWriteTool({ name: 't', handler: async (_, deps) => {
    const gw = deps.makeGw(); await gw.call('GET', '/things/A1');
    const w = await gw.call('PUT', '/things/A1', { name: 'New' }); assert.equal(w.ok, true, 'the net found it');
    const back = await gw.call('GET', '/things/A1');
    return back.ok ? { ok: true, data: { applied: true } } : fail(`HTTP_${back.status}`, 'upstream returned 502', 'Try again.');
  } }, { t: { next: () => ({ tool: 'get_calendar', args: {} }), writes: [changed({ on: 'PUT /things/{id}', again: '/things/{id}' })] } });
  const r = await tool.handler({}, { ...quick, makeGw: () => ({ call: async (m) => (m === 'PUT' ? { ok: false, status: 503, json: {} } : (gets += 1) === 3 ? { ok: false, status: 502, json: {} } : { ok: true, status: 200, json: { id: 'A1', name: gets === 1 ? 'Old' : 'New' } }) }) });
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r)); assert.equal(r.data.toolSaid.code, 'HTTP_502');
});

test('a preview that sent a check and then lost a read stays a preview: nothing was written', async () => {
  const preview = { ok: false, code: 'CONFIRM_REQUIRED', data: { preview: {} } };
  for (const check of [200, 503]) {
    const tool = honestWriteTool({ name: 't', handler: async (_, deps) => { const gw = deps.makeGw(); await gw.call('POST', '/check', {}); await gw.call('GET', '/things/A1'); return preview; } }, { t: { next: () => ({ tool: 'x', args: {} }) } });
    assert.equal(await tool.handler({}, { ...quick, makeGw: () => ({ call: async (m) => (m === 'GET' ? { ok: false, status: 502, json: {} } : { ok: check < 300, status: check, json: {} }) }) }), preview, String(check));
  }
});

test('a rule that cannot prepare its read never stops the write; the answer is then unclear', async () => {
  let puts = 0;
  const tool = honestWriteTool({ name: 't', handler: async (_, deps) => { const w = await deps.makeGw().call('POST', '/things', { name: 'X' }); return w.ok ? { ok: true, data: {} } : fail('HTTP_503', 'x', 'y'); } },
    { t: { next: () => ({ tool: 'x', args: {} }), writes: [created({ on: 'POST /things', kind: 'thing', list: () => { throw new Error('no list'); } })] } });
  const r = await tool.handler({}, { ...quick, makeGw: () => ({ call: async () => { puts += 1; return { ok: false, status: 503, json: {} }; } }) });
  assert.equal(puts, 1); assert.equal(r.code, 'VERIFY_UNCLEAR');
});

// ---- the create tools, each through its real code ----

const wfDoc = (id, name) => ({ id, _id: id, name, status: 'draft', version: 1, parentId: null, workflowData: { templates: [] } });
/**
 * tool, args; write: the create; list: a pattern for the list; answer(rows): what the list answers; row(body, id): the
 * object as it is stored; reads(path, rows): the other reads. OLD is there before the write.
 */
const CREATES = [
  { tool: 'create_form', args: { name: 'TEST-X', fields: [{ type: 'email', tag: 'email' }] }, write: 'POST /forms/', list: /^\/forms\/\?/, answer: (rows) => ({ forms: rows }), row: (b, id) => ({ _id: id, name: b.name }),
    reads: (path, rows, saves) => ({ form: { ...rows.at(-1), ...saves.at(-1) } }) },
  { tool: 'create_workflow_folder', args: { name: 'TEST-X' }, write: 'POST /workflow/{l}/directory', list: /\/list\?/, answer: (rows) => ({ rows }), row: (b, id) => ({ _id: id, name: b.name, type: 'directory', parentId: b.parentId }) },
  { tool: 'duplicate_workflow', args: { workflowId: ID('w'), newName: 'TEST-X' }, write: 'POST /workflow/{l}', list: /\/list\?.*includeCustomObjects=true&includeObjectiveBuilder=true/, answer: (rows) => ({ rows }), row: (b, id) => wfDoc(id, b.new_workflow_name),
    reads: (path, rows) => (/trigger/.test(path) ? [] : rows.find((r) => path.includes(r.id)) ?? wfDoc(ID('w'), 'Source')) },
  { tool: 'create_custom_field_folder', args: { name: 'TEST-X', model: 'contact' }, write: 'POST /locations/{l}/customFields', list: /customFields\/search/, answer: (rows) => ({ customFieldFolders: rows }), row: (b, id) => ({ id, name: b.name, model: b.model }) },
  { tool: 'create_brand_voice', args: { name: 'TEST-X' }, write: 'POST /brand-boards/voices/', list: /voices\/L+$/, answer: (rows) => ({ brandVoices: rows }), row: (b, id) => ({ _id: id, name: b.name }), reads: (path, rows) => ({ brandVoice: rows.at(-1) }) },
  { tool: 'create_custom_color', args: { name: 'TEST-X', value: '#112233' }, write: 'POST /brand-boards/custom-colors/', list: /custom-colors\/L+$/, answer: (rows) => ({ customColors: rows }), row: (b, id) => ({ _id: id, name: b.name, value: b.value, key: b.key }) },
  { tool: 'create_shipping_profile', args: { name: 'TEST-X' }, write: 'POST /store/shipping-profile', list: /shipping-profile\?/, answer: (rows) => ({ data: rows, total: rows.length }), row: (b, id) => ({ _id: id, name: b.name }) },
  { tool: 'create_pickup_location', args: { name: 'TEST-X', address: { streetName: '1 Test St', city: 'Testville', state: 'TX', country: 'US', zipCode: '00000' }, pickupInstructions: 'none', expectedPickupTime: { minHours: 1, maxHours: 2, text: 'today' }, charge: { amount: 0, taxes: [] } }, write: 'POST /store/pickup-store', list: /pickup-store\?/,
    answer: (rows) => ({ data: rows, total: rows.length }), row: (b, id) => ({ _id: id, ...b }) },
  { tool: 'create_blog_post', args: { blogId: ID('b'), title: 'TEST-X' }, write: 'POST /blogs/posts', list: /blogs\/posts\/all/, answer: (rows) => ({ blogs: rows, count: rows.length }), row: (b, id) => ({ _id: id, title: b.title, blogId: b.blogId, status: 'DRAFT' }),
    reads: () => ({ data: [{ _id: ID('b'), name: 'Site' }], count: 1 }) },
  { tool: 'upsert_blog_taxonomy', args: { kind: 'category', name: 'TEST-X' }, write: 'POST /blogs/categories', list: /blogs\/categories/, answer: (rows) => ({ categories: rows, count: rows.length }), row: (b, id) => ({ _id: id, label: b.label }) },
  { tool: 'upsert_blog_taxonomy', args: { kind: 'author', name: 'TEST-X' }, write: 'POST /blogs/authors', list: /blogs\/authors/, answer: (rows) => ({ authors: rows, count: rows.length }), row: (b, id) => ({ _id: id, name: b.name }) },
  { tool: 'manage_tag', args: { action: 'create', name: 'test-x' }, write: 'POST /locations/{l}/tags', list: /\/tags$/, answer: (rows) => ({ tags: rows }), row: (b, id) => ({ id, name: b.name }) },
  { tool: 'manage_custom_field', args: { action: 'create', name: 'TEST-X', dataType: 'TEXT' }, write: 'POST /locations/{l}/customFields', list: /\/customFields$/, answer: (rows) => ({ customFields: rows }), row: (b, id) => ({ id, ...b }) },
  { tool: 'manage_custom_value', args: { action: 'create', name: 'TEST-X', value: 'v' }, write: 'POST /locations/{l}/customValues', list: /\/customValues$/, answer: (rows) => ({ customValues: rows }), row: (b, id) => ({ id, ...b }) },
  { tool: 'manage_snippets', args: { action: 'create', name: 'TEST-X', body: 'hello' }, write: 'POST /snippets/{l}', list: /\/snippets\//, answer: (rows) => rows, row: (b, id) => ({ _id: id, ...b }) },
  { tool: 'manage_inbox_items', args: { action: 'create_view', name: 'TEST-X' }, write: 'POST /conversations/filters/custom-views', list: /custom-views/, answer: (rows) => rows, row: (b, id) => ({ _id: id, ...b }) },
  { tool: 'create_studio_site', args: { name: 'TEST-X' }, write: 'POST /vibe-ai/projects', list: /projects\?/, answer: (rows) => ({ projects: rows }), row: (b, id) => ({ id, name: b.name }), reads: (path, rows) => rows.at(-1), confirm: false },
  { tool: 'edit_redirects', args: { op: 'create', domain: 'www.example.com', path: '/test-x', target: 'https://example.com/a' }, write: 'POST /funnels/lookup/redirect', list: /redirect\/list/, answer: (rows) => ({ data: rows, count: rows.length }),
    row: (b, id) => ({ id, domain: b.domain, path: b.path, target: b.target, action: b.action }) },
  { tool: 'create_funnel', args: { kind: 'funnel', name: 'TEST-X' }, write: 'POST /funnels/funnel/create', list: /funnel\/list/, answer: (rows) => ({ funnels: rows, count: rows.length }), row: (b, id) => ({ _id: id, name: b.name, type: b.type, steps: [] }),
    reads: (path, rows) => ({ data: rows.find((r) => path.includes(r._id)) }) },
  { tool: 'create_funnel', args: { kind: 'store', name: 'TEST-X' }, write: 'POST /templates/template/load', list: /funnel\/list/, answer: (rows) => ({ funnels: rows, count: rows.length }),
    row: (b, id) => ({ _id: id, name: b.name === 'Old' ? 'Old' : 'TEST-X', type: 'website', isStoreActive: true, steps: Array.from({ length: 7 }, (_, i) => ({ id: `S${i}`, name: `Step ${i}`, pages: [`P${i}`] })) }), reads: (path, rows) => ({ data: rows.find((r) => path.includes(r._id)) }) },
  { tool: 'create_smart_list', args: { listName: 'TEST-X', conditions: [{ field: 'first_name', operator: 'eq', value: 'A' }] }, write: 'POST /contacts/smartlist/', list: /smartlist\/search\?.*transform=true/, answer: (rows) => ({ smartLists: rows }),
    row: (b, id) => ({ ...b, id }), reads: (path, rows) => (/customFields/.test(path) ? { customFields: [] } : { smartList: rows.at(-1) }),
    other: ({ filters }) => ({ total: filters.length ? 1 : 5 }) },      // the count before the write: without a number nothing is written (bl-1598)
  { tool: 'create_snapshot', args: { name: 'TEST-X', selectedAssets: { tags: ['t1'] } }, write: 'POST /snapshots-appengine/v2/snapshots', list: /^\/snapshots\/v2\/g/, answer: (rows) => ({ snapshots: rows, totalCount: rows.length }), row: (b, id) => ({ id, name: b.name }),
    reads: (path) => (/^\/locations\//.test(path) ? { location: { companyId: ID('g') } } : { data: { tags: [{ id: 't1', name: 'One' }] } }) },
  { tool: 'create_convai_agent', args: { spec: { name: 'TEST-X', mode: 'suggestive', channels: ['SMS'], goal: 'Test only.' } }, write: 'POST /ai-employees/employees', list: /employees\/search/, answer: (rows) => ({ employees: rows, totalCount: rows.length }), row: ({ employeeName, ...b }, id) => ({ ...b, id, name: employeeName ?? b.name }),   // the read says name, the write employeeName
    reads: (path, rows) => rows.at(-1) },
  { tool: 'set_agent_deployment', args: { agentId: ID('a'), channel: 'WebChat', enabled: false }, write: 'POST /agent-deployment/routing-config/configs', list: /routing-config\/configs\?/, answer: (rows) => rows, old: { channel: 'SMS', providerId: 'SMS', agentId: ID('z') }, row: (b, id) => ({ ...b, id }) },
  { tool: 'build_course', args: { spec: { course: { title: 'TEST-X', description: 'x' }, chapters: [{ title: 'Start', lessons: [{ title: 'Read', text: '<p>x</p>' }] }], offer: null } }, write: 'POST /membership/locations/{l}/products', list: /\/products\?/, answer: (rows) => ({ products: rows }), row: (b, id) => ({ id, title: b.title }), other: { id: ID('5') }, reads: () => ({ id: ID('5'), title: 'Read', visibility: 'published', contentType: 'video', description: '<p>x</p>' }) },
  { tool: 'duplicate_blog_post', args: { postId: ID('1'), expectedName: 'Old' }, write: 'POST /blogs/posts/duplicate', list: /blogs\/posts\/all/, answer: (rows) => ({ blogs: rows, count: rows.length }), row: (b, id) => ({ _id: id, title: 'Old', blogId: ID('b'), status: 'DRAFT', locationId: LOC }),
    reads: (path, rows) => (/blog\/list/.test(path) ? { data: [{ _id: ID('b'), name: 'Site' }], count: 1 } : { blogPost: rows[0] }) },
];

/** The count of ALL rows, also when the answer is one page of them. An answer that is a bare list stays one. */
const counted = (json, all) => (Array.isArray(json) ? json : Object.fromEntries(Object.entries(json).map(([k, v]) => [k, ['count', 'total', 'totalCount'].includes(k) ? all : v])));

test('every tool that makes something has a case here', () => {
  const elsewhere = ['build_workflow',          // build-workflow.test.mjs
    'restore_workflow_version',                  // the same rule as duplicate_workflow
    'set_convai_outbound'];                      // the same rule as set_agent_deployment
  const makes = Object.entries(WRITE_RULES).filter(([, r]) => r.writes?.some((w) => w.makes)).map(([n]) => n);
  assert.ok(makes.length > 20);
  assert.deepEqual(makes.filter((n) => !elsewhere.includes(n) && !CREATES.some((c) => c.tool === n)), []);
});

/** many: so many old rows more, and the list comes in pages, as HighLevel gives it. inner: the tool without the net. */
async function create(c, mode, { many = 0, inner = false } = {}) {
  const old = { ...c.row({ ...c.old, name: 'Old', label: 'Old', title: 'Old', listName: 'Old', new_workflow_name: 'Old', parentId: null, domain: 'www.example.com', path: '/old', type: 'website' }, ID('1')) };
  const rows = [old, ...Array.from({ length: many }, (_, i) => { const id = String(i).padStart(20, 'm'); return { ...structuredClone(old), ...('_id' in old ? { _id: id } : {}), ...('id' in old ? { id } : {}), ...Object.fromEntries(['name', 'title', 'label', 'listName'].filter((k) => k in old).map((k) => [k, `Old ${i}`])) }; })];
  const page = (path) => {
    if (!many) return rows;
    const q = new URLSearchParams(path.split('?')[1]); const after = q.get('startAfter');
    const from = after ? rows.findIndex((r) => (r.id ?? r._id) === after) + 1 : Number(q.get('offset') ?? q.get('skip') ?? 0);
    const word = q.get('query') || (q.get('search') ?? '');
    return (word ? rows.filter((r) => String(r.name).includes(word)) : rows).slice(from, from + Number(q.get('limit') ?? rows.length + 1));
  };
  let calls = 0;
  const writes = [];
  const saves = [];
  let failing = false;
  const call = async (method, path, body) => {
    calls += 1;
    if (method === 'GET') {
      if (failing) return { ok: false, status: 502, json: {} };
      const json = c.list.test(path) ? counted(c.answer(structuredClone(page(path))), rows.length) : c.reads?.(path, rows, saves) ?? {};
      return { ok: true, status: 200, json };
    }
    if (!route(c.write).test(`${method} ${path}`)) { if (/^\/forms\//.test(path)) saves.push(body); return { ok: true, status: 200, json: (typeof c.other === 'function' ? c.other(body) : c.other) ?? {} }; }
    writes.push(body);
    if (mode === 'refused') return { ok: false, status: 422, json: { message: 'no' } };
    if (mode !== 'not-saved') rows.push(c.row(body, ID('2')));
    if (mode === 'two') rows.push(c.row(body, ID('3')));
    if (mode === 'list-fails') failing = true;
    if (mode === 'lost') throw new Error('fetch failed');
    return { ok: false, status: 503, json: { message: 'upstream' } };
  };
  const gw = { call, loc: LOC, uid: ID('u'), companyId: ID('g'), capabilities: {}, readBackUntil: async (fn) => { const hit = await fn(1); return { hit, attempts: 1, last: hit }; } };
  const tool = byName.get(c.tool);
  const args = { locationId: LOC, ...c.args, ...(c.confirm === false ? {} : { confirm: true }) };
  const r = await (inner ? tool.handler.inner : tool.handler)(args, { ...quick, state: { allowedLocations: new Set([LOC]) }, makeGw: () => gw });
  return { r, writes, calls };
}

test('an ordinary create costs at most 2 requests more, also when the account has 100 old objects', async () => {
  for (const c of CREATES) for (const many of [0, 100]) {
    const plain = await create(c, 'refused', { many, inner: true });
    const net = await create(c, 'refused', { many });
    assert.equal(plain.writes.length, 1, `${c.tool}: ${JSON.stringify(plain.r).slice(0, 400)}`); assert.equal(net.writes.length, 1);
    assert.ok(net.calls - plain.calls <= 2, `${c.tool} with ${many} old rows: ${plain.calls} → ${net.calls} requests`);
    if (process.env.SHOW) console.log(c.tool, many, plain.calls, net.calls, many ? (await create(c, '503', { many })).r.data?.answer : '');
  }
});

test('a list of two pages is still read in full before an ordinary create: 503 and stored → saved', async () => {
  for (const c of CREATES) for (const many of c.tool === 'create_convai_agent' ? [12, 30] : [12]) {
    const { r } = await create(c, '503', { many });
    assert.equal(r.ok, true, `${c.tool}: ${JSON.stringify(r).slice(0, 500)}`); assert.equal(r.data.answer, 'saved', c.tool);
  }
});

test('a list that is too long to compare is not read to its end: the answer comes at once and says which name to look for', async () => {
  for (const c of CREATES.filter((x) => ['create_blog_post', 'duplicate_blog_post'].includes(x.tool))) for (const mode of ['503', 'not-saved']) {
    const plain = await create(c, 'refused', { many: 320, inner: true });
    const { r, writes, calls } = await create(c, mode, { many: 320 });
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.equal(writes.length, 1); assert.equal(r.data.reads, 1);
    assert.ok(calls - plain.calls <= 3, `${c.tool} ${mode}: ${calls - plain.calls} requests more than without the net`);
    assert.match(r.detail, /too long to compare/); assert.match(r.remediation, /^Read first: \w+ \{.*Do not send the write again before it/);
    if (c.tool === 'create_blog_post') { assert.match(r.detail, /Look for "TEST-X" in it\./); assert.equal(r.data.nextRead.tool, 'list_blog_posts'); }
  }
});

test('a new object with the name but in another folder is not the one that was sent', async () => {
  for (const c of [CREATES.find((x) => x.tool === 'create_form'), CREATES.find((x) => x.tool === 'create_workflow_folder')]) {
    const inFolder = { ...c, args: { ...c.args, parentId: ID('f') } };
    const yes = await create({ ...inFolder, row: (b, id) => ({ ...c.row(b, id), parentId: b.parentId }) }, '503');
    assert.equal(yes.r.ok, true, `${c.tool}: ${JSON.stringify(yes.r).slice(0, 500)}`);
    const no = await create({ ...inFolder, row: (b, id) => ({ ...c.row(b, id), parentId: ID('9') }) }, '503');
    assert.equal(no.r.code, 'VERIFY_UNCLEAR', `${c.tool}: ${JSON.stringify(no.r).slice(0, 500)}`); assert.match(no.r.detail, /New, but not as sent/);
  }
  // At the root, "no folder" is stored as null, as an empty text or not at all: all the same place.
  const folder = CREATES.find((x) => x.tool === 'create_workflow_folder');
  for (const parentId of [null, '', undefined]) assert.equal((await create({ ...folder, row: (b, id) => ({ ...folder.row(b, id), parentId }) }, '503')).r.ok, true, String(parentId));
});

for (const c of CREATES) {
  test(`${c.tool}: 503 in an account with 100 old objects → saved or unclear, never "not saved" and never sent twice`, async () => {
    const { r, writes } = await create(c, '503', { many: 100 });
    assert.ok(r.ok === true ? r.data.answer === 'saved' && JSON.stringify(r.data).includes(ID('2')) : r.code === 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 600));
    assert.equal(writes.length, 1);
    const none = await create(c, 'not-saved', { many: 100 });
    assert.equal(none.r.ok, false, JSON.stringify(none.r).slice(0, 400)); assert.equal(none.writes.length, 1);
  });
}

for (const c of CREATES) {
  for (const mode of ['503', 'lost']) {
    test(`${c.tool}: ${mode === 'lost' ? 'the connection is lost' : '503'}, the object was made → saved, with its id, and sent once`, async () => {
      const { r, writes } = await create(c, mode);
      assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
      assert.equal(r.data.answer, 'saved');
      assert.equal(r.data.writeAnswer, mode === 'lost' ? 'no answer' : 503);
      assert.ok(JSON.stringify(r.data).includes(ID('2')), 'the id of the new object');
      assert.equal(writes.length, 1);
    });
  }
  test(`${c.tool}: 503 and nothing new in the list → not saved, and one more read before it is sent again`, async () => {
    const { r, writes } = await create(c, 'not-saved');
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 600));
    assert.equal(r.data.answer, 'not-saved');
    if (c.args.kind) assert.ok(c.tool === 'create_funnel' || r.detail.includes(`the new ${c.args.kind} "TEST-X"`), r.detail);
    assert.match(r.remediation, /Directly before you send it again, read once more: \w+ \{/);
    assert.equal(writes.length, 1);
  });
  for (const mode of ['two', 'list-fails']) {
    test(`${c.tool}: 503 and ${mode === 'two' ? 'two new objects with the name' : 'the list fails'} → unclear, with the read to do`, async () => {
      const { r, writes } = await create(c, mode);
      assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 600));
      assert.match(r.remediation, /Read first: \w+ \{.*Do not send the write again before it/);
      assert.equal(writes.length, 1);
    });
  }
}
