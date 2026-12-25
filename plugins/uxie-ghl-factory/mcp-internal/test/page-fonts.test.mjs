// Page fonts (bl-267 + page typography): every family goes through a page variable named as the builder names
// it, so a later builder save — which recomputes fontsToLoad from var(--…) references only — keeps it loading.
// Measured: knowledge sniffs/funnels-wave12-structure-tool-2026-09-28/live-page.typography-differential.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { fontSlug, fontRegistry, setRootVars, typographyFamily, typographyRule, fontsNamedIn } from '../core/page-fonts.mjs';
import { applyPageEdits, verifyEdits } from '../core/page-edit.mjs';

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');

test('slugs are the builder\'s createRootVarLabel: deterministic, same font = same var', () => {
  assert.equal(fontSlug('Playfair Display'), '--playfair-display');
  assert.equal(fontSlug("'Lobster'"), '--lobster');
  assert.equal(fontSlug('Playfair Display'), fontSlug('Playfair Display'));
  const reg = fontRegistry();
  assert.equal(reg.ref('Playfair Display'), 'var(--playfair-display)');
  assert.equal(reg.ref('Playfair Display'), 'var(--playfair-display)');
  assert.deepEqual(reg.families(), ['Playfair Display']);
});

test('two different families never share a slug — a clash is refused', () => {
  const reg = fontRegistry(['Open Sans']);
  assert.throws(() => reg.ref('open-sans'), /would share the page variable --open-sans/);
  assert.throws(() => fontRegistry(['Open Sans', 'OPEN SANS']), /would share/);
  // distinct names, distinct slugs
  const r2 = fontRegistry(['Lato', 'Lora']);
  assert.deepEqual(Object.keys(r2.vars()), ['--lato', '--lora']);
});

test('generic keywords, var() values and fallback stacks', () => {
  const reg = fontRegistry();
  assert.equal(reg.ref('inherit'), 'inherit');
  assert.equal(reg.ref('var(--headlinefont)'), 'var(--headlinefont)');
  assert.equal(reg.ref('Inter, sans-serif'), 'var(--inter), sans-serif');
  assert.deepEqual(reg.families(), ['Inter']);
});

test(':root variables are rewritten in place (the builder block must not win), missing ones prepended', () => {
  const builder = ":root{ --white: #ffffff;\n--headlinefont: 'Default';\n--contentfont: 'Default'; } .x{} custom";
  const out = setRootVars(builder, { '--headlinefont': "'Playfair Display'", '--lato': "'Lato'" });
  assert.ok(out.includes("--headlinefont: 'Playfair Display';"));
  assert.ok(out.startsWith(":root{--lato:'Lato'}"));
  assert.ok(out.endsWith('custom'));
  assert.equal(setRootVars('', {}), '');
});

