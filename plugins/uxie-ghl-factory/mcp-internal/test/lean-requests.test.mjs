// What a build and an edit ask of the account, for five kinds of workflow (bl-1572). An empty workflow asked 33 times before.
// A higher number here is a request in every build of every client: add one only when a check needs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tempDir } from './_tmp.mjs';
import { countingAccount, ask, names, KINDS } from './helpers/counting-account.mjs';

const state = () => ({ tokenFile: join(tempDir('lean-'), 'token.txt') });   // the read cache lies beside it
const BUILD = { empty: 6, 'tag and wait': 8, 'form and e-mail': 10, opportunities: 7, large: 20 };

/** A tool can look at a list right before it creates something, to know after an unclear answer if it was created. That is not counted here. */
const own = (asked) => asked.filter((r, i) => !(r.method === 'GET' && asked[i + 1]?.method === 'POST' && r.route.replace(/\/list$/, '') === asked[i + 1].route));
/** Paths asked for more than once. A workflow is read again on purpose, to see what was stored. */
const twice = (asked) => { const seen = new Set(); return own(asked).filter((r) => r.method === 'GET' && !/\/workflow\/LOC\/workflowNew/.test(r.path)).map((r) => r.path).filter((p) => seen.has(p) || !seen.add(p)); };

for (const [kind, { spec }] of Object.entries(KINDS)) {
  test(`build, ${kind}: ${BUILD[kind]} requests, and no list twice`, async () => {
    const { result, asked } = await ask(countingAccount(), 'build_workflow', { spec }, state());
    assert.equal(result.ok, true, JSON.stringify(result).slice(0, 400));
    assert.equal(own(asked).length, BUILD[kind], names(asked).join('\n'));
    assert.deepEqual(twice(asked), []);
  });
}

test('the large workflow has 15 kinds of step or more, and its names are ids in what is stored', async () => {
  const account = countingAccount();
  await ask(account, 'build_workflow', { spec: KINDS.large.spec }, state());
  const [{ workflowData }] = account.workflows.values();
  assert.ok(new Set(workflowData.templates.map((t) => t.type)).size >= 15);
  for (const id of ['userAda0000000000001', 'fieldBudget000000001', 'workflowOther0000001', 'offerCourse000000001', 'pipeSales0000000001', 'stageWon00000000001']) assert.ok(JSON.stringify(workflowData).includes(id), id);
});

const PREVIEW = { empty: 5, 'tag and wait': 5, 'form and e-mail': 6, opportunities: 6, large: 6 };   // and three more to write and to look at what is stored
for (const [kind, { spec, ops }] of Object.entries(KINDS)) {
  test(`edit, ${kind}: ${PREVIEW[kind]} requests for the preview, and ${PREVIEW[kind] + 3} for the write`, async () => {
    const account = countingAccount(); const at = state();
    const { result: { data: { wid: workflowId } } } = await ask(account, 'build_workflow', { spec }, at);
    const id = (name) => account.workflows.get(workflowId).workflowData.templates.find((t) => t.name === name)?.id;
    const preview = await ask(account, 'edit_workflow', { workflowId, ops: ops(id) }, at);
    assert.equal(preview.asked.length, PREVIEW[kind], names(preview.asked).join('\n'));
    const write = await ask(account, 'edit_workflow', { workflowId, ops: ops(id), confirm: true }, at);
    assert.equal(write.result.ok, true, JSON.stringify(write.result).slice(0, 400));
    assert.equal(write.asked.length, PREVIEW[kind] + 3, names(write.asked).join('\n'));
    for (const { asked } of [preview, write]) assert.deepEqual(twice(asked), []);
  });
}

test('edit: a fault that HighLevel finds is compared with the stored workflow: a new one stops the edit, an old one does not', async () => {
  const fault = (body) => (body.workflowData.templates.length > 2 ? { valid: false, errorMessage: 'a fault', errorMetadata: { validationType: 'action' } } : { valid: true });
  for (const [refuses, stops] of [[fault, true], [() => ({ valid: false, errorMessage: 'an old fault', errorMetadata: { validationType: 'action' } }), false]]) {
    const how = { refuses: null }; const account = countingAccount({ refuses: (body) => how.refuses?.(body) ?? { valid: true } }); const at = state();
    const { result: { data: { wid: workflowId } } } = await ask(account, 'build_workflow', { spec: KINDS['tag and wait'].spec }, at);
    how.refuses = refuses;
    const [{ id }] = account.workflows.get(workflowId).workflowData.templates;
    const { result, asked } = await ask(account, 'edit_workflow', { workflowId, ops: KINDS['tag and wait'].ops(() => id), confirm: true }, at);
    assert.equal(asked.filter((r) => r.path.endsWith('/validate-workflows')).length, 2);
    assert.equal(result.ok, !stops, JSON.stringify(result).slice(0, 300));
    assert.equal(asked.some((r) => r.method === 'PUT'), !stops);
  }
});

test('edit: a list is read when an op needs it, a custom field and a custom value are still checked, and a list that cannot be read stops nothing', async () => {
  const run = async (html, unreadable) => {
    const account = countingAccount({ unreadable }); const at = state();
    const { result: { data: { wid: workflowId } } } = await ask(account, 'build_workflow', { spec: KINDS['tag and wait'].spec }, at);
    const { result, asked } = await ask(account, 'edit_workflow', { workflowId, ops: [{ op: 'appendStep', step: { type: 'add_notes', name: 'note', attributes: { html } } }], confirm: true }, at);
    return [result.ok, names(asked).filter((x) => /custom/.test(x)).map((x) => x.split('/').at(-1))];
  };
  assert.deepEqual(await run('{{contact.first_name}}'), [true, []]);
  assert.deepEqual(await run('{{contact.budget}}'), [true, ['search']]);
  assert.deepEqual(await run('{{contact.budgett}}'), [false, ['search']]);
  assert.deepEqual(await run('{{custom_values.brand}}'), [true, ['customValues']]);
  assert.deepEqual(await run('{{custom_values.brandd}}'), [false, ['customValues']]);
  assert.deepEqual(await run('{{contact.budgett}} {{custom_values.brandd}}', ['/locations/LOC/customFields/search', '/locations/LOC/customValues']), [true, ['search', 'customValues']]);
});

test('edit: a name that is not found while its list does not answer: the text names the list', async () => {
  const run = async (unreadable, step) => {
    const account = countingAccount({ unreadable }); const at = state();
    const { result: { data: { wid: workflowId } } } = await ask(account, 'build_workflow', { spec: KINDS['tag and wait'].spec }, at);
    const { result } = await ask(account, 'edit_workflow', { workflowId, ops: [{ op: 'appendStep', step }], confirm: true }, at);
    assert.equal(result.code, 'UNRESOLVED_DEPS');
    return result.detail;
  };
  const owner = (user) => ({ type: 'assign_user', name: 'owner', attributes: { user } });
  assert.match(await run(['/users/', '/forms/'], owner('Ada Example')), /'Ada Example'\. NOTE: these account lists could not be READ[^]*: users \(HTTP 503\)\.$/);
  assert.match(await run(['/voice-ai/agents', '/ai-employees/employees/search'], { type: 'voice_ai_outbound_call', name: 'call', attributes: { agent: 'Front desk' } }), /: agents \(HTTP 503\)\.$/);
  assert.match(await run(['/locations/LOC/customValues'], { type: 'update_custom_value', name: 'value', attributes: { customValue: 'Brand', new_value: 'x' } }), /: customValues \(no usable answer\)\.$/);
  assert.doesNotMatch(await run(['/forms/'], owner('Nobody')), /could not be READ/);
});
