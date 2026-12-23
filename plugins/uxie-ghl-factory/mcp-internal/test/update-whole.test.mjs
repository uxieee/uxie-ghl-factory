// One save that changes only what the caller names. The fake HighLevel here REPLACES what a save does not name, or merges it: both are real, and
// a test with a merging one alone hid the loss of a text for months (bl-1579).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planWhole, updateAnswer, updateWhole } from '../core/update-whole.mjs';

const LIVE = { how: 'live', on: '2026-12-23', saw: 'made up for this test' };
const T = {
  'PUT /things/{id}': { save: 'replaces', proof: LIVE, read: { path: '/things/{id}', one: 'thing' }, keys: ['name', 'text', 'picks', 'look', 'tags'], names: { picks: 'options' }, fixed: ['id', 'key'], keeps: ['size'], follows: ['turn'] },
  'PUT /lists/{loc}/rows/{id}': { save: 'replaces', proof: LIVE, read: { path: '/lists/{loc}/rows', rows: 'rows' }, keys: ['name', 'text'], fixed: ['id'] },
  'PATCH /merging/{id}': { save: 'merges', proof: LIVE, read: { path: '/merging/{id}', one: 'thing' }, keys: ['name', 'text', 'look'], fixed: ['id'] },
  'PUT /dark/{id}': { save: 'unknown', proof: { how: 'none' }, read: { path: '/dark/{id}', one: 'thing' }, fixed: ['id'] },
  'PUT /dim/{id}': { save: 'unknown', proof: { how: 'none' }, read: { path: '/dim/{id}', one: 'thing' }, keys: ['name', 'text'], fixed: ['id'] },
  'PUT /blind/{id}': { save: 'replaces', proof: LIVE, read: { path: '/blind/{id}', one: 'thing' }, fixed: ['id'] },
  'PUT /picky/{id}': { save: 'replaces', proof: LIVE, read: { path: '/picky/{id}', one: 'thing' }, keys: ['name'], refuse: (stored) => (stored.kind === 'boxes' ? { why: 'HighLevel answers 400 to a new name for this kind', instead: 'Change it in the app.' } : null) },
};
const THING = () => ({ id: 'x1', key: 'k.first', name: 'Size', text: 'For example M', picks: ['S', 'M'], look: { color: 'red', bold: true }, tags: [], turn: 1, dateUpdated: 't0' });
/** merges: keep what the body leaves out. after: change the stored object after the write. reads: what the reads answer, by number. */
function server(row = THING(), { merges = false, after = () => {}, answer = {}, apply = true, list = false } = {}) {
  let stored = structuredClone(row); const calls = []; let gets = 0;
  return { calls, stored: () => stored, sent: () => calls.filter((c) => c.method !== 'GET').map((c) => c.body), call: async (method, path, body, options) => {
    calls.push({ method, path, body, options });
    if (method === 'GET') { gets += 1; if (answer[gets]) return answer[gets]; return { ok: true, status: 200, json: { ...(list ? { rows: [{ id: 'other', name: 'Other' }, structuredClone(stored)] } : { thing: structuredClone(stored) }), traceId: `t${gets}` } }; }
    if (answer.write) return answer.write;
    const { options: picks, ...rest } = structuredClone(body);
    if (apply) stored = { ...(merges ? stored : { id: stored.id, key: stored.key, turn: stored.turn }), ...rest, ...(picks ? { picks } : {}), dateUpdated: 't1' };
    after(stored); return { ok: true, status: 200, json: {} };
  } };
}
const go = (s, change, { route = 'PUT /things/{id}', confirm = true, params = { id: 'x1', loc: 'L' }, ...more } = {}) => updateWhole({ gw: s, table: T, route, params, change, confirm, sleep: async () => {}, ...more });
const said = (r, more = {}) => updateAnswer(r, { what: 'the thing', next: { tool: 'read_thing', args: { id: 'x1' } }, data: { id: 'x1' }, ...more });
const stripped = ({ dateUpdated, ...r }) => r;

test('a route that replaces gets the whole object, with the names that the route wants, and nothing else changes', async () => {
  const s = server(), r = await go(s, { name: 'Shirt size' });
  assert.equal(r.answer, 'saved', JSON.stringify(r)); assert.deepEqual(s.sent(), [{ name: 'Shirt size', text: 'For example M', options: ['S', 'M'], look: { color: 'red', bold: true }, tags: [] }]);
  assert.deepEqual(stripped(s.stored()), stripped({ ...THING(), name: 'Shirt size' })); assert.deepEqual(r.plan.kept, ['text', 'picks', 'look', 'tags']);
  const a = said(r); assert.equal(a.ok, true); assert.deepEqual(a.data.applied, { name: 'Shirt size' });
});

