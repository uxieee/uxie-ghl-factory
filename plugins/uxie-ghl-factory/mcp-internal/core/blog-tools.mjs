// W9 phase 2 (blogs E axis, p2b-w1-blog-gaps): typed tools for the blog units only the internal rail serves —
// sites (read), posts, categories and authors under Sites → Blogs. Every route and body here was proven live on
// 2026-11-30 on TEST objects and read back on a separate request (knowledge corpus/blogs).
// Same seam pattern as brand-kit-tools.mjs: tools.mjs spreads makeBlogTools; handlers read h.makeGw at call time.
//
// Not here, on purpose: site settings (first save adds keys a restore cannot remove), site delete (404 live),
// comments, imports, RSS, AI generate (paid), trash restore / permanent delete and version restore (unproven).
import { z } from 'zod';
import { ok, fail, fromHttp, CODES } from './errors.mjs';
import { leavingOut } from './left-out.mjs';

const SERVICES = 'https://services.leadconnectorhq.com';
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const PAGE = 5; // limit=100 is 422 on these lists
const MAX_PAGES = 200;
const SITE_PAGE = 100;
const SITE_LIST = { method: 'GET', path: '/funnels/funnel/blog/list/', origin: SERVICES };
const KINDS = { category: { path: 'categories', key: 'categories', nameKey: 'label' }, author: { path: 'authors', key: 'authors', nameKey: 'name' } };
const idOf = (r) => r?._id ?? r?.id;
const postRow = (r) => ({ id: idOf(r), title: r.title, status: r.status, publishedAt: r.publishedAt, ...(r.scheduledAt ? { scheduledAt: r.scheduledAt } : {}), archived: r.archived, urlSlug: r.urlSlug, blogId: r.blogId, updatedAt: r.updatedAt });
const taxRow = (kind, r) => ({ id: idOf(r), name: r[KINDS[kind].nameKey], urlSlug: r.urlSlug, description: r.description, canonicalLink: r.canonicalLink });

