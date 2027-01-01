// The SEND-CLASS tier: internal-rail writes that can make GHL text people on its own, sign SMS
// compliance in the caller's name, or flip a Labs feature that cannot be switched back off.
//
// This is a tier ABOVE confirm, and it is NOT a refusal. raw-request-guards.mjs refuses shapes that
// have no legitimate version, and its header says anything "merely dangerous stays behind the confirm
// gate instead" (raw-request-guards.mjs:4-6). These calls are legitimate — turning an outbound agent
// on is a real operator task — but confirm:true is one boolean, and the measured failure is a caller
// that sets it without ever reading what the call does. So a send-class write needs, in addition:
//   acknowledge: <ackToken>
// where ackToken is a hash of THIS request (method + normalised path + canonical wire body + rule),
// handed out only in the preview next to the consequence in words. A token for a different body is
// refused. The token proves the consequence passed through the caller's context; it does not replace
// asking the human (the skills still require that before any ack is passed).
//
// Classified by EFFECT (W5a Decision 1, review REV-I2): the path is normalised (resolved as fetch
// resolves it — dot-segments, `\`, tab/CR/LF, final review C1 — then case, `//`, one decode, query,
// trailing `/`, a full URL's pathname) and the body is judged AS SENT, so a different
// spelling of the same call lands in the same class. Pure: no gateway, no catalogue, no account
// state — so where the effect depends on state it cannot see (is this agent's outbound armed?), it
// treats unknown as armed.
//
// Evidence: knowledge sniffs/convai-wave-2026-10-29 — live-outbound-runtime-L5-L7.json (the config
// POST stamps the compliance acceptance; an employee PUT {mode:'auto-pilot'} armed the agent),
// live-ai-campaign-L8.json (the campaign body), live-labs-before.json (which cards are one-way),
// UI-WALK-FINDINGS.md §8 (Build with AI saves agents mid-chat).

import { createHash } from 'node:crypto';
import { CODES, fail } from './errors.mjs';

const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// The body AS SENT: the gateway serializes with JSON.stringify, which drops undefined-valued keys
// (the same reasoning as raw-request-guards.mjs onWire). A pre-serialized JSON string is read back.
const onWire = (body) => {
  if (body === undefined) return undefined;
  if (typeof body === 'string') { try { return JSON.parse(body); } catch { return body; } }
  try { return JSON.parse(JSON.stringify(body)); } catch { return body; }
};

const normMethod = (method) => String(method ?? '').trim().toUpperCase();

// What fetch(base + path) puts on the wire (W5a final review C1). The gateway concatenates an origin-only base with
// the path, and the WHATWG URL parser then resolves `.`/`..` (raw or %2e-encoded), turns `\` into `/` and drops
// tab/CR/LF. Resolving against a dummy origin by CONCATENATION (not `new URL(p, base)`, which would read `//host/x`
// as protocol-relative) reproduces that pathname exactly. null when the text does not parse.
const WIRE_ORIGIN = 'https://wire.invalid';
export function wirePathname(p) {
  try { return new URL(WIRE_ORIGIN + (p.startsWith('/') ? p : `/${p}`)).pathname; } catch { return null; }
}
const decodeOnce = (p) => { try { return decodeURIComponent(p); } catch { return p; } };
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

