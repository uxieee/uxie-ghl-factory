import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';

const LOC = 'FAKELOC0001';
const UID = 'FAKEUSER0001';
const T = (n) => TOOLS.find((t) => t.name === n);
const run = (name, args, fx) => T(name).handler({ locationId: LOC, ...args }, { state: {}, makeGw: (o) => { assert.equal(o.rail, 'jwt'); return fx.gw; } });
const writes = (fx) => fx.gw.calls.filter((x) => x.method !== 'GET');

const fakeGw = ({ templates = [], html = {}, workflows = [], ignoreWrites = false, uid = UID } = {}) => {
  const store = new Map(templates.map((x) => [x.id, { ...x }]));
  const bodies = new Map(Object.entries(html));
  let n = 0; const mint = () => `FAKENEW${String(++n).padStart(4, '0')}`;
  const calls = [];
  const gw = {
    uid, calls,
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'GET' && path.startsWith('/emails/builder?')) {
        const rows = [...store.values()];
        return { ok: true, status: 200, json: { builders: rows, total: rows.length } };
      }
      if (method === 'POST' && path === '/emails/builder') {
        const id = mint(); store.set(id, { id, name: body.name, title: body.title, type: body.type });
        return { ok: true, status: 201, json: { id } };
      }
      if (method === 'POST' && path === '/emails/builder/data') {
        if (!body.updatedBy) return { ok: false, status: 422, json: { message: 'updatedBy is required' } };
        if (!ignoreWrites) bodies.set(body.templateId, `${body.html}<!-- stored -->`);
        return { ok: true, status: 201, json: { ok: true } };
      }
      let m = path.match(new RegExp(`^/emails/builder/meta/${LOC}/([^/?]+)$`));
      if (m && method === 'GET') { const row = store.get(m[1]); return row ? { ok: true, status: 200, json: { id: row.id, name: row.name, type: row.type } } : { ok: false, status: 404, json: { message: 'not found' } }; }
      m = path.match(new RegExp(`^/emails/builder/data/${LOC}/([^/?]+)`));
      if (m && method === 'GET') return { ok: true, status: 200, json: { editorData: { html: bodies.get(m[1]) ?? '' }, name: store.get(m[1])?.name } };
      m = path.match(new RegExp(`^/emails/builder/${LOC}/([^/?]+)$`));
      if (m && method === 'DELETE') { store.delete(m[1]); bodies.delete(m[1]); return { ok: true, status: 200, json: { success: true } }; }
      if (method === 'POST' && path === '/workflows/es/search') return { ok: true, status: 200, json: { workflows, count: workflows.length } };
      throw new Error(`unexpected call ${method} ${path}`);
    },
  };
  return { gw, store, bodies };
};

test('the five email template tools are registered on the backend host', () => {
  for (const n of ['list_email_templates', 'get_email_template', 'create_email_template', 'update_email_template', 'delete_email_template']) {
    const t = T(n); assert.ok(t, n);
    for (const cap of t.capabilities) assert.equal(cap.origin, 'https://backend.leadconnectorhq.com', `${n} ${cap.path}`);
  }
});

test('list_email_templates returns rows and reads only', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', title: 'Welcome', type: 'html' }] });
  const a = await run('list_email_templates', {}, fx);
  assert.equal(a.ok, true); assert.equal(a.data.count, 1); assert.equal(a.data.templates[0].name, 'Welcome');
  assert.equal(writes(fx).length, 0);
});

test('get_email_template finds the text in editorData and names the workflow that uses it', async () => {
  const fx = fakeGw({
    templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }],
    html: { FAKETPL1: '<p>Hello there</p>' },
    workflows: [{ id: 'STEP1', workflowId: 'WF1', name: 'Nurture', attributes: { template_id: 'FAKETPL1' } }, { id: 'STEP2', workflowId: 'WF2', attributes: { template_id: 'OTHER' } }],
  });
  const a = await run('get_email_template', { templateId: 'FAKETPL1' }, fx);
  assert.equal(a.ok, true); assert.match(a.data.html, /Hello there/); assert.equal(a.data.workflows.length, 1); assert.equal(a.data.workflows[0].workflowId, 'WF1');
});

