// compose: a section holds several rows, a column takes a background and a background image, and a key a column does not take is REFUSED
// (it was dropped silently: sweep #10, funnels.structure.column / structure.row).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');
const base = { locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1' };
const H = (t) => ({ meta: 'heading', extra: { text: { value: t } } });
const captured = [];
const deps = () => ({ state: {}, rereadOptions: { tries: 2, delays: [0, 0] }, makeGw: () => ({ uid: 'U', call: async (method, path, body) => {
  captured.push({ method, path, body });
  if (path.startsWith('/funnels/builder/autosave/')) return { ok: true, status: 201, json: { ok: true } };
  if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { _id: 'P1', meta: {} } };
  if (path.startsWith('/funnels/builder/page/data')) { const save = [...captured].reverse().find((c) => c.path.startsWith('/funnels/builder/autosave/')); return { ok: true, status: 200, json: { sections: (save?.body?.pageData?.sections ?? []).map((s) => ({ id: s.id })) } }; }
  if (path.startsWith('/funnels/builder/get-versions')) return { ok: true, status: 200, json: [] };
  throw new Error(`unexpected ${method} ${path}`);
} }) });
const compose = async (sections) => { captured.length = 0; const r = await tool.handler({ ...base, sections, confirm: true }, deps()); return { r, page: [...captured].reverse().find((c) => c.path.startsWith('/funnels/builder/autosave/'))?.body?.pageData }; };

