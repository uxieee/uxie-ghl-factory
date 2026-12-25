// bl-312: run the drawer Test of a custom webhook, then store the sample on the step.
// The test call SENDS the request. It does not store the sample. A later write of webhookResponse is kept
// (live 2026-12-25). Secret headers of the test answer are not written.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES, namesSecret, isSecretKey, isSecretShapedValue, containsSecrets } from './errors.mjs';
import { sendClassFor, sendClassWithToken, requireSendAck } from './send-class.mjs';
import { editCommitBody } from '../../skills/create-ghl-workflow/engine/edit.mjs';

const SECRET_HEADER = /^(set-cookie|authorization|cookie|token-id)$/i;
const MARK = /redacted/i;
const AUTH_SCHEME = 'bearer|basic|digest|token|negotiate|ntlm|kerberos|hawk|spnego';
const SHORT_SECRET = new RegExp(`(?:${AUTH_SCHEME})(?:\\s*[,;|/:=+.\\-_~]\\s*|\\s+|[^"'\`“”‘’\\n]{0,40})?(?:["'\`“”‘’\\s]+[^\\s"'\`“”‘’]{7,}|["'\`“”‘’][^"'\`“”‘’]{7,}["'\`“”‘’]|[^\\s"'\`“”‘’]{7,})|eyJ[\\w-]+\\.[\\w-]+|\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b`, 'i');
const SPACED_BASIC = new RegExp(`(?:${AUTH_SCHEME})(?:\\s+\\S{1,8}){2,}`, 'i');
const LABELED = /\b(?:authorization|authentication|passphrase|signing[._ -]?key|access[._ -]?key|subscription[._ -]?key|functions[._ -]?key|session|sess|cookie|token|api[._ -]?key|private[._ -]?key|secret|passwd|pwd|password|pass|auth|oauth|hmac|signature|sig|credentials?|sid|jwt|csrf|xsrf|cfid|cftoken|key|hawk|otp|totp|hotp|saml(?:response|request)?|mfa|passcode|pin|2fa|twofa|verification[._ -]?code|sms[._ -]?code|backup[._ -]?codes?|security[._ -]?code|access[._ -]?code|login[._ -]?code|auth[._ -]?code|recovery[._ -]?codes?|email[._ -]?codes?|confirm(?:ation)?[._ -]?codes?|one[._ -]?time[._ -]?codes?|reset[._ -]?codes?|activation[._ -]?codes?)\b[\s\p{P}\p{S}]*\S+/iu;
const NEARBY = /(?:pit-[0-9a-f-]{8,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]+|-----BEGIN [A-Z ]*PRIVATE KEY-----|AIza[0-9A-Za-z_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]+|xox[a-z]-|whsec_[A-Za-z0-9]+|sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|npm_[A-Za-z0-9]+|SG\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+|xapp-[A-Za-z0-9-]+|glpat-[A-Za-z0-9_-]+|shpat_[A-Za-z0-9]+|ya29\.[A-Za-z0-9._-]+)/i;
const INVISIBLE = /[\p{C}\p{M}\u2800]/gu;
const CONFUSABLE = {
  Β: 'B', β: 'b', Α: 'A', α: 'a', Ε: 'E', ε: 'e', Ι: 'I', ι: 'i', Κ: 'K', κ: 'k', Μ: 'M', Ν: 'N', Ο: 'O', ο: 'o',
  Ρ: 'P', ρ: 'p', Τ: 'T', τ: 't', Χ: 'X', χ: 'x', Υ: 'Y', υ: 'y', Ζ: 'Z', Η: 'H',
  а: 'a', А: 'A', е: 'e', Е: 'E', о: 'o', О: 'O', р: 'p', Р: 'P', с: 'c', С: 'C', у: 'y', У: 'Y', х: 'x', Х: 'X',
  і: 'i', І: 'I', ѕ: 's', Ѕ: 'S', ј: 'j', Ј: 'J', ԁ: 'd', ɡ: 'g', һ: 'h', ӏ: 'l',
  В: 'B', в: 'b', Т: 'T', т: 't', К: 'K', к: 'k', М: 'M', м: 'm', Н: 'H', н: 'n', З: 'Z', з: 'z',
  Г: 'R', г: 'r',
};
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', numsp: ' ',
  tab: '\t', newline: '\n', zwj: '', zwnj: '', sol: '/', colon: ':', plus: '+', ldquo: '“', rdquo: '”',
  lsquo: '‘', rsquo: '’', grave: '`', comma: ',', semi: ';', verbar: '|',
};

const decoded = (value) => {
  let text = value;
  for (let i = 0; i < 3; i += 1) {
    try {
      const next = decodeURIComponent(text);
      if (next === text) break;
      text = next;
    } catch { break; }
  }
  return text;
};

const htmlDecoded = (value) => value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (all, body) => {
  if (body[0] === '#') {
    const n = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : Number(body.slice(1));
    return Number.isFinite(n) ? String.fromCharCode(n) : all;
  }
  return NAMED[body.toLowerCase()] ?? ' ';
});

const folded = (value) => [...value].map((ch) => CONFUSABLE[ch] ?? ch).join('');

const unfolded = (value) => {
  let text = value;
  for (let i = 0; i < 4; i += 1) {
    const next = folded(decoded(htmlDecoded(text)).replace(INVISIBLE, '').normalize('NFKC'));
    if (next === text) break;
    text = next;
  }
  return text;
};

const secretText = (value) => {
  const text = leet(value.replace(INVISIBLE, '').replace(/[\p{Z}]/gu, ' ').trim());
  const plain = text.replace(/[\p{P}\p{S}]/gu, '');
  const glued = plain.replace(/\s+/g, '');
  const gluedSafe = plain.replace(/\b(?:monkey|turkey|donkey|hockey|jockey|keyword|keywords|keyboard|keynote|passenger|passengers|passage|passport|author|authors|authority|signature|signatures|signal|signals|decoded|encoded|decode|encode|barcode|unicode|business|businesses|success|message|status|ready|pending|please|this|that|sign|keys?|here|now|are|is|was|were|the)\b/gi, ' ').replace(/\s+/g, '');
  const labeledHit = (sample) => {
    const compactSample = sample.replace(/[^A-Za-z0-9]/g, '');
    if (ordinaryOnly(compactSample) || ordinaryStem(compactSample)) return false;
    if (/^signatures?\s+(?:(?:is|was|are|were|equals?|of|value|values|for|with|to|the)\s+)*(?:required|needed|missing|present|ready|here|now)\s*$/i.test(sample.trim())) return false;
    if (!LABELED.test(sample)) return false;
    const stripped = sample.replace(/\bsignatures?\b/gi, ' ').replace(/\bkeys?\b/gi, ' ');
    const sigLeft = (piece) => {
      const hit = /\bsignatures?\b(.*)$/i.exec(piece);
      if (!hit) return false;
      let rest = hit[1].replace(/^[\s\p{P}\p{S}]+/u, '');
      rest = rest.replace(/^(?:(?:is|was|are|were|equals?|of|value|values|for|with|to|the)\b[\s\p{P}\p{S}]*)+/iu, '');
      if (!rest || /^(?:required|needed|missing|present|ready|here|now|please|this|that)\b/i.test(rest)) return false;
      const token = rest.split(/[\s\p{P}\p{S}]+/u)[0] || '';
      return token.length >= 7 || /[0-9+/=]/.test(token);
    };
    const keysLeft = (piece) => {
      const hit = /\bkeys?\b[\s\p{P}\p{S}]*(\S+)/iu.exec(piece);
      if (!hit) return false;
      const token = hit[1];
      if (ordinaryStem(token.replace(/[^A-Za-z0-9]/g, '')) || wordLike(token)) return false;
      return /[0-9+/=]/.test(token) || token.replace(/[^A-Za-z0-9]/g, '').length >= 7;
    };
    return LABELED.test(stripped) || /\bsignatures?\b\s*[:=]/i.test(sample) || /\bsignatures?\b\s+\S*[0-9+/=]/i.test(sample) || sigLeft(sample) || /\bkeys?\b\s*[:=]/i.test(sample) || keysLeft(sample);
  };
  const ordinaryNoteLeft = (sample) => sample.replace(/\b(?:monkey|turkey|donkey|hockey|jockey|keyword|keywords|keyboard|keynote|passenger|passengers|passage|passport|author|authors|authority|signature|signatures|signal|signals|decoded|encoded|decode|encode|barcode|unicode|business|businesses|success|message|status|ready|pending|please|this|that|sign|keys?|here|now|are|is|was|were|the|ok|payload|text|scan|note|data|description|list)\b/gi, ' ').replace(/[\p{P}\p{S}]/gu, ' ').trim();
  const leftoverCred = (sample) => /\b(?:signatures?|sign|keys?)\b/i.test(sample) && ordinaryNoteLeft(sample).split(/\s+/).some((token) => token.length >= 7 && !ordinaryStem(token.replace(/[^A-Za-z0-9]/g, '')) && !wordLike(token) && !/^(?:required|needed|missing|present|decoded|encoded|payload|message|description)$/i.test(token));
  if (MARK.test(text) || isSecretShapedValue(text) || SHORT_SECRET.test(text) || SPACED_BASIC.test(text) || labeledHit(text) || labeledHit(plain) || leftoverCred(text) || leftoverCred(plain) || /\bsignatures?\b(?:\s+(?:is|was|are|were|equals?|of|value|values|for|with|to|the|ready|here|now))*\s+(?!(?:required|needed|missing|present|ready|here|now|please|this|that)\b)\S{7,}/i.test(text) || /\bsignatures?\b(?:\s+(?:is|was|are|were|equals?|of|value|values|for|with|to|the|ready|here|now))*\s+(?!(?:required|needed|missing|present|ready|here|now|please|this|that)\b)\S{7,}/i.test(plain) || /(?:authorization|session|sess|cookie|token|secret|password|passwd|pwd|auth|oauth|hmac|signature|sid|jwt|csrf|xsrf|cfid|cftoken|key|hawk|pass|sig|wordpressloggedin|wordpresssec|otp|totp|hotp|saml(?:response|request)?|mfa|passcode|pin|2fa|twofa|verificationcode|smscode|backupcodes?|securitycode|accesscode|logincode|authcode|recoverycodes?|emailcodes?|confirm(?:ation)?codes?|onetimecodes?|resetcodes?|activationcodes?)[A-Za-z0-9+/=_-]{7,}/i.test(gluedSafe) || NEARBY.test(text) || containsSecrets(text)) return true;
  try { return containsSecrets(JSON.parse(text)); } catch { return false; }
};

