import { useTaskStore } from '../stores/taskStore.ts';
import { useUiStore } from '../stores/uiStore.ts';
import { useWelcomeStore } from '../stores/welcomeStore.ts';
import { shouldShowWelcome } from '../utils/welcome.ts';

/**
 * True while My Day should show the welcome card instead of the plain empty message. Dismissing it once the profile has a
 * task is `startWelcomeWatch`'s job (stores/welcomeStore.ts), so it works on every page.
 */
export function useShowWelcome(): boolean {
  const view = useTaskStore((state) => state.currentView);
  const taskCount = useTaskStore((state) => state.tasks.length);
  const tagFiltered = useUiStore((state) => state.tagFilter !== null);
  const dismissed = useWelcomeStore((state) => state.dismissed);

  return shouldShowWelcome({ view, tagFiltered, taskCount, dismissed });
}
