# uxie-ghl-internal-mcp

MCP server exposing the `uxie-ghl-factory` plugin's proven GoHighLevel **internal-API**
engines as schema-validated tools. Complements the plugin's skills — the specialists
design, this server executes.

**Status: shipped in `uxie-ghl-factory` since 0.8.0 (17 tools then, 83 as of 0.82.0; <!-- doc-counts:tools -->198<!-- /doc-counts --> now, as of <!-- doc-counts:asof -->2026-12-29<!-- /doc-counts -->, from `scripts/doc-counts.mjs`). The original 17 were all LIVE-PROVEN on GROM AU (2026-07-21); every tool added since carries its own `proof:` label in `tool-descriptions.json`.**
Every tool has been driven against a real account through a real MCP stdio session — see the
per-tool ledgers below: the read tools; the confirm-gated workflow writes (`build_workflow`,
`edit_workflow`, `publish_workflow`, `fast_forward_contacts`, non-GET `raw_request`); the
memberships tools (`list_courses`, `build_course`); and all three AI-agent create tools
(`create_convai_agent`, `create_voiceai_agent`, `create_studio_agent`). The 2026-07-21
code-review fix set — agent-verification hardening (D1/D2/D3), server-core credential-leak and
error-classification fixes (SC1–SC4), and the membership sub-object key guard (MF2) — was
re-proven live through the real server before shipping (see the 0.8.0 re-proof note below).

## Credential model

Credentials live in a **file on your machine**, written by the agent-driven capture flow
(`/uxie-ghl-factory:internal-connect`, which builds on `docs/auth-jwt-capture.md`). They are never
accepted as a tool argument, never logged, and never echoed in a response or error.

- Default location: **`~/.uxie-ghl-internal-mcp/tok.txt`** (`DEFAULT_TOKEN_FILE`). Override
  with `GHL_INTERNAL_TOK_FILE=<path>` or the `set_token_file` tool (a **path**, never a token — a
  JWT-looking value is rejected without echoing it back).
- The file is re-read **on every call**, so re-capturing mid-session works with no restart.
- JWTs last ~1 hour, and **since 0.45.0 the server renews them itself.** When a call finds the
  bearer alive but within 5 minutes of expiry, the gateway first calls GHL's own
  `GET /oauth/2/login/current` with the current bearer (fresh 60-minute `authToken`), exchanges
  the Firebase custom token it returns for a fresh `token-id` at Google's identitytoolkit, and
  rewrites the token file atomically — both credentials, no browser, no restart. The Firebase
  web key that exchange needs is GHL's public client key; it is **captured, not shipped** — the
  capture records it as a `firebase-key:` line in the 0600 token file (or set
  `GHL_INTERNAL_FIREBASE_KEY`). A file without one still renews the bearer; only the token-id
  waits for the next capture. One in-flight
  renewal is shared by concurrent calls and attempts are at least 60s apart (rapid repeats were
  measured to log the browser profile out). `GHL_INTERNAL_AUTO_RENEW=0` disables it. A renewal
  failure never fails the call; the call proceeds on the credentials it has.
- **After an idle, the chain restarts itself (0.46.0).** The same session call also hands back a
  **30-day** refresh token, kept as a `refresh-token:` line in the token file and replaced with a
  fresh one on every renewal. When a call finds the hourly token already dead, the gateway
  exchanges the 30-day token at GHL's own `POST /oauth/2/login/token` for a fresh hourly one,
  then runs the hourly path on it to renew the AI-side token too. No browser. Any use inside 30
  days resets the clock, so `TOKEN_EXPIRED` now means one of two things: the token file predates
  0.46.0 and has no refresh line yet (one capture fixes that for good), or the plugin sat unused
  for over 30 days. Both still need `/uxie-ghl-factory:internal-connect`, once.
- A renewal also records the agency's `companyId` in `agency.json` beside the token file if none
  exists yet — the value `internal-connect`'s `bind`/`audit` modes need and cannot read from a JWT.
- Capture is from the **AI Agents surface** (`app.gohighlevel.com`), which yields a Bearer
  **and** the `token-id` the AI tools need. **Live-proven (GROM AU, 2026-07-21):** that same
  Bearer also authenticates the workflow/backend surface (`list_workflows` → 45 workflows),
  so one capture covers every tool family — no separately-scoped workflow token needed.

## Location binding

One GHL login serves many client sub-accounts, and the JWT carries no location claim — the
credential cannot tell them apart. `GHL_INTERNAL_LOCATIONS=<id>[,<id>...]` declares, per registration,
which accounts it may act on: a **comma-separated list** of location ids, set the same way as
`GHL_INTERNAL_TOK_FILE` (`-e GHL_INTERNAL_LOCATIONS="<id>,<id>"` on `claude mcp add` — a folder's
*first* registration only, since a second one rewrites the whole entry; on an existing registration
see below — or the equivalent `env` entry for other stdio clients).

**Set and check it with `/uxie-ghl-factory:internal-connect`, not by hand** — it discovers the agency's
accounts, proposes the list, and writes it additively, where a second `claude mcp add` would rewrite
the whole entry and drop `GHL_INTERNAL_TOK_FILE` with it.

- **Unset (the default) means every read stays available and every write is refused** with
  `LOCATION_UNBOUND`, whose remediation names a `claude mcp add` command to bind the registration —
  correct for a first registration, but on an existing one it rewrites the entry, so run
  `/uxie-ghl-factory:internal-connect` rather than pasting it. A registration that has not declared
  its locations cannot be trusted to write to the right one.
- **Set, any call naming an account outside the list is refused** with `LOCATION_FORBIDDEN` —
  this applies to reads as well as writes. A bound registration is scoped to the accounts it
  declared; it does not keep reading everywhere else the credential happens to reach.
- Neither code is a credential problem — re-capturing the token does not help either one; see
  `core/instructions.mjs` for the guidance shipped to the agent.
