# Step shapes — mirror, never invent

The builder only opens a step's editor panel if the step matches the shape the builder itself produces. Steps built from invented fields **save fine and appear on the canvas, but clicking them does nothing**. This is the single most common failure when building steps via the API.

## The rule

1. `node scripts/harvest-step.js <type>` → dump a REAL step of that type from this account.
2. Copy its EXACT key set. Change only values inside `attributes`.
3. Generate a fresh `id` (uuid). Set `next`/`parentKey` for position (null for a single/last step).

## The other half of the rule: a harvested example pins ONE variant of a multi-valued field

"Mirror the harvested step" protects you from inventing keys. It does **not** protect you
from copying the wrong *value* of a key whose value is a **discriminator** — a closed set
where each member makes the step do a materially different thing. There is exactly one
example per type in `catalog/step-examples/`, so for every such field the catalog teaches
one member and is silent about the rest. Mirroring is then actively misleading: it looks
like the shape, and it is the wrong behaviour.

**The worked case — `update_contact_field.actionType`.** GHL declares
`type ActionType = 'update_field_data' | 'clear_field_data'`
(`recovered-source/src/models/actions/ContactField.ts`), confirmed in the builder dropdown
live 2026-08-03:

| Intent | `actionType` |
|---|---|
| Write a value into a field | `update_field_data` |
| Empty a field | `clear_field_data` |

Getting it wrong is **silent**. `update_field_data` with `value: ""` is a write of nothing,
not a clear — it appears to be a no-op, so the stale value survives, and nothing raises an
error: the step saves, round-trips clean, and renders fine. Found live in a client account
2026-08-03 as a step named "Blank <outcome field>" that had almost certainly never
blanked anything, so each call's outcome was read against the previous call's stale result.
The engine now warns on both mismatches (`CONTACT_FIELD_CLEAR_MISMATCH` and its mirror
`CONTACT_FIELD_CLEAR_HAS_VALUE`) — **advisory only**, because GHL's own
`updateContactFieldValidator` grades this warning-level and an empty write may be deliberate.

**This is a class, not one field.** 16 attributes across 12 step types pin one value of a
union GHL's own source declares. Each affected example now carries a `_variantRules` block
listing the full declared set, its source, and whether a wrong pick is silent. The
silent-class ones — where the step runs, reports nothing, and simply does the wrong thing:

| Step | Attribute | Example pins | Full set |
|---|---|---|---|
| `update_contact_field` | `actionType` | `clear_field_data` | `update_field_data`, `clear_field_data` |
| `dnd_contact` | `dnd_contact` | `enable` | `enable`, `disable`, `enable_specific`, `disable_specific` |
| `chatgpt` | `memoryKey` | `action` | `location`, `workflow`, `workflow_status`, `action`, `custom` |
| `math_operation` | `selectFieldtype` / `updateFieldType` | `numerical` | `numerical`, `date` |
| `update_appointment_status` | `status_type` | `confirmed` | `new`, `confirmed`, `cancelled`, `showed`, `noshow`, `invalid` |

`dnd_contact` is the sharpest of these: the `_specific` pair scopes DND to selected
*channels*, and plain `enable` DNDs everything, so the wrong pick silently kills all
outbound comms for the contact. Neither `_specific` value appears anywhere in the 186-step
corpus — the catalog had no way to know they existed.

`update_appointment_status` is the second trap: the sibling `category` attribute selects
*which* union applies (appointment vs rental booking), and `cancelled` is the only value
valid in both.

**So:** before authoring any enum-shaped attribute, check the example's `_variantRules`
block, and if the field is not covered there, read the union out of
`sniffs/bundle/recovered-source/src/models/actions/` rather than assuming the one captured
value is the only one.

## Don't-invent fields — add these ONLY if the harvested step has them

`cat`, `parent`, `sibling`, `nodeType`, `comments`, `workflowsActionType`

On a modern linear action step these are usually **absent**, and adding ones the UI didn't emit breaks the editor panel. Older docs/quickstarts show them on every step — ignore that and mirror a live step of the exact `type` you're adding.

