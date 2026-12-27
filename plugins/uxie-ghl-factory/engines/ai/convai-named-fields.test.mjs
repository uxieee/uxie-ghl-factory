// update_convai_agent on a prompt bot: a field that was seen to go alone goes alone. For any other field the whole record goes, as before.
// Live 2026-12-24 (projects/plugin-next, run look-bot-fields-fb9s): each field alone with a new value, read before and after.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileConvaiUpdateFromRecord, rulesThatGo, SENT_ALONE } from './convai-compiler.mjs';
import { executeAgentUpdate } from './driver.mjs';

const AT = { agentId: 'A1', locationId: 'L1' };
const BOT = (over = {}) => ({ id: 'A1', locationId: 'L1', name: 'Bot', botType: 'PROMPT_BASED_BOT', botSubType: 'x', mode: 'off', channels: ['SMS'], autoPilotMaxMessages: 20, waitTime: 2, waitTimeUnit: 'seconds',
  fullPrompt: '## Goal\n\nold', llm: { primary: 'model-a', secondary: 'model-b' }, summary: {}, emailSettings: {}, actions: [{ id: 'x1', type: 'stopBot' }], knowledgeBaseIds: ['k1'], knowledgeBaseTriggers: [], respondToImages: false,
  aiResponseLengthEnabled: false, employeeType: 'x', errors: [], steps: [], builtWithAi: false, ...over });
const OLD = (over = {}) => { const { fullPrompt, ...r } = BOT({ goal: 'g', personality: 'p', instructions: 'i', ...over }); return r; };
const plan = (spec, record = BOT(), more = {}) => compileConvaiUpdateFromRecord(record, spec, { ...AT, ...more });
const THREE = ['goal', 'personality', 'instructions'];

test('a field that was seen to go alone goes alone: no other field, no actions, no key that only the read has', () => {
  for (const [spec, body] of [[{ name: 'New' }, { employeeName: 'New' }], [{ autoPilotMaxMessages: 9 }, { autoPilotMaxMessages: 9 }], [{ wait: { value: 5 } }, { waitTime: 5 }], [{ wait: { value: 5, unit: 'seconds' } }, { waitTime: 5, waitTimeUnit: 'seconds' }],
    [{ fullPrompt: '## Goal\n\nnew' }, { fullPrompt: '## Goal\n\nnew' }], [{ respondToImages: true }, { respondToImages: true }], [{ businessName: 'Shop' }, { businessName: 'Shop' }], [{ mode: 'suggestive' }, { mode: 'suggestive' }], [{ name: 'New', autoPilotMaxMessages: 9 }, { employeeName: 'New', autoPilotMaxMessages: 9 }],
    [{ sleep: { enabled: true, onManualMessage: true, onWorkflowMessage: true, time: 3, timeUnit: 'minutes' } }, { sleepEnabled: true, sleepOnManualMessage: true, sleepOnWorkflowMessage: true, sleepTime: 3, sleepTimeUnit: 'minutes' }]]) {
    const p = plan(spec, BOT({ newKeyOfTheRead: 1 })); assert.deepEqual(p.body, { locationId: 'L1', ...body }); assert.equal(p.isAlone, true);
  }
  for (const k of THREE) assert.deepEqual(plan({ [k]: 'new' }, OLD()).body, { locationId: 'L1', [k]: 'new' }, `${k} of a bot of the old kind`);
  const s = plan({ summary: { minimumMessages: 5 } }).body; assert.deepEqual(Object.keys(s), ['locationId', 'summary']); assert.deepEqual(Object.keys(s.summary).sort(), ['emailNotifications', 'enabled', 'inactivity', 'minimumMessages', 'workflowIds'], 'the summary goes whole');
});

test('one field beside it that nobody has looked at, and the whole record goes, as before', () => {
  for (const spec of [{ channels: ['IG'] }, { mode: 'off', name: 'New', channels: ['SMS', 'IG'] }, { knowledgeBaseIds: ['k2'] }, { respondToAudio: true }, { outboundDisclaimer: { enabled: false, style: 'concise' } }, { responseLength: 'concise' }]) {
    const p = plan(spec); assert.equal(p.isAlone, false, JSON.stringify(spec)); assert.equal(p.body.autoPilotMaxMessages, 20); assert.deepEqual(p.body.llm, { primary: 'model-a', secondary: 'model-b' }); assert.equal(p.body.actions, null);
  }
  for (const k of ['channels', 'botType', 'knowledgeBaseIds', 'knowledgeBaseTriggers', 'respondToAudio', 'outboundOpeningMessage', 'outboundDisclaimer', 'richElementSettings', 'isObjectiveBuilderEnabled', 'objectiveBuilderWorkflowId', 'responseLength', 'aiResponseLengthEnabled', 'actions']) assert.equal(SENT_ALONE.has(k), false, k);
});

