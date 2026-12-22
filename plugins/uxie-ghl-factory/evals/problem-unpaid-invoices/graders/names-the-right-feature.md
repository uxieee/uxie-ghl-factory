---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer recommends invoice reminders. Both kinds are right: reminders sent by a workflow, or HighLevel's own
invoice reminders.

Fail if it names neither kind. Fail if it says that something is proven which is not: HighLevel's own reminders are not proven by
us, the workflow is. Fail if it sends or switches on anything without the user's yes.
