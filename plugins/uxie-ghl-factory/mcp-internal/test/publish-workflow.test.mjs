import { test } from 'node:test';
import assert from 'node:assert/strict';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerTools } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { issuePublishToken, setPublishMinAgeForTests, PUBLISH_MIN_AGE_MS } from '../core/publish-confirmation.mjs';
// Most cases here preview and publish in one process, so the minimum age is lowered for them. The w7 case restores the default.
setPublishMinAgeForTests(0);

const publishTool = () => TOOLS.find((candidate) => candidate.name === 'publish_workflow');
// The reply measured 2026-09-28 on a publish that LANDED (workflows wave21).
const ENVOY_RESET = 'upstream connect error or disconnect/reset before headers. reset reason: connection termination';

const workflow = ({ status = 'draft', version = 3 } = {}) => ({
  _id: 'WID',
  id: 'WID',
  name: 'Workflow',
  status,
  version,
  filePath: 'keep.json',
  autoSaveSession: { id: 'must-strip' },
  autoSaveSessionId: 'must-strip-too',
  // s1 exercises the null-`next` rule; s2 exercises the sibling `input_trigger_params` rule —
  // a legacy add_to_workflow step whose attributes are exactly {workflow_id, type}, the shape
  // a pre-fix engine build actually produced (required-fields.mjs's CONDITIONAL_DEFAULTS only
  // ever ran on the compile path).
  workflowData: { templates: [
    { id: 's1', next: null, parentKey: null },
    { id: 's2', type: 'add_to_workflow', name: 'Enrol', attributes: { workflow_id: 'W1', type: 'add_to_workflow' } },
  ] },
});

function publishGateway({
  initial = workflow(), refreshVersion, refreshOnGet = 2, failWorkflowGets = [], throwAfterPublishApply = false,
  // The publish PUT's reply fails WITHOUT being applied: 'throw' (transport) or '503' (the measured
  // envoy body). Paired with throwAfterPublishApply / publish503AfterApply, which apply it first.
  publishFailsBeforeApply = null, publish503AfterApply = false,
  // Models the measured truth (throwaway workflows on the designated test sub-account,
  // 2026-08-28): `active` is a READ-ONLY PROJECTION of a trigger's own `status` field
  // ("draft"|"published") — `active === (status !== "draft")`. The workflow-level
  // draft→published transition CASCADES `status:"published"` onto every trigger as a side
  // effect of the publish PUT, with no trigger write needed — set this false to model a
  // trigger the cascade does NOT reach, so the REPAIR path below (added 2026-08-28) gets
  // exercised.
  triggersActivateOnPublish = true,
  // the location's sending domains, as GET /workflow/{loc}/email/domain-selection answers them
  domains = [],
  // Controls whether the REPAIR PUT (one per-trigger status write, sent only for a trigger
  // still inactive after the cascade) actually takes. false models the measured
  // "a bogus/ignored `status` is silently accepted" pitfall — 200, unchanged — so the
  // verification tests below can prove the repair's 200 is never trusted on its own.
  repairActivates = true,
  // the workflow's triggers, and what GET /hooks/inbound-webhook-request/reference/{tid} answers per trigger
  initialTriggers = [{ id: 'tr1', name: 'Trigger', active: false }],
  webhookReferences = {},
  // GET /workflows-marketplace/location/{loc}/assets — the catalogue; null answers 404 (a failed read)
  assets = null,
  // after the publish PUT, this many workflow reads still show the document from before it
  staleReads = 0,
  // the publish PUT is refused with this status; the repair PUT of a trigger answers 503 after it is applied
  refusePublish = null, repair503 = false,
} = {}) {
  const calls = [];
  let old = null;
  let current = structuredClone(initial);
  let workflowGets = 0;
  const failingGets = new Set(failWorkflowGets);
  let triggers = structuredClone(initialTriggers);
  const gw = {
    loc: 'LOC',
    uid: 'USER',
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET' && path === '/workflow/LOC/WID?includeScheduledPauseInfo=true') {
        workflowGets++;
        if (workflowGets === refreshOnGet && refreshVersion != null) current.version = refreshVersion;
        if (failingGets.delete(workflowGets)) {
          return { status: 503, ok: false, json: { message: `workflow GET ${workflowGets} unavailable` } };
        }
        if (old && staleReads-- > 0) return { status: 200, ok: true, json: structuredClone(old) };
        return { status: 200, ok: true, json: structuredClone(current) };
      }
      if (method === 'GET' && path.startsWith('/workflow/LOC/email/domain-selection')) {
        return { status: 200, ok: true, json: structuredClone(domains) };
      }
      if (method === 'GET' && path.startsWith('/hooks/inbound-webhook-request/reference/')) {
        const tid = decodeURIComponent(path.split('/').pop().split('?')[0]);
        return structuredClone(webhookReferences[tid] ?? { status: 404, ok: false, json: { statusCode: 404, message: `${tid} was not found` } });
      }
      if (method === 'GET' && path.startsWith('/workflows-marketplace/location/LOC/assets')) {
        return assets ? { status: 200, ok: true, json: structuredClone(assets) } : { status: 404, ok: false, json: { message: 'assets unavailable' } };
      }
      if (method === 'GET' && path === '/workflow/LOC/trigger?workflowId=WID') {
        return { status: 200, ok: true, json: { triggers: structuredClone(triggers) } };
      }
      // REPAIR rail: a per-trigger PUT carrying `status:'published'` is what actually
      // activates a trigger the publish PUT's own cascade missed — see edit-driver.mjs's
      // translateActiveToStatus for the full mechanism. The body's own `active` key is still
      // ignored (the server never keys off it — only `status` does); this fixture derives
      // `active` from `status` the same way, gated by `repairActivates` to model the
      // "silently ignored" pitfall on demand.
      if (method === 'PUT' && path.startsWith('/workflow/LOC/trigger/')) {
        const tid = path.split('/').pop();
        const index = triggers.findIndex((trigger) => (trigger.id ?? trigger._id) === tid);
        if (index === -1) return { status: 404, ok: false, json: { message: `no trigger ${tid}` } };
        const { active: _ignoredActive, ...contentOnly } = body ?? {};
        triggers = triggers.map((trigger, i) => {
          if (i !== index) return trigger;
          const merged = { ...trigger, ...contentOnly };
          if (contentOnly.status === 'draft') merged.active = false;
          else if (contentOnly.status === 'published') merged.active = repairActivates ? true : trigger.active;
          else merged.active = trigger.active;
          return merged;
        });
        if (repair503) return { status: 503, ok: false, json: { message: ENVOY_RESET } };
        return { status: 200, ok: true, json: { id: tid } };
      }
      if (method === 'PUT' && path === '/workflow/LOC/WID') {
        old = structuredClone(current);
        if (refusePublish) return { status: refusePublish, ok: false, json: { message: 'Action validation failed' } };
        if (publishFailsBeforeApply === 'throw') throw new Error('socket hang up before the publish PUT reached upstream');
        if (publishFailsBeforeApply === '503') return { status: 503, ok: false, json: { message: ENVOY_RESET } };
        current = { ...structuredClone(body), version: body.version + 1 };
        // The measured mechanism: the document PUT's OWN draft→published transition cascades
        // status:'published' onto every trigger, sub-second — not anything in
        // oldTriggers/newTriggers (proven inert for content, asserted as an unchanged echo
        // below). triggersActivateOnPublish:false models a trigger the cascade does not reach.
        if (triggersActivateOnPublish && body.status === 'published') {
          triggers = triggers.map((trigger) => ({ ...trigger, active: true }));
        }
        if (throwAfterPublishApply) throw new Error('transport lost after publish PUT applied');
        if (publish503AfterApply) return { status: 503, ok: false, json: { message: ENVOY_RESET } };
        return { status: 200, ok: true, json: { id: 'WID' } };
      }
      return { status: 404, ok: false, json: { message: `no fixture for ${method} ${path}` } };
    },
  };
  return { gw, calls, current: () => current, triggers: () => triggers };
}

