import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { editorBody } from '../core/blog-tools.mjs';

// The blog internal tools against a fake gateway. Fake ids only.
const LOC = 'FAKELOC0001';
const SITE = 'FAKESITE1';
const T = (n) => TOOLS.find((t) => t.name === n);
const PAID = /generat|\/ai(\/|$|-)|ai-|credit|wallet|charge|billing|import|rss|comment|permanent|restore/i;

const fakeGw = ({ cats = [], authors = [], posts = [], ignoreWrites = false, badCount = false, siteListFails = false } = {}) => {
  const tax = { categories: new Map(cats.map((x) => [x._id, { ...x }])), authors: new Map(authors.map((x) => [x._id, { ...x }])) };
  const p = new Map(posts.map((x) => [x._id, { ...x }]));
  let n = 0; const mint = () => `FAKENEW${++n}`;
  const calls = [];
  const page = (arr, q) => { const o = Number(q.get('offset')); const l = Number(q.get('limit')); return arr.slice(o, o + l); };
  const gw = {
    calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      const [pp, qs] = path.split('?'); const q = new URLSearchParams(qs ?? '');
      if (pp === '/funnels/funnel/blog/list/' && siteListFails) return { ok: false, status: 500, json: {} };
      if (pp === '/funnels/funnel/blog/list/') return { ok: true, status: 200, json: { data: [{ _id: SITE, name: 'Fake blog', url: '/fake' }], count: 1 } };
      if (pp === '/blogs/posts/metrics') return { ok: true, status: 200, json: { data: { total: p.size } } };
      if (pp === '/blogs/posts/all') { const all = [...p.values()].filter((x) => x.blogId === q.get('blogId') && !x.archived); return { ok: true, status: 200, json: { blogs: page(all, q), count: all.length + (badCount ? 1 : 0) } }; }
      if (pp === '/blogs/posts/versions') return { ok: true, status: 200, json: { versions: [{ _id: 'FAKEV1', title: 't', isActive: true }] } };
      let m = pp.match(/^\/blogs\/(categories|authors)$/);
      if (m && method === 'GET') { assert.equal(q.get('limit'), '5'); const all = [...tax[m[1]].values()]; return { ok: true, status: 200, json: { [m[1]]: page(all, q), count: all.length } }; }
      if (m && method === 'POST') { const id = mint(); tax[m[1]].set(id, { _id: id, ...body }); return { ok: true, status: 201, json: {} }; }
      m = pp.match(/^\/blogs\/(categories|authors)\/update-canonical$/);
      if (m) { if (!Array.isArray(body.asset)) return { ok: false, status: 422, json: {} }; if (!ignoreWrites) for (const a of body.asset) tax[m[1]].get(a._id).canonicalLink = a.canonicalLink; return { ok: true, status: 201, json: {} }; }
      m = pp.match(/^\/blogs\/(categories|authors)\/([^/]+)$/);
      if (m && method === 'PUT') { if (!ignoreWrites) Object.assign(tax[m[1]].get(m[2]), body); return { ok: true, status: 200, json: {} }; }
      if (m && method === 'DELETE') { tax[m[1]].delete(m[2]); return { ok: true, status: 200, json: {} }; }
      if (pp === '/blogs/posts' && method === 'POST') { assert.equal(body.status, 'DRAFT'); const id = mint(); p.set(id, { _id: id, ...body }); return { ok: true, status: 201, json: {} }; }
      if (pp === '/blogs/posts/duplicate') { const src = p.get(body.postId); const id = mint(); p.set(id, { ...src, _id: id, title: `${src.title} - Copy` }); return { ok: true, status: 201, json: {} }; }
      if (pp === '/blogs/posts/archive') { assert.ok(body.status); if (!ignoreWrites) p.get(body.postId).archived = true; return { ok: true, status: 201, json: {} }; }
      m = pp.match(new RegExp(`^/blogs/posts/${LOC}/([^/]+)$`));
      if (m && method === 'DELETE') { p.delete(m[1]); return { ok: true, status: 200, json: {} }; }
      m = pp.match(/^\/blogs\/posts\/([^/]+)$/);
      if (m && method === 'PUT') { for (const k of ['_id', 'createdAt', 'updatedAt', 'currentVersion']) assert.equal(k in body, false, k); assert.equal(body.isAutoSave, false); if (body.status === 'SCHEDULED' && !body.scheduledAt) return { ok: false, status: 422, json: { message: 'Error while blog update', error: 'scheduledAt is required to schedule a blog post' } }; if (!ignoreWrites) Object.assign(p.get(m[1]), body); return { ok: true, status: 200, json: {} }; }
      if (m && method === 'GET') return p.has(m[1]) ? { ok: true, status: 200, json: { data: { blogPost: p.get(m[1]) } } } : { ok: false, status: 404, json: {} };
      throw new Error(`unexpected call ${method} ${path}`);
    },
  };
  return { gw, tax, p };
};
const run = (name, args, fx) => T(name).handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'ai'); return fx.gw; } });
const writes = (fx) => fx.gw.calls.filter((x) => x.method !== 'GET');
const CATS = Array.from({ length: 7 }, (_, i) => ({ _id: `FAKECAT${i}`, label: `Cat ${i}`, locationId: LOC, urlSlug: `cat-${i}`, canonicalLink: '' }));
const POSTS = [{ _id: 'FAKEPOST1', title: 'TEST post', locationId: LOC, blogId: SITE, status: 'DRAFT', rawHTML: '<p>x</p>', createdAt: 'a', updatedAt: 'b', currentVersion: 'v' }];

