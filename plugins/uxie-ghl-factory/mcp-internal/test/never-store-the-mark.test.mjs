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
import { OWN_HANDLING, hasMark, refuseMark } from '../core/never-store-the-mark.mjs';
import { tempDir } from './_tmp.mjs';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';

const LOC = 'LOC'; const A = 'a'.repeat(20);
const SECRET = `Bearer ${'eyJ'}${'h'.repeat(20)}.${'p'.repeat(24)}.sig`;   // made up
const TEXT = `Use ${SECRET} here.`;
const again = (text) => text.replace('here', 'there');
const page = () => ({ sections: [{ id: 'section-1', general: {}, metaData: { id: 'section-1', type: 'section', meta: 'section', child: ['row-1'] }, elements: [{ id: 'row-1', type: 'row', meta: 'row', child: ['col-1'] }, { id: 'col-1', type: 'col', meta: 'col', child: ['p-1', 'p-2'] },
  { id: 'p-1', type: 'element', meta: 'paragraph', extra: { text: { value: `<p>${TEXT}</p>` } }, styles: {} }, { id: 'p-2', type: 'element', meta: 'paragraph', extra: { text: { value: '<p>Other</p>' } }, styles: {} }] }], popupsList: [] });

/** state; get(path, state); write; apply(state, body); read: the address of the text; back(d): the write of the changed text; other: a change of another field. */
const CASES = {
  manage_custom_value: { state: () => ({ rows: [{ id: A, name: 'TEST-A', value: TEXT }] }), get: (_, s) => ({ customValues: s.rows }), write: /^PUT \/locations\/LOC\/customValues\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/locations/LOC/customValues',
    back: (d) => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-A', value: again(d.customValues[0].value) }), other: () => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-B' }) },
  manage_snippets: { state: () => ({ rows: [{ _id: A, name: 'TEST-A', isFolder: false, template: { body: TEXT, attachments: [] }, useForLiveChat: false, urlAttachments: [] }] }), get: (_, s) => s.rows, write: /^PUT \/snippets\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/snippets/LOC',
    back: (d) => ({ action: 'update', id: A, expectedName: 'TEST-A', body: again(d[0].template.body) }), other: () => ({ action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-B' }) },
  update_convai_agent: { state: () => ({ id: A, name: 'Old', employeeName: 'Old', mode: 'off', channels: ['SMS'], goal: TEXT, personality: 'Kind.', instructions: 'None.', actions: null, locationId: LOC }), get: (path, s) => (/outbound/.test(path) ? [] : s), write: /^PUT \/ai-employees\/employees\//,
    apply: (s, b) => Object.assign(s, b), read: `/ai-employees/employees/${A}`, back: (d) => ({ agentId: A, spec: { goal: again(d.goal) } }), other: () => ({ agentId: A, spec: { personality: 'Short.' } }) },
  update_form_data: { state: () => ({ form: { _id: A, name: 'Form', locationId: LOC, formData: { form: { fields: [{ tag: 'email', type: 'email', label: TEXT }, { tag: 'first_name', type: 'text', label: 'First' }], style: { css: TEXT }, formAction: { thankyouText: TEXT } } } } }), get: (_, s) => s, write: /^POST \/forms\//,
    apply: (s, b) => Object.assign(s.form, b), read: `/forms/${A}`, back: (d) => ({ formId: A, fields: d.form.formData.form.fields.map((f) => ({ ...f, label: again(f.label) })) }), other: () => ({ formId: A, name: 'New form' }) },
  update_voiceai_agent: { state: () => ({ id: A, agentName: 'Old', agentPrompt: TEXT, welcomeMessage: 'Hello', locationId: LOC, agentSettings: { languages: ['en'] } }), get: (_, s) => s, write: /^PUT \/voice-ai\/agents\//, apply: (s, { languages, ...b }) => Object.assign(s, b), read: `/voice-ai/agents/${A}?locationId=LOC`,
    back: (d) => ({ agentId: A, spec: { agentPrompt: again(d.agentPrompt) } }), other: () => ({ agentId: A, spec: { welcomeMessage: 'Good day' } }) },
  upsert_blog_taxonomy: { state: () => ({ rows: [{ _id: A, label: 'TEST-A', urlSlug: 'test-a', description: TEXT, locationId: LOC }] }), get: (_, s) => ({ categories: s.rows, count: 1 }), write: /^PUT \/blogs\/categories\//, apply: (s, b) => Object.assign(s.rows[0], b), read: '/blogs/categories?locationId=LOC&limit=5&offset=0',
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
const refusedAs = (r, name) => {
  assert.equal(r.ok, false, `${name}: ${JSON.stringify(r).slice(0, 500)}`); assert.equal(r.code, 'VALIDATION_FAILED', name);
  assert.match(r.detail, /stands for a secret that was hidden when this text was read.*would destroy the real secret/, name); assert.match(r.remediation, /^Nothing was sent\. .*[Ll]eave .* out.*open it in HighLevel/, name);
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

test('update_form_data: a part that is replaced whole is never half left out, and what goes out is judged once more', async () => {
  const w = await world(CASES.update_form_data); const { fields, formAction } = (await w.read()).data.json.form.formData.form;
  for (const [args, part] of [[{ formAction: { ...formAction, other: 'x' } }, 'formAction'], [{ fields: fields.map((f) => (f.tag === 'first_name' ? { ...f, label: 'New' } : f)) }, 'fields'], [{ style: { label: 'Bearer <redacted>' } }, 'style'], [{ conditionalLogic: [{ id: '1', value: '<redacted>' }] }, 'conditionalLogic']]) {
    const r = await w.ask('update_form_data', { formId: A, ...args, confirm: true });
    refusedAs(r, part); assert.match(r.remediation, new RegExp(`${part}: such a part is replaced whole, so a single value that you take out of it is deleted\\. Leave the whole part out`)); assert.doesNotMatch(r.remediation, /change only the other fields/);
  }
  // A value that the first check cannot see (here: an object that shows another JSON of itself) is stopped before the POST.
  const field = Object.defineProperty({ tag: 'email', type: 'email', label: 'Bearer <redacted>' }, 'label', { enumerable: true, get() { this.asked = (this.asked ?? 0) + 1; return this.asked > 1 ? 'Bearer <redacted>' : 'Email'; } });
  const calls = [];
  const r = await TOOLS.find((t) => t.name === 'update_form_data').handler({ locationId: LOC, formId: A, fields: [field], confirm: true }, { state: {}, makeGw: () => ({ call: async (m) => { calls.push(m); return { ok: true, status: 200, json: { form: { name: 'Form', formData: { form: { fields: [] } } } } }; } }) });
  refusedAs(r, 'the second check'); assert.deepEqual(calls, ['GET']);
  await w.close();
});

test('the advice fits the argument: a field of its own can be left out, a value inside a whole part cannot', () => {
  const said = (args) => refuseMark(args).remediation; const M = 'x <redacted>';
  for (const [args, name] of [[{ value: M }, 'value'], [{ spec: { goal: M } }, 'spec.goal'], [{ patch: { slug: M } }, 'patch.slug'], [{ seo: { title: M } }, 'seo.title'], [{ settings: { a: M } }, 'settings.a']]) { assert.match(said(args), new RegExp(`Leave ${name} out and change only the other fields`)); assert.doesNotMatch(said(args), /replaced whole/); }
  for (const [args, name] of [[{ formAction: { redirectUrl: M, thankyouText: 'New' } }, 'formAction'], [{ fields: [{ label: M }] }, 'fields'], [{ header: { value: M } }, 'header'], [{ sections: [{ a: [M] }] }, 'sections'], [{ spec: { endCallConfig: { instruction: M } } }, 'spec.endCallConfig'], [{ edits: [{}, { extra: { text: M } }] }, 'edits\\[1\\]'], [{ filters: [M] }, 'filters'], [{ something_new: { a: M } }, 'something_new']]) {
    assert.match(said(args), new RegExp(`${name}: such a part is replaced whole`), name); assert.doesNotMatch(said(args), /change only the other fields/, name);
  }
  const both = said({ value: M, formAction: { a: M } }); assert.match(both, /Leave value out/); assert.match(both, /formAction: such a part/);
  assert.match(refuseMark({ spec: { 'do this now': M } }).detail, /in spec\.… is a mark/, 'a name that the caller made up is not repeated');
});

test('every tool that writes refuses the mark, before any request and also without confirm; these have their own handling', async () => {
  const writes = TOOLS.filter((t) => t.name === 'raw_request' || (!t.readOnly && (t.capabilities ?? []).some((x) => x.method !== 'GET')));
  assert.equal(writes.length, Object.keys(WRITE_RULES).length);
  assert.deepEqual(writes.map((t) => t.name).filter((n) => n in OWN_HANDLING).sort(), ['build_workflow', 'edit_workflow', 'find_ghl_site', 'get_account_workflow_overview', 'get_funnel', 'get_studio_preview', 'raw_request', 'repair_workflow', 'test_custom_code']);
  for (const name of ['find_ghl_site', 'get_funnel', 'test_custom_code']) assert.equal(OWN_HANDLING[name], 'stores nothing');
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
  return path.startsWith('/workflow/LOC/WID') ? { ok: true, status: 200, json: structuredClone(now) } : { ok: true, status: 200, json: {} };
} }) } }; };
const run = (name, args, deps) => TOOLS.find((t) => t.name === name).handler({ locationId: LOC, workflowId: 'WID', confirm: true, ...args }, deps);

test('a text with the mark that is stored already in one step does not stop a change of another step', async () => {
  const edit = flow(workflow([stored]));
  const r = await run('edit_workflow', { ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }] }, edit.deps);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(edit.puts.length, 1); assert.match(JSON.stringify(edit.puts[0]), /Write &lt;redacted&gt; for a name/);
  const repair = flow(workflow([stored])); const templates = structuredClone(workflow([stored]).workflowData.templates); templates[0].attributes.tags = ['new'];
  const ok = await run('repair_workflow', { templates }, repair.deps);
  assert.equal(ok.ok, true, JSON.stringify(ok).slice(0, 600)); assert.equal(repair.puts.length, 1);
  // A mark that this call brings is refused, in each spelling.
  for (const body of ['Use &lt;redacted&gt;', 'Bearer [redacted]']) {
    templates[1].attributes.body = body;
    const no = await run('repair_workflow', { templates }, repair.deps);
    assert.equal(no.code, 'VALIDATION_FAILED', body); assert.match(no.detail, /s2 "Text"/); assert.match(no.remediation, /^Nothing was sent/); assert.equal(repair.puts.length, 1);
    refusedAs(await run('edit_workflow', { ops: [{ op: 'modifyStep', stepId: 's2', attrPatch: { body } }] }, edit.deps), body);
  }
  assert.equal(edit.puts.length, 1);
});

