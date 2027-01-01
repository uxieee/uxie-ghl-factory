// Pure driver for edit-mode: turn a list of edit ops into { templates, diff } over an
// existing workflow's templates[]. No I/O — scripts/edit.mjs does the GET/PUT and passes
// the fresh templates in. Keeping this pure makes the op sequencing + diff-merge testable.
import {
  appendStep, deleteStep, insertAfter, modifyStep, renameStep, appendToBranch, moveStep,
  addBranch, deleteContainer, dissolveContainer, deleteBranch, setStepDisabled, disableStepsByType,
  appendSubgraph, insertSubgraphAfter, appendSubgraphToBranch, repairParentKeys,
  insertBefore, insertSubgraphBefore, prependStep, openLoop, nestedLoopText,
  retypeStep, numberNewSteps,
  addStepNote,
  duplicateStep,
  replaceTagInTemplates,
  replaceTagInTriggerConditions,
  replaceFieldIdInTemplates,
  replaceInAttributes,
  resolveBranchTarget,
} from './edit.mjs';
import { compile, buildTrigger } from './compiler.mjs';
import { checkStepOutputRefs } from './step-outputs.mjs';
import { enforceEditConditions } from './condition-check.mjs';
import { enforceDueDates, enforceOneUser } from './due-date.mjs';
import { followStepNumbers, readersThatLost, settleNewReferences } from './step-numbers.mjs';
import { withLoopEnds, stillInTheBody, settleLoops } from './graph-scope.mjs';
import { keepsTheRest, removedSteps } from './edit-net.mjs';
import { resolveIR, isIdBearingFilter, namesBot, plausibleGhlId } from './resolve.mjs';
import { STORED } from './names-to-ids.mjs';
import { mapNodes, walkNodes, IRError } from './ir.mjs';
import { makeUuidV4 } from './idgen.mjs';
import { readContainerForms, readStepForm } from './container-forms.mjs';
import { STICKY_OPS } from './sticky-notes.mjs';
import { SETTINGS_WITH_PARTS, laterPart } from './settings.mjs';
import { checkScheduleTimes } from './trigger-times.mjs';
import { oldStart } from './old-starts.mjs';
export { STICKY_OPS };

// Triggers live in a SEPARATE document from workflowData.templates, with their own CRUD
// endpoints — so a trigger op can't be a templates→templates function like the step ops.
// These ops are partitioned out and planned into request intents instead.
export const TRIGGER_OPS = new Set(['addTrigger', 'deleteTrigger', 'modifyTrigger', 'duplicateTrigger', 'replaceTagInTriggers', 'replaceFieldIdInTriggers']);
// Workflow-LEVEL settings (the Settings tab) live on the workflow document's top level, not in
// workflowData.templates — so they are neither step ops nor trigger ops. partitionOps() lifts
// them out; the commit merges them over the stored values (editCommitBody opts.settingsPatch).
export const SETTINGS_OPS = new Set(['updateSettings']);
// The workflow's own note (Workflow Maps "workflow note"): its own scoped route, not the document PUT.
export const NOTE_OPS = new Set(['setWorkflowNote']);

// The LIVE document as a reference universe for a one-node compile: every step id, and every
// step name that is UNIQUE (a duplicated name maps to null so it can never be guessed). `opRefs`
// are the refs earlier ops in the SAME call authored, mapped to the ids they minted, so op 2 can
// target what op 1 created.
export function externalRefsOf(templates, opRefs = new Map()) {
  const ids = new Set((templates ?? []).map((t) => t.id));
  const byName = new Map();
  for (const t of templates ?? []) {
    if (typeof t.name !== 'string' || !t.name) continue;
    byName.set(t.name, byName.has(t.name) ? null : t.id);
  }
  // An AUTHORED ref always wins a collision with a live step name — overwrite, never skip.
  // Skipping let a live step named 'Tag A' shadow the ref 'Tag A' that an earlier op in the
  // same call had just minted, so op 2 silently targeted the wrong step.
  for (const [ref, id] of opRefs) { ids.add(id); byName.set(ref, id); }
  return { ids, byName };
}

// The same universe as a plain ref->id map, for buildTrigger's `target` resolution.
const refMapFrom = (externalRefs) => {
  const m = new Map();
  for (const id of externalRefs?.ids ?? []) m.set(id, id);
  for (const [name, id] of externalRefs?.byName ?? []) if (id && !m.has(name)) m.set(name, id);
  return m;
};

// ── The account resolver on the EDIT path ─────────────────────────────────────────────────
// resolveIR ran on the BUILD path only, so an edit op naming a pipeline, stage, user or calendar
// had nothing behind it: the name either reached the wire verbatim (F5-09) or was refused with no
// way to satisfy it. These two functions let the edit path run the SAME resolver.

// Does any op carry a NAME the account resolver must turn into an id? Gated because resolving
// reads account lists (account-lists.mjs): an edit with no names reads none for this.
// The resolver of a build answers it: it runs over the ops with an account that knows nothing and notes that somebody asked. A list of
// names of our own was always one kind of name behind (bl-1511: the fields of a contact step, the user of a task, the links of a wait).
export function opsNeedResolution(ops, storedTemplates = []) {
  let needs = false;
  for (const op of ops ?? []) {
    if (namesBot(op?.trigger)) needs = true;
    for (const f of op?.trigger?.filters ?? []) {
      // plausibleGhlId, not looksLikeId: a hyphenated NAME passes looksLikeId and was never resolved.
      if (f?.value !== undefined && isIdBearingFilter(f.field ?? f.on ?? '') && [].concat(f.value).some((v) => !plausibleGhlId(v))) needs = true;
    }
  }
  if (needs) return true;
  const asked = new Proxy({}, { get: () => () => { needs = true; } });
  const steps = (ops ?? []).filter((op) => op?.step || op?.attrPatch || op?.conditions).map(({ trigger, ...op }) => op), after = resolveOps(steps, asked, storedTemplates).ops;
  // A key that a person writes (`user` of a task) moves to the key of the builder also when an id stands in it. No list is read for that.
  const written = (op) => JSON.stringify(op.step?.attributes ?? op.attrPatch ?? {});
  return needs || steps.some((op, i) => written(op) !== written(after[i]));
}

// Run the build path's resolver over the ops. A modifyStep patch is wrapped as a node of the
// STORED step's lean type so the same pipeline/stage rules apply to it.
//
// Node positions are recorded EXPLICITLY per op rather than walked with a running index: `graph`
// holds step nodes and patch nodes interleaved, so a patch between two steps would otherwise
// shift every later step onto the wrong node.
export function resolveOps(ops, resolvers, storedTemplates = []) {
  const LEAN = { internal_update_opportunity: 'update_opportunity', internal_create_opportunity: 'create_opportunity' };
  const typeOf = (id) => { const t = (storedTemplates ?? []).find((x) => x.id === id); return LEAN[t?.type] ?? t?.type; };
  // a UUID-prefix anchor → the full id first, or typeOf misses the stored step and its names go unresolved (final review W6a)
  const cloned = resolvePrefixAnchors(JSON.parse(JSON.stringify(ops ?? [])), storedTemplates);
  cloned.forEach((op, i) => { if (ops[i][INSERT_LIST]) op[INSERT_LIST] = ops[i][INSERT_LIST]; });   // JSON does not carry the symbol
  const graph = [], triggers = [];
  const stepAt = new Map(), patchAt = new Map(), trigAt = new Map();
  cloned.forEach((op, i) => {
    if (op.step) { stepAt.set(i, graph.length); graph.push({ ...op.step, ref: op.step.ref ?? `__op${i}` }); }
    if (op.trigger) { trigAt.set(i, triggers.length); triggers.push({ ...op.trigger, ref: op.trigger.ref ?? `__trg${i}` }); }
    if (op.op === 'modifyStep' && op.attrPatch) {
      patchAt.set(i, graph.length);
      graph.push({ ref: `__patch${i}`, kind: 'action', type: typeOf(op.stepId), attributes: op.attrPatch, [STORED]: (storedTemplates ?? []).find((x) => x.id === op.stepId) });
    }
    // the conditions of a new branch, changed where they stand
    if (Array.isArray(op.conditions)) graph.push({ ref: `__branch${i}`, kind: 'if_else', branches: [{ conditions: op.conditions }] });
  });
  const { unresolved } = resolveIR({ name: '_edit', triggers, graph }, resolvers);
  cloned.forEach((op, i) => {
    if (stepAt.has(i)) { const n = graph[stepAt.get(i)]; if (String(n.ref ?? '').startsWith('__op')) delete n.ref; op.step = n; }
    if (patchAt.has(i)) op.attrPatch = graph[patchAt.get(i)].attributes;
    if (trigAt.has(i)) { const t = triggers[trigAt.get(i)]; if (String(t.ref ?? '').startsWith('__trg')) delete t.ref; op.trigger = t; }
  });
  return { ops: cloned, unresolved };
}

// Trigger-side of replaceFieldId. A custom field id appears in a trigger condition three ways:
// the `contact.<id>` field path, a bare `id`, and (for the generic custom-field row) the `value`.
// Returns null when nothing changed, matching replaceTagInTriggerConditions' convention.
export function replaceFieldIdInTriggerConditions(conditions, oldId, newId) {
  if (!Array.isArray(conditions)) return null;
  let changed = false;
  const out = conditions.map((c) => {
    if (!c || typeof c !== 'object') return c;
    const next = { ...c };
    let hit = false;
    if (typeof c.field === 'string' && c.field === `contact.${oldId}`) { next.field = `contact.${newId}`; hit = true; }
    if (c.id === oldId) { next.id = newId; hit = true; }
    if (typeof c.value === 'string' && c.value === oldId) { next.value = newId; hit = true; }
    if (!hit) return c;
    changed = true;
    return next;
  });
  return changed ? out : null;
}

