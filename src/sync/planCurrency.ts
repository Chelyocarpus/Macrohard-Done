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

const LIST_ITEM = /^([a-z]{3})\s*(\d{1,6}(?:\.\d{1,3})?)$/i;

/** Null in a browser too old to list them: then readPriceList takes any three letters before an amount for a currency, and a word alone has to be in COUNTRIES */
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
  const codes = CODES ?? new Set(Object.keys(COUNTRIES));
  const items = text.split(/[,;]/).filter((part) => /^\s*[\p{L}\p{Sc}]{1,4}\s*\d+(?:\.\d+)?\s*$/u.test(part));
  return items.length > 1 || text.split(/[^a-z]+/i).filter((word) => codes.has(word)).length > 1;
}

/**
 * "€4", "$3.50", "KWD 1.234", or null for an amount that does not exist in this currency (no yen with decimals) or costs nothing.
 * A currency whose sign is only letters ("FCFA") is written with its code, which planPrices can calculate with.
 */
function writePrice(currency: string, amount: string): string | null {
  const format = (options: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', { style: 'currency', currency, useGrouping: false, ...options });
  const decimals = (amount.split('.')[1] ?? '').replace(/0+$/, '').length; // "500.00" is a whole amount, also in yen
  const most = format({}).resolvedOptions().maximumFractionDigits ?? 2;
  if (Number(amount) === 0 || decimals > most) return null;
  const digits = Number.isInteger(Number(amount)) ? 0 : Math.max(decimals, 2);
  const sign = format({}).formatToParts(0).find((part) => part.type === 'currency')?.value ?? '';
  return format({ currencyDisplay: /\p{Sc}/u.test(sign) ? 'symbol' : 'code', minimumFractionDigits: digits, maximumFractionDigits: digits })
    .format(Number(amount)).replace(/\u00a0/g, ' ');
}

/** "EUR 4, USD 3.50" as the price in each currency, in the order they are written. Empty when any part of it can't be read. */
export function readPriceList(value: string | undefined): Map<string, string> {
  const prices = new Map<string, string>();
  for (const item of (value ?? '').split(',')) {
    const [, code = '', amount = ''] = LIST_ITEM.exec(item.trim()) ?? [];
    const currency = code.toUpperCase();
    const price = isCode(code) && !prices.has(currency) ? writePrice(currency, amount) : null;
    if (price === null) return new Map();
    prices.set(currency, price);
  }
  return prices;
}

/** Where a currency is used. Countries whose currency is not here get the first price in the list. */
const COUNTRIES: Record<string, string> = {
  EUR: 'AD AT AX BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM VA XK',
  USD: 'US AS EC GU MP PR SV VI', GBP: 'GB GG GI IM JE', CHF: 'CH LI',
  SEK: 'SE', NOK: 'NO SJ', DKK: 'DK FO GL', ISK: 'IS', PLN: 'PL', CZK: 'CZ', HUF: 'HU', RON: 'RO', MDL: 'MD', RSD: 'RS', ALL: 'AL', BAM: 'BA',
  MKD: 'MK', UAH: 'UA', BYN: 'BY', RUB: 'RU', TRY: 'TR', GEL: 'GE', AMD: 'AM', AZN: 'AZ',
  CAD: 'CA', MXN: 'MX', BRL: 'BR', ARS: 'AR', CLP: 'CL', COP: 'CO', PEN: 'PE', UYU: 'UY', BOB: 'BO', PYG: 'PY', CRC: 'CR', GTQ: 'GT', DOP: 'DO',
  AUD: 'AU', NZD: 'NZ', CNY: 'CN', TWD: 'TW', HKD: 'HK', MOP: 'MO', JPY: 'JP', KRW: 'KR', SGD: 'SG', MYR: 'MY', THB: 'TH', VND: 'VN', IDR: 'ID', PHP: 'PH',
  INR: 'IN', PKR: 'PK', BDT: 'BD', LKR: 'LK', NPR: 'NP', KZT: 'KZ', UZS: 'UZ',
  ILS: 'IL', AED: 'AE', SAR: 'SA', QAR: 'QA', KWD: 'KW', BHD: 'BH', OMR: 'OM', JOD: 'JO', EGP: 'EG', MAD: 'MA', DZD: 'DZ', TND: 'TN',
  ZAR: 'ZA', NGN: 'NG', KES: 'KE', GHS: 'GH', XOF: 'BF BJ CI GW ML NE SN TG', XAF: 'CF CG CM GA GQ TD', XPF: 'NC PF WF',
};

/** Europe, where the language of the browser often says nothing about the country, and the US with its territories */
const TIME_ZONES: Record<string, string> = {
  EUR: 'Europe/Amsterdam Europe/Andorra Europe/Athens Europe/Berlin Europe/Bratislava Europe/Brussels Europe/Busingen Europe/Dublin Europe/Helsinki '
    + 'Europe/Lisbon Europe/Ljubljana Europe/Luxembourg Europe/Madrid Europe/Malta Europe/Mariehamn Europe/Monaco Europe/Nicosia Europe/Paris Europe/Podgorica Europe/Riga '
    + 'Europe/Rome Europe/San_Marino Europe/Sofia Europe/Tallinn Europe/Vatican Europe/Vienna Europe/Vilnius Europe/Zagreb '
    + 'Africa/Ceuta Asia/Famagusta Asia/Nicosia Atlantic/Azores Atlantic/Canary Atlantic/Madeira',
  GBP: 'Europe/London Europe/Belfast Europe/Gibraltar Europe/Guernsey Europe/Isle_of_Man Europe/Jersey',
  USD: 'America/New_York America/Detroit America/Chicago America/Menominee America/Denver America/Boise America/Phoenix America/Los_Angeles '
    + 'America/Anchorage America/Juneau America/Metlakatla America/Nome America/Sitka America/Yakutat America/Adak Pacific/Honolulu '
    + 'America/Indianapolis America/Indiana/Indianapolis America/Indiana/Knox America/Indiana/Marengo America/Indiana/Petersburg America/Indiana/Tell_City '
    + 'America/Indiana/Vevay America/Indiana/Vincennes America/Indiana/Winamac America/Louisville America/Kentucky/Louisville America/Kentucky/Monticello '
    + 'America/North_Dakota/Beulah America/North_Dakota/Center America/North_Dakota/New_Salem '
    + 'America/Puerto_Rico America/St_Thomas Pacific/Guam Pacific/Pago_Pago Pacific/Saipan',
  CHF: 'Europe/Zurich Europe/Vaduz', SEK: 'Europe/Stockholm', NOK: 'Europe/Oslo Arctic/Longyearbyen', DKK: 'Europe/Copenhagen Atlantic/Faeroe Atlantic/Faroe',
  ISK: 'Atlantic/Reykjavik', PLN: 'Europe/Warsaw', CZK: 'Europe/Prague', HUF: 'Europe/Budapest', RON: 'Europe/Bucharest', MDL: 'Europe/Chisinau',
  RSD: 'Europe/Belgrade', ALL: 'Europe/Tirane', BAM: 'Europe/Sarajevo', MKD: 'Europe/Skopje', UAH: 'Europe/Kiev Europe/Kyiv', BYN: 'Europe/Minsk', TRY: 'Europe/Istanbul',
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
