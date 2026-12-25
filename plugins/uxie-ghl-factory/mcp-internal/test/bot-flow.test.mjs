// The flow of a chat bot (workflowType "agent"): HighLevel publishes it with the first save and gives it no draft (its own screen says so,
// and live 2026-12-23 change-status answered 200 two times while every read said "published"). So no tool may promise a draft here, and
// none may send somebody to unpublish_workflows. What counts is: is one of its triggers on. And what stops it is the mode of its bot. But a
// copy of a flow names the bot of the original, which can be live for a client: such a bot stays as it is, and no answer says to switch it off.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { fast, workflows } from './helpers/public-fakes.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const text = (r) => JSON.stringify(r).slice(0, 1200);
const BOT = 'b'.repeat(20);
const OFF_CALL = `update_convai_agent {"locationId":"LOC","agentId":"${BOT}","spec":{"mode":"off"},"confirm":true}`;
const DEAD_END = /unpublish|by hand|change-status/i, ANY_OFF = /update_convai_agent/;
/** The bots of the account, as the list and the records show them. `bot`: {mode, flow}, null for an account without it, or 'unread'. */
const OURS = { mode: 'auto-pilot', flow: 'WID' }, LIVE = { mode: 'auto-pilot', flow: 'THE-ORIGINAL' };
const withBot = (deps, bot) => { const makeGw = deps.makeGw, asked = []; deps.makeGw = (o) => { const gw = makeGw(o); return o?.rail !== 'ai' ? gw : { ...gw, call: async (method, path) => { asked.push(path); const j = (json, status = 200) => ({ ok: status < 300, status, json });
  if (bot === 'unread') return j({}, 503); if (path.startsWith('/ai-employees/employees/search?')) return j({ employees: bot ? [{ id: BOT, name: 'Anna', mode: bot.mode }] : [], totalCount: bot ? 1 : 0 });
  return path === `/ai-employees/employees/${BOT}` && bot ? j({ id: BOT, name: 'Anna', mode: bot.mode, objectiveBuilderWorkflowId: bot.flow }) : j({}, 404); } }; }; return asked; };

// ── build_workflow ──
/** An account whose HighLevel publishes such a flow on auto-save and keeps it published. `wakes`: the triggers come back on. */
function account({ wakes = false, lax = false, unread = null, trigger = null, bot = { mode: 'off', flow: null } } = {}) {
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
  const deps = { state: { tokenFile: '/fixture/token.txt' }, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw }; withBot(deps, bot);
  return { db, deps };
}
const spec = (bot = BOT) => ({ name: 'Bot flow', workflowType: 'agent', triggers: [{ ref: 'in', type: 'conv_ai_trigger', name: 'Chat Initiated', filters: [], ...(bot ? { convTriggerBotId: bot } : {}) }],
  graph: [{ ref: 'm', kind: 'action', type: 'conversationai_custom_message', name: 'Hello', attributes: { message: 'Hello', waitForReply: false } }] });
const build = (a, more = {}) => tool('build_workflow').handler({ locationId: 'LOC', spec: spec(), ...more }, a.deps);

test('build_workflow: the flow of a bot is published and its trigger is off: success, no status write, and the answer says what it read', async () => {
  const a = account(); const r = await build(a);
  assert.equal(r.ok, true, text(r)); assert.deepEqual([r.data.botFlow.status, r.data.botFlow.triggersOn], ['published', 0]);
  assert.equal(a.db.calls.some((c) => c.path.endsWith('/change-status')), false, 'HighLevel has no draft for it, so none is asked for');
  assert.match(r.data.botFlow.note, /flow of a chat bot, so HighLevel published it\. Its trigger is off, so nobody enters it\. It starts when you call publish_workflow, or when somebody opens it in the builder\./);
  assert.match(r.data.botFlow.note, /Its bot "Anna" \(b+\) is off\. Keep it off until it may answer\./); assert.match(r.data.publicationNote, /has no draft: see botFlow\.note/); assert.doesNotMatch(text(r.data.botFlow), DEAD_END);
  const at = (test) => a.db.calls.findLastIndex(test);
  assert.ok(at((c) => c.method === 'GET' && c.path.includes('/trigger?')) > at((c) => c.method !== 'GET'), 'the triggers are read after the last write');
});

test('build_workflow: a flow without a bot yet says to make the bot with mode "off", and a flow without a trigger says so', async () => {
  const r = await build(account(), { spec: spec(null) }); assert.equal(r.ok, true, text(r)); assert.match(r.data.botFlow.note, /mode "off"/); assert.doesNotMatch(r.data.botFlow.note, /"agentId":"b/);
});

test('build_workflow: a trigger that reads as on is a failure that names it, with the call that switches it off, and no word that leads nowhere', async () => {
  const a = account({ wakes: true }); const r = await build(a);
  assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.detail, /"Chat Initiated" \(tr-1\) is on/); assert.equal(r.data.botFlow.triggersOn, 1); assert.equal(r.data.wid, 'WID_1');
  assert.match(r.remediation, /^Do this now, it switches off what is on: edit_workflow \{"locationId":"LOC","workflowId":"WID_1","ops":\[\{"op":"modifyTrigger","triggerId":"tr-1","trigger":\{"active":false\}\}\],"allowFlowTriggerEdit":true,"confirm":true\}/); assert.match(r.remediation, /Do not build it again: HighLevel does not delete such a flow/);
  assert.doesNotMatch(`${r.detail} ${r.remediation}`, DEAD_END); assert.doesNotMatch(`${r.detail} ${r.remediation}`, /Clean up|Unresolved dependencies|draft/);
});

