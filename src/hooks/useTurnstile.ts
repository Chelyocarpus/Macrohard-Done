import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { loadTurnstile, type TurnstileApi } from '../utils/turnstile.ts';

export type BotCheckState =
  /** The check is loading or running. Nothing to do for the person: it is invisible unless Cloudflare needs them. */
  | { status: 'loading' }
  /** The check passed. The token works once, for about five minutes. */
  | { status: 'ready'; token: string }
  | { status: 'error'; message: string };

const CHECK_FAILED = 'The human check could not run. Check your connection and try again.';

/**
 * Runs the Turnstile bot check in the element `containerRef` points at, while `enabled`.
 * `refresh` asks for a new token (a token is spent by one send, and runs out after five minutes), `retry` starts over after an error.
 *
 * Robustness / pitfalls guarded against:
 * - Closing the sheet while the script loads or the check runs: `cancelled` stops every late callback from touching state, and
 *   the widget is removed on the way out.
 * - A token that ran out while the sheet stayed open: the expired and timeout callbacks drop it and ask for a new one, so Send is
 *   never offered with a token that Cloudflare would refuse.
 * - A script that fails to load (offline, blocked by an extension): shown as an error with a retry, not as a check that never ends.
 */
export function useTurnstile(siteKey: string | null, enabled: boolean): {
  containerRef: RefObject<HTMLDivElement | null>;
  state: BotCheckState;
  refresh: () => void;
  retry: () => void;
} {
  const containerRef = useRef<HTMLDivElement>(null);
  const widget = useRef<{ api: TurnstileApi; id: string } | null>(null);
  const [state, setState] = useState<BotCheckState>({ status: 'loading' });
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!enabled || !siteKey) return;
    let cancelled = false;

    loadTurnstile()
      .then((api) => {
        const container = containerRef.current;
        if (cancelled || !container) return;
        const renew = () => {
          if (cancelled) return;
          setState({ status: 'loading' });
          const current = widget.current;
          if (current) {
            try { current.api.reset(current.id); } catch { /* the widget is gone */ }
          }
        };
        const id = api.render(container, {
          sitekey: siteKey,
          appearance: 'interaction-only',
          theme: 'auto',
          size: 'flexible',
          callback: (token) => { if (!cancelled) setState({ status: 'ready', token }); },
          'error-callback': () => { if (!cancelled) setState({ status: 'error', message: CHECK_FAILED }); },
          'expired-callback': renew,
          'timeout-callback': renew,
        });
        widget.current = { api, id };
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ status: 'error', message: error instanceof Error ? `${error.message} Check your connection and try again.` : CHECK_FAILED });
      });

    return () => {
      cancelled = true;
      const current = widget.current;
      widget.current = null;
      if (current) {
        try { current.api.remove(current.id); } catch { /* already gone */ }
      }
    };
  }, [enabled, siteKey, round]);

  const refresh = useCallback(() => {
    const current = widget.current;
    if (!current) return;
    setState({ status: 'loading' });
    try { current.api.reset(current.id); } catch { /* the widget is gone */ }
  }, []);

  const retry = useCallback(() => {
    setState({ status: 'loading' });
    setRound((value) => value + 1);
  }, []);

  return { containerRef, state, refresh, retry };
}
