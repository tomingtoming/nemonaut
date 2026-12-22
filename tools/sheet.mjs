// Contact sheets and blind before/after pairs from screenshot directories (tools/shots.mjs,
// tools/ui-shots.mjs). Needs ImageMagick (`montage`, `identify`) on PATH; no other dependency.
//
//   node tools/sheet.mjs sheet <shots dir> --out=<file.png> [--cols=4] [--width=480] [--per=24] [--match=<regex>]
//     Labelled thumbnails of the directory's PNGs, in the order of its manifest.json when it has one (else
//     by name). More than --per pictures go to <file>-2.png, <file>-3.png, …
//
//   node tools/sheet.mjs pair <before dir> <after dir> --out=<dir> --key=<file.json> [--seed=<text>] [--match=<regex>]
//     For every scene both directories have, <out>/<scene>.png with the two pictures side by side, labelled
//     A (left) and B (right). Which of the two is the "before" is drawn per scene from the seed and written
//     to the key file only. The key must lie outside <out>: a critic given <out> cannot find it. The
//     pictures carry no metadata. Directories that hold sub-directories instead of PNGs (ui-shots' viewport
//     folders) are paired sub-directory by sub-directory.
import {execFileSync} from 'node:child_process';
import {createHash, randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync} from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2),
  [mode, ...dirs] = args.filter(a => !a.startsWith('--')),
  option = name => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3),
  match = option('match') ? new RegExp(option('match')) : null;
const usage = () => {
  console.error(
    'usage: node tools/sheet.mjs sheet <dir> --out=<file.png> [--cols=4] [--width=480] [--per=24] [--match=<regex>]\n' +
      '       node tools/sheet.mjs pair <before> <after> --out=<dir> --key=<file.json> [--seed=<text>] [--match=<regex>]'
  );
  process.exit(2);
};
const BACKGROUND = '#14181d';

/** Scene names (PNG files without the extension) of a directory, in manifest order when there is one. */
function scenes(dir) {
  const names = readdirSync(dir)
    .filter(f => f.endsWith('.png'))
    .map(f => f.slice(0, -4))
    .filter(n => !match || match.test(n))
    .sort();
  const manifest = path.join(dir, 'manifest.json');
  if (!existsSync(manifest)) return names;
  const order = (JSON.parse(readFileSync(manifest, 'utf8')).scenes ?? []).map(s => s.name);
  const rank = n => (order.includes(n) ? order.indexOf(n) : order.length);
  return names.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
const subdirectories = dir =>
  readdirSync(dir)
    .filter(f => statSync(path.join(dir, f)).isDirectory())
    .sort();
const montage = list => execFileSync('montage', list, {stdio: ['ignore', 'inherit', 'inherit']});

function sheet(dir, out) {
  const cols = Number(option('cols') ?? 4),
    width = Number(option('width') ?? 480),
    per = Number(option('per') ?? 24),
    names = scenes(dir);
  if (!names.length) throw Error('no PNG in ' + dir);
  // Cells take the shape of the first picture (a directory holds one viewport).
  const [w, h] = execFileSync('identify', ['-format', '%w %h', path.join(dir, names[0] + '.png')])
      .toString()
      .split(' ')
      .map(Number),
    height = Math.round((width * h) / w);
  mkdirSync(path.dirname(out), {recursive: true});
  const written = [];
  for (let i = 0; i < names.length; i += per) {
    const file = i ? out.replace(/(\.png)?$/, `-${i / per + 1}.png`) : out;
    montage([
      ...names.slice(i, i + per).flatMap(n => ['-label', n, path.join(dir, n + '.png')]),
      '-tile',
      cols + 'x',
      '-geometry',
      `${width}x${height}>+6+6`,
      '-background',
      BACKGROUND,
      '-fill',
      '#e6edf3',
      '-pointsize',
      '15',
      '-depth',
      '8',
      '-strip',
      file
    ]);
    written.push(file);
  }
  console.log(`${names.length} pictures → ${written.join(', ')}`);
}

/** 0 or 1 for a scene, from the seed alone: the same seed gives the same sides whatever else is paired. */
const coin = (seed, scene) => createHash('sha256').update(`${seed}\0${scene}`).digest()[0] & 1;

function pairDirectory(before, after, out, seed, prefix, key) {
  const a = scenes(before),
    b = new Set(scenes(after)),
    both = a.filter(n => b.has(n));
  for (const n of a) if (!b.has(n)) key.onlyBefore.push(prefix + n);
  for (const n of b) if (!a.includes(n)) key.onlyAfter.push(prefix + n);
  if (!both.length) return;
  mkdirSync(out, {recursive: true});
  for (const n of both) {
    const beforeLeft = coin(seed, prefix + n) === 0,
      files = [path.join(before, n + '.png'), path.join(after, n + '.png')],
      [left, right] = beforeLeft ? files : files.reverse();
    montage([
      '-label',
      'A',
      left,
      '-label',
      'B',
      right,
      '-tile',
      '2x1',
      '-geometry',
      '+8+8',
      '-background',
      BACKGROUND,
      '-fill',
      '#e6edf3',
      '-pointsize',
      '26',
      '-depth',
      '8',
      '-strip',
      path.join(out, n + '.png')
    ]);
    key.scenes[prefix + n] = beforeLeft ? {A: 'before', B: 'after'} : {A: 'after', B: 'before'};
  }
}

function pair(before, after, out, keyFile) {
  const inside = path.relative(path.resolve(out), path.resolve(keyFile));
  if (!inside.startsWith('..') && !path.isAbsolute(inside))
    throw Error('the key file must lie outside the output directory: ' + keyFile);
  const seed = option('seed') ?? randomBytes(8).toString('hex');
  const key = {
    seed,
    before: path.resolve(before),
    after: path.resolve(after),
    out: path.resolve(out),
    scenes: {},
    onlyBefore: [],
    onlyAfter: []
  };
  if (scenes(before).length || scenes(after).length) pairDirectory(before, after, out, seed, '', key);
  else
    for (const sub of subdirectories(before))
      if (existsSync(path.join(after, sub)))
        pairDirectory(
          path.join(before, sub),
          path.join(after, sub),
          path.join(out, sub),
          seed,
          sub + '/',
          key
        );
  const count = Object.keys(key.scenes).length;
  if (!count) throw Error('the two directories share no scene');
  mkdirSync(path.dirname(path.resolve(keyFile)), {recursive: true});
  writeFileSync(keyFile, JSON.stringify(key, null, 1));
  console.log(
    `${count} pairs → ${out}; key → ${keyFile}` +
      (key.onlyBefore.length ? `\nonly in before: ${key.onlyBefore.join(', ')}` : '') +
      (key.onlyAfter.length ? `\nonly in after: ${key.onlyAfter.join(', ')}` : '')
  );
}

if (mode === 'sheet' && dirs.length === 1 && option('out')) sheet(dirs[0], path.resolve(option('out')));
else if (mode === 'pair' && dirs.length === 2 && option('out') && option('key'))
  pair(dirs[0], dirs[1], option('out'), option('key'));
else usage();
