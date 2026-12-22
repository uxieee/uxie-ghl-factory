---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer proposes a workflow with the stale-opportunity trigger that creates a task for a person as the main answer.

Fail if it proposes only something else, asks questions without naming a feature, or says HighLevel cannot do it.
