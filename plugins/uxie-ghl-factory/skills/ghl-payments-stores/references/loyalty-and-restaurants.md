# Loyalty programmes and restaurants

Neither area has an official command or a typed tool. Use `raw_request` on the internal server. A write needs `confirm:true` and, because the server does not know who owns these objects, `ownerUnknown: 'checked'`: read the object first and see that it belongs to this account. After each write read again with a separate request.

What stands here was run in a test account in December 2026 and read back, unless a line says something else.

## Loyalty programmes: `/loyalty/{locationId}`

| Job | Request |
|---|---|
| list | `GET /loyalty/{locationId}/campaigns` (a plain list) |
| make | `POST /loyalty/{locationId}/campaigns` with `name`, `storeType: "physical_store"`. It starts as a draft: nobody can join |
| read, new name, delete | `GET`, `PUT` (`name`), `DELETE /loyalty/{locationId}/campaigns/{id}` |
| points for joining | `POST /loyalty/{locationId}/earning-rules` with `campaignId`, `type: "create_account"`, `isActive`, `createAccountConfig: {pointCount, allotPointsAfter: "immediately", limits: {setExpiry: false}}` |
| points for a birthday | the same, with `type: "birthday"` and `birthdayConfig` in place of `createAccountConfig` |
| points for bringing a friend | the same, with `type: "referral"`, `referralConfig: {pointCount, referralsRequired: 1, joinerPoints, maxReferrals, grantTiming: "on_join", limits: {setExpiry: false}}` |
| other points in a rule that stands there | `PUT /loyalty/{locationId}/earning-rules/{ruleId}` with `type`, `isActive` and its whole config. Do not make a second rule |
| a discount for points | `POST /loyalty/{locationId}/redemption-rules` with `type: "amount_discount"`, `amountDiscountConfig: {pointsCount, discountValue}` |
| a percent off, a free product | the same, with `type: "percentage_off"`, `percentageOffConfig: {pointsCount, discountValue}`; or `type: "free_product"`, `freeProductConfig: {products: [{productName, pointsAwarded}]}` (here `pointsAwarded` is the price) |
| read the rules | `GET /loyalty/{locationId}/earning-rules/{campaignId}`, `GET /loyalty/{locationId}/redemption-rules/{campaignId}` |
| a rule on or off | `PATCH /loyalty/{locationId}/earning-rules/toggle-active/{campaignId}/create_account` with `isActive` (the last word is the type of the rule) |
| customers, numbers | `GET /loyalty/{locationId}/campaign/{id}/customer` (here the word is `campaign`), `GET /loyalty/{locationId}/campaigns/{id}/statistics` |

- The last rule for points cannot be switched off, and a discount cannot be switched off at all. HighLevel answers 400.
- **Emails of a programme:** `GET /loyalty/{locationId}/campaign/{id}/notifications` is empty until the first save. `POST /loyalty/{locationId}/campaign/{id}/notifications/clone-template {notificationKey, templateName}` makes your own copy of HighLevel's text, and its name is `Default - <templateName>`. `POST /loyalty/{locationId}/campaign/{id}/notifications` with `{notificationKey, notificationType: "email", templateId, userIds: [], active, subject}` puts it at the email. Send `reminderDaysBeforeExpiry` only with `points_expiring` (7, 15 or 30).
- **In a workflow:** the loyalty starts and steps can be built, but HighLevel skipped the steps in our live run with "This action is not included in the agency plan". Say so before you plan with them.
- **Not proven:** switching a programme on, a customer who joins, points for a purchase, a reward that somebody uses. Going live is a decision of the owner: ask first.

## Restaurants (backend host, `locationId` in the query of a read)

| Job | Request |
|---|---|
| a category: make, change, delete | `POST /restaurants/menus/categories` with `name`, `description`; `PATCH`, `DELETE /restaurants/menus/categories/{id}` |
| a dish: make | `POST /restaurants/menus/items` with `name`, `basePrice`, `currency`, `categoryId`, `categoryIds`, `active`, `description` |
| a dish: read, change, delete | `GET`, `PATCH`, `DELETE /restaurants/menus/items/{id}` |
| the order | `PUT /restaurants/menus/categories/reorder` with `orderedIds`; `PUT /restaurants/menus/items/reorder` with `categoryId`, `orderedIds` |
| sold out, and there again | `PUT /restaurants/menus/items/{id}/availability` with `available: false, soldOutKind: "MANUAL"`, or `available: true` |
| how many are left | `PUT /restaurants/menus/items/{id}/quantity` with `baseline`, `dateOverrides: []`; `disable: true` ends the count |
| several dishes hidden or shown | `PUT /restaurants/menus/items/bulk/active` with `itemIds`, `active` |
| choices, such as a topping | `POST /restaurants/menus/modifier-groups` with `name`, `minSelections`, `maxSelections`, `sortOrder`, `options: [{name, priceDelta, soldOut}]`; at a dish with `PUT /restaurants/menus/modifier-groups/{id}/items {attach, detach}` |
| taxes of a dish | `PUT /restaurants/menus/items/{id}/taxes` with `isTaxesEnabled`, `taxes`, `taxInclusive` (`inclusive`, `exclusive`, `global`) |
| where a dish is sold | `PATCH /restaurants/menus/items/{id}/channels` with `channel`, `included`. The dish keeps only the places where it is **not** sold (`excludedChannels`) |
| a floor plan with tables | `POST /restaurants/floor/plans/quick-setup` with `planName`, `tableCount`, `labelPrefix`, `startingNumber`, `defaultCapacity` |
| tables together for a big party | `GET`, `POST /restaurants/floor/{floorPlanId}/joins` with `name`, `tableIds`, `minGuests`, `maxGuests`, `use` (`fallback`: only when no single table fits; `first`: always), `onlineBooking`; `PATCH`, `DELETE …/joins/{joinId}`. Seen live 1 January 2027: seven people got free times only while two tables for four were together. No reservation was made at them |
| more than one layout for a floor | `GET`, `POST /restaurants/floor/{floorPlanId}/variants`; `GET` with `date` and `time` says which one runs. `POST …/variant-rules` with `variantId`, `kind: "date"`, `startDate`, `fromTime`, `toTime` says when. Seen live 1 January 2027 with a rule for one day and no reservation: a new floor plan has no layout, the first extra one starts empty, and `POST …/variants/{variantId}/duplicate` brings the tables along. A rule, another default or a delete can touch reservations: send its `preview` first. Rules for several days or each week did not run |
| the menu or the hours on another website | `/restaurants/locations/{locationId}/widgets` (services host): `POST`, `PUT` with the whole body, `DELETE` |

