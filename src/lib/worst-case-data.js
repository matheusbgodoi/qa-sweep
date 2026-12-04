/**
 * Worst-case content that breaks layouts: long unbreakable emails and URLs,
 * long and one-letter names, emoji and stacked diacritics, right-to-left
 * text, big negative numbers, compound words. Shared by the "worst"
 * pseudo-locale and `@worst:<kind>` fill values.
 *
 * Every value is synthetic: example.com/example.org domains and invented names.
 */

const LONG_PARAGRAPH =
  "Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore " +
  "magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo. ";

export const WORST_CASE = Object.freeze({
  email: Object.freeze([
    "maximiliana.wolkenstein-rautenberg.customer.success@subsidiary-department.example.com",
    "a@example.org",
    "firstname.middlename.lastname.extremelylongaddress@example.com",
  ]),
  nameLong: Object.freeze([
    "Maximiliana Konstantinopoulou-Wolkensteinsdottir de Albuquerque",
    "Hubert Blaine Wolfeschlegelsteinhausenbergerdorff",
  ]),
  nameShort: Object.freeze(["J"]),
  emoji: Object.freeze(["Zoë 👩🏽‍💻🚀✨ Ñandú", "Z̷̢̛a̴̡͝l̶̨̛g̵̡̛o̷̢̕ Test"]),
  rtl: Object.freeze(["مرحبا بالعالم — نص طويل للاختبار", "שלום עולם ובדיקה ארוכה"]),
  url: Object.freeze([
    "https://subdomain.example.com/very/long/path/without/any/natural/break/points/3f2a9c4e-1b7d-4c8e-9f0a-6d5e4c3b2a19?utm_source=newsletter&ref=worst-case",
  ]),
  numberBig: Object.freeze(["1,284,567", "-12,345,678.90"]),
  compound: Object.freeze(["Benachrichtigungseinstellungen", "Rechtsschutzversicherungsgesellschaften"]),
  /** About 2 000 characters of running text. */
  long2000: () => LONG_PARAGRAPH.repeat(Math.ceil(2000 / LONG_PARAGRAPH.length)).slice(0, 2000),
});

/** `@worst:<kind>` tokens accepted in fill values, and the value each one types. */
export const WORST_TOKENS = Object.freeze({
  email: () => WORST_CASE.email[0],
  "name-long": () => WORST_CASE.nameLong[0],
  "name-short": () => WORST_CASE.nameShort[0],
  emoji: () => WORST_CASE.emoji[0],
  rtl: () => WORST_CASE.rtl[0],
  "long-2000": () => WORST_CASE.long2000(),
  "number-big": () => WORST_CASE.numberBig[1],
  "url-long": () => WORST_CASE.url[0],
});

const TOKEN = /^@worst:(.+)$/;

/**
 * "@worst:email" → a worst-case email; any other string is returned unchanged.
 *
 * @param {string} value
 * @returns {string}
 */
export function resolveWorstToken(value) {
  const match = TOKEN.exec(value);
  if (!match) return value;
  const kind = WORST_TOKENS[match[1]];
  if (!kind)
    throw new TypeError(`Unknown worst-case token ${value}; use one of ${Object.keys(WORST_TOKENS).join(", ")}`);
  return kind();
}

/** True when `value` is a `@worst:` token naming an unknown kind (config validation). */
export function isUnknownWorstToken(value) {
  const match = TOKEN.exec(value);
  return Boolean(match && !WORST_TOKENS[match[1]]);
}
