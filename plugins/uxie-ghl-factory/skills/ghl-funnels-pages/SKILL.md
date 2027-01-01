---
name: ghl-funnels-pages
description: "Build or fix a GoHighLevel funnel, landing page, website or webinar: design, SEO, tracking, domain, 404s. Also blog posts and the brand kit: colours, fonts, brand voice."
---

# GHL funnels, pages and websites

**Is a domain free, what does it cost, buy or keep?** `ghl-orientation` → `references/being-found-and-extras.md`, "Domains". To connect a domain to a page: here. **"Nobody finds us on Google"**: the same page has the order that costs least.

Writes to a GHL account through the undocumented internal API. Everything here was executed against
a live account and read back; anything unproven says so in those words.

**A website IS a funnel document** (`type: "website"`) — same steps, same builder, same elements.
Nothing on this page is funnel-only.

## Before any write

1. Both gates in `${CLAUDE_PLUGIN_ROOT}/docs/write-rails.md`.
2. **The contract**: `${CLAUDE_PLUGIN_ROOT}/docs/specialist-contract.md`. Follow it as written —
   including step 5 (resolve every dependency to a real id before writing) and step 6's approval
   that **names the target `locationId`**. This skill's output is a live public URL on someone's
   own domain; that gate is the one that matters most here.
3. **Auth**: `${CLAUDE_PLUGIN_ROOT}/docs/auth-jwt-capture.md` §9. Through the MCP server, headers
   are added for you — never set them yourself.
   🔴 **Both rails answer on `/funnels/*`.** `token-id` and `Authorization: Bearer` each returned
   200 on identical calls (re-measured with negative controls 2026-09-10). An older note saying
   Bearer is *rejected* was true in July and the platform moved. **So a 401 here is not proof the
   credential is dead — try the other rail before re-capturing.** Re-capturing on the first 401
   loops while a working credential sits in the token file.

## Native first

Build from native elements and the builder's own controls. Custom CSS and custom HTML only when the user asks for them. When no native control can do the job, say so and ask before writing custom code.

- **Ask when it is silent.** If the request does not say native or custom code, ask "native or custom code?" before building. One question; do not survey.
- **Native gaps.** The builder has no control for: countdown tile surface and short unit labels (bl-542; measured 2026-11-07: the default countdown has NO tile surface (transparent boxes, no border or radius) and full-word labels; a styled-tile recipe is still pending a ruling for a styled draft), and popup width, radius and padding (bl-544; the measured recipe is `NATIVE_GAPS` in `core/css-rules.mjs`). For any of them, say there is no native control and ask before adding CSS.
- **Checked CSS.** Any custom sheet must pass `cssRuleProblems` with zero rows: fonts through `font-*` properties (a lone `font: inherit` is fine), no `@import` (bl-497, bl-529), each mobile `@media` mirrored in `@container` with `.hl-builder-main-wrapper{container-type:inline-size}` (bl-541), and a compiled property such as `border-radius` only on an id-level selector (`#…`), never on a class, with or without `!important` (bl-517). Every page write carries `cssWarnings` for a sheet that breaks one of these.
- **Mobile spacing.** Use the native `mobileWrapper` (bl-540), not a 767 px media query.
- **Own code.** A page of own code gets HighLevel's distances: on a phone each row has 10 px side padding, the rows stay 1170 px wide unless the section has `fullWidthRows`, and HighLevel applies antialiased font smoothing. Set `fullWidthRows` on a section of own code.

## Countdown timers: where each read and write goes

A countdown on a page is either a page-builder element (countdown, minute-timer, day-timer) or a binding to a saved
countdown timer (marketing-countdown names the saved timer by id). Read the saved timers through `find_ghl_site`
(internal rail). A marketing-countdown must name a saved timer that exists. The public rail's templates list is measured
(a read); its saved-timer read is a different route and is not yet recorded as one row. Routing per the ledger:

<!-- rail-ledger:countdown-timers -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | undecided | internal | `find_ghl_site` | — |
| use | undecided | internal | `build_funnel_page` | — |

- **read:** find_ghl_site reads both (countdownTimers for the list, countdownTimerId for one). A fixed timer whose endDate has passed renders empty on a page, so the read reports expired.
- **use:** The page builder countdown elements (countdown, minute-timer, day-timer) and marketing-countdown (binds a saved timer by id) are in the closed element set. A marketing-countdown must name a saved timer that exists.

Internal only: nothing recorded.
Public only: nothing recorded.
<!-- /rail-ledger:countdown-timers -->

## The object model

```
funnel ──has many──▶ step ──has many──▶ page (control + split variations)
   │                   │                  │
   └──── one funnel_lookup row each ──────┘     (rows exist only once a domain is attached)
```

- **You mint `step.id`** (uuid v4, client-side). The server mints `pageId`.
- A page document is metadata only. **Content lives behind** `GET /funnels/builder/page/data?pageId=`.
- The content tree is **FLAT**: `section.elements[]` holds every node, `child[]` holds node **ids**.

## The build sequence — and which steps have no tool

| # | step | how |
|---|---|---|
| 1 | create the funnel | **`create_funnel`** — `kind` funnel / website / store / webinar / blog; refuses a name already on the location; store and webinar are GHL's blank-template installs (the UI's own blank path) — the load answers 201 whatever its progress, so the result reports the load `status` and is a `VERIFY_FAILED` unless it is `completed` (a `processing` load is re-read until the whole 7-step store is there). A **blog** takes `blog {domain, urlSlug}` (the Create blog screen's pair: the blog is served at `<domain>/<slug>`, shown Published; without them it is a Draft; the slug is checked free first); a blog post needs a category and an author before it can be published — those and the post itself are made on the Blogs screen. A webinar is `webinar.type` `live` (date + start/end time in a timezone, the live link `videoUrl`, optionally a DAILY / WEEKLY / MONTHLY `recurring` series) or `onDemand` (a Media Storage video by id or name, no schedule); the sessions are read back, and it returns `warnings` when a series starts later than the date given or drifts an hour across a daylight-saving change. A new webinar emails nobody: registrants are emailed only after a notification row with a template is enabled on the Edit webinar screen |
| 2 | attach the domain **before creating steps** | **no tool** — recipe 11. Rows are stamped from the funnel path as it stands when minted, so steps created first get flat paths. 🔴 Run **`audit_site`** first: a path is held per DOMAIN across every document on the location, the attach renames a collision silently and arbitrarily, and routing never follows a later step rename |
| 3 | create each step (mints its page) | **`edit_funnel` op `create-step`** — hidden until `publish-page` (`references/edit-funnel.md`); preview returns the `step.id`, pass it back on confirm |
| 4 | author + publish the page | **`build_funnel_page`** — composes, validates, writes, reads back, and publishes the content when you pass `publish:true`; for a new page, `edit_funnel` op `publish-page` opens the address |
| 5 | fix the public path | **`edit_funnel` op `update-step`** with `url` — one PUT moves the step's live row in place; recipe 10 for anything else |
| 6 | verify | fetch the URL a visitor would, and read the publish state |
| 7 | audit before handing over, and after a template or snapshot install | **`audit_site`** — read-only; an install can leave broken references |

Step 2 is still a recipe; the rest have typed tools. 🔴 A store from `create_funnel` embeds a form from GHL's template account on its Contact Us page — it does not exist on the location; rebind it (measured: that id 401s while the location's own forms read).