- **A registration that migrated `GHL_INTERNAL_TOK_FILE` but left the old `GHL_LOCATIONS` set
  (0.43.0's rename) is refused with `LEGACY_LOCATIONS_ENV`** — on reads as well as writes. An
  unbound registration's reads pass by design (see the point above), so leaving the old name in
  place would silently widen reads from the registration's intended bound set to every account
  the credential reaches, while writes kept looking safe because they were already refused.
  Checked from the old name's presence only, never its value.

**Guard limits.** The binding guard sits at the MCP tool choke point — it does not reach the
plugin's standalone CLI scripts, which call the GHL backend directly with a location id passed
as an argument and their own token file, entirely outside this server:
`skills/create-ghl-workflow/scripts/build.mjs`, `skills/ghl-workflow-fast-forward/scripts/ff.mjs`,
and `skills/ghl-memberships/scripts/cli-gateway.mjs`. Any agent with shell access can still reach
those accounts through that path. Closing it is separate, unstarted work.

**An object of another account, named by its id alone** (`core/foreign-accounts.mjs`). HighLevel opens it for
every login that reaches its account, so a bound server looks at two things, for every tool:

- **Whose the record is.** Each answer that names another account (`locationId`, `location_id`, `altId`) stops
  the tool: it shows nothing, writes nothing, and no later request of the same call leaves. A list with rows of
  two accounts is an error, never a shorter list. The snapshots of an agency and the notifications of a user
  hold many accounts on purpose and stay readable.
- **The other accounts of this login.** An id of one of them is refused anywhere in the arguments, the path, the
  query and the body, also encoded and on a path that the catalogue does not know. An id that already stands at
  the same place of the same stored object may be saved again; one that the call adds is refused. A request that
  only checks its body (`validate-workflows`, `validate-assets`, the code test, the preview of a schedule) is no
  save: there it is enough that this call has read the id at the same place. A tool that copies our own content (the
  restore of a version, a copied trigger, a global section, the settings of a funnel) says from which record: then
  the same place in that record counts. `raw_request` has neither. The address of
  a picture (`msgsndr/<id>/`, `filesafe.space/<id>/`) opens for everybody and does not count in arguments and
  bodies. The server reads the list once for a login (`GET /locations/search`, one request for each 200
  accounts), only when a call holds something that can be such an id. It keeps only the ids, in memory, and
  its refusals name none. An answer of HighLevel can still hold one: the user records, the list of snapshots, the
  text of an error. A read waits two seconds at most for the list, a write 15. `auth_status` says under
  `otherAccounts` whether the list is there.

**A write of `raw_request` to an object.** The server remembers the ids of the records and rows that came in
answers of its own account (the answer of a `POST` that only repeats an id does not count). The rows of a list
count also when they do not name an account, if the request names this account at a place where HighLevel reads it
(`locationId`, `altId` with `altType=location`, the `{locationId}` of a catalogued route, `/locations/<id>`), or
stands below an object that is known as ours (`/contacts/<id>/notes`), and names nothing else. A row inside such a
record is known as what it is: a row of `stages` as a stage, for a field like `pipelineStageId`, and as nothing
else. The server writes to an object that it knows at once. Every other object in the path is read first, each by its
own `GET`: a foreign owner ends the call, and a read proves only the object that it asked for. An own account in
the path is no proof; it is enough only when the `GET` of the exact path answers with the object and names nobody.
The objects that the query and the top of the body name are not read: a field like `id`, `ids` or `template_id`,
and any other value, list item or key that is exactly an id. They are known from an answer, or stand at the same
place of the stored object. Everything else is refused, and the refusal names what to look at: a list of the
account, or the list below the object in the path; then the same call goes through. `ownerUnknown:"checked"` is for an object that no list shows: it counts
for one call and is not remembered. A `#` in the path is refused.

**What a raw save leaves out.** On some routes HighLevel empties the fields that a save does not name, and answers 200.
`core/route-saves.mjs` holds what live saves have shown, one row for each route. `raw_request` reads the object before
a save on such a route (custom values, custom fields, calendars). When a filled field is not in the body, it refuses and
gives the content to send in `data.keep` (`data.openHours` for a calendar) and the typed tool that keeps it. A field
that is named with null or an empty value is emptied on purpose. Where nobody has seen what happens to the rest (tags,
events), the save goes out and its answer says so in `note`.

**A page.** The content and the versions of a funnel page name no account. Before the first of them, the server reads
the record of the page (`GET /funnels/page/<id>`), which does: a foreign page is not shown and not written to a file.

What stays open: any other object whose answers never name an account, opened by the other tools by its id alone,
looks the same as one of ours. An account that was made after the server read the list is not known by its id until the
next start; its objects still name it. An unknown id deeper inside a raw body is not asked for. And while the
list is not there (`otherAccounts.layer` is not `on`), an account inside a path that the catalogue does not know,
or behind a `%2f`, is not seen. Such a write still requires `confirm: true`. `push_snapshot` does not ask the
account that a snapshot was made from when the server is not bound to it: a push with workflows is then refused,
because a published one arrives live, and goes on with `allowPublishedWorkflows: true`.

## Install / registration

This server ships **inside** the `uxie-ghl-factory` plugin as a **self-contained bundle**
(`dist/server.mjs`, deps included), so it boots with just `node` — **no `npm install`**.

It is registered **per-project, not globally** — a plugin `.mcp.json` would load it in every
folder against one credential, which is wrong when you operate multiple GHL accounts across
different folders. Instead:

- **Claude Code:** run `/uxie-ghl-factory:internal-connect` in the folder you want it. It registers a
  project-scoped server (`claude mcp add --scope local`) pointing at a stable launcher
  (`~/.uxie-ghl-internal-mcp/launch.mjs`, which resolves the newest installed plugin build so
  version updates don't break the path), captures that account's token to a project-local file
  (`.ghl/uxie-ghl-internal-mcp-tok.txt`, gitignored), and sets `GHL_INTERNAL_TOK_FILE` to it. Each folder
  gets its own server + account. First registration triggers a one-time workspace-trust prompt.
  The capture opens a **browser profile derived from that token file**
  (`~/.uxie-ghl-internal-mcp/profiles/<project>-<hash>`; `GHL_INTERNAL_PW_PROFILE` overrides,
  `--print-profile-dir` prints it) — before 0.51.0 one profile was shared by every folder, so the
  agency logged in last was the agency the next capture ran in. A fresh profile means one login
  per client, once. Browser MCP servers have the same hazard and are not covered by this: give
  `@playwright/mcp` (`--user-data-dir`) and `chrome-devtools-mcp` (`--userDataDir`) a per-project
  directory too, or one Chrome session spans every client on the machine.
- **Other stdio clients** (Codex, Cursor, Desktop): register it yourself per project, pointing at
  the stable launcher (or the versioned bundle directly) and setting `GHL_INTERNAL_TOK_FILE`:
  ```toml
  # ~/.codex/config.toml
  [mcp_servers.uxie-ghl-internal-mcp]
  command = "node"
  args = ["<home>/.uxie-ghl-internal-mcp/launch.mjs"]
  env = { GHL_INTERNAL_TOK_FILE = "<project>/.ghl/uxie-ghl-internal-mcp-tok.txt" }
  ```

**Developing on the server?** `stdio.mjs` + `core/` are the source; `dist/server.mjs` is the
shipped bundle. After changing source, run `npm install` (dev deps) then `npm run build`, and
commit `dist/` — a test rebuilds-and-diffs so a stale bundle can't ship.

## Tools

| Tool | Operations |
|---|---|
| `set_token_file` / `auth_status` | — (credential state; claims only, never the token) |
| `list_workflows` | `GET /workflow/{loc}/list` |
| `get_workflow` | summary + step count (use `export_workflow` for the graph) |
| `get_workflow_digest` | a compact read of one workflow: identity, version, a structural fingerprint, the trigger set, ONE line per step (wiring, refs, merge tags, text preview, owning branch) and the linear chains — roughly a tenth of `export_workflow` |
| `search_merge_tags` | the builder picker's 442 static merge tags ranked against a phrase, plus this account's own custom fields and values when a `locationId` is given (no network without one) |
| `export_workflow` | workflow body + triggers + sticky notes |
| `get_workflow_logs` | executions, per-step counts, enrollment roster; `executionId` = one run's full step trace; every `ai_agent` step's row lists its `threadId` in `agentThreads[]`; `includeAgentTrace: true` (needs `executionId`, refused without it) additionally fetches each thread's full agent trace — opt-in, one run at a time, the trace carries the model's input/output INCLUDING CONTACT DATA |
| `get_workflow_runtime_window` | one workflow's complete, evidence-qualified runtime window (see **Audit profile**) |
| `list_workflows` | the whole roster walked to a reconciled terminal proof, shown as short rows, 100 per page; `details:true` gives the full rows; optional `status`/`search` filter the walk (see **The receipt-gated composites**) |
| `get_ai_configuration_bundle` | the AI agents of the account: `view:"checks"` names each fault with its place and repair, one line for each agent; without `view` every setting of all agents and no check, which needs more reads; `agentId` for one agent with both (see **Audit profile**) |
| `get_contacts_at_step` | contacts parked at or processed by one step, paginated to the reported total |
| `get_workflow_stats` | the builder's Stats view as data: per-step SMS/email aggregates, per-trigger attempted/matched, contacts per step (last 30 days), and `splits[]` — per-path entered counts for every A/B split, not windowed by `days` (`includeSplits:false` skips them) |
| `list_workflow_versions` | version history (saved/published snapshots, newest first; 30 days or last 10) |
| `get_workflow_version` | one version snapshot with its full step graph, by number or id |
| `get_trigger_logs` | why a trigger did/didn't fire: per-contact attempts with qualified, failedReason, actual vs expected value, plus ranked top-failed-reasons |
| `get_account_workflow_overview` | the Workflow Overview page as data: location counts, weekly enrollment, Needs-Review list + error-email settings, batched enrolled/finished totals; `includeTriggerCounts: true` (default false) adds per-workflow trigger attempted/matched for the last 30 days and flags `neverMatches` — one call per workflow, since GHL's count route sums whatever id list it's given |
| `test_custom_code` | run Custom Code in GHL's sandbox with sample inputData (the builder's Test button) — output validity + console, nothing touched |
| `validate_workflow` | GHL's own server validator (the builder's live check) over the stored document or an edited `templates` array, with the stored triggers — `valid`, the failing `layer`, rule/step/message; writes nothing |
| `pin_webhook_sample` | POST a sample to an inbound_webhook trigger's receiving URL, pin it as the trigger's reference, return its `{{inboundWebhookRequest.*}}` tags — preview + `confirm` (it REPLACES the active reference) |
| `list_account_entities` | pipelines, calendars, users, forms, custom fields (all models), AI agents, workflows, custom values, trigger links, offers/products, SMS + email templates, store products, coupons, phone numbers, funnels, Facebook pages, document templates, object schemas — the resolver's 20 entity kinds |
| `list_marketplace_apps` | third-party apps INSTALLED in a location, with each app's triggers/actions — `key`, `version`, `templateId`, full `customVars`/`inputs` schema (`compact:true` by default) |
| `list_courses` | course summaries with status and available chapter/lesson/offer counts |
| `build_course` | no-call validation preview; confirmed course build with created IDs, verification and cleanup evidence |
| `build_workflow` | draft creation and verification; never publishes (HighLevel itself publishes the flow of a chat bot: `botFlow` says if its trigger is on); runs every custom_code step in GHL's sandbox first (saves the real output; `strictCustomCode` aborts on failure); `pinWebhookSample` pins `spec.sampleWebhookPayload` as each inbound_webhook trigger's reference |
| `edit_workflow` | read-only preview; writes require `confirm: true` and never publish; runs the build path's validation ladder pre-write — workflow + graph-context rules, GHL's asset-reference validator (`ignoreAssetErrors` hatch, stamped `phase: pre-write` and re-run over the persisted document after the write), the measured field caps (`allowOverCap` hatch), the custom-code sandbox on touched `custom_code` steps (`strictCustomCode`/`skipCustomCodeTest`), account-readiness signals, and a persisted required-field check in the round-trip verify. OP KEYS ARE STRICT — an unknown key refuses the call by name. Trigger writes are verified against what the CALLER asked for and against the server's own `date_updated` stamp, never against the engine's intent; a patch that changes nothing is a NOOP, not a write |
| `repair_workflow` | full-document replacement of `workflowData.templates` with EVERY edit guard (association, required fields, dangling refs/parentKeys, goto loops, dead branches, workflow rules, merge tags) AND the build path's pre-write ladder over the steps the repair changes (graph-context rules, action schema, asset validator with `ignoreAssetErrors`, custom-code sandbox with `strictCustomCode`/`skipCustomCodeTest`, readiness, persisted required fields + opportunity intent), then the plain PUT and a round-trip verify — the sanctioned replacement for a hand-rolled PUT; `expectedVersion` refuses a stale read |
| `update_convai_agent` | READ-MERGE-WRITE for an existing Conversation AI agent: `GET` the record, overlay the spec, apply the builder's own bot-type cleanup, `PUT` the WHOLE record, re-read, and diff every field the update did not set — a partial PUT resets omitted agent-level booleans, so a partial is never sent |
| `publish_workflow` | read-only publish preview; publishing requires `confirm: true` |
| `list_workflow_folders` | workflow folders (`type=directory`), or one folder's contents plus its own name |
| `create_workflow_folder` | read-only preview; creation requires `confirm: true`, verified by read-back |
| `duplicate_workflow` | read-only preview; duplication requires `confirm: true`; clone lands DRAFT with triggers cloned but INACTIVE |
| `move_workflows` | read-only preview naming the destination folder; moving requires `confirm: true`, refuses published workflows without `allowPublished: true`, verifies `parentId` by read-back |
| `rename_workflow` | read-only preview of old → new names; renaming requires `confirm: true`, uses GHL's dedicated rename route (no step re-validation), refuses folder ids and blank names before sending, verifies each name by read-back |
| `restore_workflow_version` | roll a workflow back to a version-history snapshot the way the builder's version drawer does: delete the current triggers, recreate the version's triggers as inactive drafts, save the version's steps, settings and name with `isRestoreRequest: true`. Always lands as a DRAFT. Target proof: the workflow id AND its current name. Refuses a published workflow, contacts active in any step, and the current version, like the builder. Previews the step, trigger and settings diff; `confirm: true` writes and reports `verified` from a read-back |
| `create_custom_field_folder` | read-only preview listing existing folders; creation requires `confirm: true`; duplicate names are caught before the write and report the existing id |
| `set_workflow_error_alerts` | who GHL emails when a workflow step fails, and the on/off switch — LOCATION-WIDE. `users` ADDS recipients: every agency and location admin is emailed by default (GHL's copy), so an empty list means admins only. GHL's route REPLACES the recipient list, so this reads the current list, merges `addUsers`/`removeUsers` into it, previews by default, writes on `confirm: true` and reports `verified` from a read-back; an id that is not a user of the location is refused before any write |
| `fast_forward_contacts` | read-only parked-enrollment preview; selective requeue only with `confirm: true`; refused past an email or SMS that waits for the send window, until `skipHeldMessage: true` |
| `raw_request` | GET escape hatch; refuses five call shapes with no legitimate version (measured to do silent damage or nothing); other non-GET methods require `confirm: true`, whose preview carries the route's measured `trap` note when one is known, and return partial-progress evidence. Separately (not one of the five — payload-scoped, not path-scoped, and no confirm hatch), any write whose body carries the scrubber's redaction placeholder is refused, naming the offending step(s); the same guard also covers `edit_workflow` and `repair_workflow`'s whole-document writes — see PROPOSAL-redacted-payload-guard.md |

### Workflow folders: two upstream quirks the tools hide

Both verified live 2026-08-18, including the negative cases.

**Folders are `type: "directory"`.** The workflow list endpoint serves folders and workflows
from one route, discriminated by `type`. `?type=folder` is not rejected — it returns `count: 0`,
which is indistinguishable from "this account has no folders", and is why the folder list was
believed not to exist. `list_workflow_folders` sends `type=directory`; passing `parentId`
instead lists that folder's contents and echoes `folderName`, which is the only way to confirm a
folder id means what you think before filing anything into it.

**The batch move cannot reach root.** `PUT /workflow/{loc}/move` takes many ids in one call but
requires a real folder: `parentId` of `null`, `""` and the sentinel `"root"` all return
404 `Parent directory not found`. Only the single-item `PUT /workflow/{loc}/move-directory/{id}`
accepts `parentId: null`. So `move_workflows` sends one batch call to file INTO a folder and
fans out one call per workflow to move OUT to root — and verifies either way by reading
`parentId` back off each record, because both routes answer only `{"msg":"Updated successfully"}`.

`company_id` / `company_age` are accepted but not required on the folder-create or duplicate
bodies (verified by omitting both; the server fills them from the location), so no tool asks a
caller for them and none spends a read fetching them.

### Custom-field folders: AI host, Bearer rail

`create_custom_field_folder` is the one write that leaves the workflow backend. It targets
`services.leadconnectorhq.com` — but on the **plain Bearer rail, not the dual-credential
`ai` rail.** The browser call that was captured carried a `token-id`; resending it with that
header removed still returned 201, so the tool does not ask for one. Requiring it would have
locked out every caller holding only a location JWT, for a write that never needed it.

Two more facts the tool hides, both measured:

- **`model` is `contact` or `opportunity`, and nothing else.** The server answers anything
  else with `400 Model value need to be either 'contact' or 'opportunity'`. Other models
  (e.g. `business`) exist on folders already in an account but cannot be created here, so
  the tool refuses them locally rather than spending a request to learn that.
- **Folder names are unique per location per model.** A duplicate is a `400 Folder already
  exists` carrying `meta.existingId`; the tool checks before writing AND handles the raced
  case, reporting the existing folder's id either way instead of a bare status.

🔴 Folder reads answer under **`customFieldFolders`**, not the sibling `customFields` key —
that one holds the FIELDS and comes back empty for a folder query, which makes a folder that
*was* created look like it never was.

### The credential guard vs. signed storage URLs

Every tool argument is scanned for credentials and every result is scrubbed, so a token can
never reach the MCP transcript from either direction. One narrow exemption exists, and it is
load-bearing: a GHL workflow document legitimately carries **signed Google storage URLs** —
`fileUrl` at the top level, `attributes.previewUrl` on email steps — each ending in
`?…&token=<uuid>`. The labelled-secret rule read that as a credential, so `raw_request` could
not PUT back any document it had just GET'd, and the scrubber mangled the URLs on the way out.
That removed the escape hatch for exactly the cases the typed tools do not cover, and stripping
the fields is a one-way door: once `fileUrl` is gone you cannot PUT it back either.

URLs on `firebasestorage.googleapis.com` / `storage.googleapis.com` are therefore exempt from
the **labelled-value** rule only. They are storage pointers the API itself just handed us, not
user secrets. The JWT (`ey…`) and `Bearer …` rules still apply everywhere, including *inside* a
storage-shaped URL — a firebase download token is a UUID and is never JWT-shaped, so nothing
real is smuggled out through the exemption. `test/raw-request-storage-url.test.mjs` holds both
halves of that line.

## Error contract

Every tool returns `{ ok, code?, detail?, remediation?, data? }`. Codes are stable and
machine-branchable:

| Code | Meaning |
|---|---|
| `TOKEN_MISSING` | no/unreadable token file, or a credential passed as an argument |
| `LEGACY_TOKEN_FILE_ENV` | this registration sets the old `GHL_TOK_FILE` (renamed to `GHL_INTERNAL_TOK_FILE` in 0.43.0) but not the new one — refused rather than silently falling back to the shared default token file |
| `TOKEN_EXPIRED` | JWT `exp` passed, or upstream 401/403 |
| `VALIDATION_FAILED` | unsupported argument fields, or upstream 422 |
| `VERSION_CONFLICT` | upstream 409 — re-read for the current `version` |
| `RATE_LIMITED` | upstream 429 |
| `CONFIRM_REQUIRED` | a gated operation needs `confirm: true` |
| `PREVIEW_STALE` | fast-forward preview token is missing or no longer matches fresh parked state |
| `ENGINE_ABORT` | engine threw — usually a spec or dependency problem |
| `VERIFY_FAILED` | the write is not saved as sent: a separate read shows it. For a write that adds something, read once more directly before you send it again: the lists can be late |
| `VERIFY_UNCLEAR` | HighLevel answered 5xx or not at all, and nobody can tell yet whether the write is saved — do the read in `data.nextRead` before you send it again |
| `LOCATION_UNBOUND` | this registration declares no permitted locations (`GHL_INTERNAL_LOCATIONS` unset) and the call would write — not a credential problem, see **Location binding** |
| `LOCATION_FORBIDDEN` | the call named an account outside this registration's permitted set (in an argument, a path, a query or a body), or the object belongs to another account — not a credential problem, see **Location binding** |
| `LOCATION_PATH_REWRITE` | a `raw_request` path contains a relative (`.`/`..`) segment or resolves to a different origin; refused rather than reasoned about |
| `LOCATION_DENYLISTED` | a `raw_request` targets an agency-wide write that no per-location binding can sanction |
| `LEGACY_LOCATIONS_ENV` | this registration sets the old `GHL_LOCATIONS` (renamed to `GHL_INTERNAL_LOCATIONS` in 0.43.0) but not the new one — refused on reads and writes rather than silently widening reads to every location the credential reaches |
| `HTTP_<n>` | any other upstream status |

**A write tool never says "failed" for a 5xx or a lost connection.** `core/honest-writes.mjs` watches the gateway of
each tool call and lets a separate read decide: saved, not saved, or unclear with the read to do. A new write tool needs
a row in `core/write-rules.mjs`: which read shows its change, or why none can. `test/honest-writes.test.mjs` fails
without it.

## The receipt-gated composites

`list_workflows`, `get_workflow_runtime_window` and `get_ai_configuration_bundle`
answer through the audit gateway (`core/audit-gateway.mjs`) rather than the ordinary one, so
they get capability-descriptor validation against `core/audit-capabilities.mjs`, response
identity inspection, a shared limiter and a shared circuit. Each is labelled
`proof: external-receipt-required; risk: read` and each keeps null and `[]` rigorously apart:
a failed or unreadable component is `complete:false` with a null payload, never an empty list.

They were built for a second, structurally read-only server (`stdio-audit.mjs`, bundled as
`dist/audit-server.mjs`) that published seven tools behind two independent locks. **That
server was removed on 2026-09-16 at the owner's instruction.** What went: the second entry
point, its launcher, its bundle, its registry filter (`core/audit-profile.mjs`), its
read-only gateway wrapper (`core/audit-readonly.mjs`), its receipt machinery
(`core/audit-proof.mjs`, `scripts/audit-canary.mjs`) and its policy manifest. What stayed:
everything above — the descriptors, the gateway, the composites and their contracts, which
the main server uses on every call. Git history has the rest.

Read this in one place if you are weighing the composites' guarantees: they are about
COMPLETENESS, not about permission. Nothing in this repository now prevents a write tool from
being called against any account the credential reaches; that is what location binding and the
confirmation gates are for.

### What the composites deliberately do NOT reuse

`list_account_entities` and `get_workflow_logs` substitute an empty array for a failed
component, and `get_contacts_at_step` reports `complete: true` unconditionally. Each fails a
completeness requirement in its own way, and a composite that called one would inherit it.

A fourth used to be on this list: the one-page `list_workflows`, which read a single offset
page and never reconciled the reported count. On 2026-09-16 it was MERGED INTO the roster walk
rather than left beside it — it forced a caller to choose between the `status`/`search` filters
and a reconciled count, and the capability descriptor had always permitted both. One tool now
answers the question, and a short read can no longer look like a complete one.

### `get_workflow_runtime_window`

Inputs: `locationId`, `workflowId`, `fromDate`, `toDate` (epoch ms, rejected before any
gateway is built when `fromDate >= toDate`), optional `contactId`, `eventTypes` (max 20),
`stepIds` (max 20), the execution-log `logPageSize` (default 50, max 5000 — logs/v2 serves at most 100 rows a page, and a full 100-row page overruns the audit gateway's 500-record identity cap; at the default 200 pages a walk now reads at most 10,000 rows where it used to read 20,000 — raise `maxLogPages` for a longer window) and
`maxLogPages` (default 200), the transient-fault allowance `maxLogRetries` (default 3), and
the budgets `maxEnrollmentPages` (default 200) and `maxStepRosterPages` (default 200). The
enrollment walk reads 20 rows per page and step rosters 50.

Three inputs are **retired and refused, not ignored**: `pageSize`, `maxLogPartitions` and
`minPartitionMs`. Passing any of them is an error naming the replacement. A parameter that is
accepted and does nothing is indistinguishable, from the caller's side, from one that works —
which is the defect described below.

Output: `workflowDefinition`, `runtimeEvents`, `observedEventTypes`, `enrollments`, `perStepCounts`, `stepRosters`,
`enrollmentTotals`, `pagination`, `rateLimit`, `locationBinding`, `sourceRoutes`,
`appliedQueries`, `filters`, `requestedWindow`, `appliedWindow`, `capabilityVersion`,
`capturedAt`, `componentCompleteness`, `configurationBinding`, `complete`, `truncated`,
`warnings`, `contractVersion`, `boundLocationId`, `workflowId`.

**Execution-log completeness.** The analytical window is half-open, `[fromDate, toDate)`. It
is sent to the server — which really does apply it — and then re-checked locally against each
row's own `createdAt`, because a server-side filter is a claim and this module's job is not to
take claims on trust. Upstream both bounds are **inclusive** (measured to the millisecond), so
a row landing exactly on `toDate` arrives and is dropped locally.

> ⚠️ **`fromDate`/`toDate` only work when `dateType=custom` is sent with them.** Without that
> switch the endpoint silently discards the window and serves its own **~30-day default,
> snapped to a day boundary** (not `now-30d` to the millisecond — measured 428 rows vs 419
> on a workflow dense enough to tell them apart): HTTP 200, plausible rows, no warning. On the workflow this was measured against
> that is 37 rows out of 433. The descriptor **pins** `dateType` to `custom` so this rail
> cannot make the other request, and the preset values are not expressible at all — `all`,
> `all_time`, `last_7_days` and any typo also fall through to the same 30-day default, so
> `dateType=all` does not mean all history.

Pages are walked with the endpoint's **cursor** (`action=first`, then `action=next` carrying
`referenceId` **and** `referenceCreatedAt` — the id alone silently re-serves the same page).
Every page re-returns the previous page's last row, so rows are de-duplicated by id, and the
walk terminates on **a page that contributes no new ids** — never on an empty page, which does
not occur. A short page is *not* treated as terminal: the walk spends one more request to
prove exhaustion, because inferring completeness from page length is the exact reasoning that
once published 8% of a workflow's history as a complete window.

`actionType` is a real, working filter on this endpoint that this rail deliberately **does not
send**. Its value enum cannot be established from any available source — the builder's step
catalog is a different vocabulary (`wait` there, `wait_time` here) — and an unrecognised value
returns an empty `200`. Nor could an allow-list rescue it: the only way to distinguish "that
step type never ran" from "that slug was wrong" is to compare against the unfiltered window,
which means fetching the pages the filter was meant to save. Rows are published verbatim with
their `type`, so a **consumer** can filter the returned array; this tool does not do it for you
and exposes no input for it.

`observedEventTypes` reports what the window actually holds — `{byType, byStatus}` counted from
the retained rows. It is the honest replacement for a hard-coded step-type list: derived per
account per window from observation, it cannot drift from the data it describes, where a list
copied from the builder's step catalog would have been wrong on day one (`wait` there,
`wait_time` here). `type` is the step that ran; `status` is what happened to it — the two
vocabularies overlap (`wait_finished` is in both), which is worth knowing before filtering on
either.

