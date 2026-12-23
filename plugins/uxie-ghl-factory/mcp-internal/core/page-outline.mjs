// What stands on a funnel page, without the page (get_funnel view page). The data of a page can be 1.5 MB; to change one element an agent needs
// its id, its kind and the first words of its text. A secret in a text is shown as in every read: as the mark.
import { scrubSecrets } from './errors.mjs';
import { nearOf, placesWithoutCase, textsOf } from './page-text.mjs';

const FIRST = 80;
const PAGE = 50;
const plain = (html) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const animationOf = (node) => { const name = node?.class?.entranceAnimation?.value; return name ? { animation: String(name).split(' ').pop().replace('animate__', '') } : {}; };

/** { sections, elements, total, nextOffset? }. search: only the elements with this text, in any capitals, and what stands around it. */
export function outlineOf(page, { search, limit = PAGE, offset = 0 } = {}) {
  const home = new Map([...(page.sections ?? []).flatMap((s) => (s.elements ?? []).map((e) => [e.id, s.id])), ...(page.popupsList ?? []).flatMap((p) => (p.elements ?? []).map((e) => [e.id, p.id]))]);
  const nodes = [...(page.sections ?? []), ...(page.popupsList ?? [])].flatMap((s) => s.elements ?? []);
  const texts = new Map(); for (const t of textsOf(page)) if (t.nodeId) texts.set(t.nodeId, [...(texts.get(t.nodeId) ?? []), t]);
  const row = (node, hit) => {
    const own = texts.get(node.id) ?? []; const main = own.find((t) => t.field === 'extra.text') ?? own.find((t) => t.field === 'extra.customCode.rawCustomCode');
    const shown = main ? plain(scrubSecrets(main.text)) : '';
    return { id: node.id, meta: node.meta, section: home.get(node.id), ...(hit ? { field: hit.field, near: hit.near } : shown ? { text: shown.length > FIRST ? `${shown.slice(0, FIRST)}…` : shown } : {}), ...(main ? { chars: main.text.length } : {}), ...animationOf(node) };
  };
  const found = search
    ? nodes.flatMap((node) => { for (const t of texts.get(node.id) ?? []) { const [place] = placesWithoutCase(t.text, search); if (place) return [row(node, { field: t.field, near: nearOf(t.text, place, t.text.slice(place.from, place.to)) })]; } return []; })
    : nodes.filter((n) => n.type === 'element').map((node) => row(node));
  const next = offset + limit;
  return {
    ...(search ? {} : { sections: (page.sections ?? []).map((s) => ({ id: s.id, elements: (s.elements ?? []).filter((e) => e.type === 'element').length, ...(s.isGlobal === true ? { isGlobal: true } : {}), ...animationOf(s.metaData) })) }),
    total: found.length, elements: found.slice(offset, next), ...(found.length > next ? { nextOffset: next } : {}),
  };
}
