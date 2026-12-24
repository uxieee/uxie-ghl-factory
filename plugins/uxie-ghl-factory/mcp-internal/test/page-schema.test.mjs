// The schema (JSON-LD) of a page stays through a save and a publish (bl-1107, bl-1525).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AT, LOC, para, pageOf, savedPage } from './helpers/page-fake.mjs';
import { tempDir } from './_tmp.mjs';
import { schemaIdOf } from '../core/page-schema.mjs';
import { registerTools } from '../core/tools.mjs';

const OWN = { '@type': 'LocalBusiness', name: 'Shop' };
const row = (n, pageType, more = {}) => ({ version_id: `old-${n}`, pageType, updated_at: { _seconds: n, _nanoseconds: 0 }, ...more });
const sent = (p) => p.saves().map((c) => c.body.schemaMarkupId);
const withSchema = { versions: [row(5, 'live', { schemaMarkupId: 'own-1' })], schemas: { 'own-1': OWN }, hasAi: true };
/** A finished page with a schema. The versions of the fake continue after the old ones. */
async function finished(more = {}) { const q = await savedPage([para('one')]); return pageOf({ stored: q.db.page, ...withSchema, ...more }); }
const ways = {
  compose: (p, more) => p.build({ sections: [para('new')], ...more }),
  edit: (p, more) => p.edit({ op: 'replace-text', oldText: 'one', newText: 'two' }, more),
  seo: (p, more) => p.build({ stepName: 'Terms', seo: { title: 'New' }, ...more }),
  file: async (p, more) => { const path = join(tempDir('schema-'), 'page.json'); await p.run('get_funnel', { locationId: LOC, funnelId: 'F1', view: 'page', pageId: 'P1', writeTo: path }); const f = JSON.parse(readFileSync(path, 'utf8')); f.pageData.sections[0].elements.find((e) => e.meta === 'paragraph').extra.text.value = 'two'; writeFileSync(path, JSON.stringify(f)); const args = { stepName: 'Terms', contentPath: path, ...more }; const pre = await p.build({ ...args, confirm: false }); return p.build({ ...args, previewToken: pre.data.preview.previewToken }); },
};

test('every way to save a page sends the schema of the page along, and a publish keeps it', async () => {
  for (const [name, way] of Object.entries(ways)) for (const publish of [false, true]) {
    const p = await finished(); const r = await way(p, { publish }); assert.equal(r.ok, true, `${name} ${JSON.stringify(r).slice(0, 400)}`); assert.deepEqual(sent(p), ['own-1'], name);
    assert.equal(p.db.versions[0].schemaMarkupId, 'own-1'); assert.deepEqual(p.db.schemas, { 'own-1': OWN }); assert.equal('attention' in r.data, false, name); assert.equal(r.data.schemaMarkup?.kept, publish ? true : undefined, name);
  }
});

test('which schema: that of the newest version, as the page builder takes it; that of the live one when the newest names none; none when somebody took it away', async () => {
  for (const [versions, want] of [[[row(9, 'draft', { schemaMarkupId: 'own-2' }), row(5, 'live', { schemaMarkupId: 'own-1' })], 'own-2'], [[row(5, 'live', { schemaMarkupId: 'own-1' }), row(9, 'draft', { schemaMarkupId: 'own-2' })], 'own-2'], [[row(9, 'draft'), row(5, 'live', { schemaMarkupId: 'own-1' })], 'own-1'], [[row(9, 'draft', { schemaMarkupId: null }), row(5, 'live', { schemaMarkupId: 'own-1' })], undefined], // under saves of our own tool that name none, the first version that says something decides: also when it says "none"
    [[row(9, 'draft'), row(8, 'draft'), row(7, 'draft', { schemaMarkupId: null }), row(5, 'live', { schemaMarkupId: 'own-1' })], undefined], [[row(5, 'live', { schemaMarkupId: 'own-1' }), row(9, 'draft'), row(7, 'draft', { schemaMarkupId: 'own-3' })], 'own-3'],
    // the live version ends the search: when it names none, visitors see none, and an older schema does not come back
    [[row(9, 'draft'), row(5, 'live'), row(3, 'draft', { schemaMarkupId: 'own-old' })], undefined], [[row(5, 'live', { schemaMarkupId: null }), row(3, 'live', { schemaMarkupId: 'own-old' })], undefined], [[row(9, 'draft'), row(3, 'draft', { schemaMarkupId: 'own-1' })], 'own-1'],
    [[row(5, 'live')], undefined], [[], undefined]]) {
    const p = await finished({ versions }); await ways.edit(p); assert.deepEqual(sent(p), [want]); assert.equal('schemaMarkupId' in p.saves()[0].body, want !== undefined);
  }
});

test('the newest version is found when the time is a text and when it is {_seconds}, in any order of the list', () => {
  const at = (n) => new Date(n * 1000).toISOString(); const seconds = (n) => ({ _seconds: n, _nanoseconds: 0 });
  for (const [older, newer] of [[at(50), at(90)], [seconds(50), seconds(90)], [at(50), seconds(90)], [seconds(50), at(90)], [{ _seconds: 90, _nanoseconds: 1e6 }, { _seconds: 90, _nanoseconds: 5e6 }]]) {
    const rows = [{ pageType: 'draft', updatedAt: older, schemaMarkupId: 'old-1' }, { pageType: 'draft', updatedAt: newer, schemaMarkupId: 'new-1' }];
    for (const versionHistory of [rows, [...rows].reverse(), rows.map(({ updatedAt, ...r }) => ({ ...r, updated_at: updatedAt }))]) assert.equal(schemaIdOf({ versionHistory }), 'new-1', JSON.stringify(versionHistory));
  }
});

