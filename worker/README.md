# Bug report Worker

This small [Cloudflare Worker](https://developers.cloudflare.com/workers/) takes an anonymous report from the app and opens a GitHub issue for it. The app cannot call GitHub itself, because that needs a token, and a token inside the app would be public. The token lives here, as a secret. The reporter's identity never reaches GitHub: the browser talks only to this Worker, and the token's account writes the issue.

The app works without it. With no Worker address set, **Report a problem** only offers "Copy report" and a link to a new GitHub issue (which needs a GitHub account).

## What you need

- A Cloudflare account (the free plan is enough) and a [Turnstile](https://developers.cloudflare.com/turnstile/) widget.
- A GitHub repository for the issues, and a token that can only reach it.
- Node.js 20.19+ or 22.13+ and npm, as for the app.

## Set it up

Never paste a token or a secret key into a chat, an issue or a file in this repository. Each one goes only into the prompt or dashboard field named below.

1. **Create the GitHub token.** In GitHub, open **Settings > Developer settings > Personal access tokens > Fine-grained tokens** and generate one. Set **Repository access** to *Only select repositories* and pick the repository for the issues. Under permissions, set **Issues: Read and write** and nothing else. Set an expiry and put the date in your calendar: after it, reports fail until you replace the token. A separate bot account keeps the issues from appearing under your name.
2. **Create the Turnstile widget.** In the Cloudflare dashboard, open **Turnstile** and add a widget. Add the hostname the app is served from (for example `chelyocarpus.github.io`, with no `https://` and no path) and `localhost` for testing. Choose **Managed**. You get a **site key** (public) and a **secret key** (private).
3. **Install the Worker's tools.** Run this once in the `worker` folder:

   ```powershell
   npm install
   ```

4. **Log in to Cloudflare.**

   ```powershell
   npx wrangler login
   ```

5. **Create the store for known report ids.** The command prints an id. Paste it over `PASTE_THE_ID_FROM_wrangler_kv_namespace_create` in [`wrangler.toml`](wrangler.toml).

   ```powershell
   npx wrangler kv namespace create SEEN
   ```

6. **Check the settings** in [`wrangler.toml`](wrangler.toml): `REPO` is the `owner/name` of the repository for the issues, and `ALLOWED_ORIGINS` lists the origins of your app (scheme and host, no path, separated by commas). Add a second origin here and in the Turnstile hostname list if you serve the app from a second address.
7. **Add the two secrets.** Each command asks for the value. Paste it at the prompt.

   ```powershell
   npx wrangler secret put GITHUB_TOKEN
   ```

   ```powershell
   npx wrangler secret put TURNSTILE_SECRET
   ```

8. **Deploy.** The command prints the Worker's address (`https://macrohard-done-bug-reports.<your-name>.workers.dev`). That address is public.

   ```powershell
   npm run deploy
   ```

9. **Create the label.** In the issues repository, create a label named `bug-report`. The Worker adds it to every issue.
10. **Give the app the two public values.** In the app's repository, open **Settings > Secrets and variables > Actions > Variables** and add `VITE_BUG_REPORT_URL` (the Worker's address) and `VITE_TURNSTILE_SITE_KEY` (the site key). For a local build, put the same two values in `.env.local`. They are read when the app is built, so run the build again after changing them.

## Try it on your own machine first

Run the Worker locally against a throwaway repository, so test issues stay out of the real one.

1. Copy [`.dev.vars.example`](.dev.vars.example) to `.dev.vars` (git ignores it) and fill in `GITHUB_TOKEN` and `REPO` for the test repository. The file already holds Cloudflare's test secret, which accepts only the dummy token that Cloudflare's test site key produces.
2. Start the Worker:

   ```powershell
   npm run dev
   ```

3. In the app's `.env.local`, set `VITE_BUG_REPORT_URL=http://localhost:8787` and `VITE_TURNSTILE_SITE_KEY=1x00000000000000000000AA` (Cloudflare's test site key), then run `npm run dev` in the project folder.
4. Open **Settings > Report a problem**, write a sentence and press **Send report**. Success looks like "Thank you. Your report was sent." and a new issue in the test repository, labelled `bug-report`.

The Worker's logic, including repeated sends of one report, has its own tests. They run with the app's tests (`npm test` in the project folder).

## If reports do not arrive

People then see "The report service is not answering right now." The Worker writes one line to its log for each cause it can name. Watch the log in the `worker` folder, then press **Send report** in the app:

```powershell
npx wrangler tail
```