test('create_email_template previews, then writes with the signed-in user and reads the text back even when the bytes differ', async () => {
  const fx = fakeGw();
  const p = await run('create_email_template', { name: 'TEST welcome', html: '<p>First text</p>' }, fx);
  assert.equal(p.data.preview, true); assert.equal(writes(fx).length, 0);
  const r = await run('create_email_template', { name: 'TEST welcome', html: '<p>First text</p>', confirm: true }, fx);
  assert.equal(r.data.outcome, 'created'); assert.equal(r.data.holdsText, true); assert.equal(r.data.sameBytes, false);
  assert.equal(writes(fx)[0].body.updatedBy, UID); assert.equal(writes(fx)[1].body.updatedBy, UID);
});

test('create_email_template refuses a login with no signed-in user', async () => {
  const fx = fakeGw({ uid: '' });
  const r = await run('create_email_template', { name: 'TEST welcome', html: '<p>First text</p>', confirm: true }, fx);
  assert.equal(r.ok, false); assert.equal(writes(fx).length, 0);
});

test('update_email_template refuses a wrong expectedName, then writes and reads the new text', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }], html: { FAKETPL1: '<p>Old</p>' } });
  const no = await run('update_email_template', { templateId: 'FAKETPL1', expectedName: 'Other', html: '<p>New text</p>', confirm: true }, fx);
  assert.equal(no.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('update_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', html: '<p>New text</p>', confirm: true }, fx);
  assert.equal(r.data.outcome, 'applied'); assert.match(r.data.after.html, /New text/);
});

test('delete_email_template needs the id and the name, then proves the row is gone', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }] });
  const no = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Other', confirm: true }, fx);
  assert.equal(no.ok, false); assert.equal(writes(fx).length, 0);
  const r = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', confirm: true }, fx);
  assert.equal(r.data.outcome, 'deleted'); assert.equal(fx.store.size, 0);
});

test('delete_email_template refuses a login with no signed-in user', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }], uid: '' });
  const r = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', confirm: true }, fx);
  assert.equal(r.ok, false); assert.equal(fx.gw.calls.filter((x) => x.method === 'DELETE').length, 0);
  assert.equal(fx.store.size, 1);
});

test('delete_email_template is unclear when the list after the delete cannot be read', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }] });
  const inner = fx.gw.call;
  let deleted = false;
  fx.gw.call = async (method, path, body) => {
    if (method === 'DELETE') { deleted = true; return inner(method, path, body); }
    if (deleted && method === 'GET' && path.startsWith('/emails/builder?')) return { ok: false, status: 500, json: { message: 'no' } };
    return inner(method, path, body);
  };
  const r = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', confirm: true }, fx);
  assert.equal(r.ok, false); assert.equal(r.code, 'VERIFY_UNCLEAR');
});

test('update and delete refuse when the list shows two rows with the same id', async () => {
  const fx = fakeGw({ templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }], html: { FAKETPL1: '<p>Old</p>' } });
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    if (method === 'GET' && path.startsWith('/emails/builder?')) {
      return { ok: true, status: 200, json: { builders: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }, { id: 'FAKETPL1', name: 'Welcome', type: 'html' }], total: 2 } };
    }
    return inner(method, path, body);
  };
  const change = await run('update_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', html: '<p>New text</p>', confirm: true }, fx);
  assert.equal(change.ok, false); assert.match(change.detail, /2 rows carry that id/);
  const gone = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', confirm: true }, fx);
  assert.equal(gone.ok, false); assert.match(gone.detail, /2 rows carry that id/);
  assert.equal(writes(fx).length, 0);
});

test('create of tag-only HTML is not called stored when the read-back holds other HTML', async () => {
  const fx = fakeGw();
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    const r = await inner(method, path, body);
    if (method === 'GET' && path.includes('/emails/builder/data/')) return { ok: true, status: 200, json: { editorData: { html: '<p>completely different stored body</p>' } } };
    return r;
  };
  const empty = await run('create_email_template', { name: 'TEST empty', html: '<p></p>', confirm: true }, fx);
  assert.equal(empty.data.holdsText, false); assert.equal(empty.data.outcome, 'unconfirmed');
  const br = await run('create_email_template', { name: 'TEST break', html: '<br>', confirm: true }, fx);
  assert.equal(br.data.holdsText, false); assert.equal(br.data.outcome, 'unconfirmed');
});

test('create does not count the template name or a short letter as the stored HTML', async () => {
  const fx = fakeGw();
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    const r = await inner(method, path, body);
    if (method === 'GET' && path.includes('/emails/builder/data/')) {
      return { ok: true, status: 200, json: { name: 'First text', editorData: { html: '<p>completely different stored body</p>' } } };
    }
    return r;
  };
  const named = await run('create_email_template', { name: 'First text', html: '<p>First text</p>', confirm: true }, fx);
  assert.equal(named.data.holdsText, false); assert.equal(named.data.outcome, 'unconfirmed');
  const short = await run('create_email_template', { name: 'TEST short', html: '<p>e</p>', confirm: true }, fx);
  assert.equal(short.data.holdsText, false); assert.equal(short.data.outcome, 'unconfirmed');
});

