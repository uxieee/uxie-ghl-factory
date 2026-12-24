// Buttons that lead nowhere (bl-1104). HighLevel saves and shows a button without a target. Most such clicks do nothing. A popup button whose popup is missing opens the first popup of the page, unless that popup is empty (bl-1599). Seven buy buttons on
// a live sales page did so, and no build, no edit and no audit said a word. The keys of each action: corpus funnels/30-types/button.md.
import { ACTION_VALUES, CLICK_ACTION_PROPS, clickActionOf } from './funnel-pages.mjs';

const MOST = 10;
const valueOf = (v) => (v !== null && typeof v === 'object' && 'value' in v ? v.value : v);
const isSet = (v) => (typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== false);
const textOf = (n) => { const text = String(valueOf(n.extra?.text) ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim(); return text.length > 40 ? `${text.slice(0, 40)}…` : text; };

/** Why the target of `action` is missing, or null. */
function missing(action, extra, { page, steps, isLast }) {
  const get = (key) => valueOf(extra[key]);
  const step = () => { const id = get('stepPath'); return !isSet(id) ? 'it names no step' : steps && !steps.some((s) => s.id === id) ? `its step ${id} is not in this funnel` : null; };
  const address = () => { const url = get('visitWebsite')?.url; return isSet(url) && url.trim() !== '#' ? null : 'it has no address'; };
  switch (action) {
    case 'url': return address();
    case 'step-path': case 'go-to-funnel-step': return step();
    case 'go-to-next-funnel-step': return isLast ? 'the funnel has no step after this one' : null;
    case 'openPopup': { const id = get('popupId'); if (isSet(id) && page.popups.has(id)) return null; return missingPopup(id, page); }
    case 'sell-product': {
      if (!isSet(get('productId')?.id ?? get('productId'))) return 'it has no product';
      const then = get('saleAction'); const why = then === 'url' ? address() : then === 'step-path' ? step() : null;
      return why && `after the sale: ${why}`;
    }
    case 'buy-now': case 'add-to-cart': return isSet(get('storeProductId')) ? null : 'it has no product';
    case 'go-to-product-collection': return isSet(get('storeCollectionId')) ? null : 'it has no collection';
    case 'click-to-call': case 'click-to-sms': return isSet(get('phoneNumber')) ? null : 'it has no phone number';
    case 'click-to-mail': return isSet(get('emailAddress')) ? null : 'it has no mail address';
    case 'download-file': return isSet(get('downloadFile')?.fileUrl) ? null : 'it has no file';
    case 'scroll-to-element': { const id = get('scrollToElement'); return !isSet(id) ? 'it names no element' : page.ids.has(id) ? null : `its element is not found in the content of this page${page.hasGlobal ? '; a global section can hold it: the funnel keeps its own copy of one' : ''}`; }
    case 'show-hide-element': return isSet(get('hideElements')) || isSet(get('showElements')) ? null : 'it names no element';
    case 'hide-element': return isSet(get('hideElements')) ? null : 'it names no element';
    case 'show-element': return isSet(get('showElements')) ? null : 'it names no element';
    default: return ACTION_VALUES.includes(action) ? null : `its action ${/^[\w-]{1,40}$/.test(action) ? action : ''} is one that HighLevel does not know`;
  }
}

const popupNode = (p) => (p.elements ?? []).find((e) => e.id === p.id) ?? (p.elements ?? [])[0];
const popupName = (p) => { const title = String(popupNode(p)?.title ?? '').trim(); return title || p.id; };
const bgUrl = (node) => { const bg = valueOf(node?.extra?.bgImage); return typeof bg === 'string' ? bg.trim() : String(bg?.url ?? bg?.value ?? '').trim(); };
/** Current preview code shows a popup when it has children or a background image URL. */
const popupShows = (p) => ((popupNode(p)?.child ?? []).length > 0) || bgUrl(popupNode(p)) !== '';
/** A popup id that the page does not hold. Current page code (read 2026-12-25) opens the first popup of popupsList; a first popup with no children and no background image never shows. */
export function missingPopupWhy(id, pageData) {
  const rows = pageData?.popupsList ?? [];
  const head = !isSet(id) ? 'it names no popup' : 'its popup is not on this page';
  if (!rows.length) return head;
  const names = rows.map(popupName), first = rows[0], named = names.join(', ');
  return popupShows(first) ? `${head}; a click opens the first popup (${popupName(first)}). The popups of this page: ${named}` : `${head}; the first popup of this page is empty (${popupName(first)}). The popups of this page: ${named}`;
}
function missingPopup(id, page) { return missingPopupWhy(id, { popupsList: page.popupRows }); }

const REFS = { openPopup: 'popupId', 'sell-product': 'productId', 'buy-now': 'storeProductId', 'add-to-cart': 'storeProductId', 'go-to-product-collection': 'storeCollectionId' };
/** The buttons of a page that lead nowhere: [{id, text, why, ref?}]. ref: the key that should name a product or a popup. steps, pageId: the steps of the funnel, when they are known, and the page. */
export function deadButtons(pageData, { steps = null, pageId = null } = {}) {
  const groups = [...(pageData?.sections ?? []), ...(pageData?.popupsList ?? [])]; const nodes = groups.flatMap((g) => g.elements ?? []);
  const popupRows = pageData?.popupsList ?? [];
  const page = { popups: new Set(popupRows.map((p) => p.id)), popupRows, ids: new Set([...groups.map((g) => g.id), ...nodes.map((n) => n.id)]), hasGlobal: groups.some((g) => g.isGlobal === true) };
  const at = (steps ?? []).findIndex((s) => (s.pages ?? []).some((p) => (p?.id ?? p?._id ?? p?.pageId ?? p) === pageId));
  const context = { page, steps, isLast: at !== -1 && at === steps.length - 1 };
  return nodes.flatMap((n) => {
    if (n?.meta !== 'button' && !CLICK_ACTION_PROPS[n?.meta]) return [];
    const action = clickActionOf(n); const isNone = !isSet(action) || action === 'none';
    if (isNone && n.meta !== 'button') return [];
    const why = isNone ? 'it has no action' : missing(action, n.extra ?? {}, context);
    return why ? [{ id: n.id, text: textOf(n), why, ...(REFS[action] && !why.startsWith('after') ? { ref: REFS[action] } : {}) }] : [];
  });
}

/** {nodes, more?, warning} for an answer, or null. The warning is one sentence that can stand first. */
export function deadButtonsNote(rows) {
  if (!rows.length) return null;
  const nodes = rows.slice(0, MOST).map(({ ref, ...row }) => row); const more = rows.length - nodes.length; const isOne = rows.length === 1;
  return { nodes, ...(more ? { more } : {}),
    warning: `${rows.length} button${isOne ? '' : 's'} of this page lead${isOne ? 's' : ''} nowhere: ${nodes.slice(0, 5).map(({ id, text, why }) => `${text ? `"${text}" ` : ''}(${id}: ${why})`).join(', ')}${rows.length > 5 ? `, and ${rows.length - 5} more` : ''}. ${[rows.some(({ why }) => /first popup/.test(why)) && 'A popup button whose popup is missing opens the first popup of the page, unless that popup is empty.', rows.some(({ why }) => !/first popup/.test(why)) && 'A click does nothing, unless code of the page reacts to it.'].filter(Boolean).join(' ')}` };
}