test('the blog tools are registered on services, none names a paid, import or unproven route', () => {
  for (const n of ['list_blogs', 'list_blog_posts', 'get_blog_post', 'list_blog_taxonomy', 'upsert_blog_taxonomy', 'delete_blog_taxonomy', 'delete_blog_post', 'create_blog_post', 'update_blog_post', 'publish_blog_post', 'duplicate_blog_post', 'archive_blog_post']) {
    const t = T(n); assert.ok(t, n);
    for (const cap of t.capabilities) { assert.equal(cap.origin, 'https://services.leadconnectorhq.com'); assert.equal(PAID.test(cap.path), false, `${n} ${cap.path}`); }
  }
});

test('editorBody drops server keys and sends isAutoSave false', () => {
  const b = editorBody(POSTS[0], { status: 'PUBLISHED' });
  for (const k of ['_id', 'createdAt', 'updatedAt', 'currentVersion']) assert.equal(k in b, false, k);
  assert.equal(b.isAutoSave, false); assert.deepEqual(b.externalFonts, []); assert.equal(b.status, 'PUBLISHED');
});

test('list tools page at 5 until the count and only read', async () => {
  const fx = fakeGw({ cats: CATS, posts: POSTS });
  const a = await run('list_blog_taxonomy', { kind: 'category' }, fx);
  assert.equal(a.data.count, 7); assert.equal(a.data.rows[6].name, 'Cat 6');
  const b = await run('list_blogs', {}, fx); assert.equal(b.data.sites[0].id, SITE);
  const c = await run('list_blog_posts', { blogId: SITE }, fx); assert.equal(c.data.posts[0].title, 'TEST post');
  const d = await run('get_blog_post', { postId: 'FAKEPOST1', versions: true }, fx); assert.equal(d.data.versions.length, 1);
  assert.equal(writes(fx).length, 0);
});

test('a list whose rows read differ from its count is an error, not a partial', async () => {
  const fx = fakeGw({ posts: POSTS, badCount: true });
  const r = await run('list_blog_posts', { blogId: SITE }, fx);
  assert.equal(r.ok, false);
});

