// bl-1579: HighLevel replaces the whole record on PUT /customValues/{id}: a body with the new name alone emptied the value, and the tool
// said ok, because it looked at the name only (seen live 2026-12-23). So an update sends the whole record and compares the whole row.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const LOC = 'LocPermitted00000001', ID = 'Row00000000000000001';
/** A server that stores exactly what a PUT says. `loses`: what it drops on every PUT, also when it was sent. */
function server(kind, row, { loses = [] } = {}) {
  const rows = [structuredClone(row)], puts = [];
  const call = async (method, path, body) => {
    if (method === 'GET') return { ok: true, status: 200, json: { [kind]: structuredClone(rows) } };
    if (method === 'PUT') { puts.push(body); const { name, value, placeholder, ...rest } = rows[0]; rows[0] = { ...rest, ...body, dateUpdated: 'later' }; for (const k of loses) delete rows[0][k]; return { ok: true, status: 200, json: {} }; }
    throw new Error(`${method} ${path}`);
  };
  return { rows, puts, call };
}
const run = async (name, s, args) => TOOLS.find((t) => t.name === name).handler({ locationId: LOC, action: 'update', id: ID, ...args }, { state: {}, sleep: async () => {}, makeGw: () => ({ loc: LOC, call: s.call }) });
const VALUE = { id: ID, name: 'Phone line', value: 'Call us at noon', fieldKey: '{{ custom_values.phone_line }}' };

test('a new name keeps the value', async () => {
  const s = server('customValues', VALUE), r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Main line', value: 'Call us at noon' }]); assert.equal(s.rows[0].value, 'Call us at noon');
});
test('a new value keeps the name', async () => {
  const s = server('customValues', VALUE), r = await run('manage_custom_value', s, { expectedName: 'Phone line', value: 'Closed', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Phone line', value: 'Closed' }]); assert.equal(s.rows[0].name, 'Phone line');
});
test('an empty text on purpose empties the value', async () => {
  const s = server('customValues', VALUE), r = await run('manage_custom_value', s, { expectedName: 'Phone line', value: '', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Phone line', value: '' }]);
});
test('a value with a secret stays what it is, and the answer does not show it', async () => {
  const secret = `Use Bearer eyJ${'a'.repeat(24)}.eyJ${'b'.repeat(24)}.${'c'.repeat(30)} here`, s = server('customValues', { ...VALUE, value: secret }), r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true });
  assert.equal(r.ok, true); assert.equal(s.puts[0].value, secret); assert.doesNotMatch(JSON.stringify(r), /eyJ/);
});
test('the preview says what is kept', async () => {
  const s = server('customValues', VALUE), r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line' });
  assert.equal(r.code, 'CONFIRM_REQUIRED'); assert.deepEqual(r.data.preview.to, { name: 'Main line' }); assert.deepEqual(r.data.preview.kept, ['value']); assert.deepEqual(s.puts, []);
});
test('a stored row without a value: a new name is sent alone', async () => {
  const { value: _, ...bare } = VALUE, s = server('customValues', bare), r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Main line' }]);
});
test('a new name for a custom field keeps its placeholder', async () => {
  const s = server('customFields', { id: ID, name: 'Size', dataType: 'TEXT', placeholder: 'For example M', position: 50 }), r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true });
  assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Shirt size', placeholder: 'For example M' }]); assert.equal(s.rows[0].placeholder, 'For example M');
});
test('the preview of a new value does not show the stored secret', async () => {
  const s = server('customValues', { ...VALUE, value: `Use Bearer eyJ${'a'.repeat(24)}.eyJ${'b'.repeat(24)}.${'c'.repeat(30)} here` }), r = await run('manage_custom_value', s, { expectedName: 'Phone line', value: 'Closed' });
  assert.equal(r.code, 'CONFIRM_REQUIRED'); assert.doesNotMatch(JSON.stringify(r), /eyJ/); assert.match(r.data.preview.from.value, /^Use Bearer <redacted>/);
});
test('a file field and a list of text boxes get no new name here: one would lose its file types, the other is refused by HighLevel (live 2026-12-23)', async () => {
  for (const dataType of ['FILE_UPLOAD', 'TEXTBOX_LIST']) for (const confirm of [false, true]) {
    const s = server('customFields', { id: ID, name: 'Papers', dataType, picklistOptions: ['.pdf'] }), r = await run('manage_custom_field', s, { expectedName: 'Papers', name: 'Documents', confirm });
    assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.remediation, /HighLevel/); assert.deepEqual(s.puts, []);
  }
});
test('something else in the row is lost: the answer is not ok and names it', async () => {
  const field = { id: ID, name: 'Size', dataType: 'SINGLE_OPTIONS', picklistOptions: ['S', 'M'], position: 50 }, s = server('customFields', field, { loses: ['picklistOptions'] });
  const r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true });
  assert.equal(r.ok, false); assert.match(`${r.detail} ${r.remediation}`, /picklistOptions/); assert.deepEqual(r.data.before.picklistOptions, ['S', 'M']); assert.equal(s.puts.length, 1);
});
test('a merge key that changed is named: texts that use the old one would stay empty', async () => {
  const s = server('customValues', VALUE); const call = s.call; s.call = async (m, p, b) => { const r = await call(m, p, b); if (m === 'PUT') s.rows[0].fieldKey = '{{ custom_values.main_line }}'; return r; };
  const r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true }); assert.equal(r.ok, false); assert.match(r.detail, /fieldKey/); assert.equal(r.data.before.fieldKey, VALUE.fieldKey);
});
