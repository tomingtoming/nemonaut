// What closes the foot of a stage round its engines: a quilted heat blanket under the base plate, a fabric boot
// round every mounting, and the ring main that feeds a cluster. One model (generate_hero_bays.py, engine-bay.glb) is
// laid out for each skirt of any shape (craft-builder.ts skirt()): its unit disc follows the skirt's section. Only
// drawn; nothing of it is a part.
import * as T from 'three';
import {spec, type Part} from './catalog.js';
import type {Section, ShellShape} from './shape.js';

/** Engines that stand on the plate of a skirt: where (its own axes, m), and how wide. */
export interface Mounted {
  x: number;
  z: number;
  diameter: number;
}
/** Thickness of a skirt's wall and its frame (m). */
const WALL = 0.035,
  /** Boot and engine: the boot's inner radius as a share of the engine's diameter. */
  BOOT = 0.3,
  /** Nearer to the plate than this an engine stands on it. */
  TOUCH = 0.08;

const between = (a: number, b: number, t: number) => a + (b - a) * t;
/** Distance of a section's edge from its middle in the direction (x, z) of length one. */
export function edgeOf({w, h, n}: Section, x: number, z: number): number {
  return (Math.abs((2 * x) / w) ** n + Math.abs((2 * z) / h) ** n) ** (-1 / n);
}
/** The section of a skirt at its base plate, inside the wall, and the height of that plate over the part's middle. */
export function plateOf({front, rear, length, inset}: ShellShape): {section: Section; y: number} {
  const t = inset / length,
    at = (key: 'w' | 'h' | 'n') => between(rear[key], front[key], t);
  return {
    section: {...rear, w: at('w') - 2 * WALL, h: at('h') - 2 * WALL, n: at('n')},
    y: inset - length / 2
  };
}
/** The rocket engines that stand on a skirt's plate. */
export function enginesOn(skirt: Part, shape: ShellShape, parts: readonly Part[]): Mounted[] {
  const into = new T.Matrix4()
      .compose(
        new T.Vector3(...skirt.p),
        new T.Quaternion().setFromEuler(new T.Euler(...skirt.r)),
        new T.Vector3(1, 1, 1)
      )
      .invert(),
    {y} = plateOf(shape),
    found: Mounted[] = [];
  for (const p of parts) {
    const d = spec(p);
    if (d.thrustMedium !== 'independent' || d.solidMotor || !d.stackDiameters?.[0]) continue;
    const top = new T.Vector3(0, d.size[1] / 2, 0)
      .applyEuler(new T.Euler(...p.r))
      .add(new T.Vector3(...p.p))
      .applyMatrix4(into);
    if (Math.abs(top.y - y) > TOUCH || Math.hypot(top.x, top.z) > Math.max(shape.rear.w, shape.rear.h) / 2)
      continue;
    found.push({x: top.x, z: top.z, diameter: d.stackDiameters[0]});
  }
  return found;
}
/** Lays the model `bay` out under a plate: `outline` is its section, `engines` what stands on it. */
export function layEngineBay(bay: T.Object3D, section: Section, engines: readonly Mounted[]): T.Group {
  const group = new T.Group(),
    piece = (name: string) => bay.getObjectByName(name)?.clone(true),
    blanket = piece('Blanket'),
    size = Math.min(section.w, section.h) / 2;
  group.name = 'EngineBay';
  if (blanket) {
    blanket.traverse(mesh => {
      if (!(mesh instanceof T.Mesh)) return;
      const source: T.BufferGeometry = mesh.geometry,
        geometry = source.clone(),
        position = geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        const x = position.getX(i),
          z = position.getZ(i),
          r = Math.hypot(x, z),
          edge = r > 1e-6 ? edgeOf(section, x / r, z / r) : size;
        position.setXYZ(i, x * edge, position.getY(i) * size, z * edge);
      }
      geometry.computeBoundingBox();
      geometry.computeBoundingSphere();
      mesh.geometry = geometry;
      mesh.userData.ownGeometry = true;
    });
    group.add(blanket);
  }
  for (const {x, z, diameter} of engines) {
    const boot = piece('Boot');
    if (!boot) continue;
    boot.position.set(x, -0.018 * size, z);
    boot.scale.setScalar(BOOT * diameter);
    group.add(boot);
  }
  // A cluster is fed from a ring round its middle.
  const middle = engines.find(e => Math.hypot(e.x, e.z) < 0.25 * e.diameter),
    outer = engines.filter(e => e !== middle),
    near = Math.min(...outer.map(e => Math.hypot(e.x, e.z) - 1.45 * BOOT * e.diameter));
  if (outer.length >= 2 && near > 0) {
    const ring = piece('Feed'),
      radius = middle ? Math.max(1.75 * BOOT * middle.diameter, 0.55 * near) : 0.6 * near;
    if (ring && radius < near) {
      const drop = -(0.018 * size + 0.2 * radius);
      ring.position.y = drop;
      ring.scale.setScalar(radius);
      group.add(ring);
      for (const e of outer) {
        const line = piece('FeedLine'),
          away = Math.hypot(e.x, e.z),
          run = away - BOOT * e.diameter - radius;
        if (!line || run < 0.02) continue;
        line.position.set((e.x / away) * radius, drop, (e.z / away) * radius);
        line.rotation.y = Math.atan2(-e.z, e.x);
        const thick = Math.min(run, 1.1 * radius);
        line.scale.set(run, thick, thick);
        group.add(line);
      }
    }
  }
  return group;
}
/** Every skirt of a craft gets the bay its engines need; `objectOf` gives a part's object. */
export function fitEngineBays(
  parts: readonly Part[],
  objectOf: (id: string) => T.Object3D | undefined,
  model: () => T.Object3D
) {
  for (const p of parts) {
    const {shape} = p,
      o = objectOf(p.id);
    if (!o || shape?.kind !== 'shell' || shape.form !== 'skirt') continue;
    const engines = enginesOn(p, shape, parts);
    if (!engines.length) continue;
    const {section, y} = plateOf(shape),
      group = layEngineBay(model(), section, engines);
    group.position.y = y;
    o.add(group);
  }
}
