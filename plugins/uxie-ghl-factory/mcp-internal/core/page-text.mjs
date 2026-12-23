// The op replace-text of build_funnel_page: one exact text in the page becomes another one (bl-1087).
//
// The text of an element is one string of up to 40,000 characters. To change one link in it, a caller had to read it and to send it back
// whole. That costs a lot, and it often fails: a read hides what looks like a credential ("Cookies: small files"), so the copy is not the
// stored text. Here the caller sends only the old and the new words, and they are changed in the stored text itself.
//
// It must be clear which place is meant. A plain word changes visible words only; a class, an action, an address or code must be shown by
// oldText or named by nodeId (text-places.mjs). A text that stands nowhere or several times is refused, and the places are named. A place is
// shown as a read shows it, so a stored secret never leaves; where the caller sends the mark of a hidden secret, the stored one goes back.
import { REDACTED, isSecretKey, scrubSecrets, shownParts } from './errors.mjs';
import { refuseMadeText } from './content-check.mjs';
import { hiddenIn, isHidden, isWholePieceGone, marksIn, matchMarks, putSecrets } from './page-marks.mjs';
import { hasMark, withoutKnownMarks } from './never-store-the-mark.mjs';
import { subtreeIds } from './page-structure.mjs';
import { brokenTags, cutBy, isPlain, judgePlace, linksLeft } from './text-places.mjs';

const AROUND = 40;        // characters before and after a place
const MOST_PLACES = 10;
const cut = (text, n = 60) => (text.length > n ? `${text.slice(0, n)}…` : text);

/** Every text in the settings of a node, with its path. The id of the node is no text, and a value that a read hides whole is none either. */
function* textsIn(value, path = []) {
  if (typeof value === 'string') yield { path, text: value };
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) if (!isSecretKey(key) && !(path.length === 0 && key === 'nodeId')) yield* textsIn(item, [...path, key]);
}

const CSS = 'customCss';
const PAGE_TEXTS = { 'trackingCode.headerCode': (p) => p.trackingCode?.headerCode, 'trackingCode.footerCode': (p) => p.trackingCode?.footerCode, [CSS]: (p) => p.general?.general?.pageStyles };

/** The texts of a page: {nodeId, meta, node, path, field, text, isGlobal}. With `within` (the id of a node) only those in it. The code of the page has no node. */
export function* textsOf(page, within) {
  const lists = [...(page.sections ?? []).map((s) => ({ id: s.id, nodes: [...(s.metaData ? [s.metaData] : []), ...(s.elements ?? [])], isGlobal: s.isGlobal === true, elements: s.elements ?? [] })),
    ...(page.popupsList ?? []).map((p) => ({ id: p.id, nodes: p.elements ?? [], elements: p.elements ?? [] }))];
  for (const { id, nodes, elements, isGlobal } of lists) {
    const inside = !within || within === id ? null : new Set(elements.some((n) => n.id === within) ? [within, ...subtreeIds({ elements }, within)] : []);
    for (const node of nodes) if (!inside || inside.has(node.id)) for (const { path, text } of textsIn(node.extra)) yield { nodeId: node.id, meta: node.meta ?? 'section', node, path, field: ['extra', ...path.filter((k) => k !== 'value')].join('.'), text, isGlobal };
  }
  if (!within) for (const [field, read] of Object.entries(PAGE_TEXTS)) { const text = read(page); if (typeof text === 'string' && text) yield { field, text }; }
}