test('create does not count an HTML-looking name or templateSource as the stored HTML', async () => {
  const fx = fakeGw();
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    const r = await inner(method, path, body);
    if (method === 'GET' && path.includes('/emails/builder/data/')) {
      return { ok: true, status: 200, json: { name: '<p>First text</p>', templateSource: '<p>First text</p>', editorData: { html: '<p>completely different stored body</p>' } } };
    }
    return r;
  };
  const r = await run('create_email_template', { name: '<p>First text</p>', html: '<p>First text</p>', confirm: true }, fx);
  assert.equal(r.data.holdsText, false); assert.equal(r.data.outcome, 'unconfirmed');
});

test('list_email_templates keeps reading while a page is full, even when total says the list is done', async () => {
  const fx = fakeGw();
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    if (method === 'GET' && path.startsWith('/emails/builder?')) {
      const offset = Number(new URL(`https://x${path}`).searchParams.get('offset') ?? 0);
      if (offset === 0) return { ok: true, status: 200, json: { builders: Array.from({ length: 20 }, (_, i) => ({ id: `FAKEPAGE1${String(i).padStart(2, '0')}`, name: `n${i}` })), total: 20 } };
      return { ok: true, status: 200, json: { builders: [{ id: 'FAKEPAGE2', name: 'later' }], total: 20 } };
    }
    return inner(method, path, body);
  };
  const a = await run('list_email_templates', {}, fx);
  assert.equal(a.ok, true); assert.equal(a.data.count, 21); assert.equal(a.data.templates.at(-1).id, 'FAKEPAGE2');
});

test('create does not count a tag fragment as stored when the read-back holds other HTML', async () => {
  const fx = fakeGw();
  const inner = fx.gw.call;
  fx.gw.call = async (method, path, body) => {
    const r = await inner(method, path, body);
    if (method === 'GET' && path.includes('/emails/builder/data/')) return { ok: true, status: 200, json: { editorData: { html: '<p>completely different stored body</p>' } } };
    return r;
  };
  for (const html of ['<p>', '</p>', 'e', '<', 'p']) {
    const r = await run('create_email_template', { name: 'TEST frag', html, confirm: true }, fx);
    assert.equal(r.data.holdsText, false, html); assert.equal(r.data.outcome, 'unconfirmed', html);
  }
});

// ---- the check of 25 December ----
const NOTIFY = { id: 'S9', workflowId: 'WF9', type: 'internal_notification', attributes: { type: 'email', email: { template_id: 'FAKETPL1' } } };
const withCall = (fx, over) => { const inner = fx.gw.call; fx.gw.call = async (method, path, body) => (await over(method, path, body, inner)) ?? inner(method, path, body); return fx; };
const metaIs = (more) => (method, path) => (method === 'GET' && path.startsWith('/emails/builder/meta/') ? { ok: true, status: 200, json: { id: 'FAKETPL1', name: 'Welcome', type: 'html', ...more } } : null);
const one = { templates: [{ id: 'FAKETPL1', name: 'Welcome', type: 'html' }], html: { FAKETPL1: '<p>Old</p>' } };
const change = { templateId: 'FAKETPL1', expectedName: 'Welcome', html: '<p>New text here</p>', confirm: true };

test('a template of the block editor is not turned into plain HTML without a clear word', async () => {
  const fx = withCall(fakeGw(one), metaIs({ type: 'builder' }));
  for (const confirm of [false, true]) {
    const r = await run('update_email_template', { ...change, confirm }, fx);
    assert.equal(r.ok, false); assert.match(r.detail, /block editor/); assert.match(r.remediation, /replaceDesign:true/);
  }
  assert.equal(writes(fx).length, 0);
  const r = await run('update_email_template', { ...change, replaceDesign: true }, fx);
  assert.equal(r.data.outcome, 'applied');
});

test('a change keeps the preview text and the plain-text mark that HighLevel holds', async () => {
  const fx = withCall(fakeGw(one), metaIs({ previewText: 'See you soon', isPlainText: true }));
  await run('update_email_template', change, fx);
  const sent = fx.gw.calls.find((c) => c.path === '/emails/builder/data').body;
  assert.equal(sent.previewText, 'See you soon'); assert.equal(sent.isPlainText, true);
});

