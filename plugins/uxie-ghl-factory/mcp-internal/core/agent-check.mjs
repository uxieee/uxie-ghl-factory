// The reads behind the check of an AI agent (engines/ai/agent-check.mjs holds the rules). Each thing is read once for a call, and only when an agent
// uses it. A read that fails, or an answer that nobody can judge, is null and stands in notChecked: never "fine".
// actionRefusal() asks the same rules before a tool saves an action.
import { checkAgent, needsOf, verdict, KINDS, placeholderFaults, calendarsOf, calendarFault, skillsFault } from '../../engines/ai/agent-check.mjs';
import { CODES, fail } from './errors.mjs';

/** One call of view "checks" reads the settings of so many agents (four requests for a chat agent), and makes so many reads for the check itself. */
export const MOST_AGENTS = 25;
const MOST_LOOKUPS = 60, PAGE = 50;
const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v), enc = encodeURIComponent, idOf = (o) => (isMap(o) ? o._id ?? o.id ?? null : null);
const notThere = (r) => r.status === 404 || ([400, 422].includes(r.status) && /not found|does not exist/i.test(JSON.stringify(r.json ?? '')));

/**
 * The state of things in the account, by id. ai(), backend(): make the gateway when the first read needs it. pace(run): the limiter of the caller.
 * Each function gives { state, why }: state is one of the words of checkAgent, or null with the reason.
 */
export function accountStates({ locationId, ai, backend, pace = (run) => run() }) {
  const loc = enc(locationId), once = new Map(); let lookups = 0;
  const read = (rail, path) => { if (!once.has(path)) once.set(path, (async () => { if ((lookups += 1) > MOST_LOOKUPS) return { ok: false, why: `more than ${MOST_LOOKUPS} reads for one call` }; try { const r = await pace(() => rail().call('GET', path)); return r?.ok ? r : { ...r, ok: false, why: `HTTP ${r?.status ?? 'without a number'}` }; } catch (error) { if (error?.code === 'LOCATION_FORBIDDEN') throw error; return { ok: false, why: String(error?.code ?? 'the read failed') }; } })()); return once.get(path); };
  const unread = (r, why) => ({ state: null, why: r.ok ? why : r.why });
  return {
    /** Was a read left out, because this call has made its reads? */
    spent: () => lookups > MOST_LOOKUPS,
    actions: (agentId) => read(ai, `/ai-employees/actions/search?employeeId=${enc(agentId)}&skip=0&limit=${PAGE}`),
    async calendar(id) {
      const r = await read(backend, `/calendars/?locationId=${loc}&showDrafted=true&showThirdParty=true`), rows = r.json?.calendars; if (!r.ok || !Array.isArray(rows) || !rows.length) return unread(r, 'the list of calendars came back empty or in another form');
      const row = rows.find((c) => idOf(c) === id); return row === undefined || row.deleted === true ? { state: 'missing' } : typeof row.isActive === 'boolean' ? { state: row.isActive ? 'on' : 'off' } : { state: null, why: 'the list does not say if a calendar is on' };
    },
    /** The settings of a Managed Agent, draft or published. */
    async managed(id) {
      const r = await read(ai, `/agent-studio/super-agent/agents/${enc(id)}?locationId=${loc}`), found = r.json?.agent ?? r.json; if (!r.ok || idOf(found) !== id) return unread(r, 'the answer is not this agent');
      return Array.isArray(found.config?.plugins) ? { state: found.config } : { state: null, why: 'its skills came in another form' };
    },
    async workflow(id) {
      const r = await read(backend, `/workflow/${loc}/${enc(id)}`); if (!r.ok && notThere(r)) return { state: 'missing' };
      return !r.ok || idOf(r.json) !== id ? unread(r, 'the answer is not this workflow') : r.json.deleted === true ? { state: 'missing' } : ['published', 'draft'].includes(r.json.status) ? { state: r.json.status } : { state: null, why: 'the answer does not say if it is published' };
    },
    async widget(id) {
      const r = await read(ai, `/chat-widget/data/${loc}/${enc(id)}`); if (!r.ok && notThere(r)) return { state: 'gone' };
      return !r.ok || idOf(r.json) !== id ? unread(r, 'the answer is not this widget') : { state: r.json.deleted === true ? 'gone' : 'there' };
    },
    /** "Nobody has it" needs both: the whole list, and a search for the name that came to its end. */
    async tag(name) {
      const r = await read(backend, `/locations/${loc}/tags`), named = (x) => (x.json?.tags ?? []).map((t) => t?.name).filter((n) => typeof n === 'string'); if (!r.ok || !Array.isArray(r.json?.tags)) return unread(r, 'the list of tags came back in another form');
      const judge = (names) => (names.includes(name) ? 'there' : names.includes(name.toLowerCase()) ? 'capitals' : null), first = judge(named(r)); if (first) return { state: first };
      const s = await read(ai, `/locations/${loc}/tags/search?query=${enc(name)}&limit=${PAGE}&skip=0`); if (!s.ok || !Array.isArray(s.json?.tags)) return unread(s, 'the search for a tag came back in another form');
      const second = judge(named(s)), total = Math.max(...[s.json.total, s.json.totalCount, s.json.count, s.json.meta?.total].map((x) => (Number.isFinite(x) ? x : 0)));
      return second ? { state: second } : s.json.tags.length < PAGE && total <= s.json.tags.length ? { state: 'missing' } : { state: null, why: 'the search for a tag has more than one page' };
    },
    /** The models of a chat bot, as HighLevel lists them now. A list without a default is not that list. */
    async models() {
      const r = await read(ai, `/ai-employees/employees/models?locationId=${loc}`), rows = r.json?.models;
      return !r.ok || !Array.isArray(rows) || !rows.some((m) => m?.default === true && typeof m.value === 'string') ? { rows: null, why: unread(r, 'the list of models came back in another form').why } : { rows: rows.filter(isMap) };
    },
    async model(id) {
      const { rows, why } = await this.models(); if (!rows) return { state: null, why };
      const row = rows.find((m) => m.value === id); return { state: !row ? 'gone' : isMap(row.deprecation) ? { retires: typeof row.deprecation.effectiveAt === 'string' ? row.deprecation.effectiveAt : null, instead: typeof row.deprecation.replacement === 'string' ? row.deprecation.replacement : null } : 'offered' };
    },
  };
}

