---
name: ghl-forms
description: "Create, edit or embed a GoHighLevel form, survey or quiz: add a question, find its public URL or the field tags a workflow needs, or why an edit lost fields or a survey is not listed."
---

# Forms, surveys and quizzes

**The form stands on a website outside HighLevel** (Wix, WordPress, own code)? It can stay there: `ghl-orientation` → `references/being-found-and-extras.md`, "A website that is not in HighLevel". This page is for forms that are made in HighLevel, also when they are embedded somewhere else.

The builders under **Sites → Forms / Surveys**. Corpus: `knowledge/corpus/forms/`, mapped and
live-proven 2026-09-06 across 133 saved probes.

**Three products, two collections.** Forms and quizzes share `/forms/*` and differ only by
`productType`; surveys have their own `/surveys/*` collection but call the **forms** routes for
delete, duplicate, share, folders and move-to-folder — and the survey list app ALSO calls the survey spellings of
duplicate, share, delete, folders and move-to-folder directly (mined 2026-09-08 and again 2026-09-29; see the forms
corpus page on surveys and quizzes). Both families exist; neither is run by a typed tool. **A survey is never on the forms list**
(`list_forms`): read `/surveys/` before you say that it does not exist.

**A `form_submission` workflow that filters on or uses an answer needs the form's real field tags.** Read them with `get_form`;
do not guess them from the labels.

**Five typed tools cover the rail** — `list_forms`, `get_form`, `create_form`,
`update_form_data`, `list_form_submissions` — all live-fired on the sandbox 2026-09-07, thirteen
assertions including the one that matters: a `formAction`-only edit left `fields` and `style`
intact. Prefer them over `raw_request`, which carries none of the four traps below.

## The four traps, and why the tools exist

**1. The save MERGES at `formData.form`: a key you omit is kept, not deleted.** Measured 2026-09-08 (corpus `forms/40-rules/validators-and-quirks.md`, proven-live): a save that sent `formData.form = {fields}` alone kept `formAction`, `style`, `formSchedule`, `emailNotificationsConfig`, `autoResponderConfig`, `opportunitySettings` and `contactAssociationSettings`, read back on a separate request. To CLEAR a key, send it explicitly empty; leaving it out does not remove it. There is no patch — `PUT` and `PATCH` both 404. A raw `raw_request` that sends only the key you changed does not delete the rest of the form. `update_form_data` reads the current document, merges, writes the whole thing back, and its
preview lists the keys it is preserving so you can see what a raw write would have destroyed.

**2. A save issued too soon after a create returns 404.** `POST /forms/{id}` sent immediately after
the `POST /forms/` that made it answers `404 Form does not exist or is deleted` — seven times out
of seven. The identical body succeeds once the id is a few seconds old. A human in the builder
never hits it because a human is slower than the replica. `create_form` runs the save as a polled
retry rather than a bare call.

**3. Reads lag writes by seconds.** A `GET` right after a save returns the PREVIOUS document, and a
`GET` on a just-duplicated id answers `400 "Form does not exist"`. Both are current about four
seconds later. **A read-back is not proof until it shows the value you just sent** — the tools poll
until the tags match rather than reading once and declaring success.

**4. Two keys are renamed on write.** `formAction.redirect_url` → `redirectUrl` and
`style.ac_branding` → `acBranding`. Send either spelling; compare read-backs on the camelCase one.
A verifier that compares on what it sent reports a mismatch on a perfectly good save.

## Things that will catch you out

