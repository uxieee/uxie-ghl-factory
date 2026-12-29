// A page that customers open must stand still: nothing in it runs. One look for the html and the css of a document layout (core/layout-tools.mjs, core/layout-draft.mjs).
// A browser reads more than the eye: "&#115;" is an "s", a tab inside "java script:" counts for nothing, and a slash or a quote ends a word as a space does. HighLevel fills the fields first, and a field can be empty: "<scr{{!x}}ipt>" is a script then.
// So the text is looked at as it stands, with each field taken out, and with a space at its place; each time also as a browser opens it.
//   activeIn(text)      the first part that could run, as it stands there, or null
//   outsideIn(...texts) every address outside that the texts name (a picture, a font, a link), each once
const NAMED = { colon: ':', tab: '\t', newline: '\n', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', sol: '/', equals: '=', lpar: '(', rpar: ')', bsol: '\\', grave: '`', nbsp: ' ' };
const letter = (code) => (code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''), opened = (text) => { let now = text; for (let i = 0; i < 4; i += 1) { const next = now.replace(/&#x0*([0-9a-f]{1,8});?/gi, (_, h) => letter(parseInt(h, 16))).replace(/&#0*(\d{1,8});?/g, (_, d) => letter(Number(d))).replace(/&([a-z]{2,8});/gi, (all, w) => NAMED[w.toLowerCase()] ?? all); if (next === now) break; now = next; } return now; };
/** CSS writes a letter as "\6a ". */
const plainCss = (text) => text.replace(/\\([0-9a-f]{1,6})[ \t\r\n\f]?/gi, (_, h) => letter(parseInt(h, 16)));
const RUNS = [/<\s*(?:script|iframe|frame|frameset|object|embed|applet|form|base|meta|link)\b/i, /[\s/"'`]on[a-z]+\s*=/i], LEADS = /(?:javascript|vbscript):|data:text\/html/i;

