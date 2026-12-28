import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { useSyncStore } from './stores/syncStore.ts'
import { useProfileStore } from './stores/profileStore.ts'
import './stores/displayPrefsStore.ts' // applies the saved text size before the first draw
import { useInstallStore } from './stores/installStore.ts'
import { startUpdateNotice } from './stores/updateNotice.ts'
import { startWhatsNewAfterUpdate } from './stores/whatsNewStart.ts'
import { startWelcomeWatch } from './stores/welcomeStore.ts'
import { startWindowSync } from './stores/windowSync.ts'
import { captureLaunchRequest } from './utils/launchRequest.ts'

// A share from another app or an add link (#/add?title=...): read and take it out of the address before anything else
// looks at the address. The app carries it out once it is drawn (hooks/useAppLinks.ts).
captureLaunchRequest()

// Tasks: follow what other windows of the app save, so an older window can't overwrite it
startWindowSync()

// Profiles: follow changes made in other tabs
useProfileStore.getState().init()

// Install prompt: listen from the start, because the browser can send its install event before the first screen is drawn
useInstallStore.getState().init()

// Cloud sync: does nothing unless the cloud is set up and someone is signed in
useSyncStore.getState().init()

// Welcome card: ends for good once there is a task, whichever page it was added on
startWelcomeWatch()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// "What's new" once after an update
startWhatsNewAfterUpdate()

// A "New version available" message when a newer release has been published while this tab is open (production only:
// a development server has no versions)
if (import.meta.env.PROD) startUpdateNotice()

// Offline support and installability. Only in production builds: during development a cached app
// shell would keep serving stale code. A failed registration (private mode, unsupported browser,
// insecure origin) must never affect the app, so it is ignored.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {});
  });
}