export function partitionOps(ops) {
  const stepOps = [], triggerOps = [], settingsOps = [], stickyOps = [], noteOps = [];
  for (const raw of ops ?? []) {
    const op = { ...raw, op: canonicalOpName(raw?.op) };
    // The ONE choke point every caller (the MCP tool and the edit CLI) passes through, so a
    // wrong key on ANY op — step, trigger, settings, sticky — refuses the whole call before a
    // single write. applyOp re-checks step ops; that is harmless and keeps the bare function safe.
    checkOpShape(op);
    (TRIGGER_OPS.has(op.op) ? triggerOps : SETTINGS_OPS.has(op.op) ? settingsOps : STICKY_OPS.has(op.op) ? stickyOps : NOTE_OPS.has(op.op) ? noteOps : stepOps).push(op);
    // Find & Replace (tag mode) spans BOTH documents like the UI's "Replace All": the step op
    // rewrites templates; a derived trigger op rewrites every trigger condition carrying the tag.
    if (op.op === 'replaceTag' && op.triggers !== false) triggerOps.push({ op: 'replaceTagInTriggers', oldTag: op.oldTag, newTag: op.newTag });
    // A field id lives in BOTH documents, like a tag — derive the trigger half the same way.
    if (op.op === 'replaceFieldId' && op.triggers !== false) triggerOps.push({ op: 'replaceFieldIdInTriggers', oldId: op.oldId, newId: op.newId });
  }
  return { stepOps, triggerOps, settingsOps, stickyOps, noteOps };
}

// setWorkflowNote → the one scoped write: PUT /workflow/{loc}/update-workflow-note/{wid} {content, updatedByName}.
// Measured 2026-09-29 (knowledge sniffs/workflows-wave1-2026-09-25/live-W24-maps-api.json): the steps are untouched,
// the server stamps createdBy/updatedBy, `content: ""` clears the text, and the write BUMPS the workflow version.
// One per edit; the text is stored as sent.
export function planWorkflowNoteOps(noteOps, { loc, wid } = {}) {
  if (!noteOps?.length) return null;
  if (noteOps.length > 1) throw new Error(`setWorkflowNote: one per edit (got ${noteOps.length}); the note is a single field`);
  const op = noteOps[0];
  if (typeof op.content !== 'string') throw new Error(`setWorkflowNote needs 'content' (a string; "" clears the note)`);
  if (op.updatedByName !== undefined && (typeof op.updatedByName !== 'string' || !op.updatedByName.trim()))
    throw new Error(`setWorkflowNote: 'updatedByName' is the author name shown beside the note — a non-empty string`);
  return { op: 'setWorkflowNote', method: 'PUT',
    path: `/workflow/${encodeURIComponent(loc)}/update-workflow-note/${encodeURIComponent(wid)}`,
    body: { content: op.content, updatedByName: op.updatedByName ?? 'uxie-ghl-factory' } };
}

// Fold `{ op:'updateSettings', settings:{…} }` ops (in order) into ONE patch of Settings-tab keys.
// Validation of keys/values happens at commit (normalizeSettings over stored ⊕ patch), where the
// stored document is known. Returns null when there are no settings ops — the commit body is
// then byte-identical to what it was before this op existed.
export function mergeSettingsOps(settingsOps) {
  if (!settingsOps?.length) return null;
  const patch = {};
  for (const op of settingsOps) {
    if (!op.settings || typeof op.settings !== 'object' || Array.isArray(op.settings))
      throw new Error(`updateSettings needs a 'settings' object, e.g. { "op":"updateSettings", "settings": { "stopOnResponse": true } }`);
    for (const [k, v] of Object.entries(op.settings)) patch[k] = SETTINGS_WITH_PARTS.includes(k) ? laterPart(k, patch[k], v) : v;
  }
  return patch;
}

// Does this edit reference the marketplace rail at all? The caller uses this to decide
// whether to fetch the per-location marketplace index into ctx — the same gate the build
// path applies in orchestrate() (`usesMarketplace`), for the same reason: an edit that
// touches nothing third-party must stay network-identical to what it was before this
// feature existed, with no extra GETs.
//
// Walk the ops' step SUBGRAPHS — never string-scan the serialized ops. A marketplace step
// nested inside an if/else branch of an added container must still be found, and an
// attribute string that merely CONTAINS the text `"marketplace":true` (a pasted JSON body
// in a custom_webhook step, say) must NOT be mistaken for one.
export function opsUseMarketplace(ops) {
  let uses = false;
  const mark = (node) => { if (node?.marketplace === true) uses = true; };
  for (const op of ops ?? []) {
    mark(op?.trigger);
    if (op?.step) walkNodes([op.step], mark);
  }
  return uses;
}

// Resolve which existing trigger an op targets: an explicit triggerId, or a {name}/{type}
// matcher against the live trigger list. Ambiguity is an ERROR, never a silent pick —
// deleting or rewriting the wrong trigger on a live workflow is unrecoverable from here.
export function resolveTrigger(op, existing) {
  const list = existing ?? [];
  const idOf = (t) => t.id ?? t._id;
  if (op.triggerId) {
    const hit = list.find((t) => idOf(t) === op.triggerId);
    if (!hit) throw new Error(`${op.op}: no trigger ${op.triggerId} on this workflow (have: ${list.map(idOf).join(', ') || 'none'})`);
    return hit;
  }
  if (!op.name && !op.type) throw new Error(`${op.op} needs a triggerId, or a name/type to match on`);
  const hits = list.filter((t) => (op.name == null || t.name === op.name) && (op.type == null || t.type === op.type));
  const what = [op.name && `name '${op.name}'`, op.type && `type '${op.type}'`].filter(Boolean).join(' + ');
  if (!hits.length) throw new Error(`${op.op}: no trigger matching ${what} (have: ${list.map((t) => `${t.name}/${t.type}`).join(', ') || 'none'})`);
  if (hits.length > 1) throw new Error(`${op.op}: ${hits.length} triggers match ${what} — pass an explicit triggerId (${hits.map(idOf).join(', ')})`);
  return hits[0];
}

// Turn trigger ops into ordered { method, path, body } intents. Pure — scripts/edit.mjs
// does the I/O. `existing` is the live GET /workflow/{loc}/trigger?workflowId= list, used
// to resolve name/type matchers and to merge on modify.
// FLOW-BOT ENTRY GUARD — a conv_ai_trigger is the entry of a FLOW_BUILDER_BOT's flow, and it is
// LOAD-BEARING in a way no other trigger is: the agent points at this workflow
// (objectiveBuilderWorkflowId) while the workflow points back at the agent (the botId condition).
// Break one half and the bot is orphaned -- it still lists the flow, but nothing enters it.
//
// The GHL UI makes this trigger uneditable and undeletable. THE API DOES NOT. Live-proven
// 2026-08-26 on the designated test account, one attempt each, each read back separately:
//   PUT a different botId          -> 200, applied. The flow now belongs to another agent.
//   PUT type: 'contact_tag'        -> 200, applied. An agent-type workflow whose entry is no
//                                     longer a chat trigger at all, conditions wiped.
// Neither was refused, warned about, or reverted. So the engine has to be the one that refuses:
// there is no server-side guarantee to inherit here.
//
// Hatch: ctx.allowFlowTriggerEdit === true, for the caller who genuinely means it.
const isFlowEntry = (t) => t?.type === 'conv_ai_trigger';
function guardFlowEntry(op, t, ctx) {
  if (ctx?.allowFlowTriggerEdit === true) return;
  if (!isFlowEntry(t)) return;
  const bot = (t.conditions ?? []).find((c) => c?.field === 'botId')?.value;
  const who = bot ? `agent ${bot}` : 'its agent';
  throw new Error(
    `${op.op}: refusing to touch a conv_ai_trigger — this is the entry of a FLOW_BUILDER_BOT flow `
    + `bound to ${who}. GHL's API allows this (live-proven 2026-08-26: rebinding and retyping both `
    + `return 200 and apply) but the flow builder does not, and breaking it orphans the bot: the `
    + `agent keeps objectiveBuilderWorkflowId while nothing can enter the flow. `
    + `Edit the flow through the flow builder, or pass ctx.allowFlowTriggerEdit if you mean it.`);
}

// A trigger's `active` is a READ-ONLY PROJECTION of its own `status` field ("draft"|
// "published") — `active === (status !== "draft")`. Nothing on the per-trigger PUT/POST
// controls `active` directly; `status` is the field that does. buildTrigger's `status:'draft'`
// therefore must never ride an EDIT-path write unexamined —
// see addTrigger/duplicateTrigger (workflowStatus-driven) and modifyTrigger
// (translateActiveToStatus) below, each of which decides `status` for itself rather than
// inheriting whatever buildTrigger happened to hardcode.
//
// requestedActive !== storedActive is a genuine attempted CHANGE; a match, or an absent
// `active`, is not. true -> 'published', false -> 'draft'. Returns undefined (send no
// `status` key at all) for the non-change cases, because absent is the one body shape
// proven to leave `status` — and therefore `active` — unchanged.
function translateActiveToStatus(requestedActive, storedActive) {
  if (requestedActive === undefined || requestedActive === storedActive) return undefined;
  return requestedActive ? 'published' : 'draft';
}

// `workflowStatus` ('draft'|'published') is the TARGET WORKFLOW's own status, needed to
// decide what `status` a freshly-created trigger (addTrigger/duplicateTrigger) should carry.
// planTriggerOps has no way to see the workflow document itself, so every caller passes it in:
// mcp-internal/core/tools.mjs's edit_workflow (`fresh.status`) and scripts/edit.mjs
// (also `fresh.status`). Missing/unrecognised values default to 'draft' — the safe choice for
// a caller not yet updated, and consistent with buildTrigger's own historical default.
// The read-back fields a trigger op asked for, keyed as the STORED row spells them. Scalars come
// from the built body (a `target` ref resolves onto `targetActionId`); stored-shape `conditions`
// are the caller's own rows; authored `filters` are held to their expansion on the body, since
// that is what the wire carries. `active` is deliberately absent — it is a server projection of
// `status`, verified on its own path (tools.mjs triggerSemanticExpectation).
function requestedTriggerFields(patch = {}, body = {}) {
  const out = {};
  for (const k of ['type', 'name', 'masterType', 'targetActionId']) if (patch[k] !== undefined) out[k] = body[k];
  if (patch.target !== undefined) out.targetActionId = body.targetActionId;
  if (patch.conditions !== undefined) out.conditions = patch.conditions;
  else if (patch.filters !== undefined || patch.convTriggerBotId !== undefined) out.conditions = body.conditions;
  return out;
}

