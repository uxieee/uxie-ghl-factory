// The triggers of an account, from each workflow's own list.
//
// HighLevel's search index misses triggers: a draft that holds one is not found (bl-1515), and switched-off triggers are not in the
// steps although their workflows are counted (bl-1496). "No workflow uses this trigger" is an answer that people act on. So for triggers
// the list of every workflow is read too, and both are joined.
//
// One read for each workflow, a few at once: MOST_WORKFLOWS of them, or more when the caller asks for it. What was not read is always told: `complete` is true only
// when the workflow list was read to its own count and every trigger list answered with a list.

export const MOST_WORKFLOWS = 200;
const MOST_ON_REQUEST = 1000;
/** How many workflows one call reads: `limit` can raise it, never lower it, because it also counts the rows of the search index. */
export const mostFor = (limit) => Math.min(MOST_ON_REQUEST, Math.max(MOST_WORKFLOWS, Math.floor(limit) || 0));
const AT_ONCE = 5;
const PAGE = 100;

const enc = encodeURIComponent;
const listIn = (json) => [json, json?.triggers, json?.data].find(Array.isArray) ?? null;
const outcome = async (run) => { try { return await run(); } catch (e) { return { ok: false, status: null, thrown: String(e?.message ?? e) }; } };
const reason = (r) => r.thrown ?? `HTTP ${r.status}`;

/** The workflows of the account, by the builder's own list. Without the two include keys it leaves whole workflows out. */
async function readWorkflows(gw, account, most) {
  const found = new Map();
  let count = null;
  while (found.size < most) {
    const query = new URLSearchParams({ type: 'workflow', limit: String(PAGE), offset: String(found.size), sortBy: 'name', sortOrder: 'asc', includeCustomObjects: 'true', includeObjectiveBuilder: 'true' });
    const r = await outcome(() => gw.call('GET', `/workflow/${enc(account)}/list?${query}`));
    const rows = r.ok ? r.json?.rows : null;
    if (!Array.isArray(rows)) return { rows: [...found.values()], count, stopped: r.ok ? 'an answer without a list' : reason(r) };
    if (typeof r.json.count === 'number') count = r.json.count;
    const before = found.size;
    for (const w of rows) { const id = w.id ?? w._id; if (id) found.set(id, { id, name: w.name ?? null, status: w.status ?? null, folderId: w.parentId ?? null }); }
    if (found.size === before || (count !== null && found.size >= count)) break;
  }
  return { rows: [...found.values()], count, stopped: null };
}

/**
 * Every trigger of these types, from the lists of the workflows themselves.
 * Returns {complete, workflows: how many the account has (null when HighLevel does not say), read, notRead: how many were not read (null
 * when unknown), left: how many are beyond `most`, failed: [{id, name, why}], listed: the ids in the list of workflows, wholeList: was it read to its end, stopped: why the workflow list ended early, triggers: [{id, type, name, active, conditions, workflow}]}.
 */
export async function readTriggerRoster({ gw, account, types, most = MOST_WORKFLOWS }) {
  const list = await readWorkflows(gw, account, most);
  const wanted = new Set(types);
  const flows = list.rows.slice(0, most);
  const triggers = new Map(flows.map((w) => [w.id, []]));
  const failed = [];
  const todo = [...flows];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let w = todo.shift(); w; w = todo.shift()) {
      const { id, name } = w;
      const r = await outcome(() => gw.call('GET', `/workflow/${enc(account)}/trigger?${new URLSearchParams({ workflowId: id })}`));
      const rows = r.ok ? listIn(r.json) : null;
      if (!rows) { failed.push({ id, name, why: r.ok ? 'an answer with no list' : reason(r) }); continue; }
      triggers.set(id, rows.filter((t) => t?.deleted !== true && wanted.has(t?.type))
        .map((t) => ({ id: t.id ?? t._id ?? null, type: t.type, name: t.name ?? null, active: t.active ?? null, conditions: t.conditions ?? [], workflow: w })));
    }
  }));
  const read = flows.length - failed.length;
  const notRead = list.count === null ? null : Math.max(list.count - read, failed.length);
  const left = flows.length >= most ? Math.max((list.count ?? 0) - flows.length, 0) : 0;
  return { complete: notRead === 0, listed: new Set(list.rows.map((w) => w.id)), wholeList: list.count !== null && !list.stopped && !left && list.rows.length >= list.count, workflows: list.count, read, notRead, most, left, failed, stopped: list.stopped, triggers: [...triggers.values()].flat() };
}

