// bl-1028 (orchestrator 2026-11-10, SAFETY): build_workflow must leave EVERY flow type in draft, checked on a separate GET, and never
// publish without the two-step gate. Measured 2026-11-10: a TEST-CONF agent-type flow (workflowType 'agent', one unbound conv_ai_trigger)
// built by build_workflow read back as PUBLISHED straight after the build. Our create and autosave bodies say status 'draft'; GHL
// publishes the agent-type flow on save. The fake gateway below models that measured behaviour: an autosave with workflowType 'agent'
// reads back published, and a change-status to draft clears it. The plain build is the control.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const buildTool = () => TOOLS.find((candidate) => candidate.name === 'build_workflow');

function gateway() {
  const state = { status: 'draft', templates: [], workflowType: undefined, triggers: [], calls: [] };
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      state.calls.push({ method, path });
      if (path.includes('/opportunities/pipelines')) return { status: 200, ok: true, json: { pipelines: [] } };
      if (path.includes('/calendars/')) return { status: 200, ok: true, json: { calendars: [] } };
      if (path.includes('/users/')) return { status: 200, ok: true, json: { users: [] } };
      if (path.includes('/forms/')) return { status: 200, ok: true, json: { forms: [] } };
      if (path.includes('/customFields/search')) return { status: 200, ok: true, json: { customFields: [] } };
      if (path.includes('/voice-ai/agents') || path.includes('/ai-employees/agents')) return { status: 404, ok: false, json: {} };
      if (method === 'GET' && path === '/locations/LOC/tags') return { status: 200, ok: true, json: { tags: [{ name: 'existing-tag' }] } };
      if (method === 'POST' && path === '/workflow/LOC') return { status: 201, ok: true, json: { id: 'WID_1', status: 'draft' } };
      if (method === 'PUT' && path === '/workflow/LOC/WID_1/auto-save') {
        state.templates = body.workflowData.templates;
        state.workflowType = body.workflowType;
        // The measured behaviour: an agent-type flow is published by GHL on save.
        if (body.workflowType === 'agent') state.status = 'published';
        return { status: 200, ok: true, json: {} };
      }
      if (method === 'POST' && path === '/workflow/LOC/trigger') {
        state.triggers.push(body);
        return { status: 201, ok: true, json: { id: `tr-${state.triggers.length}` } };
      }
      if (method === 'GET' && path === '/workflow/LOC/trigger?workflowId=WID_1') return { status: 200, ok: true, json: { triggers: state.triggers } };
      if (method === 'GET' && path.startsWith('/workflow/LOC/WID_1?')) {
        return { status: 200, ok: true, json: { _id: 'WID_1', id: 'WID_1', name: 'x', status: state.status, version: 2, workflowType: state.workflowType,
          workflowData: { templates: state.templates } } };
      }
      if (method === 'PUT' && path === '/workflow/LOC/change-status') {
        if (body.status === 'draft') state.status = 'draft';
        return { status: 200, ok: true, json: {} };
      }
      return { status: 404, ok: false, json: { message: `no fixture for ${method} ${path}` } };
    },
  };
  return { gw, state };
}
const deps = (gw) => ({ state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw });

const plainSpec = () => ({
  name: 'Plain draft', triggers: [],
  graph: [{ ref: 'tag', kind: 'action', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['existing-tag'] } }],
});
const agentSpec = () => ({
  name: 'Agent draft', workflowType: 'agent',
  triggers: [{ ref: 'ft', type: 'conv_ai_trigger', name: 'Chat Initiated', filters: [] }],
  graph: [{ ref: 'm', kind: 'action', type: 'conversationai_custom_message', name: 'Conformance message',
    attributes: { message: 'draft check', waitForReply: false } }],
});

test('control: a plain build reads back draft on a separate GET', async () => {
  const { gw } = gateway();
  const r = await buildTool().handler({ locationId: 'LOC', spec: plainSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const after = await gw.call('GET', '/workflow/LOC/WID_1?includeScheduledPauseInfo=true');
  assert.equal(after.json.status, 'draft');
});

test('bl-1028: an agent-type build leaves the flow in DRAFT, checked on a separate GET', async () => {
  const { gw } = gateway();
  const r = await buildTool().handler({ locationId: 'LOC', spec: agentSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(r.ok, true, `precondition: the agent-type build must succeed: ${JSON.stringify(r).slice(0, 300)}`);
  const after = await gw.call('GET', '/workflow/LOC/WID_1?includeScheduledPauseInfo=true');
  assert.equal(after.json.status, 'draft', 'build_workflow must not leave an agent-type flow published: it has no publish step and never publishes');
});

// bl-1572: the round-trip read stands for the draft check of a plain build. An agent-type flow is read once more, later.
test('an agent-type flow that GHL publishes only after the first read is put back to draft too', async () => {
  const { gw, state } = gateway();
  const inner = gw.call; let reads = 0;
  gw.call = async (method, path, body) => {
    const plain = state.status;
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID_1?') && (reads += 1) === 1) state.status = 'draft';
    const r = await inner(method, path, body);
    if (reads === 1 && plain === 'published') state.status = 'published';
    return r;
  };
  const r = await buildTool().handler({ locationId: 'LOC', spec: agentSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  assert.equal(r.data.statusReadBack, 'draft', 'the first read says draft');
  assert.deepEqual([r.data.draftCorrection?.observed, state.status], ['published', 'draft']);
  assert.equal(r.data.draftChecked.separateGet, true);
});

test('draftChecked says which read it was: of its own for an agent-type flow and after a correction, else the round-trip read', async () => {
  const run = async (spec, change = () => {}) => {
    const { gw, state } = gateway(); change(state);
    const r = await buildTool().handler({ locationId: 'LOC', spec, ignoreUnresolved: false }, deps(gw));
    return [r.data.draftChecked, state.calls.filter((c) => c.method === 'GET' && c.path.startsWith('/workflow/LOC/WID_1?')).length];
  };
  assert.deepEqual(await run(plainSpec()), [{ wid: 'WID_1', status: 'draft', separateGet: false, read: 'the round-trip read, after the last write' }, 1]);
  assert.deepEqual(await run(agentSpec()), [{ wid: 'WID_1', status: 'draft', separateGet: true, read: 'a read of its own' }, 3], 'round trip, draft check, and again after the correction');
  assert.deepEqual(await run(plainSpec(), (state) => { state.status = 'published'; }), [{ wid: 'WID_1', status: 'draft', separateGet: true, read: 'a read of its own' }, 3]);
});

test('a plain build that reads back published is put back to draft, and one that cannot be read is no success', async () => {
  const { gw, state } = gateway();
  const inner = gw.call;
  gw.call = async (method, path, body) => { const r = await inner(method, path, body); if (path.endsWith('/auto-save')) state.status = 'published'; return r; };
  const r = await buildTool().handler({ locationId: 'LOC', spec: plainSpec(), ignoreUnresolved: false }, deps(gw));
  assert.deepEqual([r.ok, r.data.draftCorrection?.observed, state.status], [true, 'published', 'draft']);
  const other = gateway(); const ask = other.gw.call;
  other.gw.call = async (method, path, body) => (method === 'GET' && path.startsWith('/workflow/LOC/WID_1?') ? { status: 500, ok: false, json: { status: 'draft' } } : ask(method, path, body));
  const lost = await buildTool().handler({ locationId: 'LOC', spec: plainSpec(), ignoreUnresolved: false }, deps(other.gw));
  assert.equal(lost.ok, false);
  assert.match(lost.data.aborted, /HTTP 500/);
});
