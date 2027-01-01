# Eight areas that we know and mostly have not run

Tickets, projects, field services, reselling (SaaS mode), phone, WhatsApp, kinds of messages, adverts.
Listings, the SEO tool, domains, outside websites and paid extras: `being-found-and-extras.md`.
For each: which problem it solves, what it needs, the way to do it, and what to look out for.

**Read this first**
- **"Not run by us" stands for every way here, unless the line says otherwise.** The commands exist on HighLevel's pages; no live test of ours shows that they work. Say this to the user. Read first, change one TEST thing, read it back.
- **Find the command by its job:** `search_actions` on the official server (`ghl`), then `describe_action`. Requests of the app: `search_endpoints` here, then `raw_request`.
- **An error 401, 403 or 404 on the first read** often means that the plan, a Lab or a permission is missing, and not that the address is wrong. Tell the user what is missing. Do not try to get around it.
- HighLevel's **plan of 497 dollars** opens four of these areas: help desk, projects, field services and reselling. Never advise this plan only to try something; say what else solves the problem.

## Help desk (tickets)

**Solves:** requests get lost between the inbox, email and calls; nobody knows who answers, or how long a customer has waited.
**Needs:** the 497 plan and the Lab for ticketing. Without it: one pipeline "Requests" with stages, a task for each request, and the owner of the conversation. That is proven (`ghl-pipeline-specialist`).

| Job | Official command |
|---|---|
| make, read, change, delete a ticket | `ticketing-v3__create-ticket`, `…get-ticket`, `…update-ticket`, `…delete-ticket` |
| search tickets, answer one, internal notes, history, time left to answer | `ticketing-v4__search-tickets`, `…reply-to-ticket`, `…add-ticket-note`, `…list-ticket-notes`, `…get-ticket-activity`, `…get-ticket-sla` (server 1.4.0 and later) |
| own states, priorities, categories | `ticketing-v3__list-ticket-statuses` and its sisters. 🔴 The first read makes default lists that stay: ask before you read them in an account that has no help desk yet |

- `reply-to-ticket` sends a real email, also to cc and bcc. A note stays inside the team. Do not mix them up: show the text and the receiver first.
- Workflows know tickets too: starts for a new, changed or answered ticket and for a missed time goal, and steps that make, change, assign and answer one. In our tests they were stored in drafts and never ran.
- Only in the app: saved answers, time goals, working hours, the mailbox that turns emails into tickets.

## Projects (task boards)

**Solves:** the work after the sale (onboarding, a website, a renovation) lives in heads and chats; customers ask "how far are you?".
**Needs:** the 497 plan. Without it: a second pipeline for the delivery with tasks at each stage, which is proven.

- Order of things: a **space** (a team or a customer) holds **folders** and **lists**; a list holds **tasks**; a task has a state of its space, people, a day, tasks below it and comments. Commands: `projects-v3__…` for each of them, such as `get-projects-spaces`, `create-projects-space-list`, `add-projects-list-task`, `search-projects-tasks`, `create-projects-recurring-task`.
- Read the states of the space before you set one. A task can stand in several lists and has one home list.
- Do not mix it up with AI Studio "projects" (websites) or AI visibility "projects".

## Field services (firms that drive to their customers)

**Solves:** plumbers, cleaners, roofers: a request by phone, a paper plan of the day, a bill two weeks later.
**Needs:** the 497 plan, and a sub-account whose industry is set to "Field services". That choice is made once and cannot be changed: only the owner makes it, best in a new sub-account. Without it: a service calendar for visits, a pipeline for jobs, an estimate and an invoice.

The way of a job, with `field-services-v4__…` (server 1.4.0 and later; 83 commands, open since 31 December 2026):
1. **Set up:** service areas (postal codes, a circle, a drawn shape), services with price and time, staff with working hours, checklists.
2. **Request → estimate → job:** `create-field-services-request`, `convert-field-services-request-to-estimate`, `convert-field-services-estimate-to-job` or `…request-to-job`.
3. **Visit:** `check-field-services-service-area-coverage` for the address, `get-field-service-slots` for free times, then `create-field-services-visit` with the time and the staff of a slot.
4. **On site:** `clock-in…`, checklist answers, notes, `clock-out…`, `close-field-services-job`.
5. **Bill:** `invoice-field-services-job` makes a draft. Sending it is a step of its own.

- Requests, jobs and visits can start workflows that message the customer. Ask before each one.
- Lists replace: staff of an area, services of a staff member, working hours and checklist answers lose what you leave out. Read, add, send the whole list.
- `create-field-service-staff` makes a real user with a sign-in. That is the owner's decision (`users-and-rights.md`).

## Reselling HighLevel (SaaS mode)

**Solves:** an agency wants to sell its own software: plans, sign-up, automatic payment, limits.
**Needs:** an agency with HighLevel's plan of 497 dollars, Stripe connected by the owner, and a token of the agency. The token of a sub-account is refused: `saas-api__get-saas-locations` answered 401 "The token is not authorized for this scope" (seen on 1 January 2027).

