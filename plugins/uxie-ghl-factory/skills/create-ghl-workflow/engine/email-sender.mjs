// Which sender an e-mail step goes out with. Live 2026-12-24, five delivered e-mails (bl-1612): the sender in the step wins, an empty one takes
// the sender of the settings of the workflow, and without both the person sees a bare address. Internal notifications were not looked at.
const ACCOUNT = { from_name: '{{location.name}}', from_email: '{{location.email}}' };

/** The sender that a step is written with. Empty when the settings name one and the step does not, so that the settings count. */
export function stepSender(own, ctx) {
  const named = (k) => own?.[k] ?? ctx?.senderDefault?.[k] ?? undefined;
  const settings = ctx?.settingsSender ?? {};
  const [name, email] = [named('from_name'), named('from_email')];
  if (settings.from_email && name === undefined && email === undefined) return { from_name: '', from_email: '' };
  // Half a sender: HighLevel's editor refuses a name without an address, so the settings give the other half.
  return { from_name: name ?? (settings.from_name || ACCOUNT.from_name), from_email: email ?? (settings.from_email || ACCOUNT.from_email) };
}

const count = (n) => `(${n} e-mail${n === 1 ? '' : 's'})`;
const some = (names) => `${names.slice(0, 3).map((n) => `'${n}'`).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}`;

/** One sentence for an answer: which sender the e-mails of these steps get. null = no e-mail step. */
export function senderLine(templates, settings) {
  const mails = (templates ?? []).filter((t) => t?.type === 'email');
  if (!mails.length) return null;
  const said = new Map(); const own = [];
  for (const t of mails) {
    const { from_name: name, from_email: email } = t.attributes ?? {};
    const byStep = Boolean(name || email);
    if (byStep) own.push(t.name ?? t.id);
    const from = byStep ? { name, email } : { name: settings?.from_name, email: settings?.from_email };
    const words = from.name === ACCOUNT.from_name && from.email === ACCOUNT.from_email ? 'the name and address of the account'
      : `${from.name ? `"${from.name}"` : 'no name'} <${from.email || 'address of the account'}>, from the ${byStep ? 'step' : settings?.from_email ? 'settings' : 'account'}${from.name ? '' : ', so people see a bare address'}`;
    said.set(words, (said.get(words) ?? 0) + 1);
  }
  const lost = settings?.from_email && own.length ? ` The sender of the settings does not count for ${some(own)}: ${own.length === 1 ? 'the step names its own' : 'the steps name their own'}.` : '';
  return `Sender: ${[...said].map(([w, n]) => `${w} ${count(n)}`).join('; ')}.${lost} A default sending domain that stores a sender can replace it.`;
}
