import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
// w7: these cases preview and publish in one process. The minimum age (20 s, a same-turn refusal) is lowered for them.
setPublishMinAgeForTests(0);
// The publish path on build_funnel_page, and the publish STATE it reports on every run.
//
// Why the state matters enough to test: the public renderer serves the newest `live` version if a
// page has one, and falls back to the newest draft if the page has NEVER been published
// (funnels/40-rules rule 27, proven live 2026-09-10; a NEW page was measured 2026-09-29 getting its first version
// promoted to live by its second save, rule 42). So an unpublished page shows every autosave
// publicly within seconds — and the first publish silently inverts that, pinning the page and
// leaving every later write invisible with a 201 on each one. These tests pin both regimes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');

const SECTION = {
  background: '#fff',
  columns: [{ widthPct: 100, elements: [{ meta: 'heading', html: 'Hello', tag: 'h1' }] }],
};
const base = { locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', sections: [SECTION], confirm: true };

// updated_at is a Firestore {_seconds,_nanoseconds} object, not a string — mirror the real shape.
const v = (id, pageType, secs) => ({ version_id: id, pageType, updated_at: { _seconds: secs, _nanoseconds: 0 } });

// bl-946: a confirmed publish is two calls: the first returns the token; the second presents it.
const pubHandler = async (args, dependencies) => {
  const first = await tool.handler(args, dependencies);
  if (!first.data?.confirmationToken) return first;
  return tool.handler({ ...args, confirmationToken: first.data.confirmationToken }, dependencies);
};

const row = (typeId, path, publishStatus) => ({ _id: path, typeId, path, publishStatus });
const OPEN = [row('S1', '/x', 'live'), row('P1', '/x-page', 'live')];
// versionsFn is called fresh each time so a test can change the answer after the publish write.
const deps = ({ versions = [], uid = 'USER1', calls = [], publishStatus = 201, sections = null, lookups: listed = OPEN, funnel: found, naps = [] }) => ({
  state: {}, sleep: async (ms) => { naps.push(ms); },
  makeGw: () => ({
    uid,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.startsWith('/funnels/builder/autosave/')) return { ok: true, status: 201, json: { ok: true } };
      if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { _id: 'P1', locationId: 'LOC', funnelId: 'F1', meta: { title: 'Kept title', description: 'Kept description', language: 'en' } } };
      // A function gets the number of the read, so that a list can be late.
      const nth = (x) => (typeof x === 'function' ? x(calls.filter((c) => c.path.split('?')[0] === path.split('?')[0]).length) : x);
      const lookups = nth(listed); const funnel = nth(found);
      if (path.startsWith('/funnels/lookup/list')) return lookups ? { ok: true, status: 200, json: Array.isArray(lookups) ? { data: lookups } : lookups } : { ok: false, status: 503, json: null };
      if (path.startsWith('/funnels/funnel/fetch/') && funnel !== undefined) return funnel ? { ok: true, status: 200, json: { data: funnel } } : { ok: false, status: 503, json: null };
      if (path.startsWith('/funnels/builder/page/data')) {
        return { ok: true, status: 200, json: { sections: sections ?? lastSent(calls) } };
      }
      if (path.startsWith('/funnels/builder/get-versions')) {
        // The first row is the version that the autosave mints: it is not in the list before the autosave.
        const rows = typeof versions === 'function' ? versions(calls) : versions;
        return { ok: true, status: 200, json: calls.some((c) => c.path.startsWith('/funnels/builder/autosave/')) ? rows : rows.slice(1) };
      }
      if (path === '/funnels/builder/publish-version') {
        return { ok: publishStatus < 400, status: publishStatus, json: { status: true } };
      }
      throw new Error(`unexpected call ${method} ${path}`);
    },
  }),
});
// echo back exactly the sections the autosave sent, so read-back verification passes by default
const lastSent = (calls) => {
  const save = [...calls].reverse().find((c) => c.path.startsWith('/funnels/builder/autosave/'));
  return (save?.body?.pageData?.sections ?? []).map((s) => ({ id: s.id }));
};

