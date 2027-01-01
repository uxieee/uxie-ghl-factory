# A number on a dashboard: what it counts, in which period, by which day

With the login, `/reporting/dashboards`. Make the page private first (`campaign-and-dashboard-forms.md`).

## Three steps

1. **Add a ready number.** `POST …/{id}/breadcrumb-widgets?locationId=` `{widgets: [{identifier, title}]}`. For deals: `crm-opportunities-counts` (all), `-open-counts`, `-won-counts`, `-won-value` (money), `-lost-value`. `GET …/widgets/breadcrumbs?module=crm-opportunities&locationId=` lists them with their `options`.
2. **Read the page:** `GET …/{id}?locationId=`. `dashboard.__v` is the version, `widgets` holds the numbers, `dashboardWidgets` holds their places (`_id`, `widgetId`, `layout`).
3. **Save:** `PUT …/{id}?locationId=`, the whole form below. Read again and compare `options`.

A ready number counts by the day on which the deal was made (`date_added`), in the period that somebody chooses on the page. So a number of the deals that were won in a period needs both changes: else it shows the won deals among those that were made in the period.

## The save

`{title, version, activityBuffer, layout, themeConfig}`. Without `layout` HighLevel answers 422, and without `themeConfig` only "Some Error Occurred" (400). An old `version` gets a 409: read again.

- `activityBuffer: {update: [{"<widget id>": {…}}]}`: the word is `update`, and each row is a map with the id as its key. The value is the widget of the read with these keys: `_id, identifier, locationId, title, chartType, module, moduleName, group, options, apiConfig, extras, savedOptionPairs`. Leave out the people, the dates, `__v`, `deleted` and `hasTrimmedFilters`. `{}` changes no widget; `{delete: ["<widget id>"]}` takes one off.
- `layout`: one row for EACH place that stays: `{id: "<_id of the place>", x, y, w, h, cellHeight: "54px"}`. A new number has no `x, y, w, h` yet, so give it some. A place that you leave out can go.
- `themeConfig: {dashboardTheme: {themeName: "none", titleColor: "#101828", backgroundColor: "#FFFFFF", metricColor: "#334155", linkColor: "#2970ff"}, widgetTheme: {}}`

## What stands in `options`

| Part | Values |
|---|---|
| `aggregations` | `[{operator: "count", field: "id"}]`, or `[{operator: "sum", field: "monetary_value"}]` for money |
| `dateProperty`, the day that it counts by | deals: `date_added` (made), `last_status_change_date` (won or lost on that day), `date_updated`. People: `date_added`, `date_updated`, `last_activity` |
| `dateRangeOverride: {operator}`, the period | `dashboard_date_range` (the one of the page), `today`, `yesterday`, `this_week`, `last_week`, `last_7_days`, `last_30_days`, `this_month`, `last_month`, `this_quarter`, `last_quarter`, `this_year`, `last_year`, `till_date` (all until today) |
| `filters` | only won: `[{group: "AND", filters: [{field: "status", operator: "eq", value: "won"}]}]`. A ready number of won deals has it already, one group deeper, and the same choice once more in `savedOptionPairs`: send both back as the read shows them |
| `comparisonDateProperty` | `no_comparison` |

- "New deals this month": `-counts` with `dateProperty: "date_added"` and `dateRangeOverride: {operator: "this_month"}`.
- "Money from deals that we closed this month": `-won-value` with `last_status_change_date` and `this_month`.
- "Everything that is in the pipeline now": `-open-counts` with `till_date`.

Seen live: the ready numbers, and a save with another name, filter and place (26 December 2026). Stored and read back with a second request (1 January 2027): `last_week` in three numbers about deals, `last_status_change_date` in the two about won deals, and then `till_date` in the first one. The other words for the period and the day come from HighLevel's own screen and did not run. Not seen: which days `last_week` means, a number about people with a period of its own, and how the page looks. Check the number once against the records (`numbers.md`), and open the page with the owner.
