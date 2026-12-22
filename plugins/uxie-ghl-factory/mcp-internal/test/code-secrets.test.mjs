// The credential scan reads page code as code (bl-1506, bl-1526, bl-1538).
//
// Every tool call passes through this scan, and it is what keeps a client's real key out of a public page.
// So this file has two halves, and the first is the important one: what must STILL be refused.
//
// Every key here is invented, and is put together at run time, so that no scanner reads this file as a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CODE_KEYS, codeHasSecret, findCodeSecret } from '../core/code-secrets.mjs';
import { CODES, containsSecrets, explainSecret } from '../core/errors.mjs';
import { guard } from '../core/tools.mjs';

// ── invented values ──────────────────────────────────────────────────────────────────────
let seed = 20261223;
const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const pick = (alphabet, n) => Array.from({ length: n }, () => alphabet[Math.floor(next() * alphabet.length)]).join('');
const HEX = '0123456789abcdef';
const B36 = 'abcdefghijklmnopqrstuvwxyz0123456789';
const B62 = `${B36}ABCDEFGHIJKLMNOPQRSTUVWXYZ`;
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
const b64 = (v) => Buffer.from(v).toString('base64');
const JWT = [b64url({ alg: 'HS256', typ: 'JWT' }), b64url({ sub: 'someone', exp: 1 }), pick(B62, 43)].join('.');
const UUID = [8, 4, 4, 4, 12].map((n) => pick(HEX, n)).join('-');

/** Keys that show what they are, wherever they stand. */
const SHAPES = {
  'a JWT': JWT,
  'a JWT with a spaced header': [b64url('{\n  "typ": "JWT",\n  "alg": "RS256"\n}'), b64url({ sub: 'x', n: 12 }), pick(B62, 43)].join('.'),
  'a Bearer value': `Bearer ${pick(B62, 40)}`,
  'a short Bearer value': `Bearer ${pick(B36, 6)}7a9b`,
  'a HighLevel private token': `${'pit'}-${UUID}`,
  'a Stripe live key': ['sk', 'live', pick(B62, 24)].join('_'),
  'a Stripe restricted key': ['rk', 'live', pick(B62, 24)].join('_'),
  'a Stripe test key': ['sk', 'test', pick(B62, 24)].join('_'),
  'an Anthropic key': ['sk', 'ant', 'api03', pick(B62, 60)].join('-'),
  'an OpenAI project key': ['sk', 'proj', pick(B62, 60)].join('-'),
  'an OpenAI key': `${'sk'}-${pick(B62, 48)}`,
  'an AWS key id': `${'AK'}IA${pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16)}`,
  'a GitHub token': `${'gh'}p_${pick(B62, 36)}`,
  'a GitHub fine-grained token': ['github', 'pat', pick(B62, 22), pick(B62, 59)].join('_'),
  'a GitLab token': `${'gl'}pat-${pick(B62, 20)}`,
  'a Slack token': ['xo' + 'xb', pick('0123456789', 12), pick('0123456789', 12), pick(B62, 24)].join('-'),
  'a Slack webhook': `https://hooks.slack.com/${'services'}/T${pick('ABCDEFGH0123', 8)}/B${pick('ABCDEFGH0123', 8)}/${pick(B62, 24)}`,
  'a SendGrid key': ['SG', pick(B62, 22), pick(B62, 43)].join('.'),
  'a Shopify token': `${'sh'}pat_${pick(HEX, 32)}`,
  'an npm token': `${'np'}m_${pick(B62, 36)}`,
  'a Google access token': `${'ya'}29.${pick(B62, 60)}`,
  'a webhook signing secret': `${'wh'}sec_${pick(B62, 32)}`,
  'a Mailgun key': `${'key'}-${pick(HEX, 32)}`,
  'a Telegram bot token': `${pick('123456789', 10)}:${'AA'}${pick(B62, 33)}`,
  'a private key': `-----BEGIN RSA ${'PRIVATE'} KEY-----\nMIIE${pick(B62, 60)}`,
  'a Basic login': `Basic ${b64(`admin:${pick(B62, 14)}`)}`,
  'a login inside a URL': `https://admin:${pick(B62, 12)}@api.example.com/v1`,
};
/** Keys that look like nothing: only the name beside them tells. */
const OPAQUE = {
  '32 mixed characters': `a${pick(B62, 30)}7`,
  '40 hex characters': `${pick(HEX, 38)}a7`,
  'a UUID': UUID.replace(/^../, 'a7'),
  'base64 with + and /': `aB7+${pick(B62, 18)}/${pick(B62, 18)}==`,
  '20 characters': `k${pick(B36, 17)}4z`,
  '16 characters': `k9${pick(B36, 5)}3x${pick(B36, 5)}7q`,
  'a pass phrase of 20 or more': 'correct-horse-battery-staple-2026',
};

// ── normal page code around it ───────────────────────────────────────────────────────────
const bytes = (n) => Buffer.from(Array.from({ length: n }, () => Math.floor(next() * 256)));
const FONT = bytes(6000).toString('base64');
const NORMAL = `<!-- Global site tag -->
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&display=swap">
<style>@font-face{font-family:"Brand";src:url(data:font/woff2;base64,${FONT}) format("woff2");}
.eyebrow-section-heading-large{letter-spacing:.08em}</style>
<script>
  document.cookie = "consent=1; path=/";
  // t = the signed chat token: from the email link (?t=)
  const params = new URLSearchParams(location.search);
  let token = params.get('t');
</script>
`;
const inside = (code) => `${NORMAL}${code}\n<footer class="site-footer">Thanks</footer>`;
const half = (v) => [v.slice(0, Math.floor(v.length / 2)), v.slice(Math.floor(v.length / 2))];
const thirds = (v) => { const n = Math.ceil(v.length / 3); return [v.slice(0, n), v.slice(n, 2 * n), v.slice(2 * n)]; };
const js = (v) => v.replace(/\n/g, '\\n');

/** Places where a key that shows what it is can stand. */
const PLACES = {
  'a string': (v) => `<script>const x = "${js(v)}";</script>`,
  'a single-quoted string in minified code': (v) => `<script>!function(e,t){e.q=t,e.k='${js(v)}',e.r=1}(window,document)</script>`,
  'a template string': (v) => `<script>const x = \`${v}\`;</script>`,
  'a line comment': (v) => `<script>// old one, remove later ${js(v)}\nrun();</script>`,
  'a block comment': (v) => `<script>/* ${v} */ run();</script>`,
  'an HTML comment': (v) => `<!-- ${v} -->`,
  'visible text': (v) => `<p>Use ${v} for now</p>`,
  'an attribute': (v) => `<div data-config="${v}"></div>`,
  'a JSON object': (v) => `<script type="application/json">{"a":1,"b":${JSON.stringify(v)}}</script>`,
  'JSON inside a string': (v) => `<script>const c = JSON.parse("{\\"b\\":\\"${js(v)}\\"}");</script>`,
  'a request header': (v) => `<script>fetch("/x",{headers:{"X-One":"${js(v)}"}})</script>`,
  'a CSS comment': (v) => `<style>/* ${v} */ .a{color:red}</style>`,
  'two joined strings': (v) => { const [a, b] = half(js(v)); return `<script>const x = "${a}" + "${b}";</script>`; },
  'three joined strings over lines': (v) => { const [a, b, c] = thirds(js(v)); return `<script>const x = '${a}' +\n    '${b}' + // more\n    '${c}';</script>`; },
  'an array joined': (v) => { const [a, b] = half(js(v)); return `<script>const x = ["${a}", "${b}"].join("");</script>`; },
  'a string continued with a backslash': (v) => { const [a, b] = half(js(v)); return `<script>const x = "${a}\\\n${b}";</script>`; },
  'a template string broken over lines': (v) => { const [a, b] = half(v); return `<script>const x = \`${a}\n      ${b}\`;</script>`; },
  'HTML entities': (v) => `<div data-config="{&quot;b&quot;:&quot;${v.replace(/-/g, '&#45;').replace(/_/g, '&#95;')}&quot;}"></div>`,
  'JavaScript escapes': (v) => `<script>const x = "${[...v].map((c, i) => (i < 6 ? `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}` : js(c))).join('')}";</script>`,
  'after a font, with a comma between': (v) => `<style>@font-face{src:url(data:font/woff2;base64,${FONT},${v})}</style>`,
  'a script in a data address': (v) => `<script src="data:text/javascript;base64,${b64(`const x = ${JSON.stringify(v)};`)}"></script>`,
  'atob': (v) => `<script>const x = atob("${b64(v)}");</script>`,
};
/** Places where a name stands beside a value that looks like nothing. */
const NAMED = {
  'const apiKey': (v) => `<script>const apiKey = "${v}";</script>`,
  'let, then assigned on the next line': (v) => `<script>let apiKey;\napiKey =\n    '${v}';</script>`,
  'a prefixed name': (v) => `<script>window.ACME_API_KEY = '${v}';</script>`,
  'a name with an ending': (v) => `<script>const secretKeyProd = '${v}';</script>`,
  'clientSecret in an object': (v) => `<script>init({region:"eu",clientSecret:'${v}',debug:!1})</script>`,
  'JSON': (v) => `<script type="application/json">{"region":"eu","access_token":"${v}"}</script>`,
  'JSON inside a string': (v) => `<script>const c = '{\\"access_token\\":\\"${v}\\"}';</script>`,
  'JSON with entities': (v) => `<div data-config="{&quot;apiKey&quot;:&quot;${v}&quot;}"></div>`,
  'an Authorization header': (v) => `<script>fetch(u,{headers:{Authorization:"${v}"}})</script>`,
  'an Authorization header with a scheme': (v) => `<script>fetch(u,{headers:{"Authorization":"Token ${v}"}})</script>`,
  'X-Api-Key': (v) => `<script>fetch(u,{headers:{'X-Api-Key': '${v}'}})</script>`,
  'setRequestHeader': (v) => `<script>r.setRequestHeader("X-Api-Key", "${v}");</script>`,
  'localStorage.setItem': (v) => `<script>localStorage.setItem('access_token','${v}');</script>`,
  'a bracket name': (v) => `<script>cfg["api-key"] = "${v}";</script>`,
  'a fallback value': (v) => `<script>const token = window.T || "${v}";</script>`,
  'a choice of two values': (v) => `<script>const token = live ? "${v}" : "";</script>`,
  'a comparison': (v) => `<script>if (secret === "${v}") open();</script>`,
  'a function that returns it': (v) => `<script>function getApiKey(){ return "${v}"; }</script>`,
  'an arrow function': (v) => `<script>const getToken = () => "${v}";</script>`,
  'a list': (v) => `<script>const apiKeys = ["${v}"];</script>`,
  'a meta tag': (v) => `<meta name="api-key" content="${v}">`,
  'a hidden field': (v) => `<input type="hidden" name="access_token" value="${v}">`,
  'a hidden field, value first': (v) => `<input value="${v}" type="hidden" name="access_token">`,
  'a data attribute': (v) => `<div data-api-key="${v}"></div>`,
  'an XML tag': (v) => `<apiKey>${v}</apiKey>`,
  'a URL parameter': (v) => `<script src="https://api.example.com/w.js?v=2&api_key=${encodeURIComponent(v)}"></script>`,
  'a URL parameter after &amp;': (v) => `<a href="https://api.example.com/x?a=1&amp;access_token=${encodeURIComponent(v)}">x</a>`,
  'a line comment': (v) => `<script>// api key: ${v}\nrun();</script>`,
  'a comment in words': (v) => `<script>// the api key for the widget is ${v}\nrun();</script>`,
  'a block comment': (v) => `<script>/* secret = ${v} */ run();</script>`,
  'an HTML comment': (v) => `<!-- access token: ${v} -->`,
  'an .env line in a comment': (v) => `<!--\nREGION=eu\nAPP_SECRET=${v}\n-->`,
  'visible text with tags': (v) => `<p><b>API key:</b> <code>${v}</code></p>`,
  'a value joined from two strings': (v) => { const [a, b] = half(v); return `<script>const apiKey = "${a}" + "${b}";</script>`; },
  'a value over two lines': (v) => { const [a, b] = half(v); return `<script>const apiKey = \`${a}\n   ${b}\`;</script>`; },
  'a CSS variable': (v) => `<style>:root{--api-key: "${v}"}</style>`,
};

