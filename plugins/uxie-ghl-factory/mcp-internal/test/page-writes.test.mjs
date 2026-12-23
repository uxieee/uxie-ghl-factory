// The two writes of a page, a draft save and a publish: after a 503 or a lost connection a separate read decides, and no
// write is sent twice. The page's own ids are the same in every full build, so the ids alone never prove a save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setPublishMinAgeForTests } from '../core/publish-confirmation.mjs';
import { TOOLS } from './helpers/tools.mjs';
setPublishMinAgeForTests(0);

const tool = TOOLS.find((t) => t.name === 'build_funnel_page');
const LOC = 'L'.repeat(20);
const section = (...texts) => ({ columns: [{ widthPct: 100, elements: texts.map((html) => ({ meta: 'heading', html, tag: 'h1' })) }] });
const base = { locationId: LOC, funnelId: 'F1', pageId: 'P1', stepId: 'S1' };
const v = (id, pageType, secs) => ({ version_id: id, pageType, updated_at: { _seconds: secs, _nanoseconds: 0 } });

/**
 * A page with its versions. save / publish: how HighLevel answers that write: 'ok', '503' or 'lost' (saved all the same),
 * '503 unsaved', '422'. failReads: a part of the path of the reads that fail after the first write.
 * lateLive: so many version reads after the publish still show the draft. lateList: so many version reads after the save are old.
 * liveLast: the published version comes back as a second row, at the end of the list.
 * file: the save and the version list name the file of the page; noFile: this version does not. other: another person saves the page at the same time.
 * otherBy: the user id of that person in the version list; without it no version names its author.
 */
function page({ stored, save = 'ok', publish = 'ok', failReads = null, lateLive = 0, lateList = 0, liveLast = false, file = true, other = false, otherBy = null, noFile = null } = {}) {
  let data = stored ?? { sections: [], popupsList: [] };
  const versions = [v('v1', 'draft', 100)];
  let oldList = null;
  const fileOf = (id) => `funnel/F1/page/P1/page-data-${id}`;
  const calls = [];
  const answer = (how) => {
    if (how === 'lost') throw new Error('socket hang up');
    return how.startsWith('503') ? { ok: false, status: 503, json: { message: 'upstream' } } : how === '422' ? { ok: false, status: 422, json: { message: 'no' } } : { ok: true, status: 201, json: { status: true, ...(file ? { pageDataUrl: fileOf(versions[0].version_id) } : {}) } };
  };
  const gw = { uid: 'USER1', call: async (method, path, body) => {
    calls.push({ method, path, body });
    if (method === 'GET' && failReads && calls.some((c) => c.method === 'POST') && path.includes(failReads)) return { ok: false, status: 502, json: {} };
    if (path.startsWith('/funnels/builder/autosave/')) {
      if (lateList) oldList = structuredClone(versions);
      if (other) versions.unshift({ ...v('vOther', 'draft', 999), ...(otherBy ? { updated_by: otherBy } : {}) });
      if (!['503 unsaved', '422', 'ok unsaved'].includes(save)) { data = structuredClone(body.pageData); versions.unshift({ ...v(`v${versions.length + 1}`, 'draft', 100 * (versions.length + 1)), ...(otherBy ? { updated_by: 'USER1' } : {}) }); }
      return answer(save);
    }
    if (path === '/funnels/builder/publish-version') {
      if (publish !== '503 unsaved' && publish !== '422') versions.find((x) => x.version_id === body.versionId).goesLive = lateLive + 1;
      return answer(publish);
    }
    if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: { data: { _id: 'F1', name: 'F', locationId: LOC, steps: [{ id: 'S1', name: 'Step', type: 'optin_funnel_page', pages: ['P1'] }] } } };
    if (path.startsWith('/funnels/lookup/list')) return { ok: true, status: 200, json: { data: [{ _id: 'L1', typeId: 'P1', type: 'page', path: '/s', publishStatus: 'live' }] } };
    if (path.startsWith('/funnels/page/')) return { ok: true, status: 200, json: { _id: 'P1', locationId: LOC, funnelId: 'F1', name: 'Step', url: '/s', meta: { title: 'T' } } };
    if (path.startsWith('/funnels/builder/page/data')) return { ok: true, status: 200, json: structuredClone(data) };
    if (path.startsWith('/funnels/builder/get-versions')) {
      for (const x of versions) if (x.goesLive && --x.goesLive === 0) x.pageType = 'live';
      if (liveLast && versions.some((x) => x.pageType === 'live')) { const live = versions.find((x) => x.pageType === 'live'); live.pageType = 'draft'; versions.push({ ...live, pageType: 'live' }); liveLast = false; }
      const list = oldList && lateList-- > 0 ? oldList : versions;
      return { ok: true, status: 200, json: list.map(({ goesLive, ...x }) => structuredClone({ ...x, ...(file && x.version_id !== noFile ? { page_download_path: fileOf(x.version_id) } : {}) })) };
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

test('a full build: accepted, but the page still holds the old text → not ok, not stored, nothing published', async () => {
  for (const publish of [false, true]) {
    const p = page({ stored: await built(section('Old')), save: 'ok unsaved' });
    const r = await run(p, { sections: [section('New')], publish });
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 600)); assert.equal(r.data.answer, 'not-saved'); assert.match(r.detail, /The page still reads as it was before/);
    if (!publish) assert.equal(r.data.stored, false);
    assert.equal(posts(p, 'publish-version'), 0); assert.equal(posts(p, 'autosave'), 1);
  }
});

test('a full build: accepted, and the page is as sent already, or changed into another form of it → ok', async () => {
  const same = page({ stored: await built(section('New')), save: 'ok unsaved' });
  const r = await run(same, { sections: [section('New')] });
  assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600)); assert.equal(r.data.stored, true);
  const p = page({ stored: await built(section('Old')) }); const inner = p.gw.call;
  p.gw.call = async (m, path, b) => { const x = await inner(m, path, b); if (path.startsWith('/funnels/builder/page/data') && posts(p, 'autosave')) x.json.sections[0].elements[0].extra.addedByHighLevel = 1, x.json.sections[0].general = { changed: true }; return x; };
  assert.equal((await run(p, { sections: [section('New')] })).ok, true);
});

