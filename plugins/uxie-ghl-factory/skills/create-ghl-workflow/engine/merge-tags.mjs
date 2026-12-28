// MERGE-TAG check. A {{tag}} GHL cannot resolve fails SILENTLY and nothing in GHL catches it —
// {{appointment.date}}/{{appointment.time}} reached real customers for three weeks (F5-27). Measured
// 2026-09-28: in a contact-field value such a tag renders EMPTY (live-3AG-opp-task-mergetags.json);
// how a message body renders it is not measured. Policy is derived from the renderer's SOURCE (recovered-source/src/utils/
// merge_tags.ts), never from corpus counts: a replay once flipped `appointment` to "open" on a
// single published typo, and the engine restated that artefact as fact. The catalog still ships
// that verdict as mergeTags.closedNamespaces (6 namespaces, appointment listed OPEN) — do not
// read it here; it is the bug.
//
//   closed       literal picker menus (appointmentTagOption :585, userTagOption, calendar,
//                right_now, message, phoneCall, getDocumentOptions :994, location(_owner),
//                membership_contact)                                → unknown key = ERROR
//   perLocation  static menu ∪ THIS location's list: contact custom fields (:2931-2945),
//                opportunity custom fields (same customFields/search, model=opportunity),
//                custom values (:2987)                              → ERROR when the list was
//                                                                     fetched, WARNING otherwise
//   gated        literal menus shown only under a matching trigger/action
//                (isTriggerTypePresent) — vocabulary complete, resolvability is a later check
//                                                                   → unknown key = WARNING
//   ownedElsewhere  step outputs / webhook paths (step-outputs.mjs, webhook-rail.mjs) → skipped
//                   PLUS the output namespace of every marketplace/first-party ACTION step in
//                   THIS document (its asset's customVarPrefix) — passed in as opts.assetOutputs,
//                   because those tags resolve and the picker's static inventory never lists them
//   anything else   {{appt.time}}, {{contactt.name}}               → WARNING
// Hatches: ctx.skipMergeTagCheck (skip all), ctx.strictMergeTags === false (errors → warnings).
import { IRError } from './ir.mjs';

export const NAMESPACE_POLICY = Object.freeze({
  closed: new Set(['appointment', 'user', 'calendar', 'right_now', 'message', 'phoneCall', 'document',
    'location', 'location_owner', 'membership_contact']),
  perLocation: Object.freeze({ contact: 'customFields', opportunity: 'customFields', custom_values: 'customValues' }),
  gated: new Set(['task', 'note', 'form_data', 'survey_data', 'invoice', 'order', 'payment', 'event',
    'membership', 'subscription', 'refund', 'inboundEmail', 'mailgun_email_event', 'voice_ai', 'conversations_ai']),
  ownedElsewhere: new Set(['custom_webhook', 'custom_code', 'chatgpt', 'ai_agent', 'inboundWebhookRequest',
    'trigger_link', 'datetime_formatter', 'text_formatter', 'number_formatter', 'math_operation',
    'array_functions', 'loop', 'loopItem', 'loopCounter', 'ai_field', 'conversationai_objective', 'affiliate_new_lead', 'contactMethod',
    'cancellation_link', 'reschedule_link', 'task-notification', 'workflow_ai_generate_image',
    // Sheets lookup outputs: the picker lists them per lookup step (google_sheets_helpers.ts:88-137), step-outputs.mjs checks them
    'sheet', 'sheetLookupResult']),
  ignore: new Set(['else', 'this', 'if', 'unless', 'each', 'with']),
  // Corpus-attested tags the picker does not list. Add nothing here without live proof.
  allow: new Set(['{{location.id}}']),
});

// RETIRED 2026-08-29 (worked as designed). ENGINE_STATIC_TAGS carried the 18
// {{appointment.user.*}} / {{task.user.*}} tags because childUserMenu() builds them from a
// template literal the harvester skipped. extract-merge-tags.mjs now expands that call, and the
// catalog ships all 18 (plus 4 {{task.*}} tags that a comment-stripper bug had been deleting
// outright), so the staleness test named this list and it is gone.