test('MUST REFUSE: every key that shows what it is, in every place, inside normal page code', () => {
  const missed = [];
  let n = 0;
  for (const [shape, value] of Object.entries(SHAPES)) {
    for (const [place, put] of Object.entries(PLACES)) {
      n += 1;
      if (!codeHasSecret(inside(put(value)))) missed.push(`${shape} in ${place}`);
      if (!codeHasSecret(put(value))) missed.push(`${shape} in ${place}, alone`);
    }
  }
  assert.deepEqual(missed, []);
  assert.equal(n, 27 * 22);
});

test('MUST REFUSE: a value that looks like nothing, beside a name that says it is a key', () => {
  const missed = [];
  let n = 0;
  for (const [shape, value] of Object.entries(OPAQUE)) {
    for (const [place, put] of Object.entries(NAMED)) {
      n += 1;
      if (!codeHasSecret(inside(put(value)))) missed.push(`${shape} as ${place}`);
    }
  }
  assert.deepEqual(missed, []);
  assert.equal(n, 7 * 36);
});

test('MUST REFUSE: every secret name with a quoted value', () => {
  const v = OPAQUE['32 mixed characters'];
  for (const name of ['token', 'authToken', 'auth_token', 'refreshToken', 'idToken', 'csrf_token', 'tokenId', 'jwt', 'bearer', 'secret', 'client_secret',
    'webhookSecret', 'apiKey', 'api_key', 'API-KEY', 'apiSecret', 'secretAccessKey', 'accessKey', 'privateKey', 'private_key', 'signingKey', 'encryptionKey',
    'password', 'passwd', 'pwd', 'passphrase', 'credential', 'credentials', 'authorization', 'Proxy-Authorization', 'hmac', 'signature', 'auth',
    'sessionId', 'session_token', 'session', 'cookie', 'stripeKey', 'GHL_KEY', 'openaiKey', 'geminiKey']) {
    assert.equal(codeHasSecret(`cfg = {"${name}": "${v}"}`), true, `JSON ${name}`);
    assert.equal(codeHasSecret(`cfg['${name}'] = '${v}';`), true, `bracket ${name}`);
  }
  assert.equal(codeHasSecret(`const KEY = "${v}";`), true, 'a constant named KEY');
});

test('MUST REFUSE: a real session or token inside a document.cookie assignment', () => {
  for (const v of [OPAQUE['32 mixed characters'], OPAQUE['40 hex characters'], OPAQUE['a UUID'], JWT]) {
    for (const name of ['session', 'auth_token', 'sid', 'x']) {
      assert.equal(codeHasSecret(`document.cookie = "${name}=${v}; path=/; secure";`), true, `${name}=${v.length} characters`);
    }
  }
});

test('MUST REFUSE: a password, also a short one', () => {
  for (const code of [
    'const password = "Summer2026!";', "login({user:'admin',password:'hunter2'})", 'if (password === "Open2026") show();',
    '// admin password: Summer2026!', '<!-- password: hunter22 -->', '<p>Password: <b>Summer2026!</b></p>', '<a href="/in?user=a&password=hunter22">x</a>',
    '<input type="password" value="Summer2026!">',
  ]) assert.equal(codeHasSecret(code), true, code);
});

test('MUST REFUSE: a key in a storage address, and a label beside one', () => {
  const file = `https://firebasestorage.googleapis.com/v0/b/files/o/a.png?alt=media&token=${UUID}`;
  assert.equal(codeHasSecret(`<img src="${file}">`), false, 'control: the address itself is allowed, as it is outside code');
  assert.equal(codeHasSecret(`<img src="${file}&x=${JWT}">`), true);
  assert.equal(codeHasSecret(`<img src="${file}"><script>const apiKey="${OPAQUE['40 hex characters']}"</script>`), true);
});

// Written after the scan, to break it. Each of these got through a first version.
test('MUST REFUSE: hiding places found by attacking the scan', () => {
  const pit = SHAPES['a HighLevel private token'];
  const v = OPAQUE['40 hex characters'];
  const cases = {
    'a text inside a template': `const x = \`pit-\${"${pit.slice(4)}"}\`;`,
    'a Bearer text inside a template': `const x = \`Bearer \${"${v}"}\`;`,
    'a Bearer fallback': `h.a = "Bearer " + (window.k || "${v}");`,
    'added with +=': `var k = "pit-"; k += "${pit.slice(4)}";`,
    'joined in brackets': `var k = ("pit-") + ("${pit.slice(4)}");`,
    'joined with a tagged join': `var k = ["pit-","${pit.slice(4)}",].join\`\`;`,
    'joined over lines with spaces': `var k = [ 'pit-' ,\n '${pit.slice(4)}' ] .join( '' );`,
    'an octal escape': `var k = "\\160it-${pit.slice(4)}";`,
    'percent signs': `decodeURIComponent("%70%69%74%2D${pit.slice(4)}")`,
    'entities, twice': `{&amp;quot;token&amp;quot;:&amp;quot;${v}&amp;quot;}`,
    'Buffer.from': `Buffer.from("${b64(pit)}","base64")`,
    'a picture that carries it': `<img src="data:image/png;base64,${Buffer.concat([bytes(300), Buffer.from(` ${pit} `), bytes(300)]).toString('base64')}">`,
    'a zero-width character': `apiKey="${v.slice(0, 9)}\u200b${v.slice(9)}"`,
    'a line-break tag': `<p>${pit.slice(0, 20)}<br>${pit.slice(20)}</p>`,
    'a value object': `{"apiKey":{"value":"${v}"}}`,
    'defineProperty': `Object.defineProperty(w,'apiKey',{value:"${v}"})`,
    'a name and value pair': `[{"name":"apiKey","value":"${v}"}]`,
    'a value and name pair': `[{value:"${v}",name:"apiKey"}]`,
    'attributes without quotes': `<meta name=api-key content=${v}>`,
    'a table': `<tr><td>API key</td><td>${v}</td></tr>`,
    'a definition list': `<dt>Secret</dt><dd>${v}</dd>`,
    'a label and a field': `<label>API key</label><input value="${v}">`,
    'a comment with a dash': `// token - ${v}`,
    'a comment with brackets': `// api key (${v})`,
    'a comment over lines': `/*\n * secret\n * ${v}\n */`,
    'a comment, value first': `// ${v} is the api key`,
    'a command with a login': `<!-- curl -u admin:${v} https://api.example.com -->`,
    'a storage account key': `AccountKey=${b64(bytes(48))};EndpointSuffix=x`,
    'a Gemini key in its address': `https://generativelanguage.googleapis.com/v1/models?key=${'AI'}za${pick(B62, 35)}`,
    'a password question': 'if (prompt("Password?") === "Tiger99x") show();',
    'a password in a switch': 'switch(password){case "Tiger99x": show();}',
    'a short name': '{user:"admin",pass:"Summer2026!"}',
    'another short name': 'const adminPw = "Summer2026!";',
  };
  assert.deepEqual(Object.entries(cases).filter(([, code]) => !codeHasSecret(code)).map(([name]) => name), []);
});

test('MUST REFUSE: 400 random keys of each length under a plain name', () => {
  const missed = [];
  for (const [set, alphabet] of Object.entries({ hex: HEX, base36: B36, base62: B62 })) {
    for (const length of [20, 24, 32, 40, 64]) {
      for (let i = 0; i < 400; i += 1) {
        const v = pick(alphabet, length);
        if (!/\d/.test(v) || !/[a-z]/i.test(v)) continue;
        for (const code of [`apiKey:"${v}"`, `?access_token=${v}`, `/* secret: ${v} */`]) if (!codeHasSecret(code)) missed.push(`${set} ${length}: ${code}`);
      }
    }
  }
  assert.deepEqual(missed.slice(0, 10), [], `${missed.length} missed`);
});

