// bl-1584: HighLevel refused a write with 422 "property locationId should not exist", and raw_request said only "inspect the target". The
// same call was sent three times. When a 4xx answer names a field, the remediation says what to do with it. The forms below are those of the
// recorded refusals (knowledge/sniffs, 318 different answers with 400 or 422); names and values are made up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adviceForRefusal } from '../core/refused-fields.mjs';
import { TOOLS } from './helpers/tools.mjs';

const advice = (message, { method = 'POST', path = '/things/', body = {}, ...more } = {}) => adviceForRefusal({ statusCode: 422, message }, { method, path, body, ...more });

test('a field that should not exist: leave it out, there where it was sent', () => {
  assert.match(advice(['property color should not exist'], { body: { color: 'x', name: 'n' } }), /Leave out of the body: `color`\./);
  assert.match(advice(['property a should not exist', 'property b should not exist'], { body: { a: 1, b: 2 } }), /Leave out of the body: `a`, `b`\./);
  assert.match(advice('property a should not exist,property b should not exist', { body: { a: 1, b: 2 } }), /`a`, `b`/, 'one text with commas'); assert.match(advice(['colors.0.property alpha should not exist'], { body: { colors: [{ alpha: 1 }] } }), /`colors\.0\.alpha`/);
  assert.match(advice(['property limit should not exist'], { method: 'GET', path: '/things/?limit=5', body: undefined }), /Leave out of the address \(after the \?\): `limit`\./); assert.match(advice(['property limit should not exist'], { path: '/things/?limit=5', body: { name: 'n' } }), /Leave out of the address/); assert.match(advice(['"color" is not allowed'], { body: { color: 1 } }), /Leave out of the body: `color`\./);
});

test('locationId: also where it belongs', () => {
  const body = { locationId: 'LOC', name: 'n' }; const no = ['property locationId should not exist'];
  assert.match(advice(no, { method: 'PUT', path: '/calendars/C1', body }), /Leave out of the body: `locationId`.*the id in the address says already which sub-account/s);
  assert.match(advice(no, { path: '/workflow/LOC/tags', body, locationId: 'LOC' }), /the address names the sub-account already/); assert.match(advice(no, { path: '/things/?locationId=LOC', body, locationId: 'LOC' }), /the address names the sub-account already/);
  assert.match(advice(no, { path: '/things/?altId=L2&altType=location', body }), /the address names the sub-account already/); assert.match(advice(no, { method: 'PUT', path: '/things/T1', body, row: { path: '/things/{id}', query: [{ name: 'locationId' }] } }), /`\?locationId=…` in the address/);
  assert.match(advice(no, { path: '/things/', body }), /`\?locationId=…` in the address/); assert.match(advice(no, { path: '/things/', body, row: { query: [{ name: 'locationId' }] } }), /`\?locationId=…` in the address/);
  assert.match(advice(['locationId should not be empty', 'locationId must be a string'], { body: { name: 'n' } }), /Add to the body: `locationId` \(a text\).*the same id as the argument locationId/s); assert.match(advice(['locationId must be a string'], { body: { name: 'n' } }), /Add to the body: `locationId`/, 'it was not sent, so its type is not the fault');
  assert.match(advice(['locationId should not be empty'], { body }), /Add to the address \(after the \?\): `locationId`/, 'the body holds it already'); assert.match(advice('Location Guard: locationId is missing in query', { body: { name: 'n' } }), /Add to the address \(after the \?\): `locationId`/); assert.match(advice("The required field 'altId' is missing.", { method: 'GET', body: undefined }), /`altId`.*altType: "location"/s);
});