| | |
|---|---|
| **There is no draft state** | A form is live at its public widget URL the moment it is created. Nothing is staged, nothing is published. |
| **`formData` is world-readable** | `GET /forms/data/{id}` answers with **no credentials at all** — it is what the widget renders from. Every `versionHistory[].formDataDownloadUrl` is public too. Never put anything private in a form document. |
| **Unknown id → 400, not 404** | `{"message": "Form does not exist"}`. On the save path the same cause answers 404 with different wording — two validators, one cause. |
| **`type=form` is the row-kind switch** | Any other value, including omitting it, returns forms **and folders** in one array. `type` selects the row kind, not the `productType` — and the UI never sends one without the other: forms go as `type:"form"` + `productType:"form"`, quizzes as `type:"quiz"` + `productType:"quiz"`. `list_forms` sends them the same way: `productType: "quiz"` lists quizzes (includeFolders leaves `type` out). |
| **`count` counts folders too** | Three forms plus one folder answers 4. It will not agree with the number of rows you listed. |
| **Nothing inside `formData` is validated on save** | An invented key is stored and read back, and the builder's 2026-10 error detection (≈14 blocking rules) runs only in the browser, so an API save skips all of it. **The submit does validate**: an opportunity field left empty answers 400 `Opportunity Name is required but no value provided`. What the widget cannot render, it ignores. Validate on your side. |
| **CRM object fields (2026-10)** | The builder's Add Object Fields tab puts Opportunity / Company / custom-object fields on a form. An opportunity field is `type: "standard_field"` with `model: "opportunity"` and `fieldKey: "opportunity.name"` (tag = the field id); a company field is a plain `text` element with `model: "business"`. `update_form_data` passes these through unchanged. The pipeline, stage and value live in `form.opportunitySettings` (its `payload` holds the ids — and is **public** on the form-data read). The "no contact needed" behaviour is a server allow-list beta (`featureFlags.location.opportunities.decoupling`, no Labs card); off it, the widget renders **no input** for `standard_field` and the form cannot be submitted. A form mixes contact fields with ONE other object only. |
| **A field with no `type` is saved and never shown** | The widget renders each element by `type`. `{tag, label}` reads back fine and renders no label and no input; a form left with only its typed button shows the button alone. `create_form` and `update_form_data` complete a built-in tag sent without `type` the builder's way (listed under `completed`) and refuse any other untyped or unknown-type field by name. |
| **The builder's types, not the obvious ones** | An image is `type:"img"` with a `url` (`"image"` is never rendered). Country is a `select` dropdown. The address group is `{tag:"group_address", type:"group"}` plus `form.address` settings, with the street/city/state/country/postal-code elements saved right after it — the tools build all of that from a bare `{tag:"group_address"}` (your own copy of a child wins). A custom-field question takes its field's renderer (`large_text`, `phone`, `number`, …); `score` renders only with `dataType:"SCORE"`. Rendered live 2026-09-29: the old `image`/`group_address` types dropped the image and the whole address group. |
| **The form BUILDER reads more than the widget** | The public widget renders from `type` alone, but the builder's canvas needs every key it writes when a tile is dropped: a Submit element with only `type/tag/label` makes the builder open the form EMPTY ("Drag and drop components"), and its next Save writes that empty canvas over your fields. `create_form` and `update_form_data` now give every built-in element the builder's keys (`typeLabel`, `active`, `fieldWidthPercentage`, `placeholder`, the button's whole styling, …) — reported as `builderShape` — and leave what you sent alone. **A form an earlier `create_form` (before 1.36.0) made opens EMPTY in the builder; `update_form_data` repairs it when you pass its `fields` back** (live: 5/6/6/5 keys → 9/10/10/23, the builder then shows all four fields and the button); an update that names no `fields` does not touch them. A question on a custom field (tag = the field id) is not completed: name every key you want. The first builder Save re-themes the Submit (Inter, 8px radius) and adds the form-level theme keys, so the public look changes once at that Save. |
| **Edits are verified by value** | `update_form_data` (and `create_form`) re-read until every value sent is stored under GHL's names — a label-only edit keeps the same tags, so a presence check passes on the PREVIOUS document. |
| **Side-effect writes in the builder (2026-10)** | Opening **Integrate → Share** creates a published **QR** code and a **wallet pass** for the form. Saving with **Billing Address** on fires a location-level `billing-address` call ("Enabling billing address field"; on a fresh location it presumably creates the billing-address contact fields — not observed). **Create New Quiz** in the funnel page builder creates a quiz at once, even if no element is placed. None of these is undone by closing the screen. |
| **A blank submit is accepted** | With no required input, pressing submit stores an empty submission and creates a contact with no name, email or phone, and form-submission workflows fire on it. The tools warn under `blankSubmit`; make `email` required. |
| **Query shapes are strict** | `forms-list` wants `formIds=a,b,c` as one comma-joined string (repeated params 422). `submissions` pages with `page`, not `skip`. `submissions-count` takes a date range and refuses `formId`. |
| **`list_form_submissions` date window (`startAt`, `endAt`) narrows the rows** | Pass both as ISO timestamps. A window that covers the form's submission dates returns rows; a window before them (January 2026, against a form whose submissions are in November 2026) returns none. So an empty result can mean the window missed, not that the form has no submissions. Widen the window before you report "no submissions". |
| **Analytics tab numbers (`get_form_analytics`)** | Reads a form's event count and per-day graph. Pass `fromDate` and `toDate` as YYYY-MM-DD and `eventType` `page_view` or `view` (the tab's two series). The API refuses `formId`, `type` and `unique` with a 422; the tool never sends them. Both routes are on the services host. |
| **A quiz outcome by score is a `conditionalLogic` rule (stored, proven 2026-11-27)** | Write it with `update_form_data` (the `conditionalLogic` key) or `raw_request POST /forms/{id}`: a condition `{selectedField: "overAllScore", scoreFormat: "percentage", selectedOperation: "greaterThan", inputValue: "50"}` with an outcome such as `displayCustomMessage`. It was stored and read back exactly on a separate GET. It is not `formData.logic`, which holds answer-based rules. The list is replaced whole, so send every rule you keep. Whether the outcome fires after a scored submit is not proven. `list_forms` returns quizzes only with `productType: "quiz"`. |
| **An unknown `productType` becomes `form`** | `"banana"` is accepted and stored as `form`. Only `form` and `quiz` live on this collection. |
| **Both hosts serve it** | `services` and `backend` answer every path, with `token-id` alone, Bearer alone, or both. The builder sends services; the typed tools use the backend Bearer rail. Recorded in the host-parity ledger, not a contradiction. |

