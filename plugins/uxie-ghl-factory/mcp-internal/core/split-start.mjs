// What the start of a split test may say (bl-1534).
//
// The step reads split:true and the builder shows "running" also when every visitor still gets page one. Measured: 20 of 20 requests were sent on
// (sandbox, 2026-09-10, 302 to the path of page two), and 0 of 92 on a live site (2026-12-17, both pages public, each with its own path). The cause of
// the second is not known, so a stored start is not a working test: the answer says so and names the check.

/** So many requests that only 1 of 100 tests that work would show page one each time; ten at least. */
const timesFor = (controlTraffic) => Math.max(10, Math.ceil(Math.log(0.01) / Math.log(controlTraffic / 100)));

/** @param step the step as read before the start; @param rows the public addresses of the funnel; @param hasDomain the funnel has one; @param domainName its name, when known */
export function splitStartAnswer({ step, rows = [], hasDomain, domainName, controlTraffic }) {
  const answer = (note) => ({ visitorsSeenOnPageTwo: false, note });
  const pageTwo = step?.pages?.[1];
  const isHere = (r) => !domainName || r.domain === undefined || r.domain === domainName; const own = rows.find((r) => r.typeId === pageTwo && isHere(r));
  if (!hasDomain) return answer('Started, but it cannot send anybody to page two: the funnel has no domain, so no page of it has a public address. Attach a domain first.');
  if (!own) return answer(`Started, but it cannot send anybody to page two: page two (${pageTwo}) has no public address${domainName ? ` on ${domainName}` : ''}. Read the addresses with get_funnel view:"lookups".`);
  if (controlTraffic === 100) return answer('Started with 100% for page one, so nobody is sent to page two. Set controlTraffic below 100 to begin the test.');
  const main = rows.find((r) => r.typeId === step.id && isHere(r)) ?? {};
  const host = domainName ?? main.domain ?? own.domain;
  const where = host && (main.path ?? step.url) ? `https://${host}${main.path ?? step.url}` : 'the public address of the step';
  return answer('Started, but nobody has seen it send visitors to page two. HighLevel shows a test as running also when it sends nobody: on one live site 0 of 92 visits got page two, on another site 20 of 20 did. '
    + `Check it before you rely on it: ask for ${where} (exact letters) ${controlTraffic === 0 ? 'five times without following redirects; each answer must be a' : `${timesFor(controlTraffic)} times without following redirects; some answers must be a`} 302 to ${own.path}. A 200 is page one.`);
}