// If/Else rows that name a trigger by id ("which trigger fired", conditionType 'trigger').
function ifElseRowsNaming(templates, triggerId) {
  const hits = [];
  for (const t of templates ?? []) {
    if (t?.type !== 'if_else') continue;
    for (const b of t.attributes?.branches ?? []) for (const sg of b?.segments ?? []) for (const c of sg?.conditions ?? []) {
      const v = c?.conditionValue;
      if (c?.conditionType === 'trigger' && (v === triggerId || (Array.isArray(v) && v.includes(triggerId)))) hits.push(`'${t.name ?? t.id}' / branch '${b.name ?? b.id}'`);
    }
  }
  return hits;
}

export function planTriggerOps(triggerOps, { ctx, wid, uid, existing = [], workflowStatus, templates } = {}) {
  const loc = ctx.loc;
  const targetStatus = workflowStatus === 'published' ? 'published' : 'draft';
  return (triggerOps ?? []).flatMap((raw) => {
    const op = { ...raw, op: canonicalOpName(raw?.op) };
    // Re-checked here as well as in partitionOps, so the bare planner is as strict as the tool.
    checkOpShape(op);
    switch (op.op) {
      case 'addTrigger':
        // buildTrigger is the SAME corpus-traced shape the create path posts: the full
        // envelope (schedule_config/masterType/actions/company_age/…) plus expandFilter's
        // condition expansion — including the scalar unwrap that keeps a contact_tag value
        // a plain string. A lean hand-rolled body saves but never attaches.
        //
        // `status` OVERRIDES buildTrigger's own hardcoded 'draft' (correct only on the BUILD
        // path) with the TARGET WORKFLOW's status: 'published' lands the new trigger active
        // immediately (measured 2026-08-28 — no known write ever activated a trigger against
        // an already-published workflow before this); 'draft' keeps draft-first true, so a
        // trigger added to a still-draft workflow stays inactive until the workflow itself
        // publishes. Without this override, addTrigger on an already-published workflow used
        // to create a DEAD trigger — status:'draft' with nothing that would ever flip it,
        // since publishing (the only known activation path) does not re-run on a workflow
        // that is already published.
        {
          const { conditions: verbatim, ...authored } = op.trigger;
          checkScheduleTimes(verbatim, authored.name ?? authored.type, { warn: ctx?.warn });
          const built = buildTrigger(authored, ctx, wid, refMapFrom(ctx?.externalRefs), { objectKey: ctx?.customObjectType ?? null, storedRows: verbatim !== undefined });
          // STORED-SHAPE rows (each carrying its own title/type/operator, as export_workflow
          // returns them) go on the wire verbatim: this is how a trigger is cloned across
          // workflows without re-authoring its rows, and the shape the per-trigger PUT already
          // takes. Ignoring the key would post a trigger with conditions:[] — an R-95 orphan's
          // quieter cousin.
          const body = { ...built, ...(verbatim !== undefined ? { conditions: verbatim } : {}), status: op.trigger.active === false ? 'draft' : targetStatus };
          // `active: false` in the trigger: it is sent as off, also to a published workflow, and the round trip holds the store to it.
          return { op: op.op, method: 'POST', path: `/workflow/${loc}/trigger`, body, requested: requestedTriggerFields(op.trigger, body), ...(op.trigger.active === false ? { staysOff: true } : {}) };
        }
      case 'deleteTrigger': {
        const t = resolveTrigger(op, existing);
        guardFlowEntry(op, t, ctx);
        // bl-419: a "which trigger" If/Else row naming this trigger would be left pointing at nothing (the builder shows it
        // as an empty OR row). `templates` are the document AFTER this call's step ops, so fixing the row in the same call works.
        const naming = op.keepIfElseRows === true ? [] : ifElseRowsNaming(templates, t.id ?? t._id);
        if (naming.length) {
          throw new Error(`deleteTrigger: '${t.name ?? t.id}' is still named by If/Else trigger row(s) in ${naming.join(', ')} — `
            + 'remove those rows first (modifyStep the branches, or deleteBranch; the same call is fine), or pass keepIfElseRows:true '
            + 'on this op to leave them (the builder shows them as empty OR rows).');
        }
        // userId is a REQUIRED query param on the delete (docs/03-endpoints.md §3.5).
        return { op: op.op, method: 'DELETE', path: `/workflow/${loc}/trigger/${t.id ?? t._id}?userId=${uid}`, triggerId: t.id ?? t._id };
      }
      // "Copy Trigger" (trigger ⋯ menu / ⌘V → cloneTriggers, recovered EDIT-RAIL.md): the stored
      // trigger is re-posted with a "(Copy)" name, and an inbound-webhook trigger gets a fresh
      // predeterminedId (its URL must differ).
      //
      // The roster GET `t` came from never carries a `status` key, and an absent `status`
      // lands a trigger ACTIVE on either a draft OR a published workflow (per the measured
      // POST table above planTriggerOps) — wrong for a copy landing on a still-draft
      // workflow. `status` follows the workflow's own state explicitly, same rule as
      // addTrigger, so a copy matches its workflow instead of the absent-status default.
      case 'duplicateTrigger': {
        const t = resolveTrigger(op, existing);
        const old = oldStart(t); if (old) ctx?.warn?.(old);
        const { id: _i, _id: _ii, date_added: _da, date_updated: _du, deleted: _d, ...rest } = t;
        // `name` selects the SOURCE (resolveTrigger); the copy's name is `newName`, default "<name> (Copy)" like the UI.
        // `active: false` is kept for read-back fidelity of the request shape even though the
        // server does not key off it (only `status` does) — see the mechanism note above.
        const body = { ...JSON.parse(JSON.stringify(rest)), name: op.newName ?? `${t.name ?? t.type} (Copy)`, active: false, status: targetStatus, workflow_id: wid };
        if (body.predeterminedId && ctx.idGen) body.predeterminedId = ctx.idGen();
        for (const c of body.conditions ?? []) if (c && typeof c === 'object' && c.field === 'predeterminedId' && ctx.idGen) c.value = body.predeterminedId ?? ctx.idGen();
        return { op: op.op, method: 'POST', path: `/workflow/${loc}/trigger`, body, sourceTriggerId: t.id ?? t._id };
      }
      // derived from a `replaceTag` op: one full-object PUT per trigger whose conditions carry the tag
      case 'replaceTagInTriggers': {
        return existing.flatMap((t) => {
          const conditions = replaceTagInTriggerConditions(t.conditions, op.oldTag, op.newTag);
          if (!conditions) return [];
          const tid = t.id ?? t._id;
          return [{ op: op.op, method: 'PUT', path: `/workflow/${loc}/trigger/${tid}`, triggerId: tid, body: { ...t, conditions, id: tid, _id: t._id ?? tid },
            requested: { conditions }, before: { date_updated: t.date_updated ?? null, updatedAt: t.updatedAt ?? null } }];
        });
      }
      case 'replaceFieldIdInTriggers': {
        return existing.flatMap((t) => {
          const conditions = replaceFieldIdInTriggerConditions(t.conditions, op.oldId, op.newId);
          if (!conditions) return [];
          const tid = t.id ?? t._id;
          return [{ op: op.op, method: 'PUT', path: `/workflow/${loc}/trigger/${tid}`, triggerId: tid, body: { ...t, conditions, id: tid, _id: t._id ?? tid },
            requested: { conditions }, before: { date_updated: t.date_updated ?? null, updatedAt: t.updatedAt ?? null } }];
        });
      }
      case 'modifyTrigger': {
        const t = resolveTrigger(op, existing);
        guardFlowEntry(op, t, ctx);
        const tid = t.id ?? t._id;
        // `target` resolves through buildTrigger's refMap argument, which the edit path now
        // supplies from the LIVE step roster (refMapFrom(ctx.externalRefs)) — an id or a unique
        // step name. It used to be refused outright here because there was no refMap on this
        // path at all, so every `target` hit buildTrigger's REF_DANGLING branch whether or not
        // the ref was valid.
        // TRANSLATE an attempted `active` CHANGE into the field that actually controls it —
        // see translateActiveToStatus above for the full mechanism. A value that MATCHES the
        // stored trigger is a harmless no-op echo (common when a caller round-trips a whole
        // trigger object) and sends no status write, as does the absence of `active`
        // altogether — only a genuine attempted CHANGE produces one.
        const requestedActive = op.trigger?.active;
        const storedActive = t.active ?? false;
        const status = translateActiveToStatus(requestedActive, storedActive);
        // The update PUT wants the FULL trigger object with edits, not a patch. Rebuild
        // through buildTrigger so an edited filter gets the same expansion a fresh create
        // gets, then re-seat the server's identity/envelope fields over the top.
        // STORED-SHAPE rows (trigger.conditions) bypass expandFilter and go on the wire verbatim —
        // this is R-67's proven hand recipe, typed. Author rows (trigger.filters) are expanded
        // like a create. Neither given: the stored rows are re-sent unchanged.
        const verbatimConditions = op.trigger?.conditions;
        checkScheduleTimes(verbatimConditions, op.trigger?.name ?? t.name, { warn: ctx?.warn });
        // bl-384: a custom_date_reminder's date field and schedule live in its stored config, which the rebuild must see —
        // without it every modifyTrigger was refused "needs the contact DATE field".
        const storedCdr = (op.trigger?.type ?? t.type) === 'custom_date_reminder' && op.trigger?.config === undefined
          ? t.custom_date_reminder_config : null;
        const cdrConfig = storedCdr ? { recordType: storedCdr.recordType, field: storedCdr.customDateFieldId,
          customDateFieldType: storedCdr.customDateFieldType, matchYear: storedCdr.matchYear ?? t.match_year,
          offsetDays: storedCdr.offsetDays, runHour: storedCdr.runHour, timezone: storedCdr.timezone } : op.trigger?.config;
        const merged = buildTrigger(
          { type: op.trigger?.type ?? t.type, name: op.trigger?.name ?? t.name, ...(cdrConfig !== undefined ? { config: cdrConfig } : {}),
            masterType: op.trigger?.masterType ?? t.masterType,
            // convTriggerBotId alone names another bot: its row takes the place of the stored one, and every other row stays.
            filters: verbatimConditions !== undefined ? [] : (op.trigger?.filters ?? (op.trigger?.convTriggerBotId ? (t.conditions ?? []).filter((c) => c?.field !== 'botId') : t.conditions) ?? []),
            // NEVER force-activate: a modify that doesn't mention `active` preserves whatever
            // the live trigger already had. There is a standing project rule against enabling
            // anything found off. (`status` above, not this `active` field, is what actually
            // moves the projection — this stays only for read-back fidelity of the request
            // shape the server echoes.)
            active: op.trigger?.active ?? t.active ?? false,
            // Forward the stored target so buildTrigger's own goto-target check sees it. Left
            // unset, a modify of a goto trigger (conv_ai_autonomous_trigger) warned
            // TRIGGER_TARGET: "... is a goto trigger with NO target" on every edit — dishonest,
            // since t.targetActionId in fact survives onto the PUT body below via spread order
            // (`{ ...t, ...merged }`) whether buildTrigger ever saw it or not. An author-supplied
            // targetActionId (a real step id) on the op overrides the stored one. `target` (a
            // ref) is refused above rather than forwarded here — buildTrigger has no refMap on
            // this path to resolve it against.
            // `target` is an id or a UNIQUE NAME of a LIVE step, resolved against the roster the
            // tool seeds into ctx.externalRefs; `targetActionId` is a literal id. Either works now.
            ...(op.trigger?.target
              ? { target: op.trigger.target }
              : { targetActionId: op.trigger?.targetActionId ?? t.targetActionId }),
            ...(op.trigger?.convTriggerBotId ? { convTriggerBotId: op.trigger.convTriggerBotId } : {}) },
          ctx, wid, refMapFrom(ctx?.externalRefs), { objectKey: t.objectKey ?? ctx?.customObjectType ?? null, storedRows: op.trigger?.filters === undefined && (op.trigger?.type ?? t.type) === t.type },
        );
        // buildTrigger hardcodes `status:'draft'` (correct ONLY on the BUILD path — see
        // compiler.mjs's own comment). Left in `merged`, that 'draft' would ride EVERY
        // modifyTrigger PUT and DEACTIVATE the trigger being edited, because `active` is a
        // projection of `status` (`active === (status !== 'draft')`) and status:'draft' is a
        // genuine write, not an echo. Strip it — this PUT sends `status` if, and only if,
        // `status` above says a change was actually requested.
        delete merged.status;
        // the scheduler's own bookkeeping: a rebuild resets last_run to '', which a modify must not do
        if (storedCdr && merged.custom_date_reminder_config) merged.custom_date_reminder_config.last_run = storedCdr.last_run ?? '';
        const body = { ...t, ...merged, ...(verbatimConditions !== undefined ? { conditions: verbatimConditions } : {}),
          id: tid, _id: t._id ?? tid, ...(status !== undefined ? { status } : {}) };
        // WHAT THE CALLER ASKED FOR, field by field, as it will read back. The verifier holds the
        // store to THIS — not to the engine's intent, which is how an ignored key passed
        // verification for a month (R-96: "did what I decided to send arrive" is the wrong
        // question; "did what the caller asked for happen" is the right one).
        const requested = requestedTriggerFields(op.trigger, body, t);
        // D-67: two engine-reported successes, zero writes. When every requested value already
        // matches the stored row there is nothing to send; a PUT here would stamp date_updated
        // (R-96) or not (D-67) and either way "verify" a change that never happened. Planned as a
        // NOOP the caller can see, never as a write.
        const unchanged = Object.entries(requested).every(([k, v]) => JSON.stringify(v) === JSON.stringify(t[k]))
          && status === undefined;
        if (unchanged) {
          return { op: op.op, noop: true, triggerId: tid, requested,
            reason: `every requested value (${Object.keys(requested).join(', ')}) already matches the stored trigger '${t.name ?? tid}' — no PUT sent` };
        }
        return { op: op.op, method: 'PUT', path: `/workflow/${loc}/trigger/${tid}`, triggerId: tid, body, requested,
          // The pre-write row, so a round trip can assert the server's own date_updated MOVED.
          before: { date_updated: t.date_updated ?? null, updatedAt: t.updatedAt ?? null } };
      }
      default: throw new Error(`unknown trigger op: ${JSON.stringify(op.op)}`);
    }
  });
}

