// A read hides a secret behind the mark "<redacted>". An agent that changed one word of such a text and wrote it back stored the
// mark over the real secret, and the tool said ok. Now no tool that writes takes the mark.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS, noisy } from './helpers/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { OWN_HANDLING, hasMark, refuseMark, refuseNewMark } from '../core/never-store-the-mark.mjs';
import { tempDir } from './_tmp.mjs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const LOC = 'LocMine0000000000001'; const A = 'a'.repeat(20);
const SECRET = `Bearer ${'eyJ'}${'h'.repeat(20)}.${'p'.repeat(24)}.sig`;   // made up
const TEXT = `Use ${SECRET} here.`;
const again = (text) => text.replace('here', 'there');
const page = () => ({ sections: [{ id: 'section-1', general: {}, metaData: { id: 'section-1', type: 'section', meta: 'section', child: ['row-1'] }, elements: [{ id: 'row-1', type: 'row', meta: 'row', child: ['col-1'] }, { id: 'col-1', type: 'col', meta: 'col', child: ['p-1', 'p-2'] },
  { id: 'p-1', type: 'element', meta: 'paragraph', extra: { text: { value: `<p>${TEXT}</p>` } }, styles: {} }, { id: 'p-2', type: 'element', meta: 'paragraph', extra: { text: { value: '<p>Other</p>' } }, styles: {} }] }], popupsList: [] });

