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
//   names    {name in the read: name in the save}, where they differ. also: {name in the read: [other names that the save takes for it]}.
//   empties  a route often replaces SOME fields and keeps the rest. These are the ones that a live save has emptied, because it did not name them.
//   keeps    these are the ones that a live save left as they were, although it did not name them.
//            A filled field in none of the lists is one that nobody has seen: it is named before the save, and compared after it like all others.
//   fixed    fields that HighLevel sets itself: a save cannot name them.
//   follows  fields that move with each save. Times are known without a row.
//   along    {field of the save: name of the parameter}: what stands in each body and is no change, for example the account.
//   byType   (stored) => the parts of this row that are different for this object, for example a field that holds files.
//   inApp    where a person changes it in HighLevel, for an object whose type has to be read first.
//   tool     the typed tool that makes this save and keeps the rest.
//   refuse   (stored, change) => {why, instead}: this save never works, or always loses something, and what to do instead; else null.
const never = (saw) => ({ how: 'none', saw });
const live = (on, saw) => ({ how: 'live', on, saw });

// A list of text boxes, live 2026-12-23: HighLevel refuses the new name alone, and with the boxes it gives each one a new id.
const NEW_BOX_IDS = 'a new name gives each text box a new id, and nobody has seen what happens to the answers of contacts that stand under the old ids';
// A field that holds files, live 2026-12-23: the new name alone emptied its file types; with these three nothing else changed. The save takes them
// under the names of the create. A field that takes every file has no list, so there is nothing to send.
const FILE_NAMES = { picklistOptions: 'acceptedFormat', isMultiFileAllowed: 'isMultipleFile', maxFileLimit: 'maxNumberOfFiles' }, FIELD_KEYS = ['name', 'placeholder', 'description'];
const FIELD_KEEPS = ['optionDisplayType', 'isAllowedCustomOption', 'parentId', 'position', 'scopes'];
const fileField = ({ dataType, picklistOptions }) => {
  if (dataType !== 'FILE_UPLOAD') return {};
  if (!picklistOptions?.length) { const { picklistOptions: _, ...names } = FILE_NAMES; return { keeps: FIELD_KEEPS, names, keys: [...FIELD_KEYS, ...Object.keys(names)] }; }
  return { keeps: FIELD_KEEPS, names: FILE_NAMES, keys: [...FIELD_KEYS, ...Object.keys(FILE_NAMES)], empties: ['placeholder', 'picklistOptions'], also: { picklistOptions: ['options'] } };
};

export const ROUTE_SAVES = Object.freeze({
  // ---- replaces ----
  'PUT /locations/{loc}/customValues/{id}': { save: 'replaces', proof: live('2026-12-23', 'a body with the new name alone emptied the text of the value; one with name and text left the value in its folder'),
    tool: 'manage_custom_value', read: { path: '/locations/{loc}/customValues', rows: 'customValues' }, keys: ['name', 'value'], empties: ['value'], keeps: ['parentId'], fixed: ['id', '_id', 'locationId', 'fieldKey', 'documentType', 'dateAdded'] },
  'PUT /locations/{loc}/customFields/{id}': { save: 'replaces', proof: live('2026-12-23', 'a new name kept the description, and the options of a dropdown, a checkbox and a radio field, and emptied the file types of a file field; on 2026-09-08 the name alone emptied the placeholder'),
    tool: 'manage_custom_field', inApp: 'Settings, Custom Fields', read: { path: '/locations/{loc}/customFields/{id}', one: 'customField' }, keys: FIELD_KEYS,   // the row in the list has no description
    empties: ['placeholder'], keeps: ['picklistOptions', ...FIELD_KEEPS], byType: fileField,
    fixed: ['id', '_id', 'locationId', 'fieldKey', 'documentType', 'dateAdded', 'dataType', 'model', 'standard'],
    refuse: ({ dataType }) => (dataType === 'TEXTBOX_LIST' ? { why: NEW_BOX_IDS, instead: 'Give it the new name in HighLevel: Settings, Custom Fields.' } : null) },
  // Only the opening hours. They go back as rows of one day each, so core/calendar-hours.mjs looks at them, not the general rule.
  'PUT /calendars/{calendarId}': { save: 'replaces', proof: live('2026-12-23', 'a body with the colour alone and one with the slot length alone emptied the opening hours and nothing else; with the hours in the body everything stayed. On 2026-07-17 the public command also reset the slot length and the recurring switch of a class calendar; no capture of this route shows that'),
    tool: 'update_calendar', read: { path: '/calendars/{calendarId}', one: 'calendar' }, empties: ['openHours'], keeps: ['name', 'eventColor', 'slotDuration'] },

  // ---- merges ----
  'PATCH /agent-deployment/routing-config/configs/{rowId}': { save: 'merges', proof: live('2026-09-08', 'a body with includeTags alone left the other lists, both operators, the numbers and the switch as they were') },
  'PATCH /agent-deployment/outbound-configs/{configId}': { save: 'merges', proof: live('2026-10-29', 'a body that switched it off kept who accepted the terms and when. To switch it on is another case, see refuse'),
    along: { locationId: 'loc' },
    refuse: (_, { enabled }) => (enabled === true ? { why: 'to switch it on, HighLevel wants the number again and signs the terms again in the name of this login', instead: 'Use set_convai_outbound.' } : null) },
  'PUT /opportunities/{opportunityId}': { save: 'merges', proof: live('2026-09-26', 'a body with the stage, the value and the source left the name, and the custom fields that it did not name') },
  'PUT /funnels/funnel/step/{funnelId}': { save: 'merges', proof: live('2026-09-09', 'a body with the pages of a step alone left the split test of the step as it was') },

  'PUT /conversations/filters/custom-views/{viewId}': { save: 'merges', proof: live('2026-12-23', 'a body with the name alone left the filter, the order and the people of the view as they were') },
  'PUT /conversations-ai/employeeConfigs/{configId}': { save: 'merges', along: { locationId: 'loc' }, proof: live('2026-12-23', 'a new time for the restart left the assigned bot and every other field of the record as they were') },
  'PUT /membership/locations/{loc}/posts/{postId}': { save: 'merges', proof: live('2026-12-23', 'ten keys of a lesson left the others: the video link, the poster, the lock and the comments') },
  'PUT /membership/locations/{loc}/categories/{id}': { save: 'merges', proof: live('2026-12-23', 'the title and the visibility of a chapter left every other field as it was') },
  'PUT /membership/locations/{loc}/products/{id}': { save: 'merges', proof: live('2026-12-23', 'the title of a course alone left every other field as it was') },

  // ---- unknown ----
  'PUT /locations/{loc}/tags/{id}': { save: 'unknown', proof: never('a tag has only a name, and no read has compared the whole row after a save'),
    read: { path: '/locations/{loc}/tags', rows: 'tags' }, keys: ['name'], fixed: ['id', '_id', 'locationId', 'dateAdded'] },
  'PUT /events-management/event/{eventId}': { save: 'unknown', along: { locationId: 'loc' }, proof: never('a body with the status alone was accepted, but the other fields were not read after it') },
});