test('build_workflow: a flow that names a bot which is live with another flow says so, and never that this bot is to be switched off', async () => {
  for (const wakes of [false, true]) { const r = await build(account({ wakes, bot: LIVE })), said = wakes ? r.remediation : r.data.botFlow.note; assert.equal(r.ok, !wakes, text(r));
    assert.match(said, /"Anna" \(b+\) is LIVE \(mode auto-pilot\), and it works with the flow THE-ORIGINAL: people write to it\. Leave it as it is\./); assert.match(said, /needs a bot of its own before people may enter it/); assert.doesNotMatch(text(r), ANY_OFF); }
  const dark = await build(account({ bot: 'unread' })); assert.equal(dark.ok, true, text(dark)); assert.match(dark.data.botFlow.note, /nobody could read if people write to it now/); assert.doesNotMatch(text(dark), ANY_OFF);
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
  const refused = await build(account({ trigger: { message: 'no' } })); assert.equal(refused.ok, false); assert.doesNotMatch(`${refused.detail} ${refused.remediation}`, /as a draft|delete the draft/, text(refused)); assert.match(refused.remediation, /Do not build it again/); assert.match(refused.remediation, /addTrigger\) and "active": false in the trigger: this flow is published, so a new trigger would be on at once/);
  const broken = account(); const inner = broken.deps.makeGw(); const ask = inner.call;
  inner.call = async (m, p, b) => { if (m === 'GET' && p.startsWith('/workflow/LOC/WID_1?')) throw new Error('socket hang up'); return ask(m, p, b); };
  const r = await build({ deps: { ...broken.deps, makeGw: () => inner } }); assert.equal(r.ok, false); assert.match(r.remediation, /Do not build it again/, text(r)); assert.doesNotMatch(r.remediation, /Clean up|before retrying/);
});

// ── edit, repair, restore: the check of what is public (core/public-guard.mjs) ──
const ENTRY = (status, more = {}) => ({ id: 'T1', type: 'conv_ai_trigger', name: 'Chat Initiated', status, active: status === 'published', conditions: [{ operator: '==', field: 'botId', value: BOT }], ...more });
const flow = ({ bot = OURS, ...o } = {}) => { const a = workflows({ turns: 'published', stuck: true, triggers: [ENTRY(o.on ? 'published' : 'draft')], ...o }); a.db.doc.workflowType = 'agent'; a.asked = withBot(a.deps, bot); return a; };
const TAIL = { op: 'deleteStep', stepId: 's2' };
const edit = (a, ops = [TAIL], more = {}) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops, confirm: true, ...more }, a.deps);
const repair = (a) => { const T = structuredClone(a.doc().workflowData.templates); T[0].attributes.tags = ['b']; return tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm: true }, a.deps); };

