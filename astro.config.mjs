// @ts-check
import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import { passthroughImageService } from 'astro/config';
import node from '@astrojs/node';

import mdx from '@astrojs/mdx';

// https://astro.build/config
export default defineConfig({
  site: 'https://dashboard.trynexus.de',
  base: '/',
  trailingSlash: 'always',
  output: 'server',
  adapter: node({
    mode: 'standalone',
  }),
  build: {
    inlineStylesheets: 'always'
  },
  vite: {
    plugins: [tailwindcss()],
    build: {
      // Skripte nie ins HTML schreiben (Astro macht das sonst bei kleinen Skripten): Die Content-Security-Policy
      // erlaubt nur Skripte als Datei (nginx, siehe tests/e2e/support/csp.mjs). Für alles andere gilt Vites Standard.
      assetsInlineLimit: (filePath) => (filePath.endsWith('.js') ? false : undefined),
    },
  },
  integrations: [mdx()]
});
