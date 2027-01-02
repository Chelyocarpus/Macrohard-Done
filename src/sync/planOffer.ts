import type { SyncPhase } from '../stores/syncStore.ts';
import { parseGitHubFlag, type AccountIdentity } from './authFlow.ts';
import { namesSeveralCurrencies, readPriceList } from './planCurrency.ts';
import { isPlanRequired } from './supabaseRemote.ts';

/** The price as the person who runs this copy wrote it, or null when they set none (then the page shows no number) */
export function parsePrice(value: string | undefined): string | null {
  const price = value?.trim() ?? '';
  return price && price.length <= 20 ? price : null;
}

/** What the Plans page shows for one way to pay */
export interface PriceOption {
  /** The big figure */
  price: string;
  per: '/ month' | '/ year';
  /** What is really charged, and how often. Always shown next to the big figure. */
  billed: string;
  /** The same for someone who has a plan now, or may have one. "Billed €36" would read as their own bill, also in a free month. */
  ifPaid: string;
}

export interface PlanPrices {
  yearly: PriceOption | null;
  monthly: PriceOption | null;
  /** What a year costs less when it is paid at once ("€12"), or null when it does not cost less or that can't be told */
  saving: string | null;
  /** All prices in one line */
  summary: string;
}

interface Amount { cents: number; before: string; after: string; currency: string; separator: string | undefined }

const CURRENCY_SIGN = /^(?:\p{Lu}{0,2}\p{Sc}|kr|zł|Kč|Ft|lei|Fr)$/u;

/**
 * A sign ("€", "US$"), a common short form or a real code ("CHF"). Not just any letters: "30 yr" and "30 TTC" are no amounts in
 * "yr" and "TTC". A browser too old to list the codes reads none, so the price then shows as it was written.
 */
function isCurrency(text: string): boolean {
  return CURRENCY_SIGN.test(text) || (/^[A-Z]{3}$/.test(text) && typeof Intl.supportedValuesOf === 'function' && Intl.supportedValuesOf('currency').includes(text));
}

/** The signs of yen, won, dong and guaraní */
const SIGN_WITHOUT_CENTS = /^(?:(?:JP)?[¥￥]|[₩￦₫₲])$/u;

/**
 * Whether amounts in this currency have no decimals ("¥417", never "¥416.67"). A code is looked up. "¥" is also the sign of the
 * yuan, which has cents: a price written with decimals (`decimals`) shows that they exist.
 */
function hasNoCents(currency: string, decimals: boolean): boolean {
  if (/^[A-Z]{3}$/.test(currency)) return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits === 0;
  return !decimals && SIGN_WITHOUT_CENTS.test(currency);
}

/**
 * An amount with a currency on one side at most: "€30", "3,50 €", "CHF 30". Null for anything else ("€1,200", "€30/year"): a
 * figure calculated from a text that was misread would be a wrong price.
 */
function parseAmount(price: string): Amount | null {
  const match = /^(\D*)(\d{1,6})(?:([.,])(\d{1,2}))?(\D*)$/.exec(price);
  if (!match) return null;
  const [, before, whole, separator, decimals = '', after] = match;
  const cents = Number(whole) * 100 + Number(decimals.padEnd(2, '0'));
  if (cents === 0 || (before.trim() && after.trim())) return null;
  const currency = before.trim() || after.trim();
  return currency === '' || isCurrency(currency) ? { cents, before, after, currency, separator } : null;
}

/**
 * The prices from the two build settings. What a year costs per month and what it saves are calculated here, so they always fit
 * the amount that is charged. The month is rounded up and the saving down, to a cent or to a whole unit in a currency without
 * cents: the page never promises less than people pay, or more than they save.
 * `vatIncluded`: the person who runs this copy says that both prices include VAT. Only then does the page say so.
 */
