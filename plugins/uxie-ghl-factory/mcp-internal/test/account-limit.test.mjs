// With only account A allowed, no call may name account B: under whatever name, in whatever letter case, in the query, the body,
// the path, or an argument of a typed tool. Each case runs twice, with B (refused) and with A in its place (passes).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { accountArguments, checkLocationBinding, refuseForeignTargets } from '../core/location-binding.mjs';
import { TOOLS } from './helpers/tools.mjs';
import { z } from 'zod';
import { CODES } from '../core/errors.mjs';

const A = 'LocPermitted00000001';   // 20 letters and digits, as real ones
const B = 'LocForeign0000000001';
const ID = 'Record00000000000001';
const ENDPOINTS = JSON.parse(readFileSync(new URL('../catalog/internal-endpoints.json', import.meta.url), 'utf8')).endpoints;
const tool = (name) => TOOLS.find((t) => t.name === name);
const check = (t, args, allowed = new Set([A])) => checkLocationBinding({ tool: typeof t === 'string' ? tool(t) : t, args, allowed, endpoints: ENDPOINTS });
const raw = (method, path, body) => check('raw_request', { locationId: A, method, path, confirm: true, ...(body === undefined ? {} : { body }) });

/** `at(id)` builds one call. It is refused for B, the answer names B, and the same call passes for A. */
function limited(name, at) {
  test(name, () => {
    const refused = at(B);
    assert.equal(refused?.code, CODES.LOCATION_FORBIDDEN, 'B is refused');
    assert.match(refused.detail, new RegExp(B));
    assert.equal(at(A), null, 'A passes');
  });
}

limited('query: altId with altType location', (id) => raw('GET', `/invoices/?altId=${id}&altType=location`));
limited('query: altId beside a permitted locationId', (id) => raw('GET', `/invoices/?altId=${id}&altType=location&locationId=${A}`));
limited('query: altId on a write', (id) => raw('DELETE', `/invoices/abc?altId=${id}&altType=location`));
limited('query: altId without a type', (id) => raw('GET', `/invoices/?altId=${id}`));
limited('query: alt_id and alt_type', (id) => raw('GET', `/vibe-ai/projects?alt_id=${id}&alt_type=location`));
limited('query: a type in another letter case', (id) => raw('GET', `/invoices/?altId=${id}&altType=LOCATION`));
limited('query: two types, one of them location', (id) => raw('GET', `/invoices/?altId=${id}&altType=company&altType=location`));
limited('query: two ids, the second one foreign', (id) => raw('GET', `/invoices/?altId=${A}&altId=${id}&altType=location`));
limited('query: LocationId, another letter case', (id) => raw('GET', `/x?LocationId=${id}`));
for (const name of ['externalLocationId', 'originalLocationId', 'additionalLocationIds', 'finalSubAccountId']) {   // each one holds "al" before the word
  limited(`query: ${name}`, (id) => raw('GET', `/x?${name}=${id}`));
  limited(`body: ${name}`, (id) => raw('POST', '/x', { locationId: A, [name]: name.endsWith('s') ? [id] : id }));
}
test('an allocation is no account', () => { assert.equal(raw('GET', `/x?allocationId=${B}`), null); });
limited('query: LOCATION_ID', (id) => raw('GET', `/x?LOCATION_ID=${id}`));
limited('query: a list of ids', (id) => raw('GET', `/x?locationIds=${A},${id}`));
limited('query: a list as JSON', (id) => raw('GET', `/x?locationIds=${encodeURIComponent(JSON.stringify([A, id]))}`));
limited('query: a list in brackets', (id) => raw('GET', `/x?locationIds[0]=${A}&locationIds[1]=${id}`));
limited('query: inside a filter', (id) => raw('GET', `/x?filter[locationId]=${id}`));
limited('query: subAccountId', (id) => raw('GET', `/x?subAccountId=${id}`));
limited('query: entityId with entityType LOCATION', (id) => raw('GET', `/phone-system/twilio-accounts?entityId=${id}&entityType=LOCATION`));