const INNOCENT_CODE = /^(?:status|error|response|http|country|zip|postal|area|currency|language|product|state|reason|exit|return|result|sku|iso|iana)codes?\d*$/i;
const INNOCENT_WORD = /^(?:decoded|decode|encoded|encode|encoder|decoder|encoding|decoding|barcode|barcodes|unicode|unicodes|contenttype|contentlength|success|status|ready|message|business|businesses|keys|key|missing|boarding|list|here|now|this|that|please|sign|are|is|was|were|string|strings|spring|sprung|springy|single|your|specify|specified|classify|classified|identify|identified|modify|modified|notify|notified|respond|response|describe|description|create|update|delete|receive|process|complete|succeed|scan|payload|content|request|note|data|text)$/i;
const STATUS_WORD = /^(?:success|ok|error|fail|failed|pending|done|true|false|yes|no|none|null)$/i;
const SHORT_SECRET_EDGE = /^(?:(?:auth|pass|sig|key|sid|basic|pin).+|.+(?:auth|pass|sig|key|sid|basic|pin))$/i;
const INNOCENT_EDGE = /^(?:author|authors|authority|passenger|passengers|passage|passport|keyword|keywords|keyboard|keynote|signal|signals|signature|signatures|monkey|turkey|donkey|hockey|jockey)$/i;
const INNOCENT_PREFIX = /^(?:author|authors|authority|passenger|passengers|passage|passport|keyword|keywords|keyboard|keynote|signal|signals|signature|signatures|monkey|turkey|donkey|hockey|jockey)/i;
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's' };
const leet = (text) => [...String(text)].map((ch) => LEET[ch] ?? ch).join('');
const leetForms = (text) => {
  const base = String(text);
  const iForm = leet(base);
  const lForm = [...base].map((ch) => (ch === '1' ? 'l' : (LEET[ch] ?? ch))).join('');
  return [...new Set([base, iForm, lForm])];
};
const subsequence = (word, letters) => {
  let i = 0;
  for (const ch of letters) if (ch === word[i]) i += 1;
  return i === word.length;
};
const leftoverLetters = (word, letters) => {
  let i = 0;
  let extra = '';
  for (const ch of letters) {
    if (i < word.length && ch === word[i]) i += 1;
    else extra += ch;
  }
  return i === word.length ? extra : null;
};
const junkPad = (pad) => !pad || /^[x0-9]+$/.test(pad) || (pad.length >= 2 && (/^(.)\1*$/.test(pad) || new Set(pad).size <= 2));
const INNOCENT_AFFIX = /^(?:successfully|success|message|application|multipart|contenttype|contentlength|statuscodes?|errorcodes?|responsecodes?|httpcodes?|countrycodes?|zipcodes?|postalcodes?|areacodes?|currencycodes?|languagecodes?|productcodes?|statecodes?|reasoncodes?|exitcodes?|returncodes?|resultcodes?|skucodes?|isocodes?|ianacodes?|decoded|barcode|unicode|encode|text|image|audio|video|font|model|result|status)/i;
const stripInnocentAffix = (letters) => {
  let text = letters;
  for (let i = 0; i < 4; i += 1) {
    const next = text.replace(INNOCENT_AFFIX, '').replace(new RegExp(INNOCENT_AFFIX.source + '$', 'i'), '');
    if (next === text) break;
    text = next;
  }
  return text;
};
const peelInnocent = (text) => {
  let next = text;
  for (let i = 0; i < 4; i += 1) {
    const peeled = next.replace(INNOCENT_PREFIX, '').replace(/(?:monkey|turkey|donkey|hockey|jockey|keyboard|keynote|keywords?|authors?|authority|passengers?|passage|passport|signatures?|signals?)$/i, '');
    if (peeled === next) break;
    next = peeled;
  }
  return next;
};
const ORDINARY_PARTS = ['successfully', 'encoding', 'decoding', 'encoded', 'decoded', 'encode', 'decode', 'encoder', 'decoder', 'unicode', 'barcode', 'barcodes', 'passenger', 'passengers', 'boarding', 'signature', 'signatures', 'required', 'missing', 'ready', 'please', 'monkey', 'turkey', 'donkey', 'hockey', 'jockey', 'keyboard', 'keynote', 'keyword', 'keywords', 'keys', 'key', 'list', 'here', 'now', 'ok', 'this', 'that', 'payload', 'sign', 'are', 'is', 'was', 'were', 'the', 'text', 'scan', 'note', 'data', 'message', 'description', 'content', 'request', 'response', 'pass', 'string', 'strings', 'spring', 'sprung', 'single', 'your', 'specify', 'classify', 'identify', 'modify', 'notify', 'respond', 'describe', 'create', 'update', 'delete', 'receive', 'process', 'complete', 'succeed'];
const ordinaryAtom = (text) => ORDINARY_KEY.test(text) || INNOCENT_WORD.test(text) || STATUS_WORD.test(text) || INNOCENT_CODE.test(text) || ORDINARY_PARTS.includes(text);
const peelOrdinary = (word) => {
  const seen = new Set();
  const walk = (piece) => {
    if (!piece) return true;
    if (seen.has(piece)) return false;
    seen.add(piece);
    if (ordinaryAtom(piece)) return true;
    const tryStem = (stem) => {
      if (stem.length < 3) return false;
      if (walk(stem) || walk(`${stem}e`)) return true;
      if (stem.endsWith('i') && walk(`${stem.slice(0, -1)}y`)) return true;
      return stem.length >= 2 && stem[stem.length - 1] === stem[stem.length - 2] && walk(stem.slice(0, -1));
    };
    for (const suf of ['ingly', 'edly', 'ifying', 'ifies', 'ified', 'ify', 'ing', 'ies', 'ied', 'ers', 'er', 'est', 'es', 'ed', 'ly', 'ness', 'ment', 's', 'y']) {
      if (!piece.endsWith(suf) || piece.length - suf.length < 3) continue;
      if (tryStem(piece.slice(0, -suf.length))) return true;
    }
    return false;
  };
  return walk(word);
};
const ordinaryOnly = (compact) => {
  const text = String(compact).toLowerCase();
  const seen = new Set();
  const walk = (rest) => {
    if (!rest) return true;
    if (seen.has(rest)) return false;
    seen.add(rest);
    if (ORDINARY_PARTS.some((part) => rest.startsWith(part) && walk(rest.slice(part.length)))) return true;
    for (let n = rest.length; n >= 3; n -= 1) {
      const part = rest.slice(0, n);
      if ((ordinaryAtom(part) || peelOrdinary(part) || englishLike(part)) && walk(rest.slice(n))) return true;
    }
    return false;
  };
  if (!walk(text)) return false;
  if (/(?:keys?|token|secret|session|password|passwd|cookie|auth|authorization|signatures?)$/i.test(text) && !INNOCENT_WORD.test(text) && !INNOCENT_EDGE.test(text) && !/^(?:keys?|monkeykeys?|turkeykeys?|donkeykeys?|hockeykeys?|jockeykeys?|authorkeys?)$/i.test(text)) return false;
  return true;
};
const SECRET_ENGLISH = /^(?:password|passwd|pwd|pword|secret|token|cookie|session|authorization|auth|oauth|hmac|signature|jwt|csrf|xsrf|otp|totp|hotp|hawk|cfid|apikey|passcode|pin|sessionid)$/i;
const SECRET_TAIL = /(?:authorization|session|password|passwd|secret|token|cookie|passcode|signatures?)$/i;
const ENGLISH_SUFFIX = /(?:tions|sions|tion|sion|ness|ments|ment|ively|ive|ents|ent|ences|ence|ances|ance|able|ible|ous|ful|less|ity|ically|ally|ify|ize|ise|ingly|ing|edly|ers|est|ism|ist|ical|ial|ary|ory|ure|age|ship|hood|ward|wise|like|ly)$/;
const ENGLISH_PREFIX = /^(?:un|re|pre|dis|mis|non|over|under)/;
const leftoverToken = (text) => {
  const compact = String(text).replace(/[^A-Za-z]/g, '');
  if (compact.length < 5) return false;
  const lower = compact.toLowerCase();
  const alpha = 'abcdefghijklmnopqrstuvwxyz';
  const reverse = [...alpha].reverse().join('');
  if (alpha.includes(lower) || reverse.includes(lower)) return true;
  for (let i = 0; i <= lower.length - 5; i += 1) {
    const slice = lower.slice(i, i + 5);
    if (alpha.includes(slice) || reverse.includes(slice)) return true;
  }
  if (compact.length < 7) return false;
  if (/qwerty|asdfgh|zxcvbn|qazwsx|poiuyt|lkjhgf|mnbvcx/.test(lower)) return true;
  if (/^(.)\1{6,}$/.test(lower)) return true;
  return !/[aeiouy]/.test(lower);
};
const wordLike = (text) => {
  const compact = String(text).trim();
  if (!/^[A-Za-z]+$/.test(compact) || compact.length < 3 || compact.length > 24) return false;
  if (SECRET_ENGLISH.test(compact) || leftoverToken(compact) || SECRET_TAIL.test(compact) || alternatingCase(compact)) return false;
  if (/^(?:codes?|keys?|sig|auth|pass|pwd|pword|passwd|pin|sid|jwt|otp|totp|hotp|mfa|csrf|xsrf|hmac|hawk)$/i.test(compact)) return false;
  return /[aeiouy]/i.test(compact);
};
const englishLike = (text, depth = 0) => {
  const compact = String(text).toLowerCase().replace(/[^a-z]/g, '');
  if (!compact || compact.length < 5 || compact.length > 24 || depth > 3) return false;
  if (SECRET_ENGLISH.test(compact) || leftoverToken(compact) || SECRET_TAIL.test(compact)) return false;
  if (ordinaryAtom(compact)) return true;
  if (['authorization', 'session', 'password', 'secret', 'token', 'cookie', 'signature'].some((word) => leftoverLetters(word, compact) != null && compact[0] === word[0] && compact[compact.length - 1] === word[word.length - 1])) return false;
  if (!/[aeiouy]/.test(compact)) return false;
  if (ORDINARY_PARTS.some((part) => part.length >= 3 && compact.startsWith(part) && compact.length - part.length >= 4 && (ordinaryAtom(compact.slice(part.length)) || englishLike(compact.slice(part.length), depth + 1)))) return false;
  if (ENGLISH_PREFIX.test(compact) && compact.length >= 7) {
    const rest = compact.replace(ENGLISH_PREFIX, '');
    if (rest !== compact && rest.length >= 4 && (ordinaryAtom(rest) || peelOrdinary(rest) || englishLike(rest, depth + 1) || ENGLISH_SUFFIX.test(rest))) return true;
  }
  if (compact.endsWith('s') && compact.length >= 6 && englishLike(compact.slice(0, -1), depth + 1)) return true;
  if (!ENGLISH_SUFFIX.test(compact)) return false;
  const stem = compact.replace(ENGLISH_SUFFIX, '');
  return stem.length >= 3 && /[aeiouy]/.test(stem) && !leftoverToken(stem) && !/(?:abc|bcd|cde|defg|efgh)/.test(stem);
};
const ordinaryStem = (compact) => {
  const text = String(compact).toLowerCase();
  if (!text) return true;
  return ordinaryAtom(text) || peelOrdinary(text) || ordinaryOnly(text) || englishLike(text);
};
const stuffedSecret = (compact, depth = 0) => {
  if (!compact || INNOCENT_CODE.test(compact) || INNOCENT_WORD.test(compact) || INNOCENT_EDGE.test(compact) || STATUS_WORD.test(compact) || /^(?:successfully)$/i.test(compact) || /^(?:status|error|response|http|country|zip|postal|area|currency|language|product|state|reason|exit|return|result|sku|iso|iana)codes?\d*$/i.test(compact)) return false;
  if (INNOCENT_PREFIX.test(compact) && /keys?$/i.test(compact)) return false;
  if (ordinaryOnly(compact) || ordinaryStem(compact)) return false;
  const ordinaryLeft = compact.replace(/(?:successfully|decoded|encoded|encoding|decoding|decode|encode|barcode|unicode|passenger|boarding|signatures?|required|missing|ready|please|monkey|turkey|donkey|hockey|jockey|keyboard|keynote|keywords?|keys?|list|here|now|ok|this|that|payload|sign|are|is|was|were|pass|strings?|spring|single|your)/gi, '');
  if (!ordinaryLeft || /^\d+$/.test(ordinaryLeft) || INNOCENT_CODE.test(ordinaryLeft) || INNOCENT_WORD.test(ordinaryLeft) || /^(?:payload|text|scan|note|data|message|description)$/i.test(ordinaryLeft)) return false;
  const afterKeys = compact.replace(/^keys?/i, '');
  if (afterKeys !== compact && (wordLike(afterKeys) || ordinaryStem(afterKeys))) return false;
  if (/^(?:code|codes)$/i.test(ordinaryLeft) && /(?:decoded|encoded|encode|decode|barcode|unicode|http|zip|status|error|response|country|postal|area|currency|language|product|state|reason|exit|return|result|sku|iso|iana)/i.test(compact)) return false;
  const innocentStem = peelInnocent(compact);
  if (innocentStem !== compact) {
    if (!innocentStem || INNOCENT_WORD.test(innocentStem) || STATUS_WORD.test(innocentStem) || INNOCENT_CODE.test(innocentStem) || /^(?:keys?ok|keys?)$/i.test(innocentStem)) return false;
    const leftover = innocentStem.replace(/^(?:is|was|are|were)/i, '');
    if (/^(?:signature|signatures)/i.test(compact) && leftover.length >= 7 && !/^(?:required|needed|missing|present|ready|here|now|please)/i.test(leftover)) return true;
    return stuffedSecret(innocentStem, depth) || (/^(?:auth|pass|sig|key|sid|basic|pin|token|secret|code|cookie|session|pwd|pw|pword|passwd|password)$/i.test(innocentStem));
  }
  const withoutInfix = compact.replace(/(?:monkey|turkey|donkey|hockey|jockey|keyboard|keynote|keywords?|authors?|authority|passengers?|passage|passport)/gi, '');
  if (withoutInfix !== compact) {
    if (!withoutInfix || INNOCENT_WORD.test(withoutInfix) || STATUS_WORD.test(withoutInfix) || INNOCENT_CODE.test(withoutInfix) || INNOCENT_EDGE.test(withoutInfix) || /^(?:keys?ok|keys?)$/i.test(withoutInfix)) return false;
    if (/^(?:pwd|pw|pword|passwd|password|pass)$/i.test(withoutInfix)) return true;
    return stuffedSecret(withoutInfix, depth);
  }
  if (depth === 0 && compact.length > 7 && !/(?:encoded|decoded|encoding|decoding|barcode|unicode|successfully)$/i.test(compact)) {
    const wrapStem = (stem, whole = stem) => {
      const letters = String(stem).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (letters.length < 6 || INNOCENT_WORD.test(letters) || INNOCENT_CODE.test(letters) || INNOCENT_EDGE.test(letters) || STATUS_WORD.test(letters)) return false;
      return ['password', 'secret', 'cookie', 'session', 'token', 'code'].some((word) => {
        if (word === 'code' && (/(?:encode|decode|barcode|unicode)/i.test(letters) || /(?:encode|decode|barcode|unicode)/i.test(String(whole)) || /^codes?(?:is|was|are|were|ready|decoded|encoded)/i.test(letters))) return false;
        if (letters[0] !== word[0]) return false;
        return [...new Set(word)].every((ch) => letters.includes(ch)) && stuffedSecret(letters, 1);
      });
    };
    for (let i = 0; i <= compact.length; i += 1) {
      for (let j = 0; j <= compact.length; j += 1) {
        if ((i === 0 && j === 0) || i + j > compact.length - 6) continue;
        if (wrapStem(compact.slice(i, compact.length - j), compact)) return true;
      }
    }
  }
  if (depth < 2 && compact.length > 6 && !/(?:encoded|decoded|encoding|decoding|barcode|unicode|successfully)$/i.test(compact) && (stuffedSecret(compact.slice(1), depth + 1) || stuffedSecret(compact.slice(0, -1), depth + 1))) return true;
  return leetForms(compact).some((form) => {
    const raw0 = form.replace(/[^A-Za-z0-9]/g, '').toLowerCase();
    const raw = raw0.replace(/^x+/, '').replace(/x+$/, '') || raw0;
    if (SHORT_SECRET_EDGE.test(raw) && raw.length > 3 && !INNOCENT_EDGE.test(raw)) {
      const stem = peelInnocent(raw);
      if (!stem || /^(?:auth|pass|sig|key|sid|basic|pin)$/i.test(stem) || (stem !== raw && SHORT_SECRET_EDGE.test(stem) && stem.length > 3) || (stem === raw)) return true;
    }
    const junkStem = raw.replace(/(.)\1+$/, '');
    const forms = [...new Set([raw, raw0, stripInnocentAffix(raw), junkStem !== raw && junkStem.length > 4 ? junkStem : ''].filter(Boolean))];
    return forms.some((letters) => ['code', 'token', 'secret', 'password', 'cookie', 'session', 'apikey', 'otp', 'totp', 'hawk', 'jwt', 'hotp', 'sess', 'csrf', 'xsrf', 'authorization', 'oauth', 'cfid', 'hmac', 'pin', 'passcode', 'mfa', 'auth', 'pass', 'sig', 'key', 'sid', 'basic'].some((word) => {
      let from = 0;
      while (from <= letters.length - word.length) {
        const idx = letters.indexOf(word, from);
        if (idx < 0) break;
        const leftover = letters.slice(0, idx) + letters.slice(idx + word.length);
        const peeled = peelInnocent(leftover.replace(/^(?:x+|(.)\1+)/i, '').replace(/(?:x+|(.)\1+)$/i, ''));
        if (leftover.length > 0 && (junkPad(leftover) || leftover.length <= 2 || INNOCENT_EDGE.test(leftover) || INNOCENT_WORD.test(leftover) || INNOCENT_EDGE.test(peeled) || INNOCENT_WORD.test(peeled) || junkPad(peeled) || peeled.length <= 2)) return true;
        if ((word.length >= 5 || word === 'code') && (letters.startsWith(word) || letters.endsWith(word)) && leftover && !INNOCENT_WORD.test(leftover) && !INNOCENT_CODE.test(leftover) && !INNOCENT_EDGE.test(leftover) && !INNOCENT_WORD.test(letters) && !INNOCENT_CODE.test(letters)) return true;
        from = idx + 1;
      }
      const ordered = leftoverLetters(word, letters);
      const camel = /^(?:[a-z]+(?:[A-Z][a-z0-9]+)+|[A-Z][a-z]+(?:[A-Z][a-z0-9]+)*)$/.test(form);
      const bag = !camel && spells(word, letters);
      const uniqueBag = !camel && word.length > 4 && [...new Set(word)].every((ch) => letters.includes(ch));
      const bagLeft = bag ? [...letters].filter((ch, idx, all) => {
        const need = [...word].filter((part) => part === ch).length;
        const seen = all.slice(0, idx + 1).filter((part) => part === ch).length;
        return seen > need;
      }).join('') : null;
      const leftoverJunk = (extra) => extra != null && (extra.length === 0 || junkPad(extra) || extra.length <= 2 || INNOCENT_EDGE.test(extra) || INNOCENT_WORD.test(extra));
      if (ordered == null) {
        if (bag && leftoverJunk(bagLeft) && letters.length >= word.length && (letters.length === word.length || word.length > 4)) return true;
        return uniqueBag && letters[0] === word[0] && letters[letters.length - 1] === word[word.length - 1] && (letters.startsWith(word.slice(0, 2)) || letters.endsWith(word.slice(-2)));
      }
      if (!(ordered.length > 0)) return false;
      if (letters[0] === word[0] && letters[letters.length - 1] === word[word.length - 1] && (letters.startsWith(word.slice(0, 2)) || letters.endsWith(word.slice(-2)) || leftoverJunk(ordered))) return true;
      let i = 0;
      let first = -1;
      let last = -1;
      for (let p = 0; p < letters.length; p += 1) {
        if (i < word.length && letters[p] === word[i]) {
          if (first < 0) first = p;
          last = p;
          i += 1;
        }
      }
      const padBefore = letters.slice(0, first);
      const padAfter = letters.slice(last + 1);
      const density = word.length / (last - first + 1);
      if (word.length <= 3) return junkPad(padBefore) && junkPad(padAfter) && leftoverJunk(ordered);
      if (leftoverJunk(ordered) || (density >= 0.7 && letters.length <= word.length + 4)) return true;
      return junkPad(padBefore) && junkPad(padAfter) && ordered.length <= 8;
    }));
  });
};
const secretCodeName = (compact) => {
  if (!compact) return false;
  return leetForms(compact).some((form) => {
    if (INNOCENT_CODE.test(form) || INNOCENT_WORD.test(form)) return false;
    if (/^[a-z0-9]codes?(?:value|val|txt|text)?$/i.test(form)) return true;
    if (/^codes?(?:value|val|txt|text)$/i.test(form)) return true;
    return /(?:verification|sms|backup|security|access|login|auth|recovery|email|confirm(?:ation)?|one[_-]?time|reset|activation|verify|validation|validate|unlock)[_-]?codes?/i.test(form);
  });
};
const shortCodeName = (value) => {
  if (typeof value !== 'string') return false;
  if (/\s/.test(String(value))) return false;
  const compact = foldedName(value).replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[\p{P}\p{S}\s._-]+/gu, '');
  return leetForms(compact).some((form) => /^(?:[a-z0-9]?)codes?/i.test(form) && !INNOCENT_CODE.test(form) && !INNOCENT_WORD.test(form));
};
const credentialLike = (value) => typeof value === 'string' && value.replace(/\s+/g, '').length >= 7 && !/^\d{1,6}$/.test(value.trim());
const identifierKey = (name) => /^(?:[a-z]+|[A-Z]+|[A-Z][a-z]+|[a-z]+(?:[A-Z][a-z0-9]+)+|[A-Z][a-z]+(?:[A-Z][a-z0-9]+)*|[a-z0-9]+(?:_[a-z0-9]+)+)$/.test(name);
const alternatingCase = (name) => {
  const text = String(name);
  if (!/[a-z]/.test(text) || !/[A-Z]/.test(text)) return false;
  const parts = text.split(/(?=[A-Z])/).filter(Boolean);
  return parts.length >= 3 && parts.every((part) => part.length <= 2 && part.replace(/^[A-Z]+/, '').length <= 1);
};
const credKey = (name) => {
  const compact = String(name).replace(/\s+/g, '');
  if (/^\d{7,}$/.test(compact) || (codeCredential(compact) && /\d/.test(compact) && /[A-Za-z]/.test(compact))) return true;
  if (alternatingCase(compact)) return true;
  return /^[A-Za-z]{7,}$/.test(compact) && !ordinaryWord(compact) && !identifierKey(compact);
};
const alphaSecret = (value) => typeof value === 'string' && /^[A-Za-z]{7,15}$/.test(value.replace(/\s+/g, '')) && !STATUS_WORD.test(value.replace(/\s+/g, '')) && !INNOCENT_WORD.test(value.replace(/\s+/g, '')) && !ordinaryStem(value.replace(/\s+/g, '')) && !wordLike(value);
const ordinaryWord = (value) => /^[A-Za-z]+$/.test(value) && value.length < 16 && (value === value.toUpperCase() || value === value.toLowerCase() || /^[A-Z][a-z]+$/.test(value));
const codeCredential = (value) => credentialLike(value) && !ordinaryWord(value.replace(/\s+/g, ''));
const ORDINARY_KEY = /^(?:ok|message|status|nested|value|name|ch|v|text|data|result|success|error|used|true|false|note|detail|info|reason|payload|description|content|request|response)$/i;
const nameText = (value) => {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(nameText).join('');
  if (value && typeof value === 'object') {
    const keys = Object.keys(value);
    if (keys.length && keys.every((key) => /^\d+$/.test(key))) {
      return keys.sort((a, b) => Number(a) - Number(b)).map((key) => nameText(value[key])).join('');
    }
    return Object.values(value).map(nameText).join('');
  }
  return '';
};
const shortCodeLabel = (value) => shortCodeName(nameText(value));
const codePieces = (value, out = []) => {
  if (value == null || typeof value === 'boolean') return out;
  if (typeof value === 'number' && Number.isFinite(value)) {
    out.push(String(Math.trunc(Math.abs(value))));
    return out;
  }
  if (typeof value === 'string') {
    const piece = unfolded(value).replace(/\s+/g, '');
    if (piece) out.push(piece);
    return out;
  }
  if (Array.isArray(value)) {
    for (const child of value) codePieces(child, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [name, child] of Object.entries(value)) {
      const key = unfolded(String(name)).replace(/\s+/g, '');
      const childIsPiece = child == null || typeof child === 'boolean' || child === '';
      if (key && !ORDINARY_KEY.test(key) && (!/^\d{1,2}$/.test(key) || childIsPiece)) out.push(key);
      codePieces(child, out);
    }
  }
  return out;
};
const secretCodeValue = (value) => {
  if (typeof value === 'number') return String(Math.trunc(Math.abs(value))).length > 6;
  if (typeof value === 'string') {
    if (codeCredential(value)) return true;
    const compact = value.replace(/\s+/g, '');
    return /^[A-Za-z]{7,15}$/.test(compact) && !STATUS_WORD.test(compact) && !INNOCENT_WORD.test(compact) && !ordinaryStem(compact) && !wordLike(compact);
  }
  if (codeCredential(value)) return true;
  if (value && typeof value === 'object') {
    const joined = codePieces(value).join('');
    return codeCredential(joined) || /^\d{7,}$/.test(joined);
  }
  return false;
};
const flattenAll = (value, out = []) => {
  if (value == null || typeof value === 'boolean') return out;
  if (typeof value === 'string' || typeof value === 'number') {
    const piece = unfolded(String(value)).replace(/\s+/g, '');
    if (piece) out.push(piece);
    return out;
  }
  if (Array.isArray(value)) {
    for (const child of value) flattenAll(child, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [name, child] of Object.entries(value)) {
      const key = unfolded(String(name)).replace(/\s+/g, '');
      if (key) out.push(key);
      flattenAll(child, out);
    }
  }
  return out;
};
const spells = (word, letters) => {
  const have = {};
  for (const ch of letters) have[ch] = (have[ch] || 0) + 1;
  for (const ch of word) {
    if (!have[ch]) return false;
    have[ch] -= 1;
  }
  return true;
};
const INNOCENT_JOIN = /statuscodes?|errorcodes?|responsecodes?|httpcodes?|countrycodes?|zipcodes?|postalcodes?|areacodes?|currencycodes?|languagecodes?|productcodes?|statecodes?|reasoncodes?|exitcodes?|returncodes?|resultcodes?|skucodes?|isocodes?|ianacodes?/gi;
const WRAPPER_KEY = /^(?:selectedContact|isSampleRequested|loading|status|data|headers)$/i;
const wholeSecretKey = (name) => shortCodeName(name) || headerish(name);
const mediaLike = (piece) => /^(?:application|text|image|audio|video|multipart|font|message|model)\/[\w.+-]+$/i.test(piece);
const stripInnocent = (text) => text.replace(INNOCENT_JOIN, '');
const innocentPiece = (piece) => {
  const compact = piece.replace(/[^A-Za-z0-9]/g, '');
  return INNOCENT_CODE.test(compact) || /^(?:status|error|response|http|country|zip|postal|area|currency|language|product|state|reason|exit|return|result|sku|iso|iana)codes?$/i.test(compact);
};
const nodeSecret = (value) => {
  if (!value || typeof value !== 'object') return false;
  const keys = [];
  const values = [];
  const pairs = [];
  const innocentName = (name) => {
    const compact = String(name).replace(/[^A-Za-z0-9]/g, '');
    return INNOCENT_WORD.test(compact) || INNOCENT_CODE.test(compact) || INNOCENT_EDGE.test(compact) || /^(?:status|error|response|http|country|zip|postal|area|currency|language|product|state|reason|exit|return|result|sku|iso|iana)codes?$/i.test(compact);
  };
  const walk = (node) => {
    if (node == null || typeof node === 'boolean') return;
    if (typeof node === 'string' || typeof node === 'number') {
      if (typeof node === 'string' && mediaLike(node)) return;
      flattenAll(node, values);
      return;
    }
    if (Array.isArray(node)) {
      for (const child of node) walk(child);
      return;
    }
    for (const [name, child] of Object.entries(node)) {
      if (WRAPPER_KEY.test(name)) {
        if (/^(?:data|headers)$/i.test(name)) walk(child);
        continue;
      }
      const key = unfolded(String(name)).replace(/\s+/g, '');
      const fragmentValue = child == null || typeof child === 'boolean' || child === '';
      if (wholeSecretKey(key) && !fragmentValue) continue;
      if (keysLabel(key) && !fragmentValue) {
        walk(child);
        continue;
      }
      if (key && !(innocentName(key) && !fragmentValue)) keys.push(key);
      const compactKey = key.replace(/[^A-Za-z0-9]/g, '');
      if (key && typeof child === 'string' && !ORDINARY_KEY.test(compactKey) && (compactKey.length <= 8 || stuffedSecret(compactKey))) pairs.push(`${key}${child}`.replace(/[^A-Za-z0-9]/g, '').toLowerCase());
      walk(child);
    }
  };
  walk(value);
  const credBits = values.filter((piece) => {
    if (mediaLike(piece)) return false;
    const compact = piece.replace(/[^A-Za-z0-9]/g, '');
    return codeCredential(compact) || /^\d{7,}$/.test(compact) || (compact.length >= 4 && compact.length <= 6 && /[A-Za-z]/.test(compact) && /\d/.test(compact));
  });
  const fragment = (piece) => {
    const compact = piece.replace(/[^A-Za-z0-9]/g, '');
    if (keysLabel(compact) || ordinaryStem(compact)) return false;
    const lettersOnly = compact.replace(/[0-9]/g, '');
    if (compact.length > 0 && (compact.length <= 3 || (/\d/.test(compact) && lettersOnly.length <= 3))) return true;
    if (stuffedSecret(compact)) return true;
    const letters = lettersOnly.toLowerCase();
    return letters.length >= 2 && ['authorization', 'verifycode', 'vcode', 'codes', 'code', 'token', 'secret', 'password', 'apikey', 'cookie', 'session'].some((word) => word.includes(letters));
  };
  const letterForms = (piece) => {
    const compact = piece.replace(/[^A-Za-z0-9]/g, '');
    return [...new Set([
      compact.replace(/[0-9]/g, ''),
      ...leetForms(compact).map((form) => form.replace(/[0-9]/g, '')),
      compact,
    ])].map((part) => part.toLowerCase());
  };
  const names = [...keys, ...values.filter((piece) => fragment(piece) && !innocentPiece(piece))];
  const shortJoin = stripInnocent(names.filter(fragment).map((piece) => piece.replace(/[^A-Za-z0-9]/g, '').toLowerCase()).join(''));
  const letterJoin = stripInnocent(names.filter(fragment).map((piece) => piece.replace(/[^A-Za-z]/g, '').toLowerCase()).join(''));
  const letters = names.filter(fragment).flatMap(letterForms).join('');
  const pairOf = (left, right) => ([
    { left, right, concat: `${left}${right}`.replace(/[^A-Za-z0-9]/g, '').toLowerCase() },
    { left: right, right: left, concat: `${right}${left}`.replace(/[^A-Za-z0-9]/g, '').toLowerCase() },
  ]);
  const keyPairs = keys.slice(0, -1).flatMap((piece, i) => pairOf(piece, keys[i + 1]));
  const valuePairs = values.slice(0, -1).flatMap((piece, i) => pairOf(piece, values[i + 1]));
  const pairJoin = [...keyPairs, ...valuePairs, ...pairs.map((concat) => ({ left: '', right: '', concat }))];
  const words = ['authorization', 'verifycode', 'vcode', 'codes', 'code', 'token', 'secret', 'password', 'apikey', 'cookie', 'session', 'otp', 'totp', '2fa', 'twofa', 'oauth', 'cfid', 'hmac', 'hawk', 'jwt', 'hotp', 'sess', 'csrf', 'xsrf', 'mfa', 'pin', 'auth', 'key', 'sid', 'sig', 'pass', 'basic'];
  const spelled = words.some((name) => shortJoin.includes(name) || letterJoin.includes(name) || (letters.length >= name.length && spells(name, letters)))
    || pairJoin.some(({ left, right, concat }) => {
      const ordinaryPiece = (piece) => {
        const compact = String(piece).replace(/[^A-Za-z0-9]/g, '');
        return !compact || ordinaryOnly(compact) || ordinaryStem(compact) || ORDINARY_KEY.test(compact) || STATUS_WORD.test(compact) || INNOCENT_WORD.test(compact) || wordLike(String(piece).trim());
      };
      if (ordinaryStem(concat) || ordinaryOnly(concat)) return false;
      if (left && right && ordinaryPiece(left) && ordinaryPiece(right)) return false;
      return words.some((name) => (name.length >= 5 || /^(?:code|csrf|xsrf|sess|hawk|hmac|cfid|totp|mfa|otp|jwt)$/.test(name)) && (concat === name || concat.startsWith(name) || (name.length >= 5 && concat.startsWith(name.slice(0, 4)) && concat.length >= name.length + 7)))
      || (stuffedSecret(concat) && !(ORDINARY_KEY.test(left) && ORDINARY_KEY.test(right)) && ((!left && !right) || [left, right].some((piece) => {
        const compact = piece.replace(/[^A-Za-z0-9]/g, '');
        return compact && !STATUS_WORD.test(compact) && !ORDINARY_KEY.test(compact) && !INNOCENT_WORD.test(compact) && (compact.length <= 5 || fragment(piece));
      })))
      || (((!left && !right) || [left, right].some((piece) => piece.replace(/[^A-Za-z0-9]/g, '').length <= 8)) && [...Array(Math.max(0, Math.min(19, concat.length - 12))).keys()].some((n) => stuffedSecret(concat.slice(0, n + 6)) && concat.length - (n + 6) >= 7));
    });
  const leftoverCred = (piece) => {
    if (mediaLike(piece) || fragment(piece) || innocentName(piece) || innocentPiece(piece)) return false;
    const compact = piece.replace(/[^A-Za-z0-9]/g, '');
    return compact.length >= 7 || codeCredential(compact) || /^\d{7,}$/.test(compact);
  };
  const hasCred = values.some((piece) => !mediaLike(piece) && (codeCredential(piece) || /^\d{7,}$/.test(piece)))
    || keys.some((piece) => !mediaLike(piece) && credKey(piece))
    || codeCredential(credBits.join(''))
    || (spelled && (values.some(leftoverCred) || keys.some(leftoverCred)));
  return spelled && hasCred;
};
const splitCodeSecret = (value) => nodeSecret(value);
const secretCodeText = (value) => {
  const text = unfolded(String(value));
  const plain = text.replace(/[\p{P}\p{S}]/gu, '');
  for (const source of [text, plain, leet(text), leet(plain)]) {
    for (const hit of source.matchAll(/[A-Za-z][A-Za-z0-9._-]{4,40}/g)) {
      const after = source.slice(hit.index + hit[0].length).trim();
      if ((headerish(hit[0]) || secretCodeName(hit[0].replace(/[^A-Za-z0-9]/g, ''))) && after && (codeCredential(after.split(/\s+/)[0]) || secretCodeValue(Number(after.split(/\s+/)[0])))) return true;
    }
  }
  const glued = leet(text.replace(INVISIBLE, '').replace(/[\p{P}\p{S}\s]/gu, ''));
  const gluedHit = /([A-Za-z0-9]*codes?)([A-Za-z0-9+/=_-]{7,})/i.exec(glued);
  if (gluedHit && secretCodeName(gluedHit[1]) && (codeCredential(gluedHit[2]) || /^\d{7,}$/.test(gluedHit[2]))) return true;
  const shortHit = /\b((?:[A-Za-z0-9][._-]?){0,4}codes?[A-Za-z0-9._-]*)\b[\s\p{P}\p{S}]*(?:is\s+)?(\S+)/iu.exec(leet(text));
  return Boolean(shortHit && shortCodeName(shortHit[1]) && (codeCredential(shortHit[2]) || secretCodeValue(shortHit[2]) || secretCodeValue(Number(shortHit[2]))));
};
const secretValue = (value) => {
  if (value != null && typeof value === 'object') return true;
  if (typeof value !== 'string') return value != null;
  return [value, unfolded(value), folded(value)].some((text) => secretText(text) || secretCodeText(text));
};
const MEDIA = /^([\w.+-]+\/[\w.+-]+)(?:\s*;.*)?$/;
const headersOf = (raw) => Object.fromEntries(Object.entries(raw ?? {}).flatMap(([name, value]) => {
  if (!/^content-type$/i.test(name) || typeof value !== 'string' || SECRET_HEADER.test(name) || namesSecret(name)) return [];
  const media = MEDIA.exec(value.trim());
  return media && !media[1].split(/[^A-Za-z0-9]+/).some((part) => new RegExp(`^(?:${AUTH_SCHEME})$`, 'i').test(part)) && !secretValue(media[1]) && !namesSecret(media[1]) ? [[name, media[1]]] : [];
}));
const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  return value;
};
const sameStored = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const foldedName = (value) => folded(unfolded(String(value))).replace(INVISIBLE, '').trim();
const headerish = (value) => {
  if (typeof value !== 'string') return false;
  const folded = foldedName(value);
  const plainName = leet(folded).replace(/[\p{P}\p{S}]/gu, '').trim();
  const rawName = plainName.replace(/[@$]/g, '');
  const name = rawName.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
  if (!name) return false;
  const hyphen = name.replace(/[\s._]+/g, '-');
  const compact = name.replace(/[\s._-]+/g, '');
  const plainCompact = plainName.replace(/[\s._-]+/g, '');
  const unleleetCompact = folded.replace(/[\p{P}\p{S}\s._-]+/gu, '');
  const bare = compact.replace(/^x/i, '');
  if (INNOCENT_EDGE.test(compact) || INNOCENT_WORD.test(compact) || INNOCENT_CODE.test(compact) || INNOCENT_CODE.test(plainCompact) || INNOCENT_WORD.test(plainCompact) || INNOCENT_CODE.test(unleleetCompact) || INNOCENT_WORD.test(unleleetCompact) || INNOCENT_EDGE.test(unleleetCompact)) return false;
  if (ordinaryOnly(compact) || ordinaryOnly(plainCompact) || ordinaryOnly(unleleetCompact) || ordinaryStem(compact) || ordinaryStem(plainCompact) || ordinaryStem(unleleetCompact)) return false;
  const keysRest = (text) => {
    const rest = String(text).replace(/^x?keys?/i, '');
    return rest && rest !== text && (wordLike(rest) || ordinaryStem(rest));
  };
  if (keysRest(compact) || keysRest(plainCompact) || keysRest(unleleetCompact)) return false;
  if (keysLabel(name) || keysLabel(compact) || keysLabel(plainCompact) || keysLabel(unleleetCompact) || keysLabel(value)) return false;
  if (/\s/.test(rawName) && /^signatures?\s+(?:(?:is|was|are|were|equals?|of|value|values|for|with|to|the)\s+)*(?:required|needed|missing|present|ready|here|now)\s*$/i.test(rawName)) return false;
  if (/\s/.test(rawName)) {
    if (/^(?:x-)?(?:api|subscription|functions|access|private|signing|session)[ -]?keys?$/i.test(hyphen) || /^(?:x-)?(?:api|subscription|functions|access|private|signing|session)keys?$/i.test(compact)) return true;
    const words = rawName.split(/\s+/);
    if (words.every((word) => word.length <= 2) && (headerish(compact) || headerish(bare) || /^(?:csrf|xsrf|mfa|otp|totp|hotp|jwt|sess|hawk|cfid)$/i.test(compact))) return true;
    if ((stuffedSecret(plainCompact) || stuffedSecret(compact) || stuffedSecret(bare)) && !(INNOCENT_PREFIX.test(plainCompact) && /keys?$/i.test(plainCompact))) return true;
    return words.some((word, i) => {
      if (/^keys?$/i.test(word)) return words.some((next, j) => j !== i && !INNOCENT_WORD.test(next) && !INNOCENT_EDGE.test(next) && !STATUS_WORD.test(next) && !ordinaryStem(next.replace(/[^A-Za-z0-9]/g, '')) && !wordLike(next) && (next.length >= 8 || /[0-9+/=]/.test(next)));
      return headerish(word);
    });
  }
    return /^(?:pwd|pw|pword|passwd)$/i.test(compact) || leetForms(compact).some((form) => isSecretKey(form) || isSecretKey(form.replace(/^x/i, '')) || namesSecret(form) || SECRET_HEADER.test(form) || new RegExp(`^(?:${AUTH_SCHEME})$`, 'i').test(form) || /(?:key|token|secret|signature|password|passphrase|cookie|hmac|sid|jwt|sess|hawk|pass|sig|oauth|cfid|cftoken|otp|totp|hotp|mfa|pin|passcode|pwd|pword|passwd)$/i.test(form) && form.length >= 2 || /(?:session|sessionid|phpsessid|jsessionid|csrf|xsrf|hawk|oauth|cfid|cftoken|wordpressloggedin|wordpresssec|otp|totp|hotp|sess|jwt|saml|mfa|passcode|2fa|twofa|verificationcode|smscode|backupcodes?|securitycode|accesscode|logincode|authcode|recoverycodes?|emailcodes?|confirm(?:ation)?codes?|onetimecodes?|resetcodes?|activationcodes?)/i.test(form) || secretCodeName(form) || (!/[\s=]/.test(foldedName(value)) && stuffedSecret(form)) || /(?:api|subscription|functions|access|private|signing|session|goog|shopify|hub|apim|dd|azure|master|app|consumer|license|encryption|webhook|shared).*(?:key|token|signature|secret)/i.test(form)) || isSecretKey(bare) || namesSecret(name) || namesSecret(hyphen) || namesSecret(compact) || SECRET_HEADER.test(hyphen);
};
const keysName = (name) => {
  const compact = foldedName(name).replace(/[^A-Za-z0-9]/g, '');
  if (!compact || /^(?:monkeys|donkeys|turkeys|hockeys|jockeys)$/i.test(compact)) return false;
  return /^keys?\d*$/i.test(compact) || /keys\d*$/i.test(compact) || /^(?:monkey|turkey|donkey|hockey|jockey|author|authors|authority|passenger|passengers|keyboard|keynote|keywords?)keys?$/i.test(compact);
};
const keysLabel = (name) => {
  const compact = foldedName(name).replace(/[^A-Za-z0-9]/g, '');
  return keysName(name) && !/(?:api|subscription|functions|access|private|signing|session|goog|shopify|hub|apim|dd|azure|master|app|consumer|license|encryption|webhook|shared).*keys?/i.test(compact);
};
const credDeep = (value) => {
  if (typeof value === 'string') return alphaSecret(value) || codeCredential(value) || secretCodeValue(value) || credKey(value) || (/[0-9+/=]/.test(value) && value.replace(/\s+/g, '').length >= 7);
  if (typeof value === 'number') return secretCodeValue(value);
  if (Array.isArray(value)) return value.some(credDeep);
  if (value && typeof value === 'object') return Object.entries(value).some(([name, child]) => credDeep(name) || credDeep(child));
  return false;
};
const ordinaryPiece = (piece) => {
  const compact = String(piece).replace(/[^A-Za-z0-9]/g, '');
  return !compact || ORDINARY_KEY.test(compact) || STATUS_WORD.test(compact) || INNOCENT_WORD.test(compact) || ordinaryOnly(compact) || ordinaryStem(compact) || wordLike(compact);
};
const ordinaryValue = (value) => {
  if (value == null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return !secretCodeValue(value);
  if (typeof value === 'string') return ordinaryPiece(value);
  if (Array.isArray(value)) return value.every(ordinaryValue);
  if (value && typeof value === 'object') return Object.entries(value).every(([name, child]) => ordinaryPiece(name) && ordinaryValue(child));
  return false;
};
const keysCred = (value) => {
  if (ordinaryValue(value)) return false;
  if (credDeep(value)) return true;
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return false;
  const pieces = flattenAll(value).filter((piece) => !ordinaryPiece(piece));
  if (!pieces.length) return false;
  const joined = pieces.join('');
  return credDeep(joined) || pieces.some((piece) => credDeep(piece));
};
const secretLeftIn = (value) => {
  if (typeof value === 'string') {
    if (alternatingCase(value.replace(/\s+/g, ''))) return true;
    if (ordinaryOnly(value.replace(/[^A-Za-z0-9]/g, '')) || ordinaryStem(value.replace(/[^A-Za-z0-9]/g, ''))) return false;
    if (secretValue(value) || /\b(?:authorization|set-cookie|api[_ -]?key|token|sid|jwt|csrf|xsrf|session|sess|hawk|pass|sig|oauth|cfid|cftoken|otp|totp|hotp|saml(?:response|request)?|mfa|passcode|pin|2fa|twofa|verification[._ -]?code|sms[._ -]?code|backup[._ -]?codes?|security[._ -]?code|access[._ -]?code|login[._ -]?code|auth[._ -]?code|recovery[._ -]?codes?|email[._ -]?codes?|confirm(?:ation)?[._ -]?codes?|one[._ -]?time[._ -]?codes?|reset[._ -]?codes?|activation[._ -]?codes?)\b[\s\p{P}\p{S}]*\S+/iu.test(value) || /\b(?:authorization|set-cookie|api[_ -]?key|token|sid|jwt|csrf|xsrf|session|sess|hawk|pass|sig|oauth|cfid|cftoken|otp|totp|hotp|saml(?:response|request)?|mfa|passcode|pin|2fa|twofa|verification[._ -]?code|sms[._ -]?code|backup[._ -]?codes?|security[._ -]?code|access[._ -]?code|login[._ -]?code|auth[._ -]?code|recovery[._ -]?codes?|email[._ -]?codes?|confirm(?:ation)?[._ -]?codes?|one[._ -]?time[._ -]?codes?|reset[._ -]?codes?|activation[._ -]?codes?)\b[\s\p{P}\p{S}]*\S+/iu.test(value.replace(/[\p{P}\p{S}]/gu, ''))) return true;
    try { return secretLeftIn(JSON.parse(value)); } catch { return false; }
  }
  if (Array.isArray(value)) {
    const sibling = value.some((child) => child != null && child !== '');
    if (sibling && value.some((child) => headerish(child) || headerish(nameText(child)))) return true;
    if (splitCodeSecret(value)) return true;
    if (value.some((child) => keysName(typeof child === 'string' ? child : nameText(child))) && keysCred(value.filter((child) => !keysName(typeof child === 'string' ? child : nameText(child))))) return true;
    if (value.some(shortCodeLabel) && value.some((child) => codeCredential(typeof child === 'string' ? child : nameText(child)) || secretCodeValue(child))) return true;
    return value.some(secretLeftIn);
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value);
    const sibling = entries.some(([, child]) => child != null && child !== '');
    if (sibling && entries.some(([, child]) => headerish(child) || (typeof child === 'string' && headerish(nameText(child))))) return true;
    if (splitCodeSecret(value)) return true;
    if (entries.some(([, child]) => shortCodeLabel(child) || (typeof child === 'string' && headerish(nameText(child)))) && entries.some(([, child]) => codeCredential(typeof child === 'string' ? child : nameText(child)) || secretCodeValue(child))) return true;
    if (entries.some(([name]) => shortCodeName(name)) && entries.some(([, child]) => alphaSecret(child))) return true;
    const keyish = entries.some(([name, child]) => keysName(name) || (typeof child === 'string' && keysName(child)));
    if (keyish) {
      const pieces = entries.flatMap(([name, child]) => (WRAPPER_KEY.test(name) || (typeof child === 'string' && keysName(child)) ? [] : [child]));
      if (keysCred(pieces) || pieces.some((child) => keysCred(child))) return true;
    }
    return entries.some(([name, child]) => {
      const foldedKey = foldedName(name);
      return headerish(name) || (keysName(name) && keysCred(child)) || shortCodeLabel(name) && secretCodeValue(child) || namesSecret(foldedKey) || SECRET_HEADER.test(foldedKey) || secretValue(name) || containsSecrets(name) || credKey(foldedKey) || secretLeftIn(child);
    });
  }
  return false;
};

