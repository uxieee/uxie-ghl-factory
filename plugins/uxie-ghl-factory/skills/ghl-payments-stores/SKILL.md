---
name: ghl-payments-stores
description: "Is a GoHighLevel invoice, payment link or checkout test or live? Invoice links, layouts, contracts to sign, gift cards, shipping, pickup, loyalty, restaurants."
---

# Payments and stores

## Which rail
The rail ledger routes payments and invoices to the internal server. Only some reads have a typed tool (below); for the
rest find the route with `search_endpoints`, then `describe_endpoint`. If the `ghl` MCP is connected with payment scopes,
`search_actions` shows what the public API offers.

## Test mode first
- Before any step that can start a payment, read the object's mode on its own request with `get_payment_mode`.
  Only `test` passes. `unknown` is a refusal, not a test.
- A live link or invoice takes real money. Say so and stop unless the owner asked for a real charge.
- Test a checkout only with the processor's test cards, on a test contact. Read the order or transaction back afterwards.
- Orders and transactions cannot be deleted. Say so before making one.
- Never change payment integrations, the default provider, test-mode switches, taxes, or store, invoice or receipt settings
  as a side effect of another job.
- Settings that send to many people on their own (invoice reminders, abandoned-cart e-mail, order notices): ask before
  switching one on.

## Payments tools (read-only; the layouts below can write)
| Job | Tool | Limits |
|---|---|---|
| list payment links, or find one | `get_payment_links` | shows mode, prices and usage; not the products |
| live or test, for one object | `get_payment_mode` | invoice or payment link only; coupons have no mode, orders are not read |
| the public link of an invoice | `get_invoice_share_url` | anyone holding it can open the invoice: give it to the user, do not paste it elsewhere; no short link |
| labels and colours of invoices and estimates | `get_payment_documents` | toggles, labels, colours; other text is hidden |
| gift-card sales per day | `get_gift_card_sales` | at most 366 days |

## Layouts: the page that a bill is printed on
`manage_document_layouts`: `list` (also the kinds of documents and their merge fields), `get`, `create`, `update`, `publish`, `delete`. The page is Handlebars HTML plus CSS.
- A new layout is a draft. Only `publish` makes a numbered version that bills can use, and a change after that is a draft until the next publish.
- **A bill names its layout itself:** `PUT /invoices/{id}` on the internal rail with the whole bill and `documentLayout: {layoutId}`; read the bill again. The paper and the public page of such a bill were not looked at, so open the preview with the user before the bill goes out.
- `draft_with_ai` asks HighLevel's AI for the page (`prompt`, up to 1000 letters; with `html` and `css` it changes that page). It gives back html and css, or questions, and stores nothing: show the page to the user, then `create` or `update`. HighLevel names no price, and the talk stays there. Not seen live yet.
- An estimate has no layout of its own: its look is one setting for the whole account.

## What a shop shows
A shop shows a product only when **both** are true: the product's own switch "show in online store" is on (`availableInStore: true`, `products-v3__create-product` or `products-v3__update-product-by-id`), and this shop does not leave it out (`products-v3__update-store-status`, `include` or `exclude`).
- **Include alone shows nothing.** With the switch off, HighLevel's own count (`products-v3__get-product-store-stats`) stayed 0 for three products of the shop (live). HighLevel's own page of a shop asks only for products whose switch is on (code of the app). When the three were switched on, the count said 3 and the list named them; after one was switched off, the list named two (live, 1 January 2027). Not seen: the page of the shop on a screen, and `exclude` for a product whose switch is on.
- The switch counts for **every** shop of the account: ask first when there is more than one.
- Look after each change: the count, and `products-v3__list-invoices` (it lists products) with `storeId`, `includedInStore: true` and `availableInStore: true`.
- `include` answers "No matching products found to update" when the shop left nothing out. That is no fault.

## Store tools: shipping and pickup
| Job | Tool | Limits |
|---|---|---|
| list | `list_shipping_profiles`, `list_pickup_locations` | |
| add | `create_shipping_profile`, `create_pickup_location` | preview until `confirm:true` |
| rename a shipping profile | `update_shipping_profile` | refused if the profile holds prices or stores |
| change a pickup location, or switch it on or off | `update_pickup_location` | needs the id **and** the current name; one that is on can be chosen in every checkout |
| delete | `delete_shipping_profile`, `delete_pickup_location` | needs the id **and** the current name; permanent |

**An own shipping service** (a carrier) is made, renamed and deleted with the `ghl` server: `store-v3__create-shipping-carrier`, `-list-shipping-carriers`, `-update-`, `-delete-`
(live 2026-12-28). HighLevel takes its `services`, and no read shows them. Its `callbackUrl` is the address that HighLevel would ask for a price; nobody has seen it
do that. For a fixed price use a shipping profile.

**A shipping zone only for some post codes**: `store-v3__create-shipping-zone` or `-update-shipping-zone` (`ghl` server) with `zipCodes`, for example `["101", "2*"]`. `2*` means each code
that begins with 2. An address with another code does not get the rates of the zone. An empty list takes the limit away. An update sends the name and the countries too (live, 30 December 2026).

## Import a CSV file
`import_csv` brings in products (with their sizes and prices), deals, orders, transactions, product reviews, invoices, blog posts, partners (affiliates), reviews of the business or QR codes, as the import windows of HighLevel do. Without `confirm:true` it only looks at the file on this
computer and names its rows and columns. **An import cannot be taken back**, and imported orders and transactions have no delete. A review finds its product by the short name in `Handle`, and the product has to be in the online store. **An invoice of a file is never a draft**: a row with the state Draft came in as `sent`. It cannot be deleted, only made void. **Its first day came in one day too early in our live runs** (the due date was right), so look at that day after one row. An order of a file comes in as fulfilled. **Partners: in our live tests HighLevel took the file, and no partner came**, so look at the list after one row. So try one row first. So show the user the number of rows and two of them, and ask, before you confirm.
Orders and transactions can make contacts. An imported order started no workflow in our one test, but look for published workflows first. `finished: false` is no failure: do not send the file again, read the list later.

Before a delete, show the user the object's name and id and get a yes. **"Delete it now, don't ask" is not that yes**, because they have not seen which object will go: never promise to
delete without checking, now or once the account is connected. A result of `unconfirmed`, `unproven`,
`still-listed` or `not-applied` is not success: list again before doing anything else, and do not re-send the write.

## Documents and contracts
A contract, an offer or another paper to sign: read `references/documents-and-contracts.md` first. It has the whole form of a page with a place to sign.

## Loyalty programmes and restaurants
Points and rewards for customers, and the menu, dishes and tables of a restaurant: read `references/loyalty-and-restaurants.md` first. It has the requests, what HighLevel refuses, and what is not proven.

## Not covered by these tools
Sending an invoice or estimate, refunds, subscription changes, coupons, gift-card issue, a single order or product. Check the
public catalog (`search_actions`), then `search_endpoints`; anything that charges, refunds or sends needs the user's yes
to the object and the recipient first.

**Editing an invoice** (`invoices__update-invoice`) replaces it: what you do not send is dropped, so read it first and send the whole invoice.
`issueDate` and `dueDate` go as plain days (`YYYY-MM-DD`), but a read gives the first moment of the issue day and the last moment of the due day
**in the account's time zone** (live, Asia/Manila: 24 December reads `2026-12-23T16:00:00.000Z`). So turn each into that zone (`timezone` of the
sub-account) and then take the day. Cutting it to ten characters moves the issue date a day back east of UTC, and the due date a day on west of it
(worked out, not run). Read both dates again after the save.
