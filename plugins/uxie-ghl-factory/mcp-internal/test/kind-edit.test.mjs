// An edit of a page element whose own style is compiled here (core/kind-css.mjs), beyond the order and store elements.
// Until the check of 25 December an edit outside the measured inputs was refused for these kinds, although it worked in 1.53.0,
// and a small edit wrote the whole style again, over the CSS that somebody had added to the element.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLeaf, makeColumn, makeSection, buildPageData, resetIds, val, kindLayerCss, kindCssRefusal } from '../core/funnel-pages.mjs';
import { applyPageEdits, findNode } from '../core/page-edit.mjs';
import { changesOf, mergeCss, valueIn } from '../core/css-merge.mjs';
import { kindLayerFor, KIND_CSS_KINDS, WHOLE_STYLE_KINDS } from '../core/kind-css.mjs';

const KINDS = KIND_CSS_KINDS.filter((k) => !WHOLE_STYLE_KINDS.has(k));
const kindLayer = kindLayerFor({ css: kindLayerCss, refusal: kindCssRefusal });
const px = (n) => ({ value: n, unit: 'px' });
const pageOf = (meta, extra = {}, own = '') => {
  resetIds();
  const leaf = JSON.parse(JSON.stringify(makeLeaf({ meta, ...extra })));
  const col = makeColumn({ children: [leaf], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [leaf], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  section.general = { ...(section.general ?? {}), sectionStyles: `${section.general?.sectionStyles ?? ''}${kindLayerCss(leaf, [])}${own.split('ID').join(leaf.id)}` };
  return { id: leaf.id, data: buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] }) };
};
const edit = (data, id, change) => applyPageEdits(data, [{ op: 'set', nodeId: id, ...change }], { kindLayer });
const sheetOf = (data) => data.sections[0].general.sectionStyles;

test('there are twenty-five such kinds', () => assert.equal(KINDS.length, 25));

for (const meta of KINDS) {
  test(`${meta}: an ordinary look that nobody measured is stored and written, not refused`, () => {
    for (const styles of [{ backgroundColor: val('#fafafa') }, { marginTop: px(24) }, { paddingLeft: px(12) }, { width: { value: 80, unit: '%' } }]) {
      const { id, data } = pageOf(meta);
      const { pageData, errors, report } = edit(data, id, { styles });
      assert.deepEqual(errors, [], `${meta} ${Object.keys(styles)}`);
      assert.notEqual(sheetOf(pageData), sheetOf(data), `${meta} ${Object.keys(styles)}: a rule is written`);
      const { node } = findNode(pageData, id);
      if (kindCssRefusal(node, [])) assert.match(report[0].changed.join(' '), /saved once in the page builder/, `${meta}: it says what is still missing`);
    }
  });
  test(`${meta}: a small edit leaves the element's own CSS alone`, () => {
    const { id, data } = pageOf(meta, {}, '#ID{padding-top:99px}');
    const { pageData, errors } = edit(data, id, { styles: { marginBottom: px(31) } });
    assert.deepEqual(errors, []);
    assert.equal(valueIn(sheetOf(pageData), `#${id}`, 'padding-top'), '99px');
  });
}

test('a stored element with an unmeasured value can still get another text', () => {
  const { id, data } = pageOf('faq');
  findNode(data, id).node.styles.backgroundColor = val('#eeeeee');
  const { pageData, errors } = edit(data, id, { title: 'Questions' });
  assert.deepEqual(errors, []);
  assert.equal(findNode(pageData, id).node.title, 'Questions');
});

test('a measured change of the kind writes the style of the kind, and only what changes', () => {
  let tried = 0;
  for (const meta of KINDS) {
    const { id, data } = pageOf(meta), { node } = findNode(data, id);
    for (const [key, v] of Object.entries(node.extra ?? {})) {
      if (typeof v?.value !== 'number') continue;
      const other = { ...v, value: v.value + 3 }, next = structuredClone(node); next.extra[key] = other;
      if (kindCssRefusal(next, []) || kindLayerCss(next, []) === kindLayerCss(node, [])) continue;
      const { pageData, errors } = edit(data, id, { extra: { [key]: other } });
      assert.deepEqual(errors, []);
      const want = changesOf(kindLayerCss(node, []), kindLayerCss(next, []));
      assert.equal(mergeCss(sheetOf(pageData), want), sheetOf(pageData), `${meta} ${key}: the sheet holds the new values`);
      assert.notEqual(sheetOf(pageData), sheetOf(data)); tried += 1;
    }
  }
  assert.ok(tried >= 5, `only ${tried} changes were tried`);
});

test('a set that changes nothing is still told as that', () => {
  const { id, data } = pageOf('faq');
  findNode(data, id).node.styles.backgroundColor = val('#eeeeee');
  assert.match(JSON.stringify(edit(data, id, {}).errors), /changes nothing/);
});

test('the order and store elements keep their rule: an unmeasured state is refused', () => {
  const { id, data } = pageOf('store-pdp-v2-title');
  const { errors } = edit(data, id, { extra: { someFutureKnob: { value: 1 } } });
  assert.equal(errors.length, 1);
  assert.match(errors[0].error ?? JSON.stringify(errors[0]), /not measured/);
});
