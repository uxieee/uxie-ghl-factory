// The flow of a chat bot (workflowType "agent"): HighLevel publishes it with the first save and gives it no draft (its own screen says so,
// and live 2026-12-23 change-status answered 200 two times while every read said "published"). So no tool may promise a draft here, and
// none may send somebody to unpublish_workflows. What counts is: is one of its triggers on. And what stops it is the mode of its bot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { fast, workflows } from './helpers/public-fakes.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const text = (r) => JSON.stringify(r).slice(0, 1200);
const BOT = 'b'.repeat(20);
const OFF_CALL = `update_convai_agent {"locationId":"LOC","agentId":"${BOT}","spec":{"mode":"off"},"confirm":true}`;
const DEAD_END = /unpublish|by hand|change-status/i;

// ── build_workflow ──
/** An account whose HighLevel publishes such a flow on auto-save and keeps it published. `wakes`: the triggers come back on. */
function account({ wakes = false, lax = false, unread = null, trigger = null } = {}) {
  const db = { status: 'draft', type: undefined, templates: [], triggers: [], calls: [] };
  const j = (json, status = 200) => ({ status, ok: status < 300, json });
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    db.calls.push({ method, path });
    if (unread?.({ method, path, written: db.calls.some((c) => c.path.endsWith('/auto-save')) })) return j({ message: 'made to fail' }, 503);
    if (method === 'POST' && path === '/workflow/LOC') return j({ id: 'WID_1', status: 'draft' }, 201);
    if (method === 'PUT' && path === '/workflow/LOC/WID_1/auto-save') { Object.assign(db, { templates: body.workflowData.templates, type: body.workflowType }); if (db.type === 'agent' && !lax) db.status = 'published'; return j({}); }
    if (method === 'POST' && path === '/workflow/LOC/trigger') { if (trigger) return j(trigger, 400); const row = { ...body, id: `tr-${db.triggers.length + 1}`, active: wakes }; db.triggers.push(row); return j({ id: row.id }, 201); }
    if (method === 'GET' && path === '/workflow/LOC/trigger?workflowId=WID_1') return j({ triggers: db.triggers });
    if (method === 'GET' && path.startsWith('/workflow/LOC/WID_1?')) return j({ _id: 'WID_1', id: 'WID_1', name: 'x', status: db.status, version: 2, workflowType: db.type, workflowData: { templates: db.templates } });
    if (method === 'PUT' && path === '/workflow/LOC/change-status') return j({ success: true });
    if (path.includes('/validate-')) return j({ valid: true, errors: [], results: [] });
    if (method === 'GET') return j({ pipelines: [], calendars: [], users: [], forms: [], customFields: [], customValues: [], tags: [], employees: [], agents: [] });
    return j({ message: `no answer for ${method} ${path}` }, 404);
  } };
  return { db, deps: { state: { tokenFile: '/fixture/token.txt' }, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw } };
}
const spec = (bot = BOT) => ({ name: 'Bot flow', workflowType: 'agent', triggers: [{ ref: 'in', type: 'conv_ai_trigger', name: 'Chat Initiated', filters: [], ...(bot ? { convTriggerBotId: bot } : {}) }],
  graph: [{ ref: 'm', kind: 'action', type: 'conversationai_custom_message', name: 'Hello', attributes: { message: 'Hello', waitForReply: false } }] });
const build = (a, more = {}) => tool('build_workflow').handler({ locationId: 'LOC', spec: spec(), ...more }, a.deps);

test('build_workflow: the flow of a bot is published and its trigger is off: success, no status write, and the answer says what it read', async () => {
  const a = account(); const r = await build(a);
  assert.equal(r.ok, true, text(r)); assert.deepEqual([r.data.botFlow.status, r.data.botFlow.triggersOn], ['published', 0]);
  assert.equal(a.db.calls.some((c) => c.path.endsWith('/change-status')), false, 'HighLevel has no draft for it, so none is asked for');
  assert.match(r.data.botFlow.note, /flow of a chat bot, so HighLevel published it\. Its trigger is off, so nobody enters it\. It starts when you call publish_workflow, or when somebody opens it in the builder\./);
  assert.ok(r.data.botFlow.note.includes(OFF_CALL), r.data.botFlow.note); assert.equal(r.data.publicationNote, r.data.botFlow.note); assert.doesNotMatch(text(r.data.botFlow), DEAD_END);
  const at = (test) => a.db.calls.findLastIndex(test);
  assert.ok(at((c) => c.method === 'GET' && c.path.includes('/trigger?')) > at((c) => c.method !== 'GET'), 'the triggers are read after the last write');
});

