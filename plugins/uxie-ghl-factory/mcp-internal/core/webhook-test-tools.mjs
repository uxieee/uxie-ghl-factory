// bl-312: run the drawer Test of a custom webhook, then store the sample on the step.
// The test call SENDS the request. It does not store the sample. A later write of webhookResponse is kept (live 2026-12-25).
//
// What is stored: the answer, as the drawer of HighLevel stores it, because the next steps are mapped to its fields. Only the
// text of a field that clearly holds a secret is replaced by a word, and the answer of the tool names that field. Nothing is
// refused for the way it looks: the request has gone out by then, and "run it again" would send it a second time.
import { z } from 'zod';
import { ok, fail, fromHttp, CODES, namesSecret, isSecretKey, isSecretShapedValue, scrubSecrets, REDACTED } from './errors.mjs';
import { hideTokens } from './sent-tokens.mjs';
import { sendClassFor, sendClassWithToken, requireSendAck } from './send-class.mjs';
import { editCommitBody } from '../../skills/create-ghl-workflow/engine/edit.mjs';

export const HIDDEN = '(hidden)';
const ANYWHERE = /\b[Bb]earer\s+[A-Za-z0-9._~+/=-]{16,}|\b[Bb]asic\s+(?=[A-Za-z0-9+/]*\d)[A-Za-z0-9+/]{16,}={0,2}|\beyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?|\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}|\bsk-(?:proj|ant)-[\w-]{20,}|\bwhsec_[A-Za-z0-9+/=]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;
/** One word of eight letters or more. "Basic", "yes" or a sentence under such a name is no secret. */
const isOneWord = (v) => v.length >= 8 && !/\s/.test(v.trim());
/** `refresh` and `access` are ordinary words too, so their value has to look like a token. */
/** A place in a list, a number of tokens, a person: they only sound like a secret. */
// `page_token` alone is the name that Facebook gives to the key of a page, so only a name that says "the next one" is a place in a list.
const SOUNDS_LIKE = /(prev(ious)?[-_ ]?page|(next|cursor|continuation|sync)([-_ ]?page)?)[-_ ]?token$|tokens?[-_ ]?(used|count|limit|total|left)$|^(total|max|used)[-_ ]?tokens?$|^secretar/i;
/** A file in a store under `key`, and a picture of a signature: an address without anything behind a question mark. */
const isFile = (name, v) => (/^key$/i.test(name) && /^[\w./-]+\/[\w.-]+\.[a-z0-9]{2,5}$/i.test(v)) || (/^signature$/i.test(name) && /^https:\/\/[^\s?#@]+\.(png|jpe?g|svg|webp|gif)$/i.test(v));
const FACEBOOK = /\bEAA[A-Za-z0-9]{30,}/g;
const isTokenName = (name, v) => /^(refresh|access)$/i.test(name) && v.length >= 20;

/** The answer of the webhook with the clear secrets taken out: {value, hidden: ['data.token', …]}. */
export function hideSecrets(value, at = 'data') {
  const hidden = [];
  const walk = (v, name, path) => {
    if (typeof v === 'string') {
      if (v && ((namesSecret(name) && !SOUNDS_LIKE.test(name) && !isFile(name, v) && isOneWord(v)) || (isTokenName(name, v) && isOneWord(v)) || isSecretShapedValue(v))) { hidden.push(path); return HIDDEN; }
      // An answer inside a text: {"body": "{\"token\": …}"}. It is written again only when something in it was hidden.
      if (/^\s*[[{]/.test(v)) try { const at0 = hidden.length, inner = walk(JSON.parse(v), name, path); if (hidden.length > at0) return JSON.stringify(inner); } catch { /* no JSON: read as a text */ }
      const text = hideTokens(v.replace(ANYWHERE, HIDDEN).replace(FACEBOOK, HIDDEN)).split(REDACTED).join(HIDDEN);
      if (text !== v) hidden.push(path);
      return text;
    }
    if (typeof v === 'number' && /^(password|passcode)$/i.test(name)) { hidden.push(path); return HIDDEN; }
    if (Array.isArray(v)) return v.map((x, i) => walk(x, name, `${path}[${i}]`));
    if (v && typeof v === 'object') {
      // {key: 'X-Api-Key', value: '…'}: the name stands beside the value.
      const pair = typeof v.value === 'string' ? [v.key, v.name].find((n) => typeof n === 'string' && namesSecret(n)) : undefined;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k === 'value' && pair ? pair : k === 'key' && 'value' in v ? '' : /^(value|data|secret)$/i.test(k) && isSecretKey(name) ? name : k, `${path}.${k}`)]));
    }
    return v;
  };
  return { value: walk(value, '', at), hidden };
}

