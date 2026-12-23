// allowValidationFailure:true let every fault through, and a workflow went live with one that nobody had looked at (bl-751).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateDocument, validateForWrite } from './write-validation.mjs';
import { bypassed, faultsOf, howToAllow, judge as judgeFaults, onlyIfCertain } from './allowed-faults.mjs';
import { orchestrate } from './orchestrate.mjs';
import { loadCatalog } from './catalog.mjs';

const catalog = loadCatalog();
const sms = (id, name, more = {}, step = {}) => ({ id, name, type: 'sms', order: 0, next: null, attributes: { type: 'sms', body: 'hi', ...more }, ...step });
const two = [sms('s1', 'First', { invented: 1 }), sms('s2', 'Second', { invented: 1 })];
const judge = (templates, allow, more = {}) => validateDocument({ templates, triggers: [], catalog, marketplaceTypes: new Set(), allow, ...more });

test('a named fault goes through, and another one still stops the write', () => {
  const all = judge(two, false); assert.equal(all.blocked, true); assert.equal(all.stopping.length, 2);
  const one = judge(two, ['ATTRIBUTE_KEY:First']); assert.equal(one.blocked, true); assert.equal(one.blockingLayer, 'engine'); assert.match(one.summary, /'Second'/); assert.doesNotMatch(one.summary, /'First'/); assert.deepEqual(one.passed.map((f) => f.at[0]), ['First']);
  for (const allow of [['ATTRIBUTE_KEY:First', 'ATTRIBUTE_KEY:s2'], ['ATTRIBUTE_KEY'], true]) { const r = judge(two, allow); assert.equal(r.blocked, false, JSON.stringify(allow)); assert.equal(r.passed.length, 2); assert.deepEqual(r.blockedLayers, ['engine'], 'the report still says which layer found something'); }
  for (const allow of [[], ['INNER_TYPE'], ['attribute_key'], ['ATTRIBUTE_KEY:Third'], ['First'], undefined, 'ATTRIBUTE_KEY:First']) assert.equal(judge(two, allow).stopping.length, 2, JSON.stringify(allow));
});

test('each layer has names: a rule, the flag of the canvas, a check of ours and a finding of HighLevel', async () => {
  const rule = judge([], ['checkEmptyPublish'], { intent: 'publish' }); assert.equal(rule.blocked, false); assert.equal(judge([], ['CANVAS_HAS_ERRORS'], { intent: 'publish' }).blockingLayer, 'workflow_rules');
  const flagged = [sms('s1', 'First', {}, { advanceCanvasMeta: { hasErrors: true } })]; assert.equal(judge(flagged, false, { intent: 'publish' }).blocked, true); assert.equal(judge(flagged, ['CANVAS_HAS_ERRORS:First'], { intent: 'publish' }).blocked, false);
  const finds = (...errors) => async () => ({ ok: false, status: 400, json: { valid: false, errorMetadata: { validationFailure: true, validationType: 'action', errors } } });
  const ask = (allow, ...errors) => validateForWrite({ call: finds(...errors), loc: 'L', wid: 'W', document: { workflowData: { templates: [sms('s1', 'First')] } }, catalog, marketplaceTypes: new Set(), allow });
  const field = { message: 'Fields is required.', ruleId: 'missing-required-field', stepName: "Bob's step (new)", stepType: 'sms' }, bare = { message: 'Bad step.', stepId: 's9', stepType: 'sms' };
  assert.deepEqual(howToAllow((await ask(false, field, bare)).faults), ["missing-required-field:Bob's step (new)", 'SERVER:s9']);
  assert.equal((await ask(["missing-required-field:Bob's step (new)"], field)).blocked, false); const left = await ask(["missing-required-field:Bob's step (new)"], field, bare); assert.equal(left.blocked, true); assert.equal(left.blockingLayer, 'server'); assert.doesNotMatch(left.summary, /Fields is required/);
  assert.equal((await ask(['SERVER'], bare)).blocked, true, 'SERVER is no name of a fault: it would open every one without a rule'); assert.equal((await ask(['SERVER:s9'], bare)).blocked, false);
});

test('the layer that stops the write is the first one with a fault that nobody named', () => {
  const faults = faultsOf({ rules: [{ rule: 'checkSenderAddress', message: 'm' }], engine: [{ check: 'INNER_TYPE', stepName: 'A', stepId: 'a', message: 'm' }] });
  assert.equal(judgeFaults(faults, false).blockingLayer, 'workflow_rules'); assert.equal(judgeFaults(faults, ['checkSenderAddress']).blockingLayer, 'engine'); assert.equal(judgeFaults(faults, true).blockingLayer, 'workflow_rules'); assert.equal(judgeFaults([], false).blockingLayer, null);
});