`complete:false` and `truncated:true` follow from an exhausted page budget, a cursor that
cannot be advanced, a conflicting duplicate id, an unreadable event timestamp, a rate limit on
any route, a quarantined or unverifiable identity, and an exhausted enrollment or roster
budget. Every one of those carries a coded warning. Wide windows on this endpoint
intermittently answer `HTTP 500` and then serve the identical request cleanly, so log reads
retry up to `maxLogRetries` times on 5xx — never on 401/403/429.

`complete` covers **runtime event coverage only**. The separate `configurationBinding` field
records that nothing on this rail proves the captured workflow definition governed the events
in the window: there is no version-history capability, so `workflowDefinition.validity`
reports `effectiveFrom: null` and `appliesToRequestedWindow: "unproven"`. No consumer may
claim the current configuration explains historical runtime on this evidence.

Two output fields are easy to misread. `enrollmentTotals` is workflow-wide and all-time while
`enrollments` is window-scoped, so the two must never be subtracted. A `stepIds` entry that
the workflow definition does not contain is refused locally with `STEP_ROSTER_UNSEALED` and
`contacts: null`, without a read.

### `list_workflows` and `get_ai_configuration_bundle`

The roster walks by offset and publishes only when the unique workflow count equals a
**stable** reported total; it reports one flat completeness verdict, because it is a single
surface. The AI bundle always attempts all three surfaces (Conversation AI, Voice AI, Agent
Studio), a caller cannot omit one, and it reports per-component
`{applicable, complete, items, pages, sourceRoutes}`. Neither ever substitutes an empty
result for a failed read: a failed component is `null` with a coded warning.

