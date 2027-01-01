// The pages for areas that we mostly have not run (ghl-orientation/references/more-areas.md and being-found-and-extras.md). The danger of such a page is a
// command that does not exist, and a promise. So the tests hold it to this: each command exists, each area says what it solves and
// needs, it says what was not run, and the warnings about money, real messages and things that stay for good stand on it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), ORIENTATION = resolve(HERE, '../../skills/ghl-orientation');
const page = readFileSync(join(ORIENTATION, 'references/more-areas.md'), 'utf8'), found = readFileSync(join(ORIENTATION, 'references/being-found-and-extras.md'), 'utf8'), skill = readFileSync(join(ORIENTATION, 'SKILL.md'), 'utf8');
const ops = new Map(JSON.parse(readFileSync(resolve(HERE, '../catalog/public-ops.json'), 'utf8')).ops.map((o) => [o.id, o]));
const rows = JSON.parse(readFileSync(resolve(HERE, '../catalog/internal-endpoints.json'), 'utf8')), list = rows.rows ?? rows.endpoints;
const areas = page.split(/^## /m).slice(1).map((s) => ({ name: s.split('\n')[0], text: s }));

test('all eight areas stand there, and each says what it solves and what it needs', () => {
  assert.equal(areas.length, 8);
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
  const at = [...page.matchAll(/`(?:GET|POST|PUT)?[`, ]*(\/(?:phone-system|conversations|cpaas)\/[^`?\s]+)/g)].map((m) => m[1]); assert.ok(at.length >= 4, `${at.length}`);
  for (const p of at) assert.ok(list.some((r) => r.path === p || r.path.replace(/\{\w+\}/g, '{}') === p.replace(/\{\w+\}/g, '{}')), p);
});

test('it promises nothing: what was not run, money, real messages, and what stays for good', () => {
  for (const f of [/"Not run by us" stands for every way here/, /Never advise this plan only to try something/, /sends a real email/, /cannot be changed: only the owner makes it/, /Lists replace/, /pause-location` locks a customer out/, /wait for a typed yes/, /24 hours after the last message/,
    /A yes to emails is no yes to WhatsApp/, /can never be deleted/, /The first read makes default lists that stay/, /opens four of these areas/, /that spends money at once/, /tell counts, and no names of other customers/, /answered 401 "The token is not authorized for this scope"/]) assert.match(page, f);
  for (const end of ['overview', 'brands', 'campaigns', 'sub-accounts']) { const r = list.find((x) => x.path === `/cpaas/compliance/a2p-console/${end}`); assert.equal(r?.reach, 'proven', end); assert.match(r.note, /use counts only/); }
  assert.ok(page.length < 12000, `${page.length}`); assert.ok(skill.split('references/more-areas.md').length >= 3, 'the skill names the page');
});

test('the second page: being found, domains, outside websites and extras, with the free things first and nothing that buys', () => {
  for (const h of ['Nobody finds us on Google', 'Business listings', 'The SEO tool', 'Domains', 'A website that is not in HighLevel', 'Extras of an agency']) assert.ok(found.includes(`## ${h}`), h);
  assert.ok(found.indexOf('1. **The page itself, free:**') < found.indexOf('4. **Business listings, paid:**'));
  for (const f of [/Nothing on this page is bought from here/, /can never be deleted/, /One wrong line stops the email of the whole firm/, /Show each correction to the owner before you send it/, /Do not touch the requests for the subscription/, /say both/, /the owner sends it/]) assert.match(found, f);
  const at = [...found.matchAll(/`(?:GET|POST|PUT|PATCH)?[`, ]*(\/(?:domains|external-tracking|yext)\/[^`?\s]*)`/g)].map((m) => m[1]); assert.ok(at.length >= 6, `${at.length}`);
  for (const p of at) assert.ok(list.some((r) => r.path === p), p);
  assert.ok(found.length < 9000, `${found.length}`); assert.ok(skill.includes('references/being-found-and-extras.md'));
});

test('what the agency paid: three reads that stand in the list as proven, with the warning about the clients, and the official command', () => {
  const part = found.slice(found.indexOf('## What did the agency pay HighLevel'), found.indexOf('## Extras of an agency')), at = [...part.matchAll(/`(GET|POST) (\/blade-platform\/[^`\s]+)`/g)].map((m) => [m[1], m[2]]); assert.equal(at.length, 3);
  for (const [method, path] of at) { const r = list.find((x) => x.method === method && x.path.replace(/\{\w+\}/g, '{}') === path.replace(/\{\w+\}/g, '{}')); assert.equal(r?.reach, 'proven', path); assert.equal(r.kind, method === 'GET' ? 'read' : 'write', `${path}: the POST only reads, but it stays behind confirm`); assert.match(r.note, /Only on a server that is not bound[\s\S]*names clients of the agency\. Show it only to the owner/, path); assert.doesNotMatch(r.note, /ownerUnknown/, path); }
  for (const f of [/Only on a server that is not bound to sub-accounts/, /Show them only to the owner of the agency/, /The ten bookings that we read had the amount 0/, /do not go around it/, /answers 401/, /stay with the owner/]) assert.match(part, f); for (const id of ['wallet-v3__get-billing-summary', 'wallet-v3__get-company-usage-summary', 'locations-v3__get-location']) { assert.ok(ops.has(id), id); assert.ok(part.includes(id), id); }
  assert.match(page, /being-found-and-extras\.md` \(live\)\. Only for the owner of the agency/);
});

test('the third page of problems goes on with row 36: each row complete, with a builder that exists and a line about what was not seen', () => {
  const third = readFileSync(join(ORIENTATION, 'references/problem-index-areas.md'), 'utf8'), lines = third.split('\n').filter((l) => /^\| \d+ \|/.test(l)).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()));
  const limits = new Map([...third.slice(third.indexOf('## When to choose')).matchAll(/^(\d+)\. (.+)$/gm)].map((m) => [Number(m[1]), m[2]]));
  assert.match(third, /\*\*Read that page first:\*\*/); assert.deepEqual(lines.map((c) => Number(c[0])), Array.from({ length: 14 }, (_, i) => 36 + i)); assert.deepEqual([...limits.keys()], lines.map((c) => Number(c[0]))); assert.ok(third.length < 9000);
  for (const c of lines) { assert.equal(c.length, 6, c[1]); assert.ok(['proven', 'not proven by us'].includes(c[5]) && c.every(Boolean), c[1]); const names = [...c[4].matchAll(/`([^`]+)`/g)].map((m) => m[1]); assert.ok(names.length, c[1]); for (const n of names) assert.ok(existsSync(join(ORIENTATION, '..', n, 'SKILL.md')), `${c[1]}: no skill ${n}`); }
  assert.ok(skill.includes('references/problem-index-areas.md'));
});

test('the neighbour skills point to these pages: outside websites, domains, phone numbers', () => {
  const of = (n) => readFileSync(join(ORIENTATION, '..', n, 'SKILL.md'), 'utf8').slice(0, 3000);
  assert.match(of('ghl-forms'), /being-found-and-extras\.md/); assert.match(of('ghl-funnels-pages'), /being-found-and-extras\.md/); assert.match(of('ghl-voice-ai'), /more-areas\.md/);
});

test('the pages about partners and dashboards give whole forms: the lists of a campaign, how it reads back, and who may see a dashboard', () => {
  const read = (n) => readFileSync(join(ORIENTATION, 'references', n), 'utf8'), areas = read('partners-codes-objects-dashboards.md'), forms = read('campaign-and-dashboard-forms.md'); assert.equal(areas.split('campaign-and-dashboard-forms.md').length, 3); assert.ok(forms.length < 4000);
  for (const word of ['commissionV2', 'leadCommissionV2', 'products: []', 'omitProducts: []', 'affiliates: []', 'removedAffiliates: []', 'referralRealLink', 'selectedAllProduct']) assert.ok(forms.includes(word), word); for (const word of ['{role: "account_admin", permission: "no-access"}, {role: "account_user", permission: "no-access"}']) assert.ok(areas.includes(word) && forms.includes(word), word); assert.ok(forms.includes('`no-access`, `read`, `write` and `full`'));
});

test('the page about reviews: the query of each read, the whole forms, and what was not seen; the orientation and the index lead to it', () => {
  const reviews = readFileSync(join(ORIENTATION, 'references/reviews.md'), 'utf8'), index = readFileSync(join(ORIENTATION, 'references/problem-index.md'), 'utf8'), third = readFileSync(join(ORIENTATION, 'references/problem-index-areas.md'), 'utf8'); assert.ok(reviews.length < 6500, `${reviews.length}`);
  for (const f of ['filters[locationId]={loc}&filters[type]=review_responder', 'filters[locationId]={loc}&pagination[page]=0&pagination[size]=50', 'filterParams[locationId][0][condition]=eq', 'do not sign in again', 'type: "review_responder"', 'source: [-1]', 'templateMessage', '{{reputation.review_link}}', 'This reply would post automatically', 'E-REVIEW-REQUEST-COMMON-002', 'not only the happy ones']) assert.ok(reviews.includes(f), f);
  assert.match(reviews, /nobody has seen an answer that stands on a real page/); for (const t of [index, third, skill]) assert.match(t, /reviews\.md/);
});

test('the page about contracts: the body parses, it holds a place to sign and no live payment, and nobody has signed; the skills lead to it', () => {
  const pay = join(ORIENTATION, '../ghl-payments-stores'), page = readFileSync(join(pay, 'references/documents-and-contracts.md'), 'utf8'), blocks = [...page.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1].replace(/\[(PAGE|TEXT, TABLE, SIGNATURE)\]/g, '[]'))); assert.equal(blocks.length, 4); const [body, sheet, text, sign] = blocks; assert.ok(page.length < 7500, `${page.length}`);
  assert.deepEqual([body.paymentLiveMode, body.enableAutoSendInvoice, body.enableDirectPayment, Array.isArray(body.grandTotal), typeof body.grandTotal], [false, false, false, false, 'object']); for (const k of ['groups', 'variables', 'recipients', 'fillableFields']) assert.deepEqual(body[k], [], k); assert.deepEqual([sheet.type, text.type, sign.type], ['Page', 'Text', 'Signature']);
  assert.deepEqual([sign.component.options.fieldId, sign.component.options.recipient, sign.component.options.entityName], ['signature1', 'assignedContact', 'contacts']); assert.deepEqual(Object.keys(sign.responsiveStyles.large).filter((k) => ['dimensions', 'scale', 'position'].includes(k)), ['dimensions', 'scale', 'position']);
  assert.match(page, /sendDocument: false[^|]*\|[^|]*A draft for this person, no link/); assert.match(page, /send-documents-contracts` with `\{locationId, documentId, documentName, sentBy, medium: "link"\}/);
  assert.match(page, /\*\*Nobody has signed one of our papers:\*\*/); assert.ok(readFileSync(join(pay, 'SKILL.md'), 'utf8').includes('references/documents-and-contracts.md')); assert.ok(skill.includes('references/documents-and-contracts.md')); assert.match(readFileSync(join(ORIENTATION, 'references/problem-index.md'), 'utf8'), /a contract to sign/);
});

test('the page about a number on a dashboard: the word of the save, the period, the day that it counts by, the filter; the other pages lead to it', () => {
  const page = readFileSync(join(ORIENTATION, 'references/dashboard-numbers.md'), 'utf8'); assert.ok(page.length < 4500, `${page.length}`);
  for (const f of ['activityBuffer: {update: [{"<widget id>": {…}}]}', 'dateRangeOverride: {operator}', '`last_week`', '`till_date`', 'last_status_change_date', '{field: "status", operator: "eq", value: "won"}', 'themeConfig: {dashboardTheme', 'cellHeight: "54px"']) assert.ok(page.includes(f), f);
  assert.ok(readFileSync(join(ORIENTATION, 'references/partners-codes-objects-dashboards.md'), 'utf8').includes('dashboard-numbers.md')); assert.ok(skill.includes('references/dashboard-numbers.md'));
});

test('users and rights: the page warns first, the skill and the calendar skill lead to it, and it says only what was seen', () => {
  const page = readFileSync(join(ORIENTATION, 'references/users-and-rights.md'), 'utf8'), skill = readFileSync(join(ORIENTATION, 'SKILL.md'), 'utf8'), calendars = readFileSync(join(ORIENTATION, '../ghl-calendars/SKILL.md'), 'utf8'); assert.ok(page.length < 4000, `${page.length}`);
  assert.match(page, /72 rights/); assert.match(page, /Read first[\s\S]*Tell the owner[\s\S]*Prefer the app/); assert.match(page, /`acknowledge`/); assert.match(page, /no way to repair one from here/); assert.match(page, /No form of such a write has worked for us/); assert.match(page, /nobody has tried it in the app/); assert.doesNotMatch(page, /only the app can/i); assert.match(page, /rights were not compared[\s\S]*read `scopes` before and after/); assert.match(page, /Not run by us: a change of the role, and the removal of a user/); for (const word of ['permissions', 'scopes', 'scopesAssignedToOnly', 'role', 'type', 'roles']) assert.ok(page.includes(`\`${word}\``), word);
  assert.ok(skill.split('references/users-and-rights.md').length >= 3); assert.equal(calendars.split('references/users-and-rights.md').length, 3); assert.match(readFileSync(join(ORIENTATION, 'references/more-areas.md'), 'utf8'), /users-and-rights\.md/);
});
