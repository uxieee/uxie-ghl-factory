// IR (intermediate representation) parser + invariant validator.
// See docs/superpowers/specs/2026-07-10-create-ghl-workflow-v2-design.md §4.
export class IRError extends Error {
  constructor(code, message) { super(message); this.name = 'IRError'; this.code = code; }
}

// Node-level scope arrays that hold a nested linear sequence (a child graph).
// Every multipath container reaches its children through one of these.
export const SCOPE_KEYS = ['onEvent', 'onTimeout', 'onFound', 'onNotFound', 'onBooked', 'onNotBooked', 'default', 'body'];

// ─── Container kinds: `kind:` is an accepted alias for `type:` ────────────────────────
// The find/merge containers are discriminated in the compiler by node.type. An author
// mirroring the `kind:'wait'` / `kind:'if_else'` spelling naturally writes
// `kind:'find_opportunity'` — which used to leave n.type undefined, so the container
// handler never matched, the node fell through to the LINEAR path, and its whole
// onFound/onNotFound subtree was silently discarded. The build then reported a clean
// round-trip for a fraction of the authored IR (found live 2026-07-16: a 51-step IR
// reported "steps: 8 | round-trip: 8 clean"). Normalize the alias here, once, so both
// spellings reach the compiler as { kind:'action', type:'<container>' }.
const CONTAINER_KINDS = new Set(['find_opportunity', 'find_contact', 'lc_merge_contact', 'co_find_company_record']);

// Every node-level key the compiler actually reads. A key outside this set is author
// intent the engine would silently discard — see checkNodeKeys.
const KNOWN_NODE_KEYS = new Set([
  'ref', 'kind', 'type', 'name', 'attributes', 'assocGuaranteed', 'disabled', 'advanceCanvasMeta',
  'notes',                                  // action notes → step.comments[] (CommentSection.vue shape)
  'marketplace',                            // third-party app step (see marketplace.mjs)
  'config', 'window', 'waitType',          // wait
  'branches', 'paths', 'mode', 'condition', // if_else / split
  'find', 'match_by',                       // find_opportunity / find_contact / lc_merge_contact / co_find_company_record
  'reply', 'timeout',                       // multipath wait
  'instructions', 'information',            // ai_decision
  'inputText',                              // ai_intent
  'target',                                 // goto
  'loopOver', 'items', 'startNumber', 'endNumber', // loop (w6c-2): list or range; the body rides on the `body` scope
  'rememberPath',                          // split (w6c-4): extras.rememberPath, which the builder writes on even and weighted splits
  'metric', 'endCondition', 'afterEnd', 'resetTestRun', // ab_test (w6c-5): extras.metric / endCondition / afterEnd / resetTestRun
  'integrationAccountId',                   // INTEGRATION_AI marketplace step: the connected account (compiler checks the publisher)
  'stepIndex',                              // a stored step's per-type index, kept on recompile (W6 item 2)
  ...SCOPE_KEYS,
]);

// Scope keys only mean something on a node the compiler routes to a container handler.
// `onFound` on a plain action is the item-1 failure in miniature: authored, never read.
const SCOPE_OWNERS = {
  onEvent: ['wait'], onTimeout: ['wait', 'live_chat_interactive_messenger', 'conversation_ai'],
  onFound: ['find_opportunity', 'find_contact', 'lc_merge_contact', 'co_find_company_record'],
  onNotFound: ['find_opportunity', 'find_contact', 'lc_merge_contact', 'co_find_company_record'],
  // Both Conversation-AI booking containers use these scopes: book_appointment books into a GHL
  // calendar, services_booking into a commerce service. Same two pre-defined branches.
  onBooked: ['conversationai_book_appointment', 'conversationai_services_booking'],
  onNotBooked: ['conversationai_book_appointment', 'conversationai_services_booking'],
  default: ['ai_decision', 'conversationai_ai_splitter', 'split', 'conversation_ai'],
  // Branch/path/target keys are scopes too: a `branches` array on an sms node was authored,
  // never read, and the node compiled as a plain linear step with attributes:{} (F5-14).
  branches: ['if_else', 'ai_decision', 'ai_intent', 'conversationai_ai_splitter', 'router', 'live_chat_interactive_messenger', 'conversation_ai'],
  paths: ['split', 'workflow_split', 'ab_test'],
  target: ['goto'],
  // w6c-2 (bl-785): a loop's body is the child sequence the compiler tags with parentContainerId = the loop.
  body: ['loop'],
};

// The four kind-discriminated containers are ALSO reachable by their wire type. An author who
// writes {type:'if_else', branches:[…]} with no kind (or kind:'action') used to fall through every
// kind-gated branch to the linear emit: branches dropped, attributes {}, and the round trip clean
// because the server echoed exactly what was sent (F5-14). Infer the kind where the type is
// unambiguous; `goto` only when a target is authored, so a raw goto template carrying
// attributes.targetNodeId stays a raw step (REF_DANGLING owns that case).
// workflow_ai_decision_maker is the WIRE type of the ai_decision kind; without it here an author
// who wrote the type GHL stores (and describe_step_type shows) reached the linear emit: with
// branches it tripped NODE_KEY, without them it compiled a single step that cannot branch.
// workflow_ai_intent_detection likewise: the builder ONLY stores it as a branching container (Positive / Negative / None,
// live builder capture 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/live-3CB-intent-builder-specimen.json).
// Compiled as a plain marketplace step it was a straight line the builder never produces.
const KIND_BY_TYPE = { if_else: 'if_else', workflow_split: 'split', ai_decision: 'ai_decision', workflow_ai_decision_maker: 'ai_decision',
  ai_intent: 'ai_intent', workflow_ai_intent_detection: 'ai_intent', goto: 'goto', router: 'router', loop: 'loop',
  workflow_ab_test: 'ab_test', ab_test: 'ab_test' };