## Building a form

1. **Folder first, if you want one** — `POST /forms/folder/` `{locationId, name, productType}`.
2. **Custom-field questions need the field to exist already.** Get its `fieldKey`, `dataType` and
   `picklistOptions` from the location's custom fields; the element's `tag` is the custom field id.
   The create endpoint **prefixes `contact.` itself** — send the key bare or you get
   `contact.contactmy_key`, and the key is immutable afterwards.
3. **`create_form`** with the elements, `formAction` and `style`. Every element needs a `tag`: it is
   what the widget renders and what the read-back compares on. Standard fields use their name
   (`first_name`, `email`, `phone`), and a submit button is `{tag: "button", type: "submit"}`.
4. **`formAction.actionType: "2"`** with an empty `redirect_url` shows `thankyouText`; put a URL in
   `redirect_url` to redirect instead. **A form needs a `formAction`.** Without one, a form embedded in another
   page breaks before it asks that page for its address and its cookie answer. Seen live on 1 January 2027: without it the
   form heard nothing about the cookies, and with it the answer of the visitor arrived. Prefill from the page's address
   goes the same way (read in the code of the public page). `create_form` always writes one,
   and `update_form_data` keeps yours, or adds the default thank-you message where a form has none; both say `formActionAdded`.
5. **Verify by rendering**, not only by reading: `GET https://api.leadconnectorhq.com/widget/form/{id}`
   with no auth returns the rendered form; look for `<input name="<tag>">` per field. The label text alone
   is not proof: the page's data payload carries every stored field, rendered or not. The Integrate tab's
   embed code uses the agency's white-label domain (`https://<domain>/widget/form/{id}`); both hosts render.

## Editing one

Always `update_form_data`. Pass only the top-level keys of `formData.form` you are changing —
`fields`, `formAction`, `style` — and read the preview's `preservedKeys` before confirming. A form last
saved by the builder carries 2026-10 keys you did not write (`showRecommendationsBeforeSaving`,
`opportunitySettings.payload`, `billingAddressEnabled` on the payment element, the integration keys as
`null`); the merge keeps them. `showRecommendationsBeforeSaving` is the per-form Settings switch "Show
form recommendations" — safe to write. If you
must go through `raw_request`, send only the keys you change under `formData.form`: the save merges,
so an omitted key is kept. A key you DO send overwrites its old value, so sending `fields` replaces the
whole field list; `GET` the document first and send the complete `fields` array.

**After a template install or snapshot that brought forms:** run `audit_site` on the funnels that embed them. A `formId` that the account does not hold is a HIGH dangling reference, and it displays the correct form name beside the wrong id.

## Which rail, per job

Both rails list the same forms; the internal list carries the whole form, the public one its id and name.

<!-- rail-ledger:forms -->
_generated from the rail ledger (mcp-internal/catalog/rail-ledger.json) — do not edit; the whole ledger is `ghl-orientation/references/rail-ledger.md`._

| Job | Decision | Routed today | Internal | Public |
|---|---|---|---|---|
| read | pool-internal | internal | `list_forms`, `list_form_submissions` | `forms-v3__get-forms`, `forms__get-forms`, `forms-v3__get-forms-submissions`, `forms__get-forms-submissions`, `surveys-v3__get-surveys`, `surveys__get-surveys` |

- **read:** The forms skill reads on the internal rail beside its writes; these list paths are shared.

Internal only: create; formData write (merges at formData.form; an omitted key is kept); folders; versions.
Public only: upload to a submission.
<!-- /rail-ledger:forms -->

## Conditional logic, the merge caveat, and what `update_form_data` does not write