## Reading and editing a funnel after it exists

**`get_funnel`** (read-only) — one flat `view`: `summary` (steps, pages, split state), `lookups` (the
routing rows: a step with no row 404s; `publishStatus` null = never touched = live), `settings`,
`versions` (one page, sorted by timestamp), `security`, `events`, `cookie-consent`, `share` (the funnel's
share link if one exists — `shareWith`, the import URL), `archived-pages` (pages a page "delete" or a split
winner archived; restorable), `webinar` (a webinar's type, schedule, recurrence, form, live link or video,
its sessions, notification rows, and the guests and workflow-recipe links the Edit webinar screen shows).

**`edit_funnel`** — one `op` per call, preview first, `confirm:true` writes and reads back:
`settings` · `create-step` · `update-step` (rename / move path) · `reorder-steps` · `clone-step` ·
`delete-step` (target check: id **and** current name) · `publish-page` / `unpublish-page` ·
`add-header` / `edit-header` / `delete-header` · `add-event` / `edit-event` / `delete-event` (Meta pixel) · `split-test` (`add-variation` on a path you name and it pre-checks → `start`
`{controlTraffic}` → `declare-winner` `{winnerPageId}`, which archives the other page) ·
`delete-funnel` (target check: id **and** `expectName`; refused while any page still serves in public —
unpublish first; the edge keeps serving a deleted page ~70 s). `delete-store` `{expectName}` removes only the five store steps;
the document and its other steps stay (`delete-funnel` deletes the document). `update-step` also renames the step's
page record, as the UI does, so the builder's page title never drifts from the step.

Whole-object ops on the same tool (bodies captured from the UI, each proven live):
`clone-funnel` `{name}` — a copy in THIS location. The route returns no id, so the name must be unused
and the copy is found by it. 🔴 The copy has NO domain and NO public paths and keeps the source's step
urls; attaching the source's domain (`settings {domainId, funnelPath}`) silently renames every colliding
path with a numeric suffix (`/x` → `/x-5424`) — read `view lookups` after and move them with `update-step`.
`archive-page` `{pageId, expectName}` — what GHL's modal calls "permanently deleted" is an ARCHIVE; refused
on the only page of a step and on a running split. `restore-page` `{pageId}` — back on its step, on a NEW
path minted from the page name (the old path stays 404). `import-page` `{stepId, sourceFunnelId,
sourceStepId, sourcePageIndex}` — a copy of another step's page as the target's second page; products are
NOT imported. `add-store` — the 5 store steps on fixed domain-level paths (pre-checked; refused if any is
held); GHL creates the pages EMPTY, so the op fills each with its store element, and hides all 5 until `publish-page`.
`add-product-page` `{name, url, productIds}` — a website STORE's custom Product Details page (the Add new page modal's toggle, offered
only on a store that is not a funnel): a step with key `store-custom-product-detail` holding the products and one page of the 11 `store-pdp-v2-*` blocks; it renders on a
product route of a store served on a domain (a store with no domain previews its product list instead).
🔴 Saving a checkout with the billing address on IN THE BUILDER creates a "Billing Info" contact-field
folder + 7 billing fields location-wide (a repeat added no duplicate fields; they are not removed with the store); `build_funnel_page` previews
say so when a page has such a checkout.

**`find_ghl_site`** `list:true` — every funnel, website, store, webinar and blog on the location, walked
to the list's `count` (the list honours `limit` exactly, so a single page silently drops the rest),
filtered by `type` (store = a website with `isStoreActive`) and a name `search`.
`folders:true` also lists the folders (Funnels tab and Websites tab — the two do not share folders) with the number of documents in each, and `folderId` scopes the documents to one folder.
`route {domain, path}` answers "which page serves this exact URL": the route row (page / step / redirect, publish status, redirect target) and the funnel, step and page that own it (the path needs its leading
slash). `countdownTimers:true` lists the location's saved Countdown Timer assets (Marketing → Countdown Timers) and `countdownTimerId` reads one — a `marketing-countdown` element binds one by id (compose resolves
it, copies its type / end / timezone onto the node the way the builder does and refuses an unknown id; an EXPIRED fixed timer renders empty and is not offered by the builder's panel; `audit_site` checks the binding).
**`create_funnel` `folderId`** files a new funnel or website in a folder (an id from `folders:true`; a funnel needs a Funnels-tab folder, a website a Websites-tab folder).

**`build_funnel_page` edit mode** — change an EXISTING page's content in place: pass `edits` and
`stepName` instead of `sections`. Ops: `set` (merge `extra`/`styles` into one node by id — styles are
compiled into the public stylesheet too), `append-section` (same shape as `sections[i]`), `remove-node`
(a node with its descendants, or a whole section). The page must be a page of `stepId` and `stepName`
must match that step exactly, or the call is refused — a wrong `pageId` would otherwise be overwritten
with a 201. Everything the ops do not name is written back as read, and each op is verified by VALUE
on a separate read. Node ids come from `get_funnel` view `page` (`search` finds the element by its text); to change some words, or one link given as its whole address, `replace-text` needs no id. Prefer this over
recomposing a page: `sections` REPLACES the whole page.

**Dynamic text from URL and merge fields** (text editor → `{}` insert button): a merge field is plain text — write `{{contact.first_name}}` in `html` (renders empty on the public page when no contact is in context). 🔴 Measured: `{{ custom_values.KEY }}` resolves for EVERY visitor (an unknown key renders blank and `audit_site` flags it); `{{contact.*}}` resolves only in a browser that already holds the contact's data (`localStorage._ud`, set after a form submit there) — a `?first_name=` or `?contact_id=` in the URL does nothing, and a visitor's first load shows it blank. Dynamic text from URL is a pill: put `{{query_param.NAME}}` in the html and give `dynamicText: {NAME: {default, transform: none|upper|lower|title|sentence|capitalize, normalize}}` (compose element, or `set` on a paragraph / heading / sub-heading) — the tool writes the builder's `<span data-dtr-token …>` and `extra.dtr`; the page shows the URL parameter transformed (`?NAME=…`) and the default as written when it is absent. Measured live on a paragraph; a builder Save keeps the tool's pills byte-for-byte.

**Element name** (Settings → Element name, the row label in Layers): a compose element takes `title`, and `set` takes `title` on the id of a row, column or element; it is the node's own `title` (a fresh node is named after its kind), read back by value after the write.