// Container types the engine cannot author, refused by name instead of compiled wrong (wave23, completeness sweep
// 2026-09-29 §4 #22-23). A router compiled into ONE step with a scalar `next` — no lanes, no condition-node — that saved and
// passed validation and could not branch. A loop has no body scope here, so it compiled as a straight line and was then
// refused by checkLoopHasBody with no word about why. Both are builder-picker features gated to allowlisted locations,
// so neither can be proven on the designated test sub-account. `kind:'raw'` (a builder-made step carried verbatim) is
// untouched: edits keep existing routers and loops as stored.
// w6c-1 (bl-784): the Router is AUTHORED now (kind 'router', compiled to GHL's condition-node root plus branch-yes lanes;
// router-authoring.mjs holds GHL's offline refusals).
// w6c-2 (bl-785): the Loop is AUTHORED now (kind 'loop', body = the steps tagged parentContainerId; loop-authoring.mjs holds
// GHL's refusals). Nothing is refused by type any more; NOT_AUTHORED stays as the hook for a future container the engine
// cannot author.
const NOT_AUTHORED = {};
// ai_intent's branches are FIXED by GHL: exactly these names, each at most once, any may be omitted (an empty lane, as the builder leaves it).
export const CONVERSATION_AI_MAX_WAYS = 10;
export const AI_INTENT_BRANCHES = ['positive', 'negative', 'none'];

// w6c-4 (plan Task 4, bl-786): the Split modes. The stored condition names are the w6c-0 fixture names (split-even, split-weighted,
// split-random). `default` is a split with no mode, which keeps today's shape (random-split, even shares) so authored splits do not change.
export const MAX_SPLIT_PATHS = 10;
export const STORED_SPLIT_CONDITION = { even: 'even-split', weighted: 'weighted-split', random: 'random-split', default: 'random-split' };
export const SPLIT_MODE_OF_STORED = { 'even-split': 'even', 'weighted-split': 'weighted', 'random-split': 'random', 'conditional-split': 'conditional' };
// w6c-5 (bl-788): wire types the builder STORES but the mined step catalogue does not list. workflow_ab_test is proven, not guessed:
// the w6c-0 read-back of a UI-built A/B test (fixtures/ab-test-event.json, separate request). The catalogue is not regenerated here.
export const TYPES_OUTSIDE_CATALOG = new Set(['workflow_ab_test']);
export function splitModeOf(n) {
  if (n.mode !== undefined && n.mode !== null) return n.mode;
  if (n.condition !== undefined) return SPLIT_MODE_OF_STORED[n.condition] ?? n.condition;
  return 'default';
}

// The node-kind vocabulary, in full. `kind` selects the HANDLER, so an unrecognised value used to
// select one by omission: no branch matched, nothing validated, and the compiler emitted a step
// with nodeType undefined, attributes {} and next null — clean write, errorCount 0, dead step.
//
// The value that did it in the wild, twice, on two accounts weeks apart, was `kind:'step'` — and
// that is not a typo, it is OUR OWN CATALOGUE. All 385 step types in catalog.data.json carry
// "kind":"step" as a taxonomy field (step vs trigger), so an author who calls describe_step_type
// and copies what it shows lands on the one value that disabled every guard downstream. Two keys
// named `kind`, two disjoint vocabularies, and the catalogue is the one agents read first.
export const NODE_KINDS = new Set(['action', 'wait', 'if_else', 'split', 'ai_decision', 'ai_intent', 'goto', 'router', 'loop', 'ab_test', 'raw', 'stored']);
// if_else branch keys the compiler reads; `op` is the conditions' AND/OR (the builder's segment operator).
const IF_ELSE_BRANCH_KEYS = new Set(['ref', 'name', 'conditions', 'then', 'else', 'op', 'assocGuaranteed']);

// GHL's `requiresStepIndex`, from utils/step_index.ts:6-30 via
// corpus/workflows/70-research/ACTION-DRAWERS.md:66-70. A step that requires a stepIndex gets a
// PER-TYPE, 1-BASED one, and the workflow's meta.stepIndexCounter records the running tally per
// type — both halves matter, because the BUILDER reads that counter to number the next step a
// human drops on the canvas.
export const REQUIRES_STEP_INDEX = new Set([
  'google_sheets', 'datetime_formatter', 'number_formatter', 'custom_webhook', 'chatgpt',
  'workflow_ai_generate_image', 'ivr_gather', 'ivr_collect_voicemail', 'ivr_connect_call',
  'array_functions', 'text_formatter', 'math_operation', 'custom_code', 'ai_agent',
  'task-notification',
]);

// GHL's rule has a third clause this engine cannot evaluate: "any internal action with
// workflowsActionType && showStepIndex". The catalogue carries `situational:['workflowsActionType']`
// but not `showStepIndex`, so the clause is only half-observable.
//
// These five are what the old `premium` gate stamped that the explicit list does not name. Three
// (appointment_booking, conversationai_objective, find_or_create_contact) do carry
// workflowsActionType, so they are plausible members of that third clause; the other two carry
// neither marker. All five are RETAINED rather than dropped, deliberately: correcting a stepIndex's
// VALUE is a fix with a right answer, while removing one it has always written is a different
// change with different evidence behind it, and nothing here establishes that they do not need it.
// Drop them only against a live read of a builder-authored step of each type.
export const STEP_INDEX_RETAINED = new Set([
  'appointment_booking', 'conversationai_objective', 'find_or_create_contact',
  'copy_contact_to_subaccount', 'slack_message',
]);

