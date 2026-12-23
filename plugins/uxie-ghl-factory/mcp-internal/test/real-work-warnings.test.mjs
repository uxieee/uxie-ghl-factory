// Warnings that real builds paid for. Each one has one home: the skill where the mistake is made. A warning is one block (a bullet,
// a table row or a paragraph) that says what happens and what to do. Two of them come first in the build skill, because an agent
// that reads them after it has acted reads them too late.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), '../../skills');
const read = (f) => readFileSync(join(SKILLS, f), 'utf8');
// Blocks: a new one starts at a blank line, a bullet, a numbered item or a table row. Wrapped lines are joined.
const blocks = (text) => text.split(/\n\s*\n|\n(?=\s*(?:- |\d+\. |\|))/).map((b) => b.replace(/\s+/g, ' ').trim());

const BUILD = 'create-ghl-workflow/SKILL.md';
const FUNNELS = 'ghl-funnels-pages/SKILL.md';
const EDIT_FUNNEL = 'ghl-funnels-pages/references/edit-funnel.md';
const WEBSITES = 'ghl-funnels-pages/references/websites.md';
const CONVAI = 'ghl-conversation-ai/SKILL.md';

// publish:true only makes a version live; the path stays unpublished until publish-page changes its rows.
const GO_LIVE = /to go live, run `publish-page` as well as `build_funnel_page publish:true`/i;
// [what, file, everything that one block must say: what happens, then what to do]
const WARNINGS = [
  ['a published workflow has no draft', BUILD, /edit to a published workflow is live at once/i, /duplicate_workflow/, /same edit in the original/i, /both fire on the same trigger/i],
  ['people at a wait during an edit', BUILD, /people .*wait/i, /delete/i, /removed/i, /get_contacts_at_step/],
  ['a blank number', BUILD, /blank number/i, /== 0/, /inferred/i, /has_value/],
  ['a running wait', BUILD, /keeps the end time/i, /remove .*add .*again/i, /send window/i],
  ['a blank date', BUILD, /blank date/i, /does not wait/i, /before the first/i],
  // settled by a live run on 2026-12-23: with the braces, a blank value takes the Else branch; without them the condition is refused
  ['has value on a custom value', BUILD, /has_value/, /custom value/i, /braces/i, /refused/i, /Else branch/i],
  ['find_contact', BUILD, /find_contact/, /created seconds before/i, /short wait/i],
  ['an invoice update', BUILD, /invoice/i, /opens/i, /ends the runs/i, /add_to_workflow/, /inferred/i],
  ['an order form', FUNNELS, /order form/i, /by phone/i, /replace/i, /contact-matching setting/i],
  ['a new step', EDIT_FUNNEL, /`create-step`/, /\*\*hidden\*\*/, /leavePublic: true/, GO_LIVE],
  ['a cloned step', EDIT_FUNNEL, /`clone-step`/, /\*\*hidden\*\*/, /leavePublic: true/, /search engines/i, GO_LIVE],
  ['a menu link', WEBSITES, /menu/i, /https:\/\/\//, /full `https:\/\/` address/i, /on-submit/i],
  ['the global-sections save', WEBSITES, /every section/i, /inline copy/i, /old/i],
  ['the chat bot', CONVAI, /cannot stay silent/i, /real reply/i, /set_contact_ai_status`; not tested for this/, /about 7 seconds/],
];
for (const [what, file, ...says] of WARNINGS) {
  test(`${what}: one block in ${file} says what happens and what to do`, () => {
    assert.ok(blocks(read(file)).some((b) => says.every((r) => r.test(b))), says.join(' '));
  });
}

test('the two that agents miss come before the first build instruction', () => {
  const s = read(BUILD);
  const how = s.indexOf('## Before you author a step');
  for (const r of [/live at once/, /blank number/i]) {
    const at = s.search(r);
    assert.ok(at > 0 && at < how, `${r} at ${at}, the first instruction at ${how}`);
  }
});

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(p).isDirectory()) return n === 'node_modules' ? [] : files(p);
  return n.endsWith('.md') ? [p] : [];
});
const all = files(SKILLS).map((p) => ({ p, text: readFileSync(p, 'utf8') }));

test('the planning skill points to the two and does not repeat them', () => {
  const s = read('ghl-workflow-specialist/SKILL.md');
  assert.ok(blocks(s).some((b) => /published workflow/i.test(b) && /blank/i.test(b) && b.includes('create-ghl-workflow/SKILL.md')));
  assert.doesNotMatch(s, /live at once|== 0/);
});
test('each warning has one home', () => {
  for (const r of [/is live at once/i, /blank number .*(counts|acts)/i, /cannot stay silent/i, /created seconds before/i, /keeps the end time/i]) {
    assert.equal(all.filter((f) => r.test(f.text)).length, 1, `${r}`);
  }
});
test('nothing unproven is sold as a fix, and nothing is claimed past the evidence', () => {
  for (const { p, text } of all) {
    assert.doesNotMatch(text, /clone an unpublished step/i, p);
    assert.doesNotMatch(text, /has value" on a custom value is always true/i, p);
    assert.doesNotMatch(text, /bl-488\b|bl-1507\b/, `${p}: held, not decided yet`);
  }
});
test('no skill tells an agent to delete a workflow', () => {
  assert.doesNotMatch(read(BUILD), /DELETE \/workflow\/\{loc\}\/\{wid\}` works/);
});