// A name is public only when it is public by design, and the value has the shape that goes with it.
test('MUST REFUSE: a name that only looks public', () => {
  const missed = [];
  for (const name of ['siteApiKey', 'websiteToken', 'site_access_token', 'searchApiKey', 'websiteApiKey', 'publicApiKey', 'publicToken', 'NEXT_PUBLIC_API_KEY',
    'offsiteKeyToken', 'republicToken', 'research_api_key', 'mappingApiKey', 'googleMapsToken', 'siteSecretKey']) {
    for (const [shape, v] of Object.entries(OPAQUE)) {
      for (const code of [`const ${name} = "${v}";`, `cfg = {"${name}":"${v}"}`, `<div data-x="1"></div><script>w.${name}='${v}'</script>`]) if (!codeHasSecret(code)) missed.push(`${name}: ${shape}`);
    }
  }
  assert.deepEqual(missed, []);
});

test('MUST REFUSE: a public name with a value that has another shape', () => {
  const opaque = OPAQUE['32 mixed characters'];
  for (const name of ['recaptchaSiteKey', 'siteKey', 'stripePublishableKey', 'NEXT_PUBLIC_KEY']) assert.equal(codeHasSecret(`const ${name} = "${opaque}";`), true, name);
  assert.equal(codeHasSecret(`const googleMapsApiKey = "${opaque}";`), true, 'a map key that is not a Google browser key');
  assert.equal(codeHasSecret(`const apiKey = "${'AI'}za${pick(B62, 35)}";`), true, 'a Google key with no word about maps');
  assert.equal(codeHasSecret(`const recaptchaSecret = "6L${pick(B62, 38)}";`), true, 'the secret half of reCAPTCHA has the same shape');
  assert.equal(codeHasSecret(`const turnstileSecretKey = "0x4${pick(B62, 32)}";`), true, 'the secret half of Turnstile too');
  assert.equal(codeHasSecret(`const stripeSecretKey = "${['pk', 'live', pick(B62, 24)].join('_')}";`), true, 'a secret name wins over a public shape');
});

test('names that are public by design are allowed, with the right shape', () => {
  const alarms = Object.entries({
    reCAPTCHA: `const recaptchaSiteKey = "6L${pick(B62, 38)}";`,
    Turnstile: `const TURNSTILE_SITE_KEY = "0x4${pick(B62, 21)}";`,
    hCaptcha: `const hcaptchaSitekey = "${UUID}";`,
    'Stripe publishable': `const stripePublishableKey = "${['pk', 'test', pick(B62, 40)].join('_')}";`,
    'Stripe under a plain name': `const cfg = {apiKey:"${['pk', 'live', pick(B62, 40)].join('_')}"};`,
    'a public key': `const vapidPublicKey = "B${pick(B62, 86)}";`,
    'a search-only key': `const algolia = {searchOnlyApiKey:"${pick(HEX, 32)}"}; const search_only_key = "${pick(HEX, 32)}";`,
    'a map key': `const cfg = {mapsApiKey:"${'AI'}za${pick(B62, 35)}", google_map_key:"${'AI'}za${pick(B62, 35)}"};`,
  }).filter(([, code]) => codeHasSecret(code)).map(([name]) => name);
  assert.deepEqual(alarms, []);
});

// One word, straight after the name. The first version judged only its length and its look, so a short key, a
// key of digits and a plain word went through. All of these were refused before page code had its own rule.
test('MUST REFUSE: one quoted word assigned to, or compared with, a secret name', () => {
  const missed = [];
  for (const v of ['Zebra7', 'tr0ub4', 'swordfish', 'Swordfish', 'letmein', 'hunter', 'mypassword', 'changeme', 'correct-horse-battery', 'my-super-secret-key', '482913', '20261223', '9081726354',
    'abcdefghijkl', 'QWERTYUIOP', 'kzxvbnmqwrtp', 'acme-live-shared', 'a1b2c3', 'Summer!', '000000']) {
    for (const put of [(x) => `const apiKey = "${x}";`, (x) => `cfg = {token:'${x}'}`, (x) => `{"client_secret":"${x}"}`, (x) => `login({user:"a",password:"${x}"})`, (x) => `if (password === "${x}") show();`,
      (x) => `if (form.access_token.value != '${x}') stop();`, (x) => `if (passwordInput.value.trim() === "${x}") show();`, (x) => `if ("${x}" === e.password) show();`, (x) => `w["access_token"] = "${x}";`, (x) => `const ADMIN_PASSWORD = \`${x}\`;`, (x) => `const accessKey = "${x.slice(0, 3)}" + "${x.slice(3)}";`]) {
      if (!codeHasSecret(put(v))) missed.push(put(v));
    }
  }
  assert.deepEqual(missed, []);
});

test('a plain `token` compared with a word of letters is a parser, and is allowed; anything else is refused', () => {
  for (const code of ['if (token === "function") next();', "while (prevToken !== 'endNumber') pop();", 'if (token.value === "static") a();', "else if (token === '--full-output') full = true;"]) assert.equal(codeHasSecret(code), false, code);
  for (const code of ['if (token === "482913") open();', 'if (token === "Zebra7") open();', 'if (token === "correct-horse-battery") open();', 'const token = "swordfish";', 'cfg = {token:"swordfish"}',
    'if (accessToken === "swordfish") open();', 'if (secret === "swordfish") open();', 'if (apiKey == "swordfish") open();']) assert.equal(codeHasSecret(code), true, code);
});

test('login forms, labels and names of things are allowed', () => {
  const cases = [
    '<input type="password" name="password" autocomplete="current-password" required>',
    '<input type="password" name="new_password" autocomplete="new-password" minlength="12">',
    '<input type="text" inputmode="numeric" autocomplete="one-time-code" name="token">',
    '<label for="password">Password</label><input id="password" type="password" placeholder="Password">',
    'errors.password = "Required";',
    'errors.password = "Obligatorio"; messages["token"] = "Abgelaufen";',
    'const labels = {email:"Email", password:"Password", password_confirmation:"Confirm"};',
    'const t = {password:"Contraseña", token:"Código"};',
    'input.type = input.type === "password" ? "text" : "password";',
    'const mode = shown ? "password" : "hidden";',
    'localStorage.getItem("auth_token");',
    'const t = localStorage.getItem("access_token") || sessionStorage.getItem("refresh_token");',
    'const fields = {token:"access_token", secret:"client_secret", apiKey:"api_key", password:"new_password"};',
    'const TOKEN_KEY = "acme_token"; const SESSION_KEY = "quiz_progress";',
    'fetch(u,{credentials:"include"}); fetch(u,{credentials:"same-origin"});',
    'if (typeof token === "undefined" || token === "null") location.href = "/login";',
    'const schema = {password:"string", token:"string", secret:"boolean"};',
    'const cfg = {apiKey:"YOUR_API_KEY", token:"<your token>", secret:"xxxxxxxxxxxx", password:"********"};',
    'const cfg = {token:"{{contact.portal_token}}", apiKey:"{{custom_values.widget_key}}", password:`${typed}`};',
    'const sel = {password:"#password", token:".token-field", secret:"input[name=secret]"};',
    'const urls = {token:"/oauth/token", password:"/password/reset"};',
    'button.textContent = open ? "Hide password" : "Show password";',
    'const strength = {password:"Weak"}; el.dataset.token = "true"; form.password.value = "";',
    '<button type="button" class="show-password" aria-label="Show password" data-token="{{contact.id}}">Show</button>',
    'el.innerHTML = "Password: " + hint; el.title = "Token: " + label;',
    'const USE_CREDENTIALS = "use-credentials"; const proxyAuthorization = "proxy-authorization"; const OPTION_RAW_PASSWORD = "rawPassword";',
    '<input type="file" accept="image/*"><script>fetch(u,{headers:{Accept:"*/*"}}); this.finishToken(types$1.dollarBraceL2); const cfg = {tokens:!1, ranges24:!0};</script>',
    'const help = {token:"pit-...", keyId:"local-mode-key", signingKeyId:"local-mode-key"};',
    '[type="password"]{letter-spacing:.1em} .password::after{content:"Required"}',
  ];
  assert.ok(cases.length >= 15);
  assert.deepEqual(cases.filter((code) => codeHasSecret(code)), []);
});

// Found by the checker (2026-12-23), each with invented values.
test('MUST REFUSE: a bot token inside an address, a login built with btoa, a password read from a field', () => {
  const key32 = `a${pick(B62, 30)}7`;
  const cases = {
    'a Telegram address': `fetch("https://api.telegram.org/bot${SHAPES['a Telegram bot token']}/sendMessage")`,
    'Basic and btoa': `x.setRequestHeader("Authorization","Basic "+btoa("api:${key32}"));`,
    'headers.set and btoa': `h.set('Authorization', 'Basic ' + btoa('api:${key32}'));`,
    'a template and btoa': `h.Authorization = \`Basic \${btoa("api:${key32}")}\`;`,
    'btoa, joined': `h.Authorization = "Basic " + btoa("api" + ":" + "${key32}");`,
    'btoa with the key as the name': `h.Authorization = "Basic " + btoa("${key32}:");`,
    'btoa, short password': 'h.Authorization = "Basic " + btoa("admin:Vip1253");',
    'btoa on its own': `const login = btoa("api:${key32}");`,
    'Buffer in place of btoa': `h.Authorization = "Basic " + Buffer.from("api:${key32}").toString("base64");`,
    'getElementById': "if (document.getElementById('password').value==='Vip1253') show();",
    'jQuery': "if ($('#password').val()=='Vip1253') show();",
    'jQuery, three signs': 'if ($("#password").val() === "Vip1253") show();',
    'querySelector': `if (document.querySelector('input[name="password"]').value === "Vip1253") show();`,
    'form.elements': "if (form.elements['password'].value.trim() === 'Vip1253') show();",
    'the first of a list': "if ($('#password')[0].value === 'Vip1253') show();",
    'an id with an ending': "if (document.getElementById('password-field').value == 'Vip1253') show();",
  };
  assert.deepEqual(Object.entries(cases).filter(([, code]) => !codeHasSecret(code)).map(([name]) => name), []);
  for (const code of ['h.Authorization = "Basic " + btoa(user + ":" + pass);', 'const css = btoa("width:100%");', "if (document.getElementById('password').value === '') warn();",
    "if ($('#password').val() === $('#password2').val()) go();", "document.getElementById('password').value = '';"]) assert.equal(codeHasSecret(code), false, code);
});

