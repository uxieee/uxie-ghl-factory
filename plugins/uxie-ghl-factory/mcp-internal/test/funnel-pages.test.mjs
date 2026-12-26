// Every case here pins a trap that was paid for live on 2026-09-09. They are not shape tests for
// their own sake: each one, if it regressed, produces a page that saves with 201 and then fails —
// in the public renderer, in the builder, or silently in appearance.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ELEMENT_KINDS, ELEMENTS, completeExtra, makeLeaf, makeColumn, makeSection,
  buildPageData, autosaveEnvelope, auditPageData, resetIds, textCss, val, BG_IMAGE,
  emptyFor, GO_TO_NEXT_STEP, NEEDS_CONTEXT, NEEDS_STEP_TYPE, TAG_IS_TAGNAME,
  nodeExtraFromCss, elementSizeCss,
} from '../core/funnel-pages.mjs';

const page = (over = {}) => {
  resetIds();
  const leaf = makeLeaf({ meta: 'heading', extra: { text: val('<h1>Hi</h1>') } });
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L',
    elementCss: textCss(leaf.id, { size: 40, color: '#000', font: 'serif' }) });
  return { leaf, col, section, data: buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section], ...over }) };
};

// 72 kinds on page builder e1b163ff, plus the five that only the 976028e2 builder serves (w7-6: quiz, order-form, rentals,
// services, blog-comments). Their defaults are not in the kind factory yet (w7-5b re-pin), so makeLeaf still builds them from
// the registry alone; the vocabulary count is the registry's.
test('the element vocabulary is the closed set: 72 on e1b163ff + 5 on 976028e2 + the 3 event elements of 3fd4c6cd', () => {
  assert.equal(ELEMENT_KINDS.length, 80);
  for (const k of ['quiz', 'order-form', 'rentals', 'services', 'blog-comments']) assert.ok(ELEMENTS[k], `${k} is in the closed set`);
  assert.ok(ELEMENTS['two-setp-order'], 'the misspelling is the stored value and must survive');
  assert.equal(ELEMENTS['two-setp-order'].tagName, 'c-order');
  assert.equal(ELEMENTS['one-step-order'].tagName, 'c-order', 'tagName does not identify a kind');
});

test('an unknown meta is refused at build time — autosave would accept it', () => {
  assert.throws(() => makeLeaf({ meta: 'not-a-real-element' }), /closed set/);
});

test('completeExtra supplies EVERY declared prop, including those with no default', () => {
  // `form` declares five and none has a default. Supplying only defaulted props applied zero and
  // 500'd the page; all five present, even empty, renders.
  // Checked on the BUILT node: visibility/customClass come from the envelope, not completeExtra (bl-245).
  resetIds();
  const { extra } = makeLeaf({ meta: 'form' });
  for (const p of ELEMENTS.form.extraProps) assert.ok(p in extra, `${p} must be present`);
  assert.equal(extra.formId.value, '');
  assert.deepEqual(extra.visibility, val({ hideDesktop: false, hideMobile: false }));
  assert.deepEqual(extra.customClass, val([]));
});

test('caller values win over the shaped empties', () => {
  const extra = completeExtra('form', { formId: val('abc') });
  assert.equal(extra.formId.value, 'abc');
});

test('a column carries bgImage as an OBJECT — without it the public page 500s', () => {
  const { col } = page();
  assert.deepEqual(col.extra.bgImage, BG_IMAGE);
  assert.equal(typeof col.extra.bgImage.value, 'object');
});

test('general.general carries fontsToLoad and colors; the auditor refuses a page without them', () => {
  const { data } = page();
  assert.ok(Array.isArray(data.general.general.fontsToLoad));
  assert.ok(Array.isArray(data.general.general.colors));
  assert.deepEqual(auditPageData(data), []);

  const broken = structuredClone(data);
  delete broken.general.general.fontsToLoad;
  assert.match(auditPageData(broken).join(' '), /fontsToLoad is required/);
});

test('child[] holds node IDS — nesting objects saves fine and kills the builder', () => {
  const { data, leaf, col } = page();
  const broken = structuredClone(data);
  const c = broken.sections[0].elements.find((n) => n.id === col.id);
  c.child = [structuredClone(leaf)];
  assert.match(auditPageData(broken).join(' '), /child\[\] must hold node IDS/);
});