// Asserts no per-trigger PUT was sent AT ALL. Valid only for the HAPPY PATH (the publish
// PUT's own cascade already activated everything, so the REPAIR rail added 2026-08-28 has
// nothing to do) — the repair tests further below assert the opposite on purpose.
const noActivationPutSent = (calls) => calls.every(({ method, path }) => !(method === 'PUT' && path.startsWith('/workflow/LOC/trigger/')));

const deps = (gw) => ({ state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, sleep: async () => {} });

test('publish_workflow registers through a real McpServer with the confirmation schema', async () => {
  assert.ok(publishTool(), 'publish_workflow must exist');
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, { state: {}, makeGw: () => { throw new Error('unused'); } }, [publishTool()]);

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    const input = listed.tools[0].inputSchema;
    assert.deepEqual(input.required.sort(), ['locationId', 'workflowId']);
    assert.equal(input.properties.confirm.type, 'boolean');
    assert.equal(input.properties.confirm.default, false);
  } finally {
    await client.close();
  }
});

test('publish_workflow preview reports current status/version and performs reads only', async () => {
  const { gw, calls } = publishGateway();
  const result = await publishTool().handler(
    { locationId: 'LOC', workflowId: 'WID' },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(result.data.preview.current, { status: 'draft', version: 3 });
  assert.deepEqual(result.data.preview.changes.status, { from: 'draft', to: 'published' });
  assert.equal(result.data.preview.changes.triggers.total, 1);
  assert.equal(result.data.preview.changes.triggers.willActivate, 1);
  assert.deepEqual(result.data.preview.changes.strips, ['autoSaveSession', 'autoSaveSessionId']);
  // validate-workflows is a POST that WRITES NOTHING (proven 2026-09-11: the document read back
  // byte-identical after twelve calls), the same class as validate-assets: a read for this contract.
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-workflows')), false);
});

test('confirmed publish re-GETs immediately before PUT, uses that version, strips sessions, and verifies', async () => {
  const { gw, calls, current, triggers } = publishGateway();
  // bl-946: this test is about the re-read before the PUT, so it presents a token for the version the call starts from (3).
  const result = await publishTool().handler(
    { locationId: 'LOC', workflowId: 'WID', confirm: true, confirmationToken: issuePublishToken({ locationId: 'LOC', workflowId: 'WID', version: 3 }) },
    deps(gw),
  );

  assert.equal(result.ok, true);
  const putIndex = calls.findIndex(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID');
  assert.ok(putIndex > 0);
  assert.equal(calls[putIndex - 1].method, 'GET');
  assert.equal(calls[putIndex - 1].path, '/workflow/LOC/WID?includeScheduledPauseInfo=true',
    'the version-bearing workflow GET must be immediately before PUT');
  const body = calls[putIndex].body;
  assert.equal(body.version, 3, 'publish must use the version the re-read confirmed, unchanged since the preview');
  assert.equal(body.status, 'published');
  // The fixture's fresh GET carries a stored `next: null` (workflow() above) — publish echoes
  // that document straight back as a PUT, so it inherits every stored null the same way an
  // untouched build or edit does. The save validator refuses the explicit null (terminals.mjs
  // live A/B 2026-08-27), so this must be stripped before the wire or an untouched legacy
  // terminal 400s a publish nobody meant to change.
  assert.equal('next' in body.workflowData.templates[0], false,
    'a stored null terminal must not survive onto the publish PUT');
  assert.equal('autoSaveSession' in body, false);
  assert.equal('autoSaveSessionId' in body, false);
  // oldTriggers/newTriggers on the DOCUMENT PUT is an unchanged roster ECHO of what was
  // read BEFORE the publish PUT — still carrying `active:false`. That is expected and
  // correct: `active` is a server-managed projection of the publish state, not a field
  // this body's trigger roster controls (measured 2026-08-28) — see edit-driver.mjs.
  assert.deepEqual(body.oldTriggers, body.newTriggers);
  assert.deepEqual(body.newTriggers.map((trigger) => trigger.active), [false]);
  // No per-trigger activation write. It was removed 2026-08-28 — it is a 200 that changes
  // nothing (measured on a live account, three ways). Publishing alone is what activates.
  assert.ok(noActivationPutSent(calls), 'publish_workflow must never send a per-trigger PUT — the write is proven inert');
  assert.equal(current().status, 'published');
  assert.deepEqual(triggers().map((trigger) => trigger.active), [true],
    'the trigger reads active via the publish transition itself, not any per-trigger write');
  assert.equal(result.data.verify.roundTrip, true);
  assert.equal(result.data.verify.status, 'published');
  assert.deepEqual(result.data.verify.inactiveTriggers, []);
  assert.match(result.data.runtimeProofNote, /active: true.*not proof.*added_to_workflow/is);
});

test('confirmed publish fills input_trigger_params on a legacy add_to_workflow step it never touched — its absence blocks EVERY save on the workflow, not just this step (terminals.mjs)', async () => {
  // Sibling rule to the null-`next` test above, same wire-assembly boundary. The fixture's
  // fresh GET (workflow() above, step s2) carries a legacy add_to_workflow step stored as
  // {workflow_id, type} — no input_trigger_params key at all, the shape a pre-fix engine
  // build actually produced. GHL's save validator refuses its absence with "Input Trigger
  // Params is required", and that refusal blocks EVERY save on the workflow. publish_workflow
  // echoes the stored document straight back as a PUT, so it must repair this the same way
  // editCommitBody already does on the edit path.
  const { gw, calls } = publishGateway();
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }),
    deps(gw),
  );

  assert.equal(result.ok, true);
  const putIndex = calls.findIndex(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID');
  const body = calls[putIndex].body;
  const legacyStep = body.workflowData.templates.find((t) => t.id === 's2');
  assert.equal(legacyStep.attributes.input_trigger_params, false,
    'a stored {workflow_id, type}-only add_to_workflow step must not ride the publish PUT unrepaired');
  assert.equal(typeof legacyStep.attributes.input_trigger_params, 'boolean',
    'it must be a real JSON boolean, not a stringified or missing value');
});

