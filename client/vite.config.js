import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const BUILD_VERSION = `${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}-${Math.random().toString(36).slice(2, 7)}`;

function readBuildHighlights() {
  let title = "What's New in TradeSphere";
  let highlights = [];
  try {
    const changelogPath = path.resolve(process.cwd(), 'changelog.json');
    if (fs.existsSync(changelogPath)) {
      const parsed = JSON.parse(fs.readFileSync(changelogPath, 'utf-8'));
      if (parsed?.title) title = String(parsed.title);
      if (Array.isArray(parsed?.highlights)) {
        highlights = parsed.highlights.filter(Boolean).slice(0, 6);
      }
    }
  } catch {
    // Fallback to git log below
  }

  if (highlights.length === 0) {
    try {
      const log = execSync('git log -n 4 --pretty=format:%s', { encoding: 'utf-8' });
      highlights = log.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 4);
    } catch {
      highlights = ['Performance improvements and bug fixes.'];
    }
  }
  return { title, highlights };
}

const RELEASE_NOTES = readBuildHighlights();

function versionManifestPlugin() {
  const payload = JSON.stringify({
    version: BUILD_VERSION,
    builtAt: new Date().toISOString(),
    title: RELEASE_NOTES.title,
    highlights: RELEASE_NOTES.highlights,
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
    __APP_RELEASE_NOTES__: JSON.stringify(RELEASE_NOTES),
  },
  plugins: [react(), versionManifestPlugin()],
})
