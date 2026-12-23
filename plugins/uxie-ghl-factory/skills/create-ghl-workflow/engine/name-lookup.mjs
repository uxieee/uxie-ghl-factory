// Which custom field, standard field or user does a name mean? (bl-1511)
//
// The first hit in the list was taken. Real accounts have up to 16 field names twice, often once on the contact and once on the opportunity, so a
// contact step got the id of an opportunity field, or of the wrong one of two. A name that means two things is not resolved: the caller gets both keys.
import { CONTACT_ROW_TITLES } from './contact-row-types.mjs';

const norm = (s) => s.toLowerCase();
const words = (key) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** A field of the account that a contact step can hold. The list names the object of each field; an older row says it in its key. */
const isOfContact = (f) => (f?.model ?? (/^(\w+)\./.exec(f?.fieldKey ?? '')?.[1] ?? 'contact')) === 'contact';

/** The rows of {id, label, names, keys} that `query` means by a name or a key: in these letters, else in other letters. */
function meant(rows, query) {
  const q = String(query ?? '').trim(); if (!q) return [];
  for (const same of [(x) => x === q, (x) => norm(x) === norm(q)]) {
    const hits = [...new Map(rows.filter((r) => [...r.keys, ...r.names].some((x) => x && same(String(x).trim()))).map((r) => [r.id, r])).values()]; if (hits.length) return hits;
  }
  return [];
}

const STANDARD = Object.entries(CONTACT_ROW_TITLES).map(([id, title]) => ({ id, label: id, names: [title], keys: [id, words(id), `contact.${words(id)}`] }));
// "Contact ID" is a choice of the search only; no step can write it.
const CONTACT_ID = { id: 'id', label: 'id', names: ['Contact ID'], keys: ['id', 'contact.id'] };

export const contactFieldsMeant = (customFields, query, { isSearch = false } = {}) => meant([
  ...(customFields ?? []).filter(isOfContact).map((f) => ({ id: f.id, label: f.fieldKey ?? f.id, names: [f.name], keys: [f.fieldKey] })), ...STANDARD, ...(isSearch ? [CONTACT_ID] : []),
], query);

export const usersMeant = (users, query) => meant((users ?? []).map((u) => ({ id: u.id, label: u.email ?? u.id, names: [u.name, `${u.firstName ?? ''} ${u.lastName ?? ''}`], keys: [u.email] })), query);

/** One entry of `unresolved` for a caller: what was named, and with two hits what to write instead. */
export const saysUnresolved = ({ where, name, among }) => `${where} '${name}'${among ? ` (${among.length} have this name: ${among.join(', ')}; write one of these)` : ''}`;
