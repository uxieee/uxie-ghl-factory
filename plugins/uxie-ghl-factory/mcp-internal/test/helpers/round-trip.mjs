// An agent reads a stored text, changes one word and writes it back. A HighLevel that keeps its state, and one case for each tool.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

const ID = (letter) => letter.repeat(20);
const A = ID('a'); const LOC = 'LOC';
const raw = (path) => ({ tool: 'raw_request', args: { locationId: LOC, method: 'GET', path } });
const again = (text) => text.replace('here', 'there');
const word = (secret) => `Use ${secret} here.`;

const step = (id, order, type, attributes, next, parentKey) => ({ id, type, name: `Step ${order}`, next, parentKey, order, attributes: { type, ...attributes } });
const workflow = (secret) => ({ _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 7, locationId: LOC, workflowData: { templates: [
  step('s1', 0, 'add_contact_tag', { tags: ['old'] }, 's2', null),
  step('s2', 1, 'custom_webhook', { event: 'CUSTOM', method: 'POST', url: 'https://hooks.example.com/x', headers: [{ key: 'X-Note', value: `note ${secret} here` }], body: `{"note":"Use ${secret} here."}`, saveResponse: false }, 's3', 's1'),
  step('s3', 2, 'custom_code', { code: `const note = "Use ${secret} here.";\nreturn { note };`, language: 'javascript' }, null, 's2'),
] } });
const retag = (templates) => templates.map((t) => (t.id === 's1' ? { ...t, attributes: { ...t.attributes, tags: ['new'] } } : t));
const workflowCase = { state: workflow, get: (path, s) => (/\/trigger/.test(path) ? { triggers: [] } : /sticky-notes/.test(path) ? { data: [], count: 0 } : /marketplace/.test(path) ? { actions: [], triggers: [] } : /customFields/.test(path) ? { customFields: [] } : /customValues/.test(path) ? { customValues: [] }
  : /phone-system/.test(path) ? { phoneNumbers: [] } : path.startsWith('/workflow/LOC/WID') ? s : {}), write: /^PUT \/workflow\/LOC\/WID/, apply: (s, body) => { Object.assign(s, body, { version: s.version + 1 }); }, read: { tool: 'export_workflow', args: { locationId: LOC, workflowId: 'WID' } } };

