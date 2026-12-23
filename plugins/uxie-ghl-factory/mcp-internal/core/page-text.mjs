// The op replace-text of build_funnel_page: one exact text in the page becomes another one (bl-1087).
//
// The text of an element is one string of up to 40,000 characters. To change one link in it, a caller had to read it and to send it back
// whole. That costs a lot, and it often fails: a read hides what looks like a credential ("Cookies: small files"), so the copy is not the
// stored text. Here the caller sends only the old and the new words, and they are changed in the stored text itself.
//
// It must be clear which place is meant: a text that stands nowhere or several times is refused, and the places are named. A place is shown
// as a read shows it, so a stored secret never leaves; where the caller sends the mark of a hidden secret, the stored one goes back.
import { REDACTED, isSecretKey, shownParts } from './errors.mjs';
import { hasMark } from './never-store-the-mark.mjs';
import { subtreeIds } from './page-structure.mjs';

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

const isHidden = (part) => part.shown !== part.stored;
const startsOf = (text, part) => { const at = []; for (let i = text.indexOf(part); i !== -1; i = text.indexOf(part, i + 1)) at.push(i); return at; };

/** What a read shows of the text before a place, and after it. A secret that the place cuts is only the mark. */
function shownBefore(parts, pos) {
  let at = 0; let out = '';
  for (const part of parts) {
    if (at >= pos) break;
    const end = at + part.stored.length;
    out += end <= pos ? part.shown : isHidden(part) ? REDACTED : part.stored.slice(0, pos - at);
    at = end;
  }
  return out;
}
function shownAfter(parts, pos) {
  let at = 0; let out = '';
  for (const part of parts) {
    const end = at + part.stored.length;
    if (end > pos) out += at >= pos ? part.shown : isHidden(part) ? REDACTED : part.stored.slice(pos - at);
    at = end;
  }
  return out;
}

/** Where `wanted` stands in one text: [{from, to, secrets}], as places in the stored text. With the mark in `wanted`, the text is
 *  searched as a read shows it; `secrets` are the hidden parts of the place, in order. */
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
        if (start <= mark && end >= next) secrets.push(part);
      } else if (start >= at && start < next) from = stored + start - at;
      if (to === null && end <= next) to = isHidden(part) ? storedEnd : stored + end - at;
      at = next; stored = storedEnd;
    }
    return [{ from, to, secrets }];
  });
}

export const nearOf = (text, { from, to }, shown) => {
  const parts = shownParts(text) ?? [{ stored: text, shown: REDACTED }];      // not known what a read hides: show nothing of it
  const left = shownBefore(parts, from); const right = shownAfter(parts, to);
  return `${left.length > AROUND ? '…' : ''}${left.slice(-AROUND)}${cut(shown, 80)}${right.slice(0, AROUND)}${right.length > AROUND ? '…' : ''}`;
};
const placeOf = (hit, shown) => ({ ...(hit.nodeId ? { nodeId: hit.nodeId, meta: hit.meta } : {}), field: hit.field, near: nearOf(hit.text, hit, shown) });

const search = (page, wanted, within) => [...textsOf(page, within)].flatMap((t) => placesIn(t.text, wanted).map((place) => ({ ...t, ...place })));

const MARKS = / ?<redacted>/g;
/** newText with the stored secrets at the places of their marks, or an error. */
function withSecrets(newText, secrets) {
  const marks = newText.match(MARKS)?.length ?? 0;
  if (marks !== secrets.length) return { error: `"${REDACTED}" stands for a hidden secret: newText must hold it as often as oldText (${secrets.length}), and the stored secret then stays at its place. It holds it ${marks} times` };
  let k = 0;
  const text = newText.replace(MARKS, (mark) => { const { shown, stored } = secrets[k++]; return mark.startsWith(' ') && !shown.startsWith(' ') ? ` ${stored}` : stored; });
  return hasMark(newText.replace(MARKS, '')) ? { error: 'newText holds another form of the mark of a hidden secret; write it as <redacted>, as a read shows it' } : { text };
}

