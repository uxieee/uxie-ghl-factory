// Which faults of the validation gate a write may carry (allowValidationFailure), bl-751.
//
// `true` lets every fault through, also one that nobody has seen: a write that was meant to pass one known fault put a second one live. A list lets
// through what it names and nothing else: "<CODE>:<step name or id>" for one step, or "<CODE>" for that fault in every step.

const stepIn = (where) => /^\w+ '([^]*)' \([^)]*\)$/.exec(where ?? '')?.[1];

/** Every finding that can stop a write, in the order of the layers: {layer, code, at: [names of its step], line}. */
export function faultsOf({ rules = [], canvas = [], engine = [], server = [], serverLayer = '' }) {
  const at = (f) => [f.stepName, f.stepId].filter(Boolean);
  return [
    ...rules.map((f) => ({ layer: 'workflow_rules', code: f.rule, at: [], line: `WORKFLOW_RULE [${f.rule}] ${f.message}` })),
    ...canvas.map((f) => ({ layer: 'canvas', code: f.check, at: at(f), line: `CANVAS '${f.stepName ?? f.stepId}': ${f.message}` })),
    ...engine.map((f) => ({ layer: 'engine', code: f.check, at: at(f), line: `ENGINE ${f.check}: '${f.stepName ?? f.stepId ?? '?'}' (${f.type ?? '?'}): ${f.message}` })),
    ...server.map((f) => ({ layer: 'server', code: f.ruleId ?? 'SERVER', at: [stepIn(f.where)].filter(Boolean), line: `GHL ${serverLayer ?? ''}: ${f.where}: ${f.message}${f.ruleId ? ` [${f.ruleId}]` : ''}` })),
  ];
}

const goesThrough = (allow, f) => allow === true
  || (Array.isArray(allow) && allow.some((name) => name === f.code || f.at.some((step) => name === `${f.code}:${step}`)));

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
export const onlyIfCertain = (verdict) => `Only if you are certain, pass allowValidationFailure: ${JSON.stringify(howToAllow(verdict.faults))}. It lets through what it names and nothing else.`;

/** What a write carries although it was found, or null. */
export function bypassed(verdict, allow) {
  if (!verdict.passed.length) return null;
  return `VALIDATION BYPASSED (allowValidationFailure): ${verdict.passed.map((f) => f.line).join('\n')}`
    + (allow === true ? `\ntrue lets every fault through, also a fault that you have not seen. For these only, write allowValidationFailure: ${JSON.stringify(howToAllow(verdict.passed))}` : '');
}
