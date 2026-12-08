import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * pdf.js data files (CMaps, standard fonts, wasm decoders, ICC profiles) at /pdfjs/: served from
 * node_modules in dev, copied into the build. The app never fetches them from a CDN.
 */
function pdfjsData(): Plugin {
  const src = path.dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')));
  const dirs = ['cmaps', 'standard_fonts', 'wasm', 'iccs'];
  let outDir = 'dist';
  return {
    name: 'pdfjs-data',
    configResolved(c) {
      outDir = path.resolve(c.root, c.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? '').split('?')[0] ?? '').replace(/^\/+/, '');
        const [dir] = rel.split('/');
        const file = path.resolve(src, rel);
        if (!dir || !dirs.includes(dir) || !file.startsWith(path.join(src, dir)) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return next();
        res.setHeader('Content-Type', file.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream');
        fs.createReadStream(file).pipe(res);
      });
    },
    writeBundle() {
      for (const d of dirs) fs.cpSync(path.join(src, d), path.join(outDir, 'pdfjs', d), { recursive: true });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), pdfjsData()],
  resolve: { alias: { '@': path.resolve(here, 'src') } },
  clearScreen: false,
  server: {
    port: 1460,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  build: { target: 'es2022', sourcemap: false, chunkSizeWarningLimit: 1500 },
});