for (const [name, act] of [['edit_workflow', edit], ['repair_workflow', repair]]) {
  test(`${name}: a bot flow that becomes published with its trigger off is one note, no failure and no write back`, async () => {
    const a = flow(); const r = await act(a);
    assert.equal(r.ok, true, text(r)); assert.equal(a.statusWrites().length, 0); assert.equal(r.data.publicState.changed, 'draft→published'); assert.equal(r.data.publicState.triggersOn, 0);
    assert.match(r.data.publicState.note, /it has no draft/); assert.match(r.data.publicState.note, /trigger is off/); assert.doesNotMatch(text(r.data.publicState), DEAD_END); assert.equal(r.data.status, 'published'); assert.ok(r.data.publicState.note.includes(OFF_CALL), r.data.publicState.note);
  });
  test(`${name}: a bot flow that becomes published with a trigger on is PUBLIC_STATE_CHANGED, with the call that stops the bot`, async () => {
    const a = flow({ on: true }); const r = await act(a);
    assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.equal(a.statusWrites().length, 0); assert.match(r.detail, /"Chat Initiated" \(T1\) is on/); assert.ok(r.remediation.includes(OFF_CALL), r.remediation);
    assert.doesNotMatch(`${r.detail} ${r.remediation}`, DEAD_END); assert.match(r.remediation, /Do not send the edit again/);
  });
  test(`${name}: a bot flow that is published already, and one of its triggers comes on while this call saves: told first, with a call that switches it off again`, async () => {
    const wakes = (o) => { const a = flow({ status: 'published', ...o }), inner = a.gw.call; a.gw.call = async (...q) => { const r = await inner(...q); if (q[0] === 'PUT' && q[1] === '/workflow/LOC/WID') a.db.triggers[0] = ENTRY('published'); return r; }; return a; };
    const a = wakes(), r = await act(a); assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.detail, /^The edit is saved, but this is the flow of a chat bot, and a trigger of it is on now: "Chat Initiated" \(T1\)\. Before this call it was off, or not there, and this call did not ask for it\./);
    assert.match(r.remediation, /^Do this now, it switches off what came on: edit_workflow .*"triggerId":"T1","trigger":\{"active":false\}/); assert.ok(r.remediation.includes(OFF_CALL), 'the bot belongs to this flow, and nobody could reach it before'); assert.match(r.remediation, /Do not send the edit again/); assert.equal(r.data.publicState.changed, 'trigger off→on');
    const live = await act(wakes({ bot: LIVE })); assert.equal(live.code, 'PUBLIC_STATE_CHANGED'); assert.doesNotMatch(text(live), ANY_OFF); assert.match(live.remediation, /is LIVE/);
    const open = wakes({ triggers: [ENTRY('draft'), ENTRY('published', { id: 'T2', name: 'Second' })] }), o = await act(open); assert.equal(o.code, 'PUBLIC_STATE_CHANGED', text(o)); assert.doesNotMatch(text(o), ANY_OFF, 'people could enter through the second trigger before: the bot is live'); assert.match(o.remediation, /ask the user/); assert.doesNotMatch(o.detail, /Second/);
    const dark = wakes({ fault: (q) => (q.written && q.method === 'GET' && q.path.startsWith('/workflow/LOC/trigger?') ? { status: 503 } : undefined) }), d = await act(dark); assert.equal(d.ok, true, text(d)); assert.equal(d.data.publicState.answer, 'unclear'); assert.match(d.data.publicState.note, /not known if a trigger of it came on with this save/);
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

test('edit_workflow: a bot flow that was published before has nothing to tell when its triggers stay as they were, and nobody asks for the bot', async () => {
  for (const on of [true, false]) { const a = flow({ status: 'published', on }); const r = await edit(a); assert.equal(r.ok, true, text(r)); assert.equal('publicState' in r.data, false); assert.deepEqual(a.asked, []); }
});

test('edit_workflow: a trigger of a bot flow that this very call switches on is no news, and one that it adds as off and that comes on is', async () => {
  const live = flow({ status: 'published' }), r = await edit(live, [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { active: true } }], { allowFlowTriggerEdit: true }); assert.notEqual(r.code, 'PUBLIC_STATE_CHANGED', text(r));
  const NEW = { op: 'addTrigger', trigger: { type: 'conv_ai_trigger', name: 'Second', filters: [], convTriggerBotId: BOT } }, seen = await edit(flow({ status: 'published' }), [NEW], { confirm: false });
  assert.match(seen.data.preview.onAtOnce, /on at once\. To add it as off, pass "active": false in the trigger\./); assert.ok(seen.data.preview.botFlow.includes(OFF_CALL), text(seen));
  const copy = await edit(flow({ status: 'published', bot: LIVE }), [NEW]); assert.equal(copy.ok, true, text(copy)); assert.match(copy.data.botFlow, /is LIVE/); assert.doesNotMatch(text(copy), ANY_OFF); assert.equal('publicState' in copy.data, false, 'this call asked for it');
  const open = await edit(flow({ status: 'published', on: true }), [NEW], { confirm: false }); assert.match(open.data.preview.botFlow, /is LIVE \(mode auto-pilot\) with this flow/); assert.doesNotMatch(text(open), ANY_OFF, 'people write to it already');
  const off = { ...NEW, trigger: { ...NEW.trigger, active: false } }, a = flow({ status: 'published' }), s = await edit(a, [off]); assert.equal(s.ok, true, text(s)); assert.equal(a.db.triggers.at(-1).status, 'draft'); assert.match(s.data.sentAsOff, /modifyTrigger/); assert.equal(s.data.requiresPublish, false); assert.equal('onAtOnce' in s.data, false);
  const b = flow({ status: 'published' }), inner = b.gw.call; b.gw.call = async (m, p, body) => inner(m, p, m === 'POST' && p.endsWith('/trigger') ? { ...body, status: 'published', active: true } : body); const w = await edit(b, [off]); assert.equal(w.code, 'PUBLIC_STATE_CHANGED', text(w)); assert.match(w.detail, /"Second"/);
});

test('edit_workflow: a bot flow whose state no read shows is not sent to unpublish_workflows', async () => {
  const a = flow({ fault: (q) => (q.written && q.method === 'GET' && q.path.startsWith('/workflow/LOC/WID?') ? { status: 503 } : undefined) }); const r = await edit(a);
  assert.equal(r.ok, false); assert.equal(r.data.publicState.answer, 'unclear'); assert.doesNotMatch(r.remediation, /unpublish_workflows/); assert.match(r.remediation, /Its bot "Anna" .* is on \(mode auto-pilot\)/, text(r));
});

test('edit_workflow: the preview of an edit of a bot flow that is a draft now says that the save publishes it', async () => {
  const r = await edit(flow(), [TAIL], { confirm: false }); assert.equal(r.code, 'CONFIRM_REQUIRED', text(r)); assert.match(r.data.preview.botFlow, /This save publishes it/); assert.match(r.data.preview.botFlow, /trigger is off/);
  const added = { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Second', filters: [] } }, only = await edit(flow(), [added], { confirm: false }); assert.equal('botFlow' in only.data.preview, false, 'a trigger alone saves no document');
  const both = await edit(flow(), [TAIL, added], { confirm: false }); assert.match(both.data.preview.botFlow, /triggers are off/, 'the new trigger is sent as off');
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

test('edit_workflow: a new trigger that is sent as off and that HighLevel stores as on is no success, on a normal workflow too', async () => {
  const a = workflows({ status: 'published' }), inner = a.gw.call; a.gw.call = async (m, p, body) => inner(m, p, m === 'POST' && p.endsWith('/trigger') ? { ...body, status: 'published', active: true } : { ...body });
  const OFF = { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Added', filters: [], active: false } }, r = await edit(a, [OFF]); assert.equal(r.ok, false, text(r)); assert.match(r.detail, /Not stored as sent: addTrigger/);
  const b = workflows({ status: 'published' }), ask = b.gw.call; b.gw.call = async (m, p, body) => ask(m, p, m === 'POST' && p.endsWith('/trigger') ? { ...body, active: body.status === 'published' } : body); const s = await edit(b, [OFF]); assert.equal(s.ok, true, text(s)); assert.match(s.data.sentAsOff, /active": true/);
});

// ── unpublish_workflows ──
const id = (letter) => letter.repeat(20);
function many(rows, { unread = false, bot: b = { mode: 'auto-pilot', flow: id('f') } } = {}) {
  const db = new Map(rows.map((w) => [w.id, w])); const writes = [];
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) });
    if (method === 'PUT') { writes.push(body); for (const w of body.workflowIds) if (db.get(w).workflowType !== 'agent') db.get(w).status = body.status; return j({ success: true }); }
    const list = /\/trigger\?workflowId=(\w+)/.exec(path); if (list) return unread ? j({}, 503) : j(db.get(list[1]).triggers ?? []);
    const w = db.get(/\/workflow\/LOC\/(\w+)/.exec(path)[1]); return w ? j({ ...w, triggers: undefined }) : j({}, 404);
  } };
  const deps = { state: {}, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw }; withBot(deps, b); return { writes, deps };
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
  const ai = a.deps.makeGw, r = await stop({ deps: { ...a.deps, makeGw: (o) => (o?.rail === 'ai' ? ai(o) : gw) } }, [plain.id, bot.id]); assert.equal(r.code, 'VERIFY_FAILED', text(r)); assert.match(r.detail, /0 of 2 are proven stopped/); assert.match(r.detail, /STILL PUBLISHED/); assert.match(r.detail, /it has no draft/); assert.ok(r.remediation.includes(OFF_CALL), r.remediation);
  const lost = await stop(many([{ ...bot }]), [bot.id, 'nobody'.padEnd(20, '0')]); assert.equal(lost.ok, false); assert.match(lost.detail, /0 of 2 are proven stopped/); assert.match(lost.detail, /no workflow with this id/); assert.match(lost.detail, /it has no draft/);
});

