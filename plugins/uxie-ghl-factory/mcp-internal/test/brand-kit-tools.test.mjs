import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { colorKey } from '../core/brand-kit-tools.mjs';

// The brand-kit internal tools (custom colors, custom fonts) against a fake gateway. Fake ids only.
const LOC = 'FAKELOC0001';
const T = (n) => TOOLS.find((t) => t.name === n);
const PAID = /generat|\/ai(\/|$|-)|ai-|credit|wallet|charge|billing|import-website|website/i;

const fakeGw = ({ colors = [], fonts = [], ignoreWrites = false } = {}) => {
  const c = new Map(colors.map((x) => [x._id, { ...x }]));
  const f = new Map(fonts.map((x) => [x.id, { ...x }]));
  let n = 0; const mint = () => `FAKENEW${++n}`;
  const calls = [];
  const gw = {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path === `/brand-boards/custom-colors/${LOC}` && method === 'GET') return { ok: true, status: 200, json: { customColors: [...c.values()] } };
      if (path === '/brand-boards/custom-colors/' && method === 'POST') { const id = mint(); c.set(id, { _id: id, name: body.name, key: body.key, value: body.value, locationId: body.locationId }); return { ok: true, status: 201, json: { customColor: c.get(id) } }; }
      if (path === '/brand-boards/custom-colors/import' && method === 'POST') { for (const x of body.colors) { const id = mint(); c.set(id, { _id: id, ...x }); } return { ok: true, status: 201, json: {} }; }
      let m = path.match(new RegExp(`^/brand-boards/custom-colors/${LOC}/([^/]+)$`));
      if (m && method === 'PUT') { if (!ignoreWrites) Object.assign(c.get(m[1]), body); return { ok: true, status: 200, json: {} }; }
      if (m && method === 'DELETE') { c.delete(m[1]); return { ok: true, status: 204, json: null }; }
      if (path === `/brand-boards/custom-fonts/${LOC}` && method === 'GET') return { ok: true, status: 200, json: { customFonts: [...f.values()] } };
      m = path.match(new RegExp(`^/brand-boards/custom-fonts/${LOC}/([^/]+)$`));
      if (m && method === 'PATCH') { if (!ignoreWrites) f.get(m[1]).fallback = body.fallback; return { ok: true, status: 200, json: {} }; }
      if (m && method === 'DELETE') { f.delete(m[1]); return { ok: true, status: 204, json: null }; }
      throw new Error(`unexpected call ${method} ${path}`);
    },
  };
  return { gw, c, f };
};
const run = (name, args, fx) => T(name).handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'ai'); return fx.gw; } });
const writes = (fx) => fx.gw.calls.filter((x) => x.method !== 'GET');
const COLORS = [{ _id: 'FAKECOL1', name: 'Brand blue', key: 'brand_blue', value: '#112233' }, { _id: 'FAKECOL2', name: 'Brand red', key: 'brand_red', value: '#aa0000' }];
const FONTS = [{ id: 'FAKEFONT1', name: 'Work Sans Regular', family: 'Work Sans', variant: 'Regular', format: 'ttf', fallback: 'sans-serif', url: 'https://x.test/f.ttf' }];

test('all eight tools are registered, none names a paid or import-website route', () => {
  for (const n of ['list_custom_colors', 'create_custom_color', 'update_custom_color', 'delete_custom_color', 'import_custom_colors', 'list_custom_fonts', 'set_custom_font_fallback', 'delete_custom_font']) {
    const t = T(n); assert.ok(t, n);
    for (const cap of t.capabilities) { assert.equal(cap.origin, cap.path.startsWith('/funnels/custom-fonts') ? undefined /* the fonts of the page builder */ : 'https://services.leadconnectorhq.com'); assert.equal(PAID.test(cap.path), false, `${n} ${cap.path}`); }
  }
});

test('colorKey derives the snake-case key', () => {
  assert.equal(colorKey('Brand Blue #2'), 'brand_blue_2');
});

test('list_custom_colors / list_custom_fonts return rows, reads only', async () => {
  const fx = fakeGw({ colors: COLORS, fonts: FONTS });
  const a = await run('list_custom_colors', {}, fx);
  assert.equal(a.ok, true); assert.equal(a.data.count, 2); assert.equal(a.data.colors[0].key, 'brand_blue');
  const b = await run('list_custom_fonts', {}, fx);
  assert.equal(b.data.fonts[0].name, 'Work Sans Regular'); assert.equal(b.data.fonts[0].url, undefined);
  assert.equal(writes(fx).length, 0);
});

