// A global section (a shared header or footer) on a page that build_funnel_page composes or edits (bl-1094).
//
// HighLevel keeps the content once for the funnel; a page holds an entry with the same id and a copy, and that entry decides that the section
// shows on the page, and where (seen live). So the entry is taken from another page of the funnel, exactly as it is there: the id ties it to
// the content of the funnel. The colours and fonts that it uses are declared per page, so they come with it.
import { fontSlug } from './page-fonts.mjs';
import { rootVarsOf } from './compose-keep.mjs';
import { addMissingRootVars, varName } from './funnel-pages.mjs';
import { readFunnel } from './funnel-ops.mjs';

const enc = encodeURIComponent;
const LOOK = 'Nothing was written. get_funnel view page with fromPageId lists the sections of that page; a global one has isGlobal.';
const refuse = (message, remediation = LOOK) => { throw Object.assign(new Error(message), { remediation }); };
const AGAIN = 'Nothing was written. Try again.';
// The page's own typography decides these four, as on every page of HighLevel.
const OF_THE_PAGE = new Set(['--headlinefont', '--contentfont', '--text-color', '--link-color']);

export const isReference = (spec) => spec !== null && typeof spec === 'object' && 'globalSection' in spec;
/** The page without its global sections: our checks are for what this tool composes, and a section of the builder never passes them. */
export const withoutGlobals = (pageData) => ({ ...pageData, sections: pageData.sections.filter((s) => s.isGlobal !== true) });

/** Colours, fonts and variables that `section` uses and `source` (its page) declares, added to pageData where they are missing. */
function lendStyle(pageData, section, source) {
  const g = pageData.general?.general;
  if (!g) return;
  const from = source.general?.general ?? {};
  const text = JSON.stringify(section);
  const used = new Set([...text.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => m[1]).filter((v) => !OF_THE_PAGE.has(v)));
  const missing = (have = [], more = [], keyOf = (x) => x) => more.filter((x) => !have.some((y) => keyOf(y) === keyOf(x)));
  const colorKey = (c) => varName(c?.label);
  g.colors = [...(g.colors ?? []), ...missing(g.colors, (from.colors ?? []).filter((c) => used.has(colorKey(c))), colorKey)];
  g.customFonts = [...(g.customFonts ?? []), ...missing(g.customFonts, (from.customFonts ?? []).filter((f) => f?.name && text.includes(f.name)), (f) => f.id)];
  const fonts = (from.fontsToLoad ?? []).filter((f) => used.has(fontSlug(f)) || text.includes(f));
  for (const [at, key] of [[g, 'fontsToLoad'], [g, 'fontsToLoadForPreview'], [pageData, 'fontsForPreview']]) at[key] = [...(at[key] ?? []), ...missing(at[key], fonts)];
  pageData.pageStyles = addMissingRootVars(pageData.pageStyles, Object.fromEntries(Object.entries(rootVarsOf(source.pageStyles)).filter(([name]) => used.has(name))));
}

/**
 * Reads the pages that these section specs name. It answers { take(spec), lend(pageData) }: the section for this page, and its style.
 * Both this function and take() throw with a remediation when a section cannot be taken; nothing is written before that.
 */
export async function globalSectionsFor(specs, { gw, args }) {
  const wanted = specs.filter(isReference);
  if (!wanted.length) return { take: () => null, lend: () => {} };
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
  const pages = new Set((funnel?.steps ?? []).flatMap((s) => s.pages ?? []));
  const read = new Map();
  for (const { globalSection: { fromPageId } } of wanted) {
    if (read.has(fromPageId)) continue;
    if (!pages.has(fromPageId)) refuse(`page ${fromPageId} is not a page of this funnel, and a global section belongs to one funnel`);
    const r = await gw.call('GET', `/funnels/builder/page/data?pageId=${enc(fromPageId)}`);
    if (!r.ok) refuse(`page ${fromPageId} could not be read (HTTP ${r.status})`, AGAIN);
    read.set(fromPageId, r.json ?? {});
  }
  const taken = [];
  const take = ({ globalSection: { id, fromPageId } }) => {
    const source = read.get(fromPageId);
    const sections = source.sections ?? [];
    const found = sections.find((s) => s.id === id);
    if (!found) refuse(`the section ${id} is not on page ${fromPageId}. Its global sections: ${sections.filter((s) => s.isGlobal === true).map((s) => s.id).join(', ') || 'none'}`);
    if (found.isGlobal !== true) refuse(`the section ${id} on page ${fromPageId} is not a global section: it belongs to that page alone`);
    const section = { ...structuredClone(found), pageId: args.pageId, funnelId: args.funnelId, locationId: args.locationId };
    section.general = { ...section.general, sectionStyles: section.general?.sectionStyles ?? '' };
    taken.push({ section, source });
    return section;
  };
  return { take, lend: (pageData) => { for (const { section, source } of taken) lendStyle(pageData, section, source); } };
}