test('unpublish_workflows: only flows of bots: no write, with confirm and without', async () => {
  for (const confirm of [true, false]) { const a = many([{ ...bot }]); const r = await stop(a, [bot.id], confirm); assert.equal(a.writes.length, 0); assert.equal(r.ok, false); assert.notEqual(r.code, 'CONFIRM_REQUIRED', text(r)); assert.ok(r.remediation.includes(OFF_CALL), text(r)); assert.equal(r.data.cannotBeDraft.length, 1); }
});

test('unpublish_workflows: the preview lists it apart, a flow whose triggers are off is told as quiet, and one whose triggers cannot be read as not known', async () => {
  const p = await stop(many([{ ...plain }, { ...bot }]), [plain.id, bot.id], false); assert.equal(p.code, 'CONFIRM_REQUIRED'); assert.deepEqual(p.data.preview.wouldChange.map((w) => w.workflowId), [plain.id]); assert.deepEqual(p.data.preview.cannotBeDraft.map((w) => w.workflowId), [bot.id]); assert.match(p.detail, /1 of 2/);
  const quiet = await stop(many([{ ...bot, triggers: [ENTRY('draft')] }]), [bot.id]); assert.equal(quiet.ok, false); assert.equal(quiet.data.cannotBeDraft[0].triggersOn, 0); assert.match(quiet.detail, /trigger is off, so nobody enters it/);
  const dark = await stop(many([{ ...bot }], { unread: true }), [bot.id]); assert.equal(dark.ok, false); assert.equal(dark.data.cannotBeDraft[0].triggersOn, null); assert.match(dark.detail, /not known if a trigger of it is on/); assert.match(dark.remediation, /not known which bot/);
});