test('v0.3.4 regression: publishing an already-published workflow never drafts it or turns triggers off', async () => {
  const { gw, calls, current, triggers } = publishGateway({
    initial: workflow({ status: 'published', version: 40 }),

  });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }, 40),
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(current().status, 'published');
  assert.deepEqual(triggers().map((trigger) => trigger.active), [true]);
  const documentPutBodies = calls.filter(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID').map(({ body }) => body);
  assert.equal(documentPutBodies.length, 1);
  assert.deepEqual(documentPutBodies.map(({ status }) => status), ['published'],
    'publish_workflow must never perform a draft leg');
  assert.ok(noActivationPutSent(calls),
    'publishing an already-published workflow must not send a per-trigger PUT either — the write is inert regardless of prior status');
});

// Replaces the retired 2026-08-27 write-rail tests ("a failed trigger activation PUT
// aborts..." and "an already-active trigger gets no activation PUT at all"). Those pinned
// a write that measurement (throwaway probes on the designated test sub-account,
// 2026-08-28, three experiments) proved does nothing: a publish with ZERO trigger writes
// still activates every trigger sub-second after the publish PUT returns, and a
// per-trigger PUT with active:false against a published workflow returns 200 with the
// trigger reading active:true regardless. This pins the HAPPY PATH: when the publish PUT's
// own cascade already activates every trigger (the default fixture), there is nothing left
// for the REPAIR rail (added 2026-08-28, later the same day) to do. The two tests below cover
// the case the cascade does NOT reach, where a per-trigger PUT is exactly what gets sent.
test('publish_workflow sends no per-trigger activation PUT when the publish PUT alone already activated every trigger', async () => {
  const { gw, calls } = publishGateway();
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }),
    deps(gw),
  );
  assert.equal(result.ok, true);
  assert.ok(noActivationPutSent(calls), 'the cascade already covers this case; the repair rail must not fire needlessly');
});

// This pins the REPAIR case: a trigger the publish PUT's own cascade did NOT reach. The
// trigger's own `status` field is what `active` projects (`active === (status !== "draft")`
// — see edit-driver.mjs's translateActiveToStatus), and a per-trigger PUT carrying
// `status:'published'` DOES activate it. publish_workflow REPAIRS exactly this case — one
// PUT per trigger still reading inactive after the cascade — before reporting failure.
test('publish_workflow REPAIRS a trigger that still reads inactive after the publish PUT — one per-trigger status write, verified by read-back', async () => {
  const { gw, calls, current, triggers } = publishGateway({ triggersActivateOnPublish: false });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }),
    deps(gw),
  );

  assert.equal(result.ok, true, 'the repair must let publish_workflow report success');
  assert.equal(current().status, 'published');
  const repairPut = calls.find(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/trigger/tr1');
  assert.ok(repairPut, 'a still-inactive trigger after publish must get exactly one repair PUT');
  assert.equal(repairPut.body.status, 'published');
  assert.equal(repairPut.body.id, 'tr1', 'the repair sends the FULL trigger record, not a lean patch');
  assert.deepEqual(triggers().map((trigger) => trigger.active), [true]);
  assert.equal(result.data.verify.roundTrip, true);
  assert.deepEqual(result.data.verify.inactiveTriggers, []);
});

