import { defineConfig } from 'vite';
import { resolve } from 'node:path';

export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        auth: resolve(__dirname, 'auth.html'),
        randomChat: resolve(__dirname, 'random-chat.html'),
        community: resolve(__dirname, 'community.html'),
      },
    },
  },
});
