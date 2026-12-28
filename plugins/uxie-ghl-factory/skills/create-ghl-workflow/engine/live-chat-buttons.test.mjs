// The step "Live Chat Interactive Messenger" asks a question with buttons in the chat widget. Each button is a branch.
// Without a button HighLevel skips it at run time: "At least one button is required for interactive response" (live run p220-i54g, 2026-12-28).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile } from './compiler.mjs';
import { loadCatalog } from './catalog.mjs';
import { buildMarketplaceIndex } from './marketplace.mjs';
import { multipathDefects } from './document-gate.mjs';

const TYPE = 'live_chat_interactive_messenger';
const ASSETS = { actions: [{ appName: 'HighLevel', actions: [{ key: TYPE, version: '1.1', workflowsActionType: 'INTERNAL', showStepIndex: true,
  inputs: [{ field: 'message', required: false, fieldType: 'rich-text' }, { field: 'image', required: false, fieldType: 'attachment' },
    { field: 'timeoutDuration', required: true, fieldType: 'select', value: '10' }, { field: 'timeoutDurationUnit', required: true, fieldType: 'select', value: 'minutes' }] }] }], triggers: [] };
let n = 0;
const ctx = () => ({ loc: 'LOC', cid: 'CID', uid: 'UID', companyAge: 0, idGen: () => `id-${++n}`, catalog: loadCatalog(),
  marketplace: buildMarketplaceIndex({ assets: ASSETS, modules: { actions: [], triggers: [] } }) });
const tag = (t) => ({ ref: t, kind: 'action', type: 'add_contact_tag', name: t, attributes: { tags: [t] } });
const ask = (over = {}) => ({ ref: 'ask', kind: 'action', marketplace: true, type: TYPE, name: 'Ask', attributes: { message: 'Which cup?', timeoutDuration: '5' }, ...over });
const build = (over) => { n = 0; return compile({ name: 'wf', triggers: [], graph: [ask(over)] }, ctx()).autoSaveBody.workflowData.templates; };
const TWO = [{ name: 'Large', then: [tag('large')] }, { name: 'Our site', buttonType: 'open_url', url: 'https://example.com/cups' }];

test('each button is a branch, and the timeout has its own', () => {
  const T = build({ branches: TWO, onTimeout: [tag('late')] }), head = T.find((t) => t.type === TYPE), by = new Map(T.map((t) => [t.id, t]));
  assert.equal(head.cat, 'multi-path');
  assert.equal(head.workflowsActionType, 'INTERNAL');
  assert.equal(head.attributes.convertToMultipath, true);
  assert.equal(head.attributes.message, 'Which cup?');
  assert.equal(head.attributes.timeoutDurationUnit, 'minutes');
  const rows = head.attributes.transitions;
  assert.deepEqual(rows.map((r) => [r.name, r.conditionType, r.fields]), [['Timeout', 'pre-defined', {}],
    ['Large', 'user-defined', { buttonType: 'perform_actions' }], ['Our site', 'user-defined', { buttonType: 'open_url', url: 'https://example.com/cups' }]]);
  assert.equal(rows[0].meta.key, 'chat_widget_interactive_timeout');
  assert.deepEqual(head.next, rows.map((r) => r.id));
  assert.deepEqual(head.next.map((id) => by.get(by.get(id).next)?.name ?? null), ['late', 'large', null]);
  assert.deepEqual(multipathDefects(head, by), []);
});

const refused = (over, code, words) => assert.throws(() => build(over), (e) => e.code === code && words.test(e.message));
test('what HighLevel would skip or throw away is refused before the save', () => {
  refused({}, 'LIVE_CHAT_BUTTONS', /at least one button/);
  refused({ branches: [] }, 'LIVE_CHAT_BUTTONS', /at least one button/);
  refused({ branches: ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name })) }, 'LIVE_CHAT_BUTTONS', /5/);
  refused({ branches: [{ then: [] }] }, 'LIVE_CHAT_BUTTONS', /name/);
  refused({ branches: [{ name: 'x'.repeat(51) }] }, 'LIVE_CHAT_BUTTONS', /50/);
  refused({ branches: [{ name: 'A' }, { name: 'a ' }] }, 'LIVE_CHAT_BUTTONS', /twice/);
  refused({ branches: [{ name: 'Timeout' }] }, 'LIVE_CHAT_BUTTONS', /onTimeout/);
  refused({ branches: [{ name: 'A', buttonType: 'call' }] }, 'LIVE_CHAT_BUTTONS', /perform_actions/);
  refused({ branches: [{ name: 'A', buttonType: 'open_url' }] }, 'LIVE_CHAT_BUTTONS', /url/);
  refused({ branches: [{ name: 'A', buttonType: 'open_url', url: 'example' }] }, 'LIVE_CHAT_BUTTONS', /https/);
  for (const url of ['javascript:alert(1)//{{x}}', 'data:text/html,{{x}}', 'http://example.com/{{x}}', ' {{x}} y', 7]) refused({ branches: [{ name: 'A', buttonType: 'open_url', url }] }, 'LIVE_CHAT_BUTTONS', /https/);
  refused({ branches: [{ name: 'A', buttonType: 'open_url', url: 'https://example.com', then: [tag('never')] }] }, 'LIVE_CHAT_BUTTONS', /never run/);
  refused({ branches: [{ name: 'A', label: 'B' }] }, 'BRANCH_KEY', /label/);
  refused({ branches: TWO, attributes: { message: 'x', timeoutDuration: '30' } }, 'LIVE_CHAT_BUTTONS', /2, 5, 10 or 15/);
});

test('a merge field may stand for the address of a button', () => {
  const head = build({ branches: [{ name: 'Book', buttonType: 'open_url', url: '{{custom_values.calendar}}' }] }).find((t) => t.type === TYPE);
  assert.equal(head.attributes.transitions[1].fields.url, '{{custom_values.calendar}}');
});