/** The longest field, and the longest remark. A page with a longer one, or with one that does not end, is refused: Handlebars cannot fill it, or nobody can say what it does. */
const MOST_FIELD = 500, MOST_REMARK = 5000;
/** The fields of a page: [{from, to, says}], or null. A quoted text in a field can hold "}}", and a remark {{!-- … --}} too. Each sign is looked at once. */
function fieldsOf(text) {
  const out = []; let at = text.indexOf('{{');
  while (at >= 0) {
    const from = at, long = text.startsWith('{{!--', at); let i = at + (long ? 5 : 2);
    if (long) { const end = text.slice(i, i + MOST_REMARK).search(/--~?\}\}/); if (end < 0) return null; i = text.indexOf('}}', i + end) + 2; }
    else { for (let quote = ''; ; i += 1) { if (i - from > MOST_FIELD || i >= text.length) return null; const c = text[i]; if (quote) { if (c === quote) quote = ''; } else if ((c === '"' || c === "'") && text[from + 2] !== '!') quote = c; else if (text.startsWith('}}', i)) break; } i += 2; if (text[i] === '}') i += 1; }
    out.push({ from, to: i, says: text.slice(from, i).replace(/^\{+~?\s*|\s*~?\}+$/g, '') }); at = text.indexOf('{{', i);
  }
  return out;
}
const LINKS = /^(?:href|src|xlink:href|action|formaction|data|poster|background)$/i, isName = (c) => c !== undefined && /[\w:-]/.test(c), hasQuote = (says) => /["']/.test(says);
/**
 * A field can put letters where no look finds them: into the name of a tag or of an attribute, or before the ":" of a link. Such a page is refused. What a bill needs goes on: a field in a text or in a value, a link that is one field (src="{{logo}}"),
 * and an {{#if}} around a whole attribute, also right behind the name of the tag (<tr{{#if odd}} class="odd"{{/if}}>).
 */
function fieldFault(text, fields) {
  const odd = (f) => text.slice(Math.max(0, f.from - 12), Math.min(text.length, f.from + 40)); let state = 'text', name = '', quote = '', open = false, value = '', n = 0;
  for (let i = 0; i < text.length;) {
    const f = fields[n]?.from === i ? fields[n] : null, c = text[i];
    if (f) {
      n += 1; i = f.to; const next = text[f.to], before = text[f.from - 1], opens = /^#/.test(f.says), closes = /^\//.test(f.says), plain = !opens && !closes && !/^(?:!|\^|else\b)/.test(f.says);
      if (/^#\s*with\s+["']/.test(f.says)) return odd(f);
      if (state === 'name') { const l = fields.slice(n), depth = (k) => l.slice(0, k + 1).reduce((d, x) => d + (/^#/.test(x.says) ? 1 : /^\//.test(x.says) ? -1 : 0), 1), end = l.findIndex((x, k) => /^\//.test(x.says) && depth(k) === 0); if (!opens || !/\s/.test(next ?? '') || end < 0 || l.slice(0, end).some((x) => /^(?:else\b|\^)/.test(x.says)) || isName(text[l[end].to]) || text.startsWith('{{', l[end].to)) return odd(f); }
      else if (state === 'in' && (plain || (opens && isName(before)) || (closes && !(next === undefined || /[\s>/{]/.test(next))))) return odd(f);
      else if (state === 'value' && LINKS.test(name) && !/[/?#]/.test(value)) { if (hasQuote(f.says)) return odd(f); if (plain) open = true; }
      continue;
    }
    if (state === 'text') { if (c === '<' && (/[a-z/]/i.test(text[i + 1] ?? '') || fields[n]?.from === i + 1)) state = 'name'; }
    else if (state === 'name') { if (c === '>') state = 'text'; else if (/\s/.test(c)) { state = 'in'; name = ''; } }
    else if (state === 'in') {
      if (c === '>') state = 'text'; else if (c === '=') { let k = i + 1; while (/\s/.test(text[k] ?? '')) k += 1; quote = ['"', "'"].includes(text[k]) ? text[k] : ''; state = 'value'; value = ''; open = false; i = quote ? k + 1 : k; continue; }
      else if (/[\s/"']/.test(c)) name = /\s/.test(c) && /^\s*=/.test(text.slice(i, i + 20)) ? name : ''; else name += c;
    } else {
      if (quote ? c === quote : /[\s>]/.test(c)) { state = c === '>' ? 'text' : 'in'; name = ''; } else { if (c === ':' && open && LINKS.test(name) && !/[/?#]/.test(value)) return text.slice(Math.max(0, i - 40), i + 1); value += c; }
    }
    i += 1;
  }
  return null;
}

export function activeIn(text) {
  if (typeof text !== 'string' || !text) return null; const fields = fieldsOf(text); if (!fields) return 'a field {{ that does not end, or that is too long';
  const wrong = fieldFault(text, fields); if (wrong) return wrong.replace(/\s+/g, ' ').trim().slice(0, 60);
  const without = (put) => { let out = '', at = 0; for (const f of fields) { out += text.slice(at, f.from) + put; at = f.to; } return out + text.slice(at); };
  const looks = [text, without(''), without(' ')].flatMap((t) => { const wide = opened(t); return [t, wide, plainCss(wide)]; });
  for (const t of looks) { const hit = RUNS.map((re) => re.exec(t)?.[0]).find(Boolean) ?? LEADS.exec(t.replace(/[\u0000-\u001f\u007f]/g, ''))?.[0]; if (hit) return hit.trim().slice(0, 60); }
  return null;
}
export function outsideIn(...texts) {
  const found = texts.filter((t) => typeof t === 'string').flatMap((t) => plainCss(opened(t)).match(/(?:\b[a-z][a-z0-9+.-]*:)?\/\/[\w-]+(?:\.[\w-]+)+[^\s"'()<>\\]*/gi) ?? []); return [...new Set(found)].filter((x) => !/^https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|XML\/1998\/namespace)$/.test(x));
}
