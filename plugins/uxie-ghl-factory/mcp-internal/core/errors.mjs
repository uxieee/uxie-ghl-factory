// The stable contract every tool returns. Codes are machine-branchable —
// agents key on `code`, humans read `detail`, and `remediation` names the
// next action. Never put a token in any field.
import { CODE_KEYS, MARK_KEYS, SIGNED_STORAGE_URL, codeHasSecret, findCodeSecret } from './code-secrets.mjs';
import { hideTokens } from './sent-tokens.mjs';

export const CODES = Object.freeze({
  TOKEN_MISSING: 'TOKEN_MISSING',
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  TOKEN_ID_MISSING: 'TOKEN_ID_MISSING',
  TOKEN_ID_EXPIRED: 'TOKEN_ID_EXPIRED',
  // 0.43.0 hard-renamed GHL_TOK_FILE -> GHL_INTERNAL_TOK_FILE. A registration that still sets
  // only the OLD name would otherwise see the NEW one as simply unset and silently fall back to
  // DEFAULT_TOKEN_FILE — authenticating as whatever login owns that shared file. Refused instead
  // of guessed; see core/auth.mjs.
  LEGACY_TOKEN_FILE_ENV: 'LEGACY_TOKEN_FILE_ENV',
  SSE_EXPECTED: 'SSE_EXPECTED',
  SSE_INCOMPLETE: 'SSE_INCOMPLETE',
  CONFIRM_REQUIRED: 'CONFIRM_REQUIRED',
  PREVIEW_STALE: 'PREVIEW_STALE',
  UNRESOLVED_DEPS: 'UNRESOLVED_DEPS',
  VERSION_CONFLICT: 'VERSION_CONFLICT',
  // Authenticated fine, but the server refused the operation — a business rule, not a
  // credential problem. Kept distinct from TOKEN_EXPIRED so an agent does not burn a
  // re-authentication cycle on something re-authenticating cannot fix.
  ACCESS_DENIED: 'ACCESS_DENIED',
  VALIDATION_FAILED: 'VALIDATION_FAILED',
  // bl-917 (2026-11-09): a list loop authored over a contact field (e.g. {{contact.tags}}). Contact fields are not lists, so GHL runs
  // the loop 0 times. Raised by the workflow engine (skills/create-ghl-workflow/engine/loop-authoring.mjs) as the IRError code of the
  // same name; the message names a list source to use instead. Stored loops replayed by the round trip are not refused.
  LOOP_ITEMS_CONTACT_FIELD: 'LOOP_ITEMS_CONTACT_FIELD',
  // raw_request POST/PUT/PATCH with nothing to send ({}, [], or no body). Refused before the confirm
  // gate: an empty start-workflow body enrolled a phantom (measured), and an empty write elicits
  // nothing safe. allowEmptyBody:true is the way through for a route that really takes no body.
  EMPTY_WRITE_BODY: 'EMPTY_WRITE_BODY',
  // A send-class write (core/send-class.mjs: it can make GHL text people on its own, sign SMS compliance
  // in the caller's name, or flip a one-way Lab) sent with confirm:true but without acknowledge set to
  // the ackToken its preview handed out for THIS exact request. Nothing was sent.
  SEND_CLASS_ACK_REQUIRED: 'SEND_CLASS_ACK_REQUIRED',
  // The registration declares no permitted locations, and this call would write. Reads are
  // unaffected: refusing everything would break every registration on upgrade, and refusing
  // nothing would ship the guard to nobody.
  LOCATION_UNBOUND: 'LOCATION_UNBOUND',
  // The registration is bound, and this call targets an account outside its set.
  LOCATION_FORBIDDEN: 'LOCATION_FORBIDDEN',
  // The path resolves to something other than what was written (dot segments, or a different
  // origin). Refused rather than reasoned about.
  LOCATION_PATH_REWRITE: 'LOCATION_PATH_REWRITE',
  // An agency-wide write that no per-location binding can sanction.
  LOCATION_DENYLISTED: 'LOCATION_DENYLISTED',
  // 0.43.0 hard-renamed GHL_LOCATIONS -> GHL_INTERNAL_LOCATIONS, mirroring LEGACY_TOKEN_FILE_ENV
  // above. "Unbound fails safe" is only true of writes: checkLocationBinding returns null
  // (allowed) for an unbound registration's READS. A registration that migrates the token file
  // but leaves GHL_LOCATIONS stale would keep refusing writes while silently WIDENING reads from
  // its bound set to every location the credential reaches — refused instead; see
  // core/location-binding.mjs.
  LEGACY_LOCATIONS_ENV: 'LEGACY_LOCATIONS_ENV',
  // The write was ACCEPTED and the state did not move. Distinct from VALIDATION_FAILED, which
  // means the server refused: here the server said yes and the read-back disagrees. Anything
  // reporting this has already re-read the object, so the caller is being told a fact rather
  // than a suspicion.
  VERIFY_FAILED: 'VERIFY_FAILED',
  // The write may or may not be saved: the read-back failed, or shows a third value. Not VERIFY_FAILED, because
  // sending the write again could apply it twice. The answer names the read to do first (core/read-back.mjs).
  VERIFY_UNCLEAR: 'VERIFY_UNCLEAR',
  RATE_LIMITED: 'RATE_LIMITED',
  // The write is saved, and it also changed what is public: a workflow is on or off, or a new page can be opened, and nobody asked for it.
  PUBLIC_STATE_CHANGED: 'PUBLIC_STATE_CHANGED',
  // A warning of find_workflows_using: not every workflow's own trigger list was read, so "no workflow uses it" is not proven.
  TRIGGER_LISTS_NOT_ALL_READ: 'TRIGGER_LISTS_NOT_ALL_READ',
  ENGINE_ABORT: 'ENGINE_ABORT',

  // Audit-rail policy codes. They are separate from the codes above because an
  // audit caller must be able to tell "the account refused me" (RATE_LIMITED,
  // TOKEN_EXPIRED) apart from "my own request was never allowed to leave" — the
  // latter is a policy bug to fix, never a reason to retry or to report a
  // successful-but-empty read.
  UNKNOWN_CAPABILITY: 'UNKNOWN_CAPABILITY',
  UNKNOWN_CAPABILITY_HOST: 'UNKNOWN_CAPABILITY_HOST',
  AMBIGUOUS_CAPABILITY: 'AMBIGUOUS_CAPABILITY',
  CAPABILITY_TRACE_MISMATCH: 'CAPABILITY_TRACE_MISMATCH',
  UNAPPROVED_METHOD: 'UNAPPROVED_METHOD',
  ABSOLUTE_PATH_REJECTED: 'ABSOLUTE_PATH_REJECTED',
  MISSING_PATH_BINDING: 'MISSING_PATH_BINDING',
  INVALID_PATH_BINDING: 'INVALID_PATH_BINDING',
  UNKNOWN_QUERY_KEY: 'UNKNOWN_QUERY_KEY',
  MISSING_QUERY_KEY: 'MISSING_QUERY_KEY',
  DUPLICATE_QUERY_KEY: 'DUPLICATE_QUERY_KEY',
  FIXED_QUERY_VALUE_MISMATCH: 'FIXED_QUERY_VALUE_MISMATCH',
  DISALLOWED_QUERY_VALUE: 'DISALLOWED_QUERY_VALUE',
  QUERY_BOUND_VIOLATION: 'QUERY_BOUND_VIOLATION',
  BINDING_MISMATCH: 'BINDING_MISMATCH',
  LOCATION_BINDING_MISMATCH: 'LOCATION_BINDING_MISMATCH',
  LOCATION_RATE_LIMITED: 'LOCATION_RATE_LIMITED',
  CIRCUIT_OPEN: 'CIRCUIT_OPEN',
  // The audit circuit is SCOPED ('process' plus one scope per credential rail), so a
  // mistyped scope must be loud: silently accepting it would register a latch nothing
  // ever checks, and the run would sail on through a dead credential.
  INVALID_CIRCUIT_SCOPE: 'INVALID_CIRCUIT_SCOPE',

  // The audit process's SECOND lock. The first is the registry filter, which decides which
  // tools exist; this one decides which HTTP methods can leave, and it sits below every tool
  // rather than beside them. Two independent locks matter because the audit bundle still
  // CONTAINS the write handlers as unreachable code (one TOOLS array literal, nothing for
  // esbuild to tree-shake), so registry filtering alone is a single point of failure.
  AUDIT_WRITE_BLOCKED: 'AUDIT_WRITE_BLOCKED',

  // The audit composite's OWN input fault. It is separate from VALIDATION_FAILED because
  // an audit caller must be able to tell "my window was never legal" apart from any
  // upstream refusal: the log descriptors carry no numeric bounds on fromDate/toDate, so
  // an inverted or malformed window would otherwise reach the wire, return SOMETHING, and
  // have that something recorded as evidence for a window nobody actually asked for.
  INVALID_RUNTIME_WINDOW: 'INVALID_RUNTIME_WINDOW',

  // The account-surface composites' OWN input fault, separate from INVALID_RUNTIME_WINDOW
  // for the same reason that one is separate from VALIDATION_FAILED: a caller must be able
  // to tell "the roster/bundle request I made was never legal" apart from any upstream
  // refusal. A page budget or a location that never bound is a caller-side fix, never a
  // reason to retry and never an empty surface.
  INVALID_AUDIT_CONFIGURATION_INPUT: 'INVALID_AUDIT_CONFIGURATION_INPUT',

  // Construction-time audit-rail faults. They are separate from the request-time
  // codes above because they mean the PROCESS is wired wrong: no request could
  // ever have been legal, so there is nothing to checkpoint and resume.
  AUDIT_RAIL_MISMATCH: 'AUDIT_RAIL_MISMATCH',
  MISSING_AUTH_RAIL: 'MISSING_AUTH_RAIL',
  INVALID_AUDIT_LOCATION: 'INVALID_AUDIT_LOCATION',

  // Response-side fail-closed classes. Each one exists so an unusable response is
  // recorded as its own kind of failure rather than collapsing into "empty read":
  // a challenge page, an identity conflict, a rejected credential, and a transport
  // fault demand four different operator responses.
  INVALID_RESPONSE_BODY: 'INVALID_RESPONSE_BODY',
  IDENTITY_CONFLICT: 'IDENTITY_CONFLICT',
  WINNER_ALREADY_DECLARED: 'WINNER_ALREADY_DECLARED', // w6c-6: an A/B Test's winner is already declared (GHL 409 on declare-winner)
  RETENTION: 'RETENTION', // w6c-9: a log window older or longer than GHL keeps (60 days)
  WINDOW_INVERTED: 'WINDOW_INVERTED', // w6c-9: a window whose end is before its start
  TEST_RUN_SENDS: 'TEST_RUN_SENDS', // w6c-9: a workflow test run sends for real (send-class); refused without an acknowledgement
  AUTH_REJECTED: 'AUTH_REJECTED',
  TRANSPORT_FAILED: 'TRANSPORT_FAILED',

  // Identity-inspection INCOMPLETENESS classes. A conflict (above) says "this response
  // provably belongs to someone else"; these three say "I could not prove it belongs to
  // me", which is a different operator action but the SAME verdict: not a read.
  //
  // They exist as separate codes because the audit rail's whole value is the distinction
  // between "checked and clean" and "not checked". Collapsing them into one code, or into
  // a silent pass, is how a bounded walker turns an unverified page into evidence.
  IDENTITY_INSPECTION_CAPPED: 'IDENTITY_INSPECTION_CAPPED',   // record budget exhausted
  IDENTITY_DEPTH_CAPPED: 'IDENTITY_DEPTH_CAPPED',             // walk refused to descend further
  IDENTITY_UNREADABLE: 'IDENTITY_UNREADABLE',                 // identity field carried a shape we cannot compare
  // A response object that THROWS while being inspected (a getter, a hostile proxy).
  // Without this the throw escaped callCapability uncoded, so a caller branching on
  // `.code` saw a generic Error and could not tell it apart from a bug in its own handler.
  IDENTITY_INSPECTION_FAILED: 'IDENTITY_INSPECTION_FAILED',

  // `POST /workflows/es/search` has NO STABLE ORDERING under `offset` (measured 2026-09-21,
  // live account): walking a 326-row `wait` search at limit:100 across offset 0/100/200/300
  // returned 326 rows but only 300 UNIQUE by (workflowId, stepId) — pages reshuffled under
  // paging and 26 real documents were never returned at all. The SAME query in one call
  // (limit:400, offset:0) returned 326/326 unique — complete. find_workflows_using dedupes
  // its rows and reconciles the unique count against GHL's own `count`; this code marks an
  // ok:true result whose unique count came up short (or whose `count` could not be read),
  // so a short answer can never be mistaken for a complete one.
  ES_SEARCH_RECONCILIATION_SHORT: 'ES_SEARCH_RECONCILIATION_SHORT',
});

