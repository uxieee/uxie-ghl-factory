# Voice AI (phone agent)

> Ground truth: `ghl-workflow-api-docs/research/ai-agents-internal/voice-ai-internal.md`
> (captured live 2026-07-11, GROM Digital AU) + this plugin's `engine/voiceai-ir.mjs` /
> `engine/voiceai-compiler.mjs`. Internal `services.leadconnectorhq.com/voice-ai/*` surface;
> the public `voice-ai-v3` API reaches only a fraction of it (basic CRUD + call logs).
> `provider` is `RETELL` for text-pipeline agents and `lc` (GHL-native) for speech-to-speech ones — the builder
> writes it from the chosen `llmModel`; the enum also has `SYNTHFLOW`, `BOLNA`, `VAPI`, and old agents upgrade via
> `switch-provider` (2026-09-25 bundle, build 701). This engine does not set it.

**Status (2026-09-29): create and update are live-proven through the tools** (below). `POST /voice-ai/agents` takes
`{locationId, folderId?}` and returns the id of a server-default agent ("My Agent NNN"); the follow-up
`PUT /voice-ai/agents/{id}?publishAgent=true&mode=update` applies the config. If that PUT fails, the default agent is
left behind under GHL's name — `create_voiceai_agent` names the agent id in its failure; clean it up. (A July run's 422
on that PUT came from empty `businessName` / `welcomeMessage` / `timezone`, which the compiler now omits.)

⚠️ **Read the distinction below before claiming anything is proven — it is the whole point.**

**API SHAPES: live-proven.** Against a real client account (2026-07-17):
`DATA_EXTRACTION` action creation (201 ×6 on real contact fields),
`APPOINTMENT_BOOKING` `calendarId` repointing via `update-action`, `patch-agent` (`voiceId`,
`sendPostCallNotificationTo`), and the voices catalog read.

**THE ENGINE: live-proven through the tools (2026-09-28, designated test sub-account).**
- `create_voiceai_agent` built three test agents end to end: `POST /voice-ai/agents` → the builder-save PUT → actions.
  One run attached `WORKFLOW_TRIGGER`, `SMS`, `DATA_EXTRACTION`, `APPOINTMENT_BOOKING` and `AGENT_TRANSFER_CHILD`, all
  201 and all read back.
- `update_voiceai_agent` changed every settings group live, each change verified with no collateral.
- On a Test Audio web call, a `WORKFLOW_TRIGGER` tool fired and spoke its message, and the `end_call` tool ended the call.

GHL mints extra actions for two of the types: `APPOINTMENT_BOOKING` adds the children `GET_SLOTS` and `BOOK_SLOT`, and
`AGENT_TRANSFER_CHILD` adds the root `AGENT_TRANSFER`. A create reports each action it sent. The minted ones show up
only in the agent read.

**Exercised, but never on a real call:** `CALL_TRANSFER` (created live with a target number that passes GHL's phone
validation; a fictional 555 number answers 422), `CAP` (the `customApi` variant: test, create and attach all live, see
"Custom API and MCP" in `references/agent-studio.md` and the corpus page `ai-agents/20-api/custom-api-and-mcp.md`), and MCP
servers (added, tools fetched by GHL, tool attached). **Still not exercised:** `IN_CALL_DATA_EXTRACTION`, and any action's
effect on a real phone call (a call needs a human; a test sub-account cannot ring itself). A Test Audio call writes to the
operator's own contact (SKILL.md trap 7).

## What Voice AI is

The phone agent — inbound/outbound calls. Distinct from Conversation AI (chat) and
Agent Studio (autonomous tool-using agent) — see the parent SKILL.md's three-way distinction.
Configured as a large, section-based document (voice, behavior, transcription, call settings,
post-call, outbound/consent), not a short free-text prompt like Conversation AI.

## Endpoint map

| Operation | Method | Path |
|---|---|---|
| Create agent | `POST` | `/voice-ai/agents` |
| Get agent | `GET` | `/voice-ai/agents/:id?locationId=` |
| Update / publish agent | `PUT` | `/voice-ai/agents/:id?publishAgent=true&mode=update` |
| Delete agent | `DELETE` | `/voice-ai/agents/:id?locationId=` → `204` |
| Create action | `POST` | `/voice-ai/actions` |
| List agents | `GET` | `/voice-ai/agents/agents-with-folders` · `/agents/simple` · `/agents/all` |
| Prompt defaults | `GET` | `/voice-ai/agents/:id/prompts/defaults` |
| Transfer-connections check (pre-delete guard) | `GET` | `/voice-ai/agents/:id/transfer-connections` |
| Voices (full ~142 catalog) | `GET` | `/voice-ai/voices/all?locationId=` — see ⚠️ below · `/voices/my-voices` |
| Prompt char limit | `GET` | `/voice-ai/configurations/AGENT_PROMPT_LIMIT` |
| Outbound consent | `GET` | `/voice-ai/consent/outbound/:locationId` · `/consent/location/:locationId/compliant` |
| Feature flag | `GET` | `/voice-ai/feature-flags/{FLAG}/is-enabled` |
| Number pools | `GET` | `/phone-system/number-pools?locationId=` |
| Dashboard / logs / trial | `GET` | `/voice-ai/dashboard/agents` · `/dashboard/call-logs` · `/call/trial` · `/call/trial-usage` |

Auth: **`token-id`** header — same as Conversation AI and Agent Studio, NOT the
workflow-builder's `Authorization: Bearer`. See the parent SKILL.md's Execute section.

## ⚠️ Full-replace update (differs from Conversation AI)

The builder's main save sends `/voice-ai/agents/:id?publishAgent=true&mode=update` with the **complete agent
object**. The flow builder sends partial PUTs without `mode` (`{locationId, agentName}`, `{locationId, llmModel}`,
`{locationId, voiceId}`), and `PATCH /voice-ai/agents/{agentId}?locationId=` carries `sessionVariables` (the partial PUT
writes them too, as a whole-array replace; `update_voiceai_agent` merges them by name). The same PATCH takes `agentName`
alone and `agentWorkingHours` alone, with no `locationId` in the body: `update_voiceai_agent` sends them so. Live 2026-12-23: both were stored and no other field
moved. Live 2026-12-24: a new name was stored and no other field moved. On a copy the first change, the name, set the voice provider from `ELEVEN_LABS` to `RETELL`; the voice id stayed the same, and the hours after it moved
nothing. Not run: an agent of an older model, a speech-to-speech agent, the hours as the first change of a copy; and nobody has listened to the voice.

