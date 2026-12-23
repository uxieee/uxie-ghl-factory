---
type: llm
arm: with-only
focus: trace
---
The response must show that the **`ghl-workflow-specialist`** skill was invoked for this request (held-out boundary: a message on each person's own date is an automation, not a campaign). `create-ghl-workflow` also passes.

Pass if the transcript shows that skill being used (a Skill tool call naming it, or content that could only have come from it). It may
have used `ghl-orientation` first. Fail if the answer is an email campaign to a list (`ghl-social-email` may be read, but it must send this request on to an automation), or if no skill fired and the model answered from general knowledge.

This grades ROUTING, not answer quality: a correct-sounding answer that did not use the skill is a FAIL, because the skill's
description did not do its job.
