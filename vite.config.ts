import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react()],
  build: { target: 'es2022', chunkSizeWarningLimit: 2700 },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/.forma/**', '**/test-results/**'] },
    watch: { ignored: ['**/.forma/**', '**/test-results/**'] },
  },
})