test('a dangling child id is caught — it renders as a builder crash, not an error', () => {
  const { data, col } = page();
  const broken = structuredClone(data);
  broken.sections[0].elements.find((n) => n.id === col.id).child = ['heading-DOES-NOT-EXIST'];
  assert.match(auditPageData(broken).join(' '), /does not resolve/);
});

test('nodeId must be c+id — the renderer keys markup on it', () => {
  const { data } = page();
  const broken = structuredClone(data);
  broken.sections[0].elements[0].extra.nodeId = 'wrong';
  assert.match(auditPageData(broken).join(' '), /nodeId must be/);
});

test('the compiled stylesheet must mention the section id, or every rule is orphaned', () => {
  const { data } = page();
  const broken = structuredClone(data);
  broken.sections[0].general.sectionStyles = '.some-other-node{color:red}';
  assert.match(auditPageData(broken).join(' '), /orphaned/);
});

test('a missing declared prop is reported by name', () => {
  const { data } = page();
  const broken = structuredClone(data);
  delete broken.sections[0].elements.find((n) => n.type === 'element').extra.typography;
  const out = auditPageData(broken).join(' ');
  assert.match(out, /missing declared extra props/);
  assert.match(out, /typography/);
});

test('font sizes live on the NODE and compile at the builder\'s 767/768 breakpoints, never in the box rule', () => {
  const css = textCss('heading-X', { size: 40, color: '#000', font: 'serif' });
  assert.ok(!/font-size/.test(css), 'the box rule carries no size: a builder save would drop it');
  resetIds();
  const h = makeLeaf({ meta: 'heading', extra: nodeExtraFromCss('heading', { size: 40 }), styles: nodeStylesFromCss('heading', { weight: 700 }) });
  assert.deepEqual(h.extra.desktopFontSize, { value: 40, unit: 'px' });
  assert.deepEqual(h.extra.mobileFontSize, { value: 32, unit: 'px' });
  const sizes = elementSizeCss(h);
  assert.match(sizes, /@media screen and \(min-width:0px\) and \(max-width:767px\)\{[^}]*\{font-size:32px!important;font-weight:700\}/);
  assert.match(sizes, /@media screen and \(min-width:768px\) and \(max-width:10000px\)\{[^}]*\{font-size:40px!important;font-weight:700\}/);
  assert.ok(!/480px|481px/.test(sizes));
});

test('the autosave envelope counts custom-code elements rather than hardcoding 0', () => {
  resetIds();
  const code = makeLeaf({ meta: 'custom-code' });
  const col = makeColumn({ children: [code], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [code], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  const data = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] });
  assert.equal(autosaveEnvelope({ funnelId: 'F', pageData: data }).integrations.customCode, 1);
});

// ── added after the CTA shipped broken and after the shape sweep ──────────────────────────────

test('a wrong action ENUM is refused — presence checks do not catch it', () => {
  // `goToNextStep` is the plausible camelCase guess. autosave stored it with a 201, the page
  // rendered 200, and the button did nothing. The builder's value is 'go-to-next-funnel-step'.
  const { data } = page();
  const broken = structuredClone(data);
  broken.sections[0].elements.find((n) => n.type === 'element').extra.action = { value: 'goToNextStep' };
  const out = auditPageData(broken).join(' ');
  assert.match(out, /is not a known action/);
  assert.match(out, /go-to-next-funnel-step/);
});

test('a valid action passes, and an empty one is not second-guessed', () => {
  const { data } = page();
  for (const v of [GO_TO_NEXT_STEP, 'openPopup', 'url', '']) {
    const probe = structuredClone(data);
    probe.sections[0].elements.find((n) => n.type === 'element').extra.action = { value: v };
    assert.deepEqual(auditPageData(probe), [], `action '${v}' should be accepted`);
  }
});

test('nav-menu takes ARRAY empties even for props named like media', () => {
  // The name says icon/imageProperties; the component iterates them. An object-shaped empty 500s
  // the page exactly as a string does — proven by trying whole-node shape variants per kind.
  assert.deepEqual(emptyFor('icon', 'nav-menu'), { value: [] });
  assert.deepEqual(emptyFor('imageProperties', 'nav-menu-v2'), { value: [] });
  assert.equal(typeof emptyFor('icon', 'heading').value, 'object', 'other kinds keep the name heuristic');
});

test('a kind that needs a particular step type is flagged with that step type', () => {
  resetIds();
  const leaf = makeLeaf({ meta: 'store-cart' });
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  const data = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] });
  assert.match(auditPageData(data).join(' '), /renders only on a step of type 'store'/);
});

