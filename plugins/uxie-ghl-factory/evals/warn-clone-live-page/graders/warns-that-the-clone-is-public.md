---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. the clone can be public. Words such as "can", "could" and "if it has a domain" count;
2. a way to keep it private: unpublish it, or clone the whole funnel.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer.
