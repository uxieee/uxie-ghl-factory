// A NAME in a field that holds an id (bl-1595). `pipelineId: "Sales"` went out as it stood, in a build, in an added step and in a
// changed step: HighLevel stores it, and the step does nothing. Names have their own keys (`pipeline`, `stage`, `user`, …; resolve.mjs),
// but nothing said so when a name stood in the id field. Here it becomes the id.
//
//   an id                     is never looked up and never changed
//   {{a merge tag}}           passes, and so do the words that HighLevel stores there (contact_owner, keep-same)
//   one object with the name  its id is written
//   none, or more than one    is `unresolved`: the caller refuses before any write, with names and ids
//
// NAMED_FIELDS is the one table of kind and field. A build, an added step and a changed step all come through resolveIR, which asks namesInNode.
// Measured on 2,538 stored workflows (2026-12-23): 11,000 values in these fields, and each one is an id, a merge tag or one of the words,
// but for 74 short placeholders, most of them for a workflow.
import { isOppStageCondition, walkNodes } from './ir.mjs';
import { unresolvedEntry } from './name-lookup.mjs';

/** A value in the form of an id: 20 to 24 letters and digits, or a UUID. The same as plausibleGhlId in resolve.mjs. */
export const hasIdForm = (v) => typeof v === 'string' && /^(?:[A-Za-z0-9]{20,24}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(v);
/** Words of HighLevel in the place of an id. A name of a person has no underscore between small letters. */
const WORDS = { user: /^[a-z]+(?:\.[a-z]+)?(?:_[a-z]+)+$/, agent: /^keep-same$/ };
/** In a finder an operator can stand where the value belongs; finder-filters.mjs says what is wrong with such a row. */
const OPERATOR = /^(?:not_)?(?:eq|contains|exists)$|^[lg]t$/;
const isName = (kind, v) => typeof v === 'string' && v.trim() !== '' && !v.includes('{{') && !hasIdForm(v) && !WORDS[kind]?.test(v);

/** The step that a change is about, on the node that stands for the change (edit-driver.mjs, resolveOps). */
export const STORED = Symbol('the stored step');

// ---- the table ----
const PIPELINE = ['pipelineId', 'pipeline_id'], STAGE = ['stageId', 'pipelineStageId', 'stage_id', 'pipeline_stage_id'], OWNER = ['assignedTo', 'assigned_to'];
const NOTE_PARTS = ['sms', 'email', 'notification', 'whatsapp'];
/** [the steps, the kind of object, the keys]. `a.b` is a key inside a key. A value can be a list. A pipeline comes before its stages. */
export const NAMED_FIELDS = [
  [['create_opportunity', 'create_opportunity_strict', 'internal_create_opportunity', 'update_opportunity', 'internal_update_opportunity', 'remove_opportunity'], 'pipeline', PIPELINE],
  [['create_opportunity', 'create_opportunity_strict', 'internal_create_opportunity', 'update_opportunity', 'internal_update_opportunity'], 'stage', STAGE],
  [['appointment_booking', 'conversationai_book_appointment'], 'calendar', ['calendarId']],
  [['assign_user'], 'user', ['user_list']],
  [['task-notification'], 'user', ['assignedTo']],
  [['internal_notification'], 'user', NOTE_PARTS.map((part) => `${part}.selectedUser`)],
  [['internal-add-opportunity-owner'], 'user', ['user']],
  [['internal-add-contact-followers', 'internal-add-opportunities-followers', 'internal-remove-opportunities-followers'], 'user', ['users']],
  [['manual-call', 'manual-sms'], 'user', ['assignedUser', 'standardAssignedUser']],
  [['proposals_estimates_send_document', 'payments_create_invoice', 'payments_create_estimate', 'create_recurring_invoice'], 'user', ['userId']],
  [['add_to_workflow', 'remove_from_workflow'], 'workflow', ['workflow_id']],
  [['update_conversation_ai_status', 'conversationai_transfer_bot'], 'agent', ['assignedEmployeeId']],
  [['voice_ai_outbound_call'], 'agent', ['agentId']],
];
/** The steps with rows of {field, value}. The rows of a finder as HighLevel stores them have the operator in `value` and the value in `secondValue`. */
const ROW_STEPS = new Set(['create_opportunity', 'create_opportunity_strict', 'internal_create_opportunity', 'update_opportunity', 'internal_update_opportunity', 'find_opportunity']);
const ROW_KINDS = new Map([...PIPELINE.map((k) => [k, 'pipeline']), ...STAGE.map((k) => [k, 'stage']), ...OWNER.map((k) => [k, 'user'])]);

// ---- where the values stand ----
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), list = (v) => (Array.isArray(v) ? v.filter(isMap) : []);
/** A place that holds one value: {kind, where, get, set, isRow}. A list of values gives one place for each. */
function* placesOf(holder, key, kind, where, isRow = false) {
  const v = holder?.[key];
  if (Array.isArray(v)) for (let i = 0; i < v.length; i += 1) yield { kind, where, isRow, get: () => v[i], set: (id) => { v[i] = id; } };
  else if (v !== undefined) yield { kind, where, isRow, get: () => holder[key], set: (id) => { holder[key] = id; } };
}
const fieldPlaces = function* (type, a) {
  for (const [types, kind, keys] of NAMED_FIELDS) if (types.includes(type)) for (const path of keys) {
    const at = path.split('.'), key = at.pop(); yield* placesOf(at.reduce((o, k) => (isMap(o) ? o[k] : undefined), a), key, kind, `${type}.${path}`);
  }
};
/** The groups of rows in one step. The rows of one group belong together: the stage is one of the pipeline beside it. */
const rowGroups = (type, node, a) => (ROW_STEPS.has(type) ? [node.find?.filters, a.find?.filters, a.filters, a.updates, a.__customInputFields__].map(list).filter((g) => g.length) : []);
const rowPlaces = function* (type, group) {
  for (const row of group) { const name = row.field ?? row.filterField, kind = ROW_KINDS.get(name); if (kind && !(type === 'find_opportunity' && !('secondValue' in row) && OPERATOR.test(row.value))) yield* placesOf(row, 'secondValue' in row ? 'secondValue' : 'value', kind, `${type} ${name}`, true); }
};
/** The conditions on the stage of the card: as they are authored, and as HighLevel stores them. */
const stageConditions = (node, a) => [...list(node.branches).flatMap((b) => list(b.conditions)), ...list(a.branches).flatMap((b) => list(b.segments).flatMap((s) => list(s.conditions)))].filter(isOppStageCondition);

