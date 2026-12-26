// Builds the site into dist/. With --demo it builds the demo instead, into dist-demo/: the same site
// with a made-up game server in the page. With --serve it serves the demo with the headers of the
// service and builds again after each change; PORT names the port, 5173 by default.
import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';
import { gzipSync } from 'node:zlib';
import * as esbuild from 'esbuild';
import { headersOf } from './src/demo/serving.ts';

const serve = process.argv.includes('--serve');
const demo = serve || process.argv.includes('--demo');
const folder = demo ? 'dist-demo' : 'dist';
const root = new URL('.', import.meta.url).pathname;
const out = new URL(`${folder}/`, import.meta.url).pathname;
const entry = demo ? 'src/demo/main.tsx' : 'src/main.ts';
/** All building blocks with their states, a page of its own in the demo. */
const CATALOG = 'src/demo/catalog/main.tsx';
/** The page about privacy has its styles, and a script that only chooses the language. */
const PRIVACY = 'src/style/privacy.css';
const PRIVACY_LANGUAGE = 'src/privacy.ts';
/** The page for a password, which the service shows if it has one. */
const PASSWORD = 'src/style/password.css';
const PASSWORD_PAGE = 'src/password.ts';
const { version } = JSON.parse(await readFile(new URL('package.json', import.meta.url), 'utf8'));

// Goal G7 of the specification: what is loaded until the start page, and the part of it that goal G1
// waits for.
const START_KB = 180;
const CODE_KB = 95;

const page = {
  name: 'page',
  setup(build) {
    build.onEnd(async ({ errors, metafile }) => {
      if (errors.length) return;
      const entries = Object.entries(metafile.outputs);
      const [main, { cssBundle }] = entries.find(([, { entryPoint }]) => entryPoint === entry);
      const [mode] = entries.find(([, { entryPoint }]) => entryPoint === 'src/mode.ts');
      const name = (path) => path.replace(`${folder}/`, '');
      const outputOf = (source) =>
        entries.find(
          ([path, { entryPoint }]) => entryPoint === source && path.endsWith('.js'),
        )?.[0];
      /** Files and everything they cannot do without. */
      const whole = (...paths) => {
        const all = new Set(paths.filter(Boolean));
        for (const path of all) {
          for (const { path: next, kind } of metafile.outputs[path].imports) {
            if (kind === 'import-statement') all.add(next);
          }
        }
        return [...all];
      };
      // The demo has everything in one.
      const [inside = ''] =
        entries.find(([, { entryPoint }]) => entryPoint === 'src/style/site.css') ?? [];
      const [more = ''] =
        entries.find(([, { entryPoint }]) => entryPoint === 'src/style/more.css') ?? [];
      // In the order in which they are needed: the connection does not wait for what draws.
      const first = [
        ...new Set([mode, cssBundle, ...whole(main), ...whole(outputOf('src/draw.tsx'))]),
      ];
      const start = new Set([...first, ...whole(outputOf('src/inside.tsx'), inside)]);
      // Known at once, they come side by side instead of after the file that names them.
      const parts = first
        .filter((path) => path.endsWith('.js') && path !== main && path !== mode)
        .map((path) => `<link rel="modulepreload" href="./${name(path)}" />`);
      const html = (await readFile('src/index.html', 'utf8'))
        .replace('%mode%', name(mode))
        .replace('%inside%', name(inside))
        .replace('%more%', more && `./${name(more)}`)
        .replace('%style%', name(cssBundle))
        .replace('%main%', name(main))
        .replace('%parts%', parts.join('\n    '));
      await writeFile(join(out, 'index.html'), html);

      const built = (source) => name(entries.find(([, one]) => one.entryPoint === source)[0]);
      for (const [file, style] of [
        ['privacy.html', PRIVACY],
        ['password.html', PASSWORD],
      ]) {
        const text = (await readFile(`src/${file}`, 'utf8'))
          .replace('%mode%', name(mode))
          .replace('%language%', built(PRIVACY_LANGUAGE))
          .replace('%password%', built(PASSWORD_PAGE))
          .replace('%style%', built(style));
        await writeFile(join(out, file), text);
      }

      if (demo) {
        const [catalog] = entries.find(([, { entryPoint }]) => entryPoint === CATALOG);
        const { cssBundle: own } = metafile.outputs[catalog];
        const other = html.replace(name(main), name(catalog)).replace(name(cssBundle), name(own));
        await writeFile(join(out, 'catalog.html'), other);
        return;
      }
      let isTooMuch = false;
      const weigh = async (what, paths, most) => {
        let bytes = gzipSync(html).length;
        for (const path of paths) bytes += gzipSync(await readFile(path)).length;
        const size = Math.round(bytes / 1024);
        console.log(`${what}: ${size} of ${most} kB compressed, without the font`);
        isTooMuch ||= size > most;
      };
      await weigh('Until the code', first, CODE_KB);
      await weigh('Until the start page', start, START_KB);
      if (isTooMuch) process.exitCode = 1;
    });
  },
};

