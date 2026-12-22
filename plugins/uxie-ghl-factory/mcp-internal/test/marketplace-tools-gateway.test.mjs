// list_marketplace_apps against the REAL gateway (stubbed fetch). marketplace-tools.test.mjs
// fakes makeGw and therefore ignores the two inputs the gateway asserts on — rail and base —
// which is how a tool that threw on every live call stayed green for eleven releases (F5-11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { makeGateway } from '../core/gateway.mjs';
import { makeGatewayFactory } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `eyJhbGciOiJIUzI1NiJ9.${b64({ authClassId: 'u-1', exp })}.sig`;
const tokenId = `eyJhbGciOiJIUzI1NiJ9.${b64({ iss: 'securetoken.google.com/highlevel-backend', role: 'admin', type: 'agency', exp })}.sig`;
const tokenFile = () => {
  const p = join(tempDir('mkt-'), 'tok.txt');
  writeFileSync(p, `Bearer ${jwt}\ntoken-id: ${tokenId}\n`);
  return p;
};
const APP = {
  appId: 'APP1', name: 'Test App', companyName: 'Vendor', isInstalled: true,
  actions: [{ key: 'act_a', version: '1.0', templateId: 'T1', inputs: [] }],
  triggers: [{ key: 'trg_a', version: '1.3', templateId: 'T2', customVars: [] }],
};

test('list_marketplace_apps reaches the AI host with both credentials through the real gateway', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { status: 200, ok: true, text: async () => JSON.stringify([APP]) };
  };
  const state = { tokenFile: tokenFile() };
  const makeGw = makeGatewayFactory({
    state,
    gatewayImpl: (o) => makeGateway({ ...o, fetchImpl, sleepImpl: async () => {} }),
  });
  const tool = TOOLS.find((t) => t.name === 'list_marketplace_apps');
  const res = await tool.handler({ locationId: 'LOC', type: 'both', compact: true }, { state, makeGw });

  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(res.data.complete, true);
  assert.equal(calls.length, 2, 'one GET per leg');
  for (const c of calls) {
    assert.ok(
      c.url.startsWith('https://services.leadconnectorhq.com/marketplace/core/search/module?'),
      `wrong host: ${c.url}`,
    );
    assert.equal(c.init.headers['token-id'], tokenId);
    assert.match(c.init.headers.authorization, /^Bearer /);
  }
});

// ---- p2b-w2-mkt-gaps: the app-store reads go to the BACKEND host with the plain location rail (the default rail) ----
test('list_installed_apps reaches the backend host through the real gateway', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    return { status: 200, ok: true, text: async () => JSON.stringify({ integrations: [], count: 0 }) };
  };
  const state = { tokenFile: tokenFile() };
  const makeGw = makeGatewayFactory({
    state,
    gatewayImpl: (o) => makeGateway({ ...o, fetchImpl, sleepImpl: async () => {} }),
  });
  const tool = TOOLS.find((t) => t.name === 'list_installed_apps');
  assert.ok(tool, 'list_installed_apps must be registered');
  const res = await tool.handler({ locationId: 'LOC', companyId: 'CMP1' }, { state, makeGw });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://backend.leadconnectorhq.com/oauth/v2/integration?limit=50&skip=0&query=&companyId=CMP1&locationId=LOC'), `wrong url: ${calls[0].url}`);
  assert.match(calls[0].init.headers.authorization, /^Bearer /);
});

test('the agency id is read from the services host (the ai rail), then the app list from backend', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const body = url.includes('/locations/') ? { location: { companyId: 'CMP1' } } : { integrations: [], count: 0 };
    return { status: 200, ok: true, text: async () => JSON.stringify(body) };
  };
  const state = { tokenFile: tokenFile() };
  const makeGw = makeGatewayFactory({
    state,
    gatewayImpl: (o) => makeGateway({ ...o, fetchImpl, sleepImpl: async () => {} }),
  });
  const tool = TOOLS.find((t) => t.name === 'list_installed_apps');
  const res = await tool.handler({ locationId: 'LOC' }, { state, makeGw });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.startsWith('https://services.leadconnectorhq.com/locations/LOC'), `wrong host: ${calls[0].url}`);
  assert.equal(calls[0].init.headers['token-id'], tokenId);
  assert.ok(calls[1].url.startsWith('https://backend.leadconnectorhq.com/oauth/v2/integration?'), `wrong host: ${calls[1].url}`);
  assert.ok(calls[1].url.includes('companyId=CMP1'));
});
