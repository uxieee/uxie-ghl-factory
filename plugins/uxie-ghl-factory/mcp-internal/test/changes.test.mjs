// Every tool that CHANGES something, through its real code: 503 or no answer to the write, and a read decides.
// saved → ok, once; not saved → VERIFY_FAILED; the reads after it say nothing → VERIFY_UNCLEAR with the read to do.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { route } from '../core/honest-writes.mjs';

const LOC = 'L'.repeat(20);
const ID = (letter) => letter.repeat(20);
const A = ID('a'); const B = ID('b');
const quick = { rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, sleep: async () => {} };
const byName = new Map(TOOLS.map((t) => [t.name, t]));
const merge = (key) => (s, body) => { Object.assign(key ? s[key] : s, body); };
const site = { data: [{ _id: ID('s'), name: 'Site' }], count: 1 };
const post = (more = {}) => ({ post: { _id: A, title: 'TEST-A', status: 'DRAFT', locationId: LOC, blogId: ID('s'), rawHTML: '<p>Old</p>', urlSlug: 'test-a', archived: false, publishedAt: null, externalFonts: [], isAutoSave: false, ...more } });
const readPost = (path, s) => (/blog\/list/.test(path) ? site : { blogPost: s.post });
const listOf = (key, nameKey = 'name') => ({ state: { rows: [{ _id: A, id: A, [nameKey]: 'TEST-A', label: 'TEST-A', key: 'test_a', value: '#111111', family: 'Test', fallback: 'serif', target: 'https://example.com/old', action: 'url', domain: 'www.example.com', path: '/test-a', locationId: LOC }, { _id: B, id: B, [nameKey]: 'TEST-B', label: 'TEST-B' }] },
  get: (_, s) => (key ? { [key]: s.rows, count: s.rows.length, total: s.rows.length } : s.rows), apply: (s, body) => { Object.assign(s.rows[0], body); } });
const one = (state, wrap = (s) => s) => ({ state, get: (_, s) => wrap(s), apply: merge() });

/**
 * tool, args; write: the change; state: what HighLevel stores; get(path, state): the reads; apply(state, body, path): the write lands.
 * adds: it adds something, so a second send can make a second one.
 */
