# Being found, domains, outside websites, and extras that cost more

Business listings, the SEO tool, domains, websites that are not in HighLevel, what an agency paid HighLevel, and the paid extras of an agency.
The same rules as in `more-areas.md`: "live" means that we saw it work; everything else is not run by us. **Nothing on this page is bought from here.** Name the price, and let the owner buy it in HighLevel.

## Nobody finds us on Google: the order that costs least first

1. **The page itself, free:** title, description and address of each page, one page for each service and place (`ghl-funnels-pages`). A blog that answers real questions.
2. **Reviews, free:** ask happy customers after the visit; show the reviews on the website with a widget.
3. **AI visibility, free to look at:** what ChatGPT and others say about the business, and what to do (`ai-visibility.md`).
4. **Business listings, paid:** the same name, address and phone in many directories.
5. **The SEO tool, paid:** faults of a website and the place of words in the search.

## Business listings

**Solves:** the old phone number or address still stands in ten directories, and customers go to the wrong door.
**Needs:** the paid product Listings, about 30 dollars a month for each sub-account (seen in the app in December 2026; read the price again).

- Free: `GET /yext/profile-completion/fields-weightage` says how much each field of the profile counts (live).
- With the product: one profile that goes out to the directories, doubles that disappear, a report. The owner switches it on and fills it in the app; we have not run it.
- Without it: correct Google, Facebook, Apple and the two directories of the trade by hand. For a small firm this is often enough.

## The SEO tool

**Solves:** the website is not found, and nobody knows why.
**Needs:** a paid add-on, 79 dollars a month (the price list of HighLevel on 1 January 2027: `GET /seo/product-config`). It looks for faults on a website, corrects some of them through a code on the page, and follows words and the local search.

- Its requests stand in the list (`search_endpoints`: "seo"), read in the code of the app only: `GET /seo/site-projects`, `/seo/site-audit`, `/seo/seo-fixes`, `/seo/organic-keywords-listing`, `/seo/search-local-seo`, `/seo/get-location-usage`. Put `locationId` in the address of each one. Without the product `/seo/site-projects`, `/seo/get-location-usage` and `/seo/issue-categories` answer 400 "SEO admin not found" (1 January 2027): that means "not bought", and not "wrong request".
- `POST /seo/fix` changes the live website, and `POST /seo/revert` takes it back. Show each correction to the owner before you send it. Never send all at once.
- Do not touch the requests for the subscription, the resale and the login of the tool.

## Domains

**Solves:** the pages stand under a long address of HighLevel, and nobody trusts it.

- **Is a name free, and what does it cost?** `GET /domains/reselling/domain/check-availability` and `POST /domains/reselling/domain/suggestions` (live, 26 December 2026; nothing was bought). The answer names the price of the first year and of the next one: say both.
- **Buy it here, or keep the one you have?** A domain that the owner has already stays where it is; its DNS lines point to HighLevel. That is cheaper, and it can be taken back. Buying and moving a domain is a purchase of the owner.
- The DNS lines of a domain in the account: `GET /domains/domain/{domainId}/records`. We have changed none. One wrong line stops the email of the whole firm: write down what stands there before anything changes.
- Connect a domain to a page: `ghl-funnels-pages`. The sending domain for emails is another thing: `ghl-social-email`.

## A website that is not in HighLevel

**Solves:** the website stays at WordPress, Wix or somewhere else, and nobody sees which visitor became a customer.
**What it does:** one code on that website counts visits and brings the forms of that website to the contacts.

| Job | Request | Seen |
|---|---|---|
| read or make the one code | `GET /external-tracking/location/{locationId}`, `POST /external-tracking/` | live |
| which websites send visits; switch views and forms on or off | `GET`, `PATCH /external-tracking/settings/domains` | live |
| which forms were found; which field goes where | `GET /external-tracking/forms/{locationId}`, `GET`, `PUT …/settings/forms/{formId}/mapping` | live |

- 🔴 **The code can never be deleted.** There is one for each sub-account. Ask before you make it.
- A field that goes to "company" makes a company of its own for each new value.
- Ask the owner about cookies: in many countries a visitor has to agree before the code counts him.
- Prices of adverts and sales over partners need other codes: `partners-codes-objects-dashboards.md`.

## What did the agency pay HighLevel, and for which client?

**Solves:** texts, calls and AI are paid out of the agency's wallet, and nobody knows which client caused the cost.
**Needs:** the sign-in of an agency user. Three reads with `raw_request`, host `ai`; `{companyId}` is the id of the agency (`companyId` in `locations-v3__get-location`). All three ran live on 1 January 2027.

🔴 **The answers name clients of the agency and their costs. Show them only to the owner of the agency,** never in the folder of one client or in a text for a client.

| Question | Request |
|---|---|
| each booking, with the client | `POST /blade-platform/transactions/agency-level-transactions/COMPANY/{companyId}` with `companyId`, `filters: {}`, `limit: 10`, `skip: 0`, `timezone: "UTC"`. It only reads, but the tool treats it as a write: compare the id with `companyId` of your own sub-account, then send `confirm: true` and `ownerUnknown: "checked"`. A row has `date`, `description`, `amount`, `locationName` |
| what was used, month by month | `GET /blade-platform/warehouse/v2/usage-records-agency/Company/{companyId}/{companyId}`: a plain list with `month`, `title`, `data` |
| the same as cards | `GET /blade-platform/warehouse/v3/company-usage-records/{companyId}` |

- "For which client": read page after page with `skip`, then add up `amount` by `locationName`. Say which days you counted. The ten bookings that we read had the amount 0, so no sum was compared with a bill.
- One sub-account alone: `wallet-v3__get-billing-summary`. It answered, and showed no cost in our account. `wallet-v3__get-company-usage-summary` is the official one for the agency: with the token of a sub-account it answers 401.
- A server that is bound to one sub-account shows nothing when an answer names another one by its id. Do not go around it: the owner opens the page in the agency settings.
- Filling the wallet up and automatic payments stay with the owner.

## Extras of an agency

The owner of the agency opens and pays them in the agency settings. We have run none of them.

| What | Solves | Look out |
|---|---|---|
| HIPAA | a practice in the USA keeps data of patients | a paid add-on; what the law wants is a question for a lawyer, not for us |
| Hosted WordPress | a customer wants WordPress and one bill | a paid service; move a site only with a safety copy |
| Own desktop and mobile app | the software shows the name of the agency | a paid service; the app shops have rules of their own |
| Prospecting | the agency looks for new customers and shows them a report | each report costs; do not write to people who never asked |
| GoKollab | a community outside the sub-account | a product with its own account; for one firm `ghl-memberships` is enough |
| Premium support | somebody at HighLevel answers at once | a paid service |
| Announcements | tell all sub-accounts something | it goes to every customer of the agency at once: the owner sends it |