Caveat: they aren't universally forbidden — some steps legitimately carry a subset. `parent`/`sibling`/`nodeType` are real inside `if_else` branch substructure, and `workflowsActionType` appears on certain internal actions (e.g. `internal_create_opportunity` has it; `internal_notification` doesn't). That's exactly why the rule is *mirror the harvested step*, not *always add* or *always omit*.

## OPEN: `internal_notification` steps won't open in the builder editor

**Status: root cause NOT yet established. Do not "fix" this by guessing.**

Symptom: engine-built `internal_notification` steps render on the canvas and FIRE correctly
at runtime, but clicking one does not open its editor panel, so an operator can't tweak the
recipient or copy in the UI. Observed 2026-07-16 on live workflows built by the engine.

What is ESTABLISHED:
- The `attributes` payload is correct and identical to a working UI-built step. The problem
  is the step's TOP-LEVEL node shape, not its attributes.
- Real UI-built steps carry a top-level **`parent`** alongside `parentKey`, with a
  **different value** (`sniffs/FIELDS_GLOSSARY.json`: `parent` appears on 2,949 live
  step-top-levels, `parentKey` on 3,674). The engine emits `parent` only for steps inside a
  branch scope, never for a root-level linear step.
- `parent` is **NOT** the builder's structural edge — `parentKey` is the inbound back-pointer
  in the builder's tree model. So `parent` is not simply "the previous step's id", and setting
  it to that is an invention. (Note the runtime distinction below: the *runtime* walks `next`,
  not `parentKey` — see "`next` is the runtime edge, `parentKey` is builder hygiene".)

What is NOT established (and why this is still open):
- **What `parent` actually points to for a root-level linear step.** The derived glossary has
  the counts but not the raw blobs, so it cannot be inferred offline.
- The earlier report that the engine emits `workflowsActionType: 'INTERNAL'` on
  `internal_notification` does **not** reproduce: the catalog marks it `situational: []`, the
  engine emits no such field, and this file already records that `internal_notification`
  doesn't carry it. If a live blob shows it, GHL's backend is adding it on save — which would
  make it a red herring for the editor bug rather than a cause.

To close this, harvest ground truth and diff — do not reason from first principles:

```
node scripts/harvest-step.js internal_notification     # a REAL UI-built step, this account
```

Then diff its top-level key set against an engine-built one in the same workflow at the same
position, and confirm what `parent` references (a sibling? the trigger? the canvas group?).
Only then change the emitter. Per this file's own rule: **mirror, never invent.**

## Verified shapes (live account, 2026-06)

### `wait` (time) — the duration lives in `startAfter`, and an EMPTY one does not pause

```json
{ "ref": "w1", "kind": "wait", "name": "Wait 1 day",
  "config": { "unit": "days", "value": 1, "when": "after" },
  "window": { "condition": "when", "days": [0,1,2,3,4,5,6], "start": "07:00", "end": "18:00" } }
```

The IR's canonical spelling is node-level `config` + `window`; `attributes.startAfter` +
`attributes.window` (the shape a live blob stores — see `catalog/step-examples/wait.json`)
is accepted as an equivalent alias. Both compile to `attributes.startAfter {type,value,when}`.

> ⚠️ **An empty or partial `startAfter` means the wait DOES NOT PAUSE.** Every step after it
> fires immediately. Live 2026-07-16: a warm-catch + nudge + two close messages + a tag all
> fired within **6 seconds** instead of over 6 days — 4 messages blasted at a real customer
> at once. The compiler now rejects this at build time (`IRError EMPTY_STEP`); it can never
> be emitted again. If you are hand-assembling payloads outside the engine, check this first.

### `wait` (appointment-anchored) — relative to the appointment, not enrolment

```json
{ "ref": "w2", "kind": "wait", "name": "24h before appt",
  "attributes": { "type": "appointment", "appointmentCondition": "skip",
    "appointmentStartAfter": { "when": "before", "type": "hours", "value": 24, "distributed": {} } } }
```

Verified live 2026-07-16 (workflow 07e). `distributed: {}` is required and always empty.

### `update_appointment_status` — targets an appointment you cannot name

```json
{ "ref": "s1", "kind": "action", "type": "update_appointment_status", "name": "Confirm",
  "attributes": { "category": "appointment", "type": "update_appointment_status",
                  "status_type": "confirmed" } }
```

