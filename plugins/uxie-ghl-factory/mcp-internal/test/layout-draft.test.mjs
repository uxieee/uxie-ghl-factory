// manage_document_layouts, action draft_with_ai, against a made-up AI. Every value is invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { makeLayoutTools } from '../core/layout-tools.mjs';
import { activeIn } from '../core/still-page.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';

const LOC = 'FAKELOC1', P = 'A plain bill', page = (more = {}) => ({ applied: { htmlContent: '<h1>Rye &amp; Oat</h1>', cssContent: 'h1{color:brown}', summary: 'A plain bill.', conversationId: 'C1', metadata: { modelUsed: 'm', promptTokens: '12', completionTokens: 7 }, ...more } });
const world = (answer) => {
  const calls = [], gw = { call: async (method, path, body, o) => { const what = path.split('/').at(-1); calls.push({ what, body, o, path }); if (what === 'ListDocumentTypes') return { ok: true, status: 200, json: { documentTypes: [{ id: 'K1', key: 'invoice' }, { id: 'K2', key: 'quote' }] } }; assert.equal(what, 'Chat', 'nothing else is asked'); if (answer instanceof Error) throw answer; return answer.status ? answer : { ok: true, status: 200, json: null, frames: answer }; } };
  const [tool] = makeLayoutTools({ describe: (_n, d) => d, schema: (s) => z.object(s), guard: (f) => f(), sleep: async () => {} });
  return { calls, asked: () => calls.filter((c) => c.what === 'Chat'), run: (args) => tool.handler(tool.inputSchema.parse({ locationId: LOC, action: 'draft_with_ai', prompt: P, ...args }), { makeGw: () => gw, state: {} }) };
};

