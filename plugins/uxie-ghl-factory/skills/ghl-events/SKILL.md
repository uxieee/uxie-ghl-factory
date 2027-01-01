---
name: ghl-events
description: "Create or run a GoHighLevel event or workshop: sell tickets, RSVP, add-ons, sessions, speakers, event page, attendee list, check-in."
---

# GHL Events

Base: `services.leadconnectorhq.com/events-management`.

**There is no public-API events surface.** Everything below is the internal rail, so the write
gates in `${CLAUDE_PLUGIN_ROOT}/docs/write-rails.md` apply: draft first, confirm before any
write, verify by reading back on a separate request.

## Contract

Follow `${CLAUDE_PLUGIN_ROOT}/docs/specialist-contract.md` (recon → brief → intake → blueprint
→ approval → execute → verify). Recon = list the account's existing events before asking
anything.

**`403 Events is not available for this sub-account`** on that first list: stop, no other call opens it. HighLevel has switched
Events off for this account. The likely cause is the plan: in December 2026 Events was a Lab whose card named the plan of
497 dollars a month as the smallest, and it was open then on an account without that plan; later it closed. HighLevel does not name the cause, so say "probably the plan", and let the owner ask HighLevel before
they pay. Until then a form, a calendar for a class, or a product in the store can take the registrations.

## The five traps, all proven live

**1. The enums are lowercase.** `type` is `ticketed | rsvp` — not `TICKETED`, not `Ticketed`.
Anything else returns `422 {"message":["type must be a valid enum value"]}`. This one cannot be
guessed; it was found by being refused.

**2. `locationId` is part of the AUTH check, not just a field.** Sending the wrong one does not
return "not found" — it fails authorisation. Confirm the location before you write.

**3. Sessions and events speak different time dialects.** An **event** takes ISO 8601
(`salesStart must be a valid ISO 8601 date string`). A **session** takes a separate `day` plus
`HH:MM` strings (`day must be a string`, `startDateTime must be in HH:MM format`). Sending an
ISO timestamp to a session is a 422; sending `HH:MM` to an event is a 422.

**4. `startDate` must not be in the past**, and `productIds` must be non-empty where required.

**5. Accepted is not applied.** A `PUT /events-management/settings/{eventId}` carrying both
`branding` and `checkIn` returned **200** and did not persist both. Read the settings back on a
separate request and compare field by field — a 200 here is not evidence.

## The surface

Every `/events-management/*` route is in the endpoint catalogue — `search_endpoints`, then
`describe_endpoint` for the exact call. The corpus page
`events/20-api/events-management-api.md` carries the field tables and every 422 observed.

Worth naming here because they are where the surface hides things:

- **Add-ons and speakers** have their own routes: `GET`/`POST /events-management/add-ons/{eventId}` and
  `/events-management/speakers/{eventId}`. The speaker body carries the `eventId` too; `POST /events-management/speakers`
  without it in the path is an unknown route.
- **The events list table** is `POST /events-management/event/list` (backend host, `raw_request`) with
  `{locationId, limit, skip}`. It answers **201** with the event rows (name, status, eventState, type, dates, location,
  registrations, revenue among the keys) and pagination. It is a read sent as a POST. Proven live 2026-11-28.
  **Status filter:** add `status` as an **array** (`["draft"]`); a plain string answers 422. Proven live 2026-11-28
  for the draft status only. Search and the other list filters are not proven.
- **Create** is `POST /events-management/event` (backend host, `raw_request`, `confirm:true`). It answers **201**.
  Proven live 2026-11-28 for one free online RSVP **draft**: id, name and `status: draft` read back on a separate
  `GET /events-management/event/{id}?locationId=`, and the draft list grew by that one event. `pricingModel` and
  `registrationStyle` are accepted but not echoed; the `registrations` object as sent did not read back equal, so do
  not treat it as set. Ticketed, in-person and publish-at-create are not proven by this.
- **`settings/{eventId}`** is the event PAGE — it carries `customCss` and `pageSections`
  alongside branding and check-in, so "edit the event page" is a settings write, not a
  separate resource.
- **`attendees/list`** is a POST, and the only admin read of the roster. Creating or removing a
  registration as an admin is still unlocated — registrations made while testing can only be
  cleaned up through the UI.

## Public registration (the buyer's side)

A three-step flow, and the steps are bound together by a client-generated id:

```
POST /events-management/attendees/registration/prepare
POST /payments/orders/internal
POST /events-management/attendees/registration/{orderId}/complete
GET  /events-management/public/events/{eventId}/registrations/{attendeeId}/fulfillment
```

⚠️ The `fingerprint` uuid is generated **client-side** and must be the **same value** across the
prepare and complete steps. Generate it once, reuse it; a fresh uuid per call breaks the flow.

Coupons ride the payments rail: `POST /payments/coupon`, `GET /payments/coupon/list`.
⚠️ **`productIds` and `priceIds` are different filters** — a coupon scoped by one does not apply
to the other.

## Knowledge

The corpus is the source of truth and goes deeper than this page:
`knowledge/corpus/events/20-api/events-management-api.md` (the full field tables and every 422
observed) and `20-api/public-registration.md` (the buyer flow, captured end to end).

## Scope

Events only. Memberships and courses are `ghl-memberships`; they are a separate product with a
separate API despite both living under "Memberships" in the GHL nav.

## Workflows for guests

Seen live on 28 December 2026: a guest whom the team enters, a guest whom a workflow step enters, both with the kind `rsvp`. Not
seen live: a guest from the public page, the way `ticketed`, and a wait before an event that ends. Say so before you count on them.

- The trigger `event_registration` (`marketplace: true`) starts for each new guest: by the texts of HighLevel from the public page too, when the team enters a
  guest (`POST /events-management/attendees`), and when the workflow step `event_register_rsvp` enters one. Give it two filters:
  `eventId`, and `registration.registrationStatus` with the value `succeeded`.
- In such a workflow, `{{event.name}}`, `{{event.type}}` and `{{event.registration.status}}` are filled in. An If/Else on
  `{{event.type}}` takes the way `rsvp` or `ticketed`. A wait of the type `attendee_event_date` ends some time before the event,
  for example one hour.
- 🔴 A workflow that enters guests starts the workflow for new guests too. Do not let the two start each other.
