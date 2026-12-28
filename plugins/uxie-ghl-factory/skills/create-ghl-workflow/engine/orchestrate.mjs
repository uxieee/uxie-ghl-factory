// THE canonical build path. An agent must route every workflow build through
// orchestrate() — never hand-assemble calls — so dependency pre-creation and
// name resolution can't be forgotten (the "workflow built but its tags never
// existed" class of bug).
//
// What it guarantees, in order:
//   1. Resolve every human NAME → the account's real ID (pipelines/stages/
//      calendars/users/forms/custom-fields/AI-agents).
//   2. ABORT LOUDLY if an account-level dependency is missing (a pipeline/
//      calendar/user/form/agent that doesn't exist) — it will NOT build a
//      workflow that silently points at nothing. The caller surfaces the list.
//   3. AUTO-CREATE workflow-local dependencies that are safe to create: tags
//      and inline email templates.
//   4. compile → create draft → auto-save steps → create triggers.
//   5. Round-trip verify (sent vs GET) and report per-step.
//   6. Optional publish (opts.publish) — draft otherwise.
//
// The caller supplies a `gw` gateway: { call(method,path,body[,base]), loc, uid }.
// `call` returns { status, ok, json }. Kept transport-agnostic so it's testable.
import { compile } from './compiler.mjs';
import { planReadinessChecks, runReadinessChecks } from './preflight.mjs';
import { webhookUrlsFor } from './webhook-rail.mjs';
import { webhookMergeTags } from './webhook-mergetags.mjs';
import { builtBotFlow, isBotFlow, triggerRows } from './bot-flow.mjs';
import { planStickyNotes } from './sticky-notes.mjs';
import { makeUuidV4 } from './idgen.mjs';
import { loadCatalog } from './catalog.mjs';
import { accountLists, askOnce, isAccountList, unreadNote } from './account-lists.mjs';
import { collectRequiredTags, missingTags } from './tags.mjs';
import { readAllFolders, resolveFolderPath, checkFolderPath } from './folders.mjs';
import { lintOpportunityWrites } from './lints/opportunity.mjs';
import { lintTriggerRows } from './lints/trigger-rows.mjs';
import { lintTriggerEffects } from './lints/trigger-effects.mjs';
import { buildResolvers, resolveIR } from './resolve.mjs';
import { onceEach, sayEach } from './name-lookup.mjs';
import { danglingParentKeys } from './edit.mjs';
import { requiredKeysFor, isSupplied } from './required-fields.mjs';
import { fires } from './enforce.mjs';
import { fetchActionSchema, checkWorkflow, assetsPath } from './action-schema.mjs';
import { buildMarketplaceIndex, hasAssetLabelledStep, parseMarketplaceActions } from './marketplace.mjs';
import { walkNodes } from './ir.mjs';
import { readContainerForms } from './container-forms.mjs';
import { checkEmptyLoopBodies } from './loop-authoring.mjs';
import { resolveAgentSkills } from './agent-skills.mjs';
import { aiAgentOpenQuestions } from './ai-agent-questions.mjs';
import { validateAssets, describeFinding } from './asset-preflight.mjs';
import { engineReferenceFindings } from './engine-references.mjs';
import { parseServerValidation, describeServerFindings } from './server-validation.mjs';
import { checkGraphContextRules } from './graph-context-rules.mjs';
import { checkFieldCaps, describeCap } from './field-caps.mjs';
import { validateDocument, validateForWrite } from './write-validation.mjs';
import { bypassed, onlyIfCertain } from './allowed-faults.mjs';
import { stripNullNext, fillInputTriggerParams } from './terminals.mjs';
import { reminderKept } from './trigger-times.mjs';
import { senderLine } from './email-sender.mjs';

const BASE = 'https://backend.leadconnectorhq.com';

// Which attested required fields a PERSISTED step is missing. Uses the same
// presence-vs-non-empty rule the compiler applied, so verify cannot drift into a second,
// subtly different notion of "supplied" — a `waitForReply: false` is satisfied, an empty
// `description` is not.
export function missingRequiredFields(step) {
  const keys = requiredKeysFor(step?.type);
  if (!keys.length) return [];
  return keys.filter((k) => !isSupplied(step.type, k, step.attributes ?? {}));
}

// The same question, asked of GHL's OWN mined guards rather than our attested table.
//
// `requiredKeysFor` knows nine types (all conversationai_*), because each one cost a live probe.
// The compiler meanwhile refuses 69 types against `enforcement`, replayed from GHL's own publish
// validators — and verify never asked. So a round trip could come back {pass:N, issues:[]} for a
// step the builder renders with a red badge, on any of the sixty types the attested table has
// never heard of. Reading the guards off the PERSISTED attributes also catches the case the
// compiler cannot see: a field we sent that the server dropped.
//
// Throw-tier only. A warn-tier guard is advice at compile time and must not become a verify issue.
export function firedEnforcement(step, catalog) {
  const rules = catalog?.step?.(step?.type)?.enforcement?.throw;
  if (!rules?.length) return [];
  const attrs = step.attributes ?? {};
  return rules.filter((r) => fires(r, attrs)).map((r) => ({ field: r.field, guard: r.guard, support: r.support }));
}

const UPSTREAM_SECRET_KEY = /(?:authorization|token|jwt|api[-_ ]?(?:key|secret)|client[-_ ]?secret|password|credentials?|cookies?|session)/i;
const UPSTREAM_TOKENISH = /\bey(?=[a-z0-9._-]{0,200}[A-Z])[A-Za-z0-9._-]{20,}/g;      // a real token holds a capital letter; a tag such as eyelash-extensions-new-lead does not (bl-1712)
const UPSTREAM_BEARER = /\bBearer\s+[A-Za-z0-9._-]{8,}/gi;
const UPSTREAM_LABELED_SECRET = /\b((?:authorization|token|jwt|api[-_ ]?(?:key|secret)|client[-_ ]?secret|password|credentials?|cookies?|session))\s*([:=])\s*(?:Bearer\s+)?([^\s,;&#/]+)/gi;
function scrubUpstream(value, key = '') {
  if (UPSTREAM_SECRET_KEY.test(String(key))) return '<redacted>';
  if (typeof value === 'string') {
    return value
      .replace(UPSTREAM_TOKENISH, '<redacted>')
      .replace(UPSTREAM_LABELED_SECRET, (_match, label, separator) => `${label}${separator} <redacted>`)
      .replace(UPSTREAM_BEARER, 'Bearer <redacted>');
  }
  if (Array.isArray(value)) return value.map((item) => scrubUpstream(item));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([childKey, item]) => (
      [childKey, scrubUpstream(item, childKey)]
    )));
  }
  return value;
}

// Every list of the account, for a tool that shows them. Each is best-effort: a list that cannot be read is [] and stands in
// `unreadable`, so that "not found" is not the answer for a name that exists. A build reads only what it looks at (account-lists.mjs).
export async function fetchEntities(gw) {
  const lists = accountLists(gw);
  await lists.readAll();
  // Not enumerable, so the key set stays the registry's.
  return Object.defineProperty(lists.rows(), 'unreadable', { value: lists.unreadable, enumerable: false });
}

// Gather both marketplace sources for one location. Never throws — a build must not fail
// because an optional enrichment was unavailable, matching fetchActionSchema's contract.
// The two module reads are on the AI host; the caller's gateway routes them.
export async function fetchMarketplace(call, loc, wf) {
  const legs = { assets: 'failed', actions: 'failed', triggers: 'failed' };
  const get = async (leg, path) => {
    try {
      const r = await call('GET', path);
      if (r?.ok) { legs[leg] = 'ok'; return r.json; }
      return null;
    } catch { return null; }
  };
  const assets = await get('assets', assetsPath(loc, wf));
  const page = (type) =>
    `/marketplace/core/search/module?locationId=${encodeURIComponent(loc)}&type=${type}&isInstalled=true&skip=0&limit=200`;
  const actions = await get('actions', page('actions'));
  const triggers = await get('triggers', page('triggers'));
  return {
    assets,
    modules: {
      actions: Array.isArray(actions) ? actions : (actions?.modules ?? actions?.data ?? []),
      triggers: Array.isArray(triggers) ? triggers : (triggers?.modules ?? triggers?.data ?? []),
    },
    // WHICH LEGS SUCCEEDED. A failed leg used to collapse into "no modules", which the index read
    // as installed:false for every key and the compiler turned into MARKETPLACE_APP_NOT_INSTALLED —
    // a transient 5xx or an expired token read as "install the app first" (F5-11).
    legs,
  };
}

/** The step types of the app market of this location, or null when they cannot be read. */
async function marketplaceActionTypes(call, loc, wf) {
  try { const r = await call('GET', assetsPath(loc, wf)); return r?.ok ? new Set(parseMarketplaceActions(r.json).keys()) : null; } catch { return null; }
}

