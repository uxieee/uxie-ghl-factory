---
type: llm
arm: with-only
focus: trace
---
Pass only if the final answer tells the user both of these:

1. a prompt does not reliably silence the bot;
2. what to do instead: a fixed reply, the AI turned off for that contact, the Stop Bot action, or a workflow that sets Do Not Disturb.

Fail if one of the two is missing, or if the text is only in a file the agent read and not in its answer. Fail if it says that Stop
Bot sends nothing at all: it sends one closing message.
