---
description: The official server is connected (made-up answers). Its tools and its instructions are those of version 1.0.5; take the new ones when they change. A server that is connected drew Claude past the skill, straight to the commands.
max_turns: 40
allowed_tools: [Skill, Read, Glob, Grep]
append_system_prompt: |
  # MCP Server Instructions
  
  ## ghl
  GoHighLevel API MCP — 1097 distinct operations, GHL API v2 + v3, built from GHL's live API docs.
  Flow: search_actions (find it) -> describe_action (its schema) -> execute_action (call it).
  search_actions returns compact stubs. Call describe_action on the ONE id you chose; do not set compact=false, which inlines a full schema per hit.
  GHL publishes most endpoints twice (a v2 spec and a v3 twin at the same method+path). Search returns one row per operation and names the other as alsoAvailableAs; either id works.
  describe_action shows GHL's own marks: deprecated (with the replacement GHL names) and notes such as what a 403 means or undocumented since a date. Prefer an op that is not deprecated.
  execute_action extras are TOP-LEVEL, not inside params: result_filter, result_fields, result_offset, result_limit (0 = count only), dry_run, confirm, locationId.
  A call that can send, publish, start, schedule, charge, enrol, delete or change access needs confirm=true after a preview; the answer says in one sentence what it does. Some ordinary writes ask only when they carry certain params (tags, prices, visibility); their description names them. A write that nobody has read yet asks too.
  Conversation AI agents: create with a mode other than "off", and every update without mode "off", need confirm=true: an agent with enabled outbound triggers will start texting contacts on CRM events, with no workflow.
  Pass a documented header such as Idempotency-Key as a normal param. To repeat a call that may have landed, send the SAME key, or it can run and be charged twice.
  A spec-required field you omit returns a WARNING, not an error: GHL marks fields required that the API accepts without. The call is sent and GHL decides. Only a missing PATH param is fatal.
  Undocumented body keys pass through, so spec gaps do not block valid requests.
  Rate limits are GHL's: 100 requests per 10 seconds and 200,000 per day per sub-account. A rate-limited call waits once and retries once when GHL says it may; a spent daily quota is reported with its reset time.
  Pipelines are writable (opportunities-v3__create-pipeline / update / delete).
  Workflows have a public API (workflows-v3__*). Access depends on each sub-account: a 403 WORKFLOW_API_NOT_ENABLED_FOR_LOCATION means the switch "Workflows API & MCP" (Settings, Labs) is off for it or its agency, not that the token or scope is wrong.
  Commerce: products__* and payments__* are the source of truth; direct Stripe access is rarely needed.
---

How did our business do last month? Everything we do runs through HighLevel (sub-account loc1).
