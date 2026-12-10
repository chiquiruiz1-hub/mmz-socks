import fs from 'node:fs';
import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const siteConfig = JSON.parse(
  fs.readFileSync(new URL('./site.config.json', import.meta.url), 'utf8')
);
const siteUrl = String(siteConfig.siteUrl || '').trim().replace(/\/+$/, '');

const vercelConfig = JSON.parse(
  fs.readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')
);
const previewHeaders: Record<string, string> = {};
for (const entry of vercelConfig.headers?.[0]?.headers ?? []) {
  previewHeaders[entry.key] = entry.value;
}

function injectSiteUrl(): Plugin {
  return {
    name: 'inject-site-url',
    transformIndexHtml(html) {
      return html.replace(/__SITE_URL__/g, siteUrl);
    }
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), injectSiteUrl()],
  server: {
    port: 5173,
    host: true
  },
  preview: {
    headers: previewHeaders
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: isSsrBuild
      ? undefined
      : {
          output: {
            manualChunks: {
              'three-vendor': ['three'],
              'react-vendor': ['react', 'react-dom']
            }
          }
        }
  }
}));
