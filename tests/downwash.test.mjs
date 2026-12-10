import assert from 'node:assert/strict';
import test from 'node:test';
import * as T from 'three';
import {preset, PARTS} from '../dist/catalog.js';
import {partRotation, aeroPoint, craftSurfaceForces} from '../dist/aero.js';
import {wingAspects, wingSurfaces, wingThickness} from '../dist/wing-aspect.js';
import {wingLoads} from '../dist/wing-loads.js';
import {wingBatch} from '../tools/golden/wing-reference.mjs';

const flow = degrees => {
  const a = (degrees * Math.PI) / 180;
  return new T.Vector3(0, -Math.sin(a), Math.cos(a)).multiplyScalar(80);
};
function samples(kind, velocity, {density = 1.225, soundSpeed = 340, angle = () => 0} = {}) {
  const parts = preset(kind),
    aspects = wingAspects(parts),
    surfaces = wingSurfaces(parts);
  return parts
    .filter(p => PARTS[p.type].wing)
    .map(p => {
      const wake = surfaces.get(p.id);
      return {
        type: p.type,
        orientation: partRotation(p),
        velocity: velocity.clone(),
        angle: angle(p),
        medium: density,
        area: PARTS[p.type].wing,
        aspect: aspects.get(p.id),
        soundSpeed,
        thickness: wingThickness(p.type),
        surface: {...wake, point: aeroPoint(p)}
      };
    });
}
const area = (rows, loads, types, field) => {
  let sum = 0,
    weight = 0;
  rows.forEach((s, i) => {
    if (!types.includes(s.type)) return;
    // Mirrored panels lift with opposite signs of cl: take its size.
    sum += s.area * Math.abs(loads[i][field]);
    weight += s.area;
  });
  return sum / weight;
};

test('the kernel and the JavaScript reference agree on the downwash between surfaces', () => {
  for (const kind of ['plane', 'plane-large', 'transport', 'atlas'])
    for (const [degrees, angle] of [
      [2, () => 0],
      [7, p => (PARTS[p.type].controlAxis ? 0.2 : 0)],
      [-4, () => 0],
      [25, () => 0]
    ]) {
      const rows = samples(kind, flow(degrees).add(new T.Vector3(3, 0, 0)), {angle}),
        kernel = wingLoads(rows),
        reference = wingBatch(rows);
      rows.forEach((_, i) => {
        const a = kernel[i],
          b = reference[i];
        assert.ok(a.force.distanceTo(b.force) <= 1e-9 + b.force.length() * 1e-12, `${kind} ${degrees}° ${i}`);
        assert.ok(Math.abs(a.downwash - b.downwash) < 1e-12);
        assert.equal(a.stalled, b.stalled);
      });
    }
});

test("a tail behind the wing feels its downwash, about the rolled-up horseshoe's share of 2·CL/(π·AR)", () => {
  for (const kind of ['plane', 'plane-large']) {
    const at = degrees => {
      const rows = samples(kind, flow(degrees)),
        loads = wingLoads(rows),
        wing = rows.find(s => PARTS[s.type].flaperon || s.type.startsWith('wing'))?.type;
      return {
        eps: area(rows, loads, ['stabilizer', 'tailplaneLarge'], 'downwash'),
        cl: area(rows, loads, [wing], 'cl')
      };
    };
    const lo = at(1),
      hi = at(5);
    // Whole wing: tip to tip and both panels' area (wing-aspect.ts wingSurfaces).
    const parts = preset(kind),
      wing = wingSurfaces(parts).get(parts.find(p => PARTS[p.type].wing && !PARTS[p.type].controlAxis).id),
      span = wing.tip.distanceTo(wing.root) / (Math.PI / 4),
      areaSum = parts
        .filter(p => wingSurfaces(parts).get(p.id)?.index === wing.index)
        .reduce((s, p) => s + PARTS[p.type].wing, 0),
      aspect = (span * span) / areaSum,
      slope = (hi.eps - lo.eps) / (hi.cl - lo.cl),
      classic = 2 / (Math.PI * aspect);
    // A rolled-up horseshoe (vortex span π/4 of the wing's) gives 0.81 of the classic value far behind; at
    // a distance l behind the wing its trailing legs give (1 + cos θ)/2 of that and its bound vortex adds
    // b²·sin φ/(8·l·b′) of the classic value on the centre line. The Swift and the Albatross carry their
    // tails about 0.19 spans behind the wing since their re-fit of 2026-12-09 (1.34 of the classic value
    // there on the centre line, 1.22 measured over the tail's span), and the bound vortex is no longer small.
    const along = types =>
        parts.filter(p => types(p)).reduce((s, p) => s + aeroPoint(p).z, 0) /
        parts.filter(p => types(p)).length,
      l = Math.abs(
        along(p => wingSurfaces(parts).get(p.id)?.index === wing.index) -
          along(p => ['stabilizer', 'tailplaneLarge'].includes(p.type))
      ),
      vortex = (Math.PI / 4) * span,
      leg = Math.hypot(l, vortex / 2),
      horseshoe = 0.81 * ((1 + l / leg) / 2) + (span * span * (vortex / 2 / leg)) / (8 * l * vortex);
    assert.ok(slope > 0.6 * classic && slope < horseshoe * classic, `${kind}: ${slope} vs ${classic}`);
  }
});

test('downwash: a surface feels none of its own wake, and a lone surface none at all', () => {
  const rows = samples('plane', flow(4)),
    alone = rows.map(s => ({...s, surface: undefined})),
    loads = wingLoads(alone);
  loads.forEach(l => assert.equal(l.downwash, 0));
  // The main wing's flaperons and ailerons are of the wing: they feel only the tail's (weak) field.
  const withWake = wingLoads(rows),
    tail = area(rows, withWake, ['stabilizer'], 'downwash'),
    wing = area(rows, withWake, ['wing'], 'downwash');
  assert.ok(tail > 4 * wing, `tail ${tail} wing ${wing}`);
});

test("the craft's surface forces carry the downwash the flight puts on them", () => {
  const parts = preset('plane-large'),
    forces = craftSurfaceForces(parts, {velocity: flow(3), density: 1.225, soundSpeed: 340}),
    rows = samples('plane-large', flow(3)),
    loads = wingLoads(rows);
  parts
    .filter(p => PARTS[p.type].wing)
    .forEach((p, i) => assert.ok(forces.get(p.id).force.distanceTo(loads[i].force) < 1e-9));
});