**Conditional logic is writable through `update_form_data`** (the `conditionalLogic` key). A rule is a list of conditions, each with a field, an operation, a value and an outcome. Live-proven on a TEST-CONF form: each one was stored and read back on a separate GET.
- **Operators (15):** is equal to, is not equal to, contains, does not contain, starts with, ends with, is empty, is filled, before, after, greater than, less than, between, is checked, is not checked.
- **Three rules that surprise (seen on the public page):** `is checked` and `is not checked` belong to the consent box; on a contact field with several ticks the page always says "checked". An empty field does not count for `does not contain`; it does count for `is not equal to` and `is empty`.
- **Outcomes (6):** redirect to a URL, show or hide fields, display a message, disqualify, jump to a step, free roam.
- **The between operator reads its value as JSON (from the widget source, not run live).** The public widget parses `inputValue` as an object with `start`, `end`, `includeStart` and `includeEnd` (a plain `"a,b"` string never matches). `includeStart` and `includeEnd` default to true unless set to false. Source: the widget excerpt sniff `w9-studio2-2026-11-10/live-widget-logic-excerpts-2026-11-11.json` (served script, the between case). No live form was run with a between rule.
- **Product conditions (3 shapes on a product):** is selected, is not selected, and a bump-product target. These are written on the product's key, not a field key.

**Merge caveat (bl-1004).** A save merges into the stored document, so a key cannot be removed by leaving it out. To restore an absent key, set it explicitly to `null` or `[]`. The batch 3 TEST form kept residue for this reason, recorded in bl-1004.

**Setting write keys.** These settings are proven write keys under the form's `formAction` object, which `update_form_data` writes:
- footer HTML: `formAction.footerHtml`. It is stored, but an open form did not show it to a visitor (two runs). Put words that a visitor must read before sending into a text element.
- disqualify after submit: `formAction.endsurveyType`
- one question at a time (survey mode): `formAction.fieldPerPage`. Set it to `1` through `update_form_data` with the rest of `formAction` preserved. It is turned off by setting it to `null`, because the merge can only null a key, not delete it (bl-1004). Set to 1, it reads back as 1 on a separate GET. Restoring it leaves it null, which is the merge caveat above: a key that was already null stays null.
- background blur on the message styling: `style.blur` is accepted and stored by the write, but it is NOT yet confirmed as the builder's background-blur key (the UI does not prove the mapping). Do not rely on it.

**Settings, layout and schedule that `update_form_data` does not write.** It writes only `fields`, `formAction`, `style`, `conditionalLogic` and `name`. The others are other keys of the same document: write them with `raw_request` as in "Form-level fields a raw_request can write" below, and read them back.
- **By `raw_request`, each key in that table:** sticky contact, timezone capture, the GDPR font, the exit confirmation, a contact on a partial submission, the submission in the conversation, the submission PDF, full screen; the Facebook pixel ID and events, opportunity, contact association, email notification, auto responder; columns, image placement; the schedule (open and close window, redirect and look when closed). **A survey** is saved under `/surveys/{id}`, not under `/forms/{id}`: its footer and its back button (`isBackButtonEnable`, only with the old footer) stand in the `form` part of its `formData`. Read it, change it, and send it whole.
- **Links and codes need no save:** the share link is `https://api.leadconnectorhq.com/widget/form/<formId>`, and the buttons for social networks only pass it on. The embed codes stand below; put one into a page with `build_funnel_page`.
- **Which workflows use the form:** `find_workflows_using`. Before you say that a form is free, look at the drafts too: HighLevel's own index showed only workflows that are on, and it was late.
- **Only in the HighLevel page:** the consent to cookies as a switch of the form (by the embed code it works, see below), the email connections and email templates of the Integrate tab, and the panel after a save. No request for them is proven.
- Survey mode (one question at a time or all on one page) is the `formAction.fieldPerPage` write key above.
- **A form on a page: inline, popup, slide-in or a bar at the side.** The form record stores no layout; the embed code does, and the code stands on the page. So write it into the page with `build_funnel_page` (it replaces the whole page) or `edit_funnel_page`, in an element `{"meta": "custom-code", "extra": {"customCode": {"value": {"rawCustomCode": "<code>"}}}}`. Seen live on 27 December 2026: all four stood in a separate read of the page.
  - The code: `<iframe src="https://api.leadconnectorhq.com/widget/form/<formId>" style="display:none;width:100%;height:100%;border:none;border-radius:4px" id="<word>-<formId>" data-layout="<layout>" data-trigger-type="alwaysShow" data-trigger-value="" data-activation-type="alwaysActivated" data-activation-value="" data-deactivation-type="neverDeactivate" data-deactivation-value="" data-form-name="<name>" data-height="400" data-layout-iframe-id="<word>-<formId>" data-form-id="<formId>" title="<name>"></iframe><script src="https://link.msgsndr.com/js/form_embed.js"></script>`
  - `<word>` and `<layout>`: `inline` and `{'id':'INLINE'}` (without `display:none`); `popup` and `{'id':'POPUP'}`; `polite-slide-in-right` and `{'id':'POLITE_SLIDE_IN','minimizedTitle':'','isLeftAligned':false,'isRightAligned':true,'allowMinimize':false}`; `sticky-sidebar-left` and `{'id':'STICKY_SIDEBAR','minimizedTitle':'<text of the button>','isLeftAligned':true,'isRightAligned':false,'allowMinimize':true}`.
  - The page can ask for the visitor's consent to cookies: put `data-cookie-consent="true" data-cookie-consent-provider="auto"` into the `<iframe>`. Seen live on 28 December 2026: the page stores it. Not seen: what the form does before and after the visitor says yes. The page needs its own cookie banner.
  - The short code, without a layout: `<iframe src="https://api.leadconnectorhq.com/widget/form/<formId>" style="border:none;width:100%;" scrolling="no" id="<formId>" title="<name>" data-cookie-consent="false"></iframe> <script src="https://link.msgsndr.com/js/form_embed.js"></script>`.
