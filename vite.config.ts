import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false,
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,json,wasm}'],
        globIgnores: ['ort/**', 'models/**'], // AI runtime and models: fetched on first use, cached by the service worker
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024
      },
      includeAssets: ['icons/*.svg', 'icons/*.png', 'fonts/*.woff2'],
      manifest: {
        name: 'UnWired',
        short_name: 'UnWired',
        description: 'Edit anywhere. No strings attached.',
        start_url: './',
        scope: './',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#0B0B0F',
        theme_color: '#0B0B0F',
        lang: 'hu',
        icons: [
          { src: 'icons/icon-v3-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-v3-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/icon-v3-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ],
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'media', accept: ['image/*'] }] }
        }
      },
    })
  ],
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['libraw-wasm'] },
  assetsInclude: ['**/*.wasm'],
  build: { target: 'es2022', sourcemap: false },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] }
});
