// build_funnel_page edit mode: changes land on the named node only, in BOTH stylesheets the page has.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeLeaf, makeColumn, makeSection, buildPageData, resetIds, val, leafStyleCss } from '../core/funnel-pages.mjs';
import { applyPageEdits, findNode, verifyEdits } from '../core/page-edit.mjs';

const fixture = () => {
  resetIds();
  const h = makeLeaf({ meta: 'heading', extra: { text: val('<h1>Old</h1>') } });
  const p = makeLeaf({ meta: 'paragraph', extra: { text: val('<p>Body</p>') } });
  const col = makeColumn({ children: [h, p], widthPct: 100 });
  const section = makeSection({ columns: [{ col, leaves: [h, p], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L' });
  return { h, p, col, section, data: buildPageData({ pageId: 'P', stepId: 'S', funnelId: 'F', locationId: 'L', sections: [section] }) };
};

test('set merges extra into the node and its canonical element copy, leaving siblings alone', () => {
  const { h, p, data } = fixture();
  const { pageData, errors } = applyPageEdits(data, [{ op: 'set', nodeId: h.id, extra: { text: val('<h1>New</h1>') } }]);
  assert.deepEqual(errors, []);
  const node = findNode(pageData, h.id).node;
  assert.equal(node.extra.text.value, '<h1>New</h1>');
  assert.equal(node.element.extra.text.value, '<h1>New</h1>');
  assert.equal(findNode(pageData, p.id).node.extra.text.value, '<p>Body</p>');
  assert.equal(findNode(data, h.id).node.extra.text.value, '<h1>Old</h1>', 'input is not mutated');
});

test('a styles edit also appends the compiled rule to the section stylesheet the public renderer serves', () => {
  const { h, data } = fixture();
  const { pageData, report } = applyPageEdits(data, [{ op: 'set', nodeId: h.id, styles: { color: val('#ff0000') } }], { compileStyles: (id, _m, s) => leafStyleCss(id, s) });
  const hit = findNode(pageData, h.id);
  assert.equal(hit.node.styles.color.value, '#ff0000');
  assert.match(hit.section.general.sectionStyles, new RegExp(`\\.${h.id}\\{[^}]*color:#ff0000`));
  assert.ok(report[0].changed.includes('section.general.sectionStyles'));
});

test('remove-node drops the node, its descendants and its id from the parent child[]', () => {
  const { col, h, p, data } = fixture();
  const { pageData } = applyPageEdits(data, [{ op: 'remove-node', nodeId: col.id }]);
  for (const id of [col.id, h.id, p.id]) assert.equal(findNode(pageData, id), null, id);
  for (const e of pageData.sections[0].elements) assert.ok(!(e.child ?? []).includes(col.id));
});

test('unknown ids and sections as set targets are refused per op, not thrown', () => {
  const { section, data } = fixture();
  const { errors } = applyPageEdits(data, [{ op: 'set', nodeId: 'nope', extra: {} }, { op: 'set', nodeId: section.id, extra: { a: 1 } }, { op: 'frob' }]);
  assert.equal(errors.length, 3);
});

test('append-section then verifyEdits reads each op back from a stored copy', () => {
  const { data } = fixture();
  resetIds();
  const x = makeLeaf({ meta: 'heading', extra: { text: val('<h2>Added</h2>') }, salt: 'E' });
  const c = makeColumn({ children: [x], widthPct: 100, salt: 'E' });
  const s = makeSection({ columns: [{ col: c, leaves: [x], widthPct: 100 }], pageId: 'P', funnelId: 'F', locationId: 'L', salt: 'E' });
  const { pageData, report } = applyPageEdits(data, [{ op: 'append-section', section: s }]);
  assert.equal(pageData.sections.length, 2);
  assert.equal(pageData.sections[1].sequence, 1);
  assert.deepEqual(verifyEdits(pageData, report), [{ sectionId: s.id, present: true }]);
  assert.deepEqual(verifyEdits(data, report), [{ sectionId: s.id, present: false }]);
});

test('verifyEdits reports a set that read back with the OLD value as not applied', () => {
  const { h, data } = fixture();
  const { report } = applyPageEdits(data, [{ op: 'set', nodeId: h.id, extra: { text: val('<h1>New</h1>') } }]);
  assert.deepEqual(verifyEdits(data, report), [{ nodeId: h.id, present: true, applied: false, notApplied: ['extra.text'] }]);
});

test('checkPageTarget refuses a wrong step name, a foreign page and an ambiguous owner', async () => {
  const { checkPageTarget } = await import('../core/page-edit.mjs');
  const funnel = { steps: [{ id: 's1', name: 'Optin', pages: ['p1'] }, { id: 's2', name: 'Thanks', pages: [{ id: 'p2' }] }] };
  assert.equal(checkPageTarget(funnel, { stepId: 's1', pageId: 'p1', stepName: 'Optin' }).ok, true);
  assert.equal(checkPageTarget(funnel, { stepId: 's2', pageId: 'p2', stepName: 'Thanks' }).ok, true);
  assert.match(checkPageTarget(funnel, { stepId: 's1', pageId: 'p1', stepName: 'optin' }).reason, /named "Optin"/);
  assert.match(checkPageTarget(funnel, { stepId: 's1', pageId: 'p2', stepName: 'Optin' }).reason, /not a page of step/);
  assert.match(checkPageTarget(funnel, { stepId: 'nope', pageId: 'p1', stepName: 'Optin' }).reason, /no step/);
  const twice = { steps: [{ id: 's1', name: 'A', pages: ['p1'] }, { id: 's2', name: 'B', pages: ['p1'] }] };
  assert.match(checkPageTarget(twice, { stepId: 's1', pageId: 'p1', stepName: 'A' }).reason, /ambiguous/);
});

test('page op: tracking code merges, custom CSS replaces only its own suffix of the compiled sheet, background lands in settings', async () => {
  const { data } = fixture();
  const d = structuredClone(data);
  d.pageStyles = ':root{--x:1}#hl_main_popup{width:720px} \n /* old */.a{color:red}';
  d.general.general.pageStyles = '/* old */.a{color:red}';
  const { pageData, report, errors } = applyPageEdits(d, [{ op: 'page', trackingCode: { headerCode: '<!--H-->' }, customCss: '/* new */.b{color:blue}', background: { imageUrl: 'https://example.com/bg.png', color: '#fff' } }]);
  assert.deepEqual(errors, []);
  assert.equal(pageData.trackingCode.headerCode, '<!--H-->');
  assert.equal(pageData.trackingCode.footerCode, '');
  assert.equal(pageData.general.general.pageStyles, '/* new */.b{color:blue}');
  assert.ok(pageData.pageStyles.startsWith(':root{--x:1}#hl_main_popup{width:720px}'), 'the builder part is kept');
  assert.ok(pageData.pageStyles.endsWith('/* new */.b{color:blue}'));
  assert.ok(!pageData.pageStyles.includes('/* old */'), 'the old custom CSS is gone');
  assert.equal(pageData.settings.settings.background.bgImage.value.url, 'https://example.com/bg.png');
  assert.equal(pageData.settings.settings.background.backgroundColor.value, '#fff');
  assert.deepEqual(verifyEdits(pageData, report), [{ page: true, applied: true }]);
  assert.deepEqual(verifyEdits(d, report)[0].applied, false);
});

test('an empty page op is refused, and seoMeta keeps every builder key while the caller overrides', async () => {
  const { seoMeta, seoDiff, SEO_KEYS } = await import('../core/page-edit.mjs');
  const { data } = fixture();
  assert.equal(applyPageEdits(data, [{ op: 'page' }]).errors.length, 1);
  const m = seoMeta({ title: 'Old', author: 'A', language: 'en' }, { title: 'New', description: 'D' });
  assert.deepEqual(Object.keys(m).sort(), [...SEO_KEYS].sort());
  assert.equal(m.title, 'New'); assert.equal(m.author, 'A'); assert.equal(m.description, 'D');
  assert.deepEqual(seoDiff({ title: 'New', description: 'D' }, { title: 'New', description: 'D' }), []);
  assert.deepEqual(seoDiff({ title: 'Old' }, { title: 'New' }), ['title']);
});

test('set title renames the element (Element name), verifies by value, and leaves siblings alone', () => {
  const { h, p, data } = fixture();
  const { pageData, report, errors } = applyPageEdits(data, [{ op: 'set', nodeId: p.id, title: 'Intro copy' }]);
  assert.deepEqual(errors, []);
  assert.deepEqual(report[0].changed, ['title']);
  assert.equal(findNode(pageData, p.id).node.title, 'Intro copy');
  assert.equal(findNode(pageData, h.id).node.title, 'heading');
  assert.equal(findNode(data, p.id).node.title, 'paragraph', 'input is not mutated');
  assert.equal(verifyEdits(pageData, report)[0].applied, true);
  const stale = structuredClone(pageData); findNode(stale, p.id).node.title = 'paragraph';
  assert.deepEqual(verifyEdits(stale, report)[0].notApplied, ['title'], 'a title that did not land is reported');
});

// w7-1 (bl-498, bl-530): page op appends keep what is stored, and a replace that drops stored lines says so.
const pageFixture = (over = {}) => {
  const { data } = fixture();
  const d = structuredClone(data);
  d.pageStyles = ':root{--x:1}'; d.general.general.pageStyles = '.a{color:red}';
  d.trackingCode = { headerCode: '', footerCode: '', ...over.trackingCode };
  return d;
};
const count = (text, part) => text.split(part).length - 1;

test('appendCss adds to the stored sheet and keeps the old rules', () => {
  const d = pageFixture();
  const { pageData, errors } = applyPageEdits(d, [{ op: 'page', appendCss: '.b{color:blue}' }]);
  assert.deepEqual(errors, []);
  assert.match(pageData.general.general.pageStyles, /^\.a\{color:red\}/, 'the stored rule is kept');
  assert.match(pageData.general.general.pageStyles, /\/\* uxie:append:[0-9a-f]{8} \*\/\.b\{color:blue\}\/\* \/uxie:append \*\/$/);
  assert.match(pageData.pageStyles, /^:root\{--x:1\}/, 'the builder part is kept');
  assert.match(pageData.pageStyles, /\/\* uxie:append:[0-9a-f]{8} \*\/\.b\{color:blue\}\/\* \/uxie:append \*\/$/, 'the public copy ends with the block');
  assert.equal(d.general.general.pageStyles, '.a{color:red}', 'input is not mutated');
});

test('appendCss twice with the same block appends once', () => {
  const first = applyPageEdits(pageFixture(), [{ op: 'page', appendCss: '.b{color:blue}' }]).pageData;
  const second = applyPageEdits(first, [{ op: 'page', appendCss: '.b{color:blue}' }]);
  assert.deepEqual(second.errors, []);
  assert.equal(count(second.pageData.general.general.pageStyles, '.b{color:blue}'), 1);
  assert.equal(count(second.pageData.pageStyles, '.b{color:blue}'), 1);
});

test('appendHeaderCode keeps an existing <script> and adds a <link> (the bl-530 repro)', () => {
  const d = pageFixture({ trackingCode: { headerCode: '<script src="x.js"></script>' } });
  const link = '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">';
  const { pageData, errors, report } = applyPageEdits(d, [{ op: 'page', appendHeaderCode: link }]);
  assert.deepEqual(errors, []);
  assert.match(pageData.trackingCode.headerCode, /^<script src="x\.js"><\/script>/);
  assert.match(pageData.trackingCode.headerCode, new RegExp(`<!-- uxie:append:[0-9a-f]{8} -->${link.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}<!-- /uxie:append -->$`));
  assert.equal(report[0].droppedContent, undefined);
});

test('appendFooterCode adds to the footer once, leaving the header alone', () => {
  const d = pageFixture({ trackingCode: { headerCode: '<!--H-->' } });
  const once = applyPageEdits(d, [{ op: 'page', appendFooterCode: '<!--F-->' }]);
  const twice = applyPageEdits(once.pageData, [{ op: 'page', appendFooterCode: '<!--F-->' }]);
  assert.equal(twice.pageData.trackingCode.headerCode, '<!--H-->');
  assert.equal(count(twice.pageData.trackingCode.footerCode, '<!--F-->'), 1);
});

test('customCss replace that drops a stored rule reports droppedContent', () => {
  const d = pageFixture();
  d.general.general.pageStyles = '.a{color:red}\n.keep{margin:0}';
  const { report, errors } = applyPageEdits(d, [{ op: 'page', customCss: '.a{color:red}' }]);
  assert.deepEqual(errors, []);
  assert.equal(report[0].droppedContent[0].field, 'customCss');
  assert.ok(report[0].droppedContent[0].droppedLines >= 1);
  assert.equal(report[0].droppedContent[0].storedChars, '.a{color:red}\n.keep{margin:0}'.length);
  assert.equal(report[0].droppedContent[0].sentChars, '.a{color:red}'.length);
});

test('a replace that only adds reports no droppedContent', () => {
  const d = pageFixture();
  const { report } = applyPageEdits(d, [{ op: 'page', customCss: '.a{color:red}\n.b{color:blue}' }]);
  assert.equal(report[0].droppedContent, undefined);
});

test('a trackingCode headerCode replace that drops stored HTML reports droppedContent with its field name', () => {
  const d = pageFixture({ trackingCode: { headerCode: '<script src="x.js"></script>' } });
  const { report } = applyPageEdits(d, [{ op: 'page', trackingCode: { headerCode: '<link rel="stylesheet" href="y.css">' } }]);
  assert.equal(report[0].droppedContent[0].field, 'trackingCode.headerCode');
});

test('appendCss and customCss in one op is refused, naming both keys', () => {
  const { errors } = applyPageEdits(pageFixture(), [{ op: 'page', appendCss: '.b{color:blue}', customCss: '.c{}' }]);
  assert.equal(errors.length, 1);
  assert.match(errors[0].error, /appendCss/);
  assert.match(errors[0].error, /customCss/);
});

test('verifyEdits reads an appended block back from the stored copy: present once, at the end', () => {
  const { pageData, report } = applyPageEdits(pageFixture(), [{ op: 'page', appendCss: '.b{color:blue}' }]);
  assert.deepEqual(verifyEdits(pageData, report), [{ page: true, applied: true }]);
  const doubled = structuredClone(pageData); doubled.general.general.pageStyles += doubled.general.general.pageStyles.slice(doubled.general.general.pageStyles.indexOf('/* uxie'));
  assert.equal(verifyEdits(doubled, report)[0].applied, false, 'a block present twice is not applied');
  assert.equal(verifyEdits(pageFixture(), report)[0].applied, false, 'the stored copy without the block is not applied');
});

// ---- Task 11: a set that names nothing it can change is refused, never "applied" (bl-1246) ----
test('bl-1246: set {nodeId, html} on a paragraph is refused and says extra.text.value', () => {
  const { p, data } = fixture();
  const { report, errors, pageData } = applyPageEdits(data, [{ op: 'set', nodeId: p.id, html: '<p>New</p>' }]);
  assert.equal(errors.length, 1);
  assert.match(report[0].error, /html/);
  assert.match(report[0].error, /extra: \{text: \{value:/);
  assert.equal(findNode(pageData, p.id).node.extra.text.value, '<p>Body</p>');
});

test('a set that changes nothing is never "applied"', () => {
  const { p, section, data } = fixture();
  for (const edit of [{ op: 'set', nodeId: p.id }, { op: 'set', nodeId: p.id, extra: {} }, { op: 'set', nodeId: p.id, styles: {} }, { op: 'set', nodeId: section.id, styles: {} }]) {
    const { report, errors } = applyPageEdits(data, [edit]);
    assert.equal(errors.length, 1, JSON.stringify(edit));
    assert.match(report[0].error, /changes nothing/);
  }
  assert.equal(verifyEdits(data, [{ op: 'set', nodeId: p.id, changed: [], expect: {} }])[0].applied, false);
});

test('a section set with an empty value clears what is stored; it "changes nothing" only when nothing is stored', () => {
  const { section, data } = fixture();
  const styled = applyPageEdits(data, [{ op: 'set', nodeId: section.id, customClass: ['hero'], mobileStyles: { paddingTop: 7 }, visibility: { hideMobile: true } }]);
  assert.deepEqual(styled.errors, []); assert.match(findNode(styled.pageData, section.id).section.general.sectionStyles, /padding-top:7px/);
  const stored = (page) => findNode(page, section.id).node;
  const cases = [[{ customClass: [] }, (n) => n.extra.customClass.value, []], [{ mobileStyles: {} }, (n) => n.mobileStyles, {}], [{ visibility: {} }, (n) => n.extra.visibility.value.hideMobile, false]];
  for (const [change, get, want] of cases) {
    const edit = { op: 'set', nodeId: section.id, ...change };
    const { report, errors, pageData } = applyPageEdits(styled.pageData, [edit]);
    assert.deepEqual(errors, [], JSON.stringify(change)); assert.deepEqual(get(stored(pageData)), want);
    assert.equal(verifyEdits(pageData, report)[0].applied, true, JSON.stringify(change));
    assert.equal(verifyEdits(styled.pageData, report)[0].applied, false, `${JSON.stringify(change)}: the old value is still stored`);
    assert.equal(applyPageEdits(data, [edit]).errors.length, 1, `${JSON.stringify(change)}: nothing is stored`); assert.equal(applyPageEdits(pageData, [edit]).errors.length, 1);
  }
  // The rule of a map that was cleared leaves the sheet too; a sheet that the builder wrote says that it can stay.
  const cleared = applyPageEdits(styled.pageData, [{ op: 'set', nodeId: section.id, mobileStyles: {} }]);
  assert.doesNotMatch(findNode(cleared.pageData, section.id).section.general.sectionStyles, /padding-top:7px/);
  const minified = structuredClone(styled.pageData); const sheet = findNode(minified, section.id).section.general; sheet.sectionStyles = sheet.sectionStyles.replaceAll('{', ' {');
  assert.match(applyPageEdits(minified, [{ op: 'set', nodeId: section.id, mobileStyles: {} }]).report[0].changed.join(' '), /note: the old rules/);
});

test('customClass "" clears the classes of a section, as [] does; a set that comes to nothing is refused before the write', () => {
  const { section, data } = fixture();
  const styled = applyPageEdits(data, [{ op: 'set', nodeId: section.id, customClass: ['hero'] }]).pageData;
  const { report, errors, pageData } = applyPageEdits(styled, [{ op: 'set', nodeId: section.id, customClass: '' }]);
  assert.deepEqual(errors, []); assert.deepEqual(findNode(pageData, section.id).node.extra.customClass.value, []);
  assert.equal(verifyEdits(pageData, report)[0].applied, true); assert.equal(verifyEdits(styled, report)[0].applied, false);
  for (const edit of [{ customClass: '' }, { customClass: '', styles: {} }, { styles: null }, { customClass: null }, { bgImage: null, visibility: null }]) {
    const r = applyPageEdits(data, [{ op: 'set', nodeId: section.id, ...edit }]);
    assert.equal(r.errors.length, 1, JSON.stringify(edit)); assert.match(r.report[0].error, /changes nothing/);
  }
  assert.equal(applyPageEdits(styled, [{ op: 'set', nodeId: section.id, customClass: ['hero', ''] }]).errors.length, 1, 'an empty class name in a list is still a mistake');
  assert.equal(applyPageEdits(styled, [{ op: 'set', nodeId: section.id, customClass: '', width: 'wide' }]).errors.length, 0);
});

test('a section key on an element is refused by name, not dropped', () => {
  const { h, data } = fixture();
  const { report, errors } = applyPageEdits(data, [{ op: 'set', nodeId: h.id, title: 'Head', visibility: { hideMobile: true } }]);
  assert.equal(errors.length, 1);
  assert.match(report[0].error, /visibility.*section/);
});