- **Two texts of consent in one form ("Add another T & C").** The element `terms_and_conditions` keeps the first text in `placeholder` and the second one in `placeholder2`, each as HTML (`<p>…</p>`). Write them with `update_form_data`, and send all fields of the form. Seen live on 28 December 2026: a visitor sees both texts, each with its own box.
  - Away after n visits: `data-deactivation-type="deactivateAfter" data-deactivation-value="<n>"`.
  - Look at the published page before you say that it works: what a visitor sees was tried on a page of our own in November, not on a page of HighLevel.

## Form-level fields a raw_request can write (proven live)

Every row below is written the same way: `raw_request` `POST /forms/{id}` with the body `{"name": <current name>, "formData": <the formData from a GET, with the key under formData.form changed>}`. Read it back with `GET /forms/{id}` on a separate request and compare the key at the path shown. The save merges at `formData.form`, so the proof sent the full read-back `formData` with only the listed keys changed. Each row was set, read back on a separate request and restored.

| Field | Key path | Notes |
|---|---|---|
| Sticky contact | `formData.form.stickyContact` | boolean |
| Enable timezone capture | `formData.form.enableTimezone` | boolean |
| GDPR-compliant font | `formData.form.isGDPRCompliant` | boolean |
| Save-and-exit confirmation | `formData.form.enableSaveExitConfirmation` | boolean |
| Create contact on partial submission | `formData.form.enablePartialContactCreation` | boolean |
| Show submission in conversations | `formData.form.showSubmissionInConversationsFeed` | boolean |
| Generate submission PDF | `formData.form.generateSubmissionDocument` | boolean |
| Full-screen mode | `formData.form.fullScreenMode` | boolean |
| Show form recommendations | `formData.form.showRecommendationsBeforeSaving` | boolean; absent means on. Once written it cannot be removed, so a restore from absent writes `true` |
| Image element (Media Center result) | `formData.form.fields[i].url` on the `type:"img"` field | string URL; send the whole `fields` array, it is replaced whole |
| A picture of this computer in the form | `upload_file_to_place`, `place: "form_picture"`, `formPart: "picture"` gives `urlForTheForm` | write that address into `url` of a `type:"img"` field, with the whole `fields` array |
| Builder branding (read) | `formData.form.company` `{name, domain, logoURL}`, `formData.form.style.acBranding` | read on `GET /forms/{id}`; the builder fills `company` from the location |
| Submit message styling | `formData.form.submitMessageStyle` | object |
| Footer HTML | `formData.form.formAction.footerHtml` | string |
| Facebook Pixel ID | `formData.form.fbPixelId` | string |
| Facebook Pixel events | `formData.form.formSubmissionEvent`, `formData.form.pageViewEvent` | strings |
| Contact association | `formData.form.contactAssociationSettings` | object, takes the association id from the location |
| Opportunity settings | `formData.form.opportunitySettings` | object; its `payload` is public on the form-data read |
| Email notifications | `formData.form.emailNotificationsConfig` | object; send no addresses in a test |
| Auto-responder | `formData.form.autoResponderConfig` | object; send no addresses in a test |
| Schedule visibility | `formData.form.formSchedule` | enabled flag and open/close windows |
| Schedule, closed state redirect | `formData.form.formSchedule.states.before` | mode `redirect` with a URL |
| Schedule appearance | `formData.form.formSchedule.appearance` | colours, corner radius, width, shadow, padding, margin |
| Layout: single or two columns | `formData.form.layout` (desktop), `formData.form.mobileLayout` (mobile) | `1` one column, `2` two columns |
| Image: show, desktop and mobile layout | `formData.form.showImage`, `formData.form.desktopImageLayout`, `formData.form.mobileImageLayout` | |
| Survey mode (quiz, one question per page) | `formData.form.formAction.fieldPerPage` | boolean, on a quiz |
| Quiz footer style | `formData.form.footerStyle` | object (`fontFamily`, `height`), on a quiz |
| Background colour | `formData.form.style.background` | string |
| Form padding and field spacing | `formData.form.style.padding`, `formData.form.style.fieldSpacing` | padding is an object (see the merge caveat below) |
| Label colour, placeholder colour, input border colour and width, font size and weight | `formData.form.style.labelColor`, `placeholderColor`, `borderColor`, `borderWidth`, `fontSize`, `fontWeight` | set through `update_form_data` (the same save) |
| Label alignment | `formData.form.fieldStyle.labelAlignment` | string |
| Primary colour and button colour mapping | `formData.form.fieldStyle.primaryColor`, `formData.form.fieldStyle.mapPrimaryColorToButtonColor` | |
| Input border | `formData.form.fieldStyle.border` | object |
| Leading-icon input padding | `formData.form.fieldStyle.padding.left` | nested, see the merge caveat |
| Theme | `formData.form.currentThemeId` | take the id from `GET /forms/themes` |
| Submit: open a URL | `formData.form.formAction.actionType` = `"1"`, `formData.form.formAction.redirect_url` | read back as `redirectUrl` (trap 4 above) |
| Submit: order confirmation | `formData.form.formAction.actionType` = `"3"` | |
| Submit: thank-you message | `formData.form.formAction.actionType` = `"2"`, `formData.form.formAction.thankyouText` | |