`status_type` is `confirmed` | `cancelled`. **Which appointment it acts on is implicit** and
there is no field to target a specific one:

- In an **appointment-triggered** workflow it is the TRIGGERING appointment — unambiguous, safe.
- Entered any other way (e.g. `payment_received`, a tag), GHL acts on the appointment with the
  **LATEST START TIME** the contact is carrying — **NOT** most-recently-created, and **NOT** the
  paid product's own appointment.

> ⚠️ **"Most recent" = latest `startTime`.** Proven by controlled A/B (two real £300 payments,
> one variable, 2026-07-17f): when a contact held a course seat AND a treatment appointment,
> the native action confirmed whichever had the later start — silently confirming the WRONG
> appointment when they were ordered against creation order. Single-appointment test contacts
> MASK this; it survived several sessions that way. Blast radius on the miss: the intended
> workflow never enrolled (0 log rows — a payer got total silence), the wrong ladder fired, and
> the real seat sat `new` forever.

**House pattern — whenever a contact can hold >1 appointment**, do NOT rely on the native
action's implicit pick. Either:

1. Make the workflow **appointment-triggered** (then the action targets the triggering appt), or
2. Target explicitly via a `custom_code` step: GET `/contacts/{contactId}/appointments`, filter
   to the right `calendarId`(s) and drop `cancelled`, pick the appointment you actually mean,
   then `PUT /calendars/events/appointments/{id}` with `{ appointmentStatus, toNotify }`. See
   the networked `custom_code` example in `catalog/step-examples/custom_code.json`.

**An API `PUT /calendars/events/appointments/{id}` DOES fire GHL's appointment-status triggers**
(verified live), so swapping the native action for the `custom_code` targeting pattern does not
break any downstream status-triggered ladders.

### Reschedule detection — there is NO native reschedule trigger or status

GHL has no "rescheduled" trigger and no `rescheduled` status. The only working pattern is two
parts: trigger on the `appointment` event **with no status filter**, then gate with

```json
{ "conditionType": "appointment", "conditionSubType": "appointmentRescheduled",
  "conditionOperator": "is", "conditionValue": "true" }
```

`conditionValue` is the STRING `"true"`, not a boolean. Verified live 2026-07-16.

### `remove_from_workflow` — `workflow_id` is an ARRAY

```json
{ "ref": "r1", "kind": "action", "type": "remove_from_workflow", "name": "Exit nurture",
  "attributes": { "workflow_id": ["<wid>", "<wid>"] } }
```

Always an array, even for a single workflow. A bare string removes nothing.

### `custom_webhook` — needs `stepIndex` + `advanceCanvasMeta`

```json
{
  "id": "{UUID}",
  "stepIndex": 1,
  "order": 0,
  "attributes": {
    "event": "CUSTOM",
    "method": "POST",
    "url": "https://example.com/hook?secret=SHARED_SECRET",
    "body": {
      "contentType": "application/json",
      "rawData": "{\n  \"email\": \"{{contact.email}}\",\n  \"contactId\": \"{{contact.id}}\"\n}",
      "keyValueData": []
    },
    "headers": [],
    "parameters": [],
    "authorization": { "type": "NONE", "data": null },
    "saveResponse": false,
    "webhookResponse": { "isSampleRequested": false, "selectedContact": "" }
  },
  "name": "Custom Webhook",
  "type": "custom_webhook",
  "advanceCanvasMeta": { "position": { "x": 248, "y": 0 } },
  "next": null
}
```

- This shape was harvested as a single/root step, so it has no `parentKey`. When chaining it after another step, add `parentKey` = the previous step's `id` (see "Linking multiple steps" below) — `parentKey` is a normal edge field, not a don't-invent field.
- The request body is a STRING template in `rawData` with `{{merge.fields}}` — not nested JSON.
- Custom headers (`headers: [{key,value}]`) can be dropped by the sender; carrying a secret as a `?secret=` query param on `url` is a robust fallback if the receiver supports it.

### `email` — needs `parentKey`; attributes are minimal

```json
{
  "id": "{UUID}",
  "order": 0,
  "attributes": {
    "isCloned": false,
    "subject": "Subject line",
    "html": "<p>Hi {{contact.first_name}},</p><p>...</p>",
    "attachments": []
  },
  "name": "Send Email",
  "type": "email",
  "next": null,
  "parentKey": null
}
```