The roster tool answers with one page of short rows (`id`, `name`, `status`, `parentId`), the
exact `total` and a `nextCursor`; `details: true` gives every full row and the record of the
walk (`sourceRoutes`, `pagination`, `envelopeShape` and the rest). Every page is cut from a
complete walk, so the total is never an estimate.

For each Conversation AI agent the bundle also reads the **Agent-Deployment routing rows**
(`GET /agent-deployment/routing-config/configs`, one call per agent, sealed by the same
discovery result the detail read is): one row per channel, published verbatim on the item as
`routing` (a bare array upstream — live-captured 2026-08-31). A failed or unreadable routing
read leaves `routing: null` with `AI_ROUTING_READ_FAILED`/`AI_ROUTING_UNREADABLE`; an empty
array after a terminal read is legal. Rows with a strict `allIdentifiers: false` are
summarised in `component.routingPinned` (`{agentId, channel, specificIdentifiers}`) — a
pinned row is legal live configuration and never fails the component, but a pinned identifier
that no longer exists silently mutes the agent, and this rail does not check identifier
existence (that needs `/chat-widget/list`), so `routingPinned` is derived only from rows
actually read and hands a reviewer the ids to verify. Conversation AI only: no routing
capture exists for Voice AI or Agent Studio, so their `routingRead`/`routingPinned`/
`routingEnvelopeShape` fields are `null`.

