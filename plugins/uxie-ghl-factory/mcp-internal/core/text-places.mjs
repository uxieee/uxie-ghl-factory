// Where in a page does a text stand: in words that a visitor reads, in a tag, in code, or in a setting? (replace-text, bl-1087)
//
// A page stores its class names, actions, ids, addresses and styles as text too. "team" for the heading OUR TEAM changed the class
// team-box, and "funnel" the action go-to-next-funnel-step. So a plain word changes visible words only. For any other place the caller must
// show it, by a whole address or a piece of the tag or code, or must name the element.

// The settings whose text a visitor reads (the settings of 230 recorded pages, 2026-12-23). A setting that is not here is no visible text.
const VISIBLE = [
  /^extra\.(?:text|subText|html|customCode(?:\.rawCustomCode)?|featureHeadline|\w+(?:Button|ShowMore|ShowLess|Heading)Text|buttonText|outOfStockText|continueShopping|cartEmpty(?:Sub)?Headline)$/,
  /^extra\.customText\./,
  /^extra\.step[12]\.(?!show|\w*(?:Icon|Layout|Style|Color|Type)$)\w+$/, /^extra\.termsAndConditions\./,
  /^extra\.pricingTableColumns\.\d+\.(?:title|caption|description|highlightLabel|button\.text|features\.\d+\.text)$/,
  /^extra\.(?:faqList|testimonialList|menuItems|cacItems|bulletList)\.\d+\.(?:heading|text|title|name|content|caption)$/,
  /^extra\.(?:socialShareStyle|blog\w+Style)\.(?:\w+\.)?(?:text|buttonText|placeholder)$/,
];
/** Does a visitor read what stands in this setting? */
const isVisibleField = (field) => VISIBLE.some((re) => re.test(field));
const PAGE_CODE = /^(?:trackingCode\.|customCss$)/;
/** Classes, actions and ids decide what an element is and does: only nodeId opens them. */
const NAMES = /(?:class|actions?|ids?)(?:\.\d+)?$|Id\.|^extra\.scrollToElement/i;

