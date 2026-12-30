# Authoring the IR

Everything the compiler accepts when you build a workflow: the IR shape, workflow settings,
sticky notes, object-based workflows, step outputs, the loud-failure contract, inbound-webhook
sample payloads, and custom code.

Read `SKILL.md` first — the gates and the one rule live there, not here.

## Authoring the IR

Write intent, using **human names** — the resolver turns them into IDs:
pipelines/stages, calendars, users, forms, surveys, custom fields, AI agents — and (2026-08-22)
**workflows** (`add_to_workflow: { workflow: "name" }`), **custom values**
(`update_custom_value: { customValue: "name or key" }`), **membership offers**
(`membership_grant_offer: { offer: "title" }`), **trigger links** + **course products/offers in
trigger filters** (`{ field: link.id | membership.product.id | offer.id, value: "name" }`).
A name that two things have is refused, and nothing is written: the answer lists each with its id, status, folder and last change. Ask which one is
meant, then write that id in the place of the name. Name the pipeline beside a stage: `New` often stands in more than one.
Plus **template library** (`email: { template: "name" }` → email-builder id + `templatesource`;
`sms`/WhatsApp/DM family the same from the SMS/WA library), **phone numbers by TITLE**
(`settings.senderAddress.from_number: "Main Line"` → its E.164), and trigger-filter values
for `workflow.id`, `payment.global_product_ids` (store products) and `twoStepOrderForm.funnelId`.
An unresolvable name ABORTS with `Missing account dependencies` before any write.

```yaml
name: "VIP nurture"
triggers:
  - { ref: t1, type: contact_tag, name: "VIP added",
      filters: [ { field: tagsAdded, value: "VIP" } ] }   # lean filter → engine expands
graph:
  - { ref: a, kind: action, type: add_contact_tag, name: "Tag welcomed",
      attributes: { tags: ["welcomed"] } }                # new tags auto-created
  - { ref: o, kind: action, type: create_opportunity, name: "Open deal",
      attributes: { name: "Deal", pipeline: "Sales", stage: "New Lead", status: open } }  # names → IDs
  - ref: b
    kind: if_else
    name: "High value?"
    branches:
      - { ref: y, name: "Yes", conditions: [ { conditionType: contact_detail, tag: high-value } ], then: [ ... ] }   # simple TAG intent — compiler normalizes the shape
      - { ref: n, name: "No", else: true, then: [ ... ] }
```

> **Trigger tag value = STRING; if/else tag value = ARRAY.** These are different schemas
> that share the `index-of-true` operator — do not copy one into the other. A trigger
> condition written as `value: ["VIP"]` saves, reads back `active: true`, and survives a
> draft→publish cycle, but GHL's tag-event dispatcher never subscribes, so the workflow
> silently NEVER FIRES. The compiler now unwraps a single-element array for
> `index-of-true`/`index-of-false` on trigger filters; author `value: "VIP"` anyway.
> One tag per filter row — a multi-tag array is rejected (`FILTER_VALUE`).
> This applies to every trigger tag row: `tagsAdded`, `tagsRemoved`, and `contact.tags`
> on `appointment` / `note_add` / `customer_reply` / `opportunity_decay` / `affiliate_*`.

**if_else condition authoring — write SIMPLE intent; the compiler normalizes the exact
GHL shape per type (a hand-crafted shape compiles clean but MATCHES WRONGLY at runtime):**

| Intent | Author as | Compiler emits |
|---|---|---|
| Has tag | `{ conditionType: contact_detail, tag: "vip" }` | `conditionSubType: tags` (plural), `conditionOperator: index-of-true`, `conditionValue: ["vip"]` (**array** — contrast the TRIGGER note below) |
| Does NOT have tag | `{ conditionType: contact_detail, tag: "vip", not: true }` | …`conditionOperator: index-of-false` |
| ANY ONE of several conditions | `op: "or"` on the branch, beside `conditions` | the segment's `operator: or`; without `op` ALL must be true |
| Opportunity in stage | `{ conditionType: opportunities, stage: "<id or name>" }` | `conditionSubType: pipelineStageId`, `conditionOperator: ==`, `conditionValue: "<stageId>"` (string; a name → id in resolve) |
| Custom field (text) | `{ conditionType: contact_detail, conditionSubType: "<fieldId>", conditionValue: "X" }` | `conditionOperator: contain`, value **lowercased** |
| Custom field (number/date) | …add `conditionOperator: "=="` | `conditionOperator: ==` (no lowercasing) |
| Trigger identity | `{ conditionType: trigger, conditionValue: "<triggerId>" }` | `conditionOperator: ==` |
| Attribution (UTM source etc.) | `{ conditionType: contact_detail, conditionSubType: "first_attribution:utmSource", conditionOperator: "==", conditionValue: "google" }` — 28 leaves: `first_attribution:`/`last_attribution:` × campaign/campaignId/medium/mediumId/utmSource/utmMedium/utmContent/utmTerm/utmCampaign/utmKeyword/utmMatchtype/sessionSource/adGroupId/adId (string operators) | as authored + `__customFieldType__: "standard"` (live-captured 2026-08-22) |
| Appointment was rescheduled | `{ conditionType: appointment, conditionSubType: appointmentRescheduled, conditionOperator: is, conditionValue: "true" }` | as authored (`conditionValue` is the STRING `"true"`, not a boolean) |
| Appointment start date, RELATIVE | `{ conditionType: appointment, conditionSubType: startTime, conditionOperator: "!=", conditionValue: "2", conditionValueOperator: inTheNext, conditionValueUnit: days }` | as authored + `__customFieldType__: "standard"` (see below) |
| Rental start date, RELATIVE | `{ conditionType: rental_booking, conditionSubType: startTime, conditionOperator: "==", conditionValue: "10", conditionValueOperator: inTheNext, conditionValueUnit: days }`, in a workflow that starts by `rental_booking` | as authored. Live 2026-12-30: a rental in 5 days took this way, one in 20 days took the else |

