// bl-1505: a page of own code gets HighLevel's distances. On a phone each row has 10 px side padding, the rows stay
// 1170 px wide unless fullWidthRows is set, and HighLevel applies antialiased font smoothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pageOf } from './helpers/page-fake.mjs';

const CODE = { columns: [{ widthPct: 100, elements: [{ meta: 'custom-code', extra: { customCode: { value: { rawCustomCode: '<div class="own">Offer</div>' } } } }] }] };
const TEXT = { columns: [{ widthPct: 100, elements: [{ meta: 'paragraph', html: '<p>Hello</p>' }] }] };

test('a page of own code warns that HighLevel adds 10 px on a phone, a 1170 px row, and font smoothing', async () => {
  const p = pageOf();
  const pre = await p.run('build_funnel_page', { locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [CODE] });
  assert.equal(pre.code, 'CONFIRM_REQUIRED', JSON.stringify(pre).slice(0, 400));
  const note = JSON.stringify(pre.data.preview.ownCode ?? pre.data.preview);
  assert.match(note, /10 px/);
  assert.match(note, /1170/);
  assert.match(note, /fullWidthRows/);
  assert.match(note, /font smoothing|antialias/i);
  assert.equal(p.saves().length, 0);
});

test('fullWidthRows on that section drops the 1170 px warning and keeps the phone padding and the font smoothing', async () => {
  const p = pageOf();
  const pre = await p.run('build_funnel_page', { locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [{ ...CODE, fullWidthRows: true }] });
  assert.equal(pre.code, 'CONFIRM_REQUIRED', JSON.stringify(pre).slice(0, 400));
  const note = JSON.stringify(pre.data.preview.ownCode ?? {});
  assert.match(note, /10 px/);
  assert.doesNotMatch(note, /1170/);
  assert.match(note, /font smoothing|antialias/i);
});

test('a page without own code has no such warning', async () => {
  const p = pageOf();
  const pre = await p.run('build_funnel_page', { locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [TEXT] });
  assert.equal(pre.code, 'CONFIRM_REQUIRED', JSON.stringify(pre).slice(0, 400));
  assert.equal(pre.data.preview.ownCode, undefined);
});

test('own code that lives only in a borrowed global section still warns on a build', async () => {
  const src = pageOf();
  await src.run('build_funnel_page', { locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [CODE], confirm: true });
  const page = structuredClone(src.db.page); page.pageId = 'P2'; page.sections[0].isGlobal = true;
  const p = pageOf({ others: { P2: page } });
  const pre = await p.run('build_funnel_page', { locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [{ globalSection: { id: page.sections[0].id, fromPageId: 'P2' } }] });
  assert.equal(pre.code, 'CONFIRM_REQUIRED', JSON.stringify(pre).slice(0, 400));
  const note = JSON.stringify(pre.data.preview.ownCode ?? {});
  assert.match(note, /10 px/);
  assert.match(note, /1170/);
  assert.equal(p.saves().length, 0);
});

test('own code that lives only in a popup warns of the phone padding and the font smoothing, and does not speak of 1170 px rows', async () => {
  const p = pageOf();
  const pre = await p.run('build_funnel_page', {
    locationId: 'L'.repeat(20), funnelId: 'F1', pageId: 'P1', stepId: 'S1',
    sections: [TEXT],
    popups: [{ name: 'Offer', columns: CODE.columns }],
  });
  assert.equal(pre.code, 'CONFIRM_REQUIRED', JSON.stringify(pre).slice(0, 400));
  const note = JSON.stringify(pre.data.preview.ownCode ?? {});
  assert.match(note, /10 px/);
  assert.match(note, /font smoothing|antialias/i);
  assert.doesNotMatch(note, /1170/);
  assert.doesNotMatch(note, /fullWidthRows/);
  assert.equal(p.saves().length, 0);
});
