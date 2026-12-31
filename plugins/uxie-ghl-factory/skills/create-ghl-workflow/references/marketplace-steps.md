# Marketplace steps — authoring third-party triggers and actions

A third-party app installed on a sub-account (e.g. a WhatsApp/iMessage bridge, a CRM sync)
can publish its own triggers and actions into the builder, alongside the native catalog.
The engine builds these too — you opt in explicitly with `marketplace: true` on the node.

**Both paths carry the rail: a fresh build AND an edit of a workflow that already exists.**
On the edit path (`edit_workflow`, `scripts/edit.mjs`) the same `marketplace: true` node
goes into any add op, and `retypeStep` converts an EXISTING native step into a marketplace
one in place — see "Editing an existing workflow" in SKILL.md. Every guard on this page
applies identically on both. The per-location index is fetched only when an op actually
carries the flag, so a native edit stays network-identical to what it was before.

**Which steps and starts exist for ClickUp, Slack, HubSpot, Notion, Jira, Calendly and 20 other apps, and for tickets, field services and WhatsApp:**
`apps-in-workflows.md`.

For the underlying endpoint shapes and the reverse-engineering evidence this is built on,
see the research corpus: `docs/marketplace-rail.md` in `ghl-internal-api-research`. This
page is the authoring-syntax half; that one is the wire-shape half.

## Before you author one: confirm the app is installed

A marketplace step resolves against the **target location's own** live index, fetched at
build time — never a baked snapshot. If the referenced app is not installed in that
location, the build fails closed with `MARKETPLACE_APP_NOT_INSTALLED` rather than silently
producing a step that saves and never runs. Confirm what's installed first:

```
list_marketplace_apps(locationId: "<LOC>")           # MCP tool, if the server is registered
```

or read the account's marketplace assets/module responses directly. `list_marketplace_apps`
reports each installed app's triggers and actions with `key`, `version`, `templateId`, and
the full `customVars` / `inputs` schema — everything you need to author against.

## Authoring a marketplace action

```js
{ ref: 'wa1', kind: 'action', marketplace: true,
  type: 'send_outbound_whatsapp_message',
  name: 'Send Whatsapp Message',
  attributes: { message: 'Hi {{contact.first_name}}' } }
```

`marketplace: true` is the opt-in flag. Without it, `type` is checked against the native
catalog only (`STEP_TYPE_UNKNOWN`) and a marketplace key will not resolve. **With** it, the
engine:

- Resolves `type` against the target location's live index (`key -> templateId / version /
  inputs`) — fails closed if the key isn't there at all (`MARKETPLACE_KEY_UNKNOWN`) or is
  known but not installed (`MARKETPLACE_APP_NOT_INSTALLED`).
- Emits `isMarketplaceAction: true` at step level and mirrors `type` inside `attributes`
  — the live-observed shape does this unconditionally; it is not gated on the native
  catalog the way a native step's structural fill is, because there is no native catalog
  entry for a third-party key.
- Fills `attributes.__customInputs__ = {}` when you don't supply one — the live shape
  always carries this envelope key even though no app `inputs` schema ever declares it.
- Enforces the app's own `required` inputs, fail-closed (`MARKETPLACE_REQUIRED_FIELD`).
  Absent and empty both count as missing.
- Fills a schema-declared default for any field you left blank, when the app's own schema
  supplies one — and **warns** (`MARKETPLACE_DEFAULT_FILLED`) every time it does, because
  filling a value into a field a fail-closed check exists to guard is a real, silent risk
  on its own (some defaults are opaque internal ids, not values a human would choose).
- **Warns**, not throws, on an attribute key the app's `inputs` schema doesn't declare —
  some real fields (e.g. a `DYNAMIC` pseudo-field) are accepted by the builder without
  being listed under the name you write. A hard allowlist here would reject shapes the
  builder itself stores.

**Steps that send an invoice, an estimate or a document** (`payments_create_invoice`, `payments_create_estimate`,
`proposals_estimates_send_document`) need `userId`: a user of this sub-account. HighLevel refuses the user of an agency, also with
`ignoreAssetErrors` (live 2026-12-28). List the users of the sub-account first. When there is none, tell the user, or send the paper by hand.

## INTEGRATION_AI apps: the connected account (`integrationAccountId`)

A GHL-hosted integration (an asset labelled `INTEGRATION_AI`: Asana, Notion, Jotform…) can have several connected
accounts. The builder stores the chosen one as `integrationAccountId` on the step or trigger ROOT, and refuses to
save an INTEGRATION_AI **step** without one: "Choose a connected account before publishing". Author it on the node:

```js
{ ref: 'n1', kind: 'action', marketplace: true, type: '<integration action key>', name: 'Create issue',
  integrationAccountId: '<connected account id>', attributes: { … } }