/** The action records of a chat bot: HighLevel groups them by type and leaves the details flat. */
const actionsIn = (json) => (Array.isArray(json?.data) ? json.data : []).filter(isMap).flatMap((g) => (Array.isArray(g.actions) ? g.actions : [g]).filter(isMap).map(({ id, _id, name, type, details, ...flat }) => ({ id: id ?? _id ?? null, name: typeof name === 'string' ? name : null, type: g.type, details: isMap(details) ? details : flat })));

const LOOKS = { calendar: ['the calendars', 'nobody looked if a booking calendar is on'], workflow: ['some workflows', 'nobody looked if a workflow that an agent starts is published'], widget: ['some chat widgets', 'nobody looked if a channel is fixed to a deleted widget'], tag: ['the tags', 'nobody looked if somebody has the tags of a channel'], model: ['the models', 'nobody looked if HighLevel still offers the model'] };
const SURFACES = { conversation_ai: 'the chat agents', voice_ai: 'the voice agents', agent_studio: 'the Managed Agents' };

/**
 * bundle: the answer of getAiConfigurationBundle, with `take` a part of the agents.
 * → { checks, agents: one short line for each, records: the actions of each chat agent }. checks.next: {skip} for the next call, when agents are left.
 */
export async function checkBundle({ bundle, agentId = null, states }) {
  const alone = agentId !== null && Object.values(bundle.components).some((c) => (c.items ?? []).length), records = new Map(), { skip = 0, listed = 0 } = bundle.window ?? {};
  let notChecked = [], findings = [], agents = [], looked = 0, end = null;
  const miss = (what, why, therefore) => { if (!notChecked.some((x) => x.what === what && x.why === why)) notChecked.push({ what, why, therefore }); };
  const list = Object.entries(bundle.components).flatMap(([surface, component]) => (component.items ?? []).filter((item) => item.tombstone !== true).map((item) => ({ surface, item })));
  for (const [surface, component] of Object.entries(bundle.components)) {
    const lost = component.errors.find((e) => e.phase === 'discovery'); if (!alone && (!component.items || lost)) miss(component.items?.length ? `a part of ${SURFACES[surface]}` : SURFACES[surface], lost?.detail ?? 'the list could not be read', 'nobody looked at them');
  }
  const look = async ({ surface, item }) => {
    const { detail } = item, name = detail?.name ?? detail?.agentName ?? detail?.config?.name ?? item.row?.name ?? item.row?.agentName ?? null, label = `${SURFACES[surface].replace('the ', '').replace(/s$/, '')} ${JSON.stringify(name ?? item.id)}`;
    const chat = surface === 'conversation_ai', line = { id: item.id, name, surface, mode: (chat ? detail?.mode : detail?.agentStatus ?? detail?.status) ?? null }; agents.push(line);
    if (!item.detailRead) return miss(label, 'its settings could not be read', 'nobody looked at this agent');
    let actions = chat ? null : [], rows = null;
    if (chat) {
      const pointers = Array.isArray(detail.actions) ? detail.actions.map(idOf) : null;
      if (pointers && !pointers.length) actions = [];
      else {
        const r = await states.actions(item.id); actions = r.ok && Array.isArray(r.json?.data) ? actionsIn(r.json) : null; const gone = (pointers ?? []).filter((id) => !(actions ?? []).some((a) => a.id === id));
        if (!actions || gone.length) miss(`${actions ? `${gone.length} of the actions` : 'the actions'} of ${label}`, !r.ok ? r.why : actions ? 'the list does not hold them' : 'the list came back in another form', 'nobody looked at its handover, booking and workflows');
      }
      records.set(item.id, actions);
      rows = item.routingRead ? item.routing : null; if (!rows) miss(`the channels of ${label}`, 'the deployment rows could not be read', 'nobody looked at its channels and tags');
      if (!item.outboundRead) miss(`the outbound settings of ${label}`, 'they could not be read', 'nobody knows if it writes first, so it is not said when it has no channel');
      line.on = rows ? rows.filter((r) => r?.enabled === true).map((r) => r.channel) : null; line.actions = actions ? actions.map((a) => a.name ?? a.type) : null;
    }
    const agent = { surface, id: item.id, name, detail, actions, rows, outbound: item.outboundRead ? item.outbound : null }, facts = {}; looked += 1;
    for (const [kind, ids] of Object.entries(needsOf(agent))) { const known = new Map(); for (const id of new Set(ids)) { const { state, why } = await states[kind](id); known.set(id, state); if (state === null) miss(LOOKS[kind][0], why, LOOKS[kind][1]); } facts[kind] = (id) => known.get(id) ?? null; }
    findings.push(...checkAgent(agent, facts));
  };
  for (const [i, one] of list.entries()) {
    const before = [notChecked, findings, agents].map((x) => [...x]), count = looked;
    await look(one); if (!states.spent()) continue;
    // The reads of this call are used up. The agent of this moment waits for the next call, unless it needs more than one call has.
    if (i > 0) { [notChecked, findings, agents] = before; looked = count; records.delete(one.item.id); } end = skip + Math.max(i, 1); break;
  }
  const next = end ?? skip + list.length, left = agentId === null ? listed - next : 0;
  if (left > 0) notChecked.unshift({ what: `${left} of ${listed} agents`, why: `one call looks at ${MOST_AGENTS} agents and makes ${MOST_LOOKUPS} reads for them`, therefore: `call again with skip:${next} for the next ones` });
  const says = `${verdict({ findings, notChecked, agents: looked })}${skip && list.length ? ` The ${skip} agents before them were left out (skip).` : ''}`;
  return { checks: { says, findings, notChecked, ...(left > 0 ? { next: { skip: next } } : {}), checked: Object.keys(KINDS) }, agents, records };
}

