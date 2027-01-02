# Security policy

## Report a vulnerability

Please report security problems privately, not as a public issue.

Use GitHub's private reporting: open the repository's **Security** tab and choose **Report a vulnerability**. Include the steps to reproduce it and the version shown in Settings > About. You can expect a first answer within 7 days.

## Supported versions

Only the latest release gets fixes. The hosted app updates itself; a copy you host yourself needs a new build.

## What the app protects, and what it does not

- Tasks live in your browser's storage on your device. Nothing about your tasks is sent anywhere unless you turn on sync. Opening the bug report sheet (when your copy has reports set up) loads Cloudflare Turnstile, so Cloudflare receives a request even if you send nothing.
- Sync (optional) stores each task, list and tag as a row in your own Supabase project. Row-level security limits every account to its own rows. The data is **not** encrypted on the server, so whoever runs that Supabase project can read it. If the server is set up to send reminders to closed apps, it also keeps the title and time of coming reminders and the push address of each device. The message itself is encrypted for the device, so the push service of the browser's maker (Google, Mozilla, Apple or Microsoft) can't read it, but it does see that one was sent and when.
- Bug reports are anonymous and never contain your tasks. They go through a Cloudflare Worker that holds the GitHub token, so the token is never in the app.
- Data in browser storage is not encrypted. Anyone with access to your unlocked device and browser profile can read it.
- The production page sets a Content-Security-Policy that allows scripts only from the app itself and Cloudflare Turnstile (the bug report bot check). Images from other websites do not load. A copy built without a Supabase address (the release zip and Docker image) may connect to any https address, because the person using it chooses the sync server; scripts, images and frames stay locked. The Docker image also sends `frame-ancestors 'none'` as a real header. It can't forbid other sites from framing the app (`frame-ancestors` needs a real response header, which GitHub Pages can't send).

## Keys and secrets

A sync server entered in Settings is saved in this browser only, and the app refuses a secret key there. Only public values go into the build: the Supabase URL and anon key, the Worker address and the Turnstile site key. Never put a `service_role` key, a GitHub token or a Turnstile secret key in the app or its build variables.
