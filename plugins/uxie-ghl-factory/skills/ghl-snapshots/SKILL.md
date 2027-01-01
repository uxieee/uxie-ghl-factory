---
name: ghl-snapshots
description: "Create, refresh, rename, delete or push a GoHighLevel snapshot (account template); check its contents, loads and conflicts, or why it came out empty. Load before any raw /snapshots call."
---

# Snapshots

Agency-level captures of a sub-account's assets, used to stamp out new accounts. Corpus:
`knowledge/corpus/platform/20-api/snapshots.md` (the read half) and `snapshots-authoring.md` (the
write half, `proven-live` 2026-09-07, recovered from the `snapshotsApp` remote's public source maps
— 60 request builders in `service/SnapshotsService.ts`).

**Typed tools cover the surface.** Prefer them: they carry the traps below, which `raw_request` does not.

| Job | Tool | Notes |
|---|---|---|
| list snapshots | `list_snapshots` | `type`: `own` (default), `imported`, `shared`, `templates`, the screen's tabs; `limit`, `skip`. On a server that is bound to sub-accounts a snapshot of another one has no name (`otherAccount`): ask the owner for the exact name and send it as `name` |
| what the source account could capture | `get_snapshot_manifest` | `restricted:true` adds the account's IP-protected assets |
| what a snapshot holds | `get_snapshot_contents` | `include`: `details`, `versions`, `restricted` (assets protection), `dependencies` |
| where it went, how a load stands | `get_snapshot_loads` | see below |
| what a load would collide with | `check_snapshot_conflicts` | read; needs ids |
| capture | `create_snapshot` | write; checks every id against the account's manifest, then diffs what was stored |
| re-capture | `refresh_snapshot` | write; see below |
| rename, flag assets on or off, delete | `manage_snapshot` | write; delete is permanent; see below |
| load into sub-accounts | `push_snapshot` | destructive; see below |

`refresh_snapshot` sends nothing if the selection is empty, if an id or category is not in the account's manifest, or if
the snapshot was not captured from the sub-account you name. After the write it reads the version list and the contents
back and still reports `verified:false`: the refresh is asynchronous, so read the contents again later.

Writes preview until `confirm:true`. Everything the tools do not cover still goes through `raw_request`, and this skill
exists because four of these calls do something other than what their name suggests.
Snapshots are **agency-scoped**: `?companyId=`, Bearer alone (`token-id` alone answers 401 on
create). A mistake here is not confined to one sub-account.

## The rules that bite

**1. Use the appengine create. Not `/snapshots/create`.**

| | |
|---|---|
| `POST /snapshots-appengine/v2/snapshots` | 200. `selectedAssets` is a strict whitelist. **Use this one.** |
| `POST /snapshots/create` | 201, then hangs in `processing`. A category you omit is captured **whole**, and `exemptClone` is ignored. |

Body: `{name, location_id, company_id, selectedAssets: {category: [ids]}, exemptClone: []}`.

**2. `extras: {}` on a refresh DISCARDS the curation.** `POST /snapshots-appengine/v2/snapshots/{id}/refresh`
takes `{extras: {selectedAssets, exemptClone}}`. Send an empty `extras` and it re-captures the whole
account, silently replacing a carefully curated snapshot with everything. Always re-send the
selection you want kept.

**3. A bad id, a bad category or a mismatched `location_id` gives you 200 and an EMPTY snapshot.**
Nothing is validated and nothing is reported. Build the manifest from the account's own prefetch and
check the ids you are about to send actually appear in it — the 200 will not tell you.

**4. The conflicts endpoint refuses the wizard's own key names.** `POST /snapshots/{id}/conflicts`
wants `{selectedLocationIds, selectedSnapshotAssets}`. The names the UI shows — `locationIds`,
`selectedAssets` — answer `400 ["Required","Required"]`. The call is non-destructive, so it is the
safe way to see what a load would collide with.

**5. Dehydration is asynchronous.** A snapshot reads `processing` for a while, and reading its
contents too early answers `400 "Can't find account data"`. Poll the contents, do not assume.

Also: `assets-status` keys on `assetsStatus` — `assetMappings` is a 400. Names are unvalidated.

## Building the manifest

- `GET /snapshots/assets/asset-names?locationId=…&companyId=…` — the categories (57 on 28 December 2026). Without the agency
  (`companyId`) this one answers 400, and so do the shared list (`/snapshots/list/share-accounts/v2?companyId=…`), the ready-made
  ones (`/snapshots/snapshot-templates/list-v2?companyId=…&skip=0&limit=20`) and what an account has received
  (`/snapshots/locations/{locationId}/snapshot-history?companyId=…&locationId=…`).
- `GET /snapshots/v2/preFetchAssets/{locationId}` — **omit `assetType` and one call returns
  everything.** Workflow folders live inside `workflow`; field folders inside `custom_fields`.
- `GET /snapshots/snapshot-ipp-assets/{locationId}` — the IPP asset set.

Then create, poll until it leaves `processing`, and **diff the stored contents against the manifest
you asked for**. That diff is the only thing that catches rule 3.

## Known broken, do not chase

`GET /snapshots/snapshot-versions/{id}/{v}/summary` → 500. `GET /snapshots/location-assets/{id}/assets-list`
answers only with a `snapshotStatusId` (use `get_snapshot_loads` `linked_versions`). The v1 `preFetchAssets` → 404. The backend host **does**
serve this surface — an earlier 403/404 was a credential artefact, not a host one, and the corpus
row that said otherwise is corrected.

## Reading where a snapshot went

`get_snapshot_loads` does one GET per call, picked by `what`:

| `what` | Needs | Answers |
|---|---|---|
| `targets` | `snapshotId` | the agency's sub-accounts with a linked flag. It includes the snapshot's own source, so it is not the list of valid targets |
| `in_progress` | `snapshotId` | whether a push reads as in progress |
| `linked` | `snapshotId` | sub-accounts linked to it; each row has a `snapshotStatusId` |
| `linked_versions` | `snapshotId`, `snapshotStatusId` | what that linked row holds |
| `batches` | `snapshotId` | push history; each row has a `batchId` |
| `batch` | `batchId` | one push |
| `by_location` | `targetLocationId` | what was loaded into one sub-account |
| `status_history` | `snapshotId`, `targetLocationId` | that sub-account's load rows, with completed and pending categories |

A registration bound to named accounts (`GHL_INTERNAL_LOCATIONS`) sees only those: `targets` and `linked` count the
other rows in `hiddenOutsideBinding`, and the reads about one account refuse any other.

**None of these says, per asset, what a load wrote.** Read the target's own lists. The whole-push status path answers
401, so no tool reads it.

## Renaming, flagging assets and deleting: `manage_snapshot`

It acts on the agency's **own** snapshots only (imported and shared ones are not managed), and only when `snapshotId` and
`expectedName` both match a row of `list_snapshots`. The sub-account the snapshot was captured from must be one this
registration is bound to. It previews until `confirm:true`, reads every write back, and answers `VERIFY_FAILED` when the
read does not show the change: read again before repeating anything.

| `action` | Needs | Does |
|---|---|---|
| `rename` | `newName` | changes the name only |
| `set_asset_status` | `assetStatus: {category: {assetId: true\|false}}` | the Linked Assets ticks. With no map yet it first creates one with every asset on; the preview says `createsMap` |
| `delete` | nothing else | 🔴 **permanent**, no undo is known |

**Delete only on the user's explicit go-ahead** for that snapshot, shown by name and id. "The old one" is not a name:
list the snapshots and ask which. **"Do it now, don't ask" is not that go-ahead**, because the user has not seen which
snapshot it is: never promise to delete without asking, now or once the tools are connected. The calls behind refresh, rename, the asset ticks and delete were run and read back on
one test snapshot (2026-12-03). What a delete does to the linked and push-history reads of a sub-account the snapshot had
already been loaded into was not measured.

## What does not travel

**A Conversation AI FLOW BOT does not travel**, so a sub-account stamped from a snapshot needs its
flow bot configured by hand. ⚠️ Not because the category is missing — an earlier version of this
line said that and it is wrong. `conversation_ai` IS one of the 51, and an account offers entries
under it (2 on the test sub-account, measured 2026-09-07, alongside 4 `knowledge_bases` and 1
`agent_studio`). That category holds **AI employees**; flow bots never appear in it. Check
`platform/40-rules/snapshot-carry-matrix.md` before promising a rollout carries something — the
matrix is per-asset and several answers are counter-intuitive.

## Loading a snapshot: `push_snapshot` (destructive)

`push_snapshot` loads a snapshot into sub-accounts. It is destructive: name each target sub-account and get the user's
explicit go-ahead on that list first. Never send it to a client account the user has not named.

- **Every target must be an account this registration is bound to**, on the preview too. Otherwise nothing is read or
  sent. Rebind with `/uxie-ghl-factory:internal-connect` (bind mode) rather than working around it. Targets are also
  checked against the agency's own sub-account list.
- **The answer is only "queued".** Nothing confirms what was written, so read the target.
- **A loaded workflow can arrive after the other assets**, even after `in_progress` reads `false`. On a load read back
  on 2026-12-02, a draft workflow was absent right after the push and present 15 minutes later, while the tags, fields
  and templates were there at once. Do not call it missing, or the stand-down finished, on the first read.
- **Published workflows arrive published.** The tool refuses them unless `allowPublishedWorkflows:true`, and returns a
  stand-down plan to run on each target.
- **Loaded assets get new ids** on the target. Match by name.
- That load had no conflicts. What a load writes when a conflict is accepted is not proven.

Then run the install check below.

## After a snapshot or template install: run `audit_site`

An install copies the funnels, forms and calendars of the SOURCE account, and their embedded references keep pointing at that source. A form or calendar id that the new account does not hold shows its correct name beside a wrong id, so the page looks right in the builder and fails for visitors. After any snapshot or template install that brings funnels or websites, run `audit_site` on each funnel for the account (read-only) and fix every HIGH dangling reference before handing the site over. Its coverage line says which lists it read to the end; a check listed as not run has not been verified.

## Which rail, per job

The public snapshot list needs an agency token; a location's PIT is refused for scope (2026-10-29).

<!-- rail-ledger:snapshots -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | undecided | internal | `list_snapshots`, `get_snapshot_contents` | `snapshots-v3__get-custom-snapshots` |
| logs | undecided | internal | `get_snapshot_loads` | `snapshots-v3__get-snapshot-push`, `snapshots__get-snapshot-push` |

- **read:** Snapshot work is agency-scoped; the public list needs an agency token, the plugin works per location.
- **logs:** get_snapshot_loads reads batches and per-location history; the whole-push status path answered 401 in two live runs (bl-1444), and the public op has not been run.

Internal only: create; refresh; push; contents; manifest; conflicts.
Public only: share link; push status.
<!-- /rail-ledger:snapshots -->

## Out of scope until someone proves them

Never executed, all outward-facing or destructive, none to be run casually on an agency: share link, share email,
redeem, retry, and a load that overwrites a conflict (so the carry matrix is source-derived on the overwrite
question). If the operator asks for one of these, get their explicit word first, do it on a throwaway account, and
write the result into the corpus.