const TOKEN = /\{\{\s*([A-Za-z_][\w-]*)((?:\.[^{}]*)?)\s*\}\}/g;
// What an unresolvable tag does, as MEASURED: in a contact-field value a made-up namespace and a context tag outside its trigger
// rendered EMPTY, with no error (live 2026-09-28, knowledge sniffs/workflows-wave1-2026-09-25/live-3AG-opp-task-mergetags.json).
// Email/SMS bodies are not measured. The old wording (a literal render) was never measured, and the measurement contradicts it.
const UNRESOLVED = 'GHL cannot resolve it — in a contact-field value it renders EMPTY with no error (measured 2026-09-28); other steps unmeasured';
// Invoice tags that render the literal word "undefined" when the business/customer has no such data (live 2026-09-28,
// knowledge sniffs/workflows-wave1-2026-09-25/live-3AH-invoice-payment-mergetags.json). Every other unset tag measured renders empty.
export const INVOICE_UNDEFINED_TAGS = new Set(['company.address', 'company.city', 'company.state', 'company.website', 'company.logo',
  'customer.company', 'customer.address', 'customer.city', 'customer.state', 'customer.postal_code'].map((k) => `{{invoice.${k}}}`));
const compact = (s) => String(s ?? '').replace(/\s+/g, '');
const split = (full) => { const m = /^\{\{([^.}]+)\.?(.*)\}\}$/.exec(full); return m ? { ns: m[1], key: m[2] } : null; };

function editDistance(a, b) {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return dp[a.length][b.length];
}

// Nearest real tags in the SAME namespace: edit distance <= 2 on the key, or a shared / prefixed
// word ({{appointment.day}} -> day_of_week). Cheap: 9 lookups over 420 tags in ~4 ms.
//
// A SHARED WHOLE WORD outranks raw edit distance, and by a margin no distance can close. Distance
// alone scores by key LENGTH, which is backwards for this vocabulary: for {{appointment.time}} it
// ranked `title` (distance 2, shares nothing, means something else entirely) above
// `only_start_time` (distance 11, the tag the author actually wanted), and pushed it out of the
// top 4 altogether. GHL's keys are long compounds of short words, so containment is the signal.
export function suggestTags(full, candidates, limit = 4) {
  const q = split(full); if (!q) return [];
  const words = q.key.split(/[._]/).filter(Boolean);
  const scored = [];
  for (const c of candidates) {
    const s = split(c); if (!s || s.ns !== q.ns || c === full) continue;
    const d = editDistance(q.key, s.key);
    const cw = s.key.split(/[._]/).filter(Boolean);
    const shared = cw.filter((w) => words.includes(w)).length;
    const prefix = words.some((w) => cw.some((x) => x.startsWith(w) || w.startsWith(x)));
    if (d <= 2 || shared > 0 || prefix) scored.push({ c, score: shared * -100 + (d <= 2 ? 0 : 10) + d - (prefix ? 1 : 0) });
  }
  return scored.sort((a, b) => a.score - b.score || a.c.localeCompare(b.c)).slice(0, limit).map((x) => x.c);
}

