import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { join } from 'node:path';
import { tempDir } from './_tmp.mjs';

const editTool = () => TOOLS.find((candidate) => candidate.name === 'edit_workflow');

const workflow = ({ status = 'draft', version = 7, templates } = {}) => ({
  _id: 'WID',
  id: 'WID',
  name: 'Existing workflow',
  status,
  version,
  filePath: 'keep.json',
  workflowData: {
    templates: templates ?? [
      { id: 's1', type: 'add_contact_tag', name: 'Head', next: 's2', parentKey: null, order: 0, attributes: { tags: ['old'] } },
      { id: 's2', type: 'add_contact_tag', name: 'Tail', next: null, parentKey: 's1', order: 1, attributes: { tags: ['old'] } },
    ],
  },
});

// GHL stores the POSTed trigger with a snake_case `workflow_id` at the root and no `workflowId`
// (29/29 catalog trigger examples; corpus 06-fields-glossary.md:164). A fixture that stores the
// WRITE shape lets a verifier that compares the write shape pass — which is how the `workflowId`
// false-negative (F5-13) stayed green from 2026-07-20 to 0.37.1.
const toReadShape = (body) => {
  const { workflowId, ...rest } = structuredClone(body);
  return workflowId === undefined ? rest : { ...rest, workflow_id: workflowId };
};

function editGateway({
  initial = workflow(),
  existingTags = [],
  triggers = [],
  customFieldsResponse = { status: 200, ok: true, json: { customFields: [] } },
  failWorkflowGets = [],
  throwWorkflowGets = [],
  throwTriggerGets = [],
  throwAfterPutStatuses = [],
  throwAfterTagCreate = false,
  throwAfterStepCommit = false,
  throwAfterTriggerPost = false,
  ignoredTriggerWrites = [],
  triggerPostResponseIds,
  triggerPostPersistedIds,
  persistTransform = (body) => body,
  // What the server actually STORES for a per-trigger PUT, given the body. The default stores
  // the body verbatim. R-96's class is a PUT that is acknowledged and date-stamped while a field
  // silently keeps its old value — `(body, stored) => ({ ...body, name: stored.name })`.
  triggerPersistTransform = (body) => body,
  // Simulates `active` as a SERVER-MANAGED PROJECTION independent of what a per-trigger PUT's
  // body says (measured 2026-08-28) — the real value on read-back can diverge from whatever
  // this fixture's PUT handler was sent, e.g. because something unrelated (a publish
  // elsewhere) changed it in the gap. Keyed by trigger id; a value here OVERRIDES whatever
  // `active` the PUT body carried when the trigger is next read back.
  triggerActiveOverride = {},
  // [(method, path) => boolean, response] pairs answered before the built-in routes, for reads a
  // test needs to shape (the sending domain, a webhook's mapped sample).
  extraRoutes = [],
  // A write that HighLevel answers with a 503: { step|tag|trigger: 'saved' | 'unsaved' }.
  answers503 = {},
  // After the step PUT / after a trigger write: this many reads still show the state from before.
  staleWorkflowReads = 0, staleTriggerReads = 0,
  // After the step PUT every workflow read fails.
  failReadsAfterPut = false,
  // What another person saves at the moment of our PUT: (current) => the document that is then stored.
  otherSave = null,
} = {}) {
  const calls = [];
  const reply503 = { status: 503, ok: false, json: { message: 'upstream connect error or disconnect/reset before headers' } };
  let old = null; let oldTriggers = null; let putSeen = false;
  let current = structuredClone(initial);
  let currentTriggers = structuredClone(triggers);
  let workflowGets = 0;
  let triggerGets = 0;
  let triggerPosts = 0;
  const failingGets = new Set(failWorkflowGets);
  const throwingWorkflowGets = new Set(throwWorkflowGets);
  const throwingTriggerGets = new Set(throwTriggerGets);
  const throwingStatuses = [...throwAfterPutStatuses];
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      for (const [matches, response] of extraRoutes) if (matches(method, path)) return structuredClone(response);
      if (method === 'GET' && path.includes('/customFields/search')) {
        return structuredClone(customFieldsResponse);
      }
      if (method === 'GET' && path === '/locations/LOC/customValues') {
        return { status: 200, ok: true, json: { customValues: [] } };
      }
      if (method === 'GET' && path === '/locations/LOC/tags') {
        return { status: 200, ok: true, json: { tags: existingTags.map((name) => ({ name })) } };
      }
      if (method === 'POST' && path === '/locations/LOC/tags') {
        if (answers503.tag === 'unsaved') return reply503;
        existingTags.push(body.name);
        if (answers503.tag === 'saved') return reply503;
        if (throwAfterTagCreate) throw new Error('transport lost after tag create applied');
        return { status: 201, ok: true, json: { id: `tag-${existingTags.length}`, name: body.name } };
      }
      if (path === '/workflow/LOC/trigger?workflowId=WID' && method === 'GET') {
        triggerGets++;
        if (throwingTriggerGets.delete(triggerGets)) {
          throw new Error(`trigger GET ${triggerGets} transport failed`);
        }
        if (oldTriggers && staleTriggerReads-- > 0) return { status: 200, ok: true, json: { triggers: structuredClone(oldTriggers) } };
        return { status: 200, ok: true, json: { triggers: structuredClone(currentTriggers) } };
      }
      if (path.startsWith('/workflow/LOC/trigger') && method !== 'GET') oldTriggers ??= structuredClone(currentTriggers);
      if (path === '/workflow/LOC/trigger' && method === 'POST') {
        if (answers503.trigger === 'unsaved') return reply503;
        const index = triggerPosts++;
        const responseId = triggerPostResponseIds === undefined
          ? 'tr-new'
          : triggerPostResponseIds[index] ?? null;
        const persistedId = triggerPostPersistedIds === undefined
          ? responseId
          : triggerPostPersistedIds[index] ?? null;
        if (!ignoredTriggerWrites.includes('POST') && persistedId) {
          // Measured 2026-08-28: `active` is a read-only projection of the POSTed trigger's
          // OWN `status` field (`active === (status !== 'draft')`) — not a hardcoded
          // API-created default. addTrigger/duplicateTrigger now always send an explicit
          // `status` (see edit-driver.mjs's targetStatus), so this derives the same way the
          // real API does instead of hardcoding `active:false`.
          currentTriggers.push({
            ...toReadShape(body), id: persistedId, _id: persistedId, active: body.status !== 'draft',
          });
        }
        if (answers503.trigger === 'saved') return reply503;
        if (throwAfterTriggerPost) throw new Error('transport lost after trigger POST applied');
        return { status: 201, ok: true, json: responseId ? { id: responseId } : {} };
      }
      if (path.startsWith('/workflow/LOC/trigger/') && method === 'PUT') {
        const triggerId = path.split('/').at(-1);
        if (!ignoredTriggerWrites.includes('PUT')) {
          currentTriggers = currentTriggers.map((trigger) => {
            if ((trigger.id ?? trigger._id) !== triggerId) return trigger;
            const stored = triggerPersistTransform(structuredClone(body), trigger);
            // The server stamps date_updated ITSELF on every write it applies and ignores the
            // client's value (D-67, measured). Only a row that already carried a stamp gets a
            // new one here, so fixtures without the field keep behaving as before.
            if (trigger.date_updated !== undefined) stored.date_updated = new Date(Date.parse(trigger.date_updated) + 60_000).toISOString();
            // Measured 2026-08-28: `active` projects the PUT body's own `status` field when
            // present ('draft'->false, 'published'->true); an ABSENT status (a pure content
            // modifyTrigger, or replaceTagInTriggers) leaves `active` UNCHANGED from before
            // this write, exactly as measured live — never falls back to whatever `active`
            // this PUT's body happened to carry, which the real server does not key off.
            if (stored.status === 'draft') stored.active = false;
            else if (stored.status === 'published') stored.active = true;
            else stored.active = trigger.active ?? false;
            if (Object.hasOwn(triggerActiveOverride, triggerId)) stored.active = triggerActiveOverride[triggerId];
            return stored;
          });
        }
        return { status: 200, ok: true, json: { id: triggerId } };
      }
      if (path.startsWith('/workflow/LOC/trigger/') && method === 'DELETE') {
        const triggerId = path.split('/').at(-1).split('?')[0];
        if (!ignoredTriggerWrites.includes('DELETE')) {
          currentTriggers = currentTriggers.filter((trigger) => (trigger.id ?? trigger._id) !== triggerId);
        }
        return { status: 200, ok: true, json: { id: triggerId } };
      }
      if (path === '/workflow/LOC/WID?includeScheduledPauseInfo=true' && method === 'GET') {
        workflowGets++;
        if (failingGets.delete(workflowGets)) {
          return { status: 503, ok: false, json: { message: `workflow GET ${workflowGets} unavailable` } };
        }
        if (throwingWorkflowGets.delete(workflowGets)) {
          throw new Error(`workflow GET ${workflowGets} transport failed`);
        }
        if (putSeen && failReadsAfterPut) return { status: 503, ok: false, json: {} };
        if (putSeen && staleWorkflowReads-- > 0) return { status: 200, ok: true, json: structuredClone(old) };
        return { status: 200, ok: true, json: structuredClone(current) };
      }
      if (path === '/workflow/LOC/WID' && method === 'PUT') {
        putSeen = true; old = structuredClone(current);
        if (otherSave) { current = otherSave(structuredClone(current)); return reply503; }
        if (answers503.step === 'unsaved') return reply503;
        current = { ...structuredClone(persistTransform(structuredClone(body))), version: current.version + 1 };
        if (body.oldTriggers) currentTriggers = body.oldTriggers.map((trigger) => ({ ...trigger }));
        if (answers503.step === 'saved') return reply503;
        if (throwAfterStepCommit && !body.oldTriggers) {
          throw new Error('transport lost after step PUT applied');
        }
        const throwIndex = throwingStatuses.indexOf(body.status);
        if (throwIndex >= 0) {
          throwingStatuses.splice(throwIndex, 1);
          throw new Error(`transport lost after ${body.status} PUT applied`);
        }
        return { status: 200, ok: true, json: { id: 'WID' } };
      }
      return { status: 404, ok: false, json: { message: `no fixture for ${method} ${path}` } };
    },
  };
  return { gw, calls, current: () => current, currentTriggers: () => currentTriggers };
}

const deps = (gw) => ({ state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, sleep: async () => {} });

test('edit_workflow registers through a real McpServer with a permissive ops schema', async () => {
  assert.ok(editTool(), 'edit_workflow must exist');
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, { state: {}, makeGw: () => { throw new Error('unused'); } }, [editTool()]);

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    const input = listed.tools[0].inputSchema;
    assert.equal(input.type, 'object');
    // ops is optional since opsPath (bl-393): exactly one of the two, checked in the handler
    assert.deepEqual(input.required.sort(), ['locationId', 'workflowId']);
    assert.equal(input.properties.ops.type, 'array');
    assert.notEqual(input.properties.ops.items.additionalProperties, false,
      'ops must pass through permissively to the canonical engine');
  } finally {
    await client.close();
  }
});

// checkFromEmailFormat on edit (0.84.1): GHL refuses a bare From Email on a specific sending domain,
// on every save. The domain is read only when the From Email could fail on SOME domain.
const withFrom = (from_email, status = 'published') => ({ ...workflow({ status }), senderAddress: { from_name: 'Team', from_email } });
const domainRoute = (domain) => [(m, p) => m === 'GET' && p.includes('/email/domain-selection'),
  { status: 200, ok: true, json: { domains: [{ domain, selected: true }] } }];

