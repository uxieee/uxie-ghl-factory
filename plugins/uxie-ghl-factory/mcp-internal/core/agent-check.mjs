// The reads behind the check of an AI agent (engines/ai/agent-check.mjs holds the rules). Each thing is read once for a call, and only when an agent
// uses it. A read that fails, or an answer that nobody can judge, is null and stands in notChecked: never "fine".
// actionRefusal() asks the same rules before a tool saves an action.
import { checkAgent, needsOf, verdict, KINDS, placeholderFaults, calendarsOf, calendarFault } from '../../engines/ai/agent-check.mjs';
import { CODES, fail } from './errors.mjs';

const MOST_AGENTS = 25, MOST_LOOKUPS = 60, PAGE = 50;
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
    actions: (agentId) => read(ai, `/ai-employees/actions/search?employeeId=${enc(agentId)}&skip=0&limit=${PAGE}`),
    async calendar(id) {
      const r = await read(backend, `/calendars/?locationId=${loc}&showDrafted=true&showThirdParty=true`), rows = r.json?.calendars; if (!r.ok || !Array.isArray(rows) || !rows.length) return unread(r, 'the list of calendars came back empty or in another form');
      const row = rows.find((c) => idOf(c) === id); return row === undefined || row.deleted === true ? { state: 'missing' } : typeof row.isActive === 'boolean' ? { state: row.isActive ? 'on' : 'off' } : { state: null, why: 'the list does not say if a calendar is on' };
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
      const s = await read(backend, `/locations/${loc}/tags/search?query=${enc(name)}&limit=${PAGE}&skip=0`); if (!s.ok || !Array.isArray(s.json?.tags)) return unread(s, 'the search for a tag came back in another form');
      const second = judge(named(s)); return second ? { state: second } : s.json.tags.length < PAGE ? { state: 'missing' } : { state: null, why: 'the search for a tag has more than one page' };
    },
    async model(id) {
      const r = await read(ai, `/ai-employees/employees/models?locationId=${loc}`), rows = r.json?.models; if (!r.ok || !Array.isArray(rows) || !rows.some((m) => m?.default === true)) return unread(r, 'the list of models came back in another form');
      const row = rows.find((m) => m?.value === id); return { state: !row ? 'gone' : isMap(row.deprecation) ? { retires: typeof row.deprecation.effectiveAt === 'string' ? row.deprecation.effectiveAt : null, instead: typeof row.deprecation.replacement === 'string' ? row.deprecation.replacement : null } : 'offered' };
    },
  };
}

/** The action records of a chat bot: HighLevel groups them by type and leaves the details flat. */
const actionsIn = (json) => (Array.isArray(json?.data) ? json.data : []).filter(isMap).flatMap((g) => (Array.isArray(g.actions) ? g.actions : [g]).filter(isMap).map(({ id, _id, name, type, details, ...flat }) => ({ id: id ?? _id ?? null, name: typeof name === 'string' ? name : null, type: g.type, details: isMap(details) ? details : flat })));

const LOOKS = { calendar: ['the calendars', 'nobody looked if a booking calendar is on'], workflow: ['some workflows', 'nobody looked if a workflow that an agent starts is published'], widget: ['some chat widgets', 'nobody looked if a channel is fixed to a deleted widget'], tag: ['the tags', 'nobody looked if somebody has the tags of a channel'], model: ['the models', 'nobody looked if HighLevel still offers the model'] };
const SURFACES = { conversation_ai: 'the chat agents', voice_ai: 'the voice agents', agent_studio: 'the Managed Agents' };

