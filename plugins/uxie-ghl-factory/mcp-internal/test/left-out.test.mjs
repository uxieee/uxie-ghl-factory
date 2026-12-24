// bl-1606: HighLevel's read of a chat bot got a new key (builtWithAi), our save sent it back, and HighLevel refused every change of every bot. It was
// the fourth such key. A key that only the read put there is left out, and the save goes out once more; the answer says it. A key that somebody
// named stays a refusal. The keys of RECORD are those of the live read of 2026-12-24; every value is made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { leavingOut } from '../core/left-out.mjs';
import { refusedKeys } from '../core/refused-fields.mjs';
import { TOOLS } from './helpers/tools.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const LOC = 'LocMadeUp00000000001', BOT = 'BotMadeUp00000000001';
const RECORD = () => ({ id: BOT, name: 'Desk', mode: 'off', waitTime: 2, waitTimeUnit: 'seconds', sleepEnabled: false, sleepOnManualMessage: false, sleepOnWorkflowMessage: false, sleepTime: 2, sleepTimeUnit: 'hours', emailSettings: {}, actions: [],
  autoPilotMaxMessages: 75, channels: ['SMS'], fullPrompt: '## Goal\n\nAnswer.', employeeType: 'employee', locationId: LOC, botType: 'PROMPT_BASED_BOT', botSubType: null, steps: [], errors: [], knowledgeBaseIds: [], knowledgeBaseTriggers: [],
  respondToImages: false, respondToAudio: false, isObjectiveBuilderEnabled: false, cancelEnabled: false, rescheduleEnabled: false, llm: { primary: 'model-a' }, aiResponseLengthEnabled: false,
  summary: { enabled: false, inactivity: { value: 15, unit: 'minutes' }, minimumMessages: 3, workflowIds: [], emailNotifications: { admins: false, allUsers: false, contactAssignedUser: false, customEmail: '' } }, workingHours: null, builtWithAi: false, traceId: 't' });
const MODELS = { models: [{ value: 'model-a', label: 'Model A', costTier: 1, default: true }, { value: 'model-b', label: 'Model B', costTier: 2 }] };

/** Every place of `key` in a body, in the words of HighLevel. */
const places = (node, keys, at = '') => (Array.isArray(node) ? node.flatMap((v, i) => places(v, keys, `${at}${i}.`)) : node && typeof node === 'object' ? Object.entries(node).flatMap(([k, v]) => (keys.includes(k) ? [`${at}property ${k} should not exist`] : places(v, keys, `${at}${k}.`))) : []);
const refuse = (message, status = 422) => ({ ok: false, status, json: { statusCode: status, message, error: 'Unprocessable Entity' } });
const yes = (json, status = 200) => ({ ok: true, status, json: structuredClone(json) });

/** HighLevel with one chat bot: its save refuses the keys that it does not know, and merges the others. */
function botWorld({ more = {}, unknown = [], also = [], status = 422, refusals = Infinity, moves = {} } = {}) {
  let stored = { ...RECORD(), ...more }, left = refusals; const puts = [];
  const READ_ONLY = ['id', 'name', 'traceId', 'employeeType', 'errors', 'steps', 'workingHours', 'builtWithAi', ...unknown];
  const call = async (method, path, body) => {
    if (path.includes('/employees/models')) return yes(MODELS);
    if (method === 'GET') return yes(stored);
    assert.equal(method, 'PUT', path); puts.push(structuredClone(body));
    const wrong = left > 0 ? [...places(body, READ_ONLY), ...also] : []; if (wrong.length) { left -= 1; return refuse(wrong, status); }
    const { employeeName, actions, ...rest } = body; stored = { ...stored, ...rest, ...moves, name: employeeName ?? stored.name }; return yes(stored);
  };
  const run = (spec, more_ = {}) => tool('update_convai_agent').handler({ locationId: LOC, agentId: BOT, spec, confirm: true, ...more_ }, { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, uid: 'u', call }) });
  return { run, puts, now: () => stored };
}