test('a route that merges gets the change alone; a nested object goes whole', async () => {
  const s = server(THING(), { merges: true }), r = await go(s, { name: 'New', text: 'For example M', look: { bold: false } }, { route: 'PATCH /merging/{id}' });
  assert.equal(r.answer, 'saved'); assert.deepEqual(s.sent(), [{ name: 'New', look: { color: 'red', bold: false } }]); assert.deepEqual(stripped(s.stored()), stripped({ ...THING(), name: 'New', look: { color: 'red', bold: false } }));
});

test('a route that nobody knows: the whole object when the keys are known, else the change alone, and the preview says so', async () => {
  const s = server(); await go(s, { name: 'New' }, { route: 'PUT /dim/{id}' }); assert.deepEqual(s.sent(), [{ name: 'New', text: 'For example M' }]);
  const d = server(), p = await go(d, { name: 'New' }, { route: 'PUT /dark/{id}', confirm: false }); assert.equal(p.answer, 'preview'); assert.match(said(p).data.preview.note, /not known/); assert.deepEqual(d.sent(), []);
  const lost = await go(d, { name: 'New' }, { route: 'PUT /dark/{id}' }); assert.deepEqual(d.sent(), [{ name: 'New' }]); assert.equal(lost.answer, 'also-changed'); assert.deepEqual(Object.keys(lost.also), ['text', 'picks', 'look']);
  const bare = server({ ...THING(), text: null }); await go(bare, { name: 'New' }, { route: 'PUT /dim/{id}' }); assert.deepEqual(bare.sent(), [{ name: 'New' }], 'nothing stored, nothing sent');
  const kept = await go(server(THING(), { merges: true }), { name: 'New' }, { route: 'PUT /dark/{id}' }); assert.equal(kept.answer, 'saved');
});

test('a route that replaces, with keys that nobody knows, gets no save', async () => {
  const s = server(), r = await go(s, { name: 'New' }, { route: 'PUT /blind/{id}' }); assert.equal(r.answer, 'refused'); assert.deepEqual(s.sent(), []);
  const a = said(r); assert.equal(a.code, 'VALIDATION_FAILED'); assert.match(a.detail, /not known which fields/);
});

test('only null, "" or [] empties something, and the preview shows the old content', async () => {
  for (const [change, path, old] of [[{ text: '' }, 'text', 'For example M'], [{ text: null }, 'text', 'For example M'], [{ picks: [] }, 'picks', ['S', 'M']], [{ look: null }, 'look', { color: 'red', bold: true }], [{ look: { color: null } }, 'look.color', 'red']]) {
    const s = server(), p = await go(s, change, { confirm: false }); assert.deepEqual(p.plan.becomesEmpty, { [path]: old }, JSON.stringify(change));
    const r = await go(s, change); assert.equal(r.answer, 'saved', JSON.stringify([change, r]));
  }
  assert.deepEqual((await go(server(), { look: { color: null, size: null } }, { confirm: false })).plan.becomesEmpty, { 'look.color': 'red' });
  for (const change of [{ look: {} }, { text: undefined }, { tags: [] }, { tags: null }, { name: 'Size' }, {}]) { const s = server(), r = await go(s, change); assert.equal(r.answer, 'nothing', JSON.stringify(change)); assert.deepEqual(s.sent(), []); assert.equal(said(r).data.unchanged, true); }
});

test('what cannot be sent on a route that replaces is named before the save', async () => {
  const s = server({ ...THING(), folder: 'f1', size: 'L', note: '' }), p = await go(s, { name: 'New' }, { confirm: false }); assert.deepEqual(p.plan.notSent, ['folder']); assert.deepEqual(said(p).data.preview.notSent, ['folder']);
  assert.equal('notSent' in said(await go(server(), { name: 'New' }, { confirm: false })).data.preview, false);
  const r = await go(s, { name: 'New' }); assert.equal(r.answer, 'also-changed'); assert.deepEqual(r.also, { folder: { before: 'f1', now: null }, size: { before: 'L', now: null } }, 'a field that stayed in a live proof is compared all the same');
});

