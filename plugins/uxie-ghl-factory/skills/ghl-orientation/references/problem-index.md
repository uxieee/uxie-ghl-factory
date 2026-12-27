# From a business problem to the features that help

These rows are examples, not the menu. Find the best answer for this business, also when it is not here. Rows 22 to 34: `problem-index-more.md`.

- **Start with the problem and its cause.** Read the account and ask what happens today. The same complaint can have different causes.
- **Use a row when it fits,** and read the line with its number under the table: limits, and when to choose something else.
- **When no row fits, or you see a better answer, build your own.** Combine features across areas. Do not force the nearest row. Search for what you do not know: `search_endpoints`, `search_actions` on the official server, and the area's skill.
- **Offer the simplest answer first.** Add a more inventive one when it would really help more, and say why.
- **Label each part** "proven", "not proven by us" or "new idea, not proven by us". A part is proven only if a row or its skill says so. Try anything not proven on one TEST contact first.

**No idea skips these rules:**
- Get a yes before anything sends, calls, publishes or takes money. "Proven" is not permission.
- Message only people who agreed to that channel, and never those who opted out.
- Say what is not proven, before the user decides.

**Status:** "proven" means that on our test accounts each part was proven; the whole chain may not have been run together. "Not proven by us" means that HighLevel offers it and we have not shown it working.

**Text messages** need a HighLevel phone number, and in the US a registered one. HighLevel accepted our test texts, but we never saw one arrive: treat arrival as not proven in every row.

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
| 15 | We never post on social media | Social Planner: write and schedule posts | social accounts connected by the owner | `ghl-social-email` | not proven by us |
| 16 | Which adverts bring buyers? | ad reports and attribution, read only | the ad account connected by the owner | `ghl-orientation` (ads) | not proven by us |
| 17 | Past customers do not come back | a birthday workflow; a "we miss you" workflow that starts on a date stored on the contact | birthdays, or a "next contact" date on contacts | `ghl-workflow-specialist` | proven |
| 18 | I want to send news to all customers | an email campaign | a sending domain; people who agreed to email | `ghl-social-email` | proven |
| 19 | A second branch needs the same setup | a snapshot of the first account, loaded in the second | agency access; a check for conflicts first | `ghl-snapshots` | proven |
| 20 | Shoppers leave without paying | the store's abandoned-cart email, or an abandoned-checkout workflow | a HighLevel store or checkout | `ghl-payments-stores`; `create-ghl-workflow` | not proven by us |
| 21 | How did we do last month? | a short report counted from the records, beside the month before | staff who mark won deals and no-shows | `ghl-orientation` (numbers) | not proven by us |

## When to choose something else, and what we have not seen

1. Not for calls that a person must take, such as emergencies: forward those. Not seen: a real call that reached the agent or started the workflow.
2. If bookings live in another system, send reminders from there. Not seen: a reminder sent, or a no-show that started a workflow.
3. Only for leads who fill in a form. For calls see row 1, for chat row 9.
4. Not for bought lists. Tag the leads in the app: tagging many by command is not proven.
5. Ask every customer, not only the happy ones: Google forbids that filter. Not seen: a request that arrived.
6. A disputed invoice needs a call. For invoices that no workflow sends, a trigger on "sent" works (seen in a real build with the send command; the app's Send button was not tested), but its run ends when the client opens the invoice. Use it only to add the contact to a second workflow, with no trigger, that holds the reminders. HighLevel's own invoice reminders are simpler, but not proven.
7. If clients change the text, send it by hand. A template with no content logs success and sends nothing. Not seen: "signed" starting a workflow.
8. If each price needs a visit, book the visit (row 10). Not seen: the workflow sending the estimate itself, or "accepted" starting a workflow. Not seen: whether the follow-up survives the client opening the estimate; line 6 shows the safe way.
9. For a few fixed questions, a FAQ on the page is enough. The agent, its knowledge and the test chat are proven; an answer to a real visitor is not.
10. If you must judge the job before you book it, use a form (row 13). Check that the calendar shows on the public page.
11. If nobody owns the deals, tasks only pile up: assign owners first.
12. If values and stages are guesses, the forecast is too: do row 11 first.
13. A page brings no visitors. Settle an unclear offer first.
14. The workflow step that gives access to a course is proven; paid checkout is not.
15. Not if nobody approves the posts.
16. Official commands can publish and pause adverts: use it to read only.
17. The date trigger was proven on the stored day itself, so store the day to write, not the last visit. To write once to all old customers: row 18.
18. For a few people, use a workflow. No bought lists. Seen with two test people only.
19. Published workflows arrive published and start at once: load draft copies (`duplicate_workflow`), or turn each one off as it arrives. Do not switch off the first branch to get drafts. Steps that assign a person still name the first branch's staff, and webhook steps still point to the first account: fix both. Custom values can arrive blank. The conflict check does not see items built by hand. Contacts, staff, phone numbers, domains and connections do not travel. A workflow can arrive 15 minutes after the rest.
20. The store email goes to every shopper who leaves: ask before you switch it on. Not seen: either one sent.
21. If nobody marks them, start there: a rate over empty fields is worse than none. Bank payments are not in it. Not seen: calls, payments or reviews counted so.
