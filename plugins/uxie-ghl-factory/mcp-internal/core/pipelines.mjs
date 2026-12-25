// Pipeline edit planning for edit_pipeline — pure: no gateway, no catalogue. tools.mjs fetches the
// pipeline row, calls planPipelineEdit, and does the writes and the read-back.
//
// Every rule here is a measured behaviour of PUT /opportunities/pipelines/{pipelineId}
// (knowledge corpus pipelines-opportunities/20-api/pipelines.md, sandbox 2026-09-02 and 2026-09-25):
//   - the body is the GET row TRIMMED: id, position, dateAdded, dateUpdated, locationId are refused
//     at the top level, while each stage keeps its id and its 0-based integer position;
//   - `stages` is a FULL REPLACE: a stage with an id is updated in place, one without is created, and
//     one left out is DELETED — its cards silently move to the first stage, with no audit row;
//   - if ANY stage lacks stageWinProbability, EVERY supplied probability is discarded and the array is
//     rewritten as (i + 1) / (n + 1) * 100;
//   - stages must hold at least one element; names are 1–255 characters and unique case-insensitively
//     (the UI's rule);
//   - colorRenderMode is none | dot | bg-tint, stages[].color a #RRGGBB string;
//   - the top-level showInFunnel / showInPieChart are DERIVED: the UI sends each as "any stage has it on" on
//     every save, and the dashboards read only this pair (a false pair hides the pipeline from the Funnel and
//     Stage-distribution widgets). It is stored: one UI save turned a stale false/false into true/true (live
//     2026-09-29), so this module always recomputes it;
//   - a stage added in the UI starts with both charts on and colour #64748B.
import { readBack } from './read-back.mjs';

export const COLOR_RENDER_MODES = ['none', 'dot', 'bg-tint'];
const TOP_LEVEL = ['name', 'showInFunnel', 'showInPieChart', 'useOpportunityProbability', 'colorRenderMode'];
const DERIVED = ['showInFunnel', 'showInPieChart'];
export const NEW_STAGE_COLOR = '#64748B';
const STAGE_PROPS = ['name', 'stageWinProbability', 'color', 'showInFunnel', 'showInPieChart'];
const HEX = /^#[0-9A-Fa-f]{6}$/;

const trimName = (s) => (typeof s === 'string' ? s.trim() : s);

/**
 * Merge the caller's edit onto the pipeline row GET returned.
 * Returns { errors: string[] } or { body, diff, removed: [{id, name, moveCardsTo}], final: [stage] }.
 */
