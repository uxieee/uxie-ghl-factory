// A change of a style goes into the rule that is there; it does not stand beside it (bl-490, bl-1103, bl-1249).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GONE, mergeCss } from '../core/css-merge.mjs';

const M = '@media screen and (min-width:0px) and (max-width:767px)';
test('a value changes in its rule, and all the rest stays as it is', () => {
  for (const [why, sheet, added, want] of [
    ['in place, the other values stay', '.p .a{color:red;padding:1px}.b{x:1}', '.p .a{color:blue}', '.p .a{padding:1px;color:blue}.b{x:1}'],
    ['the same value: not one byte', '.p .a{color:red;padding:1px}', '.p  .a { color: red }', '.p .a{color:red;padding:1px}'],
    ['a rule that others share: only our element leaves it', '.x,.p .a,.y{color:red;margin:0}.z{k:1}', '.p .a{color:blue}', '.x,.y{color:red;margin:0}.p .a{margin:0;color:blue}.z{k:1}'],
    ['a new value joins the last rule of the element', '.p .a{color:red}.p .a{margin:0}', '.p .a{top:1px}', '.p .a{color:red}.p .a{margin:0;top:1px}'],
    ['an old value in an earlier rule goes', '.p .a{color:red}.p .a{margin:0}', '.p .a{color:blue}', '.p .a{margin:0;color:blue}'],
    ['no rule yet: before the rules for devices, so that they still win', `.b{x:1}${M}{.p .a{color:red}}`, '.p .a{color:blue}', `.b{x:1}.p .a{color:blue}${M}{.p .a{color:red}}`],
    ['no rule and no rule for devices: at the end', '.b{x:1}', '.p .a{color:blue}', '.b{x:1}.p .a{color:blue}'],
    ['a value for a device goes into the block of that device', `.p .a{color:red}${M}{.p .a{color:red}.b{x:1}}`, `${M}{.p .a{color:blue}}`, `.p .a{color:red}${M}{.p .a{color:blue}.b{x:1}}`],
    ['a device that has no block yet', '.p .a{color:red}', `${M}{.p .a{color:blue}}`, `.p .a{color:red}${M}{.p .a{color:blue}}`],
    ['!important of the old value goes with it', '.p .a{color:red!important}', '.p .a{color:blue}', '.p .a{color:blue}'],
    ['a shorthand stays, the named side comes after it', '.p .a{padding:10px 20px}', '.p .a{padding-top:5px}', '.p .a{padding:10px 20px;padding-top:5px}'],
    ['a value that is gone', '.p .a{color:red;margin:0}.p .a{color:blue}', `.p .a{color:${GONE}}`, '.p .a{margin:0}'],
    ['one side of a shorthand is gone', '.p .a{padding:1px 2px 3px}', `.p .a{padding-left:${GONE}}`, '.p .a{padding-top:1px;padding-right:2px;padding-bottom:3px}'],
    ['a longer name is another element', '.p .ab{color:red}.p .a .b{color:red}', '.p .a{color:blue}', '.p .ab{color:red}.p .a .b{color:red}.p .a{color:blue}'],
    ['a ; and a } in an address or a text', '.p .a{background:url(data:image/png;base64,AA==);content:"\\f0;1"}', '.p .a{color:blue}', '.p .a{background:url(data:image/png;base64,AA==);content:"\\f0;1";color:blue}'],
    ['gone in every block of a device', `${M}{.p .a{color:red}}.b{x:1}${M}{.p .a{margin:0;color:red}}`, `${M}{.p .a{color:${GONE}}}`, `.b{x:1}${M}{.p .a{margin:0}}`],
    ['nothing to add', '.p .a{color:red}', '', '.p .a{color:red}'], ['no sheet', '', '.p .a{color:red}', '.p .a{color:red}'],
  ]) assert.equal(mergeCss(sheet, added), want, why);
});
