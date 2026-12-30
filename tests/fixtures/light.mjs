// A craft that pushes with light. Until lane E's two parts are in the catalogue, stand-ins with their figures.
import {PARTS, part} from '../../dist/catalog.js';
import {LIGHT} from '../../dist/light-drive.js';
PARTS.lightDrive ??= {
  ...PARTS.engineVacLarge,
  ...{mass: 1700, thrust: 500000, gimbal: 0, size: [2.5, 1.2, 2.5], grains: true, hidden: true},
  ...{isp: LIGHT / 9.81, ispSeaLevel: LIGHT / 9.81}
};
PARTS.kompeitoTank ??= {
  ...PARTS.tankLarge,
  ...{mass: 1000, fuel: 100, size: [2.5, 1.5, 2.5], stackDiameters: [2.5, 2.5], grains: true, hidden: true}
};
/** A pod on `ballast` empty tanks of 1.2 t, a tank of grains and the drive; `more`: parts below the drive. */
export function lightShip(ballast = 6, more = []) {
  const parts = [part('capsule', [0, 0, 0])];
  let y = -PARTS.capsule.size[1] / 2;
  const add = (type, own = {}) => {
    const high = PARTS[type].size[1];
    parts.push({...part(type, [0, y - high / 2, 0], [0, 0, 0], parts.at(-1).id), stage: 0, ...own});
    y -= high;
  };
  for (let i = 0; i < ballast; i++) add('tankLarge', {fuelLoad: 0, fuelEnabled: false});
  add('kompeitoTank');
  add('lightDrive');
  for (const type of more) add(type);
  return parts;
}