// Search the picker inventory by INTENT. The vocabulary is 442 tags across 27 namespaces and the
// only way to find one was to already know its name — which is how {{appointment.date}} got
// invented in the first place. Ranking: an exact key hit first, then a shared whole word, then a
// near-miss on edit distance, over both the tag and its human label.
export function searchMergeTags(catalogTags, query, { namespace, extra = [], limit = 10 } = {}) {
  const q = String(query ?? '').toLowerCase().trim();
  if (!q) return [];
  const words = q.split(/[\s._-]+/).filter(Boolean);
  const pool = [
    ...(catalogTags ?? []).map((t) => ({ tag: compact(t.tag), label: typeof t.label === 'string' ? t.label : null, group: t.group ?? null, source: 'picker' })),
    ...extra,
  ];
  const scored = [];
  for (const item of pool) {
    const parts = split(item.tag);
    if (!parts) continue;
    if (namespace && parts.ns !== namespace) continue;
    const key = parts.key.toLowerCase();
    const label = String(item.label ?? '').toLowerCase();
    const hay = `${key} ${label}`;
    const keyWords = key.split(/[._-]+/).filter(Boolean);
    const labelWords = label.split(/\s+/).filter(Boolean);

    let score = null;
    if (key === q || label === q) score = -100;
    else if (words.every((w) => hay.includes(w))) score = -50 + (key.length - q.length) / 100;
    else {
      const shared = words.filter((w) => keyWords.includes(w) || labelWords.includes(w)).length;
      if (shared) score = -20 * shared;
      else {
        const d = Math.min(...keyWords.map((kw) => editDistance(kw, q)), editDistance(key, q));
        if (d <= 2) score = d;
      }
    }
    if (score !== null) scored.push({ ...item, _score: score });
  }
  return scored.sort((a, b) => a._score - b._score || a.tag.localeCompare(b.tag))
    .slice(0, limit)
    .map(({ _score, ...rest }) => rest);
}

function perLocationVocabulary(ns, opts) {
  const source = NAMESPACE_POLICY.perLocation[ns];
  const list = opts?.[source];
  if (!Array.isArray(list)) return null;                                   // not fetched -> unverifiable
  if (source === 'customFields') {
    return new Set(list
      .filter((f) => (ns === 'contact' ? (f.model ?? 'contact') === 'contact' : f.model === 'opportunity'))
      .map((f) => `{{${compact(f.fieldKey)}}}`));
  }
  return new Set(list.map((v) => { const k = compact(v.fieldKey); return k.startsWith('{{') ? k : `{{custom_values.${k.replace(/^custom_values\./, '')}}}`; }));
}

