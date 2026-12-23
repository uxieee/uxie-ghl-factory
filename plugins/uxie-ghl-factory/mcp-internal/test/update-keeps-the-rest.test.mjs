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
    // As HighLevel does: the row of a custom field in the list has no description, the field by its id has it.
    if (method === 'GET' && path.endsWith(ID)) return { ok: true, status: 200, json: { [kind.slice(0, -1)]: structuredClone(rows[0]) } };
    if (method === 'GET') return { ok: true, status: 200, json: { [kind]: rows.map(({ description, ...r }) => structuredClone(kind === 'customFields' ? r : { ...r, ...(description === undefined ? {} : { description }) })) } };
    if (method === 'PUT') { puts.push(body); const { name, value, placeholder, description, ...rest } = rows[0]; rows[0] = { ...rest, ...body, dateUpdated: 'later' }; for (const k of loses) delete rows[0][k]; return { ok: true, status: 200, json: {} }; }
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
test('something else in the row is lost: the answer is not ok and names it', async () => {
  const field = { id: ID, name: 'Size', dataType: 'SINGLE_OPTIONS', picklistOptions: ['S', 'M'], position: 50 }, s = server('customFields', field, { loses: ['picklistOptions'] });
  const r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true });
  assert.equal(r.ok, false); assert.match(`${r.detail} ${r.remediation}`, /picklistOptions/); assert.deepEqual(r.data.before.picklistOptions, ['S', 'M']); assert.equal(s.puts.length, 1);
});
test('a merge key that changed is named: texts that use the old one would stay empty', async () => {
  const s = server('customValues', VALUE); const call = s.call; s.call = async (m, p, b) => { const r = await call(m, p, b); if (m === 'PUT') s.rows[0].fieldKey = '{{ custom_values.main_line }}'; return r; };
  const r = await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true }); assert.equal(r.ok, false); assert.match(r.detail, /fieldKey/); assert.equal(r.data.before.fieldKey, VALUE.fieldKey);
});

