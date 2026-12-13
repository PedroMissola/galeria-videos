import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig } from 'vite';

const rootDir = import.meta.dirname || process.cwd();

export default defineConfig(() => {
  return {
    root: path.resolve(rootDir, 'frontend'),
    envDir: rootDir,
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(rootDir, 'frontend'),
      },
    },
    build: {
      outDir: path.resolve(rootDir, 'dist/frontend'),
      emptyOutDir: true,
    },
    server: {
      port: 3000,
      host: '0.0.0.0',
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
      proxy: {
        '/api': {
          target: 'http://localhost:8080',
          changeOrigin: true,
          xfwd: true,
        },
      },
    },
  };
});