After routing, each Conversation AI agent's **outbound configs and triggers** are read
(`GET /agent-deployment/outbound-configs` and `GET /agent-deployment/outbound-triggers`,
`?locationId&agentId`, sealed the same way; wrapped `{configs:[…]}` / `{triggers:[…]}`
envelopes, live-captured 2026-10-30). The rows land verbatim on the item as
`outbound: {configs, triggers}` — `null` unless both halves were read — beside `outboundRead`
and `outboundArmed`: `true` only when some config and some trigger have a strict
`enabled: true` and the agent's `mode` is `auto-pilot` or `suggestive`, `false` when a leg is
provably off or the mode is `off`, `null` when the rows were not read or the mode is unknown
(unread, absent, or a value outside `off`/`suggestive`/`auto-pilot`). `outboundArmed` is config ∧
trigger ∧ mode on: it EXCLUDES campaign eligibility — an agent with an enabled config and no
enabled trigger can still be started by an AI Campaign, and `outboundEnabled` (an enabled
config) is that floor; `update_convai_agent` counts either leg as arming. The component carries
three floors of agent ids — `outboundEnabled`, `outboundArmed`, `outboundUnread` (arming
unknown; never silently absent) — `null` on Voice AI and Agent Studio. Every non-2xx (404 and
403 included: the Lab-off response was never measured) is `AI_OUTBOUND_READ_FAILED`, a 200 the
rail cannot read is `AI_OUTBOUND_UNREADABLE`, and a row naming another agent is
`IDENTITY_CONFLICT_QUARANTINE`; each makes the component incomplete. The bundle's
`contractVersion` is `1.3.0` (additive since `1.1.0`; see the fixture README).

The check of an agent (`engines/ai/agent-check.mjs` holds the rules, `core/agent-check.mjs` the reads) reads the
actions of each chat agent, and then only what an agent uses: calendars, workflows, tags, widgets, models. One call
reads the settings of 25 agents and makes 60 reads for the check. When agents are left, `checks.next` holds the `skip`
for the next call; the three lists are read each time. `certain` means that the stored data proves the sentence. What nobody could read stands in
`checks.notChecked`, never in a finding, and the answer never says that an agent is fine. `create_convai_agent`,
`create_voiceai_agent` and a `raw_request` that saves an action ask the same two rules before the write.

### Credentials, refresh, and partial runs

Authentication continues to come from the configured token file. The location JWT is
short-lived, and the Agent Studio and AI surfaces additionally require the elevated
agency-admin `token-id`, which expires independently. On the `ai` rail that credential is
asserted to reach only `services.leadconnectorhq.com`; no composite constructs the other
rail that can carry it.

A run that outlives a credential does not degrade quietly, but the code it surfaces depends on
where the expiry is caught. On the three composites, a locally-detected expiry is rewritten as
`TRANSPORT_FAILED` and aborts the whole call with no partial result; an upstream `401` is
classified `AUTH_REJECTED` on `sourceRoutes[]`, files a `COMPONENT_READ_FAILED` warning, and
latches that rail, after which further reads throw `CIRCUIT_OPEN` (which does carry
`error.partial`). `TOKEN_EXPIRED` is the code for `get_workflow` and `export_workflow` only.

Re-capture with `/uxie-ghl-factory:internal-connect`. Latch scopes are not uniform: a `401` or a
transport failure latches only its own rail, three consecutive unusable response bodies latch
that rail too, a `429` or a location-level throttle latches the whole process, and a `403`
latches nothing at all (it is an entitlement fact about one resource, so a component can
record it and the run can continue). Nothing auto-retries after a latch.

A thrown `CIRCUIT_OPEN` carries the reads already completed on `error.partial`, so a resumer
can checkpoint and continue instead of re-spending its budget. One rule applies to that
partial: **a resumer must not treat `componentCompleteness.enrollments: true` as skippable
unless `enrollmentTotals: true` also holds.** The totals reconciliation runs after the totals
read, so a circuit that latched on the enrollment-totals cache skips the check and the partial
can over-report that one component.

### The API YAML is a specification, not proof

The API YAML is capability documentation and lives outside this repository. It describes what
an endpoint is said to accept; it is not runtime proof that the endpoint behaves that way for
this account. No completeness claim in this profile derives from it.

### Proof model, and the human-gated canary stop line

Every receipt-gated composite is labelled `proof: external-receipt-required; risk: read`, and
that label is frozen — `test/tools.test.mjs` pins it. It is NOT rewritten after a successful
live run, because a description edited on success turns a per-capability, expiring receipt
into a blanket claim.

🔴 The receipt machinery that the label refers to went with the audit server on 2026-09-16
(`core/audit-proof.mjs`, `scripts/audit-canary.mjs`, the policy manifest and its hash). The
label is now a statement about what these composites have NOT been proven to do, with nothing
left that can mint the proof. Read it as a caveat, not as a gate.

The composite completeness contracts are **offline-proven only**. They have never been run
end-to-end against a live account.

Running it still requires all four gates (`--live`, `GHL_AUDIT_CANARY_APPROVED=1`, a named
`--approver`, and an approved closed window); a dry run remains the default and makes no
network call. Each of the seven steps is judged on the property it exists to prove, never on
`ok:true` — every one of these tools answers `ok:true` with `complete:false` on a surface it
could not read, so a canary checking only `ok` would mint a receipt over reads that never
happened. A run with any failed step is `partial`, never `pass`, and exits non-zero.

Step 7 asks for a step id the definition does not contain and PASSES only if the rail refuses
it locally with `STEP_ROSTER_UNSEALED` and `contacts: null`. A rail that only ever succeeds
has not been shown capable of saying no, and that capability is as much a part of the receipt
as the reads are.

### Recorded gaps a canary must close

These are stated rather than hidden, because each one is a place where offline green does not
imply live correct:

- **Timestamp grammar.** The strict ISO-8601 parser has never met a real
  `/workflows/logs/v2` payload; no captured response exists in this repository. It fails
  closed, so a real event in an unexpected shape marks an honest window incomplete rather
  than vanishing, but the shape itself is unverified.
- **Envelope shapes.** `readTotal` requires a root-level finite `total`; the roster row and
  agent-record envelope key lists are likewise unverified against live payloads.
- **Docs-matrix rows.** Sixteen composite routes carry no row in the capability matrix, and the
  matrix itself lives outside this repository: `/workflows/status/enroll-stats` (the legacy
  enrollment-totals fallback, read on every runtime-window run), `/voice-ai/agents/simple`,
  `/voice-ai/agents/{agentId}`, `/ai-employees/employees/{agentId}`,
  `/agent-studio/agents/agents-with-folders`,
  `/agent-studio/super-agent/agents/{agentId}` and
  `/agent-deployment/routing-config/configs` (the per-agent routing read),
  `/agent-deployment/outbound-configs` and `/agent-deployment/outbound-triggers` (the
  per-agent outbound reads), and the reads of the check of an agent: `/ai-employees/actions/search`,
  `/ai-employees/employees/models`, `/chat-widget/data/{locationId}/{widgetId}`, `/calendars/`,
  `/workflow/{locationId}/{workflowId}`, `/locations/{locationId}/tags` and
  `/locations/{locationId}/tags/search`. No row id was
  invented to fill the gap;
  `tool-descriptions.json` records each uncited capability instead, and a test proves every
  declared route is either cited or recorded.
