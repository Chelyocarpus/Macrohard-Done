# Macrohard Done

**Microsoft To Do shuts down on June 30, 2027. Keep your My Day.**

Macrohard Done is a free, open source to-do app with the parts of Microsoft To Do you use each morning: My Day, Important, Planned, lists, steps, repeats and reminders. It runs in your browser, installs like an app and works offline. You don't need an account, and your tasks stay on your device unless you turn on sync.

### [Open the app →](https://chelyocarpus.github.io/Macrohard-Done/)

No sign-up and no download. Type a task and press Enter.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/my-day-dark.png">
  <img src="docs/images/my-day-light.png" alt="My Day with tasks for today. The add bar holds one typed line, and labels above it show the tag, star, due date, time, reminder and list the new task will get.">
</picture>

[What happens to To Do](#what-happens-to-microsoft-to-do) · [What you keep](#what-you-keep) · [What's missing](#what-you-would-miss) · [Move in](#move-in) · [Price](#what-it-costs) · [Host it yourself](#host-it-yourself) · [Development](#development)

## What happens to Microsoft To Do

[Microsoft's support page](https://support.microsoft.com/en-us/planner/to-do-to-planner) says:

- The To Do apps retire on **June 30, 2027**, on the web, Windows, Mac, iOS and Android.
- Your tasks and lists will not move to Microsoft Planner.
- Planner is **not available for personal Microsoft accounts**, Microsoft 365 Personal and Family included. Microsoft's advice to you is to choose another app.
- An export is promised before the apps retire. Its instructions and limits are not published yet, and Microsoft says other apps may not be able to read it.

If you came to To Do from Wunderlist, this is your second eviction. You can guard against a third. The code is [open source](LICENSE), so you can [run your own copy](#host-it-yourself), and that copy keeps working if this project ends one day. **Settings > Data** saves your tasks to a file whenever you want.

## What you keep

| In To Do you had | In Done you get |
| --- | --- |
| My Day | A fresh My Day each morning. Tasks due today show up by themselves, and **Suggestions** offers what is overdue or important. |
| Important, Planned, Tasks | The same views under the same names |
| Lists, list groups, emoji | All three, plus a colour for each list |
| Steps and notes | Both, and notes can use Markdown |
| Due dates, reminders, repeats | All three, plus a time of day for due dates, reminders set as "30 minutes before", and repeats that count from the day you finished |
| Hashtags | Tags with their own colour. Click one to filter. |
| The one-line look | **Settings > Appearance > Minimal** |

And a few things to look forward to:

- **One line sets up the whole task.** Type `Ship invoice #work ! friday 15:00 ~30m @Clients` and you get a tagged, starred task in your Clients list, due Friday at 15:00, with a reminder half an hour before. Create the tag and the list first; a name that doesn't exist yet stays in the title. Labels show what each part will do while you type.
- **Profiles** keep work and home apart, each with its own lists, tasks and tags.
- **Keyboard shortcuts** for adding, finishing, starring, moving and planning tasks. Press `?` in the app or see [the list](#keyboard-shortcuts).
- **Undo** appears for a moment after you delete a task or a list, so a slip costs you nothing.

## What you would miss

Check this list before you move. Done is young, and To Do had a big team.

- **No import from To Do yet.** You retype your lists for now. Follow [#136](https://github.com/Chelyocarpus/Macrohard-Done/issues/136) to hear when that changes.
- **Reminders need the app to be running**, in a tab or as an installed app. If it was closed, you see the reminder the next time you open it, up to 24 hours later. Reminders that reach a closed app exist, but only on [a server you set up for them](#reminders-when-the-app-is-closed-optional), not yet on ours.
- **No shared lists.** If you share groceries with your family in To Do, Done can't replace that.
- **No file attachments**, no Outlook flagged emails and no app store version. You install it [from the browser](#install-and-offline-use).
- **English only.**
- **Sync is an early preview** and never merges. If two devices both changed, you pick which copy to keep.

The full list is under [Limitations](#limitations).

## Move in

To Do keeps working until June 30, 2027, so you can try Done next to it first.

1. [Open the app](https://chelyocarpus.github.io/Macrohard-Done/) and [install it](#install-and-offline-use) if you want it in its own window or on your home screen.
2. Create your lists with **New list**, and your tags under **Manage tags**.
3. Put To Do and Done side by side and type your open tasks into the add bar. A day, a time and `@list` in the same line save you the clicks. Leave the completed ones behind.
4. Open **Settings > Data** and press **Export a backup**. Without sync, your tasks live in this browser only, and clearing its site data deletes them, so repeat this now and then. With sync, there is a copy in your account too. The file holds the profile you are in; if you use two, export both.

Do you have hundreds of tasks? Wait for Microsoft's export and for [#136](https://github.com/Chelyocarpus/Macrohard-Done/issues/136), and leave a comment there about how your lists are built: how many, in groups or not, with steps, repeats or notes. That page is public, so use made-up names and don't post your real tasks or lists.

> [!IMPORTANT]
> Don't delete anything in To Do until you have checked it in Done.

## What it costs

| | Price | You get |
| --- | --- | --- |
| **On one device** | Free, no account | The whole app, with 2 profiles |
| **Sync on our server** | First month free, then €4 a month or €36 a year, VAT included (or the same number in US dollars or pounds) | The same tasks on all your devices, and unlimited profiles |
| **Sync on your own server** | Free | The same, in [your own Supabase project](#cloud-sync-optional) |

New accounts start with the free month, without payment details. You can't pay for more months yet ([#122](https://github.com/Chelyocarpus/Macrohard-Done/issues/122)). When the month ends, syncing stops, and your tasks stay on each device. The [Plans page](https://chelyocarpus.github.io/Macrohard-Done/#/plans) in the app shows the price in your currency.

If the app helps you, star the repository so other people leaving To Do can find it. If something is in your way, use **Settings > Report a problem**, no account needed.

---

The rest of this page is the full guide: each feature, hosting, sync and development. [CHANGELOG.md](CHANGELOG.md) lists what changed in each version.

## What it does

### Organize

- **My Day** is a short list for today. Tasks due today appear by themselves and stay there that day, and the sun button on any other task adds it. It starts empty again the next day.
- **Important**, **Planned** (grouped by Earlier, Today, Tomorrow, This week, Later; tasks with only a reminder appear here too), **Tasks** (everything) and **Search** are built-in views.
- **Lists** have a colour and an emoji, can be sorted (manually, by importance, due date, My Day, alphabet or creation date), can hide completed tasks, and can put new tasks at the top. Lists can be put into **groups** that collapse in the sidebar. Reorder lists and whole groups by dragging or with "Move up" and "Move down" in their menus.
- **Tags** have a colour and a name and show as `#name`. Click a tag in a task's details to filter the current view by it. Drag tags in the sidebar to put them in order, or use the arrows in **Manage tags**.
- **Profiles** (for example Personal and Work) each have their own lists, tasks and tags. There is no limit, except in a copy with a [sync plan](#sync-plan-optional-for-a-hosted-copy): there, people who are signed out or have no plan can have 2. Theme and layout settings are shared. The current profile is always shown at the top of the sidebar.

### Capture quickly

Type everything into the add bar or the Quick Add dialog. While you type, both show what each part will do, and their **?** button lists everything you can type:

```text
Ship invoice #work ! friday 15:00 ~30m @Clients
```

This creates "Ship invoice", tagged `work`, marked important, due Friday at 15:00 with a reminder 30 minutes before, in the list "Clients" (if you have that tag and that list).

- `#tag` uses an existing tag and `@list` an existing list (`@tasks` is the default list). A lone `!` means important.
- A day at the end of the title sets the due date: `today`, `tomorrow`, a weekday (also `by friday`, `next friday`), `next week`, `in 3 days`, `in 2 weeks`. These day words are English only.
- A time such as `15:00` sets the due time. It uses the 24-hour clock and works anywhere in the title. With no day word, the task is due the next time the clock shows it: today if that is still ahead, otherwise tomorrow.
- `~30m`, `~2h`, `~1d` or `~1w` sets a reminder that many minutes, hours, days or weeks before the due time (up to 52 weeks). `~0` or a lone `~` means at the due time. A `~` reminder needs a typed time such as `15:00`. The time and the `~` amount are digits and symbols, so they work in any language.
- Names ignore capitals, spaces and punctuation (`#deepwork` finds "Deep Work"), and a short start works while it is unambiguous.
- A tag or list that does not exist stays in the title. The preview points it out while you type, and a message tells you after adding. Nothing is made up. The same goes for a `~` reminder with no time, and for a second time or a second `~` amount.

### Details

- **Steps**, **notes** (Markdown), due date, reminder and tags on every task. A due date can also have a time of day.
- **Repeats** every N days, weeks, months or years, counted from the due date or from the completion date. Completing a repeating task creates the next one right away with its steps open again.
- **Reminders** alert you with a message while the app is running. From the message you can snooze the reminder (**10 min**, **1 hour**, **Tomorrow 9:00**), mark the task **Done** or **Open** it; a reminder for a task with a due time shows that time. A system notification offers **10 min** and **Done** where the browser shows buttons. A reminder is a date and time, or a set time before the task's due time (choose **Before due time** in the reminder picker, or type `~30m`). A reminder before the due time follows the task: change the due date or time and the alert moves with it. If its time has already passed when you set it, no alert comes. In **Settings > Reminders** you can also turn on system notifications for this device. A reminder that came due while the app was closed alerts when you open it again, up to 24 hours later. With sync and a server set up for it, reminders also arrive [while the app is closed](#reminders-when-the-app-is-closed-optional).
- **Undo** for completing and deleting tasks and for deleting lists.
- **Select several tasks** and complete, star, add to My Day, set a due date, tag, move or delete them together, with one Undo.
- **Backups**: Settings > Data exports the current profile to a JSON file and imports one (you see a preview first and can undo the import).

### First start

The Welcome card has three short hints (the add bar, what My Day is, the keyboard shortcuts; the last is left out under 700 px) and shows only while the profile has no tasks at all. **Got it**, the example button, or any task in the profile hides it for good on that device. Deleting every task later, switching profile and **Remove all data** do not bring it back. To see it again, clear the site's data in your browser.

### Works on every screen

- 1100 px and wider: sidebar, list and a permanent details pane side by side. Drag the sidebar's edge to resize it (200 to 340 px; double-click for the usual 260), and drag or click the dots at its top to move it to the other side of the window. The details are always on the opposite side.
- 700 to 1099 px: sidebar and list side by side (the sidebar can shrink to icons); details open over the list.
- Under 700 px: one screen at a time (Lists, then a list), details as a bottom sheet, and a round plus button to add tasks.
- On touch screens, swipe a task right to add it to My Day or left to delete it. Every action is also in the task's "more" menu, and small buttons have a 44 px tap area.
- Every list, tag and page has its own address (`#/list/...`, `#/tag/...`, `#/important`, `#/planned`, `#/tasks`, `#/search`, `#/settings`, `#/plans`), so the browser's Back and Forward buttons, reloads and shared links work.
- Installable as an app and usable offline (see [Install and offline use](#install-and-offline-use)).

### Settings

Open Settings from the bottom of the sidebar:

- **Appearance**: theme (follow device, light, dark), text size (standard, large, extra large), how long messages stay, which side the sidebar is on (windows from 700 px), and how much each task row shows (minimal: title and due date, or the reminder when there is no due date, and in Search also the list; compact: all details on one line when they fit; comfortable: also the note and the next step).
- **Date and time**: seven date styles plus 12-hour or 24-hour clock.
- **Reminders**, **Profiles** and **Data** (backups, remove all data).
- **Account**, where you sign in once sync is set up (see [Cloud sync](#cloud-sync-optional)). Until a server is set up it asks for your Supabase project (or, in a build that has one built in, shows a **Sign in** button that opens the sign-in dialog; the sidebar and the Welcome card open it too). Once you are signed in, your name in the sidebar opens your account: your plan and when it ends, sync status, what syncs, and signing out.
- **Report a problem**: write what went wrong and send it anonymously (see [Bug reports](#bug-reports-optional)).
- **About**, at the bottom: the app's version, the date it was built, a **What's new** button, and links to the changelog and the source code. **What's new** shows the newest entry of [CHANGELOG.md](CHANGELOG.md), with a link to the full list. The same window opens once by itself after an update. It does not open on the very first start, and it waits if another window is open.

The date and time style, text size and message time belong to the device and are shared by all profiles.

### Accessibility

Tasks are a real list for screen readers, the sidebar is a navigation area, there is a "Skip to tasks" link, dialogs trap focus and return it when they close, and animations are reduced if your device asks for that.

## Keyboard shortcuts

Select a task with the arrow keys or a click, then use these. Press `?` in the app for the full list. Shortcuts are off while you type in a field.

| Keys | Action |
| --- | --- |
| `N` | New task |
| `F` or `Ctrl+F` | Search |
| `Space` | Complete or reopen |
| `S` / `M` / `P` | Important / My Day / pin to the top of the list |
| `D` / `R` | Due date / reminder |
| `Enter` / `Delete` | Open details / delete |
| `Alt+Up` / `Alt+Down` | Move within a manually sorted list |
| `Ctrl+Shift+M` | Move to another list |
| `X`, `Shift+Up/Down`, `Ctrl+A`, `Esc` | Select several, select all, clear the selection |
| `1` to `4` | Go to My Day, Important, Planned, Tasks |
| `Ctrl+Z` | Undo while the Undo message is showing |

On a Mac, `Ctrl` is `⌘`.

## Install and offline use

[Open the app](https://chelyocarpus.github.io/Macrohard-Done/) once and it works without a connection from then on. To install it:

- **Chrome, Edge and other Chromium browsers:** press **Install** in the sidebar or in **Settings > Install the app**. "Not now" in the sidebar hides the reminder for 30 days; Settings keeps the button.
- **iPhone and iPad:** there is no install button. **Settings > Install the app** lists the steps: in Safari, tap Share, then **Add to Home Screen**, then **Add**. System notifications on an iPhone only work from the Home Screen icon.
- **Other browsers:** use the browser's own install option, if it has one (an icon at the end of the address bar, or **Install app** in the menu).

Success looks like the app opening in its own window, or from its own icon, without browser bars. Once it runs that way, the install section disappears from Settings.

### Publish your own build

> [!IMPORTANT]
> Offline use and installing need a production build served over HTTPS (or `localhost`). `npm run dev` does not register the service worker.

With the code [on your computer](#run-it-from-source), build it and try the result:

```powershell
npm run build
npm run preview
```

Open the address `preview` prints (usually <http://localhost:4173>).

To publish it, upload the `dist` folder to any static host (or use a ready-made build, see [Host it yourself](#host-it-yourself)). Each build includes a `version.json` file. An open tab checks it when you come back to the tab, when the device goes back online and every 30 minutes, and shows **New version available** with a **Reload** button when the id differs. The message also has a **What's new** link, which lists the entries the new version adds, read from a `changelog.md` file that each build writes next to `version.json` (a copy of `CHANGELOG.md`). Serve both files without long-lived caching, or the message arrives late and the notes can be out of date. If `changelog.md` cannot be loaded, the window says so and links to the changelog on GitHub.

> [!IMPORTANT]
> On GitHub Pages, publish the built `dist` folder, not the repository files. The workflow in [`.github/workflows/pages.yml`](.github/workflows/pages.yml) does this on every push to `main`. Turn it on once under **Settings > Pages > Build and deployment > Source** by choosing **GitHub Actions**. If Source is still "Deploy from a branch", the site serves `index.html` from the repository and the browser reports that it blocked `/src/main.tsx` because of its MIME type. To use cloud sync there, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as **Variables** under **Settings > Secrets and variables > Actions**.

> [!NOTE]
> The build uses relative paths and hash routes, so the same `dist` folder works at a domain root and in a subfolder (such as a GitHub Pages project site at `user.github.io/Macrohard-Done/`). Serve it over HTTP or HTTPS: browsers block the app's scripts when `dist/index.html` is opened straight from disk.
>
> Browser storage is per origin, not per folder. Two copies of the app on the same origin (for example at `/` and `/done/`) share the same tasks.

## Host it yourself

You don't need Node.js to run your own copy. Every release (a `v` tag) publishes a ready-made build with no server of its own. Sync is optional: to use it, enter your Supabase project under **Settings > Account** (see [Cloud sync](#cloud-sync-optional)).

**Docker.** One line, then open <http://localhost:8080>:

```powershell
docker run -p 8080:80 ghcr.io/chelyocarpus/macrohard-done
```

The image is nginx serving the built app, for amd64 and arm64. Put it behind HTTPS: installing the app and offline use need it (`localhost` is exempt). To build it yourself, run `docker build -t macrohard-done .` in this folder.

**Release zip.** Download `macrohard-done-v<version>.zip` from the [Releases page](https://github.com/Chelyocarpus/Macrohard-Done/releases), unzip it and upload the contents to any static host. Serve `index.html`, `sw.js`, `version.json` and `changelog.md` without long-lived caching (see [Install and offline use](#install-and-offline-use)). Success looks like the app opening at your address with the Welcome card.

**Deploy buttons.** These build the repository for you; no server is needed up front.

[![Deploy to Netlify](https://www.netlify.com/img/deploy/button.svg)](https://app.netlify.com/start/deploy?repository=https://github.com/Chelyocarpus/Macrohard-Done)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/Chelyocarpus/Macrohard-Done)

[`netlify.toml`](netlify.toml) and [`vercel.json`](vercel.json) hold the build settings. For Cloudflare Pages there is no deploy button (Cloudflare's button supports Workers only): connect the repository under **Workers & Pages > Create > Pages**, with build command `npm run build` and output folder `dist`. The build includes a [`_headers`](public/_headers) file, which Cloudflare Pages and Netlify read to forbid framing the app.

> [!NOTE]
> GitHub makes a package private the first time it is pushed. After the first release, open the package under your profile's **Packages**, then **Package settings > Change visibility**, and make it public, or `docker run` will ask for a login.

> [!NOTE]
> Releases are automatic. When a push to `main` has a `version` in `package.json` that has no tag yet, [`.github/workflows/release.yml`](.github/workflows/release.yml) runs the tests, creates the tag `v<version>` and its GitHub release with the zip, and pushes the image. `CHANGELOG.md` must have an entry for that version, or the run stops. A push with the same version does nothing. To re-publish an existing tag, run the workflow by hand and give the tag.

## Use it from other apps

Three ways to start a task without opening the app first. The icon shortcuts and the share sheet need the installed app (see [Install and offline use](#install-and-offline-use)). The add link works in any browser tab.

**Icon shortcuts.** Press and hold the app icon on Android, or right-click it on Windows. The menu lists **New task**, which opens the app with the cursor in the add bar, and **My Day**. An app installed before this version gets them once the browser refreshes its copy of the manifest, which can take a day. Reinstalling is the quick way.

**Share sheet.** In any app on Android (Chrome) or Windows (Edge, Chrome), choose Share, then Done. The shared title, text and link become one task in the Tasks list. The title is the shared title, else the first line of the text, else the link. The rest goes to the notes. The app shows the task first, like an add link, and adds it when you press **Add task**. Safari on iPhone and iPad does not offer this.

**Add link.** Open `https://your-app/#/add?title=Buy%20milk` and the app shows the title and notes with **Add task** and **Cancel**. The task is added to the Tasks list only when you press **Add task**. Cancel, Escape and Back add nothing, and reloading the page afterwards does not add it either. The cursor starts on **Cancel**, so a stray Enter does not add the task.

| Link | Result |
| --- | --- |
| `#/add?title=Buy%20milk` | Asks to add "Buy milk" |
| `#/add?title=Article&text=Read%20by%20Friday&url=https%3A%2F%2Fexample.com` | Asks to add "Article" with the text and the link in its notes |
| `#/add` | Opens the add bar and does not add anything |

The parts follow the same rules as the share sheet. Write them with percent-encoding (`encodeURIComponent` in JavaScript). Nothing in them is read as `#tag`, `@list` or a due date. A title over 200 characters is cut, and the full text moves to the notes. Notes hold up to 5,000 characters; the link is kept whole and the text before it is cut first. The link is removed from the address as soon as the app reads it, so reloading does not bring the question back. If another link arrives while the question is open, it is ignored, so the text you are reading never changes. Answer the first one, then open the second. Confirming the same link twice adds two tasks.

A bookmarklet that sends the current page to the app (it opens the app in a new tab):

```text
javascript:window.open('https://your-app/#/add?title='+encodeURIComponent(document.title)+'&url='+encodeURIComponent(location.href))
```

Launchers and automation apps that can open a web address can use the same link, but each task needs one press on **Add task**. The app has no setting that adds links at once. Check where the link opens: a browser tab and the installed app keep separate data on some devices, and the question appears in the one that opens.

Any web page, message or QR code that knows the address of your app can open an add link, or build the address that a share opens (`?shared_title=...`). The app cannot tell a built address from a real share. That is why both ask first: a link can only show you a task, never add one by itself, and it cannot read anything from the app.

> [!WARNING]
> A task from an add link or a share is added only after you press **Add task**. Press it only for a task you expected.

> [!NOTE]
> Windows of the app that share one browser profile, such as two tabs, follow each other: a task added in one shows up in the other within a moment. An open task panel updates too, except for the field you are typing in. If both windows change something at the same moment, both changes are kept; if they change the same thing, the later change counts. A task you delete in one window stays only if you were just editing it in the other. **Remove all data** in one window reloads the others. A browser tab and the installed app can keep separate data on some devices. In that case they do not see each other at all.

## Cloud sync (optional)

Sync is a proof of concept: one snapshot of each profile's data per account, stored in [Supabase](https://supabase.com) (the free tier is enough). Without it the app is fully local and nothing is sent anywhere.

1. Create a Supabase project. Set up its database with either of these (both are safe to run again, and both upgrade older versions of the table in place):
   - In **SQL Editor**, run [`supabase/schema.sql`](supabase/schema.sql).
   - Or, with the [Supabase CLI](https://supabase.com/docs/guides/cli), run `supabase link --project-ref <your-ref>` and then `supabase db push`. This applies [`supabase/migrations`](supabase/migrations), which holds the same SQL (a test keeps the two identical).

   Both also make the tables `sync_profiles` and `sync_items`, for a coming version that syncs single tasks. The app does not use them yet, so they stay empty.
2. For a quick test, turn off **Authentication > Providers > Email > Confirm email**. Otherwise new accounts must click a link first. Turn it back on before other people use the project, and always when you use [Sign in with GitHub](#sign-in-with-github-optional): the warning there says why.
3. Tell the app which project to use. Either:
   - **Enter it in the app.** Open **Settings > Account**, type the project address and the public anon key (**Project Settings > API**) and press **Connect**. The app checks them first, saves them on this device only and reloads. This works in any build that has no server built in, which includes the release zip, the Docker image and the default build.
   - **Or build it in.** Copy `.env.example` to `.env.local` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`. A server built in always wins, it can't be changed in the app, and the page's network policy then allows only that server. When deploying, set both in your host's build environment.
4. Open **Settings > Account** (or the **Sign in** entry in the sidebar) and press **Sign in**. In the dialog, create an account with an email and a password (at least 8 characters). Success looks like "Up to date. Last synced ...", and a row for you in the `user_snapshots` table. Sign in on a second browser to see your data arrive.

To switch to another server, sign out and press **Use a different server** under the sign-in form. It only appears for a server entered in the app.

### Sync plan (optional, for a hosted copy)

A hosted copy can ask for a paid plan before it syncs. This is off unless you turn it on, and it never applies to a server a person enters in Settings (their own Supabase stays free).

1. Run [`supabase/optional/hosted-plan.sql`](supabase/optional/hosted-plan.sql) in the SQL Editor, after `schema.sql`. Do not run it on a server you use for yourself. It makes the sync table refuse to read, save or change data for accounts with no current plan; nothing is deleted, and the data returns when a plan is added. Such an account can still delete everything it saved: a signed-in `POST` to `/rest/v1/rpc/delete_own_snapshots` does that and answers with the number of deleted profiles (one that is saved in both kinds of tables counts twice). Repeat it until the answer is 0: with a lot of data one call does not get through everything. The app has no button for it yet. A device that still holds the tasks uploads them again once the plan is renewed. If you ran an earlier copy of this file, run `schema.sql` and then this file again to add this.
2. Build the app with `VITE_SYNC_PLAN_REQUIRED=true` (and a built-in server, see step 3 above).
3. Give an account a plan by adding a row to `sync_plans`; the SQL file has the statement, for a month or a year. There is no payment provider yet, so you add or extend rows yourself.
4. Optional: give every new account a free month. Run [`supabase/optional/free-first-month.sql`](supabase/optional/free-first-month.sql) after step 1. The month starts when someone signs up, also if they confirm their email address later. Accounts that exist already and never had a plan get a month from the moment you run it; other plans stay as they are. The file also has the statement for a plan that never ends, for example for yourself. To end someone's plan, set its date to `now()`; if you delete the row, they get a new month the next time you run the file. The month is per account, so someone who signs up with another email address gets another one.

On a server with accounts, run both files in one go: paste the second below the first and press **Run** once. Otherwise syncing stops for everyone until the second file has run.

The **Plans** page (`#/plans`) sets the choices side by side: the app without a plan, the sync plan, and running your own server. It marks the one the person has now, and is linked from the account window, **Settings > Account** and the sign-in window. Four more build settings fill it in:

- `VITE_SYNC_PLAN_PRICE`: the price for people who pay every month, for example `€4`. Write the amount only: the page adds "/ month".
- `VITE_SYNC_PLAN_YEAR_PRICE`: the price of a whole year paid at once, for example `€36`. The page then shows "€3 / month" with "Billed €36 once a year" under it. It calculates the price per month (rounded up to a cent, or to a whole unit in a currency without cents, such as yen) and what people save compared with paying monthly. It shows the saving only if both prices have the same currency sign or code: `€4` and `€36`, not `€4` and `EUR 36`. Write an amount with one currency sign or code, such as `€36`, `36 €` or `CHF 36`, and no thousands separator. For yuan write `CN¥` or `CNY`: a plain `¥` counts as yen unless a price has decimals. The page calculates nothing from other text and shows it as you wrote it, per year.
- `VITE_SYNC_PLAN_VAT_INCLUDED=true`: adds "incl. VAT" to both prices. Set it only when they include it. If you offer several currencies and only some prices include VAT, write only the codes of those currencies instead, such as `EUR` or `EUR, GBP`. For a single price like `€4`, use `true`: codes work only with a list of prices.
- `VITE_SYNC_PLAN_FREE_MONTH=true`: says that new accounts start with a free month. This is only the text, so set it together with step 4.

To offer several currencies, write both prices as a list, with the three-letter code before each amount:

```
VITE_SYNC_PLAN_PRICE=EUR 4, USD 4, GBP 4
VITE_SYNC_PLAN_YEAR_PRICE=EUR 36, USD 36, GBP 36
```

Each person then sees one currency, and **Prices in** on the card switches to another. The page starts with the currency of their time zone, which it knows for Europe and the US. Elsewhere it goes by their browser's language. If it can't tell, or you don't offer their currency, it starts with the first one in your list. This is worked out in the browser; nothing is sent anywhere. The page converts nothing, so list what you really charge. Write decimals with a point (`USD 4.50`). If a list has a mistake in it, the page leaves that whole price out rather than show a wrong one. If you write one price as a list, write the other with codes too: next to a list, a price like `€36` is left out.

With both prices, the card gets a **Yearly** / **Monthly** switch that starts on Yearly. With one, it shows just that price. With none, it says "Paid plan". A single price longer than 20 characters counts as none. Write the full price your customers pay, tax included.

In such a copy, people who are signed out or have no plan can make 2 profiles, and a plan (the free month too) has no limit. Nobody loses a profile: whoever already has more keeps them and only can't add another. This rule is in the app only. Profiles are made on the device, so the server can't enforce it, unlike syncing itself. All profiles on a device share the browser's storage for the app, which is often about 5 MB.

People can't pay in the app yet ([#122](https://github.com/Chelyocarpus/Macrohard-Done/issues/122)). The page says so to anyone whose plan has ended.

The account window shows each person their plan and its end date: "Free month" for the month from step 4, "Sync plan" for any other. It points out the last seven days. A new account sees this once by itself when someone signs in within a day of creating or confirming it (once on each device). The name comes from the column `is_free_month`. If you ran the files before that column existed, run both again; months given out earlier keep the name "Sync plan".

Success looks like this: an account with no plan stays in its account window, which says "Syncing needs a plan", and nothing is uploaded; after you add a row, **Check again** starts syncing. The refusal itself comes from the server, so editing the app does not get around it. The app asks the server (`has_sync_plan()`), not this device's clock. Running `schema.sql` again keeps the gate while `sync_plans` exists.

If a plan ends while someone is signed in, the server refuses the next save, and the app stops syncing and shows the same plan message. Their tasks stay on the device and upload after a renewal, when they press **Check again** or open the app again.

The [browser tests](#browser-tests) check all of this against Supabase's own software running in Docker. Nobody has tried it on a project hosted at supabase.com.

### Reminders when the app is closed (optional)

Your Supabase project can send reminders to phones and computers where the app is not running. You need the sync setup above, an app served over HTTPS, and the [Supabase CLI](https://supabase.com/docs/guides/cli). Run the commands in the folder of this repository.

1. Run [`supabase/optional/push-reminders.sql`](supabase/optional/push-reminders.sql) in the SQL Editor, after `schema.sql`.
2. Make a pair of push keys. Keep them: with a new pair, every device has to open the app once before it gets reminders again.

   ```bash
   npx web-push@4.0.0 generate-vapid-keys
   ```

3. Save the **public** key in the database (SQL Editor):

   ```sql
   insert into public.push_settings (vapid_public_key) values ('<public key>')
   on conflict (only_row) do update set vapid_public_key = excluded.vapid_public_key;
   ```

4. Give the function its secrets and put it online. `VAPID_SUBJECT` is an address where a push service can reach you. `REMINDER_CRON_SECRET` is a long random text you make up.

   ```bash
   supabase link --project-ref <your-ref>
   supabase secrets set VAPID_PUBLIC_KEY=<public key> VAPID_PRIVATE_KEY=<private key> VAPID_SUBJECT=mailto:you@example.com REMINDER_CRON_SECRET=<random text>
   supabase functions deploy send-reminders
   ```

5. Call it every minute (SQL Editor). The second job keeps the schedule's own log to a week.

   ```sql
   create extension if not exists pg_cron;
   create extension if not exists pg_net;
   select vault.create_secret('https://<your-ref>.supabase.co/functions/v1/send-reminders', 'reminder_url');
   select vault.create_secret('<the same random text>', 'reminder_secret');
   select cron.schedule('send-reminders', '* * * * *', $$
     select net.http_post(
       url := (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_url'),
       headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
         (select decrypted_secret from vault.decrypted_secrets where name = 'reminder_secret')),
       body := '{}'::jsonb,
       timeout_milliseconds := 150000
     );
   $$);
   select cron.schedule('send-reminders-log', '0 3 * * *', $$ delete from cron.job_run_details where end_time < now() - interval '7 days' $$);
   ```

Success looks like this: sign in, turn on **Settings > Reminders**, and the text there says that reminders also reach this device while the app is closed. Set a reminder two minutes ahead, wait for "Up to date", and close the app. The notification arrives within about a minute of its time. If it does not, look at the function's logs in Supabase, and at `select status_code, content from net._http_response order by created desc limit 5;`.

What to know:

- The server knows a reminder only after it has synced. One you set offline, or just before the app is closed, may not make it, and a task you finish offline may still remind you.
- The server sends reminders of every profile in the account, once that profile has been open and synced after this setup. Clicking one opens its profile.
- If your system holds notifications back (Do Not Disturb, Focus), look in its list of notifications: the app counts those reminders as shown.
- A reminder is tried at most three times and never sent more than an hour late. Later ones show when you open the app.
- An account can have 10 devices and 5000 reminders, and each profile its 500 soonest. Signing out or turning notifications off stops them on that device. **Sign out everywhere** stops them on all of them, also where the app is not open.
- One run sends at most 1,000 messages, and a new run starts every minute. If the function's logs often say "Stopped at a limit", more is due than it can send, and reminders that wait for over an hour are dropped.
- On an iPhone or iPad, add the app to the Home Screen first.
- With a [sync plan](#sync-plan-optional-for-a-hosted-copy), only accounts with a current plan get them. You can run the two SQL files in any order.

What was checked: the database part, the schedule and the function in Supabase's own software in Docker, that a browser can read the encrypted message, and that Chromium shows it and opens the task. What was not: a delivery through a real push service (Google, Mozilla, Apple, Microsoft), a phone, and a project hosted at supabase.com. Try those once on your own project.

### Sign in with GitHub (optional)

This adds **Continue with GitHub** to the sign-in dialog. It needs the Supabase project from the steps above and about ten minutes of setup. Nothing changes for people who sign in with email.

1. **Create a GitHub OAuth app.** On GitHub: **Settings > Developer settings > OAuth Apps > New OAuth App**. Set **Homepage URL** to your app's address. Set **Authorization callback URL** to the value shown in Supabase under **Authentication > Sign In / Providers > GitHub** (it looks like `https://<project-ref>.supabase.co/auth/v1/callback`). Leave Device Flow off. Create the app and generate a client secret.
2. **Enable the GitHub provider in Supabase.** In **Authentication > Sign In / Providers > GitHub**, switch it on and paste the app's Client ID and Client Secret. The secret goes only into Supabase, never into this app or a `VITE_` value.
3. **Add the redirect URLs.** In Supabase **Authentication > URL Configuration**, add the address of the app to **Redirect URLs**. It must match the page the app is served from, with its folder and a trailing slash, for example `https://you.github.io/macrohard-done/` for GitHub Pages in a subfolder, `https://done.example.com/` at a domain root, and `http://localhost:5173/` for local work. Put the same address in **Site URL** for your live copy. The app sends the person back to that address without the `#/...` part, so a `**` wildcard is not needed.
4. **Set the flag.** Set `VITE_GITHUB_LOGIN=true` when you build (copy `.env.example` to `.env.local` locally; on GitHub Pages add it as a **Variable** under **Settings > Secrets and variables > Actions**, next to the two Supabase values). It is a public build value. The value `true` (in any capitals) turns it on; anything else, or nothing, means there is no GitHub button at all.

Success looks like this: **Sign in** shows **Continue with GitHub**. Pressing it opens GitHub, and after you approve, you land back in the app, signed in. **Settings > Account** shows your GitHub name with "Signed in with GitHub" under it, sync reports "Up to date", the address bar shows only the app's address (no `code=` or `#access_token=`), and a new user appears under **Authentication > Users** in Supabase with the provider GitHub.

The flag only controls the button. If the provider is not enabled in Supabase, pressing it shows "GitHub sign-in is not turned on for this sign-in service yet."

What to know:

- **Sign-in uses a one-time code.** The app asks Supabase for the PKCE flow, so GitHub's answer arrives as `?code=...` in the address (not as tokens in the `#...` part, where this app keeps its pages). The code is swapped for a session and removed from the address and the history entry. Opening an old or already-used return address shows "This sign-in link was already used or has expired" and removes the leftovers.
- **Email confirmation links** use the same flow. Open the confirmation link in the same browser where you created the account. Opened somewhere else, the email is still confirmed, but you then sign in by hand.
- **Changing account.** Press your name in the sidebar (or **Settings > Account**) and choose **Use a different account**. Signing in another way means a different account. The app asks first, signs out, and only then lets you sign in again. Your tasks stay on the device, and the other account's cloud data is not touched. The usual conflict question appears if this device has tasks and the new account already has data.
- **You come back to the page you were on.** The app keeps your current page in this tab's session storage just before opening GitHub, and opens it again on return (for up to 10 minutes, once). If storage is blocked, you simply land on the default page.
- **Cancelled, denied, offline or blocked** sign-ins end with a plain message and the dialog stays usable.

> [!WARNING]
> **A GitHub account and an email account are separate only when their email addresses differ. Separation cannot be guaranteed.** Supabase links sign-ins that share the same email address into one user automatically ("Supabase Auth automatically links identities with the same email address to a single user", from its identity documentation). As far as the documentation and this project's settings show, there is no switch to turn that off; the only linking setting Supabase documents is the separate one for manual linking, and this app does not use it. The browser tests confirm it: the same address gives one account, different addresses give two.
>
> **Keep Confirm email on when you offer GitHub sign-in.** With it off, Supabase treats every address as verified, also one that GitHub has not verified. Someone could add your address to their GitHub account and land in your account here. With it on, Supabase refuses that sign-in. Both were tested with Supabase Auth 2.200.0.
>
> What that can look like: someone with an email account `me@example.com` signs in with a GitHub account whose verified email is also `me@example.com`. They land in the same Supabase user, and see the email account's profiles and backups under GitHub. If the addresses differ, they are separate accounts with separate profiles and backups. The app shows a note under **Settings > Account** when one account can be entered both ways, and the sign-in dialog warns about it when the GitHub button is on.

What was checked: the [browser tests](#browser-tests) run the whole round trip (the redirect, the one-time code, the list of allowed addresses, cancelling, and joining accounts) against Supabase's own Auth service in Docker, with a stand-in for github.com. What was not: the real github.com with your OAuth app, a project hosted at supabase.com, and email confirmation links ([#118](https://github.com/Chelyocarpus/Macrohard-Done/issues/118)). Try those once on your own project.

> [!CAUTION]
> Use the public `anon` key, never the `service_role` key. The app refuses a `service_role` or `sb_secret_` key typed into Settings. Values prefixed `VITE_` are built into the app, so anyone who loads it can read them.

How it behaves:

- Edits upload about 3 seconds after you stop typing. Returning to the tab or getting the connection back checks the cloud (at most every 15 seconds), so changes made offline upload by themselves. **Sync now** forces a check.
- Changes are never merged. If this device and the cloud both changed, you choose **Keep the account copy** or **Keep this device's data**. Signing in on a device that already has tasks, to an account that already has data, also asks. When both hold the same data, nothing is asked.
- **Sign out** ends the session on this device only; your other devices stay signed in. **Sign out of all devices** (under your account, with a confirmation) ends it everywhere, and needs a connection: offline it changes nothing and says so. Signing out keeps the data on the device. "Remove all data" empties only this device's copy of the current profile; signing in again brings the cloud copy back.
- Only the profile you are in syncs. Switching profile first uploads your last changes (waiting at most about 4 seconds). A profile made on another device appears in the profile menu after you sign in or press **Sync now**, and its data downloads when you open it. For renames and colours, the newer change wins.
- Deleting a profile while signed out leaves the cloud copy, and it comes back the next time you sign in. A profile deleted on one device but still present on another is uploaded again from the other.

> [!CAUTION]
> Deleting a profile while signed in also deletes its cloud copy. If the app can't confirm that the copy is gone, it says so and keeps the profile on this device. While you are signed out, or once the app knows that your account has no sync plan, only the profile on this device is deleted; the app tells you that before you confirm.

The app cannot delete your account or all its cloud data by itself: that needs a server-side key, which a browser app must never hold. To remove an account, delete the user under **Authentication > Users** in your Supabase project. Its rows in `user_snapshots` are removed with it (the table is set to delete them together).

## Bug reports (optional)

**Settings > Report a problem** sends a report without an account, a name or a contact field. A crash screen has a **Report this problem** button that fills in the error. Before anything leaves the device, the sheet shows exactly what will be sent, and you can switch off the technical details (app version, screen, browser and system, window size, theme). Reports hold nothing from your tasks. Error messages are the one exception you should check: one can occasionally quote a few words of a task.

A report becomes a public issue on GitHub, so do not write personal information in it. Cloudflare runs the report service and its human check. The check loads when you open the sheet, and the report goes to the service when you press **Send report**, so Cloudflare sees your connection's address at both moments, as any web server does. The address is not saved in the report. Nothing is sent in the background: a report you did not send stays on your device as a draft.

Without a report service, the sheet still works: it offers **Copy report** and a link to a new GitHub issue (not anonymous, it needs a GitHub account). To run your own report service, follow [`worker/README.md`](worker/README.md), then set `VITE_BUG_REPORT_URL` and `VITE_TURNSTILE_SITE_KEY` in `.env.local` or in your host's build environment. Both values are public. Success looks like a new issue labelled `bug-report` in your repository after you press **Send report**.

## Security

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and for what the app does and does not protect. In short: data stays on your device unless you turn on sync, and synced snapshots are not encrypted on the server. The production page sets a Content-Security-Policy that limits scripts to the app and Cloudflare Turnstile, and limits network calls to the app, your Supabase project and your report Worker. A build with no server built in (the release zip, the Docker image) allows https addresses and localhost for network calls instead, so you can enter any server; scripts stay locked.

## Limitations

- There is no import from Microsoft To Do yet ([#136](https://github.com/Chelyocarpus/Macrohard-Done/issues/136)). The app imports only its own backup files.
- Data lives in each browser or installed copy. It moves between devices only through the optional sync.
- Sync uploads the whole snapshot on every change (limit about 5 MB), does not merge, has no live updates (changes arrive when you return to the tab) and supports email and password sign-in, plus GitHub when you set it up (see [Sign in with GitHub](#sign-in-with-github-optional)).
- There are no shared lists and no other users. Sign-in exists only for sync.
- Dates and labels are English only, and so are the day words you can type in the add bar. Typed times (`15:00`) and `~` reminders are not. The order, separators and 12/24-hour clock can be changed in Settings, but the browser's own date and time fields inside the date picker follow the device's language and clock.
- Without [the optional setup](#reminders-when-the-app-is-closed-optional), reminders alert only while the app is running (open, in a background tab, or an installed app that is still running), and only for the current profile.

Not built yet: sync that merges and updates live, file attachments, saved filters, sharing and collaboration.

## Development

### Run it from source

You need [Node.js](https://nodejs.org/) 20.19 or newer (or 22.13 or newer) and npm.

```powershell
git clone https://github.com/Chelyocarpus/Macrohard-Done.git
cd Macrohard-Done
npm install
npm run dev
```

Open <http://localhost:5173>. You should see **My Day** with a sidebar on the left and a **Welcome to Done** card in the middle of the page. Press **Add an example task**: the task "Call Mom" appears, due tomorrow and marked important. Reload the page and it is still there. You don't need an account, a database or any configuration.

> [!NOTE]
> Browser storage is per address, so data you enter at `localhost:5173` is not visible at `localhost:4173` (the preview server).

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server with hot reload |
| `npm run build` | Type-check (`tsc -b`) and create the production build in `dist` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | Run ESLint |
| `npm test` | Run the unit tests once (Vitest) |
| `npm run test:e2e` | Run the browser tests of the app (Playwright) |
| `npm run test:e2e:sync` | Run the browser tests of sign-in, sync and the plan check (needs Docker) |

Unit tests sit next to the code as `*.test.ts` (and are included from `src/**`). Before sending a change, run `npm run lint`, `npm test` and `npm run build`; the TypeScript setup is strict and rejects unused locals and parameters.

### Browser tests

These open the production build in Chromium and use it like a person would. Install the browser once:

```powershell
npx playwright install chromium
```

`npm run test:e2e` covers the app without a server: adding and completing tasks, lists, profiles, search, backups, add links, two windows, offline use and the phone layout.

`npm run test:e2e:sync` covers sign-in, sync and the plan check. It needs [Docker](https://www.docker.com/) running, and downloads about 2.8 GB of Supabase images the first time. It starts Supabase Auth, Realtime, Postgres and the REST service on your computer, sets the database up with the files in `supabase/`, and stops them afterwards. It also runs Supabase's own security check on that database, and fails on any warning that is not on the list of known ones in `e2e/run-sync.mjs`. Only github.com is replaced, by `e2e/support/fakeGitHub.mjs`.

- Add `-- --keep` to leave Supabase running, so the next run starts sooner. Stop it with `npx supabase@3.8.0 stop --no-backup --workdir e2e/stack`.
- Neither run uses your `.env.local`, and the test browser cannot reach any address outside your computer.
- A test marked `test.fail` describes a known bug and links its issue. When you fix the bug, the run tells you to remove the mark.
- When a test fails, Playwright prints a command that replays what the browser did.

### Tech stack

React 19, TypeScript, Vite, Tailwind CSS 3, Zustand (state), date-fns, Lucide icons, dnd-kit (drag and drop), react-markdown (notes) and the Supabase client (optional sync). The optional bug report service is a Cloudflare Worker with Turnstile as its bot check. Exact versions are in [package.json](package.json).

### Project layout

```text
src/
  components/   Screens and widgets (sidebar, task list, task details, settings, dialogs)
    ui/         Shared building blocks (buttons, menus, toasts, tooltips, side panel)
  hooks/        Keyboard shortcuts, Escape and Back handling, address sync, reminders, swipe
  stores/       Zustand stores: tasks (and src/stores/task/ by area), profiles, sync, UI, toasts, preferences
  sync/         Sync engine and the Supabase connection
  utils/        Pure helpers: dates, quick-add parsing, repeats, search, routes, hotkeys, backups, storage
  types/        Shared TypeScript types
public/         Icons, web app manifest and the service worker (sw.js)
supabase/       schema.sql for optional sync (migrations/ holds the same SQL for `supabase db push`), optional/ for plans and
                push reminders, and functions/send-reminders, which sends them
docker/         nginx settings for the Docker image (see the Dockerfile in the root)
worker/         The optional bug report Worker (Cloudflare), with its own tests and setup guide
e2e/            Browser tests (Playwright), and the local Supabase they use
scripts/        generate-icons.mjs
```

Most logic is kept in plain functions under `src/utils` and `src/sync` with no DOM or store access, so it can be tested without a browser. Each such file starts with a comment on the failure cases it guards against.

### Contributing

Fork the repository, create a branch, make your change with tests, run the three checks above, and open a pull request. The same checks, the browser tests and a dependency audit run on every pull request. Add a short entry to [CHANGELOG.md](CHANGELOG.md) written for users of the app, not developers.

## License

Macrohard Done is an independent project. It is not affiliated with Microsoft or endorsed by it. Microsoft To Do, Planner and Outlook are Microsoft's products and names.

Licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified copy as a service for other people, the AGPL requires you to offer them its source code.
