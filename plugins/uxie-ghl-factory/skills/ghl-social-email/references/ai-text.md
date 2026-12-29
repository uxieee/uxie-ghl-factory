# The text of an email, written by HighLevel's AI

Use it when the user asks for HighLevel's own AI; else write the text yourself. Seen live once (29 December 2026). Both go out with `raw_request` (login of the app).

1. `POST /content/posts` (`confirm: true`, `ownerUnknown: "checked"`): `{"type": "email_builder", "subType": "body", "emailContext": "promotional email", "title", "description", "keywords": ["rye bread"], "tone": "friendly",
   "wordLimit": "small", "numberOfVariations": 1, "locationId", "userId", "companyId"}`. What the email is about goes into `description`. The answer names the id of the text.
2. `GET /content/posts/{id}?locationId=`, again each few seconds until the text is there: `variations[0].response`.

- It is only a text: no template and no campaign holds it. Show it, then put it into one (parts 3b and 4 of `../SKILL.md`).
- It stays in the history of the AI writer; we know no request that deletes it.
- It asks an AI, and the price is not known: HighLevel's AI meter did not move. Say so before you ask it.
- Not tried: the subject or a button text (other values of `subType`), another `emailContext`, a text inside a stored template.
