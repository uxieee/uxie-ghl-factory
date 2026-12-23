// A hidden secret is put back only where it came from. By its position alone it went into another row as soon as a row was added,
// removed or moved: the login of one header became the value of the next one, and the answer said ok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { restoreRedactedForValidation } from '../core/raw-request-guards.mjs';
import { REDACTED } from '../core/errors.mjs';

const step = (headers, more = {}) => ({ id: 's1', name: 'Hook', type: 'custom_webhook', attributes: { headers, ...more } });
const stored = [step([{ key: 'Authorization', value: 'login-one' }, { key: 'X-Hook-Secret', value: 'secret-two' }])];
const run = (headers, was = stored) => { const r = restoreRedactedForValidation([step(headers)], was); return { values: r.templates[0].attributes.headers.map((h) => h?.value ?? h), open: r.unresolved.map((u) => u.path) }; };

test('rows as they were: each secret goes back into its own row', () => {
  assert.deepEqual(run([{ key: 'Authorization', value: REDACTED }, { key: 'X-Hook-Secret', value: REDACTED }]), { values: ['login-one', 'secret-two'], open: [] });
});
test('a new row in front: no secret goes into another row', () => {
  assert.deepEqual(run([{ key: 'X-New', value: 'plain' }, { key: 'Authorization', value: REDACTED }, { key: 'X-Hook-Secret', value: REDACTED }]),
    { values: ['plain', REDACTED, REDACTED], open: ['attributes.headers.1.value', 'attributes.headers.2.value'] });
});
test('the first row removed, and two rows exchanged: nothing is put back', () => {
  assert.deepEqual(run([{ key: 'X-Hook-Secret', value: REDACTED }]).values, [REDACTED]);
  assert.deepEqual(run([{ key: 'X-Hook-Secret', value: REDACTED }, { key: 'Authorization', value: REDACTED }]).values, [REDACTED, REDACTED]);
});
test('a new row at the end leaves the rows before it alone', () => {
  assert.deepEqual(run([{ key: 'Authorization', value: REDACTED }, { key: 'X-Hook-Secret', value: REDACTED }, { key: 'X-New', value: 'plain' }]).values, ['login-one', 'secret-two', 'plain']);
});
test('a row that was renamed is another row', () => {
  assert.deepEqual(run([{ key: 'Authorization', value: REDACTED }, { key: 'X-Other', value: REDACTED }]).values, ['login-one', REDACTED]);
});
test('two rows with one name: only when the list is as it was', () => {
  const twins = [step([{ key: 'Token', value: 'a-one' }, { key: 'Token', value: 'b-two' }])], T = () => ({ key: 'Token', value: REDACTED });
  assert.deepEqual(run([T(), T()], twins).values, ['a-one', 'b-two']);
  assert.deepEqual(run([T()], twins).values, [REDACTED]);
});
test('rows without a name: only when the list has the same length and nothing else in it changed', () => {
  const plain = [step(['secret-a', 'open'])];
  assert.deepEqual(run([REDACTED, 'open'], plain).values, ['secret-a', 'open']);
  assert.deepEqual(run([REDACTED, 'other'], plain).values, [REDACTED, 'other']);
  assert.deepEqual(run(['new', REDACTED], plain).values, ['new', REDACTED]);
});
test('outside of lists nothing changes', () => {
  const was = [step([], { authorization: { token: 'deep' } })], r = restoreRedactedForValidation([step([], { authorization: REDACTED })], was);
  assert.deepEqual(r.templates[0].attributes.authorization, { token: 'deep' }); assert.deepEqual(r.unresolved, []);
});
