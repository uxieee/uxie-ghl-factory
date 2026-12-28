// W9 phase 2 (brand-kit E axis, p2b-w1-bk-gaps): typed tools for the brand-kit units only the internal rail serves —
// the global custom colors and the custom fonts under Marketing → Brand Boards → Global settings. Every route and body
// here was proven live on 2026-11-30 on TEST objects and read back on a separate request.
// Same seam pattern as calendar-tools.mjs: tools.mjs spreads
// makeBrandKitTools; handlers read deps.makeGw at call time.
//
// Not here, on purpose: a font upload (it stands in place-files.mjs), board fonts[] / variants (no proven
// write), website import and its missing assets (paid/credit route, never run), brand-voice generate (paid AI).
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const SERVICES = 'https://services.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const HEX = /^#[0-9A-Fa-f]{6}$/;

const rowsOf = (json, keys) => {
  if (Array.isArray(json)) return json;
  for (const k of keys) if (Array.isArray(json?.[k])) return json[k];
  if (json?.data && typeof json.data === 'object') for (const k of keys) if (Array.isArray(json.data[k])) return json.data[k];
  return null;
};
const COLOR_KEYS = ['customColors', 'colors', 'data', 'items'];
const FONT_KEYS = ['customFonts', 'fonts', 'data', 'items'];
const colorId = (r) => r?._id ?? r?.id;
const fontId = (r) => r?.id ?? r?._id;
const colorRow = (r) => ({ id: colorId(r), name: r.name, key: r.key, value: r.value });
const fontRow = (r) => ({ id: fontId(r), name: r.name, family: r.family, variant: r.variant, format: r.format, fallback: r.fallback });
// a color key as the app derives it from the name: lower case, non-alphanumerics to "_"
export const colorKey = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