test('build_workflow: a flow without a bot yet says to make the bot with mode "off", and a flow without a trigger says so', async () => {
  const r = await build(account(), { spec: spec(null) }); assert.equal(r.ok, true, text(r)); assert.match(r.data.botFlow.note, /mode "off"/); assert.doesNotMatch(r.data.botFlow.note, /"agentId":"b/);
});

test('build_workflow: a trigger that reads as on is a failure that names it, with the call that stops the bot, and no word that leads nowhere', async () => {
  const a = account({ wakes: true }); const r = await build(a);
  assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.detail, /"Chat Initiated" \(tr-1\) is on/); assert.equal(r.data.botFlow.triggersOn, 1); assert.equal(r.data.wid, 'WID_1');
  assert.ok(r.remediation.includes(OFF_CALL), r.remediation); assert.match(r.remediation, /Do not build it again: HighLevel does not delete such a flow/);
  assert.doesNotMatch(`${r.detail} ${r.remediation}`, DEAD_END); assert.doesNotMatch(`${r.detail} ${r.remediation}`, /Clean up|Unresolved dependencies|draft/);
});

test('build_workflow: triggers that no read shows, and a flow that no read shows, are not known, never a success', async () => {
  const saved = (q) => q.written && q.method === 'GET';
  let n = 0;
  const lists = await build(account({ unread: (q) => saved(q) && q.path.includes('/trigger?') && (n += 1) > 1 }));
  assert.equal(lists.code, 'VERIFY_UNCLEAR', text(lists)); assert.match(lists.detail, /not known if a trigger of it is on/); assert.match(lists.remediation, /get_trigger|export_workflow/); assert.ok(lists.remediation.includes('Do not build it again'), lists.remediation);
  let d = 0;
  const docs = await build(account({ unread: (q) => saved(q) && q.path.startsWith('/workflow/LOC/WID_1?') && (d += 1) > 1 }));
  assert.equal(docs.ok, true, 'the triggers decide, and the flow was read once already'); assert.equal(docs.data.botFlow.triggersOn, 0);
});

test('build_workflow: where HighLevel still leaves such a flow as a draft, the answer says that the next save publishes it', async () => {
  const r = await build(account({ lax: true })); assert.equal(r.ok, true, text(r)); assert.equal(r.data.botFlow.status, 'draft'); assert.match(r.data.botFlow.note, /reads "draft" now/); assert.match(r.data.botFlow.note, /next save/);
});

test('build_workflow: the preview says before anything is sent that it is published, that the trigger is read and not promised, and that it stays', async () => {
  const a = account(); const r = await build(a, { dryRun: true });
  assert.equal(r.ok, true, text(r)); assert.equal(a.db.calls.some((c) => c.method === 'POST' && c.path === '/workflow/LOC'), false);
  assert.match(r.data.botFlow, /it has no draft/); assert.match(r.data.botFlow, /reads? .*not a promise/); assert.match(r.data.botFlow, /HighLevel does not delete such a flow while its bot exists/); assert.match(r.data.botFlow, /mode "off"/);
  assert.doesNotMatch(r.data.note, /create the draft/);
  const plain = await build(account(), { dryRun: true, spec: { name: 'P', triggers: [], graph: [{ ref: 'w', kind: 'action', type: 'conversationai_custom_message', name: 'x', attributes: { message: 'x', waitForReply: false } }] } }); assert.equal('botFlow' in plain.data, false); assert.match(plain.data.note, /create the draft/);
});

test('build_workflow: a refused trigger, and a build that stops after the save, never call the flow a draft that can be deleted or built again', async () => {
  const refused = await build(account({ trigger: { message: 'no' } })); assert.equal(refused.ok, false); assert.doesNotMatch(`${refused.detail} ${refused.remediation}`, /as a draft|delete the draft/, text(refused)); assert.match(refused.remediation, /Do not build it again/);
  const broken = account(); const inner = broken.deps.makeGw(); const ask = inner.call;
  inner.call = async (m, p, b) => { if (m === 'GET' && p.startsWith('/workflow/LOC/WID_1?')) throw new Error('socket hang up'); return ask(m, p, b); };
  const r = await build({ deps: { ...broken.deps, makeGw: () => inner } }); assert.equal(r.ok, false); assert.match(r.remediation, /Do not build it again/, text(r)); assert.doesNotMatch(r.remediation, /Clean up|before retrying/);
});