const ENTITY = /&(?:[a-z][a-z\d]{1,30}|#\d{1,7}|#x[\da-f]{1,6});/gi;
// What HighLevel fills in when a visitor opens the page. {{…}} is one piece everywhere. {x} and %x% are one in words, and for a plain word also in
// a tag or a setting; in code they are code.
const FIELD = /\{\{[^{}]{1,300}\}\}/g;
const IN_WORDS = /\{[\w.$-]{1,80}\}|%(?![\dA-F]{2}%)[a-z_][\w.]{0,80}%/gi;
/** The piece that a place cuts, as {from, to, isField?}, or null: an entity, half of a character that is stored as two, or a field to fill in. */
export function cutBy(text, { from, to }, { field = '', wanted = '' } = {}) {
  for (const at of [from, to]) {
    if (/[\uD800-\uDBFF]/.test(text[at - 1] ?? '') && /[\uDC00-\uDFFF]/.test(text[at] ?? '')) return { from: at - 1, to: at + 1 };
    const around = (pattern, n) => { const start = Math.max(0, at - n); for (const m of text.slice(start, at + n).matchAll(pattern)) if (start + m.index < at && at < start + m.index + m[0].length) return { from: start + m.index, to: start + m.index + m[0].length }; return null; };
    const entity = around(ENTITY, 34); if (entity) return entity;
    const single = () => {
      const piece = PAGE_CODE.test(field) ? null : around(IN_WORDS, 84); if (!piece) return null;
      const { kind } = pieceAt(text, piece);
      return kind !== 'code' && (isPlain(wanted) || (kind === 'words' && isVisibleField(field))) ? piece : null;
    };
    const filled = around(FIELD, 304) ?? single(); if (filled) return { ...filled, isField: true };
  }
  return null;
}

/** The end of a tag that starts at `at`. A > inside a quoted value does not end it. */
function tagEnd(html, at) {
  let quote = null;
  for (let i = at + 1; i < html.length; i += 1) {
    const c = html[i];
    if (quote) { if (c === quote) quote = null; } else if (c === '>') return i + 1; else if ((c === '"' || c === "'") && /=\s*$/.test(html.slice(Math.max(at, i - 4), i))) quote = c;
  }
  return html.length;
}
/** What stands at a place in HTML: {kind: 'words' | 'tag' | 'code' | 'mixed', from, to}: from and to of the tag, for a tag. */
function pieceAt(html, { from, to }) {
  let at = 0;
  while (at < html.length) {
    const open = /<(?:!--|[a-z/!?])/gi; open.lastIndex = at;
    const next = open.exec(html)?.index ?? html.length;
    if (from < next) return { kind: to <= next ? 'words' : 'mixed' };
    let end; let kind = 'tag';
    if (html.startsWith('<!--', next)) { const close = html.indexOf('-->', next); end = close === -1 ? html.length : close + 3; kind = 'code'; } else end = tagEnd(html, next);
    if (from < end) return { kind: to <= end ? kind : 'mixed', from: next, to: end };
    const [, name] = /^<(script|style)\b/i.exec(html.slice(next, next + 8)) ?? [];
    if (name) {
      const close = html.slice(end).search(new RegExp(`</${name}`, 'i')); const stop = close === -1 ? html.length : end + close;
      if (from < stop) return { kind: to <= stop ? 'code' : 'mixed', from: end, to: stop };
      end = stop;
    }
    at = end;
  }
  return { kind: 'words' };
}

/** How many tags of this HTML have another tag begin inside them, because their end is missing. */
export function brokenTags(html) {
  let count = 0;
  for (let at = html.search(/<[a-z/]/i); at !== -1 && at < html.length;) {
    const end = tagEnd(html, at);
    if (html.slice(at + 1, end).replace(/=\s*(?:"[^"]*"|'[^']*')/g, '').includes('<')) count += 1;
    const next = html.slice(end).search(/<[a-z/]/i); at = next === -1 ? -1 : end + next;
  }
  return count;
}

const ADDRESS = /^(?:[a-z][a-z\d+.-]*:\/\/|mailto:|tel:|sms:|www\.|\/|#|\?)\S*$/i;
const SHOWS_TAG = /[<>]|[\w-]\s*=\s*["']/;
const SHOWS_CODE = /[<>{};=]|\(\s*["'`)]|["'`]\s*\)/;
/** Does this text name something that is no ordinary word? Then every place counts, and not only the visible ones. */
export const isPlain = (wanted) => { const words = wanted.replace(ENTITY, ' '); return !ADDRESS.test(words) && !SHOWS_TAG.test(words) && !SHOWS_CODE.test(words); };
const isWholeAddress = (text, { from, to }) => ADDRESS.test(text.slice(from, to)) && !/[^\s"'`(=,>]/.test(text[from - 1] ?? '') && !/[^\s"'`),<>]/.test(text[to] ?? '');

/** The place without what the old and the new text have in common: only that part changes. */
function changedPart({ from, to }, oldText, newText) {
  let a = 0; while (a < Math.min(oldText.length, newText.length) && oldText[a] === newText[a]) a += 1;
  let b = 0; while (b < Math.min(oldText.length, newText.length) - a && oldText.at(-1 - b) === newText.at(-1 - b)) b += 1;
  return { from: from + a, to: to - b };
}
/** Does the change touch the value of a class or id in a tag that itself stays? */
function changesName(html, place) {
  const tag = pieceAt(html, place);
  if (tag.kind !== 'tag') return false;
  return [...html.slice(tag.from, tag.to).matchAll(/\s(?:class|id)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+)/gi)].some((m) => place.from < tag.from + m.index + m[0].length && place.to > tag.from + m.index);
}

/**
 * May this change be made without the id of its element? {field, text, from, to} is the place.
 * `isVisible`: a visitor reads it. `isShown`: it is no visible text, but oldText shows what it is. `where`: what stands there, in words.
 */
export function judgePlace({ field, text, from, to }, oldText, newText) {
  const place = { from, to };
  if (PAGE_CODE.test(field)) return { isVisible: false, where: 'code', isShown: SHOWS_CODE.test(oldText) || isWholeAddress(text, place) };
  if (!isVisibleField(field)) return { isVisible: false, where: 'a setting', isShown: !NAMES.test(field) && isWholeAddress(text, place) };
  const { kind } = pieceAt(text, place);
  if (kind === 'words') return { isVisible: true, isShown: true };
  const isShown = kind === 'mixed' || isWholeAddress(text, place) || (kind === 'code' ? SHOWS_CODE : SHOWS_TAG).test(oldText);
  return { isVisible: false, where: kind === 'code' ? 'code' : 'a tag', isShown: isShown && !changesName(text, changedPart(place, oldText, newText)) };
}

// Addresses as a visitor reads them: a mail address, a web address without blanks, a phone number.
// The lengths have a limit: a text can hold a picture of 500,000 characters without a blank.
const MAIL = /[\w.+%-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8}/g; const WEB = /(?<![@\w.-])(?:https?:\/\/)?[a-z\d-]{1,63}(?:\.[a-z\d-]{1,63}){1,8}(?:[/?#][^\s<>"']{0,500})?/gi; const PHONE = /[+(]?\d(?:[\d\s().\-/]|&nbsp;){5,40}\d/g;
const digits = (text) => text.replace(/&nbsp;/g, '').replace(/\D/g, '');
const bareWeb = (text) => text.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/$/, '').toLowerCase();
const decoded = (text) => { try { return decodeURIComponent(text); } catch { return text; } };
/** Does the link `href` lead to this address? */
function leadsTo(href, address) {
  const [, way, rest] = /^(mailto|tel|sms|callto):([^?]*)/i.exec(href.trim()) ?? [];
  if (way?.toLowerCase() === 'mailto') return decoded(rest).trim().toLowerCase() === address.toLowerCase();
  if (way) { const [a, b] = [digits(rest), digits(address)]; return Math.min(a.length, b.length) >= 7 && (a.endsWith(b) || b.endsWith(a)); }
  return !address.includes('@') && /[a-z]/i.test(address) && bareWeb(href.replaceAll('&amp;', '&')) === bareWeb(address.replaceAll('&amp;', '&'));
}
/** The links of a text that lead to an address which the change took out of its words: {text, from, to} is the place in the old text. */
export function linksLeft({ text, from, to }, now) {
  const gone = [MAIL, WEB, PHONE].flatMap((re) => [...text.matchAll(re)].filter((m) => m.index < to && from < m.index + m[0].length && pieceAt(text, { from: m.index, to: m.index + m[0].length }).kind === 'words').map((m) => m[0]));
  const words = now.replace(/<[^>]*>/g, ' '); const lost = gone.filter((address) => !words.includes(address));
  const hrefs = [...now.matchAll(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2]);
  return [...new Set(hrefs.filter((href) => lost.some((address) => leadsTo(href, address))))];
}