test('unpublish_workflows: the bot that is live with this flow is switched off only after a yes of the user, and the bot of another flow never', async () => {
  const r = await stop(many([{ ...bot }]), [bot.id]); assert.match(r.remediation, /is LIVE \(mode auto-pilot\) with this flow: people write to it now\. Ask the user first, because people who write to it get no reply any more after any of these calls\. After a yes: close this flow with edit_workflow .*"active":false.* Or switch the whole bot off, on every channel, with update_convai_agent/); assert.doesNotMatch(r.remediation, /To close this flow only/);
  const copy = await stop(many([{ ...bot }], { bot: LIVE }), [bot.id]); assert.doesNotMatch(text(copy), ANY_OFF); assert.match(copy.remediation, /works with the flow THE-ORIGINAL/); assert.match(copy.remediation, /To close this flow only/);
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

test('unpublish_workflows: the bot of a flow that no trigger names is looked for when the flow has a step of the conversation AI', async () => {
  const bare = (type) => ({ ...bot, workflowData: { templates: [{ id: 's1', type }] }, triggers: [{ id: 'T1', type: 'contact_tag', active: false, conditions: [] }] }), linked = { mode: 'off', flow: bot.id };
  assert.match(text(await stop(many([bare('conversationai_ai_message')], { bot: linked }), [bot.id], false)), /so do not make a second one/); assert.match(text(await stop(many([bare('sms')], { bot: linked }), [bot.id], false)), /it is not known if one is linked/);
});

test('unpublish_workflows: only a trigger of the conversation AI lets people in who write to the bot; another trigger starts the flow in its own way', async () => {
  const say = async (...triggers) => (await stop(many([{ ...bot, triggers }]), [bot.id], false)).detail, tag = { id: 'T2', type: 'contact_tag', name: 'Tag', active: true, conditions: [] };
  const other = await say(tag); assert.match(other, /its trigger "Tag" \(T2\) is on, so it can start this flow/); assert.doesNotMatch(other, /people who write to its bot/); assert.match(await say(tag, { ...tag, id: 'T3', name: 'Tag 2' }), /are on, so they can start this flow/);
  for (const l of [[ENTRY('published')], [tag, ENTRY('published')], [{ ...ENTRY('published'), type: 'conv_ai_autonomous_trigger' }]]) assert.match(await say(...l), /on, so people who write to its bot can enter it/);
});

// ── duplicate_workflow: the copy names the bot of the original ──
function copying({ status = 'published', on = false, bot: b = LIVE, type = 'agent' } = {}) {
  const calls = [], source = { _id: 'WID', id: 'WID', name: 'Bot flow', status: 'published', version: 3, workflowType: type, workflowData: { templates: [] } };
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path) => { calls.push(`${method} ${path.split('?')[0]}`); const j = (json, code = 200) => ({ ok: true, status: code, json: structuredClone(json) });
    if (method === 'POST') return j({ id: 'NEW' }, 201); if (path.startsWith('/workflow/LOC/list')) return j({ rows: [], count: 0 }); const trigger = type === 'agent' ? ENTRY : (s) => ({ ...ENTRY(s), type: 'contact_tag', conditions: [] });
    return path.includes('/trigger?') ? j([path.includes('NEW') ? { ...trigger(on ? 'published' : 'draft'), id: 'T2' } : trigger('published')]) : j(path.includes('/NEW') ? { ...source, _id: 'NEW', id: 'NEW', name: 'Copy', status, version: 1 } : source); } };
  const deps = { state: {}, rereadOptions: fast, sleep: async () => {}, makeGw: () => gw }; const asked = withBot(deps, b); return { calls, asked, run: (confirm) => tool('duplicate_workflow').handler({ locationId: 'LOC', workflowId: 'WID', newName: 'Copy', confirm }, deps) };
}
test('duplicate_workflow: the copy of a bot flow names the live bot of the original: the preview and the answer say so, and nobody is told to switch it off', async () => {
  const p = await copying().run(false); assert.equal(p.code, 'CONFIRM_REQUIRED'); assert.match(p.data.preview.botFlow, /The copy names the same bot as the original\. That bot stays as it is/); assert.match(p.data.preview.creates.status, /has no draft/);
  const r = await copying().run(true); assert.equal(r.ok, true, text(r)); assert.deepEqual([r.data.botFlow.status, r.data.botFlow.triggersOn], ['published', 0]); assert.match(r.data.botFlow.note, /is LIVE.*THE-ORIGINAL.*needs a bot of its own/); assert.doesNotMatch(text(r), ANY_OFF);
  const w = await copying({ on: true }).run(true); assert.equal(w.code, 'PUBLIC_STATE_CHANGED', text(w)); assert.match(w.remediation, /"workflowId":"NEW".*"triggerId":"T2","trigger":\{"active":false\}/); assert.equal(w.data.workflowId, 'NEW'); assert.doesNotMatch(text(w), ANY_OFF);
  const plain = copying({ type: null, status: 'draft' }), n = await plain.run(true); assert.equal(n.ok, true); assert.equal('botFlow' in n.data, false); assert.deepEqual(plain.asked, []);
});

