/**
 * Reads the facts about this device and this moment that a bug report may carry (see ReportEnvironment in bugReport.ts).
 * It reads the screen's NAME only (`routeFromState(...).view`), never a list or tag id, and nothing about tasks.
 */
import { useTaskStore } from '../stores/taskStore.ts';
import { APP_VERSION } from './appInfo.ts';
import type { ReportEnvironment } from './bugReport.ts';
import { routeFromState } from './routes.ts';

function isInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  const standalone = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;
  // Safari on iPhone and iPad has its own flag for an app added to the home screen
  return standalone || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function collectEnvironment(): ReportEnvironment {
  const state = useTaskStore.getState();
  return {
    appVersion: APP_VERSION,
    view: routeFromState(state).view,
    userAgent: typeof navigator === 'undefined' ? '' : navigator.userAgent,
    viewportWidth: typeof window === 'undefined' ? 0 : window.innerWidth,
    viewportHeight: typeof window === 'undefined' ? 0 : window.innerHeight,
    darkMode: state.darkMode,
    density: state.rowDensity,
    installed: isInstalled(),
    online: typeof navigator === 'undefined' ? true : navigator.onLine,
  };
}