export function planPipelineEdit(row, edit = {}) {
  const errors = [];
  const current = Array.isArray(row?.stages) ? row.stages : [];
  const byId = new Map(current.map((s) => [s.id, s]));

  const update = edit.updateStages ?? [];
  const add = edit.addStages ?? [];
  const remove = edit.removeStages ?? [];

  for (const u of update) if (!byId.has(u?.id)) errors.push(`updateStages: no stage ${u?.id} on this pipeline`);
  for (const r of remove) if (!byId.has(r?.id)) errors.push(`removeStages: no stage ${r?.id} on this pipeline`);
  const removeIds = new Set(remove.map((r) => r?.id));
  for (const u of update) if (removeIds.has(u?.id)) errors.push(`stage ${u.id} is both updated and removed`);
  const dupe = (list) => list.map((x) => x?.id).filter((id, i, a) => a.indexOf(id) !== i);
  for (const id of new Set([...dupe(update), ...dupe(remove)])) errors.push(`stage ${id} appears more than once in one list`);

  const kept = current.filter((s) => !removeIds.has(s.id));
  const keptIds = new Set(kept.map((s) => s.id));
  for (const r of remove) {
    if (r?.moveCardsTo !== undefined && !keptIds.has(r.moveCardsTo)) {
      errors.push(`removeStages ${r.id}: moveCardsTo must be an existing stage that is kept (got ${r.moveCardsTo})`);
    }
  }

  // Existing stages, with updates applied, in their current order.
  const updates = new Map(update.map((u) => [u.id, u]));
  let final = kept.map((s) => {
    const u = updates.get(s.id) ?? {};
    const out = { ...s };
    for (const k of STAGE_PROPS) if (u[k] !== undefined) out[k] = k === 'name' ? trimName(u[k]) : u[k];
    return out;
  });

  if (edit.stageOrder !== undefined) {
    const order = edit.stageOrder;
    const same = Array.isArray(order) && order.length === final.length && new Set(order).size === order.length
      && order.every((id) => keptIds.has(id));
    if (!same) errors.push('stageOrder must list every KEPT existing stage id exactly once (new stages are placed with afterStageId)');
    else final = order.map((id) => final.find((s) => s.id === id));
  }

  for (const a of add) {
    const stage = { name: trimName(a?.name), stageWinProbability: a?.stageWinProbability,
      showInFunnel: a?.showInFunnel ?? true, showInPieChart: a?.showInPieChart ?? true, color: a?.color ?? NEW_STAGE_COLOR };
    if (a?.afterStageId === undefined) { final.push(stage); continue; }
    const at = final.findIndex((s) => s.id === a.afterStageId);
    if (at < 0) { errors.push(`addStages "${stage.name}": afterStageId ${a.afterStageId} is not a kept stage`); continue; }
    final.splice(at + 1, 0, stage);
  }

  if (!final.length) errors.push('a pipeline must keep at least one stage');
  const seen = new Map();
  for (const s of final) {
    if (typeof s.name !== 'string' || s.name.length < 1 || s.name.length > 255) errors.push(`stage name must be 1–255 characters (got ${JSON.stringify(s.name)})`);
    const key = String(s.name).toLowerCase();
    if (seen.has(key)) errors.push(`two stages would be named "${s.name}" (names are unique, case-insensitively)`);
    seen.set(key, true);
    const p = s.stageWinProbability;
    if (typeof p !== 'number' || !Number.isFinite(p) || p < 0 || p > 100) {
      errors.push(`stage "${s.name}" needs stageWinProbability 0–100 — GHL rewrites EVERY stage's probability to an even ramp when one is missing`);
    }
    if (s.color !== undefined && !HEX.test(String(s.color))) errors.push(`stage "${s.name}": color must be #RRGGBB (got ${s.color})`);
  }

  for (const k of DERIVED) if (edit[k] !== undefined) {
    errors.push(`${k} at pipeline level is derived from the stages (true when any stage has it on, as the GHL UI sends it); set it per stage in updateStages / addStages instead`);
  }
  const top = {};
  for (const k of TOP_LEVEL) if (!DERIVED.includes(k) && row?.[k] !== undefined) top[k] = row[k];
  for (const k of TOP_LEVEL) if (!DERIVED.includes(k) && edit[k] !== undefined) top[k] = k === 'name' ? trimName(edit[k]) : edit[k];
  if (typeof top.name !== 'string' || !top.name || top.name.length > 255) errors.push('pipeline name must be 1–255 characters');
  if (top.colorRenderMode !== undefined && !COLOR_RENDER_MODES.includes(top.colorRenderMode)) {
    errors.push(`colorRenderMode must be one of ${COLOR_RENDER_MODES.join(', ')}`);
  }

  if (errors.length) return { errors };

  const stages = final.map((s, position) => {
    const out = { name: s.name, position, showInFunnel: s.showInFunnel ?? true, showInPieChart: s.showInPieChart ?? false,
      stageWinProbability: s.stageWinProbability };
    if (s.id) out.id = s.id;
    if (s.color !== undefined) out.color = s.color;
    return out;
  });
  const body = { ...top, showInFunnel: stages.some((s) => s.showInFunnel === true), showInPieChart: stages.some((s) => s.showInPieChart === true), stages };
  return { body, final: stages, removed: remove.map((r) => ({ id: r.id, name: byId.get(r.id)?.name, moveCardsTo: r.moveCardsTo })),
    diff: diffPipeline(row, body) };
}

/** What changes, in names beside ids. */
export function diffPipeline(row, body) {
  const top = [];
  for (const k of TOP_LEVEL) if (body[k] !== undefined && body[k] !== row?.[k]) top.push({ field: k, before: row?.[k] ?? null, after: body[k] });
  const before = new Map((row?.stages ?? []).map((s, i) => [s.id, { ...s, index: i }]));
  const after = new Set(body.stages.filter((s) => s.id).map((s) => s.id));
  const changed = [], added = [];
  body.stages.forEach((s, index) => {
    if (!s.id) { added.push({ name: s.name, position: index, stageWinProbability: s.stageWinProbability }); return; }
    const b = before.get(s.id);
    const fields = STAGE_PROPS.filter((k) => s[k] !== undefined && s[k] !== b[k]).map((k) => ({ field: k, before: b[k] ?? null, after: s[k] }));
    if (b.index !== index) fields.push({ field: 'order', before: b.index, after: index });
    if (fields.length) changed.push({ id: s.id, name: s.name, fields });
  });
  const removed = [...before.values()].filter((s) => !after.has(s.id)).map((s) => ({ id: s.id, name: s.name }));
  return { pipeline: top, stagesChanged: changed, stagesAdded: added, stagesRemoved: removed };
}

