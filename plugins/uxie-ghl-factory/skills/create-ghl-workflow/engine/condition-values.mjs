// Conditions on a closed list of HighLevel (bl-793). The picker offers these values and no others, and the run compares the exact text: "email"
// never matches the channel "Email", so a person who opted out went the wrong way. HighLevel saves both.
// The lists: DNDChannelOptions (ContactDND.ts) and Status (Workflow.ts) of the workflow app, 2026-11-09; "Email" was seen live.
const VALUES = {
  'contact_detail dnd_channels': ['Call', 'SMS', 'Email', 'WhatsApp', 'FB', 'GMB'],
  'opportunities status': ['open', 'won', 'lost', 'abandoned'],
};
const NO_VALUE = new Set(['has_value', 'has_no_value']);

/** What is wrong with the value of one condition: { bad, known, set } or null. set: the condition value in the right letters, or null when a
 *  word is in no list. A merge tag and an empty value are not judged. */
export function valueFault(c) {
  const known = VALUES[`${c?.conditionType} ${c?.conditionSubType}`];
  if (!known || NO_VALUE.has(c.conditionOperator)) return null;
  const given = Array.isArray(c.conditionValue) ? c.conditionValue : [c.conditionValue];
  const right = given.map((v) => (typeof v !== 'string' || v.trim() === '' || v.includes('{{') || known.includes(v) ? v : known.find((k) => k.toLowerCase() === v.trim().toLowerCase()) ?? null));
  const bad = given.filter((v, i) => right[i] !== v);
  if (!bad.length) return null;
  return { bad, known, set: right.includes(null) ? null : Array.isArray(c.conditionValue) ? right : right[0] };
}

/** The steps with the right letters in their conditions, where only the letters were wrong. Changes `step.attributes` for a new object, and
 *  answers one sentence for each change. */
export function correctValues(steps) {
  const said = [];
  for (const step of steps) {
    const fix = (c) => { const fault = valueFault(c); if (!fault || fault.set === null) return c; said.push(`'${step.name ?? step.id}': ${c.conditionSubType} ${JSON.stringify(c.conditionValue)} is written as ${JSON.stringify(fault.set)}, the value that HighLevel stores.`); return { ...c, conditionValue: fault.set }; };
    const before = said.length;
    const branches = (step.attributes?.branches ?? []).map?.((b) => (Array.isArray(b?.segments) ? { ...b, segments: b.segments.map((s) => (Array.isArray(s?.conditions) ? { ...s, conditions: s.conditions.map(fix) } : s)) } : b));
    if (said.length > before) step.attributes = { ...step.attributes, branches };
  }
  return said;
}
