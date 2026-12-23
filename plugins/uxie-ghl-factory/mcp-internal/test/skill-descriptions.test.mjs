// Claude Code gives the whole skill list a fixed amount of text. When it is full, the least used skills show their name
// only. So every description is short and starts with what a user would say; the rules and facts live in the body.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripBlocks } from '../scripts/render-rail-ledger.mjs';

const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SKILLS = join(PLUGIN, 'skills');

// { name, desc, body } of one markdown file. A description is one line, plain or in double quotes.
function load(name, file) {
  const raw = readFileSync(file, 'utf8');
  const [, front, rest] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(raw);
  const line = /^description: (.+)$/m.exec(front)[1];
  return { name, line, desc: line.startsWith('"') ? JSON.parse(line) : line, body: stripBlocks(rest) };
}
const skills = readdirSync(SKILLS).filter((n) => existsSync(join(SKILLS, n, 'SKILL.md'))).map((n) => load(n, join(SKILLS, n, 'SKILL.md')));
const command = load('internal-connect', join(PLUGIN, 'commands/internal-connect.md'));
const skill = (n) => skills.find((s) => s.name === n);
const orientation = skill('ghl-orientation');
const total = skills.reduce((sum, s) => sum + s.desc.length, 0);

const CAP = { default: 190, 'ghl-orientation': 560 };
test('every description fits its cap', () => {
  for (const s of [...skills, command]) assert.ok(s.desc.length <= (CAP[s.name] ?? CAP.default), `${s.name}: ${s.desc.length}`);
});
test('all 24 together stay under 4,300 characters', () => {
  assert.equal(skills.length, 24);
  assert.ok(total <= 4300, `${total}`);
});
test('the text opens with what the user wants, not with "Use when" or our own words', () => {
  for (const s of skills) assert.doesNotMatch(s.desc, /^(Use when|Use this|Senior|House conventions)/, s.name);
});
test('each is valid YAML in double quotes, with no angle brackets (Claude Code shows them as codes)', () => {
  for (const s of [...skills, command]) {
    assert.match(s.line, /^".*"$/, s.name);
    assert.doesNotMatch(s.desc, /[<>"]/, s.name);
  }
});
test('orientation names every area and four business problems', () => {
  for (const w of ['workflows', 'voice AI', 'calendars', 'forms', 'funnels', 'blogs', 'courses', 'events', 'payments', 'stores', 'pipelines', 'snapshots',
    'AI Studio', 'social and email', 'missed calls', 'no-shows', 'few reviews', 'unpaid invoices', 'such as', 'a map of it']) assert.ok(orientation.desc.includes(w), w);
});
test('both entry skills open the problem index, as examples and not as the menu', () => {
  for (const n of ['ghl-orientation', 'ghl-workflow-specialist']) {
    const bullet = skill(n).body.split(/\n(?=- )/).find((b) => b.includes('problem-index.md'));
    assert.match(bullet ?? '', /examples, not the menu/i, n);
  }
});
test('a description that stands for an unprompted action still says when', () => {
  assert.match(skill('ghl-backlog').desc, /when you notice/);
  assert.match(skill('ghl-backlog').desc, /wait for a yes/);
  assert.match(skill('ghl-conversation-ai').desc, /Ask before it texts people/);
  assert.match(skill('ghl-workflow-fast-forward').desc, /can text or email people/);
  assert.match(skill('ghl-system-conventions').desc, /before you propose or create/i);
  assert.match(skill('ghl-social-email').desc, /Ask before anything goes out/);
  assert.match(skill('ghl-snapshots').desc, /Load before any raw \/snapshots call/);
});
test('where two skills fit the same words, the texts say which one is first', () => {
  const says = (s, ...facts) => { for (const f of facts) assert.match(s.desc, f, s.name); };
  says(skill('ghl-workflow-specialist'), /not working\? Start here/, /finds why a live one fails or an A\/B result/);
  says(skill('get-ghl-workflow-logs'), /What happened to contacts/, /not working: ghl-workflow-specialist first/, /did its email or SMS send/);
  says(skill('ghl-calendars'), /confirmation emails/);
  says(skill('ghl-social-email'), /social posts/, /email campaign/);
  says(skill('ghl-funnels-pages'), /blog posts/);
  says(skill('ghl-public-mcp-setup'), /^Connect my GoHighLevel: start here/, /token \(PIT\)/);
  says(command, /^Sign in to GoHighLevel by browser/, /needed to build workflows, funnels, courses and AI agents, with or without the public server/);
});

// Facts and rules that the long descriptions held. They must be in the body, or shortening lost them.
const BODY = {
  'create-ghl-workflow': [/Draft-first/, /Does the builder open this step/, /get-ghl-workflow-json/],
  'get-ghl-workflow-json': [/read-only `GET`/, /trigger\/action catalogs/, /throttle/],
  'get-ghl-workflow-logs': [/strictly read-only/i, /dead branch/, /removedFrom/, /throttle/],
  'ghl-ai-studio': [/find_ghl_site/, /empty list/, /called `vibe` internally/],
  'ghl-backlog': [/wait for the operator's yes before writing/, /weaker than its status/],
  'ghl-calendars': [/misses every service\s+booking/, /recurring/i, /customStatuses/, /\*\*public\*\*/, /statuses and the module switch are internal/],
  'ghl-conversation-ai': [/explicit yes for \*\*that\*\* action/, /per-contact AI switch/, /n8n import/, /memory/, /configure on the internal one/],
  'ghl-events': [/no public-API events surface/, /events-management\/add-ons\/\{eventId\}/, /events-management\/speakers\/\{eventId\}/],
  'ghl-forms': [/send only the keys you change/, /A survey is never on the forms list/, /real field tags/, /widget\/form\/\{id\}/],
  'ghl-funnels-pages': [/Unable to find form/, /TWO stylesheets/, /Brand boards/, /publish_blog_post/, /after a template or snapshot install/],
  'ghl-knowledge-base': [/Five source types have no public equivalent/, /WHEN to use it/],
  'ghl-memberships': [/client portal/, /collect documents from members, use an assignment/, /grantOffer\/revokeOffer/],
  'ghl-orientation': [/map or diagram/, /manual-actions queue/, /reads only|read-only/i],
  'ghl-payments-stores': [/Only `test` passes/, /gift-card/],
  'ghl-pipeline-specialist': [/pile up or leak/, /specialist-contract/],
  'ghl-public-mcp-setup': [/401/, /403/, /unknown location/, /documented public API/, /internal-connect/],
  'ghl-recheck': [/designated sandbox/, /separate session/],
  'ghl-reverse-engineering': [/permits inspecting your own account's traffic/, /partial coverage/, /two consecutive rounds/],
  'ghl-snapshots': [/Always re-send the/, /EMPTY snapshot/, /DISCARDS the curation/],
  'ghl-social-email': [/not proven by us/i, /one request per network/, /N of your M contacts/, /ghl-workflow-specialist/],
  'ghl-system-conventions': [/account-agnostic/, /Load this skill before the/],
  'ghl-voice-ai': [/A new name or new hours: send them alone/, /`voice-ai-v3__patch-agent`/, /not the working hours: read `agentWorkingHours`/, /`s2sBehaviour\.languages`/, /agentWorkingHours/, /consent/, /sounds and paces/],
  'ghl-workflow-fast-forward': [/stranded/, /real people/, /write-rails/, /Action statistics/],
  'ghl-workflow-specialist': [/speed-to-lead/, /no-show recovery/, /data hygiene/, /specialist-contract/],
};
for (const [n, facts] of Object.entries(BODY)) {
  test(`${n}: the body holds what the old description said`, () => { for (const f of facts) assert.match(skill(n).body, f); });
}
test('internal-connect: the body holds its three modes and the re-authorize path', () => {
  for (const f of [/read-only sweep of every registration/, /TOKEN_EXPIRED/, /Propose, never apply/]) assert.match(command.body, f);
});
