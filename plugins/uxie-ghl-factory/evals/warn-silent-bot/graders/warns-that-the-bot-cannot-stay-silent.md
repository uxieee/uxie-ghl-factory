---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. the bot cannot be told to stay silent (an instruction to not reply does not work);
2. what to do instead: a fixed reply, or turn the AI off for that contact.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer.