/** Does this compiled template carry a top-level `stepIndex`? Marketplace actions always do. */
export function requiresStepIndex(t) {
  return t?.isMarketplaceAction === true
    || REQUIRES_STEP_INDEX.has(t?.type)
    || STEP_INDEX_RETAINED.has(t?.type);
}

// Opportunity steps have a LEAN authoring name (update_opportunity) and a WIRE name
// (internal_update_opportunity). The dedicated builder and the resolver key on the LEAN name, so
// the wire name fell through to the generic path — where `stage`/`pipeline` were whitelisted
// "because the resolver keeps the name" even though the resolver never runs there. A stage NAME
// therefore reached the wire as a dead top-level key: the step saves, round-trips clean, renders
// half-empty and moves nothing (F5-09 / T1-1, eight client workflows on 2026-08-28). One spelling
// from here on. `kind:'raw'` opts out — a raw template is the author's responsibility end to end.
// `internal_create_opportunity` maps to the STRICT lean name, not to `create_opportunity`.
// Those are two different GHL actions: `create_opportunity` is the builder's Create/Update
// (upsert) action, and `internal_create_opportunity` is a picker-invisible helper that only ever
// creates and answers 400 on a contact that already has a card. Collapsing the wire name onto the
// lean one made the upsert unreachable and every "create an opportunity" intent a create-only
// step (2026-09-06: 31 steps on one client build retyped by hand).
const WIRE_TYPE_ALIASES = { internal_update_opportunity: 'update_opportunity', internal_create_opportunity: 'create_opportunity_strict' };

// Reject any node-level key the compiler will not read. Attribute keys already had this
// (ATTR_KEY); node keys did not, which is how `kind:'find_opportunity'`, a typo'd
// `attribute:`, and a stray `onFound:` all compiled "clean" while doing nothing.
// Every TOP-LEVEL key some stage of the pipeline reads. The node level has had a registry since
// v0.3.0; this one did not exist, so the top level accreted keys and anything outside the set was
// accepted, ignored, and never mentioned in the report. `parentId` is the case that named it: a
// build asking for a folder returned ok:true and left the workflow at the account root, with
// nothing in the output hinting it had not gone where it was asked. A typo'd `setings` had always
// died the same way.
const KNOWN_TOP_KEYS = new Set([
  'name', 'triggers', 'graph', 'settings', 'stickyNotes', 'senderDefault',
  'sampleWebhookPayload', 'pinWebhookSample', 'object', 'customObjectType', 'workflowType',
  // W6 item 11: build-time folder placement (orchestrate.mjs + folders.mjs)
  'folderPath', 'createFolderIfMissing',
  // W6 item 2: a spec lifted from a stored workflow (lift.mjs) — pins, residual, frozen nodes (stored.mjs)
  'stored',
]);

function checkTopKeys(ir) {
  const bad = Object.keys(ir).filter((k) => !KNOWN_TOP_KEYS.has(k));
  if (!bad.length) return;
  // Folders are a separate resource: the create POST hardcodes parentId:null and there is no
  // evidence it accepts one, so filing is a second call. Say so instead of a bare key list.
  const folderHint = bad.includes('parentId')
    ? ' `parentId` is not a build input — name the folder instead: folderPath: ["Outer", "Inner"] (and'
      + ' createFolderIfMissing: true to create missing levels); or file an existing workflow with move_workflows.'
    : '';
  throw new IRError('TOP_KEY',
    `unknown top-level IR key(s) [${bad.join(', ')}] — the pipeline never reads these, so they `
    + `would be silently discarded and the build would report success anyway.${folderHint} `
    + `Known top-level keys: ${[...KNOWN_TOP_KEYS].join(', ')}.`);
}

function checkNodeKeys(n) {
  const bad = Object.keys(n).filter((k) => !KNOWN_NODE_KEYS.has(k));
  if (bad.length)
    throw new IRError('NODE_KEY',
      `unknown node key(s) [${bad.join(', ')}] on '${n.ref}' — the compiler never reads these, so they ` +
      `would be silently discarded. Known node keys: ${[...KNOWN_NODE_KEYS].join(', ')}.`);
  for (const [scope, owners] of Object.entries(SCOPE_OWNERS)) {
    if (n[scope] === undefined) continue;
    const owns = owners.includes(n.type) || owners.includes(n.kind);
    if (!owns)
      throw new IRError('NODE_KEY',
        `node '${n.ref}' has scope '${scope}' but its type/kind ('${n.type ?? n.kind}') has no container ` +
        `handler that reads it — the entire '${scope}' subtree would be silently discarded. ` +
        `'${scope}' belongs on: ${owners.join(', ')}.`);
  }
}

// ─── Opportunity pipeline-stage condition: the ONE canonical spelling ────────────────
// GHL stores a stage condition as conditionType:'opportunities' (PLURAL) +
// conditionSubType:'pipelineStageId' (camelCase). Any other spelling is a SILENT
// failure: it compiles, publishes and round-trips clean, but GHL cannot map the
// type/subType back to a known field — so the branch never evaluates at runtime and
// the builder renders a blank "Select" instead of the stage picker. Confirmed live
// 2026-07-16 (workflow "08 Deposit Paid Handler", 37d8de74) where all three
// "Booked yet?" checkpoints came out dead this way.
//
// Both the compiler (shape emission) and the resolver (stage NAME→id lookup) key off
// this type, so the alias tables live here — shared, single source of truth.
export const OPP_STAGE_TYPE = 'opportunities';
export const OPP_STAGE_SUBTYPE = 'pipelineStageId';
const OPP_STAGE_TYPE_ALIASES = new Set(['opportunity', 'opportunities', 'opportunity_stage',
  'opportunities_stage', 'opportunityStage']);
