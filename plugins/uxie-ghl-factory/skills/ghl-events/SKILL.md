---
name: ghl-events
description: "Build and operate GoHighLevel Events — create ticketed or RSVP events, add tickets, add-ons, schedule sessions and speakers, configure the event page's branding and check-in, publish, and read attendees. Use when the user says 'create an event', 'set up ticketing', 'sell tickets', 'add a session or speaker', 'my event page', 'RSVP', 'attendee list', 'check people in', or names a GHL event. Internal API — the public rail has no events surface at all."
---

# GHL Events

Base: `backend.leadconnectorhq.com/events-management`. That is the host the web UI calls (events app build 2661,
2026-10-06); `services` also answers some routes, such as `events/options`.

**There is no public-API events surface.** Everything below is the internal rail, so the write
gates in `${CLAUDE_PLUGIN_ROOT}/docs/write-rails.md` apply: draft first, confirm before any
write, verify by reading back on a separate request.

## Contract

Follow `${CLAUDE_PLUGIN_ROOT}/docs/specialist-contract.md` (recon → brief → intake → blueprint
→ approval → execute → verify). Recon = list the account's existing events before asking
anything.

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
(2026-10-06: a new event whose `dates[]` were all in the past was accepted and published. Re-check which
field this 422 really comes from before relying on it.)

**5. Accepted is not applied.** A `PUT /events-management/settings/{eventId}` carrying both
`branding` and `checkIn` returned **200** and did not persist both. Read the settings back on a
separate request and compare field by field — a 200 here is not evidence.

## The surface

Every `/events-management/*` route is in the endpoint catalogue — `search_endpoints`, then
`describe_endpoint` for the exact call. The corpus page
`events/20-api/events-management-api.md` carries the field tables and every 422 observed.

Three worth naming here because they are where the surface hides things:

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
- **`attendees/list`** is a POST, and the only admin read of the roster. Admin registration,
  cancel, refund and delete are now located: see `docs/events-sandbox-recon-2026-10.md`.
  Deletes are soft, and a bulk delete takes `?attendeeIds=a,b`.

## Admin registration ("Add Attendee")

A three-step flow, and the steps are bound together by a client-generated id. Orders made this
way carry `origin: crm_events_admin`:

```
POST /events-management/attendees/registration/prepare
POST /payments/orders/internal
POST /events-management/attendees/registration/{orderId}/complete
GET  /events-management/public/events/{eventId}/registrations/{attendeeId}/fulfillment
```

The public page uses a different chain: `public/events/{eventId}/contact` → `payments/orders` →
`public/events/{eventId}/orders/{orderId}/complete`. Both public writes carry a reCAPTCHA
Enterprise token, so a server cannot drive it.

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
