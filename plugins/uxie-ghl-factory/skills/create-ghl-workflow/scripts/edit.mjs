// Edit-mode entry for the create-ghl-workflow skill. Modifies an EXISTING workflow.
//   node scripts/edit.mjs <LOC> <WID> <edit-spec.json> [--assume-associated] [--dry-run]
//
// Reads the Bearer JWT (same as build.mjs), GETs the live workflow, applies the ops in
// the edit-spec to workflowData.templates, then COMMITS via the plain PUT
// /workflow/{loc}/{wid} path (NOT /auto-save — an auto-save on an existing workflow 422s
// "previous changes were not committed"). Round-trip GETs and reports.
//
// edit-spec.json: { "ops": [ { "op": "...", ...args } ] }, applied in order:
//   { "op":"appendStep",      "step": {type,name,attributes} }        # linear step OR container
//   { "op":"insertAfter",     "afterId":"<id>", "step": {...}, "attachTailTo":"<branch>" }
//   { "op":"appendToBranch",  "branchEntryId":"<id>", "step": {...} }
//   { "op":"insertBefore",    "beforeId":"<id>", "step": {...}, "attachTailTo":"<branch>" }
//
// insertBefore is the only op that can put a step FIRST. Mid-chain it is exactly
// insertAfter(predecessor); on the workflow's HEAD it is a true prepend, and if the new
// step is a container the ENTIRE existing workflow becomes the displaced tail and must be
// re-scoped onto one named branch — attachTailTo is required and never guessed, because
// here a wrong branch reroutes 100% of the workflow's traffic.
//
// The four add ops take EITHER a linear step or a CONTAINER (find_opportunity with
// onFound/onNotFound, if_else, workflow_split, the multipath waits…). A container
// compiles to a whole subgraph — entry + branch entries + their children — and the
// splice wires the lot in. This is what lets opportunity logic be added to an EXISTING
// workflow: any opportunity write needs a find_opportunity above it ("Please use
// Opportunity trigger/find opportunity action to get the opportunity" at runtime
// otherwise), and before this the only way to get one was to build a new workflow.
//
//   attachTailTo: REQUIRED on insertAfter when a container goes in mid-chain and the
//   container has >1 branch. A container is terminal in its scope, so the steps that
//   followed the anchor must be re-scoped onto ONE branch. Name it by display name
//   ('Opportunity Found'), stable branch key ('predefined_Opportunity Found' — survives
//   rename), or branch id. It is never guessed: on find_opportunity the tail belongs on
//   Found ~always, and "~always" silently reroutes live contacts in the exception case.
//   Not needed when nothing follows the anchor, or when the container has one branch.
//   { "op":"deleteStep",      "stepId":"<id>" }
//   { "op":"retypeStep",      "stepId":"<id>", "step": {type,name,attributes} }
//     Changes what an EXISTING step IS — its type and its WHOLE attribute set — while
//     preserving id/order/next/parent/parentKey byte-for-byte (it fails closed if any of
//     them moves). `attributes` is REQUIRED and REPLACES, never merges: a merge would
//     strand the old type's keys under the new one (an sms `body` beside a whatsapp
//     `message`). Takes `marketplace: true` like the add ops, so this is the native →
//     third-party conversion path. Containers are refused.
//   { "op":"modifyStep",      "stepId":"<id>", "attrPatch": {...}, "stepPatch": {"name":"..."} }
//     attrPatch merges into `attributes`; stepPatch merges into the step's TOP LEVEL. It
//     refuses the graph fields (id/type/parent/parentKey/next/order) — those have their own
//     ops, which keep the graph consistent.
//   { "op":"renameStep",      "stepId":"<id>", "name":"..." }   # a step's `name` is a SIBLING
//     of `attributes`, so attrPatch could never reach it — a re-pointed step used to be stuck
//     with a label that lied about what it does.
//   { "op":"setStepDisabled", "stepId":"<id>", "disabled":true|false }
//   { "op":"disableStepsByType", "type":"internal_notification", "disabled":true|false }
//   { "op":"moveStep",        "stepId":"<id>", "afterId":"<id>" }
//   { "op":"addBranch",       "containerId":"<id>", "name":"...", "conditions":[...] }
//   { "op":"deleteContainer", "containerId":"<id>" }
//   { "op":"dissolveContainer", "containerId":"<id>", "keep":"<branch name | __branchKey__ | id>" }   # one lane stays, in place
//   { "op":"deleteBranch",    "containerId":"<id>", "branch":"<name | __branchKey__ | id>" }
//   { "op":"repairParentKeys" }   # re-point every DANGLING parentKey (one that references a
//     deleted step) at its true inbound `next` source — the graph-truth repair for the
//     "residue" dangling parentKeys legacy edits left behind. Runtime walks `next` so this
//     is builder hygiene, not a runtime fix; the commit itself fails closed on any dangling
//     parentKey a step op leaves in the steps it touched (override: --allow-dangling-parentkeys).
//
//   { "op":"addStepNote",     "stepId":"<id>", "text":"…" }   # node ⋯ → Notes: unshifts {id,userId,timestamp,comment:HTML}
//     onto the step's comments[] (saved with the workflow; newest first, like the UI).
//   { "op":"duplicateStep",   "stepId":"<id>", "afterId":"<id>" }   # "Copy action" + "Copy here": fresh-id copy
//     of name/attributes/advanceCanvasMeta inserted after the source (or afterId); notes are NOT copied; an
//     email-builder email gets isCloned:true on the SOURCE (the UI does); containers/goals/loops/gotos refused.
//
//   { "op":"replaceTag",      "oldTag":"vip", "newTag":"vip-2026", "triggers":true }   # Find & Replace, TAG mode:
//     exact swap in tags arrays + tags-subtype if/else conditions, string replace in customTags, AND a PUT
//     per trigger whose conditions carry the tag (triggers:false = steps only). newTag is pre-created.
//
// SETTINGS op (the builder's Settings tab — workflow-document TOP-LEVEL keys, not a step):
//   { "op":"updateSettings", "settings": { "stopOnResponse":true, "timezone":"contact",
//       "window": {"start":"08:00","end":"17:00","days":[1,2,3,4,5]}, "senderAddress": {...},
//       "workflowNote":"…", "allowMultiple":true, "allowMultipleOpportunity":true,
//       "autoMarkAsRead":false, "statsView":false } }
//   Keys merge over the stored values; an unknown key or impossible value REFUSES
//   (SETTINGS_KEY / SETTINGS_VALUE — see engine/settings.mjs; --skip-settings-check demotes to
//   warnings). `window: null` switches "Specific time" off. A settings-only edit still PUTs.
//
// STICKY-NOTE ops (a SEPARATE resource: POST/PATCH /workflows/sticky-note — see engine/sticky-notes.mjs):
//   { "op":"addStickyNote",    "note": { "content":"…(HTML or text)", "color":"yellow", "x":320, "y":180, "width":400, "height":400 } }
//   { "op":"updateStickyNote", "noteId":"<_id from export_workflow>", "note": { "color":"green" } }   # partial
//
// TRIGGER ops (triggers live in a SEPARATE document with their own CRUD endpoints — they
// are applied after the step commit, not through workflowData.templates):
//   { "op":"addTrigger",    "trigger": {type,name,filters:[...]} }
//   { "op":"deleteTrigger", "triggerId":"<id>" | "name":"..." | "type":"..." }
//   { "op":"modifyTrigger", "triggerId":"<id>"|"name":"...", "trigger": {filters:[...], ...} }
//   { "op":"duplicateTrigger", "triggerId":"<id>"|"name":"...", "newName":"optional name for the copy" }   # "Copy Trigger": re-posts
//     the stored trigger as "<name> (Copy)"; an inbound-webhook copy gets a fresh predeterminedId.
// `active` is a read-only projection of the trigger's OWN `status` field ("draft"|
// "published"). addTrigger/duplicateTrigger send `status` matching the TARGET WORKFLOW's own
// state — "published" lands the new trigger active immediately (no separate activation cycle
// needed), "draft" keeps it inactive until the workflow itself publishes (draft-first). If
// the workflow is already PUBLISHED and a trigger somehow still reads inactive after the add
// (the cascade/targeted status write did not reach it), the post-add check below REPAIRS it —
// one per-trigger status write, verified by read-back — before ever reporting failure.
// Publishing itself remains the user's call, never a side effect of a trigger edit; only the
// REPAIR of an already-published workflow's own trigger is automatic here.
//
// --assume-associated : skip the opportunity-association check when adding an
//   internal_update_opportunity (only if ALL the workflow's triggers are opp-based).
// --dry-run : compute + print the diff/commit body, send NO PUT (works offline).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { editCommitBody } from '../engine/edit.mjs';
import { applyOps, mergeSettingsOps, mustBeOn, opsUseMarketplace, partitionOps, planTriggerOps, externalRefsOf,
  opsNeedResolution, resolveOps, expandInsertSteps } from '../engine/edit-driver.mjs';
