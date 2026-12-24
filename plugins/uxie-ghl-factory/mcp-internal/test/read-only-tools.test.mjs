// A tool that is marked read-only, or that declares no write, has no row in write-rules.mjs. If it does send a write, a 503 looks
// like "failed" again. So each of these tools runs here against a fake that notes the methods it really sends.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TOOLS } from '../core/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';

const LOC = 'L'.repeat(20);

// The POST routes that read. "text": the call stands in the handler, but the fake does not get that far; what it posts is a check.
const POSTS_THAT_READ = {
  check_workflow: ['text'],                    // a preview of the next run times of a schedule
  validate_workflow: ['text'],                 // GHL's own validators
  check_snapshot_conflicts: ['text'],          // compares the snapshot with the target accounts
  get_gift_card_sales: ['text'],               // a report
  list_agent_sessions: ['POST /agent-logs/logs'], get_agent_log_filter_values: ['POST /agent-logs/filter-values'], list_agent_contacts: ['POST /agent-logs/contacts'], get_agent_metrics: ['POST /agent-logs/metrics'],
  find_workflows_using: ['POST /workflows/es/search'], get_workflow_linked_assets: ['POST /workflows/es/linked-assets'],
  get_email_template: ['POST /workflows/es/search'],
  get_pipeline_forecast: ['POST /opportunities/forecast/summary', 'POST /opportunities/forecast/column', 'POST /opportunities/forecast/slippage'],
  list_tasks: [`POST /locations/${LOC}/tasks/search`], search_messages: ['POST /conversations/message-search'],
  find_ghl_site: ['POST /stats/url-redirect'], get_funnel: ['POST /funnels/funnel/webinar/sessions'],   // the clicks of redirects; the sessions of a webinar
  // the sign-in for the read of the site history: a short-lived token, nothing in the account
  get_studio_site_history: ['POST /oauth/2/login/signin/refresh'], get_studio_site_diffs: ['POST /oauth/2/login/signin/refresh'], get_studio_generation_status: ['POST /oauth/2/login/signin/refresh'],
};

const WORDS = ['x'.repeat(20), 'a', 'x@example.com', '2026-01-01', '2026-01-01T00:00:00.000Z', 'https://example.com/a', '/a', '#112233', '1', 'America/New_York', '09:00'];
/** Values that the schema of one argument takes: every option of an enum, else one. */
function samples(type, key) {
  const def = type._zod.def;
  const good = (list) => list.filter((v) => type.safeParse(v).success);
  if (def.innerType) return samples(def.innerType, key);
  if (def.type === 'enum') return Object.values(def.entries);
  if (def.type === 'literal') return def.values;
  if (def.type === 'boolean') return [true, false];
  if (def.type === 'number') return good([1, 10, 0]).slice(0, 1);
  if (def.type === 'string' || def.type === 'pipe') return key === 'locationId' ? [LOC] : good(WORDS).slice(0, 1);
  if (def.type === 'array') return good([[samples(def.element, key)[0]]]);
  if (def.type === 'object') return good([Object.fromEntries(Object.entries(def.shape).map(([k, t]) => [k, samples(t, k)[0]]).filter(([, v]) => v !== undefined))]);
  if (def.type === 'union') return def.options.flatMap((o) => samples(o, key)).slice(0, 2);
  return good(['x', {}, []]);
}

/** Two POST routes stand behind a pair of arguments that no single choice reaches. */
const BESIDE = { find_ghl_site: [{ site: 'TEST', includeRedirects: true }], get_funnel: [{ view: 'webinar' }] };
const row = { _id: 'x'.repeat(20), id: 'x'.repeat(20), name: 'TEST', locationId: LOC, alt_id: LOC, status: 'published', type: 'funnel', companyId: 'g'.repeat(20) };
const ANSWERS = [{ ...row, data: [row], rows: [row], steps: [row], count: 1, total: 1, workflowData: { templates: [row] } }, [row], {}, { ...row, type: 'webinar' }];

/** What a tool sends that is not a GET: with the required arguments, with all of them, and with each option of each choice. */
async function writesOf(tool) {
  const sent = new Set();
  const required = {}; const all = {}; const choices = [];
  for (const [key, type] of Object.entries(tool.inputSchema?.shape ?? {})) {
    const values = samples(type, key);
    if (!values.length) continue;
    all[key] = values[0];
    if (!type.safeParse(undefined).success) required[key] = values[0];
    for (const v of values.slice(1)) choices.push([key, v]);
  }
  const note = (json) => async (method, path) => { if (String(method).toUpperCase() !== 'GET') sent.add(`${String(method).toUpperCase()} ${String(path).split('?')[0]}`); return { ok: true, status: 200, json: structuredClone(json) }; };
  for (const args of [required, all, ...(BESIDE[tool.name] ?? []).map((more) => ({ ...required, ...more })), ...choices.flatMap(([key, v]) => [{ ...required, [key]: v }, { ...all, [key]: v }])]) for (const json of ANSWERS) {
    const call = note(json);
    const gw = { call, callWithMeta: call, stream: call, loc: LOC, uid: 'u'.repeat(20), companyId: row.companyId, readBackUntil: async (fn) => ({ hit: await fn(1), attempts: 1 }) };
    const deps = { state: { allowedLocations: new Set([LOC]), tokenFile: null }, makeGw: () => gw, sleep: async () => {}, rereadOptions: { tries: 1, delays: [0], sleep: async () => {} } };
    try { await tool.handler({ ...args, confirm: true }, deps); } catch { /* an answer that does not fit is not the point here */ }
  }
  const inText = /['"`](POST|PUT|PATCH|DELETE)['"`]/.test(String(tool.handler.inner ?? tool.handler));
  return sent.size ? [...sent] : inText ? ['text'] : [];
}

test('no tool outside the table sends a write; the POST routes that only read are named', async () => {
  const fetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('no request leaves this test'); };
  try {
    const found = {};
    for (const tool of TOOLS) if (!WRITE_RULES[tool.name]) { const w = await writesOf(tool); if (w.length) found[tool.name] = w.sort(); }
    assert.deepEqual(found, Object.fromEntries(Object.entries(POSTS_THAT_READ).map(([k, v]) => [k, [...v].sort()])));
  } finally { globalThis.fetch = fetch; }
});

test('a write tool that is marked read-only is found, also behind an option or a helper', async () => {
  const tool = (handler, shape = {}) => ({ name: 't', readOnly: true, inputSchema: z.object({ locationId: z.string(), ...shape }), handler });
  const put = async (deps, id) => { await deps.makeGw().call('put', `/things/${id}`, {}); };
  assert.deepEqual(await writesOf(tool((_, deps) => put(deps, 'A1'))), ['PUT /things/A1']);
  assert.deepEqual(await writesOf(tool((a, deps) => (a.mode === 'fix' ? put(deps, 'A2') : null), { mode: z.enum(['look', 'fix']).optional() })), ['PUT /things/A2']);
  assert.deepEqual(await writesOf(tool(async (a, deps) => { if (a.never) await deps.makeGw().call('DELETE', '/things'); })), ['text']);
  assert.deepEqual(await writesOf(tool(async (_, deps) => { await deps.makeGw().call('GET', '/things'); })), []);
});