test('MUST REFUSE: a header whose name ends in key, token or secret', () => {
  const v = `${pick(B62, 52)}==`;
  const missed = [];
  for (const name of ['x-functions-key', 'X-Functions-Key', 'x-master-key', 'Ocp-Apim-Subscription-Key', 'x-acme-token', 'x-acme-secret', 'acme-key', 'key', 'functionsKey']) {
    for (const code of [`fetch(u,{headers:{"${name}":"${v}"}})`, `const headers = { 'Accept': 'application/json', '${name}': '${v}' };`]) if (!codeHasSecret(code)) missed.push(code);
    if (name.includes('-')) for (const code of [`r.setRequestHeader("${name}", "${v}");`, `h.append('${name}', '${v}');`, `// curl -H "${name}: ${v}" https://api.example.com`]) if (!codeHasSecret(code)) missed.push(code);
  }
  assert.deepEqual(missed, []);
  for (const code of [`<div data-key="field_${pick(HEX, 13)}"></div>`, ':root{--accent-key: "blue"}', '<li v-for="p in list" :key="p.id">', 'headers: {"Idempotency-Key": crypto.randomUUID(), "x-cache-key": "home-page"}',
    'const row = {key:"ArrowLeft", "sort-key":"created_at"};']) assert.equal(codeHasSecret(code), false, code);
});

// The prefixes that the public lists of secret scanners name. Each value is put together here.
const KNOWN = {
  Airtable: `${'pat'}${pick(B62, 14)}.${pick(HEX, 64)}`, Brevo: `${'xkeysib'}-${pick(HEX, 64)}-${pick(B62, 16)}`, 'Brevo SMTP': `${'xsmtpsib'}-${pick(HEX, 64)}-${pick(B62, 16)}`,
  'GitHub app': `${'gh'}s_${pick(B62, 36)}`, 'GitLab deploy': `${'gl'}dt-${pick(B62, 20)}`, 'Slack app': `${'xa'}pp-1-A${pick('0123456789ABCDEF', 10)}-${pick('0123456789', 13)}-${pick(HEX, 64)}`,
  Twilio: `${'S'}K${pick(HEX, 32)}`, 'Mailgun, new form': `${pick(HEX, 32)}-${pick(HEX, 8)}-${pick(HEX, 8)}`, Mailchimp: `${pick(HEX, 32)}-us12`, MailerSend: `${'ml'}sn.${pick(HEX, 64)}`, Resend: `${'re'}_${pick(B62, 8)}_${pick(B62, 24)}`,
  'AWS temporary': `${'AS'}IA${pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', 16)}`, 'Azure client secret': `${pick(B62, 3)}8${'Q'}~${pick(B62, 34)}`, 'DigitalOcean refresh': `${'do'}r_v1_${pick(HEX, 64)}`,
  'Shopify app': `${'shp'}ss_${pick(HEX, 32)}`, 'Square access': `${'EA'}AA${pick('EFGHKLMN', 1)}${pick(B62, 59)}`, 'Square OAuth': `${'sq0'}csp-${pick(B62, 43)}`, Shippo: `${'shippo'}_live_${pick(HEX, 40)}`,
  Databricks: `${'da'}pi${pick(HEX, 32)}`, Doppler: `${'dp'}.pt.${pick(B62, 43)}`, Grafana: `${'gl'}sa_${pick(B62, 32)}_${pick(HEX, 8)}`, Vault: `${'hv'}s.${pick(B62, 30)}`, Terraform: `${pick(B62, 14)}.${'atlas'}v1.${pick(B62, 64)}`,
  'New Relic': `${'NR'}AK-${pick('ABCDEFGHJKLMNPQRSTUVWXYZ0123456789', 27)}`, PyPI: `${'pypi'}-AgEIcHlwaS5vcmc${pick(B62, 60)}`, RubyGems: `${'rubygems'}_${pick(HEX, 48)}`, Sentry: `${'sntrys'}_${pick(B62, 40)}`, Pulumi: `${'pul'}-${pick(HEX, 40)}`,
  Planetscale: `${'pscale'}_pw_${pick(B62, 43)}`, Postman: `${'PM'}AK-${pick(HEX, 24)}-${pick(HEX, 34)}`, Typeform: `${'tf'}p_${pick(B62, 44)}`, Atlassian: `${'ATA'}TT3${pick(B62, 180)}`, Bitbucket: `${'AT'}BB${pick(B62, 32)}`,
  ClickUp: `${'pk'}_${pick('123456789', 8)}_${pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 32)}`, Asana: `2/${pick('123456789', 16)}/${pick('123456789', 16)}:${pick(HEX, 32)}`, Notion: `${'secret'}_${pick(B62, 43)}`, Linear: `${'lin'}_oauth_${pick(HEX, 64)}`,
  Pinecone: `${'pc'}sk_${pick(B62, 60)}`, LangSmith: `${'lsv2'}_pt_${pick(HEX, 32)}_${pick(HEX, 10)}`, Langfuse: `${'sk'}-lf-${UUID}`, Tavily: `${'tv'}ly-${pick(B62, 32)}`, Firecrawl: `${'fc'}-${pick(HEX, 32)}`, Apify: `${'apify'}_api_${pick(B62, 36)}`,
  Zoho: `1000.${pick(HEX, 32)}.${pick(HEX, 32)}`, Flutterwave: `${'FLWS'}ECK-${pick(HEX, 32)}-X`, EasyPost: `${'EZ'}AK${pick(B62, 54)}`, Duffel: `${'duffel'}_live_${pick(B62, 43)}`, Dropbox: `${'sl'}.B${pick(B62, 135)}`,
  'Discord bot': `${'M'}T${pick(B62, 22)}.${pick(B62, 6)}.${pick(B62, 27)}`, 'Alibaba Cloud': `${'LT'}AI${pick(B62, 20)}`, 'a Firebase server': `${'AA'}AA${pick(B62, 7)}:${pick(B62, 140)}`, 'the 1Password service account': `${'ops'}_${b64url({ signInAddress: 'x', userAuth: 1 })}${pick(B62, 40)}`,
};
test('MUST REFUSE: a key with a known prefix, with no telling name', () => {
  const missed = [];
  for (const [maker, v] of Object.entries(KNOWN)) {
    for (const place of ['a string', 'a single-quoted string in minified code', 'a line comment', 'visible text', 'two joined strings', 'a request header', 'after a font, with a comma between']) {
      if (!codeHasSecret(inside(PLACES[place](v)))) missed.push(`${maker} in ${place}`);
    }
    assert.ok(!JSON.stringify(findCodeSecret(v) ?? {}).includes(v.slice(-10)), maker);
  }
  assert.deepEqual(missed, []);
  assert.ok(Object.keys(KNOWN).length >= 50);
});

