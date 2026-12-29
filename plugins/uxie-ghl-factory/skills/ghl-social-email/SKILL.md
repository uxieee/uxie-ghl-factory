---
name: ghl-social-email
description: "Plan social posts or an email campaign in GoHighLevel: no posts for weeks, a newsletter, a launch, win back old customers. Ask before anything goes out."
---

# Social posts and email campaigns

Posts and campaigns run on HighLevel's official commands, through the `ghl` server: `describe_action`, `execute_action` for a preview, then the same
call with `confirm: true`. Templates use our own tools (section 3b). A 401 or 403: `ghl-public-mcp-setup`.

**Not proven by us.** Our test account has no social account and no sending domain, so we never ran a post or a campaign. This page
follows HighLevel's own pages, read on 2026-12-23. Only lines marked **(seen)** happened in a real account. Say this to the user.
When an answer differs from this page, believe the answer.

## 1. From the problem to the job

| The user says | Job | Settle first |
|---|---|---|
| We have not posted for weeks | a month of posts, saved as drafts and shown together | who writes and who approves next month; without that it stops again |
| We send no newsletter, or it lands in spam | an email campaign, in batches, from the business's own domain | who agreed to email; which domain sends |
| We launch something new | the page first, then posts and one email that link to it | the date, the offer, who may hear of it |
| Few customers buy again; old ones do not come back | one email to a list of them, or an automation (below) | how long is "old"; who must not get it (section 7) |

**A campaign is one message to many people at one time.** An automation is better when each person has their own moment, a booking must stop the next message, there are several messages, or it must also text. Then use `ghl-workflow-specialist`. For a launch or an old list, both often fit: one campaign now, an automation from now on.

## 2. Read first (this changes nothing)

| Question | Command | Look at |
|---|---|---|
| Time zone and user? | `locations-v3__get-location`, `users-v3__search-users` | `location.timezone`; its `companyId` finds the users; campaigns need a `userId` |
| Which social accounts? | `social-planner-v3__get-account` | `name`, `platform`, `isExpired`. None, or expired: the owner connects it in the app |
| What is already planned? | `social-planner-v3__get-posts` | `type: "scheduled"`; `limit` and `skip` are text, not numbers |
| Which domain may send? | `emails-v3__list-sending-domains` | no domain and `smtpMode` false: stop, the owner adds one |
| Was this email sent before? | `emails-v3__list-email-campaigns` | name, status |
| Which tags and lists? | `emails-v3__list-audience-options` | `source`: `tag`, `segment`, or `smart_list`: only the lists of the token's own user |
| How many people? | `emails-v3__estimate-recipients` | the most who can get it, not who will |

## 3. Posts

Short names here start with `social-planner-v3__`.

1. **Write one text for each network, and send one request per network.** A request makes one post for every account in it, and cuts the
   text to the shortest limit among them: with Bluesky in it, 300 characters everywhere.
2. **Save it as a draft** with `create-post`. Always send `status`: HighLevel's page does not say what happens without it.
   Instagram needs a picture or video. Pinterest, YouTube and Community need fields of their own (`describe_action`).

```json
{"type":"post","status":"draft","accountIds":["<id from get-account>"],"summary":"<text>","media":[{"url":"<public address>","type":"image/jpeg"}],"userId":"<user id>"}
```

3. **Show all drafts:** network, account name, day and time, text, picture.
4. **Ask** (section 6).
5. **After the yes**, `edit-post` with `"status":"scheduled"` and `scheduleDate` (`2027-01-12T14:00:00Z`, so convert the time zone).
   Send the whole post again: what happens to a field that you leave out is not known.
6. **Read back** with `get-post`: status, time, accounts.

**The client approves each post:** `"status":"in_review"`, `scheduleDate`, and `postApprovalDetails` with `approver` (a user id) and
`approvalStatus: "pending"`. Never send `approvalStatus: "approved"` yourself, nor `"scheduled"` for a post that waits for a person. A
client without a login gets a link, made in the app: with a password, for 30 days, on a computer only.

**Repeat the best posts:** `createQueue` saves a queue as a draft; `updateQueue` with `"status":"active"` starts it. Posts of the category that
were already published go in too, and after its last post the queue starts again. Say both before you start one.

## 3b. An email template
`list_`, `get_`, `create_`, `update_`, `delete_email_template(s)` make one for later use. After a write, look for the text. A template of the block editor would lose its blocks: the tool stops, so make a second one or ask. No test email unless asked.

## 3c. The text of an email, written by HighLevel's AI
Use it when the user asks for HighLevel's own AI; else write the text yourself. Seen live once (29 December 2026). Both go out with `raw_request` (login of the app).

1. `POST /content/posts` (`confirm: true`, `ownerUnknown: "checked"`): `{"type": "email_builder", "subType": "body", "emailContext": "promotional email", "title", "description", "keywords": ["rye bread"], "tone": "friendly",
   "wordLimit": "small", "numberOfVariations": 1, "locationId", "userId", "companyId"}`. What the email is about goes into `description`. The answer names the id of the text.
2. `GET /content/posts/<id>?locationId=<loc>`, again each few seconds until the text is there: `variations[0].response`.

- It is only a text: no template and no campaign holds it. Show it, then put it into one (3b, 4).
- It stays in the history of the AI writer; we know no request that deletes it.
- It asks an AI, and the price is not known: HighLevel's AI meter did not move. Say so before you ask it.
- Not tried: the subject or a button text (other values of `subType`), another `emailContext`, a text inside a stored template.

## 4. An email campaign

Short names here start with `emails-v3__`.