test('each kind of change of a chat bot goes through with the read of 2026-12-24, in one save', async () => {
  for (const spec of [{ name: 'Front desk' }, { mode: 'suggestive' }, { fullPrompt: '## Goal\n\nAnswer in one line.' }, { llm: { primary: 'model-b' } }, { respondToImages: true }, { summary: { minimumMessages: 5 } }]) {
    const w = botWorld(), r = await w.run(spec), what = JSON.stringify(spec);
    if (r.code === 'SEND_CLASS_ACK_REQUIRED') continue;
    assert.equal(r.ok, true, `${what} ${JSON.stringify(r).slice(0, 600)}`); assert.equal(w.puts.length, 1, what); assert.equal('builtWithAi' in w.puts[0], false); assert.equal('leftOut' in r.data, false, 'nothing was left out');
  }
});

test('a change that sends only what is named meets no such key at all: one save', async () => {
  const w = botWorld({ more: { madeWith: 'wizard', k1: 1, k2: 1, k3: 1, ownerId: 'x1' }, unknown: ['madeWith', 'k1', 'k2', 'k3', 'ownerId'] }), r = await w.run({ respondToImages: true });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.deepEqual(Object.keys(w.puts[0]).sort(), ['locationId', 'respondToImages']); assert.equal(w.puts.length, 1); assert.equal('leftOut' in r.data, false);
});

// The rest is about a save of the whole record, so it names a field that nobody has seen to go alone.
test('the next such key: left out, one more save, and one line in the answer', async () => {
  const w = botWorld({ more: { madeWith: 'wizard' }, unknown: ['madeWith'] }), r = await w.run({ respondToAudio: true });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(w.puts.length, 2); assert.equal(w.puts[0].madeWith, 'wizard'); const { madeWith, ...rest } = w.puts[0]; assert.deepEqual(w.puts[1], rest, 'nothing else differs');
  assert.match(r.data.leftOut, /`madeWith`.*its save refuses that key.*without it; the stored value is the same as before\.$/); assert.equal(w.now().respondToAudio, true);
});

test('the stored value is gone or another one after such a save: the answer says so, with both values', async () => {
  const w = botWorld({ more: { madeWith: 'wizard' }, unknown: ['madeWith'], moves: { madeWith: null } }), r = await w.run({ respondToAudio: true });
  assert.equal(r.code, 'AGENT_COLLATERAL_CHANGED'); assert.match(r.data.leftOut, /`madeWith` read "wizard" before and reads null now\. Tell the user\./);
});