test('a full build after a 503: a third content is unclear, and only a read that works counts', async () => {
  const third = page({ stored: await built(section('Old')), save: '503 unsaved' }); const inner = third.gw.call;
  const other = await built(section('Somebody else'));
  third.gw.call = async (m, path, b) => (path.startsWith('/funnels/builder/page/data') && posts(third, 'autosave') ? { ok: true, status: 200, json: structuredClone(other) } : inner(m, path, b));
  const r = await run(third, { sections: [section('New')] });
  assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.match(r.detail, /neither the old state nor the new one\. Not as sent: sections/);
  const dead = await run(page({ stored: await built(section('Old')), save: '503', failReads: 'page/data' }), { sections: [section('New')] });
  assert.match(dead.detail, /5 of 5 reads failed \(HTTP 502\)/);
  // A page without data answers 404: that is its state from before, and a read that shows it again is a good read.
  const fresh = page({ save: '503 unsaved' }); const call = fresh.gw.call;
  fresh.gw.call = async (m, path, b) => (path.startsWith('/funnels/builder/page/data') ? { ok: false, status: 404, json: { message: 'none' } } : call(m, path, b));
  assert.equal((await run(fresh, { sections: [section('New')] })).code, 'VERIFY_FAILED');
  // A field that the read does not show is not "not as sent".
  const less = page({ stored: await built(section('Old')), save: '503' }); const full = less.gw.call;
  less.gw.call = async (m, path, b) => { const x = await full(m, path, b); if (path.startsWith('/funnels/builder/page/data') && posts(less, 'autosave')) delete x.json.settings; return x; };
  assert.equal((await run(less, { sections: [section('New')] })).ok, true);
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
  test(`${name} with publish: the version list is old, or another person saved too → only the version of this save is published`, async () => {
    for (const opts of [{ lateList: 1 }, { liveLast: true }, { lateList: 3 }, { lateList: 2, file: false }, { other: true }, { other: true, noFile: 'v1' }, { save: '503', lateList: 1 }, { save: '503', other: true, otherBy: 'USER2' }, { file: false, other: true, otherBy: 'USER2' }]) {
      const { p, r } = await go(opts);
      assert.equal(r.ok, true, `${JSON.stringify(opts)}: ${JSON.stringify(r).slice(0, 700)}`);
      const sent = p.calls.filter((c) => c.path === '/funnels/builder/publish-version').map((c) => c.body.versionId);
      assert.deepEqual(sent, [opts.other ? 'v3' : 'v2'], JSON.stringify(opts)); assert.equal(r.data.published.versionId, sent[0]);
    }
  });
  test(`${name} with publish: the version of this save is not known → nothing is published, and the draft is named as saved`, async () => {
    for (const [opts, why] of [[{ lateList: 99 }, /does not show the version of this save yet/], [{ lateList: 99, file: false }, /does not show the version/], [{ other: true, file: false }, /more than one new version/], [{ other: true, file: false, otherBy: 'USER1' }, /more than one new version/], [{ failReads: 'get-versions' }, /could not be read/]]) {
      const { p, r } = await go(opts);
      assert.equal(r.code, 'VERIFY_UNCLEAR', `${JSON.stringify(opts)}: ${JSON.stringify(r).slice(0, 700)}`); assert.match(r.detail, /^The draft IS saved, but nothing was published: /); assert.match(r.detail, why);
      assert.match(r.remediation, /^Read first: get_funnel \{.*"view":"versions".*\}\. Do not send the page again\. Publish the version of this save/); assert.equal(posts(p, 'publish-version'), 0); assert.equal(r.data.nextRead.tool, 'get_funnel');
    }
    const p = page({ stored: await built(section('Old')), save: '503' }); const inner = p.gw.call;   // no list from before, and no answer that names the file
    p.gw.call = async (m, path, b) => (path.includes('get-versions') && !posts(p, 'autosave') ? { ok: false, status: 502, json: {} } : inner(m, path, b));
    const r = await run(p, { ...args, publish: true });
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 500)); assert.equal(posts(p, 'publish-version'), 0);
  });
  test(`${name} with publish: the one new version names another file or another person → it is not the version of this save, and nothing is published`, async () => {
    for (const change of [(x) => ({ ...x, page_download_path: 'funnel/F1/page/P1/page-data-other' }), ({ page_download_path, ...x }) => ({ ...x, updated_by: 'USER2' })]) {
      const p = page({ stored: await built(section('Old')) }); const inner = p.gw.call;
      p.gw.call = async (m, path, b) => { const x = await inner(m, path, b); return path.includes('get-versions') ? { ...x, json: x.json.map((row) => (row.version_id === 'v1' ? row : change(row))).map((row) => ('updated_by' in row ? (({ page_download_path, ...rest }) => rest)(row) : row)) } : x; };
      const r = await run(p, { ...args, publish: true });
      assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 600)); assert.match(r.detail, /does not show the version of this save yet/); assert.equal(posts(p, 'publish-version'), 0);
    }
  });
  test(`${name} with publish: 503 and the version stays a draft → VERIFY_FAILED that says the draft is saved`, async () => {
    const { p, r } = await go({ publish: '503 unsaved' });
    assert.equal(r.code, 'VERIFY_FAILED', JSON.stringify(r).slice(0, 700)); assert.equal(r.data.answer, 'not-saved');
    assert.match(r.detail, /The draft IS saved; only the publish is missing/); assert.match(r.remediation, /version v2/); assert.equal(posts(p, 'publish-version'), 1);
    assert.deepEqual(r.data.published, { versionId: 'v2', status: 503, pageType: 'draft', verified: false });
  });
  test(`${name} with publish: no answer and the versions cannot be read → VERIFY_UNCLEAR that says the draft is saved`, async () => {
    const p = page({ stored: await built(section('Old')), publish: 'lost' }); const inner = p.gw.call;
    p.gw.call = async (m, path, b) => (path.includes('get-versions') && posts(p, 'publish-version') ? { ok: false, status: 502, json: {} } : inner(m, path, b));
    const r = await run(p, { ...args, publish: true });
    assert.equal(r.code, 'VERIFY_UNCLEAR', JSON.stringify(r).slice(0, 700)); assert.match(r.detail, /The draft IS saved/); assert.match(r.detail, /5 of 5 reads failed \(HTTP 502\)/);
    assert.deepEqual(r.data.nextRead, { tool: 'get_funnel', args: { locationId: LOC, funnelId: 'F1', view: 'versions', pageId: 'P1' } });
  });
  test(`${name} with publish: a refusal says that the draft is saved; a late "live" is waited for`, async () => {
    const { r } = await go({ publish: '422' });
    assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /^The publish was refused: .*The draft IS saved; only the publish is missing/);
    const late = await go({ lateLive: 2 });
    assert.equal(late.r.ok, true, JSON.stringify(late.r).slice(0, 700)); assert.equal(late.r.data.published.verified, true); assert.equal(late.r.data.published.pageType, 'live');
  });
}

