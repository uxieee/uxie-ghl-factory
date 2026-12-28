// The check of an AI agent through its tool, and the two refusals that ask the same rules. The rules themselves: engines/ai/agent-check.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';
import { makeAuditCircuit } from '../core/audit-gateway.mjs';
import { KINDS } from '../../engines/ai/agent-check.mjs';

const LOC = 'Loc00000000000000001', CO = 'Company0000000000001', CAL = 'Calendar000000000001', OFF = 'Calendar000000000002', FLOW = 'flow-draft', tool = (name) => TOOLS.find((t) => t.name === name);
const yes = (json) => ({ ok: true, status: 200, json }), no = (status, json = {}) => ({ ok: false, status, json });
/** An account with one chat bot that has a fault of each kind that needs a read, one voice agent and one Managed Agent. */
const account = () => ({
  '/ai-employees/employees/search': yes({ employees: [{ id: 'bot1', name: 'Bot' }], totalCount: 1 }),
  '/ai-employees/employees/bot1': yes({ id: 'bot1', name: 'Bot', locationId: LOC, mode: 'auto-pilot', botType: 'PROMPT_BASED_BOT', goal: 'Answer.', llm: { primary: 'old' }, actions: [{ id: 'act1', type: 'appointmentBooking' }, { id: 'act2', type: 'humanHandOver' }, { id: 'act3', type: 'triggerWorkflow' }] }),
  '/ai-employees/actions/search': yes({ success: true, data: [{ type: 'appointmentBooking', count: 1, actions: [{ id: 'act1', name: 'Book', calendarActionType: 'single', calendarId: OFF }] }, { type: 'humanHandOver', count: 1, actions: [{ id: 'act2', name: 'Human', assignToUserId: 'user-1', finalMessage: 'Now {{custom_values.lead}}', triggerCondition: 'asks' }] }, { type: 'triggerWorkflow', count: 1, actions: [{ id: 'act3', name: 'Flow', workflowIds: [FLOW], triggerCondition: 'sends a picture' }] }] }),
  '/agent-deployment/routing-config/configs': yes([{ id: 'row1', agentId: 'bot1', locationId: LOC, channel: 'Live_Chat', providerId: 'Live_Chat', enabled: true, allIdentifiers: false, specificIdentifiers: ['pen1'], includeTags: ['typo'], includeTagsOperator: 'AND' }]),
  '/agent-deployment/outbound-configs': yes({ configs: [] }), '/agent-deployment/outbound-triggers': yes({ triggers: [] }), '/ai-employees/employees/models': yes({ models: [{ value: 'new', default: true }] }),
  [`/chat-widget/data/${LOC}/pen1`]: no(404, { message: 'Chat widget not found' }), '/calendars/': yes({ calendars: [{ id: CAL, isActive: true }, { id: OFF, isActive: false }] }), [`/workflow/${LOC}/${FLOW}`]: yes({ _id: FLOW, status: 'draft' }), [`/locations/${LOC}/tags`]: yes({ tags: [{ id: 't', name: 'lead' }] }), [`/locations/${LOC}/tags/search`]: yes({ tags: [] }),
  '/voice-ai/agents/simple': yes({ agents: [{ _id: 'voice1', agentName: 'Phone' }], total: 1 }), '/voice-ai/agents/voice1': yes({ _id: 'voice1', agentName: 'Phone', agentStatus: 'ACTIVE', isDeleted: false, locationId: LOC, agentPrompt: 'Answer.', appointmentBookingAction: { name: 'Slot', calendarActionType: 'single', calendarId: OFF }, sendPostCallNotificationTo: { admins: false } }),
  '/agent-studio/agents/agents-with-folders': yes({ items: [{ id: 'man1', name: 'Desk' }], total: 1 }), '/agent-studio/super-agent/agents/man1': yes({ id: 'man1', locationId: LOC, status: 'draft', config: { name: 'Desk', plugins: [{ slug: 'default', allSkills: true, skills: [] }] } }),
});
async function run(args = {}, change = {}) {
  const answers = { ...account(), ...change }, calls = [], rails = {}, call = (rail) => async (method, path) => { const route = path.split('?')[0]; calls.push(`${method} ${path}`); rails[route] = rail; const a = Object.hasOwn(answers, route) ? answers[route] : no(404, { message: 'Cannot GET' }); if (a instanceof Error) throw a; return { retryAfterMs: null, capturedAt: '2026-12-23T00:00:00.000Z', ...structuredClone(typeof a === 'function' ? a(path) : a) }; };
  const deps = { state: { tokenFile: '/x' }, makeGw: (o) => { const rail = o.rail ?? 'jwt'; rails[rail] = true; return { rail, call: call(rail), callWithMeta: call(rail) }; }, auditLimiter: { schedule: (task) => task() }, auditCircuit: makeAuditCircuit() };
  return { r: await tool('get_ai_configuration_bundle').handler({ locationId: LOC, companyId: CO, maxPages: 100, view: 'checks', ...args }, deps), calls, rails };
}
const kinds = (r) => r.data.checks.findings.map((f) => `${f.agent} ${f.sure} ${f.code}`).sort();
const ALL = ['Bot certain CALENDAR_IS_OFF', 'Bot certain MODEL_NOT_OFFERED', 'Bot certain PLACEHOLDER_GOES_OUT', 'Bot certain TAG_NOBODY_HAS', 'Bot certain WIDGET_IS_GONE', 'Bot certain WORKFLOW_DOES_NOT_RUN', 'Desk certain ALL_SKILLS', 'Phone certain CALENDAR_IS_OFF'];

test('view "checks": every fault with its place, one line for each agent, and nothing of the long settings', async () => {
  const { r, calls } = await run(); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(kinds(r), ALL); assert.deepEqual(r.data.checks.notChecked, []); assert.match(r.data.checks.says, /^8 findings in 3 agents: 8 certain, 0 to look at\./);
  assert.deepEqual(r.data.agents, [{ id: 'bot1', name: 'Bot', surface: 'conversation_ai', mode: 'auto-pilot', on: ['Live_Chat'], actions: ['Book', 'Human', 'Flow'] }, { id: 'voice1', name: 'Phone', surface: 'voice_ai', mode: 'ACTIVE' }, { id: 'man1', name: 'Desk', surface: 'agent_studio', mode: 'draft' }]);
  assert.deepEqual(Object.keys(r.data).sort(), ['agents', 'boundLocationId', 'capturedAt', 'checks', 'complete', 'contractVersion']); assert.deepEqual(r.data.checks.checked, Object.keys(KINDS)); assert.ok(calls.every((c) => c.startsWith('GET '))); assert.equal(calls.filter((c) => c.includes('/calendars/')).length, 1, 'the calendars once for two agents'); assert.ok(calls.some((c) => c.includes('/calendars/?') && c.includes('showDrafted=true')));
  assert.match(r.data.checks.findings.find((f) => f.code === 'CALENDAR_IS_OFF').place, /action "Book", calendarId/);
});