const answerOf = (json) => {
  if (!json || typeof json !== 'object') return {};
  const inner = json.json && typeof json.json === 'object' && json.status == null && json.data == null ? json.json : json;
  if (inner.data && typeof inner.data === 'object' && (inner.status != null || inner.headers)) return inner;
  if (inner.status != null && inner.data == null) {
    const data = Object.fromEntries(Object.entries(inner).filter(([name]) => !/^(?:status|headers)$/i.test(name)));
    return { status: inner.status, data, headers: inner.headers ?? {} };
  }
  return inner;
};

export function makeWebhookTestTools(deps) {
  const { describe, schema, guard } = deps;
  return [
    {
      name: 'test_custom_webhook',
      description: describe('test_custom_webhook',
        'Run the drawer Test of a custom webhook step, then store the sample on that step. '
        + 'The test SENDS the request for real. Without confirm it asks first and sends nothing. '
        + 'A successful test with a status below 400 is written as webhookResponse, then a separate read shows the stored sample. '
        + 'A failed test stores nothing.'),
      inputSchema: schema({
        locationId: z.string(),
        workflowId: z.string(),
        stepId: z.string(),
        contactId: z.string(),
        confirm: z.boolean().optional(),
        acknowledge: z.string().optional(),
      }),
      capabilities: [
        { method: 'GET', path: '/workflow/{loc}/{wid}' },
        { method: 'POST', path: '/workflow/{loc}/run-single-action' },
        { method: 'PUT', path: '/workflow/{loc}/{wid}' },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        const loc = encodeURIComponent(args.locationId);
        const wid = encodeURIComponent(args.workflowId);
        const gw = handlerDeps.makeGw({ loc: args.locationId, state: handlerDeps.state });
        const wf = await gw.call('GET', `/workflow/${loc}/${wid}`);
        if (!wf.ok) return fromHttp(wf.status, wf.json);
        const step = (wf.json?.workflowData?.templates ?? []).find((t) => t.id === args.stepId);
        if (!step) return fail(CODES.VALIDATION_FAILED, `no step '${args.stepId}' in this workflow`, 'Use the step id of a custom_webhook step.');
        if (step.type !== 'custom_webhook') return fail(CODES.VALIDATION_FAILED, `step '${args.stepId}' is ${step.type}, not custom_webhook`, 'Use the step id of a custom_webhook step.');
        const body = { type: 'custom_webhook', contactId: args.contactId, locationId: args.locationId, attributes: step.attributes };
        const path = `/workflow/${args.locationId}/run-single-action`;
        const sendClass = sendClassFor('POST', path, body);
        const preview = {
          workflowId: args.workflowId,
          stepId: args.stepId,
          contactId: args.contactId,
          url: step.attributes?.url ?? null,
          sends: true,
          note: 'This test SENDS the request. A successful answer is then stored on the step. The test call itself does not store the sample.',
          ...(sendClass ? { sendClass: sendClassWithToken(sendClass, { method: 'POST', path, wireBody: body }) } : {}),
        };
        if (args.confirm !== true) {
          return { ...fail(CODES.CONFIRM_REQUIRED, 'test_custom_webhook preview is ready; no request was sent.', 'Repeat with confirm:true and acknowledge set to data.sendClass.ackToken. The test SENDS the request.'), data: { preview } };
        }
        const ackRefusal = requireSendAck(args, sendClass, { method: 'POST', path, wireBody: body });
        if (ackRefusal) return ackRefusal;

        const sent = await gw.call('POST', `/workflow/${loc}/run-single-action`, body);
        if (!sent.ok) return fromHttp(sent.status, sent.json);
        const answer = answerOf(sent.json);
        const status = typeof answer.status === 'number' ? answer.status : Number.NaN;
        if (!Number.isFinite(status) || status >= 400) {
          return fail(CODES.VALIDATION_FAILED, `the webhook test answered ${Number.isFinite(status) ? status : 'no status'}; the sample was not stored`, 'Fix the webhook, then run the test again. A failed test must not be stored as a sample.');
        }

        const extras = Object.fromEntries(Object.entries(answer).filter(([name]) => !/^(?:status|data|headers)$/i.test(name)));
        if (secretLeftIn(answer.data ?? {}) || secretLeftIn(extras)) {
          return fail(CODES.VALIDATION_FAILED, 'the webhook test answered with a secret; the sample was not stored', 'Remove the secret from the webhook answer, then run the test again.');
        }

        const fresh = await gw.call('GET', `/workflow/${loc}/${wid}`);
        if (!fresh.ok) return fromHttp(fresh.status, fresh.json);
        const templates = (fresh.json?.workflowData?.templates ?? []).map((t) => (t.id !== args.stepId ? t : {
          ...t,
          attributes: {
            ...t.attributes,
            webhookResponse: {
              selectedContact: args.contactId,
              isSampleRequested: true,
              loading: false,
              status,
              data: answer.data ?? {},
              headers: headersOf(answer.headers),
            },
          },
        }));
        const commitBody = editCommitBody(fresh.json, templates, { createdSteps: [], modifiedSteps: [args.stepId], deletedSteps: [] }, gw.uid);
        const put = await gw.call('PUT', `/workflow/${loc}/${wid}`, commitBody);
        if (!put.ok) return fromHttp(put.status, put.json);
        const keptHeaders = headersOf(answer.headers);
        const wanted = { selectedContact: args.contactId, isSampleRequested: true, loading: false, status, data: answer.data ?? {}, headers: keptHeaders };
        const putSample = (put.json?.workflowData?.templates ?? []).find((t) => t.id === args.stepId)?.attributes?.webhookResponse;
        if (put.json?.workflowData && !sameStored(putSample ?? {}, wanted)) {
          return fail(CODES.VERIFY_FAILED, 'the test ran, but the write answer does not show the stored sample', 'Read the workflow again. Do not run the test a second time until the stored step is known.');
        }

        const back = await gw.call('GET', `/workflow/${loc}/${wid}`);
        if (!back.ok) return fromHttp(back.status, back.json);
        const beforeSample = (fresh.json?.workflowData?.templates ?? []).find((t) => t.id === args.stepId)?.attributes?.webhookResponse ?? {};
        const stored = (back.json?.workflowData?.templates ?? []).find((t) => t.id === args.stepId)?.attributes?.webhookResponse ?? {};
        const versionMoved = Number(back.json?.version) > Number(fresh.json?.version);
        const stampMoved = fresh.json?.updatedAt == null || back.json?.updatedAt == null || back.json.updatedAt !== fresh.json.updatedAt;
        const alreadySame = sameStored(beforeSample, wanted);
        const secretLeft = secretLeftIn(stored);
        if (!versionMoved || !stampMoved || secretLeft || (!alreadySame && sameStored(stored, beforeSample)) || stored.loading === true || stored.isSampleRequested !== true || typeof stored.status !== 'number' || stored.status >= 400 || stored.status !== status || stored.selectedContact !== args.contactId || !sameStored(stored.data ?? {}, answer.data ?? {}) || !sameStored(stored.headers ?? {}, keptHeaders)) {
          return fail(CODES.VERIFY_FAILED, 'the test ran, but a separate read does not show the stored sample', 'Read the workflow again. Do not run the test a second time until the stored step is known.');
        }
        return ok({
          workflowId: args.workflowId,
          stepId: args.stepId,
          status,
          isSampleRequested: true,
          selectedContact: args.contactId,
          data: stored.data ?? {},
          note: 'The test ran and the sample is stored. A separate read showed it.',
        });
      }),
    },
  ];
}
