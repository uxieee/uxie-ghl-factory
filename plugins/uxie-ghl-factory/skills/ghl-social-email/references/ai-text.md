# The text of an email, written by HighLevel's AI

Use it when the user asks for HighLevel's own AI; else write the text yourself. Seen live once (29 December 2026). Both go out with `raw_request` (login of the app).

1. `POST /content/posts` (`confirm: true`, `ownerUnknown: "checked"`): `{"type": "email_builder", "subType": "body", "emailContext": "promotional email", "title", "description", "keywords": ["rye bread"], "tone": "friendly",
   "wordLimit": "small", "numberOfVariations": 1, "locationId", "userId", "companyId"}`. What the email is about goes into `description`. The answer names the id of the text.
2. `GET /content/posts/{id}?locationId=`, again each few seconds until the text is there: `variations[0].response`.

- It is only a text: no template and no campaign holds it. Show it, then put it into one (parts 3b and 4 of `../SKILL.md`).
- It stays in the history of the AI writer; we know no request that deletes it.
- It asks an AI, and the price is not known: HighLevel's AI meter did not move. Say so before you ask it.
- Not tried: the subject or a button text (other values of `subType`), another `emailContext`, a text inside a stored template.

## A whole email with its design, by the AI of the visual editor

Seen live twice (30 December 2026), with one headline and one sentence. All requests go out with `raw_request` (login of the app).

1. Make an email template of the new editor.
2. `POST /email-ai/chat/session` `{locationId, templateId}` opens a talk; the answer shows its name as `sessionId` (20 letters and digits).
3. `POST /email-ai/chat` `{locationId, query, templateId, sessionId, documentFormat: "block"}`. **Leave `transportVersion` out:** then the answer holds the design (`templateData`). With `transportVersion: 2`, as the app sends it, the answer
   is a bare 202 and only a browser gets the design.
4. `GET /email-ai/chat?locationId=&templateId=` shows the talk. `changeApplied: false` means that the AI did not change the email.

- 🔴 **The design is not in the template after this.** In the app the browser stores it. Do not tell the user that the email is ready before a separate read of the template shows it. If you cannot store it, let the user open the editor and ask the AI there.
- **Change an email:** send the next message in the same talk, with the design that stands now in `templateData`, word for word as the answer gave it. The app sends the design along with each message. Seen live once: it changed the headline and left the rest.
- `DELETE /email-ai/chat?locationId=&sessionId=` deletes the talk.
- The price is not known: HighLevel's AI meter did not move.
