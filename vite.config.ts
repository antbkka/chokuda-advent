import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiPort = Number(process.env.API_PORT || env.API_PORT || 3001);
  return {
    plugins: [react()],
    server: {
      proxy: { '/api': `http://127.0.0.1:${apiPort}`, '/uploads': `http://127.0.0.1:${apiPort}` },
      allowedHosts: ['.trycloudflare.com'],
    },
    build: {
      chunkSizeWarningLimit: 16,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (!id.includes('/node_modules/')) return;
            if (
              id.includes('/node_modules/react/') ||
              id.includes('/node_modules/react-dom/') ||
              id.includes('/node_modules/scheduler/')
            ) return 'react-core';
            if (id.includes('/node_modules/react-router/') || id.includes('/node_modules/react-router-dom/') || id.includes('/node_modules/@remix-run/')) return 'router';
            if (id.includes('/node_modules/@telegram-apps/')) return 'telegram-sdk';
            if (id.includes('/node_modules/date-fns/')) return 'date-utils';
            if (id.includes('/node_modules/lucide-react/')) return 'icons';
            if (id.includes('/node_modules/recharts/')) return 'charts';
            if (id.includes('/node_modules/@dnd-kit/') || id.includes('/node_modules/zod/')) return 'admin-tools';
            if (id.includes('/node_modules/framer-motion/')) return 'motion';
          },
        },
      },
    },
  };
});