test('something else changed too: an error with the old and the new content, and no second save', async () => {
  const s = server(THING(), { after: (o) => { o.picks = ['S']; o.key = 'k.second'; } }), r = await go(s, { name: 'New' });
  assert.equal(r.answer, 'also-changed'); assert.deepEqual(r.also, { key: { before: 'k.first', now: 'k.second' }, picks: { before: ['S', 'M'], now: ['S'] } });
  const a = said(r); assert.equal(a.ok, false); assert.match(a.detail, /change is stored.*key, picks/); assert.deepEqual(a.data.before, { key: 'k.first', picks: ['S', 'M'] }); assert.deepEqual(a.data.now, { key: 'k.second', picks: ['S'] });
  assert.match(a.remediation, /ask the user before you put it back/i); assert.equal(s.sent().length, 1);
  const inside = await go(server(THING(), { after: (o) => { o.look = { bold: false }; } }), { look: { bold: false } }); assert.equal(inside.answer, 'also-changed'); assert.deepEqual(Object.keys(inside.also), ['look']);
});

test('times, keys that move by themselves and the trace id are no change; a new key is told, not an error', async () => {
  const r = await go(server(THING(), { after: (o) => { o.turn = 9; o.updatedAt = 'x'; o.lastUpdatedBy = { id: 'u' }; o.count = 1; o.text2 = ''; } }), { name: 'New' });
  assert.equal(r.answer, 'saved'); assert.deepEqual(r.added, ['count']); assert.deepEqual(said(r).data.alsoNew, ['count']);
  const empties = await go(server({ ...THING(), note: null }), { name: 'New' }); assert.equal(empties.answer, 'saved'); assert.equal('alsoNew' in said(empties).data, false);
  const filled = await go(server({ ...THING(), note: null }, { after: (o) => { o.note = 'x'; } }), { name: 'New', tags: ['a'] }); assert.equal(filled.answer, 'saved'); assert.deepEqual(filled.added, ['note'], 'what the caller filled is no news');
});

test('a read that fails, is empty, or does not hold the object: nothing is sent', async () => {
  const bad = [{ ok: false, status: 500, json: {} }, { ok: true, status: 200, json: null }, { ok: true, status: 200, json: { traceId: 't' } }, { ok: true, status: 200, json: { thing: null } }, { ok: true, status: 200, json: { thing: { id: 'y2', name: 'Other' } } }, { ok: true, status: 200, json: { thing: [] } }];
  for (const answer of bad) { const s = server(THING(), { answer: { 1: answer } }), r = await go(s, { name: 'New' }); assert.equal(r.answer, 'unread', JSON.stringify(answer)); assert.deepEqual(s.sent(), []); assert.equal(said(r).ok, false); assert.match(`${said(r).detail} ${said(r).remediation}`, /nothing was sent/i); }
  assert.match((await go(server(THING(), { answer: { 1: bad[1] } }), { name: 'New' })).why, /empty answer/);
  assert.match((await go(server(THING(), { answer: { 1: { ok: true, status: 200, json: { rows: null } } } }), { name: 'New' }, { route: 'PUT /lists/{loc}/rows/{id}' })).why, /without rows/);
  for (const json of [{ rows: [{ id: 'other' }] }, { rows: null }, { rows: [{ ...THING() }, { ...THING() }] }]) { const s = server(THING(), { answer: { 1: { ok: true, status: 200, json } } }), r = await go(s, { name: 'New' }, { route: 'PUT /lists/{loc}/rows/{id}' }); assert.equal(r.answer, 'unread', JSON.stringify(json)); assert.deepEqual(s.sent(), []); }
  assert.equal(said(await go(server(THING(), { answer: { 1: { ok: false, status: 401, json: {} } } }), { name: 'New' })).code, 'TOKEN_EXPIRED');
});

test('the object can stand in a list, and the ids go into both paths', async () => {
  const s = server(THING(), { list: true }), r = await go(s, { name: 'New' }, { route: 'PUT /lists/{loc}/rows/{id}', params: { loc: 'L 1', id: 'x1' }, options: { base: 'b' } });
  assert.equal(r.answer, 'also-changed'); assert.deepEqual(s.calls.map((c) => `${c.method} ${c.path}`).slice(0, 2), ['GET /lists/L%201/rows', 'PUT /lists/L%201/rows/x1']); assert.ok(s.calls.every((c) => c.options?.base === 'b'));
  await assert.rejects(() => go(server(), { name: 'New' }, { params: {} }), /id is missing/); await assert.rejects(() => go(server(), { name: 'New' }, { route: 'PUT /nowhere/{id}' }), /no row/);
});

