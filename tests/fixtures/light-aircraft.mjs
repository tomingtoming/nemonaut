// The light aircraft of tools/light-aircraft-baseline.mjs: cabin, nose engine, two wet wings, tail and
// fixed tricycle gear (868 kg with fuel). `load` (kg) rides in the cabin as pilot, passenger and baggage.
import {part} from '../../dist/catalog.js';

export function lightAircraft() {
  const H = Math.PI / 2,
    a = [];
  const add = (type, p, r, parent = 0) => (a.push(part(type, p, r, a[parent]?.id ?? null)), a.length - 1);
  const right = [H, 0, 0],
    left = [H, Math.PI, 0],
    vertical = [H, H, 0];
  add('lightCabin', [0, 1.3, 0], left);
  const nose = add('lightNose', [0, 1.3, 1.4], left, 0);
  add('airscrewSmall', [0, 1.3, 2.3], left, nose);
  const tail = add('lightTail', [0, 1.3, -3.2], left, 0);
  const wingRight = add('lightWing', [3.325, 1.93, -0.45], right, 0),
    wingLeft = add('lightWing', [-3.325, 1.93, -0.45], left, 0);
  add('aileron', [4.9, 1.93, -1.35], right, wingRight);
  add('aileron', [-4.9, 1.93, -1.35], left, wingLeft);
  const tailRight = add('lightTailplane', [0.9, 1.6, -4.6], right, tail),
    tailLeft = add('lightTailplane', [-0.9, 1.6, -4.6], left, tail);
  add('lightElevator', [0.9, 1.6, -5.15], right, tailRight);
  add('lightElevator', [-0.9, 1.6, -5.15], left, tailLeft);
  const fin = add('lightFin', [0, 2.45, -4.5], vertical, tail);
  add('lightRudder', [0, 2.5, -5.175], vertical, fin);
  add('lightNosegear', [0, 0.225, 1.15], [0, 0, 0], 0);
  add('lightMaingear', [0.9, 0.225, -0.8], [0, 0, 0], 0);
  add('lightMaingear', [-0.9, 0.225, -0.8], [0, 0, 0], 0);
  return a;
}
