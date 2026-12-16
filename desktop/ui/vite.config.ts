import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, normalizePath } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Serve the standalone Windows/Linux panel from the app origin in both modes.
const islandFile = resolve(import.meta.dirname, '../island-web/floating-island.html')
const islandEntry = normalizePath(resolve(import.meta.dirname, 'floating-island.html'))

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'floating-island',
      enforce: 'pre',
      resolveId(id) {
        if (normalizePath(id) === islandEntry) return islandEntry
      },
      load(id) {
        if (id !== islandEntry) return
        this.addWatchFile(islandFile)
        return readFileSync(islandFile, 'utf8')
      },
      configureServer(server) {
        server.middlewares.use('/floating-island.html', async (_req, res, next) => {
          try {
            const html = await server.transformIndexHtml('/floating-island.html', readFileSync(islandFile, 'utf8'))
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.end(html)
          } catch (error) {
            next(error)
          }
        })
      },
    },
  ],
  clearScreen: false,
  server: {
    port: 5200,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    rolldownOptions: { input: ['index.html', islandEntry] },
  },
})
