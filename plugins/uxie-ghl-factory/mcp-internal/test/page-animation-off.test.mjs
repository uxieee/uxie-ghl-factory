// bl-1090: taking an entrance animation away was refused (null was no allowed value), and the page of 1.5 MB could not be changed by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { para, savedPage } from './helpers/page-fake.mjs';

const fade = { name: 'fadeInUp', duration: 2, delay: 0.5 };
test('entranceAnimation: null takes it away from a section and from an element: the setting, its knobs and its CSS', async () => {
  const p = await savedPage([{ ...para('Hero'), entranceAnimation: fade }, { columns: [{ widthPct: 100, elements: [{ meta: 'button', html: 'Go', entranceAnimation: fade, hoverAnimation: { name: 'hoverElevate' } }] }] }]);
  const [hero, second] = p.db.page.sections; const button = p.find('Go'); assert.match(hero.general.sectionStyles, /@keyframes fadeInUp/); assert.match(second.general.sectionStyles, /@keyframes fadeInUp/);
  const r = await p.edit([{ op: 'set', nodeId: hero.id, entranceAnimation: null }, { op: 'set', nodeId: button.id, entranceAnimation: null }]); assert.equal(r.ok, true, JSON.stringify(r).slice(0, 600));
  for (const node of [p.db.page.sections[0].metaData, p.node(button.id)]) { assert.deepEqual(node.class.entranceAnimation, { value: null }); for (const k of ['animationDuration', 'animationDelay']) assert.equal(k in node.class, false); }
  for (const s of p.db.page.sections) assert.doesNotMatch(s.general.sectionStyles, /keyframes|animate__/);
  assert.match(JSON.stringify(p.node(button.id).class.hoverAnimation), /hoverElevate/); assert.match(p.db.page.sections[1].general.sectionStyles, /--hover-|./);
});

test('hoverAnimation: null too; where there is no animation the set changes nothing and is refused', async () => {
  const p = await savedPage([{ columns: [{ widthPct: 100, elements: [{ meta: 'button', html: 'Go', hoverAnimation: { name: 'hoverElevate' } }] }] }]); const { id } = p.find('Go');
  assert.equal((await p.edit({ op: 'set', nodeId: id, hoverAnimation: null })).ok, true); assert.deepEqual(p.node(id).class.hoverAnimation, { value: null }); assert.doesNotMatch(p.db.page.sections[0].general.sectionStyles, /--hover-/);
  for (const nodeId of [id, p.db.page.sections[0].id]) { const r = await p.edit({ op: 'set', nodeId, entranceAnimation: null }); assert.equal(r.ok, false, nodeId); assert.match(JSON.stringify(r), /changes nothing/); }
});
