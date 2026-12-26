// F5-01 shipped because a tool named a rail the catalogue disagreed with, and nothing compared
// them: list_marketplace_apps declared the AI rail while its capability rows described endpoints
// the catalogue places on the AI host — and the gateway then sent the call to the backend host,
// throwing AI_RAIL_HOST_INVALID on every invocation for fourteen releases.
//
// This test is the comparison that was missing. It is deliberately narrow: it judges only the
// capability rows whose exact METHOD + PATH the catalogue already knows, so it can never invent a
// verdict about an endpoint nobody has documented.
//
// COVERAGE, corrected 2026-09-14: the AI-rail discovery below used to scan each tool's source
// block through a hand-rolled regex capped at 6000 characters per block. That cap silently
// dropped any longer block from the scan entirely — not just list_marketplace_apps's (which sat
// 77 characters over it), but 17 of the file's 83 tool blocks, a fifth of the surface, with the
// test reading green throughout. It now uses `toolBlocks` from scripts/lib/code-deps.mjs, the
// same uncapped block splitter core/proof-deps.mjs relies on, and scans all 83.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { toolBlocks } from '../../../../scripts/lib/code-deps.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const catalogue = JSON.parse(readFileSync(resolve(HERE, '../catalog/internal-endpoints.json'), 'utf8'));

const BACKEND = 'https://backend.leadconnectorhq.com';
const AI_HOST = 'https://services.leadconnectorhq.com';

// A block's prose (design notes, live-proof writeups) routinely explains a rail decision in
// English, and that English can itself contain the literal text "rail:'ai'" while arguing the
// OPPOSITE of what it looks like it says (move_workflows's block does exactly this: "rail:'ai'
// would demand ... this endpoint never needed"). So comments are stripped before the rail test
// ever sees the block — this must judge only code that actually runs, never a description of it.
const stripComments = (block) => block
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter((line) => !/^\s*\/\//.test(line))
  .join('\n');

// Tools whose handler builds its gateway with rail:'ai'. Read from the source rather than
// maintained by hand, so a new AI-rail tool cannot silently escape this check.
const SOURCE = readFileSync(resolve(HERE, '../core/tools.mjs'), 'utf8');
const AI_RAIL_TOOLS = new Set();
for (const [name, block] of toolBlocks(SOURCE)) {
  if (/rail:\s*'ai'/.test(stripComments(block))) AI_RAIL_TOOLS.add(name);
}

// A capability path is a template ({loc}, {wid}); the catalogue uses its own placeholder names.
// Compare SHAPE: every {…} segment collapses to {}.
const shape = (p) => String(p).split('?')[0].replace(/\{[^}]*\}/g, '{}').replace(/\/+$/, '');

test('the AI-rail tool set is discovered, not assumed', () => {
  assert.ok(AI_RAIL_TOOLS.size >= 3, `expected several ai-rail tools, found ${[...AI_RAIL_TOOLS].join(', ')}`);
  assert.ok(AI_RAIL_TOOLS.has('create_convai_agent'), [...AI_RAIL_TOOLS].join(', '));
});