import { layOver } from '../engine/settings.mjs';
import { buildResolvers } from '../engine/resolve.mjs';
import { nextStepFor, sayEach } from '../engine/name-lookup.mjs';
import { accountLists, unreadNote } from '../engine/account-lists.mjs';
import { planStickyNoteOp } from '../engine/sticky-notes.mjs';
import { buildMarketplaceIndex } from '../engine/marketplace.mjs';
import { fetchMarketplace } from '../engine/orchestrate.mjs';
import { loadCatalog } from '../engine/catalog.mjs';
import { makeUuidV4 } from '../engine/idgen.mjs';
import { collectOpTags, missingTags } from '../engine/tags.mjs';
import { parseServerValidation, describeServerFindings } from '../engine/server-validation.mjs';
import { checkWorkflowRules, rulesNeedTriggers } from '../engine/graph-rules.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
// An engine REFUSAL (IRError with a code: ENFORCEMENT, REF_DANGLING, DEAD_BRANCH…) is a
// designed outcome, not a crash — print it as one. The 2026-08-22 live acceptance showed a
// refused modifyStep dumping a raw stack trace; an agent reading that may retry, and retries
// against GHL duplicate (see the addTrigger false-negative incident). Exit 2 = refused.
const friendlyAbort = (e) => {
  if (e?.code) { console.error(`ABORTED (${e.code}): ${e.message}`); process.exit(2); }
  console.error(e); process.exit(1);
};
process.on('uncaughtException', friendlyAbort);
process.on('unhandledRejection', friendlyAbort);

