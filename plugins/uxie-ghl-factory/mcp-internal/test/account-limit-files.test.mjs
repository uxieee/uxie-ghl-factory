// What edit_workflow and repair_workflow read from a file falls under the account limit too. The limit sees the arguments only, so
// the tools ask it again for the content of the file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';
import { CODES } from '../core/errors.mjs';

const A = 'LocPermitted00000001'; const B = 'LocForeign0000000001';
const copy = (id) => ({ id: 's1', type: 'copy_contact_to_subaccount', name: 'Copy', attributes: { type: 'copy_contact_to_subaccount', newLocations: [{ value: id, label: 'x' }] } });
const CASES = { opsPath: ['edit_workflow', (id) => [{ op: 'append', step: copy(id) }]], specPath: ['repair_workflow', (id) => ({ stored: {}, graph: [copy(id)] })], templatesPath: ['repair_workflow', (id) => [copy(id)]] };

for (const [arg, [name, content]] of Object.entries(CASES)) {
  test(`${name} ${arg}: an account outside the limit in the file is refused before any request, one inside it is not`, async () => {
    const run = async (id, allowedLocations) => {
      const file = join(tempDir('ghl-limit-file-'), 'in.json'); writeFileSync(file, JSON.stringify(content(id))); const calls = [];
      const state = { tokenFile: join(tempDir('ghl-limit-tok-'), 'tok.txt'), allowedLocations };
      const gw = { loc: A, uid: 'U', rail: 'jwt', call: async (...call) => { calls.push(call); return { ok: false, status: 404, json: {} }; } };
      return { result: await TOOLS.find((t) => t.name === name).handler({ locationId: A, workflowId: 'WID', [arg]: file }, { state, sleep: async () => {}, makeGw: () => gw }), calls };
    };
    const no = await run(B, new Set([A]));
    assert.equal(no.result.code, CODES.LOCATION_FORBIDDEN, JSON.stringify(no.result).slice(0, 300)); assert.match(no.result.detail, new RegExp(B)); assert.deepEqual(no.calls, []);
    for (const [id, allowed] of [[A, new Set([A])], [B, new Set([A, B])], [B, null]]) assert.notEqual((await run(id, allowed)).result.code, CODES.LOCATION_FORBIDDEN);
  });
}