test('an edit that adds something: 503 or accepted, and not in the page → one more read before it is sent again', async () => {
  const adds = { 'append-section': { op: 'append-section', section: section('More') }, clone: { op: 'clone', nodeId: 'ID' }, insert: { op: 'insert', parentId: 'COL', element: { meta: 'heading', html: 'More' } }, 'append-popup': { op: 'append-popup', popup: { name: 'P', columns: [{ elements: [{ meta: 'heading', html: 'Hi' }] }] } } };
  const sets = { set: { op: 'set', nodeId: 'ID', extra: { text: { value: 'x' } } }, page: { op: 'page', customCss: '.a{color:red}' } };
  for (const save of ['503 unsaved', 'ok unsaved']) for (const [name, edit] of Object.entries({ ...adds, ...sets })) {
    const stored = await built(section('Old')); const nodes = stored.sections[0].elements;
    const real = { ID: nodes.find((n) => n.meta === 'heading').id, COL: nodes.find((n) => n.meta === 'col').id };
    const p = page({ stored, save });
    const r = await run(p, { stepName: 'Step', edits: [JSON.parse(JSON.stringify(edit).replace(/"(ID|COL)"/g, (_, k) => `"${real[k]}"`))] });
    assert.equal(r.code, 'VERIFY_FAILED', `${save} ${name}: ${JSON.stringify(r).slice(0, 600)}`); assert.equal(posts(p, 'autosave'), 1);
    if (name in adds) assert.match(r.remediation, /Directly before you send it again, read once more: raw_request \{/, name); else assert.match(r.remediation, /^You can send the same call again/, name);
  }
});
