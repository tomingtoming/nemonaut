// Builds the light-aircraft replica from the new family and reports mass, wing loading and the takeoff forecast.
const root = new URL('../dist/', import.meta.url).href;
const {Flight} = await import(root + 'core.js');
const {PARTS, part} = await import(root + 'catalog.js');
const {TakeoffSession} = await import(root + 'takeoff-session.js');
const {previewTakeoff} = await import(root + 'takeoff-preview.js');
import {writeFileSync} from 'node:fs';
const H = Math.PI / 2,
  a = [];
const add = (t, p, r, par = 0) => (a.push(part(t, p, r, a[par]?.id ?? null)), a.length - 1);
const up = [H, Math.PI, 0],
  right = [H, 0, 0],
  left = [H, Math.PI, 0],
  vertical = [H, H, 0];
add('lightCabin', [0, 1.3, 0], up);
const nose = add('lightNose', [0, 1.3, 1.4], up, 0);
add('airscrewSmall', [0, 1.3, 2.3], up, nose);
const tail = add('lightTail', [0, 1.3, -3.2], up, 0);
add('lightWing', [3.325, 1.93, -0.45], right, 0);
add('lightWing', [-3.325, 1.93, -0.45], left, 0);
add('aileron', [4.9, 1.93, -1.35], right, 4);
add('aileron', [-4.9, 1.93, -1.35], left, 5);
const tr = add('lightTailplane', [0.9, 1.6, -4.6], right, tail),
  tl = add('lightTailplane', [-0.9, 1.6, -4.6], left, tail);
add('lightElevator', [0.9, 1.6, -5.15], right, tr);
add('lightElevator', [-0.9, 1.6, -5.15], left, tl);
const fin = add('lightFin', [0, 2.45, -4.5], vertical, tail);
add('lightRudder', [0, 2.5, -5.175], vertical, fin);
add('lightNosegear', [0, 0.225, 1.15], [0, 0, 0], 0);
add('lightMaingear', [0.9, 0.225, -0.8], [0, 0, 0], 0);
add('lightMaingear', [-0.9, 0.225, -0.8], [0, 0, 0], 0);
writeFileSync(process.argv[2] ?? '/dev/null', JSON.stringify({version: 1, parts: a}));
const dry = a.reduce((s, p) => s + PARTS[p.type].mass, 0),
  fuel = a.reduce((s, p) => s + (PARTS[p.type].fuel ?? 0), 0);
const area = a.filter(p => /Wing$/.test(p.type)).reduce((s, p) => s + PARTS[p.type].wing, 0);
console.log(
  JSON.stringify({
    parts: a.length,
    dry,
    fuel,
    gross: dry + fuel,
    wingArea: area,
    loadingEmpty: +(dry / area).toFixed(1),
    loadingGross: +((dry + fuel) / area).toFixed(1)
  })
);
const f = new Flight(a, 'runway', 674.2);
f.stageNext();
f.brake = true;
for (let i = 0; i < 240; i++) f.step(1 / 120, {});
console.log('rest', JSON.stringify({crashed: f.crashed, alt: +f.orbit.altitude.toFixed(2)}));
const s = new TakeoffSession({
  cancel() {},
  async request(f, p) {
    return previewTakeoff(f, p, {seconds: 60});
  }
});
for (const speed of [35, 50]) {
  try {
    const r = await s.prepare(f, {speed, altitude: 300, heading: 90, mode: 'altitude', vertical: 0});
    console.log(
      'forecast',
      speed,
      JSON.stringify({
        status: r.status,
        accepted: r.accepted,
        liftoff: r.lastGround,
        track: r.wheelTrack && {maxAlong: Math.round(r.wheelTrack.maxAlong)},
        reason: r.reason ?? r.message
      })
    );
  } catch (e) {
    console.log('forecast', speed, 'error', String(e.message || e).slice(0, 160));
  }
}
s.cancel();
f.dispose();