const startsOf = (text, part) => { const at = []; for (let i = text.indexOf(part); i !== -1; i = text.indexOf(part, i + 1)) at.push(i); return at; };
const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** What a read shows before a place, at it, and after it. A secret that the place touches is only the mark. */
function shownAround(text, { from, to }) {
  const out = { left: '', here: '', right: '' }; let at = 0;
  for (const part of shownParts(text) ?? [{ stored: text, shown: REDACTED }]) {      // not known what a read hides: show nothing of it
    const end = at + part.stored.length;
    if (isHidden(part)) { if (end <= from) out.left += part.shown; else if (at >= to) out.right += part.shown; else out.here += REDACTED; } else {
      const piece = (a, b) => part.stored.slice(Math.max(a, at) - at, Math.max(Math.min(b, end), at) - at);
      out.left += piece(0, from); out.here += piece(from, to); out.right += piece(to, end);
    }
    at = end;
  }
  return out;
}
/** A place with what stands around it. instead: the new text, for a place that was changed. */
export const nearOf = (text, place, instead) => {
  const { left, here, right } = shownAround(text, place);
  return `${left.length > AROUND ? '…' : ''}${left.slice(-AROUND)}${cut(instead ?? here, 80)}${right.slice(0, AROUND)}${right.length > AROUND ? '…' : ''}`;
};

/** Where `wanted` stands in one text: [{from, to, secrets, shownFrom}], from and to in the stored text. With the mark in `wanted`, the text is
 *  searched as a read shows it; `secrets` are the marks of the place, in order. */
function placesIn(text, wanted) {
  if (!wanted.includes(REDACTED)) return startsOf(text, wanted).map((from) => ({ from, to: from + wanted.length, secrets: [] }));
  const parts = shownParts(text);
  if (!parts) return [];
  return startsOf(parts.map((p) => p.shown).join(''), wanted).flatMap((start) => {
    const end = start + wanted.length; const secrets = [];
    let at = 0; let stored = 0; let from = null; let to = null;
    for (const part of parts) {
      const next = at + part.shown.length; const storedEnd = stored + part.stored.length;
      if (isHidden(part)) {
        // The mark is one piece: a place holds all of it or nothing. A blank can stand before it that is not in the stored text.
        const mark = next - REDACTED.length;
        if (start >= at && start < next) { if (start > mark) return []; from = stored; }
        if (end > at && end < next) { if (end > mark) return []; to = stored; }
        if (start <= mark && end >= next) secrets.push({ stored: part.stored, lead: part.shown.slice(Math.max(0, start - at), -REDACTED.length) });
      } else {
        if (start >= at && start < next) from = stored + start - at;
        for (const i of startsOf(part.shown, REDACTED)) if (at + i >= start && at + i + REDACTED.length <= end) secrets.push({});      // the text itself holds the mark
      }
      if (to === null && end <= next) to = isHidden(part) ? storedEnd : stored + end - at;
      at = next; stored = storedEnd;
    }
    return [{ from, to, secrets, shownFrom: start }];
  });
}
const placeOf = (hit) => ({ ...(hit.nodeId ? { nodeId: hit.nodeId, meta: hit.meta } : {}), field: hit.field, near: nearOf(hit.text, hit) });

const search = (page, wanted, within) => [...textsOf(page, within)].flatMap((t) => placesIn(t.text, wanted).map((place) => ({ ...t, ...place })));

const HOLDS_SECRET = `"${REDACTED}" stands for a hidden secret`;
/** newText with the stored secrets of the place at their marks: { text } or { error }. */
function withSecrets(hit, oldText, newText) {
  const was = marksIn(oldText).map((mark, i) => ({ ...mark, ...hit.secrets[i] })); const now = marksIn(newText);
  if (now.length > was.length) return { error: `${HOLDS_SECRET}: newText holds it ${now.length} times and oldText ${was.length} times. A new secret cannot be written` };
  const chosen = was.length === 1 && now.length === 1 ? was : matchMarks(now, was);
  if (!chosen) return { error: `${HOLDS_SECRET}, and it is not certain which one goes where. Keep the order of the marks and the text directly beside each one, or change one at a time` };
  if (was.length) {
    const shown = shownParts(hit.text).map((p) => p.shown).join(''); const end = hit.shownFrom + oldText.length;
    const gone = hiddenIn(hit.text).filter((mark) => mark.end > hit.shownFrom && mark.end <= end).filter((_, i) => !chosen.includes(was[i]));
    if (!isWholePieceGone(shown.slice(0, hit.shownFrom) + newText + shown.slice(end), shown, gone)) return { error: `${HOLDS_SECRET}: without it the name or the address beside it is useless. Leave the mark, or take the whole piece away (the whole link, line or tag)` };
  }
  const text = putSecrets(newText, now, chosen);
  if (text === null) return { error: `${HOLDS_SECRET} together with the word before it: leave both as they are` };
  return hasMark(withoutKnownMarks(newText.replaceAll(REDACTED, ''), hit.text)) ? { error: 'newText holds another form of the mark of a hidden secret; write it as <redacted>, as a read shows it' } : { text };
}