limited('body: altId with altType location', (id) => raw('POST', '/invoices/', { altId: id, altType: 'location' }));
limited('body: altId beside a permitted locationId in the query', (id) => raw('POST', `/invoices/?locationId=${A}`, { altId: id, altType: 'location' }));
limited('body: altId without a type', (id) => raw('POST', '/invoices/', { altId: id }));
limited('body: altId with a type that cannot be read', (id) => raw('POST', '/x', { altId: id, altType: { $ne: 'calendar' } }));
limited('body: altId below the top', (id) => raw('PUT', '/x', { invoice: { items: [{ alt_id: id, alt_type: 'location' }] } }));
limited('body: a body that is JSON text', (id) => raw('POST', '/invoices/', JSON.stringify({ altId: id, altType: 'location' })));
limited('body: LocationID, another letter case', (id) => raw('POST', '/x', { LocationID: id }));
limited('body: a list as one text', (id) => raw('POST', '/x', { selectedLocationIds: `${A}, ${id}` }));
limited('body: a list as JSON text', (id) => raw('POST', '/x', { targetLocationIds: JSON.stringify([A, id]) }));
limited('body: location_ids', (id) => raw('POST', '/x', { location_ids: [A, id] }));
limited('body: the target of a workflow copy', (id) => raw('POST', `/workflow/${A}/wf1/copy-workflow`, { userId: 'u', subLocationId: id, subLocationName: 'n' }));
limited('body: the targets of a snapshot push', (id) => raw('POST', '/snapshots/snapshot-push/v2/s1/set_assets_to_locations', { selectedLocationIds: [id] }));
limited('body: the accounts of a copy step', (id) => raw('PUT', `/workflow/${A}/${ID}`, { workflowData: { templates: [{ type: 'copy_contact_to_subaccount', attributes: { newLocations: [{ value: A, label: 'a' }, { value: id, label: 'b' }] } }] } }));
limited('body: a list of values under another name of an account', (id) => raw('POST', '/x', { locationIds: [{ value: id }] }));
limited('body: a list of records with an id', (id) => raw('POST', '/x', { subAccounts: [{ id, name: 'n' }] }));
limited('body: one value, no list', (id) => raw('POST', '/x', { targetLocationId: { value: id } }));
limited('body: an account inside a record of a list', (id) => raw('POST', '/x', { locations: [{ value: A, more: { locationId: id } }] }));
for (const name of ['share_location_id', 'shareLocationId', 'share-location-id', 'filter.locationId', 'filter.share_location_id', 'destinationLocationId']) {
  limited(`query: ${name}`, (id) => raw('GET', `/x?${name}=${id}`));
  limited(`body: ${name}`, (id) => raw('POST', '/x', { a: { [name]: id } }));
}
limited('query: a dotted altId', (id) => raw('GET', `/x?filter.altId=${id}&filter.altType=location`));
limited('body: a dotted altId', (id) => raw('POST', '/x', { 'filter.altId': id, 'filter.altType': 'location' }));
for (const type of ['xyz', 'user', 'category', 'sub-account']) {
  limited(`query: altId with altType ${type}`, (id) => raw('GET', `/invoices/?altId=${id}&altType=${type}`));
  limited(`body: altId with altType ${type}`, (id) => raw('POST', '/invoices/', { altId: id, altType: type }));
}
limited('query: a known type beside an unknown one', (id) => raw('GET', `/invoices/?altId=${id}&altType=calendar&altType=xyz`));
limited('body: subAccountIds', (id) => raw('POST', '/x', { subAccountIds: [id] }));
limited('body: entityId with entityType Location', (id) => raw('POST', '/x', { entityId: id, entityType: 'Location' }));

// The segment after location(s) or sub-account(s) is an account for every method, also on a route that no catalogue knows.
for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'PURGE']) {
  limited(`path: ${method} on the account itself`, (id) => raw(method, `/locations/${id}`));
  limited(`path: ${method} below the account`, (id) => raw(method, `/locations/${id}/tags/${ID}`));
}
for (const word of ['location', 'LOCATION', 'Locations', 'sub-account', 'sub-accounts', 'subaccounts', 'SubAccount', 'sub_accounts']) limited(`path: after ${word}`, (id) => raw('DELETE', `/no/route/${word}/${id}/x`));
limited('path: an id with encoded letters', (id) => raw('DELETE', `/locations/%${id.charCodeAt(0).toString(16)}${id.slice(1)}`));
for (const end of ['%2Ftags', ';a=1', '%3Fa=1', '%20']) limited(`path: an id with ${end} behind it`, (id) => raw('DELETE', `/no/route/locations/${id}${end}`));
limited('path: a method that the catalogue does not know there', (id) => raw('PATCH', `/affiliate-manager/${id}/affiliates/${ID}`));
limited('path: the same with encoded letters', (id) => raw('PATCH', `/affiliate-manager/%${id.charCodeAt(0).toString(16)}${id.slice(1)}/affiliates/${ID}`));
limited('path: an entity in the path', (id) => raw('GET', `/saas-billing-v2/billing-config/LOCATION/${id}/workflow_ai?optIn=true`));
limited('path: another letter case', (id) => raw('GET', `/Workflow/${id}/LIST`));

