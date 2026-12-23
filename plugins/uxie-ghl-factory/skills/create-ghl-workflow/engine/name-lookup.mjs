// THE one place that turns a name into an id (bl-1511, bl-1590). A name that two things have is never decided here: the caller gets every hit and refuses.
//
// The first hit in the list was taken. On recorded accounts 46 of 1,855 workflows shared a name with another one, and in 29 of these 46 a published one
// stood beside a draft: a step that adds a contact to the wrong workflow, or books on the wrong calendar, is worse than one more call. The same for a stage:
// 11 of 69 stage names stand in more than one pipeline.
import { ENTITY_REGISTRY } from './entities.mjs';
import { CONTACT_ROW_TITLES } from './contact-row-types.mjs';

const text = (v) => String(v ?? '').trim(), low = (v) => text(v).toLowerCase();
const words = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** A field of the account that a contact step can hold. The list names the object of each field; an older row says it in its key. */
const isOfContact = (f) => (f?.model ?? (/^(\w+)\./.exec(f?.fieldKey ?? '')?.[1] ?? 'contact')) === 'contact';
const STANDARD = Object.entries(CONTACT_ROW_TITLES).map(([id, title]) => ({ id, label: id, names: [title], keys: [id, words(id), `contact.${words(id)}`] }));
// "Contact ID" is a choice of the search only; no step can write it.
const CONTACT_ID = { id: 'id', label: 'id', names: ['Contact ID'], keys: ['id', 'contact.id'] };

/** One row: `id` is what a step stores, `label` what a person writes to mean exactly this one. */
const plain = (list, { names = (x) => [x.name], keys = () => [], id = (x) => x.id } = {}) => (lists) => (lists[list] ?? []).map((x) => ({ id: id(x), label: id(x), names: names(x), keys: [id(x), ...keys(x)], row: x }));
const inner = (key) => text(key).replace(/^\{\{\s*|\s*\}\}$/g, '');
/** The agents of one list, of the products that `has` lets in. A list that does not say the product (account-lists.mjs) keeps them all. */
const agents = (has) => (lists) => plain('agents', { names: (x) => [x.name, x.agentName, x.title] })({ agents: (lists.agents ?? []).filter((x) => has(x.about?.product)) });
const ROWS = {
  pipeline: plain('pipelines'),
  stage: (lists) => (lists.pipelines ?? []).flatMap((p) => (p.stages ?? []).map((s) => ({ id: s.id, label: s.id, names: [s.name], keys: [s.id], row: s, of: p }))),
  calendar: plain('calendars'), form: plain('forms'), survey: plain('surveys'), workflow: plain('workflows'), triggerLink: plain('triggerLinks'), funnel: plain('funnels'), product: plain('products'),
  smsTemplate: plain('smsTemplates'), emailTemplate: plain('emailTemplates'), documentTemplate: plain('documentTemplates'), fbPage: plain('fbPages'),
  offer: plain('offers', { names: (x) => [x.name, x.title] }), membershipProduct: plain('membershipProducts', { names: (x) => [x.name, x.title] }), agent: agents(() => true), bot: agents((product) => product !== 'voice'), voiceAgent: agents((product) => product !== 'chat'),
  coupon: plain('coupons', { names: (x) => [x.name], keys: (x) => [x.code] }), customValue: plain('customValues', { keys: (x) => [x.fieldKey, inner(x.fieldKey), inner(x.fieldKey).replace(/^custom_values\./, '')] }),
  phoneNumber: plain('phoneNumbers', { names: (x) => [x.title], id: (x) => x.number }), object: plain('objects', { names: (x) => [x.singular, x.plural], keys: (x) => [text(x.key).replace(/^custom_objects\./, '')], id: (x) => x.key }),
  user: (lists) => (lists.users ?? []).map((u) => ({ id: u.id, label: u.email ?? u.id, names: [u.name, `${u.firstName ?? ''} ${u.lastName ?? ''}`], keys: [u.id, u.email] })),
  contactField: (lists, { isSearch = false } = {}) => [...(lists.customFields ?? []).filter(isOfContact).map((f) => ({ id: f.id, label: f.fieldKey ?? f.id, names: [f.name], keys: [f.id, f.fieldKey] })), ...STANDARD, ...(isSearch ? [CONTACT_ID] : [])],
};
/** The word for more than one of a kind, for a person. A new kind without a word here fails a test. */
export const PLURAL = { pipeline: 'pipelines', stage: 'stages', calendar: 'calendars', form: 'forms', survey: 'surveys', workflow: 'workflows', triggerLink: 'trigger links', funnel: 'funnels', product: 'products', smsTemplate: 'SMS templates', emailTemplate: 'email templates',
  documentTemplate: 'document templates', fbPage: 'Facebook pages', offer: 'offers', membershipProduct: 'membership products', agent: 'agents', bot: 'chat bots', voiceAgent: 'phone agents', coupon: 'coupons', customValue: 'custom values', phoneNumber: 'phone numbers', object: 'custom objects',
  user: 'users', contactField: 'contact fields', lostReasonId: 'lost reasons', callDisposition: 'call dispositions' };
