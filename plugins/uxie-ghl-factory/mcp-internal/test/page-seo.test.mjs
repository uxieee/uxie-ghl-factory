// build_funnel_page edit-mode `seo`: the page RECORD is written through POST /funnels/funnel/funnel-page/{pageId}
// {name, url, meta} (measured 2026-09-28, knowledge sniffs/funnels-wave10-e-plan-2026-09-28
// live-route.funnel-page-meta.json). That route rewrites name and url too, so the body carries the values
// just read and the read-back must show them unchanged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { metaPost, checkRecord, recordDrift } from '../core/page-seo.mjs';

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');
const fast = { tries: 2, delays: [0, 0] };
const RECORD = () => ({ _id: 'P1', locationId: 'LOC', funnelId: 'F1', name: 'Optin', url: '/optin-page',
  meta: { title: 'Old', description: 'Keep me', keywords: '', author: '', imageUrl: '', language: 'en', customMeta: [], canonicalMeta: [] } });

const sortedKeys = (v) => (Array.isArray(v) ? v.map(sortedKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortedKeys(v[k])])) : v);
// record503 / draft503: that write answers 503 and is 'saved' or 'unsaved'. staleReads: so many record reads after the write show the old record.
// failReads: every record read after the write fails. sortKeys: the store gives object keys back in its own order.
function deps({ record = RECORD(), renameBetween = false, recordWriteStatus = 201, record503 = null, draft503 = null, staleReads = 0, failReads = false, sortKeys = false, sections = [{ id: 'sec1', elements: [] }] } = {}) {
  const calls = []; const db = { record, page: { sections, settings: {}, general: {} } }; let old = null;
  const reply503 = { ok: false, status: 503, json: { message: 'upstream connect error' } };
  return {
    calls, db, state: {}, rereadOptions: fast,
    makeGw: () => ({ uid: 'U1', call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: { _id: 'F1', steps: [{ id: 'S1', name: 'Optin', pages: ['P1'] }] } };
      if (path.startsWith('/funnels/builder/page/data')) return { ok: true, status: 200, json: structuredClone(db.page) };
      if (path.startsWith('/funnels/page/')) {
        if (old && failReads) return reply503;
        if (old && staleReads-- > 0) return { ok: true, status: 200, json: structuredClone(old) };
        return { ok: true, status: 200, json: structuredClone(sortKeys ? sortedKeys(db.record) : db.record) };
      }
      if (path.startsWith('/funnels/funnel/funnel-page/')) {
        old = db.record;
        if (record503 === 'unsaved') return reply503;
        if (recordWriteStatus >= 400) return { ok: false, status: recordWriteStatus, json: { message: 'no' } };
        db.record = { ...db.record, name: renameBetween ? 'Renamed elsewhere' : body.name, url: body.url, meta: body.meta };
        return record503 === 'saved' ? reply503 : { ok: true, status: 201, json: {} };
      }
      if (path.startsWith('/funnels/builder/autosave/')) {
        if (draft503 !== 'unsaved') db.page = structuredClone(body.pageData);
        return draft503 ? reply503 : { ok: true, status: 201, json: { ok: true } };
      }
      if (path.startsWith('/funnels/builder/get-versions')) return { ok: true, status: 200, json: [] };
      throw new Error(`unexpected ${method} ${path}`);
    } }),
  };
}
const run = (args, d) => tool.handler({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', stepName: 'Optin', edits: [], confirm: true, ...args }, d);

test('metaPost carries the record\'s own name and url and all 8 meta keys', () => {
  const m = metaPost('P1', RECORD(), { ...RECORD().meta, title: 'New', extra: 'dropped' });
  assert.equal(m.path, '/funnels/funnel/funnel-page/P1');
  assert.deepEqual(Object.keys(m.body), ['name', 'url', 'meta']);
  assert.equal(m.body.name, 'Optin');
  assert.equal(m.body.url, '/optin-page');
  assert.equal(Object.keys(m.body.meta).length, 8);
  assert.equal(m.body.meta.title, 'New');
});

test('checkRecord refuses another location, another funnel, and a record with no name/url', () => {
  assert.equal(checkRecord({ ...RECORD(), locationId: 'X' }, { pageId: 'P1', locationId: 'LOC', funnelId: 'F1' }).ok, false);
  assert.equal(checkRecord({ ...RECORD(), funnelId: 'F2' }, { pageId: 'P1', locationId: 'LOC', funnelId: 'F1' }).ok, false);
  assert.equal(checkRecord({ ...RECORD(), url: undefined }, { pageId: 'P1', locationId: 'LOC', funnelId: 'F1' }).ok, false);
  assert.deepEqual(recordDrift({ name: 'a', url: '/b' }, { name: 'a', url: '/b' }), []);
});

test('seo writes the record through funnel-page BEFORE the autosave, merged, and verifies it', async () => {
  const d = deps();
  const r = await run({ seo: { title: 'New title' } }, d);
  assert.equal(r.ok, true, r.detail);
  const writes = d.calls.filter((c) => c.method !== 'GET').map((c) => c.path.split('/').slice(0, 4).join('/'));
  assert.deepEqual(writes, ['/funnels/funnel/funnel-page', '/funnels/builder/autosave']);
  const post = d.calls.find((c) => c.path.startsWith('/funnels/funnel/funnel-page/'));
  assert.equal(post.body.meta.description, 'Keep me', 'keys the caller did not name are kept');
  assert.equal(post.body.meta.title, 'New title');
  assert.equal(r.data.readBack.seo.applied, true);
  assert.ok(!d.calls.some((c) => /firestore|documents\//.test(c.path)), 'no Firestore call any more');
  const auto = d.calls.find((c) => c.path.startsWith('/funnels/builder/autosave/'));
  assert.equal(auto.body.meta.title, 'New title', 'the autosave carries the same meta for the version');
});

test('a rename between our read and our write is VERIFY_FAILED and says so', async () => {
  const r = await run({ seo: { title: 'New title' } }, deps({ renameBetween: true }));
  assert.equal(r.code, 'VERIFY_FAILED');
  assert.match(r.detail, /name did not read back/);
  assert.match(r.remediation, /renamed or moved/);
  assert.equal(r.data.readBack.seo.recordDrift[0].readBack, 'Renamed elsewhere');
});

test('a refused record write sends no autosave', async () => {
  const d = deps({ recordWriteStatus: 422 });
  const r = await run({ seo: { title: 'New title' } }, d);
  assert.equal(r.ok, false);
  assert.ok(!d.calls.some((c) => c.path.startsWith('/funnels/builder/autosave/')));
});

test('a record of another funnel is refused before any write', async () => {
  const d = deps({ record: { ...RECORD(), funnelId: 'F9' } });
  const r = await run({ seo: { title: 'x' } }, d);
  assert.equal(r.code, 'VALIDATION_FAILED');
  assert.equal(d.calls.filter((c) => c.method !== 'GET').length, 0);
});

// ── three honest answers (core/read-back.mjs) ────────────────────────────────────────────────────────────────────
const canonicalMeta = [{ rel: 'canonical', href: 'https://www.example.com/optin' }];
const posts = (d, part) => d.calls.filter((c) => c.method === 'POST' && c.path.includes(part)).length;

test('bl-1089: the first record reads show the old canonical → saved after a re-read', async () => {
  const d = { ...deps({ staleReads: 2 }), rereadOptions: { delays: [0, 0, 0, 0, 0] } };
  const r = await run({ seo: { canonicalMeta } }, d);
  assert.equal(r.ok, true, r.detail); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.readBack.seo.applied, true); assert.equal(r.data.readBack.seo.attempts, 3);
});

// A likely cause of bl-1089, not a proven one: a key that HighLevel adds would give the same picture.
test('a canonical that reads back with its keys in another order is the same canonical → saved', async () => {
  const r = await run({ seo: { canonicalMeta } }, deps({ sortKeys: true }));
  assert.equal(r.ok, true, r.detail); assert.equal(r.data.readBack.seo.applied, true);
});

test('SEO that no read shows → VERIFY_FAILED says that the page content is saved; a failed read → VERIFY_UNCLEAR names the read', async () => {
  const never = await run({ seo: { canonicalMeta } }, deps({ staleReads: 99 }));
  assert.equal(never.code, 'VERIFY_FAILED', JSON.stringify(never).slice(0, 400)); assert.equal(never.data.answer, 'not-saved'); assert.match(never.detail, /canonicalMeta/);
  const unread = await run({ seo: { canonicalMeta } }, deps({ failReads: true }));
  assert.equal(unread.code, 'VERIFY_UNCLEAR', JSON.stringify(unread).slice(0, 400)); assert.equal(unread.data.answer, 'unclear');
  assert.match(unread.remediation, /raw_request \{"locationId":"LOC","method":"GET","path":"\/funnels\/page\/P1"\}\. Do not send the write again before it/);
  assert.doesNotMatch(unread.detail, /renamed|name did not read back/, 'a failed read is not a rename');
});

test('the SEO write answers 503: saved → the draft is saved too and the answer is ok; not saved → VERIFY_FAILED and no draft is sent', async () => {
  const yes = deps({ record503: 'saved' });
  const saved = await run({ seo: { canonicalMeta } }, yes);
  assert.equal(saved.ok, true, saved.detail); assert.equal(saved.data.writeAnswer, 503); assert.match(saved.data.writeNote, /Do not send it again/);
  assert.equal(posts(yes, '/funnel-page/'), 1); assert.equal(posts(yes, '/autosave/'), 1);
  const no = deps({ record503: 'unsaved' });
  const not = await run({ seo: { canonicalMeta } }, no);
  assert.equal(not.code, 'VERIFY_FAILED', JSON.stringify(not).slice(0, 400)); assert.equal(posts(no, '/autosave/'), 0); assert.match(not.remediation, /send the same call again/);
  const dark = deps({ record503: 'saved', failReads: true });
  const unclear = await run({ seo: { canonicalMeta } }, dark);
  assert.equal(unclear.code, 'VERIFY_UNCLEAR'); assert.equal(posts(dark, '/autosave/'), 0);
});

test('the draft save answers 503: judged by the page content; with SEO values only it is unclear, because the page read does not show them', async () => {
  const sections = [{ id: 'sec1', elements: [{ id: 'heading-aaaa', type: 'element', meta: 'heading', extra: { text: { value: 'Old' } } }] }];
  const edits = [{ op: 'set', nodeId: 'heading-aaaa', extra: { text: { value: 'New' } } }];
  const saved = await run({ edits }, deps({ draft503: 'saved', sections }));
  assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 400)); assert.equal(saved.data.writeAnswer, 503);
  const not = await run({ edits }, deps({ draft503: 'unsaved', sections }));
  assert.equal(not.code, 'VERIFY_FAILED', JSON.stringify(not).slice(0, 400)); assert.equal(not.data.answer, 'not-saved');
  const seoOnly = await run({ seo: { canonicalMeta } }, deps({ draft503: 'saved' }));
  assert.equal(seoOnly.code, 'VERIFY_UNCLEAR', JSON.stringify(seoOnly).slice(0, 400)); assert.match(seoOnly.remediation, /get_funnel .*"view":"versions"/);
});

test('SEO and content in one call: the saved half is named, and only the other half is to be sent again', async () => {
  const sections = [{ id: 'sec1', elements: [{ id: 'heading-aaaa', type: 'element', meta: 'heading', extra: { text: { value: 'Old' } } }] }];
  const r = await run({ seo: { canonicalMeta }, edits: [{ op: 'set', nodeId: 'heading-aaaa', extra: { text: { value: 'New' } } }] }, deps({ staleReads: 99, sections }));
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 400)); assert.match(r.detail, /did not save the SEO values/); assert.match(r.detail, /the page draft is saved/);
  assert.match(r.remediation, /Send only the SEO values again/);
});

