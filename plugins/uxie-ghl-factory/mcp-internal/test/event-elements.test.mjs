// The event elements of a page (core/kind-event-defaults.mjs): list of events, details of an event, programme of an event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ELEMENTS, makeLeaf, resetIds, builderStylingWarning } from '../core/funnel-pages.mjs';

const KINDS = ['events-list', 'event-details', 'event-schedule'];
test('each event element carries every setting that it declares, with the first values of the page builder', () => {
  for (const meta of KINDS) { resetIds(); const n = makeLeaf({ meta, salt: 'x' }); assert.equal(n.tagName, `c-${meta}`); for (const p of ELEMENTS[meta].extraProps) assert.ok(p in n.extra, `${meta} ${p}`); assert.ok(!/undefined|null/.test(JSON.stringify(n.extra)), JSON.stringify(n.extra)); }
  const list = makeLeaf({ meta: 'events-list', salt: 'y' }).extra; assert.deepEqual([list.eventsListLayout.value, list.eventsListSource.value, list.itemsPerPage.value], ['grid-standard', ['live', 'upcoming'], 6]);
  const one = makeLeaf({ meta: 'event-schedule', salt: 'z' }).extra; assert.deepEqual([one.eventDetailsTemplate.value, one.eventDetailsUseDefaults.value], ['classic', true]);
});
test('a value of the caller wins, and two elements share no object', () => {
  const pick = { eventIds: ['6b2ec1ff6cdc6e2f82b70001'] }, a = makeLeaf({ meta: 'events-list', salt: 'a', extra: { eventsListSelectedEvents: { value: pick }, eventsListLayout: { value: 'list-compact' } } }), b = makeLeaf({ meta: 'events-list', salt: 'b' });
  assert.deepEqual([a.extra.eventsListSelectedEvents.value, a.extra.eventsListLayout.value], [pick, 'list-compact']); b.extra.eventsListSource.value.push('past'); assert.deepEqual(makeLeaf({ meta: 'events-list', salt: 'c' }).extra.eventsListSource.value, ['live', 'upcoming']);
});
test('the answer says that the page builder makes the look of these elements', () => { const n = makeLeaf({ meta: 'events-list', salt: 'q' }); assert.match(JSON.stringify(builderStylingWarning({ sections: [{ id: 's', elements: [n] }] })), /events-list/); });
