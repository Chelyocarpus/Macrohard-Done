import { describe, expect, it, vi } from 'vitest';
import { guessCurrency, namesSeveralCurrencies, readPriceList } from './planCurrency.ts';

const texts = (value: string | undefined) => [...readPriceList(value).values()];

describe('readPriceList', () => {
  it('reads one price per currency, in the order they are written', () => {
    expect([...readPriceList(' EUR 4, usd 3.5,GBP4 ')]).toEqual([['EUR', '€4'], ['USD', '$3.50'], ['GBP', '£4']]);
  });

  it('keeps the dollars of different countries apart, and writes a currency without a sign with its code', () => {
    expect(texts('USD 4, CAD 5, AUD 6, CHF 3.50')).toEqual(['$4', 'CA$5', 'A$6', 'CHF 3.50']);
  });

  it('writes large amounts without a separator, so the page can still calculate with them', () => {
    expect(texts('JPY 5000.00, KRW 50000')).toEqual(['¥5000', '₩50000']);
  });

  it('writes the third decimal of a currency that has one, and a sign that is only letters as the code', () => {
    expect(texts('KWD 1.234, BHD 3.5, EUR 4')).toEqual(['KWD 1.234', 'BHD 3.50', '€4']);
    expect(texts('XAF 3000, XOF 2500, XPF 500')).toEqual(['XAF 3000', 'XOF 2500', 'XPF 500']);
  });

  it('uses nothing of a list with a mistake in it', () => {
    for (const value of [undefined, '', 'EUR', 'EUR 4, USD', 'EUR 4, USD four', 'EUR 4, USD 4,', 'EUR 4,50, USD 4', 'EUR 4; USD 4', 'EUR 4, QQQ 4', 'EUR 4, EUR 5', 'EUR 4, JPY 3.50', 'EUR 4, USD 0', 'EUR 4, USD -4', 'EUR 4, USD 1234567', 'EUR 4.123, USD 4', 'EUR 4, KWD 1.2345']) {
      expect(texts(value), value).toEqual([]);
    }
  });
});

it('tells a list, also one with a mistake, from a single price', () => {
  for (const value of ['EUR 4, USD 4', 'eur4,usd4', 'EUR 4; USD 4', 'EUR 4, USD', 'EUR 4 USD 4', 'EUR 4, USDX 4', 'EUR 4, UDS 4', 'EUR 4, US$ 4', '€4, $4']) expect(namesSeveralCurrencies(value), value).toBe(true);
  for (const value of [undefined, '', '€4', '4', 'EUR 4', 'CHF 4.50', 'EUR 30, incl. VAT', '30 TTC', '€1,200', '€1,200 EUR', '3,50 €', '€30/year', '4, 5', '€36, incl. 19% VAT', '€30/yr, 19% VAT', '€3,50, or €36', '€4, max 5 devices', '€4, all in', '€4 try, all in']) expect(namesSeveralCurrencies(value), value).toBe(false);
});

it('reads a list, and a single price, in a browser too old to know the codes', async () => {
  vi.stubGlobal('Intl', Object.create(Intl, { supportedValuesOf: { value: undefined } }));
  vi.resetModules();
  const old = await import('./planCurrency.ts');
  vi.unstubAllGlobals();
  expect(old.readPriceList('EUR 4, QQQ 4').size).toBe(2); // only without the codes, so this really is the old browser
  expect(old.namesSeveralCurrencies('EUR 4, USD 4')).toBe(true);
  expect([...old.readPriceList('EUR 4, USD 4').values()]).toEqual(['€4', '$4']);
  expect(old.namesSeveralCurrencies('EUR 4, USD')).toBe(true);
  for (const value of ['€4 and all', 'EUR 30, TTC']) expect(old.namesSeveralCurrencies(value), value).toBe(false);
});

describe('guessCurrency', () => {
  it('goes by the time zone first: an English (US) browser in Berlin gets euros', () => {
    expect(guessCurrency('Europe/Berlin', ['en-US', 'en'])).toBe('EUR');
    expect(guessCurrency('Europe/London', ['en-US'])).toBe('GBP');
    expect(guessCurrency('America/New_York', ['en-GB'])).toBe('USD');
    expect(guessCurrency('Europe/Mariehamn', ['en-US'])).toBe('EUR');
    for (const zone of ['America/Boise', 'America/Indiana/Knox', 'America/Louisville', 'Pacific/Guam']) expect(guessCurrency(zone, ['en-GB']), zone).toBe('USD');
  });

  it('never takes an English (US) browser elsewhere in Europe for an American one', () => {
    for (const zone of ['Europe/Belgrade', 'Europe/Kiev', 'Europe/Kyiv', 'Europe/Tirane', 'Atlantic/Reykjavik']) expect(guessCurrency(zone, ['en-US']), zone).not.toBe('USD');
  });

  it('else goes by the first language with a country it knows', () => {
    expect(guessCurrency('Asia/Shanghai', ['zh-CN', 'en-US'])).toBe('CNY');
    expect(guessCurrency('America/Toronto', ['en', 'fr-CA', 'en-US'])).toBe('CAD');
    expect(guessCurrency(undefined, ['zh-Hant-TW', 'ja-JP'])).toBe('TWD');
  });

  it('says so when it can not tell', () => {
    expect(guessCurrency('Asia/Dubai', ['ar', 'es-419', 'zh-Hans', 'sr-Cyrl'])).toBeUndefined();
    expect(guessCurrency(undefined, [])).toBeUndefined();
  });
});
