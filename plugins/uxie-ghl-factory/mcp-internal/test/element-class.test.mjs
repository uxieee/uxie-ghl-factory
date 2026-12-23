// A class of an element is stored as {value: [names]}. A plain list or a text means the same, and was stored as it came: then the class showed
// nowhere, and the answer was "ok" (bl-561).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { para, pageOf, savedPage } from './helpers/page-fake.mjs';

const FORMS = [[['big', 'team'], ['big', 'team']], ['big team', ['big', 'team']], ['.big', ['big']], [{ value: 'big team' }, ['big', 'team']], [{ value: ['big'] }, ['big']], [[], []], ['', []], [{ value: [] }, []]];
const element = (customClass) => ({ meta: 'paragraph', html: 'x', extra: { customClass } });
test('build, insert and set: each clear form of a class is stored in the form that the page shows', async () => {
  for (const [given, want] of FORMS) {
    const p = pageOf(); const r = await p.build({ sections: [{ columns: [{ widthPct: 100, elements: [element(given)] }] }] }); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 300)); assert.deepEqual(p.find('x').extra.customClass, { value: want }, JSON.stringify(given));
    const q = await savedPage([para('one')]); const { id } = q.find('one'); const s = await q.edit({ op: 'set', nodeId: id, extra: { customClass: given } }); assert.equal(s.ok, true, JSON.stringify(s).slice(0, 300)); assert.deepEqual(q.node(id).extra.customClass, { value: want }); assert.deepEqual(s.data.ops[0].changed, ['extra.customClass']);
    const i = await q.edit({ op: 'insert', after: id, element: element(given) }); assert.equal(i.ok, true); assert.deepEqual(q.node(i.data.ops[0].nodeId).extra.customClass, { value: want });
  }
});
test('a class in no clear form is refused, and the right form is named; without a class nothing is added', async () => {
  for (const bad of [[7], { value: 7 }, { names: ['big'] }, null, [['big']]]) { const q = await savedPage([para('one')]); for (const r of [await q.edit({ op: 'set', nodeId: q.find('one').id, extra: { customClass: bad } }), await pageOf().build({ sections: [{ columns: [{ widthPct: 100, elements: [element(bad)] }] }] })]) { assert.equal(r.ok, false, JSON.stringify(bad)); assert.match(JSON.stringify(r), /customClass takes \{value: \[/); } assert.equal(q.saves().length, 0); }
  const q = await savedPage([para('one')]); const { id } = q.find('one'); await q.edit({ op: 'set', nodeId: id, extra: { text: { value: 'two' } } }); assert.deepEqual(q.node(id).extra.customClass, { value: [] });
});