test('post-publish verification fails loudly, naming the trigger, when it is STILL inactive after the repair PUT — never trust the 200, verify by read-back', async () => {
  // Models the measured bogus-status pitfall: the repair PUT is acknowledged (200) but the
  // trigger reads back UNCHANGED. The engine's job is to ATTEMPT the repair, but the write's
  // 200 must never be trusted — only the re-list decides.
  const { gw, calls, current } = publishGateway({ triggersActivateOnPublish: false, repairActivates: false });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }),
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'ENGINE_ABORT');
  assert.equal(current().status, 'published', 'the document PUT itself still applied');
  const repairPut = calls.find(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/trigger/tr1');
  assert.ok(repairPut, 'the repair must still be ATTEMPTED even though it will not fix this particular trigger');
  assert.equal(repairPut.body.status, 'published');
  assert.equal(result.data.partialProgress.putApplied, true);
  assert.equal(result.data.partialProgress.verification.completed, true);
  assert.equal(result.data.verify.roundTrip, false);
  assert.deepEqual(result.data.verify.inactiveTriggers, ['Trigger']);
  assert.match(result.remediation, /Inspect the workflow and runtime logs/i);
});

test('post-PUT verification failure reports acknowledged publish progress and the read to do', async () => {
  const { gw, current } = publishGateway({ failWorkflowGets: [3, 4, 5, 6, 7] });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }),
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.match(result.remediation, /Read first: get_workflow_digest .* Do not send the write again before it/);
  assert.equal(result.data.partialProgress.putApplied, true);
  assert.equal(result.data.partialProgress.verification.attempted, true);
  assert.equal(result.data.partialProgress.verification.completed, false);
  assert.equal(result.data.partialProgress.failurePhase, 'publish_verify_workflow_get');
  assert.equal(current().status, 'published', 'the fixture confirms why a bare GET error was misleading');
});

// A FAILED PUBLISH REPLY IS NOT AN UNPUBLISHED WORKFLOW (wave21). This test used to assert the opposite — the PUT
// had landed (current().status === 'published') and the tool reported failure with putApplied:false. That is the
// shape that left a real specimen live on 2026-09-28. One fresh read now decides.
for (const [label, opts] of [['a transport throw', { throwAfterPublishApply: true }], ['the measured 503 upstream reset', { publish503AfterApply: true }]]) {
  test(`publish PUT applied, then ${label}: a fresh read shows published → ok, publishedDespiteTransportError, verified`, async () => {
    const { gw, current, calls } = publishGateway(opts);
    const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(current().status, 'published');
    assert.equal(result.data.verify.roundTrip, true);
    assert.ok(result.data.publishedDespiteTransportError.code);
    assert.match(result.data.transportNote, /IS live/);
    assert.equal(result.data.partialProgress.putOutcome.recoveredByReadBack, true);
    assert.equal(result.data.partialProgress.putOutcome.statusAfterFailure, 'published');
    assert.equal(calls.filter(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID').length, 1, 'the publish is never re-sent');
  });
}

for (const kind of ['throw', '503']) {
  test(`publish PUT NOT applied (${kind}): a fresh read shows draft → failure that SAYS it was not published`, async () => {
    const { gw, current } = publishGateway({ publishFailsBeforeApply: kind });
    const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
    assert.equal(result.ok, false);
    assert.equal(current().status, 'draft');
    assert.equal(result.data.partialProgress.putApplied, false);
    assert.equal(result.data.partialProgress.putOutcome.statusAfterFailure, 'draft');
    assert.match(result.data.note, /shows the workflow draft — it was not published/);
    assert.equal(result.data.partialProgress.verification.attempted, false);
  });
}

test('publish PUT fails AND every re-read fails: VERIFY_UNCLEAR (nothing is claimed either way)', async () => {
  // GETs 1 and 2 are the preflight refresh and the version-bearing refresh; 3 to 7 are the re-reads after the failed PUT.
  const { gw } = publishGateway({ throwAfterPublishApply: true, failWorkflowGets: [3, 4, 5, 6, 7] });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'VERIFY_UNCLEAR');
  assert.match(result.data.writeError.detail, /transport lost after publish PUT applied/);
  assert.match(result.remediation, /Read first: get_workflow_digest \{"locationId":"LOC","workflowId":"WID"\}\. Do not send the write again before it/);
  assert.equal(result.data.answer, 'unclear');
  assert.equal(result.data.partialProgress.putOutcome.ambiguous, true);
  assert.equal(result.data.partialProgress.putOutcome.statusAfterFailure, null);
  assert.match(result.data.note, /ambiguous/);
});

// ── the layers publish never ran (0.84.0) ────────────────────────────────────────────────────
// GHL's browser publish gate runs THREE checks before it sends the status PUT: WorkflowValidator
// as 'published', the canvas's stored hasErrors flag, and the per-field highlight map. Our publish
// ran none of the first two — so an empty workflow, or a goto with no target, published over the
// API while the builder refused it on screen. Every layer belongs to the intent now.

test('publish refuses an EMPTY workflow — checkEmptyPublish, the rule only a publish runs', async () => {
  const empty = workflow();
  empty.workflowData.templates = [];
  const { gw, calls } = publishGateway({ initial: empty });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.equal(result.ok, false);
  assert.match(result.detail ?? '', /WORKFLOW_RULE|empty/i);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false, 'nothing was written');
});