function checkIds(args, ...names) {
  if (!SAFE_ID.test(String(args.locationId ?? ''))) return fail(CODES.VALIDATION_FAILED, 'locationId must be a plain id', 'Pass the sub-account id.');
  for (const n of names) if (args[n] !== undefined && !SAFE_ID.test(String(args[n]))) return fail(CODES.VALIDATION_FAILED, `${n} must be a plain id`, 'Take it from the matching list tool.');
  return null;
}
// pages at limit=5 until rows read == count. No count, a count mismatch, or the page cap reached without a short page
// is an error, never a silent partial: proveTarget and the same-title checks must judge the whole list.
async function pageAll(gw, base, key) {
  const rows = []; let count = null; let done = false;
  for (let p = 0; p < MAX_PAGES && !done; p++) {
    const r = await gw.call('GET', `${base}&limit=${PAGE}&offset=${p * PAGE}`);
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    const got = r.json?.[key] ?? r.json?.data?.[key];
    if (!Array.isArray(got)) return { error: fail(CODES.ENGINE_ABORT, `the ${key} list answered with no array.`, 'Nothing was concluded; retry.') };
    count = Number(r.json?.count ?? r.json?.data?.count ?? NaN);
    if (!Number.isFinite(count)) return { error: fail(CODES.ENGINE_ABORT, `the ${key} list answered with no count.`, 'Nothing was concluded; retry.') };
    rows.push(...got);
    done = got.length < PAGE || rows.length >= count;
  }
  if (!done) return { error: fail(CODES.ENGINE_ABORT, `the ${key} list did not end within ${MAX_PAGES} pages.`, 'Nothing was concluded.') };
  if (rows.length !== count) return { error: fail(CODES.ENGINE_ABORT, `read ${rows.length} rows but the list says ${count}.`, 'Nothing was concluded; retry.') };
  return { rows, count: rows.length };
}
// the site list answers {data: [...], count} (source bc97e3cb getBlogs: a.data.data, a.data.count; the E run 2026-11-30T16:44:04Z
// stopped on a bare-array read). Page by skip until rows == count. A page that repeats a seen id means skip was ignored: an
// error, never a partial; so is a missing count, a short read, or the page cap.
async function listSites(gw, loc) {
  const rows = []; const seen = new Set(); let count = null;
  for (let p = 0; p < MAX_PAGES; p++) {
    const r = await gw.call('GET', `/funnels/funnel/blog/list/?locationId=${loc}&limit=${SITE_PAGE}&skip=${p * SITE_PAGE}&searchTerm=`);
    if (!r.ok) return { error: fromHttp(r.status, r.json) };
    const got = r.json?.data;
    count = Number(r.json?.count ?? NaN);
    if (!Array.isArray(got) || !Number.isFinite(count)) return { error: fail(CODES.ENGINE_ABORT, 'the blog list answered without {data: [...], count}.', 'Nothing was concluded; retry.') };
    for (const x of got) { if (seen.has(idOf(x))) return { error: fail(CODES.ENGINE_ABORT, 'the blog list repeated a site across pages (skip not honoured).', 'Nothing was concluded.') }; seen.add(idOf(x)); }
    rows.push(...got);
    if (rows.length >= count || got.length < SITE_PAGE) break;
    if (p === MAX_PAGES - 1) return { error: fail(CODES.ENGINE_ABORT, `the blog list did not end within ${MAX_PAGES} pages.`, 'Nothing was concluded.') };
  }
  if (rows.length !== count) return { error: fail(CODES.ENGINE_ABORT, `read ${rows.length} sites but the list says ${count}.`, 'Nothing was concluded; retry.') };
  return { rows };
}
// The location binding checks a tool's ARGUMENTS; it never sees a stored record. So nothing here rests on GHL scoping
// these routes by the locationId in the request (not proven either way, bl-1434): a post is used only when its own read
// names the called location, and a blog id only when that location's site list holds it. Both fail closed.
async function siteRefusal(gw, loc, blogId) {
  const { rows, error } = await listSites(gw, loc);
  if (error) return error;
  if (!rows.some((s) => idOf(s) === blogId)) return fail(CODES.VALIDATION_FAILED, 'refused: that blog site is not on this sub-account', 'Nothing was sent. Take blogId from list_blogs on this sub-account.');
  return null;
}
const listTax = (gw, loc, kind) => pageAll(gw, `/blogs/${KINDS[kind].path}?locationId=${loc}`, KINDS[kind].key);
const listPosts = (gw, loc, blogId) => pageAll(gw, `/blogs/posts/all?locationId=${loc}&blogId=${blogId}`, 'blogs');
async function readPost(gw, loc, id) {
  const r = await gw.call('GET', `/blogs/posts/${id}?locationId=${loc}`);
  if (r.status === 404) return { missing: true };
  if (!r.ok) return { error: fromHttp(r.status, r.json) };
  const p = r.json?.data?.blogPost ?? r.json?.blogPost;
  if (!p) return { error: fail(CODES.ENGINE_ABORT, 'the post read carried no blogPost.', 'Nothing was concluded; retry.') };
  if (p.locationId !== loc) return { error: fail(CODES.VALIDATION_FAILED, 'refused: that post does not belong to this sub-account (its read names another location, or none)', 'Take the id from list_blog_posts on this sub-account.') };
  return { post: p };
}
// exactly one row with that id, naming the called location (missing = refuse: the PUT/DELETE paths carry no location),
// AND the expected name, and that name on no other row
function proveTarget(rows, id, expectedName, nameOf, loc) {
  const byId = rows.filter((r) => idOf(r) === id);
  if (byId.length !== 1) return `${byId.length} rows carry that id`;
  if (byId[0].locationId !== loc) return 'that row does not belong to this sub-account (it names another location, or none)';
  if (nameOf(byId[0]) !== expectedName) return 'the stored name does not match expectedName';
  if (rows.filter((r) => nameOf(r) === expectedName).length !== 1) return 'that name is on more than one row';
  return null;
}
// the editor PUT body: the read minus server-managed keys, plus the flags the editor sends
export function editorBody(post, changes) {
  const { currentVersion, updatedAt, createdAt, _id, ...rest } = post;
  return { ...rest, externalFonts: rest.externalFonts ?? [], ...changes, isAutoSave: false };
}

