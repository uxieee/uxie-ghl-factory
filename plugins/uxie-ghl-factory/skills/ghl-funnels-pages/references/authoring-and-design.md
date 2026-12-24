# Authoring a page from native elements, and making it hold up

Two halves. The first gets a page to render at all; the second gets it to look like somebody
designed it. Both were established by executing calls against a live account and reading the effect
back — the traps here are all things that answered `2xx` and then failed.

---

# Part 1 — the synthesis contract

## The tree

```jsonc
pageData = {
  funnelId, locationId, pageId, id: pageId, stepId,
  sections: [ { id, pageId, funnelId, locationId, isGlobal: false,
                metaData: <the section node>,
                elements: [ <row>, <col>, <leaf>, … ],   // FLAT — every node in the section
                sequence: <n>,
                general: { colors: [], fontsForPreview: [], rootVars: {}, customFonts: [],
                           sectionStyles: "<the compiled CSS string>" } } ],
  settings: { settings: { typography: { fonts: { headlineFont, contentFont } } } },
  general:  { general: { colors: [...], fontsToLoad: [...], fontsToLoadForPreview: [...],
                         pageStyles: "", customFonts: [] } },
  pageStyles, popups: [], popupsList: [], fontsForPreview: [],
  trackingCode: { headerCode: "", footerCode: "" },
}
```

🔴 **`child[]` holds node IDs, never nested objects.** Nesting them saves with a `201` and takes the
builder down with `Cannot read properties of undefined (reading 'typography')`.

Every node:

```jsonc
{ id, type: "section"|"row"|"col"|"element", meta: "<kind>", tagName: "c-<kind>", title: meta,
  child: [], class: {borders, borderRadius, radiusEdge}, styles: {}, wrapper: {margins},
  extra: { visibility: {value:{hideDesktop,hideMobile}}, customClass: {value:[]}, … },
  customCss: [], tabletStyles: {}, tabletWrapper: {}, mobileStyles: {}, mobileWrapper: {},
  updated: true }
```

A section node additionally carries `_id` (= its own id), `child: [rowId]` and `isGlobal: false`.

🔴 **`extra.nodeId: "c<id>"` goes on `type: "element"` nodes and NOWHERE else.** It selects the CSS
selector the builder writes for the node (`.<parent> .<extra.nodeId>` when present, `.<parent>
.<id>` when absent), and only leaves wear `.c<id>` in the DOM. Give it to a section, row or column
and that node's background, padding and width are written against a class nothing has — the CANVAS
loses every container style while the public page stays correct, with no error anywhere. Counted on
a GHL-authored page: 0/6 sections, 0/19 rows, 0/39 cols carry it; all 79 leaves do.

## The presence rule

🔴 **Every `extra` property a kind declares must be PRESENT.** The public renderer reads
`extra.<prop>.value` unguarded, so one absent property **500s the whole page** — while `autosave`
returned `201`. Present-but-empty is fine.

The empty SHAPE is per kind and **the property name misleads**: `nav-menu`, `nav-menu-v2` and
`image` want ARRAY empties even for properties named `icon` and `imageProperties`. When a kind
fails, try the three shapes (`{value: ""}`, `{value: {}}`, `{value: []}`) before concluding
anything about the node.

## Everything `autosave` accepts and should not

`POST /funnels/builder/autosave/{pageId}` is a blind store. Each of these returned `201`:

| Sent | What actually happened |
|---|---|
| an invented `meta` (a kind that does not exist) | stored; the page 500s or renders nothing |
| a missing declared `extra` property | stored; the public page 500s |
| `action: "goToNextStep"` on a button | stored; the CTA is inert. The enum is below |
| `productType: "ONE_TIME"` on a product | 422 — the enum is DIGITAL / PHYSICAL / SERVICE |
| a `child[]` of objects | stored; the builder crashes |

**A round trip through `autosave` proves persistence and nothing else.** Verify by fetching the
page a visitor would get and asserting your own copy is in the HTML.

## The action enum (`STYLE_PROPS_VALUE`)

```
go-to-next-funnel-step · go-to-funnel-step · step-path · url · download-file · openPopup · show-hide-element
hide-element · show-element · scroll-to-element · sell-product · add-to-cart · buy-now · click-to-call · click-to-sms · click-to-mail · none
go-to-product-collection · go-to-cac · logout            (+ go-to-membership, offered on buttons only)
```

