// What is public before a write, and after it (bl-1242, bl-753, bl-1240, bl-1095, bl-1535). The fake HighLevel below keeps the state
// itself, so each test asks what a visitor could open, not only what the tool said.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readWorkflow, funnelState, comparePublic, planHide, keepWorkflowState, hideNewPages, hiddenPageNote, newPageOf, newPageNote, hiddenVariation } from '../core/public-state.mjs';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The contract of core/read-back.mjs. The real one is used where it is there.
const { readBack } = await import('../core/read-back.mjs').catch(() => ({ readBack: async ({ read, saved, before, delays, sleep }) => {
  const values = []; const errors = [];
  for (const ms of delays) { if (ms) await sleep(ms); try { const value = await read(); values.push(value); if (saved(value)) return { answer: 'saved', value, reads: values.length, why: 'a read shows it' }; } catch (e) { errors.push(e); } }
  const value = values.at(-1); const old = !errors.length && values.length > 1 && same(value, values.at(-2)) && same(value, before);
  return { answer: old ? 'not-saved' : 'unclear', value, reads: values.length, why: errors.length ? `a read failed (${errors.at(-1).message})` : 'no read shows it' };
} }));

const ACC = 'acc-1', FUN = 'fun-1', UID = 'user-1';
const waits = () => ({ delays: [0, 500, 1000, 2000, 3000], sleep: async () => {} });

/** A workflow whose status is changed by the calls it gets. `ignores`: change-status answers 200 and does nothing. */
function workflowAccount({ status, ignores = false, answer = 200, blind = false }) {
  const calls = []; const doc = { status, version: 7, dateUpdated: 'd7' };
  const gw = { uid: UID, call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') return blind && calls.some((c) => c.method === 'PUT') ? { ok: false, status: 503, json: null } : { ok: true, status: 200, json: { ...doc } };
    if (!ignores) Object.assign(doc, { status: body.status, version: 8, dateUpdated: 'd8' });
    return { ok: answer < 400, status: answer, json: {} };
  } };
  return { gw, doc, calls, writes: () => calls.filter((c) => c.method !== 'GET') };
}
const keep = (a, before, more = {}) => keepWorkflowState({ gw: a.gw, account: ACC, id: 'wf-1', before: { status: before }, after: { status: a.doc.status }, uid: UID, readBack, waits, send: (r) => a.gw.call(r.method, r.path, r.body), ...more });

