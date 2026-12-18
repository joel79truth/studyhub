import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  resolve: {
    alias: [
      { find: /^pdfjs-dist$/, replacement: 'pdfjs-dist/legacy/build/pdf.mjs' },
    ],
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'mask-icon.svg'],
      workbox: {
        globIgnores: ['**/vendor/**'],
        maximumFileSizeToCacheInBytes: 10 * 1024 * 1024,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/(api|upload|events|save-token)/],
        cleanupOutdatedCaches: true,
        importScripts: ['firebase-push-sw.js'], // unchanged — your push setup
        // ADDED: tells the service worker how to handle live requests,
        // not just the precached app shell.
        runtimeCaching: [
          {
            // Supabase public/catalog REST calls only (notes, past_papers, courses, programs) —
            // NEVER cache auth tokens (/auth/v1/), private profiles (/rest/v1/profiles),
            // or storage object downloads (handled by storageCore IndexedDB).
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              url.hostname.endsWith('supabase.co') &&
              !url.pathname.includes('/storage/v1/object/') &&
              !url.pathname.includes('/auth/v1/') &&
              !url.pathname.includes('/rest/v1/profiles'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'supabase-cache',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 200, maxAgeSeconds: 604800 }, // 7 days
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Read-only GET backend endpoints (proxied /api in dev; onrender.com in prod)
            urlPattern: ({ url, request }) =>
              request.method === 'GET' &&
              (url.pathname.startsWith('/api/programs') ||
                url.pathname.startsWith('/api/exam/focus') ||
                url.pathname.startsWith('/api/exam/last-minute') ||
                url.pathname.startsWith('/api/requests')),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'api-cache',
              networkTimeoutSeconds: 4,
              expiration: { maxEntries: 100, maxAgeSeconds: 86400 }, // 1 day
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            // Past-paper scans, avatars, note images — cache-first since
            // these rarely change once uploaded
            urlPattern: ({ request }) => request.destination === 'image',
            handler: 'CacheFirst',
            options: {
              cacheName: 'image-cache',
              expiration: { maxEntries: 300, maxAgeSeconds: 2592000 }, // 30 days
            },
          },
        ],
      },
      manifest: {
        id: '/',
        name: 'StudyHub LUANAR',
        short_name: 'StudyHub',
        description: 'Your study companion for LUANAR',
        theme_color: '#ffffff',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        icons: [
          {
            src: 'icons/icon-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icons/icon-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
        screenshots: [
          {
            src: 'screenshots/screenshot-mobile.png',
            sizes: '1080x1920',
            type: 'image/png',
            form_factor: 'narrow',
          },
          {
            src: 'screenshots/screenshot-desktop.png',
            sizes: '1920x1080',
            type: 'image/png',
            form_factor: 'wide',
          },
        ],
      },
    }),
  ],
  // ---------- your existing config (unchanged) ----------
  server: {
    proxy: {
      '/upload': 'http://localhost:3000',
      '/save-token': 'http://localhost:3000',
      '/events': 'http://localhost:3000',
      '/chat-message': 'http://localhost:3000',
      '/submit-request': 'http://localhost:3000',
      '/api': 'http://localhost:3000',
    },
  },
  preview: {
    allowedHosts: [
      'studyhub-backend-opdd.onrender.com',
      '.onrender.com',
    ],
    historyApiFallback: {
      rewrites: [
        { from: /^\/manifest\.webmanifest$/, to: '/manifest.webmanifest' },
        { from: /./, to: '/index.html' },
      ],
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: true,
      },
    },
    chunkSizeWarningLimit: 1000,
  },
});