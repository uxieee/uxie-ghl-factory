# From a business problem to the feature that helps

Start from the problem, not from the feature. Find the row, read the account, then propose. Offer the simplest thing that solves it.
Read the line with the same number under the table before you propose: it says when to choose something else.

**Status:** "proven" means that on our test accounts each part was proven; the whole chain may not have been run together. "Not proven by us" means that HighLevel offers it and we have not shown it working: say so to the user, and test it with one TEST contact first.

**"Proven" is not permission.** Get a yes before anything sends, calls, publishes or takes money.

**Text messages** need a HighLevel phone number, and in the US a registered one. HighLevel accepted our test texts, but we never saw one arrive. In every row, treat the arrival of a text as not proven.

| # | When the user says | What helps | It needs | Build it with | Status |
|---|---|---|---|---|---|
| 1 | Nobody answers the phone at night; we miss calls | Voice AI answers and books. Simpler: a workflow texts back after a missed call | a phone number; Voice AI is billed per minute | `ghl-voice-ai`; `ghl-workflow-specialist` | not proven by us |
| 2 | People do not show up | calendar reminders; a workflow after a no-show offers a new time | a calendar in use; staff who mark no-shows | `ghl-calendars`; `ghl-workflow-specialist` | not proven by us |
| 3 | New leads wait too long for a reply | a workflow on the form: assign a person, email or text the lead, alert the team | a form; an owner for each lead | `ghl-workflow-specialist`, then `create-ghl-workflow` | proven |
| 4 | Old leads were never contacted | a tag starts a workflow that sends messages to a few people at a time. Or a chat agent that texts first | consent to contact them; a small first group | `ghl-workflow-specialist`; `ghl-conversation-ai` | proven |
| 5 | We have few reviews | review requests after a job | a connected Google profile; a review link | `ghl-orientation` (reviews); `ghl-workflow-specialist` | not proven by us |
| 6 | Invoices are paid late | one workflow sends the invoice by email, waits and reminds; a second starts on "paid" and takes the contact out of the first | an invoice template | `create-ghl-workflow` | proven |
| 7 | Contracts take days to be signed | a workflow sends the document to sign as soon as the deal reaches a stage | a document template with a signature field, made in the app | `create-ghl-workflow` | proven |
| 8 | Quotes go out late and nobody follows up | a workflow prepares the estimate as a draft; a person checks and sends it; "sent" starts the follow-up emails | an estimate template with prices | `create-ghl-workflow` | proven |
| 9 | Visitors ask the same questions, day and night | a chat agent with a knowledge base | a chat widget on the site; written answers; AI use is billed | `ghl-conversation-ai`; `ghl-knowledge-base` | not proven by us |
| 10 | Booking takes many messages | a calendar with real hours, on a page | staff hours; a connected calendar to avoid double booking | `ghl-calendars`; `ghl-funnels-pages` | proven |
| 11 | Deals get stuck and are forgotten | clear stages; a trigger on idle deals creates a task | one owner per deal | `ghl-pipeline-specialist`; `create-ghl-workflow` | proven |
| 12 | We cannot say what money is coming | the pipeline forecast | a value and a stage on every deal | `ghl-pipeline-specialist` | proven |
| 13 | Adverts send people to the home page | a landing page with one offer and one form | a connected domain; the offer in writing | `ghl-funnels-pages`; `ghl-forms` | proven |
| 14 | I want to sell a course and welcome students | a course, an offer, access and welcome messages | a payment provider for paid offers | `ghl-memberships`; `create-ghl-workflow` | not proven by us |
| 15 | We never post on social media | Social Planner: write and schedule posts | social accounts connected by the owner | `social-planner-v3__create-post` | not proven by us |
| 16 | Which adverts bring buyers? | ad reports and attribution, read only | the ad account connected by the owner | `ghl-orientation` (ads) | not proven by us |
| 17 | Past customers do not come back | a birthday workflow; a "we miss you" workflow that starts on a date stored on the contact | birthdays, or a "next contact" date on contacts | `ghl-workflow-specialist` | proven |
| 18 | I want to send news to all customers | an email campaign | a sending domain; people who agreed to email | `emails-v3__create-email-campaign`, `emails-v3__schedule-campaign` | not proven by us |
| 19 | A second branch needs the same setup | a snapshot of the first account, loaded in the second | agency access; a check for conflicts first | `ghl-snapshots` | proven |
| 20 | Shoppers leave without paying | the store's abandoned-cart email, or an abandoned-checkout workflow | a HighLevel store or checkout | `ghl-payments-stores`; `create-ghl-workflow` | not proven by us |

## When to choose something else, and what we have not seen

1. Not for calls that a person must take, such as emergencies: forward those. Not seen: a real call that reached the agent or started the workflow.
2. If bookings live in another system, send reminders from there. Not seen: a reminder sent, or a no-show that started a workflow.
3. Only for leads who fill in a form. For calls see row 1, for chat row 9.
4. Never for bought lists or people who opted out. Tag the leads in the app: tagging many by command is not proven.
5. Ask every customer, not only the happy ones: Google forbids that filter. Not seen: a request that arrived.
6. A disputed invoice needs a call. Invoices sent by hand: test the trigger on "sent" first, because we saw it start only on "paid". HighLevel's own invoice reminders are simpler, but not proven.
7. If clients change the text, send it by hand. A template with no content logs success and sends nothing. Not seen: "signed" starting a workflow.
8. If each price needs a visit, book the visit (row 10). Not seen: the workflow sending the estimate itself, or "accepted" starting a workflow.
9. For a few fixed questions, a FAQ on the page is enough. The agent, its knowledge and the test chat are proven; an answer to a real visitor is not.
10. If you must judge the job before you book it, use a form (row 13). Open the public page and check that the calendar shows.
11. If nobody owns the deals, tasks only pile up: assign owners first.
12. If values and stages are guesses, the forecast is too: do row 11 first.
13. A page does not bring visitors. If the offer is not clear, settle it first.
14. The workflow step that gives access to a course is proven; paid checkout is not.
15. Not if nobody will write or approve the posts.
16. It reads only: it does not create, change or pause adverts.
17. The date trigger was proven on the stored day itself, so store the day to write, not the last visit.
18. For a few people, use a workflow. Never for bought lists.
19. Contacts, staff, phone numbers, domains and connections do not travel. Steps that assign a person still name the first branch's staff: fix them. A workflow can arrive 15 minutes after the rest.
20. The store email goes to every shopper who leaves: ask before you switch it on. Not seen: either one sent.