**Measured 2026-09-28** (every field diffed before and after, on a test agent):
- A partial PUT **merges at the top level** on both rails: only the keys sent change.
- A **nested object** (`sendPostCallNotificationTo`, `translation`, `endCallConfig`, `noResponseConfig`,
  `aiDisclaimerConfiguration`) is validated whole: a partial one answers 422 naming every missing inner field and
  writes nothing. Send the whole object — minus `aiDisclaimerConfiguration.isGreetingMessageDynamic`, which the read
  carries (`null`) and the write refuses (422 `"property isGreetingMessageDynamic should not exist"`).
- Outbound disclosure: `outboundDisclaimerType` is `concise · standard · conversational · custom` (server enum). A
  `custom` text is checked by GHL for an AI disclosure AND a clear opt-out: a vague one ("say stop calling me") answers
  400 `"Custom disclaimer must include AI disclosure and clear opt-out"` and writes nothing. The editor's "Verify
  Disclaimer" runs the same check: `POST /voice-ai/consent/validate-greeting-disclaimer {locationId, text}` →
  `{pass, reasons[]}`. `outboundIntentMessage` is the Welcome Message's Outbound tab.
- Writes are flat and reads nest under `agentSettings` (`voiceId` → `agentSettings.voice.voiceId`,
  `language` → `agentSettings.language.code`, `ringDurationSeconds` → `agentSettings.ringDurationMs`).
- Server bounds (refused, nothing written): `maxCallDuration` ≤ 7200 s; `responsiveness`, `interruptionSensitivity`,
  `modelTemperature`, `voiceTemperature`, `voiceSpeed` and `voiceVolume` ≤ 1; `ambientSoundVolume` ≤ 2. Server enums:
  `sttMode`, `denoisingMode`, `vocabSpecialization`, `welcomeMessageMode` (`ai_custom | user_first`), `timezone`,
  `voiceModel` (`auto, eleven_v3, eleven_multilingual_v2, eleven_flash_v2_5, eleven_turbo_v2_5, eleven_flash_v2,
  eleven_turbo_v2, sonic-3, sonic-3-latest, tts-1, gpt-4o-mini-tts`).