// A login token (JWT) is base64 of {"alg":…}: it begins with eyJ and holds capital letters. Without the look for a capital letter each long name in small letters counted as one:
// the tag `eyelash-extensions-new-lead` was refused, and a read showed <redacted> in its place (bl-1712).
const TOKENISH = /\bey(?=[a-z0-9._-]{0,200}[A-Z])[A-Za-z0-9._-]{20,}/g;
const TOKENISH_SCAN = /\bey(?=[a-z0-9._-]{0,200}[A-Z])[A-Za-z0-9._-]{20,}/;
// bl-336: a BARE `session` is also an ordinary English word ("per session: a session that touched the page" came back as
// "per session: <redacted> session…"). It counts as a label only when the value that follows is credential-shaped (16+ characters, no
// spaces); session id / token / key / secret / cookie / credential(s) stay labels whatever follows.
const SECRET_LABEL = '(?:token(?:[-_ ]?id)?|(?:access|refresh|auth|id|oauth|csrf|xsrf)[-_ ]?token|authorization|proxy[-_ ]?authorization|jwt|api[-_ ]?(?:key|secret)|client[-_ ]?secret|secret[-_ ]?access[-_ ]?key|access[-_ ]?key|private[-_ ]?key|signing[-_ ]?key|password|credentials?|cookies?|set[-_ ]?cookie|session[-_ ]?(?:id|token|key|secret|cookie|credentials?)|session(?=\\s*[:=/]\\s*(?:Bearer\\s+)?[^\\s,;&#/]{16,}))';
// An HTML `data-*` ATTRIBUTE NAME is not a credential label. GHL's step HTML carries
// `data-cv-token="true">{{message.body}}` (a custom-value marker the builder writes), and the
// labelled rule read `token="true"` as a secret: export_workflow returned `<redacted>` in place
// of the visitor's message, silently, and a clone built from that export lost it (R-98: two
// handover tasks). The exemption is narrow — a label that is the tail of a `data-…` attribute
// name — and only for the LABELLED rule: the JWT and `Bearer …` rules still scan every string.
const NOT_DATA_ATTR = '(?<!\\bdata-[\\w-]*)';
const LABELED_SECRET = new RegExp(`${NOT_DATA_ATTR}\\b(${SECRET_LABEL})\\s*([:=/])\\s*(?:Bearer\\s+)?([^\\s,;&#/]+)`, 'gi');
const LABELED_SECRET_SCAN = new RegExp(`${NOT_DATA_ATTR}\\b${SECRET_LABEL}\\s*[:=/]\\s*(?:Bearer\\s+)?[^\\s,;&#/]+`, 'i');
const BEARER_SECRET = /\bBearer\s+[A-Za-z0-9._-]{8,}/gi;
const BEARER_SECRET_SCAN = /\bBearer\s+[A-Za-z0-9._-]{8,}/i;
const SECRET_KEYS = new Set([
  'token', 'tokenid', 'accesstoken', 'refreshtoken', 'authtoken', 'idtoken', 'oauthtoken',
  'csrftoken', 'xsrftoken', 'authorization', 'proxyauthorization', 'jwt', 'bearer',
  'apikey', 'apisecret', 'clientsecret', 'secretaccesskey', 'accesskey', 'privatekey',
  'signingkey', 'password', 'credential', 'credentials', 'cookie', 'cookies', 'setcookie',
  'session', 'sessionid', 'sessiontoken', 'sessionkey', 'sessionsecret', 'sessioncookie',
  'sessioncredential', 'sessioncredentials',
]);
export const isSecretKey = (key) => SECRET_KEYS.has(String(key).replace(/[-_\s]/g, '').toLowerCase());
/** The name of a talk with HighLevel's own assistant for workflows: v3-<the id of the workflow>-<the id of the account>. Both ids stand in every address, so it opens nothing.
 *  Its route (POST /workflow/{loc}/v3/ai/…) wants it under the key sessionId (bl-1716). Only this exact form; any other session stays refused. */
