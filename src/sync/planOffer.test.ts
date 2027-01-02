import { describe, expect, it } from 'vitest';
import { planQuickAdd } from '../utils/quickAdd.ts';
import { FREE_PROFILES, offerFor, parsePrice, planOffers, planPrices, profileLimit, QUICK_ADD_EXAMPLE } from './planOffer.ts';

describe('parsePrice', () => {
  it('shows the price as it was written, and nothing when it is missing or too long to be one', () => {
    expect(parsePrice(' €3 ')).toBe('€3');
    for (const value of [undefined, '', '   ', 'x'.repeat(21)]) expect(parsePrice(value)).toBeNull();
  });
});

describe('planPrices', () => {
  const monthly = { price: '€3.50', per: '/ month', billed: 'Billed €3.50 every month', ifPaid: '€3.50 if paid every month' };
  const perMonth = (year: string, month?: string) => planPrices(month, year).yearly?.price;

  it('shows a yearly price per month, with what is charged and what it saves', () => {
    expect(planPrices('€3.50', '€30')).toEqual({
      yearly: { price: '€2.50', per: '/ month', billed: 'Billed €30 once a year', ifPaid: '€30 if paid once a year' },
      monthly,
      saving: '€12',
      summary: '€30 a year (€2.50 a month), or €3.50 month by month',
    });
  });

  it('rounds the month up, so it never says less than people pay', () => {
    expect(perMonth('€29')).toBe('€2.42'); // 2.4166…
    expect(perMonth('€25')).toBe('€2.09'); // 2.0833…
    expect(perMonth('€0.01')).toBe('€0.01');
    expect(perMonth('€36')).toBe('€3');
  });

  it('writes the calculated amounts the way the prices are written', () => {
    expect(perMonth('30 €')).toBe('2.50 €');
    expect(perMonth('CHF 30')).toBe('CHF 2.50');
    expect(perMonth('US$30')).toBe('US$2.50');
    expect(perMonth('300 kr')).toBe('25 kr');
    expect(perMonth('30\u00a0€')).toBe('2.50\u00a0€');
    expect(perMonth('30')).toBe('2.50');
    expect(perMonth('29,40 €')).toBe('2,45 €');
    expect(perMonth('30 €', '3,50 €')).toBe('2,50 €');
    expect(planPrices('3,55 €', '30 €').saving).toBe('12,60 €');
    expect(planPrices('€3.5', '€30').saving).toBe('€12');
  });

  it('writes no decimals in a currency that has no cents', () => {
    expect(planPrices('¥500', '¥5000')).toMatchObject({ yearly: { price: '¥417' }, saving: '¥1000', summary: '¥5000 a year (¥417 a month), or ¥500 month by month' });
    for (const [year, month] of [['₩50000', '₩4167'], ['50000 ₫', '4167 ₫'], ['JP¥5000', 'JP¥417'], ['￥5000', '￥417'], ['JPY 5000', 'JPY 417'], ['5000 KRW', '417 KRW'], ['JPY 5000.00', 'JPY 417'], ['¥6000', '¥500']]) {
      expect(perMonth(year), year).toBe(month);
    }
    // Decimals in another currency say nothing about the yen
    expect(perMonth('¥5000', '$3.50')).toBe('¥417');
    // The saving is rounded down, so it never promises more than people save
    expect(planPrices('JPY 3.55', 'JPY 30').saving).toBe('JPY 12');
    expect(planPrices('JPY 2.55', 'JPY 30').saving).toBeNull();
  });

  it('keeps the decimals of a yuan price, which has the sign of the yen', () => {
    expect(perMonth('CN¥30')).toBe('CN¥2.50');
    expect(perMonth('CNY 30')).toBe('CNY 2.50');
    expect(perMonth('¥29.40')).toBe('¥2.45');
    expect(planPrices('¥3.50', '¥30')).toMatchObject({ yearly: { price: '¥2.50' }, saving: '¥12' });
  });

  it('names a saving only when both prices are in the same currency and a year at once really costs less', () => {
    for (const [month, year] of [['$3.50', '€30'], ['3', '€30'], ['€2.50', '€30'], ['€2', '€30'], ['about 3', '€30']]) {
      expect(planPrices(month, year).saving, `${month} and ${year}`).toBeNull();
    }
    expect(planPrices('€ 3.50', '€30').saving).toBe('€12');
    expect(planPrices('3.50 €', '€30').saving).toBe('€12');
  });

  it('calculates nothing from a yearly price it can\'t read for certain, and shows it as written', () => {
    for (const year of ['€1,200', '€1.200', '€30/year', '€30 yr', '30 yr', '30 pa', '30 TTC', '30 PER', 'chf 30', '30.-', '€30 EUR', '-€30', '€0', 'thirty']) {
      expect(planPrices('€3.50', year), year).toEqual({
        yearly: { price: year, per: '/ year', billed: 'Billed once a year', ifPaid: 'If paid once a year' },
        monthly,
        saving: null,
        summary: `${year} a year, or €3.50 month by month`,
      });
    }
  });

  it('leaves out a yearly text that is too long to be a price', () => {
    expect(planPrices('€3', '€30 per year, incl. VAT').yearly).toBeNull();
  });

  it('says that VAT is included wherever it names what is charged, and only when told so', () => {
    expect(planPrices('€4', '€36', true)).toEqual({
      yearly: { price: '€3', per: '/ month', billed: 'Billed €36 once a year, incl. VAT', ifPaid: '€36 if paid once a year, incl. VAT' },
      monthly: { price: '€4', per: '/ month', billed: 'Billed €4 every month, incl. VAT', ifPaid: '€4 if paid every month, incl. VAT' },
      saving: '€12',
      summary: '€36 a year (€3 a month), or €4 month by month, incl. VAT',
    });
    expect(planPrices(undefined, '€1,200', true)).toMatchObject({ yearly: { billed: 'Billed once a year, incl. VAT', ifPaid: 'If paid once a year, incl. VAT' }, summary: '€1,200 a year, incl. VAT' });
    expect(planPrices('€4', undefined, true).summary).toBe('€4 a month, incl. VAT');
    expect(planPrices(undefined, undefined, true).summary).toBe('A paid plan');
    expect(JSON.stringify(planPrices('€4', '€36'))).not.toContain('VAT');
  });

  it('works with one price or none', () => {
    expect(planPrices('€3', undefined)).toEqual({ yearly: null, monthly: { price: '€3', per: '/ month', billed: 'Billed €3 every month', ifPaid: '€3 if paid every month' }, saving: null, summary: '€3 a month' });
    expect(planPrices(' ', '€30')).toMatchObject({ yearly: { price: '€2.50' }, monthly: null, saving: null, summary: '€30 a year (€2.50 a month)' });
    expect(planPrices(undefined, '')).toEqual({ yearly: null, monthly: null, saving: null, summary: 'A paid plan' });
  });
});