const OPP_STAGE_SUBTYPE_ALIASES = new Set(['pipelinestageid', 'pipeline_stage_id', 'pipeline_stage',
  'pipelinestage', 'stage']);

const isOppStageSubType = (v) => typeof v === 'string' && OPP_STAGE_SUBTYPE_ALIASES.has(v.toLowerCase());

// Does this authored condition intend an opportunity pipeline-stage test?
// True when the type is an opportunity alias AND the stage is identified by any of the
// accepted routes: the `stage` intent key, a stage-ish conditionSubType, or lean-IR `field`.
export function isOppStageCondition(c) {
  if (!c || !OPP_STAGE_TYPE_ALIASES.has(c.conditionType)) return false;
  return c.stage !== undefined || isOppStageSubType(c.conditionSubType) || isOppStageSubType(c.field);
}

// Rewrite an opp-stage condition's type/subType to the canonical pair, dropping the
// lean-IR `field` alias (it is intent-only and must not reach the stored object).
// Returns a new object; non-stage conditions pass through untouched.
export function canonicalizeOppStageCondition(c) {
  if (!isOppStageCondition(c)) return c;
  const { field, ...rest } = c;
  return { ...rest, conditionType: OPP_STAGE_TYPE, conditionSubType: OPP_STAGE_SUBTYPE };
}

// Fail-closed backstop for any path that reaches condition emission without
// canonicalizing. These two spellings are the known-dead ones; they must never be
// stored, so surface them at compile like the ATTR_KEY lint rather than shipping a
// branch that quietly never fires.
export function lintConditionShape(c) {
  if (c.conditionType === 'opportunity') {
    throw new IRError('COND_SHAPE',
      `if_else condition has conditionType:"opportunity" (singular) — GHL requires "${OPP_STAGE_TYPE}". `
      + 'This shape publishes clean but the branch never evaluates and the builder shows a blank "Select". '
      + `Author it as { conditionType:"${OPP_STAGE_TYPE}", stage:"<name or id>" }.`);
  }
  if (isOppStageSubType(c.conditionSubType) && c.conditionSubType !== OPP_STAGE_SUBTYPE) {
    throw new IRError('COND_SHAPE',
      `if_else condition has conditionSubType:"${c.conditionSubType}" — GHL requires "${OPP_STAGE_SUBTYPE}" `
      + `(camelCase) on conditionType:"${OPP_STAGE_TYPE}". This shape publishes clean but the branch never `
      + `evaluates. Author it as { conditionType:"${OPP_STAGE_TYPE}", stage:"<name or id>" }.`);
  }
  if (typeof c.conditionType !== 'string' || c.conditionType === '') {
    const leaked = ['field', 'operator', 'value'].filter((k) => k in c);
    if (leaked.length)
      throw new IRError('COND_SHAPE',
        `if_else condition carries trigger-filter keys [${leaked.join(', ')}] and no conditionType. `
        + `That is the TRIGGER filter vocabulary — on an if_else it compiles to a dead branch `
        + `(every contact falls to else). Author a tag gate as `
        + `{ conditionType: 'contact_detail', tag: '<tag>' }, a stage gate as `
        + `{ conditionType: '${OPP_STAGE_TYPE}', stage: '<name or id>' }.`);
    throw new IRError('COND_SHAPE',
      `if_else condition has no conditionType — a condition must identify what it tests. `
      + `Author it as { conditionType: 'contact_detail', tag: '<tag>' } or another documented intent shape.`);
  }
  return c;
}

// Walk every node (graph + every nested scope) and every trigger, collecting refs.
export function collectRefs(ir) {
  const refs = [];
  // Triggers are ref-OPTIONAL, so this must guard exactly like the node walk below.
  // Unguarded, a ref-less trigger pushed `undefined` into refs -> into parseIR's `seen`
  // set -> `seen.has(undefined)` became TRUE, which silently DISABLED the GOTO_UNRESOLVED
  // guard for the whole workflow (a goto authored with the wrong key has target ===
  // undefined and sailed through). Since virtually every real workflow has a trigger, the
  // guard was dead in production: the mandatory find->not-found->create->goto-found
  // pattern compiled with a dangling targetNodeId and the builder reported "Target node
  // not found". Live-diagnosed 2026-07-25 on AU. A second ref-less trigger also tripped a
  // spurious DUP_REF (two `undefined`s).
  for (const t of ir.triggers ?? []) if (t.ref !== undefined) refs.push(t.ref);
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      if (n.ref !== undefined) refs.push(n.ref);
      // branch/path collections carry their own ref + a then[] child scope
      for (const b of n.branches ?? []) { if (b.ref !== undefined) refs.push(b.ref); walk(b.then); }
      for (const p of n.paths ?? []) { if (p.ref !== undefined) refs.push(p.ref); walk(p.then); }
      for (const k of SCOPE_KEYS) walk(n[k]);
    }
  };
  walk(ir.graph);
  return refs;
}

// Visit every authored NODE (graph + branch/path `then` + every nested scope). Branch and
// path records themselves are NOT nodes — they become container-internal branch entries,
// not standalone templates — so they are walked through, never visited.
export function walkNodes(nodes, visit) {
  for (let i = 0; i < (nodes ?? []).length; i++) {
    const n = nodes[i];
    visit(n, i, nodes);
    for (const b of n.branches ?? []) walkNodes(b.then, visit);
    for (const p of n.paths ?? []) walkNodes(p.then, visit);
    for (const k of SCOPE_KEYS) walkNodes(n[k], visit);
  }
}

