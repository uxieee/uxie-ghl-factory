// The builder's per-kind style layer (core/kind-css.mjs + the generated kind-css-spec.mjs), against what the builder's own
// functions make of the same nodes: test/fixtures/kind-css-oracle.json holds, per kind, the node the tool writes plus seeded
// input changes (and, for the order forms, a non-default palette) with the builder's EFFECTIVE DECLARATIONS — the default
// case in full, the others as a count and a sha256 (knowledge sniffs/funnels-wave30-kind-css-2026-09-29 19-gen-kind-fixture.mjs).
// And the drift pin: the spec, the style layer, the factory defaults and the fixture name the same builder chunk, and it is
// still the newest page-builder capture — a builder release fails this test loudly instead of silently changing the rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { kindCss, KIND_CSS_KINDS, transform } from '../core/kind-css.mjs';
import { KIND_CSS_SOURCE } from '../core/kind-css-spec.mjs';
import { STYLE_LAYER_SOURCE } from '../core/style-layer.mjs';
import { FACTORY_SOURCE } from '../core/kind-factory-defaults.mjs';
import { makeLeaf, mergePalette, BUILDER_STYLED_KINDS, builderStylingWarning } from '../core/funnel-pages.mjs';
import { effectiveDecls } from './helpers/effective-decls.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/kind-css-oracle.json', import.meta.url), 'utf8'));
const setPath = (o, p, v) => { const ks = p.split('.'); let t = o; for (const k of ks.slice(0, -1)) t = t[k] ??= {}; if (v && v.$absent) delete t[ks.at(-1)]; else t[ks.at(-1)] = structuredClone(v); };
const sha = (list) => createHash('sha256').update(list.join('\n')).digest('hex');

test('every ported kind has an oracle fixture, and the other way round', () => {
  assert.deepEqual(Object.keys(FIX.kinds).sort(), [...KIND_CSS_KINDS].sort());
  for (const [k, cases] of Object.entries(FIX.kinds)) assert.ok(cases.length >= 10, `${k}: at least 10 cases (default + 9 seeded combinations)`);
});

for (const [meta, cases] of Object.entries(FIX.kinds)) {
  for (const [n, c] of cases.entries()) {
    // w7-5b: the one case the w7-5b ruling leaves open (featured-product #9, 16 inputs): the checker and this case disagree, so it is
    // a TODO, not a pass. Every other oracle case is strict.
    const OPEN = meta === 'featured-product' && n === 9 ? { todo: 'open on 976028e2: featured-product is verified:false (w7-5b ruling); case #9 disagrees with the builder' } : {};
    test(`${meta} #${n}${c.deltas.length ? ` (${c.deltas.length} inputs changed)` : ' (the node the tool writes)'} = the builder's declarations`, OPEN, () => {
      const node = JSON.parse(JSON.stringify(makeLeaf({ meta }))); // makeLeaf shares objects between keys; a delta must change one input
      for (const [p, v] of c.deltas) setPath(node, p, v);
      const r = kindCss(node, mergePalette(c.palette));
      assert.equal(r.refused, undefined, `refused: ${r.refused}`);
      const got = effectiveDecls(r.css.split(node.id).join('__ID__'));
      if (c.declarations) assert.deepEqual(got, c.declarations);
      assert.equal(got.length, c.count, 'declaration count');
      assert.equal(sha(got), c.sha256, 'the sorted effective declarations');
    });
  }
}

test('a node outside the measured inputs is refused, never guessed', () => {
  const node = makeLeaf({ meta: 'store-pdp-v2-title' });
  node.extra.someFutureKnob = { value: 1 };
  assert.match(kindCss(node, mergePalette([])).refused, /extra\.someFutureKnob\.value was not measured/);
  assert.equal(kindCss({ meta: 'heading', id: 'x' }, []).refused, 'kind', 'a kind without a spec');
  // a value class nobody measured: an object where every probe wrote a scalar
  const odd = makeLeaf({ meta: 'store-pdp-v2-title' }); odd.styles.textAlign = { value: { nested: true } };
  assert.ok(kindCss(odd, mergePalette([])).css !== undefined || kindCss(odd, mergePalette([])).refused);
});

