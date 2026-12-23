// Ids beside a global section that comes from another page (bl-1094). A full build numbers its elements the same way on every page, so a header
// that our tool made has the ids that our own sections would get here (6 of 81 recorded ones). With one id twice, a style, a click and an edit
// reach the wrong element. The borrowed section keeps its ids, because the funnel knows it by them; the page's own elements move out of the way.
import { idRenamer, renameDeep } from './page-structure.mjs';

const refuse = (message, remediation) => { throw Object.assign(new Error(message), { remediation }); };
const idsOf = (group) => new Set([group.id, ...(group.elements ?? []).map((e) => e.id)]);
const groupsOf = (page) => [...(page.sections ?? []), ...(page.popupsList ?? [])];

/** Two global sections with one id in both cannot stand on one page: neither of them may change. */
function refuseShared(a, b) {
  const others = idsOf(b); const id = [...idsOf(a)].find((x) => others.has(x));
  if (id) refuse(`the global sections ${a.id} and ${b.id} have elements with the same id (${id}), so they cannot stand on one page`, 'Nothing was written. Take one of them. For the other one, clone the section in the page builder and save the clone as a global section: it gets ids of its own.');
}
export function refuseSharedIds(borrowed) {
  borrowed.forEach((a, i) => borrowed.slice(i + 1).forEach((b) => refuseShared(a, b)));
}

/** The first letters for the ids of a full build that no borrowed id begins with. The same build gives the same letters again. */
export function lettersBeside(borrowed) {
  const ids = borrowed.flatMap((section) => [...idsOf(section)]);
  const isFree = (letter) => !ids.some((id) => new RegExp(`-${letter}\\d+(?:R\\d+)?(?:C\\d+)?[\\dA-Z]*$`).test(id));
  const first = (letters) => letters.find(isFree) ?? refuse('the global sections use every form of id that this tool gives', 'Nothing was written. Build the page without them first, then add each one with the edit op append-section.');
  return { forSections: first([...'STUVWXYZ']), forPopups: first([...'PQJKLMN']) };
}

const NAMED = ['nodeId', 'parentId', 'after', 'before', 'popupId'];
/**
 * Before a borrowed section goes onto a stored page: { page, edits, newIds }. Each element of the page with an id that the section has too gets
 * a new one, wherever the page names it. The edits of the call name the elements as the page had them before.
 */
export function makeRoom(page, borrowed, edits) {
  const wanted = new Set(borrowed.flatMap((section) => [...idsOf(section)])); const known = new Set(borrowed.map((s) => s.id));
  const globals = (page.sections ?? []).filter((s) => s.isGlobal === true);
  // The section itself stands here already: the op append-section says so.
  for (const own of globals) if (!known.has(own.id)) for (const section of borrowed) refuseShared(own, section);
  const taken = new Set([...wanted, ...groupsOf(page).flatMap((g) => [...idsOf(g)])]); const newIds = new Map();
  for (const group of groupsOf(page)) if (group.isGlobal !== true) for (const id of idsOf(group)) if (wanted.has(id) && !newIds.has(id)) {
    let n = 1; while (taken.has(`${id}N${n}`)) n += 1;
    taken.add(`${id}N${n}`); newIds.set(id, `${id}N${n}`);
  }
  if (!newIds.size) return { page, edits, newIds };
  const rename = idRenamer(newIds); const { sections, ...rest } = page;
  const moved = { ...renameDeep(rest, rename), sections: sections.map((s) => (s.isGlobal === true ? s : renameDeep(s, rename))) };
  const first = edits.findIndex((e) => e.op === 'append-section' && known.has(e.section?.globalSection?.id));
  const put = (v) => (typeof v === 'string' ? newIds.get(v) ?? v : Array.isArray(v) ? v.map(put) : v);
  const ownEdits = edits.map((e, i) => {
    const clear = i <= first ? [...NAMED, 'order'] : [];
    const { section, ...others } = e; const text = { ...others, ...(section?.globalSection ? {} : { section }) }; for (const key of clear) delete text[key];
    let id = null; renameDeep(text, (s) => { if (rename(s) !== s) id ??= [...newIds.keys()].find((old) => idRenamer(new Map([[old, '']]))(s) !== s); return s; });
    if (id) refuse(`edits[${i}] names ${id}. An element of this page has this id, and an element of the global section too, so it is not clear which one is meant`, `Nothing was written. Add the global section in a call of its own. Its answer names the new ids of your elements (newIds); then make the other edits.`);
    return { ...e, ...Object.fromEntries(clear.filter((k) => e[k] !== undefined).map((k) => [k, put(e[k])])) };
  });
  return { page: moved, edits: ownEdits, newIds };
}
