// The class names of an element: extra.customClass = {value: [names]}. A plain list, or names in one text, has the same clear meaning. Stored as
// it came, the class shows nowhere (bl-561).
const names = (v) => (typeof v === 'string' ? v.split(/\s+/) : Array.isArray(v) && v.every((x) => typeof x === 'string') ? v.flatMap((x) => x.split(/\s+/)) : null);
export function withStoredClass(extra) {
  if (extra?.customClass === undefined) return extra;
  const { customClass: given } = extra; const isWrapped = given !== null && typeof given === 'object' && !Array.isArray(given) && Object.keys(given).join() === 'value';
  const list = names(isWrapped ? given.value : given);
  if (!list) throw Object.assign(new Error("extra.customClass takes {value: ['name', …]}, the class names without a dot"), { remediation: 'Nothing was written. Give the class names as a list.' });
  return { ...extra, customClass: { value: list.map((name) => name.replace(/^\./, '')).filter(Boolean) } };
}