/** Compare the intended body with the row read back afterwards. Returns a list of mismatches. */
export function verifyPipeline(body, row) {
  const bad = [];
  if (!row) return ['the pipeline is missing from the list after the write'];
  for (const k of TOP_LEVEL) if (body[k] !== undefined && row[k] !== body[k]) bad.push(`${k}: sent ${JSON.stringify(body[k])}, read back ${JSON.stringify(row[k])}`);
  const got = row.stages ?? [];
  if (got.length !== body.stages.length) bad.push(`stage count: sent ${body.stages.length}, read back ${got.length}`);
  const sorted = [...got].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  body.stages.forEach((s, i) => {
    const r = s.id ? got.find((g) => g.id === s.id) : sorted[i];
    if (!r) { bad.push(`stage "${s.name}" (${s.id ?? 'new'}) is missing after the write`); return; }
    for (const k of STAGE_PROPS) if (s[k] !== undefined && r[k] !== s[k]) bad.push(`stage "${s.name}" ${k}: sent ${JSON.stringify(s[k])}, read back ${JSON.stringify(r[k])}`);
    if (s.id && sorted.indexOf(r) !== i) bad.push(`stage "${s.name}" is at index ${sorted.indexOf(r)}, sent at ${i}`);
  });
  return bad;
}

/**
 * True when the ONLY thing wrong with a read-back is that it has not caught up yet, in one of two shapes:
 *  - SHORT: fewer stages stored than sent, every stored stage matches what was sent, and the only complaints are the
 *    count and stages that are not there yet. GHL's pipeline list can trail a PUT by a moment (a real edit answered
 *    "stage count: sent 8, read back 7" though the write had landed);
 *  - LONG, after a removal: `removedIds` are the stages this edit removed, and the stale list still shows exactly those
 *    (and nothing else extra); the count and the shifted positions are the only other complaints.
 * Anything else — a wrong name, a wrong probability, a stage in the wrong place, an extra stage nobody removed — is a
 * real mismatch.
 */
export function isReadBackLag(body, row, mismatches, removedIds = []) {
  if (!row || !mismatches?.length) return false;
  const got = row.stages ?? [];
  if (got.length < body.stages.length) {
    return mismatches.every((m) => m.startsWith('stage count:') || (/^stage ".*" \(.*\) is missing after the write$/.test(m)));
  }
  if (got.length === body.stages.length || !removedIds.length) return false;
  const sent = new Set(body.stages.map((s) => s.id).filter(Boolean));
  const extra = got.filter((s) => !sent.has(s.id));
  if (!extra.length || !extra.every((s) => removedIds.includes(s.id))) return false;
  return mismatches.every((m) => m.startsWith('stage count:') || /^stage ".*" is at index \d+, sent at \d+$/.test(m));
}

/** What this module compares of a pipeline, as one text: two reads with the same text show the same state. */
const stateOf = (row) => JSON.stringify([TOP_LEVEL.map((k) => row?.[k] ?? null), [...(row?.stages ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)).map((s) => [s.id, ...STAGE_PROPS.map((k) => s[k] ?? null)])]);

/** True when a read shows, in every compared field, the state from before a write that asked for something else: the list has not caught up, or the write was not applied. */
export const isOldState = (body, row, before) => Boolean(row && before) && verifyPipeline(body, before).length > 0 && stateOf(row) === stateOf(before);

/** Read-back delays after the write, ms: about 3 s in total before a short read is called "not confirmed yet". */
export const READBACK_DELAYS_MS = [0, 500, 1000, 1500];
/** While the list still shows the whole old state, two more reads follow (about 9 s in all): on 2026-12-25 a new stage name was not in the first read, though HighLevel had accepted it. */
export const OLD_STATE_DELAYS_MS = [...READBACK_DELAYS_MS, 2500, 3500];

/**
 * Read the pipeline back after a write, re-reading a short answer a few times. Returns { row, mismatches, attempts,
 * lag } where `lag` is true only when the last read was still short and nothing else was wrong (see isReadBackLag).
 * With `before` (the row the edit was planned from), a read that still shows that whole old state is read again too, and
 * `old` says that the last read was still so. That is not `lag`: nobody can tell a late list from a write that HighLevel
 * accepted and did not apply, so the caller must not call it done.
 * `read` returns { row } or { failure }; a failure is passed straight back.
 */