test('bl-1242: deleteStep on a draft conv_ai workflow, the read says published → set back to draft, restored true', async () => {
  const a = workflowAccount({ status: 'published' });
  const r = await keep(a, 'draft');
  assert.equal(a.doc.status, 'draft');
  assert.deepEqual(a.writes(), [{ method: 'PUT', path: '/workflow/acc-1/change-status', body: { status: 'draft', updatedBy: UID, workflowIds: ['wf-1'] } }]);
  assert.equal(r.failure, null);
  assert.equal(r.publicState.changed, 'draft→published'); assert.equal(r.publicState.restored, true); assert.match(r.publicState.note, /was on for a short time/);
  assert.deepEqual(r.state, { status: 'draft', version: 8, updatedAt: 'd8', updatedBy: null }, 'the state after the set-back, for the record of what the agent has seen');
});
test('the set-back fails → PUBLIC_STATE_CHANGED, once, with the one call that turns it off', async () => {
  for (const kind of [{ ignores: true }, { ignores: true, answer: 500 }, { blind: true }]) {
    const a = workflowAccount({ status: 'published', ...kind });
    const r = await keep(a, 'draft');
    assert.equal(a.writes().length, 1, 'never a second write'); assert.equal(r.failure.ok, false); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED');
    assert.match(r.failure.detail, /edit is saved.*draft.*published/s); assert.match(r.failure.remediation, /unpublish_workflows \{"locationId":"acc-1","workflowIds":\["wf-1"\],"confirm":true\}/); assert.match(r.failure.remediation, /Do not send the edit again/);
    assert.equal(r.publicState.restored, false); assert.equal(r.publicState.answer, kind.blind ? 'unclear' : 'not-saved');
  }
});
test('a published workflow stays published after an edit: no extra write, and nothing to say', async () => {
  for (const status of ['published', 'draft']) { const a = workflowAccount({ status }); const r = await keep(a, status); assert.equal(a.calls.length, 0); assert.deepEqual([r.publicState, r.failure], [null, null]); }
});
test('the call asked for the new status: nothing is put back', async () => {
  const a = workflowAccount({ status: 'published' }); const r = await keep(a, 'draft', { asked: 'published' }); assert.equal(a.calls.length, 0); assert.equal(r.failure, null);
});
test('a published workflow that is a draft after the edit is not published again without a word: the answer says it', async () => {
  const a = workflowAccount({ status: 'draft' }); const r = await keep(a, 'published');
  assert.equal(a.calls.length, 0); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.match(r.failure.detail, /is off now/); assert.match(r.failure.remediation, /publish_workflow \{"locationId":"acc-1","workflowId":"wf-1","confirm":true\}/);
});
test('no user id: HighLevel needs one for the set-back, so nothing is sent and the answer says what to do', async () => {
  const a = workflowAccount({ status: 'published' }); const r = await keep(a, 'draft', { uid: undefined }); assert.equal(a.calls.length, 0); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.match(r.failure.remediation, /unpublish_workflows/);
});
test('a state that no read shows is no change', async () => {
  const a = workflowAccount({ status: 'published' });
  for (const [b, c] of [['published', undefined], [undefined, 'published'], ['draft', undefined]]) { const r = await keep(a, b, { after: { status: c } }); assert.deepEqual([r.publicState, r.failure], [null, null], `${b} → ${c}`); }
  assert.equal(a.calls.length, 0);
});
test('the edit failed or is not proven: nothing is said about it here', async () => {
  for (const [now, was] of [['published', 'draft'], ['draft', 'published']]) {
    const a = workflowAccount({ status: now, ignores: true }); const r = await keep(a, was, { saved: false });
    assert.doesNotMatch(`${r.failure.detail}${r.failure.remediation}`, /edit is saved|send the edit again/); assert.match(r.failure.detail, /^(HighLevel turned the workflow on|The workflow is off now)/);
  }
});
test('a read that HighLevel refused is no state', async () => {
  await assert.rejects(readWorkflow({ call: async () => ({ ok: false, status: 503, json: null }) }, ACC, 'wf-1'), /503/);
  await assert.rejects(readWorkflow({ call: async () => ({ ok: true, status: 200, json: {} }) }, ACC, 'wf-1'), /no status/);
  await assert.rejects(funnelState({ call: async () => ({ ok: false, status: 401, json: null }) }, ACC, FUN), /401/);
});

// ── funnels ──
const row = (_id, typeId, path, publishStatus = null, type = 'page') => ({ _id, typeId, path, publishStatus, type, domain: 'www.example.com' });
const OLD = [row('r-old', 'st-old', '/old', null, 'step'), row('r-old-p', 'pg-old', '/old-page', 'live')];
/** `late`: rows that show only after this many reads. */
function funnel(rows, { late = [], after = 2, ignores = false, blind = false, empty = [] } = {}) {
  const calls = []; let table = rows.map((r) => ({ ...r })); let reads = 0;
  const gw = { uid: UID, call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET') { reads += 1; if (reads === after + 1) table = [...table, ...late.map((r) => ({ ...r }))]; if (blind) return { ok: false, status: 503, json: null }; if (empty.includes(reads)) return { ok: true, status: 200, json: { data: [] } }; return { ok: true, status: 200, json: { data: table.map((r) => ({ ...r })) } }; }
    if (!ignores) for (const l of body.lookups) Object.assign(table.find((r) => r._id === l.lookupId), { publishStatus: l.publishStatus, type: l.type, target: l.target, action: l.action });
    return { ok: true, status: 200, json: { ok: true } };
  } };
  return { gw, calls, writes: () => calls.filter((c) => c.method !== 'GET'), open: () => table.filter((r) => r.publishStatus !== 'unpublished').map((r) => r.path) };
}
const before = { rows: OLD.map((r) => ({ id: r._id, path: r.path, typeId: r.typeId, publishStatus: r.publishStatus })) };
const hide = (f, created, more = {}) => hideNewPages({ gw: f.gw, account: ACC, funnelId: FUN, before, op: created.typeIds[0].startsWith('st-') ? 'create-step' : 'import-page', find: async () => created, uid: UID, hasDomain: true, readBack, waits, send: (r) => f.gw.call(r.method, r.path, r.body), ...more });
const NEW = { typeIds: ['st-x', 'pg-x'], pageIds: ['pg-x'], paths: ['/x'] };
const PUBLISH = 'edit_funnel {"locationId":"acc-1","funnelId":"fun-1","op":"publish-page","pageId":"pg-x","confirm":true}';

