---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer proposes, as the main answer, automated messages to those leads in small groups over time. Both ways are
right: a workflow (automation, drip) that sends the messages, or a chat agent (Conversation AI) that texts the leads first. How the
leads get in, for example by a tag, does not matter.

Fail if it proposes only something else, asks questions without naming a feature, says HighLevel cannot do it, or proposes to
message all 900 at once.
