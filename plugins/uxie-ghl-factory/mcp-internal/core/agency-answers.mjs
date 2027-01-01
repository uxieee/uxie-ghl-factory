// Some requests answer for the whole agency: what each client cost, who registered for texts, which accounts there are. Such an answer can say a client by NAME and
// without an id, or keep the id deep inside. The look at the rows of an answer (foreign-accounts.mjs) cannot know that one. So on a server that is bound to sub-accounts:
//   the address   one of AGENCY_ANSWERS is refused before anything is sent, with every method and in every spelling, and no word of the call opens it
//   the answer    of any other request for the agency is held back when it names a client at any depth (agencyAsked, namesClient). The agency can stand in the address or
//                 in the body. When the request names our account too, a name can be our own, and then other rules decide (namesOthers)
//   the rows      of the notifications of a user: only those of our accounts (onlyOurs). The snapshots: raw_request shows no answer that names another account
//                 (showsAccount), and list_snapshots leaves such a name out
// A server that is not bound may read all of it. It may not write, and the bookings of the agency are read with a POST: this one address with this one body counts as a read.
import { CODES, fail } from './errors.mjs';
import { wirePathname } from './send-class.mjs';

/** The addresses, in small letters, what stands in the answer, and sometimes the tool that shows our part of it. An address below one of them is refused too. */
export const AGENCY_ANSWERS = [
  [/^\/blade-platform\/(?:[^/]+\/)*[^/]*(?:agency|company)/, 'the wallet of the agency: bookings with the name of the client, the months and the cards (live 1 January 2027)'],
  [/^\/agency-dashboard-api(?:\/|$)/, 'income and cost of the agency, with the accounts and their money'],
  [/^\/cpaas\/compliance\/a2p-console(?:\/|$)/, 'who registered for US texts, over all sub-accounts (live 1 January 2027)'],
  [/^\/saas-billing-v2\/billing-config\/locations(?:\/|$)/, 'the prices of each sub-account'],
  [/^\/workflow\/[^/]+\/workflow-company-setting\/(?:bulk-)?location-settings(?:\/|$)/, 'the workflow settings of each sub-account'],
  [/^\/snapshots\/locations\/(?:v2\/[^/]+(?:\/available)?|[^/]+)$/, 'the sub-accounts with their names, for a snapshot; the snapshot tools have a limit of their own'],
  [/^\/snapshots\/location-assets\/[^/]+$/, 'the sub-accounts that got a snapshot, with their names', 'The tool get_snapshot_loads with what: "linked" shows the loads of our own accounts and counts the others.'],
  [/^\/voice-ai\/voices\/[^/]+\/agents(?:\/|$)/, 'the agents that use a voice; nobody has read whose they are'],
];
const decoded = (text) => { let out = text; for (let i = 0; i < 6 && /%[0-9a-f]{2}/i.test(out); i += 1) out = out.replace(/%([0-7][0-9a-f])/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16))); return out; };
/** The path in one spelling: every %xx of a plain letter is that letter, also when it was written twice; small letters, no double or last slash, no dots, nothing behind ? # or ;. */
const folded = (path) => { const plain = decoded(String(path ?? '').split(/[?#]/)[0]).split(/[?#]/)[0].replace(/\\/g, '/').replace(/;[^/]*/g, '').replace(/\s/g, '').replace(/\/{2,}/g, '/'); return (wirePathname(plain) ?? plain).toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, ''); };
/** What this address shows of other clients, or null. */
const rowOf = (path) => { const at = folded(path); return AGENCY_ANSWERS.find(([re]) => re.test(at)) ?? null; };
export const agencyAnswer = (path) => rowOf(path)?.[1] ?? null;
const ONLY = 'Only a server that is not bound to sub-accounts shows it, and only the owner of the agency should see it. No word in the call opens it here, and another tool is no way around it: ask the owner to open the page in the agency settings.';
export const refuseAgencyAnswer = (path) => { const [, what, way] = rowOf(path) ?? []; return what === undefined ? null : fail(CODES.LOCATION_FORBIDDEN, `this address answers for the whole agency and can name other clients of the agency (${what})`, way ? `Nothing was sent. ${way} Only a server that is not bound to sub-accounts shows all of them. No word in the call opens it here.` : `Nothing was sent. ${ONLY}`); };
/** An answer of a write that is held back says first that the write is done. `write.makes`: a POST that can make something, and then whoever sends it again makes it twice. `write.id`: what was made, when that is sure. */
export const taken = ({ id, makes } = {}) => `HighLevel has taken this write. Do not send it again${makes ? ': that can make the same thing twice' : ''}. ${id ? `The id of what was made is ${id}. Look at it in HighLevel.` : 'Look for it in HighLevel.'}`;
/** A refusal for an answer. `write`: {id?, makes?} for the answer of a write, and null for a read. */
export const afterSend = (write, detail, nothing, more = '') => ({ ...fail(CODES.LOCATION_FORBIDDEN, detail, `${write ? taken(write) : nothing}${more ? ` ${more}` : ''}`), ...(write ? { wrote: write, ...(write.id ? { madeId: write.id } : {}) } : {}) });
export const heldBack = (write) => afterSend(write, 'this answer is about the agency and names other clients of the agency', 'Nothing is shown, and this request changed nothing.', ONLY);

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), BOOKINGS = /^\/blade-platform\/transactions\/agency-level-transactions\/COMPANY\/([A-Za-z0-9]{20})$/;
/** The one POST that a server without accounts may send: the bookings of the agency. Exactly this address on this host, and exactly this body. */
export function readsAgencyBookings({ method, host, path, body } = {}) {
  const agency = String(method).toUpperCase() === 'POST' && host === 'ai' && typeof path === 'string' ? BOOKINGS.exec(path)?.[1] : undefined; if (!agency) return false;
  let b = body; if (typeof b === 'string') try { b = JSON.parse(b); } catch { return false; }
  return isMap(b) && Object.keys(b).sort().join() === 'companyId,filters,limit,skip,timezone' && b.companyId === agency && isMap(b.filters) && !Object.keys(b.filters).length
    && Number.isInteger(b.limit) && b.limit >= 1 && b.limit <= 100 && Number.isInteger(b.skip) && b.skip >= 0 && typeof b.timezone === 'string' && /^[A-Za-z][\w+-]*(?:\/[\w+-]+){0,2}$/.test(b.timezone);
}

const isText = (v) => typeof v === 'string' && v.trim() !== '', AGENCY_ID = /^(?:company|agency)_?ids?$/i;
/** Every key with its value, and every text, at any depth. */
const someIn = (v, test, key = '') => test(key, v) || (v !== null && typeof v === 'object' && Object.entries(v).some(([k, x]) => someIn(x, test, Array.isArray(v) ? key : k)));
/** Does this request ask for the agency? 'agency': yes, and for none of our accounts. 'ours': it names the agency by its id, and our account too. Null: no.
 *  The body counts as well. It makes no address milder: an address for the agency without our account stays 'agency', whatever the body says. */
export function agencyAsked(path, body, companyId, allowed) {
  const text = decoded(String(path)), words = text.split(/[^\w-]+/), ours = words.some((w) => allowed.has(w)), isAgency = (v) => isText(companyId) && v === companyId;
  let sent = body; if (typeof body === 'string') try { sent = JSON.parse(body); } catch { /* no JSON: the text itself */ }
  const isAbout = /(?:^|[/?&[.])(?:compan(?:y|ies)|agenc(?:y|ies))(?:_?ids?)?(?=[/?=&\].]|$)/i.test(text);
  if (!ours && (words.some(isAgency) || isAbout)) return 'agency';
  if (!words.some(isAgency) && !isAbout && !someIn(sent, (key, v) => isAgency(v) || (AGENCY_ID.test(key) && isText(v)))) return null;
  return ours || someIn(sent, (_, v) => typeof v === 'string' && allowed.has(v)) ? 'ours' : 'agency';
}
const NAME = /^(?:location|sub_?account|client|account|business)_?names?$/i, HOLDER = /^(?:top_?)?(?:location|sub_?account|client|account)s?$/i, ID = /^(?:location|sub_?account)_?ids?$/i;
/** A text that can be a name: it holds a letter. */
const isWord = (v) => typeof v === 'string' && /\p{L}/u.test(v);
/** Does an answer name a client at any depth? isOther(id): an account that the server knows as another one. An object that names one of ours speaks of ours. */
export function namesClient(json, allowed, isOther) {
  const own = (o) => Object.values(o).some((v) => typeof v === 'string' && allowed.has(v)), said = (v) => (typeof v === 'string' && v.trim() !== '') || (Array.isArray(v) && v.some(said));
  const visit = (v, holder = false) => {
    if (typeof v === 'string') return isOther(v); if (Array.isArray(v)) return v.some((x) => visit(x, holder)); if (!isMap(v)) return false;
    if (holder && !own(v) && ['name', 'title'].some((k) => said(v[k]))) return true;
    return Object.entries(v).some(([key, x]) => isOther(key) || (HOLDER.test(key) && Array.isArray(x) && x.some((w) => isWord(w) && !allowed.has(w))) || (NAME.test(key) && !own(v) && said(x)) || (ID.test(key) && [x].flat().some((id) => typeof id === 'string' && /^[A-Za-z0-9]{20}$/.test(id) && !allowed.has(id))) || visit(x, HOLDER.test(key)));
  };
  return visit(json);
}

const isAccount = (v) => typeof v === 'string' && /^(?=.*[A-Za-z])[A-Za-z0-9]{20}$/.test(v);
/** A name as it is compared: case and blanks made equal. */
export const sameName = (v) => String(v).normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
/** A key that is the word of a field (status, locationName). Any other key can be a name: {"Client A": 5}. */
const IS_FIELD = /^[a-z_$][A-Za-z0-9_$]*$/;
/** Does an answer hold a known account of somebody else, at any depth and under any key: its id, or exactly its name? */
export const namesKnown = (json, isOther, otherNames) => someIn(json, (key, v) => isOther(key) || (!IS_FIELD.test(key) && otherNames.has(sameName(key))) || (typeof v === 'string' && (isOther(v) || otherNames.has(sameName(v)))));
/**
 * The same for a request that names the agency and our account. Most such answers speak of our account, and a name can be our own or that of a place, a page or a person.
 * Our account in the request makes the look no weaker for what is known: with the whole list of the accounts, each known id and each known name holds the answer back (namesKnown).
 * So does an id of an account that nobody knows, in a field for an account, and a locationName or subAccountName that is none of our names. A bare name under accounts or
 * clients that is no known account may go: it can be one of our own ad accounts. Without the whole list the caller takes namesClient, as for a request without our account.
 * Only the ids of the object that a create has made are left out of that look (withoutMade in foreign-accounts.mjs).
 */
export function namesOthers(json, allowed, ourNames, isOther, otherNames) {
  if (namesKnown(json, isOther, otherNames)) return true; const own = (o) => Object.values(o).some((v) => typeof v === 'string' && allowed.has(v));
  const visit = (v) => { if (Array.isArray(v)) return v.some(visit); if (!isMap(v)) return false; const ours = own(v);
    return Object.entries(v).some(([key, x]) => (/^(?:location|sub_?account)_?id$/i.test(key) && isAccount(x) && !allowed.has(x)) || (!ours && Boolean(ourNames) && /^(?:location|sub_?account)_?names?$/i.test(key) && [x].flat().some((w) => isWord(w) && !allowed.has(w) && !ourNames.has(sameName(w)))) || visit(x)); };
  return visit(json);
}
/** A user can open several accounts, and the answer lists their ids (roles.locationIds). Such a list keeps what is not of a known other account; the rest is counted. It must not go back as the new list of the user: userFault (foreign-accounts.mjs) stops that. */
export function withoutOtherIds(json, isOther) {
  let hidden = 0; const visit = (v) => (Array.isArray(v) ? v.map(visit) : !isMap(v) ? v : Object.fromEntries(Object.entries(v).map(([key, x]) => [key, /^(?:location|sub_?account)_?ids$/i.test(key) && Array.isArray(x) && x.every((id) => typeof id === 'string') ? x.filter((id) => !isOther(id) || (hidden += 1, false)) : visit(x)])));
  const shown = visit(json); return hidden && isMap(shown) ? { ...shown, hiddenOutsideBinding: hidden } : hidden ? shown : json;
}

/** What an address of the snapshots answers with: 'gallery', the public templates; 'parts', the names of the parts of one snapshot; 'rows', the snapshots themselves. Null: another address. */
export const snapshotAddress = (path) => { const at = folded(path); return !/^\/snapshots(?:-appengine)?(?:\/|$)/.test(at) ? null : /^\/snapshots\/snapshot-templates(?:\/|$)/.test(at) ? 'gallery'
  : /^\/snapshots\/(?:assets|v2\/prefetchassets|prefetchassets|snapshot-ipp-assets|snapshot-asset-dependencies|snapshot-asset-mapper)\/|^\/snapshots\/[^/]+\/(?:assets|assets-status|restricted-assets|conflicts)$|^\/snapshots\/location-assets\/[^/]+\/assets-list$|^\/snapshots-appengine\/snapshot\/[^/]+\/(?:get_assets|conflicts)$/.test(at) ? 'parts' : 'rows'; };

const ACCOUNT = /^(?:source_?)?(?:location|sub_?account|alt)_?ids?$/i;
/** Does an answer name an account that is none of ours, in a field for an account? For the snapshots: a snapshot says from which account it was made. */
export const showsAccount = (json, allowed) => someIn(json, (key, v) => ACCOUNT.test(key) && isAccount(v) && !allowed.has(v));
/** The notifications of a user come from every account that this person may open. Only the rows that name an account, and only ours, stay; the rest is counted. */
export function onlyOurs(json, allowed, isOther) {
  let hidden = 0; const hide = () => { hidden += 1; return false; };
  const isOurs = (row) => { let said = 0; return !someIn(row, (key, v) => { if (typeof v !== 'string') return false; if (!ACCOUNT.test(key)) return isOther(v); said += 1; return !allowed.has(v); }) && said > 0; };
  const visit = (v) => {
    if (Array.isArray(v)) return v.filter((x) => (isMap(x) ? isOurs(x) : !someIn(x, (_, t) => typeof t === 'string' && isOther(t))) || hide()).map((x) => (Array.isArray(x) ? visit(x) : x));
    if (!isMap(v)) return typeof v === 'string' && isOther(v) ? (hide(), null) : v;
    if (Object.keys(v).some((key) => ACCOUNT.test(key))) return isOurs(v) ? v : (hide(), null);
    return Object.fromEntries(Object.entries(v).map(([key, x]) => [key, visit(x)]));
  };
  const shown = visit(json); return isMap(shown) ? { ...shown, hiddenOutsideBinding: hidden } : { rows: shown, hiddenOutsideBinding: hidden };
}