/** For the check after an edit of a published workflow (scripts/edit.mjs): may this trigger be switched on? Only one that this edit made as on, known by the
 *  id that HighLevel gave it (`madeId`), or that it was asked to switch on. Everything else that is off was off before, or somebody switched it off or
 *  added it as off meanwhile. */
export function mustBeOn(trigger, { plan = [] }) {
  const id = trigger.id ?? trigger._id;
  return plan.findLast((r) => !r.noop && r.body?.status && (r.method === 'POST' ? r.madeId : r.triggerId) === id)?.body.status === 'published';
}

// planTriggerActivation() does not exist — do not re-add a function that sends a per-trigger
// PUT carrying `active` directly. `active` is a SERVER-MANAGED PROJECTION of the workflow's
// publish state, not a field any PUT body controls: a publish with zero trigger writes still
// activates every trigger sub-second after the publish PUT returns, and a per-trigger PUT
// with `active:false` against a published workflow returns 200 with the trigger reading
// active:true. The field that actually controls it is the trigger's OWN `status` field
// ("draft"|"published") — `active === (status !== "draft")`. Sending `status:"published"` on
// a per-trigger PUT DOES activate a trigger on an already-published workflow, read back clean
// at +0.5s/+2s/+5s; `status:"draft"` deactivates it the same way. A bogus `status` string is
// silently accepted and ignored (200, unchanged) — never trust the 200, always read `active`
// back.
//
// The per-trigger PUT is still genuinely load-bearing for trigger CONTENT (conditions, name,
// targetActionId) — see modifyTrigger above, which uses the same PUT shape for content edits,
// just never sends `active`.
//
// This is the REPAIR rail: publish_workflow (mcp-internal/core/tools.mjs), orchestrate.mjs's
// --publish step, and scripts/edit.mjs's post-add activation check each send this exact PUT —
// one per trigger that STILL reads inactive after the publish PUT's own cascade (the
// workflow-level draft→published transition sets `status:"published"` on every trigger within
// ~0.3s, with no trigger write needed, which usually makes the repair a no-op) — then re-list
// and verify before reporting success. Only a trigger still inactive after that repair is
// reported as a failure; see each call site's own comment for the current wording. The
// round-trip verification is mandatory either way: it is the only thing in this system that
// tells the truth about activation.

// Compile an IR action node into the subgraph the edit ops splice in. A linear step
// compiles to exactly one template; a CONTAINER (find_opportunity with onFound/onNotFound,
// if_else, workflow_split, the multipath waits…) compiles to an entry node plus its
// branch entries and their children.
//
// Reusing compile() — the same function build.mjs runs — is what makes an edit-inserted
// container byte-identical to a freshly-built one. Anything hand-rolled here would drift
// from the compiler's hard-won container shapes (the None node, the enriched conditions,
// the transitions' __branchKey__) the moment either side changed.
//
// assocGuaranteed keeps the throwaway standalone compile from tripping the
// opportunity-association check; the REAL check runs in editCommitBody against the
// whole workflow graph.
export function compileSubgraph(node, ctx) {
  let bare = 0;   // the compiler keeps a written number only for a step with a ref
  const given = new Map([['_edit_step', node.name ?? node.type ?? node.kind ?? 'the new step']]);
  const [whole] = mapNodes([node], (n) => {
    if (n === node || n.ref != null || !Number.isInteger(n.stepIndex)) return n;
    const ref = `_edit_step_${bare += 1}`; given.set(ref, n.name ?? n.type ?? ref);
    return { ...n, ref };
  });
  const own = (text) => String(text).replace(/\b_edit_step(_\d+)?\b/g, (ref) => given.get(ref) ?? ref);   // the author knows the step by its name
  let out;
  try {
    out = compile(
      { name: '_edit', triggers: [], graph: [{ ...whole, ref: node.ref ?? '_edit_step', kind: node.kind ?? 'action', assocGuaranteed: true }] },
      // w6d-8 (bl-893): the subgraph is compiled alone, so its step-output lint cannot see the target's steps. applyOps lints the whole workflow.
      { ...ctx, skipStepOutputCheck: true, ...(typeof ctx?.warn === 'function' ? { warn: (m, ...rest) => ctx.warn(own(m), ...rest) } : {}) },
    );
  } catch (e) { if (typeof e?.message === 'string') e.message = own(e.message); throw e; }
  // `_templates`, not `autoSaveBody.workflowData.templates`: the latter has its terminal
  // `next: null` stripped for the wire (terminals.mjs). Reading the stripped shape here would
  // not break any splice logic — rootTail/scopeChain/inboundOf/branchTargets below are all
  // absent-safe — but it WOULD hand the edit graph an inconsistent node (missing `next` on a
  // terminal it inherits, e.g. an empty find_opportunity Not-Found transition) next to every
  // other node in the graph that still carries `next: null`. `_templates` keeps every node
  // compileSubgraph hands off in the SAME in-memory convention as the rest of the graph.
  // See compiler.mjs's `_templates` comment for the aliasing hazard this shortcut carries.
  const tpls = out._templates;
  // The compiled scope's head: the only node the flattener left unparented.
  const head = tpls.find((t) => (t.parentKey === null || t.parentKey === undefined) && t.parent == null) ?? tpls[0];
  const isContainer = Array.isArray(head.next);
  // A Loop is placed like one plain step, and its next is its own first body step: openLoop gives it the body back once it stands
  // in its place, because only there is it known what comes after it (bl-1056).
  const isLoop = head.type === 'loop';
  const entry = { ...head };
  // the edit op re-wires graph POSITION; drop the standalone values. A container's
  // next[] is not position — it's the branch wiring, and it stays.
  delete entry.order; delete entry.parentKey; delete entry.parent;
  if (!isContainer) delete entry.next;
  if (!isContainer && !isLoop && tpls.length !== 1)
    throw new Error(`edit-add: '${node.type}' compiled to ${tpls.length} templates but its entry has no branch array — unsupported shape`);
  return { entry, templates: [entry, ...tpls.filter((t) => t.id !== head.id)], isContainer, isLoop, bodyEntry: isLoop ? head.next ?? null : null, refMap: out._refMap };
}

// Back-compat: compile a step known to be LINEAR. Container types now have a real path
// (compileSubgraph + the subgraph splices), so reaching this with one is a caller bug.
export function compileStep(node, ctx) {
  const sub = compileSubgraph(node, ctx);
  if (sub.isContainer || sub.isLoop)
    throw new Error(`compileStep: '${node.type}' is a container — use compileSubgraph() and a subgraph splice`);
  return sub.entry;
}

