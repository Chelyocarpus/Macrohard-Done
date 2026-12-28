import { useEffect, useMemo, useRef, useState } from 'react';
import { CircleAlert, CircleCheck, ExternalLink, X } from 'lucide-react';
import { Button } from './ui/Button.tsx';
import { useEscapeKey } from '../hooks/useEscapeKey.ts';
import { useFocusTrap } from '../hooks/useFocusTrap.ts';
import { useTurnstile } from '../hooks/useTurnstile.ts';
import { useBugReportStore } from '../stores/bugReportStore.ts';
import { REPO_URL } from '../utils/appInfo.ts';
import { REPORT_LIMITS, buildContent, buildReport, checkText, describeReport, githubIssueUrl } from '../utils/bugReport.ts';
import { BUG_REPORT_URL, TURNSTILE_SITE_KEY, isBugReportConfigured } from '../utils/bugReportConfig.ts';
import { clearDraftIfSent, editDraft, loadDraft, markAttempted, newDraft, saveDraft, type Draft } from '../utils/bugReportDraft.ts';
import { collectEnvironment } from '../utils/bugReportEnvironment.ts';
import { outcomeMessage, sendReportOnce, type SendOutcome } from '../utils/bugReportSend.ts';
import { generateId } from '../utils/id.ts';
import { browserStorage } from '../utils/lastSeenVersion.ts';

type Status = { kind: 'idle' } | { kind: 'sending' } | { kind: 'sent' } | { kind: 'failed'; outcome: Exclude<SendOutcome, 'sent'> };
type CopyState = 'idle' | 'copied' | 'failed';

/** The sheet is only drawn while it is open, so what is typed, the check and the status start fresh each time it opens */
export function BugReportSheet() {
  const open = useBugReportStore((state) => state.open);
  const session = useBugReportStore((state) => state.session);
  return open ? <BugReportDialog key={session} /> : null;
}

/**
 * "Report a problem": the person writes what went wrong, sees exactly what will be sent, and sends it. No report leaves the
 * device before they press Send, and an unsent report is kept as a draft, never sent in the background. (Opening the sheet
 * does load Cloudflare's human check, and the sheet says so.) While a send is under way the text and the details switch are
 * locked: an edit made then would be lost when the send succeeds and the draft is cleared.
 */
