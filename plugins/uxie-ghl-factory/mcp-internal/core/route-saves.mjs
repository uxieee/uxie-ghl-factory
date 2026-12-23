// What does a save do to the fields that it does not name? One row for each save route. The names are the ones of core/write-rules.mjs.
//
// HighLevel answers 200 in every case. On a route that REPLACES, a body with a new name alone empties the text, the placeholder or the
// opening hours of the object, and nobody is told (bl-1579). So core/update-whole.mjs asks this table before each save.
//
//   save     replaces   what the body does not name is emptied.
//            merges     what the body does not name stays.
//            unknown    nobody has read the other fields after a save. A partial body that is accepted proves nothing about them.
//   proof    how: live, app source or none. Only `live` may stand behind replaces and merges (test/route-saves.test.mjs).
//            on: the day. saw: what was seen, or what is still open.
//   read     the read of the same object: one (its key in the answer), or rows (the key of the list that holds it). No save goes out without it.
//   keys     the fields that the route takes, by the names of the READ. Left out: nobody knows them all.
//   names    {name in the read: name in the save}, where they differ.
//   empties  a route often replaces SOME fields and keeps the rest. These are the ones that a live save has emptied, because it did not name them.
//   keeps    these are the ones that a live save left as they were, although it did not name them.
//            A filled field in none of the lists is one that nobody has seen: it is named before the save, and compared after it like all others.
//   fixed    fields that HighLevel sets itself: a save cannot name them.
//   follows  fields that move with each save. Times are known without a row.
//   along    {field of the save: name of the parameter}: what stands in each body and is no change, for example the account.
//   refuse   (stored, change) => {why, instead}: this save never works, or always loses something, and what to do instead; else null.
const never = (saw) => ({ how: 'none', saw });
const live = (on, saw) => ({ how: 'live', on, saw });

// Custom fields, live 2026-12-23.
const NO_NEW_NAME = { FILE_UPLOAD: 'a new name would delete its list of allowed file types', TEXTBOX_LIST: 'HighLevel refuses a new name for a list of text boxes on this route' };

export const ROUTE_SAVES = Object.freeze({
  // ---- replaces ----
  'PUT /locations/{loc}/customValues/{id}': { save: 'replaces', proof: live('2026-12-23', 'a body with the new name alone emptied the text of the value; one with name and text left the value in its folder'),
    read: { path: '/locations/{loc}/customValues', rows: 'customValues' }, keys: ['name', 'value'], empties: ['value'], keeps: ['parentId'], fixed: ['id', '_id', 'locationId', 'fieldKey', 'documentType', 'dateAdded'] },
  'PUT /locations/{loc}/customFields/{id}': { save: 'replaces', proof: live('2026-12-23', 'a new name emptied the file types of a file field, and kept the options of a dropdown, a checkbox and a radio field; on 2026-09-08 the name alone emptied the placeholder'),
    read: { path: '/locations/{loc}/customFields/{id}', one: 'customField' }, keys: ['name', 'placeholder', 'description'],   // the row in the list has no description
    empties: ['placeholder'], keeps: ['picklistOptions', 'optionDisplayType', 'isAllowedCustomOption', 'parentId', 'position', 'scopes'],   // not the picklistOptions of a file field: `refuse` stops that
    fixed: ['id', '_id', 'locationId', 'fieldKey', 'documentType', 'dateAdded', 'dataType', 'model', 'standard'],
    refuse: ({ dataType }) => (NO_NEW_NAME[dataType] ? { why: NO_NEW_NAME[dataType], instead: 'Give it the new name in HighLevel: Settings, Custom Fields.' } : null) },
  // The read shape is not the save shape: at least ten keys of the read answer 422, and a whole body that works is not known yet.
  'PUT /calendars/{calendarId}': { save: 'replaces', proof: live('2026-09-07', 'a body with the slot length alone emptied the opening hours, and so did one with teamMembers alone. Seen on 2026-07-17 too: a class calendar lost its slot length and its recurring switch'),
    read: { path: '/calendars/{calendarId}', one: 'calendar' }, empties: ['openHours', 'slotDuration', 'enableRecurring'] },

  // ---- merges ----
  'PATCH /agent-deployment/routing-config/configs/{rowId}': { save: 'merges', proof: live('2026-09-08', 'a body with includeTags alone left the other lists, both operators, the numbers and the switch as they were') },
  'PATCH /agent-deployment/outbound-configs/{configId}': { save: 'merges', proof: live('2026-10-29', 'a body that switched it off kept who accepted the terms and when. To switch it on is another case, see refuse'),
    along: { locationId: 'loc' },
    refuse: (_, { enabled }) => (enabled === true ? { why: 'to switch it on, HighLevel wants the number again and signs the terms again in the name of this login', instead: 'Use set_convai_outbound.' } : null) },
  'PUT /opportunities/{opportunityId}': { save: 'merges', proof: live('2026-09-26', 'a body with the stage, the value and the source left the name, and the custom fields that it did not name') },
  'PUT /funnels/funnel/step/{funnelId}': { save: 'merges', proof: live('2026-09-09', 'a body with the pages of a step alone left the split test of the step as it was') },

  // ---- unknown ----
  'PUT /locations/{loc}/tags/{id}': { save: 'unknown', proof: never('a tag has only a name, and no read has compared the whole row after a save'),
    read: { path: '/locations/{loc}/tags', rows: 'tags' }, keys: ['name'], fixed: ['id', '_id', 'locationId', 'dateAdded'] },
  'PUT /conversations/filters/custom-views/{viewId}': { save: 'unknown', proof: never('no read has compared the other fields of a view after a save') },
  'PUT /conversations-ai/employeeConfigs/{configId}': { save: 'unknown', along: { locationId: 'loc' }, proof: never('the time for the restart is replaced; if the assigned bot stays, nobody has read') },
  'PUT /events-management/event/{eventId}': { save: 'unknown', along: { locationId: 'loc' }, proof: never('a body with the status alone was accepted, but the other fields were not read after it') },
  'PUT /membership/locations/{loc}/posts/{postId}': { save: 'unknown', proof: never('the builder of the app sends the whole lesson; what a part does is not proven') },
  'PUT /membership/locations/{loc}/categories/{id}': { save: 'unknown', proof: never('the builder of the app sends the whole chapter; what a part does is not proven') },
  'PUT /membership/locations/{loc}/products/{id}': { save: 'unknown', proof: never('the builder of the app sends the whole course; what a part does is not proven') },
});
