// A tool writes a new file, and never replaces one. A path that holds something already belongs to somebody (bl-1090: notes were lost,
// also through a link). mayReplace(text) may allow it for a file that the tool wrote itself and that nobody changed.
import { lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { CODES, fail } from './errors.mjs';

export function writeNewFile(path, text, { example, mayReplace = () => false, exception = '' } = {}) {
  if (typeof path !== 'string' || !isAbsolute(path)) return { failure: fail(CODES.VALIDATION_FAILED, 'writeTo must be an absolute file path.', `Pass e.g. "${example}".`) };
  let there = null;
  try { there = lstatSync(path); } catch { /* nothing stands there: good */ }
  if (there && !(there.isFile() && mayReplace(readFileSync(path, 'utf8')))) {
    return { failure: fail(CODES.VALIDATION_FAILED, `writeTo: something stands at this path already, and it was not touched.${exception}`, 'Pass a path that is not used yet.') };
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text, { mode: 0o600, flag: there ? 'w' : 'wx' });      // wx: also not when it appears between the look and the write
  return { writtenTo: path, bytes: Buffer.byteLength(text) };
}
