// bl-1570: repair_workflow writes a whole document. Its preview names the stored steps that are not in it, with the count, and
// warns about a step that no run would come to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const repair = TOOLS.find((t) => t.name === 'repair_workflow').handler;
const tag = (id, next, parentKey) => ({ id, type: 'add_contact_tag', name: `Step ${id}`, next, parentKey, order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] } });
const stored = [tag('s1', 's2', null), tag('s2', 's3', 's1'), tag('s3', null, 's2')];
const ask = (templates) => {
  const gw = { uid: 'UID', call: async (method, path) => {
    if (method === 'PUT') throw new Error('a preview writes nothing');
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID')) return { ok: true, status: 200, json: { _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 3, workflowData: { templates: structuredClone(stored) } } };
    return { ok: true, status: 200, json: path.includes('/trigger') ? { triggers: [] } : path.includes('customFields') ? { customFields: [] } : path.includes('customValues') ? { customValues: [] } : path.includes('/tags') ? { tags: [] } : path.includes('validate-assets') ? { errors: [], warnings: [] } : {} };
  } };
  return repair({ locationId: 'LOC', workflowId: 'WID', templates, allowDanglingParentKeys: true }, { makeGw: () => gw, state: { tokenFile: join(tempDir('ghl-repair-net-'), 'tok.txt') } });
};

test('a repair that leaves a step out names it, with the count; linked again, nothing is cut off', async () => {
  const r = await ask([tag('s1', 's3', null), tag('s3', null, 's1')]);
  assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 500));
  assert.deepEqual(r.data.preview.removes, { count: 1, steps: [{ id: 's2', name: 'Step s2', type: 'add_contact_tag' }] });
  assert.equal(r.data.preview.cutOff, undefined);
  assert.ok(r.data.preview.warnings.some((w) => /^REPAIR_REMOVES_STEPS: 1 [^]*'Step s2'/.test(w)));
});

test('a repair that breaks the chain warns about every step that no run would come to', async () => {
  const r = await ask([tag('s1', null, null), tag('s2', 's3', 's1'), tag('s3', null, 's2')]);
  assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 500));
  assert.deepEqual(r.data.preview.cutOff.map((t) => t.name), ['Step s2', 'Step s3']); assert.equal(r.data.preview.removes, undefined);
  assert.ok(r.data.preview.warnings.some((w) => /^REPAIR_CUTS_OFF: [^]*2 step\(s\)/.test(w)));
});