test('the page had a schema and shows another one after the publish: the answer says so first', async () => {
  const other = (change) => { const seen = { on: false }; return { seen, fault: (c) => { if (c.path === '/funnels/builder/publish-version') seen.on = true; else if (seen.on) change(c.db); return null; } }; };
  const cases = [['another id', (db) => { db.versions.find((v) => v.pageType === 'live').schemaMarkupId = 'ai-9'; db.schemas['ai-9'] = { '@type': 'WebPage' }; }, /ai-9/], ['none', (db) => { delete db.versions.find((v) => v.pageType === 'live').schemaMarkupId; }, /no schema/], ['written over', (db) => { db.schemas['own-1'] = { '@type': 'WebPage' }; }, /own-1/]];
  for (const [name, change, text] of cases) for (const way of ['compose', 'edit']) { const p = await finished({ fault: other(change).fault }); const r = await ways[way](p, { publish: true }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.equal(Object.keys(r.data)[0], 'attention', `${name} ${way}`); assert.match(r.data.attention, /^The page had a schema \(own-1\)/); assert.match(r.data.attention, text); assert.equal('schemaMarkup' in r.data, false); }
  // HighLevel says itself that its AI writes one: the read just after it still shows the old one.
  const writing = await finished({ fault: (c) => { if (c.path !== '/funnels/builder/publish-version') return null; c.db.versions.forEach((v) => { v.pageType = v.version_id === c.body.versionId ? 'live' : 'draft'; }); return { ok: true, status: 201, json: { isSchemaMarkupAutoGenTriggered: true } }; } }); const w = await ways.edit(writing, { publish: true }); assert.match(w.data.attention, /^The page had a schema \(own-1\), and the AI of HighLevel writes another one now/);
  // It could not be read before the publish: a schema with the same id can have other content now.
  let reads = 0; const blind = await finished({ fault: (c) => (c.path.startsWith('/schema-markup/') && (reads += 1) === 1 ? { ok: false, status: 503, json: {} } : null) }); assert.match((await ways.edit(blind, { publish: true })).data.attention, /not known/);
  // Not known is not "kept".
  const p = await finished({ fault: (c) => (c.path.startsWith('/schema-markup/') ? { ok: false, status: 503, json: {} } : null) }); const r = await ways.edit(p, { publish: true }); assert.equal(r.ok, true); assert.match(r.data.attention, /not known.*own-1/); assert.equal('schemaMarkup' in r.data, false);
});

test('HighLevel writes a schema by itself: the answer says from what, and how to read it', async () => {
  const p = await finished({ versions: [row(5, 'live')], schemas: {} }); const r = await ways.compose(p, { publish: true }); assert.equal(r.ok, true); assert.equal(Object.keys(r.data)[0], 'attention'); assert.match(r.data.attention, /AI of HighLevel.*can describe the old content.*raw_request/s);
  const quiet = await finished({ versions: [row(5, 'live')], schemas: {}, hasAi: false }); const q = await ways.compose(quiet, { publish: true }); assert.equal('attention' in q.data, false); assert.equal('schemaMarkup' in q.data, false);
  // A draft: nothing is written yet, so there is no more read.
  const draft = await finished(); await ways.edit(draft); assert.equal(draft.calls.some((c) => c.path.startsWith('/schema-markup/')), false);
});

// ---- bl-1600: the schema of another account ----
const OTHER = 'LocOther000000000003';
/** The page tool behind the bound server, as an agent meets it. */
function bound(p) { const tools = {}; registerTools({ registerTool: (n, _, run) => { tools[n] = run; } }, { ...p.deps, sleep: async () => {} }); return async (args) => JSON.parse((await tools.build_funnel_page({ ...AT, ...args })).content[0].text); }
test('a page that carries the schema of another account: the refusal names the schema and the way out, before anything is written', async () => {
  const theirs = ({ path }) => (path.startsWith('/schema-markup/schemas/') ? { ok: true, status: 200, json: { id: 'own-1', locationId: OTHER, jsonLd: OWN } } : undefined);
  const edit = { stepName: 'Terms', edits: [{ op: 'replace-text', oldText: 'one', newText: 'two' }], publish: true };
  for (const [what, args] of [['an edit', { ...edit, confirm: true }], ['an edit with SEO', { ...edit, seo: { title: 'New' }, confirm: true }], ['only SEO', { stepName: 'Terms', seo: { title: 'New' }, publish: true, confirm: true }], ['a full build', { sections: [para('new')], publish: true, confirm: true }], ['the preview of an edit', edit]]) {
    const p = await finished({ fault: theirs }), r = await bound(p)(args); assert.equal(r.ok, false, what); assert.equal(r.code, 'LOCATION_FORBIDDEN', what);
    assert.match(r.detail, /^this page carries the schema \(JSON-LD, its data for search engines\) of another account \(own-1\), so it is not published$/, what); assert.match(r.remediation, /^Nothing was written\. .*copied.*In the page builder, open the SEO panel, Schema markup: delete it or write your own, and save the page there\. Then send the same call again\./, what); assert.doesNotMatch(JSON.stringify(r), /internal-connect|LocOther/, `${what}: another folder is no way out`);
    assert.equal(p.calls.filter((c) => c.method !== 'GET').length, 0, what);
  }
  const draft = await finished({ fault: theirs }), saved = await bound(draft)({ ...edit, publish: false, confirm: true }); assert.equal(saved.ok, true, 'a draft is saved as before'); const own = await finished(), fine = await bound(own)({ ...edit, confirm: true }); assert.equal(fine.ok, true, JSON.stringify(fine).slice(0, 400)); assert.equal(fine.data.schemaMarkup.kept, true);
});