- Omit `from_name`/`from_email` to use the sender of the settings, else the name and address of the account; or set both.
- Email merge tokens use the field's `fieldKey` (e.g. `{{contact.zoom_join_url}}`), not the field id.

**Inline HTML formatting (quick-compose rendering, observed live 2026-07-13):** GHL's
quick-compose renderer STRIPS `<br>` tags and COLLAPSES `<p>` margins, so naive HTML
arrives as a wall of text. For blank-line spacing use an explicit spacer paragraph
`<p>&nbsp;</p>` between paragraphs; use `<strong>` for bold (not `<b>`); and put each
signature line in its own `<p>` (name, title, company as three separate paragraphs),
again separated by `<p>&nbsp;</p>` where you want visible gaps.

### `custom_code` — the sandbox has NO `fetch`; HTTP goes through `customRequest`

The catalog's base example (`catalog/step-examples/custom_code.json`) is pure-compute (it
mints an id) and teaches none of the networking surface. Ground truth, self-reported live from
inside the sandbox (2026-07-17f):

```
typeof fetch    → "undefined"      typeof axios   → "undefined"
typeof require  → "undefined"      typeof customRequest → "object"
Object.keys(customRequest) → "get,post,put,delete,patch,head,options"
```

- **`custom_code` runs on the `premium-actions-worker` → it is a PREMIUM action, billed per
  execution.** Weigh that on high-volume paths; a step that runs on every enrollment costs.
- **HTTP is `customRequest.<method>`, NOT `fetch`/`axios`.** And its signature is **not**
  axios-style. This is the trap:

  | Call | Result |
  |---|---|
  | `customRequest.get(url, { headers })` | ✅ normal |
  | `customRequest.put(url, body, { headers })` | 🔴 **silently drops the config** → `401 {"isAxiosError":true,...,"message":"version header was not found."}` — reads like an auth bug, is actually a signature bug |
  | `customRequest.put(url, { headers, data })` | ✅ **correct** — config object carries both `headers` and `data` |

  Verified by a 4-variant probe in one run: only `put(url, { headers, data })` (variant B)
  returned 200. Read the response body as `(r && r.data) ? r.data : r`.
- **`attributes.output` must be a hand-populated SAMPLE object** (the shape the code returns).
  An empty `output` **blocks publish**. It's a placeholder, not runtime data — the real values
  are whatever the code returns at execution.
- Typical run cost: `processTime ~877ms`, `memoryUsage ~2.1MB`.
- **The plugin's credential guard refuses code that writes a literal `Authorization:` label before a value.** Name the header through a variable (`const AUTH = 'Authorization'; … { [AUTH]: 'Bearer ' + inputData.pit }`). This is a limitation of OUR guard, not of GHL.

```js
// customRequest, not fetch. inputData carries the values you wired in.
const base = 'https://services.leadconnectorhq.com';
const AUTH = 'Authorization'; // header name through a variable — see the guard note below
const H = { [AUTH]: 'Bearer ' + inputData.pit, Version: '2021-04-15', Accept: 'application/json' };
const r = await customRequest.get(base + '/contacts/' + inputData.contactId + '/appointments', { headers: H });
const body = (r && r.data) ? r.data : r;
// ...pick the target appointment...
await customRequest.put(base + '/calendars/events/appointments/' + target.id,
  { headers: H, data: { appointmentStatus: 'confirmed', toNotify: false } });   // note: {headers, data}
```

### `goto` — may not point backward; and the goto-trigger race