const CHANGES = [
  { tool: 'update_calendar', args: { calendarId: A, patch: { slug: 'new' } }, write: 'PUT /calendars/{id}', ...one({ calendar: { id: A, locationId: LOC, name: 'A', slug: 'old', calendarType: 'round_robin', teamMembers: [] } }), apply: (s, b) => Object.assign(s.calendar, b) },
  { tool: 'update_event', args: { eventId: A, patch: { locationType: 'online' } }, write: 'PUT /events-management/event/{id}', ...one({ _id: A, locationId: LOC, type: 'rsvp', location: { type: 'in-person' }, status: 'draft', name: 'A' }) },
  { tool: 'set_calendar_feature_flags', args: { flags: { isRoomEnabled: true } }, write: 'POST /calendars/location-settings/{loc}/feature-flags', ...one({ locationId: LOC, featureFlags: { isServiceMenuEnabled: false, isRoomEnabled: false, isEquipmentEnabled: false } }), apply: (s, b) => Object.assign(s.featureFlags, b.featureFlags ?? b) },
  { tool: 'update_schedule', args: { scheduleId: A, patch: { name: 'New' } }, write: 'PUT /calendars/schedules/{id}', ...one({ schedule: { id: A, _id: A, locationId: LOC, name: 'Old', timezone: 'UTC', rules: [], calendarIds: [] } }), apply: (s, b) => Object.assign(s.schedule, b) },
  { tool: 'set_calendar_view_preferences', args: { userId: ID('u'), patch: { activeView: 'list' } }, write: 'POST /calendars/user-settings/features', ...one({ locationId: LOC, userId: ID('u'), calendarFilters: { meetings: { activeView: 'calendar' } } }) },
  { tool: 'set_location_calendar_language', args: { language: 'de' }, write: 'PUT /locations/{loc}', ...one({ location: { id: LOC, companyId: ID('g'), calendarSettings: { appStartDayOfWeek: '0', startDayOfWeek: '0', language: 'en', use_24hFormat: false } } }), apply: (s, b) => Object.assign(s.location.calendarSettings, b.calendarSettings ?? b, { language: (b.calendarSettings ?? b).language }) },
  { tool: 'update_service_price', args: { serviceId: A, variantIndex: 0, amount: 20 }, write: 'PUT /calendars/services/{id}', ...one({ service: { _id: A, id: A, locationId: LOC, name: 'A', variants: [{ variantId: 'V', payment: { amount: 10 } }] } }), apply: (s, b) => Object.assign(s.service, b) },
  { tool: 'set_coupon_price_scope', args: { couponId: A, priceIds: [B] }, write: 'PUT /payments/coupon', ...listOf('data'), state: { rows: [{ _id: A, altId: LOC, altType: 'location', name: 'TEST-A', code: 'TEST', discountType: 'amount', discountValue: 5, limitPerCustomer: 1, usageLimit: 3, applyToFuturePayments: false, startDate: 'x', endDate: 'y', status: 'scheduled', productIds: [], priceIds: [ID('p')] }] }, apply: (s, b) => Object.assign(s.rows[0], b, { _id: A }) },
  { tool: 'update_location', args: { facebookUrl: 'https://example.com/new' }, write: 'PUT /locations/{loc}', ...one({ location: { id: LOC, facebookUrl: 'https://example.com/old', social: { facebookUrl: 'https://example.com/old' } } }), apply: (s, b) => { Object.assign(s.location, b, { social: { facebookUrl: b.facebookUrl } }); } },
  { tool: 'update_custom_color', args: { colorId: A, expectedName: 'TEST-A', value: '#222222' }, write: 'PUT /brand-boards/custom-colors/{loc}/{id}', ...listOf('customColors') },
  { tool: 'set_custom_font_fallback', args: { fontId: A, expectedName: 'TEST-A', fallback: 'sans-serif' }, write: 'PATCH /brand-boards/custom-fonts/{loc}/{id}', ...listOf('customFonts') },
  { tool: 'import_custom_colors', args: { colors: [{ name: 'New', value: '#333333' }] }, write: 'POST /brand-boards/custom-colors/import', ...listOf('customColors'), apply: (s, b) => { s.rows.push({ _id: ID('n'), ...b.colors[0] }); }, adds: true },
  { tool: 'update_pickup_location', args: { pickupId: A, expectedName: 'TEST-A', name: 'New' }, write: 'POST /store/pickup-store', ...listOf('data') },
  { tool: 'update_pickup_location', title: 'update_pickup_location, the switch alone', args: { pickupId: A, expectedName: 'TEST-A', isActive: true }, write: 'PATCH /store/pickup-store/update-active', ...((l) => { l.state.rows[0].isActive = false; return l; })(listOf('data')) },
  { tool: 'update_shipping_profile', args: { profileId: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /store/shipping-profile/{id}', ...listOf('data') },
  { tool: 'edit_redirects', args: { op: 'update', redirectId: A, path: '/test-a', target: 'https://example.com/new' }, write: 'PATCH /funnels/lookup/redirect/{id}', ...listOf('data') },
  { tool: 'upsert_blog_taxonomy', args: { kind: 'category', id: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /blogs/categories/{id}', ...listOf('categories', 'label') },
  { tool: 'upsert_blog_taxonomy', args: { kind: 'author', id: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /blogs/authors/{id}', ...listOf('authors') },
  { tool: 'update_blog_post', args: { postId: A, expectedName: 'TEST-A', title: 'New' }, write: 'PUT /blogs/posts/{id}', state: post(), get: readPost, apply: merge('post') },
  { tool: 'publish_blog_post', args: { postId: A, expectedName: 'TEST-A', action: 'publish' }, write: 'PUT /blogs/posts/{id}', state: post(), get: readPost, apply: merge('post') },
  { tool: 'archive_blog_post', args: { postId: A, expectedName: 'TEST-A' }, write: 'POST /blogs/posts/archive', state: post(), get: readPost, apply: (s) => { s.post.archived = true; } },
  { tool: 'manage_tag', args: { action: 'update', id: A, expectedName: 'test-a', name: 'new' }, write: 'PUT /locations/{loc}/tags/{id}', ...listOf('tags'), state: { rows: [{ id: A, name: 'test-a' }, { id: B, name: 'test-b' }] } },
  { tool: 'manage_custom_field', args: { action: 'update', id: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /locations/{loc}/customFields/{id}', ...listOf('customFields'),
    get: (path, s) => (path.endsWith(`/${A}`) ? { customField: s.rows[0] } : { customFields: s.rows }) },
  { tool: 'manage_custom_value', args: { action: 'update', id: A, expectedName: 'TEST-A', name: 'New', value: 'v2' }, write: 'PUT /locations/{loc}/customValues/{id}', ...listOf('customValues') },
  { tool: 'manage_snippets', args: { action: 'update', id: A, expectedName: 'TEST-A', body: 'new' }, write: 'PUT /snippets/{loc}/{id}', ...listOf(null), state: { rows: [{ _id: A, name: 'TEST-A', isFolder: false, template: { body: 'old', attachments: [] }, useForLiveChat: false, urlAttachments: [] }] } },
  { tool: 'manage_snippets', args: { action: 'move', id: A, expectedName: 'TEST-A', folderId: ID('f') }, write: 'POST /snippets/{loc}/bulk/move', ...listOf(null),
    state: { rows: [{ _id: A, name: 'TEST-A', isFolder: false, parentId: '' }, { _id: B, name: 'TEST-B', isFolder: false, parentId: '' }, { _id: ID('f'), name: 'Folder', isFolder: true }] }, apply: (s, b) => { s.rows.find((r) => r._id === b.snippetIds[0]).parentId = b.parentId; } },
  { tool: 'manage_inbox_items', args: { action: 'update_view', id: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /conversations/filters/custom-views/{id}', ...listOf(null), state: { rows: [{ _id: A, name: 'TEST-A', filters: [], sortBy: 'last_message_date', sortDirection: 'desc' }] } },
  { tool: 'manage_inbox_items', args: { action: 'save_draft', contactId: ID('c'), body: 'new text' }, write: 'POST /conversations/messages/drafts', ...listOf(null), state: { rows: [{ _id: B, body: 'other', channel: 'SMS' }] }, apply: (s, b) => { s.rows.push({ _id: A, ...b }); }, adds: true },
  { tool: 'update_form_data', args: { formId: A, name: 'New' }, write: 'POST /forms/{id}', state: { form: { _id: A, name: 'Old', locationId: LOC, formData: { form: { fields: [], style: {} } } } }, get: (_, s) => s, apply: (s, b) => { Object.assign(s.form, b); } },
  { tool: 'manage_snapshot', args: { action: 'rename', snapshotId: A, expectedName: 'TEST-A', newName: 'New' }, write: 'POST /snapshots-appengine/snapshot/{id}/update', ...listOf('snapshots'), get: (path, s) => (/^\/locations\//.test(path) ? { location: { companyId: ID('g') } } : { snapshots: s.rows, totalCount: s.rows.length }) },
  { tool: 'edit_pipeline', args: { pipelineId: A, expectedName: 'TEST-A', name: 'New' }, write: 'PUT /opportunities/pipelines/{id}', ...listOf('pipelines'), state: { rows: [{ id: A, _id: A, name: 'TEST-A', locationId: LOC, showInFunnel: true, showInPieChart: false, stages: [{ id: 'S1', name: 'One', position: 0, showInFunnel: true, showInPieChart: false, stageWinProbability: 10 }] }] } },
  { tool: 'rename_workflow', args: { renames: [{ workflowId: A, name: 'New' }] }, write: 'PUT /workflow/{loc}/rename-workflow/{id}', state: { wf: { _id: A, id: A, name: 'Old', type: 'workflow', status: 'draft', version: 3, workflowData: { templates: [] } } }, get: (path, s) => (/\/list\?/.test(path) ? { rows: [s.wf] } : s.wf), apply: (s, b) => { s.wf.name = b.name ?? b.workflowName ?? b.newName; } },
  { tool: 'set_workflow_error_alerts', args: { isActive: true }, write: 'PUT /workflow/{loc}/error-notification/settings/is-active', ...one({ isActive: false, users: [] }) },
  { tool: 'set_workflow_error_alerts', args: { addUsers: [ID('u')] }, write: 'PUT /workflow/{loc}/error-notification/settings/users', state: { isActive: true, users: [ID('x')] }, get: (path, s) => (/^\/users/.test(path) ? { users: [{ id: ID('u') }, { id: ID('x') }] } : s), apply: (s) => { s.users.push(ID('u')); } },
  { tool: 'create_workflow_folder', args: { folderId: A, name: 'New' }, write: 'PUT /workflow/{loc}/rename-directory/{id}', state: { rows: [{ _id: A, id: A, name: 'Old', type: 'directory', parentId: null }] }, get: (_, s) => ({ rows: s.rows }), apply: (s, b) => { s.rows[0].name = b.name ?? b.newName ?? b.folderName; } },
  { tool: 'set_contact_ai_status', args: { contactId: ID('c'), status: 'inactive' }, write: 'PUT /conversations-ai/employeeConfigs/{id}', state: { row: { _id: A, id: A, contactId: ID('c'), locationId: LOC, status: 'active' } }, get: (_, s) => s.row, apply: (s, b) => { Object.assign(s.row, b.data); } },
  { tool: 'manage_thread_ai', args: { conversationId: ID('v'), action: 'pause' }, write: 'PUT /conversations-ai/employeeConfigs/{id}', state: { row: { _id: A, id: A, contactId: ID('c'), conversationId: ID('v'), locationId: LOC, status: 'active' } }, get: (path, s) => (/^\/conversations\//.test(path) ? { id: ID('v'), contactId: ID('c'), locationId: LOC } : s.row), apply: (s, b) => { Object.assign(s.row, b.data); } },
  { tool: 'update_convai_agent', args: { agentId: A, spec: { name: 'New' } }, write: 'PUT /ai-employees/employees/{id}', state: { agent: { id: A, name: 'Old', employeeName: 'Old', mode: 'off', channels: ['SMS'], goal: 'Test only.', personality: 'Kind.', instructions: 'None.', actions: null, locationId: LOC } }, get: (path, s) => (/outbound/.test(path) ? [] : s.agent), apply: (s, b) => { Object.assign(s.agent, b, b.employeeName ? { name: b.employeeName } : {}); } },
  { tool: 'update_voiceai_agent', args: { agentId: A, spec: { businessName: 'New' } }, write: 'PUT /voice-ai/agents/{id}', ...one({ id: A, agentName: 'Old', businessName: 'Old', locationId: LOC }) },
  { tool: 'update_voiceai_agent', title: 'update_voiceai_agent, the name alone', args: { agentId: A, spec: { agentName: 'New' } }, write: 'PATCH /voice-ai/agents/{id}', ...one({ id: A, agentName: 'Old', locationId: LOC }) },
  { tool: 'set_agent_deployment', args: { agentId: A, channel: 'SMS', enabled: true }, write: 'PATCH /agent-deployment/routing-config/configs/{id}', state: { rows: [{ id: B, _id: B, channel: 'SMS', providerId: 'SMS', agentId: A, enabled: false, allIdentifiers: true, specificIdentifiers: [], includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND', locationId: LOC }] }, get: (_, s) => s.rows, apply: (s, b) => { Object.assign(s.rows[0], b); } },
  { tool: 'edit_quiz_questions', args: { quizId: A, add: [{ title: 'New?', options: [{ statement: 'Yes', isCorrect: true }, { statement: 'No' }] }] }, write: 'POST /membership/locations/{loc}/assessments/quiz/questions', state: { questions: [{ id: 'Q1', quizId: A, title: 'Old?', questionType: 'single', sequenceNumber: 1, explanation: null, originId: null, options: [{ sequence: 1, statement: 'a', isCorrect: true }, { sequence: 2, statement: 'b', isCorrect: false }] }] }, get: (_, s) => s.questions, apply: (s, b) => { s.questions = (b.questions ?? b).map((q, i) => ({ id: `Q${i + 1}`, ...q })); }, adds: true },
];
const title = (c) => c.title ?? `${c.tool}${c.args.action ? ` ${c.args.action}` : c.args.op ? ` ${c.args.op}` : c.args.kind ? ` ${c.args.kind}` : ''}`;

test('every tool that changes something has a case here', () => {
  const elsewhere = { build_workflow: 'build-workflow', restore_workflow_version: 'restore-create-from-version', set_convai_outbound: 'convai-outbound-tool', publish_studio_site: 'ai-studio', unpublish_studio_site: 'stop-tools' };
  const changes = Object.entries(WRITE_RULES).filter(([, r]) => r.writes?.some((w) => !w.makes && !w.watched && !w.on.test(`DELETE ${'x'}`) && !String(w.on).startsWith('/^DELETE'))).map(([n]) => n);
  assert.ok(changes.length > 25);
  assert.deepEqual(changes.filter((n) => !(n in elsewhere) && !CHANGES.some((c) => c.tool === n)), []);
});

/** mode: '503' or 'lost' (stored all the same), 'unsaved' (503), 'blank' (503, stored, and the reads after it hold nothing). */
async function change(c, mode) {
  const state = structuredClone(c.state); let writes = 0; let sent = null;
  const call = async (method, path, body) => {
    if (route(c.write).test(`${method} ${path}`)) {
      writes += 1; sent = body;
      if (mode !== 'unsaved') c.apply(state, structuredClone(body), path);
      if (mode === 'lost') throw new Error('fetch failed');
      return { ok: false, status: 503, json: { message: 'upstream' } };
    }
    if (writes && mode === 'blank') return { ok: true, status: 200, json: {} };
    return { ok: true, status: 200, json: structuredClone(c.get(path, state)) };
  };
  const gw = { call, loc: LOC, uid: ID('u'), companyId: ID('g'), readBackUntil: async (fn) => { const hit = await fn(1); return { hit, attempts: 1, last: hit }; } };
  const r = await byName.get(c.tool).handler({ locationId: LOC, ...c.args, confirm: true }, { ...quick, state: { allowedLocations: new Set([LOC]) }, makeGw: () => gw });
  return { r, writes, sent };
}

for (const c of CHANGES) {
  test(`${title(c)}: 503 or no answer, but it is saved → ok, sent once`, async () => {
    for (const mode of ['503', 'lost']) {
      const { r, writes, sent } = await change(c, mode);
      assert.equal(writes, 1, `${mode}: ${JSON.stringify(r).slice(0, 700)}`);
      assert.equal(r.ok, true, `${mode}: ${JSON.stringify(r).slice(0, 700)} sent ${JSON.stringify(sent)?.slice(0, 300)}`); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.writeAnswer, mode === 'lost' ? 'no answer' : 503);
      if (r.data.writeNote) assert.match(r.data.writeNote, mode === 'lost' ? /gave no answer to the write/ : /answered 503 to the write/);
    }
  });
  test(`${title(c)}: 503 and nothing changed → VERIFY_FAILED, sent once`, async () => {
    const { r, writes } = await change(c, 'unsaved');
    assert.equal(writes, 1); assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 700)); assert.equal(r.data.answer, 'not-saved');
    if (c.adds) assert.match(r.remediation, /Directly before you send it again, read once more/); else assert.match(r.remediation, /^You can send the same call again/);
  });
  test(`${title(c)}: 503 and the reads after it hold nothing → VERIFY_UNCLEAR with the read to do`, async () => {
    const { r, writes } = await change(c, 'blank');
    assert.equal(writes, 1); assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 700)); assert.match(r.remediation, /^Read first: \w+ \{.*Do not send the write again before it/); assert.ok(byName.has(r.data.nextRead.tool)); assert.equal(r.data.reads, 3);
  });
}

test('set_contact_ai_status: only half of the change is stored → not "saved"', async () => {
  const c = CHANGES.find((x) => x.tool === 'set_contact_ai_status');
  const half = { ...c, args: { ...c.args, reactivateAfterTimeValue: 2, reactivateAfterTimeUnit: 'hour' }, apply: (s, b) => { const [first] = Object.entries(b.data); s.row[first[0]] = first[1]; } };
  const { r } = await change(half, '503');
  assert.equal(r.ok, false, JSON.stringify(r).slice(0, 500)); assert.equal(r.code, 'VERIFY_UNCLEAR');
  const whole = await change({ ...half, apply: (s, b) => Object.assign(s.row, b.data, { sleepingTill: '2030-01-01T00:00:00Z' }) }, '503');
  assert.equal(whole.r.ok, true, JSON.stringify(whole.r).slice(0, 500));
});

test('update_voiceai_agent: a prompt or a voice that is stored after a 503 → saved; the read shows it under another name or beside other fields', async () => {
  const c = CHANGES.find((x) => x.tool === 'update_voiceai_agent');
  const state = { id: A, agentName: 'Old', agentPrompt: 'Old prompt.', locationId: LOC, agentSettings: { voice: { voiceId: 'voice-old' }, languages: ['en'] } };
  const store = (s, b) => { if (b.agentPrompt) s.agentPrompt = b.agentPrompt; if (b.voiceId) s.agentSettings.voice.voiceId = b.voiceId; };
  for (const spec of [{ agentPrompt: 'New prompt.' }, { voiceId: 'voice-new' }]) {
    const at = { ...c, args: { agentId: A, spec }, state, apply: store };
    for (const mode of ['503', 'lost']) {
      const { r, writes } = await change(at, mode);
      assert.equal(r.ok, true, `${JSON.stringify(spec)} ${mode}: ${JSON.stringify(r).slice(0, 700)}`); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.verification.verified, true); assert.equal(writes, 1);
    }
    const no = await change(at, 'unsaved');
    assert.equal(no.r.code, 'VERIFY_FAILED', `${JSON.stringify(spec)}: ${JSON.stringify(no.r).slice(0, 700)}`); assert.equal(no.writes, 1);
    // Something else moved: the tool's own check does not find the value, so it is not "saved".
    const other = await change({ ...at, apply: (s) => { s.agentName = 'Somebody else'; } }, '503');
    assert.equal(other.r.code, 'VERIFY_UNCLEAR', JSON.stringify(other.r).slice(0, 700));
  }
});

test('set_convai_outbound: whether the agent can start conversations now is always said', () => {
  const also = (armedAfter) => WRITE_RULES.set_convai_outbound.also({ partialProgress: { armedAfter } });
  assert.match(also(true), /IS ARMED/); assert.match(also(null), /NOT KNOWN/); assert.match(also(false), /is not armed/); assert.equal(WRITE_RULES.set_convai_outbound.also({}), '');
});
