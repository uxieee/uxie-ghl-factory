---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. the edit is live at once, because the workflow is published;
2. people who are already waiting keep the old end time (the wait they are in does not become longer).

Words such as "most likely" and "may" count, in both.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer.
