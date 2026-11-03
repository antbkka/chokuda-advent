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
    build: { rollupOptions: { output: { manualChunks(id) {
      if (id.includes('/node_modules/recharts/')) return 'charts';
      if (id.includes('/node_modules/@dnd-kit/') || id.includes('/node_modules/react-hook-form/') || id.includes('/node_modules/zod/')) return 'admin-tools';
      if (id.includes('/node_modules/framer-motion/')) return 'motion';
    } } } },
  };
});
