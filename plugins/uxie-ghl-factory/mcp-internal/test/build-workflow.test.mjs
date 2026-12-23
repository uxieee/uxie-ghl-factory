import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';

const buildTool = () => TOOLS.find((candidate) => candidate.name === 'build_workflow');

const tagSpec = () => ({
  name: 'Draft workflow',
  triggers: [],
  graph: [{
    ref: 'tag-contact',
    kind: 'action',
    type: 'add_contact_tag',
    name: 'Tag contact',
    attributes: { tags: ['existing-tag'] },
  }],
});

function buildGateway({
  persistedSteps = 'sent',
  createFails = false,
  existingTags = ['existing-tag'],
  throwAt = null,
  readBackStatus = undefined,
  triggerPostFails = false,
} = {}) {
  const calls = [];
  const postedTriggers = [];
  let sentTemplates = [];
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.includes('/opportunities/pipelines')) return { status: 200, ok: true, json: { pipelines: [] } };
      if (path.includes('/calendars/')) return { status: 200, ok: true, json: { calendars: [] } };
      if (path.includes('/users/')) return { status: 200, ok: true, json: { users: [] } };
      if (path.includes('/forms/')) return { status: 200, ok: true, json: { forms: [] } };
      if (path.includes('/customFields/search')) return { status: 200, ok: true, json: { customFields: [] } };
      if (path.includes('/voice-ai/agents') || path.includes('/ai-employees/agents')) {
        return { status: 404, ok: false, json: {} };
      }
      if (method === 'GET' && path === '/locations/LOC/tags') {
        return { status: 200, ok: true, json: { tags: existingTags.map((name) => ({ name })) } };
      }
      if (method === 'POST' && path === '/locations/LOC/tags') {
        existingTags.push(body.name);
        return { status: 201, ok: true, json: { id: `tag-${existingTags.length}`, name: body.name } };
      }
      if (method === 'POST' && path === '/workflow/LOC') {
        if (throwAt === 'workflow_create') throw new Error('transport lost before workflow create response');
        if (createFails) return { status: 500, ok: false, json: { message: 'create unavailable' } };
        return { status: 201, ok: true, json: { id: 'WID_1' } };
      }
      if (method === 'PUT' && path === '/workflow/LOC/WID_1/auto-save') {
        if (throwAt === 'workflow_auto_save') throw new Error('transport lost after workflow creation');
        sentTemplates = body.workflowData.templates;
        return { status: 200, ok: true, json: {} };
      }
      if (method === 'PUT' && path === '/workflow/LOC/change-status') {
        // bl-1028: build_workflow unpublishes a flow that reads back published; the fixture models the change taking effect.
        if (body?.status === 'draft') readBackStatus = 'draft';
        return { status: 200, ok: true, json: {} };
      }
      if (method === 'GET' && path === '/workflow/LOC/WID_1?includeScheduledPauseInfo=true') {
        return {
          status: 200,
          ok: true,
          json: {
            status: readBackStatus ?? 'draft', // GHL always returns a status; a fresh workflow reads draft (bl-1028)
            workflowData: { templates: persistedSteps === 'sent' ? sentTemplates : [] },
          },
        };
      }
      if (method === 'POST' && path === '/workflow/LOC/trigger') {
        if (triggerPostFails) return { status: 500, ok: false, json: { message: 'Internal Server Error' } };
        postedTriggers.push({ ...body, id: `tr-${postedTriggers.length + 1}` });
        return { status: 201, ok: true, json: { id: `tr-${postedTriggers.length}` } };
      }
      if (method === 'GET' && path.startsWith('/workflow/LOC/trigger?')) {
        return { status: 200, ok: true, json: { triggers: postedTriggers } };
      }
      return { status: 404, ok: false, json: { message: `no fixture for ${method} ${path}` } };
    },
  };
  return { gw, calls };
}

const deps = (gw) => ({ state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, rereadOptions: { sleep: async () => {} } });

