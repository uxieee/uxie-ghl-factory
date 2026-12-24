// bl-727: a schedule at 25:99 went through every check and HighLevel stored it. bl-728: a date reminder set to 9 o'clock was
// stored with 8, and no answer said it (both live 2026-10-30, corpus workflows/70-research/2026-10-30-w6a-engine-correctness.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { makeSeededIdGen } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { planTriggerOps } from './edit-driver.mjs';
import { orchestrate } from './orchestrate.mjs';
import { liftWorkflow } from './lift.mjs';

const tag = { ref: 'a', kind: 'action', type: 'add_contact_tag', name: 'Tag', attributes: { tags: ['x'] } };
const DATE_FIELD = 'FIELD_RENEWAL_DATE_01';
const run = (trigger) => {
  const warnings = [];
  const ctx = { loc: 'L', cid: 'C', uid: 'U', companyAge: 27, idGen: makeSeededIdGen('s'), catalog: loadCatalog(), customFields: [], warn: (m) => warnings.push(m) };
  const r = compile({ name: 'W', triggers: [{ ref: 't', name: 'Every day', ...trigger }], graph: [tag] }, ctx);
  return { body: r.triggerBodies[0], warnings };
};
const at = (interval, value, extra = []) => ({ type: 'scheduler_trigger', filters: [{ field: 'scheduler.interval', value: interval }, ...extra, { field: `scheduler.${interval}.times`, value }] });
const days = [{ field: 'scheduler.weekly.days', value: ['monday'] }];

test('a time that no clock shows is refused, for each interval, and the refusal names it and the form', () => {
  for (const [interval, extra] of [['daily', []], ['weekly', days], ['monthly', [{ field: 'scheduler.monthly.patternType', value: 'dayOfMonth' }, { field: 'scheduler.monthly.days', value: ['1'] }]]]) {
    for (const bad of ['25:99', '24:00', '9:00', '9am', 900, '']) {
      assert.throws(() => run(at(interval, ['09:00', bad], extra)), (e) => e.code === 'SCHEDULE_TIME' && e.message.includes(`'${bad}'`) && /'09:00'/.test(e.message) && /Every day/.test(e.message), `${interval} ${bad}`);
    }
  }
  assert.throws(() => run(at('daily', '25:99')), (e) => e.code === 'SCHEDULE_TIME');
});

test('real times go through as they are; one beside the quarter hours is told, because nobody saw it run', () => {
  const good = run(at('daily', ['00:00', '09:15', '23:45']));
  assert.deepEqual(good.body.conditions[1].value, ['00:00', '09:15', '23:45']);
  assert.equal(good.warnings.some((w) => /SCHEDULE_TIME/.test(w)), false);
  const off = run(at('daily', ['09:10', '09:15']));
  const told = off.warnings.filter((w) => /SCHEDULE_TIME/.test(w));
  assert.equal(told.length, 1); assert.match(told[0], /09:10/); assert.doesNotMatch(told[0], /09:15/); assert.match(told[0], /quarter/);
});

const stored = (value) => ({ id: 'TRIG', type: 'scheduler_trigger', name: 'Every day', conditions: [
  { operator: '==', field: 'scheduler.interval', value: 'daily', title: 'Interval', type: 'select' },
  { operator: '==', field: 'scheduler.daily.times', value, title: 'At what time', type: 'multiselect' }] });
const plan = (op, existing = [], warn = () => {}) => planTriggerOps([op], { ctx: { catalog: loadCatalog(), customFields: [], warn }, wid: 'W', uid: 'U', existing, workflowStatus: 'draft' });

test('an edit refuses the same time in a new trigger, in new filters and in rows of the stored form', () => {
  const rows = stored(['25:99']).conditions;
  assert.throws(() => plan({ op: 'addTrigger', trigger: { type: 'scheduler_trigger', name: 'N', filters: at('daily', ['25:99']).filters } }), (e) => e.code === 'SCHEDULE_TIME');
  assert.throws(() => plan({ op: 'addTrigger', trigger: { type: 'scheduler_trigger', name: 'N', conditions: rows } }), (e) => e.code === 'SCHEDULE_TIME');
  assert.throws(() => plan({ op: 'modifyTrigger', triggerId: 'TRIG', trigger: { filters: at('daily', ['25:99']).filters } }, [stored(['09:00'])]), (e) => e.code === 'SCHEDULE_TIME');
  assert.throws(() => plan({ op: 'modifyTrigger', triggerId: 'TRIG', trigger: { conditions: rows } }, [stored(['09:00'])]), (e) => e.code === 'SCHEDULE_TIME');
});

test('a wrong time that HighLevel holds already does not stop an edit of something else, and is told', () => {
  const warnings = [];
  const [p] = plan({ op: 'modifyTrigger', triggerId: 'TRIG', trigger: { name: 'New name' } }, [stored(['25:99'])], (m) => warnings.push(m));
  assert.equal(p.body.name, 'New name'); assert.deepEqual(p.body.conditions[1].value, ['25:99']);
  assert.equal(warnings.filter((w) => /SCHEDULE_TIME/.test(w) && /25:99/.test(w)).length, 1);
});