export function evaluateMergeTags(templates, mergeTags, opts = {}) {
  if (!mergeTags?.tags) return [];
  const staticTags = new Set([...mergeTags.tags.map((t) => compact(t.tag)), ...NAMESPACE_POLICY.allow]);
  const P = NAMESPACE_POLICY;
  const out = [];
  const walk = (v, cb) => { if (typeof v === 'string') cb(v); else if (Array.isArray(v)) v.forEach((x) => walk(x, cb)); else if (v && typeof v === 'object') Object.values(v).forEach((x) => walk(x, cb)); };
  for (const t of templates ?? []) {
    if (!t?.attributes || t.type === 'transition') continue;
    const where = `'${t.name ?? t.id}' (${t.type})`;
    // bl-917: a loop's `items` is a LIST REFERENCE (the builder stores {{contact.tags}} there), not rendered text: it is not judged as text.
    const attrsToCheck = t.type === 'loop' ? { ...t.attributes, items: undefined } : t.attributes;
    walk(attrsToCheck, (s) => {
      const opens = (s.match(/\{\{/g) ?? []).length, closes = (s.match(/\}\}/g) ?? []).length;
      // Count what is LEFT once complete tags are removed. A JSON body ends its objects in '}}' — a custom_webhook
      // rawData like {"a":{"b":"{{contact.email}}"}} is balanced and was flagged (live 2026-09-28, knowledge
      // sniffs/workflows-wave1-2026-09-25/live-3W3-ifelse-rerun-webhook-dtf.json). A leftover '{{' is always an unclosed
      // tag; a leftover '}}' is one only when the string is not JSON (whose braces are structure).
      const rest = s.replace(/\{\{[^{}]*\}\}/g, '');
      const unclosed = /\{\{/.test(rest);
      const strayClose = /\}\}/.test(rest) && !(() => { try { JSON.parse(s); return true; } catch { return false; } })();
      if (unclosed || strayClose) out.push({ where, kind: 'unbalanced', severity: 'warning', ns: null, tag: null, suggestions: [],
        msg: `unbalanced merge-tag braces (${opens} '{{' vs ${closes} '}}') in "${s.slice(0, 60)}${s.length > 60 ? '…' : ''}"` });
      for (const m of s.matchAll(TOKEN)) {
        const ns = m[1], full = `{{${ns}${compact(m[2])}}}`;
        // Two step-output shapes GHL accepts at publish and then silently drops (proven live
        // 2026-09-25, sniffs/afy-number-tests-2026-09-25). A bracket index into a webhook
        // response fails to compile, and the step skips the WHOLE value it sits in. A custom_code
        // tag without `.output.` renders empty. Scoped to these two namespaces: array_functions
        // legitimately indexes primitives as [N].
        if (ns === 'custom_webhook' && /\[\s*\d+\s*\]/.test(m[2])) {
          out.push({ where, kind: 'bracket-index', severity: 'error', ns, tag: full, suggestions: [],
            msg: `${full} indexes an array with brackets. GHL cannot compile it and skips the whole value this tag sits in (a field write logs "can't be compiled"). Use a dot index: ${full.replace(/\[\s*(\d+)\s*\]/g, '.$1')}` });
          continue;
        }
        if (ns === 'custom_code' && /^\.\d+\.(?!output(?:\.|$))/.test(compact(m[2]))) {
          out.push({ where, kind: 'custom-code-no-output', severity: 'error', ns, tag: full, suggestions: [],
            msg: `${full} renders EMPTY: custom_code outputs are read through .output. — use ${full.replace(/^\{\{custom_code\.(\d+)\./, '{{custom_code.$1.output.')}` });
          continue;
        }
        if (INVOICE_UNDEFINED_TAGS.has(full)) {
          out.push({ where, kind: 'renders-undefined', severity: 'warning', ns, tag: full, suggestions: [],
            msg: `${full} renders the literal word "undefined" when the invoice's business/customer has no such data (measured 2026-09-28). Wrap it: {{default ${full.slice(2, -2)} ""}}` });
          continue;
        }
        if (P.ignore.has(ns) || P.ownedElsewhere.has(ns) || opts?.assetOutputs?.has?.(ns) || staticTags.has(full)) continue;
        const filled = opts?.startFields?.get?.(ns);
        if (filled?.includes(full.slice(ns.length + 3, -2))) continue;
        const candidates = [...staticTags];
        const push = (severity, kind, msg) => out.push({ where, kind, severity, ns, tag: full, suggestions: suggestTags(full, candidates), msg });
        if (filled) { candidates.push(...filled.map((x) => `{{${ns}.${x}}}`)); push('warning', 'unknown', `${full}: the start of this workflow fills in '${ns}', but nobody has seen this field filled (seen: ${filled.join(', ')}). Look at it in one test run`); continue; }
        if (P.perLocation[ns]) {
          const vocab = perLocationVocabulary(ns, opts);
          if (vocab === null) { push('warning', 'unknown', `${full} is not a picker tag and this location's ${P.perLocation[ns]} were not fetched — unverifiable; if the field does not exist, ${UNRESOLVED}`); continue; }
          if (vocab.has(full)) continue;
          candidates.push(...vocab);
          push('error', 'unknown', `${full} is not a picker tag and not one of this location's ${vocab.size} ${P.perLocation[ns]} — ${UNRESOLVED}`);
          continue;
        }
        if (P.closed.has(ns)) { push('error', 'unknown', `${full} is not a picker variable in the closed namespace '${ns}' — ${UNRESOLVED}`); continue; }
        if (P.gated.has(ns)) { push('warning', 'unknown', `${full} is not a picker variable in '${ns}' (a trigger/action-gated menu) — unless a matching trigger/action provides it, ${UNRESOLVED}`); continue; }
        push('warning', 'unknown-namespace', `${full} uses a namespace the picker does not list ('${ns}') — ${UNRESOLVED}`);
      }
    });
  }
  for (const f of out) if (f.suggestions.length) f.msg += ` (did you mean ${f.suggestions.join(', ')}?)`;
  return out;
}

