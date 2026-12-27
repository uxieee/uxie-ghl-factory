import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GhlMembershipsApi, materialKind } from './api.mjs';
import { Assessments } from './assessments.mjs';
import { Credentials } from './credentials.mjs';
import { Members } from './members.mjs';
import { Communities } from './communities.mjs';

function stubGateway(responses = []) {
  const calls = [];
  return {
    loc: 'LOC1',
    uid: 'USER1',
    calls,
    async call(method, path, body, options) {
      calls.push({ method, path, body, options });
      return responses.shift() ?? { status: 200, ok: true, json: {} };
    },
  };
}

test('membership API routes backend, courses, services and credential traffic through gw.call', async () => {
  const gw = stubGateway([
    { status: 200, ok: true, json: { products: [] } },
    { status: 200, ok: true, json: { users: [] } },
    { status: 200, ok: true, json: { templates: [] } },
    { status: 200, ok: true, json: { submissions: [] } },
  ]);
  const api = new GhlMembershipsApi({ gw });

  await api.listProducts();
  await new Members(api).listPortalUsers();
  await new Credentials(api).listTemplates();
  await new Assessments(api).listSubmissions();

  assert.deepEqual(gw.calls.map(({ method, path, options }) => ({ method, path, options })), [
    {
      method: 'GET',
      path: '/membership/locations/LOC1/products?doNotIncludeOffers=true&sendCustomizations=true',
      options: { base: 'https://backend.leadconnectorhq.com', headers: { sourceid: 'LOC1' } },
    },
    {
      method: 'GET',
      path: '/clientclub/LOC1/users/search-users?searchText=&pageNo=1&limit=50',
      options: { base: 'https://services.leadconnectorhq.com', headers: { sourceid: 'LOC1' } },
    },
    {
      method: 'GET',
      path: '/certificates/locations/LOC1/templates?skip=0&limit=50&search=',
      options: { base: 'https://backend.leadconnectorhq.com', headers: { sourceid: 'LOC1' } },
    },
    {
      method: 'GET',
      path: '/membership/locations/LOC1/assessments/quiz/assessmentStatus/location/submission?pageNumber=1&pageSize=20&searchText=',
      options: { base: 'https://services.leadconnectorhq.com', headers: { sourceid: 'LOC1' } },
    },
  ]);
});

test('gateway failures preserve CLI throwing behavior and the structured response', async () => {
  const response = { status: 422, ok: false, json: { message: 'bad spec' } };
  const api = new GhlMembershipsApi({ gw: stubGateway([response]) });

  await assert.rejects(api.createProduct({ title: 'bad' }), (error) => {
    assert.match(error.message, /422 on POST/);
    assert.equal(error.gatewayResponse, response);
    return true;
  });
});

test('member community rail uses an injected gateway with PORTAL_USER headers', async () => {
  const adminGw = stubGateway();
  const memberGw = stubGateway([{ status: 200, ok: true, json: [] }]);
  const member = new Communities(new GhlMembershipsApi({ gw: adminGw }))
    .asMember({ gw: memberGw, groupId: 'GROUP1' });

  await member.channels();
  assert.deepEqual(memberGw.calls[0], {
    method: 'GET',
    path: '/clientportal-middleware/communities/LOC1/groups/GROUP1/channels',
    body: undefined,
    options: {
      base: 'https://services.leadconnectorhq.com',
      headers: {
        source: 'PORTAL_USER',
        version: '2023-02-21',
        'x-location-id': 'LOC1',
        'x-group-id': 'GROUP1',
        'x-platform-details': 'web',
        'x-app-version': 'web',
        accept: 'application/json',
        'content-type': 'application/json',
      },
    },
  });
});

test('local media fails closed before filesystem access on a gateway without raw-upload support', async () => {
  const api = new GhlMembershipsApi({ gw: stubGateway() });
  await assert.rejects(
    api.uploadMaterial({ filePath: '/does/not/exist.pdf', postId: 'POST1' }),
    (error) => error.code === 'LOCAL_MEDIA_UNAVAILABLE',
  );
});

// ── w8-7: createOffer refuses a paid offer with no explicit amount and currency (QA review focus 5) ──────────────────────
test('w8-7: a paid offer with no explicit currency is refused, not created as EUR', async () => {
  const gw = stubGateway([{ status: 201, ok: true, json: { id: 'OFFER1' } }]);
  const api = new GhlMembershipsApi({ gw });
  assert.throws(() => api.createOffer({ title: 'Paid', productIds: ['P1'], type: 'onetime', amount: 10 }), /currency/);
  assert.equal(gw.calls.length, 0, 'no account call when refused');
});

test('w8-7: a paid offer with amount 0 or no amount is refused', async () => {
  const gw = stubGateway([{ status: 201, ok: true, json: { id: 'OFFER1' } }]);
  const api = new GhlMembershipsApi({ gw });
  assert.throws(() => api.createOffer({ title: 'Paid', productIds: ['P1'], type: 'onetime', amount: 0, currency: 'EUR' }), /amount/);
  assert.throws(() => api.createOffer({ title: 'Paid', productIds: ['P1'], type: 'onetime', currency: 'EUR' }), /amount/);
  assert.equal(gw.calls.length, 0);
});

