/*
 * Service worker: lets the app open offline and install as a standalone app.
 *
 * Strategy
 * - Pages (navigations): network first, falling back to the cached app shell when offline.
 * - Same-origin files: stale-while-revalidate (serve the cached copy, refresh it in the background).
 * - Everything else (other origins, non-GET, extensions, version.json, changelog.md): left to the browser.
 *
 * Robustness / pitfalls guarded against
 * - Only successful (200) basic/CORS responses are cached, so an error page is never served as the app.
 * - Cache writes are wrapped in try/catch: a full disk or private mode must never break loading.
 * - Old cache versions are deleted on activate, and within one version the cache keeps at most MAX_ENTRIES files
 *   (the longest unused go first). Every release has new hashed file names, so without a limit the files of old
 *   releases would pile up in the same cache.
 * - Only same-origin responses are cached, never those of other origins.
 * - The user's tasks live in localStorage and are never touched here.
 */
// v2: the app no longer uses web fonts. Bumping the name makes `activate` delete the v1 cache,
// including the Google Fonts files it kept.
const CACHE = 'done-shell-v2';
// Notes of the reminders this device has shown, left by this file and by the app (src/utils/pushShown.ts)
const PUSH_SHOWN = 'done-push-shown';
const MAX_PUSH_SHOWN = 5000;

self.addEventListener('install', (event) => {
  // Pre-cache the shell so a first offline start works; failures here must not block installation.
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(['./', 'manifest.webmanifest', 'icon.svg', 'icon-192.png']))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE && key !== PUSH_SHOWN).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// More than one release's worth of files, so a tab still open on the previous release can find its own chunks
const MAX_ENTRIES = 120;

async function putInCache(request, response) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(request, response); // a refreshed file moves to the end of the list
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((key) => cache.delete(key)));
  } catch {
    // Quota exceeded or storage unavailable: serving still works, just without caching
  }
}

/* The buttons a reminder notification can have (see notificationButtons in src/utils/reminderNotify.ts) */
const REMINDER_BUTTONS = ['snooze-10', 'done'];
/* How long an open window has to confirm it took a button press. Longer than opening another profile may take: that first uploads what
 * is waiting, for up to 4 seconds (SWITCH_FLUSH_TIMEOUT_MS in src/stores/syncStore.ts) */
const ACTION_REPLY_MS = 5000;
/* Looking up what was shown before holds a pushed reminder up for no longer than this */
const LOOK_UP_MS = 500;

/* Sends a message to a window and resolves with the app's answer, or false when it does not answer in time */
function sendAction(target, message) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => resolve(false), ACTION_REPLY_MS);
    channel.port1.onmessage = (event) => {
      clearTimeout(timer);
      resolve(event.data);
    };
    try {
      target.postMessage(message, [channel.port2]);
    } catch {
      clearTimeout(timer);
      resolve(false);
    }
  });
}

const noteAddress = (data) => './push-shown/' + [data.profileId, data.taskId, data.time].map(encodeURIComponent).join('/');

/* Has this device shown this reminder before? */
async function wasShown(data) {
  try {
    return !!(await (await caches.open(PUSH_SHOWN)).match(noteAddress(data)));
  } catch {
    return false;
  }
}

/* Leaves a note that a reminder was shown, for when the app opens. The oldest go when there are too many. */
async function noteShown(data) {
  try {
    const cache = await caches.open(PUSH_SHOWN);
    await cache.put(noteAddress(data), new Response(''));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_PUSH_SHOWN)).map((key) => cache.delete(key)));
  } catch {
    // Without the note the app may alert once more
  }
}

/*
 * A reminder sent by the server (supabase/functions/send-reminders), also while the app is closed.
 *
 * Robustness / pitfalls guarded against:
 * - A push that shows nothing makes browsers take the permission away: a notification is always shown. Only the short look at what
 *   was shown before comes first, with a time limit, and a message that can't be read still shows a general one.
 * - Two alerts for one reminder: the tag is the one of the app's own notification, so one replaces the other. An open app is told;
 *   when the person is looking at it, it shows its own message, and only then the notification is closed again. It is also closed
 *   when this device has already alerted (the note says so) and the person has put that alert away. Until then it makes no sound.
 * - An alert of the app that appears at the same moment: the note is read first and the screen after it. The app shows first and
 *   notes after, so an alert that is noted is also seen on screen. If the screen can't be read, nothing is closed.
 * - Nobody shows it: an app that is closed or busy does not answer, and one in the background, in another profile, or without the
 *   task, answers 'not-shown'. The notification stays. The note is left here and not by a window, so that a window in the
 *   background can't make the one in front believe that it was shown.
 */
