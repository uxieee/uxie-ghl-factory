// The page for nine areas that we mostly have not run (ghl-orientation/references/more-areas.md). The danger of such a page is a
// command that does not exist, and a promise. So the tests hold it to this: each command exists, each area says what it solves and
// needs, it says what was not run, and the warnings about money, real messages and things that stay for good stand on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), ORIENTATION = resolve(HERE, '../../skills/ghl-orientation');
const page = readFileSync(join(ORIENTATION, 'references/more-areas.md'), 'utf8'), skill = readFileSync(join(ORIENTATION, 'SKILL.md'), 'utf8');
const ops = new Map(JSON.parse(readFileSync(resolve(HERE, '../catalog/public-ops.json'), 'utf8')).ops.map((o) => [o.id, o]));
const rows = JSON.parse(readFileSync(resolve(HERE, '../catalog/internal-endpoints.json'), 'utf8')), list = rows.rows ?? rows.endpoints;
const areas = page.split(/^## /m).slice(1).map((s) => ({ name: s.split('\n')[0], text: s }));

test('all nine areas stand there, and each says what it solves and what it needs', () => {
  assert.equal(areas.length, 9);
  for (const a of areas) { assert.match(a.text, /\*\*Solves:\*\*/, a.name); assert.match(a.text, /\*\*(Needs|What it does):\*\*/, a.name); }
});

test('each official command of version 3 exists and is not old', () => {
  const ids = [...page.matchAll(/`([a-z0-9-]+__[A-Za-z0-9-]+)`/g)].map((m) => m[1]).filter((id) => !id.includes('-v4__')); assert.ok(ids.length >= 8, `${ids.length}`);
  for (const id of ids) { assert.ok(ops.has(id), id); assert.equal(ops.get(id).deprecated, false, id); }
  for (const id of ['ticketing-v3__get-ticket', 'ticketing-v3__update-ticket', 'ticketing-v3__delete-ticket', 'projects-v3__get-projects-spaces', 'projects-v3__create-projects-space-list', 'projects-v3__add-projects-list-task', 'projects-v3__search-projects-tasks',
    'projects-v3__create-projects-recurring-task', 'saas-api__enable-saas-location', 'saas-api__pause-location', 'saas-api__update-rebilling', 'saas-api__bulk-enable-saas', 'saas-api__bulk-disable-saas', 'ad-publishing-v3__google-get-reporting', 'ad-publishing-v3__fb-get-campaign', 'ad-publishing-v3__fb-get-pages']) {
    assert.ok(ops.has(id), id); assert.ok(page.includes(id.split('__')[1]), id);
  }
});

test('commands of version 4 only are named with the version of the server that has them', () => {
  for (const area of ['Help desk', 'Field services']) assert.match(areas.find((a) => a.name.startsWith(area)).text, /server 1\.4\.0 and later/, area);
});

test('each request of the app stands in our list', () => {
  const at = [...page.matchAll(/`(?:GET|POST|PUT)?[`, ]*(\/(?:phone-system|conversations)\/[^`?\s]+)/g)].map((m) => m[1]); assert.ok(at.length >= 4, `${at.length}`);
  for (const p of at) assert.ok(list.some((r) => r.path === p || r.path.replace(/\{\w+\}/g, '{}') === p.replace(/\{\w+\}/g, '{}')), p);
});

test('it promises nothing: what was not run, money, real messages, and what stays for good', () => {
  for (const f of [/"Not run by us" stands for every way here/, /Never advise this plan only to try something/, /sends a real email/, /cannot be changed: only the owner makes it/, /Lists replace/, /pause-location` locks a customer out/, /wait for a typed yes/, /24 hours after the last message/,
    /A yes to emails is no yes to WhatsApp/, /can never be deleted/, /We have no way to it from here/, /that spends money at once/]) assert.match(page, f);
  assert.ok(page.length < 12000, `${page.length}`); assert.ok(skill.split('references/more-areas.md').length >= 3, 'the skill names the page');
});
