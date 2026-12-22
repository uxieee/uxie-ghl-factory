// The payments reads against the REAL gateway (stubbed fetch): a faked makeGw ignores the host and the credentials the gateway
// asserts on (see marketplace-tools-gateway.test.mjs for why this second layer exists).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeGateway } from '../core/gateway.mjs';
import { makeGatewayFactory } from '../core/tools.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const exp = Math.floor(Date.now() / 1000) + 3600;
const jwt = `eyJhbGciOiJIUzI1NiJ9.${b64({ authClassId: 'u-1', exp })}.sig`;
const tokenId = `eyJhbGciOiJIUzI1NiJ9.${b64({ iss: 'securetoken.google.com/highlevel-backend', role: 'admin', type: 'agency', exp })}.sig`;
const tokenFile = () => {
  const p = join(tempDir('pay-'), 'tok.txt');
  writeFileSync(p, `Bearer ${jwt}\ntoken-id: ${tokenId}\n`);
  return p;
};
const run = async (name, args, json, status = 200) => {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return { status, ok: status < 300, text: async () => JSON.stringify(json) }; };
  const state = { tokenFile: tokenFile() };
  const makeGw = makeGatewayFactory({ state, gatewayImpl: (o) => makeGateway({ ...o, fetchImpl, sleepImpl: async () => {} }) });
  const res = await TOOLS.find((t) => t.name === name).handler(args, { state, makeGw });
  return { res, calls };
};

test('get_payment_links reaches the backend host with the Bearer', async () => {
  const { res, calls } = await run('get_payment_links', { locationId: 'LOC' }, { paymentLinks: [], total: 0 });
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://backend.leadconnectorhq.com/payment-links/?altId=LOC&altType=location&limit=10&offset=0'), calls[0].url);
  assert.match(calls[0].init.headers.authorization, /^Bearer /);
});

test('get_gift_card_sales POSTs the read body to the backend host', async () => {
  const { res, calls } = await run('get_gift_card_sales', { locationId: 'LOC', startDate: '2026-01-01', endDate: '2026-01-02' }, { analytics: [], summary: {} }, 201);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.equal(calls[0].url, 'https://backend.leadconnectorhq.com/products/gift-cards/analytics/line-chart/sales');
  assert.equal(calls[0].init.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].init.body), { altId: 'LOC', altType: 'location', limit: 10, offset: 0, startDate: '2026-01-01', endDate: '2026-01-02' });
});

test('get_invoice_share_url reaches gen-url with type=invoice and no short flag', async () => {
  const { res, calls } = await run('get_invoice_share_url', { locationId: 'LOC', invoiceId: 'INV1' }, { _id: 'INV1', altId: 'LOC', url: 'https://pay.example.test/i/INV1' });
  assert.equal(res.ok, true, JSON.stringify(res));
  // the invoice is read first (bl-1551: it must be this sub-account's), then gen-url
  assert.equal(calls[0].url, 'https://backend.leadconnectorhq.com/invoices/INV1?altId=LOC&altType=location');
  assert.equal(calls[1].url, 'https://backend.leadconnectorhq.com/invoices/gen-url?id=INV1&type=invoice&altId=LOC&altType=location');
});