// MUST match DEFAULT_TOKEN_FILE in mcp-internal/core/auth.mjs:12 — capture-token.mjs writes
// there when no env var is set, so this script has to read the same path or a "fresh" capture
// still 401s here (the exact defect this constant fixed: edit/build used to default to a
// .playwright-mcp path that capture never wrote). Re-typed rather than imported because the
// skills tree is consumed without mcp-internal beside it (Codex manifest, skill installers),
// so a cross-tree import would break standalone copies.
const DEFAULT_TOKEN_FILE = join(homedir(), '.uxie-ghl-internal-mcp', 'tok.txt');
// 0.43.0 hard-renamed GHL_TOK_FILE -> GHL_INTERNAL_TOK_FILE. Only the NEW name is read as a
// value; the OLD name's PRESENCE alone (never its value) is refused loudly — same discipline
// and wording as mcp-internal/core/auth.mjs readCredentials.
if (Boolean(process.env.GHL_TOK_FILE) && !process.env.GHL_INTERNAL_TOK_FILE) {
  console.error('ABORTED (LEGACY_TOKEN_FILE_ENV): GHL_TOK_FILE is set but GHL_INTERNAL_TOK_FILE '
    + 'is not. GHL_TOK_FILE no longer does anything (renamed in 0.43.0), so this run would '
    + 'silently fall back to the shared default token file and could authenticate as the wrong '
    + 'account.\nRename the env var, then retry — same value, new name: '
    + 'export GHL_INTERNAL_TOK_FILE="<same path you had in GHL_TOK_FILE>"');
  process.exit(2);
}
const tokFile = process.env.GHL_INTERNAL_TOK_FILE || DEFAULT_TOKEN_FILE;
// Test seam: print the resolved token-file path and exit, so the suite can assert that capture
// and edit resolve the SAME file. Checked AFTER the legacy guard, BEFORE the usage check.
if (process.argv.includes('--print-token-file')) { console.log(tokFile); process.exit(0); }

const [LOC, WID, specPath] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const assumeAssociated = process.argv.includes('--assume-associated');
// Both overrides were documented in the header but only one was ever parsed, so
// --allow-dangling-parentkeys silently did nothing and its guard could not be overridden
// from the CLI at all. Parse every override the commit body accepts.
const allowDanglingParentKeys = process.argv.includes('--allow-dangling-parentkeys');
const deadBranchAcknowledged = process.argv.includes('--ack-dead-branch');
const dryRun = process.argv.includes('--dry-run');
if (!LOC || !WID || !specPath) {
  console.error('usage: node edit.mjs <LOC> <WID> <edit-spec.json> [--assume-associated] [--allow-dangling-parentkeys] [--ack-dead-branch] [--ignore-unresolved] [--dry-run]');
  process.exit(1);
}