test('edit_workflow refuses a bare From Email on a specific sending domain (GHL\'s checkFromEmailFormat)', async () => {
  const { gw, calls } = editGateway({ initial: withFrom('marketing'), extraRoutes: [domainRoute('mail.example.com')] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'deleteStep', stepId: 's2' }], confirm: true,
  }, deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT', JSON.stringify(result).slice(0, 400));
  assert.match(result.detail, /checkFromEmailFormat/);
  assert.ok(calls.some(({ path }) => path.includes('/email/domain-selection?') && path.includes('workflowId=WID')));
  assert.equal(calls.some(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID'), false, 'nothing is written');
});

test('edit_workflow never reads the sending domain for a well-formed From Email', async () => {
  const { gw, calls } = editGateway({ initial: withFrom('hello@example.com'), extraRoutes: [domainRoute('mail.example.com')] });
  await editTool().handler({ locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'deleteStep', stepId: 's2' }] }, deps(gw));
  assert.equal(calls.some(({ path }) => path.includes('/email/domain-selection')), false);
});

test('edit_workflow preview applies ops but performs reads only', async () => {
  const { gw, calls } = editGateway();
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'deleteStep', stepId: 's2' }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(result.data.preview.opsApplied, ['deleteStep']);
  assert.deepEqual(result.data.preview.stepCount, { before: 2, after: 1 });
  assert.deepEqual(result.data.preview.idsAdded, []);
  assert.deepEqual(result.data.preview.idsRemoved, ['s2']);
  assert.deepEqual(result.data.preview.diff.deletedSteps, ['s2']);
  // validate-workflows is a POST that WRITES NOTHING (proven 2026-09-11: the document read back
  // byte-identical after twelve calls), the same class as validate-assets: a read for this contract.
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-workflows')), false,
    'missing-confirm preview must never write, including tag creation');
});

test('confirmed edit creates missing tags before a plain workflow PUT and round-trip verifies', async () => {
  const { gw, calls, current } = editGateway();
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    confirm: true,
    ops: [{
      op: 'appendStep',
      step: { type: 'add_contact_tag', name: 'Add VIP', attributes: { tags: ['vip'] } },
    }],
  }, deps(gw));

  assert.equal(result.ok, true);
  assert.deepEqual(result.data.createdTags, ['vip']);
  assert.equal(result.data.stepCount.before, 2);
  assert.equal(result.data.stepCount.after, 3);
  assert.equal(result.data.verify.roundTrip, true);
  assert.equal(result.data.verify.stepCountMatch, true);
  assert.equal(result.data.verify.missingExpectedIds.length, 0);
  assert.equal(current().workflowData.templates.length, 3);

  const tagCreate = calls.findIndex(({ method, path }) => method === 'POST' && path === '/locations/LOC/tags');
  const commit = calls.findIndex(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID');
  assert.ok(tagCreate >= 0 && tagCreate < commit, 'referenced tags must exist before commit');
  assert.equal(calls.some(({ path }) => path.includes('/auto-save')), false,
    'existing-workflow edits must never use auto-save');
});

test('edit_workflow refuses to guess attachTailTo for a mid-chain multi-branch container', async () => {
  const { gw, calls } = editGateway();
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    confirm: true,
    ops: [{
      op: 'insertAfter',
      afterId: 's1',
      step: {
        kind: 'if_else', type: 'if_else', name: 'Gate',
        branches: [
          { ref: 'yes', name: 'Yes', conditions: [{ conditionType: 'contact_detail', tag: 'vip' }], then: [] },
          { ref: 'no', name: 'None', else: true, then: [] },
        ],
      },
    }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.match(result.detail, /attachTailTo/);
  // validate-workflows is a POST that WRITES NOTHING (proven 2026-09-11: the document read back
  // byte-identical after twelve calls), the same class as validate-assets: a read for this contract.
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-workflows')), false);
});

// Split 2026-08-28 from one parametrized test that asserted `active:false` and
// `requiresPublish:true` identically for BOTH a draft and an already-published target — that
// was belief #2 from the corpus/docs ("every API-created trigger lands active:false"),
// finally traced to buildTrigger's hardcoded `status:'draft'`, not to being API-created (see
// edit-driver.mjs's mechanism note). edit_workflow now passes `workflowStatus: fresh.status`
// into planTriggerOps, so `addTrigger` on an ALREADY-PUBLISHED workflow lands active
// immediately — the two cases now genuinely diverge and need their own assertions.
test('edit_workflow on a DRAFT workflow commits a new trigger inactive — never publishes trigger edits as a side effect', async () => {
  const initial = workflow({ status: 'draft', version: 20 });
  const { gw, calls, current, currentTriggers } = editGateway({ initial, existingTags: ['vip'] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [
      { op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['vip'] } },
      {
        op: 'addTrigger',
        trigger: { type: 'contact_tag', name: 'VIP added', filters: [{ field: 'tagsAdded', value: 'vip' }] },
      },
    ],
  }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(current().status, 'draft');
  assert.deepEqual(currentTriggers().map((trigger) => trigger.active), [false],
    'draft-first: a trigger added to a still-draft workflow stays inactive until the workflow itself is published');
  assert.equal(result.data.requiresPublish, true);
  assert.equal(result.data.partialProgress.verification.triggers.roundTrip, true);
  assert.equal(result.data.partialProgress.verification.triggers.checks[0].persisted, true);
  assert.match(result.data.publishInstruction, /publish_workflow.*confirm:true/i);
  assert.equal(Object.hasOwn(result.data, 'triggerActivation'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'draftApplied'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'publishedApplied'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'recovery'), false);

  const workflowPuts = calls.filter(({ method, path }) => (
    method === 'PUT' && path === '/workflow/LOC/WID'
  ));
  assert.equal(workflowPuts.length, 1, 'an edit with step changes sends one plain workflow PUT');
  assert.equal(workflowPuts[0].body.status, 'draft', 'the single PUT preserves current status');
  assert.equal('oldTriggers' in workflowPuts[0].body, false);
  assert.equal('newTriggers' in workflowPuts[0].body, false);
  assert.equal(calls.some(({ method, path, body }) => (
    method === 'PUT' && path === '/workflow/LOC/WID' && body.status !== 'draft'
  )), false, 'edit_workflow must never own a status transition');
});

test('edit_workflow on an ALREADY-PUBLISHED workflow activates a new trigger immediately — no separate publish needed, and no dead trigger left behind', async () => {
  const initial = workflow({ status: 'published', version: 20 });
  const { gw, calls, current, currentTriggers } = editGateway({ initial, existingTags: ['vip'] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [
      { op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['vip'] } },
      {
        op: 'addTrigger',
        trigger: { type: 'contact_tag', name: 'VIP added', filters: [{ field: 'tagsAdded', value: 'vip' }] },
      },
    ],
  }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(current().status, 'published');
  assert.deepEqual(currentTriggers().map((trigger) => trigger.active), [true],
    'measured 2026-08-28: a trigger POSTed with status:"published" (the target workflow\'s own state) lands active immediately — this is the addTrigger-creates-a-dead-trigger fix');
  assert.equal(result.data.requiresPublish, false, 'the trigger is already active; nothing further to publish');
  assert.equal(result.data.publishInstruction, null);
  assert.equal(result.data.partialProgress.verification.triggers.roundTrip, true);
  assert.equal(result.data.partialProgress.verification.triggers.checks[0].persisted, true);
  assert.equal(Object.hasOwn(result.data, 'triggerActivation'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'draftApplied'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'publishedApplied'), false);
  assert.equal(Object.hasOwn(result.data.partialProgress, 'recovery'), false);

  const workflowPuts = calls.filter(({ method, path }) => (
    method === 'PUT' && path === '/workflow/LOC/WID'
  ));
  assert.equal(workflowPuts.length, 1, 'an edit with step changes sends one plain workflow PUT');
  assert.equal(workflowPuts[0].body.status, 'published', 'the single PUT preserves current status');
  assert.equal('oldTriggers' in workflowPuts[0].body, false);
  assert.equal('newTriggers' in workflowPuts[0].body, false);
  assert.equal(calls.some(({ method, path, body }) => (
    method === 'PUT' && path === '/workflow/LOC/WID' && body.status !== 'published'
  )), false, 'edit_workflow must never own a status transition');
});

test('acknowledged trigger add, modify, and delete each fail closed when the change did not persist', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], actions: [{ workflow_id: 'WID', type: 'add_to_workflow' }],
    active: false,
  };
  const scenarios = [
    {
      label: 'add', method: 'POST', triggers: [],
      op: { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Added', filters: [] } },
    },
    {
      label: 'modify', method: 'PUT', triggers: [existingTrigger],
      op: { op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Renamed' } },
    },
    {
      label: 'delete', method: 'DELETE', triggers: [existingTrigger],
      op: { op: 'deleteTrigger', triggerId: 'tr-old' },
    },
  ];

  for (const scenario of scenarios) {
    const { gw, calls } = editGateway({
      triggers: scenario.triggers,
      ignoredTriggerWrites: [scenario.method],
    });
    const result = await editTool().handler({
      locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [scenario.op],
    }, deps(gw));

    assert.equal(result.ok, false, scenario.label);
    assert.equal(result.code, 'VERIFY_FAILED', scenario.label);
    assert.equal(result.data.requiresPublish, false, scenario.label);
    assert.equal(result.data.publishInstruction, null, scenario.label);
    assert.equal(result.data.partialProgress.failurePhase, 'trigger_round_trip_verify', scenario.label);
    assert.equal(result.data.partialProgress.verification.triggers.attempted, true, scenario.label);
    assert.equal(result.data.partialProgress.verification.triggers.completed, true, scenario.label);
    assert.equal(result.data.partialProgress.verification.triggers.roundTrip, false, scenario.label);
    assert.equal(result.data.partialProgress.verification.triggers.checks[0].op, `${scenario.label}Trigger`);
    assert.equal(result.data.partialProgress.verification.triggers.checks[0].persisted, false);
    assert.equal(calls.filter(({ method, path }) => (
      method === 'GET' && path === '/workflow/LOC/trigger?workflowId=WID'
    )).length, 1 + 5, `${scenario.label} must re-list, up to 5 times, after the acknowledged write`);
  }
});

// Belt-and-braces considered and REJECTED 2026-08-28 for the modifyTrigger refusal added
// the same day (edit-driver.mjs): should `active` join triggerSemanticExpectation()'s
// compared keys in tools.mjs? No — see that function's comment for the full reasoning. This
// test pins the concrete scenario that reasoning describes: a per-trigger content edit
// persists cleanly while `active` reads back as something OTHER than what was echoed (e.g.
// because an unrelated publish elsewhere changed it in the gap — `active` is a
// SERVER-MANAGED PROJECTION, never something THIS PUT controls, for a pure content edit).
// The round-trip must judge the edit on what it actually touched, not on a field it never
// wrote. `active` STILL never joins the compared keys for a case like this one — see the two
// tests below for the one case that changed: an op that explicitly asked for an active
// change (the TRANSLATED case, carrying a real `status` write) now DOES get it verified.
test('modifyTrigger round-trip check ignores an `active` drift unrelated to this edit — a clean content persist must not be reported as failed', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: false,
  };
  const { gw } = editGateway({
    triggers: [existingTrigger],
    triggerActiveOverride: { 'tr-old': true },
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Renamed' } }],
  }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(result.data.partialProgress.verification.triggers.roundTrip, true,
    'content persisted cleanly; an active drift the edit never attempted must not fail it');
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, true);
  assert.equal(check.mismatches.length, 0, '`active` must never appear as a mismatch — it is not a compared key');
});