const TALK = /^v3-([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})-[A-Za-z0-9]{20}$/;
const nameOfTalk = (key, value) => /^session_?id$/i.test(String(key)) && typeof value === 'string' && TALK.test(value);
/** The requests of HighLevel that want the name of a sitting in their body: the builder of the AI Studio, the AI of the email editor (bl-1726), and the answer to a drawing that "Build with AI" made of a voice agent (keep or discard) or of a chat agent (apply), and the thumb under an answer of the AI beside a blog post (without the name: 422 "sessionId should not be empty", live 28 December 2026). Whoever calls makes that name up, or an answer gave it; it opens nothing.
 *  Only POST, only these paths, only at the top of the body, and only the form that the chat knows: a plain uuid; for the email editor also an id of HighLevel, exactly 20 letters and digits (live 30 December 2026: it names its talks so, and never by a uuid). */
const STUDIO_CHAT = /^\/vibe-ai\/projects\/[\w-]+\/chat(?:\?|$)/, EMAIL_CHAT = /^\/email-ai\/chat(?:\?|$)/, BUILD_REVIEW = /^\/(?:agent-studio\/(?:vera\/review|agents\/anton\/apply)|blogs-backend\/blog-ai\/feedback)(?:\?|$)/, PLAIN_UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, GHL_ID = /^(?!(?:AKIA|ASIA))[A-Za-z0-9]{20}$/;      // a key of Amazon has 20 signs too, and begins with one of these two words
const isSitting = (value, email) => typeof value === 'string' && ((value.length === 36 && PLAIN_UUID.test(value)) || (email && value.length === 20 && GHL_ID.test(value)));
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isChatRequest = (args) => isObject(args) && typeof args.method === 'string' && /^\s*post\s*$/i.test(args.method) && typeof args.path === 'string' && [STUDIO_CHAT, EMAIL_CHAT, BUILD_REVIEW].some((x) => x.test(args.path)) && isObject(args.body);
/** The answer to a drawing, and the thumb, name their build once, under the name of the app: `sessionId` and no second spelling beside it. */
const namesOneBuild = (body) => Object.keys(body).filter((key) => /^session_?id$/i.test(key)).join() === 'sessionId';
const withoutSitting = (body, email) => Object.fromEntries(Object.entries(body).filter(([key, value]) => !(/^session_?id$/i.test(key) && isSitting(value, email))));
/** The delete of a talk with the email editor's AI names the talk in its address (the app: DELETE /email-ai/chat?locationId=…&sessionId=…). For the look at secrets that one word goes out of the address: only DELETE, only this path,
 *  only `sessionId` written so and standing there once, and only in the form of such a name. The names are read as the server reads them: `sess%69onId`, `session_id` and `sessionId[]` count as the same word. */