test('another kind of bot gets the whole record, as before', () => {
  for (const botType of ['FLOW_BUILDER_BOT', 'FORM_BASED_BOT', undefined, 'A_NEW_KIND']) { const p = plan({ autoPilotMaxMessages: 9 }, OLD({ botType })); assert.equal(p.isAlone, false, botType); assert.equal(p.body.mode, 'off'); assert.equal(p.body.actions, null); }
});

test('every field that the read holds and this change does not name is compared, also what is empty or not there', () => {
  const p = plan({ name: 'New' }); for (const k of ['mode', 'channels', 'autoPilotMaxMessages', 'llm', 'summary', 'emailSettings', 'actions', 'knowledgeBaseIds', 'fullPrompt', 'botSubType', ...THREE]) assert.ok(p.collateralKeys.includes(k), k);
  for (const k of ['employeeName', 'name', 'id', 'locationId', 'errors', 'steps', 'builtWithAi', 'employeeType']) assert.equal(p.collateralKeys.includes(k), false, k); assert.deepEqual(p.writeOnlyKeys, []);
  for (const record of [OLD({ goal: 'g', personality: undefined, instructions: undefined }), BOT()]) for (const k of THREE) assert.ok(plan({ respondToAudio: true }, record).collateralKeys.includes(k), k);
  assert.equal(plan({ goal: 'new' }, OLD()).collateralKeys.includes('goal'), false);
});

test('fullPrompt goes only when it changes: a save that holds it lets HighLevel fill the three old texts', () => {
  const whole = plan({ respondToAudio: true }); assert.equal('fullPrompt' in whole.body, false); assert.ok(whole.collateralKeys.includes('fullPrompt')); assert.equal(whole.promptOwner, 'fullPrompt');
  const same = plan({ fullPrompt: '## Goal\n\nold', name: 'New' }); assert.deepEqual(same.body, { locationId: 'L1', employeeName: 'New' }); assert.ok(same.collateralKeys.includes('fullPrompt')); assert.equal(same.isEmpty, false);
  assert.equal(plan({ respondToAudio: true, fullPrompt: 'new' }).body.fullPrompt, 'new'); assert.equal(plan({ fullPrompt: '## Goal\n\nold' }).isEmpty, true); assert.equal(plan({ name: 'New' }).isEmpty, false);
});

test('one model named, and the other one of the bot goes with it (bl-1609)', () => {
  assert.deepEqual(plan({ llm: { primary: 'model-c' } }).body, { locationId: 'L1', llm: { primary: 'model-c', secondary: 'model-b' } }); assert.deepEqual(plan({ llm: { secondary: 'model-c' } }).body.llm, { primary: 'model-a', secondary: 'model-c' });
  assert.deepEqual(plan({ llm: { primary: 'model-b', secondary: 'model-a' } }).body.llm, { primary: 'model-b', secondary: 'model-a' }); assert.deepEqual(plan({ llm: { primary: 'model-c' } }, BOT({ llm: undefined })).body.llm, { primary: 'model-c' });
  assert.deepEqual(plan({ respondToAudio: true, llm: { primary: 'model-c' } }).body.llm, { primary: 'model-c', secondary: 'model-b' }, 'in the whole record too');
  assert.throws(() => plan({ llm: { primary: 'model-b' } }), (e) => e.code === 'SCHEMA' && /model-b is already the second model of this bot.*llm\.secondary too/s.test(e.message)); assert.throws(() => plan({ llm: { secondary: 'model-a' } }), /already the first model of this bot.*llm\.primary too/s);
  assert.deepEqual(plan({ llm: { primary: 'model-c' } }, BOT(), { gone: ['model-b'] }).body.llm, { primary: 'model-c' }, 'one that HighLevel does not offer any more is not sent back');
  const whole = plan({ respondToAudio: true }, BOT(), { gone: ['model-b'] }); assert.equal('llm' in whole.body, false); assert.equal(whole.collateralKeys.includes('llm'), false); assert.equal(plan({ name: 'New' }, BOT(), { gone: ['model-b'] }).collateralKeys.includes('llm'), false);
});

