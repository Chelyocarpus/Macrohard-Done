import { useId, useState, type ReactNode } from 'react';
import { Check, Clock, ExternalLink } from 'lucide-react';
import { useAccountPlan } from '../hooks/useAccountPlan.ts';
import { useSyncStore } from '../stores/syncStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { guessCurrency } from '../sync/planCurrency.ts';
import { FREE_PROFILES, hasFreeMonth, offeredPrices, offerFor, QUICK_ADD_EXAMPLE } from '../sync/planOffer.ts';
import type { PlanText } from '../sync/planText.ts';
import { isPlanRequired } from '../sync/supabaseRemote.ts';
import { REPO_URL } from '../utils/appInfo.ts';
import { cn } from '../utils/cn.ts';
import { Button } from './ui/Button.tsx';

const openAccount = () => useUiStore.getState().setSignInOpen(true);

interface PlanCardProps {
  name: string;
  description: string;
  price: string;
  /** "/ month", only behind a real price */
  per?: string;
  /** What is really charged, right under the price. Without it a price per month would hide that a year is paid at once. */
  billed?: string;
  /** Changes the price below it */
  priceSwitch?: ReactNode;
  current: boolean;
  /** The plan this copy of the app sells: the one card that stands out */
  highlighted?: boolean;
  action?: ReactNode;
  note?: ReactNode;
  listTitle: string;
  /** What the person gets out of it, and under it the fact that backs it up */
  features: { gain: string; fact: string }[];
  /** Not there yet: shown apart from the list, so nobody buys the plan for it by mistake */
  planned?: { gain: string; fact: string };
}

