import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../core/tools.mjs';

const tool = (name) => TOOLS.find((candidate) => candidate.name === name);

function gwStub(routes = {}) {
  const calls = [];
  return {
    calls,
    loc: 'L',
    uid: 'u',
    call: async (method, path) => {
      calls.push({ method, path });
      for (const [fragment, response] of Object.entries(routes)) {
        if (!path.includes(fragment)) continue;
        return response && typeof response === 'object' && 'ok' in response
          ? response
          : { status: 200, ok: true, json: response };
      }
      return { status: 404, ok: false, json: { message: `no stub for ${path}` } };
    },
  };
}

const deps = (gw) => ({ state: { tokenFile: '/x' }, makeGw: () => gw });

test('all six read tools exist', () => {
  for (const name of [
    'list_workflows',
    'get_workflow',
    'export_workflow',
    'get_workflow_logs',
    'list_account_entities',
    'raw_request',
  ]) {
    assert.ok(tool(name), `missing ${name}`);
  }
});

test('get_workflow returns a summary, not the whole graph', async () => {
  const gw = gwStub({
    '/workflow/L/w1?': {
      _id: 'w1',
      name: 'WF',
      status: 'draft',
      version: 4,
      workflowData: { templates: [{ id: 's1' }, { id: 's2' }] },
    },
  });
  const result = await tool('get_workflow').handler(
    { locationId: 'L', workflowId: 'w1' },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.stepCount, 2);
  assert.equal(result.data.workflowData, undefined, 'summary must not embed the full graph');
});

test('export_workflow bundles body, triggers and sticky notes', async () => {
  const gw = gwStub({
    '/workflow/L/w1?': { _id: 'w1', name: 'WF', workflowData: { templates: [] } },
    '/workflow/L/trigger': { triggers: [{ id: 't1' }] },
    // live envelope (GROM AU 2026-07-20): { data, count, traceId } — not { notes }
    'sticky-notes-all': { data: [{ id: 'n1' }], count: 1, traceId: 't' },
  });
  const result = await tool('export_workflow').handler(
    { locationId: 'L', workflowId: 'w1' },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.triggers.length, 1);
  assert.equal(result.data.stickyNotes.length, 1);
  assert.ok(result.data.workflow);
  assert.equal(gw.calls.length, 3);
});

test('export_workflow reports a supplemental-request failure instead of claiming a partial export', async () => {
  const gw = gwStub({
    '/workflow/L/w1?': { _id: 'w1', name: 'WF' },
    '/workflow/L/trigger': { status: 503, ok: false, json: { message: 'trigger service unavailable' } },
    'sticky-notes-all': { data: [], count: 0, traceId: 't' },
  });
  const result = await tool('export_workflow').handler(
    { locationId: 'L', workflowId: 'w1' },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'HTTP_503');
});

test('get_workflow_logs merges executions, per-step counts and the enrollment roster', async () => {
  const gw = gwStub({
    // THE REAL CAPTURED SHAPES, not invented ones. Both of these used to be written the way
    // a reader might guess — `{logs:[{eventType}]}` and `{counts:[{stepId, count}]}` — and
    // both were wrong on every count, which mattered because downstream work read them as
    // evidence of the live contract and built assertions on values GHL never emits.
    // Captured 2026-07-15 live prod (ghl-workflow-api-docs
    // research/execution-logs-internal/README.md) and re-proven GROM AU 2026-07-18:
    //   - /workflows/logs/v2 answers a BARE ARRAY, not an envelope. There is no `eventType`
    //     field on a row and no `outcome` field at all: `eventType` is a QUERY PARAM that
    //     filters on the row's `status`, whose enum is enroll / added_to_workflow / step /
    //     waiting / success / failed / retry / skipped / wait_finished / finished.
    //   - count-per-step answers a bare array of `{total, currentStepId}` — the step key is
    //     `currentStepId`, not `stepId` and not `_id`, and the count key is `total`.
    'logs/v2': [{ _id: 'l1', status: 'added_to_workflow', stepId: 's1', sequence: 1 }],
    'count-per-step': [{ total: 3, currentStepId: 's1' }],
    'workflow-with-filter': { rows: [{ _id: 'ws1', contactId: 'c1', currentStepId: 's1' }] },
  });
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 20 },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.logs.length, 1);
  assert.equal(result.data.perStepCounts.length, 1);
  assert.equal(result.data.enrollments.length, 1);
  assert.equal(gw.calls.length, 3);
});

