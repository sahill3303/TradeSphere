import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'

const BUILD_VERSION = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 7)}`;

function versionManifestPlugin() {
  const payload = JSON.stringify({
    version: BUILD_VERSION,
    builtAt: new Date().toISOString(),
  }, null, 2);

  const serveVersion = (server) => {
    server.middlewares.use('/version.json', (_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.end(payload);
    });
  };

  return {
    name: 'tradesphere-version-manifest',
    configureServer: serveVersion,
    configurePreviewServer: serveVersion,
    writeBundle(options) {
      const outDir = options?.dir || path.resolve(process.cwd(), 'dist');
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, 'version.json'), payload, 'utf-8');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  define: {
    __APP_BUILD_VERSION__: JSON.stringify(BUILD_VERSION),
  },
  plugins: [react(), versionManifestPlugin()],
})
