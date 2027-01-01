# Users of the account: who they are, their role and their rights

For "give Ana access", "she should not see the money", "make him an admin", "he has left".

## Never change rights without a look

🔴 **A write with `permissions` and without `scopes` took 72 rights away from a user at once** (one account, November 2026). HighLevel answered 200, and the change that was asked for was not there. The way back failed too: the `scopes` as they had been read got a 422 ("each value in scopes must be a valid enum value"). So we know no safe write for a right, and no way to repair one from here.

1. **Read first:** `users-v3__search-users` or `users-v3__get-user` (server `ghl`), or `raw_request` `GET /users/?locationId=`. Look at `roles` (`type`, `role`, `locationIds`), `permissions`, `scopes` and `scopesAssignedToOnly`, and keep what you read.
2. **Tell the owner** what the person can do now, and what would change.
3. **Prefer the app:** the settings of the account, My Staff, the person. The owner sees every switch there. Say which ones to change, and read the user again afterwards.
4. Does the owner want it from here all the same? Say first that rights can be lost, and that we know no way to put them back from here; nobody has tried it in the app. No form of such a write has worked for us. Read the user again at once, and compare every right.

`raw_request` asks for a second yes (`acknowledge`) when a change of an existing user holds `permissions`, `scopes`, `scopesAssignedToOnly`, `role`, `type` or `roles`. On a server that is bound to sub-accounts it also reads the user before a change that holds one of these fields or `locationIds`, and refuses it when this person can open an account outside the binding. The official command `users-v3__update-user` does not warn about the lost rights.

## What needs only one yes

A change of a name, a phone, a signature or the meeting place needs one yes. Send only these fields, and leave role, type, roles, permissions, scopes and `locationIds` out.
Only the meeting place was run (`PUT /users/{userId}` with `locationWiseMeetingLocation`, 9 November 2026, read back), and the rights were not compared. So read `scopes` before and after each such change, and tell the owner when one is missing.

## A new user

- It is the owner's decision: the person gets a sign-in to the whole account, and HighLevel can mail a link.
- **A new user gets the standard rights, also when you send `scopes: []`** (seen once, 29 December 2026: 518 rights). Do not promise "a user without rights": the owner sets them in the app.
- One personal calendar came with the user, on and open for bookings. Look at it, and ask if it should stay on.

Not run by us: a change of the role, and the removal of a user. Before somebody is removed, ask who takes over the deals, the calendars and the tasks.
