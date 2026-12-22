// A finder that loses its filter takes ANY record, and nothing says so (bl-1509). The build refuses a finder with no filter
// or with the filters in the wrong place (silent-failure.test.mjs). Here: a row that is written with the stored names, and an
// edit that empties the filters of a finder. Every id here is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { applyOps } from './edit-driver.mjs';
import { liftWorkflow } from './lift.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog();
const ctx = (seed = 'c', extra = {}) => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: makeSeededIdGen(seed), catalog, warn: () => {}, ...extra });
const refusal = (run) => { try { run(); } catch (e) { return e; } return null; };
const HOOK = [{ ref: 'h', type: 'inbound_webhook', name: 'hook', filters: [] }];
const build = (type, find) => compile({ name: 'WF', triggers: HOOK, graph: [{ ref: 'f', kind: 'action', type, name: 'Find it', find, onFound: [], onNotFound: [] }] }, ctx())._templates;
const PIPE = { field: 'pipeline_id', operator: 'eq', value: 'PID' };
const STORED = { __customInputs__: {}, filterField: 'pipeline_id', value: 'eq', secondValue: 'PID' };
/** The object that the message shows after `what`, as JSON. */
const shown = (e, what) => JSON.parse(e.message.slice(e.message.indexOf(`${what} {`) + what.length + 1).split('\n')[0]);

test('build: a row with the stored names is refused, and the message shows it in the author form', () => {
  for (const row of [{ filterField: 'pipeline_id', value: 'eq', secondValue: 'PID' }, { filterField: 'pipeline_id', secondValue: 'PID' }, { field: 'pipeline_id', value: 'eq', secondValue: 'PID' }, { field: 'pipeline_id', secondValue: 'PID' }, STORED]) {
    const e = refusal(() => build('find_opportunity', { sorting: 'latest', filters: [row] }));
    assert.equal(e?.code, 'FIND_FILTER_ROW', JSON.stringify(row));
    assert.match(e.message, /'Find it'/);
    const find = shown(e, 'find:');
    assert.deepEqual(find, { sorting: 'latest', filters: [PIPE] });
    assert.deepEqual(build('find_opportunity', find)[0].attributes.__customInputFields__, [STORED], 'the form in the message builds');
  }
  const company = refusal(() => build('co_find_company_record', { filters: [{ filterField: 'business.name__TEXT', valueField: 'Acme' }] }));
  assert.equal(company?.code, 'FIND_FILTER_ROW');
  assert.deepEqual(shown(company, 'find:'), { filters: [{ field: 'business.name__TEXT', value: 'Acme' }] });
});

test('build: a row with no field or no value is refused, and the hole is named', () => {
  for (const [row, hole] of [[{ operator: 'eq', value: 'PID' }, '<field>'], [{ field: 'pipeline_id' }, '<value>'], [{ field: 'pipeline_id', value: '' }, '<value>'], [{}, '<field>'], [null, '<field>']]) {
    const e = refusal(() => build('find_opportunity', { filters: [PIPE, row] }));
    assert.equal(e?.code, 'FIND_FILTER_ROW', JSON.stringify(row));
    assert.ok(e.message.includes(hole), e.message);
    assert.match(e.message, /row 2/);
  }
  // matchAny does not excuse a broken row.
  assert.equal(refusal(() => build('find_opportunity', { matchAny: true, filters: [{ filterField: 'pipeline_id', secondValue: 'PID' }] }))?.code, 'FIND_FILTER_ROW');
  // Forms that work today stay as they are.
  for (const row of [PIPE, { field: 'pipeline_id', value: 'PID' }, { field: 'name', operator: 'contains', value: '{{contact.name}}' }]) assert.equal(refusal(() => build('find_opportunity', { filters: [row] })), null, JSON.stringify(row));
});

const edit = (T, attrPatch) => applyOps(structuredClone(T), [{ op: 'modifyStep', stepId: T[0].id, attrPatch }], { ctx: ctx('e'), idGen: makeSeededIdGen('f'), stepIndexCounter: {} }).templates[0].attributes;

