import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/Dreypella-HQ/' : '/',
  plugins: [react()],
  server: {
    proxy: {
      '/api': {
        target: process.env.DREYPELLA_API_PROXY_TARGET || `http://127.0.0.1:${process.env.PORT || 8787}`,
        changeOrigin: false,
      },
    },
  },
  build: { cssMinify: false },
})
