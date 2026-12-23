// Can people open the page? For build_funnel_page, in both modes, after it saved the content of a page.
//
// A published version is not a public page: HighLevel shows it only at an address that is open, and edit_funnel hides each new page. So the
// answer says "published" and "verified" only when a read shows an open address. Else its first sentence says that nobody can open the page
// yet, and names the call that opens it.
import { readFunnel, readLookups } from './funnel-ops.mjs';
import { hiddenPageNote, isHidden, rowsIn } from './public-state.mjs';
import { readCall } from './read-back.mjs';

/**
 * { hidden, note }: false = an address is open; true = nobody can open the page; null = not known. `funnel` saves a read, if the caller has it.
 * The address of a step shows the FIRST page of the step. A second one (the variation of a split test) has only its own.
 */
export async function pageAddress({ gw, args, funnel = null }) {
  const { locationId, funnelId, pageId, stepId } = args;
  const at = { locationId, funnelId };
  try {
    const { res, rows: found } = await readLookups(gw, locationId, funnelId);
    if (!res?.ok || !(Array.isArray(res.json) || Array.isArray(res.json?.data))) throw new Error('no list of addresses');
    const rows = rowsIn(found);
    let own = rows.filter((r) => r.typeId === pageId);
    const ofStep = rows.filter((r) => r.typeId === stepId);
    if (own.some((r) => !isHidden(r))) return { hidden: false, note: null };
    if (ofStep.some((r) => !isHidden(r))) {
      const { steps } = funnel ?? (await readFunnel(gw, locationId, funnelId)).funnel;
      if (steps.find((s) => s.id === stepId).pages[0] === pageId) return { hidden: false, note: null };
    } else own = [...ofStep, ...own];
    return { hidden: true, note: hiddenPageNote({ rows: own, account: locationId, funnelId, pageId, stepId })
      ?? `No address: nobody can open the page yet, because HighLevel lists no address for it. An address comes with a domain: ${readCall({ tool: 'edit_funnel', args: { ...at, op: 'settings', settings: { domainId: '<the id of the domain>' }, confirm: true } })}. If the funnel has a domain, give the step a path (op update-step).` };
  } catch {
    return { hidden: null, note: `It is not known if people can open the page: its addresses could not be read. Read ${readCall({ tool: 'get_funnel', args: { ...at, view: 'lookups' } })}.` };
  }
}

/** The answer of the tool. published: { versionId, … } of the version that a read showed as live, or null for a draft. */
export function pageAnswer(result, { address, published = null }) {
  if (address.hidden === false) return published ? { ...result, published } : result;
  // The preview says that the call publishes. That does not stand here.
  const { note, willPublish, publicState, ...rest } = result;
  return { publicState: { note: address.note, hidden: address.hidden, ...(published ? { liveVersion: published.versionId } : {}) }, ...(published ? {} : { note, willPublish }), ...rest };
}