const empty = () => ({ createdSteps: [], modifiedSteps: [], deletedSteps: [] });

export function mergeDiff(a, b) {
  return {
    createdSteps: [...new Set([...a.createdSteps, ...b.createdSteps])],
    modifiedSteps: [...new Set([...a.modifiedSteps, ...b.modifiedSteps])],
    deletedSteps: [...new Set([...a.deletedSteps, ...b.deletedSteps])],
  };
}

// Reconcile a merged diff: a step created then deleted in the same session is a net
// no-op; a step both created and modified stays created; deleted wins over modified.
export function normalizeDiff(d) {
  const created = new Set(d.createdSteps);
  const deleted = new Set(d.deletedSteps);
  const netted = new Set(); // created AND deleted this session → never existed
  for (const id of [...created]) if (deleted.has(id)) { created.delete(id); deleted.delete(id); netted.add(id); }
  const modified = d.modifiedSteps.filter((id) => !created.has(id) && !deleted.has(id) && !netted.has(id));
  return { createdSteps: [...created], modifiedSteps: [...new Set(modified)], deletedSteps: [...deleted] };
}

// Apply one op to templates. ctx (catalog + idGen) is needed to compile new steps;
// idGen mints new branch/step ids for addBranch.
// The required argument keys per op. Without this, a wrong key was not caught at the op
// layer at all: `{op:'appendStep', node:{...}}` — `node` being the obvious guess for what
// a step is called — sailed through the tool's passthrough schema and died deep inside
// compileSubgraph as `Cannot read properties of undefined (reading 'kind')`, which names
// neither the op nor the key. Cost real time live on AU 2026-07-25.
const OP_REQUIRED_ARGS = {
  addStepNote: ['stepId', 'text'], duplicateStep: ['stepId'], replaceTag: ['oldTag', 'newTag'],
  appendStep: ['step'],
  insertAfter: ['step', 'afterId'],
  insertBefore: ['step', 'beforeId'],
  appendToBranch: ['step'],   // the ANCHOR is one of three shapes — checked below
  deleteStep: ['stepId'],
  modifyStep: ['stepId'],
  retypeStep: ['stepId', 'step'],
  renameStep: ['stepId', 'name'],
  setStepDisabled: ['stepId'],
  disableStepsByType: ['type'],
  moveStep: ['stepId', 'afterId'],
  addBranch: ['containerId'],
  deleteContainer: ['containerId'],
  dissolveContainer: ['containerId', 'keep'],
  deleteBranch: ['containerId', 'branch'],
  replaceFieldId: ['oldId', 'newId'],
  replaceInAttributes: ['path', 'find', 'replace'],
  repairParentKeys: [],
  setWorkflowNote: ['content'],
};

// EVERY key an op may carry. A key outside this list is refused BY NAME with the accepted list —
// never dropped. Four live findings, one mechanism: `modifyTrigger` with `conditions` at the
// op's top level (R-67, R-96 — 8 dead rails on one account, recurring a day later on another),
// `modifyTrigger` with a top-level `name` meant as the NEW name (R-101 — the top-level `name` is
// the MATCHER), `modifyTrigger` with `status` (R-80), and `modifyStep` with `attributes` instead
// of `attrPatch` (R-115). In each the engine consumed nothing, re-sent the stored record, and its
// own verifier compared that record against itself and passed. An unconsumed key must read like
// the caller bug it is, BEFORE anything is written.
const OP_ACCEPTED_ARGS = {
  appendStep: ['step'],
  insertAfter: ['step', 'steps', 'afterId', 'attachTailTo'],
  insertBefore: ['step', 'beforeId', 'attachTailTo'],
  appendToBranch: ['step', 'branchEntryId', 'branchRef', 'containerId', 'branch'],
  deleteStep: ['stepId'],
  modifyStep: ['stepId', 'attrPatch', 'stepPatch'],
  retypeStep: ['stepId', 'step'],
  renameStep: ['stepId', 'name'],
  setStepDisabled: ['stepId', 'disabled'],
  disableStepsByType: ['type', 'disabled'],
  moveStep: ['stepId', 'afterId'],
  addBranch: ['containerId', 'name', 'conditions'],
  deleteContainer: ['containerId'],
  dissolveContainer: ['containerId', 'keep'],
  deleteBranch: ['containerId', 'branch'],
  replaceTag: ['oldTag', 'newTag', 'triggers', 'allowNoop'],
  replaceFieldId: ['oldId', 'newId', 'triggers', 'allowNoop'],
  replaceInAttributes: ['type', 'path', 'find', 'replace', 'allowNoop'],
  repairParentKeys: [],
  addStepNote: ['stepId', 'text'],
  duplicateStep: ['stepId', 'afterId'],
  // trigger ops (planTriggerOps) — `name`/`type` at the top level are the MATCHER, never the edit
  addTrigger: ['trigger'],
  deleteTrigger: ['triggerId', 'name', 'type', 'keepIfElseRows'],
  modifyTrigger: ['triggerId', 'name', 'type', 'trigger'],
  duplicateTrigger: ['triggerId', 'name', 'type', 'newName'],
  // settings + sticky notes
  updateSettings: ['settings'],
  addStickyNote: ['note'],
  updateStickyNote: ['noteId', 'note'],
  setWorkflowNote: ['content', 'updatedByName'],
};

// Keys people reach for that mean something else here. `node` is by far the common one:
// the IR calls these things nodes everywhere EXCEPT the edit ops, which call them steps.
const OP_ARG_ALIASES = {
  node: 'step', newStep: 'step', action: 'step',
  id: 'stepId', targetId: 'stepId', afterStepId: 'afterId', beforeStepId: 'beforeId',
  branchId: 'branchEntryId', container: 'containerId',
  newName: 'name', stepName: 'name', label: 'name', title: 'name',
};
// Per-op corrections for keys whose right home depends on the op. Each names the key the caller
// reached for and where the value actually goes; the generic alias table above cannot express
// "stepId means beforeId HERE" without breaking the ops where stepId is the right key.
const OP_KEY_HINTS = {
  modifyStep: {
    attributes: "you passed 'attributes' — modifyStep takes 'attrPatch' (a patch merged over the step's attributes); "
      + "'attributes' was silently discarded on 0.47–0.56 and the engine PUT an unmodified document (R-115)",
    name: "you passed 'name' — modifyStep never touches the step's name; use renameStep {stepId, name}, or "
      + "modifyStep's stepPatch: {name} for a rename in the same op",
    step: "you passed 'step' — modifyStep takes 'attrPatch' (and optionally 'stepPatch'); a whole new step is retypeStep {stepId, step}",
  },
  insertBefore: { stepId: "you passed 'stepId' — insertBefore takes 'beforeId' (the step the new one goes in front of)" },
  insertAfter: { stepId: "you passed 'stepId' — insertAfter takes 'afterId' (the step the new one goes after)" },
  modifyTrigger: {
    conditions: "you passed 'conditions' at the op's top level — modifyTrigger reads ONLY 'trigger': put stored-shape rows in "
      + "trigger.conditions (sent verbatim) or author rows in trigger.filters (expanded like a create). Left here, "
      + 'nothing would change and the PUT would re-send the stored record (R-67, R-96: eight dead rails on one account)',
    filters: "you passed 'filters' at the op's top level — put them in trigger.filters; nothing would change otherwise",
    status: "you passed 'status' — activation is authored as trigger.active (true|false); the engine translates it to the "
      + "trigger's status field (R-80)",
    active: "you passed 'active' at the op's top level — put it in trigger.active",
    targetActionId: "you passed 'targetActionId' at the op's top level — put it in trigger.targetActionId",
    target: "you passed 'target' at the op's top level — put it in trigger.target",
    newName: "you passed 'newName' — modifyTrigger renames through trigger.name (newName belongs to duplicateTrigger)",
    id: "you passed 'id' — this op takes 'triggerId'",
  },
  deleteTrigger: { id: "you passed 'id' — this op takes 'triggerId'" },
  duplicateTrigger: { id: "you passed 'id' — this op takes 'triggerId'" },
  addTrigger: {
    conditions: "you passed 'conditions' at the op's top level — put them in trigger.conditions (stored shape, sent verbatim) or trigger.filters",
    filters: "you passed 'filters' at the op's top level — put them in trigger.filters",
  },
};
// The patch keys modifyTrigger consumes. Anything else inside `trigger` is refused — the
// silent-drop this guards against is exactly the R-96 mechanism one level down.
const MODIFY_TRIGGER_PATCH_KEYS = ['type', 'name', 'masterType', 'filters', 'conditions', 'active', 'target',
  'targetActionId', 'convTriggerBotId', 'marketplace'];

// Names people reach for that mean an op here. Accepted silently — each is unambiguous.
const OP_NAME_ALIASES = {
  updateStep: 'modifyStep', patchStep: 'modifyStep', update: 'modifyStep', editStep: 'modifyStep',
  removeStep: 'deleteStep', addStep: 'appendStep', append: 'appendStep', insert: 'insertAfter',
  rename: 'renameStep', disableStep: 'setStepDisabled', move: 'moveStep',
  // addBranch handles an AI splitter natively (edit.mjs addSplitterBranch); the name the rails
  // asked for is accepted as a spelling of it.
  addSplitterBranch: 'addBranch',
};
const STEP_OP_NAMES = Object.keys(OP_REQUIRED_ARGS);
const opDistance = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1].toLowerCase() === b[j - 1].toLowerCase() ? 0 : 1));
  return d[a.length][b.length];
};
export const canonicalOpName = (name) => OP_NAME_ALIASES[name] ?? name;

