// What an order form does that its settings do not say (bl-760, bl-761, bl-1527), and two sentences on publishing and header code (bl-766, bl-1536).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { TOOLS } from './helpers/tools.mjs';
import { orderFormNotes } from '../core/order-form-notes.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name), form = (value = true) => ({ type: 'element', id: 'of', meta: 'order-form', extra: { enableMultiProductSelect: { value } } }), text = { type: 'element', id: 'h', meta: 'heading', extra: {} };
const page = (elements, more = {}) => ({ sections: [{ elements }], popupsList: [], trackingCode: { headerCode: '', footerCode: '' }, ...more }), item = (type = 'one_time', more = {}) => ({ _id: `SP${type}`, price: { _id: 'x', type }, ...more });
const BOXES = 'The form shows a checkbox for each product, and only the first is ticked.', TRIAL = 'A price with a trial shows $0 due today.', PIXEL = 'The order form calls fbq itself: SubmitApplication after step 1 (seen on a live page) and OrderFormPurchase after the payment (read in its code, not seen). With your own purchase event one sale can count twice.';

test('bl-760: checkboxes on a step with two products', () => {
  const two = [item(), item('recurring')]; assert.deepEqual(orderFormNotes(page([form()]), { products: two }), [BOXES]); assert.deepEqual(orderFormNotes(page([text], { popupsList: [{ elements: [form()] }] }), { products: two }), [BOXES], 'in a popup');
  assert.deepEqual(orderFormNotes(page([form()]), { products: [item(), item('recurring', { price: { type: 'recurring', trialPeriod: 14 } })] }), [`${BOXES} ${TRIAL}`]);
  assert.deepEqual(orderFormNotes(page([form()]), { products: null }), ['The products of this step could not be read, so nobody looked if the form shows a checkbox for each of them.']); assert.deepEqual(orderFormNotes(page([form(false)]), { products: null }), []);
  for (const [p, products] of [[page([form(false)]), two], [page([form()]), [item()]], [page([form()]), [item(), item('one_time', { bumpProduct: true })]], [page([text]), two], [page([form()]), undefined]]) assert.deepEqual(orderFormNotes(p, { products }), []);
});

test('bl-1527: an order form on a page with a pixel of its own', () => {
  const code = "<script>fbq('track', 'Purchase')</script>"; for (const p of [page([form(false)], { trackingCode: { headerCode: code } }), page([form(false), { type: 'element', id: 'c', meta: 'custom-code', extra: { customCode: { value: { rawCustomCode: code } } } }])]) assert.deepEqual(orderFormNotes(p), [PIXEL]);
  assert.deepEqual(orderFormNotes(page([form(false)]), { funnel: { trackingCodeHead: '<script>fbq ("init", "1")</script>' } }), [PIXEL]); assert.deepEqual(orderFormNotes(page([text], { trackingCode: { headerCode: code } })), []); assert.deepEqual(orderFormNotes(page([form(false)], { trackingCode: { headerCode: '<script>gtag("event")</script>' } })), []);
  const unread = (what) => [`Nobody looked for a pixel (fbq) in the code of ${what}: it could not be read. The order form calls fbq itself, by its code also after the payment, so with your own purchase event one sale can count twice.`];
  assert.deepEqual(orderFormNotes(page([form(false)]), { funnel: null }), unread('the funnel')); assert.deepEqual(orderFormNotes(page([form(false)]), { funnel: null, pageRead: false }), unread('the stored page and the funnel')); assert.deepEqual(orderFormNotes(page([text]), { funnel: null, pageRead: false }), []); assert.deepEqual(orderFormNotes(page([form(false)], { trackingCode: { headerCode: code } }), { funnel: null }), [PIXEL]);
});