```

- It is emitted on the root only for an `INTEGRATION_AI` asset; on an INTERNAL (first-party) asset, an unlabelled
  third-party app or a native step it is refused (`INTEGRATION_ACCOUNT_NOT_APPLICABLE`) — GHL never stores it there.
- An INTEGRATION_AI step without it builds with a **warning** in GHL's own words: the step is saved with an error and
  cannot be published until someone picks the account in the step (or you set it with `edit_workflow`
  `modifyStep` `stepPatch: {integrationAccountId}`).
- Triggers carry it the same way, but GHL has no save gate on a trigger without one.
- The engine does not list accounts or connect one: that is the app's Manage account / Integrations page in the
  sub-account. An AI agent's tool using an integration needs no account (GHL falls back to the location's default).

## Authoring a marketplace trigger

```js
{ marketplace: true, type: 'whatsapp_inbound_prod', name: 'Whatsapp Inbound',
  filters: [
    { field: 'payload.message.text', title: 'Message', type: 'string',
      operator: 'string-contains-any-of', value: ['Book now please'] },
  ] }
```

The engine emits `masterType: 'marketplace'` plus the `version` and `templateId` resolved
from the live index, and every condition with `id === field` (a marketplace condition
addresses the event payload by dotted path, not a catalog field id).

**Filter fields come from the app's own `filters[]` schema — read it, don't derive it.**
Read it from the ASSETS endpoint (`GET /workflows-marketplace/location/{loc}/assets`) —
**not** `list_marketplace_apps`. That tool reads the MODULE endpoint (install truth), and
its `schemaFor` projection (`mcp-internal/core/tools.mjs`) emits `key, version, templateId,
inputs, customVars, branchesConfig, info` — no `filters`. The module payload may not even
carry `filters[]` at all; only the assets response is confirmed to. Don't infer them from
`customVars` — see `docs/marketplace-rail.md` §5.

**Operators are per FILTER TYPE.** Defaults come from `getDefaultOperatorForFieldType`
(`MarketplaceFilter.ts:1137-1149`); menus from `OperatorOptions` (`utils/conditions.ts:46`) except
`string`, which `MarketplaceFilter.ts:1391-1402` overrides with its own two-entry menu:

| Filter type | Default | Menu |
|---|---|---|
| `string` | `string-contains-any-of` | `string-contains-any-of` ("Contains phrase"), `has_value` ("Is not empty") |
| `select`, `select_with_pagination` | `==` | `==`, `!=`, `has_value`, `has_no_value` |
| `multiselect`, `multiselect_with_pagination` | `is-any-of` | `index-of-true`, `index-of-false`, `has_value`, `has_no_value` |
| anything else | `==` | — |

🔴 The wire value for "Is not empty" is **`has_value`** (`MarketplaceFilter.ts:1397-1400`). The
engine shipped `is-not-empty` in its operator set until 0.39.0 — the i18n KEY fragment
(`...marketplace.is_not_empty`) transcribed as if it were the value. It is still accepted so
nothing that compiled before starts failing, but `has_value` is the one to author.

The engine no longer requires you to supply an operator: an omitted one takes the drawer's own
default for the filter's declared type, exactly as the UI pre-selects it. What is refused is an
operator that type's menu does not offer.

There is no plain equals on a `string` filter. On a `multiselect`, `correctOperatorForArrayComparison`
(`:300-312`) swaps `is-any-of` <-> `contains-any` automatically depending on whether the comparison is
array-to-array, so both spellings are live for the same intent.

The stored row also carries `type` (the filter type) and `title`. Until the engine derives the type
from the app's declared filter schema (§4.2-3 of the Phase-5 review), author `operator` explicitly
from the row above for the type you know the field to be — a `multiselect` customVar written with
`string-contains-any-of` saves and never matches.

**Every trigger-level match is therefore a substring match.** If two of your build's
marketplace trigger filter values are substrings of one another (`'Book now'` inside
`'Book now please'`), the engine **warns** but still builds — it cannot know you didn't
intend the overlap, but the shorter value will double-fire alongside the longer one.

## What you get back: stored shapes

Emitted shapes match what GHL itself stores, live-verified round-trip 2026-08-16 against a
real account (12/13 exact-match on stored key sets; the one difference — `next`/`parentKey`
on the step — is a pre-existing engine-wide convention applied to every step type, not
marketplace-specific). See `docs/marketplace-rail.md` §3 for the full annotated JSON.

Two shapes worth knowing before you build:

- **A stored marketplace ACTION carries no `version` and no `templateId` anywhere** — its
  complete stored key set is `id, stepIndex, order, attributes, name, type,
  isMarketplaceAction`. Only the **trigger** stores version/templateId. `check_workflow`'s
  `marketplaceDrift` reporting is therefore **trigger-only** — there is nothing on a stored
  action to compare a schema version against.
- The workflow body carries `meta.stepIndexCounter`, keyed by **action key**, incrementing
  a per-key occurrence counter that the builder renders as the step's `#N` canvas prefix.
  The engine emits this for you; you never author it directly. 🔴 It is a **HIGH-WATER
  MARK, not a running total** — accumulating onto the stored number sends it to 24 for 12
  steps (live-caught on a hand-rolled migration before the engine owned this path). On the
  edit path the engine recomputes both the per-step `stepIndex` and this counter from the
  final templates, so it is idempotent across re-runs, and any step whose number moved is
  reported in `modifiedSteps` so the server actually persists it. Correct `#N` numbering on
  the canvas is the cheap visual proof the metadata took.

