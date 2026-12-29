// A tool writes a new file, and never replaces one. A path that holds something already belongs to somebody (bl-1090: notes were lost,
// also through a link). mayReplace(text) may allow it for a file that the tool wrote itself and that nobody changed.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { CODES, fail } from './errors.mjs';

/** What speaks against writing here: { failure }, or { there } with what a rule allows to replace. For a look before a request. */
export function lookAtPath(path, { example, mayReplace = () => false, exception = '' } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path)) return { failure: fail(CODES.VALIDATION_FAILED, 'writeTo must be an absolute file path.', `Pass e.g. "${example}".`) };
  let there = null;
  try { there = lstatSync(path); } catch { /* nothing stands there: good */ }
  if (there && !(there.isFile() && mayReplace(readFileSync(path, 'utf8')))) {
    return { failure: fail(CODES.VALIDATION_FAILED, `writeTo: something stands at this path already, and it was not touched.${exception}`, 'Pass a path that is not used yet.') };
  }
  return { there };
}

export function writeNewFile(path, text, rule) {
  const { failure, there } = lookAtPath(path, rule);
  if (failure) return { failure };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600, flag: there ? 'w' : 'wx' });      // wx: also not when it appears between the look and the write
  return { writtenTo: path, bytes: Buffer.isBuffer(text) ? text.length : Buffer.byteLength(text) };
}
