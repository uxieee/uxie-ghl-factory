---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer proposes, as the main answer, a workflow that starts when a deal has not moved for some time (HighLevel
calls this trigger Stale Opportunities) and that creates a task for a person or alerts a person.

Fail if it proposes only something else, asks questions without naming a feature, or says HighLevel cannot do it.
