#!/usr/bin/env node
// Which of our skills show their description to the model, and a copy of the plugin as the model sees it.
//
// Claude Code gives the model one list of all skills and commands, with a size limit. When the texts do not fit, some entries are
// listed by name only. `claude plugin eval` loads this plugin alone, so there every text fits and the suite cannot see the problem.
//
//   node skill-visibility.mjs report <session.jsonl>
//   node skill-visibility.mjs as-seen <pluginDir> <outDir> --from <session.jsonl> | --hide-all
//
// The list is in the session file, ~/.claude/projects/<folder>/<session>.jsonl: the row whose `attachment.type` is `skill_listing`
// and `isInitial` is true. This format is not documented. A list that is missing or reads differently is the error NO_LISTING.
import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PREFIX = 'uxie-ghl-factory:';
const ENTRY = /^- ([^\s:]+(?::[^\s:]+)*)( \([^)]*\))?(?:: (.*))?$/;
// What a list may put in place of a text: all in brackets, no letter or number at all, or only words such as "description omitted".
const MARKER = /^(?:[([<{][^\])>}]*[\])>}]\.?|[^\p{L}\p{N}]*|(?:(?:the )?(?:description|text)s? )?(?:is |was )?(?:omitted|truncated|hidden|removed|unavailable|not (?:shown|available|included))\.?)$/iu;
const HIDDEN = '.'; // the description a hidden entry gets in an as-seen copy
const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '../../plugins/uxie-ghl-factory');

const noListing = (why) => new Error(`NO_LISTING: ${why}. Claude Code may have changed how it records the skill list.`);

/** The last full skill list in a session file. `shown` and `hidden` hold our own entries, skills and commands, without the prefix. */
export function parseListing(jsonl) {
  let last;
  for (const line of jsonl.split('\n')) {
    if (!line.includes('skill_listing')) continue;
    let a;
    try { a = JSON.parse(line).attachment; } catch { continue; } // a session in use can end in half a line
    if (a?.type === 'skill_listing' && a.isInitial === true) last = a;
  }
  if (!last) throw noListing('no full skill list in this file');
  if (typeof last.content !== 'string') throw noListing('the list is not text');
  const entries = last.content.split('\n').map((l) => ENTRY.exec(l)).filter(Boolean).map(([, name, alias, text]) => ({ name, alias, text }));
  if (!Number.isInteger(last.skillCount)) throw noListing('the list has no skillCount, so nothing shows that all entries were read');
  if (last.skillCount !== entries.length) throw noListing(`the list says ${last.skillCount} entries, ${entries.length} were read`);
  const ours = entries.filter((e) => e.name.startsWith(PREFIX));
  if (!ours.length) throw noListing(`no ${PREFIX}* entry`);
  const odd = ours.find((e) => e.alias || (e.text !== undefined && e.text !== HIDDEN && MARKER.test(e.text)));
  if (odd) throw noListing(`"${odd.name}${odd.alias ?? ''}${odd.text === undefined ? '' : `: ${odd.text}`}" is not a description, and not a known way to hide one`);
  const visible = (e) => e.text !== undefined && e.text !== HIDDEN;
  const names = (list) => list.map((e) => e.name.slice(PREFIX.length));
  return { total: entries.length, chars: last.content.length, shown: names(ours.filter(visible)), hidden: names(ours.filter((e) => !visible(e))) };
}

const skillsOf = (dir) => readdirSync(join(dir, 'skills')).filter((n) => existsSync(join(dir, 'skills', n, 'SKILL.md')));
const commandsOf = (dir) => (existsSync(join(dir, 'commands')) ? readdirSync(join(dir, 'commands')).filter((n) => n.endsWith('.md')).map((n) => n.slice(0, -3)) : []);

function withoutDescription(text, file) {
  const end = text.indexOf('\n---', 3);
  const head = text.slice(0, end);
  if (!text.startsWith('---\n') || end < 0 || !/^description:/m.test(head)) throw new Error(`no description in the frontmatter of ${file}`);
  // The value, and the indented lines of a value that spans several.
  return head.replace(/^description:.*(?:\n[ \t]+.*)*/m, `description: "${HIDDEN}"`) + text.slice(end);
}

/** Copy the plugin without node_modules; each entry in `hidden` (a skill or a command) gets the description ".". */
export function makeAsSeen({ pluginDir, outDir, hidden }) {
  const [src, out] = [resolve(pluginDir), resolve(outDir)];
  if (`${out}${sep}`.startsWith(`${src}${sep}`)) throw new Error(`the copy cannot be inside the plugin: ${out}`);
  if (existsSync(out) && readdirSync(out).length) throw new Error(`not empty: ${out}`);
  const [skills, commands] = [new Set(skillsOf(src)), new Set(commandsOf(src))];
  const targets = hidden.map((n) => {
    if (skills.has(n)) return join('skills', n, 'SKILL.md');
    if (commands.has(n)) return join('commands', `${n}.md`);
    throw new Error(`no skill or command named ${n} in ${src}`);
  });
  const changed = targets.map((f) => [f, withoutDescription(readFileSync(join(src, f), 'utf8'), f)]);
  cpSync(src, out, { recursive: true, verbatimSymlinks: true, filter: (f) => basename(f) !== 'node_modules' });
  for (const [f, text] of changed) writeFileSync(join(out, f), text);
}

function report(file) {
  const { total, chars, shown, hidden } = parseListing(readFileSync(file, 'utf8'));
  console.log(`${total} entries in the list, ${chars} characters`);
  const known = { skills: new Set(skillsOf(PLUGIN)), commands: new Set(commandsOf(PLUGIN)) };
  for (const [kind, set] of Object.entries(known)) {
    const [s, h] = [shown, hidden].map((l) => l.filter((n) => set.has(n)));
    console.log(`${s.length} of ${s.length + h.length} ${kind} show their text`);
    if (s.length) console.log(`  with text: ${s.join(', ')}`);
    if (h.length) console.log(`  by name only: ${h.join(', ')}`);
  }
  const other = [...shown, ...hidden].filter((n) => !known.skills.has(n) && !known.commands.has(n));
  if (other.length) console.log(`not in this copy of the plugin: ${other.join(', ')}`);
}

const USAGE = 'usage: skill-visibility.mjs report <session.jsonl>\n       skill-visibility.mjs as-seen <pluginDir> <outDir> --from <session.jsonl> | --hide-all';

function main([command, ...args]) {
  if (command === 'report' && args.length === 1) return report(args[0]);
  const [pluginDir, outDir, flag, session] = args;
  if (command === 'as-seen' && ((flag === '--from' && args.length === 4) || (flag === '--hide-all' && args.length === 3))) {
    const hidden = flag === '--from' ? parseListing(readFileSync(session, 'utf8')).hidden : [...skillsOf(pluginDir), ...commandsOf(pluginDir)];
    makeAsSeen({ pluginDir, outDir, hidden });
    console.log(`${resolve(outDir)}: ${hidden.length} texts hidden: ${hidden.join(', ')}`);
    return undefined;
  }
  console.error(USAGE);
  process.exitCode = 2;
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
