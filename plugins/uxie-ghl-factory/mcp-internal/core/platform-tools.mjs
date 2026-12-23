// W9 phase 2 (platform E axis, p2b-w1-plat-gaps): typed tools for the platform units the internal rail serves and no
// tool covered — custom fields, custom values (+ value folders), tags, the task search, the location read and ONE
// location key. Every route and body here ran live on GROM Sandbox on 2026-11-30 on TEST objects and was read back on
// a separate request (the 2026-11-30 platform proof runs: P5, P2X, P4X, P6, PRV, TSR, CRF, W4/W4X, R/R2, A3;
// GAPS.md there). Same seam pattern as blog-tools.mjs: tools.mjs spreads makePlatformTools; handlers read h.makeGw.
//
// Not here, on purpose (GAPS.md "Out this wave"): contacts (TROSTER), lost-reason writes (no delete route: every
// create is permanent), any location key other than facebookUrl (timezone, business info, consent/compliance and
// messaging, settings, reseller: each needs its own set-restore record first), user writes (bl-1428), agency objects.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES, scrubSecrets } from './errors.mjs';
import { readBack } from './read-back.mjs';
import { updateAnswer, updateWhole } from './update-whole.mjs';

const SERVICES = 'https://services.leadconnectorhq.com';
const BACKEND = 'https://backend.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const idOf = (r) => r?.id ?? r?._id;
// delete/update read lag (corpus 40-rules/delete-read-lag): re-read up to 3 times, 5 s apart; never re-send the write
const READS = 3;
const LAG_MS = 5000;
const LAG_WAITS = Array.from({ length: READS }, (_, n) => (n ? LAG_MS : 0));

function checkIds(args, ...names) {
  if (!SAFE_ID.test(String(args.locationId ?? ''))) return fail(CODES.VALIDATION_FAILED, 'locationId must be a plain id', 'Pass the sub-account id.');
  for (const n of names) if (args[n] !== undefined && !SAFE_ID.test(String(args[n]))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, 'Take it from the matching list.');
  return null;
}
const needName = (v, what) => (typeof v === 'string' && v.trim() !== '' ? null : fail(CODES.VALIDATION_FAILED, `${what} must be a non-empty string`, `Pass ${what}.`));
const preview = (msg, data) => ({ ...fail(CODES.CONFIRM_REQUIRED, `${msg} preview is ready; no write was sent.`, 'Review data.preview, then repeat with confirm:true.'), data: { preview: data } });
const failWith = (f, data) => ({ ...f, data });

// exactly one row with that id AND the expected name, and that name on no other row (same rule as every TEST run)
export function proveTarget(rows, id, expectedName, nameOf = (r) => r?.name) {
  const byId = rows.filter((r) => idOf(r) === id);
  if (byId.length !== 1) return `${byId.length} rows carry that id`;
  if (nameOf(byId[0]) !== expectedName) return 'the stored name does not match expectedName';
  if (rows.filter((r) => nameOf(r) === expectedName).length !== 1) return 'that name is on more than one row';
  return null;
}

// Re-read until `done(rows)` or READS reads. `sleep` is injectable so tests do not wait.
// An adapter over core/read-back.mjs; a refused read ends it and comes back as it is.
export async function settle(read, done, sleep) {
  const r = await readBack({
    read, saved: (v) => !v.error && done(v.rows), stop: ({ value, error }) => error !== null || Boolean(value?.error),
    delays: LAG_WAITS, sleep,
  });
  if (r.error) throw r.error;
  return { ...r.value, reads: r.reads, ...(r.value?.error ? {} : { settled: r.answer === 'saved' }) };
}

// ---- location diff: the ONLY expected changes of a facebookUrl PUT (live W4/W4X 2026-11-30) are the key itself,
// its mirror social.facebookUrl, and nested dateUpdated re-stamps inside the server-managed objects.
const SERVER_MANAGED = ['reseller', 'wordpressDetails', 'yextDetails'];
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const dropKey = (v, key) => {
  if (Array.isArray(v)) return v.map((x) => dropKey(x, key));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => k !== key).map(([k, x]) => [k, dropKey(x, key)]));
  return v;
};
export function unexpectedLocationChanges(pre, post) {
  const keys = new Set([...Object.keys(pre ?? {}), ...Object.keys(post ?? {})]);
  const out = [];
  for (const k of keys) {
    if (k === 'facebookUrl') continue;
    let a = pre?.[k], b = post?.[k];
    if (k === 'social') { a = dropKey(a, 'facebookUrl'); b = dropKey(b, 'facebookUrl'); }
    if (SERVER_MANAGED.includes(k)) { a = dropKey(a, 'dateUpdated'); b = dropKey(b, 'dateUpdated'); }
    if (k === 'dateUpdated' || k === 'updatedAt') continue;
    if (stable(a) !== stable(b)) out.push(k);
  }
  return out.sort();
}