test('publish is opt-in: the default run sends no publish-version call', async () => {
  const calls = [];
  const res = await tool.handler({ ...base }, deps({ versions: [v('a', 'draft', 100)], calls }));
  assert.equal(res.ok, true);
  assert.ok(!calls.some((c) => c.path === '/funnels/builder/publish-version'),
    'a caller who did not ask to publish must never publish — it is outward-facing');
  assert.equal(res.data.published, undefined);
});

// A published version is not a public page: "published" and "verified" stand only when a read shows an open address.
const HIDDEN = [row('S1', '/x', 'unpublished'), row('P1', '/x-page', 'unpublished')];
const asPublished = (lookups, more) => pubHandler({ ...base, publish: true, ...more }, deps({ versions: (calls) => [v('new', calls.some((c) => c.path === '/funnels/builder/publish-version') ? 'live' : 'draft', 900), v('old', 'draft', 100)], lookups }));
const firstWords = (r) => JSON.stringify(r.data);
test('publish:true on a hidden page: not called published or verified, and the first sentence says that nobody can open it yet and names the call', async () => {
  const r = await asPublished(HIDDEN); assert.equal(r.ok, true, JSON.stringify(r));
  assert.match(firstWords(r), /^\{"publicState":\{"note":"Hidden: nobody can open \/x, \/x-page yet\. To open the page: edit_funnel \{.*publish-page/);
  assert.match(r.data.publicState.note, /"op":"publish-page","pageId":"P1"/); assert.equal(r.data.publicState.hidden, true); assert.equal(r.data.publicState.liveVersion, 'new');
  for (const key of ['published', 'willPublish', 'note']) assert.equal(key in r.data, false, key);
  assert.doesNotMatch(JSON.stringify(r), /Verified|visible to the public/);
  assert.match(r.data.publishState.servingNote, /^Nobody can open the page yet.*When it is open, the public URL serves version new, the one this call published/);
});

const reads = (calls, part) => calls.filter((c) => c.path.startsWith(part)).length;
const LIST = '/funnels/lookup/list'; const FUNNEL = '/funnels/funnel/fetch/';
const withDomain = { _id: 'F1', domainId: 'D1', steps: [{ id: 'S1', name: 'Step', pages: ['P1'] }] };
/** A draft save: what it answers, how often it read the addresses and the funnel, and how long it waited. */
const look = async (lookups, funnel) => {
  const calls = []; const naps = []; const r = await tool.handler({ ...base }, deps({ versions: [v('new', 'live', 900)], calls, naps, lookups, funnel }));
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); return { state: r.data.publicState, lists: reads(calls, LIST), funnels: reads(calls, FUNNEL), waited: naps.reduce((a, b) => a + b, 0) };
};

test('the address cannot be read: not called published either', async () => {
  for (const lookups of [null, { odd: true }]) {
    const unknown = await asPublished(lookups); assert.equal(unknown.ok, true); assert.equal('published' in unknown.data, false); assert.equal(unknown.data.publicState.hidden, null);
    assert.match(unknown.data.publicState.note, /^It is not known if people can open the page: its addresses could not be read.*get_funnel.*lookups/s); assert.match(unknown.data.publishState.servingNote, /^It is not known if people can open the page.*If they can, the public URL serves version new/);
  }
});

test('HighLevel lists the address of an open page late: it reads again, and says published', async () => {
  const other = row('S9', '/other', 'live'); const step = row('S1', '/x', 'unpublished');
  for (const late of [[[]], [[other], [other]], [[step]], [[step], null], [null]]) {
    const r = await asPublished((n) => (n <= late.length ? late[n - 1] : OPEN), { }); assert.equal(r.ok, true);
    assert.equal(r.data.published?.verified, true, JSON.stringify([late, r.data.publicState])); assert.equal('publicState' in r.data, false); assert.match(r.data.publishState.servingNote, /^Verified/);
  }
});

test('an open page costs one read of the addresses, no read of the funnel and no wait', async () => {
  assert.deepEqual(await look(OPEN), { state: undefined, lists: 1, funnels: 0, waited: 0 });
});

test('hidden only when two reads in a row show it; another list or a failed read between them is not in a row', async () => {
  const [step, page] = HIDDEN; const seen = (lists) => look((n) => lists[n - 1]);
  const two = await seen([HIDDEN, [page, step]]); assert.equal(two.state.hidden, true); assert.equal(two.lists, 2); assert.ok(two.waited <= 1500);
  const second = row('P1', '/x-2', 'unpublished'); assert.equal((await seen([[page, second], [second, page]])).lists, 2, 'the order of the list is no difference');
  const grown = await seen([[step], HIDDEN, HIDDEN]); assert.equal(grown.state.hidden, true); assert.match(grown.state.note, /nobody can open \/x, \/x-page yet/);
  for (const lists of [[HIDDEN, null, HIDDEN], [[step], HIDDEN, [step]], [null, null, HIDDEN]]) {
    const r = await seen(lists); assert.equal(r.state.hidden, null, JSON.stringify(lists)); assert.equal(r.lists, 3); assert.ok(r.waited <= 1500); assert.match(r.state.note, /not known.*did not show the same addresses twice in a row.*in a minute/s);
  }
});

test('no address is listed: not known, with the read to do in a minute; the domain is named only for a funnel that has none', async () => {
  const none = await asPublished([row('S9', '/other', 'live')]); assert.equal(none.ok, true); assert.equal('published' in none.data, false); assert.equal(none.data.publicState.liveVersion, 'new');
  assert.match(firstWords(none), /^\{"publicState":\{"note":"It is not known if people can open the page: HighLevel lists no address for it/); assert.doesNotMatch(JSON.stringify(none), /[Nn]obody can open/);
  for (const [lists, funnel] of [[[], withDomain], [[], null], [[row('S9', '/other', 'live')], { ...withDomain, domainId: '' }]]) {
    const r = await look(lists, funnel); assert.equal(r.state.hidden, null); assert.equal(r.lists, 3); assert.ok(r.waited <= 1500);
    assert.match(r.state.note, /get_funnel \{.*"view":"lookups"\} in a minute/); assert.doesNotMatch(r.state.note, /domain/, JSON.stringify(funnel));
  }
  const bare = await look([], { ...withDomain, domainId: '' }); assert.equal(bare.state.hidden, null); assert.match(bare.state.note, /its funnel has no domain.*edit_funnel \{.*"op":"settings".*"domainId"/);
});

test('the funnel shows the new page on its step late: the open address of the step is not called another page\'s', async () => {
  const open = [row('S1', '/x', 'live')]; const early = { ...withDomain, steps: [{ id: 'S1', name: 'Step', pages: [] }] };
  assert.equal((await look(open, (n) => (n === 1 ? early : withDomain))).state, undefined);
  assert.equal((await look(open, early)).state.hidden, null);
  assert.equal((await look([...open, row('P1', '/x-page', 'unpublished')], early)).state.hidden, null, 'the open step can show this page');
});

test('publish:true on a page with an open address: published and verified, and no word about hidden', async () => {
  for (const lookups of [[row('S1', '/x', null), row('P1', '/x-page', 'live')], [row('S1', '/x', 'unpublished'), row('P1', '/x-page', null)]]) {
    const r = await asPublished(lookups); assert.equal(r.ok, true); assert.equal(r.data.published.verified, true); assert.equal('publicState' in r.data, false);
    assert.match(r.data.publishState.servingNote, /^Verified after this call's publish/);
  }
});

test('only the address of the step is open: it shows the first page of the step, and not a second one', async () => {
  const rows = [row('S1', '/x', 'live'), row('P1', '/x-b', 'unpublished')];
  for (const [pages, open] of [[['P1', 'P0'], true], [['P0', 'P1'], false], [null, null]]) {
    const d = deps({ versions: [v('new', 'draft', 900)], lookups: rows, funnel: pages && { _id: 'F1', steps: [{ id: 'S1', name: 'Step', pages }] } });
    const r = await tool.handler({ ...base }, d); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400));
    assert.equal(r.data.publicState?.hidden, open === null ? null : open ? undefined : true, String(pages)); if (open === false) assert.match(r.data.publicState.note, /nobody can open \/x-b yet/);
  }
});

test('a draft on a hidden page: the answer does not say that the public URL serves it', async () => {
  for (const [versions, serves] of [[[v('a', 'draft', 100)], /When it is open, the public URL serves the draft this call just wrote/], [[v('a', 'draft', 200), v('b', 'live', 100)], /When it is open, the public URL serves the published version, NOT the draft/]]) {
    const r = await tool.handler({ ...base }, deps({ versions, lookups: HIDDEN })); assert.equal(r.ok, true);
    assert.match(firstWords(r), /^\{"publicState":\{"note":"Hidden: /); assert.match(r.data.publishState.servingNote, /^Nobody can open the page yet/); assert.match(r.data.publishState.servingNote, serves);
  }
});

test('a publish that fails, or a page that is not stored, on a hidden page: the failure says who can open it, and never "saved" for a page that is not', async () => {
  const refused = await pubHandler({ ...base, publish: true }, deps({ versions: [v('new', 'draft', 900)], lookups: HIDDEN, publishStatus: 422 })); assert.equal(refused.ok, false);
  const lost = await pubHandler({ ...base, publish: true }, deps({ versions: [v('new', 'draft', 900)], lookups: HIDDEN, sections: [] })); assert.equal(lost.ok, false);
  const draft = await tool.handler({ ...base }, deps({ versions: [v('new', 'draft', 900)], lookups: HIDDEN, sections: [] })); assert.equal(draft.data.stored, false);
  const noUser = await pubHandler({ ...base, publish: true }, deps({ versions: [v('new', 'draft', 900)], lookups: HIDDEN, uid: ' ' })); assert.equal(noUser.ok, false);
  for (const r of [refused, lost, draft, noUser]) { assert.match(r.data.publicState.note, /^Hidden: nobody can open/); assert.doesNotMatch(r.data.publicState.note, /saved/); assert.match(r.data.publishState.servingNote, /^Nobody can open/); }
});

test('verifyUrl on a hidden page: one request, and the note names the cause', async () => {
  const prevFetch = globalThis.fetch; let asked = 0;
  globalThis.fetch = async () => { asked += 1; return { status: 404, text: async () => 'not found' }; };
  try {
    const r = await asPublished(HIDDEN, { verifyUrl: 'https://example.com/x' });
    assert.equal(asked, 1); assert.deepEqual(r.data.render.codes, [404]); assert.equal(r.data.render.allNodesPresent, false);
    assert.match(r.data.render.note, /^Nobody can open the page yet, so this URL cannot show it/); assert.doesNotMatch(r.data.render.measures, /^this write/);
  } finally { globalThis.fetch = prevFetch; }
});

test('verifyUrl on a hidden page finds the text: the preview address shows it, visitors still do not', async () => {
  const prevFetch = globalThis.fetch; const d = deps({ versions: [v('a', 'draft', 100)], lookups: HIDDEN, calls: (globalThis.__sent = []) });
  globalThis.fetch = async () => ({ status: 200, text: async () => JSON.stringify(globalThis.__sent.filter((c) => c.path.startsWith('/funnels/builder/autosave/')).flatMap((c) => c.body.pageData.sections.flatMap((s) => s.elements.map((e) => `c${e.id}`)))) });
  try {
    const r = await tool.handler({ ...base, verifyUrl: 'https://example.com/preview/P1' }, d);
    assert.equal(r.data.render.allNodesPresent, true); assert.match(r.data.render.note, /every node id appears.*[Vv]isitors cannot open the page yet/);
  } finally { globalThis.fetch = prevFetch; delete globalThis.__sent; }
});

test('an UNPUBLISHED page reports the draft-fallback regime, and no stale warning', async () => {
  const res = await tool.handler({ ...base }, deps({ versions: [v('a', 'draft', 100)] }));
  assert.equal(res.data.publishState.pinned, false);
  assert.equal(res.data.publishState.draftsSincePublish, null);
  assert.match(res.data.publishState.servingNote, /never been published/);
  assert.equal(res.data.warning, undefined);
});

test('a PINNED page warns that this write is invisible, and counts the stacked drafts', async () => {
  const versions = [v('new', 'draft', 900), v('mid', 'draft', 500), v('old', 'live', 100)];
  const res = await tool.handler({ ...base }, deps({ versions }));
  assert.equal(res.data.publishState.pinned, true);
  assert.equal(res.data.publishState.draftsSincePublish, 2, 'two drafts sit ahead of the live version');
  assert.equal(res.data.publishState.staleBySeconds, 800, 'newest draft 900 minus pinned 100');
  assert.match(res.data.warning, /NOT visible at the public URL/);
});

test('on a pinned page a verifyUrl fetch is labelled as measuring the PUBLISHED version', async () => {
  const prevFetch = globalThis.fetch;
  const calls = [];
  // Serve HTML containing every node-id marker the tool actually wrote, so the poll succeeds on the
  // FIRST request. The label under test is independent of whether the markers were found, and a
  // miss walks the full 6 x 2s retry ladder — 12s, tripling this suite's runtime on its own.
  globalThis.fetch = async () => {
    const sent = [...calls].reverse().find((c) => c.path.startsWith('/funnels/builder/autosave/'));
    const ids = (sent?.body?.pageData?.sections ?? [])
      .flatMap((sec) => (sec.elements ?? []).filter((e) => e.type === 'element').map((e) => `c${e.id}`));
    return { status: 200, text: async () => `<html>${ids.join(' ')}</html>` };
  };
  try {
    const versions = [v('new', 'draft', 900), v('old', 'live', 100)];
    const res = await tool.handler({ ...base, verifyUrl: 'https://example.com/p' }, deps({ versions, calls }));
    assert.equal(res.data.render.allNodesPresent, true, 'the poll should hit on the first request');
    assert.equal(res.data.render.measures, 'the PUBLISHED version, not this write');
    assert.match(res.data.render.note, /not evidence about your write/);
  } finally { globalThis.fetch = prevFetch; }
});

test('publish:true publishes the version of this save by snake_case version_id and asserts it went live', async () => {
  const calls = [];
  // after the publish write, the same version reads back as live
  const versions = (c) => (c.some((x) => x.path === '/funnels/builder/publish-version')
    ? [v('new', 'live', 900), v('old', 'draft', 100)]
    : [v('new', 'draft', 900), v('old', 'draft', 100)]);
  const res = await pubHandler({ ...base, publish: true }, deps({ versions, calls }));
  assert.equal(res.ok, true);
  const pub = calls.find((c) => c.path === '/funnels/builder/publish-version');
  assert.ok(pub, 'publish-version must be called');
  assert.equal(pub.body.versionId, 'new', 'publishes the version of this save, read from snake_case version_id');
  assert.equal(pub.body.userId, 'USER1', 'userId is required — omitting it 422s');
  assert.equal(res.data.published.verified, true);
  assert.equal(res.data.published.pageType, 'live', 'a published version is stamped live, not published');
});

test('publish REFUSES when the version list has no usable version_id — camelCase is not accepted', async () => {
  const calls = [];
  const res = await pubHandler({ ...base, publish: true },
    deps({ versions: [{ versionId: 'camel', pageType: 'draft' }], calls }));
  assert.equal(res.ok, false);
  assert.ok(!calls.some((c) => c.path === '/funnels/builder/publish-version'),
    'publishing nothing silently is the failure this guard exists to prevent');
  assert.match(res.detail, /The draft IS saved, but nothing was published: the version list does not show the version of this save yet/);
});

test('publish REFUSES on a blank uid rather than sending a 422', async () => {
  const calls = [];
  const res = await pubHandler({ ...base, publish: true },
    deps({ versions: [v('new', 'draft', 900)], uid: '  ', calls }));
  assert.equal(res.ok, false);
  assert.ok(!calls.some((c) => c.path === '/funnels/builder/publish-version'));
  assert.match(res.detail, /no user id/);
});

test('publish REFUSES when the draft read back with sections missing', async () => {
  const calls = [];
  const res = await pubHandler({ ...base, publish: true },
    deps({ versions: [v('new', 'draft', 900)], sections: [], calls }));
  assert.equal(res.ok, false);
  assert.ok(!calls.some((c) => c.path === '/funnels/builder/publish-version'),
    'publishing pins the public page — never pin a write that did not land');
  assert.match(res.detail, /NOT published/);
});

test('publish reports VERIFY_FAILED when the version does not read back as live', async () => {
  const res = await pubHandler({ ...base, publish: true },
    deps({ versions: [v('new', 'draft', 900)] })); // never flips
  assert.equal(res.ok, false);
  assert.match(res.detail, /did not read back as live/);
  assert.equal(res.data.published.verified, false);
});

test('the preview says whether the call will publish, before any write', async () => {
  const quiet = deps({ versions: [] });
  const plain = await tool.handler({ ...base, confirm: false }, quiet);
  assert.equal(plain.ok, false);
  assert.match(plain.data.preview.note, /does not publish/);
  assert.equal(plain.data.preview.willPublish, false);
  const pub = await tool.handler({ ...base, confirm: false, publish: true }, quiet);
  assert.match(pub.data.preview.note, /PUBLISHES/);
  assert.equal(pub.data.preview.willPublish, true);
});

// Rule 31: a version minted without `meta` strips the page's <title> the moment it is published. Every
// compose autosave must carry the record's current meta (measured: the released tool emptied a live title).
test('compose mode carries the page record\'s meta into every autosave, so publish:true keeps the title', async () => {
  const calls = [];
  const versions = (cs) => (cs.some((c) => c.path === '/funnels/builder/publish-version') ? [v('a', 'live', 100)] : [v('a', 'draft', 100)]);
  const res = await pubHandler({ ...base, publish: true }, deps({ versions, calls }));
  assert.equal(res.ok, true);
  const save = calls.find((c) => c.path.startsWith('/funnels/builder/autosave/'));
  assert.equal(save.body.meta?.title, 'Kept title');
  assert.equal(save.body.meta?.description, 'Kept description');
  assert.deepEqual(Object.keys(save.body.meta).sort(), ['canonicalMeta', 'customMeta', 'description', 'imageUrl', 'keywords', 'language', 'author', 'title'].sort());
});

test('edit mode also carries the record\'s meta into its autosave when no seo is passed', async () => {
  const calls = [];
  const node = { id: 'heading-X', type: 'element', meta: 'heading', extra: { text: { value: 'a' } }, styles: {}, child: [] };
  const stored = { sections: [{ id: 'section-X', elements: [node], general: { sectionStyles: '' } }], settings: {}, general: {} };
  const d = {
    state: {},
    makeGw: () => ({ uid: 'USER1', call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: { steps: [{ id: 'S1', name: 'Step one', pages: ['P1'] }] } };
      if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { _id: 'P1', locationId: 'LOC', funnelId: 'F1', meta: { title: 'Kept title', language: 'en' } } };
      if (path.startsWith('/funnels/builder/page/data')) {
        const save = [...calls].reverse().find((c) => c.path.startsWith('/funnels/builder/autosave/'));
        return { ok: true, status: 200, json: save ? save.body.pageData : stored };
      }
      if (path.startsWith('/funnels/builder/autosave/')) return { ok: true, status: 201, json: {} };
      throw new Error(`unexpected call ${method} ${path}`);
    } }),
  };
  const res = await tool.handler({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Step one', confirm: true,
    edits: [{ op: 'set', nodeId: 'heading-X', extra: { text: { value: 'b' } } }] }, d);
  assert.equal(res.ok, true, JSON.stringify(res));
  const save = calls.find((c) => c.path.startsWith('/funnels/builder/autosave/'));
  assert.equal(save.body.meta?.title, 'Kept title');
  assert.ok(!calls.some((c) => c.path.includes('firestore')), 'no seo → no Firestore write');
});

test('compose publish:true refuses to write at all when the page record cannot be read (it would strip SEO)', async () => {
  const calls = [];
  const d = { state: {}, makeGw: () => ({ uid: 'U', call: async (method, path, body) => { calls.push({ path }); if (path.startsWith('/funnels/page/')) return { ok: false, status: 500, json: {} }; throw new Error(`unexpected ${path}`); } }) };
  const res = await pubHandler({ ...base, publish: true }, d);
  assert.equal(res.ok, false);
  assert.match(res.detail, /strips the page/);
  assert.ok(!calls.some((c) => c.path.startsWith('/funnels/builder/autosave/')), 'nothing written');
});

// 2026-11-18 (repo owner): no outward write waits for a separate yes. confirm:true writes in ONE call, with no token and no wait;
// a call without confirm:true is a preview that writes nothing.
test('2026-11-18: publish:true with confirm:true autosaves and publishes once in one call, with no token', async () => {
  const calls = [];
  const d = deps({ versions: [v('a', 'draft', 100)], calls });
  const res = await tool.handler({ ...base, publish: true }, d);
  assert.notEqual(res.code, 'CONFIRM_REQUIRED', JSON.stringify(res));
  assert.equal(calls.filter((c) => c.path === '/funnels/builder/publish-version').length, 1, 'one call publishes once');
  assert.equal(res.data?.confirmationToken, undefined);
});

// Edit-mode publish (edits or seo with publish:true) follows the same rule: without confirm:true nothing is written.
test('2026-11-18: edit-mode publish (seo with publish:true) without confirm:true writes nothing', async () => {
  const calls = [];
  const base2 = deps({ versions: [v('a', 'draft', 100)], calls });
  const d = { ...base2, makeGw: () => {
    const g = base2.makeGw();
    return { ...g, call: async (m, p, b) => {
      if (m === 'GET' && p.startsWith('/funnels/funnel/fetch/')) { calls.push({ method: m, path: p, body: b }); return { ok: true, status: 200, json: { _id: 'F1', steps: [{ id: 'S1', name: 'Step one', pages: ['P1'] }] } }; }
      if (m === 'GET' && p.startsWith('/funnels/builder/page/data')) { calls.push({ method: m, path: p, body: b }); return { ok: true, status: 200, json: { sections: [{ id: 'section-X', elements: [], general: { sectionStyles: '' } }], settings: {}, general: {} } }; }
      if (m === 'GET' && p.startsWith('/funnels/page/P1')) { calls.push({ method: m, path: p, body: b }); return { ok: true, status: 200, json: { _id: 'P1', locationId: 'LOC', funnelId: 'F1', name: 'Step one', url: 'step-one', meta: { title: 'Kept', language: 'en' } } }; }
      return g.call(m, p, b);
    } };
  } };
  const res = await tool.handler({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Step one', seo: { title: 'T' }, publish: true }, d);
  assert.equal(calls.filter((c) => c.method !== 'GET').length, 0, 'edit mode without confirm:true must not write');
  assert.equal(calls.filter((c) => c.path === '/funnels/builder/publish-version').length, 0);
  assert.equal(res.data?.confirmationToken, undefined);
});
