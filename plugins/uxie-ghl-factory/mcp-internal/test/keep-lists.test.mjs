// A change of one value keeps the values that the call does not name. The routing PATCH merges, so the tool sends only what
// changes (bl-1580). The workflow PUT REPLACES the document, so the tool itself must send what stays (bl-1581).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const run = (name, args, call) => TOOLS.find((t) => t.name === name).handler({ locationId: 'LOC', confirm: true, ...args },
  { state: { tokenFile: join(tempDir('ghl-keep-'), 'tok.txt') }, sleep: async () => {}, makeGw: () => ({ loc: 'LOC', uid: 'U', rail: 'jwt', call }) });
const answer = (json) => ({ ok: true, status: 200, json: structuredClone(json) });

test('set_agent_deployment: switching a row on keeps the excluded people, and the preview shows it', async () => {
  let row = { id: 'r1', locationId: 'LOC', agentId: 'ME', channel: 'SMS', providerId: 'SMS', agentProductType: 'conversation_ai', enabled: false, allIdentifiers: false,
    specificIdentifiers: ['+15551234567'], includeTags: [], includeTagsOperator: 'AND', excludeTags: ['customer'], excludeTagsOperator: 'OR' };
  const before = structuredClone(row);
  const call = async (method, path, body) => { if (method === 'PATCH') { assert.deepEqual(body, { enabled: true }); row = { ...row, ...body }; } return answer([row]); };
  const preview = await run('set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: true, confirm: false }, call);
  assert.deepEqual(preview.data.preview.kept.excludeTags, ['customer']); assert.deepEqual(row, before);
  const r = await run('set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: true }, call);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual(row, { ...before, enabled: true });
});

test('set_agent_deployment: an empty list of numbers alone is refused before any call, in the preview and with confirm', async () => {
  for (const confirm of [false, true]) {
    let calls = 0; const r = await run('set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: true, specificIdentifiers: [], confirm }, async () => { calls += 1; return answer([]); });
    assert.equal(r.ok, false); assert.equal(calls, 0); assert.match(JSON.stringify(r), /every number.*allIdentifiers:true.*enabled:false/);
  }
});

test('set_agent_deployment: with confirm, a refusal gives the same reason as the preview', async () => {
  const row = { id: 'r1', locationId: 'LOC', agentId: 'ME', channel: 'SMS', providerId: 'SMS', agentProductType: 'conversation_ai', enabled: false, allIdentifiers: true, excludeTags: ['vip'] };
  for (const [stored, args, why] of [[[row], { includeTags: ['vip'] }, /Pass both lists/], [[{ ...row, excludeTags: 'vip' }], {}, /could not be read as a list/], [[row, { ...row, id: 'r2' }], {}, /ambiguous/]]) {
    for (const confirm of [false, true]) {
      const seen = []; const r = await run('set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: true, ...args, confirm }, async (method) => { seen.push(method); return answer(stored); });
      assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, why); assert.deepEqual(seen, ['GET']);
    }
  }
});

test('set_agent_deployment: a second excluded tag without an operator gets the two correct forms, also with confirm', async () => {
  for (const confirm of [false, true]) {
    let writes = 0; const r = await run('set_agent_deployment', { agentId: 'ME', channel: 'SMS', enabled: true, excludeTags: ['customer', 'vip'], confirm }, async (method) => { if (method !== 'GET') writes += 1; return answer([]); });
    assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /excludeTagsOperator:"OR".*excludeTagsOperator:"AND"/); assert.equal(writes, 0);
  }
});

test('edit_workflow updateSettings: a new sender number keeps the sender name, the e-mail and the time window', async () => {
  let doc = { _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 3, timezone: 'account', window: { condition: 'when', start: '07:00', end: '20:00', days: [0, 6] },
    senderAddress: { from_name: 'Sam', from_email: 'sam@example.com', from_number: '+15551234567' }, workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Tag', order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] } }] } };
  const before = structuredClone(doc); let puts = 0;
  const call = async (method, path, body) => {
    if (method === 'PUT') { puts += 1; doc = { _id: 'WID', id: 'WID', ...structuredClone(body), version: doc.version + 1 }; return answer(doc); }
    return /\/trigger/.test(path) ? answer({ triggers: [] }) : path.startsWith('/workflow/LOC/WID') ? answer(doc) : answer({});
  };
  const r = await run('edit_workflow', { workflowId: 'WID', ops: [{ op: 'updateSettings', settings: { senderAddress: { from_number: '+1234567890' }, window: { start: '09:00' } } }] }, call);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(puts, 1);
  assert.deepEqual(doc.senderAddress, { ...before.senderAddress, from_number: '+1234567890' }); assert.deepEqual(doc.window, { ...before.window, start: '09:00' });
});
