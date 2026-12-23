// A read hides a secret behind the mark "<redacted>" (scrubSecrets in errors.mjs). Written back, the mark destroys the real secret,
// and nothing shows it afterwards: HighLevel stores what was sent, so every check says "saved". So no tool that writes takes the mark
// in its arguments. It is decided here, for all tools, before the tool runs and before any request.
import { CODES, REDACTED, fail, scrubSecrets } from './errors.mjs';

// As a text carries it: as it is, in HTML, or in an address.
const MARK = /(?:<|&lt;|%3C)redacted(?:>|&gt;|%3E)/i;
export const hasMark = (value) => MARK.test(JSON.stringify(value) ?? '');

/** The tools that may see the mark, each with the reason. A tool that is not here, and is not known to read only, refuses it. */
export const OWN_HANDLING = Object.freeze({
  repair_workflow: 'puts back what the stored steps hold at the same place, and refuses each other mark',
  build_workflow: 'refuses it with the name of the step',
  edit_workflow: 'refuses it in a changed step with the name of the step, and each other mark as all tools do',
  raw_request: 'refuses it in each write with the place in the body; a GET stores nothing',
  update_form_data: 'puts back each text that the caller did not change, and refuses each other mark',
  set_token_file: 'stores nothing in HighLevel', auth_status: 'stores nothing', search_step_types: 'stores nothing', describe_step_type: 'stores nothing', search_endpoints: 'stores nothing', describe_endpoint: 'stores nothing',
  compare_page_renders: 'stores nothing, and compares pages that hold the mark',
});
const isReader = (tool) => tool.readOnly === true || (Boolean(tool.capabilities?.length) && tool.capabilities.every((c) => c.method === 'GET'));

/** The names of the arguments that hold the mark. */
const placesOf = (args) => Object.keys(args ?? {}).filter((key) => hasMark({ [key]: args[key] })).map((key) => (MARK.test(key) ? 'a key' : key));

/** The refusal for arguments that hold the mark, or null. */
export const refuseMark = (args) => (!hasMark(args) ? null : fail(CODES.VALIDATION_FAILED,
  `The mark "${REDACTED}" (in ${placesOf(args).slice(0, 5).join(', ')}) stands for a secret that was hidden when this text was read. To write the mark would destroy the real secret.`,
  'Nothing was sent. Leave this text out and change only the other fields. To change the text itself, open it in HighLevel: a tool takes no real login or token in its arguments.'));

/** One line for a read whose answer holds the mark. */
export const MARK_NOTE = `"${REDACTED}" stands for a secret that is hidden here: a text that holds it cannot be written back as it is.`;

/** The tool, which refuses the mark before it runs. */
export function neverStoreTheMark(tool) {
  if (Object.hasOwn(OWN_HANDLING, tool.name) || isReader(tool)) return tool;
  return { ...tool, handler: async (args, deps) => refuseMark(args) ?? tool.handler(args, deps) };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const nameOf = (row) => row?.id ?? row?._id ?? row?.tag;
/**
 * What a caller sends for an object that it read before: each value that is exactly as the read showed it, with its secret hidden,
 * is replaced by the stored one. shown: the stored object as a read shows it. Rows of a list are found by id or tag.
 */
export function keepStored(sent, stored, shown = scrubSecrets(stored)) {
  if (typeof sent === 'string') return MARK.test(sent) && sent === shown ? stored : sent;
  if (Array.isArray(sent)) {
    const at = (row, i) => (nameOf(row) === undefined ? i : (stored ?? []).findIndex?.((r) => nameOf(r) === nameOf(row)));
    return sent.map((row, i) => keepStored(row, stored?.[at(row, i)], shown?.[at(row, i)]));
  }
  return isObject(sent) ? Object.fromEntries(Object.entries(sent).map(([key, v]) => [key, keepStored(v, stored?.[key], shown?.[key])])) : sent;
}
