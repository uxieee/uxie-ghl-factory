// The requests that ran live and stood in no source of the app (tree "live-runs"): each one says in plain words what it does, and only the ones on this list count as reads.
// A POST that counts as a read goes out without a yes, so a new one is a decision, not a pattern.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCataloguedRead } from '../core/tools.mjs';
const rows = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints.filter((r) => r.tree === 'live-runs');
const READS = ['POST /calendars/events/get-appointments', 'POST /domains/reselling/domain/suggestions', 'POST /events-management/settings/{eventId}/validate-slug', 'POST /reporting/custom-metrics/preview', 'POST /reporting/dashboards/automations/appointments', 'POST /reporting/dashboards/crm/opportunities',
  'POST /reporting/opportunities/sales-velocity', 'POST /restaurants/reservations/search'];
test('each has a sentence, counts as proven, and names no file of ours', () => {
  assert.ok(rows.length >= 327, String(rows.length)); for (const r of rows) { assert.match(r.summary ?? '', /^[A-Z].{9,140}[.?]$/, `${r.method} ${r.path}: ${r.summary}`); assert.equal(r.reach, 'proven', r.path); } assert.doesNotMatch(JSON.stringify(rows), /sniffs\/|corpus\/|TESTPN/);
});
test('only these eight count as reads although they are no GET; a delete that goes out as a POST is destructive', () => {
  assert.deepEqual(rows.filter((r) => r.method !== 'GET' && r.kind === 'read').map((r) => `${r.method} ${r.path}`).sort(), READS);
  for (const [m, p] of [['PATCH', '/invoices/estimate/6b2ec1ff6cdc6e2f92050001/status'], ['PUT', '/reputation/widgets/configs/preview'], ['POST', '/bulk-actions/duplicates'], ['POST', '/reputation/ai-agents/preview'], ['POST', '/contacts/merge']]) assert.equal(isCataloguedRead(m, p), false, `${m} ${p}`);
  assert.deepEqual(rows.filter((r) => r.method === 'POST' && r.kind === 'destructive').map((r) => r.path).sort(), ['/contacts/merge', '/locations/{locationId}/customValues/delete', '/objects/{objectId}/records/delete', '/restaurants/floor/{floorPlanId}/delete']);
});
