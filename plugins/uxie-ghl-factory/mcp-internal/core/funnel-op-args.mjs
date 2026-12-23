// Which arguments each op of edit_funnel and each edit op of build_funnel_page reads. One schema serves all ops, so an argument of
// another op passes the schema and was then ignored: update-step {step: {name}} answered ok and renamed nothing (bl-935).
import { appendKeyRefusal } from './page-edit.mjs';

const COMMON = ['locationId', 'funnelId', 'op', 'confirm', 'confirmationToken'];

/** op → its arguments. `header.key`: of the object `header`, this op reads only the keys that are listed. */
export const OP_ARGS = Object.freeze({
  settings: ['settings', 'resetSplitTests'],
  'create-step': ['step', 'leavePublic'],
  'update-step': ['stepId', 'name', 'url'],
  'reorder-steps': ['order'],
  'clone-step': ['stepId', 'leavePublic'],
  'delete-step': ['stepId', 'expectName'],
  'publish-page': ['pageId'],
  'unpublish-page': ['pageId', 'redirect'],
  'add-header': ['header.key', 'header.value'],
  'edit-header': ['header.key', 'header.value'],
  'delete-header': ['header.key', 'header.expectValue'],
  // conversionApi stays in the list of add-event: the planner answers it with the reason
  'add-event': ['event.pixelId', 'event.level', 'event.events', 'event.pageIds', 'event.conversionApi'],
  'edit-event': ['event.eventId', 'event.expectPixelId', 'event.pixelId', 'event.level', 'event.events', 'event.pageIds', 'event.conversionApi'],
  'delete-event': ['event.eventId', 'event.expectPixelId'],
  'split-test': ['action', 'stepId', 'variationPath', 'controlTraffic', 'routeAdditional', 'winnerPageId', 'leavePublic'],
  'delete-funnel': ['expectName'],
  'clone-funnel': ['name'],
  'archive-page': ['pageId', 'expectName'],
  'restore-page': ['pageId', 'leavePublic'],
  'import-page': ['stepId', 'sourceFunnelId', 'sourceStepId', 'sourcePageIndex', 'leavePublic'],
  'add-store': ['leavePublic'],
  'add-step-product': ['stepId', 'expectName', 'productId', 'priceId', 'displayText', 'quantity', 'bump', 'authorizeAmount'],
  'edit-step-product': ['stepId', 'stepProductId', 'expectName', 'displayText', 'quantity', 'bump', 'authorizeAmount'],
  'delete-step-product': ['stepId', 'stepProductId', 'expectName'],
  'set-cookie-consent': ['cookieConsent', 'pageId'],
  'add-product-page': ['name', 'url', 'productIds', 'leavePublic'],
  'delete-store': ['expectName'],
});

/** What each action of split-test reads. Without an action the list of the op counts, and the op asks for one. */
export const SPLIT_ARGS = Object.freeze({
  'add-variation': ['action', 'stepId', 'variationPath', 'leavePublic'],
  start: ['action', 'stepId', 'controlTraffic', 'routeAdditional'],
  'declare-winner': ['action', 'stepId', 'winnerPageId'],
});
/** What each type of the redirect of unpublish-page reads. */
const REDIRECT_ARGS = { 404: [], url: ['url'], step: ['stepId'] };

const POSITION = ['index', 'after', 'before'];
/** Edit op of build_funnel_page → its keys. Which of the `set` keys a section or an element takes is judged on the page (page-edit.mjs). */
export const EDIT_ARGS = Object.freeze({
  set: ['nodeId', 'title', 'dynamicText', 'extra', 'styles', 'entranceAnimation', 'hoverAnimation', 'openPopup', 'font', 'sticky', 'width', 'fullWidthRows',
    'wrapper', 'tabletStyles', 'mobileStyles', 'tabletWrapper', 'mobileWrapper', 'visibility', 'customClass', 'bgImage'],
  'append-section': ['section', ...POSITION],
  insert: ['element', 'parentId', ...POSITION],
  move: ['nodeId', 'parentId', ...POSITION, 'direction'],
  clone: ['nodeId'],
  'append-popup': ['popup'],
  'set-popup': ['popupId', 'disabled', 'closeOnOutsideClick', 'showOn'],
  'remove-popup': ['popupId'],
  'order-popups': ['order'],
  'remove-node': ['nodeId'],
  'replace-text': ['nodeId', 'oldText', 'newText'],
  page: ['trackingCode', 'customCss', 'appendCss', 'appendHeaderCode', 'appendFooterCode', 'background', 'typography'],
});

// `false` says the same as no argument, so it is no reason to refuse a call.
const isGiven = (v) => v !== undefined && v !== false;

const listFor = (op, args) => (op === 'split-test' && Object.hasOwn(SPLIT_ARGS, args.action ?? '') ? SPLIT_ARGS[args.action] : OP_ARGS[op]);

/** The arguments of an edit_funnel call that its op does not read. */
export function unusedArgs(op, args) {
  const list = listFor(op, args);
  if (!list) return [];
  const { redirect } = args;
  const out = list.includes('redirect') && REDIRECT_ARGS[redirect?.type] ? Object.keys(redirect).filter((k) => k !== 'type' && isGiven(redirect[k]) && !REDIRECT_ARGS[redirect.type].includes(k)).map((k) => `redirect.${k}`) : [];
  for (const [key, value] of Object.entries(args)) {
    if (COMMON.includes(key) || list.includes(key) || !isGiven(value)) continue;
    const inner = list.filter((a) => a.startsWith(`${key}.`)).map((a) => a.slice(key.length + 1));
    if (!inner.length) out.push(key);
    else if (value && typeof value === 'object') out.push(...Object.keys(value).filter((k) => isGiven(value[k]) && !inner.includes(k)).map((k) => `${key}.${k}`));
  }
  return out;
}

