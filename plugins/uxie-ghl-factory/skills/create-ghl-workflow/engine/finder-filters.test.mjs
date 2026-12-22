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

// The operators of the find_opportunity asset (customInputConfigGenerator): eq, not_eq, contains, not_contains, lt, gt, exists,
// not_exists. For the last two ("Is Not Empty", "Is Empty") the drawer hides the value. A date field has its start in the place
// of the operator, and its end is not required.
test('build and edit: "is empty" and "is not empty" take no value; every other operator needs one', () => {
  for (const operator of ['exists', 'not_exists']) {
    const [t] = build('find_opportunity', { filters: [PIPE, { field: 'monetary_value', operator }] });
    assert.deepEqual(JSON.parse(JSON.stringify(t.attributes.__customInputFields__[1])), { __customInputs__: {}, filterField: 'monetary_value', value: operator });
    const row = { __customInputs__: {}, filterField: 'name', value: operator };
    assert.deepEqual(edit([t], { __customInputFields__: [row] }).__customInputFields__, [row]);
    // Written the wrong way round, the advice keeps the operator.
    for (const bad of [{ filterField: 'name', value: operator }, { field: 'name', value: operator }]) {
      const e = refusal(() => build('find_opportunity', { filters: [bad] }));
      assert.equal(e?.code, 'FIND_FILTER_ROW', JSON.stringify(bad));
      assert.deepEqual(shown(e, 'find:'), { filters: [{ field: 'name', operator }] });
    }
    assert.deepEqual(shown(refusal(() => edit([t], { find: { filters: [{ field: 'name', operator }] } })), 'attrPatch:'), { __customInputFields__: [row] });
  }
  for (const operator of ['eq', 'not_eq', 'contains', 'not_contains', 'lt', 'gt', undefined]) assert.equal(refusal(() => build('find_opportunity', { filters: [{ field: 'name', operator }] }))?.code, 'FIND_FILTER_ROW', String(operator));
  for (const row of [{ field: 'custom_fields.x', operator: '2026-12-01T00:00:00+00:00' }, { field: 'custom_fields.x', operator: '2026-12-01', value: '2026-12-31' }, { field: 'name', operator: 'eq', value: 'exists' }]) assert.equal(refusal(() => build('find_opportunity', { filters: [row] })), null, JSON.stringify(row));
});

test('every advice, copied as it stands, repairs the step or is refused with a reason', () => {
  // The object after `key`, up to the brace that closes it.
  const after = (e, key) => { const from = e.message.indexOf('{', e.message.indexOf(key)); let n = 0; for (let i = from; i < e.message.length; i += 1) { n += { '{': 1, '}': -1 }[e.message[i]] ?? 0; if (!n) return e.message.slice(from, i + 1); } return null; };
  const read = (text) => new Function(`return (${text})`)();   // our own text: JSON, or the short form with bare keys
  const seen = [];
  const again = (e, run) => { const e2 = refusal(run); seen.push(e2 ? 'refused' : 'repaired'); if (e2) assert.match(e2.message, /<[A-Za-z ]+> is a hole/, `${e.message}\n→ ${e2.message}`); };
  for (const find of [{ filters: [{ filterField: 'pipeline_id', secondValue: 'PID' }] }, { filters: [{ operator: 'eq' }] }, { filters: [{ field: 'name' }] }, {}]) {
    const e = refusal(() => build('find_opportunity', find)); assert.ok(e, JSON.stringify(find));
    again(e, () => build('find_opportunity', read(after(e, 'find: '))));
  }
  for (const find of [{ filters: [{ filterField: 'business.name__TEXT', valueField: 'Acme' }] }, { filters: [{ field: 'business.name__TEXT' }] }]) { const e = refusal(() => build('co_find_company_record', find)); again(e, () => build('co_find_company_record', read(after(e, 'find: ')))); }
  const opp = build('find_opportunity', { filters: [PIPE] }), company = build('co_find_company_record', { filters: [{ field: 'business.name__TEXT', value: 'Acme' }] });
  const contact = build('find_contact', { fields: [{ field: 'email', value: '{{contact.email}}' }] });
  for (const [T, patch] of [[opp, { __customInputFields__: [] }], [opp, { find: { filters: [{ field: 'name' }] } }], [opp, { filters: [PIPE] }], [opp, { __customInputFields__: [{ filterField: 'name', value: 'eq' }] }], [opp, { find: { sorting: 'earliest' } }],
    [company, { find: { filters: [{ field: 'business.name__TEXT', value: 'B' }] } }], [company, { __customInputFields__: [{ filterField: 'business.name__TEXT' }] }], [contact, { find: { fields: [{ field: 'phone', value: '{{contact.phone}}' }] } }]]) {
    const e = refusal(() => edit(T, patch)); assert.ok(e, JSON.stringify(patch));
    again(e, () => edit(T, read(after(e, 'attrPatch: '))));
  }
  assert.ok(seen.filter((x) => x === 'repaired').length >= 7 && seen.includes('refused'), seen.join());
});

test('a hole of our own advice is refused by name', () => {
  const e = refusal(() => build('find_opportunity', { filters: [{ field: 'pipeline_id', operator: 'eq', value: '<pipelineId>' }] }));
  assert.equal(e?.code, 'FIND_FILTER_ROW'); assert.match(e.message, /<pipelineId> is a hole/);
  assert.match(refusal(() => build('co_find_company_record', { filters: [{ field: 'business.name__TEXT', value: '{{inboundWebhookRequest.<path>}}' }] })).message, /<path> is a hole/);
  assert.match(refusal(() => edit(build('find_opportunity', { filters: [PIPE] }), { __customInputFields__: [{ ...STORED, secondValue: '<value>' }] })).message, /<value> is a hole/);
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
  // The advice keeps every key of a row: type, title and includeAdditional decide what the drawer shows and where GHL looks.
  const row = { field: 'phone', value: '{{contact.phone}}', type: 'string', title: 'Phone', includeAdditional: true };
  assert.deepEqual(shown(refusal(() => edit(contact, { find: { fields: [row] } })), 'attrPatch:'), { fields: [row] });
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
