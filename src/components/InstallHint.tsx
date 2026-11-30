import { MonitorDown, Smartphone } from 'lucide-react';
import { useInstallKind, useInstallStore } from '../stores/installStore.ts';
import { Button } from './ui/Button.tsx';

/**
 * A small reminder at the bottom of the sidebar that the app can be installed. Where the browser can install it, the
 * button does it; on iPhone and iPad it leads to the written steps in Settings. "Not now" hides it for 30 days.
 * Nothing shows when the app is already installed, in a browser with no install option we can detect, or once hidden.
 */
export function InstallHint({ onShowSteps, onSettingsPage }: {
  /** Opens Settings, where the steps for iPhone and iPad are */
  onShowSteps: () => void;
  /** Settings is already open, so a pointer to it would be pointless */
  onSettingsPage: boolean;
}) {
  const kind = useInstallKind();
  const hidden = useInstallStore((state) => state.hintHidden);
  const busy = useInstallStore((state) => state.busy);
  const install = useInstallStore((state) => state.install);
  const hide = useInstallStore((state) => state.hideHint);

  if (hidden) return null;
  const ios = kind === 'ios-safari' || kind === 'ios-other';
  if (kind !== 'prompt' && !(ios && !onSettingsPage)) return null;

  return (
    <div className="border-t border-line px-2.5 py-2" role="region" aria-label="Install the app">
      <div className="rounded-lg bg-hover p-3">
        <div className="flex items-start gap-2">
          {ios ? <Smartphone size={18} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden="true" /> : <MonitorDown size={18} className="mt-0.5 flex-shrink-0 text-accent" aria-hidden="true" />}
          <p className="min-w-0 text-sm text-ink">
            {ios ? 'Add Done to your Home Screen to open it like an app, full screen.' : 'Install Done to open it in its own window. It works offline too.'}
          </p>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {ios
            ? <Button size="sm" onClick={onShowSteps}>Show me how</Button>
            : <Button size="sm" onClick={() => { void install(); }} disabled={busy}>{busy ? 'Waiting…' : 'Install'}</Button>}
          <Button size="sm" variant="ghost" onClick={hide}>Not now</Button>
        </div>
      </div>
    </div>
  );
}