// ── edit, repair, restore: the check of what is public (core/public-guard.mjs) ──
const ENTRY = (status, more = {}) => ({ id: 'T1', type: 'conv_ai_trigger', name: 'Chat Initiated', status, active: status === 'published', conditions: [{ operator: '==', field: 'botId', value: BOT }], ...more });
const flow = (o = {}) => { const a = workflows({ turns: 'published', stuck: true, triggers: [ENTRY(o.on ? 'published' : 'draft')], ...o }); a.db.doc.workflowType = 'agent'; return a; };
const TAIL = { op: 'deleteStep', stepId: 's2' };
const edit = (a, ops = [TAIL], more = {}) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops, confirm: true, ...more }, a.deps);
const repair = (a) => { const T = structuredClone(a.doc().workflowData.templates); T[0].attributes.tags = ['b']; return tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm: true }, a.deps); };

for (const [name, act] of [['edit_workflow', edit], ['repair_workflow', repair]]) {
  test(`${name}: a bot flow that becomes published with its trigger off is one note, no failure and no write back`, async () => {
    const a = flow(); const r = await act(a);
    assert.equal(r.ok, true, text(r)); assert.equal(a.statusWrites().length, 0); assert.equal(r.data.publicState.changed, 'draft→published'); assert.equal(r.data.publicState.triggersOn, 0);
    assert.match(r.data.publicState.note, /it has no draft/); assert.match(r.data.publicState.note, /trigger is off/); assert.doesNotMatch(text(r.data.publicState), DEAD_END); assert.equal(r.data.status, 'published');
  });
  test(`${name}: a bot flow that becomes published with a trigger on is PUBLIC_STATE_CHANGED, with the call that stops the bot`, async () => {
    const a = flow({ on: true }); const r = await act(a);
    assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.equal(a.statusWrites().length, 0); assert.match(r.detail, /"Chat Initiated" \(T1\) is on/); assert.ok(r.remediation.includes(OFF_CALL), r.remediation);
    assert.doesNotMatch(`${r.detail} ${r.remediation}`, DEAD_END); assert.match(r.remediation, /Do not send the edit again/);
  });
  test(`${name}: when the triggers cannot be read after it, the answer says that it is not known`, async () => {
    const a = flow({ fault: (q) => (q.written && q.method === 'GET' && q.path.startsWith('/workflow/LOC/trigger?') ? { status: 503 } : undefined) }); const r = await act(a);
    assert.equal(r.ok, true, text(r)); assert.equal(r.data.publicState.answer, 'unclear'); assert.match(r.data.publicState.note, /not known if a trigger of it is on/); assert.ok(r.data.publicState.note.includes('mode'), r.data.publicState.note); assert.doesNotMatch(text(r.data.publicState), DEAD_END);
  });
}

test('edit_workflow: a flow whose type is not in the document is known by its trigger, and a normal workflow is still put back', async () => {
  const a = flow(); delete a.db.doc.workflowType; const r = await edit(a); assert.equal(r.ok, true, text(r)); assert.equal(a.statusWrites().length, 0, 'the entry trigger says it'); assert.equal(r.data.publicState.triggersOn, 0);
  const b = workflows({ turns: 'published', triggers: [{ id: 'T1', type: 'contact_tag', name: 'Tag', status: 'draft', conditions: [] }] }); const s = await edit(b); assert.equal(s.ok, true, text(s)); assert.equal(b.statusWrites().length, 1); assert.equal(s.data.publicState.restored, true);
});

test('edit_workflow: a bot flow that was published before has nothing to tell about its state', async () => {
  const a = flow({ status: 'published', on: true }); const r = await edit(a); assert.equal(r.ok, true, text(r)); assert.equal('publicState' in r.data, false);
});

test('edit_workflow: a bot flow whose state no read shows is not sent to unpublish_workflows', async () => {
  const a = flow({ fault: (q) => (q.written && q.method === 'GET' && q.path.startsWith('/workflow/LOC/WID?') ? { status: 503 } : undefined) }); const r = await edit(a);
  assert.equal(r.ok, false); assert.equal(r.data.publicState.answer, 'unclear'); assert.doesNotMatch(r.remediation, /unpublish_workflows/); assert.match(r.remediation, /"mode":"off"/, text(r));
});

test('edit_workflow: the preview of an edit of a bot flow that is a draft now says that the save publishes it', async () => {
  const r = await edit(flow(), [TAIL], { confirm: false }); assert.equal(r.code, 'CONFIRM_REQUIRED', text(r)); assert.match(r.data.preview.botFlow, /This save publishes it/);
  const plain = await edit(workflows(), [TAIL], { confirm: false }); assert.equal('botFlow' in plain.data.preview, false);
  const note = await edit(flow(), [{ op: 'addStickyNote', note: { content: 'for the next editor' } }], { confirm: false }); assert.equal('botFlow' in note.data.preview, false, 'a sticky note saves no flow');
});

