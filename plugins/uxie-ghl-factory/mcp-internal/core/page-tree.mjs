// Would a page that somebody wrote by hand still open? HighLevel saves nearly everything with 201; the page or its builder then fails, or an
// element shows nowhere (bl-1090). Each function answers a list of faults. The caller compares it with the faults that the page has already.
const isGroup = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const groupsOf = (page) => [...(page.sections ?? []).map((s) => ({ id: s.id, elements: s.elements ?? [], roots: s.metaData?.child })), ...(page.popupsList ?? []).filter(isGroup).map((p) => ({ id: p.id, elements: p.elements ?? [], roots: [p.id] }))];

/** Each element stands in one child list, and can be reached from its section or popup. */
export function treeFaults(page) {
  const faults = [];
  for (const { id, elements, roots } of groupsOf(page)) {
    const byId = new Map(elements.map((e) => [e.id, e])); const seen = new Set();
    if (!Array.isArray(roots)) faults.push(`${id}: metaData has no list \`child\``);
    const visit = (child) => {
      const node = byId.get(child);
      if (!node) return;      // auditPageData names it
      if (seen.has(child)) { faults.push(`${child} stands twice in the child lists, or inside itself`); return; }
      seen.add(child);
      if (['row', 'col'].includes(node.type) && !Array.isArray(node.child)) faults.push(`${child} (${node.type}) has no list \`child\``);
      for (const next of Array.isArray(node.child) ? node.child : []) visit(next);
    };
    for (const root of Array.isArray(roots) ? roots : []) visit(root);
    for (const e of elements) if (!seen.has(e.id)) faults.push(`${e.id} is in no child list of ${id}: it would show nowhere`);
  }
  return faults;
}

const nameOf = (v) => (v === null || v === undefined ? 'nothing' : Array.isArray(v) ? 'a list' : typeof v === 'object' ? ('value' in v ? '{value: …}' : 'a group') : typeof v === 'string' ? 'a text' : typeof v === 'number' ? 'a number' : 'true or false');
const isNumeric = (v) => (typeof v === 'number' || typeof v === 'string') && String(v).trim() !== '' && Number.isFinite(Number(v));
const isEmpty = (v) => v === undefined || v === null || v === '';
/** The places where `now` has another form than `was`: a text in place of {value}, a list in place of a text, nothing in place of a value. */
function formFaults(now, was, path) {
  if (now === was || now === undefined || isEmpty(was)) return [];
  if (Array.isArray(was) !== Array.isArray(now) || isGroup(was) !== isGroup(now) || (isGroup(was) && 'value' in was && !('value' in now))) return [`${path} is ${nameOf(now)}, and it must be ${nameOf(was)}`];
  if (Array.isArray(was)) return now.flatMap((row, i) => formFaults(row, isGroup(row) && row.id !== undefined ? was.find((w) => w?.id === row.id) : was[i], `${path}[${i}]`));
  if (isGroup(was)) return Object.keys(now).flatMap((key) => formFaults(now[key], was[key], `${path}.${key}`));
  return now === null || (typeof now !== typeof was && !(isNumeric(now) && isNumeric(was))) ? [`${path} is ${nameOf(now)}, and it must be ${nameOf(was)}`] : [];
}

const MAY_GO = new Set(['element', 'updated', 'sequence', '_id']);
const goneFrom = (now, was, path) => Object.keys(was ?? {}).filter((key) => !MAY_GO.has(key) && !isEmpty(was[key]) && now?.[key] === undefined).map((key) => `${path} has no \`${key}\` any more; to empty it, leave the key and take away what stands in it`);

/** The form of each part of `page`, compared with the stored page. A new element is compared with the one that it was copied from (`originals`),
 *  else with stored ones of its kind. */
export function shapeFaults(page, stored, originals = new Map()) {
  const faults = [];
  const nodesOf = (p) => [...(p.sections ?? []).flatMap((s) => [s, ...(s.elements ?? [])]), ...(p.popupsList ?? []).filter(isGroup).flatMap((g) => g.elements ?? [])];
  const own = (key) => !['sections', 'popupsList', 'traceId'].includes(key);
  faults.push(...goneFrom(page, stored, 'the page'));
  for (const key of Object.keys(page).filter(own)) faults.push(...(key in stored ? formFaults(page[key], stored[key], key) : [`the page data of HighLevel has no part \`${/^[a-zA-Z]{1,30}$/.test(key) ? key : '…'}\``]));
  const before = new Map(nodesOf(stored).map((n) => [n.id, n]));
  const sample = new Map(); for (const n of nodesOf(stored)) for (const [key, value] of Object.entries(n.extra ?? {})) if (!isEmpty(value) && !sample.has(`${n.meta} ${key}`)) sample.set(`${n.meta} ${key}`, value);
  for (const node of nodesOf(page)) {
    const was = before.get(node.id);
    if (was) {
      const { elements, ...rest } = node; const { elements: _, ...restWas } = was;
      faults.push(...goneFrom(node, was, node.id), ...(isGroup(was.metaData) && isGroup(node.metaData) ? goneFrom(node.metaData, was.metaData, node.id) : []), ...(isGroup(was.general) && isGroup(node.general) ? goneFrom(node.general, was.general, node.id) : []), ...formFaults(rest, restWas, node.id));
    } else for (const [key, value] of Object.entries(node.extra ?? {})) {
      const own = originals.get(node.id)?.extra?.[key]; const like = !isEmpty(own) ? own : sample.get(`${node.meta} ${key}`) ?? (key === 'text' ? { value: '' } : undefined);
      if (like !== undefined && !isEmpty(value) && (nameOf(value) !== nameOf(like))) faults.push(`${node.id}.extra.${key} is ${nameOf(value)}, and it must be ${nameOf(like)}`);
    }
  }
  return faults;
}
