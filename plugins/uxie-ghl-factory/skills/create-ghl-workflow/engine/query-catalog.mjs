// Capability lookup over catalog.data.json — the answer to "can the engine build X?"
// Agents MUST consult this (or references/capabilities.md, which it generates) before
// claiming a step/trigger type doesn't exist or working around a "missing" action.
//
// CLI:
//   node scripts/query-catalog-cli.mjs               summary (counts by tier + section)
//   node scripts/query-catalog-cli.mjs <term…>       search steps + triggers by type/name/section
//   node scripts/query-catalog-cli.mjs --md          full capabilities index (markdown) to stdout
//
// Regenerate the committed index after gen-catalog runs:
//   node scripts/query-catalog-cli.mjs --md > references/capabilities.md
import CATALOG_DATA from './catalog.data.json' with { type: 'json' };
import { correctSteps, correctTriggers } from './catalog.mjs';
import { olderKindOf } from './old-starts.mjs';

// Apply the same hand-maintained corrections the compiler runs on. Without this, the
// generated capabilities.md kept advertising conversationai_end's WRONG keys
// (customMessage/reactivate/duration) — the very keys that caused the defect this overlay
// exists to fix, in the document agents are told to consult before authoring. Triggers get
// the mirror treatment (correctTriggers) so a trigger-side fix — e.g. the conv_ai_autonomous_trigger
// operator — shows up here too instead of only in the compiled output.
export function loadData() {
  const triggers = correctTriggers(CATALOG_DATA.triggers);      // also the starts that were added by hand, so the count is theirs too
  return { ...CATALOG_DATA, steps: correctSteps(CATALOG_DATA.steps), triggers, triggerCount: Object.keys(triggers).length };
}

// IR authoring sugar for container types (SKILL.md "Node kinds"). Everything else
// is `kind: action`.
const IR_KIND = {
  if_else: 'if_else', workflow_split: 'split', workflow_ai_decision_maker: 'ai_decision', workflow_ai_intent_detection: 'ai_intent',
  goto: 'goto', wait: 'wait',
  find_contact: 'find_contact (onFound/onNotFound)',
  find_opportunity: 'find_opportunity (onFound/onNotFound)',
  lc_merge_contact: 'lc_merge_contact (onFound/onNotFound)',
};
const TIER_MARK = { 'verified-live': '✅', 'bundle-derived': '◐', 'live-schema': '▫', 'recon-fields': '⚑' };

const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s_-]+/g, '');

export function searchCatalog(d, term) {
  const q = norm(term);
  const score = (entry) => {
    const hay = [entry.type, entry.display_name, entry.section, entry.category].map(norm);
    if (hay[0] === q || hay[1] === q) return 3;
    if (hay[0].startsWith(q) || hay[1].startsWith(q)) return 2;
    if (hay.some((h) => h && h.includes(q))) return 1;
    return 0;
  };
  const all = [...Object.values(d.steps), ...Object.values(d.triggers)];
  return all.map((e) => [score(e), e]).filter(([s]) => s > 0)
    .sort((a, b) => b[0] - a[0]).map(([, e]) => e);
}

// Every catalogued trigger has a masterType — "highlevel" for OG, "internal" for every
// marketplace one (captured from the builder 2026-07-27). `unset` would mean a catalog bug,
// so say that rather than printing `undefined`.
function masterTypeLabel(e) {
  return e.masterType ?? 'unset (catalog gap)';
}

