import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const resolve_vendor = (path: string) =>
  fileURLToPath(new URL(`./vendor/xterm.js/${path}`, import.meta.url))

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  resolve: {
    alias: [
      { find: /^marked$/, replacement: fileURLToPath(new URL('./vendor/marked/marked.esm.js', import.meta.url)) },
      { find: /^dompurify$/, replacement: fileURLToPath(new URL('./vendor/dompurify/purify.es.mjs', import.meta.url)) },
      { find: /^highlight\.js$/, replacement: fileURLToPath(new URL('./vendor/highlight.js/highlight.esm.js', import.meta.url)) },
      { find: /^codemirror$/, replacement: fileURLToPath(new URL('./vendor/codemirror/codemirror.esm.js', import.meta.url)) },
      { find: /^jsonc-parser$/, replacement: fileURLToPath(new URL('./vendor/jsonc-parser/jsonc-parser.esm.js', import.meta.url)) },
      { find: /^@xterm\/xterm$/, replacement: resolve_vendor('src/browser/public/Terminal.ts') },
      { find: /^@xterm\/addon-fit$/, replacement: resolve_vendor('addons/addon-fit/src/FitAddon.ts') },
      { find: /^@xterm\/addon-search$/, replacement: resolve_vendor('addons/addon-search/src/SearchAddon.ts') },
      { find: /^@xterm\/addon-web-links$/, replacement: resolve_vendor('addons/addon-web-links/src/WebLinksAddon.ts') },
      { find: /^@xterm\/addon-webgl$/, replacement: resolve_vendor('addons/addon-webgl/src/WebglAddon.ts') },
      { find: /^(browser|common|vs)\/(.*)$/, replacement: resolve_vendor('src/$1/$2') },
    ],
  },
  esbuild: {
    tsconfigRaw: {
      compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false },
    },
  },
  build: { target: 'es2022' },
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
})
