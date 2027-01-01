// The public page of a form in the frame of another page asks for the address and the cookie answer of that page. For that question it reads
// `form.formAction.headerImageSrc` without a look whether `formAction` is there (public code of the page, 1 January 2027). A form that create_form
// saved without it therefore got nothing from the page around it. These pin: create_form always writes one, update_form_data keeps the one that
// is there and adds one where it is missing, and both say so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from './helpers/tools.mjs';
import { AFTER_SENDING } from '../core/form-fields.mjs';

const tool = (n) => TOOLS.find((t) => t.name === n), deps = (gw) => ({ state: { tokenFile: '/fixture/token.txt' }, makeGw: () => gw });
const FIELDS = [{ tag: 'email', label: 'Email' }, { tag: 'button', label: 'Go' }];
function gateway(formData) {
  const saves = []; let current = { _id: 'F1', name: 'Opt-in', formData };
  return { saves, gw: { loc: 'LOC', uid: 'USER',
    call: async (method, path, body) => {
      if (method === 'POST' && path === '/forms/') return { status: 201, ok: true, json: { form: { _id: 'F1' } } };
      if (method === 'GET' && path === '/forms/F1') return { status: 200, ok: true, json: { form: structuredClone(current) } };
      if (method === 'POST' && path === '/forms/F1') { saves.push(structuredClone(body)); current = { ...current, name: body.name, formData: structuredClone(body.formData) }; return { status: 201, ok: true, json: {} }; }
      return { status: 404, ok: false, json: {} };
    }, readBackUntil: async (fn) => ({ hit: await fn(), attempts: 1 }) } };
}
const create = async (args, confirm = true) => { const { gw, saves } = gateway({ form: { fields: [] } }), r = await tool('create_form').handler({ locationId: 'LOC', name: 'W', fields: FIELDS, ...args, confirm }, deps(gw)); return { r, saved: saves.at(-1)?.formData.form, saves }; };
const update = async (form, args, confirm = true, more = {}) => { const { gw, saves } = gateway({ ...more, form }), r = await tool('update_form_data').handler({ locationId: 'LOC', formId: 'F1', ...args, confirm }, deps(gw)); return { r, saved: saves.at(-1)?.formData.form, saves }; };

test('create_form without formAction saves the default one, and says so before and after', async () => {
  const shown = await create({}, false); assert.equal(shown.saves.length, 0); assert.deepEqual(shown.r.data.preview.document.form.formAction, AFTER_SENDING); assert.match(shown.r.data.preview.formActionAdded, /^You gave no formAction, .*thank-you/);
  const { r, saved } = await create({}); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.deepEqual(saved.formAction, AFTER_SENDING); assert.equal(r.data.verified, true); assert.match(r.data.formActionAdded, /^You gave no formAction/);
  assert.equal(AFTER_SENDING.actionType, '2'); assert.ok(AFTER_SENDING.thankyouText.length > 10);
});
test('create_form keeps a formAction of the caller as it is, an empty one too', async () => {
  for (const formAction of [{ actionType: '1', redirect_url: 'https://example.com/x' }, {}]) { const { r, saved } = await create({ formAction }); assert.deepEqual(saved.formAction, formAction); assert.equal(r.data.formActionAdded, undefined); }
});
test('update_form_data keeps the formAction that is there, whatever else changes', async () => {
  const formAction = { actionType: '1', redirectUrl: 'https://example.com/x', headerImageSrc: 'a.png' }, form = { fields: [{ tag: 'email', type: 'email' }], formAction };
  for (const args of [{ style: { background: 'FFFFFF' } }, { name: 'New' }, { conditionalLogic: [] }]) { const { r, saved } = await update(form, args); assert.deepEqual(saved.formAction, formAction, JSON.stringify(args)); assert.equal(r.data.formActionAdded, undefined); }
});
test('update_form_data adds one where the form has none, shows it in the preview, and reads it back', async () => {
  for (const missing of [{}, { formAction: null }]) for (const args of [{ style: { background: 'FFFFFF' } }, { name: 'New' }]) {
    const form = { fields: [{ tag: 'email', type: 'email' }], ...missing }, shown = await update(form, args, false); assert.equal(shown.saves.length, 0); assert.ok(shown.r.data.preview.changes.some((c) => c.key === 'formAction'), JSON.stringify(shown.r.data.preview)); assert.match(shown.r.data.preview.formActionAdded, /^The form had no formAction, .*thank-you/);
    const { r, saved } = await update(form, args); assert.deepEqual(saved.formAction, AFTER_SENDING); assert.equal(r.data.verified, true); assert.match(r.data.formActionAdded, /thank-you/); assert.ok(!r.data.preservedKeys.includes('formAction'));
  }
});
test('update_form_data with a formAction of the caller adds nothing; a quiz keeps its own document', async () => {
  const mine = await update({ fields: [] }, { formAction: { actionType: '2', thankyouText: 'TY' } }); assert.deepEqual(mine.saved.formAction, { actionType: '2', thankyouText: 'TY' }); assert.equal(mine.r.data.formActionAdded, undefined);
  const quiz = await update({ fields: [] }, { name: 'New' }, true, { slides: [{ id: 'a' }] }); assert.equal('formAction' in quiz.saved, false); assert.equal(quiz.r.data.formActionAdded, undefined);
});
