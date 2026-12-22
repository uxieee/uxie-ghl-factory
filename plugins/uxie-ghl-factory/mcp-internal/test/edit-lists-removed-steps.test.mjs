// bl-1570: the preview of a delete names every step that goes, with the count; an edit that would take more than it names is refused
// before anything is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const edit = TOOLS.find((t) => t.name === 'edit_workflow').handler;
const tag = (id, next, parentKey, more = {}) => ({ id, type: 'add_contact_tag', name: `Step ${id}`, next, parentKey, order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] }, ...more });
const leg = (id, nodeType, next, more = {}) => ({ id, type: 'if_else', name: id, nodeType, next, parent: 'if', parentKey: 'if', sibling: [id === 'yes' ? 'no' : 'yes'], order: 0, attributes: { if: false }, ...more });
/** A Loop with an If/Else in its body, and two steps after the Loop that hang under a branch, as an edit leaves them. */
const looped = (patch = {}) => {
  const L = { parentContainerId: 'L' };
  return [
    { id: 'L', type: 'loop', name: 'Each item', next: 'p', parentKey: null, order: 0, attributes: { type: 'loop', loopOver: 'array', items: '{{inboundWebhookRequest.items}}', exitNext: 'a1' } },
    tag('p', 'if', 'L', { parent: 'L', ...L, ...patch.p }),
    { id: 'if', type: 'if_else', name: 'Check', nodeType: 'condition-node', next: ['yes', 'no'], parent: 'L', parentKey: 'p', order: 1, attributes: { type: 'if_else', branches: [{ id: 'yes', name: 'yes', segments: [] }] }, ...L },
    leg('yes', 'branch-yes', 't1', L), leg('no', 'branch-no', null, L),
    tag('t1', 'a1', 'yes', { parent: 'yes', ...L }), tag('a1', 'a2', 't1'), tag('a2', null, 'a1'),
  ];
};
function gateway(templates) {
  const puts = [];
  const gw = { uid: 'UID', call: async (method, path, body) => {
    if (method === 'PUT') puts.push(body);
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID')) return { ok: true, status: 200, json: { _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 3, workflowData: { templates: structuredClone(templates) } } };
    if (path.includes('sticky-notes-all')) return { ok: true, status: 200, json: { data: [], count: 0 } };
    return { ok: true, status: 200, json: path.includes('/trigger') ? { triggers: [] } : path.includes('customFields') ? { customFields: [] } : path.includes('customValues') ? { customValues: [] } : path.includes('/tags') ? { tags: [] } : path.includes('validate-assets') ? { errors: [], warnings: [] } : {} };
  } };
  return { gw, puts };
}
const ask = (gw, args) => edit({ locationId: 'LOC', workflowId: 'WID', ...args }, { makeGw: () => gw, state: { tokenFile: join(tempDir('ghl-removes-'), 'tok.txt') } });
const ops = [{ op: 'deleteContainer', containerId: 'if' }];

test('the preview of a delete lists every step that goes, by name, with the count', async () => {
  const { gw, puts } = gateway(looped());
  const r = await ask(gw, { ops });
  assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 600));
  assert.deepEqual(r.data.preview.opResults[0].removes, { count: 4, steps: [
    { id: 'if', name: 'Check', type: 'if_else' }, { id: 'yes', name: 'yes', type: 'if_else' }, { id: 'no', name: 'no', type: 'if_else' }, { id: 't1', name: 'Step t1', type: 'add_contact_tag' }] });
  assert.deepEqual(r.data.preview.stepCount, { before: 8, after: 4 });
  assert.equal(puts.length, 0);
});

test('an edit that would take a step it does not name is refused, with the names, and nothing is written', async () => {
  const { gw, puts } = gateway(looped({ p: { parent: 'yes' } }));   // a wrong scope: p stands before the If/Else and says it stands in it
  const r = await ask(gw, { ops, confirm: true });
  assert.equal(r.ok, false); assert.match(JSON.stringify(r), /EDIT_REMOVES_MORE[^]*1 step\(s\)[^]*'Step p'/);
  assert.equal(puts.length, 0);
});
