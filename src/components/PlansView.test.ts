import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanText } from '../sync/planText.ts';

/** What the page would read from the stores */
const copy = vi.hoisted(() => ({
  sync: { identity: null as object | null, checking: false, phase: 'signed-out' },
  plan: null as object | null,
  currency: undefined as string | undefined,
}));
vi.mock('../sync/planCurrency.ts', async (importOriginal) => ({ ...await importOriginal<typeof import('../sync/planCurrency.ts')>(), guessCurrency: () => copy.currency }));
vi.mock('../sync/supabaseRemote.ts', () => ({ isPlanRequired: true }));
vi.mock('../stores/syncStore.ts', () => ({ useSyncStore: (select: (state: typeof copy.sync) => unknown) => select(copy.sync) }));
vi.mock('../hooks/useAccountPlan.ts', () => ({ useAccountPlan: () => ({ text: copy.plan, retry: null }) }));

/** The Sync card and the Price row as a person reads them */
async function openPage(month?: string, year?: string) {
  vi.resetModules(); // the prices are read once, when the page is loaded
  vi.doMock('../sync/planOffer.ts', async (importOriginal) => {
    const real = await importOriginal<typeof import('../sync/planOffer.ts')>();
    return { ...real, hasFreeMonth: true, offeredPrices: real.planOffers(month, year) };
  });
  const { PlansView } = await import('./PlansView.tsx');
  const html = renderToStaticMarkup(createElement(PlansView));
  const read = (part = '') => part.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const card = /<article aria-label="Sync".*?<\/article>/s.exec(html)?.[0];
  return { card: read(card), switches: card?.match(/type="radio"/g)?.length ?? 0, currencies: [...(card ?? '').matchAll(/<option value="(\w+)"/g)].map(([, code]) => code), row: read(/<th[^>]*>Price<\/th>.*?<\/tr>/s.exec(html)?.[0]) };
}

describe('the Sync card on the Plans page', () => {
  beforeEach(() => {
    copy.sync = { identity: null, checking: false, phase: 'signed-out' };
    copy.plan = null;
    copy.currency = undefined;
  });

  it('has a switch only when there are two prices to choose from', async () => {
    const both = await openPage('€4', '€36');
    expect(both.switches).toBe(2);
    expect(both.card).toContain('€3 / month Billed €36 once a year');

    const monthly = await openPage('€4');
    expect(monthly.switches).toBe(0);
    expect(monthly.card).toContain('€4 / month Billed €4 every month');
    expect(monthly.row).toContain('€4 a month');

    const yearly = await openPage(undefined, '€36');
    expect(yearly.switches).toBe(0);
    expect(yearly.card).toContain('€3 / month Billed €36 once a year');
    expect(yearly.row).toContain('€36 a year (€3 a month)');
  });

  it('shows the currency of the person, with the others to choose from, in the card and in the comparison', async () => {
    const lists = ['EUR 4, USD 5', 'EUR 36, USD 45'] as const;
    for (const currency of [undefined, 'EUR', 'JPY']) {
      copy.currency = currency;
      const euros = await openPage(...lists);
      expect(euros.card).toContain('€3 / month Billed €36 once a year');
      expect(euros.currencies).toEqual(['EUR', 'USD']);
    }
    copy.currency = 'USD';
    const dollars = await openPage(...lists);
    expect(dollars.card).toContain('(save $15)');
    expect(dollars.card).toContain('$3.75 / month Billed $45 once a year');
    expect(dollars.row).toContain('$45 a year ($3.75 a month), or $5 month by month');
    expect(dollars.card + dollars.row).not.toContain('€');
    expect((await openPage('€4', '€36')).currencies).toEqual([]);
  });

  it('says so when no price is set', async () => {
    const none = await openPage();
    expect(none.switches).toBe(0);
    expect(none.card).toContain('Paid plan No price listed');
    expect(none.card).not.toContain('/ month');
    expect(none.row).toContain('A paid plan');
  });

  it('never shows the price as a bill to someone who has a plan, or may have one', async () => {
    const plan: PlanText = { title: 'Free month', line: 'Syncing is free until then.', more: null, endsSoon: false, over: false, known: true };
    copy.sync = { identity: {}, checking: false, phase: 'idle' };
    for (const text of [plan, { ...plan, title: 'Your plan', known: false }]) {
      copy.plan = text;
      const { card } = await openPage('€4', '€36');
      expect(card).toContain('€3 / month €36 if paid once a year');
      expect(card).not.toContain('Billed');
    }

    // Renewed, but syncing has not started again
    copy.plan = plan;
    copy.sync = { identity: {}, checking: false, phase: 'needs-plan' };
    expect((await openPage('€4', '€36')).card).not.toContain('Billed');
    // The app is starting, or could not start: nobody knows who is signed in
    for (const sync of [{ identity: null, checking: true, phase: 'signed-out' }, { identity: null, checking: false, phase: 'error' }]) {
      copy.sync = sync;
      expect((await openPage('€4', '€36')).card, sync.phase).not.toContain('Billed');
    }

    copy.sync = { identity: {}, checking: false, phase: 'needs-plan' };
    copy.plan = { ...plan, over: true };
    expect((await openPage('€4', '€36')).card).toContain('Billed €36 once a year');
  });
});