test('a field that is missing: add it, once, with its type', () => {
  for (const text of ['medium should not be empty', 'medium is required', "medium can't be undefined", "medium can't be undefined.", 'medium cannot be blank', 'medium is required and must be a non-empty string', 'Please provide a medium!', "The required field 'medium' is missing.", 'medium not provided.', '"medium" is required', 'Key "medium" is required in request query, params or body for flowguard.']) assert.match(advice([text], { body: { name: 'n' } }) ?? '', /Add to the body: `medium`/, text);
  const both = advice(['medium should not be empty', 'medium must be a string', 'size must be a number conforming to the specified constraints']); assert.match(both, /Add to the body: `medium` \(a text\), `size` \(a number, without quotes\)\./); assert.equal(both.split('`medium`').length, 2);
  assert.match(advice(['medium should not be empty'], { body: { medium: '' } }), /Fill in: `medium`/); assert.match(advice('projectId query parameter is required', { body: { name: 'n' } }), /Add to the address \(after the \?\): `projectId`/); assert.match(advice(['projectId should not be empty'], { method: 'GET', body: undefined }), /Add to the address/);
  for (const [text, names] of [['Either userId or calendarIds must be provided', /one of `userId`, `calendarIds`/], ['stepId or stepTestRefId is required', /one of `stepId`, `stepTestRefId`/], ['event_origin/locationId is required', /one of `event_origin`, `locationId`/]]) assert.match(advice(text, { body: { name: 'n' } }), names, text);
  assert.match(advice('url is required when dataType is URL', { body: { name: 'n' } }), /`url`/); assert.match(advice(['recurring.weekDays must be an array'], { body: { recurring: {} } }), /Add to the body: `recurring\.weekDays` \(a list\)/);
});

test('a field with another type, value or size', () => {
  const body = { a: 1, list: ['x'], in: { b: 'x' } };
  for (const [text, want] of [['a must be a string', /Send `a` as a text\./], ['a must be an array', /Send `a` as a list\./], ['a must be a boolean value', /Send `a` as true or false\./], ['a must be an object', /Send `a` as an object\./], ['a must be a valid ISO 8601 date string', /Send `a` as a date/], ['a must be a mongodb id', /Send `a` as an id/], ['in.b must be a number conforming to the specified constraints', /Send `in\.b` as a number, without quotes\./], ['each value in list must be a string', /Send each entry of `list` as a text\./],
    ['a must be one of the following values: RED, BLUE', /Give `a` one of the values that `detail` lists\./], ['a must be one of: red, blue', /one of the values that `detail` lists/], ['a must be a valid enum value', /Give `a` a value that HighLevel knows.*read a stored one/s], ['a must not be greater than 100', /Bring `a` inside the limit that `detail` names\./], ['a must be shorter than or equal to 50 characters', /inside the limit/], ['list must contain at least 2 elements', /inside the limit/], ['a cannot exceed 5', /inside the limit/]]) assert.match(advice([text], { body }) ?? '', want, text);
});

test('forms of single services: a list inside a text, a place in the words, nested, only in one case', () => {
  assert.match(advice('["property a should not exist","b should not be empty"]', { body: { a: 1 } }), /Leave out of the body: `a`\. Add to the body: `b`\./); assert.match(advice('{"status":422,"message":["pageId should not be empty","pageId must be a string"]}', { body: { name: 'n' } }), /Add to the body: `pageId` \(a text\)\./); assert.equal(advice('[1, 2'), null); assert.equal(advice('{"message":{"message":"x"}}'), null);
  assert.match(advice('LocationId is required (in body for POST/PUT, in query for GET/DELETE)', { body: { name: 'n' } }), /Add to the body: `locationId`/); assert.match(advice('LocationId is required in query or body', { method: 'GET', body: undefined }), /Add to the address \(after the \?\): `locationId`/); assert.match(advice('changes array is required', { body: { name: 'n' } }), /Add to the body: `changes` \(a list\)/);
  assert.match(advice(['filters.nested property filters must be either object or array'], { body: { filters: 'x' } }), /Send `filters` as an object\./); assert.match(advice(['details.r1.each value in nested property rows must be either object or array'], { body: { details: { r1: { rows: ['x'] } } } }), /Send each entry of `details\.r1\.rows` as an object\./);
  assert.match(advice(['personality is only allowed when bot type is one of: PROMPT_BASED_BOT', 'goal is only allowed when bot type is FORM'], { body: { personality: 'x', goal: 'y' } }), /`personality`, `goal`: only in the case that `detail` names\. Leave it out, or change the other field\./);
});

test('several faults in one answer: each one is said, and that the same request is refused again', () => {
  const text = advice(['property formId should not exist', 'medium should not be empty', 'medium must be a string', 'unit must be one of the following values: a, b'], { body: { formId: 'x', unit: 'q' } });
  assert.match(text, /^HighLevel refused this request and names what is wrong/); assert.match(text, /`formId`.*`medium`.*`unit`/s); assert.match(text, /same request.*refused again/); assert.ok(text.length < 600, String(text.length));
  assert.ok(advice(Array.from({ length: 60 }, (_, i) => `property name${'x'.repeat(i % 20)}${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 7) % 26))} should not exist`)).length < 700); assert.match(advice(['property a should not exist', 'Something else is wrong here']), /`detail` says more/);
});