// The trigger-op rules that are not a key list. Each one is a live finding.
function checkTriggerOpShape(op) {
  if (op.op === 'modifyTrigger') {
    // R-101: `{op:'modifyTrigger', triggerId, name:'New name'}` — the top-level `name` is the
    // MATCHER (resolveTrigger), so with a triggerId it was silently ignored and the "rename"
    // verified clean. Two selectors at once is never what a caller means.
    if (op.triggerId && (op.name !== undefined || op.type !== undefined)) {
      throw new Error(`modifyTrigger: a top-level 'name'/'type' is the MATCHER used to find the trigger when no `
        + `triggerId is given — with triggerId '${op.triggerId}' it is ignored, and a caller who meant it as the NEW `
        + `name got a verified rename that never happened (R-101). Put the new value in trigger.name / trigger.type, `
        + 'or drop triggerId and match by name.');
    }
    const patch = op.trigger;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch) || !Object.keys(patch).length) {
      throw new Error(`modifyTrigger: nothing to change — pass 'trigger' with the fields to write, e.g. `
        + `{ "op":"modifyTrigger", "triggerId":"…", "trigger": { "name": "…", "filters": [ … ] } }. `
        + `Accepted trigger keys: ${MODIFY_TRIGGER_PATCH_KEYS.join(', ')}.`);
    }
    if (patch.status !== undefined) {
      throw new Error(`modifyTrigger: trigger.status is not an authored field — activation is trigger.active (true|false), `
        + "which the engine translates into the trigger's status rail (R-80).");
    }
    const bad = Object.keys(patch).filter((k) => !MODIFY_TRIGGER_PATCH_KEYS.includes(k));
    if (bad.length) {
      throw new Error(`modifyTrigger: unknown key(s) inside trigger [${bad.map((k) => `trigger.${k}`).join(', ')}] — `
        + `refused rather than dropped, because a dropped key re-sends the stored record and reports success (R-96). `
        + `trigger accepts: ${MODIFY_TRIGGER_PATCH_KEYS.join(', ')}. A trigger-type-specific setting such as `
        + 'customTriggerType lives in a CONDITION ROW: send it through trigger.conditions (stored shape) or trigger.filters.');
    }
    // These rows go out as they are, so a bot that only convTriggerBotId names would be lost without a word.
    if (patch.convTriggerBotId !== undefined && Array.isArray(patch.conditions) && !patch.conditions.some((c) => c?.field === 'botId')) {
      throw new Error('modifyTrigger: trigger.conditions is sent as it is and holds no botId row, so convTriggerBotId would be lost. Pass convTriggerBotId without conditions: '
        + 'it changes the botId row and keeps every other one. Or put the row into conditions.');
    }
    if (patch.filters !== undefined && patch.conditions !== undefined) {
      throw new Error("modifyTrigger: pass either trigger.filters (author shape, expanded like a create) or "
        + 'trigger.conditions (stored shape, sent verbatim) — not both; they are two spellings of the same rows.');
    }
  }
  if (op.op === 'addTrigger') {
    const t = op.trigger;
    if (!t || typeof t !== 'object' || Array.isArray(t))
      throw new Error("addTrigger needs a 'trigger' object: { type, name, filters | conditions, … }");
    if (t.status !== undefined)
      throw new Error("addTrigger: trigger.status is not authored — a new trigger's status follows the target workflow's own status. To add it as off, pass trigger.active:false.");
    if (t.filters !== undefined && t.conditions !== undefined)
      throw new Error('addTrigger: pass either trigger.filters (author shape) or trigger.conditions (stored shape, verbatim) — not both.');
  }
}

export function checkOpShape(op) {
  const accepted = OP_ACCEPTED_ARGS[op?.op];
  const required = OP_REQUIRED_ARGS[op?.op];
  if (!accepted && !required) return;   // unknown ops fall through to the dispatch default
  // appendToBranch takes ONE of three anchors, so it cannot be expressed as a required-key list.
  if (op.op === 'appendToBranch' && !op.branchEntryId && !op.branchRef && !(op.containerId && op.branch)) {
    // Keep the alias coaching: `branchEntryId` left OP_REQUIRED_ARGS when the anchor became a
    // choice of three, which silently switched off the "you passed 'branchId'" suggestion.
    const aliased = Object.keys(op).find((k) => OP_ARG_ALIASES[k] === 'branchEntryId');
    throw new Error(
      (aliased ? `you passed '${aliased}' — this op takes 'branchEntryId'. ` : '')
      + `edit op 'appendToBranch' needs ONE anchor: branchEntryId (a branch entry id), branchRef (a `
      + `branch ref authored earlier in this call), or containerId + branch (display name, `
      + `__branchKey__, or id).`);
  }
  // Missing REQUIRED keys and UNKNOWN keys are reported together, because they are usually the
  // same mistake seen from two sides (`node` instead of `step`). Per-op hints come before the
  // generic alias table: a wrong key on the right op is the R-96 / R-101 / R-115 mechanism, and
  // it must be named, not merely counted.
  const hints = OP_KEY_HINTS[op.op] ?? {};
  // insertAfter takes step OR steps (bl-389): with steps, `step` is not required
  const needed = op.op === 'insertAfter' && op.steps !== undefined ? (required ?? []).filter((k) => k !== 'step') : (required ?? []);
  const missing = needed.filter((k) => op[k] === undefined);
  const unknown = accepted ? Object.keys(op).filter((k) => k !== 'op' && !accepted.includes(k)) : [];
  if (missing.length || unknown.length) {
    const named = [];
    for (const k of unknown) {
      const alias = OP_ARG_ALIASES[k];
      if (hints[k]) named.push(hints[k]);
      else if (alias && (accepted ?? required).includes(alias)) named.push(`you passed '${k}' — this op takes '${alias}'`);
    }
    const parts = [];
    if (missing.length) parts.push(`is missing required argument(s) [${missing.join(', ')}]`);
    if (unknown.length) parts.push(`carries unknown key(s) [${unknown.join(', ')}]`);
    const req = required ?? [];
    const optional = (accepted ?? []).filter((k) => !req.includes(k));
    const signature = req.length || optional.length
      ? `takes: ${req.length ? req.join(', ') : '(nothing required)'}${optional.length ? ` (optional: ${optional.join(', ')})` : ''}`
      : 'takes no arguments';
    throw new Error(
      `edit op '${op.op}' ${parts.join(' and ')}`
      + (named.length ? ` — ${named.join('; ')}` : '')
      + `. '${op.op}' ${signature}.`
      + (unknown.length
        ? ' An unconsumed key is never dropped silently here: a write that ignores part of the op reports success while changing nothing (R-96).'
        : ''));
  }
  checkTriggerOpShape(op);
}

const requireStepFor = (templates, id, op) => {
  const hit = (templates ?? []).find((t) => t.id === id);
  if (!hit) throw new Error(`${op}: no step with id '${id}'`);
  return hit;
};

// What each replace op searched for, for the message when it finds nothing.
const REPLACE_SEARCHED = {
  replaceInAttributes: (op) => `'${op.find}' at attributes.${op.path}${op.type ? ` on '${op.type}' steps` : ''}`,
  replaceTag: (op) => `tag '${op.oldTag}'`,
  replaceFieldId: (op) => `field id '${op.oldId}'`,
};

/**
 * A replace op that matched NOTHING is a caller bug, not a no-op. Without this the engine consumed
 * the op, wrote nothing, and its own verifier compared the stored record against itself and passed —
 * the R-96 class this file refuses everywhere else. Reported 2026-09-12 from a live build:
 * `replaceInAttributes` with `path: 'branches'` (an ARRAY; the op rewrites STRINGS) previewed as a
 * successful op with an empty diff.
 *
 * `replaceTag` and `replaceFieldId` also fan out to the TRIGGER document, which this half never
 * sees, so zero step matches is only evidence when the caller said `triggers: false`.
 * Hatch: `allowNoop: true`, for re-running an edit whose replacement already landed.
 */
function guardReplaceNoop(op, result) {
  if (op.allowNoop === true || (result?.replaced ?? 0) > 0) return result;
  if (op.op !== 'replaceInAttributes' && op.triggers !== false) return result;
  const hint = op.op === 'replaceInAttributes'
    ? ` This op rewrites a STRING at one path: add '[]' per array level to reach inside one`
      + ` (e.g. 'branches[].segments[].conditions[].conditionSubType'), and check the value is stored as a string.`
    : '';
  throw new Error(`${op.op}: nothing matched ${REPLACE_SEARCHED[op.op](op)} — no step was changed.${hint}`
    + ` Nothing was written. Fix the op, or pass allowNoop:true if a zero-match re-run is what you meant.`);
}

// attachTailTo names the branch of a new container that takes what follows. A loop has none.
function refuseTailOnLoop(op, sub) {
  if (sub.isLoop && op.attachTailTo !== undefined) throw new Error(`${op.op}: attachTailTo '${op.attachTailTo}' does not fit a loop: it has no branches, and what follows always stands after the loop. Leave attachTailTo out. A step that belongs into the loop goes into its "body".`);
}

const retypeIntoContainer = (op) => `retypeStep: '${op.step.type ?? op.step.kind}' is a container — it compiles to a whole subgraph (entry + branch entries, or a body), which cannot replace a `
  + `single step in place. Put it in with {"op":"insertAfter","afterId":"${op.stepId}","step":{…}}, then take the old step out with {"op":"deleteStep","stepId":"${op.stepId}"}.`;