test('upsert creates only on confirm and reads back', async () => {
  const fx = fakeGw({ cats: CATS });
  const pv = await run('upsert_blog_taxonomy', { kind: 'category', name: 'TEST cat' }, fx);
  assert.equal(pv.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('upsert_blog_taxonomy', { kind: 'category', name: 'TEST cat', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created'); assert.equal(r.data.row.urlSlug, 'test-cat');
});

test('upsert edit refuses a wrong name, sends canonical as a one-row array, and reports not-applied', async () => {
  const fx = fakeGw({ cats: CATS });
  const bad = await run('upsert_blog_taxonomy', { kind: 'category', id: 'FAKECAT1', expectedName: 'Nope', description: 'd', confirm: true }, fx);
  assert.equal(bad.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('upsert_blog_taxonomy', { kind: 'category', id: 'FAKECAT1', expectedName: 'Cat 1', description: 'd', canonicalLink: 'https://x.test/c', confirm: true }, fx);
  assert.equal(r.data.applied, true);
  const canon = writes(fx).find((w) => w.path.endsWith('update-canonical'));
  assert.equal(Array.isArray(canon.body.asset), true); assert.equal(canon.body.asset.length, 1);
  const fx2 = fakeGw({ cats: CATS, ignoreWrites: true });
  const n = await run('upsert_blog_taxonomy', { kind: 'category', id: 'FAKECAT1', expectedName: 'Cat 1', description: 'd', confirm: true }, fx2);
  assert.equal(n.data.outcome, 'not-applied');
});

test('delete_blog_taxonomy proves id and name, then reads the id gone', async () => {
  const fx = fakeGw({ cats: CATS });
  const pv = await run('delete_blog_taxonomy', { kind: 'category', id: 'FAKECAT2', expectedName: 'Cat 2' }, fx);
  assert.equal(pv.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('delete_blog_taxonomy', { kind: 'category', id: 'FAKECAT2', expectedName: 'Cat 2', confirm: true }, fx);
  assert.equal(r.data.gone, true);
});

test('delete_blog_post refuses a wrong title, deletes on confirm and proves the 404', async () => {
  const fx = fakeGw({ posts: POSTS });
  const bad = await run('delete_blog_post', { postId: 'FAKEPOST1', expectedName: 'other', confirm: true }, fx);
  assert.equal(bad.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('delete_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', confirm: true }, fx);
  assert.equal(r.data.outcome, 'deleted');
});

test('create_blog_post creates a DRAFT only on confirm and refuses a duplicate title', async () => {
  const fx = fakeGw({ posts: POSTS });
  const dup = await run('create_blog_post', { blogId: SITE, title: 'TEST post', confirm: true }, fx);
  assert.equal(dup.ok, false);
  const pv = await run('create_blog_post', { blogId: SITE, title: 'TEST two' }, fx);
  assert.equal(pv.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('create_blog_post', { blogId: SITE, title: 'TEST two', rawHTML: '<p>y</p>', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created'); assert.equal(r.data.post.urlSlug, 'test-two');
});

test('update and publish send the editor body, refuse a wrong name, and read back', async () => {
  const fx = fakeGw({ posts: POSTS });
  const bad = await run('update_blog_post', { postId: 'FAKEPOST1', expectedName: 'x', title: 'y', confirm: true }, fx);
  assert.equal(bad.ok, false); assert.equal(writes(fx).length, 0);
  const u = await run('update_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', rawHTML: '<p>z</p>', confirm: true }, fx);
  assert.equal(u.data.applied, true);
  const pub = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'publish', confirm: true }, fx);
  assert.equal(pub.data.after.status, 'PUBLISHED');
  const past = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'schedule', publishedAt: '2020-01-01T00:00:00Z', confirm: true }, fx);
  assert.equal(past.ok, false);
  const when = new Date(Date.now() + 86400000).toISOString();
  const sch = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'schedule', publishedAt: when, confirm: true }, fx);
  assert.equal(sch.data.applied, true, JSON.stringify(sch)); assert.equal(sch.data.after.status, 'SCHEDULED'); assert.equal(Date.parse(sch.data.after.scheduledAt), Math.floor(Date.parse(when) / 1000) * 1000);
  const soon = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'schedule', publishedAt: new Date(Date.now() + 5 * 60000).toISOString(), confirm: true }, fx); assert.equal(soon.ok, false); assert.match(JSON.stringify(soon), /15 minutes/);
  // A change of a planned post keeps its day; a post that is taken back has none.
  const kept = await run('update_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', rawHTML: '<p>q</p>', confirm: true }, fx); assert.equal(kept.data.after.status, 'SCHEDULED'); assert.ok(writes(fx).at(-1).body.scheduledAt);
  const un = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'unpublish', confirm: true }, fx);
  assert.equal(un.data.after.status, 'DRAFT'); assert.equal(writes(fx).at(-1).body.scheduledAt, '');
  const fx2 = fakeGw({ posts: POSTS, ignoreWrites: true });
  const n = await run('publish_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', action: 'publish', confirm: true }, fx2);
  assert.equal(n.data.outcome, 'not-applied');
});

test('duplicate returns the one new copy; archive reads archived back', async () => {
  const fx = fakeGw({ posts: POSTS });
  const d = await run('duplicate_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', confirm: true }, fx);
  assert.equal(d.data.outcome, 'duplicated'); assert.equal(d.data.copy.title, 'TEST post - Copy');
  const a = await run('archive_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', confirm: true }, fx);
  assert.equal(a.data.outcome, 'archived');
  const again = await run('archive_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', confirm: true }, fx);
  assert.equal(again.data.outcome, 'no-change');
});

