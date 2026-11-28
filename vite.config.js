import fs from 'node:fs'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// Strict Content-Security-Policy for the packaged app only (the dev server
// needs inline scripts for hot reload). The only outside address the app
// may talk to is the store's sync API on alankritha.in.
// 'wasm-unsafe-eval' lets the barcode reader and OCR (WebAssembly) run; it
// doesn't allow JavaScript eval. Workers may only load the app's own files.
const CSP =
  "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' https://alankritha.in https://www.alankritha.in"

const cspPlugin = {
  name: 'stitchbook-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
  },
}

// Copies the OCR engine (Tesseract worker, WebAssembly core and English
// data) into public/ocr so it ships inside the app and works offline.
// public/ocr is git-ignored; it's rebuilt from node_modules on every run.
const OCR_FILES = [
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
]
const ocrAssetsPlugin = {
  name: 'stitchbook-ocr-assets',
  configResolved(config) {
    const out = path.join(config.root, 'public', 'ocr')
    fs.mkdirSync(out, { recursive: true })
    for (const [from, to] of OCR_FILES) {
      const src = path.join(config.root, 'node_modules', from)
      const dest = path.join(out, to)
      const stale = !fs.existsSync(dest) || fs.statSync(dest).size !== fs.statSync(src).size
      if (stale) fs.copyFileSync(src, dest)
    }
  },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), cspPlugin, ocrAssetsPlugin],
  base: './',
  build: {
    chunkSizeWarningLimit: 1500,
  },
})