// ---- before a save ----

/** A body of POST or PUT /ai-employees/actions or /voice-ai/actions in the form of the rules. A change can leave the type out: then what it holds says it. */
const ruleForm = (body) => {
  if (!isMap(body)) return null; const voice = isMap(body.actionParameters) || body.actionType !== undefined, details = voice ? body.actionParameters : body.details, type = voice ? body.actionType : body.type;
  const held = !isMap(details) ? undefined : ['calendarId', 'calendarIds', 'calendarActionType'].some((k) => k in details) ? 'appointmentBooking' : !voice && 'finalMessage' in details ? 'humanHandOver' : undefined;
  return { type: type === undefined || type === null ? held : type === 'APPOINTMENT_BOOKING' ? 'appointmentBooking' : voice ? undefined : type, name: body.name, details };
};
export const ACTION_ROUTE = /^\/(?:ai-employees|voice-ai)\/actions(?:\/[^/]+)?$/i;
/**
 * Refuses an action that a person would notice: braces in the text of a handover or stop, and a booking calendar that is missing or off.
 * → { refusal: or null, notes: what nobody could read, read: were the calendars asked for }
 */
export async function actionRefusal(bodies, states) {
  const faults = [], notes = []; let read = false;
  for (const action of bodies.map(ruleForm).filter((a) => a && a.details?.enabled !== false)) {      // an action that is switched off runs for nobody
    const at = (place) => `action ${JSON.stringify(action.name ?? action.type)}, ${place}`; faults.push(...placeholderFaults(action).map((f) => ({ ...f, place: at(f.place) })));
    if (action.type === 'appointmentBooking') for (const { place, id } of calendarsOf(action.details)) { read = true; const { state, why } = await states.calendar(id), f = calendarFault(state, id); if (f) faults.push({ ...f, place: at(place) }); else if (state === null) notes.push(`Nobody could read if the calendar ${id} is on (${why}). Look at it before the bot goes live.`); }
  }
  if (!faults.length) return { refusal: null, notes: [...new Set(notes)], read };
  return { refusal: { ...fail(CODES.VALIDATION_FAILED, faults.map((f) => `${f.place}: ${f.says}`).join(' '), `Nothing was written. ${[...new Set(faults.map((f) => f.repair))].join(' ')} Then send the call again.`), data: { faults: faults.map(({ code, place, says, repair }) => ({ code, place, says, repair })) } }, notes };
}

