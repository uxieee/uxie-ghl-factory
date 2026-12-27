// One read-back helper with three honest answers.
//
// HighLevel can answer a write with a 503, or not at all, and still have saved it (bl-1559), or not (bl-1556). Its
// reads can show the old state for some seconds after a write that landed (bl-1535; bl-1089 likely, not proven: a key that
// HighLevel adds, or another key order, gives the same picture). A tool that calls either of these "failed" makes the
// agent send the write again, and that makes duplicates. So a separate read decides:
//
//   saved      a read shows the new value.
//   not-saved  all reads worked, the last two are equal, and they equal the state before the write.
//   unclear    everything else: a read failed, the state before is not known, or somebody else's third value.
//
// Nothing here ever sends a write a second time.
import { createHash } from 'node:crypto';
import { fail, CODES } from './errors.mjs';

/** The waits before each read, in ms: 6.5 s in all. A read that shows the new value ends the wait at once. */
export const READ_BACK_DELAYS_MS = Object.freeze([0, 500, 1000, 2000, 3000]);

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * What HighLevel puts into an ANSWER and does not store: it is new on each read, also when nothing was written.
 * Only a name that evidence shows is in this list. Proven live on 2026-12-23 (t11b, t09p: each read twice, no write between):
 * `traceId` is the only field that differs, in page data, funnel, form, pipeline, custom value, agent and calendar reads;
 * nothing differs in the page record, the version list and the workflow list. Our own captures say the same:
 * of 4,154 pairs of reads of one address, `traceId` is the whole difference in 1,549. The one `traceId` that is stored stands in
 * createdBy and lastUpdatedBy, next to the time of that write, so nothing is hidden. dateUpdated, updatedAt and version are
 * not noise: they move only with a write.
 */
export const READ_NOISE = Object.freeze(['traceId']);
const isNoise = (key) => READ_NOISE.includes(key);

const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).filter((key) => !isNoise(key)).sort().map((key) => [key, sorted(value[key])]));
  return value;
};
/** Equal as stored data. The order of object keys is not a difference: HighLevel's store does not keep it. Nor is READ_NOISE. */
export const sameValue = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

/** The state of a stored object as a short text: equal for two reads with no write between them. */
export const fingerprint = (value) => createHash('sha256').update(JSON.stringify(sorted(value ?? null))).digest('hex').slice(0, 32);

/** A 2xx answer that holds nothing. It says nothing about the object: not that it is there, and not that it is gone. */
export const isBlank = (json) => json === null || json === undefined || json === '' || (typeof json === 'object' && !Array.isArray(json) && Object.keys(json).every(isNoise));

/** For a reader: the error to throw when HighLevel refused the READ, so that it never counts as a value. */
export const readFailed = (response) => new Error(`HTTP ${response?.status ?? 'without a status'}`);

/**
 * Read until `saved(value)` is true or the delays are used up, then judge.
 * `read(n)` returns the part of the object that the write changes, or throws when it could not read it.
 * `before` is that same part as it was before the write; leave it out when it is not known.
 * `stop({value, error})` ends the reads early; only the older helpers need it.
 */
export async function readBack({ read, saved, before, delays = READ_BACK_DELAYS_MS, sleep = realSleep, stop = null }) {
  const values = [];
  const errors = [];
  let reads = 0;
  for (const delay of delays) {
    if (delay) await sleep(delay);
    reads += 1;
    let value;
    let error = null;
    try {
      value = await read(reads);
      values.push(value);
      if (saved(value)) return { answer: 'saved', value, reads, why: `read ${reads} shows the new value` };
    } catch (e) {
      error = e instanceof Error ? e : new Error(String(e));
      errors.push(error);
    }
    if (stop?.({ value, error })) break;
  }
  const value = values.at(-1);
  const steady = values.length >= 2 && sameValue(value, values.at(-2));
  if (!errors.length && steady && before !== undefined && sameValue(value, before)) {
    return { answer: 'not-saved', value, reads, why: `${reads} reads show the state from before the write` };
  }
  const why = errors.length ? `${errors.length} of ${reads} reads failed (${errors.at(-1).message}) and no read shows the new value`
    : before === undefined ? 'no read shows the new value, and the state before the write is not known'
      : values.length < 2 ? 'one read is not enough to say that nothing was saved'
        : !steady ? 'the last two reads differ, and none shows the new value'
          : 'the reads show neither the old state nor the new one';
  return { answer: 'unclear', value, reads, why, ...(errors.length ? { error: errors.at(-1) } : {}) };
}

/**
 * Did this write end without a clear answer? A 5xx or a lost connection: yes. A refusal (4xx) and an error raised
 * before anything was sent (it carries its own remediation): no, those are certain.
 * `write` is what safeGatewayCall returns: { value: {status, ok, json}, threw, error }.
 */