const values = { state: (secret) => ({ rows: [{ id: A, name: 'TEST-A', value: word(secret) }] }), get: (_, s) => ({ customValues: s.rows }), write: /^PUT \/locations\/LOC\/customValues\//, apply: (s, body) => { Object.assign(s.rows[0], body); }, read: raw('/locations/LOC/customValues') };
const valueOf = (data) => again(data.json.customValues[0].value);

/** state(secret); get(path, state); write: the write; apply(state, body); read: the call that shows the text; send(data of the read) → the write call. */
export const ROUND_TRIPS = {
  manage_custom_value: { ...values, send: (d) => ({ tool: 'manage_custom_value', args: { action: 'update', id: A, expectedName: 'TEST-A', name: 'TEST-A', value: valueOf(d) } }) },
  'raw_request on a custom value': { ...values, send: (d) => ({ tool: 'raw_request', args: { method: 'PUT', path: `/locations/LOC/customValues/${A}`, body: { name: 'TEST-A', value: valueOf(d) } } }) },
  manage_snippets: { state: (secret) => ({ rows: [{ _id: A, name: 'TEST-A', isFolder: false, template: { body: word(secret), attachments: [] }, useForLiveChat: false, urlAttachments: [] }] }), get: (_, s) => s.rows, write: /^PUT \/snippets\//, apply: (s, body) => { Object.assign(s.rows[0], body); },
    read: raw('/snippets/LOC'), send: (d) => ({ tool: 'manage_snippets', args: { action: 'update', id: A, expectedName: 'TEST-A', body: again(d.json[0].template.body) } }) },
  update_convai_agent: { state: (secret) => ({ id: A, name: 'Old', employeeName: 'Old', mode: 'off', channels: ['SMS'], goal: word(secret), personality: 'Kind.', instructions: 'None.', actions: null, locationId: LOC }), get: (path, s) => (/outbound/.test(path) ? [] : s), write: /^PUT \/ai-employees\/employees\//,
    apply: (s, body) => { Object.assign(s, body); }, read: raw(`/ai-employees/employees/${A}`), send: (d) => ({ tool: 'update_convai_agent', args: { agentId: A, spec: { goal: again(d.json.goal) } } }) },
  update_form_data: { state: (secret) => ({ form: { _id: A, name: 'Form', locationId: LOC, formData: { form: { fields: [{ tag: 'email', type: 'email', label: word(secret) }, { tag: 'first_name', type: 'text', label: 'First here' }], style: {} } } } }), get: (_, s) => s, write: /^POST \/forms\//, apply: (s, body) => { Object.assign(s.form, body); },
    read: raw(`/forms/${A}`), send: (d) => ({ tool: 'update_form_data', args: { formId: A, fields: d.json.form.formData.form.fields.map((f) => (f.tag === 'first_name' ? { ...f, label: again(f.label) } : f)) } }) },
  build_funnel_page: { state: null, get: (path, s) => (/funnel\/fetch/.test(path) ? { data: { _id: 'F1', name: 'F', locationId: LOC, steps: [{ id: 'S1', name: 'Step', type: 'optin_funnel_page', pages: ['P1'] }] } } : /funnels\/page\//.test(path) ? { _id: 'P1', locationId: LOC, funnelId: 'F1', name: 'Step', url: '/s', meta: { title: 'T' } }
    : /get-versions/.test(path) ? [{ version_id: 'v1', pageType: 'draft', updated_at: { _seconds: 1, _nanoseconds: 0 } }] : s), write: /^POST \/funnels\/builder\/autosave\//, apply: (s, body) => { Object.assign(s, body.pageData); }, read: raw('/funnels/builder/page/data?pageId=P1'),
    first: (secret) => ({ tool: 'build_funnel_page', args: { funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [{ columns: [{ widthPct: 100, elements: [{ meta: 'heading', html: `<h1>${word(secret)}</h1>`, tag: 'h1' }] }] }] } }),
    send: (d) => { const node = d.json.sections[0].elements.find((e) => e.meta === 'heading'); return { tool: 'build_funnel_page', args: { funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Step', edits: [{ op: 'set', nodeId: node.id, extra: { text: { value: again(node.extra.text.value) } } }] } }; } },
  'repair_workflow {templates}': { ...workflowCase, isTagOnly: true, send: (d) => ({ tool: 'repair_workflow', args: { workflowId: 'WID', templates: retag((d.workflow ?? d.body ?? d).workflowData.templates) } }) },
  'repair_workflow {spec}': { ...workflowCase, isTagOnly: true, read: { tool: 'export_workflow', args: { locationId: LOC, workflowId: 'WID', format: 'spec' } },
    send: (d) => { const spec = structuredClone(d.spec ?? d); const tag = spec.graph.find((n) => n.type === 'add_contact_tag'); tag.attributes.tags = ['new']; return { tool: 'repair_workflow', args: { workflowId: 'WID', spec } }; } },
};

/**
 * One round trip through the real server. status: how HighLevel answers the write that it stores. noisy: the wrapper of the common fake.
 * → { before, after: the stored state as text, first, answer, seen: the answers of the read, the write and the read after it, as text }
 */
export async function roundTrip(registerTools, c, secret, { status = 200, noisy = (gw) => gw, state = {} } = {}) {
  const stored = c.state?.(secret) ?? { sections: [], popupsList: [] };
  const call = async (method, path, body) => {
    if (c.write.test(`${method} ${path}`)) { c.apply(stored, structuredClone(body)); return status < 300 ? { ok: true, status, json: structuredClone(stored) } : { ok: false, status, json: { message: 'upstream' } }; }
    return { ok: true, status: 200, json: structuredClone(c.get(path, stored)) };
  };
  const gw = noisy({ rail: 'jwt', uid: 'USER1', loc: LOC, companyId: 'CMP', call, readBackUntil: async (fn) => { const hit = await fn(1); return { hit, attempts: 1, last: hit }; } });
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  registerTools(server, { state: { allowedLocations: new Set([LOC]), ...state }, sleep: async () => {}, rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, makeGw: () => gw });
  const client = new Client({ name: 'test-client', version: '0.0.0' }); const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  const ask = async ({ tool, args }) => (await client.callTool({ name: tool, arguments: { locationId: LOC, ...args } })).content[0].text;
  try {
    if (c.first) {   // a page that somebody filled in the builder: the tool itself takes no such token in page code
      const plan = c.first('PLACE'); const made = await ask({ ...plan, args: { ...plan.args, confirm: true } });
      if (JSON.parse(made).ok !== true && status < 300) throw new Error(`the first build failed: ${made.slice(0, 900)}`);
      Object.assign(stored, JSON.parse(JSON.stringify(stored).replaceAll('PLACE', () => secret)));
    }
    const before = JSON.stringify(stored);
    const first = await ask(c.read);
    const sent = c.send(JSON.parse(first).data);
    const answer = await ask({ ...sent, args: { ...sent.args, confirm: true } });
    return { before, first, sent, answer, after: JSON.stringify(stored), seen: await ask(c.read) };
  } finally { await client.close(); }
}
