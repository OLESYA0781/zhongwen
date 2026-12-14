import { defineConfig } from 'vite'
export default defineConfig(({ mode }) => ({
  base: mode === 'pages' ? '/zhongwen/' : '/',
  server: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: ['.preview.chatgpt.site'] },
  preview: { host: '0.0.0.0', port: 3000, strictPort: true, allowedHosts: ['.preview.chatgpt.site'] },
}))
