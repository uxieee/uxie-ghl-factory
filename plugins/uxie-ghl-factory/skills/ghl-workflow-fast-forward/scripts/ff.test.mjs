import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { main, makeFF } from './ff.mjs';

const payload = Buffer.from(JSON.stringify({ authClassId: 'USER_COMPAT' })).toString('base64url');
const fixtureJwt = `fixture.${payload}.signature`;

test('scripts/ff.mjs preserves the shipped makeFF({loc,tok}) import API without a live call', () => {
  let ff;
  assert.doesNotThrow(() => {
    ff = makeFF({ loc: 'LOC_COMPAT', tok: fixtureJwt });
  }, 'the legacy constructor must remain callable after engine extraction');

  assert.equal(ff.loc, 'LOC_COMPAT');
  assert.equal(ff.uid, 'USER_COMPAT');
  assert.equal(typeof ff.countPerStep, 'function');
  assert.equal(typeof ff.move, 'function');
});

test('scripts/ff.mjs also accepts the extracted gateway call shape', () => {
  const gw = { loc: 'LOC_GW', uid: 'USER_GW', call: async () => ({ status: 200, ok: true, json: [] }) };
  const ff = makeFF({ gw });

  assert.equal(ff.loc, 'LOC_GW');
  assert.equal(ff.uid, 'USER_GW');
});

test('ff CLI with no args prints usage, exits 2, and cannot make an account call', () => {
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./ff.mjs', import.meta.url))], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: '/nonexistent/home', GHL_INTERNAL_TOK_FILE: '/nonexistent/tok.txt' },
  });

  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage: ff\.mjs/);
  assert.equal(result.stdout, '');
});

// bl-494, bl-742: a move goes to the next step, so an email or SMS that waits for the send window is never sent.
test('ff CLI: a held message is not skipped without a word; --skip-held-message moves and lists it', async () => {
  const fake = (type, status = 'wait_window_time') => {
    const sent = []; const rows = [{ _id: 'E1', contactId: 'C1', currentStepId: 'S', status }, { _id: 'E2', contactId: 'C2', currentStepId: 'S', status: 'wait_time' }];
    return { sent, gw: { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
      if (method === 'POST') { sent.push(body.statusIds); return { ok: true, status: 200, json: {} }; }
      return { ok: true, status: 200, json: path.includes('details-by-step') ? { totalCount: rows.length, rows } : { status: 'published', workflowData: { templates: [{ id: 'S', type }] } } };
    } } };
  };
  const run = async (f, ...argv) => { const said = []; const log = console.log; console.log = (x) => said.push(x); try { return { r: await main(['LOC', 'WID', 'move', 'S', ...argv], f), said: said.join(' ') }; } finally { console.log = log; } };
  for (const select of [['--contact', 'C1'], ['--status', 'E1,E2'], ['--all', '--confirm']]) {
    const f = fake('email'); await assert.rejects(run(f, ...select), /this message would be skipped, not sent.*--skip-held-message/s); assert.deepEqual(f.sent, [], select.join(' '));
    const yes = fake('email'); const { said } = await run(yes, ...select, '--skip-held-message'); assert.equal(yes.sent.length, 1); assert.match(said, /messagesNotSent.*E1/s);
    const wait = fake('wait'); assert.doesNotMatch((await run(wait, ...select)).said, /messagesNotSent/); assert.equal(wait.sent.length, 1);
  }
  const dry = fake('email'); assert.match((await run(dry, '--all')).said, /dryRun.*heldMessages/s); assert.deepEqual(dry.sent, []);
});

test('ff CLI: the workflow cannot be read → the same rule as the tool: refused, tried twice; --skip-held-message moves and lists the rows as not known', async () => {
  const fake = (type, how, rows = [{ _id: 'E1', contactId: 'C1', currentStepId: 'S' }]) => {
    const f = { sent: [], reads: 0, sleep: async () => {} };
    f.gw = { loc: 'LOC', uid: 'USER', call: async (method, path, body) => {
      if (method === 'POST') { f.sent.push(body.statusIds); return { ok: true, status: 200, json: {} }; }
      if (path.includes('details-by-step')) return { ok: true, status: 200, json: { totalCount: rows.length, rows } };
      const wrong = how(f.reads += 1); if (wrong === 'throw') throw new Error('fetch failed');
      return wrong ? { ok: false, status: 503, json: {} } : { ok: true, status: 200, json: { status: 'published', workflowData: { templates: [{ id: 'S', type, name: 'N' }] } } };
    } };
    return f;
  };
  const run = async (f, ...argv) => { const said = []; const log = console.log; console.log = (x) => said.push(x); try { await main(['LOC', 'WID', 'move', 'S', ...argv], f); return said.join(' '); } finally { console.log = log; } };
  for (const how of ['503', 'throw']) {
    const f = fake('email', () => how); await assert.rejects(run(f, '--contact', 'C1'), /could not be read.*not known if this step is a message.*Nobody was moved.*--skip-held-message/s); assert.deepEqual(f.sent, []); assert.equal(f.reads, 2);
    const yes = fake('email', () => how); const said = await run(yes, '--contact', 'C1', '--skip-held-message'); assert.equal(yes.sent.length, 1); assert.match(said, /messagesNotKnown.*E1/s); assert.doesNotMatch(said, /messagesNotSent/);
  }
  const second = fake('wait', (n) => (n === 1 ? '503' : null)); await run(second, '--contact', 'C1'); assert.equal(second.sent.length, 1); assert.equal(second.reads, 2);
  const mail = fake('email', (n) => (n === 1 ? '503' : null)); await assert.rejects(run(mail, '--contact', 'C1'), /skipped, not sent/);
  const own = fake('wait', () => '503', [{ _id: 'E1', contactId: 'C1', currentStepId: 'S', currentStepType: 'wait' }]); await run(own, '--contact', 'C1'); assert.equal(own.sent.length, 1);
  assert.match(await run(fake('email', () => '503'), '--all'), /dryRun.*could not be read/s);
  for (const [type, text] of [['manual-sms', /still has to do this task/], ['manual-call', /still has to do this task/], ['internal_notification', /not known if/]]) { const f = fake(type, () => null); assert.match(await run(f, '--contact', 'C1'), text); assert.equal(f.sent.length, 1); }
});
