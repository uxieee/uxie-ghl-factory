// Every way out of a call that changed something goes through the public check (core/public-guard.mjs). The fakes keep the public state
// themselves: each test asks what a visitor can open or start after the call, and then what the answer says about it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { EARLIER, ME, OLD_PATHS, OTHER, funnels, meanwhile, publishes, workflows } from './helpers/public-fakes.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
const text = (r) => JSON.stringify(r).slice(0, 900);

// ── workflows: HighLevel turns the draft on while it saves the steps, and then something else goes wrong ──
const TAIL = { op: 'deleteStep', stepId: 's2' };
const TRIGGER = { op: 'addTrigger', trigger: { type: 'contact_tag', name: 'Added', filters: [] } };
const STICKY = { op: 'addStickyNote', note: { content: 'for the next editor' } };
const NOTE = { op: 'setWorkflowNote', content: 'Do not edit on Fridays' };
const isDoc = (q) => q.method === 'GET' && q.path.startsWith('/workflow/LOC/WID?');
const on = (method, part, answer) => (q) => (q.method === method && q.path.includes(part) ? answer : undefined);
const editOf = (a, ops) => tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops, confirm: true }, a.deps);
const repair = (a) => { const T = structuredClone(a.doc().workflowData.templates); T[0].attributes.tags = ['z']; return tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', templates: T, confirm: true }, a.deps); };
const once = (act) => { let done = false; return async () => { if (!done) { done = true; act(); } }; };
const edit = (...ops) => (a) => editOf(a, ops);

const EXITS = [
  ['a trigger write that HighLevel refuses', edit(TAIL, TRIGGER), on('POST', '/workflow/LOC/trigger', { status: 400 })],
  ['a trigger write without an answer that was not saved', edit(TAIL, TRIGGER), on('POST', '/workflow/LOC/trigger', { lost: true })],
  ['a trigger write that the trigger list never shows', edit(TAIL, TRIGGER), on('POST', '/workflow/LOC/trigger', { status: 201, json: { id: 't9' } })],
  ['a trigger list that cannot be read after the write', edit(TAIL, TRIGGER), (q) => (q.written && q.method === 'GET' && q.path.startsWith('/workflow/LOC/trigger?') ? { status: 503 } : undefined)],
  ['a sticky note that HighLevel refuses', edit(TAIL, STICKY), on('POST', '/workflows/sticky-note', { status: 400 })],
  ['a sticky note without an answer', edit(TAIL, STICKY), on('POST', '/workflows/sticky-note', { lost: true })],
  ['a last read that fails, and works again after the call gave up', edit(TAIL), (q) => (q.written && isDoc(q) && q.n < 6 ? { status: 503 } : undefined)],
  ['a workflow note that HighLevel refuses', edit(TAIL, NOTE), on('PUT', '/update-workflow-note/', { status: 400 })],
  ['a workflow note that no read shows', edit(TAIL, NOTE), on('PUT', '/update-workflow-note/', { status: 200, json: {} })],
  ['a save of the steps that answers 503', edit(TAIL), (q) => (q.method === 'PUT' && q.path === '/workflow/LOC/WID' ? { status: 503, stored: true } : undefined)],
  ['an error in our own code after the save', (a) => { a.deps.rereadOptions = { delays: [0, 500], sleep: once(() => { throw new TypeError('a fault of ours'); }) }; return editOf(a, [TAIL]); }, (q) => (q.written && isDoc(q) && q.n < 2 ? { status: 503 } : undefined)],
  ['repair_workflow: a last read that fails, and works again after the call gave up', repair, (q) => (q.written && isDoc(q) && q.n < 6 ? { status: 503 } : undefined)],
  ['repair_workflow: a save that answers 503', repair, (q) => (q.method === 'PUT' && q.path === '/workflow/LOC/WID' ? { status: 503, stored: true } : undefined)],
];
for (const [name, act, fault] of EXITS) {
  test(`${name}: the draft that HighLevel turned on is a draft again, and the answer says it`, async () => {
    const quiet = workflows({ fault }); const plain = await act(quiet);
    assert.equal(quiet.statusWrites().length, 0); assert.equal('publicState' in (plain.data ?? {}), false, text(plain));
    const a = workflows({ turns: 'published', fault }); const r = await act(a);
    assert.equal(a.doc().status, 'draft', text(r)); assert.equal(a.statusWrites().length, 1);
    assert.equal(r.data.publicState.changed, 'draft→published'); assert.equal(r.data.publicState.restored, true);
    assert.deepEqual([r.ok, r.code, r.remediation], [plain.ok, plain.code, plain.remediation], 'the answer about the edit stays as it is');
  });
  test(`${name}, and the draft cannot be set back: PUBLIC_STATE_CHANGED comes first, and the other failure stands beside it`, async () => {
    const quiet = workflows({ fault }); const plain = await act(quiet);
    const a = workflows({ turns: 'published', stuck: true, fault }); const r = await act(a);
    assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.equal(a.statusWrites().length, 1); assert.equal(r.data.publicState.restored, false);
    assert.match(r.remediation, /^Do this now.*unpublish_workflows \{"locationId":"LOC","workflowIds":\["WID"\],"confirm":true\}/);
    if (plain.ok) { assert.equal('alsoFailed' in r.data, false); return; }
    assert.equal(r.data.alsoFailed.code, plain.code); assert.ok(r.detail.includes(plain.code) && r.detail.indexOf('published') < r.detail.indexOf(plain.code), r.detail); assert.ok(r.remediation.endsWith(plain.remediation), r.remediation);
    assert.doesNotMatch(r.detail, /The edit is saved/);
  });
}

// ── the work of a person is not ours to undo ──
const isTag = (q) => q.method === 'POST' && q.path === '/locations/LOC/tags', isSave = (q) => q.method === 'PUT' && q.path === '/workflow/LOC/WID', isTrigger = (q) => q.method === 'POST' && q.path === '/workflow/LOC/trigger';
const TAGGED = { op: 'appendStep', step: { type: 'add_contact_tag', name: 'New tag', attributes: { tags: ['fresh'] } } };
const PERSON = [
  ['our new tag was not saved, so no save of ours reached the workflow', [TAGGED], isTag, { status: 503 }, ME, /no save of this call reached the workflow/],
  ['our save was accepted, and then another sign-in published it', [TAIL], isSave, null, OTHER, new RegExp(`last saved by another sign-in \\(${OTHER}\\)`)],
  ['our save was accepted, and then the same sign-in published it in the browser', [TAIL], isSave, null, ME, /2 versions since this call began, and it saved 1/],
  ['our save was accepted, and then the person who saved it last before us published it', [TAIL], isSave, null, EARLIER, /2 versions since this call began, and it saved 1/],
  ['our save got no answer and was not stored', [TAIL], isSave, { lost: true }, OTHER, /no save of this call reached the workflow/],
  ['our save got a 503 and was not stored, and the same sign-in published it', [TAIL], isSave, { status: 503 }, ME, /no save of this call reached the workflow|2 versions/],
  ['only a trigger of ours was saved', [TRIGGER], isTrigger, null, ME, /1 version since this call began, and it saved 0/],
  ['a part of HighLevel published it, by its name', [TAIL], isSave, null, 'workflow-scheduled-pause', /last saved by HighLevel \("workflow-scheduled-pause"\)/],
];
for (const [name, ops, when, answer, by, why] of PERSON) {
  test(`${name}: the workflow stays published, and the answer says why nothing was put back`, async () => {
    const a = meanwhile(workflows({ fault: (q) => (when(q) && answer ? answer : undefined) }), when, publishes(by)); const r = await editOf(a, ops);
    assert.equal(a.doc().status, 'published', text(r)); assert.equal(a.statusWrites().length, 0); assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r));
    assert.match(r.detail, /is published now: it was a draft\. It is not certain that this call did it/); assert.match(r.detail, why); assert.doesNotMatch(r.detail, /HighLevel turned the workflow on/);
    assert.match(r.remediation, /^Ask the user first: somebody can have published it\. To turn it off: unpublish_workflows \{/); assert.equal(r.data.publicState.restored, false);
  });
}
test('our save got no answer, and a person saved other steps and published them in one go: the steps are not ours, so it stays published', async () => {
  const theirs = (db) => { publishes(ME)(db); db.doc.workflowData.templates[1].id = 's9'; db.doc.workflowData.templates[0].next = 's9'; };
  const a = meanwhile(workflows({ fault: (q) => (isSave(q) ? { lost: true } : undefined) }), isSave, theirs); const r = await edit(TAIL)(a); assert.equal(a.doc().status, 'published', text(r)); assert.equal(a.statusWrites().length, 0); assert.match(r.detail, /no save of this call reached/);
});
test('our save would change no step id and got no answer, and the same sign-in published the workflow: the old steps are no proof of our save', async () => {
  const a = meanwhile(workflows({ fault: (q) => (isSave(q) ? { lost: true } : undefined) }), isSave, publishes(ME)); const r = await edit({ op: 'renameStep', stepId: 's1', name: 'New name' })(a); assert.equal(a.doc().status, 'published', text(r)); assert.equal(a.statusWrites().length, 0);
});
test('a save of a setting that got a 503 and is stored: no step shows it, so the word of the tool counts', async () => {
  const SETTING = { op: 'updateSettings', settings: { allowMultiple: true } }; const stored = (q) => (isSave(q) ? { status: 503, stored: true } : undefined);
  const a = workflows({ turns: 'published', fault: stored }); const r = await edit(SETTING)(a); assert.equal(r.ok, true, text(r)); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true);
  const b = workflows({ turns: 'published', fault: (q) => stored(q) ?? (isTrigger(q) ? { status: 503 } : undefined) }); const s = await edit(SETTING, TRIGGER)(b); assert.equal(s.ok, false); assert.equal(b.doc().status, 'draft', text(s));
});
test('only a trigger of ours was saved and HighLevel turned the workflow on with it: the name of the last person did not change, so it says nothing', async () => {
  const a = meanwhile(workflows(), isTrigger, ({ doc }) => { doc.status = 'published'; }); const r = await edit(TRIGGER)(a); assert.equal(a.doc().status, 'draft', text(r)); assert.equal(r.data.publicState.restored, true); assert.equal(r.data.publicState.savedBy, `another sign-in (${EARLIER})`);
});
test('a workflow without a version: it is not certain, so it is told', async () => {
  const a = meanwhile(workflows({ turns: 'published' }), isSave, ({ doc }) => { delete doc.version; }); const r = await edit(TAIL)(a); assert.equal(a.statusWrites().length, 0, text(r)); assert.match(r.detail, /its version is not known/);
});
test('the save got a 503 and is stored, and the write after it is lost: the save counts as ours, because the tool went on only after it had read it', async () => {
  const a = workflows({ turns: 'published', fault: (q) => (isSave(q) ? { status: 503, stored: true } : isTrigger(q) ? { status: 503 } : undefined) }); const r = await edit(TAIL, TRIGGER)(a); assert.equal(r.data.answer, 'not-saved', text(r)); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true);
});
test('HighLevel turned it on inside our own save: no name, or our own, and one version', async () => {
  for (const by of ['', undefined, ME]) {
    const a = meanwhile(workflows({ turns: 'published' }), isSave, ({ doc }) => { doc.updatedBy = by; }); const r = await edit(TAIL)(a);
    assert.equal(a.doc().status, 'draft', `${by}: ${text(r)}`); assert.equal(r.data.publicState.restored, true); assert.equal(r.data.publicState.savedBy, by ? 'this sign-in' : 'nobody');
  }
});