test('get_workflow_logs reports any failed component instead of returning incomplete evidence', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { status: 500, ok: false, json: { message: 'counts unavailable' } },
    'workflow-with-filter': { rows: [] },
  });
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1' },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'HTTP_500');
});

test('get_workflow_logs forwards contact/date/event filters to both logs and the roster', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { rows: [] },
  });
  await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', contactId: 'c9', fromDate: 100, toDate: 200, eventType: 'email' },
    deps(gw),
  );

  const logsCall = gw.calls.find((c) => c.path.includes('logs/v2')).path;
  const rosterCall = gw.calls.find((c) => c.path.includes('workflow-with-filter')).path;
  for (const path of [logsCall, rosterCall]) {
    assert.match(path, /contactId=c9/, `filter missing on ${path}`);
    assert.match(path, /fromDate=100/, `fromDate missing on ${path}`);
    assert.match(path, /toDate=200/, `toDate missing on ${path}`);
    assert.match(path, /eventType=email/, `eventType missing on ${path}`);
  }
});

// A roster gateway that behaves the way the LIVE endpoint was measured to behave on
// Grom UK 2026-08-02: responses are keyed `statuses`, and `action=next` is INCLUSIVE of
// the cursor row — it re-returns the referenced row as the page's first row. A page
// therefore carries at most `limit - 1` genuinely new rows.
//
// The fake this replaces served pages from an array by call index and ignored the cursor
// entirely, so it could not express a re-served page and reported a spinning walk as green.
function rosterGw(rows, options = {}) {
  const gw = {
    calls: [], loc: 'L', uid: 'u',
    call: async (method, path) => {
      gw.calls.push({ method, path });
      if (path.includes('logs/v2')) return { status: 200, ok: true, json: { logs: [] } };
      if (path.includes('count-per-step')) return { status: 200, ok: true, json: { counts: [] } };
      if (path.includes('workflow-with-filter')) {
        const query = new URL(`http://x${path}`).searchParams;
        const limit = Number(query.get('limit'));
        // A server that never advances however the cursor is built — the shape a walk
        // must refuse to ride to the page cap.
        if (options.stuck) {
          return { status: 200, ok: true, json: { statuses: rows.slice(0, limit), count: limit } };
        }
        const reference = query.get('referenceId');
        let start = 0;
        if (query.get('action') === 'next') {
          assert.ok(reference, 'next page must carry a cursor');
          start = rows.findIndex((row) => row._id === reference);
          assert.ok(start >= 0, `cursor ${reference} must name a known row`);
        }
        const page = rows.slice(start, start + limit);
        return { status: 200, ok: true, json: { statuses: page, count: page.length } };
      }
      return { status: 404, ok: false, json: {} };
    },
  };
  return gw;
}

const ids = (result) => result.data.enrollments.map((row) => row._id);

test('get_workflow_logs walks the enrollment roster to completion when allEnrollments is set', async () => {
  const rows = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }, { _id: 'd' }, { _id: 'e' }];
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 2, allEnrollments: true },
    deps(rosterGw(rows)),
  );

  assert.equal(result.ok, true);
  assert.deepEqual(ids(result), ['a', 'b', 'c', 'd', 'e']);
  assert.equal(result.data.enrollmentsComplete, true);
});

test('get_workflow_logs de-duplicates the row every next page echoes back', async () => {
  const rows = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }, { _id: 'd' }, { _id: 'e' }];
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 2, allEnrollments: true },
    deps(rosterGw(rows)),
  );

  const seen = ids(result);
  assert.equal(new Set(seen).size, seen.length, 'the echoed cursor row must not be counted twice');
});

test('get_workflow_logs still advances at limit=1, where every page is pure echo', async () => {
  // The reported defect. limit=1 means a next page carries limit-1 = ZERO new rows, so the
  // cursor recomputes to the same _id forever and the old walk returned maxEnrollmentPages
  // copies of one record. Measured live against both an opportunity-sourced workflow
  // (fd0f444f) and a contact-sourced one (0c13ae43) — it is the page size, not the source.
  const rows = [{ _id: 'a' }, { _id: 'b' }, { _id: 'c' }];
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 1, allEnrollments: true },
    deps(rosterGw(rows)),
  );

  assert.deepEqual(ids(result), ['a', 'b', 'c'], 'a 3-row roster must read as 3 rows, not 1 repeated');
  assert.equal(result.data.enrollmentsComplete, true);
});

