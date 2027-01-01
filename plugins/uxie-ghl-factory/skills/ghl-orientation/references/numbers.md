# Numbers: "how did we do last month?"

From a question about numbers to the reads that answer it. Nothing here writes. For an answer you count the records, and not
a dashboard: that one is for people who look at it. Names with `-v3__` are official commands (server `ghl`); the others are our own tools. **(seen)** = we ran this read,
or the same read on the app's own host; without it we follow HighLevel's documentation of December 2026 only. When an answer differs from this page, believe the answer.

## 1. Before you count

1. **Which numbers?** If the user names none, take the short report of section 3. Ask only when "good" can mean two things, for example money or leads.
2. **Which zone?** Read it: `locations-v3__get-location` (`location.timezone`) or `get_location`. "Last month" is the month of that zone.
   It starts at 00:00 of the 1st and ends before 00:00 of the 1st of the next month. Convert each of the two moments alone: the clocks may change between them.
3. **Compare with the month before,** the same way. A number alone says little.
4. **Is the field filled at all?** See "Check first" below. A rate over a field that nobody fills is worse than no rate.

## 2. Question, read, trap

| Question | Read | Check first, and what it leaves out |
|---|---|---|
| New leads | `contacts-v3__search-contacts-advanced`: filter `dateAdded` `range` `{"gte":"…Z","lt":"…Z"}`, `pageLimit: 1`, read `total`. By source: `source`, or `attributionSource` (first touch) | An import or a hand entry is a new contact too: look for a day with very many. So are test contacts (the name "test", an address of the team). Deleted contacts are gone |
| Calls, missed calls | `conversations-v3__export-messages-by-location`, `channel=Call`: `direction`, `userId`, `meta.call.status`, `meta.call.duration` in seconds | **"Answered" is not a talk:** a voicemail answers too. Count a talk from 30 seconds on, and say so. In one account 95 were answered and 2 lasted 30 seconds (**seen** in the call report of the app, not in this export). The outcome that staff pick is not in it |
| Calls of the phone agent | `get_voice_call_logs` with `callType: "LIVE"` **(seen)**, else test calls count; or `voice-ai-v3__get-call-logs` | the official one leaves out missed calls unless you send `status` |
| Appointments that took place | `calendars-v3__get-calendar-events` **(seen)**, once for each calendar, times in **epoch milliseconds** (a date as text gives an empty list and no error). Count by status | The range is the day of the visit, not of the booking (`dateAdded`), and is widened to whole days: drop the rest. A visit that was moved counts on its new day |
| Do people show up? | the same: showed ÷ (showed + no-show) | **Does anybody mark no-shows?** Count past visits that still say confirmed or new. If most do, give no rate and say why. In one account 3 of 235 were marked **(seen)** |
| Money that came in | `payments-v3__list-transactions`: `altId`, `altType=location`, `paymentMode=live`, days as `YYYY-MM-DD`. Add `amount` of those that succeeded, minus `amountRefunded` | one sum for each currency. Bank, cash and other shops are not in it. In which time zone HighLevel reads the days is not known: read one day more on both sides, and sort by `createdAt`. A refund belongs to the month of its payment, however late it came. Ten rows are the default: read on until `totalCount` |
| Who still owes us? | `invoices-v3__list-invoices`: `amountDue`, `status`, `dueDate` | only invoices made in HighLevel |
| Deals won, and by whom | `opportunities-v3__get-forecast-summary` with `groupBy: "owner"` and in `filters` a range on `forecast_expected_close_date`: `closedWon`. HighLevel's own text for it: a won deal counts in the period it was won, by its last status change. **Not run by us with a range.** Check it with `opportunities-v3__search-opportunities-advanced`: `status` won and `last_status_change_date` in the month; `total` is the count, and `monetaryValue` of all rows the value, by `assignedTo` | the value is what somebody typed, not money. Won ≠ paid: show both lines. A deal won again counts in the new month, and one lost later is gone from the old one. Without a range both this read and `get_pipeline_forecast` give **all time**, not the month: our conclusion |
| Money that is coming | `get_pipeline_forecast` **(seen)** | say how many open deals have no value or no date |
| How fast do we answer? | no command has it. Count it: messages of the period, for each conversation the first `inbound` and the next `outbound` | **Nobody can see who answered.** `source` `app` also stands for messages that a program sent, and HighLevel says not to tell them apart by it. The same text again and again is a machine: leave it out, and say so. **Nobody has run this yet.** Give the middle value and how many never got an answer, not an average |
| Email campaigns | `emails-v3__list-email-campaigns`, then `emails-v3__get-campaign-stats` for each. Emails of a workflow: `get_workflow_stats` **(seen)**, only 30 days back from today: mostly not "last month" | no filter by date: take the campaigns that went out in the month. An open is no proof of reading; use clicks and replies |
| Reviews | `reputation-v3__list-reviews` with `createdAfter` and `createdBefore`: `total`, and the average of `rating` | leave out reviews without stars. A Google review counts on the day of its last change |
| Web pages and forms | `get_funnel` with view `stats` **(seen)**; `list_form_submissions`, `get_form_analytics` **(seen)** | visits are not people |
| Adverts: cost per lead | `ad-publishing-v3__fb-get-reporting`, `ad-publishing-v3__google-get-reporting` | Meta: use `costPerConversion`, never `cost_per_conversion` (always 0), and never add up `ctr` or `cpm`. Google: `cost_micros` ÷ 1,000,000. Cost per **customer** needs won deals with their first touch: most accounts lack it |
| Automations | `get_account_workflow_overview`, then `get_workflow_stats` **(seen)** | only 30 days back from today: mostly not "last month", so name the days that you read |

**Read all pages** and compare the rows with the total of the answer. A cursor of the message export dies after two minutes. One month can be long: say first when it needs more
than about 20 calls.

## 3. The short report

Six lines, each with the month before, and nothing that you could not check:

> **[Month], [account] (time zone [zone])**
> New contacts 84 (71) · 62 appointments: 11 with a result, 51 not marked · Won deals 9, $14,200 (7, $11,900) · Money received $12,650 after refunds, live payments only
> Calls 210, of which 48 talks of 30 seconds or more · Reviews 5, average 4.8
> **Not counted:** the show rate (51 of 62 have no result), bank payments. **Why won and received differ:** a deal counts when it is marked won, money when it is paid.

- **Give the two counts with every share,** and no share under 10 records.
- **Say no cause.** "Fewer leads, and the new page went live on the 12th" are two facts.
- **Names only of the team,** never a list of customers with phone numbers, unless the user asks for the list.
- **The dashboard says something else?** It can use the zone of the person who looks, another date of the deal, and only the records of that person. Ask which widget, then compare the date and the zone. Neither number is wrong by itself.

## 4. When the read does not work

- 401 or 403: the token lacks a scope, or the user may not see it. Name the number that is missing; do not guess it. `ghl-public-mcp-setup` helps.
- Zero where you expect something: run the same read for a period that must have records. Some searches ignore a filter that they do not know, others answer an empty list.
- **Every week by itself:** a workflow on a schedule can send what it can read (`ghl-workflow-specialist`). A dashboard that shows the numbers, and a report of it by email each week: `partners-codes-objects-dashboards.md`; the whole save of one number: `dashboard-numbers.md`.