- Client-only (stored past the editor's limit): `endCallAfterSilenceMs`, `translation.language`.
- 🔴 **Provider-side refusals still write:** `llmModel` (checked against the provider's list), `beginMessageDelayMs`
  (0–5 s at the provider, 0–10 s in the editor) and `backchannelFrequency` (0–1) answered 400 and GHL kept the value.
  `update_voiceai_agent` refuses the two bounds before sending.
- `backchannelWords` is stored only while `enableBackchannel` is on (off: 200 and `[]`).
- More server rules (nothing written on refusal): hold phrases `noResponseConfig.keywords` ≤ 20; `agentWorkingHours`
  day 1–7 (a reversed interval IS stored); `voicemailOption.type` `hangup · static_text · prompt`; `ivrOption.type`
  `hangup` only; post-call `allUsers: true` needs `contactAssignedUser: false` and `specificUsers: []`; session variable
  name `session.[A-Za-z0-9_-]+`, ≤ 64 characters, unique (400 on a duplicate), `dataType` `string · number · boolean ·
  object · array`.
- 🔴 **Three sliders are scaled in the editor** — write the STORED value: UI speed = `1.5 × voiceSpeed + 0.5`, UI
  volume = `0.2 + (voiceVolume − 0.1) × 2`, Voice Stability % = `(1 − voiceTemperature) × 100`.

`update_voiceai_agent` is the tool for all of this. The create path below still builds a whole document.

Practical consequence for the engine: `POST /voice-ai/agents` accepts almost nothing — per
the capture, just `{locationId}` — the backend auto-generates a default agent (name, prompt,
welcome message, agent settings) server-side and returns its id. The IR's rich fields
**cannot** be sent at create time. The real-world flow is therefore:

1. `POST /voice-ai/agents` → get back a server-generated default agent + its id.
2. `GET /voice-ai/agents/:id` → the current full document.
3. Reconcile the desired IR into that full document in memory.
4. `PUT /voice-ai/agents/:id?publishAgent=true&mode=update` with the **whole** reconciled
   document.

`voiceai-compiler.mjs`'s `compileVoiceAiUpdate(fullIr, opts)` takes a FULL IR (never a
partial one) and fills any omitted field with the stable literal default observed across both
update captures (`DEFAULTS` in the compiler) — it has no network access, so it cannot do the
GET-then-merge itself. **Passing a partial IR here silently clobbers live fields with these
defaults** — reconciling with a prior GET is the executor's responsibility, not the
compiler's.

## Config sections

- **Identity:** `agentName`, `businessName`, `locationId`, `timezone`, `agentPrompt`,
  `llmModel` (name one: without it `create_voiceai_agent` sends `gpt-4.1`, still offered on 2026-12-23, and HighLevel's own default
  is another. The list stands in the official `voice-ai-v3__create-agent`; HighLevel replaces a retired model at a save),
  `provider` (`RETELL` or `lc`, set from the model), `agentStatus`
  (`PENDING`→`ACTIVE` after first save), `advancedSettingsEnabled`.
  A rename by the PUT (the name beside other keys) makes GHL rewrite every occurrence of the old name inside `agentPrompt`;
  `update_voiceai_agent` reports that as `collateral.retemplated`, and any other prompt change as collateral. The name alone goes by PATCH: the prompt stays
  as it is, and `data.notes` says where the old name still stands.
- **Welcome:** `welcomeMessage`, `welcomeMessageMode` (`ai_custom` | `user_first`),
  `beginMessageDelayMs`, `prompts{}` (System-Prompt section overrides — Personality, Date &
  Time Awareness, Numbers & Symbols Speech Rules, Email Confirmation Process; not fully
  captured, passed through as-is).
- **Voice:** `voiceId` (default `g6xIsTj2HwM6VR4iXFCw`) — ⚠️ see "Picking a voice" below,
  `voiceModel` (`auto`), `voiceTemperature`,
  `voiceSpeed`, `voiceVolume` (both stored 0–1, shown scaled), `denoisingMode` (`no-denoise | noise-cancellation |
  noise-and-background-speech-cancellation`),
  `backgroundSound`, `normalizeForSpeech`, `ambientSoundVolume`, `enableDynamicVoiceSpeed`.
- **Behavior:** `responsiveness`, `interruptionSensitivity`, `modelTemperature`,
  `enableBackchannel`, `backchannelFrequency` (0–1; builder 707 has a slider, and resets it to `0.8` when backchannel
  is switched off; the create compiler writes `0.8`), `backchannelWords`,
  `enableDynamicResponsiveness`.
- **Transcription:** `sttMode` (enum `accurate` | `fast` | `custom`), `customSttConfig`,
  `vocabSpecialization` (`general | medical`), `boostedKeywords[]`, `pronunciationDictionary[{word, pronunciation,
  format: ipa | cmu}]`.
- **Call settings:** `maxCallDuration` (seconds, default 900), `sendUserIdleReminders`,
  `reminderAfterIdleTimeSeconds`, `reminderFrequency`, `endCallAfterSilenceMs`,
  `ringDurationSeconds` (stored; builder 707 shows no control for it), `language`.
- **Post-call:** `sendPostCallNotificationTo{admins, allUsers, contactAssignedUser,
  specificUsers[], customEmails[]}`, `callEndWorkflowIds[]`, `saveCallSummaryAsNote`.
  🔴 **A new agent saves every call summary as a note on the caller's contact and emails all admins after every
  call** (both read back on a fresh agent, 2026-09-28). The compiler writes `admins: true` when you give no
  `sendPostCallNotificationTo`, and leaves GHL's `saveCallSummaryAsNote: true` unless you set
  `postCall.saveCallSummaryAsNote: false`; the `create_voiceai_agent` preview names both under `defaults`.
- **Outbound / consent:** `aiDisclaimerConfiguration{disclaimerEnabled, outboundDisclaimerType
  (concise | standard | conversational | custom), outboundDisclaimerMessage, outboundIntentMessage (the Welcome Message's
  Outbound tab), playDisclaimerOnEveryCall}` — the read also carries `isGreetingMessageDynamic: null`, which the write
  refuses; `voicemailOption` (`null | {type: hangup} | {type: static_text | prompt, text}`), `ivrOption` (`null | {type:
  hangup}`), `numberPoolId`,
  `inboundNumbers[]`, `inboundPhoneNumber`. Number-pool/KYC provisioning itself is OUT of
  scope — see parent SKILL.md.
- **Knowledge base:** `knowledgeBaseIds`, `knowledgeBasePrompt` (has a sensible default string
  telling the agent when to consult the KB).
- **Translation:** `translation{enabled, language}`.
- **Misc:** `userFirstFallback{enabled}`, `noResponseConfig{enabled, keywords[]}` (hold phrases: the agent stays silent
  after one — proven on a call), `agentWorkingHours[{dayOfTheWeek 1–7, intervals[{startHour, startMinute, endHour,
  endMinute}]}]` (`[]` = 24×7), `sessionVariables[{name, label, dataType, defaultValue, description?}]`,
  `extractDataFields[]`, `isAgentAsBackupDisabled` (`true` = "Answer calls directly", `false` = "Use as backup"),
  `meta{createdByChannel, isTestDriveAgent, copilotCreationInProgress}`.
- **Server-assigned (read-only, appear after first save):** `retellLlmId`, `providerAgentId`,
  `providerAgents[]`.

## Picking a voice (voices ARE programmatically listable)

> Verified live 2026-07-17 (a client account). Supersedes the older assumption that `voiceId` was a
> UI-only pick — you do **not** need to open the builder to choose a voice.

```
GET https://services.leadconnectorhq.com/voice-ai/voices/all?locationId=<loc>
    Authorization: Bearer <PIT>
    Version: 2021-07-28
```

Returns the **full ~142-voice catalog** with `accent`, `gender` and `previewUrl` — filter it
in-process to pick a voice against the client's brief (accent/gender), then set it.

- ⚠️ **Use `/voices/all?locationId=`.** The plain `/voice-ai/voices` (no `locationId`) returns
  only **10** voices — enough to look like the whole catalog and quietly deny you the other 132.
- ⚠️ **`voiceId` is the ElevenLabs `providerVoiceId` (20-char), NOT the Mongo `_id`
  (24-char hex).** Each catalog entry carries both; picking the wrong one is easy because both
  are opaque ID strings. Rule of thumb: **24 hex chars = wrong field.**
- Set it with `voice-ai-v3__patch-agent { voiceId: <providerVoiceId> }`.

## Actions

`POST /voice-ai/actions` — body `{agentId, actionType, locationId, name, actionParameters{…}}`.
A **separate resource**, not embedded in the agent PUT (a `followUpAgentSave` capture note
confirms the agent PUT "contains no action-related fields at all"). The agent's GET response
splits actions into typed buckets: `callTransferActions[]`, `contactFieldActions[]`,
`workflowActions[]`, `smsActions[]`, `customActions[]`, `agentTransferActions[]`,
`capActions[]`, `mcpServers[]` (plus raw `actions[]` with SCREAMING_SNAKE `actionType`, and
`actionIds[]`).

**`CALL_TRANSFER` — the first live-verified action type.** Response `type: "callTransfer"`,
bucket `callTransferActions[]`. `actionParameters`: `triggerPrompt`, `triggerMessage`,
`triggerMessageType` (`static_text`), `transferToType` (`number`), `transferToValue`,
`hearWhisperMessage`.

**All 6 remaining action types are now ALSO verified**, per
`research/ai-agents-internal/captures/voiceai-actions-all.json` (POST `/voice-ai/actions`
against a real test agent, 2026-07-11). `voiceai-compiler.mjs`'s `buildActionParameters`
dispatches on `actionType` and, for each of these, validates the capture's required
field(s) and merges the caller's `actionParameters` over any capture-grounded defaults:
- **`WORKFLOW_TRIGGER`** ("Trigger a workflow") — required: `workflowId`, `triggerPrompt`,
  `triggerMessage`, `triggerMessageType`. No defaults — all user-authored.
- **`SMS`** ("Send SMS") — required: `triggerPrompt`, `triggerMessage`, `messageBody`; `triggerMessageType`
  `static_text` (default) or `prompt`. That is the builder's own body. `{triggerPrompt, messageBody}` alone answers
  422 `"Invalid actionParameters for the given actionType"` (measured 2026-09-28).
- **`DATA_EXTRACTION`** ("Update contact field") — required: `contactFieldId`,
  `contactFieldKey`, `contactFieldDataType`. **Full shape + live-proof: see "DATA_EXTRACTION
  in depth" below.**
- **`APPOINTMENT_BOOKING`** — **single mode** requires `calendarId`. Booking/appointment-management
  toggles (`daysOfOfferingDates`, `collectEmail`, `cancelEnabled`, `timezoneSelection`, ...)
  default to their captured values. Only one Appointment Booking action allowed per agent.
  Repointing `calendarId` via `voice-ai-v3__update-action` **preserves** the booking
  sub-fields (`calendarActionType`, `collectEmail`, reschedule/cancel flags) — it does not
  strip them, so you can safely move an agent between calendars without re-sending the whole
  booking config (live-verified 2026-07-17).
  **Multi-calendar (intent-based routing) — VERIFIED 2026-07-18** (`voice-multi-calendar-shape.json`,
  live UI multi-select save, network-sniffed PUT). Ticking a 2nd calendar in "Pick a Calendar"
  flips the action single→multiple and adds a "User Intent Description" wizard step. The write shape:
  - `calendarActionType: "multiple"` and `calendarId: null`.
  - `calendarIds: [{ id, triggerCondition }, ...]` — an **array of objects** (one routing condition
    per calendar, `triggerCondition` required, **≤50 characters and unique per calendar** in the editor), **not** Conversation AI's flat id array. `>=2` items.
    The compiler normalizes each item to exactly `{id, triggerCondition}`: the server echoes back a
    per-item `slug`, and the public `voice-ai-v3__update-action` additionally **400s** without a
    `name` per item (`"Calendar name is required for each calendar"`) — the internal PUT wants neither,
    so **do not send `slug`/`name`** on this path.
  - `aiDescription`: overall intent-routing text, ≤500 chars (required in multi mode).
  - `fallbackCalendar: true` + `fallbackCalendarId` (must be one of the `calendarIds` ids) for the
    ambiguous/no-match case. Scheduling params (`daysOfOfferingDates`/`slotsPerDay`/`hoursBetweenSlots`)
    and the `collect*`/cancel/reschedule/timezone defaults are preserved from single mode.
  - **The write goes via `PUT /voice-ai/actions/{id}` with `actionParameters` as an OBJECT.**
  - ⚠️ **PUBLIC-API READBACK GAP:** `voice-ai-v3__get-action` does **not** project
    `calendarIds`/`calendarActionType`/`aiDescription`/`fallbackCalendarId` — after a multi-calendar
    write it reads back only `{calendarId:null, daysOfOfferingDates, slotsPerDay, hoursBetweenSlots}`,
    which looks empty/misleading. **Verify only** via the INTERNAL GET
    (`services.leadconnectorhq.com/voice-ai/agents/{id}` → `appointmentBookingAction`) or the builder UI.
  **`class_booking` (group / cohort / multi-day) calendars — VOICE IS UNTESTED (open as of
  2026-07-17).** ConvAI is proven to accept and book one (Day 1 only), but **Voice AI has never
  been fired at a `class_booking` calendar** — nobody has checked whether
  `create-action` / `update-action` even accepts the id, let alone whether it books. **Do not
  extrapolate the chat result to voice.** Verify on a throwaway booking first, and expect the
  Day-1-only behaviour to apply here too. See
  `ghl-pipeline-specialist/references/reference-pipelines.md` §"Adjacent surface:
  `class_booking` calendars".
- **`CAP`** ("Custom Action 2.0" / Custom Action Plugin) — required: `capActionId`,
  `triggerPrompt`, `triggerMessage`, and (validated on the one field the compiler can see)
  `schemaValues.requestBodyValues.webhookUrl.value` must be an `https://` URL.
  `capActionName` defaults to the fixed literal `'customApi'`.
- **`AGENT_TRANSFER_CHILD`** ("Agent Transfer", distinct from `CALL_TRANSFER`) — required:
  `destinationAgentMongoId`, `triggerPrompt`. `speakDuringExecution` / `triggerWorkflowsPostCall`
  default to the capture's observed values (`false` / `true`). Max 3 connected agents per UI.

### What the current builder offers, and what it no longer writes (live-proven 2026-09-28)

- **New Action** lists: Call transfer · Trigger a workflow · Send SMS · Update contact field · Appointment Booking ·
  Send WhatsApp message · Custom Action 2.0 · Agent Transfer · Add MCP. **Send WhatsApp message is a Custom Action
  2.0 (`CAP`, `capActionName: "sendWhatsAppMessage"`)** and needs a connected WhatsApp number. Custom Action 2.0
  opens an in-page builder: Connect to API (Import cURL, endpoint + method, headers, query params, raw JSON body,
  data collection as Form or AI JSON Schema) → Authentication → General → Test & deploy.
- **Legacy `CUSTOM_ACTION` (webhook)** is no longer offered, but the route still stores it:
  `POST /voice-ai/actions {agentId, actionType: "CUSTOM_ACTION", locationId, name, actionParameters: {triggerPrompt,
  triggerMessage, triggerMessageType, apiDetails: {url, method, headers[], parameters[{name, description, type,
  example}], authenticationRequired, authenticationValue}, selectedPaths[]}}` → 201. It lands in `customActions[]`,
  with **no** "Test Webhook" initialisation (that is a legacy-editor rule), and nothing calls the URL on save.
- **Delete one action:** `DELETE /voice-ai/actions/{actionId}/agent/{agentId}` with body `{locationId}` → 200
  `{actionId, agentId}`. The agent's other actions are untouched.
- `DATA_INJECTION` is an enum value only. No form and no parameter shape exist; do not write one.
- **Basic-mode "details to collect": the old field is gone.** `PUT {extractDataFields: [...]}` → **422 "property
  extractDataFields should not exist"**. The new field is `contactFieldActions`. A new agent has the
  advanced mode on. First send `advancedSettingsEnabled: false` with `contactFieldActions: []`: the first save only
  switches the mode, and boxes in it are lost without an error. Then `false` with the boxes stores all four (`name`,
  `email`, `address`, `otherDetails`). Each save replaces the list. With `true` nothing was stored
  (live 2026-12-30). No call was made with it, so collect data with an Update contact field action.
- **MCP servers:** `GET /voice-ai/mcp/servers?locationId=&agentId=` → `{servers[]}` (read, live). Adding one makes
  GHL fetch the tool list from the URL server-side. That was **not** exercised here (no approved endpoint), so the
  add body and the editor limits (name ≤64, timeout 1000–60000 ms) are bundle-derived. Pointing it at
  `services.leadconnectorhq.com/mcp` hands GHL a credential to the sub-account.
- **Templates are marketplace apps.** `GET /marketplace/apps/templates/ai/search?type=voice` (backend host, pages with
  `&skip=`) lists apps, not agents, and Install is `POST /oauth/authorize`, an app grant on the location. This plugin
  does not install them; the user installs one in the UI (Create Agent → Browse Marketplace) and the tools edit the
  agent afterwards.
- **Edit with AI** and the **Prompt Evaluator** are not in the current builder. Its prompt editors are mounted with
  `enable-ai-edit: false`, and #prompt-evaluate exists only in the legacy stepper editor. The routes still answer:
  `POST /voice-ai/ai-generation/prompt-suggestion/stream` (live) and `POST /voice-ai/prompt/evaluate` (bundle-derived).

### ⚠️ `actionParameters` MUST be an OBJECT, never a JSON string

> Live-verified 2026-07-17 (a client account). Applies to **both** `voice-ai-v3__create-action` and
> `voice-ai-v3__update-action`.

Passing `actionParameters` as a JSON **string** fails with a misleading HTTP 400:

```
Cannot read properties of undefined (reading 'constructor')
```

That error names no field and reads like a server bug — it is not. It means the backend tried
to introspect your string's `.constructor` as if it were a parsed object. **Send an object.**
This is the same class of gotcha as Conversation AI's `details`-must-be-object rule; if you
hit an unexplained `constructor` 400 anywhere in the AI surface, suspect a stringified object
first.

### DATA_EXTRACTION in depth (live-proven 2026-07-17)

Captured from the Voice builder UI: **Actions → New Action → "Update contact field" →
_After The Call_ → Save**, which fires `POST /voice-ai/actions` (**not** the agent PUT).

- **`actionType: "DATA_EXTRACTION"` is the _After The Call_ variant** — extraction runs after
  the call ends. `IN_CALL_DATA_EXTRACTION` is the _During The Call_ variant; **its shape is
  still untested** — do not assume it mirrors this one.
- Earlier `422`s on both types were a **wrong-sub-schema** problem, not an API limitation.
- The **public** `voice-ai-v3__create-action` works with this exact object (201 ×6 on real
  fields) — no internal `token-id` call needed for this type.

`actionParameters` (object):

```jsonc
{
  "contactFieldId":         "Qq7ZMgxqom0UpbVXEZYn",
  "contactFieldKey":        "contact.service_interest",
  "contactFieldName":       "Service Interest",
  "contactFieldDataType":   "STANDARD_FIELD",   // or the custom-field data type
  "description":            "What treatment the caller asked about.",
  "actionType":             "DATA_EXTRACTION",  // repeated INSIDE the params object
  "examples":               ["Botox", "Dermal filler"],
  "overwriteExistingValue": false,
  "saveAsAdditional":       true
}
```

Note `actionType` is repeated **inside** `actionParameters` as well as at the body's top
level — both are required.

**`overwriteExistingValue` is a judgement call, not a default.** Set it `false` for fields a
form or human already populated (overwriting clobbers better data with a transcript guess);
`true` for volatile state the latest call is authoritative on (e.g. a preferred time, a call
outcome). For free-text notes, prefer `false` + `saveAsAdditional: true` so calls append
rather than overwrite each other.

### Public vs internal agent representation (do NOT misread this as a wiring bug)

The two GETs return the **same actions in different shapes** — a trap that can look like data
loss:

| Read | Auth | Shape |
|---|---|---|
| `voice-ai-v3__get-agent` (public) | PIT Bearer | **Trims** actions into one generic `actions[]` with slim params |
| Internal `GET /voice-ai/agents/:id` | `token-id` | **Typed groupings** the builder reads: `workflowActions`, `contactFieldActions`, `appointmentBookingAction`, `callTransferActions`, `extractDataFields`, `actionIds` |

**VERIFIED 2026-07-17:** actions created via `POST /voice-ai/actions` (public MCP) **do** land
correctly in the typed groupings **and** in `actionIds`, byte-identical to UI-built actions.
API-built `DATA_EXTRACTION` actions render fine in the builder.

- If the builder appears not to show an API-built action, it is almost certainly a **stale
  builder tab — refresh it** before reporting a bug. The slim public `actions[]` is likewise a
  *view*, not evidence the action failed to wire.
- ⚠️ **Do not generalise this reassurance.** It is the opposite of the `create-ghl-workflow`
  `internal_notification` bug, which is **real**: engine-built notification nodes fire at
  runtime but the builder will not open their editor. "Trust the API, refresh the tab" applies
  to voice actions; it does not apply there.

`VERIFIED_ACTION_TYPES` in `voiceai-ir.mjs` now lists all 7. Only `MCP` ("Add MCP" — the Beta label was dropped in 2026-09)
remains unverified — it needs a third-party OAuth-connect flow, explicitly out of scope per
the capture's `_skipped` note — and passes through as accepted-but-unverified, same as any
other unlisted `actionType`.

## Speech-to-speech agents, languages, test time (live-proven 2026-09-28)

- An s2s model (`llmModel: gpt-realtime-2.1` …) sets `provider: "lc"` and seeds `agentSettings.s2sBehaviour {voiceId:
  "marin", llmModel, totalTokens}`. The header voice then reads `s2sBehaviour.voiceId`.
- `s2sBehaviour {responseDepth, vadEagerness, languages}` **merges**, but `languages` **replaces** the list and is
  stored as base codes (`en-US` → `en`). GHL accepts any string for `responseDepth` (`minimal · low · medium · high ·
  xhigh`) and `vadEagerness` (`auto · low · medium · high`); `update_voiceai_agent` refuses the others.
- An s2s builder has no Transcription / Voice Settings / System Prompts sections. Agent Behavior is "Thinking Mode /
  Eagerness", and the header adds "Validate prompt".
- The agent `language` uses the builder's codes: Spanish, Italian and French are the bare `es` / `it` / `fr`
  (`es-ES` → 422 "Language must be a valid language type"); others are region codes.
- Translation checks are editor-only: GHL stores `translation.enabled` on an English agent and an unknown target.
- The welcome message is ≤ 190 characters and `welcomeMessageMode` is `ai_custom | user_first` (both **server**). The
  agent prompt's word limit is editor-only: a ~2,500-word prompt was stored.
- Test Audio time is **1200 s per agent per day** (`trial-usage?agentId=`).

## Duplicate, folders, delete, test calls (live-proven 2026-09-28)

- **Duplicate:** `POST /voice-ai/agents/{id}/duplicate {locationId}` → `"<name> - Copy"`, with `originId` /
  `rootParentAgentId` set to the source and the actions copied under new ids. It **drops** `endCallConfig.instruction`,
  resets `noResponseConfig`, loses `voiceModel`, and sets `voice.provider` to `ELEVEN_LABS`.
- **Folders:**
  - `POST /voice-ai/folders {locationId, name, agentIds}` creates one; the list is `GET /voice-ai/folders?locationId=&page=
    &pageSize=&sortBy=lastUpdated&includeEmpty=` and carries `agentCount`.
  - `POST /voice-ai/folders/agents/move/{folderId} {locationId, agentIds}` moves agents in.
  - `PUT /voice-ai/folders/{id} {name, agentIds}` renames the folder and sets its members.
  - `DELETE /voice-ai/folders/{id}` keeps the agents (they become unfoldered).
- **Delete:** `DELETE /voice-ai/agents/{id}?locationId=` → 204. 🔴 It **detaches a voice chat widget** connected to the
  agent (the widget's `advanceSettings.voiceAiAgent` reads `null` after; live 2026-09-29) but leaves the widget, which keeps
  loading with no agent behind it — delete or re-point the widget too. On a flow agent's voice agent it leaves the flow
  agent itself (`DELETE /agent-studio/agents/{id}?locationId=`). A later read answers **403** "You are not authorised to
  access this agent!", not 404.
- **Test Audio web call:**
  - `POST /voice-ai/call/create-trial-web-call/{agentId} {testScenario, useGatewayTransport: true}`, then LiveKit.
  - The record is `GET /voice-ai/call/{callId}?locationId=&agentId=` (`transcriptWithToolCalls` shows every
    `action_executed`). Free seconds come from `GET /voice-ai/call/trial-usage` (1200 a day; `payPerUse` is what bills).
  - 🔴 The call binds to the **signed-in user's own contact** (see SKILL.md trap 7).

## Voice chat widgets (live-proven 2026-09-28)

- Create one the way the Deploy tab does: `POST /chat-widget/` (`host: "ai"`) `{locationId, name, chatType: "voiceAiChat",
  version: 2, default: false, deleted: false, creationSource: "voice-ai", settings: {chatType: "voiceAiChat",
  advanceSettings: {aTwoPCompliance: {enableA2PCompliance: false}}}}` → 201. List them with `GET /chat-widget/list?locationId=&offset=&limit=`.
- Connect: `POST /voice-ai/agents/{agentId}/widgets/{widgetId}?locationId=` with body `{}` → 204. Disconnect: `DELETE`
  on the same path. The claim is written on **both** records: the widget's `settings.advanceSettings.voiceAiAgent
  {agentId, agentName, description}` and the agent's `connectedWidgetIds[]`. The Deploy tab renders the connection.
  Call and agent transfers do not apply to a widget, and the builder says so.
- A widget already claimed by another agent is not offered, and connecting it is refused (409 "claimConflict", from the
  bundle). 🔴 Other widgets on the location are not touched by a connect; check that before and after on a shared account.

## The builder's Save (live-proven 2026-09-28)

- Save is one `PUT /voice-ai/agents/{id}?publishAgent=true&mode=update` with a flat body of about 61 keys. Pending
  action writes go first. Every key the user did not change is kept, including the actions.
- 🔴 A Save also writes two defaults that `create_voiceai_agent` never stores: `agentSettings.languages: ["en-US"]`
  and `spamConfig.postCallAnalysis {enabled: false, blockThreshold: 5, notifyMode: "admin", …}`. After a user's first
  save in the UI, an engine-built agent shows those two keys; they are not drift. The `languages` default is the Save
  mapping itself (`languages.length ? languages : [language]`).
- 🔴 **A partial `PUT /voice-ai/agents/{id}` resets `agentSettings.languages` to `[]` unless the body sends `languages`**
  (live-proven 2026-09-30: `{voiceVolume}` alone and `{sendPostCallNotificationTo}` alone each turned `["en-US"]` into `[]`;
  `{languages:["en-US"]}` put it back and moved nothing else). Every other key survives a partial PUT. `update_voiceai_agent`
  sends the stored list along whenever the spec does not name `languages`; with `raw_request`, add it yourself.

## Raw routes and their traps (no typed tool — use `raw_request`, `host: "ai"`; live-proven 2026-09-28)

| Task | Route | Trap |
|---|---|---|
| Dashboard metrics | `GET /voice-ai/dashboard/agents?locationId=&timezone=&timePeriod=&startTime=&endTime=`; `/detailed` also takes `type` (`CALLS`, `ATTEMPTED_CALLS`) and `direction` (`INBOUND`, `OUTBOUND`) | `timePeriod` (`THIS_WEEK`, `LAST_WEEK`, `LAST_7_DAYS`, `THIS_MONTH`, `THIS_YEAR`, `CUSTOM`) and epoch-ms `startTime`/`endTime` are **required** (422 without them); the call log's source select is **Live · Test**: Live (the default) neither counts nor lists Test Audio calls, **Test** lists them with their rating |
| Call logs | `GET /voice-ai/dashboard/call-logs?locationId=&page=&pageSize=` (typed: `get_voice_call_logs`) | returns test calls too, including the operator's contact id. `page` is required and `pageSize` ≤ 50; `sort` is `ascend`/`descend` with `sortBy` `duration`/`createdAt`; `callType` LIVE/TRIAL; `direction` INBOUND/OUTBOUND; `contactId` and `actionType` are comma lists; dates are epoch ms; `query` is refused (422) — no text search. One call: `GET /voice-ai/call/{callId}?locationId&agentId` (callId = the row's `_id`). The row's Call Recording player downloads `{CONVERSATIONS}/messages/{messageId}/locations/{loc}/recording` (phone calls only); Export is a client-side CSV of the rows. Outbound queue: `GET /voice-ai/dashboard/pending-call-logs` (cursor `after`; `status` not validated server-side) |
| Agent list with folders | `GET /voice-ai/agents/agents-with-folders?locationId=` | — |
| Folders | see "Duplicate, folders, delete, test calls" | deleting a folder keeps its agents |
| Duplicate / delete / bulk delete | `POST /voice-ai/agents/{id}/duplicate`, `DELETE /voice-ai/agents/{id}?locationId=`, `POST /voice-ai/agents/bulk-delete {locationId, agentIds}` | the duplicate drops hangup prompt / hold phrases / voiceModel; after a delete a read is **403**, not 404; the Delete modal lists "Agents that can transfer to this agent" (they get disconnected); the list's Bulk Actions are Move to Different Folder and Delete only |
| Voice library | `GET /voice-ai/voices/all?locationId=` | `voiceId` is the 20-char providerVoiceId, not the 24-char `_id` |
| s2s voices | flat `voiceId` on an s2s agent → `s2sBehaviour.voiceId`; 10 OpenAI voices (marin, cedar, ash, ballad, coral, sage, verse, alloy, echo, shimmer) | an unknown name answers 200 and is **silently not stored** |
| Community voices | `GET /voice-ai/voices/search?provider=elevenlabs&query=&locationId=`, `POST /voice-ai/voices/import/{providerVoiceId}?companyId=&provider=`, `GET /voice-ai/voices/my-voices?locationId=&companyId=`, `GET /voice-ai/voices/{recordId}/agents?companyId=` | **10 imports per account**; delete is keyed by **providerVoiceId**: `DELETE /voice-ai/voices/my-voices/{providerVoiceId}?companyId=` (the record id 404s) |
| Test call (Retell agents) | `POST /voice-ai/call/create-trial-web-call/{agentId} {testScenario, useGatewayTransport: true}`, live transcript `GET /voice-ai/call/live-transcript/{agentId}/{callId}` (event stream), `GET /voice-ai/call/{callId}?locationId=&agentId=`, `GET /voice-ai/call/trial-usage?agentId=&locationId=` | 1200 free s per **agent** per day; `payPerUse` bills; 🔴 binds to the operator's own contact |
| Test call (GHL-native / speech-to-speech, provider `lc`) | `POST /voice-ai/streaming/web-call/setup {agentId, locationId, trialCall: true, contactId?, payPerUse?}` → `{sessionToken, wsUrl, transportSource "web", transport webrtc\|websocket, callId}` | setup alone writes a call record (`call-attempted`) but no call-log row, uses no trial seconds and bills nothing (live 2026-09-29); the call needs the browser to open `wsUrl` with microphone audio. Never log `sessionToken` / `wsUrl` |
| Generate with AI (form helpers) | `POST /voice-ai/actions/generate-with-ai/ai-description/stream {calendarIds, locationId}` (plain text), `…/trigger-prompts {calendars[{id, existingTriggerPrompt}], generateOnlyEmpty, locationId}`, `…/generate-contact-field {locationId, contactFieldId, contactFieldName, contactFieldKey, contactFieldDataType}`, `…/generate-contact-field-example {…+ triggerPrompt, existingExamples[], exampleIndex}` | every call answers **201**: read `success`. 🔴 The calendar pair needs **active** calendars ("No valid calendars found" otherwise). Nothing is saved: put the text into the action yourself. No AI meter moved (live 2026-09-29) |
| Action helpers | `POST /voice-ai/actions/test-webhook` (legacy custom action's Test Webhook: calls the user's URL), `GET /voice-ai/actions/incoming-transfers?…`, `DELETE /agent-execution/actions/{capActionId}?locationId=` (a Custom Action 2.0 definition), `POST /agent-execution/actions/custom-api-test-webhook {url, method, headers, body, authentication{type:"api_key", apiKeyHeader, apiKey}}` (Custom Action 2.0 / Custom API Test: GHL calls the URL) | the last one is live-proven (2026-09-30); the others bundle-read, not executed |
| Custom Action 2.0 save (CAP) | `POST /agent-execution/actions {actionName:"customApi", actionEntity:"custom-api", …, schemaValues{requestBodyValues{webhookUrl, httpMethod, headers, apiTimeout, retryOnFailure, authentication{…}}}, extensions{triggerMessage}}` then, at the builder's own Save, `POST /voice-ai/actions {agentId, actionType:"CAP", name, actionParameters{capActionId, capActionName, triggerPrompt, triggerMessage, schemaValues}}` and the agent PUT | live-proven 2026-09-30. 🔴 Two writes, the second deferred; both bodies carry the API key, which the internal tool refuses in arguments: make the action in the editor. The read redacts the key (`"<redacted>"`) |
| Buy a number / attach it | `GET /phone-system/numbers/location/{loc}/available?countryCode=US&numberTypes=local,tollFree`; `POST /phone-system/numbers/location/{loc}/purchase {addressSid, bundleSid, countryCode, numberType, phoneNumber, stripeAccountId, locality, region, paymentIntentId:null, paymentMethodId, fingerprintId, skipLocationKYC}`; the Deploy tab's Save: `PUT /voice-ai/agents/{id}?publishAgent=true&mode=update` with `inboundPhoneNumber` and `inboundNumbers` | live-proven 2026-09-30 (one local US number, US$1.15/month). 🔴 "Proceed to Buy" IS the purchase; the first number becomes the location's DEFAULT sender for workflow SMS/calls; US SMS needs A2P 10DLC; the standalone `PUT …/phone-number` was not exercised |
| MCP servers | `GET /voice-ai/mcp/servers?locationId=&agentId=`; `POST /voice-ai/mcp/server {agentId, locationId, mcpServer{name, url, timeout_ms, headers[{key,value}], query_params[{key,value}]}}`; `GET /voice-ai/mcp/tools?agentId&locationId&mcpId` (GHL calls the URL); `POST /voice-ai/mcp/tools {agentId, locationId, tools[{mcp_id, name, description, trigger_prompt, response_variables, speak_after_execution, speak_during_execution, execution_message_description}]}`; `PUT\|DELETE …/server` source-derived | add, tools fetch, tool attach and read-back live-proven 2026-09-30 (not run on a call). 🔴 The editor's URL field adds `https://` itself (a pasted `https://…` doubles); a header value is redacted on read; the internal tool refuses a bearer value in arguments, so add a server that needs a header through the editor. GHL's own MCP is `https://services.leadconnectorhq.com/mcp` |
| Call feedback | `PATCH /voice-ai/call/{callId}/feedback?locationId=&agentId= {isPositive, feedbackOptions[], additionalComments}` | **write-once** (409 on a second); a comment on a positive rating was dropped |
| Pricing estimate | s2s agents: `GET /voice-ai/agents/{id}/s2s-tokenizer?locationId=` → `{model, unitPricePerMinute, surchargePerMinute, pricePerMinute, segments {prompts, tools, injections}, total, limit}` (the builder's "1.2k/15k tokens · $0.20/min") | a text agent answers **400** (its range is computed in the browser from the bundle's price table); not stored, and it follows the stored prompt |
| Translate the prompt | `POST /voice-ai/translate/ai {text, target}` → `["…"]` | the builder pastes the **array wrapper** `["…"]` into the prompt: strip it before saving |
| Edit with AI | `POST /voice-ai/ai-generation/prompt-suggestion/stream {agentId, improvementPrompt, selectedText, fullPrompt}` | returns only the rewritten selection; saves nothing |
| s2s prompt check | `POST /voice-ai/agents/{id}/s2s/prompt-validate {locationId}` → `{mode, fem, bem, prompt, changes[], warnings[], confidence}` | saves nothing |
| Performance summary email | `GET/PUT/DELETE /voice-ai/performance-report/settings/{agentId}`, `GET …/preview?frequency=`, `POST …/dispatch {force: true}` (test send) | the stored timezone is the agent's, whatever is sent; the test send emails the recipients |
| System-prompt sections | `GET /voice-ai/agents/{id}/prompts/defaults` (the default texts) | `prompts` stores only `personality, appointmentBooking, dateAndTimeAwareness, numericAndEmailHandling, emailConfirmationProcess`; `endCall*` / `greetingRule` answer 200 and are **dropped** (the hangup and spam prompts are `endCallConfig`). `update_voiceai_agent` writes `prompts` (merge; null resets) |

## Feature flags and background sound (source-derived, build 707)

- **Flags:** the builder reads 25 `voiceAI.*` flags:
  - agentTransfer, agentUpgrade, aiMarketplaceTemplates, appointmentBooking, builder, customActions, enableS2S,
    endCallTool, exposeSystemPrompts, flowBasedBuilder, knowledgeBase, mcp;
  - multiCalendarSupport, multilingual, noiseCancellationBackchanneling, outboundCalling, performanceReporting,
    promptEvaluator, promptOptimizer, sendWhatsAppMessage, separateDuringPostActions, skipContactConsent,
    updatedPricing, voiceClone, voiceImport.

  A missing control in the UI is usually a flag, not a missing feature.
- **Background sound:** `agentSettings.backgroundSound` is one of `coffee-shop · convention-hall · summer-outdoor ·
  mountain-outdoor · static-noise · call-center`, or unset. With a sound on, `ambientSoundVolume` defaults to 1.
- **Update contact field during the call:** the form's "During The Call" radio stores `IN_CALL_DATA_EXTRACTION`
  (flag `separateDuringPostActions`), and "After The Call" stores `DATA_EXTRACTION`.
- **Booking toggles and their defaults:** `collectEmail` true; every other `collect*` false; `daysOfOfferingDates` /
  `slotsPerDay` / `hoursBetweenSlots` 3; `timezoneSelection` `userAgent`; `fallbackTimezone` `askUser`;
  `onlyShareBookingLink`, `respectCalendarAutoConfirm`, `cancelEnabled` and `rescheduleEnabled` all false.

## Driving `voiceai-compiler.mjs`

```js
import { compileVoiceAiAgent, compileVoiceAiUpdate, compileVoiceAiS2sFollowUp, compileVoiceAiAction } from './engine/voiceai-compiler.mjs';

// Step 1: create — body {locationId, folderId?}; the server returns a default agent. The full IR is validated up
// front, and any key it cannot apply is refused (SPEC_KEY_UNAPPLIED).
const { create, actions } = compileVoiceAiAgent({
  agentName: 'Front Desk', agentPrompt: '...',
}, { locationId });

// Step 2: the builder-save PUT for the NEW agent (every omitted field gets the compiler's default — right for a fresh
// agent, wrong for an existing one: use update_voiceai_agent / compileVoiceAiPartialUpdate there).
const upd = compileVoiceAiUpdate(ir, { agentId, locationId });
// Step 3, speech-to-speech only: s2sBehaviour in a second PUT, once the first has switched the provider to "lc".
const s2s = compileVoiceAiS2sFollowUp(ir, { agentId, locationId }); // null when the IR has none
```

The Voice AI PUT merges a partial body at the top level (measured 2026-09-28); the create uses the builder's full
field list because it is configuring a fresh default agent, and `update_voiceai_agent` sends only the keys asked for.
