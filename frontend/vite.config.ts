import vue from '@vitejs/plugin-vue'
import { readFileSync } from 'node:fs'
import { URL, fileURLToPath } from 'node:url'
import { defineConfig, loadEnv } from 'vite'

const appVersion = (
  process.env.BI_EDITOR_VERSION ?? readFileSync(new URL('../VERSION', import.meta.url), 'utf-8')
).trim()

// Entwicklung gegen eine echte Checkmk-Site:
//   frontend/.env.local  →  CMK_URL=https://monitoring.example/mysite
//                           CMK_USER=automation
//                           CMK_SECRET=...
// Der Vite-Dev-Server reicht /cmk-api/* an <CMK_URL>/check_mk/api/1.0/* weiter
// und setzt den Bearer-Header serverseitig — das Secret landet nie im Browser.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxy = env.CMK_URL
    ? {
        '/cmk-api': {
          target: env.CMK_URL,
          changeOrigin: true,
          secure: env.CMK_SSL_VERIFY !== 'false',
          rewrite: (p: string) => p.replace(/^\/cmk-api/, '/check_mk/api/1.0'),
          headers: { Authorization: `Bearer ${env.CMK_USER} ${env.CMK_SECRET}` }
        }
      }
    : undefined

  return {
    plugins: [vue()],
    // Relativ, damit das Bundle unter /<site>/check_mk/bi-editor/ genauso läuft wie lokal.
    base: './',
    define: {
      __APP_VERSION__: JSON.stringify(appVersion),
      __DEV_CMK_PROXY__: JSON.stringify(Boolean(env.CMK_URL))
    },
    resolve: {
      alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) }
    },
    server: { proxy },
    test: {
      environment: 'jsdom',
      include: ['src/**/*.test.ts']
    }
  }
})