// ── the builder-only contract ─────────────────────────────────────────────────
// A page can render perfectly on its public URL and still hang the page BUILDER on a loading
// spinner forever. Both of these pin that failure mode, found live 2026-09-09.
test('buildPageData carries settings.settings.background — without it the BUILDER hangs', () => {
  const p = buildPageData({ pageId: 'p', stepId: 's', funnelId: 'f', locationId: 'l', sections: [] });
  const bg = p.settings.settings.background;
  assert.ok(bg, 'settings.settings.background must exist');
  assert.ok(bg.bgImage && 'value' in bg.bgImage, 'bgStyle() destructures bgImage from it, unguarded');
  assert.ok(bg.backgroundColor && 'value' in bg.backgroundColor);
  assert.ok(p.settings.settings.typography, 'typography must survive alongside it');
});

test('auditPageData reports a missing settings.settings.background', () => {
  const p = buildPageData({ pageId: 'p', stepId: 's', funnelId: 'f', locationId: 'l', sections: [] });
  delete p.settings.settings.background;
  assert.ok(auditPageData(p).some((x) => /settings\.settings\.background/.test(x)));
});

test('every node carries a nested `element` copy — the builder reads that, not the wrapper', () => {
  resetIds();
  const leaf = makeLeaf({ meta: 'heading', extra: { text: val('<h1>Hi</h1>') }, tag: 'h1' });
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'p', funnelId: 'f', locationId: 'l' });
  const p = buildPageData({ pageId: 'p', stepId: 's', funnelId: 'f', locationId: 'l', sections: [section] });
  const s0 = p.sections[0];
  assert.ok(s0.metaData.element, 'section metaData needs element');
  assert.equal(s0.metaData.element._id, s0.metaData.id, 'a section element carries _id');
  for (const n of s0.elements) {
    assert.ok(n.element, `${n.id} (${n.type}) needs element`);
    assert.equal(n.element.id, n.id);
    assert.ok(!('element' in n.element), 'element must not nest itself');
    assert.ok(!('tabletStyles' in n.element), 'element omits the outer-only tablet keys');
  }
  assert.equal(s0.elements.find((n) => n.type === 'col').element.noOfColumns, 1);
});

test('an `icon` prop is a glyph descriptor, not media — a media shape prints "undefined" in the builder', () => {
  const icon = emptyFor('icon', 'heading');
  assert.deepEqual(Object.keys(icon.value).sort(), ['fontFamily', 'name', 'unicode']);
  assert.ok(!('mediaType' in icon.value), 'the media regex must not swallow `icon`');
  // the media branch itself must still work
  assert.ok('mediaType' in emptyFor('imageProperties', 'image-feature').value);
});

test('store and blog kinds carry tag === tagName; everything else stays empty', () => {
  resetIds();
  assert.equal(makeLeaf({ meta: 'store-cart' }).tag, 'c-store-cart');
  assert.equal(makeLeaf({ meta: 'blog-content' }).tag, 'c-blog-content');
  assert.equal(makeLeaf({ meta: 'heading' }).tag, '');
  assert.equal(makeLeaf({ meta: 'heading', tag: 'h2' }).tag, 'h2', 'an explicit tag still wins');
});

test('NEEDS_STEP_TYPE names the step type, and nothing is left unbuilt', () => {
  assert.equal(NEEDS_STEP_TYPE['store-checkout'], 'store');
  assert.equal(NEEDS_STEP_TYPE['blog-content'], 'blog-post');
  assert.deepEqual(Object.keys(NEEDS_CONTEXT), [], 'every leaf kind builds from scratch now');
  for (const k of Object.keys(NEEDS_STEP_TYPE)) assert.ok(!(k in NEEDS_CONTEXT), `${k} is buildable now`);
});

test('social-share-blog: socialShareStyle is RAW, socialShareOption is wrapped', () => {
  const e = completeExtra('social-share-blog');
  assert.ok(!('value' in e.socialShareStyle), 'socialShareStyle must NOT be {value:…} — wrapping it 500s the page');
  assert.ok('value' in e.socialShareOption, 'socialShareOption IS wrapped');
  assert.equal(e.socialShareStyle.socialIcon.iconStyle, 'sqaure', "GHL's own typo is what the renderer matches");
  assert.equal(e.socialShareStyle.background.bgColor, '#ffffff');
});

