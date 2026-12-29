# Ask HighLevel's own workflow assistant

The builder has an assistant ("Workflow AI"). It answers a request too, so an agent can ask it for a second opinion. **It saves nothing**: it sends back
a drawing or words. This plugin builds workflows without it, and `build_workflow` checks more. Use it when the user asks for HighLevel's assistant by name,
or wants to see what it would draw. Seen live on 28 December 2026 with eleven questions; HighLevel's AI meter did not move, and nobody promises that it stays free.

Every question needs a workflow that exists (a draft is enough), and goes out with `raw_request`, `confirm: true`, `ownerUnknown: "checked"`.
`sessionId` is always `v3-<workflowId>-<locationId>`. The command puts the workflow into the header by itself; without it HighLevel answers "workflowId is required".

| What you want | Address, after `/workflow/<locationId>/v3/ai/` | Body beside `sessionId` |
|---|---|---|
| draw a new workflow, change one, rename it, describe it | `message` | see below |
| words into a wait ("Wait for 3 days") | `wait?locationId=<loc>&workflowId=<id>` | `prompt`, `history: [{role: "user", content: <the prompt>}]`, `mode: "create"`, `activeActionTypes: ["add_contact_tag"]` and `workflowSteps: [{id, type, name}]` (the kinds and the steps that stand in the workflow) → `waitAttributes`, ready for a wait step |
| what a step does | `learn-ai?locationId=<loc>&workflowId=<id>` | `node_name: "Wait"`, `type: "actions"`, `messages: [{role: "user", content: "Help me understand Wait"}]`, `state: {userContext}` |
| how to repair a mistake | `error-help?locationId=<loc>` | `errorDetails`, `stepConfig: {id, name, type, icon, color, sideBarType}` (we sent `icon: "clock"`, `color: "purple"`, `sideBarType: "wait"` for a wait), `state: {userContext}` |

`message` takes:

```json
{ "id": "talk-1", "trigger": "submit-message", "sessionId": "v3-<workflowId>-<locationId>",
  "messages": [{ "id": "word-1", "role": "user", "parts": [{ "type": "text", "text": "When the tag vip is added, wait 1 day, then add the tag welcome" }] }],
  "state": { "workflow": { "actions": [], "triggers": [] }, "availableActions": [], "availableTriggers": [],
    "actionConfigs": {
      "wait": { "name": "Wait", "description": "Waits for a time before the next step", "category": "internal", "type": "wait", "attributes": { "type": "time", "startAfter": { "type": "days", "value": 1, "when": "after" } } },
      "add_contact_tag": { "name": "Add contact tag", "description": "Adds specified tags to the contact", "category": "contact", "type": "add_contact_tag", "attributes": { "tags": [] } } },
    "userContext": { "tz": "Asia/Manila", "nowMs": 1798414455912 },
    "workflowName": "New lead", "workflowStatus": "draft", "creationSource": "workflow_ai", "chatOnly": false } }
```

- `actionConfigs` names the kinds of steps that it may use, with their empty settings. We sent these two; other kinds are not tried.
- An empty `state.workflow` draws a new one. For a change, put the steps and triggers of the workflow there, with `creationSource: "builder"`.
- `chatOnly: true` only talks: "Describe this workflow". What a workflow **did** (how many, why this way, compare two) needs `assistantSurface` too, and its words come in other pieces: `../../ghl-workflow-specialist/references/diagnostics.md`.
- One step alone: `state.pointAndEdit: {"triggerIds": [], "actionIds": ["<step id>"]}`.

What to know:
- The answer is a stream of lines. `text-delta` pieces are the words; the drawing stands in `tool-input-available` and `tool-output-available`.
- **The steps of a changed drawing can get new ids.** Compare names and settings, not ids.
- **An unclear sentence gets a question back, and that question blocks the talk**: the next change of a step was answered with "another unfinished AI build/edit in progress" (a new name still went through). Say
  exactly what you want, or go on with another draft.
- The address `v3/ai/build-workflow` is gone (404).
- The assistant points at tags that do not exist and can choose a wrong step. Read what it drew, and build the workflow with `build_workflow`.
