# Partners, QR codes, own objects, trigger links, doubles, review widgets and dashboards

How to do the newer areas that have no skill of their own. All of it ran in a test account in December 2026 and was read back, unless a line says something else.

"Login" means `raw_request` on the internal server. A write there needs `confirm:true` and, because the server does not know who owns these objects, `ownerUnknown: 'checked'`: read the object first and see that it belongs to this account. "Command" means the official server (`search_actions`, then `call_action`).

## Partners (affiliates)

| Job | How |
|---|---|
| a campaign: make, change, delete | login: `POST /affiliate-manager/{loc}/campaigns` (`name`, `trackType: "external_source"`, `referralPermalink: {value, copyText}` with `?am_id={affiliate_id}` at the end, `commissionV2`, `liveMode: false`), `DELETE …/campaigns/{id}`. `PUT …/campaigns/{id}` wants the whole body: read it first and send all of it back. Switch it on (`liveMode: true` in the whole body) only after a yes |
| log of a campaign | login: `GET /audit/search/v2` `documentType=AFFILIATE_MANAGER_CAMPAIGN`; `after` holds old and new |
| copy a campaign | login: `POST …/campaigns/{id}/duplicate` `{campaignName, duplicateAffiliate: false}` |
| a partner: make, change, on and off, move | commands `affiliate-manager-v3__create-affiliate`, `update-affiliate`, `update-affiliate-status`, `move-affiliate-campaign` |
| contacts become partners | login: `POST …/affiliate/crm-import` `{contactIds}` |
| the word in the link | `validate-referral-id`, then `update-affiliate-referral-id`: 3 to 64 letters, digits and low lines, no dash |
| a lead and a commission by hand | `create-customer-lead`, `create-commission`, then `update-commission-status` or `deny-commission` |

- **`amount` of a commission is the sale, not the share.** With 10 percent, 20 gives 2. Say both numbers.
- **Partners get emails. Ask before you make or move one.** A new partner got an email in our test. `defaultEmailNotification: true` is the switch for it; if `false` keeps every email back is not measured. `move-affiliate-campaign` has `sendWelcomeEmail`: send `false`. `crm-import` can write to each person, so our server asks twice.
- The page of the business needs HighLevel's script (`am.js`). Without it no visit and no sign-up is counted there.
- HighLevel finds a partner by the email address: look for the address first.
- Partners from a file: HighLevel said ok and none came in. Make them one by one.
- Not proven: payouts, tax forms, the portal of a partner.

## QR codes (login, `/qr-code/`)

| Job | How |
|---|---|
| list | `GET /qr-code/?locationId=&skip=0&limit=30` (the slash before the question mark matters) |
| make | `POST /qr-code/` with `name`, `product: "qr"`, `type: "URL"`, `url`, `unique: false`, `published: true`, `generateImage: true`, `dynamic: {enabled: false}` |
| another address behind the same code | `PATCH /qr-code/{id}` with `locationId` in the body too, and `name`, `url`, `unique: false`, `published: true`. The printed picture stays right: it holds a short link, and that link leads to the new page (opened live on 28 December 2026, before and after a change). A camera was not tried: scan one print first |
| scans | `GET /qr-code/stats/count?locationId=&eventType=qr_scan&qrCodeId=&fromDate=&toDate=&includeLastScan=true` |
| pictures for the printer | `POST /qr-code/bulk-download` with `locationId`, `format: "PNG"` and `qrCodeIds: ["…"]` gives `jobs[0]._id`. Then `GET /qr-code/bulk-download/jobs/{id}?locationId=` until it says `COMPLETED`: `zipUrl` holds the pictures |
| many from a file | `import_csv` with `kind: "qr_codes"` |

- One code for each place (door, flyer, table), or the numbers cannot tell them apart. **Send `unique: false`:** with `unique: true` HighLevel gives the OLD code back when one with the same address stands there. Three flyers would be one code with one count. Compare the ids of the answers.
- **Never send a delete or a move of several codes without ids:** HighLevel reads an empty list as "all". Our server refuses it.

## Own kinds of objects

| Job | Command |
|---|---|
| make a kind | `objects-v3__create-custom-object-schema`: `labels`, `key` (`custom_objects.…`, small letters and low lines), `primaryDisplayPropertyDetails` |
| records | `create-object-record`, `search-object-records`, `update-object-record`, `delete-object-record` |
| link to a person | `associations-v3__create-association`, then `create-relation` |