const MEDIA = /^\s*([\w.+-]+\/[\w.+-]+)\s*(?:;.*)?$/;
/** Of the headers only the type of the answer: the others carry cookies and ids, and no later step can use them. */
const headersOf = (raw) => Object.fromEntries(Object.entries(raw ?? {}).flatMap(([name, v]) => {
  const media = /^content-type$/i.test(name) && typeof v === 'string' ? MEDIA.exec(v)?.[1] : null;
  return media ? [[name, media]] : [];
}));
/** The address without the values behind the question mark: a key can stand there. */
const shownUrl = (url) => (typeof url === 'string' ? url.replace(/([?&][^=&#]+=)[^&#]*/g, '$1…').replace(/\/\/[^/@\s]*@/, '//…@') : null);

const sorted = (value) => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
  return value;
};
const sameStored = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

const answerOf = (json) => {
  if (!json || typeof json !== 'object') return {};
  const inner = json.json && typeof json.json === 'object' && json.status == null && json.data == null ? json.json : json;
  if (inner.data && typeof inner.data === 'object' && (inner.status != null || inner.headers)) return inner;
  if (inner.status != null && inner.data == null) {
    const data = Object.fromEntries(Object.entries(inner).filter(([name]) => !/^(?:status|headers)$/i.test(name)));
    return { status: inner.status, data, headers: inner.headers ?? {} };
  }
  return inner;
};

export function makeWebhookTestTools(deps) {
  const { describe, schema, guard } = deps;
  return [
    {
      name: 'test_custom_webhook',
      description: describe('test_custom_webhook',
        'Run the drawer Test of a custom webhook step, then store the sample on that step. '
        + 'The test SENDS the request for real. Without confirm it asks first and sends nothing. '
        + 'A successful test with a status below 400 is written as webhookResponse, then a separate read shows the stored sample. The text of a clear secret (a token, a password) is stored as "(hidden)", and the answer names those fields. '
        + 'A failed test stores nothing.'),
      inputSchema: schema({
        locationId: z.string(),
        workflowId: z.string(),
        stepId: z.string(),
        contactId: z.string(),
        confirm: z.boolean().optional(),
        acknowledge: z.string().optional(),
      }),
      capabilities: [
        { method: 'GET', path: '/workflow/{loc}/{wid}' },
        { method: 'POST', path: '/workflow/{loc}/run-single-action' },
        { method: 'PUT', path: '/workflow/{loc}/{wid}' },
      ],
      handler: async (args, handlerDeps) => guard(async () => {
        const loc = encodeURIComponent(args.locationId);
        const wid = encodeURIComponent(args.workflowId);
        const gw = handlerDeps.makeGw({ loc: args.locationId, state: handlerDeps.state });
        const wf = await gw.call('GET', `/workflow/${loc}/${wid}`);
        if (!wf.ok) return fromHttp(wf.status, wf.json);
        const step = (wf.json?.workflowData?.templates ?? []).find((t) => t.id === args.stepId);
        if (!step) return fail(CODES.VALIDATION_FAILED, `no step '${args.stepId}' in this workflow`, 'Use the step id of a custom_webhook step.');
        if (step.type !== 'custom_webhook') return fail(CODES.VALIDATION_FAILED, `step '${args.stepId}' is ${step.type}, not custom_webhook`, 'Use the step id of a custom_webhook step.');
        const body = { type: 'custom_webhook', contactId: args.contactId, locationId: args.locationId, attributes: step.attributes };
        const path = `/workflow/${args.locationId}/run-single-action`;
        const sendClass = sendClassFor('POST', path, body);
        const preview = {
          workflowId: args.workflowId,
          stepId: args.stepId,
          contactId: args.contactId,
          url: shownUrl(step.attributes?.url),
          sends: true,
          note: 'This test SENDS the request. A successful answer is then stored on the step. The test call itself does not store the sample.',
          ...(sendClass ? { sendClass: sendClassWithToken(sendClass, { method: 'POST', path, wireBody: body }) } : {}),
        };
        if (args.confirm !== true) {
          return { ...fail(CODES.CONFIRM_REQUIRED, 'test_custom_webhook preview is ready; no request was sent.', 'Repeat with confirm:true and acknowledge set to data.preview.sendClass.ackToken. The test SENDS the request.'), data: { preview } };
        }
        const ackRefusal = requireSendAck(args, sendClass, { method: 'POST', path, wireBody: body });
        if (ackRefusal) return ackRefusal;

        /** A call that ends without an answer is an answer too: the words below have to say what is out by then. */
        const ask = async (...call) => { try { return await gw.call(...call); } catch { return { ok: false, status: 0, json: null }; } };
        const http = (r) => (r.status ? `HTTP ${r.status}` : 'no answer');
        const sent = await ask('POST', `/workflow/${loc}/run-single-action`, body);
        if (!sent.ok) {
          // 408 is a timeout: the request can be out.
          if (sent.status >= 400 && sent.status < 500 && sent.status !== 408) { const why = fromHttp(sent.status, sent.json); return { ...why, remediation: `HighLevel refused the test, so no request went out and nothing was stored. ${why.remediation ?? ''}`.trim() }; }
          return { ...fail(CODES.VERIFY_UNCLEAR, `Nobody knows if the request went out: HighLevel gave ${http(sent)} to the test. Nothing was stored.`, 'Look at the other side, if the request arrived there. Another test SENDS it again: ask the person first.'), data: { answer: 'unclear', sent: 'unknown' } };
        }
        const answer = answerOf(sent.json);
        const status = typeof answer.status === 'number' ? answer.status : Number.NaN;
        const sample = hideSecrets(answer.data ?? {});
        const went = { sent: true, status: Number.isFinite(status) ? status : null, data: sample.value, ...(sample.hidden.length ? { hidden: sample.hidden } : {}) };
        /** From here on the request is out. Whatever goes wrong, the answer says so, and gives what came back. */
        const notStored = (code, what, next) => ({ ...fail(code, `The request went out and was answered${Number.isFinite(status) ? ` (HTTP ${status})` : ''}. ${what}`, next), data: scrubSecrets({ answer: Number.isFinite(status) && code === CODES.VALIDATION_FAILED ? 'received' : 'unclear', ...went }) });
        const LOOK = 'Read the step with export_workflow before anything else. Another test SENDS the request again: ask the person first.';
        if (!Number.isFinite(status) || status >= 400) {
          return notStored(CODES.VALIDATION_FAILED, `The webhook test answered ${Number.isFinite(status) ? status : 'no status'}, so the sample was not stored.`, 'data shows what came back. Repair the webhook or its address first. Another test SENDS the request again.');
        }

        const fresh = await ask('GET', `/workflow/${loc}/${wid}`);
        if (!fresh.ok) return notStored(CODES.VERIFY_UNCLEAR, `The workflow could not be read after it (${http(fresh)}), so the sample was not stored.`, LOOK);
        const stepOf = (doc) => (doc?.workflowData?.templates ?? []).find((t) => t.id === args.stepId);
        if (!stepOf(fresh.json)) return notStored(CODES.VALIDATION_FAILED, 'The step is gone from the workflow since, so the sample was not stored.', LOOK);
        const wanted = { selectedContact: args.contactId, isSampleRequested: true, loading: false, status, data: sample.value, headers: headersOf(answer.headers) };
        const templates = fresh.json.workflowData.templates.map((t) => (t.id !== args.stepId ? t : { ...t, attributes: { ...t.attributes, webhookResponse: wanted } }));
        const put = await ask('PUT', `/workflow/${loc}/${wid}`, editCommitBody(fresh.json, templates, { createdSteps: [], modifiedSteps: [args.stepId], deletedSteps: [] }, gw.uid));
        if (!put.ok) return notStored(put.status >= 400 && put.status < 500 ? CODES.VALIDATION_FAILED : CODES.VERIFY_UNCLEAR, `HighLevel gave ${http(put)} to the save of the sample${put.status >= 400 && put.status < 500 ? ', so it was not stored' : ', so nobody knows if it is stored'}.`, LOOK);

        const back = await ask('GET', `/workflow/${loc}/${wid}`);
        if (!back.ok) return notStored(CODES.VERIFY_UNCLEAR, `The save was accepted, and the read after it failed (${http(back)}), so nobody knows if the sample is stored.`, LOOK);
        const stored = stepOf(back.json)?.attributes?.webhookResponse ?? {};
        // The version moves with every save. Without it an older sample with the same words would count as ours.
        const moved = Number(back.json?.version) > Number(fresh.json?.version);
        const isStored = moved && stored.loading !== true && ['selectedContact', 'isSampleRequested', 'status'].every((k) => stored[k] === wanted[k]) && sameStored(stored.data ?? {}, wanted.data) && sameStored(stored.headers ?? {}, wanted.headers);
        if (!isStored) return notStored(CODES.VERIFY_FAILED, 'The save was accepted, but a separate read does not show the sample.', LOOK);
        return ok({
          workflowId: args.workflowId,
          stepId: args.stepId,
          status,
          isSampleRequested: true,
          selectedContact: args.contactId,
          data: wanted.data,
          ...(sample.hidden.length ? { hidden: sample.hidden } : {}),
          note: `The test ran and the sample is stored. A separate read showed it.${sample.hidden.length ? ` In ${sample.hidden.length} field(s), named under hidden, the word "${HIDDEN}" is stored in place of a secret (this answer can show it as redacted). A later step can still use the field, and a real run gets the real value.` : ''}`,
        });
      }),
    },
  ];
}