export function planPrices(monthText: string | undefined, yearText: string | undefined, vatIncluded = false): PlanPrices {
  const vat = vatIncluded ? ', incl. VAT' : '';
  const month = parsePrice(monthText);
  const year = parsePrice(yearText);
  const monthAmount = month === null ? null : parseAmount(month);
  const yearAmount = year === null ? null : parseAmount(year);

  const separator = yearAmount?.separator ?? monthAmount?.separator ?? '.';
  const write = (cents: number, { before, after }: Amount) => {
    const decimals = cents % 100 === 0 ? '' : separator + String(cents % 100).padStart(2, '0');
    return `${before}${Math.floor(cents / 100)}${decimals}${after}`;
  };

  const monthly: PriceOption | null = month === null ? null : { price: month, per: '/ month', billed: `Billed ${month} every month${vat}`, ifPaid: `${month} if paid every month${vat}` };
  const sameCurrency = yearAmount !== null && monthAmount !== null && yearAmount.currency === monthAmount.currency;
  const decimals = !!yearAmount?.separator || (sameCurrency && !!monthAmount.separator);
  const step = yearAmount && hasNoCents(yearAmount.currency, decimals) ? 100 : 1;
  const perMonth = yearAmount && write(Math.ceil(yearAmount.cents / (12 * step)) * step, yearAmount);
  const yearly: PriceOption | null = year === null ? null
    : perMonth ? { price: perMonth, per: '/ month', billed: `Billed ${year} once a year${vat}`, ifPaid: `${year} if paid once a year${vat}` }
    : { price: year, per: '/ year', billed: `Billed once a year${vat}`, ifPaid: `If paid once a year${vat}` };

  const lessCents = sameCurrency ? Math.floor((monthAmount.cents * 12 - yearAmount.cents) / step) * step : 0;
  const saving = yearAmount && lessCents > 0 ? write(lessCents, yearAmount) : null;

  const yearSummary = year && `${year} a year${perMonth ? ` (${perMonth} a month)` : ''}`;
  const amounts = yearSummary && month ? `${yearSummary}, or ${month} month by month` : yearSummary ?? (month && `${month} a month`);
  return { yearly, monthly, saving, summary: amounts ? amounts + vat : 'A paid plan' };
}

/** The prices in one currency */
export interface PlanOffer {
  /** "EUR", or null when the prices are not a list of currencies: then this is the only offer */
  currency: string | null;
  prices: PlanPrices;
}

/**
 * The same two settings, each with one price or with a list ("EUR 4, USD 4"). There is always at least one offer, and the first
 * one is for everybody whose currency is not in the list. A currency that only one of the lists has gets only that price. Next to
 * a list, a setting that can't be read as one is left out: nobody can tell which currency "36" belongs to.
 * `vatIncluded`: "true" when every price includes VAT, or the codes of the currencies whose prices do ("EUR, GBP"). Codes say
 * nothing about a price that is not in a list, because its currency is not known. Any other text ("EUR, not USD") counts for none.
 */
export function planOffers(monthText: string | undefined, yearText: string | undefined, vatIncluded?: string): [PlanOffer, ...PlanOffer[]] {
  const everyPrice = parseGitHubFlag(vatIncluded);
  const codes = (vatIncluded ?? '').toUpperCase().split(',').map((code) => code.trim());
  const withVat = new Set(codes.every((code) => /^[A-Z]{3}$/.test(code)) ? codes : []);
  if (!namesSeveralCurrencies(monthText) && !namesSeveralCurrencies(yearText)) {
    return [{ currency: null, prices: planPrices(monthText, yearText, everyPrice) }];
  }
  const month = readPriceList(monthText);
  const year = readPriceList(yearText);
  const offer = (currency: string): PlanOffer => ({ currency, prices: planPrices(month.get(currency), year.get(currency), everyPrice || withVat.has(currency)) });
  const [first, ...others] = new Set([...month.keys(), ...year.keys()]);
  return first ? [offer(first), ...others.map(offer)] : [{ currency: null, prices: planPrices(undefined, undefined) }];
}

/** The offer in this currency, else the first one */
export function offerFor(offers: readonly [PlanOffer, ...PlanOffer[]], currency: string | undefined): PlanOffer {
  return offers.find((offer) => offer.currency !== null && offer.currency === currency) ?? offers[0];
}

/** How many profiles the app offers without a plan */
export const FREE_PROFILES = 2;

/**
 * How many profiles there may be now, or null for no limit. Only a copy that asks for a plan has a limit, and only for someone
 * without one, or who is signed out (then nobody can tell). An account whose plan is not known yet or could not be
 * checked, or a start that failed, is not taken for one without a plan.
 * This is the app's own rule: profiles are made on the device, so no server can enforce it.
 */
export function profileLimit(planRequired: boolean, { phase, identity, checking }: { phase: SyncPhase; identity: AccountIdentity | null; checking: boolean }): number | null {
  if (!planRequired) return null;
  const withoutPlan = phase === 'needs-plan' || (identity === null && phase !== 'error' && !checking);
  return withoutPlan ? FREE_PROFILES : null;
}

/** Shown on the Plans page as what one line can do. planOffer.test.ts checks that the app really reads it that way. */
export const QUICK_ADD_EXAMPLE = 'Pay rent friday 9:00 !';

/** What the plan of this copy costs in each currency, for the Plans page */
export const offeredPrices = planOffers(
  import.meta.env.VITE_SYNC_PLAN_PRICE as string | undefined,
  import.meta.env.VITE_SYNC_PLAN_YEAR_PRICE as string | undefined,
  import.meta.env.VITE_SYNC_PLAN_VAT_INCLUDED as string | undefined,
);
/** New accounts start with a free month. Only the text: the month itself is given by the server (free-first-month.sql). */
export const hasFreeMonth = isPlanRequired && parseGitHubFlag(import.meta.env.VITE_SYNC_PLAN_FREE_MONTH as string | undefined);