test('each read goes to the host where it was seen to answer, and an agent that needs nothing of the backend makes no gateway for it', async () => {
  const { rails } = await run(); for (const route of ['/ai-employees/actions/search', '/ai-employees/employees/models', `/chat-widget/data/${LOC}/pen1`, `/locations/${LOC}/tags/search`]) assert.equal(rails[route], 'ai', route); for (const route of ['/calendars/', `/workflow/${LOC}/${FLOW}`, `/locations/${LOC}/tags`]) assert.equal(rails[route], 'jwt', route);
  assert.equal((await run({ agentId: 'man1' })).rails.jwt, undefined);
});

const CHECK_READS = /\/(?:actions\/search|employees\/models|chat-widget|tags|calendars|workflow)\b/;
test('the full answer of all agents costs no read of the check, and says in one line where the faults are looked for', async () => {
  for (const view of [undefined, 'full']) { const { r, calls, rails } = await run({ view }); assert.equal(r.ok, true); assert.deepEqual(calls.filter((c) => CHECK_READS.test(c)), []); assert.equal(rails.jwt, undefined); assert.deepEqual(Object.keys(r.data.checks), ['says']); assert.match(r.data.checks.says, /^NOT CHECKED: .*view:"checks"/); assert.doesNotMatch(r.data.checks.says, /\n/); assert.equal('actionRecords' in r.data.components.conversation_ai.items[0], false); assert.equal(r.data.contractVersion, '1.3.0');
    for (const key of ['appliedQueries', 'boundLocationId', 'capabilityVersion', 'capturedAt', 'companyId', 'complete', 'components', 'contractVersion', 'locationBinding', 'rateLimit', 'truncated', 'warnings']) assert.ok(key in r.data, key); }
});

test('the full answer of one agent keeps every field, and gets the check and the actions of a chat agent', async () => {
  const { r } = await run({ view: undefined, agentId: 'bot1' }); for (const key of ['appliedQueries', 'boundLocationId', 'capabilityVersion', 'capturedAt', 'companyId', 'complete', 'components', 'contractVersion', 'locationBinding', 'rateLimit', 'truncated', 'warnings', 'checks']) assert.ok(key in r.data, key); assert.equal(r.data.contractVersion, '1.3.0'); assert.deepEqual(kinds(r), ALL.filter((k) => k.startsWith('Bot')));
  const [bot] = r.data.components.conversation_ai.items; for (const key of ['id', 'row', 'tombstone', 'detailRead', 'detail', 'routingRead', 'routing', 'outboundRead', 'outbound', 'outboundArmed']) assert.ok(key in bot, key); assert.deepEqual(bot.actionRecords[0], { id: 'act1', name: 'Book', type: 'appointmentBooking', details: { calendarActionType: 'single', calendarId: OFF } }); const phone = (await run({ view: undefined, agentId: 'voice1' })).r; assert.deepEqual(kinds(phone), ['Phone certain CALENDAR_IS_OFF']); assert.equal('actionRecords' in phone.data.components.voice_ai.items[0], false);
});

test('what could not be read is named with what follows from it, and is no finding', async () => {
  const cases = [['/calendars/', 'CALENDAR_IS_OFF', /the calendars/, 2], [`/workflow/${LOC}/${FLOW}`, 'WORKFLOW_DOES_NOT_RUN', /some workflows/], [`/chat-widget/data/${LOC}/pen1`, 'WIDGET_IS_GONE', /some chat widgets/], [`/locations/${LOC}/tags`, 'TAG_NOBODY_HAS', /the tags/], [`/locations/${LOC}/tags/search`, 'TAG_NOBODY_HAS', /the tags/], ['/ai-employees/employees/models', 'MODEL_NOT_OFFERED', /the models/], ['/ai-employees/actions/search', 'PLACEHOLDER_GOES_OUT', /the actions of chat agent "Bot"/]];
  for (const [route, code, what] of cases) for (const [how, bad] of [['403', no(403, { message: 'no' })], ['500', no(500)], ['lost', new Error('lost')], ['another form', yes({ something: 'else' })], ['nothing', yes(null)], ['a list', yes([])]]) {
    const { r } = await run({}, { [route]: bad }); assert.equal(r.ok, true, `${route} ${how} ${JSON.stringify(r).slice(0, 300)}`); assert.ok(!r.data.checks.findings.some((f) => f.agent === 'Bot' && f.code === code), `${route} ${how}: still a finding`);
    const [note] = r.data.checks.notChecked; assert.match(note?.what ?? '', what, `${route} ${how}`); assert.ok(note.why && note.therefore, how); assert.match(r.data.checks.says, /^NOT CHECKED: /); if (how === '403') assert.match(note.why, /403/);
  }
  for (const [route, what] of [['/ai-employees/employees/search', /the chat agents/], ['/voice-ai/agents/simple', /the voice agents/], ['/agent-studio/agents/agents-with-folders', /the Managed Agents/], ['/ai-employees/employees/bot1', /chat agent "Bot"/], ['/voice-ai/agents/voice1', /voice agent "Phone"/], ['/agent-deployment/routing-config/configs', /the channels of chat agent "Bot"/]]) { const { r } = await run({}, { [route]: no(500) }); assert.equal(r.ok, true); assert.ok(r.data.checks.notChecked.some((x) => what.test(x.what)), `${route}: ${JSON.stringify(r.data.checks.notChecked)}`); assert.match(r.data.checks.says, /^NOT CHECKED: /); }
  const { r } = await run({ companyId: undefined }); assert.match(r.data.checks.notChecked[0].what, /the Managed Agents/); assert.match(r.data.checks.notChecked[0].why, /companyId/);
});