/** A step with an order form page. */
function fake({ products, stored = { sections: [], settings: {}, general: {} }, funnel = {}, fails = null }) {
  const calls = []; let saved = null; const j = (json, status = 200) => ({ ok: status < 300, status, json });
  return { calls, deps: { state: {}, sleep: async () => {}, makeGw: () => ({ uid: 'U', call: async (method, path, body) => { calls.push(`${method} ${path}`); if (fails && path.startsWith(fails)) return j({}, 500);
    if (method !== 'GET') { if (path.includes('/autosave/')) saved = body.pageData; return j({}, 201); }
    if (path.startsWith('/funnels/funnel/fetch/')) return j({ _id: 'F1', steps: [{ id: 'ST1', name: 'Order', pages: ['P1'] }], ...funnel }); if (path.startsWith('/funnels/page/')) return j({ _id: 'P1', locationId: 'LOC', funnelId: 'F1', meta: { title: 'T', language: 'en' } });
    if (path.startsWith('/funnels/builder/page/data')) return j(structuredClone(saved ?? stored)); if (path.startsWith('/funnels/builder/get-versions')) return j([]); if (path.startsWith('/funnels/order-form/products/')) return j({ products }); return j({}, 404); } }) } };
}
const build = (args, f) => tool('build_funnel_page').handler({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'ST1', ...args }, f.deps);

test('a full build says it in the preview and in the answer, with the code that the page keeps', async () => {
  const sections = [{ columns: [{ elements: [{ meta: 'order-form' }] }] }], world = { products: [item(), item('recurring')], stored: { sections: [], settings: {}, general: {}, trackingCode: { headerCode: '<script>fbq("init","1")</script>', footerCode: '' } } };
  for (const confirm of [false, true]) { const r = await build({ sections, confirm }, fake(world)); assert.equal(r.ok, confirm, JSON.stringify(r).slice(0, 500)); assert.deepEqual((r.data.preview ?? r.data).orderForm ?? r.data.orderForm, [BOXES, PIXEL]); }
  const plain = await build({ sections, confirm: false }, fake({ products: [item()] })); assert.equal('orderForm' in plain.data.preview, false);
  const own = await build({ sections, confirm: false }, fake({ products: [item()], funnel: { trackingCodeHead: '<script>fbq("init","1")</script>' } })); assert.deepEqual(own.data.preview.orderForm, [PIXEL], 'the code of the funnel');
  for (const [fails, what] of [['/funnels/builder/page/data', /in the code of the stored page: it could not be read/], ['/funnels/funnel/fetch/', /in the code of the funnel: it could not be read/]]) { const r = await build({ sections, confirm: false }, fake({ products: [item()], fails })); assert.equal(r.code, 'CONFIRM_REQUIRED', fails); assert.match(r.data.preview.orderForm?.[0] ?? '', what); }
});

test('an edit says it only when this edit brings it in, and asks for the products only then', async () => {
  const world = { products: [item(), item('recurring')] }, first = fake(world); await build({ sections: [{ columns: [{ elements: [{ meta: 'order-form' }, { meta: 'heading', html: '<h1>Hi</h1>' }] }] }], confirm: true }, first);
  const stored = (await first.deps.makeGw().call('GET', '/funnels/builder/page/data?pageId=P1')).json, edit = async (edits, more = {}) => { const f = fake({ ...world, stored, ...more }); const r = await build({ stepName: 'Order', edits, confirm: false }, f); assert.equal(r.code, 'CONFIRM_REQUIRED', JSON.stringify(r).slice(0, 500)); return { said: r.data.preview.orderForm, asked: f.calls.some((c) => c.includes('order-form/products')) }; };
  assert.deepEqual(await edit([{ op: 'page', appendCss: '.a{color:red}' }]), { said: undefined, asked: false }); assert.deepEqual(await edit([{ op: 'page', appendHeaderCode: '<script>fbq("track","Lead")</script>' }]), { said: [PIXEL], asked: false });
  assert.deepEqual(await edit([{ op: 'page', appendCss: '.a{color:red}' }], { funnel: { trackingCodeHead: 'fbq("init")' } }), { said: undefined, asked: false }, 'it was so before');
  assert.deepEqual(await edit([{ op: 'append-section', section: { columns: [{ elements: [{ meta: 'order-form' }] }] } }], { stored: { ...stored, sections: stored.sections.map((s) => ({ ...s, elements: s.elements.filter((e) => e.meta !== 'order-form') })) } }), { said: [BOXES], asked: true });
  const blind = await edit([{ op: 'append-section', section: { columns: [{ elements: [{ meta: 'order-form' }] }] } }], { stored: { ...stored, sections: stored.sections.map((s) => ({ ...s, elements: s.elements.filter((e) => e.meta !== 'order-form') })) }, fails: '/funnels/order-form/products' }); assert.match(blind.said?.[0] ?? '', /^The products of this step could not be read/);
});