test('create_custom_color previews without confirm, then creates with the proven body and reads back', async () => {
  const fx = fakeGw();
  const p = await run('create_custom_color', { name: 'TEST teal', value: '#0a1b2c' }, fx);
  assert.equal(p.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('create_custom_color', { name: 'TEST teal', value: '#0a1b2c', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created');
  assert.deepEqual(writes(fx)[0].body, { locationId: LOC, name: 'TEST teal', value: '#0a1b2c', key: 'test_teal' });
});

test('update_custom_color refuses a wrong expectedName, applies and reads back, and reports a silent no-op', async () => {
  const fx = fakeGw({ colors: COLORS });
  const no = await run('update_custom_color', { colorId: 'FAKECOL1', expectedName: 'Brand red', value: '#000000', confirm: true }, fx);
  assert.equal(no.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('update_custom_color', { colorId: 'FAKECOL1', expectedName: 'Brand blue', value: '#000001', confirm: true }, fx);
  assert.equal(r.data.applied, true); assert.deepEqual(writes(fx)[0].body, { name: 'Brand blue', value: '#000001' });
  const fx2 = fakeGw({ colors: COLORS, ignoreWrites: true });
  const s = await run('update_custom_color', { colorId: 'FAKECOL1', value: '#000002', confirm: true }, fx2);
  assert.equal(s.data.outcome, 'not-applied');
});

test('delete_custom_color needs the id AND name, confirm, and proves gone', async () => {
  const fx = fakeGw({ colors: COLORS });
  const wrong = await run('delete_custom_color', { colorId: 'FAKECOL1', expectedName: 'Brand red', confirm: true }, fx);
  assert.equal(wrong.ok, false); assert.equal(fx.c.size, 2);
  const missing = await run('delete_custom_color', { colorId: 'FAKENOPE', expectedName: 'Brand blue', confirm: true }, fx);
  assert.equal(missing.ok, false);
  const pv = await run('delete_custom_color', { colorId: 'FAKECOL1', expectedName: 'Brand blue' }, fx);
  assert.equal(pv.data.preview, true); assert.equal(fx.c.size, 2);
  const d = await run('delete_custom_color', { colorId: 'FAKECOL1', expectedName: 'Brand blue', confirm: true }, fx);
  assert.equal(d.data.gone, true); assert.equal(fx.c.has('FAKECOL2'), true);
});

test('import_custom_colors sends the proven body with conflictPolicy duplicate and returns the new rows by id diff', async () => {
  const fx = fakeGw({ colors: COLORS });
  const r = await run('import_custom_colors', { colors: [{ name: 'TEST cv', value: '#0b1c2d' }], confirm: true }, fx);
  assert.equal(r.data.outcome, 'imported'); assert.equal(r.data.created.length, 1);
  assert.deepEqual(writes(fx)[0].body, { locationId: LOC, colors: [{ name: 'TEST cv', key: 'test_cv', value: '#0b1c2d' }], conflictPolicy: 'duplicate' });
});

test('set_custom_font_fallback set + read back; no-change sends nothing; a wrong label refuses', async () => {
  const fx = fakeGw({ fonts: FONTS });
  const same = await run('set_custom_font_fallback', { fontId: 'FAKEFONT1', fallback: 'sans-serif', confirm: true }, fx);
  assert.equal(same.data.outcome, 'no-change'); assert.equal(writes(fx).length, 0);
  const wrong = await run('set_custom_font_fallback', { fontId: 'FAKEFONT1', expectedName: 'Inter Bold', fallback: 'serif', confirm: true }, fx);
  assert.equal(wrong.ok, false);
  const r = await run('set_custom_font_fallback', { fontId: 'FAKEFONT1', expectedName: 'Work Sans Regular', fallback: 'serif', confirm: true }, fx);
  assert.equal(r.data.applied, true); assert.deepEqual(writes(fx)[0].body, { fallback: 'serif' });
});

test('delete_custom_font refuses on a label mismatch and proves gone', async () => {
  const fx = fakeGw({ fonts: FONTS });
  const wrong = await run('delete_custom_font', { fontId: 'FAKEFONT1', expectedName: 'WorkSans-Regular.ttf', confirm: true }, fx);
  assert.equal(wrong.ok, false); assert.equal(fx.f.size, 1);
  const d = await run('delete_custom_font', { fontId: 'FAKEFONT1', expectedName: 'Work Sans Regular', confirm: true }, fx);
  assert.equal(d.data.gone, true);
});

test('delete_custom_font with place page_font uses the list of the page builder, never the brand kit', async () => {
  let rows = [{ _id: 'FAKEFONT9', name: 'Bread Regular', fontFamily: 'Bread' }]; const calls = [], rails = [];
  const tool = T('delete_custom_font'), go = (args) => tool.handler({ locationId: LOC, place: 'page_font', confirm: true, ...args }, { state: {}, makeGw: (o) => { rails.push(o.rail); return { call: async (m, p) => { calls.push(`${m} ${p}`); if (m === 'DELETE') rows = []; return { ok: true, status: 200, json: { data: rows } }; } }; } });
  assert.equal((await go({ fontId: 'FAKEFONT9', expectedName: 'Another' })).ok, false); assert.ok(!calls.some((c) => c.startsWith('DELETE')));
  assert.equal((await go({ fontId: 'FAKEFONT9', expectedName: 'Bread Regular' })).data.gone, true); assert.ok(calls.includes(`DELETE /funnels/custom-fonts/FAKEFONT9?locationId=${LOC}`)); assert.ok(calls.every((c) => c.includes('/funnels/custom-fonts'))); assert.ok(rails.every((r) => r === 'jwt'));
});

test('a bad id refuses before any call', async () => {
  const fx = fakeGw();
  const r = await run('delete_custom_color', { colorId: '../x', expectedName: 'a', confirm: true }, fx);
  assert.equal(r.ok, false); assert.equal(fx.gw.calls.length, 0);
});
