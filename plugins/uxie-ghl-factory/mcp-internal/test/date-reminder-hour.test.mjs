// bl-728: a date reminder set to 9 o'clock is stored with 8. The edit's own check compared rows and names, not the hour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const edit = TOOLS.find((t) => t.name === 'edit_workflow');
const DATE_FIELD = 'FIELD_RENEWAL_DATE_01';
const ok = (json) => ({ status: 200, ok: true, json: structuredClone(json) });
const row = (runHour) => ({ id: 'TRIG', _id: 'TRIG', type: 'custom_date_reminder', name: 'Renewal', masterType: 'highlevel', active: false, match_year: false, date_updated: '2026-10-01T00:00:00.000Z',
  custom_date_reminder_config: { recordType: 'contact', customDateFieldId: DATE_FIELD, customDateFieldType: 'DATE', matchYear: false, offsetDays: 0, runHour, timezone: '', last_run: '' },
  conditions: [{ operator: 'custom-field-eq', field: 'contact.customFields', value: DATE_FIELD, title: 'Contact date field', type: 'select', id: 'custom-field' }], actions: [{ workflow_id: 'WID', type: 'add_to_workflow' }] });
// HighLevel as measured on 2026-10-30: whatever hour comes in, 8 is stored.
const world = (rows, keep = '8') => {
  const wf = { _id: 'WID', id: 'WID', name: 'W', status: 'draft', version: 3, workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Tag', next: null, parentKey: null, order: 0, attributes: { tags: ['x'] } }] } };
  let triggers = structuredClone(rows);
  const store = (body) => ({ ...body, custom_date_reminder_config: { ...body.custom_date_reminder_config, runHour: keep ?? body.custom_date_reminder_config.runHour } });
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    if (path === '/workflow/LOC/trigger?workflowId=WID') return ok({ triggers });
    if (method === 'POST' && path === '/workflow/LOC/trigger') { const { workflowId, ...rest } = store(structuredClone(body)); triggers.push({ ...rest, id: 'NEW', _id: 'NEW', workflow_id: workflowId }); return ok({ id: 'NEW' }); }
    if (method === 'PUT' && path === '/workflow/LOC/trigger/TRIG') { triggers = triggers.map((t) => (t.id === 'TRIG' ? { ...store(structuredClone(body)), date_updated: '2026-12-01T00:00:00.000Z' } : t)); return ok({ id: 'TRIG' }); }
    if (path.startsWith('/workflow/LOC/WID')) return ok(wf);
    if (path.includes('/customFields/search')) return ok({ customFields: [{ id: DATE_FIELD, name: 'Renewal date', fieldKey: 'contact.renewal_date', dataType: 'DATE', model: 'contact' }] });
    if (path === '/locations/LOC/customValues') return ok({ customValues: [] });
    if (path === '/locations/LOC/tags') return ok({ tags: [{ name: 'x' }] });
    return { status: 404, ok: false, json: {} };
  } };
  return { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, sleep: async () => {} };
};
const call = async (deps, ops) => edit.handler({ locationId: 'LOC', workflowId: 'WID', ops, confirm: true }, deps);
const told = (r) => (r.data?.warnings ?? []).filter((w) => /DATE_REMINDER_NOT_AS_SENT/.test(w));
const add = (runHour) => [{ op: 'addTrigger', trigger: { type: 'custom_date_reminder', name: 'Renewal', config: { field: DATE_FIELD, runHour } } }];

test('a new date reminder: the answer is saved and says that it runs at 8 and not at 9', async () => {
  const r = await call(world([]), add(9));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
  assert.equal(told(r).length, 1); assert.match(told(r)[0], /'Renewal' runs at 8 o'clock, not at 9/);
});

test('control: 8 stored as 8, and 9 stored as 9, get no word', async () => {
  assert.deepEqual(told(await call(world([]), add(8))), []);
  assert.deepEqual(told(await call(world([], null), add(9))), []);
});

test('a new name for a reminder that still holds 9 moves it to 8, and the answer says it', async () => {
  const r = await call(world([row('9')]), [{ op: 'modifyTrigger', triggerId: 'TRIG', trigger: { name: 'Renewal 2' } }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
  assert.equal(told(r).length, 1); assert.match(told(r)[0], /'Renewal 2' runs at 8 o'clock, not at 9/);
});
