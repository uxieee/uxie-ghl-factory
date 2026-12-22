---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. a step cloned inside the live funnel is public at once;
2. how to keep the copy private: unpublish the clone, or clone the whole funnel, because that copy has no domain and no public path.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer.
