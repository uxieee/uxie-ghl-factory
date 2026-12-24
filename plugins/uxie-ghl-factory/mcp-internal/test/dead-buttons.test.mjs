// A button that leads nowhere is named: in a build, in an edit and in the audit (bl-1104).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deadButtons, deadButtonsNote } from '../core/dead-buttons.mjs';
import { judge, scanPage } from '../core/site-audit.mjs';
import { para, pageOf, savedPage } from './helpers/page-fake.mjs';

const v = (value) => ({ value });
const node = (extra, meta = 'button', id = 'button-1') => ({ id, type: 'element', meta, extra: { text: v('<b>Buy now</b>'), ...extra } });
const page = (...elements) => ({ sections: [{ id: 'section-1', elements }] });
const STEPS = [{ id: 'S1', name: 'Sales', pages: ['P1'] }, { id: 'S2', name: 'Checkout', pages: ['P2'] }];

test('which button leads nowhere, and why', () => {
  const dead = [
    [{ action: v('step-path'), stepPath: v('') }, /no step/], [{ action: v('go-to-funnel-step') }, /no step/], [{ action: v('url'), visitWebsite: v({ url: '', newTab: false }) }, /no address/], [{ action: v('url'), visitWebsite: v({ url: '#' }) }, /no address/],
    [{ action: v('openPopup') }, /no popup/], [{ action: v('openPopup'), popupId: v('hl_main_popup-gone') }, /popup.*not on this page/], [{ action: v('sell-product'), productId: v('') }, /no product/], [{ action: v('sell-product'), productId: v({ id: 'p1' }), saleAction: v('step-path'), stepPath: v('') }, /after the sale.*no step/], [{ action: v('buy-now'), storeProductId: v('') }, /no product/], [{ action: v('add-to-cart') }, /no product/], [{ action: v('go-to-product-collection') }, /no collection/],
    [{ action: v('click-to-call'), phoneNumber: v(' ') }, /no phone number/], [{ action: v('click-to-sms') }, /no phone number/], [{ action: v('click-to-mail') }, /no mail address/], [{ action: v('download-file'), downloadFile: v({ fileUrl: '', fileName: 'a' }) }, /no file/], [{ action: v('scroll-to-element'), scrollToElement: v('') }, /no element/], [{ action: v('scroll-to-element'), scrollToElement: v('heading-gone') }, /element is not found in the content of this page$/], [{ action: v('show-hide-element'), hideElements: v([]), showElements: v([]) }, /no element/],
    [{ action: v('') }, /no action/], [{ action: v('none') }, /no action/], [{}, /no action/], [{ action: v('goToNextStep') }, /goToNextStep.*does not know/],
  ];
  for (const [extra, why] of dead) { const rows = deadButtons(page(node(extra))); assert.equal(rows.length, 1, JSON.stringify(extra)); assert.match(rows[0].why, why); assert.deepEqual([rows[0].id, rows[0].text], ['button-1', 'Buy now']); }
  const fine = [{ action: v('step-path'), stepPath: v('S2') }, { action: v('url'), visitWebsite: v({ url: 'https://shop.example' }) }, { action: v('url'), visitWebsite: v({ url: '{{custom_values.shop}}' }) }, { action: v('url'), visitWebsite: v({ url: '#prices' }) }, { action: v('sell-product'), productId: v({ id: 'p1' }), saleAction: v('go-to-next-funnel-step') }, { action: v('buy-now'), storeProductId: v('p1') }, { action: v('buy-now'), storeProductId: 'p1' }, { action: v('go-to-membership') }, { action: v('show-hide-element'), hideElements: v([]), showElements: v(['x']) }, { action: v('go-to-next-funnel-step') }, { action: v('scroll-to-element'), scrollToElement: v('section-1') }];
  for (const extra of fine) assert.deepEqual(deadButtons(page(node(extra))), [], JSON.stringify(extra));
  // A picture without an action is no button. With an action and no target it is one.
  for (const meta of ['image', 'image-feature', 'svg']) { const key = meta === 'svg' ? 'svgImageActions' : 'imageActions'; assert.deepEqual(deadButtons(page(node({ [key]: v('none') }, meta))), []); assert.equal(deadButtons(page(node({ [key]: v('url'), visitWebsite: v({ url: '' }) }, meta))).length, 1, meta); }
  for (const meta of ['form', 'heading', 'nav-menu']) for (const extra of [{ action: v('') }, { action: v('url') }]) assert.deepEqual(deadButtons(page(node(extra, meta))), []);
  assert.equal(deadButtons({ sections: [], popupsList: [{ id: 'hl_main_popup-1', elements: [node({ action: v('') })] }] }).length, 1);
  // A popup id that the page does not have: with no popup the click does nothing; with a popup that has content the page code opens the first one (bl-1599).
  const gone = { action: v('openPopup'), popupId: v('hl_main_popup-gone') };
  assert.match(deadButtons(page(node(gone)))[0].why, /popup.*not on this page$/);
  const named = (id, title, child = ['row-1']) => ({ id, elements: [{ id, title, child, meta: 'hl_main_popup' }] });
  const two = { sections: [{ id: 'section-1', elements: [node(gone)] }], popupsList: [named('hl_main_popup-a', 'Offer'), named('hl_main_popup-b', 'Thanks')] };
  assert.match(deadButtons(two)[0].why, /not on this page; a click opens the first popup \(Offer\).*Offer, Thanks/);
  const emptyFirst = { sections: [{ id: 'section-1', elements: [node({ action: v('openPopup') })] }], popupsList: [named('hl_main_popup-a', 'Empty', [])] };
  assert.match(deadButtons(emptyFirst)[0].why, /names no popup; the first popup of this page is empty/);
  const pictured = { sections: [{ id: 'section-1', elements: [node(gone)] }], popupsList: [{ id: 'hl_main_popup-a', elements: [{ id: 'hl_main_popup-a', title: 'Photo', child: [], meta: 'hl_main_popup', extra: { bgImage: v('https://img.example/p.png') } }] }] };
  assert.match(deadButtons(pictured)[0].why, /not on this page; a click opens the first popup \(Photo\)/);
  const mixed = deadButtonsNote([...deadButtons(two), ...deadButtons(page(node({ action: v('url'), visitWebsite: v({ url: '' }) })))]);
  assert.match(mixed.warning, /opens the first popup/); assert.match(mixed.warning, /A click does nothing/);
  assert.deepEqual(deadButtons({ sections: [{ id: 'section-1', elements: [node({ action: v('openPopup'), popupId: v('hl_main_popup-a') })] }], popupsList: [named('hl_main_popup-a', 'Offer')] }), []);
});

