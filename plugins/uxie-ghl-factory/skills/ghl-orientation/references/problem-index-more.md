# More problems and the features that help

The second part of `problem-index.md`. **Read that page first:** its rules (examples and not the menu, ask before anything sends, say what is not proven) and the meaning of "proven" hold here too.

| # | When the user says | What helps | It needs | Build it with | Status |
|---|---|---|---|---|---|
| 22 | Happy customers send us friends, and we never thank them | an affiliate campaign: each partner gets a link, sign-ups over it are counted, and the partner's share is written down | what a partner earns; who pays it out | `ghl-orientation` (partners) | proven |
| 23 | We print flyers and do not know which one works | a QR code for each place, with its own count of scans | one page for each offer | `ghl-orientation` (QR codes) | proven |
| 24 | Regulars stop coming | a points programme: points for joining and birthdays, a discount for points | what the reward may cost | `ghl-payments-stores` | proven |
| 25 | Guests call to ask for the menu or a table | a menu with prices and "sold out", a QR code for it, a floor plan with tables | dishes and prices; the restaurant module | `ghl-payments-stores` | proven |
| 26 | We sell seats for a class or an evening and keep the list on paper | an event page with tickets and extras, a guest list, a confirmation | a payment provider for paid tickets | `ghl-events` | proven |
| 27 | People ask for a voucher as a present | gift cards with a design and a value | who pays, and how it is redeemed | `ghl-payments-stores` | proven |
| 28 | Our emails land in the spam folder | a spam check of the letter before it goes, then a test email | an own sending domain | `ghl-social-email` | proven |
| 29 | We keep the cars, pets or houses of our customers in a spreadsheet | an own kind of object with its fields, notes and files, linked to the person | the list of fields; one unique name for each record | `ghl-orientation` (own objects) | proven |
| 30 | We send emails and cannot tell who is interested | a trigger link: a click starts a workflow that tags the person or makes a task; a report counts the clicks | one clear offer behind the link | `create-ghl-workflow`; `ghl-orientation` (trigger links) | proven |
| 31 | The same customer stands in the list three times | find the doubles by name, email or phone, and merge them one pair at a time | somebody who knows which record is right | `ghl-orientation` (doubles) | proven |
| 32 | Everybody counts in his own spreadsheet | one dashboard with the numbers that matter, and a report each week | staff who keep deals and appointments up to date | `ghl-orientation` (dashboards) | proven |
| 33 | We have good reviews, and nobody sees them on our website | a review widget on the page, with the stars that search engines read | reviews in the account; access to the website | `ghl-orientation` (reviews) | proven |
| 34 | We want to write regularly, and it always stops | blog posts written ahead and planned; an email each month out of the feed of the blog | a person who approves each text | `ghl-funnels-pages`; `ghl-social-email` | proven |
| 35 | People ask ChatGPT for a shop like ours, and it names others | AI visibility: how often AI engines name you and your competitors, and a list of what to do | the questions of your customers; the website | `ghl-orientation` (AI visibility) | proven |
| 36 | Requests get lost between email, chat and calls | tickets with a state, a person and a time goal. Without the big plan: a pipeline "Requests" with tasks | HighLevel's plan of 497 dollars for tickets; nothing for the pipeline | `ghl-orientation` (more areas: help desk); `ghl-pipeline-specialist` | not proven by us |
| 37 | After the sale nobody knows how far the work is | a project board with lists and tasks, or a second pipeline for the delivery | the same plan for projects; somebody who moves the cards | `ghl-orientation` (more areas: projects); `ghl-pipeline-specialist` | not proven by us |
| 38 | My people drive to customers, and the plan of the day is on paper | field services: request, estimate, job, visit with a free time, bill. Simpler: a service calendar, a pipeline and an invoice | the same plan and the industry of the sub-account, set once for good; nothing for the simple way | `ghl-orientation` (more areas: field services); `ghl-calendars` | not proven by us |
| 39 | Customers write to my private WhatsApp | a WhatsApp Business number in the inbox, templates for reminders | a number that the owner connects at Meta; a yes of each person | `ghl-orientation` (more areas: WhatsApp) | not proven by us |
| 40 | People unsubscribe from everything because of one newsletter | two or three kinds of messages; a person switches off one kind only | names that you agree on first: a kind can never be deleted | `ghl-orientation` (more areas: kinds of messages) | not proven by us |
| 41 | I want to sell this software under my own name | reselling (SaaS mode): plans, sign-up, automatic payment | an agency with the plan for it; Stripe; a token of the agency | `ghl-orientation` (more areas: reselling) | not proven by us |

## When to choose something else, and what we have not seen

22. A thank-you by hand is enough for a few friends a year. The website needs HighLevel's script, or nothing is counted there. Seen: the two requests of that script, a visit and a sign-up, sent by us. New partners can get an email: ask first. Not seen: the script on a real page, a payout, the portal of a partner, and a sale that was counted by itself.
23. Not when a link in an email does the job: row 30. Not seen: a real scan, in the numbers or after the address behind the code changed. Scan one print before you print many.
24. If they left because of the service, points do not bring them back: ask first (row 17). HighLevel skipped the loyalty steps of workflows on our plan. Not seen: a programme that is switched on, a customer who joins, or a reward that somebody uses.
25. If you use another ordering system, keep its menu and link to it. Not seen: the public page of the menu, to which the QR code leads, its publishing, and an order or a reservation by a guest.
26. For one person at a time use a calendar (row 10). Not seen: a guest who pays, and the check-in with the code at the door.
27. Not seen: a card that a customer bought, or used at the checkout. Issuing cards to several people writes to them: ask first.
28. The check looks at the letter, the sender and the reputation; in our run it found signs in the letter only. A list of people who never agreed is a common cause, and no check repairs that. Not seen: where a letter lands. The separate yes-or-no check for texts called a loud text clean: do not rely on it.
29. For one or two facts about a person, custom fields are simpler. A kind of object cannot be a person's second address book: use contacts and companies for people.
30. The number is not exact: mail scanners click too, and HighLevel counts one that looks like a browser. Do not treat one click as a yes. An email that is opened or a plain link that is clicked starting a workflow: not proven by us.
31. A merge cannot be taken back: show both records and ask before each one. Do not merge families who share a phone number. If one of the two opted out of messages, leave them apart, or let the owner merge them in the app, and read the opt-out again after it.
32. If nobody keeps the records, the dashboard shows guesses: row 21. Not seen: the email of the report in an inbox.
33. Show reviews as they are: leaving out the bad ones misleads people. The stars in the search results are the choice of the search engine.
34. A blog helps slowly. If you need customers this month, use rows 13 and 4. Not seen: the monthly email going out (it waited as planned, then we called it off).
35. Not proven: which websites the engines use (the list was empty). The numbers show where you stand; the work on the website and on other sites is yours. If few people know the shop at all, start with reviews and the Google profile (row 5). Not seen: numbers that rose after a change.
36. For fewer than about ten requests a week the owner of the conversation in the inbox is enough. The pipeline with tasks is proven. A reply to a ticket is a real email.
37. For one or two projects at a time tasks at the contact are enough. The second pipeline is proven. Never build both.
38. With one van and one person a calendar is better. The industry of a sub-account can never be changed again: only the owner decides it.
39. If customers are happy with texts or email, stay there. 24 hours after the last message of a customer only an approved template goes out.
40. If people leave because you write too often, write less. Making a kind is proven; the choice of a person is not.
41. Selling software means support, bills and complaints each day. Start with one customer by hand.
