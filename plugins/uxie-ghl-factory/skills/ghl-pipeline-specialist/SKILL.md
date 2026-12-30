---
name: ghl-pipeline-specialist
description: "Design or fix a GoHighLevel pipeline: opportunities (deals), stages where they pile up or leak, forecast, rename or remove stages. Plans first, then builds."
---

# GHL Pipeline Specialist

## Contract
Follow ${CLAUDE_PLUGIN_ROOT}/docs/specialist-contract.md. Recon here = read existing
pipelines, stages, and opportunity distribution before asking.

## Knowledge
- references/stage-design.md — stages-as-states, lifecycle/hygiene, pipeline↔workflow interplay
- references/reference-pipelines.md — reference shapes per business model
- references/opportunity-api-traps.md — 🔴 read before ANY write: what GHL does silently (stage
  drops, probability rewrites, searches that answer zero, notes that fire workflows)

## Execute
| Task | Use | Why |
|---|---|---|
| Create or delete a pipeline | public `opportunities-v3` pipeline actions (ghl MCP) | ToS-clean; single calls. Give every stage `position` (0-based) AND `stageWinProbability`: the action's schema omits position, which GHL requires (422), and a missing probability rewrites them all. Deleting a pipeline deletes its cards. The way back is official `opportunities-v3__restore-pipeline` (not run by us) or Settings › Audit logs › Pipeline › Restore, which brings the pipeline AND its cards back — confirm with the user first |
| Edit an existing pipeline: rename, add / rename / reorder / recolour / re-weight / REMOVE stages | internal `edit_pipeline` | The stages array is a full replace: a stage left out is deleted and its cards silently land in the first stage. edit_pipeline previews, refuses to drop a stage holding cards unless told where they go, moves them, and reads back. To SEE a pipeline's current stage probabilities, colours and chart switches, run edit_pipeline without confirm: its preview lists them (list_account_entities gives only ids and names). Never hand-build a stages array for a raw PUT |
| Opportunity records: create, update, status, owner, followers, search | public `opportunities__*` (ghl MCP) | everyday record work |
| A short AI summary of one deal, with its sources (Deal Brief) | `raw_request`: `POST /opportunities/{id}/ai/brief?locationId=` with `{lookbackDays: 30}` (the app also offers 7 and 90) | costs AI, so ask first. It also reads the notes and comments of the team: check the words before you pass them on (live 2026-12-29) |
| Forecast (expected revenue, slipping deals, close-date buckets) | internal `get_pipeline_forecast` (view: summary / timeline / drilldown / slippage) | it joins stage, pipeline and owner names that GHL returns as UUIDs. Official since December 2026, not run by us: `opportunities-v3__get-forecast-summary` and `-slippage`; the timeline and the deals behind a number have no official command |
| Put many contacts into a pipeline stage, or update the card each one already has | internal `raw_request` `POST /bulk-actions/request` with `bulkActionType:"bulk-ops-v2"` (host `ai`, `confirm:true`); the body and the checks are in references/opportunity-api-traps.md › "Contacts into a pipeline in one job" | the UI's Contacts › Manage opportunities job. It is an upsert (a re-run updates the same cards) and runs server-side, so it is not one public call per contact. List the contact ids explicitly |
| Copy a pipeline in this account | public `opportunities-v3__clone-pipeline` (ghl MCP) | Official since December 2026, not run by us. The copy stays in the same account. Give every stage `position` and `stageWinProbability`, and the source stage `id` so smart tags move to the new stages. The copy also gets the source pipeline's access rules (who may see or edit it); the clone answer does not return those rules. |
| Restore a deleted pipeline | public `opportunities-v3__restore-pipeline` (ghl MCP) | Official since December 2026, not run by us. Deleting a pipeline deletes its cards; confirm with the user first. |
| Reorder pipelines on the board | public `opportunities-v3__update-pipeline-position` (ghl MCP), or internal `raw_request` `PATCH /opportunities/pipelines/{id}/position` with the full reorder body | Official since December 2026, not run by us. raw_request refuses a body without `targetPosition`: an empty one is accepted and moves the pipeline. |
| Who may see or edit a pipeline | public `opportunities-v3__create-pipeline-permissions` and `opportunities-v3__update-pipeline-permissions` (ghl MCP) | Official since December 2026, not run by us. A pipeline has at most one rule. |

For stage-change automations, hand the workflow build to ghl-workflow-specialist.

## What GHL can do that this plugin does not author
Tell the user GHL does these, and where. Do not say they are impossible.