test('a paged list with no count, or that never ends, is an error', async () => {
  const noCount = { gw: { calls: [], call: async () => ({ ok: true, status: 200, json: { categories: [] } }) } };
  assert.equal((await run('list_blog_taxonomy', { kind: 'category' }, noCount)).ok, false);
  const full = Array.from({ length: 5 }, (_, i) => ({ _id: `X${i}`, label: 'x' }));
  const endless = { gw: { calls: [], call: async () => ({ ok: true, status: 200, json: { categories: full, count: 99999 } }) } };
  const r = await run('list_blog_taxonomy', { kind: 'category' }, endless);
  assert.equal(r.ok, false); assert.match(r.detail, /did not end/);
});

test('list_blogs reads {data, count}, pages by skip to the count, and refuses a bare array or a repeated page', async () => {
  const sites = Array.from({ length: 150 }, (_, i) => ({ _id: `S${i}`, name: `s${i}` }));
  const mk = (shape) => ({ gw: { calls: [], call: async (m, path) => { const q = new URLSearchParams(path.split('?')[1]);
    if (path.startsWith('/blogs/posts/metrics')) return { ok: true, status: 200, json: {} };
    const k = shape === 'noskip' ? 0 : Number(q.get('skip')); const page = sites.slice(k, k + Number(q.get('limit')));
    return { ok: true, status: 200, json: shape === 'bare' ? page : { data: page, count: sites.length } }; } } });
  const r = await run('list_blogs', {}, mk('ok'));
  assert.equal(r.data.count, 150);
  assert.equal((await run('list_blogs', {}, mk('bare'))).ok, false);
  const nr = await run('list_blogs', {}, mk('noskip')); assert.equal(nr.ok, false); assert.match(nr.detail, /repeated/);
  assert.match(T('publish_blog_post').description, /trigger/);
});

// bl-1434: nothing here may rest on GHL scoping these routes by location. The fake answers a foreign record the way an
// unscoped server would, so only the tool's own checks can stop the write.
const OTHER_LOC = 'FAKEOTHERLOC';
const OTHER_SITE = 'FAKEOTHERSITE';
const when = () => new Date(Date.now() + 86400000).toISOString();
const POST_WRITES = [
  ['update_blog_post', { title: 'changed' }],
  ['publish_blog_post', { action: 'publish' }],
  ['publish_blog_post', { action: 'schedule', publishedAt: when() }],
  ['publish_blog_post', { action: 'unpublish' }],
  ['duplicate_blog_post', {}],
  ['archive_blog_post', {}],
  ['delete_blog_post', {}],
];
const refusedOnEveryPostWrite = async (post, why) => {
  for (const [name, extra] of POST_WRITES) for (const confirm of [false, true]) {
    const fx = fakeGw({ posts: [post] });
    const r = await run(name, { postId: post._id, expectedName: post.title, ...extra, confirm }, fx);
    assert.equal(r.ok, false, `${name} confirm:${confirm}`);
    assert.match(r.detail, why, `${name} confirm:${confirm}`);
    assert.equal(writes(fx).length, 0, `${name} confirm:${confirm} sent a write`);
    assert.equal(JSON.stringify(r).includes('SECRETBODY'), false, `${name} returned the refused post`);
  }
};

test('a post that belongs to another location is refused by every post write before any write', async () => {
  await refusedOnEveryPostWrite({ ...POSTS[0], locationId: OTHER_LOC, rawHTML: '<p>SECRETBODY</p>' }, /does not belong to this sub-account/);
});

test('a post read with no locationId is refused too', async () => {
  const { locationId, ...bare } = POSTS[0];
  await refusedOnEveryPostWrite({ ...bare, rawHTML: '<p>SECRETBODY</p>' }, /does not belong to this sub-account/);
});

test('a post on a blog site the location does not list is refused by every post write', async () => {
  await refusedOnEveryPostWrite({ ...POSTS[0], blogId: OTHER_SITE, rawHTML: '<p>SECRETBODY</p>' }, /blog site is not on this sub-account/);
});

test('get_blog_post does not return a post of another location', async () => {
  const fx = fakeGw({ posts: [{ ...POSTS[0], locationId: OTHER_LOC, rawHTML: '<p>SECRETBODY</p>' }] });
  const r = await run('get_blog_post', { postId: 'FAKEPOST1', versions: true }, fx);
  assert.equal(r.ok, false);
  assert.equal(JSON.stringify(r).includes('SECRETBODY'), false);
  assert.equal(fx.gw.calls.some((x) => x.path.startsWith('/blogs/posts/versions')), false);
});