// KNOWN DISAGREEMENTS, each reviewed rather than silenced. The catalogue's `origin` comes from
// corpus pages; the tool's host is what has actually been executed. Where a tool is LIVE-PROVEN on
// the host it uses, the tool is the operative truth and the catalogue row is the thing to revisit
// — but a family is only listed here with a reason, and anything NOT listed fails.
//
// The memberships case looked like the clearest contradiction and turned out not to be one. The
// corpus page named services, the bundle's `membershipURL` constant and the 2026-07-18 recon page
// named backend, and the whole course lifecycle was proven live on backend — so the page was
// corrected to call services UNPROVEN. A host differential on 2026-09-07 settled it the other way:
// BOTH hosts front the surface and answer byte-identically, on Bearer alone, token-id alone or
// both. The proof is a specific error rather than an empty list — a product id that does not exist
// returns the memberships service's own {"error":true,"msg":"Product not found"} from each host,
// where a route that does not exist returns the generic {"msg":"Not found"} on each. A host merely
// swallowing the prefix could produce the generic answer; only the service produces the specific
// one. So this entry is no longer a disagreement about WHICH host is right — both are — it is only
// a note that the tools dial backend, which is what was proven end to end.
const KNOWN_HOST_DISAGREEMENTS = new Map([
  ['/membership/', 'BOTH hosts are live — proven byte-identical by differential 2026-09-07, with a service-specific 404 against a generic-404 control. The tools dial backend, where the full course lifecycle was proven end to end; the catalogue rows naming services are also correct'],
  ['/certificates/', 'same family and same live proof as /membership/'],
  ['/snapshots/', 'BOTH hosts are live — differential 2026-09-07 with a control: the real list route returns 200 and a byte-identical body from each, a snapshot id that does not exist returns the service\'s own 400 {"msg":"Can\'t find account data"} from each, and a route that does not exist returns the generic 403 "Forbidden resource" from each. The five typed snapshot tools dial backend, which the corpus names as operative and where they were live-fired; the catalogue rows naming services are equally correct'],
  ['/snapshots-appengine/', 'same family, same differential as /snapshots/ above'],
  ['/opportunities/', 'BOTH hosts are live — differential 2026-09-07 with a control: the pipelines list returns 200 and a byte-identical body from each, the smart-filters argument guard returns the service\'s own 400 COMMON_PIPELINE_ID_UNDEFINED from each, and an invented path returns 404 OPPORTUNITY_NOT_FOUND from each. The app itself dials services (mined from opportunitiesApp build 2503) and the catalogue rows follow it; the workflow tools dial backend, where they were live-proven. Note the control finding: this service reads ANY unmatched segment as an opportunity id, so a 404 here is never evidence a route is absent'],
  ['/webhook-trigger/', 'the RECEIVE endpoint is live-proven on BOTH hosts, 2026-08-22: services is GHL\'s canonical public webhook URL (executed 200, no auth — workflows/70-research/INBOUND-WEBHOOK.md ledger) and the catalogue row follows it; build_workflow\'s orchestrate pin step dials backend, where the same POST was also proven 200 with or without auth. pin_webhook_sample declares services explicitly and agrees with the row. Not the /hooks/inbound-webhook-request/ REFERENCE rail, which is backend-only'],
  ['/hooks/inbound-webhook-request/', 'the inbound-webhook reference rail was live-proven on backend 2026-08-22 (server-assigned trigger id, bare-string PUT reply)'],
  ['/voice-ai/agents', 'a best-effort leg of the entity sweep; it answered on the default (backend) rail in a live build 2026-08-29'],
  ['/ai-employees/employees/search', 'as above — the same live sweep resolved agents on the default rail'],
  ['/conversations-ai/employeeConfigs', 'the per-contact ConvAI pair ships as live-proven on its declared rail; the catalogue row is unverified'],
  ['/agent-studio/agents/agents-with-folders', 'get_ai_configuration_bundle calls this on the AI rail deliberately; the catalogue row says backend and is unverified'],
  ['/forms/', 'the forms corpus states BOTH hosts serve every /forms/* path (forms/20-api/forms.md:21 — proven-live by differential, R18 live-20..22, 2026-09-06). The surface settled on SERVICES as its one canonical spelling on 2026-09-07, which made this ledger entry cover MORE rows rather than fewer: the five typed forms tools and the entity sweep all dial the backend Bearer rail, live-fired end to end on the sandbox that day. Consolidating the corpus did not remove the disagreement — it is a spelling choice on one side and a proven rail on the other, and both are right'],
  ['/instagram/connected-accounts', 'the account-readiness pre-flight (preflight.mjs) live-proved this read on the backend Bearer rail, GROM AU 2026-08-22; the catalogue row says services and is unverified'],
  // Added 2026-09-21 when the entity sweep's 14 undeclared reads were declared. Each was measured
  // ON BOTH HOSTS the same hour, same arguments, same credential — not reasoned about.
  ['/objects/', 'BOTH hosts are live — differential 2026-09-21: GET /objects/?locationId= returns 200 from backend AND from services with byte-identical bodies (same three object ids, same labels, same addRecordConfiguration), differing only in traceId. The entity sweep dials backend and has done on every build; the catalogue row naming services follows the client, which pins its base URL there. Both are right'],
  ['/products/', 'BOTH hosts are live — differential 2026-09-21: GET /products/?locationId=&limit=1 returns 200 from backend AND from services, byte-identical down to the nested price row and the total, differing only in traceId. A POSITIVE CONTROL rather than an empty list: the body carries a real product and a real price, so this is the service answering and not a host swallowing the prefix. The entity sweep dials backend'],
  ['/integrations/facebook/', 'BOTH hosts are live — differential 2026-09-21: GET /integrations/facebook/{loc}/pages?getAll=true returns 200 from backend AND from services with an identical body. ⚠️ Weaker evidence than its two siblings above: this account has no connected pages, so both sides return pages:[]. It is not a NULL result — the envelope carries the service\'s own isConnected:true / isMappingsCompleted:true / total:0, which a host merely swallowing the prefix would not produce — but the strong positive controls are /objects/ and /products/, and this entry rides on the same measurement session rather than on a discriminating answer of its own. Re-measure on an account WITH a connected page before treating it as settled'],
  // Added 2026-12-01 (bl-1429 plugin sync): the 2026-11-30 platform CRM wave documented these routes on services, so the
  // catalogue rows moved there. Each host is live-proven by its own run, not by a same-hour differential.
  ['/locations/{loc}/tags', 'BOTH hosts are live, each proven by a write read back on a separate request: backend on 2026-09-23 (create {name} 201, then a list read) and services on 2026-11-30 (rename 200, then delete 200, each confirmed by a separate list read). No same-hour differential has been run. The workflow tools dial backend, where they were live-fired; the catalogue rows naming services are also correct'],
  ['/blogs/site/import', 'the backend host is live: a file of posts went in and its state was read there on 2026-12-26, with a separate read of the post; the row of the catalogue comes from the source code of the app and names the services host.'],
  ['/locations/{loc}/customFields', 'BOTH hosts are live, each proven by a write read back on a separate request: backend on 2026-08-31 (field filing into folders) and services on 2026-11-30 (field create, rename, GET-by-id and delete). No same-hour differential has been run. create_custom_field_folder and edit_workflow dial backend; the catalogue rows naming services are also correct'],
]);
const knownReason = (path) => {
  for (const [needle, why] of KNOWN_HOST_DISAGREEMENTS) if (path.includes(needle)) return why;
  return null;
};

