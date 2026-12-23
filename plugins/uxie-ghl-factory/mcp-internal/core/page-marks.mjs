// The mark "<redacted>" in a text that was read: which hidden secret does it stand for? (bl-1087, bl-1090)
//
// A read shows the mark in place of a secret, so a changed copy of a text holds marks, and the stored secrets must go back. A text can hold
// several, and a copy can hold them in another order, or some of them no longer. A secret under the address of another one is worse than a
// refusal. So a mark gets its secret only where it is certain which one it is: the same order, and the same text directly before and after it.
import { REDACTED, shownParts } from './errors.mjs';

export const isHidden = (part) => part.shown !== part.stored;
const MARK = / ?<redacted>/g;
const NEAR = 400;
const WIDE = 24;

/** The marks of a text as a read shows it. before and after: up to the next blank, quote or bracket; wide: a little more, on both sides. */
export function marksIn(shown) {
  return [...shown.matchAll(MARK)].map((m) => {
    const end = m.index + m[0].length;
    const left = shown.slice(Math.max(0, m.index - NEAR), m.index); const right = shown.slice(end, end + NEAR);
    return { at: m.index, end, before: /[^\s"'`<>()]*$/.exec(left)[0], after: /^[^\s"'`<>()]*/.exec(right)[0], left: left.slice(-WIDE), right: right.slice(0, WIDE) };
  });
}
const isSameRun = (a, b) => a.before === b.before && a.after === b.after;
const isSameWide = (a, b) => a.left === b.left && a.right === b.right;
export const wideOf = (mark) => `${mark.left}\n${mark.right}`;

/** What a read hides in a stored text: each mark with `stored` (what stands there) and `lead` (what the read shows with the mark, such as
 *  "token= "). Null when the shown text cannot be laid beside the stored one, as with JSON. */
export function hiddenIn(text) {
  const parts = shownParts(text);
  if (!parts) return null;
  const secrets = new Map(); let end = 0;
  for (const part of parts) { end += part.shown.length; if (isHidden(part)) secrets.set(end, { stored: part.stored, lead: part.shown.slice(0, -REDACTED.length) }); }
  return marksIn(parts.map((p) => p.shown).join('')).map((mark) => ({ ...mark, ...secrets.get(mark.end) }));      // without `stored`: the text itself holds the mark
}

/** For each mark in `now` the one in `was` that it stands for, or null when that is not certain. elsewhere: wideOf the marks in the rest of the page. */
export function matchMarks(now, was, elsewhere = new Set()) {
  const isMoved = (mark, own) => !isSameWide(mark, own) && (elsewhere.has(wideOf(mark)) || was.some((other) => other !== own && isSameWide(mark, other)));
  const fits = (mark, own) => isSameRun(mark, own) && !isMoved(mark, own);
  if (now.length === was.length) return now.every((mark, i) => fits(mark, was[i])) ? was : null;
  const chosen = []; let from = 0;
  for (const mark of now) {
    const same = was.filter((own) => fits(mark, own)); const at = same.length === 1 ? was.indexOf(same[0]) : -1;
    if (at < from) return null;      // none, several, or another order
    chosen.push(was[at]); from = at + 1;
  }
  return chosen;
}

/** The text with the stored secrets at the places of its marks; null when the words that belong to a mark are gone. */
export function putSecrets(text, marks, chosen) {
  let out = ''; let from = 0;
  for (const [i, { at, end }] of marks.entries()) {
    const { stored, lead } = chosen[i];
    if (stored === undefined) continue;
    const start = end - REDACTED.length - lead.length;
    if (lead === ' ' || lead === '') { out += `${text.slice(from, lead ? at : end - REDACTED.length)}${stored}`; } else if (start >= from && text.slice(start, start + lead.length) === lead) out += `${text.slice(from, start)}${stored}`; else return null;
    from = end;
  }
  return out + text.slice(from);
}

const count = (text, part) => text.split(part).length - 1;
/** Is the piece around each deleted mark gone too? A name whose secret is missing ("token=&x=1") is a loss that nobody asked for. */
export function isWholePieceGone(nowShown, wasShown, deleted) {
  const bare = (text) => text.replace(MARK, '\uE002');
  const [now, was] = [bare(nowShown), bare(wasShown)];
  const alone = (text, name) => count(text, name) - count(text, `${name}\uE002`);
  return deleted.every(({ before, left, right }) => {
    if (before) return alone(now, before) <= alone(was, before);
    const joined = `${bare(left).slice(-8)}${bare(right).slice(0, 8)}`;
    return count(now, joined) <= count(was, joined);
  });
}

/** A changed copy of a whole text, with the secrets of `stored` at the places of their marks; null when it is not certain which goes where. */
export function fillMarks(now, stored, elsewhere) {
  const was = hiddenIn(stored); const marks = marksIn(now);
  if (!was) return marks.length ? null : now;
  if (!was.length && !marks.length) return now;
  const chosen = matchMarks(marks, was, elsewhere);
  if (!chosen || !isWholePieceGone(now, shownParts(stored).map((p) => p.shown).join(''), was.filter((mark) => !chosen.includes(mark)))) return null;
  return putSecrets(now, marks, chosen);
}
