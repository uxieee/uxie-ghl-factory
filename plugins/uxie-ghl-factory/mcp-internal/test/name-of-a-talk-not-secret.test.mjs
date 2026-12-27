// The name of a talk with HighLevel's assistant for workflows (bl-1716): v3-<workflow>-<account>, under the key sessionId. It opens nothing, so raw_request may send it. Every other session stays refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containsSecrets } from '../core/errors.mjs';

const FLOW = '6b2ec1ff-6cdc-4e2f-81f6-000000000001', PLACE = 'TestAccount000000001', NAME = `v3-${FLOW}-${PLACE}`;
test('the name of a talk goes through, at any depth, and so does the rest of the request', () => { for (const x of [{ sessionId: NAME }, { body: { sessionId: NAME, message: 'hello' } }, { body: { session_id: NAME } }]) assert.equal(containsSecrets(x), false, JSON.stringify(x)); });
test('every other session, and this form under another key, is refused as before', () => {
  for (const x of [{ sessionId: 'abc' }, { sessionId: `v3-${FLOW}` }, { sessionId: `v3-${FLOW}-${PLACE}x` }, { sessionId: ` ${NAME}` }, { sessionId: `${NAME}\n` }, { sessionId: NAME.toUpperCase() }, { sessionId: [NAME, 'x'] }, { sessionId: { name: NAME, key: 'x' } }, { sessionToken: NAME }, { session: NAME }, { cookie: NAME }, { sessionId: NAME, password: 'x1' }]) assert.equal(containsSecrets(x), true, JSON.stringify(x));
});
