// The holes in our own advice. A refusal shows the form to write, and where only the author can choose it holds one of these.
// Copied as it stands, such a value would save clean and never match, so it is refused by name wherever the advice can land.
const HOLE = /<(?:number|key|workflow id|condition type|field|operator|value|pipelineId|path)>/;

/** The hole in this value (a text, or a list of them), or null. */
export const holeIn = (v) => (Array.isArray(v) ? v.map(holeIn).find(Boolean) ?? null : typeof v === 'string' ? HOLE.exec(v)?.[0] ?? null : null);