// ── copy_workflow_to_location: into the same account, or into another one of this server ──
/** `names`: the source names a bot. `on`: the trigger of the copy is on. */
function copyingTo(target, { on = false, bot: b = LIVE, type = 'agent', entry = type === 'agent', names = true, unread = false } = {}) {
  const calls = []; let made = false; const source = { _id: 'WID', id: 'WID', name: 'Bot flow', status: 'published', version: 3, workflowType: type, workflowData: { templates: [] } };
  const triggers = (status) => [{ ...ENTRY(status), ...(entry ? {} : { type: 'contact_tag' }), ...(names && entry ? {} : { conditions: [] }) }];
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path) => { const j = (json, status = 200) => ({ ok: status < 300, status, json: structuredClone(json) }), route = path.split('?')[0]; calls.push(`${method} ${route}`);
    if (method === 'POST') { made = true; return j({ error: false }); } if (route === `/locations/${target}`) return j({ location: { name: 'Target' } }); if (route.endsWith('/statusList')) return j({ logs: [] });
    if (route.endsWith('/list')) return j({ rows: [...(target === 'LOC' ? [source] : []), ...(made ? [{ ...source, _id: 'NEW' }] : [])] }); if (route === `/workflow/${target}/NEW`) return j({ ...source, _id: 'NEW', id: 'NEW' });
    if (route.endsWith('/trigger')) return unread ? j({}, 503) : j(path.includes('NEW') ? triggers(on ? 'published' : 'draft').map((t) => ({ ...t, id: 'T2' })) : triggers('published')); return route === '/workflow/LOC/WID' ? j(source) : j({}, 404); } };
  const deps = { state: { allowedLocations: new Set(['LOC', 'TGT']) }, rereadOptions: fast, sleep: async () => {}, copyPoll: { attempts: 2, intervalMs: 0 }, makeGw: () => gw }, asked = withBot(deps, b);
  return { calls, asked, run: (confirm) => tool('copy_workflow_to_location').handler({ locationId: 'LOC', workflowId: 'WID', targetLocationId: target, confirm }, deps) };
}
test('copy_workflow_to_location: a copy into the same account speaks of the live bot like the duplicate does', async () => {
  const p = await copyingTo('LOC').run(false); assert.equal(p.code, 'CONFIRM_REQUIRED', text(p)); assert.match(p.data.preview.botFlow, /The copy names the same bot as the original\. That bot stays as it is.*is LIVE/);
  const r = await copyingTo('LOC').run(true); assert.equal(r.ok, true, text(r)); assert.deepEqual([r.data.copied.workflowId, r.data.botFlow.status, r.data.botFlow.triggersOn], ['NEW', 'published', 0]); assert.match(r.data.botFlow.note, /is LIVE.*THE-ORIGINAL.*needs a bot of its own/);
  const w = await copyingTo('LOC', { on: true }).run(true); assert.equal(w.code, 'PUBLIC_STATE_CHANGED', text(w)); assert.match(w.remediation, /"workflowId":"NEW".*"triggerId":"T2","trigger":\{"active":false\}/); assert.equal(w.data.copied.workflowId, 'NEW'); for (const x of [p, r, w]) assert.doesNotMatch(text(x), ANY_OFF);
});
test('copy_workflow_to_location: in another account the copy needs a bot of that account, and the bots of nobody are asked', async () => {
  for (const [how, o, said] of [['names one', {}, /^HighLevel keeps the flow.*The copy names a bot of the source account\. Make one in the target account before people can enter\.$/], ['names none', { names: false }, /The copy names no bot\. Make one in the target account/], ['not read', { unread: true }, /It is not known if the copy names a bot\. Make one in the target account/]]) {
    const a = copyingTo('TGT', o), p = await a.run(false), r = await a.run(true); assert.equal(p.code, 'CONFIRM_REQUIRED', how); assert.match(p.data.preview.botFlow, said, how); assert.equal(r.ok, true, text(r)); assert.match(r.data.botFlow.note, said, how); assert.equal(r.data.botFlow.status, 'published'); assert.deepEqual(a.asked, [], how); assert.doesNotMatch(text([p, r]), ANY_OFF);
  }
  assert.match((await copyingTo('LOC', { type: null, entry: true }).run(false)).data.preview.botFlow, /is LIVE/, 'its trigger alone says that it is the flow of a bot');
  for (const target of ['LOC', 'TGT']) { const plain = copyingTo(target, { type: null }), r = await plain.run(true); assert.equal(r.ok, true, text(r)); assert.equal('botFlow' in r.data || 'botFlow' in r.data.preview, false); assert.deepEqual(plain.asked, []); }
});
test('a copy that is confirmed without a preview says too that it names the bot of the original, also when that bot is off or nobody could read it', async () => {
  const SAME = /The copy names the same bot as the original\. That bot stays as it is: the copy needs one of its own before people may enter it\./;
  for (const [tool_, make] of [['duplicate_workflow', (o) => copying(o)], ['copy_workflow_to_location', (o) => copyingTo('LOC', o)]]) for (const bot_ of [{ mode: 'off', flow: 'THE-ORIGINAL' }, 'unread', null, LIVE]) for (const on of [false, true]) {
    const r = await make({ bot: bot_, on }).run(true), what = `${tool_} ${JSON.stringify(bot_)} ${on}`; assert.equal(r.ok, !on, text(r)); assert.match(on ? r.remediation : r.data.botFlow.note, SAME, what); assert.deepEqual(saidTwice(r), [], what); assert.match((await make({ bot: bot_, on }).run(false)).data.preview.botFlow, SAME, what);
  }
  for (const confirm of [false, true]) { const r = await copyingTo('LOC', { names: false }).run(confirm); assert.doesNotMatch(JSON.stringify(r), SAME, 'the original names no bot'); assert.match(JSON.stringify(r), /No trigger names a bot/); }
});
test('publish_workflow: a flow without a trigger or a step of the conversation AI asks for no bot', async () => {
  const a = copyFlow(); Object.assign(a.db.triggers[0], { type: 'contact_tag', conditions: [] }); const r = await tool('publish_workflow').handler({ locationId: 'LOC', workflowId: 'WID', allowValidationFailure: true }, a.deps); assert.match(r.data.preview.botFlow, /it is not known if one is linked to this flow already/, text(r)); assert.deepEqual(a.asked, []);
});

