// An agent copies an example of the guide as it stands. So each JSON example of the two files that show steps and edit ops is parsed,
// compiled and checked here, with the ids that it names standing in a small workflow. A placeholder that is not JSON fails too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile } from './compiler.mjs';
import { applyOps, partitionOps, mergeSettingsOps, planTriggerOps } from './edit-driver.mjs';
import { validateDocument } from './write-validation.mjs';
import { buildMarketplaceIndex } from './marketplace.mjs';
import { loadCatalog } from './catalog.mjs';
import { makeSeededIdGen } from './idgen.mjs';

const catalog = loadCatalog(); let seeds = 0;
// The one app step that the guide shows, as the account would list it.
const APP = { key: 'send_outbound_whatsapp_message', version: '1.0', templateId: 'TPL-WA', inputs: ['message', 'attachment', 'connected_phone'].map((field) => ({ field, title: field, required: field === 'message' })) };
const marketplace = buildMarketplaceIndex({ assets: { actions: [{ appName: 'WhatsApp', actions: [APP] }], triggers: [] },
  modules: { actions: [{ appId: 'app-1', name: 'WhatsApp', companyName: 'WhatsApp', isInstalled: true, actions: [{ key: APP.key }] }], triggers: [] } });
const ctx = (w) => ({ loc: 'L', cid: 'C', uid: 'U', companyAge: 0, idGen: makeSeededIdGen(`g${seeds += 1}`), catalog, marketplace, warn: (m) => w.push(String(m)) });
const errorsOf = (templates) => { const r = validateDocument({ intent: 'edit', templates, triggers: [], status: 'draft', catalog }); return [...r.rules.findings, ...r.canvas.errors, ...r.engine.errors, ...r.engine.warnings].map((f) => `${f.check ?? f.code}: ${f.message}`); };
function examples(file) {
  const out = []; let start = 0, body = null;
  readFileSync(new URL(`../references/${file}`, import.meta.url), 'utf8').split('\n').forEach((line, i) => {
    if (body === null && /^```json\b/.test(line)) { body = []; start = i + 1; } else if (body && line.startsWith('```')) { out.push({ at: `${file}:${start}`, text: body.join('\n') }); body = null; } else if (body) body.push(line);
  });
  return out;
}
/** A workflow that holds every step that the ops name, with a step behind it. */
function workflowFor(ops) {
  const type = (op) => (op.attrPatch?.stageId ? ['internal_update_opportunity', { type: 'internal_update_opportunity', allowBackward: false, __customInputFields__: [['pipelineId', 'old-pipeline'], ['pipelineStageId', 'old-stage'], ['status', 'open']].map(([filterField, value]) => ({ filterField, value })), __customInputs__: {} }] : ['add_contact_tag', { tags: ['x'] }]);
  const ids = new Map(); for (const op of ops) for (const k of ['stepId', 'afterId', 'beforeId', 'containerId']) if (op[k] && !ids.has(op[k])) ids.set(op[k], type(op));
  const rows = [...ids, ['last-step', ['add_contact_tag', { tags: ['y'] }]]];
  return rows.map(([id, [t, attributes]], i) => ({ id, type: t, name: `Step ${id}`, order: i, attributes, next: rows[i + 1]?.[0] ?? null, ...(i ? { parentKey: rows[i - 1][0] } : {}) }));
}

for (const file of ['step-shapes.md', 'editing.md']) for (const { at, text } of examples(file)) {
  test(`${at}: the engine takes the example as it stands`, () => {
    const x = JSON.parse(text); const w = [];
    if (Array.isArray(x.ops)) {
      const { stepOps, triggerOps, settingsOps, stickyOps, noteOps } = partitionOps(x.ops); assert.equal(stickyOps.length + noteOps.length, 0, 'no such example yet: add it here');
      if (stepOps.length) { const T = workflowFor(stepOps); const r = applyOps(T, stepOps, { ctx: ctx(w), idGen: makeSeededIdGen('n') }); assert.ok(r.diff.createdSteps.length + r.diff.modifiedSteps.length + r.diff.deletedSteps.length); }
      if (settingsOps.length) assert.ok(mergeSettingsOps(settingsOps));
      if (triggerOps.length) assert.equal(planTriggerOps(triggerOps, { ctx: ctx(w), wid: 'W', uid: 'U', existing: [{ id: 'abc', type: 'contact_tag', name: 'Old' }, { id: 'vip', type: 'contact_tag', name: 'VIP added', conditions: [] }] }).length, triggerOps.length);
    } else if (x.id) assert.deepEqual(errorsOf([x]), []);
    else {
      const step = x.conditionType ? { kind: 'if_else', name: 'Q', branches: [{ name: 'yes', conditions: [x], then: [] }, { name: 'no', else: true, then: [] }] } : x;
      const T = compile({ name: 'W', triggers: [], graph: [step] }, ctx(w))._templates; assert.deepEqual(errorsOf(T), []);
      applyOps([{ id: 'h', type: 'add_contact_tag', name: 'Head', order: 0, next: null, attributes: { tags: ['a'] } }], [{ op: 'appendStep', step }], { ctx: ctx(w), idGen: makeSeededIdGen('n') });
    }
    assert.deepEqual(w, [], 'and without a warning');
  });
}