**`if_else` DOES support relative dates — the comparator is NOT in `conditionOperator`.**
This is the single easiest thing to misread in the whole condition model. `conditionOperator`
carries only the Is/Is-not half (`==` / `!=`), so a reader sees a plain `!=` and concludes
there is no relative support. The comparator lives in **two extra fields**:

```
conditionValueOperator : inTheNext     <- the actual comparator
conditionValueUnit     : days
conditionValue         : "2"           <- a STRING, not a number
```

In the UI the control only appears **after** an operator (Is / Is not) is selected, which is
the other half of why it reads as unsupported.

**Comparator vocabulary — all 11 LIVE-PROVEN on `appointment`/`startTime` (2026-07-19).**
Method: one probe workflow with a branch per comparator, then read what the BUILDER
RENDERS. A value the builder cannot resolve renders no label, so a correct human label is
proof the value is the canonical one.

| stored `conditionValueOperator` | builder renders | value it takes |
|---|---|---|
| `today` / `tomorrow` / `yesterday` | "is today" / "is tomorrow" / "is yesterday" | **none** — omit `conditionValue` |
| `on` | `is On "2026-08-01"` | a date |
| `between` | `is between "2026-08-01"` | a date (range form NOT characterized) |
| `after` / `before` | `is After` / `is Before "2026-08-01"` | a date |
| `inTheNext` / `inTheLast` | `is In the Next` / `is In the Last "2"` | count (STRING) + `conditionValueUnit` |
| `afterDate` / `beforeDate` | `is After date` / `is Before date "2026-08-01"` | a date |

Run live on a contact DATE field: `today` is the date of the ACCOUNT, also when the workflow uses the contact's
time zone. `inTheLast` with 1 day means today and yesterday; with 2 days also the day before.

Two caveats that survive the proof:
- **`between` and `after` are NOT in the UI's dropdown** for this subtype, yet the backend
  accepts them and the builder renders them. Treat them as real-but-unofficial; `between`
  with a single date renders, but its range form was not worked out.
- Proven for `conditionSubType: startTime`; `today` and `inTheLast` also for a contact DATE field. `afterDate`/`beforeDate` also appear in the
  builder's legacy-condition migration path, which is **`contact_detail`-only** — do not
  assume the whole table transfers to other condition types unprobed.

⚠️ A neighbouring smart-list enum in the same bundle uses **single-letter** units (`d`, `w`,
`M`, `y`). That is a DIFFERENT vocabulary — the live workflow condition stores the full word
`"days"`. Do not cross them.

**Granularity contrast:** `if_else` relative dates only go down to **days**. The *wait* step
goes down to hours ("Until a scheduled date/time → Appointment → Before N hours"). If you
need sub-day appointment timing, it has to be a wait step, not a condition.

Ground truth for the shape: `engine/relative-date-condition.test.mjs` asserts the compiler
reproduces a live UI-built condition field-for-field (captured 2026-07-19, read-only).

**Reschedule detection — GHL has NO native "rescheduled" trigger or status.** The only way
to catch a reschedule is the two-part pattern: trigger on the `appointment` event with **no
status filter**, then gate with the `appointmentRescheduled` condition above. Verified live
2026-07-16. Don't hunt for a reschedule trigger — there isn't one.

