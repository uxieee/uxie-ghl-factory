// How search_endpoints and search_step_types weigh the words of a question. Pure: no file, no account.
//
// The first scorer counted every word the same and looked for pieces of words. So "contact" weighed as much as
// "gift card", "form" was found inside "platform", and an owner who says "bill" never met a row that says "invoice".
// Here a rare word weighs more than a common one, only whole words count (a simple stem joins singular and plural),
// and a word of an owner also asks for HighLevel's own word for the same thing, at a lower weight.

const STOP = new Set(('a an the to of for and or in on with my me i it its is are was be been that this these those when how do does did '
  + 'we our us you your they their them he she his her can could want wants would like need needs please should will shall may might must '
  + 'at by from as into onto out up so if than then there here has have had get gets got all any some each every one ones what which who whom whose why where '
  + 'not no yes also just only about after before again still too very more most much many lot own same other another ' ).trim().split(/\s+/));

/** One form for singular and plural and the common endings of a verb. It only has to be the same on both sides. */
export function stem(w) {
  let s = w; if (s === 'news') return s;
  if (s.length > 4 && s.endsWith('ies')) s = s.slice(0, -3) + 'y';
  else if (s.length > 4 && /(ss|sh|ch|x|z)es$/.test(s)) s = s.slice(0, -2);
  else if (s.length > 3 && s.endsWith('s') && !/(ss|us|is)$/.test(s)) s = s.slice(0, -1);
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3);
  else if (s.length > 4 && s.endsWith('ed')) s = s.slice(0, -2);
  if (s.length > 4 && /([bdgmnprt])\1$/.test(s)) s = s.slice(0, -1); // stopp(ed), plann(ing)
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1);
  return s;
}

/** The words of a text or a path, with camelCase taken apart: `/customFields/{id}` gives custom, field, id. */
export const wordsOf = (text) => String(text ?? '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase()
  .split(/[^a-z0-9]+/).filter((w) => w.length > 1);
export const stemsOf = (text) => wordsOf(text).filter((w) => !STOP.has(w)).map(stem);

// The words of an owner beside the words of HighLevel. A line works from left to right only: a question about a "guest"
// also asks for "contact", and a question about a "contact" does not ask for "guest". Add a line only for a word that
// means the same thing in every trade.
const SAME = `
customer client lead person people guest patient student buyer shopper member = contact
booking book reservation visit slot = appointment calendar
appointment = calendar event
deal sale job = opportunity
stage = pipeline
bill = invoice
quote offer = estimate
contract agreement signature sign = document proposal
text texting = sms message
sms = message
mail newsletter mailing = email campaign
chat inbox talk = conversation message
website site homepage = funnel page website
landing = funnel page
shop = store product
goods article = product item
dish meal food = item menu
soldout stock = inventory availability
voucher = coupon gift
review rating star feedback = reputation review
bot chatbot robot = agent conversation ai
assistant = agent ai
phone = call number voice
picture photo image logo = media image file
video film = media video
staff employee team worker colleague = user
automation flow = workflow
class lesson course training = course membership
reward bonus = loyalty point
partner referral = affiliate
money income revenue earning = payment transaction revenue
paid pay = payment
colour color look design font = style theme colour color
hour opening = availability schedule hour
statistic number figure result report = analytic stat report
picker choice option = option dropdown
address = url link address
qr = qr code
label = tag
note comment = note comment
reminder = notification reminder
alert = notification
knowledge faq = knowledge base
rename = name update edit
change edit modify adjust correct = update edit change
make add new write build = create
erase remove cancel throw = delete remove
show see list look find check read = list get
switch turn enable disable activate = active status enable toggle
pause stop hold = pause stop
copy clone duplicate = duplicate clone copy
send = send
again repeat resend = resend retry
`;
export const OWNER_WORDS = new Map();
for (const line of SAME.trim().split('\n')) {
  const [left, right] = line.split('=').map((s) => s.trim().split(/\s+/).map(stem));
  for (const w of left) OWNER_WORDS.set(w, [...new Set([...(OWNER_WORDS.get(w) ?? []), ...right])].filter((x) => x !== w));
}

/** The words of a question, each with the words that mean the same: [{word, also}]. */
export function questionOf(text) {
  const seen = new Set(), out = [];
  for (const w of stemsOf(String(text ?? '').replace(/\bsold[ -]out\b/gi, 'soldout'))) if (!seen.has(w)) { seen.add(w); out.push({ word: w, also: OWNER_WORDS.get(w) ?? [] }); }
  return out;
}

/** An index over rows. `fieldsOf(row)` gives [[text, weight], ...]. */
export function indexOf(rows, fieldsOf) {
  const docs = rows.map((row) => {
    const at = new Map(); let length = 0;
    for (const [text, weight] of fieldsOf(row)) {
      const here = new Map(); for (const w of stemsOf(text)) here.set(w, (here.get(w) ?? 0) + 1);
      for (const [w, n] of here) { at.set(w, (at.get(w) ?? 0) + weight * (n / (n + 0.5))); }
      length += weight * Math.min(here.size, 40);
    }
    return { row, at, length };
  });
  const seenIn = new Map(); for (const d of docs) for (const w of d.at.keys()) seenIn.set(w, (seenIn.get(w) ?? 0) + 1);
  const mean = docs.reduce((n, d) => n + d.length, 0) / (docs.length || 1);
  const rare = (w) => { const n = seenIn.get(w) ?? 0; return n ? Math.log(1 + (docs.length - n + 0.5) / (n + 0.5)) : 0; };
  return { docs, rare, mean };
}

const ALSO = 0.55, LONG = 0.35, FULL = 1.6;
/** How well one row answers the question. 0 when no word of the question, or of its meaning, stands there. */
export function scoreOf(index, doc, question) {
  let sum = 0, asked = 0, met = 0; const norm = 1 - LONG + LONG * (doc.length / index.mean);
  const part = (w) => { const f = doc.at.get(w) ?? 0; return f ? index.rare(w) * (f * (FULL + 1)) / (f + FULL * norm) : 0; };
  for (const { word, also } of question) {
    const own = part(word), other = also.reduce((m, w) => Math.max(m, part(w)), 0) * ALSO, best = Math.max(own, other);
    const weight = Math.max(index.rare(word), ...also.map((w) => index.rare(w) * ALSO), 0); asked += weight; if (best > 0) { met += own > 0 ? weight : weight * 0.7; sum += best; }
  }
  return asked ? sum * (0.4 + 0.6 * (met / asked)) : 0; // a row that meets more of the question goes up
}
