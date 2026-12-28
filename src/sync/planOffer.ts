import type { SyncPhase } from '../stores/syncStore.ts';
import { parseGitHubFlag, type AccountIdentity } from './authFlow.ts';
import { isPlanRequired } from './supabaseRemote.ts';

/** The price as the person who runs this copy wrote it, or null when they set none (then the page shows no number) */
export function parsePrice(value: string | undefined): string | null {
  const price = value?.trim() ?? '';
  return price && price.length <= 20 ? price : null;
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

/** What a month costs, for the Plans page */
export const planPrice = parsePrice(import.meta.env.VITE_SYNC_PLAN_PRICE as string | undefined);
/** New accounts start with a free month. Only the text: the month itself is given by the server (free-first-month.sql). */
export const hasFreeMonth = isPlanRequired && parseGitHubFlag(import.meta.env.VITE_SYNC_PLAN_FREE_MONTH as string | undefined);