test('an object that the caller has just read is not read again before the save', async () => {
  const s = server(), r = await go(s, { name: 'New' }, { before: THING() }); assert.equal(r.answer, 'saved'); assert.deepEqual(s.calls.map((c) => c.method), ['PUT', 'GET']);
});

test('HighLevel refuses the save: its answer comes back, and nothing is read or sent again', async () => {
  const s = server(THING(), { answer: { write: { ok: false, status: 422, json: { message: 'property look should not exist' } } } }), r = await go(s, { name: 'New' });
  assert.equal(r.answer, 'rejected'); assert.equal(said(r).ok, false); assert.match(JSON.stringify(said(r)), /should not exist/); assert.deepEqual(s.calls.map((c) => c.method), ['GET', 'PUT']);
});

test('what the caller takes away and a read still shows is not saved', async () => {
  const s = server({ ...THING(), picks: [{ id: 1, label: 'S', price: 5 }] }, { after: (o) => { o.picks = [{ id: 1, label: 'S', price: 5 }]; } });
  assert.notEqual((await go(s, { picks: [{ id: 1, label: 'S' }] })).answer, 'saved');
});

test('accepted is not applied: not saved, also when HighLevel moved the time; late reads are waited for; a failed read is unclear', async () => {
  for (const after of [() => {}, (o) => { o.dateUpdated = 't9'; }]) { const r = await go(server(THING(), { apply: false, after }), { name: 'New' }); assert.equal(r.answer, 'not-saved', JSON.stringify(r)); assert.equal(said(r).code, 'VERIFY_FAILED'); }
  const old = { ok: true, status: 200, json: { thing: THING() } }, late = await go(server(THING(), { answer: { 2: old, 3: old } }), { name: 'New' }); assert.equal(late.answer, 'saved'); assert.equal(said(late).data.readBacks, 3);
  const no = { ok: false, status: 500, json: {} }, r = await go(server(THING(), { answer: { 2: no, 3: no, 4: no, 5: no, 6: no } }), { name: 'New' }); assert.equal(r.answer, 'unclear'); const a = said(r); assert.equal(a.code, 'VERIFY_UNCLEAR'); assert.match(a.remediation, /read_thing/); assert.equal(a.data.answer, 'unclear');
  const waits = []; await go(server(THING(), { apply: false }), { name: 'New' }, { delays: [0, 7], sleep: async (ms) => { waits.push(ms); } }); assert.deepEqual(waits, [7]);
});

test('a case that never works is refused in the preview too, with the correct way; a key that the route does not take as well', async () => {
  for (const confirm of [true, false]) { const s = server({ id: 'x1', kind: 'boxes', name: 'A' }), r = await go(s, { name: 'B' }, { route: 'PUT /picky/{id}', confirm }); assert.match(said(r).detail, /the thing was not changed: HighLevel answers 400.*Nothing was sent/); assert.equal(said(r).remediation, 'Change it in the app.'); assert.deepEqual(s.sent(), []); }
  const r = await go(server(), { colour: 'x' }); assert.equal(r.answer, 'refused'); assert.match(said(r).detail, /colour/); assert.match(said(r).remediation, /name, text, picks, look, tags/);
});

test('a secret in the object is sent as it is, and no answer shows it', async () => {
  const secret = `Bearer eyJ${'a'.repeat(24)}.eyJ${'b'.repeat(24)}.${'c'.repeat(30)}`, row = { ...THING(), text: secret, folder: secret };
  const s = server(row), r = await go(s, { name: 'New' }); assert.equal(s.sent()[0].text, secret); assert.equal(r.answer, 'also-changed'); assert.doesNotMatch(JSON.stringify(said(r)), /eyJ/);
  for (const change of [{ text: 'Closed' }, { text: '' }]) assert.doesNotMatch(JSON.stringify(said(await go(server(row), change, { confirm: false }))), /eyJ/);
});

test('planWhole changes neither the stored object nor the change', () => {
  const before = THING(), change = { look: { bold: false } }; planWhole({ table: T, route: 'PUT /things/{id}', before, change }); assert.deepEqual(before, THING()); assert.deepEqual(change, { look: { bold: false } });
});
