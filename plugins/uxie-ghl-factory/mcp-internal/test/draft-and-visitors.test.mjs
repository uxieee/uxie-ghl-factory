// What visitors see of a draft (bl-875).
// Measured: a page without a live version serves its newest draft (2026-09-10, 2026-11-07); with one it serves that version, whatever was saved since.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
import { para, pageOf, savedPage } from './helpers/page-fake.mjs';

setPublishMinAgeForTests(0);
const row = (n, pageType, more = {}) => ({ version_id: `old-${n}`, pageType, updated_at: { _seconds: n, _nanoseconds: 0 }, ...more });
const page = async (more = {}) => pageOf({ stored: (await savedPage([para('one')])).db.page, ...more });
const change = { op: 'replace-text', oldText: 'one', newText: 'two' };
const hidden = ({ path }) => (path.startsWith('/funnels/lookup/list') ? { ok: true, status: 200, json: { data: [{ _id: 'L1', typeId: 'P1', type: 'not_found_page', path: '/terms', publishStatus: 'unpublished' }] } } : undefined);
const noVersions = ({ path }) => (path.includes('/get-versions') ? { ok: false, status: 502, json: {} } : undefined);
const NEVER = [row(5, 'draft')], LIVE = [row(9, 'draft'), row(5, 'live')];

test('the preview of an edit says whether visitors see the draft', async () => {
  const say = async (more) => { const r = await (await page(more)).edit(change, { confirm: false }); assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 300)); return r.data.preview.note; };
  const never = await say({ versions: NEVER }); assert.match(never, /^Writes a DRAFT.*This page was never published, so visitors see this draft at once, if its address is open\. To work unseen, hide the page first: edit_funnel op unpublish-page\./); assert.doesNotMatch(never, /A published page/);
  const live = await say({ versions: LIVE }); assert.match(live, /This page is published: visitors see neither content nor SEO changes until it is published again \(publish:true\)\./); assert.doesNotMatch(live, /never published/);
  for (const more of [{ versions: [] }, { versions: LIVE, fault: noVersions }]) assert.match(await say(more), /A published page shows neither content nor SEO changes until it is published again \(publish:true\)\. A page that was never published shows each draft to visitors at once\./);
  const pub = await (await page({ versions: NEVER })).edit(change, { confirm: false, publish: true }); assert.match(pub.data.preview.note, /AND PUBLISHES it/); assert.doesNotMatch(pub.data.preview.note, /never published/);
});

test('the preview of a full build says it too, without a read', async () => {
  const p = pageOf(), r = await p.build({ sections: [para('new')], confirm: false }); assert.match(r.data.preview.note, /This writes a DRAFT\. It does not publish, and it does not map a public path\. A page that was never published shows each draft to visitors at once, if its address is open\./);
});

test('the answer: visitors see the draft now, first; not when nobody can open the page, and not when a published version stands before it', async () => {
  for (const way of [(p) => p.edit(change), (p) => p.build({ sections: [para('new')] })]) {
    const open = await way(await page({ versions: NEVER })); assert.equal(open.ok, true, JSON.stringify(open).slice(0, 400)); assert.equal(Object.keys(open.data)[0], 'attention'); assert.match(open.data.attention, /^Visitors see this draft now: the page was never published, and its address is open\. To hide it: edit_funnel \{.*"op":"unpublish-page","pageId":"P1".*\}\. To publish it on purpose: publish:true\.$/); assert.equal(open.data.publishState.pinned, false);
    const shut = await way(await page({ versions: NEVER, fault: hidden })); assert.equal('attention' in shut.data, false); assert.match(shut.data.publicState.note, /^Hidden/); assert.match(shut.data.publishState.servingNote, /Nobody can open the page yet/);
    const live = await way(await page({ versions: LIVE })); assert.equal('attention' in live.data, false); assert.equal(live.data.publishState.pinned, true); assert.match(live.data.publishState.servingNote, /NOT the draft this call just wrote/);
    const unread = await way(await page({ versions: NEVER, fault: noVersions })); assert.equal(unread.ok, true); assert.match(unread.data.attention, /^It is not known if visitors see this draft: the versions of the page could not be read\. Look: get_funnel \{.*"view":"versions","pageId":"P1"\}\.$/); assert.equal(unread.data.publishState.pinned, null); assert.doesNotMatch(JSON.stringify(unread.data), /never been published/);
    const both = await way(await page({ versions: NEVER, fault: (c) => noVersions(c) ?? hidden(c) })); assert.equal('attention' in both.data, false, 'nobody can open it, so nobody sees the draft');
  }
  const pub = await (await page({ versions: NEVER })).edit(change, { publish: true }); assert.equal('attention' in pub.data, false); assert.equal('publishState' in pub.data, false, 'as before');
});