- **Detail identity.** The bundle assumes a detail body's `_id`/`id` equals the discovery
  row's. If that is wrong for a product, every agent falsely mismatches and that component's
  configuration is dropped.

## Live envelope recon — 2026-07-27, GROM AU

Read-only GETs, driven through the internal MCP against a real account, to settle the envelope
shapes this rail had only ever guessed at. Nothing mutated. The point was not to capture shapes
for their own sake — it was that the reader either matches what GHL returns or the audit reads
nothing, and four of these had never been checked against a live response.

| Route | OBSERVED envelope | Verdict |
| --- | --- | --- |
| `GET /workflow/{loc}/list` | `{rows, count: 55, isLocationRateLimited}` | **The old reader matched NEITHER half.** No root `total` exists at all. `count` is a number and respects filters (`status=published` → 37). |
| `GET /voice-ai/agents/simple` | **bare array**, no envelope, no total | Readable. Total-absent is tolerated because the surface is single-shot. |
| `GET /ai-employees/agents` | **404 "Cannot GET"** | **Route does not exist.** Corrected to `/ai-employees/employees/search`. |
| `GET /ai-employees/employees/search` | `{employees, totalCount: 3, count: 3, traceId}` | `totalCount` is the total. `count` carried the SAME value on a single page — the exact ambiguity for which `count` is excluded from the AI total keys. |
| `GET /agent-studio/agents/agents-with-folders` | `{items, folders, total: 1, totalAgents, totalFolders, page, pageSize, hasMore}` | Root numeric `total` confirmed. |
| `GET /workflows/logs/v2` | **bare array**; row has `status: "finished"`, `_id`, `stepId`, `sequence`, `workflowStatusId`, `meta`, `metrics` | **No `eventType` field and no `outcome` field.** `eventType` is a query param that filters on `status`. |
| `GET /workflows/status/search/workflow-with-filter` | `{statuses, count, isLocationRateLimited, traceId}` | Keyed `statuses`, not `rows` — already in the reader's key list. |
| `GET /workflow/{loc}/trigger` | **bare array** | Readable. Gates `definitionComplete`. |
| `GET /workflows/sticky-notes-all` | `{data, count, traceId}` | Readable. Gates `definitionComplete`. |
| `GET /ai-employees/employees/{id}`, `GET /voice-ai/agents/{id}` | detail `id` == discovery `id` on both; Voice detail carries **both** `_id` and `id` | **Canary item 4 of 4 settled** — the assumption with the widest blast radius. |

Timestamps: every value observed is ISO-8601 UTC with milliseconds and a literal `Z`
(`2026-07-24T07:13:52.421Z`) — **not** the synthetic numeric epochs every fixture uses. The
strict grammar in `core/workflow-runtime-window.mjs` was exercised against the live values and
accepts them, which retires the "unvalidated against live data" warning on that parser.

### The parked-contact probe — `count-per-step` SETTLED

The account had no parked contacts (five workflows all returned `[]`, every enrollment read
`status: "finished"`), so the row key could not be observed by reading alone. Rather than infer
a key name from an empty array, one was parked deliberately:

1. Built a **send-free** throwaway workflow — one `contact_tag` trigger, one 30-day `wait`, and
   nothing else. Zero message steps, so no real person could be contacted by it.
2. Published it (trigger `active: 1/1`).
3. Created a fabricated contact carrying the trigger tag — never a real client record.
4. Read the endpoints while exactly one contact sat at the wait.
5. Deleted contact, workflow, and the auto-created tag; verified each absence against RAW
   response bodies, not success flags (`count` back to 55; contact → `400 Contact not found`;
   tag absent from the list).

```jsonc
// GET /workflows/status/search/count-per-step   → a bare array
[ { "total": 1, "currentStepId": "82446196-93c8-4bb7-97af-8f4705c5c772" } ]

// GET /workflows/status/search/details-by-step  → an envelope
{ "totalCount": 1,
  "rows": [ { "_id": "01KYG6HNNNXG64T6KH8MCKRT47",   // the workflow-status ULID, NOT a contactId
              "contactId": "…", "workflowId": "…",
              "currentStepId": "82446196-93c8-4bb7-97af-8f4705c5c772",
              "executeOn": "2026-08-25T21:50:53.567Z" } ] }
```

**The step key is `currentStepId` and the count key is `total`** — not `stepId`, not `_id`, not
`count`. Cross-confirmed: that `currentStepId` equals the `stepId` the log row reported for the
same wait step, and the drill-down's `_id` equals the log row's `workflowStatusId`.

Two things the probe settled for free. The runtime log for a parked contact carries
`status: "waiting"`, `type: "wait_time"` and a real `nextExecutionAt` — so `waiting` is a live
value of the status enum, and the invented `waiting_on_action` remains absent from every
observation. And the enrollment row keyed `stepId: "added_to_workflow"` — a literal sentinel
string where every other row carries a UUID, which anything parsing `stepId` as an id must
tolerate.

A tag applied **at contact creation** does fire the tag trigger: `added_to_workflow` appeared in
the logs 0.4s later with `addedSource.triggerType: "contact_tag"`. That is the only proof a
trigger fired, per this repo's own rule, and it is now direct rather than inherited.

Incidental, recorded for the workflow-engine project rather than this one: a UI-built
`facebook_lead_gen` trigger read back `masterType: "highlevel"`, where that project's notes
record `"internal"` as the settled value for both flavours. Worth reconciling there.

## Historical live proof ledger — EXECUTED vs OBSERVED

Account: **GROM AU**. Workflow: *AU Magic Link Provisioner*
(`6efef18a…`), published, 116 total enrolled. Date: **2026-07-20**. Driven through a real
MCP stdio session (`initialize` → `tools/call`), not unit tests. Read-only; nothing mutated.
This ledger predates the confirmation-gated Task 4 write additions; those additions were
unit-tested only and were not live-called.

| # | Executed | Observed |
|---|---|---|
| 1 | `auth_status` | `ok=true`; `jwt.present=true`, `secondsRemaining≈3448`, uid `CpTT7…`. Raw token **absent** from the response (regex-checked). |
| 2 | `list_workflows` | `ok=true`; `count=45`, 45 returned — e.g. *001 - FB Lead Form* `[published]`, *01 Abandoned Cart Recovery* `[published]`. |
| 3 | `get_workflow` | `ok=true`; name *AU Magic Link Provisioner*, status `published`, version `15`, `stepCount=1`. |
| 4 | `export_workflow` | `ok=true`; `templates=1` — **matches #3's stepCount**; `triggers=1` (type `inbound_webhook`); `stickyNotes=[]` (array, len 0). |
| 5 | `get_workflow_logs` | `ok=true`; `logs=5`, `enrollments=5`, `perStepCounts=0` (correct — 0 *active* enrolled). |
| 6 | `list_account_entities` | `ok=true`; pipelines 5, calendars 4, users 7, forms 5, customFields 46, agents 3. |
| 7 | `raw_request` GET `/workflow/{loc}/list?limit=1` | `ok=true`, upstream `status=200`. |
| 8 | **Negative:** `set_token_file` → `/nonexistent/nope.txt` | `ok=false`, `code=TOKEN_MISSING`, remediation names the capture runbook. |
| 9 | **Negative:** `set_token_file` with a JWT as `path` | `ok=false`, `code=TOKEN_MISSING`, secret **not present** in the response. |
| 10 | **Negative:** `raw_request` with `method: POST` | rejected at the schema layer — writes unavailable in this build. |

### Defect found by this run

`export_workflow` returned `stickyNotes` as a **non-array**. The live envelope is
`{ data: [], count: 0, traceId }` — **not** `{ notes: [] }`, the shape the unit test had
stubbed. Green tests, wrong behavior. Accessor corrected to normalize any of
`data` / `notes` / bare-array onto an array, stubs re-pointed at the real envelope,
and re-verified live: `stickyNotes isArray: true`, `triggers isArray: true`.

Everything above was read off actual tool output. Nothing in this ledger is expected-value.

## Live proof ledger — write tools (Task 5)

Account: **GROM AU**. Date: **2026-07-21**. Driven through a real
MCP stdio session. All writes on throwaway canaries, **all deleted afterwards** (verified
by re-read → 404, plus a tag sweep → none remaining).