Do NOT author `conditionSubType: tag` + `conditionOperator: contains` — that legacy shape
matches nothing and mis-routes tagged contacts to the None branch (the normalizer rewrites
it, but don't rely on that; use the `tag:` form).

⚠️ **Opportunity-stage: the type is PLURAL and the subType is camelCase** (live-confirmed
2026-07-16, workflow `08 Deposit Paid Handler`). `conditionType: opportunity` (singular) or
`conditionSubType: pipeline_stage_id` (snake_case) is a **silent** failure — it builds,
publishes and round-trips clean, but GHL can't map it back to a known field, so the branch
never evaluates and the builder shows a blank "Select" instead of the stage picker. The
compiler now canonicalizes the known aliases (`opportunity`, `opportunity_stage`,
`pipeline_stage_id`, lean-IR `field: pipeline_stage`) to `opportunities`/`pipelineStageId`,
and any remaining dead spelling hard-fails at compile with `COND_SHAPE` rather than being
saved. Don't lean on the aliases — author the `{ conditionType: opportunities, stage: … }`
form in the table above.

⚠️ **A condition on a value that is empty at run time takes the wrong branch, and GHL never says so.** Build, edit, repair and
publish refuse the forms below, and the refusal of an edit holds a ready `modifyStep` op for exactly that step.
- Step output: `conditionSubType: "N.<field>"`, with N of a step that runs before this one. A stored `math_operation` with no
  `stepIndex` is number 0: `"0.result"`. `custom_webhook` `1.status` needs `saveResponse: true` on that webhook.
- Custom value: `conditionSubType: "{{custom_values.<key>}}"`, with the braces.
- Inside a loop: `{ conditionType: custom_values, conditionSubType: "{{loopItem.<field>}}" }`, or `"{{loopCounter}}"` in a
  range loop. Outside the body of the loop both are empty.
- Active in a workflow: `workflow_contact` takes ONE workflow id as text, never a list.
- **Conditions inside a Wait step are not checked**: read those yourself.

⚠️ **Opportunity-stage conditions need an ASSOCIATED opportunity** (runtime-proven 2026-07-15).
An `opportunities`/`pipelineStageId` if_else evaluates against the opportunity associated with
the *workflow run*, not "any opp the contact has". If the contact didn't enter via an
opportunity trigger (`opportunity_created`, `pipeline_stage_updated`, …) and the path never ran
`find_opportunity` (Found) or `create_opportunity_strict`, the run has no associated opportunity and the condition
falls to None even when the stage id is correct — the same OPP_UNASSOCIATED rule the compiler
enforces for `update_opportunity`. A native `create_opportunity` on the path does NOT associate
its card (live 2026-09-25: the stage condition fell to None right after it). Enter via an opp
trigger, or find the card, before an opp-stage branch.

- **Node kinds** — a CLOSED set: `action` (any linear type), `wait`, `if_else` (N≥2 branches,
  one optional `else: true`), `split` (`workflow_split`, weighted/random), `ai_decision`
  (`workflow_ai_decision_maker`, Default + N branches), `ai_intent`
  (`workflow_ai_intent_detection`: `inputText` plus up to three FIXED branches named `positive`,
  `negative` and `none`, each `{name, then}`; an omitted one is an empty lane), `goto` (must be last in its
  branch), `raw` (you own the template end to end). Pre-set 2-branch finders
  (`find_contact`/`find_opportunity`/`lc_merge_contact`) use `onFound`/`onNotFound`.

  **Omitting `kind` is usually right** — the engine infers it from `type` (`if_else`,
  `workflow_split`, `ai_decision`, `workflow_ai_intent_detection` → `ai_intent`, `goto`) and everything else
  defaults to `action`.

  🔴 **Never write `kind: "step"`.** It is not a node kind, and it is the one wrong value you
  are most likely to reach for, because the CATALOGUE uses the same word differently: every
  one of the 385 step types in `catalog.data.json` carries `"kind": "step"` (and every trigger
  `"kind": "trigger"`) to mean *step rather than trigger*. That is catalogue taxonomy, not
  authoring vocabulary. Copying it onto a node used to produce a step with `nodeType`
  undefined, `attributes {}` and `next null` — a clean write, `errorCount 0`, and nothing at
  runtime — because every validator here is keyed on `kind`, so a value none of them recognise
  does not fail their checks, it skips them. Refused as `KIND_UNKNOWN` since 0.71.0; the
  refusal names this collision.
- **Conversation-AI flow-builder containers** (for `FLOW_BUILDER_BOT` flows — see
  the `ghl-conversation-ai` / `ghl-voice-ai` skill): `conversationai_book_appointment` uses scope
  keys `onBooked`/`onNotBooked`; `conversation_ai` (the AI asks in a chat, in an ordinary workflow) uses
  `branches: [{name, condition, then}]`, `default` and `onTimeout`, and it is the last step of its list; set `skipAction: false`
  when the person has already written in this chat. Seen live in the live chat; "No Condition Met" and "Time Out" did not run.
  A step without its ways that an older version made stays as it is: build it again; `conversationai_ai_splitter` uses `branches: [{name, then}]`
  + an optional `default: [...]` "No condition met" tail. The other 7 `conversationai_*`
  nodes are linear `action`s. Bind the flow to its agent by putting `convTriggerBotId: <its id or its name>`
  on the `conv_ai_trigger`, and set top-level `workflowType: "agent"` on the IR.
- **Ask Claude or Gemini in a step** (`workflow_ai_claude_action`, `workflow_ai_gemini_action`, `marketplace: true`; live 2026-12-28):
  `attributes: { model, reasoningEffort: 'low', promptText: '<question>', memoryKeyToggle: false, memoryKey: '', event: 'simple-prompt' }`.
  Take `model` from the default that the asset list of the location gives for this step
  (`GET /workflows-marketplace/location/{locationId}/assets`). A later step reads the answer with
  `{{workflow_ai_claude_action.1.response}}` (or `workflow_ai_gemini_action`; the number is the place of the step among the
  steps of its type; only number 1 ran). HighLevel charges each run of the step: one short question cost far below one cent in our test, and the
  log of the step names the price (`chargeMeta`). Tell the user before such a step meets many contacts. Not tried: the memory, a long text, other models.
- **A question with buttons in the live chat** (`live_chat_interactive_messenger`, `marketplace: true`): each button is a branch,
  `branches: [{name: "<words on the button>", then: [...]}]`, 1 to 5, and `onTimeout: [...]` for a visitor who does nothing.
  `buttonType: "open_url"` with a `url` only opens a page: steps under it never run, so none may stand there.
  `attributes`: `message`, `timeoutDuration` ("2", "5", "10" or "15" minutes). No wait step around it: it waits by itself.
- **A name in an id field becomes the id** (`pipelineId: "Sales"`; the table is NAMED_FIELDS in `engine/names-to-ids.mjs`), in a build,
  an added step and a `modifyStep`: pipeline, stage, calendar, user, workflow and agent. An id is never looked up. A name that nobody has,
  or that two objects have, is refused before any write, with names and ids. **A stage is looked up inside its pipeline only**: name both.
  In an If/Else condition write `conditionValue: "New", pipeline: "Sales"`.
- **Keys for a name** (CLOSED list, `engine/resolve.mjs` — everything else must already
  be a real ID), in a build and in the ops of an edit alike. Step intent keys: `pipeline`/`stage` (opportunity steps, and `stage` on an If/Else
  opportunities condition), `user` (assign_user, task-notification), `assignedTo` (task-notification), `calendar`
  (appointment_booking ONLY), `workflow` (add_to_workflow / remove_from_workflow → `workflow_id`),
  `customValue` (update_custom_value → `custom_value_id`), `offer` (membership grant/revoke), `template`
  (email, the sms family, proposals_estimates_send_document), a human custom-field NAME in
  update_contact_field / create_update_contact / find_contact `fields` (the row's `title` and `type` are filled in), or the label of
  a standard field (`First Name`) — contact fields only, and a name that two fields or two users have is refused with
  both keys (`contact.x`) or e-mails: write one of these, `agent` (voice_ai_outbound_call: a phone agent), `employee`
  (conversationai_* / update_conversation_ai_status: a chat bot), and `object` on a custom-object workflow. Trigger
  filter values naming a pipeline, stage, calendar, form, survey, user, trigger link, membership product,
  offer, workflow, product, funnel, Facebook page or document template are resolved too.
- **⚠️ NOT resolved and NOT checked — pass real IDs:** `conversationai_objective.contactField`, the ids in a goal
  or an A/B test, and custom-field ids inside trigger filter conditions. A
  `workflow_id` given as an id IS checked by the asset pre-flight: an id that does not exist on the location is refused
  (`ASSET_WORKFLOW_NOT_FOUND`, engine/asset-preflight.mjs), unless the pre-flight is skipped (`assetPreflight.skipped`) or `ignoreAssetErrors` is set.
  `{{custom_values.x}}` in text is not resolved but IS checked: the merge-tag lint refuses a key that is
  not one of this location's custom values (MERGE_TAG_UNKNOWN) when that list was fetched.
- **Inline emails:** put `attributes._template: { title, html, previewText }` on an
  `email` node — the orchestrator creates the template first and links it.
- **Trigger-less workflows:** `triggers: []` is legal — for workflows enrolled via
  `add_to_workflow` from another workflow. The build simply makes no trigger POSTs.
- **Attribute keys are validated** on verified-live types: an invented key (e.g.
  `message` instead of `body` on `sms`) fails compile with `ATTR_KEY` instead of
  saving a step that renders blank. Check the type's real keys with
  `node scripts/query-catalog-cli.mjs <type>`.

### Workflow settings (the Settings tab) — `settings:` at the top level of the IR

Every control the builder's Settings tab has, by its stored key. Omit a key and the engine
writes the UI's own default; an unknown key is REFUSED (`SETTINGS_KEY`) — it used to be
silently dropped.

```yaml
settings:
  allowMultiple: true                 # "Allow re-entry" — UI default ON (corpus 313/326)
  allowMultipleOpportunity: true      # "Allow multiple opportunities" — UI default ON
  stopOnResponse: false               # "Stop on response"
  autoMarkAsRead: false               # "Mark as read" (Conversations)
  timezone: account                   # account | contact — the ONLY two values; never an IANA zone
  window: { start: "08:00", end: "17:00", days: [1,2,3,4,5] }   # "Specific time" ON; null/omit = OFF
  senderAddress: { from_name: "Sarah", from_email: "sender@example.com", from_number: "+15551234567" }
  workflowNote: "Why this workflow exists"   # the Notes panel's workflow note (string → stored shape)
```

- `window.days` are weekday numbers, 0 = Sunday … 6 = Saturday; times are 24h `HH:mm`. The UI's
  defaults when the toggle is switched on are exactly `08:00`–`17:00`, Mon–Fri; the stored object
  also carries `condition: "when"` (the engine adds it).
- 🔴 What the window holds: SEND steps, not every step. GHL files it under the communication settings
  ("Allows messages to be sent…"). Measured 2026-09-28:
  - An `add_contact_tag` step enrolled outside the window ran at once.
  - An email step outside the window logged `wait_window_time` and went out when the window opened.
    Everything after it then ran straight away.
  Do not use the window to delay internal actions; use a wait step.
- 🔴 `allowMultiple` governs re-entry after the contact has LEFT. A second enrolment while the
  contact is still in the workflow is skipped (`active-already`) with either value, and it is not
  queued. Measured 2026-09-28: with `false`, a re-enrolment after finishing was skipped too; with
  `true`, it ran a second time. Appointment/invoice triggers and multiple opportunities bypass
  `false` (GHL's copy).
- `timezone` decides the zone that wait steps and the window read. Measured 2026-09-28: a
  specific-date wait at 19:45 with `account` held until 19:45 in the account's zone. With `contact`
  (a contact 8 h ahead), it resolved to 19:45 in the contact's zone, found it already past, and
  moved on at once.
- `senderAddress`: From name **requires** From email (GHL's `checkSenderAddress`); merge tags are
  allowed in both. Empty strings are dropped, as the UI does.
- Live-proven 2026-08-22 (GROM AU): the Settings tab's Save is the no-suffix `PUT /workflow/{loc}/{wid}`
  carrying these keys; `window` and `meta.statsView` round-trip exactly.
- Hatch: `skipSettingsCheck: true` in the build ctx turns the refusals into warnings.

### Sticky notes (the canvas note layer) — `stickyNotes:` at the top level of the IR

Sticky notes are a **separate resource** from the workflow document (the builder creates one the
moment it is placed); the engine creates them right after the workflow exists and reports
`sticky notes: N/N placed`.

```yaml
stickyNotes:
  - { content: "Why this workflow exists and who owns it", color: yellow, x: 320, y: 180 }
  - { content: "<p><b>Review</b> the SMS copy monthly</p>", color: blue, width: 400, height: 400 }
```

- `content` is HTML in the builder (bold/italic/lists/links/images); plain text is wrapped in `<p>`.
  Cap 5,000 chars. `color` is one of the 10 swatches `yellow, blue, green, orange, cyan, gray, teal,
  purple, fuchsia, rose`. Defaults 400×400 at the UI's first placement; minimum 150×80.
- Edit ops: `{ "op":"addStickyNote", "note":{…} }` and `{ "op":"updateStickyNote", "noteId":"<_id>",
  "note":{ color: green } }` (partial). Read them back with `export_workflow` (`stickyNotes[]`).
- Live-proven 2026-08-22: `POST /workflows/sticky-note?locationId=` (201) and
  `PATCH /workflows/sticky-note?_id=&locationId=` (200). Hatch: `skipStickyCheck`.
- **Action notes** (the node ⋯ → Notes popover) are a node key: `notes: ["Owner: Sarah", "Copy reviewed 2026-08"]` →
  `comments[]` on the step (`{id, userId, timestamp, comment}` newest-first), saved with the workflow.

### Object-based workflows (custom objects) — `object:` at the top level of the IR

```yaml
object: "CLAUDE Pet"        # schema label, plural, or key ('custom_objects.claude_pets' / 'claude_pets')
triggers:
  - { ref: t1, type: custom_object_created, name: "Record created" }
```

- Resolves against the location's object schemas (`/objects/`) → the create/save carry
  `customObjectType: "custom_objects.<key>"` top-level (live-proven 2026-08-22, canary 040a9a9e).
- **The picker offers only these actions in an object workflow** (the engine refuses others,
  `OBJECT_STEP`; hatch `skipObjectRules`): if/else, router, email, wait, update_custom_value, goto, the
  four formatters, math_operation, custom_code, add/remove(-all)_from_workflow, array_functions,
  drip, add_notes, and the three custom-object actions (create/update/clear — their own registry, always listed in an
  object workflow). Contact-centric steps (tags, opportunities, SMS…) are un-producible there.
- Object trigger filters are minted per schema field — author them as stored rows or leave `[]`.
- Every trigger of an object workflow carries `objectKey: "custom_objects.<key>"`, as the builder writes it; the
  engine stamps it on build and on edit (live-proven 2026-09-29).

**Company workflows** — top-level `workflowType: "business"`. The run belongs to the company record
(`contactId: "business_<company id>"` in logs). The catalogue is the company one (`workflowTypes=default,company`):
the four company-record steps (create / update / clear company or associated contact, `co_find_company_record`),
`associate_records`, and the company triggers `business_created` / `business_changed` (author them `marketplace: true`).
A company enters only by those triggers, by an `inbound_webhook` + `co_find_company_record`, or by
`add_associated_records_to_workflow` in a CONTACT workflow — there is no manual enrolment. Traps (all live-proven):
clearing a COMPANY field is accepted and not applied (the engine warns CLEAR_NOT_APPLIED; contact mode works);
`remove_associated_records_from_workflow` ends the record's runs in OTHER workflows too (REMOVE_ENDS_OTHER_RUNS);
`create_company_or_associated_contact` beside `business_created` is refused (a loop). Find company is authored as
`{type: "co_find_company_record", find: {filter_on?, filters: [{field: "business.name__TEXT", value}]}, onFound, onNotFound}`
and needs an `inbound_webhook` trigger; Not Found is a branch (the step logs `skipped`), not an error.

### The people of the team in a workflow — the exact keys

`<user id>` is the id of a user of the sub-account. In an `action` step pass these as `attributes`; "app" means
`marketplace: true` on the step. The keys are those that the app stores. All of these steps ran live on 2026-12-29 with one user, also the ones that take somebody away; for followers of a deal only "all out" ran, not `{users: […]}`.

| Step | `attributes` |
|---|---|
| `assign_user` | `{user_list: ["<user id>"], only_unassigned_contact: false, traffic_split: "equally"}`; the engine adds `traffic_weightage`, `traffic_index` and `total_index` empty |
| `remove_assigned_user` | `{}` |
| `assign_to_user_tool` (app) | `{user_list: ["<user id>"], only_unassigned_contact: false}` |
| `task-notification` | `{title, body, dueDate: 1, assignedTo: "<user id>"}`; `title` and `body` take merge tags |
| `internal-add-contact-followers` (app) | `{users: ["<user id>"]}` |
| `internal-remove-contact-followers` (app) | `{isRemoveAllOpportunityFollowers: true}` (all followers; the key has this name here too) |
| `internal-add-opportunity-owner` | `{user: "<user id>", onlyUnAssigned: false}` (one text, no list) |
| `internal-remove-opportunity-owner` | `{}` |
| `internal-add-opportunities-followers` | `{users: ["<user id>"]}` |
| `internal-remove-opportunities-followers` | `{isRemoveAllOpportunityFollowers: true}` or `{users: ["<user id>"]}` |
| `internal_comment_action` (app) | `{message_rich_text: "<p>Please look @<user name>[[uid:<user id>]]</p>"}`: the named user becomes a follower of the contact |

- The four `opportunity` steps need a deal in the run: a trigger of an opportunity, or a `create_opportunity_strict` or a
  `find_opportunity` before them in the same workflow.
- An If/Else on the task of step N: `conditionType: "task-notification"`, `conditionSubType: "1.title"`, `conditionOperator: "=="`.
- `{{user.first_name}}`, `{{user.last_name}}` and `{{user.name}}` name the owner of the contact, so they are empty without one.
- **Do not add the owner as a follower.** For a contact that skips the whole step, also for the other users in the list; for a deal only the owner is left out, without a word.
- `only_unassigned_contact: true` on a contact that has an owner changes nothing.

**A notice to the user that a contact field names** (`internal_notification`): the field is a custom field of the kind User
(`dataType: "USER"`), and the contact holds the id of a user in it. To make one, `locations-v3__create-custom-field` needs
`{name, dataType: "USER", model: "contact", userFieldConfig: {multiSelect: false}}`: this made the field live; without `userFieldConfig` HighLevel answers 400; `true` is for
several users, and this cannot change later. `manage_custom_field` makes text fields only. Write the field where a user id would stand:

```json
{ "kind": "action", "type": "internal_notification", "name": "Tell the account manager",
  "attributes": { "type": "notification", "notification": { "title": "New order", "body": "Please look at {{contact.first_name}}",
    "redirectPage": "contact", "userType": "user", "selectedUser": "{{contact.account_manager}}" } } }
```

- For `notification`, `selectedUser` is one text. For `email`, `sms` and `whatsapp` it is a list, with the merge tag as an entry.
- One merge tag and nothing else: two tags, or other words beside it, are an error in the editor.
- A User field of an opportunity, a business or a custom object, a value of an inbound webhook, and the output of an earlier step can stand there too, when it holds a user ID.
- `redirectPage`: `contact`, `conversation` or `opportunity`.
- **Ran live 2026-12-29** (`notification`, one normal user): the log said `success` and "resolved to" the name of the user. For a contact whose field was
  empty the step was `skipped` ("has no active user"). Nobody saw the notice itself. `email`, `sms` and `whatsapp` in this form were not tried.

### Step outputs — referencing what an earlier step PRODUCED

`{{custom_webhook.N.response.…}}`, `{{chatgpt.N.response}}`, `{{custom_code.N.output.<key>}}`,
`{{datetime_formatter.N.date}}`, `{{number_formatter.N.result}}`, `{{text_formatter.N.result}}`,
`{{math_operation.N.result}}`, `{{array_functions.N.result}}`, `{{ai_agent.N.response}}`,
`{{[task-notification].N.title}}` — and the same `N.field` as if/else conditionSubType under the
matching condition group. **`N` is the step's per-type `stepIndex`** (1-based, minted at
creation), NOT its position; the engine numbers producers automatically and warns when a
reference has no matching producer. Rules that bite:

- **`custom_webhook` outputs only exist when `saveResponse: true`** and a successful test
  request was saved (the drawer blocks Save on that) — the engine warns otherwise. Same idea
  for `custom_code` (fields = keys of its run-test `output`).
  ⚠ **`test_custom_webhook` runs that test and stores the sample.** build_workflow can write
  `saveResponse: true`. With that flag and no saved test, it warns that the drawer refuses Save.
  The test SENDS the request (a premium execution). The tool asks first. Do not run the test
  with raw_request. The test call itself does not store the sample; the tool writes it after a
  successful answer. The route and measured body are on the corpus card `30-types/steps/custom_webhook.md`.
- Outputs are offered from ANCESTOR steps only (never sibling branches).
- **In an edit, `N` is the number in the workflow, not in your insert.** Read it on the stored step (`stepIndex`).
  A new step gets the next free one of its type (the highest stored number or `meta.stepIndexCounter`, + 1), in the order
  of the list; use that number to read it from another new step. Write `stepIndex` on a new step only when you copy it from another workflow: then the references inside the
  copied piece follow their steps. Put such a piece in with one `steps` list: a text or an If/Else from an op of its own
  names the workflow's numbers. `STEP_NUMBER_UNCLEAR` names both steps when a number can mean two.
- ⚠ Deleting the highest-numbered step of a type REBASES GHL's counter — a later step of the
  same type reuses that `N`, and stale references silently rebind to it.
- `inboundWebhookRequest.<path>` (the inbound-webhook trigger's payload) and marketplace
  TRIGGER outputs carry **no `N`**; marketplace ACTION outputs are `{{<actionType>.N.<reference>}}`
  from the app's declared customVars.

### The engine fails LOUD rather than silently dropping intent

A build that reports success while doing nothing at runtime is the worst failure this tool
has — an operator only finds out when a real customer gets spammed or a lead sits in the
wrong stage. Every guard below exists because that happened on a live account (2026-07-16):

| Code | Fires when | The silent failure it replaces |
|---|---|---|
| `NODE_KEY` | An unknown node-level key, or a scope (`onFound`/`onEvent`/…) on a type with no container handler for it | The whole subtree was discarded; the build reported a clean round-trip for a fraction of the IR |
| `BRANCH_KEY` / `BRANCH_OP` | An if_else branch key other than `ref, name, conditions, then, else, op, assocGuaranteed`; or `op` not `and`/`or` | An unknown branch key was ignored: `operator: 'or'` built an AND branch |
| `NODE_DROPPED` | An authored node never reached the built payload (engine backstop) | As above — the authored-vs-compiled proof that round-trip verification never gave |
| `EMPTY_STEP` | A `wait` with no/partial duration, or an `update_opportunity` with nothing to update | `startAfter: {}` (the wait **did not pause** — 4 messages in 6 seconds) and `__customInputFields__: []` (a stage move that never moved) |
| `COND_SHAPE` | A dead opportunity-stage condition spelling | A branch that publishes clean and never evaluates |
| `COND_OUTPUT_INDEX` / `COND_OUTPUT_NOT_BEFORE` | An If/Else or Router condition reads `N.<field>`, and no step of that kind has number N, or step N never runs before it | The value is empty, so every contact takes the other branch |
| `COND_OUTPUT_NOT_SAVED` (warning) | A condition reads a `custom_webhook` that has no `saveResponse: true` | As above: live, every contact went to Else |
| `COND_CUSTOM_VALUE_KEY` | A `custom_values` condition names the key without `{{custom_values.…}}` (another merge tag there is a warning) | GHL compares the key itself as text |
| `COND_LOOP_FIELD` | `{{loopItem.…}}` or `{{loopCounter}}` outside the body of a loop, or in the other kind of loop | The value is empty |
| `COND_PLACEHOLDER` | A condition still holds a hole of a refusal's own advice: `<number>`, `<key>`, `<workflow id>`, `<field>` | It would save clean and never match. Write the real value |
| `STEP_NUMBER_REFS` | An edit changes the `stepIndex` of a step, and it is not clear which step the merge tags and conditions on that number mean | They would read another step, or nothing. A clear change moves every reference with it; a rename or an insert never changes a number |
| `COND_LIST_FOR_ONE` | A `workflow_contact` condition holds a list | The run stops with an error |
| `COND_VALUE` | A DND channel or an opportunity status that is in no list of the picker (`Call`, `SMS`, `Email`, `WhatsApp`, `FB`, `GMB`; `open`, `won`, `lost`, `abandoned`). Only other letters (`email`) are corrected, with a warning | The condition never matches |
| `IFELSE_VOCAB` | A field or an operator that the picker does not have (in a Router: a warning) | A condition that never matches |
| `FIND_FILTERS_MISPLACED` / `FIND_FILTERS_MISSING` | A finder with its filters in the wrong place, or `find_opportunity` with none and no `find: {matchAny: true}`; also a `modifyStep` that would empty them | A finder that takes ANY opportunity of the contact |
| `MERGE_MATCH_BY` | `lc_merge_contact` with a `match_by` that is not `email`, `phone_number` or `email_phone_number`, or with two different ones (beside `attributes` and in them) | A merge by another key than the author meant; a merge cannot be undone |
| `FIND_FILTER_ROW` | A filter row without `field` or `value` under those names, such as `{filterField, secondValue}`. The operators `exists` and `not_exists` take no value | As above: the pipeline id was lost |
| `DUE_DATE` | The `dueDate` of an Add Task step is none of the forms that HighLevel reads: a number of days, `"now"`, or `{duration, unit, skipWeekends?}` with the unit `days`, `weeks`, `months` or `years`. There are no hours, and a calendar date is read as a number. Days count from 00:00 today in the account's time zone, so `1` is tomorrow at 00:00 and `2` is not 48 hours | The step saves; the builder shows the field as empty |
| `ATTR_KEY` | An invented attribute key on a verified-live type | A step that saves and renders blank |
| `OPP_UNASSOCIATED` | `update_opportunity` with no proven opportunity on its path | A stage move that no-ops at runtime |
| `OPP_LOST_REASON_NO_LOST_STATUS` | `lostReasonId` on a step whose `status` isn't literally `lost` | The builder **deletes** the lost-reason entry on open — the step saves, round-trips clean, and records no reason |
| `WAIT_APPOINTMENT_CONDITION` | `appointmentCondition` outside `skip \| next \| specific-step \| exit` | The value `appointment` reads naturally and is wrong — it is the PAST-TIME behaviour, not which appointment. It SAVES and then fails the publish validator with "invalid value"; 55 legacy steps carry it |
| `ENTRY_NOT_FIRST` | The entry step is not `templates[0]` | **The runtime enters at array index 0**, not at the parentKey-less step. A root wired correctly but appended to the end of the array never executes, while the builder draws it as the head — proven live by runtime logs. Hatch: `allowEntryNotFirst` |
| `MERGE_TAG_UNKNOWN` | (A loop's `items` is not checked as rendered text; it must be a list source. A list loop over a contact field is refused `LOOP_ITEMS_CONTACT_FIELD`, because GHL runs that loop 0 times. A bad merge tag in a rendered text field is still refused.) A `{{tag}}` outside the picker inventory in a closed namespace (`appointment`, `user`, `calendar`, `right_now`, `message`, `phoneCall`, `document`, `location`), or a `contact.*` / `opportunity.*` / `custom_values.*` key that is not one of THIS location's custom fields / values | Literal braces sent to a customer — `{{appointment.date}}` went out for three weeks. Trigger/action-gated namespaces and unknown namespaces warn (`MERGE_TAG_SOFT`); step-output tags are checked by their own modules. An unresolvable tag fails SILENTLY: in a contact-field value it renders empty with no error (measured 2026-09-28), which is also what a context tag outside its trigger does. Hatches, as `build_workflow` / `edit_workflow` arguments: `strictMergeTags:false` (demote), `skipMergeTagCheck:true` (skip) |
| `renders-undefined` (warning) | One of the 10 invoice address/company tags (`{{invoice.company.address}}`, `…city/state/website/logo`, `{{invoice.customer.company}}`, `…address/city/state/postal_code`) used bare | Measured 2026-09-28: with no data behind it GHL renders the literal word `undefined` into the message, where every other unset tag renders empty. Wrap it: `{{default invoice.customer.city ""}}` |

**`kind:` is an accepted alias for `type:` on the finder containers** (`find_opportunity`,
`find_contact`, `lc_merge_contact`) — both spellings keep their `onFound`/`onNotFound`
subtree. Previously `kind: 'find_opportunity'` (no `type:`) silently dropped the entire
subtree: a 51-step IR built 8 steps and reported "round-trip: 8 clean".

**Read `authored → compiled`, not `steps`.** The build report carries `authored` (nodes you
wrote), `compiled` (templates sent) and `steps` (templates GHL returned). `compiled >=
authored` is normal — containers add transition/None steps. A round-trip is only meaningful
next to `authored`; on its own it merely proves the server echoed what was sent.
- **Coverage:** 383 step types / 204 trigger types are catalogued (the live-proven
  subset is flagged ✅). Full index: `references/capabilities.md`; per-type lookup:
  `node scripts/query-catalog-cli.mjs <term>`; live counts: `node scripts/query-catalog-cli.mjs`.

### Inbound-webhook workflows — give the engine the sample payload

An `inbound_webhook` trigger's merge tags are NOT a schema: they are the leaf paths of the one
request GHL has pinned as the trigger's **reference**. So author webhook workflows with the
sample in the IR and let the engine check every reference before anything is saved:

```json
{ "name": "Lead intake from CRM",
  "sampleWebhookPayload": { "lead": { "email": "sample@example.com", "firstName": "Sam" }, "dealRefId": "X-1", "items": [{ "sku": "A" }] },
  "triggers": [ { "ref": "hook", "type": "inbound_webhook", "name": "Inbound Webhook", "filters": [] } ],
  "graph": [ { "ref": "c", "kind": "action", "type": "create_update_contact", "name": "Upsert",
               "attributes": { "fields": { "email": "{{inboundWebhookRequest.lead.email}}", "firstName": "{{inboundWebhookRequest.lead.firstName}}" } } } ] }
```

- Every `{{inboundWebhookRequest.<path>}}` is linted against the sample's leaf paths (object /
  array prefixes like `{{inboundWebhookRequest.items}}` are fine — they feed loops). An unknown
  path warns with a near-miss hint ("did you mean lead.email?") because at runtime it renders
  EMPTY. Hatch: `skipWebhookCheck`.
- The trigger id is SERVER-assigned on POST, so the build report names the receiving URL
  afterwards: `report.webhookUrls[] = { name, triggerId, url }` —
  `https://services.leadconnectorhq.com/hooks/{loc}/webhook-trigger/{triggerId}`. Give that URL
  to the external system.
- To make the tags real in the UI picker, set **`pinWebhookSample: true`** (IR top-level or build
  option) and the build itself POSTs the sample to the receiving URL, waits for GHL to record it,
  pins it as the reference and reports `report.webhookPins[] = {triggerId, requestId, referenceId,
  tagCount, mergeTags, error}` (live-proven GROM AU 2026-08-22, 4 tags). After the fact, the MCP
  tool does the same: `pin_webhook_sample { locationId, workflowId, triggerId, samplePayload, confirm:true }` (POSTs the sample
  to the receiving URL — unauthenticated by design — waits for GHL to record it, PUTs
  set-as-reference, returns the merge tags). Live-proven on a GROM AU canary 2026-08-22. Pinning
  REPLACES the active reference: on a live workflow only do it with a payload shaped like the
  real traffic (or `pinLatestExisting:true` to pin what the real system already sent).

### Custom Code — test it in GHL's sandbox before you trust it

MCP `test_custom_code { locationId, code, language, inputData }` runs the code in the same
sandbox the builder's "Test code" button uses and reports `passed`, `output`, `outputKeys`,
console streams, and the in-band `errorMessage`. Only a **non-empty object** assigned to
`output` is a valid step output — primitives are dropped by the sandbox, and `outputKeys` are
exactly the `{{custom_code.N.<key>}}` references downstream steps may use. Run it before
authoring those references; the engine's step-output check warns when a custom_code step has
no pickable output.

**The engine now does this for you on every build** (live-proven GROM AU 2026-08-22): each
`custom_code` step is run in the sandbox with its own `inputData` BEFORE the workflow is created;
a passing run **replaces the authored `output` sample with the real return object** (so the
picker offers the true keys) and warns when the keys differ; a thrown/invalid run is a warning
and the authored sample is kept. Build flags: `strictCustomCode: true` → a failing run aborts;
`skipCustomCodeTest: true` → skip. Read `report.customCodeTests[]` — `{id, name, passed,
outputKeys, authoredKeys, errorMessage, replacedOutput}`. Author `inputData` with values that
let the code run (merge tags stay literal strings in the sandbox).


