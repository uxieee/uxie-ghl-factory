// Two things about a page file that only a comparison with the stored page shows (bl-1090): a change of style that no visitor will see, and
// the stored element that a new one was copied from.
import { copyRulesUnderNewIds, idRenamer } from './page-structure.mjs';
import { sameValue } from './read-back.mjs';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// What the page builder compiles into the CSS of a section. A class or a background picture works without it.
const STYLE_KEYS = ['styles', 'wrapper', 'tabletStyles', 'mobileStyles', 'tabletWrapper', 'mobileWrapper', 'customCss'];
const isStyleExtra = (key) => /FontSize$|^typography$|^rowWidth$/.test(key);
const MOST_IDS = 10;
/** Each element of the page, with the CSS that visitors get for it: that of its section, and that of the page for a popup. */
const rowsOf = (page) => [...(page.sections ?? []).flatMap((s) => [{ ...s.metaData, id: s.id }, ...(s.elements ?? [])].map((node) => ({ node, css: s.general?.sectionStyles ?? '' }))),
  ...(page.popupsList ?? []).flatMap((p) => (p.elements ?? []).map((node) => ({ node, css: '' })))].map((row) => ({ ...row, css: `${row.css}${page.pageStyles ?? ''}` }));
const rulesOf = ({ node, css }) => (css.includes(node.id) ? copyRulesUnderNewIds(css, new Map([[node.id, node.id]])) : '');
const styleOf = (node) => Object.fromEntries([...STYLE_KEYS.map((key) => [key, node?.[key]]), ...['entranceAnimation', 'hoverAnimation'].map((key) => [key, node?.class?.[key]?.value || undefined]), ...Object.entries(node?.extra ?? {}).filter(([key]) => isStyleExtra(key))].filter(([, v]) => v !== undefined && !(isObject(v) && !Object.keys(v).length) && !(Array.isArray(v) && !v.length)));

/**
 * The elements whose style the file changes, while the CSS for visitors says the same as before: { ids, note } or null. The page builder reads
 * the style of an element; the public page reads the compiled CSS of the section (general.sectionStyles).
 */
export function looksAsBefore(page, stored) {
  const before = new Map(rowsOf(stored).map((row) => [row.node.id, row]));
  const rows = rowsOf(page).filter((row) => { const was = before.get(row.node.id); return !sameValue(styleOf(row.node), styleOf(was?.node)) && (row.css === was?.css || rulesOf(row) === (was ? rulesOf(was) : '')); });
  if (!rows.length) return null;
  const ids = rows.map(({ node }) => node.id).sort(); const isNew = ids.some((id) => !before.has(id));
  return { ids: ids.slice(0, MOST_IDS), ...(ids.length > MOST_IDS ? { more: ids.length - MOST_IDS } : {}),
    note: `The file changes the style of ${ids.length > 1 ? 'these elements' : 'this element'}, but not the CSS that the public page shows (general.sectionStyles of the section): visitors see no change. The edit op set writes both${isNew ? '; the edit op clone copies an element with its CSS' : ''}.` };
}

const textOf = (node) => { const { id, child, element, updated, title, extra, ...rest } = node; const { nodeId, ...own } = extra ?? {}; return { ...rest, ...Object.fromEntries(Object.entries(own).map(([key, v]) => [`extra.${key}`, v])) }; };
/** For each new element of `page`: the stored one of its kind that it says the most of the same as, when that is more than half. */
export function originalsOf(page, stored) {
  const old = rowsOf(stored).map(({ node }) => node); const known = new Set(old.map((n) => n.id)); const originals = new Map();
  for (const { node } of rowsOf(page)) if (!known.has(node.id)) {
    const own = Object.entries(textOf(node)); let best = null; let most = own.length / 2;
    for (const other of old) if (other.meta === node.meta) { const texts = textOf(other); const same = own.filter(([key, v]) => sameValue(v, texts[key])).length; if (same > most) { most = same; best = other; } }
    if (best) originals.set(node.id, best);
  }
  return originals;
}
/** The message as it would stand there for the stored elements that the new ones were copied from. */
export const asOriginal = (originals) => idRenamer(new Map([...originals].map(([id, node]) => [id, node.id])));
