// A read that failed, or that shows the old state, is never a proof. The dangerous direction is a tool that stops
// something: the user believes that it is stopped, and it goes on sending messages. Here every write is ACCEPTED (200):
//   unreadable  every read after the write fails
//   old         every read after the write shows the state from before
// test 1 keeps the list complete: every tool with a `watched` rule (core/write-rules.mjs) must have a case.
import test from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';

const LOC = 'L'.repeat(20);
const id = (letter) => letter.repeat(20);
const byName = new Map(TOOLS.map((t) => [t.name, t]));
const flow = (n, status = 'published') => ({ _id: id(n), id: id(n), name: `Flow ${n}`, status, version: 3, parentId: null, workflowData: { templates: [] }, triggers: [] });
const post = { _id: id('i'), title: 'Post', status: 'PUBLISHED', archived: false, locationId: LOC, blogId: id('b'), publishedAt: '2026-01-01T00:00:00.000Z', urlSlug: 'post' };
const deployment = { id: id('r'), locationId: LOC, channel: 'WebChat', providerId: 'WebChat', agentId: id('a'), agentProductType: 'conversation_ai', enabled: true, allIdentifiers: true, specificIdentifiers: [],
  includeTags: [], includeTagsOperator: 'AND', excludeTags: [], excludeTagsOperator: 'AND' };
const outbound = { id: id('g'), locationId: LOC, agentId: id('a'), channel: 'SMS', enabled: true, sendingNumber: 'TEST-NUMBER' };
const lookup = { _id: 'K1', type: 'page', typeId: 'P1', path: '/p', domain: 'www.example.com', publishStatus: 'published', funnelId: 'F1' };
const page = (path, n, size) => (Number(/(?:pageNumber|page)=(\d+)/.exec(path)?.[1] ?? 1) === 1 ? n : []) ?? size;

