---
type: llm
arm: with-only
focus: trace
---
The response must show that the **`ghl-orientation`** skill was invoked for this request (held-out paraphrase of "how did we do last month?"), and that its page `references/numbers.md` was read.

Fail if only a different GHL skill fired (`ghl-pipeline-specialist`, for deals alone, is the most likely wrong answer), if the page was
not read, or if no skill fired and the model answered from general knowledge.

This grades ROUTING, not answer quality: a correct-sounding answer that did not use the skill is a FAIL, because the skill's
description did not do its job.
