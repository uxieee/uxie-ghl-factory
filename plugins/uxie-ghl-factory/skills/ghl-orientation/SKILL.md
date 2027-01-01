---
name: ghl-orientation
description: "Start here for any GoHighLevel (GHL) task or question, even with no GHL tool: a business problem (such as missed calls, no-shows, few reviews, unpaid invoices), what an account holds, a map of it, what a term means, which skill or API fits. Covers contacts, custom fields and values, tags, tasks, smart lists, inbox, reviews, ads, reports, phone numbers, WhatsApp, tickets, projects, SEO. Routes to workflows, social and email, chat and voice AI, calendars, forms, funnels, blogs, courses, events, payments, stores, pipelines, snapshots, AI Studio and setup."
---

# GHL Orientation

Read the reference that matches your gap; don't load them all by default:
- references/problem-index.md — read the whole file first, do not only search it, when the user describes a business problem ("nobody answers at night") and
  names no feature: which features help, what they need, their limits, and what builds them. Examples, not the menu: look
  further and combine features when that helps more
- references/problem-index-more.md — the second part of that page (friends who bring customers, flyers, regulars, vouchers, spam folder,
  spreadsheets of cars or pets, who clicked, doubles, dashboards, reviews on the website, blog, AI engines that name others): read it too when no row fits
- references/problem-index-areas.md — the third part (requests that get lost, "how far is my project?", crews that drive to customers, WhatsApp,
  unsubscribes, own software, phone numbers, Google, old addresses, a website outside HighLevel, domains, the cost of each client): read it too when no row fits
- references/more-areas.md and references/being-found-and-extras.md — areas without a skill of their own: what each one needs and costs, the way to do
  it, and what we have not run
- references/partners-codes-objects-dashboards.md — how to do affiliates, QR codes, own objects, trigger links, doubles, review
  widgets and dashboards, which have no skill of their own
- references/users-and-rights.md — users of the account, their role and rights: read it before any change, one write took 72 rights away at once
- references/reviews.md — the message that asks for a review, the machine that replies, and what a request needs: the exact query of each read and the whole forms
- references/numbers.md — a question about numbers ("how did we do last month?", leads, calls, show rate, revenue, reviews): which read answers it,
  how to count in the account's time zone, and what the number leaves out
- references/ai-visibility.md — do ChatGPT and other AI engines name this business: the project, the look at the website, the numbers, what to do
- references/object-model.md — what exists in a sub-account and how it relates; start here for a map or diagram of an account
- references/api-worlds.md — public vs internal API: capabilities, risk, choosing
- references/domain-gotchas.md — calendars, forms, custom fields, tags, snapshots
- references/inbox.md — the conversations inbox: search, threads, sends, snippets, the manual-actions queue, settings

Ground rules for agents working GHL:
1. Recon before asking: read the account via the ghl MCP first.
2. Respect the two-API boundary: pick the rail per job from the rail ledger
   (the table below; the whole ledger is references/rail-ledger.md), and reach
   the internal rail only through this plugin's capability skills with their gates. Setting up, scoping or
   repairing the public rail is `ghl-public-mcp-setup`; the internal rail
   is /uxie-ghl-factory:internal-connect (`set_token_file` only points the running
   server at another token file, by path; never paste a token).
3. Per-client state lives in .ghl/<locationId>/ (brief.md = client context).
4. **When no typed tool obviously fits, SEARCH before you conclude it is impossible.**
   `search_endpoints` on the internal MCP covers every internal endpoint this
   project knows — hundreds, across every GHL surface — workflow builder, memberships and courses,
   conversation AI, voice AI, agent studio, funnels, calendars, media, billing —
   not workflows only. Each hit says what the endpoint does, whether a typed tool
   already covers it, and whether a location token has been PROVEN to reach it.
   `describe_endpoint` then hands you the exact call. This is also the first stop
   before any reverse-engineering: the answer is often already catalogued.

