// Is there a real key in this PAGE CODE? (bl-1506, bl-1526, bl-1538)
//
// The general scan in errors.mjs reads every tool argument as plain text: a word such as `cookie` or `token`,
// then `:` or `=`, then anything, is a credential. That is right for a header or a note. It is wrong for HTML,
// CSS and JavaScript, where those words are ordinary names. It refused `document.cookie = "consent=1"`, a
// comment that read "token: from the email link", and the bytes of a font.
//
// So the arguments that hold page code (CODE_KEYS) are read as code. Two questions:
//   1. Does a value show by itself that it is a key? (a JWT, `Bearer …`, sk_live_…, a private key, …)
//      Refused wherever it stands: string, comment, URL, JSON, text, or inside encoded data.
//   2. Does a name say that the value beside it is a key? (apiKey, client_secret, Authorization, …)
//      Then the value decides: it is refused when it could be a key, and allowed when it is words, a variable,
//      or a merge field.
//
// The code is read more than once: as it is, with escapes undone and joined strings put together, without its
// line breaks, and without its tags. A key split over two lines is still a key. Each reading can only ADD a
// refusal, never take one away.
//
// WHEN IT IS NOT SURE, IT REFUSES. A false alarm costs a rename; a missed key is public.

/** The argument names whose text is page code. `code` (a workflow's custom code step) is not one: it runs on a
 *  server and may hold a real credential, so it keeps the general rule. */
export const CODE_KEYS = new Set([
  'headerCode', 'footerCode', 'appendHeaderCode', 'appendFooterCode',            // a page's tracking code
  'headTrackingCode', 'bodyTrackingCode', 'trackingCodeHead', 'trackingCodeBody', // a funnel's tracking code
  'customCss', 'appendCss', 'pageStyles', 'css',
  'customCode', 'rawCustomCode', 'html', 'rawHTML', 'js',
  'oldText', 'newText',                                                           // one small change in a text of a page
]);
/** Of these, the ones that may hold the mark of a hidden value: page-text.mjs puts the stored value back. */
export const MARK_KEYS = new Set(['oldText', 'newText']);

