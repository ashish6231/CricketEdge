import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_')
  const defaultApi = mode === 'production' ? 'https://api.cricedge.in' : 'http://localhost:5000'
  return {
    define: env.VITE_API_URL === undefined
      ? { 'import.meta.env.VITE_API_URL': JSON.stringify(defaultApi) }
      : {},
    plugins: [
      react(),
      tailwindcss(),
    ],
    server: {
      port: 3000,
      fs: {
        allow: ['..'],
      },
      proxy: {
        '/api': {
          target: 'http://localhost:5000',
          changeOrigin: true,
        }
      }
    }
  }
})
