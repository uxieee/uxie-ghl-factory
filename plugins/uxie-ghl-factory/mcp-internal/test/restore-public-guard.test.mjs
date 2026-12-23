// restore_workflow_version (bl-1582): every way out goes through the public check (core/public-guard.mjs), and the work of a person that came
// between the preview and the restore, or while the restore runs, is not lost: a draft save leaves no version in the history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { ME, OTHER, meanwhile, publishes, workflows } from './helpers/public-fakes.mjs';

const tool = TOOLS.find((t) => t.name === 'restore_workflow_version');
const text = (r) => JSON.stringify(r).slice(0, 900);
const OLD = { _id: 'WID-3', version: 3, status: 'published', name: 'W', workflowData: { templates: [{ id: 's0', type: 'add_contact_tag', name: 'Old', attributes: { tags: ['old'] } }] }, triggersData: [{ id: 'T3', type: 'contact_tag', name: 'Then', conditions: [], actions: [] }], meta: {} };
const NOW = [{ id: 'ta', type: 'contact_tag', name: 'A', conditions: [], active: false }, { id: 'tb', type: 'contact_tag', name: 'B', conditions: [], active: false }];
const account = (more) => workflows({ version3: OLD, triggers: NOW, ...more });
const ask = (a, args = {}) => tool.handler({ locationId: 'LOC', workflowId: 'WID', workflowName: 'W', version: 3, ...args }, a.deps);
const restore = (a, args) => ask(a, { confirm: true, ...args });
const copy = (a) => restore(a, { asNewWorkflowName: 'W copy' });

const isDelete = (q) => q.method === 'DELETE', isCreate = (q) => q.method === 'POST' && q.path === '/workflow/LOC/trigger', isBlank = (q) => q.method === 'POST' && q.path === '/workflow/LOC', isSave = (q) => q.method === 'PUT' && /^\/workflow\/LOC\/(WID|NEW)$/.test(q.path);
const isDoc = (q) => q.method === 'GET' && /^\/workflow\/LOC\/(WID|NEW)\?/.test(q.path), isList = (q) => q.method === 'GET' && q.path.startsWith('/workflow/LOC/trigger?');
const writes = (a) => a.calls.filter((q) => q.method !== 'GET').map((q) => `${q.method} ${q.path.split('?')[0]}`);
const target = (a) => a.db.made ?? a.db.doc;
/** HighLevel turns the workflow on inside a write of ours: the login and the version are the ones of that write. */
const turnsOn = (a, when) => meanwhile(a, when, ({ doc, made }) => { (made ?? doc).status = 'published'; });

