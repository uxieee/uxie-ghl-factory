// Three arguments that client work missed: the name of a step product (bl-821), the look of the cookie banner (bl-1085), and an honest
// answer for the home page (bl-1081).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { effectiveDecls } from './helpers/effective-decls.mjs';
import { CC_DEFAULTS, cookieConsentNotApplied, planCookieConsent } from '../core/cookie-consent.mjs';
import { planEditStepProduct } from '../core/funnel-ops.mjs';
import { planCreate } from '../core/redirects.mjs';

const funnel = { _id: 'F1', steps: [{ id: 'S1', name: 'Shop', pages: ['P1'] }] };
const ROW = { _id: 'SP1', name: 'Widget', displayText: 'The widget', product: 'PR1', price: 'PC1', bumpProduct: false, quantity: { max: 1, allowMultiple: false }, authorizeAmount: 0 };
const product = (more, row = ROW) => planEditStepProduct({ funnel, stepId: 'S1', stepProductId: 'SP1', expectName: row.name, row, ...more });

test('bl-821: a new name for a step product; all else is sent as it is', () => {
  const plan = product({ name: 'The Widget' }); assert.deepEqual(plan.body, { name: 'The Widget', displayText: 'The widget', product: 'PR1', price: 'PC1', bumpProduct: false, quantity: { max: 1, allowMultiple: false }, authorizeAmount: 0 }); assert.equal(plan.target.from.name, 'Widget');
  assert.match(product({ name: 'Widget' }).refuse, /nothing to change/); assert.match(product({}).refuse, /nothing to change/); for (const name of ['', '  ', 7]) assert.match(product({ name }).refuse, /name is a text/); assert.match(product({ name: 'New', expectName: 'Other' }).refuse, /target check failed/); assert.equal(product({ displayText: 'x' }).body.name, 'Widget');
});

test('bl-821: the tool takes it, and "ok" needs a read that shows the new name', async () => {
  const run = async ({ isDropped = false, isLate = false } = {}) => {
    const db = { rows: [structuredClone(ROW)] }; const calls = [];
    const gw = { uid: 'U', call: async (method, path, body) => { calls.push({ method, path, body }); if (method === 'PUT') { if (!isDropped) Object.assign(db.rows[0], body); return { ok: true, status: 200, json: {} }; } if (path.startsWith('/funnels/order-form/products') && isLate && calls.some((c) => c.method === 'PUT') && !isLate.seen) { isLate.seen = true; return { ok: true, status: 200, json: { data: [structuredClone(ROW)], products: [structuredClone(ROW)] } }; } if (path.startsWith('/funnels/order-form/products')) return { ok: true, status: 200, json: { data: structuredClone(db.rows), products: structuredClone(db.rows) } }; if (path.startsWith('/funnels/funnel/fetch/')) return { ok: true, status: 200, json: { data: funnel } }; return { ok: true, status: 200, json: {} }; } };
    const r = await TOOLS.find((t) => t.name === 'edit_funnel').handler({ locationId: 'L', funnelId: 'F1', op: 'edit-step-product', stepId: 'S1', stepProductId: 'SP1', expectName: 'Widget', name: 'The Widget', confirm: true }, { state: {}, rereadOptions: { tries: 2, delays: [0, 0] }, makeGw: () => gw }); return { r, calls };
  };
  const { r, calls } = await run(); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 400)); assert.equal(r.data.readBack.name, 'The Widget'); assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
  assert.equal((await run({ isLate: {} })).r.ok, true, 'the first read is late'); const lost = (await run({ isDropped: true })).r; assert.equal(lost.ok, false); assert.match(lost.code, /VERIFY/);
});