/**
 * `more.css` comes after `site.css`. What a component of the theme brings along that is there
 * already must not come again, or it would count more than what `site.css` says behind it.
 */
const once = {
  name: 'once',
  async setup(build) {
    const there = new Set();
    const collect = async (file) => {
      if (there.has(file)) return;
      there.add(file);
      const { resolve } = createRequire(file);
      for (const [, path] of (await readFile(file, 'utf8')).matchAll(/@import '(.+?)'/g)) {
        await collect(path.startsWith('.') ? join(dirname(file), path) : resolve(path));
      }
    };
    await collect(join(root, 'src/style/door.css'));
    await collect(join(root, 'src/style/site.css'));
    // Pages of their own, where nothing is there yet.
    there.add(join(root, PRIVACY));
    there.add(join(root, PASSWORD));
    build.onResolve({ filter: /\.css$/ }, ({ kind, path, importer }) => {
      if (kind !== 'import-rule' || there.has(importer)) return undefined;
      const file = path.startsWith('.')
        ? join(dirname(importer), path)
        : createRequire(importer).resolve(path);
      return there.has(file) ? { path: file, namespace: 'there' } : undefined;
    });
    build.onLoad({ filter: /.*/, namespace: 'there' }, () => ({ contents: '', loader: 'css' }));
  },
};

/**
 * CodeMirror writes its styles into a `<style>`, which the strict policy of the site does not allow.
 * It has another way, which it only takes where there is no `<head>`.
 */
const strict = {
  name: 'strict',
  setup(build) {
    build.onLoad({ filter: /style-mod\/src\/style-mod\.js$/ }, async ({ path }) => {
      const code = await readFile(path, 'utf8');
      const contents = code.replace('if (!root.head && root.adopted', 'if (root.adopted');
      if (contents === code) throw new Error('style-mod is different: look at this again');
      return { contents };
    });
  },
};

/**
 * The languages besides English: one file each in `lang/`, where `@name` is what they are called and
 * `@theme` what the theme calls them. One without `@read` was not read by anybody who speaks it, and
 * only the demo has it.
 */
const languages = {
  name: 'languages',
  setup(build) {
    const folder = new URL('lang/', import.meta.url).pathname;
    build.onResolve({ filter: /^languages$/ }, () => ({
      path: 'languages',
      namespace: 'languages',
    }));
    build.onLoad({ filter: /.*/, namespace: 'languages' }, async () => {
      const files = (await readdir(folder)).filter((name) => name.endsWith('.json')).toSorted();
      const all = [];
      for (const file of files) {
        const {
          '@name': name,
          '@theme': theme,
          '@read': read,
        } = JSON.parse(await readFile(join(folder, file), 'utf8'));
        if (!read && !demo) continue;
        const provider = `import('@slop2gether/react/languages/${theme}-provider')`;
        all.push(`{
          locale: ${JSON.stringify(file.replace('.json', ''))},
          name: ${JSON.stringify(name)},
          load: async () => {
            const [texts, theme] = await Promise.all([import('./${file}'), ${provider}]);
            return [texts.default, Object.values(theme)[0]];
          },
        }`);
      }
      const watchFiles = files.map((file) => join(folder, file));
      return { contents: `export const languages = [${all}];`, resolveDir: folder, watchFiles };
    });
  },
};

const options = {
  entryPoints: {
    main: entry,
    mode: 'src/mode.ts',
    privacy: PRIVACY,
    'privacy-language': PRIVACY_LANGUAGE,
    password: PASSWORD,
    'password-page': PASSWORD_PAGE,
    ...(demo && { catalog: CATALOG }),
    ...(!demo && { inside: 'src/style/site.css', more: 'src/style/more.css' }),
  },
  outdir: folder,
  absWorkingDir: root,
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
  define: { 'process.env.NODE_ENV': '"production"', SITE_VERSION: JSON.stringify(version) },
  legalComments: 'none',
  logLevel: 'info',
  plugins: [languages, once, strict, page],
};

process.chdir(options.absWorkingDir);
await rm(out, { recursive: true, force: true });

if (serve) {
  await (await esbuild.context(options)).watch();
  const port = Number(process.env.PORT ?? 5173);
  createServer(async (request, response) => {
    const path = normalize(new URL(request.url ?? '/', 'http://localhost').pathname);
    const file = path === '/' ? 'index.html' : path;
    try {
      const body = await readFile(join(out, file));
      response.writeHead(200, { ...headersOf(file), 'cache-control': 'no-store' });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  }).listen(port, '0.0.0.0', () => console.log(`SoulPanel demo: http://localhost:${port}/`));
} else {
  await esbuild.build(options);
}
