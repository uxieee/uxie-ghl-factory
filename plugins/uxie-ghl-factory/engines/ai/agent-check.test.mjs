import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkAgent, needsOf, placeholderFaults, calendarsOf, calendarFault, verdict, KINDS } from './agent-check.mjs';

const CAL = 'Calendar000000000001', FLOW = 'flow-1', PEN = 'widget-1';
/** Everything is there and on, unless a test says otherwise. */
const world = (more = {}) => Object.fromEntries(['calendar', 'workflow', 'widget', 'tag', 'model'].map((k) => [k, (id) => (more[k] && Object.hasOwn(more[k], id) ? more[k][id] : { calendar: 'on', workflow: 'published', widget: 'there', tag: 'there', model: 'offered' }[k])]));
const act = (type, details, name = type) => ({ id: name, name, type, details: type === 'humanHandOver' ? { assignToUserId: 'user-1', ...details } : details }), row = (more) => ({ channel: 'Live_Chat', enabled: true, allIdentifiers: true, specificIdentifiers: [], includeTags: [], excludeTags: [], includeTagsOperator: 'OR', excludeTagsOperator: 'OR', ...more });
const chat = ({ detail, ...more } = {}) => ({ surface: 'conversation_ai', id: 'a1', name: 'Bot', detail: { mode: 'auto-pilot', botType: 'PROMPT_BASED_BOT', goal: 'Answer questions.', actions: [], ...detail }, actions: [], rows: [row()], outbound: { configs: [], triggers: [] }, ...more });
const voice = (detail = {}) => ({ surface: 'voice_ai', id: 'v1', name: 'Phone', detail: { agentPrompt: 'Answer.', ...detail }, actions: [], rows: null, outbound: null }), managed = (config) => ({ surface: 'agent_studio', id: 'm1', name: 'Agent', detail: { config }, actions: [], rows: null, outbound: null });
const codes = (agent, facts) => checkAgent(agent, facts ?? world()).map((f) => `${f.sure} ${f.code}`);

