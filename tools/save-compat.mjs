// Do the saves of a new build open in the build before it? A release can only be taken back when they do.
//   node tools/save-compat.mjs <new dist> <old dist> [folder to keep the saves in]
// The new build writes, by the game's own functions, the design, the flight, the game save, the autosave, the quick
// save, the design list and the whole-game file of every example craft and of craft with all that paint can carry; the
// old one reads them the way the game does. Ends with code 1 when anything is refused. A craft with a kind of part the
// old build does not know can never open there: it is listed as "new parts" and does not count.
import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const [, , first, second, third] = process.argv;
/** A store like the browser's. */
export const store = (entries = []) => {
  const map = new Map(entries);
  return {
    map,
    getItem: k => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: k => void map.delete(k),
    key: i => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    }
  };
};
const from = dist => file => import(pathToFileURL(join(resolve(dist), file)).href);

/** Writes the saves of a build; returns their names. */
export async function writeSaves(dist, folder) {
  const get = from(dist),
    {examples} = await get('examples.js'),
    {preset} = await get('catalog.js'),
    {Flight} = await get('core.js'),
    {saveFlight} = await get('flight-save.js'),
    {saveCraft} = await get('craft-save.js'),
    {worldFromFlight} = await get('world-save.js'),
    {gameRecord} = await get('game-save.js'),
    storage = await get('game-storage.js'),
    library = await get('design-library.js'),
    {writeGameFile} = await get('game-file.js'),
    {frozenLivery} = await get('craft-livery.js'),
    // (Builds from before it have nothing to divide.)
    {saveText} = await get('paint-save.js').catch(() => ({saveText: v => JSON.stringify(v)})),
    crafts = Object.keys(examples).map(key => [key, preset(key), null]),
    full = await fullyPainted(get, preset('rocket')).catch(() => null);
  if (full) crafts.push(...full);
  mkdirSync(folder, {recursive: true});
  for (const [name, parts, history] of crafts) {
    const put = (kind, text) => writeFileSync(join(folder, `${name}.${kind}.json`), text),
      flying = frozenLivery(parts, 'NEMO'),
      flight = new Flight(history ? history(flying) : flying, 'land'),
      record = saveFlight(flight, {name}),
      draft = {parts, name, environment: 'land', bay: 'vab'},
      s = store();
    put('types', JSON.stringify([...new Set(parts.map(p => p.type))]));
    put('design', saveText(saveCraft(parts, name)));
    put('flight', saveText(record));
    storage.writeStoredGame(s, gameRecord({world: worldFromFlight(record), draft}));
    put('game', s.getItem(storage.GAME_KEY));
    s.setItem(storage.QUICK_SAVE_KEY, saveText(record));
    const empty = library.readDesignLibrary({version: 1, designs: []});
    s.setItem(
      library.DESIGN_LIBRARY_KEY,
      saveText(library.appendDesign(empty, {name, parts, bay: 'vab', environment: 'land'}, 'one', 0))
    );
    put('file', writeGameFile(s, {build: 'test'}));
    storage.writeAutosave(s, {flight: record, workshop: draft});
    put('autosave', JSON.stringify([...s.map]));
    flight.dispose?.();
  }
  return crafts.map(([name]) => name);
}
/** Craft with marks, a moved wear slider, a part of its own paint, and a flight behind them. */
async function fullyPainted(get, rocket) {
  const {schemeLivery, liveryScheme} = await get('livery-schemes.js'),
    {paintCraft, paintParts} = await get('paint.js'),
    livery = schemeLivery(liveryScheme('meridian')),
    base = paintCraft(rocket, livery),
    list = [
      ['painted', base, null],
      ['material', paintCraft(rocket, {...livery, stuff: 'paint'}), null],
      ['worn', paintCraft(rocket, {...livery, wear: 0.9}), null],
      ['own-paint', paintParts(base, new Set([rocket[1].id]), {...livery, wear: 0}), null]
    ],
    marks = await get('marks.js').catch(() => null),
    flown = await get('flown.js').catch(() => null);
  if (marks) {
    const mark = {kind: 'text', text: '星|%*^', at: [0, 0], side: 1, turn: 0, size: 0.2, long: 8, ink: 1};
    list.push([
      'marked',
      base.map((p, i) =>
        i % 2 ? {...p, paint: marks.paintWith(p.paint, [mark, {...mark, kind: 'flag'}])} : p
      ),
      null
    ]);
  }
  if (flown)
    list.push([
      'flown',
      list.at(-1)[1],
      parts =>
        parts.map(p => ({
          ...p,
          paint: flown.paintFlown(p.paint, {...flown.CLEAN, scorch: 1, wind: [0, -1, 0], salt: 0.5, level: 1})
        }))
    ]);
  return list;
}
/** Reads every save in a folder with a build: [craft, kind, what is wrong or '']. */
export async function readSaves(dist, folder) {
  const get = from(dist);
  await get('examples.js');
  const {PARTS} = await get('catalog.js'),
    // Parts whose shape the player gives stand in a list of their own (shape-spec.ts).
    known = {...PARTS, ...(await get('shape-spec.js').catch(() => ({}))).SHAPED_PARTS},
    {loadFlight} = await get('flight-save.js'),
    {loadCraft} = await get('craft-save.js'),
    storage = await get('game-storage.js'),
    {readGameFile} = await get('game-file.js'),
    parse = (await get('paint-save.js').catch(() => null))?.readSave ?? JSON.parse,
    reads = {
      design: raw => loadCraft(parse(raw)),
      flight: raw => loadFlight(parse(raw)),
      game: raw => storage.readStoredGame(store([[storage.GAME_KEY, raw]])),
      file: raw => {
        const c = readGameFile(raw);
        if (!c.designs?.designs.length || !c.quickSave) throw Error('incomplete');
      },
      autosave: raw => {
        const s = store(JSON.parse(raw));
        if (!storage.readAutosave(s, storage.readStoredGame(s))) throw Error('no autosave');
      }
    },
    out = [];
  for (const file of readdirSync(folder).sort()) {
    const [craft, kind] = file.split('.');
    if (!reads[kind]) continue;
    const types = JSON.parse(readFileSync(join(folder, craft + '.types.json'), 'utf8'));
    let wrong = '';
    try {
      reads[kind](readFileSync(join(folder, file), 'utf8'));
    } catch (e) {
      const unknown = types.filter(t => !Object.hasOwn(known, t));
      wrong = (unknown.length ? 'new parts ' + unknown.join() + ': ' : '') + e.message;
    }
    out.push([craft, kind, wrong]);
  }
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  if (first === '--read') {
    console.log(JSON.stringify(await readSaves(second, third)));
  } else {
    if (!first || !second) throw Error('node tools/save-compat.mjs <new dist> <old dist> [folder]');
    const folder = third ? resolve(third) : mkdtempSync(join(tmpdir(), 'save-compat-'));
    const names = await writeSaves(first, folder),
      // In a process of its own: two builds must not share a module.
      child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--read', second, folder], {
        encoding: 'utf8',
        maxBuffer: 1e8
      });
    if (child.status) throw Error(child.stderr);
    const results = JSON.parse(child.stdout.trim().split('\n').at(-1)),
      bad = results.filter(r => r[2] && !r[2].startsWith('new parts')),
      unknown = results.filter(r => r[2].startsWith('new parts'));
    for (const [craft, kind, wrong] of [...bad, ...unknown]) console.log(`${craft} ${kind}: ${wrong}`);
    console.log(
      `${names.length} craft, ${results.length} saves: ${results.length - bad.length - unknown.length} open, ${bad.length} refused, ${unknown.length} with new parts`
    );
    if (!third) rmSync(folder, {recursive: true});
    if (bad.length) process.exitCode = 1;
  }
}