/** Where a text stands in any capitals. Only in what a read shows: a search must not find out a hidden secret. */
export function placesWithoutCase(text, wanted) {
  const pattern = new RegExp(literal(wanted), 'giu'); let at = 0; const places = [];
  for (const part of shownParts(text) ?? []) {
    if (!isHidden(part)) for (const m of part.stored.matchAll(pattern)) places.push({ from: at + m.index, to: at + m.index + m[0].length });
    at += part.stored.length;
  }
  return places;
}

const setIn = (value, [key, ...rest], text) => {
  if (key === undefined) return text;
  const copy = Array.isArray(value) ? [...value] : { ...value };
  copy[key] = setIn(copy[key], rest, text);
  return copy;
};

/** The refusal for a text that stands only where no visitor reads it, with the call that changes it there. */
function notVisible(hits, { oldText, newText, places }) {
  const [hit] = hits; const isOne = hits.length === 1 || hits.every((other) => other.nodeId === hit.nodeId);
  const way = hit.nodeId
    ? isOne ? `To change it there, name the element: {op: "replace-text", nodeId: "${hit.nodeId}", oldText: ${JSON.stringify(cut(oldText))}, newText: ${JSON.stringify(cut(newText))}}` : 'To change one of them, name its element with nodeId'
    : 'To change it there, oldText must show the code: a whole address, or a piece with its < > { } ; or =';
  return { error: `"${cut(oldText)}" stands in no visible text, only in ${hits.length === 1 ? `${hit.where} (${hit.field})` : `${hits.length} places that no visitor reads`}. ${way}`, places };
}

/**
 * Do one replace-text op on `page` (which is changed). `mergeExtra(node, patch)` writes settings of a node, `setCss(page, css)` the own CSS of the page.
 * Answers the row for the report: { nodeId, meta, field, near, expect } or { error, places? }.
 */
