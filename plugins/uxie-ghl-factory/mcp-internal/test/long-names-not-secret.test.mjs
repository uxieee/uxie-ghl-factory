// bl-1712: a long name in small letters that begins with "ey" is no login token. Real tokens, invented here, stay refused and hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { containsSecrets, scrubSecrets } from '../core/errors.mjs';
import { scrubUpstream } from '../core/read-cache.mjs';
const NAMES = ['eyelash-extensions-new-lead', 'eye-exam-reminder-no-show', 'eyebrow-lamination-booked', 'eyewear.sale_2026-spring-offer'];
const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'), JWT = [part({ alg: 'RS256', typ: 'JWT' }), part({ sub: 'invented', role: 'none' }), 'c2lnbmF0dXJlLWludmVudGVk'].join('.');
test('a tag of an eye doctor or a lash salon goes through, and a read shows it', () => {
  for (const name of NAMES) { assert.equal(containsSecrets({ tags: [name] }), false, name); assert.equal(containsSecrets(`Add the tag ${name} now`), false, name); assert.deepEqual(scrubSecrets({ tags: [name] }), { tags: [name] }); }
});
test('a login token stays refused, alone, in a text, behind "Bearer", and cut in the middle', () => {
  for (const text of [JWT, `see ${JWT} here`, `Bearer ${JWT}`, JWT.split('.')[0], `Bearer ${NAMES[0]}`, `token=${NAMES[0]}`]) { assert.equal(containsSecrets({ note: text }), true, text); assert.ok(!JSON.stringify(scrubSecrets({ note: text })).includes(text.includes(JWT) ? JWT : text.split(/[ =]/).at(-1)), text); }
});
test('the stored copy of a workflow follows the same rule, and a very long text is judged fast', () => {
  for (const name of NAMES) assert.equal(scrubUpstream(name), name); for (const text of [JWT, `Bearer ${JWT}`, `Bearer ${NAMES[0]}`]) assert.equal(scrubUpstream(text), '<redacted>');
  const long = 'ey.'.repeat(40000), from = performance.now(); containsSecrets(long); scrubSecrets(long); scrubUpstream(long); assert.ok(performance.now() - from < 1000, 'it took too long');
});