test('edit_workflow: a new trigger on a published workflow is on at once, and the preview and the answer say it', async () => {
  const NEW = { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Added', filters: [] } }; const LIVE = /This workflow is published, so the new trigger is on at once\./;
  const seen = await edit(workflows({ status: 'published' }), [NEW], { confirm: false }); assert.match(seen.data.preview.onAtOnce, LIVE, text(seen));
  const a = workflows({ status: 'published' }); const r = await edit(a, [NEW]); assert.equal(r.ok, true, text(r)); assert.match(r.data.onAtOnce, LIVE); assert.doesNotMatch(r.data.runtimeProofNote, /After confirmed publish_workflow/);
  const draft = await edit(workflows(), [NEW], { confirm: false }); assert.equal('onAtOnce' in draft.data.preview, false); assert.match(draft.data.preview.publishInstruction, /without activation/);
  const step = await edit(workflows({ status: 'published' }), [TAIL], { confirm: false }); assert.equal('onAtOnce' in step.data.preview, false);
  const gone = await edit(workflows({ status: 'published', triggers: [{ id: 'T1', type: 'contact_tag', name: 'Tag', status: 'published', active: true, conditions: [] }] }), [{ op: 'deleteTrigger', triggerId: 'T1' }], { confirm: false }); assert.equal('onAtOnce' in gone.data.preview, false, text(gone));
});

// ── unpublish_workflows ──
const id = (letter) => letter.repeat(20);
function many(rows, { unread = false } = {}) {
  const db = new Map(rows.map((w) => [w.id, w])); const writes = [];
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) });
    if (method === 'PUT') { writes.push(body); for (const w of body.workflowIds) if (db.get(w).workflowType !== 'agent') db.get(w).status = body.status; return j({ success: true }); }
    const list = /\/trigger\?workflowId=(\w+)/.exec(path); if (list) return unread ? j({}, 503) : j(db.get(list[1]).triggers ?? []);
    const w = db.get(/\/workflow\/LOC\/(\w+)/.exec(path)[1]); return w ? j({ ...w, triggers: undefined }) : j({}, 404);
  } };
  return { writes, deps: { state: {}, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw } };
}
const plain = { id: id('p'), name: 'Follow up', status: 'published' }, bot = { id: id('f'), name: 'Bot flow', status: 'published', workflowType: 'agent', triggers: [ENTRY('published')] };
const stop = (a, workflowIds, confirm = true) => tool('unpublish_workflows').handler({ locationId: 'LOC', workflowIds, confirm }, a.deps);

test('unpublish_workflows: a flow of a bot is left out of the write and named, and the others are stopped', async () => {
  const a = many([{ ...plain }, { ...bot }]); const r = await stop(a, [plain.id, bot.id]);
  assert.deepEqual(a.writes.map((w) => w.workflowIds), [[plain.id]]); assert.equal(r.ok, false, 'not everything that was asked for is stopped'); assert.deepEqual(r.data.stoodDown, [plain.id]);
  assert.deepEqual(r.data.cannotBeDraft.map((w) => [w.workflowId, w.name, w.status, w.triggersOn]), [[bot.id, 'Bot flow', 'published', 1]]);
  assert.match(r.detail, /1 of 2 are proven stopped/); assert.match(r.detail, /it has no draft/); assert.ok(r.remediation.includes(OFF_CALL), r.remediation); assert.match(r.remediation, /set_agent_deployment/); assert.doesNotMatch(`${r.detail} ${r.remediation}`, /stand them down again|in the UI now|STILL PUBLISHED/);
});

test('unpublish_workflows: a workflow that is not stopped and a flow of a bot stand in one answer, each with its own way', async () => {
  const a = many([{ ...plain }, { ...bot }]); const gw = a.deps.makeGw(); const ask = gw.call; gw.call = async (m, p, b) => (m === 'PUT' ? { ok: true, status: 200, json: {} } : ask(m, p, b));
  const r = await stop({ deps: { ...a.deps, makeGw: () => gw } }, [plain.id, bot.id]); assert.equal(r.code, 'VERIFY_FAILED', text(r)); assert.match(r.detail, /0 of 2 are proven stopped/); assert.match(r.detail, /STILL PUBLISHED/); assert.match(r.detail, /it has no draft/); assert.ok(r.remediation.includes(OFF_CALL), r.remediation);
  const lost = await stop(many([{ ...bot }]), [bot.id, 'nobody'.padEnd(20, '0')]); assert.equal(lost.ok, false); assert.match(lost.detail, /0 of 2 are proven stopped/); assert.match(lost.detail, /no workflow with this id/); assert.match(lost.detail, /it has no draft/);
});