/** A text that holds the marks of a read, with the secrets of `stored` at their places; null when it does not hold each mark once, in order. */
export function fillMarks(text, stored) {
  const secrets = (shownParts(stored) ?? []).filter(isHidden);
  return secrets.length ? withSecrets(text, secrets).text ?? null : null;
}

/** Where a text stands in any capitals. Only in what a read shows: a search must not find out a hidden secret. */
export function placesWithoutCase(text, wanted) {
  const low = wanted.toLowerCase(); let at = 0; const places = [];
  for (const part of shownParts(text) ?? []) {
    if (!isHidden(part)) places.push(...startsOf(part.stored.toLowerCase(), low).map((from) => ({ from: at + from, to: at + from + wanted.length })));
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

/**
 * Do one replace-text op on `page` (which is changed). `mergeExtra(node, patch)` writes settings of a node, `setCss(page, css)` the own CSS of the page.
 * Answers the row for the report: { nodeId, meta, field, near, expect } or { error, places? }.
 */
export function replaceText(page, { nodeId, oldText, newText }, { hasNode, mergeExtra, setCss }) {
  if (typeof oldText !== 'string' || !oldText) return { error: 'replace-text needs oldText: the exact text that stands on the page' };
  if (typeof newText !== 'string') return { error: 'replace-text needs newText ("" takes the old text away)' };
  if (oldText === newText) return { error: 'oldText and newText are the same' };
  if (nodeId && !hasNode(nodeId)) return { error: 'no node with this id on the page' };
  const hits = search(page, oldText, nodeId);
  const list = (found, shown) => found.slice(0, MOST_PLACES).map((hit) => placeOf(hit, shown));
  const scope = nodeId ? nodeId : 'this page';
  if (!hits.length) {
    const none = `"${cut(oldText)}" is not in a text of ${scope}`;
    const elsewhere = nodeId ? search(page, oldText) : [];
    if (elsewhere.length) return { error: `${none}. It stands in ${elsewhere.length > 1 ? `${elsewhere.length} other places` : 'another place'}`, places: list(elsewhere, oldText) };
    const escaped = oldText.replace(/&(?![a-z]+;|#\d+;)/gi, '&amp;');
    if (escaped !== oldText && search(page, escaped, nodeId).length) return { error: `${none}: it stands there with &amp; for &. Write &amp; in oldText and in newText` };
    const done = newText.length > 2 ? search(page, newText, nodeId) : [];
    if (done.length) return { error: `${none}. The new text stands there already, so this change can be made`, places: list(done, newText) };
    return { error: `${none}. It must be exactly as stored, with capitals, blanks and tags` };
  }
  if (hits.length > 1) return { error: `"${cut(oldText)}" stands ${hits.length} times in the texts of ${scope}, and it is not clear which one is meant. Add what stands before or after it, or name the element with nodeId`, places: list(hits, oldText) };
  const [hit] = hits;
  if (hit.isGlobal) return { error: 'this text stands in a global section: a page shows the copy that the funnel keeps, so a change here would show nowhere. Change it in the page builder', places: list(hits, oldText) };
  const put = withSecrets(newText, hit.secrets);
  if (put.error) return { error: put.error };
  const text = `${hit.text.slice(0, hit.from)}${put.text}${hit.text.slice(hit.to)}`;
  const near = nearOf(hit.text, hit, newText);
  if (hit.node) mergeExtra(hit.node, { [hit.path[0]]: setIn(hit.node.extra[hit.path[0]], hit.path.slice(1), text) });
  else if (hit.field === CSS) setCss(page, text);
  else { const code = hit.field.split('.')[1]; page.trackingCode = { ...page.trackingCode, [code]: text }; }
  return { ...(hit.nodeId ? { nodeId: hit.nodeId, meta: hit.meta } : {}), field: hit.field, near, expect: { nodeId: hit.nodeId, field: hit.field, path: hit.path } };
}

/** The stored text that a replace-text op changed, for the check afterwards. */
export function textAt(page, { nodeId, field, path }) {
  if (!nodeId) return PAGE_TEXTS[field](page);
  for (const { nodeId: id, path: at, text } of textsOf(page, nodeId)) if (id === nodeId && at.join('\n') === path.join('\n')) return text;
  return undefined;
}