describe('planOffers', () => {
  it('calculates each currency by itself', () => {
    expect(planOffers('EUR 4, USD 5, JPY 500', 'EUR 36, USD 45, JPY 5000', 'true')).toEqual([
      { currency: 'EUR', prices: planPrices('€4', '€36', true) },
      { currency: 'USD', prices: planPrices('$5', '$45', true) },
      { currency: 'JPY', prices: planPrices('¥500', '¥5000', true) },
    ]);
    expect(planOffers('EUR 4, USD 5', 'USD 45, EUR 36')[1]?.prices).toMatchObject({ yearly: { price: '$3.75' }, saving: '$15', summary: '$45 a year ($3.75 a month), or $5 month by month' });
  });

  it('says that VAT is included only for the currencies that are named', () => {
    const withVat = (vat?: string) => planOffers('EUR 4, USD 5, GBP 4', 'EUR 36, USD 45, GBP 36', vat).filter(({ prices }) => JSON.stringify(prices).includes('VAT')).map(({ currency }) => currency);
    expect(withVat('EUR')).toEqual(['EUR']);
    expect(withVat(' eur, GBP ')).toEqual(['EUR', 'GBP']);
    expect(withVat(' True ')).toEqual(['EUR', 'USD', 'GBP']);
    for (const vat of [undefined, '', 'false', 'EURO', 'CHF', 'EUR, not USD', 'EUR, USD and GBP do not', 'EUR 19%']) expect(withVat(vat), vat).toEqual([]);
    // The currency of a price that is not in a list is not known, so a code does not count for it
    expect(JSON.stringify(planOffers('€4', '€36', 'EUR'))).not.toContain('VAT');
  });

  it('can calculate with every currency the browser knows', () => {
    for (const code of Intl.supportedValuesOf('currency').filter((code) => code !== 'EUR')) {
      expect(planOffers(`EUR 4, ${code} 12`, `EUR 36, ${code} 120`)[1]?.prices, code).toMatchObject({ yearly: { per: '/ month' }, saving: expect.stringContaining('24') });
    }
    // Three decimals are shown as written, for the whole year
    expect(planOffers('EUR 4, KWD 1.234', 'EUR 36, KWD 12.345')[1]?.prices).toMatchObject({ monthly: { price: 'KWD 1.234' }, yearly: { price: 'KWD 12.345', per: '/ year' } });
  });

  it('is one offer, as written, when no list is set', () => {
    for (const [month, year] of [['€4', '€36'], ['EUR 4', 'EUR 36'], ['€4', undefined], [undefined, undefined], ['€4', 'EUR 36']]) {
      expect(planOffers(month, year, 'true')).toEqual([{ currency: null, prices: planPrices(month, year, true) }]);
    }
  });

  it('shows only the price it has for a currency that one of the lists leaves out', () => {
    const offers = planOffers('EUR 4, USD 5', 'EUR 36, GBP 30');
    expect(offers.map(({ currency, prices }) => [currency, prices.monthly?.price, prices.yearly?.price])).toEqual([['EUR', '€4', '€3'], ['USD', '$5', undefined], ['GBP', undefined, '£2.50']]);
  });

  it('never shows a list as if it were one price, also when only one setting is a list or has a mistake', () => {
    for (const [month, year] of [['EUR 4, USD 5', '€36'], ['EUR 4, USD 5', 'EUR 36; USD 45'], ['EUR 4, USD 5', undefined]]) {
      expect(planOffers(month, year), year).toEqual([{ currency: 'EUR', prices: planPrices('€4', undefined) }, { currency: 'USD', prices: planPrices('$5', undefined) }]);
    }
    for (const month of ['EUR 4, USD', 'EUR 4, USDX 4', 'EUR 4, US$ 4', '€4, $4']) {
      expect(planOffers(month, '€36'), month).toEqual([{ currency: null, prices: planPrices(undefined, undefined) }]);
    }
    expect(planOffers('€4', 'EUR 36, USD 45').map(({ prices }) => [prices.monthly, prices.yearly?.price])).toEqual([[null, '€3'], [null, '$3.75']]);
  });

  it("picks the person's own currency, else the first", () => {
    const offers = planOffers('EUR 4, USD 5', 'EUR 36, USD 45');
    expect(offerFor(offers, 'USD').currency).toBe('USD');
    for (const currency of ['JPY', undefined]) expect(offerFor(offers, currency).currency).toBe('EUR');
    expect(offerFor(planOffers('€4', '€36'), 'USD').prices.monthly?.price).toBe('€4');
  });
});

