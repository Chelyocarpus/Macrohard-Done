import { AlertTriangle, CheckCircle, MonitorDown, Smartphone } from 'lucide-react';
import { useInstallKind, useInstallStore } from '../stores/installStore.ts';
import { IOS_OTHER_STEPS, IOS_SAFARI_STEPS } from '../utils/installPrompt.ts';
import { Button } from './ui/Button.tsx';
import { cn } from '../utils/cn.ts';

/**
 * Settings > Install: put the app on this device. A browser that offers installing gets a button; iPhone and iPad have
 * none, so they get the steps in words; any other browser is pointed at its own menu.
 */
export function InstallSettings() {
  const kind = useInstallKind();
  const busy = useInstallStore((state) => state.busy);
  const notice = useInstallStore((state) => state.notice);
  const install = useInstallStore((state) => state.install);

  const steps = kind === 'ios-safari' ? IOS_SAFARI_STEPS : kind === 'ios-other' ? IOS_OTHER_STEPS : null;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-line px-3 py-2.5">
        {steps ? <Smartphone size={20} className="flex-shrink-0 text-accent" aria-hidden="true" /> : <MonitorDown size={20} className="flex-shrink-0 text-accent" aria-hidden="true" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            {kind === 'installed' ? 'Installed' : steps ? 'Add it to your Home Screen' : 'Install on this device'}
          </p>
          <p className="text-xs text-muted" id="install-status">
            {kind === 'installed'
              ? 'The app is installed on this device. Open it from its icon.'
              : kind === 'prompt'
                ? 'Opens in its own window, starts from your apps list, and works without a connection.'
                : steps
                  ? 'Your browser has no Install button for this. Follow the steps below; the app then opens full screen, like any other app.'
                  : 'Look for an install icon at the end of the address bar, or “Install app” in your browser’s menu. Some browsers don’t offer installing.'}
          </p>
        </div>
        {kind === 'prompt' && (
          <Button variant="secondary" size="sm" onClick={() => { void install(); }} disabled={busy} aria-describedby="install-status">
            <MonitorDown size={16} className="mr-2" aria-hidden="true" />
            {busy ? 'Waiting for your browser…' : 'Install'}
          </Button>
        )}
      </div>

      {steps && (
        <ol className="space-y-2 rounded-[10px] border border-line px-3 py-3 text-sm text-ink" aria-label="How to add the app to your Home Screen">
          {steps.map((step, index) => (
            <li key={step} className="flex gap-3">
              <span className="mt-0.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-accent/15 text-xs font-semibold text-accent" aria-hidden="true">{index + 1}</span>
              <span className="min-w-0">{step}</span>
            </li>
          ))}
        </ol>
      )}

      {kind === 'ios-safari' && (
        <p className="text-xs text-muted">On an iPhone, reminders can only show as notifications from the Home Screen icon, not from a Safari tab.</p>
      )}

      {notice && (
        <div
          className={cn(
            'flex gap-3 rounded-lg border bg-canvas p-3 text-sm',
            notice.kind === 'ok' ? 'border-done/40' : notice.kind === 'warning' ? 'border-important/50' : 'border-overdue/40',
          )}
          role="status"
        >
          {notice.kind === 'ok'
            ? <CheckCircle size={18} className="mt-0.5 flex-shrink-0 text-done" aria-hidden="true" />
            : <AlertTriangle size={18} className={cn('mt-0.5 flex-shrink-0', notice.kind === 'warning' ? 'text-important' : 'text-overdue')} aria-hidden="true" />}
          <p className="min-w-0 text-ink">{notice.text}</p>
        </div>
      )}
    </div>
  );
}