function BugReportDialog() {
  const error = useBugReportStore((state) => state.error);
  const close = useBugReportStore((state) => state.closeReport);
  const boxRef = useRef<HTMLDivElement>(null);
  const sendingRef = useRef(false);

  // What is written is kept on this device (and comes back after a failed send or a reload)
  const [draft, setDraft] = useState<Draft>(() => loadDraft(browserStorage()) ?? newDraft(generateId));
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const [copy, setCopy] = useState<CopyState>('idle');
  // The facts about the device are read once, when the sheet opens, so the preview and the report say the same
  const environment = useMemo(() => collectEnvironment(), []);

  const sent = status.kind === 'sent';
  const bot = useTurnstile(TURNSTILE_SITE_KEY, isBugReportConfigured && !sent);

  useEscapeKey(true, close, { back: true });
  useFocusTrap(boxRef, true);

  useEffect(() => {
    if (!sent) saveDraft(browserStorage(), draft);
  }, [draft, sent]);

  const content = buildContent({ id: draft.id, text: draft.text, includeDetails: draft.includeDetails, environment, error });
  const preview = describeReport(content);
  const check = checkText(draft.text);
  const sending = status.kind === 'sending';
  const canSend = isBugReportConfigured && check.ok && bot.state.status === 'ready' && !sending;

  const change = (patch: { text?: string; includeDetails?: boolean }) => {
    setDraft((current) => editDraft(current, patch, generateId));
    setStatus((current) => (current.kind === 'failed' ? { kind: 'idle' } : current));
    setCopy('idle');
  };

  const send = async () => {
    if (!canSend || bot.state.status !== 'ready' || sendingRef.current || BUG_REPORT_URL === null) return;
    sendingRef.current = true;
    const token = bot.state.token;
    // Saved as "tried" BEFORE the request: if the page closes mid-send, the next try still uses this id, so it normally can't make a second issue
    const attempted = markAttempted(draft);
    saveDraft(browserStorage(), attempted);
    setDraft(attempted);
    setStatus({ kind: 'sending' });
    try {
      const outcome = await sendReportOnce(buildReport({ id: attempted.id, text: attempted.text, includeDetails: attempted.includeDetails, environment, error }, token), { url: BUG_REPORT_URL });
      if (outcome === 'sent') {
        clearDraftIfSent(browserStorage(), attempted.id);
        setStatus({ kind: 'sent' });
      } else {
        setStatus({ kind: 'failed', outcome });
      }
    } finally {
      sendingRef.current = false;
      bot.refresh(); // a token works once
    }
  };

  const copyReport = async () => {
    try {
      await navigator.clipboard.writeText(preview);
      setCopy('copied');
    } catch {
      setCopy('failed');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="bug-report-title"
        className="flex max-h-[90vh] w-full max-w-lg flex-col rounded-xl border border-line bg-canvas shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="bug-report-title" className="text-xl font-semibold text-ink">Report a problem</h2>
            <p className="mt-0.5 text-sm text-muted">Sent anonymously: no account, no name.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close report a problem" className="rounded-md p-1.5 text-muted hover:bg-hover hover:text-ink">
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        {sent ? (
          <>
            <div className="px-5 py-6" role="status">
              <p className="text-base font-medium text-ink">Thank you. Your report was sent.</p>
              <p className="mt-1 text-sm text-muted">It was sent anonymously and nothing was kept on this device.</p>
            </div>
            <div className="flex flex-col gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
              <Button data-autofocus onClick={close}>Close</Button>
            </div>
          </>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {error && (
                <p className="rounded-md border border-line bg-hover px-3 py-2 text-sm text-ink">
                  Something went wrong in the app. Add what you were doing: that is the part we can not see.
                </p>
              )}

              {!isBugReportConfigured && (
                <p className="rounded-md border border-line bg-hover px-3 py-2 text-sm text-ink">
                  This copy of the app can not send reports by itself. Copy the report below, or report it on GitHub.
                </p>
              )}

              <div>
                <label htmlFor="bug-report-text" className="text-sm font-medium text-ink">What went wrong?</label>
                <textarea
                  id="bug-report-text"
                  data-autofocus
                  value={draft.text}
                  onChange={(event) => change({ text: event.target.value })}
                  maxLength={REPORT_LIMITS.text}
                  readOnly={sending}
                  rows={5}
                  placeholder="What did you do, what did you expect, and what happened instead?"
                  className="mt-1 w-full resize-y rounded-md border border-field bg-canvas px-3 py-2 text-sm text-ink placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
                <p className="mt-1 text-right text-xs text-muted">{check.length} / {REPORT_LIMITS.text}</p>
              </div>

              <div>
                <label className="flex items-start gap-2 text-sm text-ink">
                  <input
                    type="checkbox"
                    checked={draft.includeDetails}
                    disabled={sending}
                    onChange={(event) => change({ includeDetails: event.target.checked })}
                    className="mt-0.5 h-4 w-4 accent-[rgb(var(--c-accent))]"
                  />
                  <span>
                    Include technical details
                    <span className="block text-xs text-muted">App version, screen, browser and system, window size, theme{error ? ' and the error' : ''}. Nothing from your tasks.</span>
                  </span>
                </label>
                <details className="mt-2 rounded-md border border-line px-3 py-2">
                  <summary className="cursor-pointer text-sm text-ink">See exactly what will be sent</summary>
                  <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap break-words text-xs text-ink">{preview}</pre>
                  {error && draft.includeDetails && (
                    <p className="mt-2 text-xs text-muted">An error message can occasionally quote a few words from a task. If it does, switch the details off.</p>
                  )}
                </details>
              </div>

              <p className="text-xs text-muted">
                Reports become public issues on{' '}
                <a href={`${REPO_URL}/issues`} target="_blank" rel="noopener noreferrer" className="text-accent underline">GitHub<span className="sr-only"> (opens in a new tab)</span></a>.
                Do not write personal information.
                {isBugReportConfigured && " Opening this sheet loads Cloudflare's human check, and sending reaches Cloudflare's report service. Cloudflare sees your connection's address, as any web server does. The address is not saved in the report."}
              </p>

              {isBugReportConfigured && (
                <div>
                  <div ref={bot.containerRef} />
                  {bot.state.status === 'loading' && <p className="text-xs text-muted" role="status">Checking that you are human…</p>}
                  {bot.state.status === 'error' && (
                    <div className="flex flex-wrap items-center gap-3">
                      <p className="text-sm text-overdue" role="alert">{bot.state.message}</p>
                      <Button variant="secondary" size="sm" onClick={bot.retry}>Try again</Button>
                    </div>
                  )}
                </div>
              )}

              <div aria-live="polite">
                {status.kind === 'sending' && <p className="text-sm text-muted">Sending…</p>}
                {status.kind === 'failed' && <p className="text-sm text-overdue" role="alert">{outcomeMessage(status.outcome)}</p>}
                {copy === 'copied' && (
                  <p className="flex items-center gap-2 text-sm text-done">
                    <CircleCheck size={16} className="flex-shrink-0" aria-hidden="true" />
                    Copied.
                  </p>
                )}
                {copy === 'failed' && (
                  <p className="flex items-start gap-2 text-sm text-overdue">
                    <CircleAlert size={16} className="mt-0.5 flex-shrink-0" aria-hidden="true" />
                    Could not copy. Select the text above and copy it yourself.
                  </p>
                )}
              </div>

              <a
                href={githubIssueUrl(REPO_URL, content)}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 text-sm text-accent underline ${check.ok ? '' : 'pointer-events-none opacity-50'}`}
                aria-disabled={!check.ok}
                tabIndex={check.ok ? undefined : -1}
              >
                Report on GitHub instead (needs a GitHub account, not anonymous)
                <ExternalLink size={14} aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </div>

            <div className="flex flex-col gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={close}>Close</Button>
              <Button variant="secondary" onClick={() => void copyReport()} disabled={!check.ok}>Copy report</Button>
              {isBugReportConfigured && (
                <Button onClick={() => void send()} disabled={!canSend} aria-busy={sending}>{sending ? 'Sending…' : 'Send report'}</Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
