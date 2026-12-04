import { defineConfig } from 'vite';

// contract-web-dist-bundle: the build writes web/dist with index.html at its root and relative
// asset paths, so the CDK stack can serve the folder from any path.
// No source maps by default, and no envPrefix change (SEC-WF-09).
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
  },
});
