import { defineConfig } from 'vitest/config';
import { COMMON_HEADERS, DEV_CSP, PROD_CSP } from './security-headers.ts';

export default defineConfig({
  base: './',
  server: {
    host: '127.0.0.1',
    strictPort: true,
    port: 5173,
    headers: { ...COMMON_HEADERS, 'Content-Security-Policy': DEV_CSP },
  },
  preview: {
    host: '127.0.0.1',
    strictPort: true,
    port: 4173,
    headers: { ...COMMON_HEADERS, 'Content-Security-Policy': PROD_CSP },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    // Keep CSS out of JS so no inline <style> is needed under strict CSP.
    cssCodeSplit: false,
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
  },
  worker: { format: 'es' },
  plugins: [
    {
      // Embeds the production CSP as a <meta> fallback for hosts that cannot set headers.
      // (frame-ancestors is ignored in <meta>; the X-Frame-Options header covers that when headers exist.)
      name: 'zeropoint-csp-meta',
      apply: 'build',
      transformIndexHtml(html) {
        const metaCsp = PROD_CSP.split('; ')
          .filter((d) => !d.startsWith('frame-ancestors'))
          .join('; ');
        return html.replace(
          '<!--CSP-->',
          `<meta http-equiv="Content-Security-Policy" content="${metaCsp}">`,
        );
      },
    },
  ],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    testTimeout: 60_000,
  },
});