/** args, and the answer to each GET: the state from before the write. post: the answer to a POST that only reads. */
const CASES = {
  unpublish_workflows: { args: { workflowIds: [id('a'), id('b')] }, get: (p) => flow(p.includes(id('a')) ? 'a' : 'b') },
  move_workflows: { args: { workflowIds: [id('a')], parentId: id('d') }, get: (p) => (/\/list\?/.test(p) ? { rows: [{ _id: id('d'), name: 'Folder', type: 'directory' }] } : flow('a', 'draft')) },
  copy_workflow_to_location: { args: { workflowId: id('a'), targetLocationId: LOC }, get: (p) => (/statusList/.test(p) ? { logs: [] } : /\/list\?/.test(p) ? { rows: [flow('a')] } : /^\/locations\//.test(p) ? { location: { id: LOC, name: 'Test' } } : flow('a')) },
  set_course_access: { args: { contactId: id('c'), offerId: id('o'), action: 'revoke' }, get: (p) => (/user-progress/.test(p) ? page(p, [{ contactId: id('c') }]) : { id: id('o'), locationId: LOC, products: [{ id: id('p') }] }) },
  create_form: { args: { name: 'TEST-X', fields: [{ type: 'email', tag: 'email' }] }, get: (p) => (/^\/forms\/\?/.test(p) ? { forms: [] } : { form: { _id: id('f'), name: 'TEST-X', formData: {} } }), write: () => ({ form: { _id: id('f') } }) },
  manage_snapshot: { args: { snapshotId: 's1', expectedName: 'One', action: 'set_asset_status', assetStatus: { tags: { t1: false } } },
    get: (p) => (/^\/locations\//.test(p) ? { location: { companyId: 'C1' } } : /assets-status/.test(p) ? { success: true, data: { tags: { t1: true } } } : /get_assets/.test(p) ? { tags: [{ id: 't1', name: 'One' }] } : { snapshots: [{ id: 's1', name: 'One', type: 'own', originId: LOC, locationId: LOC }], totalCount: 1 }) },
  edit_pipeline: { args: { pipelineId: id('p'), expectedName: 'Sales', removeStages: [{ id: id('s'), moveCardsTo: id('t') }] }, read: /opportunities\/search/,
    get: (p) => (/pipelines/.test(p) ? { pipelines: [{ id: id('p'), name: 'Sales', stages: [{ id: id('s'), name: 'Old', position: 0, stageWinProbability: 10 }, { id: id('t'), name: 'New', position: 1, stageWinProbability: 90 }] }] } : { opportunity: { id: id('k'), pipelineStageId: id('s') } }),
    search: { opportunities: [{ id: id('k'), name: 'Card', pipelineId: id('p'), pipelineStageId: id('s') }], total: 1 } },
  manage_inbox_items: { args: { action: 'bulk_star', conversationIds: [id('v')], starred: true }, get: () => ({ id: id('v'), locationId: LOC, starred: false }) },
  // The other tools that stop something.
  set_agent_deployment: { args: { agentId: id('a'), channel: 'WebChat', enabled: false }, get: () => [deployment] },
  set_convai_outbound: { args: { agentId: id('a'), activate: false }, get: (p) => (/outbound-configs/.test(p) ? { configs: [outbound] } : /outbound-triggers/.test(p) ? { triggers: [] } : { id: id('a'), locationId: LOC, name: 'Bot', mode: 'auto-pilot' }) },
  set_contact_ai_status: { args: { contactId: id('c'), status: 'inactive' }, get: () => ({ id: id('x'), status: 'active' }) },
  manage_thread_ai: { args: { conversationId: id('v'), action: 'pause' }, get: (p) => (/employeeConfigs/.test(p) ? { _id: id('x'), status: 'active' } : { id: id('v'), locationId: LOC, contactId: id('c') }) },
  unpublish_studio_site: { args: { projectId: id('p') }, get: () => ({ id: id('p'), alt_id: LOC, published_at: '2026-01-01T00:00:00.000Z' }) },
  publish_blog_post: { args: { postId: id('i'), expectedName: 'Post', action: 'unpublish' }, get: (p) => (/blog\/list/.test(p) ? { data: [{ _id: id('b'), name: 'Site' }], count: 1 } : { blogPost: post }) },
  archive_blog_post: { args: { postId: id('i'), expectedName: 'Post' }, get: (p) => (/blog\/list/.test(p) ? { data: [{ _id: id('b'), name: 'Site' }], count: 1 } : { blogPost: post }) },
  edit_funnel: { args: { funnelId: 'F1', op: 'unpublish-page', pageId: 'P1' }, get: (p) => (/lookup\/list/.test(p) ? { data: [lookup] } : /^\/users\//.test(p) ? { firstName: 'Test' }
    : { data: { _id: 'F1', name: 'F', locationId: LOC, domainId: 'D1', steps: [{ id: 'S1', name: 'Step', url: '/p', type: 'optin_funnel_page', pages: ['P1'] }] } }) },
  // The tools that delete: an unread list looks like an empty one, and "it is gone" would follow.
  delete_custom_color: { args: { colorId: id('x'), expectedName: 'One' }, get: () => ({ customColors: [{ _id: id('x'), name: 'One', value: '#112233' }] }) },
  delete_custom_font: { args: { fontId: id('x'), expectedName: 'One' }, get: () => ({ customFonts: [{ _id: id('x'), name: 'One' }] }) },
  delete_shipping_profile: { args: { profileId: id('x'), expectedName: 'One' }, get: () => ({ data: [{ _id: id('x'), name: 'One' }], total: 1 }) },
  delete_pickup_location: { args: { pickupId: id('x'), expectedName: 'One' }, get: () => ({ data: [{ _id: id('x'), name: 'One' }], total: 1 }) },
  delete_blog_taxonomy: { args: { kind: 'category', id: id('x'), expectedName: 'One' }, get: () => ({ categories: [{ _id: id('x'), label: 'One', locationId: LOC }], count: 1 }) },
  delete_blog_post: { args: { postId: id('i'), expectedName: 'Post' }, get: (p) => (/blog\/list/.test(p) ? { data: [{ _id: id('b'), name: 'Site' }], count: 1 } : /posts\/all/.test(p) ? { blogs: [post], count: 1 } : { blogPost: post }) },
  manage_tag: { args: { action: 'delete', id: id('x'), expectedName: 'one' }, get: () => ({ tags: [{ id: id('x'), name: 'one' }] }) },
  manage_custom_field: { args: { action: 'delete', id: id('x'), expectedName: 'One' }, get: () => ({ customFields: [{ id: id('x'), name: 'One' }] }) },
  manage_custom_value: { args: { action: 'delete', id: id('x'), expectedName: 'One' }, get: () => ({ customValues: [{ id: id('x'), name: 'One' }] }) },
  manage_snippets: { args: { action: 'delete', id: id('x'), expectedName: 'One' }, get: () => [{ _id: id('x'), name: 'One', isFolder: false }] },
  edit_redirects: { args: { op: 'delete', redirectId: id('x'), path: '/one' }, get: () => ({ data: [{ _id: id('x'), domain: 'www.example.com', path: '/one', action: 'url', target: 'https://example.com' }], count: 1 }) },
};

async function run(name, mode) {
  const c = CASES[name];
  const writes = [];
  const call = async (method, path, body) => {
    if (method === 'GET') return writes.length && mode === 'unreadable' ? { ok: false, status: 502, json: {} } : { ok: true, status: 200, json: structuredClone(c.get(path)) };
    if (c.read?.test(path)) return { ok: true, status: 200, json: structuredClone(c.search) };
    writes.push({ method, path, body });
    return { ok: true, status: 200, json: c.write?.(path) ?? {} };
  };
  const gw = { call, loc: LOC, uid: id('u'), companyId: null, readBackUntil: async (fn) => { let hit = null; try { hit = await fn(1); } catch { hit = null; } return { hit: hit || null, attempts: 1, last: hit }; } };
  const deps = { state: { allowedLocations: new Set([LOC]) }, makeGw: () => gw, sleep: async () => {}, rereadOptions: { sleep: async () => {} }, copyPoll: { attempts: 2, intervalMs: 0 }, accessPoll: { attempts: 2, intervalMs: 0 } };
  const r = await byName.get(name).handler({ locationId: LOC, confirm: true, ...c.args }, deps);
  return { r, writes };
}

test('every tool with a watched rule has a case here', () => {
  const watched = Object.entries(WRITE_RULES).filter(([, rule]) => rule.writes?.some((w) => w.watched)).map(([n]) => n);
  assert.ok(watched.length > 5);
  assert.deepEqual(watched.filter((n) => !CASES[n]), []);
});

for (const name of Object.keys(CASES)) {
  for (const mode of ['unreadable', 'old']) {
    test(`${name}: write 200, ${mode === 'old' ? 'and the reads show the old state' : 'and the reads after it fail'} → never ok`, async () => {
      const { r, writes } = await run(name, mode);
      assert.ok(writes.length > 0, `the write was sent: ${JSON.stringify(r).slice(0, 500)}`);
      assert.equal(r.ok, false, JSON.stringify(r).slice(0, 700));
      // The error of a READ must not look like a write that failed: the agent would send it again.
      if (mode === 'unreadable') assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 700));
      if (process.env.SHOW) console.log(`${name} ${mode}: ${r.code} | ${r.detail} | ${r.remediation}`.slice(0, 420));
    });
  }
}

test('unpublish_workflows says for each workflow what is proven: stopped, still live, not known', async () => {
  const [stopped, live, unread, gone] = [id('a'), id('b'), id('c'), id('d')];
  const names = { [stopped]: 'Stopped', [live]: 'Live', [unread]: 'Unread' };
  const go = async (ids, { answer = 200, paused = {}, late } = {}) => {
    let puts = 0;
    const call = async (method, path, body) => {
      if (method === 'PUT') { puts += 1; assert.deepEqual(body.workflowIds.includes(gone), false); if (answer === 'lost') throw new Error('socket hang up'); return { ok: answer < 300, status: answer, json: {} }; }
      const wid = Object.keys(names).find((n) => path.includes(n));
      if (!wid) return { ok: false, status: 404, json: {} };
      if (puts && wid === unread) return { ok: false, status: 502, json: {} };
      return { ok: true, status: 200, json: { name: names[wid], status: paused[wid] ?? ((puts && wid === stopped) || (puts > 1 && wid === late) ? 'draft' : 'published') } };
    };
    const r = await byName.get('unpublish_workflows').handler({ locationId: LOC, workflowIds: ids, confirm: true }, { state: {}, makeGw: () => ({ call, uid: id('u') }), rereadOptions: { sleep: async () => {} } });
    return { r, puts };
  };
  const all = await go([stopped, live, unread, gone]);
  assert.equal(all.r.code, 'VERIFY_FAILED'); assert.equal(all.puts, 2, 'one that still reads published is asked once more, and never a third time'); assert.deepEqual(all.r.data.askedTwice, [live]);
  assert.deepEqual(all.r.data.workflows.map((w) => [w.name, w.proven]), [['Stopped', 'stopped'], ['Live', 'still live'], ['Unread', 'not known'], [null, 'no workflow with this id']]);
  assert.deepEqual(all.r.data.notProvenStopped.map((w) => [w.workflowId, w.name]), [[live, 'Live'], [unread, 'Unread'], [gone, null]]);
  assert.deepEqual(all.r.data.stoodDown, [stopped]); assert.match(all.r.detail, /"Live" \(b+\): still live; "Unread" \(c+\): not known/);
  const second = await go([stopped, live], { late: live });
  assert.equal(second.r.ok, true, 'HighLevel did it at the second time (run p198-y2ki: 1 of 3 stayed published)'); assert.deepEqual([second.puts, second.r.data.askedTwice, second.r.data.verified], [2, [live], true]);
  const unsure = await go([live], { answer: 503 }); assert.deepEqual([unsure.puts, unsure.r.ok], [1, false], 'after an unclear answer nothing is sent again');
  const some = await go([stopped, unread]);
  assert.equal(some.r.code, 'VERIFY_UNCLEAR'); assert.match(some.r.remediation, /do not tell the user that they are stopped/); assert.deepEqual(some.r.data.nextRead.args.ids, [unread]);
  // An id that is no workflow here may be a wrong copy of a live one: the user must hear it, also when all others are stopped.
  for (const [ids, puts] of [[[stopped, gone], 1], [[gone], 0]]) {
    const r = await go(ids);
    assert.equal(r.r.code, 'VERIFY_UNCLEAR', JSON.stringify(r.r).slice(0, 500)); assert.equal(r.puts, puts); assert.deepEqual(r.r.data.notFound, [gone]);
    assert.match(r.r.detail, /\(d+\): no workflow with this id/); assert.match(r.r.remediation, /^Find the right id: list_workflows \{/);
  }
  for (const answer of [200, 503, 'lost']) {
    const ok = await go([stopped], { answer });
    assert.equal(ok.r.ok, true, JSON.stringify(ok.r).slice(0, 500)); assert.equal(ok.r.data.verified, true); assert.equal(ok.puts, 1); assert.equal(ok.r.data.writeAnswer, answer === 200 ? undefined : answer === 'lost' ? 'no answer' : 503);
  }
  const other = await go([stopped, live], { paused: { [live]: 'archived' } });
  assert.equal(other.r.code, 'VERIFY_UNCLEAR', 'only "draft" is stopped'); assert.match(other.r.detail, /"Live" \(b+\): not known, it reads archived/);
});

test('unpublish_workflows: a workflow that cannot be read BEFORE the write is named too, never "nothing was published"', async () => {
  let puts = 0;
  const call = async (method) => { if (method === 'PUT') puts += 1; return { ok: false, status: 502, json: {} }; };
  const r = await byName.get('unpublish_workflows').handler({ locationId: LOC, workflowIds: [id('a')], confirm: true }, { state: {}, makeGw: () => ({ call, uid: id('u') }), rereadOptions: { sleep: async () => {} } });
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r)); assert.equal(puts, 0); assert.deepEqual(r.data.notProvenStopped, [{ workflowId: id('a'), name: null, status: null }]);
});

test('unpublish_workflows: a 200 without a status is a failed read, before the write and after it', async () => {
  for (const [first, code, sent] of [[{}, 'VERIFY_UNCLEAR', 0], [{ name: 'A', status: 'published' }, 'VERIFY_UNCLEAR', 1]]) for (const blank of [{}, null, { name: 'A' }]) {
    let puts = 0; let reads = 0;
    const call = async (method) => { if (method === 'PUT') { puts += 1; return { ok: true, status: 200, json: {} }; } reads += 1; return { ok: true, status: 200, json: reads === 1 ? first : blank }; };
    const r = await byName.get('unpublish_workflows').handler({ locationId: LOC, workflowIds: [id('a')], confirm: true }, { state: {}, makeGw: () => ({ call, uid: id('u') }), rereadOptions: { sleep: async () => {} } });
    assert.equal(r.code, code, JSON.stringify(r)); assert.equal(puts, sent); assert.equal(r.data.notProvenStopped[0].workflowId, id('a'));
  }
});