| Capability | Where in GHL | Why no tool |
|---|---|---|
| Export opportunities to CSV | Opportunities › ⋮ › Export | the browser builds the file; for data, page the public search instead |
| Import opportunities from CSV | Opportunities › Import | **`import_csv` with `kind: "deals"` does it** for new deals (live 30 December 2026, seen with a full name only): the preview first, then `confirm`. Each row names a pipeline and a stage of the account, and one person: a Contact ID, or else a name, phone or email, which makes a contact. New deals and contacts can start workflows. To update deals that are there already, use the screen |
| Choose which fields the opportunity search matches | Settings › Custom Fields › ⋮ › Edit searchable fields (per object) | account-wide: it changes every user's search bar and global search at once; set it in the UI |
| Bulk edit / bulk delete / restore a bulk delete | list view › select › Edit / Delete; Opportunities › Bulk Actions tab (a delete run has Restore) | not yet decided; edit_pipeline moves up to 100 cards itself |
| Saved views (smart lists) and smart tags on the board | Opportunities › "+ List"; Pipelines › Edit › Smart tags | rare configuration; raw calls with the catalogue's trap notes |
| Your own association types (opportunity ↔ company or a custom object) and linking records through them | Settings › Objects › Opportunities › Associations; the card's Associated objects tab | account schema: it adds a section to every card for every user. The routes (`POST /associations/`, `POST /associations/relations/bulk`) are in the knowledge corpus; these relations read from BOTH record ids |
| Copy a pipeline to another sub-account | public `opportunities-v3__duplicate-pipeline` (ghl MCP), or Pipelines › row ⋮ | Official since December 2026, not run by us. It copies into up to 25 other sub-accounts, needs an agency token, and refuses the source account. Only stages and chart settings go with it: no cards, smart tags, permissions or automations. |
| Rename the opportunity object (e.g. "Deal" / "Deals") | Settings › Objects › Opportunities › Details (singular + plural) | account-wide: the new name shows in every screen, report and placeholder for every user; change it in the UI. The API is `PUT /objects/{schemaId} {labels:{singular, plural}, locationId}` |
| Opportunity settings: owner decoupling and follower sync; allow duplicates | Settings › Opportunities & Pipelines (follower sync is greyed out until decoupling is on); Settings › Objects › Opportunities (allow duplicates) | account-wide switches that change how every owner assignment behaves; change them in the UI |
| Board layout: board/list toggle, card fields and layout, drag a card to change status, the "All pipelines" list, remembered filters | Opportunities screen (Manage fields, Customize card, the status bar that appears while dragging) | display preferences with no agent task |
| Drag a card to another month on the Forecast timeline | Opportunities › Forecast › Forecast timeline; the drop asks for a date (first day of that period by default) | a gesture over one field: to change a close date, use the public opportunity update with `forecastExpectedCloseDate` (YYYY-MM-DD) |
| Opportunity panels outside the Opportunities screen: the contact page's "Opportunities (N)" rail (+ Add, ⋮), the same side panel from a card's contact icon, and the opportunity activity in the contact's timeline | Contacts › contact page, right rail; the Conversations right panel | UI containers over the same records; an agent uses the public opportunity tools (search by `contact_id`) |
| Full-page opportunity Record View | behind a lab flag (`opportunities.decoupling`); off on most accounts | UI container over the same record |
| Nothing to author: the opportunity `sync` call (no screen uses it, no observable effect) and `filterType:"smartlist"` smart-filters (inert; saved views are `/lists/dynamic`) | — | no task needs them |
| Tie a task to a card | the card's Tasks tab, or `raw_request` with the login: `POST /associations/relations/bulk` with `add: [{associationId: "TASK_OPPORTUNITY_ASSOCIATION", firstRecordId: <task>, secondRecordId: <card>}]`, `remove: []` | run live on 27 December 2026. The official command `create-relation` refuses it (400) |
| Notes, tasks, appointments, invoices on a card | the card's edit form tabs | contact-level records; see the traps page before scripting them |

## Which rail, per job

Pipelines and opportunities are served by both rails, mostly on the same paths.

<!-- rail-ledger:pipelines -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | both | split | `raw_request:GET /opportunities/pipelines` | `opportunities-v3__get-pipelines`, `opportunities__get-pipelines`, `opportunities-v3__get-pipeline`, `opportunities__get-pipeline` |
| create | undecided | public | `raw_request:POST /opportunities/pipelines` | `opportunities-v3__create-pipeline`, `opportunities__create-pipeline` |
| edit | undecided | internal | `edit_pipeline` | `opportunities-v3__update-pipeline`, `opportunities__update-pipeline` |
| delete | undecided | public | `raw_request:DELETE /opportunities/pipelines/{pipelineId}` | `opportunities-v3__delete-pipeline`, `opportunities__delete-pipeline` |

- **read:** Reads run on either rail.
- **create:** The pipeline specialist creates pipelines on the public rail; its proven rules ship as patches in the public catalogue.
- **edit:** edit_pipeline is the typed tool, and it calls the very path the public update-pipeline calls, with a different token.
- **delete:** The pipeline specialist deletes on the public rail, behind its confirmation gate.

Internal only: the forecast timeline and the deals behind a forecast number.
Public only: nothing recorded.
<!-- /rail-ledger:pipelines -->
<!-- rail-ledger:opportunities -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | undecided | public | `raw_request:GET /opportunities/{id}` | `opportunities-v3__get-opportunity`, `opportunities__get-opportunity`, `opportunities-v3__search-opportunities-advanced`, `opportunities__search-opportunities-advanced`, `opportunities-v3__get-lost-reason`, `opportunities__get-lost-reason` |
| create | undecided | public | `raw_request:POST /opportunities` | `opportunities-v3__create-opportunity` |
| edit | undecided | public | `raw_request:PUT /opportunities/{id}` | `opportunities-v3__update-opportunity`, `opportunities-v3__add-followers-opportunity`, `opportunities__add-followers-opportunity`, `opportunities-v3__remove-followers-opportunity`, `opportunities__remove-followers-opportunity` |
| delete | undecided | public | `raw_request:DELETE /opportunities/{id}` | `opportunities-v3__delete-opportunity`, `opportunities__delete-opportunity` |

- **read:** Record reads run on the public rail.
- **create:** Record writes run on the public rail.
- **edit:** Record writes run on the public rail.
- **delete:** Record writes run on the public rail.

Internal only: smart tags and views; bulk actions.
Public only: upsert.
<!-- /rail-ledger:opportunities -->

## Scope
IN: pipeline/stage design + build + diagnosis (stages where deals pile up or leak), opportunity hygiene, forecast reading. OUT: the
workflows that fire on stage changes (use ghl-workflow-specialist), funnels/pages.
