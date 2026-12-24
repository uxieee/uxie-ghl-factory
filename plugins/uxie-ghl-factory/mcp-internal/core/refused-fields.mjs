// What to change after HighLevel refused a request and named a field (bl-1584). "property locationId should not exist" came back with the
// advice to inspect the target, and the same call was sent three times. The forms below are those of the refusals in our records.
//
// The words of the answer are not repeated here: `detail` holds them, scrubbed. Only the name of a field is, when it can be nothing but a name.
import { containsSecrets } from './errors.mjs';

const F = '[A-Za-z_$][\\w$-]*(?:\\.[\\w$-]+|\\[\\d+\\])*';
const form = (source) => new RegExp(`^${source}$`, 'i');
const MISSING = [`(${F}) (?:should not be empty|is required(?: and must .*| when .*| in .*| \\(in .*\\))?|can'?t be undefined|cannot be (?:blank|empty|undefined)|is missing|not provided|must be (?:defined|provided))`, `Please provide an? (${F})`, `The required field (${F}) is missing`].map(form);
const IN_ADDRESS = [`(${F}) is missing in query`, `(${F}) query parameter is required`].map(form);
const ONE_OF = [form(`Either (${F}) or (${F}) (?:must be provided|is required)`), form(`(${F}) or (${F}) is required`), new RegExp(`^(${F})/(${F}) (?:is required|must be .*)$`, 'i')];
const LIMIT = form(`(${F}) (?:cannot exceed|can not exceed|must (?:not (?:be (?:greater|less|more)|exceed)|contain|be (?:shorter|longer|greater|less|between|within|at least|at most|after|before))).*`);
const TYPES = [[/^a number string/i, 'a text of digits'], [/^an? (?:non-empty )?string/i, 'a text'], [/^a boolean/i, 'true or false'], [/^an? (?:integer|positive|valid )*\s?(?:number|integer)/i, 'a number, without quotes'], [/^an? (?:non-empty )?array/i, 'a list'], [/^(?:an? (?:non-empty )?object|either object or array)/i, 'an object'],
  [/^a valid ISO 8601 date|^a Date/i, 'a date like 2026-12-23T10:00:00.000Z'], [/^a (?:valid )?(?:mongodb id|uuid|objectid)/i, 'an id as HighLevel makes it'], [/^an? (?:valid )?email/i, 'an e-mail address'], [/^an? (?:valid )?URL/i, 'a whole address with https://']];
const LISTED = /^(?:one of\b|either\b|[\w-]+(?:, [\w-]+)*,? or [\w-]+$)/i;

