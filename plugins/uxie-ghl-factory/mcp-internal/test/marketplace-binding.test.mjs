// bl-1471: on a bound registration the app-store reads show no sub-account outside the binding, and take no foreign
// agency id. Offline: the gateway is faked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const T = (name) => TOOLS.find((t) => t.name === name);
const IN = 'LOCIN';
const OUT = 'LOCOUT';
const ENTRIES = [IN, OUT, { locationId: IN }, { locationId: OUT }, { id: OUT }, { _id: OUT }, { name: 'no id' }, null];

const deps = (calls, { allowed = new Set([IN]), locationStatus = 200 } = {}) => ({
  state: allowed ? { allowedLocations: allowed } : {},
  makeGw: () => ({
    call: async (method, path) => {
      calls.push(path);
      const ok = (json) => ({ ok: true, status: 200, json });
      if (path.startsWith('/locations/')) {
        return locationStatus === 200 ? ok({ location: { companyId: 'AGENCY' } }) : { ok: false, status: locationStatus, json: {} };
      }
      if (path.includes('/filters/')) return ok({ modes: [], apps: [], locations: [{ locationId: IN, locationName: 'in' }, { locationId: OUT, locationName: 'out' }] });
      if (path.includes('/summary')) return ok({ activeInstallations: 2 });
      if (path.includes('/apps?')) return ok({ integrations: [], count: 0, clientWhiteList: ENTRIES });
      if (path.startsWith('/marketplace/whitelabel/')) return ok({ config: { allowMarketplace: true, clientBlackList: ENTRIES } });
      return ok({ integrations: [], count: 0 });
    },
  }),
});
const agency = (d, extra = {}) => T('get_agency_marketplace').handler({ locationId: IN, apps: true, earnings: true, ...extra }, d);

test('bound: the three sub-account lists keep only bound ids, and the hidden rows are counted', async () => {
  const res = await agency(deps([]));
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(!JSON.stringify(res).includes(OUT));
  assert.deepEqual(res.data.settings.clientBlackList, [IN, { locationId: IN }]);
  assert.deepEqual(res.data.apps.clientWhiteList, [IN, { locationId: IN }]);
  assert.deepEqual(res.data.earnings.filters.locations, [{ locationId: IN, locationName: 'in' }]);
  assert.deepEqual(res.data.hiddenOutsideBinding, { clientBlackList: 6, clientWhiteList: 6, earningsLocations: 1 });
});

test('bound: a list that is not an array is withheld, not passed through', async () => {
  const d = deps([]);
  const inner = d.makeGw();
  d.makeGw = () => ({ call: async (m, p) => (p === '/marketplace/whitelabel/AGENCY' ? { ok: true, status: 200, json: { config: { clientBlackList: { [OUT]: true } } } } : inner.call(m, p)) });
  const res = await agency(d);
  assert.ok(!JSON.stringify(res).includes(OUT));
  assert.equal(res.data.settings.clientBlackList, null);
  assert.equal(res.data.hiddenOutsideBinding.clientBlackList, 1);
});

test('unbound: unchanged, and a passed companyId costs no location read', async () => {
  const calls = [];
  const res = await agency(deps(calls, { allowed: null }), { companyId: 'OTHER' });
  assert.deepEqual(res.data.settings.clientBlackList, ENTRIES);
  assert.deepEqual(res.data.apps.clientWhiteList, ENTRIES);
  assert.equal(res.data.earnings.filters.locations.length, 2);
  assert.equal(res.data.hiddenOutsideBinding, undefined);
  assert.ok(!calls.some((p) => p.startsWith('/locations/')));
});

for (const name of ['get_agency_marketplace', 'search_marketplace_apps', 'list_installed_apps']) {
  test(`${name}: bound, a foreign companyId is refused and no marketplace call is sent`, async () => {
    const calls = [];
    const res = await T(name).handler({ locationId: IN, companyId: 'OTHER' }, deps(calls));
    assert.equal(res.ok, false);
    assert.equal(res.code, 'LOCATION_FORBIDDEN', JSON.stringify(res));
    assert.deepEqual(calls, [`/locations/${IN}`]);
  });
  test(`${name}: bound, the agency's own companyId passes`, async () => {
    const res = await T(name).handler({ locationId: IN, companyId: 'AGENCY' }, deps([]));
    assert.equal(res.ok, true, JSON.stringify(res));
  });
  test(`${name}: bound, an unreadable agency id refuses even with companyId passed`, async () => {
    const calls = [];
    const res = await T(name).handler({ locationId: IN, companyId: 'AGENCY' }, deps(calls, { locationStatus: 500 }));
    assert.equal(res.ok, false);
    assert.deepEqual(calls, [`/locations/${IN}`]);
  });
}

test('the descriptions say what a bound registration does', () => {
  for (const name of ['get_agency_marketplace', 'search_marketplace_apps', 'list_installed_apps']) {
    assert.match(T(name).description, /bound registration.*companyId/i, name);
  }
  assert.match(T('get_agency_marketplace').description, /hiddenOutsideBinding/);
});