const FAULTS = [
  ['a custom value in the message of a handover', 'certain PLACEHOLDER_GOES_OUT', chat({ actions: [act('humanHandOver', { finalMessage: 'I passed it to {{custom_values.lead}}.' })] })],
  ['another placeholder there', 'likely PLACEHOLDER_GOES_OUT', chat({ actions: [act('humanHandOver', { finalMessage: 'Bye {{contact.first_name}}' })] })],
  ['the message of a stop', 'likely PLACEHOLDER_GOES_OUT', chat({ actions: [act('stopBot', { finalMessage: 'Bye {{custom_values.x}}' })] })],
  ['a booking calendar that is a draft', 'certain CALENDAR_IS_OFF', chat({ actions: [act('appointmentBooking', { calendarActionType: 'single', calendarId: CAL })] }), { calendar: { [CAL]: 'off' } }],
  ['one of several calendars that is gone', 'certain CALENDAR_IS_OFF', chat({ actions: [act('appointmentBooking', { calendarActionType: 'multiple', calendarIds: [{ id: 'other' }, { id: CAL }] })] }), { calendar: { [CAL]: 'missing' } }],
  ['the fallback calendar', 'certain CALENDAR_IS_OFF', chat({ actions: [act('appointmentBooking', { calendarActionType: 'multiple', calendarIds: [{ id: 'other' }], fallbackCalendar: true, fallbackCalendarId: CAL })] }), { calendar: { [CAL]: 'off' } }],
  ['the calendar of a voice agent', 'certain CALENDAR_IS_OFF', voice({ appointmentBookingAction: { calendarActionType: 'single', calendarId: CAL } }), { calendar: { [CAL]: 'off' } }],
  ['a workflow that is a draft', 'certain WORKFLOW_DOES_NOT_RUN', chat({ actions: [act('triggerWorkflow', { workflowIds: [FLOW], triggerCondition: 'x' })] }), { workflow: { [FLOW]: 'draft' } }],
  ['a workflow after a booking', 'certain WORKFLOW_DOES_NOT_RUN', chat({ actions: [act('appointmentBooking', { calendarId: CAL, triggerWorkflow: true, workflowIds: [FLOW] })] }), { workflow: { [FLOW]: 'missing' } }],
  ['a workflow of a follow-up', 'certain WORKFLOW_DOES_NOT_RUN', chat({ actions: [act('advancedFollowup', { followupSequence: [{ id: 1, triggerWorkflow: true, workflowId: FLOW }] })] }), { workflow: { [FLOW]: 'draft' } }],
  ['a workflow of the summary', 'certain WORKFLOW_DOES_NOT_RUN', chat({ detail: { summary: { enabled: true, workflowIds: [FLOW] } } }), { workflow: { [FLOW]: 'draft' } }],
  ['a workflow after a call', 'certain WORKFLOW_DOES_NOT_RUN', voice({ callEndWorkflowIds: [FLOW] }), { workflow: { [FLOW]: 'draft' } }],
  ['a workflow during a call', 'certain WORKFLOW_DOES_NOT_RUN', voice({ workflowActions: [{ name: 'w', workflowId: FLOW }] }), { workflow: { [FLOW]: 'draft' } }],
  ['a wanted tag that nobody has', 'certain TAG_NOBODY_HAS', chat({ rows: [row({ includeTags: ['typo'] })] }), { tag: { typo: 'missing' } }],
  ['all wanted tags are needed, one is missing', 'certain TAG_NOBODY_HAS', chat({ rows: [row({ includeTags: ['typo', 'b'], includeTagsOperator: 'AND' })] }), { tag: { typo: 'missing' } }],
  ['an excluded tag that nobody has', 'likely TAG_NOBODY_HAS', chat({ rows: [row({ excludeTags: ['typo'] })] }), { tag: { typo: 'missing' } }],
  ['a tag with a capital letter', 'likely TAG_NOBODY_HAS', chat({ rows: [row({ includeTags: ['VIP'] })] }), { tag: { VIP: 'capitals' } }],
  ['a channel that is fixed to a deleted widget', 'certain WIDGET_IS_GONE', chat({ rows: [row({ allIdentifiers: false, specificIdentifiers: [PEN] })] }), { widget: { [PEN]: 'gone' } }],
  ['one of two widgets is deleted', 'likely WIDGET_IS_GONE', chat({ rows: [row({ allIdentifiers: false, specificIdentifiers: [PEN, 'b'] })] }), { widget: { [PEN]: 'gone' } }],
  ['a model that HighLevel does not offer', 'certain MODEL_NOT_OFFERED', chat({ detail: { llm: { primary: 'old' } } }), { model: { old: 'gone' } }],
  ['a model that goes soon', 'likely MODEL_NOT_OFFERED', chat({ detail: { llm: { primary: 'new', secondary: 'old' } } }), { model: { old: { retires: '2027-01-31T00:00:00Z', instead: 'new' } } }],
  ['a Managed Agent with every skill', 'certain ALL_SKILLS', managed({ plugins: [{ slug: 'default', allSkills: true, skills: [] }] })],
  ['on, and no channel', 'likely ANSWERS_ON_NO_CHANNEL', chat({ rows: [row({ enabled: false })] })],
  ['on, and no row for any channel', 'likely ANSWERS_ON_NO_CHANNEL', chat({ rows: [] })],
  ['a channel that is fixed to nothing', 'likely CHANNEL_FIXED_TO_NOTHING', chat({ rows: [row({ channel: 'SMS', allIdentifiers: false, specificIdentifiers: [] })] })],
  ['a booking without a calendar', 'likely ACTION_NAMES_NOTHING', chat({ actions: [act('appointmentBooking', { calendarActionType: 'single' })] })],
  ['a booking of several calendars, and the list is empty', 'likely ACTION_NAMES_NOTHING', chat({ actions: [act('appointmentBooking', { calendarActionType: 'multiple', calendarIds: [] })] })],
  ['a booking of a service without a service', 'likely ACTION_NAMES_NOTHING', chat({ actions: [act('appointmentBooking', { calendarActionType: 'service', calendarIds: [] })] })],
  ['a workflow action without a workflow', 'likely ACTION_NAMES_NOTHING', chat({ actions: [act('triggerWorkflow', { workflowIds: [], triggerCondition: 'x' })] })],
  ['a booking of a voice agent without a calendar', 'likely ACTION_NAMES_NOTHING', voice({ appointmentBookingAction: { calendarActionType: 'single', name: 'Book' } })],
  ['two wanted tags, one is missing, and nobody stored how they are joined', 'likely TAG_NOBODY_HAS', chat({ rows: [row({ includeTags: ['typo', 'b'], includeTagsOperator: undefined })] }), { tag: { typo: 'missing' } }],
  ['a wanted tag that only the bot itself adds', 'likely TAG_NOBODY_HAS', chat({ rows: [row({ includeTags: ['typo'] })], actions: [act('humanHandOver', { tags: ['typo'] })] }), { tag: { typo: 'missing' } }],
  ['the owner in the prompt', 'likely PLACEHOLDER_STAYS_EMPTY', chat({ detail: { goal: 'Say that {{contact.owner_name}} calls. {{contact.tags}}' } })],
  ['the report goes to every admin', 'likely REPORT_TO_EVERYBODY', voice({ sendPostCallNotificationTo: { admins: true } })],
  ['the report goes to every user', 'likely REPORT_TO_EVERYBODY', voice({ sendPostCallNotificationTo: { admins: false, allUsers: true } })],
  ['told to be silent', 'likely TOLD_TO_BE_SILENT', chat({ detail: { fullPrompt: 'If they write STOP, do not reply at all.' } })],
  ['a handover that names no user', 'likely HANDOVER_TO_NOBODY', chat({ actions: [act('humanHandOver', { assignToUserId: undefined, triggerCondition: 'They ask for a human' })] })],
  ['a handover with an empty user', 'likely HANDOVER_TO_NOBODY', chat({ actions: [act('humanHandOver', { assignToUserId: '', triggerCondition: 'They ask for a human' })] })],
  ['a handover and a workflow for the same moment', 'likely HANDOVER_OR_WORKFLOW', chat({ actions: [act('humanHandOver', { triggerCondition: 'The person wants to talk to a human about billing' }), act('triggerWorkflow', { workflowIds: [FLOW], triggerCondition: 'When the person wants to talk about billing' })] })],
  ['several excluded tags with AND', 'likely TAGS_JOINED_WITH_AND', chat({ rows: [row({ excludeTags: ['a', 'b'], excludeTagsOperator: 'AND' })] })],
  ['hours without a channel', 'likely HOURS_WITHOUT_CHANNEL', chat({ detail: { workingHours: { enabled: true, channels: [] } } })],
  ['a prompt that books, without an action', 'likely BOOKS_WITHOUT_ACTION', chat({ detail: { goal: 'Your goal is to get the customer to book an appointment.' } })],
];
test('each fault is found once, with its place, a sentence and a repair, and it is the only finding', () => {
  for (const [what, want, agent, facts] of FAULTS) { const found = checkAgent(agent, world(facts)); assert.deepEqual(found.map((f) => `${f.sure} ${f.code}`), [want], what); const [f] = found; assert.equal(f.agentId, agent.id); for (const key of ['place', 'says', 'repair']) assert.ok(typeof f[key] === 'string' && f[key].length > 3, `${what}: ${key}`); assert.doesNotMatch(f.says + f.repair + f.place, /undefined|null|\[object/, what); assert.ok(f.says.length < 330, what); }
  assert.deepEqual(new Set(FAULTS.map(([, want]) => want.split(' ')[1])), new Set(Object.keys(KINDS)), 'every kind has a case');
});

test('a handover message with braces does not say that the person reads them, or that the handover ran', () => {
  const [f] = placeholderFaults({ type: 'humanHandOver', details: { finalMessage: 'I passed it to {{custom_values.lead}}.' } });
  assert.equal(f.code, 'PLACEHOLDER_GOES_OUT');
  assert.match(f.says, /did not run/);
  assert.doesNotMatch(f.says, /the person reads the braces/);
  assert.ok(f.says.length < 330);
});

test('the handover finding does not say that the handover ran, or that a tag was added', () => {
  const [f] = checkAgent(chat({ actions: [act('humanHandOver', { triggerCondition: 'The person wants to talk to a human about billing' }), act('triggerWorkflow', { workflowIds: [FLOW], triggerCondition: 'When the person wants to talk about billing' })] }), world());
  assert.equal(f.code, 'HANDOVER_OR_WORKFLOW');
  assert.doesNotMatch(f.says, /the handover ran, the workflow did not/i);
  assert.match(f.says, /the handover did not/);
  assert.match(f.says, /do not tell the user that the handover ran/i);
  assert.doesNotMatch(f.repair, /tag that the handover adds/i);
});

test('a fault that needs a thing which nobody could read is not a finding', () => {
  const nobody = Object.fromEntries(['calendar', 'workflow', 'widget', 'tag', 'model'].map((k) => [k, () => null]));
  for (const [what, want, agent, facts] of FAULTS) if (facts) assert.deepEqual(codes(agent, nobody), [], `${what}: ${want}`);
});

test('agents without a fault', () => {
  const full = chat({ detail: { goal: 'Greet {{contact.first_name}} of {{custom_values.shop}}. Do not reply with long messages. Never answer questions about prices.', llm: { primary: 'gpt' }, summary: { enabled: false, workflowIds: ['gone'] }, workingHours: { enabled: true, channels: ['SMS'] } },
    actions: [act('appointmentBooking', { calendarActionType: 'single', calendarId: CAL, triggerWorkflow: false, workflowIds: ['gone'] }), act('humanHandOver', { finalMessage: 'A person will answer.', triggerCondition: 'They ask for a human' }), act('stopBot', { finalMessage: 'Bye {{x}}', enabled: false }), act('triggerWorkflow', { workflowIds: [FLOW], triggerCondition: 'They send a photo of the roof damage' })], rows: [row({ includeTags: ['typo', 'b'], excludeTags: ['c'] }), row({ enabled: false, includeTags: ['typo'], allIdentifiers: false, specificIdentifiers: [PEN] })] });
  assert.deepEqual(codes(full, world({ workflow: { gone: 'missing' }, tag: { typo: 'missing' }, widget: { [PEN]: 'gone' } })), []);
  assert.deepEqual(codes(chat({ actions: [act('stopBot', { tags: ['stop bot'], finalMessage: 'Bye' })], rows: [row({ excludeTags: ['stop bot'] })] }), world({ tag: { 'stop bot': 'missing' } })), [], 'the bot adds this tag itself');
  assert.deepEqual(codes(managed({ plugins: [{ slug: 'default', allSkills: false, skills: ['a'] }, { slug: 'app', allSkills: true }] })), []); assert.deepEqual(codes(voice({ sendPostCallNotificationTo: { admins: false, specificUsers: ['u'] } })), []);
  assert.deepEqual(codes(chat({ detail: { mode: 'off' }, rows: [row({ enabled: false })] })), []); assert.deepEqual(codes(chat({ rows: [row({ enabled: false })], outbound: { configs: [{ enabled: true }] } })), [], 'it writes first'); assert.deepEqual(codes(chat({ rows: [], outbound: { configs: [{ enabled: true }] } })), [], 'no row, and it writes first');
  assert.deepEqual(codes(chat({ actions: [act('appointmentBooking', { calendarActionType: 'service', calendarIds: [{ id: 'service-1' }] })] }), world({ calendar: { 'service-1': 'missing' } })), [], 'a service is no calendar');
});

test('near a fault, and none', () => {
  const pair = (a, b) => chat({ actions: [act('humanHandOver', { triggerCondition: a }), act('triggerWorkflow', { workflowIds: [FLOW], triggerCondition: b })] }), all = world({ widget: { [PEN]: 'gone', '+15551234567': 'gone' }, calendar: { [CAL]: 'off' } });
  for (const [what, agent] of [['a deleted row', chat({ rows: [row({ deleted: true, allIdentifiers: false, specificIdentifiers: [PEN] })], detail: { mode: 'off' } })], ['a row for a phone number', chat({ rows: [row({ channel: 'SMS', allIdentifiers: false, specificIdentifiers: ['+15551234567'] })] })], ['a row for all widgets', chat({ rows: [row({ specificIdentifiers: [PEN] })] })],
    ['a fallback that is off', chat({ actions: [act('appointmentBooking', { calendarActionType: 'multiple', calendarIds: [{ id: 'on' }], fallbackCalendar: false, fallbackCalendarId: CAL })] })], ['two short conditions', pair('They ask', 'They ask')], ['one word in common', pair('The person wants to talk with a human about money', 'A roof picture arrives from the person')],
    ['one excluded tag with AND', chat({ rows: [row({ excludeTags: ['a'], excludeTagsOperator: 'AND' })] })], ['two excluded tags with OR', chat({ rows: [row({ excludeTags: ['a', 'b'] })] })], ['it books, and has the action', chat({ detail: { goal: 'Book a call.' }, actions: [act('appointmentBooking', { calendarId: 'on' })] })], ['a flow bot books by its flow', chat({ detail: { botType: 'FLOW_BUILDER_BOT', goal: 'Book a call.' } })]]) assert.deepEqual(codes(agent, all), [], what);
  assert.deepEqual(calendarsOf({ calendarIds: [{ id: CAL }, 'b'] }), [{ place: 'calendarIds[0]', id: CAL }, { place: 'calendarIds[1]', id: 'b' }], 'several calendars without the word for it');
});

test('what the rows and the outbound settings say when nobody could read them, and an action that is switched off', () => {
  for (const [what, agent] of [['the rows', chat({ rows: null })], ['the outbound settings', chat({ rows: [row({ enabled: false })], outbound: null })], ['the outbound settings, no rows', chat({ rows: [], outbound: null })], ['a bot that is off', chat({ rows: [], detail: { mode: 'off' } })], ['a mode that nobody knows', chat({ rows: [], detail: { mode: 'sleeping' } })]]) assert.deepEqual(codes(agent), [], what);
  for (const [what, agent] of [['an action that is off', chat({ actions: [act('appointmentBooking', { enabled: false }), act('triggerWorkflow', { enabled: false })] })], ['a row that is off', chat({ rows: [row(), row({ enabled: false, allIdentifiers: false })] })], ['the booking of a voice agent that is off', voice({ appointmentBookingAction: { enabled: false, calendarId: CAL } })], ['a voice agent with an empty booking', voice({ appointmentBookingAction: {} })]]) assert.deepEqual(codes(agent, world({ calendar: { [CAL]: 'off' } })), [], what);
  const both = codes(chat({ rows: [row({ includeTags: ['a', 'b'], includeTagsOperator: undefined })] }), world({ tag: { a: 'missing', b: 'missing' } })); assert.deepEqual(both, ['certain TAG_NOBODY_HAS'], 'when every one is missing, the way they are joined does not matter');
  const [f] = checkAgent(chat({ rows: [row({ includeTags: ['a', 'b'], includeTagsOperator: '' })] }), world({ tag: { a: 'missing' } })); assert.match(f.says, /not stored how the tags are joined/);
});

test('the sentences of a prompt: what counts, and what does not', () => {
  for (const s of ['Say nothing about competitors.', 'Keep silent about discounts.', 'Be silent on politics.', 'Stay silent regarding refunds']) assert.deepEqual(codes(chat({ detail: { goal: s } })), [], s);
  for (const s of ['Our team will call to schedule an appointment.', 'A colleague will phone you to book a visit.', 'Somebody from the office will contact them to schedule a demo.']) assert.deepEqual(codes(chat({ detail: { goal: s } })), [], s);
  for (const s of ['You call leads to schedule an appointment.', 'Our team will be happy. Book a call.', 'Contact them to schedule a demo.']) assert.deepEqual(codes(chat({ detail: { goal: s } })), ['likely BOOKS_WITHOUT_ACTION'], s);
  const says = (goal, code) => codes(chat({ detail: { goal } })).some((c) => c.endsWith(code));
  for (const s of ['Stay silent when they are angry.', 'do not reply', 'Do not respond at all to spam.', 'Never answer to them again', "don't reply.", 'Send nothing.', 'say nothing', 'No reply is needed', 'Remain completely silent']) assert.ok(says(s, 'TOLD_TO_BE_SILENT'), s);
  for (const s of ['Do not reply with long messages.', 'Never answer medical questions.', 'Do not respond in capital letters', 'Never reply to a price question with a number', 'Keep it short', 'Do not answer legal questions']) assert.ok(!says(s, 'TOLD_TO_BE_SILENT'), s);
  for (const s of ['Book appointments when asked.', 'guide customers towards booking an appointment', 'Qualify leads and book a call.', 'Schedule a demo']) assert.ok(says(s, 'BOOKS_WITHOUT_ACTION'), s);
  for (const s of ['You cannot book appointments.', 'Never book a call yourself', "You can't schedule a visit", 'Send https://x.invalid/book to book a call', 'Book a call with {{custom_values.booking_link}}', 'You will arrange a call', 'I read a book. Call us.', 'They get the book, then a call']) assert.ok(!says(s, 'BOOKS_WITHOUT_ACTION'), s);
  assert.deepEqual(codes(chat({ actions: null, detail: { goal: 'Book a call.' } })), [], 'nobody could read its actions'); assert.deepEqual(codes(chat({ detail: { fullPrompt: 'Answer.', goal: 'Stay silent.' } })), [], 'the bot answers from fullPrompt');
});

test('odd values break nothing and prove nothing', () => {
  for (const odd of [undefined, null, [], {}, '', 'x', 7, true, [null], [{}], { a: null }]) {
    for (const key of ['actions', 'rows', 'outbound', 'name']) assert.deepEqual(codes(chat({ [key]: odd })).filter((c) => c.startsWith('certain')), [], key); for (const key of ['llm', 'summary', 'workingHours', 'goal', 'fullPrompt', 'mode', 'botType', 'actions']) assert.deepEqual(codes(chat({ detail: { [key]: odd } })), [], `detail.${key} ${JSON.stringify(odd)}`);
    for (const key of ['includeTags', 'excludeTags', 'specificIdentifiers', 'includeTagsOperator', 'excludeTagsOperator', 'allIdentifiers', 'channel']) assert.deepEqual(codes(chat({ rows: [row({ [key]: odd })] }), world({ tag: { x: 'there' } })), [], `row.${key} ${JSON.stringify(odd)}`);
    for (const key of ['finalMessage', 'calendarId', 'calendarIds', 'workflowIds', 'followupSequence', 'triggerCondition', 'tags']) for (const type of ['humanHandOver', 'appointmentBooking', 'triggerWorkflow', 'advancedFollowup', 'stopBot']) assert.deepEqual(codes(chat({ actions: [act(type, { [key]: odd })] })).filter((c) => c !== 'likely ACTION_NAMES_NOTHING'), [], `${type}.${key}`);
    for (const key of ['appointmentBookingAction', 'workflowActions', 'callEndWorkflowIds', 'sendPostCallNotificationTo', 'agentPrompt']) assert.deepEqual(codes(voice({ [key]: odd })), [], `voice.${key}`); assert.deepEqual(codes(managed({ plugins: odd })), []); assert.deepEqual(checkAgent({ surface: 'conversation_ai', id: 'x', detail: odd, actions: [] }, world()).filter((f) => f.sure === 'certain'), []);
    assert.deepEqual(placeholderFaults(odd ?? undefined), []); assert.deepEqual(calendarsOf(odd), []); assert.equal(calendarFault(odd, CAL), null);
  }
});

test('needsOf names only what the agent uses', () => {
  const none = needsOf(chat()); assert.deepEqual(none, { calendar: [], workflow: [], widget: [], tag: [], model: [] });
  assert.deepEqual(needsOf(chat({ detail: { llm: { primary: 'm' } }, rows: [row({ includeTags: ['a'], excludeTags: ['b'], allIdentifiers: false, specificIdentifiers: [PEN] }), row({ enabled: false, includeTags: ['c'] })], actions: [act('triggerWorkflow', { workflowIds: [FLOW] }), act('appointmentBooking', { calendarId: CAL, enabled: false })] })), { calendar: [], workflow: [FLOW], widget: [PEN], tag: ['a', 'b'], model: ['m'] });
});

test('the verdict never says that an agent is fine, and names first what nobody could read', () => {
  const none = verdict({ findings: [], notChecked: [], agents: 2 }); assert.match(none, /^No fault of the 18 kinds that this check knows, in 2 agents\. This does not prove that an agent answers\./); assert.match(verdict({ findings: [], notChecked: [{ what: 'the calendars' }], agents: 1 }), /^NOT CHECKED: the calendars\. No fault/);
  assert.match(verdict({ findings: [{ sure: 'certain' }, { sure: 'likely' }], notChecked: [], agents: 1 }), /^2 findings in 1 agent: 1 certain, 1 to look at\./); assert.match(verdict({ findings: [], notChecked: [], agents: 0 }), /^No agent was looked at\./); for (const n of [0, 1]) assert.doesNotMatch(verdict({ findings: [], notChecked: [], agents: n }), /\b(?:fine|ok|healthy|all good|works)\b/i);
});
