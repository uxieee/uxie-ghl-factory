// Only a list that can be read proves that something is not there any more. A read that answers 400, 404 or 200 without a list
// says nothing: a delete is then "unclear", never "deleted".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { honestWriteTool, changed } from '../core/honest-writes.mjs';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
setPublishMinAgeForTests(0);

const LOC = 'L'.repeat(20);
const ID = (letter) => letter.repeat(20);
const A = ID('a'); const B = ID('b');
const quick = { rereadOptions: { tries: 3, delays: [0, 0, 0], sleep: async () => {} }, sleep: async () => {} };
const byName = new Map(TOOLS.map((t) => [t.name, t]));

/** tool, args (the delete of A); write: the delete; list: the list that shows A; body(rows): its answer; row: A and B as they are stored; reads: the other reads. */
const DELETES = [
  { tool: 'delete_custom_color', args: { colorId: A, expectedName: 'TEST-A' }, list: /custom-colors\/L+$/, body: (rows) => ({ customColors: rows }) },
  { tool: 'delete_email_template', args: { templateId: A, expectedName: 'TEST-A' }, list: /\/emails\/builder\?/, body: (rows) => ({ builders: rows, total: rows.length }), reads: (path) => (path === '/workflows/es/search' ? { workflows: [], count: 0 } : {}) },
  { tool: 'delete_custom_font', args: { fontId: A, expectedName: 'TEST-A' }, list: /custom-fonts\/L+$/, body: (rows) => ({ customFonts: rows }) },
  { tool: 'delete_shipping_profile', args: { profileId: A, expectedName: 'TEST-A' }, list: /shipping-profile\?/, body: (rows) => ({ data: rows, total: rows.length }) },
  { tool: 'delete_pickup_location', args: { pickupId: A, expectedName: 'TEST-A' }, list: /pickup-store\?/, body: (rows) => ({ data: rows, total: rows.length }) },
  { tool: 'delete_blog_taxonomy', args: { kind: 'category', id: A, expectedName: 'TEST-A' }, list: /blogs\/categories/, body: (rows) => ({ categories: rows, count: rows.length }) },
  { tool: 'manage_tag', args: { action: 'delete', id: A, expectedName: 'test-a' }, list: /\/tags$/, body: (rows) => ({ tags: rows.map((r) => ({ ...r, name: r.name.toLowerCase() })) }) },
  { tool: 'manage_custom_field', args: { action: 'delete', id: A, expectedName: 'TEST-A' }, list: /\/customFields$/, body: (rows) => ({ customFields: rows }) },
  { tool: 'manage_custom_value', args: { action: 'delete', id: A, expectedName: 'TEST-A' }, list: /\/customValues$/, body: (rows) => ({ customValues: rows }) },
  { tool: 'manage_snippets', args: { action: 'delete', id: A, expectedName: 'TEST-A' }, list: /\/snippets\//, body: (rows) => rows },
  { tool: 'manage_inbox_items', args: { action: 'delete_view', id: A, expectedName: 'TEST-A' }, list: /custom-views/, body: (rows) => rows },
  { tool: 'manage_inbox_items', args: { action: 'delete_draft', id: A, contactId: ID('c') }, list: /drafts\/L+\/contacts/, body: (rows) => rows },
  { tool: 'edit_redirects', args: { op: 'delete', redirectId: A, path: '/test-a' }, list: /redirect\/list/, body: (rows) => ({ data: rows, count: rows.length }) },
  { tool: 'manage_snapshot', args: { action: 'delete', snapshotId: A, expectedName: 'TEST-A' }, list: /^\/snapshots\/v2\//, body: (rows) => ({ snapshots: rows, totalCount: rows.length }), reads: () => ({ location: { companyId: ID('g') } }) },
  { tool: 'delete_blog_post', args: { postId: A, expectedName: 'TEST-A' }, list: /blogs\/posts\/all/, body: (rows) => ({ blogs: rows, count: rows.length }),
    reads: (path, rows) => (/blog\/list/.test(path) ? { data: [{ _id: ID('s'), name: 'Site' }], count: 1 } : { blogPost: rows.find((r) => path.includes(r._id)) }) },
];
const name = (c) => `${c.tool}${c.args.action ? ` ${c.args.action}` : ''}`;

test('every tool that deletes something has a case here', () => {
  const elsewhere = ['edit_funnel',            // funnel-writes.test.mjs
    'import_csv',                              // import-tools.test.mjs: it takes away only its own file that HighLevel refused
    'edit_workflow', 'restore_workflow_version', // the triggers of a workflow: read as one list with the workflow
    'upload_file_to_place',                    // place-menu.test.mjs: it takes away only the import that it began itself
    'set_course_access'];                      // stop-tools.test.mjs: the member's own access is read
  const deletes = TOOLS.filter((t) => (t.capabilities ?? []).some((c) => c.method === 'DELETE')).map((t) => t.name);
  assert.ok(deletes.length > 14);
  assert.deepEqual(deletes.filter((n) => !elsewhere.includes(n) && !DELETES.some((c) => c.tool === n)), []);
});

/** answer: how HighLevel answers the delete. after: 'gone', 'kept', or how the list answers after it: 404, 400, or 'blank' (200 without a list). */
async function remove(c, { answer = 200, after }) {
  const row = (id, n) => ({ _id: id, id, name: n, label: n, title: n, isFolder: false, locationId: LOC, blogId: ID('s'), domain: 'www.example.com', path: n === 'TEST-A' ? '/test-a' : '/test-b', target: 'https://example.com', body: 'x' });
  let rows = [row(A, 'TEST-A'), row(B, 'TEST-B')];
  let deletes = 0;
  const call = async (method, path) => {
    if (method === 'DELETE') { deletes += 1; if (after === 'gone') rows = rows.filter((r) => r._id !== A); return { ok: answer < 300, status: answer, json: {} }; }
    if (deletes && typeof after === 'number') return { ok: false, status: after, json: { message: 'no' } };
    if (deletes && after === 'blank') return { ok: true, status: 200, json: { traceId: 't' } };
    if (c.list.test(path)) return { ok: true, status: 200, json: structuredClone(c.body(rows)) };
    const json = c.reads?.(path, rows) ?? {};
    return 'blogPost' in json && !json.blogPost ? { ok: false, status: 404, json: {} } : { ok: true, status: 200, json };
  };
  const gw = { call, loc: LOC, uid: ID('u'), companyId: ID('g'), readBackUntil: async (fn) => { const hit = await fn(1); return { hit, attempts: 1, last: hit }; } };
  const r = await byName.get(c.tool).handler({ locationId: LOC, ...c.args, confirm: true }, { ...quick, state: { allowedLocations: new Set([LOC]) }, makeGw: () => gw });
  return { r, deletes };
}

for (const c of DELETES) {
  test(`${name(c)}: gone from the list → ok; still in it → not ok`, async () => {
    for (const answer of [200, 503]) {
      const yes = await remove(c, { answer, after: 'gone' });
      assert.equal(yes.r.ok, true, `${answer}: ${JSON.stringify(yes.r).slice(0, 500)}`);
      const no = await remove(c, { answer, after: 'kept' });
      assert.equal(no.r.ok, false, `${answer}: ${JSON.stringify(no.r).slice(0, 500)}`); assert.equal(no.deletes, 1);
    }
  });
  test(`${name(c)}: the list cannot be read after the delete (404, 400, 200 without a list) → unclear, never "deleted"`, async () => {
    for (const answer of [200, 503]) for (const after of [404, 400, 'blank']) {
      const { r, deletes } = await remove(c, { answer, after });
      assert.equal(r.code, 'VERIFY_UNCLEAR', `${answer} ${after}: ${JSON.stringify(r).slice(0, 500)}`);
      assert.match(r.remediation, /Do not send the write again before it/); assert.equal(deletes, 1);
    }
  });
}

test('a delete that is read by its own id: 404 and 410 do prove it', async () => {
  for (const status of [404, 410, 400]) {
    let gone = false;
    const tool = honestWriteTool({ name: 't', handler: async (_, deps) => { const gw = deps.makeGw(); await gw.call('GET', '/things/A1'); const w = await gw.call('DELETE', '/things/A1'); return w.ok ? { ok: true, data: { gone: true } } : { ok: false, code: 'HTTP_503' }; } },
      { t: { next: () => ({ tool: 'x', args: {} }), writes: [changed({ on: 'DELETE /things/{id}', again: '/things/{id}' })] } });
    const r = await tool.handler({}, { ...quick, makeGw: () => ({ call: async (m) => { if (m === 'DELETE') { gone = true; return { ok: false, status: 503, json: {} }; } return gone ? { ok: false, status, json: {} } : { ok: true, status: 200, json: { id: 'A1' } }; } }) });
    assert.equal(r.ok === true, status !== 400, String(status));
  }
});