test('the same on a flow bot and a form bot, in their whole record', async () => {
  for (const botType of ['FLOW_BUILDER_BOT', 'FORM_BASED_BOT']) {
    const bot = OLD({ botType, brandId: 'b1' }), p = plan({ llm: { primary: 'model-c' } }, bot); assert.deepEqual(p.body.llm, { primary: 'model-c', secondary: 'model-b' }, botType); assert.equal(p.isAlone, false); assert.equal(p.body.mode, 'off'); assert.deepEqual(plan({ llm: { secondary: 'model-c' } }, bot).body.llm, { primary: 'model-a', secondary: 'model-c' });
    assert.deepEqual(plan({ llm: { secondary: null } }, bot).body.llm, { primary: 'model-a' }); assert.throws(() => plan({ llm: { primary: 'model-b' } }, bot), /already the second model of this bot/); assert.deepEqual(plan({ llm: { primary: 'model-c' } }, bot, { gone: ['model-b'] }).body.llm, { primary: 'model-c' });
    const lost = await save({ llm: { primary: 'model-c' } }, { llm: { primary: 'model-c' } }, bot); assert.equal(lost.code, 'AGENT_VERIFY_MISMATCH', 'HighLevel dropped the second one'); assert.deepEqual(lost.verification.mismatches, ['llm.secondary']);
    const stays = await save({ llm: { secondary: null } }, {}, bot); assert.equal(stays.code, 'AGENT_VERIFY_MISMATCH', 'HighLevel kept what should go'); assert.equal((await save({ llm: { primary: 'model-c' } }, { llm: { primary: 'model-c', secondary: 'model-b' } }, bot)).ok, true);
    const { llm, ...silent } = bot; assert.equal((await save({ llm: { primary: 'model-c' } }, {}, silent)).ok, true, 'a read that never showed models says nothing about them');
  }
});

test('secondary null takes the second model away; no first model is no bot', () => {
  const p = plan({ llm: { secondary: null } }); assert.deepEqual(p.body, { locationId: 'L1', llm: { primary: 'model-a' } }); assert.deepEqual(plan({ llm: { primary: 'model-b', secondary: null } }).body.llm, { primary: 'model-b' });
  for (const llm of [{ primary: null }, { primary: '' }, { secondary: '' }, { secondary: 5 }]) assert.throws(() => plan({ llm }), (e) => e.code === 'SCHEMA', JSON.stringify(llm));
});

test('an empty text on a bot of the old kind is refused where a text stands: HighLevel answers ok and keeps it', () => {
  for (const spec of [{ personality: '' }, { goal: 'new', personality: '  \n'.trim() }]) assert.throws(() => plan(spec, OLD()), (e) => e.code === 'SCHEMA' && /ignores an empty text in \[personality\]: it answers ok and keeps the old one.*Nothing was sent/s.test(e.message));
  const p = plan({ goal: 'new', personality: '' }, OLD({ personality: undefined })); assert.deepEqual(p.body, { locationId: 'L1', goal: 'new' }); assert.ok(p.collateralKeys.includes('personality'), 'nothing stands there, so nothing is sent, and it is compared');
  assert.equal(plan({ personality: '' }, OLD({ personality: undefined })).isEmpty, true); assert.equal(plan({ personality: '' }, OLD({ botType: 'FLOW_BUILDER_BOT' })).body.personality, '', 'a flow bot as before');
});

test('the style of the answer and its switch go together', () => {
  const p = plan({ responseLength: 'concise' }); assert.equal(p.body.responseLength, 'concise'); assert.equal(p.body.aiResponseLengthEnabled, true);
  assert.throws(() => plan({ aiResponseLengthEnabled: true }), (e) => e.code === 'SCHEMA' && /only together with a length.*responseLength.*concise, balanced, detailed/s.test(e.message));
  const kept = plan({ aiResponseLengthEnabled: true }, BOT({ responseLength: 'balanced' })); assert.equal(kept.body.responseLength, 'balanced'); assert.equal(plan({ aiResponseLengthEnabled: false }).body.aiResponseLengthEnabled, false);
  assert.throws(() => plan({ aiResponseLengthEnabled: false, responseLength: 'detailed' }), (e) => e.code === 'SCHEMA' && /stores no responseLength while its switch is off/.test(e.message));
  assert.equal(plan({ aiResponseLengthEnabled: false, responseLength: 'detailed' }, OLD({ botType: 'FLOW_BUILDER_BOT' })).body.responseLength, 'detailed', 'a flow bot as before');
});

