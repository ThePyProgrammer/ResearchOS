import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'

const local = path => fileURLToPath(new URL(path, import.meta.url))

export default defineConfig({
  root: local('./extension'),
  base: './',
  plugins: [react()],
  build: {
    outDir: local('./extension/dist'),
    emptyOutDir: true,
    rollupOptions: {
      input: {
        popup: local('./extension/popup.html'),
        background: local('./src/extension/background.js'),
      },
      output: {
        entryFileNames: chunk => chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js',
      },
    },
  },
})