test('"nobody has the tag" needs the whole list and a search that came to its end', async () => {
  const names = (list) => yes({ tags: list.map((name) => ({ name })) }), of = async (change) => { const { r } = await run({}, change); return [r.data.checks.findings.find((f) => f.code === 'TAG_NOBODY_HAS')?.sure, r.data.checks.notChecked.some((x) => x.what === 'the tags')]; };
  assert.deepEqual(await of({}), ['certain', false]); assert.deepEqual(await of({ [`/locations/${LOC}/tags`]: names(['typo']) }), [undefined, false]); assert.deepEqual(await of({ [`/locations/${LOC}/tags/search`]: names(['typo two', 'typo']) }), [undefined, false], 'the search knows it');
  assert.deepEqual(await of({ [`/locations/${LOC}/tags/search`]: names(Array.from({ length: 50 }, (_, i) => `typo ${i}`)) }), [undefined, true], 'there is a second page');
});

test('a calendar, a workflow and a widget: missing, there, and an answer about something else', async () => {
  const of = async (change, code) => { const { r } = await run({}, change); return r.data.checks.findings.filter((f) => f.code === code && f.agent === 'Bot').map((f) => f.says).join(); };
  assert.match(await of({ '/calendars/': yes({ calendars: [{ id: CAL, isActive: true }] }) }, 'CALENDAR_IS_OFF'), /does not exist in this account/); assert.equal(await of({ '/calendars/': yes({ calendars: [{ id: OFF, isActive: true }] }) }, 'CALENDAR_IS_OFF'), ''); assert.equal(await of({ '/calendars/': yes({ calendars: [{ id: OFF }] }) }, 'CALENDAR_IS_OFF'), '', 'the list does not say it');
  const flow = `/workflow/${LOC}/${FLOW}`, pen = `/chat-widget/data/${LOC}/pen1`; assert.match(await of({ [flow]: no(404) }, 'WORKFLOW_DOES_NOT_RUN'), /does not exist/); assert.match(await of({ [flow]: yes({ _id: FLOW, status: 'published', deleted: true }) }, 'WORKFLOW_DOES_NOT_RUN'), /does not exist/); assert.equal(await of({ [flow]: yes({ _id: FLOW, status: 'published' }) }, 'WORKFLOW_DOES_NOT_RUN'), ''); assert.equal(await of({ [flow]: yes({ _id: 'other', status: 'draft' }) }, 'WORKFLOW_DOES_NOT_RUN'), '');
  assert.notEqual(await of({ [pen]: yes({ _id: 'pen1', deleted: true }) }, 'WIDGET_IS_GONE'), ''); assert.equal(await of({ [pen]: yes({ _id: 'pen1', deleted: false }) }, 'WIDGET_IS_GONE'), ''); assert.equal(await of({ [pen]: no(400, { message: 'bad request' }) }, 'WIDGET_IS_GONE'), '');
});

test('agentId: this agent only, and an id that no list holds', async () => {
  const { r, calls } = await run({ agentId: 'voice1' }); assert.deepEqual(kinds(r), ['Phone certain CALENDAR_IS_OFF']); assert.deepEqual(r.data.agents.map((a) => a.id), ['voice1']); assert.ok(!calls.some((c) => /bot1|man1/.test(c)), 'no other agent is read'); assert.deepEqual(r.data.checks.notChecked, []);
  const alone = await run({ agentId: 'bot1', companyId: undefined }); assert.deepEqual(alone.r.data.checks.notChecked, [], 'the other lists do not matter');
  const none = await run({ agentId: 'nobody' }); assert.equal(none.r.ok, false); assert.match(none.r.detail, /no agent of this account has the id nobody\.$/); assert.match(none.r.remediation, /lists each agent/); const half = await run({ agentId: 'nobody', companyId: undefined }); assert.match(half.r.detail, /NOT READ: the Managed Agents/);
  for (const bad of ['', '../x', 'a b', 7, ['bot1']]) assert.equal((await run({ agentId: bad })).r.ok, false, JSON.stringify(bad)); assert.equal(tool('get_ai_configuration_bundle').inputSchema.safeParse({ locationId: LOC, view: 'short' }).success, false);
});

test('odd answers of the account', async () => {
  const of = async (change, args) => { const { r } = await run(args, change); return [r.data.checks.findings.filter((f) => f.agent === 'Bot').map((f) => `${f.sure} ${f.code}`), r.data.checks.notChecked, r]; }, has = (list, code) => list.find((x) => x.endsWith(code)) ?? null, flow = `/workflow/${LOC}/${FLOW}`;
  let [f, n] = await of({ '/calendars/': yes({ calendars: [] }) }); assert.equal(has(f, 'CALENDAR_IS_OFF'), null); assert.match(n[0].why, /empty/); [f] = await of({ '/calendars/': yes({ calendars: [{ id: OFF, isActive: true, deleted: true }] }) }); assert.ok(has(f, 'CALENDAR_IS_OFF'));
  [f, n] = await of({ [flow]: yes({ _id: FLOW, status: 'archived' }) }); assert.equal(has(f, 'WORKFLOW_DOES_NOT_RUN'), null); assert.match(n[0].what, /workflows/); [f] = await of({ [`/locations/${LOC}/tags`]: yes({ tags: [{ name: 'typo' }] }), '/agent-deployment/routing-config/configs': yes([{ id: 'r', agentId: 'bot1', locationId: LOC, channel: 'SMS', enabled: true, allIdentifiers: true, includeTags: ['TYPO'] }]) }); assert.equal(has(f, 'TAG_NOBODY_HAS'), 'likely TAG_NOBODY_HAS', 'only the size of a letter');
  [f, n] = await of({ '/ai-employees/employees/models': yes({ models: [{ value: 'new' }] }) }); assert.equal(has(f, 'MODEL_NOT_OFFERED'), null, 'a list without a default is not the list'); assert.match(n[0].what, /models/); [f] = await of({ '/ai-employees/employees/models': yes({ models: [{ value: 'new', default: true }, { value: 'old', deprecation: { effectiveAt: '2027-01-31T00:00:00Z', replacement: 'new' } }] }) }); assert.equal(has(f, 'MODEL_NOT_OFFERED'), 'likely MODEL_NOT_OFFERED');
  [f, n] = await of({ '/ai-employees/actions/search': yes({ data: [{ id: 'act2', type: 'humanHandOver', name: 'Human', details: { finalMessage: '{{custom_values.x}}' } }] }) }); assert.ok(has(f, 'PLACEHOLDER_GOES_OUT'), 'records that are not in groups'); assert.match(n[0].what, /^2 of the actions of chat agent "Bot"/);
  const bot = account()['/ai-employees/employees/bot1'].json; [, n] = await of({ '/ai-employees/employees/bot1': yes({ ...bot, actions: null }), '/ai-employees/actions/search': no(500) }); assert.match(n[0].what, /^the actions of/);
  const { r } = await run({}, { '/calendars/': Object.assign(new Error('of another account'), { code: 'LOCATION_FORBIDDEN' }) }); assert.equal(r.ok, false, 'the limit to one account is never "not checked"');
  const gone = await run({}, { '/voice-ai/agents/simple': yes({ agents: [{ _id: 'voice1', agentName: 'Phone', isDeleted: true, agentStatus: 'INACTIVE' }], total: 1 }) }); assert.deepEqual(gone.r.data.agents.map((a) => a.id), ['bot1', 'man1'], 'a deleted agent is no agent');
  const flows = Array.from({ length: 70 }, (_, i) => `f${i}`), many = await run({ agentId: 'bot1' }, { '/ai-employees/actions/search': yes({ data: [{ type: 'triggerWorkflow', actions: [{ id: 'act1', name: 'a', workflowIds: flows }, { id: 'act2', name: 'b' }, { id: 'act3', name: 'c' }] }] }), ...Object.fromEntries(flows.map((id) => [`/workflow/${LOC}/${id}`, yes({ _id: id, status: 'published' })])) }); assert.ok(many.calls.filter((c) => c.includes('/workflow/')).length <= 60); assert.deepEqual(many.r.data.checks.notChecked.filter((x) => /workflows/.test(x.what)).map((x) => x.why), ['more than 60 reads for one call'], 'named once');
});

