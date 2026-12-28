/**
 * Loads Cloudflare Turnstile, the bot check that guards the report Worker. It is loaded only when the report sheet opens,
 * so people who never report anything never contact Cloudflare because of it.
 */

export interface TurnstileOptions {
  sitekey: string;
  /** `interaction-only`: the widget stays invisible unless Cloudflare needs the person to do something */
  appearance?: 'always' | 'execute' | 'interaction-only';
  theme?: 'auto' | 'light' | 'dark';
  size?: 'normal' | 'flexible' | 'compact';
  callback: (token: string) => void;
  'error-callback'?: (code?: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
}

/** The part of `window.turnstile` this app uses */
export interface TurnstileApi {
  render(container: HTMLElement, options: TurnstileOptions): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

/** The address Cloudflare documents for loading it when the widget is drawn by code (`render=explicit`) */
export const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const LOAD_TIMEOUT_MS = 15_000;

let loading: Promise<TurnstileApi> | null = null;

function currentApi(): TurnstileApi | null {
  const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
  return api && typeof api.render === 'function' ? api : null;
}

/**
 * The Turnstile script, added to the page once. Opening the sheet again reuses it.
 *
 * Robustness / pitfalls guarded against:
 * - A script that never arrives (offline, blocked by an extension): the promise fails after LOAD_TIMEOUT_MS, and the next call
 *   tries again (the failed script tag is removed and the result is not kept).
 * - The sheet opened twice quickly: both calls share one script tag and one promise.
 */
export function loadTurnstile(): Promise<TurnstileApi> {
  const ready = currentApi();
  if (ready) return Promise.resolve(ready);
  if (loading) return loading;

  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    const fail = (reason: string) => {
      clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error(reason));
    };
    const timer = setTimeout(() => fail('The bot check took too long to load.'), LOAD_TIMEOUT_MS);
    script.onload = () => {
      const api = currentApi();
      if (!api) return fail('The bot check did not start.');
      clearTimeout(timer);
      resolve(api);
    };
    script.onerror = () => fail('The bot check could not be loaded.');
    document.head.appendChild(script);
  });
  return loading;
}
