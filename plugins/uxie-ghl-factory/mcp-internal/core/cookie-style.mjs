// The colours of the cookie banner (bl-1085). The page builder keeps each colour under its own key, and beside them the CSS that it made of them;
// visitors get the CSS. So both must change. The CSS here is that of the page builder (generateCookieConsentStyle, bundle 976028e2).

/** The name in our argument → the key that HighLevel stores. */
export const COOKIE_COLORS = Object.freeze({ background: 'bgColor', text: 'textColor', link: 'linkColor', button: 'primaryColor', buttonText: 'primaryTextColor', secondaryButton: 'secondaryColor', secondaryButtonText: 'secondaryTextColor',
  customizeButton: 'customiseColor', customizeButtonText: 'customiseTextColor' });
export const isColor = (v) => typeof v === 'string' && (/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(v) || /^rgba?\(\s*[\d.]+%?(?:\s*,\s*[\d.]+%?){2,3}\s*\)$/i.test(v) || v === 'transparent');

/** The CSS of the banner. defaults: the values of a new banner, for a list of cookies that has none of its own. */
export function cookieStyle(c, defaults) {
  const B = '.hl-cookie-consent-banner'; const P = '.hl-cc-preference-popup'; const list = { ...defaults.cookieListSettings, ...c.cookieListSettings };
  const font = `font-family:${c.selectedFont};font-size:${c.fontSize}px`; const pair = (sel, color, background) => `${sel}{color:${color};background-color:${background}}`; const button = (kind, color, background) => `${B} .button.${kind}{color:${color};background-color:${background};${font}}`;
  // A font that the page loads stands behind a variable.
  const ownFont = /^var\((--[\w-]+)\)$/.exec(c.selectedFont ?? ''); const root = ownFont && c.selectedFontToLoad ? `:root{${ownFont[1]}:'${String(c.selectedFontToLoad).replace(/['\\{}]/g, '')}'}` : '';
  return `${root}${B}{background-color:${c.bgColor}}${B} .banner-text{color:${c.textColor};${font}}${B} .learn-more{color:${c.linkColor};${font}}`
    + button('primary', c.primaryTextColor, c.primaryColor) + button('secondary', c.secondaryTextColor, c.secondaryColor) + button('customize', c.customiseTextColor, c.customiseColor)
    + `${P}{background-color:${list.bgColor};font-family:${c.selectedFont}}${P} ${P}-title{color:${list.titleTextColor};font-size:18px}${P} ${P}-description{color:${list.descriptionTextColor};font-size:14px}`
    + pair(`${P}-footer .cancel`, list.cancelTextColor, list.cancelBgColor) + pair(`${P}-footer .save`, list.savePreferencesTextColor, list.savePreferencesBgColor) + pair(`${P}-footer .reject`, list.rejectTextColor, list.rejectBgColor)
    + `.hl-cc-switch input:checked+.hl-slider{background-color:${list.switchColor}}${P}-content .hl-cc-preference-category-header{color:${list.titleTextColor}}`;
}
