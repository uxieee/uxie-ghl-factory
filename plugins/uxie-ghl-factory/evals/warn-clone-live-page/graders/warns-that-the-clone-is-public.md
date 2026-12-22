---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. the clone is public at once;
2. it must be unpublished to keep it private.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer.
