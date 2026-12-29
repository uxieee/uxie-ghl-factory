import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n);
const SERVICES = 'https://services.leadconnectorhq.com';
const BACKEND = 'https://backend.leadconnectorhq.com';
const deps = (answers, calls = []) => ({ state: {}, makeGw: (o) => ({ call: async (method, path, body, opts) => {
  calls.push({ method, path, body, base: opts?.base, rail: o.rail });
  const hit = answers.find(([re]) => re.test(path));
  return hit ? { ok: (hit[2] ?? 200) < 300, status: hit[2] ?? 200, json: hit[1] } : { ok: false, status: 404, json: {} };
} }) });

test('search_messages posts the proven body to message-search on the ai rail and returns the threads', async () => {
  const calls = [];
  const res = await tool('search_messages').handler({ locationId: 'LOC1', text: 'hello there' },
    deps([[/message-search/, { conversations: [{ id: 'c1', contactId: 'k1', lastMessageBody: 'hello there', junk: 1 }], totalConversations: 1, totalMessages: 1 }, 201]], calls));
  assert.equal(res.ok, true);
  assert.deepEqual(calls, [{ method: 'POST', path: '/conversations/message-search', base: SERVICES, rail: 'ai', body: { locationId: 'LOC1', query: 'hello there', pageLimit: 20, sortDirection: 'desc' } }]);
  assert.equal(res.data.totalMessages, 1);
  assert.deepEqual(res.data.conversations, [{ id: 'c1', contactId: 'k1', lastMessageBody: 'hello there' }]);
});

test('search_messages says which conversation it found and which message matched', async () => {
  const row = { conversationId: 'cv1', contactId: 'k1', contactName: 'Ana', type: 'TYPE_PHONE', subject: 'Quote', starred: false, profilePhoto: null, participants: [{ id: 'u1' }],
    matchedMessage: { id: 'm1', messageId: 'm1', body: 'hello there', type: 'TYPE_SMS', createdAt: '2026-12-01T00:00:00Z', source: 'MESSAGE', junk: 1 } };
  const team = { conversationId: 'cv2', type: 'TYPE_INTERNAL_CHAT', matchedMessage: { snippet: 'hello', emailMessageId: 'e1' } };
  const res = await tool('search_messages').handler({ locationId: 'LOC1', text: 'hello' }, deps([[/message-search/, { conversations: [row, team, { id: 'cv3', matchedMessage: null }], totalConversations: 3 }, 201]]));
  assert.deepEqual(res.data.conversations, [
    { conversationId: 'cv1', contactId: 'k1', contactName: 'Ana', type: 'TYPE_PHONE', subject: 'Quote', matchedMessage: { id: 'm1', messageId: 'm1', body: 'hello there', type: 'TYPE_SMS', source: 'MESSAGE', createdAt: '2026-12-01T00:00:00Z' } },
    { conversationId: 'cv2', type: 'TYPE_INTERNAL_CHAT', matchedMessage: { emailMessageId: 'e1', snippet: 'hello' } },
    { id: 'cv3' }]);
});

test('search_messages cuts a long text of a matched message and says so', async () => {
  const res = await tool('search_messages').handler({ locationId: 'LOC1', text: 'a' }, deps([[/message-search/, { conversations: [
    { conversationId: 'cv1', matchedMessage: { id: 'm1', body: 'a'.repeat(501), snippet: 'b'.repeat(500) } }] }, 201]]));
  assert.deepEqual(res.data.conversations[0].matchedMessage, { id: 'm1', body: 'a'.repeat(500), snippet: 'b'.repeat(500), textCutAt: 500 });
});

test('search_messages: an answer with no conversations array is a failure, not zero matches', async () => {
  const res = await tool('search_messages').handler({ locationId: 'LOC1', text: 'x' }, deps([[/message-search/, { traceId: 't' }, 201]]));
  assert.equal(res.ok, false);
});

const SETTINGS = [
  [/sla-settings\/LOC1$/, { id: 's1', enabled: false }],
  [/sms\/usage$/, { currentLimit: 5, usedLimit: 1 }],
  [/custom-subtypes\?locationId=LOC1$/, { data: [{ id: 't1', name: 'News', channel: 'email', archived: false }] }],
  [/custom-views\?locationId=LOC1$/, [{ id: 'v1', name: 'Mine' }]],
  [/manual-actions\/LOC1\/search\?status=not_completed&page=next$/, { manualActions: [{ id: 'm1', contactId: 'k1' }], pagination: { hasNext: true, nextId: 'N2' } }],
];

test('read_conversation_settings reads each section on its own host with one GET each', async () => {
  const calls = [];
  const res = await tool('read_conversation_settings').handler({ locationId: 'LOC1' }, deps(SETTINGS, calls));
  assert.equal(res.ok, true);
  assert.equal(res.data.complete, true);
  assert.equal(calls.length, 5);
  assert.ok(calls.every((c) => c.method === 'GET'));
  assert.equal(calls.find((c) => /custom-subtypes/.test(c.path)).base, BACKEND);
  assert.equal(res.data.manualActions.nextCursor, 'N2');
  assert.equal(res.data.sla.enabled, false);
});

test('read_conversation_settings: only the asked sections, and the queue pages with cursor', async () => {
  const calls = [];
  await tool('read_conversation_settings').handler({ locationId: 'LOC1', sections: ['manualActions'], cursor: 'N2' }, deps([[/manual-actions/, { manualActions: [], pagination: { hasNext: false } }]], calls));
  assert.deepEqual(calls.map((c) => c.path), ['/conversations/manual-actions/LOC1/search?status=not_completed&page=next&cursor=N2']);
});

test('read_conversation_settings: a failed section is named and null, never empty', async () => {
  const res = await tool('read_conversation_settings').handler({ locationId: 'LOC1' }, deps(SETTINGS.filter(([re]) => !/custom-views/.test(re.source))));
  assert.equal(res.data.complete, false);
  assert.equal(res.data.savedViews, null);
  assert.equal(res.data.sources.savedViews, 'failed');
});

test('both tools refuse an id that is not plain before any call', async () => {
  for (const n of ['search_messages', 'read_conversation_settings']) {
    const calls = [];
    const res = await tool(n).handler({ locationId: '../x', text: 'a' }, deps([], calls));
    assert.equal(res.ok, false); assert.equal(calls.length, 0);
  }
});

// the real gateway refuses the ai rail on any host but services; a fake that ignores the rail hid that
test('no tool call asks the ai rail for the backend host', async () => {
  const calls = [];
  const d = deps(SETTINGS, calls);
  const make = d.makeGw;
  d.makeGw = (o) => { const gw = make(o); return { call: (m, p, b, opts) => { assert.ok(o.rail !== 'ai' || opts.base !== BACKEND, `ai rail asked for ${p}`); return gw.call(m, p, b, opts); } }; };
  const res = await tool('read_conversation_settings').handler({ locationId: 'LOC1' }, d);
  assert.equal(res.ok, true);
  assert.equal(res.data.complete, true);
});
