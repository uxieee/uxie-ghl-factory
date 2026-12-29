// The sound of a question for Ask AI (upload_file_to_place, place "question_sound") against a fake HighLevel. Every value is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { makePlaceFileTools } from '../core/place-files.mjs';
import { WRITE_RULES } from '../core/write-rules.mjs';
import { plainDir } from './helpers/plain-dir.mjs';

const LOC = 'FAKELOC0001FAKELOC01', AGENCY = 'FAKEAGENCY1', AT = `/copilot/ask-ai/dictation/transcribe?companyId=${AGENCY}&locationId=${LOC}`, tool = makePlaceFileTools({ describe: (_, t) => t, schema: (x) => x, guard: async (go) => go() })[0];
const M4A = Buffer.concat([Buffer.from('0000001c667479704d344120', 'hex'), Buffer.alloc(40)]), WEBM = Buffer.concat([Buffer.from('1a45dfa3', 'hex'), Buffer.alloc(40)]), OGG = Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]);
const inDir = async (go) => { const dir = plainDir('place-sound'); try { return await go((n, b) => { const p = join(dir, n); writeFileSync(p, b); return p; }); } finally { rmSync(dir, { recursive: true, force: true }); } };
const crm = (answer = { ok: true, status: 200, json: { success: true, transcription: 'How do I bake rye bread?', wordCount: 6 } }, companyId = AGENCY) => { const calls = []; return { calls, companyId, call: async (method, path, body, o) => { calls.push({ method, path, body, o }); if (answer instanceof Error) throw answer; return answer; } }; };
const run = (args, gw) => tool.handler({ locationId: LOC, place: 'question_sound', ...args }, { state: {}, makeGw: () => gw });

test('a look sends nothing; then one form, and the answer holds the words and asks Ask AI nothing', () => inDir(async (put) => {
  const filePath = put('My question.m4a', M4A), look = crm(), l = await run({ filePath }, look); assert.equal(l.data.preview, true); assert.match(l.data.note, /names no price/); assert.equal(look.calls.length, 0);
  for (const [name, bytes, kind, language] of [['My question.m4a', M4A, 'audio/mp4', undefined], ['q.webm', WEBM, 'audio/webm', 'pt-BR'], ['q.ogg', OGG, 'audio/ogg', 'de']]) {
    const gw = crm(), r = await run({ filePath: put(name, bytes), language, confirm: true }, gw); assert.deepEqual([r.data.words, r.data.wordCount, r.data.language], ['How do I bake rye bread?', 6, language ?? 'en']); assert.match(r.data.note, /Ask AI was asked nothing/);
    const [c, ...more] = gw.calls; assert.equal(more.length, 0); assert.deepEqual([c.method, c.path, c.o.base], ['POST', AT, 'https://services.leadconnectorhq.com']);
    assert.deepEqual([[...c.body.keys()], c.body.get('provider'), c.body.get('language')], [['audio', 'provider', 'language'], 'deepgram', language ?? 'en']); const f = c.body.get('audio'); assert.deepEqual([f.name, f.type, f.size], [`dictation.${name.split('.').at(-1)}`, kind, bytes.length]);
  }
  assert.equal((await run({ filePath, confirm: true }, crm({ ok: true, status: 200, json: { transcription: 'Rye' } }))).data.wordCount, null, 'an answer without the count');
}));
test('no words is no success: a no in a good answer, silence, an answer of another form, a refusal, and a request that breaks off', () => inDir(async (put) => {
  const filePath = put('q.m4a', M4A), good = (json) => ({ ok: true, status: 200, json });
  for (const json of [{ success: false, errorType: 'NO_SPEECH_DETECTED', transcription: 'x' }, { transcription: '  ' }, {}, null, 'text', [], { transcription: 5 }]) { const gw = crm(good(json)), r = await run({ filePath, confirm: true }, gw); assert.equal(r.ok, false, JSON.stringify(json)); assert.equal(gw.calls.length, 1); }
  const no = await run({ filePath, confirm: true }, crm({ ok: false, status: 422, json: { message: 'x' } })); assert.equal(no.ok, false); assert.ok(!/broke off/.test(no.detail));
  for (const cut of [new Error('socket hang up'), { ok: false, status: 502, json: null }, { ok: false, status: 0, json: null }]) { const gw = crm(cut), r = await run({ filePath, confirm: true }, gw); assert.match(r.detail, /broke off/); assert.match(r.remediation, /ask the user/); assert.equal(gw.calls.length, 1); }
  await assert.rejects(run({ filePath, confirm: true }, crm(Object.assign(new Error('x'), { code: 'TOKEN_EXPIRED' }))), { code: 'TOKEN_EXPIRED' });
}));
test('another kind of file, a language of another form, a part of another place, and a login without its agency stay here', () => inDir(async (put) => {
  const filePath = put('q.m4a', M4A);
  for (const more of [{ filePath: put('q.wav', M4A) }, { filePath: put('false.webm', M4A) }, { filePath, language: 'English' }, { filePath, language: 'en\r\nx' }, { filePath, menuItemId: 'x' }, { filePath, documentName: 'x' }, { filePath, fontRights: true }]) { const gw = crm(); assert.equal((await run({ ...more, confirm: true }, gw)).ok, false, JSON.stringify(more)); assert.equal(gw.calls.length, 0); }
  const none = crm(undefined, null); assert.match((await run({ filePath, confirm: true }, none)).detail, /does not name its agency/); assert.equal(none.calls.length, 0);
  const dish = crm(); assert.equal((await tool.handler({ locationId: LOC, place: 'menu_file', filePath, language: 'en', confirm: true }, { state: {}, makeGw: () => dish })).ok, false); assert.equal(dish.calls.length, 0);
}));
test('the net knows that this request changes nothing', () => assert.ok(WRITE_RULES.upload_file_to_place.reads.includes('POST /copilot/ask-ai/dictation/transcribe')));