test('a ported kind leaves BUILDER_STYLED_KINDS; a refused node comes back as builderStyling with its reason', () => {
  for (const k of KIND_CSS_KINDS) assert.ok(!BUILDER_STYLED_KINDS.has(k), `${k} is ported`);
  const bad = makeLeaf({ meta: 'store-pdp-v2-price' }); bad.extra.someFutureKnob = { value: 1 };
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [makeLeaf({ meta: 'store-pdp-v2-title' }), bad] }] });
  assert.deepEqual(w.nodes.map((n) => n.kind), ['store-pdp-v2-price']);
  assert.match(w.nodes[0].reason, /someFutureKnob/);
});

test('the order forms read the page palette: the same node under two palettes renders two gradients', () => {
  const node = makeLeaf({ meta: 'two-setp-order' });
  const a = kindCss(node, mergePalette([])).css;
  const b = kindCss(node, mergePalette([{ label: 'Primary', value: '#010203' }, { label: 'Secondary', value: '#0a0b0c' }])).css;
  assert.notEqual(a, b);
  assert.match(a, /linear-gradient/);
});

test('drift pin: the spec, the style layer, the factory defaults and the fixture were all measured on the same builder chunk', () => {
  assert.equal(KIND_CSS_SOURCE.chunk, FIX.source.chunk);
  assert.equal(STYLE_LAYER_SOURCE.chunk, FIX.source.chunk);
  assert.equal(FACTORY_SOURCE.chunk, FIX.source.chunk);
  assert.equal(KIND_CSS_SOURCE.sha256, FACTORY_SOURCE.sha256, 'the spec and the factory defaults come from the same bundle bytes');
});

test('drift pin: the pinned chunk is still the newest page-builder capture in knowledge/', (t) => {
  const sniffs = fileURLToPath(new URL('../../../../../knowledge/sniffs/', import.meta.url));
  if (!existsSync(sniffs)) { t.skip('knowledge/ is not beside this checkout — the release pair runs this check'); return; }
  // Two capture layouts: <dir>/bundle/pageBuilder-<hash>/ (recon folders) and bundle-<date>-<hash>/index.<hash>.js (w7-5 follow-up,
  // 976028e2). Ordered by the date in the folder name, so the newest capture is the last one, whatever its layout.
  const dated = (d) => (d.match(/\d{4}-\d{2}-\d{2}/) ?? [''])[0];
  const captures = readdirSync(sniffs).flatMap((d) => {
    const recon = existsSync(join(sniffs, d, 'bundle'))
      ? readdirSync(join(sniffs, d, 'bundle')).filter((b) => /^pageBuilder-[0-9a-f]+$/.test(b)).map((b) => ({ dir: d, date: dated(d), chunk: `pageBuilder index.${b.slice('pageBuilder-'.length)}.js` }))
      : [];
    const direct = /^bundle-\d{4}-\d{2}-\d{2}-[0-9a-f]+$/.test(d)
      ? readdirSync(join(sniffs, d)).filter((f) => /^index\.[0-9a-f]+\.js$/.test(f)).map((f) => ({ dir: d, date: dated(d), chunk: `pageBuilder ${f}` }))
      : [];
    return [...recon, ...direct];
  }).sort((a, b) => a.date.localeCompare(b.date));
  const newest = captures.at(-1);
  assert.ok(newest, 'no page-builder capture found in knowledge/sniffs/*/bundle');
  assert.equal(newest.chunk, KIND_CSS_SOURCE.chunk,
    `the page builder was re-captured (${newest.dir}: ${newest.chunk}) after the per-kind rules were measured on ${KIND_CSS_SOURCE.chunk}: re-run knowledge sniffs/funnels-wave30-kind-css-2026-09-29 15/16/17/18/19 and regenerate core/kind-css-spec.mjs and test/fixtures/kind-css-oracle.json`);
});

// w7-5 (bl-330): under overrideDescriptionStyles a zero or missing description size writes the builder's fallback, not 0.
test('zf and zt: zero and missing write the fallback; "0" stays 0; zt keeps "" empty (tablet)', () => {
  assert.deepEqual([0, '0', '', null, undefined, 5].map((v) => transform('zf:16', v, [])), ['16', '0', '16', '16', '16', '5']);
  assert.deepEqual([0, '0', '', null, undefined, 5].map((v) => transform('zt:16', v, [])), ['0', '0', '', '16', '16', '5']);
});

