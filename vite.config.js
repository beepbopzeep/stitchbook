import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Strict Content-Security-Policy for the packaged app only (the dev server
// needs inline scripts for hot reload). The only outside address the app
// may talk to is the Stitchbook cloud API (Cloudflare Workers).
const CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self'; connect-src 'self' https://*.workers.dev https://api.alankritha.in"

const cspPlugin = {
  name: 'stitchbook-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin],
  base: './',
  build: {
    chunkSizeWarningLimit: 1500,
  },
})
