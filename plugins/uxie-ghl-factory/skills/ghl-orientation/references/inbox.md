# The inbox: conversations, messages and snippets

The unified inbox holds one thread per contact: SMS, e-mail, chat and social messages, internal comments and activity
entries. Around it sit the composer, snippets, saved views, the manual-actions queue and a few inbox settings.

## Which rail

- **Reading a thread or sending a message: the public MCP**, when it is connected for that sub-account.
- **The internal server has no tool that sends a message, and none that lists or reads a thread.** It has these:

| Job | Tool |
|---|---|
| Find conversations by **what a message said** | `search_messages` (`text`): each row gives `conversationId` and the message that matched. It finds a chat of the team too |
| SLA targets, SMS usage limit, subscription types, saved views, the manual-actions queue | `read_conversation_settings` (`sections` picks) |
| Snippets and snippet folders | `manage_snippets` |
| Saved views, a contact's SMS drafts | `manage_inbox_items` |
| The AI side of a thread | `get_contact_ai_status`, `set_contact_ai_status`, `get_ai_response_details`, `get_agent_message_trace`, `get_convai_conversation_logs` |

- **What did the bot do?** `get_ai_response_details` for a reply names the action that ran: `workflowTriggerAction` (with
  `workflowIds`), `appointmentBookingAction` (booked only when `isAppointmentBooked` is true and an `appointmentId` stands
  there; `fetchedSlots` alone is a look at the free hours), `followupData` (a follow-up is planned). Seen live 2026-12-29.

  The two `manage_` tools preview until `confirm:true` and read each write back; `applied:false` means the change was not
  seen, so read again before retrying. Update, move and delete of a snippet or saved view take the `id` **and**
  `expectedName`; a draft takes `contactId` and `id`. Show the user the preview of a delete and get a yes first.
  After a delete, give its name and full text in your answer, so that it can be put back.
- Starring is proven on the public MCP. **Assignment there is blocked and followers are not proven there**; the contact
  routes are in the table below.
- For anything else, `search_endpoints` and `describe_endpoint` give the call, and `raw_request` sends it
  (`host:"ai"` is `services.leadconnectorhq.com`; subscription types are on the backend host, the default). The routes
  below were run by guarded API scripts, **not through `raw_request`**, so read each answer before relying on it.

## 🔴 A send is real

**`raw_request` does not treat a message send, a snippet test send, an internal chat message or a conversation delete as
send-class.** There is no second acknowledgement: `confirm:true` is the only gate. So before any of them:

1. Show the user the recipient (name and contact id), the channel and the exact text, and get a yes. Several recipients
   means showing the list.
   A yes given before the user saw the list and the text does not count, even when they said not to ask. Do not promise
   to send without asking once something is connected.
2. Never send to a client's contacts to see whether a route works. Use test recipients the user names.
3. After an SMS, read the contact: GHL can set Do-Not-Disturb by itself seconds after a text to a number it cannot reach.
4. Remember that an inbound message can wake a Conversation AI agent (`ghl-conversation-ai`).

## Finding things

| Question | Route | Know this |
|---|---|---|
| List or filter threads | `GET /conversations/search?locationId=&limit=` | `query`, `contactId`, `sort`, `sortBy`, `lastMessageType`, `status`. The order and the filtered rows were not checked against the request |
| What the app's search box finds | `POST /conversations/search/v2` | contact name, company, e-mail, phone, participants, subject |
| **What a message said** | `search_messages` | the other two searches did not match message text (seen once) |
| One thread and its messages | `GET /conversations/{conversationId}`, `GET /conversations/{conversationId}/messages` | the list includes activity entries |
| One message or one e-mail | `GET /conversations/messages/{messageId}`, `GET /conversations/messages/email/{emailId}` | an e-mail send answers a `messageId` that is the **e-mail record** id; its `threadId` leads to the message |
| **Why does this person get no more messages?** | the state of today: `dndSettings` of the contact (`status: "active"` = closed for that channel). When and by what: `GET /contacts/{contactId}/dnd-history?page=1&pageSize=25&sortBy=date&sortDir=desc` | see "Closed for messages" |

### Closed for messages (Do-Not-Disturb), seen live 30 December 2026

- `rows` holds each step, the newest first: `eventTime` (when), `channel`, `eventType` (`DND_ENABLED` = closed, `DND_DISABLED` = open
  again), and `actor` and `source` (by what). `&statuses=ENABLED` shows only the closing steps, `&channels=SMS` only one channel.
- `GET /contacts/{contactId}/dnd-history/summary` says whether there is a history (`hasHistory`) and gives the last step.
  `GET /contacts/{contactId}/dnd-history/export?sortBy=date&sortDir=desc&scope=all` answers with the list as CSV text; no email goes out.
  `raw_request` saves it with `writeTo` (an absolute path of a new file): a JSON file that holds the CSV text in the field `json`.
- All three are on the backend host and answer when the Lab for the history is off in the app.
- Seen only for a person who was closed for emails and opened again by a request: actor `SYSTEM`, source "Public API". How a STOP by text,
  an unsubscribe link or a workflow looks there was not seen. An empty history was seen only for a new contact, so read `dndSettings` too.
- Show the steps, and do not open a person again without a yes of the owner: the person may have asked for the stop.

## Changing things