const spec = JSON.parse(readFileSync(specPath, 'utf8'));
// insertAfter {steps} → single-step ops before any pre-pass reads them (bl-389)
const ops = expandInsertSteps(spec.ops ?? []);
if (!ops.length) { console.error('edit-spec has no ops[]'); process.exit(1); }

const T = (readFileSync(tokFile, 'utf8').match(/Bearer (ey[A-Za-z0-9._-]+)/) || [])[1];
if (!T) { console.error('no Bearer token in', tokFile); process.exit(1); }
const decoded = JSON.parse(Buffer.from(T.split('.')[1], 'base64url').toString());
if (decoded.exp < Math.floor(Date.now() / 1000)) { console.error('token EXPIRED — recapture per auth-jwt-capture.md'); process.exit(1); }
const UID = decoded.authClassId;

const BASE = 'https://backend.leadconnectorhq.com';
const IFRAME = 'https://client-app-automation-workflows.leadconnectorhq.com';
const H = (w) => ({ authorization: 'Bearer ' + T, channel: 'APP', source: 'WEB_USER', version: '2021-07-28',
  accept: 'application/json, text/plain, */*', ...(w ? { 'content-type': 'application/json', origin: IFRAME, referer: IFRAME + '/' } : {}) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (m, p, b) => { await sleep(300); const r = await fetch(BASE + p, { method: m, headers: H(m !== 'GET'), body: b ? JSON.stringify(b) : undefined });
  const txt = await r.text(); let j; try { j = JSON.parse(txt); } catch { j = txt; } return { status: r.status, ok: r.ok, json: j }; };

// Best-effort custom-field fetch — mapped exactly like orchestrate()'s fetchEntities so the
// compiler can classify an update_opportunity's custom filterFields. Without this the edit
// path's ctx has NO customFields list, and a genuinely-mistyped field can't be caught (the
// compiler degrades to passthrough rather than throwing) while a warn sink also can't
// surface monetaryValue/shape notes. If the fetch fails, degrade gracefully (empty list) —
// never let a field fetch break an edit.
let customFields = [];
try {
  // search + model=all: the plain /customFields endpoint is CONTACT-only, so an edit that
  // touches an OPPORTUNITY custom field false-threw OPP_FIELD_UNKNOWN (live-caught 2026-07-18).
  const cfr = await call('GET', `/locations/${LOC}/customFields/search?parentId=&skip=0&limit=10000&documentType=field&model=all&query=&includeStandards=false`);
  const cf = cfr.ok ? cfr.json : {};
  customFields = (cf.customFields || cf || []).map((c) => ({ id: c.id || c._id, name: c.name, fieldKey: c.fieldKey, dataType: c.dataType, model: c.model }));
  if (!Array.isArray(customFields)) customFields = [];
} catch { customFields = []; }

// cid is left undefined on purpose (same as orchestrate()): the trigger envelope's
// company_id then drops out of the JSON rather than carrying a placeholder string.
// warn sink collects compiler notes (shape/classification warnings). flushWarnings() prints
// them, and MUST run on every exit path — including the early ones (dry-run, tag abort, PUT
// fail) — or a shape/classification warning captured during compile is silently swallowed.
const warnings = [];
const flushWarnings = () => { for (const w of warnings) console.warn('warn:', w); };
const fresh = (await call('GET', `/workflow/${LOC}/${WID}?includeScheduledPauseInfo=true`)).json;
if (!fresh || !fresh.workflowData) { console.error('could not GET workflow', WID, '—', JSON.stringify(fresh).slice(0, 200)); process.exit(2); }
// Marketplace index, gated the same way the build path gates it (orchestrate()'s
// `usesMarketplace`): fetched ONLY when an op actually carries marketplace:true, so a
// native edit issues exactly the requests it always has. An empty index is still a real
// index, so an unresolvable key raises MARKETPLACE_KEY_UNKNOWN rather than crashing.
const marketplace = opsUseMarketplace(ops)
  ? buildMarketplaceIndex(await fetchMarketplace(call, LOC, fresh))
  : buildMarketplaceIndex({ assets: null, modules: { actions: [], triggers: [] } });
const ctx = { loc: LOC, cid: undefined, uid: UID, companyAge: 0, idGen: makeUuidV4, catalog: loadCatalog(),
  marketplace, customFields, warn: (msg) => warnings.push(msg) };

// THE ACCOUNT RESOLVER, gated exactly as the MCP tool gates it: it runs only when an op carries a name, and reads only the
// lists of the kinds of name it finds. --ignore-unresolved proceeds anyway.
let editOps = ops;
if (opsNeedResolution(editOps, fresh.workflowData.templates ?? [])) {
  const lists = accountLists({ call, loc: LOC });
  await lists.readFor((rows) => resolveOps(editOps, buildResolvers(rows), fresh.workflowData.templates ?? []));
  const resolved = resolveOps(editOps, buildResolvers(lists.rows()), fresh.workflowData.templates ?? []);
  editOps = resolved.ops;
  if (resolved.unresolved.length) {
    const lines = sayEach(resolved.unresolved).map((line) => `  ${line}`).join('\n') + unreadNote(lists.unreadable);
    if (!process.argv.includes('--ignore-unresolved')) {
      console.error(`UNRESOLVED_DEPS: ${resolved.unresolved.length} name(s) mean nothing on this account, or more than one thing:\n${lines}\n`
        + `${nextStepFor(resolved.unresolved)} Or pass --ignore-unresolved.`);
      process.exit(1);
    }
    console.warn(`UNRESOLVED (ignored):\n${lines}`);
  }
}
const { stepOps, triggerOps, settingsOps, stickyOps } = partitionOps(editOps);
const settingsPatch = mergeSettingsOps(settingsOps);
ctx.settingsSender = layOver('senderAddress', fresh.senderAddress ?? {}, settingsPatch?.senderAddress) ?? {};   // for the e-mail steps that this edit adds
const stickyPlan = stickyOps.map((op) => planStickyNoteOp(op, { loc: LOC, wid: WID, skipStickyCheck: process.argv.includes('--skip-sticky-check') }));   // separate resource: POST/PATCH /workflows/sticky-note   // Settings-tab keys (updateSettings ops), merged over the stored doc at commit
const listTriggers = async () => {
  const tr = (await call('GET', `/workflow/${LOC}/trigger?workflowId=${WID}`)).json;
  return Array.isArray(tr) ? tr : (tr?.triggers || tr?.data || []);
};

const { templates, diff, opResults } = applyOps(fresh.workflowData.templates ?? [], stepOps, { ctx, idGen: makeUuidV4, stepIndexCounter: fresh.meta?.stepIndexCounter });
// same as the MCP tool: trigger `target` resolves against the POST-EDIT step roster
ctx.externalRefs = externalRefsOf(templates);
const body = editCommitBody(fresh, templates, diff, UID, { assumeAssociated, allowDanglingParentKeys, deadBranchAcknowledged, catalog: ctx.catalog, warn: ctx.warn, settingsPatch, skipSettingsCheck: process.argv.includes('--skip-settings-check') });
// WORKFLOW-level rules need the trigger set even for step-only edits (an action can be illegal
// purely because of the trigger above it) — one GET, same oracle GHL's builder runs pre-save.
{ const trig = rulesNeedTriggers(templates, ctx.catalog?.workflowRules) || triggerOps.length ? await listTriggers() : [];
  checkWorkflowRules({ templates, triggers: trig, settings: { senderAddress: body.senderAddress ?? fresh.senderAddress },
    publishing: fresh.status === 'published', status: fresh.status, creationSource: fresh.creationSource },
    ctx.catalog?.workflowRules, { skipWorkflowRules: process.argv.includes('--skip-workflow-rules'), warn: ctx.warn }); }
const triggersBefore = triggerOps.length ? await listTriggers() : [];
const plan = triggerOps.length
  // workflowStatus is the TARGET WORKFLOW's own status — addTrigger/duplicateTrigger need it
  // to decide what `status` a freshly-created trigger carries (measured 2026-08-28: `status`
  // follows the target workflow, not a hardcoded default — see edit-driver.mjs).
  ? planTriggerOps(triggerOps, { ctx, wid: WID, uid: UID, existing: triggersBefore, workflowStatus: fresh.status })
  : [];

// Tag pre-creation — the edit-path analog of what orchestrate() does before a build.
// GHL references tags by NAME and rejects unknown ones, so every tag an op references
// must exist BEFORE the commit/POST lands. Without this, an edit silently points at a
// tag that doesn't exist (and a tag TRIGGER on a missing tag never fires).
const neededTags = collectOpTags(ops);
let tagsToCreate = [];
if (neededTags.length) {
  const tl = await call('GET', `/locations/${LOC}/tags`);
  const have = (Array.isArray(tl.json) ? tl.json : (tl.json?.tags ?? [])).map((t) => t.name);
  tagsToCreate = missingTags(neededTags, have);
}

if (dryRun) {
  console.log('=== DRY RUN (nothing sent) ===');
  console.log('ops:', ops.map((o) => o.op).join(', '));
  if (stepOps.length) {
    for (const { op, removes } of opResults) if (removes) console.log(`${op} removes ${removes.count} step(s):`, removes.steps.map((s) => `'${s.name ?? s.id}' (${s.type})`).join(', '));
    console.log('diff:', JSON.stringify(diff));
    console.log('templates:', templates.length, 'steps (was', (fresh.workflowData.templates ?? []).length + ')');
  }
  if (settingsPatch) console.log('settings:', JSON.stringify(Object.fromEntries(Object.keys(settingsPatch).map((k) => [k, k === 'statsView' ? body.meta?.statsView : body[k]]))));
  for (const r of plan) console.log(r.noop ? `trigger: NOOP ${r.op} ${r.triggerId} — ${r.reason}` : `trigger: ${r.method} ${r.path}`, r.body ? JSON.stringify(r.body).slice(0, 200) : '');
  for (const r of stickyPlan) console.log(`sticky note: ${r.op} ${r.method} ${r.path}`, JSON.stringify(r.body).slice(0, 200));
  // A new/duplicated trigger's own POST carries status matching the target workflow (see
  // planTriggerOps), so on a PUBLISHED workflow it lands active immediately — no separate
  // activation PUT in the common case. The post-add REPAIR PUT (below, not in dry-run) only
  // runs for a trigger that still reads inactive afterward.
  if (plan.length) console.log('activation:', fresh.status === 'published'
    ? 'new/duplicated triggers POST with status:"published" and land active immediately; a repair PUT only runs if one still reads inactive afterward'
    : `SKIPPED — workflow is '${fresh.status}'; triggers stay inactive until you publish`);
  if (neededTags.length) console.log('tags referenced:', neededTags.join(', '),
    tagsToCreate.length ? `| WOULD CREATE: ${tagsToCreate.join(', ')}` : '| all exist');
  flushWarnings();
  process.exit(0);
}

console.log('\n=== EDIT REPORT ===');

// Create missing tags FIRST — before the commit and before any trigger POST.
for (const name of tagsToCreate) {
  const r = await call('POST', `/locations/${LOC}/tags`, { name });
  if (!r.ok) { console.error(`ABORT: could not create tag '${name}' (${r.status}) — the edit would reference a tag that doesn't exist.`); flushWarnings(); process.exit(2); }
}
if (tagsToCreate.length) console.log('created tags:', tagsToCreate.join(', '));
if (stepOps.length || settingsPatch) {
  const put = await call('PUT', `/workflow/${LOC}/${WID}`, body);
  console.log('PUT status:', put.status, put.ok ? 'OK' : 'FAIL');
  if (stepOps.length) console.log('diff:', JSON.stringify(diff));
  if (settingsPatch) console.log('settings:', Object.keys(settingsPatch).join(', '), '→', JSON.stringify(Object.fromEntries(Object.keys(settingsPatch).map((k) => [k, k === 'statsView' ? put.json?.meta?.statsView : put.json?.[k]]))));
  if (!put.ok) {
    const sv = parseServerValidation(put.json);
    console.log(sv ? `SERVER VALIDATION (${sv.validationType}): ${describeServerFindings(sv)}` : 'body: ' + JSON.stringify(put.json).slice(0, 240));
    flushWarnings(); process.exit(2);
  }
}

// sticky notes — a separate resource; one request each, recorded never dropped
for (const r of stickyPlan) {
  const res = await call(r.method, r.path, r.body);
  console.log(`${r.op}: ${r.method} ${r.path.split('?')[0]} → ${res.status} ${res.ok ? 'OK' : 'FAIL'}`, res.ok ? `_id=${res.json?._id ?? '?'}` : JSON.stringify(res.json ?? '').slice(0, 200));
}

let triggerFailed = false;
for (const r of plan) {
  // A modifyTrigger whose every requested value already matches the store is planned as a NOOP
  // (edit-driver.mjs): nothing to send, and a no-op PUT would only "verify" a write that never
  // happened (D-67). Say so and move on.
  if (r.noop) { console.log(`${r.op}: NOOP ${r.triggerId} — ${r.reason}`); continue; }
  const res = await call(r.method, r.path, r.body);
  r.madeId = res.json?.id ?? res.json?._id ?? res.json?.data?.id ?? null;
  console.log(`${r.op}: ${r.method} ${r.path.split('?')[0]} → ${res.status} ${res.ok ? 'OK' : 'FAIL'}`);
  if (!res.ok) { triggerFailed = true;
    const sv = parseServerValidation(res.json);
    console.log(sv ? `  SERVER VALIDATION (${sv.validationType}): ${describeServerFindings(sv)}` : '  body: ' + JSON.stringify(res.json).slice(0, 240)); }
}

// Activation check + REPAIR. `active` is a SERVER-MANAGED PROJECTION of the workflow's
// publish state, not a field any PUT body sets directly: a trigger record carries its OWN
// `status` field ("draft"|"published"), and `active === (status !== "draft")`. Sending
// `status:"published"` on the per-trigger PUT /workflow/{loc}/trigger/{triggerId} DOES
// activate a trigger already on a published workflow, verified by read-back; a bogus
// `status` string is silently accepted and ignored (200, unchanged), so this write is held
// to the same rule as every other one in this script: never trust the 200, always read
// `active` back.
//
// This step REPAIRS: for any trigger still inactive after the add, send one per-trigger PUT
// with the full record + status:"published", then re-list and verify again before ever
// reporting failure. Publishing itself remains a separate, user-confirmed decision this
// script never takes as a side effect of a trigger edit — this repair only fixes a
// trigger's OWN activation state on a workflow that was ALREADY published before this edit
// ran.
if (plan.length && !triggerFailed) {
  const after = (await call('GET', `/workflow/${LOC}/${WID}?includeScheduledPauseInfo=true`)).json;
  if (after?.status !== 'published') {
    console.log(`activation check: SKIPPED — workflow is '${after?.status}', not published.`);
    console.log('  The trigger is saved but will not fire until you publish (publish is opt-in).');
  } else {
    let live = await listTriggers();
    // Only what this edit made as on or was asked to switch on. What was off before, was sent as off, or was switched off meanwhile stays off.
    const wrong = (t) => !t.active && mustBeOn(t, { plan });
    let inactiveRecords = live.filter(wrong);
    if (inactiveRecords.length) {
      for (const t of inactiveRecords) {
        const tid = t.id ?? t._id;
        const repairPath = `/workflow/${LOC}/trigger/${tid}`;
        const res = await call('PUT', repairPath, { ...t, status: 'published' });
        // Per-attempt, matching the main trigger-write loop's style above — so an operator
        // reading the log SEES that a repair fired at all, not just the aggregate count below.
        console.log(`repair ${tid}: PUT ${repairPath} → ${res.status} ${res.ok ? 'OK' : 'FAIL'}`);
      }
      // NEVER TRUST THE 200 — a bogus/ignored `status` is silently accepted (measured
      // 2026-08-28). Re-list and let the read-back decide, exactly like every other write here.
      live = await listTriggers();
      inactiveRecords = live.filter(wrong);
    }
    const inactive = inactiveRecords.map((t) => t.name ?? t.id);
    const left = live.filter((t) => !t.active && !mustBeOn(t, { plan })).map((t) => t.name ?? t.id);
    if (left.length) console.log('left off, because this edit did not switch them on:', left.join(', '));
    console.log('triggers active:', live.filter((t) => t.active).length, '/', live.length,
      inactive.length
        ? `— STILL INACTIVE (repair PUT attempted + verified by read-back — see comment above): ${inactive.join(', ')}`
        : '');
    if (inactive.length) process.exitCode = 2;
  }
}

flushWarnings();
const back = (await call('GET', `/workflow/${LOC}/${WID}?includeScheduledPauseInfo=true`)).json;
console.log('steps now:', back?.workflowData?.templates?.length ?? '?', '| status:', back?.status);
console.log('URL:', `https://app.gohighlevel.com/v2/location/${LOC}/automation/workflow/${WID}`);
if (triggerFailed) process.exit(2);
