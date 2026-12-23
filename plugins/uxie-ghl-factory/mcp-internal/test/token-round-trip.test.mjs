// A token that is stored in a text stays there when an agent reads the text, changes one word and writes it back. A read that hid
// it made the agent write "<redacted>" over it, and the answer said ok. So only a token that THIS call sent is hidden.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerTools } from '../core/tools.mjs';
import { noisy } from './helpers/tools.mjs';
import { TOKENS } from './helpers/tokens.mjs';
import { ROUND_TRIPS, roundTrip } from './helpers/round-trip.mjs';

const count = (text, part) => text.split(part).length - 1;
for (const [name, c] of Object.entries(ROUND_TRIPS)) {
  test(`${name}: read, change one word, write back, read again → the stored token is still there`, async () => {
    for (const [shape, token] of Object.entries(TOKENS)) {
      const { before, first, answer, after, seen } = await roundTrip(registerTools, c, token, { noisy });
      assert.ok(first.includes(token), `${shape}: the read does not show the stored text: ${first.slice(0, 300)}`);
      assert.equal(JSON.parse(answer).ok, true, `${shape}: ${answer.slice(0, 700)}`);
      assert.ok(count(before, token) > 0); assert.equal(count(after, token), count(before, token), `${shape}: the token was overwritten: ${after.slice(0, 500)}`); assert.ok(!after.includes('<redacted>'));
      assert.ok(c.isTagOnly ? after.includes('"new"') : after.includes('there'), 'the change is stored'); assert.ok(seen.includes(token)); assert.equal(count(seen, '<redacted>'), count(first, '<redacted>'), 'nothing more is hidden than before');
      // This call sent the token, so its own answer does not repeat it.
      assert.ok(!answer.includes(token), `${shape}: ${answer.slice(Math.max(0, answer.indexOf(token) - 200), answer.indexOf(token) + 40)}`);
    }
  });
}

test('a token that is stored on purpose: the check "is it saved?" sees the real text, also after a 503', async () => {
  for (const name of ['manage_custom_value', 'manage_snippets', 'update_convai_agent', 'build_funnel_page']) for (const status of [200, 503]) {
    const { answer, after } = await roundTrip(registerTools, ROUND_TRIPS[name], TOKENS['pit-'], { noisy, status });
    const r = JSON.parse(answer);
    assert.equal(r.ok, true, `${name} ${status}: ${answer.slice(0, 600)}`); if (status === 503) assert.equal(r.data.answer, 'saved', name);
    assert.ok(after.includes(TOKENS['pit-'])); assert.ok(!JSON.stringify(r).includes('"verified":false'), answer.slice(0, 600));
  }
});