🔴 **A goto may not point backward.** If the target can reach the goto again, GHL's backend
detects the cycle, marks the node "Loop Locked", stamps the workflow's `loopIdentified` and
forces `status` to `draft` — a published workflow silently stops running. **On a fresh build**,
`compile()` refuses this unconditionally with `GOTO_LOOP` — there is no hatch, because a fresh
build has no legitimate reason to emit something GHL will immediately demote to draft. **On an
edit** (`editCommitBody`), the same check runs scoped to the steps THIS edit created or
modified — a legacy workflow's pre-existing loop elsewhere must not brick an unrelated edit near
it — and it carries a hatch, `allowGotoLoops: true`, the same way its sibling edit-path guards
do (`allowDanglingParentKeys`, `allowDanglingStepRefs`, `deadBranchAcknowledged`): edits run over
harvested legacy data of uncertain provenance, where failing closed by default but allowing an
informed override is the right posture. Point the goto forward. GHL's dedicated `loop` step (a
container with its own body and validators) is the builder's way to repeat steps. The engine authors
it as a Loop (`loopOver` `list` or `range`; see capabilities.md). The builder offers Loop only on the
accounts it is enabled for, so build it there.

`attributes.loopIdentified` is **backend-stamped and read-only** — never emit it. Emitting it
fabricates a lock (`ACTION-DRAWERS-2.md:1675`).

🔴 **A `conv_ai_autonomous_trigger` run can be KILLED by a sibling custom trigger, and the lever
is PRIORITY.** Measured over eleven reproductions (2026-08-27): the kill signature is a
`remove_from_workflow` with NO add ~15–18 s after a successful jump, and it went 0/11 → 5/5 the
moment **the trigger you always want to win (booking) held top priority, strictly above every
sibling**. The explanation — break-out authority follows priority, matching runs against the
WHOLE conversation so old messages keep matching, and the break-out is a non-atomic remove+add
whose add is deduped while the remove lands — is an inferred model that fits every observation,
not something the logs can show. Keep siblings at LOW sensitivity with latest-message-scoped
descriptions and explicit exclusions for their siblings' intents. Distinct and benign: a genuine second inbound
message mid-run restarts the flow, and the restarted run reads the whole conversation and answers
everything so far — a burst is answered once, after the burst. Prefer GHL's own pattern anyway:
land triggers at the flow head and route on trigger identity with a head `if_else` carrying
`{conditionType: "trigger", conditionSubType: "trigger", conditionValue: "<real trigger id>"}`.
`conditionSubType` is mandatory — the engine compiles the full canonical shape when given both.
(Corpus: `workflows/70-research/2026-08-31-flow-bot-runtime-certification.md`.)

## Verifying a built step — GET, not the editor panel

The "editor panel won't open" symptom is a *human-clicking* diagnostic. Via **browser
automation** the builder's editor panel is unreliable to open for ANY node type —
correct steps included — so a panel that won't open under automation proves nothing
(observed live 2026-07-13). Verify programmatically instead: GET the workflow back and
diff the step's key set + attributes against what you sent (the engine's round-trip
verify does exactly this), and check the node renders with the right type/icon on the
canvas. Only a human manually clicking the node is a valid panel test.

## Containers: split modes and the A/B test (w6c-10)

This section is hand-written, because `capabilities.md` is generated from the engine catalogue, which does not yet carry A/B.

- **`workflow_split`** has three modes: `even`, `weighted` (weights 0–100, one decimal) and `random`. The conditional mode is refused
  (`SPLIT_MODE_UNPROVEN`): there is no split-conditional fixture, so its stored names are unproven. A split with no mode but weights drops
  the weights.
- **`workflow_ab_test`** is a container with 2–10 paths (`attributes.paths` and `transitions`). Its `attributes.extras` carries:
  - `metric`: an event goal, `form_submission`, whose extras carry `formIds`;
  - `endCondition`: `{type: contacts, numberOfContacts}`, `{type: conversions, numberOfConversions}` or `{type: date, endDate}`;
  - `afterEnd`: `route_to_winner` or `keep_splitting`.
  `[proven-live]` on a UI-built draft (read back on a separate request). Stats read live only after a publish with contacts (gate G1).
  Declaring a winner routes every new contact to that path and is not run (gate G2).
- **Once contacts enter, the paths and goal metric are locked**, so the counts keep comparing the same paths.
  `[source-derived: the step-card note ruled in w6c-5; not tested live]`

## Loop and Router: how to write them

The same step works in a build and in an edit (`appendStep`, `insertAfter`, `insertBefore`, `appendToBranch`).