test('bl-761: a second recurring product on a step', async () => {
  const said = async (type, existing, words = /^An order form takes one recurring product in an order\. When a buyer ticks two, it refuses at the end: "Only one recurring product is allowed"\.$/) => { const deps = { state: {}, makeGw: () => ({ uid: 'U', call: async (method, path) => ({ ok: true, status: 200, json: path.startsWith('/funnels/funnel/fetch/') ? { _id: 'F1', steps: [{ id: 'S1', name: 'Order', pages: ['P1'] }] } : /\/price\?/.test(path) ? { prices: [{ _id: 'PC1', type }] } : path.startsWith('/products/') ? { _id: 'PR1', name: 'Plan' } : { products: existing } }) }) };
    return (await tool('edit_funnel').handler({ locationId: 'LOC', funnelId: 'F1', op: 'add-step-product', stepId: 'S1', expectName: 'Order', productId: 'PR1', priceId: 'PC1' }, deps)).data.preview.notes.some((n) => words.test(n)); };
  assert.equal(await said('recurring', [item('recurring')]), true); assert.equal(await said('one_time', [item('recurring')]), false); assert.equal(await said('recurring', [item()]), false); assert.equal(await said('recurring', []), false);
  const bare = await said('recurring', [{ _id: 'SP0', price: 'PC0', product: 'PR0' }], /^It is not known if this step already has a recurring product: HighLevel did not send the type of its price\. An order form takes one recurring product/); assert.equal(bare, true);
});

test('bl-766 and bl-1536: the arguments say how to publish without a change, and when header code runs', () => {
  const shape = tool('build_funnel_page').inputSchema.shape ?? tool('build_funnel_page').inputSchema, json = JSON.stringify(z.toJSONSchema(z.object(shape), { io: 'input' }));
  assert.match(json, /To publish the saved draft without a change, send seo: \{\}, stepName and publish: true\./); assert.equal(json.match(/A <script> in header code runs only after HighLevel has started the page \(seen on one funnel, in funnel code and in page code\): code that must run first goes into the first custom-code element\. A <meta> in funnel code was in <head> at once; for page code nobody looked\./g)?.length, 2);
  const none = z.object(shape).safeParse({ locationId: 'LOC', funnelId: 'F1', pageId: 'P1', stepId: 'S1', edits: [] }); assert.match(none.error.issues[0].message, /without a change, send seo: \{\}/);
});

test('one edit that brings in an order form and a button without a target: both notes stand in the preview and in the answer, and the preview of a publish begins with the button', async () => {
  const v = (value) => ({ value }), edits = [{ op: 'append-section', section: { columns: [{ elements: [{ meta: 'order-form' }] }] } }, { op: 'append-section', section: { columns: [{ elements: [{ meta: 'button', html: 'Buy now', extra: { action: v('step-path'), stepPath: v('') } }] }] } }], world = { products: [item(), item('recurring')] }, first = fake(world); await build({ sections: [{ columns: [{ elements: [{ meta: 'heading', html: '<h1>Hi</h1>' }] }] }], confirm: true }, first); world.stored = (await first.deps.makeGw().call('GET', '/funnels/builder/page/data?pageId=P1')).json;
  for (const [publish, confirm] of [[false, false], [false, true], [true, false]]) { const r = await build({ stepName: 'Order', edits, confirm, publish }, fake(world)), said = r.data?.preview ?? r.data; assert.equal(r.ok, confirm, JSON.stringify(r).slice(0, 600)); assert.ok(said, JSON.stringify(r).slice(0, 600)); assert.deepEqual(said.orderForm, [BOXES]); assert.equal(said.deadButtons.nodes.length, 1); if (publish) assert.match(r.detail, /^1 button of this page leads nowhere/); }
});