test('no second save: a key that the caller named, more than three keys, another fault beside it, another status', async () => {
  const named = botWorld({ unknown: ['respondToAudio'] }), a = await named.run({ respondToAudio: true }); assert.equal(a.ok, false); assert.equal(named.puts.length, 1, 'named'); assert.match(a.detail, /respondToAudio should not exist/); assert.equal('leftOut' in a.data, false);
  const set = botWorld({ unknown: ['actions'] }), b = await set.run({ respondToAudio: true }); assert.equal(b.ok, false); assert.equal(set.puts.length, 1, 'the tool sets actions itself');
  const alike = botWorld({ unknown: ['respondToAudio'] }); assert.equal((await alike.run({ respondToAudio: false, name: 'Other' })).ok, false); assert.equal(alike.puts.length, 1, 'named with the value that is stored');
  const place = botWorld({ unknown: ['locationId'] }); assert.equal((await place.run({ respondToAudio: true })).ok, false); assert.equal(place.puts.length, 1, 'the account is what the tool sets');
  const four = { k1: 1, k2: 1, k3: 1, k4: 1 }, many = botWorld({ more: four, unknown: Object.keys(four) }), c = await many.run({ respondToAudio: true }); assert.equal(c.ok, false); assert.equal(many.puts.length, 1, 'four keys');
  const { k4, ...three } = four, few = botWorld({ more: three, unknown: Object.keys(three) }); assert.equal((await few.run({ respondToAudio: true })).ok, true, 'three keys'); assert.equal(few.puts.length, 2);
  const both = botWorld({ more: { madeWith: 1 }, unknown: ['madeWith', 'respondToAudio'] }), e = await both.run({ respondToAudio: true }); assert.equal(e.ok, false); assert.equal(both.puts.length, 1, 'only one of the two came from the read');
  const inside = botWorld({ more: { summary: { ...RECORD().summary, madeWith: 1 } }, unknown: ['madeWith'] }); assert.equal((await inside.run({ respondToAudio: true })).ok, false); assert.equal(inside.puts.length, 1, 'inside an object that is replaced whole');
  for (const key of ['id2Id', 'ownerId', 'partnerIds']) { const w = botWorld({ more: { [key]: 'x1' }, unknown: [key] }); assert.equal((await w.run({ respondToAudio: true })).ok, false); assert.equal(w.puts.length, 1, `an id: ${key}`); }
  const beside = botWorld({ more: { madeWith: 1 }, unknown: ['madeWith'], also: ['waitTime must be a number'] }), d = await beside.run({ respondToAudio: true }); assert.equal(d.ok, false); assert.equal(beside.puts.length, 1, 'another fault');
  for (const status of [400, 500]) { const w = botWorld({ more: { madeWith: 1 }, unknown: ['madeWith'], status }); assert.equal((await w.run({ respondToAudio: true })).ok, false); assert.equal(w.puts.length, 1, String(status)); }
});

test('refused again after that: the second refusal stands, no third save, and the answer names the key that was left out', async () => {
  let n = 0; const puts = [], gw = { call: async (method, path, body) => { if (method === 'GET') return yes(path.includes('models') ? MODELS : { ...RECORD(), k1: 1, k2: 1 }); puts.push(body); n += 1; return refuse([`property k${n} should not exist`]); } };
  const r = await tool('update_convai_agent').handler({ locationId: LOC, agentId: BOT, spec: { respondToAudio: true }, confirm: true }, { state: {}, sleep: async () => {}, makeGw: () => gw });
  assert.equal(r.ok, false); assert.equal(puts.length, 2); assert.match(r.detail, /k2 should not exist/); assert.match(r.data.leftOut, /`k1`/);
});

test('the parser gives keys only when the refusal says nothing else', () => {
  assert.deepEqual(refusedKeys({ message: ['property a should not exist', 'rows.0.property b should not exist'] }), ['a', 'rows.0.b']); assert.deepEqual(refusedKeys({ message: 'property a should not exist,property b should not exist' }), ['a', 'b']);
  for (const json of [{ message: ['property a should not exist', 'b must be a string'] }, { message: 'Not found' }, { message: ['property a should not exist', 'something else'] }, {}, null, 'text']) assert.deepEqual(refusedKeys(json), []);
});

test('the rules of the helper: the value of the read, a place that was read, the names, the addresses, ids and lists', async () => {
  const world = (refused) => { const sent = []; return { sent, gw: { loc: 'L', call: async (m, p, b) => { if (m === 'GET') return yes({ q: 1, n: 'x' }); sent.push(b); return sent.length === 1 ? refuse(refused) : yes({}); } } }; };
  const w1 = world(['property q should not exist']), save = leavingOut(w1.gw, {}); assert.equal(save.gw.loc, 'L'); const read = (await save.gw.call('GET', '/t/1?x=1')).json; await save.gw.call('PUT', '/t/1', { ...read, n: 'y' });
  assert.deepEqual(w1.sent[1], { n: 'y' }); assert.match(save.said().leftOut, /`q`.*without it\.$/, 'nobody read it again'); await save.gw.call('GET', '/t/1'); assert.match(save.said().leftOut, /the same as before/); assert.deepEqual(leavingOut(w1.gw, {}).said(), {});
  for (const [what, body, options, key = 'a'] of [['another value than the read one', { a: 2 }, { read: { a: 1 } }], ['not in the read', { a: 1 }, { read: { b: 1 } }], ['nothing was read', { a: 1 }, {}], ['named', { a: 1 }, { read: { a: 1 }, named: ['a'] }], ['another address', { a: 1 }, { read: { a: 1 }, on: /\/other$/ }],
    ['an id', { _id: 1 }, { read: { _id: 1 } }, '_id'], ['the id of a user', { userId: 'u' }, { read: { userId: 'u' } }, 'userId'], ['a key of a row', { rows: [{ a: 1 }] }, { read: { rows: [{ a: 1 }] } }, 'rows.0.a']]) {
    const w = world([key.includes('.') ? 'rows.0.property a should not exist' : `property ${key} should not exist`]); await leavingOut(w.gw, options).gw.call('PUT', '/t/1', body); assert.equal(w.sent.length, 1, what);
  }
});

