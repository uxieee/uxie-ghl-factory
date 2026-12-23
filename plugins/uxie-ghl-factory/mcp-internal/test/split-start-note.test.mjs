// bl-1534: "saved" was the whole answer to the start of a split test, and on a live site 0 of 92 visits got the second page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const PATH = { control: '/offer', variation: '/offer-b' };
function site({ domainId = 'D1', rows, domains = [{ id: 'D1', url: 'pages.example.com' }], split = false } = {}) {
  const funnel = { _id: 'F1', name: 'Offer', domainId, steps: [{ id: 'S1', name: 'Offer', url: PATH.control, type: 'optin_funnel_page', pages: ['P1', 'PV'], sequence: 1, split, controlTraffic: 100 }] };
  const lookups = rows ?? [{ _id: 'L1', type: 'step', typeId: 'S1', path: PATH.control, domain: 'pages.example.com' }, { _id: 'L2', type: 'page', typeId: 'PV', path: PATH.variation, domain: 'pages.example.com' }];
  const calls = [];
  return { calls, state: {}, rereadOptions: { delays: [0, 0] }, makeGw: () => ({ uid: 'U1', call: async (method, path, body) => {
    calls.push({ method, path });
    if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: structuredClone(funnel) };
    if (path.startsWith('/funnels/lookup/list')) return { ok: true, status: 200, json: { data: structuredClone(lookups) } };
    if (path.startsWith('/funnels/domain/')) return { ok: true, status: 200, json: { domains } };
    if (path.startsWith('/funnels/funnel/step/')) { Object.assign(funnel.steps[0], { split: body.split, controlTraffic: body.control_traffic }); return { ok: true, status: 200, json: { ok: true } }; }
    throw new Error(`unexpected ${method} ${path}`);
  } }) };
}
const start = (d, more = {}) => TOOLS.find((t) => t.name === 'edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', op: 'split-test', stepId: 'S1', action: 'start', controlTraffic: 50, confirm: true, ...more }, d);

test('a started test: stored, but nobody has seen it send visitors on; the answer names the address to ask and what a visitor of page two gets', async () => {
  const d = site(); const r = await start(d); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.visitorsSeenOnPageTwo, false);
  assert.match(r.data.note, /^Started, but nobody has seen it send visitors to page two\./); assert.match(r.data.note, /https:\/\/pages\.example\.com\/offer\b(?!-)/); assert.match(r.data.note, /without following redirects/); assert.match(r.data.note, /302 to \/offer-b/); assert.match(r.data.note, /0 of 92/); assert.match(r.data.note, /exact/i);
  assert.equal(d.calls.filter((c) => c.path.startsWith('/funnels/funnel/fetch/')).length, 2, 'no request more than before');
});

test('what the account already shows is said as a fact: no domain, or no address for page two', async () => {
  const none = await start(site({ domainId: null, rows: [] })); assert.equal(none.ok, true, JSON.stringify(none)); assert.match(none.data.note, /^Started, but it cannot send anybody to page two: the funnel has no domain/); assert.equal(none.data.visitorsSeenOnPageTwo, false);
  const lost = await start(site({ rows: [{ _id: 'L1', type: 'step', typeId: 'S1', path: PATH.control, domain: 'pages.example.com' }] })); assert.match(lost.data.note, /cannot send anybody to page two: page two \(PV\) has no public address/);
  const unlisted = await start(site({ domains: [], rows: [] })); assert.match(unlisted.data.note, /no public address/);
  const unknown = await start(site({ domains: [] }), { routeAdditional: false }); assert.match(unknown.data.note, /nobody has seen/); assert.match(unknown.data.note, /https:\/\/pages\.example\.com\/offer /); assert.doesNotMatch(unknown.data.note, /undefined|null/);
});

test('a step with more than one address: the check is on the domain of the funnel', async () => {
  const at = (domain, path, more) => ({ _id: path, type: 'step', typeId: 'S1', path, domain, ...more });
  const r = await start(site({ rows: [at('other.example.com', '/old'), at('pages.example.com', PATH.control), at('pages.example.com', PATH.variation, { type: 'page', typeId: 'PV' })] }), { routeAdditional: false });
  assert.match(r.data.note, /https:\/\/pages\.example\.com\/offer /); assert.doesNotMatch(r.data.note, /\/old/);
});

test('the number of requests fits the share of page one: at most 1 test in 100 that works shows no 302', async () => {
  for (const [controlTraffic, times] of [[10, 10], [50, 10], [70, 13], [90, 44], [95, 90], [99, 459]]) { const { data: { note } } = await start(site(), { controlTraffic }); assert.match(note, new RegExp(`ask for \\S+ \\(exact letters\\) ${times} times without`), `${controlTraffic}`); assert.ok((controlTraffic / 100) ** times <= 0.01); }
});

test('the address of page two is the one on the domain of the funnel', async () => {
  const row = (typeId, path, domain) => ({ _id: `${path}${domain}`, type: typeId === 'S1' ? 'step' : 'page', typeId, path, domain }); const own = [row('S1', '/offer', 'pages.example.com'), row('PV', '/offer-b', 'pages.example.com')];
  const r = await start(site({ rows: [row('PV', '/old-b', 'old.example.com'), ...own] }), { routeAdditional: false }); assert.match(r.data.note, /302 to \/offer-b\./); assert.doesNotMatch(r.data.note, /old-b/);
  const lost = await start(site({ rows: [row('PV', '/old-b', 'old.example.com'), own[0]] }), { routeAdditional: false }); assert.match(lost.data.note, /cannot send anybody to page two: page two \(PV\) has no public address on pages\.example\.com/);
});

test('the share of page one decides what the check can show', async () => {
  const all = await start(site(), { controlTraffic: 100 }); assert.match(all.data.note, /^Started with 100% for page one, so nobody is sent to page two\./);
  const other = await start(site(), { controlTraffic: 0 }); assert.match(other.data.note, /each answer/i);
});