test('unpublish_workflows: only flows of bots: no write, with confirm and without', async () => {
  for (const confirm of [true, false]) { const a = many([{ ...bot }]); const r = await stop(a, [bot.id], confirm); assert.equal(a.writes.length, 0); assert.equal(r.ok, false); assert.notEqual(r.code, 'CONFIRM_REQUIRED', text(r)); assert.ok(r.remediation.includes(OFF_CALL), text(r)); assert.equal(r.data.cannotBeDraft.length, 1); }
});

test('unpublish_workflows: the preview lists it apart, a flow whose triggers are off is told as quiet, and one whose triggers cannot be read as not known', async () => {
  const p = await stop(many([{ ...plain }, { ...bot }]), [plain.id, bot.id], false); assert.equal(p.code, 'CONFIRM_REQUIRED'); assert.deepEqual(p.data.preview.wouldChange.map((w) => w.workflowId), [plain.id]); assert.deepEqual(p.data.preview.cannotBeDraft.map((w) => w.workflowId), [bot.id]); assert.match(p.detail, /1 of 2/);
  const quiet = await stop(many([{ ...bot, triggers: [ENTRY('draft')] }]), [bot.id]); assert.equal(quiet.ok, false); assert.equal(quiet.data.cannotBeDraft[0].triggersOn, 0); assert.match(quiet.detail, /trigger is off, so nobody enters it/);
  const dark = await stop(many([{ ...bot }], { unread: true }), [bot.id]); assert.equal(dark.ok, false); assert.equal(dark.data.cannotBeDraft[0].triggersOn, null); assert.match(dark.detail, /not known if a trigger of it is on/); assert.match(dark.remediation, /get_ai_configuration_bundle/);
});

test('unpublish_workflows: a flow of a bot that is a draft now is stopped now, and the answer says that this does not hold', async () => {
  const a = many([{ ...plain }, { ...bot, status: 'draft', triggers: [ENTRY('draft')] }]); const r = await stop(a, [plain.id, bot.id]); assert.equal(r.ok, true, text(r)); assert.match(r.data.botFlowNote, /next save publishes it/);
  const only = await stop(many([{ ...bot, status: 'draft', triggers: [ENTRY('draft')] }]), [bot.id]); assert.equal(only.ok, true, text(only)); assert.match(only.data.botFlowNote, /next save publishes it/);
});

// ── restore_workflow_version ──
const V3 = { _id: 'WID-3', version: 3, status: 'published', name: 'W', workflowData: { templates: [{ id: 's1', type: 'add_contact_tag', name: 'Old', attributes: { tags: ['a'] } }] }, triggersData: [ENTRY('draft')] };
const restore = (a, more = {}) => tool('restore_workflow_version').handler({ locationId: 'LOC', workflowId: 'WID', workflowName: 'W', version: 3, confirm: true, ...more }, a.deps);

test('restore_workflow_version: a published flow of a bot is refused with a way that exists', async () => {
  const a = flow({ status: 'published', version3: V3 }); const r = await restore(a); assert.equal(r.ok, false); assert.equal(a.calls.filter((c) => !['GET'].includes(c.method)).length, 0);
  assert.match(r.detail, /always published/); assert.doesNotMatch(`${r.detail} ${r.remediation}`, /unpublish/); assert.match(r.remediation, /get_workflow_version \{.*"version":3/); assert.match(r.remediation, /repair_workflow/);
});

test('restore_workflow_version: as a new workflow it is refused for a flow of a bot, known by its type or by the trigger in the version', async () => {
  for (const typed of [true, false]) { const a = flow({ status: 'published', version3: V3 }); if (!typed) delete a.db.doc.workflowType; const r = await restore(a, { asNewWorkflowName: 'W two' });
    assert.equal(r.ok, false, text(r)); assert.equal(a.calls.some((c) => c.method === 'POST' && c.path === '/workflow/LOC'), false); assert.match(r.detail, /flow of a chat bot/); assert.match(r.remediation, /build_workflow/); }
});

test('restore_workflow_version: a flow of a bot that is a draft now is restored, and the preview says that HighLevel can publish it', async () => {
  const p = await restore(flow({ version3: V3 }), { confirm: false }); assert.equal(p.code, 'CONFIRM_REQUIRED', text(p)); assert.match(p.data.preview.landsAs, /published/);
  const a = flow({ version3: V3 }); const r = await restore(a); assert.equal(a.statusWrites().length, 0); assert.equal(r.data.publicState.triggersOn, 0, text(r)); assert.equal(r.ok, true, text(r));
});