test('the status cannot be read after the save: the answer says that it is not known, and names the call that sets it back', async () => {
  const blind = (q) => (q.written && isDoc(q) ? { status: 503 } : undefined);
  for (const act of [edit(TAIL), repair]) {
    const a = workflows({ turns: 'published', fault: blind }); const r = await act(a);
    assert.equal(r.code, 'VERIFY_UNCLEAR', text(r)); assert.equal(a.statusWrites().length, 0); assert.equal(r.data.publicState.answer, 'unclear'); assert.equal(r.data.publicState.before, 'draft');
    assert.match(r.remediation, /not known if the workflow is still a draft.*export_workflow \{"locationId":"LOC","workflowId":"WID"\}.*unpublish_workflows \{"locationId":"LOC","workflowIds":\["WID"\],"confirm":true\}/s);
    const b = workflows({ status: 'published', fault: blind }); const s = await act(b); assert.match(s.remediation, /not known if the workflow is still published.*Ask the user.*publish_workflow \{"locationId":"LOC","workflowId":"WID","confirm":true\}/s);
  }
});
test('a published workflow that is off after a failed trigger write: told, and not turned on again', async () => {
  const a = workflows({ status: 'published', turns: 'draft', fault: on('POST', '/workflow/LOC/trigger', { status: 400 }) }); const r = await edit(TAIL, TRIGGER)(a);
  assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.equal(a.statusWrites().length, 0); assert.match(r.detail, /is off now/); assert.equal(r.data.alsoFailed.code, 'HTTP_400');
});
test('every write was refused: nothing of this call is stored, so a workflow that somebody else turned on meanwhile is left alone', async () => {
  const a = workflows({ fault: on('PUT', '/workflow/LOC/WID', { status: 422 }) }); const inner = a.gw.call;
  a.gw.call = async (...q) => { const r = await inner(...q); if (q[0] === 'PUT') a.db.doc.status = 'published'; return r; };
  const r = await edit(TAIL)(a); assert.equal(r.ok, false); assert.equal(a.doc().status, 'published'); assert.equal(a.statusWrites().length, 0);
});
test('a later write of the call turns the workflow on: the read from before that write does not count', async () => {
  const a = workflows({ fault: (q) => (q.path.includes('/update-workflow-note/') ? { status: 503, stored: true } : q.written > 1 && isDoc(q) && q.n < 7 ? { status: 503 } : undefined) }); const inner = a.gw.call;
  a.gw.call = async (...q) => { const r = await inner(...q); if (q[1].includes('/update-workflow-note/')) a.db.doc.status = 'published'; return r; };
  const r = await edit(TAIL, NOTE)(a); assert.equal(r.code, 'VERIFY_UNCLEAR', text(r)); assert.equal(a.doc().status, 'draft'); assert.equal(r.data.publicState.restored, true);
});
test('after the set-back every status in the answer is the one from after it', async () => {
  const r = await edit(TAIL)(workflows({ turns: 'published' })); assert.equal(r.data.status, 'draft'); assert.equal(r.data.partialProgress.verification.workflowStatus, 'draft');
});
test('the check itself breaks: the answer of the tool is there, and it says that the public state is not known', async () => {
  const breaks = (a) => { a.deps.rereadOptions = { delays: [0, 500], sleep: async () => { throw new TypeError('a fault of ours'); } }; return a; };
  const a = breaks(workflows({ turns: 'published', stuck: true })); const r = await edit(TAIL)(a); assert.equal(r.ok, true, text(r)); assert.equal(r.data.stepCount.after, 1); assert.equal(r.data.publicState.answer, 'unclear'); assert.match(r.data.publicState.note, /a fault of ours.*export_workflow \{/s);
  const b = breaks(funnels()); const s = await send(b, MAKES['create-step'].args); assert.equal(s.data.publicState.answer, 'unclear', text(s)); assert.match(s.data.publicState.note ?? s.remediation, /get_funnel \{.*"view":"lookups"/s);
});
test('no extra request for a preview, and none for an edit that goes well', async () => {
  const a = workflows(); await tool('edit_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ops: [TAIL] }, a.deps); assert.equal(a.calls.filter(isDoc).length, 1);
  const b = workflows(); await edit(TAIL)(b); assert.equal(b.calls.filter(isDoc).length, 2);
});
test('after the set-back the next edit starts without a word about a version that moved', async () => {
  const a = workflows({ turns: 'published' }); await edit({ op: 'renameStep', stepId: 's1', name: 'One' })(a); a.db.turns = null;
  const r = await edit({ op: 'renameStep', stepId: 's1', name: 'Two' })(a); assert.equal(r.ok, true, text(r)); assert.doesNotMatch(JSON.stringify(r.data.warnings), /VERSION MOVED/);
});

// ── new pages ──
const isFunnel = (q) => q.method === 'GET' && q.path.startsWith('/funnels/funnel/fetch/');
const isRows = (q) => q.method === 'GET' && q.path.startsWith('/funnels/lookup/list');
const MAKES = {
  'create-step': { args: { op: 'create-step', step: { name: 'X', url: 'x' } }, write: '/funnels/funnel/create-step' },
  'clone-step': { args: { op: 'clone-step', stepId: 'S1' }, write: '/funnels/funnel/clone-funnel-step/' },
  'restore-page': { args: { op: 'restore-page', pageId: 'PA' }, with: { archived: true }, write: '/funnels/funnel/update-funnel-and-page' },
  'import-page': { args: { op: 'import-page', stepId: 'S2', sourceFunnelId: 'F1', sourceStepId: 'S1' }, write: '/funnels/funnel/clone-funnel-step/' },
  'add-store': { args: { op: 'add-store' }, write: '/funnels/store/create-in-funnel' },
  'add-product-page': { args: { op: 'add-product-page', name: 'Detail', url: '/detail', productIds: ['PR1'] }, with: { store: true }, write: '/funnels/funnel/create-custom-product-detail-page' },
};
const VARIATION = { op: 'split-test', action: 'add-variation', stepId: 'S1', variationPath: '/48hours-b' };
const body = (c) => ['create-step', 'add-product-page'].includes(c.args.op);      // the request holds the id of the new step
const send = (a, args) => tool('edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', confirm: true, ...args }, a.deps);

for (const [op, c] of Object.entries(MAKES)) {
  test(`${op}: the new page is hidden, the answer names the call that publishes it, and leavePublic leaves it public`, async () => {
    const a = funnels(c.with); const r = await send(a, c.args); assert.equal(r.ok, true, text(r)); assert.deepEqual(a.open(), OLD_PATHS); assert.match(r.data.publicState.note, /^Hidden: nobody can open .*"op":"publish-page"/s);
    const b = funnels(c.with); const s = await send(b, { ...c.args, leavePublic: true }); assert.equal(s.ok, true, text(s)); assert.equal(b.hides().length, 0); assert.match(s.data.publicState.note, /^Public: everybody can open/);
    const p = await send(funnels(c.with), { ...c.args, confirm: false }); assert.match(p.data.preview.publicState, /hidden/);
  });
  test(`${op}: the page is stored, and the reads of the tool fail or are old → it is hidden all the same`, async () => {
    for (const bad of [{ status: 503 }, { old: true }]) {
      for (const status of [201, 503]) {
        let gaveUp = false;      // with the fifth read of the funnel; from then on HighLevel shows what it holds
        const read = (q) => { if (!q.written || !(isFunnel(q) || isRows(q)) || gaveUp) return undefined; if (isFunnel(q) && q.n === 5) gaveUp = true; return bad; };
        const a = funnels({ ...c.with, fault: (q) => (q.path === c.write ? { status, stored: true, json: {} } : read(q)) }); const r = await send(a, c.args);
        assert.equal(r.ok, false);
        // "Not saved" and a new address after it: that can be ours, late, or the work of a person. Only an id that we sent decides.
        if (r.data.answer === 'not-saved' && status === 503 && !body(c)) { assert.equal(a.hides().length, 0); assert.match(r.remediation, /The new page can be public already\. New and open: .*nothing was hidden/); continue; }
        assert.deepEqual(a.open(), OLD_PATHS, `${status}: ${text(r)}`); assert.match(r.data.publicState.note, /^Hidden/);
      }
    }
  });
  test(`${op}: no read works after the write → "can be public", how to see it, how to hide it, and nothing is hidden on a guess`, async () => {
    for (const answer of [{ status: 201, stored: true }, { lost: true, stored: true }, { lost: true }]) {
      const a = funnels({ ...c.with, fault: (q) => (q.path === c.write ? answer : q.written && q.method === 'GET' ? { status: 502 } : undefined) }); const r = await send(a, c.args);
      assert.equal(r.code, 'VERIFY_UNCLEAR', text(r)); assert.equal(a.hides().length, 0); assert.equal(r.data.publicState.answer, 'unclear');
      assert.match(r.remediation, /can be public.*get_funnel \{"locationId":"LOC","funnelId":"F1","view":"lookups"\}.*"op":"(unpublish-page|archive-page)"/s);
    }
  });
  test(`${op}: refused, or not saved → not a word about a public page`, async () => {
    for (const answer of [{ status: 422 }, { status: 503 }]) {
      const a = funnels({ ...c.with, fault: (q) => (q.path === c.write ? answer : undefined) }); const r = await send(a, c.args);
      assert.equal(r.ok, false); assert.equal(a.hides().length, 0); assert.equal('publicState' in (r.data ?? {}), false, text(r)); assert.doesNotMatch(r.remediation, /can be public/);
    }
  });
}

test('the step is there and its page id comes late: both addresses are hidden, and never "hidden" before the page is known', async () => {
  for (const op of ['create-step', 'clone-step']) {
    const a = funnels({ latePages: 5 }); const r = await send(a, MAKES[op].args); assert.equal(r.ok, true, text(r)); assert.deepEqual(a.open(), OLD_PATHS, op); assert.match(r.data.publicState.note, /^Hidden/); assert.match(r.data.publicState.note, /"pageId":"P[NC]"/);
    const b = funnels({ latePages: 99 }); const s = await send(b, MAKES[op].args);
    assert.equal(s.code, 'PUBLIC_STATE_CHANGED', text(s)); assert.match(s.detail, /does not show its page/); assert.match(s.detail, /\/(x|sales-page-468236)-page/, 'the address that is open is named'); assert.doesNotMatch(s.detail, /undefined/); assert.doesNotMatch(s.remediation, /undefined/);
    assert.deepEqual(b.open(), [...OLD_PATHS, b.db.lookups.at(-1).path], 'the step is ours and hidden; the page belongs to nobody that we know');
  }
});
test('HighLevel accepted the write and shows nothing of it: "not saved" is not enough to be silent about a public page', async () => {
  const a = funnels({ fault: (q) => (q.written && q.method === 'GET' ? { old: true } : undefined) }); const r = await send(a, MAKES['create-step'].args);
  assert.equal(r.code, 'VERIFY_FAILED', text(r)); assert.match(r.remediation, /The new page can be public already/); assert.equal(a.hides().length, 0);
});
test('a product page without an address: a store with a domain may make one, so the answer does not say "hidden" and does not say "failed"', async () => {
  const a = funnels({ store: true }); const inner = a.gw.call; a.gw.call = async (...q) => { const r = await inner(...q); if (q[1] === MAKES['add-product-page'].write) a.db.lookups.splice(3); return r; };
  const r = await send(a, MAKES['add-product-page'].args); assert.equal(r.ok, true, text(r)); assert.equal(r.data.publicState.answer, 'unclear'); assert.match(r.data.publicState.note, /^Not known: .*get_funnel \{.*"op":"unpublish-page","pageId":"PN"/s);
  const b = funnels({ store: true, domain: false }); const s = await send(b, MAKES['add-product-page'].args); assert.equal(s.ok, true, text(s)); assert.match(s.data.publicState.note, /^No address/);
});
// ── a page of a person is not ours to hide ──
const row = (typeId, path, type = 'page') => ({ _id: `row-${typeId}`, typeId, path, type, publishStatus: null, domain: 'www.example.com' });
/** What a person can do in the same second: a new step, or a second page on a step. */
const addsStep = (url, name = 'Theirs') => ({ funnel, lookups }) => { funnel.steps.push({ ...funnel.steps[1], id: 'SO', name, url, pages: ['PO'] }); lookups.push(row('SO', url, 'step'), row('PO', `${url}-page`)); };
const addsPage = (stepId, path) => ({ funnel, lookups, pages }) => { funnel.steps.find((s) => s.id === stepId).pages.push('PO'); pages.push({ _id: 'PO', name: 'Theirs', stepId }); lookups.push(row('PO', path)); };
const THEIRS = {
  'clone-step': [addsStep('/other'), ['/other', '/other-page']],
  'import-page': [addsPage('S2', '/thanks-b'), ['/thanks-b']],
};
for (const [op, [act, paths]] of Object.entries(THEIRS)) {
  const c = MAKES[op]; const isWrite = (q) => q.path === c.write;
  test(`${op}: ours was not saved and a person added a page → it stays open, it is named, and the answer does not say "saved"`, async () => {
    for (const answer of [{ status: 503 }, { lost: true }]) {
      const a = meanwhile(funnels({ fault: (q) => (isWrite(q) ? answer : undefined) }), isWrite, act); const r = await send(a, c.args);
      assert.equal(r.ok, false, text(r)); assert.deepEqual(a.open(), [...OLD_PATHS, ...paths]); assert.equal(a.hides().length, 0); assert.deepEqual(r.data.publicState.public.map((x) => x.path), paths); assert.match(r.remediation, /It is not known which of them this call made, so nothing was hidden/);
    }
  });
  test(`${op}: ours was saved too → only ours is hidden`, async () => {
    for (const answer of [null, { status: 503, stored: true }]) {
      const a = meanwhile(funnels({ fault: (q) => (isWrite(q) && answer ? answer : undefined) }), isWrite, act); const r = await send(a, c.args);
      assert.deepEqual(a.open(), [...OLD_PATHS, ...paths], text(r)); assert.match(r.data.publicState.note, /^Hidden/); assert.equal(a.hides().length, 1);
    }
  });
}
test('clone-step: ours was not saved, and a person made a step at an address like that of a copy → its name is not that of a copy, so it stays open', async () => {
  for (const name of ['Sales 2', 'Sales', 'Thanks (Clone)']) {
    const isWrite = (q) => q.path === MAKES['clone-step'].write; const a = meanwhile(funnels({ fault: (q) => (isWrite(q) ? { status: 503 } : undefined) }), isWrite, addsStep('/sales-page-2', name)); const r = await send(a, MAKES['clone-step'].args);
    assert.equal(r.ok, false, text(r)); assert.deepEqual(a.open(), [...OLD_PATHS, '/sales-page-2', '/sales-page-2-page'], name); assert.equal(a.hides().length, 0);
  }
});
test('add-variation: the copy was not made, and a person put a page on the same step → it stays open', async () => {
  const isWrite = (q) => q.path === '/funnels/funnel/clone-control-page/';
  const a = meanwhile(funnels({ fault: (q) => (isWrite(q) ? { lost: true } : undefined) }), isWrite, ({ funnel, lookups }) => { funnel.steps[0].pages.push('PO'); lookups.push(row('PO', '/theirs')); }); const r = await send(a, VARIATION);
  assert.equal(r.ok, false, text(r)); assert.deepEqual(a.open(), [...OLD_PATHS, '/theirs']); assert.equal(a.hides().length, 0);
});
test('HighLevel accepted the copy and gives it an address that no copy had until now: the id in its answer is proof, and without one it is told', async () => {
  const go = async (op, json) => { const isWrite = (q) => q.path === MAKES[op].write; const moves = ({ funnel, lookups }) => { for (const r of lookups.slice(3)) r.path = r.path.replace(/^.sales-page/, '/new-form'); const s = funnel.steps.find((x) => x.id === 'SC'); if (s) s.url = '/new-form'; };
    const a = meanwhile(funnels({ fault: (q) => (isWrite(q) && json ? { status: 201, stored: true, json } : undefined) }), isWrite, moves); return [a, await send(a, MAKES[op].args)]; };
  const [a, r] = await go('clone-step'); assert.equal(r.ok, true, text(r)); assert.deepEqual(a.open(), OLD_PATHS);
  for (const [op, json] of [['clone-step', { status: 'ok' }], ['import-page']]) { const [b, s] = await go(op, json); assert.equal(b.hides().length, 0); assert.equal(s.code, 'PUBLIC_STATE_CHANGED', text(s)); assert.match(s.detail, /^The page is made.*New and open: \/new-form/); assert.match(s.remediation, /^Do not create it again/); }
});
test('leavePublic, and only the read of the tool itself worked: what it showed is told', async () => {
  const a = funnels({ fault: (q) => (q.written && isRows(q) && q.n > 1 ? { status: 503 } : undefined) }); const r = await send(a, { ...MAKES['create-step'].args, leavePublic: true }); assert.equal(r.ok, true, text(r)); assert.match(r.data.publicState.note, /^Public: everybody can open \/x now/);
});
test('two copies of the same step at the same time cannot be told apart: none is hidden, and both are named', async () => {
  const isWrite = (q) => q.path === MAKES['clone-step'].write;
  const a = meanwhile(funnels({ fault: (q) => (isWrite(q) ? { status: 503, stored: true } : undefined) }), isWrite, addsStep('/sales-page-11111', 'Sales (Clone)')); const r = await send(a, MAKES['clone-step'].args);
  assert.equal(r.ok, false, text(r)); assert.equal(a.hides().length, 0); assert.deepEqual(r.data.publicState.public.map((x) => x.path).sort(), ['/sales-page-11111', '/sales-page-11111-page', '/sales-page-468236', '/sales-page-468236-page']); assert.match(r.remediation, /can be public/);
});
test('a new page costs the hiding write and two reads after it, and half a second', async () => {
  let slept = 0; const a = funnels(); a.deps.rereadOptions = { sleep: async (ms) => { slept += ms; } }; const r = await send(a, MAKES['create-step'].args); assert.equal(r.ok, true, text(r)); assert.deepEqual(a.open(), OLD_PATHS);
  const at = a.calls.findIndex((q) => q.path === MAKES['create-step'].write); assert.deepEqual(a.calls.slice(at + 1).map((q) => `${q.method} ${q.path.split('?')[0]}`), ['GET /funnels/funnel/fetch/F1', 'GET /funnels/lookup/list', 'PUT /funnels/lookup/multiple', 'GET /funnels/lookup/list', 'GET /funnels/lookup/list']); assert.equal(slept, 500);
  const reads = async (args, more) => { slept = 0; const b = funnels(more); b.deps.rereadOptions = a.deps.rereadOptions; const s = await send(b, args); assert.equal(s.ok, true, text(s)); return [b.calls.filter(isRows).length, slept]; };
  assert.deepEqual(await reads({ ...MAKES['create-step'].args, leavePublic: true }), [3, 500], 'before the write, the read of the tool, and one more that is equal, half a second later');
  assert.deepEqual(await reads(MAKES['clone-step'].args), [4, 500], 'this tool reads no address itself: before the write, one that finds them, and two after the hiding write');
});
test('add-variation stops half way: the address that HighLevel made for the copy is hidden', async () => {
  for (const [part, answer] of [['/funnels/funnel/step/', { status: 400 }], ['/funnels/funnel/step/', { lost: true }], ['/funnels/lookup/create', { status: 400 }], ['/funnels/lookup/create', { status: 503 }]]) {
    const a = funnels({ fault: (q) => (q.path.startsWith(part) && q.method !== 'GET' ? answer : undefined) }); const r = await send(a, VARIATION);
    assert.equal(r.ok, false); assert.deepEqual(a.open(), OLD_PATHS, `${part}: ${text(r)}`); assert.deepEqual(r.data.publicState.hidden.map((x) => x.path), ['/sales']); assert.equal(r.data.variationPageId, 'PV');
    assert.doesNotMatch(r.data.publicState.note, /publish-page/, 'a copy without its step or its path cannot be published yet');
  }
});
test('the hide does not work after another failure: PUBLIC_STATE_CHANGED first, the other failure beside it', async () => {
  const a = funnels({ fault: (q) => (q.path.startsWith('/funnels/lookup/create') ? { status: 400 } : q.path === '/funnels/lookup/multiple' ? { status: 200, json: {} } : undefined) }); const r = await send(a, VARIATION);
  assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.equal(r.data.alsoFailed.code, 'HTTP_400'); assert.match(r.detail, /\/sales/); assert.equal(a.hides().length, 1);
});
test('an open address of somebody else that came at the same time is told in words too', async () => {
  const a = funnels(); const inner = a.gw.call;
  a.gw.call = async (...q) => { if (q[1] === MAKES['create-step'].write) a.db.lookups.push({ _id: 'O1', typeId: 'PO', path: '/other', type: 'page', publishStatus: null, domain: 'www.example.com' }); return inner(...q); };
  const r = await send(a, MAKES['create-step'].args); assert.equal(r.ok, true, text(r)); assert.deepEqual(a.open(), [...OLD_PATHS, '/other']); assert.match(r.data.publicState.note, /\/other is new and open too, and this call did not make it as far as it knows/);
});
test('a funnel without a domain: nothing can be public, so a failure says nothing about it', async () => {
  const a = funnels({ domain: false, fault: (q) => (q.written && q.method === 'GET' ? { status: 502 } : undefined) }); const r = await send(a, MAKES['clone-step'].args); assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.equal('publicState' in r.data, false); assert.doesNotMatch(r.remediation, /can be public/);
});
test('leavePublic and a failure: the page was meant to be public, so nothing is hidden and nothing is added', async () => {
  const a = funnels({ fault: (q) => (q.written && q.method === 'GET' ? { status: 502 } : undefined) }); const r = await send(a, { ...MAKES['create-step'].args, leavePublic: true }); assert.equal(r.code, 'VERIFY_UNCLEAR'); assert.equal(a.hides().length, 0); assert.doesNotMatch(r.remediation, /can be public/);
});
