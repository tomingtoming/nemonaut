// Builds the delivered site: src/ → dist/ (dist is output only, never edited or committed).
// JS and static files are copied byte for byte; .ts files are transformed one by one (no bundling,
// import paths stay as written, e.g. './celestial.js'; every import is kept, as
// verbatimModuleSyntax asks, so an import kept only for its side effects still runs).
// The module workers are then bundled in place from the transformed modules: an import map does
// not apply inside a worker, so they cannot share the page's 'three' specifier or its modules.
// dist/build-id.js is generated: the short commit of HEAD (`dev` without git), read by src/metrics.ts.
// Usage: node tools/build.mjs [--quiet]
import {build, transform} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {readdir, readFile, writeFile, mkdir, rm, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'src'),
  OUT = path.join(root, 'dist');
export const WORKERS = ['takeoff-forecast-worker.js', 'landing-plan-worker.js', 'shot-worker.js'];
// Page modules imported only on request (the `?perf` readout): left out of the preload list, so a page
// without the flag does not fetch them.
export const ON_REQUEST = [
  'perf-overlay.js',
  'perf-stats.js',
  'perf-course.js',
  'perf-stops.js',
  'perf-links.js',
  // Of tools/part-pictures.mjs alone.
  'part-studio.js'
];
export const BUILD_ID_FILE = 'build-id.js';
/** Short commit of HEAD, or `dev` when git or the repository is not available. */
export function buildId() {
  try {
    const id = execFileSync('git', ['rev-parse', '--short=7', 'HEAD'], {
      cwd: root,
      stdio: ['ignore', 'pipe', 'ignore']
    })
      .toString()
      .trim();
    return /^[0-9a-f]{7,16}$/.test(id) ? id : 'dev';
  } catch {
    return 'dev';
  }
}
export const buildIdModule = id => `export const BUILD_ID = ${JSON.stringify(id)};\n`;
const isDeclaration = f => /\.d\.m?ts$/.test(f);
/** esbuild options for one .ts module; `rel` is its path below src/. */
export const transformOptions = rel => ({
  loader: 'ts',
  format: 'esm',
  target: 'es2022',
  charset: 'utf8',
  sourcefile: rel,
  tsconfigRaw: {compilerOptions: {verbatimModuleSyntax: true}}
});

const MODULE_LIST = '<script id="bootModules" type="application/json">[]</script>';
/**
 * index.html with the list of page modules for the loading screen: their number, and their paths, which
 * its inline script turns into modulepreload links once the screen has painted (in the markup itself
 * they held the first paint back by seconds on a slow device).
 */
export function preloadModules(html, modules) {
  return html
    .replace(MODULE_LIST, MODULE_LIST.replace('[]', JSON.stringify(modules).replaceAll('<', '\\u003c')))
    .replace(/(<div id="boot"[^>]*data-modules=")\d+(")/, `$1${modules.length}$2`);
}

async function* walk(dir) {
  for (const e of await readdir(dir, {withFileTypes: true})) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else yield p;
  }
}

export async function buildSite({quiet = false} = {}) {
  const started = performance.now();
  await rm(OUT, {recursive: true, force: true});
  let copied = 0,
    transformed = 0;
  for await (const file of walk(SRC)) {
    const rel = path.relative(SRC, file);
    if (isDeclaration(rel)) continue;
    if (rel.endsWith('.ts')) {
      const target = path.join(OUT, rel.slice(0, -3) + '.js');
      await mkdir(path.dirname(target), {recursive: true});
      const {code} = await transform(await readFile(file, 'utf8'), transformOptions(rel));
      await writeFile(target, code);
      transformed++;
    } else {
      const target = path.join(OUT, rel);
      await mkdir(path.dirname(target), {recursive: true});
      await copyFile(file, target);
      copied++;
    }
  }
  await writeFile(path.join(OUT, BUILD_ID_FILE), buildIdModule(buildId()));
  // index.html: the page modules are listed for the loading screen, which announces them all at once
  // (the browser otherwise discovers the ~290 modules one import level at a time).
  const modules = [];
  for await (const file of walk(OUT)) {
    const rel = path.relative(OUT, file).replaceAll('\\', '/');
    if (
      rel.endsWith('.js') &&
      !WORKERS.includes(rel) &&
      !ON_REQUEST.includes(rel) &&
      (!rel.includes('/') || /^vendor\/three\/|^vendor\/addons\//.test(rel))
    )
      modules.push(rel);
  }
  modules.sort();
  const page = path.join(OUT, 'index.html'),
    html = await readFile(page, 'utf8');
  await writeFile(page, preloadModules(html, modules));
  await build({
    absWorkingDir: OUT,
    entryPoints: WORKERS,
    outdir: '.',
    allowOverwrite: true,
    bundle: true,
    format: 'esm',
    platform: 'browser',
    target: 'es2022',
    charset: 'utf8',
    legalComments: 'inline',
    logLevel: 'silent',
    plugins: [
      {
        name: 'vendored-three',
        setup(b) {
          b.onResolve({filter: /^three$/}, () => ({path: './vendor/three/three.module.js', external: true}));
        }
      }
    ]
  });
  if (!quiet)
    console.log(
      `built dist: ${copied} copied, ${transformed} transformed, ${WORKERS.length} worker bundles, ${Math.round(performance.now() - started)} ms`
    );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
  await buildSite({quiet: process.argv.includes('--quiet')});
