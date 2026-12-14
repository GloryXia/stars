import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

const packageDir = fileURLToPath(new URL('.', import.meta.url));
const adminHost = process.env.ADMIN_DEV_HOST ?? '127.0.0.1';
const adminPort = Number(process.env.ADMIN_DEV_PORT ?? 5178);
const apiTarget = process.env.ADMIN_API_PROXY_TARGET ?? 'http://127.0.0.1:3000';

/**
 * Dedicated Vite configuration for the admin console.
 * Builds as root '/' into dist-admin/ so it can be deployed on its own
 * randomized production subdomain without exposing /admin on the player domain.
 */
export default defineConfig({
  root: resolve(packageDir, 'admin'),
  plugins: [vue()],
  resolve: {
    alias: {
      '@admin-src': resolve(packageDir, 'src'),
    },
  },
  server: {
    host: adminHost,
    port: adminPort,
    strictPort: false,
    fs: {
      allow: [resolve(packageDir, '..', '..')],
    },
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
      '/health': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: adminHost,
    port: adminPort,
  },
  build: {
    outDir: resolve(packageDir, 'dist-admin'),
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/element-plus/') || id.includes('/node_modules/@element-plus/')) {
            return 'element-plus-vendor';
          }
          if (id.includes('/node_modules/vue/') || id.includes('/node_modules/@vue/')) return 'vue-vendor';
          return undefined;
        },
      },
    },
  },
});