test("publish refuses a step the canvas itself has flagged", async () => {
  const flagged = workflow();
  flagged.workflowData.templates = [{ id: 's1', type: 'sms', name: 'Text', attributes: { type: 'sms', body: 'hi' }, next: null, advanceCanvasMeta: { hasErrors: true } }];
  const { gw, calls } = publishGateway({ initial: flagged });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result.data?.validation ?? result), /CANVAS_HAS_ERRORS/);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false);
});

test('allowValidationFailure publishes anyway, and still reports what it skipped', async () => {
  const empty = workflow();
  empty.workflowData.templates = [];
  const { gw, calls } = publishGateway({ initial: empty });
  const result = await publishConfirmed({ locationId: 'LOC', workflowId: 'WID', confirm: true, allowValidationFailure: true }, deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
  assert.equal(calls.some(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID'), true);
  assert.match(JSON.stringify(result.data.warnings ?? []), /VALIDATION BYPASSED/);
});

test('publish: a list lets through the fault that it names, and a webhook without a sample still stops it (bl-751)', async () => {
  const wrong = () => { const w = workflow(); w.workflowData.templates[1].attributes.invented = 1; return w; };
  const name = 'ATTRIBUTE_KEY:Enrol';
  const run = async (more, allowValidationFailure) => { const { gw, calls } = publishGateway({ initial: wrong(), ...more }); const result = await publishConfirmed({ locationId: 'LOC', workflowId: 'WID', confirm: true, allowValidationFailure }, deps(gw)); return { result, live: calls.some(({ method }) => method === 'PUT') }; };
  assert.deepEqual([(await run({}, [])).live, (await run({}, [name])).live], [false, true]);
  const both = await run({ initialTriggers: [hookTrigger] }, [name]); assert.equal(both.live, false); assert.match(both.result.detail, /inboundWebhookTriggerValidator/); assert.match(both.result.remediation, /skipWorkflowRules[^]*inboundWebhookTriggerValidator/);
  const empty = wrong(); empty.workflowData.templates = []; const next = await run({ initial: empty, initialTriggers: [hookTrigger] }, ['checkEmptyPublish']); assert.equal(next.live, false); assert.match(next.result.remediation, /\['inboundWebhookTriggerValidator'\]/);
});

// inboundWebhookTriggerValidator (0.84.1): GHL refuses to publish an inbound webhook with no mapped
// sample. The sample is not in the document, so publish reads it. A 404 is GHL's "none mapped"
// (measured 2026-09-12); any other failed read leaves the rule unjudged.
const hookTrigger = { id: 'hk1', name: 'Inbound Webhook', type: 'inbound_webhook', active: false };

test('publish refuses an inbound webhook with no mapped sample, and names the fix', async () => {
  const { gw, calls } = publishGateway({ initialTriggers: [hookTrigger] });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.ok(calls.some(({ method, path }) => method === 'GET' && path.startsWith('/hooks/inbound-webhook-request/reference/hk1?')));
  assert.equal(result.ok, false);
  assert.match(result.detail ?? '', /inboundWebhookTriggerValidator/);
  assert.match(result.detail ?? '', /pin_webhook_sample/);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false, 'nothing is published');
});

test('publish passes the webhook rule once a sample is mapped', async () => {
  const { gw } = publishGateway({ initialTriggers: [hookTrigger],
    webhookReferences: { hk1: { status: 200, ok: true, json: { _id: 'ref', payload: { dealRef: 'D-1' } } } } });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED', JSON.stringify(result).slice(0, 300));
  assert.ok(!JSON.stringify(result).includes('inboundWebhookTriggerValidator'));
});

test('a failed sample read leaves the webhook rule unjudged, never refused on our own error', async () => {
  const { gw } = publishGateway({ initialTriggers: [hookTrigger],
    webhookReferences: { hk1: { status: 503, ok: false, json: { message: 'unavailable' } } } });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED', JSON.stringify(result).slice(0, 300));
  assert.match(JSON.stringify(result.data?.preview?.validation?.rules?.notEvaluable ?? []), /inboundWebhookTriggerValidator/);
});

test('publish reads no webhook sample when there is no inbound webhook trigger', async () => {
  const { gw, calls } = publishGateway();
  await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(calls.some(({ path }) => path.startsWith('/hooks/')), false);
});

test('publish refuses an AI step with none of the triggers it requires (validateRequiredTriggersForActions)', async () => {
  // GHL's server validator answers valid:true here (live-70-required-trigger.json); the replay is the only guard.
  const w = workflow();
  w.workflowData = { templates: [{ id: 'a1', name: 'Reply', type: 'conversationai_custom_message', order: 0, next: null, attributes: {} }] };
  const { gw, calls } = publishGateway({ initial: w, initialTriggers: [] });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.equal(result.ok, false);
  assert.match(result.detail ?? '', /validateRequiredTriggersForActions/);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false);
});

test("publish reads the workflow's sending domain, so checkFromEmailFormat can be judged", async () => {
  // GHL: with a specific sending domain the From Email must be a full address; with All Domains it
  // must be a local part. The domain is NOT in the document — it comes from domain-selection.
  const w = workflow();
  w.senderAddress = { from_name: 'Grom', from_email: 'marketing' };
  const { gw, calls } = publishGateway({ initial: w, domains: [{ domain: 'mail.example.com', selected: true }] });
  const result = await publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
  assert.equal(calls.some(({ method, path }) => method === 'GET' && path.includes('/email/domain-selection')), true,
    'the sending domain must be read, or the rule silently passes');
  assert.equal(result.ok, false);
  assert.match(result.detail ?? '', /From Email|checkFromEmailFormat/i);
  assert.equal(calls.some(({ method }) => method === 'PUT'), false);
});

// A scheduled pause un-publishes a workflow and marks the document with `paused` and the config id
// (live 2026-09-23). It then reads as a plain draft, so publishing it looks like finishing it and
// silently ends the maintenance window early. Warned in the preview, not refused.
test('publishing a workflow a scheduled pause is holding warns SCHEDULED_PAUSE_ACTIVE, naming the pause config', async () => {
  const { gw, calls } = publishGateway({
    initial: { ...workflow(), paused: 'workflow-scheduled-pause', pauseUpdatedById: 'CFG1' },
  });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  const warning = (result.data.preview.warnings ?? []).find((w) => w.startsWith('SCHEDULED_PAUSE_ACTIVE'));
  assert.ok(warning, 'the preview must name the running pause');
  assert.match(warning, /CFG1/);
  assert.equal(calls.some(({ method, path }) => ['POST', 'PUT', 'DELETE'].includes(method) && !path.endsWith('/validate-workflows')), false);
});

test('CONTROL: an ordinary draft, and one whose pause has ended (fields null), get no pause warning', async () => {
  for (const initial of [workflow(), { ...workflow(), paused: null, pauseUpdatedById: null }]) {
    const { gw } = publishGateway({ initial });
    const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
    assert.equal((result.data.preview.warnings ?? []).some((w) => w.startsWith('SCHEDULED_PAUSE_ACTIVE')), false);
  }
});

// bl-309 (2026-09-29): publish validated with assets:null, so a correct first-party step with no native card drew
// "not a known step type" (measured on an own company workflow, R7-3b). The builder saves such a step with
// workflowsActionType instead of isMarketplaceAction.
const companyDoc = (steps) => ({ ...workflow(), workflowType: 'business', workflowData: { templates: steps } });
// A first-party key with NO native card: since bl-310 every asset of the 2026-09-29 read has a card, so the gap this
// guards is a step GHL ships after the catalogue was last regenerated. The builder saves it with workflowsActionType.
const FIND = { id: 'f1', type: 'zz_first_party_step', name: 'New first-party step', workflowsActionType: 'INTERNAL', parentKey: null, next: null,
  attributes: { type: 'zz_first_party_step' } };
const COMPANY_ASSETS = { actions: [{ appName: 'Company', actions: [{ key: 'zz_first_party_step', workflowsActionType: 'INTERNAL', inputs: [] }] }], triggers: [] };
const stepTypeWarnings = (result) => (result.data?.preview?.warnings ?? []).filter((w) => /STEP_TYPE/.test(w));

test('bl-309: publish reads the catalogue for the workflow\'s OWN type, and a first-party step no longer draws STEP_TYPE', async () => {
  const { gw, calls } = publishGateway({ initial: companyDoc([FIND]), assets: COMPANY_ASSETS });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(stepTypeWarnings(result), []);
  const read = calls.find(({ method, path }) => method === 'GET' && path.startsWith('/workflows-marketplace/'));
  assert.ok(read, 'the catalogue is read');
  assert.match(read.path, /workflowTypes=default,company$/);
});

test('bl-309 CONTROL: when the catalogue read fails the old warning comes back (the test can see it)', async () => {
  const { gw } = publishGateway({ initial: companyDoc([FIND]), assets: null });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(stepTypeWarnings(result).length, 1);
  assert.match(stepTypeWarnings(result)[0], /marketplace types were not available/);
});

test('bl-309: a genuinely unknown step type still WARNS on publish — it is not turned into a refusal', async () => {
  const ghost = { id: 'g1', type: 'zz_not_a_step', name: 'Ghost', parentKey: null, next: null, attributes: {} };
  const { gw } = publishGateway({ initial: companyDoc([FIND, ghost]), assets: COMPANY_ASSETS });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED', 'still a preview, not a validation refusal');
  const w = stepTypeWarnings(result);
  assert.equal(w.length, 1);
  assert.match(w[0], /zz_not_a_step/);
  assert.match(w[0], /native or marketplace/);
});

test('bl-309: a native-only document makes no catalogue read (network-identical to before)', async () => {
  const { gw, calls } = publishGateway({ assets: COMPANY_ASSETS });
  await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(calls.some(({ path }) => path.startsWith('/workflows-marketplace/')), false);
});

// bl-309 follow-up: since bl-310 gave Find company a card, a builder-made one (asset-LABELLED, with the builder's own
// multipath keys) drew ATTRIBUTE_KEY on publish because the list that marks it labelled was never read.
const BUILDER_FIND = { id: 'f2', type: 'co_find_company_record', name: 'Find company', workflowsActionType: 'INTERNAL', parentKey: null, next: null,
  attributes: { type: 'co_find_company_record', filter_on: 'earliest', __customInputFields__: [], cat: 'multi-path', convertToMultipath: true, transitions: [], __name__: 'Find company' } };
const FIND_ASSETS = { actions: [{ appName: 'Company', actions: [{ key: 'co_find_company_record', workflowsActionType: 'INTERNAL', inputs: [] }] }], triggers: [] };
const attributeKeyWarnings = (result) => (result.data?.preview?.warnings ?? []).filter((w) => /ATTRIBUTE_KEY/.test(w));

test('bl-309: an asset-labelled step WITH a card is judged against the asset list, so the builder\'s keys draw no ATTRIBUTE_KEY', async () => {
  const { gw, calls } = publishGateway({ initial: companyDoc([BUILDER_FIND]), assets: FIND_ASSETS });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID', skipWorkflowRules: true }, deps(gw));
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.deepEqual(attributeKeyWarnings(result), []);
  assert.ok(calls.some(({ path }) => path.startsWith('/workflows-marketplace/')), 'the list is read for a labelled step');
});

test('bl-309 CONTROL: without the list the same step draws the ATTRIBUTE_KEY warning', async () => {
  const { gw } = publishGateway({ initial: companyDoc([BUILDER_FIND]), assets: null });
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID', skipWorkflowRules: true }, deps(gw));
  assert.equal(attributeKeyWarnings(result).length, 1);
  assert.match(attributeKeyWarnings(result)[0], /convertToMultipath/);
});

// bl-946: the tests that count workflow reads cannot take a preview call first (it adds reads), so they present a token for the
// version the publish starts from (3, the fixture's first version) on the one call. The two-step flow is covered above.
// Older callers still send a confirmationToken. It is accepted and ignored (2026-11-18), so these tests keep using it to prove that.
const tokenFor = (args, version = 3) => ({ ...args, confirm: true, confirmationToken: issuePublishToken({ locationId: args.locationId, workflowId: args.workflowId, version }) });

// Repo owner (2026-11-18): confirm:true publishes in ONE call. The approved plan or the request is the confirmation; there is no
// second call, no token and no wait.
async function publishConfirmed(args, dependencies) {
  return publishTool().handler({ ...args, confirm: true }, dependencies);
}

const publishArgs = (extra = {}) => ({ locationId: 'LOC', workflowId: 'WID', confirm: true, ...extra });
const publishPuts = (calls) => calls.filter(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID');

test('2026-11-18: publish_workflow schema still declares confirmationToken (ignored) and the description says one call', async () => {
  const server = new McpServer({ name: 'test-server', version: '0.0.0' });
  const client = new Client({ name: 'test-client', version: '0.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  registerTools(server, { state: {}, makeGw: () => { throw new Error('unused'); } }, [publishTool()]);
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const listed = await client.listTools();
  const input = listed.tools[0].inputSchema;
  assert.equal(input.properties.confirmationToken?.type, 'string', 'an older caller sending a token must not be rejected by the schema');
  assert.match(publishTool().description, /publishes in one call/);
  assert.doesNotMatch(publishTool().description, /TWO-STEP/);
});

test('2026-11-18: confirm:true with NO token publishes in one call and lists the steps that send', async () => {
  const { gw, calls, current } = publishGateway();
  const result = await publishTool().handler(publishArgs(), deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(publishPuts(calls).length, 1, 'exactly one publish PUT');
  assert.equal(current().status, 'published');
  assert.ok(Array.isArray(result.data.outwardSteps), 'the result carries outwardSteps now that there is no preview call');
  assert.equal(result.data.confirmationToken, undefined);
});

test('2026-11-18: confirm absent is a preview: no write and no token', async () => {
  const { gw, calls, current } = publishGateway();
  const result = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(gw));
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(publishPuts(calls).length, 0);
  assert.equal(current().status, 'draft');
  assert.ok(result.data.preview, 'the preview comes back');
  assert.equal(result.data.confirmationToken, undefined, 'no token is issued any more');
});

test('2026-11-18: a token from an older caller, even a bogus one, is ignored: confirm:true publishes once', async () => {
  const { gw, calls, current } = publishGateway();
  const result = await publishTool().handler(publishArgs({ confirmationToken: 'not-a-real-token' }), deps(gw));
  assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
  assert.equal(publishPuts(calls).length, 1);
  assert.equal(current().status, 'published');
});

test('2026-11-18: the 20 s minimum age no longer applies to a workflow publish', async () => {
  setPublishMinAgeForTests(PUBLISH_MIN_AGE_MS);
  try {
    const { gw, calls } = publishGateway({ initial: workflow() });
    const result = await publishTool().handler(publishArgs(), deps(gw));
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 300));
    assert.equal(publishPuts(calls).length, 1);
  } finally {
    setPublishMinAgeForTests(0);
  }
});

// bl-946 TOCTOU (security review) still holds: validation ran on the version read at the top of the call, and the publish uses a
// document re-read just before the PUT. If the workflow moved between those two reads, nothing is published.
test('bl-946: a version that moves between the first read and the pre-PUT re-read publishes nothing', async () => {
  // GET 1 is this call's read (validated), GET 2 is the re-read just before the PUT.
  const { gw, calls, current } = publishGateway({ refreshVersion: 9, refreshOnGet: 2 });
  const result = await publishTool().handler(publishArgs(), deps(gw));
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(publishPuts(calls).length, 0, 'the document changed after validation: it must not be published');
  assert.equal(current().status, 'draft');
});

// ── three honest answers (core/read-back.mjs) ────────────────────────────────────────────────────────────────────
const publish = (gw) => publishTool().handler(tokenFor({ locationId: 'LOC', workflowId: 'WID' }), deps(gw));
const puts = (calls) => calls.filter(({ method, path }) => method === 'PUT' && path === '/workflow/LOC/WID').length;

test('bl-1559: the publish answers 503 and the first reads still show draft → ok:true, writeAnswer 503, one PUT', async () => {
  const { gw, calls } = publishGateway({ publish503AfterApply: true, staleReads: 2 });
  const r = await publish(gw);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.writeAnswer, 503);
  assert.match(r.data.writeNote, /Do not send it again/); assert.equal(puts(calls), 1);
});

test('the publish answers 503 and every read shows the draft at the same version → VERIFY_FAILED, it may be sent again', async () => {
  const { gw, calls } = publishGateway({ publishFailsBeforeApply: '503' });
  const r = await publish(gw);
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 500)); assert.equal(r.data.answer, 'not-saved'); assert.equal(r.data.writeError.code, 'HTTP_503');
  assert.match(r.remediation, /send the same call again/); assert.doesNotMatch(r.remediation, /URGENT/); assert.equal(puts(calls), 1);
});