test('a stored schedule at 25:99 stays in the lifted spec, and is told; a new build of that time is still refused', () => {
  const catalog = loadCatalog();
  const built = compile({ name: 'W', triggers: [{ ref: 't', name: 'Every day', ...at('daily', ['09:00']) }], graph: [tag] }, { loc: 'L', cid: 'C', uid: 'U', companyAge: 27, idGen: makeSeededIdGen('s'), catalog, customFields: [], warn: () => {} });
  const lifted = liftWorkflow({
    doc: { name: 'W', locationId: 'L', companyId: 'C', meta: built.autoSaveBody.meta, workflowData: structuredClone(built.autoSaveBody.workflowData) },
    triggers: [stored(['25:99'])],
  }, { catalog });
  assert.ok(lifted.ir, JSON.stringify(lifted.refusals));
  assert.equal(lifted.ir.triggers.length, 1);
  assert.deepEqual(lifted.ir.triggers[0].filters.find((f) => f.field === 'scheduler.daily.times').value, ['25:99']);
  assert.equal(lifted.refusals.some((r) => r.code === 'SCHEDULE_TIME'), false);
  assert.match((lifted.report.warnings ?? []).join('\n'), /25:99/);
  assert.equal(lifted.ir.stored.triggers, undefined);
  assert.throws(() => compile({ name: 'W', triggers: structuredClone(lifted.ir.triggers), graph: [tag] }, { loc: 'L', cid: 'C', uid: 'U', companyAge: 27, idGen: makeSeededIdGen('n'), catalog, customFields: [], warn: () => {} }), (e) => e.code === 'SCHEDULE_TIME');
});

const reminder = (config) => ({ type: 'custom_date_reminder', name: 'Renewal', config: { field: DATE_FIELD, ...config } });
const hourLines = (list) => list.filter((w) => /DATE_REMINDER/.test(w));

test('before the write: another hour than 8 gets a word, 8 and no hour get none', () => {
  for (const config of [{}, { runHour: 8 }, { runHour: '8' }, { runHour: '08' }]) assert.deepEqual(hourLines(run(reminder(config)).warnings), [], JSON.stringify(config));
  const nine = hourLines(run(reminder({ runHour: 9 })).warnings);
  assert.equal(nine.length, 1); assert.match(nine[0], /Renewal/); assert.match(nine[0], /9 o'clock/); assert.match(nine[0], /8 o'clock/);
});

// HighLevel, as far as a build asks it: `keep` says what it stores for a trigger.
const highLevel = (keep) => {
  const rows = [];
  return { loc: 'LOC', uid: 'UID', call: async (method, path, body) => {
    if (method === 'GET' && /\/tags$/.test(path)) return { ok: true, status: 200, json: { tags: [{ name: 'x' }] } };
    if (method === 'GET' && path.includes('/customFields')) return { ok: true, status: 200, json: { customFields: [{ id: DATE_FIELD, name: 'Renewal date', fieldKey: 'contact.renewal_date', dataType: 'DATE', model: 'contact' }] } };
    if (method === 'POST' && /\/workflow\/[^/]+$/.test(path)) return { ok: true, status: 200, json: { id: 'WID_1' } };
    if (method === 'POST' && path.includes('/trigger')) { rows.push({ ...keep(structuredClone(body)), id: 'TRIG_1' }); return { ok: true, status: 200, json: { id: 'TRIG_1' } }; }
    if (method === 'GET' && path.includes('/trigger?workflowId=')) return { ok: true, status: 200, json: { triggers: rows } };
    if (method === 'GET' && path.includes('/workflow/')) return { ok: true, status: 200, json: { status: 'draft', workflowData: { templates: [{ id: 'WID_1', type: 'add_contact_tag', attributes: { tags: ['x'] } }] } } };
    return { ok: true, status: 200, json: {} };
  } };
};
const eight = (body) => ({ ...body, custom_date_reminder_config: { ...body.custom_date_reminder_config, runHour: '8' } });
const build = async (config, keep) => orchestrate({ name: 'W', triggers: [{ ref: 't', ...reminder(config) }], graph: [tag] }, highLevel(keep));

test('after the build: the hour that HighLevel kept is compared with the hour that was sent', async () => {
  const kept8 = await build({ runHour: 9 }, eight);
  const told = kept8.warnings.filter((w) => /DATE_REMINDER_NOT_AS_SENT/.test(w));
  assert.equal(told.length, 1, JSON.stringify(kept8.warnings)); assert.match(told[0], /'Renewal' runs at 8 o'clock, not at 9/);
  const asSent = await build({ runHour: 9 }, (b) => b);
  assert.equal(asSent.warnings.some((w) => /DATE_REMINDER_NOT_AS_SENT/.test(w)), false);
  assert.equal((await build({}, eight)).warnings.some((w) => /DATE_REMINDER/.test(w)), false);
});

test('after the build: other days and a lost schedule are told too', async () => {
  const days = await build({ offsetDays: -3 }, (b) => ({ ...b, custom_date_reminder_config: { ...b.custom_date_reminder_config, offsetDays: 0 } }));
  assert.match(days.warnings.join('\n'), /DATE_REMINDER_NOT_AS_SENT: 'Renewal'.*offsetDays 0, not -3/);
  const lost = await build({}, ({ custom_date_reminder_config, ...rest }) => rest);
  assert.match(lost.warnings.join('\n'), /DATE_REMINDER_NOT_AS_SENT: 'Renewal'.*no schedule/);
});