/** bundle: the answer of getAiConfigurationBundle. → { checks, agents: one short line for each, records: the actions of each chat agent } */
export async function checkBundle({ bundle, agentId = null, states }) {
  const alone = agentId !== null && Object.values(bundle.components).some((c) => (c.items ?? []).length), records = new Map(), notChecked = [], miss = (what, why, therefore) => { const same = notChecked.find((x) => x.what === what && x.why === why); if (!same) notChecked.push({ what, why, therefore }); }, findings = [], agents = []; let looked = 0, chats = 0;
  for (const [surface, component] of Object.entries(bundle.components)) {
    const items = (component.items ?? []).filter((item) => item.tombstone !== true);
    const lost = component.errors.find((e) => e.phase === 'discovery'); if (!alone && (!component.items || lost)) miss(items.length ? `a part of ${SURFACES[surface]}` : SURFACES[surface], lost?.detail ?? 'the list could not be read', 'nobody looked at them');
    for (const item of items) {
      const { detail } = item, name = detail?.name ?? detail?.agentName ?? detail?.config?.name ?? item.row?.name ?? item.row?.agentName ?? null, label = `${SURFACES[surface].replace('the ', '').replace(/s$/, '')} ${JSON.stringify(name ?? item.id)}`;
      const chat = surface === 'conversation_ai', line = { id: item.id, name, surface, mode: (chat ? detail?.mode : detail?.agentStatus ?? detail?.status) ?? null }; agents.push(line);
      if (!item.detailRead) { miss(label, 'its settings could not be read', 'nobody looked at this agent'); continue; }
      let actions = chat ? null : [], rows = null;
      if (chat) {
        if ((chats += 1) > MOST_AGENTS) { if (chats === MOST_AGENTS + 1) miss(`${label} and every chat agent after it`, `one call looks at ${MOST_AGENTS}`, 'call again with its agentId'); continue; }
        const pointers = Array.isArray(detail.actions) ? detail.actions.map(idOf) : null;
        if (pointers && !pointers.length) actions = [];
        else {
          const r = await states.actions(item.id); actions = r.ok && Array.isArray(r.json?.data) ? actionsIn(r.json) : null; const gone = (pointers ?? []).filter((id) => !(actions ?? []).some((a) => a.id === id));
          if (!actions || gone.length) miss(`${actions ? `${gone.length} of the actions` : 'the actions'} of ${label}`, !r.ok ? r.why : actions ? 'the list does not hold them' : 'the list came back in another form', 'nobody looked at its handover, booking and workflows');
        }
        records.set(item.id, actions);
        rows = item.routingRead ? item.routing : null; if (!rows) miss(`the channels of ${label}`, 'the deployment rows could not be read', 'nobody looked at its channels and tags');
        line.on = rows ? rows.filter((r) => r?.enabled === true).map((r) => r.channel) : null; line.actions = actions ? actions.map((a) => a.name ?? a.type) : null;
      }
      const agent = { surface, id: item.id, name, detail, actions, rows, outbound: item.outboundRead ? item.outbound : null }, facts = {}; looked += 1;
      for (const [kind, ids] of Object.entries(needsOf(agent))) { const known = new Map(); for (const id of new Set(ids)) { const { state, why } = await states[kind](id); known.set(id, state); if (state === null) miss(LOOKS[kind][0], why, LOOKS[kind][1]); } facts[kind] = (id) => known.get(id) ?? null; }
      findings.push(...checkAgent(agent, facts));
    }
  }
  return { checks: { says: verdict({ findings, notChecked, agents: looked }), findings, notChecked, checked: Object.keys(KINDS) }, agents, records };
}

// ---- before a save ----

/** A body of POST or PUT /ai-employees/actions or /voice-ai/actions in the form of the rules. */
const ruleForm = (body) => (!isMap(body) ? null : body.actionType === 'APPOINTMENT_BOOKING' ? { type: 'appointmentBooking', name: body.name, details: body.actionParameters } : { type: body.type, name: body.name, details: body.details });
export const ACTION_ROUTE = /^\/(?:ai-employees|voice-ai)\/actions(?:\/[^/]+)?\/?$/i;
/**
 * Refuses an action that a person would notice: braces in the text of a handover or stop, and a booking calendar that is missing or off.
 * → { refusal: or null, notes: what nobody could read, read: were the calendars asked for }
 */
export async function actionRefusal(bodies, states) {
  const faults = [], notes = []; let read = false;
  for (const action of bodies.map(ruleForm).filter(Boolean)) {
    const at = (place) => `action ${JSON.stringify(action.name ?? action.type)}, ${place}`; faults.push(...placeholderFaults(action).map((f) => ({ ...f, place: at(f.place) })));
    if (action.type === 'appointmentBooking') for (const { place, id } of calendarsOf(action.details)) { read = true; const { state, why } = await states.calendar(id), f = calendarFault(state, id); if (f) faults.push({ ...f, place: at(place) }); else if (state === null) notes.push(`Nobody could read if the calendar ${id} is on (${why}). Look at it before the bot goes live.`); }
  }
  if (!faults.length) return { refusal: null, notes: [...new Set(notes)], read };
  return { refusal: { ...fail(CODES.VALIDATION_FAILED, faults.map((f) => `${f.place}: ${f.says}`).join(' '), `Nothing was written. ${[...new Set(faults.map((f) => f.repair))].join(' ')} Then send the call again.`), data: { faults: faults.map(({ code, place, says, repair }) => ({ code, place, says, repair })) } }, notes };
}