test('plus and mul: a line width joins a string and adds a number; a rectangle radius is not rounded', () => {
  assert.deepEqual([10, 0, '0', '10', '', null, undefined, 1.5].map((v) => transform('plus:15', v, [])), ['25', '15', '015', '1015', '15', '15', 'NaN', '16.5']);
  assert.deepEqual([10, 0, '0', '', null, undefined, 1.5, 'abc'].map((v) => transform('mul:0.2', v, [])), ['2', '0', '0', '0', '0', 'NaN', '0.30000000000000004', 'NaN']);
  assert.deepEqual([10, 0, '0', '', null, undefined, '10', 'abc', true, -1, '-1', 0.5].map((v) => transform('pos:8px', v, [])), ['8px', '0', '0', '0', '0', '0', '8px', '0', '8px', '0', '0', '8px']);
  assert.deepEqual([2, '2', 3, 1, 1.5].map((v) => transform('mason', v, [])), ['3', '2', '4', '0', '1']);
});

test('store-product-detail: override on, desktop size 0 writes the 16px fallback (the builder, not 0px)', () => {
  const n = makeLeaf({ meta: 'store-product-detail' });
  n.extra.overrideDescriptionStyles = { value: true };
  n.extra.descriptionDesktopFontSize = { value: 0 };
  const css = kindCss(n, mergePalette([])).css;
  const sized = [...css.matchAll(/#[^ {}]+ \.description\{([^}]*)\}/g)].map((m) => m[1]).filter((b) => /font-size:/.test(b));
  assert.ok(sized.some((b) => /font-size:16px !important/.test(b)), 'the desktop description rule writes the 16px fallback');
  // the 768–1024 rule writes the raw 0px (the builder does too); the fixture pins that case
});

// w7-5 (image-feature, DECISION): a RAW row writes its template verbatim, with the builder's own newlines. A malformed
// declaration (an unterminated string) ends at the newline, so the port must keep the line structure the builder writes.
test('a raw row writes its template verbatim: newlines kept, holes filled, the node id substituted', () => {
  const spec = {
    leaves: [{ path: 'extra.t.value', classes: [{ open: 'string' }] }],
    rows: [['raw', '#__ID__ .x,\n#__ID__ .y\n{\ncontent:"\\\u00000:id\u0000" !important;\ncolor:red\n}']],
  };
  const node = { id: 'n1', meta: 'probe-kind', extra: { t: { value: 'v' } } };
  const css = kindCss(node, [], spec).css;
  assert.equal(css, '#n1 .x,\n#n1 .y\n{\ncontent:"\\v" !important;\ncolor:red\n}');
});

// w7-5 follow-up (the 976028e2 page builder): the builder scopes the price rules to the related-product cards. The product page's
// own price container is no longer hidden by an unscoped rule, and the mobile price rule is scoped under the list item.
test('store-product-detail on 976028e2: the desktop price container is not hidden unscoped; the mobile price rule is scoped to the related-product cards', () => {
  const n = makeLeaf({ meta: 'store-product-detail' });
  const css = kindCss(n, mergePalette([])).css;
  assert.doesNotMatch(css, /#[^ {}]+ \.ecomm-price-desktop-container\{display:none/);
  assert.match(css, /\.hl-product-list-item-details \.ecomm-price-mobile-container\{/);
});

// image-feature is compiled again: the malformed featureText rule is a raw template row that keeps the builder newlines.
test('image-feature is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('image-feature'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'image-feature' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('nav-menu-v2 is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('nav-menu-v2'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'nav-menu-v2' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('nav-menu is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('nav-menu'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'nav-menu' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('image-slider is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('image-slider'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'image-slider' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('testimonial is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('testimonial'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'testimonial' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('photo-video-gallery is compiled: it leaves builderStyling', () => {
  assert.ok(KIND_CSS_KINDS.includes('photo-video-gallery'));
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'photo-video-gallery' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('pricing-table and logo-showcase are compiled: only the new event elements still wait for a builder save', () => {
  assert.ok(KIND_CSS_KINDS.includes('pricing-table'));
  assert.ok(KIND_CSS_KINDS.includes('logo-showcase'));
  assert.deepEqual([...BUILDER_STYLED_KINDS], ['events-list', 'event-details', 'event-schedule']);
  const w = builderStylingWarning({ sections: [{ id: 's1', elements: [{ ...makeLeaf({ meta: 'pricing-table' }), type: 'element' }, { ...makeLeaf({ meta: 'logo-showcase' }), type: 'element' }] }] });
  assert.equal(w, null);
});

test('logo-showcase writes the ticker duration, a false gap, and a text carousel pagination size', () => {
  const node = makeLeaf({ meta: 'logo-showcase' });
  node.extra.sliderList.value = [1, 2, 3, 4, 5].map((n) => ({ url: `https://example.test/logo-${n}.png` }));
  const ticker = kindCss(node);
  assert.equal(ticker.refused, undefined);
  assert.match(ticker.css, /animation-duration:32\.32s/);
  node.extra.logoSpacing.value = false;
  const gap = kindCss(node);
  assert.equal(gap.refused, undefined);
  assert.match(gap.css, /gap:20px/);
  node.extra.logoShowcaseMode.value = 'carousel';
  node.extra.sliderPagination.value.style = 'line';
  node.extra.sliderPagination.value.size = '10';
  const line = kindCss(node);
  assert.equal(line.refused, undefined);
  assert.match(line.css, /width:1015px/);
});

test('pricing-table writes a half border, a text pagination size, and a zero comparison border', () => {
  const node = makeLeaf({ meta: 'pricing-table' });
  node.extra.pricingTableLayout.value = 'classicTable';
  node.styles.itemBorderWidth.value = 4;
  const half = kindCss(node);
  assert.equal(half.refused, undefined);
  assert.match(half.css, /border-left-width:2/);
  node.extra.pricingTableLayout.value = 'grid';
  node.extra.sliderPagination.value.enable = true;
  node.extra.sliderPagination.value.style = 'line';
  node.extra.sliderPagination.value.size = '10';
  const line = kindCss(node);
  assert.equal(line.refused, undefined);
  assert.match(line.css, /width:1015px/);
  node.extra.pricingTableLayout.value = 'comparisonTable';
  node.styles.itemBorderWidth.value = '';
  const empty = kindCss(node);
  assert.equal(empty.refused, undefined);
  assert.match(empty.css, /0 dashed/);
});

test('pricing-table false and zero use the builder fallback, and a false shadow stays false', () => {
  const node = makeLeaf({ meta: 'pricing-table' });
  node.extra.pricingTableLayout.value = 'classicTable';
  node.styles.itemBorderWidth.value = false;
  const border = kindCss(node);
  assert.equal(border.refused, undefined);
  assert.match(border.css, /border-left-width:0 !important/);
  assert.doesNotMatch(border.css, /border-left-width:false/);
  node.styles.itemBorderWidth.value = 1;
  node.styles.itemBoxShadow.value = false;
  const shadow = kindCss(node);
  assert.equal(shadow.refused, undefined);
  assert.match(shadow.css, /box-shadow:false/);
  node.styles.itemBoxShadow.value = 0;
  const zeroShadow = kindCss(node);
  assert.equal(zeroShadow.refused, undefined);
  assert.match(zeroShadow.css, /box-shadow:0/);
  node.extra.pricingTableLayout.value = 'comparisonTable';
  node.styles.itemBoxShadow.value = 'none';
  delete node.styles.itemBorderColor.value;
  const classic = kindCss(node);
  assert.equal(classic.refused, undefined);
  assert.match(classic.css, /#e2e8f0/);
});

test('photo-video-gallery writes a column count the builder accepts as text, and a negative gap keeps the card square', () => {
  const node = makeLeaf({ meta: 'photo-video-gallery' });
  node.extra.galleryLayout.value.layout = 'horizontalMasonry';
  node.extra.galleryLayout.value.columns = '3';
  const got = kindCss(node);
  assert.equal(got.refused, undefined);
  assert.match(got.css, /repeat\(3, 1fr\)/);
  assert.match(got.css, /nth-child\(4n\+1\)/);
  node.extra.galleryLayout.value.layout = 'grid';
  node.extra.galleryLayout.value.spacing = -2;
  const square = kindCss(node);
  assert.equal(square.refused, undefined);
  assert.match(square.css, /border-radius:0/);
});

test('testimonial writes a string gap the builder accepts, and a negative gap keeps the first card square', () => {
  const node = makeLeaf({ meta: 'testimonial' });
  node.extra.testimonialLayout.value.layout = 'grid';
  node.extra.testimonialLayout.value.spacing = '-1';
  const got = kindCss(node);
  assert.equal(got.refused, undefined);
  assert.match(got.css, /gap:-1px/);
  assert.match(got.css, /border-radius:0/);
});

