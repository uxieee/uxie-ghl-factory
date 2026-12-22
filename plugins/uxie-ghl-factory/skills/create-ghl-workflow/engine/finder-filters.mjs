// The filter rows of the finder steps. A finder with no row, or with a row GHL cannot read, takes ANY record of the contact:
// it saves clean and opens clean (bl-1509). So a row is written in one form, and a patch never empties the rows by accident.
//
//   author form (build, add ops):  find: { filters: [{ field, operator, value }] }        (find_contact: find: { fields: [...] })
//   stored form (modifyStep):      attrPatch: { __customInputFields__: [{ filterField, value: <operator>, secondValue: <value> }] }
//
// `value` is the operator in the stored form and the value in the author form. A row that mixes the two loses the id.
import { IRError } from './ir.mjs';
import { holeIn } from './holes.mjs';

// The operators of the find_opportunity asset, all of them. For the last two the drawer hides the value ("Is Not Empty",
// "Is Empty"). A date field has its start date in the place of the operator, and its end date is not required.
const OPERATORS = new Set(['eq', 'not_eq', 'contains', 'not_contains', 'lt', 'gt', 'exists', 'not_exists']);
const NO_VALUE = new Set(['exists', 'not_exists']);
const isDate = (v) => /^\d{4}[-/]\d\d[-/]\d\d/.test(String(v ?? ''));
const needsValue = (operator) => !NO_VALUE.has(operator) && !isDate(operator);

const FINDERS = {
  find_opportunity: { rows: '__customInputFields__', anyAllowed: true, store: (r) => ({ __customInputs__: {}, filterField: r.field, value: r.operator, secondValue: r.value }),
    isStored: (r) => filled(r?.filterField) && filled(r?.value) && (filled(r?.secondValue) || !needsValue(r.value)) },
  co_find_company_record: { rows: '__customInputFields__', store: (r) => ({ __customInputs__: {}, filterField: r.field, valueField: r.value }),
    isStored: (r) => filled(r?.filterField) && filled(r?.valueField) },
  find_contact: { rows: 'fields', store: (r) => r, isStored: () => true, asIs: true },
};
const filled = (v) => v !== undefined && v !== null && String(v).trim() !== '';
const MIXED = ['filterField', 'secondValue', 'valueField'];

/** A row in any of the spellings, in the author form. What is missing becomes a <…> to fill in. */
function authorRow(type, row) {
  const r = row && typeof row === 'object' ? row : {};
  const field = r.field ?? r.filterField ?? '<field>';
  if (type !== 'find_opportunity') { const value = r.valueField ?? r.value; return { field, value: filled(value) ? value : '<value>' }; }
  // With no operator beside it, a `value` that is an operator (or a start date with an end beside it) is the operator.
  const swapped = r.operator === undefined && ('secondValue' in r || (OPERATORS.has(r.value) && ('filterField' in r || NO_VALUE.has(r.value))));
  const operator = r.operator ?? (swapped ? r.value : undefined) ?? 'eq';
  const operand = 'secondValue' in r ? r.secondValue : swapped ? undefined : r.value;
  return { field, operator, ...(filled(operand) ? { value: operand } : needsValue(operator) ? { value: '<value>' } : {}) };
}
const isAuthorRow = (type, r) => Boolean(r) && typeof r === 'object' && filled(r.field) && !MIXED.some((k) => k in r)
  && (type === 'find_opportunity' ? (filled(r.value) ? r.operator !== undefined || !NO_VALUE.has(r.value) : !needsValue(r.operator)) : filled(r.value));
const holeOf = (r) => (r && typeof r === 'object' ? Object.values(r).map(holeIn).find(Boolean) ?? null : null);

/** Build: every row of find.filters has a field and a value, under those names. */
export function refuseBadFilterRows(n) {
  const rows = Array.isArray(n.find?.filters) ? n.find.filters : [];
  const open = rows.findIndex(holeOf);
  if (open !== -1) throw new IRError('FIND_FILTER_ROW', `${n.type} '${n.name ?? n.ref}': in row ${open + 1} of find.filters ${holeOf(rows[open])} is a hole to fill in, not a value. Write the real one.`);
  const at = rows.findIndex((r) => !isAuthorRow(n.type, r));
  if (at === -1) return;
  throw new IRError('FIND_FILTER_ROW', `${n.type} '${n.name ?? n.ref}': row ${at + 1} of find.filters has no field or no value under those names, so the filter would `
    + `be lost and the step would take any record. Write ${n.type === 'find_opportunity' ? 'field, operator and value (exists and not_exists take no value)' : 'field and value'}: `
    + `find: ${JSON.stringify({ ...n.find, filters: rows.map((r) => authorRow(n.type, r)) })}`);
}

/** Edit: the attrPatch of a modifyStep on a finder, checked. Returns the patch to apply. */
export function checkedFinderPatch(step, patch) {
  const F = FINDERS[step?.type];
  if (!F || !patch || typeof patch !== 'object') return patch;
  const who = `modifyStep on ${step.type} '${step.name ?? step.id}'`;
  const { find, filters, ...rest } = patch;
  const own = find ?? (filters !== undefined ? { filters } : undefined);
  const rowsSaid = own?.filters ?? own?.fields;
  const matchAny = F.anyAllowed === true && find?.matchAny === true;
  const write = (rows, more) => JSON.stringify({ ...rest, ...more, [F.rows]: rows.map((r) => (F.asIs || (F.isStored(r) && !filled(r?.field)) ? r : F.store(authorRow(step.type, r)))) });
  if (own !== undefined && !(matchAny && rowsSaid === undefined)) {
    const { filters: _f, fields: _r, matchAny: _m, ...more } = own;
    if (rowsSaid === undefined && !Object.keys(more).length) return checkedFinderPatch(step, rest);
    throw new IRError('FIND_FILTERS_MISPLACED', `${who}: a patch goes over the stored attributes, which have no '${find !== undefined ? 'find' : 'filters'}', so this would be `
      + `stored and never read. Write attrPatch: ${rowsSaid === undefined ? JSON.stringify({ ...rest, ...more }) : write([].concat(rowsSaid), more)}`);
  }
  const next = matchAny && !(F.rows in rest) ? { ...rest, [F.rows]: [] } : rest;
  if (!(F.rows in next)) return next;
  const rows = Array.isArray(next[F.rows]) ? next[F.rows] : [];
  const had = step.attributes?.[F.rows]?.length > 0;
  if (!rows.length && had && !matchAny) {
    throw new IRError('FIND_FILTERS_MISSING', `${who} would remove every filter, and the step would then take any record. Leave ${F.rows} out of the patch to keep the filters`
      + `${F.anyAllowed ? '. If any opportunity is what you want, say so: attrPatch: { __customInputFields__: [], find: { matchAny: true } }.' : ', or give at least one row.'}`);
  }
  const open = rows.findIndex(holeOf);
  if (open !== -1) throw new IRError('FIND_FILTER_ROW', `${who}: in row ${open + 1} of ${F.rows} ${holeOf(rows[open])} is a hole to fill in, not a value. Write the real one.`);
  const bad = rows.findIndex((r) => !F.isStored(r));
  if (bad !== -1) throw new IRError('FIND_FILTER_ROW', `${who}: row ${bad + 1} of ${F.rows} is not in the stored form, so its filter would be lost. Write attrPatch: ${write(rows, {})}`);
  return next;
}