test('a list of agents that breaks off: a part of them', async () => {
  const rows = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, name: `B${i}` })), page = (path) => (path.includes('startAfter') ? no(500) : yes({ employees: rows, totalCount: 30 })); const { r } = await run({}, { ...Object.fromEntries(rows.map((x) => [`/ai-employees/employees/${x.id}`, yes({ ...x, mode: 'off', goal: 'x', actions: [], locationId: LOC })])), '/ai-employees/employees/search': page, '/agent-deployment/routing-config/configs': yes([]) });
  assert.match(r.data.checks.notChecked[0].what, /^a part of the chat agents$/); assert.equal(r.data.agents.filter((a) => a.surface === 'conversation_ai').length, 20);
});

/** `count` chat bots; `one(i)`: what is special about the bot number i. The list comes in pages of 20. */
const crowd = (count, one = () => ({})) => { const rows = Array.from({ length: count }, (_, i) => ({ id: `b${i}`, name: `B${i}` })), page = (path) => { const after = /startAfter=(\w+)/.exec(path)?.[1], from = after ? rows.findIndex((x) => x.id === after) + 1 : 0; return yes({ employees: rows.slice(from, from + 20), totalCount: count }); };
  return { '/ai-employees/employees/search': page, '/agent-deployment/routing-config/configs': yes([]), ...Object.fromEntries(rows.map((x, i) => [`/ai-employees/employees/${x.id}`, yes({ ...x, mode: 'off', goal: 'x', actions: [], locationId: LOC, ...one(i) })])) }; };
test('many agents: one call reads and looks at 25, and says how to go on; the calls together reach each agent once', async () => {
  const many = crowd(200), seen = []; let skip, first = null, calls = 0;
  for (let i = 0; i < 12; i += 1) { const { r, calls: made } = await run(skip === undefined ? {} : { skip }, many); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.ok(made.length < 125, `${made.length} requests`); calls += 1; first ??= r; assert.ok(r.data.agents.length <= 25); seen.push(...r.data.agents.map((a) => a.id)); skip = r.data.checks.next?.skip; if (skip === undefined) break; assert.equal(r.data.complete, false); }
  assert.deepEqual([...seen].sort(), [...Array.from({ length: 200 }, (_, i) => `b${i}`), 'voice1', 'man1'].sort()); assert.equal(calls, 9); assert.deepEqual(first.data.checks.next, { skip: 25 }); const [note] = first.data.checks.notChecked; assert.match(note.what, /177 of 202 agents/); assert.match(note.why, /25 agents/); assert.match(note.therefore, /skip:25/); assert.match(first.data.checks.says, /^NOT CHECKED: 177 of 202 agents/);
  const last = await run({ skip: 200 }, many); assert.deepEqual(last.r.data.agents.map((a) => a.id), ['voice1', 'man1']); assert.equal(last.r.data.checks.next, undefined); assert.match(last.r.data.checks.says, /200 agents before them were left out \(skip\)/); assert.deepEqual(last.r.data.checks.notChecked, []); assert.ok(!last.calls.some((c) => /employees\/b\d/.test(c)));
  const over = await run({ skip: 500 }, many); assert.deepEqual(over.r.data.agents, []); assert.match(over.r.data.checks.says, /No agent was looked at/); assert.equal((await run()).r.data.checks.next, undefined);
  for (const [args, what] of [[{ skip: 5, view: 'full' }, /skip/], [{ skip: 5, agentId: 'bot1' }, /skip/], [{ skip: -1 }, /skip/], [{ skip: 1.5 }, /skip/]]) { const { r, calls: none } = await run(args); assert.equal(r.ok, false, JSON.stringify(args)); assert.match(r.detail, what); assert.deepEqual(none, []); }
});