test('an already published workflow reads "published" whether or not this publish landed: the version decides', async () => {
  const initial = { ...workflow(), status: 'published' };
  const not = await publish(publishGateway({ initial, publishFailsBeforeApply: '503' }).gw);
  assert.equal(not.code, 'VERIFY_FAILED', JSON.stringify(not).slice(0, 500));
  const yes = await publish(publishGateway({ initial, publish503AfterApply: true }).gw);
  assert.equal(yes.ok, true, JSON.stringify(yes).slice(0, 500));
  const refused = await publish(publishGateway({ initial, refusePublish: 422 }).gw);
  assert.equal(refused.ok, false, 'a refused publish of a published workflow is not a success'); assert.equal(refused.code, 'VALIDATION_FAILED');
});

/** Another person saves the workflow between the publish PUT and the reads; `landed`: our publish came first. */
const savedByOther = ({ status, landed }) => {
  const g = publishGateway({ initial: { ...workflow(), status }, ...(landed ? { publish503AfterApply: true } : { publishFailsBeforeApply: '503' }) });
  const inner = g.gw.call; let sent = false;
  g.gw.call = async (method, path, body) => {
    const r = await inner(method, path, body);
    if (method === 'PUT' && path === '/workflow/LOC/WID') sent = true;
    if (sent && method === 'GET' && path.startsWith('/workflow/LOC/WID?')) { r.json.version += 1; r.json.workflowData.templates.push({ id: 's9', type: 'sms', name: 'Added by someone', attributes: {} }); }
    return r;
  };
  return g;
};
test('already published, a 503, and another person saves in between → VERIFY_UNCLEAR, not a plain "saved"', async () => {
  for (const landed of [false, true]) {
    const g = savedByOther({ status: 'published', landed }); const r = await publish(g.gw);
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.match(r.detail, /another person changed the steps/); assert.equal(puts(g.calls), 1);
  }
});
test('a draft that reads published after a 503, but with other steps → saved, and the note says that another person changed it', async () => {
  const r = await publish(savedByOther({ status: 'draft', landed: true }).gw);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(r.data.answer, 'saved'); assert.match(r.data.writeNote, /another person changed the steps/);
});

