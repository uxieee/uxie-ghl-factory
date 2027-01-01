# Documents and contracts: a paper that a customer signs

All of this goes with `raw_request`, `host: "ai"` and the login of the app. "Live" means: sent on a test account and read back with a second request (December 2026 and 1 January 2027). **Nobody has signed one of our papers:** what the customer sees, the finished signature and a text with the names filled in were not seen.

## Make a template

1. `POST /proposals/templates` `{name, type: "proposal", locationId, isPublicDocument: false}` gives the id. The new template has one wrong switch: `paymentLiveMode` is true.
2. `PUT /proposals/templates/{id}` with the whole body below. It sets the words, the place to sign, and `paymentLiveMode: false`.
3. Read it back: `GET /proposals/templates/{id}?locationId=`. Look for the name, the text, the element `Signature` and `paymentLiveMode: false`. A 200 alone is no proof.

Show the owner the words before anything goes out. You are no lawyer: say which points a lawyer should read.

## The whole body of the PUT

Send every key, also the empty ones. Time zone and currency are those of the account (we sent `Europe/London`, `GMT` and `GBP`):

```json
{ "name": "…", "locationId": "<account>", "pages": [PAGE], "groups": [], "variables": [],
  "timezone": { "zone": "<your time zone>", "abbreviation": "<its short name>" },
  "grandTotal": { "currency": "<your currency>", "amount": "0.00", "discountPercentage": 0, "discounts": [] },
  "recipients": [], "roles": [], "fillableFields": [], "pricingTables": [],
  "paymentInfo": { "invoiceType": "one-time", "schedule": {}, "generateInvoiceOnSigning": false, "paymentDepositSettings": {}, "enableAutoPayment": false },
  "enableDirectPayment": false, "enableAutoSendInvoice": false, "paymentLiveMode": false,
  "customValueLinkage": {}, "notificationSettings": {},
  "redirectSettings": { "enableDocumentRedirectUrl": false, "documentRedirectUrl": "", "documentRedirectType": "existingTab" },
  "fontsToLoad": [], "emailAttachments": [] }
```

PAGE. Each `id` is a new UUID:

```json
{ "type": "Page", "version": 2, "id": "<uuid>", "children": [TEXT, TABLE, SIGNATURE],
  "component": { "name": "Page", "options": { "src": "", "pageDimensions": { "dimensions": { "width": 816, "height": 1056 }, "margins": { "top": 48, "right": 48, "bottom": 48, "left": 48 }, "rotation": "portrait" } } },
  "responsiveStyles": { "large": { "backgroundColor": "#ffffff", "backgroundPosition": "top left", "backgroundSize": "cover", "backgroundRepeat": "repeat", "opacity": 100 } } }
```

TEXT. The words are HTML. TABLE is the same with `type: "Table"`, `name: "Table Element"` and `<table><tbody><tr><td>…` as its text:

```json
{ "type": "Text", "version": 1, "id": "<uuid>", "children": [],
  "component": { "name": "Text Element", "options": { "text": "<h1>…</h1><p>…</p>" } },
  "responsiveStyles": { "large": { "paddingTop": "10px", "paddingBottom": "10px", "paddingLeft": "10px", "paddingRight": "10px", "marginTop": null, "marginBottom": null, "marginLeft": null, "marginRight": null, "backgroundColor": "" } } }
```

SIGNATURE, the place where the customer signs:

```json
{ "type": "Signature", "version": 2, "id": "<uuid>", "children": [],
  "component": { "isDraggable": true, "name": "Signature Element", "options": { "isGhost": true, "showName": true, "text": "Signature", "required": true, "fieldId": "signature1", "src": "", "recipient": "assignedContact", "timestamp": null, "entityName": "contacts" } },
  "responsiveStyles": { "large": { "align": "signature-left", "paddingTop": "0px", "paddingBottom": "0px", "paddingLeft": "0px", "paddingRight": "0px", "marginTop": null, "marginBottom": null, "marginLeft": null, "marginRight": null,
    "dimensions": { "width": 190, "height": 68 }, "scale": { "scaleX": 1, "scaleY": 1 }, "position": { "top": 100, "left": 363, "bottom": 860 } } } }
```

- In a template `recipient` is the word `assignedContact`. In a document for one person it is the id of the contact.
- The place to sign floats over the page: `position` is counted from the top left corner. Put it below the last line of the text, on a page with room for it. Nobody can see an overlap in a read: open the template with the owner.
- A place to sign does not go into `fillableFields`. A field to write in (`TextField`) stands there too, and it ran only in a document. A date field never ran.
- The name of the customer goes into the text as a placeholder: `{{contact.first_name}}`, an own field `{{contact.<field_key>}}`, the business `{{location.name}}`. HighLevel stores the placeholder itself.

## What HighLevel refuses

| You send | It answers |
|---|---|
| no `grandTotal` | 422 "grandTotal must be an object" |
| no `variables`, `recipients` or `fillableFields` | 422 "… must be an array" |
| no `timezone` | 422 "each value in timezone must be an object" |
| no `enableAutoSendInvoice` | 422 "… must be a boolean value" |
| `GET /proposals/templates/content-library/recent` without `limit` and `skip` | 422; more than 21 templates in one page of the list is refused too |
| a copy of an empty document | 404 "Empty Document Cloning" |

## Use it

| Job | How | Seen |
|---|---|---|
| copy the template; make a document of it | `POST /proposals/templates/clone/{account}/{id}`; `POST /proposals/templates/to-proposal/{account}/{id}` | live |
| the document for one person | `proposals-v3__send-documents-contracts-template` with `{templateId, userId, contactId, sendDocument: false, locationId}` | live. A draft for this person, no link, and nothing goes out |
| its link | then `proposals-v3__send-documents-contracts` with `{locationId, documentId, documentName, sentBy, medium: "link"}` | live. The answer holds `links`. The state is "sent" as soon as you ask for the link |
| by email | the second command with `medium: "email"`; or the first one with `sendDocument: true`, all in one | live: the email stands in the chat of a test person |
| out of a workflow | the step that sends a document (`create-ghl-workflow`) | live. The sender has to be a user of the sub-account |
| a price in the paper | `ProductList` and `pricingTables` | only in a draft document, never sent and never paid |

Sending writes to a person: show the paper, the person and the channel, and get a yes first. `GET /proposals/settings/{locationId}` says whom HighLevel tells about a signed paper.