## A key collision handled by design: `contact_engagement_score`

The live catalog has exactly one key (of 481 measured) that is **both** an action and a
trigger: `contact_engagement_score` (action: required `operator`/`points`; trigger: no
required inputs). Action and trigger keys are not one namespace, so `engine/marketplace.mjs`
keeps them in **two separate maps** (`parseMarketplaceActions` / `parseMarketplaceTriggers`)
joined behind a single index whose `get(key, kind)` requires the caller to state which kind
it wants — `kind` is `'action'` or `'trigger'`, with no default and no "whichever exists"
fallback. `marketplaceEntry(node, ctx, kind)` in `compiler.mjs` calls it that way from both
sides: the STEP path (`marketplaceAttributes`) always asks for `'action'`; the TRIGGER path
(`buildTrigger`) always asks for `'trigger'`. So an authored **action** node of type
`contact_engagement_score` always resolves against the action's schema (`operator`/`points`
enforced), and an authored **trigger** node of the same type always resolves against the
trigger's schema (its own `templateId`, never the action's) — regardless of collision.

This mirrors the same fix already applied to `check_workflow`'s drift path
(`action-schema.mjs`'s `parseActionSchema` / `parseTriggerSchema` split; see
`docs/marketplace-rail.md` §6 for the full account) and closes the matching gap that used to
exist on this build-time resolver, where a single shared `byKey` map let triggers (parsed
second) silently overwrite actions on this exact key. If a lookup fails for a key that
*does* exist under the other kind, `MARKETPLACE_KEY_UNKNOWN`'s message says so explicitly
(e.g. "is only published in this location as a marketplace trigger" when an action lookup
was requested) rather than the generic "no app publishes that key" — the tell for an author
who put a trigger key on a step, or vice versa. See `engine/marketplace.test.mjs` and
`engine/marketplace-emit.test.mjs` for the collision proof (inline fixture, both directions,
action-required-fields-enforced and trigger-templateId-correct).

## Discovery and errors, at a glance

| Situation | Code | Fails |
|---|---|---|
| Key resolves in neither assets nor module | `MARKETPLACE_KEY_UNKNOWN` | build (throw) |
| Key resolves, but the app isn't installed in the target location | `MARKETPLACE_APP_NOT_INSTALLED` | build (throw) |
| A `required` input is absent or blank after any schema-default fill | `MARKETPLACE_REQUIRED_FIELD` | build (throw) |
| A schema default filled a blank field | `MARKETPLACE_DEFAULT_FILLED` | warns, still builds |
| An attribute key the app doesn't declare | (unnamed) | warns, still builds |
| A trigger filter's operator isn't `string-contains-any-of` / is-not-empty, or is missing | `MARKETPLACE_FILTER_OPERATOR` | build (throw) |
| Two marketplace trigger filter values are substrings of each other | (unnamed) | warns, still builds |

Full index of every native step/trigger type: `references/capabilities.md`. This page
covers only what's different for the marketplace rail.
