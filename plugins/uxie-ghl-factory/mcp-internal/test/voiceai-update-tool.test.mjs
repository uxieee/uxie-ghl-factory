// update_voiceai_agent through its tool: what a person reads before and after the save. The rules themselves: engines/ai/voiceai-update.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOLS } from './helpers/tools.mjs';
import { registerTools } from '../core/tools.mjs';

const LOC = 'Loc00000000000000001', tool = TOOLS.find((t) => t.name === 'update_voiceai_agent'), MODEL = 'gpt-4.1';
const agent = (more = {}, settings = {}) => ({ id: 'agent1', locationId: LOC, agentName: 'Mia', agentPrompt: 'You are Mia.', welcomeMessage: 'Hi, Mia here.', provider: 'RETELL', llmModel: MODEL, agentWorkingHours: [], ...more, agentSettings: { maxCallDuration: 900, languages: ['en-US'], voice: { voiceId: 'v1', provider: 'RETELL' }, ...settings } });
/** HighLevel: merges what it takes, and does with a save what `then` says. */
async function update(record, spec, { confirm = true, takes = () => true, then = () => {}, status = 200, door = false } = {}) {
  const sent = [], slept = []; let now = structuredClone(record);
  const call = async (method, path, body) => { if (method === 'GET') return { ok: true, status: 200, json: structuredClone(now) }; sent.push({ method, body }); if (status !== 200) return { ok: false, status, json: { message: 'no' } };
    for (const [k, v] of Object.entries(body)) if (k !== 'locationId' && takes(k)) { if (k in now.agentSettings) now.agentSettings[k] = v; else now[k] = v; } then(now); return { ok: true, status: 200, json: {} }; };
  const deps = { state: { tokenFile: '/x' }, sleep: async (ms) => { slept.push(ms); }, makeGw: () => ({ rail: 'ai', loc: LOC, uid: 'U', call }) }, args = { locationId: LOC, agentId: 'agent1', spec, confirm }, tools = {};
  if (door) registerTools({ registerTool: (name, _, run) => { tools[name] = run; } }, { ...deps, state: { ...deps.state, allowedLocations: new Set([LOC]) } }, [tool]);      // with every guard of the server
  const r = door ? JSON.parse((await tools.update_voiceai_agent(args)).content[0].text) : await tool.handler(args, deps); return { r, sent, slept };
}
const copy = () => agent({}, { voice: { voiceId: 'v1', provider: 'ELEVEN_LABS' } }), settles = (now) => { now.agentSettings.voice.provider = 'RETELL'; };

