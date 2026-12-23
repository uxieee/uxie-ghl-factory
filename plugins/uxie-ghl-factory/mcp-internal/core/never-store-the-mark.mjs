// A read hides a secret behind the mark "<redacted>" (scrubSecrets in errors.mjs). Written back, the mark destroys the real secret,
// and nothing shows it afterwards: HighLevel stores what was sent, so every check says "saved". So no tool that writes takes the mark
// in its arguments. It is decided here, for all tools, before the tool runs and before any request.
import { CODES, REDACTED, SECRET_WORD, fail, namesSecret } from './errors.mjs';

// As a text carries it: as it is, in HTML, or in an address.
const MARK = /(?:<|&lt;|&#60;|&#x3c;|%3C)\s{0,3}redacted\s{0,3}(?:>|&gt;|&#62;|&#x3e;|%3E)/i;
const ANY_FORM = new RegExp(`${MARK.source}|\\[redacted\\]`, 'gi');
// "[redacted]" can be an ordinary word of a text. It is the mark only where a secret stands: after a word that announces one, or as
// the whole value of a field with such a name.
const BRACKETS = new RegExp(`${SECRET_WORD}["'\\\\]{0,4}\\s{0,9}(?:[:=]|(?:is|are)\\b)?\\s{0,9}["'\\\\]{0,4}(?:bearer\\s{1,9})?\\[redacted\\]`, 'i');
const ONLY_BRACKETS = /^\s*\[redacted\]\s*$/i;
const isMark = (text, names) => MARK.test(text) || BRACKETS.test(text) || (ONLY_BRACKETS.test(text) && names.some(namesSecret));

/** Every text that holds the mark: {path: [key or place, …], text}. A key can hold it too. */
function marksIn(value, path = [], names = []) {
  if (typeof value === 'string') return isMark(value, names) ? [{ path, text: value }] : [];
  if (Array.isArray(value)) return value.flatMap((item, i) => marksIn(item, [...path, i], names));
  if (value === null || typeof value !== 'object') return [];
  // {key: "Authorization", value: "…"}: the name of a pair stands next to its value.
  return Object.entries(value).flatMap(([key, item]) => [...(MARK.test(key) ? [{ path, text: key }] : []), ...marksIn(item, [...path, key], [key, ...(key === 'value' ? [value.key, value.name] : [])])]);
}
export const hasMark = (value) => marksIn(value).length > 0;
/** `text` without the forms of the mark that `stored` holds already, each as often as it stands there: a text can speak about the mark. */
export function withoutKnownMarks(text, stored) {
  const known = stored.match(ANY_FORM) ?? [];
  return known.length ? text.replace(ANY_FORM, (form) => { const at = known.indexOf(form); if (at === -1) return form; known.splice(at, 1); return ''; }) : text;
}

/** The tools that may see the mark, each with the reason. A tool that is not here, and is not known to read only, refuses it. */
export const OWN_HANDLING = Object.freeze({
  repair_workflow: 'puts back what the stored steps hold at the same place, and refuses each other mark',
  build_workflow: 'refuses it with the name of the step',
  edit_workflow: 'refuses it in the steps that go out with the name of the step, and each other mark as all tools do',
  raw_request: 'refuses it in each write with the place in the body; a GET stores nothing',
  ...Object.fromEntries(['find_ghl_site', 'get_funnel', 'get_studio_preview', 'get_account_workflow_overview', 'test_custom_code', 'set_token_file', 'auth_status', 'search_step_types', 'describe_step_type', 'search_endpoints', 'describe_endpoint', 'compare_page_renders'].map((n) => [n, 'stores nothing'])),
});
const isReader = (tool) => tool.readOnly === true || (Boolean(tool.capabilities?.length) && tool.capabilities.every((c) => c.method === 'GET'));

const nameOf = (path) => path.map((p, i) => (typeof p === 'number' ? `[${p}]` : `${i ? '.' : ''}${/^[A-Za-z][\w-]{0,39}$/.test(p) ? p : '…'}`)).join('') || 'a key';
/** One refusal for all tools. It never says to leave a part out: what a missing part means differs from tool to tool, and some empty it. */
function refusal(places) {
  const names = [...new Set(places)];
  return fail(CODES.VALIDATION_FAILED,
    `"${REDACTED}" (or a text like it) in ${names.slice(0, 5).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''} is a mark: it stands for a secret that was hidden when this text was read. To write the mark would destroy the real secret.`,
    'Nothing was written. Make this change in HighLevel. Do not send this call again without the named part: some tools delete or empty a part that is missing.');
}

/** The refusal for arguments that hold the mark, or null. */
export function refuseMark(args) {
  const marks = marksIn(args ?? {});
  return marks.length ? refusal(marks.map((m) => nameOf(m.path))) : null;
}

/** For a whole list of steps: the refusal for a mark that this call brings. A text that is stored in the same step already is no harm,
 *  wherever it stands there: a row above it moves it. */
export function refuseNewMark(steps, storedSteps) {
  const inSteps = (list) => (list ?? []).flatMap((step) => marksIn(step).map((m) => ({ step, path: m.path, known: JSON.stringify([step?.id, m.text]) })));
  const stored = new Set(inSteps(storedSteps).map((m) => m.known));
  const added = inSteps(steps).filter((m) => !stored.has(m.known));
  return added.length ? refusal(added.map(({ step, path }) => `${step.id} "${step.name ?? ''}" (${nameOf(path)})`)) : null;
}

/** Arguments that may hold the mark, because the tool puts the stored secret back at that place: here the call without them. */
const PUT_BACK = {
  build_funnel_page: (args) => (Array.isArray(args?.edits) ? { ...args, edits: args.edits.map((e) => { if (e?.op !== 'replace-text') return e; const { oldText, newText, ...rest } = e; return rest; }) } : args),
};

/** The refusal for the arguments of one tool: what it puts back by itself may hold the mark. For arguments that come from a file too. */
export const refuseMarkOf = (name, args) => refuseMark(PUT_BACK[name]?.(args) ?? args);

/** The tool, which refuses the mark before it runs. */
export function neverStoreTheMark(tool) {
  if (Object.hasOwn(OWN_HANDLING, tool.name) || isReader(tool)) return tool;
  return { ...tool, handler: async (args, deps) => refuseMarkOf(tool.name, args) ?? tool.handler(args, deps) };
}