/** normalisePath in the letters as they are: an id keeps its capitals. */
export function cleanPath(path) {
  let p = String(path ?? '').trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(p)) {
    try { p = new URL(p).pathname; } catch { /* keep the raw text */ }
  } else {
    p = wirePathname(p) ?? p.split(/[?#]/)[0];
  }
  p = decodeOnce(p).split(/[?#]/)[0];
  p = wirePathname(p) ?? p;
  p = p.replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  return p.startsWith('/') ? p : `/${p}`;
}

/**
 * The path the wire will carry, folded for comparison: resolved as fetch resolves it (dot-segments, `\`, tab/CR/LF),
 * one decode (a bad encoding keeps the raw text), resolved AGAIN (a decoded %2e%2e%2f the server might honour is
 * judged as the traversal it spells — the conservative direction), no query/fragment, lowercase, `//` collapsed,
 * no trailing `/`.
 */
export const normalisePath = (path) => cleanPath(path).toLowerCase();

/**
 * Why this raw path is non-canonical, or null (W5a final review C1). A path whose wire form differs from its text has
 * no legitimate use, and every path-scoped guard (send-class, refuseRawRequest, R-95, the catalogue trap) judges the
 * text — so raw_request refuses these before any of them runs: control characters anywhere, a backslash in the path,
 * a `.`/`..` segment (raw, or once decoded — %2e, %2e%2e%2f), a `#` anywhere (the rest never leaves), or a path the
 * URL parser rewrites.
 */
export function nonCanonicalPathReason(path) {
  const s = String(path ?? '');
  if (CONTROL.test(s)) return 'it contains a control character (tab, CR, LF or similar), which fetch silently drops';
  if (s.includes('#')) return 'it contains a #: nothing behind it is sent (a # that belongs to a value is written %23)';
  const pathPart = s.split('?')[0];
  const decoded = decodeOnce(pathPart);
  if (CONTROL.test(decoded)) return 'it contains a percent-encoded control character';
  if (pathPart.includes('\\') || decoded.includes('\\')) return 'it contains a backslash, which fetch reads as `/`';
  const dotSegment = (p) => p.split('/').some((seg) => seg === '.' || seg === '..');
  if (dotSegment(pathPart) || dotSegment(decoded)) return 'it contains a `.` or `..` segment (raw or %2e-encoded), which resolves to a different route';
  const wire = wirePathname(pathPart);
  if (wire === null || decodeOnce(wire) !== decoded) return `it resolves to ${JSON.stringify(wire)} on the wire, not to the path given`;
  return null;
}

// The four Labs cards read isIrreversibleFeature:false among the six flipped on 2026-10-29
// (live-labs-before.json). Every other key — one-way, card-less (conversationsAI.timezone) or
// unknown — is irreversible until a card says otherwise. Lowercase: paths and keys compare folded.
const REVERSIBLE_LABS = new Set([
  'conversationsai.chatbuilder',
  'conversationsai.flowbuilderv2',
  'aiemployeemcpsupport',
  'conversationsai.provider',
]);

// `{a:{b:true}}` and `{"a.b":true}` are the same flag. Leaves are anything that is not a plain object.
function flattenFlags(node, prefix = '', out = []) {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isPlainObject(v)) flattenFlags(v, key, out);
    else out.push([key, v]);
  }
  return out;
}

// Bulk types known NOT to message anyone (corpus + captures, 2026-10-30). Anything else — including a type GHL adds
// tomorrow — is treated as a send: bulk-whatsapp, bulk-review-request and bulk-campaign carry no "message" word.
const NON_MESSAGING_BULK = new Set(['bulk-edit', 'bulk-ops-delete', 'bulk-delete', 'bulk-delete-v2', 'bulk-contact-delete',
  'bulk-delete-contact', 'bulk-contacts-to-company', 'bulk-export', 'bulk-import-v2', 'bulk-email-verification']);
const opTypes = (opSpecs) => (Array.isArray(opSpecs) ? opSpecs : [opSpecs])
  .filter(isPlainObject).map((s) => s.opType).filter((t) => typeof t === 'string');

const CONSEQUENCE = {
  'outbound-config': 'Creating or enabling an outbound config signs SMS compliance in the caller\'s name and lets this agent start conversations on its own.',
  'outbound-trigger': 'Creating or enabling an outbound trigger makes this agent text contacts on its own whenever that CRM event happens.',
  'outbound-write': 'This write changes an agent\'s outbound setup, which decides whether the agent starts conversations with contacts on its own.',
  'bulk-message-send': 'This bulk action sends messages (or starts an AI agent conversation) to every contact it selects, at once.',
  'builder-build': 'Build with AI saves the agent mid-chat and can set its mode and outbound triggers, so one turn can arm it to text contacts.',
  'ai-drawing-keep': 'This stores the drawing of the AI in this voice or chat agent. When the agent is live, callers or visitors can get the new version: nobody has measured that.',
  'ai-drawing-build': 'The AI draws this voice or chat agent anew, and HighLevel can store the drawing at once. When the version is live, callers or visitors can get it: nobody has measured that.',
  'builder-test': 'The test panel runs this agent against a REAL contact (the location\'s business-email contact), and whether an outbound test sends a message is unmeasured.',
  'employee-mode-on': 'Setting an agent\'s mode to anything but off lets it reply on its own, and if it has an enabled outbound config or trigger it starts texting contacts.',
  // w6c-9 (bl-789): a test run of a workflow runs every step for real against the chosen contact; there is no dry run.
  'test-run': 'This test run runs every step for real against the chosen contact; there is no dry run, so every send and write in the workflow happens.',
  'webhook-test': 'This webhook test SENDS the request for real. There is no dry run. The drawer needs a successful test before it will save a webhook that keeps its answer.',
  'email-campaign-start': 'This sends an email campaign, or plans it: HighLevel mails every contact that the campaign selects.',
  'email-campaign-again': 'This sends an email campaign again: HighLevel mails the contacts of the first one that did not open it.',
  'email-goes-on': 'This lets emails go on, or starts them on a day: HighLevel mails every contact that the campaign or the sequence selects.',
  'payment-link-send': 'This sends the payment link by email or text to every contact that is named here, at once.',
  'event-guest-mail': 'HighLevel writes to the guest of the event: a new guest gets a confirmation, and this request can send it again.',
  'report-mail': 'This mails a report to the people on its list, now or on each planned day.',
  'gift-card-issue': 'This issues gift cards with a value to every contact that is named here, and HighLevel can write to them.',
  'email-numbers-mail': 'This makes a file with the numbers of your emails, and HighLevel writes to every address in emails with the way to that file.',
  'partners-from-contacts': 'This makes a partner out of every contact that is named here, and HighLevel can write to them.',
  'user-rights': 'This changes the role or the rights of a user who exists. On one account a write with "permissions" and without "scopes" took 72 rights away at once, and HighLevel answered 200. The way back failed: HighLevel refused the scopes as they had been read (422). We know no way to put them back from here, and nobody has tried it in the app. Read the user first, show the owner role, permissions and scopes as they are, and prefer the app (My Staff in the settings).',
  'reservation-notice': 'This can tell the guest by email and by text, and the staff in the app. Read the notices first: GET /restaurants/reservations/notifications.',
};

/** The words of a user that say what this user may do, and which accounts the user may open, each as the name that HighLevel uses. Any spelling counts (roles.role, permissions[x], scopes_assigned_to_only). */
const RIGHTS = [[/^roles$/, 'roles'], [/^(?:user)?role$/, 'role'], [/^(?:user)?type$/, 'type'], [/^permissions?$/, 'permissions'], [/^scopes?$/, 'scopes'], [/^scopesassignedtoonly$/, 'scopesAssignedToOnly']];
/** A key for a list of accounts, in small letters without signs. */
export const isAccountList = (part) => /(?:location|subaccount)s?ids$|^(?:roles?)?locations$/.test(part);
const partsOfKey = (key) => String(key).split(/[/.[\]]+/).map((part) => part.toLowerCase().replace(/[^a-z]/g, ''));
/** Every name that a body or a query uses for a field, at any depth, each as its parts in small letters: {roles: {role}}, "roles.role", and a list of changes [{op, path: "/roles/role"}].
 *  A body that is no object (a form as a text) is read as a query. */
const POINTS = /^(?:path|from|key|field|fieldname|property|attribute|pointer)$/i;
function* fieldNames(wire, query = '') {
  const deep = function* (v) { if (Array.isArray(v)) for (const x of v) yield* deep(x); else if (isPlainObject(v)) for (const [key, x] of Object.entries(v)) { yield partsOfKey(key); if (POINTS.test(key) && typeof x === 'string') yield partsOfKey(x); yield* deep(x); } };
  yield* deep(wire); for (const text of [query, ...(typeof wire === 'string' ? [wire] : [])]) for (const [key] of new URLSearchParams(text)) yield partsOfKey(key);
}
/** The users who exist already and whom this write is about: the one in the path, or those that the body or the query of /users names. [] for a new user; null when it is no write to a user.
 *  A PUT or a PATCH of /users that names nobody changes somebody all the same: [undefined]. */
function usersOfWrite(method, path, wireBody) {
  const m = normMethod(method), p = cleanPath(path), low = p.toLowerCase(); if (['GET', 'HEAD', 'DELETE'].includes(m) || !/^\/users(?:\/|$)/.test(low) || /^\/users\/search(?:\/|$)/.test(low)) return null;
  const inPath = p.split('/')[2]; if (inPath) return [inPath];
  const wire = onWire(wireBody), ids = [], take = (key, v) => { if (/^(?:id|ids|userids?)$/.test(String(key).toLowerCase().replace(/[^a-z]/g, ''))) for (const x of [v].flat(3)) if (['string', 'number'].includes(typeof x) && String(x).trim()) ids.push(String(x)); };
  for (const o of [wire, isPlainObject(wire) ? wire.user : undefined, isPlainObject(wire) ? wire.data : undefined].flat().filter(isPlainObject)) for (const [key, v] of Object.entries(o)) take(key, v); for (const [key, v] of new URLSearchParams(queryOf(path))) take(key, v);
  return ids.length ? [...new Set(ids)] : m === 'POST' ? [] : [undefined];
}

/** What a write to an existing user holds: the one helper of both gates, the second yes (sendClassFor) and the look at the stored user of a bound server (userFault, foreign-accounts.mjs).
 *  {users, rights: the names of RIGHTS in the body, the query or behind the id, accounts: it holds a list of accounts}. Null: no write to a user who exists. */
export function writeToUser(method, path, wireBody) {
  const users = usersOfWrite(method, path, wireBody); if (!users?.length) return null;
  const words = [...fieldNames(onWire(wireBody), queryOf(path)), ...cleanPath(path).split('/').slice(3).map(partsOfKey)].flat();
  return { users, rights: RIGHTS.filter(([is]) => words.some((word) => is.test(word))).map(([, name]) => name), accounts: words.some(isAccountList) };
}

/** One reservation by its id: not one of the fixed words that stand in the same place of the path. */
const RESERVATION = /^\/restaurants\/reservations\/(?!(?:search|blocks|notifications|settings|roster|free-slots|visits|walk-ins)$)[^/]+$/;

/** Requests that write to people as soon as they are taken (bl-1695). One method, one exact path. */
const WRITES_TO_PEOPLE = [
  ['POST', /^\/emails\/schedule\/start$/, 'email-campaign-start'],
  ['POST', /^\/emails\/schedule\/resend$/, 'email-campaign-again'],
  ['PUT', /^\/emails\/schedule\/action\/resume\/[^/]+\/[^/]+$/, 'email-goes-on'],
  ['POST', /^\/emails\/sequences\/(schedule|resume)\/[^/]+\/[^/]+$/, 'email-goes-on'],
  ['POST', /^\/payment-links\/send\/[^/]+$/, 'payment-link-send'],
  ['POST', /^\/events-management\/attendees(\/[^/]+\/resend-confirmation)?$/, 'event-guest-mail'],
  ['PUT', /^\/reporting\/reports\/[^/]+\/schedule$/, 'report-mail'],
  ['POST', /^\/reporting\/reports\/[^/]+\/schedule\/test$/, 'report-mail'],
  ['POST', /^\/products\/gift-cards\/bulk$/, 'gift-card-issue'],
  ['POST', /^\/emails\/stats\/export$/, 'email-numbers-mail'],
  ['POST', /^\/affiliate-manager\/[^/]+\/affiliate\/crm-import$/, 'partners-from-contacts'],
  // A reservation at a restaurant. Most of its notices are on from the start (seen live, 30 December 2026). Which step sends which notice was
  // not measured for a walk-in, for `unseat`, for the end of a visit and for the money of one (deposit, bill, refund): unknown counts as yes. /search reads, /blocks is a closed time and names nobody.
  ['POST', /^\/restaurants\/reservations(\/walk-ins)?$/, 'reservation-notice'],
  ['PATCH', RESERVATION, 'reservation-notice'],
  ['PUT', RESERVATION, 'reservation-notice'],
  ['DELETE', RESERVATION, 'reservation-notice'],
  ['PUT', /^\/restaurants\/reservations\/[^/]+\/visit\/status$/, 'reservation-notice'],
  ['POST', /^\/restaurants\/reservations\/[^/]+\/(cancel|confirm|unconfirm|confirmation-request|no-show|reopen|seat|unseat|complete|visit\/close|deposit|deposit\/skip|bill\/payments|refund)$/, 'reservation-notice'],
];

/**
 * The send class of this call, or null.
 * @returns {null | {rule: string, class: 'send'|'irreversible', consequence: string}}
 */
export function sendClassFor(method, path, wireBody) {
  const m = normMethod(method);
  if (m === 'GET') return null;
  const p = normalisePath(path);
  const wire = onWire(wireBody);
  const send = (rule) => ({ rule, class: 'send', consequence: CONSEQUENCE[rule] });

  // (a) Outbound configs and triggers. Disabling (PATCH/PUT with literal enabled:false) is how an
  // operator stops the agent, so it stays a plain confirm. Every config POST stamps the compliance
  // acceptance in the caller's name — whether a DISABLED create stamps it was never measured.
  if (p.startsWith('/agent-deployment/outbound-')) {
    if ((m === 'PATCH' || m === 'PUT') && isPlainObject(wire) && wire.enabled === false) return null;
    if (p.startsWith('/agent-deployment/outbound-configs')) return send('outbound-config');
    if (p.startsWith('/agent-deployment/outbound-triggers')) return send('outbound-trigger');
    return send('outbound-write');
  }

  // (b) A bulk action unless EVERY type (top-level and in opSpecs) is a known non-messaging one — an AI Campaign is
  // bulkActionType "bulk-conversation-ai" with opSpecs.opType the same (live-ai-campaign-L8.json).
  if (p === '/bulk-actions/request') {
    if (!isPlainObject(wire)) return send('bulk-message-send');
    const types = [wire.bulkActionType, ...opTypes(wire.opSpecs)].filter((t) => typeof t === 'string');
    if (!types.length || types.some((t) => !NON_MESSAGING_BULK.has(t.toLowerCase()))) return send('bulk-message-send');
    return null;
  }

  // (c) Build with AI: until it is measured NOT to arm an agent.
  if (p === '/ai-employees/employees/builder/build') return send('builder-build');

  // (c1) "Build with AI" of a voice agent in the flow editor (/agent-studio/vera). A message can store its drawing at once: the app sends any versionId with it and reads the state "applied" back
  // (public code of agent-studio, 30 December 2026: the chat panel VeraChatPanel). Only the browser keeps a live version read-only (its message "productionReadOnly", at the save); whether the server does was not measured, and
  // neither was a "keep" at a live agent. So a message, "keep" and "apply" ask; the exact word "discard" does not, and the two reads of the talks (history, session) do not. Any other request below it asks too.
  // A chat agent is drawn by another helper (/agent-studio/agents/anton): the same rules, and its "apply" stores the drawing.
  if (/^\/agent-studio\/(vera|agents\/anton)\//.test(p) && !/^\/agent-studio\/(vera|agents\/anton)\/(history|session|discard)$/.test(p) && !(p === '/agent-studio/vera/review' && isPlainObject(wire) && wire.action === 'discard' && queryOf(path) === '' /* an `action` in the address could be the one that counts */)) return send(/^\/agent-studio\/(vera|agents\/anton)\/chat$/.test(p) ? 'ai-drawing-build' : 'ai-drawing-keep');

  // (c2) The test panel (final review M7): it runs on a real contact, and its success path — does an outbound test
  // send, is it logged — was never measured (corpus ai-agents/20-api/conversation-ai-builder.md). Unknown = send.
  if (/^\/ai-employees\/employees\/[^/]+\/builder\/test$/.test(p)) return send('builder-test');

  // (c3) w6c-9: a workflow test run (POST /workflow/{loc}/test-workflow/{wf}) runs every step for real. Not run live in this build.
  // Fail closed: every non-GET under test-workflow (the start, test-action, and the run routes) is a send. A GET is a read.
  if (m !== 'GET' && /^\/workflow\/[^/]+\/test-workflow(\/|$)/.test(p)) return send('test-run');

  // (c4) The drawer Test of one action (POST /workflow/{loc}/run-single-action) executes that action for real.
  if (m !== 'GET' && /^\/workflow\/[^/]+\/run-single-action$/.test(p)) return send('webhook-test');

  // (c5) What writes to people at once. The endpoint list names these requests since 1.58, so they ask like every other send.
  const people = WRITES_TO_PEOPLE.find(([method, route]) => method === m && route.test(p));
  if (people) return send(people[2]);

  // (c6) The role and the rights of a user who exists. A delete takes the user away and is a matter of its own (confirm).
  if (writeToUser(method, path, wireBody)?.rights.length) return { ...send('user-rights'), class: 'irreversible' };

  // (d) The call that armed an agent live (REV-C1): an employee write that sets mode to anything but
  // literal "off". Pure, so it cannot know whether outbound is armed — unknown counts as armed.
  const emp = /^\/ai-employees\/employees\/([^/]+)$/.exec(p);
  if (emp && emp[1] !== 'builder' && isPlainObject(wire) && Object.hasOwn(wire, 'mode') && wire.mode !== 'off') {
    return send('employee-mode-on');
  }

  // (e) Labs: turning ON (anything but literal false) a key not on the reversible list.
  if (/^\/labs\/feature-flags\/location\/[^/]+$/.test(p) && isPlainObject(wire)) {
    // BOTH the featureFlags object and every other top-level key (final review M8): whether GHL honours a key beside
    // featureFlags is unmeasured, so one there is judged too (fail closed: an unknown key counts as one-way).
    // locationId/companyId are request envelope keys only when they hold a plain id; anything else is judged as flags.
    const { featureFlags, ...rest } = wire;
    for (const k of ['locationId', 'companyId']) if (typeof rest[k] === 'string' || typeof rest[k] === 'number') delete rest[k];
    const leaves = isPlainObject(featureFlags)
      ? [...flattenFlags(featureFlags), ...flattenFlags(rest)]
      : flattenFlags(wire);
    const oneWay = leaves
      .filter(([key, value]) => value !== false && !REVERSIBLE_LABS.has(key.toLowerCase()))
      .map(([key]) => key);
    if (oneWay.length) {
      return {
        rule: 'labs-irreversible-on',
        class: 'irreversible',
        consequence: `Turning on ${oneWay.join(', ')} cannot be undone: a one-way (or unknown) Labs feature stays on for this location once set.`,
      };
    }
  }
  return null;
}

// Keys sorted at every depth; arrays keep their order.
const canonical = (v) => {
  if (Array.isArray(v)) return v.map(canonical);
  if (isPlainObject(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
};

/** What stands behind the ? of the path, as it is sent. A token for one account in the query is no token for another one. */
const queryOf = (path) => { const s = String(path ?? '').trim(), i = s.indexOf('?'); return i < 0 ? '' : s.slice(i + 1).split('#')[0]; };

/** sha256 over [METHOD, normalised path, canonical wire body, rule, and the query when there is one]; the first 16 hex characters. */
export function ackTokenFor(method, path, wireBody, rule) {
  const wire = onWire(wireBody);
  const material = JSON.stringify([normMethod(method), normalisePath(path), wire === undefined ? null : canonical(wire), String(rule), ...(queryOf(path) ? [queryOf(path)] : [])]);
  return createHash('sha256').update(material).digest('hex').slice(0, 16);
}

/** `{rule, class, consequence, ackToken}` — the one shape every preview and refusal carries. */
export function sendClassWithToken(sendClass, { method, path, wireBody }) {
  if (!sendClass) return null;
  return { rule: sendClass.rule, class: sendClass.class, consequence: sendClass.consequence,
    ackToken: ackTokenFor(method, path, wireBody, sendClass.rule) };
}

/**
 * null when there is nothing to acknowledge or `args.acknowledge` is this request's token; otherwise the
 * SEND_CLASS_ACK_REQUIRED failure (the plugin's {ok, code, detail, remediation} contract, plus data).
 * The token value goes in data only: detail and remediation pass through the credential scrubber.
 */
export function requireSendAck(args, sendClass, { method, path, wireBody }) {
  if (!sendClass) return null;
  const withToken = sendClassWithToken(sendClass, { method, path, wireBody });
  if (args?.acknowledge === withToken.ackToken) return null;
  const given = typeof args?.acknowledge === 'string' && args.acknowledge.length > 0;
  return {
    ...fail(
      CODES.SEND_CLASS_ACK_REQUIRED,
      `${given ? 'The acknowledge value does not match this exact request (method, path, query and body), so' : `This is ${sendClass.class === 'irreversible' ? 'an' : 'a'}`} `
        + `${sendClass.class}-class write (${sendClass.rule}) and nothing was sent. ${sendClass.consequence}`,
      'Tell the human what data.sendClass.consequence says and get their yes. Then repeat this exact request with '
        + 'confirm:true and acknowledge set to data.sendClass.ackToken. A changed body needs a fresh preview.',
    ),
    data: { sendClass: withToken },
  };
}