limited('check_snapshot_conflicts: a target', (id) => check('check_snapshot_conflicts', { locationId: A, snapshotId: 's', targetLocationIds: [id], assets: { tags: ['t'] } }));
limited('push_snapshot: one of two targets', (id) => check('push_snapshot', { locationId: A, snapshotId: 's', targetLocationIds: [A, id] }));
limited('copy_workflow_to_location: the target', (id) => check('copy_workflow_to_location', { locationId: A, workflowId: 'w', targetLocationId: id }));
limited('get_snapshot_loads: the target', (id) => check('get_snapshot_loads', { locationId: A, what: 'history', targetLocationId: id }));

test('what is no sub-account still passes: a calendar or an agency under altId, a form under entityId, a Google place, what a push leaves out', () => {
  for (const [method, path, body] of [
    ['GET', `/calendars/event-notifications?altId=${B}&altType=calendar`],
    ['GET', `/invoices/?altId=${B}&altType=company`],
    ['GET', `/invoices/?altId=${B}&altType=agency`],
    ['GET', `/invoices/?altId=${B}&altType=Product`],
    ['POST', '/x', { altId: B, altType: 'company' }],
    ['GET', `/snapshots/v2/${B}?companyId=${B}`],
    ['GET', `/x?entityId=${B}&entityType=forms`],
    ['GET', `/x?entityId=${B}`],
    ['POST', '/calendars/event-notifications', { altType: 'calendar', altId: B }],
    ['POST', '/workflows/trigger/logs/count', { locationId: A, entityId: [B] }],
    ['POST', '/x', { gmbLocationId: B, location: 'Zoom', locationType: 'zoom_conference', selectedLocationIds: [A], excludedLocationIds: [B], marketplaceLocationId: B }],
    ['GET', '/x?altId=&altType=location'],
    // No account id: 20 letters and digits are missing.
    ['GET', '/locations/search'], ['POST', '/locations/search'], ['DELETE', '/locations/custom-values'], ['GET', '/x/locations/us-central1/y'], ['GET', `/reviews/locations/${'1'.repeat(20)}`], ['GET', `/social-media-posting/oauth/${A}/google/locations/${ID}`], ['DELETE', '/locations'],
    ['POST', '/x', { meetingLocationId: 'default', serviceLocationId: 'a'.repeat(24), pickupLocationId: 12, useLocationId: true, previousLocationId: null, allocationId: B }],
    ['GET', '/x?meetingLocationId=custom_0'],
    // A method that the catalogue does not know there, with a word or another record in the place.
    ['PATCH', '/workflow/statistics/all'],
    // The own row of the method says that this is a list, and no account.
    ['DELETE', `/lists/dynamic/${ID}`],
    ['POST', '/x', { altId: '', altType: 'location' }],
    ['POST', '/x', { altId: null, altType: 'location' }],
  ]) assert.equal(raw(method, path, body), null, `${method} ${path} ${JSON.stringify(body ?? '')}`);
});

test('an account id in a form that cannot be read is refused under each name', () => {
  for (const body of [{ altId: { $ne: null }, altType: 'location' }, { subLocationId: { $ne: null } }, { LocationId: { $ne: null } }, { newLocations: [{ label: 'x' }] }]) {
    assert.match(raw('POST', '/x', body)?.detail ?? 'passed', /not a string or list of strings/, JSON.stringify(body));
  }
  // A list in a list can be read since 1.55: the other account in it is named.
  for (const deep of [[[B]], [[[B]]], [[A, B]], [{ value: [B] }]]) assert.match(raw('POST', '/x', { newLocations: deep })?.detail ?? 'passed', new RegExp(`targets ${B}`), JSON.stringify(deep));
});

test('an agency-wide write is refused in another letter case and with an encoded letter too', () => {
  for (const path of [`/Workflow/${A}/Workflow-Company-Setting`, `/workflow/${A}/workflow%2Dcompany-setting`]) {
    assert.equal(raw('PUT', path, {})?.code, CODES.LOCATION_DENYLISTED, path);
  }
});

test('an argument with a space around a permitted id, or an empty one, stays with the tool, which says what it needs', () => {
  for (const targetLocationId of [` ${A} `, '']) assert.equal(check('copy_workflow_to_location', { locationId: A, workflowId: 'w', targetLocationId }), null);
});

