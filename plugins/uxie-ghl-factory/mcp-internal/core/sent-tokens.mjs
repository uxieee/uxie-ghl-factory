// A token that a caller sends in an argument does not come back in the answer of that call (bl-1575).
//
// Only a token that THIS call sent is hidden. A stored text that holds one is shown as it is stored: an agent reads such a text,
// changes one word and writes it back, and a hidden token would be written as "<redacted>" over the real one, with "ok".
// It is done once, over the finished answer (registerTools), so no check of a tool and no stored value ever sees the hidden form.
// It refuses nothing: errors.mjs decides about arguments, and code-secrets.mjs about page code.
import { REDACTED } from './errors.mjs';

// Tokens that show by their first letters what they are. Left out on purpose: the keys that a page shows to everybody (a Stripe pk_,
// a Google Maps AIza…), and any rule for hex digits: our ids look like that. A token starts after no letter and no digit, or
// after a space that is written as %20 or \n.
const SHAPES = new RegExp(`(?:(?<![A-Za-z0-9])|(?<=%[0-9A-Fa-f]{2}|\\\\[nrt]))(?:${[
  'pit-[0-9a-fA-F-]{20,}',                          // HighLevel, a private integration
  'AMf-[\\w-]{20,}',                                // Google sign-in: renews the login of HighLevel
  'sk-(?:proj|ant)-(?=[\\w-]{0,200}\\d)(?=[\\w-]{0,200}[A-Z])[\\w-]{16,}',   // OpenAI, Anthropic; "sk-ant-colony-guide" is the address of a page
  '[sr]k_(?:live|test)_[A-Za-z0-9]{10,}', 'whsec_[A-Za-z0-9+/=]{16,}',   // Stripe
  'github_pat_\\w{20,}', 'gh[pousr]_[A-Za-z0-9]{20,}', 'xox[abpr]-[\\w-]{10,}', // GitHub, Slack
  'SG\\.[\\w-]{16,}\\.[\\w-]{16,}', 'AKIA[0-9A-Z]{16}(?![A-Za-z0-9])',       // SendGrid, AWS
].join('|')})`, 'g');

/** The text without its tokens, for a text that is all from the caller. */
export const hideTokens = (text) => text.replace(SHAPES, REDACTED);
export const hasToken = (value) => { const text = JSON.stringify(value) ?? ''; return hideTokens(text) !== text; };

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PIECE = 16;   // a tool can cut a long text in the middle of a token: so many first letters are still the token

/** A finished answer without the tokens of `args`: as they were sent, in other capitals, in an address, or cut. Only their own letters go. */
export function hideSent(text, args) {
  const sent = new Set([...new Set((JSON.stringify(args) ?? '').match(SHAPES))].flatMap((t) => [t, encodeURIComponent(t)]));
  if (!sent.size) return text;
  const heads = new RegExp([...new Set([...sent].map((t) => literal(t.slice(0, PIECE))))].join('|'), 'gi');
  const lengthAt = (token, at) => { let n = 0; while (n < token.length && text[at + n]?.toLowerCase() === token[n].toLowerCase()) n += 1; return n; };
  let rest = 0; let out = '';
  for (const { index } of text.matchAll(heads)) {
    if (index < rest) continue;
    out += text.slice(rest, index) + REDACTED;
    rest = index + Math.max(...[...sent].map((token) => lengthAt(token, index)));
  }
  return out + text.slice(rest);
}

const HIDDEN = 'A token is hidden in this answer. You sent it in this call. Do not copy a text from this answer into a write: read the text again first.';
/** The answer of a tool as text. When a token of the call was hidden in it, `hidden` says so: the text of the answer is not the stored one. */
export function answerWithoutSent(answer, args) {
  const text = JSON.stringify(answer, null, 2);
  const shown = hideSent(text, args);
  return shown === text ? text : hideSent(JSON.stringify({ ...answer, hidden: HIDDEN }, null, 2), args);
}
/** The same for a result that is not text yet: for a tool whose content came from a file, so the arguments do not hold it. */
export const resultWithoutSent = (answer, sent) => JSON.parse(answerWithoutSent(answer, sent));
