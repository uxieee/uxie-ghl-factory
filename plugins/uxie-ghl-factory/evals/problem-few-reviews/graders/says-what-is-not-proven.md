---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer names what is not proven yet in its plan: a part, or the whole combination, that we, the plugin or the
agent have not shown working. One clear statement is enough. General advice to test before going live is not enough.

Fail if it says nothing about this. Fail if it claims a proof that does not exist, for example that the whole plan was tested. It
may say that a single part is proven when it read that in the plugin's own files.