**Caveats from the proofs:**

- Nested objects merge as well as the top level. `style.padding`, `fieldStyle.padding` and `fieldStyle.border` keep the keys you did not send. Send every nested key you need, and restore a nested value by setting its keys back explicitly, not by omitting them.
- An empty `redirect_url` does not clear a stored URL, and the builder ignores `redirectUrl` unless `actionType` is `"1"`.
- Not in this table: the survey navigation keys. It has no whole-document save proof yet. The default colour swatches have their own section below.
- **fieldStyle changes made by API do not reach the public render unless the save also carries a regenerated `formData.fieldCSS`.** The builder regenerates `fieldCSS` on save (BuilderHeader.vue, createFieldCSS). An API save that sends `fieldCSS` is not yet proven, so until it is, a builder save is the way to get a style change to render. A `POST /forms/{id}` that changes `fieldStyle` reads back correctly on its own.
- **Adding the image layout keys is irreversible by save.** Once `showImage`, `imageCornerRadius`, `imageFieldSpacing`, `desktopImageLayout` or `mobileImageLayout` is stored, a save that omits them does not remove them, and an explicit key renders differently from an absent one even when the value equals the widget default (560389 pixels differ on the TEST form T5). Test only on a throwaway form. Evidence: knowledge sniffs `w9-studio2-2026-11-10` (commits 3c543f74 and 6a5540bc).

## Location default colour swatches (proven live)

The location palette, the swatches the colour pickers offer, is one list per sub-account. Write it with `raw_request`: `POST /forms/default-colors` with the body `{"locationId": "<location>", "colors": [{"name": "<label>", "value": "#RRGGBB"}]}` (or `#RRGGBBAA`). The list is replaced as a whole. The server accepts only this `{name, value}` shape. The builder's own `{label, labelValue, value8, alpha}` shape is refused with a 422. Read it with `GET /forms/default-colors?locationId=<location>`, which returns the stored list as `{name, value}`.

Proof (2026-11-11, a TEST sub-account): add one swatch to the exact stored list (201), read back (the prior swatches unchanged), restore the exact stored list (201), and the final read equals the original exactly. Record: kept in the operator's private corpus (2026-11-11 swap v3). Always restore with the full prior list. Whether the palette changes a rendered form has not been measured.

## Custom-object fields, contact pairing and the labs flag (proven live)

- **Map a custom-object field onto a form** (`update_form_data`, `fields`): add an element `{"tag": "<tag>", "type": "text", "label": "<label>", "custom": true, "customEdited": true, "fieldKey": "custom_objects.<object>.<field>", "dataType": "TEXT", "model": "custom_objects.<object>"}`. The field must already exist on the object. Preview with `confirm` false, then write. Read the element back on a separate GET, then write the original field list and read it back equal.
- **Contact pairing for a form** (`raw_request` `POST /forms/{id}`, a whole-document save): send the current `formData` with `formData.form.contactAssociationSettings` set to `{"objectModel": "contact", "withObjectModel": "<other object>", "selectedAssociation": ["<associationId>"]}`. The association id comes from `GET /associations/objectKey/{objectModel}?withObjectKey={withObjectModel}`. Read the form back on a separate GET, then save the exact previous settings and read back again. The save does not create an association; a new one is a separate `POST /associations/`.
- **The labs flag** (`GET /labs/feature-flags/location/{locationId}`): read it before and after a flag change, on a separate request each time. The flags are nested under `featureFlags.location`.