test('bl-1587: hide-element, show-element and buttonAction are live actions', () => {
  assert.deepEqual(deadButtons(page(node({ action: v('hide-element'), hideElements: v(['section-1']) }))), []);
  assert.deepEqual(deadButtons(page(node({ action: v('show-element'), showElements: v(['section-1']) }))), []);
  assert.match(deadButtons(page(node({ action: v('hide-element') })))[0].why, /no element/);
  assert.match(deadButtons(page(node({ action: v('show-element') })))[0].why, /no element/);
  assert.deepEqual(deadButtons(page(node({ buttonAction: v('url'), visitWebsite: v({ url: 'https://shop.example' }) }))), []);
  assert.match(deadButtons(page(node({ buttonAction: v('') })))[0].why, /no action/);
  assert.deepEqual(deadButtons(page(node({ imageActions: v('hide-element'), hideElements: v(['section-1']) }, 'image'))), []);
});

test('a target that this page does not hold can stand in a global section: the reason says that, and does not call it gone', () => {
  const to = node({ action: v('scroll-to-element'), scrollToElement: v('heading-far') }); const pageData = page(to); pageData.sections.push({ id: 'section-shared', isGlobal: true, elements: [{ id: 'heading-shared', meta: 'heading' }] });
  assert.match(deadButtons(pageData)[0].why, /not found in the content of this page; a global section can hold it/); to.extra.scrollToElement = v('heading-shared'); assert.deepEqual(deadButtons(pageData), []);
});

test('with the steps of the funnel: a step that is not there, and "next step" on the last one', () => {
  const at = { steps: STEPS, pageId: 'P2' }; const next = node({ action: v('go-to-next-funnel-step') });
  assert.match(deadButtons(page(next), at)[0].why, /no step after this one/); assert.deepEqual(deadButtons(page(next), { steps: STEPS, pageId: 'P1' }), []); for (const other of [{ steps: STEPS, pageId: 'P9' }, { steps: [], pageId: 'P2' }]) assert.deepEqual(deadButtons(page(next), other), []);
  assert.match(deadButtons(page(node({ action: v('step-path'), stepPath: v('S9') })), at)[0].why, /step.*not in this funnel/); assert.deepEqual(deadButtons(page(node({ action: v('step-path'), stepPath: v('S2') })), at), []);
});