### A menu out of a picture, a PDF or a table

`upload_file_to_place` with `place: "menu_file"` sends the file, and HighLevel makes a draft. The menu does not change before you add the draft: `POST …/commit` on the import (`/restaurants/menus/import/jobs/{id}`) with `locationId`, `draft`. Show the user the dishes and the prices first, for a machine has read them. **Seen live on 30 December 2026** with a table (xlsx): the draft held both dishes with their prices, the menu stayed as it was, and the draft went away again; the AI meter did not move. A picture, a PDF and the last step (`commit`) did not run, and the price of reading a picture is not known.

### Reservations: `/restaurants/reservations` (seen live, 30 December 2026)

| Job | Request, with `?locationId=` (`…` is the path above) |
|---|---|
| make | `POST` on that path itself, with `partySize`, `startDateTime`, `contactId`, `contact: {firstName, lastName}`, `notes`, `tableIds`, `durationMinutes`. It is confirmed at once |
| read one, the day, search | `GET …/{id}`; `GET …/roster?date=YYYY-MM-DD`; `POST …/search` with `locationId`, `pageSize` |
| confirmation away and back | `POST …/{id}/unconfirm`, `POST …/{id}/confirm` |
| call off, delete | `POST …/{id}/cancel` with `reason`; `DELETE …/{id}` |
| guests without a reservation | `POST …/walk-ins` with `locationId`, `partySize`, `notes`, `tableIds`, `idempotencyKey`: they sit at once; `POST …/{id}/complete` ends the visit |

- 🔴 **The first floor plan changes how long a visit lasts.** Without a floor plan HighLevel counts 90 minutes for 1 to 2 guests, 120 for 3 to 4, 150 for 5 to 6 and 180 for 7 to 8. With the quick setup it is 120 minutes for everybody (seen live, 1 January 2027; the old times came back when the plan was deleted). Read `turnTimeRules` in `GET …/settings` before and after, and tell the owner: a big party may need longer.
- **Outside the hours** the first try answers 409 with `warnings`. Show them to the user. Only after a yes send the same body again with `force: true`.
- 🔴 **A reservation that is called off can not be opened again.** Ask before you call one off. `reopen` is for a visit that is over.
- A change can answer `SLOT_TAKEN`: the time is not free for that many guests.
- 🔴 **The two notices to the staff in the app can never go back to "nobody picked".** While nobody was ever picked, HighLevel tells the admins. `PUT …/notifications/newReservation/inApp` (or `cancellation`) with `recipients: {mode: "ASSIGNED_USERS", userIds}` picks who is told. After that an empty list is refused (422), and the reset changes nothing. Tell the owner BEFORE the first pick that it stays.

- **Can be read:** `/restaurants/online-presence`, `/restaurants/orders`, `/restaurants/orders/counts`, `/restaurants/fulfillment/pickup-settings`, `/restaurants/fulfillment/delivery-settings`, `/restaurants/fulfillment/dine-in-settings`, `/restaurants/payments-settings`, `/restaurants/reservations/settings`, `/restaurants/reservations/notifications`, `/restaurants/overview/metrics`, `/restaurants/menus/publish-state`, `/restaurants/menus/qr-code`.
- **A reservation tells people:** the guest by email and by text, the staff in the app. These notices are on from the start. Read `/restaurants/reservations/notifications` and get a yes before you make, change, cancel or delete one, also a test. `raw_request` asks for a second yes on these writes: show the user its sentence, then send the same request with `confirm: true` and the `acknowledge` from the preview.
- **Not proven:** a guest who books on the public page, a deposit, orders, the public page, a publish of the menu, coupons, and everything with money.

## Field services (jobs, visits, staff)

In our test account the whole service answers 404. HighLevel opens it only on its plan of 497 dollars, and for a sub-account with the industry "Field services". A 404 there means "not switched on", not "wrong address". The way of a job, with the 83 official commands of 31 December 2026: `ghl-orientation` → `references/more-areas.md`. No request of this area was run.
