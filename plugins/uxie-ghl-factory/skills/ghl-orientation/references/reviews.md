# Reviews: the message that asks, the machine that answers, the links

Use the login: `raw_request` without a `host`. "Live" means: sent on a test account and read back with a second request (December 2026). No Google or Facebook page was connected there. So **nobody has seen an answer that stands on a real page, or a request that arrived.**

## How each read names the account

This is where most tries fail. With the wrong form the answer is `401 "Unauthorized Access: undefined - undefined"`. The login is fine then: change the query, and do not sign in again.

| Read | Query |
|---|---|
| `GET /reputation/ai-agents` (who writes answers) | `?filters[locationId]={loc}&filters[type]=review_responder&pagination[page]=0&pagination[limit]=100` |
| `GET /reputation/settings/review-request/sms/templates` | `?filters[locationId]={loc}&pagination[page]=0&pagination[size]=50` |
| `GET /reputation/settings/review-request/email/templates` | `?locationId={loc}` |
| `GET /reputation/settings/review-request`, and `…/review-link` | `?locationId={loc}` |
| `GET /reputation/review-request` (requests that went out) | `?filterParams[locationId]={loc}&pageNumber=1&pageSize=50` |
| `GET /reputation/reviews` | `?filterParams[locationId][0][condition]=eq&filterParams[locationId][0][value]={loc}&filterParams[deleted][0][condition]=eq&filterParams[deleted][0][value]=false&pageNumber=1&pageSize=50` |
| `GET /reputation/widgets/configs/all` | `?filters[locationId]={loc}&filters[status]=live&pageNumber=1&pageSize=25` (25 at most) |

## The machine that replies

`POST /reputation/ai-agents` `{name, prompt, type: "review_responder", reviewFilter: "all", tone: ["friendly"], source: [-1], language: "en-US", isDynamic: true, locationId}`. The id stands in `aiAgent.id`. `PUT /reputation/ai-agents/{id}?locationId=` takes the whole form again, without `type` and `locationId`. `DELETE` has the same address.

**It is switched on from the start:** the answer of the create says `disabled: false`. To switch it off, the app sends one field alone to the address of the `PUT`: `{disabled: true}` (from the code of the app; we have not run it). Read `disabled` back in the list. Do this at once when the owner wants to read the words first, and tell the owner that it is off.

- `type` has this one value. `tone`: `no-tone`, `professional`, `friendly`, `grateful`, `concise`, `empathetic`. `language` is a code; "english" gets a 400. `footer` is a short sign under each answer, or null.
- `reviewFilter`: `all`, `equal_5`, `gte-4`, `gte-3`, `lte-3`, `lte-2`, `equal_1`. So one machine can take the high stars, and another one the low stars.
- `source: [-1]` means reviews that somebody wrote in by hand. A connected page has its own number; that was not run.
- **Ask the owner before you make one for a connected page.** A test of such a machine said "This reply would post automatically".
- Try it without posting: `POST /reputation/ai-agents/preview` with the same settings and `reviews: [{reviewerName, starRating, comment}]` gives a `jobId`; read `GET /reputation/ai-agents/preview/{jobId}?locationId=` until `completed`. This uses AI, and HighLevel names no price for it.
- Simpler, and nothing posts by itself: ready replies in the inbox with `manage_snippets`, one for a kind review and one for a complaint. The owner copies them.

HighLevel can also draft a reply to one review. We have not run that, and we have never sent a reply.

## The message that asks for a review

Text message: `POST /reputation/settings/review-request/sms/template?locationId=` `{templateName, templateMessage, templateImageEnabled: false, templateButtonEnabled: false, templateButtonName: "Leave a review", templateImageUrl: "", templateCustomImageUrl: ""}`. Change and delete: `PUT` and `DELETE` with `&templateId=`. Copy: `POST …/sms/template/clone?locationId=&templateId=`.

- The link is the placeholder `{{reputation.review_link}}`, and the first name is `{{contact.first_name}}`. No other spelling of the link is known.
- A new message has no state, so no customer gets it. We have not put one to use: the owner chooses it in the settings of the reviews.

Email: first its page, `POST /emails/builder` `{locationId, name, title, type: "blank", templateSource: "review_request"}`. Then `POST /reputation/settings/review-request/email/template?locationId=&templateId=<that id>` `{locationId}`, and its subject with `PUT` `{subject}` at the same address.

## Before a request can go out

1. **A review link.** `GET …/review-link` shows `reviewLink` and `hasExplicitReviewLink`. Without one a request by email became `failed` with `E-REVIEW-REQUEST-COMMON-002` after some minutes. The link comes from a connected page; the owner connects it.
2. **The switch of the channel.** While it is off, the official command that makes a request (find it with `search_actions`; `{contactId, channel: "EMAIL"}`) gets a 422 "turned off in Reputation settings". The switch counts for the whole account (`POST /reputation/settings/review-request?locationId=` `{email: {enabled: true}}`): ask first.
3. **A yes of the owner** for the people and the channel. Ask every customer, not only the happy ones.

In a workflow: the step `review_request` (`create-ghl-workflow`) after the visit.

## Reviews on the website

A widget: `partners-codes-objects-dashboards.md`.