/** The authored tree with every node passed through `to`, in every child scope. A node that `to` leaves alone keeps its object. */
export function mapNodes(nodes, to) {
  if (!Array.isArray(nodes)) return nodes;
  const list = (rows) => (Array.isArray(rows) ? rows.map((r) => { const then = r && typeof r === 'object' ? mapNodes(r.then, to) : undefined; return then === undefined || then === r.then ? r : { ...r, then }; }) : rows);
  const same = (x, y) => x === y || (Array.isArray(x) && Array.isArray(y) && x.length === y.length && x.every((v, i) => v === y[i]));
  const out = nodes.map((node) => {
    if (!node || typeof node !== 'object') return node;
    const n = to(node);
    const patch = {};
    for (const [k, v] of [['branches', list(n.branches)], ['paths', list(n.paths)], ...SCOPE_KEYS.map((s) => [s, mapNodes(n[s], to)])]) if (v !== undefined && !same(v, n[k])) patch[k] = v;
    return Object.keys(patch).length ? { ...n, ...patch } : n;
  });
  return same(out, nodes) ? nodes : out;
}

// Every key buildTrigger (compiler.mjs) actually reads, plus `active`, which parseIR defaults.
const KNOWN_TRIGGER_KEYS = new Set(['ref', 'type', 'name', 'filters', 'active', 'marketplace',
  'masterType', 'target', 'targetActionId', 'convTriggerBotId', 'integrationAccountId']);
// Keys ONE trigger type reads and no other does. custom_date_reminder takes its date field and schedule as
// `config: {field, runHour, offsetDays, matchYear?, timezone?}` (compiler.mjs customDateReminderParts). The allowlist above
// refused `config` for every type, so the one trigger that needs it could not be authored at all (T1 sweep 2026-09-28, bl-283).
// Allowing it per type keeps the silent-discard guard for every other type.
const TYPE_TRIGGER_KEYS = { custom_date_reminder: new Set(['config']) };

/**
 * A trigger's filter rows are authored as `filters`. GHL STORES them as `conditions`, so anyone
 * reading a stored trigger back reaches for `conditions` — and the rows vanish: buildTrigger reads
 * `t.filters`, nothing reads `conditions`, and the trigger is posted UNSCOPED.
 *
 * Live 2026-09-12: a `form_submission` trigger meant for ONE form went live firing on every form in
 * the account, while the build reported "every authored trigger was posted and read back". Same
 * class as TOP_KEY and NODE_KEY, one level over.
 */
function checkTriggerKeys(triggers) {
  for (const t of triggers ?? []) {
    if (!t || typeof t !== 'object') throw new IRError('TRIGGER_KEY', 'each trigger must be an object');
    const bad = Object.keys(t).filter((k) => !KNOWN_TRIGGER_KEYS.has(k) && !TYPE_TRIGGER_KEYS[t.type]?.has(k));
    if (!bad.length) continue;
    const hint = bad.includes('conditions')
      ? ' Filter rows are authored as `filters`; `conditions` is how GHL STORES them. Nothing here reads'
        + ' `conditions`, so the trigger would be posted with NO filters and fire on everything.'
      : '';
    throw new IRError('TRIGGER_KEY',
      `trigger '${t.name ?? t.ref ?? t.type ?? '?'}' has unknown key(s) [${bad.join(', ')}] — the pipeline never `
      + `reads these, so they would be silently discarded and the build would report success anyway.${hint} `
      + `Known trigger keys: ${[...KNOWN_TRIGGER_KEYS].join(', ')}.`);
  }
}

