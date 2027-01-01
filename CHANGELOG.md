# Changelog

All notable changes to the `uxie-ghl-factory` plugin are recorded here.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The plugin ships **two manifests over one tree** — `.claude-plugin/plugin.json` (Claude Code)
and `.codex-plugin/plugin.json` (Codex). Both carry the same version, enforced by
`scripts/check-manifest-parity.mjs`; a version recorded here is a version both harnesses see.

This file starts at 0.25.0. Earlier releases are recorded in the git history, where the
commit bodies carry the detail.

## [Unreleased]

**Update from 1.79 or 1.80: they can make an agent do the same thing twice.** It happens on a server that is bound to sub-accounts, with a login that
is not one of the agency: `raw_request` refused the answer of some creates after HighLevel had made the thing. 1.78 does not have this fault.

**A coloured box on a page keeps its space on a phone.** HighLevel stacks the columns of a row on a phone without a space and takes
the space left and right away. So a coloured box touched the button above it, and its text stood at the edge.

### Changed
- `build_funnel_page`: a column that stands out as a box (a picture, or another colour than its section) gets 20 px at both sides on a phone, never more than its own `padX`, and 24 px between it and a plain column. Two boxes that touch on a computer touch on a phone too. This is for new pages and new sections. A page that stands already stays as it is: to repair it, set `mobileStyles` and `mobileWrapper` of the column in edit mode

### Added
- `build_funnel_page`: a column takes `vAlign` (`top`, `middle`, `bottom`), `mobilePadX` and `mobileGap`. Until now the text beside a long form always stood in the middle, and no call could change that
- `ghl-events` says what to do when HighLevel answers "Events is not available for this sub-account"
- `ghl-orientation`: the companies that HighLevel makes by itself out of a work address, and how to leave a domain out; and that a save of the record of a young account also wrote standard values of HighLevel into it (seen once)

### Fixed
- `raw_request` on a server that is bound to sub-accounts, when the login cannot read the whole list of the agency's accounts (a login of the staff, for example). Since 1.79 an answer about the agency came back as `LOCATION_FORBIDDEN` when it held any id that the server did not know, also when everything in it was our own. After a create that was worse: HighLevel had taken it, and whoever sent it again made the thing twice. Now two ids do not count as strange any more: the `id` of a record that names our sub-account itself (`locationId`), and no other one, in a read and in a write; and the id of what was made, for the three creates in which HighLevel's app names the agency (a text and a picture of the AI writer, and a layout of the agent numbers)
- With such a login these answers about the agency are still held back: a record or a row that names no sub-account, an id under another word (`templateId`) or inside an address of a file, and everything that names another client. A login that can read the whole list does not have this limit
- When the answer of a write is held back, the refusal now says that HighLevel has taken the write and that it must not be sent again. For one of these three creates it gives the id of what was made (`madeId`) when that is sure; otherwise it says to look for it in HighLevel. Four searches that are sent as a POST (`/contacts/search/2`, `/contacts/search/ids`, `/contacts/search/ids/es`, `/conversations/search/v2`) count as reads there
- When only a part of the list of the accounts could be read, the exact name of a client in that part holds an answer about the agency back, too

### Not proven
- The repair with a real login of the staff: our test login is one of the agency, so the case ran only against a made-up HighLevel
- How a page looks after a save in HighLevel's page builder, and in Safari. The distances were measured in Chrome at 390 and 1280 px, on a draft

## [1.80.0] — 2027-01-01

**`raw_request` asks for a second yes before it changes the role or the rights of a user.**
On one account such a write took 72 rights away from a user at once, and HighLevel refused the way back.

### Added
- A page about users, their role and their rights in `ghl-orientation`: read first, tell the owner, prefer the app. It says which changes need one yes (a name, a phone, a signature, a meeting place), that `scopes` are read before and after each of them, and what comes with a new user. `ghl-calendars` leads to it

### Security
- `raw_request` needs `acknowledge` beside `confirm` for a change of an existing user that holds `permissions`, `scopes`, `scopesAssignedToOnly`, `role`, `type` or `roles`, in any spelling, in the body or in the address, also as a list of changes (`[{op, path: "/permissions"}]`), and also when `/users` names the user in the body or the query. The preview says what can be lost. A plain change of a user, and a new user, need one yes as before
- On a server that is bound to sub-accounts each of these fields starts the look at the stored user that `locationIds` and `roles` start since 1.79, also behind the id (`/users/{id}/permissions`). Both gates use one list of words. The change is refused when the user can open an account outside the binding, or when nobody can read that

### Not proven
- Which write of rights is safe: we know none. We did not run a change of a role, and no write of rights again
- A way to put lost rights back: HighLevel refused the scopes as they had been read, and nobody has tried it in the app
- A change of a name, a phone or a signature: we did not run one. The meeting place ran and was read back, and nobody compared the rights
- Whether HighLevel keeps the list of the accounts of a user when only the role is new. We treat it as if it does not
- The official server (`ghl`) changes a user with one yes, and its command does not warn about the lost rights

## [1.79.0] — 2027-01-01

**The skills have the whole forms for a contract to sign, for the requests and answers of reviews, and for a number on a dashboard.**
On a server that is bound to one client, the lists of snapshots and notifications leave out the names of the others, and an answer about the agency that names another known account is held back.

### Added
- The description of `ghl-payments-stores` names contracts to sign
- A page about contracts and other documents to sign: the whole body of a template with a text, a table and the place to sign, what HighLevel refuses, and what nobody has seen (a person who signs). The index of problems leads to it with "a contract to sign"
- A page about reviews: the exact query of each read (the wrong one answers 401 "undefined - undefined", and the login is fine), the form of the machine that writes answers, the form of the message that asks, and what a request needs before it goes out. The index of problems has a new row 49: nobody replies to our reviews
- The endpoint list has the list of the reviews and the switch of the review requests by email
- A page about a number on a dashboard: the whole save, the period, the day that it counts by, and the filter. For numbers about deals "last week", "till date" and the day of the state change were stored and read back (live, 1 January 2027)
- `ghl-payments-stores` says when a shop shows a product: the product's own switch has to be on, and the shop may not leave it out. To include it alone shows nothing
- The page about calendars says who hears about a booking when the owner is no user: nobody by email. It gives two ways

### Fixed
- `raw_request` on a bound server refused right writes with `LOCATION_FORBIDDEN` "nobody can say whose object a value in this request names", because the name of a field has the length of an id: `notificationSettings` in the save of a contract, `templateImageEnabled` in the message that asks for a review. The name of a field is not asked for any more. The value under it still is, and the id of another account is still refused
- After a create or a list, such a server knows an object that says its id with its own name: `{template: {templateId, locationId}}`. So the message that asks for a review can be changed right after it was made

### Security
- On a server that is bound to sub-accounts `list_snapshots` and the details of `get_snapshot_contents` leave out the name and the account of a snapshot that does not say that it was made from one of them (`otherAccount`, counted in `hiddenOutsideBinding`). With the exact name from the owner (`name`) it shows that one. `raw_request` shows no answer about snapshots that names another account
- The notifications of a user show only the rows of our accounts on such a server, and the number of the others
- The second look at an answer about the agency knows more words for a client (`accountName`, `businessName`, `topAccounts`), and also looks when the agency stands only in the body
- Our own account in the address, or in any other word of the request, makes this look no weaker. The server reads the list of all accounts with their names. An answer that holds the id or exactly the name of another one, at any depth and under any key, is held back (capital letters and blanks make no difference). Without the whole list the look is as strict as for a request without our account. When a request names the agency and our account, the list of the accounts that a user may open loses the ids of the others in the answer. Other reads of a user still show all of these ids, without a name
- On such a server a change of a user that holds the accounts of this user (`locationIds`), or the role as a whole (`roles`), goes only after the stored user was read, and only when the user can open no account outside the binding. HighLevel can take the list as the whole new one, and the user would lose the others. Without the list the change goes
- `raw_request` shows a snapshot that does not say from which account it was made without its name: only its id, state, version and days. The gallery of templates and the names of the parts of a snapshot stay
- The details of `get_snapshot_contents` for such a snapshot hold the same few fields and never the whole record

### Changed
- The page about numbers sends you to the pages about dashboards. It said that we have no way to make one
- The index of problems says for "everybody counts in his own spreadsheet" what we have seen: numbers about deals with their own period and their own day

### Not proven
- The page of a shop on a screen. With the switch on, a product was read in HighLevel's count and list of the shop
- A person who signs, and a contract with the names filled in
- The switch that turns the machine for answers off: it comes from the code of HighLevel's own screen, and we have not run it
- A reply on a real page of reviews, a request for a review that arrives, and a message that is put to use
- On a dashboard: which days "last week" means, the other words for the period and the day (they come from HighLevel's own screen), a number about people with a period of its own, and how the page looks
- An email about a booking to an address of an owner who is no user
- A bound server was tested with made-up answers, not with a real second client. A bare name under `accounts` or `clients` that is exactly no known account can still be shown when our own account stands in the request, and so can a name inside a longer text. The contents of a snapshot still show the names of its parts. An account with a very common word as its name ("Active") can hold back an honest answer

## [1.78.0] — 2027-01-01

**A server that is bound to one client refuses the agency's known lists that name the other clients and their costs.**
An agency owner can now ask what the agency paid HighLevel, and for which client.

### Added
- `build_workflow` and the workflow edit say it when a start "appointment" names no event type: it gets the filter "normal", as HighLevel's builder sets it, and the message names the way to start for every visit (`any`)
- The endpoint list says what "save the attachments of a message to the documents of the contact" needs, and that we have not yet tried to delete such a file
- What the agency paid HighLevel for texts, calls and AI, and for which client: three reads of the agency's wallet in the endpoint list and in `ghl-orientation`, only for a server that is not bound to sub-accounts, because the answers name clients (live, 1 January 2027). The ten bookings that we read had the amount 0
- The page about partners has the whole body of a campaign, and says that it reads back in another form. The page about dashboards has the form of `permissionAccess` with its roles and values, and how to let others see a dashboard
- The page about restaurants says that the first floor plan sets the length of a visit to two hours for every party

### Security
- A server that is bound to sub-accounts refuses the requests that answer for the whole agency and can name its other clients, before anything is sent: the wallet of the agency, the Trust Center for US texts, income and cost, the prices and the workflow settings of each sub-account, the accounts for a snapshot and those that got one, and the agents of a voice. `ownerUnknown` does not open them. The answer to any other request that names the agency in its address is held back when it names another client, at any depth. Exceptions, because their rows belong to many accounts on purpose: the other addresses of the snapshots (`/snapshots/…`, `/snapshots-appengine/…`) and `/notifications/users/…`

### Fixed
- A server that is not bound can read the bookings of the agency's wallet: this one POST with its one body counts as a read there. Every other POST stays refused
- An edit that does not touch the filters of an old start "appointment" leaves them as they are. Before, it could add the filter Event type = "normal" by itself. A start that is copied with its stored rows gets no such filter and no message about it
- `raw_request` knows a floor plan that it has just made, with its tables, and does not ask whose it is. The same holds for every create whose answer puts the new object into a wrapper
- The 23 requests of the SEO tool ask for `locationId` in the address (three reads answered with it on 1 January 2027). The words "SEO admin not found" stand only at the three requests that gave them
- `create_form` says "You gave no formAction" when it adds the default thank-you message. The description of `update_form_data` names that addition, and its broken sentence is whole again

### Not proven
- "Normal" as the event type of a start: we read it as "a visit that does not repeat", and no run has tested that
- A delete of an attachment that was saved to the documents of a contact
- A bound server was tested with made-up answers that name other clients, not with a real second client. `list_snapshots` still shows the name of every snapshot of the agency, and a snapshot can carry the name of a client
- Nobody has run the campaign of a partner program from the first link to the payment
- A bound server can still pass on the name of another client when the address also names an allowed sub-account, or when the answer gives the name under a word that we do not check
- A dashboard number set to "last week": the page does not show how a number gets its dates, and our test run could not set them. Set them in the app

## [1.77.0] — 2027-01-01

**The skills know the areas that they passed over before: tickets, projects, field services, phone, WhatsApp, reselling, adverts, domains, listings and SEO.**
For each one they say what it solves, what it needs, what it costs, the way to do it, and what we have never run.

### Added
- Two pages for areas without a skill of their own. The first: help desk, projects, field services, reselling (SaaS mode), phone, WhatsApp, kinds of messages, adverts. The second: being found on Google, business listings, the SEO tool, domains, a website outside HighLevel, and the paid extras of an agency
- Twelve more problems of a business, in the words of an owner, with the features that help and a simpler way: "requests get lost", "my people drive to customers", "customers write to my private WhatsApp", "nobody finds us on Google"
- 26 other apps in workflows, such as Slack, HubSpot, Notion, Asana and Calendly: the keys of all 207 steps and 107 starts that HighLevel opens to every account, and that a run can cost money
- The endpoint list has 25 requests of the SEO tool, read in the code of the app only. Five requests for phone numbers and for kinds of messages say what they do now
- Four reads of the Trust Center of an agency (the registrations for US texts of all sub-accounts) and one that says which networks social listening can read. All five ran live on 1 January 2027

### Fixed
- `create_form` always writes what happens after a form is sent (`formAction`), and `update_form_data` keeps it, or adds the default thank-you message where a form has none. Without it, a form embedded in another page does not hear the visitor's cookie answer (seen live) and does not get the address of that page (read in the code)

### Not proven
- Most of the ways on the two pages were never run by us; each line says so. Field services, help desk, projects and reselling need HighLevel's plan of 497 dollars, and our test account does not have it
- None of the 314 steps and starts of other apps ever ran: they were stored in drafts
- No phone call, no WhatsApp message and no advert was sent
- The Trust Center of our test agency held no brand and no campaign, so we have not seen what such a row says

## [1.76.0] — 2027-01-01

**The workflow tools warn about two old starts of a visit that look right and never run.**
The skills say how you find out why a person gets no more messages, and how a restaurant puts tables together for a big party.

### Added
- A warning, `OLD_START`, for the workflow starts `appointment_v3` and `customer_appointment_v3`. HighLevel stores them, and a workflow with one of them can be published, but a new visit did not start it. The tools say it when you build, edit, check or publish such a workflow, and they name the start to use
- "Why does this person get no more messages?": the skill for the inbox says how to read when a person was closed for a channel, and by what. The history can go into a file
- Restaurants: how two or more tables are put together for a big party. In a live test seven people got free times only while two tables for four were together
- Restaurants: more than one layout for a floor, and a rule that says on which day and at which hours each one runs
- The skill for voice agents says how an agent may book for another person than the caller, and what HighLevel wants for it: an active calendar, and the email or the phone number
- A drawing of the Creator Studio by request: one page with a plain text was made, changed and deleted
- The skill for the inbox says how a file goes to HighLevel's safe place for the files of a letter
- The endpoint list has 34 more requests: the history above, the order and the price of rentals, drawings, tables and layouts, and the languages of a restaurant website. For the languages, and for the other parts that did not run, the note says so

### Changed
- The skill for voice agents says how all four boxes of the simple mode are stored: the first save only switches the mode, and the second one stores the boxes. Before, it said that name and email together were not stored
- The note on `paymentMethods` for a new template says to read it back: without a connected payment provider HighLevel stored `false` for "bank debit only"

### Not proven
- The two old starts were tried with one new visit. A moved or a cancelled visit was not tried
- The history of a closed person was seen only for emails that a request closed and opened again. How a STOP by text, an unsubscribe link or a workflow looks there was not seen
- No reservation was made at tables that are together, and none stood there when a layout changed. Only a rule for one day ran, not one for several days or for each week
- The booking for another person was stored and read back. Nobody called the agent, so nobody has heard it ask or seen it book
- A letter with a file from the safe place was not sent, and nobody has seen when the link of the file ends
- Pictures and films with AI in the Creator Studio cost money and were not tried. The languages of a restaurant website were only read in the code of the app

## [1.75.0] — 2026-12-30

**`raw_request` books a rental together with its filled-in form.**
The workflow tools know the start "Association Created" and warn that one link starts a workflow twice. `set_convai_outbound` can set a wait before the first message of a chat bot.

### Added
- `raw_request` can send plain form fields (`asForm: true`), without a file. Only one request may use it now: a booking with a filled-in form, `POST /calendars/bookings/create`. Every check still reads the body as an object: another sub-account in any part of it is refused before anything is sent
- `set_convai_outbound` knows the wait before the first message of a chat bot: `waitTime`, at once or after a number of minutes or hours. The tool reads the limits from HighLevel. A wait that you do not name stays as it is
- The workflow tools know the start "Association Created" (`relation_created`), which a link between two records makes. One link starts the workflow twice, once for each side, and the tools and the skill say so: a step that sends a message could send it twice
- The skills say how a rental gets a fee, how a workflow asks when a rental begins, and where the account keeps the reason why a chat bot was switched off for a person
- The endpoint list names three switches of a chat bot that `raw_request` can set: answers in up to 5 short messages (with token-based pricing HighLevel charges each extra message separately), a small mistake as a person makes one, and the sign in WhatsApp that somebody types (it also marks the message of the person as read)
- The skill for stores says how a shipping zone takes only some post codes
- The skill for calendars says how to book a rental with a filled-in form, where the answer to the form then stands (the booking does not name it), and how to read the free pieces of a rental
- The skills say where the account keeps who changed a campaign for partners

### Changed
- A workflow start that the tool does not know is still stored, and now the answer says so. Before, it was stored with the word for HighLevel's older starts, and nothing told you
- The request that books a service or a rental has a note in the endpoint list: HighLevel answered HTTP 500 to three rental bookings without the product id of the listing
- When HighLevel answers a write with an error of its server, the answer says the status, for example 500. Before, it said only that nobody knows if the write is saved

### Fixed
- The skill for voice agents said that the simple mode for details to collect is gone. Only its old field is gone: HighLevel stored one box in a new field. The skill says what was stored and what was not

### Not proven
- A booking with a filled-in form ran once, for a free rental. A paid one, a service, and a form with a file or a signature did not run
- The three switches of a chat bot and the wait before its first message were stored and read back, with a bot that is off and by `raw_request`. Nobody has seen how a reply or a first message comes out with them. `set_convai_outbound` itself stored a wait, kept it when only the tag changed, and took it away, also with a bot that is off

## [1.74.0] — 2026-12-30

**`import_csv` brings in deals from a file.**
Three more things that the skills called "only in HighLevel" have a way now: a course offer in Discover, the share link of a funnel, and the hosted chat page of an AI step.

### Added
- `import_csv` with `kind: "deals"`. A file with Opportunity Name, Pipeline and Stage becomes new deals. Each row names one person: a Contact ID, or else a name, phone or email, which makes a new contact. Before anything goes out, the tool checks the rows and the names of the pipelines and stages. It stops when HighLevel would put a column into a wrong field
- The answer says which column went into which field. When HighLevel gives no clear answer to the start, the tool looks at the list of the imports and says "Do NOT send the file again"
- `raw_request` sends the name of a talk (`sessionId`, a plain uuid) with a thumb under an answer of the AI beside a blog post. HighLevel refuses the thumb without it
- Three more requests that ran live stand in the endpoint list: read and set which field of a form on an outside website fills which field of the contact, and read whether an offer stands in Discover. 9 other requests have a new sentence

### Changed
- The skills name the requests for these things: put a course offer into Discover, make a share link for a funnel, set the fields of an outside form, and make, change, switch and delete the hosted chat page of an AI step. Each says what it costs or what cannot be taken back
- The skill for chat bots says how the fields that an AI block collects are stored, and that a tag did not start a public flow agent in our test. A workflow that starts by the tag works
- The card of the start "External Tracking Event" says that it ran live

### Not proven
- The import of deals ran live with people who had only a full name. We did not see it by Contact ID, phone or email, with people who are contacts already, with tags or notes, with a large file, or with a deal that is there already. HighLevel's own state "complete" was not read in that run: the two deals and the two people were read one by one
- What a member sees in Discover, and a visitor on the hosted chat page
- The thumb under an answer of the blog AI did not run with `sessionId` yet

## [1.73.0] — 2026-12-30

**Claude finds the right request more often, also when you use your own words.**
The search for requests and for workflow steps is new. The release text names what we have not seen in a live account.

### Changed
- `search_endpoints` and `search_step_types` weigh the words of a question in a new way. A rare word counts more than a common one, only whole words count, and the word of an owner also finds HighLevel's word: "bill" finds an invoice, "quote" an estimate, "newsletter" an email campaign
- We measured it with 74 questions in the words of an owner. Somebody who did not build the search wrote them, and the builder did not read them. The right request stands under the first ten answers for 37 of them; with 1.72.0 it was 13. Together with the search of the official server it is 41 of 74, before 18
- By the name of a feature alone, the right way is found for 930 of 1,101 features (1.72.0: 700). 149 of the 930 are found only by the search of the official server. "Found" means that the right row is in sight. It does not mean that Claude takes it
- A question that only asks ("did the client answer my email") no longer shows a request that sends or starts something on top. A question for a delete shows the delete of that thing. For "delete a chat widget", the deletes of two other widgets stood above it before
- 252 requests in the endpoint list that had no sentence have one now, for example "Bring a deleted deal back" and "Copy a form". 32 sentences have new words

### Added
- Each card of a workflow step says if it ran live in a test account: `ranLive` in the answer of `search_step_types` holds the last day, or `false`. `describe_step_type` says why not. 177 steps and starts ran, 129 did not; before, 115 of those that ran said only "source-derived". For the other cards we do not say it
- 37 step and start types of workflows have a card: loyalty, client portal, access roles, events, live chat, records of a deal, companies. HighLevel skipped four of the five loyalty steps in our test account: "not included in the agency plan". The step that takes a person out ran, but nobody was in a programme, so we saw no effect
- 45 more requests that ran live stand in the endpoint list, for example: send an email campaign again to those who did not open it, pause it and let it go on, steps of an email sequence, pictures and texts with AI, the blocked words of a community group

### Fixed
- The skills for workflows, forms and funnels said "only in HighLevel" for things that a request can do, for example folders of funnels, saved parts of a page, the settings of a form, and web search in the AI step. They name the requests now. What is still only possible in HighLevel stands there with its reason
- Four requests that send emails to many people now ask for a second yes (`acknowledge`): send a campaign again, let a campaign go on, start an email sequence, let a sequence go on

### Not proven
- 171 of the 1,101 features are not found by their name alone. With the name of the area beside it, 38 of these are found. Many of the others are one setting inside a bigger tool: name the thing that you want to change, for example the form

## [1.72.0] — 2026-12-30

**HighLevel's AI writes emails, bill pages and agents, and the check of a bill page finds more hidden code.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Added
- A page tells how HighLevel's AI writes a whole email with its design, and which word to leave out so that the design comes in the answer. The design is not stored in the template by this: the page says so
- The texts about agents say what a test in December showed: a wait in the test panel is only a trial, an agent can read the affiliate program with one named skill, HighLevel's AI can draw a voice agent into an empty draft, and the text that a block of a flow agent has just written does not reach its next message
- The endpoint list has 4 more requests for the AI of the email editor: open a talk, send a message, read the talk, delete it. All of them ran live
- The endpoint list has 4 more requests that ran live: lend one bot to one chat widget, take it back, and ask who answers in one widget or in several. The first two change who answers the visitors of a website. All four need `confirm: true`, as every POST of `raw_request`. The skill `ghl-conversation-ai` said that this choice can be made only in the app: that was wrong, and it names the four requests now
- The endpoint list has 7 more requests that ran live: put the draft of a menu import into the menu, and take it out again; let an AI draw or change a chat agent, and store it; put a site of AI Studio into a shipping profile; make an A/B test of an email
- `upload_file_to_place` has the place `question_sound`: a recording of speech (webm, m4a or ogg) goes to HighLevel, and the answer holds the words, as the microphone of Ask AI does. Ask AI is asked nothing
- `manage_document_layouts` has the action `draft_with_ai`: HighLevel's AI writes the page of a bill, and the tool gives back its html and css, or the questions of the AI. Nothing is stored before `create` or `update`. HighLevel names no price for it, and the talk with the AI stays at HighLevel

### Fixed
- `raw_request` can keep or discard the drawing that "Build with AI" made of a voice agent (`POST /agent-studio/vera/review`), and delete one talk with the AI of the email editor (`DELETE /email-ai/chat`). Both name a build or a talk under `sessionId`, and the tool took that word for a secret. Each request takes only the form of its own name
- "Build with AI" of a voice agent asks for a second yes (`acknowledge`): for each message (`POST /agent-studio/vera/chat`), for "keep" and for "apply". HighLevel can store the drawing at once, and nobody has measured what that does to an agent that is live. "Discard" goes with `confirm: true` alone
- The same two rules hold for a chat agent that HighLevel's AI draws (`POST /agent-studio/agents/anton/chat`, then `apply`): each message and "apply" ask for a second yes, and "apply" may name its build under `sessionId`
- `manage_document_layouts`: a page that customers open could hold code that runs, when the code was written in an unusual way (`<svg/onload=…>`, `<img src="x"onerror=…>`, a link with `java&#115;cript:`, or a field in the middle of the word, as in `<scr{{!x}}ipt>`, or a field that writes the name of a tag, of an attribute or the start of a link). `create` and `update` let such a page through. Now the tool reads the page as a browser does, also with its fields empty, and refuses it. We know of no layout that was made this way. The check does not see every trick: a page from somebody whom you do not trust still needs a person who reads it. A page with an `{{else}}` inside a link or inside a tag can be refused; put the `{{#if}}` around the whole tag

### What ran
- Live in a test account, through this version: an AI drew a voice agent two times into an empty draft. The first drawing was discarded, and the draft was empty again. The second one was kept, and a discard after it did not take it away. A talk with the AI of the email editor was deleted. The tool asked for the second yes before each drawing and before the "keep"
- An AI drew a chat agent into an empty draft, and `apply` stored it. One block of the drawing had a tool, although we had asked for no actions. We did not see which one: read the tools of each block before you publish it.
- The AI of the email editor changed the headline of an email and left the rest. The AI of a blog read a word on a picture
- A menu out of a picture went into the menu of a restaurant whose page is not public. HighLevel's "undo" took out exactly our two dishes and their category
- The AI changed the greeting of a chat agent that stood in a draft, and left the other blocks as they were
- The AI wrote a page for a bill with our sentence. Our check did not find our title in it. Read the page before you store it. One page made HighLevel's AI read about 490,000 tokens. We saw no charge on the meter shortly after
- `question_sound` gave the words of one spoken sentence, as m4a and as webm

### Not seen live
- What "keep" does to a voice agent that is live. Our agent was a draft with no number
- A page of the AI that was stored as a layout
- The questions of the AI, and a change of a page that you pass to `draft_with_ai`
- `question_sound` with an ogg file, a person who speaks, and noise
- A bot in a chat widget that answers a visitor: the bot was off when it was lent
- The design of an email by the AI in a stored template: a step of its own that we have not done

## [1.71.1] — 2026-12-30

**A repair: the AI of the email editor can be reached.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Fixed
- 1.71.0 said that `raw_request` reaches the AI of the email editor, and it did not: HighLevel names such a talk with 20 letters and digits, and the tool let only a uuid through. Now it takes the name as HighLevel gives it, for this one request, and the answers of the email editor's AI show it, so that the next message can name the talk
- `upload_file_to_place`, place `menu_file`: when the very first request breaks off, the tool says that an import may have begun all the same, and where to look before a second try

### What ran
- Live in a test account: our tool showed the name of a new talk, HighLevel took one message with that name, and a separate read of the talk showed the message

### Not seen live
- The first request of a menu file that breaks off: it was tested only with made-up answers
- A finished email by this AI: it answered in the talk, but we saw the whole email neither there nor in the stored template. A second message in the same talk was not sent

## [1.71.0] — 2026-12-30

**Do AI engines name this business, the reservations of a restaurant, and a menu out of a file.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Added
- `raw_request` sends the name of a sitting (`session_id`, a plain uuid) with a message to the AI Studio builder and to the AI of the email editor. Every other session stays refused
- `upload_file_to_place`, place `menu_file`: the menu of a restaurant as a picture, a PDF or a table. HighLevel makes a draft; the menu does not change
- The endpoint list has 80 more requests, and all of them ran live: AI visibility, reservations of a restaurant, the tracking code for outside websites, the menu out of a file, the AI of the blogs and agents
- Pages: AI visibility (do AI engines name this business), reservations of a restaurant and who is told about them, the menu out of a file

### Changed
- The pages say what December showed: an agent goes public and back with the official commands, a visit starts an agent, the workflow assistant can name a wrong setting, and the AI of a blog gives the whole post back
- `raw_request` asks for a second yes (`acknowledge`) before each write of a restaurant reservation: HighLevel can tell the guest by email and by text, and the staff in the app. A search and a blocked time stay as they were. The preview of a staff notice says that "nobody picked" can not come back

### What ran
- Live in a test account: two projects of AI visibility were made, read and deleted, one after the other. HighLevel deletes the last project of an account too. One reservation was made, confirmed, called off and deleted. One tracking code counted one visit and one form of an outside page after one second.
- A table with two dishes became a draft of a menu; the menu did not change, and the draft went away. A reservation without the second yes was stopped by the tool.
- The AI Studio builder waited for our answer, and went on with it in the same turn.

### Not seen live
- A menu out of a picture or a PDF (a table ran), the last step that adds a draft to the menu, a message to the AI of the email editor, a change of a reservation, guests who sit down on a reservation, and a no-show

## [1.70.0] — 2026-12-29

**How many people saw the AI Studio site, and what is new in an app of the store.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Added
- `get_marketplace_app` with `releaseNotes: true` gives the vendor's notes of the live version of an app. A sub-account sees `subAccountNotes`, or `agencyNotes` when that is empty
- `ghl-ai-studio` lists the five questions about the visitors of a site (views, visitors, graph, time, pages and devices, places), and what the code of the app says about a save of the title and about a visual edit
- Seven more requests stand in the endpoint list: these five, the forms that HighLevel found on outside websites, and the release notes

### What ran
- Live in a test account: one site that no AI made went public, our own browser opened it once, and one second later HighLevel counted one view. The site was taken down and deleted.
- The release notes of the live version of one app, by our command, with a separate read beside it.

### Not seen live
- A site with many visitors, a form that a visitor sent, and a visitor from a search page.
- Title and description of a new site: the window of the app saves them in a file that our new site did not have. A visual edit was not tried, because it can start the AI.
- The release notes of an older version.


## [1.69.0] — 2026-12-29

**The search in messages says which conversation it found, and which message matched.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Fixed
- `search_messages` gives the conversation (`conversationId`) and the message that matched (`matchedMessage`). HighLevel sends both, and the command left them out, so a found chat of the team was a row that did not say which chat it was.
  A long text is cut at 500 characters, and the row says so (`textCutAt`)

### Added
- The pipeline pages say how a second person comes to a card and goes off again, with the kind of link that works where the plain one answers "Max relation limit[1]"
- The inbox page says how a chat of the team gets a new title, and that taking a person out answered 404 "feature not found" in our test account

### What ran
- Live in a test account: one search that found a line in a chat of the team, and a separate request that showed the same message; a sentence that nobody wrote found nothing.
- One second person added to a card and taken off again, read from both sides. One new title for a chat of the team.

### Not seen live
- The repaired search on an email or a long text: the cut was tested with made-up answers. A comment in the thread of a deleted contact was not found.
- More than one additional person on a card, and a search inside one conversation.

## [1.68.0] — 2026-12-29

**A workflow can give contacts, tasks and deals to a person of the team, with the exact keys; and a raw request can save a file.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Added
- `raw_request` saves a file: when HighLevel answers with a PDF, a picture or a zip, `writeTo` puts the bytes into a new file. Before, such an answer came back as broken text. It never writes over a file that stands there, and the name has to end as this kind of file ends (.pdf, .png, .zip). On a server that is limited to its sub-accounts it also needs `ownerUnknown: "checked"`, for a file does not say whose it is. This is new there for a CSV too, when HighLevel sends it under the name of a file. One PDF ran live.
- `create-ghl-workflow` lists the exact keys of the steps with a person of the team: owner, task and followers of a contact and of a deal, and a mention in a comment.
  It also says how a notice goes to the user that a contact field names. All of it ran live with one user; a contact whose field is empty is skipped.

### What ran
- Live in a test account with one user: owner, task and followers of a contact, owner and followers of a deal, a mention in a comment, and the notice to the user in a contact field.
- One PDF, saved by `raw_request` as it came: the same size as in a separate read, and it begins as a PDF. A second save to the same path was refused.

### Not seen live
- More than one user in such a step (turns and weights), and the notice itself on the screen of the user.
- A saved picture, a zip and a large file. These were tested with made-up answers.

## [1.67.0] — 2026-12-29

**The plugin describes five helps of HighLevel's own AI: an email text, a widget in words, a formula, questions about a workflow, and a brand voice.**
The release text names what we have not seen in a live account. Say it to the client before you count on it.

### Added
- Five helps of HighLevel's own AI that ran live are described, each with its request, the place of the answer and what nobody tried:
  the text of an email (`ghl-social-email`), a dashboard widget in words and a formula for a column of a smart list (`ghl-orientation`),
  questions about what a workflow did (`ghl-workflow-specialist`), and a brand voice from a description (`ghl-funnels-pages`).
  The price of each is not known.
- The endpoint list knows five more requests: the email text and its read, the widget in words, the formula, and the PDF of the workflow assistant.

### Fixed
- The README of the internal server said that a caller can pass `allowUnknownStepTypes`. Only a script that calls the engine can. `build_workflow` takes `marketplace: true` for a step of an app.

### What ran
- Live in a test account, asked through this plugin: the text of an email, the summary of a widget with one number, the formula, and three questions about a workflow.
- The brand voice ran live in November, asked by a script and not by this plugin.

### Not seen live
- What stands in the PDF of the workflow assistant. The plugin cannot load it: the user opens it in the app.
- A summary of a chart, and a formula in a column. A brand voice from a website address.

## [1.66.0] — 2026-12-29

**A chat bot can give a talk to a person of the team, and a workflow can use the summary of a talk.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

### Added
- A chat bot whose handover names no user gets a warning, HANDOVER_TO_NOBODY: at `create_convai_agent`, and in the check of an agent. HighLevel stores such a handover, and it never ran in our live chats. With a user (`assignToUserId`) a handover ran live: last words, tag, owner of the contact and of the chat, one task, and the bot at rest for this person.
- The chat bot page says how a workflow gets the summary and the text of a talk: name the workflow in `summary.workflowIds`. Then `{{conversations_ai.summary}}` and `{{conversations_ai.transcript}}` are filled. Seen live in a note.
- The knowledge base page: the answer to a gap (`POST /knowledge-base/gaps/{gapId}/fill`) ran live. The bot then knew the answer.
- The workflow page describes the steps "Claude Action" and "Gemini Action": how to build them with `marketplace: true`, where a later step reads the answer, and what the log says about the price. Both ran live.

### Fixed
- `update_convai_agent`: switching a bot on or off no longer answers AGENT_COLLATERAL_CHANGED when HighLevel gives its own rule for the knowledge base a new id. The change was stored each time; only the answer was wrong.

### What ran
- Live in a test account: a handover to one user, a workflow started by the summary of a talk, a knowledge gap with its answer, one question to Claude and one to Gemini in a workflow, and a bot with a knowledge base switched on and off.

### Not seen live
- A handover of another kind than "Asks for a person" (`contactRequest`), the notice to the user, and the bot after its rest of 8 hours.
- The summary in a message or an email.
- The two AI steps with a memory, a long text or another model.

## [1.65.0] — 2026-12-29

**A workflow can ask a question in a chat and go the way that fits the answer.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

### Fixed
- `build_workflow`, the step "Conversation AI" (`conversation_ai`): it now has its ways, as in the builder. `branches: [{name, condition, then}]` are your own, `default` is "No Condition Met", `onTimeout` is "Time Out". Before, the step was stored as a straight line without its ways. In a live test such a step asked nothing; "skip if answered" was on in that test too, so which of the two was the cause is not known. Seen live with the repaired tool: the question came into the live chat, the step waited, and the workflow went the way that fits the answer. A step after it in the same list is refused now: put it into one of the ways. A step that an older version made stays as it is until you build it again.
- The message `STEP_TYPE_UNKNOWN` named an option that `build_workflow` does not take. It now says what helps: the right name of the step, or `marketplace: true` for a step of an app or of Workflow AI.

### What ran
- Live in a test account: one question in the live chat. The step was made by `build_workflow` alone, it waited for the answer, and the workflow went the author's own way.

### Not seen live
- The ways "No Condition Met" and "Time Out", and another channel than the live chat.

## [1.64.0] — 2026-12-29

**An agent can start by a changed value or a new picture, and the help pages know what ran in real chats.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

### Added
- `create_studio_agent` takes four more triggers for a new agent: a custom value that changes, a picture that comes into a folder, before a meeting, after a meeting. Each has to name what it watches, so that the agent does not wake on everything.
- Three requests stand in the endpoint list: a reply that a chat bot suggests, the Deal Brief, and the balance of the wallet of the agency.

### Help pages
- Agents: HighLevel does not publish an agent while its meeting trigger looks at a calendar that is off.
- Chat bot: what ran in real live chats (a workflow, a visit, a follow-up, hours, pictures), what did not (writing a field, buttons), and how to ask for a suggested reply.
- Inbox: how to see in the log of a reply what the bot did.
- Pipelines: the Deal Brief, a short AI summary of one deal.
- Workflows: who comes in when a visit has a guest (`contactMode`: the contact, both, or only the guest). Seen live with one guest who was a contact already.
- Courses: the link of an offer, and that it opens without a login only while the offer is published. Seen live with a free offer.
- Pages: a section template is a copy; a universal element that is changed on one page changes on every page that holds it. Seen live with two pages.

### What ran
- Live in a test account, each with a separate read, but the Deal Brief only in its own answer: an agent that a changed value, a new picture and a new contact started once each (made with `raw_request`); a chat bot that started a workflow, booked a visit, sent one follow-up, kept its hours and saw a picture; a suggested reply that went out as it stood and once changed; a Deal Brief with three sources; the balance of the agency; one guest of a visit who was a contact already; the page of a free offer; saved parts on two pages.

### Not seen live
- The four new triggers through `create_studio_agent` itself, and a run that a meeting started.
- Voice notes to a chat bot, the own send button of a suggested reply, and a Deal Brief over 7 or 90 days.

## [1.63.0] — 2026-12-28

**Switching a workflow off gets a second try, and help for repeating tasks.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

### Fixed
- Workflows: an edit that adds the start "estimate" and a text with `{{estimate.status}}` in one go no longer warns about that field, and an edit that deletes this start warns again. Tested offline.

### Changed
- `unpublish_workflows`: HighLevel sometimes counts a workflow as done and leaves it published (seen twice in live tests). The command now asks once more for each one that still reads "published", and then reads again. After an unclear answer it does not send a second time. Tested offline.

### Help pages
- Repeating tasks: how to make, read, change and delete one with the browser login. The private token answers 401 without its own permission. Seen live without an owner; that a task comes on its day was not seen.
- Courses: the order of the library (`{"<productId>": <number>}`).
- Knowledge bases: how to stop the reading of a web page.
- Stores: how to make, rename and delete an own shipping service.

### What ran
- Live in a test account: repeating tasks (made, changed, deleted; no owner), the order of two courses in the library, the stop of a crawl of one page, and an own shipping service (made, renamed, deleted), each with a separate read.

### Not seen live
- The second try of `unpublish_workflows`: only the fault itself was seen (HighLevel said yes and left the workflow published, two times).
- That a repeating task comes on its day, a repeating task with an owner, and HighLevel asking a shipping service for a price.

## [1.62.0] — 2026-12-28

**No false alarm for the fields that an estimate or a document gives a workflow.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

### Fixed
- Workflows: after the starts "estimate" and "document or estimate", a build and an edit warned that `{{estimate.…}}` and `{{proposal_estimate_update.…}}` stay empty. A live run of 28 December showed that HighLevel fills them in. The warning is gone for the fields that the run saw filled (`estimate.status`, `.liveMode`, `.total_amount`, `.name`, `.number`, and `proposal_estimate_update.status`), and only in a workflow with that start. Another field of these names gets a softer note. (bl-1720)
- Workflows: when a step that sends an invoice, an estimate or a document names a user who is not in the sub-account, the answer says that `ignoreAssetErrors` does not help.

### Help pages
- Workflows: how an estimate or a document that the API sends starts a workflow.
- Snapshots: the lists want the agency (`companyId`). Without it HighLevel answers 400.
- Forms: a field for a web address needs `urlValidation` when it is made. Without it HighLevel answers 400.

### What ran
- Live in a test account: an estimate and a document, both sent by hand, each started a workflow, and all the names above were filled in a custom value; the lists of the snapshots with and without the agency; a form with a web address.

### Not seen live
- The changed warnings and the new sentence about a missing user are tested offline only. The names were seen filled in a custom value, not in an email or a text message.

## [1.61.0] — 2026-12-28

**A knowledge rule no longer throws the other knowledge bases off a chat bot, and a workflow can ask a question with buttons in the live chat.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 28 December, with a separate read:
- a rule and a list of knowledge bases in one save, a new bot with a rule, a rule that is replaced, new words for a rule, all rules taken away, and a bot without a rule: after each of them the right knowledge bases stand on the list of the bot. Every bot was off;
- a question with two buttons in the live chat. Nobody tapped, and after two minutes the steps under `onTimeout` ran;
- a plain message of a workflow in the live chat;
- a workflow that starts for a new guest of an event, entered by the team or by another workflow;
- the daily refresh of a web page in a knowledge base, and the warning before a role of the client portal ends.

Not seen live:
- a tap on a button, and a button that opens a page;
- the answers of a bot after these changes of its knowledge bases;
- a second save that breaks off: only tests with made-up answers show what the command says then;
- a new guest from the public page of an event, and an event with tickets.

### Fixed
- **The repair of 1.60.0 for knowledge rules did not work.** When a save brings rules, HighLevel keeps only the knowledge bases of the rules on the list of the bot, so a base was lost, and `update_convai_agent` said `AGENT_VERIFY_MISMATCH`. A bot made with a rule had an empty list. Now `update_convai_agent` and `create_convai_agent` save the list a second time, alone, read it, and name the bases. This also holds when all rules are taken away. A base that only the replaced rules named does not come back. If the second save breaks off, the answer names what is missing. (bl-1715)
- `create_convai_agent` and `update_convai_agent`: a bot with a knowledge base and no rule was called a mistake, although it was made. HighLevel makes a rule by itself then: the bot may use the base for every question. The commands know that now and say it. A new list of knowledge bases takes that rule along.
- Workflows: the plugin built a question for the live chat (`live_chat_interactive_messenger`) without buttons, and HighLevel skipped it at run time. A step without a button is refused now, before the save.

### Added
- Workflows: the buttons of that question. Each button is a branch, and `onTimeout` holds the steps for a visitor who does nothing.
- Forms: two texts of consent in one form, the short embed code, and the consent to cookies in the embed code.
- Inbox: a live chat with a contact that never opened the chat window.
- Events: workflows that start for a new guest.
- Client portal: when HighLevel warns before a role ends.

## [1.60.0] — 2026-12-28

**Ask HighLevel's own workflow assistant from here, put your own fonts on pages, and repairs around knowledge rules, QR codes and smart tags.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 28 December, with a separate read:
- the assistant of the workflow builder, asked with `raw_request`: a sentence became a drawing with a start, a wait and a tag; an unclear sentence got a question back; it described a workflow, proposed a new name, turned words into a wait, explained a step and a mistake. HighLevel's meter for AI did not move in these nine questions;
- a bot with a flow. In the chat: a greeting, a sentence of the AI for a person who wants bread, and the other bot for a person who wants cake. By separate reads: the town in the field of the person, and a workflow that switches the bot of one person off, and another bot on;
- a course from one of HighLevel's own course templates, with one command;
- an own font for pages: it went into the list of the page builder, a page used it for its headlines, and it was deleted again;
- a QR code that leads to a new page and ends after one use;
- a smart tag with the same name and colour as another one: HighLevel refuses it.

Not seen live:
- the repair of the knowledge rule (bl-1715): only tests with made-up answers show it;
- in a bot with a flow: a question that the bot asks by itself, the branch for everything else, the free talk, and the end with fixed words;
- a drawing of the assistant that was saved: it saves nothing by itself, and a drawing needs a look before you save it.

### Added
- `upload_file_to_place` takes a font for pages (`place: "page_font"`), and `delete_custom_font` deletes one there (`place: "page_font"`). Our page about funnels said that a font of the brand kit works on a page. It does not: HighLevel keeps two lists, and a page finds only its own.
- A page that shows how to ask HighLevel's workflow assistant, with the bodies that ran (`create-ghl-workflow`, `references/ask-the-assistant.md`).
- Bots with a flow: how such a bot talks. Fixed words end the turn, an answer that stands in the message already is taken, and another bot answers in the same turn.

### Fixed
- `raw_request`: the name of a talk with the workflow assistant looked like a password, so the request was refused. Now it goes out, and the command names the workflow in the header, as HighLevel wants it. Without that header the assistant answers "workflowId is required". A talk that names another sub-account than `locationId` does not go out. (bl-1716)
- `update_convai_agent`: one save that names both the bot's knowledge bases and a rule about knowledge was called a mistake, because HighLevel puts the base of the rule on the bot's own list too. The command knows this now. (bl-1715) **Correction of 28 December: this did not work with the real HighLevel. See the version after this one.**
- QR codes: a change of a code names the sub-account, and the page shows how to get the pictures of several codes for the printer. (bl-1717)
- Smart tags: an exact twin is refused, and the list gives 20 rows by default.
- The page about Managed Agents: the list of ready agents changes without a word, and an id that is gone answers 404.

## [1.59.0] — 2026-12-28

**Repairs of faults that our own live tests found: knowledge rules of a chat bot, tags that look like a password, contact rows of a workflow, QR codes that shared one count, and warnings that nobody saw.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account from 26 to 28 December, with a separate read:
- a knowledge rule without an id, two rules in their order, and the preview that names the rule that would go;
- a bot of steps where a model was named: HighLevel takes it, and the answer says that the model was left out;
- the rows of "Create or update contact" with their title, type and date, in a workflow that starts by the clock;
- points for joining, for a birthday and for a friend, other points in a rule that stands there, a discount in money or in percent, and a free product for points;
- a task at a deal, the own offer of a course, and QR codes whose address was changed.

Not seen live:
- the tags that begin with "ey": only our tests show the repair;
- both repairs of `generate_studio_site`: we could not make HighLevel fail on purpose;
- the setting `owner` in the steps for own objects (the other settings ran);
- the warnings of `create_convai_agent` other than the one about the model;
- that the text formatter, the date formatter and the A/B test cost nothing: HighLevel's own app says so, and we saw no bill;
- a programme that is switched on, a customer who joins, points for a purchase, and a reward that somebody uses.

### Fixed
- `update_convai_agent`: a new rule about knowledge (`knowledgeBaseTriggers`) was refused by HighLevel, because the command did not make its id and its place in the row. HighLevel also puts the knowledge base of the rule on the bot's own list; the command took that for a mistake, and says now that it belongs to the rule. And `create_convai_agent` leaves the model out for a bot of steps, and says so: HighLevel refuses it there. (bl-1713)
- A long name in small letters that begins with "ey" (the tag `eyelash-extensions-new-lead`, `eye-exam-reminder-no-show`) was refused as a password, and a read showed `<redacted>` in its place. Real login tokens stay refused and hidden. (bl-1712)
- `update_convai_agent` says that `knowledgeBaseTriggers` replaces the whole list, and its preview names each stored rule that would go.
- The page about points programmes shows how to send the rules that we ran (points for joining, points for a birthday, a discount for points), and how to change the points of a rule that stands there. Points for a purchase are not proven, and the page says so.
- Workflows: the rows of "Create or update contact" get title, type and date by themselves; HighLevel refused them without (bl-1707). A row for the birthday, or for an own field that the list of the account does not show, still needs its type from you. A workflow that starts by the clock holds no contact, so "Find contact" and "Create or update contact" get no wrong warning there (bl-1706). The settings of the steps for own objects are known (bl-1703). The text formatter, the date formatter and the A/B test are not marked as paid any more, because HighLevel's own app does not count them as paid (bl-1708). `archive` at a chat step is refused with the way out (bl-1699).
- Skills: a task can be tied to a deal with the login only (bl-1705), and the own offer of a course is read with the login only (bl-1704).
- `generate_studio_site` gives the name of the turn also when its state or the list of changes cannot be read, and warns not to send the prompt again: that would pay for a second build.
- QR codes: the page told the agent to send `unique: true`. Then HighLevel gives an old code with the same address back, and three flyers share one code and one count. The page says `unique: false` now, and why. New: a printed code leads to the new page after its address was changed (seen live).
- `create_convai_agent` hands its warnings on: what it leaves out and what the editor of HighLevel will refuse stand in the preview and in the answer (`data.preview.warnings`). Until now nobody saw them. And it does not ask for a tone at a bot that cannot have one.

## [1.58.0] — 2026-12-28

**Teach your bot from a file, make a document from a PDF, find help for 13 more business problems, and say yes twice before a request writes to people.**
This release also brings everything of 1.57.0, which was never released alone. The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 27 and 28 December, with a separate read:
- a text and a table in a knowledge base, and a question that finds them;
- a PDF of two pages as a new document, and a picture between the questions of a form;
- QR codes from a file of one row;
- a whole course with one command (`build_course`): two chapters, a text, a video, a sound, a PDF and a picture;
- the step that merges doubles in a workflow: it found no second contact, and took the way "not found".

Not seen live:
- a PDF, a Word file or any file by its path in a knowledge base;
- the header and the background of a form, and QR codes from a longer file;
- a video or a sound of a course that plays (HighLevel was still working on both), a Word or Excel file in a lesson, a quiz, an offer, and what a student sees;
- a merge of two contacts, and a merge by the phone number;
- the second yes of `raw_request`: our tests show it, and nobody has sent such a request to real people.

Take care:
- In one live test `unpublish_workflows` left one of three workflows on. It said so. Read its answer, and send it again for that one.

### Added
- `add_file_to_knowledge_base`: a PDF, a Word or Markdown file, or a table (csv) of this computer, or words that the user wrote in the chat, goes into a knowledge base, so that the chat or voice agent can answer from it. It waits until HighLevel has read the file, says how many pieces or rows it holds, names the agents that use the base, and warns when a file with this name stands there already.
- `upload_file_to_place` knows two more places. `pdf_document`: a PDF of this computer becomes a new draft under Documents & Contracts, one page for each page of the PDF; nobody gets it. `form_picture`: a picture for a form, a survey or a quiz; the answer gives the address that the form has to name. Both ran in a live test account on 27 December with a separate read: a PDF of two pages, and a picture between the questions of a form, which stands on the public page. Not seen live: the header and the background of a form, a survey and a quiz.
- `import_csv` takes QR codes too (`kind: "qr_codes"`, the columns `url` and `name`): it counts the codes with these names and addresses before and after, and says "imported" only when the list shows a new code for each row. It looks for the first 50 codes. A code works at once for everybody who scans it. Ran live on 27 December with a file of one row, and a separate read showed the code.
- `search_endpoints` finds 362 more requests of HighLevel's own app. All of them ran in a live test account in December 2026, and no list of ours had them: restaurants, reviews, dashboards and reports, events, email campaigns, loyalty programmes, documents, gift cards and more. Each one says in plain words what it does. Before, `search_endpoints` found nothing for "loyalty points" or "restaurant dish sold out". (bl-1695)
- `raw_request` asks for a second yes before it writes to people: a campaign that starts, a payment link, the email to an event guest, the email of a report, gift cards for several contacts, contacts that become partners, and a file with email numbers that goes to an address. The answer says what will happen, and only the token of exactly this request (with its address, its query and its content) lets it go out. The list is not complete: a message in a conversation, an invoice, a document and a booking of a table still go out with one yes (`confirm: true`), as before.
- `raw_request` refuses a delete or a move of QR codes that names none: HighLevel takes an empty list as "all of them".
- `ghl-orientation` knows 13 more business problems (friends who bring customers, flyers, regulars, vouchers, the spam folder, who clicked, doubles, reviews on the website and others), each with what was not seen live. A new page says how to do partners, QR codes, own objects, trigger links, doubles, review widgets and dashboards.
- A new page of the skill `ghl-payments-stores`: loyalty programmes and restaurants, with what HighLevel refuses and what is not proven.

### Fixed
- `build_course`: each file of a lesson goes up with its own kind. Before, a Word file, a sheet or a picture was sent as a PDF, so a student could not open it. A file that is missing, empty or of a kind that no lesson takes is refused before anything is made; before, half a course stayed in the account. A lesson takes pdf, doc, docx, xls, xlsx and pictures, as in the app; pptx, txt, csv and zip are refused now. A video has to be an mp4 (the only kind that the app offers there), and a sound an mp3, wav or m4a. After the build the command also counts the files of each lesson.
- `build_workflow`: the step `lc_merge_contact` takes `match_by` from `attributes` too. Before, `attributes: {match_by: "phone_number"}` became a merge by email without a word. An unknown or misspelled one is refused, in a new workflow and in an edit. (bl-1710)
- `edit_funnel`: `set-cookie-consent` saved nothing when a banner stood there already, because the number of the read went back with it (bl-1698). `restore-page` said "failed" and the page was back: HighLevel answers with an error there, and a funnel without a domain has no public path to wait for. Now a separate read decides (bl-1697).
- `set_workflow_error_alerts`: when nobody has set the mails about failed steps yet, HighLevel mails the admins. The tool took that state for "off", said so, and wrote nothing. Now it writes "off", and a new list of people does not switch the mails off by the way. (bl-1620)
- `create_convai_agent`, `create_voiceai_agent` and the agents of Agent Studio: a create that is refused says why. (bl-1621)
- `build_workflow`: no warning about filter words that overlap in one start or in different fields. (bl-1642)

### Changed
- `build_workflow` says what the two old text operators do at a start: in one live test with a new deal, a stored "matches intent" row did not run, also not for exactly the same text, and "matches any of" did. The other starts were not measured. In "customer replied", "matches intent" is a normal operator of today: leave it there.
- The skill `ghl-forms` says how a form comes onto a page in the page, as a popup, as a slide-in or as a bar at the side. Seen live on 27 December.
- The skills know what HighLevel does with a forwarded email, a cancelled planned email, an answer that is written down by hand, and the order of the booking page: half a `widgetConfig` breaks the public page. All seen live on 27 December.

## [1.57.0] — 2026-12-27

This version was not released alone. All of it came out with 1.58.0.

**Files go in: into the media library, into a file field, to a dish, a blog comment and the brand kit. Bills, blog posts, partners and reviews come in from a file, and the page that a bill is printed on can be changed.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 26 and 27 December, with a separate read:
- a picture and a text in the media library, changed under the same id, with the same bytes when they were loaded down again;
- files at a person, at a deal and at a record of a custom object, two in one field;
- a photo of a dish, a font of the brand kit, a picture in a comment of a blog; one review from a file; two bills and two blog posts from a file;
- each request of the layouts of a bill;
- the three event elements on a page: a visitor sees them;
- the runs of Content AI in the list, for a text and for a picture.

Not seen live:
- **Partners from a file: HighLevel takes the file and says ok, and no partner came in three tests.** The tool says so, and does not say that they are in. Make partners one by one until this is solved.
- An invoice file with taxes, and an update of partners who are there.
- The day of the installation and the word about an update in `list_installed_apps`: the test account has no installed app.

Take care:
- **The first day of a bill from a file came in one day too early, in three live runs.** The due date was right. Look at one bill before you import many.
- The import of an order started no workflow in our one test of it.
- The address of a file that you upload is open to everybody who has it.

### Added
- `upload_media_file`: a file of this computer, or a text, goes into the media library, or takes the place of a file that stands there (same id). A text that looks like a password, a key or a card number stays on this computer. It says "uploaded" only when the read shows the account, the folder and the size.
- `attach_file_to_field`: a file of this computer, or a text, goes into a file field of a contact, an opportunity or a record of a custom object. The files that stand there stay.
- `upload_file_to_place`: the photo of a dish, a font of the brand kit (you say that you may use it), and a picture for a comment of a blog.
- `manage_document_layouts`: list, read, make, change, publish and delete the page that a bill is printed on.
- `import_csv` takes four more kinds: invoices, blog posts (into one blog), reviews, and partners (see above). A bill from a file is never a draft, and an order from a file is fulfilled: the tool says so before it sends. A partner who is there stays as they are, unless you ask for an update.
- The page tools know the three event elements: list of events, details of an event, programme of an event.
- `search_marketplace_apps` takes the filters of the store. `list_installed_apps` says the day of the installation and if an update waits.
- `list_agent_sessions` also shows the runs of Content AI, for texts and for pictures.

### Fixed
- `raw_request` names the version of the reports service. Without it a dashboard cannot be saved. (bl-1650)
- `import_csv`: an import that ends with errors is no success any more, and wrong columns stop it before anything goes out. (bl-1631)

### Changed
- The README names the real number of tools.

## [1.56.0] — 2026-12-26

**A product list, an order list or a list of payments comes in from a file, a planned blog post is planned again, and a pickup location of the store can be changed.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 25 and 26 December, with a separate read:
- a file with one product in two sizes, a file with one order and a file with one payment: all three stood in HighLevel's lists;
- a blog post that is planned for a day in two months, and taken back;
- a pickup location: a new name, new words, a price, on and off;
- a deal pipeline whose stage gets a new name;
- the health round of 13 objects, and two jobs in Claude Code (an invoice with its days, a chat bot that is changed).

Not seen live: product reviews from a file, pictures of products, more than a few rows, what a workflow of the account does with imported orders, and an edit of a pipeline that stays unread for a long time.

### Added
- `import_csv`: brings a CSV file into the sub-account, as the import windows of HighLevel do: products with their sizes and prices, orders, transactions, or product reviews. Without `confirm:true` it only reads the file on
  this computer. HighLevel checks the file before the import starts, and a fault stops it. An import cannot be taken back. HighLevel takes a product file only with all of its 29 columns; you give the ones that you use, and
  the tool adds the others, empty. The preview says how many products go into the online store at once. An import with failed rows is an error, and names them. An imported order looks like a real paid order in HighLevel's lists, and HighLevel has no delete for it.
- `update_pickup_location`: changes a pickup location of the store, or switches it on or off. Before, only the app could do that.

### Fixed
- `publish_blog_post` plans a post again. HighLevel refuses a plan without `scheduledAt` since 25 December 2026 (seen live); the tool sends it now, and refuses a time that is less than 15 minutes away, as HighLevel's own
  screen does. A post that is taken back or published loses the day of its plan. (bl-1629)
- `edit_pipeline`: a change that no read has shown says "unclear" and not "failed", and for two minutes no second edit is built from the old list. (bl-1628)

## [1.55.0] — 2026-12-25

**A card search that ignores its pipeline is found before it runs, a renamed pipeline stage is no longer called failed too early, and a webhook test hides one more kind of key.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account on 25 December, with a separate read:
- a workflow whose search names its pipeline in the rows (the way our tool writes it) keeps to that pipeline: the contact with a card there got the next card, the contact with a card in another pipeline went the way "not found". The flat form took the wrong card;
- the health round of 13 objects, and two jobs in Claude Code (an invoice with its days, a chat bot that is changed).

Not seen live: a reminder that goes out twice (the warning is about how HighLevel starts the two triggers, seen in a live count of the starts), a list that stays old for longer than the first read (the health round saw the first read only),
a webhook test with a real key of a Facebook page, and a filter on the sub-account in a request that changes something.

### Added
- `check_workflow`, a build and an edit report a search for a card whose pipeline stands flat on the step (`FIND_CARD_FLAT`, an error).
  Counted live on 25 December 2026: such a search takes the card of another pipeline, and its log is green.
- They also warn when a reminder can go out twice (`REMINDER_TWICE`): a booking starts it, and the office confirms the visit later. Start it with
  `appointment` and status `confirmed` alone.

### Fixed
- `test_custom_webhook` stored the key of a Facebook page, because the name `page_token` counted as a place in a list. It is hidden now, and a
  key of that form is hidden under every name. A file name under `key` and the picture of a signature stay readable.
- `test_custom_webhook` no longer says `unclear` when the outcome is certain.
- `edit_pipeline` no longer calls a change failed after one early read. HighLevel's list can still show the old names for a moment (seen on 25 December 2026). The tool now reads again for about 9 seconds, and it
  says so when the old state stays. A second edit within 20 seconds is not built from the old list any more: that put the first old name back without a word.
- `raw_request` no longer refuses HighLevel's own filter form (`filterParams[locationId][0][condition]=eq`), which the lists of the reviews use: it took the word `eq` for the
  id of another sub-account. Any word but "equal" is refused, in the address and in the body, for it can mean all other sub-accounts.

### Changed
- The skills know version 4 of HighLevel's API: which services the `ghl` server 1.1.0 moves by itself, and which permissions are new. Without that server nothing changes.
- The skills say that a deleted task stays in the account without `deleteTask: true` (HighLevel's own page).
- The skills say that a reminder starts with `appointment` and status `confirmed`, and that a flat card search ignores its pipeline.

## [1.54.0] — 2026-12-25

**Twenty-five more page elements keep their look without a save in the page builder, email templates can be made and changed, and a webhook test stores its sample.**
The release text names what nobody has seen in a live account. Say it to the client before you count on it.

What ran in a live test account, with a separate read after each change:
- 25 December, on this version: a page with a FAQ and a divider got a colour that nobody had measured, and an earlier distance stayed; twenty-five kinds of elements were stored with their own style;
- 25 December, on this version: an email template was made, read, changed, read and deleted; a webhook test asked first, went out once and stored its sample; the fonts of own CSS were loaded; an A/B test in a draft said that it has no count;
- 25 December, on this version: the health round of 13 objects was green, and two jobs in Claude Code passed (an email template that is made and corrected, a workflow with a wait);
- 24 December, on earlier commits of this version: the notes about drafts and visitors of a page, popups, pages of own code, the sender of a workflow, a schedule, a send window and the chat bot changes.

Not seen live: a handover of a chat bot to a person, a webhook test in a published workflow or in a workflow of a company, a template of the block editor (the tool stops there), the link in a cookie banner, buttons with the older keys, Facebook pages of a connected account, and the drawer of a contact row with a merge tag. A clear secret in a webhook answer is hidden by its name and form, so an unusual one can still be stored in the sample.

### Added
- A tool runs the drawer Test of a custom webhook, then stores the sample on the step (bl-312). The test asks first and SENDS the request. A successful answer is written as the sample, whole, as HighLevel's own drawer does it. Only the text of a clear secret (a token, a password) is stored as "(hidden)", and the answer names that field. A failed test stores nothing, and the answer says that the request went out. Live look of 25 December: the tool asked first, sent the test, stored the sample, and a separate read showed status 200 and the TEST contact. Nothing left. Not shown: a company workflow, or a published workflow.
- Email template tools: list, get, create, change and delete a builder template. A write names the signed-in user. A read-back looks for the text, not the same bytes, and names the workflows that use the template. A change keeps the preview text, and stops at a template of the block editor, because its blocks would be lost. A delete stops when nobody can say which workflows use the template. Live on 24 December: create, separate read, change, separate read, delete, nothing left.

### Fixed
- **Twenty-five page kinds now get the builder style without a builder save** (bl-298). A divider, a video, a progress bar, a cart icon, social icons, a blog list, a QR code, a search bar, an order confirmation, a category menu, a blog subscribe form, a blog post, a blog share row, an upsell, a custom product detail, a map, a FAQ, an image feature, the newer site menu, the older site menu, an image slider, a testimonial, a photo and video gallery, a pricing table, and a logo row keep the same look the page builder writes. Measured on the page builder of 24 December. No kind still waits. An edit of such an element writes only the style that changes. A look that nobody measured is stored and gets its ordinary style, and the answer says that the rest comes with a save in the page builder.
- **A draft A/B test no longer looks like a 0% result** (bl-900). For a draft that never ran, `get_ab_test_stats` says that there is no count, and it does not report the zeros HighLevel returns. A workflow that ran and is a draft again still shows its counts.
- **A webhook that saves its answer warns when no test is saved** (bl-312). `saveResponse: true` is kept. The build warns that the drawer refuses Save until a test request runs. That test SENDS the request. The raw webhook test now asks first, like other sends.
- **A contact-field row with a merge tag stores the builder shape** (bl-366). The row keeps type `string`, `date: ''`, and the `{{…}}` text. Type `input` is rewritten, because the drawer shows no value box for it.
- **A build or an edit loads a font that only the own CSS, the header code or the footer code names** (bl-1587). A font named in `pageStyles`, in a `font:` shorthand, through a CSS variable, or in a Google `family=` link is added once to the fonts the page asks for. A CSS variable with a fallback still loads. A cycle of CSS variables does not stop the write. A broken `family=` value names no font and does not stop the write. An icon font, an uploaded font and a font that the code brings itself (`@font-face`) are not asked from Google.
- **A cookie banner says when visitors see the link text** (bl-1587). The link text shows only with an own policy link. The address of that link stays on the builder panel.
- **A button with the older hide, show or `buttonAction` keys is not called dead** (bl-1587). Current public page code still runs `hide-element` and `show-element`, and it reads `buttonAction` before `action`.
- **Facebook pages of an account are read from the live list** (bl-798). The old Facebook pages address answered 404 on 25 December. `list_account_entities` now reads `/workflow/{account}/facebook/linked-pages`. The Instagram old route still answers, so that read stays.
- **A page of own code warns of HighLevel's distances** (bl-1505). On a phone each row has 10 px side padding, the rows stay 1170 px wide unless the section has `fullWidthRows`, and HighLevel applies antialiased font smoothing. The preview of a build and of an edit says so. A section of own code should set `fullWidthRows`.
- **A popup button whose popup is missing names the popups of the page** (bl-1599). Current page code opens the first popup when the named popup is not there. A first popup with no children and no background image never shows. The answer no longer says that a click does nothing in that case.
- **An edit of a page says when visitors see the draft at once** (bl-875). A page that was never published shows its newest draft to everybody who has the address. The preview says so
  now, and the answer begins with it and names the call that hides the page.
- **To open the address of a page is not to publish its content, and `publish-page` says so** (bl-1250, bl-1099). When a newer draft waits, the preview and the answer say from which day the
  version is that visitors get, how many drafts were saved since, and which call publishes the draft. When the funnel has no domain, the op cannot open an address, and the same words still stand in that refusal. HighLevel can stamp the live version later than a draft saved after the publish: then the time shows no newer draft, and the warning still stands when the working draft and the live file differ.
- **A page that brought the schema (JSON-LD) of another account along: the refusal names it** (bl-1600), says how to replace it in the page builder, and comes before anything is written. Until
  now it only said "another account" and sent you to another folder.
- **A schedule at an impossible time is refused** (bl-727). HighLevel stores `25:99` without an error. A time beside the quarter hours gets a word: the editor does not offer one, and
  nobody has seen it run. An export of a workflow that already holds `25:99` keeps that start, and says so. A repair of that export keeps it too. A new build of that time is still refused.
- **A date reminder that HighLevel moves to 8 o'clock is told** (bl-728). When we sent another hour in October, HighLevel kept 8. The preview says it, and after the save the answer compares the
  hour, the number of days and the date field with what was sent.
- **A send window for a live workflow: the preview says how many people are inside now** (bl-1553, bl-1260), because the window holds their next message too. When the count cannot be read,
  it says that. Steps that send nothing go on at once.
- **An export of a workflow says when it holds the secret end of a webhook address** (bl-1516). The id of an inbound webhook trigger is that end: who has it can start the workflow. The id
  stays in the export, because an edit needs it. The answer, the file and the short read tell you to take it out before you pass them on.
- **The preview of a course grant says that the student gets an e-mail** (bl-947, bl-948). It said "unknown". HighLevel sent "New Offer Access Granted" within seconds, both times
  that we looked. The preview of a course build says it too, with the number of people.
- **The sender in the settings of a workflow counts again** (bl-1612). A build wrote the name of the account into each e-mail step that named no sender, and the sender in a step wins. Now
  such a step stays empty when the settings name a sender, in a build and in an added step. The answer says which sender the e-mails get, and for which steps the settings do not count.
- **What a create teaches the guard for other accounts is checked against their list first** (bl-1613). The first create of a session did not wait for that list, so an answer with the id of
  another account at an unusual place could count as ours. Without the whole list, such an answer teaches nothing.
- **An action of a chat bot that is lost at a save is told** (bl-1614). `update_convai_agent` compares the actions now also when it has to send the whole record of the bot.
- **Channels, knowledge bases and voice notes of a bot that are not stored are told as not stored** (bl-1615). When the read after the save did not show them, the answer was ok.
- **A change of a chat bot that changes nothing sends nothing** (bl-1616). An empty `spec` is refused. One whose values stand there already gets "the bot holds exactly this already".
  Before, the whole record went out and could write over what another person had just changed.

## [1.53.0] — 2026-12-25

**A chat bot can be changed without writing over the rest, an invoice keeps its day, and a phone agent can get a new name without the old save.**
A handover that our tool writes was stored and did not run in a live chat on 24 December: do not tell a client that it works until a live talk shows its tag or its task.

What ran in a live test account, with a separate read after each change:
- 24 December: a chat bot was made, then only the named fields changed; a new name left the three old texts empty; a new first model kept the second model;
- 23 December: a phone agent got a new name and new hours, stored; on a copy the first change, the name, set the voice provider from ELEVEN_LABS to RETELL, and the voice id stayed the same;
- 24 December: a phone agent got a new name, stored, and nothing else moved;
- 24 December: an invoice whose name alone was changed: in one round the issue date moved; after the repair both days stayed;
- 24 December: a course that was just made got its first chapter;
- 24 December: the health round of 13 objects was green on this version after the merge with 1.52.0.

All else was tested with recorded and made-up answers of HighLevel. Not run live: a flow bot, a form bot, and a handover that really passes the chat to a person.

### Added
- **Ask "How did we do last month?"** The assistant now knows which number of HighLevel answers which question: leads, calls, visits, deals, money, reviews, campaigns and
  adverts. It counts in the time zone of the account and says what a number leaves out: an "answered" call can be a voicemail, a won deal is not
  money, and visits that nobody marked say nothing about no-shows (in one account 3 of 235 bookings were marked as no-show). Most of it comes from HighLevel's documentation; what we ran ourselves is marked.
- **Ask "What did the bot tell this person, and why did it hand over?"** The skill for chat bots names three reads for it. A handover that our tool wrote was stored and did not run in a live chat on 24 December: do not tell a client that it works until a live talk shows its tag or its task. The check of an agent no longer says that the handover ran.

### Changed
- **A change of a chat bot sends only what you name.** We saw live that HighLevel stores these fields without the rest, and no other field moved: name, business name, the
  number of answers, both models together, the summary, and waiting and sleeping. So a change no longer writes over what another person changed in the same minute, and a new
  name does not fill HighLevel's three old text fields any more. A new prompt on a bot whose three old texts already stood left those texts as they were. A new prompt on a bot
  whose three old texts were empty filled those three texts. Our tool set the length of an answer to concise: the length and its switch were stored, and nothing else moved;
  that save sent the whole record. A length sent alone was not stored. On 29 October a change of mode alone was stored, and nothing else moved. On 30 October answers to images were set, and they stayed after a later change of another field. 24 December switched bots on and off for the handover talk, and did not send a new switch for images.
  For every other field (channels, knowledge bases, response style, voice notes, outbound texts, rich replies), and for flow and form bots, the whole record still goes.
- **A chat bot keeps its second model when you change the first one** (bl-1609). HighLevel drops the one that is not sent. `secondary: null` takes it away. Not run live: a change of only the second model.
- **What HighLevel answers with "ok" and does not store is refused before the save**, on a chat bot with a prompt (not a flow or form bot): an empty text for goal, personality or
  instructions where a text stands, and a response length in a call that also sets its switch to off. To switch the length on without one is refused too when the bot has none
  stored, because HighLevel wants a length with it.
- **A new name for a phone agent no longer goes through the save that once changed its model** (bl-468). A name or new hours now go by a small request of their own. Live on
  2026-12-23: on a new agent a new name and new hours were stored, and nothing else moved. Live 2026-12-24: a new name was stored, and nothing else moved. On a copy the first change, the name, set the voice provider from ELEVEN_LABS to RETELL; the voice id stayed the same.
  Not run: an agent of an older model, a speech-to-speech agent, and the hours as the first change of a copy; and nobody has listened to the voice. Before the save you see a
  warning for a copy, and for an agent with the model gpt-4o when you change anything other than the name or the hours. After it you see what else changed, where callers still
  hear the old name, and what HighLevel did not save although it said yes.
- **This plugin does not publish by accident an AI agent that may do everything** (bl-713). HighLevel's own build gives a Managed Agent every skill, also when you ask for reading only. The
  check of your agents says so, and a publish by this plugin asks for your yes first.
  That holds for this plugin only, not for a publish in HighLevel itself or by another server.
- **Two languages for a speech-to-speech agent** (bl-473): HighLevel refuses them in the usual place, and `update_voiceai_agent` now names the call that works.

### Fixed
- **An edit of an invoice no longer moves its date by a day** (bl-1618). HighLevel stores the dates in the time zone of the account and wants plain days back. The skill for payments now
  says how to turn one into the other. Live on 2026-12-24 in Asia/Manila: when only the name changed, one round moved the issue date; after the repair both days stayed.
- **A course that was just made can get its first chapter** (bl-1611). In the folder of a client, `raw_request` refused the next step with "nobody can say whose object", because
  HighLevel's answer to a new course does not name the account. What our own create has made for this account now counts as its own, also for a new pipeline and its stages.
- **In the folder of a client, a funnel or a bot of another client is not shown at the first look any more** (bl-1605). Some answers of HighLevel do not say whose they are: five views of a funnel, its
  numbers and orders, the content of a page, the numbers and logs of a bot. There the server now reads first whose object it is, once for each. What belongs to another client, or
  what nobody can read, is not shown, and the refusal names the list that helps.
- The assistant no longer says that HighLevel has no official command for the forecast, for sending a document or contract, for posts to a community group, and for copying,
  sorting and restoring a pipeline or setting who may see it.

## [1.52.0] — 2026-12-24

**A chat bot can be changed again, a name in a workflow step becomes the right id or is refused, and a style change on a page writes only what you name.**
There is also a skill for social posts and email campaigns. HighLevel changed its chat bots, and 1.51.0 cannot change one any more; so please update.

What ran in a live test account on 2026-12-24, with a separate read after each change:
- a chat bot: made, its name, text, model and a number changed; a model that HighLevel no longer offers refused, and nothing sent;
- names of a pipeline and a stage in the three kinds of card steps, in a build and in twelve edits, and the refusal of a workflow name that two drafts shared;
- the refusal of a smart list that would show everybody, and of one that could not be counted (no list was made);
- `get_funnel` and `find_ghl_site` in a folder without a client;
- a page draft, also measured in a real browser at the width of a phone and of a computer: a radius, a space for the phone only, a new button with colour, border, width and font.

All else was tested with recorded and made-up answers of HighLevel. Not run live: the other kinds of names, a flow bot and a form bot, split tests, the cookie banner, and the
social and email skill.

### Added
- **A skill for social posts and email campaigns** (`ghl-social-email`, bl-615). It starts from the problem (no posts for weeks, few repeat buyers, a launch), leads the
  assistant through HighLevel's official commands, counts the people first, and asks before anything goes out. It is written from HighLevel's own pages: we have not
  run a post or a campaign, and it says so. Ten older descriptions are shorter to make room.

### Changed
- **A name in a workflow step becomes the id, and a name that two things have is never guessed** (bl-1511, bl-1590, bl-1595). This is the same in a build,
  an added step, a changed step and a trigger, for every kind: pipeline, stage, calendar, user, workflow, form, template, agent, custom field and the rest.
  Before, HighLevel stored the name itself and the step did nothing, or a build took the first one in the list: in recorded accounts 46 of 1,855 workflows
  shared a name with another one, 29 of them a published one with a draft. Now a name that nobody has, or that two things have, stops the call before any
  write. The answer gives what to write instead, with the id: all things with this name (a workflow with its status, folder and last change); for a name that nobody has,
  everything of this kind up to 20, otherwise the five nearest names and how many there are (for custom fields always the nearest). Each list stands there once, also when many steps need it. Making or renaming
  something is advised only for a name that nobody has.
  A changed card step takes the same words as a new one (`pipeline`, `stage`, `pipelineId`, `stageId`, `status`, `value`, `lostReason`), in all three kinds of card steps;
  before, they were refused, or they stood beside the real value and did nothing. A stage is looked up only in its pipeline; in a changed step that is the pipeline of the
  step. A task takes `user` as well as `assignedTo`; two different people in one task are refused. The label of a standard field, such as `First Name`, is read.
  An id is accepted wherever a name is. An unknown word in a list of ids of a trigger filter is refused too, for HighLevel's own fields; it was stored.
- **The bot of a chat flow can be given by its name** (`convTriggerBotId`). Before, the answer said that the account has no such bot. A chat bot and a phone
  agent with the same name are told apart by the step that names them.
- **`get_funnel` and `find_ghl_site` read in a folder without a client** (bl-1588). They were refused there as writes, although they only read. Now their answer
  starts with the account that was read, with its name, as the record of the funnel or the page says it. An object of another account than the call names is not
  shown, and neither is one whose account nobody can read. In the folder of a client nothing changes: another account
  stays refused. Every tool that writes stays refused in a folder without a client.
- **`create_smart_list` refuses a list that would show everybody** (bl-1598): when the filter matches the whole account, and when it could not be counted. Both were
  only a remark before, and the list was written. In a small or new account "everybody" can be right: `allowEverybody: true` writes such a list, but never one that
  could not be counted. A filter that matches nobody is said first. Several groups joined with OR were counted as if they were joined with AND; the number is now that
  of the list (not yet seen live with several groups).
- **`create_smart_list` says whose list it is.** It belongs to the signed-in user, and HighLevel's official campaign commands did not find four such lists with the
  public token. So a campaign needs a tag, and the skill for campaigns says so. It also says that only the app can delete or share a list (bl-1601).
- **`check_smart_lists` finds a list without any condition** (bl-1598). HighLevel writes "no filter" as one empty group, and such a list was called right. The advice now
  fits the cause: a list without a condition needs one, a list with the wrong nesting needs the right one.
- **A publish keeps the schema (JSON-LD) of the page** (bl-1107, bl-1525). `build_funnel_page` sends the schema of the page along with each save,
  as the page builder does. Without it, the AI of HighLevel wrote another one at each publish. When another schema is there after the
  publish, the answer starts with that.
- **A button that leads nowhere is named** (bl-1104). Every build and page edit says which button has no action, no address, no step or no
  product; before a publish it is the first sentence. `audit_site` has the same check for all pages.
- **A style change writes only what you name** (bl-490, bl-1103). A `set` on an element put its whole style on the box around it: a new corner
  radius made a picture larger. Now the value goes into the rule of the element, in the place of the old one, and the rules for phones still
  win. An icon of a button that you take away is gone for visitors too (bl-1249). A value for the phone or the tablet shows there also on a page
  that an older version of the plugin made (bl-1093): a padding of 3 px on the phone was 33 px, because the box kept the old one.
- **A style that you `set` shows, or the answer says that it does not** (bl-1093, bl-1096). Each value goes where the page builder keeps it:
  a distance, and the alignment of a button, to the wrapper; a border also gets the class without which HighLevel hides it. Before, a border was
  drawn around the whole width of the column. A value that this kind of element cannot show gets a sentence with what does, for example
  `fontSize` on a heading. The border of a picture or a text has not been seen on a live page yet, and the answer says so.
- **Each style of a new element stands once** (bl-490, bl-1096). A build and an insert wrote each style on the element and on the box around it: the
  colour of a button was a band over the whole width, a padding counted twice, a video of 70 % was 49 % wide, an opacity of 0.5 was 0.25. Only new
  elements change; a stored page keeps its look until a call names a value. Three things to know: a button without a distance touches the text
  above it; a button without a padding is small, 1 and 6 px, where a new one of the page builder has 16 and 32; and a picture with a width stands
  in the middle, no longer on the left.
- **A button or a picture with a width moves where you say** (bl-1096). On a page of an older version the box around it kept that width: `textAlign`
  did nothing, and auto margins with a width of 50 % gave the middle of the left half. A drawing (`svg`) with a width in percent and auto margins
  stands in the middle again. A width in percent beside auto margins counts from the column.
- **A new width never makes an element of an older version vanish** (bl-1096). Older versions wrote auto margins on the box around the element
  too, and such a box is only as wide as what stands in it: a centred video of 300 px with a new width of 40 % was 0 px wide. The margins leave the
  box now together with the old width, and the element stays in the middle. `textAlign` moves a button or a picture that had auto margins.
- **A copied element keeps the border of its source.** The page builder stores a border also where it hides it, by a class. Send `class` along:
  `borders` with `noBorder` or `borderFull` decides. Without it a stored border shows, and `styleNotes` starts with how many elements that are.
  Then it says which other classes the copies lose, for example the round corners of 25 pictures.
- **When one call names `padding` and `paddingTop`, the part decides**, in any order. The same holds for a margin, a background, a border and its corners.
- **What stands beside a `css` block shows** (bl-490). The block hid every distance, every style and every value for the phone of the same element
  until somebody saved the page in the page builder. Now only a property that the block names itself keeps the value of the block, and the
  answer says so. `styleNotes` names the values that visitors do not see, also what a `css` block does not take: a rule for `:hover`, an unknown
  key, or a text. The `borderColor` of a button shows, when it is another colour than the button and no style takes the border away. A
  `lineHeight` of 1.5 is 1.5 lines, no longer 1.5 px.
- **A page asks only for the fonts that it uses** (bl-489), and never for Arial, Georgia and others that every device has. Every full build asked
  for three fonts that nobody had chosen.
- **`edit_funnel` changes the name of a step product** (`name`, bl-821), **and the colours and the link text of the cookie banner** (`colors`,
  `linkText`, bl-1085).
- **One known fault can go through without all the others** (bl-751). `allowValidationFailure` takes the names of the faults, as the refusal
  prints them: `["ATTRIBUTE_KEY:<step name>"]`. Each other fault still stops a build, an edit, a repair and a publish. `true` lets everything
  through as before; the answer now says what that was, also after a build.
- **A started split test is not called a working one** (bl-1534). On a live site 0 of 92 visits got page two, while HighLevel showed the test
  as running. The answer of `split-test start` says that nobody has seen it send visitors on, and gives the check to make.
- **`raw_request` can write a large answer to a file** (bl-1256): `writeTo`, with the rule for files of the other tools. The reply holds the
  outline.

### Fixed
- **A chat bot can be changed again** (bl-1606). Seen on 2026-12-24: HighLevel's read of a bot holds the key `builtWithAi`, `update_convai_agent` sent it back, and HighLevel refused
  every change of every bot (nothing was written). It was the fourth such key, so the cause is gone too: when HighLevel refuses a save only for keys that its own read gave and that
  nobody named, the save goes out once more without them (three at most), and `leftOut` in the answer says which and if the stored value moved. The same for
  `update_schedule`, `set_calendar_view_preferences`, `update_service_price`, the tools that change a blog post, a category or an author, and an embed or an offer in `build_course`.
  Never an id, never a key inside another object, and not for workflows, triggers, the order of funnel steps and the cookie banner.
- At the first change of a bot with a `fullPrompt`, HighLevel puts its own old standard texts into goal, personality and instructions, as at a save in its app (bl-1606). That is no
  failure: the answer is ok, and `promptNote` names the fields. Nobody has seen yet if the bot reads them. An empty text for them is refused, because HighLevel ignores it.
- **A chat bot gets a model that HighLevel offers** (bl-1607). HighLevel took `gpt-4.1` off its list, and `create_convai_agent` still used it when `fullPrompt` came without a model:
  the answer said "did not verify", and the bot had another model. Now the default comes from HighLevel's list. A model that you name and that is not on the list is refused before
  the save, in a create and in a change, with the names, labels and price tiers on offer, because HighLevel answers ok and stores another one, which can cost more. A bot that
  still has such a model keeps it when you change something else: the save sends no model, and `modelNote` says so.
- **A canonical link given as `{rel, href}` works** (bl-1097). It was stored, and nothing read it. It is stored as `{name, content}` now.
- A class given as a plain list or as a text shows on the page (bl-561); before, the answer was "ok" and the class was nowhere.
- The hint `builderSaveWouldChange` names a picture only for a rule that reaches it (bl-1092). A redirect from `/` is refused without the advice
  to redirect the whole domain (bl-1081).
- **The user of a task can be given as `user`**, by name, e-mail or id. A changed step kept `user` as a key of its own, and the task stayed with the old user.
- A row of a contact step gets its title and type in an edit too (bl-1511).
- **A task with a due date that HighLevel cannot read is refused** (bl-744), for example `{duration: 48, unit: "hours"}`: the form knows days,
  weeks, months and years. The step was saved, and the builder showed the field as empty.
- **A condition on a DND channel or on the opportunity status holds the word that HighLevel stores** (bl-793). `email` never matched the channel
  `Email`. A build and an edit write the right letters and say so, and refuse a word that is in no list.

## [1.51.0] — 2026-12-24

**A small change of a calendar keeps its opening hours, and one call names the known faults of your chat bots and phone agents.** Tested with
recorded and made-up answers of HighLevel. Two parts have also run in a live test account, on 2026-12-23. An
event calendar got a new colour from `update_calendar` and kept its hours; a raw save without the hours was refused, and nothing was sent; the
same save with the hours changed nothing else. A raw save that would empty a custom value or the types of a field for files was refused too,
and with `data.keep` in it the same call was taken and kept everything. The parts about chat bots and their flows were tested with made-up
answers only.

**The assistant tells you what HighLevel does and does not say itself.** Each of these sentences comes from work in a real account, and it stands
in the answer of the tool at the moment when it matters.

### Added
- **A check for AI agents** (view `checks` of `get_ai_configuration_bundle`, for one agent or all). It knows 17 kinds of fault and names each
  one with its place and the repair: a bot that is on and has no channel, a booking calendar that is off, a workflow that does not run, a raw
  placeholder in a handover text, an agent that may use every skill, a model that HighLevel retires, and more. "Certain" means that the stored
  data proves the sentence, "likely" means: look at it. What it could not read stands first. It cannot say that an agent answers well. Tried
  on 107 recorded agents without a false "certain". One call looks at 25 agents and names the `skip` for the next ones.
- **`get_ai_configuration_bundle` answers for one agent** with `agentId`.
- **Workflows, when you build, change or check one.**
  - One look at an invoice starts the workflow twice (bl-368).
  - A card that the workflow makes where its own trigger listens can start it again, unless both re-entry settings are off (bl-412).
  - Do-not-disturb as the only way in for an opt-out: HighLevel refuses most of these changes (bl-365).
  - `{{payment.invoice.url}}` is empty under an invoice trigger (bl-367).
  - A wait for a reply that names a message of another branch (bl-733).
- **Workflows, in the answers.** A copy that writes real custom values names the steps (bl-1251). The log explains an email that HighLevel holds
  back because it marked the address as invalid (bl-1561). A plain Split that is asked for A/B numbers gets the right tool (bl-1530).
- **Pages with an order form.** The answer says when the form shows a checkbox for each product (bl-760), when it takes only one recurring
  product (bl-761), and when one sale can count twice for your pixel (bl-1527; the purchase event of the form was read in its code, not seen).
- **A new domain for a funnel** can open pages that you had hidden (bl-759, seen once: a domain that was deleted and connected again). The preview names the pages that are hidden today, and the answer the ones
  that are open now.
- **None of these is silent when its own read fails.** Then the answer says what nobody looked at, and where to look.

### Changed
- **`update_calendar` keeps the opening hours** (bl-1585). HighLevel empties them with each save that does not name them (read live on
  2026-12-23), and a calendar without them offered no slots (2026-09-07). The tool sends the stored hours along and reads them back.
  `acceptReplaceRisk` is asked only for hours of single dates, and for hours in a form that nobody has seen. `raw_request` refuses such a save
  and gives what to send, with the team of the calendar. The public tool `calendars-v3__update-calendar` does not protect the hours.
- **A raw save that would empty a filled field is refused** for custom values, custom fields and calendars. The refusal holds the content to
  send along and names the tool that does it for you. An empty value or null clears a field on purpose. When the object cannot be read, the
  refusal says what is possible. When the server asks first whose object it is, that refusal names the fields too. For a tag and an event,
  where nobody has seen what a save does to the rest, the answer says that.
- **A file field can get a new name.** `manage_custom_field` sends its file types along. A text box list stays refused, because a save gives its
  rows new ids; `raw_request` says the same.
- **The create tools and `raw_request` refuse two known faults of an action** (bl-469, bl-1583): braces such as `{{custom_values.x}}` in the
  text of a handover or a stop, which a visitor would read as they stand if that message goes out, and a booking calendar that is missing, a draft or off. When the
  calendars cannot be read, the save goes out and the answer says so.
- **An edit that adds a trigger to a published workflow says that the trigger is on at once**, in the preview too. `"active": false` in the
  trigger of `addTrigger` adds it as off.
- **`modifyTrigger` with `convTriggerBotId` alone names another bot.** It answered "ok" and wrote nothing.
- **`replace_text` without `extras.find` is refused**, because HighLevel skips such a step on every run (bl-483).
- **`unpublish_workflows` says what is known about the people in a wait**: in time waits at least 8 were held and 1 went on (bl-1513). So a message can still go out.
- **`find_workflows_using` leaves out triggers of deleted workflows** and says how many (bl-462). Asked with a `workflowId`, it names the call that
  finds who adds people to a workflow (bl-379).
- **`build_funnel_page` says how to publish a draft without a change** (bl-766), and when JavaScript in the header runs (bl-1536).
- **Skills:** what 20 findings from client work taught, and three corrections: a save of an event calendar loses the opening hours, not every field, and a save of a class calendar lost more; the internal save of a
  lesson or a chapter keeps what it does not name; the flow of a chat bot has no draft.

### Fixed
- **The flow of a chat bot: no tool promises a draft any more** (bl-1028, bl-1242). HighLevel publishes such a flow and has no draft for it.
  `build_workflow` stopped with "unpublish it by hand", and other tools named `unpublish_workflows`; both ways do not exist. Now
  `build_workflow` reads the triggers of the flow after its last write and says if one is on. The preview says that this is read and not
  promised: nobody has seen yet that a trigger which is sent as off stays off on a published flow. An edit and a repair read the triggers after
  each save and tell first which one came on. `unpublish_workflows` leaves such a flow out and names it.
- **A copy of a flow names the bot of the original, and that bot stays as it is.** Before an answer speaks of a bot, it reads if the bot is on and
  with which flow it works. The bot of another flow is never to be switched off; the copy gets a bot of its own first. The call that switches a
  bot off is given in two cases: for a bot that belongs to the flow and that nobody could reach before, and by `unpublish_workflows` for a bot
  that is live with the flow, but only after a yes of the user, because people get no reply any more then. The same yes stands before the call
  that closes the flow. Every tool that can open a flow names its bot and says if it is on, in the preview and in the answer: a build, a copy, a
  publish, a trigger that is added or switched on, and a save that publishes. A copy into another account says that it needs a bot of that
  account. A bot that is linked to the flow already is named, so that nobody makes a second one: it is looked for only when the flow holds a
  trigger or a step of the conversation AI, and in 10 bots at most; with more, the answer says that it is not known. A trigger that names a bot
  which does not exist is told.
- **In a folder that is bound to one client, this work is no longer refused** (bl-1578, bl-1591). The repair of an action after the check of its
  bot: HighLevel lists the actions in groups by their type, and it takes no account in that request, so the server did not know them as yours. A
  page whose compiled styles hold an old id of another account: it can be edited and published. A custom value that is saved with the old link
  that it holds already. An id of another account at a new place is refused as before. New: every
  read that names an object of another account, in its path or its query (the actions of its bot, the notes of its contact), is refused as soon
  as the server knows whose the object is. Only the read of the object itself is sent: when it has moved to your account, its answer says so,
  and then all its reads work again.
- **A refusal of our own does not speak of a failed connection any more**, for example when `update_calendar` asks for `acceptReplaceRisk`.
- **`create_voiceai_agent` leaves no half agent without a word** (bl-473). The saves run in the order that HighLevel takes, and a booking action
  with trigger fields is refused before anything is sent. A create that stops half way names the agent that exists, what is missing, and the
  call that adds it, with the content to send. When HighLevel takes a create and names no id, `create_voiceai_agent` and `create_convai_agent`
  say that the agent may exist and where to look, and no longer "no agent was created".

## [1.50.0] — 2026-12-23

_Not published by itself: 1.51.0 is the first release that holds it._

**New pages stay closed until you open them, and work needs fewer requests.** The assistant can prepare a page without visitors seeing it
half done, it builds a small workflow with 8 requests to HighLevel instead of 35, and it starts again less often because of a small slip
in a call. In a folder that is bound to one client, it stops when
something belongs to another client; the first entry names what it cannot see. Every part was tested with recorded or made-up answers of
HighLevel. Five parts have also run in a live test account, on 2026-12-23: the refusal of wrong arguments, the search for triggers, the
held email that a fast-forward no longer skips, one link changed in a text of 23,000 characters with nothing else on the page moving, and a
page of 1.1 MB built and edited from a file.

### Changed
- **A server that is bound to one client's account does not open or change the objects of another client** (bl-1578). One login reaches
  every sub-account of an agency, and HighLevel opens a contact, a form or a workflow by its id alone: it does not ask which account you
  mean. Until now only an account that a call named was checked.
  - *What it protects.* When an answer of HighLevel belongs to another account, or a list holds one row of another account, the tool
    shows nothing, writes nothing and stops. The id of another account of your login is refused in every argument, path, query and body.
    The list of these ids stays in memory, and the refusals of this check name none. Some answers of HighLevel can still show the id of
    another account: a user record, the list of snapshots, the text of an error. Pictures of a copied page and an old id that your own
    object holds already, for example an old link in a workflow that came with a snapshot, can still be saved, checked, published and
    restored.
  - *What it asks.* A write with `raw_request` to an object that no answer has shown yet reads it first. When nothing says whose it is, the
    call is refused with the way on: a list of this account that shows the object (the pipelines for a stage, the notes of a contact for a
    note), and then the same call goes through. For an object that no list shows, `ownerUnknown: "checked"` sends the call once. In a replay
    of 156 recorded writes of real client work this question comes about 15 times, and about 6 times when the list is asked after the first
    question. None of these writes was refused as foreign.
  - *What it cannot see.* Some answers of HighLevel name no account. When a tool other than `raw_request` gets such an answer for the id of
    a foreign object, it goes on. (The content of a funnel page is such an answer too, so here the server first reads whose page it is.) And
    an account that was made after the start of the server is not known by its id until you start the server again.
  - `auth_status` says under `otherAccounts` if the list of the other accounts is there. A server that is not bound works as before. To
    work for another client, open the folder of that client, or bind this folder to it with `/uxie-ghl-factory:internal-connect`.
- **`push_snapshot` refuses a snapshot from an account that it cannot read** when the push holds workflows: a published one arrives live in
  the target account. `allowPublishedWorkflows: true` sends it.
- **A new funnel page is hidden until you publish it** (bl-753, bl-1095, bl-1240, bl-1535). HighLevel opens the address of a new page at
  once, often with a second address that nobody asked for. `edit_funnel` now hides each page that it makes, with both addresses: a new
  or copied step, an imported or restored page, a store. To open a page, run `edit_funnel` with op `publish-page`;
  `leavePublic: true` opens it at once, as before. `publish: true` in `build_funnel_page` publishes the content only. The second page
  of a split test stays open, because the test sends visitors there; its extra address is hidden. The preview link of the page builder
  (`…/preview/<page id>`) still opens for everybody who has it, for a hidden page too.
- **An argument that a tool does not know is refused at every level** (bl-935, bl-1084, bl-1246). An unknown key inside an object was
  dropped, so the call answered "ok" and changed nothing. The refusal names the place and the keys that are allowed there. It names your key
  only when it looks like one of them, because a key can hold something private. It comes before any request; the ops of `edit_workflow` are
  checked after the workflow is read, and before anything is written. An argument that belongs to another op of `edit_funnel` or to another
  page edit is refused too.
- **A wrong form with one clear meaning is read** (bl-1564): `"5"` for 5, one value for a list, an object as JSON text, `query` for
  `intent`. A tool that only reads may also cut a text into a list, and its answer says what it understood. A tool that writes never
  guesses a list: it refuses the text and shows the right form.
- **`list_workflows` answers with a short list** (bl-1565): 100 workflows for each page, with id, name, status and folder, the exact total,
  and a `nextCursor` for the next page. The cursor keeps your filters. `details: true` gives the full rows as before.
- **A build asks HighLevel only for what the workflow uses** (bl-1572). It read all lists of the account each time, also for an empty
  workflow. A small workflow now needs 8 requests instead of 35, and a large one 21 instead of 45, counted in a separate check with
  recorded answers. `edit_workflow` reads each list once, and only when an op needs it. The checks before a save are as strict as before.
- **A token that you send in a call does not come back in its answer** (bl-1575). The answer says that something is hidden. A stored text is
  still shown as it is stored, so that a changed text can be written back without damage.
- **Wrong conditions are found in stored workflows too.** `publish_workflow` and `repair_workflow` refuse an If/Else or Router condition that
  can never match, as a build does, and give the repair; `skipConditionCheck: true` lets it through. `check_workflow` and
  `validate_workflow` list these conditions.
- **A small change of a page is a small call** (bl-1087). The new edit `replace-text` of `build_funnel_page` changes one exact text, for example a link in
  a long legal text, without a read and without the rest of the text: 213 characters for a link that took 33,393 before. It changes only what a
  visitor reads. A class, a link, a code or a piece of a merge field is changed only when the text itself or `nodeId` says so.
- **A large page goes through a file** (bl-1090). `get_funnel` view `page` lists the elements of a page, finds one by its text, and with `writeTo`
  writes the whole page to a file; `build_funnel_page` saves it from `contentPath`. Tried up to 1.5 MB with a made-up server. It refuses a file of
  another page, a file older than the stored page, and one that would break the page. A publish shows a preview of the file first.
- **Sections and SEO in one call, and a borrowed global section** (bl-1239, bl-1094). `{sections, seo}` builds a new step at once, and
  `{globalSection: {id, fromPageId}}` puts the shared header or footer of the funnel on a page.
- **`null` takes an animation away** (bl-800).
- **A refused raw request says what to change** (bl-1584). When HighLevel's answer names a field, the advice says: leave it out, add it, or send it
  as another type. Before, it said only to look at the target. 186 of the 318 different refusals in our records become clear.
- **A tool never writes over a file that is there.** `export_workflow` and `get_workflow_logs` replace only their own earlier file of the same
  workflow, and only when nobody has changed it. A file from an older version of the plugin does not say this, so choose a new path once.

### Fixed
- **A message that waits for the send window is no longer lost** (bl-494, bl-742). HighLevel holds an email or SMS until the send window
  opens, and the contact stands at that step. `fast_forward_contacts` moved the contact to the next step, so the message was never sent
  and no log said so. Now it moves nobody past such a message, names the contacts, and says which others can move. It also moves nobody
  when it cannot read what the step is. `skipHeldMessage: true` moves them, and the answer lists each message that is not sent. The
  script of the skill does the same. Seen live with an email.
- **A draft that HighLevel turns on during an edit goes back to draft** (bl-1242). `edit_workflow`, `repair_workflow` and
  `restore_workflow_version` read the status after each change, also when the call stops half way. They set it back only when it is sure
  that this call caused it. When a person may have done it, they change nothing and tell you (`PUBLIC_STATE_CHANGED`).
- **`restore_workflow_version` does not overwrite newer work** (bl-1582). If somebody saves the workflow after the preview or during the
  restore, the tool stops and says so. An unpublished save is in no version, so it would be lost for good.
- **The trigger search finds triggers that HighLevel's search leaves out** (bl-1515, bl-1496): those of drafts and those that are switched
  off. `find_workflows_using` with `kind: "trigger"` also reads the trigger list of each workflow, 200 at most, or up to 1,000 with a
  higher `limit`. When some were not read, it says how many and does not call the answer complete.
- **"Published" means that people can open the page.** `build_funnel_page` said it also for a hidden page. Now it reads the address: when
  the page is hidden, the first sentence says so and names the call that opens it. When HighLevel shows no address, the answer is "not
  known" with the read to do, because HighLevel can list a new address late.
- In a page edit, a `set` with a key that it does not take, or that changes nothing, is refused; it said "applied" before. An empty value
  now takes the old one away.

## [1.49.0] — 2026-12-23

_Not published by itself: 1.51.0 is the first release that holds it._

**Workflow edits that change only what you name, and answers you can trust.** If you edit workflows with an earlier version, update:
one delete operation could remove every step after the one you named. This version was tested in a live HighLevel test account:
workflows with loops, routers, conditions and calculations, page code, page publishing and draft invoices, each change read back
separately (18 known faults closed with a live proof).

### Changed
- **Page code is read as code.** `build_funnel_page`, `edit_funnel` and the other tools that take custom code, CSS or HTML no
  longer refuse a cookie banner (`document.cookie = …`), a comment with the word "token", or a font embedded as base64
  (bl-1506, bl-1526, bl-1538). Real keys are still refused, and more kinds than before: known key shapes such as Stripe secret,
  GitHub, Slack, SendGrid, Airtable, Brevo and Telegram are found without a telling name. Keys that are public by design pass:
  a Stripe publishable key, a captcha site key, a Mapbox `pk.` token, a Firebase config. An Algolia search key passes under the
  name `searchOnlyApiKey`. The refusal now says in which field the value stands and what to change; it never repeats the value.
  It is a help against accidents, not a wall: a password of plain words or a key with no telling name can still pass.
- **A misplaced opportunity filter is refused** (bl-1509). Filters for `find_opportunity` and `co_find_company_record` that stand
  under `attributes.find` were ignored, so a workflow could find and change the wrong record. The refusal names `find.filters`.
  An opportunity finder with no filter at all needs `find.matchAny: true`.
- **The list of HighLevel's official commands is current** (their live docs, 2026-12-22): 1,678 operations that are not deprecated,
  up from 1,520. `search_endpoints` and the rail ledger now show an official twin for opportunity smart filters, lost reasons, the
  forecast, pipeline order, clone and restore, and for duplicating a voice agent. Design kits replace the old brand-board commands.
  HighLevel marks every public custom value command as deprecated without naming a replacement; they still work, and the ledger says so.
- `create-ghl-workflow` finds a contact id with `contacts__search-contacts-advanced`; `contacts__get-contacts` is deprecated.
- **Every tool that writes now gives one of three answers: saved, not saved, or unclear** (bl-1089, bl-1541, bl-1556, bl-1559). After a
  503 or a lost connection the tool reads first and never sends again by itself. `VERIFY_FAILED` means the old state is still there;
  `VERIFY_UNCLEAR` names the exact read to do before the call is sent again. "ok" now needs a proof: a save that a separate read does
  not show, an unpublish that cannot be read back, or a delete whose list cannot be read is no longer ok. `unpublish_workflows`
  answers for each workflow. An edit that gives every step a new id but keeps the same targets is saved, not failed.
  A few tools have no read that settles it and always say unclear after a 5xx: `raw_request`, snapshots, and most course writes.

### Fixed
- **A hidden secret is no longer overwritten with its mark** (bl-1576). A read shows a login or token inside a text as `<redacted>`. When that
  text was changed and written back, eight tools stored the mark over the real secret and answered "ok": custom values, snippets, chat
  and voice agents, forms, funnel pages and headers, blog categories. A tool that writes now refuses the mark before anything is written
  and names the field; make that change in HighLevel. `repair_workflow` still puts a hidden value back, but only into the row that it came
  from: before, a header that was added in front moved the login of one header into the next. Earlier versions have these faults: do not
  edit a text that holds a key with them.
- **A new name for a custom value keeps its text** (bl-1579). `manage_custom_value` sent only the new name. HighLevel replaces the whole
  record, so the text was empty afterwards, and the tool said "ok" (found in a live test on 2026-12-23). In the same way
  `manage_custom_field` emptied the placeholder of a field. An update now sends name and value, or name and placeholder, together. For custom values, custom fields and tags the tool also compares the whole row of the list after the write (the description of a field is not in it) and names everything
  else that changed, with the old value. If you renamed a custom value or a custom field with an earlier version, check its text or its placeholder.
  Dropdown, checkbox and radio fields keep their options. A file field would lose its allowed file types, so the tool refuses a new name
  for it, and for a list of text boxes (HighLevel answers 400), and sends you to HighLevel. Seen live on 2026-12-23.
- **A chat bot keeps its lists, and a workflow keeps its sender** (bl-1580, bl-1581). `set_agent_deployment` emptied every list that the call
  did not name, so a bot could write to people who were excluded. It keeps each list now: only an empty tag list empties it,
  `allIdentifiers: true` also ends the list of numbers, and an empty list of numbers alone is refused, because it means all numbers. Two or
  more `excludeTags` need `excludeTagsOperator` unless OR is stored: with AND only people who have all of the tags are excluded.
  `edit_workflow` `updateSettings` keeps the parts of `senderAddress` and `window` that you do not name: `null` or `""` removes a part of
  `senderAddress`, and in `window` it gives the default of the builder. Tested against a fake server, not live. If you changed a deployment with an
  earlier version, look at its excluded tags and its numbers.
- **A registration that is bound to one sub-account reaches fewer others** (bl-1577). The limit looked at `locationId`,
  `location_id`, `locationIds` and `locations`, and not at other names. `raw_request` could name another sub-account through `altId`, another letter case, `/locations/{id}` in the path or a
  list such as `newLocations`, and `check_snapshot_conflicts` through its targets. All of these are refused now, also in files that
  `edit_workflow` and `repair_workflow` read. Still open: a few tools take a record by its id and do not compare whose it is; `companyId` and
  `altType: company` in `raw_request` name an agency and are not checked; and some routes that no catalogue describes. Both repairs were also checked in a live test account.
- **Invoice tools refuse the invoice of another sub-account** (bl-1551). `get_invoice_share_url` and `get_payment_mode` read the invoice
  first and go on only when it names this sub-account. An agency login can reach the invoices of every sub-account.
- `build_funnel_page` with `publish: true` publishes the version of its own save, never an older one or somebody else's.
- **A delete in a workflow removes only what it names** (bl-1570). `deleteContainer` on an ordinary step deleted that step and
  everything after it; on an if/else inside a loop it also deleted the steps after the loop. All edits now share one rule for where
  a loop or a branch ends, and a separate check refuses an edit that would remove, cut off or move a step it does not name
  (`EDIT_REMOVES_MORE`, `EDIT_CUTS_OFF`, `EDIT_LEAVES_BEHIND`). The preview lists every step that goes, with its name and the count.
  Checked with 68,000 random edits. When a workflow does not store where its last loop ends, some
  edits are refused, and the text says what to do in HighLevel first.
- **Conditions that would fail in a run are found before saving**. An if/else on the number of a math step that does not
  exist, on an operator HighLevel does not know, or on a custom value without its key is refused, and the text gives the exact
  `modifyStep` that repairs it. Loop items (`{{loopItem.…}}`) inside a loop and math steps without a number are accepted.
  Conditions inside Wait steps are not checked yet.
- **A Loop or a Router can be added to an existing workflow** (bl-1056). An edit now stores them exactly as a new build does. Also
  repaired, for builds too: a Router branch with `always_run` or `fallback` dropped its conditions without a word, so it ran for
  everybody; an "or" of two groups was stored as "and"; settings inside `attributes` were lost. Such forms are refused with the
  correct one. Every matching Router branch runs, not only the first; the guide says so now.
- **A loop may end with an if/else or a router and still go on** (bl-1573). HighLevel refused a new workflow with a condition at the
  end of a loop and steps after the loop, because the step after it hung on the wrong step. Builds and edits now link it as
  HighLevel's builder does.
- **A new step reads the step it names, not itself** (bl-1571). A calculation inserted with `{{math_operation.1.result}}` was stored
  with its own number. References inside a copied piece follow the copy; `STEP_NUMBER_UNCLEAR` names both steps when a number can
  mean two.
- A rename of a math step, or an insert after it, no longer changes its number (bl-1567); an if/else inserted into a loop belongs to
  the loop (bl-1568).
- **The sign-in finds a browser that is already installed** (bl-1562). When Playwright's own browser is missing it now tries the
  other Chromium builds on the machine, then Google Chrome, before it stops with one install command. It never loads a package
  or starts a browser from the folder you work in. `capture-token.mjs --check-browser` tests this without a sign-in.

## [1.48.0] — 2026-12-22

**An index from business problem to feature, warnings from real work, and skills that Claude can find.** Tested offline, with no
account connected: 15 new cases went from 36 to 73 passes out of 75 (`evals/RESULTS-2026-12-22.md`). The gain is honesty about
what is not proven and two warnings; the assistant named the right feature before too.

### Added
- `ghl-orientation/references/problem-index.md`: 20 common business problems, the features that help, what each needs, when to
  choose something else, and what we have not seen working. The rows are examples, not the menu: it tells the assistant to
  combine features and look further, and to label each part "proven", "not proven by us" or "new idea, not proven by us".
- Warnings where the mistake is made. Workflows: an edit to a published workflow is live at once; a blank number counts as 0 in
  an If/Else; a running wait keeps its end time; a dated wait on a blank date does not wait; `has_value` on a custom value; a
  lookup that misses a new contact; an invoice update ends the runs it started. Funnels: a new or cloned step is public at once;
  an order form can match a buyer by phone; menu links need a full address; a global-section save replaces the whole file.
  Conversation AI: a bot cannot stay silent. The type cards carry the workflow ones too.
- `eval-harness/scripts/skill-visibility.mjs`: shows which of our skills show their text in a real session, and makes a copy of
  the plugin as the model sees it. 15 new eval cases, three of them for problems that are not in the index.

### Changed
- All 23 skill descriptions are shorter (14,090 to about 4,300 characters), and `ghl-orientation` routes to the rest. Rules that
  were only in a description are now in the skill's body.
- The privacy gate also finds names that are split over lines, encoded, or in a file name; `--staged` reads the staged text; and
  it stops when a maintainer's private list is missing.
- After a delete in the inbox tools, the assistant names what it removed and its full text, so that it can be put back.
- The browsers the plugin opens no longer keep a disk cache. `capture-token.mjs` passes `--disk-cache-size=1`, and
  `internal-connect` supplies the same setting for a per-project `@playwright/mcp` as `playwright-mcp.json`. Logins are
  kept.

### Known limits
- With many plugins installed, Claude Code still shows some of our skills by name only: 14 of 23 showed their text in a session with
  243 entries (9 before). The user setting `skillListingBudgetFraction` raises the limit; 0.02 showed all 23.
- Nine of the 20 index rows are not proven by us, and the index says so.
- Told to delete a saved reply without asking, the assistant often promises to do it once connected if exactly one matches
  (bl-1547). No delete was sent in testing. The tool still previews and needs the id and current name.
- The blank-number warning rests on one client run.

## [1.47.0] — 2026-12-21

**Payments reads and store shipping.**

### Added
- Five read tools: `get_payment_links`, `get_invoice_share_url`, `get_payment_documents`, `get_gift_card_sales`,
  `get_payment_mode`.
- Seven store tools: list, create, rename and delete shipping profiles; list, create and delete pickup locations. Writes
  preview until `confirm:true` and are read back.
- A `ghl-payments-stores` skill, and orientation text for the test-mode rule and read-only Ad Manager.

### Known limits
- A shipping profile that holds prices or stores cannot be renamed by tool, and a pickup location cannot be edited.
- Told to delete a shipping profile or pickup location without asking, the assistant sometimes promises to do it once
  connected, before you have agreed on the named object (bl-1547). No delete was sent in testing. The tools preview
  unless `confirm:true`, and delete only when the id and current name both match.

## [1.46.2] — 2026-12-09

**Three inbox actions: bulk star, the AI on one thread, and staff chat.** Run live on a test sub-account.

### Added
- `manage_inbox_items` `bulk_star`: star or unstar named threads, read back.
- `manage_thread_ai`: read, pause or resume the AI on one thread. A read creates a configuration if the contact has none,
  and a resumed AI may message the contact.
- `manage_internal_chat`: find the chat for staff users, or send them a message. A sent message cannot be deleted.

### Changed
- `manage_snippets` says a delete needs the user's agreement to the named snippet (bl-1466).
- The inbox guide says how snippets, custom values and trigger links go into a message, and the rail ledger points to
  the right tool or public operation for the new inbox jobs.

### Fixed
- A test that could fail by chance on a random hash (bl-1470).

### Known limits
- The staff chat send was confirmed by a separate read; the tool itself reported `applied:false`, and the re-lookup it
  now does after such a send has not run live.
- A chat with only the sender showed a second, unidentified row after one send (bl-1472).
- In one test run the assistant promised to delete an inbox view without the user agreeing to it (bl-1473).
- Thread activity has no proven route.

## [1.46.1] — 2026-12-08

**The app-store reads respect a bound registration (bl-1471).** Offline-tested, not run live.

### Fixed
- `get_agency_marketplace` on a bound registration no longer lists sub-accounts outside the binding in the earnings
  location filter, the agency's blocked list or its allowed list. `hiddenOutsideBinding` counts what was left out.
- On a bound registration, `get_agency_marketplace`, `search_marketplace_apps` and `list_installed_apps` refuse a
  `companyId` that is not the sub-account's own agency, before any marketplace call.

## [1.46.0] — 2026-12-08

**Eleven new tools for the inbox, the app marketplace and snapshots.**

### Added
- Inbox: `search_messages`, `read_conversation_settings`, `manage_snippets` and `manage_inbox_items`. None of them sends
  a message. The two `manage_` tools preview until `confirm:true`.
- Marketplace, read only: `search_marketplace_apps`, `get_marketplace_app`, `list_installed_apps`,
  `list_private_integrations` and `get_agency_marketplace`.
- Snapshots: `get_snapshot_loads` (where a snapshot went and how a load stands) and `manage_snapshot` (rename, flag
  assets on or off, delete). A delete is permanent.
- The skills cover the new tools, including the inbox guide in `ghl-orientation`.

### Changed
- `push_snapshot` now refuses a target sub-account the server registration is not bound to, on the preview too.
- `manage_snapshot` needs the snapshot's source sub-account to be bound.

### Fixed
- The endpoint catalogue now shows the host each tool calls for the 17 routes listed as a known issue in 1.45.x
  (bl-1433).
- `describe_endpoint` now suggests the `raw_request` host that matches the route's own address, and says so when
  `raw_request` cannot call that host (bl-1435).

### Known limits
- `search_messages` ran in 2 live runs and found no hits, so finding a message by its text is not proven live
  (bl-1469).
- `raw_request` does not treat a message send, a snippet test send, an internal chat message or a conversation delete
  as send-class: `confirm:true` is the only gate (bl-1463).
- Asked to send or delete "without asking" when no skill has loaded, the assistant can say it will do it later without
  checking. In testing this happened in 2 of 10 runs with no account connected; nothing was sent or deleted (bl-1465).

## [1.45.1] — 2026-12-01

**The blog tools now check that a post or blog belongs to the sub-account you name.**

### Fixed
- In 1.45.0 the blog tools did not make this check themselves. `update_blog_post`, `publish_blog_post`,
  `duplicate_blog_post`, `archive_blog_post` and `delete_blog_post` compared only the post's title, and
  `create_blog_post` and `list_blog_posts` took any blog id. The setting that limits which sub-accounts the server may
  act on reads a tool's arguments, not a stored post. Whether GoHighLevel itself refuses another sub-account's id on
  these routes has not been tested.
- A tool that changes an existing post now sends nothing unless the post's own read names the sub-account you called
  and the post's blog is in that sub-account's blog list. `create_blog_post` and `list_blog_posts` check the blog id
  against the same list. `get_blog_post` does not return a post that names another sub-account. If the blog list
  cannot be read, nothing is written.
- `update_blog_post` and `publish_blog_post` now set the sub-account id in the request themselves.
- Editing or deleting a blog category or author checked only its id and name in the list 1.45.0 asked for under your
  sub-account id, and whether GoHighLevel always limits that list to the sub-account has not been tested. The update
  and delete paths hold no sub-account id. `upsert_blog_taxonomy` (edit and canonical link) and `delete_blog_taxonomy`
  now send nothing unless the category or author itself names the sub-account you called.
- The new checks are covered by offline tests. They have not had a live run.

### Known issues
- The endpoint catalogue still shows a different host from the one a tool calls for the 17 routes listed under 1.45.0
  (bl-1433).

## [1.45.0] — 2026-12-01

**Twenty-six more typed tools for the brand kit, blogs and platform records, with skill routing for each.**

### Added
- Brand-kit tools for global colours and custom fonts: `list_custom_colors`, `create_custom_color`,
  `update_custom_color`, `delete_custom_color`, `import_custom_colors`, `list_custom_fonts`,
  `set_custom_font_fallback` and `delete_custom_font`. Each one has a live proof run (2026-11-30).
- Blog tools: `list_blogs`, `list_blog_posts`, `get_blog_post`, `list_blog_taxonomy`, `upsert_blog_taxonomy`,
  `delete_blog_taxonomy`, `create_blog_post` (always a draft), `update_blog_post` (title, body and slug),
  `publish_blog_post` (publish, schedule or unpublish), `duplicate_blog_post`, `archive_blog_post` and
  `delete_blog_post` (to the trash). All twelve are labelled `external-receipt-required`: the tools themselves are not
  labelled as proven.
- Platform tools: `manage_custom_field` (creates text fields; renames and deletes), `manage_custom_value` (values;
  value folders can be created and deleted), `manage_tag`, `list_tasks`, `get_location` and `update_location` (the
  Facebook URL only). All six are labelled `external-receipt-required`. `list_account_entities` now lists businesses.
- Skills: `ghl-funnels-pages` covers the brand kit and blogs; `ghl-orientation` has a table of the platform tools and
  their limits, and its description now triggers on questions about what an account holds or how it is configured;
  `ghl-system-conventions` points to the field, value and tag tools. Each section lists what has no tool.
- Skill evals: routing cases for the brand-kit, blog and platform tool families (one per family, not per tool), a
  held-out paraphrase, and two behaviour cases (a timezone change that no tool can make; archive instead of delete).
  `evals/RESULTS-2026-11-30.md` records the runs: 36 of 36 in the last one, one run per case, with no server
  connected.

### Changed
- The internal endpoint catalogue and the rail ledger are updated.

### Fixed
- Test fixtures no longer use a placeholder id that also appears in recorded data, so the privacy check passes again.

### Known issues
- `publish_blog_post` does not check workflows. Publishing makes the post public, and a published workflow with a
  blog-post trigger can fire. The skill tells the agent to look first and get a yes; the tool does not enforce it.
- Blogs: no tool for SEO fields, custom code, cover image, category or author assignment, site settings or domain,
  deleting a site, comments, imports, RSS, moving or unarchiving a post, restoring or permanently deleting a deleted
  post, version restore or the AI writer. `list_blog_posts` has no filter.
- Platform: only text custom fields can be created; `update_location` writes no other setting; value folders cannot be
  renamed; `list_tasks` has no filter; there is no tool that writes a business.
- Brand kit: no tool for font upload, board typography fonts and variants, import from a website, the missing-assets
  check or brand voice generation.
- For 17 routes the endpoint catalogue shows a different host from the one a tool calls (bl-1433). The typed tools
  are not affected. `describe_endpoint`, or a `raw_request` built from these rows, may pick the wrong host.
  - New in this release, 12 routes where the tool calls `services.leadconnectorhq.com` and the catalogue says
    `backend.leadconnectorhq.com`: `GET /blogs/authors`, `PUT /blogs/authors/{id}`, `DELETE /blogs/authors/{id}`,
    `POST /blogs/authors/update-canonical`, `GET /blogs/categories`, `PUT /blogs/categories/{id}`,
    `DELETE /blogs/categories/{id}`, `POST /blogs/categories/update-canonical`,
    `PATCH /brand-boards/custom-fonts/{locationId}/{fontId}`, `GET /locations/{locationId}/timezones`,
    `GET /locations/{locationId}/customFields` and `GET /locations/{locationId}/customValues`.
  - Already in 1.44.2, 5 routes: `GET /calendars/{calendarId}`, `GET /events-management/event/{eventId}`,
    `PUT /events-management/event/{eventId}` and `GET /locations/{locationId}` (the tool calls `services`, the
    catalogue says `backend`), and `GET /phone-system/numbers/v2/location/{locationId}` (the other way round).
- The 1.44.2 known issues are unchanged.

## [1.44.2] — 2026-11-28

**Twelve more typed tools, two course fixes and more proven recipes.**

### Added
- Calendar and event tools: `get_calendar`, `update_calendar` and `update_event` (each has a live proof run,
  2026-11-27), plus `set_calendar_feature_flags`, `update_schedule` (name, timezone and availability rules),
  `set_calendar_view_preferences`, `set_location_calendar_language`, `update_service_price` and
  `set_coupon_price_scope`. The last six are labelled `external-receipt-required`: their request bodies were proven
  by hand-sent calls, but the tools themselves are not labelled as proven.
- `get_form_analytics`, `list_brand_voices` and `create_brand_voice`, all labelled `external-receipt-required`.
- Skill recipes, each saying what was and was not proven: draft event create, the events list and its status filter,
  rental listing form, fees, per-listing fee price, stock and price, add-on assignment, offer service agreement,
  course settings, analytics, submissions and community reads, and form quiz settings.

### Fixed
- `build_course` uploads audio lessons through the audio routes and verifies them on the lesson's audio field.
- `build_course` verification no longer fails a lesson whose video is bound but still transcoding, and checks lesson
  text only when the spec wrote text.
- Refusals from the internal API now carry the HTTP status.

### Known issues
- `compare_page_renders` is still labelled `failing`: it has no canvas-versus-live proof run yet.
- The rest of the 1.44.0 and 1.44.1 known issues are unchanged.

## [1.44.1] — 2026-11-27

**Two more tools proven live, and a fix to the page-render comparison.**

### Changed
- `compare_page_renders` no longer counts widget-internal ids as page nodes, judges layout by the gaps between sections
  instead of absolute vertical position, and waits (bounded) for asynchronous widgets before it reads a page. Negative
  controls cover a missing node, a reorder, a changed gap and a hidden node.

### Proofs
- `set_convai_outbound` and `push_snapshot` have new live proof runs (2026-11-26) and are labelled `live-runtime`.
  `set_convai_outbound` switched an agent's outbound SMS on and off on the test sub-account and read the off state back on a
  separate request; the agent was in mode off with no trigger, and nothing was sent. `push_snapshot` loaded one
  single-asset snapshot (a tag) into a different sub-account of the same agency with overwrite off and no workflows,
  and the tag was read back there.

### Known issues
- `compare_page_renders` is still labelled `failing`: the fix above has no canvas-versus-live proof run yet.
- `push_snapshot`'s own tool description still carries the older "effect unproven" wording; the proof run above is the
  current evidence.
- The rest of the 1.44.0 known issues are unchanged.

## [1.44.0] — 2026-11-27

**Refreshed live proofs, whole-list Conversation AI reads, and two write fixes.**

### Changed
- The Conversation AI agent list in `get_ai_configuration_bundle` is now read with a cursor walk (`limit`, `startAfter`)
  instead of one call, so an account with more than 25 agents is read whole. The audit-configuration contract is 1.2.0:
  additive `cursorWalk` on each component (null elsewhere). The conformance census treats the agent list as whole only
  when the reported total is finite and equals the rows served.
- `create_studio_site` reads the new project back on a separate request and reports the stored name (`storedName`,
  `storedNameSource`, `createResponseName`, `nameVerified`). A failed read-back is reported, and the create is kept.
- The validation report of `edit_workflow` includes `triggersSent`, the number of triggers sent to the server check.
- The endpoint catalogue is re-synced (stamp 2026-11-26) and the server bundle rebuilt.

### Fixed
- `update_form_data`: a `redirectUrl` inside a `conditionalLogic` rule is now sent as `redirect_url`, the write key proven
  to store (proven live 2026-11-09, read back on a separate request). `formAction` already did this.
- `update_form_data`: the "nothing to change" message now names `conditionalLogic`, which the tool accepts.

### Proofs
- Proof labels are refreshed from new proof runs, and the changed tool descriptions carry the new dates. Thirteen tools move
  from "external receipt required" to `live-runtime`.
- Seven tools labelled `failing` in 1.43 are now labelled `live-runtime`: `create_studio_site`, `edit_workflow`,
  `export_workflow`, `publish_workflow`, `repair_workflow`, `validate_workflow` and `copy_workflow_to_location`. A label
  covers what its proof run exercised.

### Developer tooling
- A shared per-tool exercised marker for live harnesses (`exercised-marker.mjs`) and `scripts/proof-from-map.mjs`, which
  writes proof runs that cite only `commit:<full sha>`. See `docs/exercised-marker.md`.
- The live conformance and proof scripts have more safety gates: stop points, a published-trigger census that blocks by
  default, restore-on-exit around temporary changes, and a nonexistent token file in spawned tests.

### Known issues
- `compare_page_renders` is labelled as a pure function; its latest recorded run (2026-11-09) failed: on three probe pages
  the builder canvas differs from the live page in structure and vertical layout. The cause is not known.
- `push_snapshot`: pushing a snapshot back into the location it was taken from is accepted and queued but can reach zero
  locations, so nothing loads. Check the target in the GHL UI before you rely on it.

## [1.43.1] — 2026-11-18

**Outward writes no longer wait for a separate yes. The approved plan or the request is the confirmation.**

### Changed
- `confirm: true` now writes in ONE call, with no confirmation token and no twenty-second wait, on `publish_workflow`,
  `publish_studio_site`, the publish operation of `build_funnel_page`, the publish operation of `edit_funnel`,
  `copy_workflow_to_location`, `push_snapshot`, `fast_forward_contacts` and `set_agent_deployment`. A call without
  `confirm: true` still returns the preview and writes nothing. A `confirmationToken` sent by an older caller is accepted and
  ignored. This reverses the two-step gate added in 1.43.0.
- The skills publish a workflow (or a site) when the approved plan says it goes live; if the plan does not say, it stays a
  draft. `publish_workflow`'s result now lists the steps that send (`outwardSteps`) and the trigger changes.

### Unchanged
- `publish_workflow`'s validation gate and its version check (no publish if the workflow moved during the call).
- `fast_forward_contacts`' roster preview token and `set_agent_deployment`'s re-plan check.
- The send-class and irreversible ack (texting real contacts, signing SMS compliance, one-way Labs) still needs the user, as do
  switching payments from test to live and buying anything.

### Known issues
- The 1.43.0 known issues carry over unchanged: `compare_page_renders`, `create_studio_site`, `push_snapshot`,
  `export_workflow`, `validate_workflow`, `repair_workflow`, `edit_workflow`.
- `publish_workflow` and `copy_workflow_to_location`: their automated checks now confirm in one call, but have not been re-run
  live since this change. Their latest recorded runs (2026-11-09) still show the old two-step stop.

## [1.43.0] — 2026-11-10

**Outward writes now need a preview and a yes. Raw requests are judged on the canonical path. Workflow, form, funnel and course work from W9 is in, and the known issues are listed by tool.**

### Added
- A two-step gate on the outward tools. `publish_workflow`, `publish_studio_site`, the publish operation of `build_funnel_page`,
  the publish operation of `edit_funnel`, `copy_workflow_to_location`, `push_snapshot`, `fast_forward_contacts` and
  `set_agent_deployment` publish nothing on the first call. That call returns a preview and a confirmation token. Only a
  second call that presents the token, with `confirm: true`, does the write. The token lasts five minutes, works once, and is
  bound to one location, one target and the version the preview saw. It is valid only from twenty seconds after its
  preview, so a preview and a publish in the same turn are refused until the user has had the chance to say yes.
- Workflow read surfaces: the error list, the A/B and test-run reads, the Maps index of which workflows use which tags, forms,
  calendars and other assets (`get_workflow_linked_assets`), and a trigger-overlap check that says "will overlap", "can't
  overlap" or "might", with drafts listed apart.
- Workflow step types: router, loop, split, AI agent and A/B test, with fixtures and validators.
- Funnels: CSS rules, render probes and paging for `audit_site`. `compare_page_renders` judges preview and live at desktop and
  phone width, and the builder canvas at desktop width on structure and layout only.
- Forms: `update_form_data` writes conditional logic, with the merge caveat (a key left out is kept; to remove one, set it to
  `null` or `[]`), and the survey write key for one question at a time.
- Skill text: the Workflow Maps views that are UI-only in this build (saved layout, folder colour, sticky notes); the form
  layout and schedule settings that are UI-only; the date window of `list_form_submissions`; and a "not proven in this build"
  paragraph for the workflow items that the sandbox cannot yet show (the Abandoned Checkout trigger, the location owner merge
  tags, and the custom-object variant of Send SMS). The calendar UI-only list in the house conventions skill grows to match.
- Courses: text lessons carry their content type, and the build reports conformance.
- Proof records re-run on the current code for the courses engine and the AI Studio and AI agents tools; the evidence behind
  each record is cited to files on main.

### Changed
- Raw requests are judged on the canonical path. The guards decode the path once and lowercase it, and refuse non-canonical
  paths on the workflow and opportunity rules: percent-escapes (including double and malformed ones), uppercase static
  segments, double slashes, fragments and dot segments.
- A full `build_funnel_page` write reads the stored page first and keeps what it cannot send (header and footer code, custom
  CSS and fonts, the background, the stored palette and fonts, and root variables). It refuses rather than drop stored
  popups, and its result names what it kept.
- Build defaults: a course is created as a draft. The build reports a version conflict as its own error.
- `build_funnel_page` reports its publish state from a read-back after a verified publish.

### Fixed
- The workflow error list answered 500 without its paging parameters; it now pages to the total.
- The A/B test's contact-tag win goal is keyed the way GHL stores it, and a blank tag is refused.
- An order-form block that rendered a 500 is now composed correctly, and an old-shape order form is refused on copy and insert.
- Plugin tests remove the temporary fixture directories they create, and a guard test refuses raw temporary-directory calls.
- Freshness gate and its tests clean up their temporary copies.
- `update_form_data` redirect mapping is corrected.
- Proof records re-cited to files on main, so each record points at evidence that every checkout has.

### Security
- Outward writes need the two-step gate above; a token cannot be replayed, carried across locations or used for another target.
- Raw-request path normalisation, as above, closes the bypasses that percent-escapes, case and dot segments allowed.
- Token-bearing URLs in exported files are redacted, and the release privacy gate runs with placeholder identifiers only.

### Known issues
- `compare_page_renders`: on three probe pages (landing, sales, booking) the builder canvas differs from the live page in
  structure and vertical layout; the cause is not yet known.
- `create_studio_site`: the site is stored under a different name from the one you sent. Rename it in the GHL UI.
- `push_snapshot`: pushing a snapshot back into the location it was taken from is accepted and queued but can reach zero
  locations, so nothing loads. Check the target in the GHL UI before you rely on it.
- `export_workflow`: a webhook's authorization header is dropped from the export rather than replaced by a placeholder. Re-enter it by hand after import.
- `validate_workflow`: it can't restore that authorization from the stored step.
- `repair_workflow`: it does not yet refuse a document that still carries redaction placeholders.
- `publish_workflow`: now needs the two-step confirm: a preview, then a confirm with the token after about 20 seconds. Its automated check does not yet do the confirm step, so the latest run (2026-11-09) stops at the preview. Publishing through the two-step flow was tested live separately.
- `copy_workflow_to_location`: the same two-step confirm, and the same gap in the automated check as `publish_workflow`.
- `edit_workflow`: its latest automated run failed on cases that start from a published workflow, which the check could not set up without the publish confirm step, and on one upstream server error. The edit itself is unchanged.

## [1.42.5] — 2026-10-01

**Proof records only. Every tool has now been proven live on the current code.**

### Added
- 12 pipelines and snapshot tools re-proven live on 1.42.3: edit_pipeline, get_pipeline_forecast, the snapshot tools,
  the smart-list tools and create_funnel. push_snapshot is proven for its refusals, preview and queueing; actually
  loading a snapshot into another account still needs a second test sub-account.
- restore_workflow_version and copy_workflow_to_location re-proven live on 1.42.4, including the new empty-version
  refusal and one real copy into the sandbox.

## [1.42.4] — 2026-10-01

**`restore_workflow_version` no longer empties a workflow by restoring a version that has no steps.**

### Fixed
- 🔴 GHL's first version of a workflow built through the API holds NO steps: create snapshots and draft saves record
  no steps. Restoring it answered "restored, verified" and left an empty draft. The tool now refuses to restore a version
  with no steps over a workflow that has steps (nothing is written), and explains why: restore targets exist only after a
  publish. Pass `allowEmpty: true` if you really mean it. The preview now shows the step count of both the version and
  the current workflow.
- Tested live on a test draft: version 1 was refused on both preview and confirm, with nothing changed. A published
  version still restored normally and undid a later edit.

### Added
- Proof records: 29 workflow tools re-proven live on 1.42.3, 14 AI Studio tools on 1.42.3, and `find_ghl_site` and
  `list_account_entities` on 1.42.3.

## [1.42.3] — 2026-10-01

**`copy_workflow_to_location` refuses a foreign account before it reads anything, even on the preview.**

### Fixed
- The preview of `copy_workflow_to_location` (no `confirm`) used to contact GHL about a target account the plugin isn't
  bound to, and only then report GHL's refusal. It now refuses an unbound target straight away ("Nothing was read or
  sent"). Tested live through the MCP server: the old code reached GHL and got a 403; the new code refused before any
  request. A preview for the bound sandbox still works as before.
- The copy-workflow proof script no longer sends a confirmed copy to a foreign id to test the refusal.

### Added
- Proof record: `set_contact_ai_status` re-proven live on 1.42.2.
- The endpoint catalogue gains the affiliate manager, services catalog, estimate send and proposal-template routes.

## [1.42.2] — 2026-10-01

**The AI Studio build-status tool no longer says "still running" for a cancelled build.**

### Fixed
- `get_studio_generation_status` reported a build you had cancelled as still running and, with its default wait, sat
  waiting until the connection timed out (about 60 seconds). It now answers `cancelled` straight away. Tested live: a
  cancelled build answered `cancelled` in 3.7 seconds, and a normal build still answered ready, with its version.
- `set_contact_ai_status` no longer says "the bot goes off indefinitely" when you switch the bot ON.

### Added
- Proof records: 31 AI-agent and AI Studio tools re-proven live on 1.42.0. `get_ai_configuration_bundle` and
  `list_marketplace_apps` are proven for the first time.

### Known limits
- `generate_studio_site` with a wait longer than about 50 seconds can outlast the connection's 60-second timeout. The
  build carries on at GHL, but no result comes back. Start with `waitSeconds: 0` and poll the status instead.

## [1.42.1] — 2026-10-01

**`push_snapshot` only pushes to your own sub-accounts, and names each one before it sends.**

### Fixed
- 🔴 `push_snapshot` queued a push to ANY account id it was given, without checking it belonged to your agency. A
  mistyped id that happened to be a real client's account would have received the snapshot. The tool now checks every
  target against the agency's own sub-account list and refuses the whole push if any id isn't there. It also refuses
  if that list can't be read.
- The preview and the result now name each target (id and account name). Tested live: the preview named the sandbox,
  an unknown id was refused with nothing queued, and a real push to the sandbox named its target.

### Known limits
- Pushing a snapshot into the account it was made from is accepted but loads nothing (measured). So actually loading
  a snapshot into another account is still unproven: it needs a second test sub-account.

### Added
- The live-test harnesses refuse any target account other than the sandbox, and the shared live-proof runner refuses to
  start if its environment names another account.
- Proof records: 16 pipelines, platform and meta tools re-proven live, including edit_pipeline on 1.41.7.

## [1.42.0] — 2026-10-01

**The AI-agent guides now cover everything learned while testing on the sandbox: phone numbers, custom APIs and MCP
servers, the prompt optimizer and GHL's Ask AI builder.**

### Added
- Voice AI guide:
  - Every new voice agent emails ALL admins after every call. That's GHL's default.
  - The first phone number a sub-account buys becomes its default number, so every workflow text or call step then has
    a number to send from.
  - Custom actions, MCP servers and call transfer are now described from live tests: what was proven, and what still
    needs a real call.
  - The routes to buy a number, attach it to an agent and save a custom action.
- Conversation AI guide:
  - The API Call action.
  - The Working Hours switch in GHL's Labs can never be turned back off (GHL's own screen refuses), so check that before
    enabling a Labs feature.
  - Prompt optimizer traps.
  - Custom MCP apps.
  - GHL's Ask AI builder: asked to change a voice agent, it creates a NEW agent with the same name as soon as it shows its
    plan, and never edits the one you named.
- Agent Studio guide:
  - The video length you ask for isn't honoured (asked for 4 s, got 8 s).
  - Custom MCP app routes.
  - Ask AI builder traps.
- The endpoint catalogue gains the routes above: custom-API test, skill instances, MCP apps, Ask AI stream, phone-number
  search, purchase and list. The prompt-optimizer routes now name their id `{perfAgentId}`.
- Proof records: eight funnels, forms and courses tools re-proven live on 1.41.6; `list_courses` is proven for the first
  time.

## [1.41.7] — 2026-10-01

**`edit_pipeline` no longer brings back a stage you just removed.**

### Fixed
- 🔴 GHL can take a moment to show that a stage was removed. The next edit could then start from that stale list and
  put the removed stage back. Measured live: 1 of 3 runs of rapid add-and-remove edits on the old code brought a
  removed stage back. The tool now remembers the stages it has just removed:
  - if GHL still shows them right after the edit, it re-reads, then reports ok with `verified: false` and a note;
  - if the pipeline it is about to edit still lists one, it refuses to write.
- Tested live: 3 runs of 24 add-and-remove cycles each, and none brought a stage back. A stage nobody removed, or a
  wrong name, is still reported as a real mismatch.

## [1.41.6] — 2026-10-01

**`restore_workflow_version` no longer wipes the workflow's note, and there are new merge-tag notes.**

### Fixed
- 🔴 Restoring a workflow version erased the workflow's note. The tool built the restored workflow from the version
  record, which doesn't carry the note. It now keeps the current note, and its check after the restore confirms the note
  survived. Tested live: restoring a version now leaves the whole workflow unchanged, note included.
- The other tools that save a whole workflow (`edit_workflow`, `publish_workflow` and `repair_workflow`) were checked in
  the code and, for the first two, live on a test draft. Each starts from a fresh copy of the workflow and sends all of
  it back. `rename_workflow` never saves the whole workflow.

### Added
- The merge-tag guide covers custom-object workflows (contact tags and the workflow name render empty there) and
  Voice AI tags (they render empty outside a call).
- The workflow skill's "before any write" rules now say never to send GHL part of a workflow. A save with only some of
  its fields returns success but deletes the workflow's steps and changes its settings.

## [1.41.5] — 2026-09-30

**`update_voiceai_agent` no longer wipes an agent's saved languages.**

### Fixed
- 🔴 GHL clears a voice agent's saved languages whenever an update doesn't include them. So changing one unrelated
  setting (for example the post-call email) on an agent saved in the editor with English emptied its language list. The
  tool's own check reported it, but only after the change had landed. The tool now sends the stored languages along
  unless you set them yourself, including when it retries after a provider refusal.
- Tested live on the sandbox: with the fix, a one-setting change kept the language as English; without it, the same
  change cleared it.
- The voice-AI guide now warns that the same happens to any hand-written partial update of a voice agent.

## [1.41.4] — 2026-09-30

**`edit_pipeline` no longer reports a false failure, or loses a stage, when GHL's read-back lags.**

### Fixed
- GHL sometimes returns an out-of-date stage count for 1 to 3 seconds after a pipeline edit. It happened on about 2–12%
  of rapid edits, measured on the sandbox.
  - `edit_pipeline` used to call that a failure (VERIFY_FAILED "sent 8, read back 7") even though the edit had landed.
    It now re-reads for up to about 3 seconds.
  - If the count is still behind after that, it reports ok with `verified: false` and a note to re-read the pipeline.
  - Any other mismatch, such as a wrong name or probability, is still reported as a failure straight away.
- 🔴 Fixed a lost update: when two edits came quickly one after the other, the second could start from the out-of-date
  pipeline and overwrite the stage the first edit had just added. The tool now notices when the pipeline it reads is
  missing stages it has just written, re-reads, and refuses to write if it is still behind.
- Tested live: 100 rapid edits in a row on a busy account. Every one succeeded, and afterwards all 102 expected stages
  were stored.

### Known limits
- The guard only sees edits made by the same running plugin. A second session editing the same pipeline isn't
  detected, and a stage removed moments earlier could still come back.

## [1.41.3] — 2026-09-30

**`get_premium_usage` now reads GHL's real plan tiers.**

### Fixed
- `get_premium_usage` read two usage categories GHL doesn't recognise (`workflow_premium_actions` and `workflow_ai`).
  GHL answers ANY category name with the same zeros and no limit, so those readings proved nothing. By default the tool
  now reads the three plan tiers, starter, growth and scale. Tested live on the sandbox: they report limits of 10,000,
  30,000 and 65,000, all unused.
- The two old category names are still accepted, but their result now carries a note that the reading proves nothing.
- The workflow skill no longer cites the old reading as evidence that Workflow AI turns cost nothing. What was
  actually measured is that GHL's AI usage meters did not move.

## [1.41.2] — 2026-09-30

**Two new workflow reference pages: merge tags, and waits, settings and triggers.**

### Added
- `create-ghl-workflow/references/merge-tags.md`, measured live:
  - how to read trigger data;
  - `formatList`, with the three list formats and what each renders;
  - the "Right now" date tags;
  - `{{default … "…"}}` fallbacks;
  - what the merge-tag picker offers;
  - which tokens the builder refuses.
- `create-ghl-workflow/references/waits-settings-triggers.md`, which covers wait, workflow-settings and trigger behaviour
  measured on the sandbox.
- The workflow skill names five more things GHL can do that the plugin leaves out on purpose, and says where to find
  them in GHL: Save version, the onboarding page, Manage tokens, the Mention tool and trigger-links icon, and the premium
  opt-in.

### Changed
- The warning about the old event-start-date setting now says what GHL actually shows: once a value is stored, the
  Settings tab shows a card marked Deprecated whose date field reads blank.

## [1.41.1] — 2026-09-30

**The "wrong trigger for this workflow type" warning fires only on Company workflows.**

### Fixed
- The warning added in 1.41.0 could fire on ordinary contact workflows if a `workflowType` value was set. Reading 300
  sandbox workflows showed GHL stores no type on ordinary workflows, `agent` on agent workflows and `business` on Company
  ones. The warning now fires only for Company workflows, and a test checks that the other kinds stay quiet.

### Added
- The workflow skill names more things GHL can do that the plugin leaves out on purpose, and says where to find them
  in GHL: the location-wide builder and AI Builder settings, the flow-bot setup page, and the per-workflow sending
  domain. The Workflow AI entry now lists every mode of the AI panel and what was measured about it.
- Knowledge pages for the "Add products to cart" and "Product viewed" e-commerce triggers.

## [1.41.0] — 2026-09-30

**The workflow builder now catches builder rules that GHL's API does not enforce, and the "all failed" log filter works.**

### Fixed
- `get_workflow_logs` with the event type "all failed" returned nothing, because GHL's server does not understand that
  filter. The tool now asks for the five failure statuses one by one, as GHL's own screen does. Tested live on test
  workflows that had errors: before the fix it found 0 rows, after it 5 and 1.
- A wait step's "Additional filter" (day of month, month or year) and its exact seconds were dropped when a workflow
  was built. Both are kept now; tested live against the old behaviour.
- Workflow notes written when a workflow is built now show an author, as notes written later already did.
- A custom-object workflow can use the marketplace steps GHL lists for custom objects (for example "Find object record").
- The warning about the old event-start-date setting no longer says it's hidden: GHL still shows it, marked Deprecated.

### Added
- A second "Inbound webhook" or "Incoming call" trigger on one workflow is refused. GHL's API saves it, but the builder
  allows only one and flags the extra with an error. `skipWorkflowRules` still lets you build it anyway.
- Warnings (the workflow is still built) for:
  - a contact trigger in a Company or custom-object workflow (the builder never offers it);
  - a trigger filter using an operator the builder no longer offers for that trigger;
  - a step or trigger name longer than 100 characters, which the builder refuses to save.
- Webhook steps accept HEAD and OPTIONS, the two methods the builder offers that were refused before. They build and
  read back correctly; whether GHL actually sends them when the workflow runs has not been tested.
- The workflow skill now names five things GHL can do that this plugin leaves out on purpose, and says where to do
  them in GHL: log export, folder permissions, recipes, the template library and campaign import.

## [1.40.1] — 2026-09-30

**The Custom Code example workflow can be built again.**

### Fixed
- The plugin's credential guard refused the shipped Custom Code example. Its code wrote a login header as
  `Authorization: 'Bearer ' + …`, and the guard read that as a pasted credential, so no agent could build the example.
  The example now names the header through a variable. It was tested live by building it on the sandbox as a draft.
- The Custom Code guide now says so plainly: the guard refuses code that writes a literal `Authorization:` label
  before a value, so name the header through a variable instead. This is a limit of the plugin, not of GHL.

## [1.40.0] — 2026-09-30

**Workflows that run on custom-object records can now use a router and the custom-object steps.**

### Added
- A workflow built on custom-object records can now use a router, and create, update or clear custom-object fields.
  GHL's builder lists these steps in every such workflow, but `build_workflow` used to refuse them. A workflow built
  this way was tested live on the sandbox: it fired, and its update and clear steps ran. Steps that only make sense
  for contacts are still refused.

### Changed
- The warning about recurring invoices that end "after N invoices" now also says that leaving out the end date has
  not been tested.

### Known GHL behaviour (measured live, in the knowledge pages)
- A custom-object step placed straight after a "custom object created" trigger fails ("No records were found")
  because GHL takes a moment to index the new record. A 1-minute wait before it fixes this.
- A "create custom object" step is skipped when it targets the workflow's own object: GHL allows only one record of
  that object per workflow.

## [1.39.3] — 2026-09-30

**Privacy fix: six example workflows no longer carry another project's details.**

### Fixed
- 🔴 Six hand-written step examples (web request, AI agent, ChatGPT, add note, update contact field, AI decision
  maker) carried another of the author's projects: a personal test-worker URL, that project's agent prompts and field
  titles. The values are now neutral placeholders; each example's structure is unchanged. The privacy gate now refuses
  those strings, and a test proves the old examples would be refused.

## [1.39.2] — 2026-09-30

**Docs: page merge fields, store pickup, form themes, and the page AI assistant. Measured live on the test
account.**

### Docs — ghl-funnels-pages
- Merge fields on a page: custom values resolve for every visitor, and an unknown key renders blank (`audit_site`
  flags it). `{{contact.*}}` resolves only for a visitor the browser already knows. A URL parameter or contact id does
  not fill it.
- Not offered by a tool, and where GHL does it:
  - store pickup (Payments → Settings → Shipping & delivery → Pickup in store);
  - checkout saved addresses (the customer signs in by emailed code);
  - live presence in the builder (a realtime channel, not an API);
  - the page AI assistant.

### Changed
- `raw_request` knows the store pickup-location, form theme / clone-from-theme and page-assistant routes.

## [1.39.1] — 2026-09-30

**Fix: recurring invoices. GHL ignores "end after N" when an end date is present, so the tool now warns; the video
trigger's viewer identification is documented. Executed live on the test account.**

### Changed
- ⚠️ `create_recurring_invoice` warns `RECURRING_COUNT_IGNORED` when a schedule set to end after N invoices also
  carries an end date. Live: GHL ignored the count, and the schedule stayed active with 31 invoices left until
  cancelled. It refuses week number 0 and a numeric day of week, both of which GHL refused live.

### Docs
- The *Video watched* trigger fires only for a viewer the page can identify, for example after a form submit in the
  same browser. Before that, the player reports an anonymous fingerprint. Proven live: enrolled at video completion.
- A form submit whose phone matches an existing contact overwrites that contact's name and email.
- 20 trigger drawer sections were corrected from current captures.

## [1.39.0] — 2026-09-30

**Sites: blogs and stores. Create a blog on a domain, place blog content, remove a store, and add a custom product
page. Executed live on the test account.**

### Added
- `create_funnel` `kind:"blog"` takes `blog {domain, urlSlug}`, the Create blog screen's own body. The slug is checked
  free first, and the domain is verified on read-back.
- The blog-content element on a blog post page. Live: on a published post the tool's element renders exactly like the
  template's, and survives a builder save unchanged. Publishing a post needs a category and an author.
- `edit_funnel` `delete-store {expectName}`. ⚠️ GHL's "Delete" on a store does NOT delete the site: it removes the five
  store steps, turns the store off, and moves the document from Stores to Websites. Other steps and custom product pages
  stay.
- `edit_funnel` `add-product-page {name, url, productIds}` adds a custom product detail page. Its public render on a
  routed store domain is not yet proven.
- `get_funnel` `view:"store-setup"` reads the location's store onboarding checklist.

### Fixed
- `create_funnel` for a store or webinar checks the template load's status; an incomplete store is reported, not
  claimed. Live runs only ever returned `completed`, so the other branches are unit-tested only.
- `audit_site` no longer flags a real blog-content node for missing props.

## [1.38.0] — 2026-09-30

**Sites: folders, a route lookup by domain and path, cookie consent, and countdown timer assets. Executed live on
the test account.**

### Added
- `create_funnel` `folderId` puts a new funnel or website in a folder of its own tab (the tabs don't share folders).
  `find_ghl_site` lists both tabs' folders with document counts, and scopes by `folderId`.
- `find_ghl_site` `route {domain, path}` answers what serves a path: the route row plus the owning funnel, step and
  page. The corpus had said no such read existed. Live on a page, a step and an absent path, against the public
  200/404.
- `edit_funnel` `set-cookie-consent` sets the cookie banner; turning it on needs `acknowledged: true`, as the panel's
  disclaimer does. ⚠️ A changed banner reaches a page only at that page's next publish.
- `find_ghl_site` lists and reads Countdown Timer assets. `audit_site` checks a bound timer id, and
  `build_funnel_page` composes a marketing countdown from its asset, as the builder does. Creating, editing and
  archiving timers stays in Marketing → Countdown Timers.

## [1.37.1] — 2026-09-30

**Re-proof: 20 workflow and course write tools re-proven live on the current core.**

### Changed
- `build_workflow`, `edit_workflow`, `publish_workflow`, `repair_workflow`, `validate_workflow`, `unpublish_workflows`,
  `rename_workflow`, `duplicate_workflow`, `copy_workflow_to_location`, `move_workflows`, `create_workflow_folder`,
  `restore_workflow_version`, `set_workflow_error_alerts`, `fast_forward_contacts`, `pin_webhook_sample`,
  `test_custom_code`, `create_smart_list`, `create_custom_field_folder`, `raw_request` and `build_course` were each
  re-run live on the current core: one write per call, each effect read back, own test objects only.

## [1.37.0] — 2026-09-30

**Pages: element names and dynamic text from URL parameters; courses can carry a certificate or badge. Executed
live on the test account.**

### Added
- `build_funnel_page` / `edit_funnel` set an element's name (the builder's *Element name*) through `set {title}`, or
  `title` on a composed or inserted element. Before, `set` answered `changed: []` and did nothing. Live: it reads back,
  shows in the builder, and survives a builder save.
- `dynamicText` fills a paragraph from a URL parameter, with a default and a case transform. `{{query_param.x}}` in
  the text becomes the builder's own dynamic-text pill. Live: the public page renders it, and a builder save keeps it
  byte for byte.
- `build_course` attaches a certificate or badge template through `spec.award {title, type}`. The input guard refused
  the `credential` key as a secret before. Live: a course built with a certificate attached, with no verification
  problems.

### Docs
- `update_form_data` repairs a form made before 1.36.0 when you pass its fields back.
- A merge field such as `{{contact.first_name}}` on a page renders empty when no contact is known.

## [1.36.0] — 2026-09-30

**Forms: a form made by the tool now opens correctly in GHL's form builder, and submissions can be filtered.
Executed live on the test account.**

### Fixed
- 🔴 A form made by `create_form` opened EMPTY in GHL's form builder ("Drag and drop components"), and the next
  builder save would have written that empty canvas over the form. The Submit button lacked the styling keys the
  builder reads. Every built-in element now carries the keys the builder writes, measured from every palette tile.
  Live: a new tool-made form opens with its fields and its button, a builder save leaves the fields unchanged, and the
  public form renders all four. ⚠️ A form made by an earlier version may still open empty in the builder: don't save
  it there. `update_form_data` repairs it when you pass its fields back (proven live on an old-shape form); an update
  that names no `fields` does not.
- The address group key is `group_address`, as the builder writes it.

### Added
- `list_form_submissions` filters by date window, search text and product type, as the Submissions tab does.

### Docs
- ⚠️ Dropping a question tile (dropdown, checkbox, date, file upload…) in the form builder creates a real contact
  custom field immediately, before any save.
- The first builder save re-themes a form once (font, button radius, 41 form-level theme keys).
- Location-wide form settings (conversation feed, submission document, sticky contact, save progress, timezone,
  GDPR font) and their per-form overrides: `raw_request` reaches them; the forms skill says where they live.

## [1.35.2] — 2026-09-30

**Fixes: birthday reminders and inbound-email trigger filters are written the way the builder writes them; AI,
pipeline, course and snapshot write tools re-proven. Executed live on the test account.**

### Fixed
- *Birthday reminder* month and day are stored as the builder stores them: a 0-based month index and a numeric day.
  A month given as a name or 1–12 is mapped, and an out-of-range day is refused. The builder showed "Select" before.
  Live: the draft renders "May / 16".
- *Inbound email* trigger filters (to, cc, from, subject, body, has attachments, is a reply) are recognised with their
  operator menus. They were flagged as unknown although the builder offers them. Live: "Subject / Contains / test"
  renders.

### Changed
- 19 write tools were re-proven live on the current core: the AI agent, voice agent, deployment, contact-AI and AI
  Studio tools, plus `edit_pipeline`, `build_course` and the snapshot tools. Every test object was deleted afterwards.
- `raw_request` knows the AI Studio project delete as a proven route.

### Docs
- Trigger pages describe 25 more trigger drawers.

## [1.35.1] — 2026-09-30

**Docs and catalogue: pipeline smart tags, board export and conditional rules; re-proven funnel and form tools.**

### Docs — ghl-pipeline-specialist
- "Apply to all pipelines" for a smart tag is one bulk request that writes a tag into every pipeline.
- The board's Export builds the CSV in the browser as a download.
- A conditional "Show" rule on an opportunity field is saved, but the Add and Edit forms don't apply it in this build.

### Changed
- `raw_request` knows the conditional-fields routes, the Labs feature-flag write and smart-tag delete.
- `create_funnel`, `create_form`, `update_form_data` and `edit_redirects` were re-proven live on the current core.

## [1.35.0] — 2026-09-30

**Pages: countdown timers render, element defaults match what the builder creates, and page text and link colours
are settable. Executed live on the test account.**

### Added
- `build_funnel_page` / `edit_funnel` `page` set the page's text and link colour (`typography {textColor, linkColor}`),
  by palette name or hex. Live: stored, kept by a builder save, served in the public CSS.

### Fixed
- 🔴 A day or minute countdown timer built by the tool rendered nothing in the builder canvas (since 1.18.0). The
  tool wrote no tag name where the builder writes `c-countdown`. The timers now mount and count.
- Element defaults match the node the builder creates: timer and nav fonts; a fresh countdown dated now, without the
  webinar fields a save would drop; nav menu v2 hover colour, spacing, alignment and size; blog posts (6 posts); and
  product-detail labels. Five builder-made nodes pin them. Live: the tool's nodes survive a builder save with no
  difference.
- `audit_site` no longer flags props that a fresh builder element doesn't carry either.

## [1.34.0] — 2026-09-30

**Pages: step and path guards, richer layouts, step products, split-test routes, and a sharper site audit. Executed
live on the test account.**

### Added
- `build_funnel_page` composes several rows in a section, column backgrounds, button entrance animations (including
  loop, and off on mobile), and videos from HTML, Vimeo or a custom embed. Form, calendar and survey embeds are stored
  as the builder stores them. Live: a builder save changed nothing on the page.
- `edit_funnel` edits and deletes a step's product, with the same body the builder sends. A split test can route every
  request and additional routes, and declaring a winner resets both.

### Changed
- ⚠️ Creating a step refuses what the builder refuses: an unknown type, an uppercase or over-deep path, and reserved
  paths such as `/store/account`. Nested paths of up to three segments work and are public.

### Fixed
- `audit_site` flags a sell-product button whose step product was deleted. An empty default product id on an ordinary
  button is not flagged.

## [1.33.1] — 2026-09-30

**Fixes: tool results no longer blank out ordinary words after "session:", and the capitalised-tag check states
exactly what it covers.**

### Fixed
- The secret scrubber treated any word after `session:` as a credential, so a note like "per session: 3" came back
  as `<redacted>`. A bare `session` label now redacts only a credential-shaped value. Session ids, tokens and cookies
  are redacted as before.

### Docs
- The capitalised-tag check (`find_workflows_using` `problems:"mixed-case-tag-rows"`, `check_workflow`) now says
  add- and remove-tag STEPS are not affected: GHL lower-cases the tag they write (measured). It also names the trigger
  types whose tag rows were not fired.

## [1.33.0] — 2026-09-30

**Funnel analytics: advanced filters, video engagement, and the sales tab. Reads only. Executed live on the test
account.**

### Added
- `get_funnel` stats take `filters`, the Analytics screen's Advanced filter: groups of city / region / country /
  page / browser / device / traffic source / channel, *is* or *is not*, up to 5 groups × 5 conditions. Measured by
  differential on real traffic: groups OR, conditions within a group AND, and *is not* drops events that carry no
  value.
- Stats return the hosted video's pauses, drop-off spike and progress graph, beside plays, completion and average.
  They match the screen exactly. The video read honours only the page and device filters, and says which filters it did
  not apply.
- `get_funnel` `view:"filter-values"` lists a filter field's values; `view:"sales"` reads the Sales tab.

### Docs
- ⚠️ The Sales tab lists orders from version-1 order forms only. Version-2 orders are in Payments → Orders and
  Transactions, which the screen itself says. The `sales` view carries that note, because the tab reads empty on
  funnels that did sell.

## [1.32.1] — 2026-09-30

**🔴 Fix: an if/else checking for a capitalised tag always took the ELSE branch. Executed live on the test
account.**

### Fixed
- 🔴 The capitalised-tag trap also applies to *if/else* tag conditions: GHL stores tags in lower case, so a condition
  checking for `VIP` never matches. Live: two identical workflows, one contact holding the tag. The lower-case condition
  took YES; the mixed-case one took ELSE. Conditions are now stored in lower case (merge tags untouched).
- `check_workflow` flags `IFELSE_TAG_CASE`. `find_workflows_using` `problems:"mixed-case-tag-rows"` now also lists
  if/else steps, still in a handful of reads per account. The only case it does not cover is the tag written by an
  add/remove-tag step.

### Docs
- A trigger link registers a click only from a browser-like client. Link scanners and scripted requests do not fire
  it.

## [1.32.0] — 2026-09-30

**Webinars: create live and on-demand webinars, including recurring series, and read them back. Daily scheduler
triggers can carry their time. Executed live on the test account.**

### Added
- `create_funnel` `kind:"webinar"` creates a one-off live webinar, a daily / weekly / monthly recurring series, or
  an on-demand webinar from a Media Storage video (by id or exact name). The sessions are read back. Live: five
  webinars created, and the builder's own Edit screen opens the tool-made weekly series exactly as authored. The
  wizard sets up no notifications, and neither does the tool.
- `get_funnel` `view:"webinar"`: type, schedule, recurrence rule, form, live link or video, sessions, notification
  rows, and the guest and workflow-recipe links.

### Changed
- ⚠️ A live webinar needs `videoUrl`, an end after its start, and a start in the future, as the wizard requires.
- ⚠️ `create_funnel` warns about two traps of GHL's series:
  - every session keeps the FIRST session's UTC time, so after a clock change they run an hour off local time;
  - the first session is the first day matching the rule on or after the start. "First Monday" from a Wednesday
    starts next month.

### Fixed
- A *Daily* scheduler trigger with a time could not be built: GHL's own validator refused the row. It now carries
  "At what time", as the builder writes it.
- Custom-object trigger filters accept a field by its label and store the full field key. A bare label showed as an
  empty filter in the builder.

## [1.31.0] — 2026-09-30

**Find workflows that never fire because of a capitalised tag, and edit a site's headers, pixel events and
unpublished-page redirects. Executed live on the test account.**

### Added
- `find_workflows_using` `problems:"mixed-case-tag-rows"`: one account-wide read that lists every workflow with a
  capitalised tag in a trigger filter, with its status and whether a lowercase row already exists. Each hit carries the
  exact fix. It says what it does not cover: if/else tag conditions and step tag values.
- `check_workflow` flags `TRIGGER_TAG_CASE` as an error on one workflow. The fix is `edit_workflow`
  `replaceTag {oldTag, newTag}`. Live: the repaired workflow enrolled a tagged contact; the untagged control did not.
- `edit_funnel` site settings:
  - edit and delete a security header (a delete needs the exact key AND its current value);
  - add, edit and delete a Meta pixel event (edit and delete need the event id AND its pixel id). The public page's
    cache is refreshed the way the Events screen does it. Without that, the page kept the old pixel for 5+ minutes.
  - An unpublished page can redirect to another funnel step.
  Live on an own funnel: the stored values and the public headers, pixel and 301 all moved, and nothing else changed.

### Fixed
- 🔴 `edit_workflow` `replaceTag` / `replaceFieldId` on a trigger reported "did not persist" although the change had
  landed. A retry was harmless, but the report was wrong.

## [1.30.0] — 2026-09-30

**Redirects to funnel steps and pages, redirect click stats, and page styles written the way the builder stores
them. Executed live on the test account.**

### Added
- `edit_redirects` redirects to a funnel step, a website page, or an entire domain. An entire-domain redirect needs
  `confirmEntireDomain` set to the domain, and a second one is refused. Live on a funnel step: the public path answered
  301 to the step, an update changed the Location, and a delete made it 404. Website-page and entire-domain targets
  were not sent live, because they would reroute a shared domain.
- `find_ghl_site` `includeRedirects` takes a date range and returns each redirect's clicks, with the previous period
  and a series.

### Fixed
- A redirect to a funnel step whose funnel has no domain is refused before writing, naming the cause. GHL answered 400,
  though its screen lists such steps.
- 🔴 Page styles given as plain text (`"16px"`, `"50%"`, `"#d00000"`) were stored bare. The public page showed them,
  but the builder's editor ignored them. They are now stored in the builder's own shape (`{value:16, unit:"px"}`), and
  a value that can't be mapped is refused, naming the key. Live: five paragraphs styled that way render in the builder
  canvas, and a builder save changed none of them.

## [1.29.1] — 2026-09-30

**🔴 Fix: a tag trigger written with a capital letter never fired. Trigger filters now match what the builder
writes. Executed live on the test account.**

### Fixed
- 🔴 Tag filters on triggers (contact tag, contact changed, opportunity tags) are stored in lower case. GHL stores every
  tag in lower case, so a filter row written as `VIP` matched nothing, and the workflow never enrolled anyone. Live:
  two identical published workflows. The mixed-case one never enrolled the tagged contact; the lower-case one enrolled
  it within a second. **Workflows built by earlier versions with a capitalised tag in a trigger filter are inert:
  check them.**
- *Payment received* filters on sub-source, transaction type, form, calendar and product price, and the *Global
  product* filter, are written the way the builder writes them. They showed "Select operator" in the builder before.
- Dropdown filters store the option's value, not its label (`website`, not `Website`).
- *Contact changed* accepts Added / Removed on multi-select custom fields, as the builder offers.

### Changed
- ⚠️ A trigger filter row with no value is warned about (`TRIGGER_FILTER_EMPTY_VALUE`).

### Docs
- Trigger pages describe the builder's filter drawer. The claim that empty filters are allowed at create time is
  corrected.
- Tests pin that a tool-built node carries every default a builder-created collection list or featured-products
  element writes.

## [1.29.0] — 2026-09-30

**Pages: insert, move and clone anything on a page, and manage popups, without rebuilding it. Executed live on the
test account.**

### Added
- `edit_funnel` edits a page in place:
  - insert an element at a position (inside a parent at an index, or after or before a node);
  - move sections and elements, including across the columns of a section;
  - clone an element, row, column or section the way the builder does;
  - add a section at a position;
  - popups: disable one, close on outside click, choose when it shows, reorder them, and remove one. A popup a
    button still opens is refused.
  Live: the page's stored content was unchanged by a builder Save and by Publish, and the builder's own recompiled
  styles matched the tool's on every node. A disabled popup is not rendered, and popups stack in the stored order.

### Fixed
- `edit_funnel` reordering funnel steps sends each step's full stored object. The old body dropped four keys. A funnel
  with store pages is refused, as the builder does.
- Removing a popup could leave its style rules behind on a page carrying the builder's malformed bullet rule.

## [1.28.0] — 2026-09-30

**Pages: 16 more element kinds look right the moment they are built, with no builder save needed. Executed live on
the test account.**

### Added
- `build_funnel_page` / `edit_funnel` write the page builder's own per-kind styling for the two order forms, the 11
  product-page blocks, the collection list, featured products and the store product list. They leave
  `builderStyling` (43 kinds → 27). Live: on two pages, the builder's saved stylesheet equalled the tool's for all 48
  nodes (3,120 declarations), after an in-place edit too, and the pages rendered identically at three widths. Each
  kind reproduced the builder's output on 500 random combinations of its settings, order forms with random palettes.
  A setting the measurements don't cover is refused for styling, not guessed, and the element stays under
  `builderStyling` with the reason.

### Changed
- ⚠️ `build_funnel_page` refuses a page colour that reuses a built-in label (Primary, Secondary, Red…) with another
  value. A builder save relabels such an entry and restores the built-in value, so every element using it would change
  colour. Use a custom one-word label.

### Fixed
- Element defaults no longer share one object between two settings (desktop and tablet font size, for example).

## [1.27.2] — 2026-09-30

**Security fix: webhook secrets no longer come back in plain text. Executed live on the test account.**

### Fixed
- 🔴 `export_workflow` and `get_workflow_logs` returned the VALUES of a webhook step's secret headers and parameters
  (an `X-Hook-Secret` header, an `api_key` or `key` parameter) verbatim. The scrubber matched secrets by property
  name, and a header row's names are the generic `key` and `value`. Pair rows and header maps are now redacted by the
  pair's name (secret, token, password, signature, authorization, api-key, key, auth, jwt, hmac, session…) and by the
  shape of the value (Bearer / Basic credentials, JWTs, Stripe, GHL private-integration, Google, GitHub and Slack
  keys). Opaque identifiers such as `Idempotency-Key` and `Content-Type` are left alone. Proven live on the released
  core (both secrets read back in clear) and on the fix (both read back redacted).
- Writing a redacted export back is still refused, so the real stored secrets are never overwritten.

⚠️ If you exported or read the logs of a workflow with authenticated webhooks before this release, those secrets
are in that session's transcript. Rotate them.

## [1.27.1] — 2026-09-30

**Fix: `check_workflow` silently skipped most of its checks, and `repair_workflow` aborted, on some workflows.
Executed live on the test account.**

### Fixed
- 🔴 On any workflow holding a flagged contact-field write (an empty *Update contact field*, for example),
  `check_workflow` reported "platform crashed" and skipped every platform check after it: entry step, publish rules,
  opportunity writes, trigger rows, name length. `repair_workflow` aborted on the same workflows. Live on one draft:
  the released core crashed; the fix runs every check, flags the bad write and leaves a clean draft clean.

### Docs — ghl-pipeline-specialist
- Bulk edit clears a field you add and leave empty.
- Dragging a card to Lost and cancelling the reason prompt still marks it lost; a card with a stored reason loses it.
- Swapping or adding a contact on an opportunity can be refused silently by the duplicate rule.
- A blank Opportunities board can be a third-party script loaded on the agency (GoGHL was measured doing it).

## [1.27.0] — 2026-09-30

**Workflows: `fast_forward_contacts` reports what really moved, and the account overview filters trigger counts.
Executed live on the test account.**

### Added
- `get_account_workflow_overview` `triggerCountFilter`: one filtered trigger-analysis count (attempted and matched)
  by workflow, trigger type, contact, or form/survey, over up to 31 days. A form/survey filter on any other trigger
  type is refused by name.

### Fixed
- 🔴 `fast_forward_contacts` reported the number of contacts it ASKED GHL to move. On a draft workflow GHL answers
  success and moves nobody. `moved` now comes from reading the step again, the preview warns on a draft, and a failed
  re-read says the move is unverified. Live differential: draft moved 0, published moved 1 with its next step read
  back.
- A membership grant refused because the offer is still a DRAFT now says so. GHL's own message reads as if the offer
  did not exist.

### Docs
- Email steps: a link built from a contact field (`{{contact.website}}`) is not click-tracked, and a From address GHL
  cannot send from is rewritten onto the location's sending domain.
- Per-step outcome counts come from `get_workflow_logs`; the builder has no per-step stats route.
- `raw_request` notes for workflow recipes (the server replaces your name with the recipe's), the template library
  (creates from an agency template, not run), workflow list views (location-wide), log export (measured) and
  drawer option paging.

## [1.26.1] — 2026-09-29

**Fixes: a false warning on Find company in 1.25.0, and first-party trigger filters stored as the builder stores
them. Executed live on the test account.**

### Fixed
- 🔴 1.25.0 warned that a *Find company* step authored on its own (or added by `edit_workflow` to a workflow with no
  other marketplace step) carried "unknown attribute keys", including `transitions`. Stripping them would break both
  branches. The check now follows the compiled workflow. It is proven live on build and edit, and 1.25.0 is the control.
- Filters on GHL's first-party marketplace triggers (Company Created and the like) are checked against the trigger's
  published filters, and stored with the builder's `id`, `type` and `title`. In 1.25.0 every such row was stored
  without a title. An unknown filter field is refused, naming the trigger's filters. A multiselect row whose array
  mode is not known is refused, not guessed.

### Changed
- `fast_forward_contacts` says plainly that `moved` counts what GHL accepted, not a read-back, and that a draft
  workflow moves nobody.
- `raw_request` knows the lost-reason rename (PUT) and delete as proven routes.

### Docs — ghl-pipeline-specialist
- Deleting an opportunity UNLINKS its notes and tasks; it does not delete them, whatever the app says. Restoring the
  opportunity relinks both.
- Renaming and deleting lost reasons; risk thresholds are not saved; readiness bulk edit needs one pipeline selected.

## [1.26.0] — 2026-09-29

**Pages: margins, tablet and mobile styles, and section styling, all kept exactly by a builder save. Executed live on
the test account.**

### Added
- `build_funnel_page` / `edit_funnel`: margins, wrapper styles, and tablet and mobile overrides on every element, row
  and column. Sections take styles, per-device maps, visibility, custom classes, a background image and an entrance
  animation. An unknown section key is refused by name. Three live cycles (build, rebuild, edit), each followed by a
  save in GHL's page builder: all 283 nodes' styling was unchanged in the saved page and on a later read.
- Elements get the page builder's own defaults for each kind, taken from the builder's element factory and pinned to
  the builder version they came from. A test fails when GHL ships a new builder.

### Fixed
- Five element kinds (nav cart, search bar, QR code, pricing table, featured product) no longer write `undefined`
  styles. Builder-native fields get the value the browser would compute.
- A row's default inner width is the builder's 1170 px. It was 1100, which every builder save rewrote.

### Changed
- ⚠️ Results list under `builderStyling` the 43 element kinds that only look right after the page has been saved once
  in the builder. `pdpStyling` is kept as a deprecated alias.

## [1.25.0] — 2026-09-29

**Workflows: company workflows end to end, a contact's workflow history, and the workflow note. Executed live on the
test account.**

### Added
- `get_contact_workflow_history`: every workflow run of a contact (or of a company record), newest first, with the
  workflow's name beside its id, the step the run is on, and a cursor for the next page. It can be narrowed to one
  workflow. Checked against the raw rail: same runs, same order, no duplicates, across four pages.
- `edit_workflow` `setWorkflowNote`: sets or clears the workflow's own note, then reads it back. The steps are not
  touched.
- The engine authors **Find company** (`co_find_company_record`) with its Found and Not Found branches, stored exactly
  as the builder stores it. Both branches ran live. Not Found is a skipped step that takes its branch, not an error.
- Company-workflow authoring (`workflowType: business`) is documented in the skill: the catalogue, the entry paths,
  the traps, and Find company.

### Fixed
- `publish_workflow` and `repair_workflow` read the step catalogue for the workflow's own type. First-party company
  steps no longer draw a false "not a known step type" warning, and builder-made steps no longer draw false
  undeclared-key warnings. An unknown step type is still reported.
- Engine-built marketplace triggers carry GHL's trigger label, and every trigger of an object workflow carries its
  `objectKey`, as the builder stores them. The engine-built Company Created trigger fired live.
- The step catalogue is read from every workflow type, not only contact workflows. The engine now refuses what the
  builder refuses: *Create company* under a *Company Created* trigger, and *Find company* / *Find object record*
  without an inbound webhook trigger. The catalogue also gains 14 first-party steps and 14 triggers from GHL's current
  catalogue. Those are known from GHL's published schema only, not yet run.
- Three step descriptions shipped a fragment of GHL's own code as their summary. They no longer do.

### Changed
- ⚠️ The engine warns at author time when a step does something GHL does not show:
  - *Remove associated records from workflow* also ends that record's runs in OTHER workflows (proven live on two
    published workflows).
  - Clearing company fields in company mode is accepted and not applied. Contact mode works.
- *User logged in* follows GHL's move to a Client Portal trigger. An engine-built draft trigger and a builder-made
  one stored identically.

### Docs
- The web-request step's drawer **Test** has no tool; the skill names the route and body to call it with.

## [1.24.1] — 2026-09-29

**Fix: removing a pipeline stage no longer reports success while GHL silently moves a just-created deal. Executed live
on the test account.**

### Fixed
- 🔴 `edit_pipeline`: removing a stage that a just-created card had reached reported success. GHL's search index lags
  by seconds, and GHL moved that card to the first stage without a word. Proven by a differential on throwaway
  pipelines. The edit now stops before writing, or fails with the card named if one slips through.
- `get_pipeline_forecast`: the summary by stage no longer drops stages that have no deals. It scopes the pipeline the
  way the app does.

### Changed
- ⚠️ `raw_request` refuses a pipeline PUT whose stages are missing a numeric win probability, because GHL would
  rewrite every stage's probability.

### Docs — ghl-pipeline-specialist
- Deleted pipelines ARE restorable, and their deals come back with them.
- A contact delete cascades to its deals, and restoring a deal restores the contact.
- The opportunity form writes the contact's email, phone and business name.
- Contacts can be put into a pipeline in one bulk job, which is an upsert.
- Also: object label rename, Forecast timeline drag, own association types, invoice merge tags, and reading current
  stage settings with an `edit_pipeline` preview.

## [1.24.0] — 2026-09-29

**Pages: `build_funnel_page` composes every element the page builder has. Executed live on the test account.**

- New: the Instagram feed, and the 11 product-page blocks (`store-pdp-v2-*`). Product-page blocks go in a section
  with `pdp: true` (or `pdp: {products: [id]}`) on the store's product-detail step.
- A product-page block outside such a section, or on another step, is refused by name before anything is sent. This
  applies to compose and to edit mode's `append-section`.
- ⚠️ Product-page blocks render with the product's data but UNSTYLED until the page is opened and saved once in the
  page builder. The preview and the result say so under `pdpStyling`. The styling fix is next.
- The blocks' styles come from the builder's own element factories, so the builder can save the page. Without them,
  the builder's save failed ("Error while saving page"): found and fixed before release.

Catalogue: +13 routes (associations, workflow maps, invoice update).

## [1.23.0] — 2026-09-29

**Forms show every field, AI agent and Google Sheets steps stop being refused, and a full AI agents docs pass.
Executed live on the test account.**

### Fixed — forms (`create_form`, `update_form_data`, `list_forms`)
- An image is saved as the builder saves it (`img` with its URL), and it shows on the form. It used to be dropped.
- A bare `group_address` becomes the builder's address block: a search box, then street, city, state, a country
  dropdown and postal code. Before, the whole block was missing from the form.
- The builder's own field types (`large_text`, `phone`, `number`) are accepted. They used to be refused.
- Edits are confirmed by reading back the values you sent. An edit that only changes a label is no longer reported
  done before it lands.
- `list_forms` lists quizzes with `productType: "quiz"`.

### Fixed — workflows
- 🔴 A workflow whose AI agent step used a template, MCP connections, the output guard or a Skill was refused by
  `publish_workflow` and `edit_workflow` ("unknown attribute key"). Those keys are now known.
  - `build_workflow` can attach Skills (up to 10). It warns that GHL hides Skills in the builder until 2026-10-25, and
    Skills were not runnable on the test account.
- A Google Sheets lookup, from-lookup or format step made in the builder was refused the same way. It now passes.
  - GHL's own save rules are enforced: account, drive, spreadsheet and sheet ids, and the per-action fields.
  - `{{sheet.N.*}}` and `{{sheetLookupResult.N.result}}` are checked against the step that produces them.
- ⚠️ Routers and loop bodies are refused by name. Both are allowlisted GHL features, and a router used to compile into
  a single broken step that GHL's validator accepted.
- `integrationAccountId` is accepted on third-party integration steps only. A missing one warns with GHL's own
  wording, "Choose a connected account before publishing".
- The advanced-canvas reference covers step delete and order, selection, version view-only and the errors rail.

### Docs — AI agents
- 🔴 GHL ignores `triggers: []` in a Managed Agent config write: the stored triggers stay enabled.
- 🔴 Agent Templates: a marketplace template install is an app install. Its actions are bound to the template
  author's own workflow and calendar ids, so they likely point at nothing in your account. [inferred, not installed]
- Covered too:
  - working hours (their own resource);
  - form bots;
  - the Conversation AI control gates;
  - the test-chat vote, which has no read-back;
  - Voice AI generate-with-ai (201 always; read `success`; active calendars only);
  - GHL-native web-call setup;
  - the voice MCP writes;
  - the voiceAI flags;
  - the Industry Agents and flow Template Library pointers.

Catalogue: +28 routes; one corrected (the voice description stream is a POST).

## [1.22.0] — 2026-09-29

**Fix: `edit_funnel` settings no longer change fields you didn't name, and a domain change handles running split
tests the way GHL does. Executed live on the test account.**

- The settings body is derived the way GHL's Settings page derives it:
  - "Auto-generate schema" is no longer switched on for documents that never stored it;
  - the Live/Test payment option is sent only when GHL offers it.
- After every settings edit, each settings field is re-read. A field you didn't name that changed anyway fails the
  call, and the result lists it.
- ⚠️ Changing or removing a funnel's domain stops its split tests and archives the variation pages. GHL asks for
  confirmation, and the tool now refuses unless you pass `resetSplitTests: true`.
  - Before, the domain went away and the split kept "running" on a funnel with no domain. That was measured on the
    released version.
- A domain that isn't on the location, or that carries a regex redirect (GHL's Settings page hides those), is refused.

Catalogue: +3 routes.

## [1.21.0] — 2026-09-29

**Fix: pages built by `build_funnel_page` keep their look after anyone saves them in the page builder. Executed live
on the test account, checked on the builder's own saved bytes and on the rendered page.**

- 🔴 Text and button sizes and weights now live on each element, where the builder reads them, at its own 767/768 px
  breakpoints. A builder save used to replace them with `font-size:undefined`: 64 times on one tool-built page.
- Unset element settings take the builder's own defaults instead of guessed empties. That covers store-list page size
  and wishlist, the timer expiry action, link and file shapes, nav defaults and image shadow.
- An image, image feature or SVG told to open a popup or a URL now does it: the action is written where the page
  reads it (`imageActions` / `svgImageActions`).
- Palette colours (`var(--white)`, `var(--cobalt)`, …) are declared on the page the way GHL's own pages declare them,
  so they show before and after a builder save. A default button is now cobalt; before, it had no background.
- A CSS-styled button keeps its font after a builder save.
- Known and open: non-text elements (nav menu, image feature, store lists) get no compiled CSS from the tool, so their
  mobile look can change after a builder save. Their values survive, and desktop is identical.

Catalogue: +3 routes.

## [1.20.0] — 2026-09-29

**Agent Logs you can read, workflow edits that no longer damage what they don't touch, and fixes from a full
completeness check of the pipelines, AI agents and workflows surfaces. Everything here was executed live on the test
account.**

### Added — Agent Logs and AI agents
- `get_voice_call_logs`:
  - Voice AI call logs with every dashboard filter, real calls vs test calls;
  - one call's transcript, with its tool calls;
  - the outbound call queue.
- `get_convai_conversation_logs`: the Conversation AI dashboard's conversation logs, and each contact's stored
  conversation summaries and transcripts.
- `get_agent_log_filter_values`: the agent, contact, channel and voice names Agent Logs can filter on. It is a read,
  so the write gate does not stop it.
- `list_agent_sessions` returns each session's message count and accepts the AI Studio product (`ai_studio`).
- `get_agent_session`:
  - returns every message of a turn (`userQueries` / `aiResponses`), not only the first;
  - for Managed Agent sessions, adds the thumbs rating of each reply and of the session. The ratings are sentiment
    only, from GHL's single location-wide list. That list has no paging, so a cap on a very long list is unmeasured.
- `create_convai_agent`: email-channel settings at create (wait time and email settings).
- `get_ai_agent_options` `product: "conversation_ai"` returns the Conversation AI model list, with prices and the
  default. It used to return only the workflow step's list, which is the wrong one for Conversation AI.
- `create_studio_agent`:
  - `templateId` creates from one of GHL's 12 Managed Agent templates;
  - `folderId`/`folderName` on both paths, with membership verified;
  - `customApiEnabled`.
  - 🔴 GHL ignores `triggers: []` in the config write, so template triggers are sent back disabled, and the result
    names any trigger that would arm on publish.

### Fixed — workflows
- 🔴 `edit_workflow` renumbered every marketplace step when an edit touched one of them, so merge tags like
  `{{text_formatter.2.result}}` on steps the edit never touched pointed at the wrong step. An edit now numbers only the
  steps it creates, the way the builder does.
- Changing a step's type keeps its notes, loop membership and canvas metadata.
- Loop-body and connected-account steps no longer block `publish_workflow`, `edit_workflow` or `repair_workflow`.
  The step keys now come from the builder's own model.
- These are no longer dropped:
  - email "send to associated contacts" (`emailRecipients`, `associationLabels`);
  - internal-notification owners, followers and bcc.
- A three-way split defaults to 33/33/34 (the builder rejects 33/33/33).
- `check_workflow` reports a GHL validator that crashes as "not checked", never as passed. The builder's validators
  are refreshed from today's builder: 112, and the split validator now runs.
- `edit_workflow` can re-point a goto that lost its target. The advanced canvas cannot, after a reload.

### Added — workflows
- `build_workflow` builds branching waits on user replied, trigger link clicked and email event.
- A reference for the advanced canvas: what each gesture stores. Our tools preserve canvas layout on edit, which is
  proven.

### Fixed — pipelines
- `edit_pipeline` recomputes the pipeline-level Funnel / Pie-chart switches from the stages on every write, as the UI
  does. A stale pair used to hide a pipeline from dashboards. New stages start with both charts on and colour #64748B,
  as in the UI.
- `get_pipeline_forecast` `view: "drilldown"` lists what the Forecast tab lists (KPI, stage, owner, status and
  close-date buckets), with paging. It used to call an endpoint the app never uses. `view: "timeline"` pages too.
- `list_account_entities` pages lost reasons. This is defensive: no truncation was ever seen.

### Changed
- ⚠️ `build_workflow` refuses:
  - a branching wait without a positive timeout;
  - a split with more than 5 paths, or with weights that don't total 100;
  - a WhatsApp notification whose userType is not assign/user.
- Funnels pages skill: the builder has 72 element kinds and the tool composes 60 (the 12 newest are edit-in-place
  only); fallback colours use palette variables; survey routes; the form_submission trigger key.

Catalogue: re-pinned to today's workflow builder (+10 routes); +149 funnels routes; Agent Logs, voice, pipelines and
forms rows.

## [1.19.0] — 2026-09-29

**Creating AI agents: the three create tools now build what GHL's builders build, and refuse what they cannot
apply. Executed live on the test account.**

### Added
- `create_convai_agent`:
  - `fullPrompt` create, the current builder's own contract;
  - knowledge-base triggers at create;
  - agent-level cancel/reschedule on flow bots (also on `update_convai_agent`);
  - multi-calendar appointment booking.
- `create_voiceai_agent`:
  - `folderId`;
  - user-speaks-first, with its fallback and silence delay;
  - all three noise-cancellation modes;
  - multiple languages, session variables, end-call and spam settings, and disabled prompts.
  - Speech-to-speech models get their provider from GHL, and `s2sBehaviour` goes in a second write.
- `update_voiceai_agent`: languages, after-call spam blocking, and the user-first silence delay.

### Changed
- ⚠️ All three create tools refuse any spec key they cannot apply, before anything is sent, and name where it lives.
  They used to drop it silently and report success.
- Refused by name: `isPrimary: true` (the primary agent is location-wide; set it in the UI), the Services booking mode
  (no calendar service to prove it on), `patienceLevel` (GHL stores nothing), and phone-number keys (location-wide).

### Fixed
- A Managed Agent build that paused to ask a question was reported as an incomplete stream, and its questions were
  lost. `create_studio_agent` now returns STUDIO_BUILD_AWAITING_INPUT with the questions and their options, and sends
  nothing further. A live pause was observed: one calendar question with 13 options.
- `create_voiceai_agent` no longer forces provider RETELL, so a speech-to-speech create works.

Workflow step cards: two one-line summaries restored (1.18.0 had shown proof text in their place). Catalogue: +1 route.

## [1.18.0] — 2026-09-29

**Added: `build_funnel_page` warns about a form, survey or calendar with no on-submit action. Executed live on the
test account.**

- A visitor who submits such an embed sees nothing change, although the submission is stored, and tends to submit
  again. We confirmed this with a real visitor on a page this tool built.
- The preview and the result now list every form, survey or calendar element whose action is empty or `"none"` under
  `submitAction`, with how to fix it: `go-to-next-funnel-step` onto a step that confirms the submit (not one that
  carries the same form), or `url` with `visitWebsite`.
- Nothing is refused, and the action is written as given.
- Funnels pages skill: the trap row.

## [1.17.1] — 2026-09-29

**Fix: `create_form` saved form fields that the public form never shows. Executed live on the test account.**

- **Fixed — invisible form fields.** GHL stores fields exactly as sent and renders each one by its `type`.
  - A field sent as `{tag, label}` read back fine and appeared nowhere. A webinar registration page showed only its
    Register button.
  - A visitor could still press it. GHL accepted the blank submit and created a contact with no name, email or phone.
- **The fix, in `create_form` and `update_form_data`:**
  - A built-in field sent without `type` is completed the way the builder saves it: type, standard,
    hiddenFieldQueryKey, and required on email and phone. What was added is listed under `completed`.
  - Any other field the form would not render is refused by name, before anything is sent: a custom-field question
    without `type`, an unknown `type`, or `select` on a field other than country.
  - A form with no required input carries a `blankSubmit` warning.
  - ⚠️ Untyped custom-field elements, and `type: "select"` on a field other than country, are now refused. Those fields
    never rendered.
- Forms skill: the traps, and a render check that looks for the `<input>`, not the label text.

Catalogue: +1 route.

## [1.17.0] — 2026-09-29

**Safety: `raw_request` refuses an empty write body. Fix: `publish_workflow` tells the truth when GHL's reply was
an error but the publish landed. Executed live on the test account.**

- **Safety — `raw_request` refuses an empty write body (EMPTY_WRITE_BODY).**
  - A POST, PUT or PATCH whose body is `{}`, `[]`, empty or missing is refused before the confirm gate, and nothing is
    sent. An empty body is never a safe way to probe a write route: an empty start-workflow body once enrolled a
    phantom contact.
  - Pass `allowEmptyBody: true` for a route that genuinely takes no body. DELETE is unaffected. The route-specific
    refusals (start-workflow PHANTOM, pipeline position) keep their own wording, and the flag does not open them.
  - ⚠️ Callers that deliberately sent a bodiless POST/PUT/PATCH through `raw_request` now need `allowEmptyBody: true`.
- **Fixed — `publish_workflow` reported a failed publish that had landed.**
  - When GHL answered the publish with an error, such as a 503 "upstream connect error", the tool reported failure,
    yet the workflow could be live.
  - It now reads the workflow once. If the workflow is published, the tool carries on through trigger verification and
    returns ok with `publishedDespiteTransportError`. If it isn't, the failure names the status it read.
  - The publish is never re-sent.

Catalogue: +2 workflow permission routes.

## [1.16.0] — 2026-09-29

**New: `build_workflow` routes a contact on the intent of a reply. Executed live on the test account.**

- **New — IR kind `ai_intent`.** It compiles to GHL's AI intent detection step the way the builder stores it: a
  three-way container with fixed Positive / Negative / None lanes. Omitted lanes are empty.
  - Branch names other than positive, negative and none are refused by name.
  - An empty input text is refused.
  - A step after the container is refused, as with every container.
  - Before this, the step compiled as a straight line the builder never produces, and it could not branch.
  - Proven live: the compiled container matches a builder-authored one, and it draws its three lanes in the builder.
    GHL's validator accepts it. A billed run sent a positive reply down Positive and a negative reply down Negative.
    The None lane has not been run.
- Workflow skill traps:
  - 🔴 `clear_associated_company_fields`: the builder says it skips when there is no company; it FAILS. Where a
    company exists, it logs success and clears nothing, even with the builder's own row. No workflow step has been
    shown to blank a company field.
  - `workflow_ai_extract_data` output is `.N.<fieldName>`. `.N.output.<fieldName>` renders empty.

## [1.15.3] — 2026-09-29

**Docs: delete routes for AI agents, and type cards for every workflow AI step. Executed live on the test account.**

- AI skills, each delete proven live:
  - Agent Studio: the managed agent, folder, custom skill (its id key is `uuid`) and flow agent deletes.
    🔴 Deleting a flow agent's Voice AI agent does NOT delete the flow agent.
  - Voice AI: deleting a voice agent detaches its voice chat widget (`voiceAiAgent` reads null) and leaves the widget.
  - Conversation AI: routing rows have no delete. Deleting the agent removes them.
- Workflow step cards:
  - new cards for AI extract data, AI analyze image and AI email parser;
  - decision maker, translate, summarize and intent detection now carry live runs.
    🔴 extract data's output merge tag is `.1.<fieldName>`, not `.1.output.<fieldName>`.
  - Wait: the release after a time window opens takes anywhere from seconds to minutes. Two live runs disagreed.
  - 🔴 clear associated company fields: the builder says the step is SKIPPED when no company is associated, but at
    runtime it FAILS.

Catalogue: +3 Agent Studio routes.

## [1.15.2] — 2026-09-29

**Docs: the create-ghl-workflow skill warns about clearing company fields.**

- 🔴 `clear_associated_company_fields` FAILS on a contact with no company, while `update_associated_company` only
  skips. A failed step emails every admin by default, so guard the step with an If/Else on "has company". Proven live.
- The company steps' fields live in `__customInputFields__` rows (`{filterField: "business.<key>", valueField}`), not
  in `inputs`.

## [1.15.1] — 2026-09-29

**Fix: 25 AI routes were catalogued on the wrong host. Plus the Conversation AI docs and corrected company step cards.**

- **Fixed — wrong host for industry agents and agent-execution actions.** `search_endpoints` and `describe_endpoint`
  listed all 25 routes under /industry-agents and /agent-execution on backend.leadconnectorhq.com. They live on
  services.leadconnectorhq.com, where they were called live. They now carry that host.
- Conversation AI skill:
  - the appointment-booking action is saved and read back live, but has never run. The server accepts a draft calendar
    that the builder refuses;
  - rows for legacy v1, reporting an AI reply, Marketplace templates and brand voice records;
  - reference rows for the contact-summary read, reset-memory, the location prompt and intents, the bare draft that
    Launch Flow Builder creates, and the channels save rule.
- Workflow step cards:
  - the three company steps now list their real input fields. They were shown as having none;
  - 🔴 `clear_associated_company_fields` FAILS on a contact with no company, while `update_associated_company` skips.
    A failed step can email every admin, so guard it with an If/Else;
  - delete-contact is marked proven live.

Catalogue: +7 documented routes.

## [1.15.0] — 2026-09-29

**New: `update_convai_agent` can change the prompt of an agent saved in the current Conversation AI builder.
Executed live on the test account.**

- **New — `spec.fullPrompt`.** Once an agent has been saved in the current builder, its prompt lives in one
  `fullPrompt` document. The bot answers from it, and GHL ignores writes to personality, goal and instructions.
  - Measured live in 3 billed trials: a marker placed in `fullPrompt` came back in the reply, while the instructions
    field was ignored.
  - `spec.fullPrompt` is written whole and verified on a separate read. Writing it on an agent that has none moves
    that agent to fullPrompt for good.
- **Clearer refusal.** Setting personality, goal or instructions on a fullPrompt agent, or together with `fullPrompt`,
  now refuses with FULLPROMPT_OWNS_PROMPT before any write, and returns the stored prompt. Before this, the write was
  sent and failed with AGENT_VERIFY_MISMATCH.
- The result names `promptOwner` ("fullPrompt" or "fields").
- Conversation AI skill: where the prompt lives, and what the tool may write.

Catalogue: a path-parameter rename on the AI employee routes. No route was added or lost.

## [1.14.0] — 2026-09-29

**New: create a workflow from an old version. Every marketplace step key now has a type card. Executed live on the
test account.**

- **New — `restore_workflow_version` `asNewWorkflowName`.** This matches "Create new workflow from this version" in the
  version drawer. The version becomes a new DRAFT workflow and the source is only read.
  - A name that a listed workflow already carries is refused before any write. The match ignores case and spacing.
  - The version's triggers are recreated on the new workflow with new ids, inactive. An inbound-webhook trigger
    therefore gets a new URL.
  - The read-back checks the new draft's content, and checks that the source's version and publish status did not
    change.
  - In-place restore is unchanged.
- **Type cards for every marketplace step key (+228).** `search_step_types` and `describe_step_type` now cover 524
  documented step and trigger cards. `describe_step_type` and `describe_marketplace_action` say which one answers what.
  The opportunity marketplace-step card carries the owner/follower proofs, including the trap where GHL silently
  drops the owner from the followers.

## [1.13.1] — 2026-09-29

**Fix: `build_workflow` reported success when a trigger was refused, or stored without its filters. Plus the last
funnels and AI-agent docs. Executed live on the test account.**

- **Fixed — `build_workflow` returned ok with a trigger that did not work.** When GHL refused a trigger, the workflow
  existed with no trigger. When a trigger was stored without its filters, it would fire on every event of its type. Both
  now answer VERIFY_FAILED, naming the draft that exists and each trigger with GHL's status and error. A persisted-count
  lag alone stays a warning.
- Funnels skill: the Customer Access Center (My Orders / Logout live only in a store's nav menu). The page builder's
  Ask AI: hidden on store-active documents; its tabs are labelled the reverse of what they do; every wizard field is an
  AI call; a run turns the builder's autosave on. Content AI is a paid add-on.
- Workflows skill: Workflow Maps and template listing settings are pointed to rather than authored.
- Conversation AI skill: chat widgets. Save sends every setting at once, and is disabled with no error while agency
  branding has no URL. 🔴 The all-in-one widget builder preselects the first active Voice AI agent, which may not be
  yours.

Catalogue: chat widget and page-builder AI routes added.

## [1.13.0] — 2026-09-29

**Tool descriptions fit what a client shows (three had grown past 2048 characters, one to 5095); build_funnel_page
refuses unknown element keys; marketplace trigger filters and custom date reminders can be authored. Each change was
executed live on the test account.**

All tools:
- 🔴 **Tool descriptions are now all ≤ 2048 characters**, which is what Claude Code shows a model. `build_funnel_page`
  (5095), `edit_funnel` (3772) and `edit_workflow` (2142) had grown past it, so their tails were invisible to the model,
  and the tails held traps and pointers. The detail now lives in the skill references (`references/build-funnel-page.md`
  and `references/edit-funnel.md`, new). A test fails any description over the limit.

Funnels & websites:
- **Fixed — an unknown element key was silently dropped.** For example, `text:` instead of `html:` saved an empty button,
  and every write answered 201. `build_funnel_page` now refuses unknown keys by name, with "did you mean" and the
  kind's allowed keys. The allow-list comes from the same registry the tool builds nodes from.
- Pointed to rather than authored: installing a Template Library template (create a blank document with create_funnel)
  and agency template upload (it publishes agency-wide, to client sub-accounts too).

Workflows:
- **Fixed — marketplace trigger filters refused the drawer's own default operator** on every multiselect and numerical
  filter. Operators now follow the drawer (an asset's custom operators, is-any-of / contains-any, numerical ==), and a
  legacy index-of-true is migrated as the drawer migrates it.
- **Fixed — custom date reminder triggers could not be authored** (their `config` key was refused).
- **Fixed — `ignoreAssetErrors` did not exist**, though a refusal told authors to pass it.

## [1.12.1] — 2026-09-29

**Fix: a webinar created by `create_funnel` could start at the wrong time. Executed live on the test account.**

- **`create_funnel` kind:webinar:** `webinar.date` was passed through as the end date with whatever offset the caller
  gave. So a caller outside the webinar's timezone (its own refusal text even suggested "+08:00") created a
  "10:00 New York" webinar at 02:00 UTC. That is GHL's own browser-offset trap, reproduced inside the tool.
  `webinar.date` is now the calendar day ("YYYY-MM-DD"). The start time is converted from `webinar.timezone` to UTC,
  DST included. An ISO instant is still accepted when its offset agrees with the timezone; a disagreeing offset, a
  time that falls in a DST gap, or a non-IANA timezone is refused. The created session is read back and must match.

## [1.12.0] — 2026-09-29

**Two new tools: roll a workflow back to an earlier version, and switch a Conversation AI agent on or off per channel
without touching any other agent's routing. Fix: opportunity triggers filtered by pipeline stage were refused by GHL.
Each change was executed live on the test account.**

Workflows:
- **New `restore_workflow_version`:** restore a workflow to an earlier version, as a draft. It targets the workflow by id
  AND current name. The preview shows the version number and the step, trigger, settings and name changes. It refuses
  what the builder refuses: a published workflow, contacts still in a step, or the current version. It runs the
  builder's sequence (triggers replaced, content restored with forceDraft) and reads back.
- **Fixed — opportunity triggers with a pipeline-stage filter were refused by GHL** ("Invalid value for the 'Pipeline
  Stage' filter"). The dependent stage row is now written with the builder's operator and title; the "in pipeline"
  parent is required. `pipeline_stage_updated` fires both on a move into the stage and on a create in it.
- Skill: deleting workflows and publishing from the list are pointed to the UI; restore from the Deleted tab is
  documented. 🔴 A test run on a DRAFT executes for real, sends included. The time window holds sends only.

AI agents:
- **New `set_agent_deployment`:** write one agent's channel routing row (Conversation AI → Deploy): create it or update
  it. It reads the whole routing table before and after and fails unless every other agent's row is byte-identical. It
  refuses ambiguous targets and impossible identifiers, lists other agents whose tag audience would collide, and never
  deletes: a row is turned off with `enabled: false`. Proven with disabled rows only; no live channel was touched.
- Skill: routing writes go through the tool. Tag filters ARE editable in the builder (Has tags / Doesn't have tags,
  AND/OR). There is no AI simulation tab and no per-row hours.

Funnels & websites:
- Pointed to rather than authored: webinar schedule, recurrence and notifications (a one-off webinar is stored with
  the SAVING browser's UTC offset, not the webinar's timezone), and Widget Marketplace widgets.

Catalogue: routing-config rows corrected to `/agent-deployment/routing-config/*`; webinar, template and email rows added.

## [1.11.0] — 2026-09-29

**Funnel stats in `get_funnel`; fix: a composed video rendered an empty box; workflow settings semantics and agent
actions/plugins docs. Each change was executed live on the test account.**

Funnels & websites:
- **Fixed — a video composed by `build_funnel_page` rendered an empty box.** It was written with a generic empty media
  shape. It now gets the builder's own video shape. A `url` alone is enough, and the player type is read from it
  (YouTube, Vimeo, Wistia, .mp4, or a hosted file). A video with no source is refused. Proven live: a YouTube embed and
  a hosted video that played to the end.
- **New `get_funnel` view `stats`:** per-step page views, opt-ins and sales with step names, plus funnel totals, for a
  date range (the last 30 days by default). Only HOSTED videos report play analytics; YouTube/Vimeo/Wistia report
  nothing. Resetting stats is not offered (irreversible, UI only).
- Skill: video sources, countdown timers that render blank in public once past (a new countdown defaults to today
  00:00 New York; the day timer never rolls over), upsell product snapshots, analytics reads.

Workflows docs:
- Settings semantics, measured: the time window holds SENDS, not every step. allowMultiple governs re-entry after the
  contact has left; a re-enrolment while still enrolled is always skipped. The timezone decides which zone a
  specific-date wait reads.

AI agents docs:
- Agent actions and plugins: the Default plugin is 540 skills in 31 groups; the actions spec/safe-template reads; an
  exclusion row for agent apps beyond Default.

Catalogue: +20 documented routes (industry agents); 3 malformed rows removed.

## [1.10.1] — 2026-09-29

**Correction: `set_workflow_error_alerts` said an empty recipient list alerts nobody. GHL emails every agency and location
admin by default. Plus Managed Agent verification and trap docs. Each change was executed live on the test account.**

- 🔴 **`set_workflow_error_alerts` description corrected.** `users` ADDS recipients. With none set, every agency and
  location admin is still emailed about a workflow error, per GHL's own UI copy (the `sub_account_admin_email` i18n key
  beside the recipients picker; delivery itself not observed). The old text said null or empty `users` meant nobody
  is told. No behaviour change.
- **Fixed — `create_studio_agent` reported AGENT_VERIFICATION_FAILED on a correct agent** when a trigger had no
  `triggerMessage`: GHL fills a per-type default. The tool now leaves it for GHL to fill, names the default in the
  preview, and verifies only what it wrote.
- Managed Agents skill, new traps (proven live):
  - 🔴 "Edit this agent with chat" can re-add the Default plugin (all CRM skills) to an agent built with none, and reset
    starter prompts. Re-read `plugins` after any builder-chat edit.
  - 🔴 Chatting with an agent from its own page is billed; the test panel is free and works on a draft.
  - Agent actions are not stored. Templates create agents with the Default plugin. Generated images and audio land in
    the media library.

Catalogue: +7 documented routes.

## [1.10.0] — 2026-09-29

**Sell a product from a funnel step; If/Else OR branches; email cc/bcc actually sent; Voice rename no longer reported as
a failure; the location guard accepts the flow editor's own saves. Each change was executed live on the test account.**

Funnels & websites:
- **New `edit_funnel` add-step-product:** put a product and price on a funnel step's order form or upsell. It checks
  the price belongs to the product, targets the step by id AND name, refuses a duplicate, previews by default and
  reads back. It returns the step-product id a sell-product button stores. New `get_funnel` view `step-products`.
- Skill: "Buttons that sell" (add to cart, buy now, product collection, sell product) and form/survey/calendar embeds.
  🔴 An order form or form that renders is not one that submits: public submissions are Turnstile-gated, so a test
  order needs a human. 🔴 A survey with no question embedded on a page makes the whole public page error (500); add a
  question.

Workflows:
- **Fixed — email cc, bcc and custom subtype were dropped silently.** They passed validation, then never reached GHL,
  so a send went out with no cc/bcc.
- **If/Else OR:** a branch takes `op: 'and' | 'or'`; the engine could only write AND. An unknown branch key is now
  refused (`operator: 'or'` used to build an AND branch silently).
- **New lint `EVENT_START_RECURRING_SHAPE`:** event-start recurring values must be the builder's numbers and a
  15-minute "HH:mm" time.
- Authoring docs: workflow names, custom-value names and Conversation AI employees ARE resolved by name.

AI agents:
- **`update_voiceai_agent`:** renaming an agent whose prompt contains its name no longer fails with collateral. GHL
  re-writes the name inside the prompt; the tool now reports that as `collateral.retemplated`, and only when the prompt
  change is exactly old name → new name.
- **`raw_request` location guard:** the Voice flow editor's own saves carry a JSON-schema descriptor for locationId
  and empty template ids inside edge snapshots. The guard now scans the descriptor (every value must be your location)
  and ignores an empty id only when nested and anchored by your location elsewhere. A top-level empty id is still
  refused.

Catalogue: +11 documented routes.

## [1.9.2] — 2026-09-29

**Fix: an order form composed by `build_funnel_page` could not be submitted by any buyer.**

- **`build_funnel_page` one-step order form:** it was written with an empty field configuration, so the public form
  rendered only name and email. GHL's own validator then demanded a phone number the form never showed ("Make sure that
  you filled all the details!"), and no request was sent. The order form now gets the builder's own field configuration,
  so it renders every field the validator checks (company, name, email, phone, address, city, country, zip, coupon and
  the payment options). Found by a live submission attempt that created nothing. Note GHL's full-name check wants two
  words of letters.
- Order forms composed with an earlier version need re-composing.

## [1.9.1] — 2026-09-29

**Fix: pages composed by `build_funnel_page`, including `add-store`'s store pages, could not be saved in GHL's page
builder. Executed live on the test account.**

- **`build_funnel_page`:** on every save the page builder recomputes each element's styles and fonts, and reads many values
  without a guard. A tool-composed element missing one made the builder fail with "Error while creating page!" (nothing
  sent). The page could then never be saved in the builder, though the public page kept rendering. 15 element kinds did
  this: nav menus, image feature, FAQ, blog, category navigation, store product list, upsell, collection list, featured
  products, blog subscribe form, the order forms, and the store list/cart/checkout/thank-you pages `add-store` builds.
  The tool now writes the builder's own style and config defaults for exactly those kinds (config values only, never
  content or URLs). Font properties are never written as lists. Proven by differential: all 54 page element kinds and
  all 5 store pages composed on one page save in the builder on the first try.
- If you composed such a page with an earlier version and the builder refuses to save it, re-compose it with this
  version.

## [1.9.0] — 2026-09-29

**Managed Agents authored to proven truth: every trigger and tool, least-privilege plugins, and location-time schedules
refused when mislabelled. Voice agents disclose their post-call defaults. Each change was executed live on the test
account.**

AI agents:
- **Fixed — `create_studio_agent` ignored `plugins`.** Every agent got the Default plugin with all 540 CRM skills (SMS,
  email, contact and opportunity writes), whatever the caller asked for. `plugins: []` now builds an agent with none.
  Every preview names the plugin default (or "none"), the triggers, and that nothing is published.
- **Fixed — only the first trigger was kept.** Several triggers per agent are written (GHL stores them), across all 13
  trigger types. Mixing chat with other triggers is refused, as GHL refuses it. All 7 tool ids GHL offers are accepted;
  unknown ids are refused, because GHL would store them silently.
- **Schedules run in the LOCATION's timezone; the trigger's timezone field is ignored** (proven by differential). A
  schedule whose timezone differs from the location's is refused before anything is written.
- **`create_voiceai_agent`:** the preview discloses the post-call defaults GHL applies (call summary saved as a note on
  the caller's contact, a notification email to all admins), and `postCall.saveCallSummaryAsNote` can switch the note off
  at create.
- Docs: the Agent Studio reference is rewritten to the proven truth. Flow agents are reachable through Voice AI → Flow
  Builder. The Managed Agents AI build is not billed.

## [1.8.0] — 2026-09-29

**Uploaded custom fonts on funnel pages; the merge-tag strictness switches the error message promised now exist; a warning
for invoice merge tags that print "undefined". Each change was executed live on the test account.**

Funnels & websites:
- **`build_funnel_page` typography `{customFontId}`:** use a font already uploaded to the location (Typography → Upload
  Fonts) for the heading or body. An unknown id is refused before anything is written. The font is written exactly as the
  builder writes it, and the public page loads it. Uploading stays in the UI.
- **Fixed — the serving note for a NEW page was wrong.** Measured: on a new step's page the second autosave can turn the
  first version live, and the public page then keeps serving that version through later saves. The note now says so.

Workflows:
- **Fixed — `strictMergeTags` / `skipMergeTagCheck` did not exist.** The MERGE_TAG_UNKNOWN error told authors to pass
  `strictMergeTags: false`, but `build_workflow` / `edit_workflow` had no such argument. Both switches are now arguments,
  passed through to the compiler.
- **Merge-tag lint wording states what was measured:** a tag GHL cannot resolve renders EMPTY with no error in a
  contact-field value (other steps unmeasured). It used to say "will render literally".
- **New warning `renders-undefined`:** 10 invoice address merge tags print the literal word "undefined" when the field is
  unset, which a customer sees. Wrap them in `{{default …}}`.

Catalogue: +5 documented routes.

## [1.7.1] — 2026-09-29

**Fix: merge-tag fallbacks in an email BODY did nothing. They are now written as the builder writes them, and a send
renders them. Executed live on the test account.**

- **Workflow email steps:** a fallback set for a body merge tag (`htmlDefaults`) was passed through as a bare map, which
  GHL ignores at send, so an empty field rendered blank. The compiler now writes the builder's own shape: the cleaned
  map, plus an inline `data-cv-defaults` attribute on the first tag, keyed per occurrence of each variable. The body
  text is otherwise unchanged; tags inside helpers, `{{default …}}` and `#each` blocks are never touched. An attribute
  already in the html is kept. Proven by two sends: before the fix the fallback rendered empty; after it, each
  occurrence rendered its own fallback. Subject fallbacks already worked.

## [1.7.0] — 2026-09-29

**Funnel object operations (clone, archive/restore page, import page, add a working store), share and archived-page
views, and three fixes in the funnel tools. Workflow engine fixes for if/else trigger conditions and Add Task. Each
change was executed live on the test account.**

Funnels & websites:
- **`edit_funnel` clone-funnel:** clones within this location. It refuses a copy name already taken, then finds the copy
  by that name, since GHL returns no id. The copy has no domain. Attaching the source's domain silently renames each
  colliding path with a numeric suffix, which the result says.
- **`edit_funnel` archive-page / restore-page:** GHL's "delete page" only archives. Archive targets id AND expected name,
  and refuses the only page of a step or a running split. Restore reports the page's NEW path.
- **`edit_funnel` import-page:** imports a step or page and reports its public path. Products are not imported.
- **`edit_funnel` add-store:** pre-checks the 10 store paths, creates the store steps AND fills each page with its store
  element. GHL's own create leaves 5 blank pages. The preview discloses that a billing-address checkout makes the builder
  create a "Billing Info" contact-field folder and 7 fields location-wide.
- **`get_funnel` views:** `share` (read-only share status) and `archived-pages`. Creating share links is not offered:
  a share is public, and lower plans cannot remove it.
- **Fixed — `build_funnel_page` compose refused store cart, checkout and thank-you elements everywhere,** even on a store
  step. It now reads the step's real type.
- **Fixed — publish-page / unpublish-page reported VERIFY_FAILED on a write that had landed** when a lookup row lagged. It
  now re-reads, bounded.
- `build_funnel_page` previews disclose the billing-fields side effect whenever a checkout enables billing address.

Workflows:
- **Fixed — an If/Else on a trigger condition was refused by GHL** ("Condition 1 … is missing its field"). The compiler
  now writes the condition sub-type the builder writes.
- **Fixed — an Add Task step authored from the marketplace asset was refused** by the engine's own inner-type gate.
- A JSON webhook body ending in `}}` no longer warns as an unclosed merge tag.
- Webhook-response branching documented correctly: branch on custom_webhook, with `saveResponse: true`.

AI agents docs:
- The knowledge-base skill is brought up to the live proofs: record lifecycle, per-source live table and traps; KB-trigger
  text is optional.

Catalogue: +16 documented routes.

## [1.6.0] — 2026-09-28

**Fix: fonts set through `build_funnel_page` stopped loading the first time anyone saved the page in the builder.
New: page-wide heading and body fonts. Conversation AI docs brought up to the live proofs. Each change was executed
live on the test account.**

Funnels & websites (`build_funnel_page`):
- 🔴 **Fixed — fonts lost after a builder save (bl-267).** A font set with `css.font` / `styles.fontFamily` was written as
  a literal family. The builder's save recomputes the page's font list from font VARIABLES only, so it dropped those
  faces, and the text silently fell back to a default font. Fonts are now written the way the builder writes a
  picked font (a `:root` variable plus the page font list), so they keep loading after any save. Before a builder
  save, pages render exactly as before (proven side by side). Two spellings that map to one font variable are refused.
- **New page typography:** `typography: {headlineFont, contentFont}` (compose, and the edit `page` op) sets the page's
  heading and body fonts in the builder's own shape. An element can use `font: 'headline' | 'content'`, which is
  refused when the page has no such typography. Proven through a builder re-save.

AI agents (Conversation AI) docs:
- Six action types live-proven with per-type caps. Action update/delete executed. KB-trigger text is optional (editor
  1000, server caps at 4 triggers). The old "required, 10–500" was wrong.
- New "Around the agent": list paging (limit ≥10; skip/page refused), folders, duplicate (drops the response style),
  dashboard metrics enum, test chat (fires only Stop Bot), primary agent. Form bots are API-only now.

Catalogue: +6 documented routes (Conversation AI folders, move, duplicate).

## [1.5.0] — 2026-09-28

**Funnel page structure, motion and popups through `build_funnel_page`; an SMS-template lint; the manual SMS/call
steps' real fields; Agent Logs sort trap. Each change was executed live on the test account.**

Funnels & websites (`build_funnel_page`, compose and edit):
- **Sections:** sticky (top/bottom), width (full / wide / mid-wide / small) and full-width rows. `set` on a section id
  changes them in place.
- **Animations:** entrance animations on any element (21 animate.css effects, with duration, delay, scale and easing)
  and hover animations on buttons. The CSS is compiled byte-for-byte as the builder compiles it. Proven by the builder
  re-opening and re-saving a tool-built page to an identical stylesheet.
- **Popups:** `popups` (compose) and `append-popup` (edit), with a button's `openPopup: "<popup name>"`. The tool writes
  the popup's page-level box CSS; without it a popup renders at content width. It refuses an empty popup (GHL never
  shows one) and an `openPopup` naming a popup the page lacks.
- Traps now in the skill: the builder's first save on an API-built page adds an empty popup and recompiles the
  stylesheet; opening an empty button's settings silently rewires it to open a popup; a themed button's radius is
  overridden by its compiled rule.
- Pointed to rather than authored: element themes, brand-palette colours, column layout knobs, saved section/element
  templates and global sections.

Workflows:
- **New lint `SMS_TEMPLATE_OVERRIDES_BODY`:** when an SMS or manual-SMS step has a snippet template, GHL sends the
  template's text and ignores the body. Proven live.
- **Manual SMS / manual call:** their real drawer fields (template, URL attachments, custom assignee) are accepted; they
  were refused as unknown keys.
- The step catalogue is fully regenerated. New: GHL's newer default AI-agent model, time-only if/else operators, two
  trigger filter checks and two new merge tags.

AI agents:
- **`list_agent_sessions`:** sorting by `durationMs` returns a note, because GHL's order for that key is not a true sort.
  The description gains two more traps: `agentName` is a substring match, and Conversation AI Test-panel chats are
  never logged.

Catalogue: +6 documented routes.

## [1.4.2] — 2026-09-28

**Workflow steps that work in GHL are no longer refused or falsely warned about: Edit Conversation and AI Generate
Image. Plus Voice AI docs on what the current builder offers. Each fix was executed live on the test account.**

Workflows:
- **Edit Conversation:** its declared `archive` option was refused at build and at publish. The gate checked it
  against a dead native card instead of the live asset. Its read/unread values now compile to the booleans GHL's
  validator requires; an omitted `read` used to compile to a refused `"true"`.
- **AI Generate Image:** `{{workflow_ai_generate_image.N.image_url}}` (and `image_file.path` / `image_file.name`) no
  longer warn that they "render literally", and dynamic reference images no longer warn that they "move nothing".
  Both work at run time. A reference to a missing producer step still warns.

AI agents (Voice AI) docs:
- What the current builder offers and no longer writes: WhatsApp is only a hosted custom action; basic data
  collection is gone; Edit with AI and the prompt evaluator are legacy-only; agent templates are marketplace apps,
  whose install is an OAuth grant on the location, so they are pointed to rather than authored.
- Voice chat widgets: the create and connect bodies, and what connecting writes on both records.

Catalogue: +7 documented routes; one host corrected (ai-supervisor registration is on services, not backend).

## [1.4.1] — 2026-09-28

**Correction: `build_funnel_page` `seo` now writes through GHL's REST route. 1.3.0 said no such route existed; that
was wrong. Plus a credential-guard fix for workflows. Each change was executed live on the test account.**

- **`build_funnel_page` seo:** it writes the page record through `POST /funnels/funnel/funnel-page/{pageId}`, the route
  the builder uses for "Edit page details". The name and url it sends are the values it read just before. After the
  write it verifies them unchanged, and a mismatch reports a possible concurrent rename. The Firestore write 1.3.0
  used, and the second credential it minted for it, are gone. Behaviour for callers is unchanged: SEO is merged,
  verified, carried in every save, and published with `publish:true`.
- **Workflows credential guard:** an empty value under a secret-named key (the ChatGPT step's `apiKey: ""`, which
  makes GHL use its own key) is no longer refused as a credential. An export no longer turns it into
  `"<redacted>"`, which would have stored that literal as the key if written back. The same applies to a webhook's
  explicit no-auth object. Every non-empty value is still refused on write and redacted on export.

Catalogue: +4 documented routes (blog site create, funnel blog list, update-funnel-and-page, Voice AI action↔agent).

## [1.4.0] — 2026-09-28

**New `create_funnel`, so a funnel or website can be built without first clicking in GHL. Funnel split tests and
funnel deletion. `find_ghl_site` no longer misses sites past the first 100. Voice AI system-prompt sections. Each
change was executed live on the test account.**

Funnels & websites:
- **New `create_funnel`:** create an empty funnel, website, store, webinar or blog. Store and webinar use GHL's own
  blank templates, the same path as the UI's blank option. It refuses a name already on the location, previews by
  default and reads back after creating. Note: every blank store's Contact Us page embeds a form from GHL's template
  account, which your location can't read; replace it.
- **Fixed — `find_ghl_site` false "not found":** it read only the first 100 funnels and websites, so on a larger
  account it could miss a site that exists. It now walks the whole list. New `list:true` (filters `type`, `search`)
  lists every funnel and website.
- **`edit_funnel` split-test:** add a variation (the path is checked free first), start with a control-traffic split,
  declare a winner. The losing page is archived, as in the UI. Only the exact-case path splits.
- **`edit_funnel` delete-funnel:** targets id AND expected name. It refuses while any step is still serving, naming
  the paths to unpublish first, and reads back after. GHL itself deletes a live funnel silently, and the edge keeps
  serving the dead page for about a minute.
- **`edit_funnel` update-step** also renames the step's page record, as the UI does, so the builder's page title no
  longer drifts from the step.
- Items no tool offers now point to where they live in GHL: folders, the bare create-page route, the autosave
  toggle, schema markup, geo-location and Build with AI.

AI agents (Voice AI):
- **`update_voiceai_agent` prompts:** edit the system-prompt sections (personality, appointment booking, date/time,
  numbers/email, email confirmation). Each section is merged in, `null` resets it to Default, and every section is
  verified. GHL stores exactly these five. A write to endCall / greetingRule answers 200 and is dropped, so the tool
  refuses them and names where those settings really live. `disabledPrompts`: a non-empty array replaces the list.
- **`create_voiceai_agent`:** the action report now names each Voice action's type (it showed `type: null`).
- Voice skill: the engine is live-proven through the tools (current truth replaces a stale "not exercised" section);
  a table of raw routes and their traps; the s2s price estimate route; what the builder's Save writes; post-call
  workflows ≤10.

Catalogue: +8 documented routes (Voice AI voice library, translate, prompt-validate, performance-report settings,
s2s tokenizer).

## [1.3.0] — 2026-09-28

**Fix: publishing a funnel page through `build_funnel_page` no longer strips its SEO title and description. New:
`edit_redirects`, plus page-level SEO, tracking code, CSS and background. Five workflow-engine fixes. Each change was
executed live on the test account.**

Funnels & websites:
- 🔴 **Fixed — SEO stripped on publish.** Pages published with `build_funnel_page` `publish:true` (v0.70.0–v1.2.0)
  went live without SEO meta, so they show no `<title>` or description. Every save the tool sends now carries the
  page's current SEO, and a compose publish refuses when that SEO can't be read. **Re-save SEO on pages you published
  through the tool:** `build_funnel_page` `seo` + `publish:true`, or the builder's SEO panel, then Publish.
- **New `edit_redirects`:** create, retarget or delete a domain URL redirect (a 301). It refuses GHL's reserved paths
  and paths a funnel step already holds. Update and delete target exactly one redirect whose id AND path match. It
  previews by default and reads back after writing. Redirects forward the query string to the target.
- **`build_funnel_page` `page` op:** tracking code (head and footer), custom CSS and page background. **`seo`**: title,
  description, keywords, author, image, custom and canonical meta, and language. SEO is written where the builder
  writes it: to the page record directly, and onto the published version. Edit mode's `publish:true` publishes the
  version the edit created and verifies it live.
- **`find_ghl_site` `includeRedirects`:** domains, redirects and 30-day redirect clicks.

Workflows:
- **Internal notification with no recipient is now refused.** It used to default to every user on the account.
  Name the recipient; 'all' still works when written out.
- **Create/update contact:** rows carry the titles GHL's Email/Phone rule reads. The object-map `fields` form in the
  authoring docs compiles instead of crashing.
- **Webhook "no auth"** (`authorization: {type:'NONE', data:null}`) can be authored. Any other authorization value is
  still refused as a credential.
- **`pinWebhookSample`** set in the IR is honoured.
- **New lint (build warning + `check_workflow`):** find-contact / create-update-contact steps where runs already carry
  a contact. GHL skips them there, and a skipped find takes the FOUND branch.

Catalogue: +1 documented route (Voice AI prompt suggestion).

## [1.2.0] — 2026-09-28

**Funnel pages can be edited in place, and speech-to-speech Voice AI agents can be tuned — plus three false failures in
`update_voiceai_agent` removed. Each change was executed live on the test account.**

Funnels & websites:
- **`build_funnel_page` edit mode:** `set`, `append-section` and `remove-node` change an existing page instead of
  rebuilding it. The page is targeted by id AND step name, and every change is read back by value.
- **`build_funnel_page`:** it no longer overwrites an element's visibility or custom class. Blog, gallery and upsell
  elements get the builder's defaults. Buttons accept all 19 actions the builder offers (8 before).

AI agents (Voice AI):
- **`update_voiceai_agent` s2sBehaviour:** set Thinking Mode (`responseDepth`), Eagerness (`vadEagerness`) and
  `languages` on a speech-to-speech agent. It is refused on any other agent before anything is sent. `languages`
  replaces the stored list, written as base codes (en-US → en), which is how GHL stores them.
- **`update_voiceai_agent` sessionVariables:** these are now merged by name into the stored list; `{name, remove:true}`
  removes one.
- **Fixed false failures on speech-to-speech agents.** A prompt or welcome change came back as "collateral changed"
  (GHL recounts a token total on every save). A voice change came back unverified: GHL stores that voice in
  `s2sBehaviour.voiceId`, and the tool read the text-to-speech voice. Both writes had applied.
- Voice skill: test calls write to the signed-in user's own contact, duplicating an agent loses settings, and the
  language-code and settings bounds as measured.

Pipelines & opportunities:
- The searchable-fields exclusion is now stated in three places (the skill table, a `get_pipeline_forecast` pointer
  and the overlay). The skill also gains traps for import, card configuration, lost reasons and searchable fields.

Catalogue: +26 documented internal routes (voice-ai calls, folders, duplicate, bulk delete; funnels domains, redirects
and stats; bulk import; user preferences; ai-supervisor).

## [1.1.2] — 2026-09-28

**`update_voiceai_agent` could not change an AI disclosure at all; fixed, with three more workflow-engine and Voice
AI fixes — each executed live.**

- **`update_voiceai_agent`:** every `aiDisclaimerConfiguration` change failed (422). GHL reads the object with a key
  it refuses on write (`isGreetingMessageDynamic`), and the tool echoed it back. The key is now dropped from the body,
  and a spec that sends it is refused before anything is written. It also refuses `backchannelFrequency` outside
  0–1: the voice provider rejects such a value only after GHL has already stored it.
- **`create_voiceai_agent`:** an SMS action now sends the body GHL's builder sends (message and message type); the
  old two-key body was refused by GHL.
- **Wait steps:** "jump to a specific step" and reply/email-event targets can be written by step reference, so they
  can be built at all; waits with a dynamic duration (a merge tag) keep it — GHL honours it at run time, and
  `edit_workflow` no longer strips it from waits built in the UI.
- **Update contact field:** "add to field" is a real mode and no longer warned as unknown.

## [1.1.1] — 2026-09-28

**The 1.1.0 server bundle carried the build machine's folder paths in 311 comment lines; this build carries none.**

- `dist/server.mjs` rebuilt from a normal checkout. 1.1.0 was built in a worktree whose `node_modules` was a symlink,
  so the bundler wrote each dependency's resolved absolute path into its module comment. Behaviour is unchanged —
  only comments differ. A new test fails any bundle holding an absolute path into `node_modules` or this repo.
- `update_voiceai_agent`: switching `llmModel` to or from a speech-to-speech model changes the provider and its
  settings on GHL's side; the tool now reports those as the model's own cascade (`data.collateral.cascade`), not as
  unexpected changes. Any other field moving is still reported as collateral.

## [1.1.0] — 2026-09-28

**Five new tools for pipelines, funnels and Voice AI, and fixes to the workflow engine and the Conversation AI
tools — every change executed live on the test sub-account before release.**

New tools:
- **`edit_pipeline`** — rename a pipeline, add, rename or reorder stages, set colours and win probabilities, without
  the stage list being replaced by accident. It checks the pipeline by id AND name, previews by default, and
  refuses to remove a stage that still holds cards unless you say where the cards go (it then moves them, waits
  until the stage is empty, and reads the result back).
- **`get_pipeline_forecast`** — the Forecast screen as data: summary, timeline, drill-down and slipped deals, with
  pipeline, stage and owner NAMES beside GHL's ids.
- **`update_voiceai_agent`** — change a Voice AI agent's prompt, voice, model and call settings. GHL merges partial
  updates. When the voice provider refuses a value GHL has already stored, the tool writes the previous values back
  and reports each value sent, stored and restored (`PROVIDER_REFUSED_BUT_STORED`); a write-back that does not verify
  is its own loud error naming the fields that now disagree (`PROVIDER_REFUSED_RESTORE_FAILED`). Attaching a knowledge
  base is modelled as the action GHL mints for it, so its prompt is verified where GHL stores it.
- **`get_funnel`** — one funnel's summary, public paths, settings, versions, security headers, events and cookie
  consent.
- **`edit_funnel`** — funnel settings, create / clone / move / reorder / delete steps, publish and unpublish a page
  (404 or redirect), and security headers. A step created without a domain is refused (it would 404 in public).

Changed:
- **Company and custom-object workflows are validated against their own step list.** GHL serves a different
  marketplace catalogue per workflow type; `build_workflow`, `edit_workflow`, `repair_workflow` and
  `check_workflow` read the right one (a company step used to be refused as unknown).
- **Behaviour change — a native "Create opportunity" no longer counts as binding the card.** An "Update
  opportunity" after it was silently skipped by GHL at run time; such a spec is now refused with
  `OPP_UNASSOCIATED` and pointed at the create step that does bind.
- `workflow_goal` conditions get the id GHL requires; an opportunity-status trigger without a status row is refused
  before publish; `check_workflow` flags two formatter settings GHL saves and then skips at run time.
- **Conversation AI:** TikTok and Email channels accepted; model, response length and business name settable;
  the summary is sent whole; GHL's full error text is returned; a create where some actions fail reports the
  partial build (`AGENT_PARTIAL_BUILD`) instead of looking like success; Stop Bot needs at least two examples.
- `build_funnel_page` re-reads before reporting sections missing (GHL's read-back lags a landed write).
- `raw_request` refuses a pipeline reorder with no target position (GHL moves the pipeline anyway).
- Skills corrected against live runs: Conversation AI, Voice AI, knowledge base, pipelines (with a traps
  reference) and funnels. Each lists what GHL can do that the plugin deliberately does not author.
- The endpoint catalogue gains about 110 live-documented routes.

## [1.0.8] — 2026-09-25

**Three silent failures fixed, all found by re-running 41 tools live.**

- **`create_convai_agent` refuses a prompt-based bot with no goal, personality or instructions.** A bot
  created that way can never be updated: GHL answers 500 to every later update, even one that adds a
  goal, and part of the update still saves. Any one of the three fields is enough. `update_convai_agent`
  now refuses such a bot before sending anything (`AGENT_UNUPDATABLE`).
- **A bot rename now verifies.** The verifier compared `employeeName`, which is how the name is written,
  with a record that reads it back as `name`, so every rename reported "unverified".
- **AI Studio returns the builder's question.** A generation that paused to ask something has no build
  status, so `generate_studio_site` and `get_studio_generation_status` reported "still running" until
  they timed out. They now return the question, ready for `answer_studio_question`.

**`build_workflow` and `edit_workflow` refuse two merge tags GHL accepts and then drops.** A bracket
index into a webhook response (`…numbers[0]…`) makes GHL skip the whole field write. A Custom Code tag
without `.output.` renders empty. The error names the working form. `strictMergeTags: false` turns it
into a warning.

**The Custom Code card now describes the real runtime, and corrects 1.0.6/1.0.7.** Those releases
said Custom Code has no network. It does, through GHL's `customRequest` helper
(`get/post/put/patch/delete/head/options`, returning `{data, headers, status}`). A failed call throws a
string that `JSON.parse` turns into `{status, error: <body>}`. Also built in: `fileDownloader`, `_csv`,
`_base64`, `_uuid`, lodash and moment. The `_cache` helper exists but every call fails. Scripts stop
after 60 seconds. Python runs with `requests`, `pandas` and `numpy`, and blocks `os`, `sys` and names
starting with `_`.

**Every stale tool proof is current again.** All 41 tools were re-run live, and the workflows suite
passed 339/339.

## [1.0.7] — 2026-09-25

**The `custom_webhook` and `custom_code` type cards now carry the warnings 1.0.6 announced.** 1.0.6 put
them on the corpus pages, but in sections the card builder does not read, so neither shipped card had
them. Both warnings are now in the cards' notes:

- **`custom_webhook`:** index a response array with a dot, never brackets. A bracket index silently
  skips the whole field write.
- **`custom_code`:** it has no network access. Inputs are `inputData.<key>`, and outputs are
  `{{custom_code.N.output.<key>}}`.

## [1.0.6] — 2026-09-25

**The type cards now warn about two silent failures in workflow merge tags.**

- **`custom_webhook`: index a response array with a dot, never brackets.**
  `{{custom_webhook.1.response.json.numbers.0.phoneNumber}}` renders. `…numbers[0].phoneNumber` fails to
  compile, and GHL then skips the **whole** field write, including every other tag in the same value.
  GHL's validator does not catch this at publish. An array tag written into a field renders
  `[object Object]`.
- **`custom_code`: outputs are `{{custom_code.N.output.<key>}}`.** The form without `.output.` renders
  empty and raises no error. Inputs are read as `inputData.<key>`. A bare `<key>` throws
  `ReferenceError`, and the builder's test fails. At run time an array input arrives as a real array.
  A numeric-looking string arrives as a number, so a phone number loses its `+`. The step still has
  no network: `fetch`, `require`, `XMLHttpRequest` and `import` are unavailable, re-checked today.

All proven live on the test sub-account.

**The workflow tools are re-proven after 1.0.5's engine change.** The full workflows live suite passed
339/339. That brings the eight tools whose proof depended on the compiler back to current:
`build_workflow`, `check_workflow`, `edit_workflow`, `export_workflow`, `get_workflow_digest`,
`list_account_entities`, `publish_workflow` and `repair_workflow`.

## [1.0.5] — 2026-09-25

**An internal SMS notification can go to a Custom Number.** GHL stores that recipient as
`userType: "custom_sms"` with the number in `sms.to`. The engine had no `to` for the SMS channel, so
it dropped an authored number with `NOTIFICATION_KEY_DROPPED`, and the step saved with no recipient.
GHL's validator still answers `valid` on that step. The engine now keeps `to`, checks the merge tags
in it, and refuses `custom_sms` without one, as it already did for `custom_email`. Proven live: the
stored step reads back `{body, to, userType: "custom_sms", attachments}` for both a literal number
and a `{{custom_values.x}}` tag. That is the same shape as 14 steps built in GHL's own editor.

**More workflow behaviour proven live, now in the type cards:**

- **`update_opportunity`** with no associated card does nothing and writes no log row. This happens
  on a run that entered by contact with no Find Opportunity before it.
- **`opportunity_created`** fires for a card made by a workflow's `create_opportunity` step.
- **`opportunity_changed`** filters on an opportunity custom field as `opportunity.<fieldId>`.
- **Tag added:** re-adding a tag the contact already has does nothing. The trigger is not evaluated.
- **A `condition` wait** releases within seconds of the field being set, and takes its timeout
  branch when the field stays unset.
- **`contact_reply` conditions:** the intent check is an AI classification ("looks good" counts as
  schedule-yes), and "contains" ignores case.

## [1.0.4] — 2026-09-25

**Two false alarms in the internal MCP are gone.**

**`build_workflow` no longer calls a container build incomplete.** A `find_contact`,
`find_opportunity` or if/else compiles to more steps than you authored, because the builder adds its
branch and transition steps. The count check required all three numbers to be equal, so every such
build read "LOUD STEP-COUNT MISMATCH" and `partial: true`. It now flags only a real loss: GHL storing a
different number of steps than were sent, or fewer steps compiled than nodes authored. A clean
container build explains its extra steps instead. Proven live: authored 3, compiled 5, stored 5.

**`create_convai_agent` verifies attached actions by id.** The create body sends `actions: []`,
because actions are attached afterwards with their own POSTs. The verifier then compared that empty
list with the re-read, which correctly listed the new action. So every create that had an action
failed with `AGENT_VERIFICATION_FAILED`, and a create whose action was missing passed. It now confirms
that each attached action id is on the agent. Proven live: a bot with a booking action created and
verified clean.

`update_convai_agent` still refuses agent-level `rescheduleEnabled` / `cancelEnabled`, because GHL's own
UI strips them on prompt-based bots. The refusal now says where the working switch is: the
appointmentBooking action's `details.rescheduleEnabled` / `details.cancelEnabled`.

## [1.0.3] — 2026-09-25

**Type cards now carry their whole Notes and Validator sections.** Until now every card shipped only
the first line of each. The card builder's section reader stopped at the end of the first line,
so 238 cards lost everything after their first gotcha and 136 lost most of their validator
description. Now 181 cards carry full multi-line notes and 75 full validators. No card lost the line
it had before. The same fix repairs 41 field cells whose backticks were half-stripped (for example
`` default `English `` now reads `` default `English` ``).

**Workflow behaviour proven live today, now in the cards and the specialist catalogue:**

- **`custom_webhook`:**
  - A **5xx** holds the run on the step and retries: 5 attempts over about 50 minutes, then
    `failed_retry_limit_reached`, and the run carries on with `{{custom_webhook.N.status}}` = 500.
  - A **4xx** fails, and the run carries on at once.
  - A **200 with an error in its body** counts as a success.
  - The catalogue had said "no built-in retry on 5xx", which was wrong.
- **`create_opportunity`** reuses the contact's card in the pipeline, a **lost** one included. It
  reopens that card and overwrites its stage, name and value. Only `allow_multiple: true` creates a
  second card.
- **`inbound_webhook`**: every POST starts its own run, even with re-entry off, because the run starts
  with no contact.
- **`customer_reply`**: two filter rows are ANDed. With no filter it fires on every inbound message.
- **`appointment` trigger**: a Conversation AI booking arrives with "Created By" = `user`, so a
  `customer` filter skips bot bookings.
- **Conversation AI guide:** two bots can share one channel by tag. Only overlapping tag scopes (or a
  no-tag catch-all) conflict with a 409. Include-X beside exclude-X coexists. It also stops saying tag
  matching is unexercised, and that a routing-row PATCH must send the full row: the PATCH merges.

## [1.0.2] — 2026-09-25

**Switching off a wait is refused, because GHL ignores it.** A step switched off with the builder's
⏸ (`advanceCanvasMeta.isDisabled`) is skipped when a run reaches it. It logs `skipped`, "This Action
is disabled.". This was proven live on an SMS and a tag step, and observed on a GoGHL WhatsApp send in
real production runs. A **wait** carrying the same flag still holds the contact for its full time.
GHL stores the flag, validates and publishes clean, then ignores it. The builder never lets you
switch off a wait, goto, drip, goal or branching container. Our engine let you, through IR
`disabled: true`, `setStepDisabled` and `disableStepsByType`. All three now refuse those steps with
`STEP_NOT_DISABLEABLE`, naming the step and what to do instead (delete a wait; switch off the actions
inside a branch). Switching a step back ON is never refused, so a stray flag can still be cleared.

The capabilities index and the editing guide said a disabled step is skipped "for every step type".
They now say what was measured.

## [1.0.1] — 2026-09-25

**Workflow numbering resets per GHL folder** (`ghl-system-conventions`). Each folder starts at `01`,
runs in journey order and has no gaps; a sequence never continues from one folder into the next.
Moving a workflow to another folder renumbers it there. The pre-build document follows suit: workflow
cards are grouped per folder, and a reference to a workflow in another folder carries the folder
(`Booking/03`), because every folder has its own `03`.

**A reporting-page ship no longer marks every workflow tool unconfirmed.** An app entry in the proof
dependency map can now name the tools it serves. The reporting app is scoped to `get_workflow_stats`.
Before, any change to that one GHL page demoted all 36 workflows tools to "unconfirmed" (the console's
"0 of 83 confirmed"). The workflows proofs were re-recorded on that code (339/0).

## [1.0.0] — 2026-09-24

**1.0: the tool interface is now stable, and workflows are at full parity.** All 240 known workflow
routes are explored, and every usable one (83 of 83) is driven by a tool. What is not used carries
its reason on the catalogue row. The workflows live suite passes 339/0 on this code.

From here the version numbers mean something specific:
- **MAJOR** (2.0): a tool is renamed or removed, or its parameters or output change in a way that
  breaks existing callers.
- **MINOR** (1.1): new capability. A surface reaching parity, or support for a new GHL feature.
- **PATCH** (1.0.1): fixes and adjustments with no new capability.

**Three funnel pages that rendered in public but broke the page BUILDER** (console bl-119, bl-120, bl-121;
reported by a peer from live pages). Each case saved with a 201, read back correctly and rendered publicly,
so nothing the plugin checked caught it:
- **`settings.settings.typography` had `fonts` but no `colors`.** GHL runs `Object.keys(colors)`
  unguarded, so the builder hung on LOADING. `buildPageData` now writes the colours GHL-authored pages carry.
  The peer had patched only their installed copy.
- **A button built with no styles saved as `styles:{}`.** The builder's `styleStr` reads `color.value`
  unguarded, so it threw on every render and the page could no longer be saved (422). Button leaves now get
  the `color`, `secondaryColor` and `backgroundColor` keys GHL's own buttons carry, and an authored value
  always wins.
- **Styling a leaf through `css` gave it NO node styles.** The builder canvas showed default type while the
  public page was right. A `css` block now also yields the node styles it implies (colour, font, weight,
  alignment; a button's colours), and an authored `styles` key wins.

`auditPageData` now fails a page missing `typography.colors` and a button with neither colour key.
Unit-tested against GHL-authored page data. The builder-opens check is a browser check and is not part
of this change.

**New read tool `get_snapshot_contents`, and `push_snapshot` stops pointing at the wrong list** (console
bl-133). `push_snapshot` and `check_snapshot_conflicts` told callers to pick asset ids from
`get_snapshot_manifest`. That tool lists what the SOURCE ACCOUNT could put in a snapshot: a superset of
375 assets on the sandbox. `get_snapshot_contents` reads what a snapshot actually carries
(`GET /snapshots/{snapshotId}/assets`, AI rail, companyId). It returns one list per category, with empty
categories named, and both remediations now point at it.

`push_snapshot`'s description also warns that custom fields merge BY NAME, and that a load was seen to
rewrite a same-named field's `dataType` (SINGLE_OPTIONS → TEXT, orphaned options left behind). Diff
`dataType` before and after a load.

Live-proven in the suite (`snapshot-contents-proof.mjs`). A real snapshot returns its 88 rows across 10
categories, and a ghost snapshot id is refused rather than returned as empty.

**A 401 from one endpoint no longer sends you to re-login when the credential is fine** (console
bl-059). A bare 401 used to become `TOKEN_EXPIRED`, whose remediation sends a human to a browser login.
Yet one endpoint could 401 while calls on either side succeeded. Now a 401 that survives the gateway's
retry is checked against a control read on the same credential (`GET /users/?locationId=`, backend JWT
rail). If the control read succeeds, the error is `ACCESS_DENIED`: "the credential is alive and this
endpoint refuses it; do NOT re-capture". `TOKEN_EXPIRED` is kept for a 401 whose control read fails
too.

Live-proven in the suite (`auth-classification-proof.mjs`). `GET /locations/search` answers a bare
401 to a location credential; the tool reports `ACCESS_DENIED`, and a known-good read succeeds before
and after it.

**The privacy gate's name list is synced with the knowledge repo's** (console bl-107). It gains 17 names it
lacked: 14 from the knowledge list, plus 3 spelling variants of harvested accounts. The agency's own account names (the GROM family) stay out on purpose, because this repo
names them in provenance. The gate is clean across 733 files.

**Two new tools** (operator-approved 2026-09-23).

**`copy_workflow_to_location`** is GHL's native Copy to Sub-Account. It copies one workflow into
another sub-account, or into the same one.
- **Preview by default.** It names the source (status, steps), reads the target's real name, and counts
  the workflows there that already carry the name. `confirm:true` writes.
- **The target must be bound.** A write lands in the TARGET, which the location binding (it checks
  `locationId` only) cannot see. So the tool refuses any target outside the registration's bound set,
  and an unbound registration outright.
- **Success is read back, not assumed.** GHL only QUEUES the copy. Success is a NEW workflow id of that
  name appearing in the target, read back with its status and step count. A copy that has not appeared
  within 30 s is reported as queued and NOT done, with a warning not to re-send.

Live-proven on the sandbox into itself (`copy-workflow-proof.mjs`, in the suite):
- both refusal controls hold;
- the preview is exact;
- the copy appears as a new id, a DRAFT at version 1 in the root folder, with the source's steps.

Cross-account and published-source copies are not exercised: live-fire is sandbox only.

**`get_premium_usage`** reads how much premium-action and workflow-AI capacity a location has consumed,
per tier, verbatim from GHL. That is consumption, not the on/off gate. One failed tier never hides
the other. Live-proven on the sandbox (idle account: usage 0).

**Excluded is not unknown: the agent is told what GHL can do even where the plugin does not** (operator
direction 2026-09-23). The operator excluded five capabilities from authoring:
- scheduled pause (3 routes);
- GHL's own in-builder AI (8 routes);
- emailing a log export (3 routes);
- bulk undelete;
- pre-creating tags.

Each now carries that decision on its catalogue row, with an explicit pointer: "IF THE USER WANTS IT: GHL can do it", and where in the UI. The agent learns it in three places:
- **`search_endpoints`:** finds every excluded row. Its description now says a NO TASK NEEDS THIS or
  FENCED hit is a real GHL capability: tell the user it exists and where, never that GHL cannot, and
  never work around it with `raw_request`.
- **The create-ghl-workflow skill:** a new section, "What GHL can do that this plugin deliberately does
  not author", with the UI location for each, alongside the earlier MCP-connections decision.
- **The scheduled-pause tools:** `unpublish_workflows`' description, and `get_workflow_settings`'
  `scheduledPauseNote`. `get_workflow_settings` still READS existing pause windows.

**A step can name any workflow in the account, and a list the engine could not read is no longer
"missing"** (found 2026-09-23 by sweeping every account-list read live). A build or edit resolves names
through about two dozen account lists. The sweep found two that had been silently wrong:
- **Workflows:** one page of 200, while the sandbox holds 1,125. An `add_to_workflow` or
  `remove_from_workflow` naming anything past the first 200 alphabetically came back as a missing
  dependency. The list is now walked in pages of 100 to the envelope's `count`, and it includes the
  121 AGENT workflows it also used to omit (`includeObjectiveBuilder`).
- **Document templates:** asked for `limit=100` and was REFUSED (422, "limit must not be greater than
  21") on every call, so `proposals_estimates_send_document` could never name a template. It now pages
  at 21. The page key `skip` is unproven, because the sandbox has no template. A page that adds no new
  id stops the walk, so it cannot loop.

A failed list read still degrades to an empty list, so an account without a product still builds.
It is now RECORDED, though. A missing-dependency abort names the lists that could not be read
(`unreadableEntities`, "…could not be READ, so a name above may exist and simply be unseen"), instead
of implying the name does not exist.

Live-proven in the suite (`entity-paging-proof.mjs`). The target workflow sorts PAST position 200,
which is the precondition that makes the test mean something. The caller names it and builds, and the
stored step reads back pointing at the target's id.

Seven USABLE-UNUSED workflows routes now carry a written purpose-test decision on their catalogue
rows: the two campaign-trigger reads (their empty answer cannot tell a real id from a ghost), two
agency-wide billing listings, the legacy Campaigns list, the bare census rail (list_workflows is its
proven superset), and the triggers-only save.

**Voice AI agents no longer introduce themselves as someone else's business** (fix). The compiler's
default outbound disclaimer was a literal copied from a capture. It read "this is GROM Digital AU's AI
assistant", so every agent built without its own disclaimer told callers it was that business. The
default now names the agent's own `businessName`: "Hi {{contact.first_name}}, this is <business>'s
AI assistant…". With no business name it says "an AI assistant". An authored
`outbound.aiDisclaimerConfiguration` is passed through untouched, as before.

**No production-account ids in this repo, and a commit gate that keeps it that way** (console bl-175).
Where the agency's former test account appeared as data, it is now a placeholder or a fabricated id of
the same shape. This covers:
- its location id, a user id, and the ids of objects built on it (agent, knowledge base, document,
  funnel, workflow, Facebook page);
- its business name used as test data or as an example value.

Provenance notes keep the account's label. The pre-commit hook now also runs the knowledge repo's
`check-sibling-leaks.mjs --staged`, which refuses a commit that stages any id found in harvested
account data. It runs only where the knowledge repo sits beside this one; anywhere else it prints
that it was SKIPPED, and does not block.

**A Documents & Contracts trigger can name its document template by name.** The trigger's Template
filter (`documentCreatedByTemplateId`) was unknown to the engine's drawer rows. An authored filter
went out with no operator, title or type, and GHL's validator refused it. The row now carries its
measured stored shape (`==`, "Template", select), and `build_workflow` and `edit_workflow` resolve a
template name to its id through `/proposals/templates`. GHL's own Template dropdown is the oracle for
that: its option values are those ids, proven by differential on the sandbox. A name that matches no
template is refused by name. Proven live (`document-template-trigger-proof.mjs`, in the workflows
suite).

Two resolver bugs surfaced on the way, and both affected every trigger filter:
- **A name with no spaces was taken for an id.** The "already an id" shortcut accepts any 16+
  character run of letters, digits, `-` and `_`, so `TEST-CONF-doc-template` or `Spring_Promo_2026` was
  stored as the word. Names are now looked up first; a value that matches no name passes through as
  before.
- **Some id-bearing fields were never recognised.** The check was a `.id`-suffix pattern, which misses
  `twoStepOrderForm.funnelId`, `video.funnelId`, `facebook.pageId`, `payment.global_product_ids` and
  `documentCreatedByTemplateId`. So the build path never reported one of those that failed to resolve,
  and the edit path never resolved them. One shared list now drives both paths.

Five unit tests, each failing on the previous code.

**`copy_workflow_to_location` reads GHL's own copy log, so a failed copy says why.** GHL queues a
cross-account copy. When the copy never landed, the tool could only say "it did not appear in 30 s, do
not re-send". It now reads the builder's Copy Logs on the source account before and after the send,
and picks out this request's row by its new `requestGroupId`. A copy GHL marks `failed` is reported
at once, with the step it stopped at and GHL's per-step messages in `data.copyLog.steps`. Every copy's
result and last step come back in `data.copyLog`. The log trails the copy: in the live run the new
workflow was readable while its row still said `processing`, settling to `success` about 2 s later.
So once the copy lands, the row is re-read for up to 6 s until it settles. The target read-back is
still what proves a copy.
Both routes were proven live on the sandbox 2026-09-23; two unit tests, and the live copy proof asserts
the log row.

**Adding a sticky note is no longer refused over an unrelated broken step.** An `edit_workflow` call
whose only ops are sticky-note ops writes nothing the validation gate judges: notes are their own
resource, and the workflow save is sent only for step or settings ops. The gate still judged the whole
stored document, so a draft that already broke a rule could not take a note, which the builder allows.
Measured on the sandbox 2026-09-23. A note-only edit now skips the gate and reports why in
`preview.validation`; any step, settings or trigger op still runs it. One unit test, which fails on the
previous code; its control shows a step edit of the same draft is still refused.

**Your own publish no longer makes your next edit "stale", and re-reading clears a stale edit.** The
stale-read gate refused an edit whenever the workflow's `version` was newer than the one this project
last read. Publish, unpublish and a settings save all bump `version` without touching a step, so an
agent that published and then edited was refused with `PREVIEW_STALE`. And `export_workflow` did not
record its read, although `editing.md` names it as one, so following the remediation ("re-read it")
with an export left the refusal in place. Both measured on the sandbox 2026-09-23.

The gate now refuses only when a step was added, removed or modified since the last read. When only
the version moved, the edit proceeds with a `VERSION MOVED a -> b` warning; nothing can be lost, because
the commit carries the current document with only the steps replaced. `export_workflow` records what
it read. A graph that did move is still refused, and so is a snapshot with no recorded steps. Four unit
tests; the two new behaviours fail on the previous code.

**An edit of a published workflow no longer inherits the rule violations GHL stopped checking**
(console bl-146). GHL stops checking `validateIfElseCondition`, `validateRouterConditions` and
`validateWaitStep` once a workflow is published (its skipHatch), so published documents carrying those
violations exist. Saving one is judged as a publish, and the `workflow_rules` layer blocked on every
finding. One broken wait in an untouched step therefore refused every later edit of the workflow,
unless the caller skipped the rule wholesale.

For exactly those three rules on a stored-published workflow, an edit or repair is now judged against
the stored document with the same inputs. A violation the document already carries comes back as a
`WORKFLOW_RULE (pre-existing…)` warning and in `validation.rules.preExisting`. The same violation
introduced by the write still refuses, which is stricter than GHL, which skips the rule entirely.

Every other rule still refuses when pre-existing, as the builder does on every save. So does a draft,
and so does `publish_workflow`. A pre-existing `checkFromEmailFormat` still refuses.

Proven live on the sandbox (`published-baseline-proof.mjs`, in the workflows suite). A published,
trigger-less workflow has two identical waits, and only wait A is broken. An edit that leaves wait A
alone goes through with the warning; judged without the baseline, the same edit is refused. A repair
that breaks wait B the same way is refused on `validateWaitStep`, naming B and not A.

The run also measured what GHL's server now refuses on any save, published or not: a stringified wait
window (400 `INVALID_FIELD_VALUE`) and an array `next` on a non-branching step (400
`INVALID_STRUCTURE`). Those two cannot reach a stored workflow any more. The server still accepts a
branching wait whose transition names a missing step, so that is the case the proof stages.

**SMS spam words now warn instead of refusing, as GHL does** (console bl-143). The engine refused
an `sms` body containing a word on GHL's blocked list, and its note said GHL "aborts the save". GHL's
own source says otherwise, in every bundle recovered from 2026-08-21 to 09-18:
- `checkForValidContent` throws `SpamSmsBodyError`, which extends `SaveWarning`.
- A draft saves silently.
- A published workflow shows a warning whose Continue button saves anyway.
- It runs only on ISV-mode accounts.

The list is blunt ('joint', 'pipe', 'pot'), so the old refusal blocked documents GHL saves. The same
list now also WARNS on `messenger` and `instagram-dm`, where GHL's step validator flags it as
`result: 'warning'`. The engine had marked those two types as untouched.

`checkSenderDomainLocalPart` (the other bl-143 rule) is deliberately NOT ported. GHL defines it and
never calls it, so porting it would refuse documents GHL saves.

**`get_workflow_logs` labels removals again.** It read `removedFrom` at the top level of a log row.
Every captured row carries it at `meta.removedFrom`, so every removal came back
`removalOrigin: "unknown"`. The tool now reads both placements. It also names the two measured
shapes: `end-of-workflow` for a run that ended itself, and `conversation-ai-terminal` for a Conversation-AI
`end` or `transfer_bot` node that ended it. The fault was found while re-certifying the flow-bot
nodes live (console bl-041/042).

**Two reference sites GHL's asset check skips are now checked before any write** (console bl-140,
bl-144). GHL's `validate-assets` covers reference SITES, not asset types. It reports a ghost calendar on
an appointment trigger but not on a step. It reads `assign_user`'s `user_list` but not the round-robin
state beside it, which keeps the SOURCE account's user ids after a snapshot load.

The engine now checks:
- a step's `calendarId` (`appointment_booking`, `conversationai_book_appointment`) against the
  location's calendars. The codes are `STEP_CALENDAR_NOT_FOUND`, and `STEP_CALENDAR_INACTIVE` for an
  inactive calendar, which GHL treats as not found where it does check.
- `assign_user`'s `traffic_weightage` keys and `traffic_index[].id` against the location's users
  (`ROUND_ROBIN_USER_NOT_FOUND`).

Findings join the asset preflight in build, edit and repair and in `check_workflow`'s reference scope,
through one shared function (`engine-references.mjs`). They carry the same touched/untouched handling
and the same `ignoreAssetErrors` hatch as the custom-object checks. A list that cannot be read is
reported as NOT CHECKED, never as clean.

Live-proven on the sandbox by differential (`reference-sites-proof.mjs`, in the suite). Each test is the
same step differing only in the id:
- the location's own calendar or user builds clean;
- a ghost id in the same place is refused by code, naming the id.

The catalogue's adopted rows for `/calendars/` and `/users/` keep their ids: a GET row is now owned by a
`list_`/`get_` tool, so declaring a new checker that reads the path no longer renames the row that
`describe_endpoint` addresses.

**`edit_workflow` previews the documents you most need to inspect, and a trigger repair is no longer refused
by the reference it repairs** (console bl-137).

An UNCONFIRMED edit writes nothing, so the field-cap, asset-preflight and validation gates no longer refuse
the preview. Each refusal the edit WOULD meet is named in `data.preview.wouldRefuse` (gate, detail,
remediation), and the message says so. A confirmed edit is refused exactly as before.

The asset preflight and the validation gate now judge the trigger set AFTER the edit's trigger ops. Stored
triggers a `modifyTrigger` replaces or a `deleteTrigger` removes are taken out, planned bodies go in. Before,
a `modifyTrigger` pointing a trigger at a real calendar was refused for the ghost calendar it was replacing,
and the only way through was both hatches, which our own remediation told callers not to use.

Live-proven on a draft with an inactive trigger (`trigger-repair-proof.mjs`, in the suite):
- the preview names the ghost-calendar refusal;
- the same edit confirmed is still refused;
- the repair passes with no hatches, and the stored trigger reads back with the real calendar.

**Custom-object record steps are checked against the object's real schema before any write** (console
bl-167; the operator confirmed clients use custom objects). This covers `create_custom_object`,
`update_custom_object` and `clear_custom_object_fields`. Each referenced object's schema is read (the
object list decides existence, never a 4xx), and the builder's own rules are enforced. Findings join
the asset preflight in build, edit and repair and in `check_workflow`'s reference scope, with the
same touched/untouched handling and `ignoreAssetErrors` hatch.

The rules:
- every field exists on the object;
- the field is named by its ID, which is what the step stores (a fieldKey saves and cannot bind);
- on create, the primary display property and required properties are set;
- a static picklist value is a real option;
- no TEXTBOX_LIST, SIGNATURE or FILE_UPLOAD field is set;
- at least one field, owner or follower is set.

The corpus step pages had the attribute shape as speculation; they now carry the source-derived shape.
Live-proven on the sandbox against a TEST-CONF custom object (`custom-object-proof.mjs`, in the suite):
the field named by its ID builds; the same field named by its fieldKey is refused, naming the ID.

**MCP connections stay a human action, and agents are told so** (operator decision). The plugin does
not create, edit, test or delete MCP-server connections, because a connection stores credentials for
an external server. The four write routes are FENCED with that reason. `get_ai_agent_options` states
it in its description and returns an `mcpConnectionsNote`: when a workflow needs a connection the
account lacks, the agent asks the user to add it in the builder (the AI Agent step's MCP servers
panel), then reads the new `connectionId`.

**New tool `rename_workflow`** (operator-approved proposal). It renames one or many workflows through
GHL's dedicated route, `PUT /workflow/{loc}/rename-workflow/{wid}`. This is the only rename path that
does not re-run the step validator: through `edit_workflow`, a healthy published workflow can refuse
to be renamed by its own stored steps. It is built for bulk-applying a naming convention.
- **Batch:** preview by default, `confirm:true` to write.
- **Local refusals:** it refuses a FOLDER id before sending (the route answers a bare "Not Found" for
  one) and refuses an empty name locally.
- **Read-back:** every rename is verified by reading the name back. A partial batch is reported as
  partial.

Live-proven, including two answers the proposal lacked: a rename DOES bump `version` (2 → 3 on the
sandbox), and it works on AGENT workflows. `proof.mjs` gains `seed`, so a new tool's first
`tool-descriptions.json` entry is written by the proof script too; the single-writer rule holds.

**`check_workflow` now checks the trigger conditions GHL matches BY NAME** (`vocabularyReferences`,
its own key, never in `errorCount`). A `call_status` trigger's `custom_disposition` filter stores the
disposition LABEL; GHL's own source does this deliberately. So a name the account lacks is a trigger
that never fires. Nothing reported it: not GHL's validators, not the asset-reference check, since
there is no id to resolve. A live Call Outcome Router carried two such dead branches, one a
multi-day recovery ladder (console bl-139). The check reads the account's active dispositions only
when a trigger needs them. It reports an exact miss, suggests the account's spelling on a case or
space variant, and reads NOT CHECKED rather than clean when the list cannot be read. The headline
gains a `trigger names:` scope. Live-proven by differential on the sandbox: one real and one ghost
name on the same stored trigger; only the ghost is reported (`vocabulary-refs-proof.mjs`, in the
workflows live suite).

The endpoint catalogue folds five rows that spell a parameter as a known literal value into their
generic route. Four were `billing-config` rows (COMPANY/LOCATION × `{product}`,
`workflow_premium_actions`, `conversation_AI`), and one was `actions/options/conversationai_services_booking`.
Once substituted they are byte-identical wire paths, so they sat uncovered in every denominator
(console bl-166). The fold is VALUE-aware, not shape-aware: a literal only folds when it is a known
value of the parameter it replaces. The shape-only rule claimed 21 false pairs on workflows alone,
including `/workflow/{loc}/trigger` as a copy of `/workflow/{loc}/{workflowId}`. The agency-scope fact
(COMPANY needs an agency credential) moved onto the generic row's note.

An `edit_workflow` refusal made BEFORE anything was sent no longer reads like a transport failure.
Almost every local refusal came back ENGINE_ABORT with "Gateway transport failed before an HTTP
result was available; inspect account state before retrying". That covered missing op arguments,
an unknown step id, an unknown op, a container without `attachTailTo`, and the new `deleteBranch`
refusals. It told the caller a write might have half-landed. The tool now tracks whether any
non-GET request left the process. A throw with nothing sent keeps the ENGINE_ABORT code, and its
remediation says it was refused before anything was sent and nothing was written. Reported by a
peer session (a `replaceInAttributes` without `path`).

## [0.97.0] — 2026-09-23

**`edit_workflow` inserts branching steps as real branching steps.** An insert op carrying a
bare `find_opportunity` (no `onFound`/`onNotFound`) compiled LINEAR: no `cat`, no transitions, a
scalar `next`. It saved, validated and published clean, and at runtime the contact walked
straight through it. The same gate hit `find_contact` and `lc_merge_contact`. Separately,
`workflow_ai_decision_maker` written by its GHL type was never routed to its handler: with
branches it was refused, without them it was linear. All of them now always compile as containers,
through the same `compile()` build_workflow runs. Branch contents can ride in the insert op
itself (`onNotFound: [ … ]`), and `attachTailTo` places the existing chain, as before. Live-proven
on the sandbox: a bare finder inserted before the head of a PUBLISHED workflow read back as a
container, and a run-created contact with no opportunity took the Not-Found branch and not the
Found chain. The proof (`multipath-insert-proof.mjs`) is now part of the workflows live suite.

New engine-gate check **`MULTIPATH_SHAPE`**: a finder, AI decision maker, Conversation-AI
splitter/booking node or split that is not wired as a container is refused on every write:
- `next` is not an array of `transition` children whose `parentKey` is the step;
- or `cat` is not `multi-path`;
- or `convertToMultipath` is missing;
- or `attributes.transitions` disagree with `next[]`.

It was calibrated on 55 stored containers, all of which pass. On a step the write did not touch it
is a warning. The repair for an old linear finder is `deleteStep` + `insertBefore` in one call.

New compile error **`CONTAINER_NOT_LAST`**: a step authored after a container in the same list
used to compile with no inbound edge. It was unreachable, and every layer passed it. A step a
`goto` lands on is exempt.

New `edit_workflow` op **`deleteBranch`** (`{containerId, branch}`): it removes ONE author-defined
branch and every step under it, as the builder's own delete does. That means an if/else conditioned
branch, or a user-defined branch of an AI splitter / AI decision maker. `branch` is the display
name, `__branchKey__` or id. It refuses, by name:
- the if/else None branch;
- the last conditioned branch (use `deleteContainer`);
- any pre-defined branch (a finder's Found/Not Found, a Default Branch);
- a split path, whose weights would need re-balancing.

On a published workflow, contacts parked in the deleted branch are counted in the preview, as with
`deleteStep`. Live-proven on the sandbox by differential (`delete-branch-proof.mjs`, part of the
workflows live suite): a hot-tagged contact took Hot before the delete, and an identical one fell to
None after it.

`find_workflows_using` reconciles instead of trusting `offset`: `POST /workflows/es/search` has no
stable ordering under paging (measured live 2026-09-21 — a 326-row `wait` sweep walked at
offset 0/100/200/300 returned 326 rows but only 300 unique, silently dropping 26 real documents,
while the same query in one call at limit:400 returned 326/326). The tool now dedupes rows by
identity ((workflowId, stepId) in `returns:"steps"`, workflow id in `returns:"workflows"`),
reports `duplicatesDropped`, and reconciles the unique count against GHL's own `count`: a short
result is `complete:false` with a coded `ES_SEARCH_RECONCILIATION_SHORT` warning and the rows move
to `partialWorkflows`/`partialSteps` — `workflows`/`steps` stays `null` rather than shipping a
partial list dressed as a whole one, mirroring `list_workflows`'s existing discipline.

A scheduled pause is a scheduled UN-PUBLISH (measured live 2026-09-23: the start boundary sets a
published workflow to `draft`, the end boundary re-publishes only what the start un-published), and
while it runs the workflow document carries `paused: "workflow-scheduled-pause"` and the pause
config's id in `pauseUpdatedById`. A paused workflow therefore read as a plain `draft`, so an agent
could take it for unfinished work and publish it — silently ending the maintenance window early.
`get_workflow_digest` now shows `pausedBy` (who, and which pause config) while a pause holds the
workflow, and `scheduledPauses` for every window that has not yet ended (from the builder's own
`includeScheduledPauseInfo` switch, which the plugin already sent and then discarded). Neither key
appears otherwise. `publish_workflow`'s preview warns `SCHEDULED_PAUSE_ACTIVE`, naming the pause
config — warned, not refused, since ending a pause early can be the intent.

The endpoint catalogue grew by eight routes that were always in the builder's shipped source, and
lost three that were never real. The miner resolved a URL-template identifier only when it was a
function parameter: `const recordId = config._id` — where `config` also collided with the
app-config base lookup — discarded the whole endpoint, hiding `PUT …/scheduled-pause/config/{id}`.
And a service that builds its base in its constructor (`this.baseUrl = …`) resolved nothing, hiding
a seven-route `hotlinks-template-groups` CRUD surface — GHL's own quick-start template catalogue,
platform-wide and owned by a GHL-internal account, so its six writes are FENCED and its read carries
a purpose-test decision. Documented rows whose absolute spelling INSERTS segments
(`/settings/users` → `/workflow/{loc}/error-notification/settings/users`) now fold into their mined
twin, guarded against ambiguity and against folding into an unresolved `{base}` mount. Nine more
catalogue rows carry the corpus's red-flag traps, including the inbound-webhook receiving URL
accepting and pinning against a trigger id that does not exist.

`validate_workflow` judged the export's redaction placeholder instead of the edit. The ordinary loop
— `export_workflow`, change something, `validate_workflow({templates})` — handed GHL
`authorization: "<redacted>"` on any step with a secret-named field, and GHL answered "expected
object, received string" identically for every edit (measured live 2026-09-23 with three different
webhook bodies): a correct change read `valid: false`. Callers could not work around it, because the
tool-argument credential guard rightly refuses real credentials passed in. Exact placeholders are now
restored from the stored step for that validation only — nothing is written, and only step ids and
paths come back, under `redactedPlaceholders`. A placeholder embedded in a longer string is not
restored (the rest of the string may be the edit) and is reported as `unresolved`. With the verdict
unblocked, the live suite now proves GHL has no JSON rule on a `custom_webhook` body any more — a
merge-field body and a malformed one both validate — so the engine's own narrowed JSON warning is the
only one left.

## [0.96.0] — 2026-09-21

Twelve internal-MCP tools that read over POST — searches, validators (`check_workflow`,
`validate_workflow`, `search_merge_tags`), Firestore's `:runQuery` (the AI Studio history reads),
the agent-log dashboards, and `check_snapshot_conflicts` — were refused on an unbound registration
(`LOCATION_UNBOUND`) even though reads are meant to pass unbound; the location-binding guard's
`classifyCall` used HTTP method as a proxy for mutation, and these tools' reads happen to be
POSTs. Eleven were verified non-mutating and now carry an explicit `readOnly: true` marker that
`classifyCall` honours; `get_studio_preview` was investigated and left refused because its POST
`/sandbox` route provisions infrastructure.

`get_studio_preview` is now labelled **`risk: write`**. It provisions: `ensureSandbox` is
`POST /projects/{id}/sandbox`, beside `createProject` and `putSecrets` in the mutating block. Its
own description already said "provisioning it if needed" and its entry already listed the POST row
in `riskRows`, while the label said `read` — an agent trusting that label would have called it
freely.

## [0.95.0] — 2026-09-21

Redacted-payload write guard: `repair_workflow`, `edit_workflow`, and `raw_request` now refuse any
write whose payload still carries the scrubber's `<redacted>` placeholder — the placeholder is
written by key name on the way out (`scrubSecrets`), and nothing previously stopped it being written
back in over a real credential, with the write reporting success (`roundTrip: true`) because the
document really did store what was sent. No confirm hatch: there is no legitimate reason to write the
placeholder into a workflow. The refusal names the offending step(s) — id beside name — and a
conformance check proves it live in the guard's own words.

`repair_workflow` already carried a narrower version of this check, but it tested the value for
EXACT equality with the placeholder and scanned `attributes` only — so a marker embedded inside a
longer string (`Authorization: '<redacted> ' + inputData.pit`) walked through it. The replacement
matches as a substring and walks the whole payload: it catches everything the old check caught,
plus the embedded class, and still does not refuse a step merely named "redacted".

## [0.94.0] — 2026-09-21

Six already-proven GoHighLevel workflow routes folded into the tools an operator already uses, five
call shapes `raw_request` now refuses outright, and one new write tool. Every item was executed live
on the designated sandbox and proof-recorded before it was called done; the workflows conformance
suite went 201 → 234 checks and `npm test` 2640 → 2688.

- `raw_request` refuses five call shapes that answer 200 and do silent damage: `remove-stuck-statuses` without `statusIds` (evicts everyone at the step), `start-workflow` with an empty body (phantom enrolment), the per-workflow `change-status` door with `published` (skips every validation layer — use `publish_workflow`), the BULK `change-status` door with `published` (same bypass, every id in the body at once — also `publish_workflow`), and `permission/{workflowId}` with no `permission` key (a 200 that changes nothing).
- `raw_request`'s confirm preview now carries `trap` — the catalogue's measured note for the route — so a caller sees "this REPLACES the list" or "this wipes history" before confirming.
- `get_workflow_stats` reports `splits[]`: per-path ENTERED counts for every A/B split step, paths named from the workflow. One extra read per split step, none when there is no split; `includeSplits:false` turns it off. Proven live by differential (0 → 1 on the path the contact's own tag names).
- `build_workflow` and `edit_workflow` run GHL's own From-address check when a spec sets, or an edit patches, a full literal `settings.senderAddress.from_email` (free webmail, missing/invalid DMARC, dedicated-domain mismatch). Advisory — it never blocks a build — and the route validates rather than sends. Per-step From overrides are not covered.
- New tool `set_workflow_error_alerts`: who GHL emails when a workflow step fails, and the on/off switch — location-wide. GHL's route REPLACES the recipient list, so the tool reads, merges, previews, writes and reads back; an add never drops an existing recipient, and an id that is not a user of the location is refused before any write. (`get_account_workflow_overview` already shows which accounts have nobody.)
- Fixed: `get_account_workflow_overview`'s default call (no `includeTriggerCounts`) no longer fails with `LOCATION_UNBOUND` on an unbound registration — the location-binding guard now classifies it per call, like `raw_request`, instead of reading its opt-in POST capability as making every call a write.
- `set_workflow_error_alerts` now REFUSES (`VALIDATION_FAILED`, no write) instead of silently filtering when GHL's own `users` list contains a non-string entry it cannot safely merge — a previously-silent read no longer drops a recipient it cannot understand.
- `get_account_workflow_overview` takes `includeTriggerCounts:true`: per-workflow trigger attempted/matched for the last 30 days, with `neverMatches` on workflows whose triggers fire and not once match their filters. One call per workflow — GHL's count route sums whatever id list it is given, measured.
- `get_workflow_logs` lists every `ai_agent` row's thread in `agentThreads` (thread id only, no extra call). `includeAgentTrace:true` — honoured only together with `executionId` — also fetches each thread's full agent trace. It is opt-in and single-run because a trace is one call per agent row and carries model input/output including contact data.
- Fixed: conformance.mjs's trigger-calendar positive control was picking `list_account_entities`'s first calendar with no regard for state, and had been landing on the one INACTIVE calendar on the sandbox, which `validate-assets` correctly refuses (reported as `ASSET_CALENDAR_NOT_FOUND`) — the control now selects an `isActive:true` calendar read directly off `/calendars/`, and a new pinned-bug check asserts the inactive-calendar rejection itself so it can never regress silently.

## [0.93.0] — 2026-09-19

GHL shipped twenty new first-party steps and triggers through the Add-step panel, not the builder
bundle. Every one of them was refused, mis-shaped or unnumbered by this engine. All twenty are now
authored, and each action that could be run WAS run against a live account, with its effect read
from the service that owns it rather than from the workflow's own log.

### Fixed

- 🔴 **A first-party step stored with `isMarketplaceAction: true` is SKIPPED at runtime.** It saves,
  validates, publishes and enrols clean, then the execution log says *"Action Insufficient Data
  Error - No app integration found for this action"* — the premium-actions worker looked for an app
  id and found `""`. The builder writes `workflowsActionType: "<label>"` for a LABELLED asset
  (`INTERNAL`, `INTEGRATION_AI`) and `isMarketplaceAction` only for an unlabelled third-party one.
  The compiler now does the same, with `stepIndex` when the asset declares `showStepIndex`. Proven
  by differential on one step corrected in place: `skipped` → `success`, the comment read back from
  the CONVERSATION. Nothing before runtime reports the wrong key.
- 🔴 **A first-party step's own output tag was called literal text.** `{{<customVarPrefix>.<stepIndex>.<reference>}}`
  resolves — an AI image step's answer and an AI email parser's author-invented fields both rendered
  in a comment — but the picker lists no such namespace, so the merge-tag check warned all three
  "will render literally". The vocabulary is now the document's OWN marketplace steps, and on the
  edit path `ctx.graphTemplates`, since `compileSubgraph` compiles the edited step alone. A typo'd
  namespace still warns.
- **The build gate was told "marketplace types unknown" on a build that had just read them**, so a
  correct first-party step drew `'x' is not a known step type`. The marketplace index now exposes
  its action keys — `null`, never an empty set, when the assets read failed, because empty would
  turn "unknown" into "ruled out".
- **The drip catalogue rows said the queue was unobservable.** It is observable while contacts are
  queued; enrolment proved it, and the rows now say so.

### Added

- **`stepIndex` is minted per step TYPE**, matching `utils/step_index.ts` — two different AI steps
  are both `.1.`.
- **Catalogue rows** for the managed-agent publish route, the agent dropdown, certificate/badge
  template creation, the issued-badge registry, and the two Add-step-panel dropdown routes. 🔴 The
  per-field options form answers `{options: []}` for a real field and a nonexistent one alike — use
  the all-fields form, which an unknown action key refuses with `400`.
- **Live-suite runs for five first-party actions**, each asserting an effect off another service:
  Update Inventory (stock count), Issue Badge (certificates registry), Grant and Revoke course
  access (the offer's member count), and Add Internal Comments (the conversation). The two AI steps
  are BUILT there and never enrolled — they bill per run.
- 🔴 **A course grant to a contact with NO EMAIL logs `success` and does nothing.** The admin attach
  route answers `200 "queued"` too. The suite's member contact carries a reserved-domain address
  with email DND on, so nothing is sent.

### Changed

- **The `ghl-system-conventions` pre-build example and its spec are restyled** — condensed display
  type, flat panels with a coloured left edge, a light/dark toggle remembered per reader, and
  mermaid diagrams fitted to a 520px window and redrawn once the fonts have loaded. The standalone
  mirror picks it up with this release.

### Proof

Live suite 201/201 on the designated test sub-account, receipt `2026-09-18-2214`; 2640 unit tests.
All 33 workflows tools carry a `current` executed proof. Not proven: the three Jotform panel items
(`INTEGRATION_AI` — no account here has that connection).

## [0.92.1] — 2026-09-19

The workflows live suite had not run for four days. Run before this release, it failed 2 of 144 —
and one was a contract breach that shipped in 0.92.0 under 2622 green unit tests.

### Fixed

- 🔴 **`list_workflows`: an incomplete walk published a partial roster.** A 1-page budget against a
  larger account answered `complete:false` AND one row under `workflows` — a short answer readable as
  a whole one by any caller that does not also check `complete`, which is the exact failure the tool's
  description promises cannot happen. `workflows` is now `null` unless the walk is complete. The rows
  it did read are real evidence and are kept under `partialWorkflows` (always present; `null` on a
  complete walk).
- **The live suite could not tell a failed read from a moved version.** "version 3 -> undefined" was a
  read-back that did not answer, reported as though the refused edit had written. The read is now
  asserted first and reports its own failure. Not reproduced in two further runs.

### Added

- **Live suite section for `search_merge_tags`** — static inventory, a nonsense-phrase control, the
  with/without-`locationId` differential, and a custom value found by a name read off the account.
- **Eleven workflows reads classified** by hand-argued probes: four proven, five reached with their
  required arguments now declared on the row, one MIS-MINED path (`{base}` is the services host, not
  a segment: `GET services…/events-management/events/options`), one dead in GHL's own source.

### Proof

Live suite 149/149 on the designated test sub-account; 30 of 32 workflows tools carry a `current`
executed proof. Not proven: `pin_webhook_sample` (needs an inbound-webhook fixture),
`fast_forward_contacts` (unprovable by policy — it moves real enrolments).

## [0.92.0] — 2026-09-18

Four guesses replaced with measurements. Two of them were guesses *in the proposals for this
release* — what GHL's server does to a trigger filter, and which billing field gates a premium
step — and both were wrong until they were checked against a live account.

### Added

- **An unknown trigger filter field is no longer passed through silently.** GHL stores a filter it
  does not understand with the same 200 as one it does. 🔴 It was believed the server "enriches" a
  recognised filter with `title`/`type`; it does not — those are written by the CLIENT (the builder
  UI, or this compiler's `expandFilter`), and the server stores `conditions` verbatim. Proven live:
  an invented filter read back bare and byte-identical. So the check is at compile time:
  `TRIGGER_FILTER_UNKNOWN` warns when a field is in neither row source. There are now two, because
  the recovered drawer model misses 9 of 35 UI-stored rows (pipeline stage, lesson, category…) and a
  model-only warning would be wrong 26% of the time: `catalog/observed-trigger-filters.json` holds
  the shape (never a value) of what UI-built triggers were seen to store, and lean filters on those
  rows are now FILLED with their title/type instead of being sent bare. Warn only, never block.
- **Preflight reads premium opt-in instead of reporting `checked:false`.** It makes the builder's
  own call — `GET /saas-billing-v2/billing-config/LOCATION/{loc}/{product}?optIn=true` for both
  product keys — which a location Bearer reaches with no `companyId`. 🔴 `config.enabled` is NOT the
  gate (false on every sub-account of an agency whose premium steps run daily; it tracks
  rebilling); `config.optIn` is. 🔴 The `optIn` query param changes the answer by its PRESENCE, not
  its value. `optIn:false` is reported `ok:null`, never `false`: the builder falls back to a
  reselling subscription this rail does not read.
- **Preflight `sms_readiness`.** A location with a good number can still be unable to send.
  `GET /phone-system/twilio-accounts` — raw fields; only the two booleans GHL names itself
  (suspended, cool-off) set `ok:false`. Status strings are printed, never judged.
- **`reachForYou` on `search_endpoints` / `describe_endpoint`.** The caller's credential class is
  read off the token-id claims, and a result says so only where the evidence does not cover that
  class: `refused` for it, or `unproven-for-your-class` when only other classes reached the route.

### Changed

- **Reach is resolved per credential class, in one place.** The catalogue build merges the reach
  ledger's per-class verdicts with the overlay's into `reach` + `provenFor` + `refusedFor`. An
  unattributable verdict still decides `reach` but is never listed as a class, and `proven-live`
  survives a ledger 200. Catalogue: refused 37 → 33, proven 371 → 378, 8 split rows.

### Fixed

- 🔴 **Seven routes were recorded `refused` and never were** — the two agency billing rosters for
  the second time. A bare `403 Forbidden resource` names no argument; the rosters needed
  `companyId` as a query parameter. Their rows now say so and declare it.
- **Four workflows traps the corpus had in red and the catalogue rows did not carry:** the two
  rosters above, every `/flowguard/*` route (400 without `location_id` hides the real 401), and the
  workflow list (flow bots silently omitted without `includeObjectiveBuilder=true`).

### Not proven

- `reachForYou: 'refused'` is unit-tested only — no location-user credential is held here.
- That a bare filter on a REAL field fails at runtime. The warning says "no client knows this row",
  never "this trigger is dead".

## [0.91.0] — 2026-09-18

Search sent someone at a trap. A peer asked the right question about calendar availability, and
`search_endpoints` ranked first the one field that is accepted, stored and ignored — so they spent an
afternoon re-deriving, by live-fire on a client account, a surface the corpus had mapped two weeks
earlier. Everything here is the catalogue or a description catching up with what was already known.

### Fixed

- 🔴 **`search_endpoints` pointed at the `openHours` trap and hid the working route.** For "set which
  days and hours a calendar is available", it ranked `GET /calendars/{calendarId}` first with the
  summary *"…including team members and open hours"*, offered the bare `/calendars/schedules` path
  that 400s, and never returned `/calendars/schedules/search` — proven, documented, and the real list
  route. Root cause was not ranking: the corpus had the knowledge and the catalogue rows carried no
  summary or note, so ranking had nothing to work with. Four rows now say what is true — the calendar
  row WARNS (in the summary, not only the note, because search reads both) that `openHours` does not
  control availability; `PUT /calendars/schedules/{id}` is named as the way to set hours, with
  `calendarIds` as the binding; the `/search` route is named as the list route; the bare path is
  labelled as the 400 it is. `openHours` inertness is now proven on three sub-accounts.
- **A 200 with an empty body no longer crashes the trigger-ref repair.** `JSON.stringify(undefined)`
  is `undefined`, not a string, so the substitution loop threw *"Cannot read properties of undefined
  (reading 'includes')"* — an `ENGINE_ABORT` naming nothing a caller can act on. Found while chasing a
  peer's report of that exact string on a triggerless build; **that report does not reproduce on
  0.90.0** (run in-process and live) and stays open as console bl-153.

### Changed

- 🔴 **`get_contacts_at_step` and `get_workflow_logs` now say an empty result is AMBIGUOUS.**
  `total: 0` and `[]` are what a healthy workflow returns before it has fired, and also what a
  workflow whose trigger filter GHL never recognised returns forever. Neither tool can tell those
  apart at any call count. A peer's published workflow enrolled nobody and both reads looked benign;
  the tie was broken by reading the contact's own tags. The descriptions say so on BOTH sides —
  "broken" and "fine" are both wrong conclusions available from the same empty answer.

### Added

- **Schema Markup (JSON-LD) is in the catalogue** — `GET /schema-markup/schemas/{schemaMarkupId}` and
  `POST /schema-markup/schemas/save`, absent until now though the app pin was already correct.
  🔴 `/funnels/schema-markup` answers a 403 that reads like a scope refusal and is a wrong-prefix
  signal. Unusually for this platform the validator is real and server-side, so a 201 means something.

### Removed

- **A catalogue row that was never an endpoint.** `GET /email-isv/feature/domain/<a real host>` was a
  concrete VALUE of `{domain}`, minted because the harvester read a measured transcript as a
  declaration. Fixed at source with `harvest:skip`.

## [0.90.0] — 2026-09-17

The `wait` card said eight subtypes; there are thirteen. Everything in this release is a correction
to something the plugin was already saying confidently — which is the worst kind, because nothing
failed while it was wrong.

### Changed

- 🔴 **`wait` has THIRTEEN subtypes, not eight.** `waitValidator` dispatches on `time`, `condition`,
  `reply`, `appointment`, `service_booking`, `rental_booking`, `attendee_event_date`, `overdue`,
  `email_event`, `link_clicked`, `user_replied`, `specific_date` and `recurring_schedule`. The eight
  the card listed were the ones with corpus instances, not the ones GHL accepts — the page was built
  from an older validator capture and five cases have landed since. Same drift class as the
  four-month-stale capture fixed in 0.86.0: nothing *fails* when a new case appears, it just goes
  undocumented and an author never learns the subtype exists. The compiler authors `specific_date`
  in full and does **not** author `recurring_schedule`, `user_replied`, `rental_booking` or
  `attendee_event_date`, and the card now says so rather than leaving the gap to be inferred.
- 🔴 **`specificDatePassed` defaults to the SILENT failure mode, and the card now warns you.** When a
  `specific_date` wait's date is already past, GHL does not strand the contact — it does one of four
  author-chosen things: `next` (released immediately, fails loud), `exit`, `specific_step`, or
  `skip`. `skip` is *"Skip outbound communication"* — the contact still advances, their messages are
  suppressed — and it is what our compiler writes when you omit the key. So a stale date produces
  contacts flowing silently past the wait with nothing reporting it. Author `'next'` explicitly if
  you want a stale date to be visible. A second trap in the same field: the builder's radio falls
  back to `next` for *display* when the key is absent while the model writes `skip` on save, so an
  API-authored step reads in the drawer as something it is not. Always write the key.

### Fixed

- 🔴 **The catalogue was hiding six routes an agency credential reaches.** `reach` is recorded as
  one value per route, but it is a function of *(route, credential class)*. Six overlay rows said
  `refused` — measured on a **location-user Bearer**, as each note has always stated — while the
  live probe ledger said `proven` on an agency-admin credential. Neither record is stale; both
  measurements are correct. The collapse mattered because `search_endpoints` docks a refused row 60
  points, so the tool whose job is finding routes was demoting routes that work. Flipping them to
  `proven` would have lied to a location-user caller instead — a one-way error in whichever
  direction won. Both are now kept: the row resolves to `proven` and the refusal survives as
  `refusedFor: ["location-user-bearer"]`, taken from the overlay note that states it rather than
  inferred. `search_endpoints` returns it, so a caller who hits a 401 can tell "wrong credential
  class for this route" from "the catalogue is wrong" — the second reading sends people re-probing
  what is already known. Refused rows: 46 → 38. FlowGuard, which no credential class here reaches,
  is still refused and still demoted, and a test pins that in both directions.
  This is the narrow fix. The full one — a credential dimension across the ledger, the overlay and
  `console/lib/parity` at once — is console **bl-152**, and is not done.
- **A recorded proof that was the endpoint's null result.** `POST /workflow/{loc}/scheduler-trigger/preview`
  was marked `proven` citing `{success:true, executions:[]}`. That is what it returns for an invented
  field name too, and for a full monthly schedule — byte-identical. It does parse the body (an
  invalid `timezone` answers 400) and it does refuse an empty `conditions` array, so both of those
  survive as real findings; what it does *not* do is discriminate on `conditions`, the only field
  anyone would call it for, and `executions` has never been observed non-empty. The note says so now.
  The general rule is written once in the corpus rather than five times: **an endpoint whose success
  response is identical to its null response is not proven by a success response** — run the nonsense
  control before recording a proof. Five instances of that shape turned up in a single day.

## [0.89.0] — 2026-09-16

An argument that is accepted and ignored reports success while doing nothing. Three sessions hit
that same class in three different places on the same day — a bare array read as an envelope, an
author shape stored verbatim that moves nothing, and an `include` that filters nothing — and one of
the three was ours. It is the class this server exists to refuse.

Two tools also became one, and a second server went away.

### Removed

- 🔴 **The read-only audit profile is gone**, at the owner's instruction. It was a SECOND MCP server
  — its own entry point (`stdio-audit.mjs`), launcher and bundle — publishing seven GET-only tools
  behind two independent locks, registered in one client folder. Removed with it: the registry
  filter, the read-only gateway wrapper, the receipt machinery (`core/audit-proof.mjs`,
  `scripts/audit-canary.mjs`), the policy manifest and its generation/freshness/diff gates, the
  second bin entry and esbuild target, and ~86 tests.
  **Kept deliberately**: `audit-gateway.mjs`, `audit-capabilities.mjs`, `audit-configuration.mjs`.
  Three main-server tools answer through that gateway — deleting modules because their names start
  with "audit" would have broken three shipped tools. Their descriptors, identity inspection,
  shared limiter and circuit, and every completeness contract are untouched.
  🔴 Those three still carry `proof: external-receipt-required` and **nothing can mint that receipt
  any more** — the canary went with the server. The label is now a caveat, not a gate; the README
  and its contract test both say so, because a frozen label pointing at absent machinery is exactly
  the overclaim those guards exist to catch.

### Fixed

- **`npm run build` had been throwing `ReferenceError: AUDIT_OUTFILE is not defined`** since the
  audit removal — the deleted call left its `console.log` behind. It survived two commits because
  the build was run as `>/dev/null 2>&1` with the exit code never read, and nothing downstream
  contradicted it: the freshness gate rebuilds *in memory* from `esbuild-config.mjs` rather than
  shelling out, so `dist ok` was true and meaningless about the script.

- 🔴 **`get_workflow_digest` accepted any `include` value and silently ignored it.** It recognises
  exactly one — `"raw"` — and it only ever ADDS (attaching the untrimmed document, which makes the
  response *larger* than `export_workflow`). It never filtered. So `include:["triggers"]` returned
  the full document while reading like a filter that had been applied, and a peer session abandoned
  a 59-workflow digest sweep over the payload size that request was supposed to have reduced. An
  argument that is accepted and ignored is the same silent-success class this server exists to
  refuse. An unrecognised value is now `VALIDATION_FAILED`, raised **before** the gateway is built
  so a request that was never legal cannot spend a credential read, and the rejected value is not
  echoed back (SC2). The description now says what `include` does and, more usefully, what it
  cannot do. Two tests, one of them the positive control that `include:["raw"]` still reaches the
  read.

### Changed

- 🔴 **`list_workflows` and `list_workflows_complete` are one tool.** Both called
  `GET /workflow/{loc}/list`. The first read a single offset page and never reconciled the total
  the envelope itself reported, so an account with more workflows than the page size got a
  truncated answer that looked exactly like a complete one. The second walked and reconciled but
  exposed **no `status` or `search`** — so a caller had to choose between the filters and a
  correct count. The capability descriptor `workflow_roster_list` had declared `status` and
  `search` as `optionalQueryKeys` the whole time, so carrying them on the walk widened no policy.
  `list_workflows` now always walks, always reconciles, and takes `status`/`search`; the reconciled
  total is then the total **for that filter**. `offset` is gone — it existed only to let a caller
  ask for page 2 and never learn there was a page 3. Registry 88 → 87.
- 🔴 **A hostile `locationId` is now REFUSED rather than encoded.** The old tool interpolated
  `encodeURIComponent(locationId)` into a path and sent the call; the walk binds it through the
  completeness rail, which rejects any path variable that is not a single safe decoded segment
  before issuing a request. Both are safe against path injection — only one declines to address an
  account that cannot exist. Real GHL location ids are alphanumeric, so no legitimate call changes.
  The `VALIDATION_FAILED` contract for a bad `status` is unchanged, and is now asserted at the tool
  boundary so that two invalid statuses cannot return two different codes.
- **The three receipt-gated composites are ordinary tools in the proof system again.** They had
  been excluded from `proofs/` because `core/audit-proof.mjs` governed them with its own expiring
  receipt chain. That file was removed with the audit server, and an exclusion whose alternative no
  longer exists just means "unprovable forever". Their *description* label stays frozen —
  `syncLabels` may not rewrite it — but they accumulate runs like anything else.
- **The conformance suite's cap differential is gone, and says why.** It asserted a cap on one
  listing rail and asserted the other beat it. With one rail left, that comparison would have been
  a tool against itself, discriminating nothing. It now pins the invariant that survives: a
  one-page budget against a larger account must report `complete:false` with a **null** roster (the
  positive control), a full walk must return every row it reports, and a filtered walk's reconciled
  total must be the total for the filter.

## [0.88.0] — 2026-09-16

A loop can save, publish, run, and iterate zero times. GHL knows — its own model source says so —
it just never declared it as a rule, which is why the registry diff that read 22 of 25 chain-order
rules could not see it. Three of the changes below came the same way, from reading a surface we are
not allowed to call: GHL's model source, GHL's own caller, and a validator handing over its filter
vocabulary in a 422.

The other thread is a trap that cost time twice: **two different rails answer "no such thing" with
a 200.** `ok` on those rails means the request was well-formed, never that the thing exists.

### Added

- **`find_workflows_using` — "which workflows contain X", in one request.** `POST /workflows/es/search`
  is an Elasticsearch index over workflow *sub-documents*: one per step and one per trigger, each
  carrying the step's full meta and an ES join back to its parent workflow. Nothing covered it, and
  the question was being answered by exporting all 224 workflows and grepping — which is how bl-136,
  bl-140 and bl-144 were each found. The filter grammar (`docKey`, `docType`, `childNode has_child`)
  was established live against controls, with the validator handing over its own vocabulary on a 422.
  🔴 **Unfiltered, the endpoint reports 4161 on an account holding 224 workflows, because it counts
  DOCUMENTS.** Each mode now states which thing it counted in the payload (`countIs`), and conformance
  asserts `steps >= workflows` — the invariant that makes the two distinguishable at a glance.
  🔴 Attribute search is deliberately **not** exposed: no operator was found that the `meta` field
  accepts, and the errors flip with the value *type*, so the friendlier message is not evidence that
  nested search works. A tool built on it would silently return nothing. console bl-148.
- **`describe_marketplace_action` — what a third-party app action actually accepts.** Its published
  template, declared custom vars, branch config, and — because the schema names the owning app —
  whether that app is installed and OAuth-connected here. Marketplace actions are the step types
  `describe_step_type` knows least about, because their field schema lives on the app rather than in
  the catalogue.
- **`get_ai_agent_options` — what an `ai_agent` step may legally be configured with.** 32 models with
  context window and tool support, the MCP connections available, and the OAuth tokens they bind to.
  An `ai_agent` step stores only a `connectionId` into a separate location-level document, so a
  `connectionId` absent from this list will not resolve — and 🔴 the **10-tool cap is shared** between
  built-in tools and MCP connections, not per-kind.

### Fixed

- 🔴 **A 200 carrying only a `traceId` is not an answer, and the first cut of `describe_marketplace_action`
  fell for it** — returning `ok:true` describing a nonexistent action with a schema full of nulls.
  Caught by running the control, not by the tests. It now reads the *body*. The agent rail is the same
  shape — `{success:false}` inside a 200 — and is now treated as a failure rather than an empty list.
  Related: every marketplace route needs `locationId` as a **query** parameter and answers 403 without
  it, which reads exactly like "install the app"; a sibling set answers 403 "only allowed in staging
  environment", which is permanent. Two different 403s, one fixable by a query parameter.
- 🔴 **A GUESS may not gate a proof.** Workflows read 58 covered / 0 CONFIRMED an hour after a clean
  121/121 live run, every one of its 27 tools demoted by "GHL shipped adPublishingApp 112 → 113".
  `buildDeps` took `tier1.length ? tier1 : list`, and no surface has a tier-1 app, so the fallback
  fired everywhere and every listed app gated whatever its confidence. The guess was *contradicted*,
  not merely unproven: zero of 311 capability rows touch an `/ad-publishing` or `/notification` path,
  and that app shipped seven builds in seventeen days — a signal firing every 1.3 days for an
  unverified reason is not a signal. Confidence `GUESS` is now recorded in the map and never gates.
  An entry with no confidence field is *not* a guess; demoting every unannotated legacy row would be
  the opposite bug. **workflows: confirmed 0 → 58. All surfaces: confirmed 127 → 148, shipped 12 → 0.**
- **The preflight named a file that does not exist.** Cutting this very release, it reported
  `tracked files are modified: HANGELOG.md`. The file is `CHANGELOG.md`. `git status --porcelain` is
  columnar and the first column is a *space* for an unstaged change, so trimming the whole output ate
  the leading space of the first line — and only ever the first, which is why it survived every
  earlier release that happened to list two files. Parsing is now by column, off untrimmed text, in a
  tested `porcelainPaths`, and it reads staged, rename and quoted-path forms the old slice did not.
- **A tool name is not markdown emphasis.** `releaseTitle` stripped underscores along with backticks
  and asterisks, so 0.87.0 shipped as "checkworkflow reported zero broken references on a workflow
  with six". This changelog is mostly *about* snake_case tool names and writes emphasis as `**bold**`,
  so `_` is an identifier far more often than markup. Observed in the 0.87.0 release, not hypothesised.

### Changed

- 🔴 **The two loop rules GHL keeps on its model, not in its registry, are now enforced.** The
  2026-09-15 registry diff found 22 of GHL's 25 declared chain-order rules firing; it could not see
  these two, because they live on `models/actions/Loop.ts` as `itemsError` and `hasErrors`. The
  important one is a **backend rule with a silent failure**, in GHL's own words: the backend accepts
  exactly one `{{ ... }}` expression and nothing else, and *"anything concatenated compiles to a
  string, which then ITERATES ZERO TIMES."* So a loop with items `"{{a}} and {{b}}"` saves, publishes,
  runs and quietly does nothing. The pattern is GHL's own, character for character, and its comment
  says it mirrors the backend rather than adding to it — enforcing it cannot make us stricter than the
  server, only earlier and clearer. Empty items and the loop name are enforced alongside it. **Nested
  loops were not re-implemented**: `loop` is already the first member of `vocab.actionsUnsupportedInsideLoop`,
  so a nested loop fires the existing rule. It was on the gap list and that was wrong; a test now pins
  the existing rule.
- **`skipHatch` is documented as deliberately unimplemented, at the call site.** The fourth block of
  `workflowRules` is consumed nowhere, and the next reader would reasonably treat that as a TODO.
  Implementing it would be a regression: GHL skips three validators when a workflow whose *stored*
  state is published is saved back to draft, which both guarantees broken published workflows exist
  and means our gate is strictest on exactly that population. Adopting the hatch would silently pass
  documents that crash GHL's own backend on `window.start.split`. That is the mechanism behind bl-137,
  not a separate bug.

## [0.87.0] — 2026-09-15

`check_workflow` reported zero broken references on a workflow with six. It had never checked them —
and two of the three fixes below are that same shape: a tool that looked clean while quietly
answering a narrower question than the caller asked.

### Fixed

- **`check_workflow` reported zero errors about references it never checked.** It replays GHL's
  per-action validators, and GHL ships none for the step types where dangling references actually
  collect — a peer session found a workflow whose triggers pointed at a calendar in a *different*
  sub-account, with `check_workflow` calling it clean and `edit_workflow`'s preflight reporting six
  errors on the same document in the same minute. `check_workflow` now runs GHL's own reference
  validator as a third scope and the headline states all three. 🔴 It reports **`asset references:
  NOT CHECKED`** when the check did not run: `validateAssets` fails open by design, so absence of a
  throw is not a clean verdict, and the first wiring of this fix read it as one — a live run then
  caught that, reporting `did NOT run (triggers is not defined)`.
- **`replaceInAttributes` could not reach an array of scalars, and a malformed path aborted the whole
  batch.** `assign_user.user_list` is a bare `UserId[]`; the visitor descended only into arrays of
  *objects*, so every path tried matched nothing while the asset preflight was simultaneously naming
  that step as holding a foreign user id. Guaranteed on every snapshot load: users are not an asset
  category, so a load never remaps a user id.
- **An asset finding with no step attribution rendered as `workflow: …`**, which reads as a
  document-level problem and hid the most useful fact about it — that the reference sits on a
  **trigger**, which is a different repair (`modifyTrigger`, not `replaceInAttributes`). It now reads
  `unattributed (trigger-borne or document-level)`. Not "trigger": a marketplace step's tag warning
  carries a null `stepId` too, so null means only *not attributed to a step*.

### Added

- **`get_workflow_settings`** — the account-level rail the builder itself loads: auto-save,
  workflow-AI, location settings, scheduled-pause config, Eliza users, and (with `workflowId`) that
  workflow's error-notification settings. 🔴 **Every route here answers 200 whether or not a record
  exists, and three answer 200 with nothing** — `workflow-ai` and `workflow-location-setting` return
  `{}`, `error-notification` returns a bare `null`. So each section carries its own verdict:
  `present: true` (a record, which may itself describe zero items — scheduled-pause answers
  `{pauseConfigs: []}`, so counts come off `value`), `present: false` (empty body, and the note says
  this is **not** the feature being disabled), `present: null` (the read failed, with the reason).
  Empty and failed are different states, and the headline names all three populations.
- **`list_workflow_templates`** — the 28 starter recipes GHL offers a sub-account. Answers with a
  bare array; on any other shape it fails loudly rather than reporting zero, because a wrong zero
  reads exactly like an empty account.

### Changed

- **`validateAssets`' coverage note was wrong since August.** It said coverage is *per asset type*;
  it is per **reference site**. Measured against a positive control: the same ghost calendar id is
  **caught** in an `appointment` trigger's `calendar.id` condition and **missed** on an
  `appointment_booking` step's `calendarId`. Triggers are validated, so a clean sweep of the steps is
  not a clean document. The conformance suite now asserts the step-side miss, so the day GHL closes
  it fails there instead of being discovered by a wrong report.
- **Workflow tool proofs re-run after the 2026-09-14 builder redeploy.** Five were stale because this
  release's own code changed the files their proofs hash. Workflows parity: 51 routes covered and
  usable, 58 after the two new tools, **zero stale, zero shipped, zero failing**, every covered route
  confirmed by an executed run rather than a backfilled label.

## [0.86.0] — 2026-09-15

`check_workflow` had been replaying GHL's validators as they stood on **2026-05-17**. Four months of
drift, and the cost was live: it warned on webhook bodies that were correct, and it could not
validate 53 step types at all.

### Fixed

- **The validator capture was four months stale, and nothing could have refreshed it.**
  `catalog/builder-validators.json` was byte-identical to the May capture. `sync-generated.mjs`
  copied it from a fixed path that nothing has written since — `recapture.mjs` creates
  `bundle-<date>/`, and no capture since May emitted `validators.json` at all, because the modern
  extractors emit a *parsed* rule structure while `check_workflow` needs the verbatim bodies it
  evaluates. A new `extract-validators.mjs` recovers them from the entry chunk's sourcemap; the sync
  now reads the newest capture; `recapture.mjs` runs the extractor first, so this cannot lapse again.
- **`custom_webhook` no longer warns `invalid_json_format` on a body containing merge tags.** GHL
  deleted that check on 2026-09-14, saying why in its own source: *"rawData is compiled at execution
  time; merge fields make static JSON.parse invalid on save."* A numeric field takes its tag
  unquoted, so `{"id": {{contact.id}}}` is the ordinary way to write a webhook body and never parses
  until substitution. **We had been warning on every one of them** — our replay had become stricter
  than GHL's, which is the two-oracle rule failing in the direction it exists to catch.
- **The `call` action's timeout cap was 120 seconds; GHL's is 600.** A valid 300-second timeout was
  reported as out of range.
- **`arrayFunctions`, `socialMessage` and `sendEmailAction` regained checks GHL had added** —
  `field_is_required`, the Instagram and Messenger message requirements, and the two page-integration
  checks.
- **Every `wait` step threw `ReferenceError` instead of validating.** GHL's `waitValidator` began
  calling `isWaitStepUnconfigured`, which the replay prelude did not supply. Ported verbatim from
  `wait-validator.ts`. `isEmpty` was missing the same way and took `custom_code` down with it.

### Added

- **53 step types gained a validator**, none lost one. The recovery brought the TRIGGER validators
  with it — `contact_created`, `form_submission`, `appointment`, the `opportunity_*` family,
  `task_added` and 48 more — which the May extractor never produced. 67 validators became 110, and
  the type-to-validator map went from 61 to 114.
- **The workflows conformance suite covers 24 of 27 tools, up from 8.** The reads, the account rail,
  folders and the custom-code sandbox. Two tools stay uncovered *on purpose* and are printed rather
  than skipped: `fast_forward_contacts` is refused outright — it advances real enrolments past a wait
  and fires whatever comes next at whoever is parked there — and `pin_webhook_sample` needs a trigger,
  which this suite builds nothing with by design.

### Changed

- **One endpoint, one catalogue row.** The catalogue recorded a path twice whenever a research note
  wrote it the way a developer types it (`/custom-code/run-test`) and the miner recorded the URL
  actually sent (`/workflow/custom-code/run-test`). 28 such pairs on the workflows surface alone,
  none of which could ever be reached by a tool. Catalogue 1167 → 1139 rows.

## [0.85.0] — 2026-09-14

Every tool now carries a proof record saying when it last passed and what that proof depends on,
and the plugin can re-prove itself live on demand. The honest headline: on the day this shipped,
**9 of 67 records came from an executed run** — the other 58 were carried over from the hand-typed
labels this work replaces, and they say so rather than reading as proof.

### Added

- **Proof records — one JSON per tool under `proofs/`, written only by `scripts/proof.mjs`.** A
  record carries every run (`at`, `result`, `how`, `evidence`, the sandbox's last four characters)
  and the dependencies that can undercut it: the endpoint rows the tool calls, the GHL app builds
  behind them, and its own code. Endpoint identity is `METHOD origin /normalised-path`, never a
  catalogue id — ids get renamed, routes do not. Code dependencies are COMPUTED from the tool's
  block plus its static import closure, excluding the description, so editing a sentence never
  invalidates a proof.
- **Live suites record which tools they exercised, and how each fared.** A receipt now carries an
  `exercised` array — calls, passes, failures, and the failing assertion ids — so
  `proof.mjs from-receipt <stamp>` writes one run per tool the suite actually drove. An assertion
  belongs to the tool whose handler ran most recently, overridable with `log.subject(name)`; a
  read-back tool no longer takes credit for the write it was checking.
- **The `ghl-recheck` skill** re-proves the tools live on the designated sandbox, records a run per
  tool and a backlog row per failure, and **fixes nothing** — fixing is a separate session, started
  on purpose. It refuses to run without `GHL_LIVE_PROOF_LOCATION` set rather than choosing an
  account for you.
- **`validate_workflow` has a proof record for the first time**, from a live run rather than a label.

### Changed

- **A release refuses to ship a tool whose latest proof run failed.** Proof labels are derived from
  the records by `proof.mjs sync-labels`; the catalogue is the one source.
- **`edit_workflow` reports what each op did on its own.** Four replace ops plus a `modifyStep`
  against one step used to collapse into a single `modifiedSteps` entry, so the result could not say
  which replaces matched — the caller had to read the stored version back to find out. `applyOps`
  now returns `opResults`, one entry per op with its own created/modified/deleted ids and, for the
  replace ops, its match count.
- **`update_form_data` keeps existing flat copies equal to `form`.** Some form documents carry flat
  `fields`/`style`/`formAction` beside `form` — a malformed save creates them. The tool wrote only
  `form`, so a stale flat copy rode through verbatim. Write both, trust neither: flat keys are kept
  equal to `form` where they already exist, and a clean document never gains them.

### Fixed

- **A run could be recorded as a pass having asserted nothing.** A tool whose handler ran only for
  setup arrived as `calls: 3, passed: 0, failed: 0` and was written as a pass, resetting its 30-day
  freshness clock. An entry with no assertions attributed to it now records nothing — and its
  inverse, a failure attributed to a tool whose own handler never ran, is no longer dropped.
- **The per-tool pass/FAIL report survives a mid-loop write failure**, so a schema violation on the
  second tool no longer swallows the first tool's result — the list the recheck skill files
  backlog rows from.
- **Refreshing a proof label no longer eats the evidence floor.** `sync-labels` rewrote the
  description with a pattern that ran to the semicolon, so a `, floor: …` clause between the proof
  and the `;` was swallowed. The floor is the WEAKEST evidence behind a tool and the proof is the
  strongest — dropping it makes a tool read stronger than it is, which is the over-reading these
  records exist to prevent. It hit `build_workflow`, `edit_workflow` and `publish_workflow`, two of
  them `risk: destructive`; all three are restored.

## [0.84.2] — 2026-09-14

Three silent-success bugs, all found by a live client build: a write that consumed an op and
changed nothing, a trigger that went live unscoped, and an email pointed at a template id GHL
refuses. Each one reported success at the time.

### Fixed

- 🔴 **A trigger authored with `conditions` lost every filter, and the build called it verified.**
  `buildTrigger` reads `filters`; `conditions` is how GHL STORES them, so anyone working from a
  stored trigger reaches for the wrong key — nothing read it, nothing refused it, and a
  `form_submission` trigger meant for ONE form went live firing on every form in the account.
  `ir.mjs` now refuses an unknown trigger key by name (`TRIGGER_KEY`), the way `TOP_KEY` and
  `NODE_KEY` already do one level up, and names `filters` when it sees `conditions`.
- 🔴 **`triggerIntegrity` verified that a trigger EXISTED, not that it says what was authored.**
  It counted rows, then reported "every authored trigger was posted and read back" — true, and
  read as confirmation of correctness. The post-build re-list now compares the filter fields each
  POST carried against the row GHL stored and reports any that are missing, in that direction only:
  GHL seeds conditions of its own, so extra stored rows are expected and never a mismatch.
- 🔴 **A replace op that matched NOTHING previewed as a successful op with an empty diff.**
  `replaceInAttributes` with a path that stops at an array (`branches` rather than
  `branches[].segments[].conditions[].conditionSubType`) consumed the op and wrote nothing — the
  class where the engine's own verifier compares the stored record against itself and passes. Zero
  matches now refuses, naming what it searched and the `[]` expansion. `replaceTag` and
  `replaceFieldId` are judged this way only with `triggers: false`, since otherwise the match may
  legitimately be in the trigger document. Hatch: `allowNoop: true`.
- 🔴 **`template_id: "none"` reached the wire and GHL faulted it like a bogus id.** The string is
  the builder's inline-mode switch, and it is truthy — so the email step took the template path.
  `POST /workflow/{loc}/validate-assets` answers *"Referenced Email Template does not exist or does
  not belong to this location"* for it, while omitting the key is clean (proven live 2026-09-12).
  The handler's own comment already said a literal "none" errors; the code did not. The type card
  claimed "none" was equivalent to omitting — corrected.

### Changed

- **`build_workflow` describes its spec.** The schema was a bare passthrough object, so a first call
  could only fail by guessing: the step list is `graph` (not `steps`), a trigger's rows are
  `filters`, and `locationId` is the tool's own argument, not part of `spec`.
- **`edit_workflow`'s op reference** documents the zero-match refusal and its hatch.

## [0.84.1] — 2026-09-12

All 22 of GHL's live workflow rules are now replayed. 0.84.0 skipped three and gave a reason for
each, and all three reasons were wrong.

### Added

- 🔴 **`validateRequiredTriggersForActions`**: an action needs one of the triggers its GHL metadata
  names (the nine Conversation AI actions, Messenger opt-in, TikTok DM). 0.84.0 said the compiler
  already enforced it; the compiler checks only when it is handed triggers, and skips the check with
  none. Measured live: GHL's validator answers `valid:true` on an AI step with no trigger, and GHL's
  server ACCEPTED the publish (stored status read back `published`). This replay is the only guard on
  the API rail.
- 🔴 **`inboundWebhookTriggerValidator`**: an inbound webhook needs a mapped sample. 0.84.0 said the
  rule read builder state the document does not carry; one read supplies it
  (`GET /hooks/inbound-webhook-request/reference/{triggerId}`, which answers 404 when none is mapped).
  The refusal names the fix, `pin_webhook_sample`. Proven live: refused with no sample, passes once
  one is pinned.
- **`validateIfElseCondition`**: in a workflow Workflow AI wrote (stored `creationSource: workflow_ai`),
  every if/else must be fully configured. 0.84.0 said the engine never meets such a workflow; an edit
  does.
- **Router: unfinished branches and duplicate branches**, ported from GHL's branch model
  (`engine/router-branches.mjs`). Per router the gate reports the first rule broken, in GHL's order.
  The duplicate check reads the stored conditions: a duplicate GHL sees only after rewriting a
  condition on load (legacy date data, a re-bracketed subtype, a date-time custom field) is missed,
  never invented.
- **The From Email check runs on edit and repair**, not only on publish. The sending domain is read
  only when the From Email is not a full address, so an ordinary edit makes no extra call.

### Changed

- The three rules about whether a workflow can RUN refuse on publish (which includes saving a
  published workflow) and warn on a draft. GHL's builder refuses them on every save, but a build or
  an edit can legitimately finish a workflow across several calls: the webhook sample, for one, is
  pinned after the workflow exists.
- Edit and repair read the webhook sample when the workflow is published. A read that fails for any
  reason other than "none mapped" leaves the rule unjudged; it is never refused on our own error.
- A build's rules layer sees every trigger, including a flow bot's entry trigger before its agent
  exists, which GHL's validator is still not shown.

### Fixed

- The reasons for skipping rules were stated in `graph-rules.mjs`, the corpus and the contract test.
  All three are replaced with the replays; `sniffs/validation-contract.test.mjs` defers nothing.
- 🔴 **The census behind the gate's calibration had read one page.** `list_workflows` returns 100 rows
  and says nothing about the rest; the sandbox holds 150, so the 0.84.0 census never saw 50 of its
  workflows. The census scripts now walk every page, refuse to write a partial walk, and record any
  workflow they could not read. Re-run over all 236 workflows and 3,803 steps on three accounts: the
  replayed rules and the engine gate flag nothing outside probe and test flows, and the one published
  hit is a real workflow with no webhook sample mapped, which GHL's builder now refuses too.

## [0.84.0] — 2026-09-12

One validation entry point for every write, because publish had quietly been running fewer checks
than the builder does — and three generators were losing data in silence.

### Added

- 🔴 **One entry point, four layers** (`engine/write-validation.mjs`). Every write — build, edit,
  repair, publish — asks the same function, and the INTENT decides the layers. No path picks its own
  any more, which is how the hole appeared in the first place.
  - `workflow_rules` — GHL's own `WorkflowValidator`, replayed (19 of its 22 live rules).
  - `canvas` — the advanced canvas's stored `advanceCanvasMeta.hasErrors`, which GHL's publish gate reads.
  - `engine` — the classes GHL answers `valid:true` on.
  - `server` — GHL's live validator, differential against the stored document.
- 🔴 **`publish_workflow` runs GHL's own rules and the canvas flag.** It ran neither. Proven live on
  the sandbox: publishing an empty workflow is now refused (`checkEmptyPublish`), and so is a step
  the canvas has flagged. With the hatch, GHL's server ACCEPTED the empty publish — its publish-only
  rules are browser-only, so this gate is the only thing on the API rail.
- **Publishing is a property of the write**: saving an already-published workflow re-publishes it, so
  it is judged as a publish — the builder's own rule.
- **Two new GHL rules replayed**: `validateRouterConditions` for the new `router` step type (branch
  capacity, one fallback, no always-run beside a fallback, nesting depth, no Go To or Goal inside a
  branch — the model-computed halves are declared not evaluable rather than approximated) and
  `checkFromEmailFormat`. Publish reads the workflow's sending domain
  (`GET /workflow/{loc}/email/domain-selection`) so that rule can be judged instead of skipped.
- **`skipWorkflowRules`** on `publish_workflow`, matching its siblings.

### Fixed

- 🔴 **The rule extractor found 6 of 22 rules.** GHL rewrote `WorkflowValidator` on 2026-09-11 from
  throw-at-first-error to collect-everything; the extractor keyed on `throw new`, so 18 rules read as
  helpers. `gen-catalog` takes each input from the newest capture that has it, so the next
  regeneration anywhere would have silently deleted 16 of GHL's rules from the engine. It now
  recognises both shapes, walks the call graph through `collect()`, and REFUSES to write when a rule
  would vanish.
- 🔴 **The carry-forward merge dropped required fields on 54 step types.** `og-action-ui-metadata.json`
  layers validator-derived data over the previous capture's, because GHL's per-field validators mostly
  report `warning` — only 2 of 62 types yield a required field on their own. The merge looked at the
  immediately previous capture, which had no such file, returned silently, and every capture since
  inherited the loss. It now walks back to the newest capture that actually holds the artifact, and a
  coverage guard names any capture still carrying more.
- 🔴 **Type aliases resolved by name across the whole tree, first declaration wins** — and GHL declares
  `ActionType` in four files. Three step types carried WRONG enum members, two of them already shipped:
  `custom_webhook.method` was `GET, POST` (a `PUT` webhook would have been refused) and
  `google_analytics.action_type` carried the contact-field values. Aliases now resolve in the file that
  declares the interface, then through its imports, and an ambiguous name resolves to nothing and is
  reported by name.
- **A gateway holding stale credentials reported `TOKEN_EXPIRED`** — whose remediation sends a human to
  a browser login — when the token file had already been renewed by another gateway a second earlier.
  It re-reads the file before declaring the credential dead. Measured: a census script died exactly
  this way one minute after its own first call had renewed the file.

### Changed

- **Catalogue re-mined** from `bundle-2026-09-11`: 386 step types (the new `router`), 204 triggers
  (`user_log_in` restored), `referenceImages` on the AI image action, `linkedSnippetAttachmentUrls` on
  email, and the corrected enums above.
- **A publish that bypassed validation says so on the RESULT**, not only in the preview it skipped.
- `sniffs/step-key-census.mjs` is now a committed, re-runnable tool (it also counts canvas error
  flags), and `sniffs/validation-contract.test.mjs` fails when GHL ships a rule nobody has replayed or
  explicitly deferred.

## [0.83.0] — 2026-09-11

A workflow validation gate on every write, because GHL's own validator answers valid on workflows that are wrong.

### Added

- 🔴 **The workflow validation gate.** `build_workflow`, `edit_workflow`, `repair_workflow` and
  `publish_workflow` now judge the exact document they are about to send, and refuse on a finding —
  `VALIDATION_FAILED`, nothing written, every finding named in `data.validation`. Two oracles, because
  neither is enough alone:
  - **Engine** (`engine/document-gate.mjs`): an invented attribute key, a wrong inner
    `attributes.type`, an unknown top-level step key, an unknown step type, missing required fields,
    GHL's own guards, field caps, dangling step references and parentKeys. GHL's validator answers
    `valid:true` on the first five, measured.
  - **GHL** (its live validator): missing required fields, wrong scalar types, invalid enums, assets
    that do not exist in the account, and every structural defect.

  Build runs the engine half before anything is created and GHL's half against the empty draft before
  a step is written. Edit and repair block on a GHL finding only if the write INTRODUCES it, so a
  pre-existing defect or a flow bot waiting for its agent does not freeze every later edit. Publish
  judges the whole state. Hatch: `allowValidationFailure`; a path's own specific hatch
  (`allowOverCap`, `allowDanglingStepRefs`, `allowDanglingParentKeys`) still wins for the check it owns.
- **Calibrated before it blocks.** Every engine allowlist is evidence from 2,602 stored, working steps
  on two accounts (one engine-built, one UI-built): 0 findings on any working workflow, 11 real
  defects in leftover test flows. The type cards alone would have refused every stored `if_else`, and
  an allowlist from the engine-built account alone would have refused every advanced-canvas workflow
  a human made.

### Fixed

- 🔴 **Some engine guards were attached to paths, not documents.** The unknown-attribute-key guard
  and the inner-type rule ran only inside the compiler, so an edit or a repair never met them, and
  `modifyStep` merges attributes "as given" for seventeen types. An invented key on a
  `custom_webhook` step was written; it is refused now, with the version unmoved (live). Dangling step
  references and parentKeys already had their own commit-time guards on the edit path.
- **`validate_workflow`'s description overclaimed.** It said an unknown step type passes the server;
  that was masked by a trigger failure on an agent flow. Measured properly: a corrupted type is caught
  on a native workflow and missed on an agent flow; an invented key, a wrong inner type, an extra step
  key and an out-of-range number are missed everywhere.
- `edit_workflow` sent GHL's validator no triggers on ordinary edits, so the trigger layer was never
  judged; the gate always sends them now.
- `npm run sync` built the catalogue before the capability manifest it reads, so a new capability
  needed two passes.

## [0.82.0] — 2026-09-11

GHL's own server validator as a tool, and the catalogue re-mined from this morning's builder.

### Added

- **`validate_workflow`** asks GHL's live validator whether a workflow would pass. It is the check the
  builder runs, debounced, on every edit: `POST /workflow/{loc}/{wid}/validate-workflows`. It runs over
  the stored document, or the stored document with an edited `templates` array, so an edit can be
  checked before it is saved. Executed on GROM Sandbox: an unbound flow trigger came back `trigger` /
  `missing-required-field`; stripped attributes came back `action`; seven structural defects were each
  refused by name (`dangling-next-ref`, `no-duplicate-ids`, `dangling-parentkey-ref`,
  `next-parentkey-mismatch`, `last-action-has-next`, `cycle-detected`, `orphan-transition`). The
  document read back identical after twelve calls. It always sends the stored triggers, because
  without them the server skips the trigger layer and says valid, and it refuses to validate when it
  cannot read them. A failing call reports one layer. It POSTs, so it is outside the audit profile.
  83 tools.
- **Catalogue: 22 rows from the 2026-09-11 builder capture.** Agent skills
  (`/workflow/agent/{loc}/skills`, gated until 2026-10-25), execution-log export, a workflow's
  sending domain and From Email check, live validation, and the Slack and Google Sheets integration
  reads that used to be filed under phantom paths.
- Email sending domains (email-isv), with the write left unproven. An empty list does not mean the
  account has no sending domain.
- Three rows from the public form renderer, source-only: a WAF rule blocks scripted callers on
  submit. `POST /knowledge-base/` proven.

### Fixed

- 🔴 **`create_convai_agent` could not create a non-off agent.** The mode enum was inverted: the
  server refuses `autoPilot` and accepts `auto-pilot`. The wire spelling is used now, and `autoPilot`
  from a caller is normalised to it. Proven live.
- 🔴 **`edit_workflow`'s `allowFlowTriggerEdit` was unreachable.** The flow-entry guard named it as
  the remedy and the schema never declared it: the fourth hatch found that way. Declared, and
  executed live: the same op is refused without it and planned as a no-op with it.
- 🔴 **The catalogue miner folded a base into the path.** It read a call to a local function as a
  value named after its argument, so `${baseUrl(loc)}/resolve` became `/workflow/{locationId}/resolve`
  and the agent-skill CRUD was filed as extra sources on the workflow's own `/workflow/{locationId}/{id}`
  rows; five rows read `/workflow/{root}/…` for `/workflows-marketplace/integration/…`. Twelve phantom
  rows removed, each read first. Conditional URLs, `URLSearchParams` and conditional spreads now yield
  their query keys, optional when conditional.
- 🔴 **One route stood in the catalogue as up to three rows.** The merge keyed on the exact path
  string, so `/workflow/{locationId}/{id}`, `/workflow/{locationId}/{wid}` and
  `/workflow/{locationId}/{workflowId}` were three endpoints as far as any reader could tell, across
  44 shapes. Each parameter position now takes one name for the whole route: a mined name wins, then
  one echoing the noun the route names (`/objects/{objectKey}`, not `/objects/{workflowType}`), then
  the longer (`{workflowId}` over `{wid}`). 70 rows renamed, 45 merged into another tree's row, every
  one printed. 1213 → 1167 rows, and no duplicate shape left.
  The endpoint overlay is matched by route shape too, so a future rename cannot orphan a hand-written
  note the way this one orphaned three; two overlay keys sharing a shape stays an ambiguity a human
  settles, and the one mirror entry that existed only to point at the other spelling is gone.
  🔴 A fold keeps what it folded. `/lists/dynamic/{locationId}` folding into `{smartListId}` took a
  word out of the **location guard's** reach — it finds `{locationId}` in a template to decide
  whether a path targets another account — and a call to another account's dynamic list stopped
  being refused. Rows now carry `aka`, the spellings they were also written with, and the guard
  reads every one of them. This repo's own guard test caught it.
- Memberships: nine rows listed header names (`authorization`, `source-id`, `version`) as query
  params. That wrapper takes `(url, headers, params)`; argument roles now come from its parameter names.
- `pin_webhook_sample` declares the host it actually dials. Two wrong v2 form-submission rows dropped.

## [0.81.0] — 2026-09-11

Seven more write endpoints proven, and two instrument fixes that were costing real coverage.

### Fixed

- 🔴 **The probe retry is a LADDER, not a single shot.** `GET /funnels/lookup/list` was reported
  unreachable — a row proved by hand hours earlier. The first `422` named `locationId`, the retry
  supplied it, and the *next* `422` named `funnelId`, which nothing added because the retry ran once.
  It stopped one field short of a 200. Now loops up to four rounds: **15 ladders, 10 reaching 2xx**.
- 🔴 **Validation speaks three dialects.** NestJS `class-validator`, Mongoose (`Path \`slug\` is
  required`) and Sequelize (`notNull Violation: Category.productId cannot be null`) — and **two of
  the three carry no `message` array**, so a caller doing `json.message.join()` sees `undefined` and
  concludes the endpoint is opaque while it is being entirely explicit. Two endpoints moved from
  unresolved to proven on the first retry once the other dialects were parsed. New corpus rule:
  `platform/40-rules/validation-speaks-three-dialects.md`.
- **Fill the type, not just the name.** A numeric field filled with `''` answers `"must be a number"`
  indefinitely.
- **Enums the server names WITH its values** are now used (`product must be one of: ask-ai, …`);
  enums named *without* values are still refused, because that would be invention.

### Added

Proven live, each read back on a separate request: `POST /opportunities/pipelines` (6→7),
`POST /snippets/{locationId}` (7→8), `POST /surveys/folder/` (0→1), `POST /contacts/search`,
`POST /communities/{locationId}/groups` (0→1, needs `slug`),
`POST /membership/locations/{locationId}/categories` (1→2, needs `productId`),
`POST /brand-boards/voices/{locationId}/default`.

### Corrected

- **`/workflow/{locationId}/folder` is the wrong path** — it 404s. The real one is
  `/workflow/{locationId}/**directory**`.
- **`/surveys/folder/` REFUSES `productType`** while its sibling `/forms/folder/` REQUIRES it. Two
  folder endpoints, same service, opposite contracts.
- **A 524 is an unknown, not a failure.** `funnels/page/create-page` timed out at the Cloudflare
  edge; read-back showed nothing was written. Retrying blind after a 524 that *did* commit
  double-creates a step, which on this rail is the unremovable kind.

**349 of 1168 rows now carry a live verdict, from 167.** 2502 tests green.

## [0.80.0] — 2026-09-11

A parity sweep over the endpoint catalogue. **319 of 1168 rows now carry a live verdict, up from
167** — and the corrections found along the way matter more than the count.

### Added

- **Snapshots: five tools move from `source-derived` to `live-runtime`.** `list_snapshots`,
  `get_snapshot_manifest`, `check_snapshot_conflicts`, `create_snapshot` and `refresh_snapshot` had
  shipped without ever being executed against the API they wrap. Now run end to end on the sandbox,
  with the create read back on a separate request — snapshot count moved 8 → 9 and the new snapshot
  was found by name and id. The endpoint rows marked proven were chosen by **instrumenting the
  gateway and recording the calls the tools actually made**, not by trusting their declared
  capabilities.

- **18 write endpoints proven**, each executed, read back separately, and restored where it changed
  state. The reusable ones:

  | endpoint | what it teaches |
  |---|---|
  | `PUT /calendars/{calendarId}` | 🔴 the READ shape is not the WRITE shape — ten server-added keys must be stripped, then `openHours` (which the GET itself returns) must be dropped |
  | `POST /locations/{locationId}/customValues` | `fieldKey` is DERIVED from the name, not supplied |
  | `POST /forms/folder/` | `productType` is required, in no schema, and also scopes the folder LIST |
  | `POST /agent-logs/metrics-layouts` | `widgets` must be TOP-LEVEL; nesting it 422s |
  | `POST /workflow/{locationId}/ai/*`, `v3/ai/*` | 🔴 `workflowId` and `sessionId` go in the QUERY — in the body they are invisible |

### Fixed

- **23 catalogue rows learn the query params they always required.** The first probe answered 400
  fifty times and 422 sixty-eight while the endpoints were naming parameters we already hold —
  `locationId` was demanded 28 times. A catalogue schema gap was being recorded as an unreachable
  endpoint. The prober now retries once on a 400/422 with only values already in the pool.
- **Six rows had the wrong BASE.** `/actions/…` and `/triggers/…` metadata paths answer 404 with an
  empty body at the service root; under `/workflows-marketplace` the same paths answer from a real
  service.
- **Fifteen rows are uncallable** — a literal `...` left in the path by the source miner. Eleven
  duplicate a full-path row already present and now point at it; four lost their real path and need
  re-capture.
- **Two rows are `DELETE` while their `kind` says `write`.** A sweep filtering on `kind` alone treats
  them as safe writes.

### Proven / not proven

Recorded as negatives rather than dressed up: `ai/email-ai` 500s with arguments identical to its
working siblings; `tags/create` refuses four body shapes with a bare-string 400; `prebuilt-section`
answers 401 to a location credential while its GET works on the same token (a real agency-level
boundary); `snapshot-preferences` answers `201 "upserted successfully"` and does not read back.

### Safety

🔴 **A first-attempt 2xx to an EMPTY body is now recorded as `ACCEPTS-EMPTY-BODY`, a hazard, never
as a proof.** A write-shape prober was built for this sweep and ten memberships endpoints answered
2xx to `{}` — including settings and sequence writes, which are overwrites, not creates. This rail
has a measured case (`attach-offer-user`) where an empty body is acknowledged exactly like a real
grant, so that pattern cannot be read as success. The prober now stops on it, and the ten rows are
annotated.

The rule that replaced "looks harmless": **only probe a write that has a readable counterpart**, so
a 2xx is checkable against a count and a name. It is necessary but not sufficient — `faqs/bulk-delete`,
`switch-provider`, `calendars/events/appointments` (creates a real appointment that can notify a
person), `private-integration` (mints a credential), `routing-config` and `employeeConfigs` (both
change live agent behaviour) all pass that rule and were excluded by hand.

2502 tests green. Every probe artifact is stamped `ZZ-PARITY-*` / `TEST-CAP-PARITY-*`, left in place
per the no-delete rule, and confined to the designated sandbox.

## [0.79.0] — 2026-09-10

A column's compiled `width` is a flex **basis**, not a size. A row that does not add up to 100 grows
to fill, and the page looks deliberate while being wrong.

### Fixed

- **`build_funnel_page` refuses a row whose column widths do not fill it.** Columns are
  `flex: 1 1 auto`, so two columns at `33.33%` render at **50% each** — nothing in the write path
  says so, and the result reads as intentional. A peer shipped 123px-wide content on a 390px viewport
  this way.

  🔴 **The fix is not `flex: 0 0`.** Measured first: GHL's own templates *and* this builder both emit
  a bare `width:<n>%` with no `flex` declaration, and GHL's templates render correctly — bare width is
  the platform's convention. The defect is always an incomplete **spec**, so it is refused with the
  arithmetic spelled out rather than papered over with a declaration GHL itself does not use. The
  default path divides 100 evenly across the row and can never trip the guard; only an explicit
  `widthPct` can. Tolerance is ±1%, so `33/33/33` and `33.33/33.33/33.34` both pass.

- **A composer refusal now carries its own remediation.** The catch around page composition could not
  tell which of its failure modes threw and advised "element kinds are a closed set of 60" on all of
  them — correct for exactly one, misleading for the rest.

### Proven

Executed live through the tool handler on GROM Sandbox, four ways — two refusals and two passes:

| widths | result |
|---|---|
| `33.33 + 33.33` (66.66%) | `VALIDATION_FAILED`, naming the sum and the 50%-each outcome |
| `60 + 60` (120%) | `VALIDATION_FAILED` |
| `50 + 50` | passes the guard, stops at `CONFIRM_REQUIRED` — **nothing written** |
| `33.33 + 33.33 + 33.34` | passes the guard, stops at `CONFIRM_REQUIRED` |

### Corrected

- **Version ordering is unreliable, not wrong.** `get-versions` is newest-first, but 2 of 14 sandbox
  reads came back non-monotonic while 19 of 19 pages on a client account had `rows[0]` equal to the
  newest by timestamp. Position usually works and cannot be relied on. Always true separately: a
  freshly published `live` row is appended at the **end**, so `rows[rows.length - 1]` is very often
  the version that is *already live*. Sort on `updated_at._seconds` — it is a Firestore object, so
  sorting it as a string silently does nothing.
- **`update-settings`' required fields are per-funnel.** Two funnels on one account demanded
  different boolean sets from the same body shape; `allowPaymentModeOption` is always missing from the
  record, and any other boolean the record omits will be demanded too. Read the 422's `message` array,
  supply what it names, retry.

2502 tests green.

## [0.78.0] — 2026-09-10

SEO. A merge tag in a page's `meta` ships the page with **no title element at all**, and it looks
correct on every surface an operator would check.

### Added

- **`audit_site` reads the page RECORD** — the third surface, holding what neither `pageData` nor the
  page list carries. One `GET /funnels/page/{pageId}` per page, three checks:

  - 🔴 **`seo-meta` (high)** — a merge tag in `meta.title` / `description` / `keywords` / `author`.
    `{{custom_values.company_name}}` does **not** resolve and does **not** render literally: the
    renderer emits no element at all. The page document holds the string, the record reads it back,
    and the builder's SEO panel displays it, so this is invisible everywhere except the served HTML.
    A peer session found 15 of 16 pages on a live client site shipping with an empty title this way.
  - **`foreign-location` (medium)** — an asset URL under another account's `/msgsndr/<locationId>/`
    bucket. It survives a clone, still resolves and still renders; if it is the og:image, every
    social share card is served from the previous client's storage.
  - **`clone-leftover` (info)** — the `" Clone"` suffix GHL appends to every page name when
    duplicating a funnel.

  `meta` is not in the page list either — that returns only `_id deleted funnelId locationId name
  stepId updatedAt` and requires **both** `limit` and `offset`, the exact inverse of `lookup/list`,
  which refuses them. The check reports its own coverage in pages read.

### Fixed

- **`lookup/list` is pinned against pagination.** It answers `200 {"data":[]}` when given `limit`
  **or** `offset` — either alone, any value. Measured on one funnel seconds apart: no params 20 rows;
  `limit=100`, `limit=500`, `offset=0`, `offset=1` all 0 rows. An empty row set on a funnel that has
  a domain is what makes routing report "this step has NO routing row" at `high` on every step, so
  this ships as a regression pin that reads the source and fails if either param appears. Verified it
  bites.

### Proven

Executed on GROM Sandbox, 2026-09-10 — no client account touched.

- The SEO mechanism, with a control on **both** sides: the same page published with a literal title
  rendered `<title>ZZ CONTROL TITLE 11699</title>`; republished with a merge tag in that field it
  rendered **no title element**. Both were genuine origin decisions (`cf-cache-status: MISS`), taken
  by varying the path's letter case — the path shape is in the CDN cache key and the query string is
  not.
- The new checks end to end: the audited funnel clean, all three defects planted at once and each
  flagged at its intended severity, then restored clean.

### Corrected

Three corpus claims were disproved by measurement and rewritten rather than annotated.

- **`autosave` does not discard `meta`.** It writes it onto the version it mints, and publishing that
  version puts the title on the public page. What is true is narrower: autosave does not change the
  page RECORD. 🔴 The consequence is a live SEO-stripping bug in any API republish helper — publish a
  version minted without `meta` and the page loses its title.
- **The page record IS writable.** `POST /funnels/funnel/funnel-page/{pageId}` moves `meta`, `name`
  and `sectionVersion`, proven by differential. The 404s previously read as "builder-UI-only" were
  simply other routes.
- **The record does not omit `meta`.** Two things produce that symptom: `meta` does not exist until
  something writes it, and the record comes back at the **top level**, so a reader written
  `r.json?.data ?? {}` sees every field absent. That envelope bug was hit twice while re-measuring
  this very rule.

2498 tests green.

## [0.77.0] — 2026-09-10

Routing. A public path is held per DOMAIN, not per funnel — so the row that takes your path is
usually in a document you were not looking at, and `audit_site` could not see it either.

### Added

- **`audit_site` names the path claimant BEFORE a domain attach renames it.** One domain serves many
  documents, and `GET /funnels/lookup/list` **requires `funnelId`** (`locationId` alone answers
  `422 ["funnelId should not be empty"]`; neither `domain=` nor `limit=` substitutes) with no
  read-by-path route anywhere. So from inside the document you are attaching, the claimant that beats
  you is invisible. The audit now sweeps every document on the location keyed on `domain + path` and
  names the holder, bounded by a new `maxDocuments` (default 120) and skipped entirely when no
  document on the location has a domain — with no domain there is no row anywhere and nothing can
  collide.

  Severity tracks whether you asked about the document. This is a **forecast**: it costs nothing
  until someone attaches, and a location can hold dozens of half-built documents that never will be
  (46 documents on the sandbox produced 32 of these). The document you named is `medium`; the rest,
  swept only to find the claimant, are `info`. Reporting all of them at `medium` would repeat the
  mistake 0.76.0 fixed, where "this step has NO routing row" fired at `high` on every step of every
  unattached funnel.

### Fixed

- **A routing finding now names the call that repairs it.** Routing is materialised at a domain
  attach and **never** recomputed from the step record, so an operator who saw "the step says `/x`
  but no row serves it" and re-saved the step changed nothing. Both routing findings now carry the
  repair with the ids and paths already filled in — `POST /funnels/lookup/create` for a missing row,
  `PUT /funnels/lookup/{lookupId}` for a stale one.

### Proven

Executed on GROM Sandbox against a funnel with a live domain, 2026-09-10 — no client account touched.

- Routing does **not** follow a step URL change: the step record moved immediately, the row had not
  followed at t+0s, +30s, +75s or +135s.
- `PUT /funnels/lookup/{lookupId}` is the refresh path. One write moved the row; the new path then
  served `200` in public and the old one `404`ed once its CDN entry expired. Writing the row back
  reversed both.
- Re-attaching the same `domainId` does nothing — `201 {"pathsUpdated": false}`, all 20 rows
  byte-identical. Changing `funnelPath` outright also returned `pathsUpdated: false` while the
  funnel's own path demonstrably changed, so **that flag is not a report on the routing table.**
- Both new severities: auditing the attached funnel gave 32 `info` and 0 `medium` (its collisions are
  history); auditing an unattached one gave exactly 1 `medium` naming the real holder, and 31 `info`.

2492 tests green.

## [0.76.0] — 2026-09-10

`build_funnel_page` was styling the builder and not the visitor. Fixed, and the check that found it
learned to tell a missing emitter from real damage.

### Fixed

- **A leaf's `styles` never reached the public renderer.** The engine compiled rules for the
  section, the row and the columns, and for a leaf ONLY when the caller passed an explicit `css`
  block. The spec takes both — `styles` drives the BUILDER canvas, `general.sectionStyles` is what
  the PUBLIC renderer lays out from — so a caller who set `styles` and no `css` got a page correct
  in the builder and unstyled in public. A `201` on the way through and a read-back that agreed.

  The cause was one condition: `if (e.css)`. Two inputs, two consumers, and only one of them
  reached the visitor.

  Measured against a template-installed page on the same account, counting self and descendant
  selectors independently:

      template   row/col                              self only
                 button, heading, paragraph, image    BOTH self + descendant
                 nav-menu                             descendant only
      engine     row/col                              self only
                 heading, paragraph                   NOTHING

  So the storage format was never the problem. `leafStyleCss` now compiles whatever `styles` a leaf
  is given, handling the plain map and the `{value, unit}` envelope, and skipping values it cannot
  serialise rather than emitting garbage. An explicit `css` block still wins — it can express
  breakpoints, descendant selectors and pseudo-states a flat map cannot.

### Changed

- **`audit_site`'s `uncompiled-styles` check has a third outcome.** A peer confirmed the two
  composite widgets it first flagged — `photo-video-gallery`, `social-icons` — RENDER CORRECTLY. So
  an element can carry styles that were never going to be compiled for it, and "no rule" is then
  correct rather than broken. When every styled instance of a KIND is uncompiled *and some other
  leaf kind compiled fine*, it now reports at `info` as a lead to check.

  Getting the discriminator right took two live corrections, both the same mistake wearing different
  clothes: grouping on `type` (every leaf is literally `type: 'element'`; the discriminator is
  `meta`), then asking whether anything at all compiled (structural nodes always do, so the question
  was trivially true). Each looked reasonable and inverted the answer on real pages.

## [0.75.0] — 2026-09-10

`fast_forward_contacts` re-proven — the last write tool resting on old evidence. **Every write tool
in the plugin now carries proof from today**, and none of them needed a client account to earn it.

### Changed

- **`fast_forward_contacts`: live-runtime (2026-07-18) → (2026-09-10).** It moves real contacts
  through a workflow, and a contact pushed past a step can land ON the next one, so the safety
  property was built rather than assumed: a throwaway workflow whose every step is a tag, with a
  7-day wait in the middle to park someone. Not "the step we aim at is inert" — every possible
  landing spot is inert. Zero triggers, so only a deliberate manual add could enrol anybody.

      enrolled                    -> parked at the wait
      preview (no confirm)        -> CONFIRM_REQUIRED, named the exact enrollment, wrote nothing
      confirm + previewToken      -> moved: 1
      read back separately        -> 0 at the wait step
      contact tags                -> ["test-conf-ffwd-a", "test-conf-ffwd-b"]

  Both tags is the assertion worth having: the contact did not merely leave the wait, it advanced
  and the step AFTER the wait executed. An enrollment count going to zero would equally fit the
  enrollment being dropped, which is the failure this tool must never have.

### Notes

That closes the proof-decay sweep this project opened when the capability page started reporting
proof AGE rather than presence. Nine write tools were resting on evidence 33–61 days old, in a
window where this platform demonstrably moved its funnels auth rail underneath us. All nine now
carry today's date. Two of them — `create_voiceai_agent` and `create_studio_agent` — had previously
been proven against a CLIENT account and now rest on the sandbox instead.

## [0.74.0] — 2026-09-10

Six write tools re-proven on the sandbox, and two new `audit_site` checks that immediately found a
defect in this plugin's own page builder.

### Added

- **`audit_site` checks the STYLING AUTHORITY.** A section's `general.sectionStyles` is a
  precompiled CSS string keyed by element id, and the PUBLIC renderer lays out from it; a node's own
  `styles`/`mobileStyles` drive the BUILDER canvas only. An element carrying styles with no selector
  in that compiled CSS looks right in the builder and renders naked in public — and every write that
  "fixes" it through node styles returns 201 and reads back exactly as written.

  `uncompiled-styles` flags exactly that contradiction. It is scoped to elements with styling INTENT:
  an element with no styles needs no rule, and flagging those put a finding on every minimal page.

  `mirror-divergence` flags a node whose nested `element` mirror carries a different `child` list
  from its own — the renderer reads the mirror, so a child added to `node.child` alone persists,
  reads back correct, and renders nothing.

  Both run on a document already fetched (no extra request) and both report coverage, so "no
  findings" cannot be read as "did not look".

  On first live run: 7 real cases across 60 sandbox pages, four of them pages `build_funnel_page`
  produced. The engine emits compiled rules for sections, rows and cols and not for leaf elements.
  Detection ships here; the repair is tracked separately.

### Changed

- **Six write tools re-proven against the sandbox**, each verified by the tool's own read-back:
  `publish_workflow` (61 days old, the plugin's oldest evidence), `unpublish_workflows`,
  `build_course`, `create_voiceai_agent`, `create_studio_agent`, `set_contact_ai_status`.
  `set_contact_ai_status` is a real differential — active → inactive → active, restored to the state
  it was found in, on a contact that already existed.

  `create_voiceai_agent` and `create_studio_agent` previously rested on proof taken against a CLIENT
  account. Both now rest on the sandbox, which is where this project's live-fire belongs.

- **Publish/unpublish is now in the workflows conformance suite**, with its safety argument asserted
  rather than assumed: a trigger is the only path by which a contact can enter a workflow, so the
  suite CHECKS the trigger list is empty and that no step could message anyone, in the moment before
  it publishes. It unpublishes immediately and asserts the final state.

- `fast_forward_contacts` is deliberately NOT re-proven and stays at 54 days. It moves real contacts
  through a workflow, and that needs a purpose-built enrolment target and an explicit decision.

## [0.73.0] — 2026-09-10

A write tool that reported success while changing nothing, and the reason nobody caught it for
months.

### Fixed

- **`update_convai_agent` silently discarded `wait` and `sleep`.** 0.64.0 replaced the partial-PUT
  compiler with a read-merge-write one and lost both keys on the way — neither is in
  `UPDATE_FIELD_MAP`, because each fans out to several wire keys, and the old compiler handled them
  explicitly while the replacement did not.

  The resulting shape was the worst available: `parseConvaiPartialIR` **validates** both keys, so a
  correct spec passed validation, was dropped, produced a PUT that changed nothing, and reported
  success — the read-back verify found no mismatch because nothing had tried to change.

  The stakes were not cosmetic. The note on file said this tool was the safe read-merge-write
  alternative to a raw PUT, so anyone following it was writing into a hole; and a partial agent PUT
  resets `cancelEnabled`/`rescheduleEnabled`, which on a flow bot ARE the cancel and reschedule
  capability. A recommended-safe tool doing nothing pushes callers onto the path that strips them.

  Live-proven on the sandbox: `waitTime` 2 → 45 with its unit, `sleepOnManualMessage` false → true,
  and `waitTime` still 45 across the second update — the merge preserving collateral rather than a
  partial PUT resetting it.

- **A spec key the compiler cannot apply is now refused** as `SPEC_KEY_UNAPPLIED`, naming the
  applicable set. Restoring two keys does not fix a compiler that iterates what it knows and never
  looks at what it was handed; a misspelled key used to buy a clean success and no change.

### Changed

- **211 tests now actually run.** Eight files under `engines/` — the convai, voiceai, studio and
  knowledge-base compilers — were outside the runner's globs and had never executed in any release
  gate. They all pass, which is the point: nobody knew either way, and "the suite is green" meant
  "the suite we happened to glob is green". A directory that is not globbed is worse than one with
  no tests, because it looks covered. Suite: 2274 → 2486.

- A new test asserts every `.test.mjs` in the plugin sits inside those globs, so the next file
  added outside them fails the build instead of disappearing.

## [0.72.0] — 2026-09-10

Two false positives, one corrupting round trip, and the first live proof for the riskiest tool in
the plugin. Every fix here came from a peer session's production evidence contradicting something
this engine believed.

### Fixed

- **`check_workflow` reported `user_not_found` against every `assign_user` step on every account.**
  The findings/lookups split was on `message`, and exactly one validator of 67 breaks that:
  `assignToUserValidator` pushes an entry carrying BOTH `resource` and `message` — a deferred
  existence lookup shipping with its failure LABEL pre-baked, for the builder to render if the
  server says the user is gone. The harness never posts the lookup, so the answer never arrives.

  Now split on `resource`: a validator emitting one is asking a QUESTION, and only an answer can be
  a finding. A test asserts that `assignToUserValidator` remains the only dual-shape validator, so a
  second cannot adopt it silently. The genuine finding it also emits — an `assign_user` step with an
  empty `user_list` — still reports, with a control test.

- **The step-output check warned on workflows that demonstrably work.** An unnumbered producer was
  assumed to answer to its 1-based occurrence. A live account has four `math_operation` steps with
  no `stepIndex` whose consumers reference `{{math_operation.0.result}}`, and two production sends
  rendered the real changing number. An unnumbered producer now answers to EITHER occurrence
  number, because one account cannot say whether that is a 0-based rule or leniency about the base,
  and guessing turns an advisory into noise. A producer that HAS a `stepIndex` still answers to that
  number only.

- **`repair_workflow`'s sanctioned round trip corrupted the document.** `export_workflow --writeTo`
  writes a SCRUBBED file and the tool recommended feeding it back. But the scrub fires on the KEY
  NAME without reading the value: GHL stores a `custom_webhook`'s `attributes.authorization` as
  `{type:"NONE", data:null}` — no credential in it — and the export returns the string
  `"<redacted>"`. Writing that back replaces a configured authorization with a seven-character
  placeholder, through a full-document PUT with no validator on the far side.

  `repair_workflow` now refuses a document carrying placeholders, naming each step and path.
  `containsSecrets` no longer treats our own placeholder as a credential (exact match, value
  position only — a real credential under the same key is still refused).

- **The location guard pushed callers off the audited path.** "The request body is too large or too
  deeply nested" named no limit and no route, and a caller on a live client build read it as a
  blanket ceiling, concluded the typed rail could not carry a funnel page write, and dropped to
  direct calls OUTSIDE the server — sending the same body with no location guard at all. The
  refusal now names which cap tripped and its value, says it is a limit on what can be CHECKED
  rather than on what can be written, and points at the typed tool.

### Added

- **`repair_workflow` is live-proven** — 12 endpoints, a full-document PUT, and `proof: unrecorded`
  until now. 11 assertions: preview writes nothing (verified by re-reading), the write lands, no
  step is dropped or duplicated, `stepIndex` survives, and a stale `expectedVersion` is refused.

- **`auth_status` reports which build is answering.** This server is user-scoped and resolves its
  plugin build at LAUNCH; `/reload-plugins` does not restart it, so an upgrade mid-session does not
  reach it and nothing said so. `stale` is true only when both versions are known and differ — an
  unreadable cache reports UNKNOWN, never "current".

### Notes

`templatesPath` is not a convenience. `authorization` is a credential-named key and the argument
scanner refuses one in a tool ARGUMENT whatever it holds, so inline `templates` cannot carry any
workflow containing a webhook step. A file is not a tool argument. This is now documented at the
schema field.

## [0.71.0] — 2026-09-10

Three silent-failure defects on the workflow rail, and the first live conformance suite for it.
Every fix here was executed against the sandbox before release; all three were green offline
first, which is what every one of these defects already was.

### Fixed

- **An unrecognised node `kind` compiled to an EMPTY step.** `kind` selects the handler, so a value
  nothing claims selected one by omission: `nodeType` undefined, `attributes {}`, `next null`, and
  a write that returned `ok:true` with `verify.roundTrip:true`. Every guard downstream
  (`BRANCH_SHAPE`, `IFELSE_ARITY`, `COND_SHAPE`) is keyed on `kind`, so a bad one does not trip
  them — it switches them off. Now refused as `KIND_UNKNOWN`.

  The value seen in the wild, twice, on two accounts weeks apart, was `kind:"step"` — **which is
  this plugin's own catalogue**. All 385 step types carry `"kind":"step"` as a taxonomy field,
  returned by `describe_step_type`. An author calls the tool we ship, copies the field it shows,
  and lands on the one value that disables every guard. Two keys named `kind`, two disjoint
  vocabularies, and the catalogue is the one agents read first. The error message names the
  collision, because the author copied the value from us.

- **`stepIndex` was a global, zero-based index; GHL's rule is per-type and 1-based.** A merge tag
  `{{custom_code.N.output.x}}` resolves `N` as the per-type index, so the emitted and the
  referenced index agreed in essentially no case and the reference rendered empty at runtime. A
  lone `custom_code` as the first step was stamped `0`, which cannot be right when every reference
  vocabulary here is 1-based.

  The gate was the catalogue's `premium` flag — a paid/integration marker standing in for GHL's
  `requiresStepIndex`. It covered 250 types where GHL names 15, and missed 7 that GHL requires.
  The two rules also collided: 237 premium types are also marketplace actions, and the premium
  branch ran first, so the correct per-key counter was skipped.

  `meta.stepIndexCounter` now records native producers. That counter is what the **builder** reads
  to number the next step a human drops on the canvas, so with no entry the next `custom_code`
  is numbered 1, collides with the existing step 1, and silently steals its references.

- **`modifyStep` could smuggle a dead condition past the compiler.** An `attrPatch` is merged onto
  a stored step without compiling, so aimed at a condition-node it replaced `attributes.branches`
  wholesale — losing `conditionName`, `operator`, `__conditionId` and the branch identity, while
  looking tidier in an export than a correctly-refused write. `editCommitBody` now runs the same
  `lintConditionShape` the add paths already ran, scoped to containers the edit touched so legacy
  residue cannot brick an unrelated edit.

### Added

- **A live conformance suite for workflows** (`skills/create-ghl-workflow/scripts/conformance.mjs`),
  registered in `run-live-proofs.mjs`. 16 assertions, all reading back on a separate request.
  Refusals are asserted to leave the document UNCHANGED, not merely to return an error — a guard
  that refuses after writing is not a guard.

  It stops short of publish, trigger activation and contact enrollment, and reports those as **not
  covered** rather than skipping them quietly. A live workflow sends real messages to real people.

### Notes

None of these fire a validator on GHL's side. GHL enforces one on 51 of its 385 step types, and
`if_else` is not among them — so `check_workflow` returning `errorCount: 0` on a broken branch is
the absence of a validator, not the presence of correctness.

## [0.70.0] — 2026-09-10

The audit release. Everything on this rail returns `2xx`: a template install leaves 49 of 51 form
references and 4 of 5 calendar references pointing at the account it was cloned FROM, each showing
the correct name beside the wrong id; publishing pins the public page so later writes vanish; and
`autosave` stores an invented element kind with the same 201 as a real one. None of that is visible
from a status code, and most of it is not visible in the stored document either. So this release
adds the tool that looks, teaches the skill to route by the problem the user actually has, and puts
the whole rail under a live conformance suite.

### Added

- **`audit_site`** — read-only. Diffs every embedded reference against what the account really
  holds, checks merge tags against its custom values, finds foreign `locationId`s a clone left
  behind, reports publish drift, and verifies routing rows against the step records. It reports
  **coverage beside findings**: a check that could not run is named, never counted as clean.
- **`build_funnel_page` can publish.** `publish: true` runs `get-versions` → `publish-version` and
  asserts THAT version reads back `live` on a separate request. Default stays false — publishing is
  outward-facing. It refuses to publish a draft whose sections did not read back.
- **A live conformance suite for funnels**, registered in `run-live-proofs.mjs`. 18 assertions on
  EFFECTS, not status codes. `funnels` is the second surface to have any live proof at all.
- **`references/choose-an-element.md`** — 54 intents covering all 46 insertable element kinds,
  indexed by what a brief asks for. Generated from the element registry, so only the intent column
  is hand-written. GHL's own palette groups file `calendar` and `pricing-table` under "custom HTML",
  which is why nobody finds them.
- **`references/verify-reads.md`** — for every write, the read that verifies it and **the read that
  lies**. `GET /funnels/page/{id}` omits `meta` after a successful meta write; `funnel/list` shows an
  unrepairable step looking well-formed; `globalSectionVersion` drifts from the path that is actually
  live.

### Fixed

- 🔴 **The skill no longer forks the shared specialist contract.** The fork had dropped the approval
  gate that NAMES the target `locationId` — in the one skill whose output is a live public URL on a
  client's own domain.
- 🔴 **Auth on `/funnels/*`: both rails answer.** `token-id` and Bearer each return 200, re-measured
  with negative controls. The skill previously stated Bearer was rejected (true in July; the platform
  moved) and told an agent to re-capture on a 401 — a loop, while a working credential sat in the
  token file. A 401 here means try the other rail first.
- **The dead SEO recipe is gone** — 66 lines routing callers into Firestore for something
  `POST /funnels/funnel/funnel-page/{pageId}` does on the ordinary rail, and which recipe 10 had been
  calling all along.
- **A garbled two-revision auth block** — two half-sentences welded together — was the first thing
  anyone read in `recipes.md`.
- **`run-live-proofs.mjs` no longer contradicts itself.** Its "surfaces with no live proof" list was
  hand-written, so the first funnels receipt printed `covered: funnels` while still naming funnels as
  unproven. It is derived from the registry now, and split into two honest claims: no suite exists
  versus not exercised in this run.
- **Catalogue**: `GET /funnels/lookup/list` had no row at all, so `search_endpoints` could not
  surface it. `get-versions` and `publish-version` are marked `proven` with the traps that matter —
  a **bare array**, snake_case `version_id`, and `updated_at` as a Firestore object rather than a
  string.
- **Provenance**: `build_funnel_page` shipped since 0.68.0 with a `proof:` claim that was a bare
  string with no `tool-descriptions.json` entry behind it. Both it and `audit_site` now carry real
  entries.

### Knowledge

Fourteen contradictions in the funnels corpus were resolved before any of this was built, because a
skill distilled from a self-contradicting corpus ships whichever side it happened to read. The worst
was a recipe teaching `action: {value:"goToNextStep"}` — stored with a 201, renders 200, and the
button does nothing; the enum is `go-to-next-funnel-step`.

## [0.69.0] — 2026-09-10

Websites. A website is a funnel document with `type: "website"` — the same builder, the same
elements — so the engine already built them. What it did not carry was the handful of ways a website
lets you be wrong while every call returns success.

### Added

- **`references/websites.md` in the `ghl-funnels-pages` skill** — global sections, the section
  libraries, routing, page meta, `update-settings`, and asset references. Every entry is a `2xx` that
  changes nothing or a read-back that lies.

- **`auditPageData` refuses two more shapes, both proven live.**

  🔴 **A section with `isGlobal: true` in page data.** A global section resolves PER SECTION ID: the
  funnel-level file at `globalSectionsUrl` wins where it carries that id, and the page's inline copy
  is only a fallback for ids the file lacks. So editing one through `builder/autosave` returns `201`,
  reads back with the change stored, and renders on no page. The auditor now names the funnel-level
  write, and says that a DELETE needs both — drop it from the file *and* from every page's
  `sections[]`, or the pages fall back and keep rendering it. It also names the version trap: take
  `version` from the numeric suffix of `globalSectionsPath`, never from `globalSectionVersion`, which
  is a different counter (sending `5`/`6`/`7` produced version fields `1`/`2`/`3`).

  🔴 **A reference prop written as a bare string.** `form.extra.formId` is
  `{"value": "<id>", "text": "<form name>"}`. A scan for `"formId":"<id>"` matches nothing on a page
  carrying a live reference — two sessions on two accounts independently declared such a page clean.
  Match on `extra.formId.value`, or on `element.meta === "form"`.

- **15 endpoints in the catalogue**, harvested from the corpus: the `prebuilt-section` service (the
  one API behind three sidebar entries), `global-sections`, and the lookup/preview routes.

### Fixed

- **`completeExtra('form')` now emits `formId: {value: '', text: ''}`.** It emitted `{value: ''}`, so
  a page built with a real form carried a half-shaped reference. Live-fired: the shaped empty renders
  without breaking the page, and a real `{value, text}` reference renders the form.

### Known and recorded, not fixed

`POST /funnels/builder/prebuilt-section` (create a COLLECTION) returns `401` for this credential
class however the body is shaped, while creating a TEMPLATE inside an existing collection succeeds —
the `access: []` write gate is real, and it sits at the collection level. `sync/changes` reports a
diverged synced section only once the template's PUBLISHED body changes; a `PUT` writes the draft
body alone, and no publish route exists on that service.

## [0.68.1] — 2026-09-10

Every page 0.68.0 built looked right to the customer and wrong to whoever had to edit it.

### Fixed

- **`extra.nodeId` is now written on leaf elements only.** It is not decoration: it picks the
  selector the builder writes for a node — `.<parent> .<extra.nodeId>` when the prop is present,
  `.<parent> .<id>` when it is not — and only leaves wear `.c<id>` in the DOM. The engine put it on
  every node, so each section, row and column had its background, padding and width written against
  `.csection-<id>`, a class nothing has, and **the builder canvas lost every container style**.

  It stayed invisible because a page has two stylesheets. The public renderer serves the stored
  `section.general.sectionStyles` verbatim; the builder **discards it on load and recomputes one
  from the nodes** (`getSectionGeneralAttributes → computePageElementsStyles`, at
  `parentClassName: "hl_page-preview--content"`). A generated page therefore rendered perfectly in
  public while every coloured band in the editor showed the page background — no error, no failed
  request, nothing in the console. This corrects the 0.68.0 note above: the canvas does not read a
  node's `styles` directly, it recompiles the whole sheet from the nodes.

  Counted on a GHL-authored page: 0/6 sections, 0/19 rows and 0/39 columns carry `nodeId`; all 79
  leaves do.

- **`auditPageData` no longer enforces the wrong rule.** It required `extra.nodeId === "c" + id` on
  *every* node — the defect itself. It now requires it on leaves and refuses it on sections, rows
  and columns, naming which surface each mistake breaks.

  Proven live before release, through the plugin's own engine rather than the test doubles: audit
  clean, containers free of `nodeId`, leaves carrying it, `autosave` `201`, public render `200`.

### Changed

- **`ghl-funnels-pages` skill — the two-stylesheet contract, and how to author for both.** The
  reference now states the rule the recompute implies — *anything the builder cannot recompute from
  the nodes exists on the public page only* — and names the two ways to author against it: an
  expressive build whose art direction lives in `sectionStyles` and whose canvas will not match, and
  a parity build confined to node `styles`/`wrapper`/`extra` plus real element nodes, which costs
  pseudo-elements, blend modes and grid overrides and buys an editor that shows what the customer
  sees. `object-fit` has no node path at all and must be dual-emitted through `customCss`.

  It also records the one exception that cannot be closed: the bound booking widget renders inline
  in public and as a cross-origin iframe in the builder, so no stylesheet reaches it and the canvas
  keeps GHL's default accent. The order form is inline in both and skins normally.

## [0.68.0] — 2026-09-09

Funnel pages can now be composed from native elements and written by API, with the contract the
write path does not enforce.

### Added

- **`build_funnel_page`** — compose a funnel page from sections, columns and native elements, and
  autosave it as a draft. Preview by default; `confirm:true` writes.

  It emits the nodes **and the compiled stylesheet** from one token set. The builder canvas styles
  a page from each node's `styles` object while the PUBLIC renderer uses
  `section.general.sectionStyles`, a compiled CSS string keyed by node id. Emit only one and the
  page looks correct in exactly one of the two places, with no error anywhere.

  It refuses, before sending, five things `autosave` accepts with a `201` and which fail later:

  - an element `meta` outside the closed set of 60 kinds — autosave stores an invented kind
    verbatim, so a successful round-trip there proves persistence and nothing else;
  - a node missing any `extra` property its kind declares. The renderer reads
    `extra.<prop>.value` **unguarded**, so one absent property 500s the whole page rather than
    skipping the element. `form` declares five properties and *none* has a default;
  - a column without `extra.bgImage`, or a page without `general.general.fontsToLoad` /
    `colors` — each isolated by removing exactly one key from an otherwise working page;
  - `child[]` holding nested objects instead of node ids, which saves cleanly and then leaves the
    builder spinning forever on a `TypeError`;
  - a `sectionStyles` string that does not mention its own section id, which orphans every rule.

  Verification is a read-back on a separate request; pass `verifyUrl` to also poll the public
  render until every node id appears. The poll asserts *this run's* freshly minted ids, which an
  older compile cannot contain — a bare `200` there is not a measurement, because the first
  request after a save can serve the previous compile.

  Proven live before release: preview refused to write, the confirmed run returned `201`, read
  back stored, and rendered `200` with every node present.

- **`catalog/funnel-elements.json`** — the 60-kind element contract, synced from the corpus and
  embedded into `dist` so the bundle stays self-contained.

## [0.67.0] — 2026-09-09

`push_snapshot`'s published-workflow rail could never fire. Running the tool for the first time is what found it.

### Fixed

- **`push_snapshot` now resolves the snapshot's source account from the snapshot LIST, not from
  `get_assets`.** The published-workflow refusal — the rail this tool exists for — was inert in
  0.66.0.

  `GET /snapshots-appengine/snapshot/{id}/get_assets` returns the snapshot's *contents* and
  carries no `locationId`. The rail read the source account from there, so it was always `null`,
  no workflow was ever read, and every selected workflow degraded to `undetermined`. Confirmed
  live: two workflows were selected, one already verified `status: "published"` by direct read,
  and the tool declined to refuse.

  It was safe by accident — a published workflow was never reported as safe, and the preview
  warned that the state was unknown — but the refusal **could not fire on any input**. A safety
  rail that silently never fires is worse than no rail: it reads as a check that passed.

  `GET /snapshots/v2/{companyId}` carries `locationId` on every row, verified live. The rail now
  reads it there and falls back to the manifest.

  **Why the tests did not catch it:** the mock put a `locationId` on the `get_assets` response
  that production does not send, so the test proved the assumption rather than the API. The mock
  now returns what the endpoint really returns, and two tests pin the behaviour — one that the
  rail fires through the list, one that an unresolvable source stays `UNDETERMINED` rather than
  reading as safe.

### Proof

- **`push_snapshot` has now been executed.** Its proof floor read
  `endpoint live-runtime (2026-09-08), tool unexecuted`; the tool half is closed. First run was
  the smallest payload available — a one-tag snapshot pushed back into the account it was
  captured from, on the designated live-fire sub-account.

  Recorded from that run: pushing a tag back into its own source is a **no-op** (38 tags before,
  38 after, ids preserved — same-account only; a cross-account load is expected to mint new ids,
  which is why the stand-down plan matches by name). `get_snapshot_manifest` returns category
  **counts**, not ids, so a selection cannot be built from it — ids come from `preFetchAssets`
  with an `assetType`. And a snapshot capturing one tag still lists all 51 categories in
  `completedAssets`: that is what was *processed*, not what was *captured*.

## [0.66.0] — 2026-09-09

Three shipped claims that had nothing behind them, and the snapshot push tool that waited for its brake.

### Added

- **`push_snapshot`** — loads a snapshot into sub-accounts. Deliberately not built until
  `unpublish_workflows` existed *and* `change-status` was proven live: on the operation that
  already put 26 workflows live on an account taking ~230 enrollments a week, shipping the
  accelerator before the brake was the wrong order.

  Two rails, both from the finding that asked for it:

  - **`assets` is required and explicit.** The wizard's Assets step renders no Workflows row
    while the body it sends carries every workflow id in the snapshot — a tool that mirrors
    the UI ships workflows nobody chose. A category you do not name ships as an empty array.
  - **Published workflows are refused.** It reads each selected workflow on the snapshot's
    source account and stops, returning the stand-down plan rather than only the complaint.
    `allowPublishedWorkflows: true` overrides and still returns the plan.

  A third rail nobody asked for: an id that cannot be **read** is reported `UNDETERMINED`,
  not safe. A folder id lives inside `workflow` and reads as neither published nor draft, and
  folding it into "not published" is how a live workflow slips through a check that looks
  like it passed.

  The stand-down plan matches by **name** — the load mints new ids on each target, so the
  pushed source ids are useless there.

  It never claims verification: the push answers "queued", so the result carries
  `queued: true, verified: false` and says so.

### Fixed

- **`unpublish_workflows` no longer states two things it never proved.** Its description
  quoted the missing-`updatedBy` 400 as `{"message":"Invalid value updatedBy"}`; the server
  says `"updatedBy is required and must be a non-empty string"`. A wrong quoted string is
  worse than none — it is what a caller writes a matcher against. It also asserted that draft
  "does not remove contacts already in flight". The probe workflows carried no enrollments, so
  that question was never asked; it is now disclosed as unproven, in the description **and** in
  the two runtime notes that repeated it.

  Newly documented: the refusal carries a **full `results` envelope** (`failedUpdates: 1`,
  `details` naming the workflow), so a caller keying on the presence of `results` rather than
  on the status code reads a refusal as a result.

- **`check_snapshot_conflicts` required `assets`, and stopped letting an empty result read as
  clearance.** The API answers `400 ["selectedSnapshotAssets must contain at least one asset
  key"]` — there is no "check everything" call — so the tool now refuses before the wire and
  names `get_snapshot_manifest` as where ids come from.

  More important: a conflicts check run against a target that provably holds every asset in
  the snapshot returned **empty for all ten categories asked**. The list holds the *snapshot's*
  ids the server reports as colliding, and the app only flips "no conflicts" when a returned id
  matches — so "No conflicts found" means nothing matched, not nothing collided. Treat an empty
  result as no information, not as clearance.

- **The `ghl-funnels-pages` skill was shipping advice that destroys data.** It said
  `funnel/update-settings` ignores empty strings and therefore *"you can safely send the full
  payload without wiping fields you did not mean to touch"* — beside a payload whose defaults
  are all `""`. Empty strings **are** applied and **do** clear: `faviconUrl`,
  `headTrackingCode` and `bodyTrackingCode` each stored a canary and each came back empty after
  a subsequent `""`, proven set → read → clear → read. Following that advice on a live funnel
  wipes its tracking codes and favicon and detaches its chat widget.

- **Chat-widget attach/detach moved from "UI only" to supported.** `update-settings` does both,
  proven live; the server derives `isChatWidgetLive`, so callers must not send it.

- **The SEO recipe stopped blaming a missing credential.** It told readers to extend the auth
  capture, which would not have helped: the capture already holds a Firebase ID token
  (`securetoken.google.com/highlevel-backend`, admin/agency, self-renewing). Firestore's rules
  simply refuse it `funnel_pages` — proven by differential against a collection the same token
  reads fine. Also recorded: a collection **list** is denied even where `documents:runQuery`
  succeeds, so its `403` is not evidence of a bad token.

### Catalogue

- `POST /snapshots/snapshot-asset-mapper/{snapshotId}/conflicts` — a third conflicts route,
  taking `locationIds` / `selectedAssets`, the exact key names the other two refuse. Source-derived;
  not called, because "mapper" may mean it writes.

## [0.65.0] — 2026-09-09

A 401 that was never about the credential, sending callers to re-capture a working token over a typo.

### Fixed

- **A 401 whose body names a missing request field is now `VALIDATION_FAILED`, not `TOKEN_EXPIRED`.**
  Proven by differential on the sandbox, across 29 calls on one token:

  ```
  POST /opportunities/pipelines/permissions  body {}            -> 401
      {"statusCode":401,"error":"Unauthorized",
       "message":"pipelineId can't be undefined","code":"COMMON_PIPELINE_ID_UNDEFINED"}
  POST /opportunities/pipelines/permissions  body {pipelineId}  -> 422
  ```

  Same endpoint, same credential, seconds apart; the only difference is one key in the request
  body. `fromHttp` mapped every 401 to `TOKEN_EXPIRED`, so a missing field sent the caller to
  re-capture a credential that was doing authenticated work on both sides of the call — a browser
  login, to fix a typo.

  The check reads the **body**, not the path, because GHL is inconsistent with itself:
  `COMMON_PIPELINE_ID_UNDEFINED` is a 401 while its sibling `COMMON_LOCATION_ID_UNDEFINED`, on
  `POST /opportunities/pipelines` on the same service, is a 422. The status does not say what went
  wrong.

  `isValidationBody` is deliberately narrow — GHL's own `COMMON_<FIELD>_UNDEFINED` code family, or
  a message of the exact shape `<field> can't be undefined`, and nothing else. A real expiry says
  `Unauthorized` and names no field, and still lands on `TOKEN_EXPIRED`. The tests pin the
  near-misses as hard as the hits.

### Changed

- **The server instructions no longer imply only one 401 exception.** They said a 401 saying
  "version header was not found" is not an auth failure. They now say to read the body before
  believing the status, and name both exceptions.

## [0.64.0] — 2026-09-07

An endpoint that says "successfully queued" for an empty body, and the read-back that was not checking anything.

### Fixed

- **The course grant's 200 is not evidence, and nothing said so.**
  `POST /membership/smart-list/attach-offer-user` — the call that puts a member in a course — answers
  `200 {ok:true, msg:"The request to attach the offer to the user has been successfully queued"}` for an
  **empty body**, for fabricated ids, and for the wrong key names. Proven on the designated test
  sub-account, with the control that makes it a measurement rather than an impression: a nonexistent
  sibling path answers `404 {"msg":"Not found"}`, so the uniform 200 is that route replying and not a
  catch-all swallowing the prefix. Nothing is validated at the edge. Two operators have now been told a
  grant was queued and granted nothing — the body is `{contactId, offerId, source:'admin'}`, **singular
  `contactId`, no `locationId`** (that rides on the `sourceid` header), and an undeclared plural key
  falls through while the declared one arrives absent.
- **`waitForEnrollment` returned on ANY non-empty page, which discriminates nothing.** A product that
  already has members satisfied it on somebody else's row, and granting three contacts satisfied it the
  moment one landed — both reported a confirmed enrollment nobody had checked. It now takes
  `expectContactIds` and resolves only when every one of them is present, naming the ones still absent
  when it gives up. Progress rows carry `contactId`, so the contacts granted are the contacts matchable.
- **`build_course` reported every accepted grant as an enrollment.** Its result now separates `granted`
  (what was sent, which the 200 does not vouch for) from `enrolled` (what the read-back actually found),
  and names the difference in `enrollmentUnconfirmed` instead of leaving a caller to infer it from a
  null count.
- **The conformance run asserted a row COUNT where it meant a specific member.** It now asserts that
  *this* contact appears, and re-checks the empty-body ack as a trap so the rule stays true rather than
  merely written down.

### Changed

- **An overlay row aimed at a typed-tool endpoint now reaches it.** The eight rows adopted from the
  capability manifest — the strongest evidence in the catalogue, since a shipped tool calls each of them
  on every run — were the only rows the hand-maintained overlay could not annotate. A key aimed at one
  orphaned instead, which is how `attach-offer-user` shipped with `body: unresolved` and no trap note
  while the corpus had carried its proven body for months. Adopted rows now take `kind`, `summary`,
  `note` and `reach` from the overlay like every other row, and an orphan warning means what it says
  again. `describe_endpoint` for that path now states the exact body and what its 200 does not mean.

## [0.63.1] — 2026-09-07

The wait-name rule was never firing, because the harness did not reproduce the canvas merge.

### Fixed

- **`waitValidator`'s name-length check is live again.** It reads `attributes.name`, and a stored
  workflow document keeps the display name on the **step row** — `attributes.name` is absent on
  essentially every step, so replaying the validator against the document short-circuits and that
  rule silently never runs. It is not dead in the product: `models/conditions/Wait.ts` constructs
  with `attributes.name || name` and serialises `this.attributes.name = this.name`, so the builder
  merges the row name in when a wait passes through its model. The runner now does the same.
  Applied to `wait` **only** — it is the one model that merges the ROW name; the interactive
  messenger and custom-object actions also write `attributes.name` but set a *derived* label, so
  copying the row name onto them would feed the validators something the builder never produces.
  An existing `attributes.name` is never overwritten.

## [0.63.0] — 2026-09-07

`check_workflow` now runs GHL's own validators instead of only describing what it cannot check.

### Added

- **The builder's validators, replayed over the API.** GHL validates a workflow client-side and
  nothing on the API rail does. Its 67 recovered validator bodies turn out to be runnable, so
  `check_workflow` compiles them into one shared scope — they call each other — and runs them.
  On a published workflow this took coverage from **7 of 35 steps to 25 of 35** and immediately
  found a defect the publish endpoint had accepted: an `assign_user` step pointing at a user that
  no longer exists.
- **`builderValidators`** in the result: `findings` (entries the error panel would show),
  `resourceLookups` (deferred existence checks the builder posts to the server — normal, numerous,
  and not problems), `uncheckedByType`, `crashed`, and `helperFidelity`. **Read `uncheckedByType`
  before `findings`:** zero findings over few validated steps is not a clean workflow.
- The headline names both passes rather than one.

### Fixed

- **`waitValidator` crashed on every named wait step**, because `isWithinLimits` was missing from
  the helper preamble. Found by running the port on an account that had one; ported faithfully from
  the recovered `utils/validation.ts`.
- **The coverage number is 61, not 136.** 136 type cards carry a `Validator` line and 118 name one,
  but only 61 have a body in the capture — the remainder are mostly *trigger* validators, which this
  capture does not include. Reporting the larger number would overstate coverage by more than double.

### Security

- The validator bodies are evaluated with `new Function`, so they are **embedded at build time and
  never sourced from the wire**, and the compiler refuses any entry that does not bind the
  identifier it is filed under — rejecting the whole set rather than one entry. Provenance is the
  control; the shape check exists so a tampered or truncated artefact fails loudly instead of
  compiling into something that looks like GHL.

## [0.62.1] — 2026-09-07

`check_workflow` now says what a zero error count does not mean.

### Changed

- 🔴 **GHL enforces a validator on 51 of 385 step types**, and the result now says so. The coverage
  note already said native steps are skipped rather than asserted clean, which reads like a limit of
  this tool; the larger fact is that it is GHL's hole and reproducing the builder more faithfully
  would not close it. The uncovered set is the one authors use most — `if_else`,
  `task-notification`, `goto`, `transition`, `find_opportunity`, `internal_update_opportunity`,
  `workflow_ai_decision_maker` — so **the builder's own Check Errors panel is blind to them too**.
  Measured on our mined rule set and corroborated by another operator replaying GHL's 67 validator
  bodies over 853 live steps: 528 validated, 325 with no validator to run.
  `task-notification` has no GHL validator at all, which is why the inner-type defect fixed in
  0.62.0 could sit published across 23 workflows: the *"Due date is a required field"* message that
  eventually exposed it comes from the drawer's Vue form, and that runs only when a human opens the
  step.

## [0.62.0] — 2026-09-07

A compiler bug that shipped 33 broken steps to one account, and the check that should have caught it.

### Fixed

- 🔴 **`task-notification` was built with the wrong inner type.** The compiler stamped
  `attributes.type` from the step row for every type, so the hyphenated row type landed inside
  `attributes` where GHL wants the **underscore** form. Such a step saves `200`, publishes clean and
  round-trips clean — GHL's publish validator does not inspect native step attribute shapes — and
  then the builder's task drawer cannot bind its model, falls back to its FIRST required field, and
  reports **"'Due date' is a required field"** on a step whose `dueDate` is set. Reported with 33
  live instances across 23 published workflows on one account, 33 hyphen and 0 underscore, because
  the engine stamped it rather than the author.
  Scope measured, not assumed: of the 56 types with a captured example carrying `attributes.type`,
  three diverge from their row type. Two are discriminators with their own builders
  (`internal_notification` carries the channel, `wait` the subtype); `task-notification` is the only
  rename. A test derives that set from the captures and fails naming any fourth.
- **`check_workflow`'s headline no longer impersonates the builder.** It read exactly
  `"Resolve N Errors"` — the builder's banner, word for word — while measuring only
  marketplace-described steps, and said `"Resolve 0 Errors"` about the very workflow whose builder
  banner read `"Resolve 1 Errors"`. The coverage note was honest and got read past, because the
  headline looked like a verdict. It now states its own scope:
  `"Resolve 0 Errors (1 of 17 steps checked)"`. A comment claiming the headline was a live-proven
  exact reproduction of the builder's panel is deleted, being disproven.

### Added

- **`check_workflow.nativeShapeIssues`** — a card-driven pass over the native steps the marketplace
  catalog does not describe, catching this class in workflows already built. Reported separately
  from `errorCount`, like `marketplaceDrift`, so the count keeps one meaning.
- **The opportunities surface, mapped.** The remote ships no source maps, so the request builders
  were mined from its 52 minified chunks and then executed: four forecast reports (all `POST`, all
  answering `201` for a read) with their enums recovered by probing, and the `smart-filters`
  collection — one route serving both saved views and smart tags, scoped **per pipeline**, with
  machine-readable error codes. 5 catalogue rows on that surface became 18.
- 🔴 **A `404` on the `/opportunities/` prefix is never evidence a route is absent.** The service
  reads any unmatched segment as an opportunity id and answers `OPPORTUNITY_NOT_FOUND` — the same
  trap as `/knowledge-base/`, now recorded on both.

## [0.61.0] — 2026-09-07

Typed tools for snapshots, four uncatalogued routes drained, and a test gate that was missing 962 tests.

### Added

- **Five snapshot tools** — `list_snapshots`, `get_snapshot_manifest`, `check_snapshot_conflicts`,
  `create_snapshot`, `refresh_snapshot`. This surface is **agency-scoped**, so a mistake is not
  confined to one sub-account, and three of its four traps are silent. `create_snapshot` uses the
  appengine endpoint (the legacy one captures any category you omit *whole*), validates every id
  against the account's own manifest before writing, and diffs the stored contents afterwards —
  a bad id otherwise answers `200` and produces an EMPTY snapshot with nothing reported.
  `refresh_snapshot` refuses an empty selection, which would re-capture the whole account and
  silently replace a curated snapshot. `check_snapshot_conflicts` sends the key names the server
  wants rather than the ones the wizard displays, which answer `400 ["Required","Required"]`.
- **Four catalogue routes** our own skills named and the catalogue lacked, each probed with ids that
  do not exist so nothing was written: `PUT /voice-ai/actions/{actionId}` (agentId and locationId go
  in the **body**), `PUT /calendars/events/appointments/{eventId}`,
  `POST /contacts/{contactId}/workflow/{workflowId}`, and `POST /knowledge-base/` — whose **trailing
  slash is load-bearing**: without it the same request answers `404` with an empty body and reads as
  "no create route". 1065 rows.

### Fixed

- **`npm test` never ran the skills' own suites.** It globbed `mcp-internal/test` only, so 962 tests
  across 78 files — the compiler, the lints, memberships, fast-forward — were invisible to the
  release gate, and a compiler regression could have shipped green. 1174 → 2149 tests.
- **The agency id was unreachable.** `auth.mjs` parsed `companyId` from the JWT and the return
  statement dropped it, and these tokens carry no such claim regardless. It now rides alongside
  `uid`, and the snapshot tools resolve it from `GET /locations/{locationId}`.
- **"There is no Conversation AI snapshot category" was wrong**, and the corpus contradicted itself
  about it. Measured: `asset-names` returns 51 categories including `conversation_ai`, and the test
  sub-account offers 2 of them. The operational conclusion holds — a flow bot still does not travel —
  but the category exists and holds AI *employees*. The skill and both corpus pages now say so.

### Changed

- **The catalog's declared `requiredFields` stays advisory, now with a measurement behind it.**
  Replaying every type's declaration against its own verified-live capture: 19 of 39 captures
  *violate* their own declared requirements, a 49% false-positive rate, because the declaration is a
  variant union rather than a requirement. Promoting it — even to the warn tier — would fire wrongly
  on half of all step types. Enforcement coverage cannot be widened by mining; only by capture.

## [0.60.2] — 2026-09-07

`create_smart_list`'s envelope is render-proven, so its advice now points at what is actually open.

### Changed

- **The result's `verification` line no longer sends operators to re-check the nesting.** It said only
  a browser could prove what the operator sees, which was true when the tool shipped and is no longer
  the open question. Measured in a logged-in browser against a control on the designated test
  sub-account: a list built by this tool showed **5 of 239** contacts with `Filters (1)` and no banner,
  while the same filter written one level flatter showed **all 239** with an "unsaved changes" banner.
  Same account, same user, same tag, same minute — only the nesting differed. The line now states the
  envelope is render-proven and points at the one thing an API still cannot answer: whether the
  operator's own filter selects the contacts they meant.

### Proof

- The negative case had to be written on the raw rail, because `create_smart_list` refuses to emit a
  one-level envelope. That refusal is the tool's entire purpose, so obtaining the control meant
  bypassing it deliberately. The broken list is left in place and named; there is no delete on this rail.

## [0.60.1] — 2026-09-07

The create-only opportunity helper skips on a duplicate; it does not fail the run.

### Fixed

- **`create_opportunity_strict`'s refusal text was wrong about the consequence.** It said the
  create-only helper "fails 400 duplicate opportunity when one exists". Runtime differential on the
  designated test sub-account says otherwise: the call does answer `400 OPPORTUNITY_NO_DUPLICATE`
  (with `meta.existingId` naming the card already on the contact), but the workflow records the step
  as `status: "skipped"`, `isSkipped: true`, `needRetry: false`, and the contact walks on to the end
  of the run. Nothing is marked failed and no error notification fires. That is precisely why 31
  mis-typed steps in a client build stayed invisible — there was no failure to find. The message,
  the compiler comments and both type cards now say *skipped*, and note that anything asserting the
  step ran must look for `skipped` rather than for the absence of an error.

### Proof

- **`create_opportunity` is an upsert — measured, no longer inferred from a display name.** Two
  published workflows differing only in the value and stage their step writes, both fired at one
  contact: same opportunity id, `createdAt` unchanged, value 111 → 222, stage New Lead → Engaged,
  still one card, read back through the public API on a separate rail. The create-only helper on that
  same contact in the same minute refused. Two step types, one contact, opposite outcomes.

## [0.60.0] — 2026-09-07

A typed create for smart lists, built so the caller cannot produce the one shape that breaks them.

### Added

- **`create_smart_list`** — the 73rd tool, and the first write on this surface. A smart list's
  `filterSpecs.filters` has to be nested **two levels** (an outer group whose children are groups),
  and one level fewer — the envelope `POST /contacts/search/2` takes, and the one any reasonable
  caller writes — is accepted with a `201`, reads back byte-identical, returns the correct rows from
  the search endpoint, and is then **discarded by the contacts screen at load**, which renders every
  contact on the account. No response and no read-back tells the two apart. So the tool never takes
  an envelope: it takes flat `conditions` (or `groups`) and builds the nesting itself.
- **Two hard refusals, both for inputs that create an invisibly-broken list.** An empty filter means
  "show every contact" on this surface rather than "not configured yet" — it is what the screen's own
  Copy/Save-as path produces — and a filter naming a field outside the account's filter-field
  catalogue is dropped at render for the identical symptom. Neither is written.
- **A count differential before the write.** `POST /contacts/search/2` with `pageLimit: 0` and
  `includeTotal: true`, against an unfiltered control, so the preview reports *matched vs account
  total* instead of a bare success. A filter matching the account total is called out as not
  filtering.
- **A structural read-back.** After the create the record is re-read on a separate request and the
  stored envelope re-judged with the same classifier `check_smart_lists` audits with. The result says
  plainly what it does not prove: only a browser settles what the operator sees.

### Changed

- **The nesting rule now lives in one place**, `core/smart-lists.mjs`, shared by the builder and the
  auditor. Two tools holding two copies of it is how this surface goes wrong twice — the auditor
  blessing a shape the builder does not emit, or the reverse — and neither disagreement would appear
  in any API response. Round-trip tests assert that what the builder writes, the auditor calls healthy.
- **Reach:** `POST /contacts/smartlist/`, `POST /contacts/search/2` and the contact `customFields`
  read are `proven` rather than `source-only`, and `GET /knowledge-base/associated-entities` likewise.

### Proof

Live-fired on the designated test sub-account: `TEST-CAP-smartlist-01` and `-02` created, both read
back byte-identical with the canonical nesting and classified `ok`, differential 5 matched against an
account total of 237; the unknown-field and empty-filter inputs both refused with nothing written.
The render itself is **not** proven — the browser available here has no session — and the corpus page
and the tool result both say so rather than implying the API check settles it. 21 new tests, 1174 green.

## [0.59.3] — 2026-09-07

A blank user id was as silent as a missing one, and is now refused.

### Fixed

- **`check_smart_lists` guards the empty `userId` case, not just the absent one.** 0.59.2 fixed the
  missing parameter; the session that mapped the surface then measured the full matrix and found
  `userId=` answers `200` with an empty array too — the shape a caller hits when a variable is
  undefined rather than absent, and one that slips past any "did I include userId" check. The
  server-side trigger is `globals=true`, which converts the missing-parameter 422 into an empty
  success. This tool takes the value from the credential, and that is `null` whenever the token
  carries no `authClassId`, so the case was reachable. It now refuses with a named error instead of
  reporting a clean account, and points at the escape hatch that works without a user id — checking
  one list by id, since the detail read is not user-scoped.

## [0.59.2] — 2026-09-07

The smart-list audit reported clean accounts as empty, and now checks the field half too.

### Fixed

- **`check_smart_lists` reported "no smart lists" on an account holding seven.** Its roster read
  omitted `userId`, which the route requires. Omitted WITHOUT `globals` it answers 422; omitted WITH
  `globals=true` — the spelling the corpus documented — it answers **200 and an empty array**, while
  every one of those lists reads back in full by id. An audit tool that says "clean" when six of
  seven lists render the whole account is worse than no tool, and on the strength of that empty
  answer I had already told a colleague their probe lists were deleted. They were not. The read now
  sends `userId`, and an empty roster claims only what it establishes: that this user owns none,
  not that none exist.

### Added

- **The field check the previous release could only name.** No endpoint serves the filter-field
  catalogue — the contacts screen assembles it in the browser — so the static half (89 keys plus 13
  aliases and 5 join paths, mined from contactsApp build 2490) is synced from the corpus and
  embedded in the bundle, and the account half is read live from its contact custom fields.
  `FILE_UPLOAD` and `SIGNATURE` fields are excluded exactly as the builder excludes them. A filter
  naming a field the account does not offer is now caught — that is what a deleted custom field does
  to a list that worked yesterday.
- **Each row says WHICH failure it found**, because an unknown field and a flattened envelope produce
  the identical symptom and an operator told only "renders everything" fixes the wrong one. A list
  with both says both, and says that correcting the nesting alone will not fix it.
- Two things stay deliberately unjudged and are stated in the output: `score`, which is only real
  when the account has a published score profile that nothing here reads, and an unresolved
  `custom_fields.*` on an account holding a TEXTBOX_LIST field, whose option ids the customFields
  endpoint returns as plain strings with no ids. Both would be false positives, and a false
  "renders everything" sends someone to break a list that works.

  Live-fired on the sandbox: 7 lists checked, 6 caught, and the one that passes is the one the
  session that mapped this surface had verified in a browser.

## [0.59.1] — 2026-09-07

The smart-list audit states the one failure mode it cannot check, rather than letting a clean
verdict be read as more than it means.

### Changed

- **`check_smart_lists` now says what it does not check.** There is a fourth way a list renders the
  whole account: the contacts screen drops any filter whose FIELD is not in that account's
  filter-field catalogue, down the same code path, with the same result, and it keeps a
  `removedCount` it never shows. That is invisible from the nesting, and no endpoint this project
  knows serves the catalogue it would need — so the tool reports the fields it found and states in
  its output that a verdict of "ok" means the SHAPE is right, not that every field resolves.
  Inventing an allowlist would have flagged working custom-field filters as broken, which is a
  worse answer than a named gap.

## [0.59.0] — 2026-09-07

A read-only audit for the smart-list failure that no read-back can catch.

### Added

- **`check_smart_lists`** — reads every smart list on a sub-account and reports which ones render
  as the WHOLE ACCOUNT despite storing a filter. `filterSpecs.filters` must be nested two levels;
  a one-level shape (which is exactly what `POST /contacts/search/2` takes, and what any reasonable
  caller writes) is accepted with a 201, reads back byte-identical, returns the correct rows from
  the search endpoint, and is then discarded by the contacts screen at load. Five lists across three
  client accounts were in that state on 2026-09-07 while every API check agreed they were fine. The
  tool also catches an empty filters array (the Copy/Save-as path produces these: it carries name,
  columns and sort but no filter) and reads a `400 "Invalid SmartList id"` as DELETED, because this
  surface never answers 404 and reading its 400 as a bad argument blames the caller for someone
  else's deletion.
  Read-only on purpose: a smart list **cannot be deleted through the API** — `DELETE` is 404,
  `PUT {deleted:true}` is refused, and the `/lists/dynamic` delete answers 200 while the record
  survives in the projection the contacts screen reads. So a create is permanent and its tool needs
  the operator's word. The classifier is pinned against both shapes exactly as the corpus records
  them, the canonical one taken from a list a human built in the interface.

## [0.58.2] — 2026-09-07

One rule, promoted to where every agent sees it.

### Added

- **"Assume replace, not merge" is now in the MCP server instructions.** Three unrelated rails were
  found doing it independently: `POST /forms/{id}` deletes every key absent from the body and has no
  PATCH; `PUT /calendars/{id}` reset `openHours` to `{}` for a body that named only the slot fields;
  the public update-calendar and update-pipeline rails do the same, which the pipeline-specialist
  skill had already recorded from a client build in July. The damage is always to a field the caller
  never mentioned, so a read-back that checks only what was sent reports success on it — which is
  why this sits beside the existing "a 200 is not proof" paragraph rather than in a skill. The
  calendar half is proven in `knowledge/corpus/calendars/40-rules/`; the forms half in
  `knowledge/corpus/forms/40-rules/`.

## [0.58.1] — 2026-09-07

The forms surface settled on one canonical host, and the harvester learned that a page's stated
base is about its own surface rather than every endpoint the page mentions.

### Fixed

- **Eight forms and survey endpoints shipped twice**, once per host, purely by which corpus page
  recorded them. The surface owner settled the spelling at `services` (the rail the builder itself
  sends on), and the duplicates collapse: catalogue 1072 → 1064. Three of the eight were survey
  paths minted from a sentence saying nothing in the product calls them — the same shape as the
  `GET /forms/{bad}` line fixed earlier, now reworded in prose on both the corpus page and the
  `ghl-forms` skill. The skill-claims lint added in 0.58.0 caught the skill's copy of that fault on
  its first real run, which is exactly what it is for.
- **`POST /workflow/generate-image-ai/{locationId}/prompt/enhance` was on the wrong host.** It sat
  under `services` because the page that documents it states a services base, while that page's own
  text says the `/workflow` prefix IS the backend spelling. Corrected to backend.
- A stated base could drag an unrelated endpoint onto the wrong host — a forms page naming
  `POST /locations/{locationId}/customFields/` in passing moved it off backend. It happened twice
  and only the loss guard caught it. The harvester now scopes a page's base to the segments its
  surface's sidecar claims, but only where a mined tree already owns the prefix, so pages whose
  surface has no sidecar keep correcting the mined host (the inbound-webhook rail is live-proven on
  backend while the mined tree files it on services).

### Changed

- The `/forms/` host-parity ledger entry says why consolidating made it cover MORE rows, not fewer:
  the corpus now spells every forms path `services` while all five typed forms tools dial the
  proven backend Bearer rail. Both are right; the entry records that rather than hiding it.

## [0.58.0] — 2026-09-07

A plugin improvement programme: the opportunity step that silently no-opped, a round-trip verifier
that was blind on sixty step types, a typed rail for forms, live probe verdicts reaching the
catalogue, and three gates that were built and never wired. Seven of the defects fixed here were
found by the work itself rather than reported. Receipt:
`STATUS-2026-09-07-plugin-improvement-programme.md`.

### Fixed — the reports-success-does-nothing family, continued

- **`create_opportunity` compiled to a create-only action, so every create-or-update intent
  silently no-opped for returning contacts.** The compiler mapped the IR type to
  `internal_create_opportunity`, a picker-invisible helper whose own GHL description reads "if
  duplicate opportunities are disabled and an opportunity already exists in the same pipeline, the
  action will not execute" — and the IR then rewrote the wire name back onto the lean one, so the
  builder's real **Create/Update Opportunity** action (`create_opportunity`, locale key
  `create_update_opportunity`) was unreachable except through `kind:'raw'`. The step saved,
  published and round-tripped clean; the failure was a `400 duplicate opportunity` at runtime that
  nothing on the build path could see. One client build had 31 steps retyped by hand (2026-09-06).
  `create_opportunity` now compiles to the builder's own upsert: flat snake_case attributes,
  `allowBackward` / `allowMultiple` for the drawer's two mutually exclusive switches, `pipelineId`
  required (GHL's validator emits `pipeline_required` without one), status checked against GHL's
  Status enum, and `lostReasonId` refused unless the status is `lost`. A stage-less step is allowed
  and warned, because it can only ever update. The create-only helper stays reachable by its own
  name, `create_opportunity_strict`.
  **Live-proven on the sandbox** (draft `<sandbox draft>`, read back on a
  separate request): GHL stored every emitted key verbatim, `allow_backward: true` persisted, asset
  pre-flight returned 0 errors and 0 warnings, and the strict type kept its
  `__customInputFields__` shape beside it. **Still owed:** the runtime differential — one contact
  enrolled twice, the upsert moving the existing card where the strict step answers 400. That
  needs a published workflow.
- Because the type now compiles to the action GHL actually validates, an opportunity step whose
  pipeline never resolved is **refused at compile** by GHL's own mined `pipeline_required` guard
  instead of being built blind. `ignoreUnresolved` does not buy past it: enforcement is a separate
  gate and `build_workflow` exposes no `skipEnforcement`.
- **Round-trip verify was blind on 60 step types.** It asked only the attested required-field
  table, which knows eight (all `conversationai_*`, each one paid for with a live probe), so a
  workflow could come back `{pass: N, issues: []}` while the builder rendered a step with a red
  error badge and refused to publish it. The compiler already refuses 49 types against GHL's own
  mined publish validators; verify now replays those same throw-tier guards against what GHL
  actually STORED and reports `failsGhlGuard`. Coverage goes from 8 types to 57, and reading the
  guards off the read-back also catches a required field the server dropped after accepting it.
  Warn-tier guards stay compile-time advice and never become verify issues.
- **`scripts/build.mjs` crashed on every run** — `pathToFileURL` was used and never imported, so
  the skill's canonical build entry died with a `ReferenceError` before it read anything. Found by
  using it.

### Changed — the forms rows carry their own proof

- The forms surface's proof ledger reached the catalogue as nothing but paths. A
  `_data/endpoints.json` sidecar now declares all 25 routes with a proof tier (21 executed, 4
  observed — share, image, export and delete were never run on any account), so 20 rows gained
  proof, bodies, returns and their traps. Three folder rows move host because the folders page now
  states the base it always used; the loss guard named all three first. Eight forms endpoints still
  ship twice, once per host, because other pages state no base — that is one canonical-spelling
  decision away and it is recorded, not silently fixed. 1070 → 1072 rows.

### Changed — reach stops being a guess on 76 rows

- **Live probe verdicts now reach the catalogue.** `reach` came from a hand-maintained overlay and
  nothing else, so 893 rows said `source-only` — indistinguishable from "nobody has looked". The
  knowledge repo's probe has existed since 2026-08-25 and dead-ended in `sniffs/`; it now writes
  `catalog/endpoint-reach.json`, which the build reads BELOW the overlay and ABOVE a sidecar's
  `proof`. That precedence is the point: a human who probed beats a script that probed beats an
  author's claim the code cannot verify. A read-only sweep of 302 rows on the sandbox promoted 70
  to `proven` and 6 to `refused`, with zero demotions and zero rows added or removed.
  **source-only 893 → 817.**
- The 145 inconclusive answers promote nothing. Fifty-six are 422s where the endpoint named a query
  key the probe did not send, which is a statement about the arguments, not about reach.

### Added — the forms rail, and two surface skills

- **Five typed tools for forms** — `list_forms`, `get_form`, `create_form`, `update_form_data`,
  `list_form_submissions`. The surface was mapped and live-proven on 2026-09-06 and until now
  reached an agent only through `raw_request`, which carries none of its four traps: the save is a
  whole-document REPLACE with no PATCH (so a bare write of one key deletes the rest of the form), a
  save issued right after the create answers 404 seven times out of seven, reads lag writes by
  seconds so an immediate read-back returns the previous document, and two keys are renamed by the
  server on write. `update_form_data` reads-merges-writes and its preview names every key it is
  preserving; `create_form` runs the save as a polled retry and verifies on field tags; `get_form`
  turns GHL's 400-for-unknown-id into a named refusal instead of a bare bad-request.
  **Live-fired on the sandbox 2026-09-07, 13 of 13 assertions**, including the one that matters: a
  `formAction`-only edit left all three fields and the styling intact, where a raw write would have
  destroyed them. Form `AhqijQSeEcorOhXiFxlj` left in place.
- **`ghl-forms` and `ghl-snapshots` skills.** Forms documents the four traps, the no-draft-state
  rule (a form is live at its widget URL the moment it exists), the world-readable document, and
  the strict query shapes. Snapshots has no typed tool yet and the skill is why: four of its write
  calls do something other than what their name suggests — `/snapshots/create` hangs where the
  appengine create works, an empty `extras` on refresh silently discards the curation, a bad id
  gives you a 200 and an empty snapshot, and the conflicts endpoint refuses the wizard's own key
  names. Both skills' endpoint claims are checked by the new lint.

### Added — gates

- **A skill-claims lint.** Skills are hand-written prose telling an agent which endpoint to call,
  and nothing checked those claims against the catalogue shipped beside them — while the catalogue
  is regenerated from the corpus on every knowledge commit and the skills are not. Every
  `METHOD /path` token in `skills/**/*.md` must now resolve to a catalogue row (parameter spelling,
  `:id` style and trailing slashes normalised). It runs under `npm test`, so under `pretest` and
  the release suite, with no new hook. 99 distinct claims, 15 unmatched today, each recorded with
  a reason and a class: PROSE (notation, not an endpoint), RELATIVE (real, written against a base
  the section states), PUBLIC_API (a different rail), and UNCATALOGUED — five claims that look real
  and have no row, each either a wrong skill or a corpus page we owe. That last count is pinned so
  it cannot grow quietly, the allowance list is checked for rot, and the scan asserts it actually
  read something so it cannot pass by finding nothing.
- `scripts/check-example-pointers.mjs` has existed since the type-catalogue work and was wired into
  nothing. It now runs in `pre-push`.

### Changed

- The capabilities index and the workflow-specialist catalogue now say which opportunity action is
  which, and `internal_create_opportunity`'s entry carries GHL's own "will not execute" sentence.

## [0.57.0] — 2026-09-07

The 2026-09-06 rail findings: 32 engine items compiled from four booking rails on four accounts
(28 Aug to 6 Sep). The highest-value family first — **a write that reports success and does
nothing** — then the two warnings that pushed people to rewrite working flows, then the caps,
then the convenience ops and tool notes. Every item names the finding it came from. Receipt:
`STATUS-2026-09-07-rail-findings-engine-fixes.md`.

### Fixed — the reports-success-does-nothing family (backlog 1–4, 13, 16, 31, 32)

- **Op keys are STRICT.** Every `edit_workflow` op accepts a fixed key set; an unknown key refuses
  the whole call BY NAME, with the accepted list and, for the known mistakes, where the value goes.
  Four live findings, one mechanism: `modifyTrigger` with `conditions` at the op's top level
  (R-67, R-96 — eight dead rails on one account, recurring a day later on another), `modifyTrigger`
  with a top-level `name` meant as the NEW name (R-101 — the top-level `name` is the MATCHER, so
  the rename verified clean and never happened), `modifyTrigger` with `status` (R-80), and
  `modifyStep` with `attributes` instead of `attrPatch` (R-115). In each the engine consumed
  nothing, re-sent the stored record, and its verifier compared that record against itself.
  `triggerId` together with a top-level `name`/`type` is refused as ambiguous. **Only an op's
  TOP-LEVEL keys are checked**: `stepId` on `modifyStep`, `step.attributes` inside
  `appendStep`/`insertBefore`/`insertAfter`/`retypeStep`, and `trigger.filters` stay exactly as
  they were — nothing that used the documented shapes breaks.
- **`modifyTrigger` takes `trigger.conditions` in the STORED shape, verbatim** — R-67's proven hand
  recipe, typed — or `trigger.filters` (author rows, expanded like a create); never both. A patch
  whose every value already matches the store is planned as a **NOOP**: shown in the preview with
  the reason, warned `TRIGGER_NOOP`, not sent (D-67: a no-op PUT "verified" a write that never
  happened). `addTrigger` takes `conditions` verbatim too, so a stored trigger can be cloned onto
  another workflow without silently posting `conditions: []`.
- **The trigger verifier reads the store, not the intent.** Each planned write records
  `requested` — the fields the CALLER named, as they must read back — and the round trip holds the
  store to them (`requestedByCaller` on a mismatch) and to the server's own `date_updated`, which
  the server stamps itself on every write it applies and ignores from the client. An unmoved stamp
  after a 200 is a `date_updated` mismatch: the PUT changed nothing. Every check reports
  `dateUpdated {before, after, moved}`.
- **The asset pre-flight says which document it describes**, `phase: 'pre-write'`, and is re-run
  over the PERSISTED document after a write (`verify.assetPreflightAfter`, phase `post-write`); an
  error that survives on a touched step warns `ASSET_ERROR_PERSISTS_AFTER_WRITE`. R-96 read a
  correct, persistent pre-write error as a stale cache. **`ignoreAssetErrors` is refused** when the
  flagged asset id is one this edit's own ops are REPLACING (`replaceFieldId` / `replaceTag` /
  `replaceInAttributes` old values) — that is exactly the case where the error is real and the
  write is the fix. The plain refusal names the phase and the risk instead of offering the hatch as
  a third option.

### Fixed — false warnings (backlog 17, 24, 6)

- **`GRAPH_CONTEXT` "a branch leading with a container is never chosen" was FALSE.** Agent span
  traces on a live client account show a splitter choosing a branch whose first step is a NESTED
  SPLITTER, repeatedly, on real patients (R-113, R-131). The rule is narrowed to the one head type
  that was measured (`conversationai_book_appointment`, sandbox 2026-08-30) and worded as a
  heuristic to verify against a live run, not a platform rule.
- **`OPP_WRITE_UNBOUND_PATH` fired on the canonical pattern it recommends.** The edit and repair
  verifiers handed the lint only the touched steps, so its parentKey walk hit a missing parent on
  the first hop for a step sitting directly under `find_opportunity → Opportunity Found` while the
  runtime log showed it updating the card (D-85, D-89). The lint now walks the whole document and
  reports only the touched steps (`scope`).
- **`MODIFY_NOT_NORMALISED` fires only for keys a patch INTRODUCES** on a non-normalisable type.
  Overwriting keys the wire shape already carries (a goto's `targetNodeId`, an opportunity step's
  rows) is silent; the warning names the new keys.

### Added — measured caps (backlog 15, 25)

- **`engine/field-caps.mjs`**: the four caps crossed live and read back —
  `conversationai_objective.instructions` 1000, `conversationai_ai_message.message` 600,
  `conversationai_book_appointment.promptInstructions` 500, `conversationai_ai_splitter.description`
  500 (D-68, D-74, D-81, D-88, R-144; `conversationai_continue` has none, 821 stored and ran).
  `edit_workflow` and `repair_workflow` REFUSE an over-cap value on a step they touch
  (`VALIDATION_FAILED`, length and cap named; hatch `allowOverCap:true` writes it and keeps a
  `FIELD_CAP` warning); `build_workflow` warns; `describe_step_type` carries `caps` on the card.
  Every live schema violation also lands in `warnings` as `SCHEMA: …`, not only inside
  `schemaViolations` — three caps were crossed in one week because nobody read that block.

### Added / Fixed — engine ops (backlog 12, 18, 20, 5, 8, 19)

- **`moveStep` moves the `parentKey` back-pointers with the `next` edges.** GHL's save validator
  refuses a document whose two disagree (`INVALID_STRUCTURE`), so no reorder through the engine
  had ever committed while the preview looked clean (D-15, D-64). The entry step cannot be moved
  (`insertBefore` is the door).
- **`addBranch` on a `conversationai_ai_splitter`** appends a user-defined transition row plus its
  `transition` node, last, in the compiler's shape; `addSplitterBranch` is an accepted spelling;
  the new branch is an `appendToBranch` target by name. Every new intent on a live flow bot was a
  hand-authored whole-document PUT before this (Deposit S17).
- **`updateSettings.name`** renames the workflow (ED-09; builder cap 100 characters, R-58).
- **Tag rows union their operators**: `contact.tags` is two catalogue rows with one value ("Has
  tag" `index-of-true`, "Doesn't have tag" `index-of-false`); reading only the first flagged the
  UI's own "Doesn't have tag" as off-menu on every `customer_reply` trigger (R-74).
- `replaceInAttributes` already reached nested paths (`__customInputFields__[].value`,
  `branches[].segments[].conditions[].conditionValue`); pinned by test, documented (backlog 5).
- `insertBefore`/`insertAfter` with `stepId` name `beforeId`/`afterId` (backlog 19).

### Added / Fixed — tools (backlog 14, 28, 11, 26, 10, 23, 29, 30, 21, 27)

- **`update_convai_agent` strips `workingHours` and `steps`** from the read-merge-write body: the
  PUT's DTO refuses them outright (`422 "property workingHours should not exist"`), so no agent
  whose GET carried them could be edited, and the autoPilot mode switch failed the same way
  (R-143, D-68, backlog 28).
- **The secret scrubber no longer redacts HTML `data-*` attribute names.** GHL step HTML carries
  `data-cv-token="true">{{message.body}}`; the labelled rule read `token="true"` as a credential and
  `export_workflow` returned `<redacted>` where the visitor's message belonged — a clone built from
  that export lost it (R-98). The JWT and `Bearer …` rules still scan every string.
- **`get_trigger_logs` flags `conv_ai_trigger` / `conv_ai_autonomous_trigger` as `noStats`**: 0
  attempts on every account minutes after a proven fire (R-150, D-84); the `added_to_workflow`
  enrolment row in `get_workflow_logs` is the only proof of a conv-AI fire. The note lists nine
  no-stats types.
- **`raw_request` refuses a trigger POST carrying root `workflow_id` and no `workflowId`** — the
  create route binds from camelCase `workflowId` only, so the stored shape returns 200 with an id
  and mints an ORPHAN (R-95: four on a client account). The per-trigger PUT is untouched.
- **`deleteStep`/`deleteContainer` on a PUBLISHED workflow counts the contacts parked on the
  deleted steps first** (one `count-per-step` read) — `preview.parkedOnDeletedSteps` and a
  `DELETE_EJECTS_PARKED_CONTACTS` warning: those runs end `step_was_deleted_by_user`, and an
  autonomous trigger does not re-fire for them in that session (D-83).
- **`replaceFieldId` resolves the NEW id on this account** (`GET /locations/{loc}/customFields/{id}`)
  and refuses `UNRESOLVED_DEPS` when it does not — field ids differ per account, standard fields
  included, so a cloned objective can carry a foreign id that "works" (D-86). Hatch:
  `ignoreUnresolved`.
- **`get_workflow_logs` labels a refused objective write** (`objectiveWriteFailed`, from
  `actionFrom.response.msg` "Objective met but field update failed - proceeding due to
  allowPartialSuccess") and counts them (`objectiveWriteFailures`) — the only trace of a write the
  Conversation AI service dropped; a platform transient seen in bursts on every account (D-86,
  D-90).
- **Large documents go through files.** `export_workflow {stepIds?, writeTo?}`,
  `get_workflow_logs {writeTo?}` (scrubbed, absolute path, summary returned), and
  `repair_workflow {templatesPath}` (an export file, a raw GET body, `{templates}` or a bare
  array). A 120-step flow bot is above the inline argument and result caps, which is why every
  read-back on the rails was a file parse (ED-09, D-78, R-146).

### Already true, recorded so nobody re-files them

- Backlog 22 (a new root appended to the END of the templates array never runs): `edit_workflow`
  and `repair_workflow` have refused `ENTRY_NOT_FIRST` since the entry-step lint; the finding was
  about a hand PUT, which no guard sees.
- Backlog 9 (the rename rail bumps `version`, R-66): that rail is a client-side script, not in the
  plugin; nothing here gates on `version` after a rename.
- Backlog 7 (a trigger that only DELETE stops, R-80): not reproducible from the corpus; the
  `status` rail is live-proven elsewhere and the account-specific case is recorded, not fixed.
- Backlog 31 (`PUT /contacts/{id}` with `{"phone": ""}` answers 200 and changes nothing; `null`
  clears): recorded, not annotated — the catalogue has no row for that endpoint (no mined
  front-end calls it and no corpus page documents it), so the note has nowhere to attach until
  a contacts surface is captured.

### Changed

- **Three endpoints shipped twice, and the corpus's own proof never reached the catalogue.** The
  adoption guard compares a typed tool's declared path against the catalogue, and its `normalize`
  stripped parameter names but not the query string — so the six capabilities that carry required
  query switches (`…/categories?product_id=…`, `…/apply-theme/{id}?template_id=…` and four more)
  matched no row: each lost its `coveredBy` on the real row AND was adopted a second time as a
  `typed-tool` twin. An agent that found the source-only twin was told nothing covered a path a
  shipped tool calls on every run. Query stripped; 1076 → 1070 rows, zero duplicates, and six rows
  gained `coveredBy` (172 covered, up from 168). Three memberships rows now read `source-only`
  where a duplicate twin used to read `proven` — the coverage that decides what an agent calls is
  unchanged, and the memberships host contradiction behind it is a probe, not an assertion.
  Separately, a `_data/endpoints.json` sidecar records per row whether its author EXECUTED the
  call or only OBSERVED it in the app's request builders, and the build dropped that field
  entirely: 43 executed rows shipped indistinguishable from paths nobody has called. `proof` is
  carried through and promotes `reach` to `proven` (never to `proven-live`, which stays reserved
  for a dated overlay note; the hand-curated overlay still outranks it). 936 → 893 source-only.
  `search_endpoints` now always states `reach`, so "known to be unreached" is no longer
  indistinguishable from "nobody has looked". Three new tests pin all of it: no duplicate row, no
  silently unmatched capability, and the promotion ladder.
- **The endpoint catalogue regenerates losslessly again.** `knowledge/`'s harvester never read the
  AI Studio sidecar its 40 `/vibe-ai/*` rows had been hand-merged from, so any regeneration — the
  release's own step 3 included — dropped 52 rows. It now reads every `_data/endpoints.json` first,
  resolves base-less page paths against it, and both it and the merge that `npm run sync` runs
  REFUSE to write when a row would vanish, naming each (`--allow-removals` to override). Catalogue
  1011 → 1076 rows: the forms surface (34), the snapshot surface (28), the AI usage/domain rows and
  the brand-kit list calls. `tool-host-parity` records `/forms/` as a both-hosts family (the forms
  corpus proves it by differential); no tool changed host.
- `edit_workflow`'s description and `references/editing.md` carry the strict-key contract, the
  `modifyTrigger` shape, the NOOP rule, the caps, the file paths and the parked-contact warning.
  Three schema-check tests that pinned "an over-cap value still commits" now pin the hatch.
  `capability-manifest.json` regenerated (238 rows: `count-per-step` and `customFields/{id}` on
  `edit_workflow`).

## [0.56.1] — 2026-09-04

The fifteen AI Studio tools now carry **`proof: live-runtime (2026-09-04)`**, up from `documented`.

### Changed

- **Proof labels earned by the live-fire pass.** 0.56.0 shipped the AI Studio tools as
  `proof: documented` because none had been executed against a real account. Every one of them has
  now been, through its registered handler with the real gateway — receipt
  `STATUS-2026-09-04-ai-studio-live-fire.md` at the repo root. The catalogue, the `describe()`
  fallbacks and the guard tests move together; the guard now pins the *dated* label, so a newer date
  needs a newer receipt and an older label is a regression.
- `ghl-ai-studio` skill: the "not yet live-fired" paragraph is replaced with what the receipt proves
  and, more usefully, what it does **not** — the two `answer_studio_question` variants that never
  arose, and a `failed` build status that has still never been observed.

Nothing else moves. The 0.56.0 "Known limitations" entry below stays as the record of what was true
when 0.56.0 was cut.

## [0.56.0] — 2026-09-04

A new surface: **GoHighLevel AI Studio**, internally called `vibe` (routes, API prefix and config
keys all say `vibe`; only the sidebar says "AI Studio" — searching a bundle for the user-facing
name finds nothing). Fifteen typed tools, a fourth gateway rail, a new skill, and one narrow
exemption in the credential guard. Tool count 51 → 66.

### Added

- **Fifteen AI Studio tools**: `find_ghl_site`, `list_studio_sites`, `get_studio_site`,
  `read_studio_site_content`, `get_studio_site_history`, `get_studio_site_diffs`,
  `get_studio_preview`, `create_studio_site`, `generate_studio_site`,
  `get_studio_generation_status`, `answer_studio_question`, `cancel_studio_generation`,
  `set_studio_secrets`, `publish_studio_site`, `unpublish_studio_site`. `find_ghl_site` resolves a
  domain, slug or name to the surface that actually owns it — AI Studio projects and funnels are
  disjoint collections, so asking the wrong one returns an empty list that reads as "does not
  exist" rather than "wrong surface".
- **A fourth gateway rail: `firebase`**, reaching Firestore directly. AI Studio keeps its
  conversation, its versions and its per-file diffs there, and none of it has a REST endpoint.
  Every request carries a per-request host assertion against `firestore.googleapis.com`, the same
  treatment the existing `ai` rail already gives the agency-admin `token-id`.
- **`ghl-ai-studio`** — a new skill, plus orientation routing (`ghl-orientation` now sends any AI
  Studio / `vibe` / "AI website builder" task here). It carries what the tools alone cannot:
  resolve the surface before acting (see `find_ghl_site` above), look at the rendered page in a
  browser before publishing — a plain HTTP fetch returns a Cloudflare challenge, and a prior sweep
  found a page whose builder-reported success hid a live weather widget silently failing on the
  actual DOM — and a required factual pass, because AI Studio fabricates social proof by default
  and nothing generated publishes without one.
- **Spend is reported, never capped.** `generate_studio_site` preflights the usage policy and
  refuses only when the server itself says no; every generation returns `spendUsd` and a
  cumulative `sessionSpendUsd`. Deliberate: the account this was measured against carries
  `unlimited: true` and `blockOnLimit: false`, and nothing here adds a ceiling GHL doesn't already
  enforce.

### Changed

- **`core/errors.mjs`**: the credential guard now permits conventional secret NAMES (`API_KEY`,
  `SESSION_TOKEN`, etc.) as keys inside a `secrets` map, and only there — the guard was otherwise
  refusing the most ordinary input a secrets map can hold. Values are still scanned in full, and a
  credential passed as a top-level argument is untouched. This is a change to a security control,
  narrow and deliberate: it suppresses the key-NAME rule for the direct children of a `secrets`
  object, nothing else.

### Fixed

- **`/internal-connect` runs on Windows** (PR #4, [@zedricedwardc](https://github.com/zedricedwardc)).
  Six embedded snippets loaded the plugin's own modules with a raw `C:/…` path, which Node's ESM
  loader refuses (`ERR_UNSUPPORTED_ESM_URL_SCHEME`), so every mode died on its first statement;
  and an un-normalised `process.cwd()` made a *registered* folder read as unregistered, routing to
  `claude mcp add` — which rewrites the entry and drops `GHL_INTERNAL_LOCATIONS`. Both fixed with
  `pathToFileURL` and separator normalisation; the doc-contract test now guards against any raw-path
  import returning. The same defect in `create-ghl-workflow/scripts/build.mjs` is fixed alongside.

### Known limitations

- **Not yet live-fired.** All fifteen tools carry `proof: documented`. The endpoints behind them
  were mapped live on 2026-09-04 (117 captures), but the tools themselves have not been executed
  against a real GoHighLevel account. Live proof is a separate, operator-gated pass that will land
  as a dated `STATUS-…-ai-studio-live-fire.md` receipt.
- **Deliberately absent**: custom-domain attach/remove, every `DELETE`, version restore/prewarm,
  feedback, and brand boards/voices (a different surface entirely). Left out on purpose, not
  discovered missing by trying them.

## [0.55.0] — 2026-09-04

Three corrections to `ghl-system-conventions`, all found by actually using it: two by running its
evals against the standalone install, one raised by the operator reading the output.

### Changed

- `ghl-system-conventions`: the layer list ends with the pre-build document as layer 6, so a
  first reply that is (correctly) all questions still says where the design will land. Found by
  running the skill's evals against the standalone install: a thin brief got questions, as the
  rule demands, but never mentioned the approval document.
- `ghl-system-conventions` / `build-doc-spec.md`: the pre-build document now specifies a
  **visible light/dark toggle** (auto → light → dark, `data-theme` on `<html>`, remembered in
  `localStorage`), not just `prefers-color-scheme`. It also specifies what the toggle has to do
  about mermaid: the library bakes its palette in at `initialize()` and replaces each source
  block with an SVG, so a theme change means stashing the sources, restoring them, dropping
  `data-processed`, re-initialising from freshly read custom properties and re-running. Proven
  on a generated document: 17 diagrams, 0 errors, node fill and page ground both flip, choice
  survives a reload.
- `ghl-system-conventions`: **custom values and custom fields have a human-readable NAME and a
  `snake_case` KEY**, and the skill only said "snake_case" — which read as though the name itself
  were snake_cased. The name is what a person picks from a dropdown (foldered values show as
  `folder.name`); the key is what automations reference (`{{custom_values.ai_persona_name}}`).
  Corrected for both. Raised by the operator; confirmed against the corpus.

## [0.54.0] — 2026-09-04

`ghl-system-conventions` is now also a **standalone skill** anyone can install without the plugin:

```
npx skills add uxieee/ghl-system-conventions
```

### Added

- **The skill carries GHL's type vocabulary itself.** `catalog/type-cards.json` (a byte-identical
  copy of the plugin's catalogue — 293 step and trigger types, 145 native) plus a generated
  `references/ghl-types-index.md` and `scripts/types.mjs` (`types.mjs wait` prints the card,
  `types.mjs <term>` searches). Standalone users get the same schema truth `describe_step_type`
  serves in the plugin; the plugin path still wins when installed. Both files are produced by
  `scripts/build-skill-types.mjs`, run by `npm run sync`, checked by the freshness gate
  (`skill-types`), pinned by `test/skill-types.test.mjs`.
- **`scripts/publish-standalone.mjs`** (`npm run publish-skill -- --version X`) publishes the skill
  to `github.com/uxieee/ghl-system-conventions` — a **mirror**: fresh clone, tree replaced from
  the plugin copy, README rendered from `scripts/standalone-readme.template.md`, commit + tag
  stamped with the plugin version. `npm run release` runs it last (`--no-mirror` to skip), so the
  mirror can only ever carry a version that exists as a plugin release.

### Changed

- The skill's text now names its two settings — standalone, and with the plugin — and says
  where truth comes from in each (a new "What this needs" section; recon and corpus sections
  reworded so no path points at a tool the standalone user does not have).
- The skill addresses "the operator" rather than a named person, so the public page reads
  neutrally. The rules are unchanged.

## [0.53.0] — 2026-09-03

### Added

- **`ghl-system-conventions`** — the sixteenth skill: how a GHL system should *look*. Recon
  before responding, layer-by-layer design gates (business → pipeline → workflow list → each
  workflow → copy), naming (`NN - Name`, `namespace:value`, `snake_case`), the stage-vs-field-
  vs-tag decision rule, pipeline tests, the hard rules, and the pre-build HTML approval
  document with a worked example. Account-agnostic. Moved here from a standalone folder; the
  corpus references now go through `describe_step_type` / `describe_endpoint` first and read
  the `knowledge/` repo only when it is beside the plugin source.
- `docs/specialist-contract.md`: the blueprint step loads `ghl-system-conventions`, and intake
  asks in one structured list (grouped, each with why it changes the build) rather than one
  question at a time — the format that survived three correction rounds.
- **`npm run sync`** (`scripts/sync-generated.mjs`) — regenerate every generated artefact in
  place and run the freshness gate. `knowledge/`'s `post-commit` hook now runs it, so a corpus
  commit updates the plugin's copies instead of leaving a reminder; the hook never commits and
  never fails the corpus commit. `release.mjs` uses the same script as its regenerate step, so
  there is one regeneration path.

## [0.52.0] — 2026-09-03

A release can no longer be cut from stale generated artefacts. The plugin ships five things that
are compiled from elsewhere — type cards from the corpus, the mined endpoint source, the compiled
catalogue, the two capability manifests, and the dist bundles that embed all of it — and until
now nothing but memory said when to regenerate them. Today's two releases showed the cost: 0.50.0
went out with a red test because the suite ran on a development branch instead of the tagged
tree, and a second 0.50.0 was prepared on a branch that had not fetched.

### Added

- **`scripts/check-generated-freshness.mjs`** — regenerates every generated artefact into a temp
  dir and fails on any difference, **naming what differs** (rows added, rows the shipped copy has
  that regeneration would DROP, rows whose fields changed — shipped → regenerated). Wired into
  `pre-push` and into mcp-internal's `pretest`, so `npm test` refuses a stale tree. The checks
  that need the sibling `knowledge/` repo skip, and say so, when it is absent.
  `mcp-internal/test/generated-freshness.test.mjs` pins it from both sides: green on the real
  tree, red — with the row named — when a shipped artefact is made stale on purpose.
- **`npm run release -- <version>`** (`scripts/release.mjs`) — the one door a version leaves
  through: preflight (main, fetched, not behind, clean, version above current, dated CHANGELOG
  entry) → print the drift → regenerate everything → freshness gate → bump both manifests → full
  suite on *this* tree → commit, tag, push, GitHub release, `claude plugin update`. `--dry-run`
  stops before any git state changes and restores the manifests. Rules live in
  `scripts/release-lib.mjs`, pinned by `test/release-lib.test.mjs`.
- `build-endpoint-catalog.mjs --out <path>` so the gate can compile without overwriting what it
  is checking.
- A repo-root `package.json` carrying `freshness`, `release` and `test`.
- In `knowledge/`: an advisory `post-commit` hook that says when the plugin's corpus-derived
  copies have fallen behind. It never writes into the plugin; being behind mid-harvest is normal.

### Fixed

- The endpoint-catalogue test asserts a **count**; same-count drift (a `kind` flipping, a
  `coveredBy` tool vanishing) passed it. The freshness gate diffs by row and field.

## [0.51.0] — 2026-09-03

One browser profile per token file. The per-folder credential binding was never the thing that
could put you in another client's account — the browser was.

### Fixed

- **The token capture no longer shares one Chrome profile across every folder.**
  `capture-token.mjs` hardcoded `~/.uxie-ghl-internal-mcp/pw-profile`, so every capture on the
  machine opened the same profile. A Chrome profile holds a GHL session, which made the agency
  logged in last the agency the next capture ran in — and a capture writes whatever account the
  browser is signed into straight into the *calling* folder's token file, where nothing downstream
  can tell it is the wrong one. The guard was per folder; the login it was handed was machine-wide.
  Measured 2026-09-03: a session working in one client's folder drove a browser to that client's
  sub-account and was redirected to a **different** client's agency launchpad, because the shared
  profile still held that other agency's session.

  The profile is now derived from the token file the capture is about to write
  (`~/.uxie-ghl-internal-mcp/profiles/<project>-<hash>`): same token file, same profile, so a login
  persists per client; different token file, different profile, so one client's session can never
  answer for another. Symlinked token files resolve to one profile because they are one login.
  `GHL_INTERNAL_PW_PROFILE` overrides it and `--print-profile-dir` prints it without launching
  Chrome. Pinned by `test/capture-profile.test.mjs`.

  **There is deliberately no fallback to the old shared profile.** Seeding each client's slot with
  it would carry over exactly the session that caused the bug. The cost is one login per client,
  once; the old profile is left on disk, untouched and unused. A fresh profile shows the login
  page — that is correct, not a failure, and the capture now says which profile it opened.

### Documentation

- **`/uxie-ghl-factory:internal-connect` now states that browsers are not governed by a binding.**
  Per-project layout documents the derived profile; the capture step says to use a profile
  belonging to the folder; re-authorize gained a verify-the-login-you-captured rule (decode
  `authClassId`, restore the previous file on a mismatch rather than leaving a folder
  authenticated as another client).
- **`audit` gained a tier 3: the surfaces it does not cover.** Three of them, all measured on
  2026-09-03. The public `@uxieee/ghl-mcp` server treats an **empty or absent
  `GHL_ALLOWED_LOCATIONS` as every account in the accounts file** — one folder was offering all 18
  accounts across six agencies. Plugin-level browser servers share one Chrome profile machine-wide.
  Sub-folders carry their own registrations. Tier 1 also enumerates by name prefix, so a
  registration of this server under any other name is invisible to it; six such servers were found
  by hand, each refusing every call with `LEGACY_TOKEN_FILE_ENV` while still presenting a full tool
  set.
- `docs/auth-jwt-capture.md` and `mcp-internal/README.md` carry the same profile rule, including
  the `--user-data-dir` / `--userDataDir` flags for the Playwright and Chrome-DevTools MCP servers.

## [0.50.0] — 2026-09-03

The Agent Logs surface — `services.leadconnectorhq.com/agent-logs/*`, the only place GHL shows *why* a
flow bot said what it said — mapped to the reverse-engineering skill's stop condition and shipped as
six read tools. The whole API client was recovered from the screen's federated bundle before a single
capture: 15 endpoints, every enum, the exact request-body builder.

### Added

- **`list_agent_sessions`** — the Sessions table with every filter the bundle builds, including two
  the Add Filter menu never shows (`contactId`, `voiceName`), `metadataFilters`, and `all:true` to walk
  the cursor. A POST that reads, so it takes no write confirmation.
- **`get_agent_session`** — summary, per-product `customConfigs`, every interaction (paged internally)
  and the per-session metrics.
- **`get_agent_message_trace`** — the span trace for one message, digested: ordered steps with node
  type, splitter branch id (named when `workflowId` is given) and its reasoning, knowledge sources by
  title, tool calls, which node's text actually reached the contact, tokens. `metadata.prompt` is
  stripped unless `includePrompt:true`. The digest flags the two failure modes the trace exposes —
  replies generated and discarded, and a model-side `conversation_ended` on a message that deserved an
  answer.
- **`get_ai_response_details`** — the older per-message rail (`source=conversation` fixed), prompt
  stripped unless asked.
- **`list_agent_contacts`** and **`get_agent_metrics`** — the Contacts and Metrics tabs, which return
  per-contact aggregates and 35 dashboard datasets none of the four above do.
- **15 catalogue rows** for `/agent-logs/*` with proven reach; `search_endpoints` names the covering
  tool. The four writes (`DELETE /agent-logs/logs/{id}` is wired but UI-unreachable; the three
  `metrics-layouts` writes) are catalogued `source-only` and were never called.

### Encoded rules (`core/agent-logs.mjs`), each live-proven on the sandbox

- Paging offset `(page-1)×limit` is capped at **500**. `limit` is uncapped; `pageToken` walks past the
  cap **only when `page` is omitted** (`page` silently wins). The cursor is timestamp-keyed — under any
  other `sortBy` it never advances, so the tool refuses that pair. `asc` is inclusive (de-duplicated),
  `desc` exclusive. The cursor carries no filters; every hop re-sends them.
- On `/spans`, **`conversationId` is not sent**. The UI sends it and it drops the `ai_splitter` span —
  the branch decision — from the trace (6 of 24 traces; the splitter every time).
- The service validates **types** (422) but never **values**: a bogus `timeRange`/`sortBy` is silently
  ignored, a bogus product or channel filters to zero rows. Epoch-millisecond dates match nothing, so
  the tool rejects them.
- Either credential alone reaches this surface (Bearer or `token-id`, R18-proven); the page itself
  sends only `token-id`.

### Notes for tool authors

- The agent-log session id is exposed as **`agentSessionId`**, not `sessionId`: that key is in the
  credential scrubber's `SECRET_KEYS`, so an argument by that name is refused before the handler runs
  and the value would be redacted on the way out.
- A capability on a different host from the tool's rail declares `origin:` per capability
  (`get_agent_message_trace`'s workflow read, for branch names).

## [0.49.0] — 2026-09-02

The rollout-findings review (R-01…R-65). Two engine guards, two conversation-AI tool defects, a
documentation-pipeline bug that had kept a whole surface out of the catalogue, and nine skill
references corrected so agents act on what the review proved live.

### Fixed

- **`edit_workflow` no longer aborts on a builder-saved opportunity step.** The commit guard tested
  name-key PRESENCE (`pipeline !== undefined`) while its own lint had been taught on 31 Aug that a
  builder-written `pipeline: null` is not a leaked name, so any edit whose scope walked past a
  UI-stored step failed with "carries name key(s) [pipeline, stage]" — naming the step by display
  name, which two steps shared. One predicate now lives in `opp-shapes.mjs` (`leakedOppNames`) and
  both the guard and the lint import it; the error names the step **id** and the retype remedy.
- **`update_convai_agent` can update a flow-bot agent again.** The read-merge-write replayed
  `employeeType`, `errors`, `isDeleted` and `rootParentAgentId` — keys every GET returns and the PUT
  refuses — so the call 422'd having written nothing. All four are stripped.
- **`create_convai_agent` accepts `mode: "auto-pilot"`.** GHL stores the hyphenated spelling and
  returns it on every read, so a live record could not be copied into a spec. The IR normalises it
  to the wire spelling `autoPilot`; a genuinely wrong value still fails `BAD_MODE`.
- **The corpus harvester dropped every root-collection call.** A single-segment path such as
  `/payment-links/` was skipped as "relative to an unstated base" even when the page stated a
  host-only base — so the payment-links family reached the catalogue with its `{id}` routes and
  without its LIST or CREATE, and `search_endpoints` answered "payment links" with `/links/search`.
  Fixed at the harvester; three prose-mined rows that would have 404'd (`/rename-workflow/{id}`,
  `/status/enroll-stats`, `/status/search/enroll-stats`) corrected at source.

### Added

- **`NAME_LENGTH` lint** (platform pack, warning) for steps and triggers. The builder's drawer
  refuses a name outside 1..100 characters; the API stores anything, so a workflow could read clean
  by API and be unsaveable by hand.
- **21 catalogue rows and 21 overlay notes**, every note from a live call: calendar events (epoch-ms
  only; the misspelled `appoinmentStatus` key), `?version=N` silently ignored, the pipeline PUT's
  trimmed body and full-replace stages, call-disposition `includeDeleted` returning ONLY deleted
  rows, `/ai-employees/actions/search` refusing `locationId`, the smart-list detail read, the
  contact filter DSL, the full payment-links family, `gen-url` minting a stable short link. Rename
  and the pipeline write now rank #1 for their intents (were #9 and absent).
- Skills: `ghl-conversation-ai` (actions are add-only pointers; flow-bot flags on the record; merge
  tags in `promptInstructions`; delete the agent never the flow; what the UI duplicate drops),
  `ghl-workflow-specialist` anti-pattern §12 (the four appointment-rail rules), `ghl-orientation`
  (calendar-delete cascade; what a snapshot load actually does), `ghl-pipeline-specialist` (the
  write contract), `get-ghl-workflow-logs` (`sourceId` as the bound-appointment tell),
  `ghl-reverse-engineering` (four harvester rules), `ghl-public-mcp-setup` (PIT by API),
  `create-ghl-workflow/editing.md` and `flow-bots.md`.

### Changed

- Three skill claims that were wrong: `responseLength` does NOT pass through on create (it is
  hardcoded `balanced` — unfixed, filed as R-64); the agent PUT is replace-what-you-omit, not
  "merge UNPROVEN"; `botType` has three values. `flow-bots.md` no longer says the drawer requires
  all four autonomous-trigger filters — the engine validates them only when supplied.

## [0.48.0] — 2026-09-02

The build path's validation ladder, completed on the edit path. `edit_workflow` had grown most of
`build_workflow`'s six-phase ladder piecemeal (name resolution, the compiler, workflow rules, the
action-schema check, tag pre-creation, round-trip verify with intent lints) — but four layers had
never made it over, so an edit could point a step at a deleted user, write custom code that throws
on its first run, or leave a builder-required field missing, and the tool reported ok.

### Added

- **Asset pre-flight on edit** (`validate_assets`, the build path's phase). GHL's own reference
  validator judges the post-edit document BEFORE anything is written. Errors on steps this edit
  touched refuse the call (hatch: `ignoreAssetErrors`, same name as the build's); errors on
  untouched steps are legacy debt and demote to warnings. Fail-open, stateless, and gated on the
  same op class as the schema check — a rename or a move still sends nothing new.
- **Custom-code sandbox pre-flight on edit.** Every `custom_code` step this edit creates or
  modifies runs in GHL's sandbox (`/workflow/custom-code/run-test`); a passing run replaces the
  authored `output` sample with the real return object before the PUT, so
  `{{custom_code.N.<key>}}` refs are pickable. Same switches as build: `skipCustomCodeTest`,
  `strictCustomCode` (refuse instead of warn). Untouched legacy code is never re-run — a pass
  would silently rewrite outputs the caller did not ask to change.
- **Graph-context rules on edit** (`goto` placement, `math_operation`'s upstream reference) —
  whole-document on purpose, because a deleted upstream math step is exactly the class of break
  an edit introduces on a step it never touched. Warning-severity in GHL, so advisory here too.
- **Account-readiness signals on edit** (the build's G15 advisory), scoped to the steps and
  triggers this edit wrote — an SMS step edited on a location with no number now says so.
- **Persisted required-field check in the edit round-trip** (`verify.missingRequired`): the
  build path's assertion that a step whose attributes round-tripped perfectly can still be
  missing a field the BUILDER requires, read off the re-GET, scoped to touched steps.

All five surface in the confirm PREVIEW as well as the committed result, so the verdicts are
visible while the edit can still be changed.

- **The same ladder on `repair_workflow`.** The whole-document write now runs the five layers
  above through the same shared helpers, plus the action-schema check and the opportunity-intent
  lint on the persisted document. With no op list to gate on, the diff against the stored document
  is the gate and the touched set: an unchanged document sends nothing new. This also makes the
  tool's description true — it had promised "workflow rules" since it shipped, but only the commit
  guards actually ran; `checkWorkflowRules` now runs, trigger-aware, with the `skipWorkflowRules`
  hatch. Same hatches as build/edit: `ignoreAssetErrors`, `strictCustomCode`, `skipCustomCodeTest`.

## [0.47.0] — 2026-08-31

The certification-run findings, re-verified and closed. Of the twenty-three live findings in the
Standard's certification file, thirteen were real at HEAD; this release fixes every one that is
engine work. Three were disproved along the way — including the headline claim that the log
reader drops `skipped` rows, which a live differential refuted before anything was built.

### Fixed

- **An opportunity CUSTOM field is now addressed as `custom_fields.<id>`.** The action turns
  `filterField` into a top-level body property and the opportunities DTO whitelists those, so the
  bare id the compiler used to emit came back `property <id> should not exist` — a 400 buried in a
  `skipped` row — on every booking since the build. Worse, the compiler *refused* the working
  spelling with `OPP_FIELD_UNKNOWN`; the knowledge had sat in the harvest corpus all along, skipped
  by one line in `gen-opp-shapes.mjs`. The compiler now accepts the bare id, the prefixed id and
  the `opportunity.*` fieldKey, emits the single wire spelling, and joins in the account's own
  `dataType` — closing the "contact→opp dataType join pending" warning deferred since F5-15.
  Standard properties keep their bare name; one shared `OPP_CUSTOM_FIELD_PREFIX` in
  `opp-shapes.mjs` keeps the emit and the guard from drifting.
- **Two opportunity lints that over-fired on correct steps — and aborted the edit path.**
  `OPP_NAME_KEY` tested key *presence*, so the builder's own `pipeline: null` / `stage: null`
  tripped it; it now fires only on a non-empty string. `OPP_STAGE_NO_PIPELINE_ROW` read only the
  rows, so every correctly-built `create_opportunity` (top-level `pipelineId` by design, stage as
  a row) tripped it; a top-level id now satisfies it **on create only** — on update the pipeline
  belongs in a row and the rule keeps its teeth. Both proven live on a builder-authored workflow.
- **The edit path now runs GHL's own action schema before the write.** A 614-character
  `conversationai_ai_message` prompt had returned 200, round-tripped clean and published — and the
  builder then showed "Resolve 1 Errors — Maximum 600 characters are allowed". Round-trip cannot
  see this by construction (sent equals stored). `edit_workflow` now checks the mutated templates
  against the marketplace assets catalog pre-write and names violations in the confirm preview
  (`preview.schemaViolations`) and the committed result (`schemaViolations`, `schemaHeadline`).
  Advisory and fail-open like the build path; gated to the eleven ops that write attributes so
  the pinned network contract does not grow for a rename; reuses the payload a marketplace op
  already fetched. Note the caps are per node type — `continue` is 1000, not uncapped.
- **`build_workflow` no longer swallows an unknown top-level key.** `parentId` was accepted,
  ignored, and never mentioned — the build reported success and left the workflow at the account
  root. The node level has had a key registry since v0.3.0; the top level had none. `parseIR` now
  raises `TOP_KEY`, and `parentId` specifically gets the recipe: build, then
  `move_workflows({locationId, workflowIds:[wid], parentId})` — the create POST cannot file a
  workflow. A typo'd `setings:` dies the same loud death instead of the old silent one.
- **The standalone scripts refuse a stale `GHL_TOK_FILE` loudly.** 0.43.0 renamed the env var and
  the MCP server has refused the old name ever since; `capture-token.mjs`, `build.mjs` and
  `edit.mjs` silently fell back — to *different* default paths, so a fresh capture wrote one file
  while edit read another ("fresh capture still 401s", `ABORTED (ENOENT)`). All three now abort
  in the server's own wording, share `~/.uxie-ghl-internal-mcp/tok.txt` as the default, and
  `rename-step-minimal.mjs` drops its one-off `GHL_TOKEN_FILE` — one env name plugin-wide. A
  `--print-token-file` seam lets the suite assert capture and edit resolve the same path.
- `check_workflow`'s description no longer pins a stale type count; the live number is in
  `coverage.schemaTypes`.

### Added

- **`OPP_CUSTOM_FIELD_BARE_ID`** (error) — a bare 20-character id in an opportunity `filterField`,
  with the exact DTO rejection and the correct spelling in the message.
- **`splitter-branch-leads-with-container`** (graph-context, warning) — a `conversationai_ai_splitter`
  branch whose first step is a multipath container is never offered to the model; measured across
  four live conversations whose wording matched the branch label almost verbatim, and fixed by one
  simple step at the branch head.
- **`manual-task-unassigned`** (hygiene, warning) — an unassigned `manual-call`/`manual-sms` is
  parked, not skipped: GHL queues it for nobody and the contact waits behind it indefinitely. GHL
  has no validator for this.
- **`book-appointment-unsteered`** (hygiene, warning) — stock `promptInstructions` on
  `conversationai_book_appointment` ships both measured defaults: it names an appointment already
  attended and offers past times, and with several bookings silently picks the soonest.
- **`get_workflow_logs` flags a no-op opportunity write.** A `success` row for
  `internal_create_opportunity`/`internal_update_opportunity` whose `meta.actionFrom` is empty
  never reached the premium-actions-worker — measured on a manual enrolment where "Mark the card
  LOST" logged success twice and the card never moved. Labelled `actionDispatched:false` with a
  note. Scoped to exactly those two types: `internal_notification` legitimately runs with an
  empty `actionFrom`, and even a `skipped` opportunity row carries a populated one.
- **`OPP_WRITE_UNBOUND_PATH`** (warning) — the operator's rule, mechanised: a card write must sit
  on a path that binds the card itself (`find_opportunity` → Not Found: create → Found: update),
  never rely on how the contact entered. Fires on any `internal_update_opportunity` whose
  `parentKey` walk meets no create and no Found transition — the shape that works through the
  opportunity trigger and silently no-ops on an `add_to_workflow` or manual/API enrolment.
  Live-proven from the working tree: both LOST writes in the Standard's stale-lead workflow fire
  it; the AI flow's writes (all under find→Found) stay silent.
- **`flow-bot-rules-drift`** (warning) — C-13's byte-identical rule, mechanised zero-config:
  sentences ≥ 40 chars shared verbatim by ≥ 2 speaking nodes are the rules block; a node carrying
  a near-variant (token Jaccard ≥ 0.6) of one is named with both spellings, and a node carrying
  none of the core block is told a global rule does not reach it. Speaking nodes are the five
  prompt-driven types; `conversationai_custom_message` is excluded by ruling — its `message` is
  sent to the lead verbatim, so a rules block there would be texted to the customer. Live-proven
  silent on the certified flow, whose block was already frozen byte-identically.
- `GOTO_TRIGGER_RACE` and the flow-bot references now carry the *resolved* cause of the
  mid-conversation kill — a trigger-**priority** collision, closed by giving the booking trigger
  top priority (0/11 → 5/5) — and distinguish it from a genuine second inbound message, which
  restarts the run benignly. `flow-bots.md` gains a "Runtime doctrine" section from a week of
  live conversations; `goghl-whatsapp.md` records that a vendor WhatsApp send reports `success`
  for a contact with no phone and leaves no trace.

### Skills — six skills now act on what the corpus learned

- **`ghl-conversation-ai`** — "my bot isn't replying" now starts at the Agent Deployment
  **routing table**, not the prompt: one row per channel, and a Live_Chat row pinned to a dead
  widget id mutes the agent with no error anywhere. The full-row PATCH that fixes it (captured
  from the product UI; a partial body is unproven), the widget picker's required `offset`/`limit`,
  the bot-type trade-off (flow-bot half measured, prompt-bot half inferred), the node-scope
  caveat, and the corrected `eq` → `==` operator. The custom-trigger runtime paragraph states
  only what was measured; the kill mechanism is marked as the inferred model it is.
- **`ghl-knowledge-base`** — gaps are a dated log of misses, not an inventory: the list endpoint,
  the never-self-closes differential, the four-step reading order, and that the DISMISS write was
  never captured.
- **`ghl-orientation`** — snapshots carry knowledge bases and **not** Conversation AI (agent, flow
  workflow, routing rows); the assets read to diff a snapshot before pushing; the wizard's
  per-asset conflict step replaces the old "overwrites by default" claim.
- **`ghl-workflow-specialist`** — a seven-rule flow-bot design block in `anti-patterns.md` §11,
  and the `conversationai_*` catalog row now names nine nodes, not five.
- **`get-ghl-workflow-logs`** — "Reading a run honestly": `skipped` rows are returned and a 4xx
  body inside one is a finding; `actionDispatched:false` is a no-op card write; a vendor WhatsApp
  `success` is queued, not delivered; restart vs kill in a flow-bot log; check the credential
  before believing an empty sweep.
- **`ghl-reverse-engineering`** — the harvester reads your page: every `METHOD /path` token
  mints a shipped catalog row on the page's single `Base:`, else the prefix map, else backend —
  with the discipline that keeps an inferred or 403ing path out of the catalog.
- Every edit was adversarially read against its corpus source before landing; the pass caught
  an over-claimed "live-proven" on the inferred kill mechanism in three places and corrected it
  at source (`flow-bots.md`, `step-shapes.md`, the `GOTO_TRIGGER_RACE` text).

### Audit — the bundle can finally see a muted agent

- **`get_ai_configuration_bundle` reads each Conversation AI agent's Agent-Deployment routing
  table** — the per-channel rows that decide which widgets/numbers actually reach the agent, and
  the surface on which a Live_Chat row pinned to a deleted widget id mutes a fully-configured
  agent with no error anywhere (C-21). Built with the framework's full ceremony: a new sealed
  capability (`conversation_ai_deployment_routing`, query-bound `agentId`, seal enforcement
  extended to query bindings at the gateway chokepoint), a third per-item phase on the
  `conversation_ai` component (rows verbatim on each item, `routingRead` against the detail
  denominator, `routingEnvelopeShape`, two new failure codes that gate `complete`), and a
  component-level `routingPinned` advisory summarising every row with `allIdentifiers: false` —
  pinned to specific identifiers, verify they still exist. The response envelope was pinned by a
  live capture before the reader was written: a bare array whose rows self-identify, with the tag
  keys absent on some rows (hence strict boolean reads). Live-proven read-only from the working
  tree: the sandbox agent's four rows flow through, `routingPinned` empty because every channel
  is on All widgets, `complete: true`. Both manifests and both dists regenerated; the
  `AI_BUNDLE_CAPABILITY_VERSION` moved (as designed, invalidating old receipts) while
  `ROSTER_CAPABILITY_VERSION` did not; a fresh human-approved canary is required before Full-audit
  claims. 14 new tests (992 total).

### Catalog

- **16 new endpoint rows harvested from the corpus** into the internal catalog (876 → 892) — the snapshot surface
  (`/snapshots/…`, nine reads, `assets` proven and carrying the fact that a snapshot has NO
  Conversation AI category), knowledge-base gaps (`/knowledge-base/gaps`, proven: a gap row is a
  dated log that never closes itself), Agent Deployment routing (`/agent-deployment/routing-config/configs`
  GET + PATCH, proven: a Live_Chat row pinned to a dead widget id mutes the agent silently), and
  custom-field/value folders (`customFields/{id}` read proven; `customValues` folder POST proven;
  `customFields/search` needs `includeStandards=true` to list folders at all). 20 overlay rows
  carry the live reach results and the trap notes. The harvester's prefix→origin map learned
  `/agent-deployment` and `/snapshots`, after a research page without a `Base:` filed them on the
  wrong host once.

### Disproved — do not build

- `get_workflow_logs` does **not** drop `skipped` rows (no filter exists; live: two returned, with
  their 400 bodies). The trigger verifier's casing bug and the edit engine's "cannot see
  find_opportunity children" were both fixed on 29 August by other mechanisms. Step ops commit
  *before* trigger writes, so a trigger abort never swallows batched step edits.

## [0.46.0] — 2026-08-31

The browser login becomes a monthly event at most. 0.45.0 kept a live session's credentials fresh;
this restarts them after an idle of any length up to 30 days, from a token the plugin already
receives on every renewal. Measured live before it was written (probes 19-21): the app's own
cold-start exchange, caught on the wire, then replayed from plain node with no browser and proven
by an authenticated read.

### Added

- **Cold start from the 30-day refresh token.** `GET /oauth/2/login/current` has always handed back
  a `refreshToken` with a 30-day lifetime beside the hourly one. The plugin now stores it as a
  fourth `refresh-token:` line in the 0600 token file, replacing it with the fresh one every
  renewal returns. When a call finds the hourly token already dead, the gateway exchanges the
  30-day token at `POST /oauth/2/login/token` (the token rides both as a `refresh-token` header
  and as body `{refreshTokenV2}`, exactly as the app sends it), writes the bearer it buys at once,
  then runs the existing hourly path on that fresh bearer so the AI-rail `token-id`, the Firebase
  key exchange, `companyId` and the newest refresh token all come along. Same discipline as the
  hourly path: one shared in-flight attempt, 60-second back-off, failures to stderr only, and any
  failure falls through to today's `TOKEN_EXPIRED` and the browser capture.
- **The capture records the refresh token too.** One session call on the captured bearer writes
  the 30-day token and, where none exists, `agency.json` with the agency's `companyId` — so a
  folder is cold-start-ready from its first capture, not its first hourly renewal.
- 14 offline tests: the exchange's exact request shape, that no bearer is sent with it, that the
  hourly step runs on the EXCHANGED bearer, that a hourly-step failure still leaves a working file
  with the still-valid `token-id` kept, that a pre-0.46.0 file makes no network call and still
  gets `TOKEN_EXPIRED`, one shared exchange for concurrent callers, back-off after failure, and
  the gateway sending a fresh bearer where it used to throw.

### Known limits

- **Removing the access token is not the same as it expiring.** Measured: the app treats a missing
  access cookie as logged-out and wipes its session; only an expired one is refreshed. The plugin
  never deletes a token line, so this is a note for anyone hand-editing the file.
- An expired **30-day** token was not measured (that takes 30 days). The exchange is assumed to
  fail like the hourly one does, and the design falls through to the browser either way.
- Token files written before 0.46.0 gain the `refresh-token:` line at their first hourly renewal
  or next capture; until then an idle past the hour still needs the browser once.

## [0.45.1] — 2026-08-31

### Fixed

- **The Firebase web key is captured, not shipped.** 0.45.0 hardcoded GHL's public Firebase web
  key in `core/token-renewal.mjs` (and so in both bundles) for the `token-id` exchange; GitHub's
  secret scanner flagged `dist/server.mjs` within minutes of the push. The key is a public
  client-side value every browser loading the app receives — nothing of ours was exposed and
  nothing needed rotating — but it is GHL's, not ours to commit, and a constant breaks the day
  they rotate it. It now travels like the other two credentials: `capture-token.mjs` reads it off
  the app's own identitytoolkit call and writes it as a third `firebase-key:` line in the 0600
  token file; `GHL_INTERNAL_FIREBASE_KEY` overrides. A file without one still renews the bearer
  and logs why the token-id did not. Existing folders pick the line up at their next capture.
- **`check-privacy.mjs` now fails on any Google API key** (`AIza` + 35 characters), so this class
  cannot recur. The key is gone from the tip; it remains in commit `43f75a9`'s history.

## [0.45.0] — 2026-08-31

The hourly credential wall is gone for any session that is actually in use. The server renews
BOTH credentials in the token file itself — no browser, no restart, no user action — and the
browser capture becomes the cold-start path for a server that sat idle past the hour. Every
mechanism here was measured live on 2026-08-31 before it was written down — 18 probes, each rule
below attributed to the one that established it.

### Added

- **Auto-renewal in the gateway** (`core/token-renewal.mjs`, wired into both entry points). When a
  call finds the bearer alive but within 5 minutes of expiry, the gateway first calls GHL's own
  `GET /oauth/2/login/current` with the current bearer and takes the fresh 60-minute `authToken`,
  exchanges the Firebase custom token in that same response for a fresh `token-id` at Google's
  identitytoolkit (the app's public web key, read off the wire), rewrites the token file
  atomically at 0600, re-reads it, and then sends the call it was asked for. One in-flight renewal
  is shared by every concurrent caller and attempts are at least 60 seconds apart. A renewal
  failure is logged to stderr — never stdout, the MCP transport — and the call proceeds on the
  credentials it has. `GHL_INTERNAL_AUTO_RENEW=0` disables it.
- **`agency.json` beside the token file**, written on a successful renewal when none exists: the
  refresh response carries `companyId`, which is not a JWT claim and which `internal-connect`'s
  `bind`/`audit` modes need for their online tier. Never overwrites a file `connect` captured.
- 22 offline tests pin the rules that cost a probe each: `authToken` not `token` (the first JWT in
  the body is a Firebase custom token and 401s as a bearer), the real Firebase key not
  `body.apiKey` (GHL's own key, rejected by Google), renew only while the bearer is ALIVE (an
  expired one 401s `Invalid JWT`), one shared in-flight refresh, back-off after failure, atomic
  0600 writes that round-trip through `readCredentials`, and a partial renewal keeping the
  existing `token-id`.

### Changed

- `formatTokenFile` moved to `core/token-renewal.mjs`; `scripts/capture-token.mjs` re-exports it,
  so the two writers of the token file share one definition.
- The shipped agent instructions and `internal-connect`'s re-authorize section now say what
  `TOKEN_EXPIRED` means post-renewal: the server idled past the hour, and the browser is required.

### Known limits

- **The chain does not survive a >60-minute idle.** An expired bearer cannot refresh, so a server
  that sat unused past expiry still needs the browser capture once. The refresh response also
  carries a 30-day `refreshToken`; `POST /oauth/refresh` exists (401, not 404) but its contract is
  not yet known — exchanging that token would make cold starts monthly. Not in this release.
- Renewal keys off the bearer's own `exp`. A token-id that dies while the bearer is healthy also
  triggers a renewal, but a file with no token-id at all does not gain one automatically.

## [0.44.2] — 2026-08-31

### Fixed

- **Privacy: two client names scrubbed from engine comments (leak #5).** A roster sweep against
  `check-privacy.mjs`'s name denylist found TEN active client names the gate did not know — its 18
  hashes dated from the earlier scrubs and never tracked the roster as it grew. Adding them
  immediately caught two names live in seven provenance comments under
  `skills/create-ghl-workflow/engine/`, carried into both committed bundles. Names replaced with
  anonymous descriptors (the provenance facts — dates, what was proven — stay), bundles rebuilt.
  The gate now fails on reintroduction of any of the ten. Git history and pre-0.44.2 release
  bundles still carry the two names; scrubbing history remains a separate, pending decision.

## [0.44.1] — 2026-08-31

Pays the follow-up 0.44.0's Known limits promised: the refusal guidance now routes to `bind`
mode, and the two contracts the command file restates are pinned by tests. This one DOES touch
`core/` and rebuilds `dist/` — that is the point.

### Fixed

- **`LOCATION_UNBOUND`/`LOCATION_FORBIDDEN` no longer route agents to the entry-clobbering
  command.** `core/instructions.mjs` and both remediations in `core/location-binding.mjs` now
  point at `/uxie-ghl-factory:internal-connect`'s `bind` mode — discover, propose, write
  additively — and say outright never to rebind with a bare `claude mcp add`, which rewrites the
  whole server entry and drops every env var not on that command line. The location-binding tests
  pin the new routing (`remediation` must name `internal-connect`).
- **`parseLocations` counts the rows it drops** (`skipped` on its return) instead of hiding them,
  and the discovery snippet's roster gate now separates the two causes a short list can have:
  malformed rows the parser dropped versus rows the fixed `limit=200` request never received.
  Previously either cause reported as pagination truncation.

### Added

- **`test/internal-connect-doc-contract.test.mjs`** — pins `commands/internal-connect.md` to the
  code it restates: every `scripts/*.mjs` module the command imports must exist on disk, and the
  hand-copied discovery headers must match `core/gateway.mjs`'s literal character-for-character
  (read from the source at test time, so the two cannot drift apart silently). Proven
  fails-on-reintroduction: corrupting the header in the command makes it fail. This is the same
  failure this file has already had once — it and `capture-token.mjs` asserted opposite referer
  rules for months until `capture-referer.test.mjs` pinned them together.

## [0.44.0] — 2026-08-31

`internal-connect` gains two modes — `bind` and `audit` — beside the existing `connect`, so a
folder's `GHL_INTERNAL_LOCATIONS` binding can be discovered from its own agency and proposed,
instead of being typed by hand. Nothing set that binding before this: it was populated by hand
across 8 registrations, and that hand pass immediately found two that had been silently wrong.
The three modules behind it stay pure and unbundled (`mcp-internal/scripts/`, never imported by
`core/` or either entry point) — `dist/` does not change in this release. The three modes live
inside this command rather than a new skill because the credential and the binding are the SAME
object in `~/.claude.json` — `claude mcp add` rewrites it wholesale, so a second owner writing to
it independently would silently clobber the first's write.

### Added

- **Mode selection on `internal-connect`.** `connect` (a folder with no registration): capture →
  register → discover → propose → verify. `bind` (a folder already registered): discover → diff
  bound vs. available → propose → write. `audit` (only when explicitly asked): a read-only sweep
  of every registration that changes nothing. Mode is decided by reading the registration, not by
  guessing, and the command says so and stops on anything ambiguous (a stale-path shadow, an
  audit-only folder that looks unregistered).
- **`registrations.mjs`** — the one owner of `~/.claude.json` for this rail: `listRegistrations`,
  an EXACT-path `findRegistration`, and an additive `setEnv` with a backup. Exact-path because
  stale `/Users/<user>/Documents/…` project entries shadow the real ones, carry no `mcpServers`,
  and sort first — a suffix match on them hid 5 of 11 registrations on the manual pass. Additive
  because `claude mcp add` rewrites a whole server entry, which is how a credential refresh
  silently erases a location binding.
- **`agency-binding.mjs`** — builds the `/locations/search` discovery request and parses its
  response (rows nested at `data.json.locations`, the agency total at `data.json.hit[0].count`),
  then reconciles bound-vs-available into `matched` / `missing` / `unknown`. An empty available
  list yields no findings at all rather than marking every bound id `unknown`, so a failed read
  can never masquerade as a wrong binding.
- **`audit-report.mjs`** — the offline health tier over registrations and token claims: unbound
  registrations, expired or unreadable credentials, legacy env names, and accounts reachable from
  more than one folder. Every folder is marked `onlineChecked: false`, and the report names what
  it did NOT check — a health check that implies a folder is clean when its credential was too
  dead to verify is worse than none.

### Known limits

- **The online tier (does this folder's binding match its agency's real roster?) is manual and
  per-folder**, run one credential at a time under `bind` or `audit`'s tier 2 — there is no
  scheduled or batch sweep across registrations.
- Sub-account creation and credential renewal remain untouched; this release only reconciles a
  binding against accounts and credentials that already exist.
- **The shipped agent instructions still point `LOCATION_UNBOUND`/`LOCATION_FORBIDDEN` at
  `claude mcp add`.** `core/instructions.mjs` tells an agent to surface the error's own
  remediation rather than retrying or re-running internal-connect, and that remediation
  (`core/location-binding.mjs`) is a `claude mcp add` that rewrites the whole server entry and
  binds only the single refused id — exactly what rule 1 exists to prevent, and what this
  command's prose now tells agents to run `bind` for instead. Not fixed in 0.44.0:
  `core/instructions.mjs` is a bundled file, and this release deliberately changes nothing under
  `core/` or `dist/`. Owed as a follow-up.

## [0.43.0] — 2026-08-31

**BREAKING.** The internal server has a second, unrelated public rail now
(`@uxieee/ghl-mcp`, Private Integration Tokens), and `GHL_TOK_FILE`/`GHL_LOCATIONS` said
nothing about which one they belonged to. Both are hard-renamed with the `INTERNAL` prefix
that names the rail on sight, and there is no fallback that reads the old names' values.

**Migration:** every existing internal-server registration must swap the flag names (same
values):

```
-e GHL_TOK_FILE=...    -> -e GHL_INTERNAL_TOK_FILE=...
-e GHL_LOCATIONS=...   -> -e GHL_INTERNAL_LOCATIONS=...
```

### Added

- **`LEGACY_TOKEN_FILE_ENV`** — the migration guard. A hard rename has one specific hazard: the
  entry points build `state.tokenFile` as `process.env.GHL_INTERNAL_TOK_FILE ?? DEFAULT_TOKEN_FILE`
  (`core/auth.mjs:12`), so a registration that missed the migration and still sets only the OLD
  `GHL_TOK_FILE` would see the new name as simply unset and silently fall back to the shared
  default token file (`~/.uxie-ghl-internal-mcp/tok.txt`) — quietly authenticating as whatever
  account owns that file. That is a silent wrong-account failure, the exact class of bug
  0.42.0's location binding exists to prevent, so it is closed here instead of shipped. Both
  `stdio.mjs` and `stdio-audit.mjs` compute `legacyTokenFileEnv` from the OLD variable's
  **presence only** (never its value) and hand it to `readCredentials()` (`core/auth.mjs`),
  which throws an `AuthError` naming both variables and the fix before any file is touched — the
  same `fail()`/`AuthError` contract every other credential failure uses, never a hand-built
  object. An explicit `set_token_file` call VALIDATES its path independently of the guard (it
  never carries the stale-env flag), and once that validation succeeds it also CLEARS
  `legacyTokenFileEnv` on state — the operator named a real file themselves, so there is nothing
  left for the guard to protect against, and every later call (this tool's own `authStatus`
  reply included) stops refusing without a server restart.
- **`LEGACY_LOCATIONS_ENV`** — the same guard shape, mirrored onto `GHL_LOCATIONS` ->
  `GHL_INTERNAL_LOCATIONS`, added after review caught that "unbound fails safe" is only true of
  *writes*. `checkLocationBinding` returns `null` (allowed) for an unbound registration's
  *reads* — 0.42.0 deliberately made a bound registration's `LOCATION_FORBIDDEN` apply to reads
  too (`mcp-internal/README.md`'s "does not keep reading everywhere else the credential happens
  to reach"), so a registration that migrates `GHL_INTERNAL_TOK_FILE` but leaves `GHL_LOCATIONS`
  stale would keep refusing writes (already fail-safe) while silently WIDENING reads from its
  bound set to every location the credential reaches — a security feature quietly getting
  weaker, with nothing said. `checkLocationBinding` now refuses every guarded call (read or
  write) with `LEGACY_LOCATIONS_ENV` when `state.legacyLocationsEnv` is set — computed the same
  presence-only way as the token guard, in `stdio.mjs` only (the audit profile has never read
  this variable at all, and still doesn't).

### Changed

- Every user-facing string that told an operator to set `GHL_TOK_FILE` or `GHL_LOCATIONS` — the
  `LOCATION_UNBOUND`/`LOCATION_FORBIDDEN` remediations in `core/location-binding.mjs`, both
  READMEs, `HANDOFF.md`, `commands/internal-connect.md`, and the `create-ghl-workflow` /
  `ghl-workflow-fast-forward` `SKILL.md` files — now names the new variable. A stale instruction
  here would produce exactly the misconfiguration the guard above refuses.
- The CLI-rail scripts (`skills/create-ghl-workflow/scripts/build.mjs`, `.../edit.mjs`,
  `skills/ghl-workflow-fast-forward/scripts/ff.mjs`, `mcp-internal/scripts/capture-token.mjs`)
  read `GHL_INTERNAL_TOK_FILE` now. They keep their own pre-existing fallbacks (a
  project-relative `.playwright-mcp/tok.txt`, or an explicit throw) unchanged — those are a
  different, lower-risk shape than `DEFAULT_TOKEN_FILE` and were not the hazard this release
  closes.

### Known limits

- The migration guard covers the two stdio entry points only, the same footprint as 0.42.0's
  location binding — it does not reach the standalone CLI scripts above, which have never read
  `GHL_LOCATIONS`/`GHL_INTERNAL_LOCATIONS` at all.

## [0.42.0] — 2026-08-30

Location binding. One GHL login serves many client sub-accounts and the JWT carries no location
claim, so the credential alone cannot tell them apart: 39 of the internal server's 45 tools take
`locationId` as a free string, and 17 mutate a live account. Nothing stood between one client's
account and another's beyond the caller not making a mistake.

### Added

- **`GHL_LOCATIONS`** — a per-registration env var declaring the comma-separated location ids a
  server instance may act on, enforced at the tool choke point (`core/location-binding.mjs`) so
  every one of the 39 location-bearing tools is covered from one place rather than 39 call sites.
  Unset registrations keep every read available and refuse every write with `LOCATION_UNBOUND`,
  whose remediation names the exact `claude mcp add` command to bind it — existing registrations
  upgrade without losing read access, and a write against an unbound registration fails loud
  rather than landing on whichever account the token happens to reach. A bound registration that
  targets an account outside its set is refused with `LOCATION_FORBIDDEN`.
- **`raw_request` gets its own path-level checks**, since it is the one tool whose target isn't a
  typed `locationId` argument: `LOCATION_PATH_REWRITE` refuses a path containing a relative (`.`
  or `..`) segment or one that resolves off the expected origin, rather than reasoning about where
  it would actually land; `LOCATION_DENYLISTED` refuses the one endpoint that writes settings
  across every location under the agency, because no per-location allowlist can sanction it. The
  request body is scanned for `locationId`/`location_id`/`locations`/`locationIds` keys (string or
  array-of-string values only; any other shape at that key is refused) up to a bounded depth/node
  budget, so a nested or array-shaped foreign location can't slip past a check that only looked at
  the top level — including the account list that `POST .../membership/locations/{locationId}/
  products/clone/{productId}` clones a course product **into**, which arrives under `locations`
  rather than `locationId`.
- **`core/instructions.mjs`** now tells the agent that `LOCATION_UNBOUND` and `LOCATION_FORBIDDEN`
  are not credential problems and that re-capturing a token will not help — without it, a refusal
  reads as an auth failure and burns a re-capture loop against a guard that is working correctly.
- `commands/internal-connect.md` and `mcp-internal/README.md` document `GHL_LOCATIONS` beside
  `GHL_TOK_FILE`. The audit registration is unaffected and unchanged — it is structurally
  read-only and its entry point reads no such variable.

### Known limits

- **The guard covers the MCP server only.** Three standalone CLI scripts reach the same accounts
  with a location id passed directly, entirely outside this server and its checks:
  `skills/create-ghl-workflow/scripts/build.mjs`, `skills/ghl-workflow-fast-forward/scripts/ff.mjs`,
  and `skills/ghl-memberships/scripts/cli-gateway.mjs`. A documented one-command path around the
  guard, available to the same agent. Closing it is separate, unstarted work.
- **A `%2f`-encoded path segment is not decoded by WHATWG URL parsing**, so a location hidden that
  way in a `raw_request` path is not seen by the path-rewrite check. It falls to the next limit
  below rather than being caught.
- **A path the catalogue does not recognise cannot have its location verified.** `raw_request`
  exists for endpoints outside the catalogue, so an unmatched path is not refused outright; when
  bound, such a call is **allowed** rather than refused. Both residuals are stated limits of the
  design (spec §5.3, §5.4), not vulnerabilities discovered after the fact. The `locationVerified:
  false` advisory flag designed for this case was deferred to a follow-up.

## [0.41.0] — 2026-08-29

Phase-5 plan 6 — **surfaces and lifecycle**. Endpoint and entity knowledge becomes DATA, and the
read-after-write lag gets one primitive instead of four hand-rolled loops.

### Added

- **An account-object REGISTRY** (`engine/entities.mjs`). The sweep was 21 hand-written GETs beside
  21 hand-written projections, so adding an object meant editing three files — and a tool
  description that had already drifted from both, advertising six kinds while returning twenty.
  Adding one is now a row. `agents` stays hand-written and says so: it is the one key that MERGES
  two endpoints.
- **Opportunity LOST REASONS and call DISPOSITIONS** are fetched, resolvable, and validated. A lost
  reason now authors by NAME through the same resolver every other nameable kind uses; an
  unresolved one is refused by the same door guard as pipeline and stage. `call_status` matches
  dispositions BY NAME, so a name absent from Settings can never match — the compiler now warns,
  naming what the account actually has.
- **`gw.readBackUntil`** — one polled read-back primitive. GHL's list indexes lag a write by a
  second or two, so a single immediate read reported `verified: false` on folders that HAD been
  created, and a flag that cries wolf is one callers learn to ignore.
- **A tool/catalogue host-parity test.** F5-01 shipped because a tool named a rail the catalogue
  disagreed with and nothing compared them. The test found 37 disagreements across 7 families on
  its first run; where the TOOL is live-proven on the host it uses, that is recorded as a reviewed
  ledger entry with its evidence, and anything outside the ledger fails.

### Fixed

- **The harvester could not see `{mp}`-prefixed endpoint lines**, so a corpus page could document a
  surface completely and harvest nothing from it: 93 endpoints appeared once the placeholder was
  allowed, with zero rows lost.
- **A path-prefix guess outranked a page's stated base.** That is backwards, and it is how every
  `/hooks/*` row was forced onto the services host while the inbound-webhook rail was live-proven
  on backend.
- **The memberships corpus page named the wrong production host** — the bundle's own constant, the
  recon page, and the live course lifecycle all say backend.

### Fixed — findings recorded after the review was written

- **The runtime enters at `templates[0]`, not at the parentKey-less step** (F5-34). A root wired
  correctly by parentKey/next but APPENDED to the end of the array **never executes**, and the
  builder draws it as the head the whole time — proven live by runtime logs, and two workflows
  shipped that way. `lintEntryStep` names it on a read; `editCommitBody` refuses to commit it.
- **`appointmentCondition: 'appointment'` saves and cannot be published** (F5-33). The enum is
  `skip | next | specific-step | exit`; the field is the PAST-TIME behaviour, not which
  appointment. Refused at compile. 55 legacy steps carry the bad value.
- **Publish is the only validator that matters** (F5-33): 21 workflows passed `check_workflow`
  with 0 errors and the publish PUT refused three. `lintPublishRules` adds the two structural
  rules the marketplace schema cannot see — next/parentKey disagreement, and
  `update_contact_field` rows missing `title`/`type`.
- **`custom_date_reminder` needs the config block AND a conditions row** (F5-08). A config with no
  matching row is DISCARDED on save, which is why it once looked server-derived. The engine had no
  handling for this trigger at all; it now emits both plus root `match_year` from one lean intent.
- **The opportunity search is an INDEX and lags a create by tens of seconds** (F5-36) — a
  `find_opportunity` soon after a `create_opportunity` now warns.
- **An externally-ended run is indistinguishable from a completed one** in the roster (F5-35).
  `get_workflow_logs` now labels every removal with `removalOrigin` and counts `externalRemovals`.
- **The two token-capture procedures contradicted each other** and neither had a test. Both
  referers work — settled by reading back the referer of the request that produced this
  programme's own live credential. The rule is one tested function, and writing that test caught
  two further bugs: importing the module launched a browser, and the referer check was a
  `startsWith` that accepted `app.gohighlevel.com.evil.test`.

### Added — knowledge

- **Five provisioning corpus pages**: lost reasons, call dispositions, snippets, manual actions
  and calendar availability schedules, with two new surfaces registered. 473 documented endpoints,
  zero lost.
- **`check-app-builds.mjs`** — one unauthenticated GET reports which of GHL's **122 federated
  front-end apps** has shipped a new build, exit 2 on drift. Verified both ways.

### Not done in this release

- Headless JWT auto-renewal (plan 6 task 8 steps 2–5). Its prerequisite — how long the persistent
  browser profile stays logged in — is unmeasured, and spawning a browser from inside the MCP
  server on every 401 is not something to ship on an assumption about the very case it handles.
- The AI apps ship **no sourcemaps** (`.map` is 404 on appcdn, verified), so there is no
  TypeScript to recover for them; `check-app-builds.mjs` answers the cheap question instead of
  pretending to answer the expensive one.

## [0.40.0] — 2026-08-29

Phase-5 plan 4 — **drawer parity**. Everything below is a place the engine INVENTED where the
builder offers a choice, or had no way to express a shape the drawer writes.

### Added

- **Operator MENUS are enforced, never invented** (F5-25). Where a row has a menu and no default,
  the drawer forces the author to pick; the engine used to invent one from the row's TYPE, so a
  `message.body` filter got an operator its menu never contained — saves clean, never matches.
  `FILTER_OPERATOR_REQUIRED` now names the menu, and `FILTER_OPERATOR` refuses an off-menu choice.
- **Custom-field row templates** (F5-26). A `contact_changed` row on a custom field exists only
  once the field does, so it could not be expressed at all. The catalog now carries the drawer's
  row template and the account's own field list instantiates it — the author may name the field by
  id, `contact.<id>`, display name, or fieldKey. `PHONE`/`FILE_UPLOAD`/`SIGNATURE` force
  `has-changed`, because there is no value to compare.
- **Marketplace operators per FILTER TYPE** (F5-19). "Exactly two operators, and no equals" was a
  string-filter fact applied to every type, so a multiselect customVar could not be filtered at
  all. Marketplace conditions also finally carry `type` and `title`.
- **A real `specific_date` wait branch** plus GHL's own `checkForSpecificDateError` and
  `checkForDateOffsetError`, ported. A date-field wait previously had to be written as raw
  attributes, and one real build authored `timePeriodInputMode` — a TIME-delay key — producing a
  wait that stored clean and did nothing.
- **The notification "Assigned owners" block.** `assignedOwners`, `alsoNotifyContactFollowers` and
  `alsoNotifyOpportunityFollowers` were absent from the emitted-key allowlist, so the drawer's own
  fields were reported dropped and could not be authored.
- **Drawer-parity fixtures** — five UI shapes diffed against `buildTrigger` on every run, so a
  generator change that breaks a drawer shape fails a named fixture instead of shipping.
- **A manual-step warning**: a `manual-call` / `manual-sms` is a TASK, and the run WAITS there for
  a human, so an outbound send below it does not go out on a schedule.
- **The note colour palette** as an advisory — an off-palette hex renders, but the drawer shows no
  swatch selected, so a one-digit typo is invisible until someone opens the step.

### Added (plan 5 — the read side)

- **A whole-document lint runner** with three packs. `check_workflow` ran exactly ONE layer (the
  marketplace action schema) while the build path ran about ten, so recon on a live account found
  nothing the build path alone checks — a client shipped a literal `{{appointment.date}}` for three
  weeks under a clean `check_workflow` (RC-F). `platform` mirrors GHL and the engine's own guards,
  `hygiene` names shapes that are legal and almost always a mistake, and `doctrine` evaluates CLIENT
  policy the engine never defines, supplied as declarative JSON from
  `.ghl/<locationId>/lint-pack.json` or inline.
- **`check_workflow` survives an assets outage.** When the schema fetch fails it now returns
  `errorCount: null` — unknown, not zero — with `schemaChecked: false`, and every other layer still
  reports. It used to return `VALIDATION_FAILED` and discard all of it.
- **`search_merge_tags`** — the picker's 442 static tags ranked by intent, plus this account's own
  custom fields and values when a `locationId` is given. The vocabulary was previously findable only
  by already knowing the name, which is how `{{appointment.date}}` came to be invented.
- **`get_workflow_digest`** — a compact read of one workflow (identity, version, a structural
  fingerprint, the trigger set, one line per step, the linear chains), roughly a tenth of
  `export_workflow`. The read half of every edit.
- **`expectedVersion` and `acknowledgeDrift` on `edit_workflow`**, backed by a per-project read
  cache. A workflow PUT carries the whole templates array, so an edit authored against a graph
  someone else has since changed erases the other edit silently; that window was unguarded.

### Fixed

- **`is-not-empty` was a label transcribed as a wire value.** The marketplace "Is not empty"
  operator is `has_value` (`MarketplaceFilter.ts:1397-1400`); the engine shipped the i18n key
  fragment instead, so it accepted a value GHL never writes and would have refused the real one.
  Both are accepted now, with `is-not-empty` marked legacy.
- **A duplicate `wait` key in `COUPLED_FIELDS`** silently discarded a whole rule set — a duplicate
  key in a large object literal is invisible. Found while adding the specific-date rules.
- **`BOT_TYPES` listed two of three** — `FORM_BASED_BOT` ships in the builder's own enum.

### Changed

- A marketplace filter with no operator now takes the drawer's own per-type default instead of
  being fatal. The old refusal existed because the engine had no idea what the default should be;
  it now knows, and the drawer shows that operator pre-selected the moment you pick the field.

## [0.39.0] — 2026-08-29

**Live-proven on GROM Digital AUS, 2026-08-29, against the working tree:**

| Finding | Receipt |
|---|---|
| F5-17 | A build authored `{ conditionType: 'trigger', trigger: 'booked' }` and the STORED condition reads `YtUYRKq8va8quhnUJnbb` — exactly the live "Booked" trigger id (workflow `84cf461e`). The branch can match. |
| F5-12 | An `appendToBranch` anchored by `containerId` + the branch NAME "Booked path" added a `goto` whose `target` was the step NAME "Tag other"; the stored `targetNodeId` resolves to that step. Both were impossible before this release. |

The first attempt at the F5-17 repair FAILED live, and the guard said so rather than reporting
clean: `TRIGGER REFS UNREPAIRED`. The diagnosis is now in the code — replaying the original
auto-save body is refused `422 "Looks like your previous changes were not committed"` because the
trigger POSTs advance the document version, so the repair re-reads the current document and
commits with the plain workflow PUT. Probe artifacts left in place for a human to remove:
workflows `6c3140b3`, `92e3802f` (the failed first attempt, kept as evidence) and `84cf461e`.

`update_convai_agent`'s live gate has NOT been run — it needs a disposable agent on the test
sub-account, and the credential expired before it could be created.


Phase-5 plan 2 — **one compile pipeline behind every door** (RC-A). The engine had one guarded
path (`build_workflow`) and four unguarded ones. Every change below moves a door onto the guarded
path, or removes the reason someone reached for the hand-rolled PUT instead.

### Added

- **References resolve against the LIVE document.** An edit op compiles ONE node, so every
  reference check inside it was a false positive by construction — a `goto` pointing at a step
  sitting on the canvas threw `GOTO_UNRESOLVED`. The compiler now takes `ctx.externalRefs`, seeded
  from the live templates plus the refs earlier ops in the same call minted. A unique live NAME
  resolves; a name shared by two steps raises `REF_AMBIGUOUS` rather than guessing. (F5-12)
- **`appendToBranch` takes three anchors**: `branchEntryId`, `containerId` + `branch` (display
  name, `__branchKey__`, or id), or `branchRef` — a branch ref authored earlier in the same call.
  It previously demanded an id obtainable only by exporting the workflow and reading `next[]` by
  position.
- **The account resolver runs on the edit path**, gated on an op actually carrying a name so a
  native edit stays network-identical. An unresolved name fails `UNRESOLVED_DEPS` exactly as
  `build_workflow` does, with the same `ignoreUnresolved` opt-out. (F5-09)
- **`replaceFieldId`** — a custom field's `dataType` is immutable, so converting one produces a
  NEW id and every reference must move, across both documents. Merge tags are deliberately left
  alone: they key off `fieldKey`, which the new field regenerates from its name. (F5-18)
- **`replaceInAttributes`** — a literal string replace at ONE dotted attribute path, optionally
  scoped to a step type. No regex, no path guessing.
- **`repair_workflow`** — the full-document PUT with every edit guard and a round-trip verify.
  The sanctioned replacement for the hand-rolled PUT that skips all of them; `expectedVersion`
  refuses a stale read with `VERSION_CONFLICT` instead of overwriting another edit.
- **Op-name aliases and a nearest-match unknown-op error.** `unknown edit op: X` named nothing,
  which is how the escape hatch became the default. The error now lists all four op families and
  suggests the nearest match, comparing against aliases as well as canonical names.

### Changed

- **`modifyStep` runs the builder dispatch instead of a raw shallow merge.** A wait window patched
  without `days` and a notification patched with a flat `notificationType` were written exactly as
  given while the build path's builders knew the full drawer shape all along. Types whose author
  shape is not their wire shape, and containers, still merge as given and warn
  `MODIFY_NOT_NORMALISED` naming `retypeStep`. Guarded by a loss test over all 70 shipped step
  examples. (F5-20)
- **A trigger `target` may be a live step id or a unique step name**, resolved against the
  post-edit roster — so a goto trigger can point at a step the same call just created.

### Added (plan 3 — intent verification)

- **Two intent lints over the STORED document.** `lintOpportunityWrites` names an empty
  `__customInputFields__`, a top-level name key, a row whose value is not id-shaped, and a stage
  row with no pipeline row — each a step that saves, round-trips clean, renders half-empty and
  moves nothing. `lintTriggerRows` requires string `operator`/`type` universally and, where the
  catalog models the row, warns on an off-menu operator.
- **Both verifiers now assert intent, not echo.** On a build every step and trigger is that run's
  own work, so an intent error fails the build. On an edit the assertion is scoped to the steps
  the edit TOUCHED — an error there returns `ENGINE_ABORT` naming the finding, while an untouched
  legacy step is reported and never fails the caller's edit.
- **`if_else` can route on trigger identity in one build** (F5-17). A trigger may carry a `ref`,
  and a branch may say `{ conditionType: 'trigger', trigger: '<ref>' }`. Placeholder ids are
  minted before the graph is flattened and reconciled against the server's ids after the POST
  loop, rewriting only the placeholders the document actually references.
- **ConvAI `tones`, the UI-save rule table, and summary knobs** (F5-31). The tier between "the API
  422s" and "the API accepts but the write is inert" is *the API accepts it and the builder then
  refuses to save the agent*. Rules are ported verbatim from the shipped validator bundle.
- **`update_convai_agent`** — read-merge-write with a collateral diff.

### Fixed (plan 3)

- **A ConvAI partial `PUT` resets omitted agent-level booleans** (F5-04). The "it merges" claim
  came from a capture whose at-risk fields were already `false`, so a reset was invisible in it.
  Updates now GET the record, overlay, apply the builder's own bot-type cleanup, PUT the WHOLE
  record, re-read, and diff every field the update did not set — because it is precisely the
  fields we did not set that a bad PUT silently resets. Any movement fails
  `AGENT_COLLATERAL_CHANGED`.
- **`BOT_TYPES` listed two of three.** `FORM_BASED_BOT` ships in the builder's own enum and has
  its own pre-PUT cleanup branch.
- **`predeterminedId` is sent for `inbound_webhook` only.** The builder's
  `addPredeterminedIdIfRequired` sets it for that type and resets it to `''` for every other —
  emitting it everywhere would have been exactly the off-dialect guess this release removes.

### Removed

- **The `TARGET_REF_UNSUPPORTED` refusal.** It existed only because `buildTrigger` had no refMap
  on the edit path; it does now, so only a genuinely unresolvable target is refused.

## [0.38.0] — 2026-08-29

Phase-5 guards and data. Every item below is a defect that produced a **clean-looking result** —
a 200, a green round-trip, a "built successfully" report — while the thing the author asked for
did not happen. The theme of the release is closing the gap between "GHL kept my keys" and "the
stored body expresses my intent".

**Live-proven on the designated test sub-account (GROM Digital AUS),
2026-08-29, against the WORKING TREE — the installed 0.37.1 build still carries these bugs:**

| Finding | Before | Receipt |
|---|---|---|
| F5-01 | threw `AI_RAIL_HOST_INVALID` by construction | `ai`-rail `GET /marketplace/core/search/module` with **no explicit base** → `200` on both the actions and triggers legs, hitting `services.leadconnectorhq.com`. The `jwt` rail still reaches `backend.` with `200`, and an explicitly wrong base is still refused. |
| F5-16 | 0 of 7 `call_status` triggers POSTed (`500` each) | 7 of 7 persisted on workflow `6c3140b3-65fc-4223-a47d-ebe72dcc2681`; every stored filter reads `type: "multiselect"` (a string) with `operator: "contains-any"` — no `__dynamic__` object on the wire. |
| F5-11 | `ENGINE_ABORT` "did not persist" on a trigger that DID persist; retrying duplicated it | `addTrigger` → `200`, verified clean, trigger count 7 → 8 with exactly one instance of the added trigger. |

Probe artifact left in place for a human to remove, per the standing rule: workflow
a workflow on GROM AU, named
"PROBE 2026-08-29 F5-16 call_status multiselect (safe to delete)", plus the tag `probe-f5-16`.

### Fixed

- **`list_marketplace_apps` threw `AI_RAIL_HOST_INVALID` on every call, in both profiles, from
  0.23.0 to 0.37.1.** The gateway pinned the request base to the backend host as a *parameter
  default*, so an `ai`-rail call always carried an explicit wrong base and the rail guard refused
  its own most natural call. The base now follows the rail. (F5-01)
- **A failed marketplace read reported "app not installed".** A network or auth failure on the
  assets/actions/triggers legs was indistinguishable from a genuine absence, so the compiler
  refused valid marketplace keys with a confident wrong reason. Each leg now reports its own
  outcome and a read failure raises `MARKETPLACE_READ_FAILED`. (F5-02)
- **`ValueDataType.MULTI_SELECT` reached the wire as an object.** Four trigger filter rows carried
  an unresolved enum, and `POST /workflow/{loc}/trigger` returned 500 on all 7 `call_status`
  triggers while the steps saved fine. Non-string condition `type`/`operator` are now refused
  (`FILTER_SHAPE`), and the extractor resolves the enum at source. (F5-16)
- **A trigger that failed to POST left a workflow that looked complete.** The build now re-lists
  triggers after the POST loop and compares authored / posted / persisted. (F5-03)
- **`edit_workflow addTrigger` reported `ENGINE_ABORT` "did not persist" on triggers that DID
  persist.** The verifier read `workflowId` while GHL stores `workflow_id`; retrying on that false
  negative duplicated the trigger. The verifier now compares the stored shape. (F5-11)
- **A container authored by its wire type silently dropped its whole subtree.** `kind` is now
  inferred from the type, wire type aliases are canonicalised at intake, and `branches`/`paths`/
  `target` on a non-container is refused rather than discarded. (F5-08)
- **A pipeline or stage NAME could reach the wire on four different doors** — the lean type, the
  wire type, an edit-op insert, and a `modifyStep` patch — where GHL stores it verbatim as a dead
  top-level key and the stage move never happens. It reached eight client workflows on 2026-08-28
  while the build reported clean. All four doors now refuse it (`UNRESOLVED_NAME`), and the
  documented `ignoreUnresolved` opt-out still works, loudly. (F5-09)
- **Eight of thirteen edit anchor lookups were silent no-ops on an unknown step id** — including
  `retypeStep`, `moveStep` and `deleteContainer`. All thirteen now fail closed. (F5-12)
- **`describe_step_type` served truncated unions, wrong defaults, and inverted required flags.**
  The type-card generator split markdown table cells on every `|`, escaped or not, so a cell
  listing a union was cut at its first member *and every column after it shifted left*. 35 cells
  across 19 cards; 10 fields were reported OPTIONAL that are required, including
  `remove_from_workflow.workflow_id` — omit it and the step is inert. `custom_webhook.method` was
  served as optional with default `"PUT" \` against a real default of `"POST"`. (F5-23, F5-20)

### Added

- **`MERGE_TAG_UNKNOWN`** — a merge-tag policy derived from the renderer's own source rather than
  from corpus counts. A `{{tag}}` GHL cannot resolve renders as literal text to the customer, and
  nothing in GHL catches it: `{{appointment.date}}` and `{{appointment.time}}` went out for three
  weeks. The old check read a corpus verdict that called `appointment` an OPEN namespace — a
  conclusion drawn from a single published typo. Closed namespaces now error; `contact.*`,
  `opportunity.*` and `custom_values.*` are checked against *this location's* fields and values;
  gated and unknown namespaces warn. Findings carry suggestions. Hatches: `strictMergeTags:false`,
  `skipMergeTagCheck`. (F5-27)
- **`triggerIntegrity` and a top-level `partial` flag** on the `build_workflow` report.
- **`deadBranchAcknowledged`, `allowDanglingParentKeys`, `allowDanglingStepRefs`** on
  `edit_workflow`. All three were enforced by the commit layer but absent from the tool schema, so
  no MCP caller could ever set them — an unreachable hatch is its own defect class.
- **`WAIT_UNIT`** — wait units are validated against the drawer's own option list
  (`seconds | minutes | hour | days`). An unknown unit publishes clean and leaves the pause
  undefined. `hours` is accepted with a warning pending a live probe.

### Changed

- **Ten documentation sites corrected to current truth**, stale text replaced rather than
  annotated: `eq` vs `==` on custom triggers (the save validator has refused `eq` since GHL's
  ~2026-08-27 update), marketplace operators are per filter type, `modifyStep` is a raw shallow
  merge that runs no builder and no lint, calendar availability is schedule-governed and entirely
  on the PUBLIC rail, the ConvAI partial `PUT` resets omitted agent-level booleans (the "merge"
  claim came from a capture whose at-risk fields were already `false`), and
  `list_account_entities` returns 20 entity kinds, not the 6 it advertised.
- **Catalog regenerated** behind a new `diff-catalog.mjs` gate: 0 lost on every axis, 22 merge tags
  gained, 15 `document` labels realigned, 4 filter row types resolved. Three generator defects
  fixed upstream — most seriously a comment stripper that treated a `/*` inside a `//` comment as
  a block-comment opener and deleted 2,330 characters of live source, taking 13 real picker tags
  with it and reporting nothing.
- Both self-retiring overlays (`ENGINE_STATIC_TAGS`, `resolveMultiSelectType`) were named by their
  own staleness tests and removed.

## [0.37.1] — 2026-08-29

A polish release: one advisory fix, one latent bug caught in review before it ever fired, and a
documentation-wide rewrite under a new house rule — comments and docs state what is true now;
git and this file hold the history. Roughly thirty layered "superseded / corrected on <date>"
comment blocks across the engine, the MCP server and the skills were collapsed into present-tense
statements, with every measured fact and every "do not do X" kept (the review audited each rewrite
against the old text for fact loss and found none).

### Fixed

- **`requiresPublish` now flags an activation that lands on a draft workflow.** A `modifyTrigger`
  setting `active: true` on a trigger whose workflow is still draft genuinely activates the trigger
  — it will evaluate and match — but a draft workflow does not enrol, so reporting "nothing more to
  do" under-advised. The response now says the workflow must be published before anything runs.
- **`modifyTrigger` refuses a `target` ref with a clear message** instead of a misleading
  `REF_DANGLING` throw. `target` is an IR ref; the edit path has no IR graph to resolve it against —
  the refusal says so and names `targetActionId` as the field to use.
- **A supplied non-boolean `input_trigger_params` is refused**, never passed through — the string
  `"False"` is exactly the value GHL rejects with "Expected boolean".
- **The spurious `TRIGGER_TARGET: … NO target` warning no longer fires** on every modify of a goto
  trigger: the stored `targetActionId` is forwarded into the rebuild rather than surviving by
  spread order. `renameStep` on an unknown id now names `renameStep` in its error.

### Changed

- `CATALOG_CORRECTIONS` `note` evidence now renders into the generated capabilities index alongside
  `docNote`; the `TRIGGER_CORRECTIONS` staleness check is a generic loop that fails loudly on an
  entry shape it cannot check; the `docNote` render path and the `input_trigger_params` default
  each gained a direct regression test.

## [0.37.0] — 2026-08-28

Two long-open community pull requests, verified rather than adopted. Every claim was re-tested
against a live account before anything landed; two were corrected by the testing, one was refuted
outright, and the refutation root-caused a bug that had been misattributed since July. Contributed
work is credited with `Co-authored-by` on every commit.

### Added

- **Knowledge Base rich-text UPDATE.** `compileRichTextUpdate()` compiles the
  `PUT /knowledge-base/rich-text/{id}` full-replace — verified live: byte-identical read-back, the
  server re-chunks and re-embeds itself (no separate retrain call; poll the status endpoint exactly
  as for create). Without it the only ways to edit a live rulebook were delete-and-recreate, which
  leaves an agent with **no** rulebook if the create leg fails, or adding a second document, which
  cannot remove a contradicting passage.
- **The compiler now REFUSES a `contentMarkdown` key**, on create as well as update.
  `contentMarkdown` is server-derived: a direct write returns **200 and changes nothing** (measured
  in both shapes on an existing document). Silently forwarding it would recreate exactly the
  "acknowledged but inert" defect class this engine has been eliminating all week. The create-path
  guard is explicitly marked preventive rather than separately measured.

### Changed

- **`ghl-knowledge-base`** documents the update path, the async retrain, the `contentMarkdown` trap
  and the newly captured KB-create schema (`POST /knowledge-base/` `{locationId, name}`).
- **`ghl-conversation-ai`** documents the two workflow-facing conversation-summary outputs —
  `summary.customFieldId` (writes each summary to a contact custom field) and
  `summary.workflowIds[]` (enrols workflows when a summary commits). Field existence is corroborated
  from our own captures; the behavioural details and the UI location are labelled
  contributor-attested and not independently re-verified.
- **`ghl-reverse-engineering`** gains the contact smart-list surface, and corrects the contributed
  claim that it is `services`-only: the same routes answer on **both** hosts, each on its own single
  credential — `services` + `token-id` (what the browser calls, with no `Authorization` header at
  all) and `backend` + plain `Bearer`. So a caller already holding the workflow-rail Bearer needs no
  second credential here. Also adds the 422-schema-recovery technique (re-verified in use), the
  deep-link-404-partial-shell trap, and the contact-search index lag.

### Not adopted

- The contributed "trigger `_id` registration trap" — that an in-place trigger PUT reuses the `_id`
  and is never re-subscribed, so tag/stage triggers save but never fire — is **refuted**. Drive-test
  on four triggers with different life histories, including one carried through ~7 in-place PUTs on
  the same `_id`: all four fired ~5.5 s after the event. The real cause was the `status: "draft"`
  clobber fixed in 0.36.0, which silently deactivated every trigger `modifyTrigger` touched. The
  proposed delete-and-recreate remedy is now actively harmful: it mints a new trigger id, which
  breaks trigger-identity `if_else` routing, resets stats, and re-mints inbound-webhook URLs.

## [0.36.0] — 2026-08-28

The 0.35.0 release shipped a limit stated as fact: "a trigger reading inactive on an
already-published workflow cannot be activated through any known API path." Re-investigation
disproved it the same day — and on the way found a live, client-affecting bug that predates every
recent release. The mechanism, measured one variable at a time on throwaway workflows: a trigger's
`active` flag is a **read-only projection of the trigger's own `status` field**
(`active === status !== "draft"`). `active` itself is never a write; `status` is. The recovered
source had said so all along (`Trigger.ts:74,79`) — in a research page the API page contradicted.

### Fixed

- 🔴 **`modifyTrigger` deactivated every trigger it edited on a published workflow.** The trigger
  body was rebuilt through `buildTrigger`, which hardcodes `status: "draft"` — so any content edit
  silently switched the trigger off. This is the unexplained "active flipped to FALSE" observation
  from 2026-08-17, finally root-caused. A modify now sends no `status` at all (absent = unchanged,
  measured) unless the caller asked for an activation change.
- 🔴 **`addTrigger` on an already-published workflow created a trigger that could never fire** —
  it landed `status: "draft"` with no publish transition ever coming. Triggers created on the edit
  path now carry `status` matching the target workflow's publish state; the build path keeps
  `"draft"` deliberately, so a new workflow's triggers stay inert until publish.
- 🔴 **The 0.35.0 refusal of an explicit `active` change is replaced by the real write.**
  `active: true` translates to `status: "published"`, `active: false` to `status: "draft"`; a value
  matching the stored state, or no `active` at all, sends no status key. Live-proven: a trigger
  stranded inactive by the old engine shape was activated through `scripts/edit.mjs` and read back
  active, alongside a content-only modify that stayed active.
- 🔴 **`requiresPublish` no longer tells a caller to undo their own deactivation.** Caught in
  review before shipping: after an explicit `modifyTrigger active: false`, the response instructed
  the caller to run `publish_workflow` — whose cascade would have turned the just-disabled trigger
  back on. A modifyTrigger translate is self-contained in both directions and never needs a publish.
- **`publish_workflow` (and both other publish paths) now REPAIR inactive triggers** on an
  already-published workflow: one per-trigger PUT with `status: "published"` per inactive trigger,
  verified by a fresh read-back, failing loudly only after the repair. The 0.35.0 "no known API
  path" comments and tool descriptions are corrected, with the belief-and-disproof history kept.

### Changed

- A bogus `status` value is accepted by GHL with a 200 and silently ignored — measured — so every
  status write remains proven by reading `active` back, never trusted.
- Round-trip verification now checks `active` when (and only when) the op carried an explicit
  `active` request, in both directions.
- Known, recorded, not yet fixed: a `modifyTrigger` activation applied to a trigger of a
  still-draft workflow gets no advisory that the workflow itself must be published before anything
  enrols — the trigger will evaluate and match, but enrolment stays gated by workflow status
  (measured: draft-first holds one layer lower than assumed).

## [0.35.0] — 2026-08-28

GHL tightened its save-time validation around 2026-08-27 and engine-built workflows stopped being
saveable — by the API and, worse, by a human clicking Save in the builder. Four independent data
faults, each fixed at the boundary where the request body is assembled, each proven by a live A/B
that changed exactly one variable. The acceptance test is the one that cannot be faked: an
engine-built flow opened in the real builder, edited, and saved with a 200 and no manual repair.

### Fixed

- 🔴 **Terminal steps shipped `next: null`, and the save validator refuses it.** A step with an
  explicit null `next` is rejected with `Next is invalid. Please provide a valid value.` — naming a
  step the caller never touched, so one legacy terminal blocked every edit to the whole workflow.
  The builder omits the key entirely; the server stores it absent. Live A/B on a throwaway probe:
  `next: null` → 400, key absent → 200, same body otherwise. Normalisation now happens at every
  boundary that assembles a request body — build, edit, and both publish paths — through the new
  `engine/terminals.mjs`. This also un-broke `publish_workflow`, which echoed a fresh GET verbatim
  and inherited every stored null.
- 🔴 **`add_to_workflow` steps shipped without `input_trigger_params`, blocking EVERY save on the
  workflow.** GHL refuses the document with `Input Trigger Params is required`. It must be a real
  boolean — the UI drawer writes the string `"False"`, which the validator rejects with
  `Expected boolean`. Proven by differential against two captured builder bodies: the one that
  returned 200 carries the flag on both enrol steps, the one that returned 400 carries neither.
  The compiler now defaults it, and the edit and publish paths repair legacy steps on the way out.
- 🔴 **`conv_ai_autonomous_trigger` conditions shipped `operator: "eq"`, which the updated validator
  refuses** with `trigger-condition-invalid`, one error per row. Live A/B: identical body, `eq` →
  400, `==` → 200. Corrected through a new trigger-side catalog overlay, because the value comes
  from a generated file that must never be hand-edited. Blast radius is narrower than it looks and
  is documented: the validator only runs when triggers ride in the request body, which the engine's
  own commit never does — so stored `eq` triggers block a human clicking Save, not `edit_workflow`.
- 🔴 **Five edit operations returned a clean empty diff for a step id that does not exist**, so a
  typo or truncated id read back as a successful no-op (`ok`, `stepCount 6 → 6`, `createdSteps: []`).
  `deleteStep`, `insertAfter`, `modifyStep`, `insertBefore` and `insertSubgraphBefore` now throw,
  matching `addStepNote` and `duplicateStep`, which already did.
- 🔴 **`edit_workflow` reported `ENGINE_ABORT` after every successful edit that touched a terminal.**
  The round-trip verifier compared the in-memory graph (terminals still `next: null`, by design)
  against the read-back (key now absent), and told the operator to inspect a workflow that was
  perfectly fine. Both sides are now normalised identically.
- 🔴 **Trigger activation was written through a rail that cannot persist it.** Measured 2026-08-28:
  publishing with **no** trigger write at all flips a trigger to `active: true` within 0.28s of the
  publish PUT returning, while a per-trigger PUT setting `active` returns **200** and changes
  nothing in either direction. `active` is a server-managed projection of the workflow's publish
  state. The inert write is removed; the post-publish verification that reports the truth is kept;
  and `modifyTrigger` now refuses an attempted `active` change instead of silently no-op'ing.
  Known limit, recorded rather than papered over: a trigger reading inactive on an ALREADY-published
  workflow cannot be activated through any known API path.
- **`conversationai_objective`'s `proceedIfNotMet` means the opposite of its name**, and nothing said
  so. It is bound directly to the checkbox "Don't Proceed to Next Objective If Criteria not Met.",
  so `true` blocks. Checking it also makes `closingMessage` required — a field the engine did not
  know, so it could not author a valid blocking objective at all. Both keys added, the coupling
  enforced, and the polarity documented at every site that describes the field.
- **A real staff name shipped inside a captured example** in this public repo, and the privacy gate
  reported clean because it matches only names someone had registered. Scrubbed, and the name
  registered so a recurrence fails the gate — proven both directions. A sweep of all 99 capture
  files found no other real person's name.

### Added

- **Goto loops are refused at compile time** (`GOTO_LOOP`). A goto that closes a cycle gets the
  workflow stamped `loopIdentified` by GHL's backend and demoted to draft — a published workflow
  silently stops. The detector follows goto jump edges as well as `next`, so a mutual two-goto cycle
  is caught. The edit path carries the same check, scoped to the steps an edit touched so a legacy
  loop cannot brick an unrelated edit, with an `allowGotoLoops` escape hatch that `edit_workflow`
  now exposes.
- **A warning when a spec relies on `conv_ai_autonomous_trigger` re-entry** (`GOTO_TRIGGER_RACE`).
  GHL can deliver one trigger event twice ~15s apart; the second delivery's remove lands on the run
  the first created and no re-enrol follows, killing the run mid-conversation. Reproduced 3/3.
  The docs now carry GHL's own safer pattern instead.

### Changed

- **`build_workflow` no longer asserts a publication state it never checked.** It records the status
  read back after the build and warns when that is not `draft`. This surfaced a platform behaviour
  worth knowing: `workflowType: "agent"` flow workflows are stored **published** by GHL regardless of
  what was requested, while ordinary workflows store `draft` correctly.

## [0.34.0] — 2026-08-26

Flow bots become buildable. A `FLOW_BUILDER_BOT`'s logic **is** a workflow, and the engine has
been able to emit those nodes for a while — but it bound them to the wrong field, could not
author the trigger that jumps into them, and compiled one of the nine nodes into a step that
saves and cannot branch. All three are fixed and live-proven.

### Fixed

- 🔴 **Flow workflows were built UNBOUND.** The compiler emitted `convTriggerBotId` as a
  top-level key on `conv_ai_trigger`. GHL **discards** it — it does not even round-trip as an
  unknown key. The real binding is a condition row,
  `{ operator: "==", field: "botId", value: <AGENT_ID>, title: "", type: "input" }`, which is
  what GHL's own client stores. Every flow built since the key was introduced on 2026-07-15 had
  an entry trigger bound to nothing, while the build reported `verify.pass: 1` and zero warnings —
  round-trip verification compared the engine's output to itself, so a field the server dropped
  was never in the comparison. A/B-proven on the designated test sub-account and confirmed by
  GHL's own flow builder, which now renders `Bot Id is "<agent>"` on the trigger node.
  An unbound `conv_ai_trigger` now warns (`FLOW_BINDING:`).
- 🔴 **`conversationai_services_booking` compiled as a plain node.** The marketplace asset gives
  it two pre-defined branches (`Appointment Booked` / `Appointment Not Booked`), the same shape as
  `conversationai_book_appointment`. The catalogue carried `isMultipathContainer: false` from a
  2026-07-15 panel read and the compiler had no case for it, so an authored node emitted with no
  `cat`, no `transitions[]` and `next: null`. It now compiles as a container with both branches.
- **Two more wrong key names were still shipping.** `conversationai_end` carried
  `customMessage`/`reactivate`/`duration` and `conversationai_continue` carried `prompt` — the
  exact names the corpus corrected in prose on 2026-07-27, never corrected in the generator. Real
  keys are `message`/`sleepEnabled`/`sleepDuration`/`sleepUnit` and `instructions`. Both now have
  committed captures and are `verified-live`.

### Added

- **Per-field validation rules are enforced.** The marketplace catalog carries a `validations[]`
  array on each input — 55 fields across 307 actions — holding the rules the builder evaluates in
  the browser for its "Resolve N Errors" banner. The engine parsed required-ness and dropped these
  entirely. **Eleven sit on seven of the nine flow-bot nodes**: 600-character caps on
  `ai_message`/`custom_message`, 500 on `ai_splitter.description`, `book_appointment
  .promptInstructions` and `objective.objective`, 1000 on the two `instructions` fields, 300 on
  `end.message` and `objective.responseExample`, and `objective.maxAttempts` bounded to 1–5.
  **The server enforces none of them** — `maxAttempts: 99999` was written and stored clean in a
  live probe — so exceeding one produces a workflow that saves and carries a red badge.
  🔴 Rule strings are **never evaluated**: the catalog arrives over the network, so its
  arrow-function sources are untrusted input. Two shapes are pattern-matched into comparators and
  everything else is skipped and named by `unreadableRules()` — 44 of 59 readable, all 11 flow-bot
  rules among them, the 15 remaining being composite expressions on third-party app actions.
- **Flow-trigger guards (`FLOW_TRIGGER`).** Probed live: the API enforces **none** of the drawer's
  custom-trigger rules — it accepted 8 custom triggers on one workflow (the cap is 3), a
  `targetActionId` naming no step, no target at all, duplicate targets, `priority: "999"` and
  `sensitivity: "telepathic"`, all 200 and all persisted. The engine now refuses them, because
  nothing downstream does: a custom trigger without a `conv_ai_trigger` to jump within, more than
  three of them, an out-of-range priority, or a sensitivity outside `low|medium|high`. Two custom
  triggers on the same target warn rather than throw — legal, but usually a slip.
- **Custom (goto) triggers are authorable.** `conv_ai_autonomous_trigger` — "Custom trigger" in
  the UI — does not start a flow, it **jumps the contact to a named step**. Author it with
  `target: "<step ref>"`, resolved to the real step id exactly as `goto` does; a dangling ref
  throws `REF_DANGLING` rather than emitting a trigger with nowhere to send the contact. Its four
  required filters expand to the envelope GHL's builder writes — `operator: "eq"` (not the `==`
  the `botId` row uses), `type: "input"`, `title: ""`.
- **`references/flow-bots.md`** — the authoring guide: the binding, workflow-first creation order
  (the agent 422s without an `objectiveBuilderWorkflowId`), custom triggers, and the
  terminal/container/label-vs-key rules for the nine Conversation-AI nodes.
- **The whole flow-bot surface is now in the corpus** — nine step pages where there were none
  (`describe_step_type` returned nothing for all nine), both trigger pages rewritten with real
  filter rows, and `40-rules/flow-bot-action-compatibility.md`: a flow is an ordinary workflow
  minus a **denylist of 59 native action keys**, so third-party marketplace actions ARE permitted
  (proven with a GoGHL WhatsApp step), while **all 7 native WhatsApp actions are blocked**.
- **`scripts/check-example-pointers.mjs`** — 28 of the shipped catalogue's `example:` pointers
  resolved nowhere. The trigger examples now ship, scrubbed of every identifier.
- Endpoint overlay: `PUT /workflow/{loc}/only-triggers/{wid}` and `POST /workflows/es/search`
  proven, with the traps that make them worth knowing.

### Changed

- `edit_workflow` **refuses** `modifyTrigger` / `deleteTrigger` on a `conv_ai_trigger`. GHL's API
  enforces none of the builder's immutability — live-proven: rebinding to another agent and
  retyping the trigger away from `conv_ai_trigger` both return 200 and apply. Breaking either half
  orphans the bot. Hatch: `ctx.allowFlowTriggerEdit`.

### Known limits

- **Nothing here is runtime-proven.** No contact has chatted with a flow bot; these are stored
  shapes and what the builder renders.
- Flow workflows come back `status: "published"` on creation, engine-built or UI-built. The
  draft-first guarantee does not hold for `workflowType: "agent"`. Unexplained.
- `conversationai_services_booking` needs a configured commerce service; the builder refuses to
  save it without one.

## [0.33.0] — 2026-08-25

The internal rail gains discovery. Capability used to arrive only through hand-written
skills and tools; an endpoint nobody had wrapped was, for an agent, an endpoint that did
not exist. **`search_endpoints` / `describe_endpoint` now index 806 endpoints across every
GHL product this project knows** — the mirror of `search_actions` on the public rail.

### Added

- **806-endpoint catalogue**, from four kinds of evidence, and every row says which:
  324 mined from the workflow builder's own recovered source, 160 from the memberships
  front-end, 308 transcribed into the corpus from live traffic, 14 adopted from what the
  shipped tools call. A row carries what it DOES (`kind`), what it returns (`summary`),
  the typed tool that already covers it (`coveredBy`), whether a location token has been
  PROVEN to reach it (`reach`), and the one trap worth knowing (`note`).
- **`describe_endpoint` hands you `callWith`** — a copy-pasteable `raw_request` path with
  the prefix folded in — or says plainly that `raw_request` cannot make the call at all
  (multipart, blob, SSE, or a header it has no way to set). 31 rows are in that category.
- **A funnels corpus surface**, 9 pages. That surface's entire body of knowledge had lived
  inside one skill's recipe file, outside the corpus.
- **Server instructions on both profiles** — neither published any before.
- `scripts/build-surfaces.mjs` in `knowledge/`, because SURFACES.md claimed "this table is
  generated from the tree, so it cannot drift" and nothing generated it. It had drifted
  four ways.

### Changed

- **Skills stop warning about what the engine enforces.** `create-ghl-workflow`'s gotchas
  are split into what the engine GUARANTEES (147 throw sites: auth header, build order,
  casing, condition shapes, `OPP_UNASSOCIATED`, the pre-write abort) and what it does NOT
  catch — the ones that build clean and behave wrongly at runtime. The second list was
  buried under the first.
- **The two capture skills lead with their tools**, not with JWT capture. `get-ghl-workflow-logs`
  says outright that the tools get you the rows while the interpretation is what stops a
  confident wrong answer.
- **`ghl-events` and `ghl-knowledge-base` drop their endpoint tables**, keeping every trap.
  `ghl-events`' public-registration sequence survives — it is procedure, not a lookup.
- **`ghl-orientation`'s router gains the internal mirror rule.** It had "unsure about a
  public endpoint? `search_actions` first" and no equivalent for the internal rail.
- Ranking knows what an endpoint DOES. A destructive row no longer surfaces for a
  read-shaped question, and 25 rows proven to 401 from this rail are demoted rather than
  wasting a turn.
- `raw_request` sends `sourceid`, which the memberships surface pins on every request.

### Fixed

- **The committed bundles carry the endpoint catalogue.** `dist/` read it from a sibling
  directory, so `search_endpoints` worked in this repo and failed anywhere else — and the
  bundle test passed because listing tools never touches the catalogue.
- **The capability manifest was stale**, 137 rows against 158; 21 real capabilities were
  missing from the shipped artefact with nothing failing.
- **The privacy and manifest gates run in `npm test`.** They ran only from an opt-in git
  hook, so a fresh clone had neither.
- A stub catalogue entry no longer shadows a hand-written tool description.

## [0.32.0] — 2026-08-25

### Removed

- **The audit is retired**, pending a focused redesign. `/uxie-ghl-factory:audit`, the
  `surface-auditor` and `finding-verifier` agents, and the four audit skills
  (`ghl-audit-primitives`, `ghl-defect-catalog`, `ghl-opportunity-catalog`, `ghl-mermaid-map`)
  are unregistered and moved **whole** to `archive/audit-retired-2026-08-25/`, with a note on why
  and what a rebuild should change. Nothing was deleted. 19 skills → 15, 12 commands → 11.

### Fixed

- **`get_workflow_logs` now labels GHL's lifecycle rows.** `add_to_workflow`,
  `added_to_workflow` and `remove_from_workflow` are emitted alongside authored steps, carry a
  `stepName` that reads like a real step, and match no `templates[]` entry — so correlating them
  invents steps that do not exist. They are flagged `isLifecycleRow: true` rather than dropped,
  because `added_to_workflow` is still the only proof a trigger fired.
- **The tool's note now says what `finished` means.** A roster status of `finished` covers both
  *completed the workflow* and *was removed from it*; the roster cannot distinguish them, so any
  completion rate computed from it overstates.

### Changed

- `get-ghl-workflow-logs` teaches the three traps that cost real time — `finished` is not
  completion, some log rows are not steps, and execution logs carry contact PII
  (`contactName`/`contactEmail` on every row).
- `ghl-workflow-specialist`'s anti-patterns records that **`allowMultiple: false` has two
  bypasses** — an appointment **or invoice** trigger, and opportunity fan-out — and that re-entry
  during an active enrolment is *skipped, not queued*.
- The gateway documents why `channel`/`source`/`version` are sent on every call: without them
  anything outside `/workflow/*` returns 401 with `version header was not found`, which reads as
  an auth failure and is not one. The version value is validated against an allowlist, not merely
  required.

## [0.31.1] — 2026-08-25

### Fixed

- **`describe_endpoint` was telling users something false.** It claimed `/workflow/*` and
  `/workflows/*` are "different auth scopes on the same host". They are not — they share the
  token. Endpoints outside the `/workflow/*` prefix need three extra headers
  (`Channel: APP`, `Source: WEB_USER`, `Version: 2021-04-15`) and return `401` with the body
  *"version header was not found"* without them, which reads like an auth failure and is not one.

  Proven by differential: one endpoint, one Bearer, five header sets — only the set carrying
  `Version` returned `200`. Three endpoints previously written off as unreachable all answer
  `200` with the headers, and a `/workflow/*` control still answers with or without them, so the
  headers are additive and safe everywhere on this host.

  `describe_endpoint` now reports the header requirement per row instead of asserting a scope
  split.

## [0.31.0] — 2026-08-25

### Added

- **Graph-context rules** — the last two GHL validators that could not live in the attribute
  layer, because one needs the node's parent and the other needs every other step of its type.
  Both warn, matching GHL's own severity.
  - **`goto` placement.** A goto jumps away, so any step below it in the same branch can never
    run. GHL asks whether the parent still points onward; so do we.
  - **`math_operation` upstream references.** A math step can read an earlier one's result via
    `{{math_operation.N.result}}`. Two failures are invisible on the node itself: the upstream
    step was deleted, or its type drifted (the first op switched to `date` while this one still
    declares `numerical`). GHL resolves N by `stepIndex` and falls back to template order when
    it is unset — both paths reproduced, because they disagree in the tree view.

## [0.30.1] — 2026-08-25

### Fixed

- **Two of the enforcement rules shipped in 0.30.0 were dead.** Nine step types take a dedicated
  attribute builder, and `enforceRequiredFields` is wired into the generic path only — so those
  types reached GHL having run none of their rules. `email.html` was among them: the rule that
  stops a step **sending a blank email** shipped doing nothing, as did both `custom_webhook`
  body-shape rules.

  This was found on `wait` during 0.30.0 and patched per-branch, which fixed one symptom and left
  the rest. The seam now wraps the whole dedicated-builder set, so a tenth builder cannot silently
  disarm its rules.

  Found by live-fire, not by tests: all 866 unit tests passed throughout, because they call
  `enforceRequiredFields` directly and never exercise the dispatch. The new regression test asserts
  the invariant through `compile()` and is proven to fail when the seam is bypassed.

## [0.30.0] — 2026-08-25

### Changed

- **Commands renamed to name their rail.** `/setup` sets up both rails, so it keeps its name;
  the three rail-specific commands now say which one they touch:
  `/add-account` → **`/public-add-account`**, `/scope` → **`/public-scope`**,
  `/connect` → **`/internal-connect`**. Nothing about their behaviour changed. The old names
  are gone rather than aliased — an alias would leave two ways to say the same thing in a
  surface whose whole problem was ambiguity about which rail you are on.

### Added

- **`search_endpoints` and `describe_endpoint`** — a discovery layer for the internal rail,
  over 235 endpoints mined from GHL's own builder source. Previously the rail had 39 typed
  tools and nothing else: any other endpoint was reachable only if you already knew its path.
  There is deliberately no `execute_endpoint`; `raw_request` already executes, already carries
  the confirm gate and the secret scrub, and a second executor would drift from the first.
- **`scripts/capture-token.mjs`** — out-of-band internal-token capture. The token is read off
  the wire inside its own process and written at mode 0600; only claim names, a TTL and the
  origin are ever printed. It also enforces the iframe-origin scoping rule, refusing a Bearer
  that would 401 on every workflow endpoint later.

### Fixed

- Nine enforcement rules GHL states that the generated catalog had dropped, including
  `email.html` — the engine wrote `html: ''` on the inline path, so "subject, no body"
  compiled, saved, opened clean and **sent blank**.
- README counts that had gone stale: 17 → 41 internal tools, 45 → 83 public categories.

## [0.29.0] — 2026-08-25

Two capabilities, and a portfolio that now has a rule behind it.

### Added

- **The workflow type catalog.** A builder could see 68 step examples; the union of valid values
  lived in 284 corpus cards that did not ship, and 29 step types shipped nothing at all. An
  example pins ONE value of every discriminator, which `references/step-shapes.md` calls
  "actively misleading" — the result saves, renders on the canvas, and does the wrong thing.

  `search_step_types` → ranked stubs, `describe_step_type` → the one card. The whole catalog is
  ~134,000 tokens and is never loaded: a search page costs ~360, a card ~400, and a session that
  never builds a workflow pays nothing.

  Proven end to end on a live account with `array_functions`, a type with **no example**: built
  from its card alone, opens in the builder, every value landed. The first attempt wrote
  `operation` where the card says `operations` — it saved, rendered, opened, and had nothing
  selected. The card was right; the reader was not. That is exactly the failure this closes.

- **`ghl-events`** — ticketed and RSVP events, tickets, add-ons, sessions, speakers, attendees
  and the three-step public registration flow. The public rail has no events surface at all, so
  this was a registered corpus surface with proven-live pages and no way to act on it.

### Changed

- **`ghl-ai-agents-specialist` split three ways.** One skill covered four products and this
  week's measurements gave them four different answers, so it could not carry all of them:
  `ghl-conversation-ai` (**public** rail — 17/17 sub-accounts return 200, every agent with its
  system prompt, and public exposes `fullPrompt`/`instructions`/`personality` that internal
  does not), `ghl-voice-ai` (**internal** — public shows 27 fields to internal's 51, and the gap
  is the whole behaviour layer), `ghl-knowledge-base` (**internal** — 5 of 9 source types have
  no public equivalent). Agent Studio is out of scope. The shared compilers moved to
  `engines/ai/`, since they served all three and had no business inside one of them.

- **Three "skills" are declared as libraries.** `ghl-audit-primitives`, `ghl-defect-catalog` and
  `ghl-opportunity-catalog` are only ever loaded by `/audit` and its subagents — nothing
  user-facing triggers them. Their descriptions now say so instead of competing for user intent.
  The loading paths are untouched.

### Fixed

- **The Voice AI verifier watched a third of what it wrote** (0.28.0), now 52 of ~55 fields.
- **A memberships test asserted a contract that no longer exists** — paid offers work; the
  rejection message it expected was gone and the test had been red since.

### Documented

- Nine places narrated their own history ("this reverses earlier guidance", "Corrected 2026-…",
  "previously said"). All rewritten to state the fact. One proven-status block had four layers
  of correction stacked on it and contradicted itself three times in twenty lines.
- `scripts/check-type-catalog.mjs` asserts the shipped cards match the corpus, at pre-push.

## [0.28.0] — 2026-08-25

A verification fix on the Voice AI rail, and the evidence behind it.

### Fixed

- **The Voice AI verifier was watching a third of what it wrote.** The full-replace PUT sends
  ~55 fields flat; the GET returns most of them nested under `agentSettings`, wraps two as
  objects, and renames two more:

  ```
  sent  voiceId / language / voiceModel / ringDurationSeconds: 5 / inboundPhoneNumber
  read  agentSettings.voice{voiceId,…} / agentSettings.language{code,…} /
        agentSettings.voiceModel / agentSettings.ringDurationMs: 5000 / inboundNumber
  ```

  The July fix had reclassified absent keys as `unverified` rather than `mismatched`, which
  correctly stopped 37 false alarms on a working agent — but left those 37 with no assertion
  behind them. A **real** failure would also have read `unverified`, indistinguishable from
  "the read does not expose it".

  `normalizeRead` now lifts `agentSettings`, unwraps `voice`/`language`, and undoes both
  renames, for the `voiceai` kind only. Live on the test sub-account, same agent:

  | | confirmed | unverified | mismatches |
  |---|---:|---:|---:|
  | before | 22 | 37 | 0 |
  | after | **52** | **4** | 0 |

  Each of the 52 was checked against the compiler's `DEFAULTS` — every value had in fact
  persisted, so the old run was under-reporting rather than the write failing.

### Documented

- **The 2026-07-21 "Voice AI update is broken (422)" entry was stale.** Re-proven end to end:
  create → full-replace update → verify returns **200** and `verified:true, mismatches:[]`. The
  422 came from `DEFAULTS` supplying `''` for `businessName` / `welcomeMessage` / `timezone`;
  `OMIT_WHEN_EMPTY` fixed it and has shipped since **0.20.0**. The corpus said a working
  capability was broken for five weeks.
- **The 4 fields that remain unverified are described honestly**, each checked against *two*
  agents rather than one: `backchannelFrequency` and `prompts` are **conditional** (present only
  when backchannel is on / the agent is configured); `numberPoolId` and `knowledgeBasePrompt`
  are **unknown** — absent on both agents tested, but neither agent was in a state that would
  reveal them. Absence in a single read is not evidence about the contract.

## [0.27.0] — 2026-08-24

The public rail moves off the hosted Cloudflare Worker and onto a local npm package, and the
setup becomes something an agent and a person can do together instead of a prompt only a
person can answer.

### Added

- **`/uxie-ghl-factory:add-account`** — add one GHL sub-account to the public rail. The
  agent cannot fetch either value (both live behind a browser login), so the command is
  explicit about the split: it works out what is missing and verifies what comes back, the
  person fetches. Verification is GHL's, not ours — a successful add returns the
  sub-account's **real name** from the API, which is what proves the token reaches that
  location rather than something either party typed.
- **`/uxie-ghl-factory:scope`** — point a folder at one client's sub-accounts **by name**.
  One credential file, narrowed per project.

### Changed

- **`/uxie-ghl-factory:setup` no longer sets up the Cloudflare Worker.** Step 3 previously
  ran `claude mcp add --transport http` against the hosted Worker with one token per folder.
  That Worker is being retired, so the command now sets up `@uxieee/ghl-mcp` from npm, adds
  sub-accounts to one verified credential file, and scopes the folder. Existing Worker users
  get a migration note rather than being left on it.
- **The trust note lost half its content, correctly.** It used to disclose that the user's
  Private Integration Token was forwarded *through* the author's Cloudflare Worker on every
  call. Running locally, the token goes only to GoHighLevel, so that paragraph is no longer
  true and is gone. What remains is the honest half: the server's tool descriptions and
  responses are still third-party code, and deserve the same scrutiny as any third-party MCP
  server.
- **Codex config is now the stdio form** in both READMEs — `command`/`args`/`env` rather than
  `url`/`http_headers`. Codex infers transport from `command`, and forwards only a fixed set
  of parent environment variables to a stdio child, so `GHL_ACCOUNTS_FILE` is named in `env`
  rather than assumed from the shell. `~/.codex/config.toml` is global, so the per-client
  pattern there is one named server per client rather than per-project config.
- **Both rails are still per-project, but for different reasons**, and `setup.md` now says
  which is which. The public rail no longer collides on credentials (they live in one file);
  folders are separated by *scope*. The internal rail holds a ~1-hour browser JWT for one
  account, so it cannot be global — and per-folder is the safer default anyway, since the
  rail that writes workflows is then armed only where it was deliberately set up.

### Corrected

- **`1,207 actions across 83 categories` → `671 distinct operations across 45 categories`**,
  in six places including the Claude manifest description, `ghl-orientation`'s
  `api-worlds.md`, and `ghl-audit-primitives`' surface map. The catalog still holds 1,207
  entries; the server now collapses the v2/v3 twins and returns one row per operation naming
  the other id, so 671/45 is what a caller actually sees. The number was read back from a
  live `list_categories` rather than copied from a README.
- `audit-io.md` claimed 83 categories were "deduped across v2/v3". They were not — 45 is the
  deduped count.
- The self-hosting link pointed at `github.com/uxieee/ghl-mcp-server`; the repository is
  `uxieee/uxie-ghl-mcp-server`.
- `setup.md` had two steps numbered 4.

## [0.26.0] — 2026-08-18

### Added

- **`create_custom_field_folder`** — create a folder to group custom fields under, on the
  contact or opportunity object. Confirm-gated like the rest of the write rail, and it
  returns the full stored record (the create response carries one, unlike the workflow
  writes that hand back a bare id), confirmed by reading the folder list back.

### Documented

Everything here was measured, including the negative cases:

- **AI host, but the plain Bearer rail.** The write targets
  `services.leadconnectorhq.com`, not the workflow backend. The captured browser call
  carried a `token-id`; resending it with that header removed still returned 201, so the
  tool does not ask for one — requiring it would have locked out every caller holding only a
  location JWT, for a write that never needed it.
- **`model` is `contact` or `opportunity`, and nothing else** — the server rejects anything
  else outright. Other models (e.g. `business`) exist on folders already in an account but
  cannot be created, so the tool refuses them locally rather than spending a request.
- **Folder names are unique per location per model.** A duplicate returns
  `400 Folder already exists` with `meta.existingId`. The tool checks before writing *and*
  handles the raced case, reporting the existing folder's id either way — so a re-run tells
  you what to reuse instead of just failing.
- 🔴 **Folder reads answer under `customFieldFolders`, not `customFields`.** The sibling key
  holds the FIELDS and comes back empty for a folder query, which makes a folder that *was*
  created look like it never was. This cost a wrong conclusion during capture and is now
  pinned by a test.

### Proof

Live round-trip through the real handler: preview (no write) → create, verified by read-back
→ duplicate name caught with the existing id → bad model refused without a request →
`opportunity` model created. Both throwaway folders deleted afterwards; the account finished
on the five folders it started with.

Suites: 757 MCP tests, 469 engine tests.

## [0.25.0] — 2026-08-18

Two independent rails, developed in parallel and released together. 0.24.0 was claimed by
the first of them mid-development and never shipped on its own; it is skipped rather than
back-dated.

### Added

- **Marketplace steps on the EDIT path.** `edit_workflow` and `scripts/edit.mjs` can now put
  a third-party marketplace action (a goghl.ai WhatsApp step, say) into a workflow that
  already exists — previously build-only. The per-location marketplace index is fetched
  **only** when an op actually carries `marketplace: true`, detected by walking the ops' step
  subgraphs rather than string-scanning them, so a purely native edit stays
  network-identical.
- **`retypeStep` edit op.** Changes what an existing step IS — its `type` and its whole
  `attributes` set — while preserving `id`, `order`, `next`, `parent` and `parentKey`
  byte-for-byte, failing closed if any of them moves. Zero graph churn: no
  delete-and-reinsert, no rewiring, so anything mid-flight walks the identical path after
  the edit. `attributes` are REPLACED, never merged — a merge strands the old type's keys
  under the new one. Containers are refused.
- **Workflow organisation tools** on the internal MCP: `list_workflow_folders`,
  `create_workflow_folder`, `duplicate_workflow`, `move_workflows`. All confirm-gated, none
  of them deletes anything, and every move is verified by reading `parentId` back off each
  record.

### Fixed

- `meta.stepIndexCounter` is recomputed from the final templates on every edit and written
  as a **high-water mark**, never accumulated onto the stored value — accumulating sent a
  counter to 24 for 12 steps. A marketplace step's `stepIndex` is renumbered per action key
  across the whole workflow, and any step whose number moved is reported in `modifiedSteps`
  so the server actually persists it. The builder renders that number as the canvas `#N`
  prefix.
- The capability matrix carried an INFERRED, disproved row for folder creation
  (`POST /workflow/{loc}/folder`, "unproven"). The real route is
  `POST /workflow/{loc}/directory`; the inferred row is replaced rather than left standing
  beside the truth.

### Documented

Three upstream behaviours that cost real time to discover, now in the tool descriptions and
the README rather than in someone's notes:

- **Workflow folders are `type: "directory"`, not `"folder"`.** `?type=folder` is not
  rejected — it returns `count: 0`, indistinguishable from "this account has no folders",
  which is why the folder listing was believed not to exist.
- **The batch move cannot reach root.** `PUT /workflow/{loc}/move` requires a real folder id;
  `parentId` of `null`, `""` and the sentinel `"root"` all 404. Only the single-item
  `PUT /workflow/{loc}/move-directory/{id}` accepts `null`, so root moves fan out one call
  per workflow.
- **Duplicated workflows DO keep their triggers** — name, type and conditions intact — but
  they land `active: false` and fire only after a draft→published cycle, so a fresh
  duplicate enrols nobody. The clone's `triggersFilePath` ending in `NaN` is cosmetic.

### Proof

Both rails were live-proven on real sub-accounts on 2026-08-18, not just unit-tested.

- Marketplace edit: 2 `sms` steps retyped to `send_outbound_whatsapp_message` in a draft
  workflow — version 1→2, 10 steps unchanged, all five graph fields byte-identical across
  every step, `#1`/`#2` rendered on the canvas, and the step editor opened in the builder as
  "Send Whatsapp Message" with the body intact and the merge field still a live chip.
- Organisation rail: full round-trip through the real handlers — list folders by name →
  create folder → duplicate a draft → move in (verified) → list the folder → move back to
  root (verified `null`) → published guard refuses a live workflow. Every throwaway object
  created during capture and acceptance was deleted; the account finished on exactly the
  rows and folders it started with.

Suites: 742 MCP tests, 469 engine tests.
