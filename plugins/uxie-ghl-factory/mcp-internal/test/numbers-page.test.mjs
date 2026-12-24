// The page for questions about numbers (ghl-orientation/references/numbers.md). It only reads, and most of its reads were
// never run by us. So the tests hold it to this: what it names exists, no command on it writes, the traps that make a wrong
// number stand on it, and it says what is not proven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '../..');
const ORIENTATION = join(PLUGIN, 'skills/ghl-orientation');
const page = readFileSync(join(ORIENTATION, 'references/numbers.md'), 'utf8');
const ops = new Map(JSON.parse(readFileSync(resolve(HERE, '../catalog/public-ops.json'), 'utf8')).ops.map((o) => [o.id, o]));
const described = JSON.parse(readFileSync(resolve(HERE, '../tool-descriptions.json'), 'utf8'));
const tools = new Set(Object.keys(described.tools ?? described));
const official = [...new Set([...page.matchAll(/`([a-z0-9-]+-v3__[A-Za-z0-9-]+)`/g)].map((m) => m[1]))];
const row = (start) => page.split('\n').find((l) => l.startsWith(`| ${start}`)) ?? assert.fail(`no row "${start}"`);

test('every official command it names exists and is not deprecated', () => {
  assert.ok(official.length >= 10, `${official.length}`);
  for (const id of official) { assert.ok(ops.has(id), id); assert.equal(ops.get(id).deprecated, false, id); }
});

test('no command on it writes: a read, or one of the three that ask by a POST', () => {
  const searches = ['contacts-v3__search-contacts-advanced', 'opportunities-v3__search-opportunities-advanced', 'opportunities-v3__get-forecast-summary'];
  for (const id of official) assert.ok(ops.get(id).method === 'GET' || searches.includes(id), `${id}: ${ops.get(id).method}`);
});

test('every tool and skill of ours that it names exists, and none of them changes anything', () => {
  for (const [, n] of page.matchAll(/`((?:get|list|create|edit|update|manage|set)_[a-z_]+)`/g)) { assert.ok(tools.has(n), n); assert.match(n, /^(get|list)_/, n); }
  for (const [, n] of page.matchAll(/`(ghl-[a-z-]+)`/g)) assert.ok(existsSync(join(PLUGIN, 'skills', n, 'SKILL.md')), n);
});

test('the period is the month of the account, each end converted alone', () => {
  assert.match(page, /`location\.timezone`/);
  assert.match(page, /ends before 00:00 of the 1st of the next month/);
  assert.match(page, /clocks may change between them/);
});

test('the traps that make a wrong number stand beside the read', () => {
  assert.match(row('Calls, missed calls'), /"Answered" is not a talk/);
  assert.match(row('Calls, missed calls'), /`meta\.call\.duration` in seconds/);
  assert.match(row('Appointments'), /epoch milliseconds/);
  assert.match(row('Appointments'), /day of the visit, not of the booking/);
  assert.match(row('Do people show up'), /Does anybody mark no-shows\?/);
  assert.match(row('Money that came in'), /paymentMode=live/);
  assert.match(row('Money that came in'), /Ten rows are the default/);
  assert.match(row('Deals won'), /all time/);
  assert.match(row('Adverts'), /never `cost_per_conversion`/);
});

test('it says what was seen, and that the answer time was never counted', () => {
  assert.match(page, /\*\*\(seen\)\*\* = we ran this read/);
  assert.match(row('How fast do we answer'), /nobody has run this yet/i);
  assert.match(page, /\*\*Not counted:\*\*/);
  assert.match(page, /no share under 10 records/);
});