export function applyOp(templates, op, { ctx, idGen }) {
  op = { ...op, op: canonicalOpName(op?.op) };
  checkOpShape(op);
  switch (op.op) {
    // The three add ops each take EITHER a linear step or a container subgraph; the
    // compile decides which, so callers write the same op either way.
    case 'appendStep': {
      const sub = compileSubgraph(op.step, ctx);
      return { ...(sub.isContainer ? appendSubgraph(templates, sub) : openLoop(appendStep(templates, sub.entry), sub)), refMap: sub.refMap };
    }
    case 'insertAfter': {
      const sub = compileSubgraph(op.step, ctx);
      refuseTailOnLoop(op, sub);
      return { ...(sub.isContainer
        ? insertSubgraphAfter(templates, sub, op.afterId, op.attachTailTo)
        : openLoop(insertAfter(templates, sub.entry, op.afterId), sub)), refMap: sub.refMap };
    }
    case 'insertBefore': {
      const sub = compileSubgraph(op.step, ctx);
      refuseTailOnLoop(op, sub);
      return { ...(sub.isContainer
        ? insertSubgraphBefore(templates, sub, op.beforeId, op.attachTailTo)
        : openLoop(insertBefore(templates, sub.entry, op.beforeId), sub)), refMap: sub.refMap };
    }
    case 'appendToBranch': {
      const sub = compileSubgraph(op.step, ctx);
      // Three anchors, one resolution: a branch entry id; a branch REF authored earlier in this
      // same call (folded into externalRefs.byName by externalRefsOf); or the container plus the
      // branch's display name / __branchKey__ / id, resolved by the same resolveBranchTarget the
      // insert splices use — so a wrong name lists the real options instead of failing blankly.
      let anchorId = op.branchEntryId;
      if (!anchorId && op.branchRef) {
        anchorId = ctx.externalRefs?.byName?.get(op.branchRef) ?? null;
        if (!anchorId)
          throw new Error(`appendToBranch: branchRef '${op.branchRef}' was not authored by an earlier op in this call`);
      }
      if (!anchorId) {
        const container = requireStepFor(templates, op.containerId, 'appendToBranch');
        anchorId = resolveBranchTarget(container, templates, op.branch, 'appendToBranch').id;
      }
      return { ...(sub.isContainer
        ? appendSubgraphToBranch(templates, anchorId, sub)
        : openLoop(appendToBranch(templates, anchorId, sub.entry), sub)), refMap: sub.refMap };
    }
    case 'deleteStep': return deleteStep(templates, op.stepId);
    // Find & Replace, TAG mode (exact on tag arrays / tags-subtype conditions; string replace on customTags)
    case 'replaceTag': return guardReplaceNoop(op, replaceTagInTemplates(templates, op.oldTag, op.newTag));
    // Action NOTES (node ⋯ → Notes): unshift {id, userId, timestamp, comment:HTML} onto step.comments[]
    case 'addStepNote': return addStepNote(templates, op.stepId, op.text, { uid: ctx?.uid, now: ctx?.now, idGen });
    // "Copy action" + "Copy here": a fresh-id copy right after the source (or op.afterId); containers/goals/loops/gotos refused
    case 'duplicateStep': return duplicateStep(templates, op.stepId, idGen, { afterId: op.afterId });
    case 'repairParentKeys': { const { templates: t, diff } = repairParentKeys(templates); return { templates: t, diff }; }
    // `stepPatch` is the TOP-LEVEL merge (name lives beside attributes, not inside it);
    // it refuses graph fields — see PROTECTED_STEP_FIELDS.
    case 'modifyStep': return modifyStep(templates, op.stepId, op.attrPatch ?? {}, op.stepPatch, ctx);
    // A retype REPLACES the step's whole attribute set, so `step.attributes` is
    // MANDATORY — that requirement is the entire reason this is its own op rather than a
    // hole in modifyStep's PROTECTED_STEP_FIELDS. Absent is refused; an explicit `{}` is
    // allowed, because "this type takes no attributes" is a real, deliberate answer.
    case 'retypeStep': {
      // A Loop or a Router carries its settings beside `attributes`, so this comes before the question for them.
      if (['loop', 'router'].includes(op.step?.kind) || ['loop', 'router'].includes(op.step?.type)) throw new Error(retypeIntoContainer(op));
      if (op.step?.attributes === undefined)
        throw new Error(`retypeStep: '${op.stepId}' needs a full 'attributes' object on 'step'. `
          + `A retype REPLACES attributes, never merges them — without one the new type would `
          + `inherit the old type's keys (an sms 'body' stranded beside a whatsapp 'message'). `
          + `Pass the complete attribute set for '${op.step?.type ?? '?'}', or {} if it takes none.`);
      const sub = compileSubgraph(op.step, ctx);
      if (sub.isContainer || sub.isLoop) throw new Error(retypeIntoContainer(op));
      return { ...retypeStep(templates, op.stepId, sub.entry), refMap: sub.refMap };
    }
    case 'replaceFieldId': return guardReplaceNoop(op, replaceFieldIdInTemplates(templates, op.oldId, op.newId));
    case 'replaceInAttributes': return guardReplaceNoop(op, replaceInAttributes(templates, { type: op.type, path: op.path, find: op.find, replace: op.replace }));
    case 'renameStep': return renameStep(templates, op.stepId, op.name);
    case 'setStepDisabled': return setStepDisabled(templates, op.stepId, op.disabled);
    case 'disableStepsByType': return disableStepsByType(templates, op.type, op.disabled);
    case 'moveStep': return moveStep(templates, op.stepId, op.afterId);
    case 'addBranch': return addBranch(templates, op.containerId, { name: op.name, conditions: op.conditions ?? [] }, idGen);
    case 'deleteContainer': return deleteContainer(templates, op.containerId);
    case 'dissolveContainer': return dissolveContainer(templates, op.containerId, op.keep);
    case 'deleteBranch': return deleteBranch(templates, op.containerId, op.branch);
    default:
      if (TRIGGER_OPS.has(op.op))
        throw new Error(`'${op.op}' is a TRIGGER op — it edits a separate document, not workflowData.templates. Route it through partitionOps()/planTriggerOps().`);
      if (SETTINGS_OPS.has(op.op))
        throw new Error(`'${op.op}' is a SETTINGS op — it edits the workflow document's top level, not workflowData.templates. Route it through partitionOps()/mergeSettingsOps() → editCommitBody({ settingsPatch }).`);
      if (NOTE_OPS.has(op.op))
        throw new Error(`'${op.op}' is a WORKFLOW-NOTE op — the note has its own route (update-workflow-note), not workflowData.templates. Route it through partitionOps()/planWorkflowNoteOps().`);
      if (STICKY_OPS.has(op.op))
        throw new Error(`'${op.op}' is a STICKY-NOTE op — sticky notes are a separate resource (/workflows/sticky-note), not workflowData.templates. Route it through partitionOps()/planStickyNoteOp().`);
      {
        // Name the whole vocabulary AND the nearest match. "unknown edit op" on its own sent
        // callers to the hand-rolled PUT rather than to the op they actually wanted.
        const all = [...STEP_OP_NAMES, ...TRIGGER_OPS, ...SETTINGS_OPS, ...STICKY_OPS, ...NOTE_OPS];
        // Match against the ALIASES too, and suggest what they canonicalise to: a typo is far more
        // likely to be one character off the name the caller reached for ('updateStepp') than off
        // the canonical one ('modifyStep').
        const candidates = [...all.map((n) => [n, n]), ...Object.entries(OP_NAME_ALIASES)];
        const near = candidates
          .map(([spelling, canonical]) => [opDistance(String(op.op ?? ''), spelling), canonical])
          .sort((a, b) => a[0] - b[0])[0];
        throw new Error(
          `unknown edit op ${JSON.stringify(op.op)}${near && near[0] <= 4 ? ` — did you mean '${near[1]}'?` : ''}. `
          + `Step ops: ${STEP_OP_NAMES.join(', ')}. Trigger ops: ${[...TRIGGER_OPS].join(', ')}. `
          + `Settings: ${[...SETTINGS_OPS].join(', ')}. Sticky notes: ${[...STICKY_OPS].join(', ')}. Workflow note: ${[...NOTE_OPS].join(', ')}.`);
      }
  }
}

// Apply an ordered list of ops, threading templates and merging diffs.
// Anchor fields an op may name a step by. Each resolves, in order: the exact stored id; a ref an EARLIER op in this call
// minted (bl-389); a unique id prefix of 8+ characters (bl-380 — ids are long and get shortened when copied). Anything
// else is left as written, and requireStep names it.
const ANCHOR_FIELDS = ['stepId', 'afterId', 'beforeId', 'containerId', 'branchEntryId'];
// Prefixes are UUID-only (final review W6a): readable ids are allowed, and 'welcome-sms' must never hit 'welcome-sms-followup'.
const UUID_PREFIX_RE = /^[0-9a-f]{8}(-[0-9a-f]{0,4}){0,4}$/i;
const UUID_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function resolveAnchors(op, tpls, opRefs) {
  let out = op;
  for (const k of ANCHOR_FIELDS) {
    const v = op?.[k];
    if (typeof v !== 'string' || !v || tpls.some((t) => t.id === v)) continue;
    let id = opRefs.get(v);
    if (!id && UUID_PREFIX_RE.test(v)) {
      const hits = tpls.filter((t) => typeof t?.id === 'string' && UUID_ID_RE.test(t.id) && t.id.startsWith(v));
      if (hits.length > 1) throw new Error(`${op.op}: ${k} '${v}' matches ${hits.length} steps (${hits.map((h) => `'${h.name ?? h.id}' ${h.id}`).join(', ')}) — pass the full id`);
      if (hits.length === 1) id = hits[0].id;
    }
    if (id) out = { ...out, [k]: id };
  }
  return out;
}

// insertAfter {steps:[...]} (bl-389) → one insertAfter per step, each anchored on the REF of the one before it (anchors
// resolve earlier ops' refs). Done before anything reads the ops, so the resolver, the tag and marketplace scans and the
// shape check all see ordinary single-step ops. A branching step can only be LAST — the steps after it belong inside one
// of its branches. Idempotent: an expanded op has no `steps`.
// The steps of one list stay one piece after they became one op each. A symbol: no check of the keys of an op sees it.
const INSERT_LIST = Symbol('insert list');
const BRANCH_KEYS = ['branches', 'paths', 'onEvent', 'onTimeout', 'onFound', 'onNotFound', 'default'];
export function expandInsertSteps(ops) {
  if (!Array.isArray(ops)) return ops;
  let n = 0;
  // A Loop or Router written as GHL stores it is read here too: the scans before the compile look at `branches` and `body` (bl-1056).
  ops = ops.map((op) => {
    if (!op || typeof op !== 'object') return op;
    const step = readStepForm(op.step), steps = Array.isArray(op.steps) ? readContainerForms(op.steps) : op.steps;
    return step === op.step && steps === op.steps ? op : { ...op, ...(op.step !== undefined ? { step } : {}), ...(op.steps !== undefined ? { steps } : {}) };
  });
  return ops.flatMap((op) => {
    if (canonicalOpName(op?.op) !== 'insertAfter' || op.steps === undefined) return [op];
    if (op.step !== undefined || !Array.isArray(op.steps) || !op.steps.length) {
      throw new Error('insertAfter: pass either step (one) or steps (a non-empty list), not both');
    }
    const { steps, attachTailTo, ...rest } = op;
    const early = steps.slice(0, -1).findIndex((s) => s && BRANCH_KEYS.some((k) => s[k] !== undefined));
    if (early !== -1) {
      throw new Error(`insertAfter steps[${early}] '${steps[early]?.name ?? steps[early]?.ref ?? early}' is a branching step and must be last in steps — `
        + 'put the steps after it inside its branches, or insert them with a second insertAfter and attachTailTo');
    }
    const batch = n++;
    let afterId = op.afterId;
    return steps.map((s, i) => {
      const step = s?.ref ? s : { ...s, ref: `__steps${batch}_${i}` };
      const one = { ...rest, [INSERT_LIST]: `list ${batch}`, afterId, step, ...(i === steps.length - 1 && attachTailTo !== undefined ? { attachTailTo } : {}) };
      afterId = step.ref;
      return one;
    });
  });
}