test('a value in a folder stays there (live 2026-12-23): no warning before it, and a lost folder is an error', async () => {
  const filed = { ...VALUE, parentId: 'Folder00000000000001' }, change = { expectedName: 'Phone line', name: 'Main line' };
  const p = await run('manage_custom_value', server('customValues', filed), change); assert.equal('notSent' in p.data.preview, false); assert.equal('note' in p.data.preview, false);
  assert.equal((await run('manage_custom_value', server('customValues', filed), { ...change, confirm: true })).ok, true);
  const lost = await run('manage_custom_value', server('customValues', filed, { loses: ['parentId'] }), { ...change, confirm: true }); assert.equal(lost.ok, false); assert.match(lost.detail, /parentId/); assert.equal(lost.data.before.parentId, filed.parentId); assert.equal(lost.data.now.parentId, null);
});
test('what is stored already is not sent again', async () => {
  for (const same of [{ name: 'Phone line' }, { value: 'Call us at noon' }, { name: 'Phone line', value: 'Call us at noon' }]) { const s = server('customValues', VALUE), r = await run('manage_custom_value', s, { expectedName: 'Phone line', ...same, confirm: true }); assert.equal(r.ok, true); assert.equal(r.data.unchanged, true); assert.deepEqual(s.puts, []); }
});
test('the preview of an empty text shows the old one', async () => {
  const p = await run('manage_custom_value', server('customValues', VALUE), { expectedName: 'Phone line', value: '' }); assert.deepEqual(p.data.preview.becomesEmpty, { value: 'Call us at noon' });
});
test('an update that a late list does not show at once is read again, not sent again; one that never shows is not saved', async () => {
  for (const late of [2, 99]) {
    const s = server('customValues', VALUE), call = s.call; let gets = 0; s.call = async (m, p, b) => (m === 'GET' && (gets += 1) > 1 && gets <= late ? { ok: true, status: 200, json: { customValues: [VALUE] } } : call(m, p, b));
    const r = await run('manage_custom_value', s, { expectedName: 'Phone line', value: 'Closed', confirm: true }); assert.equal(s.puts.length, 1);
    if (late === 2) { assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.data.readBacks, 2); } else { assert.equal(r.code, 'VERIFY_FAILED'); assert.equal(r.data.answer, 'not-saved'); assert.equal(gets, 4); }
  }
});
const FILES = { id: ID, name: 'Papers', dataType: 'FILE_UPLOAD', placeholder: '', picklistOptions: ['.pdf', '.docx'], isMultiFileAllowed: true, maxFileLimit: 2 };
test('a file field keeps its file types with a new name, by the names that the save takes (live 2026-12-23)', async () => {
  const p = await run('manage_custom_field', server('customFields', FILES), { expectedName: 'Papers', name: 'Documents' }); assert.equal(p.code, 'CONFIRM_REQUIRED', JSON.stringify(p)); assert.deepEqual(p.data.preview.kept, ['placeholder', 'picklistOptions', 'isMultiFileAllowed', 'maxFileLimit']); assert.equal('notSent' in p.data.preview, false);
  // As HighLevel does: it takes these three under the names of the create, stores them under the names of the read, and empties a list that is left out.
  const stores = (s) => { const call = s.call; s.call = async (m, path, b) => { if (m !== 'PUT') return call(m, path, b); const { acceptedFormat, isMultipleFile, maxNumberOfFiles, ...rest } = b; const r = await call(m, path, { ...rest, picklistOptions: acceptedFormat ?? [], isMultiFileAllowed: isMultipleFile, maxFileLimit: maxNumberOfFiles }); s.puts[s.puts.length - 1] = b; return r; }; return s; };
  const s = stores(server('customFields', FILES)), r = await run('manage_custom_field', s, { expectedName: 'Papers', name: 'Documents', confirm: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Documents', placeholder: '', acceptedFormat: ['.pdf', '.docx'], isMultipleFile: true, maxNumberOfFiles: 2 }]); assert.deepEqual(s.rows[0].picklistOptions, ['.pdf', '.docx']);
  const every = stores(server('customFields', { ...FILES, picklistOptions: [], isMultiFileAllowed: false, maxFileLimit: 1 })); await run('manage_custom_field', every, { expectedName: 'Papers', name: 'Documents', confirm: true }); assert.deepEqual(every.puts, [{ name: 'Documents', placeholder: '', isMultipleFile: false, maxNumberOfFiles: 1 }], 'a field that takes every file has no list to keep');
  const text = server('customFields', { id: ID, name: 'Size', dataType: 'RADIO', picklistOptions: ['S'] }); await run('manage_custom_field', text, { expectedName: 'Size', name: 'Shirt size', confirm: true }); assert.deepEqual(text.puts, [{ name: 'Shirt size' }], 'the options of another field stay by themselves');
});
test('a list of text boxes gets no new name here: each box would get a new id', async () => {
  for (const confirm of [false, true]) { const s = server('customFields', { id: ID, name: 'Papers', dataType: 'TEXTBOX_LIST', picklistOptions: [{ id: 'a', label: 'First' }] }), r = await run('manage_custom_field', s, { expectedName: 'Papers', name: 'Documents', confirm }); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /new id/); assert.match(r.remediation, /HighLevel/); assert.deepEqual(s.puts, []); }
});
test('a new name for a custom field sends its placeholder and its description, and does not talk about fields that stay by themselves (live 2026-12-23)', async () => {
  const field = { id: ID, name: 'Size', dataType: 'RADIO', placeholder: '', description: 'As on the label', picklistOptions: ['S', 'M'], optionDisplayType: 'list', isAllowedCustomOption: false, parentId: 'Folder00000000000001', position: 50, scopes: ['a'], standard: false, model: 'contact', fieldKey: 'contact.size', locationId: LOC, documentType: 'field', dateAdded: 't' };
  const p = await run('manage_custom_field', server('customFields', field), { expectedName: 'Size', name: 'Shirt size' }); assert.deepEqual(p.data.preview.kept, ['placeholder', 'description']); assert.equal('note' in p.data.preview, false, JSON.stringify(p.data.preview));
  const s = server('customFields', field), r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true }); assert.equal(r.ok, true, JSON.stringify(r)); assert.deepEqual(s.puts, [{ name: 'Shirt size', placeholder: '', description: 'As on the label' }]);
  assert.match((await run('manage_custom_field', server('customFields', { ...field, picklistOptionsImage: [{ label: 'S' }] }), { expectedName: 'Size', name: 'Shirt size' })).data.preview.notSent.join(), /picklistOptionsImage/, 'a field that no proof has seen is named');
});
test('a custom field: the same name again sends nothing, and an update without a name says what to pass', async () => {
  const s = server('customFields', { id: ID, name: 'Size', dataType: 'TEXT' }); assert.equal((await run('manage_custom_field', s, { expectedName: 'Size', name: 'Size', confirm: true })).data.unchanged, true); assert.equal((await run('manage_custom_field', s, { expectedName: 'Size', confirm: true })).code, 'VALIDATION_FAILED'); assert.deepEqual(s.puts, []);
});
test('a description that goes with the new name of a custom field is seen, although the list never shows it', async () => {
  const s = server('customFields', { id: ID, name: 'Size', dataType: 'TEXT', placeholder: '', description: 'As on the label' }, { loses: ['description'] }), r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true });
  assert.equal(r.ok, false); assert.match(r.detail, /description/); assert.equal(r.data.before.description, 'As on the label');
});
test('a custom field that cannot be read by its id gets no new name', async () => {
  const s = server('customFields', { id: ID, name: 'Size', dataType: 'TEXT' }), call = s.call; s.call = async (m, p, b) => (m === 'GET' && p.endsWith(ID) ? { ok: false, status: 500, json: {} } : call(m, p, b));
  const r = await run('manage_custom_field', s, { expectedName: 'Size', name: 'Shirt size', confirm: true }); assert.equal(r.ok, false); assert.match(r.detail, /could not be read, so nothing was sent/); assert.deepEqual(s.puts, []);
});
test('the read of one custom field stands in the list of routes of the tool', () => {
  const routes = (name) => TOOLS.find((t) => t.name === name).capabilities.map((c) => `${c.method} ${c.path}`);
  assert.ok(routes('manage_custom_field').includes('GET /locations/{loc}/customFields/{id}')); assert.equal(routes('manage_tag').includes('GET /locations/{loc}/tags/{id}'), false);
});
test('a slow list: the answer says how old the read was, because the save writes the whole value', async () => {
  const real = Date.now, s = server('customValues', VALUE); let late = 0;
  Date.now = () => { late += 9000; return real() + late; };
  try { assert.match((await run('manage_custom_value', s, { expectedName: 'Phone line', name: 'Main line', confirm: true })).data.note ?? '', /read \d+ seconds before the save/); } finally { Date.now = real; }
});
