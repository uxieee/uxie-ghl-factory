// bl-1516: the id of an inbound webhook trigger is the last part of its address, and that address asks for no other proof (corpus
// workflows/30-types/triggers/inbound_webhook.md). Reads must show the id, because an edit and pin_webhook_sample need it; they say what it is.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const HOOK = { id: 'hook-trigger-0001', _id: 'hook-trigger-0001', type: 'inbound_webhook', name: 'Lead form', active: true, conditions: [] };
const TAG = { id: 'tag-trigger-0001', _id: 'tag-trigger-0001', type: 'contact_tag', name: 'Tag', active: true, conditions: [{ field: 'tagsAdded', operator: 'index-of-true', value: 'x', title: 'Tag added', type: 'select' }] };
const ok = (json) => ({ status: 200, ok: true, json: structuredClone(json) });
const read = async (name, triggers, more = {}) => {
  const wf = { _id: 'WID', id: 'WID', name: 'Flow', status: 'published', version: 4, workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Tag', next: null, parentKey: null, order: 0, attributes: { type: 'add_contact_tag', tags: ['x'] } }] } };
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path) => (path.includes('/trigger') ? ok({ triggers }) : path.includes('sticky-notes-all') ? ok({ data: [], count: 0 }) : ok(wf)) };
  return TOOLS.find((t) => t.name === name).handler({ locationId: 'LOC', workflowId: 'WID', ...more }, { makeGw: () => gw, state: { tokenFile: join(tempDir('ghl-hook-id-'), 'tok.txt') } });
};
const says = (text) => { assert.match(text, /'Lead form'/); assert.match(text, /start this workflow/); assert.match(text, /report/); assert.doesNotMatch(text, /'Tag'/); };

test('an export in each form keeps the id and says that it is the secret end of the address', async () => {
  for (const format of ['document', 'spec']) {
    const r = await read('export_workflow', [HOOK, TAG], { format });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.ok(JSON.stringify(r.data).includes(HOOK.id), format); says(r.data.webhookIds);
  }
});

test('an export to a file: the answer and the file say it, because the file is what goes to other people', async () => {
  for (const format of ['document', 'spec']) {
    const writeTo = join(tempDir('ghl-hook-file-'), 'export.json');
    const r = await read('export_workflow', [HOOK], { format, writeTo });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); says(r.data.webhookIds); says(JSON.parse(readFileSync(writeTo, 'utf8')).webhookIds);
  }
});

test('the short read says it too', async () => says((await read('get_workflow_digest', [HOOK, TAG])).data.webhookIds));

test('control: a workflow without an inbound webhook gets no such line', async () => {
  for (const [name, more] of [['export_workflow', {}], ['export_workflow', { format: 'spec' }], ['get_workflow_digest', {}]]) {
    const r = await read(name, [TAG], more); assert.equal(r.ok, true); assert.equal('webhookIds' in r.data, false);
  }
});