const EXITS = [
  ['the second trigger cannot be deleted', restore, isDelete, (q) => (isDelete(q) && q.path.includes('/tb') ? { status: 400 } : undefined)],
  ['an old trigger is refused', restore, isDelete, (q) => (isCreate(q) ? { status: 400 } : undefined)],
  ['an old trigger gets a 503', restore, isDelete, (q) => (isCreate(q) ? { status: 503 } : undefined)],
  ['the workflow cannot be read again before the save', restore, isCreate, (q) => (isDoc(q) && q.written === 3 && q.n === 2 ? { status: 503 } : undefined)],
  ['the save is refused', restore, isCreate, (q) => (isSave(q) ? { status: 422 } : undefined)],
  ['the save gets a 503 and is not stored', restore, isCreate, (q) => (isSave(q) ? { status: 503 } : undefined)],
  ['the save gets no answer and is stored', restore, isSave, (q) => (isSave(q) ? { lost: true, stored: true } : undefined)],
  ['the read after the save fails', restore, isSave, (q) => (isDoc(q) && q.written === 4 && q.n === 3 ? { status: 503 } : undefined)],
  ['all goes well', restore, isSave, () => undefined],
  ['a new workflow: an old trigger is refused', copy, isBlank, (q) => (isCreate(q) ? { status: 400 } : undefined)],
  ['a new workflow: the save is refused', copy, isCreate, (q) => (isSave(q) ? { status: 422 } : undefined)],
  ['a new workflow: the read after the save fails', copy, isSave, (q) => (isDoc(q) && q.path.includes('/NEW?') && q.written === 4 && q.n === 2 ? { status: 503 } : undefined)],
  ['a new workflow: all goes well', copy, isSave, () => undefined],
];
for (const [name, act, when, fault] of EXITS) {
  test(`${name}: the draft that HighLevel turned on is a draft again, and the answer says it`, async () => {
    const quiet = account({ fault }); const plain = await act(quiet); assert.equal(quiet.statusWrites().length, 0, text(plain)); assert.equal('publicState' in (plain.data ?? {}), false, text(plain));
    const a = turnsOn(account({ fault }), when); const r = await act(a);
    assert.equal(target(a).status, 'draft', text(r)); assert.equal(a.statusWrites().length, 1); assert.deepEqual(a.statusWrites()[0].body.workflowIds, [target(a)._id]); assert.equal(r.data.publicState.restored, true); assert.deepEqual([r.ok, r.code], [plain.ok, plain.code]);
    if (r.data.to) assert.equal(r.data.to.status, 'draft');
  });
  test(`${name}, and it cannot be set back: PUBLIC_STATE_CHANGED comes first`, async () => {
    const plain = await act(account({ fault })); const a = turnsOn(account({ fault, stuck: true }), when); const r = await act(a);
    assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.remediation, new RegExp(`unpublish_workflows \\{"locationId":"LOC","workflowIds":\\["${target(a)._id}"\\]`)); assert.equal(r.data.alsoFailed?.code, plain.ok ? undefined : plain.code);
  });
}
test('the delete of a trigger gets no answer: the restore goes on, its save makes a draft of the workflow again, and the answer is not "saved"', async () => {
  const a = turnsOn(account({ fault: (q) => (isDelete(q) && q.path.includes('/tb') ? { lost: true } : undefined) }), isDelete); const r = await restore(a); assert.equal(r.code, 'VERIFY_UNCLEAR', text(r)); assert.equal(a.doc().status, 'draft'); assert.equal(a.statusWrites().length, 0); assert.equal('publicState' in r.data, false);
});
test('the save is lost and not stored: the answer says that the triggers are replaced already, and what to do', async () => {
  const r = await restore(account({ fault: (q) => (isSave(q) ? { status: 503 } : undefined) })); assert.equal(r.code, 'VERIFY_FAILED', text(r)); assert.match(r.remediation, /The steps are as before, but triggers are replaced already.*preview and restore again/);
});
test('a new workflow that is on and was never read before: its first version is not known, so it is told and not touched', async () => {
  const a = turnsOn(account({ fault: (q) => (isDoc(q) && q.path.includes('/NEW?') && q.n < 2 ? { status: 503 } : undefined) }), isBlank); const r = await copy(a); assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.detail, /its version is not known/); assert.match(r.remediation, /"workflowIds":\["NEW"\]/); assert.equal(a.statusWrites().length, 0);
});
test('no read works after the save: the answer says that the status is not known, and names the call', async () => {
  for (const act of [restore, copy]) { const a = account({ turns: 'published', fault: (q) => (q.method === 'GET' && a.calls.some(isSave) ? { status: 503 } : undefined) }); const r = await act(a);
    assert.equal(r.ok, false, text(r)); assert.equal(r.data.publicState.answer, 'unclear'); assert.match(r.remediation, new RegExp(`not known if the workflow is still a draft.*unpublish_workflows \\{"locationId":"LOC","workflowIds":\\["${target(a)._id}"\\]`, 's')); }
});
test('the save carries our own login, and not the one of the person who saved the workflow last', async () => {
  const a = account(); await restore(a); const { body } = a.calls.find(isSave); assert.equal(body.updatedBy, ME); assert.equal(body.meta.versionRestore.restoredBy, ME); assert.ok(a.calls.filter(isDelete).every((q) => q.path.endsWith(`userId=${ME}`)));
});

