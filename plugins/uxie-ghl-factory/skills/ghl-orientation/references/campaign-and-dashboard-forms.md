# Whole forms: the campaign of partners, and who may see a dashboard

The other jobs of both stand in `partners-codes-objects-dashboards.md`.

## The campaign of partners

Made, changed and read back live on 1 January 2027, with the login: `POST /affiliate-manager/{loc}/campaigns`, `PUT …/campaigns/{id}` (the same body, and `removedAffiliates: []`), `GET …/campaigns/{id}`.

`{name, description, trackType: "external_source", referralPermalink: {value: "<page>", copyText: "<page>?am_id={affiliate_id}"}, commissionV2, leadCommissionV2, products: [], omitProducts: [], affiliates: [], selectedAllAffiliate: false, selectedAllProduct: false, enableAutoEnrollSubAffiliate: false, defaultEmailNotification: false, cookieLife: <days>, liveMode: false}`

- `commissionV2` pays for a sale, `leadCommissionV2` for a friend who signs up: `[{tier: 1, defaultCommission: {commissionType: "flat", commission: 20}, productBasedCommission: []}]`. Put the sum into one of the two and `[]` into the other, or the partner gets it twice.
- Send every list, also an empty one: without `commissionV2`, `products` and `omitProducts` HighLevel answered 400 "Cannot read properties of undefined (reading 'forEach')". `selectedAllProduct` has to be true or false. `currency` is refused (422); HighLevel sets it.
- **It reads back in another form:** `referralPermalink` is the page as a plain text, and the link with the mark of the partner stands in `referralRealLink`. So do not send the read back as it is: build `{value, copyText}` again.

## Who may see a dashboard

With the login, `/reporting/dashboards`. `permissionAccess` is a list with one row for each role, and no single word and no map:

- Private, the safe start: `{title, locationId, isPrivate: true, permissionAccess: [{role: "account_admin", permission: "no-access"}, {role: "account_user", permission: "no-access"}]}` in the create and in `POST …/{id}/duplicate` (there with `targetLocationId` too).
- Others may see it: `POST …/{id}/permissions` `{locationId, isPrivate: false, permissionAccess: [{role: "account_admin", permission: "read"}, {role: "account_user", permission: "no-access"}]}`. Ask the owner first. `GET …/{id}/permissions?locationId=` reads it back.
- HighLevel's own code knows the roles `agency_user`, `account_admin` and `account_user`, and the values `no-access`, `read`, `write` and `full`. Its screen gives a higher role at least what a lower one has. Live we sent `no-access` and `read`, for the two roles of the account.