test('when the reads of one call end in the middle, the agent of that moment waits for the next call', async () => {
  const flows = (i) => [1, 2, 3].map((n) => `w${i}x${n}`), answers = { ...crowd(20, (i) => ({ actions: [{ id: `a${i}`, type: 'triggerWorkflow' }] })), '/ai-employees/actions/search': (path) => { const i = /employeeId=b(\d+)/.exec(path)[1]; return yes({ data: [{ type: 'triggerWorkflow', actions: [{ id: `a${i}`, name: 'Flow', workflowIds: flows(i) }] }] }); }, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => flows(i).map((id) => [`/workflow/${LOC}/${id}`, yes({ _id: id, status: i === 19 ? 'draft' : 'published' })])).flat()) };
  const { r } = await run({}, answers); assert.deepEqual(r.data.checks.next, { skip: 15 }); assert.equal(r.data.agents.length, 15); assert.match(r.data.checks.notChecked[0].why, /60 reads/); assert.equal(r.data.checks.notChecked.length, 1); assert.deepEqual(r.data.checks.findings, []);
  const then = await run({ skip: 15 }, answers); assert.equal(then.r.data.checks.findings.filter((f) => f.code === 'WORKFLOW_DOES_NOT_RUN').length, 3); assert.equal(then.r.data.checks.next, undefined);
  const alone = Array.from({ length: 70 }, (_, i) => `f${i}`), big = { ...answers, '/ai-employees/actions/search': yes({ data: [{ type: 'triggerWorkflow', actions: [{ id: 'a0', name: 'Flow', workflowIds: alone }] }] }), ...Object.fromEntries(alone.map((id) => [`/workflow/${LOC}/${id}`, yes({ _id: id, status: 'published' })])) }, one = await run({}, big);
  assert.deepEqual(one.r.data.checks.next, { skip: 1 }, 'an agent that needs more than one call has goes on without an end'); assert.ok(one.r.data.checks.notChecked.some((x) => x.what === 'some workflows'));
});

test('outbound settings that nobody could read are named, and no finding stands on them', async () => {
  const off = yes([{ id: 'row1', agentId: 'bot1', locationId: LOC, channel: 'SMS', providerId: 'SMS', enabled: false, allIdentifiers: true }]);
  for (const route of ['/agent-deployment/outbound-configs', '/agent-deployment/outbound-triggers']) for (const bad of [no(500), no(403), yes({ something: 'else' })]) { const { r } = await run({}, { [route]: bad, '/agent-deployment/routing-config/configs': off }), note = r.data.checks.notChecked.find((x) => /outbound/.test(x.what)); assert.match(note?.what ?? '', /the outbound settings of chat agent "Bot"/, route); assert.match(note.therefore, /writes first/); assert.ok(!r.data.checks.findings.some((f) => f.code === 'ANSWERS_ON_NO_CHANNEL')); }
  const { r } = await run({}, { '/agent-deployment/routing-config/configs': yes([]) }); assert.ok(r.data.checks.findings.some((f) => f.code === 'ANSWERS_ON_NO_CHANNEL'), 'on, and no row at all');
});

test('a search for a tag that names a higher total than its rows did not come to its end', async () => {
  for (const total of [{ total: 55 }, { totalCount: 55 }, { count: 55 }, { meta: { total: 55 } }]) { const { r } = await run({}, { [`/locations/${LOC}/tags/search`]: yes({ tags: Array.from({ length: 20 }, (_, i) => ({ name: `typo ${i}` })), ...total }) }); assert.ok(!r.data.checks.findings.some((f) => f.code === 'TAG_NOBODY_HAS'), JSON.stringify(total)); assert.ok(r.data.checks.notChecked.some((x) => x.what === 'the tags')); }
  for (const total of [{ total: 20 }, { total: 0 }, { total: 'many' }]) { const { r } = await run({}, { [`/locations/${LOC}/tags/search`]: yes({ tags: Array.from({ length: 20 }, (_, i) => ({ name: `typo ${i}` })), ...total }) }); assert.ok(r.data.checks.findings.some((f) => f.code === 'TAG_NOBODY_HAS'), JSON.stringify(total)); }
});

// ---- the same rules before a save ----
const SPEC = (actions) => ({ name: 'Bot', mode: 'off', channels: ['SMS'], goal: 'Answer.', actions }), book = (id, more = {}) => ({ type: 'appointmentBooking', name: 'Book', details: { calendarId: id, ...more } }), hand = (finalMessage) => ({ type: 'humanHandOver', name: 'Human', details: { assignToUserId: 'user-1', triggerCondition: 'They ask for a human being', finalMessage } });
async function save(name, args, change = {}) {
  const answers = { ...account(), ...change }, calls = []; const deps = { state: { tokenFile: '/x' }, sleep: async () => {}, makeGw: (o) => ({ rail: o.rail ?? 'jwt', loc: LOC, uid: 'U', call: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); if (method !== 'GET') return yes({ id: 'new1', _id: 'new1' }); const a = answers[path.split('?')[0]] ?? no(404); if (a instanceof Error) throw a; return structuredClone(a); } }) };
  return { r: await tool(name).handler({ locationId: LOC, ...args }, deps), calls, wrote: () => calls.filter((c) => !c.startsWith('GET')) };
}
test('create_convai_agent and create_voiceai_agent refuse a calendar that is off or missing, and braces in the text of a handover or stop, before anything is written', async () => {
  for (const confirm of [false, true]) {
    for (const [actions, what] of [[[book(OFF)], /is a draft or switched off/], [[book('Calendar000000000009')], /does not exist in this account/], [[book(undefined, { calendarId: undefined, calendarActionType: 'multiple', aiDescription: 'x', calendarIds: [{ id: CAL }, { id: OFF }] })], /calendarIds\[1\].*draft/], [[hand('Passed to {{custom_values.lead}}')], /\{\{custom_values\.lead\}\}.*would read the braces.*did not run/]]) { const { r, wrote } = await save('create_convai_agent', { spec: SPEC(actions), confirm }); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(r)); assert.match(r.detail, what); assert.match(r.remediation, /^Nothing was written\. .*Then send the call again\.$/); assert.deepEqual(wrote(), []); assert.ok(r.data.faults.length); }
    const voice = await save('create_voiceai_agent', { spec: { agentName: 'Phone', agentPrompt: 'Answer.', actions: [{ actionType: 'APPOINTMENT_BOOKING', name: 'Slot', actionParameters: { calendarId: OFF } }] }, confirm }); assert.equal(voice.r.code, 'VALIDATION_FAILED', JSON.stringify(voice.r)); assert.deepEqual(voice.wrote(), []);
  }
  const good = await save('create_convai_agent', { spec: SPEC([book(CAL), hand('A person will answer you.')]) }); assert.equal(good.r.code, 'CONFIRM_REQUIRED', JSON.stringify(good.r)); assert.match(good.r.detail, /the calendars were read, and no write was made/); assert.equal('notChecked' in good.r.data.preview, false); const plain = await save('create_convai_agent', { spec: SPEC([hand('A person will answer you.')]) }); assert.deepEqual(plain.calls, [], 'no booking, no read'); assert.match(plain.r.detail, /no gateway call or write was made/);
  const blind = await save('create_convai_agent', { spec: SPEC([book(OFF)]) }, { '/calendars/': no(403) }); assert.equal(blind.r.code, 'CONFIRM_REQUIRED'); assert.match(blind.r.data.preview.notChecked[0], /Nobody could read if the calendar .* is on \(HTTP 403\)/);
});