Anything else stores and does nothing. Current public button code reads `extra.buttonAction` first, then `extra.action`. Older pages can still hold `hide-element` or `show-element`; those clicks still hide or show the named elements. An image's click action is NOT `extra.action`: image and image-feature keep it
in `extra.imageActions` (none, openPopup, url, download-file, show-hide-element, hide-element, show-element, scroll-to-element, go-to-funnel-step,
go-to-next-funnel-step, click-to-call, click-to-sms, click-to-mail), svg in `svgImageActions` (none, openPopup, url,
download-file) — and the public renderer reads `imageActions` for all three.

## Three keys whose absence 500s the page

- `col.extra.bgImage` — an **object**, not a URL:
  `{mediaType:"image", url:"", opacity:"1", options:"bgCover", svgCode:"", videoUrl:"", videoThumbnail:"", videoLoop:true}`.
  A row does **not** need it.
- `general.general.fontsToLoad`
- `general.general.colors` — may be `[]`, but must exist.

## Coverage

The page builder has 72 element kinds (68 leaves), and the tool's catalogue holds all 72: **every leaf kind builds from
scratch**. The 11 product-page blocks (`store-pdp-v2-*`) need the store's product-detail step and a `pdp` section
(references/build-funnel-page.md). Five of the six that used to fail were never shape problems — they needed the right
**step type**, found by installing GHL's own store and blog templates and reading the real nodes.

| Kind | Needs | Status |
|---|---|---|
| `store-cart` / `store-checkout` / `store-thank-you` | a step of `type: "store"` | ✅ build and render |
| `store-pdp-v2-*` (11 product-page blocks) | a step keyed `store-product-detail` / `store-custom-product-detail` + a section with `pdp` | ✅ build, render with the product's data, survive a builder save; unstyled until that save (bl-298) |
| `instagram-feed` | a connected Instagram account to show posts | ✅ builds; renders nothing without an account |
| `photo-video-gallery` | a real `galleryLayout.value.layout` string (`"grid"`) | ✅ builds on an ordinary page |
| `blog-content` | a `blog-post` step of a `type: "blog"` funnel | ✅ builds (verify in the BUILDER) |
| `social-share-blog` | `socialShareStyle` sent RAW, not `{value:…}` | ✅ |

🔴 **Not every `extra` prop is `{value: …}`-wrapped.** `socialShareStyle`, `blog_style` and
`blogPinedPostStyle` are RAW objects. Wrapping `socialShareStyle` 500s the public page with
`reading 'bgColor'` and looks fine in the builder — `auditPageData` now catches it.

🔴 **`tag` equals the tagName for the store and blog kinds** (`"c-store-cart"`, `"c-blog-content"`),
not the empty string every other leaf carries. A leaf built with `tag: ''` does not render.

🔴 **`customText` is a large REQUIRED object** on the three store kinds — every label the renderer
prints, read unguarded, exactly like `two-setp-order`'s `step1`/`step2`.

**Containers.** `create-step` accepts `type: "store"`. A blog is a FUNNEL with `type: "blog"` and
`blog-home` / `blog-post` steps — but `funnel/create` ignores `type: "blog"` and `create-step` 404s
on `type: "blog-post"`, so a blog container can only be obtained by installing a `blogs` template
(`POST /templates/template/load`).

🔴 **A `blog-post` page 404s on `/preview/{pageId}` — including GHL's own.** It only resolves at a
real post URL. Verify blog kinds in the builder; the control that proves the 404 is the route and
not your node is an untouched template blog-post page, which 404s identically.

**Getting a real example of any kind:** `POST /templates/list` (a **POST**, and it answers a BARE
ARRAY, not `{templates}`) then `POST /templates/template/load` installs it synchronously. `product`
spans the whole Sites surface — `funnels`, `websites`, `stores`, `blogs`, `forms`, `surveys`,
`webinars`, `quizzes`. This is how you replace guessing with reading.

## Bindings