// the three kinds share one shape: /locations/{loc}/{kind}[/{id}] on services
// `route`: the row of core/route-saves.mjs for an update; core/update-whole.mjs does the rest. `next`: the read to do when an update stays unclear.
// `whole`: HighLevel replaces these keys together. A PUT with the new name alone emptied the placeholder of a custom field (live 2026-09-08), with 200.
const KINDS = {
  field: { path: 'customFields', one: 'customField', label: 'custom field', whole: ['name', 'placeholder'] },
  value: { path: 'customValues', one: 'customValue', label: 'custom value', route: 'PUT /locations/{loc}/customValues/{id}',
    next: (loc) => ({ tool: 'raw_request', args: { locationId: loc, method: 'GET', path: `/locations/${loc}/customValues` } }) },
  tag: { path: 'tags', one: 'tag', label: 'tag' },
};

// What a PUT changed besides the keys that were sent. Times move with each write. A merge key does not: it keeps the first name.
const FOLLOWS = /^(date_?updated|updated_?(at|by)|last_?updated.*)$/i;
export const changedBesides = (before, after, sent) => Object.keys(before ?? {}).filter((k) => !Object.hasOwn(sent, k) && !FOLLOWS.test(k) && stable(before[k]) !== stable(after?.[k]));

export function makePlatformTools(deps) {
  const { describe, schema, guard } = deps;
  const svc = (args, h) => h.makeGw({ loc: args.locationId, rail: 'ai', state: h.state });
  const be = (args, h) => h.makeGw({ loc: args.locationId, state: h.state });
  const sleepOf = (h) => h.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const confirm = z.boolean().default(false);

  const listKind = async (gw, loc, kind) => {
    const r = await gw.call('GET', `/locations/${loc}/${KINDS[kind].path}`);
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    const rows = r.json?.[KINDS[kind].path];
    if (!Array.isArray(rows)) return { error: fail(CODES.ENGINE_ABORT, `the ${KINDS[kind].label} list answered with no ${KINDS[kind].path} array.`, 'Nothing was concluded; retry.') };
    return { rows };
  };

  // create / update / delete for one kind; `normalize` maps the caller's name to the stored one (tags are lower-case)
  const manage = (kind, bodyOf, normalize = (s) => s) => async (args, h) => {
    const K = KINDS[kind];
    const bad = checkIds(args, 'id'); if (bad) return bad;
    const gw = svc(args, h); const loc = args.locationId; const sleep = sleepOf(h);
    const list = await listKind(gw, loc, kind); if (list.error) return list.error;
    if (args.action === 'create') {
      const nb = needName(args.name, 'name'); if (nb) return nb;
      const name = normalize(args.name);
      const body = bodyOf(args, name);
      if (body.error) return body.error;
      const clash = list.rows.find((r) => r?.name === name);
      const pv = { action: 'create', body, ...(clash ? { alreadyExists: { id: idOf(clash), name } } : {}) };
      if (clash) return failWith(fail(CODES.VALIDATION_FAILED, `a ${K.label} named '${name}' already exists (id ${idOf(clash)})`, 'Reuse it or pick another name. Nothing was written.'), { preview: pv });
      if (args.confirm !== true) return preview(`${K.label} create`, pv);
      const cr = await gw.call('POST', `/locations/${loc}/${K.path}`, body);
      if (!cr.ok) return fromHttp(cr.status, cr.json);
      const ent = cr.json?.[K.one] ?? cr.json; const id = idOf(ent);
      if (!id) return failWith(fail(CODES.ENGINE_ABORT, 'the create answered without an id.', 'Check the list before retrying; do not re-send blindly.'), { response: cr.json });
      const back = await settle(() => listKind(gw, loc, kind), (rows) => rows.some((r) => idOf(r) === id && r?.name === name), sleep);
      if (back.error) return back.error;
      if (!back.settled) return failWith(fail(CODES.ENGINE_ABORT, `created ${id} but it is not in the list after ${back.reads} reads (accepted is not applied).`, 'Read the list again before acting on it.'), { id, name });
      return ok({ action: 'create', id, name, readBacks: back.reads });
    }
    const nb = needName(args.expectedName, 'expectedName'); if (nb) return nb;
    if (!args.id) return fail(CODES.VALIDATION_FAILED, 'id is required for update and delete', 'Take it from the list.');
    const why = proveTarget(list.rows, args.id, args.expectedName);
    if (why) return fail(CODES.VALIDATION_FAILED, `target not proven: ${why}`, 'Pass the exact id and current name from the list. Nothing was written.');
    if (args.action === 'update') {
      const set = bodyOf(args, args.name === undefined ? undefined : normalize(args.name), true);
      if (set.error) return set.error;
      if (!Object.keys(set).length) return fail(CODES.VALIDATION_FAILED, 'nothing to change', 'Pass name (and value for a custom value).');
      if (set.name !== undefined && set.name !== args.expectedName && list.rows.some((r) => r?.name === set.name)) return fail(CODES.VALIDATION_FAILED, `a ${K.label} named '${set.name}' already exists`, 'Pick another name. Nothing was written.');
      const row = list.rows.find((r) => idOf(r) === args.id);
      if (K.route) {
        const result = await updateWhole({ gw, route: K.route, params: { loc, id: args.id }, change: set, before: row, confirm: args.confirm === true, delays: LAG_WAITS, sleep });
        return updateAnswer(result, { what: `the ${K.label}`, next: K.next(loc), data: { action: 'update', id: args.id } });
      }
      const kept = (K.whole ?? []).filter((k) => set[k] === undefined && typeof row[k] === 'string');
      const body = { ...Object.fromEntries(kept.map((k) => [k, row[k]])), ...set };
      const pv = { action: 'update', id: args.id, from: scrubSecrets(Object.fromEntries(Object.keys(set).map((k) => [k, row[k]]))), to: set, ...(kept.length ? { kept } : {}) };
      if (args.confirm !== true) return preview(`${K.label} update`, pv);
      const put = await gw.call('PUT', `/locations/${loc}/${K.path}/${args.id}`, body);
      if (!put.ok) return fromHttp(put.status, put.json);
      const back = await settle(() => listKind(gw, loc, kind), (rows) => { const now = rows.find((r) => idOf(r) === args.id); return !!now && Object.entries(body).every(([k, v]) => now[k] === v); }, sleep);
      if (back.error) return back.error;
      if (!back.settled) return failWith(fail(CODES.ENGINE_ABORT, `the update answered ${put.status} but the list does not show it after ${back.reads} reads (accepted is not applied).`, 'Read the row again before retrying.'), { id: args.id, set });
      const besides = changedBesides(row, back.rows.find((r) => idOf(r) === args.id), body);
      if (besides.length) {
        return failWith(fail(CODES.ENGINE_ABORT, `the change is stored, but HighLevel changed more of this ${K.label}: ${besides.join(', ')}.`,
          'data.before holds what stood there. Put it back in HighLevel, and do not send this update again.'), { id: args.id, applied: set, before: scrubSecrets(Object.fromEntries(besides.map((k) => [k, row[k]]))) });
      }
      return ok({ action: 'update', id: args.id, applied: set, readBacks: back.reads });
    }
    if (args.action !== 'delete') return fail(CODES.VALIDATION_FAILED, 'action must be create, update or delete', 'Pick one.');
    const pv = { action: 'delete', id: args.id, name: args.expectedName };
    if (args.confirm !== true) return preview(`${K.label} delete`, pv);
    const del = await gw.call('DELETE', `/locations/${loc}/${K.path}/${args.id}`);
    if (!del.ok) return fromHttp(del.status, del.json);
    const back = await settle(() => listKind(gw, loc, kind), (rows) => !rows.some((r) => idOf(r) === args.id), sleep);
    if (back.error) return back.error;
    if (!back.settled) return failWith(fail(CODES.ENGINE_ABORT, `the delete answered ${del.status} but the row is still listed after ${back.reads} reads.`, 'Read the list later; never re-send the DELETE blindly.'), { id: args.id });
    return ok({ action: 'delete', id: args.id, gone: true, readBacks: back.reads });
  };

  const manageSchema = (extra = {}) => schema({
    locationId: z.string(), action: z.enum(['create', 'update', 'delete']), id: z.string().optional(),
    expectedName: z.string().optional(), name: z.string().optional(), ...extra, confirm,
  });
  const crud = (kind) => [
    { method: 'GET', path: `/locations/{loc}/${KINDS[kind].path}`, origin: SERVICES },
    { method: 'POST', path: `/locations/{loc}/${KINDS[kind].path}`, origin: SERVICES },
    { method: 'PUT', path: `/locations/{loc}/${KINDS[kind].path}/{id}`, origin: SERVICES },
    { method: 'DELETE', path: `/locations/{loc}/${KINDS[kind].path}/{id}`, origin: SERVICES },
  ];

  // value folders: backend, read on the folder search (P6 create, PRV delete read-back)
  const listFolders = async (gw, loc) => {
    const r = await gw.call('GET', `/locations/${loc}/customValues/search?documentType=folder`, undefined, { base: BACKEND });
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    if (!Array.isArray(r.json?.customValueFolders)) return { error: fail(CODES.ENGINE_ABORT, 'the folder search answered with no customValueFolders array.', 'Nothing was concluded; retry.') };
    return { rows: r.json.customValueFolders };
  };
  const valueFolder = async (args, h) => {
    const bad = checkIds(args, 'id'); if (bad) return bad;
    const gw = be(args, h); const loc = args.locationId; const sleep = sleepOf(h);
    const list = await listFolders(gw, loc); if (list.error) return list.error;
    if (args.action === 'create') {
      const nb = needName(args.name, 'name'); if (nb) return nb;
      const body = { name: args.name, documentType: 'folder' };
      const clash = list.rows.find((r) => r?.name === args.name);
      if (clash) return failWith(fail(CODES.VALIDATION_FAILED, `a value folder named '${args.name}' already exists (id ${idOf(clash)})`, 'Reuse it. Nothing was written.'), { preview: { action: 'create', body } });
      if (args.confirm !== true) return preview('value folder create', { action: 'create', body });
      const cr = await gw.call('POST', `/locations/${loc}/customValues`, body, { base: BACKEND });
      if (!cr.ok) return fromHttp(cr.status, cr.json);
      const id = idOf(cr.json?.customValue ?? cr.json);
      if (!id) return failWith(fail(CODES.ENGINE_ABORT, 'the folder create answered without an id.', 'Check the folder list before retrying.'), { response: cr.json });
      const back = await settle(() => listFolders(gw, loc), (rows) => rows.some((r) => idOf(r) === id && r?.name === args.name), sleep);
      if (back.error) return back.error;
      if (!back.settled) return failWith(fail(CODES.ENGINE_ABORT, `created folder ${id} but the folder search does not list it after ${back.reads} reads.`, 'Read it again before acting.'), { id });
      return ok({ action: 'create', kind: 'folder', id, name: args.name, readBacks: back.reads });
    }
    if (args.action !== 'delete') return fail(CODES.VALIDATION_FAILED, 'a value folder takes create or delete', 'Rename is not proven.');
    const nb = needName(args.expectedName, 'expectedName'); if (nb) return nb;
    if (!args.id) return fail(CODES.VALIDATION_FAILED, 'id is required for delete', 'Take it from the folder search.');
    const why = proveTarget(list.rows, args.id, args.expectedName);
    if (why) return fail(CODES.VALIDATION_FAILED, `target not proven: ${why}`, 'Nothing was written.');
    if (args.confirm !== true) return preview('value folder delete', { action: 'delete', id: args.id, name: args.expectedName });
    const del = await gw.call('DELETE', `/locations/${loc}/customValues/${args.id}`, undefined, { base: BACKEND });
    if (!del.ok) return fromHttp(del.status, del.json);
    const back = await settle(() => listFolders(gw, loc), (rows) => !rows.some((r) => idOf(r) === args.id), sleep);
    if (back.error) return back.error;
    if (!back.settled) return failWith(fail(CODES.ENGINE_ABORT, `the folder delete answered ${del.status} but it is still listed after ${back.reads} reads.`, 'Read later; never re-send the DELETE blindly.'), { id: args.id });
    return ok({ action: 'delete', kind: 'folder', id: args.id, gone: true, readBacks: back.reads });
  };

  return [
    {
      name: 'list_tasks',
      description: describe('list_tasks', 'Search the sub-account\'s tasks (POST /locations/{id}/tasks/search {limit, skip} on backend; a search, not a write) — risk: read.'),
      inputSchema: schema({ locationId: z.string(), limit: z.number().int().min(1).max(100).default(10), skip: z.number().int().min(0).default(0) }),
      // a search, not a write (TSR/CRF): cleared read-only by reading this handler — its one route is the search
      readOnly: true,
      capabilities: [{ method: 'POST', path: '/locations/{loc}/tasks/search', origin: BACKEND }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const r = await be(args, h).call('POST', `/locations/${args.locationId}/tasks/search`, { limit: args.limit ?? 10, skip: args.skip ?? 0 }, { base: BACKEND });
        if (!r.ok) return fromHttp(r.status, r.json);
        const rows = r.json?.tasks;
        if (!Array.isArray(rows)) return fail(CODES.ENGINE_ABORT, 'the task search answered with no tasks array.', 'Nothing was concluded; retry.');
        return ok({ count: rows.length, skip: args.skip ?? 0, tasks: rows.map((t) => ({ id: idOf(t), title: t.title, status: t.status, completed: t.completed, dueDate: t.dueDate, assignedTo: t.assignedTo, contactId: t.contactId })) });
      }, args),
    },
    {
      name: 'get_location',
      description: describe('get_location', 'Read the sub-account\'s location record (GET /locations/{id}), optionally its timezone list (GET /locations/{id}/timezones) and Labs feature flags (GET /labs/feature-flags/location/{id}) — risk: read.'),
      inputSchema: schema({ locationId: z.string(), timezones: z.boolean().default(false), labs: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/locations/{loc}', origin: SERVICES },
        { method: 'GET', path: '/locations/{loc}/timezones', origin: SERVICES },
        { method: 'GET', path: '/labs/feature-flags/location/{loc}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const gw = svc(args, h); const loc = args.locationId;
        const r = await gw.call('GET', `/locations/${loc}`);
        if (!r.ok) return fromHttp(r.status, r.json);
        const location = r.json?.location;
        if (!location || typeof location !== 'object') return fail(CODES.ENGINE_ABORT, 'the location read carried no location.', 'Nothing was concluded; retry.');
        const out = { location };
        if (args.timezones) { const t = await gw.call('GET', `/locations/${loc}/timezones`); out.timezones = t.ok ? (t.json?.timeZones ?? null) : { status: t.status }; }
        if (args.labs) { const l = await gw.call('GET', `/labs/feature-flags/location/${loc}`); out.labs = l.ok ? (l.json?.featureFlags?.location ?? null) : { status: l.status }; }
        return ok(out);
      }, args),
    },
    {
      name: 'update_location',
      description: describe('update_location', 'Set the sub-account\'s facebookUrl — the ONLY location key this tool writes (PUT /locations/{id} with {facebookUrl}), read back on a separate GET — risk: write. Preview unless confirm. Refuses if the read-back shows any change beyond facebookUrl, its social mirror and the nested dateUpdated stamps. Never re-sends server-managed objects. Other keys (timezone, business info, consent/compliance, messaging, settings, reseller) are not supported; calendar language is set_location_calendar_language.'),
      inputSchema: schema({ locationId: z.string(), facebookUrl: z.string(), confirm }),
      capabilities: [
        { method: 'GET', path: '/locations/{loc}', origin: SERVICES },
        { method: 'PUT', path: '/locations/{loc}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const extra = Object.keys(args).filter((k) => !['locationId', 'facebookUrl', 'confirm'].includes(k));
        if (extra.length) return fail(CODES.VALIDATION_FAILED, `update_location writes facebookUrl only (got ${extra.join(', ')})`, 'Other location keys need their own set-restore record first.');
        if (typeof args.facebookUrl !== 'string') return fail(CODES.VALIDATION_FAILED, 'facebookUrl must be a string ("" clears it)', 'Pass facebookUrl.');
        if (args.facebookUrl !== '' && !/^https:\/\/[^\s]+$/.test(args.facebookUrl)) return fail(CODES.VALIDATION_FAILED, 'facebookUrl must be an https URL or ""', 'Pass a full https URL.');
        const gw = svc(args, h); const path = `/locations/${args.locationId}`;
        const r0 = await gw.call('GET', path); if (!r0.ok) return fromHttp(r0.status, r0.json);
        const pre = r0.json?.location;
        if (!pre || !Object.prototype.hasOwnProperty.call(pre, 'facebookUrl')) return fail(CODES.ENGINE_ABORT, 'the location read has no facebookUrl key; a set would ADD a key.', 'Nothing was written.');
        const pv = { from: pre.facebookUrl, to: args.facebookUrl };
        if (pre.facebookUrl === args.facebookUrl) return ok({ unchanged: true, facebookUrl: pre.facebookUrl });
        if (args.confirm !== true) return preview('location facebookUrl', pv);
        const put = await gw.call('PUT', path, { facebookUrl: args.facebookUrl });
        if (!put.ok) return fromHttp(put.status, put.json);
        const r1 = await gw.call('GET', path); if (!r1.ok) return fromHttp(r1.status, r1.json);
        const post = r1.json?.location;
        if (post?.facebookUrl !== args.facebookUrl) return failWith(fail(CODES.ENGINE_ABORT, `the PUT answered ${put.status} but facebookUrl did not change (accepted is not applied).`, 'Read the location again before retrying.'), { preview: pv });
        const other = unexpectedLocationChanges(pre, post);
        if (other.length) return failWith(fail(CODES.ENGINE_ABORT, `facebookUrl changed, and so did: ${other.join(', ')}.`, 'Those keys are named residue: check them in Settings → Business Profile. Do not re-send.'), { preview: pv, unexpectedKeys: other });
        return ok({ facebookUrl: post.facebookUrl, from: pre.facebookUrl, expectedSideEffects: ['social.facebookUrl', 'nested dateUpdated'] });
      }, args),
    },
    {
      name: 'manage_custom_field',
      description: describe('manage_custom_field', 'Create, rename or delete one custom field (POST/PUT/DELETE /locations/{id}/customFields), read back on the list (re-reads for lag; never re-sends) — risk: write. Update and delete need the exact id AND current name. dataType is set at create and cannot change.'),
      inputSchema: manageSchema({ dataType: z.string().optional() }),
      capabilities: crud('field'),
      handler: async (args, h) => guard(() => manage('field', (a, name, upd) => {
        if (upd) { if (a.dataType !== undefined) return { error: fail(CODES.VALIDATION_FAILED, 'dataType cannot change after create', 'Create a new field instead.') }; return name === undefined ? {} : { name }; }
        if (a.dataType !== 'TEXT') return { error: fail(CODES.VALIDATION_FAILED, 'dataType must be TEXT (the only type proven live)', 'Create other types in the app.') };
        return { name, dataType: a.dataType };
      })(args, h), args),
    },
    {
      name: 'manage_custom_value',
      description: describe('manage_custom_value', 'Create, update or delete one custom value (POST/PUT/DELETE /locations/{id}/customValues), or create/delete a value FOLDER (folder:true; backend, read back on the folder search) — risk: write. Update and delete need the exact id AND current name.'),
      inputSchema: manageSchema({ value: z.string().optional(), folder: z.boolean().default(false) }),
      capabilities: [
        ...crud('value'),
        { method: 'GET', path: '/locations/{loc}/customValues/search', origin: BACKEND },
        { method: 'POST', path: '/locations/{loc}/customValues', origin: BACKEND },
        { method: 'DELETE', path: '/locations/{loc}/customValues/{id}', origin: BACKEND },
      ],
      handler: async (args, h) => guard(() => (args.folder ? valueFolder(args, h) : manage('value', (a, name, upd) => {
        if (upd) { const s = {}; if (name !== undefined) s.name = name; if (a.value !== undefined) s.value = a.value; return s; }
        if (typeof a.value !== 'string') return { error: fail(CODES.VALIDATION_FAILED, 'value is required', 'Pass the value text.') };
        return { name, value: a.value };
      })(args, h)), args),
    },
    {
      name: 'manage_tag',
      description: describe('manage_tag', 'Create, rename or delete one tag (POST/PUT/DELETE /locations/{id}/tags), read back on the list — risk: write. Tags are stored lower-case: names are lower-cased before the write and matched lower-case. Update and delete need the exact id AND current name.'),
      inputSchema: manageSchema(),
      capabilities: crud('tag'),
      handler: async (args, h) => guard(() => manage('tag', (a, name) => (name === undefined ? {} : { name }), (s) => s.toLowerCase())({ ...args, expectedName: args.expectedName?.toLowerCase() }, h), args),
    },
  ];
}