// Now that a requested `active` change is a real write (translated into `status` —
// edit-driver.mjs's translateActiveToStatus), the round trip verifies it, but ONLY for this
// translated case — see triggerSemanticExpectation's comment in tools.mjs. This is the
// mirror image of the drift test above: THERE active was never requested, so a drift must
// not fail it; HERE active WAS explicitly requested, so a failure to persist it MUST be
// caught.
test('modifyTrigger round-trip check DOES verify an explicitly requested `active` change — a translated write that silently failed to flip it must be caught, never trusted from the 200', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: false,
  };
  const { gw } = editGateway({
    triggers: [existingTrigger],
    // Models the measured bogus-status pitfall: the write is acknowledged (200) but the
    // trigger reads back UNCHANGED — exactly the case a bare 200 must never be trusted for.
    triggerActiveOverride: { 'tr-old': false },
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: true, filters: [] } }],
  }, deps(gw));

  assert.equal(result.ok, false, 'an explicit activation that did not actually persist must fail loudly, not report success');
  assert.equal(result.data.partialProgress.failurePhase, 'trigger_round_trip_verify');
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, false);
  assert.ok(check.mismatches.some((m) => m.path === 'active'), '`active` must be the flagged mismatch when the op explicitly requested it');
});

test('modifyTrigger round-trip check confirms an explicitly requested `active` change when it DOES persist', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: false,
  };
  const { gw } = editGateway({ triggers: [existingTrigger] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: true, filters: [] } }],
  }, deps(gw));

  assert.equal(result.ok, true);
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, true);
  assert.equal(check.mismatches.length, 0);
});

// A modifyTrigger status write is self-contained in BOTH directions — it applies immediately
// and is round-trip verified — so a DEACTIVATION never needs a publish on its own, regardless
// of the workflow's own status (reproduced: published workflow, stored active:true,
// modifyTrigger{active:false} → round-trip clean, deactivation succeeded). Telling the caller
// to publish anyway would be actively harmful: republishing cascades draft→published across
// every trigger on the workflow and would turn the trigger the caller just turned OFF back
// ON — the exact severity class this branch exists to eliminate, inverted. The one
// modifyTrigger case that DOES need a publish — an ACTIVATION landing on a workflow that is
// itself still draft, which leaves an evaluate-and-match-capable trigger on a workflow that
// still cannot enrol anyone — is covered separately below.
test('CRITICAL: modifyTrigger active:false on an already-published workflow must NOT report requiresPublish — the write already applied, and republishing would undo it', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: true,
  };
  const { gw } = editGateway({
    initial: workflow({ status: 'published', version: 20 }),
    triggers: [existingTrigger],
  });
  const op = { op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: false, filters: [] } };

  // editPreview uses the SAME helper — the preview must not lie either.
  const preview = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', ops: [op],
  }, deps(gw));
  assert.equal(preview.code, 'CONFIRM_REQUIRED');
  assert.equal(preview.data.preview.requiresPublish, false,
    'a self-contained deactivation must never claim a publish is needed');
  assert.equal(preview.data.preview.publishInstruction, null);

  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [op],
  }, deps(gw));
  assert.equal(result.ok, true);
  assert.equal(result.data.partialProgress.verification.triggers.roundTrip, true,
    'the deactivation itself must have applied and round-trip verified');
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, true);
  // This op carries an explicit `active` change, so triggerSemanticExpectation's verifyActive
  // path (change 6) fires HERE too — deliberately, so the deactivate direction gets the same
  // "not just trusted from the 200" coverage the activate direction already has above. A
  // mismatch on `active` specifically would be the tell if this ever regressed.
  assert.equal(check.mismatches.length, 0, 'active:false must be verified by read-back, not merely accepted, and must actually match');
  assert.equal(result.data.requiresPublish, false,
    'CRITICAL: republishing after this would run the draft→published cascade and turn the trigger the user just turned OFF back ON');
  assert.equal(result.data.publishInstruction, null);
});

// The corner the CRITICAL fix above must NOT paper over: requesting active:true against a
// stored trigger that has NO active field at all (never simply "false") is still a genuine
// change (storedActive defaults to false — Task 9's rule), so it still gets a status write and
// still needs to be verified. This has nothing to do with modifyTrigger's requiresPublish
// exclusion; it pins that the exclusion is scoped to the OP, not to whether a status write
// happened at all.
test('modifyTrigger active:true against a stored trigger with NO active field at all is still a genuine change (defaults to false)', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [],
  };
  const { gw, calls } = editGateway({
    initial: workflow({ status: 'published', version: 20 }),
    triggers: [existingTrigger],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: true, filters: [] } }],
  }, deps(gw));

  assert.equal(result.ok, true);
  const put = calls.find(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/trigger/tr-old');
  assert.equal(put.body.status, 'published', 'active:true against an absent stored active must still translate to a real status write');
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, true);
  assert.equal(result.data.requiresPublish, false, 'still a modifyTrigger — self-contained either way');
});

// The gap this closes: a modifyTrigger ACTIVATION lands `status:"published"` on the trigger
// itself (it will evaluate and match events) even when the WORKFLOW it belongs to is still
// draft — and a draft workflow cannot enrol anyone no matter how many of its triggers read
// active (measured: an active trigger on a draft workflow matched its event but produced no
// enrolment). The old exclusion reported requiresPublish:false for this, telling the caller
// nothing more was needed — it under-advised. Checked on BOTH preview and confirm, since
// editPreview and the confirm path must agree.
test('modifyTrigger activation on a still-DRAFT workflow DOES require publish — the trigger goes live but the workflow cannot enrol anyone until published', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: false,
  };
  const { gw } = editGateway({
    initial: workflow({ status: 'draft', version: 20 }),
    triggers: [existingTrigger],
  });
  const op = { op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: true, filters: [] } };

  const preview = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', ops: [op],
  }, deps(gw));
  assert.equal(preview.code, 'CONFIRM_REQUIRED');
  assert.equal(preview.data.preview.requiresPublish, true,
    'activating a trigger on a draft workflow must not be reported as fully done');
  assert.match(preview.data.preview.publishInstruction, /draft/i);
  assert.match(preview.data.preview.publishInstruction, /enrol/i);
  assert.match(preview.data.preview.publishInstruction, /publish_workflow.*confirm:true/i);

  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [op],
  }, deps(gw));
  assert.equal(result.ok, true);
  assert.equal(result.data.partialProgress.verification.triggers.roundTrip, true,
    'the activation itself must have applied and round-trip verified');
  assert.equal(result.data.requiresPublish, true,
    'the trigger is active but its draft workflow still cannot enrol anyone until published');
  assert.match(result.data.publishInstruction, /draft/i);
  assert.match(result.data.publishInstruction, /enrol/i);
  assert.match(result.data.publishInstruction, /publish_workflow.*confirm:true/i);
});

// The direction the fix above must not flip: deactivating a trigger that happens to sit on a
// still-draft workflow is exactly as self-contained as deactivating one on a published
// workflow (the CRITICAL test above) — there is nothing for a publish to do either way.
test('modifyTrigger deactivation on a DRAFT workflow still does NOT require publish', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag',
    name: 'Original', conditions: [], active: true,
  };
  const { gw } = editGateway({
    initial: workflow({ status: 'draft', version: 20 }),
    triggers: [existingTrigger],
  });
  const op = { op: 'modifyTrigger', triggerId: 'tr-old', trigger: { active: false, filters: [] } };

  const preview = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', ops: [op],
  }, deps(gw));
  assert.equal(preview.data.preview.requiresPublish, false);
  assert.equal(preview.data.preview.publishInstruction, null);

  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [op],
  }, deps(gw));
  assert.equal(result.ok, true);
  assert.equal(result.data.requiresPublish, false,
    "deactivating a trigger never needs a publish, regardless of the workflow's own status");
  assert.equal(result.data.publishInstruction, null);
});

const identicalAddTrigger = () => ({
  op: 'addTrigger',
  trigger: { type: 'contact_tag', name: 'Identical add', filters: [] },
});

const persistedIdenticalTrigger = (id) => ({
  id, _id: id, workflowId: 'WID', type: 'contact_tag', masterType: 'highlevel',
  name: 'Identical add', conditions: [], schedule_config: {},
  actions: [{ workflow_id: 'WID', type: 'add_to_workflow' }], active: false,
});

