import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// Strict Content Security Policy, added only to production builds
// (the dev server needs inline scripts for hot reload).
function csp(apiUrl) {
  let apiOrigin = ''
  try {
    if (apiUrl) apiOrigin = new URL(apiUrl).origin
  } catch {
    throw new Error('VITE_API_URL is not a valid URL')
  }
  const policy = [
    "default-src 'self'",
    // 'wasm-unsafe-eval' lets the on-device screenshot reader (WebAssembly) run. It does not allow eval().
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${apiOrigin ? ' ' + apiOrigin : ''}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    'upgrade-insecure-requests',
  ].join('; ')
  return {
    name: 'inject-csp',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<!--CSP-->',
        `<meta http-equiv="Content-Security-Policy" content="${policy}">`,
      )
    },
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  return {
    base: './',
    // The app was written against the `motion` library; a small local stand-in keeps the same API
    // at ~3 KB instead of 46 KB gzip (see src/lib/motion-lite.jsx).
    resolve: { alias: { 'motion/react': new URL('./src/lib/motion-lite.jsx', import.meta.url).pathname } },
    build: {
      sourcemap: false,
      // Writes the open-source license notices for every bundled package (MIT, etc.).
      license: { fileName: 'licenses/third-party.md' },
      target: 'es2022',
      chunkSizeWarningLimit: 700,
      rolldownOptions: {
        output: {
          advancedChunks: {
            groups: [
              { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            ],
          },
        },
      },
    },
    plugins: [
      react(),
      tailwindcss(),
      csp(env.VITE_API_URL),
      VitePWA({
        registerType: 'autoUpdate',
        injectRegister: 'script',
        includeAssets: ['icons/*.png', 'icons/*.svg'],
        manifest: {
          name: 'Money Leak Finder',
          short_name: 'Leak Finder',
          description: 'Find where your money slips away. Private budgeting that stays on your phone.',
          theme_color: '#0b0f14',
          background_color: '#0b0f14',
          display: 'standalone',
          orientation: 'portrait',
          start_url: './',
          scope: './',
          icons: [
            { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,png,svg,woff2}'],
          // The 3D chunk isn't precached (weak phones never load it); it's cached the first time it's used.
          // Not precached (only some people use them): the 3D chunk and the screenshot reader (~4 MB compressed).
          // Each is cached the first time it's used, so it then works offline.
          globIgnores: ['**/pipeScene-*.js', 'ocr/**', 'licenses/**'],
          runtimeCaching: [
            { urlPattern: /\/assets\/pipeScene-.*\.js$/, handler: 'CacheFirst', options: { cacheName: 'scene-3d', expiration: { maxEntries: 2 } } },
            { urlPattern: /\/ocr\/.*$/, handler: 'CacheFirst', options: { cacheName: 'reader-v7', expiration: { maxEntries: 8 } } },
          ],
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          navigateFallback: 'index.html',
          // Let the license files open as themselves, not the app.
          navigateFallbackDenylist: [/\/licenses\//],
          cleanupOutdatedCaches: true,
        },
      }),
    ],
  }
})