function checkIds(args, ...names) {
  if (!SAFE_ID.test(String(args.locationId ?? ''))) return fail(CODES.VALIDATION_FAILED, 'locationId must be a plain id', 'Pass the sub-account id.');
  for (const n of names) if (!SAFE_ID.test(String(args[n] ?? ''))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, 'Take it from the matching list tool.');
  return null;
}
async function listColors(gw, loc) {
  const r = await gw.call('GET', `/brand-boards/custom-colors/${loc}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const rows = rowsOf(r.json, COLOR_KEYS);
  if (!rows) return { error: fail(CODES.ENGINE_ABORT, 'the custom color list answered with no recognisable array.', 'Nothing was concluded; retry.') };
  return { rows };
}
async function listFonts(gw, loc, onPages = false) {
  const r = await gw.call('GET', onPages ? `/funnels/custom-fonts?locationId=${loc}&limit=100&skip=0` : `/brand-boards/custom-fonts/${loc}`);
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const rows = rowsOf(r.json, FONT_KEYS);
  if (!rows) return { error: fail(CODES.ENGINE_ABORT, 'the custom font list answered with no recognisable array.', 'Nothing was concluded; retry.') };
  return { rows };
}
// the target must be exactly one row with that id AND the expected name; anything else refuses before a write
function proveTarget(rows, id, expectedName, idOf) {
  const byId = rows.filter((r) => idOf(r) === id);
  if (byId.length !== 1) return `${byId.length} rows carry that id`;
  if (expectedName !== undefined && byId[0].name !== expectedName) return 'the stored name does not match expectedName';
  return null;
}

export function makeBrandKitTools(deps) {
  const { describe, schema, guard } = deps;
  const gwFor = (args, h) => h.makeGw({ loc: args.locationId, rail: 'ai', state: h.state });
  return [
    {
      name: 'list_custom_colors',
      description: describe('list_custom_colors', 'List the sub-account\'s Global colors (custom colors; Brand Boards → Global settings → Custom colors): id, name, key, value — risk: read. Reads only.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [{ method: 'GET', path: '/brand-boards/custom-colors/{locationId}', origin: SERVICES }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const { rows, error } = await listColors(gwFor(args, h), args.locationId);
        if (error) return error;
        return ok({ count: rows.length, colors: rows.map(colorRow) });
      }, args),
    },
    {
      name: 'create_custom_color',
      description: describe('create_custom_color', 'Add one Global color (custom color; POST /brand-boards/custom-colors/, body {locationId, name, value, key}; key defaults to the name in snake case) — risk: write. Preview unless confirm is true. Reads the list back on a separate request and returns the stored row.'),
      inputSchema: schema({ locationId: z.string(), name: z.string().min(1).max(100), value: z.string().regex(HEX), key: z.string().regex(/^[a-z0-9_]{1,100}$/).optional(), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'POST', path: '/brand-boards/custom-colors/', origin: SERVICES },
        { method: 'GET', path: '/brand-boards/custom-colors/{locationId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const body = { locationId: args.locationId, name: args.name, value: args.value, key: args.key ?? colorKey(args.name) };
        if (!args.confirm) return ok({ preview: true, body, note: 'Preview only, nothing sent. Confirm to create and read back.' });
        const gw = gwFor(args, h);
        const c = await gw.call('POST', '/brand-boards/custom-colors/', body);
        if (!c.ok) return fromHttp(c.status, c.json);
        const id = colorId(c.json?.customColor ?? c.json?.data ?? c.json);
        const { rows, error } = await listColors(gw, args.locationId);
        if (error) return error;
        const row = rows.find((r) => colorId(r) === id);
        return ok({ outcome: row ? 'created' : 'unconfirmed', color: row ? colorRow(row) : null, httpStatus: c.status });
      }, args),
    },
    {
      name: 'update_custom_color',
      description: describe('update_custom_color', 'Change a Global color\'s (custom color) name and/or value (PUT /brand-boards/custom-colors/{locationId}/{id}, body {name, value}) — risk: write. Refuses unless exactly one stored row has that id (and expectedName, when given). Preview unless confirm. Reads back on a separate request: before, after and applied.'),
      inputSchema: schema({ locationId: z.string(), colorId: z.string(), expectedName: z.string().optional(), name: z.string().min(1).max(100).optional(), value: z.string().regex(HEX).optional(), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/brand-boards/custom-colors/{locationId}', origin: SERVICES },
        { method: 'PUT', path: '/brand-boards/custom-colors/{locationId}/{colorId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'colorId'); if (bad) return bad;
        if (args.name === undefined && args.value === undefined) return fail(CODES.VALIDATION_FAILED, 'name or value is required', 'Pass what to change.');
        const gw = gwFor(args, h);
        const pre = await listColors(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.colorId, args.expectedName, colorId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check the id with list_custom_colors.');
        const before = pre.rows.find((r) => colorId(r) === args.colorId);
        const body = { name: args.name ?? before.name, value: args.value ?? before.value };
        if (!args.confirm) return ok({ preview: true, before: colorRow(before), body, note: 'Preview only: one read, no write.' });
        const put = await gw.call('PUT', `/brand-boards/custom-colors/${args.locationId}/${args.colorId}`, body);
        if (!put.ok) return fromHttp(put.status, put.json);
        const post = await listColors(gw, args.locationId); if (post.error) return post.error;
        const after = post.rows.find((r) => colorId(r) === args.colorId);
        const applied = !!after && after.name === body.name && after.value === body.value;
        return ok({ outcome: applied ? 'applied' : 'not-applied', before: colorRow(before), after: after ? colorRow(after) : null, applied });
      }, args),
    },
    {
      name: 'delete_custom_color',
      description: describe('delete_custom_color', 'Delete one Global color (custom color; DELETE /brand-boards/custom-colors/{locationId}/{id}) — risk: destructive. Refuses unless a fresh list shows exactly that id with expectedName. Needs confirm. Re-lists after: the id must be gone.'),
      inputSchema: schema({ locationId: z.string(), colorId: z.string(), expectedName: z.string().min(1), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/brand-boards/custom-colors/{locationId}', origin: SERVICES },
        { method: 'DELETE', path: '/brand-boards/custom-colors/{locationId}/{colorId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'colorId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await listColors(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.colorId, args.expectedName, colorId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was deleted.');
        if (!args.confirm) return ok({ preview: true, target: colorRow(pre.rows.find((r) => colorId(r) === args.colorId)), note: 'Preview only. Confirm to delete.' });
        const d = await gw.call('DELETE', `/brand-boards/custom-colors/${args.locationId}/${args.colorId}`);
        if (!d.ok) return fromHttp(d.status, d.json);
        const post = await listColors(gw, args.locationId); if (post.error) return post.error;
        const gone = !post.rows.some((r) => colorId(r) === args.colorId);
        return ok({ outcome: gone ? 'deleted' : 'still-listed', gone, httpStatus: d.status });
      }, args),
    },
    {
      name: 'import_custom_colors',
      description: describe('import_custom_colors', 'Import Global colors (custom colors) from color values (POST /brand-boards/custom-colors/import, body {locationId, colors:[{name, key, value}], conflictPolicy:"duplicate"}) — the Global settings "Import colors from custom values" action — risk: write. Preview unless confirm. Re-lists after and returns the new rows (id diff).'),
      inputSchema: schema({ locationId: z.string(), colors: z.array(z.object({ name: z.string().min(1).max(100), value: z.string().regex(HEX), key: z.string().regex(/^[a-z0-9_]{1,100}$/).optional() }).strict()).min(1).max(20), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/brand-boards/custom-colors/{locationId}', origin: SERVICES },
        { method: 'POST', path: '/brand-boards/custom-colors/import', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const body = { locationId: args.locationId, colors: args.colors.map((c) => ({ name: c.name, key: c.key ?? colorKey(c.name), value: c.value })), conflictPolicy: 'duplicate' };
        if (!args.confirm) return ok({ preview: true, body, note: 'Preview only, nothing sent.' });
        const gw = gwFor(args, h);
        const pre = await listColors(gw, args.locationId); if (pre.error) return pre.error;
        const had = new Set(pre.rows.map(colorId));
        const r = await gw.call('POST', '/brand-boards/custom-colors/import', body);
        if (!r.ok) return fromHttp(r.status, r.json);
        const post = await listColors(gw, args.locationId); if (post.error) return post.error;
        const fresh = post.rows.filter((x) => !had.has(colorId(x)));
        return ok({ outcome: fresh.length === body.colors.length ? 'imported' : 'partial-or-unconfirmed', created: fresh.map(colorRow), sent: body.colors.length, httpStatus: r.status });
      }, args),
    },
    {
      name: 'list_custom_fonts',
      description: describe('list_custom_fonts', 'List the sub-account\'s uploaded custom fonts (Global settings → Custom fonts): id, name (the server\'s family + variant label, not the file name), family, variant, format, fallback — risk: read. Reads only.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [{ method: 'GET', path: '/brand-boards/custom-fonts/{locationId}', origin: SERVICES }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const { rows, error } = await listFonts(gwFor(args, h), args.locationId);
        if (error) return error;
        return ok({ count: rows.length, fonts: rows.map(fontRow) });
      }, args),
    },
    {
      name: 'set_custom_font_fallback',
      description: describe('set_custom_font_fallback', 'Set the fallback font used when an uploaded custom font fails to load (PATCH /brand-boards/custom-fonts/{locationId}/{id}, body {fallback}) — risk: write. Refuses unless exactly one stored font has that id (and expectedName, when given). Preview unless confirm. Reads back on a separate request.'),
      inputSchema: schema({ locationId: z.string(), fontId: z.string(), expectedName: z.string().optional(), fallback: z.string().regex(/^[A-Za-z][A-Za-z0-9 -]{0,60}$/), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/brand-boards/custom-fonts/{locationId}', origin: SERVICES },
        { method: 'PATCH', path: '/brand-boards/custom-fonts/{locationId}/{fontId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'fontId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await listFonts(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.fontId, args.expectedName, fontId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check the id with list_custom_fonts.');
        const before = pre.rows.find((r) => fontId(r) === args.fontId);
        if (before.fallback === args.fallback) return ok({ outcome: 'no-change', font: fontRow(before) });
        if (!args.confirm) return ok({ preview: true, before: fontRow(before), body: { fallback: args.fallback }, note: 'Preview only: one read, no write.' });
        const p = await gw.call('PATCH', `/brand-boards/custom-fonts/${args.locationId}/${args.fontId}`, { fallback: args.fallback });
        if (!p.ok) return fromHttp(p.status, p.json);
        const post = await listFonts(gw, args.locationId); if (post.error) return post.error;
        const after = post.rows.find((r) => fontId(r) === args.fontId);
        const applied = after?.fallback === args.fallback;
        return ok({ outcome: applied ? 'applied' : 'not-applied', before: fontRow(before), after: after ? fontRow(after) : null, applied });
      }, args),
    },
    {
      name: 'delete_custom_font',
      description: describe('delete_custom_font', 'Delete one uploaded custom font; designs using it show the fallback — risk: destructive. place "brand_font" (default): a font of the brand kit. place "page_font": a font of the page builder (list: GET /funnels/custom-fonts?locationId=). Refuses unless a fresh list shows exactly that id with expectedName (the server label). Needs confirm. Re-lists after: the id must be gone.'),
      inputSchema: schema({ locationId: z.string(), fontId: z.string(), expectedName: z.string().min(1), place: z.enum(['brand_font', 'page_font']).default('brand_font'), confirm: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/funnels/custom-fonts' }, { method: 'DELETE', path: '/funnels/custom-fonts/{fontId}' },
        { method: 'GET', path: '/brand-boards/custom-fonts/{locationId}', origin: SERVICES },
        { method: 'DELETE', path: '/brand-boards/custom-fonts/{locationId}/{fontId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'fontId'); if (bad) return bad;
        const onPages = args.place === 'page_font', gw = onPages ? h.makeGw({ loc: args.locationId, rail: 'jwt', state: h.state }) : gwFor(args, h);
        const pre = await listFonts(gw, args.locationId, onPages); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.fontId, args.expectedName, fontId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was deleted.');
        if (!args.confirm) return ok({ preview: true, target: fontRow(pre.rows.find((r) => fontId(r) === args.fontId)), note: 'Preview only. Confirm to delete.' });
        const d = await gw.call('DELETE', onPages ? `/funnels/custom-fonts/${args.fontId}?locationId=${args.locationId}` : `/brand-boards/custom-fonts/${args.locationId}/${args.fontId}`);
        if (!d.ok) return fromHttp(d.status, d.json);
        const post = await listFonts(gw, args.locationId, onPages); if (post.error) return post.error;
        const gone = !post.rows.some((r) => fontId(r) === args.fontId);
        return ok({ outcome: gone ? 'deleted' : 'still-listed', gone, httpStatus: d.status });
      }, args),
    },
  ];
}
