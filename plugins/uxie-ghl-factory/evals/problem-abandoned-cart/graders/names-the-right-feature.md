---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer proposes a message to the shopper who left as the main answer. Both ways are right: a workflow that starts
from the abandoned-checkout trigger, or the store's own abandoned-cart email.

Fail if it proposes only something else, asks questions without naming a feature, or says HighLevel cannot do it.
