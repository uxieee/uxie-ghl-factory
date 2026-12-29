// The frames of a Connect stream, and a whole request through the gateway with them. Every value is invented.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FRAMES_TYPE, MOST_FRAME_BYTES, frameOf, framesOf } from '../core/connect-frames.mjs';
import { makeGateway } from '../core/gateway.mjs';
import { plainDir } from './helpers/plain-dir.mjs';

const flagged = (flag, o) => { const b = frameOf(o); b[0] = flag; return b; }, END = flagged(2, {}), PAGE = { applied: { htmlContent: '<p>Rye – Brot €</p>', cssContent: '' } };

test('one message goes out with its length in bytes, and comes back the same', () => {
  const b = frameOf(PAGE); assert.deepEqual([b[0], b.readUInt32BE(1)], [0, b.length - 5]); assert.ok(b.length - 5 > JSON.stringify(PAGE).length, 'bytes, not letters');
  assert.deepEqual(framesOf(Buffer.concat([frameOf({ status: { message: 'a' } }), b, END])), { events: [{ status: { message: 'a' } }, PAGE] }); assert.deepEqual(framesOf(END), { events: [] });
  const long = { status: { message: 'x'.repeat(70_000) } }; assert.deepEqual(framesOf(Buffer.concat([frameOf(long), END])).events, [long]);
});
test('a stream that nobody can read as a whole is a fault, and gives back nothing of it', () => {
  const b = frameOf(PAGE), bad = { 'no end': b, 'nothing at all': Buffer.alloc(0), 'half a head': Buffer.concat([b, Buffer.from([0, 0])]), 'half a frame': b.subarray(0, 20), 'half an end': Buffer.concat([b, flagged(2, { a: 1 }).subarray(0, 7)]), 'a compressed frame': Buffer.concat([flagged(1, PAGE), END]), 'a compressed end': Buffer.concat([b, flagged(3, {})]), 'an unknown flag': Buffer.concat([flagged(64, PAGE), END]),
    'no clean UTF-8': Buffer.concat([Buffer.from([0, 0, 0, 0, 9]), Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('"}'), END]), 'no clean UTF-8 in the end': Buffer.concat([b, Buffer.from([2, 0, 0, 0, 9]), Buffer.from('{"a":"'), Buffer.from([0xff]), Buffer.from('"}')]),
    'behind the end': Buffer.concat([b, END, b]), 'no JSON': Buffer.concat([Buffer.from([0, 0, 0, 0, 1, 123]), END]), 'a list': Buffer.concat([frameOf([]), END]) };
  for (const [why, bytes] of Object.entries(bad)) { const r = framesOf(bytes); assert.equal(typeof r.fault, 'string', why); assert.deepEqual(Object.keys(r), ['fault'], why); }
});
test('an error in the last frame is an error', () => assert.deepEqual(framesOf(Buffer.concat([frameOf(PAGE), flagged(2, { error: { code: 'resource_exhausted', message: 'later' } })])).error, { code: 'resource_exhausted', message: 'later' }));
test('whatever stands in the last frame beside "metadata" is an error, in each form', () => {
  const end = (o) => framesOf(Buffer.concat([frameOf(PAGE), flagged(2, o)])).error; assert.equal(end({ metadata: { a: ['b'] } }), undefined); assert.equal(end({}), undefined);
  for (const [o, want] of [[{ error: 'quota' }, { code: 'unknown', message: 'quota' }], [{ code: 'internal' }, { code: 'internal', message: '' }], [{ error: ['x'] }, { code: 'unknown', message: '' }], [{ error: null }, { code: 'unknown', message: '' }], [{ error: {} }, { code: 'unknown', message: '' }], [{ error: { code: 7 }, metadata: {} }, { code: 'unknown', message: '' }], [{ anything: 1 }, { code: 'unknown', message: '' }]]) assert.deepEqual(end(o), want, JSON.stringify(o));
});

const inDir = async (go) => { const dir = plainDir('frames'); try { const file = join(dir, 'token.txt'), part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url'); writeFileSync(file, `Bearer ${part({ alg: 'none' })}.${part({ exp: 4_000_000_000, authClassId: 'U1' })}.x\n`); return await go(file); } finally { rmSync(dir, { recursive: true, force: true }); } };
const web = (answer) => { const sent = []; return { sent, fetchImpl: async (url, o) => { sent.push({ url, ...o }); return answer(); } }; };
const ask = (file, w, o = { frames: true }) => makeGateway({ tokenFile: file, loc: 'LOC1', fetchImpl: w.fetchImpl, sleepImpl: async () => {} }).call('POST', '/layout-management/layout_management.v1.AIService/Chat', { userPrompt: 'Rye' }, o);

test('the gateway sends a frame and reads the frames; without the word for it nothing is new', () => inDir(async (file) => {
  const w = web(() => new Response(Buffer.concat([frameOf(PAGE), END]), { status: 200, headers: { 'content-type': FRAMES_TYPE } })), r = await ask(file, w); assert.deepEqual(r, { status: 200, ok: true, json: null, frames: { events: [PAGE] } });
  const [s] = w.sent; assert.deepEqual([s.headers['content-type'], s.headers['connect-protocol-version'], s.headers.locationid], [FRAMES_TYPE, '1', 'LOC1']); assert.deepEqual(framesOf(Buffer.concat([s.body, END])).events, [{ userPrompt: 'Rye' }]);
  const plain = web(() => new Response('{"a":1}', { status: 200, headers: { 'content-type': 'application/json' } })); assert.deepEqual((await ask(file, plain, {})).json, { a: 1 }); assert.equal(plain.sent[0].headers['content-type'], 'application/json'); assert.equal(plain.sent[0].body, '{"userPrompt":"Rye"}'); assert.equal(plain.sent[0].headers['connect-protocol-version'], undefined);
}));
test('the gateway: no stream, a stream that breaks, one that is too large, and a refusal', () => inDir(async (file) => {
  const type = { 'content-type': FRAMES_TYPE }; assert.match((await ask(file, web(() => new Response('<html>', { status: 200, headers: { 'content-type': 'text/html' } })))).frames.fault, /no stream/);
  const broken = () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(frameOf(PAGE))); }, pull(c) { c.error(new Error('reset')); } }), { status: 200, headers: type }); assert.deepEqual((await ask(file, web(broken))).frames, { fault: 'the answer was cut off' });
  let stopped = false; const endless = () => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); }, cancel() { stopped = true; } }), { status: 200, headers: type }); assert.match((await ask(file, web(endless))).frames.fault, new RegExp(`larger than ${MOST_FRAME_BYTES / 1e6} MB`)); assert.equal(stopped, true, 'it is given up while it comes in');
  const no = await ask(file, web(() => new Response('{"code":"permission_denied"}', { status: 403, headers: { 'content-type': 'application/json' } }))); assert.deepEqual([no.ok, no.status, no.json.code, no.frames], [false, 403, 'permission_denied', undefined]);
}));
