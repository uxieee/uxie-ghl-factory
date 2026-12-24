// edit_funnel publish-page opens an address. It does not publish content (bl-1250, bl-1099): seven live pages kept their old text on 2026-11-19, and the answer said ok.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
import { LOC, pageOf } from './helpers/page-fake.mjs';

setPublishMinAgeForTests(0);
const row = (n, pageType, more = {}) => ({ version_id: `old-${n}`, pageType, updated_at: { _seconds: n, _nanoseconds: 0 }, ...more });
const noVersions = ({ path }) => (path.includes('/get-versions') ? { ok: false, status: 502, json: {} } : undefined);
const NEVER = [row(5, 'draft')], LIVE = [row(9, 'draft'), row(5, 'live')];
const open = async (p, more = {}) => p.run('edit_funnel', { locationId: LOC, funnelId: 'F1', op: 'publish-page', pageId: 'P1', ...more });
const NEXT = /build_funnel_page \{"locationId":"L+","funnelId":"F1","pageId":"P1","stepId":"S1","stepName":"Terms","seo":\{\},"publish":true,"confirm":true\}/;

test('publish-page while a newer draft waits: preview and answer say that visitors get the old content, and name the next call', async () => {
  const versions = [row(1763600000, 'draft'), row(1763560000, 'draft'), row(1763500000, 'live'), row(1763400000, 'draft')];
  const p = pageOf({ versions }), look = await open(p); assert.equal(look.code, 'CONFIRM_REQUIRED'); const note = look.data.preview.notes.join(' ');
  assert.match(note, /^Visitors get the version of 2025-11-18, not the newer draft: 2 drafts were saved since\. This op opens the address and does not publish content\. To publish the draft: /); assert.match(note, NEXT);
  const done = await open(p, { confirm: true }); assert.equal(done.ok, true, JSON.stringify(done).slice(0, 400)); assert.equal(Object.keys(done.data)[0], 'attention'); assert.equal(done.data.attention, note); assert.equal(p.calls.filter((c) => c.method === 'PUT').length, 1);
  const one = await open(pageOf({ versions: versions.slice(1) })); assert.match(one.data.preview.notes[0], /1 draft was saved since\./);
});

test('publish-page: a page that shows its newest content gets no such line; one that was never published shows its draft; and nobody knows without the list', async () => {
  const say = async (more, args) => { const r = await open(pageOf(more), args); return r.data.preview?.notes ?? r.data.attention; };
  // The live version can stand anywhere in the list, and it can have a row as a draft too. The time decides.
  for (const versions of [[row(9, 'live'), row(5, 'draft')], [row(5, 'draft'), row(9, 'live')], [row(9, 'draft'), { ...row(9, 'live'), updated_at: { _seconds: 9 } }], [{ ...row(9, 'draft'), updated_at: { _seconds: 12 } }, row(9, 'live')]]) { assert.equal(await say({ versions }), undefined, JSON.stringify(versions)); assert.equal(await say({ versions }, { confirm: true }), undefined); }
  assert.match((await say({ versions: NEVER }))[0], /^This page was never published, so visitors get its newest draft\.$/); assert.match(await say({ versions: NEVER }, { confirm: true }), /^This page was never published, so visitors get its newest draft\.$/);
  for (const more of [{ versions: LIVE, fault: noVersions }, { versions: [{ ...row(9, 'draft'), updated_at: null }, row(5, 'live')] }]) assert.match((await say(more))[0], /^It is not known if visitors get the newest content: the versions of the page could not be (?:read|compared)\. Look: get_funnel \{.*"view":"versions","pageId":"P1"\}\.$/);
  assert.equal(await say({ versions: [] }).then((n) => /^It is not known/.test(n[0])), true, 'a page without any version was not saved yet, or the list is late');
  const off = await pageOf({ versions: LIVE }).run('edit_funnel', { locationId: LOC, funnelId: 'F1', op: 'unpublish-page', pageId: 'P1' }); assert.equal(off.data.preview.notes, undefined, 'to hide a page asks nothing about versions');
});

test('publish-page still warns when HighLevel stamps the live row later than the newer draft', async () => {
  // Live 2026-12-24, run 7t7b: after a publish and a newer draft, the live row was stamped later than that draft. The time then says that nothing is newer. The content decides.
  const livePage = { sections: [{ elements: [{ extra: { text: 'The second text' } }] }] }, draftPage = { sections: [{ elements: [{ extra: { text: 'The third text' } }] }] };
  const versions = [
    { version_id: 'draft-3', pageType: 'draft', updated_at: { _seconds: 20, _nanoseconds: 0 }, page_download_url: 'https://files.example/draft-3' },
    { version_id: 'live-2', pageType: 'live', updated_at: { _seconds: 25, _nanoseconds: 0 }, page_download_url: 'https://files.example/live-2' },
  ];
  const p = pageOf({ stored: draftPage, versions, files: { 'https://files.example/draft-3': draftPage, 'https://files.example/live-2': livePage } });
  const look = await open(p); assert.equal(look.code, 'CONFIRM_REQUIRED'); assert.match((look.data.preview.notes ?? []).join(' '), /not the newer draft/);
  const same = pageOf({ stored: livePage, versions, files: { 'https://files.example/draft-3': draftPage, 'https://files.example/live-2': livePage } });
  assert.equal((await open(same)).data.preview.notes, undefined, 'the same content as the live file gets no such line');
});

test('publish-page with no public path still says that a newer draft waits, and names the call that publishes it', async () => {
  const versions = [row(1763600000, 'draft'), row(1763500000, 'live')];
  const p = pageOf({ versions, fault: ({ path }) => (path.startsWith('/funnels/lookup/list') ? { ok: true, status: 200, json: { data: [] } } : undefined) });
  const look = await open(p); assert.equal(look.code, 'VALIDATION_FAILED'); assert.match(String(look.detail ?? ''), /no lookup rows|no public path/);
  assert.match(String(look.detail ?? ''), /not the newer draft/); assert.match(String(look.detail ?? ''), NEXT);
});
