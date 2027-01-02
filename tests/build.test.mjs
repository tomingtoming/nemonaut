import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, existsSync, statSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {build, transform} from 'esbuild';
// The module workers (WORKERS): an import map does not apply inside a worker, so each is bundled with its imports.
import {
  WORKERS,
  ON_REQUEST,
  transformOptions,
  BUILD_ID_FILE,
  MODEL_FILES_FILE,
  buildId,
  buildIdModule,
  startPage
} from '../tools/build.mjs';

// npm test builds dist first (pretest); these check that what is served is what src says.
const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const src = path.join(root, 'src'),
  dist = path.join(root, 'dist');
const walk = dir =>
  readdirSync(dir, {withFileTypes: true}).flatMap(e =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  );

/** What the built page starts from: [name, bytes, id of its style element]. */
const bootFiles = () =>
  JSON.parse(
    /<script id="bootFiles" type="application\/json">(\[[^<]*\])<\/script>/.exec(
      readFileSync(path.join(dist, 'index.html'), 'utf8')
    )[1]
  );
const pageModules = () =>
  walk(dist)
    .map(f => path.relative(dist, f))
    .filter(
      rel =>
        rel.endsWith('.js') &&
        !WORKERS.includes(rel) &&
        rel !== bootFiles().at(-1)[0] &&
        (!rel.includes('/') || /^vendor\/(three|addons)\//.test(rel))
    );

test('static files are delivered byte for byte, each .ts as the build transform of its source, declarations not at all', async () => {
  for (const file of walk(src)) {
    const rel = path.relative(src, file);
    if (/\.d\.m?ts$/.test(rel)) {
      assert.equal(existsSync(path.join(dist, rel)), false, rel + ' must not ship');
      continue;
    }
    if (rel.endsWith('.ts')) {
      const name = rel.slice(0, -3) + '.js';
      assert.ok(existsSync(path.join(dist, name)), rel + ' must be transformed');
      // The two workers are bundled over their transformed module afterwards.
      if (WORKERS.includes(name)) continue;
      const {code} = await transform(readFileSync(file, 'utf8'), transformOptions(rel));
      assert.equal(
        readFileSync(path.join(dist, name), 'utf8'),
        code,
        rel + ' differs in dist: run npm run build'
      );
      continue;
    }
    if (rel === 'index.html') {
      // The one file the build writes into: what the page starts from, and where modules are found.
      const files = bootFiles();
      assert.equal(
        readFileSync(path.join(dist, rel), 'utf8'),
        startPage(readFileSync(file, 'utf8'), files, files.at(-1)[0]),
        'index.html differs in dist beyond the files it starts from: run npm run build'
      );
      continue;
    }
    assert.ok(
      readFileSync(path.join(dist, rel)).equals(readFileSync(file)),
      rel + ' differs in dist: run npm run build'
    );
  }
});
test('every delivered .js comes from src, except the generated lists, the one file of the page and m/', async () => {
  const sources = new Set(walk(src).map(f => path.relative(src, f).replace(/\.ts$/, '.js')));
  const extra = walk(dist)
    .map(f => path.relative(dist, f))
    .filter(rel => rel.endsWith('.js') && !sources.has(rel) && !rel.startsWith('m' + path.sep));
  assert.deepEqual(extra.sort(), [BUILD_ID_FILE, MODEL_FILES_FILE, bootFiles().at(-1)[0]].sort());
  // Generated from the commit, so src holds its type only; the module is what the build writes for HEAD.
  assert.ok(existsSync(path.join(src, 'build-id.d.ts')));
  assert.ok(existsSync(path.join(src, 'model-files.d.ts')));
  assert.equal(existsSync(path.join(src, 'build-id.ts')), false);
  assert.equal(readFileSync(path.join(dist, BUILD_ID_FILE), 'utf8'), buildIdModule(buildId()));
  assert.match(buildId(), /^([0-9a-f]{7,16}|dev)$/);
  assert.equal(buildIdModule('dev'), 'export const BUILD_ID = "dev";\n');
  const {BUILD_ID} = await import('../dist/' + BUILD_ID_FILE);
  assert.equal(BUILD_ID, buildId());
});
test('each worker is one self-contained bundle built from its src module', () => {
  for (const name of WORKERS) {
    assert.ok(existsSync(path.join(src, name.slice(0, -3) + '.ts')), name + ' needs its source in src');
    assert.equal(existsSync(path.join(src, name)), false, name + ' is generated, not a source');
    assert.ok(statSync(path.join(dist, name)).size > 1000, name);
    const imports = [
      ...readFileSync(path.join(dist, name), 'utf8').matchAll(/^import\b.*?from\s*"([^"]+)"/gm)
    ];
    assert.ok(imports.length > 0, name + ' must import the vendored three.js');
    for (const [, specifier] of imports)
      assert.equal(specifier, './vendor/three/three.module.js', name + ' must not import ' + specifier);
  }
});
test('a delivered .ts module is plain ES module JS with its import paths as written', async () => {
  const source = readFileSync(path.join(src, 'surface-frame.ts'), 'utf8'),
    code = readFileSync(path.join(dist, 'surface-frame.js'), 'utf8');
  assert.match(source, /\): T\.Quaternion \{/, 'the source has type annotations to strip');
  // Parsing as JavaScript fails on any TypeScript syntax that was left in.
  await transform(code, {loader: 'js', format: 'esm'});
  const written = [...source.matchAll(/^import\s+(?!type\b)[^;]*?from\s+'([^']+)'/gm)].map(m => m[1]),
    delivered = [...code.matchAll(/^import\s[^;]*?from\s+"([^"]+)"/gm)].map(m => m[1]);
  assert.ok(written.some(s => s.startsWith('./') && s.endsWith('.js')));
  assert.deepEqual(delivered, written);
});
test('the page starts from three files named after their content, which a browser may keep', () => {
  const files = bootFiles();
  assert.deepEqual(
    files.map(([name, , element]) => [name.replace(/-[0-9a-f]{10}\./, '.'), element]),
    [
      ['style.css', 'mainStyle'],
      ['flow.css', 'flowStyle'],
      ['nemonaut.js', undefined]
    ]
  );
  const html = readFileSync(path.join(dist, 'index.html'), 'utf8'),
    kept = readFileSync(path.join(dist, '_headers'), 'utf8')
      .split('\n')
      .filter(line => line.startsWith('/') && line !== '/packed/*');
  assert.equal(kept.length, files.length);
  for (const [name, bytes, element] of files) {
    assert.equal(statSync(path.join(dist, name)).size, bytes, name);
    assert.equal(
      createHash('sha256')
        .update(readFileSync(path.join(dist, name)))
        .digest('hex')
        .slice(0, 10),
      /-([0-9a-f]{10})\./.exec(name)[1],
      name
    );
    if (element) {
      assert.ok(html.includes(`<style id="${element}"></style>`), element);
      assert.ok(
        readFileSync(path.join(dist, name)).equals(
          readFileSync(path.join(src, name.replace(/-[0-9a-f]{10}/, '')))
        )
      );
      // In a style element of the page an address is read from the page, as it was from the sheet beside it.
      assert.ok(!/@import/.test(readFileSync(path.join(dist, name), 'utf8')), name);
    }
    assert.ok(
      kept.some(line => line.endsWith('*') && ('/' + name).startsWith(line.slice(0, -1))),
      name + ' has no rule in _headers'
    );
  }
  // And only these: a file whose name stays the same from version to version must not be kept for a year.
  for (const line of kept)
    assert.deepEqual(
      readdirSync(dist).filter(name => ('/' + name).startsWith(line.slice(0, -1))).length,
      1,
      line
    );
});
test('every model is served packed too, under a name that holds its content', async () => {
  const {MODEL_FILES} = await import('../dist/' + MODEL_FILES_FILE),
    models = walk(path.join(dist, 'assets'))
      .filter(f => f.endsWith('.glb'))
      .map(f => path.relative(dist, f).replaceAll(path.sep, '/'));
  assert.ok(models.length > 300);
  assert.deepEqual(Object.keys(MODEL_FILES).sort(), models.sort());
  assert.deepEqual(
    Object.values(MODEL_FILES).sort(),
    readdirSync(path.join(dist, 'packed'))
      .map(name => 'packed/' + name)
      .sort()
  );
  for (const [model, packed] of Object.entries(MODEL_FILES)) {
    const bytes = readFileSync(path.join(dist, model)),
      hash = createHash('sha256').update(bytes).digest('hex').slice(0, 10);
    assert.equal(packed, `packed/${path.basename(model, '.glb')}-${hash}.glb.gz`);
    assert.ok(gunzipSync(readFileSync(path.join(dist, packed))).equals(bytes), model);
  }
  assert.match(
    readFileSync(path.join(dist, '_headers'), 'utf8'),
    /^\/packed\/\*\n {2}Cache-Control: .*immutable$/m
  );
});
test('m/ gives every page module once: of the one file where it is in there, by itself where it is not', async () => {
  const game = bootFiles().at(-1)[0],
    modules = pageModules(),
    apart = [];
  assert.ok(modules.length > 700);
  assert.deepEqual(
    walk(path.join(dist, 'm'))
      .map(f => path.relative(path.join(dist, 'm'), f))
      .sort(),
    [...modules].sort()
  );
  const {outputFiles, metafile} = await build({
      absWorkingDir: dist,
      entryPoints: [game, ...modules.flatMap(name => [name, 'm/' + name])],
      outdir: dist,
      write: false,
      format: 'esm',
      metafile: true
    }),
    names = new Map(Object.values(metafile.outputs).map(o => [o.entryPoint, o.exports.sort()])),
    given = new Set(names.get(game));
  assert.ok(outputFiles.length > modules.length);
  for (const name of modules) {
    const code = readFileSync(path.join(dist, 'm', name), 'utf8'),
      list = /^export \{(.*)\} from '([^']+)';\n$/.exec(code);
    if (!list) {
      assert.equal(code, readFileSync(path.join(dist, name), 'utf8'), name);
      apart.push(name);
      continue;
    }
    assert.equal(path.join('m', path.dirname(name), list[2]), game, name);
    assert.deepEqual(names.get('m/' + name), names.get(name), name);
    for (const pair of list[1].split(', ').filter(Boolean)) assert.ok(given.has(pair.split(' as ')[0]), name);
  }
  // Apart: what comes on request, and what no module of the page imports (the workers and the tools have it).
  for (const name of ON_REQUEST) assert.ok(apart.includes(name), name);
  assert.ok(apart.length < ON_REQUEST.length + 8, apart.join(' '));
  for (const name of ['app.js', 'app-state.js', 'vendor/three/three.module.js', BUILD_ID_FILE])
    assert.equal(apart.includes(name), false, name);
});