// See "SIGNED STORAGE URLS" in errors.mjs. Its `token=<uuid>` is an address, not a key.
export const SIGNED_STORAGE_URL = /https:\/\/(?:firebasestorage\.googleapis\.com|storage\.googleapis\.com)\/[^\s"'<>\\,;)]+/g;

// ── 1. values that show what they are ────────────────────────────────────────────────────

const decode64 = (s) => Buffer.from(s, 'base64').toString('latin1');
const printable = (s) => /^[\t\n\r -~]+$/.test(s);
const APP_PASSWORD = /^[A-Za-z0-9]{4}(?:\s[A-Za-z0-9]{4}){3,5}$/; // Google shows four groups of four, WordPress six
const hasBoth = (v) => /[A-Za-z]/.test(v) && /\d/.test(v);

/** [what it is, pattern, a further check on the match]. Each pattern has a fixed start, or reads each run of characters
 *  once, so it stays fast: encoded JSON holds `eyJ` thousands of times. */
const SHAPES = [
  ['a signed login (JWT)', /(?<![\w-])([\w-]{8,})\.(?=[\w-]{5})/g, (m) => { const at = m[1].indexOf('eyJ'); return at !== -1 && m[1].length - at >= 8; }],
  ['a signed login (JWT)', /(?<![\w-])([\w-]{10,2000})\.[\w-]{4,2000}\.[\w-]*/g, (m) => {
    try { return Boolean(JSON.parse(decode64(m[1])).alg); } catch { return false; }
  }],
  ['a Bearer value', /\bBearer\s{1,40}([A-Za-z0-9._~+/=-]{8,})/gi, (m, glued) => (glued ? looksRandom(m[1]) : m[1].length >= 20 || /\d/.test(m[1]))],
  ['a Basic login', /\bBasic\s{1,40}([A-Za-z0-9+/]{8,}={0,2})/gi, (m) => { const t = decode64(m[1]); return t.includes(':') && printable(t); }],
  ['a login built with btoa', /(\bBasic\b[^\n;]{0,40}?)?\b(?:btoa|Buffer\.from)\(\s{0,9}(["'`])([\w.@+-]{0,200}):([A-Za-z0-9]{4}(?: [A-Za-z0-9]{4}){3,5}|[^"'`\s]{0,300})\2/g,
    (m) => APP_PASSWORD.test(m[4]) || (m[1] ? m[4].length >= 3 || looksRandom(m[3]) : m[4].length >= 12 && looksRandom(m[4]))],
  ['a login inside a web address', /\b[a-z][a-z0-9+.-]{1,12}:\/\/[^\s/:@"'`<>]{1,100}:([^\s/@"'`<>]{3,200})@[a-z0-9]/gi, (m) => !/[{}]/.test(m[1])],
  ['a login in a command', /\bcurl\b[^\n]{0,300}?\s(?:-u|--user)[ =]["']?[^\s:"']{1,80}:([^\s"'<]{3,200})/g, (m) => !/^[{$]/.test(m[1])],
  ['a Google AI key', /\b(?:generativelanguage|aiplatform)\.googleapis\.com\/[^\s"'`<>]{0,300}[?&]key=AIza[\w-]{30,}/g],
  ['a private key', /-----BEGIN [A-Z0-9 ]{0,30}PRIVATE KEY/g],
  ['a HighLevel private integration key', /(?<![A-Za-z0-9])pit-[0-9a-f-]{20,}/gi],
  ['a Stripe secret key', /(?<![A-Za-z0-9])[sr]k_(?:live|test|prod)_[A-Za-z0-9]{6,}/g],
  ['an AI provider key', /(?<![A-Za-z0-9-])sk-(?:ant|proj|or|svcacct|admin|lf)-[\w-]{16,}/g],
  ['an AI provider key', /(?<![A-Za-z0-9-])sk-([A-Za-z0-9]{32,})/g, (m) => /\d/.test(m[1])],
  ['an AI provider key', /(?<![A-Za-z0-9-])sk-([\w-]{20,})/g, (m) => /\d/.test(m[1]) && /[a-z]/.test(m[1]) && /[A-Z]/.test(m[1])],
  ['a provider key', /(?<![A-Za-z0-9])sk_([A-Za-z0-9]{32,})/g, (m) => /\d/.test(m[1])],
  ['an AWS key', /(?<![A-Za-z0-9])A(?:KIA|SIA|BIA|CCA)[0-9A-Z]{16}(?![A-Za-z0-9])/g],
  ['a GitHub key', /(?<![A-Za-z0-9])(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,})/g],
  ['a GitLab key', /(?<![A-Za-z0-9])gl(?:pat|dt|rt|ft|soat|cbt|ptt|agent|imt|oas|ffct)-[\w-]{16,}/g],
  ['a Slack key', /(?<![A-Za-z0-9])xox[a-z]-[\w-]{10,}/g],
  ['a Slack key', /(?<![A-Za-z0-9])(?:xox[a-z]|xapp)[-.][\w.-]{10,}/g, (m) => /\d/.test(m[0])],
  ['a private Slack webhook', /hooks\.slack(?:-gov)?\.com\/(?:services|workflows|triggers)\/[\w/-]{20,}/g],
  ['a private Discord webhook', /discord(?:app)?\.com\/api\/webhooks\/\d{10,}\/[\w-]{20,}/g],
  ['a SendGrid key', /(?<![A-Za-z0-9])SG\.[\w-]{16,}\.[\w-]{16,}/g],
  ['a Shopify key', /(?<![A-Za-z0-9])shp(?:at|ca|pa|ss)_[A-Za-z0-9]{16,}/g],
  ['an npm key', /(?<![A-Za-z0-9])npm_[A-Za-z0-9]{30,}/g],
  ['a Google access key', /(?<![A-Za-z0-9])ya29\.[\w-]{20,}/g],
  ['a webhook signing key', /(?<![A-Za-z0-9])whsec_[A-Za-z0-9+/=]{16,}/g],
  ['a Mailgun key', /(?<![A-Za-z0-9-])key-[0-9a-f]{32}(?![0-9a-f])/g],
  ['a Mailchimp key', /(?<![A-Za-z0-9])[0-9a-f]{32}-us\d{1,2}(?!\d)/g],
  ['a private Klaviyo key', /(?<![A-Za-z0-9])pk_[0-9a-f]{34}(?![0-9a-z])/g],
  ['a Telegram bot key', /(?<!\d)\d{8,10}:AA[\w-]{33}(?![\w-])/g],
  // No further condition: a key can be letters only, and no word starts like this.
  ['a provider key', /(?<![A-Za-z0-9])(?:hf_|ntn_|lin_api_|sb_secret_|sbp_|dop_v1_|sq0atp-|sq0csp-|GOCSPX-|figd_|PMAK-|gsk_|r8_|xai-|pplx-|pscale_tkn_)[\w-]{20,}/g],
  ['a provider key', /(?<![A-Za-z0-9])api_org_[A-Za-z0-9]{30,}/g],
  // More prefixes that the public lists of secret scanners name (GitHub, gitleaks), without the makers above.
  ['a provider key', new RegExp(`(?<![A-Za-z0-9])(?:${[
    'lin_oauth_', 'do[or]_v1_', 'pscale_(?:pw|oauth)_', 'xkeysib-', 'xsmtpsib-', 'glsa_', 'glc_', 'hv[sbr]\\.', 'NR(?:AK|II|AA|RA)-', 'pypi-', 'rubygems_', 'sntry[su]_', 'tfp_', 'pcsk_', 'lsv2_(?:pt|sk)_', 'tvly-',
    'apify_api_', 'FLWSECK(?:_TEST)?-', 'duffel_(?:live|test)_', 'shippo_(?:live|test)_', 'dp\\.(?:pt|st|ct|sa|scim|audit)\\.', 'mlsn\\.', 'cal_(?:live|test)_', 'dt0c01\\.', 'HRKU-', 'CLOJARS_', 'rdme_', 'ops_eyJ', 'AGE-SECRET-KEY-1',
  ].join('|')})([\\w.=-]{20,})`, 'g'), (m) => looksRandom(m[1])],
  ['a provider key', /(?<![A-Za-z0-9])(?:pat[A-Za-z0-9]{14}\.[0-9a-f]{64}|SK[0-9a-f]{32}|secret_[A-Za-z0-9]{43}|pk_\d{5,}_[A-Z0-9]{32}|fc-[0-9a-f]{32}|pul-[0-9a-f]{40}|p8e-[0-9a-z]{32}|1000\.[0-9a-f]{32}\.[0-9a-f]{32}|v1\.0-[0-9a-f]{24}-[0-9a-f]{100,})(?![A-Za-z0-9])/g],
  ['a provider key', /(?<![0-9a-f])[0-9a-f]{32}-[0-9a-f]{8}-[0-9a-f]{8}(?![0-9a-f-])/g],                     // Mailgun, the new form
  ['a provider key', /(?<![A-Za-z0-9])re_[A-Za-z0-9]{6,20}_([A-Za-z0-9]{18,})/g, (m) => looksRandom(m[1])],       // Resend
  ['a provider key', /\.atlasv1\.[\w=-]{40,}|\dQ~[\w~.-]{31,34}(?![\w~.-])|(?<!\d)[12]\/\d{13,20}(?:\/\d{13,20})?:[0-9a-f]{32}/g], // Terraform, Azure, Asana
  ['a bot key', /(?<![\w-])[MNO][\w-]{23,27}\.[\w-]{6}\.([\w-]{27,40})(?![\w-])/g, (m) => looksRandom(m[1])],     // Discord
  // A prefix of letters only can also stand inside a font. There it follows a + or a /, so that is left out.
  ['a provider key', /(?<![A-Za-z0-9+/])(?:dapi[0-9a-f]{32}|ATBB[A-Za-z0-9]{32}|LTAI[A-Za-z0-9]{20}|EZ[AT]K[A-Za-z0-9]{54}|AKCp[A-Za-z0-9]{60,}|ATATT3[\w=-]{100,}|ABSK[A-Za-z0-9+/]{100,}|sl\.B[\w-]{100,}|AAAA[\w-]{7}:[\w-]{100,})(?![A-Za-z0-9+/])/g],
  ['a Square access key', /(?<![A-Za-z0-9+/])EAAA([\w-]{56,})(?![A-Za-z0-9+/=])/g, (m) => looksRandom(m[1]) && !m[1].includes('AAAA')],
  ['a Meta access key', /(?<![A-Za-z0-9+/])EAA([A-Za-z0-9]{60,})(?![A-Za-z0-9+/=])/g, (m) => looksRandom(m[1]) && !m[1].includes('AAAA')],
  ['a Meta app key', /(?:(?<![\w|-])\d{12,20}|\baccess_token["'\\]{0,3}\s?[=:]\s?["'\\]{0,2}\d{5,20})(?:\||%7C)[\w-]{20,}/gi],
  ['a Grafana key', /(?<![\w+/-])eyJrIjoi[\w+/-]{20,}/g],
  ['a signed Azure address', /[?&]sig=[^&\s"'`<>]{40,}/g],
  ['a HubSpot key', /(?<![A-Za-z0-9])pat-(?:na|eu|ap)\d-[0-9a-f-]{30,}/g],
];
// Encoded JSON with no dot after it: a piece cut from a JWT, or settings. It is opened and read (scan). Both alphabets, and
// over line breaks: a run that stops at the first + or at the end of the line hides what stands after it.
const ENCODED_JSON = /(?<![\w+/-])ey[JA][\w+/\n-]{17,}/g;
const parses = (t) => { try { JSON.parse(t); return true; } catch { return false; } };
const isJson = (t) => /^\s*[{[]\s*["{[\d]/.test(t) && !/[\0-\x08\x0e-\x1f]/.test(t.slice(0, 2000));

/** The texts in one run of encoded JSON, or null when a part starts as JSON and does not parse: then it is not sure. */
function openEncoded(run) {
  const whole = decode64(run.replace(/\n/g, ''));
  if (parses(whole)) return [whole];
  const texts = [];
  for (const part of run.split(/\n(?=ey[JA])/)) { // more than one text, each on its own lines
    if (part.length < 20) continue;
    let text = decode64(part.replace(/\n/g, ''));
    const starts = /^\{\s*"/.test(text) && printable(text.slice(0, 12));
    if (!starts && !isJson(text)) continue;
    if (!parses(text)) {
      const first = decode64(part.split('\n', 1)[0]); // words can follow on the next line
      if (parses(first)) text = first; else if (starts) return null;
    }
    texts.push(text);
  }
  return texts;
}
const LOGIN_CLAIM = /"(?:alg|exp|iat|sub|aud|iss|jti)"\s{0,9}:/;

function findShape(text, { glued = false } = {}) {
  for (const [what, pattern, check] of SHAPES) {
    for (const m of text.matchAll(pattern)) if (!check || check(m, glued)) return { what, at: m.index, value: m[0] };
  }
  return null;
}

// ── 2. names, and the value beside them ──────────────────────────────────────────────────

/** Random characters, as opposed to words with a number: `9f1d2c4851ac` is, `quiz_progress_v2` is not. */
function looksRandom(v) {
  if (!hasBoth(v)) return false;
  const letters = v.match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? [];
  const average = letters.reduce((n, w) => n + w.length, 0) / letters.length;
  const separators = (v.match(/[^A-Za-z0-9]+/g) ?? []).length;
  const numbers = (v.match(/\d+/g) ?? []).length;
  return average < 3 || numbers > separators + 1 || letters.some((w) => w.length >= 5 && !/[aeiouy]/i.test(w));
}

const NAME = new RegExp(`(${[
  'token(?:[-_ ]?id)?', 'jwt', 'bearer', 'secret(?:[-_ ]?access)?(?:[-_ ]?key)?',
  '(?:api|access|private|signing|encryption|auth|service|consumer|master|admin|license|app|account|subscription|session)[-_ ]?key',
  'passw(?:or)?[dt]', 'pwd', 'passphrase', 'pass[-_ ]?code', '(?:(?<![A-Za-z])|admin|user|login|master|db|site)p(?:ass|w)(?![A-Za-z])',
  'credentials?', 'authorization', 'hmac', 'signature', '(?:(?<![A-Za-z])|basic[-_ ]?)auth',
  '(?<=[A-Za-z0-9]-)key', // x-functions-key
  'cookies?', 'sess(?:ion)?[-_ ]?id', 'session', '(?<![A-Za-z])sid',
].join('|')})(?:(?:s|[-_ ]?(?:id|v?\\d{1,3}|value|val|string|str|live|prod|production|test|dev|staging|default|raw|plain|env|header|hash))(?![A-Za-z0-9]))?`, 'gi');
// sort-key="…", "cache-key": "…": ordinary names. There the value itself must look random. Only these full names: any other
// name that ends in -key keeps the full rule.
const WORD_KEY = /^(?:sort|order|translation|i18n|lang|locale|cache|primary|foreign|partition|shard|row|column|item|list|group|data|index|object|query|field|menu|surrogate)-key$/i;
const kindOf = (name) => (/^p(?:ass|w)|p(?:ass|w)$/i.test(name) ? 'password'
  : /^(?:cookie|sess(?:ion)?(?![-_ ]?key)|sid)/i.test(name) ? 'session' : 'key');

// A merge field or a template expression stands for a value; it is not one. A text inside the expression is.
const withoutPlaceholders = (v) => v.replace(/\{\{\s*[A-Za-z_]\w*\.[\w.]+\s*\}\}/g, ' ')
  .replace(/\$\{([^}`]{0,300})\}/g, (_, code) => ` ${(code.match(/"[^"]*"|'[^']*'/g) ?? []).map((t) => t.slice(1, -1)).join(' ')} `);
const COOKIE_SETTING = /^(?:path|domain|max-age|expires|samesite|secure|httponly|priority|partitioned)\b/i;

const isMixed = (v) => { const runs = v.match(/[A-Z]?[a-z]+|[A-Z]+/g) ?? []; return /^[A-Za-z]{24,}$/.test(v) && v.length / runs.length < 3; };

/** Could this value be a key, given the kind of name beside it? */
function couldBeKey(value, kind) {
  const text = withoutPlaceholders(value).trim();
  if (kind === 'session') { // "name=value; path=/": judge each value, not the whole line
    return text.split(/;\s*/).filter((part) => !COOKIE_SETTING.test(part))
      .some((part) => { const v = part.replace(/^[\w.$-]{1,80}=/, ''); return v.length >= 16 && looksRandom(v); });
  }
  if (kind === 'password' && APP_PASSWORD.test(text)) return true;
  if (kind === 'password' && text.length >= 6 && !/\s/.test(text)
    && (hasBoth(text) || /^\d+$/.test(text) || (text.length >= 8 && /[A-Za-z].*[!@$%^&*]/.test(text)))) return true;
  const words = text.split(/\s+/).map((w) => w.replace(/^[("'[<]+|[)"'\],.;:>]+$/g, ''));
  if (kind === 'word key') return words.some((w) => (w.length >= 12 && looksRandom(w)) || isMixed(w));
  return words.some((w) => (w.length >= 20 && hasBoth(w))
    || (w.length >= 12 && looksRandom(w)) || /^[A-Za-z]{24,}$/.test(w) || /^\d{16,}$/.test(w));
}

/** The same for a value with NO quotes in running code, where it can also be a variable. */
function couldBeBareKey(value, kind, nextChar) {
  if (/[([]/.test(nextChar)) return false; // a call or an index
  const v = value.replace(/[.,;:!?)]+$/, (end) => (end.startsWith('!') ? '!' : ''));
  const path = v.split('.');
  if (path.length > 1 && path.every((p) => /^[A-Za-z_$][\w$]*$/.test(p))) return path.some((p) => p.length >= 20 && looksRandom(p));
  if (kind === 'password' && v.length >= 6 && hasBoth(v) && ((v.match(/\d/g).length >= 3) || /[!@#]/.test(v))) return true;
  if (kind !== 'session' && kind !== 'word key' && v.length >= 20 && hasBoth(v) && /^[\w]+(?:-[\w]+){2,}$/.test(v)) return true; // a pass phrase or a UUID
  return v.length >= 16 && looksRandom(v);
}

// One word straight after a secret name (apiKey = "…", password === "…"). It needs no look of a key: people
// choose words. So it is refused, unless it is clearly the NAME of something or a text for the visitor.
const NAME_WORD = /^(?:access|refresh|auth|authorization|api|id|csrf|xsrf|jwt|oauth|bearer|token|key|password|passwd|pwd|pass|secret|credentials?|client|user|username|login|session|cookie|new|old|current|confirm|confirmation|repeat|reset|forgot|show|hide|toggle|name|field|input|form|label|error|text|hidden|x|value|type|hash|email|storage|private|public|v|\d{1,2})$/;
const PLAIN_VALUE = new RegExp(`^(?:${[
  'string|number|boolean|object|function|undefined|null|symbol|bigint|integer',                      // types
  'on|off|text|hidden|required|optional|disabled|enabled|include|same-origin|omit|header|query|body|basic|digest|one-time-code', // settings
  'invalid|missing|incorrect|wrong|expired|empty|weak|medium|strong|short|mismatch|match(?:es)?|valid|visible|loading|passed|failed|success', // states
].join('|')})[.!:*]?$`, 'i');
const FOR_THE_VISITOR = /(?:errors?|messages?|labels?|placeholders?|titles?|hints?|texts?|i18n|types?|rules|fields?|classes|classnames?|selectors?|icons?)\s?(?:\.|\[\s?["'`])$/i;

// `token` is also what a parser calls a piece of text: token === "function".
const PARSER_TOKEN = /^(?:(?:prev|previous|next|current|first|last|start|end|new|old) )?token(?: value| type)?$/;

function isChosenWord(value, kind, before, name, isCompared) {
  const v = withoutPlaceholders(value).trim();
  if (v.length < 6 || /\s/.test(v)) return false;
  if (/[^\x20-\x7e]/.test(v) || PLAIN_VALUE.test(v)) return false;                                      // "Contraseña"; "Required"
  if (/^(?:[#./<[%]|https?:|input\b|\^|\\)/.test(v)) return false;                                      // a selector, an address, a tag, a pattern
  if (/^(?:your|insert|enter|paste|replace|example|placeholder)(?![a-z])/i.test(v) || /^([^\d])\1+$/.test(v)) return false; // YOUR_API_KEY, ********
  if (kind !== 'password' && !/^[\w+/=.~:%@!#$&*^-]+$/.test(v)) return false;                            // code
  if (/^[A-Za-z]+$/.test(v) && FOR_THE_VISITOR.test(before)) return false;                               // errors.password = "Obligatorio"
  if (isCompared && PARSER_TOKEN.test(name) && /^(?:[A-Za-z]+|--[a-z-]+)$/.test(v)) return false;
  if (/ id$/.test(name) || /\.{3}|…|x{3}$/i.test(v)) return false;                                        // the id of a key; "pit-...", "pit-xxx"
  const words = wordsOf(v).split(' ');
  if (/^[A-Za-z][A-Za-z_-]*$/.test(v) && (` ${name}`.endsWith(` ${words.join(' ')}`)                     // USE_CREDENTIALS = "use-credentials"
    || (words.length > 3 && ` ${name}`.endsWith(` ${words.slice(-3).join(' ')}`)))) return false;         // PROXY_SHARED_SECRET = "acme-proxy-shared-secret"
  return !(/^[A-Za-z][\w.:*-]*$/.test(v) && words.every((w) => NAME_WORD.test(w)));                        // "access_token", "Password"
}

const Q = '["\'`]';
const SEP = '\\s{0,40}\\]?\\s{0,40}(?:[!+|?&]{0,2}={1,3}>?|:=?)\\s{0,40}';
const ATTRIBUTES = '(?:[\\w:-]{1,40}=["\'][^"\']{0,200}["\']\\s{1,9}){0,4}';
const sticky = (source) => new RegExp(source, 'iy');
// Each is tried right after a name; the quote that opens the value is the last group.
const QUOTED = [
  sticky(`${Q}?${SEP}(?:[\\[(]\\s{0,9}){0,3}(${Q})`),                                             // apiKey: "…", ["token"] = "…", === "…"
  sticky(`${Q}?${SEP}[^,;\\n{}"'\`]{0,80}?(?:\\|\\||\\?\\??|=>|:)\\s{0,9}\\(?\\s{0,9}(${Q})`),        // token = window.t || "…", = x ? "…", = () => "…"
  sticky(`\\s{0,9}\\([^()]{0,80}\\)\\s{0,9}(?:=>\\s{0,9})?\\{?\\s{0,9}(?:return\\b\\s{0,9})?\\(?(${Q})`), // getToken() { return "…"
  sticky(`["']\\s{1,9}${ATTRIBUTES}(?:content|value)\\s{0,3}=\\s{0,3}(["'])`),                       // name="token" value="…"
  sticky(`${Q}?\\s{0,9}[:,]\\s{0,9}\\{[^{}"'\`]{0,40}["']?(?:value|val|default|content|data|key|prod|live|test)["']?\\s{0,9}:\\s{0,9}(${Q})`), // token: {value: "…"}
  sticky(`${Q}\\s{0,9},\\s{0,9}["']?(?:value|val|content)["']?\\s{0,9}:\\s{0,9}(${Q})`),                  // {name: "token", value: "…"}
  sticky(`\\s?:?\\s?(?:</[a-z]+>\\s{0,9}){1,3}<input\\b[^<>]{0,300}?\\svalue=(["'])`),                       // <label>API key</label><input value="…"
  sticky(`[?!:. ]{0,3}${Q}\\s{0,9}\\)\\s{0,9}[!=]={1,2}\\s{0,9}(${Q})`),                                // prompt("Password?") === "…"
  sticky(`\\s{0,9}\\)\\s{0,9}\\{\\s{0,9}case\\s{0,9}(${Q})`),                                           // switch (password) { case "…"
];
// The same as the first of these, also through a field: passwordInput.value.trim() === "…"
// or getElementById('password').value === "…", $('#password').val() == "…"
const DIRECT = sticky(`(?:(?:[-_ ]?(?:input|field|box|el|element))?["'\`\\])\\s]{0,6}(?:\\[\\d\\])?(?:\\.(?:value|current|val\\(\\)|trim\\(\\)|to(?:Lower|Upper)Case\\(\\)|toString\\(\\))){1,4})?${Q}?${SEP}(?:[\\[(]\\s{0,9}){0,3}(${Q})`);
const TURNED_ROUND = /(["'`])([^"'`\s]{6,200})\1\s{0,3}[!=]={1,2}\s{0,3}[\w$.]{0,60}$/;                      // "…" === password
const AFTER_COMMA = sticky(`${Q}\\s{0,9},\\s{0,9}(${Q})`);                                          // setItem("token", "…")
const NEARBY = sticky(`(?![A-Za-z0-9])([^,;\\n{}]{0,80}?)(${Q})([^"'\`\\s]{16,400})\\2`);              // the rest of the same statement
const BARE = sticky('["\']?\\s{0,3}(?:={1,3}|:=?|->|→|\\bis\\b)\\s{0,3}([A-Za-z0-9_+/=~.@#!$-]{6,400})');
const BARE_ATTRIBUTE = sticky('["\']?\\s{1,9}(?:content|value)=([^\\s"\'`<>]{6,400})');                    // name=token value=…
const NEXT_CELL = sticky('\\s{0,3}:?\\s{0,3}(?:</?[a-z][^<>]{0,200}>\\s{0,9}){1,6}([\\w+/=.-]{16,400})');       // <td>API key</td><td>…</td>
const IN_TAG = sticky('\\s?>\\s{0,9}([^<>\\s"\'`]{6,400})\\s{0,9}<');                                  // <apiKey>…</apiKey>
const IN_PATH = sticky('/([A-Za-z0-9_-]{20,400})(?![\\w-]*\\.[a-z])');                                // /accessToken/…
const IN_QUERY = sticky('=([^&#\\s"\'`<>\\\\)]{6,1000})');                                            // ?api_key=…
const IN_COMMENT = sticky('(?![A-Za-z0-9])[^\\n]{0,60}?(?:\\bis\\b|[:=(]|\\s-|->)\\s{0,3}["\'`]?(?!//|\\d{4}-\\d\\d-\\d\\d)([^\\s"\'`<>]{6,400})');
const VALUE_FIRST = new RegExp(`(?:content|value)\\s{0,3}=\\s{0,3}(["'])([^"']{6,400})\\1\\s{1,9}${ATTRIBUTES}(?:name|id|property|itemprop)=["']([^"']{1,60})["']`, 'gi');
const PAIR_VALUE_FIRST = new RegExp(`\\bvalue["']?\\s{0,3}:\\s{0,3}(${Q})([^"'\`]{6,400})\\1\\s{0,3},\\s{0,3}["']?(?:name|key|id)["']?\\s{0,3}:\\s{0,3}${Q}([^"'\`]{1,60})${Q}`, 'gi');
// `key` alone is an ordinary word (key: "ArrowLeft"). It counts as a constant of its own, or with a maker's name.
const KEY_NAME = new RegExp(`(?<![\\w$-])((?:const|let|var)\\s{1,9})?([\\w$-]{0,40}key)${Q}?${SEP}(${Q})`, 'gi');
const IN_HEADERS = /\bheaders?["']?\s{0,9}[:=]\s{0,9}\{[^{}]{0,400}$/i;
const MAKER = /stripe|openai|anthropic|claude|gemini|google|twilio|sendgrid|mailgun|mailchimp|ghl|highlevel|leadconnector|aws|azure|hubspot|airtable|notion|slack|zapier|paypal|square|shopify|supabase|elevenlabs|retell|vapi|server|prod|live/i;

/** `siteApiKey`, `site_api_key`, `SITE-API-KEY` → "site api key". */
const wordsOf = (name) => (name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|\d+/g) ?? []).join(' ').toLowerCase();
// Values that a browser must hold: [the words the name ends or stands with, the shape of the value]. The name
// alone is not enough (`siteApiKey` is a key), and nor is the shape alone: the SECRET half of reCAPTCHA and
// Turnstile looks like the public half.
const PUBLIC_BY_DESIGN = [
  [/(?:^| )site ?key$/, /^(?:6L[\w-]{38}|0x4[\w-]{18,24}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/], // reCAPTCHA, Turnstile, hCaptcha
  [/(?:^| )publishable key$/, /^(?:pk_(?:live|test)_|sb_publishable_)\w+$/],
  [/^(?!.*(?:secret|private|passw))/, /^pk_(?:live|test)_[A-Za-z0-9]{16,}$/],                             // Stripe, under a plain name
  [/(?:^|(?<!next|nuxt|expo|vite|react app) )pub(?:lic)? ?key$/, /^/],                                       // NEXT_PUBLIC_… is a prefix, not a promise
  [/(?:^| )search only(?: api| access)? key$/, /^/],
  [/(?:^| )(?:google ?|g)?maps? /, /^AIza[\w-]{35}$/],
];
const isPublic = (name, value) => PUBLIC_BY_DESIGN.some(([words, shape]) => words.test(wordsOf(name)) && shape.test(value.trim()));

const matchAt = (pattern, text, at) => { pattern.lastIndex = at; return pattern.exec(text); };
const valueFrom = (text, start, quote) => {
  const part = text.slice(start, start + 2000);
  const end = part.indexOf(quote);
  const value = end === -1 ? part : part.slice(0, end);
  // 'Your token: ' + name + ' …': that quote CLOSED a text, and what follows is code.
  if (/^\s*(?:\+\s|[,;)\]}])|^\s+\+|^\+[^]*\+$/.test(value)) return '';
  return quote === '`' && end !== -1 ? value : value.split('\n')[0]; // only a template string runs over lines
};

/** Where the comments are, as [from, to] pairs in order. Read by hand: a pattern would be slow on open ones. */
function commentRanges(text) {
  const ranges = [];
  for (let to = text.indexOf('*/'), last = 0; to !== -1; last = to + 2, to = text.indexOf('*/', last)) {
    // The nearest opening. An earlier one is not a comment, but text: "*/*", accept="image/*", a pattern.
    const opening = text.slice(last, to).lastIndexOf('/*');
    const from = last + opening;
    if (opening !== -1 && !/[*\\"'`]/.test(text[from - 1] ?? '')) ranges.push([from, to]);
  }
  for (let from = text.indexOf('<!--'); from !== -1;) {
    if (/["'`]/.test(text[from + 4] ?? '')) { from = text.indexOf('<!--', from + 4); continue; } // the text "<!--"
    const end = text.indexOf('-->', from + 4);
    ranges.push([from, end === -1 ? text.length : end]);
    from = end === -1 ? -1 : text.indexOf('<!--', end);
  }
  for (const m of text.matchAll(/(?<![^\s;{}),>])\/\/(?:(?!<\/script)[^\n]){0,3000}/gi)) ranges.push([m.index, m.index + m[0].length]);
  return ranges.sort((a, b) => a[0] - b[0]);
}

// Names whose one-word value is usually a setting, an algorithm or the name of a storage entry.
const NOT_STRICT = /^(?:cookie|sess|sid|signature|hmac|basic|auth$|key$)/i;

// gtm_auth is Google Tag Manager's public environment code; data-key names a row, not a header.
const isOtherName = (name, before) => /gtm_$/i.test(before) || (/^key$/i.test(name) && /^(?:data-|aria-|--)/i.test(before));

const kindAt = (name, before) => (/^keys?\b/i.test(name) && WORD_KEY.test(`${before}key`) ? 'word key' : kindOf(name));

/** The rest of a longer name, up to 40 characters: `my_app_` before `token`. */
function wordBefore(text, at) {
  let from = at;
  while (from > 0 && at - from < 40 && /[\w$-]/.test(text[from - 1])) from -= 1;
  return text.slice(from, at);
}

function namedValueAt(text, name, start, end, inComment) {
  const before = wordBefore(text, start);
  const kind = kindAt(name, before);
  const whole = before + text.slice(start, end);
  if (isOtherName(name, before)) return false;
  const isKey = (value) => couldBeKey(value, kind) && !isPublic(whole, value)
    && !(name.toLowerCase() === 'signature' && /^https?:\/\//.test(value)); // the address of a picture of one

  for (const pattern of QUOTED) {
    const m = matchAt(pattern, text, end);
    const value = m && valueFrom(text, pattern.lastIndex, m[1]);
    if (m && isKey(value)) return value;
  }
  if (!inComment && !NOT_STRICT.test(name)) {
    const ahead = text.slice(Math.max(0, start - before.length - 20), start - before.length);
    const isWord = (value, isCompared) => isChosenWord(value, kind, ahead, wordsOf(whole), isCompared) && !isPublic(whole, value);
    const direct = matchAt(DIRECT, text, end);
    if (direct && isWord(valueFrom(text, DIRECT.lastIndex, direct[1]), /[!=]=/.test(direct[0]))) return valueFrom(text, DIRECT.lastIndex, direct[1]);
    const turned = TURNED_ROUND.exec(text.slice(Math.max(0, start - 280), start));
    if (turned && isWord(turned[2], true)) return turned[2];
  }
  const comma = matchAt(AFTER_COMMA, text, end);
  if (comma) {
    const value = valueFrom(text, AFTER_COMMA.lastIndex, comma[1]);
    const isCall = /\(\s*["'`]$/.test(text.slice(Math.max(0, start - before.length - 12), start - before.length));
    if (isCall ? isKey(value) : value.length >= 16 && looksRandom(value) && !isPublic(whole, value)) return value;
  }
  const near = matchAt(NEARBY, text, end);
  // `class="token" data-id="…"` and `…</b><i id="…"` are the next attribute or tag, not this name's value.
  if (near && !/^["'`]\s+[\w:-]+=|<\/?[a-z!]/i.test(near[1]) && /^[\w+/=.~:%@!#$-]+$/.test(near[3]) && looksRandom(near[3]) && !isPublic(whole, near[3])) return near[3];
  const query = /[?&]$/.test(text.slice(Math.max(0, start - before.length - 1), start - before.length)) && matchAt(IN_QUERY, text, end);
  if (query && isKey(query[1])) return query[1];
  const isSignature = name.toLowerCase() === 'signature'; // in words and comments: the checksum of a file
  const bare = matchAt(BARE, text, end);
  if (bare && !isSignature && couldBeBareKey(bare[1], kind, text[BARE.lastIndex] ?? '') && !isPublic(whole, bare[1])) return bare[1];
  const tag = matchAt(IN_TAG, text, end);
  if (tag && isKey(tag[1])) return tag[1];
  const path = matchAt(IN_PATH, text, end);
  if (path && looksRandom(path[1])) return path[1];
  const attribute = matchAt(BARE_ATTRIBUTE, text, end);
  if (attribute && isKey(attribute[1])) return attribute[1];
  const cell = matchAt(NEXT_CELL, text, end);
  if (cell && kind !== 'session' && looksRandom(cell[1]) && !/^\.|\.$/.test(cell[1])) return cell[1];
  if (!inComment || isSignature) return false;
  const said = matchAt(IN_COMMENT, text, end);
  if (said && isKey(said[1].split(/[([{]/)[0])) return said[1].split(/[([{]/)[0];
  // In a comment, random characters anywhere near the name. Addresses are left out: they have their own checks.
  const [from, to] = inComment;
  inComment.hasLongRun ??= /[\w+/=-]{16}/.test(text.slice(from, to)); // once per comment: it can hold many names
  if (!inComment.hasLongRun) return false;
  const around = text.slice(Math.max(from, start - 120), Math.min(to, end + 120)).replace(/\bhttps?:\/\/[^\s"'`<>]+/g, '');
  return kind !== 'session' && (around.match(/(?<![\w+/=.-])[A-Za-z0-9_+/=-]{16,400}(?![\w.]*\.[a-z])/g) ?? []).find((v) => looksRandom(v) && !/^\d{4}-\d\d-\d\d/.test(v));
}

/** A name with a key beside it; `value` is that key. `quotedOnly` is for the reading without line breaks, where statements run together. */
function findNamed(text, { quotedOnly = false } = {}) {
  const what = 'a value beside a name that says it is a key';
  const comments = quotedOnly ? [] : commentRanges(text);
  let c = 0;
  for (const m of text.matchAll(NAME)) {
    const end = m.index + m[0].length;
    if (quotedOnly) {
      const q = matchAt(QUOTED[0], text, end);
      const value = q && valueFrom(text, QUOTED[0].lastIndex, q[1]);
      const before = wordBefore(text, m.index);
      const whole = before + m[0];
      if (q && !isOtherName(m[1], before) && couldBeKey(value, kindAt(m[1], before)) && !isPublic(whole, value)) return { what, at: m.index, value };
      continue;
    }
    while (c < comments.length && comments[c][1] < m.index) c += 1;
    const value = namedValueAt(text, m[1], m.index, end, c < comments.length && comments[c][0] <= m.index ? comments[c] : null);
    if (value) return { what, at: m.index, value };
  }
  for (const m of text.matchAll(KEY_NAME)) {
    const value = valueFrom(text, m.index + m[0].length, m[3]);
    if (IN_HEADERS.test(text.slice(Math.max(0, m.index - 450), m.index)) && couldBeKey(value, WORD_KEY.test(m[2]) ? 'word key' : 'key') && !isPublic(m[2], value)) return { what, at: m.index, value };
    if ((m[1] || MAKER.test(m[2])) && value.length >= 20 && !/\s/.test(value) && looksRandom(value)
      && !isPublic(m[2], value) && !/^pk_(?:live|test)_/.test(value)) return { what, at: m.index, value };
  }
  for (const m of quotedOnly ? [] : [...text.matchAll(VALUE_FIRST), ...text.matchAll(PAIR_VALUE_FIRST)]) {
    const [name] = m[3].match(NAME) ?? [];
    if (name && couldBeKey(m[2], kindOf(name)) && !isPublic(m[3], m[2])) return { what, at: m.index, value: m[2] };
  }
  return null;
}

// ── the readings ─────────────────────────────────────────────────────────────────────────

const ENTITIES = { quot: '"', apos: "'", amp: '&', lt: '<', gt: '>', nbsp: ' ', colon: ':', equals: '=', period: '.', lowbar: '_', hyphen: '-', dash: '-', sol: '/', plus: '+', comma: ',' };
const char = (code, whole) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole);
const unescapeOnce = (t) => t
  .replace(/&#(?:x([0-9a-f]{1,6})|(\d{1,7}));?/gi, (whole, hex, dec) => char(hex ? parseInt(hex, 16) : Number(dec), whole))
  .replace(/&([a-z]{2,6});/gi, (whole, name) => ENTITIES[name.toLowerCase()] ?? whole)
  .replace(/\\u\{([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (whole, a, b, c) => char(parseInt(a ?? b ?? c, 16), whole))
  .replace(/\\\r?\n/g, '').replace(/\\([nrt])/g, '\n').replace(/\\([01][0-7]{2})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8))).replace(/\\(["'`/])/g, '$1')
  .replace(/%([2-7][0-9a-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
  .replace(/[\u200b-\u200d\ufeff\u00ad]/g, '');

const NOTE = '(?:/\\*[^*]{0,300}\\*/|//[^\\n]{0,300}\\n)';
const PLUS = new RegExp(`${Q}[\\s)]{0,9}(?:${NOTE}\\s{0,9}){0,3}\\+[\\s(]{0,9}(?:${NOTE}\\s{0,9}){0,3}${Q}`, 'g');
/** Undo escapes and put joined strings together, as the browser will. */
function untangle(text) {
  let t = text;
  for (let i = 0; i < 3; i += 1) { const u = unescapeOnce(t); if (u === t) break; t = u; }
  return t.replace(/[^\S\n]+/g, ' ').replace(/ ?\n[ \n]*/g, '\n')
    .replace(PLUS, '').replace(/["'`]\.concat\(\s?["'`]/g, '').replace(/["'`]\s?;?\s?[\w$.]{1,40}\s?\+=\s?["'`]/g, '')
    .replace(/\$\{\s?(["'])([^"'`]{0,2000})\1\s?\}/g, '$2')
    .replace(/\[([^[\]]{0,20000})\]\s?\.\s?join(?:\(\s?(["'`])([^"'`]{0,3})\2\s?\)|``)/g,
      (_, list, _q, between = '') => `"${[...list.matchAll(/(["'`])([^"'`]*)\1/g)].map((m) => m[2]).join(between)}"`);
}

const DATA_ADDRESS = /data:([a-z0-9.+/-]{0,120})(?:;[^;,"'\s]{1,80}){0,5};base64,/gi;
const DATA = /(?:[A-Za-z0-9+/]{40,}\s{0,9}\n\s{0,40})*[A-Za-z0-9+/]*={0,2}/y;
/** Take encoded data (a font, a picture, a script) out of the text, and return it decoded beside the rest. */
function takeData(text) {
  let rest = '';
  let last = 0;
  const data = [];
  for (const m of text.matchAll(DATA_ADDRESS)) {
    const from = m.index + m[0].length;
    if (m.index < last) continue;
    const [encoded] = matchAt(DATA, text, from);
    const next = text[from + encoded.length] ?? '';
    // Only when it ends as data does. Anything else stays in the text and is read as text.
    if (!/^[\s"'`)<>&\\;,]?$/.test(next) || /(?:key|token|secret|passw(?:or)?d|pwd|auth|jwt|bearer|session|cookie)=*$/i.test(encoded)) continue;
    rest += `${text.slice(last, m.index)}data:`;
    last = from + encoded.length;
    data.push({ isText: /^$|text|json|script|xml|svg|html/i.test(m[1]), content: decode64(encoded) });
  }
  return { rest: rest + text.slice(last), data };
}
// Cloudflare's analytics snippet holds a public site id under the name "token". Only that pair is left out.
const CLOUDFLARE_BEACON = /data-cf-beacon\s{0,3}=\s{0,3}(["'])\s{0,3}\{[^<>]{0,800}?\}\s{0,3}\1/gi;
const withoutKnownIds = (t) => t.replace(SIGNED_STORAGE_URL, 'https:')
  .replace(CLOUDFLARE_BEACON, (beacon) => beacon.replace(/"token"\s{0,3}:\s{0,3}"[0-9a-f]{32}"/, '""'));

// What a browser must hold by design. Only the exact value is taken out, so everything beside it is still read.
const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const WEB3_FORM = /<form\b[^>]{0,1000}\baction=["']https:\/\/api\.web3forms\.com\/submit\/?["'][^>]{0,1000}>[^]{0,20000}?<\/form>/gi;
const WEB3_KEY = new RegExp(`(<input\\b(?=[^>]{0,500}\\bname=["']access_key["'])[^>]{0,500}?\\bvalue=["'])(${UUID})(?=["'])`, 'gi');
const WEB3_CALL = /\bfetch\(\s{0,9}["'`]https:\/\/api\.web3forms\.com\/submit\/?["'`]/;
const WEB3_FIELD = new RegExp(`((?<![\\w$-])access_key\\\\?${Q}?\\s{0,9}[:=,]\\s{0,9}\\\\?${Q})(${UUID})(?=\\\\?${Q})`, 'gi');
const GOOGLE_AI = /\b(?:generativelanguage|aiplatform)\.googleapis\.com|@google\/(?:generative-ai|genai)|GoogleGenerativeAI|GoogleGenAI|\bgemini-/i;
const FIREBASE_KEY = /((?<![\w$.-])apiKey[\\"']{0,3}\s{0,9}:\s{0,9}\\?["'`])AIza[\w-]{35}(?=\\?["'`])/g;
const field = (name, value) => new RegExp(`(?<![\\w$.-])${name}[\\\\"']{0,3}\\s{0,9}:\\s{0,9}${value}`);
const AUTH_DOMAIN = field('authDomain', `\\\\?${Q}[\\w.-]{1,100}\\.firebaseapp\\.com\\\\?${Q}`);
const PROJECT_ID = field('projectId', `\\\\?${Q}[\\w-]{1,100}\\\\?${Q}`);
const APP_OR_SENDER = field('(?:appId|messagingSenderId)', '');
const isFirebase = (object) => AUTH_DOMAIN.test(object) || (PROJECT_ID.test(object) && APP_OR_SENDER.test(object));

function withoutPublic(text) {
  const web3Keys = new Set([...text.matchAll(WEB3_KEY), ...text.matchAll(WEB3_FIELD)].map((m) => m[2].toLowerCase()));
  // Mapbox: pk. and a payload that names a user (u) and a public key id (a). Its secret tokens start with sk.
  let t = text.replace(/(?<![\w-])pk\.(eyJ[\w-]{10,300})\.[\w-]{10,60}(?![\w-])/g, (whole, payload) => {
    try { const p = JSON.parse(decode64(payload)); return typeof p.u === 'string' && /^c[a-z0-9]{8,40}$/.test(p.a) ? '' : whole; } catch { return whole; }
  });
  // Firebase: the field `apiKey` of a config object. Not on a page that uses Google's AI: there the same key can cost money.
  if (!GOOGLE_AI.test(text)) t = t.replace(FIREBASE_KEY, (whole, field, at, all) => {
    const before = all.slice(Math.max(0, at - 1500), at);
    const start = before.slice(before.lastIndexOf('{'));
    const rest = all.slice(at, at + 1500);
    const end = rest.indexOf('}');
    return start.startsWith('{') && !start.includes('}') && end !== -1 && isFirebase(start + rest.slice(0, end)) ? field : whole;
  });
  t = t.replace(WEB3_FORM, (form) => form.replace(WEB3_KEY, '$1'));
  // The same key sent by a script. When the page holds two, it is not clear which one goes there.
  if (web3Keys.size === 1 && WEB3_CALL.test(text)) t = t.replace(WEB3_KEY, '$1').replace(WEB3_FIELD, '$1');
  return t;
}

function scan(given, depth) {
  const text = withoutPublic(given);
  const lineOf = (source, hit) => hit && { ...hit, line: source.slice(0, hit.at).split('\n').length };
  const plain = takeData(text);
  const direct = lineOf(text, findShape(text)) ?? lineOf(plain.rest, findShape(plain.rest) ?? findNamed(withoutKnownIds(plain.rest)));
  if (direct) return direct;

  const read = takeData(withoutPublic(untangle(given)));
  const untangled = read.rest;
  const oneLine = untangled.replace(/\n/g, '');
  const noTags = untangled.replace(/<[a-z!/][^<>]{0,2000}>/gi, '');
  const found = findShape(untangled) ?? findNamed(withoutKnownIds(untangled))
    ?? findShape(oneLine, { glued: true }) ?? findNamed(withoutKnownIds(oneLine), { quotedOnly: true })
    ?? findShape(noTags) ?? findNamed(withoutKnownIds(noTags));
  if (found) return found;

  if (depth >= 3) return null;
  for (const { isText, content } of [...plain.data, ...read.data]) {
    const hit = isText ? scan(content, depth + 1) : findShape(content);
    if (hit) return { what: hit.what };
  }
  for (const m of untangled.matchAll(/\batob\(\s?["'`]([A-Za-z0-9+/=\s]{12,})["'`]/g)) {
    const hit = scan(decode64(m[1]), depth + 1);
    if (hit) return { what: hit.what };
  }
  // Any other encoded text, however the page decodes it.
  const opened = [];
  for (const [run] of untangled.matchAll(ENCODED_JSON)) {
    const texts = openEncoded(run);
    if (!texts) return { what: 'encoded login data' };
    for (const t of texts) opened.push(t);
  }
  for (const m of untangled.matchAll(/["'`](?!ey[JA])([A-Za-z0-9+/_\n-]{20,}={0,2})\n?["'`]/g)) {
    const content = decode64(m[1].replace(/\n/g, ''));
    const hit = !isJson(content) && printable(content) && findShape(content);
    if (hit) return { what: hit.what };
    if (isJson(content)) opened.push(content);
  }
  if (opened.some((t) => LOGIN_CLAIM.test(t.slice(0, 3000)))) return { what: 'encoded login data' };
  const inside = opened.length ? scan(opened.join('\n'), depth + 1) : null; // together: a page can hold thousands
  if (inside) return { what: inside.what };
  return null;
}

const KEEP_IT_ON_A_SERVER = 'Page code is public: every visitor can read it. Keep the key on a server (your own endpoint, or a workflow webhook) and let the page call that.';
const OR_RENAME = 'If the value is not a key, rename the variable, field or comment beside it: the scan reads names such as apiKey, secret, access_token and password. A search-only key passes under the name searchOnlyApiKey.';

// errors.mjs writes this in place of a value it hides. In page code it is a hole, and saving it breaks the page.
const HIDDEN = '<redacted>';
const PUT_BACK = 'This code was copied from a tool answer, and our tools hide values in their answers. Put the original text back, for example from the page builder, then save.';

/** The first key in this page code: {what, change, line?}, or null. Never holds the value. */
export function findCodeSecret(text) {
  const code = String(text ?? '');
  const hit = scan(code, 0);
  if (!hit) {
    const at = code.indexOf(HIDDEN);
    return at === -1 ? null : { what: 'the mark that stands for a hidden value', change: PUT_BACK, line: code.slice(0, at).split('\n').length };
  }
  const named = hit.what.startsWith('a value beside');
  return { what: hit.what, change: named ? `${KEEP_IT_ON_A_SERVER} ${OR_RENAME}` : KEEP_IT_ON_A_SERVER, ...(hit.line ? { line: hit.line } : {}) };
}

/** The keys that stand in this code already, for a change beside them (content-check.mjs). Never for an answer. */
export function storedCodeSecrets(text) {
  const values = []; let rest = text;
  for (let hit = scan(rest, 0); hit?.value && rest.includes(hit.value) && values.length < 50; hit = scan(rest, 0)) { values.push(hit.value); rest = rest.replaceAll(hit.value, ''); }
  return values;
}

export const codeHasSecret = (text) => findCodeSecret(text) !== null;