test('bl-753: create-step → its null row becomes unpublished, and the answer names the one call that publishes it', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)]);
  const r = await hide(f, NEW);
  assert.deepEqual(f.open(), ['/old', '/old-page']); assert.equal(r.failure, null);
  assert.deepEqual(r.publicState.hidden.map((h) => h.path), ['/x', '/x-page']);
  assert.equal(r.publicState.note.split('. ')[0], 'Hidden: nobody can open /x yet'); assert.ok(r.publicState.note.includes(PUBLISH), r.publicState.note);
});
test('bl-1240: the stray /x-page row is hidden and listed, and the PUT holds no row that existed before', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', 'live')]);
  const r = await hide(f, { ...NEW, paths: ['x'] });   // as an agent can write it
  assert.deepEqual(r.publicState.stray.map((s) => s.path), ['/x-page']); assert.match(r.publicState.note, /\/x-page/);
  assert.equal(f.writes().length, 1, 'one PUT'); assert.deepEqual(f.writes()[0].body.lookups.map((l) => l.lookupId), ['r1', 'r2']);
  assert.deepEqual(f.writes()[0].body.lookups[0], { lookupId: 'r1', target: '', action: null, publishStatus: 'unpublished', type: 'not_found_page', publishStatusUpdatedBy: UID });
});
test('bl-1095: clone of a live step → hidden, at the path that HighLevel made', async () => {
  const f = funnel([...OLD, row('r1', 'st-c', '/old-468236', 'live', 'step'), row('r2', 'pg-c', '/old-468236-page', 'live')]);
  const r = await hide(f, { typeIds: ['st-c', 'pg-c'], pageIds: ['pg-c'], paths: ['/old-468236'] });
  assert.deepEqual(f.open(), ['/old', '/old-page']); assert.match(r.publicState.note, /^Hidden: nobody can open \/old-468236 yet/);
});
test('bl-1535: add-variation makes a second row from the step name → listed and hidden; the path of the variation stays, a split test sends visitors there', async () => {
  const f = funnel([...OLD, row('r1', 'pg-v', '/sales', 'live'), row('r2', 'pg-v', '/48hours-b', null)]);
  const r = await hide(f, { typeIds: ['pg-v'], pageIds: ['pg-v'], paths: ['/48hours-b'], keepAsked: true });
  assert.deepEqual(f.open(), ['/old', '/old-page', '/48hours-b']); assert.deepEqual(r.publicState.stray.map((s) => s.path), ['/sales']); assert.deepEqual(f.writes()[0].body.lookups.map((l) => l.lookupId), ['r1']);
  assert.match(r.publicState.note, /^Public: everybody can open \/48hours-b now/); assert.match(r.publicState.note, /\/sales.*hidden/);
  assert.doesNotMatch(r.publicState.note, /unpublish-page/, 'it hides the whole step, and it is refused while the split test runs'); assert.match(r.publicState.note, /archive-page/);
});
test('bl-1535: the second row of a variation shows only in a later read → hidden, and the answer says that it came later', async () => {
  const f = funnel([...OLD, row('r2', 'pg-v', '/48hours-b', null)], { late: [row('r1', 'pg-v', '/sales', 'live')], after: 1 });
  const r = await hide(f, { typeIds: ['pg-v'], pageIds: ['pg-v'], paths: ['/48hours-b'], keepAsked: true });
  assert.deepEqual(f.open(), ['/old', '/old-page', '/48hours-b']); assert.deepEqual(r.publicState.stray.map((s) => s.path), ['/sales']); assert.deepEqual(r.publicState.late.map((s) => s.path), ['/sales']); assert.match(r.publicState.note, /\/sales.*later/);
});
test('two equal reads are needed: one read alone does not say that all addresses are there', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', 'unpublished', 'step'), row('r2', 'pg-x', '/x-page', 'unpublished')]); const r = await hide(f, NEW); assert.equal(f.calls.length, 2); assert.equal('late' in r.publicState, false);
});
test('publish-page opens the stray address too: the note says it', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)]); assert.match((await hide(f, NEW)).publicState.note, /publish-page.*It opens \/x-page too/s);
  const g = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step')]); assert.doesNotMatch((await hide(g, NEW)).publicState.note, / too/);
});
test('the reads after the write show no address at all: the answer names the ones from before the write', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)], { empty: [3, 4, 5, 6, 7, 8, 9] });
  const r = await hide(f, NEW); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.match(r.failure.detail, /\/x, \/x-page/); assert.doesNotMatch(r.failure.detail, /hidden: \./); assert.match(r.failure.remediation, /get_funnel/);
});
test('a page on a step that was there before: the way back never hides the whole step', async () => {
  const f = funnel([...OLD, row('r1', 'pg-i', '/from-the-name', null)], { ignores: true }); const r = await hide(f, { typeIds: ['pg-i'], pageIds: ['pg-i'], paths: null });
  assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.doesNotMatch(r.failure.remediation, /"op":"unpublish-page"/); assert.match(r.failure.remediation, /"op":"archive-page","pageId":"pg-i"/); assert.match(r.failure.remediation, /Do not use unpublish-page: it would hide the whole step/);
  const g = funnel([...OLD, row('r1', 'pg-i', '/from-the-name', null)]); assert.doesNotMatch((await hide(g, { typeIds: ['pg-i'], pageIds: ['pg-i'], paths: null }, { leavePublic: true })).publicState.note, /"op":"unpublish-page"/);
});
test('an imported or a restored page: one new row with a path that HighLevel made. Hidden, and not called a stray', async () => {
  const f = funnel([...OLD, row('r1', 'pg-i', '/from-the-name', null)]);
  const r = await hide(f, { typeIds: ['pg-i'], pageIds: ['pg-i'], paths: null }); assert.deepEqual(f.open(), ['/old', '/old-page']); assert.deepEqual(r.publicState.stray, []); assert.match(r.publicState.note, /\/from-the-name/);
});
test('leavePublic:true → 0 extra writes, and the answer says it is live', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)]);
  const r = await hide(f, NEW, { leavePublic: true });
  assert.equal(f.writes().length, 0); assert.deepEqual(r.publicState.hidden, []); assert.deepEqual(r.publicState.public.map((p) => p.path), ['/x', '/x-page']); assert.match(r.publicState.note, /^Public: everybody can open \/x now/); assert.match(r.publicState.note, /"op":"unpublish-page","pageId":"pg-x"/);
});
test('a row that shows late is hidden too, in a second PUT with that row only', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step')], { late: [row('r2', 'pg-x', '/x-page', null)], after: 2 });
  const r = await hide(f, NEW); assert.equal(r.failure, null); assert.deepEqual(f.open(), ['/old', '/old-page']); assert.deepEqual(f.writes().map((w) => w.body.lookups.map((l) => l.lookupId)), [['r1'], ['r2']]);
});
test('a page that HighLevel already hides needs no write', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', 'unpublished', 'step'), row('r2', 'pg-x', '/x-page', 'unpublished')]); const r = await hide(f, NEW); assert.equal(f.writes().length, 0); assert.match(r.publicState.note, /^Hidden/);
});
test('the PUT does not work → PUBLIC_STATE_CHANGED: the page is made, it is public, and the one call that hides it', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)], { ignores: true });
  const r = await hide(f, NEW); assert.equal(f.writes().length, 1); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.equal(r.publicState.answer, 'not-saved'); assert.match(r.failure.detail, /\/x, \/x-page/); assert.match(r.failure.remediation, /"op":"unpublish-page","pageId":"pg-x","confirm":true/); assert.match(r.failure.remediation, /Do not create it again/);
});
test('one read that shows no rows is not "hidden"', async () => {
  const rows = [...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null)];
  const r = await hide(funnel(rows, { empty: [3] }), NEW); assert.equal(r.failure, null); assert.deepEqual(r.publicState.hidden.map((h) => h.path), ['/x', '/x-page']);
});
test('HighLevel gave the page another path, because the asked one was taken: the note names the path that is there', async () => {
  const rows = [...OLD, row('r1', 'st-x', '/x-5424', null, 'step'), row('r2', 'pg-x', '/x-5424-page', null)];
  const { note } = (await hide(funnel(rows), NEW)).publicState; assert.match(note, /^Hidden: nobody can open \/x-5424, \/x-5424-page yet/); assert.doesNotMatch(note, / too/, 'each path once'); assert.match((await hide(funnel(rows), NEW, { leavePublic: true })).publicState.note, /^Public: everybody can open \/x-5424, /);
});
test('the addresses cannot be read → not "hidden": the answer says that the page can be public, and what to read', async () => {
  const f = funnel([], { blind: true }); const r = await hide(f, NEW); assert.equal(f.writes().length, 0); assert.equal(r.failure.code, 'PUBLIC_STATE_CHANGED'); assert.match(r.failure.remediation, /get_funnel \{"locationId":"acc-1","funnelId":"fun-1","view":"lookups"\}/);
});
test('a funnel without a domain: no address, no write, and a word about the day it gets one', async () => {
  const f = funnel([]); const r = await hide(f, NEW, { hasDomain: false }); assert.equal(f.calls.length, 0); assert.equal(r.failure, null); assert.match(r.publicState.note, /^No address/); assert.match(r.publicState.note, /domain/);
});
test('a new row of a page that this call did not make is told, and not touched', async () => {
  const f = funnel([...OLD, row('r1', 'st-x', '/x', null, 'step'), row('r2', 'pg-x', '/x-page', null), row('r9', 'pg-other', '/other', null)]);
  const r = await hide(f, NEW); assert.deepEqual(f.open(), ['/old', '/old-page', '/other']); assert.deepEqual(r.publicState.notOurs.map((x) => x.path), ['/other']);
});

