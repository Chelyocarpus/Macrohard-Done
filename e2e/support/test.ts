import { test as base, expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from '@playwright/test';

/**
 * Hosts the tests may reach. The browser cannot find any other host at all, so a test can never talk to a real Supabase
 * project, GitHub or anything else on the internet, even if a build had such an address in it. host.docker.internal is the
 * name the sign-in service (in a container) and the browser both use for the stand-in for GitHub; app.localhost is this
 * computer under a second name, for the test of an address Supabase does not know.
 */
const LOCAL_HOSTS = ['localhost', '127.0.0.1', 'host.docker.internal', 'app.localhost'];

export const BROWSER_ARGS = [
  '--host-resolver-rules=MAP host.docker.internal 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1',
];

/** Collects what must never happen in any test: a request to another host, or an error the page did not catch */
function watch(context: BrowserContext, problems: string[]): void {
  context.on('request', (request) => {
    const url = new URL(request.url());
    if (/^(https?|wss?):$/.test(url.protocol) && !LOCAL_HOSTS.includes(url.hostname)) problems.push(`request to another host: ${request.url()}`);
  });
  context.on('page', (page) => { void closeFirstLook(page); });
  context.on('weberror', (error) => problems.push(`uncaught error: ${error.error().message}`));
  context.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(`blocked by the page's own policy: ${message.text()}`);
  });
}

/** What a new account sees once, on top of the page */
export const firstLook = (page: Page) => page.getByRole('dialog', { name: 'Your account is ready' });

/** Closes it by itself in every test, except in the ones about it (`keepFirstLook`) */
async function closeFirstLook(page: Page): Promise<void> {
  await page.addLocatorHandler(firstLook(page), (dialog) => dialog.getByRole('button', { name: 'Close sign in' }).click());
}
export const keepFirstLook = (page: Page): Promise<void> => page.removeLocatorHandler(firstLook(page));

interface Fixtures {
  problems: string[];
  /** Opens a second, separate browser profile: another device */
  newDevice: (options?: BrowserContextOptions) => Promise<BrowserContext>;
  guard: void;
}

export const test = base.extend<Fixtures>({
  problems: async ({ browserName }, provide) => {
    void browserName;
    await provide([]);
  },
  guard: [async ({ context, problems }, provide) => {
    watch(context, problems);
    await provide();
    expect(problems, 'things that must never happen').toEqual([]);
  }, { auto: true }],
  newDevice: async ({ browser, baseURL, problems }: { browser: Browser; baseURL: string | undefined; problems: string[] }, provide) => {
    const opened: BrowserContext[] = [];
    await provide(async (options) => {
      const context = await browser.newContext({ baseURL, ...options });
      watch(context, problems);
      opened.push(context);
      return context;
    });
    for (const context of opened) await context.close();
  },
});

export { expect };
