// A global section (a shared header or footer) on a page that build_funnel_page composes or edits (bl-1094).
//
// HighLevel keeps the content once for the funnel; a page holds an entry with the same id and a copy, and that entry decides that the section
// shows on the page, and where (seen live). So the entry is taken from another page of the funnel, exactly as it is there: the id ties it to
// the content of the funnel. The colours and fonts that it uses are declared per page, so they come with it.
import { fontSlug, isWebFont } from './page-fonts.mjs';
import { rootVarsOf } from './compose-keep.mjs';
import { addMissingRootVars, clickActionOf, varName } from './funnel-pages.mjs';
import { readFunnel } from './funnel-ops.mjs';
import { pageIdsOf } from './page-edit.mjs';
import { refuseSharedIds } from './borrowed-ids.mjs';

const enc = encodeURIComponent;
const LOOK = 'Nothing was written. get_funnel view page with fromPageId lists the sections of that page; a global one has isGlobal.';
const refuse = (message, remediation = LOOK) => { throw Object.assign(new Error(message), { remediation }); };
const AGAIN = 'Nothing was written. Try again.';
// The page's own typography decides these four, as on every page of HighLevel.
const OF_THE_PAGE = new Set(['--headlinefont', '--contentfont', '--text-color', '--link-color']);

export const isReference = (spec) => spec !== null && typeof spec === 'object' && 'globalSection' in spec;
/** The page without its global sections: our checks are for what this tool composes, and a section of the builder never passes them. */
export const withoutGlobals = (pageData) => ({ ...pageData, sections: pageData.sections.filter((s) => s.isGlobal !== true) });

const ofColors = (colors) => Object.fromEntries((colors ?? []).filter((c) => c?.label && c.value !== undefined).map((c) => [varName(c.label), String(c.value)]));
const plainColor = (v) => String(v).toLowerCase().replace(/\s+/g, '').replace(/^#([\da-f])([\da-f])([\da-f])$/, '#$1$1$2$2$3$3');

/** Colours, fonts and variables that `section` uses and `source` (its page) declares, added to pageData where they are missing. What the page
 *  has itself stays as it is. The answer names each colour and variable that both have with another value. */
function lendStyle(pageData, section, source, fromPageId) {
  const g = pageData.general?.general;
  if (!g) return [];
  const from = source.general?.general ?? {};
  const text = JSON.stringify(section);
  const used = new Set([...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]).filter((v) => !OF_THE_PAGE.has(v)));
  const here = { ...ofColors(g.colors), ...rootVarsOf(pageData.pageStyles) }; const there = { ...ofColors(from.colors), ...rootVarsOf(source.pageStyles) };
  const missing = (have = [], more = [], keyOf = (x) => x) => more.filter((x) => !have.some((y) => keyOf(y) === keyOf(x)));
  const colorKey = (c) => varName(c?.label);
  const other = [...used].filter((name) => here[name] !== undefined && there[name] !== undefined && plainColor(here[name]) !== plainColor(there[name]));
  g.colors = [...(g.colors ?? []), ...missing(g.colors, (from.colors ?? []).filter((c) => used.has(colorKey(c))), colorKey)];
  g.customFonts = [...(g.customFonts ?? []), ...missing(g.customFonts, (from.customFonts ?? []).filter((f) => f?.name && text.includes(f.name)), (f) => f.id)];
  const fonts = (from.fontsToLoad ?? []).filter((f) => isWebFont(f) && (used.has(fontSlug(f)) || text.includes(f)));
  for (const [at, key] of [[g, 'fontsToLoad'], [g, 'fontsToLoadForPreview'], [pageData, 'fontsForPreview']]) at[key] = [...(at[key] ?? []), ...missing(at[key], fonts)];
  pageData.pageStyles = addMissingRootVars(pageData.pageStyles, Object.fromEntries(Object.entries(there).filter(([name]) => used.has(name))));
  const nameOf = (name) => (from.colors ?? []).find((c) => colorKey(c) === name)?.label ?? name;
  return other.length ? [`${section.id} uses ${other.map((name) => `${nameOf(name)} (here ${here[name]}, on page ${fromPageId} ${there[name]})`).join(', ')}: on this page it shows the value of this page`] : [];
}