// ── a person between the preview and the restore ──
const edits = (by) => ({ doc }) => { doc.workflowData.templates[0].attributes.tags = ['theirs']; Object.assign(doc, { updatedBy: by, version: doc.version + 1 }); };
const PERSON = {
  'changed a step': edits(OTHER), 'changed a step with our login': edits(ME), 'changed a setting': ({ doc }) => { doc.allowMultiple = true; doc.version += 1; },
  'published it and turned it off again': ({ doc }) => { doc.version += 2; }, 'switched a trigger on': ({ triggers }) => { triggers[0].active = true; }, 'made a trigger': ({ triggers }) => { triggers.push({ id: 'tc', type: 'contact_tag', name: 'C', conditions: [] }); },
};
for (const [what, act] of Object.entries(PERSON)) {
  test(`between the preview and the restore a person ${what}: nothing is written, and the answer says why`, async () => {
    for (const withToken of [true, false]) {
      const a = account(); const p = await ask(a); assert.equal(p.code, 'CONFIRM_REQUIRED', text(p)); act(a.db);
      const r = await restore(a, withToken ? { previewToken: p.data.preview.previewToken } : {});
      assert.equal(r.code, 'PREVIEW_STALE', text(r)); assert.deepEqual(writes(a), []); assert.match(r.detail, /changed after the preview/); assert.match(r.remediation, /preview again/i);
      const again = await ask(a); const done = await restore(a, { previewToken: again.data.preview.previewToken }); assert.equal(done.ok, true, `after a new preview it goes on: ${text(done)}`);
    }
  });
}
test('the token of the preview counts in another server too, where nothing is remembered', async () => {
  const a = account(); const p = await ask(a); a.deps.state = { ...a.deps.state }; edits(OTHER)(a.db); const r = await restore(a, { previewToken: p.data.preview.previewToken }); assert.equal(r.code, 'PREVIEW_STALE', text(r)); assert.deepEqual(writes(a), []);
});
test('a person published it after the preview: refused, as the builder does it, and nothing is written', async () => {
  const a = account(); await ask(a); publishes(OTHER)(a.db); const r = await restore(a); assert.match(r.detail, /PUBLISHED/); assert.deepEqual(writes(a), []); assert.equal(a.doc().status, 'published');
});
test('nothing changed after the preview: the token fits, and a preview of another version counts as well', async () => {
  const a = account(); const p = await ask(a); assert.equal(Object.keys(p.data.preview.previewToken).sort().join(), 'fingerprint,version'); const r = await restore(a, { previewToken: p.data.preview.previewToken }); assert.equal(r.ok, true, text(r)); assert.equal((await restore(account())).ok, true, 'without a preview there is nothing to compare');
});

// ── a person while the restore runs ──
test('a person saves the workflow while the restore still reads: nothing is written', async () => {
  const a = meanwhile(account(), isList, edits(OTHER)); const r = await restore(a); assert.equal(r.code, 'PREVIEW_STALE', text(r)); assert.deepEqual(writes(a), []); assert.deepEqual(a.doc().workflowData.templates[0].attributes.tags, ['theirs']);
});
test('a person saves the workflow while its triggers are replaced: the steps of the person stay, and the answer says what is done and holds the old triggers', async () => {
  const a = meanwhile(account(), isDelete, edits(OTHER)); const r = await restore(a); assert.equal(r.code, 'VERSION_CONFLICT', text(r)); assert.equal(a.calls.some(isSave), false); assert.deepEqual(a.doc().workflowData.templates[0].attributes.tags, ['theirs']);
  assert.match(r.detail, /version 7 to 8.*steps are not touched.*2 trigger\(s\) deleted.*1 made/s); assert.deepEqual(r.data.triggersBefore.map((t) => t.id), ['ta', 'tb']); assert.equal(r.data.partialProgress.documentSaved, false); assert.equal('publicState' in r.data, false);
});
test('a person publishes the workflow while its triggers are replaced, or after the save: it stays published, and that is told first', async () => {
  for (const [when, by, saved] of [[isDelete, OTHER, false], [isDelete, ME, false], [isSave, OTHER, true], [isSave, ME, true]]) {
    const a = meanwhile(account(), when, publishes(by)); const r = await restore(a); assert.equal(a.doc().status, 'published', text(r)); assert.equal(a.statusWrites().length, 0); assert.equal(a.calls.some(isSave), saved);
    assert.equal(r.code, 'PUBLIC_STATE_CHANGED', text(r)); assert.match(r.detail, /not certain that this call did it/); assert.match(r.remediation, /^Ask the user first/); assert.equal(r.data.alsoFailed?.code, saved ? undefined : 'VERSION_CONFLICT');
  }
});