it('the example on the Plans page sets the day, time and star, as the page says', () => {
  const now = new Date(2026, 10, 25, 10); // a Wednesday
  const task = planQuickAdd(QUICK_ADD_EXAMPLE, { view: 'all', categories: [], lists: [], now });
  expect(task).toMatchObject({ title: 'Pay rent', options: { important: true, dueDate: new Date(2026, 10, 27), dueTime: 9 * 60 } });
});

describe('profileLimit', () => {
  const identity = { label: 'a@example.com', method: 'email' } as unknown as Parameters<typeof profileLimit>[1]['identity'];
  it('limits people without a plan: signed out, or refused by the server', () => {
    expect(profileLimit(true, { phase: 'signed-out', identity: null, checking: false })).toBe(FREE_PROFILES);
    expect(profileLimit(true, { phase: 'needs-plan', identity, checking: false })).toBe(FREE_PROFILES);
  });
  it('does not limit a plan, one that could not be checked, or a start that failed', () => {
    for (const phase of ['idle', 'syncing', 'conflict', 'error', 'unknown'] as const) expect(profileLimit(true, { phase, identity, checking: false })).toBeNull();
    expect(profileLimit(true, { phase: 'error', identity: null, checking: false })).toBeNull();
  });
  it('does not limit someone while it is not known who is signed in, but does once the answer is no plan', () => {
    expect(profileLimit(true, { phase: 'signed-out', identity: null, checking: true })).toBeNull();
    expect(profileLimit(true, { phase: 'needs-plan', identity, checking: true })).toBe(FREE_PROFILES);
  });
  it('does not limit a copy without plans', () => {
    expect(profileLimit(false, { phase: 'signed-out', identity: null, checking: false })).toBeNull();
    expect(profileLimit(false, { phase: 'off', identity: null, checking: false })).toBeNull();
  });
});