const deps = () => ({ state: {}, makeGw: () => ({ call: async () => { throw new Error('no network in a preview'); } }) });
const base = { locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1' };

test('compose preview accepts page typography, font: headline and literal fonts', async () => {
  // Capture the page the tool would write by making the preview fail open: read it off the audit path instead.
  const r = await tool.handler({ ...base, typography: { headlineFont: 'Playfair Display' },
    sections: [{ columns: [{ elements: [
      { meta: 'heading', html: '<h1>A</h1>', font: 'headline' },
      { meta: 'heading', html: '<h2>B</h2>', css: { font: 'Lobster', color: '#111', size: 30 } },
      { meta: 'paragraph', html: '<p>C</p>', styles: { fontFamily: { value: 'Lato' } } },
    ] }] }] }, deps());
  assert.equal(r.code, 'CONFIRM_REQUIRED');
});

test('font: headline without page typography is refused (it would reference an unset variable)', async () => {
  const r = await tool.handler({ ...base, sections: [{ columns: [{ elements: [{ meta: 'heading', font: 'headline' }] }] }] }, deps());
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.match(JSON.stringify(r), /has none set/);
  const clash = await tool.handler({ ...base, sections: [{ columns: [{ elements: [
    { meta: 'heading', css: { font: 'Open Sans', color: '#000', size: 20 } }, { meta: 'paragraph', css: { font: 'open-sans', color: '#000', size: 16 } }] }] }] }, deps());
  assert.equal(clash.code, 'VALIDATION_FAILED');
});

test('compose writes what the builder keeps: var rules, fontsToLoad, :root, typography setting', async () => {
  let written = null;
  const d = { state: {}, rereadOptions: { tries: 1, delays: [0] }, makeGw: () => ({ uid: 'U', call: async (method, path, body) => {
    if (path.startsWith('/funnels/builder/autosave/')) { written = body.pageData; return { ok: true, status: 201, json: {} }; }
    if (path.startsWith('/funnels/builder/page/data')) return { ok: true, status: 200, json: written ?? {} };
    if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { meta: {} } };
    return { ok: true, status: 200, json: [] };
  } }) };
  await tool.handler({ ...base, confirm: true, typography: { headlineFont: 'Playfair Display', contentFont: 'Lato' },
    sections: [{ columns: [{ elements: [
      { meta: 'heading', html: '<h1>A</h1>', font: 'headline' },
      { meta: 'heading', html: '<h2>B</h2>', css: { font: 'Lobster', color: '#111', size: 30 } },
    ] }] }] }, d);
  assert.ok(written, 'autosave body captured');
  const css = written.sections[0].general.sectionStyles;
  const [h1, h2] = written.sections[0].elements.filter((e) => e.type === 'element');
  assert.ok(css.includes(typographyRule(h1.id, 'headline')));
  assert.deepEqual(h1.extra.typography, { value: 'var(--headlinefont)' });
  assert.ok(css.includes(`.c${h2.id}{font-family:var(--lobster);`));
  assert.deepEqual(h2.styles.fontFamily, { value: 'var(--lobster)' });
  for (const f of ['Lobster', 'Playfair Display', 'Lato']) assert.ok(written.general.general.fontsToLoad.includes(f), f);
  assert.match(written.pageStyles, /--headlinefont:'Playfair Display'/);
  assert.match(written.pageStyles, /--lobster:'Lobster'/);
  assert.deepEqual(written.settings.settings.typography.fonts.headlineFont.value, { text: 'Playfair Display', value: 'var(--playfair-display)' });
  assert.equal(typographyFamily(written, 'content'), 'Lato');
});

test('edit: page typography op writes setting + fontsToLoad + :root in place, and verifies all three', () => {
  const pd = { settings: { settings: { typography: { fonts: { headlineFont: { id: 'headlinefont', text: 'Headline Font', value: { text: 'Default', value: 'inherit' } }, contentFont: { id: 'contentfont', text: 'Content Font', value: { text: 'Default', value: 'inherit' } } } } } },
    general: { general: { fontsToLoad: ['Arial'] } }, pageStyles: ":root{ --headlinefont: 'Default'; }", sections: [] };
  const { pageData, report, errors } = applyPageEdits(pd, [{ op: 'page', typography: { headlineFont: 'Playfair Display' } }]);
  assert.equal(errors.length, 0);
  assert.equal(typographyFamily(pageData, 'headline'), 'Playfair Display');
  assert.deepEqual(pageData.general.general.fontsToLoad, ['Arial', 'Playfair Display']);
  assert.ok(pageData.pageStyles.includes("--headlinefont: 'Playfair Display'"));
  assert.ok(pageData.pageStyles.includes("--playfair-display:'Playfair Display'"));
  assert.ok(verifyEdits(pageData, report).every((v) => v.applied));
  assert.equal(verifyEdits(pd, report)[0].applied, false);
});

// Custom (uploaded) fonts: the builder's own stored shape, read off a builder-saved page
// (knowledge sniffs/funnels-wave14-object-tools-2026-09-29 reads-custom-font-shape.json).
const FONT_ROW = { _id: 'CF1', name: 'Pacifico Regular', fontFamily: 'Pacifico', format: 'ttf', url: 'https://cdn.example/media/f.ttf', deleted: false };
const fontDeps = (rows = [FONT_ROW]) => {
  let written = null;
  return { get written() { return written; }, state: {}, rereadOptions: { tries: 1, delays: [0] }, makeGw: () => ({ uid: 'U', call: async (method, path, body) => {
    if (path.startsWith('/funnels/custom-fonts')) return { ok: true, status: 200, json: { data: rows } };
    if (path.startsWith('/funnels/builder/autosave/')) { written = body.pageData; return { ok: true, status: 201, json: {} }; }
    if (path.startsWith('/funnels/builder/page/data')) return { ok: true, status: 200, json: written ?? {} };
    if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { meta: {} } };
    return { ok: true, status: 200, json: [] };
  } }) };
};