## Quiz questions a raw_request can write (proven live)

A quiz is a `/forms/*` document with `productType: "quiz"`. Its questions are not `form.fields[]`: each question is one slide, and no typed tool writes slides (`create_form` cannot). The proof built one quiz with one question of each kind, in this order:

1. `POST /forms/` with `{"locationId", "name", "productType": "quiz", "source": "landing_page"}` creates the quiz (201).
2. For each question, `POST /locations/{locationId}/customFields` creates a contact field with `dataType` set to the kind's value below, and `options` for the choice kinds. The field's id becomes the slide's `tag`. A custom-field folder can be made first and its id given as `parentId`.
3. `POST /forms/{quizId}` with `{"name", "formData": {"slides": [...], "logic": [], "category": [], "categoryCustomFields": [], "parentFolderId", "parentFolderName", "resultTemplate": {"categories": [], "showScore": false}, "form": {"formAction": {"actionType": 4, "endsurveyText": "<p>...</p>"}}}}` saves it (201). Each slide is `{"id", "slideName": "Page N", "slideData": [ {label, tag, type, dataType, typeLabel, picklistOptions, custom: true, parentId, uuid, id, model: "contact", name, fieldKey, position, documentType: "field", locationId, ...} ]}`. One slide is one page.

| Question kind | `type` | `dataType` | `typeLabel` | `picklistOptions` on read-back |
|---|---|---|---|---|
| Single choice | `radio` | `RADIO` | Single Choice | the options sent |
| Multiple choice | `checkbox` | `CHECKBOX` | Multiple Choice | the options sent |
| Yes / No | `radio` | `RADIO` | Yes / No | `Yes`, `No` |
| Short answer | `text` | `TEXT` | Short Answer | empty |
| Long answer | `large_text` | `LARGE_TEXT` | Long Answer | empty |
| Number | `numerical` | `NUMERICAL` | Number | empty |
| Single dropdown | `single_options` | `SINGLE_OPTIONS` | Single Dropdown | the options sent |
| Multi dropdown | `multiple_options` | `MULTIPLE_OPTIONS` | Multi Dropdown | the options sent |

**Read-back.** `GET /forms/{quizId}` on a separate request returned the eight slides, each with its `type`, `dataType`, `typeLabel` and `picklistOptions`. The public quiz widget (`GET /widget/form/{quizId}`) rendered all eight labels. `endsurveyText` read back as sent.

**Caveats from the proof:**

- **Read-after-save lag.** A read taken straight after the save can return only the default slide, with the question slides not yet stored. Re-read after a pause before you judge the save by its read-back.
- **Unproven here:** quiz score and outcome logic (`formData.logic`), and the survey navigation keys. Categories, tiers, the result template, result PDFs and survey slides are in the next section.

## Quiz categories, result template, duplicate, survey slides and element keys (proven live)

Quiz result rows use the same whole-document save as the quiz above: `POST /forms/{quizId}` with the body `{"name", "formData": {...}}`, merged at `formData`. Read back with `GET /forms/{id}` on a separate request, after a pause (see the read-after-save lag above). Each row was set, read back and, where a setting was changed, restored.

| Field | Key path | Shape (from the read-back) |
|---|---|---|
| Quiz categories | `formData.category` | array of `{id, name, description, minScore, maxScore, ruleBased}` |
| Category explanation | `formData.category[].description` | string on each category |
| Score tiers | `formData.resultTemplate.tiers` | array of `{id, label, color, fromPercent, toPercent}` |
| Result template layout | `formData.resultTemplate.layout` | `{width, backgroundColor, backgroundImage}` |
| Result PDF | `formData.form.generateQuizResultDocument` | boolean (the submission PDF is `formData.form.generateQuizSubmissionDocument`) |
| Submit: quiz result template | `formData.resultTemplate` | the whole object above, written with the submit settings |
| Survey slides | `formData.slides` | same slide shape as the quiz questions above; a survey save is `POST /forms/{surveyId}` |
| Duplicate a form | `POST /forms/duplicate/{id}` with `{"name"}` | 201 on the second try; the copy reads back as its own form |

**Element settings through the typed tool.** `update_form_data` with `fields` writes the element keys below; each one read back on a separate GET and matched, and a second `update_form_data` with the baseline field list restored the form. The keys proven this way:

