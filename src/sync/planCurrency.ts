/**
 * The prices of the plan in several currencies, as the owner of this copy set them ("EUR 4, USD 4, GBP 4"), and which of them a
 * person sees first. Nothing is converted: the price shown has to be the price that is charged.
 *
 * Robustness / pitfalls guarded against:
 * - A list with a mistake in it ("EUR 4, USD", a currency that is there twice, yen with decimals): none of it is used, so the page
 *   never shows a price that was only guessed.
 * - Dollars of several countries: written as $, CA$ and A$, so they can't be mixed up.
 * - Large amounts: written without a thousands separator, because planPrices calculates nothing from "¥5,000".
 * - An English (US) browser in Europe: the time zone is asked first, because the language alone would say US dollars.
 */

const LIST_ITEM = /^([a-z]{3})\s*(\d{1,6}(?:\.\d{1,2})?)$/i;

/** Null in a browser too old to list them: then readPriceList takes any three letters before an amount for a currency, and no other word counts as one */
const CODES = typeof Intl.supportedValuesOf === 'function' ? new Set(Intl.supportedValuesOf('currency')) : null;
const isCode = (text: string) => text.length === 3 && (CODES?.has(text.toUpperCase()) ?? true);

/**
 * Whether a price setting is meant as a list, also when it has a mistake in it: it names two currencies ("EUR 4, USD"; in capitals,
 * because "all" and "try" are codes too), or has two parts that are only a sign or a few letters and an amount ("EUR 4, UDS 4",
 * "€4, $4"). Anything else is one price, such as "€1,200" or "€36, incl. 19% VAT", and shows as it was written. "€30, VAT 19" looks
 * the same as a mistyped code, so it counts as a list: no price is better than a wrong one.
 */
export function namesSeveralCurrencies(value: string | undefined): boolean {
  const text = value ?? '';
  const items = text.split(/[,;]/).filter((part) => /^\s*[\p{L}\p{Sc}]{1,4}\s*\d+(?:\.\d+)?\s*$/u.test(part));
  return items.length > 1 || text.split(/[^a-z]+/i).filter((word) => CODES?.has(word)).length > 1;
}

/** "€4", "$3.50", or null for an amount that does not exist in this currency (no yen with decimals) or costs nothing */
function writePrice(currency: string, amount: number): string | null {
  const whole = Number.isInteger(amount);
  const hasCents = new Intl.NumberFormat('en-US', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits !== 0;
  if (amount === 0 || (!whole && !hasCents)) return null;
  const digits = whole ? 0 : 2;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency, useGrouping: false, minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(amount).replace(/\u00a0/g, ' ');
}

/** "EUR 4, USD 3.50" as the price in each currency, in the order they are written. Empty when any part of it can't be read. */
export function readPriceList(value: string | undefined): Map<string, string> {
  const prices = new Map<string, string>();
  for (const item of (value ?? '').split(',')) {
    const [, code = '', amount] = LIST_ITEM.exec(item.trim()) ?? [];
    const currency = code.toUpperCase();
    const price = isCode(code) && !prices.has(currency) ? writePrice(currency, Number(amount)) : null;
    if (price === null) return new Map();
    prices.set(currency, price);
  }
  return prices;
}

/** Where a currency is used. Countries whose currency is not here get the first price in the list. */
const COUNTRIES: Record<string, string> = {
  EUR: 'AD AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM VA XK',
  USD: 'US PR', GBP: 'GB GG IM JE', CHF: 'CH LI', SEK: 'SE', NOK: 'NO', DKK: 'DK', PLN: 'PL', CZK: 'CZ', HUF: 'HU', RON: 'RO',
  CAD: 'CA', AUD: 'AU', NZD: 'NZ', JPY: 'JP', INR: 'IN', BRL: 'BR', MXN: 'MX', KRW: 'KR', SGD: 'SG', ZAR: 'ZA', TRY: 'TR',
};

/** Europe, where the language of the browser often says nothing about the country, and the large zones of the US */
const TIME_ZONES: Record<string, string> = {
  EUR: 'Europe/Amsterdam Europe/Andorra Europe/Athens Europe/Berlin Europe/Bratislava Europe/Brussels Europe/Busingen Europe/Dublin Europe/Helsinki '
    + 'Europe/Lisbon Europe/Ljubljana Europe/Luxembourg Europe/Madrid Europe/Malta Europe/Mariehamn Europe/Monaco Europe/Nicosia Europe/Paris Europe/Podgorica Europe/Riga '
    + 'Europe/Rome Europe/San_Marino Europe/Sofia Europe/Tallinn Europe/Vatican Europe/Vienna Europe/Vilnius Europe/Zagreb '
    + 'Africa/Ceuta Asia/Famagusta Asia/Nicosia Atlantic/Azores Atlantic/Canary Atlantic/Madeira',
  GBP: 'Europe/London Europe/Belfast Europe/Gibraltar Europe/Guernsey Europe/Isle_of_Man Europe/Jersey',
  USD: 'America/New_York America/Detroit America/Chicago America/Denver America/Phoenix America/Los_Angeles America/Anchorage Pacific/Honolulu',
  CHF: 'Europe/Zurich Europe/Vaduz', SEK: 'Europe/Stockholm', NOK: 'Europe/Oslo Arctic/Longyearbyen', DKK: 'Europe/Copenhagen Atlantic/Faeroe Atlantic/Faroe', PLN: 'Europe/Warsaw',
  CZK: 'Europe/Prague', HUF: 'Europe/Budapest', RON: 'Europe/Bucharest', TRY: 'Europe/Istanbul', ISK: 'Atlantic/Reykjavik',
};

const lookUp = (table: Record<string, string>, key: string): string | undefined =>
  Object.keys(table).find((currency) => table[currency].split(' ').includes(key));

/** The currency used where this person seems to be, or undefined when that can't be told. Only the browser is asked, no server. */
export function guessCurrency(timeZone: string | undefined, languages: readonly string[]): string | undefined {
  const byZone = timeZone ? lookUp(TIME_ZONES, timeZone) : undefined;
  if (byZone) return byZone;
  // The rest of Europe has currencies of its own. The language must not turn them into US dollars, so the first price is shown.
  if (timeZone?.startsWith('Europe/')) return undefined;
  for (const language of languages) {
    const country = /[-_]([a-z]{2})(?![a-z])/i.exec(language)?.[1];
    const currency = country ? lookUp(COUNTRIES, country.toUpperCase()) : undefined;
    if (currency) return currency;
  }
  return undefined;
}
