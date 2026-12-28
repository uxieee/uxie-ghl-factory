// Which faults of an AI agent does its stored data show? Pure: what was read goes in, sentences come out. mcp-internal/core/agent-check.mjs reads.
//
//   certain  the stored data proves the sentence.   likely  "look at this": a person has to judge.
//
// Three of these rules also stand before a write (placeholderFaults, calendarFault, skillsFault): a tool and the check ask the same function, so they never disagree.
// What could not be read is named in notChecked, with what follows from it. The check never says that an agent is fine.

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), list = (v) => (Array.isArray(v) ? v : []), text = (v) => (typeof v === 'string' ? v : ''), ids = (v) => list(v).filter((x) => typeof x === 'string' && x);

// ---- the rules that also stand before a write ----

/** The text that a bot would send when it hands over or stops goes out as it is stored. A handover of our tool did not run on 2026-12-24. */
export function placeholderFaults(action) {
  const { type, details } = isMap(action) ? action : {}, kind = { humanHandOver: 'handover', stopBot: 'stop' }[type], found = [...new Set(text(details?.finalMessage).match(/\{\{[^{}]*\}\}/g) ?? [])]; if (!kind || !found.length) return [];
  const seen = kind === 'handover' && found.some((p) => /^\{\{\s*custom_values\./.test(p));
  const says = kind === 'handover'
    ? `The handover message holds ${found.join(' ')}. If the handover runs, HighLevel does not fill a custom value in: the person would read the braces. On 2026-12-24 a stored handover did not run.`
    : `The stop message holds ${found.join(' ')}. HighLevel does not fill braces in a stored final message; nobody has seen it fill in this one.`;
  return [{ code: 'PLACEHOLDER_GOES_OUT', sure: seen ? 'certain' : 'likely', place: 'details.finalMessage', repair: 'Write the words themselves into finalMessage (conversation-ai__update-action).', says }];
}
/** The calendars of a booking action: {place, id}. Chat and voice agents store them in the same fields. A "service" action holds services. */
export function calendarsOf(details) {
  if (!isMap(details) || details.calendarActionType === 'service') return [];
  const many = details.calendarActionType === 'multiple' || (!details.calendarId && Array.isArray(details.calendarIds));
  return [...(many ? list(details.calendarIds).map((c, i) => ({ place: `calendarIds[${i}]`, id: isMap(c) ? c.id : c })) : [{ place: 'calendarId', id: details.calendarId }]),
    ...(details.fallbackCalendar === true ? [{ place: 'fallbackCalendarId', id: details.fallbackCalendarId }] : [])].filter(({ id }) => typeof id === 'string' && id);
}
/** Does a booking name anything that can be booked? The word "service" stands for services, in the same list. */
const booksNothing = (details) => (details.calendarActionType === 'service' ? !list(details.calendarIds).length && !details.calendarId : !calendarsOf(details).length);
/** state: 'missing', 'off', 'on', or null when nobody could read it. */
export const calendarFault = (state, id) => (!['missing', 'off'].includes(state) ? null : { code: 'CALENDAR_IS_OFF', sure: 'certain', repair: 'Switch the calendar on, or choose one that is on.',
  says: `The calendar ${id} ${state === 'missing' ? 'does not exist in this account' : 'is a draft or switched off. HighLevel\'s own screen does not take such a calendar for a booking'}.` });

/** A Managed Agent that may use every CRM skill. HighLevel's own build sets it, also when the text asks for reading only (live 2026-12-23, bl-713). The check names it, and a publish asks for a yes. */
export const skillsFault = (config, id) => (!list(config?.plugins).some((p) => p?.slug === 'default' && p.allSkills === true) ? null : { code: 'ALL_SKILLS', sure: 'certain', place: 'config.plugins',
  says: 'It may use every built-in skill of HighLevel: it can write to every contact and change records, whatever its prompt says. HighLevel\'s own build sets this, also when it was asked for reading only.',
  repair: `Name only the skills that it needs, before a publish: raw_request PUT /agent-studio/super-agent/agents/${id} (host ai), body {locationId, config}: the config as you read it, with plugins [{slug:"default", name:"Default", allSkills:false, skills:[…]}]. The skill ids: GET /agent-studio/plugins/default.` });

// ---- what an agent needs from the account ----

const PRODUCT = { conversation_ai: 'chat', voice_ai: 'voice', agent_studio: 'managed' };
/** One form for every agent: its kind, the settings as a map, the actions and rows that are records. actionsRead: false when nobody could read the actions. */
const tidy = (given) => ({ ...given, kind: PRODUCT[given?.surface] ?? null, detail: isMap(given?.detail) ? given.detail : null, rows: list(given?.rows).filter(isMap), rowsRead: Array.isArray(given?.rows), actionsRead: Array.isArray(given?.actions), outboundRead: isMap(given?.outbound), configs: list(given?.outbound?.configs).filter(isMap),
  actions: list(given?.actions).filter((a) => isMap(a) && isMap(a.details) && a.details.enabled !== false) });
const booking = (agent) => agent.kind === 'voice' ? [{ name: agent.detail?.appointmentBookingAction?.name, details: agent.detail?.appointmentBookingAction }].filter((a) => isMap(a.details) && Object.keys(a.details).length && a.details.enabled !== false) : agent.actions.filter((a) => a.type === 'appointmentBooking');
/** The workflows that the agent starts: {place, id}. */
function workflowsOf(agent) {
  if (agent.kind === 'voice') return [...list(agent.detail?.workflowActions).map((a) => ({ place: `action "${a?.name ?? ''}"`, id: a?.workflowId })), ...ids(agent.detail?.callEndWorkflowIds).map((id) => ({ place: 'callEndWorkflowIds', id }))].filter(({ id }) => typeof id === 'string' && id);
  if (agent.kind !== 'chat') return [];
  const at = (a, field) => `action "${a.name ?? a.type}", ${field}`, out = [];
  for (const a of agent.actions) {
    if (a.type === 'triggerWorkflow' || (a.type === 'appointmentBooking' && a.details.triggerWorkflow === true)) out.push(...ids(a.details.workflowIds).map((id) => ({ place: at(a, 'workflowIds'), id })));
    if (a.type === 'advancedFollowup') out.push(...list(a.details.followupSequence).filter((s) => s?.triggerWorkflow === true && typeof s.workflowId === 'string' && s.workflowId).map((s) => ({ place: at(a, 'followupSequence'), id: s.workflowId })));
  }
  return [...out, ...(agent.detail?.summary?.enabled === true ? ids(agent.detail.summary.workflowIds).map((id) => ({ place: 'summary.workflowIds', id })) : [])];
}
const rowsOn = (agent) => agent.rows.filter((r) => r.enabled === true && r.deleted !== true), channelOf = (r) => `channel ${r.channel ?? r.providerId}`;
const widgetsOf = (agent) => rowsOn(agent).filter((r) => ['Live_Chat', 'WebChat'].includes(r.channel) && r.allIdentifiers === false).map((r) => ({ place: channelOf(r), ids: ids(r.specificIdentifiers) }));
const tagsOf = (agent) => rowsOn(agent).flatMap((r) => [...ids(r.includeTags), ...ids(r.excludeTags)]), modelsOf = (agent) => (agent.kind === 'chat' ? [['llm.primary', agent.detail?.llm?.primary], ['llm.secondary', agent.detail?.llm?.secondary]].filter(([, id]) => typeof id === 'string' && id) : []);
/** The ids to look up before checkAgent: only what this agent uses. */
export const needsOf = (given) => { const agent = tidy(given); return { calendar: booking(agent).flatMap((a) => calendarsOf(a.details).map((c) => c.id)), workflow: workflowsOf(agent).map((w) => w.id), widget: widgetsOf(agent).flatMap((w) => w.ids), tag: tagsOf(agent), model: modelsOf(agent).map(([, id]) => id) }; };

// ---- the prompt ----

const PROMPTS = ['fullPrompt', 'goal', 'personality', 'instructions', 'agentPrompt'];
/** The bot answers from fullPrompt once it is stored; the three fields are then frozen. */
const promptsOf = (detail) => (text(detail?.fullPrompt).trim() ? ['fullPrompt'] : PROMPTS).filter((k) => text(detail?.[k]).trim()).map((k) => ({ place: k, text: detail[k] }));
// "Say nothing about competitors" is a topic to leave out, not an order to be silent.
const SILENCE = /\b(?:(?:stay|remain|keep|be) (?:completely |totally )?silent\b(?! (?:about|on|regarding|concerning)\b)|(?:do not|don['’]t|never) (?:reply|respond|answer)(?: (?:at all|to (?:this|it|them|these|those|that|him|her)\b)|\s*(?:[.!;\n]|$))|send (?:nothing|no (?:reply|message|response))\b|say nothing\b(?! (?:about|on|of|regarding|concerning)\b)|no reply (?:at all|needed|is needed)\b)/i;
// Not when a person of the business is the one who will call: "our team will call to schedule an appointment".
const BOOKS = /(?<!\b(?:team|staff|colleague|somebody|someone|person|specialist|advisor|office)\b[^.\n]{0,30}\bwill (?:call|phone|contact|ring|reach out|get in touch)\b[^.\n]{0,30})(?<!\b(?:not|never|cannot|can['’]t|don['’]t|won['’]t|unable to)\b[^.\n]{0,30})\b(?:book|schedul)(?:e|ing)?\b[^.,:;?!\n]{0,25}\b(?:appointments?|meetings?|consultations?|visits?|demos?|(?:discovery |strategy |phone |sales )?calls?)\b/i;
const LINK = /https?:\/\/|\{\{[^{}]*(?:link|url|calendar)[^{}]*\}\}/i, EMPTY = /\{\{\s*(?:contact\.(?:tags|owner[\w.]*|assigned_?to[\w.]*)|user\.[\w.]+)\s*\}\}/gi;
const near = (s, m) => s.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).replace(/\s+/g, ' ').trim();
const wordsOf = (s) => new Set(text(s).toLowerCase().match(/[a-z\u00c0-\u024f]{4,}/g) ?? []);
const alike = (a, b) => { const [x, y] = [wordsOf(a), wordsOf(b)], small = Math.min(x.size, y.size); return small >= 3 && [...x].filter((w) => y.has(w)).length / small >= 0.6; };

// ---- the check ----

/** Every kind of fault that the check knows: code → the surfaces. */
export const KINDS = { PLACEHOLDER_GOES_OUT: ['chat'], CALENDAR_IS_OFF: ['chat', 'voice'], WORKFLOW_DOES_NOT_RUN: ['chat', 'voice'], TAG_NOBODY_HAS: ['chat'], WIDGET_IS_GONE: ['chat'], MODEL_NOT_OFFERED: ['chat'], ALL_SKILLS: ['managed'],
  ANSWERS_ON_NO_CHANNEL: ['chat'], CHANNEL_FIXED_TO_NOTHING: ['chat'], ACTION_NAMES_NOTHING: ['chat', 'voice'], PLACEHOLDER_STAYS_EMPTY: ['chat'], REPORT_TO_EVERYBODY: ['voice'], TOLD_TO_BE_SILENT: ['chat'], HANDOVER_OR_WORKFLOW: ['chat'], HANDOVER_TO_NOBODY: ['chat'], TAGS_JOINED_WITH_AND: ['chat'], HOURS_WITHOUT_CHANNEL: ['chat'], BOOKS_WITHOUT_ACTION: ['chat', 'voice'] };
/**
 * agent: { surface, id, name, detail, actions, rows, outbound }: actions are [{name, type, details}]; null = not read.
 * facts: calendar(id) → 'on' | 'off' | 'missing' | null, workflow(id) → 'published' | 'draft' | 'missing' | null, widget(id) → 'there' | 'gone' | null,
 *        tag(name) → 'there' | 'capitals' | 'missing' | null, model(id) → 'offered' | { retires, instead } | 'gone' | null.  null: nobody could read it.
 */
export function checkAgent(given, facts) {
  const agent = tidy(given), { detail } = agent, found = [], add = (f) => found.push({ agentId: agent.id, agent: agent.name ?? null, code: f.code, sure: f.sure, place: f.place, says: f.says, repair: f.repair });
  if (!detail) return [];
  for (const a of agent.actions) for (const f of placeholderFaults(a)) add({ ...f, place: `action "${a.name ?? a.type}", ${f.place}` });
  for (const a of booking(agent)) for (const { place, id } of calendarsOf(a.details)) { const f = calendarFault(facts.calendar(id), id); if (f) add({ ...f, place: `action "${a.name ?? 'booking'}", ${place}` }); }
  const names = (a, what, repair) => add({ code: 'ACTION_NAMES_NOTHING', sure: 'likely', place: `action "${a.name ?? a.type ?? 'booking'}"`, says: `The action names no ${what}, so there is nothing that it can ${what === 'workflow' ? 'start' : 'book'}.`, repair });
  for (const a of booking(agent).filter((x) => booksNothing(x.details) && (agent.kind === 'chat' || typeof x.details.calendarActionType === 'string'))) names(a, a.details.calendarActionType === 'service' ? 'service' : 'calendar', 'Choose a calendar that is on, or take the action away.');
  if (agent.kind === 'chat') for (const a of agent.actions.filter((x) => x.type === 'triggerWorkflow' && !ids(x.details.workflowIds).length)) names(a, 'workflow', 'Choose a published workflow, or take the action away.');
  for (const { place, id } of workflowsOf(agent)) { const state = facts.workflow(id); if (['draft', 'missing'].includes(state)) add({ code: 'WORKFLOW_DOES_NOT_RUN', sure: 'certain', place, says: `The workflow ${id} ${state === 'draft' ? 'is a draft, and a draft does not run' : 'does not exist in this account'}.`, repair: state === 'draft' ? 'publish_workflow, after a look at what it does.' : 'Choose a workflow of this account.' }); }
  for (const row of rowsOn(agent)) {
    const wanted = ids(row.includeTags), kept = ids(row.excludeTags), or = /^or$/i.test(row.includeTagsOperator), and = /^and$/i.test(row.includeTagsOperator) || wanted.length === 1, gone = wanted.filter((t) => facts.tag(t) === 'missing'), own = new Set(agent.actions.flatMap((a) => ids(a.details.tags)));
    // Certain when no person can have what the channel asks for: every tag is missing, or one of tags that are all needed. A tag that the bot adds itself can come.
    const never = gone.length === wanted.length || and, sure = never && !gone.some((t) => own.has(t)) ? 'certain' : 'likely';
    if (gone.length && (never || !or)) add({ code: 'TAG_NOBODY_HAS', sure, place: `${channelOf(row)}, includeTags`, says: `Nobody has the tag ${gone.map((t) => JSON.stringify(t)).join(', ')} today, and this channel answers only people with ${wanted.length === 1 ? 'it' : or ? 'one of its tags' : and ? 'all of its tags' : 'its tags (it is not stored how the tags are joined)'}: the bot answers nobody here${sure === 'certain' ? '' : gone.some((t) => own.has(t)) ? ', until it has added the tag itself in another channel' : ' when all of them are needed'}.`, repair: 'Correct the tag (set_agent_deployment includeTags).' });
    for (const t of kept.filter((x) => facts.tag(x) === 'missing' && !own.has(x))) add({ code: 'TAG_NOBODY_HAS', sure: 'likely', place: `${channelOf(row)}, excludeTags`, says: `Nobody has the tag ${JSON.stringify(t)} today, so it leaves nobody out. That is right only when something adds this tag later.`, repair: 'Correct the tag (set_agent_deployment excludeTags), or leave it when a workflow adds it.' });
    for (const [key, t] of [...wanted.map((t) => ['includeTags', t]), ...kept.map((t) => ['excludeTags', t])].filter(([, x]) => facts.tag(x) === 'capitals')) add({ code: 'TAG_NOBODY_HAS', sure: 'likely', place: `${channelOf(row)}, ${key}`, says: `The tag ${JSON.stringify(t)} is written with a capital letter, and HighLevel stores tags in small letters. Nobody has seen if it matches.`, repair: `Write ${JSON.stringify(t.toLowerCase())}.` });
    if (kept.length > 1 && /^and$/i.test(row.excludeTagsOperator)) add({ code: 'TAGS_JOINED_WITH_AND', sure: 'likely', place: `${channelOf(row)}, excludeTagsOperator`, says: `The ${kept.length} excluded tags are joined with AND: only a person who has all of them is left out.`, repair: 'set_agent_deployment excludeTagsOperator "OR", if one tag shall be enough.' });
  }
  if (agent.kind === 'chat') for (const r of rowsOn(agent).filter((x) => x.allIdentifiers === false && !list(x.specificIdentifiers).length)) add({ code: 'CHANNEL_FIXED_TO_NOTHING', sure: 'likely', place: `${channelOf(r)}, specificIdentifiers`, says: 'This channel is on and fixed to single numbers, pages or widgets, and the list of them is empty: the bot answers on none.', repair: 'set_agent_deployment: name them in specificIdentifiers, or allIdentifiers:true.' });
  for (const { place, ids: on } of widgetsOf(agent)) { const gone = on.filter((id) => facts.widget(id) === 'gone'); if (gone.length) add({ code: 'WIDGET_IS_GONE', sure: gone.length === on.length ? 'certain' : 'likely', place: `${place}, specificIdentifiers`, says: gone.length === on.length ? 'This channel is fixed to a widget that is deleted: the bot answers in no widget.' : `${gone.length} of the ${on.length} widgets of this channel are deleted.`, repair: 'Choose a widget that exists, or all of them (set_agent_deployment).' }); }
  for (const [place, id] of modelsOf(agent)) { const m = facts.model(id); if (m === 'gone') add({ code: 'MODEL_NOT_OFFERED', sure: 'certain', place, says: `HighLevel does not offer the model ${id} any more. It can put another one in its place on the next save.`, repair: 'Choose a model on purpose (get_ai_agent_options, then update_convai_agent llm).' });
    else if (isMap(m)) add({ code: 'MODEL_NOT_OFFERED', sure: 'likely', place, says: `HighLevel retires the model ${id}${m.retires ? ` on ${m.retires.slice(0, 10)}` : ''}${m.instead ? ` and names ${m.instead} instead` : ''}.`, repair: 'Choose a model on purpose (update_convai_agent llm).' }); }
  if (agent.kind === 'managed') { const f = skillsFault(detail.config, agent.id); if (f) add(f); return found; }
  if (agent.kind === 'voice' && ['admins', 'allUsers'].some((k) => detail.sendPostCallNotificationTo?.[k] === true)) add({ code: 'REPORT_TO_EVERYBODY', sure: 'likely', place: 'sendPostCallNotificationTo', says: `After each call HighLevel sends a report to all ${detail.sendPostCallNotificationTo.allUsers === true ? 'users of the account' : 'admins of the account (its own first setting)'}.`, repair: 'If nobody wants it: update_voiceai_agent sendPostCallNotificationTo, with the people by name.' });
  const prompts = promptsOf(detail), chat = agent.kind === 'chat';
  if (chat && agent.rowsRead && agent.outboundRead && !rowsOn(agent).length && ['auto-pilot', 'suggestive'].includes(detail.mode) && !agent.configs.some((c) => c.enabled === true)) add({ code: 'ANSWERS_ON_NO_CHANNEL', sure: 'likely', place: 'mode', says: `The bot is on, and ${agent.rows.length ? 'every channel of it is off' : 'it has no channel (no deployment row)'}: it answers nobody who writes first. That is right only for a bot that another bot or a workflow hands people to.`, repair: 'set_agent_deployment for the channel, or mode off.' });
  if (chat && detail.workingHours?.enabled === true && Array.isArray(detail.workingHours.channels) && !detail.workingHours.channels.length) add({ code: 'HOURS_WITHOUT_CHANNEL', sure: 'likely', place: 'workingHours.channels', says: 'Working hours are on, and no channel is ticked for them.', repair: 'Tick the channels in HighLevel (Deploy, Schedule, Working hours), then read the agent again.' });
  if (chat) for (const p of prompts) {
    const empty = [...new Set(p.text.match(EMPTY) ?? [])]; if (empty.length) add({ code: 'PLACEHOLDER_STAYS_EMPTY', sure: 'likely', place: p.place, says: `The prompt holds ${empty.join(' ')}. When it was tried, tags, owner and user came out empty in the prompt.`, repair: 'Decide by tag with the include and exclude tags of the channel, and give the bot no owner name.' });
    const quiet = SILENCE.exec(p.text); if (quiet) add({ code: 'TOLD_TO_BE_SILENT', sure: 'likely', place: p.place, says: `The prompt says "…${near(p.text, quiet)}…". A bot cannot stay silent: people got "[No reply provided.]" or HighLevel's own sentence.`, repair: 'Give the bot one short real answer for this case, or switch it off for this person before it answers.' });
  }
  if (chat) for (const a of agent.actions.filter((x) => x.type === 'humanHandOver' && !(typeof x.details.assignToUserId === 'string' && x.details.assignToUserId))) add({ code: 'HANDOVER_TO_NOBODY', sure: 'likely', place: `action "${a.name ?? a.type}", assignToUserId`, says: 'The handover names no user. HighLevel stores it, but live it never ran without a user (0 of 4 on 2026-12-24); with a user it ran the first time (2026-12-28). The app does not save a handover without one.', repair: 'Ask the user which team member gets the talk, and set assignToUserId, with skipAssignToUser:false when this person is to own the contact.' });
  const flows = agent.actions.filter((a) => a.type === 'triggerWorkflow'), pair = agent.actions.filter((a) => a.type === 'humanHandOver').map((h) => [h, flows.find((w) => alike(h.details.triggerCondition, w.details.triggerCondition))]).find(([, w]) => w);
  if (pair) add({ code: 'HANDOVER_OR_WORKFLOW', sure: 'likely', place: `actions "${pair[0].name}" and "${pair[1].name}"`, says: 'A handover and a workflow wait for nearly the same moment. The bot does one action in a turn. Live on 2026-12-24 the workflow ran and the handover did not. Do not tell the user that the handover ran unless a tag or a task shows it.', repair: 'Look at the tag and the task after a live talk. Until they are there, do not start a workflow from a handover tag.' });
  const books = agent.actionsRead && !booking(agent).length && !(chat && detail.botType && detail.botType !== 'PROMPT_BASED_BOT') && prompts.map((p) => [p, BOOKS.exec(p.text)]).find(([p, m]) => m && !LINK.test(p.text));
  if (books) add({ code: 'BOOKS_WITHOUT_ACTION', sure: 'likely', place: books[0].place, says: `The prompt says "…${near(books[0].text, books[1])}…", and the agent has no booking action and no link: it cannot book.`, repair: 'Add a booking action with a calendar that is on, or a link in the prompt.' });
  return found;
}

/** The first sentence of the answer. */
export function verdict({ findings, notChecked, agents, kinds = Object.keys(KINDS).length }) {
  const n = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`, certain = findings.filter((f) => f.sure === 'certain').length;
  const missed = notChecked.length ? `NOT CHECKED: ${notChecked.map((x) => x.what).join('; ')}. ` : '';
  if (!agents) return `${missed}No agent was looked at.`;
  return missed + (findings.length ? `${n(findings.length, 'finding')} in ${n(agents, 'agent')}: ${certain} certain, ${findings.length - certain} to look at.` : `No fault of the ${kinds} kinds that this check knows, in ${n(agents, 'agent')}.`) + ' This does not prove that an agent answers. Nobody read the texts of the knowledge bases.';
}