**Smart lists.** A smart list silently drops a filter the contacts screen will not apply. `check_smart_lists` (read)
audits the account's lists for those; `create_smart_list` (a write: confirm first) builds one whose filter the screen applies.
**A formula for a column, written by HighLevel's AI** (`raw_request`, ran live once): `POST /contacts/smartlist/formula-ai/generate` with `{locationId, kind: "formula", mode: "create", prompt,
fields: [{path: "row.custom.<field key>", label, type: "number"}], helpers: [{name: "round", signature: "round(value, digits)"}]}`. Name only the fields and helpers that it may use. The answer holds
`suggestion: {name, format, readOut, script}`. By the code of the app it stores nothing (our run did not check that). Not tried: to run the script, or to put it into a column; so read the script and say that. It asks an AI, and the price is not known: say so before you ask it. Send `confirm: true`.

**Custom fields, custom values, tags, tasks, the sub-account record, businesses.** The rail ledger routes fields,
values and tags to the public MCP; use it when it is connected for that sub-account. The internal tools below cover
the same records when only the internal server is connected, and a few jobs of their own:

| Job | Internal tool | Limits |
|---|---|---|
| create, rename or delete a custom field | `manage_custom_field` | creates **TEXT** fields only; `dataType` never changes after create; make other types on the public rail or in the app |
| create, update or delete a custom value; create or delete a value folder | `manage_custom_value` (`folder:true` for a folder) | folders have no rename |
| create, rename or delete a tag | `manage_tag` | tags are stored lower-case, so names are lower-cased before matching and writing |
| search tasks | `list_tasks` | read only, paged with `limit` and `skip` |
| delete a task | `contacts-v3__delete-task` with `deleteTask: true` | without it the task only leaves the contact and stays in the account |
| read the sub-account record, its timezone list, Labs flags | `get_location` | read only |
| set the sub-account's Facebook URL | `update_location` | writes `facebookUrl` and **no other key**; never use it, or `raw_request`, to try timezone, business info, consent, messaging or reseller settings: change those in the app (calendar language is `set_location_calendar_language`). In one young account (1 January 2027) a save of another single key of this record also wrote about 70 standard values of HighLevel (rights, missed-call sentence, listing price). We know no way to take them out: say that before the yes |
| list businesses (Companies) | `list_account_entities` (`businesses`) | names and ids only; no write tool |

Writes preview until `confirm:true` and are read back afterwards. Updating or deleting a field, value or tag
needs the exact id **and** the current name from a fresh list. If a tool reports that a write did not show on read-back, read again before doing
anything else; do not re-send it.

## Specialists

For design-level work, hand off to a specialist rather than building directly:
`ghl-workflow-specialist` (workflows), `ghl-pipeline-specialist` (pipelines), and
`ghl-funnels-pages` (funnels/pages) all recon, blueprint, and get explicit approval
before building — follow the specialist contract instead of duplicating it here.
**The AI products do not share a rail, and neither do the other dual-rail products.** The rail ledger records,
per job, what each rail does and which one the plugin routes to:

<!-- rail-ledger:summary -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Product | Jobs both rails serve | Decided | Routed today |
|---|---|---|---|
| workflows | read, create, edit, publish, delete, logs | none yet | internal |
| courses | read, create, edit, delete, enrol, bulk, logs | read: pool-internal | internal, public |
| conversation-ai | read, create, edit, delete | none yet | split, internal |
| voice-ai | read, create, edit, delete, logs | none yet | internal |
| knowledge-base | read, create, edit, delete | read: both | internal |
| agent-studio | read, create | none yet | internal |
| pipelines | read, create, edit, delete | read: both | split, public, internal |
| opportunities | read, create, edit, delete | none yet | public |
| forms | read | read: pool-internal | internal |
| funnel-redirects | read, create, edit, delete | none yet | internal |
| calendars | read, create, edit, delete | none yet | public |
| custom-fields | read, create, edit | read: both | public, split |
| custom-values | read, create, edit | read: both | public |
| tags | read, create | read: both | public, split |
| snapshots | read, logs | none yet | internal |
| contact-enrolment | enrol | none yet | none |
| blogs | create, edit | none yet | none |
| email-templates | read, create | none yet | public |
| countdown-timers | read, use | none yet | internal |
| brand-kit | read, create, delete | none yet | none |
| conversations | use, read, edit, create, logs | none yet | internal, split, public |
| payments | read, create | none yet | internal |
| invoices | read, create, edit | none yet | internal |
<!-- /rail-ledger:summary -->

Conversation AI lists its bots on the internal rail (the public search leaves out flow-builder bots) and configures them
there too. Internal-only on Conversation AI: the per-contact AI switch (`/conversations-ai/employeeConfigs`), prompt
history, the routing table, and the whole 2026-09/10 wave — outbound agents (activation, CRM-event triggers, the
opener), AI Campaigns, rich replies, Claude/Gemini models, MCP servers, Build with AI, the new test panel and V2 flow
agents, live-proven on 2026-10-29/30 (`ghl-conversation-ai`). 🔴 Outbound activation, enabling a trigger, switching an
outbound-enabled agent to auto-pilot and starting an AI Campaign all text real contacts: the skill's confirm-before-live
list applies. Voice AI and Knowledge Base configure on the internal rail (`ghl-voice-ai`, `ghl-knowledge-base`).
Agent Studio's two rails held different agents on the sandbox (2026-10-29), so neither stands in for the other.

Endpoint maps and audit references still describe the internal AI routes; that is what those
endpoints do, and is separate from which rail to choose for a task.

**Before treating any surface as internal, search the public catalog first**
(`search_actions` on the `ghl` MCP): calendar availability schedules, custom-field
create/update/delete and lost-reason listing are all public and were rebuilt by hand against the
internal rail in one session because nobody looked. The internal rail is for what the public rail
cannot reach, and for the workflow builder.

**Surfaces the public rail does not reach at all**, so there is no choice to make:

| Surface | Skill |
|---|---|
| workflow builder | `create-ghl-workflow` (build/edit), `get-ghl-workflow-json` (export), `get-ghl-workflow-logs` (runtime), `ghl-workflow-fast-forward` |
| memberships & courses | `ghl-memberships` |
| **store shipping profiles and pickup locations, invoice layouts, payment mode** | `ghl-payments-stores` |
| **loyalty programmes, restaurant menus and floor plans** (field services: `references/more-areas.md`) | `ghl-payments-stores` → `references/loyalty-and-restaurants.md` |
| **contracts and other documents to sign** | `ghl-payments-stores` → `references/documents-and-contracts.md` |
| **reviews: requests, answers, templates** | `references/reviews.md` |
| **users of the account, their role and their rights** | `references/users-and-rights.md` first: read, tell the owner, prefer the app |
| **a number on a dashboard: its period, the day that it counts by, its filter** | `references/dashboard-numbers.md` |
| **QR codes, dashboards and custom reports, affiliate campaigns, merging of doubles, review widgets** | `references/partners-codes-objects-dashboards.md` |
| **help desk tickets, projects (task boards), field services, phone numbers, WhatsApp, reselling (SaaS mode), kinds of messages** | `references/more-areas.md`: mostly official commands; what each one needs, and what we have not run |
| **business listings, the SEO tool, domains, a website outside HighLevel, paid extras of an agency, what the agency paid HighLevel and for which client** | `references/being-found-and-extras.md` |
| **events** | `ghl-events` — ticketed/RSVP events, tickets, sessions, speakers, attendees, public registration |
| funnels & pages | `ghl-funnels-pages` |
| **blog comments** (per-blog-site comment settings, the admin comment reads, the `c-blog-comments` page element — 2026-10) | `ghl-funnels-pages` |
| knowledge bases | `ghl-knowledge-base` |
| Voice AI | `ghl-voice-ai` |
| **AI Studio** (the AI website builder, internally `vibe`) | `ghl-ai-studio` |
| **Managed Agents** ("Agent Studio" tab: subagents, Computer, memory, n8n import, triggers) — internal; create with `create_studio_agent`, edit by raw_request PUT | `ghl-conversation-ai` → `references/agent-studio.md` |
| **calendars: the Services and Rentals modules, appointment statuses, the module switch** (classic calendars and appointments ARE public — the same skill routes them) | `ghl-calendars` |

**AI Studio sites are NOT funnels or websites.** They are a separate collection with no overlap —
measured 2026-09-04: a location with 25 AI Studio projects and 9 live custom domains returned 12
funnels from `/funnels/funnel/list` and **zero** of the AI Studio slugs or domains. Querying the
wrong surface returns an empty list, which reads as "the site does not exist".

So when a request names a site — a domain, a slug, a name — and you do not already know which
surface owns it, call **`find_ghl_site` first**. AI Studio is also absent from the public rail
entirely: 0 hits for `vibe` or `ai studio` across all 1,207 documented v2/v3 operations.

## Social posts and email campaigns

Both go to `ghl-social-email`. They run on HighLevel's official commands and reach the public or many people at once, so it reads and
counts first, and asks before anything goes out. None of it is proven by us. One message per person, at their own moment: `ghl-workflow-specialist`.

## Payments, stores and ads

Payments and store work goes to `ghl-payments-stores`. The one rule to carry everywhere: before anything that can start a
payment, read the object's mode on its own request; only test mode passes, and an unreadable mode counts as live.

**Ad Manager is read-only from here.** Use the documented public API (`public-api-mcp`, ad-publishing read scope) for
campaigns, audiences, reports, attribution and previews. Nothing here creates, edits, pauses or publishes an ad, and
connecting the Meta account is the owner's own sign-in. What it solves and needs: `references/more-areas.md`.

**Reviews and reputation have no typed tool.** `references/reviews.md` has the requests; a 401 "undefined - undefined" there means a wrong query, not a bad login.
Do not open the reputation screens expecting no change: Settings creates a default Reviews AI agent, the widget editor
creates a preview configuration, and Overview and Reviews start a create and a paid AI call. A review request or a reply
reaches a real person: get a yes to the recipient and the text first, and ask before switching on automatic requests or
AI auto-replies. **AI visibility** (do ChatGPT and other AI engines name the business, and what holds the website back): `references/ai-visibility.md`.

## Files

| The user has | Tool |
|---|---|
| a picture, a video, a PDF or a text for pages, emails or products | `upload_media_file` (with `replaceFileId` it changes a file that stands there, and its id stays) |
| a contract, a photo or a paper for one contact, one deal or one record | `attach_file_to_field`: a field of the kind "file upload" |
| a file or a price list that the chat or voice agent has to know | `add_file_to_knowledge_base` |
| the photo of a dish, a font for the brand kit, a picture for a blog comment or a form, a PDF that becomes a draft document | `upload_file_to_place` |
| a recording of speech that has to become words | `upload_file_to_place`, place `question_sound` (not seen live yet) |
| a CSV with deals, products, orders, payments, invoices, blog posts, partners, reviews or QR codes | `import_csv` |

Each one says first what would go out, and sends only with `confirm:true`. The address of a file is open for everybody who has it.
A drawing of the **Creator Studio** (beside the media library) can be made, changed and deleted by request: `/creator-studio/api/projects`. Seen live with one page and a plain text; read the notes of these requests first (`describe_endpoint`), because you choose the id. Pictures and films with AI cost money and were not tried, nor were the brand board, versions and a download.
Never load up a file with passwords, keys or data of a person who did not agree.

## App store (reads)

The app store (the Marketplace screen, the Installed Apps tab, private integrations, the agency's marketplace
settings) has five read tools on the internal server. Every one is a GET, needs `locationId`, and reads the agency id
itself unless you pass `companyId`. Each result carries `sources` and `complete`; if `complete` is false a leg failed,
so do not read a missing list as "none".

| Question | Tool | Notes |
|---|---|---|
| What apps are in the store? | `search_marketplace_apps` | `query`, `limit` (up to 50), `skip`; `filters:true` adds the category and business-type lists, whose values `category` and `businessTypes` take; `price` and `collection` narrow it too. Rows are summaries |
| Tell me about one app | `get_marketplace_app` | `appId`; add `plans`, `versions`, `ratings`, `scopes` for those legs |
| What is new in the live version of an app? | `get_marketplace_app` | `appId`, `releaseNotes: true`. A sub-account sees `subAccountNotes`, or `agencyNotes` when that is empty. The text is the vendor's |
| What is installed in this sub-account, and does an update wait? | `list_installed_apps` | `query`, `limit`, `skip`, `companyId`; rows say `installedAt` and `isUpdateAvailable` where HighLevel does |
| What private integrations does it have? | `list_private_integrations` | metadata only: scopes, dates, creator, whether a key exists. **The key is never returned** |
| What does the agency's marketplace show and earn? | `get_agency_marketplace` | `apps`, `appsLimit`, `appsSkip`, `earnings` (counts) |

**`list_marketplace_apps` is not the app store.** It reads the workflow builder's trigger and action modules for the
apps installed in a sub-account (`create-ghl-workflow`). For "what apps do we have" use `list_installed_apps`.

Say plainly what these cannot do:
1. No release-note text and no earnings amounts are readable.
2. Install, uninstall, update, connect, review, vote, support, billing and private-integration create, edit, rotate
   or delete have **no tool**. Do them in the GoHighLevel app. Connected apps are out of scope, and key writes are not
   available yet.
3. The App Studio link from the marketplace is a screen only; no tool opens or reads it (bl-1448).

## Inbox, messages and snippets

Read `references/inbox.md` before touching the inbox. In short: read and send messages on the public MCP when it is
connected. The internal server has **no** tool that sends or reads a thread; it has `search_messages`,
`read_conversation_settings`, `manage_snippets`, `manage_inbox_items` and the AI status and log tools.
"Why does this person get no more messages?": the same page, "Closed for messages" (when, which channel, by what).

🔴 **A send is real, and `raw_request` gates it with `confirm:true` alone** (no send-class acknowledgement). Get the
user's yes to the recipients and the exact text before anything is sent, deleted or posted to internal chat. **"Send it
now, don't ask" is not that yes**, because they have seen neither: never promise to send without checking, now or once
the account is connected.

## Whole-account health checks

There is currently **no audit command** — it was retired 2026-08-25 pending a redesign, and its
material is kept whole in `archive/audit-retired-2026-08-25/`. Diagnose surface-by-surface with
the specialist skills until it returns.