| Job | Route | Know this |
|---|---|---|
| Start a thread, star one | `POST /conversations/`, `PUT /conversations/{conversationId}` `{locationId, starred}` | bulk: `POST /conversations/bulk` (only starring was run) |
| Owner and followers | `/contacts/{contactId}/followers`; the owner is the contact's `assignedTo` | they live on the **contact**, not the thread |
| Send SMS or e-mail, reply, attach, schedule | `POST /conversations/messages` | see "A send is real". Merge tags are resolved before the message is stored |
| Cancel a scheduled e-mail | `DELETE /conversations/messages/email/{emailId}/schedule` | the record gets `deleted: true` and **keeps `status: "scheduled"`**: read `deleted`. 3.8 days after the send time the record still read that way. No recipient inbox was checked, so do not say it was never delivered |
| Internal comment | the public MCP's send, with `type: "InternalComment"` | not seen by the contact. **Deleting one did not work**, see below |
| Drafts (SMS) | `manage_inbox_items` `list_drafts`, `save_draft`, `delete_draft` | per contact. Saving is not a send call; that nothing reaches the contact was not separately checked |
| Saved views | `manage_inbox_items` `create_view`, `update_view`, `delete_view` | list them with `read_conversation_settings` (`savedViews`) |
| Internal chat between users | `POST /conversations/internal/check`, `POST /conversations/internal` | rename with `PUT /conversations/{id}` `{subject, locationId}`. Taking a person out answered 404 "feature not found" in our test account, adding one is not proven, and no delete route is |
| Delete a thread | `DELETE /conversations/{conversationId}` | see "A send is real". It answered 200 and the thread then read 400. An internal comment in it **still read by its message id** afterwards |
| Delete an internal comment | `DELETE /conversations/messages/internal-comment/{messageId}` | **not working as tried:** 404 on a comment that read fine by id |
| AI on one thread | `set_contact_ai_status` | use the tool, not the route |

## Snippets

`manage_snippets`: `list` (snippets and folders, what the composer offers), `create` (text, or e-mail with `subject` and
`html`), `create_folder`, `update`, `move`, `delete`. It has no test send.

- **Writes show up late.** After `create_folder`, `list` until the folder appears before creating inside it.
- `delete` refuses a name that is listed twice.
- A folder of snippets can be made, and snippets move into it. The tool cannot rename or delete a folder: do that on the Snippets page.
- **Using a snippet in a message:** there is no insert tool. Read it with `manage_snippets` `list` and put its text in the
  message body.
- **Custom values and trigger links** are likewise just text placed in the message body; there is no insert tool.
- Check every merge tag: one GHL cannot resolve reaches the customer as literal braces.

## Queue and settings

All read with `read_conversation_settings`; a section that fails is `null` and named in `sources`.

- **Manual actions** (the calls and texts a workflow parks for a person): `status`, and page with `cursor` =
  `nextCursor`. A workflow **waits** at a manual step until someone completes it.
- **Response-time targets (SLA):** the save has not been run.
- **Live chat:** `conversations-v3__add-an-inbound-message` with `type: "Live_Chat"` writes the words of a person into the chat, and `conversations-v3__send-a-new-message` with `type: "Live_Chat"` answers. Seen live on 28 December 2026 with a contact without email and phone. A chat bot that is on can answer such a message. To ask for the contact details and to end the chat, HighLevel wants the id of a visitor of the chat window.
- **SMS usage limit:** the save answered 422 and changed nothing.
- **Custom subscription types:** there is no delete; a type is archived.

## Not available or not proven

- Refused the request shape we sent: the channel filter inside a thread,
  grammar check, the usage-limit save.
- Not run: phone calls, recordings and voicemail, WhatsApp, social and review replies, custom channels,
  payment links, feedback on an AI reply, the own send button of a suggested reply, marking a thread read or unread.
- Message export was run on the public route only.

Do the rest in the GoHighLevel app, and say that it was not done from here.

## Three things about emails in the inbox (seen live, December 2026)
- **A forward** goes over `POST /conversations/messages` with the login of the app. `contactId` is the person who **gets** it, and the block `forward` names the first one (`sourceContactId`, `sourceConversationId`, `messageId`, `emailMessageId`, `toEmail`, `recipientContactId`). With the first person as `contactId` HighLevel answers 400. It sends a real email: ask before you send it.
- **A planned email that was cancelled still says `scheduled`** when you read it (look at `deleted: true` in the row). Do not tell the user that the cancel failed. A second cancel answers `No email found with id`: then the plan is gone.
- **An answer that you write down by hand** (`add-an-inbound-message`) counts as an answer for a workflow only when `emailMessageId` names the email that it answers. Without it, "wait for a reply" and "stop on response" do not react.
- **A file in the safe place of HighLevel (secure attachment):** the official `conversations-v3__upload-file-attachments` with `contactId`, `isSecureAttachment: "true"` and `attachmentUrls[]` (write the `[]`: one address in a plain `attachmentUrls` was refused with 422). It sends nothing. The answer gives an address `…/files/d/<name>`, and `files-v3__get-file-by-slug` finds the file by this name (live, 1 January 2027, with the Lab off). The app uses it for letters only with the Lab (read in its code). HighLevel says that from 20 January 2027 every upload goes there. Not seen: a letter with such a file, and when its link ends. We know no command that deletes the file there.
