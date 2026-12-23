// The due date of an "Add Task" step (task-notification.attributes.dueDate), bl-744.
//
// The save checks nothing here: a step with a due date of plain words was stored on 2026-09-29. HighLevel's own form decides what works. It reads
// a number N of days, "now", or {duration, unit: days|weeks|months|years, time?, skipWeekends?}, and stores the object. It knows no hours and no
// calendar date ("2026-12-31" becomes 2026 days), and it shows any other form as an empty required field. An object counts from the START of today
// in the account's time zone; a number did the same in a recorded run of 2026-09-28 (1, made at 22:34, was due at midnight, 1.5 hours later). So 2 is not 48 hours.
import { IRError } from './ir.mjs';

const TYPE = 'task-notification';
const UNITS = ['days', 'weeks', 'months', 'years'];
const FORMS = 'a number of days (1 = tomorrow at 00:00 in the account\'s time zone), "now", or {"duration":2,"unit":"days","skipWeekends":true}';

const show = (v) => JSON.stringify(v) ?? String(v);
const wholeNumber = (v) => (typeof v === 'number' || (typeof v === 'string' && v.trim() !== '')) && Number.isInteger(Number(v)) && Number(v) >= 0;

/** The unit that the author meant, for the correction: "day" is days, and hours are named in days. */
function meant(duration, unit) {
  const n = wholeNumber(duration) ? Number(duration) : 1;
  const word = String(unit ?? '').trim().toLowerCase();
  const plural = UNITS.find((u) => u === word || u === `${word}s`);
  if (plural) return { duration: n, unit: plural };
  if (/^h(ou)?rs?$/.test(word) && n >= 24) return { duration: Math.round(n / 24), unit: 'days' };
  return null;
}

/** null when the form is one that HighLevel reads, else {found, fix}. */
export function dueDateFault(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && (value === 'now' || value.includes('{{') || /^[1-9]\d*$/.test(value.trim()))) return null;
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1) return null;
  const write = (form) => `Write dueDate: ${show(form)}.`;
  if (value === 0) return { found: 'is 0, which HighLevel refuses when the workflow is published', fix: write('now') };
  if (typeof value !== 'object' || Array.isArray(value)) {
    const [, n, unit] = /^\s*(\d+)\s*([a-z]+)\s*$/i.exec(String(value)) ?? [];
    const form = meant(n, unit);
    return { found: `is ${show(value)}, which is not a number of days`, fix: form ? write(form) : `Write ${FORMS}.` };
  }
  const { duration, unit, time } = value;
  if (!wholeNumber(duration)) return { found: `has the duration ${show(duration)}`, fix: `The duration is a whole number. Write ${FORMS}.` };
  if (!UNITS.includes(unit)) {
    const form = meant(duration, unit);
    return { found: `has the unit ${show(unit)}; the task step knows days, weeks, months or years only`, fix: form ? write({ ...value, ...form }) : 'For a task that is due at once write dueDate: "now"; for a shorter time put a Wait step before the task.' };
  }
  if (time !== undefined && time !== null && !(typeof time === 'number' && Number.isFinite(time))) return { found: `has the time ${show(time)}`, fix: 'time is a moment in milliseconds, of which HighLevel reads the hour and the minute in the account\'s time zone. Leave it out for 00:00.' };
  return null;
}

/** Build and edit: refuse two users in one task. The step has one, and HighLevel would keep the second as a key that does nothing. A `user` that `before` held already is left alone. */
export function enforceOneUser(after, before = []) {
  const was = new Map(before.filter((t) => t?.type === TYPE).map((t) => [t.id, show(t.attributes?.user)]));
  const two = after.filter((t) => t?.type === TYPE && t.attributes?.user && t.attributes.assignedTo !== undefined && t.attributes.user !== t.attributes.assignedTo && was.get(t.id) !== show(t.attributes.user));
  if (two.length) throw new IRError('TWO_VALUES', two.map((t) => `The task step '${t.name ?? t.id}' names two users: "user" is ${show(t.attributes.user)}, and "assignedTo" is ${show(t.attributes.assignedTo)}. A task has one. Send one of the two words.`).join('\n'));
}

/** Build and edit: refuse a due date that this write brings in. A due date that `before` held already is left alone. */
export function enforceDueDates(after, before = []) {
  const was = new Map(before.filter((t) => t?.type === TYPE).map((t) => [t.id, show(t.attributes?.dueDate)]));
  const wrong = after.filter((t) => t?.type === TYPE && was.get(t.id) !== show(t.attributes?.dueDate)).map((t) => [t, dueDateFault(t.attributes?.dueDate)]).filter(([, f]) => f);
  if (wrong.length) throw new IRError('DUE_DATE', wrong.map(([t, f]) => `The due date of the task step '${t.name ?? t.id}' ${f.found}. ${f.fix}`).join('\n'));
}