test('w8-7: free stays the default, and carries an explicit zero amount and EUR', async () => {
  const gw = stubGateway([{ status: 201, ok: true, json: { id: 'OFFER1' } }]);
  const api = new GhlMembershipsApi({ gw });
  await api.createOffer({ title: 'Free', productIds: ['P1'] });
  assert.equal(gw.calls[0].body.type, 'free');
  assert.equal(gw.calls[0].body.amount, 0);
  assert.equal(gw.calls[0].body.currency, 'EUR');
});

test('w8-7: a subscription carries its interval and an explicit amount and currency', async () => {
  const gw = stubGateway([{ status: 201, ok: true, json: { id: 'OFFER1' } }]);
  const api = new GhlMembershipsApi({ gw });
  await api.createOffer({ title: 'Sub', productIds: ['P1'], type: 'subscription', amount: 10, currency: 'GBP', interval: 'month', intervalCount: 1 });
  assert.equal(gw.calls[0].body.type, 'subscription');
  assert.equal(gw.calls[0].body.interval, 'month');
  assert.equal(gw.calls[0].body.currency, 'GBP');
  assert.equal(gw.calls[0].body.amount, 10);
});

// bl-797 (RED first, then the default holds): a text-only lesson has no text content type. GHL stores it as
// 'video' with its text in description. course-builder passes contentType undefined on purpose, so the
// createPost default must turn undefined into 'video'. Reverting that default makes these fail.
test('bl-797: a text-only lesson sent with contentType undefined goes out as video, text in description', async () => {
  const gw = stubGateway([{ status: 200, ok: true, json: { id: 'P1' } }]);
  const api = new GhlMembershipsApi({ gw });
  await api.createPost({ title: 'Text', description: '<p>body</p>', categoryId: 'C1', productId: 'PR1',
    sequenceNo: 0, contentType: undefined, visibility: 'draft' });
  assert.equal(gw.calls[0].body.contentType, 'video');
  assert.equal(gw.calls[0].body.description, '<p>body</p>');
});

test('bl-797: a text-only lesson with contentType omitted entirely goes out as video', async () => {
  const gw = stubGateway([{ status: 200, ok: true, json: { id: 'P2' } }]);
  const api = new GhlMembershipsApi({ gw });
  await api.createPost({ title: 'Text', description: '<p>body</p>', categoryId: 'C1', productId: 'PR1' });
  assert.equal(gw.calls[0].body.contentType, 'video');
});

// ── bl-1396: audio lessons use the audios rail (signed-url type audios, POST /audios), not the video rail ──────────────────
test('bl-1396: uploadAudio sends type audios, an audio licence and binds through POST /audios', async () => {
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'bl1396-'));
  try {
    const file = join(dir, 'probe.mp3'); writeFileSync(file, Buffer.from([0xff, 0xfb, 0x90, 0x00]));
    const gw = stubGateway([
      { status: 201, ok: true, json: { signedUrl: 'https://storage.example/u', path: 'courses/LOC1/audios/abc.mp3', bucket: 'B1' } },
      { status: 201, ok: true, json: { licenseId: 'LIC1' } },
      { status: 200, ok: true, json: { id: 'A1' } },
    ]);
    const api = new GhlMembershipsApi({ gw });
    api.assertLocalMediaGateway = () => {};
    const puts = []; api.putBytes = async (url, _b, type) => { puts.push({ url, type }); };
    const out = await api.uploadAudio({ filePath: file, postId: 'POST1', title: 'T' });
    assert.equal(out.licenseId, 'LIC1');
    assert.deepEqual(puts, [{ url: 'https://storage.example/u', type: 'audio/mpeg' }]);
    const [s, l, b] = gw.calls;
    assert.equal(s.body.type, 'audios');
    assert.match(s.path, /\/assets\/signed-url\/upload$/);
    assert.equal(l.body.asset.sourceEntityType, 'audios');
    assert.equal(l.body.assetType, 'audio');
    assert.equal(l.body.path, 'courses/LOC1/audios/abc.mp3');
    assert.equal(b.method, 'POST');
    assert.equal(b.path, '/membership/locations/LOC1/audios');
    assert.equal(b.body.postId, 'POST1');
    assert.equal(b.body.assetsLicenseId, 'LIC1');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a file of a lesson goes up with its own kind: a picture as "image", a Word file with its own type, and an unknown kind not at all', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'lesson-files-'));
  try {
    for (const [name, mime, type] of [['a.pdf', 'application/pdf', 'pdf'], ['b.DOCX', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'pdf'], ['c.png', 'image/png', 'image']]) {
      const file = join(dir, name); writeFileSync(file, Buffer.from('x')); const calls = [];
      const api = new GhlMembershipsApi({ gw: { loc: 'LOC1', uid: 'U1', capabilities: { unauthenticatedRawUpload: true }, call: async (method, path, body, o) => { calls.push({ method, path, body, o }); return { ok: true, status: 200, json: path.endsWith('/media/signed-url') ? { url: 'https://storage.example/u', unsignedUrl: 'https://storage.example/open' } : {} }; } }, log: () => {} });
      await api.uploadMaterial({ filePath: file, postId: 'POST1' });
      assert.deepEqual([calls[0].body.type, calls.at(-1).body.type, calls.at(-1).body.title], [mime, type, name]); assert.equal(Object.entries(calls[1].o.headers ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1], mime);
    }
    assert.equal(materialKind('x.zip'), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
