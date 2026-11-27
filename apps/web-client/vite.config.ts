import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  server: {
    proxy: {
      '/api': 'http://127.0.0.1:3000',
      '/health': 'http://127.0.0.1:3000',
    },
  },
  build: {
    target: 'es2022',
    rollupOptions: {
      input: {
        game: 'index.html',
        replay: 'replay/index.html',
        admin: 'admin/index.html',
      },
    },
  },
});
