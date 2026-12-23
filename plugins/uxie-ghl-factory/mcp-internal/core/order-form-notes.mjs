// What an order form does that its settings do not say. All of it was seen in the shop of a client (bl-760, bl-761, bl-1527); the purchase
// event is read in HighLevel's own form code. Nothing is refused: the page is right, only the seller expects something else.
const elementsOf = (page) => [...(page?.sections ?? []), ...(page?.popupsList ?? [])].flatMap((s) => s?.elements ?? []).filter((e) => e?.type === 'element');
const isForm = (e) => e.meta === 'order-form', isPixel = (code) => /\bfbq\s*\(/.test(JSON.stringify(code) ?? '');
const hasPixel = (page, funnel) => [page?.trackingCode, funnel?.trackingCodeHead, funnel?.trackingCodeBody, ...elementsOf(page).filter((e) => e.meta === 'custom-code').map((e) => e.extra)].some(isPixel);

export const ONE_RECURRING = 'An order form takes one recurring product in an order. When a buyer ticks two, it refuses at the end: "Only one recurring product is allowed".';
export const isRecurring = (row) => row?.price?.type === 'recurring';

/** Does an order form of this page let the buyer tick more than one product? Only then the products of the step matter. */
export const hasProductBoxes = (page) => elementsOf(page).some((e) => isForm(e) && e.extra?.enableMultiProductSelect?.value === true);

/** products: the rows of the Products tab, or null when nobody read them. funnel: the funnel document, for its own code. */
export function orderFormNotes(page, { products = null, funnel = null } = {}) {
  const notes = [], main = (products ?? []).filter((p) => p.bumpProduct !== true);
  if (hasProductBoxes(page) && main.length > 1) notes.push(`The form shows a checkbox for each product, and only the first is ticked.${main.some((p) => p.price?.trialPeriod > 0) ? ' A price with a trial shows $0 due today.' : ''}`);
  if (elementsOf(page).some(isForm) && hasPixel(page, funnel)) notes.push('The order form calls fbq itself: SubmitApplication after step 1 and OrderFormPurchase after the payment. With your own purchase event one sale can count twice.');
  return notes;
}
