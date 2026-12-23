// The files that export_workflow, get_workflow_logs and raw_request write (writeTo). Agents write a fresh copy over the last one, so that stays possible:
// but only over a file that says itself, in its first line, that the same tool wrote it for the same workflow (or request), and that nobody has changed.
import { lookAtPath, writeNewFile } from './new-file.mjs';
import { fingerprint } from './read-back.mjs';

/** Is this text a file of ours for the same tool, account and workflow (or request), and as we wrote it? Its name and place say nothing. */
function isUnchangedExport(text, ids) {
  let file; try { file = JSON.parse(text); } catch { return false; }
  const { writtenBy, ...content } = file ?? {};
  return Boolean(writtenBy) && Object.entries(ids).every(([key, value]) => writtenBy[key] === value) && writtenBy.digest === fingerprint(content);
}

const ruleFor = (ids) => ({
  example: '/Users/you/project/.ghl/export.json', mayReplace: (text) => isUnchangedExport(text, ids),
  exception: ` Only an earlier file of this same tool for this same ${ids.workflowId ? 'workflow' : 'request'} is written again, and only while nobody has changed it.`,
});

/** ids: {tool, locationId, workflowId}, or what names a request. Answers { writtenTo, bytes } or { failure }. */
export function writeExportFile(path, content, ids) {
  return writeNewFile(path, JSON.stringify({ writtenBy: { ...ids, digest: fingerprint(content) }, ...content }, null, 1), ruleFor(ids));
}

/** The failure that writeExportFile would answer now, or undefined. */
export const exportFileFault = (path, ids) => lookAtPath(path, ruleFor(ids)).failure;
