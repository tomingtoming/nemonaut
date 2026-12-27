// Encodes the game's sound effects: node tools/sounds.mjs <folder of WAV files> [--out=src/assets/sounds]
// The WAVs (48 kHz, generated; see THIRD-PARTY-NOTICES.txt) are not in the repository. MP3, mono: every browser decodes
// it. A codec puts silence before and after what it is given, and browsers differ in what they cut off again, so a steady
// sound is written with a piece of its own end before it and of its beginning after it: a loop of its length has no seam
// wherever in the file it starts (src/sound-files.ts: LOOP_FROM). Needs ffmpeg.
import {execFileSync} from 'node:child_process';
import {mkdirSync, rmSync, statSync, readdirSync} from 'node:fs';
import path from 'node:path';
import {root} from './shots-common.mjs';
import {FILES, WRAP} from '../dist/sound-files.js';

const args = process.argv.slice(2),
  from = args.find(a => !a.startsWith('--')),
  out = path.resolve(root, args.find(a => a.startsWith('--out='))?.slice(6) ?? 'src/assets/sounds');
if (!from) throw Error('Usage: node tools/sounds.mjs <folder of WAV files>');
/** What single files need, by ear: less of a boom under small loudspeakers, a hum, or a click taken out. */
const TOUCH = {
  'engine-liquid': 'bass=g=-5:f=70:w=0.7,volume=1.35',
  'engine-solid': 'bass=g=-3:f=70:w=0.7,volume=1.15',
  'engine-hull': 'bass=g=-5:f=60:w=0.7,equalizer=f=200:t=o:w=1.5:g=15,volume=0.95',
  'separation-vacuum': 'equalizer=f=330:t=o:w=1.6:g=8,volume=0.65',
  touchdown: 'bass=g=-5:f=55:w=0.7,volume=1.1',
  // (The snap of a latch behind the cloth.)
  'chute-open': "volume='if(between(t,0.96,1.12),0.1,1)':eval=frame,treble=g=-3:f=5000",
  pick: 'treble=g=-6:f=4000,volume=1.1',
  hall: 'equalizer=f=120:t=q:w=8:g=-8'
};
rmSync(out, {recursive: true, force: true});
mkdirSync(out, {recursive: true});
for (const [name, {loop, kbps = 64}] of Object.entries(FILES)) {
  const wav = path.join(from, name + '.wav'),
    touch = TOUCH[name] ? ',' + TOUCH[name] : '',
    mono = '[0:a]pan=mono|c0=.5*c0+.5*c1',
    // (The filters are given a second of the end to settle in: begun at the join they would make it tick.)
    lead = loop && WRAP + 1,
    filter = loop
      ? `${mono},asplit=3[a][b][c];[a]atrim=start=${loop - lead},asetpts=PTS-STARTPTS[x];` +
        `[b]atrim=end=${loop},asetpts=PTS-STARTPTS[y];[c]atrim=end=${WRAP},asetpts=PTS-STARTPTS[z];` +
        `[x][y][z]concat=n=3:v=0:a=1${touch},atrim=start=1,asetpts=PTS-STARTPTS[o]`
      : `${mono}${touch}[o]`;
  execFileSync(
    'ffmpeg',
    ['-v', 'error', '-y', '-i', wav, '-filter_complex', filter, '-map', '[o]', '-map_metadata', '-1'].concat(
      ['-ar', '44100', '-c:a', 'libmp3lame', '-b:a', kbps + 'k', '-id3v2_version', '0'],
      path.join(out, name + '.mp3')
    )
  );
}
const sizes = readdirSync(out).map(f => statSync(path.join(out, f)).size);
console.log(sizes.length + ' files, ' + Math.round(sizes.reduce((a, b) => a + b, 0) / 1000) + ' kB');