test('edit: modifyStep cannot empty the filters of a finder without saying so', () => {
  const T = build('find_opportunity', { filters: [PIPE] });
  for (const patch of [{ __customInputFields__: [] }, { __customInputFields__: null }, { sorting: 'earliest', __customInputFields__: [] }]) {
    const e = refusal(() => edit(T, patch));
    assert.equal(e?.code, 'FIND_FILTERS_MISSING', JSON.stringify(patch));
    assert.match(e.message, /find: \{ matchAny: true \}/);
  }
  const any = edit(T, { __customInputFields__: [], find: { matchAny: true } });
  assert.deepEqual(any.__customInputFields__, []);
  assert.ok(!('find' in any), 'our own word is never sent to GHL');
  assert.deepEqual(edit(T, { find: { matchAny: true } }).__customInputFields__, []);
  assert.deepEqual(edit(T, { sorting: 'earliest' }).__customInputFields__, [STORED], 'a patch on another key keeps them');
  // A finder stored with no filter can still be edited.
  const empty = build('find_opportunity', { matchAny: true });
  assert.equal(edit(empty, { sorting: 'earliest' }).sorting, 'earliest');
  assert.deepEqual(edit(empty, { sorting: 'earliest', __customInputFields__: [] }).__customInputFields__, []);
});

test('edit: filters in the author form are refused in a patch, and the message shows the patch that works', () => {
  const T = build('find_opportunity', { filters: [PIPE] });
  const NEW = { field: 'pipeline_id', operator: 'eq', value: 'PID-2' };
  for (const patch of [{ find: { filters: [NEW] } }, { filters: [NEW] }, { __customInputFields__: [NEW] }, { __customInputFields__: [{ filterField: 'pipeline_id', value: 'PID-2' }] }]) {
    const e = refusal(() => edit(T, patch));
    assert.ok(['FIND_FILTERS_MISPLACED', 'FIND_FILTER_ROW'].includes(e?.code), `${e?.code} ${JSON.stringify(patch)}`);
    if (JSON.stringify(patch).includes('"operator"')) assert.deepEqual(edit(T, shown(e, 'attrPatch:')).__customInputFields__, [{ ...STORED, secondValue: 'PID-2' }], 'the patch in the message works');
  }
  const e = refusal(() => edit(T, { find: { sorting: 'earliest', filters: [NEW] } }));
  assert.equal(edit(T, shown(e, 'attrPatch:')).sorting, 'earliest');
});

test('edit: the company finder and find_contact keep at least one row; there is no matchAny for them', () => {
  const company = build('co_find_company_record', { filters: [{ field: 'business.name__TEXT', value: 'Acme' }] });
  for (const patch of [{ __customInputFields__: [] }, { __customInputFields__: [], find: { matchAny: true } }]) {
    const e = refusal(() => edit(company, patch));
    assert.equal(e?.code, 'FIND_FILTERS_MISSING'); assert.doesNotMatch(e.message, /matchAny: true/);
  }
  const contact = build('find_contact', { fields: [{ field: 'email', value: '{{contact.email}}' }] });
  assert.equal(refusal(() => edit(contact, { fields: [] }))?.code, 'FIND_FILTERS_MISSING');
  assert.deepEqual(edit(contact, { fields: [{ field: 'phone', value: '{{contact.phone}}' }] }).fields.map((r) => r.field), ['phone']);
});

test('a stored finder with a broken row is still lifted, and comes back as it was', () => {
  const T = build('find_opportunity', { filters: [PIPE] });
  delete T[0].attributes.__customInputFields__[0].secondValue;
  const lifted = liftWorkflow({ doc: { name: 'WF', locationId: 'LOC', companyId: 'CID', workflowData: { templates: T } } }, { catalog });
  assert.ok(lifted.ir);
  const again = compile(structuredClone(lifted.ir), ctx('r', { pinIds: true, pins: lifted.ir.stored.pins })).autoSaveBody.workflowData.templates;
  assert.deepEqual(again.find((t) => t.id === T[0].id).attributes.__customInputFields__, T[0].attributes.__customInputFields__);
});
