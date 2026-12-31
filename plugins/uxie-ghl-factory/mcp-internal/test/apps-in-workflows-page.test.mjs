// The page with the steps and starts of other apps (create-ghl-workflow/references/apps-in-workflows.md). It comes out of HighLevel's list of
// 1 January 2027. The tests hold it to the count of the live runs (207 steps, 107 starts), to its warnings, and to its pointers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = resolve(dirname(fileURLToPath(import.meta.url)), '../../skills'), read = (f) => readFileSync(resolve(SKILLS, f), 'utf8');
const page = read('create-ghl-workflow/references/apps-in-workflows.md'), cells = (l) => l.split('|').slice(1, -1).map((c) => c.trim()), keys = (c) => [...c.matchAll(/`([A-Za-z0-9_-]+)`/g)].map((m) => m[1]);
const [apps, own] = page.split('## Parts of HighLevel').map((part) => part.split('\n').filter((l) => /^\| [A-Z]/.test(l) && !/^\| (App|Area) \|/.test(l)).map(cells));

test('26 apps with 207 steps and 107 starts, and no key twice', () => {
  assert.equal(apps.length, 26); const steps = apps.flatMap((c) => keys(c[2])), starts = apps.flatMap((c) => keys(c[3]));
  assert.equal(steps.length, 207); assert.equal(starts.length, 107); assert.equal(new Set([...steps, ...starts]).size, 314);
});

test('tickets, field services and WhatsApp stand there', () => {
  assert.equal(own.length, 3); const all = own.flatMap((c) => [...keys(c[1]), ...keys(c[2])]);
  for (const k of ['ia_ticket_find', 'ia_ticket_create', 'ia_ticket_update', 'ia_ticket_assign', 'ia_ticket_add_note', 'ia_ticket_send_email_reply', 'it_ticket_created', 'it_ticket_updated', 'it_ticket_customer_replied', 'it_ticket_sla_warning', 'it_ticket_sla_breached',
    'field_service_create_request', 'field_service_create_job', 'field_service_request', 'field_service_job', 'field_service_visit', 'send_whatsapp_flow', 'whatsapp_typing_indicator']) assert.ok(all.includes(k), k);
});

test('it says what was seen, what it costs, and who connects', () => {
  for (const f of [/None of them ever ran/, /all 314 parts of these apps as premium/, /Never ask for a password or a key in the chat/, /read them live, they change/, /Do not store it by guess/, /sends a real email to the customer/]) assert.match(page, f);
  assert.match(read('create-ghl-workflow/SKILL.md'), /references\/apps-in-workflows\.md/); assert.match(read('create-ghl-workflow/references/marketplace-steps.md'), /apps-in-workflows\.md/);
});
