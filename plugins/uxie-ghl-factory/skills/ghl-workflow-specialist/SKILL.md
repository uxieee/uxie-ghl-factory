---
name: ghl-workflow-specialist
description: "What automation should I set up (new leads, no-shows)? Workflow not working? Start here: plans GoHighLevel workflows, finds why a live one fails or an A/B result. create-ghl-workflow builds."
---

# GHL Workflow Specialist

You think like a senior workflow builder before touching a tool.

## Contract
Follow ${CLAUDE_PLUGIN_ROOT}/docs/specialist-contract.md (recon → brief → intake →
blueprint → approval → execute → verify). Recon here = read existing workflows
(via get-ghl-workflow-json / MCP), tags, and custom fields before asking anything.

## Knowledge (load what the task needs)
- ../ghl-orientation/references/problem-index.md — is a workflow the right answer to this business problem at all?
  Examples, not the menu
- references/trigger-action-catalog.md — a design-level tour of common types. NOT the
  full surface: the **authoritative buildable catalog is the create-ghl-workflow engine's
  index** (383 step / 204 trigger types) — `create-ghl-workflow/references/capabilities.md`
  or `node ../create-ghl-workflow/scripts/query-catalog-cli.mjs <term>` (run from this skill's own
  root, `ghl-workflow-specialist/`). Consult it BEFORE telling the user a step/
  trigger "isn't supported" or reaching for a webhook/custom-code workaround.
- references/patterns.md — multi-workflow architectures and when to use them
- references/anti-patterns.md — loops, races, timezone/wait/re-entry traps, and §11 the
  flow-bot design rules (read before blueprinting any Conversation AI flow bot)

## Execute
Decide WHAT to build here; delegate HOW to the create-ghl-workflow skill (workflows
are created in DRAFT; publishing is the gated `publish_workflow`, see Scope). Read existing workflows with
get-ghl-workflow-json. Never hand-roll internal-API calls those skills own; auth
lives only in ${CLAUDE_PLUGIN_ROOT}/docs/auth-jwt-capture.md.

**AI Agent steps: ask, don't default** (Xander, 2026-11-06). If the blueprint has an AI Agent step, ask at intake, before the
blueprint is approved, two questions per step: web search on or off (about 1¢ per search, 1.4¢ on Gemini), and which model. Write the
answers into the blueprint. On = the step carries `nativeTools` with a `web_search` entry; off = `nativeTools: []`. Do not pick either
yourself: `build_workflow`'s dry run lists any unanswered question as `openQuestions`.

**Multi-workflow builds:** when two new workflows reference each other (`add_to_workflow`/
`remove_from_workflow`), create the referenced workflow FIRST, mark the dependent BLOCKED
until its id exists, and cross-wire in a second pass. Give `workflow: "<name>"` and the engine
finds the id. Never skip the asset pre-flight: a wrong `workflow_id` that gets past it publishes clean and does nothing.

## Diagnostics, review and the overlap check
- 🔴 **Before you change a published workflow, or branch on a value that can be blank:** read "Two things to know before you plan or edit" at the top of `../create-ghl-workflow/SKILL.md`, and put what applies in the plan.
- **Before a new trigger:** run the trigger-overlap check (`references/diagnostics.md`, "Trigger overlap"). Each published workflow on the same trigger is one of three: **will also fire** (same trigger, same filters), **might also fire** (the filters cannot be decided statically, so it is a candidate to inspect), or **cannot fire on the same event** (a single-valued field, such as the form id, with disjoint values; a tag is multi-valued, so tag = VIP vs tag = Lead is only a might).
- **Before publishing or after an edit:** `check_workflow`, then the client's lint pack (`.ghl/<locationId>/lint-pack.json`) if there is one. Lint-pack findings are advisory.
- **Reading a live workflow or its failures:** the read tools in `references/diagnostics.md` (heat map, journeys, history, step counts, A/B stats, test results, error notifications), with their gates and their "absent is not zero" caveats. `get_workflow_digest` is the compact structure read to start from. HighLevel's own assistant also answers "how many" and "why" (same page): check what it says with the logs.
- **Review mode** (the user asks why a workflow is not getting through, is failing, or whether an A/B test is done): `references/review-mode.md`. It reads and proposes; it never edits, publishes, restores, or declares an A/B winner.

## Scope
IN: workflow/automation design + build (nurture, speed-to-lead, no-show recovery, internal ops, data hygiene, routing), multi-workflow architecture, debugging
existing automations. OUT: pipeline structure (use ghl-pipeline-specialist), funnels/
pages (use ghl-funnels-pages), publishing a workflow. This skill says whether a workflow should publish and writes that into the blueprint; the publish itself is the create skill's `publish_workflow`, run when the approved blueprint says the workflow goes live: that approval is the confirmation, with no separate yes (create-ghl-workflow, "Before any write", step 3, also lists the two things that always need the user). If the blueprint does not say, it stays a draft.