export function isUncertainWrite(write) {
  if (write.threw) return !(write.error?.code && write.error?.remediation) && !write.error?.gatewayResponse;
  return !write.value?.ok && (Number(write.value?.status) >= 500 || write.unsure === true);      // unsure: a refusal that this route is known to give although it did the work
}

// The answers and errors of the uncertain writes that a read-back has judged. core/honest-writes.mjs asks it.
const judged = new WeakSet();
const outcomeOf = (write) => write.value ?? write.error;
export const wasJudged = (write) => judged.has(outcomeOf(write));
/** For a tool that judges a write by a read of its own, not through afterUncertainWrite. */
export const markJudged = (write) => { const outcome = outcomeOf(write); if (outcome && typeof outcome === 'object') judged.add(outcome); };

/**
 * After a write with no clear answer: read, then judge. It takes the outcome of the write, not the write itself, so it
 * cannot send it again. `answer` is null when the write was not uncertain; then nothing is read.
 */
export async function afterUncertainWrite({ write, readBack: options }) {
  const httpStatus = write.value?.status ?? null;
  if (!isUncertainWrite(write)) return { answer: null, httpStatus };
  markJudged(write);
  const result = await readBack(options);
  const said = httpStatus ? `answered ${httpStatus} to the write` : 'gave no answer to the write';
  return { ...result, httpStatus, writeAnswer: httpStatus ?? 'no answer',
    ...(result.answer === 'saved' ? { writeNote: `HighLevel ${said}, but a separate read shows the change. Do not send it again.` } : {}) };
}

/**
 * The waits for ONE tool call: call the returned function for each read-back. They share the 6.5 seconds, so a tool
 * with several read-backs does not wait longer in all; with no time left it still reads once.
 */
export function readBackWaits({ rereadOptions = {}, sleep } = {}) {
  const { tries, delays: given = READ_BACK_DELAYS_MS, sleep: ownSleep } = rereadOptions;
  const delays = tries ? Array.from({ length: tries }, (_, i) => given[i] ?? 0) : given;
  const nap = ownSleep ?? sleep ?? realSleep;
  let left = delays.reduce((sum, ms) => sum + ms, 0);
  return () => {
    const fit = [];
    let used = 0;
    for (const ms of delays) {
      if (used + ms > left) break;
      used += ms;
      fit.push(ms);
    }
    return { delays: fit, sleep: async (ms) => { left -= ms; await nap(ms); } };
  };
}

/** The read to do, as text: the tool and its arguments. */
export const readCall = ({ tool, args }) => `${tool} ${JSON.stringify(args)}`;

/**
 * The failure for an answer that is not "saved".
 * what: what was written. next: the read to do, {tool, args}. seen: what the reads show, in a few words, or a function for it.
 * again: what to send when nothing was saved, for a call whose earlier writes did land.
 * adds: the write adds something. Then a second send makes a duplicate, and HighLevel's lists can be older than our reads.
 */
export function readBackFailure(result, { what, next, seen = '', adds = false, again = 'You can send the same call again.' }) {
  const text = typeof seen === 'function' ? seen() : seen;
  const shown = text ? ` ${text}` : '';
  if (result.answer === 'not-saved') {
    return fail(CODES.VERIFY_FAILED, `HighLevel did not save ${what}: ${result.why}.${shown}`,
      adds && next ? `HighLevel's lists can be late. Directly before you send it again, read once more: ${readCall(next)}. ${again}` : again);
  }
  return fail(CODES.VERIFY_UNCLEAR, `It is unclear whether HighLevel saved ${what}: ${result.why}.${shown}`,
    next ? `Read first: ${readCall(next)}. Do not send the write again before it.`
      : 'No tool can read this. Look in HighLevel first. Do not send the write again before it.');
}

/** The short data that goes with an answer. */
export const readBackData = (result, next) => ({ answer: result.answer, reads: result.reads,
  ...(result.writeAnswer ? { writeAnswer: result.writeAnswer } : {}), ...(result.answer === 'unclear' ? { nextRead: next ?? null } : {}) });

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const partner = (rows, row, index) => { const id = row?.id ?? row?._id; return id === undefined ? rows[index] : rows.find((r) => (r?.id ?? r?._id) === id); };
/**
 * What a write takes away and a read still shows: the paths of values that stood in `before`, are not in `want`, and are
 * in `got`. A comparison of `want` with `got` alone cannot see them: it must allow more than was sent, because HighLevel
 * adds values of its own. Those stood neither in `before` nor in `want`, so they are not named here.
 */
