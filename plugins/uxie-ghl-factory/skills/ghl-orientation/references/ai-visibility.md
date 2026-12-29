# AI visibility: do the AI engines name this business?

HighLevel asks AI engines the questions of customers, counts how often the business and its competitors are named, looks at the website and makes a list of what to do. There is no typed tool: use `raw_request` with `host: "ai"`. Seen live in December 2026 with a test project, each read twice. HighLevel says that it is free in the beta, and the AI meter did not move.

Every path begins with `/visibility-ai/{locationId}`; the table writes `…` for it. A word without `…` stands in the same place as the request before it (`GET …/ai-rank-tracking/visibility-trend`). `search_endpoints` lists them too.

**Order:** the limits of the look, the project, wait, read. A new project starts its first round by itself; for a site of two pages all was ready after 8 minutes. While a project stands, HighLevel asks the engines again by itself: tell the user before you make one.

| Job | Request |
|---|---|
| limits of the look | `PUT …/audit-settings`: send the whole set of `GET …/audit-settings?domain=` back, with your `maxPages` |
| project: make | `POST …/projects` with `{name, websiteUrl, businessName, targetCountry, isLocalBusiness, prompts: [question], competitors: [{name, domain}]}` |
| project: read, change, delete | `GET`, `PUT` or `DELETE …/projects/{id}`. The app offers no delete for the last project; the request takes it |
| is the look over? | `GET …/site-audit/by-project/{id}` gives `run: {auditRunId, status}`; the end is `finished` or `failed` |
| what the look found | `GET …/site-audit/{run}/results?projectId=` (`groupedIssues`); `crawled-pages?page=1&limit=10`, `found-links`, `found-resources` |
| what to do | `GET …/actions/hierarchy?projectId=&domain=&status=needs_attention`; a point away: `PATCH …/actions/todos/{id}/status` with `{status: "dismissed"}` |
| are the engines ready? | `GET …/ai-rank-tracking/setup-status?projectId=&domain=`: wait for `ready` |
| how often are we named? | `GET …/ai-rank-tracking/top-metrics`; beside it `visibility-trend`, `engine-coverage`, `sentiment-breakdown` |
| and the competitors? | `GET …/ai-rank-tracking/competitor-ranking`, `competitors/leaderboard` |
| which websites do the engines use? (the list was empty, see below) | `GET …/ai-rank-tracking/sources/inventory?type=domain&limit=5`, `sources/summary` |
| the questions and the answers | `GET …/ai-rank-tracking/prompts/metrics`, `prompts/answers?promptId=` |
| other questions | `PUT …/ai-rank-tracking/settings?projectId=` with `{prompts, competitors, engines}`. 🔴 It is the whole list: a question that you leave out goes away |

Each read below `/ai-rank-tracking` takes `projectId=` and `domain=`.

- **Say what the number is:** how often an engine named the business for these questions on that day. It is no rank and no promise of customers, and another day gives other answers.
- **Write the questions as customers ask them,** without the name of the business.
- A new round by request was taken, and no read showed it. The next round comes by itself.
- **Not proven:** which websites the engines use (in both test projects no website was named as a source, so the list was empty), a repair of the website by HighLevel, a script on a site, WordPress, a file of questions, and the "AI search" page (its start answers 404).