test('custom font by id: the builder\'s slot shape, a customFonts entry, :root vars, and NOT in fontsToLoad', async () => {
  const d = fontDeps();
  const r = await tool.handler({ ...base, confirm: true, typography: { headlineFont: { customFontId: 'CF1' }, contentFont: 'Lato' },
    sections: [{ columns: [{ elements: [{ meta: 'heading', html: '<h1>A</h1>', font: 'headline' }] }] }] }, d);
  assert.equal(r.ok, true, JSON.stringify(r));
  const pd = d.written;
  assert.deepEqual(pd.settings.settings.typography.fonts.headlineFont.value, { text: 'Pacifico Regular', value: "'customhl-CF1-Pacifico Regular'" });
  assert.equal(pd.settings.settings.typography.fonts.headlineFont.isCustom, true);
  assert.deepEqual(pd.general.general.customFonts, [{ name: 'Pacifico Regular', url: 'https://cdn.example/media/f.ttf', id: 'CF1', format: 'ttf' }]);
  assert.ok(!pd.general.general.fontsToLoad.some((f) => /Pacifico|customhl/.test(f)));
  assert.ok(pd.general.general.fontsToLoad.includes('Lato'));
  assert.match(pd.pageStyles, /--headlinefont:\s*'customhl-CF1-Pacifico Regular'/);
  assert.match(pd.pageStyles, /--customhl-cf1-pacifico-regular:\s*'customhl-CF1-Pacifico Regular'/);
});

test('an unknown custom font id is refused before anything is composed', async () => {
  const d = fontDeps([]);
  const r = await tool.handler({ ...base, confirm: true, typography: { headlineFont: { customFontId: 'NOPE' } }, sections: [{ columns: [{ elements: [{ meta: 'heading' }] }] }] }, d);
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.match(r.detail, /not on this location/);
  assert.equal(d.written, null);
});

test('edit: page op typography with a custom font writes and verifies the same three stores', () => {
  const f = { custom: true, id: 'CF1', name: 'Pacifico Regular', url: 'https://cdn.example/media/f.ttf', format: 'ttf' };
  const pd = { settings: { settings: { typography: { fonts: { headlineFont: { id: 'headlinefont', text: 'Headline Font', value: { text: 'Default', value: 'inherit' } } } } } },
    general: { general: { fontsToLoad: ['Arial'] } }, pageStyles: ":root{ --headlinefont: 'Default'; }", sections: [] };
  const { pageData, report, errors } = applyPageEdits(pd, [{ op: 'page', typography: { headlineFont: f } }]);
  assert.equal(errors.length, 0);
  assert.equal(pageData.settings.settings.typography.fonts.headlineFont.isCustom, true);
  assert.deepEqual(pageData.general.general.fontsToLoad, ['Arial']);
  assert.equal(pageData.general.general.customFonts[0].id, 'CF1');
  assert.ok(verifyEdits(pageData, report).every((v) => v.applied), JSON.stringify(verifyEdits(pageData, report)));
  assert.equal(verifyEdits(pd, report)[0].applied, false);
});

// ── bl-489: only fonts that a device does not have are requested ───────────────────────────────────────────────────────
const { pageOf, savedPage, para } = await import('./helpers/page-fake.mjs');
const lists = ({ db: { page } }) => [page.general.general.fontsToLoad, page.general.general.fontsToLoadForPreview, page.fontsForPreview];
const styled = (fontFamily) => ({ columns: [{ widthPct: 100, elements: [{ meta: 'paragraph', html: 'x', styles: { fontFamily } }] }] });

test('bl-489: a build asks for the fonts that it uses, and never for one that every device has', async () => {
  const plain = pageOf(); await plain.build({ sections: [para('x')] }); assert.deepEqual(lists(plain), [[], [], []]);
  const p = pageOf(); await p.build({ sections: [styled('Georgia'), styled('Lora'), styled('arial, sans-serif'), styled("'Times New Roman'")], typography: { headlineFont: 'Verdana', contentFont: 'Open Sans' } }); for (const list of lists(p)) assert.deepEqual([...list].sort(), ['Lora', 'Open Sans']);
  for (const name of ['--georgia', '--lora', '--arial', '--times-new-roman', '--verdana', '--open-sans', '--headlinefont']) assert.match(p.db.page.pageStyles, new RegExp(`${name}:\\s*'`), name);
  const named = pageOf(); await named.build({ sections: [para('x')], fonts: ['Arial', 'Lato'] }); assert.deepEqual(lists(named)[0], ['Lato']);
});

test('bl-489: an edit adds no such font, and keeps the list that the page has', async () => {
  const p = await savedPage([para('one')]); p.db.page.general.general.fontsToLoad = ['Arial', 'Lato']; const { id } = p.find('one');
  const r = await p.edit([{ op: 'set', nodeId: id, styles: { fontFamily: 'Georgia' } }, { op: 'page', typography: { headlineFont: 'Verdana', contentFont: 'Lora' } }]); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); assert.deepEqual([...p.db.page.general.general.fontsToLoad].sort(), ['Arial', 'Lato', 'Lora']); assert.match(p.db.page.pageStyles, /--headlinefont:\s*'Verdana'/);
});

