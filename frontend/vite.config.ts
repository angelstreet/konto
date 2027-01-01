import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const basePath = process.env.VITE_BASE_PATH || '/konto/';

// Set by Vercel; git elsewhere; empty when the source was downloaded without its history.
function commitSha(): string {
  if (process.env.VERCEL_GIT_COMMIT_SHA) return process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  } catch {
    return '';
  }
}

const builtAt = new Date().toISOString();
const sha = commitSha();
// Shown in the menu as "2026.12.31 · 6348f9f". An open app compares its id with version.json to offer an update.
const appVersion = {
  id: sha || builtAt,
  label: `${builtAt.slice(0, 10).replace(/-/g, '.')} · ${sha ? sha.slice(0, 7) : builtAt.slice(11, 16)}`,
};

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(appVersion) },
  plugins: [
    react(),
    {
      name: 'version-json',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify(appVersion) });
      },
    },
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['pwa-icon-192.png', 'pwa-icon-512.png'],
      manifest: {
        name: 'Konto - Finance Dashboard',
        short_name: 'Konto',
        description: 'Personal finance dashboard',
        theme_color: '#0f0f0f',
        background_color: '#0f0f0f',
        display: 'standalone',
        orientation: 'portrait',
        // Also the installed app's identity: changing it would make existing installs a different app.
        start_url: '/konto/',
        // Must cover every page: Android shows a browser header on any address outside it.
        // The hosted app is served at the root, not under /konto/.
        scope: basePath,
        icons: [
          { src: 'pwa-icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg}'],
        // The reader of scanned retirement documents weighs several MB: fetched only when used.
        globIgnores: ['**/documentReader-*.js', '**/reader-*.js', '**/tesseract*.js', '**/worker.min-*.js', '**/pdf.worker*'],
        // The app is one bundle, just over the 2 MiB default: keep it available offline.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        // The Android app and the file that proves it is ours must come from the server, not the app page.
        navigateFallbackDenylist: [/^\/api\//, /\/privacy(\.html)?(\?|$)/, /\/konto\.apk(\?|$)/, /^\/\.well-known\//],
        runtimeCaching: [
          {
            // Pension documents and their pages hold an insurance number: never kept on the device.
            urlPattern: /\/api\/(?!retirement\/)/,
            handler: 'NetworkFirst',
            options: { cacheName: 'api-cache', expiration: { maxEntries: 50, maxAgeSeconds: 300 } }
          }
        ]
      }
    })
  ],
  base: basePath,
  build: {
    rollupOptions: {
      output: {
        // The offline cache refuses any file over 2 MiB and fails the build, so the big
        // libraries get their own files instead of growing the main one.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          clerk: ['@clerk/clerk-react', '@clerk/themes'],
          charts: ['recharts'],
          pdf: ['pdf-lib', 'html-to-image'],
          reader: ['pdfjs-dist/legacy/build/pdf.mjs', 'tesseract.js'],
        },
      },
    },
  },
  server: {
    // This machine only, unless VITE_HOST is set: without Clerk there is no real login.
    host: process.env.VITE_HOST || '127.0.0.1',
    port: parseInt(process.env.VITE_DEV_PORT || '3004'),
    // localhost and IP addresses always work; other names must be listed.
    allowedHosts: process.env.VITE_ALLOWED_HOSTS?.split(',') || [],
    proxy: {
      [`${basePath}api`]: {
        target: process.env.VITE_API_TARGET || 'http://127.0.0.1:5004',
        xfwd: true, // tells the API which device is calling
        rewrite: (path) => path.replace(new RegExp(`^${basePath.replace(/\/$/, '')}`), ''),
      },
    },
  },
});