| # | Executed | Observed |
|---|---|---|
| 1 | `build_workflow` (canary draft) | `ok=true`; `authored=compiled=steps=1` (integrity MATCH); `createdTags=["task5-canary","task5-a"]`; `published=false`. |
| 2 | `edit_workflow` **without** `confirm` | `CONFIRM_REQUIRED`; preview `stepCount {before:1, after:2}`. `export_workflow` then showed **1 step — nothing written** ✓ |
| 3 | `edit_workflow` with `confirm:true` | `ok=true`; export showed **2 steps** — edit landed. |
| 4 | `publish_workflow` without confirm → with confirm | `CONFIRM_REQUIRED`, then `ok=true`. Status `draft→published`, version `3→4`, **triggers still present and `active:true`** (the v0.3.4 downgrade regression did **not** reproduce). |
| 5 | `fast_forward_contacts` (preview) | `CONFIRM_REQUIRED` — "preview is ready; no write was sent." |
| 6 | `raw_request` POST without confirm | `CONFIRM_REQUIRED` — refused **before any network call** (proven by running with an absent token file: a tool that reached the network would have failed `TOKEN_MISSING` instead). |
| 7 | Cleanup | Canary DELETE → 200; re-read → `HTTP_404`. All `task5-*` tags deleted; final sweep: **0 tags, 0 workflows remaining**. |
| 8 | Builder UI check | Correct-type canary renders **with its action icon** and its **step editor opens** (Internal notification: Action Name, Type, From Name/Email, To User Type). |

### Defect found and fixed by this run — `STEP_TYPE_UNKNOWN`

Authoring `send_internal_notification` (the real slug is **`internal_notification`**)
compiled clean, built, round-tripped, and reported `warnings: []` with a MATCHING
authored/compiled/steps count — but in the builder the node rendered as **a bare box with
no action icon, and its step editor would not open**. A control click on a UI-built
`internal_notification` step in the same account opened its editor normally, proving the
defect was ours and not a browser artifact.

Root cause: `compile()` looked the type up with `ctx.catalog.step(t.type)` and simply
skipped when it was missing — an unrecognised type was never rejected. The catalog is
complete (383 step types), so an unknown type is an authoring error.

Fix: `compile()` now throws `STEP_TYPE_UNKNOWN`, naming the offending type and suggesting
the nearest catalog slug. Only a script that calls the engine itself can pass
`allowUnknownStepTypes` (for the documented "harvest a live example and extend the catalog"
path); `build_workflow` does not take it. A step of an app goes into `build_workflow` with
`marketplace: true` on the node. Four regression tests
added to `engine/silent-failure.test.mjs`. Verified live: the bad type is now refused
(`ENGINE_ABORT` / `STEP_TYPE_UNKNOWN: 'send_internal_notification' — did you mean
'internal_notification'?`), and the correct type builds, renders and opens.

### Second defect found and fixed — authored `email.to` was silently dropped

Authoring `internal_notification` with `userType: "custom_email"` and
`attributes.email.to` persisted with **no `to` key and no warning** — the builder's
"To Custom Email" field came up empty, so the notification would have reached nobody.
The UI-built control step in the same account carries `to`.

Root cause: `internalNotificationAttributes()` emits an explicit per-channel allowlist
(correct — the editor binds to an exact field set), but `to` was missing from it. The
2026-07-15 corpus that seeded the handler contained no `custom_email` example.

Fix, in two parts:
1. `to` is emitted when authored, and `userType: "custom_email"` **without** a `to` now
   throws `MISSING_FIELD` rather than building a notification that reaches nobody.
2. **Class fix:** any authored channel key the handler does not emit now raises
   `NOTIFICATION_KEY_DROPPED` through `ctx.warn` instead of vanishing — so the next
   unlisted key surfaces loudly instead of repeating this bug.

Four regression tests added. Live-verified on GROM AU 2026-07-21: `custom_email` with no
`to` is refused; with `to` it persists (`"to":"ops@example.com"`) and the builder's
**"To Custom Email" field renders the address** (screenshot-confirmed) — the same field
that was empty before the fix.

Everything above was read off actual tool output and real screenshots. Nothing is expected-value.

## Live proof ledger — memberships tools (Plan 4, Task 4)

Account: **GROM AU**. Date: **2026-07-21**. Real MCP stdio session.
Canary courses created and **deleted afterwards** — final `list_courses` returns 0.

| # | Executed | Observed |
|---|---|---|
| 1 | `list_courses` (before) | `ok=true`, `count=0`. |
| 2 | `build_course` **without** `confirm` | `CONFIRM_REQUIRED` + preview (`wouldCreate`: 1 course, 1 chapter, 2 lessons, 1 offer; `estimatedSeconds: 16`). `list_courses` after → still **0 — nothing written** ✓ |
| 3 | `build_course` with `confirm:true` (correct spec) | `ok=true`, `verification.problems = 0`. |
| 4 | `list_courses` (after) | Course present with `counts {chapters:1, lessons:2}` — matches the spec. |
| 5 | **Memberships UI check** | Product renders in *Your Products*; opening it shows **Chapter One (Published) → Lesson A, Lesson B**. Screenshot-confirmed. |
| 6 | **Negative:** typo spec with `confirm:true` | `VALIDATION_FAILED` **at preview, before any object was created** — `unknown key "body" — did you mean "text"?` |
| 7 | Cleanup | Both canaries deleted (one delete returned a transient upstream `503`; retried, `200`). Final sweep: **0 courses on the account** ✓ |

### Defect found and fixed by this run — a preview that green-lit a broken spec

The first live build used `body` instead of `text` for lesson content. The spec validator
did not know the key, **ignored it**, and `previewCourseSpec` returned
`valid: true, errors: []`. The build then created a course with **two empty lessons**, and
the problem only surfaced in *post-build* verification — `ENGINE_ABORT: Course objects were
created but 2 verification check(s) failed` — i.e. after the objects already existed on the
account.

That is worse than having no preview: the confirm gate actively told the caller it was safe
to proceed. Same silent-acceptance class as Plan 3's `STEP_TYPE_UNKNOWN` and the dropped
`email.to`.

Fix: `validateCourseSpec` now rejects unknown keys at **every** level (spec, course,
chapter, lesson, question) with a near-miss hint (`body` → `text`). The key lists are
derived from what the engine actually reads, cross-checked against `course-spec.md` and
`example-spec.json` — **not guessed**. A regression test validates the shipped
`example-spec.json` to prove the guard does not over-reject; that test immediately caught
an over-strict first draft (it had omitted the legitimate `awardCredential` key).

Live-verified both directions: the typo spec is refused before anything is created, and a
correct spec builds with `verification.problems = 0` and renders in the UI.

Everything above was read off actual tool output and real screenshots. Nothing is expected-value.

## Live proof ledger — AI agent tools (Plan 5, Task 6)

Account: **GROM AU**. Date: **2026-07-21**. Real MCP stdio session
using the dual-credential AI rail. All canaries **deleted afterwards**, verified against raw
response bodies.

**This run answers a question open in this project since July: does VoiceAI / Agent Studio
agent-create actually work? It does.** Memory said proven, the skill docs said not. The truth
is that **create succeeds in all three products** and the **follow-up configuration step** is
what fails — a much narrower problem than "create is unproven".

| # | Executed | Observed |
|---|---|---|
| 1 | `auth_status` | Both credentials reported as claims — jwt `uid`/`secondsRemaining`, token-id `issuer`/`role: admin`/`scope: agency`/`secondsRemaining`. No raw token anywhere (regex-checked). |
| 2 | `create_convai_agent` **without** confirm | `CONFIRM_REQUIRED` + compiled plan (`POST /ai-employees/employees`, payload field list). No write. |
| 3 | `create_convai_agent` with confirm | Tool returned `AGENT_VERIFICATION_FAILED` — but the agent **was created** (`T6-convai-canary`, 19:28:17Z). Post-create verification is what failed. |
| 4 | `create_voiceai_agent` with confirm | Tool returned `HTTP_422` — the agent **was created** (`6a5e76ed…`). `POST /voice-ai/agents` takes only `{locationId}` and returns an id; the follow-up `PUT /voice-ai/agents/{id}?publishAgent=true&mode=update` 422s, so the agent keeps GHL's default name ("My Agent 916"). |
| 5 | `create_studio_agent` with confirm | Tool returned `HTTP_400` — the agent **was created** (`7e7751c5…`, 19:30:20Z). A later step 400s. SSE behavior therefore still unconfirmed. |
| 6 | Cleanup | All three canaries deleted (ConvAI 200, VoiceAI 204 ×2, Studio 200), each re-read to confirm. Pre-existing agents left untouched: *Finn*, *Booking Finn*, *Marketing Agency*, *My Agent 811* (2026-06-17), studio agent from 2026-06-29. |

### Status change