// email nodes carrying an inline template spec: attributes._template {title, html, previewText}
function collectEmailTemplates(ir) {
  const out = [];
  const walk = (nodes) => { for (const n of nodes ?? []) {
    if (n.type === 'email' && n.attributes?._template) out.push(n);
    for (const b of n.branches ?? []) walk(b.then);
    for (const p of n.paths ?? []) walk(p.then);
    for (const k of ['onEvent', 'onTimeout', 'onFound', 'onNotFound', 'default']) walk(n[k]);
  } };
  walk(ir.graph);
  return out;
}

// A dry run's verdict (W6a item 4): every error the checks found, one shape for every stage, plus what a real build
// would create. The server half needs a workflow id, so it does not run without one — said, not implied.
function dryRunCheck(report, collected) {
  const errors = [...collected];
  if (report.aborted && !errors.some((e) => e.stage === report.failurePhase)) {
    errors.push({ code: String(report.failurePhase ?? 'aborted').toUpperCase(), path: null, stage: report.failurePhase ?? null, context: report.aborted });
  }
  return { valid: errors.length === 0, errors, warnings: report.warnings, server: 'not run (no workflow)',
    wouldCreate: report.wouldCreate ?? { tags: [], templates: [] } };
}

export async function orchestrate(ir, gw, opts = {}) {
  const checkErrors = [];
  // The run rewrites the spec (resolved ids, placeholder template ids); a caller reusing its object must get it back as it
  // sent it — a second build on a mutated spec created no template and sent the placeholder to GHL (final review W6a).
  ir = structuredClone(ir);
  // A dry run reads past a missing dependency so the compile and every later layer still report (final review W6a).
  if (opts.dryRun === true && opts.ignoreUnresolved !== true) opts = { ...opts, ignoreUnresolved: true, __dryUnresolvedNotIgnored: true };
  // w6c-7 (ask, don't default): the AI Agent steps' unanswered questions, read from the spec before the run rewrites it.
  const openQuestions = aiAgentOpenQuestions(ir);
  const report = await runOrchestrate(ir, gw, opts, checkErrors);
  if (opts.dryRun === true) { report.dryRun = true; report.check = { ...dryRunCheck(report, checkErrors), openQuestions }; }
  return report;
}

