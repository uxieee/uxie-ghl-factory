// The requests that ran live and stood in no source of the app (tree "live-runs"): each one says in plain words what it does, and only the ones on this list count as reads.
// A POST that counts as a read still asks for confirm like every POST of raw_request. What falls away is the question whose object it is, so a new one is a decision, not a pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCataloguedRead } from '../core/tools.mjs';
import { sendClassFor } from '../core/send-class.mjs';
const rows = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints.filter((r) => r.tree === 'live-runs');
const READS = ['POST /agent-deployment/routing-config/assignments/detail', 'POST /agent-deployment/routing-config/assignments/summary', /* who answers in a chat widget: asked before and after each change in run p301, and the routing table did not move by the question */ 'POST /calendars/bookings/pricing/calculate', /* what a rental would cost: asked in run p331, and after it the free pieces of the same days were still all there */ 'POST /calendars/events/get-appointments', 'POST /conversations/messages/spam/v2', 'POST /domains/reselling/domain/suggestions', 'POST /email/location/{locationId}/spam-analyzer/analyses', 'POST /events-management/settings/{eventId}/validate-slug', 'POST /reporting/custom-metrics/preview', 'POST /reporting/dashboards/automations/appointments', 'POST /reporting/dashboards/crm/opportunities',
  'POST /reporting/opportunities/sales-velocity', 'POST /restaurants/reservations/search'];
test('each has a sentence, counts as proven, and names no file of ours', () => {
  assert.ok(rows.length >= 362, String(rows.length)); for (const r of rows) { assert.match(r.summary ?? '', /^[A-Z].{9,140}[.?]$/, `${r.method} ${r.path}: ${r.summary}`); assert.equal(r.reach, 'proven', r.path); } assert.doesNotMatch(JSON.stringify(rows), /sniffs\/|corpus\/|TESTPN/);
});
test('only these thirteen count as reads although they are no GET; a delete that goes out as a POST is destructive', () => {
  assert.deepEqual(rows.filter((r) => r.method !== 'GET' && r.kind === 'read').map((r) => `${r.method} ${r.path}`).sort(), READS);
  for (const [m, p] of [['PATCH', '/invoices/estimate/6b2ec1ff6cdc6e2f92050001/status'], ['PUT', '/reputation/widgets/configs/preview'], ['POST', '/bulk-actions/duplicates'], ['POST', '/reputation/ai-agents/preview'], ['POST', '/contacts/merge'], ['POST', '/agent-deployment/routing-config/assignments/assign'], ['POST', '/agent-deployment/routing-config/assignments/unassign']]) assert.equal(isCataloguedRead(m, p), false, `${m} ${p}`);
  assert.deepEqual(rows.filter((r) => r.method === 'POST' && r.kind === 'destructive').map((r) => r.path).sort(), ['/contacts/merge', '/locations/{locationId}/customValues/delete', '/objects/{objectId}/records/delete', '/qr-code/bulk-delete', '/restaurants/floor/{floorPlanId}/delete', '/restaurants/floor/{floorPlanId}/variant-rules/{ruleId}/delete', '/restaurants/floor/{floorPlanId}/variants/{variantId}/delete']);
});
test('a row whose sentence says that something is sent to people has a send class; a look at a preview has none', () => {
  const sends = rows.filter((r) => r.method !== 'GET' && /\b(send|sends|emails? of a custom report|goes to real contacts|issue gift cards)\b/i.test(r.summary) && !/client portal access role|lead that came/.test(r.summary)); assert.ok(sends.length >= 6, sends.map((r) => r.path).join(' '));
  for (const r of sends) assert.ok(sendClassFor(r.method, r.path.replace(/\{\w+\}/g, 'x1'), {}), `${r.method} ${r.path}: ${r.summary}`);
});