// ---- the other tools that send back what they read ----
const ID = 'thing000000000000001', ID24 = '7a'.repeat(12);
/** A store with one object behind `reads`; every body that holds addedKey is refused, a second one is laid over the object by `save`. */
function world({ reads, save }) {
  const sent = [];
  const call = async (method, path, body) => {
    const p = path.split('?')[0];
    if (method === 'GET') { const r = Object.entries(reads).find(([k]) => k === p); return r ? yes(r[1]()) : yes({}); }
    sent.push({ method, path: p, body: structuredClone(body) }); const wrong = places(body, ['addedKey']); if (wrong.length) return refuse(wrong);
    save(body, p, method); return yes({ id: ID });
  };
  return { sent, deps: { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, uid: 'u', call }) } };
}
const CASES = {
  update_schedule: () => { const o = { id: ID24, locationId: LOC, name: 'Hours', timezone: 'Europe/London', rules: [{ type: 'wday', day: 'monday', intervals: [{ from: '09:00', to: '17:00' }] }], calendarIds: [], addedKey: 'x' };
    return { args: { scheduleId: ID24, patch: { name: 'New hours' } }, reads: { [`/calendars/schedules/${ID24}`]: () => ({ schedule: o }) }, save: (b) => { o.name = b.name; } }; },
  set_calendar_view_preferences: () => { const o = { locationId: LOC, userId: ID, calendarFilters: { meetings: { activeView: 'calendar' } }, addedKey: true };
    return { args: { userId: ID, patch: { activeView: 'list' } }, reads: { [`/calendars/user-settings/${LOC}/${ID}/features`]: () => o }, save: (b) => { o.calendarFilters = b.calendarFilters; } }; },
  update_service_price: () => { const o = { _id: ID24, locationId: LOC, name: 'Cut', addedKey: 1, variants: [{ variantId: 'v1', payment: { amount: 10 } }] };
    return { args: { serviceId: ID24, variantIndex: 0, amount: 12 }, reads: { [`/calendars/services/${ID24}`]: () => ({ service: o }) }, save: (b) => { o.variants[0].payment.amount = b.variants[0].payment.amount; } }; },
  update_blog_post: () => { const o = { _id: ID, title: 'Post', locationId: LOC, blogId: 'Site1', status: 'DRAFT', rawHTML: '<p>x</p>', addedKey: 1 };
    return { args: { postId: ID, expectedName: 'Post', title: 'New' }, reads: { [`/blogs/posts/${ID}`]: () => ({ data: { blogPost: o } }), '/funnels/funnel/blog/list/': () => ({ data: [{ _id: 'Site1', name: 'Blog' }], count: 1 }) }, save: (b) => { o.title = b.title; } }; },
  upsert_blog_taxonomy: () => { const o = { _id: ID, label: 'Cat', locationId: LOC, urlSlug: 'cat', canonicalLink: '', addedKey: 1 };
    return { args: { kind: 'category', id: ID, expectedName: 'Cat', name: 'News' }, reads: { '/blogs/categories': () => ({ categories: [o], count: 1 }) }, save: (b) => { o.label = b.label; } }; },
};
for (const [name, make] of Object.entries(CASES)) test(`${name}: a key that only the read holds does not stop the save`, async () => {
  const { args, reads, save } = make(), w = world({ reads, save }), r = await tool(name).handler({ locationId: LOC, ...args, confirm: true }, w.deps);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(w.sent.length, 2, JSON.stringify(w.sent).slice(0, 700)); assert.match(JSON.stringify(w.sent.at(-2).body), /addedKey/); assert.doesNotMatch(JSON.stringify(w.sent.at(-1).body), /addedKey/);
  assert.match(r.data.leftOut, /addedKey`, but its save refuses (?:that key|those keys).*the stored value is the same as before\.$/); assert.doesNotMatch(JSON.stringify(r.data), /"applied":false|not-applied/);
});

test('build_course: a lesson with an embed and a published offer are saved a second time, whole; a new key of the read does not stop them', async () => {
  const posts = new Map(), offers = new Map(); let n = 0; const sent = [];
  const call = async (method, path, body) => {
    const p = path.split('?')[0].replace(/^.*\/membership\/locations\/[^/]+/, ''), id = p.split('/').pop();
    if (method === 'PUT') { sent.push({ p, body: structuredClone(body) }); const wrong = places(body, ['addedKey', 'products']); if (wrong.length) return refuse(wrong); Object.assign(posts.get(id) ?? offers.get(id) ?? {}, body); return yes({}); }
    if (method === 'POST') { const row = { id: `made${n += 1}`, ...body, addedKey: false }; if (p === '/posts') posts.set(row.id, row); if (p === '/offers') offers.set(row.id, { ...row, products: [] }); return yes(row, 201); }
    return posts.has(id) ? yes(posts.get(id)) : offers.has(id) ? yes(offers.get(id)) : yes({});
  };
  const r = await tool('build_course').handler({ locationId: LOC, confirm: true, spec: { course: { title: 'C' }, offer: { type: 'free', publish: true }, chapters: [{ title: 'Ch', lessons: [{ title: 'L', embed: { src: 'https://example.invalid/v' } }] }] } }, { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, uid: 'u', call }) });
  const to = (kind) => sent.filter((s) => s.p.startsWith(`/${kind}/`)); assert.equal(to('posts').length, 2, JSON.stringify(r).slice(0, 600)); assert.equal(to('offers').length, 2); assert.equal(to('offers')[1].body.visibility, 'published'); assert.ok(to('posts')[1].body.embedJson); assert.match(r.data.leftOut, /addedKey/);
});

test('the view of a user: a save without the user or the account never goes out', async () => {
  for (const key of ['userId', 'locationId']) { const sent = [], o = { locationId: LOC, userId: ID, calendarFilters: { meetings: { activeView: 'calendar' } } }; const call = async (m, p, b) => { if (m === 'GET') return yes(o); sent.push(b); return refuse([`property ${key} should not exist`]); };
    const r = await tool('set_calendar_view_preferences').handler({ locationId: LOC, userId: ID, patch: { activeView: 'list' }, confirm: true }, { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, call }) }); assert.equal(r.ok, false); assert.equal(sent.length, 1, key); assert.equal(sent[0].userId, ID); }
});

test('where a key that is left out can change who gets a message or what a page shows, the refusal stays: only these files use the helper', () => {
  const dir = new URL('../core/', import.meta.url), users = readdirSync(dir).filter((f) => f.endsWith('.mjs') && /leavingOut\(/.test(readFileSync(new URL(f, dir), 'utf8'))); assert.deepEqual(users.sort(), ['blog-tools.mjs', 'calendar-tools.mjs', 'left-out.mjs', 'tools.mjs']);
  const code = readFileSync(new URL('tools.mjs', dir), 'utf8'); assert.equal(code.match(/leavingOut\(/g).length, 2, 'in tools.mjs: the chat bot and the course build');
});
