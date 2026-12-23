// The page for social posts and email campaigns (ghl-social-email). It leads an agent through HighLevel's official commands,
// and nearly nothing on it was run by us. So the tests hold it to three things: what it names exists, the reads and the
// question come before the send, and it says what is not proven.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const PLUGIN = resolve(HERE, '../..');
const page = readFileSync(join(PLUGIN, 'skills/ghl-social-email/SKILL.md'), 'utf8');
const ops = new Map(JSON.parse(readFileSync(resolve(HERE, '../catalog/public-ops.json'), 'utf8')).ops.map((o) => [o.id, o]));
const described = JSON.parse(readFileSync(resolve(HERE, '../tool-descriptions.json'), 'utf8'));
const tools = new Set(Object.keys(described.tools ?? described));

const PREFIX = { social: 'social-planner-v3__', emails: 'emails-v3__' };
const section = (title) => {
  const at = page.indexOf(`\n## ${title}`);
  assert.ok(at >= 0, `no section "${title}"`);
  const end = page.indexOf('\n## ', at + 4);
  return page.slice(at, end < 0 ? undefined : end);
};
const inOrder = (text, words) => {
  let from = 0;
  for (const w of words) {
    const at = text.indexOf(w, from);
    assert.ok(at >= 0, `"${w}" is missing, or stands too early`);
    from = at + w.length;
  }
};

// Seen on 2026-12-23: the official count did not know four lists that our tool had made (422 SMART_LIST_NOT_FOUND).
test('a campaign is aimed at a tag or at conditions, not at a list that our tool made', () => {
  const own = section("8. What the plugin's own tools add"); assert.match(own, /belongs to the signed-in user/); assert.match(own, /SMART_LIST_NOT_FOUND/); assert.match(own, /list-audience-options/); assert.doesNotMatch(page, /Not known: whether/);
  assert.doesNotMatch(section('4. An email campaign'), /"kind":"smart_list"/); assert.match(section('4. An email campaign'), /"kind":"tag","values":\["<tag id>"\]\}/);
});

test('it is one short page', () => {
  const lines = page.trimEnd().split('\n').length;
  assert.ok(lines <= 145, `${lines} lines`);
  assert.ok(page.length <= 10800, `${page.length} characters`);
});

test('every official command it names exists and is not deprecated', () => {
  const ids = [...page.matchAll(/`([a-z0-9-]+-v3__[A-Za-z0-9-]+)`/g)].map((m) => m[1]);
  assert.ok(new Set(ids).size >= 10, `${new Set(ids).size}`);
  for (const id of ids) {
    assert.ok(ops.has(id), id);
    assert.equal(ops.get(id).deprecated, false, id);
  }
});

test('a short command name stands for one of the two areas, and exists there', () => {
  assert.match(page, /`social-planner-v3__`/);
  assert.match(page, /`emails-v3__`/);
  const area = { '3. Posts': PREFIX.social, '4. An email campaign': PREFIX.emails };
  for (const [title, prefix] of Object.entries(area)) {
    const names = [...section(title).matchAll(/`([a-z]+(?:-[a-z]+)+|[a-z]+Queue)`/g)].map((m) => m[1]);
    assert.ok(names.length >= 5, title);
    for (const n of names) assert.ok(ops.has(prefix + n), `${title}: ${prefix}${n}`);
  }
});

test('every tool and skill of ours that it names exists', () => {
  for (const [, n] of page.matchAll(/`((?:create|check|manage|list|get|search|find)_[a-z_]+)`/g)) {
    assert.ok(tools.has(n) || ['search_actions', 'describe_action', 'execute_action'].includes(n), n);
  }
  const skills = new Set(readdirSync(join(PLUGIN, 'skills')));
  for (const [, n] of page.matchAll(/`((?:create-)?ghl-[a-z-]+)`/g)) assert.ok(skills.has(n) || existsSync(join(PLUGIN, 'skills', n)), n);
});

test('it says at the top that nothing here is proven by us, and why', () => {
  const top = page.slice(0, page.indexOf('\n## 1'));
  assert.match(top, /not proven by us/i);
  assert.match(top, /no social account and no sending domain/);
  assert.match(top, /say (so|this) to the user/i);
});

test('a post: accounts, draft, question, schedule, read back', () => {
  const s = section('3. Posts');
  inOrder(s, ['one request per network', '`create-post`', '"status":"draft"', 'Ask', '`edit-post`', 'Read back', '`get-post`']);
  assert.match(s, /always send `status`/i);
  assert.match(s, /[Nn]ever send `approvalStatus: "approved"`/);
});