test('get_workflow_logs stops on a page that contributes no new ids instead of walking to the cap', async () => {
  const rows = [{ _id: 'a' }, { _id: 'b' }];
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 2, allEnrollments: true, maxEnrollmentPages: 50 },
    deps(rosterGw(rows, { stuck: true })),
  );

  assert.deepEqual(ids(result), ['a', 'b'], 'a stuck server must not inflate the roster');
  assert.equal(result.data.enrollmentsComplete, false, 'a walk that could not advance is not complete');
  assert.ok(result.data.enrollmentPages < 50, 'the page cap must not be the thing that stops it');
});

test('get_workflow_logs retains id-less roster rows rather than collapsing them', async () => {
  // Two genuinely distinct rows with no _id are indistinguishable by content; keying the
  // dedupe on content would silently undercount them (ENROLLMENT_ROW_ID_MISSING).
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { statuses: [{ contactId: undefined }, { contactId: undefined }], count: 2 },
  });
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 20 },
    deps(gw),
  );

  assert.equal(result.data.enrollments.length, 2, 'id-less rows must both survive');
});

test('get_workflow_logs reads a roster keyed `statuses`, which is what the live endpoint returns', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { statuses: [{ _id: 'a' }], count: 1 },
  });
  const result = await tool('get_workflow_logs').handler({ locationId: 'L', workflowId: 'w1' }, deps(gw));

  assert.deepEqual(ids(result), ['a']);
});

test('get_workflow_logs flags an incomplete roster when the account is rate limited', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { rows: [{ _id: 'a' }, { _id: 'b' }], isLocationRateLimited: true },
  });
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', limit: 2, allEnrollments: true },
    deps(gw),
  );

  assert.equal(result.data.enrollmentsComplete, false);
  assert.equal(result.data.rateLimited, true);
});

test('get_workflow_logs attaches opt-in enrollment totals without failing on a stats miss', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { rows: [] },
    'enroll-stats-cache': [{ workflowId: 'w1', total: 42, finished: 7 }],
  });
  const result = await tool('get_workflow_logs').handler(
    { locationId: 'L', workflowId: 'w1', enrollmentTotals: true },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.enrollmentStats.total, 42);
  assert.equal(result.data.enrollmentStats.finished, 7);
  assert.equal(result.data.enrollmentStats.source, 'enroll-stats-cache');
  assert.equal(result.data.enrollmentStats.proof, 'live-runtime (2026-07-24)');
});