export function renderCard(e) {
  const lines = [];
  if (e.kind === 'trigger') {
    lines.push(`■ ${e.type} — TRIGGER (${e.category ?? 'other'}, masterType ${masterTypeLabel(e)}) ${TIER_MARK[e.confidence] ?? ''}${e.confidence}`);
    const rows = e.filterRows ?? [];
    if (rows.length) lines.push(`  filters: ${rows.map((r) => `${r.label} (${r.value}, ${r.type})`).join(' | ')}`);
    // Rulebook-sourced triggers carry the assets-side filter schema instead — a different
    // row shape, so it is reported separately rather than pretended to be expandable.
    else if (e.schemaFilters?.length) lines.push(`  filters (${e.workflowsTriggerType === 'INTERNAL'
      ? 'asset schema: author {field, operator, value}; the engine checks the field and fills id/type/title, the operator menu comes from the live asset'
      : 'schema, pass through verbatim'}): ${e.schemaFilters.map((r) => `${r.title} (${r.field}, ${r.fieldType})`).join(' | ')}`);
    if (e.example) lines.push(`  example: ${e.example}`);
    lines.push(`  IR: triggers: [{ ref, type: ${e.type}, name, filters: [{ field, value }] }]`);
  } else {
    const flags = [
      e.isMultipathContainer && 'container', e.premium && 'premium (top-level stepIndex)',
      e.usesCustomInputs && '__customInputs__', e.situational?.length && `situational: ${e.situational.join(',')}`,
      e.section === 'marketplace' && 'marketplace app — runs only if the app is installed',
    ].filter(Boolean);
    lines.push(`■ ${e.type} — STEP (${e.section ?? 'other'}) ${TIER_MARK[e.confidence] ?? ''}${e.confidence}`);
    if (e.display_name && norm(e.display_name) !== norm(e.type)) lines.push(`  display: ${e.display_name}`);
    if (e.attrKeys?.length) lines.push(`  attrs: ${e.attrKeys.join(', ')}`);
    if (e.requiredFields?.length) lines.push(`  required: ${e.requiredFields.join(', ')}`);
    // Declared surface from GHL's model interface (catalog `modelFields`). The enums line is
    // the allowed-value list for every discriminator the interface declares — the closed set
    // an author must pick from, which no example can show.
    if (e.modelFields?.fields?.length) {
      const mf = e.modelFields;
      const req = mf.required?.length ? `; declared-required: ${mf.required.join(', ')}` : '';
      lines.push(`  model: ${mf.interface} — ${mf.fields.length} declared fields${req}`);
      const enums = mf.fields.filter((f) => f.members?.length).map((f) => `${f.name}=${f.members.join('|')}`);
      if (enums.length) lines.push(`  enums: ${enums.join('  ')}`);
    }
    // Per-variant requirements from GHL's own validator (catalog `variantRules`). Variants that
    // share an identical error-level set are grouped on one segment. Severities are GHL's, not
    // the engine's — a GHL warning can be exactly the silent no-op the engine must block.
    if (e.variantRules?.variants) {
      const v = e.variantRules.variants;
      const groups = new Map();
      for (const [key, sev] of Object.entries(v)) {
        const fields = sev.error ?? [];
        const sig = fields.slice().sort().join(',');
        if (!groups.has(sig)) groups.set(sig, { keys: [], fields });
        groups.get(sig).keys.push(key);
      }
      const parts = [...groups.values()].filter((g) => g.fields.length).map((g) => `${g.keys.join(',')}→${g.fields.join(', ')}`);
      if (parts.length) lines.push(`  variants (${e.variantRules.validator}, GHL error-level): ${parts.join(' | ')}`);
      const warns = [...new Set(Object.values(v).flatMap((s) => s.warning ?? []))];
      if (warns.length) lines.push(`  soft (GHL warning-level, ${warns.length}): ${warns.slice(0, 12).join(', ')}${warns.length > 12 ? ' …' : ''}`);
    }
    // Availability gate (catalog `gate`). Listed in the registry ≠ usable on this location. Say
    // it before the IR line so an agent does not promise an action the client cannot see.
    if (e.gate) {
      const g = e.gate;
      const scope = g.kind === 'registry'
        ? [g.onlyStaging && 'staging only', g.locationIds?.length && `${g.locationIds.length} allowlisted location(s)`, g.companyIds?.length && `${g.companyIds.length} allowlisted company(ies)`].filter(Boolean).join(', ')
        : g.note;
      lines.push(`  ⛔ gate (${g.kind}): ${scope}${g.source ? ` — ${g.source}` : ''}`);
      if (g.unsupportedInside) {
        const u = g.unsupportedInside;
        lines.push(`  inside a ${e.type} body, NOT allowed: actions ${u.actions.join(', ')}; wait types ${u.waitTypes.join(', ')}`);
      }
    }
    // Enforcement (catalog `enforcement`): GHL's own guards the ENGINE now refuses builds on.
    if (e.enforcement?.throw?.length) lines.push(`  enforced: ${e.enforcement.throw.length} required-field rule(s) — the build REFUSES a step GHL would flag (corpus-replayed; see enforcement.throw[])`);
    if (flags.length) lines.push(`  flags: ${flags.join('; ')}`);
    if (e.example) lines.push(`  example: ${e.example}`);
    lines.push(`  IR: { ref, kind: ${IR_KIND[e.type] ?? 'action'}, type: ${e.type}, name, attributes: { … } }`);
  }
  return lines.join('\n');
}

