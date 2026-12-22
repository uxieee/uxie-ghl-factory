// The two writes of a page, a draft save and a publish: after a 503 or a lost connection a separate read decides, and no
// write is sent twice. The page's own ids are the same in every full build, so the ids alone never prove a save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
import { TOOLS } from '../core/tools.mjs';
setPublishMinAgeForTests(0);

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');
const LOC = 'L'.repeat(20);
const section = (...texts) => ({ columns: [{ widthPct: 100, elements: texts.map((html) => ({ meta: 'heading', html, tag: 'h1' })) }] });
const base = { locationId: LOC, funnelId: 'F1', pageId: 'P1', stepId: 'S1' };
const v = (id, pageType, secs) => ({ version_id: id, pageType, updated_at: { _seconds: secs, _nanoseconds: 0 } });

/**
 * A page with its versions. save / publish: how HighLevel answers that write: 'ok', '503' or 'lost' (saved all the same),
 * '503 unsaved', '422'. failReads: a part of the path of the reads that fail after the first write.
 * lateLive: so many version reads after the publish still show the draft.
 */
function page({ stored, save = 'ok', publish = 'ok', failReads = null, lateLive = 0 } = {}) {
  let data = stored ?? { sections: [], popupsList: [] };
  const versions = [v('v1', 'draft', 100)];
  const calls = [];
  const answer = (how) => {
    if (how === 'lost') throw new Error('socket hang up');
    return how.startsWith('503') ? { ok: false, status: 503, json: { message: 'upstream' } } : how === '422' ? { ok: false, status: 422, json: { message: 'no' } } : { ok: true, status: 201, json: { status: true } };
  };
  const gw = { uid: 'USER1', call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET' && failReads && calls.some((c) => c.method === 'POST') && path.includes(failReads)) return { ok: false, status: 502, json: {} };
    if (path.startsWith('/funnels/builder/autosave/')) {
      if (save !== '503 unsaved' && save !== '422') { data = structuredClone(body.pageData); versions.unshift(v(`v${versions.length + 1}`, 'draft', 100 * (versions.length + 1))); }
      return answer(save);
    }
    if (path === '/funnels/builder/publish-version') {
      if (publish !== '503 unsaved' && publish !== '422') versions.find((x) => x.version_id === body.versionId).goesLive = lateLive + 1;
      return answer(publish);
    }
    if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: { data: { _id: 'F1', name: 'F', locationId: LOC, steps: [{ id: 'S1', name: 'Step', type: 'optin_funnel_page', pages: ['P1'] }] } } };
    if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { _id: 'P1', locationId: LOC, funnelId: 'F1', name: 'Step', url: '/s', meta: { title: 'T' } } };
    if (path.startsWith('/funnels/builder/page/data')) return { ok: true, status: 200, json: structuredClone(data) };
    if (path.startsWith('/funnels/builder/get-versions')) {
      for (const x of versions) if (x.goesLive && --x.goesLive === 0) x.pageType = 'live';
      return { ok: true, status: 200, json: versions.map(({ goesLive, ...x }) => structuredClone(x)) };
    }
    return { ok: true, status: 200, json: {} };
  } };
  return { gw, calls, data: () => data };
}
const run = async (p, args) => {
  const deps = { state: {}, makeGw: () => p.gw, rereadOptions: { sleep: async () => {} } };
  const first = await tool.handler({ ...base, confirm: true, ...args }, deps);
  return first.data?.confirmationToken ? tool.handler({ ...base, confirm: true, ...args, confirmationToken: first.data.confirmationToken }, deps) : first;
};
const posts = (p, part) => p.calls.filter((c) => c.method === 'POST' && c.path.includes(part)).length;
/** The page as a first full build leaves it. */
const built = async (...sections) => { const p = page(); const r = await run(p, { sections }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 500)); return p.data(); };

for (const how of ['503', 'lost']) {
  test(`a full build: ${how === 'lost' ? 'no answer' : '503'} to the draft save, but it is saved → ok, sent once`, async () => {
    const p = page({ stored: await built(section('Old')), save: how });
    const r = await run(p, { sections: [section('New')] });
    assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(r.data.answer, 'saved'); assert.equal(r.data.writeAnswer, how === 'lost' ? 'no answer' : 503);
    assert.match(r.data.writeNote, /Do not send it again/); assert.equal(posts(p, 'autosave'), 1);
  });
}

