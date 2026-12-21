import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

// In a browser (development) the app talks to the local backend through this proxy.
export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [react()],
  worker: { format: 'es' },
  server: {
    proxy: {
      '/media': process.env.FXH_API || 'http://127.0.0.1:5000',
      '/api': {
        target: process.env.FXH_API || 'http://127.0.0.1:5000',
        configure: (proxy) => proxy.on('proxyReq', (request) => request.removeHeader('origin')),
      },
    },
  },
});