test('every known host disagreement still carries a reason (the ledger cannot rot into a silencer)', () => {
  for (const [needle, why] of KNOWN_HOST_DISAGREEMENTS) {
    assert.ok(why && why.length > 30, `${needle} needs a real reason, not a shrug`);
  }
});

// A SINGLE named exception, keyed to one exact tool + capability — never a blanket path skip
// the way KNOWN_HOST_DISAGREEMENTS is (that map silences a whole path family across every tool
// that touches it; this silences nothing else that happens to share the path). The list_marketplace_apps
// handler's own comment (core/tools.mjs, right above its `rail: 'ai'` gateway call) says the
// module endpoint answered on the AI host with the dual credential rail and that this is what
// was proven live; the catalogue row is source-mined (WorkflowMarketplaceService.ts:377) and says
// backend. Both sides may be right — this platform already has surfaces (see
// KNOWN_HOST_DISAGREEMENTS above) that answer identically on both hosts. Recorded as backlog row
// bl-122-list-marketplace-apps-and-the-catalogue-disagree, which also records that this test was
// only passing before because its per-tool source scan capped each block at 6000 characters and
// this one sat just over the cap. SETTLED 2026-09-23 by one live GET per host: BOTH answer 200 with
// the same array (knowledge sniffs/reads-2026-09-23/), so the tool (services, AI rail) and the
// catalogue (backend) are both right, and this exception is permanent, not pending.
// Until bl-1433 this list also held entries for tools that DECLARE their host (funnel, calendar, brand-kit, platform,
// blog and the ConvAI numbers read). The catalogue now has a row for every declared host, so none is needed.
const NAMED_TOOL_PATH_EXCEPTIONS = new Set([
  'list_marketplace_apps GET /marketplace/core/search/module',
  // The app reads a widget on the services host (seen live); the catalogue has only a row from the source code, on the backend host.
  'get_ai_configuration_bundle GET /chat-widget/data/{}/{}',
]);

test('every tool capability the catalogue knows agrees with the catalogue on ORIGIN', () => {
  // a route can have a row per host (bl-1433), so the question is whether ANY of its rows is on the tool's host
  const rows = new Map();
  for (const e of catalogue.endpoints) rows.set(`${e.method} ${shape(e.path)}`, [...(rows.get(`${e.method} ${shape(e.path)}`) ?? []), e.origin]);

  const bad = [];
  const used = new Set();
  for (const tool of TOOLS) {
    for (const c of tool.capabilities ?? []) {
      const origins = rows.get(`${c.method} ${shape(c.path)}`);
      if (!origins) continue;                       // the catalogue does not know it — no verdict
      if (origins.includes('https://rest.gohighlevel.com')) continue;   // a different rail entirely
      const declared = c.origin ?? (AI_RAIL_TOOLS.has(tool.name) ? AI_HOST : BACKEND);
      if (origins.includes(declared)) continue;
      const named = `${tool.name} ${c.method} ${shape(c.path)}`;
      if (NAMED_TOOL_PATH_EXCEPTIONS.has(named)) { used.add(named); continue; }
      // A reviewed family is recorded, not silenced: anything outside the ledger fails.
      if (knownReason(c.path)) continue;
      bad.push(`${tool.name}: ${c.method} ${c.path} — tool implies ${declared}, catalogue says ${origins.join(', ')}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.deepEqual([...NAMED_TOOL_PATH_EXCEPTIONS].filter((x) => !used.has(x)), [], 'a named exception nothing needs would silence a later disagreement: delete it');
});

// bl-1433: the catalogue showed only the other host for 17 routes a tool declares a host for, 10 of them because the
// builder wrote backend on every row it adopted from a tool. No exception list here: a declared host is a statement by
// the tool, so a row on that host must exist.
test('for every tool capability with a declared origin, some catalogue row for that route carries it', () => {
  const hosts = new Map();
  for (const e of catalogue.endpoints) {
    const k = `${e.method} ${shape(e.path)}`;
    hosts.set(k, (hosts.get(k) ?? new Set()).add(e.origin));
  }
  const bad = [];
  for (const tool of TOOLS) {
    for (const c of tool.capabilities ?? []) {
      const have = c.origin && hosts.get(`${c.method} ${shape(c.path)}`);
      if (have && !have.has(c.origin)) bad.push(`${tool.name}: ${c.method} ${shape(c.path)} declares ${c.origin}, rows: ${[...have].join(', ')}`);
    }
  }
  assert.deepEqual([...new Set(bad)], []);
});