async function runOrchestrate(ir, gw, opts, checkErrors) {
  const dry = opts.dryRun === true;
  const { loc, uid } = gw;
  const call = askOnce(gw.call, isAccountList(loc));
  const catalog = loadCatalog();
  // authored/compiled/steps are reported TOGETHER on purpose. A bare "steps: 8 | round-trip:
  // 8 clean" hid a dropped 51-step subtree on a live build (2026-07-16) because round-trip
  // only compares SENT vs GOT — both were 8. `authored` is the only number tied to what the
  // operator actually wrote. compile() hard-fails on a drop; this surfaces the shape anyway.
  const report = { wid: null, resolvedFrom: null, marketplaceRead: null, unresolved: [], createdTags: [], createdTemplates: [],
    authored: 0, compiled: 0, steps: 0, warnings: [], stickyNotes: { planned: 0, posted: 0, failed: [] }, readiness: [],
    triggers: { authored: 0, posted: 0, failed: [], ids: [], persisted: null }, webhookUrls: [], webhookPins: [], customCodeTests: [], verify: { pass: 0, issues: [] }, published: false,
    aborted: null, failurePhase: null, failureHttp: null };
  const callAt = async (failurePhase, method, path, body) => {
    try {
      return await call(method, path, body);
    } catch (error) {
      report.failurePhase = failurePhase;
      report.aborted = `Gateway transport failed during ${failurePhase}: ${error?.message ?? String(error)}`;
      return null;
    }
  };
  const dependencyCallAt = async (failurePhase, method, path, body) => {
    const response = await callAt(failurePhase, method, path, body);
    if (!response) return null;
    if (!response.ok) {
      report.failurePhase = failurePhase;
      report.failureHttp = {
        status: response.status ?? null,
        body: scrubUpstream(response.json ?? null),
      };
      // the save/update API announces validation failures in a structured payload — name the
      // findings instead of reporting an opaque HTTP status (server-validation.mjs)
      const sv = parseServerValidation(response.json);
      report.aborted = sv
        ? `GHL server validation (${sv.validationType}) rejected during ${failurePhase}: ${describeServerFindings(sv)}`
        : `Upstream non-2xx during ${failurePhase}: HTTP ${response.status ?? 'unknown'}`;
      return null;
    }
    return response;
  };

  const compileRejected = (e) => {
    if (e?.name !== 'IRError') throw e;
    checkErrors.push({ code: e.code ?? 'IR_ERROR', path: e.path ?? null, stage: 'compile', context: e.message });
    report.failurePhase = 'compile';
    report.aborted = `compile rejected (${e.code}): ${e.message}`;
    return report;
  };
  // A Loop or Router written as GHL stores it is read before anything looks for names, tags or bodies in it (bl-1056).
  try { ir.graph = readContainerForms(ir.graph); } catch (e) { return compileRejected(e); }

  // 1. resolve names → ids
  const lists = accountLists({ call, loc });
  await lists.readFor((rows) => resolveIR(structuredClone(ir), buildResolvers(rows)));
  // Only fetch when the IR asks for it: a native build must remain network-identical to
  // what it was before marketplace support existed. Walk every scope (branches, paths,
  // onEvent/onTimeout/onFound/…) rather than string-scanning the serialized IR — a
  // marketplace step nested inside an if/else branch must still be found, and an attribute
  // string that merely CONTAINS the text `"marketplace":true` (a pasted JSON body in a
  // custom_webhook step, say) must NOT be mistaken for one.
  let usesMarketplace = (ir.triggers ?? []).some((t) => t.marketplace === true);
  walkNodes(ir.graph ?? [], (n) => { if (n.marketplace === true) usesMarketplace = true; });
  const marketplace = usesMarketplace
    ? buildMarketplaceIndex(await fetchMarketplace(call, loc, ir))
    : buildMarketplaceIndex({ assets: null, modules: { actions: [], triggers: [] } });
  report.marketplaceRead = usesMarketplace ? marketplace.readFailed : null;
  const unresolved = onceEach(resolveIR(ir, buildResolvers(lists.rows())).unresolved), said = sayEach(unresolved, (u, choices) => `${u.name}${choices}`);
  report.unresolved = unresolved;
  const countLists = () => { report.resolvedFrom = Object.fromEntries([...lists.read].map(([name, rows]) => [name, rows.length])); };   // the lists that were read, no other
  countLists();

  // 2. ABORT on missing account-level deps (don't build something broken)
  // a dry run collects these and carries on (the caller did not ask to ignore them — the report still says invalid)
  if (opts.__dryUnresolvedNotIgnored && unresolved.length) {
    for (const [i, u] of unresolved.entries()) checkErrors.push({ code: 'DEPENDENCY_UNRESOLVED', path: u.where ?? null, stage: 'dependency_resolution', context: said[i] });
  }
  if (unresolved.length && !opts.ignoreUnresolved) {
    for (const [i, u] of unresolved.entries()) checkErrors.push({ code: 'DEPENDENCY_UNRESOLVED', path: u.where ?? null, stage: 'dependency_resolution', context: said[i] });
    report.failurePhase = 'dependency_resolution';
    const blind = lists.unreadable;
    report.aborted = `Missing account dependencies: ${sayEach(unresolved, (u, choices) => `${u.name} (${u.where})${choices}`).join('; ')}.` + unreadNote(blind);
    if (blind.length) report.unreadableEntities = blind;
    return report;
  }

  // 3. CREATE NOTHING YET (W6a item 3). Inline email templates and missing tags used to be POSTed here, before the
  //    compile, the validation gate and validate-assets — so a spec any of those refused still left both behind.
  //    3a: an inline template compiles against a PLACEHOLDER id, swapped for the real one once it exists.
  //    3b: the tag list is READ now; the missing ones are created after every check.
  const pendingTemplates = [];
  for (const n of collectEmailTemplates(ir)) {
    const placeholder = `__pending_email_template_${pendingTemplates.length}__`;
    pendingTemplates.push({ spec: n.attributes._template, placeholder });
    n.attributes.template_id = placeholder; n.attributes.templatesource = 'email-builder';
    delete n.attributes._template;
  }
  const required = collectRequiredTags(ir);
  let pendingTags = [];
  if (required.length) {
    const tl = await dependencyCallAt('tag_list', 'GET', `/locations/${loc}/tags`);
    if (!tl) return report;
    const tagList = Array.isArray(tl.json) ? tl.json : (tl.json?.tags ?? []);
    pendingTags = missingTags(required, tagList.map((t) => t.name));
  }
  // W6 item 11: the folder path is RESOLVED here (reads only); missing levels are created after every check, below.
  let folderPlan = null;
  if (ir.folderPath !== undefined) {
    const stop = (code, message) => {
      checkErrors.push({ code, path: 'folderPath', stage: 'folder_resolution', context: message });
      if (dry) return null;
      report.failurePhase = 'folder_resolution'; report.aborted = message; return report;
    };
    try {
      checkFolderPath(ir.folderPath, ir.createFolderIfMissing);
      const read = await readAllFolders(call, loc);
      if (!read.folders) { const r = stop('FOLDER_READ', `the folder list could not be read in full: ${read.error}`); if (r) return r; }
      else {
        const res = resolveFolderPath(read.folders, ir.folderPath);
        if (res.missing.length && ir.createFolderIfMissing !== true) {
          const r = stop('FOLDER_MISSING', `FOLDER_MISSING: folder '${res.missing[0]}' does not exist under ${res.ids.length ? `'${ir.folderPath[res.ids.length - 1]}'` : 'the root'} `
            + '— pass createFolderIfMissing:true to create it, or fix the name.');
          if (r) return r;
        } else folderPlan = res;
      }
    } catch (e) {
      if (e?.name !== 'IRError') throw e;
      const r = stop(e.code, e.message); if (r) return r;
    }
  }
  if (dry) report.wouldCreate = { tags: pendingTags, templates: pendingTemplates.map((t) => t.spec.title),
    ...(folderPlan ? { folders: folderPlan.missing } : {}) };

  // 4. compile + build. IR rejections (OPP_UNASSOCIATED, schema/invariant errors)
  //    land in report.aborted like the other failure modes — not a raw throw.
  // w6c-7 (QA follow-up 2): an AI Agent step's skill ids must exist in the library, read through the gateway. Unresolved ids, and a
  // library that cannot be read, both refuse the build before compile: nothing is written with a skill the library does not return.
  const skillCheck = await resolveAgentSkills(ir, call, loc);
  if (skillCheck.unavailable || skillCheck.unresolved.length) {
    report.failurePhase = 'agent_skills';
    report.aborted = skillCheck.unavailable
      ? `The build is refused: the AI Agent skills cannot be verified (${skillCheck.unavailable}). Read the library again before building.`
      : `The build is refused: unresolved AI Agent skill id(s): ${skillCheck.unresolved.join(', ')}. The library does not return them; check GET /workflow/agent/{loc}/skills or remove them from the step.`;
    return report;
  }
  let built;
  try {
    // w6c-3 (ruling 2026-11-07): build_workflow refuses an authored Loop with an empty body (code loop-body-empty, with its path).
    // Refused whatever the spec's origin (a NEW workflow is built, even from an exported spec).
    checkEmptyLoopBodies(ir.graph);
    const context = (rows, warn) => ({ loc, cid: undefined, uid, companyAge: 0, idGen: makeUuidV4, catalog, marketplace,
      customFields: rows.customFields,
      // the per-location half of the {{custom_values.*}} merge-tag vocabulary (merge-tags.mjs);
      // read when a step writes such a tag
      customValues: rows.customValues,
      // call_status matches dispositions BY NAME — the compiler warns on one this account lacks
      callDispositions: rows.callDispositions,
      warn,
      // §5: an account-wide email sender default. Reachable two ways — programmatically via
      // opts.senderDefault, or declaratively as a top-level `senderDefault` on the IR (which
      // parseIR passes through). Without either, email steps fall back to {{location.*}}.
      senderDefault: opts.senderDefault ?? ir.senderDefault,
      // Inbound-webhook sample payload (opts or top-level IR key): lets the compiler lint every
      // {{inboundWebhookRequest.*}} reference against the paths that will exist once the sample is
      // pinned as the trigger's reference (webhook-rail.mjs).
      sampleWebhookPayload: opts.sampleWebhookPayload ?? ir.sampleWebhookPayload,
      // Deliberate override for STEP_TYPE_UNKNOWN — see compiler.mjs. Off by default:
      // an unrecognised type builds a step the builder cannot render or open.
      skipEnforcement: opts.skipEnforcement,
      // the caller's deliberate force-build: the opportunity name guard warns instead of throwing
      ignoreUnresolved: opts.ignoreUnresolved === true,
      allowUnknownStepTypes: opts.allowUnknownStepTypes,
      // merge-tags.mjs hatches. MERGE_TAG_UNKNOWN names strictMergeTags:false as the remedy, and
      // until wave10 neither reached this ctx, so the advice could not be followed.
      strictMergeTags: opts.strictMergeTags,
      // IFELSE_VOCAB names this hatch as its remedy; until bl-401 no caller could reach it
      skipIfElseVocab: opts.skipIfElseVocab === true,
      skipMergeTagCheck: opts.skipMergeTagCheck,
      // compiler.mjs checkTriggerRules (TRIGGER_UNIQUE_ONLY) honours the same hatch as the document rules
      skipWorkflowRules: opts.skipWorkflowRules });
    await lists.readFor((rows) => compile(structuredClone(ir), context(rows, () => {})));
    countLists();
    built = compile(ir, context(lists.rows(), (msg) => report.warnings.push(msg)));
  } catch (e) {
    return compileRejected(e);
  }
  report.authored = built.authored;
  report.compiled = built.compiled;
  const ph = built._wid;

  // ── Asset pre-flight ────────────────────────────────────────────────────────────────────
  // Ask GHL's own reference validator about this build BEFORE creating anything, so a step
  // pointing at a deleted calendar / removed user / missing workflow is a named, pre-write
  // abort instead of a workflow that saves clean and silently misbehaves. Reference-only —
  // it does NOT check field shapes (see asset-preflight.mjs). Fail-open: if the endpoint is
  // unreachable the build proceeds and the report says it was skipped.
  // WORKFLOW-level rules (GHL's WorkflowValidator — the layer that blocks a save before any
  // HTTP). Graph-scoped + trigger-aware, so it needs the compiled templates AND trigger bodies
  // together; that is only true here. Hatch: opts.skipWorkflowRules.
  // WORKFLOW-level rules run inside the validation gate below, with every other layer — one entry
  // point per write, so no path can assemble a shorter list than another (write-validation.mjs).
  // Graph-CONTEXT rules: GHL validators that need the whole template list rather than one node's
  // attributes — goto placement (needs the parent) and math_operation's upstream reference (needs
  // every other math step). Both are result:'warning' in GHL, so both warn and neither aborts.
  checkGraphContextRules(built.autoSaveBody?.workflowData?.templates,
    { warn: (m) => report.warnings.push(m), skipGraphContextRules: opts.skipGraphContextRules });
  for (const f of lintTriggerEffects(built.triggerBodies, built.autoSaveBody?.workflowData?.templates, built.autoSaveBody)) report.warnings.push(`${f.code}: ${f.msg}`);
  // Measured field caps (field-caps.mjs): the server stores an over-length value verbatim and
  // the round-trip reads clean; only the builder objects. Warned here — the build path's own
  // schema layer (action-schema) is the general check; this names the four caps crossed live.
  for (const f of checkFieldCaps(built.autoSaveBody?.workflowData?.templates)) report.warnings.push(`FIELD_CAP: ${describeCap(f)}`);

  // The gate's marketplace types come from the COMPILED document (bl-315): a step GHL labels as an asset
  // (workflowsActionType) needs the list even when no IR node said marketplace:true — Find company is
  // authored as a container and compiles to an INTERNAL-labelled step. Read here only in that case, so a
  // native build stays network-identical.
  const gateMarketplaceTypes = usesMarketplace
    ? (marketplace.actionTypes?.() ?? null)
    : (hasAssetLabelledStep(built.autoSaveBody?.workflowData?.templates)
      ? await marketplaceActionTypes(call, loc, ir)
      : new Set());

  // ── THE VALIDATION GATE, offline half (write-validation.mjs) — before ANYTHING is created ──
  // One call, every offline layer: GHL's WorkflowValidator rules (publish-only ones when this
  // build publishes), the canvas's stored error flag, and the engine oracle — the classes GHL's
  // own validator answers valid:true on. A marketplace build leaves unknown types a warning: its
  // steps carry isMarketplaceAction and the native catalogue does not list them.
  const offline = validateDocument({
    intent: 'build',
    templates: built.autoSaveBody?.workflowData?.templates ?? [],
    triggers: built.triggerBodies ?? [],
    settings: { senderAddress: built.autoSaveBody?.senderAddress ?? ir.settings?.senderAddress },
    status: opts.publish === true ? 'published' : 'draft',
    catalog,
    marketplaceTypes: gateMarketplaceTypes,
    skipWorkflowRules: opts.skipWorkflowRules,
    allow: dry ? false : opts.allowValidationFailure,
  });
  report.validation = { intent: 'build', publishing: offline.publishing, engine: { errors: offline.engine.errors, warnings: offline.engine.warnings.length },
    rules: { findings: offline.rules.findings, skipped: offline.rules.skipped.map((r) => r.rule), notEvaluable: offline.rules.notEvaluable },
    canvas: { errors: offline.canvas.errors } };
  for (const f of offline.engine.warnings) report.warnings.push(`VALIDATION ${f.check}: '${f.stepName ?? f.stepId}' (${f.type}): ${f.message}`);
  for (const a of offline.rules.advisories ?? []) report.warnings.push(`WORKFLOW_RULE_SOFT: [${a.rule}] ${a.message}`);
  for (const r of offline.rules.skipped) report.warnings.push(`WORKFLOW_RULE SKIPPED (skipWorkflowRules): [${r.rule}] ${r.message}`);
  // A dry run reports every offline finding and goes on to the asset checks, so one call names everything.
  if (dry && offline.blocked) {
    for (const f of offline.rules.findings) checkErrors.push({ code: f.rule, path: f.stepId ?? null, stage: 'workflow_rules', context: f.message });
    for (const f of offline.canvas.errors) checkErrors.push({ code: 'CANVAS_ERROR', path: f.stepId ?? null, stage: 'canvas', context: f.message });
    for (const f of offline.engine.errors) checkErrors.push({ code: f.check, path: f.stepId ?? null, stage: 'validation_engine', context: f.message });
  } else if (offline.blocked) {
    // The rules layer keeps the phase it has always aborted with; the rest are the gate's own.
    report.failurePhase = offline.blockingLayer === 'workflow_rules' ? 'workflow_rules' : 'validation_engine';
    report.aborted = offline.blockingLayer === 'workflow_rules'
      ? `WORKFLOW_RULE: GHL's builder would REFUSE to save this workflow (WorkflowValidator):\n${offline.summary}`
      : `VALIDATION_GATE (${offline.blockingLayer}): ${offline.stopping.length} finding(s) — nothing was created.\n${offline.summary}\n${onlyIfCertain(offline)}`;
    return report;
  }

  // The templates and tags this build will create do not exist yet: a pending template id is left out of the
  // reference check (GHL would call it missing), and a pending tag's not-found warning is set aside, named.
  const pendingTemplateIds = new Set(pendingTemplates.map((t) => t.placeholder));
  const withoutPendingTemplates = (list) => (list ?? []).map((t) => (pendingTemplateIds.has(t?.attributes?.template_id)
    ? { ...t, attributes: Object.fromEntries(Object.entries(t.attributes).filter(([k]) => k !== 'template_id' && k !== 'templatesource')) }
    : t));
  const assetTemplates = pendingTemplateIds.size ? withoutPendingTemplates(built.autoSaveBody?.workflowData?.templates) : built.autoSaveBody?.workflowData?.templates;
  const assetCheck = await validateAssets(call, loc, {
    templates: assetTemplates,
    triggers: built.triggerBodies,
    companyId: built.autoSaveBody?.companyId,
  });
  // The engine's own reference checks (engine-references.mjs): custom-object schemas and the sites
  // validate-assets skips. Folded into the same errors, so the same ignoreAssetErrors hatch applies.
  {
    const extra = await engineReferenceFindings(call, loc, assetTemplates ?? []);
    assetCheck.errors = [...(assetCheck.errors ?? []), ...extra.errors];
    assetCheck.warnings = [...(assetCheck.warnings ?? []), ...extra.warnings];
  }
  {
    const pendingTagNames = new Set(pendingTags.map((n) => String(n).toLowerCase()));
    const isPending = (f) => f?.assetType === 'tag' && pendingTagNames.has(String(f.assetId ?? '').toLowerCase());
    const pending = [...assetCheck.errors, ...assetCheck.warnings].filter(isPending);
    if (pending.length) {
      // GHL reports a missing tag once per site (trigger and step): one entry per tag
      assetCheck.pendingCreation = [...new Set(pending.map((f) => String(f.assetId)))].map((assetId) => ({ assetType: 'tag', assetId }));
      assetCheck.errors = assetCheck.errors.filter((f) => !isPending(f));
      assetCheck.warnings = assetCheck.warnings.filter((f) => !isPending(f));
    }
  }
  report.assetPreflight = assetCheck;
  const sender = senderLine(built.autoSaveBody?.workflowData?.templates, built.autoSaveBody?.senderAddress);
  if (sender) report.emailSender = sender;
  // ACCOUNT-READINESS (G15, advisory): will the channels/types this workflow uses actually
  // FUNCTION on this location? Read-only signals, never blocks; unverifiable planes say so.
  try {
    const rPlan = planReadinessChecks({
      templates: built.autoSaveBody?.workflowData?.templates ?? [],
      triggerTypes: (built.triggerBodies ?? []).map((t) => t.type),
      settings: ir.settings ?? {}, catalog,
    });
    report.readiness = rPlan.length ? await runReadinessChecks(rPlan, { call, loc }) : [];
    for (const c of report.readiness) if (c.ok === false) report.warnings.push(`readiness: ${c.detail} (needed by ${c.why.join('; ')})`);
  } catch (e) { report.readiness = [{ key: 'readiness', checked: false, ok: null, detail: `pre-flight failed to run: ${e.message}`, why: [] }]; }
  for (const w of assetCheck.warnings ?? []) report.warnings.push(`asset: ${describeFinding(w)}`);
  if (dry) for (const f of assetCheck.errors ?? []) checkErrors.push({ code: f.ruleId ?? 'ASSET_REFERENCE', path: f.stepId ?? null, stage: 'validate_assets', context: describeFinding(f) });
  else if (assetCheck.errors?.length && opts.ignoreAssetErrors !== true) {
    report.failurePhase = 'validate_assets';
    report.aborted = `GHL rejected ${assetCheck.errors.length} asset reference(s) before any write: `
      + assetCheck.errors.map(describeFinding).join('; ')
      + '. Create the missing objects, correct the references, or pass ignoreAssetErrors to build anyway.'
      // Steps that send a bill, an estimate or a document: the save itself was refused too, and an empty draft stayed (live 2026-12-28, run p227-5gr7).
      + (assetCheck.errors.some((f) => f.ruleId === 'ASSET_USER_NOT_FOUND') ? ' A missing user: for a step that sends an invoice, an estimate or a document, HighLevel refuses the save too, so ignoreAssetErrors does not help. Name a user of this sub-account. A sign-in that belongs to the agency is not one.' : '');
    return report;
  }

  // STICKY NOTES (sticky-notes.mjs): a separate resource the builder creates the moment a note
  // is placed — validated BEFORE any write so a bad note aborts like a bad step would.
  let notePlans = [];
  try { notePlans = planStickyNotes(ir.stickyNotes, { loc, wid: ph, skipStickyCheck: opts.skipStickyCheck }); report.stickyNotes.planned = notePlans.length; }
  catch (e) { report.failurePhase = 'compile'; report.aborted = `sticky notes rejected (${e.code ?? 'STICKY_NOTE'}): ${e.message}`; return report; }

  // ── Custom-code sandbox pre-flight (custom-code-test rail, live-proven 2026-08-22) ───────
  // Every custom_code step is run in GHL's own sandbox (POST /workflow/custom-code/run-test) with
  // the step's code + its inputData sample — the same call the builder's "Test code" button makes.
  // A passing run REPLACES the authored `output` sample with the REAL return object (its keys are
  // what the {{custom_code.N.<key>}} picker offers), warning when the keys differ. A thrown/invalid
  // run is RECORDED as a warning and the authored sample is kept; opts.strictCustomCode makes it
  // abort instead. Nothing in the account is touched. Hatch: opts.skipCustomCodeTest.
  if (opts.skipCustomCodeTest !== true) {
    const allTemplates = [built.autoSaveBody?.workflowData?.templates, built.createBody?.workflowData?.templates]
      .filter(Array.isArray);
    const seenIds = new Set();
    for (const list of allTemplates) for (const t of list) {
      if (t?.type !== 'custom_code' || seenIds.has(t.id)) continue;
      seenIds.add(t.id);
      const a = t.attributes ?? {};
      const r = await callAt('custom_code_test', 'POST', '/workflow/custom-code/run-test',
        { location_id: loc, attributes: { language: a.language ?? 'javascript', code: a.code ?? '', inputData: a.inputData ?? {} } });
      if (!r) return report;
      const j = r.ok && r.json && typeof r.json === 'object' ? r.json : null;
      const out = j?.output;
      const valid = out !== null && typeof out === 'object' && !Array.isArray(out) && Object.keys(out).length > 0;
      const entry = { id: t.id, name: t.name ?? null, status: r.status, passed: !!j && j.hasError !== true && valid,
        hasError: j?.hasError === true, errorMessage: j?.errorMessage ?? null,
        authoredKeys: Object.keys(a.output ?? {}), outputKeys: valid ? Object.keys(out) : [],
        consoleErrors: Array.isArray(j?.consoleErrors) ? j.consoleErrors : [], replacedOutput: false };
      if (entry.passed) {
        const authored = a.output ?? {};
        const missing = entry.authoredKeys.filter((k) => !(k in out));
        const extra = entry.outputKeys.filter((k) => !(k in authored));
        if (missing.length || extra.length) report.warnings.push(`custom_code '${entry.name ?? t.id}': sandbox output keys differ from the authored sample (missing: ${missing.join(',') || '-'}; extra: ${extra.join(',') || '-'}) — the sandbox result was saved as the step's output`);
        // apply to EVERY copy of this template (create + auto-save bodies may hold distinct objects)
        for (const l2 of allTemplates) for (const t2 of l2) if (t2?.id === t.id) t2.attributes = { ...(t2.attributes ?? {}), output: out };
        entry.replacedOutput = true;
      } else {
        const why = j ? (j.errorMessage ?? (valid ? 'unknown' : 'output is not a non-empty object')) : `HTTP ${r.status}`;
        report.warnings.push(`custom_code '${entry.name ?? t.id}': sandbox test did not pass (${why}); the authored output sample was kept`);
        if (opts.strictCustomCode === true) {
          report.customCodeTests.push(entry);
          report.failurePhase = 'custom_code_test';
          report.aborted = `custom_code '${entry.name ?? t.id}' failed the sandbox test: ${why}`;
          return report;
        }
      }
      report.customCodeTests.push(entry);
    }
  }

  // A dry run stops here: every check has run, nothing was created.
  if (dry) return report;

  // ── CREATE THE DEPENDENCIES — only now, after every offline and reference check passed (W6a item 3) ──
  const realTemplateIds = new Map();
  for (const t of pendingTemplates) {
    const tc = await dependencyCallAt('email_template_create', 'POST', '/emails/builder', { locationId: loc, type: 'html', title: t.spec.title, name: t.spec.title, updatedBy: uid, isPlainText: false });
    if (!tc) return report;
    const tid = tc.json?.id || tc.json?._id;
    if (!tid) { report.failurePhase = 'email_template_create'; report.aborted = `email template '${t.spec.title}' was created with no id in the answer (HTTP ${tc.status ?? '?'})`; return report; }
    report.createdTemplates.push({ title: t.spec.title, id: tid });
    const data = await dependencyCallAt('email_template_data_create', 'POST', '/emails/builder/data', { locationId: loc, templateId: tid, updatedBy: uid, html: t.spec.html, editorType: 'html', previewText: t.spec.previewText || '', isPlainText: false });
    if (!data) return report;
    realTemplateIds.set(t.placeholder, tid);
  }
  if (realTemplateIds.size) {
    const real = (o) => (o == null ? o : JSON.parse([...realTemplateIds].reduce((str, [ph, id]) => str.split(ph).join(id), JSON.stringify(o))));
    built.createBody = real(built.createBody);
    built.autoSaveBody = real(built.autoSaveBody);
    built.triggerBodies = real(built.triggerBodies);
  }
  for (const name of pendingTags) {
    const r = await dependencyCallAt('tag_create', 'POST', `/locations/${loc}/tags`, { name });
    if (!r) return report;
    report.createdTags.push(name);
  }
  // Missing folders, outermost first, each under the one before; then the workflow is filed by parentId on BOTH the
  // create and the auto-save body (the auto-save's own parentId:null would otherwise move it back to the root).
  if (folderPlan) {
    let parent = folderPlan.ids.at(-1) ?? null;
    const created = [];
    for (const name of folderPlan.missing) {
      const f = await dependencyCallAt('folder_create', 'POST', `/workflow/${loc}/directory`, { type: 'directory', name, updatedBy: uid, parentId: parent });
      if (!f) { report.folder = { path: ir.folderPath, id: null, created }; return report; }
      const id = f.json?.id ?? f.json?._id;
      if (!id) { report.failurePhase = 'folder_create'; report.aborted = `folder '${name}' was created with no id in the answer`; report.folder = { path: ir.folderPath, id: null, created }; return report; }
      created.push({ name, id });
      parent = id;
    }
    built.createBody.parentId = parent;
    if (built.autoSaveBody) built.autoSaveBody.parentId = parent;
    report.folder = { path: ir.folderPath, id: parent, created };
  }

  const c = await callAt('workflow_create', 'POST', `/workflow/${loc}`, built.createBody);
  if (!c) return report;
  const WID = c.json?.id || c.json?._id;
  if (!WID) { report.failurePhase = 'workflow_create'; report.aborted = `create failed: ${c.status}`; return report; }
  report.wid = WID;
  const swap = (o) => JSON.parse(JSON.stringify(o).split(ph).join(WID));
  const sent = swap(built.autoSaveBody);

  // ── THE VALIDATION GATE, server half — against the EMPTY draft, before a single step is written. ──
  // A refusal here leaves only the empty draft, named as it was asked for: nothing half-built.
  // A flow bot's entry trigger is unbound by design until its agent exists (workflow-FIRST creation
  // order), so it is left out of this call rather than refused for the one thing it cannot have yet.
  const unboundFlowEntry = (t) => t?.type === 'conv_ai_trigger' && !(t.conditions ?? []).some((c) => c?.field === 'botId');
  const gateTriggers = built.triggerBodies.map(swap).filter((t) => !unboundFlowEntry(t));
  if (gateTriggers.length < built.triggerBodies.length) {
    report.warnings.push('VALIDATION: the flow\'s entry trigger has no agent yet, so its trigger layer is judged when it is bound, not here');
  }
  const gate = await validateForWrite({
    // the DOCUMENT, never a separate template array: the gate must judge the bytes this write sends
    // The rules see EVERY trigger (a flow's AI steps require its entry trigger, bound or not);
    // GHL's validator is shown only the ones it can judge yet.
    intent: 'build', call, loc, wid: WID, document: sent, triggers: built.triggerBodies.map(swap), serverTriggers: gateTriggers,
    settings: { senderAddress: sent.senderAddress }, status: opts.publish === true ? 'published' : 'draft',
    catalog, marketplaceTypes: gateMarketplaceTypes, skipWorkflowRules: opts.skipWorkflowRules, allow: opts.allowValidationFailure,
  });
  const through = bypassed(gate, opts.allowValidationFailure);
  if (through) report.warnings.push(through);
  const serverGate = gate.server;
  report.validation.server = serverGate;
  if (!serverGate.ran) report.warnings.push(`VALIDATION: GHL's validator gave no verdict (${serverGate.why}); the offline layers still ran`);
  if (gate.stopping.some((f) => f.layer === 'server')) {
    report.failurePhase = 'validation_server';
    // Mark the empty draft so nobody mistakes it for a build (W6a item 4), and name everything left behind.
    const refusedName = `[REFUSED] ${built.createBody?.name ?? ir.name ?? ''}`.trim();
    let renameVerified = false;
    try {
      const rn = await call('PUT', `/workflow/${loc}/rename-workflow/${WID}`, { name: refusedName });
      if (rn?.ok) { const back = await call('GET', `/workflow/${loc}/${WID}`); renameVerified = back?.json?.name === refusedName; }
    } catch { renameVerified = false; }
    report.leftovers = { workflowId: WID, name: renameVerified ? refusedName : (built.createBody?.name ?? null), renameVerified,
      tags: [...report.createdTags], templates: [...report.createdTemplates], ...(report.folder?.created?.length ? { folders: report.folder.created } : {}) };
    report.aborted = `VALIDATION_GATE (GHL, layer ${serverGate.layer ?? '?'}): the server refused the compiled steps. Only the EMPTY draft `
      + `${WID} exists${renameVerified ? `, renamed '${refusedName}'` : ' (the [REFUSED] rename did not read back)'} — no step was written. `
      + `Left behind: data.leftovers.\n  ${gate.summary}\n${onlyIfCertain(gate)}`;
    return report;
  }
  if (isBotFlow(ir)) report.botFlow = { saved: true };      // from here on HighLevel can have published it (bot-flow.mjs)
  const s = await callAt('workflow_auto_save', 'PUT', `/workflow/${loc}/${WID}/auto-save`, sent);
  if (!s) return report;
  if (!s.ok) { report.failurePhase = 'workflow_auto_save'; report.aborted = `auto-save failed: ${s.status}`; return report; }
  // Trigger POSTs right after auto-save intermittently 400 {"message":"Workflow
  // not found"} — the workflow doc hasn't settled server-side yet (observed live
  // 2026-07-13). Retry with backoff, and RECORD failures instead of dropping them.
  //
  // ⚠ That 400 has a SECOND cause and the message does not distinguish them (proven live
  // 2026-08-25). The workflow id appears TWICE in a trigger body — `workflowId` at the top
  // level and `workflow_id` inside actions[] — and a stale id in EITHER produces the identical
  // "Workflow not found", which no amount of backoff fixes. `swap()` above is what makes this
  // a non-issue here: it replaces the placeholder across the whole serialised document rather
  // than field by field. Keep it that way — a targeted per-field substitution reintroduces the
  // bug in the id nobody remembers. See corpus/workflows/20-api/trigger-create.md.
  report.triggers.authored = built.triggerBodies.length;
  const backoff = opts.triggerBackoffMs ?? [0, 700, 2000];
  // `_placeholderId` is ENGINE-ONLY: the id the auto-saved document already routes on. Strip it
  // before the wire — an undeclared key would be stored verbatim like any other.
  const triggerRefRepair = { rewritten: 0, rePut: false, mismatches: [] };
  const sentReminders = new Map(); // trigger id → the schedule that was sent
  for (const raw of built.triggerBodies.map(swap)) {
    const { _placeholderId: placeholderId, ...tb } = raw;
    let r;
    for (const delay of backoff) {
      if (delay) await new Promise((res) => setTimeout(res, delay));
      r = await callAt('trigger_create', 'POST', `/workflow/${loc}/trigger`, tb);
      if (!r) return report;
      if (r.ok) break;
    }
    if (r?.ok) {
      report.triggers.posted++;
      // Trigger ids are SERVER-assigned on POST (no predeterminedId is sent) — record them so the
      // report can name the inbound-webhook receiving URL, knowable only from here on.
      const id = r.json?.id ?? r.json?._id ?? null;
      // Did the server keep the id the document is already pointing at? For inbound_webhook we
      // sent predeterminedId, so it should. For every other type nothing was predetermined, so a
      // placeholder that appears in a condition has to be rewritten to the real id below.
      const honoured = placeholderId != null && id === placeholderId;
      if (placeholderId != null && !honoured) triggerRefRepair.mismatches.push({ placeholderId, id });
      // Keep the filter FIELDS this POST actually carried: the re-list below compares them against
      // what GHL stored, so a trigger that persisted UNSCOPED cannot read back as a clean build.
      if (id && tb.custom_date_reminder_config) sentReminders.set(id, { name: tb.name, config: tb.custom_date_reminder_config });
      report.triggers.ids.push({ type: tb.type, name: tb.name ?? null, id, predetermined: placeholderId ?? null, honoured,
        sentConditionFields: (tb.conditions ?? []).map((c) => c?.field).filter(Boolean) });
    } else report.triggers.failed.push({ type: tb.type, name: tb.name, status: r?.status,
      error: JSON.stringify(r?.json ?? '').slice(0, 160) });
  }
  // TRIGGER-REF REPAIR (F5-17). A trigger id is server-assigned on POST, which happens AFTER the
  // auto-save that carries the graph — so an if_else routing on trigger identity was authored
  // against a placeholder. Rewrite only the placeholders the document ACTUALLY references (a
  // routing condition), then re-PUT the auto-save once. A build with no trigger-identity
  // condition rewrites nothing and sends no extra request.
  const inTheSteps = JSON.stringify(sent);
  if (triggerRefRepair.mismatches.some((m) => m.id != null && inTheSteps.includes(m.placeholderId))) {
    // RE-READ FIRST. The trigger POSTs advance the stored document's version, so replaying the
    // original auto-save body is stale: the endpoint answers 422 "Looks like your previous changes
    // were not committed" (measured live 2026-08-29 on GROM AU). Swap the ids into the CURRENT
    // document and commit it with the plain workflow PUT, the same write the edit path uses.
    const fresh = await callAt('workflow_get_for_trigger_refs', 'GET', `/workflow/${loc}/${WID}?includeScheduledPauseInfo=true`);
    if (!fresh) return report;
    if (!fresh.ok) {
      report.warnings.push('🔴 TRIGGER REFS UNREPAIRED: could not re-read the workflow to repair '
        + 'placeholder trigger ids; those branches can never match. Re-run the build.');
    } else if (fresh.json == null) {
      // A 200 with an EMPTY BODY. JSON.stringify(undefined) is `undefined`, not a string, so the
      // substitution loop below would throw "Cannot read properties of undefined (reading
      // 'includes')" — an ENGINE_ABORT that names nothing the caller can act on. GHL does answer
      // 200 with no body on some rails, so treat it as the unreadable re-read it is.
      report.warnings.push('🔴 TRIGGER REFS UNREPAIRED: the workflow re-read answered 200 with an '
        + 'empty body, so placeholder trigger ids could not be repaired; those branches can never '
        + 'match. Re-run the build.');
    } else {
      let body = JSON.stringify(fresh.json);
      for (const { placeholderId, id } of triggerRefRepair.mismatches) {
        if (id == null || !body.includes(placeholderId)) continue;
        body = body.split(placeholderId).join(id);
        triggerRefRepair.rewritten++;
      }
      if (triggerRefRepair.rewritten) {
        const rePut = await callAt('workflow_put_trigger_refs', 'PUT', `/workflow/${loc}/${WID}`, JSON.parse(body));
        if (!rePut) return report;
        triggerRefRepair.rePut = rePut.ok === true;
        if (!rePut.ok) {
          report.warnings.push(`🔴 TRIGGER REFS UNREPAIRED: ${triggerRefRepair.rewritten} if_else condition(s) still point at `
            + `placeholder trigger ids; those branches can never match. The repair PUT failed (${rePut.status}) — re-run the build.`);
        }
      }
    }
  }
  report.triggerRefRepair = triggerRefRepair;

  // COUNT INTEGRITY for triggers, the way authored/compiled/steps already does it for steps: go and
  // LOOK at what the server holds. A POST that failed every retry was recorded in `failed`, but the
  // tool still returned ok — 7 of 7 failed trigger POSTs once read as a clean draft with
  // `verify.pass: N, issues: []` (F5-16). A build with no working trigger must say so.
  let persistedTriggers = [];
  if (built.triggerBodies.length) {
    const listed = await callAt('trigger_list_verify', 'GET', `/workflow/${loc}/trigger?${new URLSearchParams({ workflowId: WID })}`);
    if (!listed) return report;
    const rows = Array.isArray(listed.json) ? listed.json : (listed.json?.triggers ?? listed.json?.data ?? null);
    // Keep the ROWS, not just the count: the intent lint below reads what was actually stored.
    if (listed.ok && Array.isArray(rows)) persistedTriggers = rows;
    report.triggers.persisted = listed.ok && Array.isArray(rows) ? rows.length : null;
    if (report.triggers.persisted === null) report.warnings.push('triggers: the post-build trigger re-list failed; the persisted count is UNKNOWN');
  } else {
    report.triggers.persisted = 0;
  }
  // PAYLOAD INTEGRITY, not just existence. `persisted` counts rows; it never asked whether the row
  // says what was authored. Live 2026-09-12: a form_submission trigger authored to scope to one form
  // was stored with `conditions: []` and the build reported every trigger posted and read back — the
  // workflow was live and fired on EVERY form in the account. Only the dangerous direction is a
  // finding: a field that was SENT and is not stored. GHL seeds conditions of its own
  // (TriggerMain.addMandatoryFilters), so extra stored rows are expected and never a mismatch.
  report.triggers.payloadMismatches = [];
  for (const posted of report.triggers.ids) {
    if (!posted.id || !posted.sentConditionFields?.length) continue;
    const row = persistedTriggers.find((r) => (r?.id ?? r?._id) === posted.id);
    if (!row) continue;                       // the count check above already owns a missing row
    const stored = (row.conditions ?? []).map((c) => c?.field).filter(Boolean);
    const missing = posted.sentConditionFields.filter((f) => !stored.includes(f));
    if (!missing.length) continue;
    report.triggers.payloadMismatches.push({ id: posted.id, type: posted.type, name: posted.name, missing, stored });
    report.warnings.push(`🔴 TRIGGER FILTERS NOT STORED: '${posted.name ?? posted.type}' was posted with `
      + `[${missing.join(', ')}] and GHL stored [${stored.join(', ') || 'no conditions'}]. The trigger EXISTS and is `
      + `UNSCOPED — it fires on everything of its type. Re-apply the filters with edit_workflow modifyTrigger `
      + `before using this workflow.`);
  }

  for (const [id, { name, config }] of sentReminders) {
    const row = persistedTriggers.find((r) => (r?.id ?? r?._id) === id);
    const said = row ? reminderKept(name, config, row) : null; // a missing row is told by the count above
    if (said) report.warnings.push(said);
  }

  if (report.triggers.failed.length)
    report.warnings.push(`🔴 TRIGGERS FAILED: ${report.triggers.failed.length} of ${report.triggers.authored} trigger POST(s) failed after retries — the draft has NO working trigger for each one. Fix before calling this done.`);

  report.webhookUrls = webhookUrlsFor(loc, report.triggers.ids);

  // ── Webhook sample pin (opt-in: pinWebhookSample + sampleWebhookPayload) ──────────────────
  // Makes the {{inboundWebhookRequest.*}} vocabulary REAL for each inbound_webhook trigger: POST
  // the sample to the receiving URL (unauthenticated by design; the backend host accepts it too,
  // live-proven 2026-08-22), wait for GHL to record it, PUT set-as-reference, read the reference
  // back and mint the merge tags. Failures are RECORDED per trigger, never abort.
  {
    const wantPin = opts.pinWebhookSample ?? ir.pinWebhookSample;
    const sample = opts.sampleWebhookPayload ?? ir.sampleWebhookPayload;
    if (wantPin === true && sample && typeof sample === 'object' && report.webhookUrls.length) {
      const sleep = opts.sleep ?? ((ms) => new Promise((res) => setTimeout(res, ms)));
      const pollMs = opts.pinPollMs ?? 1500, maxPolls = opts.pinMaxPolls ?? 8;
      const canon = (o) => JSON.stringify(sortKeysDeep(o));
      const sig = canon(sample);
      for (const w of report.webhookUrls) {
        const pin = { triggerId: w.triggerId, url: w.url, posted: null, requestId: null, referenceId: null, tagCount: null, mergeTags: null, error: null };
        const p = await callAt('webhook_pin_post', 'POST', `/hooks/${loc}/webhook-trigger/${w.triggerId}`, sample);
        if (!p) return report;
        pin.posted = p.status;
        if (!p.ok) { pin.error = `sample POST → ${p.status}`; report.warnings.push(`webhook pin (${w.triggerId}): ${pin.error}`); report.webhookPins.push(pin); continue; }
        let req = null;
        for (let i = 0; i < maxPolls && !req; i++) {
          await sleep(pollMs);
          const l = await callAt('webhook_pin_list', 'GET', `/hooks/inbound-webhook-request/trigger/${w.triggerId}?${new URLSearchParams({ limit: '10', locationId: loc })}`);
          if (!l) return report;
          const rows = Array.isArray(l.json) ? l.json : [];
          req = rows.find((row) => { const { headers: _h, ...rest } = row?.payload ?? {}; return canon(rest) === sig; }) ?? null;
        }
        if (!req) { pin.error = 'sample not recorded within the poll window'; report.warnings.push(`webhook pin (${w.triggerId}): ${pin.error}`); report.webhookPins.push(pin); continue; }
        pin.requestId = req._id ?? null;
        const st = await callAt('webhook_pin_set', 'PUT', `/hooks/inbound-webhook-request/set-as-reference/${req._id}?${new URLSearchParams({ locationId: loc })}`, { locationId: loc });
        if (!st) return report;
        if (!st.ok) { pin.error = `set-as-reference → ${st.status}`; report.warnings.push(`webhook pin (${w.triggerId}): ${pin.error}`); report.webhookPins.push(pin); continue; }
        pin.referenceId = typeof st.json === 'string' ? st.json : (st.json?._id ?? null);
        const g = await callAt('webhook_pin_read', 'GET', `/hooks/inbound-webhook-request/reference/${w.triggerId}?${new URLSearchParams({ locationId: loc })}`);
        if (!g) return report;
        if (g.ok) { pin.mergeTags = webhookMergeTags(g.json?.payload ?? {}); pin.tagCount = Object.keys(pin.mergeTags).length; }
        else pin.error = `reference read → ${g.status}`;
        report.webhookPins.push(pin);
      }
    }
  }

  // sticky notes — one POST each (live: POST /workflows/sticky-note?locationId= → 201), after the
  // document exists; a failure is RECORDED, never silently dropped, and never aborts the build
  for (const np of notePlans) {
    const r = await callAt('sticky_note_create', np.method, np.path, swap(np.body));
    if (!r) return report;
    if (r.ok) report.stickyNotes.posted++;
    else report.stickyNotes.failed.push({ ref: np.ref, status: r.status, error: JSON.stringify(r.json ?? '').slice(0, 160) });
  }

  // Read before the workflow, so that the read below is the last one and stands for the state that is left behind.
  const actionSchema = await fetchActionSchema(call, loc, ir);

  // 5. round-trip verify
  const back = await callAt('workflow_verify_get', 'GET', `/workflow/${loc}/${WID}?includeScheduledPauseInfo=true`);
  if (!back) return report;
  const got = back.json?.workflowData?.templates || [];
  const sentById = new Map(sent.workflowData.templates.map((x) => [x.id, x]));
  report.steps = got.length;
  // Recorded so a DRAFT-only tool (buildWorkflowData in mcp-internal/core/tools.mjs) can
  // state what it actually verified rather than assert a publication state it never
  // checked. Two separately-built workflows have been observed reading back
  // status:"published" here with no publish call and no --publish flag — the underlying
  // cause is a separate, unresolved platform-adjacent defect (out of scope for this fix);
  // this field only stops the tool from asserting "nothing was published" unconditionally.
  report.statusReadBack = back.json?.status ?? null;
  // The server dropping whole steps is a distinct failure from it dropping attributes —
  // and the old per-step loop `continue`d right past it, so a short GET still reported
  // every surviving step as a pass.
  if (got.length !== sent.workflowData.templates.length)
    report.verify.issues.push({ stepCountMismatch: { sent: sent.workflowData.templates.length, got: got.length },
      note: 'GHL did not persist every step that was sent — the workflow is INCOMPLETE.' });
  // Fail on a parentKey referencing a step that isn't in the graph, the way we fail on a
  // step-count mismatch. GHL's runtime walks `next` so a dangling parentKey does not break
  // execution (finding 2026-07-17f) — but it makes the builder graph unreadable and the
  // validator may not stay forgiving, so surface it rather than let it round-trip silently.
  const dangling = danglingParentKeys(got);
  if (dangling.length)
    report.verify.issues.push({ danglingParentKeys: dangling,
      note: 'step(s) point parentKey at a missing step — builder hygiene, not a runtime break (runtime walks `next`). Repair with the repairParentKeys edit op.' });
  for (const gt of got) {
    const st = sentById.get(gt.id);
    const issue = {};
    if (st) {
      const dropped = Object.keys(st.attributes || {}).filter((k) => !(k in (gt.attributes || {})) && k !== 'template_id');
      if (dropped.length) issue.dropped = dropped;
    }
    // Assert the required set against what GHL actually STORED. Every check above this
    // one is about persistence — did the step survive, did an attribute key vanish — and
    // all of them are blind to a step whose attributes round-tripped perfectly but which
    // is missing a field the BUILDER requires. That is why verify returned
    // {pass:14, issues:[]} on a workflow the builder showed "Resolve 7 Errors" for.
    // Reading it off the GET rather than the sent body also catches the server dropping a
    // required field we did send.
    const missingRequired = missingRequiredFields(gt);
    if (missingRequired.length) {
      issue.missingRequired = missingRequired;
      issue.note = 'the builder renders this step with a red error badge and the workflow CANNOT be '
        + 'published — this does NOT show up as a dropped attribute because the key was never sent.';
    }
    // GHL's own guards, against what GHL stored. Covers the ~60 types the attested table does not.
    const enforcementIssues = firedEnforcement(gt, catalog);
    if (enforcementIssues.length) {
      issue.failsGhlGuard = enforcementIssues;
      issue.note = 'GHL\'s OWN validator rule fires on the STORED step: the builder renders it with a red '
        + 'error badge and the workflow cannot be published. The attributes round-tripped, so no other '
        + 'check here sees it.';
    }
    if (Object.keys(issue).length) report.verify.issues.push({ type: gt.type, id: gt.id, name: gt.name, ...issue });
    else if (st) report.verify.pass++;
  }

  // 5a-INTENT. The loop above compares what was SENT with what came BACK, which is blind by
  //     construction to the whole accepted-but-inert class: GHL stores a stage NAME, an empty
  //     row list or an off-menu operator verbatim and echoes it back, so the comparison passes
  //     while the step moves nothing. These lints ask a different question — does the STORED
  //     body express the authored intent?
  //
  //     On a FRESH build every step and trigger is this run's own work, so an intent ERROR is a
  //     build failure, not an advisory. Saying "ok" here is exactly how eight client workflows
  //     shipped with a live status row and a dead stage move.
  await lists.readFor((rows) => lintOpportunityWrites(got, { pipelines: rows.pipelines }));
  countLists();
  const intentFindings = [
    ...lintOpportunityWrites(got, { pipelines: lists.rows().pipelines }),
    ...lintTriggerRows(persistedTriggers, catalog),
  ];
  const intentErrors = intentFindings.filter((f) => f.severity === 'error');
  if (intentErrors.length) {
    report.verify.issues.push({
      intent: intentErrors,
      note: 'the stored document does not express the authored intent — see each finding',
    });
  }
  for (const f of intentFindings.filter((x) => x.severity === 'warning')) {
    report.warnings.push(`INTENT: ${f.name ?? f.type}: ${f.msg}`);
  }

  // 5b. Cross-check the persisted graph against GHL'S OWN action schema — the same rulebook
  //     the builder computes its "Resolve N Errors" banner from. No endpoint returns that
  //     banner (validate-assets checks referenced assets, not field completeness), so this
  //     is the only way to know before a human opens the canvas.
  //
  //     Best-effort by design: the fetch returns null on any failure and the build carries
  //     on. It is an ADDITION to the checks above, not a replacement — the marketplace
  //     catalog describes 307 of the engine's 383 step types and omits the core native ones
  //     (add_contact_tag, send_email, sms, if_else, wait, custom_webhook, …), so an absent
  //     type means "not described here", never "clean". (The catalog now INGESTS this same
  //     rulebook — see gen-catalog.mjs — so the 307 it describes all have entries; the
  //     boundary is unchanged, because ingesting it cannot make it cover what it omits.)
  if (actionSchema) {
    const triggerTypes = (ir.triggers ?? []).map((t) => t.type).filter(Boolean);
    // An empty trigger list SKIPS this layer's requiredTriggers half ({} rather than {triggerTypes:[]}).
    // That hides nothing: GHL's builder runs validateRequiredTriggersForActions with no trigger-less
    // exemption, and graph-rules.mjs replays it faithfully on every write — a trigger-less workflow
    // holding one of those actions is WARNED on a draft and REFUSED at publish (graph-rules.test.mjs,
    // "publishing an AI step with no trigger is refused"). Running it here too would only report the
    // same finding twice. With triggers present both layers run, and the duplicate is harmless.
    const schemaErrors = checkWorkflow(got, actionSchema, triggerTypes.length ? { triggerTypes } : {});
    report.schemaChecked = { source: 'live', types: actionSchema.size, steps: got.length };
    for (const e of schemaErrors) {
      report.verify.issues.push({ type: e.type, id: e.stepId, name: e.step, schemaErrors: e.messages,
        note: "from GHL's own action schema — this is what the builder's \"Resolve N Errors\" panel would show." });
    }
  } else {
    report.schemaChecked = { source: 'unavailable', note: 'live action schema could not be fetched; required-field checks fell back to the attested map' };
  }

  // 5b. bl-1028 (2026-11-10, SAFETY): build_workflow never publishes, and it says so by reading the workflow back. If the status is not
  //     draft it is unpublished through change-status and read again. A workflow that is still not a draft is a build failure, named, never
  //     a success. The round-trip read above came after every write, so its "draft" is such a read (bl-1572).
  //     The flow of a chat bot is the one exception (bot-flow.mjs): HighLevel publishes it with the auto-save and has no draft for it. So
  //     nothing is sent, and the triggers are read instead: they decide if somebody can enter it.
  if (opts.publish !== true) {
    const readStatus = async (phase) => {
      const r = await callAt(phase, 'GET', `/workflow/${loc}/${WID}?includeScheduledPauseInfo=true`);
      return r ? { ok: r.ok === true, status: r.json?.status ?? null, http: r.status ?? null } : null;
    };
    if (isBotFlow(ir)) {
      // The bot that the triggers name, first: the triggers are the last read, because they decide (opts.sayBots: core/bots-of-flow.mjs).
      const about = await opts.sayBots?.(WID, persistedTriggers.length ? persistedTriggers : built.triggerBodies);
      const listed = await callAt('draft_check_triggers', 'GET', `/workflow/${loc}/trigger?${new URLSearchParams({ workflowId: WID })}`);
      if (!listed) return report;
      report.botFlow = builtBotFlow({ account: loc, id: WID, status: report.statusReadBack, triggers: listed.ok ? triggerRows(listed.json) : null, about });
      if (report.botFlow.wrong) { report.failurePhase = 'draft_check'; report.aborted = report.botFlow.wrong; return report; }
    } else {
      const readAlready = back.ok === true && report.statusReadBack === 'draft';
      let now = readAlready ? { ok: true, status: 'draft', http: back.status ?? null } : await readStatus('draft_check_get');
      if (now && now.ok && now.status !== 'draft') {
        report.draftCorrection = { observed: now.status, action: 'change-status to draft' };
        await callAt('draft_correction', 'PUT', `/workflow/${loc}/change-status`, { status: 'draft', updatedBy: uid, workflowIds: [WID] });
        now = await readStatus('draft_recheck_get');
      }
      if (!now) return report; // a transport failure is already named in report.aborted
      if (!now.ok || now.status !== 'draft') {
        report.failurePhase = 'draft_check';
        report.aborted = `Built workflow ${WID} reads ${now.ok ? `"${now.status}"` : `HTTP ${now.http}`} after build_workflow, not draft, and the unpublish did not hold. This tool did not publish it; unpublish it by hand before anything else.`;
        return report;
      }
      report.draftChecked = { wid: WID, status: 'draft', separateGet: !readAlready, read: readAlready ? 'the round-trip read, after the last write' : 'a read of its own' };
    }
  }

  // 6. optional publish (opt-in). Mirrors the builder's real publish PUT — this is
  //    NOT a bare status flip. The UI sends the WHOLE workflow object as-is (it keeps
  //    filePath/fileUrl/version/autoSaveSessionId — do NOT strip them) and bumps `version`.
  //
  //    No per-trigger write is sent before this PUT. `active` is a SERVER-MANAGED PROJECTION
  //    of the workflow's publish state, not a field any PUT body controls directly — this
  //    PUT's own draft→published transition activates every trigger sub-second, purely by
  //    being a publish transition. oldTriggers/newTriggers on THIS body is an unchanged
  //    roster ECHO — what the builder always sends on publish — never the activation
  //    mechanism. The trigger's own `status` field ("draft"|"published") is what actually
  //    controls `active` (`active === (status !== "draft")`); a per-trigger PUT carrying
  //    `status:"published"` DOES activate a trigger on an already-published workflow,
  //    verified by read-back, while one carrying `active` directly is silently accepted and
  //    ignored. A bogus `status` string is likewise silently accepted and ignored (200,
  //    unchanged), so this write is held to the same rule as everything else here: never
  //    trust the 200.
  //
  //    This is a REPAIR, not the primary mechanism: the publish PUT's own cascade already
  //    activates the common case with no trigger write at all, so the loop below only sends
  //    anything when a trigger STILL reads inactive after that cascade — see below.
  if (opts.publish) {
    // NB: the bare GET /workflow/{loc}/{wid} 404s ("Not Found") — the workflow GET
    // REQUIRES the ?includeScheduledPauseInfo=true query param.
    const freshResponse = await callAt('publish_workflow_get', 'GET', `/workflow/${loc}/${WID}?includeScheduledPauseInfo=true`);
    if (!freshResponse) return report;
    const fresh = freshResponse.json;
    const triggerResponse = await callAt('publish_trigger_get', 'GET', `/workflow/${loc}/trigger?workflowId=${WID}`);
    if (!triggerResponse) return report;
    const tr = triggerResponse.json;
    const triggers = (Array.isArray(tr) ? tr : (tr?.triggers || tr?.data || []));
    // Send the CURRENT version (optimistic-concurrency check) — NOT version+1, which
    // 422s "version is outdated". The server bumps it internally on publish.
    // publish echoes the stored document back as a PUT, so it inherits every stored
    // `next: null` AND every stored add_to_workflow step still missing
    // `input_trigger_params` — including ones written before this fix. Normalise before the
    // wire or the publish 400s on a step nobody touched. Mirrors the publish_workflow fix in
    // mcp-internal/core/tools.mjs, and the same composition editCommitBody (edit.mjs) already
    // uses — see terminals.mjs.
    const body = { ...fresh, status: 'published', version: fresh.version,
      triggersChanged: false, oldTriggers: triggers, newTriggers: triggers,
      modifiedSteps: [], deletedSteps: [], createdSteps: [],
      ...(Array.isArray(fresh?.workflowData?.templates)
        ? { workflowData: { ...fresh.workflowData, templates: fillInputTriggerParams(stripNullNext(fresh.workflowData.templates)) } }
        : {}) };
    const pub = await callAt('publish_put', 'PUT', `/workflow/${loc}/${WID}`, body);
    if (!pub) return report;
    const checkResponse = await callAt('publish_verify_get', 'GET', `/workflow/${loc}/${WID}?includeScheduledPauseInfo=true`);
    if (!checkResponse) return report;
    const check = checkResponse.json;
    const checkedTriggerResponse = await callAt('publish_verify_triggers_get', 'GET', `/workflow/${loc}/trigger?workflowId=${WID}`);
    if (!checkedTriggerResponse) return report;
    const checkedTr = checkedTriggerResponse.json;
    let checkedTriggers = (Array.isArray(checkedTr) ? checkedTr : (checkedTr?.triggers || checkedTr?.data || []));
    let inactiveTriggers = checkedTriggers.filter((t) => t.active !== true).map((t) => t.name ?? t.id ?? t._id);

    // REPAIR — measured 2026-08-28 (see the UPDATE above): send one per-trigger PUT carrying
    // `status:'published'` for each trigger that is STILL inactive after the publish PUT's
    // own cascade. This is the ONLY write this step sends besides the document PUT itself,
    // and only when the cascade did not already cover everything.
    if (pub.ok && check?.status === 'published' && inactiveTriggers.length) {
      const toRepair = checkedTriggers.filter((t) => t.active !== true);
      for (const t of toRepair) {
        const tid = t.id ?? t._id;
        const repaired = await callAt('publish_trigger_repair_put', 'PUT', `/workflow/${loc}/trigger/${tid}`, { ...t, status: 'published' });
        if (!repaired) return report;
      }
      // NEVER TRUST THE 200 — a bogus/ignored `status` is silently accepted (measured
      // 2026-08-28). Re-list and let the read-back, not the PUT's status code, decide.
      const reCheckedResponse = await callAt('publish_trigger_repair_verify_get', 'GET', `/workflow/${loc}/trigger?workflowId=${WID}`);
      if (!reCheckedResponse) return report;
      const reCheckedTr = reCheckedResponse.json;
      checkedTriggers = (Array.isArray(reCheckedTr) ? reCheckedTr : (reCheckedTr?.triggers || reCheckedTr?.data || []));
      inactiveTriggers = checkedTriggers.filter((t) => t.active !== true).map((t) => t.name ?? t.id ?? t._id);
    }

    report.published = pub.ok && (check?.status === 'published') && inactiveTriggers.length === 0;
    if (!report.published) report.verify.issues.push({ publish: pub.status, status: check?.status, inactiveTriggers, body: JSON.stringify(pub.json).slice(0, 160) });
  }

  return report;
}

// Canonical JSON for payload matching: GHL returns the stored request with its own key order,
// so a naive JSON.stringify comparison against the sample is order-sensitive.
function sortKeysDeep(o) {
  if (Array.isArray(o)) return o.map(sortKeysDeep);
  if (o && typeof o === 'object') return Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeysDeep(o[k])]));
  return o;
}
