// W9 phase 2 (stores E axis, p2b-w3-store-prove): typed tools for the two store objects only the internal rail serves —
// shipping profiles and pickup locations (Settings → Store → Shipping). Every route and body here was proven live on
// 2026-12-09 on TEST objects and read back on a separate request.
// Same seam pattern as brand-kit-tools.mjs: tools.mjs spreads makeStoreTools; handlers read deps.makeGw at call time.
//
// The change of a pickup location goes to the address of the create, with `_id` in the body, and the switch has its own address (the app's own code, leadgen/store-widgets/74, read 2026-12-25).
// Not here, on purpose: shipping zones and rates, carriers,
// products, prices, collections, inventory and reviews (all have a public API twin, so their tool path is the public
// rail), store notifications and abandoned carts (they send mail).
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';

const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const PAGE = 10;          // the page size every proven list read used
const MAX_PAGES = 20;     // 200 rows; a longer list is reported as unproven, never as gone

const q = (loc) => `altId=${loc}&altType=location`;
const rowsOf = (json) => (Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : null);
const profileRow = (r) => ({ id: r._id, name: r.name, priceCount: Array.isArray(r.priceIds) ? r.priceIds.length : 0, storeCount: Array.isArray(r.stores) ? r.stores.length : 0 });
const pickupRow = (r) => ({ id: r._id, name: r.name, isActive: r.isActive === true, address: r.address ?? null, pickupInstructions: r.pickupInstructions ?? null, expectedPickupTime: r.expectedPickupTime ?? null, charge: r.charge ?? null });

function checkIds(args, ...names) {
  if (!SAFE_ID.test(String(args.locationId ?? ''))) return fail(CODES.VALIDATION_FAILED, 'locationId must be a plain id', 'Pass the sub-account id.');
  for (const n of names) if (!SAFE_ID.test(String(args[n] ?? ''))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, 'Take it from the matching list tool.');
  return null;
}

// Page a list to its own count: page 1 of N is not proof. `complete` is true only when every row the list counts was read.
async function listAll(gw, route, loc) {
  const rows = []; let total = null; let complete = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const r = await gw.call('GET', `${route}?${q(loc)}&limit=${PAGE}&offset=${rows.length}`);
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    const got = rowsOf(r.json);
    if (!got) return { error: fail(CODES.ENGINE_ABORT, 'the list answered with no recognisable rows array.', 'Nothing was concluded; retry.') };
    total = Number.isFinite(r.json?.total) ? r.json.total : Number.isFinite(r.json?.totalCount) ? r.json.totalCount : total;
    rows.push(...got);
    if (got.length < PAGE || (total !== null && rows.length >= total)) { complete = total === null ? got.length < PAGE : rows.length >= total; break; }
  }
  return { rows, total, complete };
}
// the target must be exactly one row with that id AND the expected name; anything else refuses before a write
function proveTarget(rows, id, expectedName) {
  const byId = rows.filter((r) => r._id === id);
  if (byId.length !== 1) return `${byId.length} rows carry that id`;
  if (expectedName !== undefined && byId[0].name !== expectedName) return 'the stored name does not match expectedName';
  return null;
}
const createdId = (json) => json?.data?._id ?? json?._id ?? json?.data?.id ?? json?.id ?? null;