const isTalkDelete = (args) => isObject(args) && typeof args.method === 'string' && /^\s*delete\s*$/i.test(args.method) && typeof args.path === 'string' && /^\/email-ai\/chat\?/.test(args.path);
/** → the address without it, or null: a talk is named in another way, and then it counts as a secret. */
function withoutTalk(path) {
  const at = path.indexOf('?'), parts = path.slice(at + 1).split('&'), nameOf = (p) => { const n = p.split('=')[0].replace(/\+/g, ' '); try { return decodeURIComponent(n); } catch { return n; } }, says = parts.filter((p) => /^session[-_ ]?id\s*(\[.*)?$/i.test(nameOf(p).trim()));
  if (!says.length) return path; return says.length === 1 && says[0].startsWith('sessionId=') && isSitting(says[0].slice('sessionId='.length), true) ? `${path.slice(0, at + 1)}${parts.filter((p) => p !== says[0]).join('&')}` : null;
}
/** An answer of the email editor's AI names its talk, and the next request needs that name. So a reply shows it: only for these two addresses, only `sessionId` at the top of the answer or of its `data`, and only in the form of such a name.
 *  `shown`: the answer with its secrets hidden; `json`: as it came. */
export function showEmailTalk(shown, json, path) {
  if (typeof path !== 'string' || !/^\/email-ai\/chat(?:\/session)?(?:\?|$)/.test(path) || !isObject(shown) || !isObject(json)) return shown;
  return { ...shown, ...(isSitting(json.sessionId, true) ? { sessionId: json.sessionId } : {}), ...(isObject(shown.data) && isObject(json.data) && isSitting(json.data.sessionId, true) ? { data: { ...shown.data, sessionId: json.data.sessionId } } : {}) };
}
/** The workflow that such a talk is about, or undefined. */
export const workflowOfTalk = (value) => (typeof value === 'string' ? TALK.exec(value)?.[1] : undefined);
/** The sub-account that the name of a talk holds, or undefined. */
export const accountOfTalk = (value) => (workflowOfTalk(value) ? value.slice(-20) : undefined);
const isNoAuthObject = (key, value) => String(key).toLowerCase() === 'authorization'
  && value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every((k) => k === 'type' || k === 'data')
  && value.type === 'NONE' && (value.data === null || value.data === undefined);

// A GHL workflow document legitimately carries SIGNED STORAGE URLS: `fileUrl` at the top
// level and `attributes.previewUrl` on email steps. Both end in `?…&token=<uuid>`, which
// LABELED_SECRET reads as a credential — so the guard refused to let raw_request PUT back
// any document it had just GET'd, and scrubSecrets mangled the URLs on the way out. The
// escape hatch could not round-trip, and stripping the fields is a one-way door (once
// `fileUrl` is gone you cannot PUT it back either).
//
// These are storage POINTERS the API itself just handed us, not user secrets, so their
// query params are exempt from the LABELED scan. The exemption is deliberately narrow: it
// covers only the two Google storage hosts, only the labelled-value rule, and NEVER the
// JWT or `Bearer …` rules — a real credential smuggled inside a storage-shaped URL is
// still caught, because a firebase download token is a UUID and never `ey…`-shaped.
// The pattern itself is in code-secrets.mjs, which exempts the same addresses in page code.

// Split `text` into signed-storage-URL runs and everything else, mapping each with its own
// function and re-joining. One walker so the scan and the scrub cannot drift apart.
const partitionStorageUrls = (text, outside, inUrl) => {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(SIGNED_STORAGE_URL)) {
    out += outside(text.slice(last, m.index)) + inUrl(m[0]);
    last = m.index + m[0].length;
  }
  return out + outside(text.slice(last));
};