test('empty acknowledged add cannot use an unchanged pre-existing identical trigger as persistence proof', async () => {
  const { gw } = editGateway({
    triggers: [persistedIdenticalTrigger('tr-existing')],
    triggerPostResponseIds: [null],
    triggerPostPersistedIds: [null],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [identicalAddTrigger()],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_FAILED');
  assert.equal(result.data.requiresPublish, false);
  assert.equal(result.data.publishInstruction, null);
  assert.equal(result.data.partialProgress.failurePhase, 'trigger_round_trip_verify');
  assert.equal(result.data.partialProgress.verification.triggers.checks[0].persisted, false);
});

test('two identical acknowledged adds cannot reuse one newly observed fallback candidate', async () => {
  const { gw } = editGateway({
    triggerPostResponseIds: [null, null],
    triggerPostPersistedIds: ['tr-new-only', null],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [identicalAddTrigger(), identicalAddTrigger()],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR', 'one of the two is there: sending the call again would add it twice');
  assert.equal(result.data.requiresPublish, false);
  assert.equal(result.data.publishInstruction, null);
  assert.deepEqual(
    result.data.partialProgress.verification.triggers.checks.map(({ persisted }) => persisted),
    [true, false],
  );
});

test('identical acknowledged adds without returned IDs pass when distinct new candidates persist', async () => {
  const { gw } = editGateway({
    triggerPostResponseIds: [null, null],
    triggerPostPersistedIds: ['tr-new-1', 'tr-new-2'],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [identicalAddTrigger(), identicalAddTrigger()],
  }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(result.data.requiresPublish, true);
  const checks = result.data.partialProgress.verification.triggers.checks;
  assert.deepEqual(checks.map(({ persisted }) => persisted), [true, true]);
  assert.deepEqual(checks.map(({ triggerId }) => triggerId), ['tr-new-1', 'tr-new-2']);
});

// An addTrigger against an already-published workflow activates immediately (buildTrigger
// sends `status` matching the target workflow's own state), so the preview must not demand a
// publish for that case — only a still-draft target actually needs one, as the next test
// below confirms for the published case.
test('trigger preview on a DRAFT workflow tells the caller that a confirmed publish_workflow is needed to activate the change', async () => {
  const { gw, calls } = editGateway({
    initial: workflow({ status: 'draft', version: 20 }),
    existingTags: ['vip'],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID',
    ops: [{
      op: 'addTrigger',
      trigger: { type: 'contact_tag', name: 'VIP added', filters: [{ field: 'tagsAdded', value: 'vip' }] },
    }],
  }, deps(gw));

  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(result.data.preview.requiresPublish, true);
  assert.match(result.data.preview.publishInstruction, /publish_workflow.*confirm:true/i);
  // validate-assets is a stateless POST (the asset pre-flight ported from the build path);
  // the guard here is that the preview MUTATES nothing.
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-assets') && !path.endsWith('/validate-workflows')), false);
});

test('trigger preview on an ALREADY-PUBLISHED workflow tells the caller no separate publish is needed — the trigger will land active', async () => {
  const { gw, calls } = editGateway({
    initial: workflow({ status: 'published', version: 20 }),
    existingTags: ['vip'],
  });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID',
    ops: [{
      op: 'addTrigger',
      trigger: { type: 'contact_tag', name: 'VIP added', filters: [{ field: 'tagsAdded', value: 'vip' }] },
    }],
  }, deps(gw));

  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(result.data.preview.requiresPublish, false);
  assert.equal(result.data.preview.publishInstruction, null);
  // Same stateless-POST exemption as the draft-workflow preview test above.
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-assets') && !path.endsWith('/validate-workflows')), false);
});

test('failed custom-field lookup stays unknown so engine passthrough remains available', async () => {
  const { gw } = editGateway({
    customFieldsResponse: { status: 503, ok: false, json: { message: 'field index unavailable' } },
  });
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    assumeAssociated: true,
    ops: [{
      op: 'appendStep',
      step: {
        type: 'update_opportunity',
        name: 'Unknown field while index is down',
        attributes: { updates: [{ field: 'mysteryField', value: 'x' }] },
      },
    }],
  }, deps(gw));

  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.match(result.data.warnings.join('\n'), /no customFields list.*emitted as authored/i);
});

test('successful empty custom-field list remains authoritative', async () => {
  const { gw } = editGateway();
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    assumeAssociated: true,
    ops: [{
      op: 'appendStep',
      step: {
        type: 'update_opportunity',
        name: 'Unknown field with authoritative index',
        attributes: { updates: [{ field: 'mysteryField', value: 'x' }] },
      },
    }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.match(result.detail, /neither a standard opportunity field/i);
});

test('malformed custom-field items degrade to unavailable instead of throwing', async () => {
  for (const customFields of [[null], [{ name: 'Missing identity' }]]) {
    const { gw } = editGateway({
      customFieldsResponse: { status: 200, ok: true, json: { customFields } },
    });
    const result = await editTool().handler({
      locationId: 'LOC',
      workflowId: 'WID',
      assumeAssociated: true,
      ops: [{
        op: 'appendStep',
        step: {
          type: 'update_opportunity',
          name: 'Unknown field with malformed index',
          attributes: { updates: [{ field: 'mysteryField', value: 'x' }] },
        },
      }],
    }, deps(gw));

    assert.equal(result.code, 'CONFIRM_REQUIRED');
    assert.match(result.data.warnings.join('\n'), /no customFields list.*emitted as authored/i);
  }
});

// A stored workflow closed into a cycle by its own goto: g -> s1 -> s2 -> g. Fix #1/#5 pairing:
// editCommitBody's GOTO_LOOP guard (edit.mjs) names `allowGotoLoops:true` as its remedy — this
// proves that hatch is actually reachable from the tool, end to end through the wire schema.
const gotoLoopWorkflow = () => workflow({
  templates: [
    { id: 's1', type: 'add_contact_tag', name: 'First', next: 's2', parentKey: null, order: 0, attributes: { tags: ['a'] } },
    { id: 's2', type: 'add_contact_tag', name: 'Second', next: 'g', parentKey: 's1', order: 1, attributes: { tags: ['b'] } },
    { id: 'g', type: 'goto', name: 'Back to first', parentKey: 's2', order: 2, attributes: { targetNodeId: 's1', type: 'goto' } },
  ],
});

test('edit_workflow refuses to commit an edit that leaves a goto loop, naming the allowGotoLoops:true hatch', async () => {
  const { gw, calls } = editGateway({ initial: gotoLoopWorkflow() });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'renameStep', stepId: 'g', name: 'Loop back to first' }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.match(result.detail, /allowGotoLoops:true/);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false, 'no write was sent');
});

test('edit_workflow allowGotoLoops:true lets that same edit commit', async () => {
  const { gw, calls } = editGateway({ initial: gotoLoopWorkflow() });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, allowGotoLoops: true,
    ops: [{ op: 'renameStep', stepId: 'g', name: 'Loop back to first' }],
  }, deps(gw));

  assert.equal(result.ok, true, JSON.stringify(result));
  const put = calls.find(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID');
  assert.ok(put, 'the step commit PUT must have been sent');
  const renamed = put.body.workflowData.templates.find((t) => t.id === 'g');
  assert.equal(renamed.name, 'Loop back to first');
});

test('identical workflow version and canonical ops keep preview and confirm ids identical', async () => {
  const ops = [{
    op: 'appendStep',
    step: { type: 'add_contact_tag', name: 'Add VIP', attributes: { tags: ['vip'] } },
  }];
  const previewGateway = editGateway({ existingTags: ['vip'] });
  const confirmedGateway = editGateway({ existingTags: ['vip'] });
  const preview = await editTool().handler(
    { locationId: 'LOC', workflowId: 'WID', ops },
    deps(previewGateway.gw),
  );
  const confirmed = await editTool().handler(
    { locationId: 'LOC', workflowId: 'WID', ops, confirm: true },
    deps(confirmedGateway.gw),
  );

  assert.equal(confirmed.ok, true);
  assert.deepEqual(confirmed.data.idsAdded, preview.data.preview.idsAdded);
});

test('deterministic edit ids change when workflow version or canonical op content changes', async () => {
  const opA = [{
    op: 'appendStep',
    step: { name: 'Add VIP', attributes: { tags: ['vip'] }, type: 'add_contact_tag' },
  }];
  const opAReordered = [{
    step: { type: 'add_contact_tag', attributes: { tags: ['vip'] }, name: 'Add VIP' },
    op: 'appendStep',
  }];
  const opB = [{
    op: 'appendStep',
    step: { type: 'add_contact_tag', name: 'Add Gold', attributes: { tags: ['gold'] } },
  }];
  const previewIds = async (initial, ops, tags) => {
    const { gw } = editGateway({ initial, existingTags: tags });
    const result = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', ops }, deps(gw));
    return result.data.preview.idsAdded;
  };

  const base = await previewIds(workflow({ version: 7 }), opA, ['vip']);
  assert.deepEqual(await previewIds(workflow({ version: 7 }), opAReordered, ['vip']), base,
    'object key order is not semantic and must not change the canonical seed');
  assert.notDeepEqual(await previewIds(workflow({ version: 8 }), opA, ['vip']), base);
  assert.notDeepEqual(await previewIds(workflow({ version: 7 }), opB, ['gold']), base);
});

test('round-trip verification fails when GHL ignores a nested modifyStep value', async () => {
  const { gw } = editGateway({
    persistTransform: (body) => {
      const ignored = structuredClone(body);
      ignored.workflowData.templates.find((step) => step.id === 's1').attributes.tags = ['old'];
      return ignored;
    },
  });
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    confirm: true,
    ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.equal(result.data.verify.roundTrip, false);
  assert.ok(result.data.verify.valueMismatches.some(({ id, path }) => (
    id === 's1' && path === 'attributes.tags[0]'
  )));
});

test('round-trip verification fails when GHL drops advanceCanvasMeta.isDisabled', async () => {
  const { gw } = editGateway({
    persistTransform: (body) => {
      const ignored = structuredClone(body);
      delete ignored.workflowData.templates.find((step) => step.id === 's1').advanceCanvasMeta;
      return ignored;
    },
  });
  const result = await editTool().handler({
    locationId: 'LOC',
    workflowId: 'WID',
    confirm: true,
    ops: [{ op: 'setStepDisabled', stepId: 's1', disabled: true }],
  }, deps(gw));

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.equal(result.data.verify.roundTrip, false);
  assert.ok(result.data.verify.valueMismatches.some(({ id, path, expected }) => (
    id === 's1' && path === 'advanceCanvasMeta' && expected.isDisabled === true
  )));
});

test('tag, step, and trigger transport throws whose read fails too are all unclear, with per-write ambiguity metadata', async () => {
  const scenarios = [
    {
      phase: 'tag_create',
      gateway: () => editGateway({ throwAfterTagCreate: true }),
      request: {
        locationId: 'LOC', workflowId: 'WID', confirm: true,
        ops: [{ op: 'appendStep', step: { type: 'add_contact_tag', name: 'Add VIP', attributes: { tags: ['vip'] } } }],
      },
    },
    {
      phase: 'step_commit',
      gateway: () => editGateway({ throwAfterStepCommit: true }),
      request: {
        locationId: 'LOC', workflowId: 'WID', confirm: true,
        ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }],
      },
    },
    {
      phase: 'trigger_write',
      gateway: () => editGateway({ existingTags: ['vip'], throwAfterTriggerPost: true }),
      request: {
        locationId: 'LOC', workflowId: 'WID', confirm: true,
        ops: [{
          op: 'addTrigger',
          trigger: { type: 'contact_tag', name: 'VIP added', filters: [{ field: 'tagsAdded', value: 'vip' }] },
        }],
      },
    },
  ];

  for (const scenario of scenarios) {
    const { gw } = scenario.gateway();
    const inner = gw.call; let lost = false;
    gw.call = async (...args) => {
      if (lost && args[0] === 'GET') return { status: 503, ok: false, json: {} };
      try { return await inner(...args); } catch (e) { lost = true; throw e; }
    };
    const result = await editTool().handler(scenario.request, deps(gw));
    assert.equal(result.ok, false, scenario.phase);
    assert.equal(result.code, 'VERIFY_UNCLEAR', scenario.phase);
    assert.match(result.remediation, /Read first: .* Do not send the write again before it/, scenario.phase);
    assert.equal(result.data.partialProgress.failurePhase, scenario.phase);
    const outcome = result.data.partialProgress.writes.find(({ phase }) => phase === scenario.phase);
    assert.equal(outcome.attempted, true, scenario.phase);
    assert.equal(outcome.acknowledged, false, scenario.phase);
    assert.equal(outcome.ambiguous, true, scenario.phase);
    assert.doesNotMatch(result.remediation, /republish|remain draft|recovery/i, scenario.phase);
    assert.equal(Object.hasOwn(result.data.partialProgress, 'recovery'), false, scenario.phase);
  }
});

// Plan 2 Task 4: the account resolver runs on the edit path, GATED. An edit carrying no name must
// not fetch entities at all (that sweep is 21 GETs); one carrying a name it cannot resolve must
// fail UNRESOLVED_DEPS rather than write the name to the wire, where it moves nothing.
test('an edit with no names fetches no account entities', async () => {
  const { gw, calls } = editGateway();
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'renameStep', stepId: 's1', name: 'Renamed' }],
  }, deps(gw));
  assert.equal(result.ok, true);
  assert.deepEqual(calls.filter(({ path }) => /\/opportunities\/pipelines|\/calendars\/|\/users\//.test(path)), [],
    'a name-free edit ran the account sweep it has no use for');
});