export function makeStoreTools(deps) {
  const { describe, schema, guard } = deps;
  const gwFor = (args, h) => h.makeGw({ loc: args.locationId, rail: 'jwt', state: h.state });
  const cap = (method, path) => ({ method, path, origin: BACKEND });
  const LIST_PROFILES = cap('GET', '/store/shipping-profile');
  const LIST_PICKUPS = cap('GET', '/store/pickup-store');

  // one create/update/delete family over a route, shared by the two objects
  const family = ({ route, label, rowOf, idArg }) => ({
    async read(gw, loc) { return listAll(gw, route, loc); },
    async create(args, h, body) {
      const gw = gwFor(args, h);
      const c = await gw.call('POST', `${route}?${q(args.locationId)}`, body);
      if (!c.ok) return fromHttp(c.status, c.json);
      const post = await listAll(gw, route, args.locationId); if (post.error) return post.error;
      let id = createdId(c.json);
      if (!id) { const same = post.rows.filter((r) => r.name === body.name); if (same.length === 1) id = same[0]._id; }
      const row = id ? post.rows.find((r) => r._id === id) : null;
      return ok({ outcome: row ? 'created' : 'unconfirmed', [label]: row ? rowOf(row) : null, httpStatus: c.status });
    },
    async remove(args, h, idKey) {
      const bad = checkIds(args, idKey); if (bad) return bad;
      const gw = gwFor(args, h);
      const pre = await listAll(gw, route, args.locationId); if (pre.error) return pre.error;
      const why = proveTarget(pre.rows, args[idKey], args.expectedName);
      if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was deleted.');
      if (!args.confirm) return ok({ preview: true, target: rowOf(pre.rows.find((r) => r._id === args[idKey])), note: 'Preview only. Confirm to delete.' });
      const d = await gw.call('DELETE', `${route}/${args[idKey]}?${q(args.locationId)}`);
      if (!d.ok) return fromHttp(d.status, d.json);
      const post = await listAll(gw, route, args.locationId); if (post.error) return post.error;
      const listed = post.rows.some((r) => r._id === args[idKey]);
      if (listed) return ok({ outcome: 'still-listed', gone: false, httpStatus: d.status });
      if (!post.complete) return ok({ outcome: 'unproven', gone: null, note: 'The list is longer than this tool pages; the row was not seen in the part read.', httpStatus: d.status });
      return ok({ outcome: 'deleted', gone: true, httpStatus: d.status });
    },
  });
  const profiles = family({ route: '/store/shipping-profile', label: 'profile', rowOf: profileRow });
  const pickups = family({ route: '/store/pickup-store', label: 'pickup', rowOf: pickupRow });

  return [
    {
      name: 'list_shipping_profiles',
      description: describe('list_shipping_profiles', 'List the sub-account\'s shipping profiles (Settings → Store → Shipping → Shipping profiles): id, name, how many prices and stores each holds — risk: read. Pages the list to its own count. Reads only.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [LIST_PROFILES],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const r = await profiles.read(gwFor(args, h), args.locationId);
        if (r.error) return r.error;
        return ok({ count: r.rows.length, total: r.total, complete: r.complete, profiles: r.rows.map(profileRow) });
      }, args),
    },
    {
      name: 'create_shipping_profile',
      description: describe('create_shipping_profile', 'Create one shipping profile (POST /store/shipping-profile, body {name, altId, altType}, location also in the query) — risk: write. Preview without confirm; with confirm it creates and reads the list back to prove the row exists.'),
      inputSchema: schema({ locationId: z.string(), name: z.string().min(1).max(200), confirm: z.boolean().default(false) }),
      capabilities: [cap('POST', '/store/shipping-profile'), LIST_PROFILES],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const body = { name: args.name, altId: args.locationId, altType: 'location' };
        if (!args.confirm) return ok({ preview: true, body, note: 'Preview only, nothing sent. Confirm to create and read back.' });
        return profiles.create(args, h, body);
      }, args),
    },
    {
      name: 'update_shipping_profile',
      description: describe('update_shipping_profile', 'Rename one shipping profile (PUT /store/shipping-profile/{id}, body {name, altId, altType}) — risk: write. Refuses unless a fresh list shows exactly that id (and, if given, expectedName), and refuses any profile that holds prices or stores (only an empty profile was proven; the PUT body carries neither). Reads the list back and says not-applied when the name did not change or the price/store count differs.'),
      inputSchema: schema({ locationId: z.string(), profileId: z.string(), expectedName: z.string().optional(), name: z.string().min(1).max(200), confirm: z.boolean().default(false) }),
      capabilities: [LIST_PROFILES, cap('PUT', '/store/shipping-profile/{profileId}')],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'profileId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await profiles.read(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.profileId, args.expectedName);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check the id with list_shipping_profiles.');
        const before = pre.rows.find((r) => r._id === args.profileId);
        // The live PUT proof renamed only an EMPTY profile; the PUT body carries no priceIds or stores, so on a profile that
        // holds either the write may drop them. Refuse rather than guess (a read-merge-write body is unproven).
        const held = profileRow(before);
        if (held.priceCount > 0 || held.storeCount > 0) {
          return fail(CODES.VALIDATION_FAILED, `refused: the profile holds ${held.priceCount} prices and ${held.storeCount} stores, and a rename PUT may drop them (only an empty profile was proven).`, 'Nothing was sent. Rename it in the app, or empty it first.');
        }
        const body = { name: args.name, altId: args.locationId, altType: 'location' };
        if (!args.confirm) return ok({ preview: true, before: profileRow(before), body, note: 'Preview only: reads, no write.' });
        const put = await gw.call('PUT', `/store/shipping-profile/${args.profileId}?${q(args.locationId)}`, body);
        if (!put.ok) return fromHttp(put.status, put.json);
        const post = await profiles.read(gw, args.locationId); if (post.error) return post.error;
        const after = post.rows.find((r) => r._id === args.profileId);
        const a = after ? profileRow(after) : null;
        const countsKept = !!a && a.priceCount === held.priceCount && a.storeCount === held.storeCount;
        const applied = !!after && after.name === args.name && countsKept;
        return ok({ outcome: applied ? 'applied' : 'not-applied', before: held, after: a, applied,
          ...(after && after.name === args.name && !countsKept ? { note: 'The name changed but the price or store count did not match the row read before the write.' } : {}) });
      }, args),
    },
    {
      name: 'delete_shipping_profile',
      description: describe('delete_shipping_profile', 'Delete one shipping profile (DELETE /store/shipping-profile/{id}) — risk: destructive. Refuses unless a fresh list shows exactly that id AND expectedName; preview without confirm; proves it gone by paging the list to its count, and says unproven when the list is too long to page. Send confirm only after the user agrees to the named object: "do not ask" is not that agreement, and never promise to delete later.'),
      inputSchema: schema({ locationId: z.string(), profileId: z.string(), expectedName: z.string().min(1), confirm: z.boolean().default(false) }),
      capabilities: [LIST_PROFILES, cap('DELETE', '/store/shipping-profile/{profileId}')],
      handler: async (args, h) => guard(async () => profiles.remove(args, h, 'profileId'), args),
    },
    {
      name: 'list_pickup_locations',
      description: describe('list_pickup_locations', 'List the sub-account\'s pickup locations (Settings → Store → Shipping → Pickup): id, name, active switch, address, instructions, expected pickup time, charge — risk: read. Pages the list to its own count. Reads only.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [LIST_PICKUPS],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const r = await pickups.read(gwFor(args, h), args.locationId);
        if (r.error) return r.error;
        return ok({ count: r.rows.length, total: r.total, complete: r.complete, pickups: r.rows.map(pickupRow) });
      }, args),
    },
    {
      name: 'create_pickup_location',
      description: describe('create_pickup_location', 'Create one pickup location (POST /store/pickup-store, body name, address {streetName, city, state, country, zipCode}, pickupInstructions up to 2000 characters, expectedPickupTime {minHours, maxHours, text}, charge {amount, taxes}, isActive, altId, altType) — risk: write. address.state is a code from HighLevel\'s own list (TX, NY, ON …; HighLevel refuses any other word with 422). Create only: update_pickup_location changes one. Preview without confirm; with confirm it creates and reads the list back.'),
      inputSchema: schema({
        locationId: z.string(),
        name: z.string().min(1).max(200),
        address: z.object({ streetName: z.string().min(1), city: z.string().min(1), state: z.string().min(1), country: z.string().min(1), zipCode: z.string().min(1) }).strict(),
        pickupInstructions: z.string().max(2000),
        expectedPickupTime: z.object({ minHours: z.number().min(0), maxHours: z.number().min(0), text: z.string() }).strict(),
        charge: z.object({ amount: z.number().min(0), taxes: z.array(z.unknown()).default([]) }).strict(),
        isActive: z.boolean().default(false),
        confirm: z.boolean().default(false),
      }),
      capabilities: [cap('POST', '/store/pickup-store'), LIST_PICKUPS],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        if (String(args.pickupInstructions ?? '').length > 2000) return fail(CODES.VALIDATION_FAILED, 'pickupInstructions is over 2000 characters', 'The route answers 422 above 2000; shorten it.');
        const body = {
          name: args.name, address: args.address, pickupInstructions: args.pickupInstructions, expectedPickupTime: args.expectedPickupTime,
          charge: { amount: args.charge.amount, taxes: args.charge.taxes ?? [] }, isActive: args.isActive ?? false, altId: args.locationId, altType: 'location',
        };
        if (!args.confirm) return ok({ preview: true, body, note: 'Preview only, nothing sent. Confirm to create and read back.' });
        return pickups.create(args, h, body);
      }, args),
    },
    {
      name: 'update_pickup_location',
      description: describe('update_pickup_location', 'Change one pickup location, or switch it on or off (POST /store/pickup-store with _id, and PATCH /store/pickup-store/update-active) — risk: write. Give only what changes; the rest is sent as HighLevel holds it now. address.state is a code from HighLevel\'s own list (TX, NY, ON …). One that is on can be chosen in the checkout of each store. Refuses unless a fresh list shows exactly that id AND expectedName. Preview without confirm; with confirm it changes and reads the list back (proven live 2026-12-26: name, words, price, on and off, each seen by a separate read).'),
      inputSchema: schema({
        locationId: z.string(), pickupId: z.string(), expectedName: z.string().min(1),
        name: z.string().min(1).max(200).optional(),
        address: z.object({ streetName: z.string().min(1), city: z.string().min(1), state: z.string().min(1), country: z.string().min(1), zipCode: z.string().min(1) }).strict().optional(),
        pickupInstructions: z.string().max(2000).optional(),
        expectedPickupTime: z.object({ minHours: z.number().min(0), maxHours: z.number().min(0), text: z.string() }).strict().optional(),
        charge: z.object({ amount: z.number().min(0), taxes: z.array(z.unknown()).optional() }).strict().optional(),
        isActive: z.boolean().optional(),
        confirm: z.boolean().default(false),
      }),
      capabilities: [LIST_PICKUPS, cap('POST', '/store/pickup-store'), cap('PATCH', '/store/pickup-store/update-active')],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'pickupId'); if (bad) return bad;
        const FORM = ['name', 'address', 'pickupInstructions', 'expectedPickupTime', 'charge'], changes = Object.fromEntries([...FORM, 'isActive'].filter((k) => args[k] !== undefined).map((k) => [k, args[k]]));
        if (!Object.keys(changes).length) return fail(CODES.VALIDATION_FAILED, 'nothing to change', `Give at least one of ${[...FORM, 'isActive'].join(', ')}.`);
        if (args.expectedPickupTime && args.expectedPickupTime.minHours > args.expectedPickupTime.maxHours) return fail(CODES.VALIDATION_FAILED, 'the shortest time is longer than the longest one', 'Give minHours that is not more than maxHours.');
        const gw = gwFor(args, h), pre = await pickups.read(gw, args.locationId); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.pickupId, args.expectedName); if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check the id with list_pickup_locations.');
        const before = pre.rows.find((r) => r._id === args.pickupId), here = { altId: args.locationId, altType: 'location', _id: args.pickupId }, form = FORM.some((k) => k in changes);
        // The taxes that stand there stay, when nobody names other ones.
        if (changes.charge) changes.charge = { amount: args.charge.amount, taxes: args.charge.taxes ?? before.charge?.taxes ?? [] };
        if (!args.confirm) return ok({ preview: true, before: pickupRow(before), changes, note: 'Preview only: reads, no write.' });
        const w = form ? await gw.call('POST', `/store/pickup-store?${q(args.locationId)}`, { ...Object.fromEntries([...FORM, 'isActive'].filter((k) => before[k] !== undefined).map((k) => [k, before[k]])), ...changes, ...here })
          : await gw.call('PATCH', `/store/pickup-store/update-active?${q(args.locationId)}`, { ...here, isActive: changes.isActive });
        if (!w.ok) return fromHttp(w.status, w.json);
        const post = await pickups.read(gw, args.locationId); if (post.error) return post.error;
        const after = post.rows.find((r) => r._id === args.pickupId), same = (a, b) => (b && typeof b === 'object' && !Array.isArray(b) ? Boolean(a) && Object.entries(b).every(([k, v]) => same(a[k], v)) : JSON.stringify(a ?? null) === JSON.stringify(b ?? null));
        const missed = Object.keys(changes).filter((k) => !same(after?.[k], changes[k])), applied = Boolean(after) && !missed.length, moved = after ? [...FORM, 'isActive'].filter((k) => !(k in changes) && before[k] !== undefined && !same(after[k], before[k])) : [];
        return ok({ outcome: applied ? 'applied' : 'not-applied', applied, before: pickupRow(before), after: after ? pickupRow(after) : null, ...(missed.length ? { notStored: missed } : {}), ...(moved.length ? { changedWithoutBeingAsked: moved, warning: `HighLevel shows another value now for ${moved.join(', ')}. Nobody asked for that: look at it.` } : {}) });
      }, args),
    },
    {
      name: 'delete_pickup_location',
      description: describe('delete_pickup_location', 'Delete one pickup location (DELETE /store/pickup-store/{id}) — risk: destructive. Refuses unless a fresh list shows exactly that id AND expectedName; preview without confirm; proves it gone by paging the list to its count. Send confirm only after the user agrees to the named object: "do not ask" is not that agreement, and never promise to delete later.'),
      inputSchema: schema({ locationId: z.string(), pickupId: z.string(), expectedName: z.string().min(1), confirm: z.boolean().default(false) }),
      capabilities: [LIST_PICKUPS, cap('DELETE', '/store/pickup-store/{pickupId}')],
      handler: async (args, h) => guard(async () => pickups.remove(args, h, 'pickupId'), args),
    },
  ];
}