// These prefixes were refused with no further condition before the list above came. A key can be letters only.
test('MUST REFUSE: a known prefix with a value of letters only', () => {
  const LETTERS = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const rows = [['hf', '_', 34], ['api', '_org_', 34], ['ntn', '_', 20], ['lin', '_api_', 20], ['sb', '_secret_', 20], ['sbp', '_', 20], ['dop', '_v1_', 20], ['sq0', 'atp-', 20], ['sq0', 'csp-', 20],
    ['GOC', 'SPX-', 20], ['fig', 'd_', 20], ['PM', 'AK-', 20], ['gs', 'k_', 20], ['r', '8_', 20], ['xa', 'i-', 20], ['pp', 'lx-', 20], ['psc', 'ale_tkn_', 20],
    ['sk', '_live_', 6], ['sk', '_test_', 6], ['rk', '_live_', 6], ['rk', '_test_', 6], ['sk', '-ant-', 16], ['sk', '-proj-', 16], ['sk', '-or-', 16], ['sk', '-svcacct-', 16], ['sk', '-admin-', 16],
    ['gh', 'p_', 20], ['gh', 'o_', 20], ['gh', 'u_', 20], ['gh', 's_', 20], ['gh', 'r_', 20], ['github', '_pat_', 20], ['gl', 'pat-', 16], ['xo', 'xb-', 10], ['xo', 'xp-', 10], ['xo', 'xa-', 10], ['xo', 'xr-', 10], ['xo', 'xs-', 10],
    ['shp', 'at_', 16], ['shp', 'ca_', 16], ['shp', 'pa_', 16], ['shp', 'ss_', 16], ['np', 'm_', 30], ['ya', '29.', 20], ['wh', 'sec_', 16]];
  const missed = [];
  for (const [a, b, n] of rows) {
    for (const v of [pick(LETTERS, n), 'swordfishes'.repeat(4).slice(0, n), pick('0123456789', n)]) {
      for (const place of ['a string', 'a line comment', 'visible text']) if (!codeHasSecret(inside(PLACES[place](`${a}${b}${v}`)))) missed.push(`${a}${b} in ${place}`);
    }
  }
  const upper = pick('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 16);
  for (const v of [`${'AK'}IA${upper}`, `${'AS'}IA${upper}`, `${'pi'}t-${'abcdef'.repeat(4)}`, ['SG', pick(LETTERS, 22), pick(LETTERS, 43)].join('.'), `12345678:${'AA'}${pick(LETTERS, 33)}`]) if (!codeHasSecret(`const a = "${v}";`)) missed.push(v.slice(0, 5));
  assert.deepEqual(missed, []);
});

test('what a browser must hold by design is allowed, and the same key elsewhere is not', () => {
  const AIza = () => `${'AI'}za${pick(B62, 35)}`;
  const mapbox = (first, claims) => [first, b64url(claims), pick(B62, 22)].join('.');
  const publicMapbox = mapbox('pk', { u: 'someone', a: `ck${pick(B36, 23)}` });
  const firebase = (extra) => `const firebaseConfig = {\n  apiKey: "${AIza()}",\n  ${extra}\n  appId: "1:123456789012:web:${pick(HEX, 22)}"\n};`;
  const form = (action, value = UUID) => `<form action="${action}" method="POST"><input type="hidden" name="access_key" value="${value}"><input name="email"></form>`;
  const web3 = 'https://api.web3forms.com/submit';
  const allowed = {
    'a Mapbox public token': `mapboxgl.accessToken = '${publicMapbox}';`,
    'a Mapbox style address': `<img src="https://api.mapbox.com/styles/v1/x/static/0,0,1/300x200?access_token=${publicMapbox}">`,
    'a Firebase config with authDomain': firebase('authDomain: "acme.firebaseapp.com",'),
    'a Firebase config with its own login domain': firebase('authDomain: "login.example.com", projectId: "acme",'),
    'a Firebase config as JSON': `<script type="application/json">{"projectId":"acme","messagingSenderId":"123456789012","apiKey":"${AIza()}"}</script>`,
    'a Firebase config inside a string of JSON': `const c = JSON.parse("{\\"apiKey\\":\\"${AIza()}\\",\\"authDomain\\":\\"acme.firebaseapp.com\\"}");`,
    'a web3forms form': form(web3),
    'a web3forms form, value first': `<form method="POST" action='${web3}'><input value="${UUID}" name="access_key" type="hidden"></form>`,
  };
  assert.deepEqual(Object.entries(allowed).filter(([, code]) => codeHasSecret(code)).map(([name]) => name), []);
  const refused = {
    'a Mapbox secret token': `mapboxgl.accessToken = '${mapbox('sk', { u: 'someone', a: `ck${pick(B36, 23)}` })}';`,
    'a JWT that starts with pk.': `const t = 'pk.${JWT}';`,
    'a pk. token with other claims': `const t = '${mapbox('pk', { sub: 'someone', exp: 12 })}';`,
    'a Google key with nothing of Firebase beside it': `const cfg = {apiKey:"${AIza()}"};`,
    'a Google key in the object before the Firebase one': `const a = {apiKey:"${AIza()}"}, b = {projectId:"acme"};`,
    'a key under another name beside a projectId': `const cfg = {geminiKey:"${AIza()}",projectId:"acme",appId:"1:2:web:3"};`,
    'a key under another name inside a Firebase config': firebase(`authDomain: "acme.firebaseapp.com", geminiApiKey: "${AIza()}",`),
    'a key beside a projectId and no more': `const cfg = {apiKey:"${AIza()}",projectId:"acme"};`,
    'a key beside a projectId that is a variable': `const cfg = {apiKey:"${AIza()}",projectId:id,appId:"1:2:web:3"};`,
    'a key beside a login domain of another maker': `const cfg = {apiKey:"${AIza()}",authDomain:"acme.example.com"};`,
    'an AI address beside a real Firebase config': `${firebase('authDomain: "acme.firebaseapp.com",')}\nfetch("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=${AIza()}");`,
    'a Firebase key that is used for the AI address': `${firebase('authDomain: "acme.firebaseapp.com",')}\nfetch("https://generativelanguage.googleapis.com/v1beta/models/x:generateContent?key=" + firebaseConfig.apiKey);`,
    'another key inside a Firebase config': firebase(`projectId: "acme", clientSecret: "${OPAQUE['32 mixed characters']}",`),
    'an access_key in a form that posts elsewhere': form('https://api.example.com/submit'),
    'an access_key of another shape in a web3forms form': form(web3, OPAQUE['32 mixed characters']),
    'an access_key beside a web3forms form': `${form(web3)}<script>const access_key = "${UUID}";</script>`,
    'an Algolia key under apiKey': `algoliasearch({appId:"X",apiKey:"${pick(HEX, 32)}"});`,
  };
  assert.deepEqual(Object.entries(refused).filter(([, code]) => !codeHasSecret(code)).map(([name]) => name), []);
  assert.match(findCodeSecret(refused['an Algolia key under apiKey']).change, /searchOnlyApiKey/);
});

test('encoded JSON is opened: a drawing in it is allowed, a login in it is not', () => {
  const drawing = JSON.stringify({ v: '5.7.4', nm: 'Anim', layers: [{ nm: 'Layer', ks: { o: { a: 0, k: 100 } } }] });
  for (const put of [(v) => `JSON.parse(atob("${v}"))`, (v) => `<div data-src="data:application/json;base64,${v}"></div>`, (v) => `<div data-config="${v}"></div>`]) {
    assert.equal(codeHasSecret(put(b64(drawing))), false);
    assert.equal(codeHasSecret(put(b64(JSON.stringify({ apiKey: OPAQUE['40 hex characters'], layers: [] })))), true);
    assert.equal(codeHasSecret(put(b64(JSON.stringify({ sub: 'someone', exp: 1767200460 })))), put('').includes('data:') ? false : true, 'the claims of a login, cut from its token');
  }
});

test('MUST REFUSE: encoded login data over several lines, with no quotes, or in either alphabet', () => {
  const wrap = (v, n) => v.match(new RegExp(`.{1,${n}}`, 'g')).join('\n');
  // The claim stands after the first characters + and /, so a reading that stops there does not see it.
  const both = { description: '\u00fb\u00ff\u00fe\u00fb\u00ef\u00be~~~???>>>', more: '>>>???~~~'.repeat(4), exp: 1767200460, sub: 'someone' };
  const encoded = Buffer.from(JSON.stringify(both), 'latin1').toString('base64');
  assert.match(encoded.slice(0, 80), /[+/]/);
  const url = encoded.replace(/\+/g, '-').replace(/\//g, '_');
  const missed = [];
  for (const [name, v] of Object.entries({ 'plus and slash': encoded, 'minus and low line': url, 'in lines of 76': wrap(encoded, 76), 'in lines of 20': wrap(encoded, 20), 'cut off': encoded.slice(0, 90), 'cut off, in lines': wrap(encoded.slice(0, 90), 40) })) {
    for (const [where, put] of Object.entries({ 'in quotes': (t) => `const s = \`${t}\`;`, 'in a comment': (t) => `/* ${t} */`, 'in text': (t) => `<pre>${t}</pre>`, 'in an attribute': (t) => `<div data-x=${t}></div>`, 'with an indent': (t) => `<pre>\n    ${t.replace(/\n/g, '\r\n    ')}\n</pre>` })) {
      if (!codeHasSecret(inside(put(v)))) missed.push(`${name}, ${where}`);
    }
  }
  assert.deepEqual(missed, []);
  // The same places with a drawing, which parses and holds no login.
  const drawing = b64(JSON.stringify({ v: '5.7.4', nm: 'Anim ~~~???>>>', layers: [{ nm: 'Layer', ks: { o: { a: 0, k: 100 } } }] }));
  for (const code of [`const s = \`${wrap(drawing, 40)}\`;`, `<pre>${wrap(drawing, 40)}</pre>`, `/* ${drawing} */`, `<pre>${drawing}\nA drawing</pre>`]) assert.equal(codeHasSecret(code), false, code);
});

test('MUST REFUSE: an app password in groups of four', () => {
  const groups = (n, alphabet = 'abcdefghijklmnopqrstuvwxyz') => Array.from({ length: n }, () => pick(alphabet, 4)).join(' ');
  const cases = {
    'Email.send': `Email.send({Host:"smtp.gmail.com",Username:"a",Password:"${groups(4)}",To:"b"});`,
    'the example of the review': 'Email.send({Host:"smtp.gmail.com",Password:"abcd efgh ijkl mnop"})',
    'SMTP_PASS': `const SMTP_PASS = '${groups(4)}';`,
    'WordPress, six groups': `const app_password = "${groups(6, B62)}";`,
    'an input': `<input type="hidden" name="password" value="${groups(4)}">`,
    'btoa': `h.Authorization = 'Basic ' + btoa('admin:${groups(6, B62)}');`,
    'btoa, four groups of letters, no Basic': `const login = btoa("admin:${groups(4)}");`,
    'Buffer': `h.Authorization = "Basic " + Buffer.from("admin:${groups(6, B62)}").toString("base64");`,
  };
  assert.deepEqual(Object.entries(cases).filter(([, code]) => !codeHasSecret(code)).map(([name]) => name), []);
  for (const code of ['const labels = {password: "Must have at least eight characters"};', 'password: "Type your code here now please all"', 'password: "Your new password"', 'const title = "Must have some text";', 'btoa("note: some text that is long")']) {
    assert.equal(codeHasSecret(code), false, code);
  }
});

test('MUST REFUSE: a Meta app key and an old Grafana key, with and without a name', () => {
  const meta = `${pick('123456789', 15)}|${pick(B62, 27)}`;
  const letters = `${pick('123456789', 16)}|${'swordfishes'.repeat(3).slice(0, 27)}`;
  const grafana = b64(JSON.stringify({ k: pick(B62, 32), n: 'dashboard', id: 1 }));
  assert.ok(grafana.startsWith('eyJrIjoi'));
  const missed = [];
  for (const [name, v] of Object.entries({ meta, letters, grafana, 'grafana, cut off': grafana.slice(0, 50) })) {
    for (const code of [`$.ajax({url:u,data:"access_token=${v}"});`, `const a = "${v}";`, `// ${v}`, `<p>${v}</p>`, `fetch(u + "?access_token=${encodeURIComponent(v)}&x=1")`, `{"access_token":"${v}"}`]) if (!codeHasSecret(inside(code))) missed.push(`${name}: ${code.slice(0, 30)}`);
  }
  assert.deepEqual(missed, []);
  for (const code of ['const re = /1234567890|abcdefghijklmnopqrstuvwxyz/;', 'const ids = "1767200460123|1767200460456";', 'const uuid = /^(00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;']) assert.equal(codeHasSecret(code), false, code);
});

test('MUST REFUSE: encoded login data on a line after harmless encoded data', () => {
  const harmless = b64(JSON.stringify({ v: '5.7.4', nm: 'Anim', layers: [1, 2, 3] })).replace(/=+$/, '');
  const login = b64(JSON.stringify({ sub: 'someone', exp: 1767200460 })).replace(/=+$/, '');
  const key = b64(JSON.stringify({ title: 'x', apiKey: OPAQUE['40 hex characters'] })).replace(/=+$/, '');
  for (const [name, lines] of Object.entries({ 'second line': [harmless, login], 'third line': [harmless, harmless, login], 'a key on the second line': [harmless, key], 'words between': [harmless, 'words', login], 'cut off on the second line': [harmless, login.slice(0, 40)] })) {
    for (const code of [`<pre>${lines.join('\n')}</pre>`, `/*\n${lines.join('\n')}\n*/`, `const s = \`${lines.join('\n')}\`;`]) assert.equal(codeHasSecret(code), true, name);
  }
  for (const lines of [[harmless, harmless], [harmless, 'words', harmless]]) assert.equal(codeHasSecret(`<pre>${lines.join('\n')}</pre>`), false, 'harmless lines only');
});

test('MUST REFUSE: a Firebase key on a page that loads the Gemini SDK', () => {
  const config = `const firebaseConfig = {apiKey:"${'AI'}za${pick(B62, 35)}",authDomain:"acme.firebaseapp.com",projectId:"acme"};`;
  assert.equal(codeHasSecret(config), false);
  for (const sdk of ['import { GoogleGenerativeAI } from "@google/generative-ai";', 'import * as g from "https://esm.run/@google/generative-ai";', 'import * as g from "https://esm.sh/@google/genai@1";',
    'const ai = new GoogleGenerativeAI(firebaseConfig.apiKey);', 'const ai = new GoogleGenAI({apiKey: firebaseConfig.apiKey});', 'const model = "gemini-2.5-flash";']) {
    assert.equal(codeHasSecret(`${sdk}\n${config}`), true, sdk);
    assert.equal(codeHasSecret(`${config}\n${sdk}`), true, sdk);
  }
});

test('a name such as "sort-key" with ordinary words is allowed, and with a real key it is not', () => {
  const names = ['sort-key', 'translation-key', 'cache-key', 'primary-key', 'foreign-key', 'data-key', 'partition-key', 'i18n-key', 'row-key'];
  const words = ['created_at', 'checkout.step_2.shipping_address', 'products-list-v2-homepage', 'home_page_section_2_title', 'customer_id_2024_index', 'internationalizationsettings', 'orderLineItems2026Summary', 'Last updated in 2026, newest first'];
  const alarms = [];
  for (const name of names) for (const w of words) {
    for (const code of [`{"${name}":"${w}","b":1}`, `<li ${name}="${w}">x</li>`, `const o = { '${name}': '${w}' };`, `el.setAttribute("${name}", "${w}");`, `fetch(u,{headers:{"${name}":"${w}"}})`]) if (codeHasSecret(code)) alarms.push(code);
  }
  assert.deepEqual(alarms, []);
  const missed = [];
  for (const v of [`${pick(B62, 52)}==`, pick(HEX, 40), UUID, pick('abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ', 40)]) {
    for (const code of [`{"acme-key":"${v}"}`, `{"cache-key":"${v}"}`, `fetch(u,{headers:{"x-functions-key":"${v}"}})`, `r.setRequestHeader("x-master-key", "${v}");`]) if (!codeHasSecret(code)) missed.push(code);
  }
  for (const code of ['fetch(u,{headers:{"x-master-key":"blue-horse-battery-42-staple"}})', 'r.setRequestHeader("x-functions-key", "blue-horse-battery-42-staple");']) if (!codeHasSecret(code)) missed.push(code);
  assert.deepEqual(missed, []);
});

test('the access_key of web3forms is allowed when the same code sends it there with fetch', () => {
  const send = 'fetch("https://api.web3forms.com/submit", {method:"POST", body: data})';
  const allowed = {
    'JSON in the call': `fetch("https://api.web3forms.com/submit",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({access_key:"${UUID}",name:n})});`,
    'quoted name': `const o = {"access_key": "${UUID}"};\n${send};`,
    'append': `const data = new FormData(form);\ndata.append("access_key", "${UUID}");\n${send};`,
    'a constant': `const access_key = '${UUID}';\nconst data = JSON.stringify({access_key});\n${send};`,
    'an input, sent by a script': `<form id="f"><input type="hidden" name="access_key" value="${UUID}"></form><script>const data = new FormData(f); ${send};</script>`,
  };
  assert.deepEqual(Object.entries(allowed).filter(([, code]) => codeHasSecret(code)).map(([name]) => name), []);
  const other = [8, 4, 4, 4, 12].map((n) => pick(HEX, n)).join('-');
  const form = `<form action="https://api.web3forms.com/submit" method="POST"><input type="hidden" name="access_key" value="${UUID}"></form>`;
  assert.equal(codeHasSecret(`${form}<script>${send}</script>`), false, 'a form and a call with one key');
  const refused = {
    'no call': `const o = {access_key:"${UUID}"};`,
    'the address in words only': `// see https://api.web3forms.com/submit\nconst o = {access_key:"${UUID}"};`,
    'a call to another address': `fetch("https://api.example.com/submit",{body:JSON.stringify({access_key:"${UUID}"})});`,
    'an address that only starts the same': `fetch("https://api.web3forms.com.example.com/submit",{body:JSON.stringify({access_key:"${UUID}"})});`,
    'another access_key beside it': `${allowed.append}\nfetch("https://api.example.com/x",{body:JSON.stringify({access_key:"${other}"})});`,
    'a form, a call and a foreign key': `${form}\n<script>${send};\nconst o = {access_key:"${other}"};</script>`,
    'a form, a call and a foreign key in two parts': `${form}\n<script>${send};\nconst o = {access_key:"${other.slice(0, 12)}" + "${other.slice(12)}"};</script>`,
    'another shape': `const o = {access_key:"${OPAQUE['32 mixed characters']}"}; ${send};`,
    'another name': `const o = {secret_key:"${UUID}"}; ${send};`,
  };
  assert.deepEqual(Object.entries(refused).filter(([, code]) => !codeHasSecret(code)).map(([name]) => name), []);
});

// ── nothing becomes weaker by accident ───────────────────────────────────────────────────
//
// What commit f17319e1 refused, as a fixed table: names × values in each form. One hexadecimal number for each value, one bit
// for each name, the first name on the left. A bit may become 1. A bit that becomes 0 is a decision, and is written down here.
const GRID_NAMES = ['apiKey', 'api_key', 'secret', 'client_secret', 'token', 'access_token', 'auth', 'Authorization', 'Password', 'pwd', 'smtp_pass', 'Passphrase', 'passcode', 'credentials', 'signature', 'jwt', 'cookie', 'session_id',
  'acme-key', 'functions-key', 'license-key', 'x-functions-key', 'x-master-key', 'my-sort-key'];
const GRID_VALUES = [
  'q7Zr2LmX9vBt4KsW8nHd3YpG6cJf5TaR1eUo0iVb', '9f1d2c4851ac77e03b6d5f2a8c914e07', '3b7e91c4-5d20-4f8a-9c16-e07a52d8b3f1', 'qZrLmXvBtKsWnHdYpGcJfTaReUoViQwNbM', '4929173846510273', // random
  'blue-horse-battery-42-staple', 'correct-horse-battery-staple', 'BlueHorseBattery42Staple', 'the 42nd-blue-horse-battery-staple', // pass phrases
  'Vip1253', 'swordfish', 'Summer!night', '20261223', 'Please choose one', 'created_at']; // short ones, and words
const GRID_FORMS = {
  'an object': (n, v) => `const o = {"${n}": "${v}"};`, 'an object, second field': (n, v) => `f({a: 1, '${n}': '${v}'});`, 'a value without quotes': (n, v) => `<p>${n}: ${v}</p>`, 'visible text with "is"': (n, v) => `<p>The ${n} is ${v}</p>`,
  'a line comment': (n, v) => `// ${n}: ${v}`, 'a block comment': (n, v) => `/* ${n} = ${v} */`, 'headers.append': (n, v) => `headers.append("${n}", "${v}");`, 'headers.set': (n, v) => `h.set('${n}', '${v}');`,
  'headers[…]=': (n, v) => `headers["${n}"] = "${v}";`, 'setRequestHeader': (n, v) => `x.setRequestHeader("${n}", "${v}");`, 'a headers object': (n, v) => `fetch(u, {headers: {Accept: "a", "${n}": "${v}"}});`, 'curl -H': (n, v) => `<pre>curl -H "${n}: ${v}" https://api.example.com</pre>`,
  'an attribute': (n, v) => `<div ${n}="${v}"></div>`, 'a hidden field': (n, v) => `<input type="hidden" name="${n}" value="${v}">`, 'a hidden field, value first': (n, v) => `<input value="${v}" name="${n}">`, 'an address': (n, v) => `<a href="https://x.example.com/?${n}=${v}&a=1">x</a>`,
  'a comparison': (n, v) => `if (o["${n}"] === "${v}") go();`, 'a table': (n, v) => `<tr><td>${n}</td><td>${v}</td></tr>`, 'a tag': (n, v) => `<${n}>${v}</${n}>`, 'a pair': (n, v) => `[{name: "${n}", value: "${v}"}]`, 'two joined strings': (n, v) => `o["${n}"] = "${v.slice(0, 9)}" + "${v.slice(9)}";`,
  'a default': (n, v) => `o["${n}"] = window.k || "${v}";`,
};
const GRID_REFUSED = {
  'an object': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'an object, second field': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'a value without quotes': 'fffdff fffdff fffdff 000000 000000 fffd3f 000000 000000 000000 00f800 000000 000000 000000 000000 000000',
  'visible text with "is"': 'fffdff fffdff fffdff 000000 000000 fffd3f 000000 000000 000000 00f800 000000 000000 000000 000000 000000',
  'a line comment': 'fffdff fffdff fffdff fffd3f fffd3f fffd3f 000000 fffd3f 000000 00f800 000000 00f800 00f800 000000 000000',
  'a block comment': 'fffdff fffdff fffdff fffd3f fffd3f fffd3f 000000 fffd3f 000000 00f800 000000 00f800 00f800 000000 000000',
  'headers.append': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'headers.set': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'headers[…]=': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'setRequestHeader': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'a headers object': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'curl -H': 'fffdff fffdff fffdff 000000 000000 fffd3f 000000 000000 000000 00f800 000000 000000 000000 000000 000000',
  'an attribute': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'a hidden field': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'a hidden field, value first': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'an address': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f 000000 00f800 000000 00f800 00f800 000000 000000',
  'a comparison': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a f5fd0a fdfd0a fdfd0a 000000 fdfd0a',
  'a table': 'ffff3f ffff3f ffff3f 000000 000000 000000 000000 000000 000000 000000 000000 000000 000000 000000 000000',
  'a tag': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f 000000 00f800 000000 00f800 00f800 000000 000000',
  'a pair': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
  'two joined strings': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f fdfd0a ffff3f ffff3f fdfd0a fdfd0a fdfd0a fdfd0a 000000 fdfd0a',
  'a default': 'ffffff ffffff ffffff ffff3f ffff3f ffff3f 000000 ffff3f ffff3f 00f800 000000 00f800 00f800 000000 000000',
};
test('MUST REFUSE: everything in the fixed table, name by name, value by value, form by form', () => {
  const weaker = [];
  assert.deepEqual(Object.keys(GRID_REFUSED), Object.keys(GRID_FORMS));
  for (const [form, put] of Object.entries(GRID_FORMS)) {
    GRID_REFUSED[form].split(' ').forEach((bits, v) => {
      parseInt(bits, 16).toString(2).padStart(GRID_NAMES.length, '0').split('').forEach((bit, n) => {
        if (bit === '1' && !codeHasSecret(put(GRID_NAMES[n], GRID_VALUES[v]))) weaker.push(`${form}, ${GRID_NAMES[n]}, value ${v + 1}`);
      });
    });
  }
  assert.deepEqual(weaker, []);
});

test('MUST REFUSE: a pass phrase in visible text, and beside any name that ends in -key', () => {
  const phrase = 'blue-horse-battery-42-staple';
  const cases = [`<p>Password: ${phrase}</p>`, `<p>The passphrase is ${phrase}</p>`, `<li>Passphrase = ${phrase}</li>`, `headers.append("acme-key", "${phrase}");`, `headers.set("acme-key", "${phrase}");`,
    `headers["acme-key"] = "${phrase}";`, `const o = {"acme-key": "${phrase}"};`, `r.setRequestHeader("acme-key", "${phrase}");`, `// curl -H "acme-key: ${phrase}" https://api.example.com`, `const o = {"my-sort-key": "${phrase}"};`, `fetch(u,{headers:{"x-cache-key":"${phrase}"}})`];
  assert.deepEqual(cases.filter((code) => !codeHasSecret(code)), []);
});

// ── the three false alarms, and other normal code ────────────────────────────────────────

test('bl-1526: an assignment to document.cookie is allowed', () => {
  for (const code of ['document.cookie = "consent=1; path=/"', 'x.cookie=p', 'cookie=p', "document.cookie='consent_v2=accepted_all;path=/;max-age=31536000;SameSite=Lax'",
    'document.cookie = name + "=" + encodeURIComponent(value) + "; expires=" + d.toUTCString() + "; path=/";',
    'document.cookie = `visitor_seen=${Date.now()}; path=/`;', 'var m = document.cookie.match(/(^| )consent=([^;]+)/);']) {
    assert.equal(codeHasSecret(code), false, code);
    assert.equal(containsSecrets({ edits: [{ op: 'page', trackingCode: { headerCode: `<script>${code}</script>` } }] }), false, code);
  }
});

test('bl-1538: a comment that reads like "token: from the email link" is allowed', () => {
  for (const code of ['// t = the signed chat token: from the email link (?t=), checked on the server', '/* api key: see the settings page */', '<!-- password: ask the owner -->',
    '// session: one visit, cookies: none', '// token = whatever the link carries']) {
    assert.equal(codeHasSecret(code), false, code);
    assert.equal(containsSecrets({ sections: [{ extra: { customCode: { value: { rawCustomCode: `<script>\n${code}\nrun();</script>` } } } }] }), false, code);
  }
});

test('bl-1506: a font or a picture as base64 is allowed', () => {
  const nasty = `d09GMgABAAAA${pick(B62, 40)}/eyAb${pick(B62, 60)}/jwt/${pick(B62, 44)}+token/${pick(B62, 38)}==`;
  for (const code of [`@font-face{font-family:"A";src:url(data:font/woff2;base64,${nasty}) format("woff2")}`,
    `@font-face{src:url("data:application/font-woff;charset=utf-8;base64,${nasty}") format("woff")}`,
    `<img alt="" src="data:image/png;base64,${nasty}">`, `.a{background:url('data:image/svg+xml;base64,${b64('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h24v24H0z"/></svg>')}')}`]) {
    assert.equal(codeHasSecret(code), false, code.slice(0, 80));
    assert.equal(containsSecrets({ edits: [{ op: 'page', customCss: code }] }), false, code.slice(0, 80));
  }
  // 40 fonts of random bytes: a scan that only mostly works would fail here.
  for (let i = 0; i < 40; i += 1) assert.equal(codeHasSecret(`@font-face{src:url(data:font/woff2;base64,${bytes(9000).toString('base64')})}`), false, `font ${i}`);
});

test('normal page code is allowed', () => {
  const key35 = pick(B62, 35);
  const cases = {
    'the page around the keys above': NORMAL,
    'an eyebrow class': '.eyebrow-section-heading-large, .eyebrow__text-container-2{color:#111}',
    'reading a token from the address': "const token = new URLSearchParams(location.search).get('token'); const t2 = token || getStoredToken();",
    'sending a token that the code holds': "fetch(u,{credentials:'include',headers:{Authorization:'Bearer '+token,'X-CSRF-Token':csrfToken}});",
    'a template with a token': 'const h = { Authorization: `Bearer ${accessToken}`, "X-Api-Key": config.apiKeyV2Production1 };',
    'minified code': '!function(e){var t=e.token,n=e.apiKey=t.k1;e.sessionToken=n?a1.b2(t):null,e.password=e1&&t2}(window);',
    'storage names': "const SESSION_KEY = 'quiz_progress_v2', TOKEN_KEY = 'auth_token_v1'; localStorage.getItem('session_id');",
    'a login form': '<form action="/password/reset"><label for="pw1">Password:</label><input type="password" id="pw1" name="password" placeholder="Your password" autocomplete="new-password"></form>',
    'form texts': 'const text = {password:"Your password must have 8 characters", token:"This link is no longer valid", signature:"Signed in 2026 by the owner"};',
    'a cookie library': '<script src="https://cdn.jsdelivr.net/npm/js-cookie@3.0.5/dist/js.cookie.min.js"></script><script src="/lib/js-cookie/3.0.5/index.js"></script>',
    'merge fields': '<div data-token="{{contact.token_2026_link_id}}">{{custom_values.api_key_label_2026}}</div><script>const token = "{{contact.portal_token_2026_a1}}";</script>',
    'Google Tag Manager with an environment': `<script>(function(w,d,s,l,i){j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl+'&gtm_auth=${pick(B62, 22)}&gtm_preview=env-3&gtm_cookies_win=x';})(window,document,'script','dataLayer','GTM-AB12CD3');</script>`,
    'Google Analytics': "gtag('config','G-AB12CD34EF',{cookie_flags:'SameSite=None;Secure'});",
    'Meta pixel': "fbq('init','1234567890123456');fbq('track','PageView');",
    'Google Maps': `<script src="https://maps.googleapis.com/maps/api/js?key=${'AI'}za${key35}&callback=initMap"></script>`,
    'a Maps key in a constant': `const googleMapsApiKey = "${'AI'}za${key35}";`,
    'a Stripe publishable key': `const stripe = Stripe("${['pk', 'live', pick(B62, 40)].join('_')}");`,
    'a Stripe pricing table': `<stripe-pricing-table pricing-table-id="prctbl_${pick(B62, 24)}" publishable-key="${['pk', 'live', pick(B62, 40)].join('_')}"></stripe-pricing-table>`,
    'reCAPTCHA': `<div class="g-recaptcha" data-sitekey="6Lc${pick(B62, 37)}"></div><script>const recaptchaSiteKey = '6Lc${pick(B62, 37)}';</script>`,
    'Cloudflare analytics': `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${pick(HEX, 32)}"}'></script>`,
    'Cloudflare analytics, the long form': `<script defer src="https://static.cloudflareinsights.com/beacon.min.js/v1" data-cf-beacon='{"version":"2024.11.0","token":"${pick(HEX, 32)}","server_timing":{"name":{"cfEdge":true}}}'></script>`,
    'a text that ends with a name': `el.textContent = 'Your token: ' + data.items2.longPropertyName24 + ' (new)'; alert("Password:" + user2.shownPasswordHint1);`,
    'a login built at run time': "h['Authorization'] = `Basic ${btoa(user + ':' + pass)}`; h.a = `Basic ${Buffer.from(auth).toString('base64')}`;",
    'a parser': 'return e.getToken()===471156?"of":"in")}else(o&16||t.report(59,u??(o&16?"const":"destructuring")));this._beginToken(5,e),this._endToken(["<"])',
    'a comment before code': "// not required thanks to quick list\nconst oneByteTokens = new Array(24).fill(0).map((v, i) => new Token(Type.uint, i, 1));",
    'a file checksum in a comment': `// flow-typed signature: ${pick(HEX, 32)}`,
    'HubSpot form': `hbspt.forms.create({region:"na1",portalId:"1234567",formId:"${UUID}"});`,
    'a checksum': `<script src="https://x.example/a.js" integrity="sha384-${pick(B62, 30)}/${pick(B62, 32)}" crossorigin="anonymous"></script>`,
    'an SVG path': '<svg viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2z"/></svg>',
    'words about security': '<p>We never share your password or session. Bearer authentication is explained in our docs. Secret: be kind.</p>',
    'a file name with a hash': '<script src="/assets/token-input.3fa85f6457174562b3fc.js"></script><link href="/css/session.8f14e45fceea167a5a36.css">',
    'generated element ids': `<input type="password" name="password" id="field-${pick(B62, 24)}"><div class="token" data-id="${pick(B62, 24)}"></div>`,
    'a builder marker': '<span data-cv-token="true">{{message.body}}</span>',
    'nothing': '',
  };
  const alarms = Object.entries(cases).filter(([, code]) => codeHasSecret(code)).map(([name, code]) => `${name}: ${findCodeSecret(code).what}`);
  assert.deepEqual(alarms, []);
});

// ── where the code rule applies ──────────────────────────────────────────────────────────

test('every page-code argument uses the code rule, at any depth; every other key keeps the old rule', () => {
  const cookie = 'document.cookie = "consent=1; path=/"';
  for (const key of ['headerCode', 'footerCode', 'customCss', 'html', 'customCode', 'css', 'js', 'rawCustomCode', 'pageStyles', 'appendCss', 'appendHeaderCode',
    'appendFooterCode', 'headTrackingCode', 'bodyTrackingCode', 'trackingCodeHead', 'trackingCodeBody', 'rawHTML']) {
    assert.ok(CODE_KEYS.has(key), key);
    assert.equal(containsSecrets({ [key]: cookie }), false, key);
    assert.equal(containsSecrets({ body: { pageData: { sections: [{ extra: { [key]: cookie } }] } } }), false, `${key}, deep`);
    assert.equal(containsSecrets({ [key]: [cookie] }), false, `${key}, in a list`);
    assert.equal(containsSecrets({ [key]: `const t = "${JWT}"` }), true, `${key} with a JWT`);
    assert.equal(containsSecrets({ body: { a: [{ [key]: `const apiKey = "${OPAQUE['40 hex characters']}"` }] } }), true, `${key} with a named key, deep`);
  }
  assert.equal(containsSecrets({ customCode: { value: cookie } }), false, 'the stored shape {customCode: {value: "…"}}');
  assert.equal(containsSecrets({ customCode: { value: `const t = "${JWT}"` } }), true);
  assert.equal(containsSecrets({ customCode: { token: 'x' } }), true, 'a secret key name inside is still refused');
  for (const key of ['code', 'body', 'text', 'value', 'description', 'note', 'headerCodes', 'HTML ']) {
    assert.equal(CODE_KEYS.has(key), false, key);
    assert.equal(containsSecrets({ [key]: 'x.cookie=p' }), true, `${key} keeps the old rule`);
    assert.equal(containsSecrets({ [key]: '// token: from the email link' }), true, `${key} keeps the old rule`);
  }
});

// Our own read tools hide values as <redacted>, also `document.cookie = …` in page code. The old rule refused
// that text when it came back, by luck. Saved, it would break the client's script.
test('code copied from a tool answer, with a hidden value in it, is refused and says why', () => {
  const copied = '<script>document.cookie = <redacted> path=/";</script>';
  assert.equal(codeHasSecret(copied), true);
  const f = explainSecret({ edits: [{ trackingCode: { headerCode: copied } }] });
  assert.match(f.what, /hidden value/);
  assert.match(f.change, /original/);
  assert.equal(containsSecrets({ html: '<redacted>' }), false, 'the mark alone is judged elsewhere, as before');
});

// ── what the caller is told ──────────────────────────────────────────────────────────────

test('the finding says where and what to change, and never repeats the value', () => {
  const value = OPAQUE['32 mixed characters'];
  const named = explainSecret({ locationId: 'x', edits: [{ trackingCode: { footerCode: `<script>\nrun();\nconst apiKey = "${value}";\n</script>` } }] });
  assert.equal(named.where, 'footerCode, line 3');
  assert.match(named.change, /rename/);
  assert.match(named.change, /server/);
  const shape = explainSecret({ customCss: `/* ${SHAPES['a Stripe live key']} */` });
  assert.equal(shape.where, 'customCss, line 1');
  assert.match(shape.what, /Stripe/);
  for (const [name, v] of [...Object.entries(SHAPES), ['a named value', value]]) {
    const f = explainSecret({ html: `<p>\n<script>var apiKey = "${js(v)}"</script></p>` });
    assert.ok(f && f.where.startsWith('html') && f.what && f.change, name);
    assert.ok(!JSON.stringify(f).includes(v.slice(-12)), name);
    assert.equal(containsSecrets(f), false, `${name}: the text itself passes the scan, so nothing removes its words`);
  }
  assert.equal(explainSecret({ note: `Bearer ${value}` }), null, 'outside page code there is nothing more to say than today');
  assert.equal(explainSecret({ [JWT]: { html: 'fine' } }), null, 'a key name is never repeated');
  assert.equal(explainSecret({ html: 'fine' }), null);
});

test('no answer repeats a value, also when it stands in a key name, a selector or an attribute name', async () => {
  const values = [JWT, SHAPES['a HighLevel private token'], SHAPES['a Stripe live key'], OPAQUE['32 mixed characters'], 'swordfish'];
  for (const v of values) {
    const pieces = [v, v.slice(0, 8), v.slice(-8)];
    for (const args of [
      { [v]: { html: `const apiKey = "${v}";` } },
      { customCode: { [v]: 'x', value: `const apiKey = "${v}";` } },
      { html: `<div ${v}="1"></div><script>const apiKey = "${v}"</script>` },
      { customCss: `#${v}, [data-token="${v}"]{color:red}` },
      { customCss: `.a[data-api-key='${v}']::after{content:"${v}"}` },
      { js: `const cfg = {"${v}": 1, apiKey: "${v}"};` },
      { js: `const ${v.replace(/\W/g, '_')}_apiKey = "${v}";` },
      { edits: [{ op: 'page', trackingCode: { headerCode: `<!-- token: "${v}" --><script>const token="${v}"</script>` } }] },
      { rawHTML: `https://x.example/?token=${v}&${v}=1 <script>w.password="${v}"</script>` },
    ]) {
      assert.equal(containsSecrets(args), true, JSON.stringify(args).slice(0, 60));
      const said = JSON.stringify([explainSecret(args), await guard(async () => ({ ok: true }), args)]);
      assert.ok(!pieces.some((p) => said.includes(p)), said);
    }
  }
});

test('a large page is scanned fast, also one that is made to be slow', () => {
  const big = bytes(900_000).toString('base64');
  const cases = {
    'a 1.2 MB font': `@font-face{src:url(data:font/woff2;base64,${big})}`,
    'a 1.2 MB string': `const f="${big}"`,
    'one long word': 'a'.repeat(1_000_000),
    'spaces': `token${' '.repeat(500_000)}`,
    'open comments': '/* '.repeat(200_000),
    'closing marks only': '*/ '.repeat(400_000),
    'compared words': '"swordfis" === x; '.repeat(60_000),
    'open tags': '<a '.repeat(200_000),
    'many labels': 'token = x; '.repeat(60_000),
    'dots': 'eyJ.'.repeat(200_000),
    'data addresses': 'data:font/woff2;base64,AAAA '.repeat(30_000),
    'brackets': '["a","b",'.repeat(80_000),
    'names in tags': '<b>token</b><i>'.repeat(60_000),
    'names in one comment': `/*${' api key abc'.repeat(80_000)}*/`,
    'a name in every query': '?token=abc&'.repeat(80_000),
    'open functions': 'getToken('.repeat(100_000),
    'open attributes': 'name="token" '.repeat(70_000),
    'open quotes': `token="${'x '.repeat(300_000)}`,
  };
  // An animation as Lottie stores it, plain and encoded: base64 of JSON holds `eyJ` at every third `{"`.
  const layer = (i) => ({ ddd: 0, ind: i, ty: 4, nm: `Layer ${i}`, ks: { o: { a: 0, k: 100 }, p: { a: 1, k: [{ i: { x: 0.667, y: 1 }, o: { x: 0.333, y: 0 }, t: i, s: [100.5, i * 1.37, 0] }] } },
    shapes: [{ ty: 'gr', it: [{ ty: 'sh', ks: { a: 0, k: { i: [[0, 0], [1.5, 2.5]], o: [[0, 0], [3, 4]], v: [[1, 2], [3, 4]], c: true } } }] }] });
  const lottie = JSON.stringify({ v: '5.7.4', fr: 30, w: 500, h: 500, nm: 'Anim', assets: [], layers: Array.from({ length: 2000 }, (_, i) => layer(i)) });
  assert.ok(lottie.length > 500_000);
  Object.assign(cases, { '1 MB of eyJ': 'eyJ'.repeat(333_334), '1 MB of eyJ with dots': 'eyJeyJeyJ.'.repeat(100_000), 'a Lottie file': `const a = ${lottie};`,
    '1 MB of eyJ over lines': `${'eyJ'.repeat(25)}\n`.repeat(13_000), '1 MB of short eyJ lines': 'eyJhIjox\n'.repeat(110_000), '1 MB of encoded lines': `${b64('{"title":"Layer 12"}')}\n`.repeat(33_000), 'digits and lines': '123456789012345|'.repeat(65_000), 'words of four': `password:"${'abcd '.repeat(200_000)}"`, 'encoded data over lines, no quotes': `<pre>${b64(lottie).replace(/.{76}/g, '$&\n')}</pre>`,
    'a Lottie file in a data address': `<div data-src="data:application/json;base64,${b64(lottie)}"></div>`, 'a Lottie file in atob': `JSON.parse(atob("${b64(lottie)}"))` });
  const slow = [];
  for (const [name, code] of Object.entries(cases)) {
    const from = process.cpuUsage(); // not the clock: the machine may be busy with other work
    codeHasSecret(code);
    const used = process.cpuUsage(from);
    const ms = (used.user + used.system) / 1000;
    if (ms > 1000) slow.push(`${name}: ${Math.round(ms)} ms of CPU`);
  }
  assert.deepEqual(slow, []);
});

test('the code that Task 9 needs is in the list', () => {
  assert.equal(CODES.VERIFY_UNCLEAR, 'VERIFY_UNCLEAR');
});
