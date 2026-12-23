// The files that export_workflow and get_workflow_logs write (writeTo). Agents write a fresh copy over the last one, so that stays possible:
// but only over a file that says itself, in its first line, that the same tool wrote it for the same workflow, and that nobody has changed.
import { writeNewFile } from './new-file.mjs';
import { fingerprint } from './read-back.mjs';

/** Is this text a file of ours for the same tool, account and workflow, and as we wrote it? Its name and place say nothing. */
function isUnchangedExport(text, ids) {
  let file; try { file = JSON.parse(text); } catch { return false; }
  const { writtenBy, ...content } = file ?? {};
  return Boolean(writtenBy) && Object.entries(ids).every(([key, value]) => writtenBy[key] === value) && writtenBy.digest === fingerprint(content);
}

/** ids: {tool, locationId, workflowId}. Answers { writtenTo, bytes } or { failure }. */
export function writeExportFile(path, content, ids) {
  return writeNewFile(path, JSON.stringify({ writtenBy: { ...ids, digest: fingerprint(content) }, ...content }, null, 1), {
    example: '/Users/you/project/.ghl/export.json', mayReplace: (text) => isUnchangedExport(text, ids),
    exception: ' Only an earlier file of this same tool for this same workflow is written again, and only while nobody has changed it.',
  });
}
