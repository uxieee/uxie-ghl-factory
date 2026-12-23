// The first save of a new step (bl-1239, bl-1094). A step that nobody has saved answers 200 without sections (seen live 2026-11-06). In two
// recorded client runs (December 2026) the call was {sections, seo, stepName}: `seo` alone chose the edit mode, which looked for a page to
// edit, found none, and refused. The same call without `seo` was saved. So nobody could give a new page its noindex with its content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOC, para, pageOf, savedPage } from './helpers/page-fake.mjs';

const noindex = { title: 'Booking terms', customMeta: [{ name: 'robots', content: 'noindex' }] };
const recordPosts = (p) => p.calls.filter((c) => c.method === 'POST' && c.path.startsWith('/funnels/funnel/funnel-page/'));

test('bl-1239, bl-1094: {sections, seo, stepName} on a new step → saved in one call; noindex stands in the page record and in the version', async () => {
  for (const more of [{ stepName: 'Terms' }, {}]) {
    const p = pageOf({ meta: { title: 'Old', description: 'Kept' } }); const r = await p.build({ sections: [para('Hello')], seo: noindex, ...more }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
    assert.ok(p.find('Hello')); assert.deepEqual(p.db.record.meta.customMeta, noindex.customMeta); assert.equal(p.db.record.meta.description, 'Kept'); assert.equal(p.db.record.url, '/terms');
    const [{ body }] = p.saves(); assert.deepEqual(body.meta.customMeta, noindex.customMeta); assert.equal(body.meta.title, 'Booking terms'); assert.equal(p.saves().length, 1); assert.equal(recordPosts(p).length, 1);
    assert.ok(p.calls.indexOf(recordPosts(p)[0]) < p.calls.indexOf(p.saves()[0]), 'the record first, as the builder does'); assert.equal(r.data.readBack.seo.applied, true);
  }
});

test('without seo nothing more is sent, and the preview names the SEO values', async () => {
  const p = pageOf(); assert.equal((await p.build({ sections: [para('Hello')] })).ok, true); assert.equal(recordPosts(p).length, 0);
  const preview = await pageOf().build({ sections: [para('Hello')], seo: noindex, confirm: false }); assert.equal(preview.code, 'CONFIRM_REQUIRED'); assert.deepEqual(preview.data.preview.seo, noindex);
});

test('edits, or seo alone, on a step that nobody has saved: refused, and the way is named', async () => {
  for (const args of [{ edits: [{ op: 'page', customCss: '.a{color:red}' }] }, { edits: [{ op: 'append-section', section: para('x') }] }, { seo: noindex }]) {
    const p = pageOf(); const r = await p.build({ stepName: 'Terms', ...args }); assert.equal(r.ok, false); assert.match(r.detail, /empty.*no sections/); assert.match(r.remediation, /`sections`.*`seo`.*same call/); assert.equal(p.saves().length + recordPosts(p).length, 0);
  }
});

test('popups or typography beside seo, without sections, are still refused; so are edits beside sections', async () => {
  const p = await savedPage([para('x')]); const r = await p.build({ stepName: 'Terms', seo: noindex, typography: { headlineFont: 'Lora' } }); assert.equal(r.ok, false); assert.match(r.detail, /typography is not used with `seo`/);
  const both = await p.edit({ op: 'page', customCss: '.a{color:red}' }, { sections: [para('x')], seo: noindex }); assert.equal(both.ok, false); assert.match(both.detail, /sections is not used with `edits`/); assert.equal(p.saves().length, 0);
});

test('the SEO write is refused, or the page is another one → no draft is sent', async () => {
  const is = (c) => c.method === 'POST' && c.path.startsWith('/funnels/funnel/funnel-page/');
  const no = pageOf({ fault: (c) => (is(c) ? { ok: false, status: 422, json: { message: 'no' } } : null) }); const r = await no.build({ sections: [para('x')], seo: noindex }); assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.equal(no.saves().length, 0);
  const other = pageOf(); other.db.record.funnelId = 'F2'; const o = await other.build({ sections: [para('x')], seo: noindex }); assert.equal(o.ok, false); assert.match(o.detail, /belongs to funnel/); assert.equal(other.saves().length + recordPosts(other).length, 0);
  const unread = pageOf({ fault: (c) => (c.method === 'GET' && c.path.startsWith('/funnels/page/') ? { ok: false, status: 503, json: {} } : null) }); const u = await unread.build({ sections: [para('x')], seo: noindex }); assert.equal(u.ok, false); assert.match(u.detail, /page record.*could not be read/); assert.equal(unread.saves().length, 0);
});

test('503 to the SEO write: a read decides. Saved → goes on; never shown → not ok, not published', async () => {
  const is = (c) => c.method === 'POST' && c.path.startsWith('/funnels/funnel/funnel-page/');
  const saved = pageOf({ fault: (c) => { if (!is(c)) return null; c.db.record.meta = c.body.meta; return { ok: false, status: 503, json: {} }; } }); const r = await saved.build({ sections: [para('x')], seo: noindex }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.equal(recordPosts(saved).length, 1); assert.equal(r.data.writeAnswer, 503);
  const lost = pageOf({ fault: (c) => (is(c) ? { ok: false, status: 503, json: {} } : null) }); const l = await lost.build({ sections: [para('x')], seo: noindex }); assert.equal(l.code, 'VERIFY_FAILED'); assert.equal(lost.saves().length, 0);
  const ghost = pageOf({ fault: (c) => (is(c) ? { ok: true, status: 201, json: {} } : null) }); const g = await ghost.build({ sections: [para('x')], seo: noindex, publish: true }); assert.equal(g.ok, false); assert.match(g.detail, /SEO/); assert.match(g.detail, /draft is saved.*NOT published/i); assert.equal(ghost.calls.some((c) => c.path.endsWith('publish-version')), false);
  const moved = pageOf({ fault: (c) => { if (is(c)) { c.db.record.meta = c.body.meta; c.db.record.url = '/moved'; return { ok: true, status: 201, json: {} }; } return null; } }); const m = await moved.build({ sections: [para('x')], seo: noindex }); assert.equal(m.ok, false); assert.match(m.detail, /url did not read back/);
});

// ── a global section in a composed page (bl-1094) ──
const withHeader = async () => { const q = await savedPage([para('Menu'), para('Own text')]); const [header] = q.db.page.sections; header.isGlobal = true; header.id = 'section-global'; header.pageId = 'P2'; return { page: q.db.page, header }; };
const ref = (more) => ({ globalSection: { id: 'section-global', fromPageId: 'P2', ...more } });

test('sections: [{globalSection: {id, fromPageId}}, …] puts the header of another page of the funnel on this one, as it is there', async () => {
  const { page, header } = await withHeader(); const p = pageOf({ others: { P2: page } }); const r = await p.build({ sections: [ref(), para('Hello')], seo: noindex }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700));
  const [first, second] = p.db.page.sections; assert.equal(first.id, 'section-global'); assert.equal(first.isGlobal, true); assert.equal(first.pageId, 'P1'); assert.equal(first.general.sectionStyles, header.general.sectionStyles); assert.deepEqual(first.elements.map((e) => [e.id, e.extra]), header.elements.map((e) => [e.id, e.extra])); assert.equal(second.isGlobal, false); assert.deepEqual([first.sequence, second.sequence], [0, 1]);
  assert.equal(p.calls.filter((c) => c.path.includes('pageId=P2')).length, 1); assert.deepEqual(r.data.globalSections, ['section-global']);
  page.sections[1].isGlobal = true; const two = pageOf({ others: { P2: page } }); assert.equal((await two.build({ sections: [ref(), ref({ id: page.sections[1].id })] })).ok, true); assert.equal(two.calls.filter((c) => c.path.includes('pageId=P2')).length, 1);
  const preview = await pageOf({ others: { P2: page } }).build({ sections: [ref(), para('Hello')], confirm: false }); assert.equal(preview.code, 'CONFIRM_REQUIRED');
});

test('the same in an edit: append-section with a global section, at its place', async () => {
  const { page } = await withHeader(); const p = await savedPage([para('One'), para('Two')], { others: { P2: page } });
  const r = await p.edit({ op: 'append-section', section: ref(), index: 0 }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(p.db.page.sections[0].id, 'section-global'); assert.equal(p.db.page.sections.length, 3);
  const twice = await p.edit({ op: 'append-section', section: ref() }); assert.equal(twice.ok, false); assert.match(JSON.stringify(twice), /stands on this page already/); assert.equal(p.saves().length, 1);
});

test('a global section that is not there, not global, of another funnel or given twice: refused before any write', async () => {
  const { page } = await withHeader(); const own = page.sections[1].id;
  for (const [sections, text] of [[[ref({ id: 'section-none' })], /section-none.*not on page P2.*section-global/], [[ref({ id: own })], /not a global section/], [[ref({ fromPageId: 'P9' })], /not a page of this funnel/], [[ref(), ref()], /twice/], [[{ ...ref(), background: '#fff' }], /globalSection.*alone/], [[{ globalSection: { id: 'section-global' } }], /fromPageId/], [[ref({ fromPageId: 'P1' })], /this page itself/]]) {
    const p = pageOf({ others: { P2: page, P9: page } }); const r = await p.build({ sections }); assert.equal(r.ok, false, JSON.stringify(sections)); assert.match(JSON.stringify(r), text); assert.equal(p.saves().length, 0);
  }
  const down = pageOf({ others: { P2: page }, fault: (c) => (c.path.includes('pageId=P2') ? { ok: false, status: 503, json: {} } : null) }); const d = await down.build({ sections: [ref()] }); assert.equal(d.ok, false); assert.match(d.detail, /page P2 could not be read \(HTTP 503\)/); assert.equal(down.saves().length, 0);
  const noFunnel = pageOf({ others: { P2: page }, fault: (c) => (c.path.startsWith('/funnels/funnel/fetch/') ? { ok: false, status: 503, json: {} } : null) }); assert.match((await noFunnel.build({ sections: [ref()] })).detail, /funnel could not be read \(HTTP 503\)/);
});

// None of the 74 global sections in our captures (2026-09-09) would pass the checks for a page that this tool composes: the builder leaves
// out properties that we always write, and a button can name the popup "". They also use colours that only their own page declares.
const builderHeader = async () => {
  const { page, header } = await withHeader(); const [text] = header.elements.filter((e) => e.type === 'element');
  header.elements.push({ id: 'button-old', type: 'element', meta: 'button', tagName: 'c-button', child: [], styles: {}, extra: { nodeId: 'cbutton-old', action: { value: 'openPopup' }, popupId: { value: '' } } }, { id: 'video-old', type: 'element', meta: 'video', child: [], extra: { nodeId: 'cvideo-old' } }, { id: 'new-kind', type: 'element', meta: 'kind-of-2027', child: [], extra: { nodeId: 'cnew-kind' } });
  header.general.sectionStyles += `.c${text.id}{color:var(--color-made1);font-family:var(--open-sans)}.x{color:var( --white )}.y{font-family:Lora}.z{color:var(--text-color)}`;
  page.general.general.colors.push({ label: 'color-made1', value: '#123456' }, { label: 'color-made2', value: '#654321' });
  page.general.general.fontsToLoad = ['Open Sans', 'Lora', 'Oswald']; page.general.general.customFonts = [{ id: 'font-1', name: 'Lora', url: 'https://x.example/l.woff' }, { id: 'font-2', name: 'Nobody', url: 'https://x.example/n.woff' }];
  page.pageStyles = ":root{--open-sans:'Open Sans';--color-made1:#123456;--color-made2:#654321;--only-here:4px;--text-color:#ff0000}"; header.general.sectionStyles += '.w{gap:var(--only-here)}';
  return { page, header };
};

test('a header as the builder leaves it is not judged by our checks and not changed; its colours, fonts and variables come with it', async () => {
  const { page, header } = await builderHeader();
  const composed = pageOf({ others: { P2: page } }); const a = await composed.build({ sections: [ref(), para('Hello')], colors: [{ label: 'mine', value: '#010203' }] });
  const edited = await savedPage([para('One')], { others: { P2: page } }); const b = await edited.edit({ op: 'append-section', section: ref(), before: edited.db.page.sections[0].id });
  for (const [p, r] of [[composed, a], [edited, b]]) {
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); const { globalSectionNotes, deadButtons, ...rest } = r.data; assert.deepEqual(deadButtons.nodes.map((n) => n.id), ['button-old']); assert.doesNotMatch(JSON.stringify(rest), /button-old|video-old|new-kind/); assert.equal(globalSectionNotes.length, 1); assert.match(globalSectionNotes[0], /button-old in section-global opens a popup of page P2/);
    const { sections: [first], general: { general: g }, pageStyles, fontsForPreview } = p.db.page; assert.deepEqual(first, { ...header, sequence: 0, pageId: 'P1', funnelId: 'F1', locationId: LOC });
    const labels = g.colors.map((c) => c.label); assert.equal(g.colors.find((c) => c.label === 'color-made1').value, '#123456'); assert.equal(labels.includes('color-made2'), false); assert.equal(labels.filter((l) => l.toLowerCase() === 'white').length, 1);
    for (const list of [g.fontsToLoad, g.fontsToLoadForPreview, fontsForPreview]) { assert.ok(list.includes('Open Sans') && list.includes('Lora'), JSON.stringify(list)); assert.equal(list.includes('Oswald'), false); }
    assert.deepEqual(g.customFonts.map((f) => f.id), ['font-1']); assert.match(pageStyles, /--color-made1:\s*#123456/); assert.match(pageStyles, /--open-sans:\s*'Open Sans'/); assert.match(pageStyles, /--only-here:4px/); assert.doesNotMatch(pageStyles, /made2|ff0000/);
  }
  assert.ok(composed.db.page.general.general.colors.some((c) => c.label === 'mine'));
});

test('a page that has the colour already keeps its own', async () => {
  const { page } = await builderHeader(); const p = await savedPage([para('One')], { others: { P2: page } }); p.db.page.general.general.colors.push({ label: 'color-made1', value: '#ffffff' });
  assert.equal((await p.edit({ op: 'append-section', section: ref() })).ok, true); assert.deepEqual(p.db.page.general.general.colors.filter((c) => c.label === 'color-made1').map((c) => c.value), ['#ffffff']);
});

test('the draft is refused, or no read shows it, after the SEO values were written: the answer says so', async () => {
  const save = (c) => c.path.startsWith('/funnels/builder/autosave/');
  const no = pageOf({ fault: (c) => (save(c) ? { ok: false, status: 422, json: { message: 'no' } } : null) }); const r = await no.build({ sections: [para('x')], seo: noindex }); assert.equal(r.ok, false); assert.match(JSON.stringify(r), /SEO values are on the page record/);
  const lost = pageOf({ fault: (c) => (save(c) ? { ok: false, status: 503, json: {} } : null) }); const l = await lost.build({ sections: [para('x')], seo: noindex }); assert.equal(l.ok, false); assert.match(l.detail, /SEO values are on the page record/); assert.equal(lost.saves().length, 1);
});

test('seo with sections and publish: the published version carries the noindex', async () => {
  const p = pageOf(); const r = await p.build({ sections: [para('x')], seo: noindex, publish: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(p.db.versions.filter((v) => v.pageType === 'live').length, 1); assert.deepEqual(p.saves()[0].body.meta.customMeta, noindex.customMeta);
});
