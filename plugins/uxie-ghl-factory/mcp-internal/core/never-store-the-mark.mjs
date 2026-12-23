// A read hides a secret behind the mark "<redacted>" (scrubSecrets in errors.mjs). Written back, the mark destroys the real secret,
// and nothing shows it afterwards: HighLevel stores what was sent, so every check says "saved". So no tool that writes takes the mark
// in its arguments. It is decided here, for all tools, before the tool runs and before any request.
import { CODES, REDACTED, fail } from './errors.mjs';

// As a text carries it: as it is, in HTML, or in an address.
const MARK = /(?:<|&lt;|%3C)redacted(?:>|&gt;|%3E)/i;
// "[redacted]" can be an ordinary word of a text. It is the mark only where a secret stands: after one of these words, or as the
// whole value of a field with such a name.
const BRACKETS = /(?:bearer|token|key|password|authorization)["'\\]{0,4}\s{0,9}(?:[:=]|is\b)?\s{0,9}["'\\]{0,4}(?:bearer\s{1,9})?\[redacted\]/i;
const ONLY_BRACKETS = /^\s*\[redacted\]\s*$/i;
const SECRET_NAME = /(?:bearer|token|key|password|authorization)$/i;
const isMark = (text, names) => MARK.test(text) || BRACKETS.test(text) || (ONLY_BRACKETS.test(text) && names.some((n) => typeof n === 'string' && SECRET_NAME.test(n)));

/** Every text that holds the mark: {path: [key or place, …], text}. A key can hold it too. */
function marksIn(value, path = [], names = []) {
  if (typeof value === 'string') return isMark(value, names) ? [{ path, text: value }] : [];
  if (Array.isArray(value)) return value.flatMap((item, i) => marksIn(item, [...path, i], names));
  if (value === null || typeof value !== 'object') return [];
  // {key: "Authorization", value: "…"}: the name of a pair stands next to its value.
  return Object.entries(value).flatMap(([key, item]) => [...(MARK.test(key) ? [{ path, text: key }] : []), ...marksIn(item, [...path, key], [key, ...(key === 'value' ? [value.key, value.name] : [])])]);
}
export const hasMark = (value) => marksIn(value).length > 0;

/** The tools that may see the mark, each with the reason. A tool that is not here, and is not known to read only, refuses it. */
export const OWN_HANDLING = Object.freeze({
  repair_workflow: 'puts back what the stored steps hold at the same place, and refuses each other mark',
  build_workflow: 'refuses it with the name of the step',
  edit_workflow: 'refuses it in a changed step with the name of the step, and each other mark as all tools do',
  raw_request: 'refuses it in each write with the place in the body; a GET stores nothing',
  ...Object.fromEntries(['find_ghl_site', 'get_funnel', 'get_studio_preview', 'get_account_workflow_overview', 'test_custom_code', 'set_token_file', 'auth_status', 'search_step_types', 'describe_step_type', 'search_endpoints', 'describe_endpoint', 'compare_page_renders'].map((n) => [n, 'stores nothing'])),
});
const isReader = (tool) => tool.readOnly === true || (Boolean(tool.capabilities?.length) && tool.capabilities.every((c) => c.method === 'GET'));

// Arguments that are a set of fields, or a list of changes: each entry is written on its own, so one can be left out. Every OTHER
// argument that is an object or a list (formAction, style, fields, conditionalLogic, header, sections, …) is taken as one part that is
// replaced whole. There "leave this value out" would delete it, and the answer would still say "saved".
const EACH_ON_ITS_OWN = new Set(['spec', 'patch', 'flags', 'settings', 'seo', 'cookieConsent', 'edits', 'ops', 'updateStages', 'renames']);
const nameOf = (path) => path.map((p, i) => (typeof p === 'number' ? `[${p}]` : `${i ? '.' : ''}${/^[A-Za-z][\w-]{0,39}$/.test(p) ? p : '…'}`)).join('');
const partOf = (path) => path.slice(0, EACH_ON_ITS_OWN.has(path[0]) ? 2 : 1);
const listed = (parts) => { const names = [...new Set(parts)]; return `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}`; };

/** The refusal for arguments that hold the mark, or null. */
export function refuseMark(args) {
  const marks = marksIn(args ?? {}).map(({ path }) => ({ part: nameOf(partOf(path)) || 'a key', isInside: path.length > partOf(path).length }));
  if (!marks.length) return null;
  const alone = marks.filter((m) => !m.isInside).map((m) => m.part); const inside = marks.filter((m) => m.isInside).map((m) => m.part);
  return fail(CODES.VALIDATION_FAILED,
    `"${REDACTED}" (or a text like it) in ${listed(marks.map((m) => m.part))} is a mark: it stands for a secret that was hidden when this text was read. To write the mark would destroy the real secret.`,
    ['Nothing was sent.', alone.length ? `Leave ${listed(alone)} out and change only the other fields.` : '',
      inside.length ? `${listed(inside)}: such a part is replaced whole, so a single value that you take out of it is deleted. Leave the whole part out.` : '',
      'To change it, open it in HighLevel: a tool takes no real login or token in its arguments.'].filter(Boolean).join(' '));
}

/** For a whole list of steps: the refusal for a mark that the caller added. A text that is stored just like this already is no harm. */
export function refuseNewMark(steps, storedSteps) {
  const known = new Set(marksIn(storedSteps).map((m) => m.text));
  const added = steps.filter((step) => marksIn(step).some((m) => !known.has(m.text))).map((step) => `${step.id} "${step.name ?? ''}"`);
  return added.length ? fail(CODES.VALIDATION_FAILED, `A mark for a hidden secret stands in ${listed(added)}, and the stored step has another text there. To write the mark would destroy the real secret.`,
    'Nothing was sent. Send the text of this step as export_workflow gives it, or change it in HighLevel.') : null;
}

/** The tool, which refuses the mark before it runs. */
export function neverStoreTheMark(tool) {
  if (Object.hasOwn(OWN_HANDLING, tool.name) || isReader(tool)) return tool;
  return { ...tool, handler: async (args, deps) => refuseMark(args) ?? tool.handler(args, deps) };
}