test('no field is named: no advice', () => {
  for (const message of ['Contact not found', 'Bad Request Exception', 'Cannot GET /things/1', 'Request failed with status code 400', 'Funnel not found', 'Moving a opportunity backward in the pipeline is not allowed.', 'No Employee found for the id: 5', '', null, undefined, 5, { a: 1 }, [], [{ a: 1 }], 'Either way is required']) assert.equal(advice(message), null, JSON.stringify(message));
  for (const json of [null, undefined, 'text', [], 5]) assert.equal(adviceForRefusal(json, { method: 'POST', path: '/x', body: {} }), null); assert.match(adviceForRefusal({ error: ['property a should not exist'] }, { method: 'POST', path: '/x', body: { a: 1 } }), /`a`/); assert.match(adviceForRefusal({ statusCode: 400, error: 'Bad Request', msg: 'a is required' }, { method: 'POST', path: '/x', body: {} }), /`a`/);
});

test('no value from the answer stands in the advice, and a name that could be a value is not shown', () => {
  const pit = ['pit-', '1a2b3c4d-'.repeat(4), 'ab'].join(''); const login = ['ey', 'J'.repeat(12), 'q'.repeat(30)].join(''); const id = 'aB3'.repeat(8);
  const short = ['ey', 'J'.repeat(8), 'q'.repeat(16)].join('');
  for (const secret of [pit, login, short, 'abc.'.repeat(30).slice(0, -1), id, 'x'.repeat(80), 'a person@name']) for (const text of [`property ${secret} should not exist`, `${secret} must be a string`, `${secret} is required`, `a must be one of the following values: ${secret}`, `Either ${secret} or b must be provided`]) { const said = advice([text], { body: { [secret]: 1, a: 1 } }) ?? ''; assert.equal(said.includes(secret), false, text.slice(0, 40)); }
  assert.match(advice([`property ${pit} should not exist`], { body: { [pit]: 1 } }), /a field whose name is not shown/); assert.match(advice(['property apiKey should not exist'], { body: { apiKey: 'x' } }), /`apiKey`/, 'the name of a secret field is a name');
});

const raw = async (response, args) => { const gw = { loc: 'LOC', call: async () => response }; return TOOLS.find((t) => t.name === 'raw_request').handler({ locationId: 'LOC', confirm: true, ...args }, { state: {}, makeGw: () => gw }); };
test('raw_request says it, for a write and for a read; without a named field the old text stays', async () => {
  const no = { ok: false, status: 422, json: { statusCode: 422, message: ['property locationId should not exist'] } };
  const r = await raw(no, { method: 'PUT', path: '/calendars/C1', body: { locationId: 'LOC', name: 'n' } }); assert.equal(r.ok, false); assert.equal(r.code, 'VALIDATION_FAILED'); assert.match(r.remediation, /Leave out of the body: `locationId`/); assert.match(r.detail, /should not exist/); assert.equal(r.data.partialProgress.write.acknowledged, false);
  const get = await raw({ ok: false, status: 400, json: { message: 'locationId is required' } }, { method: 'GET', path: '/links/search' }); assert.match(get.remediation, /Add to the address \(after the \?\): `locationId`/);
  const closed = await raw({ ok: false, status: 403, json: { message: 'LocationId is missing in query' } }, { method: 'GET', path: '/links/' }); assert.match(closed.remediation, /Add to the address \(after the \?\): `locationId`/); assert.match((await raw({ ok: false, status: 403, json: { message: 'No access' } }, { method: 'GET', path: '/links/' })).remediation, /permission/); assert.match((await raw({ ok: false, status: 401, json: { message: 'token is required' } }, { method: 'GET', path: '/links/' })).remediation, /401/);
  for (const [status, json] of [[404, { message: 'Contact not found' }], [500, { message: 'property a should not exist' }], [422, {}]]) assert.match((await raw({ ok: false, status, json }, { method: 'PUT', path: '/things/1', body: { a: 1 } })).remediation, /Inspect the target resource|unclear|Read first/, String(status));
  assert.doesNotMatch((await raw({ ok: false, status: 500, json: { message: 'a is required' } }, { method: 'GET', path: '/things/' })).remediation, /names what is wrong/);
  const list = await raw(no, { method: 'POST', path: '/things/', body: '{"locationId":"LOC"}' }); assert.match(list.remediation, /Leave out of the body/, 'a body that is a text of JSON');
});