test('bl-489: a full build over a page of an older version drops the three fonts that nobody asked for; a font that somebody chose stays', async () => {
  const p = await savedPage([para('one')]); for (const [stored, want] of [[['Arial', 'Georgia', 'Roboto'], []], [['Roboto', 'Lora'], ['Roboto', 'Lora']], [['Georgia'], ['Georgia']]]) { p.db.page.general.general.fontsToLoad = stored; const r = await p.build({ sections: [para('two')] }); assert.deepEqual(p.db.page.general.general.fontsToLoad, want, stored.join()); assert.equal((r.data.kept ?? []).includes('fontsToLoad'), want.length > 0); }
});

test('bl-1587: a build loads a font that only the own CSS or the header code names', async () => {
  const p = pageOf();
  const r = await p.build({ sections: [para('x')], pageStyles: 'h1{font-family:Roboto,sans-serif}', trackingCode: { headerCode: '<link href="https://fonts.googleapis.com/css?family=Lora:400,700" rel="stylesheet">' } });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  for (const list of lists(p)) { assert.ok(list.includes('Roboto'), `Roboto missing from ${list}`); assert.ok(list.includes('Lora'), `Lora missing from ${list}`); }
});

test('bl-1587: a CSS variable, a font shorthand, and a broken family= value still load or refuse cleanly', async () => {
  const vars = pageOf();
  const a = await vars.build({ sections: [para('x')], pageStyles: ":root{--brand:'Merriweather'} h1{font-family:var(--brand)}" });
  assert.equal(a.ok, true, JSON.stringify(a).slice(0, 400));
  assert.ok(lists(vars)[0].includes('Merriweather'), lists(vars)[0].join());
  const short = pageOf();
  const b = await short.build({ sections: [para('x')], pageStyles: 'h1{font:700 32px Merriweather,serif}' });
  assert.equal(b.ok, true, JSON.stringify(b).slice(0, 400));
  assert.ok(lists(short)[0].includes('Merriweather'), lists(short)[0].join());
  const bad = pageOf();
  const c = await bad.build({ sections: [para('x')], pageStyles: 'family=%' });
  assert.notEqual(c.code, 'ENGINE_ABORT', JSON.stringify(c).slice(0, 400));
  assert.equal(c.ok, true, JSON.stringify(c).slice(0, 400));
  assert.equal(lists(bad)[0].includes('%'), false, lists(bad)[0].join());
  assert.doesNotMatch(bad.db.page.pageStyles ?? '', /--%/);
  assert.deepEqual(fontsNamedIn('family=%'), []);
  assert.deepEqual(fontsNamedIn('family=%ZZ'), []);
  const fallback = pageOf();
  const e = await fallback.build({ sections: [para('x')], pageStyles: 'h1{font-family:var(--missing, Merriweather)}' });
  assert.equal(e.ok, true, JSON.stringify(e).slice(0, 400));
  assert.ok(lists(fallback)[0].includes('Merriweather'), lists(fallback)[0].join());
  const defined = pageOf();
  const f = await defined.build({ sections: [para('x')], pageStyles: ":root{--brand:'Merriweather'} h1{font-family:var(--brand, Lora)}" });
  assert.equal(f.ok, true, JSON.stringify(f).slice(0, 400));
  assert.ok(lists(defined)[0].includes('Merriweather'), lists(defined)[0].join());
  const stacked = pageOf();
  const s = await stacked.build({ sections: [para('x')], pageStyles: ':root{--brand:Merriweather, serif} h1{font-family:var(--brand)}' });
  assert.equal(s.ok, true, JSON.stringify(s).slice(0, 400));
  assert.ok(lists(stacked)[0].includes('Merriweather'), lists(stacked)[0].join());
  assert.equal(lists(stacked)[0].includes('Merriweather, serif'), false, lists(stacked)[0].join());
  const cycle = pageOf();
  const g = await cycle.build({ sections: [para('x')], pageStyles: ':root{--brand:var(--brand)} h1{font-family:var(--brand)}' });
  assert.notEqual(g.code, 'ENGINE_ABORT', JSON.stringify(g).slice(0, 400));
  assert.equal(g.ok, true, JSON.stringify(g).slice(0, 400));
  const loop = pageOf();
  const h = await loop.build({ sections: [para('x')], pageStyles: ':root{--a:var(--b);--b:var(--a)} h1{font-family:var(--a)}' });
  assert.notEqual(h.code, 'ENGINE_ABORT', JSON.stringify(h).slice(0, 400));
  assert.equal(h.ok, true, JSON.stringify(h).slice(0, 400));
  const once = pageOf();
  const d = await once.build({ sections: [para('x')], pageStyles: 'h1{font-family:Merriweather}' });
  assert.equal(d.ok, true, JSON.stringify(d).slice(0, 400));
  assert.equal(lists(once)[0].filter((f) => f === 'Merriweather').length, 1, lists(once)[0].join());
});