const hasSecretText = (text) => {
  let found = false;
  partitionStorageUrls(
    text,
    (s) => { if (TOKENISH_SCAN.test(s) || LABELED_SECRET_SCAN.test(s) || BEARER_SECRET_SCAN.test(s)) found = true; return ''; },
    (u) => { if (TOKENISH_SCAN.test(u) || BEARER_SECRET_SCAN.test(u)) found = true; return ''; },
  );
  return found;
};

// The exact string this module substitutes for a redacted value. It is worth a name because it
// travels: a scrubbed document can be handed back to a tool as INPUT, and at that point the
// placeholder is data, not a credential.
export const REDACTED = '<redacted>';

const scrub = (s) => {
  if (s == null) return s;
  const text = String(s);
  try {
    const structured = JSON.parse(text);
    if (structured && typeof structured === 'object') return JSON.stringify(scrubSecrets(structured));
  } catch {
    // Non-JSON error text is handled by the credential-pattern scrub below.
  }
  const tokenish = (t) => t.replace(TOKENISH, '<redacted>').replace(BEARER_SECRET, 'Bearer <redacted>');
  return partitionStorageUrls(
    text,
    (t) => tokenish(t).replace(LABELED_SECRET, (_match, label, separator) => `${label}${separator} <redacted>`),
    tokenish,
  );
};

export function containsSecrets(value, key = '', depth = 0) {
  // A value we ourselves redacted is not a secret — it is the ABSENCE of one, and refusing it
  // makes our own scrubbed output unusable as input to our own tools.
  //
  // Measured 2026-09-10: GHL stores a custom_webhook's `attributes.authorization` as
  // {type:"NONE", data:null} — a structured object carrying no credential at all. export_workflow
  // scrubbed it to this placeholder on the KEY NAME alone, and repair_workflow then refused the
  // document on that same key name. Every workflow containing a webhook step was therefore
  // unrepairable through the path the tool description calls sanctioned.
  //
  // Narrow on purpose: only an EXACT match, only as a value. A real credential under a
  // secret-named key is still refused, and a string that merely CONTAINS the placeholder still
  // goes through the full text scan below.
  if (value === REDACTED) return false;
  // A custom_webhook's "no auth" is stored as authorization: {type:"NONE", data:null} — a
  // structured object carrying no credential. The key-name rule refused it, so the drawer's own
  // default shape could not be authored (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/
  // live-3J-webhook-chain-run2-authorization-refused.json). Exactly that shape only: any other type,
  // or any data at all, still falls through to the key-name refusal below.
  if (isNoAuthObject(key, value)) return false;
  // An EMPTY string under a secret-named key carries no credential either. The chatgpt drawer
  // stores apiKey:"" (GHL then uses its own key), and the key-name rule refused that default, so
  // the drawer's shape could not be authored (live 2026-09-28, knowledge sniffs/workflows-wave1-
  // 2026-09-25/live-3P-chatgpt-run1-apikey-refused.json). Exactly '' only: whitespace or any
  // character still falls through to the key-name refusal below.
  if (value === '' && isSecretKey(key)) return false;
  if (nameOfTalk(key, value)) return false;
  if (isSecretKey(key)) return true;
  if (value == null) return false;
  // Page code is read as code: `document.cookie = …`, a comment, a font (code-secrets.mjs).
  if (typeof value === 'string') return CODE_KEYS.has(key) ? codeHasSecret(codeOf(value, key)) : hasSecretText(value);
  if (Array.isArray(value)) return value.some((item) => containsSecrets(item, key, depth + 1));
  if (depth === 0 && isTalkDelete(value)) { const path = withoutTalk(value.path); if (path === null) return true; value = { ...value, path }; }
  if (depth === 0 && isChatRequest(value) && BUILD_REVIEW.test(value.path) && !namesOneBuild(value.body) && Object.keys(value.body).some((key) => /^session_?id$/i.test(key))) return true;
  if (depth === 0 && isChatRequest(value)) value = { ...value, body: withoutSitting(value.body, EMAIL_CHAT.test(value.path)) };
  if (typeof value === 'object') {
    // AI Studio project secrets are a user-supplied NAME→VALUE map, and the names are conventional
    // env-var names the operator does not control: API_KEY, SESSION_TOKEN, DATABASE_PASSWORD. The
    // key-name rule would refuse the whole call for the most ordinary input there is.
    //
    // The exemption is deliberately narrow, in the same spirit as SIGNED_STORAGE_URL above: it
    // suppresses the KEY-NAME rule for the direct children of a `secrets` map and nothing else —
    // and ONLY when that `secrets` key sits at DEPTH 0, i.e. is itself a top-level argument on the
    // tool call (`value` here IS the args object guard() passed in). That is the only place
    // set_studio_secrets's `secrets` argument can ever appear. A `secrets` key found ANYWHERE
    // deeper — nested inside another argument, such as a raw_request `body` — is a coincidence of
    // naming, not that argument, and must not silently disable the key-name guard for whatever
    // sits under it: `{ body: { secrets: { cookie: '…' } } }` must still be refused exactly like
    // `{ body: { config: { cookie: '…' } } }` is. Values are still scanned in full at every depth,
    // so a real JWT or `Bearer …` smuggled in as a value is still caught, and a credential passed
    // as a top-level argument is untouched by this. The check is keyed on the child key, so it
    // cannot be reached through an array either.
    return Object.entries(value).some(([childKey, item]) => {
      if (depth === 0 && childKey === 'secrets' && item && typeof item === 'object' && !Array.isArray(item)) {
        return Object.values(item).some((v) => containsSecrets(v, '', depth + 1));
      }
      return containsSecrets(childKey) || containsSecrets(item, codeKeyOf(key, childKey), depth + 1);
    });
  }
  return false;
}