/** One sentence of the answer: { fields, what, want? } or null. */
function faultIn(sentence) {
  const text = sentence.trim().replace(/[.!]+$/, '').replace(/^[A-Z]\w*(?: \w+){0,3}: (?=\S+ (?:is|should|must|can)\b)/, '').replace(/^Key (?=["'])/, '').replace(/^(The required field )?["']([^"']+)["']/, '$1$2');
  const list = new RegExp(`^(${F}) array is required$`).exec(text); if (list) return { what: 'missing', fields: [list[1]], want: 'a list' };
  const only = new RegExp(`^(${F}) is only allowed when .+$`).exec(text); if (only) return { what: 'case', fields: [only[1]] };
  const extra = /^(?:(\S+)\.)?property (.+) should not exist$/i.exec(text) ?? /^()(\S+) is not allowed$/i.exec(text);
  if (extra) return { what: 'leave', fields: [extra[1] ? `${extra[1]}.${extra[2]}` : extra[2]] };
  for (const re of ONE_OF) { const m = re.exec(text); if (m) return { what: 'one of', fields: [m[1], m[2]] }; }
  for (const [list, isAddress] of [[IN_ADDRESS, true], [MISSING, false]]) for (const re of list) { const m = re.exec(text); if (m) return { what: 'missing', fields: [m[1]], isAddress }; }
  const limit = LIMIT.exec(text); if (limit) return { what: 'limit', fields: [limit[1]] };
  const must = new RegExp(`^(?:(${F})\\.)?(each value in )?(?:nested property )?(${F}) must be (.+)$`, 'i').exec(text);
  if (!must) return null;
  const [, above, each, last, rest] = must; const field = above && above !== last ? `${above}.${last}` : last; const type = TYPES.find(([re]) => re.test(rest))?.[1];
  return { fields: [field], isEach: Boolean(each), ...(type ? { what: 'type', want: type } : { what: LISTED.test(rest) ? 'listed' : 'known' }) };
}

/** The sentences of a refusal. Some services send one text for all of them, or a text that is itself a list or an answer. */
function sentencesOf(json) {
  const said = Array.isArray(json) ? json : [json?.message, json?.msg, json?.error].find((v) => (typeof v === 'string' && v) || Array.isArray(v));
  if (typeof said === 'string' && /^[[{]/.test(said)) { let inside = null; try { inside = JSON.parse(said); } catch { /* an ordinary text */ } if (inside) return sentencesOf(inside); }
  return [said ?? []].flat().filter((s) => typeof s === 'string').flatMap((s) => s.split(new RegExp(`[,;]\\s*(?=(?:property |each value in |${F} (?:should|must|is|can't|cannot)\\b))`)));
}

/** The keys that this save does not know, when the refusal says nothing else: ["a", "rows.0.b"]. Else none: then leaving them out is not enough. */
export function refusedKeys(json) {
  if (json === null || typeof json !== 'object') return [];
  const faults = sentencesOf(json).map(faultIn);
  return faults.every((f) => f?.what === 'leave' && isName(f.fields[0])) ? faults.map((f) => f.fields[0].replace(/\[(\d+)\]/g, '.$1')) : [];
}

const at = (body, field) => field.replace(/\[(\d+)\]/g, '.$1').split('.').reduce((v, key) => (v !== null && typeof v === 'object' && Object.hasOwn(v, key) ? v[key] : undefined), body);
const isEmpty = (v) => v === null || v === '' || (Array.isArray(v) && !v.length);
/** A caller can send a credential, an id or a text as a name, and the answer repeats it. */
const isName = (field) => field.length <= 80 && new RegExp(`^${F}$`).test(field) && field.split('.').every((part) => /^\d{1,3}$/.test(part) || (part.length <= 40 && (part.match(/\d/g) ?? []).length < 3 && !containsSecrets(part)));
const MOST = 8;
const listOf = (items) => `${items.slice(0, MOST).join(', ')}${items.length > MOST ? ` and ${items.length - MOST} more` : ''}`;
const IS_ACCOUNT = /^(?:locationId|location_id)$/;

/** Where does the account belong, when the body must not hold it? */
function accountPlace({ method, path, locationId, row }) {
  const [address, query = ''] = path.split('?');
  if ((locationId && path.includes(locationId)) || /(?:^|&)(?:locationId|location_id|altId)=/.test(query)) return 'the address names the sub-account already.';
  const hasId = method !== 'POST' || /\{/.test(row?.path ?? '') || address.split('/').some((part) => /^(?=.*\d)[\w-]{15,}$/.test(part));
  return hasId && !row?.query?.some((q) => IS_ACCOUNT.test(q.name)) ? 'the id in the address says already which sub-account it is.' : 'HighLevel takes the sub-account from `?locationId=…` in the address here.';
}

/**
 * The advice for a refused request, or null when the answer names no field. json: the answer; row: the endpoint in our catalogue, when it is known.
 */
export function adviceForRefusal(json, { method, path, body, locationId, row }) {
  if (json === null || typeof json !== 'object') return null;
  const sentences = sentencesOf(json); const faults = sentences.map(faultIn);
  const query = new URLSearchParams(path.split('?')[1] ?? ''); const inAddress = (field) => query.has(field.split(/[.[]/)[0]);
  const hasBody = method !== 'GET' && body !== null && typeof body === 'object';
  const show = (field) => (isName(field) ? `\`${field}\`` : 'a field whose name is not shown');
  const todo = { leave: new Map(), leaveAddress: new Map(), add: new Map(), addAddress: new Map() }; const say = []; const about = new Set();
  const fields = new Map(); const cases = [];
  for (const fault of faults) if (fault && !['one of', 'leave', 'case'].includes(fault.what)) { const field = /^LocationId$/.test(fault.fields[0]) ? 'locationId' : fault.fields[0]; const known = fields.get(field) ?? {}; fields.set(field, { ...known, [fault.what]: true, ...(fault.want ? { want: fault.want } : {}), ...(fault.isAddress ? { isAddress: true } : {}), ...(fault.isEach ? { isEach: true } : {}) }); }
  for (const fault of faults) {
    if (fault?.what === 'leave') {
      const [field] = fault.fields; const isThere = hasBody && at(body, field) !== undefined;
      todo[!isThere && (inAddress(field) || !hasBody) ? 'leaveAddress' : 'leave'].set(show(field)); if (IS_ACCOUNT.test(field)) about.add(`About \`${field}\`: ${accountPlace({ method, path, locationId, row })}`);
    } else if (fault?.what === 'one of') say.push(`Send one of ${fault.fields.map(show).join(', ')}.`); else if (fault?.what === 'case') cases.push(show(fault.fields[0]));
  }
  const sendAs = []; const listed = []; const known = []; const limits = []; const fill = [];
  for (const [field, f] of fields) {
    const value = hasBody ? at(body, field) : undefined; const isSent = value !== undefined || (!hasBody && inAddress(field)); const name = show(field);
    const want = f.want ?? (f.listed ? 'one of the values in `detail`' : f.known ? 'a value that HighLevel knows' : null);
    if (!isSent || (f.missing && !isEmpty(value))) {
      const isAddress = f.isAddress || !hasBody || value !== undefined || (!inAddress(field) && Boolean(row?.query?.some((q) => q.name === field)));
      todo[isAddress ? 'addAddress' : 'add'].set(want ? `${name} (${want})` : name);
      if (IS_ACCOUNT.test(field)) about.add(`\`${field}\` takes the same id as the argument locationId.`); if (field === 'altId') about.add('`altId` takes the id of the sub-account, together with altType: "location".');
    } else if (f.missing) fill.push(name);
    else if (f.type) sendAs.push(`Send ${f.isEach ? 'each entry of ' : ''}${name} as ${f.want}.`);
    else if (f.listed) listed.push(name); else if (f.known) known.push(name); else limits.push(name);
  }
  const line = (map, start) => (map.size ? [`${start}: ${listOf([...map.keys()])}.`] : []);
  const parts = [...line(todo.leave, 'Leave out of the body'), ...line(todo.leaveAddress, 'Leave out of the address (after the ?)'), ...line(todo.add, 'Add to the body'), ...line(todo.addAddress, 'Add to the address (after the ?)'), ...(fill.length ? [`Fill in: ${listOf(fill)}.`] : []), ...say.slice(0, 3), ...sendAs.slice(0, MOST),
    ...(listed.length ? [`Give ${listOf(listed)} one of the values that \`detail\` lists.`] : []), ...(known.length ? [`Give ${listOf(known)} a value that HighLevel knows: \`detail\` does not list them, so read a stored one.`] : []), ...(limits.length ? [`Bring ${listOf(limits)} inside the limit that \`detail\` names.`] : []),
    ...(cases.length ? [`${listOf(cases)}: only in the case that \`detail\` names. Leave it out, or change the other field.`] : []), ...about];
  if (!parts.length) return null;
  return `HighLevel refused this request and names what is wrong. ${parts.join(' ')}${faults.some((f) => !f) ? ' `detail` says more.' : ''} Then send the corrected request: the same request again is refused again.`;
}