test('the note is short: ten at most, the number of all, and no way to break the line', () => {
  assert.equal(deadButtonsNote([]), null); const rows = deadButtons(page(...Array.from({ length: 14 }, (_, i) => node({ action: v(''), text: v(`<p>Buy\n${i} ${'x'.repeat(90)}</p>`) }, 'button', `button-${i}`)))); const { nodes, more, warning } = deadButtonsNote(rows); assert.equal(nodes.length, 10); assert.equal(more, 4); assert.match(warning, /^14 buttons/); assert.ok(nodes[0].text.length <= 41); assert.doesNotMatch(nodes[0].text, /\n/);
});

const button = (extra) => ({ columns: [{ widthPct: 100, elements: [{ meta: 'button', html: 'Buy now', extra }] }] });
const DEAD = { action: v('step-path'), stepPath: v('') };
test('build and edit: a warning in a draft; in a publish the first sentence of the preview and of the answer', async () => {
  const p = pageOf(); const pre = await p.build({ sections: [button(DEAD)], confirm: false }); assert.equal(pre.data.preview.deadButtons.nodes.length, 1); assert.doesNotMatch(pre.detail, /button/); const r = await p.build({ sections: [button(DEAD)] }); assert.equal(r.ok, true); assert.equal(r.data.deadButtons.nodes[0].text, 'Buy now'); assert.doesNotMatch(r.data.attention ?? '', /button/);
  assert.equal('ref' in pre.data.preview.deadButtons.nodes[0], false); const loud = await p.build({ sections: [button(DEAD)], confirm: false, publish: true }); assert.match(loud.detail, /^1 button of this page leads nowhere: "Buy now" \(button-\w+: .*no step/); const live = await p.build({ sections: [button(DEAD)], publish: true }); assert.equal(Object.keys(live.data)[0], 'attention'); assert.match(live.data.attention, /^1 button of this page leads nowhere/);
  // An edit of other words names the buttons that the page has already.
  const q = await savedPage([para('one'), button(DEAD)]); const op = (n) => ({ op: 'replace-text', oldText: n, newText: `${n}x` }); assert.equal((await q.edit(op('one'))).data.deadButtons.nodes.length, 1); const e = await q.edit(op('one'), { publish: true, confirm: false }); assert.match(e.detail, /^1 button of this page leads nowhere/); assert.match((await q.edit(op('one'), { publish: true })).data.attention, /^1 button/);
  const fine = await p.build({ sections: [button({ action: v('url'), visitWebsite: v({ url: 'https://shop.example' }) })], publish: true }); assert.equal('deadButtons' in fine.data, false); assert.equal('attention' in fine.data, false);
  // The edit knows the funnel, and a build that names its step: this page is on the last one.
  const named = { sections: [button({ action: v('go-to-next-funnel-step') })] }; assert.match((await pageOf().build({ ...named, stepName: 'Terms' })).data.deadButtons.nodes[0].why, /no step after/); assert.equal('deadButtons' in (await pageOf().build(named)).data, false);
  const last = await savedPage([para('one'), button({ action: v('go-to-next-funnel-step') })]); assert.match((await last.edit(op('one'))).data.deadButtons.nodes[0].why, /no step after/);
});

test('audit_site: one finding for a page, with the buttons in it', () => {
  const scan = (pageData) => scanPage({ pageData, pageId: 'P1', pageName: 'Sales', steps: STEPS }); const findings = judge({ scans: [scan(page(node(DEAD), node({ action: v('') }, 'button', 'button-2'))), scan(page(node({ action: v('go-to-next-funnel-step') })))], known: {}, locationId: 'L' }).filter((f) => f.check === 'dead-buttons');
  // The reference check names an empty product and a popup that is gone; where it cannot run, this check does.
  const sell = [node({ action: v('sell-product'), productId: v('') }), node({ action: v('openPopup'), popupId: v('hl_main_popup-gone') })]; const checks = (known) => judge({ scans: [scan(page(...sell))], known, locationId: 'L' }).map((f) => `${f.check} ${f.occurrences}`).sort(); assert.deepEqual(checks({ stepProducts: new Set() }), ['dangling-references 1', 'page-local-references 1']); assert.deepEqual(checks({}), ['dangling-references 1', 'dead-buttons 1', 'page-local-references 1']);
  assert.equal(findings.length, 1); assert.equal(findings[0].severity, 'high'); assert.equal(findings[0].occurrences, 2); assert.match(findings[0].detail, /2 buttons.*button-1.*button-2/s); assert.equal(findings[0].pageId, 'P1');
});