test('rows: a section with three rows builds three row nodes, each with its own columns, in order', async () => {
  const { r, page } = await compose([{ rows: [{ columns: [{ elements: [H('a')] }] }, { columns: [{ elements: [H('b')] }, { elements: [H('c')] }] }, { columns: [{ elements: [H('d')] }] }] }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const sec = page.sections[0];
  const rows = sec.elements.filter((e) => e.type === 'row');
  assert.equal(rows.length, 3);
  assert.deepEqual(sec.metaData.child, rows.map((x) => x.id));
  assert.deepEqual(rows.map((x) => x.child.length), [1, 2, 1]);
  const byId = new Map(sec.elements.map((e) => [e.id, e]));
  assert.deepEqual(rows.map((x) => x.child.map((c) => byId.get(c).type)), [['col'], ['col', 'col'], ['col']]);
  assert.match(sec.general.sectionStyles, new RegExp(rows[2].id), 'the third row is compiled too');
});

test('columns: the one-row shape is unchanged (a single row node)', async () => {
  const { page } = await compose([{ columns: [{ widthPct: 50, elements: [H('a')] }, { widthPct: 50, elements: [H('b')] }] }]);
  assert.equal(page.sections[0].elements.filter((e) => e.type === 'row').length, 1);
});

test('a column takes background and bgImage; both land on the node and in the compiled sheet', async () => {
  const { r, page } = await compose([{ columns: [{ background: '#ff0000', elements: [H('a')] }] }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300));
  const col = page.sections[0].elements.find((e) => e.type === 'col');
  assert.deepEqual(col.styles.backgroundColor, { value: '#ff0000' });
  assert.match(page.sections[0].general.sectionStyles, /background-color:#ff0000|background-color:red|#f00/i);
  const img = await compose([{ columns: [{ bgImage: { url: 'https://example.com/x.jpg' }, elements: [H('a')] }] }]);
  const col2 = img.page.sections[0].elements.find((e) => e.type === 'col');
  assert.equal(col2.extra.bgImage.value.url, 'https://example.com/x.jpg');
});

test('an unknown column key is refused with the keys it takes; nothing is written', async () => {
  captured.length = 0;
  const r = await tool.handler({ ...base, sections: [{ columns: [{ elements: [H('a')], bg: '#fff', align: 'center' }] }], confirm: true }, deps());
  assert.equal(r.ok, false);
  assert.match(r.detail, /column: unknown key\(s\) `bg`, `align` — a column takes elements, widthPct, padX, background, bgImage, vAlign, mobilePadX, mobileGap/);
  assert.equal(captured.filter((c) => c.method !== 'GET').length, 0);
});

test('rows and columns together, a row with a stray key, and more than six columns in a row are refused', async () => {
  const one = { columns: [{ elements: [H('a')] }] };
  for (const [sections, re] of [
    [[{ columns: one.columns, rows: [one] }], /`columns` \(one row\) OR `rows`/],
    [[{ rows: [{ columns: one.columns, align: 'center' }] }], /row 0: unknown key\(s\) `align`/],
    [[{ columns: Array.from({ length: 7 }, () => ({ elements: [H('x')] })) }], /1 to 6 columns \(7 given\)/],
  ]) {
    captured.length = 0;
    const r = await tool.handler({ ...base, sections, confirm: true }, deps());
    assert.equal(r.ok, false);
    assert.match(r.detail, re);
    assert.equal(captured.filter((c) => c.method !== 'GET').length, 0);
  }
});

test('the width guard runs per row', async () => {
  captured.length = 0;
  const r = await tool.handler({ ...base, sections: [{ rows: [{ columns: [{ widthPct: 50, elements: [H('a')] }, { widthPct: 30, elements: [H('b')] }] }] }], confirm: true }, deps());
  assert.equal(r.ok, false);
  assert.match(r.detail, /sum to 80%/);
});

// On a phone HighLevel sets the padding of every column left and right to 0 !important and stacks the columns without a space. A coloured
// box then touches what stands above it, and its text sticks to the edge (seen on a live page, 2027-01-01).
const colsOf = (page) => page.sections[0].elements.filter((e) => e.type === 'col');
const phoneCss = (page, col) => [...page.sections[0].general.sectionStyles.matchAll(/@media screen and \(min-width:0px\) and \(max-width:767px\)\{((?:[^{}]*\{[^{}]*\})*)\}/g)].map((m) => m[1]).filter((x) => x.includes(`.${col.id}{`)).join('');

test('a coloured column keeps its space on a phone: left and right inside, and above it', async () => {
  const { r, page } = await compose([{ columns: [{ widthPct: 58, elements: [H('a')] }, { widthPct: 42, padX: 32, background: '#2B1B12', elements: [H('b')] }] }]);
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); const [plain, box] = colsOf(page);
  assert.deepEqual([box.mobileStyles, box.mobileWrapper], [{ paddingLeft: { value: 20, unit: 'px' }, paddingRight: { value: 20, unit: 'px' } }, { marginTop: { value: 24, unit: 'px' } }]);
  assert.match(phoneCss(page, box), /padding-left:20px!important;padding-right:20px!important/); assert.match(phoneCss(page, box), /margin-top:24px/);
  assert.deepEqual([plain.mobileStyles, plain.mobileWrapper, phoneCss(page, plain)], [{}, {}, ''], 'a column without a colour stays as it was');
  assert.deepEqual(box.styles.paddingLeft, { value: 32, unit: 'px' }, 'the computer keeps its own value');
});

test('on a phone: what the call names wins, a small space stays small, and the column after a coloured one gets the space too', async () => {
  const { page } = await compose([{ columns: [{ padX: 8, background: '#000000', elements: [H('a')] }, { elements: [H('b')] }, { background: '#ffffff', mobilePadX: 0, mobileGap: 0, elements: [H('c')] }, { mobilePadX: 12, mobileGap: 40, elements: [H('d')] }] }]);
  const say = colsOf(page).map((c) => [c.mobileStyles.paddingLeft?.value ?? null, c.mobileWrapper.marginTop?.value ?? null]);
  assert.deepEqual(say, [[8, null], [null, 24], [0, 0], [12, 40]]);
  const two = await compose([{ columns: [{ elements: [H('a')] }, { background: 'transparent', elements: [H('b')] }] }]); assert.deepEqual(colsOf(two.page).map((c) => [c.mobileStyles, c.mobileWrapper]), [[{}, {}], [{}, {}]], 'no colour, no change');
});

test('vAlign: the content of a short column starts at the top beside a long one; without it the default of HighLevel stays', async () => {
  const { page } = await compose([{ columns: [{ vAlign: 'top', elements: [H('a')] }, { vAlign: 'bottom', elements: [H('b')] }, { elements: [H('c')] }] }]), css = page.sections[0].general.sectionStyles;
  const cols = colsOf(page), words = ['flex-start', 'flex-end', 'center']; assert.deepEqual(cols.map((c) => c.extra.justifyContentColumnLayout.value), words);
  cols.forEach((c, i) => assert.ok(css.includes(`#${c.id}>.inner{flex-direction:column;justify-content:${words[i]};`), words[i]));
});

test('a wrong vAlign, mobilePadX or mobileGap is refused and nothing is written', async () => {
  for (const [bad, re] of [[{ vAlign: 'up' }, /vAlign must be one of top, middle, bottom/], [{ vAlign: 'constructor' }, /vAlign must be one of/], [{ mobilePadX: '20px' }, /mobilePadX must be a number/], [{ mobileGap: -4 }, /mobileGap must be a number/]]) {
    captured.length = 0; const r = await tool.handler({ ...base, sections: [{ columns: [{ elements: [H('a')], ...bad }] }], confirm: true }, deps());
    assert.equal(r.ok, false); assert.match(r.detail, re); assert.equal(captured.filter((c) => c.method !== 'GET').length, 0);
  }
});

test('on a phone: two boxes that touch on a computer touch, and what a visitor does not see as a box gets nothing', async () => {
  const look = async (section) => colsOf((await compose([section])).page).map((c) => [c.mobileStyles.paddingLeft?.value ?? null, c.mobileWrapper.marginTop?.value ?? null]), E = [H('a')];
  assert.deepEqual(await look({ columns: [{ background: '#111111', elements: E }, { background: '#eeeeee', elements: E }] }), [[20, null], [20, null]], 'two halves');
  for (const background of ['rgba(0,0,0,0)', 'rgba(0, 0, 0, 0.0)', 'rgb(0 0 0 / 0)', 'rgb(0 0 0 / 0%)', '#00000000', '#0000', 'var(--transparent)', 'inherit', 'initial', ' Transparent ']) assert.deepEqual(await look({ columns: [{ elements: E }, { background, elements: E }] }), [[null, null], [null, null]], background);
  for (const background of ['rgb(0,0,0)', 'rgb(255, 0, 0)', 'hsl(0,0%,0%)', 'rgba(0,0,0,0.5)', '#000', '#100000', '#000000', 'black', 'var(--color-1)']) assert.deepEqual(await look({ columns: [{ elements: E }, { background, elements: E }] }), [[null, null], [20, 24]], background);
  assert.deepEqual(await look({ background: '#FFFFFF', columns: [{ elements: E }, { background: '#ffffff', elements: E }] }), [[null, null], [null, null]], 'the colour of its section');
  assert.deepEqual(await look({ background: '#FFFFFF', bgImage: { url: 'https://example.com/x.jpg' }, columns: [{ elements: E }, { background: '#ffffff', elements: E }] }), [[null, null], [20, 24]], 'on a picture it is a box');
});
