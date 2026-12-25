// Builds the site into dist/. With --serve it also serves it with the headers of the service and
// builds again after each change. PORT names the port, 5173 by default.
import { readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';

const serve = process.argv.includes('--serve');
const out = new URL('dist/', import.meta.url).pathname;

// Goal G7 of the specification: what the start page loads, compressed, without the font.
const FIRST_LOAD_KB = 180;

const page = {
  name: 'page',
  setup(build) {
    build.onEnd(async ({ errors, metafile }) => {
      if (errors.length) return;
      const entries = Object.entries(metafile.outputs);
      const [main, { cssBundle }] = entries.find(
        ([, { entryPoint }]) => entryPoint === 'src/main.tsx',
      );
      const [mode] = entries.find(([, { entryPoint }]) => entryPoint === 'src/mode.ts');
      const name = (path) => path.replace('dist/', '');
      const html = (await readFile('src/index.html', 'utf8'))
        .replace('%mode%', name(mode))
        .replace('%style%', name(cssBundle))
        .replace('%main%', name(main));
      await writeFile(join(out, 'index.html'), html);

      const first = new Set([main, mode, cssBundle]);
      for (const path of first) {
        for (const { path: next, kind } of metafile.outputs[path].imports) {
          if (kind === 'import-statement') first.add(next);
        }
      }
      let bytes = gzipSync(html).length;
      for (const path of first) bytes += gzipSync(await readFile(path)).length;
      const size = Math.round(bytes / 1024);
      console.log(`First load: ${size} of ${FIRST_LOAD_KB} kB compressed, without the font`);
      if (size > FIRST_LOAD_KB && !serve) process.exitCode = 1;
    });
  },
};

const options = {
  entryPoints: ['src/main.tsx', 'src/mode.ts'],
  outdir: 'dist',
  absWorkingDir: new URL('.', import.meta.url).pathname,
  bundle: true,
  splitting: true,
  format: 'esm',
  target: ['chrome128', 'firefox128', 'safari18'],
  jsx: 'automatic',
  minify: true,
  metafile: true,
  sourcemap: serve ? 'linked' : false,
  entryNames: '[name]-[hash]',
  chunkNames: 'part-[hash]',
  assetNames: '[name]-[hash]',
  loader: { '.woff2': 'file' },
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'none',
  logLevel: 'info',
  plugins: [page],
};

process.chdir(options.absWorkingDir);
await rm(out, { recursive: true, force: true });

if (serve) {
  await (await esbuild.context(options)).watch();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.woff2': 'font/woff2',
    '.map': 'application/json',
  };
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "font-src 'self'",
    "img-src 'self' blob: data:",
    "connect-src 'self'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  const port = Number(process.env.PORT ?? 5173);
  createServer(async (request, response) => {
    const path = normalize(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = path === '/' ? 'index.html' : path;
    try {
      const body = await readFile(join(out, file));
      response.writeHead(200, {
        'content-type': types[extname(file)] ?? 'application/octet-stream',
        'content-security-policy': policy,
        'referrer-policy': 'no-referrer',
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(port, '0.0.0.0', () => console.log(`SoulPanel draft: http://localhost:${port}/`));
} else {
  await esbuild.build(options);
}
