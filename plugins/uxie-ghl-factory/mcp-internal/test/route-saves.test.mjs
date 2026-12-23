// The table that says what a save does to the fields that it does not name. A word that nobody has seen live is worse than no word: with "merges" a
// tool sends a part and loses the rest, with "replaces" raw_request refuses a call. So only a live proof may stand behind these two.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ROUTE_SAVES } from '../core/route-saves.mjs';

const bare = (route) => route.replace(/\{[^}]+\}/g, '{}');
const CATALOGUE = new Set(JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url))).endpoints?.map((r) => bare(`${r.method} ${r.path}`)) ?? []);
const TODAY = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
const PARTS = new Set(['save', 'proof', 'read', 'keys', 'names', 'also', 'empties', 'keeps', 'fixed', 'follows', 'along', 'refuse', 'byType', 'inApp', 'tool']);

/** What is wrong with one row, in words. */
function faults(route, row) {
  const out = [], say = (wrong, text) => { if (wrong) out.push(text); };
  const { save, proof = {}, read, keys, names = {}, empties, keeps = [], fixed = [], follows = [], along = {} } = row;
  say(!['replaces', 'merges', 'unknown'].includes(save), 'save must be replaces, merges or unknown');
  say(save !== 'unknown' && proof.how !== 'live', `"${save}" needs a live proof`);
  say(!['live', 'app source', 'none'].includes(proof.how), 'proof.how must be live, app source or none');
  say(proof.how !== 'none' && !(/^2026-\d\d-\d\d$/.test(proof.on) && proof.on <= TODAY), 'the proof needs the day on which it was seen');
  say(!(typeof proof.saw === 'string' && proof.saw.length > 20), 'proof.saw must say what was seen, or what nobody has seen');
  say(read ? !/^\//.test(read.path ?? '') || Boolean(read.rows) === Boolean(read.one) : save === 'replaces' || keys, 'read needs a path, and rows (a list) or one (an object)');
  const last = route.match(/\{([^}]+)\}$/)?.[1], known = new Set([...route.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]));
  say(!last, 'the route must end with the id of the object');
  say([...(read?.path ?? '').matchAll(/\{([^}]+)\}/g)].some((m) => !known.has(m[1])), 'the read uses an id that the route does not have');
  say(keys !== undefined && !(Array.isArray(keys) && keys.length), 'keys must be a list, or not there when they are not known');
  say(Object.keys(names).some((k) => !keys?.includes(k)), 'names is for keys of the list');
  say(keys?.some((k) => fixed.includes(k) || follows.includes(k)), 'a key cannot be ours and HighLevel\'s');
  say(save === 'replaces' ? !(Array.isArray(empties) && empties.length) : empties !== undefined, '"replaces" names the fields that a live save has emptied (empties), and no other word does');
  say(empties?.some((k) => fixed.includes(k) || (keys && !keys.includes(k))), 'an emptied field must be a key of the save, or it is lost');
  say(keeps.length > 0 && proof.how !== 'live', 'keeps needs a live proof'); say(keeps.some((k) => fixed.includes(k) || keys?.includes(k)), 'a field stands in one list only');
  say(Object.entries(along).some(([k, v]) => typeof v !== 'string' || keys?.includes(k)), 'along is {field of the save: name of the parameter}');
  say(Object.keys(row).some((k) => !PARTS.has(k)), 'a part that nobody reads');
  say(Object.keys(row.also ?? {}).some((k) => !empties?.includes(k)), 'also is for fields that a save empties');
  return out;
}

test('each row is complete, and "replaces" and "merges" have a live proof', () => {
  assert.ok(Object.keys(ROUTE_SAVES).length >= 10);
  for (const [route, row] of Object.entries(ROUTE_SAVES)) { assert.deepEqual(faults(route, row), [], route); if (row.byType) for (const dataType of ['TEXT', 'FILE_UPLOAD']) { const { byType, ...rest } = row; assert.deepEqual(faults(route, { ...rest, ...byType({ dataType, picklistOptions: ['.pdf'], isMultiFileAllowed: true, maxFileLimit: 2 }) }), [], `${route} ${dataType}`); } }
});