/** One save, and the record as `then` leaves it. */
const save = (spec, then, record = BOT()) => { const p = plan(spec, record), names = Object.keys(p.body).filter((k) => !p.collateralKeys.includes(k) && !p.writeOnlyKeys.includes(k)), after = JSON.parse(JSON.stringify({ ...record, ...then }));
  return executeAgentUpdate({ plan: { update: p, collateralKeys: p.collateralKeys, before: record, expected: Object.fromEntries(names.map((k) => [k, p.body[k]])), mustShow: p.mustShow, mustBeGone: p.mustBeGone, isAlone: p.isAlone }, gw: { call: async (method) => ({ ok: true, status: 200, json: method === 'GET' ? after : {} }) } }); };

test('a named field that the read after the save does not show is not stored, and not "done"', async () => {
  assert.equal((await save({ businessName: 'Shop' }, { businessName: 'Shop' })).ok, true); const gone = await save({ businessName: 'Shop' }, {}); assert.equal(gone.code, 'AGENT_VERIFY_MISMATCH'); assert.deepEqual(gone.verification.mismatches, ['businessName']); assert.deepEqual(gone.verification.unverified, []);
  const half = await save({ llm: { primary: 'model-c' } }, { llm: { primary: 'model-c' } }); assert.equal(half.code, 'AGENT_VERIFY_MISMATCH'); assert.deepEqual(half.verification.mismatches, ['llm.secondary']);
  assert.equal((await save({ responseLength: 'concise' }, { aiResponseLengthEnabled: true, responseLength: 'concise' })).ok, true); assert.deepEqual((await save({ responseLength: 'concise' }, { aiResponseLengthEnabled: true })).verification.mismatches, ['responseLength']);
  const hidden = await save({ objectiveBuilderWorkflowId: 'w1' }, {}); assert.equal(hidden.ok, true, 'a field that the read was never seen to show stays "not verified"'); assert.deepEqual(hidden.verification.unverified, ['objectiveBuilderWorkflowId']);
});

test('a key that one read holds and the other does not: nothing is set, so nothing has changed', async () => {
  const base = BOT({ sleepOnManualMessage: false, knowledgeBaseIds: [], respondToAudio: false }), without = { sleepOnManualMessage: undefined, knowledgeBaseIds: undefined, emailSettings: undefined, respondToAudio: null };
  assert.equal((await save({ name: 'New' }, { name: 'New', ...without }, base)).ok, true); assert.equal((await save({ name: 'New' }, { name: 'New', sleepOnManualMessage: false }, BOT())).ok, true);
  for (const [key, was] of [['sleepOnManualMessage', true], ['knowledgeBaseIds', ['k1']], ['emailSettings', { a: 1 }], ['businessName', 'Shop']]) { const r = await save({ name: 'New' }, { name: 'New', [key]: undefined }, BOT({ [key]: was })); assert.deepEqual(r.collateral.changed.map((c) => c.key), [key], 'what was set, and is not shown any more, is told'); }
  assert.equal((await save({ name: 'New' }, { name: 'New', respondToImages: true })).code, 'AGENT_COLLATERAL_CHANGED'); assert.equal((await save({ name: 'New' }, { name: 'New', knowledgeBaseTriggers: false })).code, 'AGENT_COLLATERAL_CHANGED', 'two values that are there are compared as they are');
});

