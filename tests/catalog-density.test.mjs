import test from 'node:test';
import assert from 'node:assert/strict';
import {PARTS, part} from '../dist/catalog.js';
import {partMass} from '../dist/aero.js';
import {createFuel} from '../dist/resources.js';
import {displacedVolume, WATER_DENSITY} from '../dist/buoyancy.js';
import {cargoShellBoxes} from '../dist/cargo-geometry.js';

const volume = ([x, y, z]) => x * y * z;
const catalog = Object.entries(PARTS);

// Outward-rounded regression bands for this catalog, in kg/m³ unless specified.
// Re-evaluate these observed ranges when introducing a new construction or resource.
function inBand(value, low, high, label) {
  assert.ok(value >= low - 1e-9 && value <= high + 1e-9, label + ': ' + value);
}

test('propellant tanks retain dry and fueled envelope densities at actual load settings', () => {
  const tanks = catalog.filter(([, d]) => d.fuel > 0);
  assert.ok(tanks.length);
  for (const [type, d] of tanks) {
    const p = part(type),
      box = volume(d.size);
    for (const fill of [0, 0.5, 1]) {
      p.fuelLoad = fill;
      const mass = partMass(p, createFuel([p]));
      assert.equal(mass, d.mass + fill * d.fuel, type);
      // Solid motors are a cast grain in a case, not a tank: a band of their own (the proposal's scale,
      // about 1100 kg/m³ of grain in the cylinder and a case of 14% of the propellant).
      // The escape tower is mostly open truss.
      if (type === 'escapeTower') continue;
      if (d.solidMotor) {
        if (fill === 0) inBand(mass / box, 90, 150, type + ' dry');
        if (fill === 1) inBand(mass / box, 850, 1100, type + ' full');
        continue;
      }
      // Racks for a little that weighs next to nothing, not a tank of liquid (light-parts.test.mjs).
      if (d.grains) continue;
      // A light-aircraft wing carries a little fuel in a wet wing: no tank band applies.
      if (d.wing && type.startsWith('light')) continue;
      if (fill === 0) inBand(mass / box, 10, 64, type + ' dry');
      if (fill === 1) inBand(mass / box, 141, 640, type + ' full');
    }
  }
});

test('thin surfaces retain both envelope density and dry mass per lifting area', () => {
  const wings = catalog.filter(([, d]) => d.wing > 0);
  assert.ok(wings.length);
  for (const [type, d] of wings) {
    // A ship's rudder is a steel box on a forged stock, not an aircraft's surface.
    if (['rudderSpade', 'sternPlane'].includes(type)) continue;
    const mass = partMass(part(type), 0);
    // The thin stabilizer packs the stabilizer's areal mass into a 5 % section, a third of its depth: a
    // denser envelope of its own (about 660 kg/m³), as a fighter's thin tail is.
    inBand(mass / volume(d.size), 20, type === 'stabilizerThin' ? 700 : 447, type);
    // The light-aircraft family carries the areal mass of real light aircraft (6-12 kg/m² with fittings).
    if (type.startsWith('light')) inBand(mass / d.wing, 6, 12, type + ' kg/m²');
    else inBand(mass / d.wing, 16, 32, type + ' kg/m²');
  }
});

test('sealed floats and ballast use displaced volume to determine neutral buoyancy', () => {
  const floats = catalog.filter(([, d]) => d.volume > 0);
  assert.ok(floats.some(([, d]) => d.ballast));
  assert.ok(floats.some(([, d]) => !d.ballast));
  for (const [type, d] of floats) {
    const p = part(type),
      box = volume(d.size),
      displacement = displacedVolume(p);
    const empty = partMass(p, 0, 0),
      flooded = partMass(p, 0, 1);
    assert.ok(displacement > 0 && displacement <= box, type);
    // The band is the light hull of floats and ballast tanks; a crewed pod is a heavier construction that
    // floats on its pressure hull's volume (the check below).
    // A submarine pressure hull is a heavy shell with fixed ballast (87 % of its displacement: it must float
    // low and upright), not a light float.
    if (!d.control && !['pressureHull', 'sternSub'].includes(type))
      inBand(empty / box, 35, 71, type + ' empty envelope');
    assert.ok(empty / displacement < WATER_DENSITY, type);
    if (d.ballast) {
      const neutralFill = (WATER_DENSITY * displacement - empty) / d.ballast;
      assert.ok(neutralFill > 0 && neutralFill < 1, type);
      assert.ok(Math.abs(partMass(p, 0, neutralFill) / displacement - WATER_DENSITY) < 1e-9, type);
      assert.ok(flooded / displacement > WATER_DENSITY, type);
    } else assert.equal(flooded, empty, type);
  }
});

test('empty cargo bay envelope includes its cavity and door motion preserves shell box volume', () => {
  const bays = catalog.filter(([, d]) => d.cargoBay);
  assert.ok(bays.length);
  for (const [type, d] of bays) {
    const box = volume(d.size);
    const shellVolume = open => cargoShellBoxes(d, open).reduce((sum, piece) => sum + volume(piece.size), 0);
    const closed = shellVolume(false);
    assert.ok(closed > 0 && closed < box, type);
    assert.equal(shellVolume(true), closed, type);
    inBand(partMass(part(type), 0) / box, 12, 13, type + ' empty envelope');
  }
});