const PUBLISH_ROUTE = /^\/agent-studio\/(?:super-agent\/agents|managed-agents)\/([^/]+)\/publish$/i;
/**
 * Before a publish of a Managed Agent: may it use every skill, or could nobody read which ones? Then the call needs a yes (core/send-class.mjs), as every write
 * that can make HighLevel write to people. path: cleaned (cleanPath). → { read, notes, sendClass: or null }, or null when the call is no publish.
 */
export async function publishLook(method, path, states) {
  const id = method === 'POST' && PUBLISH_ROUTE.exec(path)?.[1]; if (!id) return null;
  const { state, why } = await states.managed(id), fault = state && skillsFault(state, id), asks = (rule, says) => ({ rule, class: 'send', consequence: `This publish makes the agent run. ${says}` });
  return { read: true, notes: [], sendClass: !state ? asks('agent-skills-not-read', `Nobody could read which skills it may use (${why}): with every skill it can write to every contact. Read config.plugins first, or get a yes for an agent that may do that.`)
    : fault ? asks('agent-with-every-skill', `${fault.says} Name only the skills that it needs first, or get a yes for all of them.`) : null };
}

const HOW_TO_READ = 'get_ai_agent_options product:"conversation_ai"';
const offered = (rows) => rows.map((m) => `${m.value} (${[m.label, Number.isFinite(m.costTier) ? `price tier ${m.costTier}` : null, m.default === true ? 'the default' : null].filter(Boolean).join(', ')})`).join(', ');
/**
 * The models of a chat bot before a save (bl-1607). HighLevel answers ok to a model that it does not offer any more, and stores another one, which can cost more.
 *   named         {primary, secondary} of the caller.   stored   the same of the bot as it is.
 *   needsDefault  the caller named no first model, and this bot cannot be made without one.
 * → { refusal, notes: what nobody looked at, retiring, read, fallback: HighLevel's default, gone: the stored models that are not offered }. No name of a model stands in our code: names go out of date.
 */