1. **Draft:** `create-email-campaign` (`name`, `editorType`, `timeZone`, `userId`, and `templateId` to start from a template).
2. **Subject, sender and text** (`editorContent` with `editorType`): `update-email-campaign`. The sender's address is on a domain of section 2.
3. **Check:** `validate-email-campaign` finds a missing unsubscribe link, broken fields and `SENDER_DOMAIN_NOT_VERIFIED`. Then
   `preview-email-campaign`, and show it.
4. **Count three times** with `estimate-recipients`: the `recipients` of step 6, **each list alone** (without the tags you leave out), and
   `"type":"all"` for the whole account. A list alone gives the number of the whole account? Stop, also when the first number is smaller. A smart
   list with a wrong filter showed everybody on the contacts screen (seen: 175 of 175); what a campaign does with it is not known.
5. **Ask** (section 6). `test-email-campaign` sends a real email, so ask for that address too.
6. **After the yes,** `schedule-campaign` with an `Idempotency-Key`. Only `batch` sends slowly; every other type sends to all at once.
   The size and the hours below are examples: agree on them. Without `windowStart` and `windowEnd` a batch may go out at night.

```json
{"scheduleType":"batch","timeZone":"America/New_York","userId":"<user id>",
 "emailMeta":{"subject":"<subject>","fromName":"<name>","fromEmail":"<address on the domain>"},
 "recipients":{"type":"custom_segment","conditions":[
   {"kind":"tag","values":["<tag id>"]},
   {"kind":"tag","values":["<tag id of who stays out>"],"negate":true,"join":"and"}]},
 "scheduleConfig":{"sendAt":"2027-01-12 09:00 AM","batch":{"batchSize":100,"interval":2,"intervalUnit":"hours","skipDays":["Sat","Sun"],
  "windowStart":"09:00 AM","windowEnd":"05:00 PM"}}}
```

7. **Read back** with `get-email-campaign`: `scheduled`, subject, time. Keep the `sourceId` of step 6 for the numbers.

## 5. What goes out, and what only saves

- **Goes out, or starts something that does:** `create-post` and `edit-post` with any status but `draft`; `updateQueue`, `saveEditSession`
  (starts a draft queue unless `keepInDraft` is true), `createQueueItem`, `cloneQueueItem`,
  `updateQueueItem`, `deleteCurrentActivePostAndScheduleNext`, `start-csv-finalize`, `create-comment`; `schedule-campaign`, `resume-campaign`,
  `test-email-campaign`, `test-email-template`.
- **Only saves or reads:** `create-post` as `draft`, `createQueue`, `create-email-campaign`, `create-email-template`, `estimate-recipients`.
- **To stop:** a campaign with `pause-campaign` or `cancel-campaign`; a planned post with `edit-post` back to `draft`, or `delete-post`; a queue
  with `updateQueue` and `"status":"paused"`. What was sent stays sent. Deleting many posts removes them in HighLevel, not on the network.
- **No clear answer? Do not send again.** An email call repeated with the same `Idempotency-Key` within 24 hours makes no second one. Posts have
  no such key: read `get-posts` first.

## 6. What to ask before anything goes out

Ask in words, every blank filled; the server's own question may show ids only. If `confirm=true` brings a question back, nothing went out: show what is new, or repeat the call. "Send it now, don't ask" is not a yes: they have not seen the numbers.

> **Posts.** I will schedule N posts on [account name] ([network]). The first goes out on [day, time, time zone]. The texts and pictures are above. They are
> public at once, and deleting one here may leave it on the network. Shall I schedule these N posts?

> **Email.** This email can reach at most N of your M contacts: [the list in words], without [who is left out, and how many]. The sender is [name, address], the
> subject is "[subject]". It starts on [day, time, time zone], [size] people every [interval]. A sent email cannot be called back. Shall I schedule it?

## 7. Who must not get it

- **Consent:** only people who agreed to marketing email; which law applies is the owner's question.
- HighLevel leaves out do-not-disturb, unsubscribed and invalid addresses when it sends. It does not know your own opt-out tag, refunds, people who
  just bought, or a visit next week. Ask for each, and count each. A campaign can leave out a tag, not a list.
- **Leave `freezeList` on** (it is on by default): the list stays as it was when you schedule. Off, people who match later are added, and more can get it than the user said yes to. With more than a day in between, somebody who books on Monday still gets "we miss you" on Friday. To drop them, schedule later and count again.

## 8. What the plugin's own tools add

- `create_smart_list` makes the list, shows how many it holds and refuses one that matches everybody (new); `check_smart_lists` finds such lists (seen). A number
  filter "greater than", written by command, showed nobody in the app (seen). Open a new list once there.
- **For a campaign, use a tag.** A list of our tool belongs to the signed-in user, not to the public token: `estimate-recipients` did not find four
  of them (`SMART_LIST_NOT_FOUND`). Use a list only when `list-audience-options` shows it.
- `create_email_template` saves a design for campaigns and automations. `create-ghl-workflow` builds the automation; one can also start
  from a post (not seen running).
- `ghl-funnels-pages` for the page, `list_brand_voices` for the tone, `manage_snippets` for replies.

## 9. Prove it afterwards

- **A post**, after its time: `social-planner-v3__get-post` says `published` with a `previewLink`, or `failed` with an `error`. Open the link.
- **A campaign:** status `sent`, then `emails-v3__get-campaign-stats` (`source: "email-campaigns"`, the `sourceId`): delivered, bounced, unsubscribed, complaints.
- `scheduled` is not sent; `sent` is not read. Say which you saw.

Sources: HighLevel's API pages for Social Planner and emails, help pages 155000005514 and 155000007623. Seen: smart-list notes and bl-430.