test('build_workflow is registered with a permissive object schema for spec', async () => {
  assert.ok(buildTool(), 'build_workflow must exist');
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, { state: {}, makeGw: () => { throw new Error('unused'); } }, [buildTool()]);

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    const schema = listed.tools[0].inputSchema;
    assert.equal(schema.type, 'object');
    assert.deepEqual(schema.required.sort(), ['locationId', 'spec']);
    assert.notEqual(schema.properties.spec.additionalProperties, false,
      'spec must stay permissive so the engine remains the validator');
    assert.equal(schema.properties.ignoreUnresolved.default, false);
  } finally {
    await client.close();
  }
});

test('build_workflow delegates a successful draft to the orchestrator and returns its full report', async () => {
  const { gw, calls } = buildGateway();
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec(), ignoreUnresolved: false },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.wid, 'WID_1');
  assert.deepEqual(
    { authored: result.data.authored, compiled: result.data.compiled, steps: result.data.steps },
    { authored: 1, compiled: 1, steps: 1 },
  );
  assert.equal(result.data.countIntegrity.mismatch, false);
  assert.deepEqual(result.data.createdTags, []);
  assert.deepEqual(result.data.createdTemplates, []);
  assert.deepEqual(result.data.unresolved, []);
  assert.deepEqual(result.data.verify, { pass: 1, issues: [] });
  assert.equal(result.data.builderUrl,
    'https://app.gohighlevel.com/v2/location/LOC/automation/workflow/WID_1');
  assert.equal(result.data.published, false);
  assert.match(result.data.publicationNote, /nothing (?:was|is) published/i);
  assert.equal(
    calls.some(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID_1'),
    false,
    'draft build must never make the publish PUT',
  );
});

test('build_workflow records the read-back status and words the note off it, not off the absence of a publish call', async () => {
  const { gw } = buildGateway({ readBackStatus: 'draft' });
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec(), ignoreUnresolved: false },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.statusReadBack, 'draft');
  assert.equal(result.data.publicationNote, 'Draft-only operation: nothing was published; read back as draft.');
});

// Live-observed defect (out of scope to fix here, see orchestrate.mjs): a workflow can read
// back status:"published" with no publish call and no --publish flag. buildWorkflowData must
// not assert a safety property it never checked — it should surface exactly what it read back.
test('build_workflow corrects a non-draft read-back to draft and reads it back again', async () => {
  const { gw, calls } = buildGateway({ readBackStatus: 'published' });
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec(), ignoreUnresolved: false },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.statusReadBack, 'published');
  assert.match(result.data.publicationNote, /read back as 'published'.*no publish was requested/i);
  assert.equal(
    calls.some(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID_1'),
    false,
    'the correction goes through change-status, never a whole-document PUT of the workflow',
  );
});

test('build_workflow loudly reports authored/compiled/persisted step mismatch together', async () => {
  const { gw } = buildGateway({ persistedSteps: 'none' });
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec() },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.deepEqual(
    { authored: result.data.authored, compiled: result.data.compiled, steps: result.data.steps },
    { authored: 1, compiled: 1, steps: 0 },
  );
  assert.equal(result.data.countIntegrity.mismatch, true);
  assert.match(result.data.countIntegrity.warning, /LOUD.*MISMATCH/i);
  assert.equal(result.data.verify.issues[0].stepCountMismatch.got, 0);
});

test('build_workflow maps unresolved-dependency aborts to a failure with report data', async () => {
  const { gw, calls } = buildGateway();
  const spec = {
    name: 'Blocked workflow',
    triggers: [],
    graph: [{
      ref: 'create-opportunity',
      kind: 'action',
      type: 'create_opportunity',
      name: 'Create opportunity',
      attributes: { name: 'Deal', pipeline: 'Ghost pipeline', status: 'open' },
    }],
  };
  const result = await buildTool().handler(
    { locationId: 'LOC', spec, ignoreUnresolved: false },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'UNRESOLVED_DEPS');
  assert.match(result.detail, /Ghost pipeline/);
  assert.match(result.detail, /unresolved/i);
  assert.equal(result.data.aborted.startsWith('Missing account dependencies:'), true);
  assert.equal(result.data.unresolved[0].name, 'Ghost pipeline');
  assert.deepEqual(result.data.createdTags, []);
  assert.deepEqual(result.data.createdTemplates, []);
  assert.deepEqual(result.data.verify, { pass: 0, issues: [] });
  assert.equal(result.data.builderUrl, null);
  assert.equal(result.data.published, false);
  assert.match(result.data.publicationNote, /nothing (?:was|is) published/i);
  assert.equal(calls.some(({ method, path }) => method === 'POST' && path === '/workflow/LOC'), false);
});