test('isGlobalSelectChecked: true means every account, so a raw snapshot push with it is refused with the way through', () => {
  const push = (value, more) => raw('POST', `/snapshots/snapshot-push/v2/${ID}/set_assets_to_locations`, { all: { selectedLocationIds: [], excludedLocationIds: [], isGlobalSelectChecked: false }, available: { selectedLocationIds: [A], isGlobalSelectChecked: value, ...more } });
  for (const value of [true, 'true', 1]) { const no = push(value); assert.equal(no?.code, CODES.LOCATION_FORBIDDEN, String(value)); assert.match(no.detail, /isGlobalSelectChecked.*every account/); assert.match(no.remediation, /false.*selectedLocationIds/); }
  for (const value of [false, 'false', 0, null, '']) assert.equal(push(value), null, String(value));
  assert.equal(raw('POST', '/snapshots/push?isGlobalSelectChecked=true', {})?.code, CODES.LOCATION_FORBIDDEN);
});

test('two permitted accounts: each passes at each place, alone and together', () => {
  const both = new Set([A, B]); const at = (method, path, body) => check('raw_request', { locationId: A, method, path, confirm: true, ...(body ? { body } : {}) }, both);
  for (const id of [A, B]) assert.equal(at('DELETE', `/locations/${id}`), null);
  assert.equal(at('POST', `/x?share_location_id=${B}`, { newLocations: [{ value: A }, { value: B }], altId: B, altType: 'xyz' }), null);
  assert.match(at('POST', '/x', { newLocations: [{ value: A }, { value: ID }] }).detail, new RegExp(ID));
});

const COPY = (id) => ({ id: 's1', type: 'copy_contact_to_subaccount', name: 'Copy', attributes: { type: 'copy_contact_to_subaccount', newLocations: [{ value: A, label: 'a' }, { value: id, label: 'b' }], withTags: true } });
limited('build_workflow: the accounts of a copy step in the spec', (id) => check('build_workflow', { locationId: A, spec: { name: 'X', graph: [{ branches: [{ steps: [COPY(id)] }] }] } }));
limited('edit_workflow: the accounts of a copy step in an op', (id) => check('edit_workflow', { locationId: A, workflowId: 'w', ops: [{ op: 'append', step: COPY(id) }] }));
limited('edit_workflow: the accounts in a patch', (id) => check('edit_workflow', { locationId: A, workflowId: 'w', ops: [{ op: 'modifyStep', stepId: 's1', attrPatch: { newLocations: [{ value: id, label: 'b' }] } }] }));
limited('repair_workflow: the accounts of a copy step in a template', (id) => check('repair_workflow', { locationId: A, workflowId: 'w', templates: [COPY(id)] }));
limited('repair_workflow: the same in a spec', (id) => check('repair_workflow', { locationId: A, workflowId: 'w', spec: { stored: {}, graph: [COPY(id)] } }));
limited('build_workflow: the accounts of a copy step as plain texts', (id) => check('build_workflow', { locationId: A, spec: { graph: [{ attributes: { newLocations: [A, id] } }] } }));
limited('a list of values under another name of an account in a spec', (id) => check('build_workflow', { locationId: A, spec: { graph: [{ attributes: { locationIds: [{ value: id }] } }] } }));

test('refuseForeignTargets: for what a tool reads from a file, the same answer; without a limit none', () => {
  const no = refuseForeignTargets([COPY(B)], new Set([A]));
  assert.equal(no.code, CODES.LOCATION_FORBIDDEN); assert.match(no.detail, new RegExp(`${B}.*newLocations`));
  for (const [value, allowed] of [[[COPY(A)], new Set([A])], [[COPY(B)], new Set([A, B])], [[COPY(B)], null], [[COPY(B)], undefined], [undefined, new Set([A])]]) assert.equal(refuseForeignTargets(value, allowed), null);
  assert.equal(refuseForeignTargets([{ attributes: { newLocations: ['x', {}, null, { value: 5 }], locations: [{ id: 'Zoom' }] } }], new Set([A])), null, 'no account id');
});

test('a read with a foreign copy step in it, and a stored id of the old account, still pass', () => {
  assert.equal(check('validate_workflow', { locationId: A, templates: [COPY(B)] }), null);
  assert.equal(check('build_workflow', { locationId: A, spec: { graph: [{ attributes: { locationId: B, headers: [{ value: B }] } }] } }), null);
});