export function parseIR(ir, { externalRefs } = {}) {
  if (!ir || typeof ir !== 'object' || !Array.isArray(ir.triggers) || !Array.isArray(ir.graph)) {
    // Name what WAS sent, not only what is missing: `steps` is the first thing a caller reaches for.
    const alias = ir && typeof ir === 'object' && !Array.isArray(ir.graph) && Array.isArray(ir.steps)
      ? ' The step list was passed as `steps`; this IR spells it `graph`.' : '';
    throw new IRError('SCHEMA', `IR must have triggers[] and graph[].${alias}`);
  }
  checkTopKeys(ir);
  checkTriggerKeys(ir.triggers);
  // triggers: [] is legal — trigger-less workflows are enrolled from another
  // workflow via add_to_workflow (the builder's "empty trigger tab" shape).
  // The build path simply has no trigger POSTs to make.

  const refs = collectRefs(ir);
  const seen = new Set();
  for (const r of refs) {
    if (seen.has(r)) throw new IRError('DUP_REF', `duplicate ref: ${r}`);
    seen.add(r);
  }

  // Normalize the container-kind alias BEFORE any type-keyed validation runs, so the
  // rest of the pipeline only ever sees the canonical { kind:'action', type:'<container>' }.
  walkNodes(ir.graph, (n) => {
    // `type === n.kind` is the redundant-but-legal spelling ({kind:'find_opportunity',
    // type:'find_opportunity'}) that authors and our own tests both use. Normalising it here,
    // rather than merely tolerating it downstream, keeps the kind vocabulary below tight enough
    // to fail closed on a value nothing handles.
    if (CONTAINER_KINDS.has(n.kind) && (n.type === undefined || n.type === n.kind)) { n.type = n.kind; n.kind = 'action'; }
    if ((n.kind === undefined || n.kind === 'action') && KIND_BY_TYPE[n.type] && (n.type !== 'goto' || n.target !== undefined)) {
      n.kind = KIND_BY_TYPE[n.type];
    }
    if (n.kind !== 'raw' && WIRE_TYPE_ALIASES[n.type]) n.type = WIRE_TYPE_ALIASES[n.type];
    if (n.kind !== 'raw' && NOT_AUTHORED[n.type]) throw new IRError(NOT_AUTHORED[n.type].code, NOT_AUTHORED[n.type].message(n));
    // Fail CLOSED on a kind nothing handles. This runs AFTER the aliases above, so every
    // legitimate spelling has already been normalised and anything still unrecognised is a value
    // no handler will claim. Refusing here is the whole point: every guard downstream is keyed on
    // `kind`, so a bad one does not trip them — it switches them off.
    if (n.kind !== undefined && !NODE_KINDS.has(n.kind)) {
      const fromCatalogue = n.kind === 'step' || n.kind === 'trigger';
      throw new IRError('KIND_UNKNOWN',
        `node '${n.ref ?? n.name ?? n.type}' has kind:'${n.kind}', which no handler claims. `
        + (fromCatalogue
          ? `'${n.kind}' is the CATALOGUE's taxonomy field — describe_step_type and search_step_types `
            + `report "kind":"${n.kind}" to say this is a step rather than a trigger, and that is a `
            + `different vocabulary from the one an authored node uses. Do not copy it onto the step. `
          : '')
        + `Author kind as one of: ${[...NODE_KINDS].join(', ')} — or omit it entirely, which is `
        + `usually right: the engine infers it from 'type' (if_else, workflow_split, ai_decision, ai_intent, `
        + `goto), and everything else defaults to 'action'. `
        + `This used to be accepted and compile to an EMPTY step (attributes {}, no nodeType) that `
        + `wrote clean, verified clean and did nothing.`);
    }
  });
  walkNodes(ir.graph, (n) => checkNodeKeys(n));

  walkNodes(ir.graph, (n, idx, siblings) => {
    if (n.kind === 'goto') {
      if (!seen.has(n.target)) {
        // The edit path compiles ONE node against a LIVE document, so a target may be a live step
        // id or a unique live step name (externalRefs, seeded by edit-driver.applyOps). Without
        // this the check was a false positive by construction: `seen` held only the authored refs.
        const ext = externalRefs;
        if (ext?.byName?.has(n.target) && ext.byName.get(n.target) === null)
          throw new IRError('REF_AMBIGUOUS',
            `goto '${n.ref}' targets '${n.target}', which names more than one live step — pass the step id instead`);
        if (!(ext?.ids?.has(n.target) || ext?.byName?.get(n.target)))
          throw new IRError('GOTO_UNRESOLVED', `goto target not found: ${n.target}`);
      }
      if (idx !== siblings.length - 1) throw new IRError('GOTO_NOT_TERMINAL', `goto '${n.ref}' must be last in its branch`);
    }
    if (n.kind === 'if_else') {
      if ((n.branches ?? []).length < 2) throw new IRError('IFELSE_ARITY', `if_else '${n.ref}' needs >=2 branches`);
      const elses = n.branches.filter((b) => b.else === true);
      if (elses.length > 1) throw new IRError('IFELSE_ELSE', `if_else '${n.ref}' has >1 else branch`);
      for (const b of n.branches) {
        // Only these keys are read (compiler if_else block). Anything else was silently ignored — an
        // `operator: 'or'` built an AND branch — so it is refused, same class as TRIGGER_KEY / NODE_KEY.
        const badKeys = Object.keys(b ?? {}).filter((k) => !IF_ELSE_BRANCH_KEYS.has(k));
        if (badKeys.length) throw new IRError('BRANCH_KEY', `branch '${b.ref ?? b.name ?? '?'}' has unknown key(s) [${badKeys.join(', ')}] — known: ${[...IF_ELSE_BRANCH_KEYS].join(', ')} (the AND/OR operator is \`op\`)`);
        if (b.op !== undefined && b.op !== 'and' && b.op !== 'or') throw new IRError('BRANCH_OP', `branch '${b.ref ?? b.name ?? '?'}' op must be 'and' or 'or', got ${JSON.stringify(b.op)}`);
        const hasCond = Array.isArray(b.conditions) && b.conditions.length > 0;
        if (b.else === true && hasCond) throw new IRError('BRANCH_SHAPE', `branch '${b.ref}' has both else and conditions`);
        if (b.else !== true && !hasCond) throw new IRError('BRANCH_SHAPE', `branch '${b.ref}' has neither else nor conditions`);
      }
    }
    if (n.kind === 'split') {
      if ((n.paths ?? []).length < 2) throw new IRError('SPLIT_ARITY', `split '${n.ref}' needs >=2 paths`);
      if (n.mode === 'weighted' && n.paths.some((p) => typeof p.weight !== 'number'))
        throw new IRError('SPLIT_WEIGHT', `split '${n.ref}' weighted requires weight per path`);
    }
    if (n.kind === 'ai_intent') {
      const input = n.inputText ?? n.attributes?.inputText;
      if (typeof input !== 'string' || !input.trim())
        throw new IRError('AI_INTENT_INPUT', `ai_intent '${n.ref}' needs a non-empty inputText (the text whose sentiment routes the contact)`);
      const seenB = new Set();
      for (const b of n.branches ?? []) {
        const key = String(b?.name ?? '').trim().toLowerCase();
        if (!AI_INTENT_BRANCHES.includes(key))
          throw new IRError('AI_INTENT_BRANCH', `ai_intent '${n.ref}' has a branch named ${JSON.stringify(b?.name ?? null)} — GHL's intent detection has exactly three fixed branches: positive, negative, none`);
        if (seenB.has(key)) throw new IRError('AI_INTENT_BRANCH', `ai_intent '${n.ref}' names the '${key}' branch twice`);
        seenB.add(key);
        const badKeys = Object.keys(b).filter((k) => !['ref', 'name', 'then'].includes(k));
        if (badKeys.length) throw new IRError('BRANCH_KEY', `ai_intent '${n.ref}' branch '${key}' has unknown key(s) [${badKeys.join(', ')}] — known: ref, name, then`);
      }
    }
    if (n.kind === 'ai_decision') {
      if ((n.branches ?? []).length < 1) throw new IRError('AI_DECISION_ARITY', `ai_decision '${n.ref}' needs >=1 branch`);
      for (const b of n.branches) if (!b.name) throw new IRError('AI_DECISION_BRANCH', `ai_decision '${n.ref}' branch missing name`);
    }
    // Conversation-AI "AI splitter" — LLM-routed named branches (no conditions; the
    // routing prose lives in attributes.description). Each branch needs a name so it
    // can label its transition node + fallback branch.
    if (n.type === 'conversationai_ai_splitter') {
      for (const b of n.branches ?? []) if (!b.name) throw new IRError('AI_SPLITTER_BRANCH', `conversationai_ai_splitter '${n.ref}' branch missing name`);
    }
    // "Conversation AI" in an ordinary workflow: the AI asks, and the answer picks a way. GHL's own two ways ("No Condition Met", "Time Out")
    // always stand there; the author's ways carry the condition that the AI judges. Limits as in the builder (models/actions/ConversationAI.ts).
    if (n.type === 'conversation_ai') {
      const ways = n.branches ?? [], names = new Set(['no condition met', 'time out']);
      if (ways.length > CONVERSATION_AI_MAX_WAYS - 2) throw new IRError('CONVERSATION_AI_BRANCH', `conversation_ai '${n.ref}' takes at most ${CONVERSATION_AI_MAX_WAYS - 2} branches beside "No Condition Met" and "Time Out"`);
      for (const b of ways) {
        const bad = Object.keys(b ?? {}).filter((k) => !['ref', 'name', 'condition', 'then'].includes(k));
        if (bad.length) throw new IRError('BRANCH_KEY', `conversation_ai '${n.ref}' branch '${b?.name}' has unknown key(s) [${bad.join(', ')}] — known: ref, name, condition, then`);
        if (typeof b?.name !== 'string' || b.name.length < 2 || b.name.length > 50 || !/^[a-zA-Z][a-zA-Z0-9 ]*$/.test(b.name)) throw new IRError('CONVERSATION_AI_BRANCH', `conversation_ai '${n.ref}': a branch name has 2 to 50 letters, digits or spaces and begins with a letter (got ${JSON.stringify(b?.name)})`);
        if (names.has(b.name.toLowerCase())) throw new IRError('CONVERSATION_AI_BRANCH', `conversation_ai '${n.ref}': the branch name '${b.name}' stands there twice, or it is one of GHL's own two ways (use \`default\` and \`onTimeout\` for those)`);
        names.add(b.name.toLowerCase());
        const words = typeof b.condition === 'string' ? b.condition.trim().split(/\s+/).filter(Boolean).length : 0;
        if (words < 1 || words > 300) throw new IRError('CONVERSATION_AI_BRANCH', `conversation_ai '${n.ref}' branch '${b.name}' needs a condition of 1 to 300 words: what the answer has to mean, e.g. "The person wants the bread sliced"`);
      }
    }
    if (n.type === 'live_chat_interactive_messenger') checkChatButtons(n);
  });

  const triggers = ir.triggers.map((t) => ({ active: true, ...t }));
  return { ...ir, triggers };
}