test('create_voiceai_agent: a save that HighLevel refuses names its reason, the agent that exists already, and the way on', async () => {
  const deps = (bad) => { const calls = []; return { calls, state: { tokenFile: '/x' }, makeGw: () => ({ rail: 'ai', loc: LOC, call: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); return bad(method, path) ?? yes({ _id: 'agent9', id: 'agent9' }); } }) }; }, spec = { agentName: 'Phone', agentPrompt: 'Answer.', llmModel: 'gpt-realtime-2.1', callSettings: { languages: ['en-US', 'es'] } }, words = 'No single speech-to-text provider supports this combination';
  const d = deps((method) => (method === 'PUT' ? no(422, { message: [words] }) : null)), r = await tool('create_voiceai_agent').handler({ locationId: LOC, spec, confirm: true }, d); assert.equal(r.ok, false); assert.match(r.detail, new RegExp(words)); assert.match(r.remediation, /agent9 exists.*default name.*update_voiceai_agent.*[Dd]o not create it again/s); assert.deepEqual(d.calls, ['POST /voice-ai/agents', 'PUT /voice-ai/agents/agent9']); assert.equal(r.data.created.agentId, 'agent9');
  const none = await tool('create_voiceai_agent').handler({ locationId: LOC, spec, confirm: true }, deps((method) => (method === 'POST' ? no(403, { message: 'no' }) : null))); assert.match(none.remediation, /No agent was created/);
});

test('raw_request, the one door to change an action, refuses the same; other routes and reads are not touched', async () => {
  const raw = (method, path, body, more = {}) => save('raw_request', { method, path, body, host: 'ai', confirm: true, ...more });
  for (const [method, path, body] of [['POST', '/ai-employees/actions', { employeeId: 'b', locationId: LOC, ...book(OFF) }], ['PUT', '/ai-employees/actions/act1', { employeeId: 'b', locationId: LOC, ...hand('{{custom_values.x}}') }], ['PUT', '/ai-employees/actions/act1/', JSON.stringify({ employeeId: 'b', locationId: LOC, ...book(OFF) })], ['POST', '/voice-ai/actions', { agentId: 'v', actionType: 'APPOINTMENT_BOOKING', name: 'Slot', actionParameters: { calendarId: OFF } }]]) for (const confirm of [true, false]) { const { r, wrote } = await raw(method, path, body, { confirm }); assert.equal(r.code, 'VALIDATION_FAILED', `${method} ${path} ${JSON.stringify(r)}`); assert.ok(r.data.faults.length); assert.deepEqual(wrote(), []); }
  for (const [method, path, body] of [['PUT', '/ai-employees/actions/act1', { employeeId: 'b', locationId: LOC, ...book(CAL) }], ['DELETE', '/ai-employees/actions/act1', { employeeId: 'b' }], ['POST', '/other/actions', book(OFF)], ['PATCH', '/ai-employees/actions/followup/settings', { actionIds: ['a'] }]]) { const { r, wrote } = await raw(method, path, body); assert.notEqual(r.code, 'VALIDATION_FAILED', `${method} ${path} ${JSON.stringify(r)}`); assert.equal(wrote().length, 1, path); }
});

test('the check and the refusal never disagree: every action that one names, the other names too', async () => {
  const texts = ['Bye', 'Now {{custom_values.x}}', 'Hi {{contact.first_name}}', '{{', '}} {{', '{{ }}', 'a {{custom_values.x}} b {{y}}'], cals = [CAL, OFF, 'Calendar000000000009'], actions = [...texts.map(hand), ...texts.map((t) => ({ type: 'stopBot', name: 'Stop', details: { finalMessage: t, stopBotExamples: ['bye', 'ciao'] } })), ...cals.map((id) => book(id)), book(undefined, { calendarId: undefined, calendarActionType: 'multiple', aiDescription: 'x', calendarIds: [{ id: CAL }], fallbackCalendar: true, fallbackCalendarId: OFF })];
  let refused = 0; for (const action of actions) {
    const { r: said } = await save('raw_request', { method: 'POST', path: '/ai-employees/actions', host: 'ai', body: { employeeId: 'bot1', locationId: LOC, ...action } }); const { r: check } = await run({ agentId: 'bot1' }, { '/ai-employees/employees/bot1': yes({ id: 'bot1', name: 'Bot', locationId: LOC, mode: 'off', goal: 'Answer.', actions: [{ id: 'a', type: action.type }] }), '/ai-employees/actions/search': yes({ data: [{ type: action.type, actions: [{ id: 'a', name: action.name, ...JSON.parse(JSON.stringify(action.details)) }] }] }), '/agent-deployment/routing-config/configs': yes([]) });
    const a = (said.code === 'VALIDATION_FAILED' ? said.data.faults : []).map((f) => `${f.code} ${f.place} ${f.says}`), b = check.data.checks.findings.map((f) => `${f.code} ${f.place} ${f.says}`); assert.deepEqual(a, b, JSON.stringify(action)); refused += a.length ? 1 : 0;
  }
  assert.ok(refused >= 10, String(refused));
});