const slugOf = (t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
// read by id; refuse unless it is this location's post (readPost), titled expectedName, on one of this location's sites
async function provePost(gw, args) {
  const r = await readPost(gw, args.locationId, args.postId);
  if (r.error) return { refusal: r.error };
  if (r.missing) return { refusal: fail(CODES.VALIDATION_FAILED, 'refused: no post with that id', 'Nothing was sent.') };
  if (r.post.title !== args.expectedName) return { refusal: fail(CODES.VALIDATION_FAILED, 'refused: the stored title does not match expectedName', 'Nothing was sent.') };
  const offSite = await siteRefusal(gw, args.locationId, r.post.blogId);
  if (offSite) return { refusal: offSite };
  return { post: r.post };
}
// the editor PUT, previewed unless confirm, read back by id on a separate request
async function putPost(gw, args, changes) {
  const pre = await provePost(gw, args); if (pre.refusal) return pre.refusal;
  if (changes.scheduledAt === '' && !pre.post.scheduledAt) delete changes.scheduledAt;      // it was never planned: nothing to take away, and a read would not show the empty text
  const body = { ...editorBody(pre.post, changes), locationId: args.locationId };
  if (!args.confirm) return ok({ preview: true, before: postRow(pre.post), changes, note: 'Preview only: one read, no write.' });
  const save = leavingOut(gw, { read: pre.post, named: [...Object.keys(changes), 'locationId', 'isAutoSave'] }), p = await save.gw.call('PUT', `/blogs/posts/${args.postId}`, body);
  if (!p.ok) return fromHttp(p.status, p.json);
  const again = await readPost(gw, args.locationId, args.postId); if (again.error) return again.error;
  const after = again.post;
  const applied = !!after && Object.entries(changes).every(([k, v]) => k === 'scheduledAt' ? (v ? Date.parse(after[k]) === Date.parse(v) : !after[k] || after.status !== 'SCHEDULED') : after[k] === v);
  return ok({ outcome: applied ? 'applied' : 'not-applied', before: postRow(pre.post), after: after ? postRow(after) : null, applied, ...(after ? save.said(after) : {}) });
}

export function makeBlogTools(deps) {
  const { describe, schema, guard } = deps;
  const gwFor = (args, h) => h.makeGw({ loc: args.locationId, rail: 'ai', state: h.state });
  const kindEnum = z.enum(['category', 'author']);
  const confirm = z.boolean().default(false);
  return [
    {
      name: 'list_blogs',
      description: describe('list_blogs', 'List the sub-account\'s blog sites (Sites → Blogs; GET /funnels/funnel/blog/list/) with the post totals (GET /blogs/posts/metrics) — risk: read. Reads only.'),
      inputSchema: schema({ locationId: z.string() }),
      capabilities: [
        SITE_LIST,
        { method: 'GET', path: '/blogs/posts/metrics', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const gw = gwFor(args, h);
        const { rows: sites, error } = await listSites(gw, args.locationId); if (error) return error;
        const m = await gw.call('GET', `/blogs/posts/metrics?locationId=${args.locationId}`);
        return ok({ count: sites.length, sites: sites.map((s) => ({ id: idOf(s), name: s.name, url: s.url, domainId: s.domainId })), metrics: m.ok ? (m.json?.data ?? m.json) : null });
      }, args),
    },
    {
      name: 'list_blog_posts',
      description: describe('list_blog_posts', 'List every post of one blog site (GET /blogs/posts/all, paged at 5 until the count) — risk: read. Refuses a blogId that is not one of the sub-account\'s sites. Archived posts can be missing from this list; read them with get_blog_post.'),
      inputSchema: schema({ locationId: z.string(), blogId: z.string() }),
      capabilities: [SITE_LIST, { method: 'GET', path: '/blogs/posts/all', origin: SERVICES }],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'blogId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const offSite = await siteRefusal(gw, args.locationId, args.blogId); if (offSite) return offSite;
        const { rows, error } = await listPosts(gw, args.locationId, args.blogId);
        if (error) return error;
        return ok({ count: rows.length, posts: rows.map(postRow) });
      }, args),
    },
    {
      name: 'get_blog_post',
      description: describe('get_blog_post', 'Read one blog post by id (GET /blogs/posts/{id}), optionally with its saved versions (GET /blogs/posts/versions) — risk: read. Refuses a post whose read names another sub-account.'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), versions: z.boolean().default(false) }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        { method: 'GET', path: '/blogs/posts/versions', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const { post, missing, error } = await readPost(gw, args.locationId, args.postId);
        if (error) return error;
        if (missing) return fail(CODES.VALIDATION_FAILED, 'no post with that id (404)', 'Check the id with list_blog_posts.');
        let versions;
        if (args.versions) {
          const v = await gw.call('GET', `/blogs/posts/versions?postId=${args.postId}&locationId=${args.locationId}`);
          if (!v.ok) return fromHttp(v.status, v.json);
          versions = (v.json?.versions ?? []).map((x) => ({ id: idOf(x), title: x.title, isActive: x.isActive, isAutoSave: x.isAutoSave, updatedAt: x.updatedAt }));
        }
        return ok({ post, versions });
      }, args),
    },
    {
      name: 'list_blog_taxonomy',
      description: describe('list_blog_taxonomy', 'List the sub-account\'s blog categories or authors (GET /blogs/categories or /blogs/authors, paged at 5 until the count) — risk: read.'),
      inputSchema: schema({ locationId: z.string(), kind: kindEnum }),
      capabilities: [
        { method: 'GET', path: '/blogs/categories', origin: SERVICES },
        { method: 'GET', path: '/blogs/authors', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args); if (bad) return bad;
        const { rows, error } = await listTax(gwFor(args, h), args.locationId, args.kind);
        if (error) return error;
        return ok({ kind: args.kind, count: rows.length, rows: rows.map((r) => taxRow(args.kind, r)) });
      }, args),
    },
    {
      name: 'upsert_blog_taxonomy',
      description: describe('upsert_blog_taxonomy', 'Create or edit one blog category or author. Create: POST /blogs/categories {label, urlSlug, locationId} or POST /blogs/authors {name, locationId}. Edit (with id + expectedName): PUT /blogs/{kind}/{id} with the stored row plus the changes; canonicalLink goes through POST /blogs/{kind}/update-canonical with asset as a one-row array — risk: write. Edit refuses a row that does not name this sub-account. Preview unless confirm. Reads the list back on a separate request.'),
      inputSchema: schema({ locationId: z.string(), kind: kindEnum, id: z.string().optional(), expectedName: z.string().optional(), name: z.string().min(1).max(200).optional(), urlSlug: z.string().regex(SLUG).optional(), description: z.string().max(2000).optional(), canonicalLink: z.string().url().optional(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/categories', origin: SERVICES },
        { method: 'GET', path: '/blogs/authors', origin: SERVICES },
        { method: 'POST', path: '/blogs/categories', origin: SERVICES },
        { method: 'POST', path: '/blogs/authors', origin: SERVICES },
        { method: 'PUT', path: '/blogs/categories/{id}', origin: SERVICES },
        { method: 'PUT', path: '/blogs/authors/{id}', origin: SERVICES },
        { method: 'POST', path: '/blogs/categories/update-canonical', origin: SERVICES },
        { method: 'POST', path: '/blogs/authors/update-canonical', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'id'); if (bad) return bad;
        const K = KINDS[args.kind]; const nameOf = (r) => r[K.nameKey];
        const gw = gwFor(args, h);
        const pre = await listTax(gw, args.locationId, args.kind); if (pre.error) return pre.error;
        if (!args.id) {
          if (!args.name) return fail(CODES.VALIDATION_FAILED, 'name is required to create', 'Pass name (the label for a category).');
          if (pre.rows.some((r) => nameOf(r) === args.name)) return fail(CODES.VALIDATION_FAILED, 'a row with that name already exists', 'Pass its id and expectedName to edit it.');
          const body = args.kind === 'category'
            ? { label: args.name, urlSlug: args.urlSlug ?? slugOf(args.name), locationId: args.locationId }
            : { name: args.name, locationId: args.locationId };
          if (!args.confirm) return ok({ preview: true, body, note: 'Preview only, nothing sent. Confirm to create and read back.' });
          const c = await gw.call('POST', `/blogs/${K.path}`, body);
          if (!c.ok) return fromHttp(c.status, c.json);
          const post = await listTax(gw, args.locationId, args.kind); if (post.error) return post.error;
          const hits = post.rows.filter((r) => nameOf(r) === args.name);
          return ok({ outcome: hits.length === 1 ? 'created' : 'unconfirmed', row: hits.length === 1 ? taxRow(args.kind, hits[0]) : null, httpStatus: c.status });
        }
        if (args.expectedName === undefined) return fail(CODES.VALIDATION_FAILED, 'expectedName is required to edit', 'Pass the stored name from list_blog_taxonomy.');
        const why = proveTarget(pre.rows, args.id, args.expectedName, nameOf, args.locationId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check with list_blog_taxonomy.');
        const before = pre.rows.find((r) => idOf(r) === args.id);
        const changes = {};
        if (args.name !== undefined) changes[K.nameKey] = args.name;
        if (args.urlSlug !== undefined) changes.urlSlug = args.urlSlug;
        if (args.description !== undefined) changes.description = args.description;
        if (!Object.keys(changes).length && args.canonicalLink === undefined) return fail(CODES.VALIDATION_FAILED, 'nothing to change', 'Pass name, urlSlug, description or canonicalLink.');
        const { _id, createdAt, updatedAt, ...row } = before;
        const putBody = { ...row, ...changes, locationId: args.locationId };
        const canonBody = { asset: [{ ...before, ...changes, canonicalLink: args.canonicalLink }], locationId: args.locationId };
        if (!args.confirm) return ok({ preview: true, before: taxRow(args.kind, before), put: Object.keys(changes).length ? putBody : null, canonical: args.canonicalLink !== undefined ? canonBody : null, note: 'Preview only: one read, no write.' });
        const save = leavingOut(gw, { read: before, named: [...Object.keys(changes), 'locationId'] });
        if (Object.keys(changes).length) { const p = await save.gw.call('PUT', `/blogs/${K.path}/${args.id}`, putBody); if (!p.ok) return fromHttp(p.status, p.json); }
        if (args.canonicalLink !== undefined) { const c = await gw.call('POST', `/blogs/${K.path}/update-canonical`, canonBody); if (!c.ok) return fromHttp(c.status, c.json); }
        const post = await listTax(gw, args.locationId, args.kind); if (post.error) return post.error;
        const after = post.rows.find((r) => idOf(r) === args.id);
        const applied = !!after && Object.entries(changes).every(([k, v]) => after[k] === v) && (args.canonicalLink === undefined || after.canonicalLink === args.canonicalLink);
        return ok({ outcome: applied ? 'applied' : 'not-applied', before: taxRow(args.kind, before), after: after ? taxRow(args.kind, after) : null, applied, ...(after ? save.said(after) : {}) });
      }, args),
    },
    {
      name: 'delete_blog_taxonomy',
      description: describe('delete_blog_taxonomy', 'Delete one blog category or author (DELETE /blogs/{kind}/{id}) — risk: destructive. Refuses unless a fresh paged list shows exactly that id with expectedName, the row names this sub-account, and that name is listed once. Needs confirm. Re-lists after: the id must be gone.'),
      inputSchema: schema({ locationId: z.string(), kind: kindEnum, id: z.string(), expectedName: z.string(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/categories', origin: SERVICES },
        { method: 'GET', path: '/blogs/authors', origin: SERVICES },
        { method: 'DELETE', path: '/blogs/categories/{id}', origin: SERVICES },
        { method: 'DELETE', path: '/blogs/authors/{id}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'id'); if (bad) return bad;
        const K = KINDS[args.kind]; const nameOf = (r) => r[K.nameKey];
        const gw = gwFor(args, h);
        const pre = await listTax(gw, args.locationId, args.kind); if (pre.error) return pre.error;
        const why = proveTarget(pre.rows, args.id, args.expectedName, nameOf, args.locationId);
        if (why) return fail(CODES.VALIDATION_FAILED, `refused: ${why}`, 'Nothing was sent. Check with list_blog_taxonomy.');
        if (!args.confirm) return ok({ preview: true, target: taxRow(args.kind, pre.rows.find((r) => idOf(r) === args.id)), note: 'Preview only. Confirm to delete.' });
        const d = await gw.call('DELETE', `/blogs/${K.path}/${args.id}?locationId=${args.locationId}`);
        if (!d.ok) return fromHttp(d.status, d.json);
        const post = await listTax(gw, args.locationId, args.kind); if (post.error) return post.error;
        const gone = !post.rows.some((r) => idOf(r) === args.id);
        return ok({ outcome: gone ? 'deleted' : 'still-listed', gone, httpStatus: d.status });
      }, args),
    },
    {
      name: 'delete_blog_post',
      description: describe('delete_blog_post', 'Delete one blog post (DELETE /blogs/posts/{locationId}/{id}; it goes to the trash) — risk: destructive. Refuses unless a fresh read by id shows this sub-account\'s post on one of its blog sites, titled expectedName, and the site\'s paged list holds that title at most once. Needs confirm. Reads back: the id must be gone from the list and the read by id 404.'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), expectedName: z.string(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        { method: 'GET', path: '/blogs/posts/all', origin: SERVICES },
        SITE_LIST,
        { method: 'DELETE', path: '/blogs/posts/{locationId}/{postId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await provePost(gw, args); if (pre.refusal) return pre.refusal;
        const list = await listPosts(gw, args.locationId, pre.post.blogId); if (list.error) return list.error;
        const others = list.rows.filter((r) => r.title === args.expectedName && idOf(r) !== args.postId);
        if (others.length) return fail(CODES.VALIDATION_FAILED, 'refused: that title is on another post too', 'Nothing was sent.');
        if (!args.confirm) return ok({ preview: true, target: postRow(pre.post), note: 'Preview only. Confirm to delete.' });
        const d = await gw.call('DELETE', `/blogs/posts/${args.locationId}/${args.postId}`);
        if (!d.ok) return fromHttp(d.status, d.json);
        const post = await listPosts(gw, args.locationId, pre.post.blogId); if (post.error) return post.error;
        const again = await readPost(gw, args.locationId, args.postId); if (again.error) return again.error;
        const gone = !post.rows.some((r) => idOf(r) === args.postId) && !!again.missing;
        return ok({ outcome: gone ? 'deleted' : 'still-present', gone, httpStatus: d.status });
      }, args),
    },
    {
      name: 'create_blog_post',
      description: describe('create_blog_post', 'Create one DRAFT blog post on a blog site (POST /blogs/posts {title, locationId, blogId, status: "DRAFT", rawHTML, urlSlug}) — risk: write. Refuses a blogId that is not one of the sub-account\'s sites. Preview unless confirm. Takes the id from an exact-title re-list on a separate request.'),
      inputSchema: schema({ locationId: z.string(), blogId: z.string(), title: z.string().min(1).max(300), rawHTML: z.string().max(500000).default(''), urlSlug: z.string().regex(SLUG).optional(), confirm }),
      capabilities: [
        SITE_LIST,
        { method: 'GET', path: '/blogs/posts/all', origin: SERVICES },
        { method: 'POST', path: '/blogs/posts', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'blogId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const offSite = await siteRefusal(gw, args.locationId, args.blogId); if (offSite) return offSite;
        const pre = await listPosts(gw, args.locationId, args.blogId); if (pre.error) return pre.error;
        if (pre.rows.some((r) => r.title === args.title)) return fail(CODES.VALIDATION_FAILED, 'a post with that title already exists on this site', 'Pick a unique title, or edit that post.');
        const body = { title: args.title, locationId: args.locationId, blogId: args.blogId, status: 'DRAFT', rawHTML: args.rawHTML ?? '', urlSlug: args.urlSlug ?? slugOf(args.title) };
        if (!args.confirm) return ok({ preview: true, body: { ...body, rawHTML: `${body.rawHTML.length} chars` }, note: 'Preview only, nothing sent. Confirm to create and read back.' });
        const c = await gw.call('POST', '/blogs/posts', body);
        if (!c.ok) return fromHttp(c.status, c.json);
        const post = await listPosts(gw, args.locationId, args.blogId); if (post.error) return post.error;
        const hits = post.rows.filter((r) => r.title === args.title);
        return ok({ outcome: hits.length === 1 ? 'created' : 'unconfirmed', post: hits.length === 1 ? postRow(hits[0]) : null, httpStatus: c.status });
      }, args),
    },
    {
      name: 'update_blog_post',
      description: describe('update_blog_post', 'Edit a blog post\'s title, body or slug (PUT /blogs/posts/{id} with the editor\'s whole body: the read minus server keys, isAutoSave false) — risk: write. Refuses unless the read by id shows this sub-account\'s post on one of its blog sites, titled expectedName. Preview unless confirm. Reads back by id: before, after and applied. SEO, custom code, cover image and category/author assignment are not offered (uncited keys answered 422).'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), expectedName: z.string(), title: z.string().min(1).max(300).optional(), rawHTML: z.string().max(500000).optional(), urlSlug: z.string().regex(SLUG).optional(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        SITE_LIST,
        { method: 'PUT', path: '/blogs/posts/{postId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        const changes = {};
        for (const k of ['title', 'rawHTML', 'urlSlug']) if (args[k] !== undefined) changes[k] = args[k];
        if (!Object.keys(changes).length) return fail(CODES.VALIDATION_FAILED, 'nothing to change', 'Pass title, rawHTML or urlSlug.');
        return putPost(gwFor(args, h), args, changes);
      }, args),
    },
    {
      name: 'publish_blog_post',
      description: describe('publish_blog_post', 'Publish, schedule or unpublish one blog post (the editor PUT /blogs/posts/{id} with status PUBLISHED, SCHEDULED + scheduledAt, or DRAFT; publishedAt is the time of the plan, 15 minutes from now or later) — risk: write; publishing makes the post public, and any published workflow with a blog-post trigger on the sub-account can fire. Refuses unless the read by id shows this sub-account\'s post on one of its blog sites, titled expectedName. Preview unless confirm. Reads back by id. The public page itself is not checked.'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), expectedName: z.string(), action: z.enum(['publish', 'schedule', 'unpublish']), publishedAt: z.string().datetime().optional(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        SITE_LIST,
        { method: 'PUT', path: '/blogs/posts/{postId}', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        if (args.action === 'schedule' && !args.publishedAt) return fail(CODES.VALIDATION_FAILED, 'publishedAt is required to schedule', 'Pass an ISO time in the future.');
        if (args.action === 'schedule' && Date.parse(args.publishedAt) <= Date.now()) return fail(CODES.VALIDATION_FAILED, 'publishedAt must be in the future', 'Use publish to go live now.');
        if (args.action === 'schedule' && Date.parse(args.publishedAt) < Date.now() + 15 * 60_000) return fail(CODES.VALIDATION_FAILED, 'HighLevel wants the time of a planned post to be 15 minutes from now or later', 'Give a later time, or use publish to go live now.');
        const status = { publish: 'PUBLISHED', schedule: 'SCHEDULED', unpublish: 'DRAFT' }[args.action];
        // Since 2026-12-25 HighLevel refuses a plan without `scheduledAt` (422, run p12-9tpx). Its own app sends that field without milliseconds, and an empty text for a post that is not planned (blogs app 113).
        const changes = { status, scheduledAt: args.action === 'schedule' ? new Date(args.publishedAt).toISOString().replace(/\.\d{3}Z$/, 'Z') : '' };
        return putPost(gwFor(args, h), args, changes);
      }, args),
    },
    {
      name: 'duplicate_blog_post',
      description: describe('duplicate_blog_post', 'Duplicate one blog post (POST /blogs/posts/duplicate {postId, locationId}; the copy is titled "<title> - Copy") — risk: write. Refuses unless the read by id shows this sub-account\'s post on one of its blog sites, titled expectedName. Preview unless confirm. Re-lists the site after and returns the new copy.'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), expectedName: z.string(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        { method: 'GET', path: '/blogs/posts/all', origin: SERVICES },
        SITE_LIST,
        { method: 'POST', path: '/blogs/posts/duplicate', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await provePost(gw, args); if (pre.refusal) return pre.refusal;
        const before = await listPosts(gw, args.locationId, pre.post.blogId); if (before.error) return before.error;
        if (!args.confirm) return ok({ preview: true, source: postRow(pre.post), note: 'Preview only. Confirm to duplicate.' });
        const d = await gw.call('POST', '/blogs/posts/duplicate', { postId: args.postId, locationId: args.locationId });
        if (!d.ok) return fromHttp(d.status, d.json);
        const after = await listPosts(gw, args.locationId, pre.post.blogId); if (after.error) return after.error;
        const seen = new Set(before.rows.map(idOf));
        const fresh = after.rows.filter((r) => !seen.has(idOf(r)));
        return ok({ outcome: fresh.length === 1 ? 'duplicated' : 'unconfirmed', copy: fresh.length === 1 ? postRow(fresh[0]) : null, httpStatus: d.status });
      }, args),
    },
    {
      name: 'archive_blog_post',
      description: describe('archive_blog_post', 'Archive one blog post (POST /blogs/posts/archive {postId, locationId, status}; sets archived, keeps status; an archived post can drop out of the list) — risk: write. Refuses unless the read by id shows this sub-account\'s post on one of its blog sites, titled expectedName. Preview unless confirm. Reads back by id: archived must be true.'),
      inputSchema: schema({ locationId: z.string(), postId: z.string(), expectedName: z.string(), confirm }),
      capabilities: [
        { method: 'GET', path: '/blogs/posts/{postId}', origin: SERVICES },
        SITE_LIST,
        { method: 'POST', path: '/blogs/posts/archive', origin: SERVICES },
      ],
      handler: async (args, h) => guard(async () => {
        const bad = checkIds(args, 'postId'); if (bad) return bad;
        const gw = gwFor(args, h);
        const pre = await provePost(gw, args); if (pre.refusal) return pre.refusal;
        if (pre.post.archived === true) return ok({ outcome: 'no-change', post: postRow(pre.post) });
        const body = { postId: args.postId, locationId: args.locationId, status: pre.post.status };
        if (!args.confirm) return ok({ preview: true, before: postRow(pre.post), body, note: 'Preview only. Confirm to archive.' });
        const a = await gw.call('POST', '/blogs/posts/archive', body);
        if (!a.ok) return fromHttp(a.status, a.json);
        const again = await readPost(gw, args.locationId, args.postId); if (again.error) return again.error;
        const applied = !!again.post && again.post.archived === true;
        return ok({ outcome: applied ? 'archived' : 'not-applied', before: postRow(pre.post), after: again.post ? postRow(again.post) : null, applied });
      }, args),
    },
  ];
}