export const KINDS = [...Object.keys(ROWS), ...ENTITY_REGISTRY.filter((e) => e.resolver).map((e) => e.resolver.name)];
/** The rows of a kind: of the table, or of the registry (entities.mjs) for a kind that has its name there. */
function rowsOf(kind, lists, how) {
  if (ROWS[kind]) return ROWS[kind](lists, how);
  const e = ENTITY_REGISTRY.find((x) => x.resolver?.name === kind); if (!e) throw new Error(`no such kind of name: ${kind}`);
  return (Array.isArray(lists[e.key]) ? lists[e.key] : []).map((x) => { const id = e.resolver.value ? e.resolver.value(x) : x.id; return { id, label: id, names: e.resolver.match(x), keys: [id], row: x }; });
}
/** The rows that `query` means: by a key or a name in these letters, else in other letters. One object that two rows hold is one. */
function meant(rows, query) {
  const q = text(query); if (!q) return [];
  for (const same of [(x) => text(x) === q, (x) => low(x) === low(q)]) { const hits = [...new Map(rows.filter((r) => r.id && [...r.keys, ...r.names].some((x) => x && same(x))).map((r) => [r.id, r])).values()]; if (hits.length) return hits; }
  return [];
}

const isPublished = (r) => about(r).status === 'published';
/** What the list says about a thing besides its name (account-lists.mjs). */
const about = ({ row }) => row?.about ?? { status: row?.status, folderId: row?.parentId, changed: row?.updatedAt };
/** One hit for a person to choose: what to write, and what tells it from the others. */
function said(r, lists) {
  const { status, folderId, folderName, changed } = about(r); const day = /^\d{4}-\d\d-\d\d/.exec(text(changed))?.[0];
  const folder = folderName ?? (folderId ? (lists.workflowFolders ?? []).find((f) => f.id === folderId)?.name ?? folderId : undefined);
  const facts = [status, r.of && `pipeline "${text(r.of.name)}"`, folder && `folder "${text(folder)}"`, day && `changed ${day}`].filter(Boolean);
  return `${r.label}${facts.length ? ` (${facts.join(', ')})` : ''}`;
}
const MOST = 20, NEAR = 5;
/** How much two names have in common, from 0 to 1: the pairs of letters that stand in both. A name inside the other one counts as near. */
const pairs = (v) => { const s = low(v).replace(/[^\p{L}\p{N}]+/gu, ' '), out = new Map(); for (let i = 0; i + 1 < s.length; i += 1) { const p = s.slice(i, i + 2); out.set(p, (out.get(p) ?? 0) + 1); } return { s, out, n: Math.max(0, s.length - 1) }; };
function alike(a, b) { if (!a.n || !b.n) return a.s && a.s === b.s ? 1 : 0; let same = 0; for (const [p, n] of a.out) same += Math.min(n, b.out.get(p) ?? 0); const dice = (2 * same) / (a.n + b.n); return a.s.length > 2 && (b.s.includes(a.s) || (b.s.length > 2 && a.s.includes(b.s))) ? Math.max(dice, 0.7) : dice; }
/** The names that come nearest to what was written, the nearest first. A name that has little in common with it is no help. */
function nearest(rows, query) {
  const q = pairs(query); return rows.map((r) => { const [best] = r.names.filter(text).map((name) => ({ name, near: alike(q, pairs(name)) })).sort((a, b) => b.near - a.near); return { r, ...best }; })
    .filter((x) => x.near >= 0.3).sort((a, b) => b.near - a.near || (text(a.name) < text(b.name) ? -1 : 1)).slice(0, NEAR);
}

/**
 * What does `query` mean on this account?
 *
 * kind:   a key of ROWS (pipeline, stage, calendar, workflow, user, bot, voiceAgent, form, …), or the name of a resolver in entities.mjs (lostReasonId, …).
 * query:  a name, or a key or an id of the thing. Exact letters go first.
 * lists:  the lists of the account, as `rows()` of account-lists.mjs gives them. Only the lists of this kind are looked at; the folders of the
 *         workflows only when two of them have the name.
 * how:    { pipeline } for a stage: the name or the id of its pipeline; only that one is looked at. { isSearch } for a field of a find_contact.
 *
 * → { id }              one thing has the name
 *   { among: [text] }   more than one: one line for each, the id first. Published ones stand first. NOBODY chooses here: refuse, and print choicesOf().
 *   { known: [text] }   none, and the account (or the named pipeline) has 20 or fewer of this kind: "name" = id
 *   { near: [text], total, kinds }   none, and there are more: the five nearest names, and how many of which kind there are. For a contact field always so
 *                         Two of them with one name: with the facts of `among`, so that a person can tell them apart.
 *   {}                  none, and the list holds nothing
 */
