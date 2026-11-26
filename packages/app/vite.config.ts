import {defineConfig} from 'vite';
import preact from '@preact/preset-vite';

// Served by the relay at {BASE_PATH}/ (site and app are one page). In dev, /dsh/api is proxied to a local relay.
export default defineConfig({
  base: '/dsh/',
  plugins: [preact()],
  build: {outDir: '../../static/web', emptyOutDir: true, target: 'es2022'},
  server: {
    port: 5180,
    proxy: {'/dsh/api': {target: 'http://127.0.0.1:18930', ws: true, changeOrigin: false}},
  },
});