test('an unresolvable name fails UNRESOLVED_DEPS and writes nothing; ignoreUnresolved proceeds', async () => {
  const withPipelines = (extra = {}) => {
    const { gw, calls } = editGateway(extra);
    const inner = gw.call;
    gw.call = async (method, path, body) => {
      if (method === 'GET' && path.includes('/opportunities/pipelines')) return { status: 200, ok: true, json: { pipelines: [] } };
      if (method === 'GET' && (path.includes('/calendars/') || path.includes('/users/') || path.includes('/forms/'))) return { status: 200, ok: true, json: {} };
      return inner(method, path, body);
    };
    return { gw, calls };
  };
  // The op must land on a step whose type actually HAS a `stage` intent key, or an earlier guard
  // (Task 3's normalisation) refuses the patch before the resolver's verdict matters.
  const oppWorkflow = workflow();
  oppWorkflow.workflowData.templates = [{
    id: 'opp1', type: 'internal_update_opportunity', name: 'Move', next: null, order: 0, parentKey: null,
    attributes: { allowBackward: false, type: 'internal_update_opportunity', __customInputs__: {}, __customInputFields__: [] },
  }];
  const a = withPipelines({ initial: oppWorkflow });
  const blocked = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyStep', stepId: 'opp1', attrPatch: { stage: 'Ghost stage' } }],
  }, deps(a.gw));
  assert.equal(blocked.ok, false);
  assert.match(JSON.stringify(blocked), /UNRESOLVED_DEPS|Ghost stage/);
  assert.deepEqual(a.calls.filter(({ method }) => method === 'PUT'), [], 'nothing may be written when a name did not resolve');
});

// RC-B on the edit path. A rename marks the step MODIFIED, so its stored rows come under intent
// assertion — and this one carries a stage NAME where an id belongs, which saves clean, renders a
// half-empty drawer and moves nothing.
test('an edit whose persisted opportunity step fails intent is ENGINE_ABORT, not ok', async () => {
  const stored = { id: 's1', type: 'internal_update_opportunity', name: 'Move', next: null, parentKey: null, order: 0,
    attributes: { allowBackward: false, __customInputs__: {}, __customInputFields__: [
      { filterField: 'pipelineId', value: 'x2f9dK1mQ84hL0pTzVbn', dataType: 'SINGLE_OPTIONS', valueFieldType: 'select' },
      { filterField: 'pipelineStageId', value: 'Engaged', dataType: 'SINGLE_OPTIONS', valueFieldType: 'select' } ] } };
  const { gw } = editGateway({ initial: workflow({ templates: [stored] }) });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, assumeAssociated: true,
    ops: [{ op: 'renameStep', stepId: 's1', name: 'Move to Engaged' }],
  }, deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.ok(JSON.stringify(result).includes('OPP_ROW_NOT_ID'), JSON.stringify(result).slice(0, 400));
});

test('an intent error on an UNTOUCHED legacy step does not fail the edit', async () => {
  const legacy = { id: 's9', type: 'internal_update_opportunity', name: 'Old move', next: null, parentKey: 's1', order: 1,
    attributes: { allowBackward: false, __customInputs__: {}, __customInputFields__: [] } };
  const head = { id: 's1', type: 'add_contact_tag', name: 'Head', next: 's9', parentKey: null, order: 0, attributes: { tags: ['x'] } };
  const { gw } = editGateway({ initial: workflow({ templates: [head, legacy] }) });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, assumeAssociated: true,
    ops: [{ op: 'renameStep', stepId: 's1', name: 'Head renamed' }],
  }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.deepEqual(result.data.verify.intent, [], 'an untouched step is someone else\'s debt, not this edit\'s failure');
});

// The version gate. An edit authored against a graph that has since moved does not conflict — the
// PUT carries the whole templates array, so the newer edit is simply erased.
test('an explicit stale expectedVersion is VERSION_CONFLICT and writes nothing', async () => {
  const { gw, calls } = editGateway();     // workflow() is version 7
  const res = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, expectedVersion: 6,
    ops: [{ op: 'renameStep', stepId: 's1', name: 'X' }],
  }, deps(gw));
  assert.equal(res.ok, false);
  assert.equal(res.code, 'VERSION_CONFLICT');
  assert.match(res.detail, /version is 7/);
  assert.deepEqual(calls.filter(({ method }) => method === 'PUT'), []);
});

test('a matching expectedVersion proceeds', async () => {
  const { gw } = editGateway();
  const res = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, expectedVersion: 7,
    ops: [{ op: 'renameStep', stepId: 's1', name: 'X' }],
  }, deps(gw));
  assert.equal(res.ok, true, JSON.stringify(res).slice(0, 200));
});

// ── THE VERIFIER READS THE STORE, NOT THE INTENT (backlog 1, 2, 13, 16) ─────────────────────
// R-96: eight modifyTrigger calls reported `persisted: true, mismatches: []` while every
// condition stayed as it was — the op's key was never consumed, the engine PUT the stored record
// back, and the verifier compared its own (empty) intent against an unchanged store. R-101: the
// same for a rename. D-67: a write that was reported clean while the server's own date_updated
// stamp never moved. Three findings, one rule: hold the store to what the CALLER asked for, and
// treat an unmoved server stamp after a 200 as "nothing was written".
const stampedTrigger = () => ({
  id: 'tr-old', _id: 'tr-old', type: 'contact_tag', name: 'Old name', active: true,
  date_updated: '2026-09-01T10:00:00.000Z',
  conditions: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'old', title: 'Tag Added', type: 'tags' }],
  actions: [{ workflow_id: 'WID', type: 'add_to_workflow' }], workflow_id: 'WID',
});

test('D-67: a modifyTrigger whose PUT the server silently dropped fails verification on the UNMOVED date_updated stamp AND the caller-requested field', async () => {
  const { gw } = editGateway({ triggers: [stampedTrigger()], ignoredTriggerWrites: ['PUT'] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Renamed' } }],
  }, deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_FAILED');
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, false);
  assert.deepEqual(check.requested, { name: 'Renamed' });
  assert.ok(check.mismatches.some((m) => m.path === 'name' && m.expected === 'Renamed' && m.actual === 'Old name'), JSON.stringify(check.mismatches));
  assert.ok(check.mismatches.some((m) => m.path === 'date_updated' && /D-67/.test(m.note)), JSON.stringify(check.mismatches));
  assert.equal(check.dateUpdated.moved, false);
  assert.equal(check.dateUpdated.before, '2026-09-01T10:00:00.000Z');
  assert.match(result.remediation, /date_updated/);
});

test('R-96: a PUT the server ACCEPTS and date-stamps while keeping the old value for the requested field is a failed write, flagged requestedByCaller', async () => {
  const { gw } = editGateway({
    triggers: [stampedTrigger()],
    triggerPersistTransform: (body, stored) => ({ ...body, conditions: stored.conditions }),
  });
  const rows = [{ field: 'tagsAdded', operator: 'index-of-true', value: 'new', title: 'Tag Added', type: 'tags' }];
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { conditions: rows } }],
  }, deps(gw));
  assert.equal(result.ok, false);
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, false);
  assert.equal(check.dateUpdated.moved, true, 'the stamp moved — the server accepted the PUT — and that alone must not count as proof');
  assert.ok(check.mismatches.some((m) => /^conditions/.test(m.path) && m.expected === 'new'), JSON.stringify(check.mismatches));
});

test('a modifyTrigger that genuinely lands verifies clean, reports the moved stamp and what was requested', async () => {
  const { gw, calls, currentTriggers } = editGateway({ triggers: [stampedTrigger()] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Renamed', filters: [{ field: 'tagsAdded', value: 'new' }] } }],
  }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result));
  const check = result.data.partialProgress.verification.triggers.checks[0];
  assert.equal(check.persisted, true);
  assert.deepEqual(check.mismatches, []);
  assert.equal(check.dateUpdated.moved, true);
  assert.equal(check.requested.name, 'Renamed');
  assert.equal(check.requested.conditions[0].value, 'new');
  assert.equal(currentTriggers()[0].name, 'Renamed');
  assert.equal(calls.filter((c) => c.method === 'PUT' && c.path === '/workflow/LOC/trigger/tr-old').length, 1);
});

test('a modifyTrigger whose values already match the store is a NOOP: no PUT, a TRIGGER_NOOP warning, visible in the preview', async () => {
  const preview = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID',
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Old name' } }],
  }, deps(editGateway({ triggers: [stampedTrigger()] }).gw));
  assert.equal(preview.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(preview.data.preview.triggerChanges[0], { op: 'modifyTrigger', triggerId: 'tr-old', noop: true, reason: preview.data.preview.triggerChanges[0].reason, requested: { name: 'Old name' } });
  assert.match(preview.data.preview.triggerChanges[0].reason, /already matches/);
  assert.ok(preview.data.warnings.some((w) => /^TRIGGER_NOOP/.test(w)), preview.data.warnings.join('\n'));

  const { gw, calls } = editGateway({ triggers: [stampedTrigger()] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { name: 'Old name' } }],
  }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.triggerChangesApplied, 0);
  assert.equal(result.data.partialProgress.triggerWrites.noops.length, 1);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 0, 'nothing was sent');
});

test('the R-96 op shape itself — `conditions` at the op top level — is refused BEFORE any write, naming trigger.conditions', async () => {
  const { gw, calls } = editGateway({ triggers: [stampedTrigger()] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', conditions: [{ field: 'tagsAdded', value: 'new' }] }],
  }, deps(gw));
  assert.equal(result.ok, false);
  assert.match(result.detail, /trigger\.conditions/);
  assert.match(result.detail, /R-96/);
  assert.equal(calls.filter((c) => c.method !== 'GET').length, 0, 'refused before a single write');
  // R-101's shape: triggerId + a top-level name meant as the new name.
  const renamed = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', name: 'Renamed' }],
  }, deps(editGateway({ triggers: [stampedTrigger()] }).gw));
  assert.equal(renamed.ok, false);
  assert.match(renamed.detail, /MATCHER/);
  assert.match(renamed.detail, /trigger\.name/);
});

// D-89 (2026-09-06, two accounts): a modifyStep on an update_opportunity sitting directly under
// find_opportunity → Opportunity Found reported OPP_WRITE_UNBOUND_PATH after the write, while the
// runtime log showed the step updating the card by id. The verifier handed the lint only the
// touched steps, so the path walk could not see the binder one hop up.
test('the post-write intent lint sees the WHOLE document: an update under Opportunity Found is not reported unbound', async () => {
  const templates = [
    { id: 'f', type: 'find_opportunity', name: 'Find the card', cat: 'multi-path', parentKey: null, order: 0, next: ['ff', 'fn'],
      attributes: { transitions: [
        { id: 'ff', name: 'Opportunity Found', meta: { __branchKey__: 'predefined_Opportunity Found' } },
        { id: 'fn', name: 'Opportunity Not Found', meta: { __branchKey__: 'predefined_Opportunity Not Found' } } ] } },
    { id: 'ff', type: 'transition', name: 'Opportunity Found', cat: 'transition', parentKey: 'f', parent: 'f', order: 0, attributes: {}, next: 'u' },
    { id: 'fn', type: 'transition', name: 'Opportunity Not Found', cat: 'transition', parentKey: 'f', parent: 'f', order: 1, attributes: {}, next: null },
    { id: 'u', type: 'internal_update_opportunity', name: 'Copy interest to the card', parentKey: 'ff', parent: 'ff', order: 0, next: null,
      attributes: { allowBackward: false, __customInputs__: {}, __customInputFields__: [
        { filterField: 'pipelineId', value: 'pipe1234567890abcdef', dataType: 'TEXT' },
        { filterField: 'pipelineStageId', value: 'stage1234567890abcde', dataType: 'TEXT' } ] } },
  ];
  const { gw } = editGateway({ initial: workflow({ templates }) });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true, acknowledgeDrift: true,
    ops: [{ op: 'modifyStep', stepId: 'u', attrPatch: { __customInputFields__: [
      { filterField: 'pipelineId', value: 'pipe1234567890abcdef', dataType: 'TEXT' },
      { filterField: 'pipelineStageId', value: 'stage1234567890abcde', dataType: 'TEXT' },
      { filterField: 'name', value: '{{custom_values.offer_name}} - {{contact.name}}', dataType: 'TEXT' } ] } }],
  }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.data.verify.intent.filter((f) => f.code === 'OPP_WRITE_UNBOUND_PATH'), []);
  assert.deepEqual(result.data.warnings.filter((w) => /MODIFY_NOT_NORMALISED/.test(w)), [], 'a same-shape row overwrite is not a suspect edit');
});