/** The keys of one edit that its op does not read. */
export function unusedEditArgs(edit) {
  const list = EDIT_ARGS[edit?.op];
  return list ? Object.keys(edit).filter((k) => k !== 'op' && isGiven(edit[k]) && !list.includes(k)) : [];
}

const NOTHING_SENT = 'Nothing was sent. Correct the arguments and call again.';
// Every argument here is a real one of another op, so a name that only looks like it is no advice: eventId is not `events`.
const EXPECT = { name: 'The check on the name goes in `expectName`.' };
const STEP_PRODUCT = 'A product on a step has an id of its own: `stepProductId`. get_funnel view step-products lists them.';
const ADVICE = {
  'delete-step': EXPECT, 'delete-funnel': EXPECT, 'archive-page': EXPECT, 'delete-store': EXPECT,
  'add-event': { 'event.eventId': 'add-event makes a new event, and HighLevel gives it its id. To change one, use edit-event.', 'event.expectPixelId': 'add-event makes a new event: there is nothing to check yet.' },
  'delete-event': { 'event.pixelId': 'The check on the pixel goes in `event.expectPixelId`.' },
  'add-step-product': { ...EXPECT, productIds: 'add-step-product takes one product: `productId` with `priceId`.' },
  'edit-step-product': { ...EXPECT, productId: `${STEP_PRODUCT} The product itself cannot be changed: delete it from the step and add the other one.`, priceId: 'The price cannot be changed: delete the product from the step and add it with the other price.' },
  'delete-step-product': { ...EXPECT, productId: STEP_PRODUCT },
  'add-product-page': { productId: 'add-product-page takes a list: `productIds`.' },
  'split-test': { pageId: 'The page that stays goes in `winnerPageId`, with action declare-winner.' },
  'unpublish-page': { 'redirect.url': 'An address needs redirect {type: "url", url}. Type 404 shows the not-found page.', 'redirect.stepId': 'A step needs redirect {type: "step", stepId}.' },
  'update-step': { step: 'update-step takes the new values at the top: `stepId` with `name`, `url` or both.' },
  'create-step': { name: 'create-step takes them in `step`: {name, url, type?}.', url: 'create-step takes them in `step`: {name, url, type?}.' },
  'publish-page': { redirect: 'A redirect belongs to unpublish-page.' },
  'edit-header': { 'header.expectValue': 'edit-header has no check on the old value: read the headers with get_funnel first.' },
};

/** The refusal for an edit_funnel call, or null: {detail, remediation}. */
export function opArgsRefusal(args) {
  const unused = unusedArgs(args.op, args);
  if (!unused.length) return null;
  const list = listFor(args.op, args);
  const advice = new Set(unused.map((a) => ADVICE[args.op]?.[a]).filter(Boolean));
  const by = args.op === 'split-test' && args.action ? `split-test ${args.action}` : unused.every((a) => a.startsWith('redirect.')) ? `a redirect of type ${args.redirect.type}` : args.op;
  return { detail: `${unused.join(', ')} ${unused.length > 1 ? 'are' : 'is'} not used by ${by}. Allowed: ${list.join(', ') || 'no more arguments'}.`,
    remediation: [...advice, NOTHING_SENT].join(' ') };
}

// Arguments that build a whole page. Next to `edits` or `seo` they were dropped without a word.
const WHOLE_PAGE = { sections: 'send edits (op `append-section`) or, for a whole page, a call without edits', popups: 'use the edit op `append-popup`',
  typography: 'use the edit op `page` with typography', fonts: 'name the family in styles.fontFamily or in the edit op `page` with typography',
  colors: 'an edit keeps the colours of the page', pageStyles: 'use the edit op `page` with appendCss' };

/** The refusal for an edit call of build_funnel_page, or null: {detail, remediation}. */
export function editArgsRefusal(args) {
  const mode = args.edits ? 'edits' : 'seo';
  if (!args.edits && args.sections) return null;      // a whole page with its SEO values
  const whole = Object.keys(WHOLE_PAGE).filter((k) => args[k] !== undefined);
  if (whole.length) return { detail: `${whole.join(', ')} ${whole.length > 1 ? 'are' : 'is'} not used with \`${mode}\`.`, remediation: `${whole.map((k) => `${k}: ${WHOLE_PAGE[k]}.`).join(' ')} ${NOTHING_SENT}` };
  const append = (args.edits ?? []).map(appendKeyRefusal).find(Boolean);
  if (append) return { detail: append, remediation: NOTHING_SENT };
  const bad = (args.edits ?? []).map((e, i) => ({ i, op: e?.op, unused: unusedEditArgs(e) })).filter((x) => x.unused.length);
  if (!bad.length) return null;
  return { detail: bad.slice(0, 5).map(({ i, op, unused }) => `${unused.map((k) => `edits[${i}].${k}`).join(', ')} ${unused.length > 1 ? 'are' : 'is'} not used by ${op}. Allowed: ${EDIT_ARGS[op].join(', ')}.`).join(' '), remediation: NOTHING_SENT };
}