`create_voiceai_agent` and `create_studio_agent` were labelled **NOT live-proven**. Their
**create** paths are now live-proven; their **configure/verify** follow-ups are proven
*broken*. Tool descriptions and the skill status table must say exactly that — not "proven",
not "unproven".

### Defects found and fixed by this run

**1. `auth_status` was unusable.** It returned `"jwt": "<redacted>"`. The recursive scrubber
blanks the whole subtree under any secret-*named* key (`jwt`, `tokenid`), so the claims —
including expiry — were destroyed. You could not tell whether your token was about to expire.

The first fix (redact only primitives under a secret key) was **wrong** and three existing
tests correctly caught it: `{credentials:{value:"sk_live_…"}}` would then leak, because that
value is neither JWT-shaped nor under a secret-named key. Fixed instead by renaming the
fields to `jwtClaims` / `tokenIdClaims` — the scrubber stays strict, the metadata survives.
A test now asserts the claims survive the *contract boundary* while the credentials do not.

**2. Misleading remediation on spec rejections.** A compiler/validator error (`mode must be
one of …`) reported *"Gateway transport failed before an HTTP result was available; inspect
account state before retrying"* — sending the caller to hunt account state for what was a
typo, when nothing had been sent. Spec rejections now say *"rejected before any request was
sent — nothing was created."*

### Known gap

`raw_request` has **no `base` parameter**, so it cannot reach
`services.leadconnectorhq.com`. Its `VALIDATION_FAILED` on an AI path is *our own guard*, not
GHL — which during this run briefly looked like "the agent is gone" when the agent was very
much still there. Cleanup had to bypass the server. Worth closing.

### Method note

A throwaway verification script reported **"ConvAI agents: 0"** while the canary existed —
a wrong key guess in the script's own parsing. It was caught only by re-checking the **raw
response body**. Object-shape guesses are exactly as unreliable in verification code as in
engine code; assert against raw payloads when confirming cleanup.

Everything above was read off actual tool output and raw API responses. Nothing is expected-value.

### Follow-up (2026-07-21, same day): Voice AI now works end-to-end

Chasing the three follow-up failures found above, `create_voiceai_agent` is now
**fully live-proven**: create → full-replace update → verified re-read → `agentName`
persisted → canary deleted. Final tool result: `ok: true`, `verified: true`, zero mismatches.

Three separate bugs stood between "create works" and "the tool works", each found live:

1. **422 on the full-replace PUT** — the compiler's `DEFAULTS` supplied `''` for
   `businessName`, `welcomeMessage` and `timezone` (contradicting this file's own note that
   instance data "is never defaulted here"). The API rejects those as empty
   (*"must be at least 1 characters long"*, *"Timezone must be a valid timezone"*). Both
   candidate fixes were tested live — omitting the keys → 200, supplying real values → 200.
   **Omitting** was chosen: inventing a business name or timezone for someone's phone agent
   is worse than leaving GHL's own default.

2. **403 on the verification re-read** — the driver read `/voice-ai/agents/{id}` **without**
   `?locationId=`. Probed read-only against an existing agent: with it → 200, without → 403.
   So a correctly created and correctly named agent was reported as a failure *because the
   check itself was malformed*.

3. **37 false mismatches** — the re-read nests voice/behavior settings under `agentSettings`,
   so a flat top-level comparison found none of them and called every one a mismatch.
   Verification now distinguishes **`mismatches`** (the server disagrees) from
   **`unverified`** (the field is not visible at this level). Reporting a false mismatch is
   worse than reporting nothing: it tells the caller their working agent is broken.

Remaining on this surface: Agent Studio's post-create step (400) and its unconfirmed SSE
behavior, and ConvAI's post-create verification. `raw_request` still cannot reach the AI host.

### Follow-up (cont.): ConvAI proven; Agent Studio partially resolved

**ConvAI is now fully live-proven** (2026-07-21): `create_convai_agent` → `ok: true`,
`verified: true`, zero mismatches, canary deleted. No code change was needed beyond the
mismatch/unverified split above — its "failure" was the same false-mismatch class. Note a
write/read key asymmetry worth knowing: the create body uses `employeeName`, the read
returns `name`.

**Agent Studio — what is now established.** The endpoint **is genuinely SSE**, previously
unconfirmed. Driven directly:

- `POST /agent-studio/super-agents/build` → **200**, `content-type: text/event-stream`
- Event sequence: `conversation_started`, `generating`, 748 × `output_delta`,
  `config_partial` ×10, `conversation_complete` ×2, `config_update` ×2, then the two
  terminal events **`agent_saved`** `{id}` and **`done`** `{agentId, durationMs: 16553, mode}`
- The follow-up `PUT /agent-studio/super-agent/agents/{id}` → **200**, config applied
  (name and systemPrompt verified on read-back)

So the full Studio chain works when driven directly, and the driver's terminal-event
expectations (`agent_saved` / `done`) match reality.

**Unresolved:** through the MCP tool the same call returned `SSE_INCOMPLETE`. The gateway's
SSE parser was then replayed against the exact observed stream shape (including the leading
`: connected` comment) and parsed it correctly, extracting `done` — so this is **not** a
parser defect. The run happened with a token-id ~4 minutes from expiry, and **no agent was
created** (account swept and confirmed), which is consistent with the stream genuinely
terminating early. Recorded as unexplained rather than guessed; needs one clean re-run on a
fresh credential.

Worth stating plainly: on that run the guard behaved **correctly** — a truncated stream was
refused rather than reported as a successful creation, and nothing was left on the account.

**Also unresolved:** `create_studio_agent` requires **both** `systemPrompt` (IR validation)
and `buildPrompt` (the SSE build message). Supplying only one fails with a message naming the
other, which reads as contradictory. The two-field requirement should be documented in the
tool description or reconciled into one field.

### Follow-up (cont.): Agent Studio now works end-to-end — SSE mystery resolved

`create_studio_agent` is now **fully live-proven**: `ok: true`, `verified: true`, zero
mismatches, canary deleted. Two things had to be settled, both via a live diagnostic:

1. **The `SSE_INCOMPLETE` was a CRLF/chunking parser bug (fixed, commit `289efd3`).** The
   real stream arrives as ~757 small chunks over ~16.5s with `\r\n\r\n` frame separators;
   `split(/\n\n/)` never split CRLF frames, so the terminal `done` was never seen. An
   opt-in payload-free diagnostic (`GHL_SSE_DIAGNOSTICS=1`, stderr only) confirmed the fixed
   parser now reaches `terminalEvent: "done"` on the real 47950-byte / 757-chunk stream.
   (Codex ranked an upstream timeout first; the live log disproved that — the stream closed
   normally *with* its terminal event once framing was fixed.)

2. **Then a false verification mismatch on `config.triggers` / `config.actions`.** A Studio
   agent is built by the AI from `buildPrompt`, so the server keeps AI-generated triggers
   (the IR expects `[]`, the agent legitimately has one) and stores no `actions` key at all.
   Verifying the whole config asserted fields we never authored. Fixed: Studio verification
   now checks only the identity fields we deterministically set and that round-trip —
   `name` and `systemPrompt`. The follow-up PUT still sends the full config; we just don't
   pretend to verify what the AI produced.

**All three AI create tools are now live-proven end-to-end** (ConvAI, Voice AI, Agent
Studio). Remaining on the surface: `create_studio_agent`'s dual `systemPrompt`+`buildPrompt`
requirement should be reconciled or documented in the tool description. (`raw_request` now
reaches the AI host via `host:"ai"` — live-proven 2026-07-21.)

## Live proof ledger — 0.8.0 code-review re-proof (2026-07-21)

Account: **GROM AU**. Driven through a real MCP stdio session on a
freshly captured credential pair. The review fix set changed the AI-agent verification logic
(D1 nested-key classification, D2 SSE-id recovery, D3 confirmed-key requirement), so per this
project's "green tests ≠ live" rule those two write paths were re-driven end-to-end, not just
unit-tested.

| Tool | EXECUTED | OBSERVED |
|---|---|---|
| `create_studio_agent` | SSE build → follow-up PUT → GET re-read | `ok:true, verified:true`; confirmed `config.name`, `config.systemPrompt`; 0 mismatches; agent id extracted from the SSE stream (D2 path). **Deleted afterwards** (`200 {success:true}`). |
| `create_voiceai_agent` | POST create → full-replace PUT → GET re-read | `ok:true, verified:true`; 21 top-level keys confirmed; the 37 `agentSettings`-nested fields correctly bucketed as `unverified`, **not** false mismatches (D1). **Deleted afterwards** (`204`). |

Cleanup was verified against the raw list bodies of both surfaces — neither canary id
remained, and the pre-existing agents were left untouched. Regression tests were added for
each fix (server 152→159, ai-agents 182→186, memberships 12→13).