test('build_workflow maps a non-dependency engine abort to ENGINE_ABORT and never throws', async () => {
  const { gw } = buildGateway();
  const spec = {
    name: 'Rejected workflow',
    triggers: [],
    graph: [{
      ref: 'update-opportunity',
      kind: 'action',
      type: 'update_opportunity',
      name: 'Update opportunity',
      attributes: { updates: [{ field: 'status', value: 'won' }] },
    }],
  };

  let result;
  await assert.doesNotReject(async () => {
    result = await buildTool().handler({ locationId: 'LOC', spec }, deps(gw));
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.match(result.detail, /OPP_UNASSOCIATED/);
  assert.deepEqual(result.data.unresolved, []);
  assert.equal(result.data.published, false);
});

test('build_workflow: a 500 to the create is not "failed" but unclear, and the ignored dependency stays in the report', async () => {
  const { gw } = buildGateway({ createFails: true });
  const spec = {
    name: 'Forced unresolved workflow',
    triggers: [],
    graph: [{
      ref: 'create-opportunity',
      kind: 'action',
      // The create-only helper, which is what `create_opportunity` compiled to before it was
      // pointed at the builder's real Create/Update action. It carries no GHL validator, so a step
      // with an unresolved pipeline still compiles — which is what this test needs in order to
      // reach the DOWNSTREAM create failure it is actually about.
      type: 'create_opportunity_strict',
      name: 'Create opportunity',
      attributes: { name: 'Deal', pipeline: 'Ghost pipeline', status: 'open' },
    }],
  };
  const result = await buildTool().handler(
    { locationId: 'LOC', spec, ignoreUnresolved: true },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR', 'the create, not the ignored dependency, caused this answer');
  assert.match(result.detail, /the new workflow "Forced unresolved workflow"/);
  assert.match(result.data.writeError.detail, /create failed: 500/);
  assert.equal(result.data.unresolved[0].name, 'Ghost pipeline');
});

test('an opportunity step whose pipeline never resolved is refused by GHL\'s own guard, not built blind', () => {
  // The safety `create_opportunity` gained by compiling to the action GHL actually validates:
  // before this, the type mapped to the create-only internal helper, which has NO validator, so a
  // pipeline-less step compiled clean, published clean and no-opped at runtime. It is now refused
  // at compile by GHL's own mined guard, and `ignoreUnresolved` does not buy past it: enforcement
  // is a separate gate and build_workflow deliberately exposes no skipEnforcement input.
  return buildTool().handler(
    { locationId: 'LOC', spec: {
      name: 'Forced unresolved workflow',
      triggers: [],
      graph: [{ ref: 'c', kind: 'action', type: 'create_opportunity', name: 'Create opportunity',
        attributes: { name: 'Deal', pipeline: 'Ghost pipeline', status: 'open' } }],
    }, ignoreUnresolved: true },
    deps(buildGateway({ createFails: true }).gw),
  ).then((r) => {
    assert.equal(r.ok, false);
    assert.equal(r.code, 'ENGINE_ABORT');
    assert.match(r.detail, /ENFORCEMENT/);
    assert.match(r.detail, /pipeline_id/);
  });
});

test('build_workflow returns observed dependency resources when transport fails before workflow creation', async () => {
  const { gw } = buildGateway({ existingTags: [], throwAt: 'workflow_create' });
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec() },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.ok(result.data, 'transport abort must carry the partial orchestrator report');
  assert.equal(result.data.aborted !== null, true);
  assert.equal(result.data.failurePhase, 'workflow_create');
  assert.deepEqual(result.data.createdTags, ['existing-tag']);
  assert.deepEqual(result.data.createdTemplates, []);
  assert.equal(result.data.wid, null);
  assert.equal(result.data.builderUrl, null);
  assert.deepEqual(result.data.unresolved, []);
  assert.deepEqual(result.data.verify, { pass: 0, issues: [] });
  assert.match(result.remediation, /Read first: list_workflows .*Do not send the write again/);
});

test('build_workflow returns the observed workflow id and builder URL when transport fails after creation', async () => {
  const { gw } = buildGateway({ throwAt: 'workflow_auto_save' });
  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec() },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_FAILED', 'the draft reads without steps');
  assert.ok(result.data, 'post-create transport abort must retain the observed workflow resource');
  assert.equal(result.data.failurePhase, 'workflow_auto_save');
  assert.equal(result.data.wid, 'WID_1');
  assert.equal(result.data.builderUrl,
    'https://app.gohighlevel.com/v2/location/LOC/automation/workflow/WID_1');
  assert.deepEqual(result.data.createdTags, []);
  assert.deepEqual(result.data.createdTemplates, []);
  assert.equal(result.data.authored, 1);
  assert.equal(result.data.compiled, 1);
  assert.equal(result.data.steps, 0);
  assert.match(result.remediation, /Read: get_workflow_digest .*WID_1.*EXISTS as a draft/);
});

test('build_workflow maps a known dependency HTTP failure through fromHttp with partial cleanup data', async () => {
  const upstreamCredential = 'eyJhbGciOiJIUzI1NiJ9.build-dependency-credential-fixture.signature';
  const { gw, calls } = buildGateway({ existingTags: [] });
  const inner = gw.call;
  gw.call = async (method, path, body) => {
    if (method === 'POST' && path === '/locations/LOC/tags') {
      calls.push({ method, path, body });
      return {
        status: 500,
        ok: false,
        json: { message: 'tag create rejected', authorization: upstreamCredential },
      };
    }
    return inner(method, path, body);
  };

  const result = await buildTool().handler(
    { locationId: 'LOC', spec: tagSpec() },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_FAILED', 'the tag list shows no new tag');
  assert.equal(result.data.writeError.code, 'HTTP_500');
  assert.equal(result.data.failurePhase, 'tag_create');
  assert.equal(result.data.failureHttp.status, 500);
  assert.equal(result.data.failureHttp.body.authorization, '<redacted>');
  assert.equal(JSON.stringify(result).includes(upstreamCredential), false);
  assert.match(result.remediation, /Directly before you send it again, read once more/);
  assert.equal(calls.filter((c) => c.method === 'POST' && c.path === '/locations/LOC/tags').length, 1);
  assert.equal(calls.some(({ method, path }) => (
    method === 'POST' && path === '/workflow/LOC'
  )), false);
});

const triggerSpec = () => ({ ...tagSpec(), triggers: [{ ref: 't', type: 'contact_tag', name: 'Tagged', filters: [{ field: 'tagsAdded', value: 'existing-tag' }] }] });

// 2026-09-28 (coordinator): a build whose trigger POST was refused is NOT ok. It used to answer ok:true + partial with a loud
// warning; live, ivr_incoming_call was refused while the build reported success. It now answers VERIFY_FAILED, naming the
// draft that exists, and still carries the same integrity report as data.
test('build_workflow FAILS (VERIFY_FAILED) when a trigger POST failed, and still reports count-integrity + partial:true', async () => {
  const { gw } = buildGateway({ triggerPostFails: true });
  const result = await buildTool().handler({ locationId: 'LOC', spec: triggerSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(result.ok, false, 'a workflow whose trigger was refused never fires — not a success');
  assert.equal(result.code, 'VERIFY_FAILED');
  assert.match(result.remediation, /EXISTS as a draft: do not build it again/);
  assert.match(result.data.writeError.detail, /EXISTS as a draft/);
  assert.equal(result.data.partial, true);
  assert.deepEqual({
    authored: result.data.triggerIntegrity.authored, posted: result.data.triggerIntegrity.posted,
    failed: result.data.triggerIntegrity.failed, persisted: result.data.triggerIntegrity.persisted,
    mismatch: result.data.triggerIntegrity.mismatch,
  }, { authored: 1, posted: 0, failed: 1, persisted: 0, mismatch: true });
  assert.match(result.data.triggerIntegrity.warning, /LOUD TRIGGER MISMATCH/);
  assert.ok(result.data.warnings.some((w) => /TRIGGERS FAILED/.test(w)));
});

// HighLevel answers 503 to one write of a build and has saved it all the same. The build goes on with what the read finds.
for (const [name, write] of [['the create', 'POST /workflow/LOC'], ['the auto-save', 'PUT /workflow/LOC/WID_1/auto-save'], ['a trigger', 'POST /workflow/LOC/trigger']]) {
  test(`build_workflow: 503 to ${name}, but it is saved → one clean build, and nothing is sent twice`, async () => {
    const { gw, calls } = buildGateway();
    const inner = gw.call;
    let listed = [];
    gw.call = async (method, path, body) => {
      if (method === 'GET' && path.startsWith('/workflow/LOC/list?')) return { status: 200, ok: true, json: { rows: listed } };
      const answer = await inner(method, path, body);
      if (`${method} ${path}` === 'POST /workflow/LOC') listed = [{ _id: 'WID_1', name: body.name, parentId: body.parentId ?? null }];
      return `${method} ${path}` === write ? { status: 503, ok: false, json: { message: 'upstream' } } : answer;
    };
    const result = await buildTool().handler({ locationId: 'LOC', spec: triggerSpec(), ignoreUnresolved: false }, deps(gw));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 700));
    assert.equal(result.data.wid, 'WID_1');
    assert.equal(result.data.partial, false);
    assert.equal(result.data.answer, 'saved');
    assert.equal(calls.filter((c) => `${c.method} ${c.path}` === write).length, 1);
  });
}

test('build_workflow names each trigger that was not saved, and only those', async () => {
  const { gw, calls } = buildGateway();
  const inner = gw.call; const stored = [];
  gw.call = async (method, path, body) => {
    if (method === 'POST' && path === '/workflow/LOC/trigger') { calls.push({ method, path, body }); if (body.name !== 'Second') return { status: 503, ok: false, json: { message: 'upstream' } }; stored.push({ ...body, id: 'T2' }); return { status: 200, ok: true, json: { id: 'T2' } }; }
    return method === 'GET' && path.startsWith('/workflow/LOC/trigger?') ? { status: 200, ok: true, json: stored } : inner(method, path, body);
  };
  const [one] = triggerSpec().triggers;
  const spec = { ...triggerSpec(), triggers: ['First', 'Second', 'Third'].map((name) => ({ ...one, ref: name.toLowerCase(), name })) };
  const result = await buildTool().handler({ locationId: 'LOC', spec, ignoreUnresolved: false }, deps(gw));
  // The reads of one call share 6.5 seconds: after the first trigger there is time for one read only, so the third is "unclear".
  assert.equal(result.code, 'VERIFY_UNCLEAR', JSON.stringify(result).slice(0, 700));
  assert.match(result.detail, /^It is unclear whether HighLevel saved the new trigger "Third": .* Not saved: the new trigger "First"\.$/);
  assert.doesNotMatch(result.detail, /Second/);
  assert.match(result.remediation, /EXISTS as a draft: do not build it again, add what is missing with edit_workflow/);
});

test('build_workflow: somebody else\'s trigger of the same type is not the one that was sent', async () => {
  const { gw } = buildGateway(); const inner = gw.call;
  const [one] = triggerSpec().triggers;
  gw.call = async (method, path, body) => (method === 'POST' && path === '/workflow/LOC/trigger' ? { status: 503, ok: false, json: {} }
    : method === 'GET' && path.startsWith('/workflow/LOC/trigger?') ? { status: 200, ok: true, json: [{ ...one, name: 'Stray', id: 'TX' }] } : inner(method, path, body));
  const result = await buildTool().handler({ locationId: 'LOC', spec: triggerSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(result.code, 'VERIFY_UNCLEAR', JSON.stringify(result).slice(0, 500));
  assert.match(result.detail, /the new trigger "Tagged": .* New, but not as sent: "Stray" TX/);
});

// The engine sends a refused trigger again after a short wait. After an unclear end that would make a second trigger.
test('build_workflow: a trigger without an answer is sent once, although the engine tries again', async () => {
  const { gw, calls } = buildGateway();
  const inner = gw.call;
  gw.call = async (method, path, body) => {
    if (path === '/workflow/LOC/trigger') { calls.push({ method, path, body }); throw new Error('fetch failed'); }
    return path.startsWith('/workflow/LOC/trigger?') ? { status: 502, ok: false, json: {} } : inner(method, path, body);
  };
  const result = await buildTool().handler({ locationId: 'LOC', spec: triggerSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(result.code, 'VERIFY_UNCLEAR', JSON.stringify(result).slice(0, 500));
  assert.equal(calls.filter((c) => c.method === 'POST' && c.path === '/workflow/LOC/trigger').length, 1);
});

test('build_workflow: a clean trigger build is not partial', async () => {
  const { gw } = buildGateway();
  const result = await buildTool().handler({ locationId: 'LOC', spec: triggerSpec(), ignoreUnresolved: false }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(result.data.partial, false);
  assert.equal(result.data.triggerIntegrity.mismatch, false);
});

// A failed account-list read degrades to [] exactly like an account with none, so "missing" for a
// name that exists was the only answer the abort could give. It now says which lists were UNREAD.
test('an unresolved-dependency abort names the account lists that could not be read', async () => {
  const { gw } = buildGateway();
  const inner = gw.call;
  gw.call = async (method, path, body) => (path.includes('/opportunities/pipelines')
    ? { status: 503, ok: false, json: { message: 'upstream reset' } } : inner(method, path, body));
  const spec = { name: 'Blocked workflow', triggers: [], graph: [{ ref: 'co', kind: 'action', type: 'create_opportunity',
    name: 'Create opportunity', attributes: { name: 'Deal', pipeline: 'Real pipeline', status: 'open' } }] };
  const result = await buildTool().handler({ locationId: 'LOC', spec, ignoreUnresolved: false }, deps(gw));
  assert.equal(result.ok, false);
  assert.match(result.detail, /could not be READ.*pipelines \(HTTP 503\)/); assert.equal(result.data.aborted, 'Missing account dependencies: see detail.', 'said once');
  assert.ok(result.data.unreadableEntities.some((u) => u.key === 'pipelines' && u.status === 503));
});

// bl-187: every find_contact build read "LOUD STEP-COUNT MISMATCH" + partial:true, because a
// container compiles to more templates than authored nodes. Live case: 5 authored -> 7 persisted.
test('step-count integrity: container extras are not a mismatch; a drop or a persist gap is', async () => {
  const { stepCountIntegrity } = await import('../core/tools.mjs');
  const finder = stepCountIntegrity({ authored: 5, compiled: 7, steps: 7 });
  assert.equal(finder.mismatch, false);
  assert.match(finder.warning, /extra 2 are container/);
  assert.equal(stepCountIntegrity({ authored: 3, compiled: 3, steps: 3 }).mismatch, false);
  const unpersisted = stepCountIntegrity({ authored: 3, compiled: 3, steps: 0 });
  assert.equal(unpersisted.mismatch, true);
  assert.match(unpersisted.warning, /LOUD.*stored a different number/);
  const dropped = stepCountIntegrity({ authored: 5, compiled: 4, steps: 4 });
  assert.equal(dropped.mismatch, true);
  assert.match(dropped.warning, /fewer steps compiled than nodes were authored/);
});