test('bl-1587: an edit loads a font that only the added CSS or header code names', async () => {
  const p = await savedPage([para('one')]);
  const r = await p.edit([{ op: 'page', appendCss: 'h1{font-family:Merriweather}' }, { op: 'page', appendHeaderCode: '<link href="https://fonts.googleapis.com/css?family=Lora" rel="stylesheet">' }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  assert.ok(p.db.page.general.general.fontsToLoad.includes('Merriweather'), p.db.page.general.general.fontsToLoad.join());
  assert.ok(p.db.page.general.general.fontsToLoad.includes('Lora'), p.db.page.general.general.fontsToLoad.join());
  const broken = await savedPage([para('one')]);
  const g = await broken.edit([{ op: 'page', appendCss: 'family=%' }, { op: 'page', appendHeaderCode: 'family=%' }]);
  assert.equal(g.ok, true, JSON.stringify(g).slice(0, 400));
  assert.equal(broken.db.page.general.general.fontsToLoad.includes('%'), false, broken.db.page.general.general.fontsToLoad.join());
  const fall = await savedPage([para('one')]);
  const h = await fall.edit([{ op: 'page', appendCss: 'h1{font-family:var(--missing, Merriweather)}' }]);
  assert.equal(h.ok, true, JSON.stringify(h).slice(0, 400));
  assert.ok(fall.db.page.general.general.fontsToLoad.includes('Merriweather'), fall.db.page.general.general.fontsToLoad.join());
  const bare = await savedPage([para('one')]);
  const i = await bare.edit([{ op: 'page', appendHeaderCode: 'https://fonts.googleapis.com/css?family=Lora' }]);
  assert.equal(i.ok, true, JSON.stringify(i).slice(0, 400));
  assert.ok(bare.db.page.general.general.fontsToLoad.includes('Lora'), bare.db.page.general.general.fontsToLoad.join());
  assert.equal(bare.db.page.general.general.fontsToLoad.some((f) => String(f).includes('<')), false, bare.db.page.general.general.fontsToLoad.join());
});

test('bl-1587: set of fontWeight {value: 300} stores the builder shape, and visitors see 300', async () => {
  const p = await savedPage([{ columns: [{ widthPct: 100, elements: [{ meta: 'heading', html: '<h1>Weight</h1>' }] }] }]);
  const { id } = p.find('Weight');
  const r = await p.edit([{ op: 'set', nodeId: id, styles: { fontWeight: { value: '300' } } }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
  const node = p.node(id);
  assert.equal(node.styles.fontWeight.desktop, '300');
  assert.equal(node.styles.fontWeight.mobile, '300');
  const css = p.db.page.sections.map((s) => s.general?.sectionStyles ?? '').join('\n');
  assert.match(css, /font-weight:300/);
  assert.doesNotMatch(css, /font-weight:undefined/);
});

test('a font name in own CSS is the name alone: no !important, no icon font, no font that the code brings itself', () => {
  assert.deepEqual(fontsNamedIn("h1{font-family:'Poppins', sans-serif !important}"), ['Poppins']);
  assert.deepEqual(fontsNamedIn('h1{font-family: Inter !important}'), ['Inter']);
  assert.deepEqual(fontsNamedIn(":root{--f:'Lora' !important} h1{font-family:var(--f)!important}"), ['Lora']);
  assert.deepEqual(fontsNamedIn('h1{font:700 20px/1.2 "Work Sans" ! important}'), ['Work Sans']);
  assert.deepEqual(fontsNamedIn("i{font-family:'Font Awesome 5 Free'} b{font-family:FontAwesome} u{font-family:'customhl-abc-Mine'}"), []);
  assert.deepEqual(fontsNamedIn("@font-face{font-family:'Gotham';src:url(https://example.com/g.woff2)} h1{font-family:Gotham, Roboto}"), ['Roboto']);
});
