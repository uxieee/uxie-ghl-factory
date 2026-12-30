import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';

const CARDS = JSON.parse(readFileSync(new URL('../../skills/create-ghl-workflow/catalog/type-cards.json', import.meta.url), 'utf8')).cards;
const call = async (name, args) => (await TOOLS.find((t) => t.name === name).handler(args, {})).data;

test('a card says whether a workflow with this step ran live, and if not, why', async () => {
  const ran = CARDS.filter((c) => c.ranLive?.seen), not = CARDS.filter((c) => c.ranLive && !c.ranLive.seen);
  assert.ok(ran.length >= 170, `${ran.length} ran`); assert.ok(not.length >= 100, `${not.length} did not`);
  for (const c of ran) assert.match(c.ranLive.day, /^20\d\d-\d\d-\d\d$/, c.type);
  assert.ok(not.filter((c) => c.ranLive.why).length >= not.length - 5, 'nearly each one says why not');
  const tag = (await call('search_step_types', { intent: 'add_contact_tag', limit: 3 })).results[0]; assert.equal(tag.type, 'add_contact_tag'); assert.match(tag.ranLive, /^20\d\d-/);
  assert.equal((await call('search_step_types', { intent: 'adjust_loyalty_points', limit: 3 })).results[0].ranLive, false);
});

test('the reasons name no account and no person', () => {
  for (const c of CARDS) if (c.ranLive?.why) assert.doesNotMatch(c.ranLive.why, /xander|withobra|grom|\bbl-\d|@|\+\d{6}|[A-Za-z0-9]{20,}/i, c.type);
});
