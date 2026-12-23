// What an order form does that its settings do not say. It was seen in the shop of a client (bl-760, bl-761, bl-1527), but not the purchase event:
// that one was only read in HighLevel's own form code. Nothing is refused: the page is right, only the seller expects something else.
const elementsOf = (page) => [...(page?.sections ?? []), ...(page?.popupsList ?? [])].flatMap((s) => s?.elements ?? []).filter((e) => e?.type === 'element');
const isForm = (e) => e.meta === 'order-form', isPixel = (code) => /\bfbq\s*\(/.test(JSON.stringify(code) ?? '');
const hasPixel = (page, funnel) => [page?.trackingCode, funnel?.trackingCodeHead, funnel?.trackingCodeBody, ...elementsOf(page).filter((e) => e.meta === 'custom-code').map((e) => e.extra)].some(isPixel);

const ONE_RECURRING = 'An order form takes one recurring product in an order. When a buyer ticks two, it refuses at the end: "Only one recurring product is allowed".';
const isRecurring = (row) => row?.price?.type === 'recurring';
/** What to say about a recurring price on a step with these products. A product whose price came as a bare id proves nothing. */
export const recurringNote = (price, rows) => (!isRecurring({ price }) || !rows.length ? [] : rows.some(isRecurring) ? [ONE_RECURRING]
  : rows.some((r) => !r.price?.type) ? [`It is not known if this step already has a recurring product: HighLevel did not send the type of its price. ${ONE_RECURRING}`] : []);

/** Does an order form of this page let the buyer tick more than one product? Only then the products of the step matter. */
export const hasProductBoxes = (page) => elementsOf(page).some((e) => isForm(e) && e.extra?.enableMultiProductSelect?.value === true);

/** products: the rows of the Products tab. funnel: the funnel document, for its own code. Each is null when its read failed, and left out when nobody asked.
 *  pageRead: false when the stored page, whose code stays, could not be read. */
export function orderFormNotes(page, { products, funnel, pageRead = true } = {}) {
  const notes = [], main = (products ?? []).filter((p) => p.bumpProduct !== true), unread = [...(pageRead ? [] : ['the stored page']), ...(funnel === null ? ['the funnel'] : [])];
  if (products === null && hasProductBoxes(page)) notes.push('The products of this step could not be read, so nobody looked if the form shows a checkbox for each of them.');
  if (hasProductBoxes(page) && main.length > 1) notes.push(`The form shows a checkbox for each product, and only the first is ticked.${main.some((p) => p.price?.trialPeriod > 0) ? ' A price with a trial shows $0 due today.' : ''}`);
  if (!elementsOf(page).some(isForm)) return notes;
  if (!hasPixel(page, funnel)) { if (unread.length) notes.push(`Nobody looked for a pixel (fbq) in the code of ${unread.join(' and ')}: it could not be read. The order form calls fbq itself, by its code also after the payment, so with your own purchase event one sale can count twice.`); }
  else notes.push('The order form calls fbq itself: SubmitApplication after step 1 (seen on a live page) and OrderFormPurchase after the payment (read in its code, not seen). With your own purchase event one sale can count twice.');
  return notes;
}
