// writeTo of export_workflow and get_workflow_logs (check of bl-1090, 2026-12-23): it replaced any file at its path, also through a link. In our
// records 31 paths were written again on purpose, each time with nobody's change in between: a fresh copy of the same workflow. So that stays
// possible, and nothing else.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TOOLS } from './helpers/tools.mjs';
import { tempDir } from './_tmp.mjs';

const tool = (name) => TOOLS.find((t) => t.name === name);
let version = 1;
const templates = () => [{ id: 's1', name: `Hello ${version}`, type: 'add_contact_tag', attributes: { tags: ['a'] }, next: null }];
const answers = (path) => (path.includes('/logs') ? { logs: [{ _id: `r${version}`, type: 'sms', status: 'success' }] } : /count-per-step/.test(path) ? { counts: [] } : /workflow-with-filter/.test(path) ? { rows: [] } : /trigger/.test(path) ? { triggers: [] } : /note/.test(path) ? { data: [] }
  : { _id: 'WID', id: 'WID', locationId: 'LOC', name: 'W', status: 'draft', version, workflowData: { templates: templates() } });
const gw = { loc: 'LOC', call: async (method, path) => ({ ok: true, status: 200, json: structuredClone(answers(path)) }) };
gw.callWithMeta = async (...a) => ({ res: await gw.call(...a), meta: {} });
const run = (name, writeTo, more = {}) => tool(name).handler({ locationId: 'LOC', workflowId: 'WID', writeTo, ...more }, { state: {}, makeGw: () => gw });
const KINDS = [['export_workflow', {}], ['export_workflow', { format: 'spec' }], ['get_workflow_logs', {}]];
const fileIn = (name = 'export.json') => join(tempDir('export-file-'), name);

test('a second export of the same workflow to the same path replaces the first one', async () => {
  for (const [name, more] of KINDS) {
    const path = fileIn(); version = 1; const first = await run(name, path, more); assert.equal(first.ok, true, JSON.stringify(first).slice(0, 400)); const old = readFileSync(path, 'utf8');
    version = 2; const second = await run(name, path, more); assert.equal(second.ok, true, `${name}: ${JSON.stringify(second).slice(0, 300)}`); assert.notEqual(readFileSync(path, 'utf8'), old, name); assert.equal(second.data.bytes, statSync(path).size); assert.equal(statSync(path).mode & 0o777, 0o600);
    const { writtenBy } = JSON.parse(readFileSync(path, 'utf8')); assert.deepEqual([writtenBy.tool, writtenBy.locationId, writtenBy.workflowId], [name, 'LOC', 'WID']);
  }
});

test('any other file stays: of another workflow, account or tool, changed by somebody, without our line, or no JSON', async () => {
  for (const [name, more] of KINDS) {
    const path = fileIn(); assert.equal((await run(name, path, more)).ok, true); const good = JSON.parse(readFileSync(path, 'utf8')); const by = (change) => JSON.stringify({ ...good, writtenBy: { ...good.writtenBy, ...change } });
    const { writtenBy, ...bare } = good;
    for (const [why, text] of [['another workflow', by({ workflowId: 'W2' })], ['another account', by({ locationId: 'LOC2' })], ['another tool', by({ tool: 'other' })], ['a change', JSON.stringify({ ...good, mine: 1 })], ['no line of ours', JSON.stringify(bare)], ['a list', '[]'], ['null', 'null'], ['notes', 'my notes'], ['nothing', '']]) {
      writeFileSync(path, text); const r = await run(name, path, more); assert.equal(r.ok, false, `${name}: ${why}`); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.detail, /already.*not touched/); assert.match(r.remediation, /path that is not used/); assert.equal(readFileSync(path, 'utf8'), text, `${name}: ${why}`);
    }
  }
});

test('a link is never followed, also not to our own file; the name of the file says nothing', async () => {
  const own = fileIn('WID.json'); assert.equal((await run('export_workflow', own)).ok, true); const was = readFileSync(own, 'utf8'); const link = fileIn('link.json'); symlinkSync(own, link); version += 1;
  assert.equal((await run('export_workflow', link)).ok, false); assert.equal(readFileSync(own, 'utf8'), was);
  const target = fileIn('nothing-here.json'); const dead = fileIn('dead.json'); symlinkSync(target, dead); assert.equal((await run('export_workflow', dead)).ok, false); assert.equal(existsSync(target), false);
  const named = fileIn('WID.json'); writeFileSync(named, '{"workflow":{"_id":"WID","locationId":"LOC"}}'); assert.equal((await run('export_workflow', named)).ok, false);
  assert.match((await run('export_workflow', 'export.json')).detail, /absolute/); assert.equal((await run('export_workflow', join(tempDir('export-file-'), 'new', 'folder', 'a.json'))).ok, true);
});

test('repair_workflow still reads both files of export_workflow', async () => {
  const doc = fileIn(); const spec = fileIn(); assert.equal((await run('export_workflow', doc)).ok, true); assert.equal((await run('export_workflow', spec, { format: 'spec' })).ok, true);
  assert.equal(JSON.parse(readFileSync(doc, 'utf8')).workflow.workflowData.templates.length, 1); assert.ok(Array.isArray(JSON.parse(readFileSync(spec, 'utf8')).spec.graph));
  for (const more of [{ templatesPath: doc }, { specPath: spec }]) { const r = await tool('repair_workflow').handler({ locationId: 'LOC', workflowId: 'WID', ...more }, { state: {}, makeGw: () => gw }); assert.doesNotMatch(JSON.stringify(r), /holds no (templates|spec)|could not be read/, JSON.stringify(r).slice(0, 400)); }
});
