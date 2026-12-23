// A read hides a secret behind the mark "<redacted>". An agent that changed one word of such a text and wrote it back stored the
// mark over the real secret, and the tool said ok. Now no tool that writes takes the mark, and a tool that writes a whole object
// sends the stored text for what the caller did not change.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS, noisy } from './helpers/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { OWN_HANDLING, hasMark, keepStored } from '../core/never-store-the-mark.mjs';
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
  assert.match(r.detail, /stands for a secret that was hidden when this text was read.*would destroy the real secret/, name); assert.match(r.remediation, /^Nothing was sent\. .*change only the other/, name);
};

for (const [tool, c] of Object.entries(CASES)) {
  test(`${tool}: read, change one word, write back → refused, nothing is sent, and the stored secret is unchanged`, async () => {
    const w = await world(c); const before = JSON.stringify(w.stored);
    const shown = await w.read();
    assert.ok(hasMark(shown.data), 'the read hides the secret'); assert.match(shown.hidden, /cannot be written back/);
    for (const confirm of [true, false]) {
      const from = w.calls.length;
      refusedAs(await w.ask(tool, { ...c.back(shown.data.json), confirm }), tool);
      const sent = w.calls.slice(from);
      assert.deepEqual(tool in OWN_HANDLING ? sent.filter((x) => !x.startsWith('GET')) : sent, [], `confirm ${confirm}`);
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

test('update_form_data: the label of ANOTHER field, with the whole list from a read → the stored text goes back, not the mark', async () => {
  const c = CASES.update_form_data; const w = await world(c);
  const { fields, formAction } = (await w.read()).data.json.form.formData.form;
  assert.ok(hasMark(fields) && hasMark(formAction));
  const changed = fields.map((f) => (f.tag === 'first_name' ? { ...f, label: 'Your first name' } : f));
  const preview = await w.ask('update_form_data', { formId: A, fields: changed, formAction });
  assert.equal(preview.code, 'CONFIRM_REQUIRED', JSON.stringify(preview).slice(0, 500));
  for (const list of [changed, [...changed].reverse()]) {
    const r = await w.ask('update_form_data', { formId: A, fields: list, formAction, confirm: true });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(r.data.verified, true);
    const stored = w.stored.form.formData.form;
    assert.equal(stored.fields.find((f) => f.tag === 'email').label, TEXT); assert.equal(stored.fields.find((f) => f.tag === 'first_name').label, 'Your first name'); assert.equal(stored.formAction.thankyouText, TEXT); assert.equal(hasMark(w.stored), false);
  }
  // A new field with the mark, or the mark in another place, has no stored text.
  for (const args of [{ fields: [...changed, { tag: 'city', type: 'text', label: fields[0].label }] }, { fields: changed.map((f) => (f.tag === 'first_name' ? { ...f, label: fields[0].label } : f)) }, { name: fields[0].label }]) refusedAs(await w.ask('update_form_data', { formId: A, ...args, confirm: true }), JSON.stringify(args).slice(0, 80));
  await w.close();
});

test('every tool that writes refuses the mark, before any request and also without confirm; these have their own handling', async () => {
  const writes = TOOLS.filter((t) => t.name === 'raw_request' || (!t.readOnly && (t.capabilities ?? []).some((x) => x.method !== 'GET')));
  assert.equal(writes.length, Object.keys(WRITE_RULES).length);
  assert.deepEqual(writes.map((t) => t.name).filter((n) => n in OWN_HANDLING).sort(), ['build_workflow', 'edit_workflow', 'raw_request', 'repair_workflow', 'update_form_data']);
  for (const why of Object.values(OWN_HANDLING)) assert.ok(why.length > 10);
  for (const t of writes.filter((x) => !(x.name in OWN_HANDLING))) for (const args of [{ locationId: LOC, any: 'a <redacted> b' }, { deep: [{ x: { y: '&lt;redacted&gt;' } }], confirm: true }]) {
    refusedAs(await t.handler(args, { state: {}, makeGw: () => { throw new Error('a request'); } }), t.name);
  }
});

test('raw_request: the mark is refused in each form of it', async () => {
  for (const text of ['Use <redacted>', '<p>Use &lt;redacted&gt;</p>', 'https://example.com/?a=%3Credacted%3E']) {
    const r = await TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: LOC, method: 'PUT', path: `/locations/LOC/customValues/${A}`, body: { value: text }, confirm: true }, { state: {}, makeGw: () => ({ call: async () => { throw new Error('a request'); } }) });
    assert.equal(r.code, 'VALIDATION_FAILED', text); assert.match(r.detail, /redaction placeholder.*value/);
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

test('the mark is known in the forms in which a text carries it, and only those', () => {
  for (const text of ['<redacted>', 'Bearer <redacted> x', '&lt;redacted&gt;', 'https://example.com/?token=%3Credacted%3E', '<REDACTED>']) assert.equal(hasMark({ a: [text] }), true, text);
  assert.equal(hasMark({ '<redacted>': 1 }), true, 'as a key');
  for (const text of ['redacted', 'the redacted copy', '< redacted', '<p>redacted</p>']) assert.equal(hasMark({ a: text }), false, text);
  assert.equal(hasMark(undefined), false);
});

test('keepStored: only a text that is exactly as the read showed it is put back', () => {
  const stored = [{ id: 'x', label: TEXT, n: 1 }, { id: 'y', label: 'Plain', token: 'abc' }];
  const shown = [{ id: 'x', label: 'Use Bearer <redacted> here.', n: 1 }, { id: 'y', label: 'Plain', token: '<redacted>' }];
  assert.deepEqual(keepStored(shown, stored), stored); assert.deepEqual(keepStored([shown[1], shown[0]], stored), [stored[1], stored[0]], 'by id, not by place');
  assert.equal(keepStored(shown.map((f) => ({ ...f, label: again(f.label) })), stored)[0].label, 'Use Bearer <redacted> there.');
  assert.equal(keepStored([{ ...shown[0], id: 'new' }], stored)[0].label, shown[0].label); assert.deepEqual(keepStored({ a: 1 }, undefined), { a: 1 });
});