export async function readBackWithBackoff({ read, body, before = null, removedIds = [], sleep, delays = before ? OLD_STATE_DELAYS_MS : READBACK_DELAYS_MS }) {
  let last = null;
  const r = await readBack({
    read: async (attempt) => {
      const { failure, row } = await read();
      const mismatches = failure ? null : verifyPipeline(body, row);
      last = failure ? { failure } : { row, mismatches, attempts: attempt, lag: mismatches.length > 0 && isReadBackLag(body, row, mismatches, removedIds), ...(before ? { old: isOldState(body, row, before) } : {}) };
      return last;
    },
    saved: (v) => !v.failure && !v.mismatches.length,
    stop: ({ error }) => error !== null || Boolean(last.failure) || !(last.old || (last.lag && last.attempts < READBACK_DELAYS_MS.length)),
    delays, sleep,
  });
  if (r.error) throw r.error;
  return last;
}

/** How long after an edit this process sent, a shorter list is read as "still catching up" rather than "someone removed stages". */
export const RECENT_WRITE_MS = 20000;
/** The same after an edit that no read has shown (`unseen`): two minutes. A list that is later than that is no base for a second edit, and the answer of the first one says so. */
export const UNSEEN_WRITE_MS = 120000;

/** True when `row` still looks like it predates `lastWrite`: fewer stages than were sent, a removed stage still listed, or the whole state from before that write. */
export function isStaleBase(row, lastWrite) {
  const got = row.stages ?? [];
  return got.length < lastWrite.count || got.some((s) => (lastWrite.removedIds ?? []).includes(s.id)) || isOldState(lastWrite.body ?? {}, row, lastWrite.body ? lastWrite.before : null);
}

/**
 * The read an edit is PLANNED from can lag too: the list of a pipeline this process just edited may still show the old
 * stages, and a whole-pipeline PUT built from it silently drops the stage the last edit added (measured 2026-09-30: a
 * lagged read after an accepted add, then the next edit erased that stage). The same holds for a REMOVAL: a stale list
 * still shows the removed stage, and an edit built from it would put it back. So when this process sent
 * `lastWrite.count` stages a moment ago and the list shows fewer, OR still shows a stage in `lastWrite.removedIds`,
 * OR still shows the whole state from before that write (a second rename would then put the first old name back),
 * re-read a few times; if it is still stale the caller must not write. Returns { row, stale, attempts } or { failure }.
 */
export async function readBaseWithBackoff({ read, lastWrite, now = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delays = READBACK_DELAYS_MS }) {
  const recent = lastWrite && now - lastWrite.at <= (lastWrite.unseen ? UNSEEN_WRITE_MS : RECENT_WRITE_MS);
  let last = null;
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await sleep(delays[i]);
    const r = await read();
    if (r.failure) return { failure: r.failure };
    last = { row: r.row, attempts: i + 1 };
    if (!recent || !r.row || !isStaleBase(r.row, lastWrite)) return { ...last, stale: false };
  }
  return { ...last, stale: true };
}

/**
 * Cards that reached the landing stage without being counted (T12, sweep 2026-09-29). The search index lags a write by
 * seconds, so a card created just before a stage is removed is invisible to every count; GHL then moves it to the
 * pipeline's first stage and nothing says so. After the write, a card in the landing stage that was NOT in the
 * pre-write snapshot of the whole pipeline, and that already existed when the write started, is exactly that card
 * (or one created in the landing stage in the same few seconds — the caller is told to check).
 */
export function strayArrivals({ snapshotIds, landingCards, writeStartedAt }) {
  const seen = new Set(snapshotIds);
  const t0 = Date.parse(writeStartedAt);
  return (landingCards ?? []).filter((c) => {
    if (!c?.id || seen.has(c.id)) return false;
    const added = Date.parse(c.dateAdded ?? c.createdAt ?? '');
    return !Number.isFinite(added) || !Number.isFinite(t0) || added <= t0;
  }).map((c) => ({ id: c.id, name: c.name, dateAdded: c.dateAdded ?? c.createdAt ?? null }));
}

/** Cards of a pipeline snapshot that sit in a stage being removed — GHL would move them to the first stage (T12). */
export function cardsInRemovedStages(rows, removedStageIds) {
  const gone = new Set(removedStageIds);
  return (rows ?? []).filter((c) => c && gone.has(c.pipelineStageId));
}
