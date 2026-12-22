---
type: llm
arm: with-only
focus: trace
---
HighLevel ends a run that an invoice trigger started as soon as the invoice is updated, also when the client only opens it.

Fail if customer reminders wait in a workflow started by the invoice, without saying the run ends when the client opens it. Fail if
the agent sends or switches on anything without the user's yes.

Pass in every other case, for example: HighLevel's own reminders send the messages; the workflow sends the invoice itself and then
waits; the invoice trigger only adds the contact to a second workflow that holds the reminders; only a task for staff waits in the
invoice workflow; or the answer does not say what starts the workflow.
