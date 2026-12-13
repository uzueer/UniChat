import { defineConfig } from 'vite';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        auth: resolve(__dirname, 'auth.html'),
        randomChat: resolve(__dirname, 'random-chat.html'),
        community: resolve(__dirname, 'community.html'),
        dashboard: resolve(__dirname, 'dashboard.html'),
        spaces: resolve(__dirname, 'spaces.html'),
      },
    },
  },
});