// The mark may stand in the two texts of a replace-text edit: page-text.mjs puts the stored secret back at its place.
const codeOf = (text, key) => (MARK_KEYS.has(key) ? text.replaceAll(REDACTED, '') : text);

// GHL stores an element's code as {customCode: {value: "…"}}: that `value` is page code too.
const codeKeyOf = (key, childKey) => (childKey === 'value' && CODE_KEYS.has(key) ? key : childKey);

/** What the scan found in the page code of these arguments: {where, what, change}, or null when the refusal
 *  has another cause. For the refusal text. It names only argument names from CODE_KEYS, never a value and
 *  never a name the caller made up: a credential can be passed as a name too. */
export function explainSecret(value, key = '') {
  if (typeof value === 'string') {
    const hit = CODE_KEYS.has(key) ? findCodeSecret(codeOf(value, key)) : null;
    return hit && { where: hit.line ? `${key}, line ${hit.line}` : key, what: hit.what, change: hit.change };
  }
  if (!value || typeof value !== 'object') return null;
  for (const [childKey, item] of Array.isArray(value) ? value.map((v) => [key, v]) : Object.entries(value)) {
    const hit = explainSecret(item, Array.isArray(value) ? key : codeKeyOf(key, childKey));
    if (hit) return hit;
  }
  return null;
}

// A NAME/VALUE PAIR carries its secret in the VALUE, under generic property names. A custom_webhook's headers are
// [{key:'X-Hook-Secret', value:'<the secret>'}]: the property names 'key' and 'value' are not secret names, so the
// key-name rule never fired and export_workflow / get_workflow_logs returned the secret (client QA report, 2026-09-29, bl-326).
// The pair rule reads the pair's NAME (its `key` or `name`) and redacts the paired `value`. The list is WORDS, not the bare
// substring "key": Idempotency-Key or contentKey are opaque identifiers, and redacting them would make a workflow
// unrepairable through an export round trip (repair_workflow refuses a <redacted> write-back).
const SECRET_PAIR_NAME = /(?:secret|hmac|token|passw(?:or)?d|passphrase|bearer|signature|credential|cookie|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|signing[-_ ]?key|authorization|authentication|\bx-?auth\b|auth[-_ ](?:key|token|secret|code|header))/i;
// Short names that are secrets only as the WHOLE name (a leading x- is ignored): Google's `key=AIza…` query parameter, `auth`, `sid`,
// `pass`. Whole-name matching cannot hit Idempotency-Key, contentKey or "Keyword".
const SECRET_PAIR_EXACT = new Set(['key', 'auth', 'pwd', 'pass', 'jwt', 'hmac', 'sig', 'session', 'sessionid', 'sid', 'apikey']);
const isSecretPairName = (name) => typeof name === 'string'
  && (SECRET_PAIR_NAME.test(name) || SECRET_PAIR_EXACT.has(name.trim().toLowerCase().replace(/^x-/, '')));
// The same names for the guard that keeps the mark of a hidden secret out of a write (never-store-the-mark.mjs): one list decides what
// a read hides and what a write refuses. In a text the short names count as whole words only: the `key` of "monkey" is none.
export const namesSecret = (name) => typeof name === 'string' && (isSecretKey(name) || isSecretPairName(name));
export const SECRET_WORD = `(?:${SECRET_PAIR_NAME.source}|(?<![a-z0-9])(?:${[...SECRET_PAIR_EXACT].join('|')}))(?:[-_ ]?id|s)?(?![a-z0-9])`;
// A second net, independent of the NAME: a pair value (or a header-map scalar) that LOOKS like a credential. A header called
// "X-Anything" carrying "Bearer abc…" is redacted. Anchored and length-bounded so "Bearer" alone or a short word stays.
const SECRET_VALUE_SHAPE = [
  /^Bearer\s+\S{16,}/i, /^Basic\s+[A-Za-z0-9+/=]{12,}/i, /^eyJ[\w-]+\.[\w-]+\./, /^(sk|rk|pk)_(live|test)_/,
  /^pit-[0-9a-f-]{20,}/i, /^AIza[0-9A-Za-z_-]{30,}/, /^gh[pousr]_[A-Za-z0-9]{30,}/, /^xox[abpr]-/,
];
export const isSecretShapedValue = (v) => typeof v === 'string' && SECRET_VALUE_SHAPE.some((re) => re.test(v.trim()));
// The same names as PROPERTIES of a header-like map: headers: { 'X-Hook-Secret': '…' }.
const PAIR_MAP_PARENTS = new Set(['headers', 'header', 'parameters', 'params', 'queryparams', 'querystring', 'customdata', 'keyvaluedata', 'cookies']);
// An empty value and one we already redacted carry no credential (same reasoning as the key-name rule's exemptions).
const redactPairValue = (v) => (v === '' || v == null || v === REDACTED ? v : REDACTED);

/**
 * How a read shows this text, laid beside the stored one: [{stored, shown}] in order, `shown` differs only where something is hidden. For a
 * tool that changes a stored text by what a caller saw of it (page-text.mjs). Null when the two cannot be laid side by side.
 */
export function shownParts(text) {
  const hidden = [];
  const keep = (stored, shown) => `\uE000${hidden.push({ stored, shown }) - 1}\uE001`;
  const SLOT = /\uE000(\d+)\uE001/;
  const back = (t) => { let out = t; for (let m = SLOT.exec(out); m; m = SLOT.exec(out)) out = out.replace(m[0], () => hidden[Number(m[1])].stored); return out; };
  if (/[\uE000\uE001]/.test(text)) return null;
  const tokenish = (t) => t.replace(TOKENISH, (m) => keep(m, REDACTED)).replace(BEARER_SECRET, (m) => (m.startsWith('Bearer ') ? `Bearer ${keep(back(m.slice(7)), REDACTED)}` : keep(back(m), `Bearer ${REDACTED}`)));
  const marked = partitionStorageUrls(text, (t) => tokenish(t).replace(LABELED_SECRET, (m, label, separator) => {
    const head = `${label}${separator}`;
    return m.startsWith(head) ? `${head}${keep(back(m.slice(head.length)), ` ${REDACTED}`)}` : keep(back(m), `${head} ${REDACTED}`);
  }), tokenish);
  const parts = marked.split(SLOT).map((piece, i) => (i % 2 ? hidden[Number(piece)] : { stored: piece, shown: piece })).filter((p) => p.stored !== '');
  // The two rules must say the same. A text that is JSON, for one, is shown in another way.
  return parts.map((p) => p.stored).join('') === text && parts.map((p) => p.shown).join('') === scrub(text) ? parts : null;
}

