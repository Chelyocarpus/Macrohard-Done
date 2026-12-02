import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'

// One id per build. The app is given it (as __BUILD_ID__) and the build writes it to version.json, so a tab that is
// still open can ask the server which build is current and offer a reload when the two differ (src/utils/updateWatch.ts).
const BUILD_ID = String(Date.now())

const versionFile = (): Plugin => ({
  name: 'version-file',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ id: BUILD_ID }) })
  },
})

// https://vite.dev/config/
export default defineConfig({
  // Relative asset paths, so one build runs at a domain root and in a subfolder (GitHub Pages project sites). That is
  // safe because the app uses hash routes. The service worker and version.json lookups use BASE_URL. It must still be
  // served over HTTP(S): browsers block the module script when index.html is opened straight from disk (file://).
  base: './',
  plugins: [react(), versionFile()],
  define: { __BUILD_ID__: JSON.stringify(BUILD_ID) },
  // Unit tests live next to the code. The Playwright specs in tests/e2e are run by Playwright, not Vitest.
  test: {
    include: ['src/**/*.test.ts'],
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