// The prefix half of resolveAnchors, for callers that read ops BEFORE applyOps (the account resolver looks a modifyStep's
// stored type up by the exact id). Refs are left for applyOps — they only exist once earlier ops have run.
export function resolvePrefixAnchors(ops, templates) {
  return Array.isArray(ops) ? ops.map((op) => resolveAnchors(op, templates ?? [], new Map())) : ops;
}

/** addBranch of 1.48.0 left out the tag of the new branch only. */
const noTag = (step, loop) => (step.parentContainerId === loop.id ? 'a branch of it has no loop tag' : 'it has no loop tag');

/** A loop that is gone, and the step that HighLevel reads as its end although it carries marks of the body: [{loop, step}]. */
function staysWithoutItsLoop(stored, known, after) {
  const left = new Map(after.map((t) => [t.id, t]));
  return known.filter((t) => t?.type === 'loop' && !left.has(t.id)).flatMap((loop) => {
    const step = left.get(loop.attributes?.exitNext);
    const was = stored.find((t) => t.id === loop.id);
    return step && was.attributes?.exitNext !== step.id && stillInTheBody(stored, was, step.id) ? [{ loop, step: stored.find((t) => t.id === step.id) }] : [];
  });
}

/** The ops run on copies and leave no trace: accountLists (readFor) sees in this way which lists of the account they look at. */
export function tryOps(templates, ops, { ctx, stepIndexCounter } = {}) {
  const idGen = makeUuidV4;
  const copies = (ops ?? []).map((op) => Object.assign(structuredClone(op), op?.[INSERT_LIST] ? { [INSERT_LIST]: op[INSERT_LIST] } : {}));
  applyOps(structuredClone(templates), copies, { ctx: { ...ctx, idGen, warn: () => {} }, idGen, stepIndexCounter });
}

export function applyOps(templates, ops, { ctx, idGen, stepIndexCounter = {} }) {
  ops = expandInsertSteps(ops);
  let tpls = templates;
  let diff = empty();
  // refs authored by EARLIER ops in this call -> the ids they minted, so op 2 can target op 1.
  const opRefs = new Map();
  // What each op did ON ITS OWN. The merged diff cannot answer that: several ops against one step
  // collapse into a single `modifiedSteps` entry, so a caller with four replaces and a modifyStep on
  // one email step had to read the stored version back to learn which replaces matched.
  // `matched` is the replace ops' own count and null for every other op, which has no such notion.
  const opResults = [];
  // What each new step brought: the number that the author wrote on it, and what it was put in with (settleNewReferences).
  const brought = new Map();
  const queue = [...(ops ?? [])];
  while (queue.length) {
    let op = queue.shift();
    op = resolveAnchors(op, tpls, opRefs);
    // `graphTemplates` for the same reason as `externalRefs`: compileSubgraph compiles the edited
    // step ALONE, so a check that asks "does this document produce that namespace?" would see a
    // one-step document and answer no. A first-party step's output tag then drew "the picker does
    // not list it — it will render literally" for a tag proven to resolve (2026-09-19).
    const opCtx = { ...ctx, externalRefs: externalRefsOf(tpls, opRefs), graphTemplates: tpls, writtenNumbers: new Map() };
    const known = withLoopEnds(tpls);
    const r = applyOp(known.templates, op, { ctx: opCtx, idGen });
    const settled = settleLoops(r.templates, known.templates, { created: r.diff?.createdSteps, moved: canonicalOpName(op?.op) === 'moveStep' && r.diff?.modifiedSteps?.length ? [op.stepId] : [] });
    const ends = known.settle(settled.templates);
    r.templates = ends.templates;
    const byId = new Map(r.templates.map((t) => [t.id, t]));
    const born = r.diff?.createdSteps ?? [];
    const beside = brought.get(['appendStep', 'appendToBranch'].includes(canonicalOpName(op?.op)) ? byId.get(born[0])?.parentKey : op.afterId ?? op.beforeId);
    const list = op[INSERT_LIST] ?? `op ${opResults.length}`;
    for (const id of born) brought.set(id, { number: opCtx.writtenNumbers.get(id) ?? null, piece: beside?.piece ?? list, list, twin: canonicalOpName(op?.op) === 'duplicateStep' });
    for (const loop of (r.diff?.createdSteps ?? []).map((x) => byId.get(x))) {
      if (loop?.type === 'loop' && byId.has(loop.parentContainerId)) throw new Error(nestedLoopText(canonicalOpName(op.op), loop.name ?? loop.id, byId.get(loop.parentContainerId)));
    }
    // The net under every op, whatever it is meant to do: no step is gone that it does not name, and none is cut off (bl-1570).
    keepsTheRest({ ...op, op: canonicalOpName(op?.op) }, tpls, r.templates);
    for (const { loop, end } of ends.unclear) {
      opCtx.warn?.(`LOOP_END_UNCLEAR: the workflow does not store where the loop '${loop.name ?? loop.id}' ends. '${end.name ?? end.id}' (${end.type}) stands in it, but ${noTag(end, loop)} (an older edit left it out). `
        + `So HighLevel can read '${end.name ?? end.id}' as the step after the loop, which runs once for each contact. The edit is as you asked. Tell the user to open the workflow in HighLevel and look which steps stand in the loop.`);
    }
    const linked = [...settled.changed, ...ends.changed];
    if (linked.length) r.diff = mergeDiff(r.diff, { createdSteps: [], modifiedSteps: linked, deletedSteps: [] });
    // What a delete takes along, by name: the preview shows this before anything is written.
    const removes = removedSteps(tpls, r.templates);
    const stays = staysWithoutItsLoop(tpls, known.templates, r.templates);
    for (const { loop, step } of stays) {
      opCtx.warn?.(`LOOP_GONE_STEP_STAYS: the loop '${loop.name ?? loop.id}' is deleted, and '${step.name ?? step.id}' (${step.type}) with everything in it stays. It looks like a part of the loop, but ${noTag(step, loop)}, `
        + 'so HighLevel reads it as the step after the loop. It now runs once for each contact, not once for each item. Ask the user if it should stay. '
        + `If it should not: deleteContainer {containerId: '${step.id}'}, and nothing goes that the user did not agree to.`);
    }
    opResults.push({ op: canonicalOpName(op?.op), ...(removes ? { removes } : {}), ...(stays.length ? { stays: { count: stays.length, steps: stays.map(({ step }) => ({ id: step.id, name: step.name ?? null, type: step.type })) } } : {}), matched: r.replaced ?? null,
      created: [...(r.diff?.createdSteps ?? [])], modified: [...(r.diff?.modifiedSteps ?? [])], deleted: [...(r.diff?.deletedSteps ?? [])] });
    tpls = r.templates;
    diff = mergeDiff(diff, r.diff);
    // Record only refs this op actually MINTED — the seeded live ids/names map to themselves
    // and re-recording them would let a live name shadow a later authored ref.
    for (const [ref, id] of r.refMap ?? []) {
      if (opCtx.externalRefs.ids.has(id) && opCtx.externalRefs.byName.get(ref) === id) continue;
      if (opCtx.externalRefs.ids.has(ref) && ref === id) continue;
      opRefs.set(ref, id);
    }
  }
  const norm = normalizeDiff(diff);
  // Number what this edit CREATED, plus a stored step that became ANOTHER type and has no number yet. A stored step keeps
  // what it has, also when that is no number: the builder never renumbers, `{{<key>.N.*}}` merge tags name step N of its
  // type, and a math step without a number is read as 0 (bl-1567). See numberNewSteps.
  const storedType = new Map(templates.map((t) => [t.id, t.type]));
  const created = new Set(norm.createdSteps);
  const numberIds = new Set(tpls.filter((t) => created.has(t.id)
    || (norm.modifiedSteps.includes(t.id) && (t.stepIndex === undefined || t.stepIndex === null) && storedType.get(t.id) !== t.type)).map((t) => t.id));
  if (numberIds.size) {
    const numbered = numberNewSteps(tpls, numberIds, stepIndexCounter ?? {});
    tpls = numbered.templates;
    const touched = new Set([...norm.createdSteps, ...norm.modifiedSteps]);
    const extra = numbered.changed.filter((id) => !touched.has(id));
    if (extra.length) norm.modifiedSteps = [...norm.modifiedSteps, ...extra];
  }
  // What a new step reads: the workflow's own numbers, or a step that was copied in with it.
  if (created.size) {
    const namespaces = new Map(tpls.map((t) => [ctx?.marketplace?.get?.(t.type, 'action')?.customVarPrefix, t.type]).filter(([ns]) => ns).map(([ns, type]) => [String(ns).toLowerCase(), type]));
    tpls = settleNewReferences(tpls, new Map([...created].map((id) => [id, brought.get(id)])), { warn: ctx?.warn, namespaces }).templates;
  }
  // A number that did change (the author set it) takes every reference with it, or the edit is refused and the readers are named.
  const followed = followStepNumbers(tpls, templates);
  tpls = followed.templates;
  norm.modifiedSteps = [...new Set([...norm.modifiedSteps, ...followed.changed])];
  // w6d-8 (bl-893): the step-output lint runs once, on the final whole-workflow templates (after renumbering), for the steps this edit touched
  // and for those that lost the step they read.
  if (ctx) checkStepOutputRefs(tpls, ctx, { onlyIds: new Set([...norm.createdSteps, ...norm.modifiedSteps, ...readersThatLost(tpls, templates)]) });
  // Conditions, on the same final document: deleting or adding a step can move the number that an untouched If/Else reads.
  if (ctx) enforceEditConditions(tpls, templates, ctx);
  enforceDueDates(tpls, templates); enforceOneUser(tpls, templates);
  return { templates: tpls, diff: norm, opRefs, opResults };
}