- **Calendar** — `extra.calendarId` is `{value: "<calendarId>", text: "<label>", isTeamSelected: false}`.
- **Order form** — kind `two-setp-order` (the platform's spelling), tagName `c-order`. It 500s
  without `step1` and `step2`; those objects carry the form's own labels and checkout config and
  the renderer reads them unguarded. `saleAction: "step-path"` + `stepPath: "<stepId>"` sends the
  buyer onward.
- **Product** — binds to the **STEP**: `PUT /funnels/funnel/step/{funnelId}`. The funnel read nests
  under `data.steps`.

---

# Part 2 — art direction

**Native first.** Art direction is for a brief that asks for a look no native control gives. Start with the
native kinds and their own settings. Each rule below is a way to write CSS, so run any sheet through
`cssRuleProblems` (core/css-rules.mjs) and fix each row it returns before the write. Gaps with no native
control (countdown tile surface and unit labels, popup geometry) need the user's yes first.

`section.general.sectionStyles` is injected as a `<style>` block keyed by node id. It is not a set
of styling hooks; it is the section's entire stylesheet. Variable fonts, blend modes, CSS grid,
keyframes, pseudo-element ornament and scroll-driven animation all work.

🔴 **THREE styling channels, and no single one reaches both consumers:**

| Channel | Builder canvas | Public page |
|---|---|---|
| node `styles` / `wrapper` | ✅ | ✅ |
| `section.general.sectionStyles` | ❌ | ✅ |
| node `customCss` — `[{selector, styles}]` | ✅ | ❌ |

`styles` only expresses plain per-node properties, so every device below — pseudo-element ornament,
blend modes, rotation, keyframes, grid overrides — has to be written **twice**: into `sectionStyles`
for the visitor and into `customCss` for whoever edits the page. Write it once and one of the two
audiences sees a different page. `customCss` compiles as
`.<parentClassName> .<element.id> <selector> { … }`; `selector: ''` targets the node itself,
`'::before'` its pseudo-element, `'> .inner'` its inner wrapper (the builder emits it under several
ancestor scopes, so `content` can repeat in the canvas).

## Fonts

| Path | Emits | Use for |
|---|---|---|
| `general.general.fontsToLoad: ["Fraunces", …]` | one legacy `fonts.googleapis.com/css?family=…` link per name | families the builder UI should also offer |
| an `@import url(…)` as the **first** thing in `pageStyles` | that stylesheet, in its own `<style>` | axis-precise requests (`opsz`, `wght` ranges, `SOFT`, `WONK`) the legacy loader cannot express |

The `@import` survives verbatim, so variable-font axes work
(`font-variation-settings:'SOFT' 24,'WONK' 1,'opsz' 144`).

## A section background image is not the section's background

Setting `section.extra.bgImage` renders an absolutely positioned **first child**:

```html
<div class="bg bgCover bg-<sectionId> none"
     style="position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none"></div>
```

with three media-query rules emitted for it at one class of specificity, pointing at the image CDN
(`f_webp/q_80`, `r_768|r_900|r_1200`) — the storage URL you supplied is rewritten and served as
responsive webp for free.

So a `background-image` or gradient on the **section** is invisible underneath it. `.inner` is the
second child and its descendants are positioned, so **pseudo-elements on `.bg-<sectionId>` paint
under the copy** — that is where a treatment goes.

## Duotone: `background-blend-mode`, never `filter` + `mix-blend-mode`

```css
/* ✗ every layer computes exactly as written, and it renders flat grey */
.bg-SID          { filter: grayscale(1) contrast(1.2) }
.bg-SID::before  { background:#1b3d2d; mix-blend-mode:multiply }
```

The pseudo-elements are descendants, so **the parent's `filter` desaturates them too, once they
composite** — the filter meant to prepare the image for tinting erases the tint. Nothing in the
computed styles says why.

```css
/* ✓ */
.bg-SID{
  background-color:#173a29 !important;   /* outranks GHL's `background` shorthand, per property */
  background-blend-mode:luminosity;      /* image luminosity + colour = a real duotone          */
  background-size:cover !important; background-position:center !important;
  filter:contrast(1.12) brightness(.86) saturate(.82);
}
.bg-SID::after{ content:''; position:absolute; inset:0; background:#e8c489; mix-blend-mode:screen; opacity:.13 }
```

## Rows are flex — make them grid

The builder's model is a flex row of percentage-width columns, which is why synthesised pages come
out evenly divided and generic.

```css
#<rowId> > .inner{ display:grid; grid-template-columns:1.6fr .82fr; gap:76px; align-items:end }
@media screen and (max-width:900px){ #<rowId> > .inner{ grid-template-columns:1fr } }
```

Give every column `min-width:0` — grid children default to `min-width:auto`, so one long word can
widen a track past the viewport.

## Columns carry `noBorder`, and its rule is `!important`

```css
.hl_page-preview--content .<colId>{ border-top:1px solid rgba(18,16,14,.34) !important }
```

Without it the stylesheet shows `border-width:1px 0 0` and the computed value is `0px none`. Read
the *computed* value, not the rule you wrote.

## The bound widgets render INLINE — re-skin them

Neither the calendar nor the two-step order form is an iframe, so the compiled stylesheet reaches
them. Left alone they ship GHL's own chrome (a hard blue accent, square inputs, a different
typeface) and the page reads as a third-party embed dropped into someone else's design.

