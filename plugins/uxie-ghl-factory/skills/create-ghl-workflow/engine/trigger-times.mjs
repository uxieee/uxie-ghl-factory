// The times of two triggers that HighLevel takes without a word (both live 2026-10-30, corpus
// workflows/70-research/2026-10-30-w6a-engine-correctness.md): a schedule at '25:99' passes its validators and is stored, and a date
// reminder is stored with the hour 8 whatever hour is sent. A month before, a 9 was still stored.
import { IRError } from './ir.mjs';

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
const TIME_ROW = /^scheduler\.(daily|weekly|monthly)\.times$/;
const timesOf = (rows) => (rows ?? []).filter((r) => TIME_ROW.test(r?.field ?? '') && r.value !== undefined && r.value !== null).flatMap((r) => [].concat(r.value));
const quoted = (list) => list.map((x) => `'${x}'`).join(', ');

/** The times of a schedule in the form of the editor ('09:00' to '23:45'). `stored`: the rows are HighLevel's own, so a wrong time is told, not refused. */
export function checkScheduleTimes(rows, name, { stored = false, warn } = {}) {
  const times = timesOf(rows);
  const wrong = times.filter((t) => !CLOCK.test(t));
  if (wrong.length) {
    const said = `trigger '${name}': ${quoted(wrong)} is not a time of the day. HighLevel stores it without an error, and nobody has seen such a schedule run.`;
    if (!stored) throw new IRError('SCHEDULE_TIME', `${said} Write each time as hours and minutes with two digits: '09:00', '17:30'.`);
    warn?.(`SCHEDULE_TIME: ${said} It stands in the account already; this call does not change it.`);
  }
  const between = times.filter((t) => CLOCK.test(t) && Number(CLOCK.exec(t)[2]) % 15);
  if (between.length) warn?.(`SCHEDULE_TIME: trigger '${name}': HighLevel's editor offers quarter hours only, and nobody has seen a schedule run at ${quoted(between)}. Take a quarter hour, for example '09:00'.`);
}

const KEPT_HOUR = 8;
/** Before the write: the hour that a date reminder will get, when it is another one than asked. */
export function reminderHourWarning(name, runHour) {
  const hour = Number(runHour);
  if (hour === KEPT_HOUR) return null;
  return `DATE_REMINDER_HOUR: '${name}' asks for ${runHour} o'clock. When we sent another hour (October 2026), HighLevel kept ${KEPT_HOUR} o'clock. The answer after the save says what it kept.`
    + `${hour > KEPT_HOUR && hour < 24 ? ` For a later hour, let the workflow start with a wait (here ${hour - KEPT_HOUR} hour${hour - KEPT_HOUR === 1 ? '' : 's'}).` : ''}`;
}

const COMPARED = ['customDateFieldId', 'offsetDays', 'matchYear'];
/** After the write, on a separate read: what HighLevel kept of a date reminder's schedule. null = as sent, or no date reminder. */
export function reminderKept(name, sent, row) {
  if (!sent) return null;
  const kept = row?.custom_date_reminder_config;
  const head = `DATE_REMINDER_NOT_AS_SENT: '${name}'`;
  if (!kept) return `${head} is stored with no schedule (no date field, no hour), so it starts nothing. Look at the trigger in HighLevel before you publish.`;
  const said = [];
  if (Number(kept.runHour) !== Number(sent.runHour)) said.push(`runs at ${kept.runHour} o'clock, not at ${sent.runHour}`);
  const other = COMPARED.filter((k) => String(kept[k] ?? '') !== String(sent[k] ?? ''));
  if (other.length) said.push(`is stored with ${other.map((k) => `${k} ${kept[k] ?? '(none)'}, not ${sent[k]}`).join('; ')}`);
  return said.length ? `${head} ${said.join(' and ')}. HighLevel kept its own value; the same call again changes nothing.` : null;
}