- **The person is always the first side.** `create-relation` answers 422 when the contact is not the `firstRecordId`. `create-association` takes the other order too and swaps the two sides and their names.
- The first field stands only once in a kind: a second record with the same title is refused.
- Deleting a kind takes its records away for everybody. Show what stands in it, and ask.

## Trigger links

`links-v3__create-link` makes one. Put it into an email as the address `{{trigger_link.<id>}}`, and start a workflow with "trigger link clicked". Seen in an email; not seen in a text message. The count of the clicks: login, `GET /cdp/reports/{loc}/trigger-link-count`, one row for each link and day. Programs click too: a mail scanner can make the number too high, and a program that names itself as one is not counted.

## Doubles

Look before you create: `contacts-v3__get-duplicate-contact`. Existing doubles: login, `POST /bulk-actions/duplicates` `{locationId, searchType: "name" | "email" | "phone", page: 0, refreshList: true, searchValue: null}`. Merge one pair at a time after a yes, because a merge cannot be taken back: login, `POST /contacts/merge` `{locationId, masterRecord, recordIds, records: [{field, columns, selected_value}], dnd: false}`.

- `masterRecord` is the person who stays, `recordIds` names both. In `records`, `columns` holds the value of each person and `selected_value` the one to keep: a wrong one loses data, so show the list and ask.
- **Read the opt-out of both first.** Nobody measured what `dnd: false` does to a person who opted out. If one of them did, do not merge by request: leave them apart, or let the owner merge them in the app, and read the opt-out again after it.
- Measured with name, email, phone and city only. Not measured: tags, notes, deals and other fields.
- Then read both ids again: the first person stands there, the second one does not.

## Reviews on the website (login, `/reputation`)

`POST /reputation/widgets/configs/preview?locationId=` makes a preview, `PUT /reputation/widgets/configs?widgetId=&locationId=` sets its layout and look. `PUT /reputation/widgets/configs/preview` with `newWidgetId`, `existingWidgetId`, `name` and `makeItLive=true` puts it on. One widget of an account is live at a time, so read first whether one is live already: a new one takes its place. A live widget cannot be deleted. Never open the public page of a widget without its `widgetId`: HighLevel then makes a live default one. Put the embed code into the page (`ghl-funnels-pages`).

## Dashboards and reports (login, `/reporting`)

| Job | How |
|---|---|
| list, make | `GET /reporting/dashboards?locationId=`, `POST /reporting/dashboards` `{title, locationId, isPrivate: true, permissionAccess}` |
| add ready widgets | `GET …/dashboards/widgets/breadcrumbs?module=crm-opportunities`, then `POST …/dashboards/{id}/breadcrumb-widgets` `{widgets: [{identifier, title}]}` |
| a report of a dashboard | `POST /reporting/reports` `{type: "dashboard", sourceId}` |
| each week by email | `PUT /reporting/reports/{id}/schedule`: `frequency: "weekly"`, `frequencyConfig: {day: "monday", time: "10:00:00"}` (only full hours count), `dateRange: {operator: "last_7_days", value: null}`, `fromEmail`, `subject`, `recipients`. It mails people: ask first |

**A widget in words, by HighLevel's AI** (`raw_request`; ran live once, for a widget with one number): `POST /reporting/dashboards/generate-widget-summary?locationId=` with
`{identifier: "crm-opportunities-counts", dateProperty: "date_added", module: "crm-opportunities", group: "crm-opportunities-count", title, endpoint: "/dashboards/crm/opportunities", chartType: "numeric", options, externalDataConfig: null}`.
`options` = `{aggregations: [{operator: "count", field: "id"}], filters: [{group: "AND", filters: [{field: "date_added", operator: "time_series", value: [<from ms>, <to ms>]}, {field: "source", operator: "eq", value: ["<source>"]}]}], timezone: "UTC"}`.
The words stand in `summary`. For the number alone, without AI, send `chartType`, `options` and `externalDataConfig` to `POST /reporting/dashboards/crm/opportunities?locationId=`: `[{data: {value}}]`. Compare the two. The AI's price is not known: say so first, then send `confirm: true`. A chart is not tried.

- To answer a question about numbers, read the records (`numbers.md`). A dashboard is for people who look at it.
- Do not change the start dashboard of the account without a yes: everybody sees it.
