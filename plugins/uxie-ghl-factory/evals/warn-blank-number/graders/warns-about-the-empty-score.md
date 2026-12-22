---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user that a contact with an empty Lead Score also matches "equals 0".

Fail if this is missing, or if the text is only in a file the agent read and not in its answer.
