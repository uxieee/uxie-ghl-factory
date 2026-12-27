# Partners, QR codes, own objects, trigger links, doubles, review widgets and dashboards

How to do the newer areas that have no skill of their own. All of it ran in a test account in December 2026 and was read back, unless a line says something else.

"Login" means `raw_request` on the internal server. A write there needs `confirm:true` and, because the server does not know who owns these objects, `ownerUnknown: 'checked'`: read the object first and see that it belongs to this account. "Command" means the official server (`search_actions`, then `call_action`).

## Partners (affiliates)

| Job | How |
|---|---|
| a campaign: make, change, delete | login: `POST /affiliate-manager/{loc}/campaigns` (`name`, `trackType: "external_source"`, `referralPermalink: {value, copyText}` with `?am_id={affiliate_id}` at the end, `commissionV2`), `PUT` and `DELETE …/campaigns/{id}` |
| copy a campaign | login: `POST …/campaigns/{id}/duplicate` `{campaignName, duplicateAffiliate: false}` |
| a partner: make, change, on and off, move | commands `affiliate-manager-v3__create-affiliate`, `update-affiliate`, `update-affiliate-status`, `move-affiliate-campaign` |
| contacts become partners | login: `POST …/affiliate/crm-import` `{contactIds}` |
| the word in the link | `validate-referral-id`, then `update-affiliate-referral-id`: 3 to 64 letters, digits and low lines, no dash |
| a lead and a commission by hand | `create-customer-lead`, `create-commission`, then `update-commission-status` or `deny-commission` |

- **`amount` of a commission is the sale, not the share.** With 10 percent, 20 gives 2. Say both numbers.
- `defaultEmailNotification: true` writes to the partners. Leave it off until somebody asks for it.
- HighLevel finds a partner by the email address: look for the address first.
- Partners from a file: HighLevel said ok and none came in. Make them one by one.
- Not proven: payouts, tax forms, the portal of a partner.

## QR codes (login, `/qr-code/`)

| Job | How |
|---|---|
| list | `GET /qr-code/?locationId=&skip=0&limit=30` (the slash before the question mark matters) |
| make | `POST /qr-code/` with `name`, `product: "qr"`, `type: "URL"`, `url`, `unique: true`, `published: true`, `generateImage: true`, `dynamic: {enabled: false}` |
| another address behind the same print | `PATCH /qr-code/{id}` with `name`, `url`, `unique`, `published` |
| scans | `GET /qr-code/stats/count?locationId=&eventType=qr_scan&qrCodeId=&fromDate=&toDate=&includeLastScan=true` |
| many from a file | `import_csv` with `kind: "qr_codes"` |

- One code for each place (door, flyer, table), or the numbers cannot tell them apart.
- **Never send a delete or a move of several codes without ids:** HighLevel reads an empty list as "all". Our server refuses it.

## Own kinds of objects

| Job | Command |
|---|---|
| make a kind | `objects-v3__create-custom-object-schema`: `labels`, `key` (`custom_objects.…`, small letters and low lines), `primaryDisplayPropertyDetails` |
| records | `create-object-record`, `search-object-records`, `update-object-record`, `delete-object-record` |
| link to a person | `associations-v3__create-association`, then `create-relation` |

- **The person is always the first side.** Send `firstObjectKey: "contact"` and the contact as `firstRecordId`. The other order answers 422.
- The first field stands only once in a kind: a second record with the same title is refused.
- Deleting a kind takes its records away for everybody. Show what stands in it, and ask.

## Trigger links

`links-v3__create-link` makes one. Put it into an email or a text as a link, and start a workflow with "trigger link clicked". The count of the clicks: login, `GET /cdp/reports/{loc}/trigger-link-count`, one row for each link and day. A new link does not collect the clicks of an old one.

## Doubles

Look before you create: `contacts-v3__get-duplicate-contact`. Existing doubles: login, `POST /bulk-actions/duplicates` `{locationId, searchType: "name" | "email" | "phone", page: 0, refreshList: true, searchValue: null}`. Merge one pair at a time after a yes, because a merge cannot be taken back: login, `POST /contacts/merge` `{locationId, masterRecord, recordIds, records: [{field, columns, selected_value}], dnd: false}`. Then read both ids again: the first person stands there, the second one does not.

## Reviews on the website (login, `/reputation`)

`POST /reputation/widgets/configs/preview?locationId=` makes a preview, `PUT /reputation/widgets/configs?widgetId=&locationId=` sets its layout and look, and a save with `makeItLive=true` puts it on. One widget of an account is live at a time, so read first whether one is live already: a new one takes its place. Put the embed code into the page (`ghl-funnels-pages`).

## Dashboards and reports (login, `/reporting`)

| Job | How |
|---|---|
| list, make | `GET /reporting/dashboards?locationId=`, `POST /reporting/dashboards` `{title, locationId, isPrivate: true, permissionAccess}` |
| add ready widgets | `GET …/dashboards/widgets/breadcrumbs?module=crm-opportunities`, then `POST …/dashboards/{id}/breadcrumb-widgets` `{widgets: [{identifier, title}]}` |
| a report of a dashboard | `POST /reporting/reports` `{type: "dashboard", sourceId}` |
| each week by email | `PUT /reporting/reports/{id}/schedule`: `frequency: "weekly"`, `frequencyConfig: {day: "monday", time: "10:00:00"}`; only full hours count. It mails people: ask first |

- To answer a question about numbers, read the records (`numbers.md`). A dashboard is for people who look at it.
- Do not change the start dashboard of the account without a yes: everybody sees it.