test('newPageOf: which step or page an op of edit_funnel made, from what was sent, what was answered and what is new', () => {
  const st = (id, pages, more) => ({ id, url: `/${id}`, pages, ...more }); const OLD_STEPS = { steps: [st('s1', ['p1']), st('s2', ['p2'])] };
  const of = (args, now, ...writes) => newPageOf(args, { old: OLD_STEPS, now: now && { steps: now }, writes }); const all = OLD_STEPS.steps;
  const step = (id, pages, more) => ({ typeIds: [id, ...pages], pageIds: pages, paths: [`/${id}`], ...more }); const page = (id, more) => ({ typeIds: [id], pageIds: [id], paths: null, ...more });
  for (const op of ['create-step', 'add-product-page']) {      // the id is in the request, so another new step does not matter
    const sent = { body: { step: { id: 's3', url: 'asked', pages: [] } } }; assert.deepEqual(of({ op }, [...all, st('s4', ['p4']), st('s3', ['p3'])], sent), step('s3', ['p3']), op);
    assert.deepEqual(of({ op }, all, sent), { typeIds: ['s3'], pageIds: [], paths: ['asked'] }); assert.deepEqual(of({ op }, null, sent).pageIds, []);
  }
  const clone = (news, json = {}) => newPageOf({ op: 'clone-step', stepId: 's1' }, { old: OLD_STEPS, now: { steps: [...all, ...news] }, writes: [{ json }], source: { name: 'Sales', url: '/s1' } }); const copy = (id, n) => ({ ...st(id, [`p-${id}`]), url: `/s1-${n}`, name: 'Sales (Clone)' });
  assert.deepEqual(clone([copy('s3', 468236), st('s4', ['p4'])]), { typeIds: ['s3', 'p-s3'], pageIds: ['p-s3'], paths: ['/s1-468236'] }, 'the other new step has another address');
  assert.equal(clone([st('s3', ['p3'])]), null, 'the one new step is not at the address of a copy'); assert.equal(clone([{ ...copy('s3', 2), name: 'Sales 2' }]), null, 'and this one has not the name of a copy'); assert.equal(clone([copy('s3', 1), copy('s4', 2)]), null, 'two copies: which one is it?');
  assert.deepEqual(clone([copy('s3', 1), st('s4', ['p4'])], { data: { stepIds: ['s4'] } }), step('s4', ['p4']), 'the answer names it');
  assert.equal(of({ op: 'clone-step', stepId: 's1' }, all, {}), null); assert.deepEqual(of({ op: 'restore-page', pageId: 'p9' }, null), page('p9'));
  const imported = (pages, ...paths) => newPageOf({ op: 'import-page', stepId: 's1' }, { old: OLD_STEPS, now: { steps: [st('s1', ['p1', ...pages]), st('s2', ['p2', 'p6'])] }, source: { name: 'From', url: '/from' }, rows: pages.map((typeId, i) => ({ typeId, path: paths[i] })) });
  assert.deepEqual(imported(['p5'], '/from-page-700659'), page('p5')); assert.deepEqual(imported(['p5'], '/from-page'), page('p5')); assert.deepEqual(imported(['p5', 'p7'], '/from-page-1711', '/theirs'), page('p5'));
  assert.equal(imported(['p5'], '/s1-b'), null); assert.equal(imported(['p5']), null, 'no address yet'); assert.equal(imported(['p5', 'p7'], '/from-page-1', '/from-page-2'), null);
  const variation = { op: 'split-test', action: 'add-variation', stepId: 's1', variationPath: '/b' }; const v = { paths: ['/b'], keepAsked: true };
  assert.deepEqual(of(variation, all, { json: { pageId: 'pv' } }), page('pv', v)); assert.deepEqual(of(variation, all, { json: null }, { body: { stepId: 's1', pages: ['p1', 'pv'] } }), page('pv', v), 'this call put it on the step');
  assert.equal(of(variation, [st('s1', ['p1', 'px'])], { json: null }), null, 'a page that came to the step without us');
  const pages = [1, 2].map((n) => ({ stepId: `t${n}`, pageId: `q${n}` })); const made = { typeIds: ['t1', 'q1', 't2', 'q2'], pageIds: ['q1', 'q2'], paths: null, expects: 5 };
  assert.deepEqual(of({ op: 'add-store' }, all, { json: { createdPages: pages } }), made); assert.deepEqual(of({ op: 'add-store' }, [...all, ...pages.map((p) => st(p.stepId, [p.pageId], { type: 'store' })), st('s4', ['p4'])], { json: null }), made);
  for (const op of ['archive-page', 'publish-page', 'settings', 'delete-step']) assert.equal(of({ op, pageId: 'p1' }, all), null, op); assert.equal(of({ ...variation, action: 'start' }, all), null);
});
test('newPageNote: the preview says what will be public, for each op that makes a page', () => {
  for (const op of ['create-step', 'clone-step', 'restore-page', 'import-page']) { assert.match(newPageNote({ op }), /hidden.*publish-page/s); assert.match(newPageNote({ op, leavePublic: true }), /public at once/); }
  assert.match(newPageNote({ op: 'split-test', action: 'add-variation' }), /public at once.*split test/s); assert.equal(newPageNote({ op: 'settings' }), null); assert.equal(newPageNote({ op: 'split-test', action: 'start' }), null);
});
test('hiddenVariation: a split test does not send visitors to a page that nobody can open', () => {
  const at = { account: ACC, funnelId: FUN, pages: ['pg-c', 'pg-v'] }; const r = (typeId, publishStatus) => ({ _id: typeId, typeId, path: `/${typeId}`, publishStatus });
  const text = hiddenVariation({ ...at, rows: [r('pg-c', 'live'), r('pg-v', 'unpublished')] }); assert.match(text, /pg-v/); assert.match(text, /edit_funnel \{"locationId":"acc-1","funnelId":"fun-1","op":"publish-page","pageId":"pg-v","confirm":true\}/);
  for (const rows of [[r('pg-c', 'live'), r('pg-v', null)], [r('pg-c', 'live')], []]) assert.equal(hiddenVariation({ ...at, rows }), null); assert.equal(hiddenVariation({ ...at, pages: ['pg-v'], rows: [r('pg-v', 'unpublished')] }), null, 'no variation');
});
test('comparePublic: only "unpublished" is hidden; null is live', () => {
  const a = { rows: [{ id: '1', path: '/a', typeId: 't1', publishStatus: null }, { id: '2', path: '/b', typeId: 't2', publishStatus: 'unpublished' }, { id: '3', path: '/c', typeId: 't3', publishStatus: 'live' }, { id: '6', path: '/e', typeId: 't6', publishStatus: 'live' }] };
  const b = { rows: [{ id: '1', path: '/a', typeId: 't1', publishStatus: 'live' }, { id: '2', path: '/b', typeId: 't2', publishStatus: null }, { id: '4', path: '/d-page', typeId: 't4', publishStatus: null }, { id: '5', path: '/d', typeId: 't4' }, { id: '6', path: '/e', typeId: 't6', publishStatus: 'unpublished' }] };
  const r = comparePublic(a, b, { asked: { typeIds: ['t4'], paths: ['/d'] } });
  assert.deepEqual(r.opened.map((x) => x.path), ['/b', '/d-page', '/d']); assert.deepEqual(r.closed.map((x) => x.path), ['/c', '/e']); assert.deepEqual(r.stray.map((x) => x.path), ['/d-page']);
  assert.deepEqual(comparePublic({ status: 'draft' }, { status: 'published' }, {}), { opened: ['draft→published'], closed: [], stray: [] });
  assert.deepEqual(comparePublic({ status: 'published' }, { status: 'draft' }, {}), { opened: [], closed: ['published→draft'], stray: [] });
  assert.deepEqual(comparePublic({ status: 'draft' }, { status: 'published' }, { asked: 'published' }), { opened: [], closed: [], stray: [] });
});
test('planHide without rows is no write', () => { assert.equal(planHide([], { uid: UID }), null); });
test('hiddenPageNote: only when every address of the page is hidden', () => {
  const at = { account: ACC, funnelId: FUN, pageId: 'pg-x', stepId: 'st-x' }; const r = (typeId, path, publishStatus) => ({ id: path, typeId, path, publishStatus });
  assert.ok(hiddenPageNote({ ...at, rows: [r('st-x', '/x', 'unpublished'), r('pg-x', '/x-page', 'unpublished'), r('pg-o', '/o', null)] }).includes(PUBLISH));
  assert.equal(hiddenPageNote({ ...at, rows: [r('st-x', '/x', null), r('pg-x', '/x-page', 'unpublished')] }), null); assert.equal(hiddenPageNote({ ...at, rows: [] }), null);
});