const plain = (list) => list.map((d) => d.toLowerCase().replace(/#000000\b/g, '#000').replace(/#ffffff\b/g, '#fff'));
const on = { ...CC_DEFAULTS, isCookieEnabled: true, signature: 'kept' }; const cookie = (cc, stored = on) => planCookieConsent({ funnel, locationId: 'L', stored, cc });
test('bl-1085: colours and the link text; the CSS is what the page builder makes of the same values', () => {
  const same = cookie({ linkText: 'Read it', colors: { background: CC_DEFAULTS.bgColor } }); assert.equal(same.body.policyLinkText, 'Read it'); assert.equal(same.body.style, CC_DEFAULTS.style, 'without a new colour the CSS stays as it is');
  const back = cookie({ colors: { text: '#111111' } }); assert.deepEqual(plain(effectiveDecls(back.body.style.replaceAll('#111111', '#000000'))), plain(effectiveDecls(CC_DEFAULTS.style)), 'the CSS of the page builder, but for this colour');
  const all = { background: '#010101', text: '#020202', link: '#030303', button: '#040404', buttonText: '#050505', secondaryButton: '#060606', secondaryButtonText: '#070707', customizeButton: '#080808', customizeButtonText: '#090909' }; const plan = cookie({ colors: all }); const css = effectiveDecls(plan.body.style);
  assert.deepEqual(['bgColor', 'textColor', 'linkColor', 'primaryColor', 'primaryTextColor', 'secondaryColor', 'secondaryTextColor', 'customiseColor', 'customiseTextColor'].map((k) => plan.body[k]), Object.values(all));
  const B = '|.hl-cookie-consent-banner'; for (const want of [`${B}|background-color:#010101`, `${B} .banner-text|color:#020202`, `${B} .learn-more|color:#030303`, `${B} .button.primary|background-color:#040404`, `${B} .button.primary|color:#050505`, `${B} .button.secondary|background-color:#060606`, `${B} .button.customize|color:#090909`]) assert.ok(css.includes(want), want);
  assert.deepEqual(plan.changes.map((c) => c.key), Object.keys(all).map((k) => `colors.${k}`)); assert.equal(plan.body.signature, 'kept'); assert.deepEqual(cookieConsentNotApplied(plan.body, plan), []); assert.deepEqual(cookieConsentNotApplied({ ...plan.body, linkColor: '#000000' }, plan).map((b) => b.key), ['colors.link']);
  assert.deepEqual(cookieConsentNotApplied({ ...plan.body, style: CC_DEFAULTS.style }, plan).map((b) => b.key), ['style'], 'visitors see the CSS');
  // A page font keeps its variable, and a banner whose list of cookies has no colours has no "undefined".
  const font = cookie({ colors: { text: '#111111' } }, { ...on, selectedFont: 'var(--lora)', selectedFontToLoad: 'Lora' }); assert.match(font.body.style, /^:root\{--lora:'Lora'\}/); assert.doesNotMatch(cookie({ colors: { text: '#111111' } }, { ...on, cookieListSettings: undefined }).body.style, /undefined/);
});
test('bl-1085: what is no colour or no text is refused', () => {
  for (const [cc, text] of [[{ colors: { text: 'red;} body{display:none' } }, /colors\.text is a colour/], [{ colors: { border: '#000' } }, /colors\.border: one of background/], [{ colors: {} }, /nothing to change/], [{ linkText: '' }, /linkText/], [{ linkText: 'x'.repeat(61) }, /linkText/]]) assert.match(cookie(cc).refuse, text, JSON.stringify(cc));
  for (const color of ['#abc', '#aabbcc80', 'rgb(1, 2, 3)', 'rgba(1,2,3,.5)', 'transparent']) assert.equal(cookie({ colors: { text: color } }).body.textColor, color);
});

test('bl-1081: "/" is the home page of the domain: the answer does not lead to a redirect of the whole domain', () => {
  const { error } = planCreate({ domain: 'shop.example', path: '/', target: 'https://shop.example/a', locationId: 'L' }); assert.match(error, /home page of the domain/); assert.match(error, /default page/i); assert.match(error, /entireDomain:true .*every path/);
});
