// Which faults of the validation gate a write may carry (allowValidationFailure), bl-751.
//
// `true` lets every fault through, also one that nobody has seen: a write that was meant to pass one known fault put a second one live. A list lets
// through what it names and nothing else: "<CODE>:<step name>" for one step, or "<CODE>" for that fault in every step. A name that two steps have
// names none of them; there it is the id. SERVER stands for a fault that HighLevel gave no name, so alone it would open all of these.

const UNNAMED = 'SERVER';
const stepIn = (where) => /^\w+ '([^]*)' \([^)]*\)$/.exec(where ?? '')?.[1];

/** Every finding that can stop a write, in the order of the layers: {layer, code, at: [names of its step], line}. steps: all steps and triggers of the document. */
export function faultsOf({ rules = [], canvas = [], engine = [], server = [], serverLayer = '', steps = [] }) {
  const isShared = (name) => steps.filter((s) => s?.name === name).length > 1;
  const at = (f, name = f.stepName) => (name && f.stepId && isShared(name) ? { at: [f.stepId], shared: name } : { at: [name, f.stepId].filter(Boolean) });
  return [
    ...rules.map((f) => ({ layer: 'workflow_rules', code: f.rule, at: [], line: `WORKFLOW_RULE [${f.rule}] ${f.message}` })),
    ...canvas.map((f) => ({ layer: 'canvas', code: f.check, ...at(f), line: `CANVAS '${f.stepName ?? f.stepId}': ${f.message}` })),
    ...engine.map((f) => ({ layer: 'engine', code: f.check, ...at(f), line: `ENGINE ${f.check}: '${f.stepName ?? f.stepId ?? '?'}' (${f.type ?? '?'}): ${f.message}` })),
    ...server.map((f) => ({ layer: 'server', code: f.ruleId ?? UNNAMED, ...at(f, stepIn(f.where)), line: `GHL ${serverLayer ?? ''}: ${f.where}: ${f.message}${f.ruleId ? ` [${f.ruleId}]` : ''}` })),
  ];
}

const goesThrough = (allow, f) => allow === true
  || (Array.isArray(allow) && allow.some((name) => (name === f.code && (f.code !== UNNAMED || !f.at.length)) || f.at.some((step) => name === `${f.code}:${step}`)));

/** The verdict on a list of faults. `stopping` are the ones that nobody let through; the summary names those, or all when none is left. */
export function judge(faults, allow) {
  const stopping = faults.filter((f) => !goesThrough(allow, f));
  return {
    faults, stopping, passed: faults.filter((f) => goesThrough(allow, f)),
    blocked: stopping.length > 0,
    blockingLayer: (stopping[0] ?? faults[0])?.layer ?? null,
    blockedLayers: [...new Set(faults.map((f) => f.layer))],
    summary: (stopping.length ? stopping : faults).map((f) => f.line).join('\n'),
  };
}

/** The list that lets exactly these faults through. */
export const howToAllow = (faults) => [...new Set(faults.map((f) => (f.at.length ? `${f.code}:${f.at[0]}` : f.code)))];

/** How a refusal names the way around it: the whole list, with what the caller let through already. */
export const onlyIfCertain = (verdict) => `Only if you are certain, pass allowValidationFailure: ${JSON.stringify(howToAllow(verdict.faults))}. It lets through what it names and nothing else.${[...new Set(verdict.faults.map((f) => f.shared).filter(Boolean))].map((name) => ` More than one step is named '${name}', so the list has the id of the step; a step that this call adds has another id in the next call, so give it a name of its own.`).join('')}`;

/** What a write carries although it was found, or null. */
export function bypassed(verdict, allow) {
  if (!verdict.passed.length) return null;
  return `VALIDATION BYPASSED (allowValidationFailure): ${verdict.passed.map((f) => f.line).join('\n')}`
    + (allow === true ? `\ntrue lets every fault through, also a fault that you have not seen. For these only, write allowValidationFailure: ${JSON.stringify(howToAllow(verdict.passed))}` : '');
}