self.addEventListener('push', (event) => {
  let data = null;
  try {
    data = event.data.json();
  } catch {
    // shown as a general reminder below
  }
  const valid = data && data.type === 'reminder' && Number.isFinite(data.time)
    && ['tag', 'title', 'body', 'taskId', 'profileId'].every((name) => typeof data[name] === 'string');
  /* Was it shown before, and has the person put it away since? */
  const lookUp = async () => {
    if (!valid || !await wasShown(data)) return { again: false, away: false };
    const onScreen = await self.registration.getNotifications({ tag: data.tag }).catch(() => null);
    return { again: true, away: onScreen !== null && onScreen.length === 0 };
  };
  event.waitUntil((async () => {
    const { again, away } = await Promise.race([lookUp(), new Promise((resolve) => { setTimeout(() => resolve({ again: false, away: false }), LOOK_UP_MS); })]);
    await self.registration.showNotification(valid ? data.title : 'Reminder', {
      body: valid ? data.body : 'Open the app to see it.',
      tag: valid ? data.tag : 'reminder-unknown',
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      lang: 'en',
      silent: again,
      data: valid ? { taskId: data.taskId, time: data.time, profileId: data.profileId } : null,
      actions: valid ? [{ action: 'snooze-10', title: '10 min' }, { action: 'done', title: 'Done' }] : [],
    });
    if (!valid) return;
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const message = { type: 'push-shown', taskId: data.taskId, time: data.time, profileId: data.profileId };
    const answers = await Promise.all(windows.map((client) => sendAction(client, message)));
    if (away || answers.includes('in-app')) {
      for (const notification of await self.registration.getNotifications({ tag: data.tag })) notification.close();
    } else if (!again) {
      await noteShown(data);
    }
  })());
});

/*
 * A click on a reminder notification: bring the app to the front and tell it which task to open. If the app is not
 * open, open it with the task in the address (?task=...), which the app reads on start and removes again.
 *
 * A click on one of its buttons (10 min, Done) is passed to the app the same way, with the time of the click, because
 * only the app can change the tasks (they are in its storage, which a service worker can't reach). An open app does it
 * without coming to the front; a closed one is opened with `&do=...&at=...` in the address.
 *
 * Robustness / pitfalls guarded against:
 * - The notification is always closed first, so a click can't leave it stuck on screen if anything below fails.
 * - A window that can't be focused or a message that can't be sent falls back to opening a new window.
 * - A notification without a task (the "N reminders" summary) just brings the app forward.
 * - An unknown button name is treated as a plain click (open the task), never passed on as an action.
 * - The click time travels with the action, so the app gives the same snooze end however late the message arrives,
 *   and so does the reminder time it was for, so a press on a reminder changed meanwhile is not applied.
 * - A window that is still loading (or a page that does not answer) would drop the message: the app answers on a
 *   port, and without an answer within ACTION_REPLY_MS the app is opened with the press in the address instead. A
 *   press that arrives both ways gives the same result (the same snooze end; Done finds the task already done).
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data;
  const taskId = data && typeof data.taskId === 'string' ? data.taskId : null;
  const action = taskId && REMINDER_BUTTONS.includes(event.action) ? event.action : null;
  const time = data && typeof data.time === 'number' && Number.isFinite(data.time) ? data.time : null;
  const profileId = data && typeof data.profileId === 'string' ? data.profileId : undefined;
  const at = Date.now();

  event.waitUntil((async () => {
    try {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const target = windows.find((client) => 'focus' in client);
      if (target) {
        if (action) {
          if (await sendAction(target, { type: 'reminder-action', action, taskId, at, time, profileId })) return;
          throw new Error('The app did not take the button press'); // open it with the press in the address below
        }
        await target.focus();
        if (taskId) target.postMessage({ type: 'open-task', taskId, profileId });
        return;
      }
    } catch {
      // fall through and open a new window
    }
    if (!taskId) {
      await self.clients.openWindow('./');
      return;
    }
    const query = '?task=' + encodeURIComponent(taskId)
      + (profileId ? '&profile=' + encodeURIComponent(profileId) : '')
      + (action ? '&do=' + action + '&at=' + at + (time !== null ? '&for=' + Math.trunc(time) : '') : '');
    await self.clients.openWindow('./' + query);
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // The app compares version.json with its own build to learn that a newer version exists, and reads changelog.md to show
  // what that version brings, so both must always come from the network: never answered from, or saved in, the cache.
  if (url.pathname.endsWith('/version.json') || url.pathname.endsWith('/changelog.md')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) putInCache('./', response.clone());
          return response;
        })
        .catch(() => caches.match('./').then((cached) => cached || Response.error()))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const refresh = fetch(request)
        .then((response) => {
          if (response.ok) putInCache(request, response.clone());
          return response;
        })
        .catch(() => cached || Response.error());
      // The background refresh outlives the answer: keep the worker alive until the cache is updated
      if (cached) event.waitUntil(refresh);
      return cached || refresh;
    })
  );
});