test('create_blog_post and list_blog_posts refuse a blog site the location does not list', async () => {
  for (const confirm of [false, true]) {
    const fx = fakeGw({ posts: POSTS });
    const r = await run('create_blog_post', { blogId: OTHER_SITE, title: 'TEST new', confirm }, fx);
    assert.equal(r.ok, false, `confirm:${confirm}`); assert.match(r.detail, /blog site is not on this sub-account/);
    assert.equal(writes(fx).length, 0);
  }
  const fx = fakeGw({ posts: [{ ...POSTS[0], blogId: OTHER_SITE }] });
  const r = await run('list_blog_posts', { blogId: OTHER_SITE }, fx);
  assert.equal(r.ok, false);
  assert.equal(fx.gw.calls.some((x) => x.path.startsWith('/blogs/posts/all')), false);
});

test('when the blog site list cannot be read, nothing is written', async () => {
  for (const [name, extra] of [...POST_WRITES, ['create_blog_post', { blogId: SITE, title: 'TEST new' }]]) {
    const fx = fakeGw({ posts: POSTS, siteListFails: true });
    const r = await run(name, { postId: 'FAKEPOST1', expectedName: 'TEST post', ...extra, confirm: true }, fx);
    assert.equal(r.ok, false, name); assert.equal(writes(fx).length, 0, name);
  }
});

test('the editor PUT names the called location, and the tools that check the site declare the site list', async () => {
  const fx = fakeGw({ posts: POSTS });
  await run('update_blog_post', { postId: 'FAKEPOST1', expectedName: 'TEST post', title: 'y', confirm: true }, fx);
  assert.equal(writes(fx)[0].body.locationId, LOC);
  for (const n of ['list_blog_posts', 'create_blog_post', 'update_blog_post', 'publish_blog_post', 'duplicate_blog_post', 'archive_blog_post', 'delete_blog_post']) {
    assert.ok(T(n).capabilities.some((c) => c.method === 'GET' && c.path === '/funnels/funnel/blog/list/'), n);
  }
});

test('a category or author row that is not this location\'s is refused by edit, canonical and delete before any write', async () => {
  const link = 'https://x.test/c';
  const cases = [
    ['upsert_blog_taxonomy', { description: 'SECRETROW changed' }],
    ['upsert_blog_taxonomy', { canonicalLink: link }],
    ['upsert_blog_taxonomy', { name: 'renamed', canonicalLink: link }],
    ['delete_blog_taxonomy', {}],
  ];
  for (const kind of ['category', 'author']) for (const owner of [OTHER_LOC, undefined]) for (const [name, extra] of cases) for (const confirm of [false, true]) {
    const row = { _id: 'FAKEROW1', [kind === 'category' ? 'label' : 'name']: 'Row one', urlSlug: 'row-one', description: 'SECRETROW', canonicalLink: '', ...(owner ? { locationId: owner } : {}) };
    const fx = fakeGw(kind === 'category' ? { cats: [row] } : { authors: [row] });
    const r = await run(name, { kind, id: 'FAKEROW1', expectedName: 'Row one', ...extra, confirm }, fx);
    const label = `${name} ${kind} owner:${owner ?? 'none'} ${Object.keys(extra)} confirm:${confirm}`;
    assert.equal(r.ok, false, label);
    assert.match(r.detail, /does not belong to this sub-account/, label);
    assert.equal(writes(fx).length, 0, `${label} sent a write`);
    assert.equal(JSON.stringify(r).includes('SECRETROW'), false, `${label} returned the refused row`);
  }
});

test('this location\'s author row can still be edited and deleted', async () => {
  const fx = fakeGw({ authors: [{ _id: 'FAKEAUTH1', name: 'TEST author', locationId: LOC, description: '' }] });
  const e = await run('upsert_blog_taxonomy', { kind: 'author', id: 'FAKEAUTH1', expectedName: 'TEST author', description: 'd', canonicalLink: 'https://x.test/a', confirm: true }, fx);
  assert.equal(e.data.applied, true);
  const canon = writes(fx).find((w) => w.path.endsWith('update-canonical'));
  assert.equal(canon.body.asset[0].locationId, LOC);
  const d = await run('delete_blog_taxonomy', { kind: 'author', id: 'FAKEAUTH1', expectedName: 'TEST author', confirm: true }, fx);
  assert.equal(d.data.gone, true);
});
