import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    // Same-origin API calls in development, so the session cookie just works.
    proxy: {
      '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:4000', changeOrigin: false },
    },
  },
})