export function summary(d) {
  const steps = Object.values(d.steps);
  const byTier = (t) => steps.filter((s) => s.confidence === t).length;
  const sections = {};
  for (const s of steps) sections[s.section ?? 'other'] = (sections[s.section ?? 'other'] ?? 0) + 1;
  return [
    `${d.stepCount} step types (${byTier('verified-live')} verified-live, ${byTier('bundle-derived')} bundle-derived, ${byTier('live-schema')} marketplace live-schema) · ${d.triggerCount} trigger types`,
    `step sections: ${Object.entries(sections).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join('  ')}`,
    `search: node scripts/query-catalog-cli.mjs <term>   full index: references/capabilities.md`,
  ].join('\n');
}

export function renderMarkdown(d) {
  const steps = Object.values(d.steps);
  const trigs = Object.values(d.triggers);
  const native = steps.filter((s) => s.confidence !== 'live-schema');
  const market = steps.filter((s) => s.confidence === 'live-schema');
  const out = [];
  out.push('# Capabilities index — every step & trigger the engine can build');
  out.push('');
  out.push('> GENERATED from `engine/catalog.data.json` — do not hand-edit.');
  out.push('> Regenerate: `node scripts/query-catalog-cli.mjs --md > references/capabilities.md`');
  out.push('> Look one type up (full shape card): `node scripts/query-catalog-cli.mjs <term>`');
  out.push('');
  out.push(`**${d.stepCount} step types / ${d.triggerCount} trigger types.** ` +
    'This index — not your recall of "what GHL supports" — is the capability truth. ' +
    'NEVER tell the user a step or trigger "isn\'t supported", and never substitute a ' +
    'webhook/custom-code workaround for a native action, without searching here first.');
  out.push('');
  if (d.stepCapabilities?.isDisabled) {
    out.push('**Native switch-off (actions):** set IR `disabled: true` to emit top-level ' +
      '`advanceCanvasMeta.isDisabled: true`, the same flag as GHL\'s ⏸ button. It keeps the step ' +
      'config, and at runtime the action is skipped (log status `skipped`, "This Action is disabled."). ' +
      '🔴 **A disabled WAIT still waits**: GHL stores the flag and ignores it. The ⏸ button is not offered on ' +
      'wait, goto, drip, goal, loop, condition roots and multi-path containers, but the advanced canvas\'s ⇧D DOES ' +
      'disable a goto and a single-path wait (live 2026-09-29; ⇧E is the re-enable key). To take a wait out, delete it.');
    out.push('');
  }
  out.push('Legend: ✅ verified-live (round-tripped against a live account) · ◐ bundle-derived · ▫ live-schema (marketplace) · ⚑ recon-fields (field structure captured; not yet commit-verified).');
  out.push('');
  out.push('## Native steps — by section (with authorable attribute keys)');
  const bySection = {};
  for (const s of native) (bySection[s.section ?? 'other'] ??= []).push(s);
  for (const [sec, list] of Object.entries(bySection).sort()) {
    out.push('', `### ${sec}`);
    for (const s of list.sort((a, b) => a.type.localeCompare(b.type))) {
      const bits = [];
      if (s.attrKeys?.length) {
        // The card carries the full list; the index stays scannable. `wait` has 57.
        const shown = s.attrKeys.slice(0, 12);
        const more = s.attrKeys.length - shown.length;
        bits.push(`attrs: \`${shown.join('\`, \`')}\`${more > 0 ? ` +${more} more (see card)` : ''}`);
      }
      if (s.isMultipathContainer) bits.push(`container → IR kind \`${IR_KIND[s.type] ?? s.type}\``);
      if (s.premium) bits.push('premium');
      // docNote surfaces a step-side CATALOG_CORRECTIONS entry (required-fields.mjs) — see
      // conversationai_objective's proceedIfNotMet polarity note. Mirrors the trigger-side
      // docNote below. `note` is the same kind of author-facing evidence text on the four
      // entries that predate the docNote convention (conversationai_end/continue/
      // services_booking/transfer_bot) — rendered here too, falling back only when docNote
      // is absent, since no entry currently carries both. Keeps this doc GENERATED rather
      // than hand-edited, so the sync check stays meaningful.
      const noteText = s.docNote ?? s.note;
      const note = noteText ? `. ${noteText}` : '';
      out.push(`- ${TIER_MARK[s.confidence]} \`${s.type}\`${bits.length ? ' — ' + bits.join('; ') : ''}${note}`);
    }
  }
  out.push('', '## Containers / control flow (IR node kinds)', '');
  out.push('| IR kind | step type | shape |');
  out.push('|---|---|---|');
  out.push('| `if_else` | `if_else` | N≥2 branches, one optional `else: true` |');
  out.push('| `split` | `workflow_split` | up to 10 paths by mode: `even`, `weighted` (weights 0–100, one decimal) or `random`; conditional mode refused (`SPLIT_MODE_UNPROVEN`) |');
  out.push('| `router` | `router` (condition-node root + branch lanes) | up to 10 branches, at most one fallback, each custom branch one complete condition; no goto or goal inside a branch; nests up to 10 deep |');
  out.push('| `loop` | `loop` | `loopOver` `list` (one `{{expression}}` that resolves to a list) or `range` (500 numbers at most, `{{loopCounter}}` in range only); steps to repeat under `body`; an empty body is refused when you author it (build, or an edit that adds or empties a loop: `loop-body-empty`); a stored empty loop that the edit does not touch warns |');
  out.push('| `ab_test` | `workflow_ab_test` | A/B container: 2–10 paths; event goal metric, one of 11 goals (`email_event`, `link_click`, `appointment_status`, `form_submission`, `payment_received`, `invoice_paid`, `review_request_clicked`, `document_status`, `task_status`, `add_contact_tag`, `remove_contact_tag`), each with its reference (e.g. `form_submission` + `formIds`; `email_event` + `stepIds`; `invoice_paid` + `invoiceStepIds` and `invoiceStatuses`); `user_replied` and the contact-condition metric are refused; endCondition `contacts`, `conversions` or `date`; afterEnd `route_to_winner` or `keep_splitting`; paths and metric lock once contacts enter (source-derived) |');
  out.push('| `ai_decision` | `workflow_ai_decision_maker` | Default + N LLM branches |');
  out.push('| `ai_intent` | `workflow_ai_intent_detection` | fixed Positive / Negative / None (`branches[].name`), `inputText` |');
  out.push('| `wait` | `wait` | plain wait, or multipath on outcomes |');
  out.push('| `goto` | `goto` | must be last node in its branch |');
  out.push('| `onFound`/`onNotFound` | `find_contact`, `find_opportunity`, `lc_merge_contact` | pre-set 2-branch finders |');
  out.push('| `onBooked`/`onNotBooked` | `conversationai_book_appointment` | flow-builder 2-branch booking (Booked/Not-booked) |');
  out.push('| `branches`/`default` | `conversationai_ai_splitter` | flow-builder LLM router: named branches + "No condition met" fallback |');
  out.push('| `branches`/`default`/`onTimeout` | `conversation_ai` | the AI asks in a chat, and the answer picks a way: `branches: [{name, condition, then}]`, `default` = "No Condition Met", `onTimeout` = "Time Out". The last step of its list |');
  out.push('| `branches`/`onTimeout` | `live_chat_interactive_messenger` (`marketplace: true`) | question with 1–5 buttons in the live chat: one branch per button + Timeout |');
  out.push('', '## Marketplace steps (▫ live-schema — build fine, RUN only if the app is installed)', '');
  out.push(market.map((s) => `\`${s.type}\``).sort().join(', '));
  out.push('', '## Triggers — by category (with filterable fields)');
  const byCat = {};
  for (const t of trigs) (byCat[t.category ?? 'other'] ??= []).push(t);
  for (const [cat, list] of Object.entries(byCat).sort()) {
    out.push('', `### ${cat}`);
    for (const t of list.sort((a, b) => a.type.localeCompare(b.type))) {
      const rows = (t.filterRows ?? []).map((r) => `${r.label} (\`${r.value}\`)`).join(', ')
        || (t.schemaFilters ?? []).map((r) => `${r.title} (\`${r.field}\`)`).join(', ');
      // docNote surfaces a trigger-side TRIGGER_CORRECTIONS entry (required-fields.mjs) — see
      // conv_ai_autonomous_trigger's operator note. Keeps this doc GENERATED rather than
      // hand-edited, so the sync check below stays meaningful.
      const old = olderKindOf(t.type), note = (t.docNote ? `. ${t.docNote}` : '') + (old ? `. 🔴 Not the older \`${old}\`: HighLevel stores it, and the workflow with it can be published, but a new visit did not start it (live 2026-12-30); the build warns with OLD_START` : '');
      out.push(`- ${TIER_MARK[t.confidence] ?? ''} \`${t.type}\` (${masterTypeLabel(t)})${rows ? ' — filters: ' + rows : ''}${note}`);
    }
  }
  out.push('');
  return out.join('\n');
}
