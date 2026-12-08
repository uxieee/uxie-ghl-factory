import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeConversationTools } from '../core/conversations-tools.mjs';
import { z } from 'zod';

const SERVICES = 'https://services.leadconnectorhq.com';
function setup({ chat = true, lost = false, loc = 'LOC1' } = {}) {
  const calls = []; const messages = []; let exists = chat;
  const makeGw = () => ({ async call(method, path, body, opts) {
    assert.equal(opts.base, SERVICES); calls.push({ method, path, body });
    const url = path.split('?')[0]; const okr = (json) => ({ ok: true, status: 201, json });
    if (url === '/conversations/internal/check') return okr({ success: true, conversation: exists ? { id: 'CH1', locationId: loc } : null });
    if (method === 'POST' && url === '/conversations/internal') { exists = true; if (!lost) messages.push({ id: 'M1', body: body.body }); return okr({ conversationId: 'CH1', messageId: 'M1' }); }
    if (method === 'GET' && url === '/conversations/CH1/messages') return okr({ messages: { messages } });
    throw new Error(`unexpected ${method} ${url}`);
  } });
  const tool = makeConversationTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f() }).find((t) => t.name === 'manage_internal_chat');
  return { run: (a) => tool.handler({ locationId: 'LOC1', userIds: ['U1'], confirm: false, ...a }, { state: {}, sleep: async () => {}, makeGw }), sends: () => calls.filter((c) => c.path === '/conversations/internal'), calls };
}

test('find looks up the chat for the staff users and sends nothing', async () => {
  const a = setup(); const f = (await a.run({ action: 'find' })).data; assert.equal(f.conversationId, 'CH1');
  assert.match(f.note, /POST.*may create an empty chat/);
  assert.deepEqual(a.calls, [{ method: 'POST', path: '/conversations/internal/check', body: { userIds: ['U1'], locationId: 'LOC1' } }]);
  assert.equal((await setup({ chat: false }).run({ action: 'find' })).data.conversationId, null);
});

test('send previews every recipient and the text, and sends nothing', async () => {
  const a = setup(); const r = await a.run({ action: 'send', userIds: ['U1', 'U2', 'U1'], text: 'hello' });
  assert.equal(r.data.preview, true); assert.deepEqual(r.data.recipients, ['U1', 'U2']); assert.equal(r.data.text, 'hello');
  assert.match(r.data.note, /cannot be deleted/); assert.deepEqual(a.calls, [], 'a preview makes no call: the check may create a chat');
});

test('send with confirm posts once and reads the message back', async () => {
  const a = setup({ chat: false }); const r = await a.run({ action: 'send', text: 'hello', confirm: true });
  assert.deepEqual(a.sends().map((c) => c.body), [{ body: 'hello', locationId: 'LOC1', userIds: ['U1'], subject: '', attachments: [] }]);
  assert.deepEqual(r.data, { applied: true, conversationId: 'CH1', messageId: 'M1' });
});

test('a message that cannot be read back is not applied and is never re-sent', async () => {
  const a = setup({ lost: true }); const r = await a.run({ action: 'send', text: 'hello', confirm: true });
  assert.equal(r.data.applied, false); assert.match(r.data.note, /do not send again/i); assert.equal(a.sends().length, 1);
});

test('nothing is sent with no text, no users, a bad id or a chat of another sub-account', async () => {
  for (const [opts, args] of [[{}, { text: '  ' }], [{}, { userIds: [], text: 'x' }], [{}, { userIds: ['a/b'], text: 'x' }], [{ loc: 'OTHER' }, { text: 'x' }]]) {
    const a = setup(opts); const r = await a.run({ action: 'send', confirm: true, ...args });
    assert.equal(r.ok, false, JSON.stringify([opts, args])); assert.equal(a.sends().length, 0);
  }
});

// The live 201 shapes are not recorded (only the status was kept), so the id is read from every plausible place.
test('the chat id is found as a string or an object, and looked up again when the send answer has none', async () => {
  for (const conversation of ['CH1', { id: 'CH1' }, { _id: 'CH1' }, { conversationId: 'CH1' }]) {
    let sent = false;
    const makeGw = () => ({ async call(method, path, body) {
      if (path === '/conversations/internal/check') return { ok: true, json: { success: true, conversation: sent ? conversation : null } };
      if (path === '/conversations/internal') { sent = true; return { ok: true, json: { success: true } }; }
      assert.equal(path, '/conversations/CH1/messages');
      return { ok: true, json: { messages: { messages: [{ id: 'M1', body: 'hello' }] } } };
    } });
    const tool = makeConversationTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f() }).find((t) => t.name === 'manage_internal_chat');
    const r = await tool.handler({ locationId: 'LOC1', userIds: ['U1'], action: 'send', text: 'hello', confirm: true }, { state: {}, sleep: async () => {}, makeGw });
    assert.deepEqual(r.data, { applied: true, conversationId: 'CH1', messageId: null }, JSON.stringify(conversation));
  }
});
