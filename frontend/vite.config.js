import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const envDir = fileURLToPath(new URL('.', import.meta.url))
  const env = loadEnv(mode, envDir, 'VITE_')
  const defaultApi = mode === 'production' ? 'https://api.cricedge.in' : 'http://localhost:5001'
  const apiTarget = env.VITE_API_URL || defaultApi
  return {
    // Keep builds without local env files pointed at the public API.
    define: env.VITE_API_URL === undefined
      ? { 'import.meta.env.VITE_API_URL': JSON.stringify(defaultApi) }
      : {},
    // Keep the running dev optimizer separate from the build-time SSR loader.
    cacheDir: 'node_modules/.vite-dev',
    base: env.VITE_ASSET_BASE || '/',
    plugins: [
      react(),
      tailwindcss(),
    ],
    // Include dependencies used by lazy routes in the initial prebundle.
    optimizeDeps: {
      include: ['react', 'react-dom/client', 'react-router-dom', 'lucide-react', 'recharts', 'socket.io-client'],
    },
    server: {
      port: 3000,
      fs: {
        // Only the shared modules are browser inputs. The server root also
        // contains private session files and must stay outside the dev site.
        allow: [envDir, '../server/shared', '../server/utils'],
      },
      proxy: {
        '/api': {
          target: apiTarget,
          changeOrigin: true,
        },
        '/socket.io': {
          target: apiTarget,
          ws: true,
        }
      }
    }
  }
})