test('the preview of a change names the workflows that send the template', async () => {
  const fx = fakeGw({ ...one, workflows: [{ id: 'S1', workflowId: 'WF1', attributes: { template_id: 'FAKETPL1' } }] });
  const r = await run('update_email_template', { ...change, confirm: false }, fx);
  assert.equal(r.data.workflows[0].workflowId, 'WF1'); assert.equal(r.data.workflowsComplete, true);
});

test('a short search for users is asked again in one call that is big enough', async () => {
  const steps = Array.from({ length: 350 }, (_, i) => ({ id: `S${i}`, workflowId: `WF${i}`, attributes: { template_id: i === 340 ? 'FAKETPL1' : 'OTHER' } }));
  const fx = withCall(fakeGw(one), (method, path, body) => (path === '/workflows/es/search' ? { ok: true, status: 200, json: { workflows: steps.slice(0, body.pageLimit), count: 350 } } : null));
  const r = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome' }, fx);
  assert.deepEqual(r.data.workflows.map((w) => w.workflowId), ['WF340']); assert.equal(r.data.workflowsComplete, true);
});

test('when nobody can say who uses the template, the preview says so and the delete is refused', async () => {
  const fx = withCall(fakeGw(one), (method, path) => (path === '/workflows/es/search' ? { ok: false, status: 500, json: {} } : null));
  const p = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome' }, fx);
  assert.equal(p.data.workflowsComplete, false); assert.match(p.data.workflowsNote, /nobody knows/);
  const no = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', confirm: true }, fx);
  assert.equal(no.ok, false); assert.equal(fx.store.size, 1); assert.match(no.remediation, /evenIfUseUnknown/);
  const yes = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome', evenIfUseUnknown: true, confirm: true }, fx);
  assert.equal(yes.ok, true); assert.equal(yes.data.gone, true); assert.equal(fx.store.size, 0);
});

test('when the HTML of a new template is refused, the answer names the empty template that stands there', async () => {
  const fx = withCall(fakeGw(), (method, path) => (method === 'POST' && path === '/emails/builder/data' ? { ok: false, status: 422, json: { message: 'html is not valid' } } : null));
  const r = await run('create_email_template', { name: 'TEST half', html: '<p>Some text here</p>', confirm: true }, fx);
  assert.equal(r.ok, false); assert.match(r.detail, /FAKENEW0001/); assert.match(r.remediation, /update_email_template/); assert.equal(r.data.template.id, 'FAKENEW0001');
});

test('a workflow that uses the template in an internal notification counts too', async () => {
  const fx = fakeGw({ ...one, workflows: [NOTIFY] });
  const r = await run('delete_email_template', { templateId: 'FAKETPL1', expectedName: 'Welcome' }, fx);
  assert.deepEqual(r.data.workflows.map((w) => w.workflowId), ['WF9']);
  assert.deepEqual(fx.gw.calls.find((c) => c.path === '/workflows/es/search').body.filters, [{ field: 'docType', operator: 'eq', value: 'action' }]);
});

test('a template that does not say its type is not taken for plain HTML', async () => {
  const fx = withCall(fakeGw(one), (method, path) => (method === 'GET' && path.startsWith('/emails/builder/meta/') ? { ok: true, status: 200, json: { id: 'FAKETPL1', name: 'Welcome' } } : null));
  const r = await run('update_email_template', change, fx);
  assert.equal(r.ok, false); assert.match(r.detail, /does not say of which type/); assert.equal(writes(fx).length, 0);
});

test('when HighLevel does not show the preview text, the answer says that it cannot be kept', async () => {
  const fx = fakeGw(one), r = await run('update_email_template', { ...change, confirm: false }, fx);
  assert.match(r.data.previewTextNote, /empties it/);
  const known = withCall(fakeGw(one), metaIs({ previewText: 'Hi' })); assert.equal((await run('update_email_template', { ...change, confirm: false }, known)).data.previewTextNote, undefined);
});

test('a new template whose HTML gets no answer is named too', async () => {
  const fx = withCall(fakeGw(), (method, path) => { if (method === 'POST' && path === '/emails/builder/data') throw new Error('socket hang up'); return null; });
  const r = await run('create_email_template', { name: 'TEST lost', html: '<p>Some text here</p>', confirm: true }, fx);
  assert.equal(r.ok, false); assert.match(r.detail, /FAKENEW0001/); assert.match(r.remediation, /Do not create it again/);
});
