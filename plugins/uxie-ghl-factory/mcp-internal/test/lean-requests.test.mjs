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