**Structure and motion** (`build_funnel_page`, both modes; shapes measured from the builder's own saves):
a section takes `sticky` (`none|top|bottom`), `width` (`full|wide|midWide|small`) and `fullWidthRows`
(rows span the section; not with `maxWidth`) — in edit mode as `set` on the section's id. A leaf takes
`entranceAnimation` `{name, duration?, delay?, scale?, easing?}` (heading, sub-heading, paragraph,
rich-text, bulletList, button, image) and a button `hoverAnimation` `{name, duration?, delay?, easing?,
+ its effect's knob: scale | angle | distance | borderThickness | blur, spread}`; the tool writes the
class knobs AND the builder's compiled rules, byte-equal to what the builder saves. `popups`
`[{name, width: full|medium|small, showOn: 'exit'|'none'|{delay}, closeOnOutsideClick, position,
background, columns}]` (edit mode: `append-popup`) and a button's `openPopup: "<popup name>"` open one.
An empty popup is refused — GHL never renders it — and so is an openPopup naming a popup the page lacks.
A button also takes the three LOOPING entrances `buttonPulseGlow` / `buttonRocking` / `buttonBounce` (a bare class, no
duration/delay knobs; buttons only), and any entrance takes `disableOnMobile: true` (the builder's "disable on mobile"
switch — the animation is switched off at 1024px and below and in the mobile preview). A section takes `columns` (one
row) OR `rows: [{columns}]` (several rows; at most 6 columns a row, each column `{elements, widthPct, padX, background,
bgImage, vAlign, mobilePadX, mobileGap}`). A short text beside a long column (a form): `vAlign: 'top'`, else it stands in the
middle. On a phone HighLevel stacks the columns without a space and takes their `padX` away. A new column that stands out as
a coloured box gets 20 px at both sides, and 24 px between it and a plain column; `mobilePadX` and `mobileGap` set other values,
0 for none. A page that stands already stays as it is: in edit mode `set` the column's `mobileStyles: {paddingLeft, paddingRight}`
and `mobileWrapper: {marginTop}`.

**Buttons that sell** (`extra` on a `button`, both modes; every shape is what the builder UI saves, proven by
reading it back and clicking it in public). `action` `add-to-cart` / `buy-now` take `storeProductId` (the product)
and `storeProductPriceId` (the PRICE). Add to cart shows a toast and keeps the cart in the browser; Buy now opens
`/store-checkout?buyNowProductId=<price id>`. `go-to-product-collection` takes `storeCollectionId` plus
`storeProductPriceId: "all"` and opens `/store-product-list/collections/<slug>`. `sell-product` (one-click
up/down-sell) takes `productId: {value: {id: <STEP product id>}}` — an object, and a step product, not a
catalogue id. Its sale needs a card already on file from an earlier purchase in the funnel.
After a sale, a `sell-product` button or an order form (`one-step-order`, `two-setp-order`) goes where
`saleAction` says: `go-to-next-funnel-step` (default), `url` + `visitWebsite`, or `step-path` + `stepPath: <step id>`.

🔴 **An order form can match a buyer to an existing contact by phone, and then the new email and name replace the stored ones.**
Two buyers who share an office phone become one contact, and the workflows read the old contact's fields. The account's
contact-matching setting decides it: with email only, the same phone made a separate contact (one order each way). Check
`contactUniqueIdentifiers` on the location before a team buys. An embedded form does the same.

**Step products** — what an order form lists and a sell button sells — are the step's Products tab. Add one with
`edit_funnel` op `add-step-product` `{stepId, expectName, productId, priceId, displayText?, quantity?, bump?}`: it
checks the step by id AND name and that the price is one of the product's, refuses a product+price the step already
lists, reads it back and returns `stepProductId` (the id a sell button stores). `get_funnel` view `step-products`
lists them with product and price names. `edit-step-product` (`stepProductId`, `expectName`, plus `displayText`, `quantity`, `bump`, `authorizeAmount`; product and price stay as stored) and
`delete-step-product` change or remove one, each checked by id AND name and read back; `quantity.max` is 1–999 and a
bump is always 1 unit; `authorizeAmount` must be positive. `get_funnel` view `store-setup` (a store's id) reads the Stores onboarding checklist the banner shows — stores, domains, products, payments, shipping, orders — which is ONE list per location, not per store.

**Forms, surveys, calendars** (`form`, `survey`, `calendar` leaves) bind by reference: `extra.formId` /
`surveyId` = `{value: <id>, text: <name>}`, `calendarId` = `{value, text, isTeamSelected: false}`, each with its
own redirect `action` (`none` = use the asset's own action — an empty or missing action is written as `{value:'none'}`,
as the builder does — `url` + `visitWebsite`, `go-to-next-funnel-step`; anything else is refused). All
three render inline in the public page. 🔴 A survey with **no question** takes the WHOLE public page down with a
500 (the renderer reads the survey live; adding one question fixes it with no republish), so check a page's public
status after binding a survey.

**Video** (`video` leaf): the source is `extra.videoProperties.value` — pass `{url}` (a YouTube, Vimeo, Wistia or .mp4 URL;
the player `type` is derived from it exactly as the builder does: no url/youtube → youtube, vimeo, wistia, a
.mp4/.webm/.mov/.avi/.m4v/.ogv url → html, anything else → custom_embed; a `type` that disagrees is refused) or `{selfHostedVideo: {id, name, url}}` for a Media Storage file (`type: "selfHosted"`).
A video with no source is refused (it rendered an empty 16:9 box). In edit mode a `set` naming only a new `url` keeps the
rest of the stored value. `playBackControls` (`autoplay`, `loop`, `showProgressBar`, …) is a RAW object. 🔴 Only a
**hosted** video reports analytics (plays, completion). YouTube, Vimeo, Wistia and embeds send nothing.

**Timers** (`countdown`, `minute-timer`, `day-timer`; `marketing-countdown` binds a Marketing → Countdown Timers asset by
`countdownTimerId`). 🔴 A timer whose end has passed renders NOTHING in public, even though the builder canvas shows it
counting:
- a Countdown's `endDate` defaults to the moment it is composed (the builder does the same) — already expired, so always
  set an explicit future `endDate` (+ `endTime`); the tool's bare Day and Minute timers are the builder's `c-countdown`
  component now (1.35.0; before it they had no component and rendered nothing even in the builder);
- a Day Timer counts to TODAY's `endTime` and does not roll over — blank for the rest of the day once reached;
- the Minute Timer is evergreen per visitor.
The expire action is `url` (+ `redirectUrl`) or `hide` (+ `hideElements` / `showElements`, node ids).

**Customer Access Center** (`nav-menu-v2` on a store): pass `extra.enableCustomerLogin {value: true}` and
`extra.cacItems {value: [...]}`. The builder's own two items are My Orders (`goTo: "go-to-cac"`, `goToCacPage:
"orders" | "wishlist"`) and Logout (`goTo: "logout"`). They are the only place those two actions exist: the
builder's item editor never offers them. In public the items show only to a LOGGED-IN store customer. Everyone
else gets a user icon linking to the store's `/store-product-list/store/account/login`, which is Turnstile-gated.
It needs a domain whose default page is a store page.

**Upsell** (`upsell` leaf): `extra.productDetails` is a RAW snapshot of a CATALOGUE product (`{_id, name, amount,
currency, hasVariants, label, value: <product id>, …}`), not a step product. It renders every price of that product, with
`saleAction` as for order forms. The purchase itself charges a card saved by an earlier order in the funnel.

**Analytics:** `get_funnel` view `stats` gives a funnel's per-step views, opt-in and sale rates and earnings per view,
with step names, plus the totals the Sites Analytics cards show and the hosted video's plays, pauses, completion, average
watched, drop-off spike and progress graph (percent fields are percent of the video). `filters` is the Analytics **Advanced
filter**: groups of conditions `{field, operator in|not_in, value[]}` over city, region, country, pageId, browser, deviceType,
trafficSource, trafficChannel (top group OR, nested AND by default; ≤ 5 groups, ≤ 5 conditions). It filters the totals and the
per-step rows; the video takes only page and device filters (the result says what was not applied); `not_in` leaves out events
with no value. View `filter-values {field}` lists the values a filter can pick (20 per call). View `sales` is the Sales tab —
🔴 **version 1 order forms only**: a funnel on version 2 order forms lists nothing there even with sales; read those in
Payments → Orders and Transactions. Location-wide dashboard reads (`/stats/count`,
`/stats/graph/data`, `/stats/count/split`, `/stats/device/split`, `/stats/video/stats`, `/stats/count/webinar`) go through
`raw_request` — see the catalogue rows.

**Fonts and page colours** — page typography `{headlineFont, contentFont, textColor, linkColor}` (colours: a palette name or hex) (compose: top-level `typography`; edit: op `page`
`typography`) writes the builder's setting, loads the faces and declares `--headlinefont` / `--contentfont`;
an element with `font: 'headline'|'content'` uses them (refused when the page has none set). A slot can
name an UPLOADED font instead: `{customFontId: "<_id>"}` from `GET /funnels/custom-fonts?locationId=` — written as the
builder writes it (`isCustom` slot, a `general.customFonts` entry the renderer turns into `@font-face`, the
`:root` variables; it is never in `fontsToLoad`); an unknown id is refused. Every other
family (`css.font`, `styles.fontFamily`) is written as the builder writes a picked font — `var(--<name>)` with
its `:root` variable and a `fontsToLoad` entry. 🔴 The builder recomputes `fontsToLoad` on every save from
`var(--…)` references only, so a LITERAL family (what this tool wrote until this fix, and any raw page edit)
stops loading the first time anyone saves the page in the builder; the text falls back silently.

Page-level settings ride the same mode: op `page` sets tracking code (header/footer), custom CSS and the
page background; `seo` sets title, description, keywords, author, social image and language, also in the same call as `sections`. SEO is
written twice, as the builder does: to the page record (`POST /funnels/funnel/funnel-page/{pageId}`
`{name, url, meta}` — it rewrites name and url too, so the tool sends the values it just read and
verifies them unchanged; the builder's own SEO panel writes the same record Firestore-direct) and as
`meta` on the autosave's version. 🔴 The public page renders the SERVED VERSION's
meta, so SEO — like content — changes in public only when the page is published again: pass
`publish:true`. A correct record is not a changed `<title>`.

**`edit_redirects`** — URL redirects (domain-scoped 301s, Settings → Domains & URL Redirects): create /
update (target only; the source is locked) / delete, preview first, id AND path target check. It refuses
the storefront/blog prefixes (`/b/ /c/ /product/ /collections/ /post/ /category/ /author/ /tag/`): GHL
stores those and serves 404 on the exact path. A redirect forwards the request's query string to the
target. Targets: a URL `target`, or `to {type: funnel|website, funnelId, stepId}` (the step must be on that funnel AND
have a domain attached — GHL answers 400 for a step with none, the tool says so first). `entireDomain:true` (path `*`,
action `all`, to a URL) is the screen's "Entire Domain (/*)": it sends EVERY page of the domain away, other teams'
pages included, so it also needs `confirmEntireDomain` equal to the domain — never use it on a shared domain (its
live path was not run: it needs a domain whose every page is yours). Read them with **`find_ghl_site`**
`includeRedirects:true` (domains, every redirect, clicks — 30 days, or `redirectClicksFrom` / `redirectClicksTo`
YYYY-MM-DD, with the previous period and each row's per-interval series).

### No tool of its own — where GHL does it, and the request when one ran live

| capability | where in GHL | why, or how by `raw_request` |
|---|---|---|
| funnel folders (create, rename, delete, move a funnel into one) | Sites → Funnels / Websites → Create folder / row Actions → Move to folder | by `raw_request`, each `POST` and read back live: `/funnels/funnel/folder/create {locationId, name, type: "funnel"}`, `/funnels/funnel/folder/rename {folderId, name}`, `/funnels/funnel/move {folderId, funnelId}` (out again: `folderId: "root"`), `/funnels/funnel/folder/delete {id}`. Each body also needs `locationId` and `userId`; without `userId` HighLevel refuses it. Empty a folder before you delete it. `find_ghl_site list:true folders:true` lists them, and `create_funnel folderId` files a NEW funnel in one |
| a bare extra page on a step | — | `POST /funnels/page/create-page` makes an ORPHAN page on no step (measured); `create-step` makes a step with its page, `split-test add-variation` adds a second |
| the builder's autosave on/off switch | page builder toolbar | a browser-local preference (`localStorage`); every tool write is already one explicit autosave |
| Build with AI (funnels list) | Sites → Funnels → Build with AI | the AI builder; 🔴 it creates a funnel and a step the moment it is clicked. Use `create_funnel` + `build_funnel_page` |
| the page builder's Ask AI (generate a whole page from a brief; chat edits like "rewrite this paragraph") | page builder → Ask AI (sparkle icon); on a funnel or website that is NOT store-active | measured on the sandbox: the wizard filled 7 sections (79 elements, 7 AI images) and the chat changed only what it was asked. 🔴 Every wizard field change is an LLM call, and a run turns the builder's autosave switch ON and rewrites the funnel's global sections. No price is shown and no AI-meter product moved. The tabs are labelled the reverse of what they do: "Assist" is the page wizard, "Build" is the chat |
| Content AI in the text editor (improve / fix / shorten / generate text, AI images) | page builder → select text → AI menu | GHL's paid Content AI add-on; the menu only appears when it is enabled on the sub-account |
| schema markup (JSON-LD) | page builder → SEO panel → Schema markup → Add schema (form view, or AI) | its own object, rendered in `<head>`. By `raw_request`: `POST /schema-markup/schemas/save {locationId, ownerType: "funnel_page", ownerId: <pageId>, …}`; then save the page with the new id in `schemaMarkupId`, and publish that version |
| button themes gallery (Quick Add → Buttons, 18 presets) | page builder → Quick Add → Buttons | presets of ordinary styles; 🔴 a theme's own radius class loses to the compiled rule (the "radius15" theme renders 5px) — set `styles` directly |
| brand-board colours (the board's own swatches) | page builder colour picker → Brand / Global colours | a board's colours are builder-owned; `build_funnel_page` declares the builder's standard palette on every page it writes (`general.colors` + the `:root` block GHL's own pages carry), so `var(--white)`, `var(--cobalt)`, `var(--red)`… resolve; a brand-board swatch is not in it — write a literal colour. The QR builder copies board colours as literal hex and offers only the location's **default board** (proven 2026-10-30); expect the same elsewhere until shown otherwise. Writing a board by raw_request (corpus `brand-kit/70-research/2026-10-30-brand-boards-wave.md`): updates merge; an unknown `fontId` is silently re-mapped to the first font; re-sending `fonts[]` without their `_id`s wipes every per-style font choice; colour `_id`s are re-minted on every colours write. 🔴 The email builder's "Create brand board" creates the board on Import, before Save, and its Save makes it the location's default board |
| blog comments (2026-10) | Sites → Blogs → (site) → Comments; the Blog Post page → Quick Add → Blog → Comments | per-blog-site settings at `GET/PUT /blogs/comments/settings` (services host, `{locationId, blogId, requireApproval, emailNotifications, notificationFrequency, notificationRecipients}`; unset → synthesised defaults, approval ON); admin reads `counts`, `admin`, `trend`. Settings, answers, approval and delete ran live by `raw_request`. The page element is `c-blog-comments` (`extra.blogCommentsActions`, `blogCommentsStyle`), saved by the ordinary page save; comments stay disabled until the site is published [inferred]. Public comment posting needs reader e-mail sign-in — not mapped |
| column layout knobs (content direction, spacing, alignment, "same layout on mobile") | page builder → column → General | the builder writes them per column; widths are set with `widthPct` |
| saved assets: section / element templates, universal sections and elements, a new global section, HighLevel's ready sections | page builder → Save Section / Save Element; Quick Add → Saved Assets | the drag is only in the builder, but the requests ran live by `raw_request`: `POST /funnels/builder/section-template/insert` and `/funnels/builder/element-template` store a part, `DELETE` on the same with its id takes it away, `POST /funnels/builder/global-sections/{funnelId} {version, sectionData}` shares a section in one funnel, `GET /funnels/builder/prebuilt-section` and `/{id}/template` read the ready ones. A part goes into a page with a save of the page. A section template is a copy: a later change reaches no page. 🔴 A universal element that is changed on one page changes on every page that holds it, without a save there (live 2026-12-28), so ask before you touch one |
| share a funnel (a link anyone can import) | Sites → Funnels → row ⋮ → Share | By `raw_request` (live 30 December 2026): `POST /funnels/builder/funnel-share-url` `{funnelId, shareWith: "ALL", companyId}`. 🔴 Everybody who has the link can copy the funnel, and below the $497 plan only the delete of the funnel ends it: ask first. The one copy that we made by a link came without steps. 🔴 merely OPENING the Share modal creates a link shared with ALL; narrowing it to the agency or removing it needs the $497 plan. Read one with `get_funnel view share` |
| clone a funnel into ANOTHER sub-account | Sites → Funnels → row ⋮ → Clone → pick locations | the same route as `clone-funnel`; cross-location delivery is not proven, so the tool clones into this location only |
| upload a custom font (.ttf .otf .woff .woff2, max 100 per sub-account) | page builder → Typography → a font picker → Upload Fonts → Manage Fonts | `upload_file_to_place`, `place: "page_font"` (a font of the brand kit is not in the list for pages); `fontRights: true` only when the user said that they may use the font on websites. Then `build_funnel_page` typography uses it by `{customFontId}` |
| list of events, details of an event, programme of an event on a page | page builder → Quick Add → Events | `build_funnel_page` takes the elements `events-list`, `event-details` and `event-schedule`. `extra.eventsListSelectedEvents.value.eventIds` chooses the events of a list; `extra.eventDetailsEventPreview.value.eventId` names the event of the other two. A visitor sees public events only |
| reset a funnel's stats | Funnel → Stats → Reset | irreversible; `DELETE /stats/?funnelId&locationId` applies asynchronously (the numbers read partial for ~30 s, then 0) and also clears that funnel's Sites Analytics numbers |
| visitor geo-location | nothing to set | a runtime lookup the builder uses to format prices: `GET /funnels/funnel/geo-location/` → the visitor's country |
| install a Template Library template (1,000+ funnels, websites, stores, webinars) | Sites → Funnels → New funnel → From templates → Continue → Choose | an install can bring side assets (forms, products) that the plugin does not track; `create_funnel` makes the blank document. By `raw_request` both ran live: `POST /templates/list` browses, `POST /templates/template/load` installs. 🔴 A list call with a `keyword` saves the user's recent searches |
| upload a funnel / website / store / webinar to the agency template library; template admin (own categories and types, what sub-accounts see, selling, sharing) | a row's ⋮ → Upload To … templates (agency admins only) | the $497 agency plan, and it publishes AGENCY-wide: every sub-account, clients included, sees the template |
| changing a webinar's schedule, recurrence or email notifications after it exists (create_funnel sets them at creation; `get_funnel view webinar` reads them, with the guests and workflow-recipe links) | Sites → Webinars → row ⋮ → Edit | rare, and the Edit webinar screen does it: `PATCH /funnels/funnel/webinar/{id}` with the whole `webinarProperties`; sessions read on `POST /funnels/funnel/webinar/sessions`. 🔴 A one-off (non-recurring) webinar stores its start with the SAVING BROWSER's UTC offset, not the webinar timezone — by raw call send `endDate` in UTC converted from `timezone`. Enabling a notification needs an email template first |
| Widget Marketplace widgets (third-party "All The Apps" elements) | page builder → Add Elements → Widget Marketplace | each widget is a third-party app that must be installed on the location first (its own OAuth grant; most are paid); installing apps is outside this plugin |
| store pickup locations, shipping and the store's saved-address sign-in (what the cart / checkout offer: "Ship / Pickup in store", "Log in to use your saved addresses") | Payments → Settings → Shipping & delivery → Pickup in store / Shipping / Shipping origin; the customer sign-in is the storefront's own | LOCATION-level store settings, not element props: the store-checkout element has no pickup or address keys. A pickup location (`/store/pickup-store`, POST; one own row proven) makes the public checkout show "Delivery: Ship / Pickup in store" with the location, cost, ready time and instructions; with none there is no Delivery section. The sign-in opens the customer portal in a new tab and sends an OTP email, so it was not exercised |
| a form or survey from a prebuilt THEME, or a new form made inside the page builder (Application / Contact / Donation / Order / Registration / Request / Subscribe) | page builder → Add Elements → Forms And Surveys → a category → a theme, or Create New Form / Survey | `/forms/clone-from-theme` (POST `{locationId, formId: <theme form>, name}`) clones a starter form and GHL appends `-prebuilt` to its name. It ran live by `raw_request`. For your own fields use `create_form`; then `build_funnel_page` with the `formId` |
| who else is editing a page (the builder's active-viewers strip) | page builder toolbar | presence lives in Firestore (`editor_active_viewers/<id>.active_users`, written by each open builder); there is no REST route and nothing for a tool to author |
| Ask AI feedback (thumbs up / down with an issue category) and the copilot's daily request limit | page builder → Ask AI → thumbs under a reply | feedback is `POST /funnel-ai-v2/copilot/feedback {traceId, locationId, type, score, sessionId, agentName, agentId, comment, userPrompt}` to GHL's AI team; the limit is per location per day and its size is not readable from a 200 (the response headers the page can read carry no rate-limit header) |

What the builder does that a 2xx will not tell you (all measured live):

- 🔴 **A composed page must stay saveable in the builder.** The builder recomputes every element's styles and fonts
  on each save and reads many values unguarded; one node missing one makes the WHOLE page unsaveable there
  ("Error while creating page!", nothing is sent) while the public page renders fine. `build_funnel_page` writes the
  builder's own defaults for the kinds that need them (order forms, nav menus, FAQ, image feature, blog, blog
  subscribe form, category navigation, the store kinds) and never writes a font prop as a list; proven by composing
  all 54 non-step-typed kinds and all five store pages and saving each in the builder. After a hand-made edit, open
  the page in the builder and save once: if it refuses, a node is malformed.

- 🔴 **An order form that renders is not an order form that submits.** Which inputs show comes from
  `extra.step1.value`; the public validator demands a phone unless `showPhone` is `false`, so an order form with
  an empty `step1` can never be completed (`build_funnel_page` writes the builder's defaults). The validator also
  refuses a phone that is not valid in the VISITOR'S country, a one-word full name, an empty mandatory company name
  and, with shipping on, an empty address field (a US address needs a state). The button turns active after about 9
  seconds, also when nothing is filled in. `?coupon_code=` only fills the field: the buyer must click Apply. The contact
  gets the country of the BUSINESS; `enableCountryPicker` is only the phone code.
  The submission carries a Cloudflare Turnstile token: from an automated browser the order `POST` answered `429` and a "Verify you are human" box appeared. Nothing was created. An embedded form's
  `POST /forms/submit` is gated the same way. A test order or form submission needs a person in a real browser.
- 🔴 **An embedded form, survey or calendar with no on-submit action looks broken to the visitor.**
  Submissions are stored, but nothing on the page changes, and people submit again. A form given only a
  `formId` is written with `extra.action: ""`. The builder's own value for a fresh embed is `"none"` ("Please
  select an action"). `build_funnel_page` flags both under `submitAction` in the preview and the result and
  leaves the action as written. Set `extra.action` to `go-to-next-funnel-step`, onto a step that confirms the
  submit and not one showing the same form (that also reads as a failed submit), or to `url` with
  `extra.visitWebsite` (a full `https://` address: `references/websites.md`).

- 🔴 **The builder's first save of an API-composed page adds an EMPTY popup**, and merely opening the
  General tab of a button whose action is empty rewrites it to `openPopup` pointing at that popup — a
  behaviour change nobody clicked (an empty popup never shows, so the button then does nothing). After a
  builder session, re-read the page and check every button's `extra.action`.
- 🔴 **The builder recompiles the whole section stylesheet on every save.** A composed `maxWidth` becomes
  the builder's `1170px` (or `100%` with `fullWidthRows`) the first time anyone saves the page there. Page CSS (op `page`) stays.
- 🔴 **The builder's Publish never calls `publish-version`.** It autosaves with `pageType:"live"` and
  then `PUT /funnels/lookup/multiple` (`publishStatus:"live"`). Every publish mints a NEW live version
  and demotes the previous one to draft. Restoring a version creates a new DRAFT; the public URL
  does not change until the next publish. `/preview/{pageId}` serves the draft,
  `/preview/{pageId}?version={id}` one exact version.
- 🔴 **Settings are a full write.** `edit_funnel` always sends the UI's whole body from a fresh read,
  so only the fields you name change. Changing `funnelPath` moves the funnel ROOT lookup row in place
  and the old path 404s.
- 🔴 **Custom headers and split routing apply to the EXACT-CASE path only.** A case-varied URL serves
  the same page without the headers (a CSP or X-Frame-Options can be bypassed that way) and skips the
  split test. Splitting is a 302 to the variation's own path.
- Cookie consent is FUNNEL-level (`POST /funnels/funnel/cookie-consent`), SEO title/description/author
  live on the page RECORD's `meta` (not the page data), schema markup is its own object
  (`/schema-markup/schemas/save`, `ownerType:"funnel_page"`).
- The domain's robots.txt / llms.txt save is a FULL `PUT /funnels/domain/{id}`, and the builder's own
  follow-up `POST /funnels/funnel/cache/clear` answers 422 (a GHL bug; the `invalidate-cache` after it
  works).

## The four that cannot be deferred

🔴 **Every declared property of an element must be PRESENT.** Empty is fine, missing is fatal — the
renderer reads `extra.<prop>.value` unguarded, so one absent prop 500s the whole page while autosave
returns 201. Three keys do the same: `col.extra.bgImage`, `general.general.fontsToLoad`,
`general.general.colors`.

🔴 **`builder/autosave` is a blind store.** An invented `meta` round-trips exactly like a real one.
A write-then-read proves persistence, never validity. `build_funnel_page` enforces what autosave
will not.

🔴 **There are TWO stylesheets and neither reaches both consumers.** The public renderer serves
`section.general.sectionStyles` (compiled CSS keyed by node id); the builder discards it and
recompiles from node `styles`/`wrapper`/`extra`/`customCss`. Write one and the page looks right in
the builder and naked in public, or the reverse.

🔴 **A new page is hidden.** `edit_funnel` hides a page that it makes (unless `leavePublic: true`), and `publish:true` does
not open it: it only sets the version. Nobody can open the page until `edit_funnel` op `publish-page`. `build_funnel_page` says "published" only when
the address is open; else `publicState`, first in its answer, names the call that opens it,
or the read to do when it is not known. A secret address is no protection: the source of one PREVIEW page listed the name, path and page id of the other steps (seen once, one funnel; a public address was not looked at).

🔴 **Publishing FREEZES the page.** The URL of an open page serves the newest `live` version if one exists,
and falls back to the newest draft if the page has never been published. So while no version is live,
every autosave appears publicly and publishing looks optional — and the first publish pins the page,
after which every later write is invisible in public with a 201 on each one. 🔴 A NEW page can pin itself
without a publish: measured 2026-09-29, a fresh step's second autosave turned its FIRST version live, and the
public page stayed on that first version through every later save. `build_funnel_page` reports the state on
every run; read `publishState` before believing any public fetch.

## Which reference for which job

Load only what the job needs.

| what you are doing | go to |
|---|---|
| "which element do I use for a testimonial / booking / pricing block?" | [`references/choose-an-element.md`](references/choose-an-element.md) |
| build a funnel or website end to end | [`references/recipes.md`](references/recipes.md) §1, 11, 2, 4, 7, 10 |
| the page 500s, renders blank, or an element is missing | [`references/authoring-and-design.md`](references/authoring-and-design.md) — the presence rule and the per-kind contract |
| the builder hangs on a spinner forever | `authoring-and-design.md` — `settings.settings.background`, `node.element`, `extra.icon` |
| make it look designed rather than generated | `authoring-and-design.md` Part 2 — the compiled stylesheet is the whole stylesheet |
| change the URL a page serves at, or attach a domain | `recipes.md` §10 (three calls) and §11 |
| a page 404s, or a step lost its route | [`references/websites.md`](references/websites.md) — routing, and what a domain attach silently renames |
| "Unable to find form", a dead calendar, a blank heading | **run `audit_site`** — then `websites.md` for the reference shapes |
| a page 404s on a path the step record says it owns | **run `audit_site`** — routing is materialised at attach time and never recomputed; the repair is a `PUT /funnels/lookup/{lookupId}`, which the finding names with the ids filled in |
| the builder shows my change and the public URL does not | the two rules above; read `publicState` and `publishState` |
| set up an A/B test | `websites.md` — it works, and it needs **six** things |
| websites, global sections, blogs, stores | [`references/websites.md`](references/websites.md) |
| every `build_funnel_page` key, op, animation, popup and font rule | [`references/build-funnel-page.md`](references/build-funnel-page.md) |
| every `edit_funnel` op with its arguments and traps | [`references/edit-funnel.md`](references/edit-funnel.md) |
| I need to know which READ verifies a WRITE | [`references/verify-reads.md`](references/verify-reads.md) |
| a page must look the same in the builder, the preview and the live site (after a style change, before handing it over) | [`references/render-check.md`](references/render-check.md) — the three-way render check at 1440 and 390 px, with `compare_page_renders` |

## Never report a page as shipped off a `201`

Name the URL you fetched and say which of draft/live you verified. **28 documented ways this surface
returns success and does nothing** — that is the house it lives in.

🔴 Measuring a public page measures **Cloudflare** unless you defeat it: `max-age=60` plus
`stale-while-revalidate=30`, and the query string is **not** in the cache key, so `?cb=` busts nothing
and request-side `no-cache` is ignored. After a path move or unpublish the exact path was measured
serving the old state for 90 s to ~3 min. Read `cf-cache-status` on every sample. Varying the path's
CASING gets a fresh key onto the same row — but it is **not the same request**: a case-varied path
skips split-test routing and custom security headers. Use it to read page CONTENT only; measure
routing and headers on the exact path, after the cache window.

## Brand kit: global colours, custom fonts, boards and voices

Global colours (Marketing → Brand Boards → Global settings → Custom colors; the tools' descriptions call them "Global colors") and custom fonts have internal tools. Writes
preview until `confirm:true` and read back after:

| Job | Tool |
|---|---|
| list global colours | `list_custom_colors` |
| add one | `create_custom_color` (key defaults to the snake-cased name) |
| edit one | `update_custom_color` (reports not-applied when the read-back differs) |
| delete one | `delete_custom_color` (needs `expectedName`; proves it gone) |
| import several | `import_custom_colors` (conflicts duplicate; new rows reported by id) |
| list custom fonts | `list_custom_fonts` |
| set a font's fallback | `set_custom_font_fallback` (no change sends nothing) |
| delete a font | `delete_custom_font` (`expectedName` is the server's label) |

Brand boards (design kits) and brand voices go through the **public** brand-boards actions on the
ghl MCP server (`brand-boards-v3__*`): list, get, create, update (colours, logos, typography styles,
renames and voice answers are body fields), set-default and delete. There is no clone action:
clone = get, then create from the copy. `list_brand_voices` / `create_brand_voice` remain for the
internal voice rail.

A font file of this computer: `upload_file_to_place` with `place: "brand_font"`. The fonts, variants and sizes of a board's
typography are body fields of the official update too (live, December 2026). **Only in the GHL UI:** a board out of a website
address, and its check for missing assets. HighLevel reads the site and pays with AI credits of the account.

**A brand voice written by HighLevel's AI** from a description, when nobody has the answers ready (`create_brand_voice` makes an empty one). It is a paid AI and the price is not known, so ask first.
`raw_request` with `host: "ai"`, `confirm: true`, `ownerUnknown: "checked"`: `POST /brand-boards/voices/` `{"name", "locationId", "isDefault": false, "type": "url", "description": "<what the business does, for whom, how it talks>"}`.
🔴 **The call stores the new voice in the account at once** (not as the default); the user can delete it. The app refuses a description under 50 words; ours had 62.
Ran live once, by a script and not by this plugin (30 November 2026, four seconds). Then `list_brand_voices` with the `id`: `answers` was filled with twelve texts, among them `toneOfVoice`, `targetAudience`, `brandPromise` and `customerPainPoints`. The list row alone does not show them.
Show them to the user: the AI wrote them from the description. **From a website:** the app sends the address as `url` in the same body; this is read in the code of the app and not tried.

<!-- rail-ledger:brand-kit -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | undecided | none | `raw_request:GET /brand-boards/{locationId}` | `brand-boards-v3__list-design-kits`, `brand-boards-v3__get-design-kit` |
| create | undecided | none | `raw_request:POST /brand-boards` | `brand-boards-v3__create-design-kit` |
| delete | undecided | none | `raw_request:DELETE /brand-boards/{locationId}/{brandBoardId}` | `brand-boards-v3__delete-design-kit` |

- **read:** ghl-funnels-pages routes brand boards; W9 phase 2 intends the public rail for the units with a public twin (X1 met by the existing sandbox token). The old brand-board commands are deprecated; the design-kit commands replace them (docs read 2026-12-22, not measured).
- **create:** ghl-funnels-pages routes brand boards; W9 phase 2 intends the public rail for the units with a public twin (X1 met by the existing sandbox token). The old brand-board commands are deprecated; the design-kit commands replace them (docs read 2026-12-22, not measured).
- **delete:** ghl-funnels-pages routes brand boards; W9 phase 2 intends the public rail for the units with a public twin (X1 met by the existing sandbox token). The old brand-board commands are deprecated; the design-kit commands replace them (docs read 2026-12-22, not measured).

Internal only: global custom colors (list, add, edit, delete, import from custom values); custom fonts (upload, fallback, delete); brand voice generate (paid AI); board import from a website URL.
Public only: nothing recorded.
<!-- /rail-ledger:brand-kit -->

## Blogs: sites, posts, categories and authors

A blog is a funnel of `type:"blog"`; `create_funnel` `kind:"blog"` makes the site (with its Blog
Home step) and reads it back. Everything else has its own tool:

| Job | Tool |
|---|---|
| list blog sites (with post metrics) | `list_blogs` |
| list one site's posts (every post, no filter) / read one, optionally with versions | `list_blog_posts` / `get_blog_post` |
| new post (always a DRAFT) / change its title, body (`rawHTML`) or slug | `create_blog_post` / `update_blog_post` |
| publish, schedule (`publishedAt`, in the future) or unpublish | `publish_blog_post` |
| copy a post / archive it / delete it (to the trash) | `duplicate_blog_post` / `archive_blog_post` / `delete_blog_post` |
| list categories or authors | `list_blog_taxonomy` |
| add or edit a category or author, incl. canonical link | `upsert_blog_taxonomy` |
| delete a category or author | `delete_blog_taxonomy` |

- 🔴 **`publish_blog_post` does not check workflows.** Publishing makes the post public, and any
  published workflow with a blog-post trigger on the sub-account can fire. Before publishing or
  scheduling, look for such a workflow, tell the operator what you found, and get their yes.
- **Archive is not delete, and not unpublish.** `archive_blog_post` sets the archived flag and keeps the
  post's status; use `publish_blog_post` `unpublish` if it must stop being published. An archived post can
  drop out of `list_blog_posts` (read it by id). When the operator wants to keep a post, archive it; never
  delete it.
- An edit sends the whole editor body, never a partial one: a partial PUT is refused with 422.
  `update_blog_post` builds it from the post it reads first.
- Categories and authors have no read-by-id route; the tools read back from the paged list.
- A post's SEO fields, custom code, cover image and alt text, and its category or author assignment are
  not offered by `update_blog_post`. Set them in the editor.

A file of posts (CSV) comes in with `import_csv`, `kind: "blog_posts"` and `blogId`: a look at the file first, then `confirm:true`. A row without a publish date and without a scheduled date becomes a draft; a row with one can be public at once. The posts are made one after the other, so read the list of the posts afterwards.

Writes on an existing post, category or author need its current title or name as `expectedName`. Every
write previews until `confirm:true` and reads back after.

**No tool of its own, but it ran live by `raw_request`** (each read back):
- a blog site is a funnel of the type `blog`: `POST /funnels/funnel/update-settings` for its title, description, tracking codes, favicon and privacy fonts (read the settings and send them whole; a part is refused); `POST /funnels/funnel/delete`, with `userId`, takes it away (delete its posts first)
- posts: `POST /blogs/posts/move {blogPostId: [id], blogId, locationId}`, `POST /blogs/posts/restore/blog-post?locationId= {postIds, blogId}` (back as a draft), `POST /blogs/posts/version-restore {postId, versionId, locationId}` (the words come back, the title stays)
- `description`, `imageAltText`, categories, author, tags and `canonicalLink` of a post: the official `blogs-v3__update-blog-post`. Own HTML or CSS stands in its text (`rawHTML`)
- comments: read, answer, approve and delete, and their settings (row "blog comments" above)
- feeds: `/blogs/site/rss` lists, makes, changes and deletes a feed; `POST /blogs/site/import-rss` begins an import from a feed that the open internet can read. It makes no post by itself: read the items that it found, then `PUT /blogs/site/create/import/{importId}` makes the posts

**Only in the GHL UI:** the domain and the sitemap of a blog (they need a connected domain), an import from a web address, migrating, previews, unarchiving a post, and a permanent delete (`delete_blog_post` is a soft delete).
The AI writer costs money: never without the operator's yes.
The AI writer by request: `raw_request`, host `ai`, a `POST` to `/blogs-backend/blog-ai/chat` with `{prompt, locationId, updateType: "global", existingContent, blogPostId}`; the text stands in `content_final.content`. 🔴 It gives the WHOLE post back, also for one small change, and it may change other sentences (seen live, December 2026): compare it with the old text before you store it. It saves nothing itself. A picture can go along: `images: [{image: <data URL>, type: "reference", description}]` with `analyzeReferenceImages: true`; an answer to a question stands in `chat_response.message`.

## Which rail, per job

`edit_redirects` calls the very paths the public redirect operations call; the list needs `limit` (at most 20) and `offset`.

<!-- rail-ledger:funnel-redirects -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | undecided | internal | `edit_redirects` | `funnels-v3__fetch-redirects-list`, `funnels__fetch-redirects-list` |
| create | undecided | internal | `edit_redirects` | `funnels-v3__create-redirect`, `funnels__create-redirect` |
| edit | undecided | internal | `edit_redirects` | `funnels-v3__update-redirect-by-id`, `funnels__update-redirect-by-id` |
| delete | undecided | internal | `edit_redirects` | `funnels-v3__delete-redirect-by-id`, `funnels__delete-redirect-by-id` |

- **read:** edit_redirects calls exactly the four public redirect paths, with the internal token.
- **create:** Same paths as public; the typed tool is internal.
- **edit:** Same paths as public; the typed tool is internal.
- **delete:** Same paths as public; the typed tool is internal.

Internal only: nothing recorded.
Public only: nothing recorded.
<!-- /rail-ledger:funnel-redirects -->

## Scope

**IN:** funnel / step / page creation, native-element authoring (all 68 of the builder's leaf kinds
compose from scratch; the 11 `store-pdp-v2-*` product-page blocks need a product-detail step and a `pdp` section), art direction, custom HTML, tracking code, page `meta`, public-path and domain routing,
calendar and product bindings, chat widget, split tests, publishing, site audit. Store pages need a
step of `type:"store"`; blog pages need a `blog-post` step in a `type:"blog"` funnel, which
`create_funnel` `kind:"blog"` makes (with a Blog Home step).

**OUT:** pipelines (public API — use the ghl MCP server), workflow wiring (use
`create-ghl-workflow`), form and calendar *authoring* (use `ghl-forms`; this skill only binds and
audits them).

**Never WRITE through an endpoint that is not in `recipes.md`** — every recipe exists because a
write here has a trap. Reads are different: `search_endpoints` indexes every `/funnels/*` route and
`describe_endpoint` hands you the call. A write you discover that way goes through
`ghl-reverse-engineering` and into `recipes.md` first, not straight at a client funnel.