// The check of 1.53: a wrong sentence, and the limits that were missing.
test('nobody is said to have answered, and each number names what makes it wrong', () => {
  const answer = row('How fast do we answer'); assert.doesNotMatch(answer, /is a person/); assert.match(answer, /nobody can see who answered/i); assert.match(answer, /same text again and again/);
  assert.match(row('New leads'), /test contacts/i); assert.match(row('Appointments'), /moved counts on its new day/); assert.match(row('Deals won'), /won again counts in the new month/); assert.match(row('Deals won'), /lost later is gone/); assert.match(row('Deals won'), /our conclusion/); assert.match(row('Appointments'), /drop the rest/);
  const money = row('Money that came in'); assert.match(money, /one day more on both sides/); assert.match(money, /`createdAt`/); assert.match(money, /refund belongs to the month of its payment/);
  for (const start of ['Email campaigns', 'Automations']) assert.match(row(start), /30 days back from today/); assert.match(row('Calls, missed calls'), /in the call report of the app, not in this export/);
  assert.match(page, /62 appointments: 11 with a result, 51 not marked/); assert.doesNotMatch(page, /Visits 62/);
});
test('the won value comes from the read that HighLevel describes for it, with its source; the search stays beside it', () => {
  const won = row('Deals won'); assert.ok(won.indexOf('opportunities-v3__get-forecast-summary') < won.indexOf('opportunities-v3__search-opportunities-advanced')); assert.match(won, /`closedWon`/); assert.match(won, /`forecast_expected_close_date`/); assert.match(won, /period (?:in which )?it was won/); assert.match(won, /HighLevel's (?:own )?(?:page|text)/); assert.match(won, /not run/i); assert.match(won, /`get_pipeline_forecast`.*all time/);
});
test('the two reads of the call report are reads, and proven, in the catalogue and in the built server', () => {
  const rows = JSON.parse(readFileSync(resolve(HERE, '../catalog/internal-endpoints.json'), 'utf8')).endpoints.filter((e) => /^\/reporting\/calls\/get-(?:all-phone-calls-new|call-status-summary)$/.test(e.path)); assert.equal(rows.length, 2); for (const e of rows) assert.deepEqual([e.method, e.kind, e.reach], ['POST', 'read', 'proven'], e.path);
  const built = readFileSync(resolve(HERE, '../dist/server.mjs'), 'utf8'); for (const e of rows) { const at = built.indexOf(`path: "${e.path}"`); assert.ok(at > 0, e.path); const around = built.slice(built.lastIndexOf('{', at), at + 1500); assert.match(around, /kind: "read"/, e.path); assert.match(around, /reach: "proven"/, e.path); }
});
test('it is one short page, and the skill leads to it', () => {
  assert.ok(page.trimEnd().split('\n').length <= 65 && page.length <= 8400, `${page.length}`);
  assert.match(readFileSync(join(ORIENTATION, 'SKILL.md'), 'utf8'), /references\/numbers\.md/);
});

// Three sentences were wrong until 1.52: contracts can be sent, a community can get posts, and the forecast is official.
test('no text calls something missing that HighLevel offers now', () => {
  const worlds = readFileSync(join(ORIENTATION, 'references/api-worlds.md'), 'utf8');
  assert.doesNotMatch(worlds, /Communities \(no public surface/); assert.match(worlds, /get-community-users`: no list of the members/);
  assert.doesNotMatch(worlds, /Payment Link generation; Document\/Contract send/);
  for (const id of ['proposals-v3__send-documents-contracts', 'proposals-v3__send-documents-contracts-template', 'social-planner-v3__get-community-users',
    'opportunities-v3__get-forecast-summary', 'opportunities-v3__get-forecast-slippage']) assert.ok(ops.has(id), id);
  const pipelines = readFileSync(join(PLUGIN, 'skills/ghl-pipeline-specialist/SKILL.md'), 'utf8').split('\n').find((l) => l.startsWith('| Forecast (expected revenue'));
  assert.doesNotMatch(pipelines, /no public equivalent/);
});
test('the pipeline skill names the official copy, sort, restore and sharing commands', () => {
  const skill = readFileSync(join(PLUGIN, 'skills/ghl-pipeline-specialist/SKILL.md'), 'utf8');
  const line = (start) => skill.split('\n').find((l) => l.startsWith(`| ${start}`)) ?? assert.fail(`no row "${start}"`);
  const clone = line('Copy a pipeline in this account'), dup = line('Copy a pipeline to another sub-account');
  const restore = line('Restore a deleted pipeline'), sort = line('Reorder pipelines on the board'), share = line('Who may see or edit a pipeline');
  assert.match(clone, /opportunities-v3__clone-pipeline/); assert.doesNotMatch(clone, /duplicate-pipeline/);
  assert.match(clone, /access rules/); assert.match(clone, /does not return/);
  assert.match(dup, /opportunities-v3__duplicate-pipeline/); assert.doesNotMatch(dup, /clone-pipeline/);
  assert.match(restore, /opportunities-v3__restore-pipeline/);
  assert.match(sort, /opportunities-v3__update-pipeline-position/);
  assert.match(share, /opportunities-v3__create-pipeline-permissions/); assert.match(share, /opportunities-v3__update-pipeline-permissions/);
  for (const row of [clone, dup, restore, sort, share]) assert.doesNotMatch(row, /UI-only|no official command|has no official/i);
  for (const id of ['opportunities-v3__clone-pipeline', 'opportunities-v3__duplicate-pipeline', 'opportunities-v3__restore-pipeline',
    'opportunities-v3__update-pipeline-position', 'opportunities-v3__create-pipeline-permissions', 'opportunities-v3__update-pipeline-permissions']) assert.ok(ops.has(id), id);
});