export function leftBehind(want, before, got, path = '') {
  if (Array.isArray(want) && Array.isArray(before) && Array.isArray(got)) {
    const count = (rows, value) => rows.filter((r) => sameValue(r, value)).length;
    const kept = before.filter((v, i) => before.findIndex((b) => sameValue(b, v)) === i && count(before, v) > count(want, v) && count(got, v) > count(want, v));
    return kept.length ? [path] : want.flatMap((v, i) => leftBehind(v, partner(before, v, i), partner(got, v, i), `${path}[${i}]`));
  }
  if (!isMap(want) || !isMap(before) || !isMap(got)) return [];
  return Object.keys(before).flatMap((key) => {
    const at = path ? `${path}.${key}` : key;
    return key in want ? leftBehind(want[key], before[key], got[key], at) : isNoise(key) || isEmpty(before[key]) || isEmpty(got[key]) ? [] : [at];
  });
}

// A setting that is off is stored as null, '', {} or [], or not at all: all the same thing.
const isEmpty = (v) => v === undefined || v === null || v === '' || (typeof v === 'object' && Object.keys(v).length === 0);
/** Is everything in `want` stored in `got`? HighLevel may store more keys than were sent, also in the rows of a list. */
export const holds = (want, got) => (isEmpty(want) ? isEmpty(got)
  : Array.isArray(want) ? Array.isArray(got) && got.length === want.length && want.every((v, i) => holds(v, got[i]))
  : want && typeof want === 'object' && !Array.isArray(want) ? Object.keys(want).every((k) => isNoise(k) || holds(want[k], got?.[k]))
    : sameValue(want, got));
const settingOf = (doc, key) => (key === 'statsView' ? doc?.meta?.statsView ?? false
  : key === 'workflowNote' ? doc?.workflowNote?.content : doc?.[key]);

/**
 * The read-back of a saved workflow document, for readBack().
 * get()             reads the workflow (a gateway answer).
 * before            the workflow as read before the write; sentTemplates: the steps that were sent.
 * check(templates)  → {saved}: are the stored steps the ones that were sent?
 * settings          the settings that the write changes, {key: value sent}.
 * acknowledged      HighLevel answered 2xx. If it did not, a write that changes nothing visible (the same steps, the same
 *                   settings) can never be proven: a version that moved can be the save of another person.
 * last()            the last document that was read: {response, check, wrongSettings, seen}, or null.
 * seen()            what the reads show, in words; when every read failed, the version from before.
 */
export function workflowReadBack({ get, before, sentTemplates, check, settings = {}, acknowledged = true }) {
  const keys = Object.keys(settings);
  const wanted = (key) => (key === 'workflowNote' ? settings[key]?.content : settings[key]);
  const part = (doc) => ({ version: doc?.version ?? null, templates: doc?.workflowData?.templates, settings: keys.map((k) => settingOf(doc, k) ?? null) });
  const changesSomething = !sameValue(sentTemplates, before?.workflowData?.templates) || keys.some((k) => !holds(wanted(k), settingOf(before, k)) || leftBehind(wanted(k), settingOf(before, k), settingOf(before, k)).length);
  let last = null;
  return {
    before: part(before),
    read: async () => {
      const response = await get();
      if (!response.ok) throw readFailed(response);
      const templates = response.json?.workflowData?.templates;
      if (!Array.isArray(templates)) throw new Error('the workflow read holds no steps');
      const wrongSettings = keys.filter((k) => !holds(wanted(k), settingOf(response.json, k)) || leftBehind(wanted(k), settingOf(before, k), settingOf(response.json, k)).length);
      last = { response, check: check(templates), wrongSettings,
        seen: `The workflow reads version ${response.json.version ?? 'unknown'} (before: ${before?.version ?? 'unknown'}).${wrongSettings.length ? ` Not as sent: ${wrongSettings.join(', ')}.` : ''}` };
      return part(response.json);
    },
    saved: () => last.check.saved && !last.wrongSettings.length && (acknowledged || changesSomething),
    last: () => last,
    seen: () => last?.seen ?? `The workflow was version ${before?.version ?? 'unknown'} before the write.`,
  };
}

/** Rows in the order of their id, so that two reads of one list compare as equal. */
export const rowsById = (rows, idOf) => [...(rows ?? [])].sort((a, b) => String(idOf(a)).localeCompare(String(idOf(b))));

/**
 * The part of the trigger list that ONE trigger write changes: its own row, or for a new trigger every row that is not
 * known yet. `earlier` are the trigger writes that this call sent before, [{returnedId}].
 */
export function triggerReadBack({ request, earlier, before, idOf, read }) {
  const known = new Set([...before.map(idOf), ...earlier.map((e) => e.returnedId)].filter(Boolean));
  const part = (rows) => rowsById(rows.filter((row) => (request.method === 'POST' ? !known.has(idOf(row)) : idOf(row) === request.triggerId)), idOf);
  return { before: part(before), read: async () => part(await read()) };
}
