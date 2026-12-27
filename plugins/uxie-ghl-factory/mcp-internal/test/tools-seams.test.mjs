// p2 (release-lane plan): TOOLS ends with three seams, one per lane that adds tools later (workflows W6c, funnels
// W7, courses W8). Each seam is a module that returns an array of tools, spread into TOOLS by tools.mjs.
// This file is owned by integration and is not edited by the lanes. It locks the base tool count of tools.mjs
// itself and the seams' wiring, and it lets each seam's own length change as its lane adds tools.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { makeW6cTools } from '../core/workflow-w6c-tools.mjs';
import { makeFunnelRenderTools } from '../core/funnel-render-tools.mjs';
import { makeCourseTools } from '../core/course-tools.mjs';
import { makeCalendarTools } from '../core/calendar-tools.mjs';
import { makeBrandKitTools } from '../core/brand-kit-tools.mjs';
import { makeEmailTemplateTools } from '../core/email-template-tools.mjs';
import { makeStoreTools } from '../core/store-tools.mjs';
import { makeImportTools } from '../core/import-tools.mjs';
import { makeMediaUploadTools } from '../core/media-upload.mjs';
import { makePlaceFileTools } from '../core/place-files.mjs';
import { makeKnowledgeFileTools } from '../core/place-knowledge.mjs';
import { makeBlogTools } from '../core/blog-tools.mjs';
import { makePlatformTools } from '../core/platform-tools.mjs';
import { makeMarketplaceTools } from '../core/marketplace-tools.mjs';
import { makePaymentsTools } from '../core/payments-tools.mjs';
import { makeConversationTools } from '../core/conversations-tools.mjs';
import { makeWebhookTestTools } from '../core/webhook-test-tools.mjs';

const CORE = join(dirname(fileURLToPath(import.meta.url)), '..', 'core');
// Tools defined in tools.mjs itself, outside the three seams. Adding or removing one of these changes this number.
const BASE_TOOL_COUNT = 113;
const deps = { describe: () => ({}), schema: () => ({}), guard: () => {} };
const SEAMS = [
  ['makeW6cTools', 'workflow-w6c-tools.mjs', makeW6cTools],
  ['makeFunnelRenderTools', 'funnel-render-tools.mjs', makeFunnelRenderTools],
  ['makeCourseTools', 'course-tools.mjs', makeCourseTools],
  ['makeCalendarTools', 'calendar-tools.mjs', makeCalendarTools],
  ['makeBrandKitTools', 'brand-kit-tools.mjs', makeBrandKitTools],
  ['makeEmailTemplateTools', 'email-template-tools.mjs', makeEmailTemplateTools],
  ['makeStoreTools', 'store-tools.mjs', makeStoreTools],
  ['makeImportTools', 'import-tools.mjs', makeImportTools],
  ['makeMediaUploadTools', 'media-upload.mjs', makeMediaUploadTools],
  ['makePlaceFileTools', 'place-files.mjs', makePlaceFileTools],
  ['makeKnowledgeFileTools', 'place-knowledge.mjs', makeKnowledgeFileTools],
  ['makeBlogTools', 'blog-tools.mjs', makeBlogTools],
  ['makePlatformTools', 'platform-tools.mjs', makePlatformTools],
  ['makeMarketplaceTools', 'marketplace-tools.mjs', makeMarketplaceTools],
  ['makePaymentsTools', 'payments-tools.mjs', makePaymentsTools],
  ['makeConversationTools', 'conversations-tools.mjs', makeConversationTools],
  ['makeWebhookTestTools', 'webhook-test-tools.mjs', makeWebhookTestTools],
];

test('TOOLS is the 113 base tools plus whatever the seams return', () => {
  const seamTotal = SEAMS.reduce((n, [, , make]) => n + make(deps).length, 0);
  assert.equal(TOOLS.length, BASE_TOOL_COUNT + seamTotal);
});

for (const [fn, file, make] of SEAMS) {
  test(`${fn} returns an array, and tools.mjs spreads it into TOOLS`, () => {
    assert.ok(Array.isArray(make(deps)), `${fn} must return an array`);
    const src = readFileSync(join(CORE, 'tools.mjs'), 'utf8');
    const importRe = new RegExp(`import\\s*\\{[^}]*\\b${fn}\\b[^}]*\\}\\s*from\\s*'\\./${file.replace(/\./g, '\\.')}'`);
    assert.match(src, importRe, `tools.mjs must import ${fn} from ./${file}`);
    assert.ok(src.includes(`...${fn}({ describe, schema, guard })`), `tools.mjs must spread ...${fn}({ describe, schema, guard }) into TOOLS`);
  });
}
