import { useEffect, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { useUiStore } from '../stores/uiStore.ts';
import { useDateTimePrefs } from '../stores/dateFormatStore.ts';
import { Button } from './ui/Button.tsx';
import { MarkdownDisplay } from './ui/MarkdownDisplay.tsx';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { APP_VERSION, CHANGELOG_URL } from '../utils/appInfo.ts';
import { entryDate } from '../utils/changelog.ts';
import { formatFullDate } from '../utils/dateUtils.ts';
import { browserStorage, markVersionSeen } from '../utils/lastSeenVersion.ts';
import { loadWhatsNew, type WhatsNewContent, type WhatsNewRequest } from '../utils/whatsNew.ts';

function subtitle(request: WhatsNewRequest): string {
  if (request.kind === 'update') return `Since you last used the app (version ${request.since})`;
  if (request.kind === 'incoming') return `Coming in the update. You are on version ${APP_VERSION}.`;
  return `You are on version ${APP_VERSION}`;
}

function ChangelogLink({ children }: { children: string }) {
  return (
    <a href={CHANGELOG_URL} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-accent underline">
      {children}
      <ExternalLink size={14} aria-hidden="true" />
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}

/**
 * The "What's new" dialog: the changelog's releases for one request (after an update, from Settings > About, or from the
 * "New version available" message). Closes with Escape, the X button, Close, or a click outside.
 */
export function WhatsNewDialog() {
  const request = useUiStore((state) => state.whatsNew);
  const close = useUiStore((state) => state.closeWhatsNew);
  const prefs = useDateTimePrefs();
  const boxRef = useRef<HTMLDivElement>(null);
  const open = request !== null;

  // The result is kept with the request it belongs to, so a request that was closed and reopened (or replaced) never shows
  // the previous answer while its own is still loading
  const [loaded, setLoaded] = useState<{ request: WhatsNewRequest; content: WhatsNewContent } | null>(null);
  const content = loaded && loaded.request === request ? loaded.content : null;

  useEffect(() => {
    if (!request) return;
    let cancelled = false;
    void loadWhatsNew(request, APP_VERSION).then((result) => {
      if (cancelled) return;
      setLoaded({ request, content: result });
      // The notes are on screen now, so those releases count as seen, whether or not they are read to the end: after the
      // reload the "after an update" dialog does not open a second time. (Closing before the notes finished loading
      // saves nothing, because `cancelled` is set by then.)
      if (request.kind === 'incoming' && result.status === 'ok') {
        const storage = browserStorage();
        if (storage) markVersionSeen(storage, result.entries[0].version);
      }
    });
    return () => { cancelled = true; };
  }, [request]);

  useEscapeKey(open, close, { back: true });
  useFocusTrap(boxRef, open);

  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="whats-new-title"
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-line bg-canvas shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="whats-new-title" className="text-xl font-semibold text-ink">What's new</h2>
            <p className="mt-0.5 text-sm text-muted">{subtitle(request)}</p>
          </div>
          <button
            type="button"
            onClick={close}
            aria-label="Close what's new"
            className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {content === null && <p className="text-sm text-muted" role="status">Loading…</p>}

          {content?.status === 'failed' && (
            <p className="text-sm text-ink">
              The release notes could not be loaded. {request.kind === 'incoming' ? 'Check your connection, or reload to get the update. ' : ''}
              You can <ChangelogLink>read them on GitHub</ChangelogLink>.
            </p>
          )}

          {content?.status === 'none' && (
            <p className="text-sm text-ink">
              {request.kind === 'incoming' ? 'This update has no release notes yet.' : 'There are no release notes for this version.'}
            </p>
          )}

          {content?.status === 'ok' && (
            <>
              {content.entries.map((entry) => (
                <section key={entry.version} aria-labelledby={`whats-new-${entry.version}`}>
                  <h3 id={`whats-new-${entry.version}`} className="text-base font-semibold text-ink">
                    Version {entry.version}
                    <span className="ml-2 text-sm font-normal text-muted">{formatFullDate(entryDate(entry), prefs)}</span>
                  </h3>
                  <div className="mt-2">
                    <MarkdownDisplay content={entry.body} />
                  </div>
                </section>
              ))}
              {content.hiddenCount > 0 && (
                <p className="text-sm text-muted">
                  {content.hiddenCount} older version{content.hiddenCount === 1 ? '' : 's'} not shown. <ChangelogLink>Read the full changelog</ChangelogLink>.
                </p>
              )}
            </>
          )}
        </div>

        <div className="flex flex-col gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
          <Button data-autofocus variant="secondary" onClick={close}>Close</Button>
          {request.kind === 'incoming' && <Button onClick={() => window.location.reload()}>Reload now</Button>}
        </div>
      </div>
    </div>
  );
}
