// bl-1612: a build, a preview of an edit and the answer after it say which sender the e-mails get.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { orchestrate } from '../../skills/create-ghl-workflow/engine/orchestrate.mjs';

const SETTINGS = { from_name: 'Office', from_email: 'office@example.com' };
const ok = (json) => ({ status: 200, ok: true, json: structuredClone(json) });
const mail = (id, from_name, from_email, next = null, parentKey = null) => ({ id, type: 'email', name: `Mail ${id}`, next, parentKey, order: 0, attributes: { subject: 'S', html: '<p>x</p>', from_name, from_email } });
const TAG = { id: 't1', type: 'add_contact_tag', name: 'Tag', next: null, parentKey: null, order: 0, attributes: { type: 'add_contact_tag', tags: ['a'] } };
const world = (templates, senderAddress = {}) => {
  let wf = { _id: 'WID', id: 'WID', name: 'Flow', status: 'draft', version: 3, senderAddress, workflowData: { templates } };
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    if (method === 'PUT' && path === '/workflow/LOC/WID') { wf = { ...wf, ...structuredClone(body), version: wf.version + 1 }; return ok(wf); }
    if (path.startsWith('/workflow/LOC/WID')) return ok(wf);
    if (path.includes('/trigger')) return ok({ triggers: [] });
    if (path.endsWith('/validate-assets')) return ok({ errors: [], warnings: [] });
    if (path.includes('/customFields')) return ok({ customFields: [] });
    if (path.includes('/customValues')) return ok({ customValues: [] });
    return ok({});
  } };
  return { stored: () => wf, deps: { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, sleep: async () => {} } };
};
const edit = async (w, ops, confirm) => TOOLS.find((t) => t.name === 'edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops, ...(confirm ? { confirm } : {}) }, w.deps);
const NEW = { op: 'insertAfter', afterId: 't1', step: { type: 'email', name: 'New', attributes: { subject: 'S', html: '<p>x</p>' } } };

test('an added e-mail in a workflow whose settings name a sender: saved empty, and preview and answer name the sender', async () => {
  const w = world([TAG], SETTINGS), shown = await edit(w, [NEW]);
  assert.equal(shown.code, 'CONFIRM_REQUIRED', JSON.stringify(shown).slice(0, 400)); assert.match(shown.data.preview.emailSender, /"Office" <office@example\.com>, from the settings/);
  const saved = await edit(w, [NEW], true); assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 400)); assert.match(saved.data.emailSender, /from the settings/);
  const a = w.stored().workflowData.templates.find((t) => t.type === 'email').attributes; assert.deepEqual([a.from_name, a.from_email], ['', '']);
});

test('the sender that the same edit puts into the settings counts for the step that it adds', async () => {
  const w = world([TAG]); const r = await edit(w, [{ op: 'updateSettings', settings: { senderAddress: SETTINGS } }, NEW], true); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  assert.equal(w.stored().workflowData.templates.find((t) => t.type === 'email').attributes.from_name, ''); assert.match(r.data.emailSender, /from the settings/);
});

test('a new sender in the settings does not reach a step that names its own, and the preview says for which', async () => {
  const w = world([mail('m1', '{{location.name}}', '{{location.email}}')]);
  assert.match((await edit(w, [{ op: 'updateSettings', settings: { senderAddress: SETTINGS } }])).data.preview.emailSender, /does not count for 'Mail m1'/);
});

test('control: an edit that touches neither an e-mail nor the sender says nothing', async () => {
  const w = world([mail('m1', 'Ann', 'ann@example.com', 't1'), { ...TAG, parentKey: 'm1', order: 1 }]);
  const r = await edit(w, [{ op: 'modifyStep', stepId: 't1', attrPatch: { tags: ['b'] } }]); assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 300)); assert.equal('emailSender' in r.data.preview, false);
});

test('a build says it too', async () => {
  const gw = { loc: 'LOC', uid: 'UID', call: async (method, path) => (method === 'POST' && /\/workflow\/[^/]+$/.test(path) ? ok({ id: 'WID_1' }) : path.includes('/customValues') ? ok({ customValues: [] }) : ok({ status: 'draft', workflowData: { templates: [] } })) };
  const report = await orchestrate({ name: 'W', triggers: [], settings: { senderAddress: SETTINGS }, graph: [{ ref: 'a', kind: 'action', type: 'email', name: 'Hello', attributes: { subject: 'S', html: '<p>x</p>' } }] }, gw);
  assert.equal(report.aborted, null, report.aborted); assert.match(report.emailSender, /"Office" <office@example\.com>, from the settings \(1 e-mail\)/);
});