| Log line | What it means | What to do |
| --- | --- | --- |
| `Turnstile refused the TURNSTILE_SECRET` | The secret key is missing, or it is not the widget's secret key (the site key, an old key, or a copy with a stray space). | Copy the secret key from the widget in the Cloudflare dashboard and run `npx wrangler secret put TURNSTILE_SECRET`. |
| `Turnstile answered HTTP 5xx` | Cloudflare's check is down. | Wait and try again. |
| `Turnstile request failed or timed out` | The call to Cloudflare did not finish, or its answer could not be read to the end. | Wait and try again. If it repeats, check [Cloudflare's status page](https://www.cloudflarestatus.com/). |
| `Turnstile answered HTTP 4xx` with a code other than the secret codes (for example `bad-request`) | Cloudflare did not accept the check request. The Worker sends only the secret and the token. | Look the code up in the [Turnstile docs](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/). |
| `Turnstile answered HTTP 200 with something that is not JSON` | Something between the Worker and Cloudflare changed the answer. | Wait and try again. If it repeats, check Cloudflare's status page. |
| `Turnstile reported an internal error (HTTP 200: internal-error)` | Cloudflare's check had a fault of its own. | Wait and try again. |
| `Turnstile gave no clear answer (HTTP 200, no error code)` | Cloudflare said neither yes nor why not. The Worker refuses the report (the app says the human check did not go through). | Try again. If it repeats, check Cloudflare's status page. |
| `GitHub answered 401` or `403` | The token is wrong, expired or has no Issues permission. | Create a new token and run `npx wrangler secret put GITHUB_TOKEN`. |
| `GitHub answered 404` | The token cannot see the repository, or `REPO` in `wrangler.toml` is wrong. | Check the token's repository access and `REPO`. |
| `GitHub answered 422` | GitHub refused the issue. | Check that the repository has issues turned on. |
| `REPO is not set to owner/name` | `REPO` in `wrangler.toml` has the wrong shape. | Fix it and deploy again. |

A person whose bot check was refused or had run out (Turnstile's `invalid-input-response` or `timeout-or-duplicate`) gets "The human check did not go through". That is routine, so the Worker does not log it.

The log shows status codes and Turnstile's short error codes (the first five). It never shows a token, a secret, the report text or the sender's address. A secret change takes effect without a new deploy; a change to `wrangler.toml` or the code needs `npm run deploy`.

## What a report contains, and what the Worker does with it

A report holds what the person wrote, and, if they leave it on, the app version, the screen's name, browser and system family, window size rounded to 50 px, theme, row density, whether the app is installed and online, and for a crash the error message and stack. The sheet shows all of it before sending. Reports hold no task or list content, no account or profile, and no contact field: the issue is public.

The Worker checks, in this order, and stops at the first failure:

1. The request comes from an allowed origin, as JSON, under 24 KB.
2. The report has the right shape and every field is under its limit.
3. The report id has not already become an issue (a retry then normally gets "ok" and no second issue; see the known limits).
4. The visitor is under the rate limit (5 reports a minute per location). The key is a hash of the address. The Worker does not store or log it. A plain hash can be reversed for an IPv4 address by trying every address, so treat it as the address.
5. Turnstile confirms the person passed the bot check. The visitor's address is not sent to Cloudflare for this.
6. GitHub accepts the issue. Only then does the Worker remember the report id.

The report's text goes into the issue inside a code fence, and the first line in the title sits in a code span, so no link, `@mention` or reference in it is active.

## Known limits

- Two requests with the same report id at the same moment can both open an issue. Workers KV is eventually consistent, and GitHub has no idempotency key. Both issues carry the report id, so you can spot and close the second one.
- The same holds for a retry shortly after a send whose answer was lost: KV can take about a minute to show a new id in other Cloudflare locations. A retry that lands in another location within that time can open a second issue. A retry from the same place, or after a minute, finds the id.
- A GitHub call that times out, drops or answers with a server error (5xx) can leave an issue behind. The Worker then answers 504, and the app says it cannot tell whether the report arrived. A resend can open a second issue, which carries the same report id, so you can find and close it.
- The rate limit is approximate and counts per Cloudflare location.
- When the GitHub token expires or loses access, the Worker answers 502 and no reports arrive. People then see "The report service is not answering right now."
- The Worker does not check which hostname Turnstile reports for a token. Turnstile's own hostname list for the widget is the check.
- The Worker remembers a report id for 15 days. The app keeps an unsent draft, and its id, until the person sends or deletes it. A send whose answer was lost, repeated after more than 15 days, can therefore open a second issue.
- The origin list only keeps other websites from using the Worker through a visitor's browser. Any other client can send any `Origin`, so it is not access control. Turnstile and the rate limit do that work.
- Like any web request, a report reaches Cloudflare together with the sender's address. The report itself does not store it. The app also loads Turnstile from Cloudflare when the report sheet opens, before anything is sent, so Cloudflare sees the visit then too. What Turnstile stores in the browser is Cloudflare's to say, and this project has not checked it.