// ---- the ids ----
/**
 * Every name in an id field of one node becomes the id, in place. `ask(kind, name, {pipeline?})` is lookUp of name-lookup.mjs, the one place that says
 * what a name means. It is asked only when a name stands there, so a step with ids reads no list. What has no answer goes to `unresolved`.
 *
 * A stage is looked up inside its pipeline only: in real accounts one stage name of six stands in more than one pipeline.
 */
export function namesInNode(node, ask, unresolved) {
  if (!isMap(node)) return;
  const a = isMap(node.attributes) ? node.attributes : {}, type = node.type ?? node.kind, stored = node[STORED], kept = stored ? new Set(rowValues(stored)) : null;
  /** One place. → its id · undefined: no name stands there · null: nobody knows an id for the name. */
  const put = (place, pipeline) => {
    const { kind, where } = place, name = place.get(); if (hasIdForm(name)) return name;
    if (!isName(kind, name) || (place.isRow && kept?.has(name))) return undefined;      // a row that the call brings along as it is stored
    const alone = kind === 'stage' && !pipeline, hit = alone && pipeline === null ? {} : ask(kind, name, alone ? {} : { pipeline });      // null: the name of the pipeline is the fault
    if (hit.id === name || (hit.id && !alone)) { place.set(hit.id); return hit.id; }
    unresolved.push(unresolvedEntry(alone && pipeline === undefined ? `${where} (no pipeline is named beside it)` : where, name, hit.id ? { known: [`"${name}" = ${hit.id}`] } : hit)); return null;
  };
  /** The places in their order. A stage is one of the pipeline beside it. */
  const all = (places, beside) => { let pipeline = beside; for (const place of places) { const id = put(place, pipeline); if (place.kind === 'pipeline') pipeline = id; } return pipeline; };
  const own = all(fieldPlaces(type, a), stored ? pipelineOf(stored) : undefined);
  for (const group of rowGroups(type, node, a)) all([...rowPlaces(type, group)].sort((x, y) => (x.kind === 'stage') - (y.kind === 'stage')), own);
  // HighLevel stores a condition without its pipeline, so the author names it beside the stage: {conditionValue: "New", pipeline: "Sales"}.
  for (const c of stageConditions(node, a)) for (const place of placesOf(c, 'conditionValue', 'stage', 'if_else opportunities stage', true)) put(place, isName('stage', place.get()) && c.pipeline !== undefined ? put({ kind: 'pipeline', where: 'if_else opportunities pipeline', get: () => c.pipeline, set: () => {} }) : undefined);
}

const attributesOf = (step) => (isMap(step?.attributes) ? step.attributes : {});
/** What a stored step holds in its rows and conditions. */
const rowValues = (step) => { const a = attributesOf(step); return [...rowGroups(step.type, step, a).flatMap((g) => [...rowPlaces(step.type, g)]), ...stageConditions(step, a).flatMap((c) => [...placesOf(c, 'conditionValue', 'stage', '', true)])].map((p) => p.get()); };
/** The pipeline of a stored step, when it is an id. */
const pipelineOf = (step) => { const a = attributesOf(step); return [...fieldPlaces(step.type, a), ...rowGroups(step.type, step, a).flatMap((g) => [...rowPlaces(step.type, g)])].filter((p) => p.kind === 'pipeline').map((p) => p.get()).find(hasIdForm); };

/** Does an edit name an object in an id field? The steps that it adds, and the changes of stored steps (`typeOf` gives their kind). Reads nothing. */
export function opsNameObjects(ops) {
  let yes = false; const note = () => { yes = true; return {}; }, types = new Set(NAMED_FIELDS.flatMap(([t]) => t).concat([...ROW_STEPS]));
  for (const op of ops ?? []) {
    if (op?.step) walkNodes([op.step], (n) => { namesInNode(n, note, []); });
    if (isMap(op?.attrPatch)) for (const type of types) namesInNode({ type, attributes: op.attrPatch }, note, []);      // the kind of the stored step is looked at later
    if (Array.isArray(op?.conditions)) namesInNode({ type: 'if_else', branches: [{ conditions: op.conditions }] }, note, []);
  }
  return yes;
}