/**
 * What a start fills in under a name of its own, with the fields that a live run saw filled. The picker of HighLevel does not list these names, and they are filled in all the same: an estimate and a document in a custom value (live 2026-12-28, run p227-c9g6).
 * Only for a workflow that has this start. Another field of the same name gets a softer word: nobody saw it.
 */
const STARTS_FILL_IN = { estimate_update: { estimate: ['status', 'liveMode', 'total_amount', 'name', 'number'] }, proposal_estimate_update: { proposal_estimate_update: ['status'] } };
/** → name → the fields seen filled, for the starts of this workflow (`ctx.__startTypes`; an edit gives those of the stored workflow as `ctx.graphStarts`). */
const startFields = (ctx) => new Map([...(ctx?.__startTypes ?? []), ...(ctx?.graphStarts ?? [])].flatMap((type) => (Object.hasOwn(STARTS_FILL_IN, type) ? Object.entries(STARTS_FILL_IN[type]) : [])));
/** Does a text in here use such a name? Only then an edit has to read the starts of the workflow for it. */
export const usesStartFields = (v) => { const s = JSON.stringify(v ?? null); return Object.values(STARTS_FILL_IN).flatMap(Object.keys).some((ns) => new RegExp(`\\{\\{[^{}]*\\b${ns}\\.`).test(s)); };

/**
 * The output namespaces the DOCUMENT ITSELF produces: one per marketplace/first-party action step,
 * named by its asset's customVarPrefix. Scoped to steps that are actually present, so a typo'd
 * namespace still warns — an account-wide list would silence every asset key in the catalogue.
 */
export function assetOutputNamespaces(templates, ctx) {
  const out = new Set();
  // ctx.graphTemplates is the WHOLE live graph on the edit path, where `templates` is the single
  // step being compiled; on the build path they are the same document and this is a no-op union.
  for (const t of [...(templates ?? []), ...(ctx?.graphTemplates ?? [])]) {
    if (!t || typeof t.type !== 'string') continue;
    const entry = ctx?.marketplace?.get?.(t.type, 'action');
    const ns = entry?.customVarPrefix ?? (entry ? t.type : null);
    if (ns) out.add(String(ns));
  }
  return out;
}

export function checkMergeTags(templates, catalog, ctx) {
  if (ctx?.skipMergeTagCheck === true) return [];
  const F = evaluateMergeTags(templates, catalog?.mergeTags, { customFields: ctx?.customFields, customValues: ctx?.customValues, assetOutputs: assetOutputNamespaces(templates, ctx), startFields: startFields(ctx) });
  const errors = F.filter((f) => f.severity === 'error');
  for (const f of F) if (f.severity === 'warning') ctx?.warn?.(`MERGE_TAG_SOFT: ${f.where}: ${f.msg}`);
  if (errors.length && ctx?.strictMergeTags === false) { for (const f of errors) ctx?.warn?.(`MERGE_TAG: ${f.where}: ${f.msg}`); return F; }
  if (errors.length)
    throw new IRError('MERGE_TAG_UNKNOWN',
      `MERGE_TAG_UNKNOWN: ${errors.length} merge tag(s) GHL cannot resolve — each fails silently (renders empty in a contact-field value, measured) or stops its step (the reason is on each line):\n`
      + errors.map((f) => `  ${f.where}: ${f.msg}`).join('\n')
      + `\nAuthor tags from the picker inventory (search_merge_tags / catalog mergeTags), or pass strictMergeTags:false (build_workflow / edit_workflow) to demote to warnings.`);
  return F;
}
