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

/** A field or a word for Handlebars, with two or three brackets; a remark of the form {{!-- … --}} may hold brackets of its own. */
const FIELD = /\{\{!--[\s\S]*?--~?\}\}|\{\{\{?[\s\S]*?\}?\}\}/g;

export function activeIn(text) {
  if (typeof text !== 'string' || !text) return null; const looks = [text, text.replace(FIELD, ''), text.replace(FIELD, ' ')].flatMap((t) => { const wide = opened(t); return [t, wide, plainCss(wide)]; });
  for (const t of looks) { const hit = RUNS.map((re) => re.exec(t)?.[0]).find(Boolean) ?? LEADS.exec(t.replace(/[\u0000-\u001f\u007f]/g, ''))?.[0]; if (hit) return hit.trim().slice(0, 60); }
  return null;
}
export function outsideIn(...texts) {
  const found = texts.filter((t) => typeof t === 'string').flatMap((t) => plainCss(opened(t)).match(/(?:\b[a-z][a-z0-9+.-]*:)?\/\/[\w-]+(?:\.[\w-]+)+[^\s"'()<>\\]*/gi) ?? []); return [...new Set(found)].filter((x) => !/^https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink|1999\/xhtml|XML\/1998\/namespace)$/.test(x));
}