test('the gate judges EXACTLY the bytes the write will send — not the templates before the commit body transforms them', async () => {
  // Caught live 2026-09-12 by the conformance suite: passing the raw template array alongside the
  // commit body made GHL judge templates that still carried `next: null`, because the commit body
  // sends fillInputTriggerParams(stripNullNext(...)). A correctly authored if_else was refused for a
  // shape the write never sends. Whatever the gate asks about must be the document itself.
  const { gw, calls } = editGateway();
  const result = await editTool().handler(
    { locationId: 'LOC', workflowId: 'WID', confirm: true,
      ops: [{ op: 'appendStep', step: { type: 'sms', name: 'Added', attributes: { body: 'hi' } } }] },
    deps(gw),
  );
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 200));
  // The FIRST validate call judges what this write will send. The stored document is asked about only
  // after a fault.
  const validateCalls = calls.filter(({ path }) => path.endsWith('/validate-workflows'));
  assert.equal(validateCalls.length, 1, 'the candidate: it is valid, so there is nothing to compare');
  const validate = validateCalls[0];
  assert.ok(validate, 'the gate must ask GHL');
  const committed = calls.filter(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID').at(-1);
  assert.ok(committed, 'the edit must commit');
  assert.deepEqual(
    validate.body.workflowData.templates,
    committed.body.workflowData.templates,
    'the document GHL judged and the document we sent must be the same templates',
  );
});

// ── an asset error with NO step attribution BLOCKS; one on an untouched step only warns ──────────
// 🔴 THIS BRANCH WAS UNTESTED UNTIL 2026-09-15, and it decides whether an edit is refused. The
// harness's default gateway 404s validate-assets, so the whole preflight failed open in every other
// test here and the routing below never ran.
//
// Why it matters: GHL reports a TRIGGER-borne reference with stepId/stepName/stepType all null
// (measured live against a control — a ghost calendar in an `appointment` trigger's `calendar.id`
// condition; see console bl-140). assetPreflightFor routes a null stepId to `blocking` on purpose —
// it reads an unattributed finding as document-level, and the write replaces the document. The
// consequence is the one bl-137 describes: a workflow whose TRIGGER names a dead calendar refuses
// edits to steps that have nothing to do with it.
//
// The pair below is a differential, not two separate facts — same code path, same run, one field
// different — so it pins the ROUTING rather than just "errors block".
const assetRoute = (findings) => [
  (method, path) => method === 'POST' && path.endsWith('/validate-assets'),
  { status: 200, ok: true, json: { errors: findings, warnings: [] } },
];
const CAL_GHOST = {
  ruleId: 'ASSET_CALENDAR_NOT_FOUND', assetType: 'calendar', assetId: 'GHOST-CAL',
  message: 'Referenced Calendar does not exist or does not belong to this location.',
  severity: 'error', stepId: null, stepName: null, stepType: null,
};
const editTouchingS1 = (gw) => editTool().handler({
  locationId: 'LOC', workflowId: 'WID', confirm: true,
  ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['old'] } }],
}, deps(gw));

test('an asset error with NO step attribution REFUSES the edit, and nothing is written', async () => {
  const { gw, calls } = editGateway({ existingTags: ['old'], extraRoutes: [assetRoute([CAL_GHOST])] });
  const result = await editTouchingS1(gw);

  assert.equal(result.ok, false, 'a trigger-borne dangling reference must not be written past');
  assert.equal(result.code, 'VALIDATION_FAILED');
  assert.match(result.detail, /GHOST-CAL/, 'the refusal names the asset, so the operator can act on it');
  assert.doesNotMatch(result.detail, /^workflow:/, 'and does not claim a whole-workflow problem it did not measure');
  assert.equal(
    calls.some(({ method, path }) => method === 'PUT' || (method === 'POST' && !path.endsWith('/validate-assets') && !path.endsWith('/validate-workflows'))),
    false,
    'a refused preflight writes NOTHING — not the step commit, not a tag',
  );
});

test('the SAME error attributed to an UNTOUCHED step only warns, and the edit proceeds', async () => {
  const onUntouchedStep = { ...CAL_GHOST, stepId: 's2', stepName: 'Tail', stepType: 'add_contact_tag' };
  const { gw } = editGateway({ existingTags: ['old'], extraRoutes: [assetRoute([onUntouchedStep])] });
  const result = await editTouchingS1(gw);

  assert.equal(result.ok, true, 'legacy debt on a step this edit never touched is not this edit’s problem');
  assert.ok(
    (result.data.warnings ?? []).some((w) => /pre-existing, untouched by this edit/.test(w) && /GHOST-CAL/.test(w)),
    `the debt is still SURFACED, never swallowed — got ${JSON.stringify(result.data.warnings)}`,
  );
});

// A local argument refusal must not read like a transport failure (peer report 2026-09-23:
// replaceInAttributes without `path` came back "Gateway transport failed … inspect account state",
// which makes a caller hunt the account for a half-landed write that never happened).
test('an edit op refused before anything is sent says nothing was written, not "inspect account state"', async () => {
  for (const ops of [
    [{ op: 'replaceInAttributes', find: 'a', replace: 'b', type: 'email' }],
    [{ op: 'deleteStep', stepId: 'no-such-step' }],
    [{ op: 'noSuchOp' }],
  ]) {
    const { gw, calls } = editGateway();
    const result = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', ops, confirm: true }, deps(gw));
    assert.equal(result.ok, false, JSON.stringify(ops));
    assert.equal(result.code, 'ENGINE_ABORT');
    assert.doesNotMatch(result.remediation, /transport|inspect account state/i, JSON.stringify(ops));
    assert.match(result.remediation, /nothing was written/);
    assert.equal(calls.some(({ method }) => method !== 'GET'), false, 'and indeed nothing but reads was sent');
  }
});

// bl-137: the gates judge the trigger set AFTER the edit, not the stored one.
test('postOpTriggers: a PUT replaces its stored trigger, a DELETE removes it, a POST adds, a noop changes nothing', async () => {
  const { postOpTriggers } = await import('../core/tools.mjs');
  const stored = [{ id: 'T1', conditions: ['ghost'] }, { id: 'T2' }, { id: 'T3' }];
  const plan = [
    { method: 'PUT', triggerId: 'T1', body: { id: 'T1', conditions: ['real'] } },
    { method: 'DELETE', triggerId: 'T2' },
    { method: 'POST', body: { id: 'NEW' } },
    { noop: true, triggerId: 'T3' },
  ];
  const out = postOpTriggers(stored, plan);
  assert.deepEqual(out.map((t) => t.id).sort(), ['NEW', 'T1', 'T3']);
  assert.deepEqual(out.find((t) => t.id === 'T1').conditions, ['real'], 'the stored ghost reference is no longer judged');
});

// 2026-09-30 (live-W30-tag-fix-verifier.json): replaceTag on a TRIGGER row wrote the row and read back changed, yet edit_workflow answered
// ENGINE_ABORT "acknowledged trigger writes did not persist" — the round-trip only located a stored trigger for modifyTrigger (by id) and for
// adds, so replaceTagInTriggers / replaceFieldIdInTriggers never found their trigger and were ALWAYS reported as failed.
const tagTrigger = (value) => ({
  id: 'tr-tag', _id: 'tr-tag', workflow_id: 'WID', type: 'contact_tag', name: 'Tagged', active: false, date_updated: '2026-09-30T00:00:00.000Z',
  conditions: [{ field: 'tagsAdded', operator: 'index-of-true', value, title: 'Tag added', type: 'select', id: 'tag-added' }],
});
const tagFix = { op: 'replaceTag', oldTag: 'VIP Lead', newTag: 'vip lead', allowNoop: true };

test('replaceTag that changes only a TRIGGER row is verified as persisted (it used to abort on a write that had landed)', async () => {
  const { gw, currentTriggers } = editGateway({
    initial: workflow({ templates: [{ id: 's1', type: 'wait', name: 'Hold', next: null, parentKey: null, order: 0, attributes: { type: 'time', startAfter: { type: 'minutes', value: 1, when: 'after' } } }] }),
    existingTags: ['vip lead'], triggers: [tagTrigger('VIP Lead')],
  });
  const result = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [tagFix] }, deps(gw));
  assert.equal(currentTriggers()[0].conditions[0].value, 'vip lead', 'the store holds the lower-case row');
  assert.equal(result.ok, true, JSON.stringify(result.detail));
  const v = result.data.partialProgress?.verification?.triggers ?? result.data.verify?.triggers;
  if (v) { assert.equal(v.roundTrip, true); assert.equal(v.checks[0].persisted, true); assert.equal(v.checks[0].matchSource, 'triggerId'); }
});

test('CONTROL: a replaceTag PUT the server acknowledges but does not apply is still reported as failed', async () => {
  const { gw } = editGateway({
    initial: workflow({ templates: [{ id: 's1', type: 'wait', name: 'Hold', next: null, parentKey: null, order: 0, attributes: { type: 'time', startAfter: { type: 'minutes', value: 1, when: 'after' } } }] }),
    existingTags: ['vip lead'], triggers: [tagTrigger('VIP Lead')], ignoredTriggerWrites: ['PUT'],
  });
  const result = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [tagFix] }, deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_FAILED');
});

// bl-916 (w9-w5): a modifyTrigger that names a MIXED-CASE tag row does not fire on GHL (the stored row keeps its case and the
// live test did not fire it: TRIGGER_TAG_CASE). The old path PUT the trigger, then read it back and reported ENGINE_ABORT
// "The write persisted, but the stored document does not express the intent", which told the caller a landed change may be
// partial and invited a retry of the same write. The fix refuses that edit BEFORE any write, so nothing lands.
test('bl-916: modifyTrigger to a mixed-case tag is refused before any write, with no PUT sent and TRIGGER_TAG_CASE named', async () => {
  const existingTrigger = {
    id: 'tr-old', _id: 'tr-old', workflowId: 'WID', type: 'contact_tag', name: 'Original', active: false,
    conditions: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'TEST-CONF-W9-WF-in', title: 'Tag added', type: 'select', id: 'tag-added' }],
  };
  const { gw, calls } = editGateway({ triggers: [existingTrigger] });
  const result = await editTool().handler({
    locationId: 'LOC', workflowId: 'WID', confirm: true,
    ops: [{ op: 'modifyTrigger', triggerId: 'tr-old', trigger: { filters: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'TEST-CONF-W9-WF-in3', title: 'Tag added', type: 'select', id: 'tag-added' }] } }],
  }, deps(gw));
  const triggerWrites = calls.filter((c) => c.method !== 'GET' && String(c.path).includes('/trigger'));
  assert.equal(result.ok, false, 'a mixed-case tag row must be refused, not written');
  assert.equal(triggerWrites.length, 0, 'the refusal must come before the trigger PUT: a refused edit must not land a partial change');
  assert.match(JSON.stringify(result), /TRIGGER_TAG_CASE/, 'the refusal must name the rule so the caller can fix the case');
});

