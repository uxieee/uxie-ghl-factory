// The name of a sitting with the AI Studio builder or with the AI of the email editor (bl-1726): the caller makes it up, or an answer gave it. It opens nothing, and both chats want it.
// So raw_request may send it: a plain uuid, in the body of these two requests only. HighLevel names a talk of the email editor with 20 letters and digits (live 30 December 2026), so that form goes to the email editor too. Every other session stays refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containsSecrets } from '../core/errors.mjs';

const ID = '6b2ec1ff-6cdc-4e2f-81f6-000000000001', STUDIO = `/vibe-ai/projects/${ID}/chat`, MAIL = '/email-ai/chat', TALK = '2W4Y6vA8cD0eF2gH4jK6', ask = (o = {}) => ({ locationId: 'TestAccount000000001', method: 'POST', path: STUDIO, body: { message: 'One page', session_id: ID, thread_id: 'main' }, confirm: true, ...o });
test('a plain uuid goes through in the two chats, under both spellings', () => {
  for (const x of [ask(), ask({ method: 'post' }), ask({ path: `${STUDIO}?alt_type=location` }), ask({ body: { message: 'x', sessionId: ID } }), ask({ path: MAIL, body: { query: 'x', sessionId: ID } }), ask({ path: MAIL, body: { query: 'x', session_id: ID.toUpperCase() } }), ask({ path: MAIL, body: { query: 'x', sessionId: TALK } }), ask({ path: `${MAIL}?x=1`, body: { query: 'x', session_id: TALK } })]) assert.equal(containsSecrets(x), false, JSON.stringify(x));
});
test('another request, another place or another shape is refused as before', () => {
  for (const x of [
    { body: { session_id: ID } }, { session_id: ID }, ask({ session_id: ID }), ask({ method: 'PUT' }), ask({ method: undefined }), ask({ path: `/vibe-ai/projects/${ID}/chat/cancel` }), ask({ path: `/vibe-ai/projects/${ID}/secrets` }), ask({ path: '/email-ai/chat/session' }), ask({ path: '/email-ai/chatter' }), ask({ path: `/x${MAIL}` }), ask({ path: `/contacts/?next=${MAIL}` }), ask({ path: `/vibe-ai/projects/a/b/chat` }), ask({ path: `https://example.com${MAIL}` }),
    ask({ body: { session_id: 'main' } }), ask({ body: { session_id: `${ID}x` } }), ask({ body: { session_id: ` ${ID}` } }), ask({ body: { session_id: `${ID}\n` } }), ask({ body: { session_id: ID.replaceAll('-', '') } }), ask({ body: { session_id: [ID] } }), ask({ body: { session_id: { a: ID } } }), ask({ body: { session_id: ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXg'].join('.') } }), ask({ body: [{ session_id: ID }] }), ask({ body: { client_state: { session_id: ID } } }),
    // The name of an email talk goes to the email editor alone, in exactly its form.
    ask({ body: { message: 'x', session_id: TALK } }), ask({ path: MAIL, method: 'GET', body: { sessionId: TALK } }), ask({ path: '/email-ai/chat/session', body: { sessionId: TALK } }), ask({ path: MAIL, body: { session: TALK } }), ask({ path: MAIL, body: { state: { sessionId: TALK } } }),
    ...[`${TALK}x`, TALK.slice(1), ` ${TALK}`, `${TALK}\n`, `${TALK.slice(1)}-`, `${TALK.slice(1)}_`, `${TALK.slice(1)}.`, `${TALK.slice(1)}=`, `${TALK.slice(1)}+`, `${TALK}.${TALK}`, TALK + TALK, [TALK], { a: TALK }, `Bearer ${TALK}`, `AKIA${TALK.slice(4)}`, `ASIA${TALK.slice(4)}`].map((sessionId) => ask({ path: MAIL, body: { query: 'x', sessionId } })),
    ask({ body: { session: ID } }), ask({ body: { session_token: ID } }), ask({ body: { session_id: ID, token: ID } }), ask({ body: { session_id: ID, message: `password: ${ID}` } }), ask({ body: { session_id: ID, sessionId: 'abc' } }),
  ]) assert.equal(containsSecrets(x), true, JSON.stringify(x));
});