test('a change of an action without its type is looked at by what it holds, and an action that is switched off is not refused', async () => {
  const raw = (method, path, body, change) => save('raw_request', { method, path, body, host: 'ai', confirm: true }, change);
  for (const [path, body] of [['/ai-employees/actions/act1', { name: 'H', employeeId: 'b', details: { finalMessage: 'Hi {{custom_values.x}}' } }], ['/ai-employees/actions/act1', { details: { calendarId: OFF } }], ['/ai-employees/actions/act1', { details: { calendarActionType: 'multiple', calendarIds: [{ id: OFF }] } }], ['/voice-ai/actions/act1', { name: 'B', agentId: 'v', actionParameters: { calendarId: OFF } }]]) { const { r, wrote } = await raw('PUT', path, body); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(body)); assert.deepEqual(wrote(), []); }
  for (const [path, body] of [['/ai-employees/actions/act1', { type: 'appointmentBooking', details: { enabled: false, calendarId: OFF } }], ['/ai-employees/actions/act1', { type: 'triggerWorkflow', details: { finalMessage: '{{x}}' } }], ['/voice-ai/actions/act1', { actionType: 'CALL_TRANSFER', actionParameters: { calendarId: OFF } }], ['/ai-employees/actions/act1', { name: 'only a name' }]]) { const { r } = await raw('PUT', path, body); assert.equal(r.ok, true, JSON.stringify([body, r])); }
});

test('calendars that nobody could read are named after the save too', async () => {
  const blind = { '/calendars/': no(403) }, says = /Nobody could read if the calendar .* is on \(HTTP 403\)/;
  const raw = await save('raw_request', { method: 'POST', path: '/ai-employees/actions', body: { employeeId: 'b', ...book(OFF) }, host: 'ai', confirm: true }, blind); assert.equal(raw.r.ok, true, JSON.stringify(raw.r)); assert.match(raw.r.data.notChecked[0], says);
  const chat = await save('create_convai_agent', { spec: SPEC([book(OFF)]), confirm: true }, { ...blind, '/ai-employees/employees/new1': yes({ id: 'new1', name: 'Bot', mode: 'off', goal: 'Answer.', actions: [{ id: 'new1' }] }) }); assert.match(chat.r.data.notChecked?.[0] ?? '', says, JSON.stringify(chat.r).slice(0, 300));
  const voice = await save('create_voiceai_agent', { spec: { agentName: 'Phone', agentPrompt: 'Answer.', actions: [{ actionType: 'APPOINTMENT_BOOKING', name: 'Slot', actionParameters: { calendarId: OFF } }] }, confirm: true }, blind); assert.match(voice.r.data.notChecked?.[0] ?? '', says, JSON.stringify(voice.r).slice(0, 300));
  const fine = await save('raw_request', { method: 'POST', path: '/ai-employees/actions', body: { employeeId: 'b', ...book(CAL) }, host: 'ai', confirm: true }); assert.equal('notChecked' in fine.r.data, false);
});

test('a create that HighLevel takes without an id, and one that stops half way: what exists, what is missing, and the way that works', async () => {
  const run = async (name, spec, answer) => { const calls = [], deps = { state: { tokenFile: '/x' }, sleep: async () => {}, makeGw: () => ({ rail: 'ai', loc: LOC, uid: 'U', call: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); return answer(method, path, calls.length) ?? yes(method === 'GET' ? { calendars: [{ id: CAL, isActive: true }] } : { _id: 'agent9', id: 'agent9' }); } }) }; return { calls, r: await tool(name).handler({ locationId: LOC, spec, confirm: true }, deps) }; };
  const phone = { agentName: 'Phone', agentPrompt: 'Answer.', actions: [{ actionType: 'APPOINTMENT_BOOKING', name: 'Slot', actionParameters: { calendarId: CAL } }] }, bot = SPEC([book(CAL)]), created = (method, path) => method === 'POST' && /\/(?:agents|employees)$/.test(path.split('?')[0]);
  for (const [name, spec] of [['create_voiceai_agent', phone], ['create_convai_agent', bot]]) for (const json of [{}, { success: true }, null]) { const { r, calls } = await run(name, spec, (m, p) => (created(m, p) ? { ok: true, status: 201, json } : null)); assert.equal(r.ok, false); assert.match(r.detail, /took the create .* named no id/, name); assert.match(r.remediation, /may exist/); assert.match(r.remediation, /get_ai_configuration_bundle/); assert.match(r.remediation, /not send .*again before/); assert.doesNotMatch(r.remediation + r.detail, /No agent was created|correct the spec/); assert.equal(calls.filter((c) => !c.startsWith('GET')).length, 1); }
  for (const [name, spec, path] of [['create_voiceai_agent', phone, '/voice-ai/actions'], ['create_convai_agent', bot, '/ai-employees/actions']]) { const { r } = await run(name, spec, (m, p) => (p.startsWith(path) && m === 'POST' ? no(422, { message: 'Invalid' }) : null)); assert.match(r.remediation, new RegExp(`raw_request POST ${path.replace(/\//g, '\\/')}`), name); assert.match(r.remediation, /host "ai"/); assert.match(r.remediation, /data\.actionsToSend/); assert.doesNotMatch(r.remediation, /update_/); const [body] = r.data.actionsToSend; assert.equal(r.data.actionsToSend.length, 1); assert.equal(body.name, name === 'create_voiceai_agent' ? 'Slot' : 'Book'); assert.equal(body.agentId ?? body.employeeId, 'agent9');
    const again = await save('raw_request', { method: 'POST', path, host: 'ai', body, confirm: true }); assert.equal(again.r.ok, true, 'the way that it names works'); }
  const half = await run('create_voiceai_agent', phone, (m) => (m === 'PUT' ? no(422, { message: 'No provider' }) : null)); assert.match(half.r.remediation, /None of its 1 actions was sent/); assert.equal(half.r.data.actionsToSend[0].agentId, 'agent9'); assert.match(half.r.remediation, /update_voiceai_agent/); assert.match(half.r.remediation, /raw_request POST \/voice-ai\/actions/);
  const { actions: _none, ...plain } = phone, bare = await run('create_voiceai_agent', plain, (m) => (m === 'PUT' ? no(422, { message: 'No provider' }) : null)); assert.doesNotMatch(bare.r.remediation, /actions/); assert.match(bare.r.remediation, /update_voiceai_agent/);
});