test('data.preview.warning: a copy, an old model, and a list of languages that is cut are named before the save; a plain agent has none', async () => {
  for (const [what, record, spec, says] of [['a copy, another key', copy(), { maxCallDuration: 600 }, /ELEVEN_LABS.*RETELL/s], ['a copy, the name', copy(), { agentName: 'Ada' }, /ELEVEN_LABS.*RETELL/s], ['gpt-4o', agent({ llmModel: 'gpt-4o' }), { maxCallDuration: 600 }, /gpt-4o.*gpt-4\.1/s], ['speech, two languages', agent({ provider: 'lc', llmModel: 'gpt-realtime-2.1' }, { languages: ['en-US', 'es'], s2sBehaviour: { languages: ['en', 'es'] } }), { maxCallDuration: 600 }, /only en-US/]]) {
    const { r, sent } = await update(record, spec, { confirm: false }); assert.equal(r.code, 'CONFIRM_REQUIRED', what); assert.match(r.data.preview.warning ?? '', says, what); assert.match(r.remediation, /^Read data\.preview\.warning and tell the user/, what); assert.deepEqual(sent, [], what);
  }
  const { r } = await update(agent(), { maxCallDuration: 600 }, { confirm: false }); assert.equal('warning' in r.data.preview, false); assert.match(r.remediation, /^Review data\.preview\.body/);
});
test('data.notes: where the old name still stands, and the voice provider that a copy got back; none when there is nothing to say', async () => {
  const { r } = await update(copy(), { agentName: 'Ada' }, { then: settles }); assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.data.notes.length, 2); assert.match(r.data.notes.join(), /old name "Mia" still stands in agentPrompt \(once\) and welcomeMessage \(once\)/); assert.match(r.data.notes.join(), /voice provider reads RETELL now, before ELEVEN_LABS/);
  const plain = await update(agent(), { maxCallDuration: 600 }); assert.equal(plain.r.ok, true, JSON.stringify(plain.r)); assert.equal('notes' in plain.r.data, false);
});
test('a PATCH that stores nothing, or a part, or is refused: what was not saved, and the official command with these keys only', async () => {
  const HOURS = [{ dayOfTheWeek: 1, intervals: [{ startHour: 9, startMinute: 0, endHour: 17, endMinute: 0 }] }];
  for (const [what, spec, more, keys] of [['nothing', { agentName: 'Ada' }, { takes: () => false }, /with agentName only/], ['a part', { agentName: 'Ada', agentWorkingHours: HOURS }, { takes: (k) => k === 'agentName' }, /with agentWorkingHours only/], ['refused', { agentName: 'Ada' }, { status: 422 }, /with agentName only/]]) {
    const { r, sent, slept } = await update(agent(), spec, more); assert.equal(r.ok, false, what); assert.deepEqual(slept, what === 'refused' ? [] : [2000], 'the wait before the second read is the one that a test can replace'); assert.match(r.remediation, /voice-ai-v3__patch-agent/, what); assert.match(r.remediation, keys, what); assert.doesNotMatch(r.remediation, /Inspect data/, what); assert.equal(sent.length, 1, `${what}: sent once`); if (what === 'nothing') assert.match(`${r.detail} ${r.remediation}`, /saved nothing/);
  }
});
test('no text says more of the PATCH than was run (live 2026-12-24): the name and the hours alone, on a new agent, and on a copy after its first change', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8'), log = read('../../../../CHANGELOG.md'), start = log.search(/^## \[(?:Unreleased|\d+\.\d+\.\d+)\]/m), end = log.indexOf('## [1.52.0]'), open = start >= 0 && end > start ? log.slice(start, end) : '', skill = read('../../skills/ghl-voice-ai/SKILL.md'), page = read('../../skills/ghl-voice-ai/references/voice-ai.md');
  for (const [what, text] of Object.entries({ description: tool.description, open, skill, page })) assert.doesNotMatch(text, /leaves? (?:all else|the rest) alone|which leaves all else|changed nothing else/i, what);
  assert.match(tool.description, /alone go by PATCH \(live 2026-12-23\); a copy moved its voice provider/);
  assert.doesNotMatch(tool.description, /agentWorkingHours alone go by PATCH \(live 2026-12-24\)/);
  const from = (text, startAt, length) => text.slice(text.indexOf(startAt), text.indexOf(startAt) + length).replace(/\s+/g, ' '), parts = { open: from(open, '(bl-468)', 1300), skill: from(skill, '**1c. A new name', 1500), page: from(page, 'The same PATCH takes', 900) };
  for (const [what, text] of Object.entries(parts)) { assert.match(text, /2026-12-23/, what); assert.match(text, /hours/i, what); assert.doesNotMatch(text, /2026-12-24:[^.]*\b(?:hours|both)\b/i, what); assert.match(text, /copy.*first change.*voice provider from `?ELEVEN_LABS`? to .*`?RETELL`?.*voice id/is, what); assert.match(text, /not run:.*older model.*speech-to-speech agent.*hours as the first change of a copy/is, what); assert.match(text, /nobody has listened to the voice/i, what); assert.doesNotMatch(text, /not run live|never run/i, what); }
});
test('a PATCH that ends in 429 or 5xx: read first, then judge; nothing says not to send it again', async () => {
  for (const door of [false, true]) for (const status of [429, 500, 503]) {
    const { r, sent } = await update(agent(), { agentName: 'Ada' }, { status, door }), all = `${r.detail} ${r.remediation}`; assert.equal(r.ok, false); assert.doesNotMatch(all, /Do not send this call again/i, `${status} ${all}`); if (status !== 429) assert.match(all, /did not save the change.*reads show the state from before the write/s, 'the whole server has read it already'); else { assert.match(all, /whether it saved agentName is not known\. Read the agent first \(get_ai_configuration_bundle\)/, `${status} ${all}`); } assert.equal(sent.length, 1, 'sent once');
  }
  const { r } = await update(agent(), { agentName: 'Ada' }, { status: 422, door: true }); assert.match(r.remediation, /voice-ai-v3__patch-agent.*with agentName only/);
});
