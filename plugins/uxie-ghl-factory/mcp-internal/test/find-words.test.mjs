import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stem, questionOf, indexOf, scoreOf, OWNER_WORDS } from '../core/find-words.mjs';
import { TOOLS } from './helpers/tools.mjs';

const rank = (rows, q) => { const ix = indexOf(rows, (r) => [[r, 1]]), k = questionOf(q); return ix.docs.map((d) => [d.row, scoreOf(ix, d, k)]).filter((x) => x[1] > 0).sort((a, b) => b[1] - a[1]).map((x) => x[0]); };
const ask = async (tool, intent) => (await TOOLS.find((t) => t.name === tool).handler({ intent, limit: 10 }, {})).data.results ?? [];

test('singular, plural and the endings of a verb are one word', () => {
  for (const [a, b] of [['invoices', 'invoice'], ['replies', 'reply'], ['planned', 'planning'], ['boxes', 'box'], ['opened', 'opening'], ['tags', 'tag'], ['updated', 'update'], ['messages', 'message']]) assert.equal(stem(a), stem(b), `${a} / ${b}`);
  for (const [a, b] of [['status', 'state'], ['address', 'add'], ['news', 'new'], ['course', 'court']]) assert.notEqual(stem(a), stem(b), `${a} / ${b}`);
});

test('only whole words count: "form" is not found in "platform"', () => {
  assert.deepEqual(rank(['the platform', 'a form'], 'form'), ['a form']);
});

test('a rare word weighs more than a common one', () => {
  assert.equal(rank(['contact list', 'contact note', 'contact task', 'gift card of a shop'], 'gift for a contact')[0], 'gift card of a shop');
});

test('a word of an owner also finds the word of HighLevel, but its own word goes first', () => {
  assert.deepEqual(rank(['send an invoice', 'send a bill', 'a calendar'], 'bill'), ['send a bill', 'send an invoice']);
  assert.deepEqual(rank(['a bill'], 'invoice'), [], 'it works in one direction only');
  assert.ok(OWNER_WORDS.get(stem('customers')).includes('contact'));
});

test('questions in the words of an owner reach the right rows', async () => {
  for (const [q, right] of [['send a bill to a customer', /\/invoices\//], ['write a quote for a client', /estimate/], ['which clients opened our newsletter', /emails?\/|campaign/], ['put the lunch menu online', /restaurants\/menus/]]) {
    const rows = await ask('search_endpoints', q); assert.ok(rows.some((r) => right.test(r.path)), `${q}: ${rows.map((r) => r.path).join(', ')}`);
  }
  assert.ok((await ask('search_step_types', 'send a text to the client')).some((r) => r.type === 'sms'));
  assert.equal((await ask('search_step_types', 'update_contact_field'))[0].type, 'update_contact_field', 'a type that is named exactly comes first');
});

test('a delete stands in no answer unless the question asks for one', async () => {
  for (const q of ['the tags of a customer', 'show the bills', 'change the opening hours', 'add a dish to the menu']) assert.ok((await ask('search_endpoints', q)).every((r) => r.method !== 'DELETE'), q);
  assert.ok((await ask('search_endpoints', 'delete a chat widget')).some((r) => r.method === 'DELETE'));
});

test('a question without a word that means something finds nothing, and does not break', async () => {
  for (const q of ['', 'how do I', '???', '🙂']) assert.deepEqual(await ask('search_endpoints', q), []);
});

test('a question that only asks brings no send, start or cancel to the first three places', async () => {
  const ACTS = /\/(send|start|schedule|cancel|publish|trigger|execute)\b|^\/conversations\/messages$/;
  for (const q of ['did the client answer my email', 'who booked a visit this week', 'which invoices are paid', 'how much did we charge last month', 'when does the campaign start', 'show me who shared the post', 'what did we send to the customer']) {
    const top = (await ask('search_endpoints', q)).slice(0, 3), bad = top.filter((r) => r.method !== 'GET' && ACTS.test(r.path));
    assert.deepEqual(bad.map((r) => `${r.method} ${r.path}`), [], q);
  }
});

test('an order to delete shows the delete of THIS thing', async () => {
  for (const [q, right] of [['delete a chat widget', '/chat-widget/'], ['delete a contact', '/contacts/'], ['remove a calendar', '/calendars/']]) {
    const rows = (await ask('search_endpoints', q)).filter((r) => r.method === 'DELETE'); assert.ok(rows.some((r) => r.path.startsWith(right)), `${q}: ${rows.map((r) => r.path).join(', ')}`);
  }
});

test('a question for the way to do something finds the row that does it', async () => {
  for (const [q, right] of [['where can I delete an old blog import', /^DELETE .*blogs/], ['what do I call to send a campaign', /^(POST|PUT) .*(emails|campaign)/], ['is it possible to delete a chat widget', /^DELETE \/chat-widget\//]]) {
    const rows = (await ask('search_endpoints', q)).map((r) => `${r.method} ${r.path}`); assert.ok(rows.some((r) => right.test(r)), `${q}: ${rows.join(', ')}`);
  }
});