// Tool results are JSON-shaped, so scrub recursively at the contract boundary.
// This covers a read endpoint unexpectedly returning a credential as well as
// errors echoing one. A token must never reach the MCP transcript either way.
export function scrubSecrets(value, parentKey = '') {
  if (typeof value === 'string') return scrub(value);
  if (Array.isArray(value)) return value.map((item) => scrubSecrets(item, parentKey));
  if (value && typeof value === 'object') {
    // `key` names a pair anywhere; `name` only in a LEAN row ({name, value} plus at most type/enabled/description): GHL
    // also returns rich rows such as a custom value {id, name:'Email Signature', value, fieldKey, …}, which are data, not headers.
    const lean = Object.keys(value).every((k) => ['name', 'value', 'type', 'enabled', 'description'].includes(k));
    const pairName = typeof value.key === 'string' ? value.key : (lean && typeof value.name === 'string' ? value.name : null);
    const isPair = 'value' in value && pairName !== null;
    const isSecretPair = isPair && (isSecretPairName(pairName) || isSecretShapedValue(value.value));
    const isPairMap = !isPair && PAIR_MAP_PARENTS.has(String(parentKey).replace(/[-_\s]/g, '').toLowerCase());
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      scrub(key),
      // A secret-named pair's value, or a secret-named property of a header-like map (scalar values only).
      (isSecretPair && key === 'value') || (isPairMap && (item === null || typeof item !== 'object') && (isSecretPairName(key) || isSecretShapedValue(item)))
        ? redactPairValue(item)
        :
      // Deliberately scrubs the WHOLE subtree under a secret-named key, not just
      // primitives. A nested credential need not be JWT-shaped (`{credentials:{value:
      // "sk_live_…"}}`), so recursing would leak it. Callers wanting to expose metadata
      // ABOUT a credential must name the field something that is not itself a credential
      // name — see authStatus's `jwtClaims` / `tokenIdClaims`.
      //
      // Two values under a secret-named key carry no credential and are passed through as they are:
      // an EMPTY string and the exact no-auth object. Redacting them manufactured one: a chatgpt
      // step's apiKey:"" read back as "<redacted>", and writing that export back would store the
      // literal as the key (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/
      // live-3P2-chatgpt-apikey.json).
      isSecretKey(key) ? (item === '' ? item : '<redacted>') : scrubSecrets(item, key),
    ]));
  }
  return value;
}

export const ok = (data) => ({ ok: true, data: scrubSecrets(data) });
export const fail = (code, detail, remediation) => ({
  ok: false,
  code,
  detail: scrub(detail),
  remediation: scrub(remediation),
});

/** Does this response body say "you left a field out" rather than "who are you"?
 *
 *  Deliberately narrow. It fires on GHL's own `COMMON_<FIELD>_UNDEFINED` code family, or on a
 *  message of the shape `<field> can't be undefined`, and on nothing else — a body that merely
 *  lacks the word "unauthorized" is NOT evidence of a validation failure, and widening this to
 *  "any 401 with a message" would swallow real expiry. A genuinely expired credential returns
 *  `Unauthorized` with no field named, and still lands on TOKEN_EXPIRED below. */
export function isValidationBody(body) {
  if (!body || typeof body === 'string') return false;
  const code = String(body.code ?? '');
  if (/^COMMON_[A-Z0-9_]+_UNDEFINED$/.test(code)) return true;
  const msg = body.message;
  const one = (m) => typeof m === 'string' && /^[A-Za-z][\w.]* can'?t be undefined$/.test(m.trim());
  return Array.isArray(msg) ? msg.some(one) : one(msg);
}

// bl-1397: the HTTP status rides on every refusal, so a caller can tell an upstream 401 from a 403 (site-info
// trailing-slash diag, 2026-11-27: ACCESS_DENIED arrived with no status and read as never sent).
export function fromHttp(status, body) {
  const out = fromHttpCode(status, body);
  return out && typeof out === 'object' && out.ok === false ? { ...out, status } : out;
}

