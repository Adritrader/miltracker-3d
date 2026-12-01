import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import cesium from 'vite-plugin-cesium';
import { VitePWA } from 'vite-plugin-pwa';

// Everything prefixed VITE_ ends up in the public JavaScript bundle. A Supabase
// service_role / sb_secret_ key there gives anyone full read/write access to the
// database, bypassing RLS. Refuse to build with one.
function assertPublicSupabaseKey(key = '') {
  const fail = (what) => {
    throw new Error([
      `[security] VITE_SUPABASE_ANON_KEY is a Supabase ${what} key. It would be published in the bundle.`,
      '  Use the "anon" (or "sb_publishable_…") key here; the service_role key belongs only in the',
      '  backend (SUPABASE_SERVICE_ROLE_KEY on Railway). Rotate the leaked key in Supabase → Settings → API.',
    ].join('\n'));
  };
  if (!key) return;
  if (key.startsWith('sb_secret_')) fail('secret');
  const parts = key.split('.');
  if (parts.length !== 3) return;
  let payload = null;
  try {
    payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
  } catch { /* not a JWT — nothing to check */ }
  if (payload?.role === 'service_role') fail('service_role');
}

export default defineConfig(({ mode }) => {
  assertPublicSupabaseKey(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_ANON_KEY);
  return {
  plugins: [
    react(),
    cesium(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png', 'icon-512.png', 'apple-touch-icon.png'],
      manifest: {
        name: 'LiveWar3D',
        short_name: 'LiveWar3D',
        description: 'Real-time military aircraft, warships and conflict zones on a live interactive 3D globe.',
        theme_color: '#050810',
        background_color: '#050810',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        categories: ['news', 'navigation'],
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        // Cache Cesium assets and tiles aggressively
        runtimeCaching: [
          {
            // Tile basemaps (Esri, OSM, EOX, NASA GIBS, OpenTopoMap) — matched by
            // hostname so it works regardless of file extension (Esri tiles have none).
            urlPattern: ({ url }) => /^(server\.arcgisonline\.com|[a-c]\.tile\.openstreetmap\.org|[a-c]\.tile\.opentopomap\.org|tiles\.maps\.eox\.at|gibs\.earthdata\.nasa\.gov)$/i.test(url.hostname),
            handler: 'CacheFirst',
            options: {
              cacheName: 'map-tiles',
              expiration: { maxAgeSeconds: 60 * 60 * 24 * 7, maxEntries: 500 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          // No /api/ rule: the backend lives on another origin, where a path
          // regex never matches (and if it did it would cache /api/profile).
        ],
        // The SPA lives only at "/" (state in query params). Without this allowlist
        // the service worker answered EVERY navigation with index.html, so returning
        // visitors got the app instead of a new daily briefing or a real 404 page.
        navigateFallbackAllowlist: [/^\/(index\.html)?(\?.*)?$/],
        // Don't precache Cesium's huge static tree — it's loaded dynamically
        globIgnores: [
          '**/cesium/**',
          '**/Cesium/**',
          '**/*.wasm',
          // Pro-only chunk (history panel + recharts, ~420 kB): free users
          // should not download it in the service-worker precache.
          '**/HistoryPanel-*.js',
          // Static SEO pages change daily (briefings) and are not needed offline
          '**/briefings/**',
          '**/conflicts/**',
          'about.html', 'privacy.html', 'terms.html', '404.html',
        ],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5 MB
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 5000,
    rollupOptions: {
      output: {
        // Split large deps into separate chunks so the browser loads them in
        // parallel and the main bundle (React app code) parses faster → lower TBT
        manualChunks(id) {
          // Cesium + Resium are ~4 MB — must be in their own chunk
          if (id.includes('node_modules/cesium') || id.includes('node_modules/resium')) return 'cesium';
          // Socket.io-client adds ~200 KB; separate from app code
          if (
            id.includes('node_modules/socket.io-client') ||
            id.includes('node_modules/engine.io-client') ||
            id.includes('node_modules/@socket.io')
          ) return 'socketio';
          // Split react-dom (large) from react (tiny) so react can be parsed first
          if (id.includes('node_modules/react-dom')) return 'react-dom';
          if (id.includes('node_modules/react/') || id.includes('node_modules/react-is')) return 'react';
        },
      },
    },
  },
  optimizeDeps: {
    include: ['cesium', 'resium', 'react', 'react-dom', 'socket.io-client'],
  },
};
});