test('a campaign: draft, check, count, question, schedule, read back', () => {
  const s = section('4. An email campaign');
  inOrder(s, ['`create-email-campaign`', '`update-email-campaign`', '`validate-email-campaign`', '`preview-email-campaign`',
    '`estimate-recipients`', 'Ask', '`schedule-campaign`', 'Read back', '`get-email-campaign`']);
  assert.match(s, /whole account/);
  assert.match(s, /each list alone/, 'a list minus a tag hides a list that shows everybody');
  assert.match(s, /windowStart/);
  assert.match(s, /editorContent/);
  assert.match(s, /175 of 175/);
  assert.match(s, /[Oo]nly `batch`/);
  assert.match(s, /`Idempotency-Key`/);
});

test('the forms that it shows are valid JSON, with what HighLevel requires', () => {
  const blocks = [...page.matchAll(/```json\n([\s\S]*?)\n```/g)].map((m) => JSON.parse(m[1]));
  const campaign = blocks.find((b) => b.scheduleType);
  for (const k of ['scheduleType', 'timeZone', 'userId', 'emailMeta', 'recipients']) assert.ok(k in campaign, k);
  for (const k of ['subject', 'fromName', 'fromEmail']) assert.ok(k in campaign.emailMeta, k);
  for (const k of ['batchSize', 'interval', 'intervalUnit']) assert.ok(k in campaign.scheduleConfig.batch, k);
  assert.match(campaign.scheduleConfig.sendAt, /^\d{4}-\d\d-\d\d \d\d:\d\d [AP]M$/);
  const without = campaign.recipients.conditions.find((c) => c.negate);
  assert.equal(without.kind, 'tag', 'HighLevel cannot leave out a smart list');
  const post = blocks.find((b) => b.accountIds);
  assert.equal(post.status, 'draft');
});

test('it separates what goes out from what only saves', () => {
  const s = section('5. What goes out');
  for (const w of ['`schedule-campaign`', '`test-email-campaign`', '`resume-campaign`', '`updateQueue`', '`saveEditSession`', '`start-csv-finalize`', '`create-comment`', '`cloneQueueItem`', '`test-email-template`']) assert.ok(s.includes(w), w);
  for (const w of ['`create-email-campaign`', '`estimate-recipients`', '`createQueue`']) assert.ok(s.indexOf(w) > s.indexOf('Only saves'), w);
});

test('both questions are written out, with names, numbers, times and what cannot be undone', () => {
  const s = section('6. What to ask');
  for (const w of ['account name', 'network', 'time zone', 'at most N of your M contacts', 'without', 'sender', 'subject', 'cannot be called back']) assert.ok(s.includes(w), w);
  assert.match(s, /"[Ss]end it now, don't ask" is not a yes/);
});

test('it says who HighLevel leaves out by itself, and whom it does not know', () => {
  assert.match(page, /do-not-disturb, unsubscribed/);
  for (const w of [/refund/, /opt-out tag/, /just bought/]) assert.match(page, w);
  assert.match(page, /Leave `freezeList` on/);
  assert.doesNotMatch(page, /freezeList"?:\s*false/);
});

test('it says when an automation is the better answer', () => {
  const s = section('1. From the problem');
  assert.match(s, /ghl-workflow-specialist/);
  assert.match(s, /own day|own moment/);
  for (const w of [/not posted/i, /come back/i, /launch/i, /newsletter/i]) assert.match(s, w);
});

test('the problem index sends its two rows here', () => {
  const index = readFileSync(join(PLUGIN, 'skills/ghl-orientation/references/problem-index.md'), 'utf8');
  for (const n of [15, 18]) assert.match(index.split('\n').find((l) => l.startsWith(`| ${n} |`)), /`ghl-social-email`/, `row ${n}`);
  for (const f of ['SKILL.md', 'references/api-worlds.md']) assert.match(readFileSync(join(PLUGIN, 'skills/ghl-orientation', f), 'utf8'), /`ghl-social-email`/, f);
});

test('the page does not hold the sentences of the held-out routing tests', () => {
  const words = (t) => t.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const runs = (t, n = 5) => { const w = words(t); return new Set(w.slice(0, -n + 1).map((_, i) => w.slice(i, i + n).join(' '))); };
  const here = runs(page);
  const cases = readdirSync(join(PLUGIN, 'evals')).filter((n) => /^held-out-(announce|quiet|two-months)/.test(n));
  assert.equal(cases.length, 3);
  for (const c of cases) {
    const prompt = readFileSync(join(PLUGIN, 'evals', c, 'prompt.md'), 'utf8').replace(/^---[\s\S]*?---\n/, '');
    for (const r of runs(prompt)) assert.ok(!here.has(r), `${c}: "${r}"`);
  }
});
