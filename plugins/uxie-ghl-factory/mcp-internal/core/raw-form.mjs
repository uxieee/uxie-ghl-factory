// raw_request with asForm:true: plain form fields (multipart/form-data) and no file. The app sends some requests this way, and HighLevel reads them only so.
// The caller gives the body as an object, and every check of the server judges that object. Only the gateway makes the form out of it, at the last step.
//
//   formFault({method, path, host, body})  why this request does not go as a form: {message, hint}, or null
//   flatOf(body, account)                  the same request as one flat object, for the checks that look at the top of a body. The account stands in a header of the request
//   formOf(body)                           the FormData: a text as it is, an object as JSON
import { cleanPath } from './send-class.mjs';

const isMap = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The only requests that go as a form, and their parts. `flat` is the part that holds the object itself. */
const FORMS = [
  // The window for a booking, when somebody fills in its form (code of the app, 2026-12-30). Without a form the app sends the same booking as JSON.
  { method: 'POST', route: '/calendars/bookings/create', parts: { bookingData: 'object', formId: 'id', formData: 'object' }, flat: 'bookingData' },
];
const LIST = FORMS.map((f) => `${f.method} ${f.route}`).join(', ');
/** The app takes the account out of these places and names it in the header `locationId`. */
const NO_ACCOUNT = ['locationId', 'subAccountId'];

export function formFault({ method, path, host = 'workflow', body }) {
  const no = (message, hint) => ({ message: `${message}. Nothing was sent.`, hint });
  const form = FORMS.find((f) => f.method === method && cleanPath(path) === f.route);
  if (!form || path !== form.route || host !== 'workflow') return no(`asForm goes only with ${LIST}, on the default host and without a query`, 'Send every other request without asForm: its body goes as JSON. A file goes through the tools for files, such as upload_media.');
  const names = Object.keys(form.parts), shape = `body is {${names.map((n) => `${n}: ${form.parts[n] === 'id' ? '"<id>"' : '{…}'}`).join(', ')}}`;
  if (!isMap(body) || Object.keys(body).length !== names.length || !names.every((n) => Object.hasOwn(body, n))) return no(`a form for ${form.route} has exactly the parts ${names.join(', ')}`, `${shape}. The server writes the objects as text itself.`);
  const bad = names.find((n) => (form.parts[n] === 'id' ? typeof body[n] !== 'string' || !/^[\w-]{10,40}$/.test(body[n]) : !isMap(body[n]) || !Object.keys(body[n]).length));
  if (bad) return no(`the part ${bad} is ${form.parts[bad] === 'id' ? 'no id' : 'no object with values'}`, `${shape}. Give an object and not a text, so that the server can check what it holds.`);
  // A part named again inside the flat part would hide the outer one from the checks, and the outer one goes out.
  const twice = Object.keys(body[form.flat]).find((k) => names.some((n) => n.toLowerCase() === k.toLowerCase()));
  if (twice !== undefined) return no(`${form.flat} holds a field with the name of a part (${names.find((n) => n.toLowerCase() === twice.toLowerCase())})`, `${shape}. Each part stands once, beside ${form.flat} and not in it.`);
  const main = body[form.flat], slot = isMap(main.selectedSlotInfo) ? main.selectedSlotInfo : {};
  if ([main, slot, ...[slot.services].flat().filter(isMap)].some((o) => NO_ACCOUNT.some((k) => Object.hasOwn(o, k)))) return no(`${form.flat} names a sub-account (${NO_ACCOUNT.join(' or ')})`, 'Leave these fields out of the form, as the app does: the server names the sub-account in the header, from the argument locationId.');
  return null;
}

export function flatOf(body, account) {
  if (!isMap(body)) return body; const { flat } = FORMS.find((f) => isMap(body[f.flat])) ?? {};
  if (!flat) return { ...body, locationId: account };
  const beside = Object.fromEntries(Object.entries(body).filter(([k]) => k !== flat)), inside = Object.keys(body[flat]);
  // formFault refuses this before. No check may ever see less than what goes out.
  if (inside.some((k) => k === flat || k === 'locationId' || Object.hasOwn(beside, k))) throw new Error('a form names one part twice; nothing was sent');
  return { ...beside, ...body[flat], locationId: account };
}

export function formOf(body) {
  const form = new FormData(); for (const [name, value] of Object.entries(body)) form.append(name, typeof value === 'string' ? value : JSON.stringify(value));
  return form;
}