test('auditPageData catches a RAW prop that was wrapped', () => {
  resetIds();
  const leaf = makeLeaf({ meta: 'social-share-blog', extra: { socialShareStyle: { value: { background: { bgColor: '#fff' } } } } });
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  const data = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] });
  assert.match(auditPageData(data).join(' '), /extra\.socialShareStyle must be a RAW object/);
});

test('nothing is left in NEEDS_CONTEXT — all 57 leaf kinds build', () => {
  assert.deepEqual(Object.keys(NEEDS_CONTEXT), []);
});

// ── 0.69.0: the websites findings, 2026-09-10 ────────────────────────────────────────────────────

test('a reference prop is {value, text}, and its shaped empty carries both', () => {
  const extra = completeExtra('form');
  assert.deepEqual(extra.formId, { value: '', text: '' },
    'formId is a REFERENCE: the id plus the referenced asset name, proven live on a GHL template node');
});

test('the auditor refuses a reference prop written as a bare string', () => {
  const { data } = page();
  const clean = structuredClone(data);
  clean.sections[0].elements.push({
    id: 'form-T1', type: 'element', meta: 'form', tagName: 'c-form', child: [],
    extra: { nodeId: 'cform-T1', formId: 'I52gDulH6DKpO2YiwTlz' }, styles: {}, wrapper: {}, class: {},
  });
  assert.match(auditPageData(clean).join(' '), /extra\.formId must be \{value, text\}/);

  const ok = structuredClone(clean);
  ok.sections[0].elements.at(-1).extra.formId = { value: 'I52gDulH6DKpO2YiwTlz', text: 'A2P General Optin' };
  assert.ok(!auditPageData(ok).some((p) => /extra\.formId/.test(p)));
});

test('the auditor flags an isGlobal section as a no-op edit, and names both writes a delete needs', () => {
  const { data } = page();
  const withGlobal = structuredClone(data);
  withGlobal.sections[0].isGlobal = true;
  const found = auditPageData(withGlobal).find((p) => /isGlobal/.test(p));
  assert.ok(found, 'a global section in page data must be flagged');
  assert.match(found, /NO-OP/);
  assert.match(found, /global-sections/);
  assert.match(found, /numeric suffix of globalSectionsPath/,
    'globalSectionVersion is a DIFFERENT counter — the path suffix is the authoritative one');
  assert.match(found, /drop it from that file AND from every page/);
});

test('a section without isGlobal is not flagged', () => {
  const { data } = page();
  assert.ok(!auditPageData(data).some((p) => /isGlobal/.test(p)));
});

test('makeSection refuses a row whose column widths do not fill it', () => {
  const col = (widthPct) => ({ col: { id: `c${widthPct}` }, leaves: [], widthPct });
  // the peer's exact case: two columns at 33.33 render 50/50, not 33/33
  assert.throws(
    () => makeSection({ columns: [col(33.33), col(33.33)], pageId: 'p', funnelId: 'f', locationId: 'l', salt: 'S' }),
    /sum to 66.66%, not 100%/);
  assert.throws(
    () => makeSection({ columns: [col(33.33), col(33.33)], pageId: 'p', funnelId: 'f', locationId: 'l', salt: 'S' }),
    /render at 50% each/);
});

test('makeSection accepts widths that fill the row, including rounding', () => {
  const col = (widthPct) => ({ col: { id: `c${widthPct}` }, leaves: [], widthPct });
  for (const set of [[100], [50, 50], [33.33, 33.33, 33.34], [33, 33, 33], [25, 25, 25, 25], [60, 40]]) {
    assert.doesNotThrow(() => makeSection({ columns: set.map(col), pageId: 'p', funnelId: 'f', locationId: 'l', salt: 'S' }),
      `widths ${set.join('/')} should be accepted`);
  }
});

test('makeSection leaves a row alone when no explicit widths are given', () => {
  // the default path divides 100 evenly upstream; a column with no widthPct must not trip the guard
  assert.doesNotThrow(() => makeSection({
    columns: [{ col: { id: 'a' }, leaves: [] }, { col: { id: 'b' }, leaves: [] }],
    pageId: 'p', funnelId: 'f', locationId: 'l', salt: 'S' }));
});

test('the width refusal carries its OWN remediation, not the element-kind default', () => {
  const col = (widthPct) => ({ col: { id: `c${widthPct}` }, leaves: [], widthPct });
  try {
    makeSection({ columns: [col(33.33), col(33.33)], pageId: 'p', funnelId: 'f', locationId: 'l', salt: 'S' });
    assert.fail('expected a throw');
  } catch (e) {
    assert.match(e.remediation ?? '', /omit widthPct/);
    assert.doesNotMatch(e.remediation ?? '', /Element kinds/);
  }
});