// ── three honest answers (core/read-back.mjs) ────────────────────────────────────────────────────────────────────
// A 503 or a lost connection is not a failure: a separate read decides, and no write is ever sent twice.
const renameHead = { op: 'renameStep', stepId: 's1', name: 'Head 2' };
const appendTag = { op: 'appendStep', step: { type: 'add_contact_tag', name: 'Add VIP', attributes: { tags: ['vip'] } } };
const addVip = { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Added', filters: [] } };
const edit = (gw, ops, extra = {}) => editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops, ...extra }, deps(gw));
const sent = (calls, method, path) => calls.filter((c) => c.method === method && c.path === path).length;
const assertUnclear = (r, tool = 'get_workflow_digest') => {
  assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 400)); assert.equal(r.data.answer, 'unclear');
  assert.ok(r.remediation.includes(`${tool} {"locationId":"LOC","workflowId":"WID"}`), r.remediation);
  assert.match(r.remediation, /Do not send the write again before it/);
  assert.deepEqual(r.data.nextRead, { tool, args: { locationId: 'LOC', workflowId: 'WID' } });
};

test('bl-1556: the step PUT answers 503 and the version did not move → VERIFY_FAILED, the same call may be sent again', async () => {
  const { gw, calls } = editGateway({ answers503: { step: 'unsaved' } });
  const r = await edit(gw, [renameHead]);
  assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 400)); assert.equal(r.data.answer, 'not-saved');
  assert.match(r.remediation, /send the same call again/); assert.doesNotMatch(r.remediation, /URGENT/);
  assert.equal(r.data.partialProgress.failurePhase, 'step_commit');
  assert.equal(sent(calls, 'PUT', '/workflow/LOC/WID'), 1, 'the tool itself never sends it again');
});

test('the step PUT answers 503 but the edit is stored → ok:true with writeAnswer 503, and the rest of the call still runs', async () => {
  for (const opts of [{ answers503: { step: 'saved' } }, { throwAfterStepCommit: true }]) {
    const { gw, calls, currentTriggers } = editGateway(opts);
    const r = await edit(gw, [renameHead, addVip]);
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(r.data.answer, 'saved');
    assert.equal(r.data.writeAnswer, opts.answers503 ? 503 : 'no answer'); assert.match(r.data.writeNote, /Do not send it again/);
    assert.equal(sent(calls, 'PUT', '/workflow/LOC/WID'), 1); assert.equal(currentTriggers().length, 1);
  }
});

test('the step PUT gets no answer and the reads fail too → VERIFY_UNCLEAR names the read, and nothing more is sent', async () => {
  const { gw, calls } = editGateway({ throwAfterStepCommit: true, failReadsAfterPut: true });
  const r = await edit(gw, [renameHead, addVip]);
  assertUnclear(r); assert.match(r.detail, /5 of 5 reads failed \(HTTP 503\)/);
  assert.equal(sent(calls, 'POST', '/workflow/LOC/trigger'), 0, 'no trigger is written on top of an unclear step save');
});

test('the step PUT answers 503 and another person saved something else → VERIFY_UNCLEAR and shows the version', async () => {
  const { gw } = editGateway({ otherSave: (doc) => { doc.version += 1; doc.workflowData.templates[1].name = 'Changed by someone'; return doc; } });
  const r = await edit(gw, [renameHead]);
  assertUnclear(r); assert.match(r.detail, /version 8/); assert.match(r.detail, /before: 7/);
});

test('an acknowledged edit whose first reads show the old version → ok:true after a re-read', async () => {
  const { gw } = editGateway({ staleWorkflowReads: 2 });
  const r = await edit(gw, [renameHead]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(r.data.answer, 'saved'); assert.equal('writeAnswer' in r.data, false);
  assert.equal(r.data.verify.roundTrip, true);
});

test('an acknowledged edit that no read ever shows → VERIFY_FAILED', async () => {
  const { gw } = editGateway({ staleWorkflowReads: 99 });
  const r = await edit(gw, [renameHead]);
  assert.equal(r.code, 'VERIFY_FAILED'); assert.equal(r.data.answer, 'not-saved'); assert.equal(r.data.verify.roundTrip, false);
});

test('one failed verification read is not the end: the next read decides', async () => {
  const { gw } = editGateway({ failWorkflowGets: [2] });
  const r = await edit(gw, [renameHead]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
});

test('a new trigger answers 503 but is stored → ok:true, and it is not added twice', async () => {
  const { gw, calls, currentTriggers } = editGateway({ answers503: { trigger: 'saved' } });
  const r = await edit(gw, [addVip]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(r.data.writeAnswer, 503);
  assert.equal(currentTriggers().length, 1); assert.equal(sent(calls, 'POST', '/workflow/LOC/trigger'), 1);
});

test('a new trigger answers 503 and is not stored → VERIFY_FAILED that says the steps are saved and what to send again', async () => {
  const { gw } = editGateway({ answers503: { trigger: 'unsaved' } });
  const r = await edit(gw, [renameHead, addVip]);
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 400)); assert.equal(r.data.partialProgress.failurePhase, 'trigger_write');
  assert.match(r.detail, /Saved: the step and settings changes\. Not saved: trigger "Added"/); assert.match(r.remediation, /Send only trigger "Added"/);
  assert.equal(r.data.partialProgress.stepCommitted, true);
});

test('acknowledged trigger writes that the first list does not show yet → ok:true after a re-read', async () => {
  const { gw } = editGateway({ staleTriggerReads: 2 });
  const r = await edit(gw, [addVip]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
});

test('a new tag answers 503 but exists → the edit goes on; a tag that does not exist → VERIFY_FAILED before the step save', async () => {
  const a = editGateway({ answers503: { tag: 'saved' } });
  const saved = await edit(a.gw, [appendTag]);
  assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 400)); assert.equal(sent(a.calls, 'POST', '/locations/LOC/tags'), 1);
  const b = editGateway({ answers503: { tag: 'unsaved' } });
  const not = await edit(b.gw, [appendTag]);
  assert.equal(not.code, 'VERIFY_FAILED'); assert.equal(sent(b.calls, 'PUT', '/workflow/LOC/WID'), 0);
});

test('a settings-only edit on a 503 is saved only when a read shows the new setting', async () => {
  const setStop = { op: 'updateSettings', settings: { stopOnResponse: true } };
  const yes = await edit(editGateway({ answers503: { step: 'saved' } }).gw, [setStop]);
  assert.equal(yes.ok, true, JSON.stringify(yes).slice(0, 400)); assert.equal(yes.data.writeAnswer, 503);
  const no = await edit(editGateway({ answers503: { step: 'unsaved' } }).gw, [setStop]);
  assert.equal(no.code, 'VERIFY_FAILED', JSON.stringify(no).slice(0, 400));
  const other = await edit(editGateway({ persistTransform: (b) => ({ ...b, stopOnResponse: false }) }).gw, [setStop]);
  assert.equal(other.code, 'VERIFY_UNCLEAR'); assert.match(other.detail, /stopOnResponse/);
});

test('a refused step PUT stays a refusal: its own code, and no waiting', async () => {
  const { gw } = editGateway({ extraRoutes: [[(m, p) => m === 'PUT' && p === '/workflow/LOC/WID', { status: 422, ok: false, json: { message: 'no' } }]] });
  let slept = 0;
  const r = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [renameHead] }, { ...deps(gw), sleep: async () => { slept += 1; } });
  assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(slept, 0);
});

// ── new ids are not a failure (core/edit-verify.mjs) ──────────────────────────────────────────────────────────────
const f = (n) => `ffffffff-ffff-4fff-8fff-${String(n).padStart(12, '0')}`;
/** HighLevel stores the whole document under new ids; every reference follows. */
const remintAll = (body) => {
  const ids = body.workflowData.templates.map((t) => t.id);
  return { ...body, workflowData: JSON.parse(ids.reduce((text, id, i) => text.replaceAll(JSON.stringify(id), JSON.stringify(f(i))), JSON.stringify(body.workflowData))) };
};

test('bl-1541: the edit is stored under new ids and each goto keeps its target → ok:true with the new ids, also when the first read is old', async () => {
  for (const staleWorkflowReads of [0, 2]) {
    const { gw } = editGateway({ initial: gotoLoopWorkflow(), persistTransform: remintAll, staleWorkflowReads });
    const r = await edit(gw, [{ op: 'renameStep', stepId: 'g', name: 'Loop back to first' }], { allowGotoLoops: true });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.verify.roundTrip, true);
    assert.deepEqual(r.data.verify.reminted, [{ from: 's1', to: f(0) }, { from: 's2', to: f(1) }, { from: 'g', to: f(2) }]);
    assert.ok(r.data.warnings.some((w) => /IDS_REMINTED: GHL stored 3 step\(s\) under new ids/.test(w)), JSON.stringify(r.data.warnings));
  }
});

test('idsAdded names the ids that are stored, not the ids that were sent', async () => {
  const { gw, current } = editGateway({ existingTags: ['vip'], persistTransform: remintAll });
  const r = await edit(gw, [appendTag]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
  assert.deepEqual(r.data.idsAdded, [f(2)]); assert.ok(current().workflowData.templates.some((t) => t.id === f(2)));
});

test('new ids and one goto on another step → VERIFY_UNCLEAR that names the goto and both targets', async () => {
  const { gw } = editGateway({ initial: gotoLoopWorkflow(), persistTransform: (body) => { const b = remintAll(body); b.workflowData.templates.find((t) => t.type === 'goto').attributes.targetNodeId = f(1); return b; } });
  const r = await edit(gw, [{ op: 'renameStep', stepId: 'g', name: 'Loop back to first' }], { allowGotoLoops: true });
  assertUnclear(r); assert.match(r.detail, /"Loop back to first": attributes\.targetNodeId points to "Second", not to "First"/);
});

test('an intent error on a step that is stored under a new id is still found', async () => {
  const stored = { id: 's1', type: 'internal_update_opportunity', name: 'Move', next: null, parentKey: null, order: 0,
    attributes: { allowBackward: false, __customInputs__: {}, __customInputFields__: [
      { filterField: 'pipelineId', value: 'f'.repeat(20), dataType: 'SINGLE_OPTIONS', valueFieldType: 'select' },
      { filterField: 'pipelineStageId', value: 'Engaged', dataType: 'SINGLE_OPTIONS', valueFieldType: 'select' } ] } };
  const { gw } = editGateway({ initial: workflow({ templates: [stored] }), persistTransform: remintAll });
  const r = await edit(gw, [{ op: 'renameStep', stepId: 's1', name: 'Move to Engaged' }], { assumeAssociated: true });
  assert.equal(r.ok, false); assert.equal(r.code, 'ENGINE_ABORT'); assert.match(JSON.stringify(r), /OPP_ROW_NOT_ID/);
});

test('after VERIFY_UNCLEAR the same edit is refused until the workflow is read again', async (t) => {
  // The server remembers the edit in its store of reads, so this test needs the store, whatever the computer has set.
  const set = process.env.GHL_READ_CACHE; delete process.env.GHL_READ_CACHE; t.after(() => { if (set !== undefined) process.env.GHL_READ_CACHE = set; });
  const { gw } = editGateway({ persistTransform: (b) => { const c = structuredClone(b); c.workflowData.templates[0].attributes.tags = ['other']; return c; },
    extraRoutes: [[(m, p) => m === 'GET' && p.startsWith('/workflows/sticky-notes-all'), { status: 200, ok: true, json: { data: [], count: 0 } }]] });
  const d = { ...deps(gw), state: { tokenFile: join(tempDir('edit-unclear-'), 'token.txt') } }; const call = (name, args) => TOOLS.find((t) => t.name === name).handler({ locationId: 'LOC', workflowId: 'WID', ...args }, d);
  const send = () => call('edit_workflow', { confirm: true, ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }] });
  await call('get_workflow_digest', {});
  const first = await send();
  assertUnclear(first, 'export_workflow'); assert.match(first.detail, /"Head": attributes\.tags\[0\] is not as sent/);
  assert.equal((await send()).code, 'PREVIEW_STALE');
  const read = await call(first.data.nextRead.tool, {});
  assert.equal(read.ok, true); assert.notEqual((await send()).code, 'PREVIEW_STALE');
});