/** Three ways past the look of before, and their sisters. */
const PAST = ['<svg/onload=alert(1)>', '<img src="x"onerror=alert(1)>', "<img src='x'onerror=alert(1)>", '<a href="java&#115;cript:alert(1)">x</a>', '<a href="java&#x73;cript:alert(1)">x</a>', '<a href="java\tscript:alert(1)">x</a>', '<a href="java&Tab;script&colon;alert(1)">x</a>', '<a href="vbscript:x">x</a>', '<a href="data:text/html,x">x</a>', '<a href="java&amp;#115;cript:alert(1)">x</a>'];
test('create and update refuse a page that a browser would run, however it is written; a plain page goes through', async () => {
  for (const action of ['create', 'update']) for (const x of PAST) for (const more of [{ html: x }, { html: '<p>x</p>', css: `a{} /* ${x} */` }]) { const w = world({ events: [] }), a = await w.run({ prompt: undefined, action, ...(action === 'create' ? { name: 'Red' } : { layoutId: 'L1', expectedName: 'Blue' }), ...more, confirm: true }); assert.equal(a.ok, false, x); assert.match(a.detail, /the page holds/, x); assert.equal(w.calls.length, 0, x); }
  for (const x of ['<p>Only 5 on Monday: 10 / 20 = half</p>', '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>', '<img src="data:image/png;base64,iVBORw0KGgo=">', '<p>&copy; Rye &amp; Oat, Java: 5 hours</p>', '{{#if (eq status "on")}}<b>x</b>{{/if}}', '<table style="width:100%"><tr><td colspan="2">{{total}}</td></tr></table>']) assert.equal(activeIn(x), null, x);
});
test('a preview first: no price, the talk stays, and nothing is sent', async () => { const w = world({ events: [page()] }), a = await w.run({}); assert.equal(a.code, 'CONFIRM_REQUIRED'); assert.match(a.data.preview.note, /names no price/); assert.match(a.data.preview.note, /stays at HighLevel/); assert.equal(w.asked().length, 0); });
test('a page comes back as data and is stored nowhere', async () => {
  const w = world({ events: [{ status: { message: 'x' } }, { thinking: {} }, { warning: { message: 'No logo' } }, page()] }), a = await w.run({ confirm: true }); assert.deepEqual([a.data.outcome, a.data.stored, a.data.html, a.data.css, a.data.modelRead, a.data.modelWrote, a.data.warnings, a.data.cannotBeStored], ['draft', false, '<h1>Rye &amp; Oat</h1>', 'h1{color:brown}', 12, 7, ['No logo'], undefined]); assert.match(a.data.note, /data from outside/); assert.match(a.data.note, /NOTHING is stored/);
  const [c] = w.asked(); assert.equal(w.asked().length, 1); assert.deepEqual(c.o, { frames: true }); assert.deepEqual([Object.keys(c.body), c.body.documentTypeId, c.body.paperSize, c.body.userPrompt], [['documentTypeId', 'paperSize', 'userPrompt', 'excludedFieldPaths'], 'K1', 'PAPER_SIZE_A4', P]); assert.match(c.path, /^\/layout-management\/layout_management\.v1\.AIService\/Chat$/);
  const more = world({ events: [page()] }); await more.run({ html: '<p>a</p>', paper: 'LETTER', documentKind: 'quote', confirm: true }); const b = more.asked()[0].body; assert.deepEqual([b.currentHandlebars, b.currentCss, b.paperSize, b.documentTypeId], ['<p>a</p>', '', 'PAPER_SIZE_LETTER', 'K2']);
});
test('a page that runs something is given back with the word that it cannot be stored', async () => { for (const more of [{ htmlContent: '<p>a</p><script>x</script>' }, { htmlContent: '<img onerror="x">' }, ...PAST.map((htmlContent) => ({ htmlContent })), { cssContent: 'a{b:url("data:text/html,x")}' }]) { const a = await world({ events: [page(more)] }).run({ confirm: true }); assert.equal(a.ok, true); assert.match(a.data.cannotBeStored, /refuse it/); } });
test('each address outside is named before anybody stores the page', async () => {
  const a = await world({ events: [page({ htmlContent: '<svg xmlns="http://www.w3.org/2000/svg"></svg><img src="https://pictures.example.com/a.png"><img src="https://pictures.example.com/a.png"><img src="&#47;&#47;cdn.example.com/b.png"><p>10 // 20 and a/b</p>', cssContent: '@font-face{src:url(https://fonts.example.com/f.woff2)}' })] }).run({ confirm: true }); assert.deepEqual(a.data.outside, ['https://pictures.example.com/a.png', '//cdn.example.com/b.png', 'https://fonts.example.com/f.woff2']); assert.match(a.data.outsideNote, /before create/); assert.equal((await world({ events: [page()] }).run({ confirm: true })).data.outside, undefined);
});
test('only questions: a clear result, and no page', async () => { const a = await world({ events: [{ clarification: { questions: [{ id: 'q', text: 'Which colour?' }] } }] }).run({ confirm: true }); assert.deepEqual([a.ok, a.data.outcome, a.data.questions.length, 'html' in a.data], [true, 'questions', 1, false]); assert.match(a.data.note, /wrote NO page/); });
test('an error, a fault of the stream, an end without a page, and a request that breaks off: never half a page', async () => {
  for (const answer of [{ fault: 'the answer was cut off' }, { events: [page()], error: { code: 'internal', message: 'x' } }, { events: [page(), { error: { code: 'docl-5000001', message: 'x' } }] }, { events: [page(), { error: 'quota' }] }, { events: [{ error: null }, page()] }, { events: [{ error: ['x'] }, page()] }, { events: [] }, { events: [{ status: { message: 'x' } }] }, { events: [page({ htmlContent: '' })] }, { events: [page({ htmlContent: undefined })] }, new Error('socket hang up'), { ok: false, status: 502, json: null }, { ok: true, status: 200, json: {} }]) {
    const w = world(answer), a = await w.run({ confirm: true }), why = JSON.stringify(answer); assert.equal(a.ok, false, why); assert.match(a.detail, /There is no page, and nothing is stored/, why); assert.match(a.remediation, /ask the user before/, why); assert.ok(!JSON.stringify(a).includes('<h1>'), why); assert.equal(w.asked().length, 1, why);
  }
  const no = await world({ ok: false, status: 403, json: { message: 'no' } }).run({ confirm: true }); assert.equal(no.ok, false); assert.ok(!/broke off/.test(no.detail)); await assert.rejects(world(Object.assign(new Error('x'), { code: 'TOKEN_EXPIRED' })).run({ confirm: true }), { code: 'TOKEN_EXPIRED' });
});
test('refused before the AI is asked: no words, a word of another action, css alone, an unknown kind; and prompt belongs to this action only', async () => {
  for (const args of [{ prompt: undefined }, { prompt: '  ' }, { layoutId: 'L1' }, { name: 'x' }, { css: 'p{}' }, { documentKind: 'poem' }]) { const w = world({ events: [page()] }); assert.equal((await w.run({ ...args, confirm: true })).ok, false, JSON.stringify(args)); assert.equal(w.asked().length, 0); }
  await assert.rejects(async () => world({ events: [] }).run({ prompt: 'x'.repeat(1001) })); const w = world({ events: [] }); assert.equal((await w.run({ action: 'create', name: 'x', html: '<p>x</p>', confirm: true })).ok, false); assert.equal(w.calls.length, 0);
});
test('the net knows that this request stores nothing', () => assert.ok(WRITE_RULES.manage_document_layouts.reads.some((x) => x.endsWith('AIService/Chat'))));