export function replaceText(page, { nodeId, oldText, newText }, { hasNode, mergeExtra, setCss }) {
  if (typeof oldText !== 'string' || !oldText) return { error: 'replace-text needs oldText: the exact text that stands on the page' };
  if (typeof newText !== 'string') return { error: 'replace-text needs newText ("" takes the old text away)' };
  if (oldText === newText) return { error: 'oldText and newText are the same' };
  if (nodeId && !hasNode(nodeId)) return { error: 'no node with this id on the page' };
  const found = search(page, oldText, nodeId);
  const list = (places) => places.slice(0, MOST_PLACES).map(placeOf);
  const scope = nodeId ? nodeId : 'this page';
  if (!found.length) {
    const none = `"${cut(oldText)}" is not in a text of ${scope}`;
    const elsewhere = nodeId ? search(page, oldText) : [];
    if (elsewhere.length) return { error: `${none}. It stands in ${elsewhere.length > 1 ? `${elsewhere.length} other places` : 'another place'}`, places: list(elsewhere) };
    const escaped = oldText.replace(/&(?![a-z]+;|#\d+;)/gi, '&amp;');
    if (escaped !== oldText && search(page, escaped, nodeId).length) return { error: `${none}: it stands there with &amp; for &. Write &amp; in oldText and in newText` };
    const done = newText.length > 2 ? search(page, newText, nodeId) : [];
    if (done.length) return { error: `${none}. The new text stands there already, so this change can be made`, places: list(done) };
    return { error: `${none}. It must be exactly as stored, with capitals, blanks and tags` };
  }
  const cutOf = (hit, place = hit) => cutBy(hit.text, place, { field: hit.field, wanted: oldText });
  const whole = found.filter((hit) => !cutOf(hit));
  if (!whole.length) {
    const [hit] = found; const cuts = [hit.from, hit.to].map((at) => cutOf(hit, { from: at, to: at })).filter(Boolean);
    const stored = cut(shownAround(hit.text, { from: Math.min(hit.from, ...cuts.map((c) => c.from)), to: Math.max(hit.to, ...cuts.map((c) => c.to)) }).here);
    return { error: `"${cut(oldText)}" is only a part of ${cuts.some((c) => c.isField) ? `"${stored}", and HighLevel fills such a field in as a whole` : `a character: the stored form is "${stored}"`}. Send that in oldText`, places: list(found) };
  }
  const judged = whole.map((hit) => ({ ...hit, ...judgePlace(hit, oldText, newText) }));
  const visible = judged.filter((hit) => hit.isVisible);
  const hits = isPlain(oldText) && visible.length ? visible : judged.filter((hit) => hit.isShown || (nodeId && hit.nodeId === nodeId));
  if (!hits.length && !judged.every((hit) => hit.isGlobal)) return notVisible(judged, { oldText, newText, places: list(judged) });
  if (hits.length > 1) return { error: `"${cut(oldText)}" stands ${hits.length} times in the texts of ${scope}, and it is not clear which one is meant. Add what stands before or after it, or name the element with nodeId`, places: list(hits) };
  const [hit] = hits.length ? hits : judged;
  if (hit.isGlobal) return { error: 'this text stands in a global section: a page shows the copy that the funnel keeps, so a change here would show nowhere. Change it in the page builder', places: list([hit]) };
  const put = withSecrets(hit, oldText, newText);
  if (put.error) return { error: put.error };
  const text = `${hit.text.slice(0, hit.from)}${put.text}${hit.text.slice(hit.to)}`;
  const made = refuseMadeText(text, hit.text);
  if (made) return made;
  if (hit.where === 'a tag' && brokenTags(text) > brokenTags(hit.text)) return { error: 'with this change a tag of the text has no end any more. Let oldText and newText hold the whole tag', places: list([hit]) };
  const alsoIn = [...new Set(judged.filter((other) => other !== hit).map((other) => other.field))].slice(0, MOST_PLACES);
  const left = hit.isVisible ? linksLeft(hit, text).map((href) => scrubSecrets(href)) : [];
  const near = nearOf(hit.text, hit, newText);
  if (hit.node) mergeExtra(hit.node, { [hit.path[0]]: setIn(hit.node.extra[hit.path[0]], hit.path.slice(1), text) });
  else if (hit.field === CSS) setCss(page, text);
  else { const code = hit.field.split('.')[1]; page.trackingCode = { ...page.trackingCode, [code]: text }; }
  return { ...(hit.nodeId ? { nodeId: hit.nodeId, meta: hit.meta } : {}), field: hit.field, near, ...(alsoIn.length ? { alsoIn } : {}), ...(left.length ? { stillLinksTo: left } : {}), expect: { nodeId: hit.nodeId, field: hit.field, path: hit.path } };
}

/** The stored text that a replace-text op changed, for the check afterwards. */
export function textAt(page, { nodeId, field, path }) {
  if (!nodeId) return PAGE_TEXTS[field](page);
  for (const { nodeId: id, path: at, text } of textsOf(page, nodeId)) if (id === nodeId && at.join('\n') === path.join('\n')) return text;
  return undefined;
}