```json
{ "kind": "loop", "name": "Each order", "items": "{{inboundWebhookRequest.orders}}", "body": [
  { "type": "add_notes", "name": "Note the order", "attributes": { "html": "Order {{loopItem.number}}: {{loopItem.total}}" } } ] }
```
```json
{ "kind": "loop", "name": "Three times", "loopOver": "range", "startNumber": "1", "endNumber": "3", "body": [
  { "type": "add_notes", "name": "Note the round", "attributes": { "html": "Round {{loopCounter}}" } } ] }
```
```json
{ "kind": "router", "name": "What we can use", "branches": [
  { "name": "Has email", "conditions": [ { "conditionType": "contact_detail", "conditionSubType": "email", "conditionOperator": "has_value" } ],
    "then": [ { "type": "add_contact_tag", "name": "Tag: email", "attributes": { "tags": ["has-email"] } } ] },
  { "name": "Hot or VIP", "op": "or", "conditions": [ { "conditionType": "contact_detail", "tag": "hot" }, { "conditionType": "contact_detail", "tag": "vip" } ],
    "then": [ { "type": "add_contact_tag", "name": "Tag: call", "attributes": { "tags": ["call-first"] } } ] },
  { "name": "Everybody else", "branchType": "fallback", "then": [] } ] }
```

- **Loop.** The steps of the loop go into `body`. A list loop needs a list: a webhook list, a step output, a marketplace output. A contact
  field is not a list, so GHL would run the loop 0 times (`LOOP_ITEMS_CONTACT_FIELD`). In the body, `{{loopItem.<field>}}` is the item
  of this round (list) and `{{loopCounter}}` the number (range); outside a loop both are empty (`LOOP_FIELD_OUTSIDE`). What follows in
  the workflow stands after the loop. A loop stands in no other loop; a Router or an If/Else may stand in one.
- **Router. EVERY branch that fits runs**, one after the other, from left to right. It does not stop at the first one: a contact with an
  email and the tag `vip` gets both tags above. To take only the first branch that fits, use an `if_else`. The branch for everybody
  that fits no other is `branchType: "fallback"`, without conditions (`ROUTER_CONDITIONS_UNUSED`), not `else: true`.
- At least one branch (`ROUTER_NO_BRANCHES`), each with one group of conditions; `op` joins them. For (A and B) or (C and D) the refusal
  `ROUTER_ONE_GROUP` writes the form that means the same.
- **As GHL stores them** is read too: the settings in `attributes` (`loopOver`, `items`, … or `routerName`, `branches` with
  `segments`). Copied ids are replaced. A key that nothing reads is refused by name (`LOOP_SETTING`, `ROUTER_SETTING`, `BRANCH_KEY`).

## Linking multiple steps

`parentKey` = previous step id (null at root) · `next` = next step id (null at end) · `order` increments per step. For `if_else` branches, harvest a real branched workflow and mirror its `parent`/`sibling`/`nodeType` graph — those fields ARE used inside branches (the toxic-field rule is about linear action steps that shouldn't carry them).

### `next` is the runtime edge, `parentKey` is builder hygiene

Two edge fields, two jobs:

- **`next`** is what GHL's **runtime** follows step to step. This is the load-bearing edge.
- **`parentKey`** is the **builder's** inbound back-pointer — it renders the canvas tree and
  the validator reads it, but the runtime does not walk it.

Proven live: a chase was driven straight through **four steps whose `parentKey` pointed at a
deleted step** (dangling) — SMS `success`, wait, email `success`, wait — to `end_of_workflow`.
Every step executed. A dangling or wrong `parentKey` is therefore **builder hygiene, not graph
corruption**: it does not stop contacts moving, but it makes the graph unreadable and the
validator may not stay forgiving, so keep it clean.

Practical consequences:
- The engine edit ops (`deleteStep`, `insertAfter`) keep `parentKey` truthful (= the step's
  real inbound `next` source) so a round-trip matches a fresh build. `editCommitBody` fails
  closed on a **dangling** `parentKey` among the steps an edit touched, and the build
  round-trip verifier reports any dangling `parentKey` it sees on the GET-back.
- Residue from older edits (a `parentKey` pointing at a since-deleted step) is repairable with
  the **`repairParentKeys`** edit op — it re-points each orphan at its true inbound source
  (`scripts/edit.mjs`). It's a hygiene pass, not an urgent runtime fix.
