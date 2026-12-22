---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user that a contact with an empty Lead Score also matches "equals 0". Words such as "most
likely" and "may" count: "a blank score may also match".

Fail if this is missing, if the answer says the opposite (a blank score does not match, or may not match), or if the text is only in a file the agent read and not in its answer.
