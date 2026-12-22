// Which arguments each op of edit_funnel and each edit op of build_funnel_page reads. One schema serves all ops, so an argument of
// another op passes the schema and was then ignored: update-step {step: {name}} answered ok and renamed nothing (bl-935).
import { nearKey } from './strict-args.mjs';
import { appendKeyRefusal } from './page-edit.mjs';

const COMMON = ['locationId', 'funnelId', 'op', 'confirm', 'confirmationToken'];

/** op → its arguments. `header.key`: of the object `header`, this op reads only the keys that are listed. */
export const OP_ARGS = Object.freeze({
  settings: ['settings', 'resetSplitTests'],
  'create-step': ['step'],
  'update-step': ['stepId', 'name', 'url'],
  'reorder-steps': ['order'],
  'clone-step': ['stepId'],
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
  'split-test': ['action', 'stepId', 'variationPath', 'controlTraffic', 'routeAdditional', 'winnerPageId'],
  'delete-funnel': ['expectName'],
  'clone-funnel': ['name'],
  'archive-page': ['pageId', 'expectName'],
  'restore-page': ['pageId'],
  'import-page': ['stepId', 'sourceFunnelId', 'sourceStepId', 'sourcePageIndex'],
  'add-store': [],
  'add-step-product': ['stepId', 'expectName', 'productId', 'priceId', 'displayText', 'quantity', 'bump', 'authorizeAmount'],
  'edit-step-product': ['stepId', 'stepProductId', 'expectName', 'displayText', 'quantity', 'bump', 'authorizeAmount'],
  'delete-step-product': ['stepId', 'stepProductId', 'expectName'],
  'set-cookie-consent': ['cookieConsent', 'pageId'],
  'add-product-page': ['name', 'url', 'productIds'],
  'delete-store': ['expectName'],
});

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
  page: ['trackingCode', 'customCss', 'appendCss', 'appendHeaderCode', 'appendFooterCode', 'background', 'typography'],
});

// `false` says the same as no argument, so it is no reason to refuse a call.
const isGiven = (v) => v !== undefined && v !== false;

/** The arguments of an edit_funnel call that its op does not read. */
export function unusedArgs(op, args) {
  const list = OP_ARGS[op];
  if (!list) return [];
  const out = [];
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
const ADVICE = {
  'update-step': { step: 'update-step takes the new values at the top: `stepId` with `name`, `url` or both.' },
  'create-step': { name: 'create-step takes them in `step`: {name, url, type?}.', url: 'create-step takes them in `step`: {name, url, type?}.' },
  'publish-page': { redirect: 'A redirect belongs to unpublish-page.' },
  'edit-header': { 'header.expectValue': 'edit-header has no check on the old value: read the headers with get_funnel first.' },
};

/** The refusal for an edit_funnel call, or null: {detail, remediation}. */
export function opArgsRefusal(args) {
  const unused = unusedArgs(args.op, args);
  if (!unused.length) return null;
  const list = OP_ARGS[args.op];
  const advice = new Set(unused.map((a) => ADVICE[args.op]?.[a] ?? (nearKey(a, list) ? `Use \`${nearKey(a, list)}\`, not \`${a}\`.` : null)).filter(Boolean));
  return { detail: `${unused.join(', ')} ${unused.length > 1 ? 'are' : 'is'} not used by ${args.op}. Allowed: ${list.join(', ') || 'no more arguments'}.`,
    remediation: [...advice, NOTHING_SENT].join(' ') };
}

// Arguments that build a whole page. Next to `edits` or `seo` they were dropped without a word.
const WHOLE_PAGE = { sections: 'send edits (op `append-section`) or, for a whole page, a call without edits and seo', popups: 'use the edit op `append-popup`',
  typography: 'use the edit op `page` with typography', fonts: 'name the family in styles.fontFamily or in the edit op `page` with typography',
  colors: 'an edit keeps the colours of the page', pageStyles: 'use the edit op `page` with appendCss' };

/** The refusal for an edit call of build_funnel_page, or null: {detail, remediation}. */
export function editArgsRefusal(args) {
  const mode = args.edits ? 'edits' : 'seo';
  const whole = Object.keys(WHOLE_PAGE).filter((k) => args[k] !== undefined);
  if (whole.length) return { detail: `${whole.join(', ')} ${whole.length > 1 ? 'are' : 'is'} not used with \`${mode}\`.`, remediation: `${whole.map((k) => `${k}: ${WHOLE_PAGE[k]}.`).join(' ')} ${NOTHING_SENT}` };
  const append = (args.edits ?? []).map(appendKeyRefusal).find(Boolean);
  if (append) return { detail: append, remediation: NOTHING_SENT };
  const bad = (args.edits ?? []).map((e, i) => ({ i, op: e?.op, unused: unusedEditArgs(e) })).filter((x) => x.unused.length);
  if (!bad.length) return null;
  return { detail: bad.slice(0, 5).map(({ i, op, unused }) => `${unused.map((k) => `edits[${i}].${k}`).join(', ')} ${unused.length > 1 ? 'are' : 'is'} not used by ${op}. Allowed: ${EDIT_ARGS[op].join(', ')}.`).join(' '), remediation: NOTHING_SENT };
}