// ── one sentence in every tool that can open a flow ──
const OPENS = /^(?:POST|PUT) \/workflow\/\{loc\}(?:\/\{wid\}(?:\/auto-save|\/copy-workflow)?|\/trigger(?:\/\{tid\})?|\/change-status)?$/, SENTENCE = /"Anna" \(b+\) is LIVE \(mode auto-pilot\), and it works with the flow THE-ORIGINAL: people write to it\. Leave it as it is\. This flow needs a bot of its own before people may enter it: make a bot with mode "off" and objectiveBuilderWorkflowId/;
/** A copy that names the live bot of the original. A save switches the triggers on when it publishes, as HighLevel does it. */
const copyFlow = (o = {}) => { const a = flow({ bot: LIVE, ...o }), inner = a.gw.call; a.gw.call = async (m, p, body) => { const put = m === 'PUT' && /\/workflow\/LOC\/trigger\/(\w+)$/.exec(p); if (put) { const t = a.db.triggers.find((x) => x.id === put[1]); Object.assign(t, body, { active: (body.status ?? (t.active ? 'published' : 'draft')) === 'published', date_updated: `d${a.calls.length}` }); a.calls.push({ method: m, path: p, body }); return { ok: true, status: 200, json: t }; }
  const r = await inner(m, p, body); if (m === 'PUT' && p === '/workflow/LOC/WID' && body.status === 'published') for (const t of a.db.triggers) Object.assign(t, { active: true, status: 'published' }); return r; }; return a; };