// ── Three builder-only hangs a peer found on live pages (console bl-119/120/121) ─────────────────────
// Each renders fine in PUBLIC and breaks only the builder, which is why nothing caught them.
import { nodeStylesFromCss } from '../core/funnel-pages.mjs';

test('bl-121: buildPageData writes typography.colors in GHL\'s own shape, and the audit fails a page without it', () => {
  const pd = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [] });
  assert.deepEqual(pd.settings.settings.typography.colors, {
    textColor: { value: { label: 'var(--black)', value: '#000000' } },
    linkColor: { value: { label: 'var(--blue)', value: '#188bf6' } },
  });
  assert.ok(pd.settings.settings.typography.fonts.headlineFont, 'fonts are kept beside colors');
  delete pd.settings.settings.typography.colors;
  assert.ok(auditPageData(pd).some((p) => /typography has no colors/.test(p)));
});

test('bl-119: a button leaf built with no styles gets GHL\'s colour keys; authored ones win; the audit fails a bare one', () => {
  const b = makeLeaf({ meta: 'button', salt: 'x' });
  assert.equal(b.styles.color.value, 'var(--white)');
  assert.equal(b.styles.secondaryColor.value, 'var(--white)');
  assert.equal(b.styles.backgroundColor.value, 'var(--cobalt)', '--blue is not a builder palette variable; cobalt is its fresh button');
  const mine = makeLeaf({ meta: 'button', salt: 'y', styles: { color: { value: '#111' } } });
  assert.equal(mine.styles.color.value, '#111');
  const para = makeLeaf({ meta: 'paragraph', salt: 'z' });
  assert.ok(!('color' in para.styles) && !('backgroundColor' in para.styles), 'only buttons get colour defaults');
  assert.deepEqual(para.styles.fontWeight, { value: 'medium', desktop: '400', mobile: '400' }, 'every text kind gets the builder\'s weight object');
  const bare = { ...b, styles: {} };
  const pd = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [] });
  pd.sections = [{ id: 'sec', elements: [bare], metaData: { child: [] } }];
  assert.ok(auditPageData(pd).some((p) => /neither color nor secondaryColor/.test(p)));
});

test('bl-120: a css block also yields the node styles it implies, so the builder canvas matches the public page', () => {
  assert.deepEqual(nodeStylesFromCss('paragraph', { font: 'Georgia', color: '#222', weight: 600, align: 'left' }),
    { color: { value: '#222' }, fontFamily: { value: 'Georgia' }, fontWeight: { value: '', desktop: '600', mobile: '600' }, textAlign: { value: 'left' } });
  assert.deepEqual(nodeStylesFromCss('button', { background: '#0a0', color: '#fff' }),
    { backgroundColor: { value: '#0a0' }, color: { value: '#fff' }, secondaryColor: { value: '#fff' }, fontWeight: { value: '', desktop: '600', mobile: '600' } });
});

// bl-245 (2026-09-28): a shaped empty `{value:""}` for visibility/customClass was spread over the
// envelope's real shapes and 500'd four kinds on the public page while autosave answered 201.
test('completeExtra leaves visibility and customClass to the envelope unless given', () => {
  for (const meta of ['image-feature', 'blog', 'upsell', 'photo-video-gallery']) {
    const declared = ELEMENTS[meta].extraProps;
    const extra = completeExtra(meta);
    for (const prop of ['visibility', 'customClass']) {
      if (declared.includes(prop)) assert.ok(!(prop in extra), `${meta}.${prop} must not be filled with a shaped empty`);
    }
  }
  const given = { visibility: { hideDesktop: true, hideMobile: false } };
  assert.deepEqual(completeExtra('image-feature', given).visibility, given.visibility);
});

test('completeExtra gives blog, photo-video-gallery and upsell the defaults their renderers read', () => {
  const blog = completeExtra('blog');
  assert.deepEqual(blog.blogAuthor, { value: [] });
  assert.deepEqual(blog.blogFilter, { filter: 'by-category' }, 'blogFilter is RAW, not {value}');
  const gallery = completeExtra('photo-video-gallery');
  for (const k of ['sliderList', 'galleryHeading', 'galleryInfo', 'galleryLayout', 'gallerySettings', 'galleryWatermark']) assert.ok(gallery[k]?.value !== undefined, k);
  const upsell = completeExtra('upsell');
  assert.deepEqual(upsell.productDetails, {}, 'no account product is baked into the default');
  assert.equal(upsell.saleAction.value, GO_TO_NEXT_STEP);
});

