// w6d-3 (plan Task 3, bl-386, bl-418): the row TYPE a contact-field row stores is the builder's, not the author's word.
//
// A row authored as `type: 'text'` (update_contact_field's fields[], find_contact's filter rows) saves and runs, but the drawer shows no
// value box for it: the builder stores `string`. The mapping below is the builder's own, from the recovered source of the 2026-11-06 bundle:
//   - utils/conditions.ts getValueTypeFromCustomFieldType: the custom field's dataType → ValueDataType (TEXT/LARGE_TEXT/PHONE/URL/RICH_TEXT
//     → STRING; NUMERICAL/MONETORY → NUMBER; SINGLE_OPTIONS/RADIO/USER → SELECT; MULTIPLE_OPTIONS/CHECKBOX → MULTI_SELECT; DATE/DATE_TIME →
//     DATE; TIME → TIME; TEXTBOX_LIST → TEXTBOX_LIST);
//   - types/conditions.ts ValueDataType: the string each one stores ('string', 'select', 'numerical', 'multiselect', 'date', 'time_only',
//     'textbox_list').
// The standard Time Zone row (field 'timezone', title 'Timezone') stores 'select' (plan decision, w6d-3; the live drawer check decides).
// A stored row type the builder never uses ('text' among them) is rewritten, and the rewrite is ADVISORY: the step still builds.
//
// The UI-built stored rows this rests on: a text custom field saved from the builder reads back as `type: 'string'` with `date: ''`
// (the W6b UI-candidate captures, sniffs/workflows-w6b-2026-10-30/live-lift-ui-candidate-*.json). Nothing here reads an account.

export const VALUE_TYPE_BY_DATATYPE = Object.freeze({
  TEXT: 'string', LARGE_TEXT: 'string', PHONE: 'string', URL: 'string', RICH_TEXT: 'string',
  NUMERICAL: 'numerical', MONETORY: 'numerical',
  SINGLE_OPTIONS: 'select', RADIO: 'select', USER: 'select',
  MULTIPLE_OPTIONS: 'multiselect', CHECKBOX: 'multiselect',
  DATE: 'date', DATE_TIME: 'date', TIME: 'time_only', TEXTBOX_LIST: 'textbox_list',
});

export const TIMEZONE_FIELD = 'timezone';
export const TIMEZONE_ROW_TYPE = 'select';

/** The drawer's title of each standard contact field. The builder stores it in the row, and some of its rules read the title, not the field. */
export const CONTACT_ROW_TITLES = Object.freeze({ email: 'Email', phone: 'Phone', firstName: 'First Name', lastName: 'Last Name',
  name: 'Full Name', companyName: 'Company Name', address1: 'Street Address', city: 'City', state: 'State',
  postalCode: 'Postal Code', country: 'Country', website: 'Website', source: 'Source', dateOfBirth: 'Date Of Birth', timezone: 'Timezone' });

/** "Contact ID" is a choice of the Find Contact step only; the steps that write have no such row. */
const TITLES = { ...CONTACT_ROW_TITLES, id: 'Contact ID' };

const WARN_CODE = 'CONTACT_ROW_TYPE_REWRITTEN';

// The builder's type for one row, or undefined when the row's field is neither a standard one nor a custom field the account lists.
const builderTypeFor = (row, customFields) => {
  if (row.field === TIMEZONE_FIELD) return TIMEZONE_ROW_TYPE;
  const custom = customFields.find((c) => c && c.id === row.field);
  if (custom) return VALUE_TYPE_BY_DATATYPE[custom.dataType];
  return TITLES[row.field] && row.field !== 'dateOfBirth' ? 'string' : undefined;
};
// HighLevel stores the title with every row, and refuses a find_contact row that has none (bl-1511). An authored title stays.
const titled = (row, customFields) => {
  const title = row.title || customFields.find((c) => c && c.id === row.field)?.name || TITLES[row.field];
  return title && title !== row.title ? { ...row, title } : row;
};

// Returns a NEW array of rows. Rows are copied, never mutated: the caller keeps what it wrote.
//   - no title on a known field       → the name of the custom field, or the drawer's title of a standard field
//   - no type on a known field        → the builder's type (no warning: the drawer needs it)
//   - type 'text' or 'input'          → the builder's type, or 'string' when the field is not listed (warned)
//   - Time Zone authored as anything but 'select' → 'select' (warned)
//   - no date key                     → date: '' (the builder stores that key on every row)
//   - any other authored type         → kept as written
const DRAWER_BLIND = new Set(['text', 'input']);
const dated = (row) => (row.date === undefined ? { ...row, date: '' } : row);
export function normalizeContactRows(rows, { customFields = [], warn, ref = '?' } = {}) {
  if (!Array.isArray(rows)) return rows;
  const lists = Array.isArray(customFields) ? customFields : [];
  return rows.map((given) => {
    if (!given || typeof given !== 'object' || typeof given.field !== 'string') return given;
    const row = titled(given, lists);
    const builder = builderTypeFor(row, lists);
    if (row.type === undefined) return dated(builder === undefined ? row : { ...row, type: builder });
    const timezoneWrong = row.field === TIMEZONE_FIELD && row.type !== TIMEZONE_ROW_TYPE;
    if (!DRAWER_BLIND.has(row.type) && !timezoneWrong) return dated(row);
    const type = builder ?? 'string';
    warn?.(`${WARN_CODE}: ${ref}: the row for '${row.title ?? row.field}' is written as '${row.type}'. The builder stores `
      + `'${type}' for this field, and the drawer shows no value box for '${row.type}'. Written as '${type}' instead; `
      + `the step still builds.`);
    return dated({ ...row, type });
  });
}
