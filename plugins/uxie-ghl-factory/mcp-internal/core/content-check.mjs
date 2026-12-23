// One check for content that goes into HighLevel, whichever way it came: as arguments of a call, as arguments in a file, or as the changed
// parts of a page file. What the page holds already is no reason to refuse: onlyNew() takes it out before the check.
import { CODES, containsSecrets, explainSecret, fail, shownParts } from './errors.mjs';
import { findCodeSecret, storedCodeSecrets } from './code-secrets.mjs';
import { refuseForeignTargets } from './location-binding.mjs';
import { hasMark, refuseMark, withoutKnownMarks } from './never-store-the-mark.mjs';
import { isHidden } from './page-marks.mjs';

export const credentialFailure = (code = CODES.VALIDATION_FAILED, args = null, advice = 'Remove credentials from tool arguments. Authentication comes only from the configured token file.') => {
  const found = explainSecret(args); // page code only: where it is and what to change, never the value
  return fail(
    code,
    `a tool argument contains a credential-looking value (value withheld)${found ? ` in ${found.where}, ${found.what}` : ''}`,
    found?.change ?? advice,
  );
};

/** The refusal for content with a credential, the mark of a hidden secret, or another account; or null. marks: the mark check of the tool. */
export function refuseContent(value, { allowed, marks = refuseMark, advice } = {}) {
  if (containsSecrets(value)) return credentialFailure(CODES.VALIDATION_FAILED, value, advice);
  return marks(value) ?? refuseForeignTargets(value, allowed);
}

/** What a changed text has that the stored one has not: without the secrets and the forms of the mark that stand there already. */
export function onlyNew(now, was) {
  if (typeof was !== 'string' || !was) return now;
  const known = new Set((shownParts(was) ?? []).filter(isHidden).map((part) => part.stored));
  const parts = known.size ? shownParts(now) : null;
  let text = parts ? parts.map((part) => (isHidden(part) && known.has(part.stored) ? ',' : part.stored)).join('') : now;      // a comma: no value stands there
  for (const value of storedCodeSecrets(was)) text = text.replaceAll(value, '');
  return withoutKnownMarks(text, was);
}

/** The refusal for a text of a page that several small changes made: a key or a mark that each of them alone did not show. {error} or null. */
export function refuseMadeText(now, was) {
  const made = onlyNew(now, was);
  if (hasMark(made)) return { error: 'with this change the text holds the mark of a hidden secret, and nobody can say which one it stands for' };
  const secret = findCodeSecret(made);
  return secret ? { error: `with this change the text holds ${secret.what}. ${secret.change}` } : null;
}