test('two steps with one name: only the id of the step lets its fault through, and the refusal says so', async () => {
  const twins = [sms('s1', 'Text', { invented: 1 }), sms('s2', 'Text', { invented: 1 }), sms('s3', 'Other', { invented: 1 })];
  const all = judge(twins, false); assert.deepEqual(howToAllow(all.faults), ['ATTRIBUTE_KEY:s1', 'ATTRIBUTE_KEY:s2', 'ATTRIBUTE_KEY:Other']); assert.match(onlyIfCertain(all), /more than one step is named 'Text'/i); assert.doesNotMatch(onlyIfCertain(judge([twins[2]], false)), /more than one step/i);
  assert.equal(judge(twins, ['ATTRIBUTE_KEY:Text']).stopping.length, 3); assert.deepEqual(judge(twins, ['ATTRIBUTE_KEY:s2']).passed.map((f) => f.line.match(/'(\w+)'/)[1]), ['Text']); assert.equal(judge(twins, ['ATTRIBUTE_KEY']).blocked, false, 'the bare name is for every step');
  // one of the two has no fault: its name is still the name of two
  assert.deepEqual(howToAllow(judge([sms('s1', 'Text'), twins[1]], false).faults), ['ATTRIBUTE_KEY:s2']);
  const call = async () => ({ ok: false, status: 400, json: { valid: false, errorMetadata: { validationFailure: true, validationType: 'action', errors: [{ message: 'Bad step.', stepId: 's2', stepName: 'Text', stepType: 'sms' }] } } }); const plain = [sms('s1', 'Text'), sms('s2', 'Text')];
  const live = (allow) => validateForWrite({ call, loc: 'L', wid: 'W', document: { workflowData: { templates: plain } }, catalog, marketplaceTypes: new Set(), allow }); assert.deepEqual(howToAllow((await live(false)).faults), ['SERVER:s2']); assert.equal((await live(['SERVER:Text'])).blocked, true); assert.equal((await live(['SERVER:s2'])).blocked, false);
});

test('what went through is said, and true gets the narrow form to write instead', () => {
  assert.equal(bypassed(judge([sms('s1', 'First')], true), true), null);
  const all = bypassed(judge(two, true), true); assert.match(all, /^VALIDATION BYPASSED \(allowValidationFailure\): ENGINE ATTRIBUTE_KEY: 'First'[^]*'Second'/); assert.match(all, /also a fault that you have not seen/); assert.ok(all.includes('allowValidationFailure: ["ATTRIBUTE_KEY:First","ATTRIBUTE_KEY:Second"]'));
  const named = bypassed(judge(two, ['ATTRIBUTE_KEY']), ['ATTRIBUTE_KEY']); assert.match(named, /'Second'/); assert.doesNotMatch(named, /not seen/);
  const some = judge(two, ['ATTRIBUTE_KEY:First']); assert.match(bypassed(some, ['ATTRIBUTE_KEY:First']), /'First'/); assert.doesNotMatch(bypassed(some, ['ATTRIBUTE_KEY:First']), /'Second'/);
});

test('a build stops at a fault that the list does not name, and says what it let through', async () => {
  const spec = () => ({ name: 'WF', triggers: [], graph: ['First', 'Second'].map((name, i) => ({ ref: `r${i}`, kind: 'action', type: 'add_contact_tag', name, attributes: { tags: ['a'] } })) });
  const run = async (allowValidationFailure, errors) => {
    const asked = []; const call = async (method, path) => {
      asked.push(`${method} ${path.split('?')[0]}`);
      if (path.endsWith('/validate-workflows')) return { ok: false, status: 400, json: { valid: false, errorMetadata: { validationFailure: true, validationType: 'action', errors } } };
      if (method === 'POST' && path === '/workflow/LOC') return { ok: true, status: 201, json: { id: 'WID' } };
      return { ok: true, status: 200, json: {} };
    };
    return { report: await orchestrate(spec(), { call, loc: 'LOC', uid: 'UID' }, { ignoreAssetErrors: true, allowValidationFailure }), saved: () => asked.includes('PUT /workflow/LOC/WID/auto-save') };
  };
  const a = { message: 'Tags is required.', ruleId: 'missing-required-field', stepName: 'First', stepType: 'add_contact_tag' }, b = { ...a, stepName: 'Second' };
  const stopped = await run(['missing-required-field:First'], [a, b]); assert.equal(stopped.report.failurePhase, 'validation_server'); assert.equal(stopped.saved(), false); assert.ok(stopped.report.aborted.includes('allowValidationFailure: ["missing-required-field:First","missing-required-field:Second"]'), stopped.report.aborted);
  const through = await run(['missing-required-field:First'], [a]); assert.equal(through.saved(), true); assert.equal(through.report.warnings.filter((w) => /^VALIDATION BYPASSED[^]*Tags is required/.test(w)).length, 1);
  const old = await run(true, [a, b]); assert.equal(old.saved(), true); assert.ok(old.report.warnings.some((w) => w.includes('["missing-required-field:First","missing-required-field:Second"]')));
});

test('a build: a fault that is found before anything is created goes through by its name; a dry run lists it all the same', async () => {
  const run = async (allowValidationFailure, dryRun = false) => {
    const asked = []; const call = async (method, path) => { asked.push(method + ' ' + path.split('?')[0]); return { ok: true, status: 200, json: method === 'POST' && path === '/workflow/LOC' ? { id: 'WID' } : path.endsWith('/validate-workflows') ? { valid: true } : {} }; };
    const spec = { name: 'WF', triggers: [], graph: [{ ref: 'c', kind: 'action', type: 'create_update_contact', name: 'Upsert', attributes: { fields: [{ field: 'city', value: 'Oslo' }] } }] };
    return { report: await orchestrate(spec, { call, loc: 'LOC', uid: 'UID' }, { ignoreAssetErrors: true, allowValidationFailure, dryRun }), saved: asked.includes('PUT /workflow/LOC/WID/auto-save') };
  };
  const stopped = await run(['checkSenderAddress']); assert.equal(stopped.report.failurePhase, 'workflow_rules'); assert.equal(stopped.saved, false);
  const through = await run(['createUpdateContactValidator']); assert.equal(through.saved, true); assert.ok(through.report.warnings.some((w) => /^VALIDATION BYPASSED[^]*createUpdateContactValidator/.test(w)));
  const dry = await run(true, true); assert.equal(dry.saved, false); assert.ok(dry.report.check.errors.some((e) => e.code === 'createUpdateContactValidator'), JSON.stringify(dry.report.check).slice(0, 300));
});