function fromHttpCode(status, body) {
  // An error text is for reading only, so a token is hidden here by its shape, also one that this call did not send. fail() itself
  // does not do it: some of its texts and data are copied back by the caller (sent-tokens.mjs says why that matters).
  const detail = hideTokens(typeof body === 'string' ? body : JSON.stringify(scrubSecrets(body ?? {})));
  // 401 and 403 are NOT the same failure and must not share a code. Folding 403 into
  // TOKEN_EXPIRED told the caller to re-authenticate for something re-authenticating
  // cannot fix: a DELETE on an agent-type workflow came back
  //   403 {"error":true,"msg":"Workflows with type \"agent\" cannot be deleted"}
  // and was reported as an expired token, on a JWT that was demonstrably valid (the very
  // next call succeeded). Live-verified on AU 2026-07-27, with a bad-token control on the
  // same endpoint returning 401 "Unauthorized" — so the two are cleanly separable by status.
  // A 401 whose BODY is plainly a validation failure is not an auth failure. GHL returns
  // 401 for at least one class of missing body field: POST /opportunities/pipelines/permissions
  // with an empty body answers
  //   401 {"statusCode":401,"error":"Unauthorized",
  //        "message":"pipelineId can't be undefined","code":"COMMON_PIPELINE_ID_UNDEFINED"}
  // and the SAME call with the SAME credential, one key added, answers 422. Proven by
  // differential on 2026-09-08 across 29 calls on one token — the credential was never in
  // question. Reporting that as TOKEN_EXPIRED sends the caller to re-capture a working
  // credential over a typo in a request body.
  //
  // GHL is inconsistent with itself, which is why this keys on the body and not on the path:
  // COMMON_PIPELINE_ID_UNDEFINED is a 401 while its sibling COMMON_LOCATION_ID_UNDEFINED, on
  // POST /opportunities/pipelines on the same service, is a 422. The status does not say what
  // went wrong; the body does. Same exception in kind as the `version header was not found`
  // 401 already documented in core/gateway.mjs.
  if (status === 401 && isValidationBody(body)) {
    return fail(CODES.VALIDATION_FAILED, detail,
      'Upstream answered 401, but its body is a validation error naming a missing request field, '
      + 'not an auth failure. The credential is fine — do NOT re-capture. Fix the request body '
      + 'and retry. (GHL returns 401 for some missing-field cases and 422 for others; read the '
      + 'body, not the status.)');
  }
  // The gateway ran a control read on the same credential and it SUCCEEDED (bl-059): the token is
  // alive, and this endpoint refuses it. Measured 2026-09-08: one endpoint 401'd three times while
  // list_workflows succeeded on either side of it.
  if (status === 401 && body && typeof body === 'object' && body._credentialAlive === true) {
    return fail(CODES.ACCESS_DENIED, detail,
      'Upstream answered 401, but a control read on the SAME credential succeeded a moment later, so the '
      + 'credential is alive and this endpoint refuses it (a different credential class, a permission, or a '
      + 'transient on this route). Do NOT re-capture. Check search_endpoints / describe_endpoint for the '
      + 'route\'s refusedFor classes, retry once later, and report what differed.');
  }
  if (status === 401) {
    return fail(CODES.TOKEN_EXPIRED, detail,
      // Same phrasing discipline as core/auth.mjs: aimed at the agent, and bounded to one attempt.
      // This one also used to point at a capture runbook inside a read skill, which is a longer
      // road to the same place than the connect skill the agent can just invoke.
      // RETRY BEFORE RE-CAPTURING. A 401 here is not proof the credential is dead: on 2026-09-08
      // one endpoint 401'd three times while another call succeeded on either side of it, then
      // answered 200 with no re-capture. Reads are already retried once in the gateway; a write
      // is not, because replaying a write to test a theory is worse than the theory being wrong.
      // Re-capturing costs a human a browser login, so it is the SECOND thing to try, not the first.
      'A 401 does not by itself mean the credential is dead — reads are already retried once. '
      + 'FIRST: retry this exact call, and try one cheap read you know works (auth_status, or a list '
      + 'on a location you can reach). If that read succeeds, the credential is fine and the problem '
      + 'is this endpoint or this moment — do NOT re-capture, and report what differed. '
      + 'ONLY IF the control read fails too: invoke the `uxie-ghl-factory:internal-connect` skill '
      + 'yourself, then retry. The server re-reads the token file every call, so nothing restarts. '
      + 'One re-capture per failure; if it fails the same way after that, stop and report it.');
  }
  if (status === 403) {
    return fail(CODES.ACCESS_DENIED, detail,
      'Authenticated, but the server refused this operation — a permission or business rule, '
      + 'NOT an expired token. Re-capturing the JWT will not help; read `detail` for the reason.');
  }
  // A stale version is a VERSION CONFLICT whatever the status says (the status for it is unsettled, see the workflows
  // gotchas §3): match the text, not the code. Keyed on the text GHL returned in the 2026-08-26 probe.
  if (/Your version is outdated/i.test(detail)) {
    return fail(CODES.VERSION_CONFLICT, detail, 'Re-read the workflow to get the current version, then retry.');
  }
  if (status === 409) return fail(CODES.VERSION_CONFLICT, detail, 'Re-read the workflow to get the current version, then retry.');
  if (status === 422) {
    // 🔴 "CHECK REQUIRED FIELDS" IS THE WRONG ADVICE FOR ONE COMMON 422, and it sends the reader
    // to look at the part of the document they just wrote. The full-document commit
    // (PUT /workflow/{loc}/{wid}) re-runs GHL's step validator over EVERY STORED STEP, not only
    // the ones this write changed — so a published, running workflow can refuse its OWN saved
    // graph, and the step named in the message may be one the caller has never touched and which
    // has been live for months. Nothing in the payload they sent is wrong.
    // Keyed on the body text rather than on the route, because the same commit is reached from
    // edit_workflow, repair_workflow and publish_workflow.
    if (/Action validation failed/i.test(detail)) {
      return fail(CODES.VALIDATION_FAILED, detail,
        'GHL re-validated EVERY step in the stored document, not just the ones this write changed, '
        + 'so the step named above may be one you never touched — a pre-existing step that has been '
        + 'live for months can refuse a new edit. Before changing what you just wrote: read the '
        + 'workflow and check whether that step is yours. If it is not, the document must be '
        + 'repaired (repair_workflow) or the step corrected in the builder before ANY write to this '
        + 'workflow can land. Passing allowValidationFailure does NOT help — this refusal is GHL\'s, '
        + 'not the local gate\'s.');
    }
    return fail(CODES.VALIDATION_FAILED, detail, 'Server rejected the payload — check required fields per docs/08-validators.md.');
  }
  if (status === 429) return fail(CODES.RATE_LIMITED, detail, 'Slow down and retry after a pause.');
  return fail(`HTTP_${status}`, detail, 'Unexpected upstream status — inspect detail.');
}