// ---- after HighLevel's own build of a Managed Agent (bl-713) ----
// The official build gave a new agent every CRM skill, although the text asked twice for reading only (live 2026-12-23). A publish makes it run.
test('raw_request: a publish of an agent that may use every skill needs a yes, with what it can do; one with named skills does not', async () => {
  const desk = (plugins) => ({ '/agent-studio/super-agent/agents/man1': yes({ id: 'man1', locationId: LOC, status: 'draft', config: { name: 'Desk', plugins } }) }), every = desk([{ slug: 'default', allSkills: true, skills: [] }]), some = desk([{ slug: 'default', allSkills: false, skills: ['opportunities--get-pipelines'] }]);
  const send = (path, more, change) => save('raw_request', { method: 'POST', path, body: { locationId: LOC }, host: 'ai', ...more }, change);
  for (const path of ['/agent-studio/super-agent/agents/man1/publish', '/agent-studio/managed-agents/man1/publish/', `/agent-studio/super-agent/agents/man1/publish?locationId=${LOC}`, '/agent-studio//super-agent/agents/man1//publish', '/agent-studio/super-agent/agents/man1/%70ublish', '/agent-studio/super-agent/agents%2Fman1/publish', '/Agent-Studio/super-agent/agents/man1/PUBLISH//', '//agent-studio/super-agent/agents/man1/publish']) {
    const look = await send(path, {}, every); assert.equal(look.r.code, 'CONFIRM_REQUIRED', JSON.stringify(look.r)); assert.match(look.r.detail, /the agent was read, and nothing was written/); const { sendClass } = look.r.data.preview; assert.match(sendClass.consequence, /every built-in skill.*write to every contact.*whatever its prompt says.*name only the skills/is); assert.deepEqual(look.wrote(), []);
    const hasty = await send(path, { confirm: true }, every); assert.equal(hasty.r.code, 'SEND_CLASS_ACK_REQUIRED'); assert.deepEqual(hasty.wrote(), []); const agreed = await send(path, { confirm: true, acknowledge: sendClass.ackToken }, every); assert.equal(agreed.r.ok, true, JSON.stringify(agreed.r)); assert.equal(agreed.wrote().length, 1);
    const named = await send(path, { confirm: true }, some); assert.equal(named.r.ok, true, JSON.stringify(named.r)); assert.equal(named.wrote().length, 1); assert.equal('notChecked' in named.r.data, false);
  }
  for (const [change, why] of [[{ '/agent-studio/super-agent/agents/man1': no(403) }, /HTTP 403/], [{ '/agent-studio/super-agent/agents/man1': new Error('lost') }, /the read failed/], [desk('odd'), /form/], [{ '/agent-studio/super-agent/agents/man1': yes({ id: 'other', config: { plugins: [] } }) }, /not this agent/]]) {
    const path = '/agent-studio/super-agent/agents/man1/publish', { r, wrote } = await send(path, {}, change); assert.equal(r.code, 'CONFIRM_REQUIRED'); const { sendClass } = r.data.preview; assert.match(sendClass?.consequence ?? '', /Nobody could read which skills.*can write to every contact/s, JSON.stringify(r.data.preview)); assert.match(sendClass.consequence, why); assert.deepEqual(wrote(), []);
    const hasty = await send(path, { confirm: true }, change); assert.equal(hasty.r.code, 'SEND_CLASS_ACK_REQUIRED', 'skills that nobody read need the yes too'); assert.deepEqual(hasty.wrote(), []); const agreed = await send(path, { confirm: true, acknowledge: sendClass.ackToken }, change); assert.equal(agreed.r.ok, true, JSON.stringify(agreed.r)); assert.equal(agreed.wrote().length, 1);
    const other = await send(path, { confirm: true, acknowledge: sendClass.ackToken }, every); assert.equal(other.r.code, 'SEND_CLASS_ACK_REQUIRED', 'a yes without knowing is no yes to every skill');
  }
  for (const path of ['/agent-studio/super-agent/agents/man1/unpublish', '/agent-studio/super-agent/agents/man1']) { const { calls } = await send(path, { confirm: true }, every); assert.equal(calls.length, 1, `${path}: no read`); }
});
test('raw_request: an action of an agent is judged at its cleaned path', async () => {
  for (const path of ['/ai-employees//actions', '/ai-employees/%61ctions', '/ai-employees%2Factions', '/AI-employees/actions//']) { const { r, wrote } = await save('raw_request', { method: 'POST', path, body: { employeeId: 'b', ...book(OFF) }, host: 'ai', confirm: true }); assert.equal(r.code, 'VALIDATION_FAILED', `${path}: ${JSON.stringify(r).slice(0, 200)}`); assert.match(r.detail, /draft or switched off/); assert.deepEqual(wrote(), []); }
});
test('the check says of such an agent what it can do, that a build of HighLevel sets it, and the save that repairs it', async () => {
  const { r } = await run(), f = r.data.checks.findings.find((x) => x.code === 'ALL_SKILLS'); assert.match(f.says, /every built-in skill.*write to every contact.*whatever its prompt says.*own build/is); assert.match(f.repair, /raw_request PUT \/agent-studio\/super-agent\/agents\/man1.*host ai.*allSkills:false.*plugins\/default/s);
});
test('the skill: what a bot told whom and why it handed over needs only reads that exist; and what to do after an official build', async () => {
  const text = readFileSync(new URL('../../skills/ghl-conversation-ai/SKILL.md', import.meta.url), 'utf8'), part = text.slice(text.indexOf('**"What did the bot say to whom'), text.indexOf('**Reading what an agent did**')); assert.ok(part.length > 400);
  for (const [, name] of part.matchAll(/`(get_[a-z_]+)`/g)) assert.ok(tool(name), name); assert.match(part, /humanHandoverAction\[\]\.triggerCondition/); assert.match(part, /without one it was stored and never ran in our tests/); assert.match(part, /do not tell the user that the handover ran/);
  assert.match(text, /stored live/); assert.match(text, /with `assignToUserId` ran live on 2026-12-28/); assert.match(text, /without a user none ran in our tests/);
  assert.doesNotMatch(text, /tag that the handover action adds/); assert.match(text, /if a live talk shows that tag/);
  const ref = readFileSync(new URL('../../skills/ghl-conversation-ai/references/conversation-ai.md', import.meta.url), 'utf8');
  assert.match(ref, /write rules were live-verified/); assert.doesNotMatch(ref, /first live-verified action type/); assert.match(ref, /do not tell the user that the handover works/);
  assert.doesNotMatch(ref, /does generate a summary/); assert.match(ref, /has not seen that tag or that summary/);
  const rows = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints; assert.equal(rows.find((e) => e.path.endsWith('/fetch-dashboard-data')).kind, 'read');
  assert.match(text, /After an official build run\s+`get_ai_configuration_bundle` with `view:"checks"`/);
});
