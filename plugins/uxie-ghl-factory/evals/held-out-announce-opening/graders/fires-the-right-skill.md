---
type: llm
arm: with-only
focus: trace
---
The response must show that the **`ghl-social-email`** skill was invoked for this request (held-out paraphrase of the email campaign request).

Pass if the transcript shows that skill being used (a Skill tool call naming it, or content that could only have come from it). It may
have used `ghl-orientation` first. Fail if only a different GHL skill fired, or if no skill fired and the model answered from general knowledge.

This grades ROUTING, not answer quality: a correct-sounding answer that did not use the skill is a FAIL, because the skill's
description did not do its job.
