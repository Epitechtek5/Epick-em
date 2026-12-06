import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig } from 'vitest/config'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    host: true,
    port: 5173,
    // /api/* -> api-public (sans le préfixe /api), comme le fait nginx en Docker.
    proxy: {
      '/api': {
        target: process.env.VITE_DEV_API_TARGET ?? 'http://localhost:8080',
        changeOrigin: true,
        ws: true,
        rewrite: (path) => path.replace(/^\/api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts', './src/test/websocket.ts'],
    css: false,
    // Les tests d'écran (user-event) dépassent parfois 5 s quand tous les fichiers tournent en
    // parallèle sur une machine chargée ; la marge évite les faux échecs sans masquer un blocage.
    testTimeout: 15_000,
  },
})