const MOST_GONE = 30;
/** The search index keeps the triggers of deleted workflows (bl-462). A workflow is gone when the whole list lacks it AND its own read answers 404. */
export async function goneWorkflows({ gw, account, roster, ids }) {
  const gone = new Set(), strange = [...new Set(ids)].filter((id) => id && !roster.listed.has(id)); let unsure = strange.length;
  if (roster.wholeList) for (const id of strange.slice(0, MOST_GONE)) { const r = await outcome(() => gw.call('GET', `/workflow/${enc(account)}/${enc(id)}`)); if (r.status === 404) gone.add(id); if (r.ok || r.status === 404) unsure -= 1; }
  const why = !roster.wholeList ? 'the list of workflows was not read to its end' : strange.length > MOST_GONE ? `one call reads ${MOST_GONE} of them, or a read failed` : `${unsure === 1 ? 'it is' : 'they are'} not in the list of workflows, and ${unsure === 1 ? 'its own read' : 'their own reads'} failed`;
  return { gone, notKnown: unsure ? `It is not known if ${unsure} workflow${unsure === 1 ? '' : 's'} of these rows still exist${unsure === 1 ? 's' : ''}: ${why}. ${unsure === 1 ? 'Its' : 'Their'} rows are counted.` : '' };
}
const goneWords = (returns, n) => (returns === 'workflows' ? `${n} workflow${n === 1 ? '' : 's'} of the search index no longer exist${n === 1 ? 's. Its' : '. Their'} triggers start nothing and are not counted.`
  : `${n} trigger${n === 1 ? ' belongs to a workflow' : 's belong to workflows'} that no longer exist${n === 1 ? 's. It starts nothing and is' : '. They start nothing and are'} not counted.`);
/** n rows were left out; notKnown: the sentence on rows that nobody could judge. */
export const goneLine = (returns, n, notKnown) => { const say = [n ? goneWords(returns, n) : '', notKnown].filter(Boolean).join(' '); return say ? { gone: say } : {}; };

/** What a short roster leaves open, in words; null for a complete one. */
export function rosterWarning({ complete, workflows, read, notRead, most, left, failed, stopped }) {
  if (complete) return null;
  const how = notRead === null ? `The triggers of ${read} workflows were read, and HighLevel does not say how many there are`
    : `The triggers of ${notRead} of ${workflows} workflows were not read${left ? `: one call reads ${most}` : ''}`;
  const over = workflows - MOST_ON_REQUEST;
  const goOn = !left ? 'Call again, or read those workflows with export_workflow.' : over <= 0 ? `To read all of them: the same call with limit: ${workflows}.`
    : `${most < MOST_ON_REQUEST ? `The same call with limit: ${MOST_ON_REQUEST} reads the most that one call can, and ` : ''}${over} stay unread: read those with export_workflow.`;
  const named = failed.slice(0, 10).map((f) => `'${f.name ?? f.id}' (${f.id}): ${f.why}`).join('; ');
  return `${how}${stopped ? `; the list of workflows stopped early (${stopped})` : ''}${named ? `. Not readable: ${named}${failed.length > 10 ? `, and ${failed.length - 10} more` : ''}` : ''}. `
    + `So "no workflow uses it" is not proven. ${goOn}`;
}

/**
 * The rows of the search index and the roster, each workflow or trigger once. `source` says who has it: 'search index', 'trigger list' or
 * 'both'. `indexed`: the rows of the tool, {id, …} for workflows and {workflowId, stepId, …} for steps.
 */
export function joinRoster({ returns, indexed, roster }) {
  const rows = new Map();
  if (returns === 'steps') {
    const key = (workflowId, stepId) => `${workflowId}::${stepId}`;
    for (const r of indexed) rows.set(r.workflowId == null || r.stepId == null ? r : key(r.workflowId, r.stepId), { ...r, source: 'search index' });   // a row without ids stands for itself
    for (const t of roster.triggers) {
      const k = key(t.workflow.id, t.id), old = rows.get(k);
      rows.set(k, old ? { ...old, active: t.active, source: 'both' }
        : { workflowId: t.workflow.id, stepId: t.id, type: t.type, docType: 'trigger', name: t.name, attributes: { conditions: t.conditions }, active: t.active, source: 'trigger list' });
    }
    return [...rows.values()];
  }
  for (const w of indexed) rows.set(w.id ?? w, { ...w, source: 'search index' });
  for (const t of roster.triggers) {
    const { id, name, status, folderId } = t.workflow;
    const row = rows.get(id) ?? { id, name, status, paused: null, folderId, source: 'trigger list' };
    if (row.source === 'search index') row.source = 'both';
    (row.triggers ??= []).push({ id: t.id, name: t.name, type: t.type, active: t.active, conditions: t.conditions });      // as the trigger-overlap check takes them
    rows.set(id, row);
  }
  return [...rows.values()];
}