The calendar publishes its accent as **CSS custom properties** on `.hl-app`:

```css
.hl-app{ --appointment_widgets-primary-color:#155eef; --appointment_widgets-light-primary-color:#155eef12;
         --primary-700:#155eef; --primary-700-light:rgba(21,94,239,.1) }
```

Re-declaring those four rebrands arrows, day cells, slot buttons, dots, focus rings and hovers at
once — including states that only exist after interaction, which chasing selectors misses.

Class hooks, captured live:

| Widget | Hooks |
|---|---|
| calendar | `.appointment_widgets--revamp--inner`, `.widgets--service-name`, `.label-select-date`, `.vdpCell.selectable/.selected .vdpCellContent`, `.widgets-time-slot .btn`, `.arrowNext` / `.arrowPrevious`, `.multiselect__tags` |
| two-step order | `.container-order-form-two-step`, `.form-heading(.active)`, `.form-sub-heading`, `.divider-form`, `.caret-up`, `.form-input`, `.address-title`, `.shipping-bar`, `.form-btn` + `.main-text`, `.order-form-footer` |

The order form's **disabled** submit is a flat `#808080` with its own rule — style
`.form-btn[disabled]` explicitly or it fights any palette.

## Page-wide ornament and motion

`.hl_page-preview--content::after` with `position:fixed; pointer-events:none` is a free full-page
overlay — a paper grain from an `feTurbulence` data-URI at `opacity:.055; mix-blend-mode:multiply`
costs no request.

Keyframes in `pageStyles` run normally. Stagger a hero with `animation-delay`, then upgrade the
rest to scroll-driven with no JavaScript:

```css
@supports (animation-timeline: view()){
  .hl_page-preview--content #<id>{ animation-timeline:view(); animation-range:entry 0% cover 26%; animation-delay:0ms }
}
@media (prefers-reduced-motion:reduce){ .hl_page-preview--content *{ animation:none !important } }
```

## A trap in your own generator

Interpolating a comma-separated selector list prefixes only the FIRST member and suffixes only the
LAST:

```js
// ✗  `${P} ${list} em`  where list = '.X h1,.X h2,…,.X.text-output'
//    → '.hl_page-preview--content .X h1, .X h2, …, .X.text-output em'
//    → `.X h1` silently inherits the `em` rule (italic, accent colour) and the `b` rule
```

Compose each selector per part. This one presents exactly like a font-loading failure.

## The builder half of the contract

Everything above is what the PUBLIC renderer needs. The builder needs three more things, and when
they are missing the page is perfect in public and the editor hangs on a spinner forever — the
worst version of this surface's favourite failure, because the customer never sees it and the
person who has to edit the page cannot get past it.

| Key | Where | Without it |
|---|---|---|
| `settings.settings.background` | page | `bgStyle()` does `const {bgImage} = builderStore.backgroundSettings` unguarded → `Cannot destructure property 'bgImage' of 'e1'`, spinner forever |
| `node.element` | every node | the builder reads a nested canonical copy of the node; the outer object is the API layer's wrapper. Section adds `_id`, col adds `noOfColumns`, a leaf adds `customCss` and `tag` |
| `extra.icon` = `{name, unicode, fontFamily}` | text kinds | a media-shaped empty (which any `/icon/` name heuristic will produce) prints a literal **"undefined"** before every heading and paragraph |

```jsonc
"settings": { "settings": {
  "background": { "bgImage": { "value": { "url": "", "options": "bgCover" } },
                  "backgroundColor": { "value": "<page ground>" } },
  "offsetColor": [...], "percentWidth": [...], "progressBarSize": [...],
  "typography": { ... } } }
```

`buildPageData()` and `builderSettings()` in the plugin's engine carry all three, and
`auditPageData()` reports a missing `settings.settings.background`.

🔴 **Verification is not done until the page has been opened in the BUILDER as well as fetched from
its public URL.** The differential that finds a defect like this in one pass: open a GHL-authored
page in the same session as a control — if the control opens and yours does not, it is your data —
then `GET /funnels/builder/page/data` on both and diff the key sets per node type.

## A page has TWO stylesheets — decide which one you are designing in

The public renderer serves `section.general.sectionStyles` **verbatim**. The builder **throws it
away on every load and recomputes it from the nodes**:

```
getSectionGeneralAttributes → getSectionStyles([metaData, ...elements])
  → computePageElementsStyles({ parentClassName: "hl_page-preview--content" })
```

So the rule is:

> **Anything the builder cannot recompute from the nodes exists on the public page only.**

The recompute reads `styles`, `wrapper`, `extra` and `customCss` — nothing else. A declaration
written by hand into the stylesheet string but not expressible on the node renders live and is
invisible in the canvas. Found this way: `text-transform`, `text-decoration`, `display`, and every
container style on a node that wrongly carried `extra.nodeId`.

Two ways to author, and they are a real choice:

| | Put the art direction in | Canvas | Cost |
|---|---|---|---|
| **Expressive** | `sectionStyles` — pseudo-elements, blend modes, grid, keyframes | does not match | the owner edits a page that looks nothing like the one shipped |
| **Parity** | node `styles`/`wrapper`/`extra` + real element nodes | matches | no pseudo-elements, no blend modes, no grid overrides; numerals become text nodes and rules become `divider` nodes |

Parity is the right default for a page someone else will maintain. Reach for the expressive build
only when the design genuinely needs a channel the nodes do not have, and say so.

`object-fit` is the case with no node path at all — `customStyleMapper`'s IMAGE branch forwards only
width, height, radius, border and shadow to the `<img>`. **Dual-emit** it: `customCss` for the
builder's recompute, the stylesheet string for the public page.

Check it rather than trusting it: for each node, every declaration in its served rule must be backed
by that node's `styles` or `customCss`, and no section, row or column may carry `extra.nodeId`.
`sniffs/funnel-synth-2026-09-09/parity-check.mjs` is that assertion against a live page.

### The one exception: the calendar is an IFRAME in the canvas

The bound booking widget renders **inline** on the public page (so `.hl-app` is in the page's own DOM
and the accent custom properties brand it) and as a **cross-origin iframe** in the builder — a
document request to `https://apisystem.tech/widget/booking/<calendarId>?id=<nodeId>`. No stylesheet
crosses that boundary, so the canvas keeps GHL's default blue whatever channel or specificity is
used. Verified 2026-09-10: the served rule computes to the brand colour publicly, the identical rule
via `customCss` does nothing in the canvas, and raising specificity changes neither.

The **two-step order form is inline in both** (its only iframes are Stripe's own card fields), so it
skins normally through `customCss`. Calendar accent is the single known parity exception on this
surface — record it, do not chase it.

## Design defaults worth keeping

- Commit to a dominant ground with **one** sharp accent; evenly distributed palettes read as
  unfinished.
- Hairlines and flat grounds beat drop shadows for anything editorial; shadows belong on the one
  element you want to lift (usually the CTA).
- Set display type large and tight (`line-height` under 1.0, negative tracking) and let the body
  copy be the only thing at a comfortable measure.
- Give sections asymmetric grids and stagger repeated columns; three equal cards in a row is the
  single strongest "generated page" tell.
- Treat photography — duotone, grain, a consistent crop — so stock stops reading as stock. Look at
  the images before choosing them; picking URLs blind lands placeholders. A new picture goes into the media library with the
  official command `medias-v3__upload-media-content` (`hosted: true` and `fileUrl`); no tool of this server uploads one.
- Verify at 1360px **and** 414px, and read the computed styles rather than trusting the rules you
  emitted.

## Measured CSS and builder rules an agent must act on (w7-10)

The ones that change what you write:

- **Mobile gutters:** GHL's `@media (max-width: 767px)` rule gives `.c-row` 10 px side padding, which beats a plain override. Use
  `.c-section .c-row.c-wrapper { padding-left: 0 !important; padding-right: 0 !important }` (bl-518).
- **Countdown hides:** a page rule that sets `display` on a countdown element beats its inline `display: none`. Hide with
  `[style*="display: none"] { display: none !important }` (bl-500). Test expiry with a fake clock, not by waiting (bl-531).
- **Countdown labels:** under 24 hours the countdown has three tiles, not four. Label from the back (`nth-last-child`), not the front (bl-564).
- **Custom class shape:** `customClass` is stored as `{value: […]}`. A plain list or names in one text are put into that form (bl-561).
- **New nodes:** a node that `append-section` or insert creates renders unstyled until a builder save (bl-521).
- **Form CSS:** the typed `update_form_data` cannot write `fieldCSS`; a raw whole-document POST of the form is needed (bl-558).
- **Canvas is not the public page:** the builder canvas differs (flex rows, container sizing, text-editor stripping, `vw` units, row
  margins). Prove a rule on both, and on the public page, before you rely on it (bl-546 to bl-557).
- **Cookie consent** does not gate HighLevel's own tracking, only third-party tags (bl-767, served-is-not-matched section 4).
