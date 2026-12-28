import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let n = 0;
/** A new folder for one test, with numbers in its name. mkdtemp gives random letters, and about one name in 20,000 ends like "8yFPwd": the upload tools then refuse the file, because its folder sounds like a password. */
export const plainDir = (word) => { const dir = join(tmpdir(), `${word}-${process.pid}-${Date.now()}-${n += 1}`); mkdirSync(dir, { mode: 0o700 }); return dir; };