/** What of a borrowed section works on its own page only: a popup, CSS that is not there, and the own CSS of that page. */
function leftThere(pageData, section, source, fromPageId) {
  const notes = [];
  // Pages of our own tool number their popups alike: the same id can be another popup here, so the name counts too.
  const nameOf = (page, id) => { const popup = (page.popupsList ?? []).find((p) => p.id === id); return popup && (popup.elements?.find((n) => n.id === id)?.title ?? ''); };
  const openers = (section.elements ?? []).filter((n) => { const id = n.extra?.popupId?.value; return clickActionOf(n) === 'openPopup' && (nameOf(pageData, id) === undefined || nameOf(pageData, id) !== (nameOf(source, id) ?? nameOf(pageData, id))); });
  if (openers.length) notes.push(`${openers.map((n) => n.id).join(', ')} in ${section.id} opens a popup of page ${fromPageId}, and this page does not have it: a click does not open it here`);
  if (!section.general.sectionStyles) notes.push(`${section.id} has no compiled CSS, so it can show here without its style. Look at the page after the save; a save in the page builder makes the CSS`);
  const nodes = [section.metaData, ...(section.elements ?? [])].filter(Boolean);
  const classes = nodes.flatMap((n) => n.extra?.customClass?.value ?? []).flatMap((c) => (typeof c === 'string' ? c.split(/[\s,]+/) : [])).filter(Boolean);
  const names = [...new Set([section.id, ...nodes.map((n) => n.id)].flatMap((id) => [`#${id}`, `.${id}`, `.c${id}`, `#c${id}`]).concat(classes.map((c) => `.${c.replace(/^\./, '')}`)))];
  const has = (css, name) => (css ?? '').includes(name) && new RegExp(`${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(css);
  const only = names.filter((name) => has(source.general?.general?.pageStyles, name) && !has(pageData.general?.general?.pageStyles, name));
  if (only.length) notes.push(`${section.id} gets a part of its style from the own CSS of page ${fromPageId} (${only.slice(0, 5).join(', ')}), and this page does not have those rules. They stand in general.general.pageStyles of that page (get_funnel view page, writeTo); add them here with the edit op page, appendCss`);
  return notes;
}

/**
 * Reads the pages that these section specs name. It answers:
 *   sections         the borrowed ones, as they are on their pages
 *   pages            what those pages hold, for the save: {copyOf} says that its content is a copy of our own (core/foreign-accounts.mjs)
 *   take(spec)       the section for this page
 *   lend(pageData)   puts their style on the page, and answers what the reader must know: [note]
 * Both this function and take() throw with a remediation when a section cannot be taken; nothing is written before that.
 */
export async function globalSectionsFor(specs, { gw, args }) {
  const wanted = specs.filter(isReference);
  if (!wanted.length) return { sections: [], pages: [], take: () => null, lend: () => [] };
  const seen = new Set();
  for (const spec of wanted) {
    const { id, fromPageId, ...rest } = spec.globalSection ?? {};
    const beside = Object.keys(spec).filter((k) => k !== 'globalSection');
    if (beside.length) refuse(`\`globalSection\` stands alone, without ${beside.join(', ')}: the look of a global section belongs to the funnel`);
    if (typeof id !== 'string' || !id || typeof fromPageId !== 'string' || !fromPageId || Object.keys(rest).length) refuse('globalSection takes {id, fromPageId}: the id of the section, and a page of this funnel that has it');
    if (fromPageId === args.pageId) refuse(`fromPageId ${fromPageId} is this page itself; name another page of the funnel that has the section`);
    if (seen.has(id)) refuse(`the global section ${id} is named twice; it can stand on a page once`);
    seen.add(id);
  }
  const { res, funnel } = await readFunnel(gw, args.locationId, args.funnelId);
  if (!res.ok) refuse(`the funnel could not be read (HTTP ${res.status}), so its pages are not known`, AGAIN);
  const pages = new Set((funnel?.steps ?? []).flatMap(pageIdsOf));
  const read = new Map();
  for (const { globalSection: { fromPageId } } of wanted) {
    if (read.has(fromPageId)) continue;
    if (!pages.has(fromPageId)) refuse(`page ${fromPageId} is not a page of this funnel, and a global section belongs to one funnel`);
    const r = await gw.call('GET', `/funnels/builder/page/data?pageId=${enc(fromPageId)}`);
    if (!r.ok) refuse(`page ${fromPageId} could not be read (HTTP ${r.status})`, AGAIN);
    read.set(fromPageId, r.json ?? {});
  }
  const sections = wanted.flatMap(({ globalSection: { id, fromPageId } }) => (read.get(fromPageId).sections ?? []).filter((s) => s.id === id && s.isGlobal === true && Array.isArray(s.elements)));
  refuseSharedIds(sections);
  const taken = [];
  const take = ({ globalSection: { id, fromPageId } }) => {
    const source = read.get(fromPageId);
    const sections = source.sections ?? [];
    const found = sections.find((s) => s.id === id);
    if (!found) refuse(`the section ${id} is not on page ${fromPageId}. Its global sections: ${sections.filter((s) => s.isGlobal === true).map((s) => s.id).join(', ') || 'none'}`);
    if (found.isGlobal !== true) refuse(`the section ${id} on page ${fromPageId} is not a global section: it belongs to that page alone`);
    if (!Array.isArray(found.elements) || !found.metaData) refuse(`the copy of the global section ${id} on page ${fromPageId} has no content`, 'Nothing was written. Take it from another page that has it, or save that page in the page builder first.');
    const section = { ...structuredClone(found), pageId: args.pageId, funnelId: args.funnelId, locationId: args.locationId };
    section.general = { ...section.general, sectionStyles: section.general?.sectionStyles ?? '' };
    taken.push({ section, source, fromPageId });
    return section;
  };
  return { sections, pages: [...read.values()], take, lend: (pageData) => taken.flatMap(({ section, source, fromPageId }) => [...lendStyle(pageData, section, source, fromPageId), ...leftThere(pageData, section, source, fromPageId)]) };
}