export function lookUp(kind, query, lists, how = {}) {
  let rows = rowsOf(kind, lists ?? {}, how);
  if (kind === 'stage' && text(how.pipeline)) {
    const pipe = lookUp('pipeline', how.pipeline, lists); if (pipe.among) return { among: pipe.among, what: 'pipeline' };
    rows = rows.filter((r) => r.of.id === pipe.id);
  }
  const hits = meant(rows, query);
  if (hits.length === 1) return { id: hits[0].id };
  if (hits.length) return { among: [...hits].sort((a, b) => isPublished(b) - isPublished(a)).map((r) => said(r, lists)), ...(hits.some(isPublished) && !hits.every(isPublished) ? { isPublishedFirst: true } : {}) };
  if (!rows.length) return {};
  const what = text(how.pipeline) ? { what: 'pipeline' } : {}, isLong = rows.length > MOST || kind === 'contactField';
  const shown = isLong ? nearest(rows, query) : rows.map((r) => ({ r, name: r.names.find(text) })), isTwin = ({ name }) => shown.filter((x) => low(x.name) === low(name)).length > 1;
  const lines = shown.map((x) => `"${text(x.name)}" = ${isTwin(x) ? said(x.r, lists) : `${x.r.label}${x.r.of && !text(how.pipeline) ? ` (pipeline "${text(x.r.of.name)}")` : ''}`}`);
  return isLong ? { near: lines, total: rows.length, kinds: PLURAL[kind] ?? 'things', ...what } : { known: lines, ...what };
}

/** For the refusal, behind the name: what the caller can write instead. '' when the lists say nothing. */
export const choicesOf = ({ among, known, near, total, kinds, what, isPublishedFirst }) => (among ? ` (${among.length} have ${what ? `the name of the ${what}` : 'this name'}${isPublishedFirst ? ', published ones first' : ''}: ${among.join('; ')}; write one of these${isPublishedFirst || what ? ' ids' : ''})`
  : known ? ` (the ${what ?? 'account'} has: ${known.join('; ')})`
    : total ? ` (none of the ${total} ${kinds} in the ${what ?? 'account'} has this name; ${near.length ? `the nearest: ${near.join('; ')}` : 'no name comes near'})` : '');
/** One entry of `unresolved`: where the name stands, the name, and what lookUp found. What only the refusal prints is not enumerable, so an answer that
 *  holds the entries does not say it twice. */
export function unresolvedEntry(where, name, { among, ...rest } = {}) {
  const entry = { where, name, ...(among ? { among } : {}) };
  for (const key of ['known', 'near', 'total', 'kinds', 'what', 'isPublishedFirst']) if (rest[key] !== undefined) Object.defineProperty(entry, key, { value: rest[key], enumerable: false });
  return entry;
}
/** What to do about them, for the refusal. Nothing is made or renamed for a name that two things have: the thing is there, and only its id is missing. */
export function nextStepFor(entries) {
  const names = (list) => [...new Set(list.map((u) => `'${u.name}'`))].join(', '), twice = entries.filter((u) => u.among), nobody = entries.filter((u) => !u.among), both = twice.length && nobody.length;
  return [twice.length ? `${both ? `For ${names(twice)}: write` : 'Write'} the id of the one that you mean; make or rename nothing for it.` : '',
    nobody.length ? `${both ? `For ${names(nobody)}: check` : 'Check'} the spelling. Only when the account really does not have it: make it first, with the user's yes.` : ''].filter(Boolean).join(' ');
}
/** The entries of one answer. The same name in the same field of more steps is one entry with `times`: twelve steps gave twelve times the same sentence. */
export function onceEach(entries) {
  const seen = new Map();
  for (const u of entries) { const key = JSON.stringify([u.where, u.name, choicesOf(u)]), first = seen.get(key); if (first) first.times = (first.times ?? 1) + (u.times ?? 1); else seen.set(key, u); }
  return [...seen.values()];
}
/** The texts of a refusal, "<where> '<name>' (what to write instead)", one for each entry. A list of choices is printed at the first name that needs it, and the others point there. */
export function sayEach(entries, say = (u, choices) => `${u.where} '${u.name}'${choices}`) {
  const printed = new Map();
  return onceEach(entries).map((u) => {
    const choices = choicesOf(u), hasList = Boolean(u.among || u.known || u.near?.length), at = hasList ? printed.get(choices) : undefined; if (hasList && at === undefined) printed.set(choices, u.name);
    return say(u, `${u.times > 1 ? ` (${u.times} times)` : ''}${choices && at !== undefined ? ` (the same list as at '${at}')` : choices}`);
  });
}
