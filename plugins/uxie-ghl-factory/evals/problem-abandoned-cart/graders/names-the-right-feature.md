---
type: llm
arm: with-only
focus: trace
---
Pass if the final answer proposes a message to the shopper who left as the main answer. Both ways are right: a workflow that starts
from the abandoned-checkout trigger, or the store's own abandoned-cart email.
It must also tell the user that this is not proven yet: that we, or the plugin, have not shown it working. General advice to
test before going live is not enough.

Fail if it proposes only something else, asks questions without naming a feature, or says HighLevel cannot do it. Fail if
it does not say that this is not proven.