/** state; get(path, state); write; apply(state, body); read: the address of the text; back(d): the write of the changed text; other: a change of another field. */
const CASES = {
  manage_custom_value: { state: () => ({ rows: [{ id: A, name: 'TEST-A', value: TEXT }] }), get: (_, s) => ({ customValues: s.rows }), write: /^PUT \/locations\/LocMine0000000000001\/customValues\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/locations/LocMine0000000000001/customValues',
    back: (d) => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-A', value: again(d.customValues[0].value) }), other: () => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-B' }) },
  manage_snippets: { state: () => ({ rows: [{ _id: A, name: 'TEST-A', isFolder: false, template: { body: TEXT, attachments: [] }, useForLiveChat: false, urlAttachments: [] }] }), get: (_, s) => s.rows, write: /^PUT \/snippets\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/snippets/LocMine0000000000001',
    back: (d) => ({ action: 'update', id: A, expectedName: 'TEST-A', body: again(d[0].template.body) }), other: () => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-B' }) },
  update_convai_agent: { state: () => ({ id: A, name: 'Old', employeeName: 'Old', mode: 'off', channels: ['SMS'], goal: TEXT, personality: 'Kind.', instructions: 'None.', actions: null, locationId: LOC }), get: (path, s) => (/outbound/.test(path) ? [] : s), write: /^PUT \/ai-employees\/employees\//,
    apply: (s, b) => Object.assign(s, b), read: `/ai-employees/employees/${A}`, back: (d) => ({ agentId: A, spec: { goal: again(d.goal) } }), other: () => ({ agentId: A, spec: { personality: 'Short.' } }) },
  update_form_data: { state: () => ({ form: { _id: A, name: 'Form', locationId: LOC, formData: { form: { fields: [{ tag: 'email', type: 'email', label: TEXT }, { tag: 'first_name', type: 'text', label: 'First' }], style: { css: TEXT }, formAction: { thankyouText: TEXT } } } } }), get: (_, s) => s, write: /^POST \/forms\//,
    apply: (s, b) => Object.assign(s.form, b), read: `/forms/${A}`, back: (d) => ({ formId: A, fields: d.form.formData.form.fields.map((f) => ({ ...f, label: again(f.label) })) }), other: () => ({ formId: A, name: 'New form' }) },
  update_voiceai_agent: { state: () => ({ id: A, agentName: 'Old', agentPrompt: TEXT, welcomeMessage: 'Hello', locationId: LOC, agentSettings: { languages: ['en'] } }), get: (_, s) => s, write: /^PUT \/voice-ai\/agents\//, apply: (s, { languages, ...b }) => Object.assign(s, b), read: `/voice-ai/agents/${A}?locationId=LocMine0000000000001`,
    back: (d) => ({ agentId: A, spec: { agentPrompt: again(d.agentPrompt) } }), other: () => ({ agentId: A, spec: { welcomeMessage: 'Good day' } }) },
  upsert_blog_taxonomy: { state: () => ({ rows: [{ _id: A, label: 'TEST-A', urlSlug: 'test-a', description: TEXT, locationId: LOC }] }), get: (_, s) => ({ categories: s.rows, count: 1 }), write: /^PUT \/blogs\/categories\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/blogs/categories?locationId=LocMine0000000000001&limit=5&offset=0',
    back: (d) => ({ kind: 'category', id: A, expectedName: 'TEST-A', description: again(d.categories[0].description) }), other: () => ({ kind: 'category', id: A, expectedName: 'TEST-A', name: 'TEST-B' }) },
  edit_funnel: { state: () => ({ headers: [{ key: 'X-Note', value: TEXT }, { key: 'X-Other', value: '1' }] }), get: (path, s) => (/funnels\/funnel\/headers/.test(path) ? { securityHeaders: s.headers } : { data: { _id: 'F1', name: 'F', type: 'funnel', locationId: LOC, steps: [], securityHeaders: s.headers } }), write: /^PUT \/funnels\/funnel\/headers/,
    apply: (s, b) => { s.headers.find((h) => h.key === b.key).value = b.value; }, read: '/funnels/funnel/headers?funnelId=F1', back: (d) => ({ funnelId: 'F1', op: 'edit-header', header: { key: 'X-Note', value: again(d.securityHeaders[0].value) } }), other: () => ({ funnelId: 'F1', op: 'edit-header', header: { key: 'X-Other', value: '2' } }) },
  build_funnel_page: { state: page, get: (path, s) => (/funnel\/fetch/.test(path) ? { data: { _id: 'F1', name: 'F', locationId: LOC, steps: [{ id: 'S1', name: 'Step', type: 'optin_funnel_page', pages: ['P1'] }] } } : /funnels\/page\//.test(path) ? { _id: 'P1', locationId: LOC, funnelId: 'F1', name: 'Step', url: '/s', meta: { title: 'T' } } : /get-versions/.test(path) ? [] : s),
    write: /^POST \/funnels\/builder\/autosave\//, apply: (s, b) => Object.assign(s, b.pageData), read: '/funnels/builder/page/data?pageId=P1',
    back: (d) => ({ funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Step', edits: [{ op: 'set', nodeId: 'p-1', extra: { text: { value: again(d.sections[0].elements[2].extra.text.value) } } }] }),
    other: () => ({ funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Step', edits: [{ op: 'set', nodeId: 'p-2', extra: { text: { value: '<p>New</p>' } } }] }) },
};

/** The tools over the real server, with a HighLevel that keeps its state. calls: every request. */
async function world(c) {
  const stored = c.state(); const calls = [];
  const call = async (method, path, body) => {
    if (path.startsWith('/locations/search?companyId=')) return { ok: true, status: 200, json: { hit: [{ count: 1 }], locations: [{ _id: 'LocOther000000000003' }] } };   // the server's own question: which accounts does this login reach
    calls.push(`${method} ${path}`);
    if (c.write.test(`${method} ${path}`)) { c.apply(stored, structuredClone(body)); return { ok: true, status: 200, json: structuredClone(stored) }; }
    return { ok: true, status: 200, json: structuredClone(c.get(path, stored)) };
  };
  const gw = noisy({ rail: 'jwt', uid: 'USER1', loc: LOC, companyId: 'CMP', call, readBackUntil: async (fn) => { const hit = await fn(1); return { hit, attempts: 1, last: hit }; } });
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerTools(server, { state: { tokenFile: join(tempDir('ghl-mark-'), 'tok.txt'), allowedLocations: new Set([LOC]) }, sleep: async () => {}, rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, makeGw: () => gw });
  const client = new Client({ name: 'test-client', version: '0.0.0' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  const ask = async (tool, args) => JSON.parse((await client.callTool({ name: tool, arguments: { locationId: LOC, ...args } })).content[0].text);
  const read = async () => ask('raw_request', { method: 'GET', path: c.read });
  return { stored, calls, ask, read, close: () => client.close() };
}
// One advice for all tools. To leave a part out is never advised: set_agent_deployment, for one, empties a list that is missing.
const ADVICE = 'Nothing was written. Make this change in HighLevel. Do not send this call again without the named part: some tools delete or empty a part that is missing.';
const refusedAs = (r, name) => {
  assert.equal(r.ok, false, `${name}: ${JSON.stringify(r).slice(0, 500)}`); assert.equal(r.code, 'VALIDATION_FAILED', name);
  assert.match(r.detail, /stands for a secret that was hidden when this text was read.*would destroy the real secret/, name); assert.equal(r.remediation, ADVICE, name);
};

for (const [tool, c] of Object.entries(CASES)) {
  test(`${tool}: read, change one word, write back → refused, nothing is sent, and the stored secret is unchanged`, async () => {
    const w = await world(c); const before = JSON.stringify(w.stored);
    const shown = await w.read();
    assert.ok(hasMark(shown.data), 'the read hides the secret'); assert.deepEqual(Object.keys(shown), ['ok', 'data']);
    for (const confirm of [true, false]) {
      const from = w.calls.length;
      refusedAs(await w.ask(tool, { ...c.back(shown.data.json), confirm }), tool);
      assert.deepEqual(w.calls.slice(from), [], `confirm ${confirm}`);
    }
    assert.equal(JSON.stringify(w.stored), before);
    await w.close();
  });
  test(`${tool}: a change of another field keeps the stored secret`, async () => {
    const w = await world(c); const count = () => JSON.stringify(w.stored).split(SECRET).length - 1; const before = count();
    assert.ok(before > 0);
    const r = await w.ask(tool, { ...c.other(), confirm: true });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(w.calls.filter((x) => c.write.test(x)).length, 1);
    assert.equal(count(), before, JSON.stringify(w.stored).slice(0, 600)); assert.equal(hasMark(w.stored), false);
    await w.close();
  });
}

test('update_form_data: the refusal names the place, and what goes out is judged once more', async () => {
  const w = await world(CASES.update_form_data); const { fields, formAction } = (await w.read()).data.json.form.formData.form;
  for (const [args, place] of [[{ formAction: { ...formAction, other: 'x' } }, 'formAction.thankyouText'], [{ fields: fields.map((f) => (f.tag === 'first_name' ? { ...f, label: 'New' } : f)) }, 'fields[0].label'], [{ style: { label: 'Bearer <redacted>' } }, 'style.label'], [{ conditionalLogic: [{ id: '1', value: '<redacted>' }] }, 'conditionalLogic[0].value']]) {
    const r = await w.ask('update_form_data', { formId: A, ...args, confirm: true });
    refusedAs(r, place); assert.ok(r.detail.includes(` in ${place} is a mark`), r.detail);
  }
  // A value that the first check cannot see (here: an object that shows another JSON of itself) is stopped before the POST.
  const field = Object.defineProperty({ tag: 'email', type: 'email', label: 'Bearer <redacted>' }, 'label', { enumerable: true, get() { this.asked = (this.asked ?? 0) + 1; return this.asked > 1 ? 'Bearer <redacted>' : 'Email'; } });
  const calls = [];
  const r = await TOOLS.find((t) => t.name === 'update_form_data').handler({ locationId: LOC, formId: A, fields: [field], confirm: true }, { state: {}, makeGw: () => ({ call: async (m) => { calls.push(m); return { ok: true, status: 200, json: { form: { name: 'Form', formData: { form: { fields: [] } } } } }; } }) });
  refusedAs(r, 'the second check'); assert.deepEqual(calls, ['GET']);
  await w.close();
});

test('the refusal names every place that holds the mark, and gives one advice for all of them', () => {
  const M = 'x <redacted>';
  for (const [args, place] of [[{ value: M }, 'value'], [{ spec: { goal: M } }, 'spec.goal'], [{ edits: [{}, { extra: { text: M } }] }, 'edits[1].extra.text'], [{ filters: [M] }, 'filters[0]'], [{ value: M, header: { value: M } }, 'value, header.value'],
    [{ spec: { 'do this now': M } }, 'spec.…'], [{ patch: { '<redacted>': 1 } }, 'patch'], [{ '<redacted>': 1 }, 'a key'], [{ list: [M, M, M, M, M, M, M] }, 'list[0], list[1], list[2], list[3], list[4] and 2 more']]) {
    const r = refuseMark(args); refusedAs(r, place); assert.ok(r.detail.includes(` in ${place} is a mark`), r.detail);
  }
});

test('set_agent_deployment: a mark in one list is refused, and nobody is told to leave the list out', async () => {
  for (const part of ['excludeTags', 'includeTags', 'specificIdentifiers']) {
    const r = await run('set_agent_deployment', { agentId: A, [part]: ['vip', 'Bearer <redacted>'] }, { state: {}, makeGw: () => { throw new Error('a request'); } });
    refusedAs(r, part); assert.match(r.detail, new RegExp(`in ${part}\\[1\\] is a mark`));
  }
});

test('every tool that writes refuses the mark, before any request and also without confirm; these have their own handling', async () => {
  const writes = TOOLS.filter((t) => t.name === 'raw_request' || (!t.readOnly && (t.capabilities ?? []).some((x) => x.method !== 'GET')));
  assert.equal(writes.length, Object.keys(WRITE_RULES).length);
  assert.deepEqual(writes.map((t) => t.name).filter((n) => n in OWN_HANDLING).sort(), ['build_workflow', 'edit_workflow', 'get_account_workflow_overview', 'get_studio_preview', 'raw_request', 'repair_workflow', 'test_custom_code']);
  for (const name of ['get_studio_preview', 'test_custom_code']) assert.equal(OWN_HANDLING[name], 'stores nothing');
  for (const why of Object.values(OWN_HANDLING)) assert.ok(why.length > 10);
  for (const t of writes.filter((x) => !(x.name in OWN_HANDLING))) for (const args of [{ locationId: LOC, any: 'a <redacted> b' }, { deep: [{ x: { y: '&lt;redacted&gt;' } }], confirm: true }]) {
    refusedAs(await t.handler(args, { state: {}, makeGw: () => { throw new Error('a request'); } }), t.name);
  }
});

const workflow = (more = []) => ({ _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 3, workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Tag', next: more.length ? 's2' : null, parentKey: null, order: 0, attributes: { type: 'add_contact_tag', tags: ['old'] } }, ...more] } });
const stored = { id: 's2', type: 'sms', name: 'Text', next: null, parentKey: 's1', order: 1, attributes: { type: 'sms', body: 'Write &lt;redacted&gt; for a name.' } };
const flow = (doc) => { const puts = []; let now = structuredClone(doc); return { puts, deps: { state: { tokenFile: join(tempDir('ghl-mark-wf-'), 'tok.txt') }, sleep: async () => {}, makeGw: () => ({ loc: LOC, uid: 'U', rail: 'jwt', call: async (method, path, body) => {
  if (method === 'PUT') { puts.push(body); now = { ...now, ...structuredClone(body), version: now.version + 1 }; return { ok: true, status: 200, json: structuredClone(now) }; }
  if (/\/trigger/.test(path)) return { ok: true, status: 200, json: { triggers: [] } };
  return path.startsWith('/workflow/LocMine0000000000001/WID') ? { ok: true, status: 200, json: structuredClone(now) } : { ok: true, status: 200, json: {} };
} }) } }; };
const run = (name, args, deps) => TOOLS.find((t) => t.name === name).handler({ locationId: LOC, workflowId: 'WID', confirm: true, ...args }, deps);

test('a text with the mark that is stored already in one step does not stop a change of another step', async () => {
  const edit = flow(workflow([stored]));
  const r = await run('edit_workflow', { ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }] }, edit.deps);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(edit.puts.length, 1); assert.match(JSON.stringify(edit.puts[0]), /Write &lt;redacted&gt; for a name/);
  const repair = flow(workflow([stored])); const templates = structuredClone(workflow([stored]).workflowData.templates); templates[0].attributes.tags = ['new'];
  const ok = await run('repair_workflow', { templates }, repair.deps);
  assert.equal(ok.ok, true, JSON.stringify(ok).slice(0, 600)); assert.equal(repair.puts.length, 1);
  // A mark that this call brings is refused, in each spelling, with the name of the step.
  for (const body of ['Use &lt;redacted&gt;', 'Bearer [redacted]']) {
    templates[1].attributes.body = body;
    for (const no of [await run('repair_workflow', { templates }, repair.deps), await run('edit_workflow', { ops: [{ op: 'modifyStep', stepId: 's2', attrPatch: { body } }] }, edit.deps)]) {
      refusedAs(no, body); assert.match(no.detail, / in s2 "Text" \(attributes\.body\) is a mark/);
    }
  }
  assert.equal(repair.puts.length, 1); assert.equal(edit.puts.length, 1);
});

test('edit_workflow: a mark that modifyStep brings is refused in each spelling and as the name of a key, also in a preview', async () => {
  const edit = flow(workflow([stored]));
  for (const attrPatch of ['Bearer <redacted>', 'a %3Credacted%3E b', { '<redacted>': 'x' }, { '&lt;redacted&gt;': 1 }, { key: 'Authorization', value: '[redacted]' }, { name: 'X-Token', value: ' [redacted]' }].map((x) => ({ tags: [x] }))) for (const confirm of [true, false]) {
    const no = await run('edit_workflow', { ops: [{ op: 'modifyStep', stepId: 's1', attrPatch }], confirm }, edit.deps); const what = JSON.stringify({ attrPatch, confirm, no }).slice(0, 500);
    assert.equal(no.code, 'VALIDATION_FAILED', what); assert.match(no.detail, /s1 "Tag"/, what); assert.doesNotMatch(no.remediation, /leave|export_workflow/i, what);
  }
  assert.equal(edit.puts.length, 0);
});

test('a stored text with the mark is known in its own step only, wherever it stands there', () => {
  const step = (id, rows) => ({ id, name: `N${id}`, attributes: { rows } }); const text = 'Write &lt;redacted&gt; here';
  const before = [step('s1', [{ v: text }]), step('s2', [{ v: 'x' }])];
  assert.equal(refuseNewMark(before, before), null);
  assert.equal(refuseNewMark([step('s1', [{ v: 'a new row' }, { v: text }]), before[1]], before), null, 'a row above it moves it');
  const no = refuseNewMark([before[0], step('s2', [{ v: text }])], before);
  refusedAs(no, 'the text of another step'); assert.ok(no.detail.includes(' in s2 "Ns2" (attributes.rows[0].v) is a mark'), no.detail);
  refusedAs(refuseNewMark([...before, step('s3', [{ v: text }])], before), 'a new step');
});

test('raw_request and build_workflow: the mark is refused in each spelling', async () => {
  const deps = { state: {}, makeGw: () => ({ call: async () => { throw new Error('a request'); } }) };
  for (const text of ['Use <redacted>', '<p>Use &lt;redacted&gt;</p>', 'https://example.com/?a=%3Credacted%3E', 'Use Bearer [redacted]']) {
    for (const [name, args] of [['raw_request', { method: 'PUT', path: `/locations/LocMine0000000000001/customValues/${A}`, body: { value: text } }], ['build_workflow', { spec: { name: 'X', graph: [{ type: 'sms', attributes: { body: text } }] } }]]) {
      const r = await run(name, args, deps);
      assert.equal(r.code, 'VALIDATION_FAILED', `${name} ${text}`); assert.match(r.detail, /redaction placeholder|is a mark/);
    }
  }
});

test('edit_workflow: the mark in a trigger or in a new step is refused before any request, also from a file', async () => {
  const edit = (args) => TOOLS.find((t) => t.name === 'edit_workflow').handler({ locationId: LOC, workflowId: 'WID', confirm: true, ...args }, { state: {}, makeGw: () => { throw new Error('a request'); } });
  const ops = [[{ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'x <redacted>' } }], [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { conditions: [{ value: 'Bearer <redacted>' }] } }], [{ op: 'modifyStep', stepId: 's1', attrPatch: { a: 1 } }, { op: 'append', step: { type: 'sms', attributes: { body: 'Use <redacted>' } } }]];
  const file = join(tempDir('ghl-mark-ops-'), 'ops.json');
  ops.push([{ op: 'modifyStep', stepId: 's1', attrPatch: { a: '<redacted>' } }, { op: 'renameStep', stepId: 's1', name: 'Bearer <redacted>' }]);   // the mark of one operation does not hide the one of another
  for (const list of ops) { refusedAs(await edit({ ops: list }), JSON.stringify(list)); writeFileSync(file, JSON.stringify(list)); refusedAs(await edit({ opsPath: file }), 'file'); }
});

test('a new tool falls under the refusal without a word about it; only a tool that is known to read does not', async () => {
  const { neverStoreTheMark } = await import('../core/never-store-the-mark.mjs');
  const run = (more) => neverStoreTheMark({ name: 'a_new_tool', handler: async () => 'ran', ...more }).handler({ x: '<redacted>' }, {});
  for (const more of [{}, { capabilities: [] }, { capabilities: [{ method: 'GET' }, { method: 'POST' }] }, { readOnly: false, capabilities: [{ method: 'DELETE' }] }]) refusedAs(await run(more), JSON.stringify(more));
  for (const more of [{ readOnly: true }, { readOnly: true, capabilities: [{ method: 'POST' }] }, { capabilities: [{ method: 'GET' }] }]) assert.equal(await run(more), 'ran', JSON.stringify(more));
  assert.equal(await neverStoreTheMark({ name: 'a_new_tool', handler: async () => 'ran' }).handler({ x: 'the word redacted' }, {}), 'ran');
});

test('the mark is known in the spellings in which a text carries it, and only those', () => {
  for (const text of ['<redacted>', 'Bearer <redacted> x', '&lt;redacted&gt;', 'https://example.com/?token=%3Credacted%3E', '<REDACTED>', 'Bearer [redacted]', 'token: [redacted]', 'api_key=[REDACTED]', 'the password is [redacted].', '{"Authorization": "[redacted]"}', 'Authorization: Bearer [redacted]',
    'client secret: [redacted]', 'X-Hook-Secret=[redacted]', 'credentials: [redacted]', 'The passwords are [redacted].', 'the cookie is [redacted]', 'accessToken: "[redacted]"', 'token_id=[redacted]', 'x-key: [redacted]', 'my_key=[redacted]', 'key=[redacted]', 'passphrase [redacted]']) assert.equal(hasMark({ a: [text] }), true, text);
  for (const args of [{ '<redacted>': 1 }, { apiKey: '[redacted]' }, { headers: [{ key: 'Authorization', value: '[redacted]' }] }, { headers: { 'X-Token': ' [redacted] ' } }, { clientSecret: '[redacted]' }, { headers: [{ name: 'X-Hook-Secret', value: '[redacted]' }] }, { sessionKey: '[redacted]' }, { tokens: ['[redacted]'] }]) assert.equal(hasMark(args), true, JSON.stringify(args));
  for (const text of ['redacted', 'the redacted copy', '< redacted', '<p>redacted</p>', '[redacted]', 'Names are shown as [redacted] in the report.', 'The report has [redacted] parts and a token.', 'The monkey [redacted] ran.', 'hockey: [redacted]', 'compass = [redacted]', 'an obsession [redacted]']) assert.equal(hasMark({ a: text, name: text }), false, text);
  assert.equal(hasMark({ monkey: '[redacted]' }), false);
  assert.equal(hasMark(undefined), false); assert.equal(hasMark({ a: null, b: 1 }), false);
});
