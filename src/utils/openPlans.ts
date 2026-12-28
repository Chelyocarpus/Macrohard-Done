import { useTaskStore } from '../stores/taskStore.ts';
import { useUiStore } from '../stores/uiStore.ts';

/** Asks a phone to leave the Lists screen for the page (see App.tsx) */
export const OPEN_PAGE_EVENT = 'app:open-page';

/** Opens the Plans page, and closes the window it was opened from (account or profiles) */
export function openPlans(): void {
  useUiStore.getState().setSignInOpen(false);
  useUiStore.getState().setProfilesOpen(false);
  useTaskStore.getState().setView('plans');
  window.dispatchEvent(new CustomEvent(OPEN_PAGE_EVENT));
}