test('a full build with the same ids: 503 and the old text is still there → VERIFY_FAILED, the ids are no proof', async () => {
  const p = page({ stored: await built(section('Old')), save: '503 unsaved' });
  const r = await run(p, { sections: [section('New')] });
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 600)); assert.equal(r.data.answer, 'not-saved'); assert.equal(posts(p, 'autosave'), 1);
});

test('a full build that only takes something away: 503 and it is still there → VERIFY_FAILED', async () => {
  for (const [before, after] of [[[section('One'), section('Two')], [section('One')]], [[section('One', 'Two')], [section('One')]]]) {
    const p = page({ stored: await built(...before), save: '503 unsaved' });
    const r = await run(p, { sections: after });
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 600));
  }
});

test('a full build: 503 and the page cannot be read → VERIFY_UNCLEAR names the page read; nothing is published', async () => {
  const p = page({ stored: await built(section('Old')), save: '503', failReads: 'page/data' });
  const r = await run(p, { sections: [section('New')], publish: true });
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 600));
  assert.match(r.remediation, /Read first: raw_request \{.*page\/data\?pageId=P1"\}\. Do not send the write again before it\./);
  assert.equal(posts(p, 'autosave'), 1); assert.equal(posts(p, 'publish-version'), 0);
});

test('a refused draft save stays a refusal', async () => {
  const r = await run(page({ save: '422' }), { sections: [section('New')] });
  assert.equal(r.ok, false); assert.notEqual(r.code, 'VERIFY_FAILED'); assert.notEqual(r.code, 'VERIFY_UNCLEAR');
});

test('an accepted draft save that no read shows is not ok', async () => {
  const p = page(); const inner = p.gw.call;
  p.gw.call = async (m, path, b) => (path.startsWith('/funnels/builder/page/data') ? { ok: true, status: 200, json: { sections: [] } } : inner(m, path, b));
  const r = await run(p, { sections: [section('New')] });
  assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 600)); assert.equal(r.data.stored, false);
});

// The publish is the same step in both modes.
const MODES = { 'a full build': { sections: [section('New')] }, 'an edit': { stepName: 'Step', edits: [{ op: 'page', customCss: '.a{color:red}' }] } };
for (const [name, args] of Object.entries(MODES)) {
  const go = async (opts) => { const p = page({ stored: await built(section('Old')), ...opts }); return { p, r: await run(p, { ...args, publish: true }) }; };
  test(`${name} with publish: 503 or no answer to the publish, and the version reads live → ok, published once`, async () => {
    for (const publish of ['503', 'lost']) {
      const { p, r } = await go({ publish, lateLive: 1 });
      assert.equal(r.ok, true, JSON.stringify(r).slice(0, 700)); assert.equal(r.data.published.verified, true); assert.equal(r.data.writeAnswer, publish === 'lost' ? 'no answer' : 503);
      assert.equal(posts(p, 'publish-version'), 1);
    }
  });
  test(`${name} with publish: 503 and the version stays a draft → VERIFY_FAILED that says the draft is saved`, async () => {
    const { p, r } = await go({ publish: '503 unsaved' });
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 700)); assert.equal(r.data.answer, 'not-saved');
    assert.match(r.detail, /The draft IS saved; only the publish is missing/); assert.match(r.remediation, /version v2/); assert.equal(posts(p, 'publish-version'), 1);
  });
  test(`${name} with publish: no answer and the versions cannot be read → VERIFY_UNCLEAR that says the draft is saved`, async () => {
    const p = page({ stored: await built(section('Old')), publish: 'lost' }); const inner = p.gw.call;
    p.gw.call = async (m, path, b) => (path.includes('get-versions') && posts(p, 'publish-version') ? { ok: false, status: 502, json: {} } : inner(m, path, b));
    const r = await run(p, { ...args, publish: true });
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 700)); assert.match(r.detail, /The draft IS saved/);
    assert.deepEqual(r.data.nextRead, { tool: 'get_funnel', args: { locationId: LOC, funnelId: 'F1', view: 'versions', pageId: 'P1' } });
  });
  test(`${name} with publish: a refusal says that the draft is saved; a late "live" is waited for`, async () => {
    const { r } = await go({ publish: '422' });
    assert.equal(r.ok, false); assert.match(r.detail, /The draft IS saved; only the publish is missing/);
    const late = await go({ lateLive: 2 });
    assert.equal(late.r.ok, true, JSON.stringify(late.r).slice(0, 700)); assert.equal(late.r.data.published.verified, true);
  });
}
