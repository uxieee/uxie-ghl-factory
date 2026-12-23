// Can people open the page? For build_funnel_page, in both modes, after it saved the content of a page.
//
// A published version is not a public page: HighLevel shows it only at an address that is open, and edit_funnel hides each new page. So the
// answer says "published" and "verified" only when a read shows an open address. Else its first sentence says that nobody can open the page
// yet, and names the call that opens it.
import { readFunnel, readLookups } from './funnel-ops.mjs';
import { hiddenPageNote, isHidden, rowsIn } from './public-state.mjs';
import { readBack, readCall } from './read-back.mjs';

/**
 * { hidden, note }: false = an address is open; true = two reads in a row show it hidden; null = not known. `funnel` saves a read, if the
 * caller has it. HighLevel can list an address late, so one read proves only an open one. Else it reads again, as the public guard does:
 * three reads at most, 1.5 seconds in all. `waits`: readBackWaits(deps), for this check alone.
 * The address of a step shows the FIRST page of the step. A second one (the variation of a split test) has only its own.
 */
export async function pageAddress({ gw, args, funnel: given = null, waits }) {
  const { locationId, funnelId, pageId, stepId } = args;
  const at = { locationId, funnelId };
  let funnel = given;
  const isFirstPage = async () => {
    funnel = given ?? (await readFunnel(gw, locationId, funnelId)).funnel;
    const pages = funnel.steps.find((s) => s.id === stepId).pages;
    if (!pages.includes(pageId)) throw new Error('the funnel does not show the page on its step yet');
    return pages[0] === pageId;
  };
  let last = null;
  const read = async () => {
    const before = last;
    last = null;      // a read that fails is not one of two in a row
    const { res, rows: found } = await readLookups(gw, locationId, funnelId);
    if (!res?.ok || !(Array.isArray(res.json) || Array.isArray(res.json?.data))) throw new Error('no list of addresses');
    const all = rowsIn(found);
    const own = all.filter((r) => r.typeId === pageId);
    const ofStep = all.filter((r) => r.typeId === stepId);
    const isOpen = (r) => !isHidden(r);
    if (own.some(isOpen) || (ofStep.some(isOpen) && await isFirstPage())) return { open: true };
    const rows = ofStep.some(isOpen) ? own : [...ofStep, ...own];
    last = rows.map((r) => r.id).sort().join();
    return { rows, listed: all.length, hidden: rows.length > 0 && last === before };
  };
  const { delays, sleep } = waits();
  const { value } = await readBack({ read, saved: (v) => v.open || v.hidden, delays: delays.slice(0, 3), sleep });
  if (value?.open) return { hidden: false, note: null };
  if (value?.hidden) return { hidden: true, note: hiddenPageNote({ rows: value.rows, account: locationId, funnelId, pageId, stepId }) };

  const unknown = (why, next) => ({ hidden: null, note: `It is not known if people can open the page: ${why}. ${next ?? `Read ${readCall({ tool: 'get_funnel', args: { ...at, view: 'lookups' } })} in a minute.`}` });
  if (!value) return unknown('its addresses could not be read');
  if (value.rows.length) return unknown('HighLevel did not show the same addresses twice in a row');
  // Only a funnel that a read shows without a domain, and without any address, gets the advice to set one.
  funnel ??= await readFunnel(gw, locationId, funnelId).then((r) => r.funnel, () => null);
  if (!funnel || funnel.domainId || value.listed) return unknown('HighLevel lists no address for it');
  return unknown('HighLevel lists no address for it, and its funnel has no domain', `An address comes with a domain: ${readCall({ tool: 'edit_funnel', args: { ...at, op: 'settings', settings: { domainId: '<the id of the domain>' }, confirm: true } })}.`);
}

/** The answer of the tool. published: { versionId, … } of the version that a read showed as live, or null for a draft.
 *  attention: sentences that a reader must see first. */
export function pageAnswer(answer, { address, published = null, attention = [] }) {
  const result = { ...(attention.length ? { attention: attention.join(' ') } : {}), ...answer };
  if (address.hidden === false) return published ? { ...result, published } : result;
  // The preview says that the call publishes. That does not stand here.
  const { attention: first, note, willPublish, publicState, ...rest } = result;
  return { ...(first ? { attention: first } : {}), publicState: { note: address.note, hidden: address.hidden, ...(published ? { liveVersion: published.versionId } : {}) }, ...(published ? {} : { note, willPublish }), ...rest };
}