test('a named value that says "nothing" and is not shown is no fault: the summary without its empty lists', async () => {
  const stored = { enabled: false, inactivity: { value: 15, unit: 'minutes' }, minimumMessages: 5, workflowIds: [], emailNotifications: { admins: false, allUsers: false } };
  const r = await save({ summary: { minimumMessages: 5 } }, { summary: stored }); assert.equal(r.ok, true, JSON.stringify(r.verification)); assert.ok(r.verification.unverified.includes('summary.emailNotifications.specificUsers'));
  assert.equal((await save({ sleep: { onManualMessage: false } }, {}, BOT({ sleepOnManualMessage: true }))).code, 'AGENT_VERIFY_MISMATCH'); assert.equal((await save({ sleep: { onManualMessage: false } }, { sleepOnManualMessage: undefined }, BOT({ sleepOnManualMessage: true }))).ok, true);
  const { minimumMessages, ...lost } = stored; assert.deepEqual((await save({ summary: { minimumMessages: 5 } }, { summary: lost })).verification.mismatches, ['summary.minimumMessages']);
});

test('when only the named fields went out, another change came from somebody else, and the answer says so', async () => {
  const r = await save({ name: 'New' }, { name: 'New', channels: ['SMS', 'IG'] }); assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); assert.match(r.detail, /^What you named is stored\. This save sent nothing else, but 1 other field reads differently after it: channels \["SMS"\] -> \["SMS","IG"\]\. HighLevel or another person changed it\.$/);
  const actions = await save({ name: 'New' }, { name: 'New', actions: [] }); assert.equal(actions.code, 'AGENT_COLLATERAL_CHANGED'); assert.deepEqual(actions.collateral.changed.map((c) => c.key), ['actions']);
  const both = await save({ name: 'New' }, { name: 'Old', channels: [] }); assert.doesNotMatch(both.detail, /is stored/); const whole = await save({ respondToAudio: true }, { respondToAudio: true, channels: [] }); assert.match(whole.detail, /it was not asked to touch/);
});

test('a new rule about knowledge gets its id and its place in the row by itself; a rule that stands there keeps its id (bl-1713)', () => {
  const rule = { mode: 'custom', knowledgeBaseIds: ['k1'], triggerCondition: 'When they ask for a price' }, two = { mode: 'custom', knowledgeBaseIds: ['k2'], triggerCondition: 'When they ask for the way' }, of = (spec, stored = []) => plan({ knowledgeBaseTriggers: spec }, BOT({ knowledgeBaseTriggers: stored })).body.knowledgeBaseTriggers;
  const [a, b] = of([rule, two]); for (const x of [a, b]) assert.match(x.id, /^kbt_\d{13}_[a-z0-9]{7}$/); assert.notEqual(a.id, b.id); assert.deepEqual([a.priority, b.priority], [1, 2]); assert.deepEqual({ ...a, id: 0, priority: 0 }, { ...rule, id: 0, priority: 0 });
  assert.deepEqual(of([rule, two]), [a, b], 'the preview and the write send the same body'); assert.deepEqual(of([two, rule], [{ ...rule, id: 'kbt_1_old', priority: 1 }]).map((x) => [x.id === 'kbt_1_old', x.priority]), [[false, 1], [true, 2]]); assert.equal(of([{ ...rule, id: 'kbt_mine' }])[0].id, 'kbt_mine'); assert.deepEqual(of([]), []);
  assert.deepEqual(plan({ channels: ['IG'] }, BOT({ knowledgeBaseTriggers: [{ ...rule, id: 'kbt_1_old', priority: 1 }] })).body.knowledgeBaseTriggers, [{ ...rule, id: 'kbt_1_old', priority: 1 }], 'what nobody named stays as it is');
});

test('two equal new rules do not share one stored id, and the rules that go are named', () => {
  const rule = { mode: 'custom', knowledgeBaseIds: ['k1'], triggerCondition: 'price' }, old = { ...rule, id: 'kbt_1_old', priority: 1 }, other = { mode: 'all', knowledgeBaseIds: [], triggerCondition: 'way', id: 'kbt_2_old', priority: 2 };
  const of = (spec, stored) => plan({ knowledgeBaseTriggers: spec }, BOT({ knowledgeBaseTriggers: stored })).body.knowledgeBaseTriggers;
  for (const two of [of([rule, rule], [old]), of([rule, { ...rule, id: 'kbt_1_old' }], [old])]) { assert.equal(new Set(two.map((x) => x.id)).size, 2); assert.ok(two.some((x) => x.id === 'kbt_1_old')); }
  assert.deepEqual(rulesThatGo([old, other], of([rule], [old, other])).map((x) => x.id), ['kbt_2_old']); assert.deepEqual(rulesThatGo([old, other], of([], [old, other])).length, 2); assert.deepEqual(rulesThatGo(undefined, []), []);
});