test('each route of the table is a route of the catalogue', () => {
  assert.ok(CATALOGUE.size > 1000);
  for (const route of Object.keys(ROUTE_SAVES)) assert.ok(CATALOGUE.has(bare(route)), route);
});

test('CONTROL: a row without a live proof is refused, and so is each other wrong row', () => {
  const good = { save: 'replaces', proof: { how: 'live', on: '2026-12-23', saw: 'the text of the value was gone after a new name' }, read: { path: '/things/{id}', one: 'thing' }, keys: ['name', 'text'], empties: ['text'] };
  const at = (over, route = 'PUT /things/{id}') => faults(route, { ...good, ...over });
  assert.deepEqual(at({}), []);
  for (const save of ['replaces', 'merges']) for (const how of ['app source', 'none']) assert.match(at({ save, proof: { ...good.proof, how } }).join(), /needs a live proof/);
  assert.match(at({ proof: undefined }).join(), /needs a live proof/);
  assert.deepEqual(at({ save: 'unknown', empties: undefined, proof: { how: 'none', saw: 'nobody has read the other fields after a save' } }), []);
  assert.deepEqual(at({ keeps: ['picks'] }), []); assert.deepEqual(at({ keys: undefined, empties: ['hours'] }), []);
  for (const [over, text] of [[{ save: 'maybe' }, /save must be/], [{ proof: { ...good.proof, on: '2031-01-01' } }, /the day/], [{ proof: { ...good.proof, saw: 'ok' } }, /what was seen/], [{ read: { path: '/things/{id}' } }, /rows .* or one/], [{ read: undefined }, /rows .* or one/],
    [{ read: { path: '/things/{other}', one: 'thing' } }, /does not have/], [{ keys: [] }, /must be a list/], [{ names: { options: 'x' } }, /keys of the list/], [{ fixed: ['name'] }, /ours and/], [{ note: 'x' }, /nobody reads/], [{ along: { name: 'loc' } }, /along is/], [{ empties: undefined }, /has emptied/], [{ save: 'merges' }, /no other word/], [{ empties: ['files'] }, /or it is lost/], [{ keeps: ['name'] }, /one list only/], [{ save: 'unknown', empties: undefined, proof: { how: 'none', saw: 'nobody has read the other fields' }, keeps: ['a'] }, /keeps needs a live proof/]]) assert.match(at(over).join(), text);
  assert.match(at({}, 'PUT /things').join(), /must end with the id/);
});

test('outbound config: to switch it on needs the number, and signs the terms again', () => {
  const { refuse } = ROUTE_SAVES['PATCH /agent-deployment/outbound-configs/{configId}']; assert.equal(refuse({}, { enabled: false }), null); assert.equal(refuse({}, { sendingNumber: '1' }), null);
  for (const change of [{ enabled: true }, { enabled: true, sendingNumber: '1' }]) assert.match(refuse({}, change).instead, /set_convai_outbound/);
});

test('what the live records of 2026-12-23 show stands in the table', () => {
  const of = (route) => ROUTE_SAVES[route];
  assert.deepEqual(of('PUT /calendars/{calendarId}').empties, ['openHours']); for (const k of ['slotDuration', 'eventColor']) assert.ok(of('PUT /calendars/{calendarId}').keeps.includes(k), k);
  for (const route of ['PUT /conversations/filters/custom-views/{viewId}', 'PUT /conversations-ai/employeeConfigs/{configId}', 'PUT /membership/locations/{loc}/posts/{postId}', 'PUT /membership/locations/{loc}/categories/{id}', 'PUT /membership/locations/{loc}/products/{id}']) assert.equal(of(route).save, 'merges', route);
  for (const route of ['PUT /locations/{loc}/tags/{id}', 'PUT /events-management/event/{eventId}']) assert.equal(of(route).save, 'unknown', route);
});