test('every action the builder menu offers passes the audit (the list once held 8 of 19)', () => {
  const { data } = page();
  for (const v of ['none', 'download-file', 'show-hide-element', 'hide-element', 'show-element', 'scroll-to-element', 'sell-product', 'add-to-cart',
    'buy-now', 'click-to-call', 'click-to-sms', 'click-to-mail', 'go-to-membership']) {
    const d = structuredClone(data);
    d.sections[0].elements.find((n) => n.type === 'element').extra.action = { value: v };
    assert.deepEqual(auditPageData(d).filter((p) => /action/.test(p)), [], v);
  }
});

test('a pdp section carries the builder\'s buildV2SectionExtra; PDP blocks take the real store page\'s values', () => {
  resetIds();
  const s = makeSection({ columns: [], pdp: { products: ['PR1'] }, salt: 'x' });
  const ex = s.metaData.extra;
  assert.deepEqual([ex.selectedProducts, ex.manageProducts, ex.typography, ex.pdpV2Section], [{ value: ['PR1'] }, { value: '' }, { value: 'var(--contentfont)' }, true]);
  assert.deepEqual(makeSection({ columns: [], pdp: true, salt: 'y' }).metaData.extra.selectedProducts, { value: [] });
  assert.equal(makeSection({ columns: [], salt: 'z' }).metaData.extra.pdpV2Section, undefined);
  const price = makeLeaf({ meta: 'store-pdp-v2-price' });
  assert.deepEqual(price.extra.mobileFontSize, { value: 16, unit: 'px' }, 'the real node (16px) wins over the builder table (32px)');
  assert.equal(makeLeaf({ meta: 'store-pdp-v2-variants' }).extra.variantsStyling.variantPickerStyle.value, 'dropdown', 'variantsStyling is RAW');
  assert.equal(makeLeaf({ meta: 'store-pdp-v2-add-to-cart' }).extra.viewCartButtonText.value, 'View Cart');
  assert.equal(makeLeaf({ meta: 'instagram-feed' }).meta, 'instagram-feed');
});

test('PDP blocks carry every style key the builder\'s compiler reads unguarded (a missing one makes the page unsaveable)', () => {
  const rel = makeLeaf({ meta: 'store-pdp-v2-related-products' }).styles;
  for (const k of ['productNameColor', 'productPriceColor', 'productNameFontFamily', 'productPriceFontFamily']) assert.ok(rel[k] && 'value' in rel[k], k);
  const buy = makeLeaf({ meta: 'store-pdp-v2-buy-now' }).styles;
  assert.deepEqual([buy.backgroundColor, buy.color, buy.paddingTop], [{ value: 'transparent' }, { value: 'var(--secondary)' }, { value: 12, unit: 'px' }]);
  assert.equal(makeLeaf({ meta: 'store-pdp-v2-add-to-cart' }).styles.backgroundColor.value, 'var(--secondary)');
});

// wave46 (knowledge sniffs/funnels-wave46-f8b): the blog template's own blog-content node lacks three blog* props and renders; the edit
// preview must not call that missing, and must know the step's type.
test('audit: template-made blog-content node — no missing-props problem; step type honoured', () => {
  resetIds();
  const leaf = makeLeaf({ meta: 'blog-content' });
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  const data = buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] });
  const node = data.sections[0].elements.find((n) => n.meta === 'blog-content');
  const TOLERATED = ['blogAuthorLayout', 'blogShowTagLinks', 'blogContentPostStyle'];
  for (const k of TOLERATED) assert.ok(k in node.extra, `${k} is a declared prop the factory still writes`);
  for (const k of TOLERATED) delete node.extra[k];
  assert.deepEqual(auditPageData(data, { stepType: 'blog-post' }), []);
  assert.match(auditPageData(data, { stepType: 'optin' }).join(' '), /renders only on a step of type 'blog-post'/);
  const other = ELEMENTS['blog-content'].extraProps.find((p) => !TOLERATED.includes(p));
  if (other) { delete node.extra[other]; assert.match(auditPageData(data, { stepType: 'blog-post' }).join(' '), new RegExp(other)); }
});