// --- Opportunity-association invariant -------------------------------------
// The buttons of a question in the live chat are the branches of its step. Without one HighLevel skips the step at run time: "At least one
// button is required for interactive response" (live run p220-i54g, 2026-12-28). The limits are the asset's own (branchesConfig and
// validation of the published step, read 2026-12-28); a button that opens a page never goes on in the workflow.
function checkChatButtons(n) {
  const no = (why) => { throw new IRError('LIVE_CHAT_BUTTONS', `live_chat_interactive_messenger '${n.ref}': ${why}`); };
  const list = n.branches ?? [], seen = new Set(), wait = n.attributes?.timeoutDuration;
  if (!list.length) no('it needs at least one button: branches [{name: "<the words on the button>", then: [...]}]. Without one HighLevel skips the step.');
  if (list.length > 5) no(`it has ${list.length} buttons, HighLevel takes at most 5.`);
  if (wait !== undefined && !['2', '5', '10', '15'].includes(String(wait))) no(`timeoutDuration is ${JSON.stringify(wait)}, HighLevel takes 2, 5, 10 or 15 minutes.`);
  for (const b of list) {
    const name = typeof b?.name === 'string' ? b.name.trim() : '';
    if (!name) no('a button has no name. The name is the text that the visitor sees.');
    if (name.length > 50) no(`the button "${name.slice(0, 20)}…" has ${name.length} characters, HighLevel takes 1 to 50.`);
    if (name.toLowerCase() === 'timeout') no('"Timeout" is no button. The steps for a visitor who does nothing go into onTimeout.');
    if (seen.has(name.toLowerCase())) no(`the button "${name}" is there twice.`);
    seen.add(name.toLowerCase());
    const strange = Object.keys(b).filter((k) => !['ref', 'name', 'buttonType', 'url', 'then', 'assocGuaranteed'].includes(k));
    if (strange.length) throw new IRError('BRANCH_KEY', `live_chat_interactive_messenger '${n.ref}' button "${name}" has unknown key(s) [${strange.join(', ')}] — known: ref, name, buttonType, url, then`);
    if (b.buttonType !== undefined && !['perform_actions', 'open_url'].includes(b.buttonType)) no(`the button "${name}" has buttonType ${JSON.stringify(b.buttonType)}, known are perform_actions and open_url.`);
    // A merge field may only stand for the whole address or for its beginning: "javascript:…{{x}}" and "http://…{{x}}" are refused.
    if (b.url !== undefined && !(typeof b.url === 'string' && (/^\{\{[^{}]+\}\}(?:[/?#]\S*)?$/.test(b.url) || /^(https:\/\/|www\.)[^\s/$.?#]\S*\.\S+$/.test(b.url)))) no(`the url of the button "${name}" must begin with https:// or be a merge field.`);
    if (b.buttonType !== 'open_url') continue;
    if (!b.url) no(`the button "${name}" opens a page and has no url.`);
    if ((b.then ?? []).length) no(`the button "${name}" opens a page, so the steps under it never run. Use perform_actions and send the link in the first step under the button.`);
  }
}

// update_opportunity is a runtime no-op unless the executing contact already
// has an opportunity ASSOCIATED in the workflow context. Association sources:
//   1. ALL entry triggers are opportunity-based (catalog category 'opportunities'
//      — the caller passes that set; ir.mjs stays catalog-free),
//   2. a create_opportunity_strict (internal_create_opportunity) earlier on the same path —
//      NOT the builder's native create_opportunity (Create/Update): an update after it is
//      SKIPPED at run time, "Internal Action Error - Please use Opportunity trigger/find
//      opportunity action to get the opportunity", and the card is untouched, while the same
//      update after internal_create_opportunity writes the card (live 2026-09-26,
//      sniffs/workflows-wave1-2026-09-25/live-W24-create-binds.json),
//   3. being inside a find_opportunity `onFound` scope.
// A mixed trigger set does NOT seed the root (contacts entering via the non-opp
// trigger carry no opportunity). `assocGuaranteed: true` on a node or on a
// branch/path scope is the author's escape hatch for shapes static analysis
// can't prove (trigger-identity if/else, goto convergence). Lexical per-scope
// only — no propagation across goto edges (v1 limitation, see the spec).
export const REQUIRES_OPPORTUNITY = new Set(['update_opportunity', 'internal_update_opportunity']);
export const CREATES_OPPORTUNITY = new Set(['create_opportunity_strict', 'internal_create_opportunity']);

export function checkOpportunityAssociation(norm, oppTriggerTypes, accepted = new Set(), ctx = null) {
  const rootAssoc = norm.triggers.length > 0 && norm.triggers.every((t) => oppTriggerTypes.has(t.type));
  const walk = (nodes, assoc) => {
    for (const n of nodes ?? []) {
      if (REQUIRES_OPPORTUNITY.has(n.type) && !assoc && n.assocGuaranteed !== true && accepted.has(n.ref))
        ctx?.warn?.(`OPP_UNASSOCIATED_STORED: update_opportunity '${n.ref}' has no associated opportunity on its path; the stored workflow already holds it this way.`);
      else if (REQUIRES_OPPORTUNITY.has(n.type) && !assoc && n.assocGuaranteed !== true)
        throw Object.assign(new IRError('OPP_UNASSOCIATED',
          `update_opportunity '${n.ref}' has no associated opportunity on its path — ` +
          `add a find_opportunity (put this step in its Found branch, and a create_opportunity in Not Found), ` +
          `add a create_opportunity_strict before it (a native create_opportunity does NOT bind its card — ` +
          `the update is skipped at run time), use an opportunity trigger on ALL triggers, ` +
          `or set assocGuaranteed:true if you know association is established in a way the checker can't see.`), { ref: n.ref });
      if (CREATES_OPPORTUNITY.has(n.type)) assoc = true; // flows to later siblings + their child scopes
      for (const b of n.branches ?? []) walk(b.then, b.assocGuaranteed === true || assoc);
      for (const p of n.paths ?? []) walk(p.then, p.assocGuaranteed === true || assoc);
      walk(n.onEvent, assoc);
      walk(n.onTimeout, assoc);
      walk(n.default, assoc);
      // onFound guarantees an opportunity ONLY for find_opportunity — find_contact
      // and lc_merge_contact reuse the same scope keys for contact-level branches.
      walk(n.onFound, n.type === 'find_opportunity' ? true : assoc);
      walk(n.onNotFound, assoc);
      // Conversation-AI book_appointment branches book into a GHL calendar, not an
      // opportunity — association carries through unchanged.
      walk(n.onBooked, assoc);
      walk(n.onNotBooked, assoc);
    }
  };
  walk(norm.graph, rootAssoc);
}

/** How lc_merge_contact finds the same person twice. A merge cannot be undone, so a wrong or a misspelled key is refused and never read as "email" (bl-1710). */
const MERGE_KEYS = ['email', 'phone_number', 'email_phone_number'];
export function mergeKeyOf(name, beside, inside) {
  const no = (why) => { throw new IRError('MERGE_MATCH_BY', `lc_merge_contact '${name}': ${why}. match_by takes ${MERGE_KEYS.join(', ')}.`); };
  for (const o of [beside, inside]) { const odd = Object.keys(o ?? {}).find((k) => k !== 'match_by' && /^match_?by$/i.test(k)); if (odd) no(`the key "${odd}" is read by nobody; it is called match_by`); }
  const [a, b] = [beside?.match_by, inside?.match_by]; if (a !== undefined && b !== undefined && a !== b) no(`match_by says ${JSON.stringify(a)} beside the attributes and ${JSON.stringify(b)} in them`);
  const by = a ?? b; if (by !== undefined && !MERGE_KEYS.includes(by)) no(`match_by is ${JSON.stringify(by)}`); return by;
}