test('a long list of permitted accounts is counted once', () => {
  assert.equal(raw('POST', '/x', { selectedLocationIds: Array(9000).fill(A) }), null);
});

test('without a limit nothing changes: reads pass, writes ask for one', () => {
  assert.equal(check('raw_request', { locationId: A, method: 'GET', path: `/locations/${B}` }, null), null);
  assert.equal(check('raw_request', { locationId: A, method: 'DELETE', path: `/locations/${B}` }, null).code, CODES.LOCATION_UNBOUND);
  assert.equal(check('raw_request', { locationId: A, method: 'GET', path: `/invoices/?altId=${B}&altType=location` }, null), null);
  assert.equal(check('check_snapshot_conflicts', { locationId: A, snapshotId: 's', targetLocationIds: [B] }, null), null);
  assert.equal(check('push_snapshot', { locationId: A, targetLocationIds: [B] }, null).code, CODES.LOCATION_UNBOUND);
});

test('an argument that names an account falls under the limit in a new tool too, at any depth', () => {
  const made = { name: 'new_tool', capabilities: [{ method: 'GET', path: '/x' }], inputSchema: z.object({
    locationId: z.string(), sourceLocationId: z.string().optional(),
    plan: z.object({ steps: z.array(z.object({ subAccountIds: z.array(z.string()).default([]), note: z.string().optional() })) }).optional(),
    perName: z.record(z.string(), z.object({ locationId: z.string() })).optional(),
    spec: z.record(z.string(), z.unknown()).optional() }) };
  assert.deepEqual(accountArguments(made).map((p) => p.join('.')), ['locationId', 'sourceLocationId', 'plan.steps.subAccountIds', 'perName.*.locationId']);
  const at = (more) => check(made, { locationId: A, ...more });
  assert.match(at({ sourceLocationId: B }).detail, new RegExp(`${B}.*sourceLocationId`));
  assert.match(at({ plan: { steps: [{ subAccountIds: [A] }, { subAccountIds: [A, B] }] } }).detail, new RegExp(B));
  assert.match(at({ perName: { x: { locationId: A }, y: { locationId: B } } }).detail, new RegExp(B));
  assert.equal(at({ perName: { x: { locationId: A } } }), null);
  assert.equal(at({ sourceLocationId: A, plan: { steps: [{ subAccountIds: [A] }, {}] } }), null);
  assert.equal(at({ sourceLocationId: undefined, plan: undefined }), null);
  // A tool that names an account under another name only is guarded as well.
  const other = { name: 'other_tool', capabilities: [{ method: 'GET', path: '/x' }], inputSchema: z.object({ targetLocationId: z.string() }) };
  assert.match(check(other, { targetLocationId: B }).detail, new RegExp(B));
  assert.equal(check(other, { targetLocationId: A }), null);
  // The content of a spec is not an argument: a workflow exported from B can hold B's id, and is built in A.
  assert.equal(at({ spec: { stored: { locationId: B } } }), null);
});

// A name in this list is not checked against the allowed accounts, and here is why. A new argument with such a name fails this
// test until somebody decides what it is.
const NO_SUB_ACCOUNT = { companyId: 'an agency; the allowed set holds sub-accounts and says nothing about it (the app-store tools compare it with the agency of locationId)', 'patch.locationType': 'the kind of place of an event' };
test('INVARIANT: every argument whose name can stand for an account is checked, or stands in the list above', () => {
  const names = new Set();
  const inner = (s) => { const d = s?._def ?? {}; return [d.innerType, d.schema, d.in, d.element, d.valueType, typeof d.type === 'object' ? d.type : null, ...(Array.isArray(d.options) ? d.options : []), ...(d.items ?? [])].filter(Boolean); };
  const walk = (s, path, checked, seen = new Set()) => {
    if (!s || seen.has(s)) return; seen.add(s);
    for (const [k, v] of Object.entries(s.shape ?? {})) {
      const at = [...path, k].join('.');
      if (/location|account|compan|agency|tenant|alt_?(id|type)/i.test(k) && !checked.has(at)) names.add(at);
      walk(v, [...path, k], checked, seen);
    }
    for (const x of inner(s)) walk(x, path, checked, seen);
  };
  for (const t of TOOLS) walk(t.inputSchema, [], new Set(accountArguments(t).map((p) => p.join('.'))));
  assert.deepEqual([...names].sort(), Object.keys(NO_SUB_ACCOUNT).sort());
});