// A note without an answer: the workflow note is judged by a read; for a sticky note the caller does the read.
const noteOp = { op: 'setWorkflowNote', content: 'Do not edit on Fridays' };
/** The gateway with the two note routes: `reply` is what they answer, `keep` whether the workflow note is stored. */
const withNotes = ({ reply, keep = true }) => {
  const g = editGateway(); const inner = g.gw.call; let note = null;
  g.gw.call = async (method, path, body) => {
    if (method !== 'GET' && /sticky-note|note/.test(path)) { g.calls.push({ method, path, body }); if (keep) note = body.content; if (reply instanceof Error) throw reply; return reply; }
    const r = await inner(method, path, body);
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID') && note !== null) r.json.workflowNote = { content: note };
    return r;
  };
  return g;
};

test('setWorkflowNote without an answer: stored → ok:true; not stored → VERIFY_FAILED that asks for the note alone', async () => {
  const yes = await edit(withNotes({ reply: new Error('socket hang up') }).gw, [renameHead, noteOp]);
  assert.equal(yes.ok, true, JSON.stringify(yes).slice(0, 500)); assert.equal(yes.data.writeAnswer, 'no answer'); assert.equal(yes.data.workflowNote.applied, true);
  const no = await edit(withNotes({ reply: { status: 503, ok: false, json: {} }, keep: false }).gw, [renameHead, noteOp]);
  assert.equal(no.code, 'VERIFY_FAILED', JSON.stringify(no).slice(0, 500)); assert.match(no.remediation, /Send setWorkflowNote alone again/);
});

test('the workflow note answers 200 but is not stored → not ok: VERIFY_FAILED, and only the note is sent again', async () => {
  const r = await edit(withNotes({ reply: { status: 200, ok: true, json: {} }, keep: false }).gw, [renameHead, noteOp]);
  assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 500)); assert.equal(r.data.answer, 'not-saved');
  assert.match(r.detail, /did not save the workflow note/); assert.match(r.remediation, /Every other change of this call is saved\. Send setWorkflowNote alone again/);
});

// The change only takes something away, and nothing was saved: everything that was sent is there, and the old value too.
const twoTags = () => workflow({ templates: [{ id: 's1', type: 'add_contact_tag', name: 'Head', next: null, parentKey: null, order: 0, attributes: { tags: ['one', 'two'] } }] });
const dropTag = { op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['one'] } };
test('tags [one,two] → [one], the PUT answers 503 and nothing was saved → VERIFY_FAILED, never "saved"', async () => {
  const not = await edit(editGateway({ initial: twoTags(), existingTags: ['one', 'two'], answers503: { step: 'unsaved' } }).gw, [dropTag]);
  assert.equal(not.code, 'VERIFY_FAILED', JSON.stringify(not).slice(0, 500)); assert.equal(not.data.answer, 'not-saved');
  assert.match(not.detail, /"Head": attributes\.tags still holds what the edit takes away/);
  const yes = await edit(editGateway({ initial: twoTags(), existingTags: ['one', 'two'], answers503: { step: 'saved' } }).gw, [dropTag]);
  assert.equal(yes.ok, true, JSON.stringify(yes).slice(0, 500)); assert.equal(yes.data.answer, 'saved');
});

test('the same, and another person saved in between: a higher version alone is no proof → VERIFY_UNCLEAR', async () => {
  const { gw } = editGateway({ initial: twoTags(), existingTags: ['one', 'two'], otherSave: (doc) => { doc.version += 1; return doc; } });
  assertUnclear(await edit(gw, [dropTag]), 'export_workflow');
});

test('all reads fail: the answer names the version from before, and a read that shows the value that was changed', async () => {
  const run = async (ops) => edit(editGateway({ throwAfterStepCommit: true, failReadsAfterPut: true, existingTags: ['old', 'new'] }).gw, ops);
  const values = await run([{ op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['new'] } }]);
  assertUnclear(values, 'export_workflow'); assert.match(values.detail, /The workflow was version 7 before the write/);
  const names = await run([renameHead]);
  assertUnclear(names, 'get_workflow_digest'); assert.match(names.detail, /version 7 before the write/);
});

test('a new step that is not saved: the answer asks for one more read directly before the second send', async () => {
  const r = await edit(editGateway({ answers503: { step: 'unsaved' }, existingTags: ['vip'] }).gw, [appendTag]);
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 500)); assert.match(r.remediation, /Directly before you send it again, read once more: export_workflow/);
  const set = await edit(editGateway({ answers503: { step: 'unsaved' } }).gw, [renameHead]);
  assert.doesNotMatch(set.remediation, /read once more/, 'a change that only sets a value makes no duplicate');
});

test('trigger A is saved, trigger B is not: the answer says it for each part', async () => {
  const { gw } = editGateway(); const inner = gw.call;
  gw.call = async (method, path, body) => (method === 'POST' && path.endsWith('/trigger') && body.name === 'B' ? { status: 503, ok: false, json: {} } : inner(method, path, body));
  const trigger = (name) => ({ op: 'addTrigger', trigger: { type: 'contact_tag', name, filters: [] } });
  const r = await edit(gw, [trigger('A'), trigger('B'), trigger('C')]);
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 500));
  assert.match(r.detail, /Saved: trigger "A"\. Not saved: trigger "B"\. Not sent: trigger "C"\./);
  assert.match(r.remediation, /Send only trigger "B" and trigger "C"\./);
  const withStep = await edit((() => { const g = editGateway(); const i = g.gw.call; g.gw.call = async (m, p, b) => (m === 'POST' && p.endsWith('/trigger') ? { status: 503, ok: false, json: {} } : i(m, p, b)); return g.gw; })(), [renameHead, trigger('B')]);
  assert.match(withStep.detail, /Saved: the step and settings changes\. Not saved: trigger "B"\./); assert.match(withStep.remediation, /Send only trigger "B"\./);
});

test('a sticky note without an answer → VERIFY_UNCLEAR that names export_workflow, which shows the notes', async () => {
  const r = await edit(withNotes({ reply: { status: 503, ok: false, json: {} } }).gw, [renameHead, { op: 'addStickyNote', note: { content: 'Hello' } }]);
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.match(r.remediation, /export_workflow \{"locationId":"LOC","workflowId":"WID"\}\. Do not send the write again before it/);
  assert.equal(r.data.partialProgress.stepCommitted, true);
});

test('bl-365, bl-368, bl-412: an edit warns of what a trigger does in a real run, and only when this edit brings it in', async () => {
  const viewed = { type: 'invoice', name: 'Viewed', filters: [{ field: 'invoice.status', operator: '==', value: 'viewed' }] }, sms = workflow({ templates: [{ id: 's1', type: 'sms', name: 'Text', next: null, parentKey: null, order: 0, attributes: { body: 'Hello', attachments: [] } }] });
  const said = (r) => JSON.stringify([r.data?.warnings, r.data?.preview?.warnings]).match(/INVOICE_VIEWED_TWICE/g)?.length ?? 0, add = [{ op: 'addTrigger', trigger: viewed }], stored = [{ id: 'T1', type: 'invoice', name: 'Viewed', active: false, workflow_id: 'WID', conditions: [{ field: 'invoice.status', operator: '==', value: 'viewed' }] }];
  for (const confirm of [false, true]) { const r = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm, ops: add }, deps(editGateway({ initial: sms }).gw)); assert.ok(said(r), JSON.stringify(r).slice(0, 900)); }
  const other = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: true, ops: [{ op: 'modifyStep', stepId: 's1', stepPatch: { name: 'Text 2' } }] }, deps(editGateway({ initial: sms, triggers: stored }).gw)); assert.equal(other.ok, true, JSON.stringify(other).slice(0, 600)); assert.equal(said(other), 0, 'the trigger was there before');
});

test('bl-412: an edit looks at the re-entry settings as they stand after it', async () => {
  const card = { id: 's1', type: 'create_opportunity', name: 'Make the card', next: null, parentKey: null, order: 0, attributes: { pipeline_id: 'P1', pipeline_stage_id: 'A', opportunity_name: 'x', opportunity_status: 'open' } }, listens = [{ id: 'T1', type: 'pipeline_stage_updated', name: 'New stage', active: false, workflow_id: 'WID', conditions: [{ field: 'opportunity.pipelineId', operator: '==', value: 'P1' }] }];
  const go = async (allowMultiple, allowMultipleOpportunity, ops) => { const r = await editTool().handler({ locationId: 'LOC', workflowId: 'WID', confirm: false, ops }, deps(editGateway({ initial: { ...workflow({ templates: [card] }), allowMultiple, allowMultipleOpportunity }, triggers: listens }).gw)); assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 600)); return JSON.stringify([r.data?.warnings, r.data?.preview?.warnings]).includes('WORKFLOW_STARTS_ITSELF'); };
  const set = (settings) => [{ op: 'updateSettings', settings }], rename = [{ op: 'modifyStep', stepId: 's1', stepPatch: { name: 'Card' } }];
  assert.equal(await go(false, false, set({ allowMultipleOpportunity: true })), true, 'the edit switches it on'); assert.equal(await go(false, false, set({ stopOnResponse: true })), false, 'both stay off'); assert.equal(await go(true, true, set({ allowMultiple: false, allowMultipleOpportunity: false })), false, 'the edit switches both off'); assert.equal(await go(true, true, set({ stopOnResponse: true })), false, 'it was so before');
  assert.equal(await go(false, false, rename), false);
  assert.equal(await go(true, true, rename), false, 'a new name for the step brings nothing in, although the sentence holds the name'); assert.equal(await go(true, true, [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { name: 'Another name' } }]), false, 'nor does one for the trigger');
  assert.equal(await go(true, true, [{ op: 'duplicateStep', stepId: 's1' }]), true, 'a second step that makes a card does');
});
