import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import packageJson from './package.json'
import { cspMetaTags } from './src/utils/csp.ts'

// One id per build. The app is given it (as __BUILD_ID__) and the build writes it to version.json, so a tab that is
// still open can ask the server which build is current and offer a reload when the two differ (src/utils/updateWatch.ts).
const BUILD_TIME = Date.now()
const BUILD_ID = String(BUILD_TIME)

// The version people see in Settings > About. package.json is the one place it is written (CHANGELOG.md follows it, and
// src/utils/appInfo.test.ts fails when the two drift apart).
const APP_VERSION = packageJson.version

// Next to version.json the build writes changelog.md, a copy of CHANGELOG.md. A tab that is still open on the old build
// reads it to show what the new build brings, before the person reloads (src/utils/changelogSource.ts). The copy is read
// with Rollup's own file access, so the config needs no Node type package. A missing file is a warning, not a failed build:
// the app then says the notes could not be loaded.
let projectRoot = '.'

const versionFile = (): Plugin => ({
  name: 'version-file',
  configResolved(config) {
    projectRoot = config.root
  },
  async generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
    try {
      const source = await this.fs.readFile(`${projectRoot}/CHANGELOG.md`, { encoding: 'utf8' })
      this.emitFile({ type: 'asset', fileName: 'changelog.md', source })
    } catch {
      this.warn('CHANGELOG.md could not be read, so changelog.md was not written. "What\'s new" in an open tab will say the notes could not be loaded.')
    }
  },
})

// The production page gets a Content-Security-Policy (src/utils/csp.ts). Only in the build: the dev server needs inline
// scripts for hot reload, which the policy forbids. It is read from the same VITE_ values the app itself uses.
const securityPolicy = (): Plugin => {
  let env: Record<string, string | undefined> = {}
  return {
    name: 'security-policy',
    apply: 'build',
    configResolved(config) {
      env = config.env
    },
    transformIndexHtml(html) {
      const tags = cspMetaTags({ supabaseUrl: env.VITE_SUPABASE_URL, supabaseKey: env.VITE_SUPABASE_ANON_KEY, reportUrl: env.VITE_BUG_REPORT_URL })
      return html.replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    ${tags}`)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Relative asset paths, so one build runs at a domain root and in a subfolder (GitHub Pages project sites). That is
  // safe because the app uses hash routes. The service worker and version.json lookups use BASE_URL. It must still be
  // served over HTTP(S): browsers block the module script when index.html is opened straight from disk (file://).
  base: './',
  plugins: [react(), versionFile(), securityPolicy()],
  define: {
    __BUILD_ID__: JSON.stringify(BUILD_ID),
    __APP_VERSION__: JSON.stringify(APP_VERSION),
    __BUILD_TIME__: BUILD_TIME,
  },
  // Unit tests live next to the code. The browser tests in e2e/ are run by Playwright, not Vitest.
  test: {
    // worker/ (the bug report Worker) and supabase/functions hold plain web-standard code, so they are tested here too
    include: ['src/**/*.test.ts', 'worker/src/**/*.test.ts', 'supabase/functions/**/*.test.ts'],
    // Vitest skips CSS files and gives back an empty string for them. typeScale.test.ts reads index.css as text, so that one file is processed.
    css: { include: [/index\.css/] },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          // React core
          'react-vendor': ['react', 'react-dom'],
          
          // UI Libraries
          'ui-vendor': ['lucide-react', '@dnd-kit/core', '@dnd-kit/sortable', '@dnd-kit/utilities'],
          
          // Date utilities
          'date-vendor': ['date-fns'],
          
          // Markdown (large dependency, used conditionally)
          'markdown-vendor': ['react-markdown', 'remark-gfm'],
          
          // State management and utilities
          'utils-vendor': ['zustand', 'clsx', 'tailwind-merge', 'uuid']
        }
      }
    },
    // Increase chunk size warning limit slightly for vendor chunks
    chunkSizeWarningLimit: 600
  }
})