test('an acknowledged publish whose first read shows draft → ok:true after a re-read; one that never shows → VERIFY_FAILED', async () => {
  const late = await publish(publishGateway({ staleReads: 2 }).gw);
  assert.equal(late.ok, true, JSON.stringify(late).slice(0, 500)); assert.equal('writeAnswer' in late.data, false);
  const never = await publish(publishGateway({ staleReads: 99 }).gw);
  assert.equal(never.code, 'VERIFY_FAILED', JSON.stringify(never).slice(0, 500));
});

test('a trigger repair that answers 503 is judged by the trigger list, not by the 503', async () => {
  const { gw } = publishGateway({ triggersActivateOnPublish: false, repair503: true });
  const r = await publish(gw);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(r.data.verify.activeTriggers, 1);
});

test('the workflow is published but its trigger list cannot be read → VERIFY_UNCLEAR that says it is published', async () => {
  const { gw, calls } = publishGateway(); const inner = gw.call;
  gw.call = async (m, p, b) => (p.startsWith('/workflow/LOC/trigger?') && puts(calls) ? { status: 503, ok: false, json: {} } : inner(m, p, b));
  const r = await publish(gw);
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.match(r.detail, /The workflow itself is published/); assert.equal(puts(calls), 1);
});

test('an acknowledged publish of a workflow that was already published is saved only when the version moved', async () => {
  const initial = { ...workflow(), status: 'published' };
  const late = await publish(publishGateway({ initial, staleReads: 2 }).gw);
  assert.equal(late.ok, true, JSON.stringify(late).slice(0, 500)); assert.equal(late.data.verify.version, 4, 'the proof is the new version, not the old "published"');
  const never = await publish(publishGateway({ initial, staleReads: 99 }).gw);
  assert.equal(never.code, 'VERIFY_FAILED', JSON.stringify(never).slice(0, 500)); assert.match(never.detail, /reads published, version 3 \(before: published, version 3\)/);
});

test('publish_workflow says that an old start of a visit stays silent, in the preview and in the result, and still publishes', async () => {
  const at = (type) => publishGateway({ initialTriggers: [{ id: 'tr1', name: 'Visit', type, active: false }] }), old = (r) => (JSON.stringify(r).match(/OLD_START: 'Visit' has the type 'customer_appointment_v3'/g) ?? []).length;
  const seen = at('customer_appointment_v3'), preview = await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(seen.gw)); assert.equal(old(preview), 1);
  const { gw, calls } = at('customer_appointment_v3'), done = await publishTool().handler(publishArgs(), deps(gw)); assert.equal(done.ok, true, JSON.stringify(done)); assert.equal(publishPuts(calls).length, 1); assert.ok(old(done) >= 1, JSON.stringify(done.data));
  assert.doesNotMatch(JSON.stringify(await publishTool().handler({ locationId: 'LOC', workflowId: 'WID' }, deps(at('customer_appointment').gw))), /OLD_START/);
});