const twice = (make, act) => async () => [await act(make(), false), await act(make(), true)];
const editing = (status, op, more = {}) => twice(() => copyFlow({ status }), (a, confirm) => edit(a, [op], { confirm, allowFlowTriggerEdit: true, ...more }));
const OPENING = {
  build_workflow: { 'a build': async () => [await build(account({ bot: LIVE }), { dryRun: true }), await build(account({ bot: LIVE }))] },
  edit_workflow: { 'a new trigger': editing('published', { op: 'addTrigger', trigger: { type: 'conv_ai_trigger', name: 'Second', filters: [], convTriggerBotId: BOT } }), 'a copy of a trigger': editing('published', { op: 'duplicateTrigger', triggerId: 'T1' }), 'a trigger that is switched on': editing('published', { op: 'modifyTrigger', triggerId: 'T1', trigger: { active: true } }),
    'a trigger that is switched on in a draft': editing('draft', { op: 'modifyTrigger', triggerId: 'T1', trigger: { active: true } }), 'a save that publishes': editing('draft', TAIL), 'a bot that is named': async () => { const free = () => { const a = copyFlow({ status: 'published' }); a.db.triggers[0].conditions = []; return a; }; return twice(free, (a, confirm) => edit(a, [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { convTriggerBotId: BOT } }], { confirm, allowFlowTriggerEdit: true }))(); } },
  repair_workflow: { 'a repair that publishes': twice(() => copyFlow(), (a, confirm) => { const T = structuredClone(a.doc().workflowData.templates); T[0].attributes.tags = ['b']; return tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm }, a.deps); }) },
  restore_workflow_version: { 'a restore that publishes': twice(() => copyFlow({ version3: V3 }), (a, confirm) => restore(a, { confirm })) },
  publish_workflow: Object.fromEntries(['draft', 'published'].map((status) => [`a publish of a ${status} flow`, twice(() => copyFlow({ status }), (a, confirm) => tool('publish_workflow').handler({ locationId: 'LOC', workflowId: 'WID', confirm, allowValidationFailure: true }, a.deps))])),
  duplicate_workflow: { 'a copy': twice(() => copying(), (a, confirm) => a.run(confirm)) },
  copy_workflow_to_location: { 'a copy into the same account': twice(() => copyingTo('LOC'), (a, confirm) => a.run(confirm)) },
  unpublish_workflows: { 'a flow that stays published': twice(() => many([{ ...bot }, { ...plain }], { bot: LIVE }), (a, confirm) => stop(a, [bot.id, plain.id], confirm)) },
};
test('every tool that can publish a workflow or switch a trigger on is in this table, and only those', () => {
  // test_custom_webhook PUTs the workflow to store a sample. The write keeps the stored status and sets triggersChanged false, so it does not open the flow.
  assert.deepEqual(TOOLS.filter((t) => t.name !== 'test_custom_webhook' && (t.capabilities ?? []).some((c) => OPENS.test(`${c.method} ${c.path}`))).map((t) => t.name).sort(), Object.keys(OPENING).sort());
});
/** The sentences that stand more than once in one answer. A call that is given for another object is another sentence. */
const saidTwice = (r) => { const seen = new Set(), twice = new Set(), walk = (v) => { if (typeof v === 'string') { for (const x of v.split(/(?<=[.!?]) +/)) if (x.length > 40) (seen.has(x) ? twice : seen).add(x); } else if (v && typeof v === 'object') Object.values(v).forEach(walk); }; walk(r); return [...twice]; };
for (const [name, ways] of Object.entries(OPENING)) for (const [way, run] of Object.entries(ways)) test(`${name}: ${way}: the preview and the answer say that the live bot of the original stays, and that this flow needs its own`, async () => {
  const [preview, answer] = await run(); for (const [what, r] of [['preview', preview], ['answer', answer]]) { assert.match(JSON.stringify(r).replaceAll('\\"', '"'), SENTENCE, `${what}: ${JSON.stringify(r).slice(0, 1500)}`); assert.doesNotMatch(JSON.stringify(r), ANY_OFF, what); assert.deepEqual(saidTwice(r), [], `${what}: no sentence twice`); }
});
const TWICE_TOO = {
  'a build whose trigger comes on': async () => build(account({ wakes: true, bot: LIVE })), 'a build whose triggers nobody could read': () => { let n = 0; return build(account({ bot: LIVE, unread: ({ written, method, path }) => written && method === 'GET' && path.includes('/trigger?') && (n += 1) > 1 })); },
  'a duplicate with a trigger that is on': () => copying({ on: true }).run(true), 'a copy with a trigger that is on': () => copyingTo('LOC', { on: true }).run(true), 'a copy into another account': () => copyingTo('TGT').run(true),
  'an edit after which a trigger is on': () => edit(copyFlow({ status: 'draft', bot: OURS }), [{ op: 'modifyTrigger', triggerId: 'T1', trigger: { active: true } }], { allowFlowTriggerEdit: true }), 'an edit that publishes': () => edit(copyFlow({ bot: OURS })),
  'a bot flow and a workflow, both to be stopped': () => stop(many([{ ...bot }, { ...plain }], { bot: LIVE }), [bot.id, plain.id]), 'the preview of that': () => stop(many([{ ...bot }, { ...plain }], { bot: LIVE }), [bot.id, plain.id], false),
};
for (const [way, run] of Object.entries(TWICE_TOO)) test(`no sentence stands twice in one answer: ${way}`, async () => { const r = await run(); assert.match(JSON.stringify(r), /bot/); assert.deepEqual(saidTwice(r), [], JSON.stringify(r).slice(0, 1500)); });
test('publish_workflow: a flow whose bot is off or on says it, and a normal workflow says nothing and asks for no bot', async () => {
  const run = (a, confirm = false) => tool('publish_workflow').handler({ locationId: 'LOC', workflowId: 'WID', confirm, allowValidationFailure: true }, a.deps);
  assert.match((await run(copyFlow({ bot: { mode: 'off', flow: 'WID' } }))).data.preview.botFlow, /is off\. Keep it off/); assert.ok((await run(copyFlow({ bot: OURS }))).data.preview.botFlow.includes(OFF_CALL)); assert.doesNotMatch(text(await run(copyFlow({ bot: OURS, status: 'published', on: true }))), ANY_OFF, 'people write to it now');
  const a = workflows({ triggers: [{ id: 'T1', type: 'contact_tag', name: 'Tag', status: 'draft', active: false, conditions: [] }] }), asked = withBot(a.deps, LIVE), r = await run(a); assert.equal(r.code, 'CONFIRM_REQUIRED', text(r)); assert.equal('botFlow' in r.data.preview, false); assert.deepEqual(asked, []);
});
test('edit_workflow: a bot that this account does not have is told when a trigger names it, in the preview and in the answer; a linked bot is found when none is named', async () => {
  const name = (convTriggerBotId) => ({ op: 'modifyTrigger', triggerId: 'T1', trigger: { convTriggerBotId } });
  for (const confirm of [false, true]) { const r = await edit(copyFlow({ status: 'published', bot: OURS }), [name('NoSuchBot00000000009')], { confirm, allowFlowTriggerEdit: true }), said = confirm ? r.data.botFlow : r.data.preview.botFlow; assert.match(said ?? '', /names the bot NoSuchBot00000000009, and this account has no such bot, so nobody enters through it/, text(r)); }
  const a = copyFlow({ bot: { mode: 'off', flow: 'WID' } }); a.db.triggers[0].conditions = []; const r = await edit(a); assert.match(r.data.publicState.note, /"Anna" \(b+\) is linked to this flow already, so do not make a second one/, text(r)); assert.doesNotMatch(r.data.publicState.note, /Make a bot/);
});