- Read first: `saas-api__get-agency-plans`, `saas-api__get-saas-locations`, `saas-api__get-location-subscription`.
- **Each write here is money or the lock on somebody's door.** `enable-saas-location` starts a subscription, `pause-location` locks a customer out, `update-rebilling` changes what a customer pays. One sub-account at a time, each with its own yes. Leave `bulk-enable-saas` and `bulk-disable-saas` to the owner.
- **What HighLevel cost the agency, and for which client:** three reads in `being-found-and-extras.md` (live). Only for the owner of the agency.
- The plans themselves, the sign-up page, the trial time and the app under the agency's own name are made in the agency settings by the owner.

## Phone

**Solves:** missed calls, no idea which advert makes the phone ring, texts from a private number.
**Needs:** a number (it costs money each month), and for texts to people in the USA a registration (below).

| Job | Way | Seen |
|---|---|---|
| look for free numbers and prices | `GET /phone-system/numbers/location/{locationId}/available?countryCode=US&numberTypes=local,tollFree` | live, first test account, 30 September 2026: 20 numbers, 1.15 dollars a month for a local one and 2.15 for toll free |
| list the numbers of the account | `phone-system-v3__active-numbers` | the same request of the app ran live, the same day; the official command was not run |
| buy one | `phone-system-v3__purchase-number-for-location` | the same: the request of the app, once, with the owner's yes |
| which advert made it ring | a number pool: `GET /phone-system/number-pools` | read only |
| call results ("no answer", "booked") | `GET`, `POST /phone-system/call-dispositions` | read live |

- **Buying is a purchase:** name the number and its price, and wait for a typed yes. The first number of an account becomes its default sender at once.
- **Texts in the USA need a registered brand and campaign** (Trust Center, "Business texting"). The owner does it, with the papers of the firm, and approval takes days. Without it the phone companies refuse the text, although HighLevel accepts it: this happened in our test.
- **An agency sees the registrations of all its sub-accounts at once:** `GET /cpaas/compliance/a2p-console/overview?companyId={agencyId}` and its sisters `/brands`, `/campaigns`, `/sub-accounts` (live, 1 January 2027, with the login of an agency user; we had no brand and no campaign to see). The answers name every sub-account: tell counts, and no names of other customers. A server that is bound to sub-accounts refuses all four.
- Made in the app, not from here: forwarding and ring time, the menu that a caller hears, voicemail, recording, giving a number back. A menu can also be a workflow: the steps for calls ("IVR") are stored by our tools and never ran.
- **A person who picks up:** `ghl-voice-ai`. **Text back after a missed call:** `ghl-workflow-specialist`.
- Recording a call without telling the caller is against the law in many places. Ask the owner what holds for them.

## WhatsApp

**Solves:** customers write on WhatsApp to a private phone; answers are lost when that person is on holiday.
**Needs:** a WhatsApp Business number that the owner connects by signing in at Meta. Meta and HighLevel both charge for it.

- **The rule of 24 hours decides everything.** For 24 hours after the last message of the customer you may write freely. After that only a **template** that Meta has approved goes out. A reminder for tomorrow is therefore a template and not a text.
- Templates: read them with `GET /phone-system/whatsapp/location/{locationId}/template` (it answered live), and the numbers with `…/phone-numbers`. A new template is written in the app and waits for Meta.
- In workflows: the step for WhatsApp, for the typing sign and for a WhatsApp form (Flow). Stored in drafts, never run. `whatsapp_24h_window` asks if the 24 hours are still open (stored in a draft too). There is an older way with an outside app: `create-ghl-workflow` → `references/goghl-whatsapp.md`.
- A person has to agree to WhatsApp messages. A yes to emails is no yes to WhatsApp.

## Kinds of messages that a person can choose

**Solves:** people click "unsubscribe" because of one weekly offer, and then get no reminders and no news either.
**What it does:** you name kinds such as "Offers" and "News". A person switches off one kind and keeps the others.

- `GET /conversations/preferences/custom-subtypes?locationId=…` lists them. `POST` with `name`, `description`, `channel: "email"`, `language: "en"` makes one. `PUT …/{subtypeId}` with `archived: true` puts one away. All three ran live in our first test account (December 2026).
- **A kind can never be deleted,** only put away. So agree on the names first; two or three are enough.
- Then choose the kind in the email step of a workflow or in the campaign ("Preference type"). The field shows only when the Lab for preferences is on.
- Not seen: the page on which a person chooses, and an email that was held back because of a choice.
- What stops ALL messages of a channel for a person is Do-Not-Disturb: `inbox.md`.

## Adverts

**Solves:** money goes into adverts, and nobody can say which one brought a buyer.
**Needs:** the ad account, connected by the owner's own sign-in (Meta, Google, TikTok, LinkedIn).

- **Reading is what we recommend:** `ad-publishing-v3__fb-get-reporting`, `…google-get-reporting`, `…fb-get-campaign`, `…fb-get-pages`. How to read the numbers: `numbers.md`.
- The same commands can publish, change and pause adverts, and that spends money at once. From here only with a typed yes to the advert, the budget for each day and the end day, and after a read of what runs today.
- An advert that sends people to the home page wastes money. First the page with one offer and one form (`ghl-funnels-pages`, `ghl-forms`), then the advert.
- Leads out of a form on Facebook or Google: the workflow starts for them are stored by our tools (`create-ghl-workflow`); no real lead came through in our tests.