export async function modelLook({ named = {}, stored = {}, needsDefault = false, states }) {
  const idsOf = (llm) => [...new Set([llm?.primary, llm?.secondary].filter((id) => typeof id === 'string' && id))], asked = idsOf(named), kept = idsOf(stored);
  if (!asked.length && !kept.length && !needsDefault) return { refusal: null, notes: [], retiring: [], read: false, gone: [] };
  const { rows, why } = await states.models(), refuse = (detail, how) => ({ refusal: fail(CODES.VALIDATION_FAILED, `${detail} Nothing was written.`, how), notes: [], read: true, gone: [] });
  if (!rows) return needsDefault ? refuse(`A bot with fullPrompt needs a model, and HighLevel's list of models could not be read (${why}), so its default is not known.`, `Name one: llm {primary}. The list: ${HOW_TO_READ}.`)
    : { refusal: null, read: true, gone: [], retiring: [], notes: asked.length ? [`HighLevel's list of models could not be read (${why}), so nobody looked if it still offers ${asked.join(', ')}. When it does not, it answers ok and stores another model: look at llm after the save.`] : [] };
  const missing = (ids) => ids.filter((id) => !rows.some((m) => m.value === id)), lost = missing(asked), fallback = rows.find((m) => m.default === true).value;
  if (lost.length) return refuse(`HighLevel does not offer ${lost.join(' and ')} for a chat bot. It would answer ok and store another model, which can cost more.`, `Ask the user which one to take, then send the call again. Offered now: ${offered(rows)}.`);
  if (needsDefault && fallback === named.secondary) return refuse(`HighLevel's default model is ${fallback}, and llm.secondary names the same one. The two must differ.`, 'Name llm.primary too.');
  const retiring = rows.filter((m) => asked.includes(m.value) && isMap(m.deprecation)).map((m) => `HighLevel retires ${m.value}${typeof m.deprecation.effectiveAt === 'string' ? ` on ${m.deprecation.effectiveAt.slice(0, 10)}` : ''}${typeof m.deprecation.replacement === 'string' ? ` and names ${m.deprecation.replacement} instead` : ''}.`);
  return { refusal: null, notes: [], retiring, read: true, fallback, gone: missing(kept) };
}
/** One line on a stored model that is not offered any more. now: llm as the read after the save shows it. named: the models that the caller names. */
export function goneModelNote(gone, before, now, named) {
  if (!gone.length) return undefined;
  const moved = ['primary', 'secondary'].filter((k) => now && named?.[k] === undefined && (now[k] || null) !== (before?.[k] || null)).map((k) => `${before?.[k] || 'nothing'} became ${now[k] || 'nothing'}`);
  const sends = named ? `${now ? 'did' : 'does'} not send it back` : `${now ? 'sent' : 'sends'} no model`;
  return `HighLevel does not offer ${gone.join(' and ')} any more, which this bot has stored. This change ${sends}${!now ? (named ? ', and HighLevel drops what is not sent' : '') : moved.length ? `, ${named ? 'and it is gone' : 'but HighLevel put another one in its place'} at this save: ${moved.join(', ')}. Tell the user` : ', and the stored one stays'}. To choose one: update_convai_agent with llm; the list: ${HOW_TO_READ}.`;
}