test('bl-1097: a canonical link in any clear form is stored as HighLevel reads it: {name, content}', async () => {
  const url = 'https://www.example.com/optin'; const want = [{ name: 'canonical', content: url }];
  for (const given of [[{ rel: 'canonical', href: url }], [{ href: url }], [{ content: url }], [url], [{ name: 'canonical', content: url }], [{ rel: 'Canonical', href: ` ${url} ` }]]) {
    const d = deps(); const r = await run({ seo: { canonicalMeta: given } }, d); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.deepEqual(d.db.record.meta.canonicalMeta, want, JSON.stringify(given)); assert.deepEqual(r.data.seo.to.canonicalMeta, want);
    assert.deepEqual(d.calls.find((c) => c.path.includes('/autosave/')).body.meta.canonicalMeta, want);
  }
  const clear = deps(); assert.equal((await run({ seo: { canonicalMeta: [] } }, clear)).ok, true); assert.deepEqual(clear.db.record.meta.canonicalMeta, []);
  for (const given of [[{ rel: 'alternate', href: url }], [{ rel: 'canonical' }], [{ name: 'canonical', content: '' }], [{ name: 'robots', content: 'noindex' }], [7], [{ rel: 'canonical', href: url, hreflang: 'de' }]]) { const d = deps(); const r = await run({ seo: { canonicalMeta: given } }, d); assert.equal(r.code, 'VALIDATION_FAILED', JSON.stringify(given)); assert.match(r.detail, /canonicalMeta.*\{name: "canonical", content: "<address>"\}/); assert.equal(d.calls.some((c) => c.method === 'POST'), false); }
  // A full build too, and a stored link that the call does not name stays as it is.
  const full = deps(); const b = await run({ edits: undefined, stepName: undefined, sections: [{ columns: [{ widthPct: 100, elements: [{ meta: 'paragraph', html: 'x' }] }] }], seo: { canonicalMeta: [{ rel: 'canonical', href: url }] } }, full); assert.equal(b.ok, true, JSON.stringify(b).slice(0, 300)); assert.deepEqual(full.db.record.meta.canonicalMeta, want);
  const kept = deps({ record: { ...RECORD(), meta: { ...RECORD().meta, canonicalMeta: [{ content: url }] } } }); await run({ seo: { title: 'x' } }, kept); assert.deepEqual(kept.db.record.meta.canonicalMeta, [{ content: url }]);
});