test('get_workflow_logs stays backward-compatible: no filters, no total, single roster page', async () => {
  const gw = gwStub({
    'logs/v2': { logs: [{ id: 'l1' }] },
    'count-per-step': { counts: [] },
    'workflow-with-filter': { rows: [{ _id: 'a' }] },
  });
  const result = await tool('get_workflow_logs').handler({ locationId: 'L', workflowId: 'w1' }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(gw.calls.length, 3, 'default path must not call stats or extra roster pages');
  assert.equal(result.data.enrollmentsComplete, undefined, 'single-page shape unchanged for existing callers');
});

test('get_contacts_at_step walks details-by-step to the reported total', async () => {
  const gw = {
    calls: [], loc: 'L', uid: 'u',
    call: async (method, path) => {
      gw.calls.push({ method, path });
      // The drip-schedule read: an EMPTY answer, which is what a non-drip step gives.
      if (path.includes('/drip-schedule/')) return { status: 200, ok: true, json: { hasQueuedContacts: false, contactsInDrip: 0, nextBatch: null, completionETA: null, configVersions: [] } };
      const skip = Number(new URL(`http://x${path}`).searchParams.get('skip'));
      const rows = skip === 0
        ? [{ _id: 's1', contactId: 'c1' }, { _id: 's2', contactId: 'c2' }]
        : [{ _id: 's3', contactId: 'c3' }];
      return { status: 200, ok: true, json: { totalCount: 3, rows } };
    },
  };
  const result = await tool('get_contacts_at_step').handler(
    { locationId: 'L', workflowId: 'w1', stepId: 'step9', limit: 2 },
    deps(gw),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.total, 3);
  assert.equal(result.data.contacts.length, 3);
  assert.equal(result.data.complete, true);
  assert.ok(gw.calls.filter((c) => !c.path.includes('/drip-schedule/')).every((c) => c.path.includes('currentStepId=step9')));
  assert.equal('drip' in result.data, false, 'an EMPTY drip answer is identical for an idle drip, a wait step and a ghost id — so it is not reported');
  assert.equal(gw.calls.filter((c) => c.path.includes('/drip-schedule/')).length, 1, 'and the queue listing is not even fetched');
});

test('get_contacts_at_step adds GHL\'s drip queue when — and only when — something is queued', async () => {
  const gw = { calls: [], loc: 'L', uid: 'u', call: async (method, path) => {
    gw.calls.push({ method, path });
    if (path.endsWith('/stats')) return { status: 200, ok: true, json: { hasQueuedContacts: true, contactsInDrip: 3, nextBatch: { contactCount: 1, scheduledAt: '2026-09-18T19:52:35.294Z' }, completionETA: '2026-09-18T19:54:35.294Z', configVersions: [{}] } };
    if (path.endsWith('/contacts')) return { status: 200, ok: true, json: { total: 3, schedules: [{ contactId: 'c1', contactName: 'A', batchTime: '2026-09-18T19:52:35.294Z', status: 'next_up', dripConfig: {} }] } };
    return { status: 200, ok: true, json: { totalCount: 0, rows: [] } };
  } };
  const result = await tool('get_contacts_at_step').handler({ locationId: 'L', workflowId: 'w1', stepId: 'dripStep' }, deps(gw));
  assert.equal(result.data.drip.contactsInDrip, 3); assert.equal(result.data.drip.completionETA, '2026-09-18T19:54:35.294Z');
  assert.deepEqual(result.data.drip.queued, [{ contactId: 'c1', contactName: 'A', batchTime: '2026-09-18T19:52:35.294Z', status: 'next_up' }]);
  assert.ok(gw.calls.some((c) => c.path === '/workflow/L/drip-schedule/w1/step/dripStep/stats'));
});

test('a failing drip read never fails the roster', async () => {
  const gw = { calls: [], loc: 'L', uid: 'u', call: async (method, path) => {
    if (path.includes('/drip-schedule/')) throw new Error('down');
    return { status: 200, ok: true, json: { totalCount: 1, rows: [{ _id: 's1', contactId: 'c1' }] } };
  } };
  const result = await tool('get_contacts_at_step').handler({ locationId: 'L', workflowId: 'w1', stepId: 's' }, deps(gw));
  assert.equal(result.ok, true); assert.equal(result.data.total, 1); assert.equal('drip' in result.data, false);
});

test('get_contacts_at_step surfaces an upstream failure as the error contract', async () => {
  const gw = gwStub({ 'details-by-step': { status: 500, ok: false, json: { message: 'nope' } } });
  const result = await tool('get_contacts_at_step').handler(
    { locationId: 'L', workflowId: 'w1', stepId: 's1' },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'HTTP_500');
});

test('list_account_entities reuses the canonical best-effort entity sweep', async () => {
  const gw = gwStub({
    '/opportunities/pipelines': { pipelines: [{ id: 'p1', name: 'Pipeline', stages: [] }] },
    '/calendars/': { calendars: [{ id: 'c1', name: 'Calendar' }] },
    '/users/': { users: [{ id: 'u1', firstName: 'Ada' }] },
    '/forms/': { forms: [{ id: 'f1', name: 'Form' }] },
    '/customFields/search': { customFields: [{ id: 'cf1', name: 'Field' }] },
    '/voice-ai/agents': { status: 404, ok: false, json: {} },
    // NOW A REAL SHAPE (GROM AU, 2026-07-27). This stub used to key `/ai-employees/agents`
    // with `{agents:[…]}` and carried a note saying no capture backed it — correctly, because
    // that route does not exist: GHL answers `404 "Cannot GET"`. The sweep annotated it
    // "best-effort (may 404)", so a permanent blind spot read as an occasional one and
    // `list_account_entities` reported zero Conversation AI agents on accounts that had them.
    // The live discovery route answers `{employees, totalCount, count}`.
    '/ai-employees/employees/search': { employees: [{ id: 'a1', name: 'Agent' }], totalCount: 1, count: 1 },
  });
  const result = await tool('list_account_entities').handler({ locationId: 'L' }, deps(gw));

  assert.equal(result.ok, true);
  assert.equal(result.data.pipelines.length, 1);
  assert.equal(result.data.calendars.length, 1);
  assert.equal(result.data.users.length, 1);
  assert.equal(result.data.forms.length, 1);
  assert.equal(result.data.customFields.length, 1);
  assert.deepEqual(result.data.agents, [{ id: 'a1', name: 'Agent' }]);
  // 7 -> 12 (2026-08-22): + workflows list, custom values, trigger links, offers, membership products
  // 21 -> 23 (2026-08-29): the sweep is a REGISTRY now (engine/entities.mjs), and Phase 5 added
  // opportunity lost reasons and call dispositions as rows. 21 registry rows + 2 agent endpoints.
  // 23 -> 25 (2026-09-19): + events and eventTickets (one options endpoint, two rows).
  // 25 -> 26 (2026-11-30): + businesses (W9 P2 plat-gaps).
  // 26 -> 25 (bl-1572): the two events rows are one request.
  assert.equal(gw.calls.length, 25);
});

test('list_account_entities treats malformed successful payloads as empty best-effort arrays', async () => {
  const gw = gwStub({
    '/opportunities/pipelines': { pipelines: { message: 'not an array' } },
    '/calendars/': { calendars: null },
    '/users/': { message: 'successful object without users' },
    '/forms/': { forms: 'not an array' },
    '/customFields/search': { message: 'successful object without customFields' },
    '/voice-ai/agents': { data: { message: 'not an array' } },
    '/ai-employees/employees/search': { employees: null },
  });
  const result = await tool('list_account_entities').handler({ locationId: 'L' }, deps(gw));

  // Compared as a SET: the registry decides the order, so a literal object would pin something
  // this test does not mean to assert.
  assert.equal(result.ok, true);
  // w6d-9 (3): `unreadable` is the failed-reads list, a deliberate additive key. A malformed SUCCESSFUL payload is not a failed read: none of
  // the stubbed-malformed legs may be listed. (The one unstubbed path answers 404 in this stub, so it IS a failed read and is listed.)
  const listed = result.data.unreadable.map((u) => u.key);
  for (const k of ['pipelines', 'calendars', 'users', 'forms', 'customFields', 'agents']) {
    assert.ok(!listed.includes(k), `${k} answered a successful malformed payload and must not be listed as a failed read`);
  }
  assert.deepEqual(Object.keys(result.data).filter((k) => k !== 'unreadable').sort(), [
    'agents', 'businesses', 'calendars', 'callDispositions', 'coupons', 'customFields', 'customValues',
    'documentTemplates', 'emailTemplates', 'eventTickets', 'events', 'fbPages', 'forms', 'funnels', 'lostReasons',
    'membershipProducts', 'objects', 'offers', 'phoneNumbers', 'pipelines', 'products',
    'smsTemplates', 'triggerLinks', 'users', 'workflows',
  ].sort());
  assert.ok(Object.entries(result.data).filter(([k]) => k !== 'unreadable').every(([, v]) => Array.isArray(v) && v.length === 0),
    'every malformed successful payload degrades to an empty array');
});

// list_workflows became the reconciled roster walk on 2026-09-16, and the protection against
// a hostile location id got STRONGER rather than merely moving. The old one-page tool
// interpolated `encodeURIComponent(locationId)` into a template and sent the call. The
// completeness rail refuses the binding outright: a path variable that is not a single safe
// decoded segment is INVALID_PATH_BINDING before any request is issued. Encoding-and-sending
// and refusing are both safe against path injection, but only one of them declines to address
// an account that cannot exist — real GHL location ids are alphanumeric.
test('list_workflows REFUSES a hostile location id before issuing any call', async () => {
  const gw = gwStub({ '/workflow/': { workflows: [], total: 0 } });
  gw.rail = 'jwt';
  const result = await tool('list_workflows').handler({ locationId: 'L /?&=#' }, deps(gw));

  assert.equal(result.ok, false, 'a location id spanning path segments must not be addressed');
  assert.equal(result.code, 'INVALID_PATH_BINDING');
  assert.equal(gw.calls.length, 0, 'a rejected binding makes ZERO network calls');
  // The refusal may not echo the hostile value back to the caller.
  assert.doesNotMatch(JSON.stringify(result), /L \/\?&=#/);
});

// The ordinary path still has to work, or the test above proves only that everything fails.
// The completeness rail calls `callWithMeta`, not `call`, and reads a `rail` tag at
// construction — so this needs its own stub rather than the plain gwStub above.
test('list_workflows walks and reconciles an ordinary location id', async () => {
  const calls = [];
  const rail = {
    rail: 'jwt',
    async callWithMeta(method, target) {
      calls.push({ method, path: String(target) });
      return {
        status: 200, ok: true, retryAfterMs: null, capturedAt: '2026-09-16T00:00:00.000Z',
        json: { workflows: [], total: 0 },
      };
    },
  };
  const result = await tool('list_workflows').handler(
    { locationId: 'LOC123' }, { state: { tokenFile: '/x' }, makeGw: () => rail },
  );

  assert.equal(result.ok, true, `walk failed: ${result.code ?? ''} ${result.detail ?? ''}`);
  assert.ok(calls.length > 0, 'the walk must have issued at least one page read');
  assert.match(calls[0].path, /^\/workflow\/LOC123\/list\?/);
  // Zero rows reconciled against a reported zero is a COMPLETE answer, not an empty failure.
  assert.equal(result.data.complete, true);
});

test('raw_request refuses non-GET without making a gateway call', async () => {
  const gw = gwStub();
  const result = await tool('raw_request').handler(
    { locationId: 'L', method: 'POST', path: '/x', body: { name: 'x' } },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'CONFIRM_REQUIRED');
  assert.equal(gw.calls.length, 0);
});

test('raw_request passes a GET through', async () => {
  const gw = gwStub({ '/ping': { pong: true } });
  const result = await tool('raw_request').handler(
    { locationId: 'L', method: 'GET', path: '/ping' },
    deps(gw),
  );

  assert.deepEqual(result, { ok: true, data: { status: 200, json: { pong: true } } });
});

test('raw_request scrubs JWT-looking values returned by an upstream endpoint', async () => {
  const secret = 'eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz.signature';
  const result = await tool('raw_request').handler(
    { locationId: 'L', method: 'GET', path: '/debug' },
    deps(gwStub({ '/debug': { authorization: `Bearer ${secret}` } })),
  );

  assert.equal(result.ok, true);
  assert.equal(result.data.json.authorization, '<redacted>');
  assert.doesNotMatch(JSON.stringify(result), /eyJ/);
});

test('raw_request rejects JWT-looking paths without echoing the value', async () => {
  const secret = 'eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz.signature';
  const result = await tool('raw_request').handler(
    { locationId: 'L', method: 'GET', path: `/debug?token=${secret}` },
    deps(gwStub()),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VALIDATION_FAILED');
  assert.doesNotMatch(JSON.stringify(result), /eyJ/);
});

test('typed tools reject JWT-looking values in any argument without making a call', async () => {
  const secret = 'eyJhbGciOiJIUzI1NiJ9.abcdefghijklmnopqrstuvwxyz.signature';
  const gw = gwStub();
  const result = await tool('get_workflow').handler(
    { locationId: 'L', workflowId: secret },
    deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VALIDATION_FAILED');
  assert.doesNotMatch(JSON.stringify(result), /eyJ/);
  assert.equal(gw.calls.length, 0);
});

test('upstream failure becomes the error contract', async () => {
  const result = await tool('get_workflow').handler(
    { locationId: 'L', workflowId: 'missing' },
    deps(gwStub()),
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, 'HTTP_404');
});

test('every handler returns the stable contract for undefined direct arguments', async () => {
  for (const candidate of TOOLS) {
    let result;
    await assert.doesNotReject(async () => {
      result = await candidate.handler(undefined, undefined);
    }, `${candidate.name} threw`);
    assert.equal(typeof result?.ok, 'boolean', `${candidate.name} did not return the stable contract`);
  }
});

// The merge-tag vocabulary is 442 static tags across 27 namespaces plus the account's own fields,
// and the only way to find one was to already know its name — which is how {{appointment.date}}
// came to be invented and shipped to real customers for three weeks.
test('search_merge_tags ranks the picker inventory by intent, with NO gateway call when no location is given', async () => {
  const tool = TOOLS.find((t) => t.name === 'search_merge_tags');
  const calls = [];
  const gw = { loc: 'LOC', call: async (m, p) => { calls.push(p); return { ok: false, status: 500, json: {} }; } };
  const res = await tool.handler({ intent: 'appointment time' }, { state: {}, makeGw: () => gw });
  assert.equal(res.ok, true);
  assert.deepEqual(calls, [], 'no locationId means no network at all');
  assert.ok(res.data.tags.slice(0, 3).some((t) => t.tag === '{{appointment.only_start_time}}'), JSON.stringify(res.data.tags));
  assert.match(res.data.note, /pass a locationId/);
});

test("search_merge_tags joins this account's custom fields and values when given a location", async () => {
  const tool = TOOLS.find((t) => t.name === 'search_merge_tags');
  const gw = { loc: 'LOC', call: async (m, p) => {
    if (p.includes('/customFields/search')) {
      return { ok: true, status: 200, json: { customFields: [{ id: 'F1', name: 'Treatment Interest', fieldKey: 'contact.treatment_interest', dataType: 'TEXT', model: 'contact' }] } };
    }
    if (p.includes('/customValues')) return { ok: true, status: 200, json: { customValues: [] } };
    return { ok: false, status: 404, json: {} };
  } };
  const res = await tool.handler({ intent: 'treatment', locationId: 'LOC' }, { state: {}, makeGw: () => gw });
  const hit = res.data.tags.find((t) => t.tag === '{{contact.treatment_interest}}');
  assert.ok(hit, JSON.stringify(res.data.tags));
  assert.equal(hit.source, 'custom-field');
  assert.match(res.data.note, /custom fields and values/);
});

test('search_merge_tags filters by namespace', async () => {
  const tool = TOOLS.find((t) => t.name === 'search_merge_tags');
  const res = await tool.handler({ intent: 'name', namespace: 'user' }, { state: {}, makeGw: () => ({ call: async () => ({ ok: false }) }) });
  assert.ok(res.data.tags.length);
  assert.deepEqual(res.data.tags.filter((t) => !t.tag.startsWith('{{user.')), []);
});

test('get_workflow_digest is a compact read and says whether the triggers were actually read', async () => {
  const tool = TOOLS.find((t) => t.name === 'get_workflow_digest');
  const templates = [
    { id: 's1', type: 'add_contact_tag', name: 'Tag', next: 's2', parentKey: null, order: 0, attributes: { tags: ['lead'] } },
    { id: 's2', type: 'sms', name: 'Text', next: null, parentKey: 's1', order: 1, attributes: { body: 'Hi {{contact.first_name}}' } },
  ];
  const gw = { loc: 'LOC', call: async (m, p) => {
    if (p.includes('/trigger')) return { ok: true, status: 200, json: { triggers: [{ id: 'tr1', type: 'contact_tag', name: 'T', active: true, conditions: [] }] } };
    return { ok: true, status: 200, json: { id: 'WID', name: 'W', status: 'draft', version: 7, workflowData: { templates } } };
  } };
  const res = await tool.handler({ locationId: 'LOC', workflowId: 'WID' }, { state: {}, makeGw: () => gw });
  assert.equal(res.ok, true, JSON.stringify(res).slice(0, 200));
  assert.equal(res.data.version, 7);
  assert.equal(res.data.stepCount, 2);
  assert.equal(res.data.triggersRead, true);
  assert.deepEqual(res.data.steps[1].mergeTags, ['{{contact.first_name}}']);
  assert.ok(res.data.fingerprint && res.data.fingerprint.length === 16);
});

test('a failed trigger read is reported as UNKNOWN, never as an empty trigger set', async () => {
  const tool = TOOLS.find((t) => t.name === 'get_workflow_digest');
  const gw = { loc: 'LOC', call: async (m, p) => {
    if (p.includes('/trigger')) return { ok: false, status: 503, json: {} };
    return { ok: true, status: 200, json: { id: 'WID', name: 'W', status: 'draft', version: 1, workflowData: { templates: [] } } };
  } };
  const res = await tool.handler({ locationId: 'LOC', workflowId: 'WID' }, { state: {}, makeGw: () => gw });
  assert.equal(res.data.triggersRead, false);
  assert.match(res.data.note, /EMPTY rather than known-empty/);
});

// An argument that is ACCEPTED AND IGNORED is the silent-success class this server exists to
// refuse. `get_workflow_digest`'s `include` recognises exactly one value and only ever ADDS —
// but it used to take any string, so `include:["triggers"]` returned the FULL document while
// reading like a filter that had been applied. A peer session abandoned a 59-workflow sweep over
// the payload size that request was supposed to have reduced. Reported 2026-09-16.
test('get_workflow_digest REFUSES an unrecognised include, before spending a network call', async () => {
  let calls = 0;
  const gw = { call: async () => { calls += 1; return { ok: true, status: 200, json: {} }; } };
  const result = await tool('get_workflow_digest').handler(
    { locationId: 'LOC123', workflowId: 'WF123', include: ['triggers'] }, deps(gw),
  );

  assert.equal(result.ok, false);
  assert.equal(result.code, 'VALIDATION_FAILED');
  assert.equal(calls, 0, 'a request that was never legal must not spend a credential read');
  // SC2: the rejected value is never echoed back.
  assert.doesNotMatch(JSON.stringify(result), /triggers/);
});

// The positive control. Without it the test above proves only that everything fails.
test('get_workflow_digest accepts include:["raw"] and proceeds to the read', async () => {
  let calls = 0;
  const gw = { call: async () => { calls += 1; return { ok: false, status: 404, json: { message: 'x' } }; } };
  const result = await tool('get_workflow_digest').handler(
    { locationId: 'LOC123', workflowId: 'WF123', include: ['raw'] }, deps(gw),
  );

  assert.ok(calls > 0, 'a legal include must reach the gateway');
  assert.notEqual(result.code, 'VALIDATION_FAILED');
});

// console bl-152. `reach` is a function of (route, CREDENTIAL CLASS) and this catalogue records
// one value. Six overlay rows said `refused` — measured on a LOCATION-USER Bearer, as each note
// states — while the live ledger said `proven` on an agency-admin credential. Both measurements
// are correct. Collapsing them to `refused` docked those rows 60 points in search ranking, so the
// catalogue hid routes an agency credential reaches from the tool whose job is finding routes.
// Keeping BOTH is the fix: reachable is reachable, and the refusal survives as the scoping fact.
test('a route one credential class reaches is not filed as refused, and says who was refused', async () => {
  const { readFileSync } = await import('node:fs');
  const catalogue = JSON.parse(
    readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8'),
  ).endpoints;

  const split = catalogue.filter((e) => e.refusedFor);
  assert.ok(split.length > 0, 'the credential-split rows must survive regeneration');
  for (const row of split) {
    assert.equal(row.reach, 'proven',
      `${row.method} ${row.path}: a route a credential provably reaches may not read as refused`);
    assert.ok(Array.isArray(row.refusedFor) && row.refusedFor.length > 0,
      `${row.method} ${row.path}: the refusal must survive as data, not be dropped`);
    // Never the placeholder: the class is taken from the overlay note that states it, and a row
    // that reached this state without one is a marker with nothing behind it.
    assert.ok(!row.refusedFor.includes('unrecorded-credential-class'),
      `${row.method} ${row.path}: refusedFor must name a real credential class`);
  }
});

// The positive control. Without it the test above passes just as well on a catalogue that marked
// EVERYTHING proven — which is the lie in the opposite direction.
test('a route no credential has reached is still refused, and still demoted', async () => {
  const { readFileSync } = await import('node:fs');
  const catalogue = JSON.parse(
    readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8'),
  ).endpoints;

  const refused = catalogue.filter((e) => e.reach === 'refused');
  assert.ok(refused.length > 0, 'flipping every refusal to proven would be the opposite error');
  assert.ok(refused.some((e) => e.path.includes('/flowguard/')),
    'FlowGuard is gated on its own permission and no credential class here reaches it');
  for (const row of refused) {
    assert.ok(!row.refusedFor, `${row.path}: refused + refusedFor is contradictory`);
  }
});