test('raw_request and build_workflow: the mark is refused in each spelling', async () => {
  const deps = { state: {}, makeGw: () => ({ call: async () => { throw new Error('a request'); } }) };
  for (const text of ['Use <redacted>', '<p>Use &lt;redacted&gt;</p>', 'https://example.com/?a=%3Credacted%3E', 'Use Bearer [redacted]']) {
    for (const [name, args] of [['raw_request', { method: 'PUT', path: `/locations/LOC/customValues/${A}`, body: { value: text } }], ['build_workflow', { spec: { name: 'X', graph: [{ type: 'sms', attributes: { body: text } }] } }]]) {
      const r = await run(name, args, deps);
      assert.equal(r.code, 'VALIDATION_FAILED', `${name} ${text}`); assert.match(r.detail, /redaction placeholder|is a mark/);
    }
  }
});

test('edit_workflow: the mark in a trigger or in a new step is refused before any request, also from a file', async () => {
  const edit = (args) => TOOLS.find((t) => t.name === 'edit_workflow').handler({ locationId: LOC, workflowId: 'WID', confirm: true, ...args }, { state: {}, makeGw: () => { throw new Error('a request'); } });
  const ops = [[{ op: 'addTrigger', trigger: { type: 'contact_tag', name: 'x <redacted>' } }], [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { conditions: [{ value: 'Bearer <redacted>' }] } }], [{ op: 'modifyStep', stepId: 's1', attrPatch: { a: 1 } }, { op: 'append', step: { type: 'sms', attributes: { body: 'Use <redacted>' } } }]];
  const file = join(tempDir('ghl-mark-ops-'), 'ops.json');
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
  for (const text of ['<redacted>', 'Bearer <redacted> x', '&lt;redacted&gt;', 'https://example.com/?token=%3Credacted%3E', '<REDACTED>', 'Bearer [redacted]', 'token: [redacted]', 'api_key=[REDACTED]', 'the password is [redacted].', '{"Authorization": "[redacted]"}', 'Authorization: Bearer [redacted]']) assert.equal(hasMark({ a: [text] }), true, text);
  for (const args of [{ '<redacted>': 1 }, { apiKey: '[redacted]' }, { headers: [{ key: 'Authorization', value: '[redacted]' }] }, { headers: { 'X-Token': ' [redacted] ' } }]) assert.equal(hasMark(args), true, JSON.stringify(args));
  for (const text of ['redacted', 'the redacted copy', '< redacted', '<p>redacted</p>', '[redacted]', 'Names are shown as [redacted] in the report.', 'The report has [redacted] parts and a token.']) assert.equal(hasMark({ a: text, name: text }), false, text);
  assert.equal(hasMark(undefined), false); assert.equal(hasMark({ a: null, b: 1 }), false);
});