/** On a wide screen the parts of all cards line up (subgrid): names, prices, buttons and lists each share a row */
function PlanCard({ name, description, price, per, billed, priceSwitch, current, highlighted, action, note, listTitle, features, planned }: PlanCardProps) {
  return (
    <article
      aria-label={name}
      className={cn(
        'flex flex-col gap-4 rounded-xl border bg-canvas p-5 lg:row-span-4 lg:grid lg:grid-rows-subgrid',
        highlighted ? 'border-accent shadow-lg' : 'border-line'
      )}
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-base font-semibold text-ink">{name}</h4>
          {current && <span className="rounded-full bg-accent/10 px-2 py-0.5 text-xs font-medium text-accent">Current</span>}
        </div>
        <p className="mt-1 text-sm text-muted">{description}</p>
      </div>
      <div className="lg:self-end">
        {priceSwitch}
        <div aria-live={priceSwitch ? 'polite' : undefined} aria-atomic={priceSwitch ? true : undefined}>
          <p className="text-3xl font-semibold text-ink">
            {price}
            {per && <span className="ml-1.5 text-sm font-normal text-muted">{per}</span>}
          </p>
          {billed && <p className="mt-1 text-sm text-ink">{billed}</p>}
        </div>
      </div>
      <div className="space-y-3">
        {action}
        {note && <div className="rounded-lg border border-line px-3 py-2 text-xs text-muted">{note}</div>}
      </div>
      <div className="border-t border-line pt-4">
        <p className="text-xs text-muted">{listTitle}</p>
        <ul className="mt-3 space-y-3">
          {features.map(({ gain, fact }) => (
            <li key={gain} className="flex items-start gap-2.5 text-sm">
              <Check size={16} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden="true" />
              <span>
                <span className="block font-medium text-ink">{gain}</span>
                <span className="block text-muted">{fact}</span>
              </span>
            </li>
          ))}
        </ul>
        {planned && (
          <div className="mt-4 flex items-start gap-2.5 rounded-lg bg-hover p-3 text-sm">
            <Clock size={16} className="mt-0.5 flex-shrink-0 text-muted" aria-hidden="true" />
            <div>
              <p className="text-xs text-muted">Planned</p>
              <p className="font-medium text-ink">{planned.gain}</p>
              <p className="text-muted">{planned.fact}</p>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}

type Billing = 'yearly' | 'monthly';

/** Which of the two prices the Sync card shows. Real radio buttons, so the arrow keys work and a screen reader knows them. */
function BillingSwitch({ value, saving, onChange }: { value: Billing; saving: string | null; onChange: (value: Billing) => void }) {
  const name = useId();
  const options: { value: Billing; label: string; saving?: string | null }[] = [
    { value: 'yearly', label: 'Yearly', saving },
    { value: 'monthly', label: 'Monthly' },
  ];
  return (
    <fieldset className="mb-4 min-w-0 max-w-sm">
      <legend className="sr-only">Pay yearly or monthly</legend>
      <div className="grid grid-cols-2 gap-1 rounded-lg bg-hover p-1">
        {options.map((option) => (
          <label
            key={option.value}
            className={cn(
              'relative flex min-h-9 [@media(pointer:coarse)]:min-h-11 cursor-pointer items-center justify-center rounded-md px-2 text-center text-sm font-medium transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent',
              option.value === value ? 'bg-canvas text-ink shadow-sm' : 'text-muted hover:text-ink'
            )}
          >
            <input type="radio" name={name} value={option.value} checked={option.value === value} onChange={() => onChange(option.value)} className="sr-only" />
            {/* In a narrow card the saving goes to a second line as a whole */}
            <span>{option.label}{option.saving && <> <span className="whitespace-nowrap">(save {option.saving})</span></>}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** The guess is only where to start: whoever travels, or is guessed wrong, picks another currency */
function CurrencyPicker({ value, onChange }: { value: string; onChange: (currency: string) => void }) {
  return (
    <label className="mb-4 flex items-center gap-2 text-sm text-muted">
      Prices in
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-9 rounded-md border border-field bg-canvas px-2 text-sm text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent [@media(pointer:coarse)]:h-11"
      >
        {offeredPrices.map(({ currency }) => currency && <option key={currency} value={currency}>{currency}</option>)}
      </select>
    </label>
  );
}

/** What the account has now, in the Sync card */
function YourPlanNote({ text, stopped }: { text: PlanText; stopped: boolean }) {
  return (
    <p aria-live="polite">
      <span className="font-medium text-ink">{text.title}.</span> {text.line}
      {text.over && " You can't buy or renew a plan in the app yet."}
      {stopped && text.more && ' Open Manage account and press Check again to see if you can sync now.'}
    </p>
  );
}

function Question({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-sm font-medium text-ink">{title}</dt>
      <dd className="mt-1 text-sm text-muted">{children}</dd>
    </div>
  );
}

/** What it takes to sync, with the plan and without it */
const serverComparison = (price: string): { topic: string; plan: string; own: string }[] => [
  { topic: 'To get started', plan: 'Sign in', own: 'Create a Supabase project, set up its database, connect your copy of the app' },
  { topic: 'New versions', plan: 'There when you open the app', own: 'You update your copy, and the database when it changes' },
  { topic: 'Looking after the server', plan: 'Our job', own: 'Your job' },
  { topic: 'Price', plan: price, own: 'Free, plus your time' },
];

function ServerComparison({ price }: { price: string }) {
  return (
    <section aria-labelledby="plans-comparison" className="mx-auto max-w-3xl">
      <h3 id="plans-comparison" className="text-center text-xl font-semibold text-ink [text-wrap:balance]">Keep your evenings. We run the server.</h3>
      <p className="mt-2 text-center text-sm text-muted">Both ways sync your tasks. Only one of them needs looking after.</p>
      <div className="mt-5 overflow-hidden rounded-xl border border-line">
        <table className="w-full table-fixed text-left text-sm">
          <thead>
            <tr>
              <td className="p-3 md:px-4" />
              <th scope="col" className="bg-accent/10 p-3 font-semibold text-ink md:px-4">Sync</th>
              <th scope="col" className="p-3 font-semibold text-ink md:px-4">Your own server</th>
            </tr>
          </thead>
          <tbody>
            {serverComparison(price).map(({ topic, plan, own }) => (
              <tr key={topic} className="border-t border-line align-top">
                <th scope="row" className="p-3 font-normal text-muted md:px-4">{topic}</th>
                <td className="bg-accent/10 p-3 font-medium text-ink md:px-4">{plan}</td>
                <td className="p-3 text-muted md:px-4">{own}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** The Plans page (`#/plans`): what is free, what syncing costs, and which of these you have */
export function PlansView() {
  const signedIn = useSyncStore((s) => s.identity !== null);
  // Both are kept here, because signing in swaps the component below and would undo the choice
  const [billing, setBilling] = useState<Billing>('yearly');
  const [currency, setCurrency] = useState(() => guessCurrency(Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.languages));
  if (!isPlanRequired) {
    return <p className="mx-auto w-full max-w-2xl px-4 py-6 text-sm text-muted">This copy of the app has no plans. Everything in it is free, syncing included.</p>;
  }
  const choice = { billing, onBilling: setBilling, currency, onCurrency: setCurrency };
  return signedIn ? <AccountPlans {...choice} /> : <Plans plan={null} {...choice} />;
}

interface PriceChoice {
  billing: Billing;
  onBilling: (billing: Billing) => void;
  /** Undefined when it could not be guessed. It may also be one without a price here. */
  currency: string | undefined;
  onCurrency: (currency: string) => void;
}

/** The plan is only looked up for someone signed in, so this is a component of its own */
function AccountPlans(choice: PriceChoice) {
  return <Plans plan={useAccountPlan().text} {...choice} />;
}

/** `plan`: what the account has, or null when nobody is signed in */
function Plans({ plan, billing, onBilling, currency, onCurrency }: { plan: PlanText | null } & PriceChoice) {
  const signedIn = plan !== null;
  const stopped = useSyncStore((s) => s.phase === 'needs-plan');
  const unknownPerson = useSyncStore((s) => s.identity === null && (s.checking || s.phase === 'error'));
  // No card is marked as long as the plan is not known, or while the app is starting or could not start (then nobody knows who is signed in)
  const unknown = plan ? !plan.known && !stopped : unknownPerson;
  // The mark and the note under the button use the same answer, so they can't contradict each other
  const syncing = signedIn && !stopped && !unknown && !plan.over;
  // "Billed" is only for someone who surely has no plan. Also while the app starts, or when a plan was renewed but syncing has not started again
  const mayHavePlan = plan ? !plan.over : unknownPerson;
  const offer = offerFor(offeredPrices, currency);
  const { yearly, monthly, saving, summary } = offer.prices;
  const shownPrice = yearly && monthly ? { yearly, monthly }[billing] : yearly ?? monthly;
  return (
    <div className="mx-auto w-full max-w-5xl space-y-10 px-4 py-6 md:px-6 md:py-10">
      <div className="mx-auto max-w-xl text-center">
        <h3 className="text-2xl font-semibold text-ink [text-wrap:balance]">The app is free. A plan adds syncing.</h3>
        <p className="mt-2 text-sm text-muted">Lists, tasks and reminders all work without paying. With a plan, they are the same on every device you use.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 lg:grid-rows-[auto_auto_auto_1fr]">
        <PlanCard
          name="Without a plan"
          description="The whole app, on one device."
          price="Free"
          billed="No account needed"
          current={!syncing && !unknown}
          listTitle="Included:"
          features={[
            { gain: 'Plan a task in one line', fact: `Type “${QUICK_ADD_EXAMPLE}” and the day, time and star are set.` },
            { gain: 'Know what today needs', fact: 'My Day shows what is due today and starts fresh tomorrow.' },
            { gain: 'Keep work out of your weekend', fact: `${FREE_PROFILES} profiles, each with its own lists, tasks and tags.` },
            { gain: 'Carry on without internet', fact: 'On a plane or in a tunnel, your tasks open and save.' },
            { gain: 'Keep it to yourself', fact: 'No account. Your tasks stay on this device, and you can export them any time.' },
          ]}
        />
        <PlanCard
          name="Sync"
          description="The same tasks on all your devices."
          price={shownPrice?.price ?? 'Paid plan'}
          per={shownPrice?.per}
          billed={(mayHavePlan ? shownPrice?.ifPaid : shownPrice?.billed) ?? 'No price listed'}
          priceSwitch={(offeredPrices.length > 1 || (yearly && monthly)) && (
            <>
              {offeredPrices.length > 1 && offer.currency && <CurrencyPicker value={offer.currency} onChange={onCurrency} />}
              {yearly && monthly && <BillingSwitch value={billing} saving={saving} onChange={onBilling} />}
            </>
          )}
          current={syncing}
          highlighted
          action={<Button className="h-auto min-h-10 w-full" variant={syncing ? 'secondary' : 'primary'} onClick={openAccount}>{signedIn ? 'Manage account' : unknownPerson ? 'Open account' : 'Sign in or create an account'}</Button>}
          note={plan
            ? <YourPlanNote text={plan} stopped={stopped} />
            : hasFreeMonth ? 'New accounts start with a free month. No payment details needed.' : "You can't buy a plan in the app yet."}
          listTitle="The whole app, plus:"
          features={[
            { gain: 'Start on your laptop, finish on your phone', fact: 'Sign in on any device and open your lists, tasks and tags there.' },
            { gain: 'Nothing to set up', fact: 'Sign in and it works. We run the server, so you never have to.' },
            { gain: 'A profile for every part of your life', fact: 'Unlimited profiles: work, home, the club, the move.' },
            { gain: 'Never copy a list again', fact: 'Changes reach your account in seconds, or once you are back online.' },
            { gain: 'Lose your phone, not your to-do list', fact: 'Sign in on the new one and pick up from your last sync.' },
          ]}
          planned={{ gain: 'Files on your tasks', fact: 'File uploads will come to this plan. They are not included yet.' }}
        />
        <PlanCard
          name="Your own server"
          description="Syncing you run yourself."
          price="Free"
          billed="Nothing to pay us"
          current={false}
          action={(
            <a
              href={`${REPO_URL}#cloud-sync-optional`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-md bg-hover px-4 font-medium text-ink transition-colors hover:bg-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              How to set it up
              <ExternalLink size={14} aria-hidden="true" />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          )}
          note="You set up and look after your own copy of this app and a Supabase project (its free tier is enough)."
          listTitle="The whole app and syncing, plus:"
          features={[
            { gain: 'Your tasks in your own database', fact: 'They go to your Supabase project and nowhere else.' },
            { gain: 'Sync without our plan', fact: 'With unlimited profiles, as in the plan.' },
            { gain: 'See how it works, and change it', fact: 'The whole app is open source.' },
          ]}
        />
      </div>

      <ServerComparison price={summary} />

      <section aria-labelledby="plans-questions" className="mx-auto max-w-2xl">
        <h3 id="plans-questions" className="text-base font-semibold text-ink">Good to know</h3>
        <dl className="mt-4 space-y-5">
          <Question title="What happens when my plan ends?">
            Syncing stops. Your tasks stay on each device and the app keeps working. The copy in your account is kept, and syncing goes on when you have a plan again. You keep all your profiles, but need a plan to add more than {FREE_PROFILES}.
          </Question>
          {hasFreeMonth && (
            // True as long as the app takes no payments (#122): change this answer when it does
            <Question title="Do I pay after the free month?">
              No. The free month ends by itself. You gave no payment details, so nothing can be charged.
            </Question>
          )}
          <Question title="What if two devices change the same list?">
            The app asks which copy to keep. Nothing is overwritten before you choose.
          </Question>
          <Question title="Can I stop syncing and keep my tasks?">
            Yes. Sign out at any time. Everything on this device stays.
          </Question>
        </dl>
      </section>
    </div>
  );
}
