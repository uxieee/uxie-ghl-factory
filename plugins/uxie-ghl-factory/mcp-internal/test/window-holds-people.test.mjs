// bl-1553: a send window that is added to a live workflow also holds the next message of people who are already inside (own TEST
// contacts, 2026-12-22). bl-1260: it holds messages only. The preview named neither. A new step behind a wait had its count already.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const edit = TOOLS.find((t) => t.name === 'edit_workflow');
const ok = (json) => ({ status: 200, ok: true, json: structuredClone(json) });
const step = (id, next, parentKey, order) => ({ id, type: 'add_contact_tag', name: `Step ${id}`, next, parentKey, order, attributes: { type: 'add_contact_tag', tags: ['a'] } });
const OPEN = { condition: 'when', start: '08:00', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] };
const world = ({ status = 'published', window = null, timezone = 'account', counts = [{ currentStepId: 's1', total: 12 }, { currentStepId: 's2', total: 2 }], countStatus = 200 } = {}) => {
  let wf = { _id: 'WID', id: 'WID', name: 'Flow', status, version: 3, window, timezone, workflowData: { templates: [step('s1', 's2', null, 0), step('s2', null, 's1', 1)] } };
  const calls = [];
  const gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
    calls.push(`${method} ${path}`);
    if (path.includes('count-per-step')) return countStatus === 200 ? ok(counts) : { status: countStatus, ok: false, json: {} };
    if (method === 'PUT') { wf = { ...wf, ...structuredClone(body), version: wf.version + 1 }; return ok(wf); }
    if (path.startsWith('/workflow/LOC/WID')) return ok(wf);
    if (path.includes('/trigger')) return ok({ triggers: [] });
    if (path.endsWith('/validate-assets')) return ok({ errors: [], warnings: [] });
    return ok({});
  } };
  return { calls, deps: { state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw, sleep: async () => {} } };
};
const run = async (w, settings, more = {}) => edit.handler({ locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'updateSettings', settings }], ...more }, w.deps);
const lines = (r) => (r.data?.warnings ?? []).filter((x) => /WINDOW_HOLDS/.test(x));
const counted = (w) => w.calls.filter((c) => c.includes('count-per-step')).length;

test('the preview of a new window says how many people are inside and that their next message waits too', async () => {
  const w = world(); const r = await run(w, { window: { start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] } });
  assert.equal(r.code, 'CONFIRM_REQUIRED'); assert.equal(lines(r).length, 1, JSON.stringify(r.data?.warnings));
  assert.match(lines(r)[0], /14 people are in this workflow now/); assert.match(lines(r)[0], /09:00 to 17:00/); assert.match(lines(r)[0], /Mon, Tue, Wed, Thu, Fri/);
  assert.match(lines(r)[0], /time zone of the account/); assert.match(lines(r)[0], /tags/);
  assert.equal(r.data.preview.peopleInside, 14); assert.equal(counted(w), 1);
});

test('one person, all days, the time zone of each contact: the words fit', async () => {
  const r = await run(world({ counts: [{ currentStepId: 's1', total: 1 }] }), { window: { start: '08:00', end: '20:00', days: [0, 1, 2, 3, 4, 5, 6] }, timezone: 'contact' });
  assert.match(lines(r)[0], /1 person is in this workflow now/); assert.match(lines(r)[0], /every day/); assert.match(lines(r)[0], /own time zone of each contact/);
});

test('a count that nobody can read is told as that, not as nobody', async () => {
  for (const w of [world({ countStatus: 503 }), world({ counts: null })]) {
    const r = await run(w, { window: OPEN }); assert.equal(lines(r).length, 1); assert.match(lines(r)[0], /not known how many people/); assert.equal(r.data.preview.peopleInside, null);
  }
});

test('nobody inside: the preview has the 0 and no warning', async () => {
  const r = await run(world({ counts: [] }), { window: OPEN });
  assert.deepEqual(lines(r), []); assert.equal(r.data.preview.peopleInside, 0);
});

test('other hours, and another time zone under a window, count as a new window', async () => {
  assert.equal(lines(await run(world({ window: OPEN }), { window: { start: '10:00', end: '12:00' } })).length, 1);
  assert.equal(lines(await run(world({ window: OPEN }), { timezone: 'contact' })).length, 1);
});

test('controls: no read and no word for a draft, the same window, a window that goes, and another setting', async () => {
  for (const [w, settings] of [[world({ status: 'draft' }), { window: OPEN }], [world({ window: OPEN }), { window: OPEN }], [world({ window: OPEN }), { window: null }],
    [world({ window: { days: [6, 5, 4, 3, 2, 1, 0], end: '20:00', start: '08:00', condition: 'when' } }), { window: OPEN }],
    [world(), { timezone: 'contact' }], [world({ window: OPEN }), { stopOnResponse: true }]]) {
    const r = await run(w, settings);
    assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 400)); assert.deepEqual(lines(r), []); assert.equal(counted(w), 0); assert.equal('peopleInside' in r.data.preview, false);
  }
});

test('a window together with a changed step reads the count once, and the answer after the save holds the line too', async () => {
  const w = world();
  const args = { locationId: 'LOC', workflowId: 'WID', ops: [{ op: 'updateSettings', settings: { window: OPEN } }, { op: 'modifyStep', stepId: 's1', attrPatch: { tags: ['b'] } }] };
  const r = await edit.handler(args, w.deps);
  assert.equal(counted(w), 1); assert.equal(lines(r).length, 1); assert.ok(r.data.warnings.some((x) => /EDIT_TOUCHES_PARKED_CONTACTS: 12/.test(x)));
  const saved = await run(world(), { window: OPEN }, { confirm: true });
  assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 500)); assert.equal(lines(saved).length, 1);
});