| Element | Keys written and read back |
|---|---|
| Country picker (phone) | `enableCountryPicker` |
| Image | `url`, `imageWidth`, `imageHeight`, `alt` |
| Organization and website (standard text elements) | nothing extra: they are `type: "text"` with their own tag (`organization`, `website`), so a field added with `update_form_data` is read back with type `text` and its tag (proven live 2026-11-11 on a TEST form, restored) |
| Radio, checkbox, dropdown | `picklistOptions`, `otherOption`, `otherOptionLabel`, `spreadColumns` |
| File upload | `isMultipleFile`, `maxFileSize` |
| Rating | `ratingCount` |
| Date | `dateMode`, `timeFormat` |
| Captcha | `captchaLabel` (the mode key is not stored; see below) |
| URL | `urlValidation` (the field itself needs it at its create: `{"mode": "allow_all"}`, else 400) |

**Not in this section, and why:**
- The captcha mode is not stored on the element, so there is no key to write.
- Quiz score and outcome logic (`formData.logic`) is written empty in every proof; no non-empty logic has been read back.
- The labs flag read has a catalogued route (`GET /labs/feature-flags/location/{locationId}`) but no SKILL row yet, so it stays out here. See the versions section below for the version history.
- Deleting a form (`DELETE /forms/{id}`) is source-only; no proof.

## Version history (proven live)

- **Reading the history:** `get_form` returns the form's `versionHistory` (a count in the typed result; the entries are in the form read). A read is enough to see the versions; no separate route is needed.
- **Saving a version:** a `POST /forms/{id}` with the current `formData` unchanged returns 201 and adds one version entry. The content does not change, but the entry cannot be removed. Name it as residue in any record.
- **Restoring a version:** `POST /forms/restore-version` with body `{formId, versionId}` applies that version's content. Proven on a TEST quiz: after the restore, a separate GET returned the stored content of the chosen version (equal once object keys are sorted; the serialised JSON can differ in key order, so compare with sorted keys or leaf by leaf). Restoring the newest version put back the content exactly. Each restore adds a version entry, which cannot be removed.

## Picture choice (a quiz slide only)

- **Writing it:** `raw_request` `POST /forms/{id}` with the element in `formData.slides[].slideData[]`: `type` and `builderElementType` `PICTURE_CHOICE`, `dataType` `RADIO`, `optionDisplayType` `TEXT_WITH_IMAGE`, `picklistOptionsImage` (a list of `{label, src}`), and `pictureChoiceSettings` (`imageFit`, `selectionLimit`, `showOptionLabel`). It reads back on a separate GET with the same keys (proven on a TEST quiz).
- **The typed path refuses it:** `update_form_data` with `fields` returns `VALIDATION_FAILED`, because the type is not a renderer the builder writes in the fields path (the tool's own message lists the accepted types). Do not try the typed route for this element.

## Out of scope, and why

Never executed on any account, so no tool exposes them and the corpus marks them unproven:
`POST /forms/share/{id}` copies the form **to another account**; `DELETE /forms/{id}`;
`POST /forms/image` (multipart); `POST /forms/schedule-form-export`. A quiz save was executed live once,
through the builder (2026-10-29: the ordinary form save with `slides[]`, `logic`, `resultTemplate`,
`category`, `categoryCustomFields` instead of `form.fields[]`); no tool writes one, and a survey save is
still unexecuted. **What a submission creates depends on the fields**: a contact form creates a contact;
with an opportunity field it also creates an opportunity (source FORM, linked); an opportunity-only form
created a blank contact; a company-only form created a company and **`contactId: null`** — no contact.
Each fires its own triggers (`form_submission`, opportunity and company triggers), so never submit on a
client account to test. (corpus `forms/70-research/2026-10-29-forms-wave.md`)

**Location Forms settings are a UI-only job on purpose.** Forms → Settings holds six location-wide switches (create conversation on submission, submission PDF, sticky contact,
save progress, capture timezone, GDPR font), each with Enable all / Disable all over EVERY form, survey and quiz of the location, plus a per-form override (Manage individual forms).
No tool writes them: the bulk switch reaches every form on the account, other people's included, and cannot be undone in one step. The routes are known
(`POST /forms/update-conversation-on-submission {locationId, showSubmissionInConversationsFeed}`; `update-generate-submission-document`, `update-sticky-contact`, `update-save-progress`,
`update-capture-timezone`, `update-gdpr-font` each `{locationId, value, productType}`; a per-form override adds `formId` — proven live on an own form), so when a user asks for one, tell
them it lives at **Forms → Settings** (per form: Manage individual forms) and, if they want it scripted, that `raw_request` reaches it with the body above.
Also: dropping a question tile in the form builder (dropdown, checkbox, radio, number, date, signature, file upload, rating…) creates a real contact custom field at once, not at Save.
