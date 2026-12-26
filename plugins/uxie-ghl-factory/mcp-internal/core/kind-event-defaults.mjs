// The three EVENT elements of the page builder (new in October-December 2026), which the captured element registry
// (catalog/funnel-elements.json, 77 kinds) does not have yet. Read by hand from the public code of the page builder on
// 2026-12-26 (index.3fd4c6cd.js: getConfigForEventsList, getConfigForEventEmbed, the style lists of the three kinds).
//  - events-list: the public events of the account, or only the chosen ones (`eventsListSelectedEvents.value.eventIds`).
//    It is the only one that the builder offers under Quick Add.
//  - event-details, event-schedule: one event. On an event page the web address says which one; the builder shows the event
//    of `eventDetailsEventPreview.value.eventId`. With `eventDetailsUseDefaults` true the design of the event itself counts.
// When a later harvest of the registry carries these kinds, its rows win (funnel-pages.mjs puts them over these).
const px = (value) => ({ value, unit: 'px' }), val = (value) => ({ value }), SHARED = ['visibility', 'customClass', 'elementVersion'];
const LIST = { eventsListLayout: val('grid-standard'), eventsListFeaturedEvent: val({ eventId: '' }), eventsListSource: val(['live', 'upcoming']), eventsListSort: val('soonest'), eventsListSelectedEvents: val({ eventIds: [] }),
  eventsListShowImage: val(true), eventsListShowDate: val(true), eventsListShowVenue: val(true), eventsListShowSummary: val(false), eventsListShowCta: val(true), itemsPerPage: val(6), elementVersion: val(2) };
const EMBED = { eventDetailsUseDefaults: val(true), eventDetailsEventPreview: val({ eventId: '' }), eventDetailsTemplate: val('classic'), eventDetailsPageMode: val('auto'), eventDetailsDensity: val('comfortable'), eventDetailsCorners: val('soft'),
  eventDetailsBackgroundColor: val('#FFFFFF'), eventDetailsPrimaryTextColor: val('#111827'), eventDetailsPrimaryColor: val(''), eventDetailsHeadingFont: val(''), eventDetailsBodyFont: val(''), eventDetailsHeadingFontStack: val(''), eventDetailsBodyFontStack: val(''), elementVersion: val(2) };
const row = (tagName, insertable, extra) => Object.freeze({ tagName, type: 'element', insertable, extraProps: [...Object.keys(extra).filter((k) => !SHARED.includes(k)), ...SHARED] });
const space = (n, sides) => ({ paddingTop: px(n), paddingBottom: px(n), paddingLeft: px(0), paddingRight: px(0), ...(sides ? { marginTop: px(0), marginBottom: px(0), marginLeft: px(0), marginRight: px(0) } : {}) });
const FONTS = (name) => ({ [`${name}HeadingFontFamily`]: val('var(--headlinefont)'), [`${name}ContentFontFamily`]: val('var(--contentfont)') });

export const EVENT_ELEMENTS = Object.freeze({ 'events-list': row('c-events-list', true, LIST), 'event-details': row('c-event-details', false, EMBED), 'event-schedule': row('c-event-schedule', false, EMBED) });
export const EVENT_EXTRA = Object.freeze({ 'events-list': LIST, 'event-details': EMBED, 'event-schedule': EMBED });
export const EVENT_STYLES = Object.freeze({
  'events-list': { ...space(24, true), ...FONTS('eventsList'), backgroundColor: val('#FFFFFF'), color: val('#111827'), buttonColor: val('#4F46E5'), buttonTextColor: val('#FFFFFF'), borderRadius: px(12) },
  'event-details': { ...space(0, true), ...FONTS('eventDetails'), borderRadius: px(12) },
  'event-schedule': { ...space(24, true), ...FONTS('eventDetails'), borderRadius: px(12) },
});
