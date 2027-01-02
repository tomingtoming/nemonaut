// Builds the delivered site: src/ → dist/ (dist is output only, never edited or committed).
// Static files are copied byte for byte; .ts files are transformed one by one (import paths stay as written, e.g.
// './celestial.js'; every import is kept, as verbatimModuleSyntax asks, so an import kept only for its side effects
// still runs). These single modules are what the tests and the tools read.
// The page itself loads one file, nemonaut-<hash>.js, that holds all of them with three.js: of some eight hundred single
// files now and then one stayed away for half a minute, and no game starts without the last. The name changes with the
// content, so a browser may keep it (src/_headers). index.html fetches it with the two style sheets and starts it.
// What is imported into the running page (the tools, `?perf`) has to meet the game's own modules, not a second copy: the
// import map of the page sends every path to m/, where each module that is in the one file is a list of names taken from it.
// The module workers are bundled in place from the transformed modules: an import map does not apply inside a worker.
// The models are served packed (gzip) beside the plain ones, each under a name that holds its content: packed/<name>-<hash>.glb.gz.
// The host packs text and programs by itself, models it sends as they are, three times the size. dist/model-files.js, generated,
// says which packed file stands for which model (src/model-fetch.ts).
// dist/build-id.js is generated: the short commit of HEAD (`dev` without git), read by src/metrics.ts.
// Usage: node tools/build.mjs [--quiet]
import {build, transform} from 'esbuild';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readdir, readFile, writeFile, mkdir, rm, copyFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(root, 'src'),
  OUT = path.join(root, 'dist');
export const WORKERS = ['takeoff-forecast-worker.js', 'landing-plan-worker.js', 'shot-worker.js'];
// Page modules imported only on request (the `?perf` readout): left out of the one file.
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
export const MODEL_FILES_FILE = 'model-files.js';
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

/** The style sheets, each with the id of the style element of index.html that takes it. */
const STYLES = [
  ['style.css', 'mainStyle'],
  ['flow.css', 'flowStyle']
];
const FILE_LIST = '<script id="bootFiles" type="application/json">[]</script>',
  IMPORT_MAP = /<script type="importmap">.*?<\/script>/;
const THREE = 'vendor/three/three.module.js',
  ADDONS = 'vendor/addons/';
const hashed = (name, bytes) =>
  name.replace(/(?=\.\w+$)/, '-' + createHash('sha256').update(bytes).digest('hex').slice(0, 10));
/**
 * index.html with the files it starts from (`[name, bytes, id of its style element]`, for its inline script), and with the
 * import map that leads every module path to m/, but for the program itself.
 */
export function startPage(html, files, game) {
  const imports = {
    three: './m/' + THREE,
    'three/addons/': './m/' + ADDONS,
    './': './m/',
    './m/': './m/',
    ['./' + game]: './' + game
  };
  return html
    .replace(IMPORT_MAP, () => `<script type="importmap">${JSON.stringify({imports})}</script>`)
    .replace(FILE_LIST, () => FILE_LIST.replace('[]', JSON.stringify(files)));
}
const fromVendor = {
  name: 'vendored-three',
  setup(b) {
    b.onResolve({filter: /^three$/}, () => ({path: path.join(OUT, THREE)}));
    b.onResolve({filter: /^three\/addons\//}, a => ({
      path: path.join(OUT, ADDONS, a.path.slice('three/addons/'.length))
    }));
  }
};
const toPage = {absWorkingDir: OUT, outdir: OUT, write: false, format: 'esm', logLevel: 'silent'};
/** Writes the one file of the page and m/; returns the name and the size of the file. `modules`: the paths of all page modules. */
async function bundlePage(modules) {
  const {metafile: read} = await build({
      ...toPage,
      entryPoints: modules,
      metafile: true
    }),
    names = new Map(Object.values(read.outputs).map(o => [o.entryPoint, o.exports])),
    bundle = {
      ...toPage,
      bundle: true,
      external: ON_REQUEST.map(name => './' + name),
      platform: 'browser',
      target: 'es2022',
      charset: 'utf8',
      legalComments: 'inline',
      minifyWhitespace: true,
      plugins: [fromVendor]
    },
    {metafile: reached} = await build({...bundle, entryPoints: ['app.js'], metafile: true}),
    held = modules.filter(name => Object.hasOwn(reached.inputs, name));
  // Every name of every module under a short one: nothing of a module is left out, and m/ can hand each on.
  let count = 0;
  const lists = new Map(
      held.map(name => [name, names.get(name).map(own => [own, 'x' + (count++).toString(36)])])
    ),
    from = list => list.map(([own, short]) => `${own} as ${short}`).join(', '),
    {outputFiles} = await build({
      ...bundle,
      stdin: {
        contents: [
          "import './app.js';",
          ...[...lists]
            .filter(([, l]) => l.length)
            .map(([name, l]) => `export {${from(l)}} from './${name}';`)
        ].join('\n'),
        resolveDir: OUT
      }
    }),
    code = outputFiles[0].contents,
    game = hashed('nemonaut.js', code);
  await writeFile(path.join(OUT, game), code);
  for (const name of modules) {
    const target = path.join(OUT, 'm', name),
      list = lists.get(name);
    await mkdir(path.dirname(target), {recursive: true});
    if (!list) await copyFile(path.join(OUT, name), target);
    else {
      const up = '../'.repeat(name.split('/').length);
      await writeFile(
        target,
        `export {${list.map(([own, short]) => `${short} as ${own}`).join(', ')}} from '${up}${game}';\n`
      );
    }
  }
  return [game, code.length];
}

const pack = promisify(gzip);
/** Writes packed/ and the module that names its files. */
async function packModels() {
  const found = [];
  for await (const file of walk(path.join(OUT, 'assets'))) if (file.endsWith('.glb')) found.push(file);
  await mkdir(path.join(OUT, 'packed'), {recursive: true});
  const names = await Promise.all(
    found.sort().map(async file => {
      const bytes = await readFile(file),
        name = 'packed/' + hashed(path.basename(file), bytes) + '.gz';
      await writeFile(path.join(OUT, name), await pack(bytes, {level: 9}));
      return [path.relative(OUT, file).replaceAll('\\', '/'), name];
    })
  );
  await writeFile(
    path.join(OUT, MODEL_FILES_FILE),
    `export const MODEL_FILES = ${JSON.stringify(Object.fromEntries(names))};\n`
  );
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
  await packModels();
  const modules = [];
  for await (const file of walk(OUT)) {
    const rel = path.relative(OUT, file).replaceAll('\\', '/');
    if (
      rel.endsWith('.js') &&
      !WORKERS.includes(rel) &&
      (!rel.includes('/') || /^vendor\/three\/|^vendor\/addons\//.test(rel))
    )
      modules.push(rel);
  }
  modules.sort();
  const files = [];
  for (const [name, element] of STYLES) {
    const bytes = await readFile(path.join(OUT, name)),
      served = hashed(name, bytes);
    await writeFile(path.join(OUT, served), bytes);
    files.push([served, bytes.length, element]);
  }
  const game = await bundlePage(modules),
    page = path.join(OUT, 'index.html');
  await writeFile(page, startPage(await readFile(page, 'utf8'), [...files, game], game[0]));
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
      `built dist: ${copied} copied, ${transformed} transformed, ${game[0]} (${Math.round(game[1] / 1024)} kB), ${WORKERS.length} worker bundles, ${Math.round(performance.now() - started)} ms`
    );
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]))
  await buildSite({quiet: process.argv.includes('--quiet')});
